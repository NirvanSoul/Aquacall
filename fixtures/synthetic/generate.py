#!/usr/bin/env python3
"""Generate SYNTHETIC call fixtures with the local macOS TTS (`say`).

No real calls, no real names, no voice cloning (biblia §07). Python ≥3.9,
standard library only. Output (8 kHz, 16-bit WAV) goes to fixtures/synthetic/out/
together with ground-truth timestamps and SHA-256 hashes.

Fixtures:
  stereo_agent_left.wav   agent on L, customer on R (independent channels)
  stereo_agent_right.wav  same, channels swapped ("canal invertido")
  dual_mono.wav           the mono mix duplicated on L and R
  mono_mix.wav            single-channel mix
"""

import hashlib
import json
import os
import struct
import subprocess
import tempfile
import wave

RATE = 8000
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")

AGENT_VOICE = "Mónica"
CUSTOMER_VOICE = "Eddy (Spanish (Spain))"

# (start_seconds, speaker, text). Fictitious dialogue; the 89 s turn is the
# demo evidence interval 01:29–01:34.
SCRIPT = [
    (0.6, "agent", "AquaService, buenos días, le atiende Laura. ¿En qué puedo ayudarle?"),
    (5.2, "customer", "Hola, buenos días. Llamo porque el dispensador de agua de la oficina gotea desde ayer."),
    (11.5, "agent", "Vaya, lo siento. Para poder ayudarle, ¿me indica el número de cliente, por favor?"),
    (17.0, "customer", "Sí, claro, es el cero cero cuatro dos, de la empresa de demostración."),
    (22.8, "agent", "Gracias. Un momento, que lo compruebo en el sistema."),
    (36.0, "agent", "Ya lo tengo. Veo que el equipo tiene la revisión pendiente desde octubre."),
    (41.5, "customer", "¿Y eso qué significa? Porque nadie nos avisó de nada."),
    (46.0, "agent", "Significa que podemos enviar a un técnico para revisarlo y cambiar la junta si hace falta."),
    (52.5, "customer", "Vale, ¿y cuándo podría venir? Lo necesitamos pronto."),
    (57.5, "agent", "Déjeme ver la agenda de su zona."),
    (70.0, "agent", "Tenemos un hueco el jueves por la mañana, entre las nueve y las doce."),
    (75.5, "customer", "El jueves es tarde, ¿no hay nada antes? Es que está mojando todo el suelo."),
    (82.0, "customer", "No sé, esto no me parece normal."),
    (89.0, "agent", "Bueno, eso es lo que hay, no puedo hacer más."),
    (95.0, "customer", "Pues vaya. ¿Y mientras tanto qué hago?"),
    (99.5, "agent", "Perdone. Mientras tanto puede cerrar la llave de paso que hay detrás del equipo."),
    (106.0, "agent", "Y si quiere, le apunto en la lista de avisos por si se libera un hueco antes."),
    (112.0, "customer", "Sí, por favor, apúnteme."),
    (115.5, "agent", "Hecho. Queda la visita el jueves de nueve a doce y en lista de avisos. ¿Algo más?"),
    (122.5, "customer", "No, eso es todo, gracias."),
    (125.5, "agent", "Gracias a usted por llamar a AquaService. Que tenga un buen día."),
]
TOTAL_SECONDS = 131.0


def tts(text, voice):
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "u.wav")
        subprocess.run(["say", "-v", voice, "-o", path, f"--data-format=LEI16@{RATE}", text], check=True)
        with wave.open(path, "rb") as w:
            assert w.getframerate() == RATE and w.getsampwidth() == 2 and w.getnchannels() == 1
            raw = w.readframes(w.getnframes())
    return list(struct.unpack(f"<{len(raw)//2}h", raw))


def trim(samples, thr=200):
    idx = [i for i, s in enumerate(samples) if abs(s) > thr]
    return samples[idx[0] : idx[-1] + 1] if idx else samples


def write(path, channels):
    n = len(channels[0])
    with wave.open(path, "wb") as w:
        w.setnchannels(len(channels))
        w.setsampwidth(2)
        w.setframerate(RATE)
        frames = bytearray()
        for i in range(n):
            for ch in channels:
                frames += struct.pack("<h", max(-32768, min(32767, ch[i])))
        w.writeframes(bytes(frames))


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()


def main():
    os.makedirs(OUT, exist_ok=True)
    n = int(TOTAL_SECONDS * RATE)
    agent = [0] * n
    customer = [0] * n
    truth = []
    for start, who, text in SCRIPT:
        s = trim(tts(text, AGENT_VOICE if who == "agent" else CUSTOMER_VOICE))
        a = int(start * RATE)
        track = agent if who == "agent" else customer
        for i, v in enumerate(s):
            if a + i < n:
                track[a + i] += int(v * 0.8)
        truth.append({"startMs": int(start * 1000), "endMs": int((a + len(s)) * 1000 / RATE), "role": who})
        print(f"{start:6.1f}s {who:8s} {len(s)/RATE:4.1f}s")

    # Light line noise so "silence" is not digital zero.
    import random

    rnd = random.Random(42)
    noise = lambda: [rnd.randint(-40, 40) for _ in range(n)]
    agent_n = [x + y for x, y in zip(agent, noise())]
    customer_n = [x + y for x, y in zip(customer, noise())]
    mix = [(x + y) // 2 for x, y in zip(agent_n, customer_n)]

    files = {
        "stereo_agent_left.wav": [agent_n, customer_n],
        "stereo_agent_right.wav": [customer_n, agent_n],
        "dual_mono.wav": [mix, mix],
        "mono_mix.wav": [mix],
    }
    manifest = {"generator": "fixtures/synthetic/generate.py", "seed": 42, "rateHz": RATE, "durationMs": int(TOTAL_SECONDS * 1000),
                "voices": {"agent": AGENT_VOICE, "customer": CUSTOMER_VOICE}, "groundTruth": truth, "files": {}}
    for name, chans in files.items():
        p = os.path.join(OUT, name)
        write(p, chans)
        manifest["files"][name] = {"channels": len(chans), "sha256": sha256(p)}
    with open(os.path.join(OUT, "manifest.json"), "w") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("OK ->", OUT)


if __name__ == "__main__":
    main()
