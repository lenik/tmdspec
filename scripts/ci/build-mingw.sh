#!/usr/bin/env bash
# Build MinGW-w64 artifacts + NuGet package id "<name>.gnu".
# Usage: build-mingw.sh [outdir]
set -euo pipefail

OUTDIR=${1:-"dist/mingw-x64"}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
NAME=$(basename "$ROOT")
if [ -f "$ROOT/debian/control" ]; then
  src=$(sed -n 's/^Source:[[:space:]]*//p' "$ROOT/debian/control" | head -n1 | tr -d '[:space:]')
  [ -n "$src" ] && NAME=$src
fi
MINGW_DIR="$ROOT/packaging/win32/mingw"

mkdir -p "$OUTDIR"
OUTDIR=$(cd "$OUTDIR" && pwd)

if [ ! -d "$MINGW_DIR" ]; then
  echo "build-mingw: missing $MINGW_DIR" >&2
  exit 1
fi

# Prefer MinGW64 python/meson over MSYS usr/bin (avoids broken path mixing).
export PATH="/mingw64/bin:$PATH"
if [ -x /mingw64/bin/python3 ]; then
  export PYTHON=/mingw64/bin/python3
elif [ -x /mingw64/bin/python ]; then
  export PYTHON=/mingw64/bin/python
fi
# MSYS2 shells may omit Windows tools installed on the runner.
for d in "${CI_NODE_DIR:-}" "${CI_PANDOC_DIR:-}"; do
  if [ -n "$d" ] && command -v cygpath >/dev/null 2>&1; then
    export PATH="$(cygpath -u "$d"):$PATH"
  fi
done
if ! command -v node >/dev/null 2>&1; then
  for d in /c/hostedtoolcache/windows/node/*/x64 "/c/Program Files/nodejs"; do
    if [ -x "$d/node.exe" ]; then
      export PATH="$d:$PATH"
      break
    fi
  done
fi
if ! command -v pandoc >/dev/null 2>&1; then
  for d in /c/ProgramData/chocolatey/bin /c/hostedtoolcache/windows/pandoc/*; do
    if [ -x "$d/pandoc.exe" ] || [ -x "$d/pandoc" ]; then
      export PATH="$d:$PATH"
      break
    fi
  done
fi

# Windows runners default to cp1252; PO/i18n sources are UTF-8.
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8
export LANG=C.UTF-8
export LC_ALL=C.UTF-8

# asciidoctor is required by meson.build; gem fallback when pacman package absent.
if ! command -v asciidoctor >/dev/null 2>&1; then
  if command -v gem >/dev/null 2>&1; then
    gem install --no-document asciidoctor || true
  fi
fi
for d in \
  "$(ruby -e 'print Gem.bindir' 2>/dev/null || true)" \
  "$(ruby -e 'print Gem.user_dir' 2>/dev/null || true)/bin" \
  $HOME/.local/share/gem/ruby/*/bin
do
  [ -n "$d" ] && [ -d "$d" ] && export PATH="$d:$PATH"
done
if ! command -v asciidoctor >/dev/null 2>&1; then
  echo "build-mingw: asciidoctor not found (install mingw asciidoctor or gem)" >&2
  exit 1
fi

export PATH="$ROOT/scripts/ci:$PATH"
make -C "$MINGW_DIR" clean || true
make -C "$MINGW_DIR" local RID=win-x64

# Check the staged layout and run the installed command on Windows.
if command -v cygpath >/dev/null 2>&1 && [ -f "$ROOT/scripts/launcher.cmd.in" ]; then
  stage="$MINGW_DIR/stage"
  test -f "$stage/bin/tmdspec.cmd"
  cmd //c "$(cygpath -w "$stage/bin/tmdspec.cmd")" --version
  webview="$stage/share/tmdspec/packages/tmd-webview"
  if [ -f "$webview/dist/index.js" ]; then
    (cd "$webview" && node --input-type=module -e 'const m = await import("./dist/index.js"); if (!m.renderToHtml("- [ ] ok").includes("ok")) process.exit(1);')
  fi
fi

shopt -s nullglob
copied=0
for f in "$MINGW_DIR"/out/*; do
  [ -f "$f" ] || continue
  cp -a "$f" "$OUTDIR/"
  copied=$((copied + 1))
done
shopt -u nullglob

if [ "$copied" -eq 0 ]; then
  echo "build-mingw: no artifacts in $MINGW_DIR/out" >&2
  exit 1
fi

(
  cd "$OUTDIR"
  zip -q -r "${NAME}-mingw-x64.zip" ./*
)
echo "build-mingw: wrote $copied artifact(s) → $OUTDIR"
