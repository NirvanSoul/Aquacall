#!/usr/bin/env bash
# Development: Axum API on :8787 + Vite on :5173 (proxy /api → 8787).
set -euo pipefail
cd "$(dirname "$0")/.."
cargo run -p api &
API_PID=$!
trap 'kill $API_PID 2>/dev/null' EXIT
cd apps/web && npm run dev
