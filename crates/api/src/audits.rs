//! Audits: draft editing with optimistic concurrency, idempotent publish of
//! immutable snapshots, revisions, acknowledgements and events (biblia §05).

use crate::actor::Actor;
use crate::db::to_json;
use crate::error::{ApiError, ApiResult};
use crate::recordings::{load_analysis, load_recording};
use crate::{AppState, now};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::IntoResponse;
use domain::*;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Audit {
    pub id: String,
    pub recording_id: String,
    pub analysis_id: String,
    pub agent_name: String,
    pub supervisor_name: String,
    pub template: Template,
    pub status: AuditStatus,
    pub draft_revision: u32,
    pub draft: AuditDraft,
    pub latest_version: Option<u32>,
    /// Draft revision that produced `latest_version` (publish idempotency).
    pub published_from_revision: Option<u32>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    version: u32,
    created_at: String,
    created_by: String,
    snapshot_sha256: String,
    acknowledgements: Vec<Ack>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ack {
    actor: String,
    at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditView {
    audit: serde_json::Value,
    recording_label: String,
    versions: Vec<VersionInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    publish_issues: Option<Vec<PublishIssue>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    score: Option<ScoreResult>,
}

fn load_audit(state: &AppState, id: &str) -> ApiResult<Audit> {
    let mut a = state
        .db
        .get_doc::<Audit>("audits", id)?
        .ok_or_else(ApiError::not_found)?;
    // ADR-011: no «published» lock any more. Audits stored as published or
    // in correction are simply editable; shared versions stay immutable.
    a.status = AuditStatus::Draft;
    Ok(a)
}

/// An audit that was never shared always uses the supervisor's current
/// quality form (ADR-009): no starter criteria, no stale copies. Audits that
/// were shared at least once keep the form of their shared versions (ADR-011). With no form
/// at all, auditing is refused (`form_required`).
fn follow_current_form(state: &AppState, a: &mut Audit) -> ApiResult<bool> {
    if a.status != AuditStatus::Draft || a.latest_version.is_some() {
        return Ok(false);
    }
    let current = crate::templates::default_template(state)?;
    Ok(domain::adopt_form(&mut a.template, &mut a.draft, &current))
}

fn save_audit(c: &rusqlite::Connection, a: &Audit) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO audits(id, recording_id, agent_name, doc, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET agent_name = excluded.agent_name, doc = excluded.doc, updated_at = excluded.updated_at",
        params![a.id, a.recording_id, a.agent_name, to_json(a), a.updated_at],
    )
    .map(|_| ())
}

fn event(
    c: &rusqlite::Connection,
    audit_id: &str,
    actor: &Actor,
    action: &str,
    version: Option<u32>,
) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO audit_events(audit_id, actor, action, version, at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![audit_id, actor.id(), action, version, now()],
    )
    .map(|_| ())
}

/// Object-level access: agents see only their own audits, and only once published.
fn authorize_read(actor: &Actor, a: &Audit) -> ApiResult<()> {
    match actor {
        Actor::Supervisor(_) => Ok(()),
        Actor::Agent(name) if *name == a.agent_name && a.latest_version.is_some() => Ok(()),
        // 404, not 403: do not reveal that the audit exists.
        Actor::Agent(_) => Err(ApiError::not_found()),
    }
}

fn versions(state: &AppState, audit_id: &str) -> ApiResult<Vec<VersionInfo>> {
    Ok(state.db.with(|c| {
        let mut st = c.prepare("SELECT version, created_at, created_by, snapshot_sha256 FROM audit_versions WHERE audit_id = ?1 ORDER BY version")?;
        let mut out: Vec<VersionInfo> = st
            .query_map(params![audit_id], |r| {
                Ok(VersionInfo { version: r.get(0)?, created_at: r.get(1)?, created_by: r.get(2)?, snapshot_sha256: r.get(3)?, acknowledgements: vec![] })
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut ack = c.prepare("SELECT actor, at FROM acknowledgements WHERE audit_id = ?1 AND version = ?2 ORDER BY at")?;
        for v in &mut out {
            v.acknowledgements = ack.query_map(params![audit_id, v.version], |r| Ok(Ack { actor: r.get(0)?, at: r.get(1)? }))?.collect::<rusqlite::Result<_>>()?;
        }
        Ok(out)
    })?)
}

fn view(state: &AppState, actor: &Actor, a: &Audit) -> ApiResult<AuditView> {
    let recording = load_recording(state, &a.recording_id)?;
    let mut audit = serde_json::to_value(a)?;
    let (issues, score) = match actor {
        Actor::Supervisor(_) => {
            let analysis = load_analysis(state, &a.analysis_id)?;
            (
                Some(validate_publish(&a.template, &a.draft, &analysis, false)),
                Some(compute_score(&a.template, &a.draft.results)),
            )
        }
        Actor::Agent(_) => {
            // Agents never see drafts.
            audit.as_object_mut().unwrap().remove("draft");
            (None, None)
        }
    };
    Ok(AuditView {
        audit,
        recording_label: recording.label,
        versions: versions(state, &a.id)?,
        publish_issues: issues,
        score,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAudit {
    recording_id: String,
    agent_name: String,
    /// Quality form to use; defaults to the most recently edited one.
    template_id: Option<String>,
}

pub async fn create_audit(
    State(state): State<AppState>,
    actor: Actor,
    Json(body): Json<CreateAudit>,
) -> ApiResult<(StatusCode, Json<AuditView>)> {
    actor.require_supervisor()?;
    let agent = body.agent_name.trim();
    if agent.is_empty() || agent.chars().count() > 80 {
        return Err(ApiError::bad_request(
            "Indica el gestor auditado (máx. 80 caracteres)",
        ));
    }
    let template = match body.template_id.as_deref() {
        Some(id) => crate::templates::load(&state, id)
            .map_err(|_| ApiError::bad_request("El formulario elegido no existe"))?,
        None => crate::templates::default_template(&state)?,
    };
    let recording = load_recording(&state, &body.recording_id)?;
    let n = state.db.next_counter("audit")?;
    let at = now();
    let a = Audit {
        id: format!("AUD-{n:04}"),
        recording_id: recording.id.clone(),
        analysis_id: recording.analysis_id.clone(),
        agent_name: agent.to_string(),
        supervisor_name: actor.name().to_string(),
        template,
        status: AuditStatus::Draft,
        draft_revision: 0,
        draft: AuditDraft::default(),
        latest_version: None,
        published_from_revision: None,
        created_at: at.clone(),
        updated_at: at,
    };
    state.db.with(|c| {
        save_audit(c, &a)?;
        event(c, &a.id, &actor, "created", None)
    })?;
    Ok((StatusCode::CREATED, Json(view(&state, &actor, &a)?)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditSummary {
    id: String,
    recording_id: String,
    recording_label: String,
    agent_name: String,
    supervisor_name: String,
    status: AuditStatus,
    latest_version: Option<u32>,
    updated_at: String,
}

pub async fn list_audits(
    State(state): State<AppState>,
    actor: Actor,
) -> ApiResult<Json<Vec<AuditSummary>>> {
    let audits: Vec<Audit> = state
        .db
        .list_docs("SELECT doc FROM audits ORDER BY updated_at DESC LIMIT 200")?;
    let mut out = Vec::new();
    for mut a in audits {
        a.status = AuditStatus::Draft; // ADR-011, as in load_audit
        if authorize_read(&actor, &a).is_err() {
            continue;
        }
        let label = load_recording(&state, &a.recording_id)
            .map(|r| r.label)
            .unwrap_or_default();
        out.push(AuditSummary {
            id: a.id,
            recording_id: a.recording_id,
            recording_label: label,
            agent_name: a.agent_name,
            supervisor_name: a.supervisor_name,
            status: a.status,
            latest_version: a.latest_version,
            updated_at: a.updated_at,
        });
    }
    Ok(Json(out))
}

pub async fn get_audit(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
) -> ApiResult<Json<AuditView>> {
    let mut a = load_audit(&state, &id)?;
    authorize_read(&actor, &a)?;
    if follow_current_form(&state, &mut a)? {
        state.db.with(|c| save_audit(c, &a))?;
    }
    Ok(Json(view(&state, &actor, &a)?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchAudit {
    expected_revision: u32,
    draft: AuditDraft,
}

pub async fn patch_audit(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    Json(body): Json<PatchAudit>,
) -> ApiResult<Json<AuditView>> {
    actor.require_supervisor()?;
    let mut a = load_audit(&state, &id)?;
    if body.expected_revision != a.draft_revision {
        return Err(ApiError::conflict(
            "El borrador cambió en otra pestaña. Recarga para continuar.",
        ));
    }
    follow_current_form(&state, &mut a)?;
    let analysis = load_analysis(&state, &a.analysis_id)?;
    let mut draft = body.draft;
    // A tab opened before the form changed may still send answers to criteria
    // that no longer exist: drop them instead of failing the save.
    draft
        .results
        .retain(|id, _| a.template.criteria.iter().any(|c| &c.id == id));
    for ann in &mut draft.annotations {
        if ann
            .criterion_id
            .as_deref()
            .is_some_and(|id| !a.template.criteria.iter().any(|c| c.id == id))
        {
            ann.criterion_id = None;
        }
    }
    if draft.annotations.len() > 500 {
        return Err(ApiError::bad_request("Demasiadas anotaciones"));
    }
    if draft.summary.chars().count() > 4000 {
        return Err(ApiError::bad_request(
            "El resumen admite como máximo 4000 caracteres",
        ));
    }
    let mut seen = std::collections::BTreeSet::new();
    let at = now();
    for ann in &mut draft.annotations {
        if ann.annotation_id.is_empty()
            || ann.annotation_id.len() > 20
            || !seen.insert(ann.annotation_id.clone())
        {
            return Err(ApiError::bad_request(
                "Identificador de anotación no válido o duplicado",
            ));
        }
        // Author and dates are set by the server, never trusted from the client.
        match a
            .draft
            .annotations
            .iter()
            .find(|o| o.annotation_id == ann.annotation_id)
        {
            Some(prev) => {
                ann.created_by = prev.created_by.clone();
                ann.created_at = prev.created_at.clone();
                let mut cmp = ann.clone();
                cmp.updated_at = prev.updated_at.clone();
                ann.updated_at = if &cmp == prev {
                    prev.updated_at.clone()
                } else {
                    Some(at.clone())
                };
            }
            None => {
                ann.created_by = actor.id();
                ann.created_at = at.clone();
                ann.updated_at = None;
            }
        }
        validate_annotation(ann, analysis.duration_ms, &a.template)
            .map_err(ApiError::bad_request)?;
    }
    for (cid, r) in &draft.results {
        if !a.template.criteria.iter().any(|c| &c.id == cid) {
            return Err(ApiError::bad_request(format!(
                "Criterio desconocido: {cid}"
            )));
        }
        if r.note.as_ref().is_some_and(|n| n.chars().count() > 1000)
            || r.na_reason
                .as_ref()
                .is_some_and(|n| n.chars().count() > 500)
        {
            return Err(ApiError::bad_request("Texto del criterio demasiado largo"));
        }
    }
    a.draft = draft;
    a.draft_revision += 1;
    a.updated_at = at;
    state.db.with(|c| save_audit(c, &a))?;
    Ok(Json(view(&state, &actor, &a)?))
}

/// Deterministic JSON: serde_json `Value` objects are BTreeMaps (sorted keys),
/// serialized compactly. Not a full RFC 8785 implementation (documented).
fn canonical_json<T: Serialize>(v: &T) -> String {
    serde_json::to_string(&serde_json::to_value(v).expect("serializable")).expect("serializable")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishBody {
    expected_revision: u32,
}

pub async fn publish(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    Json(body): Json<PublishBody>,
) -> ApiResult<Json<AuditView>> {
    actor.require_supervisor()?;
    let mut a = load_audit(&state, &id)?;
    // «Compartir» (ADR-011). Nothing changed since the last shared version:
    // no new version, the same one is copied again.
    if a.latest_version.is_some()
        && a.published_from_revision == Some(body.expected_revision)
        && body.expected_revision == a.draft_revision
    {
        return Ok(Json(view(&state, &actor, &a)?));
    }
    if body.expected_revision != a.draft_revision {
        return Err(ApiError::conflict(
            "El borrador cambió desde que lo revisaste. Vuelve a comprobarlo.",
        ));
    }
    if follow_current_form(&state, &mut a)? {
        state.db.with(|c| save_audit(c, &a))?;
    }
    let analysis = load_analysis(&state, &a.analysis_id)?;
    let issues = validate_publish(&a.template, &a.draft, &analysis, false);
    if !issues.is_empty() {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "publish_blocked",
            "Hay puntos pendientes antes de compartir",
        )
        .with_details(serde_json::to_value(&issues)?));
    }
    let recording = load_recording(&state, &a.recording_id)?;
    let version = a.latest_version.unwrap_or(0) + 1;
    let at = now();
    let snapshot = build_snapshot(
        &a.id,
        version,
        &at,
        &actor.id(),
        &a.agent_name,
        &a.supervisor_name,
        RecordingRef {
            recording_id: recording.id.clone(),
            label: recording.label.clone(),
            duration_ms: recording.duration_ms,
            fingerprint: recording.fingerprint.clone(),
            channel_count: recording.channel_count,
            original_sample_rate_hz: recording.original_sample_rate_hz,
            recorded_at: recording.recorded_at.clone(),
        },
        &analysis,
        &a.template,
        &a.draft,
        a.latest_version,
    );
    let json = canonical_json(&snapshot);
    let sha = hex::encode(Sha256::digest(json.as_bytes()));

    // Still editable after sharing (ADR-011): the version is the frozen copy.
    a.status = AuditStatus::Draft;
    a.latest_version = Some(version);
    a.published_from_revision = Some(a.draft_revision);
    a.updated_at = at.clone();
    state.db.with(|c| {
        let tx = c.transaction()?;
        tx.execute(
            "INSERT INTO audit_versions(audit_id, version, snapshot, snapshot_sha256, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![a.id, version, json, sha, actor.id(), at],
        )?;
        save_audit(&tx, &a)?;
        event(&tx, &a.id, &actor, "shared", Some(version))?;
        tx.commit()
    })?;
    tracing::info!(audit = %a.id, version, "audit shared");
    Ok(Json(view(&state, &actor, &a)?))
}

#[derive(Deserialize)]
pub struct RevisionBody {
    reason: String,
}

pub async fn open_revision(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    Json(body): Json<RevisionBody>,
) -> ApiResult<Json<AuditView>> {
    actor.require_supervisor()?;
    let reason = body.reason.trim();
    if reason.is_empty() || reason.chars().count() > 1000 {
        return Err(ApiError::bad_request(
            "Indica el motivo de la revisión (máx. 1000 caracteres)",
        ));
    }
    let mut a = load_audit(&state, &id)?;
    if a.status != AuditStatus::Published {
        return Err(ApiError::conflict(
            "Solo se puede abrir una revisión sobre una versión publicada",
        ));
    }
    a.status = AuditStatus::RevisionDraft;
    a.draft.revision_reason = Some(reason.to_string());
    a.draft_revision += 1;
    a.updated_at = now();
    state.db.with(|c| {
        save_audit(c, &a)?;
        event(c, &a.id, &actor, "revision_opened", a.latest_version)
    })?;
    Ok(Json(view(&state, &actor, &a)?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetAgent {
    agent_name: String,
}

/// Fix the audited agent's name from the audit list. Only before the first
/// publication: once published, the agent may already have seen it.
pub async fn set_agent(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    Json(body): Json<SetAgent>,
) -> ApiResult<Json<AuditView>> {
    actor.require_supervisor()?;
    let agent = body.agent_name.trim();
    if agent.is_empty() || agent.chars().count() > 80 {
        return Err(ApiError::bad_request(
            "Indica el gestor auditado (máx. 80 caracteres)",
        ));
    }
    let mut a = load_audit(&state, &id)?;
    if a.latest_version.is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "audit_published",
            "Ya se compartió con su gestor: no se puede cambiar.",
        ));
    }
    if a.agent_name != agent {
        a.agent_name = agent.to_string();
        a.updated_at = now();
        state.db.with(|c| {
            save_audit(c, &a)?;
            event(c, &a.id, &actor, "agent_changed", None)
        })?;
    }
    Ok(Json(view(&state, &actor, &a)?))
}

/// Deletes an audit with its shared versions, acknowledgements and events
/// (ADR-013, demo only). The recording and its analysis stay: other audits
/// may reuse them by fingerprint.
pub async fn delete_audit(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    actor.require_supervisor()?;
    load_audit(&state, &id)?;
    state.db.with(|c| {
        let tx = c.transaction()?;
        tx.execute(
            "DELETE FROM acknowledgements WHERE audit_id = ?1",
            params![id],
        )?;
        tx.execute(
            "DELETE FROM audit_versions WHERE audit_id = ?1",
            params![id],
        )?;
        tx.execute("DELETE FROM audit_events WHERE audit_id = ?1", params![id])?;
        tx.execute("DELETE FROM audits WHERE id = ?1", params![id])?;
        tx.commit()
    })?;
    tracing::info!(audit = %id, "audit deleted");
    Ok(StatusCode::NO_CONTENT)
}

fn load_snapshot(
    state: &AppState,
    actor: &Actor,
    id: &str,
    version: u32,
) -> ApiResult<(Audit, String, String)> {
    let a = load_audit(state, id)?;
    authorize_read(actor, &a)?;
    let row: Option<(String, String)> = state.db.with(|c| {
        c.query_row("SELECT snapshot, snapshot_sha256 FROM audit_versions WHERE audit_id = ?1 AND version = ?2", params![id, version], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
    })?;
    let (json, sha) = row.ok_or_else(ApiError::not_found)?;
    Ok((a, json, sha))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionView {
    snapshot: serde_json::Value,
    snapshot_sha256: String,
    acknowledgements: Vec<Ack>,
}

pub async fn get_version(
    State(state): State<AppState>,
    actor: Actor,
    Path((id, version)): Path<(String, u32)>,
) -> ApiResult<Json<VersionView>> {
    let (_, json, sha) = load_snapshot(&state, &actor, &id, version)?;
    let acks = versions(&state, &id)?
        .into_iter()
        .find(|v| v.version == version)
        .map(|v| v.acknowledgements)
        .unwrap_or_default();
    Ok(Json(VersionView {
        snapshot: serde_json::from_str(&json)?,
        snapshot_sha256: sha,
        acknowledgements: acks,
    }))
}

/// Exact published bytes; the hash travels in a header, never inside the payload.
pub async fn report_json(
    State(state): State<AppState>,
    actor: Actor,
    Path((id, version)): Path<(String, u32)>,
) -> ApiResult<impl IntoResponse> {
    let (a, json, sha) = load_snapshot(&state, &actor, &id, version)?;
    let mut h = HeaderMap::new();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    let disp = format!("attachment; filename=\"{}_v{}.json\"", a.id, version);
    h.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&disp).map_err(|_| ApiError::internal())?,
    );
    h.insert(
        "x-snapshot-sha256",
        HeaderValue::from_str(&sha).map_err(|_| ApiError::internal())?,
    );
    Ok((h, json))
}

pub async fn acknowledge(
    State(state): State<AppState>,
    actor: Actor,
    Path((id, version)): Path<(String, u32)>,
) -> ApiResult<Json<AuditView>> {
    let Actor::Agent(name) = &actor else {
        // Supervisors cannot acknowledge on the agent's behalf.
        return Err(ApiError::forbidden());
    };
    let (a, _, _) = load_snapshot(&state, &actor, &id, version)?;
    if &a.agent_name != name {
        return Err(ApiError::not_found());
    }
    state.db.with(|c| {
        let n = c.execute("INSERT OR IGNORE INTO acknowledgements(audit_id, version, actor, at) VALUES (?1, ?2, ?3, ?4)", params![id, version, actor.id(), now()])?;
        if n > 0 {
            event(c, &id, &actor, "acknowledged", Some(version))?;
        }
        Ok(())
    })?;
    Ok(Json(view(&state, &actor, &a)?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventRow {
    actor: String,
    action: String,
    version: Option<u32>,
    at: String,
}

pub async fn events(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
) -> ApiResult<Json<Vec<EventRow>>> {
    actor.require_supervisor()?;
    load_audit(&state, &id)?;
    Ok(Json(state.db.with(|c| {
        let mut st = c.prepare(
            "SELECT actor, action, version, at FROM audit_events WHERE audit_id = ?1 ORDER BY id",
        )?;
        st.query_map(params![id], |r| {
            Ok(EventRow {
                actor: r.get(0)?,
                action: r.get(1)?,
                version: r.get(2)?,
                at: r.get(3)?,
            })
        })?
        .collect()
    })?))
}
