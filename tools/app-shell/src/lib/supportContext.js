// Relative imports only: this module is also loaded by plain `node --test`.

/**
 * App context for the support chat (ValerIA, "capa 1").
 *
 * When the user writes to support, ValerIA gets what the app already knows at that moment: the
 * current screen, the open record, the last actions and the last failed server calls. With that
 * it can answer "your shipment can't be completed because product X has no standard cost"
 * instead of asking "which screen? which error?".
 *
 * Privacy rules (mirrored server-side by SupportAppContext.java and by ValerIA's
 * agent/app_context.py, which re-validate everything):
 *  - NAMES, never values: button labels and field labels, never what the user typed;
 *  - the only record data sent is its type, its visible identifier and its status;
 *  - server error messages are sent as the server returned them (trimmed);
 *  - in-memory only, never persisted; small fixed buffers.
 */

export const MAX_ACTIONS = 20;
export const MAX_ERRORS = 5;
const MAX_LABEL = 60;
const MAX_MESSAGE = 500;
const MAX_STR = 300;

const actions = [];
const errors = [];

function trimTo(value, max) {
  if (value == null) return '';
  const s = String(value).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function pushBounded(list, item, max) {
  list.push(item);
  if (list.length > max) list.splice(0, list.length - max);
}

/** Record a user action by NAME (e.g. "Botón: Completar", "Campo: Fecha contable"). */
export function recordSupportAction(name) {
  const label = trimTo(name, MAX_LABEL);
  if (!label) return;
  // Collapse immediate repeats (double clicks, typing into the same field) into one entry.
  if (actions[actions.length - 1] === label) return;
  pushBounded(actions, label, MAX_ACTIONS);
}

// UUIDs, Etendo 32-hex ids and plain numbers in a path are record ids: never send them.
const ID_SEGMENT = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)$/i;

/** `/sws/neo/sales-invoice/ABC…123/lines?x=1` → `/sws/neo/sales-invoice/:id/lines`. */
export function normalizeApiPath(path) {
  if (!path) return '';
  let p = String(path);
  try {
    if (/^https?:\/\//i.test(p)) p = new URL(p).pathname;
  } catch {
    // keep as-is
  }
  p = p.split(/[?#]/)[0];
  return trimTo(p.split('/').map((seg) => (ID_SEGMENT.test(seg) ? ':id' : seg)).join('/'), MAX_STR);
}

/** Best-effort error message out of the usual Etendo/NEO error body shapes. */
export function extractErrorMessage(body) {
  if (body == null) return '';
  if (typeof body === 'string') return body;
  const candidates = [
    body?.response?.error?.message,
    body?.error?.message,
    typeof body?.error === 'string' ? body.error : null,
    body?.message,
    body?.detail,
    body?.title,
  ];
  const found = candidates.find((c) => typeof c === 'string' && c.trim());
  return found || '';
}

/**
 * Record a failed server call. `message` is the server's error text (not the request body).
 * Calls to the support endpoints themselves are ignored: they are the chat, not the user's work.
 */
/** A random id for one server call (ValerIA "capa 2"); '' if the browser has no crypto. */
export function newRequestId() {
  try {
    return globalThis.crypto?.randomUUID?.() || '';
  } catch {
    return '';
  }
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function recordSupportFailedCall({ method, path, status, message, screen, requestId } = {}) {
  const normPath = normalizeApiPath(path);
  if (normPath.includes('/support/')) return;
  const entry = {
    method: trimTo((method || 'GET').toUpperCase(), 10),
    path: normPath,
    message: trimTo(message, MAX_MESSAGE),
    at: new Date().toISOString(),
  };
  if (Number.isInteger(status) && status >= 100 && status <= 599) entry.http_status = status;
  if (screen) entry.screen = trimTo(screen, MAX_STR);
  if (requestId && REQUEST_ID.test(String(requestId))) entry.request_id = String(requestId);
  pushBounded(errors, entry, MAX_ERRORS);
}

/** Record an uncaught JS error (short message only, no stack). */
export function recordSupportJsError(message, screen) {
  const msg = trimTo(message, MAX_MESSAGE);
  if (!msg) return;
  const entry = { method: 'JS', message: msg, at: new Date().toISOString() };
  if (screen) entry.screen = trimTo(screen, MAX_STR);
  pushBounded(errors, entry, MAX_ERRORS);
}

function recordIdentifier(rec) {
  // documentNo first: a document's _identifier also carries its date and amount.
  return rec?.documentNo || rec?.searchKey || rec?.name || rec?._identifier || '';
}

function recordStatus(rec) {
  return rec?.['documentStatus$_identifier'] || rec?.documentStatus || rec?.docStatus || '';
}

/**
 * The `context` object the support endpoints accept. `current` is CurrentWindowContext's value
 * (null outside a window). formValues are deliberately NOT read.
 */
export function buildSupportContext(current) {
  const ctx = {};
  if (current?.spec) {
    ctx.screen = trimTo(current.windowTitle || current.tabTitle || current.spec, MAX_STR);
    const recs = Array.isArray(current.selectedRecords) ? current.selectedRecords : [];
    if (recs.length === 1) {
      const record = { type: trimTo(current.spec, MAX_STR) };
      const identifier = trimTo(recordIdentifier(recs[0]), MAX_STR);
      const status = trimTo(recordStatus(recs[0]), MAX_STR);
      if (identifier) record.identifier = identifier;
      if (status) record.status = status;
      ctx.record = record;
    }
  }
  if (actions.length) ctx.actions = actions.slice();
  if (errors.length) ctx.errors = errors.map((e) => ({ ...e }));
  return Object.keys(ctx).length ? ctx : undefined;
}

// ---------------------------------------------------------------------------------------------
// Global capture of action NAMES (clicks on buttons/menu items/tabs, field changes).

const CLICKABLE = 'button, [role="button"], [role="menuitem"], [role="tab"]';

// Where a clickable's text is DATA, not an action name: the support chat itself
// (SupportChatWidget's .sc-overlay / .sc-fab-wrap), table rows/cells, and selector dropdowns
// (their options are records — "Renz SLA" — seen live 11-11).
const DATA_AREAS = '.sc-overlay, .sc-fab-wrap, tr, td, [role="row"], [role="gridcell"], '
  + '[role="option"], [role="listbox"], [role="combobox"], [aria-haspopup="listbox"], '
  + '[cmdk-item], [cmdk-list], [data-radix-popper-content-wrapper]';

function isInsideSupportOrData(el) {
  return Boolean(el.closest(DATA_AREAS));
}

function fieldLabel(el) {
  if (el.id) {
    const lbl = el.ownerDocument?.querySelector?.(`label[for="${CSS.escape(el.id)}"]`);
    if (lbl?.textContent) return lbl.textContent;
  }
  const wrapping = el.closest('label');
  if (wrapping?.textContent) return wrapping.textContent;
  return el.getAttribute('aria-label') || el.getAttribute('name') || '';
}

/** Install document listeners once; returns an uninstall function. */
export function installSupportActionCapture(doc = globalThis.document) {
  if (!doc?.addEventListener) return () => {};
  const onClick = (ev) => {
    const el = ev.target?.closest?.(CLICKABLE);
    if (!el || isInsideSupportOrData(el)) return;
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent;
    // Tabs carry a count badge ("Adjuntos 0", "Líneas 3"): keep the name only.
    const name = trimTo(String(label || '').replace(/\s*\d+\s*$/, ''), MAX_LABEL);
    if (name) recordSupportAction(`Botón: ${name}`);
  };
  const onChange = (ev) => {
    const el = ev.target;
    if (!el?.closest || isInsideSupportOrData(el)) return;
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.type === 'password') return;
    const name = trimTo(fieldLabel(el), MAX_LABEL);
    if (name) recordSupportAction(`Campo: ${name}`);
  };
  const onError = (ev) => recordSupportJsError(ev?.message || ev?.error?.message);
  const onRejection = (ev) => {
    const r = ev?.reason;
    recordSupportJsError(typeof r === 'string' ? r : r?.message);
  };
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('change', onChange, true);
  const win = doc.defaultView;
  win?.addEventListener?.('error', onError);
  win?.addEventListener?.('unhandledrejection', onRejection);
  return () => {
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('change', onChange, true);
    win?.removeEventListener?.('error', onError);
    win?.removeEventListener?.('unhandledrejection', onRejection);
  };
}

/** Tests only. */
export function __resetSupportContext() {
  actions.length = 0;
  errors.length = 0;
}
