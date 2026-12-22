/**
 * Classify chat failures so they can be logged with an actionable cause and shown to the user
 * with a fixed, safe message.
 *
 * The browser only ever receives `{ code, message }` from here, never `error.message`, a response
 * body, request values or headers: those can echo upstream URLs, credentials or conversation
 * content. Classification is duck-typed on `name` / `statusCode` / `lastError` / `cause` (not `instanceof`)
 * so a minor `@ai-sdk/*` bump does not break it.
 */

import { log } from './log.js';

export const CHAT_ERROR_MESSAGES = {
  mcp_unavailable: 'The Etendo tools are not reachable right now. Please try again in a moment.',
  provider_auth: 'The AI provider rejected the request credentials. Contact your administrator.',
  provider_rate_limited: 'The AI provider is receiving too many requests. Please try again shortly.',
  provider_unavailable: 'The AI provider is not available right now. Please try again.',
  timeout: 'The AI provider took too long to answer. Please try again.',
  malformed_response: 'The AI provider sent a response that could not be read. Please try again.',
  bad_request: 'The request could not be processed.',
  unknown: 'Something went wrong while answering. Please try again.',
};

const MALFORMED_NAMES = new Set(['AI_JSONParseError', 'JSONParseError', 'AI_TypeValidationError', 'TypeValidationError', 'AI_InvalidResponseDataError', 'AI_NoObjectGeneratedError']);
const TIMEOUT_NAMES = new Set(['TimeoutError', 'AbortError']);

/**
 * Walk `error` and its chain (bounded) and return the first match of `pick`. The chain follows
 * `lastError` (the SDK's `AI_RetryError` has no `cause`) and otherwise `cause`.
 */
function inChain(error, pick) {
  let current = error;
  for (let depth = 0; current && typeof current === 'object' && depth < 5; depth++) {
    const found = pick(current);
    if (found !== undefined) return found;
    current = current.lastError ?? current.cause;
  }
  return undefined;
}

function statusOf(error) {
  return inChain(error, e => (Number.isInteger(e.statusCode) ? e.statusCode : undefined));
}

/**
 * @param {unknown} error
 * @param {'mcp-init'|'mcp-tools'|'provider'|'stream'|'request'} stage
 * @returns {{ code: string, status: number, message: string }}
 */
export function classifyChatError(error, stage = 'provider') {
  const make = (code, status = 502) => ({ code, status, message: CHAT_ERROR_MESSAGES[code] });
  if (stage === 'request') return make('bad_request', 400);
  if (inChain(error, e => (TIMEOUT_NAMES.has(e.name) ? true : undefined))) return make('timeout');
  if (stage === 'mcp-init' || stage === 'mcp-tools') return make('mcp_unavailable');
  const status = statusOf(error);
  if (status === 401 || status === 403) return make('provider_auth');
  if (status === 429) return make('provider_rate_limited');
  if (status >= 500) return make('provider_unavailable');
  if (inChain(error, e => (MALFORMED_NAMES.has(e.name) ? true : undefined))) return make('malformed_response');
  return make('unknown');
}

/** `https://host/a/b?token=x` → `host/a/b`. Never keeps the query string or credentials. */
function hostAndPath(url) {
  if (typeof url !== 'string') return undefined;
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

/**
 * The `at ...` frames of a stack, without its `Name: message` header: the message can echo
 * conversation content or credentials, and may span lines that must not be logged either.
 */
function stackFrames(error) {
  if (typeof error?.stack !== 'string') return undefined;
  const { stack, message } = error;
  const at = message ? stack.indexOf(message) : -1;
  const rest = at < 0 ? stack : stack.slice(at + message.length);
  const frames = rest.split('\n').filter(line => FRAME.test(line));
  return frames.length ? frames.join('\n') : undefined;
}

const FRAME = /^ {4}at (?:.*\()?(?:(?:file:\/\/|node:|\/)[^()]*:\d+:\d+|<anonymous>|native|index \d+)\)?$/;

/** `msg` and level of the failure line per stage; any other stage is a failed chat request. */
const LOG_LINES = { stream: ['error', 'model stream error'], request: ['warn', 'bad request'] };

/**
 * Write the single JSON log line of a chat failure. Logs the stage, code, error name, stack frames,
 * upstream status and host+path, request id and session id; never the message, response body,
 * request values or headers.
 */
export function logChatFailure({ stage, code, error, session, requestId }) {
  const [level, msg] = LOG_LINES[stage] ?? ['error', 'chat request failed'];
  log(level, msg, {
    request_id: requestId,
    stage,
    code,
    session,
    error: {
      name: inChain(error, e => (typeof e.name === 'string' ? e.name : undefined)),
      statusCode: statusOf(error),
      url: inChain(error, e => hostAndPath(e.url)),
      stack: inChain(error, stackFrames),
    },
  });
}

/** JSON body shared by the pre-stream response and the stream `error` chunk: `{ error, code }`. */
export function chatErrorBody(failure) {
  return JSON.stringify({ error: failure.message, code: failure.code });
}
