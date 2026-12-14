//! Local diarization worker adapter (`SpeakerDiarizer` port). Runs the
//! Python worker as a child process with a JSON protocol, timeout and
//! cancellation. The temporary WAV is always removed.

use crate::AppState;
use crate::recordings::{load_analysis, propose_roles_by_order, save_analysis};
use domain::*;
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Clone)]
pub struct WorkerConfig {
    pub python: PathBuf,
    pub script: PathBuf,
    pub timeout: Duration,
}

impl WorkerConfig {
    pub fn available(&self) -> bool {
        self.python.is_file() && self.script.is_file()
    }

    /// Best-effort check of the local Hugging Face cache (no network).
    pub fn model_downloaded(&self) -> bool {
        let hub = std::env::var("HF_HUB_CACHE")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                std::env::var("HF_HOME")
                    .map(|h| PathBuf::from(h).join("hub"))
                    .unwrap_or_else(|_| {
                        PathBuf::from(std::env::var("HOME").unwrap_or_default())
                            .join(".cache/huggingface/hub")
                    })
            });
        hub.join("models--pyannote--speaker-diarization-community-1/snapshots")
            .read_dir()
            .map(|mut d| d.next().is_some())
            .unwrap_or(false)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerTurn {
    start_ms: u64,
    end_ms: u64,
    speaker: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerOutput {
    ok: bool,
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    turns: Vec<WorkerTurn>,
    #[serde(default)]
    model_versions: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    elapsed_ms: Option<u64>,
    #[serde(default)]
    rtf: Option<f64>,
}

/// Manual fallback: two empty manual speakers so the supervisor can mark
/// turns by selecting intervals. Nothing is attributed automatically.
pub fn mark_unavailable(a: &mut Analysis, reason: &str) {
    a.status = AnalysisStatus::AnalysisUnavailable;
    a.notes.push(reason.to_string());
    if a.speakers.is_empty() {
        for (id, label, role) in [
            ("M-agent", "Gestor (marcado manual)", Role::Agent),
            ("M-customer", "Cliente (marcado manual)", Role::Customer),
        ] {
            a.speakers.push(Speaker {
                id: id.into(),
                label: label.into(),
                physical_channel: None,
                proposed_role: role,
                confirmed_role: Some(role),
                confidence: Confidence::High,
                evidence: vec![Evidence {
                    kind: EvidenceKind::Manual,
                    range: None,
                    reason: "Turnos marcados manualmente por el supervisor".into(),
                }],
            });
        }
    }
}

pub fn cancel(state: &AppState, analysis_id: &str) {
    if let Some((h, wav)) = state.jobs.lock().unwrap().remove(analysis_id) {
        h.abort(); // drops the child → kill_on_drop
        let _ = std::fs::remove_file(wav);
    }
}

pub fn spawn_job(state: AppState, analysis_id: String, wav: PathBuf, num_speakers: Option<u32>) {
    let st = state.clone();
    let id = analysis_id.clone();
    let wav_path = wav.clone();
    let handle = tokio::spawn(async move {
        let result = run_worker(&st, &wav, num_speakers).await;
        let _ = tokio::fs::remove_file(&wav).await;
        st.jobs.lock().unwrap().remove(&id);
        let Ok(mut a) = load_analysis(&st, &id) else {
            return;
        };
        if a.status != AnalysisStatus::Processing {
            return; // cancelled meanwhile
        }
        match result {
            Ok(out) => apply_result(&mut a, out),
            Err(msg) => mark_unavailable(&mut a, &msg),
        }
        if let Err(e) = save_analysis(&st, &a) {
            tracing::error!(error = %e, "could not save diarization result");
        }
    });
    state
        .jobs
        .lock()
        .unwrap()
        .insert(analysis_id, (handle.abort_handle(), wav_path));
}

fn apply_result(a: &mut Analysis, out: WorkerOutput) {
    let mut labels: Vec<String> = out.turns.iter().map(|t| t.speaker.clone()).collect();
    labels.sort();
    labels.dedup();
    a.speakers = labels
        .iter()
        .enumerate()
        .map(|(i, l)| Speaker {
            id: format!("S{i}"),
            label: format!("Hablante {} (agrupación automática)", i + 1),
            physical_channel: None,
            proposed_role: Role::Unknown,
            confirmed_role: None,
            confidence: Confidence::Low,
            evidence: vec![Evidence {
                kind: EvidenceKind::Context,
                range: None,
                reason: format!("Agrupación de voz «{l}» del modelo de diarización"),
            }],
        })
        .collect();
    a.turns = out
        .turns
        .iter()
        .filter(|t| t.end_ms > t.start_ms)
        .map(|t| {
            let idx = labels.iter().position(|l| l == &t.speaker).unwrap_or(0);
            Turn {
                start_ms: t.start_ms,
                end_ms: t.end_ms.min(a.duration_ms),
                speaker_id: format!("S{idx}"),
                source: TurnSource::Diarization,
                role_override: None,
            }
        })
        .filter(|t| t.end_ms > t.start_ms)
        .collect();
    propose_roles_by_order(&mut a.speakers, &a.turns);
    a.model_versions.extend(out.model_versions);
    if let (Some(ms), Some(rtf)) = (out.elapsed_ms, out.rtf) {
        a.notes.push(format!(
            "Diarización local completada en {:.1} s (RTF {rtf}).",
            ms as f64 / 1000.0
        ));
    }
    a.notes.push("Diarización: distingue turnos sobre la mezcla, no separa las voces. Los solapamientos se conservan.".into());
    if labels.len() != 2 {
        a.notes.push(format!("Se detectaron {} agrupaciones de voz: revisa si hay IVR, transferencia o errores de agrupación.", labels.len()));
    }
    a.status = if a.speakers.is_empty() {
        AnalysisStatus::AnalysisUnavailable
    } else {
        AnalysisStatus::NeedsReview
    };
}

async fn run_worker(
    state: &AppState,
    wav: &Path,
    num_speakers: Option<u32>,
) -> Result<WorkerOutput, String> {
    let cfg = &state.worker;
    let mut child = tokio::process::Command::new(&cfg.python)
        .arg(&cfg.script)
        .env("HF_HUB_OFFLINE", "1")
        .env("PYANNOTE_METRICS_ENABLED", "false")
        .env("HF_HUB_DISABLE_TELEMETRY", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "No se pudo iniciar el módulo de diarización local.".to_string())?;

    let req = serde_json::json!({
        "wavPath": wav,
        "numSpeakers": num_speakers,
        "minSpeakers": if num_speakers.is_none() { Some(1) } else { None },
        "maxSpeakers": if num_speakers.is_none() { Some(4) } else { None },
    });
    let mut stdin = child.stdin.take().unwrap();
    stdin
        .write_all(req.to_string().as_bytes())
        .await
        .map_err(|_| "Error comunicando con el worker".to_string())?;
    drop(stdin);
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();

    let fut = async {
        let mut out = String::new();
        let mut err = String::new();
        let (r1, r2, status) = tokio::join!(
            stdout.read_to_string(&mut out),
            stderr.read_to_string(&mut err),
            child.wait()
        );
        let _ = (r1, r2);
        (out, err, status)
    };
    let (out, err, status) = tokio::time::timeout(cfg.timeout, fut)
        .await
        .map_err(|_| "La diarización superó el tiempo máximo y se canceló.".to_string())?;
    // stderr may contain library warnings; log only its size, never content.
    tracing::info!(stderr_bytes = err.len(), exit = ?status.as_ref().ok().and_then(|s| s.code()), "diarization worker finished");
    let parsed: WorkerOutput = serde_json::from_str(out.trim())
        .map_err(|_| "El worker devolvió una respuesta no válida.".to_string())?;
    if !parsed.ok {
        return Err(format!(
            "Diarización no disponible ({}): {}",
            parsed.code.unwrap_or_default(),
            parsed.message.unwrap_or_default()
        ));
    }
    Ok(parsed)
}
