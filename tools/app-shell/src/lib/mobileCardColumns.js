/**
 * ETP-6655 — which of a list's visible columns a phone card shows.
 *
 * Pure so it is node-testable: no React, no i18n. The card renders each pick through DataTable's
 * own `renderCellValue`, so formatting (currency, date-only, status badges, i18n) is inherited.
 *
 * follow-up: Per-window mobile card fields — the choice below is a heuristic; there is no
 * `decisions.json` option to declare other fields for a window.
 */

const TITLE_KEYS = ['documentNo', 'name', 'searchKey'];
const SUBTITLE_KEYS = ['businessPartner'];
const TEXT_TYPES = new Set(['string', 'text', 'selector']);

// A column with no AD column that only draws a cell (actions, icons) is not data a card can show.
function isDataColumn(col) {
  if (!col || !col.key) return false;
  if (col.type === 'custom' && !col.column) return false;
  return true;
}

/**
 * @param {Array<object>} visibleColumns the list's already filtered/ordered columns
 * @returns {{title: object|null, subtitle: object|null, amount: object|null,
 *            status: object|null, date: object|null}}
 */
export function pickMobileCardColumns(visibleColumns) {
  const cols = (Array.isArray(visibleColumns) ? visibleColumns : []).filter(isDataColumn);
  const used = new Set();
  const take = (col) => {
    if (col) used.add(col.key);
    return col ?? null;
  };
  const byKey = (keys) => {
    for (const k of keys) {
      const hit = cols.find((c) => c.key === k && !used.has(c.key));
      if (hit) return hit;
    }
    return null;
  };
  const firstText = () => cols.find((c) => TEXT_TYPES.has(c.type) && !used.has(c.key)) ?? null;
  const firstOfType = (type) => cols.find((c) => c.type === type && !used.has(c.key)) ?? null;

  const title = take(byKey(TITLE_KEYS) ?? firstText() ?? cols.find((c) => !used.has(c.key)));
  const subtitle = take(byKey(SUBTITLE_KEYS) ?? firstText());
  const amount = take(firstOfType('amount'));
  const status = take(firstOfType('status'));
  const date = take(firstOfType('date'));
  return { title, subtitle, amount, status, date };
}
