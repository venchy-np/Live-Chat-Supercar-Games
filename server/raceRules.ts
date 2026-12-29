import {
  ActiveRacer,
  CAR_LIVERIES,
  CarLiveryId,
  ObstacleKind,
  PlayerStats,
  RaceConfig,
  RaceResultEntry,
  TrackObject,
} from '../shared/types';

export type RngFn = () => number;

export type ParsedCommand =
  | { kind: 'join'; requestedLivery?: CarLiveryId }
  | { kind: 'top' }
  | { kind: 'stats' }
  | { kind: 'help' }
  | { kind: 'message'; text: string };

const VALID_LIVERIES = new Set<string>(CAR_LIVERIES.map((l) => l.id));
const OBSTACLE_KINDS: ObstacleKind[] = ['cone', 'oil', 'barrier'];

export function normalizePlayerId(name: string): string {
  const cleaned = sanitizeDisplayName(name).toLowerCase();
  return cleaned.replace(/[^a-z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 32) || 'viewer';
}

export function sanitizeDisplayName(raw: string): string {
  const trimmed = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim();
  if (!trimmed) return 'Viewer';
  return trimmed.slice(0, 20);
}

export function sanitizeChatText(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 140);
}

export function parseChatInput(rawText: string): ParsedCommand {
  const text = sanitizeChatText(rawText);
  if (!text) {
    return { kind: 'message', text: '' };
  }

  const lower = text.toLowerCase();
  const parts = lower.split(/\s+/);
  const cmd = parts[0];

  if (cmd === '!join') {
    const arg = parts[1];
    if (arg && VALID_LIVERIES.has(arg)) {
      return { kind: 'join', requestedLivery: arg as CarLiveryId };
    }
    return { kind: 'join' };
  }
  if (cmd === '!top' || cmd === '!leaderboard' || cmd === '!leaders') {
    return { kind: 'top' };
  }
  if (cmd === '!stats' || cmd === '!me' || cmd === '!record') {
    return { kind: 'stats' };
  }
  if (cmd === '!help' || cmd === '!commands' || cmd === '!rules') {
    return { kind: 'help' };
  }

  return { kind: 'message', text };
}

export function chooseLivery(
  usedLiveries: Set<CarLiveryId>,
  requested?: CarLiveryId,
  seedIndex = 0
): CarLiveryId {
  if (requested && VALID_LIVERIES.has(requested)) {
    return requested;
  }
  for (const livery of CAR_LIVERIES) {
    if (!usedLiveries.has(livery.id)) {
      return livery.id;
    }
  }
  return CAR_LIVERIES[Math.abs(seedIndex) % CAR_LIVERIES.length].id;
}

export function findNextOpenLane(racers: ActiveRacer[], maxLanes: number): number | null {
  const occupied = new Set(racers.map((r) => r.lane));
  for (let lane = 0; lane < maxLanes; lane++) {
    if (!occupied.has(lane)) return lane;
  }
  return null;
}

export function isOnCooldown(racer: ActiveRacer, now: number): { blocked: boolean; remainingMs: number } {
  const remainingMs = racer.cooldownUntil - now;
  return {
    blocked: remainingMs > 0,
    remainingMs: Math.max(0, remainingMs),
  };
}

export function calculateMoveDelta(
  config: RaceConfig,
  racer: ActiveRacer,
  rng: RngFn = Math.random
): { delta: number; randomBoosted: boolean; boostBonus: number } {
  const span = Math.max(0, config.maxMoveDistance - config.minMoveDistance);
  const base = config.minMoveDistance + rng() * span;

  // Mild penalty while stumbling from a recent obstacle hit
  const stumbleFactor = racer.stumbleTimerMs > 0 ? 0.58 : 1;

  // Random chat turbo crit
  const randomBoosted = rng() < config.randomBoostChance;
  const boostBonus = randomBoosted
    ? config.boostBonusMin + rng() * Math.max(0, config.boostBonusMax - config.boostBonusMin)
    : 0;

  const total = Math.max(0.8, (base * stumbleFactor) + boostBonus);
  return {
    delta: Math.round(total * 100) / 100,
    randomBoosted,
    boostBonus: Math.round(boostBonus * 100) / 100,
  };
}

export function checkTrackObjectCollisions(
  racer: ActiveRacer,
  prevPos: number,
  nextPos: number,
  trackObjects: TrackObject[]
): {
  triggeredObjects: TrackObject[];
  bonusDelta: number;
  penaltyDelta: number;
  hitBoost: boolean;
  hitObstacle: ObstacleKind | null;
} {
  const triggeredObjects: TrackObject[] = [];
  let bonusDelta = 0;
  let penaltyDelta = 0;
  let hitBoost = false;
  let hitObstacle: ObstacleKind | null = null;

  for (const obj of trackObjects) {
    if (obj.lane !== racer.lane) continue;
    if (obj.triggeredBy.includes(racer.id)) continue;

    // Crossed or landed close to object
    if (obj.position >= prevPos - 0.5 && obj.position <= nextPos + 1.0) {
      triggeredObjects.push(obj);
      if (obj.type === 'boost') {
        bonusDelta += 4.2;
        hitBoost = true;
      } else {
        const penalty = obj.kind === 'barrier' ? 2.8 : obj.kind === 'oil' ? 2.1 : 1.5;
        penaltyDelta += penalty;
        hitObstacle = obj.kind as ObstacleKind;
      }
    }
  }

  return {
    triggeredObjects,
    bonusDelta: Math.round(bonusDelta * 100) / 100,
    penaltyDelta: Math.round(penaltyDelta * 100) / 100,
    hitBoost,
    hitObstacle,
  };
}

export function generateTrackObjects(
  laneCount: number,
  config: RaceConfig,
  rng: RngFn = Math.random
): TrackObject[] {
  const objects: TrackObject[] = [];
  const startSafeZone = Math.min(16, config.trackLength * 0.16);
  const endSafeZone = config.trackLength - Math.min(12, config.trackLength * 0.12);
  const usable = Math.max(20, endSafeZone - startSafeZone);

  for (let lane = 0; lane < laneCount; lane++) {
    const placedPositions: number[] = [];

    const tryPickPosition = (): number | null => {
      for (let attempt = 0; attempt < 15; attempt++) {
        const pos = Math.round((startSafeZone + rng() * usable) * 10) / 10;
        const tooClose = placedPositions.some((p) => Math.abs(p - pos) < 12);
        if (!tooClose) {
          placedPositions.push(pos);
          return pos;
        }
      }
      return null;
    };

    for (let b = 0; b < config.boostPadDensity; b++) {
      const pos = tryPickPosition();
      if (pos !== null) {
        objects.push({
          id: `boost-l${lane}-${b}-${Math.round(pos * 10)}`,
          lane,
          position: pos,
          type: 'boost',
          kind: 'turbo',
          triggeredBy: [],
        });
      }
    }

    for (let o = 0; o < config.obstacleDensity; o++) {
      const pos = tryPickPosition();
      if (pos !== null) {
        const kind = OBSTACLE_KINDS[Math.floor(rng() * OBSTACLE_KINDS.length)];
        objects.push({
          id: `obs-l${lane}-${o}-${Math.round(pos * 10)}`,
          lane,
          position: pos,
          type: 'obstacle',
          kind,
          triggeredBy: [],
        });
      }
    }
  }

  return objects.sort((a, b) => a.position - b.position);
}

export function computeRanks(racers: ActiveRacer[]): ActiveRacer[] {
  const sorted = [...racers].sort((a, b) => {
    if (a.finished && b.finished) {
      return (a.finishOrder ?? 999) - (b.finishOrder ?? 999);
    }
    if (a.finished) return -1;
    if (b.finished) return 1;
    if (b.position !== a.position) return b.position - a.position;
    if (a.lastMoveAt !== b.lastMoveAt) return a.lastMoveAt - b.lastMoveAt;
    return a.lane - b.lane;
  });

  sorted.forEach((r, idx) => {
    r.rank = idx + 1;
  });
  return sorted;
}

export function buildRaceResults(racers: ActiveRacer[]): RaceResultEntry[] {
  const sorted = computeRanks([...racers]);
  return sorted.map((r) => ({
    rank: r.rank,
    playerId: r.id,
    name: r.name,
    livery: r.livery,
    finishTimeMs: r.finishTimeMs,
    position: Math.round(r.position * 10) / 10,
    moveCount: r.moveCount,
    boostsHit: r.boostsHit,
    obstaclesHit: r.obstaclesHit,
    isBot: r.isBot,
  }));
}

export function sortLeaderboard(statsList: PlayerStats[]): PlayerStats[] {
  return [...statsList].sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.podiums !== a.podiums) return b.podiums - a.podiums;
    const aTime = a.bestFinishTimeMs ?? Number.MAX_SAFE_INTEGER;
    const bTime = b.bestFinishTimeMs ?? Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    if (b.racesPlayed !== a.racesPlayed) return b.racesPlayed - a.racesPlayed;
    return b.totalMessages - a.totalMessages;
  });
}

export function applyRaceResultToStats(
  existing: PlayerStats | undefined,
  racer: ActiveRacer,
  now: number
): PlayerStats {
  const base: PlayerStats = existing
    ? { ...existing }
    : {
        id: racer.id,
        name: racer.name,
        livery: racer.livery,
        racesPlayed: 0,
        wins: 0,
        podiums: 0,
        totalMessages: 0,
        bestFinishTimeMs: null,
        bestPosition: null,
        totalBoostsHit: 0,
        totalObstaclesHit: 0,
        currentStreak: 0,
        longestStreak: 0,
        lastSeenAt: now,
        isBot: racer.isBot,
      };

  base.name = racer.name;
  base.livery = racer.livery;
  base.racesPlayed += 1;
  base.totalMessages += racer.moveCount;
  base.totalBoostsHit += racer.boostsHit;
  base.totalObstaclesHit += racer.obstaclesHit;
  base.lastSeenAt = now;
  base.isBot = racer.isBot;

  if (racer.rank === 1 && racer.finished) {
    base.wins += 1;
    base.currentStreak += 1;
    base.longestStreak = Math.max(base.longestStreak, base.currentStreak);
  } else {
    base.currentStreak = 0;
  }

  if (racer.rank <= 3 && racer.finished) {
    base.podiums += 1;
  }

  if (racer.finishTimeMs !== null) {
    base.bestFinishTimeMs =
      base.bestFinishTimeMs === null
        ? racer.finishTimeMs
        : Math.min(base.bestFinishTimeMs, racer.finishTimeMs);
  }

  base.bestPosition =
    base.bestPosition === null ? racer.rank : Math.min(base.bestPosition, racer.rank);

  return base;
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--';
  const totalSec = ms / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(2)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${secs}`;
}

export function clampConfigPatch(patch: Partial<RaceConfig>, current: RaceConfig): RaceConfig {
  const num = (val: unknown, fallback: number, min: number, max: number): number => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, val));
  };

  const trackLength = Math.round(num(patch.trackLength, current.trackLength, 40, 300));
  const minMoveDistance = Math.round(num(patch.minMoveDistance, current.minMoveDistance, 1, 20) * 10) / 10;
  const maxMoveDistance = Math.round(
    Math.max(minMoveDistance + 0.5, num(patch.maxMoveDistance, current.maxMoveDistance, 2, 30)) * 10
  ) / 10;

  return {
    trackLength,
    minMoveDistance,
    maxMoveDistance,
    playerCooldownMs: Math.round(num(patch.playerCooldownMs, current.playerCooldownMs, 150, 5000)),
    countdownSeconds: Math.round(num(patch.countdownSeconds, current.countdownSeconds, 1, 10)),
    nextRoundSeconds: Math.round(num(patch.nextRoundSeconds, current.nextRoundSeconds, 3, 30)),
    maxRaceDurationSeconds: Math.round(num(patch.maxRaceDurationSeconds, current.maxRaceDurationSeconds, 20, 300)),
    randomBoostChance: Math.round(num(patch.randomBoostChance, current.randomBoostChance, 0, 0.75) * 100) / 100,
    boostBonusMin: Math.round(num(patch.boostBonusMin, current.boostBonusMin, 1, 20) * 10) / 10,
    boostBonusMax: Math.round(
      Math.max(
        num(patch.boostBonusMin, current.boostBonusMin, 1, 20) + 1,
        num(patch.boostBonusMax, current.boostBonusMax, 2, 30)
      ) * 10
    ) / 10,
    maxPlayersPerRace: Math.round(num(patch.maxPlayersPerRace, current.maxPlayersPerRace, 2, 16)),
    autoStartNextRound:
      typeof patch.autoStartNextRound === 'boolean'
        ? patch.autoStartNextRound
        : current.autoStartNextRound,
    joinEnabled:
      typeof patch.joinEnabled === 'boolean'
        ? patch.joinEnabled
        : current.joinEnabled,
    inactivityTimeoutMs: Math.round(num(patch.inactivityTimeoutMs, current.inactivityTimeoutMs, 15000, 180000)),
    obstacleDensity: Math.round(num(patch.obstacleDensity, current.obstacleDensity, 0, 5)),
    boostPadDensity: Math.round(num(patch.boostPadDensity, current.boostPadDensity, 0, 5)),
  };
}
