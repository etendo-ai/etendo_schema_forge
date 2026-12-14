import { useEffect } from 'react';
import { YEAR_PERIODS_CHANGED_EVENT, YearPeriodStatusTag } from './yearPeriodStatus.jsx';

/**
 * `topbarExtra` slot for the Calendar window's year detail — the left group, next to Cancel,
 * where every document shows its status (ETP-5592). Shows the year's status from its periods
 * (CP-1), read from the record itself (`etgoPeriodStatus`, a stored column): no request of its
 * own. When the Períodos tab opens or closes periods it fires `YEAR_PERIODS_CHANGED_EVENT`, and the
 * record is re-read (`onRefresh`) so the pill follows. Whether the year-end close ran ("Año
 * cerrado") is no longer a pill: the kebab says it ("Cerrar año" or "Deshacer cierre de año").
 */
export default function YearCloseStatusBadge({ data, onRefresh }) {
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
  if (!status) return null;
  return (
    <span data-testid="year-close-status">
      <YearPeriodStatusTag status={status} data-testid="YearPeriodStatusTag__e5ebd4" />
    </span>
  );
}
