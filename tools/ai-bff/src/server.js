import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createMCPClient } from '@ai-sdk/mcp';
import { chatErrorBody, classifyChatError, logChatFailure } from './chatErrors.js';
import { convertToModelMessages, createUIMessageStream, pipeUIMessageStreamToResponse, stepCountIs, streamText, tool } from 'ai';
import { z } from 'zod';
import { TURN_ABORTED_MESSAGE, createTurnWatchdog } from './turnWatchdog.js';
import { createTurnRecorder, usageEndpoint } from './usage.js';
import { createUsageLimiter, limitToolCalls, limitsConfigFromEnv, promptSizeViolation, toolCallsAtLeast } from './usageLimits.js';
import { buildSystemPromptParts } from './systemPrompt.js';
import { cachedSystem, cacheTokens, promptCacheOn, withCacheOptions } from './promptCache.js';
import { classifyTurn, planLookups, preLookupEnabled, runPreLookups, sdkGenerate } from './preLookup.js';
import { consultCodeTool } from './consultCode.js';
import { createTurnLog } from './turnLog.js';
import { createCapabilitiesCache, handOffToPerson, supportBaseUrl, supportToolSet } from './supportTool.js';
import {
  CLASSIFY_TIMEOUT_MS, createTurnMemory, guardCaseWrites, personCaseNote, routeHumanTurn, undeliveredText,
} from './humanTurns.js';
import { manualTools } from './manualTools.js';
import { attachRequestLog, log } from './log.js';
import { fetchDiagnostics } from './diagnostics.js';
import { isCodeQuestion, turnNudge } from './codeNudge.js';
import { codeIndexDir } from './codeIndex.js';
import { INTERNAL_RESULT_TOOLS, redactInternalToolChunks, sanitizePiece, sanitizeTextStream } from './answerSanitizer.js';
import { attachmentNotes, isTabularAttachment, tabularAttachmentsToText } from './attachments.js';
import { MAX_TURN_BYTES, createAttachmentStore, turnFiles, withAttachmentNotes } from './supportAttachments.js';
import { attachmentContentParts, createAttachmentTextMemory, earlierFilesParts, withAttachmentContent } from './attachmentContent.js';
import {
  createHistoryStore, elideOldToolResults, fingerprintResponse, fingerprintUiMessages,
  historyConfigFromEnv, resolveHistory,
} from './historyCache.js';

const port = Number(process.env.BFF_PORT || 3400);
const mcpUrl = process.env.ETENDO_MCP_URL || 'http://localhost:8080/etendo/sws/mcp';
const modelId = process.env.OPENCODE_MODEL || 'kimi-k2.6';
const maxBodyBytes = Number(process.env.BFF_MAX_BODY_BYTES || 1_000_000);
// With native support the chat request may carry the user's attached files (base64 data URLs: a third more
// than their size). Only accounts with that flag get this limit; everyone else keeps `maxBodyBytes`.
const maxChatBodyBytes = Number(process.env.BFF_MAX_CHAT_BODY_BYTES || Math.max(maxBodyBytes, Math.ceil(MAX_TURN_BYTES * 4 / 3) + 1_000_000));
const modelTimeoutMs = Number(process.env.OPENCODE_TIMEOUT_MS || 60_000);
const turnTimeoutMs = Number(process.env.AI_BFF_TURN_TIMEOUT_MS || 170_000);

export function hasConfiguredSecret(value) {
  return Boolean(value && !['null', 'undefined'].includes(value.trim().toLowerCase()));
}

/** Session cookie issued by Etendo Go; the `__Host-` prefix is part of the name. */
const SESSION_COOKIE = '__Host-go_session';
/** Header carrying the session-bound CSRF proof on unsafe methods. */
const CSRF_HEADER = 'x-go-csrf';

/**
 * The credential the browser actually sent, in whichever scheme the backend issued.
 *
 * ETP-4576 moved the SPA to a `__Host-` cookie session, and under that scheme the client
 * holds no token at all — `authHeaders()` deliberately sends nothing and lets the cookie
 * travel on its own. Gating on `Authorization: Bearer` therefore rejects every browser
 * conversation with a 401 that reads like an expired login. Both schemes coexist while
 * the migration lands, so this reads whichever one is present rather than picking one.
 *
 * Returns `null` when no credential of either scheme is present — the only case that is
 * genuinely unauthenticated. Everything else is forwarded as-is and judged by Etendo Go:
 * this process proxies a credential, it is not a second authority on it. In particular a
 * missing CSRF proof is NOT rejected here, so the caller gets the backend's own 403
 * instead of a lookalike invented one header earlier.
 *
 * @param {Record<string, string|undefined>} headers incoming request headers (lower-cased by Node)
 * @returns {{authorization?: string, cookie?: string, csrfToken?: string, origin?: string, referer?: string}|null}
 */
export function sessionCredentials(headers = {}) {
  const authorization = headers.authorization;
  if (authorization?.startsWith('Bearer ')) {
    return { authorization };
  }
  const cookie = sessionCookieOnly(headers.cookie);
  if (cookie) {
    return {
      cookie,
      csrfToken: headers[CSRF_HEADER],
      origin: headers.origin,
      referer: headers.referer,
    };
  }
  return null;
}

/**
 * The session cookie alone, or `null` when the jar does not carry one.
 *
 * Deliberately NOT the whole `Cookie` header. `ETENDO_MCP_URL` is configuration, so
 * forwarding the jar verbatim would hand every unrelated cookie the browser happens to
 * hold — another app's session on a shared host, an analytics id — to whatever that
 * variable points at. Only the credential this request needs travels.
 */
function sessionCookieOnly(cookieHeader) {
  if (!cookieHeader) return null;
  const match = cookieHeader
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(`${SESSION_COOKIE}=`));
  return match || null;
}

/**
 * Build the headers that carry the caller's credential through to Etendo Go: the MCP endpoint and
 * the usage endpoint (`/sws/neo/usage`) both receive exactly these, under either scheme.
 *
 * `Origin` (and `Referer` behind it) is the one that is easy to drop and expensive to debug:
 * `GoSessionSecurity.isOriginAllowed()` fails closed on unsafe methods, so a cookie session
 * that arrives without it is rejected with 403 "CSRF validation failed" — a different symptom
 * from the 401 this function exists to fix, which makes it read like an unrelated second bug.
 * Both are forwarded verbatim rather than reconstructed, because the backend compares the
 * origin exactly and derives its own fallback from `Referer`.
 */
export function credentialHeaders({ authorization, cookie, csrfToken, origin, referer } = {}) {
  const headers = {};
  if (authorization) headers.Authorization = authorization;
  if (cookie) headers.Cookie = cookie;
  if (csrfToken) headers['X-Go-CSRF'] = csrfToken;
  if (origin) headers.Origin = origin;
  if (referer) headers.Referer = referer;
  return headers;
}

/**
 * How the copilot names itself to the MCP endpoint (`initialize` → `clientInfo`). Etendo Go keeps
 * it as `ETGO_MCP_USAGE.CLIENT_NAME`, which is what tells copilot calls apart from external agents.
 */
export const MCP_CLIENT_NAME = 'etendo-copilot';
/** This BFF's version, read from package.json (the Docker image copies it next to `src/`). */
export const BFF_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
/**
 * Carries the chat conversation (`ETCOP_CONVERSATION.EXTERNAL_ID`) on every MCP request of a turn,
 * so Etendo Go can store it as `ETGO_MCP_USAGE.CONVERSATION_KEY` and join a turn to its tool calls.
 */
export const CONVERSATION_HEADER = 'X-Etendo-Conversation';

/**
 * @param {object} credentials the caller's credential, from {@link sessionCredentials}
 * @param {{conversationId?: string}} [options] the conversation the browser sent as
 *   `x-opencode-session`; omitted when it sent none (the BFF fallback id names no conversation)
 */
export function mcpClientOptions(credentials, { conversationId } = {}) {
  const headers = credentialHeaders(credentials);
  if (conversationId) headers[CONVERSATION_HEADER] = conversationId;
  return {
    transport: {
      type: 'http',
      url: mcpUrl,
      headers,
    },
    // Etendo Go currently implements the legacy initialize handshake, not
    // the optional stateless server/discover probe from newer MCP clients.
    protocolVersionDiscovery: false,
    clientName: MCP_CLIENT_NAME,
    version: BFF_VERSION,
  };
}

export function opencodeSessionId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
    ? value
    : randomUUID();
}

export function opencodeProviderOptions(sessionId) {
  return {
    name: 'opencode-go',
    baseURL: process.env.OPENCODE_BASE_URL || 'https://opencode.ai/zen/go/v1',
    apiKey: process.env.OPENCODE_API_KEY,
    headers: { 'x-opencode-session': sessionId },
    // Sends `stream_options.include_usage`. Without it LiteLLM (llm.etendo.software) streams
    // no usage at all, so every turn was recorded with 0 tokens and no cost (src/usage.js).
    includeUsage: true,
  };
}

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

/** Model steps of one chat turn; the last one may only write the answer. */
const MAX_TURN_STEPS = 20;

/** How much of an oversized body is read and discarded so the client can still read the 413. */
const OVERSIZED_DRAIN_BYTES = 4_000_000;

function readBody(req, limit = maxBodyBytes) {
  return new Promise((resolve, reject) => {
    let body = '';
    let bodyBytes = 0;
    let settled = false;
    req.on('data', chunk => { if (!settled) body += chunk; });
    req.on('data', chunk => {
      bodyBytes += Buffer.byteLength(chunk);
      // An oversized body is only drained up to a small allowance past the limit, then the connection is cut.
      if (bodyBytes > limit + OVERSIZED_DRAIN_BYTES) return req.destroy();
      if (settled) return;
      if (bodyBytes > limit) {
        settled = true;
        reject(Object.assign(new Error('Request body is too large'), { statusCode: 413, code: 'ai_request_too_large' }));
        req.resume(); // discard the rest, so the client can finish sending and read the 413 (no Connection: close, which would reset it)
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', error => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

/**
 * Browser-side tools: the app executes these in the page, not the BFF.
 *
 * The schema field is `inputSchema`. In ai@5+ `tool()` renamed it from
 * `parameters` and does NOT warn on the old name: the tool is still
 * advertised to the model, just with no schema, so the model calls it with no
 * arguments at all. That is what made every navigation fail with "Unknown
 * window reference undefined" — the browser resolved `args.path === undefined`
 * and the model, seeing the required path rejected, reported it "could not
 * provide a path". server.test.js fails the build if a schema goes missing
 * again.
 */
export function browserTools() {
  return {
    navigate_to: tool({
      description: [
        'Navigate the Etendo application to an allowed internal route.',
        'Use this tool whenever the user asks to open or go to a window.',
        'Accepts either an internal path starting with "/" (e.g. /sales-order, /sales-order/new)',
        'or the window name as the user says it, in any UI language (e.g. "Sales Order", "Pedido de Venta").',
        'The browser resolves names against this user\'s own menu, so a window this role cannot access',
        'is reported as unreachable and lists the windows that are.',
        'When a name cannot be resolved the error names every reachable window slug: retry with one of them',
        'instead of telling the user to open the menu manually.',
      ].join(' '),
      inputSchema: z.object({ path: z.string().min(1) }),
    }),
    open_form: tool({
      description: [
        'Open an Etendo form or window in the current application.',
        'This is a browser-side UI tool. Use it for requests to work inside a specific window.',
        'The path is required and follows the same rules as navigate_to: an internal path or a window name.',
        'Use /<window>/new only when the user explicitly asks to create a new record.',
        'Use a recordId only when the user provided or the API returned that record ID.',
      ].join(' '),
      inputSchema: z.object({ path: z.string().min(1), recordId: z.string().optional() }),
    }),
    get_current_context: tool({
      description: 'Read the current application route and window context from the browser.',
      inputSchema: z.object({}),
    }),
    open_copilot: tool({
      description: 'Open the application Copilot panel.',
      inputSchema: z.object({}),
    }),
    inspect_page_dom: tool({
      description: [
        'Inspect the current Etendo page from the browser.',
        'Returns a compact accessibility-oriented list of visible interactive elements with temporary elementId values.',
        'It also lists form fields, read-only ones included, each with kind "field" and a label, plus a stable fieldKey when that key is unique on the page; prefer that fieldKey for highlight_element.',
        'A field listed without a fieldKey repeats on the page (for example one per line of a grid): address it by its elementId.',
        'Call this before interacting with a page element. Sensitive field values are not included.',
      ].join(' '),
      inputSchema: z.object({}),
    }),
    highlight_element: tool({
      description: [
        'Point at ONE element on the current Etendo page and explain it to the user, tutorial style.',
        'This tool only draws a highlight and shows your note next to the element: it never clicks, focuses, types or changes any value.',
        'Prefer fieldKey (a stable form field key reported by inspect_page_dom) over elementId, because a fieldKey survives a re-render. Only send a fieldKey that inspect_page_dom reported; when a field has none, use its elementId.',
        'Use elementId from inspect_page_dom for anything that is not a form field, such as a button or a tab.',
        'Highlight one element per call; to walk the user through several elements, call this tool again — each call replaces the previous highlight.',
        'Put the explanation in note, written for the user in the language of the conversation. Password fields cannot be highlighted.',
      ].join(' '),
      inputSchema: z.object({
        fieldKey: z.string().min(1).optional(),
        elementId: z.string().min(1).optional(),
        note: z.string().optional(),
        durationMs: z.number().int().positive().optional(),
      }),
    }),
    interact_with_page: tool({
      description: [
        'Interact with a visible element on the current Etendo page using an elementId from inspect_page_dom.',
        'Supported actions are click, fill, type, and press. Do not invent elementIds and do not use CSS selectors or JavaScript.',
        'Use fill/type only for non-sensitive visible form fields and ask the user before consequential submissions.',
      ].join(' '),
      inputSchema: z.object({
        elementId: z.string().min(1),
        action: z.enum(['click', 'fill', 'type', 'press']),
        value: z.string().optional(),
      }),
    }),
  };
}

/**
 * Trace what the model asked for and what came back.
 *
 * MCP tools (etendo_list, etendo_get, ...) run HERE, inside the BFF — the browser
 * never sees them, so a failed data lookup leaves no trace in the React
 * console. Only the browser tools (navigate_to, open_form, ...) surface there.
 * Reading both halves is what tells a "the model never called the tool" bug
 * apart from a "the tool answered with an error" one.
 *
 * On by default because this process is a local development BFF; set
 * AI_BFF_TRACE=off to silence it.
 */
function trace(stage, payload) {
  if (process.env.AI_BFF_TRACE === 'off') return;
  log('info', 'trace', { stage, payload: JSON.stringify(payload).slice(0, Number(process.env.AI_BFF_TRACE_MAX || 1500)) });
}

/**
 * What the core says this account has on (`supportCapabilities`, or null when not asked) as the
 * modes of this turn. Native support (the Copilot answers from the manual, `copilot-native-support`)
 * needs unified support too: either failure or flag off reads as before.
 */
export function supportMode(capabilities) {
  const unified = capabilities?.unified === true;
  const native = unified && capabilities?.native === true;
  // Flag `support-roadmap-tool` (check_roadmap and tickets for ideas and reports): only on top of native, and
  // present as true only when on, so every other mode reads exactly as before.
  return {
    unified,
    native,
    ...(native && capabilities?.roadmapTool === true ? { roadmapTool: true } : {}),
    // Epic ETP-3504 (12-14): answer-quality prompt, turn log line, stronger model and code search. Same rule as
    // the roadmap tool: only on top of native, and present as true only when on.
    ...(native && capabilities?.answerQuality === true ? { answerQuality: true } : {}),
    ...(native && capabilities?.turnLogging === true ? { turnLogging: true } : {}),
    ...(native && capabilities?.strongModel === true ? { strongModel: true } : {}),
    ...(native && capabilities?.codeSearch === true ? { codeSearch: true } : {}),
    // Epic ETP-3504 (12-15): the user's own product features (my_features, enabledForUser on the roadmap items).
    ...(native && capabilities?.userFeatures === true ? { userFeatures: true } : {}),
    // ETP-6883: following up on the user's own tickets (my_tickets, add_to_ticket); only with the roadmap tool.
    ...(native && capabilities?.roadmapTool === true && capabilities?.ticketFollowup === true ? { ticketFollowup: true } : {}),
    // `support-human-turns`: with a person on the case, each message is for them or for the AI (humanTurns.js).
    ...(native && capabilities?.humanTurns === true ? { humanTurns: true } : {}),
  };
}

/**
  * Flag `support-code-strong-model`: the code is an escalation step (consult_code, sub-call on the strong model). Like `support-prompt-cache`, the core does
 * not serve it yet (a new capability needs a core change): the core value if it ever does, else AI_BFF_CODE_STRONG_MODEL=on.
 */
export function codeStrongModelOn(capabilities, env = process.env) {
  return capabilities?.codeStrongModel === true || ['on', 'true', '1', 'yes'].includes(String(env.AI_BFF_CODE_STRONG_MODEL || '').trim().toLowerCase());
}

/**
 * The model of a turn. Flag `support-strong-model` on (and `SUPPORT_STRONG_MODEL` set, the intended value being
 * `anthropic/claude-sonnet-5-5`): that one; otherwise `OPENCODE_MODEL`. The flag on without the variable is
 * logged as a warning and the default model is used (nothing breaks for want of configuration).
 */
export function agentModelId({ strongModel = false, env = process.env, fallback = modelId } = {}) {
  if (!strongModel) return fallback;
  const strong = (env.SUPPORT_STRONG_MODEL || '').trim();
  if (strong) return strong;
  log('warn', 'support-strong-model is on but SUPPORT_STRONG_MODEL is not set: using the default model');
  return fallback;
}

/**
 * Who a request belongs to, from the credential the browser sent (the BFF holds no user id of its own: the
 * core resolves the user from that same credential). A hash, so the secret itself is never kept as a key.
 * Everything this process keeps per chat (history cache, attached files) is keyed by this AND the chat id,
 * so another user who knows or guesses a chat id can neither read nor overwrite it. A renewed credential
 * is a new owner: the cache is just rebuilt (history) or the files are lost to the escalation (fail-soft).
 */
export function ownerKey(credentials) {
  const material = credentials?.authorization || credentials?.cookie || '';
  return material ? createHash('sha256').update(material).digest('hex').slice(0, 32) : '';
}

/** Key of one chat of one user in the per-process stores; `undefined` without a chat id or a credential. */
export function chatStoreKey(credentials, chatId) {
  const owner = ownerKey(credentials);
  return owner && chatId ? `${owner}:${chatId}` : undefined;
}

/** What the core says this account has on, cached per user for a minute (fail closed on error). */
const capabilitiesCache = createCapabilitiesCache();
function accountCapabilities(credentials) {
  const baseUrl = supportBaseUrl(mcpUrl);
  return capabilitiesCache.get(`${baseUrl}|${ownerKey(credentials)}`, { credentialHeaders: credentialHeaders(credentials), baseUrl });
}

/** Usage limits (ETP-6785, pentest M7): per account and tenant, stricter for trials. */
const usageLimiter = createUsageLimiter({ config: limitsConfigFromEnv(process.env) });

/** The quota headers already set on the response, so an error answer carries them too. */
function usageHeaders(res) {
  return Object.fromEntries(Object.entries(res.getHeaders()).filter(([name]) => /^(x-ratelimit-|x-ai-token-quota-)/.test(name)));
}

/**
 * Who the limits count: the core's account and tenant ids when it sent them, else this session. A failed or
 * old capabilities answer (no explicit `trial: false`) gets the trial profile: fail closed.
 */
export function limitSubject(capabilities, credentials) {
  const owner = ownerKey(credentials);
  return {
    profile: capabilities?.trial === false ? 'standard' : 'trial',
    accountKey: capabilities?.account || `s:${owner}`,
    tenantKey: capabilities?.tenant || `s:${owner}`,
  };
}

function shortHash(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

/** One JSON line per refusal: what was hit, never an id in clear or any content. */
function logLimit(req, kind, subject, scope) {
  log('warn', 'ai limit', { request_id: req.requestId, kind, scope, profile: subject.profile, account_hash: shortHash(subject.accountKey) });
}

/** Answer a refusal with its headers and close the connection. */
function refuseChat(req, res, refusal, subject) {
  logLimit(req, refusal.code, subject, refusal.scope);
  json(res, refusal.status, { error: refusal.message || 'AI usage limit reached', code: refusal.code }, { ...refusal.headers, Connection: 'close' });
  req.resume();
}

/**
 * Admission, size check and model configuration of one chat request. Answers the refusal itself (429, 413 for a
 * too long prompt, 503 without the model key) and returns false; otherwise the slot is released when the response ends and the quota headers are set.
 */
function admitChat(req, res, body, subject) {
  const admission = usageLimiter.admit(subject);
  if (!admission.ok) {
    refuseChat(req, res, admission, subject);
    return false;
  }
  // The slot is freed on the first of finish / close (a finished stream, an error or an abort), once.
  res.once('finish', admission.release);
  res.once('close', admission.release);
  for (const [name, value] of Object.entries(admission.headers)) res.setHeader(name, value);
  const violation = promptSizeViolation(body.messages, usageLimiter.limitsFor(subject.profile));
  if (violation) {
    logLimit(req, violation.code, subject, 'prompt');
    json(res, 413, { error: violation.message, code: violation.code }, admission.headers);
    return false;
  }
  if (hasConfiguredSecret(process.env.OPENCODE_API_KEY)) return true;
  json(res, 503, { error: 'OPENCODE_API_KEY is not configured' });
  return false;
}

const historyConfig = historyConfigFromEnv();
export const historyStore = createHistoryStore(historyConfig);

/** The chat's attached files until they are escalated (native support, plan 11-30 F4); see supportAttachments.js. */
export const attachmentStore = createAttachmentStore();

/** The extracted text of the files of earlier turns, per chat (native support): see attachmentContent.js. */
export const attachmentTextMemory = createAttachmentTextMemory();
const humanTurnMemory = createTurnMemory();

/**
 * Attachments become text first (so the model never gets a file part), on both
 * the cached and uncached history paths. History is matched on the notes form
 * of the messages, which is what the client sends on later turns.
 *
 * Native support (plan 11-30) adds two things on top, both off otherwise: every file part that is not a
 * table in the LAST message (and every file part of earlier messages) becomes a short name-and-type note
 * instead of the "not supported" line, and `contentParts` (the content of this turn's images, PDFs and
 * text files, see attachmentContent.js) is appended to the last message in what the model receives only.
 *
 * @param {Array} clientMessages UI messages as the client sent them.
 * @param {{entry?: object, tools: object, native?: boolean, contentParts?: Array, earlierContentParts?: Array}} context
 *   Cached history entry (if any), the tool set, native support on/off, the content parts of this turn's files and
 *   the remembered text of the files of earlier turns. Those are added only when the cached history does not
 *   stand in for the earlier turns (a cache hit already carries them inside its messages).
 * @returns {Promise<{plan: object, keyMessages: Array, modelMessages: Array}>} The history plan,
 *   the notes-form messages used as history key, and the messages for the model.
 */
export async function buildModelMessages(clientMessages, { entry, tools, native = false, contentParts = [], earlierContentParts = [] }) {
  const lastIndex = clientMessages.length - 1;
  const source = native
    ? withAttachmentNotes(clientMessages, (part, index) => index === lastIndex && isTabularAttachment(part))
    : clientMessages;
  const converted = await tabularAttachmentsToText(source);
  const keyMessages = attachmentNotes(clientMessages);
  const plan = entry ? resolveHistory(entry, keyMessages) : { hit: false, reason: 'miss' };
  if (plan.hit) {
    const trailing = converted.slice(keyMessages.length - plan.trailing.length);
    return {
      plan,
      keyMessages,
      modelMessages: elideOldToolResults(
        [...entry.messages, ...await convertToModelMessages(withAttachmentContent(trailing, contentParts), { tools })],
        historyConfig.toolResultBudget,
      ),
    };
  }
  const withEarlier = [...earlierFilesParts(earlierContentParts), ...contentParts];
  return { plan, keyMessages, modelMessages: await convertToModelMessages(withAttachmentContent(converted, withEarlier), { tools }) };
}

export async function handleChat(req, res) {
  const credentials = sessionCredentials(req.headers);
  if (!credentials) {
    return json(res, 401, { error: 'A user session is required' });
  }

  // The core says who this is and whether the tenant is a trial (cached, fail closed): the limits depend on it.
  const accountCaps = await accountCapabilities(credentials);
  const subject = limitSubject(accountCaps, credentials);

  // Only an account with native support may send a body over the usual limit (it carries attached files):
  // the core is asked (cached) before reading more than `maxBodyBytes`, so the others never get past it.
  const declaredBytes = Number(req.headers['content-length']);
  const mayBeLarge = declaredBytes > maxBodyBytes && supportMode(accountCaps).native;
  const body = await readBody(req, mayBeLarge ? maxChatBodyBytes : maxBodyBytes);
  if (!admitChat(req, res, body, subject)) return;

  let mcpClient;
  const opencodeSession = opencodeSessionId(req.headers['x-opencode-session']);
  // The browser's own session id, when it sent a usable one: it is the conversation's external id.
  const conversationId = req.headers['x-opencode-session'] === opencodeSession ? opencodeSession : undefined;
  // Without a client-provided session id there is nothing stable to key on.
  const cacheKey = conversationId;
  // What this process keeps for the chat is bound to the user too (see ownerKey); `cacheKey` stays the bare
  // chat id, which is also the support case's id in the core (the core checks that case belongs to the user).
  const storeKey = chatStoreKey(credentials, cacheKey);
  // Unified help and support (Epic ETP-3504) and native support (plan 11-30): only where the core
  // says the account has the backend flags. Both off: everything below behaves exactly as before.
  const capabilities = accountCaps;
  const {
    unified: unifiedSupport, native: nativeSupport, roadmapTool = false,
    answerQuality = false, turnLogging = false, strongModel = false, codeSearch = false, userFeatures = false,
    ticketFollowup = false, humanTurns = false,
  } = supportMode(capabilities);
  trace('mode', { unified: unifiedSupport, native: nativeSupport });
  if (roadmapTool) trace('roadmap-tool', { on: true });
  const userText = lastUserText(body.messages);
  // Server-side lookups (preLookup.js): the roadmap for a capability question, the account's features on every turn with `support-user-features`. The cheap model call that writes its topic
  // starts now, so it runs while the MCP client connects.
  const wants = nativeSupport && preLookupEnabled()
    ? classifyTurn({ text: userText, roadmapTool, userFeatures })
    : { roadmap: false, features: false };
  const startPlan = () => (wants.roadmap
    ? planLookups({
      uiMessages: body.messages,
      text: userText,
      generate: args => sdkGenerate({ model: createOpenAICompatible(opencodeProviderOptions(opencodeSession)).chatModel(agentModelId({})) })(args),
    })
    : null);
  // With `support-human-turns` it waits for the routing below, which may leave messages out of the chat.
  const routesTurns = humanTurns && Boolean(cacheKey);
  let planPending = routesTurns ? null : startPlan();
  // Flag `support-prompt-cache`: the stable prefix of the request (tools and system prompt) is cached by the provider.
  const promptCache = nativeSupport && promptCacheOn(capabilities);
  // Flag `support-code-strong-model` (with support-code-search): the code is an escalation step. The turn runs on the base model
  // and the model gets ONE code tool, consult_code, whose bounded sub-call runs on SUPPORT_STRONG_MODEL (consultCode.js).
  const consultMode = nativeSupport && codeSearch && codeStrongModelOn(capabilities);
  // The model of this turn: the one the usage record and the turn log carry too (`support-strong-model` puts every turn on the strong one).
  const turnModelId = agentModelId({ strongModel });
  if (consultMode || promptCache) trace('turn-config', { model: turnModelId, consultMode, promptCache });
  const usage = createTurnRecorder({
    url: usageEndpoint(mcpUrl),
    headers: credentialHeaders(credentials),
    sessionKey: opencodeSession,
    target: 'agent-chat',
    modelId: turnModelId,
    onRecorded: ({ inputTokens, outputTokens }) => usageLimiter.charge({ ...subject, tokens: inputTokens + outputTokens }),
  });
  const turnLog = turnLogging
    ? createTurnLog({ chatId: cacheKey, model: turnModelId, requestId: req.requestId, promptCache })
    : null;

  // Native support (F4): the files the user attached on this turn. The model never receives their bytes
  // (each file part becomes a text note); they go to the support person, with the escalation or, while a
  // person handles the case, with the message. Without native support they are not forwarded anywhere.
  const attached = nativeSupport ? turnFiles(body.messages) : { files: [], skipped: [] };
  if (attached.files.length || attached.skipped.length) {
    trace('attachments', { files: attached.files.length, skipped: attached.skipped.map(s => s.reason) });
  }

  // Flag `support-human-turns`: with a person on the case, the message is classified first; only what is for
  // them goes to the case. `personCase` is set when the AI answers although a person follows the chat.
  let personCase = null;
  const sentChat = body.messages;
  if (routesTurns) {
    const route = await routeHumanTurn({
      credentialHeaders: credentialHeaders(credentials),
      sessionKey: cacheKey,
      storeKey,
      baseUrl: supportBaseUrl(mcpUrl),
      uiMessages: body.messages,
      files: attached.files,
      generate: args => sdkGenerate({
        model: createOpenAICompatible(opencodeProviderOptions(opencodeSession)).chatModel(agentModelId({})),
        timeoutMs: CLASSIFY_TIMEOUT_MS,
      })(args),
      memory: humanTurnMemory,
    });
    if (route.checkFailed) log('warn', 'hand-off check failed', { request_id: req.requestId });
    // Never the message: only who it was for, how that was decided and whether it got there.
    if (route.source) {
      log('info', 'human turn', {
        request_id: req.requestId,
        decision: route.action === 'assistant' ? 'assistant' : 'person',
        source: route.source,
        outcome: route.action,
      });
    }
    if (route.action === 'delivered') return pipeUIMessageStreamToResponse({ response: res, stream: sentToTeamStream() });
    if (route.action === 'undelivered') {
      return pipeUIMessageStreamToResponse({ response: res, stream: textStream(undeliveredText(body.locale)) });
    }
    if (route.action === 'assistant') personCase = route;
    // Messages already delivered to the person are not pending: nothing below reads them.
    if (route.messages) body.messages = route.messages;
    planPending = startPlan();
  } else if (unifiedSupport && cacheKey) {
    // A person from support handles this chat's case: the message is theirs, not the model's.
    try {
      const handoff = await handOffToPerson({
        credentialHeaders: credentialHeaders(credentials),
        sessionKey: cacheKey,
        baseUrl: supportBaseUrl(mcpUrl),
        text: lastUserText(body.messages),
        files: attached.files,
      });
      if (handoff) {
        trace('handoff', { session: cacheKey, person: handoff.personName || '(support)' });
        return pipeUIMessageStreamToResponse({ response: res, stream: silentStream() });
      }
    } catch (error) {
      // Support unreachable: let the Copilot answer (it can still call consult_support).
      log('warn', 'hand-off check failed', { request_id: req.requestId, error: { message: error instanceof Error ? error.message : String(error) } });
    }
  }

  // Not handed to a person: keep the files until this chat is escalated (escalate_to_person sends them).
  if (storeKey && attached.files.length) attachmentStore.add(storeKey, attached.files);

  // Native support: what the core knows for this turn (known errors, server log, roadmap and open issues)
  // is asked for right now, so it runs while the MCP client connects. Never rejects, never needed (fail-soft).
  const diagnosticsPending = nativeSupport
    ? fetchDiagnostics({
      credentialHeaders: credentialHeaders(credentials),
      baseUrl: supportBaseUrl(mcpUrl),
      question: lastUserText(body.messages),
      appContext: body.supportContext,
      skipRoadmap: roadmapTool,
    })
    : null;

  try {
    const provider = createOpenAICompatible(opencodeProviderOptions(opencodeSession));
    const mcp = await connectMcpTools(credentials, conversationId);
    mcpClient = mcp.mcpClient;
    const { mcpTools } = mcp;
    // consult_code's sub-call: the strong model, or the base one (logged) when SUPPORT_STRONG_MODEL is not set.
    const strongSubModel = (process.env.SUPPORT_STRONG_MODEL || '').trim();
    const subModelId = strongSubModel || agentModelId({});
    if (consultMode && !strongSubModel) log('warn', 'support-code-strong-model is on but SUPPORT_STRONG_MODEL is not set: consult_code runs on the default model');
    // With a person on the case, nothing is written to it unless this message asks for it.
    const guardedForPersonCase = set => (personCase ? guardCaseWrites(set, sentChat) : set);
    const allTools = {
      ...mcpTools,
      ...browserTools(),
      // Native support: the Copilot answers doubts itself from the manual.
      ...(nativeSupport ? manualTools() : {}),
      // Unified: support goes to ValerIA (consult_support, 11-26). Native: the Copilot escalates itself
      // (escalate_to_person) and ValerIA is not called. The app context comes from the front with the
      // turn; the chat's own id is also its support case's id.
      ...guardedForPersonCase(supportToolSet({
        unified: unifiedSupport,
        native: nativeSupport,
        roadmapTool,
        codeSearch,
        userFeatures,
        ticketFollowup,
        consultCode: consultMode ? codeTools => consultCodeTool({
          codeTools,
          model: provider.chatModel(subModelId),
          modelId: subModelId,
          strongConfigured: Boolean(strongSubModel),
          promptCache,
          onUsage: info => {
            usage.subCall(info);
            turnLog?.subCall(info);
            trace('consult-code', { model: info.model, steps: info.steps.length });
          },
        }) : undefined,
        credentialHeaders: credentialHeaders(credentials),
        sessionKey: cacheKey,
        appContext: body.supportContext,
        userText: lastUserText(body.messages),
        // The chat as sent: a suggestion ticket needs the user's own request in it (suggestionIntent.js).
        uiMessages: body.messages,
        // What the user's own words leave unclear about that, the base model reads.
        suggestionCheck: sdkGenerate({ model: provider.chatModel(agentModelId({})) }),
        locale: typeof body.locale === 'string' ? body.locale : undefined,
        baseUrl: supportBaseUrl(mcpUrl),
        attachments: () => (storeKey ? attachmentStore.list(storeKey) : []),
        onEscalated: () => { if (storeKey) attachmentStore.clear(storeKey); },
      })),
    };
    // Flag `support-turn-logging`: every tool is timed for the one log line of the turn (turnLog.js).
    const loggedTools = turnLog ? turnLog.wrapTools(allTools) : allTools;
    // Usage limits: a cap on the server-executed tool calls of one request (a stored text can ask for dozens).
    const maxToolCalls = usageLimiter.limitsFor(subject.profile).maxToolCalls;
    const { tools } = limitToolCalls(loggedTools, maxToolCalls);
    const toolCapReached = toolCallsAtLeast(maxToolCalls);
    const nudges = (roadmapTool || codeSearch) && nativeSupport;
    trace('tools', { available: Object.keys(tools) });
    // Native support: the content of this turn's images, PDFs and text files (see attachmentContent.js) goes to
    // the last message only in what the model receives, so the next turn's request still matches the history
    // key (notes form). The tables (csv, tsv, txt, xlsx) are read by attachments.js for every account instead.
    const contentParts = attached.files.length
      ? await attachmentContentParts(attached.files.filter(f => !isTabularAttachment({ filename: f.name, mediaType: f.mimeType })))
      : [];
    if (contentParts.length) trace('attachment-content', { parts: contentParts.map(p => (p.type === 'file' ? p.mediaType : 'text')) });
    // What this chat's earlier files said, for the turns the history cache cannot cover (read BEFORE this turn's own
    // files are remembered, so they are not shown twice).
    // A regenerated or retried turn finds its own files already remembered from the first attempt: not "earlier".
    const earlierContentParts = nativeSupport && storeKey
      ? attachmentTextMemory.list(storeKey).filter(part => !contentParts.some(current => current.text === part.text))
      : [];
    const { modelMessages, keyMessages, plan } = await buildModelMessages(body.messages || [], {
      entry: storeKey ? historyStore.get(storeKey) : undefined,
      tools,
      native: nativeSupport,
      contentParts,
      earlierContentParts,
    });
    if (storeKey) {
      trace('history', { session: cacheKey, cache: plan.hit ? 'hit' : plan.reason === 'miss' ? 'miss' : 'ignored', reason: plan.reason });
    }
    const diagnostics = diagnosticsPending ? await diagnosticsPending : null;
    if (diagnosticsPending) {
      trace('diagnostics', diagnostics
        ? { roadmap: diagnostics.roadmap.length, issues: diagnostics.issues.length, knownErrors: diagnostics.knownErrors.length, serverLog: Boolean(diagnostics.serverLog) }
        : null);
    }
    // The turn watchdog (idle timer + longer turn cap) exists for the support flows, whose turns chain many
    // steps. Without unified/native support the old single 60 s timeout stays, with nothing wrapped.
    const watchdog = unifiedSupport || nativeSupport
      ? createTurnWatchdog({
        idleMs: modelTimeoutMs,
        turnMs: turnTimeoutMs,
        onAbort: () => { mcpClient?.close().catch(() => {}); },
      })
      : null;
    // Server-side lookups: check_roadmap / search_code / read_code run now and their results join the conversation as
    // tool results before the model's first step (preLookup.js). Fail-soft: what did not run keeps its nudge below.
    const pre = planPending || wants.features
      ? await runPreLookups({ plan: planPending ? await planPending : null, wants, tools, onLookup: event => trace('pre-lookup', event) })
      : { messages: [], ran: new Set(), calls: [] };
    if (planPending || wants.features) trace('pre-lookups', { wants, ran: pre.calls });
    turnLog?.preLookups(pre.calls);
    const stepClock = { last: Date.now() };
    const systemParts = buildSystemPromptParts({
        roadmapTool,
        answerQuality,
        codeSearch,
        userFeatures,
        ticketFollowup,
        // Flag `support-code-index`: a built local index (AI_BFF_CODE_INDEX_DIR) swaps the code-search rules for the index ones.
        codeIndex: codeSearch && Boolean(codeIndexDir()),
        consultCode: consultMode,
        codeHint: consultMode && isCodeQuestion(userText),
        unifiedSupport,
        nativeSupport,
        locale: typeof body.locale === 'string' ? body.locale : undefined,
        // Native only: the Copilot answers, so it must see what the app knows of this turn.
        appContext: body.supportContext,
        diagnostics,
      });
    // Per turn, after the stable prefix: the prompt cache is unaffected.
    if (personCase) systemParts.dynamic += personCaseNote(personCase.subject);
    const result = streamText({
      model: provider.chatModel(turnModelId),
      // Server-side only. A client-supplied system field is never read: the client must not be able to override it.
      // With the cache flag the stable part is a cache breakpoint and the per-turn part follows it (promptCache.js).
      system: promptCache ? cachedSystem(systemParts) : systemParts.stable + systemParts.dynamic,
      // What the server looked up is only for this turn: it goes to the model after the conversation and is not kept in the history.
      messages: pre.messages.length ? [...modelMessages, ...pre.messages] : modelMessages,
      tools: watchdog ? watchdog.wrapTools(tools) : tools,
      ...(promptCache ? withCacheOptions(chatProviderOptions()) : chatProviderOptions()),
      // 8 was too few for a create-with-address task: contract exploration
      // alone can eat ~6 steps, leaving no room for the 3 creations such a task
      // needs (the business partner, the `C_Location` via
      // `bp-location/bpLocation`, then the `contacts/locationAddress` link).
      // Exploration is that expensive because tool output is never capped
      // before it goes back to the model — the `.slice()` calls below only
      // trim the trace log, so `etendo_discover` (~77 KB) and every `etendo_schema`
      // dump accumulate whole in the conversation.
      //
      // Raising this does NOT fix the hang that prompted the investigation:
      // that was a [400] from the model provider, and both runs died right
      // after `etendo_selectors` — at step 6 with the limit at 8, at ~8 with it at
      // 20. A larger budget only moves the failure later. Excess context is the
      // likeliest cause given the uncapped payloads above, but the provider
      // never said so, so treat it as unproven.
      // The tool cap stops the turn one step after it is reached: that step writes the answer (see prepareStep).
      stopWhen: [stepCountIs(MAX_TURN_STEPS), ({ steps }) => toolCapReached({ steps: steps.slice(0, -1) })],
      // Out of tool calls or on the last step: no more tools, so the turn ends with text and not with an empty answer.
      // Flag support-roadmap-tool: a capability question answered from the manual alone gets one forced
      // check_roadmap step before the answer (roadmapNudge.js). Absent without the flag: the call is unchanged.
      // Flag support-code-search: a behaviour question gets one forced search_code step (codeNudge.js); the two nudges never
      // force two steps in a row.
      prepareStep: ({ steps, stepNumber }) => {
        if (stepNumber >= MAX_TURN_STEPS - 1 || toolCapReached({ steps })) return { toolChoice: 'none' };
        return nudges ? turnNudge({ steps, userText: lastUserText(keyMessages), tools, skip: pre.ran }) : undefined;
      },
      abortSignal: watchdog ? watchdog.signal : AbortSignal.timeout(modelTimeoutMs),
      onStepFinish: step => {
        usage.track(step);
        turnLog?.step(step);
        watchdog?.touch();
        const { text, toolCalls, toolResults, finishReason } = step;
        trace('step-timing', stepTiming(step, stepClock));
        trace('step', {
          finishReason,
          text: text?.slice(0, 400),
          toolCalls: (toolCalls || []).map(call => ({
            toolName: call.toolName,
            toolCallId: call.toolCallId,
            input: call.input ?? call.args,
          })),
          toolResults: (toolResults || []).map(result => ({
            toolName: result.toolName,
            toolCallId: result.toolCallId,
            output: result.output ?? result.result,
          })),
        });
      },
      onError: ({ error }) => {
        // The only stream-failure log line: never the message or the response body
        // (they can echo conversation content or credentials).
        logChatFailure({ stage: 'stream', code: classifyChatError(error, 'stream').code, error, session: opencodeSession, requestId: req.requestId });
        res.streamError = true;
        usage.fail();
        turnLog?.finish({ finishReason: 'error' });
      },
      onAbort: event => { usage.abort(event); turnLog?.finish({ finishReason: 'aborted' }); },
      // Recording is fire-and-forget: usage.finish() never awaits the POST.
      onFinish: async event => {
        watchdog?.clear();
        usage.finish(event);
        turnLog?.finish({ finishReason: event?.finishReason });
        rememberTurn(storeKey, keyMessages, modelMessages, event, nativeSupport ? { query: lastUserText(keyMessages) } : undefined);
        // This turn's files are remembered only once the turn went well (a failed or aborted one is retried with them).
        if (nativeSupport && storeKey && event?.finishReason !== 'error') attachmentTextMemory.remember(storeKey, contentParts);
        await mcpClient?.close();
      },
    });
    // The SDK default would send the generic "An error occurred."; map to a fixed, safe text instead.
    const uiOptions = { onError: streamError => chatErrorBody(classifyChatError(streamError, 'stream')) };
    // With a person on the case, the answer says when it was given, to order it among their replies later.
    if (personCase && !personCase.continuation) {
      uiOptions.messageMetadata = ({ part }) => (part.type === 'start' ? { at: Date.now() } : undefined);
    }
    // A model timeout is an `abort` chunk (a quiet stop in the browser): make it an error chunk on both paths.
    // The watchdog's own abort reason is a plain Error, so it never matches and keeps its own message.
    const events = result.toUIMessageStream(uiOptions).pipeThrough(timeoutAsError(opencodeSession, req.requestId));
    const uiStream = watchdog ? withAbortMessage(events, watchdog) : events;
    // Native support only: the answer is cleaned (links, credentials, "no date" talk) before the user sees it.
    // Flags `support-roadmap-tool` / `support-code-search` / `support-user-features`: what those tools return is for the model only (code
    // excerpts, roadmap descriptions): their input and output chunks reach the browser (and so the chat history it
    // sends back) as a neutral {status, matches}.
    const internalToolOn = { check_roadmap: roadmapTool, search_code: codeSearch, read_code: codeSearch, consult_code: consultMode, my_features: userFeatures };
    const internalTools = INTERNAL_RESULT_TOOLS.filter(name => internalToolOn[name]);
    const cleanedStream = nativeSupport && internalTools.length ? redactInternalToolChunks(uiStream, { tools: internalTools }) : uiStream;
    await pipeUIMessageStreamToResponse({
      response: res,
      stream: nativeSupport ? sanitizeTextStream(cleanedStream, { query: lastUserText(keyMessages) }) : uiStream,
    });
  } catch (error) {
    if (mcpClient) await mcpClient.close().catch(() => {});
    const stage = error?.chatStage ?? 'provider';
    const failure = classifyChatError(error, stage);
    logChatFailure({ stage, code: failure.code, error, session: opencodeSession, requestId: req.requestId });
    json(res, failure.status, { error: failure.message, code: failure.code });
  }
}

/** Connect the MCP client and list its tools; a failure carries the step that failed as `chatStage`. */
async function connectMcpTools(credentials, conversationId) {
  let mcpClient;
  let step = 'mcp-init';
  try {
    mcpClient = await createMCPClient(mcpClientOptions(credentials, { conversationId }));
    step = 'mcp-tools';
    return { mcpClient, mcpTools: await mcpClient.tools() };
  } catch (error) {
    await mcpClient?.close().catch(() => {});
    if (error && typeof error === 'object') error.chatStage = step;
    throw error;
  }
}

/**
 * A model timeout ends the UI stream with an `abort` chunk, which the browser treats as a quiet
 * stop (and never reaches `streamText.onError`). Turn it into an `error` chunk so the chat shows
 * the failure with Retry, and log it here: this is the single log line of a timed-out turn.
 */
export function timeoutAsError(session, requestId) {
  return new TransformStream({
    transform(chunk, controller) {
      const timedOut = chunk?.type === 'abort' && /^TimeoutError/.test(String(chunk.reason ?? ''));
      if (!timedOut) return controller.enqueue(chunk);
      const timeout = { name: 'TimeoutError' };
      logChatFailure({ stage: 'stream', code: 'timeout', error: timeout, session, requestId });
      controller.enqueue({ type: 'error', errorText: chatErrorBody(classifyChatError(timeout, 'stream')) });
    },
  });
}

/**
 * Relay the model stream; if the watchdog aborted the turn, the SDK just ends the stream
 * silently, so append a visible assistant message instead.
 */
export function withAbortMessage(source, watchdog) {
  return createUIMessageStream({
    execute: async ({ writer }) => {
      const reader = source.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          writer.write(value);
        }
      } catch (error) {
        if (!watchdog.reason) throw error;
      } finally {
        watchdog.clear();
      }
      if (watchdog.reason) {
        const id = randomUUID();
        writer.write({ type: 'text-start', id });
        writer.write({ type: 'text-delta', id, delta: TURN_ABORTED_MESSAGE });
        writer.write({ type: 'text-end', id });
      }
    },
  });
}

/** Text of the last user message of the UI conversation. */
export function lastUserText(uiMessages = []) {
  const last = [...uiMessages].reverse().find(m => m?.role === 'user');
  return (last?.parts || []).filter(p => p?.type === 'text').map(p => p.text).join('\n').trim();
}

/** Silent too, plus a transient mark (never part of a message) that the front shows under the user's message. */
export function sentToTeamStream() {
  return createUIMessageStream({
    execute: ({ writer }) => { writer.write({ type: 'data-sent-to-team', data: {}, transient: true }); },
  });
}

/** One fixed assistant message, without any model. */
function textStream(text) {
  return createUIMessageStream({
    execute: ({ writer }) => {
      const id = randomUUID();
      writer.write({ type: 'text-start', id });
      writer.write({ type: 'text-delta', id, delta: text });
      writer.write({ type: 'text-end', id });
    },
  });
}

/** A valid UI message stream with no parts: the front's request completes and nothing is drawn. */
export function silentStream() {
  return createUIMessageStream({ execute: () => {} });
}

/**
 * Store the completed turn's full history. Aborted and failed turns never reach here with a usable result.
 * With `clean` (native support) the answer the user sees is the sanitized one, and that is what the client sends
 * back next turn: both the sanitized and the raw text are accepted as the assistant part of the fingerprint.
 */
export function rememberTurn(key, uiMessages, modelMessages, event, clean) {
  if (!key) return;
  const responseMessages = event?.response?.messages;
  const raw = fingerprintResponse(responseMessages);
  const shown = clean ? fingerprintResponse(responseMessages, text => sanitizePiece(text, clean.query)) : raw;
  const assistant = raw && shown && shown !== raw ? [shown, raw] : raw;
  if (event?.finishReason === 'error' || !assistant) {
    historyStore.delete(key);
    return;
  }
  historyStore.set(key, {
    fingerprints: [...fingerprintUiMessages(uiMessages), assistant],
    messages: elideOldToolResults([...modelMessages, ...responseMessages], historyConfig.toolResultBudget),
  });
}

/**
 * Optional provider options for chat turns, from the environment, so reasoning can be tried in production
 * without a deploy. Unset (the default): nothing is sent and the model keeps its own default.
 * AI_BFF_REASONING_EFFORT: none | minimal | low | medium | high.
 */
export function chatProviderOptions(env = process.env) {
  const effort = (env.AI_BFF_REASONING_EFFORT || '').trim().toLowerCase();
  return ['none', 'minimal', 'low', 'medium', 'high'].includes(effort)
    ? { providerOptions: { openaiCompatible: { reasoningEffort: effort } } }
    : {};
}

/** Per-step timing and size, to tell a slow last step (big input, reasoning tokens, long output) from a slow tool. */
export function stepTiming(step, clock = { last: Date.now() }, now = Date.now) {
  const t = now();
  const ms = t - clock.last;
  clock.last = t;
  const u = step?.usage || {};
  return {
    msSincePreviousStep: ms,
    finishReason: step?.finishReason,
    inputTokens: u.inputTokens,
    outputTokens: u.outputTokens,
    reasoningTokens: u.outputTokenDetails?.reasoningTokens,
    cachedInputTokens: u.inputTokenDetails?.cacheReadTokens,
    ...(cacheTokens(u).write === undefined ? {} : { cacheWriteInputTokens: cacheTokens(u).write }),
    toolResultChars: (step?.toolResults || []).reduce((n, r) => n + JSON.stringify(r?.output ?? r?.result ?? null).length, 0),
    textChars: step?.text?.length ?? 0,
  };
}

const ROUTES = { 'POST /api/ai/chat': '/api/ai/chat' };

export function createServer() {
  return http.createServer(async (req, res) => {
  const isHealth = req.method === 'GET' && req.url === '/health';
  const id = attachRequestLog(req, res, ROUTES, isHealth);
  if (isHealth) return json(res, 200, { ok: true });
  if (req.method === 'POST' && req.url === '/api/ai/chat') {
    try { return await handleChat(req, res); } catch (error) {
      const tooLarge = error?.statusCode === 413;
      const failure = tooLarge ? { code: error.code, status: 413, message: error.message } : classifyChatError(error, 'request');
      logChatFailure({ stage: 'request', code: failure.code, error, requestId: req.requestId });
      return json(res, failure.status, { error: failure.message, code: failure.code }, tooLarge ? usageHeaders(res) : undefined);
    }
  }
  json(res, 404, { error: 'Not found' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer().listen(port, () => log('info', 'listening', { port }));
}
