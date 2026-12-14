"""CallReview speaker-analysis worker (spike).

Protocol: one JSON object on stdin, one JSON object on stdout.

  in : {"wavPath": str, "minSpeakers": int|null, "maxSpeakers": int|null, "numSpeakers": int|null}
  out: {"ok": true, "turns": [{"startMs", "endMs", "speaker"}], "exclusiveTurns": [...],
        "speakers": [str], "modelVersions": {...}, "elapsedMs": int, "rtf": float}
     | {"ok": false, "code": str, "message": str}

Rules (biblia §02/§03): runs offline (HF_HUB_OFFLINE=1), telemetry disabled,
no audio content or file names in logs, input must be a 16-bit PCM WAV
produced by the CallReview backend inside its temp directory.
"""

import os

# Must be set before importing pyannote: no telemetry, no network.
os.environ["PYANNOTE_METRICS_ENABLED"] = "false"
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

import json
import sys
import time
import wave

MODEL_ID = "pyannote/speaker-diarization-community-1"


def fail(code: str, message: str) -> None:
    sys.stdout.write(json.dumps({"ok": False, "code": code, "message": message}))
    sys.stdout.flush()
    sys.exit(0)


def load_wav(path: str):
    import numpy as np
    import torch

    with wave.open(path, "rb") as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1:
            fail("bad_input", "Se esperaba WAV PCM 16-bit mono")
        rate = w.getframerate()
        raw = w.readframes(w.getnframes())
    samples = np.frombuffer(raw, dtype="<i2").astype("float32") / 32768.0
    return {"waveform": torch.from_numpy(samples).unsqueeze(0), "sample_rate": rate}, len(samples) / rate


def to_turns(annotation):
    out = []
    for segment, _, label in annotation.itertracks(yield_label=True):
        s, e = int(round(segment.start * 1000)), int(round(segment.end * 1000))
        if e > s:
            out.append({"startMs": s, "endMs": e, "speaker": str(label)})
    out.sort(key=lambda t: (t["startMs"], t["endMs"]))
    return out


def main() -> None:
    try:
        req = json.loads(sys.stdin.read())
    except Exception:
        fail("bad_request", "Entrada JSON no válida")

    wav_path = req.get("wavPath")
    if not isinstance(wav_path, str) or not os.path.isfile(wav_path):
        fail("bad_request", "Ruta de audio temporal no válida")

    try:
        import torch
        import pyannote.audio
        from pyannote.audio import Pipeline
    except Exception as exc:  # pragma: no cover
        fail("worker_unavailable", f"Dependencias no instaladas: {type(exc).__name__}")

    try:
        pipeline = Pipeline.from_pretrained(MODEL_ID)
    except Exception as exc:
        fail(
            "model_unavailable",
            "Modelo de diarización no descargado. Ejecuta scripts/download-diarization-model.sh "
            f"({type(exc).__name__})",
        )
    if pipeline is None:
        fail("model_unavailable", "Modelo de diarización no disponible")

    torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))
    audio, duration_s = load_wav(wav_path)

    kwargs = {}
    for key, arg in (("numSpeakers", "num_speakers"), ("minSpeakers", "min_speakers"), ("maxSpeakers", "max_speakers")):
        if isinstance(req.get(key), int) and req[key] > 0:
            kwargs[arg] = req[key]

    t0 = time.monotonic()
    try:
        output = pipeline(audio, **kwargs)
    except Exception as exc:
        fail("inference_failed", f"La diarización falló ({type(exc).__name__})")
    elapsed = time.monotonic() - t0

    regular = getattr(output, "speaker_diarization", output)
    exclusive = getattr(output, "exclusive_speaker_diarization", None)
    turns = to_turns(regular)
    sys.stderr.write(f"diarization done: {len(turns)} turns, {elapsed:.1f}s for {duration_s:.1f}s audio\n")
    sys.stdout.write(
        json.dumps(
            {
                "ok": True,
                "turns": turns,
                "exclusiveTurns": to_turns(exclusive) if exclusive is not None else [],
                "speakers": sorted({t["speaker"] for t in turns}),
                "modelVersions": {
                    "diarization": MODEL_ID,
                    "pyannote.audio": pyannote.audio.__version__,
                    "torch": torch.__version__,
                },
                "elapsedMs": int(elapsed * 1000),
                "rtf": round(elapsed / duration_s, 3) if duration_s > 0 else None,
            }
        )
    )
    sys.stdout.flush()


if __name__ == "__main__":
    main()
