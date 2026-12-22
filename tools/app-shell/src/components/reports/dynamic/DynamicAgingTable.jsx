import { ArrowDownIcon, ArrowUpIcon, CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { useUI } from '@/i18n';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { cn } from '@/lib/utils';
import StickyHScroll from './StickyHScroll.jsx';
import { REPORT_TABLE } from './reportChrome.jsx';
import { agingDocBalance, agingIsOpen } from './agingReport.js';

const NUM = 'px-3 py-1.5 text-right tabular-nums whitespace-nowrap';
const TH = REPORT_TABLE.cell;
const money = (v) => formatCurrency(null, v);

/** A header the table sorts by: a button inside the th, `aria-sort` on the th. */
function SortableTh({ field, sort, onSort, numeric, children }) {
  const active = sort.field === field;
  const descending = sort.direction === 'desc';
  const Arrow = descending ? ArrowDownIcon : ArrowUpIcon;
  let ariaSort = 'none';
  if (active) ariaSort = descending ? 'descending' : 'ascending';
  return (
    <th scope="col" aria-sort={ariaSort} className={cn(TH, numeric ? 'text-right' : 'text-left')}>
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-sm hover:underline focus-visible:outline focus-visible:outline-2"
        onClick={() => onSort(field)}
        data-testid={`DynamicAgingTable__sort-${field}`}
      >
        {children}
        {active && <Arrow className="w-3 h-3" aria-hidden="true" data-testid="SortArrow__aging" />}
      </button>
    </th>
  );
}

function HeadRow({ brackets, sort, onSort, overdueOnly, ui }) {
  return (
    <thead>
      <tr className={REPORT_TABLE.headRow}>
        <SortableTh field="bPartner" sort={sort} onSort={onSort} data-testid="SortableTh__aging">{ui('contact')}</SortableTh>
        <th scope="col" className={cn(TH, 'text-left')}>{ui('agingColDocDate')}</th>
        {!overdueOnly && <SortableTh field="current" sort={sort} onSort={onSort} numeric data-testid="SortableTh__aging">{ui('agingColCurrent')}</SortableTh>}
        {brackets.map(({ field, label }) => (
          <SortableTh key={field} field={field} sort={sort} onSort={onSort} numeric data-testid="SortableTh__aging">{label}</SortableTh>
        ))}
        <SortableTh field="total" sort={sort} onSort={onSort} numeric data-testid="SortableTh__aging">{ui(overdueOnly ? 'agingColOverdueTotal' : 'total')}</SortableTh>
        <SortableTh field="credits" sort={sort} onSort={onSort} numeric data-testid="SortableTh__aging">{ui('agingColCredits')}</SortableTh>
        <SortableTh field="net" sort={sort} onSort={onSort} numeric data-testid="SortableTh__aging">{ui(overdueOnly ? 'agingColOverdueNet' : 'net')}</SortableTh>
      </tr>
    </thead>
  );
}

function ContactRow({ row, open, brackets, onToggle, overdueOnly, ui }) {
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  return (
    <tr className={cn('border-b border-border-subtle bg-muted/20 font-medium hover:bg-muted/50')} data-testid="DynamicAgingTable__contact" data-partner-id={row.bPartnerId}>
      <td className={TH}>
        <span className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={REPORT_TABLE.toggle}
            aria-expanded={open}
            aria-label={ui(open ? 'dynamicReportCollapseRow' : 'dynamicReportExpandRow', { name: row.bPartner })}
            onClick={() => onToggle(row)}
            data-testid="DynamicAgingTable__toggle"
          >
            <Caret className="w-3.5 h-3.5" data-testid="Caret__aging" />
          </Button>
          <span>{row.bPartner}</span>
        </span>
      </td>
      <td className={TH} />
      {!overdueOnly && <td className={NUM}>{money(row.current)}</td>}
      {brackets.map(({ field }) => <td key={field} className={NUM}>{money(row[field])}</td>)}
      <td className={NUM}>{money(row.total)}</td>
      <td className={NUM}>{money(row.credits)}</td>
      <td className={NUM}>{money(row.net)}</td>
    </tr>
  );
}

function DocRow({ doc, brackets, fmt, onOpen, overdueOnly, ui }) {
  const no = doc.docNo ?? '';
  const balance = agingDocBalance(doc, overdueOnly);
  return (
    <tr className={REPORT_TABLE.row} data-testid="DynamicAgingTable__doc">
      <td className={cn(TH, 'tabular-nums')}>
        <span className="pl-8">
          {onOpen && doc.invoiceId && no !== '' ? (
            <Button
              type="button"
              variant="link"
              className={REPORT_TABLE.link}
              aria-label={ui('agingOpenInvoice', { doc: no })}
              onClick={() => onOpen(doc)}
              data-testid="DynamicAgingTable__openInvoice"
            >
              {no}
            </Button>
          ) : no}
        </span>
      </td>
      <td className={cn(TH, 'whitespace-nowrap')}>{fmt(doc.dateInvoiced)}</td>
      {!overdueOnly && <td className={NUM}>{money(doc.current)}</td>}
      {brackets.map(({ field }) => <td key={field} className={NUM}>{money(doc[field])}</td>)}
      <td className={NUM}>{money(balance)}</td>
      {/* A credit is applied to the contact, never to a document: the handler sends none, so it prints 0,00 as the classic report does. */}
      <td className={NUM}>{money(0)}</td>
      <td className={NUM}>{money(balance)}</td>
    </tr>
  );
}

function FootRow({ totals, brackets, overdueOnly, ui }) {
  return (
    <tfoot>
      <tr className="border-t-2 border-border font-semibold" data-testid="DynamicAgingTable__totals">
        <td className={TH} colSpan={2}>{ui('total')}</td>
        {!overdueOnly && <td className={NUM}>{money(totals.current)}</td>}
        {brackets.map(({ field }) => <td key={field} className={NUM}>{money(totals[field])}</td>)}
        <td className={NUM}>{money(totals.total)}</td>
        <td className={NUM}>{money(totals.credits)}</td>
        <td className={NUM}>{money(totals.net)}</td>
      </tr>
    </tfoot>
  );
}

/**
 * ETP-6631 — the aging table: one row per contact with its open amounts by bracket, each contact expanding in place to
 * its documents (oldest first, as the handler sends them), and the totals of the rows shown at the foot. Presentation
 * only: the figures are the handler's and the footer is the sum of the rows on screen.
 */
export default function DynamicAgingTable({ rows, brackets, fold, onToggle, sort, onSort, totals, fmt, overdueOnly = false, onOpenDoc = null }) {
  const ui = useUI();
  return (
    <StickyHScroll data-testid="StickyHScroll__aging">
      <table className="w-full border-collapse text-sm" data-testid="DynamicAgingTable">
        <HeadRow brackets={brackets} sort={sort} onSort={onSort} overdueOnly={overdueOnly} ui={ui} data-testid="HeadRow__aging" />
        <tbody>
          {rows.map((row) => {
            const open = agingIsOpen(fold, row);
            return [
              <ContactRow key={row.bPartnerId} row={row} open={open} brackets={brackets} onToggle={onToggle} overdueOnly={overdueOnly} ui={ui} data-testid="ContactRow__aging" />,
              ...(open ? (row.docs || []).map((doc, i) => (
                <DocRow key={`${row.bPartnerId}:${doc.invoiceId}:${i}`} doc={doc} brackets={brackets} fmt={fmt} onOpen={onOpenDoc} overdueOnly={overdueOnly} ui={ui} data-testid="DocRow__aging" />
              )) : []),
            ];
          })}
        </tbody>
        <FootRow totals={totals} brackets={brackets} overdueOnly={overdueOnly} ui={ui} data-testid="FootRow__aging" />
      </table>
    </StickyHScroll>
  );
}
