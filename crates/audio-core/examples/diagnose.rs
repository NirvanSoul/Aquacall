//! Diagnose audio files locally, without the server.
//!
//!   cargo run -q -p audio-core --release --example diagnose -- file1.mp3 [file2 ...]
//!
//! Prints only technical facts (duration, channels, layout, first activity per
//! channel). No audio content, transcript or file name is printed.

fn main() {
    let files: Vec<String> = std::env::args().skip(1).collect();
    if files.is_empty() {
        eprintln!("uso: diagnose <archivo>...");
        std::process::exit(2);
    }
    for (i, f) in files.iter().enumerate() {
        let t0 = std::time::Instant::now();
        match audio_core::analyze_file(
            std::path::Path::new(f),
            audio_core::Limits::default(),
            false,
        ) {
            Ok((r, _)) => {
                let first: Vec<String> = r
                    .activity
                    .iter()
                    .map(|segs| {
                        segs.first()
                            .map(|s| format!("{} ms", s.0))
                            .unwrap_or_else(|| "—".into())
                    })
                    .collect();
                println!(
                    "#{n} {container} · {dur} ms · {hz} Hz · {ch} canal(es) · {layout:?} · corr {corr} · dominancia {dom} · 1ª actividad [{first}] · segmentos {segs:?} · errores decod. {errs} · {ms} ms de análisis",
                    n = i + 1,
                    container = r.container,
                    dur = r.duration_ms,
                    hz = r.original_sample_rate_hz,
                    ch = r.channel_count,
                    layout = r.layout,
                    corr = r
                        .diagnostics
                        .median_correlation
                        .map(|c| format!("{c:.3}"))
                        .unwrap_or("—".into()),
                    dom = r
                        .diagnostics
                        .dominance_fraction
                        .map(|d| format!("{:.0} %", d * 100.0))
                        .unwrap_or("—".into()),
                    first = first.join(", "),
                    segs = r.activity.iter().map(|s| s.len()).collect::<Vec<_>>(),
                    errs = r.decode_errors,
                    ms = t0.elapsed().as_millis(),
                );
            }
            Err(e) => println!("#{} ERROR: {e}", i + 1),
        }
    }
}
