import fs from 'fs';
import path from 'path';
import { ActiveRacer, CarLiveryId, PlayerStats } from '../shared/types';
import { applyRaceResultToStats, sortLeaderboard } from './raceRules';

const BASE_DATA_ROOT = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : process.cwd();
const DEFAULT_DATA_DIR = path.join(BASE_DATA_ROOT, 'data');

export class PlayerStore {
  private stats = new Map<string, PlayerStats>();
  private filePath: string | null;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(persist = true, customFilePath?: string) {
    if (!persist) {
      this.filePath = null;
      return;
    }
    const targetPath = customFilePath
      ? path.resolve(customFilePath)
      : path.join(DEFAULT_DATA_DIR, 'player-stats.json');

    // Confinement check inside configured data root
    const baseDir = path.resolve(BASE_DATA_ROOT);
    if (!targetPath.startsWith(baseDir + path.sep)) {
      this.filePath = null;
      return;
    }
    this.filePath = targetPath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.id === 'string' && typeof item.name === 'string') {
            this.stats.set(item.id, item as PlayerStats);
          }
        }
      }
    } catch {
      // Ignore corrupt file and start fresh cleanly
      this.stats.clear();
    }
  }

  private scheduleSave(): void {
    if (!this.filePath) return;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, 250);
  }

  flushSync(): void {
    if (!this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this.filePath}.tmp`;
      const payload = JSON.stringify(this.getLeaderboard(), null, 2);
      fs.writeFileSync(tmpPath, payload, 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Keep running in-memory if filesystem is read-only
    }
  }

  ensurePlayer(id: string, name: string, livery: CarLiveryId, isBot: boolean, now: number): PlayerStats {
    const existing = this.stats.get(id);
    if (existing) {
      existing.name = name;
      existing.livery = livery;
      existing.lastSeenAt = now;
      return existing;
    }
    const created: PlayerStats = {
      id,
      name,
      livery,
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
      isBot,
    };
    this.stats.set(id, created);
    this.scheduleSave();
    return created;
  }

  get(id: string): PlayerStats | undefined {
    return this.stats.get(id);
  }

  recordRaceFinish(racers: ActiveRacer[], now: number): void {
    for (const racer of racers) {
      const updated = applyRaceResultToStats(this.stats.get(racer.id), racer, now);
      this.stats.set(racer.id, updated);
    }
    this.scheduleSave();
  }

  getLeaderboard(limit = 50): PlayerStats[] {
    return sortLeaderboard(Array.from(this.stats.values())).slice(0, limit);
  }

  clearAll(): void {
    this.stats.clear();
    this.scheduleSave();
  }

  dispose(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.flushSync();
    }
  }
}
