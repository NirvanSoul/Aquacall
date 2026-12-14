//! AquaCall local server. Binds to 127.0.0.1 only.

mod actor;
mod audits;
mod db;
mod diarization;
mod error;
mod oneshot;
mod recordings;
mod templates;

use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tower_http::services::{ServeDir, ServeFile};

pub type Jobs = Mutex<HashMap<String, (tokio::task::AbortHandle, PathBuf)>>;

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<db::Db>,
    pub tmp_dir: PathBuf,
    pub limits: audio_core::Limits,
    pub worker: diarization::WorkerConfig,
    pub jobs: Arc<Jobs>,
    port: u16,
}

pub fn now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .expect("format time")
}

/// Reject requests whose Host is not our loopback address (DNS rebinding)
/// and cross-origin mutations (CSRF). No CORS is ever enabled.
async fn local_guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let allowed_hosts = [
        format!("127.0.0.1:{}", state.port),
        format!("localhost:{}", state.port),
    ];
    let dev_hosts = ["127.0.0.1:5173", "localhost:5173"];
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    if !allowed_hosts.iter().any(|h| h == host) && !dev_hosts.contains(&host) {
        return (StatusCode::FORBIDDEN, "host not allowed").into_response();
    }
    if !matches!(*req.method(), Method::GET | Method::HEAD)
        && let Some(origin) = req
            .headers()
            .get(header::ORIGIN)
            .and_then(|o| o.to_str().ok())
    {
        let ok = allowed_hosts
            .iter()
            .chain(
                dev_hosts
                    .iter()
                    .map(|s| s.to_string())
                    .collect::<Vec<_>>()
                    .iter(),
            )
            .any(|h| origin == format!("http://{h}"));
        if !ok {
            return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
        }
    }
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert("x-content-type-options", "nosniff".parse().unwrap());
    h.insert("referrer-policy", "no-referrer".parse().unwrap());
    h.insert(
        "content-security-policy",
        "default-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
            .parse()
            .unwrap(),
    );
    res
}

async fn api_no_store(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    res.headers_mut()
        .entry(header::CACHE_CONTROL)
        .or_insert("no-store".parse().unwrap());
    res
}

async fn health(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "status": "ok",
        "version": env!("CARGO_PKG_VERSION"),
        "diarizationWorkerInstalled": state.worker.available(),
        "diarizationModelDownloaded": state.worker.model_downloaded(),
        "mode": "local-demo",
    }))
}

async fn api_route_not_found() -> error::ApiError {
    error::ApiError::route_not_found()
}

/// Wipe all local data (recordings metadata/peaks, analyses, audits).
async fn delete_local_data(
    State(state): State<AppState>,
    actor: actor::Actor,
) -> error::ApiResult<StatusCode> {
    actor.require_supervisor()?;
    state.db.with(|c| {
        c.execute_batch(
            "DELETE FROM acknowledgements; DROP TRIGGER IF EXISTS audit_versions_immutable; DELETE FROM audit_versions;
             CREATE TRIGGER audit_versions_immutable BEFORE UPDATE ON audit_versions BEGIN SELECT RAISE(ABORT, 'published versions are immutable'); END;
             DELETE FROM audit_events; DELETE FROM audits; DELETE FROM analyses; DELETE FROM recordings; DELETE FROM counters WHERE name != 'form';",
        )
    })?;
    tracing::info!("local data deleted by user");
    Ok(StatusCode::NO_CONTENT)
}

fn sweep_tmp(dir: &std::path::Path) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_target(false)
        .init();

    let root = std::env::var("CALLREVIEW_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."));
    let data_dir = std::env::var("CALLREVIEW_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| root.join(".callreview-data"));
    let tmp_dir = data_dir.join("tmp");
    std::fs::create_dir_all(&tmp_dir).expect("create data dir");
    sweep_tmp(&tmp_dir);
    let port: u16 = std::env::var("CALLREVIEW_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8787);

    let worker_dir = root.join("workers/speaker-analysis");
    let state = AppState {
        db: Arc::new(db::Db::open(&data_dir.join("callreview.sqlite3")).expect("open database")),
        tmp_dir,
        limits: audio_core::Limits::default(),
        worker: diarization::WorkerConfig {
            python: worker_dir.join(".venv/bin/python"),
            script: worker_dir.join("worker.py"),
            timeout: Duration::from_secs(15 * 60),
        },
        jobs: Arc::new(Mutex::new(HashMap::new())),
        port,
    };

    let upload_limit = DefaultBodyLimit::max(state.limits.max_bytes as usize + 1024 * 1024);
    let api = Router::new()
        .route("/health", get(health))
        .route("/templates", get(templates::list).post(templates::create))
        .route(
            "/templates/{id}",
            get(templates::get).put(templates::update),
        )
        .route("/local-data", axum::routing::delete(delete_local_data))
        .route(
            "/recordings",
            get(recordings::list_recordings)
                .post(recordings::create_recording)
                .layer(upload_limit),
        )
        .route("/recordings/{id}", get(recordings::get_recording))
        .route("/recordings/{id}/peaks", get(recordings::get_peaks))
        .route(
            "/recordings/{id}/reanalyze",
            post(recordings::reanalyze).layer(upload_limit),
        )
        .route("/analyses/{id}", get(recordings::get_analysis))
        .route("/analyses/{id}/cancel", post(recordings::cancel_analysis))
        .route("/analyses/{id}/roles", put(recordings::put_roles))
        .route(
            "/audits",
            get(audits::list_audits).post(audits::create_audit),
        )
        .route(
            "/audits/{id}",
            get(audits::get_audit)
                .patch(audits::patch_audit)
                .delete(audits::delete_audit),
        )
        .route("/audits/{id}/agent", put(audits::set_agent))
        .route("/audits/{id}/publish", post(audits::publish))
        .route("/audits/{id}/revisions", post(audits::open_revision))
        .route("/audits/{id}/events", get(audits::events))
        .route("/audits/{id}/versions/{v}", get(audits::get_version))
        .route(
            "/audits/{id}/versions/{v}/report.json",
            get(audits::report_json),
        )
        .route(
            "/audits/{id}/versions/{v}/acknowledge",
            post(audits::acknowledge),
        )
        // Unknown API routes answer JSON, never the app's index.html.
        .fallback(api_route_not_found)
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(middleware::from_fn(api_no_store));

    let dist = root.join("apps/web/dist");
    let app = Router::new()
        .nest("/api/v1", api)
        .fallback_service(
            ServeDir::new(&dist).not_found_service(ServeFile::new(dist.join("index.html"))),
        )
        .layer(middleware::from_fn_with_state(state.clone(), local_guard))
        .with_state(state.clone());

    if std::env::args().nth(1).as_deref() == Some("--oneshot") {
        oneshot::run(app).await.expect("execute API request");
        return;
    }
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind 127.0.0.1");
    tracing::info!(
        "AquaCall en http://127.0.0.1:{port}  (worker diarización instalado: {})",
        state.worker.available()
    );
    axum::serve(listener, app).await.expect("server");
}
