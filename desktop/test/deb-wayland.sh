#!/usr/bin/env bash
# Run inside the disposable Ubuntu container as the test user without XWayland.
set -euo pipefail
cd /tmp
unset DISPLAY XAUTHORITY
export XDG_RUNTIME_DIR=$(mktemp -d)
export XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=wayland-fixture
weston --backend=headless-backend.so --socket="$WAYLAND_DISPLAY" --idle-time=0 \
  --width=1280 --height=800 --no-config --log=/evidence/weston.log &
compositor=$!
cleanup() {
  kill "$compositor" 2>/dev/null || true
  wait "$compositor" || true
  rm -rf "$XDG_RUNTIME_DIR"
}
trap cleanup EXIT
for attempt in {1..100}; do
  if [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]]; then break; fi
  kill -0 "$compositor"
  sleep 0.1
done
test -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY"
AGENT_DESK_EVIDENCE_DIR=/evidence /usr/lib/agent-desk/resources/runtime/node/bin/node /src/desktop/test/deb.cjs --wayland
