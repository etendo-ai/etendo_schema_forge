import { randomUUID } from 'node:crypto';
import type { LoggerService } from '@nestjs/common';

// One JSON object per line on stdout (stderr for error/fatal): CloudWatch splits
// multi-line output into several events and prints ANSI codes literally. A stack
// travels inside a JSON string, so its newlines are escaped.

const SERVICE = 'public-api';
const LEVELS = { debug: 10, verbose: 10, info: 20, warn: 30, error: 40, fatal: 50 } as const;
type Level = keyof typeof LEVELS;
// `=` and `;` are allowed because the ALB sets `Root=1-...;Self=...` in x-amzn-trace-id.
const SAFE_ID = /^[\w.:=;-]{1,128}$/;

function minLevel(): number {
  const configured = String(process.env.LOG_LEVEL ?? 'info').toLowerCase();
  return LEVELS[configured as Level] ?? LEVELS.info;
}

/** Only name, message and stack: nothing else an exception may carry is copied. */
export function serializeError(error: unknown): { name?: string; message: string; stack?: string } {
  if (error instanceof Error) return { name: error.name, message: error.message, stack: error.stack };
  return { message: String(error) };
}

/** An incoming id is reused only when short and safe, so it cannot inject into the log. */
export function requestIdFrom(headers: Record<string, unknown> | undefined): string {
  for (const name of ['x-request-id', 'x-amzn-trace-id']) {
    const value = headers?.[name];
    if (typeof value === 'string' && SAFE_ID.test(value)) return value;
  }
  return randomUUID();
}

export function writeLog(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  if (LEVELS[level] < minLevel()) return;
  const line = `${JSON.stringify({ time: new Date().toISOString(), level, service: SERVICE, msg, ...fields })}\n`;
  (LEVELS[level] >= LEVELS.error ? process.stderr : process.stdout).write(line);
}

/** Splits Nest's trailing optional parameters: the last string is the context. */
function splitContext(optional: unknown[]): { rest: unknown[]; context?: string } {
  const last = optional[optional.length - 1];
  if (typeof last === 'string') return { rest: optional.slice(0, -1), context: last };
  return { rest: optional };
}

export class JsonLogger implements LoggerService {
  private emit(level: Level, message: unknown, optional: unknown[], extra: Record<string, unknown> = {}): void {
    const { context } = splitContext(optional);
    const fields: Record<string, unknown> = { ...(context ? { context } : {}), ...extra };
    if (message instanceof Error) {
      writeLog(level, message.message, { ...fields, error: serializeError(message) });
    } else if (message !== null && typeof message === 'object') {
      const { msg, ...rest } = message as Record<string, unknown>;
      writeLog(level, typeof msg === 'string' ? msg : '', { ...fields, ...rest });
    } else {
      writeLog(level, String(message), fields);
    }
  }

  log(message: unknown, ...optional: unknown[]): void { this.emit('info', message, optional); }
  warn(message: unknown, ...optional: unknown[]): void { this.emit('warn', message, optional); }
  debug(message: unknown, ...optional: unknown[]): void { this.emit('debug', message, optional); }
  verbose(message: unknown, ...optional: unknown[]): void { this.emit('debug', message, optional); }
  fatal(message: unknown, ...optional: unknown[]): void { this.emit('fatal', message, optional); }

  /** Nest's signature: error(message, stack?, context?). */
  error(message: unknown, ...optional: unknown[]): void {
    const [first, second] = optional;
    // With one extra string Nest cannot tell stack from context: a stack has "    at " lines.
    const oneStack = optional.length === 1 && typeof first === 'string' && first.includes('\n    at ');
    const stack = oneStack || (optional.length >= 2 && typeof first === 'string' && first.length > 0) ? (first as string) : undefined;
    const context = oneStack ? undefined : optional.length >= 2 ? second : first;
    this.emit('error', message, typeof context === 'string' ? [context] : [], stack ? { stack } : {});
  }
}
