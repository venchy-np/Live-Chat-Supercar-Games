import fs from 'node:fs';
import path from 'node:path';
import { YouTubeAuthMode, YouTubeConnectionState, YouTubeStatus } from '../shared/types';
import { logger } from './logger';
import { getYouTubeRedirectUri } from './oauthHelpers';

const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const API_BASE = 'https://www.googleapis.com/youtube/v3';
const BASE_DATA_ROOT = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : process.cwd();
const TOKEN_FILE = path.join(BASE_DATA_ROOT, 'data', 'youtube-token.json');

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface IncomingYouTubeMessage {
  channelId: string;
  displayName: string;
  text: string;
  messageId: string;
  publishedAt: string;
}

interface YouTubeLiveChatOptions {
  onMessage: (msg: IncomingYouTubeMessage) => void;
  onStatusChange: (status: YouTubeStatus) => void;
}

/**
 * Extracts an 11-character YouTube video ID from a bare ID or watch/live/youtu.be URL.
 */
export function extractVideoId(input: string): string | null {
  const clean = input.trim();
  if (!clean) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(clean)) return clean;

  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      return /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    if (host.endsWith('youtube.com')) {
      const vParam = parsed.searchParams.get('v');
      if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;
      const parts = parsed.pathname.split('/').filter(Boolean);
      const liveIdx = parts.findIndex((p) => p === 'live' || p === 'embed' || p === 'shorts');
      if (liveIdx >= 0 && parts[liveIdx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[liveIdx + 1])) {
        return parts[liveIdx + 1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Validates and normalizes a YouTube channel ID (must start with UC for API search).
 */
export function normalizeChannelId(input: string): string | null {
  const clean = input.trim();
  if (!clean) return null;
  if (/^UC[A-Za-z0-9_-]{20,}$/.test(clean)) return clean;
  try {
    const parsed = new URL(clean);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const idx = parts.findIndex((p) => p === 'channel');
    if (idx >= 0 && parts[idx + 1] && /^UC[A-Za-z0-9_-]{20,}$/.test(parts[idx + 1])) {
      return parts[idx + 1];
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts a YouTube channel handle (without leading @) from "@handle" or "youtube.com/@handle" URLs.
 */
export function extractChannelHandle(input: string): string | null {
  const clean = input.trim();
  if (!clean) return null;
  if (/^@[A-Za-z0-9._-]{3,30}$/.test(clean)) {
    return clean.slice(1);
  }
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (!host.endsWith('youtube.com')) return null;
    const first = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    if (/^@[A-Za-z0-9._-]{3,30}$/.test(first)) {
      return first.slice(1);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Builds YouTube liveBroadcasts.list query parameters without mixing mutually exclusive
 * filter parameters (broadcastStatus cannot be combined with mine=true).
 */
export function buildLiveBroadcastsParams(broadcastStatus: 'active' | 'upcoming' | 'all'): URLSearchParams {
  return new URLSearchParams({
    part: 'snippet,status',
    broadcastStatus,
    maxResults: '5',
  });
}

/**
 * Redacts API keys or bearer secrets from error strings and logs.
 */
export function sanitizeSecretText(text: string, secrets: string[]): string {
  let out = text.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

export class YouTubeChatService {
  private readonly onMessage: (msg: IncomingYouTubeMessage) => void;
  private readonly onStatusChange: (status: YouTubeStatus) => void;

  private state: YouTubeConnectionState = 'disconnected';
  private transport: 'none' | 'stream' | 'polling' = 'none';
  private tokens: StoredTokens | null = null;
  private broadcastId: string | null = null;
  private broadcastTitle: string | null = null;
  private connectedChannelTitle: string | null = null;
  private connectedChannelHandle: string | null = null;
  private liveChatId: string | null = null;
  private messagesReceived = 0;
  private lastMessageAt: number | null = null;
  private quotaBackoffSec = 0;
  private lastError: string | null = null;

  private running = false;
  private abortController: AbortController | null = null;
  private loopTimer: NodeJS.Timeout | null = null;
  private seenMessageIds = new Set<string>();
  private nextPageToken: string | null = null;
  private retryAttempt = 0;
  private resolvedHandleChannelId: string | null = null;
  private resolvedHandleSource: string | null = null;

  constructor(options: YouTubeLiveChatOptions) {
    this.onMessage = options.onMessage;
    this.onStatusChange = options.onStatusChange;
    this.loadTokensFromEnvOrDisk();
    this.refreshInitialState();
  }

  private getClientId(): string {
    return (process.env.YOUTUBE_CLIENT_ID ?? '').trim();
  }

  private getClientSecret(): string {
    return (process.env.YOUTUBE_CLIENT_SECRET ?? '').trim();
  }

  private getApiKey(): string {
    return (process.env.YOUTUBE_API_KEY ?? '').trim();
  }

  private getConfiguredChannelId(): string | null {
    return normalizeChannelId(process.env.YOUTUBE_CHANNEL_ID ?? '');
  }

  private getConfiguredChannelHandle(): string | null {
    return extractChannelHandle(process.env.YOUTUBE_CHANNEL_ID ?? '');
  }

  private getConfiguredBroadcastId(): string | null {
    const raw = (process.env.YOUTUBE_BROADCAST_ID ?? '').trim();
    if (!raw) return null;
    return extractVideoId(raw);
  }

  private getConfiguredLiveChatId(): string {
    return (process.env.YOUTUBE_LIVE_CHAT_ID ?? '').trim();
  }

  private oauthCredentialsConfigured(): boolean {
    return this.getClientId().length > 0 && this.getClientSecret().length > 0;
  }

  private apiKeyConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  private activeAuthMode(): YouTubeAuthMode {
    if (this.oauthCredentialsConfigured() && this.tokens?.refreshToken) {
      return 'oauth';
    }
    if (this.apiKeyConfigured()) {
      return 'api_key';
    }
    return 'none';
  }

  private sanitize(text: string): string {
    return sanitizeSecretText(text, [
      this.getApiKey(),
      this.getClientSecret(),
      this.tokens?.refreshToken ?? '',
      this.tokens?.accessToken ?? '',
    ]);
  }

  private loadTokensFromEnvOrDisk(): void {
    const envRefresh = (process.env.YOUTUBE_REFRESH_TOKEN ?? '').trim();
    if (envRefresh) {
      this.tokens = {
        accessToken: '',
        refreshToken: envRefresh,
        expiresAt: 0,
      };
      return;
    }

    try {
      if (!fs.existsSync(TOKEN_FILE)) return;
      const raw = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf-8')) as Partial<StoredTokens>;
      if (typeof raw.refreshToken === 'string' && raw.refreshToken.length > 0) {
        this.tokens = {
          accessToken: typeof raw.accessToken === 'string' ? raw.accessToken : '',
          refreshToken: raw.refreshToken,
          expiresAt: typeof raw.expiresAt === 'number' ? raw.expiresAt : 0,
        };
      }
    } catch {
      this.tokens = null;
    }
  }

  private saveTokens(tokens: StoredTokens): void {
    this.tokens = tokens;
    try {
      const dir = path.dirname(TOKEN_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmp = `${TOKEN_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(tokens, null, 2), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmp, TOKEN_FILE);
    } catch {
      // Keep running in memory
    }
  }

  private refreshInitialState(): void {
    const mode = this.activeAuthMode();
    if (mode === 'oauth' || mode === 'api_key') {
      this.state = 'disconnected';
      this.lastError = null;
    } else if (this.oauthCredentialsConfigured() && !this.tokens?.refreshToken) {
      this.state = 'auth_required';
      this.lastError = 'Authorize YouTube Live Chat (or configure YOUTUBE_API_KEY) to begin reading real messages.';
    } else {
      this.state = 'unconfigured';
      this.lastError =
        'Set YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET (OAuth) or YOUTUBE_API_KEY + Channel/Broadcast ID in server environment.';
    }
  }

  getStatus(): YouTubeStatus {
    return {
      state: this.state,
      authMode: this.activeAuthMode(),
      credentialsConfigured: this.oauthCredentialsConfigured(),
      apiKeyConfigured: this.apiKeyConfigured(),
      channelIdConfigured: Boolean(
        this.getConfiguredChannelId() ||
          this.getConfiguredChannelHandle() ||
          this.getConfiguredBroadcastId() ||
          this.getConfiguredLiveChatId()
      ),
      authenticated: Boolean(this.tokens?.refreshToken),
      transport: this.transport,
      broadcastId: this.broadcastId,
      broadcastTitle: this.broadcastTitle,
      connectedChannelTitle: this.connectedChannelTitle,
      connectedChannelHandle: this.connectedChannelHandle,
      liveChatId: this.liveChatId,
      messagesReceived: this.messagesReceived,
      lastMessageAt: this.lastMessageAt,
      quotaBackoffSec: this.quotaBackoffSec,
      lastError: this.lastError ? this.sanitize(this.lastError) : null,
      callbackUrlPath: '/auth/callback',
    };
  }

  async fetchConnectedChannelProfile(): Promise<{ title: string | null; handle: string | null }> {
    if (!this.oauthCredentialsConfigured() || !this.tokens?.refreshToken) {
      return { title: null, handle: null };
    }
    try {
      const accessToken = await this.ensureAccessToken();
      const params = new URLSearchParams({ part: 'snippet', mine: 'true' });
      const res = await fetch(`${API_BASE}/channels?${params.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return { title: this.connectedChannelTitle, handle: this.connectedChannelHandle };
      const data = (await res.json()) as {
        items?: Array<{ id?: string; snippet?: { title?: string; customUrl?: string } }>;
      };
      const first = data.items?.[0];
      if (first?.id && !this.resolvedHandleChannelId) {
        this.resolvedHandleChannelId = first.id;
      }
      this.connectedChannelTitle = first?.snippet?.title ?? null;
      this.connectedChannelHandle = first?.snippet?.customUrl ?? null;
      this.emitStatus();
      return { title: this.connectedChannelTitle, handle: this.connectedChannelHandle };
    } catch {
      return { title: this.connectedChannelTitle, handle: this.connectedChannelHandle };
    }
  }

  private emitStatus(): void {
    this.onStatusChange(this.getStatus());
  }

  buildAuthorizationUrl(state: string): string | null {
    if (!this.oauthCredentialsConfigured()) return null;
    const params = new URLSearchParams({
      client_id: this.getClientId(),
      redirect_uri: getYouTubeRedirectUri(),
      response_type: 'code',
      scope: YOUTUBE_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state,
    });
    return `${AUTH_ENDPOINT}?${params.toString()}`;
  }

  async exchangeAuthorizationCode(code: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.oauthCredentialsConfigured()) {
      return { ok: false, error: 'YouTube OAuth credentials are not configured.' };
    }
    try {
      const body = new URLSearchParams({
        code,
        client_id: this.getClientId(),
        client_secret: this.getClientSecret(),
        redirect_uri: getYouTubeRedirectUri(),
        grant_type: 'authorization_code',
      });
      const res = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const json = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error_description?: string;
        error?: string;
      };
      if (!res.ok || !json.access_token) {
        const errText = this.sanitize(json.error_description || json.error || `Token exchange failed (${res.status})`);
        this.lastError = errText;
        this.state = 'error';
        this.emitStatus();
        return { ok: false, error: errText };
      }

      const refreshToken = json.refresh_token || this.tokens?.refreshToken || '';
      if (!refreshToken) {
        const errText = 'Google did not return a refresh token. Re-authorize with consent prompt.';
        this.lastError = errText;
        this.emitStatus();
        return { ok: false, error: errText };
      }

      this.saveTokens({
        accessToken: json.access_token,
        refreshToken,
        expiresAt: Date.now() + Math.max(60, (json.expires_in ?? 3600) - 60) * 1000,
      });
      this.state = 'disconnected';
      this.lastError = null;
      this.emitStatus();
      logger.info('YouTube', 'OAuth tokens stored server-side successfully');
      return { ok: true };
    } catch (err) {
      const message = this.sanitize(err instanceof Error ? err.message : 'OAuth exchange error');
      this.lastError = message;
      this.state = 'error';
      this.emitStatus();
      return { ok: false, error: message };
    }
  }

  private async ensureAccessToken(): Promise<string> {
    if (!this.tokens?.refreshToken) {
      throw new Error('YouTube account is not authorized.');
    }
    if (this.tokens.accessToken && Date.now() < this.tokens.expiresAt) {
      return this.tokens.accessToken;
    }

    const body = new URLSearchParams({
      client_id: this.getClientId(),
      client_secret: this.getClientSecret(),
      refresh_token: this.tokens.refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };

    if (!res.ok || !json.access_token) {
      throw new Error(this.sanitize(json.error_description || json.error || `Token refresh failed (${res.status})`));
    }

    this.saveTokens({
      accessToken: json.access_token,
      refreshToken: this.tokens.refreshToken,
      expiresAt: Date.now() + Math.max(60, (json.expires_in ?? 3600) - 60) * 1000,
    });
    return json.access_token;
  }

  private buildAuthHeadersAndParams(
    authMode: 'oauth' | 'api_key',
    accessToken: string | null,
    params: URLSearchParams
  ): Record<string, string> {
    if (authMode === 'oauth' && accessToken) {
      return { Authorization: `Bearer ${accessToken}` };
    }
    params.set('key', this.getApiKey());
    return {};
  }

  private async fetchVideoLiveChatId(
    videoId: string,
    authMode: 'oauth' | 'api_key',
    accessToken: string | null
  ): Promise<string | null> {
    const params = new URLSearchParams({
      part: 'snippet,liveStreamingDetails',
      id: videoId,
    });
    const headers = this.buildAuthHeadersAndParams(authMode, accessToken, params);
    const res = await fetch(`${API_BASE}/videos?${params.toString()}`, { headers });
    if (!res.ok) {
      await this.handleHttpError(res);
      return null;
    }
    const data = (await res.json()) as {
      items?: Array<{
        id: string;
        snippet?: { title?: string };
        liveStreamingDetails?: { activeLiveChatId?: string };
      }>;
    };
    const item = data.items?.[0];
    this.broadcastId = item?.id ?? videoId;
    this.broadcastTitle = item?.snippet?.title ?? null;
    return item?.liveStreamingDetails?.activeLiveChatId ?? null;
  }

  private async discoverLiveChatId(authMode: 'oauth' | 'api_key', accessToken: string | null): Promise<string | null> {
    this.lastError = null;
    const manualChatId = this.getConfiguredLiveChatId();
    if (manualChatId) {
      this.broadcastTitle = 'Configured Live Chat';
      this.broadcastId = this.getConfiguredBroadcastId();
      return manualChatId;
    }

    const manualVideoId = this.getConfiguredBroadcastId();
    if (manualVideoId) {
      return this.fetchVideoLiveChatId(manualVideoId, authMode, accessToken);
    }

    // OAuth can discover the broadcaster's own broadcasts cleanly without search quota.
    // Note: liveBroadcasts.list rejects broadcastStatus + mine together; broadcastStatus alone
    // filters the authenticated user's broadcasts. Check active first, then upcoming/testing.
    if (authMode === 'oauth' && accessToken) {
      for (const bStatus of ['active', 'upcoming'] as const) {
        const params = buildLiveBroadcastsParams(bStatus);
        const res = await fetch(`${API_BASE}/liveBroadcasts?${params.toString()}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) {
          await this.handleHttpError(res);
          return null;
        }
        const data = (await res.json()) as {
          items?: Array<{
            id: string;
            snippet?: { title?: string; liveChatId?: string };
            status?: { lifeCycleStatus?: string };
          }>;
        };
        const candidates = (data.items ?? []).filter((i) => {
          const life = i.status?.lifeCycleStatus;
          return Boolean(i.snippet?.liveChatId) && life !== 'complete' && life !== 'revoked';
        });
        const chosen =
          candidates.find((i) => i.status?.lifeCycleStatus === 'live' || i.status?.lifeCycleStatus === 'liveStarting') ??
          candidates[0];
        if (chosen?.snippet?.liveChatId) {
          this.broadcastId = chosen.id;
          this.broadcastTitle = chosen.snippet.title ?? 'Active YouTube Livestream';
          this.lastError = null;
          logger.info('YouTube', 'Found broadcast via liveBroadcasts.list', {
            broadcastStatus: bStatus,
            broadcastId: chosen.id,
            lifeCycleStatus: chosen.status?.lifeCycleStatus ?? 'unknown',
          });
          return chosen.snippet.liveChatId;
        }
      }
    }

    // Fallback / API-key mode: find active live broadcast on the configured Channel ID or @handle
    const channelId = await this.resolveConfiguredChannelId(authMode, accessToken);
    if (!channelId) {
      this.broadcastId = null;
      this.broadcastTitle = null;
      if (authMode === 'api_key' && !this.lastError) {
        this.lastError =
          'Set a YouTube @handle, Channel ID (UC...), Video/Broadcast ID, or Live Chat ID for API Key mode.';
      }
      return null;
    }

    const searchParams = new URLSearchParams({
      part: 'snippet',
      channelId,
      eventType: 'live',
      type: 'video',
      maxResults: '3',
    });
    const searchHeaders = this.buildAuthHeadersAndParams(authMode, accessToken, searchParams);
    const searchRes = await fetch(`${API_BASE}/search?${searchParams.toString()}`, { headers: searchHeaders });
    if (!searchRes.ok) {
      await this.handleHttpError(searchRes);
      return null;
    }
    const searchData = (await searchRes.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string };
      }>;
    };
    const liveVideoId = searchData.items?.find((i) => Boolean(i.id?.videoId))?.id?.videoId;
    if (!liveVideoId) {
      this.broadcastId = null;
      this.broadcastTitle = null;
      return null;
    }
    return this.fetchVideoLiveChatId(liveVideoId, authMode, accessToken);
  }

  private async resolveConfiguredChannelId(
    authMode: 'oauth' | 'api_key',
    accessToken: string | null
  ): Promise<string | null> {
    const directId = this.getConfiguredChannelId();
    if (directId) return directId;

    const handle = this.getConfiguredChannelHandle();
    if (!handle) return null;

    if (this.resolvedHandleSource === handle && this.resolvedHandleChannelId) {
      return this.resolvedHandleChannelId;
    }

    const params = new URLSearchParams({
      part: 'id,snippet',
      forHandle: handle,
    });
    const headers = this.buildAuthHeadersAndParams(authMode, accessToken, params);
    const res = await fetch(`${API_BASE}/channels?${params.toString()}`, { headers });
    if (!res.ok) {
      await this.handleHttpError(res);
      return null;
    }
    const data = (await res.json()) as {
      items?: Array<{ id?: string; snippet?: { customUrl?: string } }>;
    };
    const resolvedId = data.items?.[0]?.id ?? null;
    if (!resolvedId) {
      this.lastError = `Could not find a YouTube channel for handle @${handle}.`;
      return null;
    }
    this.resolvedHandleSource = handle;
    this.resolvedHandleChannelId = resolvedId;
    logger.info('YouTube', 'Resolved channel handle to channel ID', { handle: `@${handle}`, channelId: resolvedId });
    return resolvedId;
  }

  private async handleHttpError(res: Response): Promise<'quota' | 'auth' | 'transient'> {
    let detail = `YouTube API HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
      detail = this.sanitize(payload.error?.message || detail);
      const reason = payload.error?.errors?.[0]?.reason ?? '';
      if (res.status === 429 || reason === 'quotaExceeded' || reason === 'rateLimitExceeded') {
        this.state = 'rate_limited';
        this.quotaBackoffSec = Math.min(300, Math.max(30, 30 * (this.retryAttempt + 1)));
        this.lastError = detail;
        this.emitStatus();
        logger.warn('YouTube', 'Quota/rate limit reached', { detail, backoffSec: this.quotaBackoffSec });
        return 'quota';
      }
    } catch {
      // keep default detail
    }

    if (res.status === 401) {
      this.state = 'auth_required';
      this.lastError = 'YouTube authorization expired. Re-authorize in Admin.';
      this.emitStatus();
      return 'auth';
    }

    this.state = 'error';
    this.lastError = detail;
    this.emitStatus();
    logger.warn('YouTube', 'API error', { detail });
    return 'transient';
  }

  private recordChatItem(item: {
    id?: string;
    snippet?: { type?: string; displayMessage?: string; publishedAt?: string };
    authorDetails?: { channelId?: string; displayName?: string };
  }): void {
    const id = item.id ?? '';
    const channelId = item.authorDetails?.channelId ?? '';
    const displayName = item.authorDetails?.displayName ?? '';
    const text = item.snippet?.displayMessage ?? '';
    const msgType = item.snippet?.type ?? '';

    if (!id || !channelId || !text) return;
    if (msgType && msgType !== 'textMessageEvent') return;
    if (this.seenMessageIds.has(id)) return;

    this.seenMessageIds.add(id);
    if (this.seenMessageIds.size > 1500) {
      const oldest = this.seenMessageIds.values().next().value;
      if (oldest) this.seenMessageIds.delete(oldest);
    }

    this.messagesReceived += 1;
    this.lastMessageAt = Date.now();
    this.onMessage({
      channelId,
      displayName: displayName || 'Viewer',
      text,
      messageId: id,
      publishedAt: item.snippet?.publishedAt ?? new Date().toISOString(),
    });
  }

  async connect(): Promise<void> {
    const mode = this.activeAuthMode();
    if (mode === 'none') {
      this.refreshInitialState();
      this.emitStatus();
      return;
    }
    if (this.running) return;

    this.running = true;
    this.retryAttempt = 0;
    this.quotaBackoffSec = 0;
    this.state = 'connecting';
    this.lastError = null;
    this.emitStatus();
    logger.info('YouTube', 'Starting Live Chat connection loop', { authMode: mode });
    if (mode === 'oauth' && !this.connectedChannelTitle) {
      void this.fetchConnectedChannelProfile();
    }
    this.scheduleNext(100);
  }

  disconnect(): void {
    this.running = false;
    this.transport = 'none';
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.liveChatId = null;
    this.nextPageToken = null;
    this.quotaBackoffSec = 0;
    this.refreshInitialState();
    this.emitStatus();
    logger.info('YouTube', 'Disconnected from Live Chat');
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) return;
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.loopTimer = setTimeout(() => {
      this.loopTimer = null;
      this.runStep().catch((err) => {
        if (!this.running) return;
        this.retryAttempt += 1;
        this.state = 'error';
        this.lastError = this.sanitize(err instanceof Error ? err.message : 'Unexpected YouTube loop error');
        this.emitStatus();
        const backoff = Math.min(60000, 3000 * 2 ** Math.min(this.retryAttempt, 4));
        this.scheduleNext(backoff);
      });
    }, delayMs);
  }

  private async runStep(): Promise<void> {
    if (!this.running) return;

    const authMode = this.activeAuthMode();
    if (authMode === 'none') {
      this.running = false;
      this.refreshInitialState();
      this.emitStatus();
      return;
    }

    const accessToken = authMode === 'oauth' ? await this.ensureAccessToken() : null;

    if (!this.liveChatId) {
      this.state = 'connecting';
      this.emitStatus();
      const chatId = await this.discoverLiveChatId(authMode, accessToken);
      if (!chatId) {
        const currentState = this.getStatus().state;
        if (currentState === 'rate_limited') {
          this.scheduleNext(this.quotaBackoffSec * 1000);
          return;
        }
        if (currentState === 'auth_required') {
          this.running = false;
          return;
        }
        if (currentState === 'error') {
          this.retryAttempt += 1;
          const backoff = Math.min(60000, 10000 * 2 ** Math.min(this.retryAttempt, 2));
          this.scheduleNext(backoff);
          return;
        }
        this.state = 'no_active_broadcast';
        const retrySec = authMode === 'api_key' && !this.getConfiguredBroadcastId() ? 60 : 20;
        if (!this.lastError) {
          this.lastError = `No active YouTube livestream detected. Retrying in ${retrySec}s.`;
        }
        this.emitStatus();
        this.scheduleNext(retrySec * 1000);
        return;
      }
      this.liveChatId = chatId;
      this.nextPageToken = null;
      logger.info('YouTube', 'Active live chat detected', {
        authMode,
        broadcastId: this.broadcastId,
        liveChatId: chatId,
      });
    }

    // Attempt official streaming endpoint first when using OAuth; fall back cleanly to polling
    if (authMode === 'oauth' && accessToken) {
      const streamed = await this.tryStreamMessages(accessToken);
      if (!this.running) return;
      if (streamed === 'quota' || streamed === 'auth') {
        if (streamed === 'auth') this.running = false;
        else this.scheduleNext(this.quotaBackoffSec * 1000);
        return;
      }
      if (streamed === 'ok') {
        this.scheduleNext(1500);
        return;
      }
    }

    // Polling mode (API key or OAuth fallback; respects pollingIntervalMillis)
    const pollDelayMs = await this.pollMessagesOnce(authMode, accessToken);
    if (this.running) {
      this.scheduleNext(pollDelayMs);
    }
  }

  private async tryStreamMessages(accessToken: string): Promise<'ok' | 'fallback' | 'quota' | 'auth'> {
    if (!this.liveChatId) return 'fallback';
    const controller = new AbortController();
    this.abortController = controller;
    const params = new URLSearchParams({
      liveChatId: this.liveChatId,
      part: 'id,snippet,authorDetails',
    });
    if (this.nextPageToken) params.set('pageToken', this.nextPageToken);

    try {
      const res = await fetch(`${API_BASE}/liveChat/messages:stream?${params.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: controller.signal,
      });

      if (!res.ok) {
        if (res.status === 404 || res.status === 400 || res.status === 501) {
          return 'fallback';
        }
        const kind = await this.handleHttpError(res);
        return kind === 'quota' ? 'quota' : kind === 'auth' ? 'auth' : 'fallback';
      }

      if (!res.body) return 'fallback';
      this.transport = 'stream';
      this.state = 'connected_streaming';
      this.lastError = null;
      this.quotaBackoffSec = 0;
      this.retryAttempt = 0;
      this.emitStatus();

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (this.running) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const chunk = JSON.parse(trimmed) as {
              nextPageToken?: string;
              items?: Array<{
                id?: string;
                snippet?: { type?: string; displayMessage?: string; publishedAt?: string };
                authorDetails?: { channelId?: string; displayName?: string };
              }>;
            };
            if (chunk.nextPageToken) this.nextPageToken = chunk.nextPageToken;
            if (Array.isArray(chunk.items)) {
              for (const item of chunk.items) {
                this.recordChatItem(item);
              }
            }
          } catch {
            // Skip partial chunk lines
          }
        }
      }
      return 'ok';
    } catch {
      return 'fallback';
    } finally {
      this.abortController = null;
    }
  }

  private async pollMessagesOnce(authMode: 'oauth' | 'api_key', accessToken: string | null): Promise<number> {
    if (!this.liveChatId) return 15000;
    const params = new URLSearchParams({
      liveChatId: this.liveChatId,
      part: 'id,snippet,authorDetails',
      maxResults: '200',
    });
    if (this.nextPageToken) params.set('pageToken', this.nextPageToken);
    const headers = this.buildAuthHeadersAndParams(authMode, accessToken, params);

    const res = await fetch(`${API_BASE}/liveChat/messages?${params.toString()}`, { headers });

    if (!res.ok) {
      const kind = await this.handleHttpError(res);
      if (kind === 'quota') return this.quotaBackoffSec * 1000;
      if (kind === 'auth') {
        this.running = false;
        return 0;
      }
      if (res.status === 404 || res.status === 403) {
        this.liveChatId = null;
      }
      this.retryAttempt += 1;
      return Math.min(60000, 4000 * 2 ** Math.min(this.retryAttempt, 3));
    }

    const data = (await res.json()) as {
      nextPageToken?: string;
      pollingIntervalMillis?: number;
      offlineAt?: string;
      items?: Array<{
        id?: string;
        snippet?: { type?: string; displayMessage?: string; publishedAt?: string };
        authorDetails?: { channelId?: string; displayName?: string };
      }>;
    };

    this.transport = 'polling';
    this.state = 'connected_polling';
    this.lastError = null;
    this.quotaBackoffSec = 0;
    this.retryAttempt = 0;

    if (data.nextPageToken) this.nextPageToken = data.nextPageToken;
    if (Array.isArray(data.items)) {
      for (const item of data.items) {
        this.recordChatItem(item);
      }
    }

    if (data.offlineAt) {
      this.liveChatId = null;
      this.lastError = 'Livestream ended. Waiting for next broadcast.';
      this.emitStatus();
      return 20000;
    }

    this.emitStatus();
    return Math.max(2500, Math.min(30000, data.pollingIntervalMillis ?? 5000));
  }

  dispose(): void {
    this.disconnect();
  }
}
