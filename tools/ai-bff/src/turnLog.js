import { log } from './log.js';
import { cacheTokens } from './promptCache.js';
import { summarizeSubCalls } from './usage.js';

/**
 * Flag `support-turn-logging` (Epic ETP-3504, 12-14): ONE structured JSON log line per chat turn, to see in
 * CloudWatch what a turn did and where its time went: chat id, the model actually used, the duration, how it
 * finished and every tool call (name, duration in ms, ok or error and, for the lookup tools, the status found
 * and how many matches).
 *
 * What is never logged: the user's message or the answer, a tool's arguments or result, emails, tokens and
 * every other piece of user data. Only names, numbers and fixed status words get in: the tool names come from
 * the tool set and the lookup status from a closed list.
 */

/** Tools whose answer has a status and a list; their status and match count are logged (counts only, never content). */
const LOOKUPS = {
  check_roadmap: output => ({ status: output.status, matches: (Array.isArray(output.items) ? output.items.length : 0) + (Array.isArray(output.issues) ? output.issues.length : 0) }),
  my_features: output => ({ status: output.status, matches: Array.isArray(output.features) ? output.features.length : 0 }),
  search_code: output => ({ status: output.status, matches: Array.isArray(output.results) ? output.results.length : 0 }),
  consult_code: output => ({ status: output.status, matches: output.confidence === 'confirmed' ? 1 : 0 }),
  read_code: output => ({ status: output.status, matches: output.status === 'found' ? 1 : 0 }),
};
const LOOKUP_STATUSES = new Set(['found', 'issues_only', 'not_found', 'unavailable']);

/** How a tool's answer reads: `ok` and, for the lookup tools, `status` and `matches`. Never anything else of the answer. */
export function summarizeToolOutput(name, output) {
  const lookup = LOOKUPS[name];
  if (lookup && output && typeof output === 'object') {
    const { status, matches } = lookup(output);
    const known = LOOKUP_STATUSES.has(status) ? status : 'unavailable';
    return { ok: known !== 'unavailable', status: known, matches };
  }
  const failed = output && typeof output === 'object' && !Array.isArray(output)
    && (output.ok === false || output.isError === true || typeof output.error === 'string');
  return failed ? { ok: false, ...errorReason(output) } : { ok: true };
}

/**
 * Why a tool failed, in words that are safe to log: the error code and the HTTP status when the answer carries them
 * (the core's MCP errors have an `error_code`, a handler may have a status), never a message, an argument or data.
 * Codes are cut to a closed shape (letters, digits, `_ . : -`), so a free-text message cannot get in.
 */
export function errorReason(output) {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return {};
  const parsed = [output, output.structuredContent, output.error, ...(Array.isArray(output.content) ? output.content.map(parseText) : [])]
    .filter(v => v && typeof v === 'object' && !Array.isArray(v));
  const code = value => (typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,48}$/.test(value) ? value : undefined);
  const status = value => (Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined);
  const reason = {};
  for (const part of parsed) {
    reason.error_code ??= code(part.error_code) ?? code(part.errorCode) ?? code(part.code) ?? code(typeof part.error === 'string' ? part.error : undefined);
    reason.http_status ??= status(part.http_status) ?? status(part.statusCode) ?? status(part.status);
  }
  return Object.fromEntries(Object.entries(reason).filter(([, v]) => v !== undefined));
}

/** The same for a tool that threw: the error's class name and code (an MCP error has a JSON-RPC code), never its message. */
export function thrownReason(error) {
  const shape = /^[A-Za-z0-9_.:-]{1,48}$/;
  const code = typeof error?.code === 'number' && Number.isFinite(error.code) ? String(error.code) : error?.code;
  const reason = {
    error_code: typeof code === 'string' && shape.test(code) ? code : undefined,
    error_name: typeof error?.name === 'string' && shape.test(error.name) ? error.name : undefined,
  };
  return Object.fromEntries(Object.entries(reason).filter(([, v]) => v !== undefined));
}

function parseText(part) {
  if (part?.type !== 'text' || typeof part.text !== 'string' || part.text.length > 20_000) return undefined;
  try { return JSON.parse(part.text); } catch { return undefined; }
}

/**
 * @param {{chatId?: string, model: string, requestId?: string, now?: () => number, write?: Function}} options
 *   `model` is the model id really used for the turn (the strong one when that flag is on).
 */
export function createTurnLog({ chatId, model, requestId, promptCache = false, now = Date.now, write = log } = {}) {
  const startedAt = now();
  const calls = new Map(); // toolCallId (or a counter) -> record, in call order
  let counter = 0;
  let steps = 0;
  let emitted = false;
  let preLookups = [];
  const subCalls = [];
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  return {
    /** Times every tool that runs here (MCP, support, manual); a throw reads as an error and is re-thrown. */
    wrapTools(tools) {
      return Object.fromEntries(Object.entries(tools).map(([name, t]) => [
        name,
        typeof t?.execute === 'function'
          ? {
            ...t,
            execute: async (input, options) => {
              const id = options?.toolCallId || `#${counter++}`;
              const start = now();
              try {
                const output = await t.execute(input, options);
                calls.set(id, { name, durationMs: now() - start, ...summarizeToolOutput(name, output) });
                return output;
              } catch (error) {
                calls.set(id, { name, durationMs: now() - start, ok: false, ...thrownReason(error) });
                throw error;
              }
            },
          }
          : t,
      ]));
    },
    /** One finished model step: the calls the browser runs (no execute here) are listed too, without a duration. */
    /** A consult_code sub-call (consultCode.js): its model, steps and tokens, which are also part of the turn's totals. */
    subCall(call) { subCalls.push(call); },
    /** The lookups the server ran before the first step (names and statuses only). */
    preLookups(list) { preLookups = (list || []).map(c => ({ name: c.name, status: LOOKUP_STATUSES.has(c.status) ? c.status : 'unavailable' })); },
    step(step) {
      steps += 1;
      tokens.input += step?.usage?.inputTokens || 0;
      tokens.output += step?.usage?.outputTokens || 0;
      const cache = cacheTokens(step?.usage);
      tokens.cacheRead += cache.read || 0;
      tokens.cacheWrite += cache.write || 0;
      for (const call of step?.toolCalls || []) {
        const id = call?.toolCallId;
        if (id && !calls.has(id) && typeof call.toolName === 'string') {
          calls.set(id, { name: call.toolName, durationMs: null, ok: null, side: 'browser' });
        }
      }
    },
    /** Writes the line, once, however the turn ended (`finishReason`: the SDK's, or "error" / "aborted"). */
    finish({ finishReason } = {}) {
      if (emitted) return;
      emitted = true;
      const sub = summarizeSubCalls(subCalls);
      write('info', 'turn', {
        chat_id: chatId,
        model,
        duration_ms: now() - startedAt,
        finish_reason: finishReason ?? 'unknown',
        steps,
        input_tokens: tokens.input + sub.inputTokens,
        output_tokens: tokens.output + sub.outputTokens,
        ...(promptCache ? { prompt_cache: true, cached_input_tokens: tokens.cacheRead + sub.cached, cache_write_tokens: tokens.cacheWrite + sub.cacheWrite } : {}),
        ...(sub.runs ? { consult_code: { runs: sub.runs, model: sub.models.join(','), steps: sub.steps, input_tokens: sub.inputTokens, output_tokens: sub.outputTokens, cached_input_tokens: sub.cached, ...(sub.cost === undefined ? {} : { cost_usd: sub.cost }) } } : {}),
        ...(preLookups.length ? { pre_lookups: preLookups } : {}),
        tool_calls: [...calls.values()],
        ...(requestId ? { request_id: requestId } : {}),
      });
    },
  };
}
