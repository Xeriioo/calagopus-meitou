#!/usr/bin/env bash
# Builds and checks the extension inside a Calagopus panel checkout: rustfmt, clippy and the unit
# tests for the backend crate, then typecheck, oxfmt, oxlint and a production build of the frontend.
# Runs in CI (image rust:<toolchain>-bookworm); the dev container must not compile the panel.
#
# PANEL_REF  panel release tag to build against (default: release-1.2.11)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PANEL_REF="${PANEL_REF:-release-1.2.11}"
PANEL_DIR="${PANEL_DIR:-$ROOT/.panel}"
NODE_VERSION="${NODE_VERSION:-24.10.0}"
PNPM_VERSION="${PNPM_VERSION:-11.28.4}"

ID="$(sed -n 's/^package_name = "\(.*\)"/\1/p' "$ROOT/Metadata.toml" | tr . _)"
CRATE="$(sed -n 's/^name = "\(.*\)"/\1/p' "$ROOT/backend/Cargo.toml" | head -n1)"

if ! command -v node >/dev/null; then
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz" \
    | tar -xJ -C /usr/local --strip-components=1
fi
command -v pnpm >/dev/null || npm install -g --silent "pnpm@$PNPM_VERSION"
node --experimental-strip-types --test "$ROOT/dev/world.test.mjs"
rustup component add rustfmt clippy >/dev/null

# CI keeps the checkout (and its target/) between runs as panel-<ref>; drop older refs.
mkdir -p "$(dirname "$PANEL_DIR")"
if [ "$(basename "$PANEL_DIR")" = "panel-$PANEL_REF" ]; then
  find "$(dirname "$PANEL_DIR")" -maxdepth 1 -name 'panel-*' ! -name "panel-$PANEL_REF" -exec rm -rf {} +
fi
if [ ! -f "$PANEL_DIR/.cloned" ]; then
  rm -rf "$PANEL_DIR"
  git clone --quiet --depth 1 --branch "$PANEL_REF" https://github.com/calagopus/panel.git "$PANEL_DIR"
  touch "$PANEL_DIR/.cloned"
fi

rm -rf "$PANEL_DIR/backend-extensions/$ID" "$PANEL_DIR/frontend/extensions/$ID"
mkdir -p "$PANEL_DIR/backend-extensions/$ID"
cp -r "$ROOT/backend/." "$PANEL_DIR/backend-extensions/$ID/"
cp "$ROOT/Metadata.toml" "$PANEL_DIR/backend-extensions/$ID/"
rm -rf "$PANEL_DIR/backend-extensions/$ID/target"
cp -r "$ROOT/frontend" "$PANEL_DIR/frontend/extensions/$ID"
rm -rf "$PANEL_DIR/frontend/extensions/$ID/node_modules"

cd "$PANEL_DIR"
export SQLX_OFFLINE=true CARGO_TERM_COLOR=always
mkdir -p frontend/dist
[ -f frontend/dist/index.html ] || echo stand-in > frontend/dist/index.html

# frontend first: it fails in minutes, the panel crate takes a quarter of an hour
echo "==> frontend: install, typecheck, oxfmt, oxlint, build"
(
cd frontend
pnpm install --no-frozen-lockfile --reporter=append-only
pnpm typecheck
pnpm exec oxfmt --check "extensions/$ID"
pnpm exec oxlint "extensions/$ID"
pnpm build
)

echo "==> backend: fmt, clippy, tests ($CRATE)"
cargo fmt -p "$CRATE" -- --check
cargo clippy -p "$CRATE" --all-targets -- -D warnings
cargo test -p "$CRATE"

echo "==> ok"
