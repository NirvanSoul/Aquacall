#!/usr/bin/env bash
# Every automated check of the demo. Synthetic fixtures only.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f fixtures/synthetic/out/mono_mix.wav ] || python3 fixtures/synthetic/generate.py
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -q -- -D warnings
cargo test --workspace -q
cargo build -q -p api
cd apps/web
npm run test:netlify
npx tsc -b
npm run build
npx playwright test --project=chromium
if [ -d "/Applications/Brave Browser.app" ]; then npx playwright test --project=brave; fi
