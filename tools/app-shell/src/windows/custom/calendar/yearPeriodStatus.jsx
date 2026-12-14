import { useUI } from '@/i18n';
import { StatusTag } from '@/components/ui/status-tag';
import { resolveStatusTone } from '@/lib/statusToneOverride.js';

/**
 * ETP-5592 CP-1 — a fiscal year's status from its periods: the stored computed column
 * `C_Year.EM_Etgo_Period_Status` (com.etendoerp.go, `etgoPeriodStatus`), core list N/O/C/P/M.
 * One definition for the list column, the list's status dropdown and the header pill.
 * Colours as designed for the list (they differ from the period scale in the Períodos tab, a
 * known Figma inconsistency): not opened grey, open green, closed yellow, permanently closed red.
 * `M` (some periods differ) only exists on tenants from before the current onboarding: a
 * neutral "Mixto", with no design of its own.
 */
export const YEAR_PERIOD_STATUS_LABELS = {
  N: 'calendarYearStatusAllNeverOpened',
  O: 'calendarYearStatusAllOpened',
  C: 'calendarYearStatusAllClosed',
  P: 'calendarYearStatusAllPermanentlyClosed',
  M: 'calendarPeriodStatusMixed',
};

/**
 * Whether Close Year ran for the year: the stored `etgoIsClosed` (C_Year.EM_Etgo_Is_Closed, kept
 * from core's AD_Org_Closing). Accepts the boolean NEO sends and the raw 'Y'.
 */
export function isYearClosed(year) {
  const v = year?.etgoIsClosed;
  return v === true || v === 'Y';
}

/** Window event the Períodos tab fires after an open/close changed a year's periods ({ yearId }). */
export const YEAR_PERIODS_CHANGED_EVENT = 'calendar:yearPeriodsChanged';

export const YEAR_PERIOD_STATUS_VARIANTS = { N: 'neutral', O: 'green', C: 'yellow', P: 'red', M: 'neutral' };

/** The status as the list cell renders it (same StatusTag and tone), for the header pill. */
export function YearPeriodStatusTag({ status }) {
  const ui = useUI();
  if (!status) return null;
  const key = YEAR_PERIOD_STATUS_LABELS[status];
  return (
    <StatusTag
      status={status}
      label={key ? ui(key) : status}
      tone={resolveStatusTone(status, YEAR_PERIOD_STATUS_VARIANTS)}
      data-testid={`year-period-status-${status}`} />
  );
}
