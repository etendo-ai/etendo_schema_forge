import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  CircleNotchIcon,
  CopyIcon,
  DotsThreeVerticalIcon,
  PencilSimpleIcon,
  EnvelopeSimpleIcon,
  TrashIcon,
} from '@phosphor-icons/react';
// ETP-5600 — Figma "Sticky Acciones": edit, copy, mail, kebab and trash on the 20x20 frame.
// ETP-6155 — all Phosphor (regular), the one icon family of the app.
import { useUI } from '@/i18n';
import { useDocumentAction } from '@/hooks/useDocumentAction';
import { useNeoAction } from '@/hooks/useNeoAction';
import { isDeleteVisibleForRecord, evalRowVisibleWhen } from '@/utils/recordActions.js';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import { filterPostingActions } from '@/lib/capabilityVisibility.js';
import { ROW_ACTION_BUTTON_NEUTRAL, ROW_ACTION_BUTTON_DESTRUCTIVE, ROW_STICKY_ACTIONS } from './rowVisuals.js';

// Resolves whether an action should render, given its actionsConfig entry
// (decisions.json → window.rowQuickActions.actions.<key>) and an optional fallback
// visibleWhen expression (e.g. a menuAction descriptor's own `.visibleWhen`).
//
// `show: false` is checked FIRST and short-circuits to hidden regardless of
// `visibleWhen` — this is the documented contract (docs/decisions-reference.md,
// "Row Quick Actions"): "`false` removes it from both the fixed buttons and the
// kebab." `true`, the process-promotion strings `'fixed'`/`'kebab'`, and an absent
// `show` all fall through unchanged to the existing visibleWhen evaluation
// (defaults to visible when no expression is set).
function isActionVisible(config, fallbackVisibleWhen, row) {
  if (config?.show === false) return false;
  return evalRowVisibleWhen(config?.visibleWhen ?? fallbackVisibleWhen, row);
}

const stop = (e) => { e.stopPropagation(); };

const hasSubmenu = (action) => Array.isArray(action.submenu) && action.submenu.length > 0;

// The kebab entry whose `submenu` is open (matched by its key, else its index), or null.
function findOpenSubmenuAction(actions, openSubmenu) {
  if (openSubmenu == null) return null;
  return actions.find((a, i) => hasSubmenu(a) && (a.key ?? String(i)) === openSubmenu) ?? null;
}

// Accessible name of the open submenu: its declared title, else the entry's own label.
function getSubmenuGroupLabel(action, ui) {
  if (action.submenuTitleKey) return ui(action.submenuTitleKey);
  if (action.label != null) return action.label;
  return action.labelKey ? ui(action.labelKey) : undefined;
}

// Index reached by an arrow key from `idx`, wrapping at both ends.
function nextSubmenuIndex(key, idx, count) {
  if (key === 'ArrowDown') return (idx + 1) % count;
  return idx <= 0 ? count - 1 : idx - 1;
}

// Keyboard handling of the open submenu: Esc/ArrowLeft go back, ArrowUp/ArrowDown move the focus.
function handleSubmenuKeyDown(e, menuRoot, closeSubmenu) {
  if (e.key === 'Escape' || e.key === 'ArrowLeft') {
    e.preventDefault();
    e.stopPropagation();
    closeSubmenu();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const items = Array.from(menuRoot?.querySelectorAll('[role="menuitemradio"]:not([disabled])') ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement);
    items[nextSubmenuIndex(e.key, idx, items.length)].focus();
  }
}

// Focus follows the view: first enabled item (else «Back») when drilling in, the entry that opened
// it when going back.
function useSubmenuFocus(menuRef, showMenu, activeSubKey, menuPos) {
  const lastSubKeyRef = useRef(null);
  useEffect(() => {
    if (!showMenu) { lastSubKeyRef.current = null; return; }
    const root = menuRef.current;
    if (!root) return;
    if (activeSubKey) {
      lastSubKeyRef.current = activeSubKey;
      (root.querySelector('[role="menuitemradio"]:not([disabled])') ?? root.querySelector('[data-testid^="submenu-back-"]'))?.focus();
    } else if (lastSubKeyRef.current) {
      root.querySelector(`[data-submenu-trigger="${lastSubKeyRef.current}"]`)?.focus();
      lastSubKeyRef.current = null;
    }
  }, [menuRef, activeSubKey, showMenu, menuPos]);
}

// Close popover on outside click. The menu is portaled to <body>, so a click
// outside the trigger AND outside the menu closes it.
function useCloseOnOutsideClick(showMenu, moreRef, menuRef, setShowMenu) {
  useEffect(() => {
    if (!showMenu) return;
    const onClick = (e) => {
      const insideTrigger = moreRef.current && moreRef.current.contains(e.target);
      const insideMenu = menuRef.current && menuRef.current.contains(e.target);
      if (!insideTrigger && !insideMenu) setShowMenu(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [showMenu, moreRef, menuRef, setShowMenu]);
}

// Recompute portal anchor position when the menu opens (and on scroll/resize
// so it tracks the trigger). Cheap rect read; only active while open.
function useMenuAnchorPosition(showMenu, moreRef, setMenuPos) {
  useEffect(() => {
    if (!showMenu) return;
    const update = () => {
      const btn = moreRef.current?.querySelector('button');
      const r = (btn || moreRef.current)?.getBoundingClientRect();
      if (r) setMenuPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [showMenu, moreRef, setMenuPos]);
}

// Runs one kebab entry: a document action (with its optional pre-guard), a declarative NEO action or
// the entry's own onClick. Failures propagate to the caller, which reports them to the host.
async function runMenuAction(action, ctx) {
  const { row, windowName, apiBaseUrl, token, ui, docAction, neoAction, onMenuActionExecuted } = ctx;
  if (action.documentAction) {
    // ETP-5745 QA follow-up — an OPTIONAL per-action guard: a row whose document action
    // is already known to be refused (e.g. invoice reactivation blocked by
    // InvoiceReactivationGuard, com.etendoerp.go) is answered here, without a round trip.
    // Since ETP-5684 the server un-posts inside the reactivation, after that same guard,
    // so the guard no longer protects the accounting, only the message. The name is
    // kept for its callers. Generic here on purpose: this component stays
    // domain-agnostic, the actual check is supplied by the window
    // (`buildInvoiceRowQuickActions`'s `reactivateRowFilter`, useInvoiceWindow.js).
    if (typeof action.preUnpostGuard === 'function') {
      const guardResult = await action.preUnpostGuard(row, action.documentAction, ui);
      if (guardResult !== true) {
        onMenuActionExecuted?.(action, { success: false, message: guardResult });
        return;
      }
    }
    // ETP-5684 — reactivating a posted document un-posts it on the server, inside the RE.
    const result = await docAction.execute(row?.id, action.documentAction);
    onMenuActionExecuted?.(action, result, row);
    return;
  }
  if (action.neoAction) {
    // ETP-5414 — `neoActionName` is an OPTIONAL override of the literal wire action
    // name, defaulting to `neoAction` itself. Mirrors `BulkDocumentAction.jsx`'s own
    // `wireActionName = actions.find(...)?.neoActionName ?? selectedAction`: a window
    // can label a kebab entry however it wants (`key`/`labelKey`) for UI purposes while
    // still hitting a specific real button/process via `neoActionName`. Amortización's
    // "Confirmar"/"Reactivar" don't strictly need this split at the ROW level (each
    // kebab entry is independent, unlike the bulk dropdown's single shared
    // `selectedAction`), but the field exists for the same reason and the same shape as
    // the bulk one, so a future caller with an actual per-row naming collision doesn't
    // have to reinvent it. Every existing caller (none of which set `neoActionName`)
    // is unaffected: `wireActionName === action.neoAction`, unchanged.
    const wireActionName = action.neoActionName ?? action.neoAction;
    const result = await neoAction.execute(row?.id, wireActionName);
    onMenuActionExecuted?.(action, result, row);
    return;
  }
  if (action.onClick) {
    const result = await action.onClick({ row, windowName, apiBaseUrl, token });
    onMenuActionExecuted?.(action, result, row);
    return;
  }
  // columnName-based AD process buttons require the detail-page hook (handleProcess)
  // and therefore can't be executed from the list. Fall through silently — the user
  // can open the detail to run it.
}

// One icon button of the row's action strip: the glyph, or a spinner while its action is in flight.
function QuickActionIconButton({ testId, label, className, busy, onClick, icon }) {
  return (
    <button
      type="button"
      onClick={(e) => { stop(e); onClick(); }}
      disabled={!!busy}
      className={[className, busy ? 'opacity-60 cursor-wait' : ''].filter(Boolean).join(' ')}
      aria-label={label}
      title={label}
      data-testid={testId}
    >
      {busy ? <CircleNotchIcon className="h-5 w-5 animate-spin" data-testid="Loader2__ec6673" /> : icon}
    </button>
  );
}

// In-place drill-in view of a kebab `submenu` entry (ETP-6516): «‹ Back», an optional muted title and
// the items, the `selected` one checked.
function SubmenuPanel({ action, subKey, ui, onKeyDown, onBack, onItemClick }) {
  return (
    <div
      role="group"
      aria-label={getSubmenuGroupLabel(action, ui)}
      data-testid={`submenu-${subKey}`}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        data-testid={`submenu-back-${subKey}`}
        onClick={(e) => { stop(e); onBack(); }}
        className="w-full text-left px-3 py-1.5 text-sm leading-6 transition-colors flex items-center gap-2 text-foreground hover:bg-secondary border-b border-border mb-1"
      >
        <CaretLeftIcon className="h-4 w-4 flex-shrink-0 text-[hsl(var(--text-disabled))]" aria-hidden="true" data-testid="ChevronLeft__ec6673" />
        <span>{ui('back')}</span>
      </button>
      {action.submenuTitleKey && (
        <div className="px-3 pt-1.5 pb-1 text-xs leading-5 text-[hsl(var(--text-disabled))]" data-testid={`submenu-title-${subKey}`}>
          {ui(action.submenuTitleKey)}
        </div>
      )}
      {action.submenu.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitemradio"
          aria-checked={item.selected === true}
          disabled={item.disabled === true}
          aria-disabled={item.disabled === true}
          data-testid={`submenu-action-${subKey}-${item.key}`}
          onClick={(e) => {
            stop(e);
            if (item.disabled) return;
            onItemClick(item);
          }}
          className={[
            'w-full text-left px-3 py-1.5 text-sm leading-6 transition-colors flex items-center gap-2',
            item.disabled ? 'cursor-not-allowed' : 'hover:bg-secondary',
            item.disabled && !item.selected ? 'opacity-50' : '',
          ].filter(Boolean).join(' ')}
        >
          <span className="flex-1">{item.content ?? (item.labelKey ? ui(item.labelKey) : item.label)}</span>
          {item.selected === true && (
            <CheckIcon className="h-4 w-4 flex-shrink-0 text-[hsl(var(--primary))]" aria-hidden="true" data-testid="submenu-check" />
          )}
        </button>
      ))}
    </div>
  );
}

// One entry of the kebab menu: a drill-in row when it carries a `submenu`, else a runnable action.
function KebabMenuItem({ action, index, inFlight, busy, onOpenSubmenu, onRun, ui }) {
  const ActionIcon = action.icon;
  const label = action.labelKey ? ui(action.labelKey) : action.label;
  if (hasSubmenu(action)) {
    const subKey = action.key ?? String(index);
    return (
      <button
        type="button"
        data-testid={`menu-action-${subKey}`}
        data-submenu-trigger={subKey}
        aria-haspopup="menu"
        aria-expanded="false"
        onClick={(e) => { stop(e); onOpenSubmenu(subKey); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); onOpenSubmenu(subKey); }
        }}
        className="w-full text-left px-3 py-1.5 text-sm leading-6 transition-colors flex items-center gap-2 text-foreground hover:bg-secondary"
      >
        {ActionIcon && (
          <ActionIcon
            className="h-4 w-4 flex-shrink-0"
            style={{ color: 'hsl(var(--text-disabled))' }}
            data-testid="ActionIcon__ec6673" />
        )}
        <span className="flex-1">{label}</span>
        <CaretRightIcon className="h-4 w-4 flex-shrink-0 text-[hsl(var(--text-disabled))]" aria-hidden="true" data-testid="ChevronRight__ec6673" />
      </button>
    );
  }
  const inFlightKey = `menu:${action.key ?? action.label ?? 'unknown'}`;
  const pending = !!inFlight[inFlightKey];
  return (
    <button
      type="button"
      data-testid={`menu-action-${action.key ?? index}`}
      disabled={pending || busy}
      onClick={(e) => { stop(e); onRun(action); }}
      className={[
        'w-full text-left px-3 py-1.5 text-sm leading-6 transition-colors flex items-center gap-2',
        action.destructive ? 'text-destructive hover:bg-destructive hover:text-destructive-foreground' : 'text-foreground hover:bg-secondary',
        (pending || busy) ? 'opacity-50 cursor-not-allowed' : '',
      ].filter(Boolean).join(' ')}
    >
      {pending ? (
        <CircleNotchIcon
          className="h-4 w-4 flex-shrink-0 animate-spin"
          data-testid="Loader2__ec6673" />
      ) : ActionIcon && (
        <ActionIcon
          className="h-4 w-4 flex-shrink-0"
          style={{ color: action.destructive ? undefined : 'hsl(var(--text-disabled))' }}
          data-testid="ActionIcon__ec6673" />
      )}
      <span>{label}</span>
    </button>
  );
}

/**
 * RowQuickActions — hover-revealed action icons overlaid at the end of a list row.
 *
 * Fixed icon order (current implementation — ETP-3504):
 *   1. Edit            — always shown, navigates to detail page
 *   2. Clone           — always shown, duplicates the row (server clone if available, else client-side)
 *   3. Email/Send      — only when documentPreview is configured for the window
 *   4. More (kebab)    — popover containing every menuActions[] item from the window config
 *   5. Delete          — respects the same hideDeleteWhenComplete + statusField gate as DetailView
 *
 * A `menuActions` entry may carry a `submenu` (ETP-6247): `[{ key, label | labelKey, content?, selected?, disabled?, onClick }]`.
 * The entry then renders as a row with a chevron; opening it (click, Enter or ArrowRight) REPLACES the
 * menu content in place (ETP-6516) with «‹ Back», an optional muted title (`submenuTitleKey`, an i18n key; none declared = no title row) and the items (the list is a `role="group"` labelled with that title or the entry label); the
 * `selected` one carries a check + aria-checked. Esc/ArrowLeft/«Back» return. It runs nothing itself. `content` is an optional node drawn in place of the text (e.g. a
 * status chip); a `disabled` item is dimmed and not clickable (it stays listed, never hidden). A click
 * closes the kebab and calls `item.onClick({ row, windowName, apiBaseUrl, token })`. Entries without
 * `submenu` are unchanged.
 *
 * `menuActions` entries with a `neoAction` field (ETP-5414) support two optional siblings:
 *   - `neoActionName` — overrides the literal wire action name sent to
 *     `POST {apiBaseUrl}/{entity}/{id}/action/{name}`, defaulting to `neoAction` itself.
 * `menuActions` itself, and the function form's return value, MUST be synchronous — it is
 * read directly (`typeof menuActions === 'function' ? menuActions({row,...}) : menuActions`)
 * with no `await` anywhere in the render path. An action whose ELIGIBILITY needs an async
 * check (e.g. a per-row field fetch) cannot express that as `visible`; it has to do the
 * check inside its own `onClick` instead (see amortización's `confirm` entry for the
 * pattern) and decide there whether to proceed or show an error.
 *
 * Per-button in-flight state (plan §2.6): each canonical button and kebab item tracks its own
 * pending Promise locally via `inFlight[key]`. While pending, that button is disabled and shows
 * a spinner; the rest of the row remains interactive. Rows are independent of each other.
 *
 * `visibleWhen` predicate (plan §2.3): an optional Etendo-style display-logic expression on each
 * action descriptor (canonical or kebab). Evaluated via `evalRowVisibleWhen()` from
 * `@/utils/recordActions.js` (same matcher as DetailView's `evalDisplayLogicRaw`). ANDed with the
 * existing edit-view visibility (delete gate, `documentPreview`, `action.visible`).
 *
 * This component is always absolutely positioned (see the className comment
 * below for why), inside a `<td>` DataTable always renders at this window's
 * own full reserved width and `position: sticky; right: 0` (ETP-5268 —
 * quickActionsColumnStyle/quickActionsColumnClassName). That sticky cell —
 * not this component — is what makes the pill appear to float over trailing
 * columns while there's more to scroll, and settle into normal flow once the
 * user reaches the true end: a pure CSS "frozen last column" effect, so the
 * pill's own positioning here never has to know or care which of those two
 * states it's currently in.
 *
 * NOTE: this component is generic — every prop is optional and gates behavior
 * gracefully. It is safe to mount on every list row regardless of window config.
 *
 * `readOnly` (window.readOnly): when true, the mutating actions (Edit, Clone, Delete)
 * are hidden so a view-only window (e.g. Conversion Rates in GO) cannot be edited from
 * the list. Row click still navigates to the read-only detail.
 */
export default function RowQuickActions({
  row,
  windowName,
  entity = 'header',
  apiBaseUrl,
  token,
  // Window config — all optional
  documentPreview = null,
  // ETP-3914 — Send/Download envelope gate. Resolved upstream from
  // `decisions.json → window.sendDocument` with eligibility heuristic
  // (header has documentNo). Shape: `{ enabled: bool, allowEmail: bool }`.
  // When the prop is absent we fall back to the legacy `documentPreview` gate
  // so existing custom callers (sales-invoice, purchase-invoice) keep working
  // until they migrate.
  sendDocument = null,
  // Either a static array of MenuAction descriptors OR a function
  // ({ row, status }) => MenuAction[] — same shape DetailView accepts, so the
  // row kebab can mirror the detail kebab's per-state visibility logic.
  menuActions = [],
  hideDeleteWhenComplete = false,
  // Unconditional Delete-button opt-out — set from decisions.json → window.hideDeleteButton
  // (threaded through DataTable's `rowQuickActions.hideDeleteButton`). Unlike
  // `hideDeleteWhenComplete`, this does not depend on record status: when true, the
  // Delete icon never renders for any row in this window, mirroring DetailView's toolbar.
  // Defaults to false → identical to pre-feature behavior when unset.
  hideDeleteButton = false,
  statusField = null,
  // Handlers (host-controlled to keep this component decoupled from routing/modals)
  onEdit,
  onClone,
  onEmail,
  onDelete,
  onMenuActionExecuted, // (action, result, row) — host can refresh after execution
  // Optional per-action config from decisions.json → window.rowQuickActions.actions.
  // Shape: { edit: { show: true, visibleWhen?: string }, duplicate: ..., email: ..., delete: ...,
  //          <processKey>: { show: 'fixed'|'kebab'|false, visibleWhen?: string } }
  // `show === false` unconditionally hides the action (checked before `visibleWhen`, see
  // `isActionVisible`); any other `show` value (`true`, absent, or the process-promotion
  // strings `'fixed'`/`'kebab'` — the latter not yet implemented as a fixed-slot promotion,
  // it currently just falls through to the kebab like any other menuAction) falls through to
  // `visibleWhen`. This is layered on top of, not a replacement for, the existing per-canonical-
  // button gates derived from other props (documentPreview, statusField, hideDeleteWhenComplete).
  actionsConfig = null,
  // View-only window (decisions.json → window.readOnly, threaded via ListView →
  // DataTable). When true the write actions (Edit, Clone, Delete) are suppressed so
  // a GO tenant cannot mutate the record from the list; row click still opens the
  // read-only detail for viewing. Email/Send and kebab menu actions stay gated by
  // their own config; under the runtime Solo-Lectura tier ListView disables the
  // Email gate upstream (ETP-5205), because sending writes (mail + PDF
  // attachment). Defaults to false → unchanged.
  readOnly = false,
}) {
  const ui = useUI();
  const [showMenu, setShowMenu] = useState(false);
  // Key of the kebab entry whose `submenu` is open (one at a time); reset whenever the kebab closes.
  const [openSubmenu, setOpenSubmenu] = useState(null);
  const capabilities = useCapabilitiesSafe();
  const [menuPos, setMenuPos] = useState(null);
  const [inFlight, setInFlight] = useState({});
  const moreRef = useRef(null);
  const menuRef = useRef(null);
  const docAction = useDocumentAction({ apiBaseUrl, entity, token });
  // ETP-4298 — declarative NEO action endpoint (e.g. post/unpost). `apiBaseUrl`
  // is already scoped to the spec; entity segment mirrors useDocumentAction.
  const neoAction = useNeoAction({ specName: windowName, entityName: entity, apiBaseUrl, token });

  // Visibility lookup for a given canonical action key (edit/duplicate/email/delete).
  // Honors `actionsConfig[key].show === false` (unconditional hide) before falling back
  // to `visibleWhen` (`true` when no expression set). See `isActionVisible` above.
  const passesVisibleWhen = useCallback((key) => (
    isActionVisible(actionsConfig?.[key], undefined, row)
  ), [actionsConfig, row]);

  // Wrap a handler so we track in-flight state per button. Idempotent: if already in-flight
  // for that key, we ignore the click (no double-submit).
  const runWithInFlight = useCallback((key, fn) => async (...args) => {
    if (inFlight[key]) return undefined;
    setInFlight(prev => ({ ...prev, [key]: true }));
    try {
      return await fn?.(...args);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`Quick action '${key}' failed:`, err);
      return undefined;
    } finally {
      setInFlight(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }, [inFlight]);

  useCloseOnOutsideClick(showMenu, moreRef, menuRef, setShowMenu);
  useMenuAnchorPosition(showMenu, moreRef, setMenuPos);

  // Same gate as DetailView's edit toolbar — centralized in utils/recordActions.js.
  // `hideDeleteButton` short-circuits before the status-based gate: it's an
  // unconditional opt-out, not a conditional one.
  const showDelete = !readOnly && !hideDeleteButton && isDeleteVisibleForRecord({
    record: row,
    statusField,
    hideDeleteWhenComplete,
    hideDeleteButton,
  });

  useEffect(() => { if (!showMenu) setOpenSubmenu(null); }, [showMenu]);

  const resolvedMenuActions = typeof menuActions === 'function'
    ? menuActions({ row, data: row, status: statusField ? row?.[statusField] : undefined })
    : menuActions;
  // ETP-5684: a role without "Show Accounting Fields" sees no post/unpost action.
  const visibleMenuActions = filterPostingActions(Array.isArray(resolvedMenuActions) ? resolvedMenuActions : [], capabilities)
    .filter(a => a && a.visible !== false)
    // Prefer the per-key override in actionsConfig (decisions.json) — including its
    // `show: false` hide — fall back to the visibleWhen possibly attached to the
    // menuAction descriptor itself.
    .filter(a => isActionVisible(actionsConfig?.[a.key], a.visibleWhen, row));

  // In-place drill-in (Figma, ETP-6516): opening a `submenu` entry REPLACES the menu content with
  // «‹ Back», a muted title and the items (the current one checked), instead of a side flyout.
  const activeSubmenuAction = findOpenSubmenuAction(visibleMenuActions, openSubmenu);
  const activeSubKey = activeSubmenuAction ? openSubmenu : null;
  const closeSubmenu = () => setOpenSubmenu(null);
  const onSubmenuKeyDown = (e) => handleSubmenuKeyDown(e, menuRef.current, closeSubmenu);
  const handleSubmenuItemClick = (item) => {
    setShowMenu(false);
    item.onClick?.({ row, windowName, apiBaseUrl, token });
  };
  useSubmenuFocus(menuRef, showMenu, activeSubKey, menuPos);

  // ETP-5600 — Figma "Fila Contactos / Hover" buttons: sm 32x32, Round, Tertiary, 20px icon,
  // 200ms ease-in. No fill at rest. Neutral icons stay #828FA3 (gray/400) in every state and
  // hover only adds the #121217 @ 5% overlay; delete stays #D50B3E and hovers to the light
  // destructive tint (--status-destructive-bg), never a solid red fill. Focus-visible draws the
  // two-ring halo (2px white gap + 4px ink / pink-500) on a white fill. Supersedes ETP-3504.
  // The class strings live in rowVisuals.js, shared with the document-line action strip.
  const neutralBtnCls = ROW_ACTION_BUTTON_NEUTRAL;
  const dangerBtnCls = ROW_ACTION_BUTTON_DESTRUCTIVE;

  const handleMenuActionClick = useCallback(async (action) => {
    setShowMenu(false);
    const key = `menu:${action.key ?? action.label ?? 'unknown'}`;
    if (inFlight[key]) return;
    setInFlight(prev => ({ ...prev, [key]: true }));
    try {
      await runMenuAction(action, {
        row, windowName, apiBaseUrl, token, ui, docAction, neoAction, onMenuActionExecuted,
      });
    } catch (err) {
      // Surface failures via console; toast/snackbar is the host's responsibility.
      // eslint-disable-next-line no-console
      console.error('Quick action failed:', err);
      // ETP-5378 — useDocumentAction THROWS on failure (useNeoAction resolves to
      // {success:false} instead), so without this the host never heard about a failed
      // documentAction row action and the user saw nothing at all. Hand it the same
      // {success:false, message} shape the neoAction path already delivers.
      // ETP-5577 — and its identity plus the row, so a period refusal can offer the calendar.
      onMenuActionExecuted?.(action, {
        success: false, message: err?.message, messageKeys: err?.messageKeys,
      }, row);
    } finally {
      setInFlight(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }, [docAction, neoAction, row, windowName, apiBaseUrl, token, onMenuActionExecuted, inFlight, ui]);

  return (
    <div
      // Always absolutely positioned — this MUST stay out of normal flow:
      // regardless of hover state (only `opacity` toggles), so in-flow it
      // would inflate every row's height to fit these 32-40px icon buttons
      // even while invisible — that regression shipped and was caught by
      // hand on /contacts before being reverted here. `inset-y-0 h-full`
      // (rather than a fixed `h-10` centered via `top-1/2 -translate-y-1/2`)
      // sizes it to the enclosing <td>'s own full height instead of a
      // shorter fixed height floating inside it.
      //
      // ETP-5268 follow-up — "las acciones no deberian estar en la columna,
      // si no que siempre tiene que estar al hacer hover": the reserved
      // column width/space stays (DataTable's own quickActionsColumnStyle is
      // untouched), but the icons themselves are hover-only again —
      // `opacity-0 group-hover/row:opacity-100`, no transition class, so the
      // toggle is instant ("sacale la transicion... que sea 100% rapido").
      // Independent of the cell's own `group-hover/row:sticky` (this div
      // stays `position: absolute` either way, so hiding it at rest never
      // reintroduces the row-height regression above).
      //
      // ETP-5268 follow-up — "no forma parte de una columna ... va con la
      // pantalla": DataTable's quick-actions column used to be
      // UNCONDITIONALLY `sticky right-0`, floating over whatever real
      // column was scrolled underneath any time there was overflow — live-
      // verified overlapping far more of the neighboring column than was
      // ever genuinely hidden. The column now sits in plain, normal table
      // flow by default, and only becomes sticky WHILE the row is hovered
      // (`group-hover/row:sticky` — see DataTable's quickActionsColumnClassName),
      // and even then CSS sticky positioning is a no-op once the column is
      // already fully in view — so it only ever floats/covers when there's
      // genuinely still something to reach ("al hacer hover y no verse la
      // ultima columna que se vea el stick de botones como estaba antes").
      //
      // ETP-5268 follow-up — "se nota como una diferencia en los colores":
      // this pill used to carry its OWN background (`bg-card` at rest,
      // `group-hover/row:bg-muted` on hover) — matching the row's hover
      // color in NAME, but not in actual pixels: the row's own hover tint
      // is the translucent `hover:bg-muted/50` (getRowClassName's default
      // `tint` style), a visibly LIGHTER gray than the same token at full
      // opacity. Since this pill is narrower than the cell's own reserved
      // width, that mismatch painted as a seam INSIDE one cell — solid gray
      // under the icons, lighter translucent gray in the gutter beside them
      // — live-verified.
      //
      // ETP-5600 (QA pass 2) — this div IS the Figma "Sticky Acciones" layer and
      // carries the masking background again, now as the Figma gradient
      // (transparent -> `--row-hover-bg` at 10.58%), exactly as wide as its cell, which
      // DataTable reserves at no less than QUICK_ACTIONS_MIN_BAND_PX (ROW_STICKY_ACTIONS
      // in rowVisuals.js), so it never reaches past the cell. The `<td>`
      // paints nothing: its own gradient left a visible seam at the cell's left
      // edge. Same colour end as before, so the gutter and the icons still match.
      className={ROW_STICKY_ACTIONS}
      data-testid="row-quick-actions"
      onClick={stop}
    >
      {/* Edit — suppressed on read-only windows (row click still opens the view). */}
      {!readOnly && passesVisibleWhen('edit') && (
        <QuickActionIconButton
          testId="row-quick-action-edit"
          label={ui('quickAction.edit')}
          className={neutralBtnCls}
          busy={inFlight.edit}
          onClick={() => runWithInFlight('edit', onEdit)(row)}
          icon={<PencilSimpleIcon className="h-5 w-5" data-testid="Pencil__ec6673" />}
          data-testid="QuickActionIconButton__ec6673" />
      )}
      {/* Clone — only when host wires onClone (no generic default exists); never on read-only. */}
      {!readOnly && onClone && passesVisibleWhen('duplicate') && (
        <QuickActionIconButton
          testId="row-quick-action-clone"
          label={ui('quickAction.clone')}
          className={neutralBtnCls}
          busy={inFlight.duplicate}
          onClick={() => runWithInFlight('duplicate', onClone)(row)}
          icon={<CopyIcon className="h-5 w-5" data-testid="Copy__ec6673" />}
          data-testid="QuickActionIconButton__ec6673" />
      )}
      {/* Email — gated by sendDocument.enabled (default true for eligible
          documental windows) with the legacy `documentPreview` truthy as
          fallback for callers that haven't migrated. */}
      {(sendDocument ? sendDocument.enabled !== false : !!documentPreview) && passesVisibleWhen('email') && (
        <QuickActionIconButton
          testId="row-quick-action-email"
          label={ui('quickAction.email')}
          className={neutralBtnCls}
          busy={inFlight.email}
          onClick={() => runWithInFlight('email', onEmail)(row)}
          icon={<EnvelopeSimpleIcon className="h-5 w-5" data-testid="Mail__ec6673" />}
          data-testid="QuickActionIconButton__ec6673" />
      )}
      {/* More — popover with menuActions[] */}
      {visibleMenuActions.length > 0 && (
        <div className="relative" ref={moreRef}>
          <button
            type="button"
            onClick={(e) => { stop(e); setShowMenu(v => !v); }}
            className={neutralBtnCls}
            aria-label={ui('quickAction.more')}
            title={ui('quickAction.more')}
            data-testid="row-quick-action-more"
          >
            <DotsThreeVerticalIcon className="h-5 w-5" data-testid="MoreVertical__ec6673" />
          </button>
          {showMenu && menuPos && createPortal(
            <>
              {/* Invisible backdrop — sits between the table rows and the
                  popover. Because it's portaled to <body> it escapes the per-row
                  stacking context, so rows below cannot paint above it and
                  cannot receive hover (their quick-actions overlay stays
                  hidden). Click bubbles to the mousedown handler above which
                  closes the menu. */}
              <div className="fixed inset-0 z-[60]" aria-hidden="true" />
            <div
              ref={menuRef}
              className="fixed z-[61] bg-card py-2 min-w-[160px] rounded-lg"
              style={{
                top: menuPos.top,
                right: menuPos.right,
                boxShadow:
                  '0px 0px 0px 1px hsl(var(--foreground) / 0.1), 0px 24px 48px hsl(var(--foreground) / 0.03), 0px 10px 18px hsl(var(--foreground) / 0.03), 0px 5px 8px hsl(var(--foreground) / 0.04), 0px 2px 4px hsl(var(--foreground) / 0.04)',
              }}
            >
              {activeSubmenuAction ? (
                <SubmenuPanel
                  action={activeSubmenuAction}
                  subKey={activeSubKey}
                  ui={ui}
                  onKeyDown={onSubmenuKeyDown}
                  onBack={closeSubmenu}
                  onItemClick={handleSubmenuItemClick}
                  data-testid="SubmenuPanel__ec6673" />
              ) : visibleMenuActions.map((action, i) => (
                <KebabMenuItem
                  key={hasSubmenu(action) ? (action.key ?? String(i)) : (action.key || i)}
                  action={action}
                  index={i}
                  inFlight={inFlight}
                  busy={docAction.loading}
                  onOpenSubmenu={setOpenSubmenu}
                  onRun={handleMenuActionClick}
                  ui={ui}
                  data-testid="KebabMenuItem__ec6673" />
              ))}
            </div>
            </>,
            document.body,
          )}
        </div>
      )}
      {/* Delete */}
      {showDelete && passesVisibleWhen('delete') && (
        <QuickActionIconButton
          testId="row-quick-action-delete"
          label={ui('quickAction.delete')}
          className={dangerBtnCls}
          busy={inFlight.delete}
          onClick={() => runWithInFlight('delete', onDelete)(row)}
          icon={<TrashIcon className="h-5 w-5" aria-hidden="true" data-testid="IconicTrashIcon__ec6673" />}
          data-testid="QuickActionIconButton__ec6673" />
      )}
    </div>
  );
}
