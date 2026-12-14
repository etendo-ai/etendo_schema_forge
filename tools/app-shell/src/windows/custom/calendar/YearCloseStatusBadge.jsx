import { YearPeriodStatusTag } from './yearPeriodStatus.jsx';

/**
 * `topbarExtra` slot for the Calendar window's year detail — the left group, next to Cancel,
 * where every document shows its status (ETP-5592). Shows the year's status from its periods
 * (CP-1), read from the record itself (`etgoPeriodStatus`, a stored column): no request. Whether
 * the year-end close ran ("Año cerrado") is no longer a pill: the kebab says it ("Cerrar año" or
 * "Deshacer cierre de año").
 */
export default function YearCloseStatusBadge({ data }) {
  const status = data?.etgoPeriodStatus;
  if (!status) return null;
  return (
    <span data-testid="year-close-status">
      <YearPeriodStatusTag status={status} data-testid="YearPeriodStatusTag__e5ebd4" />
    </span>
  );
}
