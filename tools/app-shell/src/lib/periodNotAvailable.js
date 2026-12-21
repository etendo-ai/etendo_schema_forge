/**
 * ETP-5577 — the way out of a "period not open" refusal (`messageKeys` `PeriodNotAvailable`).
 *
 * A productive tenant starts with every accounting period never-opened, so its first completion,
 * payment or posting is refused until someone opens the period. While the calendar review is
 * pending, the refusal toast sends the owner to "Revisar calendario contable" (First Steps);
 * anyone else, and everyone afterwards, gets "Ir al calendario": opening a period completes the
 * review, and the Calendar window's own access decides who may open one.
 *
 * The toasts are raised from hooks that may run outside the router, so the app layout, which is
 * inside it, registers the action here.
 */

import { parseCalendarDate } from './dateOnly.js';

export const PERIOD_NOT_AVAILABLE_KEY = 'PeriodNotAvailable';

/**
 * Every identity of the refusal: `PeriodNotValid` is what GL_JOURNAL's trigger raises for the same
 * condition (no open period for the date), with the same way out.
 */
const PERIOD_REFUSAL_KEYS = [PERIOD_NOT_AVAILABLE_KEY, 'PeriodNotValid'];

/** The Calendar window; `/calendar/<yearId>` opens a fiscal year on its Periods tab. */
const CALENDAR_PATH = '/calendar';

let recovery = null;

/**
 * ETP-6876 — the way out of a "document number already used" refusal (`messageKeys`
 * `DifferentDocumentNo`, raised by C_INVOICE_POST): the Document Sequence window, where the next
 * number is fixed. Same registration shape as the period recovery; null (no action offered) when
 * the user cannot open that window.
 */
export const DUPLICATE_DOCUMENT_NO_KEY = 'DifferentDocumentNo';
const DOCUMENT_SEQUENCE_PATH = '/document-sequence';
/** AD window "Document Sequence"; the id `menuAccess` / `useRoleMenu()` lists when the role reaches it. */
export const DOCUMENT_SEQUENCE_WINDOW_ID = '112';

let documentNoRecovery = null;

/** @param {{ labelKey: string, go: () => void } | null} next an action, or null to clear it */
export function setDocumentNoRecovery(next) {
  documentNoRecovery = next;
}

/**
 * Recovery for a duplicate document number. `allowedIds` is `useRoleMenu()`: a Set of the ids the
 * role reaches, `null` when the menu could not be read (the sidebar is then unfiltered, so is this),
 * `undefined` while it is loading (nothing offered yet).
 */
export function documentNoRecoveryFor(allowedIds, navigate) {
  if (allowedIds !== null && !(allowedIds instanceof Set && allowedIds.has(DOCUMENT_SEQUENCE_WINDOW_ID))) {
    return null;
  }
  return { labelKey: 'duplicateDocumentNoOpenSequences', go: () => navigate(DOCUMENT_SEQUENCE_PATH) };
}

/**
 * @param {{ labelKey: string, go: () => void } | null} next an action, or null to clear it
 */
export function setPeriodRecovery(next) {
  recovery = next;
}

/**
 * Recovery for the current tenant, from its calendar review state (`GET calendar-review`):
 * `pending` and `isOwner`, plus whether the account dismissed First Steps. Dismissal is per
 * account and the review per environment, so a dismissed owner (e.g. one who finished the
 * checklist on a demo, then upgraded) cannot reach the review row and goes to Calendar instead.
 */
export function periodRecoveryFor(review, navigate, loadPeriods) {
  if (review?.pending && review.isOwner && !review.firstStepsDismissed) {
    return { labelKey: 'periodNotAvailableReviewCalendar', go: () => navigate('/first-steps') };
  }
  return {
    labelKey: 'periodNotAvailableOpenCalendar',
    go: async (date) => navigate(await calendarPathFor(date, loadPeriods)),
  };
}

/**
 * The fiscal year to open for a refused document dated `date`: the year of the PERIOD that
 * contains it, never a year label. With a July-June calendar, January 2027 belongs to the year
 * that started in July 2026. Calendar when there is no date, no matching period, or the periods
 * cannot be read.
 *
 * @param {Array<{year: string, startingDate: string, endingDate: string}>} periods
 * @param {string|null|undefined} date the document's accounting date (`yyyy-MM-dd...`)
 */
export function calendarPathForDate(periods, date) {
  const day = parseCalendarDate(date);
  if (!day || !Array.isArray(periods)) return CALENDAR_PATH;
  const period = periods.find((candidate) => {
    const start = parseCalendarDate(candidate?.startingDate);
    const end = parseCalendarDate(candidate?.endingDate);
    return start && end && start <= day && day <= end;
  });
  return period?.year ? `${CALENDAR_PATH}/${period.year}` : CALENDAR_PATH;
}

async function calendarPathFor(date, loadPeriods) {
  if (!date || !loadPeriods) return CALENDAR_PATH;
  try {
    return calendarPathForDate(await loadPeriods(), date);
  } catch {
    return CALENDAR_PATH;
  }
}

/**
 * The date the period check of a document reads: the accounting date of invoices and goods
 * movements, the movement date of inventories and internal movements, the date of payments.
 */
export function documentPeriodDate(record) {
  return record?.accountingDate ?? record?.movementDate ?? record?.paymentDate ?? null;
}

/**
 * Extra sonner options for a refusal toast: the recovery action when the refusal is
 * keyed `PeriodNotAvailable` (or `PeriodNotValid`), or `DifferentDocumentNo` (ETP-6876), nothing
 * otherwise.
 *
 * @param {string[]|undefined} messageKeys the refusal's identity (`extractBackendMessageKeys`)
 * @param {(key: string) => string} ui the UI translator
 * @param {{ date?: string|null }} [context] the refused document's date (`documentPeriodDate`),
 *   so "Ir al calendario" opens the fiscal year it belongs to
 */
export function periodNotAvailableToastOptions(messageKeys, ui, context = {}) {
  // ETP-6876: the duplicate document number refusal has its own action, same toast shape.
  if (documentNoRecovery && messageKeys?.includes(DUPLICATE_DOCUMENT_NO_KEY)) {
    const { go: goToSequences } = documentNoRecovery;
    // `className` stacks the button under the long text (index.css, .toast-stacked-action).
    return { className: 'toast-stacked-action', action: { label: ui(documentNoRecovery.labelKey), onClick: () => goToSequences() } };
  }
  if (!recovery || !PERIOD_REFUSAL_KEYS.some((key) => messageKeys?.includes(key))) return {};
  const { go } = recovery;
  return { action: { label: ui(recovery.labelKey), onClick: () => go(context.date) } };
}
