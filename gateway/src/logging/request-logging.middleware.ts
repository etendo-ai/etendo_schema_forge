import type { NextFunction, Request, Response } from 'express';
import { requestIdFrom, writeLog } from './json-logger.ts';

type LoggedRequest = Request & { requestId?: string };

/**
 * One JSON line per request, written when the response ends. It is Express
 * middleware, not a Nest interceptor, because guards (401, 429) run before
 * interceptors and an interceptor would never see their answers.
 *
 * Only the method, the route PATTERN, the status, the duration and the request id
 * are read: never the URL (ids, filters), headers, cookies or bodies.
 */
export function requestLoggingMiddleware(req: LoggedRequest, res: Response, next: NextFunction): void {
  const id = requestIdFrom(req.headers);
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  if (req.path === '/healthz') return next();

  const start = process.hrtime.bigint();
  let logged = false;
  const emit = (aborted: boolean) => {
    if (logged) return;
    logged = true;
    const status = res.statusCode;
    const route = req.route?.path ? `${req.baseUrl ?? ''}${String(req.route.path)}` : 'unmatched';
    writeLog(status >= 500 ? 'error' : 'info', 'request', {
      method: req.method,
      route,
      status,
      duration_ms: Math.round(Number(process.hrtime.bigint() - start) / 1e6),
      request_id: id,
      ...(aborted ? { aborted: true } : {}),
    });
  };
  res.on('finish', () => emit(false));
  res.on('close', () => emit(!res.writableFinished));
  next();
}
