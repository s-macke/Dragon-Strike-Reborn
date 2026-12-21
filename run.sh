#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if ! command -v node >/dev/null || ! command -v pnpm >/dev/null; then
  echo "Install Node.js 20+ and pnpm to run DragonStrike Reborn." >&2
  exit 1
fi

# The exporter writes the manifest last. Retry an interrupted first export.
for asset in manifest.json game_data.json models.json campaign.json; do
  if [[ ! -s "web/public/assets/$asset" ]]; then
    if ! python3 -c 'from PIL import Image' 2>/dev/null; then
      echo "Exporting game assets requires Python 3 and Pillow. See README.md for setup." >&2
      exit 1
    fi
    python3 tools/export_web_assets.py
    break
  fi
done

if [[ ! -x web/node_modules/.bin/vite ]]; then
  pnpm --dir web install --frozen-lockfile
fi

exec pnpm --dir web dev "$@"
