import { useEffect } from 'react';
import { toast as sonnerToast } from 'sonner';
import { AppToast } from '@/components/AppToast.jsx';

/**
 * ETP-6516 — notifications with two looks, chosen per window.
 *
 *  - DEFAULT: the plain sonner toast, bottom-right (what every window has always had).
 *  - 'centered': the design-system Alert (`AppToast`, Figma «Alert · Inline»), bottom-centre.
 *
 * A window opts in by calling `useNotificationStyle('centered')` in its route component (the style is restored
 * when the route unmounts) and by importing `toast` from THIS module instead of `sonner` (it is a sonner-compatible
 * facade: same `success` / `error` / `warning` / `info` / `message` / `dismiss` / … signatures). With no window
 * opted in, every call is forwarded to sonner untouched, so the default behaviour does not change.
 *
 * `notify.<tone>(message, opts)` always draws the AppToast. `opts` is sonner's: `id` (dedupe / replace) and
 * `duration` are honoured, and so is `content` (a second part drawn on the same line after the `message`, which then
 * acts as the bold title: `notify.success('Remesa actualizada.', { content: '1 añadidos, 0 modificados, 0 quitados.' })`;
 * through the `toast` facade the default-style sonner toast gets `message + ' ' + content` as one text); anything
 * else (e.g. `action`) is ignored by the custom toast.
 */
const STYLE_DEFAULT = 'default';
const STYLE_CENTERED = 'centered';
const CENTERED_POSITION = 'bottom-center';

let currentStyle = STYLE_DEFAULT;

export function getNotificationStyle() {
  return currentStyle;
}

export function setNotificationStyle(style) {
  currentStyle = style === STYLE_CENTERED ? STYLE_CENTERED : STYLE_DEFAULT;
}

function show(tone, message, opts = {}) {
  const { id, duration, content } = opts ?? {};
  return sonnerToast.custom(
    (toastId) => <AppToast tone={tone} message={message} content={content} onDismiss={() => sonnerToast.dismiss(toastId)} data-testid="AppToast__notify" />,
    { position: CENTERED_POSITION, ...(id !== undefined ? { id } : {}), ...(duration !== undefined ? { duration } : {}) },
  );
}

export const notify = {
  success: (message, opts) => show('success', message, opts),
  error: (message, opts) => show('error', message, opts),
  warning: (message, opts) => show('warning', message, opts),
  info: (message, opts) => show('info', message, opts),
};

// The plain sonner toast has no `content` part: join it to the title so nothing is lost. Without `content` the
// arguments are returned as they came (the default behaviour is untouched).
function flattenContent(args) {
  const opts = args[1];
  if (!opts || opts.content === undefined || opts.content === null) return args;
  const { content, ...rest } = opts;
  return [`${args[0]} ${content}`, rest, ...args.slice(2)];
}

const TONED = new Set(['success', 'error', 'warning', 'info']);

/**
 * Sonner-compatible facade. Toned calls go to `notify` while the style is 'centered', to sonner otherwise;
 * everything else (`message`, `dismiss`, `custom`, `promise`, …) is sonner's own.
 */
export const toast = new Proxy((...args) => sonnerToast(...args), {
  get(_target, prop) {
    if (TONED.has(prop)) {
      // Rest args: the default path forwards EXACTLY what the caller passed (no extra `undefined` argument).
      return (...args) => (currentStyle === STYLE_CENTERED
        ? notify[prop](...args)
        : sonnerToast[prop](...flattenContent(args)));
    }
    return sonnerToast[prop];
  },
});

/**
 * Notifications that must survive a full page reload (a caller that ends its action with `window.location.reload()`
 * destroys any toast raised just before). `notifyAfterReload` parks the notification in sessionStorage and
 * `flushPendingNotifications` (run once per page load by `useNotificationStyle('centered')`) shows it through
 * `notify` and removes it. Storage can be missing or throw (private mode, quota): then the notification is shown
 * at once, which is the best a reload-less environment can do. Nothing here throws.
 */
export const PENDING_NOTIFICATIONS_KEY = 'sf.pendingNotifications';
export const PENDING_NOTIFICATION_MAX_AGE_MS = 30_000;
// Sonner's Toaster subscribes in an effect that runs after the route's own effects on a fresh page load: wait a
// beat so the first toast is not published before anyone listens.
const FLUSH_DELAY_MS = 300;

function readPending() {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(PENDING_NOTIFICATIONS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function notifyAfterReload(tone, message, { content, duration } = {}) {
  const entry = { tone, message, ...(content !== undefined ? { content } : {}), ...(duration !== undefined ? { duration } : {}), at: Date.now() };
  try {
    window.sessionStorage.setItem(PENDING_NOTIFICATIONS_KEY, JSON.stringify([...readPending(), entry]));
  } catch {
    const opts = { ...(content !== undefined ? { content } : {}), ...(duration !== undefined ? { duration } : {}) };
    (notify[tone] ?? notify.info)(message, opts);
  }
}

/** Shows (once) and removes the parked notifications younger than 30s; returns how many were shown. */
export function flushPendingNotifications(now = Date.now()) {
  const pending = readPending();
  if (pending.length === 0) return 0;
  try { window.sessionStorage.removeItem(PENDING_NOTIFICATIONS_KEY); } catch { /* nothing to remove */ }
  let shown = 0;
  for (const entry of pending) {
    try {
      const fresh = entry && typeof entry.message === 'string' && now - Number(entry.at) <= PENDING_NOTIFICATION_MAX_AGE_MS;
      if (!fresh || typeof notify[entry.tone] !== 'function') continue;
      notify[entry.tone](entry.message, { content: entry.content, duration: entry.duration });
      shown += 1;
    } catch { /* a broken entry must not stop the others */ }
  }
  return shown;
}

/**
 * Sets the notification style while the calling component is mounted and restores the previous one after.
 * With 'centered' it also flushes the notifications parked by `notifyAfterReload` (after the style is on).
 */
export function useNotificationStyle(style) {
  useEffect(() => {
    const previous = currentStyle;
    setNotificationStyle(style);
    const timer = style === STYLE_CENTERED ? setTimeout(flushPendingNotifications, FLUSH_DELAY_MS) : null;
    return () => {
      if (timer) clearTimeout(timer);
      setNotificationStyle(previous);
    };
  }, [style]);
}

export default notify;
