import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from 'ai';
import { useLocation, useNavigate } from 'react-router-dom';
import { useFeatureFlag, SAFE_SW_UPDATE } from '@/lib/flags';
import { beginWork, endWork } from '@/lib/workInProgress.js';
import { buildWriteHeaders } from '@/auth/api.js';
import { getStoredLocale, useMenuLabel, useUI } from '@/i18n';
import { useCurrentWindowContext } from '@/components/CurrentWindowContext';
import { buildSupportContext } from '@/lib/supportContext.js';
import { createAgentConversation, appendAgentMessages, getAgentConversationMessages, rateAgentMessage } from './agentChatApi.js';
import { ATTACHED_NOTE, TEXT_PARTS_SEPARATOR, attachedNote, conversationTitle, hasPendingTool, storedMessageId, storedRatings, toUiMessages, unsavedMessages } from './agentHistory.js';
import { COPILOT_EVENTS, COPILOT_TARGETS, trackCopilotEvent } from './copilotTelemetry.js';
import { useAgentConversations } from './useAgentConversations.js';
import {
  COPILOT_DRAFT_KEY,
  COPILOT_PENDING_KEY,
  promoteRestoredCopilotInput,
  readRestoredCopilotInput,
  writeStoredText,
} from './copilotDraftStorage.js';
import { readAttachment, selectAttachable, toFilePart, withoutEarlierFileData } from './chatAttachments.js';
import { AmbiguousWindowError, UnknownWindowError, assertInternalPath, buildWindowRouteIndex, knownWindowSlugs, normalizeWindowKey } from './windowRoutes.js';
import { FIELD_TESTID_PREFIX, accessibleElementName, fieldAccessibleName, isOrContainsPassword, isVisibleElement } from './domVisibility.js';
import { useHighlight } from './highlight/HighlightContext.jsx';
import { resolveHighlightTarget } from './highlight/highlightTarget.js';

// Re-exported so existing importers of the guard keep their current path.
export { assertInternalPath } from './windowRoutes.js';

/**
 * Resolve whatever the model sent — an explicit path or a window name in any
 * supported language — into a route the router accepts.
 *
 * @param {string} reference
 * @param {import('./windowRoutes.js').WindowRouteIndex} index — from buildWindowRouteIndex()
 */
export function resolveWindowPath(reference, index) {
  // Anything shaped like a path or a URL is a path claim, and a path claim is
  // judged by the security guard — never demoted to a name lookup. Without the
  // URL half, "https://evil.example" fell through to the index, missed, and
  // came back as a mere "unknown window", losing the security signal.
  if (typeof reference === 'string' && (reference.startsWith('/') || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(reference))) {
    return assertInternalPath(reference);
  }
  const key = normalizeWindowKey(reference);
  const slug = index?.get(key);
  if (slug) return `/${slug}`;
  // A label shared by several windows ("Order", "Factura") must never be
  // guessed — routing to the wrong document is worse than asking.
  const candidates = index?.candidatesFor?.(key) ?? [];
  if (candidates.length) throw new AmbiguousWindowError(reference, candidates);
  throw new UnknownWindowError(reference, index);
}

/**
 * Append a record id to a resolved window path as the PATH SEGMENT the router
 * actually reads.
 *
 * The app routes a single record at `:windowName/:recordId` (runtime-routes.jsx)
 * — `/contacts/BC8D…`, never `/contacts?recordId=BC8D…`. `open_form` used to set
 * a `recordId` SEARCH PARAM, which no route or page reads: the navigation
 * succeeded, the list view rendered, and the tool answered `{ ok: true }` with a
 * URL that looked right. The model had no way to tell it had not opened the
 * record, so it reported success too.
 *
 * A trailing `/new` is dropped rather than kept: `/contacts/new/BC8D…` matches
 * no route, and between "create a blank record" and "open this specific one"
 * the explicit id is the more specific request. (`new` is itself just a
 * `:recordId` value — see the note in BlockingBpBanner.jsx.)
 *
 * The id is encoded as one segment, so a value containing `/`, `?`, `#` or a
 * backslash cannot add segments or escape the window — which is why this needs
 * no second pass through assertInternalPath.
 */
export function withRecordSegment(path, recordId) {
  if (recordId === undefined || recordId === null || recordId === '') return path;
  // The trailing slashes come off in a loop, not with `/\/+$/`: an anchored `+` retries from
  // every start position, which is super-linear on a long run of slashes (javascript:S5852).
  let trimmed = String(path);
  while (trimmed.endsWith('/')) trimmed = trimmed.slice(0, -1);
  const base = trimmed.replace(/\/new$/, '');
  return `${base}/${encodeURIComponent(String(recordId))}`;
}

const DOM_INTERACTIVE_SELECTOR = [
  'a[href]', 'button', 'input:not([type="hidden"]):not([type="password"])',
  'textarea', 'select', '[contenteditable="true"]',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]',
  '[role="checkbox"]', '[role="combobox"]',
].join(',');

let fallbackSessionSequence = 0;

function createOpencodeSessionId() {
  const webCrypto = globalThis.crypto;
  if (webCrypto?.randomUUID) return webCrypto.randomUUID();
  if (webCrypto?.getRandomValues) {
    const randomValue = webCrypto.getRandomValues(new Uint32Array(1))[0].toString(36);
    return `etendo-${Date.now()}-${randomValue}`;
  }
  // This ID correlates a browser conversation; it is not a secret.
  fallbackSessionSequence += 1;
  return `etendo-${Date.now()}-${fallbackSessionSequence}`;
}

/**
 * Every form field carries `data-testid="field-<contract key>"`. Indexing them
 * alongside the interactive elements is what lets `highlight_element` point at
 * a READ-ONLY field: those are not focusable, not clickable, and therefore
 * invisible to DOM_INTERACTIVE_SELECTOR — the model could not name them at all
 * before.
 */
const DOM_FIELD_SELECTOR = `[data-testid^="${FIELD_TESTID_PREFIX}"]`;

function fieldKeyOf(element) {
  const testId = element.getAttribute?.('data-testid') || '';
  return testId.startsWith(FIELD_TESTID_PREFIX) ? testId.slice(FIELD_TESTID_PREFIX.length) : undefined;
}

/**
 * How many VISIBLE `field-*` anchors carry each fieldKey. A key is only an
 * address when it names one node: line grids repeat `field-<column>` on every
 * row, and a header field can share its key with a line column. Resolving such
 * a key would point at whichever row happens to match first, not the one the
 * model meant.
 */
function countVisibleFieldKeys(fields) {
  const counts = new Map();
  for (const element of fields) {
    if (!isVisibleElement(element)) continue;
    const fieldKey = fieldKeyOf(element);
    counts.set(fieldKey, (counts.get(fieldKey) ?? 0) + 1);
  }
  return counts;
}

export function inspectInteractiveDom(root = document, registry = new Map()) {
  registry.clear();
  // Interactive elements first so their positional dom-N ids stay stable for
  // interact_with_page; fields are appended, de-duplicated by node.
  const seen = new Set();
  const candidates = [];
  const interactive = [...root.querySelectorAll(DOM_INTERACTIVE_SELECTOR)];
  const interactiveSet = new Set(interactive);
  const fields = [...root.querySelectorAll(DOM_FIELD_SELECTOR)];
  const fieldKeyCounts = countVisibleFieldKeys(fields);
  for (const element of [...interactive, ...fields]) {
    if (seen.has(element) || !isVisibleElement(element)) continue;
    // Only the field pass is filtered: dropping an interactive element would shift
    // every later dom-N. Fields that are, or wrap, a password input stay unlisted,
    // as DOM_INTERACTIVE_SELECTOR already does for password inputs themselves.
    if (!interactiveSet.has(element) && isOrContainsPassword(element)) continue;
    seen.add(element);
    candidates.push(element);
  }
  const elements = candidates
    .slice(0, 200)
    .map((element, index) => {
      const elementId = `dom-${index + 1}`;
      registry.set(elementId, element);
      const fieldKey = fieldKeyOf(element);
      // A repeated key is withheld (left undefined, so it never reaches the
      // model) and the model addresses that node by its elementId instead of a
      // key that would resolve to another row.
      const uniqueFieldKey = fieldKeyCounts.get(fieldKey) === 1 ? fieldKey : undefined;
      return {
        elementId,
        // Prefer this over elementId when highlighting: a fieldKey survives a
        // re-render, a dom-N does not.
        ...(fieldKey ? { fieldKey: uniqueFieldKey, kind: 'field', label: fieldAccessibleName(element) } : {}),
        tag: element.tagName.toLowerCase(),
        role: element.getAttribute('role') || element.tagName.toLowerCase(),
        name: accessibleElementName(element),
        type: element.getAttribute('type') || undefined,
        placeholder: element.getAttribute('placeholder') || undefined,
        disabled: Boolean(element.disabled || element.getAttribute('aria-disabled') === 'true'),
      };
    });
  return {
    url: window.location.pathname + window.location.search + window.location.hash,
    title: document.title,
    elements,
  };
}

export function formatDomForAgent(snapshot) {
  return [
    `Current URL: ${snapshot.url}`,
    `Page title: ${snapshot.title || '(untitled)'}`,
    'Visible interactive elements:',
    JSON.stringify(snapshot.elements, null, 2),
  ].join('\n');
}

function setInputValue(element, value, append) {
  if (element.matches('input[type="password"]')) throw new Error('Password fields cannot be controlled by the Copilot');
  if (!['INPUT', 'TEXTAREA'].includes(element.tagName) && element.getAttribute('contenteditable') !== 'true') {
    throw new Error('Only text inputs, textareas, and editable elements support text interaction');
  }
  element.focus();
  if (element.getAttribute('contenteditable') === 'true') {
    element.textContent = append ? `${element.textContent || ''}${value}` : value;
  } else {
    const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    setter?.call(element, append ? `${element.value}${value}` : value);
  }
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

export function interactWithDom(registry, { elementId, action, value }) {
  const element = registry.get(elementId);
  if (!element || !element.isConnected || !isVisibleElement(element)) {
    throw new Error('The elementId is unknown or the element is no longer visible; inspect the page again');
  }
  if (element.disabled || element.getAttribute('aria-disabled') === 'true') {
    throw new Error('The selected element is disabled');
  }
  if (action === 'click') {
    element.click();
  } else if (action === 'fill') {
    if (typeof value !== 'string') throw new Error('fill requires a value');
    setInputValue(element, value, false);
  } else if (action === 'type') {
    if (typeof value !== 'string') throw new Error('type requires a value');
    setInputValue(element, value, true);
  } else if (action === 'press') {
    if (typeof value !== 'string' || !value) throw new Error('press requires a key value');
    element.focus();
    element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keyup', { key: value, bubbles: true }));
  } else {
    throw new Error(`Unsupported DOM action: ${action}`);
  }
  return { ok: true, elementId, action };
}

/**
 * Trace every Copilot tool call in the browser console.
 *
 * The agent decides which tool to call server-side, so when it reports
 * "navigation is not working" the only evidence of WHAT it actually asked for
 * (and what the browser answered) lives in this hook. Without a trace the
 * failure is indistinguishable from the model never calling the tool at all —
 * which is exactly the ambiguity that cost a debugging round in ETP-5064.
 *
 * Gated on `import.meta.env.DEV` so it never leaks tool payloads in a
 * production bundle, and on `window.__ETENDO_COPILOT_TRACE__ !== false` so a
 * noisy session can be silenced from the console.
 */
function traceToolCall(stage, payload) {
  if (!import.meta.env?.DEV) return;
  if (typeof window !== 'undefined' && window.__ETENDO_COPILOT_TRACE__ === false) return;
  // eslint-disable-next-line no-console -- developer-facing trace, DEV only
  console.log(`%c[copilot:tool] ${stage}`, 'color:var(--primary);font-weight:bold', payload);
}

/** History saving must never disturb the chat: failures are only traced (DEV) and warned. */
function traceHistory(stage, payload) {
  // eslint-disable-next-line no-console -- a failed save is not user-facing but must not be silent
  console.warn(`[copilot:history] ${stage}`, payload);
}

const fileNameOf = part => part.filename || '';
const AGENT_FILE_EXTENSIONS = /\.(csv|tsv|txt|xlsx)$/i;
const AGENT_FILE_MEDIA_TYPES = new Set([
  'text/csv', 'text/tab-separated-values', 'text/plain',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  // Browsers (notably on Windows) report these for .csv/.xlsx.
  'application/csv', 'application/vnd.ms-excel', 'application/octet-stream',
]);
// Keeps the base64 body under the BFF's 1 MB request limit.
export const AGENT_FILE_MAX_BYTES = 512 * 1024;
// Budget for the WHOLE chat request (history + tool outputs + base64 files), kept below the
// BFF's 1 MB BFF_MAX_BODY_BYTES with headroom for the tool round-trips of the turn.
export const AGENT_REQUEST_MAX_CHARS = 900 * 1024;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// useChat resends every message on each request: keep each data URL to the one request it
// belongs to, leaving a short note (also used to show the file name).
function filePartsToNotes(messages) {
  return messages.map(message => (
    message.role === 'user' && (message.parts || []).some(part => part.type === 'file')
      ? { ...message, parts: message.parts.map(part => (
        part.type === 'file' ? { type: 'text', text: attachedNote(fileNameOf(part)) } : part
      )) }
      : message
  ));
}

function messageText(message) {
  if (typeof message.content === 'string') return message.content;
  return (message.parts || [])
    .filter(part => part.type === 'text')
    .map(part => part.text)
    .filter(text => text && text.trim())
    .join(TEXT_PARTS_SEPARATOR);
}

/** Refusal `code` of the AI BFF's usage limits (ETP-6785) → the ui key of its translated message. */
const LIMIT_ERROR_KEYS = {
  ai_busy: 'copilotBusy',
  ai_rate_limited: 'copilotRateLimited',
  ai_quota_exhausted: 'copilotQuotaExhausted',
  ai_prompt_too_large: 'copilotPromptTooLarge',
  ai_request_too_large: 'copilotRequestTooLarge',
};
/** A retry would send the same text again. */
const LIMIT_ERRORS_NOT_RETRYABLE = new Set(['ai_prompt_too_large', 'ai_request_too_large']);

/** The refusal `code` the chat endpoint answered (the transport's error message is the JSON body), or null. */
export function copilotLimitCode(error) {
  if (!error?.message) return null;
  try {
    const code = JSON.parse(error.message)?.code;
    return typeof code === 'string' && LIMIT_ERROR_KEYS[code] ? code : null;
  } catch {
    return null;
  }
}

/** One sentence on the files that could not be attached (Spanish, like the rest of this hook's messages). */
export function attachmentProblem(rejected) {
  const names = rejected.map(r => r.name).join(', ');
  const reasons = new Set(rejected.map(r => r.reason));
  const why = [];
  if (reasons.has('type')) why.push('solo se admiten imágenes, PDF, Word, Excel, CSV y texto');
  if (reasons.has('size')) why.push('cada archivo puede pesar hasta 10 MB');
  if (reasons.has('count')) why.push('máximo 10 archivos por mensaje');
  if (reasons.has('total')) why.push('máximo 20 MB por mensaje');
  return `No se adjuntó: ${names} (${why.join('; ')}).`;
}

const CHAT_ERROR_KEYS = {
  ...LIMIT_ERROR_KEYS,
  mcp_unavailable: 'copilotErrorMcpUnavailable',
  provider_auth: 'copilotErrorProviderAuth',
  provider_rate_limited: 'copilotErrorRateLimited',
  provider_unavailable: 'copilotErrorProviderUnavailable',
  timeout: 'copilotErrorTimeout',
  malformed_response: 'copilotErrorMalformed',
};

/**
 * Localized text for a failed chat request. The BFF answers `{ error, code }` (as the response
 * body or as the stream error text); only the code is used. Anything else (an HTML 502 from the
 * load balancer, a fetch TypeError, the SDK's bare "An error occurred.") gets the generic text:
 * the raw message is never shown.
 */
export function chatErrorMessage(error, ui) {
  if (!error) return '';
  let code;
  try {
    code = JSON.parse(error.message)?.code;
  } catch {
    // Not the BFF's JSON.
  }
  return ui(CHAT_ERROR_KEYS[code] || 'copilotErrorGeneric');
}

// No `token` prop: under the cookie session (ETP-4576) the client holds none, and the
// request credential is resolved per request from the active scheme instead.
export function useAiCopilotChat({ onOpenCopilot, menuGroups, unifiedSupport = false, attachmentsEnabled = false }) {
  const navigate = useNavigate();
  const menuLabel = useMenuLabel();
  const ui = useUI();
  // No-op when no HighlightProvider is mounted (see HighlightContext.jsx), so
  // the Copilot still works in previews and isolated tests.
  const { highlight } = useHighlight();
  // filterMenuGroupsByAccess() returns a fresh array on every AppLayout
  // render, so memoize on what actually changes — which windows are reachable
  // — or the index (and the tool callback holding it) would be rebuilt each
  // render.
  const menuSignature = useMemo(
    () => (menuGroups ?? []).flatMap(group => (group?.items ?? []).map(item => item.name)).join(','),
    [menuGroups]
  );
  const menuGroupsRef = useRef(menuGroups);
  menuGroupsRef.current = menuGroups;
  // Unified Copilot + ValerIA (11-26): what the user is looking at (screen, record, last actions,
  // failed calls) travels with every turn, so the BFF can hand it to support when it consults it.
  const { current: currentWindow } = useCurrentWindowContext();
  const currentWindowRef = useRef(currentWindow);
  currentWindowRef.current = currentWindow;
  const unifiedSupportRef = useRef(unifiedSupport);
  unifiedSupportRef.current = unifiedSupport;
  // Built from the access-filtered sidebar groups, so the agent can only
  // navigate where this role can — see windowRoutes.js.
  const windowRouteIndex = useMemo(
    () => buildWindowRouteIndex(menuGroupsRef.current, menuLabel),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- menuSignature is the stable identity of menuGroupsRef.current
    [menuSignature, menuLabel]
  );
  const location = useLocation();
  const addToolOutputRef = useRef(null);
  const pendingToolOutputsRef = useRef([]);
  const pageHelpAddToolOutputRef = useRef(null);
  const pageHelpPendingToolOutputsRef = useRef([]);
  const messagesRef = useRef([]);
  const domRegistryRef = useRef(new Map());
  const pageHelpPendingRef = useRef(false);
  // One id per chat: it is the conversation's external_id in the Copilot history AND the
  // x-opencode-session sent to the BFF, so token-usage records and history correlate. A new
  // chat gets a fresh id; a resumed conversation reuses its own.
  // follow-up: Reopen the active Copilot conversation after a page reload (a reload starts a new chat).
  const conversationIdRef = useRef(null);
  if (!conversationIdRef.current) {
    conversationIdRef.current = createOpencodeSessionId();
  }
  const [conversationId, setConversationId] = useState(conversationIdRef.current);
  const conversationCreatedRef = useRef(false);
  const savedIdsRef = useRef(new Set());
  const saveChainRef = useRef(Promise.resolve());
  const turnAbortedRef = useRef(false);
  // Set when the backend refuses this session for the history endpoints (401/403/404): stop
  // retrying every turn. The chat itself is unaffected.
  const historyRefusedRef = useRef(false);
  const selectSeqRef = useRef(0);
  // ETP-6557 — assistant replies stored with an external_id (the only ones the rating endpoint can
  // address) and the rating each has, keyed by UIMessage id (= external_id).
  const [rateableIds, setRateableIds] = useState(() => new Set());
  const [ratings, setRatings] = useState({});
  const ratingsRef = useRef(ratings);
  const replaceRatings = useCallback(next => {
    ratingsRef.current = next;
    setRatings(next);
  }, []);
  // The conversation copilot_session_started was already sent for: once per conversation.
  const sessionStartedRef = useRef(null);
  const statusRef = useRef('ready');
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [pageHelpSuggestion, setPageHelpSuggestion] = useState('');
  const [pageHelpActive, setPageHelpActive] = useState(false);
  const [pageHelpError, setPageHelpError] = useState('');

  const executeToolCall = useCallback(async ({ toolCall, outputRef, pendingRef }) => {
    const args = toolCall.input || toolCall.args || {};
    let result;
    let errorText;
    traceToolCall('call', {
      toolName: toolCall.toolName,
      toolCallId: toolCall.toolCallId,
      args,
      argsJson: JSON.stringify(args),
      reachableWindows: knownWindowSlugs(windowRouteIndex),
    });

    try {
      switch (toolCall.toolName) {
        case 'navigate_to': {
          const path = resolveWindowPath(args.path, windowRouteIndex);
          navigate(path);
          result = { ok: true, path };
          break;
        }
        case 'open_form': {
          const path = withRecordSegment(resolveWindowPath(args.path, windowRouteIndex), args.recordId);
          navigate(path);
          result = { ok: true, path };
          break;
        }
        case 'get_current_context':
          result = {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          };
          break;
        case 'open_copilot':
          onOpenCopilot?.();
          result = { ok: true };
          break;
        case 'inspect_page_dom':
          result = inspectInteractiveDom(document, domRegistryRef.current);
          break;
        case 'interact_with_page':
          result = interactWithDom(domRegistryRef.current, args);
          break;
        case 'highlight_element': {
          // Read-only by contract: this tool points, it never clicks, focuses
          // or writes. Anything else belongs to interact_with_page.
          const element = resolveHighlightTarget(args, domRegistryRef.current, document);
          const fieldKey = args.fieldKey || fieldKeyOf(element);
          const label = fieldAccessibleName(element);
          highlight({ element, note: typeof args.note === 'string' ? args.note : '', durationMs: args.durationMs });
          result = { ok: true, fieldKey, label };
          break;
        }
        default:
          traceToolCall('unsupported', { toolName: toolCall.toolName, args });
          return;
      }
    } catch (error) {
      errorText = error instanceof Error ? error.message : String(error);
      traceToolCall('error', {
        toolName: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        args,
        errorName: error instanceof Error ? error.name : 'Error',
        errorText,
      });
    }
    if (!errorText) {
      traceToolCall('result', {
        toolName: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        args,
        result,
      });
    }

    // AI SDK processes onToolCall while consuming the response stream. Its
    // documentation requires addToolOutput to be called without awaiting it;
    // awaiting here deadlocks the stream behind the SDK job queue. Keep the
    // promise so sendAutomaticallyWhen can await it after the stream ends.
    const addToolOutput = outputRef.current;
    if (!addToolOutput) return;
    const outputPromise = addToolOutput({
      tool: toolCall.toolName,
      toolCallId: toolCall.toolCallId,
      ...(errorText ? { state: 'output-error', errorText } : { output: result }),
    });
    pendingRef.current.push(outputPromise);
  }, [highlight, location.hash, location.pathname, location.search, navigate, onOpenCopilot, windowRouteIndex]);

  const executeTool = useCallback(({ toolCall }) => executeToolCall({
    toolCall,
    outputRef: addToolOutputRef,
    pendingRef: pendingToolOutputsRef,
  }), [executeToolCall]);

  const executePageHelpTool = useCallback(({ toolCall }) => executeToolCall({
    toolCall,
    outputRef: pageHelpAddToolOutputRef,
    pendingRef: pageHelpPendingToolOutputsRef,
  }), [executeToolCall]);

  const sendAutomaticallyWhenFor = useCallback(async ({ messages }, pendingRef) => {
    const pendingToolOutputs = pendingRef.current.splice(0);
    if (pendingToolOutputs.length > 0) {
      await Promise.all(pendingToolOutputs);
      return true;
    }
    return lastAssistantMessageIsCompleteWithToolCalls({ messages });
  }, []);
  // File parts stay until the whole turn ends (see sendMessage), so every client-tool round-trip carries the CSV.
  const sendAutomaticallyWhen = useCallback(
    options => sendAutomaticallyWhenFor(options, pendingToolOutputsRef),
    [sendAutomaticallyWhenFor]
  );
  const sendAutomaticallyWhenForPageHelp = useCallback(
    options => sendAutomaticallyWhenFor(options, pageHelpPendingToolOutputsRef),
    [sendAutomaticallyWhenFor]
  );

  const transport = useMemo(() => new DefaultChatTransport({
    api: '/api/ai/chat',
    // The chat POST is an unsafe method, so it needs the ACTIVE scheme's write proof:
    // `Authorization` under `bearer`, `X-Go-CSRF` under the `__Host-` cookie session.
    // `authHeaders()` is the read-side helper and sends neither under `cookie`, which is
    // what left the BFF with no credential at all (ETP-4576).
    //
    // Resolved per request rather than captured once: the CSRF proof arrives with the
    // session, and a memo that ran during the boot window would freeze it as absent for
    // the lifetime of the transport.
    headers: () => ({
      ...buildWriteHeaders(),
      'x-opencode-session': conversationIdRef.current,
    }),
    // Resolved per request, like the headers: the context is the one at send time.
    // Only with unified help & support on (the BFF also asks the backend itself before using it).
    body: () => (unifiedSupportRef.current ? {
      supportContext: buildSupportContext(currentWindowRef.current),
      locale: getStoredLocale(),
    } : {}),
    // Native support (F4): the files of the message being sent travel once. Earlier messages keep their files'
    // names with no bytes, so a long chat does not send them again on every turn (the BFF keeps them).
    prepareSendMessagesRequest: ({ id, messages, body, trigger, messageId }) => ({
      body: { ...body, id, messages: withoutEarlierFileData(messages), trigger, messageId },
    }),
  }), []);
  // ETP-6666: restored after a reload. A draft wins; else the message sent whose turn never finished
  // (put back in the box, never resent: the agent's tools write records).
  const [restored] = useState(readRestoredCopilotInput);
  const [input, setInput] = useState(restored.text);
  useEffect(() => { writeStoredText(COPILOT_DRAFT_KEY, input); }, [input]);
  // The restored text now lives as the draft, so deleting it from the box is final.
  useEffect(() => { promoteRestoredCopilotInput(restored); }, [restored]);
  // Files picked for the next message (native support): { type: 'file', mediaType, filename, url, size }.
  // follow-up: Keep queued Copilot attachments across a page reload (files are lost on reload; only text is kept).
  const [pendingFiles, setPendingFiles] = useState([]);
  const pendingFilesRef = useRef(pendingFiles);
  pendingFilesRef.current = pendingFiles;
  // Slots (count and bytes) claimed by reads still in flight, so a second pick cannot exceed the limits;
  // `filesEpochRef` changes on every conversation switch so late reads of the old chat are dropped.
  const firstSeenRef = useRef(new Map());
  const inflightFilesRef = useRef([]);
  const filesEpochRef = useRef(0);
  // Updates the ref at once too: the render that refreshes it comes later than a quick second call.
  const commitPendingFiles = useCallback((next) => {
    pendingFilesRef.current = next;
    setPendingFiles(next);
  }, []);
  const resetPendingFiles = useCallback(() => {
    filesEpochRef.current += 1;
    inflightFilesRef.current = [];
    commitPendingFiles([]);
  }, [commitPendingFiles]);
  const [attachError, setAttachError] = useState('');
  // Files queued for the next message when native support is off (the contact-import tables): File objects.
  const [files, setFiles] = useState([]);
  const filesRef = useRef([]);
  filesRef.current = files;
  const [fileError, setFileError] = useState('');
  const handlePageHelpFinish = useCallback(({ message }) => {
    if (!pageHelpPendingRef.current) return;
    const hasPendingTool = (message.parts || []).some(part => (
      part.type?.startsWith('tool-')
      && !['output-available', 'output-error', 'output-denied'].includes(part.state)
    ));
    if (hasPendingTool) return;
    const suggestion = messageText(message).trim();
    if (suggestion) setPageHelpSuggestion(suggestion);
    pageHelpPendingRef.current = false;
    setPageHelpActive(false);
  }, []);
  // What the model actually produced for a turn: text, tool calls, or nothing.
  // The model half of the loop is invisible from the browser otherwise — if it
  // never calls navigate_to there is no 'call' trace to read.
  const handleFinish = useCallback(({ message }) => {
    traceToolCall('turn', {
      role: message.role,
      text: messageText(message).slice(0, 400),
      parts: (message.parts || []).map(part => ({
        type: part.type,
        state: part.state,
        input: part.input,
        output: part.output,
        errorText: part.errorText,
      })),
    });
  }, []);
  const chat = useChat({
    transport,
    onToolCall: executeTool,
    sendAutomaticallyWhen,
    onFinish: handleFinish,
  });
  addToolOutputRef.current = chat.addToolOutput;
  messagesRef.current = chat.messages;

  statusRef.current = chat.status;

  const isBusy = () => statusRef.current === 'submitted' || statusRef.current === 'streaming';

  const startNewConversation = useCallback(() => {
    selectSeqRef.current += 1;
    writeStoredText(COPILOT_PENDING_KEY, '');
    if (isBusy()) chat.stop();
    chat.setMessages([]);
    chat.clearError();
    resetPendingFiles();
    firstSeenRef.current.clear();
    setAttachError('');
    const id = createOpencodeSessionId();
    conversationIdRef.current = id;
    setConversationId(id);
    conversationCreatedRef.current = false;
    turnAbortedRef.current = false;
    setRateableIds(new Set());
    replaceRatings({});
    setLoadError('');
    setFileError('');
    setFiles([]);
    setIsLoadingMessages(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isBusy only reads a ref
  }, [chat.setMessages, chat.stop, chat.clearError, replaceRatings]);

  const history = useAgentConversations({ activeId: conversationId, onActiveRemoved: startNewConversation });
  const { upsertConversation } = history;

  // Save the finished turn: the conversation is created lazily with the first saved batch
  // (title = first user message), then every batch is appended in one call. Saving is
  // serialized, idempotent (per-message external_id) and never throws into the chat.
  const persistTurn = useCallback(messages => {
    const id = conversationIdRef.current;
    saveChainRef.current = saveChainRef.current.then(async () => {
      try {
        if (historyRefusedRef.current || conversationIdRef.current !== id) return;
        const batch = unsavedMessages(messages, savedIdsRef.current);
        if (batch.length === 0) return;
        if (!conversationCreatedRef.current) {
          const title = conversationTitle(batch.find(m => m.role === 'user')?.text ?? batch[0].text);
          await createAgentConversation({ title, external_id: id });
          if (conversationIdRef.current !== id) return;
          conversationCreatedRef.current = true;
          upsertConversation({ conversation_id: id, title });
        }
        await appendAgentMessages({
          conversation_id: id,
          messages: batch.map(({ role, text, external_id }) => ({ role, text, external_id })),
        });
        if (conversationIdRef.current === id) {
          batch.forEach(m => savedIdsRef.current.add(m.id));
          // Saved with external_id = UIMessage id: from now on these replies can be rated.
          const replies = batch.filter(m => m.role === 'assistant').map(m => m.id);
          if (replies.length > 0) setRateableIds(previous => new Set([...previous, ...replies]));
        }
      } catch (error) {
        // 401/403: not allowed; 404: the history endpoints are not installed on this server.
        if ([401, 403, 404].includes(error?.status)) historyRefusedRef.current = true;
        traceHistory('save failed', { conversationId: id, message: error instanceof Error ? error.message : String(error) });
      }
    });
  }, [upsertConversation]);

  // A turn ends when the chat goes from busy back to ready. Errors and user aborts are not
  // saved (the assistant part of a failed turn is discarded, like the legacy question flow).
  const previousStatusRef = useRef(chat.status);
  useEffect(() => {
    const previous = previousStatusRef.current;
    previousStatusRef.current = chat.status;
    if (previous !== 'submitted' && previous !== 'streaming') return;
    const discardAssistantMessages = () => {
      for (const message of chat.messages) {
        if (message.role === 'assistant') savedIdsRef.current.add(message.id);
      }
    };
    if (chat.status === 'error') {
      discardAssistantMessages();
      return;
    }
    if (chat.status !== 'ready') return;
    if (turnAbortedRef.current) {
      turnAbortedRef.current = false;
      discardAssistantMessages();
      writeStoredText(COPILOT_PENDING_KEY, '');
      return;
    }
    const last = chat.messages[chat.messages.length - 1];
    // A tool round-trip is still in flight: the SDK is about to send the tool outputs back.
    if (last?.role === 'assistant'
      && (hasPendingTool(last) || lastAssistantMessageIsCompleteWithToolCalls({ messages: chat.messages }))) return;
    writeStoredText(COPILOT_PENDING_KEY, '');
    // follow-up: Save the Copilot user message before the agent turn finishes (it is saved only here).
    persistTurn(chat.messages);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on status transitions only
  }, [chat.status]);

  // safe-sw-update: save the user's message as soon as it is sent (not only when the answer
  // ends), so a reload mid-answer does not lose the question.
  const safeSwUpdate = useFeatureFlag(SAFE_SW_UPDATE);
  const isResponding = chat.status === 'submitted' || chat.status === 'streaming';
  useEffect(() => {
    if (!safeSwUpdate || chat.status !== 'submitted') return;
    persistTurn(chat.messages.filter(message => message.role === 'user'));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on status transitions only
  }, [safeSwUpdate, chat.status]);

  // safe-sw-update: while answering, block automatic reloads/full navigations and ask the
  // browser to confirm before the user leaves the page.
  useEffect(() => {
    if (!safeSwUpdate || !isResponding) return undefined;
    beginWork('copilot-responding');
    const guard = (event) => {
      event.preventDefault();
      event.returnValue = 'copilot-responding';
      return 'copilot-responding';
    };
    window.addEventListener('beforeunload', guard);
    return () => {
      window.removeEventListener('beforeunload', guard);
      endWork('copilot-responding');
    };
  }, [safeSwUpdate, isResponding]);

  const selectConversation = useCallback(async conv => {
    const id = conv?.conversation_id;
    if (!id) return;
    selectSeqRef.current += 1;
    const sequence = selectSeqRef.current;
    writeStoredText(COPILOT_PENDING_KEY, '');
    if (isBusy()) chat.stop();
    chat.setMessages([]);
    chat.clearError();
    resetPendingFiles();
    firstSeenRef.current.clear();
    setAttachError('');
    setFileError('');
    setFiles([]);
    conversationIdRef.current = id;
    setConversationId(id);
    conversationCreatedRef.current = true;
    savedIdsRef.current = new Set();
    turnAbortedRef.current = false;
    setRateableIds(new Set());
    replaceRatings({});
    setLoadError('');
    setIsLoadingMessages(true);
    try {
      const stored = await getAgentConversationMessages(id);
      if (sequence !== selectSeqRef.current) return;
      savedIdsRef.current = new Set(stored.map(storedMessageId));
      const rated = storedRatings(stored);
      setRateableIds(rated.rateableIds);
      replaceRatings(rated.ratings);
      chat.setMessages(toUiMessages(stored));
    } catch (error) {
      if (sequence === selectSeqRef.current) setLoadError(error instanceof Error ? error.message : '');
    } finally {
      if (sequence === selectSeqRef.current) setIsLoadingMessages(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isBusy only reads a ref
  }, [chat.setMessages, chat.stop, chat.clearError, replaceRatings]);

  const stop = useCallback(() => {
    if (isBusy()) turnAbortedRef.current = true;
    chat.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isBusy only reads a ref
  }, [chat.stop]);

  const { clearHistoryError } = history;
  const dismissError = useCallback(() => {
    chat.clearError();
    setLoadError('');
    setAttachError('');
    setFileError('');
    clearHistoryError();
  }, [chat.clearError, clearHistoryError]);

  // A file error is about the attachment the user picked, not about the last turn. Retrying it
  // must not regenerate that turn: the agent would run its tools again and could repeat writes.
  const retry = useCallback(() => {
    if (fileError) {
      setFileError('');
      return;
    }
    chat.regenerate();
  }, [fileError, chat.regenerate]);

  const pageHelpChat = useChat({
    id: 'etendo-go-page-help',
    transport,
    onToolCall: executePageHelpTool,
    sendAutomaticallyWhen: sendAutomaticallyWhenForPageHelp,
    onFinish: handlePageHelpFinish,
  });
  pageHelpAddToolOutputRef.current = pageHelpChat.addToolOutput;

  useEffect(() => {
    if (!pageHelpChat.error || !pageHelpPendingRef.current) return;
    pageHelpPendingRef.current = false;
    setPageHelpActive(false);
    setPageHelpError(chatErrorMessage(pageHelpChat.error, ui));
  }, [pageHelpChat.error, ui]);

  // When each message happened: the server's time for history, first sight for live ones. Lets the
  // replies of a person from support be placed in order among them (11-26).
  const messages = useMemo(() => chat.messages.map((message) => {
    if (!firstSeenRef.current.has(message.id)) firstSeenRef.current.set(message.id, Date.now());
    const attached = [];
    const textParts = [];
    for (const part of message.role === 'user' ? (message.parts || []) : []) {
      if (part.type === 'file') attached.push({ name: fileNameOf(part) || 'archivo' });
      else if (part.type === 'text' && ATTACHED_NOTE.test(part.text)) attached.push({ name: part.text.match(ATTACHED_NOTE)[1] });
      else if (part.type === 'text') textParts.push(part);
    }
    return {
      id: message.id,
      role: message.role === 'user' ? 'user' : 'copilot',
      text: attached.length ? messageText({ ...message, parts: textParts }) : messageText(message),
      ...(attached.length ? { files: attached } : {}),
      at: message.metadata?.at ?? firstSeenRef.current.get(message.id),
      // ETP-6557: a reply can be rated once it is stored (its external_id is this id).
      ...(message.role === 'user' ? {} : { rateable: rateableIds.has(message.id), rating: ratings[message.id] ?? null }),
    };
  }).filter(message => message.text || message.role === 'user'), [chat.messages, rateableIds, ratings]);

  // copilot_session_started: the first user message of a conversation, sent once. A resumed
  // conversation already has user messages, so continuing it starts no session.
  const trackSessionStart = useCallback(target => {
    const id = conversationIdRef.current;
    if (sessionStartedRef.current === id || messagesRef.current.some(m => m.role === 'user')) return;
    sessionStartedRef.current = id;
    trackCopilotEvent(COPILOT_EVENTS.SESSION_STARTED, { target, conversationId: id });
  }, []);

  // ETP-4576: no `token` in this gate. Under the cookie session the client holds none, so
  // gating on it would swallow every message silently. authHeaders() already resolves the
  // active scheme, and an unauthenticated request surfaces through the chat's error path.
  const sendMessage = useCallback(async (text) => {
    const value = text?.trim();
    // Native support: the files picked with attachFiles (any type support can use) travel with the message.
    const nativeFiles = attachmentsEnabled ? pendingFilesRef.current.map(toFilePart) : [];
    if (nativeFiles.length > 0) {
      writeStoredText(COPILOT_PENDING_KEY, value);
      setInput('');
      const sentFiles = pendingFilesRef.current;
      const epoch = filesEpochRef.current;
      commitPendingFiles([]);
      setAttachError('');
      // A failed send gives the files back (unless the user already moved to another conversation).
      const restore = () => {
        if (filesEpochRef.current === epoch) commitPendingFiles([...sentFiles, ...pendingFilesRef.current]);
      };
      trackSessionStart(COPILOT_TARGETS.AGENT_CHAT);
      try {
        await chat.sendMessage(value ? { text: value, files: nativeFiles } : { files: nativeFiles });
      } catch (error) {
        restore();
        throw error;
      }
      if (statusRef.current === 'error') restore();
      return;
    }
    if (!value) return;
    setFileError('');
    const pending = files;
    if (!pending.length) {
      writeStoredText(COPILOT_PENDING_KEY, value);
      setInput('');
      trackSessionStart(COPILOT_TARGETS.AGENT_CHAT);
      await chat.sendMessage({ text: value });
      return;
    }
    // Read first: if a file cannot be read, nothing is cleared and the user can retry.
    let parts;
    try {
      parts = await Promise.all(pending.map(async file => ({
        type: 'file',
        mediaType: file.type || 'application/octet-stream',
        filename: file.name,
        url: await readFileAsDataUrl(file),
      })));
    } catch {
      setFileError(ui('copilotFileReadError'));
      return;
    }
    // The raw file limit is not enough: the request also carries every earlier message and tool output.
    const requestChars = JSON.stringify(chat.messages ?? []).length
      + parts.reduce((total, part) => total + part.url.length, 0) + value.length;
    if (requestChars > AGENT_REQUEST_MAX_CHARS) {
      setFileError(ui('copilotRequestTooLarge'));
      return;
    }
    writeStoredText(COPILOT_PENDING_KEY, value);
    setInput('');
    setFiles([]);
    trackSessionStart(COPILOT_TARGETS.AGENT_CHAT);
    try {
      await chat.sendMessage({ text: value, files: parts });
    } finally {
      // sendMessage settles after the automatic client-tool resends: only now drop the data URLs.
      chat.setMessages(filePartsToNotes);
    }


  }, [attachmentsEnabled, chat, commitPendingFiles, files, trackSessionStart, ui]);

  /**
   * Thumbs up/down on a stored reply (ETP-6557). Throws when the rating is not saved, so the
   * caller can say so; the Mixpanel event is sent only when the saved value changes (adding a
   * comment to a thumbs down is not a second correction).
   */
  const rateMessage = useCallback(async (messageId, rating, comment = null) => {
    const id = conversationIdRef.current;
    await rateAgentMessage({ conversationId: id, messageId, rating, comment, target: COPILOT_TARGETS.AGENT_CHAT });
    if (conversationIdRef.current !== id) return;
    const previous = ratingsRef.current[messageId]?.value;
    const savedComment = rating === 'down' && typeof comment === 'string' ? comment.trim() || null : null;
    replaceRatings({ ...ratingsRef.current, [messageId]: { value: rating, comment: savedComment } });
    if (previous === rating) return;
    trackCopilotEvent(
      rating === 'up' ? COPILOT_EVENTS.TASK_RESOLVED : COPILOT_EVENTS.CORRECTION_NEEDED,
      { target: COPILOT_TARGETS.AGENT_CHAT, conversationId: id },
    );
  }, [replaceRatings]);

  // Native support (F4): attach files to the next message. What cannot be attached is said, never silently dropped.
  const attachFiles = useCallback(async (picked) => {
    const epoch = filesEpochRef.current;
    const { accepted, rejected } = selectAttachable(
      [...pendingFilesRef.current, ...inflightFilesRef.current],
      Array.from(picked || []),
    );
    setAttachError(rejected.length ? attachmentProblem(rejected) : '');
    if (accepted.length === 0) return;
    // Reserve the slots now, before the async read, so a second pick sees them taken.
    const reserved = accepted.map(file => ({ size: file.size }));
    inflightFilesRef.current = [...inflightFilesRef.current, ...reserved];
    const release = () => {
      inflightFilesRef.current = inflightFilesRef.current.filter(r => !reserved.includes(r));
    };
    try {
      const read = await Promise.all(accepted.map(readAttachment));
      if (filesEpochRef.current !== epoch) return; // the conversation changed meanwhile
      release();
      commitPendingFiles([...pendingFilesRef.current, ...read]);
    } catch (error) {
      if (filesEpochRef.current === epoch) {
        setAttachError(error instanceof Error ? error.message : 'No se pudo leer el archivo.');
      }
    } finally {
      if (filesEpochRef.current === epoch) release();
    }
  }, [commitPendingFiles]);

  // Queued on the client only: the file travels with the next message to the agent.
  const uploadFile = useCallback((file) => {
    if (!file) return;
    if (!AGENT_FILE_EXTENSIONS.test(file.name || '') || (file.type && !AGENT_FILE_MEDIA_TYPES.has(file.type))) {
      setFileError(ui('copilotFileUnsupported'));
      return;
    }
    if (file.size > AGENT_FILE_MAX_BYTES) {
      setFileError(ui('copilotFileTooLarge'));
      return;
    }
    const queued = filesRef.current;
    if (queued.reduce((total, item) => total + item.size, 0) + file.size > AGENT_FILE_MAX_BYTES) {
      setFileError(ui('copilotFilesTotalTooLarge'));
      return;
    }
    setFileError('');
    filesRef.current = [...queued, file];
    setFiles(filesRef.current);
  }, [ui]);

  const removeFile = useCallback((index) => {
    if (attachmentsEnabled) {
      commitPendingFiles(pendingFilesRef.current.filter((_, i) => i !== index));
      setAttachError('');
      return;
    }
    filesRef.current = filesRef.current.filter((_, i) => i !== index);
    setFiles(filesRef.current);
  }, [attachmentsEnabled, commitPendingFiles]);

  const requestPageHelp = useCallback(async () => {
    // ETP-4576: the missing-session case is no longer detectable from a token the client does
    // not hold. A request without a session fails and lands in the catch below, which already
    // reports it — gating here just made page help a no-op for every authenticated user.
    // After a failure the status is 'error': clear it so the retry on the error callout works.
    if (pageHelpChat.status === 'error') pageHelpChat.clearError();
    else if (pageHelpChat.status !== 'ready') return;
    pageHelpPendingRef.current = true;
    setPageHelpActive(true);
    setPageHelpError('');
    setPageHelpSuggestion('');
    const domSnapshot = inspectInteractiveDom(document, new Map());
    try {
      await pageHelpChat.sendMessage({
        text: [
          'Observe the current Etendo screen from the DOM text below.',
          'Respond with one concise, user-facing observation about what is visible.',
          'Point out urgent or useful context, such as an overdue sales invoice, and ask whether the user wants help.',
          'Do not call tools, do not navigate, do not modify data, and do not describe this instruction.',
          '',
          formatDomForAgent(domSnapshot),
        ].join('\n'),
      }, { body: { mode: 'page-help' } });
    } catch (error) {
      pageHelpPendingRef.current = false;
      setPageHelpActive(false);
      setPageHelpError(error instanceof Error ? chatErrorMessage(error, ui) : ui('copilotPageHelpErrorFallback'));
    }
  }, [pageHelpChat, ui]);

  const showPageHelp = useCallback(() => {
    const suggestion = pageHelpSuggestion.trim();
    setPageHelpSuggestion('');
    onOpenCopilot?.({ target: COPILOT_TARGETS.PAGE_HELP });
    if (!suggestion) return;
    trackSessionStart(COPILOT_TARGETS.PAGE_HELP);
    chat.sendMessage({ text: suggestion });
  }, [chat, onOpenCopilot, pageHelpSuggestion, trackSessionStart]);

  const actions = useMemo(() => ({
    sendMessage,
    attachFiles,
    uploadFile,
    removeFile,
    setInput,
    resetConversation: startNewConversation,
    startNewConversation,
    selectConversation,
    loadConversations: history.loadConversations,
    loadArchivedConversations: history.loadArchivedConversations,
    renameConversation: history.renameConversation,
    deleteConversation: history.deleteConversation,
    restoreConversation: history.restoreConversation,
    permanentDelete: history.permanentDelete,
    retry,
    dismissError,
    stop,
    addToolResult: chat.addToolOutput,
    requestPageHelp,
    showPageHelp,
    rateMessage,
  }), [attachFiles, uploadFile, removeFile, chat.addToolOutput, dismissError, history.deleteConversation, history.loadArchivedConversations, history.loadConversations, history.permanentDelete, history.renameConversation, history.restoreConversation, rateMessage, requestPageHelp, retry, selectConversation, sendMessage, showPageHelp, startNewConversation, stop]);

  const limitCode = copilotLimitCode(chat.error);
  return {
    messages,
    input,
    files: attachmentsEnabled ? pendingFiles : files,
    isSending: chat.status === 'submitted' || chat.status === 'streaming',
    error: fileError || attachError || chatErrorMessage(chat.error, ui) || loadError || history.historyError,
    // False while the shown error is a file error (or a refusal for the size of the text): there is no turn to retry for it.
    errorRetryable: !(fileError || attachError) && !LIMIT_ERRORS_NOT_RETRYABLE.has(limitCode),
    conversationId,
    isLoadingMessages,
    conversations: history.conversations,
    archivedConversations: history.archivedConversations,
    isLoadingConversations: history.isLoadingConversations,
    isLoadingArchivedConversations: history.isLoadingArchivedConversations,
    pageHelpSuggestion,
    pageHelpError: pageHelpError || chatErrorMessage(pageHelpChat.error, ui),
    pageHelpActive,
    pageHelpLoading: pageHelpActive || pageHelpChat.status === 'submitted' || pageHelpChat.status === 'streaming',
    actions,
  };
}
