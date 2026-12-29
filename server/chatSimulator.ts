import { SimulatorStatus } from '../shared/types';
import { RaceManager } from './raceManager';

const SIM_MESSAGES = [
  'GAS GAS!',
  'FULL THROTTLE!',
  'SEND IT!!',
  'DRS OPEN',
  'NO BRAKES',
  'OVERTAKE TIME',
  'PUSH PUSH!',
  'BOX LATER',
  'APEX HIT',
  'BOOST MODE',
  'SLIPSTREAM!',
  'LETS GOOOO',
  'HOLD THE LINE',
  'FLAT OUT!',
  'FLOOR IT',
  'TO THE FINISH',
  'SPEED RUN',
  'RACE DAY',
  'TURBO ON',
  'KEEP CLIMBING',
];

export class ChatSimulator {
  private enabled = false;
  private paceMs = 340;
  private timer: NodeJS.Timeout | null = null;
  private readonly raceManager: RaceManager;

  constructor(raceManager: RaceManager) {
    this.raceManager = raceManager;
  }

  getStatus(): SimulatorStatus {
    return {
      enabled: this.enabled,
      paceMs: this.paceMs,
      activeBotCount: this.raceManager.getRacers().filter((r) => r.isBot).length,
    };
  }

  setState(enabled: boolean, paceMs?: number): SimulatorStatus {
    if (typeof paceMs === 'number' && Number.isFinite(paceMs)) {
      this.paceMs = Math.min(2000, Math.max(120, Math.round(paceMs)));
    }
    this.enabled = enabled;

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.enabled) {
      this.scheduleNext();
    }
    return this.getStatus();
  }

  private scheduleNext(): void {
    if (!this.enabled) return;
    const jitter = 0.65 + Math.random() * 0.7;
    const delay = Math.max(90, Math.round(this.paceMs * jitter));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.step();
      this.scheduleNext();
    }, delay);
  }

  private step(): void {
    if (!this.enabled) return;
    if (this.raceManager.getMode() !== 'mock') return;
    if (this.raceManager.getPhase() !== 'racing') return;

    const now = Date.now();
    const candidates = this.raceManager
      .getRacers()
      .filter((r) => r.isBot && !r.finished && r.cooldownUntil <= now);

    if (candidates.length === 0) return;

    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    const msg = SIM_MESSAGES[Math.floor(Math.random() * SIM_MESSAGES.length)];
    this.raceManager.handleChatMessage(picked.name, msg, picked.livery, true, { source: 'mock' });
  }

  dispose(): void {
    this.enabled = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
