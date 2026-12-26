#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
if [[ -n "${JAVA_HOME:-}" && -x "${JAVA_HOME}/bin/java" ]]; then
  exec "${JAVA_HOME}/bin/java" Build.java "$@"
fi
exec java Build.java "$@"
