import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  CarLiveryId,
  ClientToServerEvents,
  OperatingMode,
  RaceConfig,
  RaceEvent,
  RaceSnapshot,
  ServerToClientEvents,
  SystemStatus,
} from '../../shared/types';

type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface RaceSocketState {
  snapshot: RaceSnapshot | null;
  systemStatus: SystemStatus | null;
  latestEvent: RaceEvent | null;
  connected: boolean;
  adminToken: string | null;
  adminError: string | null;
  clearAdminError: () => void;
  claimAdmin: (passcode: string) => Promise<{ ok: boolean; error?: string }>;
  loginAdmin: (passcode: string) => Promise<{ ok: boolean; error?: string }>;
  logoutAdmin: () => Promise<void>;
  connectYouTubeOAuth: () => Promise<{ ok: boolean; error?: string }>;
  joinPlayer: (name: string, livery?: CarLiveryId) => void;
  sendChat: (senderName: string, text: string, livery?: CarLiveryId, isBot?: boolean) => void;
  startRace: () => void;
  pauseRace: () => void;
  resumeRace: () => void;
  restartRace: () => void;
  finishRace: () => void;
  setMode: (mode: OperatingMode) => void;
  addBots: (count: number) => void;
  removePlayer: (playerId: string) => void;
  clearRacers: () => void;
  updateConfig: (patch: Partial<RaceConfig>) => void;
  setSimulator: (enabled: boolean, paceMs?: number) => void;
  clearStats: () => void;
  connectYouTube: () => void;
  disconnectYouTube: () => void;
  startEncoder: () => void;
  stopEncoder: () => void;
}

export function useRaceSocket(): RaceSocketState {
  const [snapshot, setSnapshot] = useState<RaceSnapshot | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [latestEvent, setLatestEvent] = useState<RaceEvent | null>(null);
  const [connected, setConnected] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);

  const socketRef = useRef<TypedClientSocket | null>(null);
  const adminTokenRef = useRef<string | null>(null);
  const popupRef = useRef<Window | null>(null);

  adminTokenRef.current = adminToken;

  useEffect(() => {
    // Hydrate immediately over HTTP so first paint is never blank
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: RaceSnapshot | null) => {
        if (data) {
          setSnapshot((prev) => prev ?? data);
          setSystemStatus((prev) => prev ?? data.system);
        }
      })
      .catch(() => {});

    const socket: TypedClientSocket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
      auth: (cb) => {
        cb({ token: adminTokenRef.current ?? '' });
      },
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('state:request');
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('game:state', (nextSnapshot) => {
      setConnected(true);
      setSnapshot(nextSnapshot);
      if (nextSnapshot.system) {
        setSystemStatus(nextSnapshot.system);
      }
    });

    socket.on('system:status', (status) => {
      setConnected(true);
      setSystemStatus(status);
    });

    socket.on('leaderboard:update', ({ leaderboard }) => {
      setSnapshot((prev) => (prev ? { ...prev, leaderboard } : prev));
    });

    socket.on('race:event', (event) => {
      setLatestEvent(event);
    });

    socket.on('admin:error', ({ message }) => {
      setAdminError(message);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  // Refresh socket handshake only when adminToken actually changes after mount
  const prevTokenRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevTokenRef.current === adminToken) return;
    prevTokenRef.current = adminToken;
    const socket = socketRef.current;
    if (!socket) return;
    socket.auth = { token: adminToken ?? '' };
    const timer = window.setTimeout(() => {
      if (!socketRef.current) return;
      if (socket.connected) {
        socket.disconnect();
      }
      socket.connect();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [adminToken]);

  // Listen for exact same-origin OAuth popup completion messages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setAdminError(null);
        socketRef.current?.emit('state:request');
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setAdminError(typeof event.data.error === 'string' ? event.data.error : 'YouTube authorization failed.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const clearAdminError = useCallback(() => setAdminError(null), []);

  const claimAdmin = useCallback(async (passcode: string) => {
    try {
      const res = await fetch('/api/auth/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const json = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (!res.ok || !json.token) {
        return { ok: false, error: json.error || 'Could not save passcode.' };
      }
      setAdminToken(json.token);
      setAdminError(null);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while claiming admin passcode.' };
    }
  }, []);

  const loginAdmin = useCallback(async (passcode: string) => {
    try {
      const res = await fetch('/api/auth/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const json = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (!res.ok || !json.token) {
        return { ok: false, error: json.error || 'Invalid passcode.' };
      }
      setAdminToken(json.token);
      setAdminError(null);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while signing in.' };
    }
  }, []);

  const logoutAdmin = useCallback(async () => {
    const token = adminTokenRef.current;
    if (token) {
      await fetch('/api/auth/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    setAdminToken(null);
  }, []);

  const connectYouTubeOAuth = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (adminTokenRef.current) {
        headers.Authorization = `Bearer ${adminTokenRef.current}`;
      }
      const res = await fetch('/api/auth/youtube/url', { headers, credentials: 'include' });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        return { ok: false, error: json.error || 'YouTube OAuth is not configured on the server.' };
      }
      const popup = window.open(json.url, 'yt_oauth_popup', 'width=560,height=680');
      if (!popup) {
        return { ok: false, error: 'Popup was blocked. Please allow popups for this site.' };
      }
      popupRef.current = popup;
      const poll = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(poll);
          popupRef.current = null;
          socketRef.current?.emit('state:request');
        }
      }, 600);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not start YouTube authorization.' };
    }
  }, []);

  const joinPlayer = useCallback((name: string, livery?: CarLiveryId) => {
    socketRef.current?.emit('player:join', { name, livery });
  }, []);

  const sendChat = useCallback((senderName: string, text: string, livery?: CarLiveryId, isBot = false) => {
    socketRef.current?.emit('chat:send', { senderName, text, livery, isBot });
  }, []);

  const startRace = useCallback(() => socketRef.current?.emit('admin:start'), []);
  const pauseRace = useCallback(() => socketRef.current?.emit('admin:pause'), []);
  const resumeRace = useCallback(() => socketRef.current?.emit('admin:resume'), []);
  const restartRace = useCallback(() => socketRef.current?.emit('admin:restart'), []);
  const finishRace = useCallback(() => socketRef.current?.emit('admin:finish'), []);
  const setMode = useCallback((mode: OperatingMode) => socketRef.current?.emit('admin:mode', { mode }), []);
  const addBots = useCallback((count: number) => socketRef.current?.emit('admin:add_bots', { count }), []);
  const removePlayer = useCallback((playerId: string) => socketRef.current?.emit('admin:remove_player', { playerId }), []);
  const clearRacers = useCallback(() => socketRef.current?.emit('admin:clear_racers'), []);
  const updateConfig = useCallback((patch: Partial<RaceConfig>) => socketRef.current?.emit('admin:config', { patch }), []);
  const setSimulator = useCallback(
    (enabled: boolean, paceMs?: number) => socketRef.current?.emit('admin:simulator', { enabled, paceMs }),
    []
  );
  const clearStats = useCallback(() => socketRef.current?.emit('admin:clear_stats'), []);
  const connectYouTube = useCallback(() => socketRef.current?.emit('admin:youtube_connect'), []);
  const disconnectYouTube = useCallback(() => socketRef.current?.emit('admin:youtube_disconnect'), []);
  const startEncoder = useCallback(() => socketRef.current?.emit('admin:encoder_start'), []);
  const stopEncoder = useCallback(() => socketRef.current?.emit('admin:encoder_stop'), []);

  return {
    snapshot,
    systemStatus,
    latestEvent,
    connected,
    adminToken,
    adminError,
    clearAdminError,
    claimAdmin,
    loginAdmin,
    logoutAdmin,
    connectYouTubeOAuth,
    joinPlayer,
    sendChat,
    startRace,
    pauseRace,
    resumeRace,
    restartRace,
    finishRace,
    setMode,
    addBots,
    removePlayer,
    clearRacers,
    updateConfig,
    setSimulator,
    clearStats,
    connectYouTube,
    disconnectYouTube,
    startEncoder,
    stopEncoder,
  };
}
