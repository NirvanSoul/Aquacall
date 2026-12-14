#!/usr/bin/env bash
# One-time download of the pyannote diarization model into the local
# Hugging Face cache. After this, the worker runs fully offline.
#
# Prerequisites (done by a person, once):
#   1. Hugging Face account; accept the conditions of
#      https://huggingface.co/pyannote/speaker-diarization-community-1
#   2. Create a read token at https://huggingface.co/settings/tokens
#   3. Run:  HF_TOKEN=hf_xxx ./scripts/download-diarization-model.sh
#
# The token is only read from the environment: it is never written to the
# repository, logs or the CallReview database.
set -euo pipefail
cd "$(dirname "$0")/../workers/speaker-analysis"

if [[ -z "${HF_TOKEN:-}" ]]; then
  echo "Falta HF_TOKEN en el entorno (ver cabecera de este script)." >&2
  exit 1
fi

PYANNOTE_METRICS_ENABLED=false HF_HUB_DISABLE_TELEMETRY=1 .venv/bin/python - <<'PY'
import os
from pyannote.audio import Pipeline
p = Pipeline.from_pretrained("pyannote/speaker-diarization-community-1", token=os.environ["HF_TOKEN"])
print("Modelo descargado:", type(p).__name__)
PY
echo "Listo. El worker funcionará sin red (HF_HUB_OFFLINE=1)."
