#!/usr/bin/env bash
set -euo pipefail

echo "==> Building CHAT SuperCar RACE for ZorinOS / Linux (.AppImage & .deb)"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 22+ is required."
  exit 1
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
NODE_MINOR=$(node -p "process.versions.node.split('.')[1]")
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
  echo "Error: Detected Node.js $(node -v). Vite 8 and Electron require Node.js 22.12+ (recommended: Node 22 LTS)."
  echo "Upgrade on ZorinOS with:"
  echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -"
  echo "  sudo apt install -y nodejs"
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Note: ffmpeg is not installed yet. Install it for built-in RTMPS streaming:"
  echo "  sudo apt update && sudo apt install -y ffmpeg"
fi

echo "==> Installing app dependencies"
npm install

if ! node -e "require.resolve('electron')" >/dev/null 2>&1 || ! node -e "require.resolve('electron-builder')" >/dev/null 2>&1; then
  echo "==> Installing Electron and electron-builder (devDependencies)"
  npm install --save-dev electron electron-builder
fi

echo "==> Building frontend (Vite)"
npm run build

echo "==> Bundling Node.js race server (esbuild)"
npm run build:server

echo "==> Packaging Linux .AppImage and .deb"
npx electron-builder --linux AppImage deb --config electron-builder.yml --publish never

echo ""
echo "Done! Check the ./release/ folder for your .AppImage and .deb files."
echo "Make sure the AppImage is executable:"
echo "  chmod +x release/*.AppImage"
