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
mkdir -p "$out" "$HERDR_APP_HOME/layouts"
if [[ -n ${HERDR_PREVIEW_WAYLAND:-} ]]; then
  export WAYLAND_DISPLAY=wayland-preview
  weston --backend=headless-backend.so --use-pixman --socket="$WAYLAND_DISPLAY" --idle-time=0 > "$out/compositor.log" 2>&1 &
  for i in {1..30}; do [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break; sleep .2; done
else
  openbox > "$out/compositor.log" 2>&1 &
fi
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
save(app/"layouts/token-preview.json", {"id":"root","type":"column","titlebar":"none","theme":"graphite",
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
"$app" do mod.open --name tokei-tokens
sleep 1
"$app" shot "$out/open.png"
python3 - "$out" <<'PY'
from pathlib import Path
import sys
from PIL import Image, ImageChops
out = Path(sys.argv[1])
before = Image.open(out/"window.png").convert("RGB")
after = Image.open(out/"open.png").convert("RGB")
# The centered native mod.open surface is 398 by 270 logical pixels.
w, h = after.size
if not ImageChops.difference(before, after).getbbox():
    raise SystemExit("opening the panel did not change the frame")
# Keep the entire native frame for verification and crop only its surrounding workspace.
before.crop((0, h-33, min(w, 515), h)).save(out/"status.png")
after.crop((max(0,(w-422)//2), max(0,(h-294)//2), (w+422)//2, (h+294)//2)).save(out/"panel.png")
PY
