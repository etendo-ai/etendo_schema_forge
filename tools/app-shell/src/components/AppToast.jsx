import { CheckIcon, InfoIcon, WarningIcon, XCircleIcon, XIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';

/**
 * ETP-6516 — the design-system «Alert» (Figma, Type: Inline, Dismissible) used as a notification: a strip that hugs
 * its content (417px minimum, viewport - 32px maximum) with a 2px accent on the left, a tone icon, ONE line of text
 * (a title, optionally followed by a content part) and a dismiss ✕. Colours are the same status
 * tokens as InfoBanner / StatusTag (no hard-coded values). Meant to be handed to sonner's `toast.custom` through
 * `lib/notify.jsx`; it can also be rendered on its own.
 *
 * Props:
 *  - tone:      'success' (default) | 'error' | 'warning' | 'info'
 *  - message:   the text, or the TITLE when `content` is given (already translated)
 *  - content:   optional second part, same line after the title, regular weight (title is 600)
 *  - onDismiss: called by the ✕
 *  - testId:    data-testid of the root (default 'app-toast')
 *
 * Accessibility: `role="status"` for success / info, `role="alert"` for error / warning; the ✕ is named with the
 * `dismiss` i18n key.
 */
const TONES = {
  success: {
    icon: () => CheckIcon,
    role: 'status',
    container: 'border-status-success-border bg-status-success',
    text: 'text-status-success-foreground',
    dismiss: 'text-status-success-foreground hover:bg-status-success-border/20',
  },
  warning: {
    icon: () => WarningIcon,
    role: 'alert',
    container: 'border-status-warning-border bg-status-warning',
    text: 'text-status-warning-foreground',
    dismiss: 'text-status-warning-foreground hover:bg-status-warning-border/20',
  },
  error: {
    icon: () => XCircleIcon,
    role: 'alert',
    container: 'border-destructive bg-destructive/10',
    text: 'text-destructive',
    dismiss: 'text-destructive hover:bg-destructive/10',
  },
  info: {
    icon: () => InfoIcon,
    role: 'status',
    container: 'border-status-info-border bg-status-info',
    text: 'text-status-info-foreground',
    dismiss: 'text-status-info-foreground hover:bg-status-info-border/20',
  },
};

export const APP_TOAST_WIDTH_PX = 417;

export function AppToast({ tone = 'success', message, content, onDismiss, testId = 'app-toast' }) {
  const ui = useUI();
  const t = TONES[tone] ?? TONES.success;
  // Resolved at render time (the `() => Icon` thunks above): importing `lib/notify.jsx`, which every shared
  // toast caller does, must not touch the icon exports of a test that stubs `@phosphor-icons/react`.
  const Icon = t.icon();
  return (
    <div
      role={t.role}
      data-tone={tone}
      data-testid={testId}
      className={`flex items-center rounded-[0_8px_8px_0] border-l-2 px-2 py-3 shadow-md ${t.container}`}
      style={{ width: 'fit-content', minWidth: APP_TOAST_WIDTH_PX, maxWidth: 'calc(100vw - 32px)' }}
    >
      <span className="flex shrink-0 items-center px-1">
        <Icon className={`h-5 w-5 ${t.text}`} aria-hidden="true" data-testid="app-toast-icon" />
      </span>
      {/* One <p>: the whole text (title + content) is announced as a single status message. Never wraps; past the
          maximum width it is cut with an ellipsis and the full text stays in the title attribute. */}
      <p
        className={`m-0 min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap px-1 text-sm leading-6 ${t.text}`}
        title={content ? `${message} ${content}` : message}
        data-testid="app-toast-message"
      >
        <span className={content ? 'font-semibold' : 'font-medium'} data-testid="app-toast-title">{message}</span>
        {content ? <>{' '}<span className="font-normal" data-testid="app-toast-content">{content}</span></> : null}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={ui('dismiss')}
        data-testid="app-toast-dismiss"
        className={`shrink-0 rounded-full p-1 transition-colors ${t.dismiss}`}
      >
        <XIcon className="h-4 w-4" aria-hidden="true" data-testid="AppToast__dismissIcon" />
      </button>
    </div>
  );
}

export default AppToast;
