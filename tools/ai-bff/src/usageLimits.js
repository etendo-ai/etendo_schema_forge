/**
 * Usage limits of the AI chat (pentest finding M7): concurrency, request rate and token budget per
 * account and per tenant, a prompt size limit and a cap on tool calls per request. Trial tenants get
 * stricter values. Everything here is pure: no I/O, the clock is injected.
 *
 * The counters live in this process, like historyCache.js. With several BFF replicas the effective
 * limits are up to N times the configured ones and reset on deploy.
 * follow-up: Share AI chat usage limits across BFF replicas
 */

export const RATE_WINDOW_MS = 10 * 60_000;
export const TOKEN_WINDOW_MS = 24 * 60 * 60_000;
export const BUSY_RETRY_SECONDS = 5;

const STANDARD_DEFAULTS = {
  accountConcurrency: 2,
  tenantConcurrency: 6,
  accountRequests: 120,
  tenantRequests: 400,
  accountTokens: 5_000_000,
  tenantTokens: 15_000_000,
  maxPromptChars: 20_000,
  maxConversationChars: 300_000,
  maxToolCalls: 25,
};

const TRIAL_DEFAULTS = {
  accountConcurrency: 1,
  tenantConcurrency: 2,
  accountRequests: 40,
  tenantRequests: 80,
  accountTokens: 1_000_000,
  tenantTokens: 2_000_000,
  maxPromptChars: 8_000,
  maxConversationChars: 150_000,
  maxToolCalls: 15,
};

/** Env var suffix of each value; standard reads `AI_BFF_<SUFFIX>`, trial reads `AI_BFF_TRIAL_<SUFFIX>`. */
const ENV_SUFFIX = {
  accountConcurrency: 'MAX_CONCURRENT_ACCOUNT',
  tenantConcurrency: 'MAX_CONCURRENT_TENANT',
  accountRequests: 'MAX_REQUESTS_ACCOUNT',
  tenantRequests: 'MAX_REQUESTS_TENANT',
  accountTokens: 'MAX_TOKENS_ACCOUNT',
  tenantTokens: 'MAX_TOKENS_TENANT',
  maxPromptChars: 'MAX_PROMPT_CHARS',
  maxConversationChars: 'MAX_CONVERSATION_CHARS',
  maxToolCalls: 'MAX_TOOL_CALLS',
};

function positiveInt(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function readProfile(env, prefix, defaults) {
  return Object.fromEntries(Object.entries(ENV_SUFFIX).map(([key, suffix]) => [key, positiveInt(env[`${prefix}${suffix}`], defaults[key])]));
}

/** `{ standard, trial, maxKeys }`; an invalid value falls back to the default, and trial is never looser than standard. */
export function limitsConfigFromEnv(env = process.env) {
  const standard = readProfile(env, 'AI_BFF_', STANDARD_DEFAULTS);
  const trial = readProfile(env, 'AI_BFF_TRIAL_', TRIAL_DEFAULTS);
  for (const key of Object.keys(trial)) trial[key] = Math.min(trial[key], standard[key]);
  return { standard, trial, maxKeys: positiveInt(env.AI_BFF_LIMITS_MAX_KEYS, 10_000) };
}

function newEntry() {
  return { inflight: 0, helpInflight: 0, requests: [], charges: [] };
}

function secondsUntil(ms) {
  return Math.max(1, Math.ceil(ms / 1000));
}

/** In-memory limiter. `admit` counts nothing when it refuses; `release` is idempotent. */
export function createUsageLimiter({ config = limitsConfigFromEnv({}), now = Date.now } = {}) {
  const entries = new Map(); // scope key -> entry, in least-recently-used order

  const touch = key => {
    let entry = entries.get(key);
    if (entry) entries.delete(key); else entry = newEntry();
    entries.set(key, entry);
    return entry;
  };

  const evict = () => {
    if (entries.size <= config.maxKeys) return;
    for (const [key, entry] of entries) {
      if (entries.size <= config.maxKeys) return;
      if (entry.inflight === 0 && entry.helpInflight === 0) entries.delete(key);
    }
  };

  const prune = (entry, t) => {
    while (entry.requests.length && entry.requests[0] <= t - RATE_WINDOW_MS) entry.requests.shift();
    while (entry.charges.length && entry.charges[0][0] <= t - TOKEN_WINDOW_MS) entry.charges.shift();
  };

  const spent = entry => entry.charges.reduce((sum, [, tokens]) => sum + tokens, 0);

  const refusal = (code, retryAfterSec, scope, headers) => ({
    ok: false, status: 429, code, scope, retryAfterSec, headers: { ...headers, 'Retry-After': String(retryAfterSec) },
  });

  const quotaHeaders = (limits, account, t) => {
    const reset = account.requests.length ? secondsUntil(account.requests[0] + RATE_WINDOW_MS - t) : secondsUntil(RATE_WINDOW_MS);
    return {
      'X-RateLimit-Limit': String(limits.accountRequests),
      'X-RateLimit-Remaining': String(Math.max(0, limits.accountRequests - account.requests.length)),
      'X-RateLimit-Reset': String(reset),
      'X-AI-Token-Quota-Limit': String(limits.accountTokens),
      'X-AI-Token-Quota-Remaining': String(Math.max(0, limits.accountTokens - spent(account))),
    };
  };

  /** First limit hit of one scope, in the order rate, tokens, concurrency; `null` when it has room. */
  const scopeRefusal = (scopeName, entry, limits, t, busy) => {
    const requests = limits[`${scopeName}Requests`];
    if (entry.requests.length >= requests) {
      return { code: 'ai_rate_limited', retry: secondsUntil(entry.requests[0] + RATE_WINDOW_MS - t), scope: scopeName };
    }
    const tokens = limits[`${scopeName}Tokens`];
    if (spent(entry) >= tokens) {
      return { code: 'ai_quota_exhausted', retry: secondsUntil(entry.charges[0][0] + TOKEN_WINDOW_MS - t), scope: scopeName };
    }
    if (busy) return { code: 'ai_busy', retry: BUSY_RETRY_SECONDS, scope: scopeName };
    return null;
  };

  return {
    /**
     * @param {{accountKey: string, tenantKey: string, profile: 'trial'|'standard', mode?: 'chat'|'page-help'}} request
     * @returns refusal `{ok:false,status,code,scope,retryAfterSec,headers}` or `{ok:true,headers,release}`
     */
    admit({ accountKey, tenantKey, profile, mode = 'chat' }) {
      const limits = config[profile === 'standard' ? 'standard' : 'trial'];
      const t = now();
      const account = touch(`a:${accountKey}`);
      const tenant = touch(`t:${tenantKey}`);
      evict();
      prune(account, t);
      prune(tenant, t);
      const help = mode === 'page-help';
      // Page help has its own slot (1 per account) so it never makes the open chat answer 429.
      const accountBusy = help ? account.helpInflight >= 1 : account.inflight >= limits.accountConcurrency;
      const tenantBusy = !help && tenant.inflight >= limits.tenantConcurrency;
      const hit = scopeRefusal('account', account, limits, t, accountBusy) || scopeRefusal('tenant', tenant, limits, t, tenantBusy);
      if (hit) return refusal(hit.code, hit.retry, hit.scope, quotaHeaders(limits, account, t));
      account.requests.push(t);
      tenant.requests.push(t);
      if (help) account.helpInflight += 1; else { account.inflight += 1; tenant.inflight += 1; }
      let released = false;
      return {
        ok: true,
        headers: quotaHeaders(limits, account, t),
        release() {
          if (released) return;
          released = true;
          if (help) account.helpInflight = Math.max(0, account.helpInflight - 1);
          else {
            account.inflight = Math.max(0, account.inflight - 1);
            tenant.inflight = Math.max(0, tenant.inflight - 1);
          }
        },
      };
    },
    /** Charge the tokens a finished turn spent to the account and the tenant budgets. */
    charge({ accountKey, tenantKey, tokens }) {
      const amount = Number(tokens);
      if (!Number.isFinite(amount) || amount <= 0) return;
      const t = now();
      touch(`a:${accountKey}`).charges.push([t, amount]);
      touch(`t:${tenantKey}`).charges.push([t, amount]);
      evict();
    },
    /** The account's quota headers right now (for a refusal that happens before `admit`, e.g. size). */
    headersFor({ accountKey, profile }) {
      const limits = config[profile === 'standard' ? 'standard' : 'trial'];
      const t = now();
      const account = touch(`a:${accountKey}`);
      prune(account, t);
      return quotaHeaders(limits, account, t);
    },
    limitsFor(profile) { return config[profile === 'standard' ? 'standard' : 'trial']; },
    get size() { return entries.size; },
  };
}

function textOf(message) {
  return (message?.parts || []).reduce((sum, part) => (part?.type === 'text' && typeof part.text === 'string' ? sum + part.text.length : sum), 0);
}

/** `null` when the conversation fits, else `{ code, message }`. Only text parts count; files and tool parts do not. */
export function promptSizeViolation(messages, limits) {
  const list = Array.isArray(messages) ? messages : [];
  let total = 0;
  let last = 0;
  for (const message of list) {
    const size = textOf(message);
    total += size;
    if (message?.role === 'user') last = size;
  }
  if (last > limits.maxPromptChars || total > limits.maxConversationChars) {
    return { code: 'ai_prompt_too_large', message: 'The message is too long' };
  }
  return null;
}

export const TOOL_LIMIT_MESSAGE = 'Tool call limit for this request reached; answer with what you have.';

/** Wrap every server-executed tool so that calls past `max` are not run. Tools without `execute` stay as they are. */
export function limitToolCalls(tools, max) {
  let calls = 0;
  const wrapped = Object.fromEntries(Object.entries(tools).map(([name, t]) => [
    name,
    typeof t?.execute === 'function'
      ? { ...t, execute: (...args) => { calls += 1; return calls > max ? { error: TOOL_LIMIT_MESSAGE } : t.execute(...args); } }
      : t,
  ]));
  return { tools: wrapped, reached: () => calls >= max };
}

/** `stopWhen` condition: the steps so far already made `max` tool calls. */
export function toolCallsAtLeast(max) {
  return ({ steps }) => (steps || []).reduce((sum, step) => sum + (step?.toolCalls?.length || 0), 0) >= max;
}
