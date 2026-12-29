# Building the ZorinOS Desktop App (`.AppImage`)

## 1. Prerequisites on ZorinOS
Install Node.js 22+, FFmpeg (for built-in RTMPS streaming), and FUSE (if needed for AppImage):

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt update
sudo apt install -y nodejs ffmpeg libfuse2
```

## 2. Build `.AppImage` and `.deb`
From the exported project folder:

```bash
chmod +x scripts/build-appimage.sh
npm run dist:appimage
```

Your executables will appear in `./release/`.

To run the AppImage:

```bash
chmod +x release/*.AppImage
./release/CHAT\ SuperCar\ RACE-*.AppImage
```

## 3. First-Run Setup & Dual Windows
1. On launch, the **Setup** window asks for:
   - **YouTube Live Chat Target**: Your `@handle`, Channel ID (`UC...`), Broadcast/Video ID or URL, or Live Chat ID.
   - **YouTube Access**: API Key (`YOUTUBE_API_KEY`) for public chat polling, Google OAuth 2.0 (`Client ID` + `Client Secret`), or both.
   - **FFmpeg RTMPS Settings**: Stream Key, RTMP URL, video source (`x11grab` or `testsrc`), display, and bitrate.
   - **OBS Options**: Game Capture window size (`540×960` or `1080×1920`) and frameless toggle.
2. Click **Save & Launch Game + Studio**. Your config is stored privately on your PC (`~/.config/chat-supercar-race/desktop-config.json`, mode `0600`).
3. Two windows open automatically:
   - **CHAT SuperCar RACE — Game Capture (OBS)**: Clean 9:16 portrait view (`/?kiosk=1`) for OBS **Window Capture**.
   - **CHAT SuperCar RACE — Studio Control**: Full Chat, Standings, Admin, YouTube, and FFmpeg controls. Press `Ctrl+,` anytime to reopen Setup & Credentials.

## 4. Google OAuth Redirect URI (If Using OAuth Locally)
Add this exact URL under **Authorized redirect URIs** in Google Cloud Console:

```text
http://127.0.0.1:3000/auth/callback
```
(Replace `3000` if you changed the local port in Setup.)
