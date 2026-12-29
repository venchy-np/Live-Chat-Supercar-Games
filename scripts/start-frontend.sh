#!/usr/bin/env bash
set -euo pipefail

# Starts the frontend Vite preview server (for split development/preview workflows).
cd "$(dirname "$0")/.."
exec npm run preview -- --port "${FRONTEND_PORT:-5173}" --host 0.0.0.0
