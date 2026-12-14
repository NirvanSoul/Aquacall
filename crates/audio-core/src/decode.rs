use crate::activity::{WindowStats, classify, detect_activity};
use crate::{AudioError, AudioReport, Limits, WINDOW_MS};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

/// SHA-256 of the file bytes (streamed).
pub fn sha256_file(path: &Path) -> Result<String, AudioError> {
    let mut f = File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Sniff the container from magic bytes; the file extension is never trusted.
pub fn sniff_container(path: &Path) -> Result<&'static str, AudioError> {
    let mut f = File::open(path)?;
    let mut head = [0u8; 12];
    let n = f.read(&mut head)?;
    let h = &head[..n];
    if h.len() >= 12 && &h[0..4] == b"RIFF" && &h[8..12] == b"WAVE" {
        return Ok("wav");
    }
    if h.len() >= 3 && &h[0..3] == b"ID3" {
        return Ok("mp3");
    }
    // MPEG audio frame sync (11 bits set) with layer III.
    if h.len() >= 2 && h[0] == 0xFF && (h[1] & 0xE0) == 0xE0 && (h[1] & 0x06) == 0x02 {
        return Ok("mp3");
    }
    Err(AudioError::Unsupported)
}

/// Decoded mono 16 kHz signal for downstream models (diarization/ASR).
pub struct Mono16k {
    pub samples: Vec<f32>,
}

/// Decode the whole file, streaming packet by packet, and compute the report.
/// When `want_mono16k` is set, also returns a mixed-down 16 kHz signal
/// (antialiased) for the diarization worker; it is only kept in memory /
/// a temporary file and never replaces the original.
pub fn analyze_file(
    path: &Path,
    limits: Limits,
    want_mono16k: bool,
) -> Result<(AudioReport, Option<Mono16k>), AudioError> {
    let size = std::fs::metadata(path)?.len();
    if size > limits.max_bytes {
        return Err(AudioError::TooLarge(size));
    }
    if size == 0 {
        return Err(AudioError::Empty);
    }
    let container = sniff_container(path)?;
    let fingerprint = sha256_file(path)?;

    let mss = MediaSourceStream::new(Box::new(File::open(path)?), Default::default());
    let mut hint = Hint::new();
    hint.with_extension(container);
    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|_| AudioError::Unsupported)?;
    let track = format
        .default_track(TrackType::Audio)
        .ok_or(AudioError::NoAudioTrack)?;
    let track_id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or(AudioError::NoAudioTrack)?
        .clone();
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&params, &AudioDecoderOptions::default())
        .map_err(|_| AudioError::Unsupported)?;

    let mut sample_rate: u32 = params.sample_rate.unwrap_or(0);
    let mut channels: usize = params.channels.as_ref().map(|c| c.count()).unwrap_or(0);
    let mut stats: Option<WindowStats> = None;
    let mut resampler: Option<crate::resample::StreamingResampler> = None;
    let mut mono_chunk: Vec<f32> = Vec::new();
    let mut planar: Vec<Vec<f32>> = Vec::new();
    let mut total_frames: u64 = 0;
    let mut decode_errors = 0u32;

    loop {
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) => break,
            Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SymError::ResetRequired) => break,
            Err(e) => return Err(AudioError::Decode(e.to_string())),
        };
        if packet.track_id != track_id {
            continue;
        }
        let buf = match decoder.decode(&packet) {
            Ok(b) => b,
            Err(SymError::DecodeError(_)) | Err(SymError::IoError(_)) => {
                decode_errors += 1;
                continue;
            }
            Err(e) => return Err(AudioError::Decode(e.to_string())),
        };
        let spec = buf.spec();
        if sample_rate == 0 {
            sample_rate = spec.rate();
        }
        if channels == 0 {
            channels = spec.channels().count();
        }
        if channels == 0 || sample_rate == 0 {
            return Err(AudioError::NoAudioTrack);
        }
        if channels > 2 {
            return Err(AudioError::TooManyChannels(channels));
        }
        buf.copy_to_vecs_planar::<f32>(&mut planar);
        let frames = planar.first().map(|p| p.len()).unwrap_or(0);
        if frames == 0 {
            continue;
        }
        let st = stats.get_or_insert_with(|| WindowStats::new(channels, sample_rate));
        st.push(&planar[..channels], frames);
        if want_mono16k {
            let r = resampler.get_or_insert_with(|| {
                crate::resample::StreamingResampler::new(sample_rate, 16_000)
            });
            mono_chunk.clear();
            mono_chunk.extend(
                (0..frames).map(|i| {
                    planar[..channels].iter().map(|c| c[i]).sum::<f32>() / channels as f32
                }),
            );
            r.push(&mono_chunk);
        }
        total_frames += frames as u64;
        if total_frames * 1000 / sample_rate as u64 > limits.max_duration_ms {
            return Err(AudioError::TooLong);
        }
    }

    let stats = stats.ok_or(AudioError::Empty)?;
    if total_frames == 0 {
        return Err(AudioError::Empty);
    }
    let duration_ms = total_frames * 1000 / sample_rate as u64;
    let finished = stats.finish();
    let activity = detect_activity(&finished);
    let (layout, diagnostics) = classify(&finished, &activity);
    let peaks = finished.peaks.clone();
    let activity_ms = activity
        .iter()
        .map(|segs| {
            segs.iter()
                .map(|&(s, e)| {
                    (
                        (s as u64) * WINDOW_MS,
                        ((e as u64) * WINDOW_MS).min(duration_ms),
                    )
                })
                .collect()
        })
        .collect();

    let mono = resampler.map(|r| Mono16k {
        samples: r.finish(),
    });

    Ok((
        AudioReport {
            fingerprint_sha256: fingerprint,
            file_size_bytes: size,
            container: container.into(),
            duration_ms,
            original_sample_rate_hz: sample_rate,
            channel_count: channels as u16,
            layout,
            diagnostics,
            peaks,
            activity: activity_ms,
            decode_errors,
        },
        mono,
    ))
}

/// Write mono f32 samples as 16-bit PCM WAV (temporary internal format).
pub fn write_wav_pcm16(path: &Path, samples: &[f32], rate: u32) -> std::io::Result<()> {
    use std::io::Write;
    let mut f = std::io::BufWriter::new(File::create(path)?);
    let data_len = (samples.len() * 2) as u32;
    f.write_all(b"RIFF")?;
    f.write_all(&(36 + data_len).to_le_bytes())?;
    f.write_all(b"WAVEfmt ")?;
    f.write_all(&16u32.to_le_bytes())?;
    f.write_all(&1u16.to_le_bytes())?; // PCM
    f.write_all(&1u16.to_le_bytes())?; // mono
    f.write_all(&rate.to_le_bytes())?;
    f.write_all(&(rate * 2).to_le_bytes())?;
    f.write_all(&2u16.to_le_bytes())?;
    f.write_all(&16u16.to_le_bytes())?;
    f.write_all(b"data")?;
    f.write_all(&data_len.to_le_bytes())?;
    for s in samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        f.write_all(&v.to_le_bytes())?;
    }
    f.flush()
}
