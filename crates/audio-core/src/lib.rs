//! Audio diagnosis with Symphonia: duration, channels, peaks, channel
//! independence classification and a basic energy-based activity detector.
//!
//! What this module does NOT claim: energy activity is «actividad acústica»,
//! not validated speech (Silero VAD is the planned replacement). Channel
//! classification thresholds are experimental (biblia §02) and are
//! reported together with the measurements that produced them.

pub mod activity;
pub mod decode;
pub mod resample;

pub use activity::*;
pub use decode::*;

use serde::{Deserialize, Serialize};

/// Analysis window used for energy statistics and the finest peaks level.
pub const WINDOW_MS: u64 = 10;

/// Version of the thresholds/heuristics below; stored with each analysis.
pub const CONFIG_VERSION: &str = "audio-core-0.2-crosstalk-aware";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChannelLayoutClass {
    Mono,
    DualChannelCandidate,
    DualMonoOrMixed,
    Ambiguous,
}

/// Measurements behind the channel classification, shown to the reviewer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelDiagnostics {
    /// Fraction of 10 ms windows with acoustic activity on any channel.
    pub active_fraction: f64,
    /// Median Pearson correlation L/R over active windows (None if mono/no activity).
    pub median_correlation: Option<f64>,
    /// Fraction of active windows where one channel dominates by ≥ 12 dB.
    pub dominance_fraction: Option<f64>,
    /// Fraction of total active time per channel.
    pub channel_activity: Vec<f64>,
    pub clipping_fraction: f64,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioReport {
    pub fingerprint_sha256: String,
    pub file_size_bytes: u64,
    pub container: String,
    pub duration_ms: u64,
    pub original_sample_rate_hz: u32,
    pub channel_count: u16,
    pub layout: ChannelLayoutClass,
    pub diagnostics: ChannelDiagnostics,
    /// Per channel, max |sample| per 10 ms window (0..1), 3 decimals.
    #[serde(skip)]
    pub peaks: Vec<Vec<f32>>,
    /// Per channel, activity segments in ms.
    pub activity: Vec<Vec<(u64, u64)>>,
    pub decode_errors: u32,
}

#[derive(Debug, thiserror::Error)]
pub enum AudioError {
    #[error("archivo demasiado grande ({0} bytes)")]
    TooLarge(u64),
    #[error("formato no reconocido o no soportado")]
    Unsupported,
    #[error("no hay pista de audio decodificable")]
    NoAudioTrack,
    #[error("la grabación supera la duración máxima permitida")]
    TooLong,
    #[error("solo se admiten grabaciones mono o estéreo (encontrados {0} canales)")]
    TooManyChannels(usize),
    #[error("el audio no se pudo decodificar: {0}")]
    Decode(String),
    #[error("la grabación está vacía")]
    Empty,
    #[error("error de E/S")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_bytes: u64,
    pub max_duration_ms: u64,
}

impl Default for Limits {
    fn default() -> Self {
        // Biblia §02: 60 min / 100 MiB provisional local budget.
        Self {
            max_bytes: 100 * 1024 * 1024,
            max_duration_ms: 60 * 60 * 1000,
        }
    }
}

/// Downsample 10 ms peaks into `per_second` buckets (max of maxima).
pub fn peaks_at(peaks: &[f32], per_second: u32) -> Vec<f32> {
    let per_second = per_second.clamp(1, 100) as usize;
    let group = 100 / per_second;
    peaks
        .chunks(group.max(1))
        .map(|c| (c.iter().copied().fold(0.0f32, f32::max) * 1000.0).round() / 1000.0)
        .collect()
}
