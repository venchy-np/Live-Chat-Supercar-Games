(function () {
  const TEXT_FIELDS = [
    'raceMode',
    'gamePreset',
    'port',
    'adminPasscode',
    'youtubeChannelId',
    'youtubeBroadcastId',
    'youtubeLiveChatId',
    'youtubeApiKey',
    'youtubeClientId',
    'youtubeClientSecret',
    'youtubeRefreshToken',
    'youtubeStreamKey',
    'youtubeRtmpUrl',
    'ffmpegVideoBitrate',
    'ffmpegVideoSource',
    'ffmpegDisplay',
  ];

  const CHECK_FIELDS = ['autoConnectYouTube', 'framelessGameWindow'];

  function showStatus(text, isInfo) {
    const bar = document.getElementById('status-bar');
    if (!bar) return;
    bar.textContent = text;
    bar.hidden = !text;
    bar.className = isInfo ? 'status-bar info' : 'status-bar';
  }

  function readForm() {
    const data = {};
    for (const id of TEXT_FIELDS) {
      const el = document.getElementById(id);
      if (!el) continue;
      data[id] = id === 'port' ? Number(el.value) || 3000 : el.value.trim();
    }
    for (const id of CHECK_FIELDS) {
      const el = document.getElementById(id);
      if (el) data[id] = Boolean(el.checked);
    }
    return data;
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    for (const id of TEXT_FIELDS) {
      const el = document.getElementById(id);
      if (el && cfg[id] !== undefined && cfg[id] !== null) {
        el.value = String(cfg[id]);
      }
    }
    for (const id of CHECK_FIELDS) {
      const el = document.getElementById(id);
      if (el && typeof cfg[id] === 'boolean') {
        el.checked = cfg[id];
      }
    }
  }

  function updateCallbackUrl() {
    const portEl = document.getElementById('port');
    const cbEl = document.getElementById('callback-url');
    if (!portEl || !cbEl) return;
    const p = Number(portEl.value);
    const safePort = Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : 3000;
    cbEl.textContent = `http://127.0.0.1:${safePort}/auth/callback`;
  }

  document.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle');
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.textContent = showing ? 'Show' : 'Hide';
    });
  });

  const portInput = document.getElementById('port');
  if (portInput) {
    portInput.addEventListener('input', updateCallbackUrl);
  }

  async function init() {
    if (!window.desktopSetup) {
      showStatus('Electron preload bridge unavailable.', false);
      return;
    }

    try {
      const [cfg, env] = await Promise.all([
        window.desktopSetup.loadConfig(),
        window.desktopSetup.checkEnvironment(),
      ]);
      applyConfig(cfg);
      updateCallbackUrl();

      const badge = document.getElementById('env-badge');
      if (badge) {
        if (env.ffmpegAvailable) {
          badge.textContent = 'FFmpeg Ready';
          badge.className = 'env-badge ok';
        } else {
          badge.textContent = 'FFmpeg Missing (Install via apt)';
          badge.className = 'env-badge warn';
        }
      }

      const pathEl = document.getElementById('config-path');
      if (pathEl && env.configFile) {
        pathEl.textContent = `Saved locally: ${env.configFile}`;
      }
    } catch (err) {
      showStatus(err instanceof Error ? err.message : 'Failed to load desktop setup.', false);
    }
  }

  const form = document.getElementById('setup-form');
  const launchBtn = document.getElementById('launch-btn');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!window.desktopSetup) return;

      const payload = readForm();
      if (payload.raceMode === 'live') {
        const hasOAuth = Boolean(payload.youtubeClientId && payload.youtubeClientSecret);
        const hasApiKey = Boolean(payload.youtubeApiKey);
        if (!hasOAuth && !hasApiKey) {
          showStatus(
            'For Live YouTube Mode, enter either a YouTube Data API Key or OAuth Client ID + Secret (or switch to Mock Test Mode).',
            false
          );
          return;
        }
        if (hasApiKey && !hasOAuth && !payload.youtubeChannelId && !payload.youtubeBroadcastId && !payload.youtubeLiveChatId) {
          showStatus(
            'API Key mode needs a YouTube @handle, Channel ID (UC...), Broadcast/Video ID or URL, or Live Chat ID.',
            false
          );
          return;
        }
      }

      if (launchBtn) {
        launchBtn.disabled = true;
        launchBtn.textContent = 'Starting Server & Windows...';
      }
      showStatus('Saving local configuration and launching Game + Studio windows...', true);

      try {
        const res = await window.desktopSetup.saveAndLaunch(payload);
        if (!res || !res.ok) {
          showStatus(res?.error || 'Could not launch the local game server.', false);
          if (launchBtn) {
            launchBtn.disabled = false;
            launchBtn.textContent = 'Save & Launch Game + Studio';
          }
        }
      } catch (err) {
        showStatus(err instanceof Error ? err.message : 'Launch failed.', false);
        if (launchBtn) {
          launchBtn.disabled = false;
          launchBtn.textContent = 'Save & Launch Game + Studio';
        }
      }
    });
  }

  const exportBtn = document.getElementById('export-btn');
  if (exportBtn) {
    exportBtn.addEventListener('click', async () => {
      if (!window.desktopSetup?.exportSettings) return;
      const res = await window.desktopSetup.exportSettings(readForm());
      if (res?.ok) {
        showStatus(`Settings exported to ${res.filePath}`, true);
      } else if (res && !res.canceled) {
        showStatus(res.error || 'Could not export settings.', false);
      }
    });
  }

  const importBtn = document.getElementById('import-btn');
  if (importBtn) {
    importBtn.addEventListener('click', async () => {
      if (!window.desktopSetup?.importSettings) return;
      const res = await window.desktopSetup.importSettings();
      if (res?.ok && res.config) {
        applyConfig(res.config);
        updateCallbackUrl();
        showStatus(`Imported and saved settings from ${res.filePath}`, true);
      } else if (res && !res.canceled) {
        showStatus(res.error || 'Could not import settings.', false);
      }
    });
  }

  init();
})();
