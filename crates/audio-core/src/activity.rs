//! Energy statistics per 10 ms window, acoustic-activity detection and
//! channel-layout classification. Thresholds are experimental (see
//! `CONFIG_VERSION`) and must be calibrated with fixtures/authorized data.

use crate::{ChannelDiagnostics, ChannelLayoutClass};

const SILENCE_DB: f32 = -120.0;
/// Minimum absolute level for activity, dBFS.
const ABS_FLOOR_DB: f32 = -55.0;
/// Activity threshold above the estimated noise floor, dB.
const ABOVE_FLOOR_DB: f32 = 12.0;
/// In stereo, a window is attributed to a channel only if that channel is
/// not this many dB below the other (crosstalk/leakage suppression).
const LEAKAGE_DB: f32 = 12.0;
/// Dominance margin for the dual-channel heuristic.
const DOMINANCE_DB: f32 = 12.0;
const DUAL_MONO_CORR: f64 = 0.98;
const DOMINANCE_MIN_FRACTION: f64 = 0.6;
/// Each channel must dominate in at least this share of the dominant windows.
const ALTERNATION_MIN: f64 = 0.1;
const MIN_SPEECH_WIN: usize = 25; // 250 ms
const MIN_GAP_WIN: usize = 30; // 300 ms
const PAD_WIN: usize = 10; // 100 ms

pub struct WindowStats {
    channels: usize,
    win_len: usize,
    // running accumulators for the current window
    cur_n: usize,
    cur_sumsq: Vec<f64>,
    cur_max: Vec<f32>,
    cur_cross: f64,
    // results
    db: Vec<Vec<f32>>,
    peaks: Vec<Vec<f32>>,
    corr: Vec<f32>,
    clipped: u64,
    total: u64,
}

pub struct FinishedStats {
    pub channels: usize,
    pub db: Vec<Vec<f32>>,
    pub peaks: Vec<Vec<f32>>,
    pub corr: Vec<f32>,
    pub clipping_fraction: f64,
}

impl WindowStats {
    pub fn new(channels: usize, sample_rate: u32) -> Self {
        Self {
            channels,
            win_len: ((sample_rate as u64 * crate::WINDOW_MS) / 1000).max(1) as usize,
            cur_n: 0,
            cur_sumsq: vec![0.0; channels],
            cur_max: vec![0.0; channels],
            cur_cross: 0.0,
            db: vec![Vec::new(); channels],
            peaks: vec![Vec::new(); channels],
            corr: Vec::new(),
            clipped: 0,
            total: 0,
        }
    }

    #[allow(clippy::needless_range_loop)] // per-sample DSP indexing is clearer here
    pub fn push(&mut self, planes: &[Vec<f32>], frames: usize) {
        for i in 0..frames {
            for c in 0..self.channels {
                let s = planes[c][i];
                self.cur_sumsq[c] += (s as f64) * (s as f64);
                let a = s.abs();
                if a > self.cur_max[c] {
                    self.cur_max[c] = a;
                }
                if a >= 0.999 {
                    self.clipped += 1;
                }
            }
            if self.channels == 2 {
                self.cur_cross += planes[0][i] as f64 * planes[1][i] as f64;
            }
            self.total += self.channels as u64;
            self.cur_n += 1;
            if self.cur_n == self.win_len {
                self.flush();
            }
        }
    }

    fn flush(&mut self) {
        if self.cur_n == 0 {
            return;
        }
        for c in 0..self.channels {
            let rms = (self.cur_sumsq[c] / self.cur_n as f64).sqrt();
            let db = if rms > 0.0 {
                (20.0 * rms.log10()) as f32
            } else {
                SILENCE_DB
            };
            self.db[c].push(db.max(SILENCE_DB));
            self.peaks[c].push(self.cur_max[c].min(1.0));
        }
        if self.channels == 2 {
            let den = (self.cur_sumsq[0] * self.cur_sumsq[1]).sqrt();
            self.corr.push(if den > 0.0 {
                (self.cur_cross / den) as f32
            } else {
                0.0
            });
        }
        self.cur_n = 0;
        self.cur_sumsq.iter_mut().for_each(|v| *v = 0.0);
        self.cur_max.iter_mut().for_each(|v| *v = 0.0);
        self.cur_cross = 0.0;
    }

    pub fn finish(mut self) -> FinishedStats {
        self.flush();
        FinishedStats {
            channels: self.channels,
            db: self.db,
            peaks: self.peaks,
            corr: self.corr,
            clipping_fraction: if self.total > 0 {
                self.clipped as f64 / self.total as f64
            } else {
                0.0
            },
        }
    }
}

fn percentile(values: &[f32], p: f64) -> f32 {
    let mut v: Vec<f32> = values.iter().copied().filter(|x| *x > SILENCE_DB).collect();
    if v.is_empty() {
        return SILENCE_DB;
    }
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[((v.len() - 1) as f64 * p).round() as usize]
}

fn thresholds(st: &FinishedStats) -> Vec<f32> {
    st.db
        .iter()
        .map(|d| (percentile(d, 0.10) + ABOVE_FLOOR_DB).max(ABS_FLOOR_DB))
        .collect()
}

/// Raw per-window activity per channel (before smoothing).
fn raw_activity(st: &FinishedStats) -> Vec<Vec<bool>> {
    let thr = thresholds(st);
    let n = st.db.first().map(|d| d.len()).unwrap_or(0);
    (0..st.channels)
        .map(|c| {
            (0..n)
                .map(|w| {
                    let me = st.db[c][w];
                    let above = me >= thr[c];
                    if st.channels == 2 {
                        let other = st.db[1 - c][w];
                        above && me >= other - LEAKAGE_DB
                    } else {
                        above
                    }
                })
                .collect()
        })
        .collect()
}

fn smooth(active: &[bool]) -> Vec<(usize, usize)> {
    // segments [start, end) in windows
    let mut segs: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i < active.len() {
        if active[i] {
            let s = i;
            while i < active.len() && active[i] {
                i += 1;
            }
            segs.push((s, i));
        } else {
            i += 1;
        }
    }
    // close short gaps
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for s in segs {
        match merged.last_mut() {
            Some(last) if s.0 - last.1 < MIN_GAP_WIN => last.1 = s.1,
            _ => merged.push(s),
        }
    }
    // drop short bursts, pad
    let n = active.len();
    let mut out: Vec<(usize, usize)> = Vec::new();
    for (s, e) in merged.into_iter().filter(|(s, e)| e - s >= MIN_SPEECH_WIN) {
        let s = s.saturating_sub(PAD_WIN);
        let e = (e + PAD_WIN).min(n);
        match out.last_mut() {
            Some(last) if s <= last.1 => last.1 = e,
            _ => out.push((s, e)),
        }
    }
    out
}

/// Smoothed activity segments per channel, in window indices.
pub fn detect_activity(st: &FinishedStats) -> Vec<Vec<(usize, usize)>> {
    raw_activity(st).iter().map(|a| smooth(a)).collect()
}

pub fn classify(
    st: &FinishedStats,
    smoothed: &[Vec<(usize, usize)>],
) -> (ChannelLayoutClass, ChannelDiagnostics) {
    let n = st.db.first().map(|d| d.len()).unwrap_or(0).max(1);
    let thr = thresholds(st);
    let any_active: Vec<usize> = (0..n)
        .filter(|&w| (0..st.channels).any(|c| st.db[c][w] >= thr[c]))
        .collect();
    let active_fraction = any_active.len() as f64 / n as f64;
    let total_active_ms: Vec<f64> = smoothed
        .iter()
        .map(|s| s.iter().map(|(a, b)| (b - a) as f64).sum())
        .collect();
    let sum_active: f64 = total_active_ms.iter().sum::<f64>().max(1.0);
    let channel_activity: Vec<f64> = total_active_ms.iter().map(|v| v / sum_active).collect();
    let mut reasons = Vec::new();

    if st.clipping_fraction > 0.001 {
        reasons.push(format!(
            "Saturación detectada en el {:.2} % de las muestras.",
            st.clipping_fraction * 100.0
        ));
    }

    if st.channels == 1 {
        reasons.push(
            "Archivo mono: una sola mezcla; los turnos requieren diarización o marcado manual."
                .into(),
        );
        return (
            ChannelLayoutClass::Mono,
            ChannelDiagnostics {
                active_fraction,
                median_correlation: None,
                dominance_fraction: None,
                channel_activity,
                clipping_fraction: st.clipping_fraction,
                reasons,
            },
        );
    }

    let mut corrs: Vec<f64> = any_active.iter().map(|&w| st.corr[w] as f64).collect();
    corrs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let median_correlation = (!corrs.is_empty()).then(|| corrs[corrs.len() / 2]);
    let left_dominant = any_active
        .iter()
        .filter(|&&w| st.db[0][w] - st.db[1][w] >= DOMINANCE_DB)
        .count();
    let right_dominant = any_active
        .iter()
        .filter(|&&w| st.db[1][w] - st.db[0][w] >= DOMINANCE_DB)
        .count();
    let dominant = left_dominant + right_dominant;
    let dominance_fraction =
        (!any_active.is_empty()).then(|| dominant as f64 / any_active.len() as f64);
    // A real two-sided recording alternates which channel dominates. Pearson
    // correlation ignores level, so crosstalk (each side leaking into the other)
    // looks "identical"; alternating dominance tells the two cases apart.
    let alternates = dominant > 0
        && left_dominant.min(right_dominant) as f64 / dominant as f64 >= ALTERNATION_MIN;
    let two_sided = alternates && dominance_fraction.is_some_and(|d| d >= DOMINANCE_MIN_FRACTION);

    let layout = if active_fraction < 0.01 {
        reasons.push("Casi no hay actividad acústica en la grabación.".into());
        ChannelLayoutClass::Ambiguous
    } else if two_sided && channel_activity.iter().all(|f| *f >= 0.02) {
        reasons.push(format!(
            "En el {:.0} % del tiempo activo un canal domina al otro en ≥ {DOMINANCE_DB} dB, alternando: probable un lado de la conversación por canal.",
            dominance_fraction.unwrap() * 100.0
        ));
        if median_correlation.is_some_and(|c| c > DUAL_MONO_CORR) {
            reasons.push(
                "Cada canal recoge algo de la otra voz (diafonía): al escuchar un solo lado se atenúa fuera de sus turnos."
                    .into(),
            );
        }
        ChannelLayoutClass::DualChannelCandidate
    } else if median_correlation.is_some_and(|c| c > DUAL_MONO_CORR) {
        reasons.push(format!(
            "Los dos canales son prácticamente iguales (correlación mediana {:.3} > {DUAL_MONO_CORR}): probable mezcla duplicada (dual-mono). Se trata como mono.",
            median_correlation.unwrap()
        ));
        ChannelLayoutClass::DualMonoOrMixed
    } else if channel_activity.iter().any(|f| *f < 0.02) {
        reasons.push("Uno de los canales está vacío o casi vacío.".into());
        ChannelLayoutClass::Ambiguous
    } else if dominance_fraction.is_some_and(|d| d >= DOMINANCE_MIN_FRACTION) {
        reasons.push(format!(
            "En el {:.0} % del tiempo activo un canal domina al otro en ≥ {DOMINANCE_DB} dB: probable un lado de la conversación por canal.",
            dominance_fraction.unwrap() * 100.0
        ));
        ChannelLayoutClass::DualChannelCandidate
    } else {
        reasons.push("Los canales no son idénticos pero tampoco claramente independientes: revisar escuchando.".into());
        ChannelLayoutClass::Ambiguous
    };

    (
        layout,
        ChannelDiagnostics {
            active_fraction,
            median_correlation,
            dominance_fraction,
            channel_activity,
            clipping_fraction: st.clipping_fraction,
            reasons,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Synthetic "speech": 300 Hz bursts with an amplitude envelope.
    fn burst(rate: u32, secs: f32, on: &[(f32, f32)], amp: f32) -> Vec<f32> {
        let n = (rate as f32 * secs) as usize;
        (0..n)
            .map(|i| {
                let t = i as f32 / rate as f32;
                let active = on.iter().any(|(s, e)| t >= *s && t < *e);
                if active {
                    amp * (2.0 * std::f32::consts::PI * 300.0 * t).sin()
                } else {
                    0.0005 * ((i * 7919 % 1000) as f32 / 1000.0 - 0.5)
                }
            })
            .collect()
    }

    fn run(planes: Vec<Vec<f32>>, rate: u32) -> (ChannelLayoutClass, Vec<Vec<(usize, usize)>>) {
        let mut st = WindowStats::new(planes.len(), rate);
        let n = planes[0].len();
        st.push(&planes, n);
        let f = st.finish();
        let a = detect_activity(&f);
        (classify(&f, &a).0, a)
    }

    #[test]
    fn independent_stereo_is_dual_candidate() {
        let l = burst(8000, 10.0, &[(0.5, 3.0), (6.0, 8.0)], 0.5);
        let r = burst(8000, 10.0, &[(3.5, 5.5), (8.5, 9.5)], 0.5);
        let (layout, act) = run(vec![l, r], 8000);
        assert_eq!(layout, ChannelLayoutClass::DualChannelCandidate);
        // first left segment starts ~0.5 s (50 windows) minus 100 ms pad
        assert_eq!(act[0][0].0, 40);
    }

    #[test]
    fn duplicated_channels_are_dual_mono() {
        let m = burst(8000, 10.0, &[(0.5, 3.0), (3.5, 5.5), (6.0, 8.0)], 0.5);
        let (layout, _) = run(vec![m.clone(), m], 8000);
        assert_eq!(layout, ChannelLayoutClass::DualMonoOrMixed);
    }

    #[test]
    fn stereo_with_crosstalk_is_still_dual_candidate() {
        // Each side leaks into the other at -14 dB: correlation ≈ 1, but the
        // dominant channel alternates with the speaker.
        let a = burst(8000, 10.0, &[(0.5, 3.0), (6.0, 8.0)], 0.5);
        let b = burst(8000, 10.0, &[(3.5, 5.5), (8.5, 9.5)], 0.5);
        let l: Vec<f32> = a.iter().zip(&b).map(|(x, y)| x + 0.2 * y).collect();
        let r: Vec<f32> = b.iter().zip(&a).map(|(x, y)| x + 0.2 * y).collect();
        let (layout, _) = run(vec![l, r], 8000);
        assert_eq!(layout, ChannelLayoutClass::DualChannelCandidate);
    }

    #[test]
    fn same_mix_at_different_levels_is_not_dual_candidate() {
        let m = burst(8000, 10.0, &[(0.5, 3.0), (3.5, 5.5), (6.0, 8.0)], 0.5);
        let quiet: Vec<f32> = m.iter().map(|x| 0.2 * x).collect();
        let (layout, _) = run(vec![m, quiet], 8000);
        assert_ne!(layout, ChannelLayoutClass::DualChannelCandidate);
    }

    #[test]
    fn empty_channel_is_ambiguous() {
        let l = burst(8000, 10.0, &[(0.5, 3.0), (6.0, 8.0)], 0.5);
        let r = vec![0.0; l.len()];
        let (layout, _) = run(vec![l, r], 8000);
        assert_eq!(layout, ChannelLayoutClass::Ambiguous);
    }

    #[test]
    fn mono_is_mono() {
        let m = burst(16000, 5.0, &[(1.0, 2.0)], 0.3);
        let (layout, act) = run(vec![m], 16000);
        assert_eq!(layout, ChannelLayoutClass::Mono);
        assert_eq!(act[0].len(), 1);
    }
}
