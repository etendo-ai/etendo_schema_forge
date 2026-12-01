import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { todayCalendarISO } from '@/lib/dateOnly.js';
import { useReportDefaults } from './useReportDefaults.js';
import { openingPeriod } from './dynamicDates.js';
import { readReportUrlState } from './reportUrlState.js';
import { useRestoredPickerNames } from './useRestoredPickerNames.js';
import { syncReportUrl } from './reportChrome.jsx';

/**
 * ETP-6513: the state plumbing every dynamic report view shares, moved unchanged out of `DynamicReportView`.
 * - `defaults` (fiscal years, schema), `today` and the `opening` period (the fiscal year that contains today).
 * - `state`: `initial(period)` plus what the URL restores, before the first query (no request with the defaults first).
 * - Every change goes back to the URL, minus the defaults (replace: filter tweaks do not fill the back history), not
 *   while the defaults reload (the opening period is unknown then, and the defaults would be written).
 * - The opening period lands once the years have loaded; a user edit before that is kept.
 * `search` / `onSearchChange` are the router's (the page passes them); on its own the view uses the address bar.
 */
export function useReportState(report, { selectedOrgId, orgs, pickers, search, onSearchChange, initial }) {
  const defaults = useReportDefaults(selectedOrgId);
  const [today] = useState(() => todayCalendarISO());
  const opening = useMemo(() => (defaults.loading ? null : openingPeriod(defaults.years, today)), [defaults.loading, defaults.years, today]);
  const [state, setState] = useState(() => ({
    ...initial(null),
    ...readReportUrlState(search ?? window.location.search, report, { orgIds: orgs.map((o) => o.id) }),
  }));
  useRestoredPickerNames(pickers, state, setState);
  const searchRef = useRef(search);
  searchRef.current = search;
  useEffect(() => {
    if (defaults.loading) return;
    syncReportUrl({ state, report, selectedOrgId, opening, current: searchRef.current ?? window.location.search, onSearchChange });
  }, [state, report, selectedOrgId, opening, defaults.loading, onSearchChange]);
  useEffect(() => {
    if (opening) setState((s) => (s.dateFrom ? s : { ...s, dateFrom: opening.dateFrom, dateTo: opening.dateTo }));
  }, [opening]);
  const change = useCallback((patch) => setState((s) => ({ ...s, ...patch })), []);
  return { defaults, today, opening, state, setState, change };
}
