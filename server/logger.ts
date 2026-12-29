import fs from 'fs';
import path from 'path';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

const BASE_DATA_ROOT = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : process.cwd();
const LOG_DIR = path.join(BASE_DATA_ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'server.log');
const MAX_LOG_BYTES = 5 * 1024 * 1024; // 5 MB simple rotation

function ensureLogDir(): void {
  try {
    if (!fs.existsSync(LOG_DIR)) {
      fs.mkdirSync(LOG_DIR, { recursive: true });
    }
    if (fs.existsSync(LOG_FILE)) {
      const stat = fs.statSync(LOG_FILE);
      if (stat.size > MAX_LOG_BYTES) {
        const backup = `${LOG_FILE}.1`;
        if (fs.existsSync(backup)) fs.unlinkSync(backup);
        fs.renameSync(LOG_FILE, backup);
      }
    }
  } catch {
    // Continue logging to stdout only if filesystem is read-only
  }
}

export function logEvent(level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>): void {
  const ts = new Date().toISOString();
  const suffix = meta ? ` ${JSON.stringify(meta)}` : '';
  const line = `[${ts}] [${level}] [${scope}] ${message}${suffix}`;
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }

  try {
    ensureLogDir();
    fs.appendFileSync(LOG_FILE, `${line}\n`, 'utf-8');
  } catch {
    // Non-fatal
  }
}

export const logger = {
  info: (scope: string, msg: string, meta?: Record<string, unknown>) => logEvent('INFO', scope, msg, meta),
  warn: (scope: string, msg: string, meta?: Record<string, unknown>) => logEvent('WARN', scope, msg, meta),
  error: (scope: string, msg: string, meta?: Record<string, unknown>) => logEvent('ERROR', scope, msg, meta),
};
