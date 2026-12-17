import { useEffect, useRef } from 'react';
import { detectBaseUrl } from '@etendo-ai/app-shell-core/auth';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { STOCKABLE_PRODUCT_SELECTOR } from './stockReport.js';

/**
 * ETP-6417 — the Stock panel's product picker offers only the products of the chosen categories, so a product picked before (or
 * left by a link) that is outside them must not stay selected: it would silently empty the report. When the categories change,
 * asks the same selector the picker uses which of the selected products it still offers inside them (`?ids=…&categoryIds=…`,
 * the servlet applies both) and drops the others, with their names. A failed or unexpected answer (not an `ids` answer) keeps
 * the selection: nothing is widened or narrowed on a guess.
 *
 * @param {object} state the view state (`M_Product_ID`, `M_Product_Category_ID`, `orgId`)
 * @param {Function} setState the view's state setter
 */
export function useProductsPrunedToCategories(state, setState) {
  const apiFetch = useApiFetch(detectBaseUrl());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const products = state.M_Product_ID;
  const categories = state.M_Product_Category_ID;
  const { orgId } = state;
  useEffect(() => {
    if (!products || !categories) return;
    const ids = products.split(',');
    // ETP-6711: the picker always offers the stockable products (and the ones with movements), toggle on or off.
    const selector = STOCKABLE_PRODUCT_SELECTOR;
    const org = orgId ? `&selectedOrgId=${encodeURIComponent(orgId)}` : '';
    apiFetch(`/sws/report-selectors/${selector}?ids=${encodeURIComponent(products)}&categoryIds=${encodeURIComponent(categories)}${org}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!mounted.current || !data) return;
        const offered = new Set((Array.isArray(data) ? data : data.items ?? []).map((i) => i.id));
        // A backend that ignores `ids` answers the first page: an id nobody asked for is "not an ids answer".
        if ([...offered].some((id) => !ids.includes(id))) return;
        const kept = ids.filter((id) => offered.has(id));
        if (kept.length === ids.length) return;
        setState((s) => {
          if (s.M_Product_ID !== products || s.M_Product_Category_ID !== categories) return s; // the user moved on meanwhile
          const names = s._names_M_Product_ID ?? (s._display_M_Product_ID ? s._display_M_Product_ID.split(', ') : null);
          const keptNames = names ? ids.map((id, i) => (offered.has(id) ? names[i] : null)).filter((n) => n != null) : null;
          const keptItems = s._items_M_Product_ID ? s._items_M_Product_ID.filter((i) => offered.has(i.id)) : null;
          return { ...s, M_Product_ID: kept.join(','), _display_M_Product_ID: keptNames ? keptNames.join(', ') : '', _names_M_Product_ID: keptNames, _items_M_Product_ID: keptItems };
        });
      })
      .catch(() => {});
  }, [apiFetch, products, categories, orgId, setState]);
}
