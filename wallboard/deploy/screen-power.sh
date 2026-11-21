#!/bin/sh
# Powers the monitor off and on with the board's night mode. Started from the labwc autostart
# block (it needs the Wayland session, which the sandboxed server does not have).
#
# The kiosk page tells the server whether its screen should be on; GET /api/screen answers
# "on" or "off" (loopback only). A touch while the monitor is off still reaches the page,
# which wakes it, so the monitor comes back within about a second.
#
# Usage: screen-power.sh [OUTPUT]   (default HDMI-A-1; list outputs with `wlr-randr`)
OUTPUT="${1:-HDMI-A-1}"
URL="http://localhost:8080/api/screen"

command -v wlopm >/dev/null 2>&1 || { echo "screen-power: wlopm not installed, leaving the monitor on" >&2; exit 0; }

current=on
while :; do
    want=$(curl -fs --max-time 2 "$URL" 2>/dev/null) || want=on   # server down: monitor on
    [ "$want" = off ] || want=on
    if [ "$want" != "$current" ] && wlopm --"$want" "$OUTPUT"; then
        current=$want
    fi
    sleep 1
done
