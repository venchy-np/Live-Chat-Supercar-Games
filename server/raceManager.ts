import fs from 'node:fs';
import path from 'node:path';
import {
  ActiveRacer,
  CarLiveryId,
  ChatMessage,
  DEFAULT_RACE_CONFIG,
  OperatingMode,
  RaceConfig,
  RaceEvent,
  RacePhase,
  RaceResultEntry,
  RaceSnapshot,
  SimulatorStatus,
  SystemStatus,
  TrackObject,
} from '../shared/types';
import { PlayerStore } from './playerStore';
import {
  buildRaceResults,
  calculateMoveDelta,
  checkTrackObjectCollisions,
  chooseLivery,
  clampConfigPatch,
  computeRanks,
  findNextOpenLane,
  formatDuration,
  generateTrackObjects,
  isOnCooldown,
  normalizePlayerId,
  parseChatInput,
  RngFn,
  sanitizeDisplayName,
} from './raceRules';

const BOT_NAMES = [
  'ApexKai',
  'TurboMina',
  'DriftLeo',
  'NitroZoe',
  'RedlineSam',
  'VeloceAria',
  'PitCrewMax',
  'MonzaNia',
  'SlipstreamJo',
  'ChicaneEli',
  'PodiumTia',
  'GridRunner',
  'SuzukaRen',
  'CarbonDex',
  'FuelLineVy',
  'OversteerBo',
];

const MAX_CHAT_HISTORY = 80;

export interface RaceManagerOptions {
  rng?: RngFn;
  now?: () => number;
  persistStats?: boolean;
  statsFilePath?: string;
  seedInitialGrid?: number;
  onEvent?: (event: RaceEvent) => void;
  onSnapshot?: (snapshot: RaceSnapshot) => void;
  getSimulatorStatus?: () => SimulatorStatus;
  getSystemStatus?: () => SystemStatus;
}

export class RaceManager {
  private phase: RacePhase = 'waiting';
  private pausedFromPhase: Exclude<RacePhase, 'paused'> | null = null;
  private mode: OperatingMode = 'mock';
  private roundNumber = 1;
  private config: RaceConfig = { ...DEFAULT_RACE_CONFIG };
  private racers: ActiveRacer[] = [];
  private trackObjects: TrackObject[] = [];
  private lastResults: RaceResultEntry[] = [];
  private chatHistory: ChatMessage[] = [];
  private countdownRemainingMs = 0;
  private nextRoundRemainingMs = 0;
  private raceElapsedAccumMs = 0;
  private startedAt: number | null = null;
  private finishedAt: number | null = null;
  private finishOrderCounter = 0;
  private lastCountdownWholeSec = -1;
  private messageSeq = 0;
  private chatTimestamps: number[] = [];

  private readonly store: PlayerStore;
  private readonly rng: RngFn;
  private readonly nowFn: () => number;
  private readonly onEvent?: (event: RaceEvent) => void;
  private readonly onSnapshot?: (snapshot: RaceSnapshot) => void;
  private readonly getSimulatorStatus?: () => SimulatorStatus;
  private readonly getSystemStatus?: () => SystemStatus;

  private readonly persistSettings: boolean;
  private readonly settingsFilePath: string | null;

  constructor(options: RaceManagerOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.nowFn = options.now ?? (() => Date.now());
    this.onEvent = options.onEvent;
    this.onSnapshot = options.onSnapshot;
    this.getSimulatorStatus = options.getSimulatorStatus;
    this.getSystemStatus = options.getSystemStatus;
    this.persistSettings = options.persistStats ?? true;
    const baseRoot = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : process.cwd();
    this.settingsFilePath = this.persistSettings ? path.join(baseRoot, 'data', 'race-config.json') : null;
    this.store = new PlayerStore(this.persistSettings, options.statsFilePath);
    this.loadPersistedSettings();

    const envMode = (process.env.RACE_MODE ?? '').trim().toLowerCase();
    if (envMode === 'live' || envMode === 'mock') {
      this.mode = envMode;
    }

    // Never seed preset bot cars in Live YouTube mode
    const seedCount = this.mode === 'live' ? 0 : (options.seedInitialGrid ?? 6);
    if (seedCount > 0) {
      this.addBots(seedCount, true);
    }
    this.regenerateTrackObjects();
    this.pushSystemChat(
      this.mode === 'live'
        ? 'Live YouTube grid is ready. Only viewers who type !join in YouTube Live Chat will appear on track!'
        : 'Grid is open. Type !join to enter, send any chat message to drive, !top for leaders, !stats for your record, or !help for commands.'
    );
  }

  private loadPersistedSettings(): void {
    if (!this.settingsFilePath || !fs.existsSync(this.settingsFilePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsFilePath, 'utf-8')) as {
        mode?: unknown;
        config?: Partial<RaceConfig>;
      };
      if (raw.config && typeof raw.config === 'object') {
        this.config = clampConfigPatch(raw.config, this.config);
      }
      if (raw.mode === 'live' || raw.mode === 'mock') {
        this.mode = raw.mode;
      }
    } catch {
      // Ignore corrupt config file cleanly
    }
  }

  private savePersistedSettings(): void {
    if (!this.settingsFilePath) return;
    try {
      const dir = path.dirname(this.settingsFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmp = `${this.settingsFilePath}.tmp`;
      const payload = JSON.stringify({ mode: this.mode, config: this.config }, null, 2);
      fs.writeFileSync(tmp, payload, 'utf-8');
      fs.renameSync(tmp, this.settingsFilePath);
    } catch {
      // Keep running in memory if FS is read-only
    }
  }

  private now(): number {
    return this.nowFn();
  }

  private nextMessageId(): string {
    this.messageSeq += 1;
    return `msg-${this.now()}-${this.messageSeq}`;
  }

  private emitEvent(event: RaceEvent): void {
    this.onEvent?.(event);
  }

  private emitSnapshot(): void {
    this.onSnapshot?.(this.getSnapshot());
  }

  private recordChatActivity(now: number): void {
    this.chatTimestamps.push(now);
    const cutoff = now - 60000;
    while (this.chatTimestamps.length > 0 && this.chatTimestamps[0] < cutoff) {
      this.chatTimestamps.shift();
    }
  }

  getChatMessagesPerMinute(): number {
    const cutoff = this.now() - 60000;
    while (this.chatTimestamps.length > 0 && this.chatTimestamps[0] < cutoff) {
      this.chatTimestamps.shift();
    }
    return this.chatTimestamps.length;
  }

  private pushChat(msg: Omit<ChatMessage, 'id' | 'timestamp'>): ChatMessage {
    const full: ChatMessage = {
      ...msg,
      id: this.nextMessageId(),
      timestamp: this.now(),
    };
    this.chatHistory.push(full);
    if (this.chatHistory.length > MAX_CHAT_HISTORY) {
      this.chatHistory.splice(0, this.chatHistory.length - MAX_CHAT_HISTORY);
    }
    this.emitEvent({ type: 'chat:message', message: full });
    return full;
  }

  private pushSystemChat(text: string): void {
    this.pushChat({
      senderId: 'system',
      senderName: 'Race Control',
      text,
      type: 'system',
      source: 'system',
    });
  }

  private regenerateTrackObjects(): void {
    const laneCount = Math.max(this.racers.length, 6);
    this.trackObjects = generateTrackObjects(laneCount, this.config, this.rng);
  }

  getRacers(): ActiveRacer[] {
    return this.racers;
  }

  getPhase(): RacePhase {
    return this.phase;
  }

  getMode(): OperatingMode {
    return this.mode;
  }

  getConfig(): RaceConfig {
    return this.config;
  }

  private resolvePlayerId(name: string, channelId?: string): string {
    if (channelId && channelId.trim().length > 0) {
      return `yt_${channelId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`;
    }
    return normalizePlayerId(name);
  }

  getDefaultSystemStatus(): SystemStatus {
    return {
      youtube: {
        state: 'unconfigured',
        authMode: 'none',
        credentialsConfigured: false,
        apiKeyConfigured: false,
        channelIdConfigured: false,
        authenticated: false,
        transport: 'none',
        broadcastId: null,
        broadcastTitle: null,
        connectedChannelTitle: null,
        connectedChannelHandle: null,
        liveChatId: null,
        messagesReceived: 0,
        lastMessageAt: null,
        quotaBackoffSec: 0,
        lastError: null,
        callbackUrlPath: '/auth/callback',
      },
      encoder: {
        state: 'stopped',
        ffmpegAvailable: false,
        streamKeyConfigured: false,
        videoSource: 'x11grab::99',
        resolution: '1080x1920',
        fps: 30,
        bitrateKbps: 0,
        framesEncoded: 0,
        uptimeSeconds: 0,
        restartCount: 0,
        lastError: null,
      },
      server: {
        uptimeSeconds: Math.round(process.uptime()),
        connectedClients: 0,
        chatMessagesPerMinute: this.getChatMessagesPerMinute(),
        rateLimitedCount: 0,
        nodeVersion: process.version,
        mode: this.mode,
      },
      auth: {
        envConfigured: false,
        claimed: false,
      },
    };
  }

  getSnapshot(): RaceSnapshot {
    const now = this.now();
    const raceElapsedMs =
      this.phase === 'racing' || this.phase === 'paused' || this.phase === 'finished'
        ? Math.max(0, this.raceElapsedAccumMs)
        : 0;
    const maxDurationMs = this.config.maxRaceDurationSeconds * 1000;
    const remainingDurationMs = Math.max(0, maxDurationMs - raceElapsedMs);

    return {
      phase: this.phase,
      pausedFromPhase: this.pausedFromPhase,
      mode: this.mode,
      roundNumber: this.roundNumber,
      config: { ...this.config },
      countdownRemainingMs: Math.max(0, this.countdownRemainingMs),
      nextRoundRemainingMs: Math.max(0, this.nextRoundRemainingMs),
      raceElapsedMs,
      remainingDurationMs,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      racers: this.racers.map((r) => ({ ...r })),
      trackObjects: this.trackObjects.map((o) => ({ ...o, triggeredBy: [...o.triggeredBy] })),
      lastResults: this.lastResults.map((r) => ({ ...r })),
      leaderboard: this.store.getLeaderboard(25),
      recentChat: [...this.chatHistory],
      simulator: this.getSimulatorStatus
        ? this.getSimulatorStatus()
        : { enabled: false, paceMs: 380, activeBotCount: this.racers.filter((r) => r.isBot).length },
      system: this.getSystemStatus ? this.getSystemStatus() : this.getDefaultSystemStatus(),
      serverTime: now,
    };
  }

  setMode(nextMode: OperatingMode): void {
    if (nextMode !== 'mock' && nextMode !== 'live') return;
    const changed = this.mode !== nextMode;
    this.mode = nextMode;

    if (nextMode === 'live') {
      const prevLen = this.racers.length;
      this.racers = this.racers.filter((r) => !r.isBot);
      const removedBots = prevLen - this.racers.length;
      if (removedBots > 0) {
        this.racers.forEach((r, idx) => {
          r.lane = idx;
        });
        computeRanks(this.racers);
        this.regenerateTrackObjects();
      }
      if (changed || removedBots > 0) {
        this.pushSystemChat(
          removedBots > 0
            ? `Switched to LIVE mode and removed ${removedBots} preset test cars. Viewers join by typing !join in YouTube Live Chat.`
            : 'Switched to LIVE mode (YouTube Live Chat). Only viewers who type !join will appear.'
        );
      }
    } else if (changed) {
      this.pushSystemChat('Switched to MOCK mode (local simulator and test chat).');
    }
    this.savePersistedSettings();
    this.emitSnapshot();
  }

  handleChatMessage(
    rawSenderName: string,
    rawText: string,
    requestedLivery?: CarLiveryId,
    isBot = false,
    options?: { channelId?: string; source?: 'mock' | 'youtube' }
  ): void {
    const senderName = sanitizeDisplayName(rawSenderName);
    const channelId = options?.channelId;
    const source = options?.source ?? (channelId ? 'youtube' : 'mock');
    const playerId = this.resolvePlayerId(senderName, channelId);
    const parsed = parseChatInput(rawText);

    this.recordChatActivity(this.now());

    if (parsed.kind === 'help') {
      this.pushChat({
        senderId: playerId,
        senderName,
        text: rawText.trim(),
        type: 'command',
        source,
      });
      this.pushSystemChat(
        'Commands: !join [color] enters your car · Any chat message accelerates your car (with brief anti-spam cooldown) · !top shows rankings · !stats shows personal records.'
      );
      this.emitSnapshot();
      return;
    }

    if (parsed.kind === 'top') {
      this.pushChat({
        senderId: playerId,
        senderName,
        text: rawText.trim(),
        type: 'command',
        source,
      });
      const leaders = this.store.getLeaderboard(20).filter((p) => p.racesPlayed > 0).slice(0, 5);
      if (leaders.length === 0) {
        this.pushSystemChat('No completed races yet. Finish Round 1 to record the first leaderboard!');
      } else {
        const line = leaders
          .map((p, idx) => `#${idx + 1} ${p.name} (${p.wins}W, best ${formatDuration(p.bestFinishTimeMs)})`)
          .join(' · ');
        this.pushSystemChat(`Top Leaders: ${line}`);
      }
      this.emitSnapshot();
      return;
    }

    if (parsed.kind === 'stats') {
      this.pushChat({
        senderId: playerId,
        senderName,
        text: rawText.trim(),
        type: 'command',
        source,
      });
      const stats = this.store.get(playerId);
      if (!stats || stats.racesPlayed === 0) {
        this.pushSystemChat(`${senderName}: No finished races recorded yet. Type !join and race to build your record!`);
      } else {
        const winRate = Math.round((stats.wins / stats.racesPlayed) * 100);
        this.pushSystemChat(
          `${stats.name}: ${stats.wins} wins / ${stats.racesPlayed} races (${winRate}%) · Best ${formatDuration(stats.bestFinishTimeMs)} · ${stats.totalBoostsHit} boosts · ${stats.totalMessages} msgs.`
        );
      }
      this.emitSnapshot();
      return;
    }

    if (parsed.kind === 'join') {
      this.joinPlayer(senderName, parsed.requestedLivery ?? requestedLivery, isBot, false, channelId, source);
      this.emitSnapshot();
      return;
    }

    if (!parsed.text) return;

    const racer = this.racers.find((r) => r.id === playerId);
    if (!racer) {
      this.pushChat({
        senderId: playerId,
        senderName,
        text: parsed.text,
        type: 'chat',
        source,
      });
      this.pushSystemChat(`${senderName}, send !join first to get your supercar on the starting grid!`);
      this.emitSnapshot();
      return;
    }

    if (this.phase === 'waiting' || this.phase === 'countdown' || this.phase === 'paused' || this.phase === 'finished') {
      racer.lastMessageText = parsed.text;
      racer.lastMessageAt = this.now();
      racer.eliminated = false;
      this.pushChat({
        senderId: playerId,
        senderName: racer.name,
        text: parsed.text,
        type: 'chat',
        source,
        livery: racer.livery,
      });
      this.emitSnapshot();
      return;
    }

    this.advanceRacer(racer, parsed.text, source);
  }

  joinPlayer(
    rawName: string,
    requestedLivery?: CarLiveryId,
    isBot = false,
    silent = false,
    channelId?: string,
    source: 'mock' | 'youtube' = channelId ? 'youtube' : 'mock'
  ): ActiveRacer | null {
    if (!this.config.joinEnabled && !isBot) {
      if (!silent) {
        this.pushSystemChat('Joining is currently locked by Race Control.');
      }
      return null;
    }

    const name = sanitizeDisplayName(rawName);
    const id = this.resolvePlayerId(name, channelId);
    const now = this.now();

    const existing = this.racers.find((r) => r.id === id);
    if (existing) {
      existing.eliminated = false;
      existing.name = name;
      existing.lastMessageAt = now;
      if (requestedLivery) {
        existing.livery = requestedLivery;
        this.store.ensurePlayer(id, existing.name, existing.livery, existing.isBot, now);
      }
      if (!silent) {
        this.pushSystemChat(`${existing.name} is already on the grid in Lane ${existing.lane + 1}.`);
      }
      return existing;
    }

    const lane = findNextOpenLane(this.racers, this.config.maxPlayersPerRace);
    if (lane === null) {
      if (!silent) {
        this.pushSystemChat(`Grid is full (${this.config.maxPlayersPerRace}/${this.config.maxPlayersPerRace}). ${name} can join next round.`);
      }
      return null;
    }

    const usedLiveries = new Set<CarLiveryId>(this.racers.map((r) => r.livery));
    const livery = chooseLivery(usedLiveries, requestedLivery, this.racers.length);

    const racer: ActiveRacer = {
      id,
      channelId,
      name,
      lane,
      livery,
      position: 0,
      rank: this.racers.length + 1,
      previousRank: this.racers.length + 1,
      finished: false,
      finishTimeMs: null,
      finishOrder: null,
      lastMoveAt: now,
      cooldownUntil: 0,
      boostTimerMs: 0,
      stumbleTimerMs: 0,
      moveCount: 0,
      boostsHit: 0,
      obstaclesHit: 0,
      lastDelta: 0,
      lastMessageText: '',
      lastMessageAt: now,
      eliminated: false,
      isBot,
    };

    this.racers.push(racer);
    computeRanks(this.racers);
    this.store.ensurePlayer(id, name, livery, isBot, now);

    const hasObjects = this.trackObjects.some((o) => o.lane === lane);
    if (!hasObjects) {
      const extra = generateTrackObjects(lane + 1, this.config, this.rng).filter((o) => o.lane === lane);
      this.trackObjects.push(...extra);
    }

    this.emitEvent({ type: 'player:joined', racer: { ...racer } });
    if (!silent) {
      this.pushChat({
        senderId: id,
        senderName: name,
        text: '!join',
        type: 'command',
        source,
        livery,
      });
      this.pushSystemChat(`${name} lined up in Lane ${lane + 1} (${livery}).`);
    }
    return racer;
  }

  private advanceRacer(racer: ActiveRacer, text: string, source: 'mock' | 'youtube'): void {
    const now = this.now();
    if (racer.finished) {
      this.pushChat({
        senderId: racer.id,
        senderName: racer.name,
        text,
        type: 'chat',
        source,
        livery: racer.livery,
      });
      return;
    }

    const cooldown = isOnCooldown(racer, now);
    if (cooldown.blocked) {
      if (!racer.isBot) {
        this.pushChat({
          senderId: racer.id,
          senderName: racer.name,
          text: `Cooldown active (${(cooldown.remainingMs / 1000).toFixed(1)}s) — slow down slightly!`,
          type: 'cooldown',
          source,
          livery: racer.livery,
        });
      }
      this.emitSnapshot();
      return;
    }

    racer.eliminated = false;
    racer.cooldownUntil = now + this.config.playerCooldownMs;
    racer.lastMoveAt = now;
    racer.lastMessageAt = now;
    racer.lastMessageText = text;
    racer.moveCount += 1;

    const prevRanks = new Map<string, number>();
    for (const r of this.racers) {
      prevRanks.set(r.id, r.rank);
      r.previousRank = r.rank;
    }

    const prevPos = racer.position;
    const { delta, randomBoosted } = calculateMoveDelta(this.config, racer, this.rng);
    let targetPos = prevPos + delta;

    const collision = checkTrackObjectCollisions(racer, prevPos, targetPos, this.trackObjects);
    for (const obj of collision.triggeredObjects) {
      obj.triggeredBy.push(racer.id);
    }

    let finalDelta = delta + collision.bonusDelta - collision.penaltyDelta;
    if (finalDelta < 0.6) finalDelta = 0.6;
    targetPos = Math.min(this.config.trackLength, Math.max(prevPos, prevPos + finalDelta));
    const appliedDelta = Math.round((targetPos - prevPos) * 100) / 100;

    racer.position = Math.round(targetPos * 100) / 100;
    racer.lastDelta = appliedDelta;

    const boosted = randomBoosted || collision.hitBoost;
    if (boosted) {
      racer.boostsHit += 1;
      racer.boostTimerMs = 1100;
      racer.stumbleTimerMs = 0;
    }

    if (collision.hitObstacle) {
      racer.obstaclesHit += 1;
      racer.stumbleTimerMs = 1200;
      this.emitEvent({
        type: 'player:obstacle',
        playerId: racer.id,
        name: racer.name,
        kind: collision.hitObstacle,
        penalty: collision.penaltyDelta,
        newPosition: racer.position,
      });
    }

    this.emitEvent({
      type: 'player:moved',
      playerId: racer.id,
      name: racer.name,
      delta: appliedDelta,
      newPosition: racer.position,
      boosted,
      source: collision.hitBoost ? 'pad' : randomBoosted ? 'random_boost' : 'message',
    });

    this.pushChat({
      senderId: racer.id,
      senderName: racer.name,
      text,
      type: 'chat',
      source,
      livery: racer.livery,
      meta: {
        delta: appliedDelta,
        boosted,
        obstacle: collision.hitObstacle ?? undefined,
      },
    });

    if (racer.position >= this.config.trackLength && !racer.finished) {
      this.finishOrderCounter += 1;
      racer.finished = true;
      racer.finishOrder = this.finishOrderCounter;
      racer.finishTimeMs = Math.max(100, Math.round(this.raceElapsedAccumMs));
    }

    computeRanks(this.racers);
    const oldRank = prevRanks.get(racer.id) ?? racer.rank;
    if (racer.rank < oldRank) {
      const passed = this.racers.find(
        (r) => r.id !== racer.id && (prevRanks.get(r.id) ?? 99) < oldRank && r.rank > racer.rank
      );
      if (passed) {
        this.emitEvent({
          type: 'player:overtake',
          playerId: racer.id,
          name: racer.name,
          passedPlayerId: passed.id,
          passedName: passed.name,
          newRank: racer.rank,
        });
      }
    }

    if (racer.finished && racer.finishOrder === 1) {
      this.emitEvent({
        type: 'player:finished',
        playerId: racer.id,
        name: racer.name,
        rank: 1,
        finishTimeMs: racer.finishTimeMs ?? 0,
      });
      this.completeRace();
      return;
    }

    this.emitSnapshot();
  }

  startRace(): boolean {
    if (this.phase === 'paused') {
      return this.resumeRace();
    }
    if (this.phase === 'countdown' || this.phase === 'racing') {
      return false;
    }
    if (this.racers.length === 0 && this.mode === 'mock') {
      this.addBots(4, true);
    }

    this.resetRacerPositionsForRound();
    this.phase = 'countdown';
    this.pausedFromPhase = null;
    this.countdownRemainingMs = this.config.countdownSeconds * 1000;
    this.lastCountdownWholeSec = this.config.countdownSeconds;
    this.nextRoundRemainingMs = 0;
    this.raceElapsedAccumMs = 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.finishOrderCounter = 0;
    this.emitEvent({ type: 'race:countdown_tick', secondsLeft: this.config.countdownSeconds });
    this.pushSystemChat(`Round ${this.roundNumber} starting in ${this.config.countdownSeconds}... Engines ready!`);
    this.emitSnapshot();
    return true;
  }

  pauseRace(): boolean {
    if (this.phase === 'paused' || this.phase === 'waiting' || this.phase === 'finished') {
      return false;
    }
    this.pausedFromPhase = this.phase;
    this.phase = 'paused';
    this.emitEvent({ type: 'race:paused', paused: true });
    this.pushSystemChat('Race paused by Race Control.');
    this.emitSnapshot();
    return true;
  }

  resumeRace(): boolean {
    if (this.phase !== 'paused') {
      return false;
    }
    this.phase = this.pausedFromPhase ?? 'racing';
    this.pausedFromPhase = null;
    this.emitEvent({ type: 'race:paused', paused: false });
    this.pushSystemChat('Race resumed.');
    this.emitSnapshot();
    return true;
  }

  private resetRacerPositionsForRound(): void {
    const now = this.now();
    this.racers.forEach((r, idx) => {
      r.position = 0;
      r.lane = idx;
      r.rank = idx + 1;
      r.previousRank = idx + 1;
      r.finished = false;
      r.finishTimeMs = null;
      r.finishOrder = null;
      r.cooldownUntil = 0;
      r.boostTimerMs = 0;
      r.stumbleTimerMs = 0;
      r.moveCount = 0;
      r.boostsHit = 0;
      r.obstaclesHit = 0;
      r.lastDelta = 0;
      r.lastMessageText = '';
      r.lastMessageAt = now;
      r.eliminated = false;
    });
    this.regenerateTrackObjects();
  }

  completeRace(reason?: 'timeout'): void {
    if (this.phase === 'finished') return;
    const now = this.now();
    this.phase = 'finished';
    this.pausedFromPhase = null;
    this.finishedAt = now;
    this.nextRoundRemainingMs = this.config.autoStartNextRound ? this.config.nextRoundSeconds * 1000 : 0;

    const results = buildRaceResults(this.racers);
    this.lastResults = results;
    this.store.recordRaceFinish(this.racers, now);

    const winner = results[0] ?? null;
    if (winner) {
      const timeLabel =
        winner.finishTimeMs !== null ? ` in ${formatDuration(winner.finishTimeMs)}` : ` at ${winner.position}m`;
      const prefix = reason === 'timeout' ? 'Time up! ' : 'Finish! ';
      this.pushChat({
        senderId: 'system',
        senderName: 'Race Control',
        text: `${prefix}${winner.name} wins Round ${this.roundNumber}${timeLabel}!`,
        type: 'event',
        source: 'system',
        livery: winner.livery,
        meta: { rank: 1 },
      });
    }

    this.emitEvent({
      type: 'race:finished',
      roundNumber: this.roundNumber,
      winner,
      results,
    });
    this.emitSnapshot();
  }

  resetRound(advanceRound = true): void {
    if (advanceRound && (this.phase === 'finished' || this.lastResults.length > 0)) {
      this.roundNumber += 1;
    }
    this.phase = 'waiting';
    this.pausedFromPhase = null;
    this.countdownRemainingMs = 0;
    this.nextRoundRemainingMs = 0;
    this.raceElapsedAccumMs = 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.finishOrderCounter = 0;
    this.resetRacerPositionsForRound();
    this.emitEvent({ type: 'race:reset', roundNumber: this.roundNumber });
    this.pushSystemChat(`Grid reset for Round ${this.roundNumber}. All players (including inactive) can race!`);
    this.emitSnapshot();
  }

  addBots(count: number, silent = false): number {
    const safeCount = Math.min(12, Math.max(1, Math.round(count)));
    let added = 0;
    const existingIds = new Set(this.racers.map((r) => r.id));

    for (const botName of BOT_NAMES) {
      if (added >= safeCount) break;
      if (this.racers.length >= this.config.maxPlayersPerRace) break;
      const id = normalizePlayerId(botName);
      if (existingIds.has(id)) continue;
      const racer = this.joinPlayer(botName, undefined, true, true);
      if (racer) {
        existingIds.add(id);
        added += 1;
      }
    }

    if (added > 0 && !silent) {
      this.pushSystemChat(`Added ${added} test driver${added > 1 ? 's' : ''} to the grid.`);
      this.emitSnapshot();
    }
    return added;
  }

  removePlayer(playerId: string): boolean {
    const idx = this.racers.findIndex((r) => r.id === playerId);
    if (idx === -1) return false;
    const [removed] = this.racers.splice(idx, 1);
    this.racers.forEach((r, laneIdx) => {
      r.lane = laneIdx;
    });
    computeRanks(this.racers);
    this.pushSystemChat(`${removed.name} left the grid.`);
    this.emitSnapshot();
    return true;
  }

  clearRacers(): void {
    this.racers = [];
    this.phase = 'waiting';
    this.pausedFromPhase = null;
    this.countdownRemainingMs = 0;
    this.nextRoundRemainingMs = 0;
    this.raceElapsedAccumMs = 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.regenerateTrackObjects();
    this.pushSystemChat('All cars cleared from the grid.');
    this.emitSnapshot();
  }

  updateConfig(patch: Partial<RaceConfig>): void {
    const prevLength = this.config.trackLength;
    const prevObs = this.config.obstacleDensity;
    const prevBoost = this.config.boostPadDensity;
    this.config = clampConfigPatch(patch, this.config);

    if (
      this.phase === 'waiting' &&
      (this.config.trackLength !== prevLength ||
        this.config.obstacleDensity !== prevObs ||
        this.config.boostPadDensity !== prevBoost)
    ) {
      this.regenerateTrackObjects();
    }

    if (this.phase === 'finished' && this.config.autoStartNextRound && this.nextRoundRemainingMs === 0) {
      this.nextRoundRemainingMs = this.config.nextRoundSeconds * 1000;
    }

    this.savePersistedSettings();
    this.emitSnapshot();
  }

  clearStats(): void {
    this.store.clearAll();
    this.pushSystemChat('Leaderboard and personal records cleared.');
    this.emitSnapshot();
  }

  tick(dtMs: number): void {
    if (this.phase === 'paused') return;

    const clampedDt = Math.min(250, Math.max(0, dtMs));
    let dirty = false;

    for (const racer of this.racers) {
      if (racer.boostTimerMs > 0) {
        racer.boostTimerMs = Math.max(0, racer.boostTimerMs - clampedDt);
      }
      if (racer.stumbleTimerMs > 0) {
        racer.stumbleTimerMs = Math.max(0, racer.stumbleTimerMs - clampedDt);
      }
      if (this.phase === 'racing' && !racer.finished && !racer.eliminated) {
        const idle = this.now() - racer.lastMessageAt;
        if (idle > this.config.inactivityTimeoutMs) {
          racer.eliminated = true;
          dirty = true;
        }
      }
    }

    if (this.phase === 'racing') {
      this.raceElapsedAccumMs += clampedDt;
      if (this.raceElapsedAccumMs >= this.config.maxRaceDurationSeconds * 1000) {
        this.completeRace('timeout');
        return;
      }
    }

    if (this.phase === 'countdown') {
      this.countdownRemainingMs -= clampedDt;
      const whole = Math.max(0, Math.ceil(this.countdownRemainingMs / 1000));
      if (whole !== this.lastCountdownWholeSec && whole > 0) {
        this.lastCountdownWholeSec = whole;
        this.emitEvent({ type: 'race:countdown_tick', secondsLeft: whole });
        dirty = true;
      }
      if (this.countdownRemainingMs <= 0) {
        this.countdownRemainingMs = 0;
        this.phase = 'racing';
        this.startedAt = this.now();
        this.raceElapsedAccumMs = 0;
        this.emitEvent({ type: 'race:started', roundNumber: this.roundNumber });
        this.pushSystemChat(`GO! Round ${this.roundNumber} is LIVE — type messages to race!`);
        dirty = true;
      }
    } else if (this.phase === 'finished' && this.config.autoStartNextRound) {
      this.nextRoundRemainingMs -= clampedDt;
      if (this.nextRoundRemainingMs <= 0) {
        this.roundNumber += 1;
        this.resetRacerPositionsForRound();
        this.phase = 'countdown';
        this.countdownRemainingMs = this.config.countdownSeconds * 1000;
        this.lastCountdownWholeSec = this.config.countdownSeconds;
        this.raceElapsedAccumMs = 0;
        this.startedAt = null;
        this.finishedAt = null;
        this.finishOrderCounter = 0;
        this.emitEvent({ type: 'race:countdown_tick', secondsLeft: this.config.countdownSeconds });
        this.pushSystemChat(`Round ${this.roundNumber} starting automatically in ${this.config.countdownSeconds}...`);
        dirty = true;
      }
    }

    if (dirty) {
      this.emitSnapshot();
    }
  }

  dispose(): void {
    this.store.dispose();
  }
}
