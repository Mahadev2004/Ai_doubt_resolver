#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo 'Install Node.js 24 LTS from https://nodejs.org/ and try again.'
  exit 1
fi
node -e 'const major = Number(process.versions.node.split(".")[0]); if (major < 24 || major >= 27) { console.error("Cly requires Node.js 24, 25 or 26. Install Node.js 24 LTS and try again."); process.exit(1); }'
if [ ! -f node_modules/ws/package.json ]; then npm ci --no-audit --no-fund; fi
exec node server/index.mjs "$@"
