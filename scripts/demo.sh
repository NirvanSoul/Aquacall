#!/usr/bin/env bash
# Build the frontend and start the local demo on http://127.0.0.1:8787
set -euo pipefail
cd "$(dirname "$0")/.."
(cd apps/web && npm install --silent && npm run build)
cargo build --release -p api
echo "Abre http://127.0.0.1:8787 en Chrome o Edge (Ctrl+C para parar)."
exec ./target/release/api
