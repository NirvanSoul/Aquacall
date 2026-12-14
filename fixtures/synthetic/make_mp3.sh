#!/usr/bin/env bash
# MP3 variants of the SYNTHETIC WAV fixtures (CBR/VBR, 8/16/44.1 kHz,
# mono/stereo/dual-mono) plus a truncated file. ffmpeg is used only to build
# fixtures (biblia §08), from the isolated venv in fixtures/synthetic/.venv.
set -euo pipefail
cd "$(dirname "$0")"
OUT=out
[ -f "$OUT/stereo_agent_left.wav" ] || python3 generate.py

if [ ! -x .venv/bin/python ]; then
  echo "Falta fixtures/synthetic/.venv con imageio-ffmpeg (ver README)." >&2
  exit 1
fi
FF=$(.venv/bin/python -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())")
enc() { "$FF" -hide_banner -loglevel error -y -i "$OUT/$1" "${@:3}" "$OUT/$2"; }

enc stereo_agent_left.wav  stereo_agent_left_8k_cbr32.mp3   -ar 8000  -c:a libmp3lame -b:a 32k
enc stereo_agent_right.wav stereo_agent_right_16k_vbr.mp3   -ar 16000 -c:a libmp3lame -q:a 5
enc stereo_agent_left.wav  stereo_agent_left_44k_cbr128.mp3 -ar 44100 -c:a libmp3lame -b:a 128k
enc dual_mono.wav          dual_mono_22k_cbr64.mp3          -ar 22050 -c:a libmp3lame -b:a 64k
enc mono_mix.wav           mono_mix_8k_vbr.mp3              -ar 8000  -c:a libmp3lame -q:a 6
enc mono_mix.wav           mono_mix_44k_cbr64.mp3           -ar 44100 -c:a libmp3lame -b:a 64k

# Truncated file: first half of a valid MP3 (must open with a shorter duration
# or fail with a clear error, never hang).
SIZE=$(stat -f%z "$OUT/mono_mix_8k_vbr.mp3" 2>/dev/null || stat -c%s "$OUT/mono_mix_8k_vbr.mp3")
head -c $((SIZE / 2)) "$OUT/mono_mix_8k_vbr.mp3" > "$OUT/truncated.mp3"

( cd "$OUT" && shasum -a 256 *.mp3 > mp3.sha256 )
echo "MP3 generados en $OUT:"; ls -la "$OUT"/*.mp3
