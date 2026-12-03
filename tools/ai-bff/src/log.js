import { randomUUID } from 'node:crypto';

const SERVICE = 'ai-bff';
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, fatal: 50 };
// `=` and `;` are allowed because the ALB sets `Root=1-...;Self=...` in x-amzn-trace-id.
const SAFE_ID = /^[\w.:=;-]{1,128}$/;

function minLevel() {
  return LEVELS[String(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? LEVELS.info;
}

/**
 * Write one JSON line per event (CloudWatch splits multi-line output into several events).
 * The stack travels inside a JSON string, so its newlines are escaped.
 */
export function log(level, msg, fields = {}) {
  if ((LEVELS[level] ?? LEVELS.info) < minLevel()) return;
  const line = `${JSON.stringify({ time: new Date().toISOString(), level, service: SERVICE, msg, ...fields })}\n`;
  (LEVELS[level] >= LEVELS.error ? process.stderr : process.stdout).write(line);
}

/**
 * Only name, message, stack and, for a provider call error, statusCode and url.
 * `responseBody` is deliberately never copied: it can repeat the conversation.
 */
export function serializeError(error) {
  if (!error || typeof error !== 'object') return { message: String(error) };
  const out = { name: error.name, message: error.message, stack: error.stack };
  if (error.statusCode !== undefined) out.statusCode = error.statusCode;
  if (error.url !== undefined) out.url = error.url;
  return out;
}

/** An incoming id is reused only when short and safe, so it cannot inject into the log. */
export function requestId(req) {
  for (const name of ['x-request-id', 'x-amzn-trace-id']) {
    const value = req.headers?.[name];
    if (typeof value === 'string' && SAFE_ID.test(value)) return value;
  }
  return randomUUID();
}
