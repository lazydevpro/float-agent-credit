#!/usr/bin/env bash
# Render the landing dioramas to transparent PNGs in public/3d/scene-<name>.png.
# Needs `pnpm dev` running (the /render route is dev-only). Usage: scripts/render-dioramas.sh [base-url] [names...]
# The page draws the scene, then writes the canvas as a PNG data URL into <pre id="png">; we read it with --dump-dom.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="${1:-http://localhost:3000}"
shift || true
NAMES=("$@")
[ ${#NAMES[@]} -eq 0 ] && NAMES=(lend open underwrite draw repay phish over freeze ok)
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
mkdir -p public/3d
render() {
  "$CHROME" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --hide-scrollbars \
    --window-size=640,727 --force-device-scale-factor=1 --virtual-time-budget=40000 \
    --dump-dom "$BASE/render?d=$1" 2>/dev/null \
    | python3 -c 'import sys,re,base64; m=re.search(r"data:image/png;base64,([A-Za-z0-9+/=]+)", sys.stdin.read()); sys.exit(1) if not m else open(sys.argv[1],"wb").write(base64.b64decode(m.group(1)))' "public/3d/scene-$1.png"
}
for n in "${NAMES[@]}"; do
  # headless WebGL occasionally misses its time budget; try a few times
  for attempt in 1 2 3 4 5 6 7 8; do
    if render "$n"; then echo "scene-$n.png"; continue 2; fi
  done
  echo "FAILED scene-$n.png" >&2
  exit 1
done
