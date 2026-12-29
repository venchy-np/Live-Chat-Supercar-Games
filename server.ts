import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { Server as SocketIOServer, Socket } from 'socket.io';
import {
  CarLiveryId,
  ClientToServerEvents,
  OperatingMode,
  RaceConfig,
  RaceEvent,
  RaceSnapshot,
  ServerToClientEvents,
  SystemStatus,
} from './shared/types';
import { RaceManager } from './server/raceManager';
import { ChatSimulator } from './server/chatSimulator';
import { YouTubeChatService } from './server/youtubeChat';
import { FFmpegStreamer } from './server/ffmpegStreamer';
import { AdminAuthManager } from './server/adminAuth';
import { SlidingWindowRateLimiter } from './server/rateLimiter';
import { logger } from './server/logger';
import {
  consumeOAuthState,
  createOAuthState,
  getAppUrl,
  parseCookieHeader,
  renderOAuthCallbackHtml,
  YOUTUBE_STATE_COOKIE,
} from './server/oauthHelpers';

const PORT = Number(process.env.PORT || 3000);
const BIND_HOST = (process.env.BIND_HOST || '0.0.0.0').trim() || '0.0.0.0';
const INTERNAL_FRAME_TOKEN = (process.env.INTERNAL_FRAME_TOKEN || '').trim();
const isProduction = process.env.NODE_ENV === 'production';

type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function bootstrap(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const server = http.createServer(app);

  // Socket.IO server attached to same HTTP server & port
  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(server, {
    path: '/socket.io',
    cors: {
      origin: (origin, callback) => {
        // Allow same-origin requests, server-to-server, and configured APP_URL
        if (!origin) return callback(null, true);
        try {
          const allowed = new URL(getAppUrl()).origin;
          if (origin === allowed || origin.includes('localhost') || origin.includes('127.0.0.1')) {
            return callback(null, true);
          }
        } catch {
          // fallback below
        }
        return callback(null, true);
      },
      credentials: true,
    },
    pingTimeout: 20000,
    pingInterval: 10000,
  });

  const adminAuth = new AdminAuthManager();
  const chatRateLimiter = new SlidingWindowRateLimiter(30, 10000); // 30 msgs / 10s per IP
  const authRateLimiter = new SlidingWindowRateLimiter(12, 60000); // 12 attempts / min per IP

  let connectedClients = 0;

  let snapshotPending = false;
  let lastSnapshotBroadcast = 0;

  const getSystemStatus = (token?: string | null): SystemStatus => ({
    youtube: youtubeChat.getStatus(),
    encoder: ffmpegStreamer.getStatus(),
    server: {
      uptimeSeconds: Math.round(process.uptime()),
      connectedClients,
      chatMessagesPerMinute: raceManager.getChatMessagesPerMinute(),
      rateLimitedCount: chatRateLimiter.getBlockedCount(),
      nodeVersion: process.version,
      mode: raceManager.getMode(),
    },
    auth: adminAuth.getStatus(token),
  });

  const emitSystemStatus = (): void => {
    io.emit('system:status', getSystemStatus());
  };

  const broadcastSnapshot = (snapshot?: RaceSnapshot): void => {
    snapshotPending = false;
    lastSnapshotBroadcast = Date.now();
    io.emit('game:state', snapshot ?? raceManager.getSnapshot());
  };

  const scheduleSnapshot = (snapshot: RaceSnapshot): void => {
    const elapsed = Date.now() - lastSnapshotBroadcast;
    if (elapsed >= 75) {
      broadcastSnapshot(snapshot);
    } else if (!snapshotPending) {
      snapshotPending = true;
      setTimeout(() => {
        if (snapshotPending) {
          broadcastSnapshot();
        }
      }, 75 - elapsed);
    }
  };

  let simulatorRef: ChatSimulator | null = null;

  const initialMode = (process.env.RACE_MODE ?? '').trim().toLowerCase() === 'live' ? 'live' : 'mock';
  const raceManager = new RaceManager({
    seedInitialGrid: initialMode === 'live' ? 0 : 6,
    persistStats: true,
    onEvent: (event: RaceEvent) => {
      // Emit structured legacy event stream + exact required Socket.IO events
      io.emit('race:event', event);
      switch (event.type) {
        case 'player:joined':
          io.emit('player:joined', { racer: event.racer });
          break;
        case 'player:moved':
          io.emit('player:moved', {
            playerId: event.playerId,
            name: event.name,
            delta: event.delta,
            newPosition: event.newPosition,
            boosted: event.boosted,
            source: event.source,
          });
          break;
        case 'race:started':
          io.emit('race:started', { roundNumber: event.roundNumber });
          break;
        case 'race:finished':
          io.emit('race:finished', {
            roundNumber: event.roundNumber,
            winner: event.winner,
            results: event.results,
          });
          io.emit('leaderboard:update', {
            leaderboard: raceManager.getSnapshot().leaderboard,
          });
          break;
        case 'race:reset':
          io.emit('race:reset', { roundNumber: event.roundNumber });
          break;
      }
    },
    onSnapshot: (snapshot: RaceSnapshot) => {
      scheduleSnapshot(snapshot);
    },
    getSimulatorStatus: () =>
      simulatorRef
        ? simulatorRef.getStatus()
        : { enabled: false, paceMs: 340, activeBotCount: 0 },
    getSystemStatus: () => getSystemStatus(),
  });

  const simulator = new ChatSimulator(raceManager);
  simulatorRef = simulator;

  const youtubeChat = new YouTubeChatService({
    onMessage: (msg) => {
      // Only route real YouTube messages into race when live mode is active
      if (raceManager.getMode() !== 'live') return;
      raceManager.handleChatMessage(msg.displayName, msg.text, undefined, false, {
        channelId: msg.channelId,
        source: 'youtube',
      });
    },
    onStatusChange: () => {
      emitSystemStatus();
    },
  });

  const ffmpegStreamer = new FFmpegStreamer({
    onStatusChange: () => {
      emitSystemStatus();
    },
  });

  // Authoritative simulation tick loop (10Hz)
  const tickInterval = setInterval(() => {
    raceManager.tick(100);
  }, 100);

  // Periodic system status telemetry push (every 3s)
  const telemetryInterval = setInterval(() => {
    emitSystemStatus();
  }, 3000);

  // Helper: verify socket admin privilege
  const isSocketAuthorized = (socket: TypedSocket): boolean => {
    const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : null;
    if (token && adminAuth.verifyToken(token)) return true;
    // Also allow if server auth hasn't been configured or claimed yet only?
    // NO — enforce admin auth strictly whenever passcode is configured or claimed;
    // when neither env nor first-run claim exists, allow local preview control gracefully OR prompt claim.
    return adminAuth.requiresClaim();
  };

  const guardAdminSocket = (socket: TypedSocket, action: () => void): void => {
    if (!isSocketAuthorized(socket)) {
      socket.emit('admin:error', {
        code: 'UNAUTHORIZED',
        message: 'Admin unlock required. Enter your passcode in the Admin tab.',
      });
      return;
    }
    action();
  };

  // HTTP middleware for admin routes
  const requireAdminHttp = (req: Request, res: Response, next: NextFunction): void => {
    if (adminAuth.requiresClaim()) {
      next();
      return;
    }
    const token = extractBearerToken(req.headers.authorization);
    if (!adminAuth.verifyToken(token)) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    next();
  };

  io.on('connection', (socket: TypedSocket) => {
    connectedClients += 1;
    const ip = socket.handshake.address || socket.id;
    logger.info('Socket.IO', 'Client connected', { socketId: socket.id, connectedClients });

    socket.emit('game:state', raceManager.getSnapshot());
    socket.emit('system:status', getSystemStatus());

    socket.on('state:request', () => {
      socket.emit('game:state', raceManager.getSnapshot());
      socket.emit('system:status', getSystemStatus());
    });

    socket.on('player:join', (payload) => {
      if (!payload || typeof payload.name !== 'string') return;
      if (!chatRateLimiter.check(`join:${ip}`)) {
        socket.emit('admin:error', { code: 'RATE_LIMITED', message: 'Too many join requests.' });
        return;
      }
      raceManager.joinPlayer(
        payload.name,
        payload.livery as CarLiveryId | undefined,
        false,
        false,
        payload.channelId,
        payload.channelId ? 'youtube' : 'mock'
      );
      broadcastSnapshot();
    });

    socket.on('chat:send', (payload) => {
      if (!payload || typeof payload.senderName !== 'string' || typeof payload.text !== 'string') return;
      if (!chatRateLimiter.check(`chat:${ip}`)) {
        socket.emit('admin:error', { code: 'RATE_LIMITED', message: 'Chat rate limit reached. Please slow down.' });
        return;
      }
      raceManager.handleChatMessage(
        payload.senderName,
        payload.text,
        payload.livery as CarLiveryId | undefined,
        Boolean(payload.isBot),
        {
          channelId: payload.channelId,
          source: payload.channelId ? 'youtube' : 'mock',
        }
      );
    });

    socket.on('admin:start', () => guardAdminSocket(socket, () => raceManager.startRace()));
    socket.on('admin:pause', () => guardAdminSocket(socket, () => raceManager.pauseRace()));
    socket.on('admin:resume', () => guardAdminSocket(socket, () => raceManager.resumeRace()));
    socket.on('admin:restart', () => guardAdminSocket(socket, () => raceManager.resetRound(true)));
    socket.on('admin:finish', () => guardAdminSocket(socket, () => raceManager.completeRace()));

    socket.on('admin:mode', (payload) =>
      guardAdminSocket(socket, () => {
        if (!payload || (payload.mode !== 'mock' && payload.mode !== 'live')) return;
        const nextMode: OperatingMode = payload.mode;
        raceManager.setMode(nextMode);
        if (nextMode === 'live') {
          simulator.setState(false);
          void youtubeChat.connect();
        } else {
          youtubeChat.disconnect();
        }
        broadcastSnapshot();
        emitSystemStatus();
      })
    );

    socket.on('admin:add_bots', (payload) =>
      guardAdminSocket(socket, () => {
        const count = typeof payload?.count === 'number' ? payload.count : 2;
        raceManager.addBots(count);
      })
    );

    socket.on('admin:remove_player', (payload) =>
      guardAdminSocket(socket, () => {
        if (typeof payload?.playerId === 'string') {
          raceManager.removePlayer(payload.playerId);
        }
      })
    );

    socket.on('admin:clear_racers', () => guardAdminSocket(socket, () => raceManager.clearRacers()));
    socket.on('admin:clear_stats', () => guardAdminSocket(socket, () => raceManager.clearStats()));

    socket.on('admin:config', (payload) =>
      guardAdminSocket(socket, () => {
        if (payload?.patch && typeof payload.patch === 'object') {
          raceManager.updateConfig(payload.patch as Partial<RaceConfig>);
        }
      })
    );

    socket.on('admin:simulator', (payload) =>
      guardAdminSocket(socket, () => {
        if (typeof payload?.enabled === 'boolean') {
          if (payload.enabled && raceManager.getMode() !== 'mock') {
            socket.emit('admin:error', {
              code: 'MODE_CONFLICT',
              message: 'Switch to MOCK mode to enable the mock chat crowd simulator.',
            });
            return;
          }
          simulator.setState(payload.enabled, payload.paceMs);
          broadcastSnapshot();
        }
      })
    );

    socket.on('admin:youtube_connect', () =>
      guardAdminSocket(socket, () => {
        raceManager.setMode('live');
        simulator.setState(false);
        void youtubeChat.connect();
        broadcastSnapshot();
        emitSystemStatus();
      })
    );

    socket.on('admin:youtube_disconnect', () =>
      guardAdminSocket(socket, () => {
        youtubeChat.disconnect();
        emitSystemStatus();
      })
    );

    socket.on('admin:encoder_start', () =>
      guardAdminSocket(socket, () => {
        const result = ffmpegStreamer.start();
        if (!result.ok && result.error) {
          socket.emit('admin:error', { code: 'ENCODER_ERROR', message: result.error });
        }
        emitSystemStatus();
      })
    );

    socket.on('admin:encoder_stop', () =>
      guardAdminSocket(socket, () => {
        ffmpegStreamer.stop();
        emitSystemStatus();
      })
    );

    socket.on('disconnect', () => {
      connectedClients = Math.max(0, connectedClients - 1);
      logger.info('Socket.IO', 'Client disconnected', { socketId: socket.id, connectedClients });
    });
  });

  // --- Health & Read-Only State ---
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      phase: raceManager.getPhase(),
      mode: raceManager.getMode(),
      racers: raceManager.getRacers().length,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(raceManager.getSnapshot());
  });

  app.get('/api/status', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    res.json(getSystemStatus(token));
  });

  // --- Admin Authentication (scrypt-hashed first-run claim / env passcode) ---
  app.post('/api/auth/admin/claim', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!authRateLimiter.check(`auth:${ip}`)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = adminAuth.claimFirstRun(passcode);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logger.info('AdminAuth', 'First-run admin passcode claimed');
    res.json({ ok: true, token: result.token, status: adminAuth.getStatus(result.token) });
  });

  app.post('/api/auth/admin/login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!authRateLimiter.check(`auth:${ip}`)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = adminAuth.login(passcode);
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }
    res.json({ ok: true, token: result.token, status: adminAuth.getStatus(result.token) });
  });

  app.post('/api/auth/admin/logout', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    adminAuth.revokeToken(token);
    res.json({ ok: true });
  });

  // --- YouTube OAuth Popup Flow (strictly server-side secret handling) ---
  app.get('/api/auth/youtube/url', requireAdminHttp, (_req, res) => {
    const { state, nonce } = createOAuthState();
    const url = youtubeChat.buildAuthorizationUrl(state);
    if (!url) {
      res.status(400).json({
        error: 'Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in server environment variables first.',
      });
      return;
    }
    res.setHeader(
      'Set-Cookie',
      `${YOUTUBE_STATE_COOKIE}=${encodeURIComponent(nonce)}; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=600`
    );
    res.json({ url });
  });

  const handleOAuthCallback = async (req: Request, res: Response): Promise<void> => {
    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const cookies = parseCookieHeader(req.headers.cookie);
    const nonce = cookies[YOUTUBE_STATE_COOKIE];

    res.setHeader(
      'Set-Cookie',
      `${YOUTUBE_STATE_COOKIE}=; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=0`
    );

    const isLocalLoopback =
      req.hostname === '127.0.0.1' || req.hostname === 'localhost' || req.ip === '127.0.0.1' || req.ip === '::1';

    if (!code || !consumeOAuthState(state, nonce, isLocalLoopback)) {
      res.status(400).send(renderOAuthCallbackHtml(false, 'Invalid or expired authorization state.'));
      return;
    }

    const result = await youtubeChat.exchangeAuthorizationCode(code);
    if (!result.ok) {
      res.status(500).send(renderOAuthCallbackHtml(false, result.error));
      return;
    }

    // Put OAuth to work right away: fetch connected channel profile, switch to LIVE mode,
    // clear preset bots, and begin reading active livestream chat automatically.
    const profile = await youtubeChat.fetchConnectedChannelProfile();
    raceManager.setMode('live');
    simulator.setState(false);
    void youtubeChat.connect();
    broadcastSnapshot();
    emitSystemStatus();

    const who = profile.handle || profile.title || 'your YouTube channel';
    logger.info('YouTube', 'OAuth authorized, profile fetched, auto-connecting chat', { who });
    res
      .status(200)
      .send(renderOAuthCallbackHtml(true, `Connected as ${who}. Returning to Studio Control...`));
  };

  app.get('/auth/callback', (req, res) => {
    void handleOAuthCallback(req, res);
  });
  app.get('/auth/callback/', (req, res) => {
    void handleOAuthCallback(req, res);
  });

  // --- REST Admin & Chat Mirrors ---
  app.post('/api/chat', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!chatRateLimiter.check(`http_chat:${ip}`)) {
      res.status(429).json({ error: 'Rate limit exceeded.' });
      return;
    }
    const body = req.body ?? {};
    const senderName = typeof body.senderName === 'string' ? body.senderName : '';
    const text = typeof body.text === 'string' ? body.text : '';
    if (!senderName.trim() || !text.trim()) {
      res.status(400).json({ error: 'senderName and text are required.' });
      return;
    }
    raceManager.handleChatMessage(senderName, text, body.livery, Boolean(body.isBot), {
      channelId: typeof body.channelId === 'string' ? body.channelId : undefined,
      source: body.channelId ? 'youtube' : 'mock',
    });
    res.json({ ok: true, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/start', requireAdminHttp, (_req, res) => {
    const started = raceManager.startRace();
    res.json({ ok: started, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/pause', requireAdminHttp, (_req, res) => {
    const paused = raceManager.pauseRace();
    res.json({ ok: paused, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/resume', requireAdminHttp, (_req, res) => {
    const resumed = raceManager.resumeRace();
    res.json({ ok: resumed, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/reset', requireAdminHttp, (_req, res) => {
    raceManager.resetRound(true);
    res.json({ ok: true, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/finish', requireAdminHttp, (_req, res) => {
    raceManager.completeRace();
    res.json({ ok: true, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/bots', requireAdminHttp, (req, res) => {
    const count = typeof req.body?.count === 'number' ? req.body.count : 2;
    const added = raceManager.addBots(count);
    res.json({ ok: true, added, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/config', requireAdminHttp, (req, res) => {
    if (!req.body || typeof req.body !== 'object') {
      res.status(400).json({ error: 'Invalid config patch.' });
      return;
    }
    raceManager.updateConfig(req.body as Partial<RaceConfig>);
    res.json({ ok: true, snapshot: raceManager.getSnapshot() });
  });

  app.post('/api/admin/simulator', requireAdminHttp, (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const paceMs = typeof req.body?.paceMs === 'number' ? req.body.paceMs : undefined;
    const status = simulator.setState(enabled, paceMs);
    broadcastSnapshot();
    res.json({ ok: true, simulator: status });
  });

  app.post('/api/admin/encoder/start', requireAdminHttp, (_req, res) => {
    const result = ffmpegStreamer.start();
    emitSystemStatus();
    res.status(result.ok ? 200 : 400).json({ ...result, status: ffmpegStreamer.getStatus() });
  });

  app.post('/api/admin/encoder/stop', requireAdminHttp, (_req, res) => {
    ffmpegStreamer.stop();
    emitSystemStatus();
    res.json({ ok: true, status: ffmpegStreamer.getStatus() });
  });

  // --- Loopback-only frame ingest for Electron offscreen direct game capture ---
  app.post(
    '/api/internal/frame',
    express.raw({ type: 'image/jpeg', limit: '5mb' }),
    (req, res) => {
      if (!INTERNAL_FRAME_TOKEN) {
        res.status(404).end();
        return;
      }
      const remoteIp = req.socket.remoteAddress || '';
      const isLoopback = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
      if (!isLoopback) {
        res.status(403).end();
        return;
      }
      const provided = typeof req.headers['x-internal-token'] === 'string' ? req.headers['x-internal-token'] : '';
      const a = Buffer.from(provided);
      const b = Buffer.from(INTERNAL_FRAME_TOKEN);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).end();
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).end();
        return;
      }
      const accepted = ffmpegStreamer.writeFrame(req.body);
      res.status(accepted ? 204 : 409).end();
    }
  );

  // Vite dev middleware or static production build
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  if (process.env.AUTO_CONNECT_YOUTUBE === '1') {
    const ytStatus = youtubeChat.getStatus();
    if (ytStatus.authMode === 'oauth' || ytStatus.authMode === 'api_key') {
      void youtubeChat.connect();
    }
  } else if (youtubeChat.getStatus().authMode === 'oauth') {
    void youtubeChat.fetchConnectedChannelProfile();
  }

  server.listen(PORT, BIND_HOST, () => {
    logger.info('Server', `CHAT SuperCar RACE listening on http://${BIND_HOST}:${PORT}`, {
      mode: raceManager.getMode(),
      nodeEnv: process.env.NODE_ENV || 'development',
    });
  });

  const shutdown = (signal: string): void => {
    logger.info('Server', `Received ${signal}, shutting down gracefully...`);
    clearInterval(tickInterval);
    clearInterval(telemetryInterval);
    simulator.dispose();
    youtubeChat.dispose();
    ffmpegStreamer.dispose();
    raceManager.dispose();
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error('Server', 'Fatal startup failure', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
