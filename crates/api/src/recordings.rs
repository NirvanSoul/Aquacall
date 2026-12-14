//! Recordings: upload (temporary copy only), diagnosis, peaks, analysis and
//! role confirmation. The original audio is never persisted: the uploaded
//! copy is deleted right after decoding (biblia §03 «Demo/MVP local»).

use crate::actor::Actor;
use crate::db::to_json;
use crate::diarization;
use crate::error::{ApiError, ApiResult};
use crate::{AppState, now};
use audio_core::{AudioReport, ChannelDiagnostics, ChannelLayoutClass};
use axum::Json;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::StatusCode;
use domain::*;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use tokio::io::AsyncWriteExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub id: String,
    /// Neutral label typed by the supervisor (e.g. CALL-0042). Never the file name.
    pub label: String,
    pub fingerprint: String,
    pub file_size_bytes: u64,
    pub container: String,
    pub duration_ms: u64,
    pub original_sample_rate_hz: u32,
    pub channel_count: u16,
    pub layout: ChannelLayoutClass,
    pub diagnostics: ChannelDiagnostics,
    pub decode_errors: u32,
    pub analysis_id: String,
    pub created_at: String,
    /// When the call was recorded, as far as the browser knows (the file's
    /// last-modified time, RFC 3339). Shown in the report as the call's date.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recorded_at: Option<String>,
}

/// Parsed multipart upload.
struct Upload {
    label: String,
    path: std::path::PathBuf,
    num_speakers: Option<u32>,
    recorded_at: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingWithAnalysis {
    pub recording: Recording,
    pub analysis: Analysis,
    pub reused: bool,
}

/// Receive the multipart upload into a temp file.
async fn receive_upload(state: &AppState, mut mp: Multipart) -> ApiResult<Upload> {
    let mut label = String::new();
    let mut num_speakers = None;
    let mut recorded_at = None;
    let mut path = None;
    while let Some(mut field) = mp
        .next_field()
        .await
        .map_err(|_| ApiError::bad_request("Formulario no válido"))?
    {
        match field.name() {
            Some("label") => {
                label = field
                    .text()
                    .await
                    .map_err(|_| ApiError::bad_request("Etiqueta no válida"))?
                    .trim()
                    .to_string()
            }
            Some("recordedAt") => {
                // Only a well-formed RFC 3339 timestamp is kept; anything else is ignored.
                let t = field.text().await.unwrap_or_default();
                let t = t.trim();
                recorded_at =
                    time::OffsetDateTime::parse(t, &time::format_description::well_known::Rfc3339)
                        .ok()
                        .map(|_| t.to_string());
            }
            Some("numSpeakers") => {
                let t = field.text().await.unwrap_or_default();
                num_speakers = t.trim().parse::<u32>().ok().filter(|n| (1..=6).contains(n));
            }
            Some("file") => {
                let p = state
                    .tmp_dir
                    .join(format!("{}.upload", uuid::Uuid::new_v4()));
                let mut f = tokio::fs::File::create(&p)
                    .await
                    .map_err(|_| ApiError::internal())?;
                let mut written: u64 = 0;
                loop {
                    let chunk = match field.chunk().await {
                        Ok(Some(c)) => c,
                        Ok(None) => break,
                        Err(_) => {
                            let _ = tokio::fs::remove_file(&p).await;
                            return Err(ApiError::bad_request("Subida interrumpida"));
                        }
                    };
                    written += chunk.len() as u64;
                    if written > state.limits.max_bytes {
                        drop(f);
                        let _ = tokio::fs::remove_file(&p).await;
                        return Err(ApiError::new(
                            StatusCode::PAYLOAD_TOO_LARGE,
                            "too_large",
                            "El archivo supera el tamaño máximo (100 MiB)",
                        ));
                    }
                    f.write_all(&chunk)
                        .await
                        .map_err(|_| ApiError::internal())?;
                }
                f.flush().await.map_err(|_| ApiError::internal())?;
                path = Some(p);
            }
            _ => {}
        }
    }
    let path = path.ok_or_else(|| ApiError::bad_request("Falta el archivo de audio"))?;
    if label.chars().count() > 40 {
        let _ = tokio::fs::remove_file(&path).await;
        return Err(ApiError::bad_request(
            "La etiqueta admite como máximo 40 caracteres",
        ));
    }
    Ok(Upload {
        label,
        path,
        num_speakers,
        recorded_at,
    })
}

fn audio_error(e: audio_core::AudioError) -> ApiError {
    use audio_core::AudioError::*;
    let status = match e {
        TooLarge(_) => StatusCode::PAYLOAD_TOO_LARGE,
        Unsupported | NoAudioTrack | TooManyChannels(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
        Io(_) => return ApiError::internal(),
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    };
    let code = match e {
        TooLarge(_) => "too_large",
        Unsupported => "unsupported_format",
        TooLong => "too_long",
        _ => "decode_failed",
    };
    ApiError::new(status, code, e.to_string())
}

/// Decode a temp upload off the async reactor, then delete it.
async fn decode(
    state: &AppState,
    path: std::path::PathBuf,
) -> ApiResult<(AudioReport, Option<audio_core::Mono16k>)> {
    let limits = state.limits;
    let p2 = path.clone();
    let res = tokio::task::spawn_blocking(move || audio_core::analyze_file(&p2, limits, true))
        .await
        .map_err(|_| ApiError::internal())?;
    let _ = tokio::fs::remove_file(&path).await;
    res.map_err(audio_error)
}

fn mode_of(layout: ChannelLayoutClass) -> AudioMode {
    match layout {
        ChannelLayoutClass::Mono => AudioMode::Mono,
        ChannelLayoutClass::DualChannelCandidate => AudioMode::DualChannelCandidate,
        ChannelLayoutClass::DualMonoOrMixed => AudioMode::DualMonoOrMixed,
        ChannelLayoutClass::Ambiguous => AudioMode::Ambiguous,
    }
}

/// Weak, explicitly-labelled role proposal: the first speaker is usually the
/// agent greeting. Always low confidence; a person must confirm.
pub fn propose_roles_by_order(speakers: &mut [Speaker], turns: &[Turn]) {
    let mut first: Vec<(u64, String)> = speakers
        .iter()
        .filter_map(|s| {
            turns
                .iter()
                .filter(|t| t.speaker_id == s.id && t.end_ms - t.start_ms >= 500)
                .map(|t| t.start_ms)
                .min()
                .map(|m| (m, s.id.clone()))
        })
        .collect();
    first.sort();
    for (i, (start, id)) in first.iter().enumerate() {
        let Some(s) = speakers.iter_mut().find(|s| &s.id == id) else {
            continue;
        };
        let (role, reason) = match i {
            0 => (
                Role::Agent,
                "Es quien habla primero (pista débil: suele ser el saludo del gestor). Confírmalo escuchando.",
            ),
            1 => (
                Role::Customer,
                "Segundo interlocutor en intervenir (pista débil). Confírmalo escuchando.",
            ),
            _ => (
                Role::Unknown,
                "Interlocutor adicional: puede ser IVR, otro gestor o un tercero.",
            ),
        };
        s.proposed_role = role;
        s.confidence = Confidence::Low;
        s.evidence.push(Evidence {
            kind: EvidenceKind::Context,
            range: Some(TimeRange::new(*start, start + 3000)),
            reason: reason.into(),
        });
    }
}

fn build_analysis(recording_id: &str, report: &AudioReport) -> Analysis {
    let mode = mode_of(report.layout);
    let mut speakers = Vec::new();
    let mut turns = Vec::new();
    let mut notes = report.diagnostics.reasons.clone();
    let status = if mode == AudioMode::DualChannelCandidate {
        for (ch, label) in [(0u8, "Canal izquierdo (L)"), (1u8, "Canal derecho (R)")] {
            let id = format!("ch{ch}");
            speakers.push(Speaker {
                id: id.clone(),
                label: label.into(),
                physical_channel: Some(ch),
                proposed_role: Role::Unknown,
                confirmed_role: None,
                confidence: Confidence::Low,
                evidence: vec![],
            });
            for &(s, e) in &report.activity[ch as usize] {
                if e > s {
                    turns.push(Turn {
                        start_ms: s,
                        end_ms: e,
                        speaker_id: id.clone(),
                        source: TurnSource::Vad,
                        role_override: None,
                    });
                }
            }
        }
        propose_roles_by_order(&mut speakers, &turns);
        notes.push("Turnos por actividad acústica (energía) en cada canal; no es una detección de voz validada.".into());
        notes.push("El perfil de origen (qué canal es el gestor) no está validado para AquaService: confirma escuchando.".into());
        AnalysisStatus::NeedsReview
    } else {
        notes.push("Audio mezclado: una sola onda. Los turnos por hablante requieren diarización o marcado manual; no se separan las voces.".into());
        AnalysisStatus::Pending
    };
    Analysis {
        schema_version: 1,
        id: format!("an-{}", uuid::Uuid::new_v4()),
        recording_id: recording_id.into(),
        recording_fingerprint: report.fingerprint_sha256.clone(),
        duration_ms: report.duration_ms,
        original_sample_rate_hz: report.original_sample_rate_hz,
        channel_count: report.channel_count,
        mode,
        status,
        speakers,
        turns,
        model_versions: BTreeMap::from([("audio-core".into(), audio_core::CONFIG_VERSION.into())]),
        config_version: audio_core::CONFIG_VERSION.into(),
        roles_revision: 0,
        notes,
    }
}

pub fn save_analysis(state: &AppState, a: &Analysis) -> rusqlite::Result<()> {
    state.db.with(|c| {
        c.execute(
            "INSERT INTO analyses(id, recording_id, doc, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at",
            params![a.id, a.recording_id, to_json(a), now()],
        )
        .map(|_| ())
    })
}

pub fn load_analysis(state: &AppState, id: &str) -> ApiResult<Analysis> {
    state
        .db
        .get_doc::<Analysis>("analyses", id)?
        .ok_or_else(ApiError::not_found)
}

pub fn load_recording(state: &AppState, id: &str) -> ApiResult<Recording> {
    state
        .db
        .get_doc::<Recording>("recordings", id)?
        .ok_or_else(ApiError::not_found)
}

/// Start diarization (if the audio is mixed) from a decoded mono 16 kHz signal.
async fn maybe_start_diarization(
    state: &AppState,
    analysis: &mut Analysis,
    mono: Option<audio_core::Mono16k>,
    num_speakers: Option<u32>,
) -> ApiResult<()> {
    if analysis.mode == AudioMode::DualChannelCandidate {
        return Ok(());
    }
    let Some(mono) = mono else { return Ok(()) };
    if !state.worker.available() {
        diarization::mark_unavailable(
            analysis,
            "El módulo de diarización local no está instalado. Marca los turnos manualmente.",
        );
        save_analysis(state, analysis)?;
        return Ok(());
    }
    let wav = state.tmp_dir.join(format!("{}.wav", uuid::Uuid::new_v4()));
    let wav2 = wav.clone();
    tokio::task::spawn_blocking(move || audio_core::write_wav_pcm16(&wav2, &mono.samples, 16_000))
        .await
        .map_err(|_| ApiError::internal())?
        .map_err(|_| ApiError::internal())?;
    analysis.status = AnalysisStatus::Processing;
    save_analysis(state, analysis)?;
    diarization::spawn_job(state.clone(), analysis.id.clone(), wav, num_speakers);
    Ok(())
}

pub async fn create_recording(
    State(state): State<AppState>,
    actor: Actor,
    mp: Multipart,
) -> ApiResult<(StatusCode, Json<RecordingWithAnalysis>)> {
    actor.require_supervisor()?;
    let Upload {
        label,
        path,
        num_speakers,
        recorded_at,
    } = receive_upload(&state, mp).await?;
    let (report, mono) = decode(&state, path).await?;

    // Idempotent by fingerprint: the same file opens the same recording.
    let existing: Option<String> = state.db.with(|c| {
        use rusqlite::OptionalExtension;
        c.query_row(
            "SELECT id FROM recordings WHERE fingerprint = ?1",
            params![report.fingerprint_sha256],
            |r| r.get(0),
        )
        .optional()
    })?;
    if let Some(id) = existing {
        let recording = load_recording(&state, &id)?;
        let analysis = load_analysis(&state, &recording.analysis_id)?;
        return Ok((
            StatusCode::OK,
            Json(RecordingWithAnalysis {
                recording,
                analysis,
                reused: true,
            }),
        ));
    }

    let id = format!("rec-{}", uuid::Uuid::new_v4());
    // No reference typed: name the call by date (the UI sends the file's date;
    // this is only the fallback, the upload date).
    let label = if label.is_empty() {
        let d = time::OffsetDateTime::now_utc().date();
        format!("{:02}/{:02}/{}", d.day(), u8::from(d.month()), d.year())
    } else {
        label
    };
    let mut analysis = build_analysis(&id, &report);
    let recording = Recording {
        id: id.clone(),
        label,
        fingerprint: report.fingerprint_sha256.clone(),
        file_size_bytes: report.file_size_bytes,
        container: report.container.clone(),
        duration_ms: report.duration_ms,
        original_sample_rate_hz: report.original_sample_rate_hz,
        channel_count: report.channel_count,
        layout: report.layout,
        diagnostics: report.diagnostics.clone(),
        decode_errors: report.decode_errors,
        analysis_id: analysis.id.clone(),
        created_at: now(),
        recorded_at,
    };
    state.db.with(|c| {
        c.execute(
            "INSERT INTO recordings(id, fingerprint, doc, peaks, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![recording.id, recording.fingerprint, to_json(&recording), to_json(&report.peaks), recording.created_at],
        )
        .map(|_| ())
    })?;
    save_analysis(&state, &analysis)?;
    maybe_start_diarization(&state, &mut analysis, mono, num_speakers).await?;
    tracing::info!(recording = %recording.id, duration_ms = recording.duration_ms, channels = recording.channel_count, "recording analyzed");
    Ok((
        StatusCode::CREATED,
        Json(RecordingWithAnalysis {
            recording,
            analysis,
            reused: false,
        }),
    ))
}

/// Re-run diarization: the supervisor re-supplies the same file (verified by
/// fingerprint) because the backend does not keep audio.
pub async fn reanalyze(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    mp: Multipart,
) -> ApiResult<Json<Analysis>> {
    actor.require_supervisor()?;
    let recording = load_recording(&state, &id)?;
    let Upload {
        path, num_speakers, ..
    } = receive_upload(&state, mp).await?;
    let (report, mono) = decode(&state, path).await?;
    if report.fingerprint_sha256 != recording.fingerprint {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "fingerprint_mismatch",
            "El archivo no coincide con la grabación auditada (huella distinta).",
        ));
    }
    let mut analysis = load_analysis(&state, &recording.analysis_id)?;
    if analysis.status == AnalysisStatus::Processing {
        return Err(ApiError::conflict("El análisis ya está en curso"));
    }
    if analysis.mode == AudioMode::DualChannelCandidate {
        return Err(ApiError::bad_request(
            "La grabación tiene canales independientes: no necesita diarización.",
        ));
    }
    maybe_start_diarization(&state, &mut analysis, mono, num_speakers).await?;
    Ok(Json(analysis))
}

pub async fn list_recordings(
    State(state): State<AppState>,
    actor: Actor,
) -> ApiResult<Json<Vec<Recording>>> {
    actor.require_supervisor()?;
    Ok(Json(state.db.list_docs(
        "SELECT doc FROM recordings ORDER BY created_at DESC LIMIT 200",
    )?))
}

/// Agents may read a recording only through one of their published audits.
pub fn can_read_recording(state: &AppState, actor: &Actor, recording_id: &str) -> ApiResult<bool> {
    match actor {
        Actor::Supervisor(_) => Ok(true),
        Actor::Agent(name) => Ok(state.db.with(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM audits a JOIN audit_versions v ON v.audit_id = a.id WHERE a.recording_id = ?1 AND a.agent_name = ?2",
                params![recording_id, name],
                |r| r.get::<_, i64>(0),
            )
        })? > 0),
    }
}

pub async fn get_recording(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
) -> ApiResult<Json<RecordingWithAnalysis>> {
    if !can_read_recording(&state, &actor, &id)? {
        return Err(ApiError::not_found());
    }
    let recording = load_recording(&state, &id)?;
    let analysis = load_analysis(&state, &recording.analysis_id)?;
    Ok(Json(RecordingWithAnalysis {
        recording,
        analysis,
        reused: false,
    }))
}

#[derive(Deserialize)]
pub struct PeaksQuery {
    pps: Option<u32>,
}

#[derive(Serialize)]
pub struct PeaksResponse {
    pps: u32,
    channels: Vec<Vec<f32>>,
}

pub async fn get_peaks(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<PeaksQuery>,
) -> ApiResult<Json<PeaksResponse>> {
    if !can_read_recording(&state, &actor, &id)? {
        return Err(ApiError::not_found());
    }
    let pps = q.pps.unwrap_or(50);
    if ![1, 2, 4, 5, 10, 20, 25, 50, 100].contains(&pps) {
        return Err(ApiError::bad_request("Resolución de peaks no válida"));
    }
    let raw: String = state.db.with(|c| {
        c.query_row(
            "SELECT peaks FROM recordings WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
    })?;
    let peaks: Vec<Vec<f32>> = serde_json::from_str(&raw)?;
    Ok(Json(PeaksResponse {
        pps,
        channels: peaks.iter().map(|p| audio_core::peaks_at(p, pps)).collect(),
    }))
}

pub async fn get_analysis(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
) -> ApiResult<Json<Analysis>> {
    let a = load_analysis(&state, &id)?;
    if !can_read_recording(&state, &actor, &a.recording_id)? {
        return Err(ApiError::not_found());
    }
    Ok(Json(a))
}

pub async fn cancel_analysis(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
) -> ApiResult<Json<Analysis>> {
    actor.require_supervisor()?;
    let mut a = load_analysis(&state, &id)?;
    if a.status != AnalysisStatus::Processing {
        return Err(ApiError::conflict("El análisis no está en curso"));
    }
    diarization::cancel(&state, &id);
    diarization::mark_unavailable(
        &mut a,
        "Diarización cancelada por el supervisor. Puedes marcar los turnos manualmente o relanzarla.",
    );
    save_analysis(&state, &a)?;
    Ok(Json(a))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RolesUpdate {
    expected_revision: u32,
    speakers: Vec<Speaker>,
    turns: Vec<Turn>,
}

/// Confirm/correct roles and turns. Optimistic concurrency on roles_revision.
pub async fn put_roles(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    Json(body): Json<RolesUpdate>,
) -> ApiResult<Json<Analysis>> {
    actor.require_supervisor()?;
    let mut a = load_analysis(&state, &id)?;
    if body.expected_revision != a.roles_revision {
        return Err(ApiError::conflict(
            "Los roles cambiaron en otra pestaña. Recarga para continuar.",
        ));
    }
    if a.status == AnalysisStatus::Processing {
        return Err(ApiError::conflict(
            "Espera a que termine el análisis o cancélalo.",
        ));
    }
    if body.speakers.len() > 12 || body.turns.len() > 20_000 {
        return Err(ApiError::bad_request("Demasiados hablantes o turnos"));
    }
    let mut ids = std::collections::BTreeSet::new();
    for s in &body.speakers {
        if s.id.is_empty() || s.id.len() > 40 || !ids.insert(s.id.clone()) {
            return Err(ApiError::bad_request(
                "Identificador de hablante no válido o duplicado",
            ));
        }
        if s.label.chars().count() > 60 {
            return Err(ApiError::bad_request(
                "Etiqueta de hablante demasiado larga",
            ));
        }
        let original = a.speakers.iter().find(|o| o.id == s.id);
        if original.map(|o| o.physical_channel).unwrap_or(None) != s.physical_channel {
            return Err(ApiError::bad_request(
                "No se puede cambiar el canal físico de un hablante",
            ));
        }
    }
    validate_turns(&body.turns, &body.speakers, a.duration_ms).map_err(ApiError::bad_request)?;

    // Keep server-side proposals/evidence; record manual confirmations.
    let at = now();
    let mut speakers = Vec::with_capacity(body.speakers.len());
    for s in body.speakers {
        let mut merged = a
            .speakers
            .iter()
            .find(|o| o.id == s.id)
            .cloned()
            .unwrap_or_else(|| Speaker {
                id: s.id.clone(),
                label: s.label.clone(),
                physical_channel: None,
                proposed_role: Role::Unknown,
                confirmed_role: None,
                confidence: Confidence::Low,
                evidence: vec![],
            });
        merged.label = s.label;
        if s.confirmed_role != merged.confirmed_role {
            if let Some(r) = s.confirmed_role {
                merged.evidence.push(Evidence {
                    kind: EvidenceKind::Manual,
                    range: None,
                    reason: format!("Rol {} confirmado por {} ({at})", role_es(r), actor.name()),
                });
            }
            merged.confirmed_role = s.confirmed_role;
        }
        speakers.push(merged);
    }
    a.speakers = speakers;
    a.turns = body.turns;
    a.turns.sort_by_key(|t| (t.start_ms, t.end_ms));
    a.roles_revision += 1;
    a.status = if a.roles_resolved() && !a.turns.is_empty() {
        AnalysisStatus::Confirmed
    } else {
        AnalysisStatus::NeedsReview
    };
    save_analysis(&state, &a)?;
    Ok(Json(a))
}

pub fn role_es(r: Role) -> &'static str {
    match r {
        Role::Agent => "Gestor",
        Role::Customer => "Cliente",
        Role::Other => "Otro",
        Role::Unknown => "Por identificar",
    }
}
