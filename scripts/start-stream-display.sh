#!/usr/bin/env bash
set -euo pipefail

# Launches a virtual 1080x1920 9:16 display on Ubuntu/Zorin Linux and opens the game
# in kiosk capture mode so FFmpeg can stream the Phaser output to YouTube Live via RTMPS.
DISPLAY_NUM="${FFMPEG_DISPLAY:-:99}"
APP_PORT="${PORT:-3000}"
GAME_URL="${GAME_URL:-http://127.0.0.1:${APP_PORT}/?kiosk=1&autostart=1}"
CHROME_BIN="$(command -v chromium-browser || command -v chromium || command -v google-chrome || true)"

if [ -z "${CHROME_BIN}" ]; then
  echo "Error: Chromium or Google Chrome not found. Install via: sudo apt install chromium-browser"
  exit 1
fi

echo "Starting Xvfb 1080x1920x24 on ${DISPLAY_NUM}..."
Xvfb "${DISPLAY_NUM}" -screen 0 1080x1920x24 -ac +extension GLX +render -noreset &
XVFB_PID=$!

cleanup() {
  echo "Stopping kiosk display..."
  kill "${XVFB_PID}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

sleep 1
echo "Launching ${CHROME_BIN} in 1080x1920 kiosk mode -> ${GAME_URL}"
DISPLAY="${DISPLAY_NUM}" exec "${CHROME_BIN}" \
  --kiosk \
  --window-position=0,0 \
  --window-size=1080,1920 \
  --no-first-run \
  --disable-infobars \
  --disable-session-crashed-bubble \
  --autoplay-policy=no-user-gesture-required \
  "${GAME_URL}"
