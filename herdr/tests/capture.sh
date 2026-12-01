#!/usr/bin/env bash
# Run with a disposable HOME and an installed Herdr binary. Never open a personal workspace.
set -euo pipefail
app=$1
out=$2
root=$(mktemp -d)
export HOME="$root" HERDR_APP_HOME="$root/herdr" XDG_CONFIG_HOME="$root/config"
export XDG_DATA_HOME="$root/data" XDG_STATE_HOME="$root/state" XDG_CACHE_HOME="$root/cache"
export XDG_RUNTIME_DIR="$root/runtime"
mkdir -m 700 "$XDG_RUNTIME_DIR"
mkdir -p "$out" "$HERDR_APP_HOME/layouts" "$HERDR_APP_HOME/themes"
# The preview uses the same palette as the reference layout. The installed mod inherits the user's theme.
curl -fsSL --max-time 25 --retry 1 \
  https://raw.githubusercontent.com/shafiqimtiaz/herdr-omarchy/257e21bc73f61792ceed2a23240600cd01762af3/themes/tokyo-night.json \
  -o "$HERDR_APP_HOME/themes/tokyo-night.json"
if command -v openbox >/dev/null; then openbox > "$out/compositor.log" 2>&1 & fi
python3 herdr/install.py
python3 - <<'PY'
import json, os
from datetime import datetime
from pathlib import Path
home = Path.home()
app = Path(os.environ["HERDR_APP_HOME"])
now = datetime.now().astimezone().isoformat()
def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")
def journal(path, records):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r) + "\n" for r in records))
save(app/"shared.json", {"layout":"token-preview","frame.welcomed":"skipped"})
save(app/"update-notes.json", {"last_run":"0.1.18","presented":[]})
save(app/"window.json", {"state":"windowed","bounds":[0,0,800,540]})
save(app/"layouts/token-preview.json", {"id":"root","type":"column","titlebar":"none","theme":"tokyo-night",
    "ui_font":"DejaVu Sans Mono",
    "children":[{"id":"work","type":"block","content":{"tab":"active"}},
                {"id":"tokens","type":"block","size":{"px":28},"content":{"mod":"tokei-tokens"}}]})
tokens = {"input_tokens":10800,"cached_input_tokens":3600,"output_tokens":2040,"reasoning_output_tokens":400}
journal(home/".codex/sessions/rollout-demo.jsonl", [
    {"type":"session_meta","payload":{"id":"demo"}},
    {"type":"event_msg","timestamp":now,"payload":{"type":"token_count","info":{
        "total_token_usage":tokens,"last_token_usage":tokens}}}])
journal(home/".pi/agent/sessions/demo/session.jsonl", [
    {"type":"session","id":"demo"},
    {"type":"message","timestamp":now,"message":{"role":"assistant","provider":"openai","model":"gpt-5",
        "usage":{"input":6300,"output":1600,"cacheRead":320,"cacheWrite":100}}}])
PY
"$app" > "$out/host.log" 2>&1 &
host_pid=$!
trap 'kill "$host_pid" 2>/dev/null || true' EXIT
for i in {1..60}; do
  if python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["tokei-tokens.local"]["rows"]["codex"]["counts"]["today"] == 12840' "$HERDR_APP_HOME/shared.json" 2>/dev/null; then break; fi
  if ! kill -0 "$host_pid" 2>/dev/null || [[ $i == 60 ]]; then
    tail -10 "$out/host.log"
    "$app" status | head -c 700 || true
    echo "Missing sample counts in Herdr"
    exit 1
  fi
  sleep 1
done
"$app" shot "$out/window.png"
window=$(xdotool search --onlyvisible --pid "$host_pid" | tail -1)
height=$(xdotool getwindowgeometry --shell "$window" | awk -F= '/^HEIGHT=/{print $2}')
xdotool mousemove --window "$window" 50 "$((height - 13))" click 1
xdotool mousemove --window "$window" 750 30
sleep 1
"$app" shot "$out/open.png"
if cmp -s "$out/window.png" "$out/open.png"; then
  echo "Opening the panel did not change the native frame" >&2
  exit 1
fi
