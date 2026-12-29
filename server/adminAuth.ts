import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AdminAuthStatus } from '../shared/types';

interface StoredAdminHash {
  salt: string;
  hash: string;
  claimedAt: number;
}

interface SessionEntry {
  expiresAt: number;
}

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const BASE_DATA_ROOT = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : process.cwd();
const AUTH_DIR = path.join(BASE_DATA_ROOT, 'data');
const AUTH_FILE = path.join(AUTH_DIR, 'admin-auth.json');

function hashPasscode(passcode: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function safeEqualHex(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function safeEqualStrings(aStr: string, bStr: string): boolean {
  const a = Buffer.from(aStr, 'utf8');
  const b = Buffer.from(bStr, 'utf8');
  const max = Math.max(a.length, b.length, 1);
  const padA = Buffer.alloc(max);
  const padB = Buffer.alloc(max);
  a.copy(padA);
  b.copy(padB);
  return a.length === b.length && crypto.timingSafeEqual(padA, padB);
}

export class AdminAuthManager {
  private storedHash: StoredAdminHash | null = null;
  private sessions = new Map<string, SessionEntry>();

  constructor() {
    this.loadStoredHash();
  }

  private getEnvPasscode(): string {
    return (process.env.ADMIN_PASSCODE ?? '').trim();
  }

  private loadStoredHash(): void {
    try {
      if (!fs.existsSync(AUTH_FILE)) return;
      const raw = fs.readFileSync(AUTH_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoredAdminHash>;
      if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
        this.storedHash = {
          salt: parsed.salt,
          hash: parsed.hash,
          claimedAt: typeof parsed.claimedAt === 'number' ? parsed.claimedAt : Date.now(),
        };
      }
    } catch {
      this.storedHash = null;
    }
  }

  private persistHash(entry: StoredAdminHash): void {
    try {
      if (!fs.existsSync(AUTH_DIR)) {
        fs.mkdirSync(AUTH_DIR, { recursive: true });
      }
      const tmp = `${AUTH_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(entry, null, 2), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmp, AUTH_FILE);
    } catch {
      // Keep running in memory if FS is read-only
    }
  }

  getStatus(token?: string | null): AdminAuthStatus {
    const envConfigured = this.getEnvPasscode().length > 0;
    const claimed = envConfigured || this.storedHash !== null;
    return {
      envConfigured,
      claimed,
      unlocked: token ? this.verifyToken(token) : false,
    };
  }

  requiresClaim(): boolean {
    return this.getEnvPasscode().length === 0 && this.storedHash === null;
  }

  claimFirstRun(passcode: string): { ok: boolean; token?: string; error?: string } {
    if (!this.requiresClaim()) {
      return { ok: false, error: 'Admin passcode is already configured.' };
    }
    const clean = passcode.trim();
    if (clean.length < 6) {
      return { ok: false, error: 'Passcode must be at least 6 characters.' };
    }
    const { salt, hash } = hashPasscode(clean);
    const entry: StoredAdminHash = { salt, hash, claimedAt: Date.now() };
    this.storedHash = entry;
    this.persistHash(entry);
    return { ok: true, token: this.mintSession() };
  }

  login(passcode: string): { ok: boolean; token?: string; error?: string } {
    const clean = passcode.trim();
    if (!clean) {
      return { ok: false, error: 'Passcode is required.' };
    }

    const envCode = this.getEnvPasscode();
    if (envCode.length > 0) {
      if (!safeEqualStrings(clean, envCode)) {
        return { ok: false, error: 'Invalid admin passcode.' };
      }
      return { ok: true, token: this.mintSession() };
    }

    if (!this.storedHash) {
      return { ok: false, error: 'Admin passcode has not been set up yet.' };
    }

    const candidate = hashPasscode(clean, this.storedHash.salt);
    if (!safeEqualHex(candidate.hash, this.storedHash.hash)) {
      return { ok: false, error: 'Invalid admin passcode.' };
    }
    return { ok: true, token: this.mintSession() };
  }

  private mintSession(): string {
    const now = Date.now();
    for (const [k, v] of this.sessions.entries()) {
      if (v.expiresAt <= now) this.sessions.delete(k);
    }
    if (this.sessions.size > 500) {
      const oldest = this.sessions.keys().next().value;
      if (oldest) this.sessions.delete(oldest);
    }
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, { expiresAt: now + SESSION_TTL_MS });
    return token;
  }

  verifyToken(token: string | undefined | null): boolean {
    if (!token || typeof token !== 'string') return false;
    const entry = this.sessions.get(token);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      this.sessions.delete(token);
      return false;
    }
    return true;
  }

  revokeToken(token: string | undefined | null): void {
    if (token) this.sessions.delete(token);
  }
}
