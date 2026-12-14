#!/usr/bin/env bash
# Build the static app and the Rust executable shipped inside its Netlify Function.
# Runs on Netlify's Linux build image and on a developer Mac. Each step is
# announced, so a failing build log says where it stopped.
set -euo pipefail
cd "$(dirname "$0")/.."
step() { printf '\n==> %s\n' "$*"; }
trap 'echo "build-netlify.sh: falló en la línea $LINENO (paso anterior: ver «==>»)" >&2' ERR

build_tools="$PWD/target/netlify-tools"
mkdir -p "$build_tools/bin" apps/web/netlify-bin
export PATH="$build_tools/bin:$HOME/.cargo/bin:$PATH"

step "Rust"
if ! command -v rustup >/dev/null; then
  # Not in the image: install a minimal toolchain for this build only.
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path
fi
# Edition 2024 needs Rust >= 1.85. On Netlify, bring stable up to date
# whatever the image had; locally, install it only if missing. Scoped to this
# script: the machine's default toolchain is left alone.
if [ -n "${NETLIFY:-}" ] || ! rustup toolchain list | grep -q '^stable'; then
  rustup toolchain install stable --profile minimal
fi
export RUSTUP_TOOLCHAIN=stable
cargo --version

step "Zig (enlazador para musl)"
if ! command -v zig >/dev/null; then
  zig_version=0.15.2
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) zig_pkg="zig-x86_64-linux-$zig_version" ;;
    Linux-aarch64) zig_pkg="zig-aarch64-linux-$zig_version" ;;
    Darwin-arm64) zig_pkg="zig-aarch64-macos-$zig_version" ;;
    Darwin-x86_64) zig_pkg="zig-x86_64-macos-$zig_version" ;;
    *) echo "Sistema no previsto: $(uname -s)-$(uname -m)" >&2; exit 1 ;;
  esac
  if [ ! -x "$build_tools/$zig_pkg/zig" ]; then
    curl -sSfL "https://ziglang.org/download/$zig_version/$zig_pkg.tar.xz" | tar -xJ -C "$build_tools"
  fi
  ln -sf "$build_tools/$zig_pkg/zig" "$build_tools/bin/zig"
fi
zig version

step "cargo-zigbuild"
if ! command -v cargo-zigbuild >/dev/null; then
  cargo install --locked --root "$build_tools" --version 0.25.0 cargo-zigbuild
fi

for pair in x86_64:x64 aarch64:arm64; do
  target="${pair%:*}-unknown-linux-musl"
  step "API para $target"
  rustup target add "$target"
  cargo zigbuild --locked --release -p api --target "$target"
  cp "target/$target/release/api" "apps/web/netlify-bin/api-${pair#*:}"
done

step "Web (modo hosted-demo)"
npm --prefix apps/web run build -- --mode hosted-demo
