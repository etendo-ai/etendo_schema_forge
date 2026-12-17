import { useFlaggedGridView } from '@/hooks/useFlaggedGridView.js';
import { GridViewControls } from '@/components/contract-ui/GridViewControls.jsx';
import { useEffect, useMemo, useState } from 'react';
import { useUI, useLabel } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { DataTable } from '@/components/contract-ui';
import { Tag } from '@/components/ui/tag';
import { formatCurrency } from '@/lib/formatCurrency.js';

// Same tolerance as the reports' balance check (`BALANCE_TOLERANCE`): below a cent is rounding.
const BALANCE_TOLERANCE = 0.005;

/**
 * ETP-5592 CP-18 — debit and credit totals per currency (a client with two accounting schemas
 * gets one line per schema currency), in the order the currencies first appear.
 */
export function accountingTotals(rows) {
  const byCurrency = new Map();
  for (const row of rows ?? []) {
    const code = row['currency$_identifier'] ?? '';
    const total = byCurrency.get(code) ?? { currency: code, debit: 0, credit: 0 };
    total.debit += Number(row.debit) || 0;
    total.credit += Number(row.credit) || 0;
    byCurrency.set(code, total);
  }
  return [...byCurrency.values()].map((t) => ({ ...t, diff: t.debit - t.credit, balanced: Math.abs(t.debit - t.credit) < BALANCE_TOLERANCE }));
}

/** The Total lines under the table, one per currency, with the balance badge: only for two or more currencies (DataTable's footer takes one). */
function AccountingTotals({ totals, ui }) {
  return (
    <div className="border-t text-sm" data-testid="accounting-totals">
      {totals.map((t) => (
        <div key={t.currency} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2" data-testid={`accounting-total-${t.currency || 'none'}`}>
          <span className="font-semibold">{ui('total')}</span>
          <BalanceTag total={t} ui={ui} data-testid="BalanceTag__d73b6d" />
          <span className="ml-auto tabular-nums" data-testid="accounting-total-debit">
            {ui('dynamicReportDebit')} {formatCurrency(t.currency || null, t.debit)}
          </span>
          <span className="tabular-nums" data-testid="accounting-total-credit">
            {ui('dynamicReportCredit')} {formatCurrency(t.currency || null, t.credit)}
          </span>
        </div>
      ))}
    </div>
  );
}

function BalanceTag({ total: t, ui }) {
  return (
    <Tag
      variant={t.balanced ? 'green' : 'red'}
      label={t.balanced ? ui('accountingBalanced') : ui('accountingUnbalanced', { amount: formatCurrency(t.currency || null, Math.abs(t.diff)) })}
      data-testid={`accounting-balance-${t.balanced ? 'ok' : 'error'}`} />
  );
}

/** The footer cell of the Cuenta column: "Total" and the balance badge (one currency). */
function AccountingTotalLabel({ total, ui }) {
  return (
    <span className="flex items-center gap-3" data-testid="accounting-total-label">
      <span className="font-semibold">{ui('total')}</span>
      <BalanceTag total={total} ui={ui} data-testid="BalanceTag__d73b6d" />
    </span>
  );
}

export default function AccountingPanel({ parentId, apiBaseUrl, onCount }) {
  const ui = useUI();
  const t = useLabel();
  const apiFetch = useApiFetch(apiBaseUrl);
  // Three distinct states, not just null vs array: `undefined` = loading (initial/in-flight),
  // `null` = a request failed (network error or non-2xx response), an array = loaded rows
  // (possibly empty). Never conflate "failed" with "empty" — a server error must not be
  // silently mislabeled as "no accounting entries".
  const [rows, setRows] = useState(undefined);

  useEffect(() => {
    // An unsaved year (`/new`) has nothing to load: show the "save first" state, not a skeleton (CP-15).
    if (!parentId) return;
    setRows(undefined);
    apiFetch(`/accounting?year=${parentId}`)
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed: ${res.status}`);
        return res.json();
      })
      .then((body) => setRows(body.data ?? []))
      .catch(() => setRows(null));
  }, [parentId, apiFetch]);

  // Tab count, like every other secondary tab (see PeriodsExpandablePanel for the deps).
  useEffect(() => {
    if (Array.isArray(rows)) onCount?.(rows.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows?.length]);

  // `amount` cells format through the canonical currency utilities, with the accounting
  // schema's currency the backend sends as `currency$_identifier` (ETP-5592).
  const totals = useMemo(() => accountingTotals(rows), [rows]);
  // CP-18b: one currency (the usual case) totals in the table's own footer, under Debe and Haber.
  const singleCurrency = totals.length === 1;
  const columns = useMemo(() => [
    {
      key: 'account',
      label: ui('account'),
      type: 'string',
      sortable: false,
      // Wide enough for "57200000 - Bancos e instituciones de crédito c/c vista euros".
      minWidth: 460,
      ...(singleCurrency ? {
        footer: <AccountingTotalLabel total={totals[0]} ui={ui} data-testid="AccountingTotalLabel__d73b6d" />,
      } : {}),
      render: (row) => (
        <span data-testid={`accounting-account-${row.id}`}>
          {row.accountName ? `${row.account} - ${row.accountName}` : row.account}
        </span>
      ),
    },
    // CP-16: text first, amounts last; accounting wording "Debe / Haber" like the reports.
    // CP-18b: the description takes the leftover width, so it sits right after the account.
    { key: 'description', label: ui('description'), type: 'string', sortable: false, grow: true },
    { key: 'debit', label: ui('dynamicReportDebit'), type: 'amount', sortable: false },
    { key: 'credit', label: ui('dynamicReportCredit'), type: 'amount', sortable: false },
  ], [ui, singleCurrency, totals]);

  // Use the backing NEO entity, independently of the surrounding route or parent record.
  const { gridView } = useFlaggedGridView({
    spec: 'end-year-close',
    entity: 'accounting',
    columns,
    data: rows ?? [],
    apiBaseUrl,
  });

  const unsaved = !parentId;
  const loading = !unsaved && rows === undefined;

  if (rows === null) {
    return <div data-testid="accounting-panel-error" className="p-4 text-sm text-destructive">{ui('accountingLoadError')}</div>;
  }

  return (
    <div data-testid={loading ? 'accounting-panel-loading' : 'accounting-panel-table'}>
      {gridView.enabled && <GridViewControls
        gridView={gridView}
        gridColumns={columns}
        ui={ui}
        t={t}
        data-testid="GridViewControls__d73b6d" />}
      <DataTable
        gridView={gridView}
        columns={columns}
        data={rows ?? []}
        loading={loading}
        selectable={false}
        showFooterTotals={singleCurrency}
        emptyState={unsaved ? {
          title: ui('calendarSaveYearFirstTitle'),
          description: ui('calendarSaveYearFirstDescription'),
          testId: 'accounting-panel-unsaved',
        } : {
          title: ui('accountingNoEntries'),
          description: ui('accountingEmptyDescription'),
          testId: 'accounting-panel-empty',
        }}
        data-testid="accounting-table" />
      {totals.length > 1 && <AccountingTotals totals={totals} ui={ui} data-testid="AccountingTotals__d73b6d" />}
    </div>
  );
}
