import { useEffect } from 'react';
import { useUI } from '@/i18n';
import { Tag } from '@/components/ui/tag';
import { YEAR_PERIODS_CHANGED_EVENT, YearPeriodStatusTag, isYearClosed } from './yearPeriodStatus.jsx';

/**
 * `topbarExtra` slot for the Calendar window's year detail — the left group, next to Cancel,
 * where every document shows its status (ETP-5592). Shows the year's status from its periods
 * (CP-1), read from the record itself (`etgoPeriodStatus`, a stored column): no request of its
 * own. When the Períodos tab opens or closes periods it fires `YEAR_PERIODS_CHANGED_EVENT`, and the
 * record is re-read (`onRefresh`) so the pill follows. Next to it, "Año cerrado" once Close Year
 * ran (`etgoIsClosed`, stored from core's AD_Org_Closing); closing or undoing reloads the page.
 */
export default function YearCloseStatusBadge({ data, onRefresh }) {
  const ui = useUI();
  const yearId = data?.id;
  useEffect(() => {
    if (!yearId) return undefined;
    function onPeriodsChanged(e) {
      if (String(e?.detail?.yearId) === String(yearId)) onRefresh?.();
    }
    window.addEventListener(YEAR_PERIODS_CHANGED_EVENT, onPeriodsChanged);
    return () => window.removeEventListener(YEAR_PERIODS_CHANGED_EVENT, onPeriodsChanged);
  }, [yearId, onRefresh]);
  const status = data?.etgoPeriodStatus;
  const closed = isYearClosed(data);
  if (!status && !closed) return null;
  return (
    <span className="inline-flex items-center gap-2" data-testid="year-close-status">
      {status && <YearPeriodStatusTag status={status} data-testid="YearPeriodStatusTag__e5ebd4" />}
      {closed && <Tag variant="neutral" label={ui('yearClosedStatus')} data-testid="year-closed-tag" />}
    </span>
  );
}
