#!/usr/bin/env bash
set -euo pipefail

# Starts the production authoritative Node.js + Socket.IO backend on Linux.
cd "$(dirname "$0")/.."

export NODE_ENV="${NODE_ENV:-production}"
export PORT="${PORT:-3000}"

if [ ! -d dist ]; then
  echo "Building frontend bundle..."
  npm run build
fi

echo "Starting CHAT SuperCar RACE backend on port ${PORT}..."
exec npx tsx server.ts
