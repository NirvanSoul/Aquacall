#!/usr/bin/env bash
# Build the static app and the Rust executable shipped inside its Netlify Function.
set -euo pipefail
cd "$(dirname "$0")/.."
build_tools="$PWD/target/netlify-tools"
mkdir -p "$build_tools/bin" apps/web/netlify-bin
export PATH="$build_tools/bin:$PATH"

if ! command -v zig >/dev/null; then
  python3 -m venv "$build_tools/venv"
  "$build_tools/venv/bin/pip" install --quiet 'ziglang==0.15.2'
  zig_bin=$("$build_tools/venv/bin/python" -c 'from pathlib import Path; import ziglang; print(Path(ziglang.__path__[0]) / "zig")')
  ln -sf "$zig_bin" "$build_tools/bin/zig"
fi
if ! command -v cargo-zigbuild >/dev/null; then
  cargo install --locked --root "$build_tools" --version 0.25.0 cargo-zigbuild
fi
for pair in x86_64:x64 aarch64:arm64; do
  target="${pair%:*}-unknown-linux-musl"
  rustup target add "$target"
  cargo zigbuild --locked --release -p api --target "$target"
  cp "target/$target/release/api" "apps/web/netlify-bin/api-${pair#*:}"
done
npm --prefix apps/web run build -- --mode hosted-demo
