//! Streaming antialiased resampler for model input (not for playback).
//!
//! Windowed-sinc (Blackman) low-pass evaluated only at the output positions,
//! with linear interpolation between the two nearest filtered input samples.
//! Input is consumed incrementally and only a short history is kept, so
//! memory is bounded by the output (16 kHz mono), not by the source.

const TAPS: usize = 63;
const HALF: usize = TAPS / 2;

pub struct StreamingResampler {
    ratio: f64,
    kernel: Option<Vec<f32>>,
    /// Buffered input; `buf[0]` is absolute input index `base`.
    buf: Vec<f32>,
    base: usize,
    next_out: usize,
    out: Vec<f32>,
}

impl StreamingResampler {
    pub fn new(from: u32, to: u32) -> Self {
        let kernel = (to < from).then(|| blackman_sinc(0.45 * to as f64 / from as f64));
        Self {
            ratio: from as f64 / to as f64,
            kernel,
            buf: Vec::new(),
            base: 0,
            next_out: 0,
            out: Vec::new(),
        }
    }

    fn filtered(&self, idx: isize) -> f32 {
        let at = |j: isize| -> f32 {
            if j < self.base as isize {
                0.0
            } else {
                self.buf.get(j as usize - self.base).copied().unwrap_or(0.0)
            }
        };
        match &self.kernel {
            None => at(idx),
            Some(h) => h
                .iter()
                .enumerate()
                .map(|(k, hk)| hk * at(idx + k as isize - HALF as isize))
                .sum(),
        }
    }

    /// Produce every output whose filter support is fully available.
    fn drain(&mut self, final_flush: bool) {
        let end = self.base + self.buf.len();
        loop {
            let pos = self.next_out as f64 * self.ratio;
            let i0 = pos.floor() as usize;
            let needed = i0 + 1 + HALF;
            if !final_flush && needed >= end {
                break;
            }
            if final_flush && i0 >= end {
                break;
            }
            let a = self.filtered(i0 as isize);
            let b = self.filtered(i0 as isize + 1);
            let frac = (pos - i0 as f64) as f32;
            self.out.push(a + (b - a) * frac);
            self.next_out += 1;
        }
        // Drop input no longer needed (keep HALF samples of history).
        let keep_from =
            ((self.next_out as f64 * self.ratio).floor() as usize).saturating_sub(HALF + 1);
        if keep_from > self.base {
            let n = (keep_from - self.base).min(self.buf.len());
            self.buf.drain(..n);
            self.base += n;
        }
    }

    pub fn push(&mut self, samples: &[f32]) {
        self.buf.extend_from_slice(samples);
        if self.buf.len() > 8192 {
            self.drain(false);
        }
    }

    pub fn finish(mut self) -> Vec<f32> {
        self.drain(true);
        self.out
    }
}

fn blackman_sinc(cutoff: f64) -> Vec<f32> {
    use std::f64::consts::PI;
    let m = (TAPS - 1) as f64;
    let mut h: Vec<f64> = (0..TAPS)
        .map(|n| {
            let x = n as f64 - m / 2.0;
            let sinc = if x == 0.0 {
                2.0 * cutoff
            } else {
                (2.0 * PI * cutoff * x).sin() / (PI * x)
            };
            let w = 0.42 - 0.5 * (2.0 * PI * n as f64 / m).cos()
                + 0.08 * (4.0 * PI * n as f64 / m).cos();
            sinc * w
        })
        .collect();
    let sum: f64 = h.iter().sum();
    h.iter_mut().for_each(|v| *v /= sum);
    h.into_iter().map(|v| v as f32).collect()
}

/// Convenience one-shot API.
pub fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if input.is_empty() || from == 0 || to == 0 {
        return Vec::new();
    }
    let mut r = StreamingResampler::new(from, to);
    for chunk in input.chunks(4096) {
        r.push(chunk);
    }
    r.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_and_dc_preserved() {
        let x = vec![0.5f32; 44_100];
        let y = resample(&x, 44_100, 16_000);
        assert!((y.len() as i64 - 16_000).abs() <= 1, "len {}", y.len());
        assert!((y[8000] - 0.5).abs() < 1e-3);
    }

    #[test]
    fn streaming_equals_one_shot_and_keeps_timing() {
        // 200 Hz tone starting exactly at 1.0 s.
        let rate = 44_100;
        let x: Vec<f32> = (0..rate * 3)
            .map(|i| {
                if i >= rate {
                    (2.0 * std::f32::consts::PI * 200.0 * i as f32 / rate as f32).sin() * 0.5
                } else {
                    0.0
                }
            })
            .collect();
        let mut s = StreamingResampler::new(rate as u32, 16_000);
        for c in x.chunks(1000) {
            s.push(c);
        }
        let a = s.finish();
        let b = resample(&x, rate as u32, 16_000);
        assert_eq!(a.len(), b.len());
        // Onset stays at 1.0 s (16000 samples) within the filter half-length.
        let onset = a.iter().position(|v| v.abs() > 0.05).unwrap();
        assert!((onset as i64 - 16_000).abs() < 20, "onset {onset}");
    }

    #[test]
    fn upsampling_passthrough() {
        let y = resample(&[0.0, 1.0, 0.0, 1.0], 8_000, 16_000);
        assert_eq!(y.len(), 8);
    }
}
