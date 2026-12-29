import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

const pendingStates = new Map<string, PendingStateEntry>();

export const YOUTUBE_STATE_COOKIE = 'yt_oauth_state_nonce';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || `http://localhost:${process.env['PORT'] || 3000}`;
  return raw.replace(/\/+$/, '');
}

export function getYouTubeRedirectUri(): string {
  return `${getAppUrl()}/auth/callback`;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function isLoopbackAppUrl(): boolean {
  try {
    const parsed = new URL(getAppUrl());
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  allowLoopbackWithoutCookie = false
): boolean {
  if (!incomingState) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;

  // On local Electron/desktop loopback (127.0.0.1), Google OAuth opens in the OS default
  // browser which does not share Electron's cookie jar; still enforce the single-use 32-byte state token.
  if (!cookieNonce) {
    return allowLoopbackWithoutCookie && isLoopbackAppUrl();
  }

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function renderOAuthCallbackHtml(success: boolean, message?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: message || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const rawText = success
    ? message || 'YouTube authorization complete. You can close this window and return to Studio Control.'
    : message || 'YouTube authorization failed. You can close this window and try again.';
  const safeText = rawText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>YouTube Authorization</title></head>
  <body style="font-family:system-ui,sans-serif;background:#0e1116;color:#f8fafc;padding:32px;text-align:center;">
    <h2 style="margin:0 0 10px;color:${success ? '#10b981' : '#ef4444'};">${success ? 'YouTube Connected' : 'Authorization Failed'}</h2>
    <p style="color:#cbd5e1;font-size:14px;">${safeText}</p>
    <p style="color:#64748b;font-size:12px;margin-top:16px;">You can safely close this browser tab.</p>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          setTimeout(function () { window.close(); }, 600);
        }
      })();
    </script>
  </body>
</html>`;
}
