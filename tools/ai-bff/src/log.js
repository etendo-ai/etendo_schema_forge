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
 * The SDK retries a failed provider call and throws an AI_RetryError whose own
 * fields carry no status: statusCode and url are then read from its lastError.
 */
export function serializeError(error) {
  if (!error || typeof error !== 'object') return { message: String(error) };
  const out = { name: error.name, message: error.message, stack: error.stack };
  const cause = error.lastError && typeof error.lastError === 'object' ? error.lastError : {};
  const statusCode = error.statusCode ?? cause.statusCode;
  const url = error.url ?? cause.url;
  if (statusCode !== undefined) out.statusCode = statusCode;
  if (url !== undefined) out.url = url;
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

/**
 * Gives the request its id (also returned as X-Request-Id) and, unless `silent`,
 * writes one `request` line when the response finishes or the connection closes.
 * `routes` maps "METHOD /path" to the route label; anything else is `unmatched`.
 * The route label uses the exact URL, as the dispatcher does; the URL itself is never logged.
 */
export function attachRequestLog(req, res, routes, silent = false) {
  const start = process.hrtime.bigint();
  const id = requestId(req);
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  if (silent) return id;
  let logged = false;
  const emit = aborted => {
    if (logged) return;
    logged = true;
    const status = res.statusCode;
    log(status >= 500 ? 'error' : 'info', 'request', {
      method: req.method,
      route: routes[`${req.method} ${req.url}`] ?? 'unmatched',
      status,
      duration_ms: Math.round(Number(process.hrtime.bigint() - start) / 1e6),
      request_id: id,
      ...(aborted ? { aborted: true } : {}),
      ...(res.streamError ? { stream_error: true } : {}),
    });
  };
  res.on('finish', () => emit(false));
  res.on('close', () => emit(!res.writableFinished));
  return id;
}
