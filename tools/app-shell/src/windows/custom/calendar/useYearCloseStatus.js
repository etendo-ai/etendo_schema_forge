import { useEffect, useState } from 'react';
import { useApiFetch } from '@/auth/useApiFetch.js';

/**
 * Whether the year-end close ran for a year — used by index.jsx's menuActions override only
 * (offer "Cerrar Año" or "Deshacer Cierre de Año"). Since ETP-5592 CP-1 the list column and the
 * header pill show the year's status from its periods instead (`etgoPeriodStatus`), so this is
 * no longer a pill. A year is closed iff the `end-year-close` spec's `accounting` endpoint
 * returns at least one row for it (see YearAccountingHandler.java: only Fact_Acct rows with a
 * year-end closing/regularization type are returned there).
 *
 * @param {string|undefined} yearId
 * @param {string} endYearCloseApiBaseUrl - already rewritten to the `end-year-close` spec base
 *   (e.g. `.../end-year-close`), NOT the year header's own `.../fiscal-calendar` base.
 * @returns {boolean|undefined|null} `undefined` while loading, `null` on error, else the
 *   resolved boolean.
 */
export function useYearCloseStatus(yearId, endYearCloseApiBaseUrl) {
  const [closed, setClosed] = useState(undefined);
  const apiFetch = useApiFetch(endYearCloseApiBaseUrl);

  useEffect(() => {
    if (!yearId) {
      setClosed(undefined);
      return;
    }
    let cancelled = false;
    setClosed(undefined);
    apiFetch(`/accounting?year=${yearId}`)
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed: ${res.status}`);
        return res.json();
      })
      .then((body) => {
        if (!cancelled) setClosed((body.data ?? []).length > 0);
      })
      .catch(() => {
        if (!cancelled) setClosed(null);
      });
    return () => {
      cancelled = true;
    };
  }, [yearId, apiFetch]);

  return closed;
}
