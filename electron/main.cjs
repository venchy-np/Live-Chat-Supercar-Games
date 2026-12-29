const { app, BrowserWindow, Menu, ipcMain, shell, dialog, screen } = require('electron');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');
const SERVER_BUNDLE = path.join(APP_ROOT, 'dist-server', 'server.mjs');
const SERVER_TS = path.join(APP_ROOT, 'server.ts');

app.setName('chat-supercar-race');

let serverProcess = null;
let setupWindow = null;
let gameWindow = null;
let studioWindow = null;
let captureWindow = null;
let encoderPollTimer = null;
let frameSendTimer = null;
let frameInFlight = false;
let latestCapturedJpeg = null;
let activeInternalToken = '';
let activePort = 3000;
let isShuttingDown = false;
const frameHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 2 });

function isWaylandSession() {
  return process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY);
}

const DEFAULT_CONFIG = {
  raceMode: 'live',
  autoConnectYouTube: true,
  port: 3000,
  gamePreset: '540x960',
  framelessGameWindow: false,
  adminPasscode: '',
  youtubeApiKey: '',
  youtubeChannelId: '',
  youtubeBroadcastId: '',
  youtubeLiveChatId: '',
  youtubeClientId: '',
  youtubeClientSecret: '',
  youtubeRefreshToken: '',
  youtubeStreamKey: '',
  youtubeRtmpUrl: 'rtmps://a.rtmps.youtube.com/live2',
  ffmpegVideoSource: 'gamewindow',
  ffmpegDisplay: process.env.DISPLAY || ':0',
  ffmpegVideoBitrate: '4500k',
};

function getConfigPath() {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function loadConfig() {
  try {
    const file = getConfigPath();
    if (!fs.existsSync(file)) return { ...DEFAULT_CONFIG };
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONFIG };
    const merged = { ...DEFAULT_CONFIG };
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (typeof DEFAULT_CONFIG[key] === 'boolean') {
        if (typeof raw[key] === 'boolean') merged[key] = raw[key];
      } else if (typeof DEFAULT_CONFIG[key] === 'number') {
        const n = Number(raw[key]);
        if (Number.isFinite(n)) merged[key] = n;
      } else if (typeof raw[key] === 'string') {
        merged[key] = raw[key];
      }
    }
    if (isWaylandSession() && merged.ffmpegVideoSource === 'x11grab') {
      merged.ffmpegVideoSource = 'gamewindow';
    }
    return merged;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function sanitizeConfig(input) {
  const cleanStr = (v, max = 512) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const portNum = Number(input.port);
  const safePort = Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535 ? portNum : 3000;
  const preset = input.gamePreset === '1080x1920' ? '1080x1920' : '540x960';
  const mode = input.raceMode === 'mock' ? 'mock' : 'live';
  const rawSource = typeof input.ffmpegVideoSource === 'string' ? input.ffmpegVideoSource.trim() : '';
  const videoSource =
    rawSource === 'testsrc' ? 'testsrc' : rawSource === 'x11grab' ? 'x11grab' : 'gamewindow';
  const rtmpUrl = cleanStr(input.youtubeRtmpUrl, 256) || 'rtmps://a.rtmps.youtube.com/live2';

  return {
    raceMode: mode,
    autoConnectYouTube: Boolean(input.autoConnectYouTube),
    port: safePort,
    gamePreset: preset,
    framelessGameWindow: Boolean(input.framelessGameWindow),
    adminPasscode: cleanStr(input.adminPasscode, 128),
    youtubeApiKey: cleanStr(input.youtubeApiKey, 256),
    youtubeChannelId: cleanStr(input.youtubeChannelId, 256),
    youtubeBroadcastId: cleanStr(input.youtubeBroadcastId, 256),
    youtubeLiveChatId: cleanStr(input.youtubeLiveChatId, 256),
    youtubeClientId: cleanStr(input.youtubeClientId, 256),
    youtubeClientSecret: cleanStr(input.youtubeClientSecret, 256),
    youtubeRefreshToken: cleanStr(input.youtubeRefreshToken, 512),
    youtubeStreamKey: cleanStr(input.youtubeStreamKey, 256),
    youtubeRtmpUrl: /^rtmps?:\/\//i.test(rtmpUrl) ? rtmpUrl : 'rtmps://a.rtmps.youtube.com/live2',
    ffmpegVideoSource: videoSource,
    ffmpegDisplay: cleanStr(input.ffmpegDisplay, 64) || process.env.DISPLAY || ':0',
    ffmpegVideoBitrate: cleanStr(input.ffmpegVideoBitrate, 32) || '4500k',
  };
}

function saveConfig(config) {
  const userData = app.getPath('userData');
  if (!fs.existsSync(userData)) {
    fs.mkdirSync(userData, { recursive: true });
  }
  const file = getConfigPath();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

function detectFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function stopOffscreenCapture() {
  if (frameSendTimer) {
    clearInterval(frameSendTimer);
    frameSendTimer = null;
  }
  frameInFlight = false;
  latestCapturedJpeg = null;
  if (captureWindow && !captureWindow.isDestroyed()) {
    try {
      captureWindow.destroy();
    } catch {
      // ignore
    }
  }
  captureWindow = null;
}

function stopEncoderMonitor() {
  if (encoderPollTimer) {
    clearInterval(encoderPollTimer);
    encoderPollTimer = null;
  }
  stopOffscreenCapture();
}

function sendJpegFrame(port, token, jpegBuffer) {
  if (!jpegBuffer || frameInFlight) return;
  frameInFlight = true;
  const req = http.request(
    {
      host: '127.0.0.1',
      port,
      path: '/api/internal/frame',
      method: 'POST',
      agent: frameHttpAgent,
      timeout: 1500,
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': jpegBuffer.length,
        'X-Internal-Token': token,
      },
    },
    (res) => {
      res.resume();
      frameInFlight = false;
    }
  );
  req.on('error', () => {
    frameInFlight = false;
  });
  req.on('timeout', () => {
    req.destroy();
    frameInFlight = false;
  });
  req.write(jpegBuffer);
  req.end();
}

function ensureOffscreenCaptureRunning(port, token) {
  if (captureWindow && !captureWindow.isDestroyed()) return;

  captureWindow = new BrowserWindow({
    width: 540,
    height: 960,
    useContentSize: true,
    show: false,
    frame: false,
    backgroundColor: '#0E1116',
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  captureWindow.webContents.setFrameRate(30);
  captureWindow.webContents.on('paint', (_event, _dirty, image) => {
    if (!image || image.isEmpty()) return;
    try {
      const jpeg = image.toJPEG(85);
      if (jpeg && jpeg.length > 0) {
        latestCapturedJpeg = jpeg;
      }
    } catch {
      // ignore transient paint error
    }
  });
  captureWindow.on('closed', () => {
    captureWindow = null;
  });
  captureWindow.loadURL(`http://127.0.0.1:${port}/?kiosk=1&renderer=canvas`);

  if (!frameSendTimer) {
    frameSendTimer = setInterval(() => {
      if (latestCapturedJpeg && captureWindow && !captureWindow.isDestroyed()) {
        sendJpegFrame(port, token, latestCapturedJpeg);
      }
    }, 33);
  }
}

function startEncoderMonitor(port, token) {
  stopEncoderMonitor();
  encoderPollTimer = setInterval(() => {
    if (!serverProcess || serverProcess.exitCode !== null || isShuttingDown) {
      stopEncoderMonitor();
      return;
    }
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/status', timeout: 1500 },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            const enc = parsed && parsed.encoder;
            if (enc && enc.videoSource === 'gamewindow' && enc.awaitingFrames) {
              ensureOffscreenCaptureRunning(port, token);
            } else {
              stopOffscreenCapture();
            }
          } catch {
            // ignore parse glitch
          }
        });
      }
    );
    req.on('error', () => {});
    req.on('timeout', () => req.destroy());
  }, 800);
}

function stopBackend() {
  stopEncoderMonitor();
  return new Promise((resolve) => {
    const proc = serverProcess;
    serverProcess = null;
    if (!proc || proc.killed || proc.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 4500);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function waitForHealth(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = () => {
      if (!serverProcess || serverProcess.exitCode !== null) {
        reject(new Error('Local race server exited unexpectedly during startup.'));
        return;
      }
      const req = http.get(
        { host: '127.0.0.1', port, path: '/api/health', timeout: 1500 },
        (res) => {
          res.resume();
          if (res.statusCode === 200) {
            resolve();
          } else if (Date.now() < deadline) {
            setTimeout(check, 250);
          } else {
            reject(new Error(`Server health check returned HTTP ${res.statusCode}.`));
          }
        }
      );
      req.on('error', () => {
        if (Date.now() < deadline) {
          setTimeout(check, 250);
        } else {
          reject(new Error('Timed out waiting for local race server to start.'));
        }
      });
      req.on('timeout', () => {
        req.destroy();
      });
    };
    check();
  });
}

async function startBackend(config) {
  await stopBackend();
  activePort = config.port;

  const effectiveVideoSource =
    config.ffmpegVideoSource === 'x11grab' && isWaylandSession() ? 'gamewindow' : config.ffmpegVideoSource;
  if (effectiveVideoSource !== config.ffmpegVideoSource) {
    console.log('[Electron] Wayland detected — switching FFmpeg capture from x11grab to gamewindow to prevent black screen.');
  }
  activeInternalToken = crypto.randomBytes(24).toString('hex');

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(config.port),
    BIND_HOST: '127.0.0.1',
    APP_URL: `http://127.0.0.1:${config.port}`,
    DATA_DIR: app.getPath('userData'),
    INTERNAL_FRAME_TOKEN: activeInternalToken,
    RACE_MODE: config.raceMode,
    AUTO_CONNECT_YOUTUBE: config.autoConnectYouTube && config.raceMode === 'live' ? '1' : '0',
    ADMIN_PASSCODE: config.adminPasscode,
    YOUTUBE_API_KEY: config.youtubeApiKey,
    YOUTUBE_CHANNEL_ID: config.youtubeChannelId,
    YOUTUBE_BROADCAST_ID: config.youtubeBroadcastId,
    YOUTUBE_LIVE_CHAT_ID: config.youtubeLiveChatId,
    YOUTUBE_CLIENT_ID: config.youtubeClientId,
    YOUTUBE_CLIENT_SECRET: config.youtubeClientSecret,
    YOUTUBE_REFRESH_TOKEN: config.youtubeRefreshToken,
    YOUTUBE_STREAM_KEY: config.youtubeStreamKey,
    YOUTUBE_RTMP_URL: config.youtubeRtmpUrl,
    FFMPEG_VIDEO_SOURCE: effectiveVideoSource,
    FFMPEG_DISPLAY: config.ffmpegDisplay,
    FFMPEG_DISPLAY_SIZE: (() => {
      try {
        const d = screen.getPrimaryDisplay();
        const w = Math.round(d.size.width * (d.scaleFactor || 1));
        const h = Math.round(d.size.height * (d.scaleFactor || 1));
        return w > 0 && h > 0 ? `${w}x${h}` : '';
      } catch {
        return '';
      }
    })(),
    FFMPEG_VIDEO_BITRATE: config.ffmpegVideoBitrate,
  };

  if (fs.existsSync(SERVER_BUNDLE)) {
    serverProcess = spawn(process.execPath, [SERVER_BUNDLE], {
      cwd: APP_ROOT,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } else {
    const tsxBin = path.join(APP_ROOT, 'node_modules', '.bin', 'tsx');
    serverProcess = spawn(tsxBin, [SERVER_TS], {
      cwd: APP_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  serverProcess.stdout?.on('data', (chunk) => {
    process.stdout.write(chunk);
  });
  serverProcess.stderr?.on('data', (chunk) => {
    process.stderr.write(chunk);
  });

  await waitForHealth(config.port, 18000);
  if (effectiveVideoSource === 'gamewindow') {
    startEncoderMonitor(config.port, activeInternalToken);
  }
}

function lockWindowNavigation(win, port) {
  const allowedOrigin = `http://127.0.0.1:${port}`;
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    if (url.startsWith(allowedOrigin)) {
      return { action: 'allow' };
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(allowedOrigin)) {
      event.preventDefault();
      if (url.startsWith('https://')) {
        shell.openExternal(url);
      }
    }
  });
}

function createSetupWindow() {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.focus();
    return;
  }

  setupWindow = new BrowserWindow({
    width: 780,
    height: 820,
    minWidth: 640,
    minHeight: 680,
    title: 'CHAT SuperCar RACE — Setup',
    backgroundColor: '#0E1116',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  setupWindow.loadFile(path.join(__dirname, 'setup.html'));
  setupWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  setupWindow.on('closed', () => {
    setupWindow = null;
  });
}

function closeWorkspaceWindows() {
  if (gameWindow && !gameWindow.isDestroyed()) {
    gameWindow.close();
    gameWindow = null;
  }
  if (studioWindow && !studioWindow.isDestroyed()) {
    studioWindow.close();
    studioWindow = null;
  }
}

function buildStudioMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Setup & Credentials',
          accelerator: 'CmdOrCtrl+,',
          click: () => createSetupWindow(),
        },
        {
          label: 'Focus OBS Game Window',
          accelerator: 'CmdOrCtrl+G',
          click: () => {
            if (gameWindow && !gameWindow.isDestroyed()) {
              gameWindow.show();
              gameWindow.focus();
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Quit',
          accelerator: 'CmdOrCtrl+Q',
          click: () => app.quit(),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWorkspaceWindows(config) {
  closeWorkspaceWindows();

  const [gameW, gameH] = config.gamePreset === '1080x1920' ? [1080, 1920] : [540, 960];

  // Window 1: Clean 9:16 Game Capture window for OBS Window Capture
  gameWindow = new BrowserWindow({
    width: gameW,
    height: gameH,
    useContentSize: true,
    frame: !config.framelessGameWindow,
    title: 'CHAT SuperCar RACE — Game Capture (OBS)',
    backgroundColor: '#0E1116',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      paintWhenInitiallyHidden: true,
    },
  });
  gameWindow.setAspectRatio(9 / 16);
  lockWindowNavigation(gameWindow, config.port);
  gameWindow.loadURL(`http://127.0.0.1:${config.port}/?kiosk=1`);
  gameWindow.on('closed', () => {
    gameWindow = null;
  });

  // Window 2: Studio Control Dashboard
  studioWindow = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 920,
    minHeight: 680,
    title: 'CHAT SuperCar RACE — Studio Control',
    backgroundColor: '#0E1116',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  lockWindowNavigation(studioWindow, config.port);
  studioWindow.loadURL(`http://127.0.0.1:${config.port}/`);
  studioWindow.on('closed', () => {
    studioWindow = null;
  });

  buildStudioMenu();
}

ipcMain.handle('setup:load', () => {
  return loadConfig();
});

ipcMain.handle('setup:env', () => {
  const cfg = loadConfig();
  return {
    ffmpegAvailable: detectFfmpeg(),
    platform: process.platform,
    display: process.env.DISPLAY || ':0',
    configFile: getConfigPath(),
    callbackUrl: `http://127.0.0.1:${cfg.port}/auth/callback`,
  };
});

ipcMain.handle('setup:open-external', (_event, rawUrl) => {
  if (typeof rawUrl === 'string' && rawUrl.startsWith('https://')) {
    shell.openExternal(rawUrl);
    return true;
  }
  return false;
});

ipcMain.handle('setup:export', async (_event, payload) => {
  try {
    const clean = sanitizeConfig(payload || loadConfig());
    const result = await dialog.showSaveDialog(setupWindow || undefined, {
      title: 'Export CHAT SuperCar RACE Settings',
      defaultPath: 'chat-supercar-race-desktop-settings.json',
      filters: [{ name: 'JSON Settings', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(result.filePath, JSON.stringify(clean, null, 2), { encoding: 'utf-8', mode: 0o600 });
    return { ok: true, filePath: result.filePath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Export failed.' };
  }
});

ipcMain.handle('setup:import', async () => {
  try {
    const result = await dialog.showOpenDialog(setupWindow || undefined, {
      title: 'Import CHAT SuperCar RACE Settings',
      properties: ['openFile'],
      filters: [{ name: 'JSON Settings', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths || !result.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    const raw = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf-8'));
    const clean = sanitizeConfig(raw || {});
    saveConfig(clean);
    return { ok: true, config: clean, filePath: result.filePaths[0] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not read settings JSON.' };
  }
});

ipcMain.handle('setup:save-and-launch', async (_event, payload) => {
  try {
    const clean = sanitizeConfig(payload || {});
    saveConfig(clean);
    await startBackend(clean);
    createWorkspaceWindows(clean);
    if (setupWindow && !setupWindow.isDestroyed()) {
      setupWindow.close();
      setupWindow = null;
    }
    return { ok: true, port: clean.port };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to start local race server.';
    return { ok: false, error: message };
  }
});

app.whenReady().then(() => {
  createSetupWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createSetupWindow();
    }
  });
});

app.on('before-quit', async (event) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  event.preventDefault();
  try {
    await stopBackend();
  } finally {
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
