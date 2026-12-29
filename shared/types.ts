export type RacePhase = 'waiting' | 'countdown' | 'racing' | 'paused' | 'finished';
export type OperatingMode = 'mock' | 'live';

export type CarLiveryId =
  | 'rosso'
  | 'papaya'
  | 'gulf'
  | 'emerald'
  | 'gold'
  | 'arctic'
  | 'cobalt'
  | 'violet'
  | 'coral'
  | 'lime'
  | 'titanium'
  | 'obsidian';

export interface CarLivery {
  id: CarLiveryId;
  label: string;
  primary: string;
  secondary: string;
  stripe: string;
  accent: string;
}

export const CAR_LIVERIES: CarLivery[] = [
  { id: 'rosso', label: 'Rosso', primary: '#E11D48', secondary: '#9F1239', stripe: '#F8FAFC', accent: '#FCD34D' },
  { id: 'papaya', label: 'Papaya', primary: '#F97316', secondary: '#C2410C', stripe: '#1E293B', accent: '#38BDF8' },
  { id: 'gulf', label: 'Gulf', primary: '#38BDF8', secondary: '#0284C7', stripe: '#F97316', accent: '#F8FAFC' },
  { id: 'emerald', label: 'Emerald', primary: '#10B981', secondary: '#047857', stripe: '#FDE047', accent: '#F8FAFC' },
  { id: 'gold', label: 'Gold', primary: '#F59E0B', secondary: '#B45309', stripe: '#111827', accent: '#F8FAFC' },
  { id: 'arctic', label: 'Arctic', primary: '#E2E8F0', secondary: '#94A3B8', stripe: '#EF4444', accent: '#0EA5E9' },
  { id: 'cobalt', label: 'Cobalt', primary: '#3B82F6', secondary: '#1D4ED8', stripe: '#F8FAFC', accent: '#F59E0B' },
  { id: 'violet', label: 'Violet', primary: '#8B5CF6', secondary: '#6D28D9', stripe: '#F472B6', accent: '#F8FAFC' },
  { id: 'coral', label: 'Coral', primary: '#FB7185', secondary: '#BE123C', stripe: '#0F172A', accent: '#F8FAFC' },
  { id: 'lime', label: 'Acid Lime', primary: '#84CC16', secondary: '#4D7C0F', stripe: '#18181B', accent: '#F8FAFC' },
  { id: 'titanium', label: 'Titanium', primary: '#94A3B8', secondary: '#475569', stripe: '#EF4444', accent: '#F8FAFC' },
  { id: 'obsidian', label: 'Obsidian', primary: '#334155', secondary: '#0F172A', stripe: '#F59E0B', accent: '#EF4444' },
];

export type TrackObjectType = 'boost' | 'obstacle';
export type ObstacleKind = 'cone' | 'oil' | 'barrier';

export interface TrackObject {
  id: string;
  lane: number;
  position: number;
  type: TrackObjectType;
  kind: 'turbo' | ObstacleKind;
  triggeredBy: string[];
}

export interface ActiveRacer {
  id: string;
  channelId?: string; // Official YouTube channelId when joined via YouTube Live Chat
  name: string;
  lane: number;
  livery: CarLiveryId;
  position: number;
  rank: number;
  previousRank: number;
  finished: boolean;
  finishTimeMs: number | null;
  finishOrder: number | null;
  lastMoveAt: number;
  cooldownUntil: number;
  boostTimerMs: number;
  stumbleTimerMs: number;
  moveCount: number;
  boostsHit: number;
  obstaclesHit: number;
  lastDelta: number;
  lastMessageText: string;
  lastMessageAt: number;
  eliminated: boolean;
  isBot: boolean;
}

export interface PlayerStats {
  id: string;
  channelId?: string;
  name: string;
  livery: CarLiveryId;
  racesPlayed: number;
  wins: number;
  podiums: number;
  totalMessages: number;
  bestFinishTimeMs: number | null;
  bestPosition: number | null;
  totalBoostsHit: number;
  totalObstaclesHit: number;
  currentStreak: number;
  longestStreak: number;
  lastSeenAt: number;
  isBot: boolean;
}

export interface RaceResultEntry {
  rank: number;
  playerId: string;
  name: string;
  livery: CarLiveryId;
  finishTimeMs: number | null;
  position: number;
  moveCount: number;
  boostsHit: number;
  obstaclesHit: number;
  isBot: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  type: 'chat' | 'command' | 'system' | 'event' | 'cooldown';
  source?: 'mock' | 'youtube' | 'system';
  livery?: CarLiveryId;
  timestamp: number;
  meta?: {
    delta?: number;
    boosted?: boolean;
    obstacle?: ObstacleKind;
    rank?: number;
  };
}

export interface RaceConfig {
  trackLength: number;
  minMoveDistance: number;
  maxMoveDistance: number;
  playerCooldownMs: number;
  countdownSeconds: number;
  nextRoundSeconds: number;
  maxRaceDurationSeconds: number;
  randomBoostChance: number;
  boostBonusMin: number;
  boostBonusMax: number;
  maxPlayersPerRace: number;
  autoStartNextRound: boolean;
  joinEnabled: boolean;
  inactivityTimeoutMs: number;
  obstacleDensity: number;
  boostPadDensity: number;
}

export const DEFAULT_RACE_CONFIG: RaceConfig = {
  trackLength: 100,
  minMoveDistance: 3.2,
  maxMoveDistance: 6.4,
  playerCooldownMs: 650,
  countdownSeconds: 3,
  nextRoundSeconds: 10,
  maxRaceDurationSeconds: 120,
  randomBoostChance: 0.16,
  boostBonusMin: 4.5,
  boostBonusMax: 8.5,
  maxPlayersPerRace: 12,
  autoStartNextRound: true,
  joinEnabled: true,
  inactivityTimeoutMs: 45000,
  obstacleDensity: 2,
  boostPadDensity: 2,
};

export interface SimulatorStatus {
  enabled: boolean;
  paceMs: number;
  activeBotCount: number;
}

export type YouTubeConnectionState =
  | 'unconfigured'
  | 'disconnected'
  | 'auth_required'
  | 'connecting'
  | 'connected_streaming'
  | 'connected_polling'
  | 'no_active_broadcast'
  | 'rate_limited'
  | 'error';

export type YouTubeAuthMode = 'oauth' | 'api_key' | 'none';

export interface YouTubeStatus {
  state: YouTubeConnectionState;
  authMode: YouTubeAuthMode;
  credentialsConfigured: boolean;
  apiKeyConfigured: boolean;
  channelIdConfigured: boolean;
  authenticated: boolean;
  transport: 'none' | 'stream' | 'polling';
  broadcastId: string | null;
  broadcastTitle: string | null;
  connectedChannelTitle: string | null;
  connectedChannelHandle: string | null;
  liveChatId: string | null;
  messagesReceived: number;
  lastMessageAt: number | null;
  quotaBackoffSec: number;
  lastError: string | null;
  callbackUrlPath: string;
}

export type EncoderState =
  | 'unavailable'
  | 'stopped'
  | 'starting'
  | 'streaming'
  | 'reconnecting'
  | 'error';

export interface EncoderStatus {
  state: EncoderState;
  ffmpegAvailable: boolean;
  streamKeyConfigured: boolean;
  videoSource: string;
  resolution: string;
  fps: number;
  bitrateKbps: number;
  framesEncoded: number;
  uptimeSeconds: number;
  restartCount: number;
  awaitingFrames?: boolean;
  lastError: string | null;
}

export interface ServerStatus {
  uptimeSeconds: number;
  connectedClients: number;
  chatMessagesPerMinute: number;
  rateLimitedCount: number;
  nodeVersion: string;
  mode: OperatingMode;
}

export interface AdminAuthStatus {
  envConfigured: boolean;
  claimed: boolean;
  unlocked?: boolean;
}

export interface SystemStatus {
  youtube: YouTubeStatus;
  encoder: EncoderStatus;
  server: ServerStatus;
  auth: AdminAuthStatus;
}

export interface RaceSnapshot {
  phase: RacePhase;
  pausedFromPhase: Exclude<RacePhase, 'paused'> | null;
  mode: OperatingMode;
  roundNumber: number;
  config: RaceConfig;
  countdownRemainingMs: number;
  nextRoundRemainingMs: number;
  raceElapsedMs: number;
  remainingDurationMs: number;
  startedAt: number | null;
  finishedAt: number | null;
  racers: ActiveRacer[];
  trackObjects: TrackObject[];
  lastResults: RaceResultEntry[];
  leaderboard: PlayerStats[];
  recentChat: ChatMessage[];
  simulator: SimulatorStatus;
  system: SystemStatus;
  serverTime: number;
}

export type RaceEvent =
  | {
      type: 'player:joined';
      racer: ActiveRacer;
    }
  | {
      type: 'player:moved';
      playerId: string;
      name: string;
      delta: number;
      newPosition: number;
      boosted: boolean;
      source: 'message' | 'pad' | 'random_boost';
    }
  | {
      type: 'player:obstacle';
      playerId: string;
      name: string;
      kind: ObstacleKind;
      penalty: number;
      newPosition: number;
    }
  | {
      type: 'player:overtake';
      playerId: string;
      name: string;
      passedPlayerId: string;
      passedName: string;
      newRank: number;
    }
  | {
      type: 'player:finished';
      playerId: string;
      name: string;
      rank: number;
      finishTimeMs: number;
    }
  | {
      type: 'race:countdown_tick';
      secondsLeft: number;
    }
  | {
      type: 'race:started';
      roundNumber: number;
    }
  | {
      type: 'race:paused';
      paused: boolean;
    }
  | {
      type: 'race:finished';
      roundNumber: number;
      winner: RaceResultEntry | null;
      results: RaceResultEntry[];
    }
  | {
      type: 'race:reset';
      roundNumber: number;
    }
  | {
      type: 'chat:message';
      message: ChatMessage;
    };

export interface PlayerJoinPayload {
  name: string;
  livery?: CarLiveryId;
  channelId?: string;
}

export interface ChatSendPayload {
  senderName: string;
  text: string;
  livery?: CarLiveryId;
  channelId?: string;
  isBot?: boolean;
}

// Strict Socket.IO event contract
export interface ServerToClientEvents {
  'game:state': (snapshot: RaceSnapshot) => void;
  'player:joined': (payload: { racer: ActiveRacer }) => void;
  'player:moved': (payload: {
    playerId: string;
    name: string;
    delta: number;
    newPosition: number;
    boosted: boolean;
    source: 'message' | 'pad' | 'random_boost';
  }) => void;
  'leaderboard:update': (payload: { leaderboard: PlayerStats[] }) => void;
  'race:started': (payload: { roundNumber: number }) => void;
  'race:finished': (payload: {
    roundNumber: number;
    winner: RaceResultEntry | null;
    results: RaceResultEntry[];
  }) => void;
  'race:reset': (payload: { roundNumber: number }) => void;
  'race:event': (event: RaceEvent) => void;
  'system:status': (status: SystemStatus) => void;
  'admin:error': (payload: { code: string; message: string }) => void;
}

export interface ClientToServerEvents {
  'state:request': () => void;
  'player:join': (payload: PlayerJoinPayload) => void;
  'chat:send': (payload: ChatSendPayload) => void;
  'admin:start': () => void;
  'admin:pause': () => void;
  'admin:resume': () => void;
  'admin:restart': () => void;
  'admin:finish': () => void;
  'admin:mode': (payload: { mode: OperatingMode }) => void;
  'admin:add_bots': (payload: { count: number }) => void;
  'admin:remove_player': (payload: { playerId: string }) => void;
  'admin:clear_racers': () => void;
  'admin:config': (payload: { patch: Partial<RaceConfig> }) => void;
  'admin:simulator': (payload: { enabled: boolean; paceMs?: number }) => void;
  'admin:clear_stats': () => void;
  'admin:youtube_connect': () => void;
  'admin:youtube_disconnect': () => void;
  'admin:encoder_start': () => void;
  'admin:encoder_stop': () => void;
}
