import { useEffect, useMemo, useState } from 'react';
import { ArrowSquareOutIcon, CaretRightIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { useUI, useLocaleSwitch } from '@/i18n';
import { formatCurrency, formatGroupedNumber } from '@/lib/formatCurrency.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { cn } from '@/lib/utils';
import { reportDocumentUrl } from '@/components/reports/reportDocumentUrl.js';
import { sameAmount } from './drillDown.js';
import { Status, useDrillTiming } from './DynamicDrillPanel.jsx';
import { useReportQuery } from './useReportQuery.js';
import { REPORT_EVENTS, trackReportEvent } from './reportTelemetry.js';
import { addDays, documentParams, filterMovements, movementDocNameKey, movementDocument, movementKind, movementsSummary, movementTypes } from './stockReport.js';

/** The drill-down's own contract: the movements of one product between two dates (`inventory-stock-movements`). */
export const MOVEMENTS_REPORT_ID = 'inventory-stock-movements';
const MOVEMENTS_REQUIRED = Object.freeze(['orgId', 'M_Product_ID', 'dateFrom', 'dateTo']);
/** The source document's contract: every line of the document a movement came from (`inventory-stock-document`). */
export const DOCUMENT_REPORT_ID = 'inventory-stock-document';
const DOCUMENT_REQUIRED = Object.freeze(['orgId', 'sourceTable', 'docId']);
const UNITS = { minimumFractionDigits: 0, maximumFractionDigits: 2 };
const units = (v) => (v == null || v === 0 ? '' : formatGroupedNumber(v, UNITS));
const unitsOrZero = (v) => (v == null ? '' : formatGroupedNumber(v, UNITS));
const cell = 'px-2 py-1.5';
const num = `${cell} text-right tabular-nums`;

/** The movements request: this product, in the warehouse the row pinned (or the filter's), in the period, for the view's org. */
export function movementsParams({ orgId, target, period, scopeWarehouses = '' }) {
  return {
    orgId,
    M_Product_ID: target.productId,
    M_Warehouse_ID: target.warehouseId || scopeWarehouses || '',
    dateFrom: period.dateFrom,
    dateTo: period.dateTo,
  };
}

function SummaryFigures({ summary, unitCost, currency, openingLabel, closingLabel }) {
  const ui = useUI();
  const cost = unitCost == null ? '—' : formatCurrency(currency ?? null, unitCost);
  const figures = [
    ['opening', openingLabel, unitsOrZero(summary.opening), ''],
    ['ins', ui('stockReportIns'), `+${unitsOrZero(summary.ins)}`, 'text-status-success-foreground'],
    ['outs', ui('stockReportOuts'), `−${unitsOrZero(summary.outs)}`, 'text-destructive'],
    ['closing', closingLabel, unitsOrZero(summary.closing), ''],
    ['avgCost', ui('stockReportAvgCost'), cost, ''],
  ];
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
      {figures.map(([key, label, value, tone]) => (
        <div key={key} className="rounded-lg border border-border/40 p-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className={cn('font-semibold tabular-nums', tone)} data-testid={`DynamicStockDrill__${key}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// The type of a movement as a badge: a receipt, an issue, a transfer or a physical inventory.
const KIND_BADGE = {
  in: ['stockReportIn', 'bg-status-success text-status-success-foreground'],
  out: ['stockReportOut', 'bg-destructive/10 text-destructive'],
  transfer: ['stockReportKindTransfer', 'bg-status-info text-status-info-foreground'],
  inventory: ['stockReportKindInventory', 'bg-status-warning text-status-warning-foreground'],
};

function KindBadge({ movement }) {
  const ui = useUI();
  const kind = movementKind(movement);
  const [key, tone] = KIND_BADGE[kind];
  return <span className={cn('inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap', tone)} data-testid={`DynamicStockDrill__kind-${kind}`}>{ui(key)}</span>;
}

function MovementsTable({ rows, showWarehouse, dateText, onOpen, currency }) {
  const ui = useUI();
  const columns = showWarehouse ? 9 : 8;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-xs text-muted-foreground border-b border-border/40">
          <th className={`${cell} text-left`}>{ui('dynamicReportDate')}</th>
          <th className={`${cell} text-left`}>{ui('stockReportType')}</th>
          <th className={`${cell} text-left`}>{ui('stockReportDocument')}</th>
          {showWarehouse && <th className={`${cell} text-left`}>{ui('stockReportWarehouse')}</th>}
          <th className={`${cell} text-left`}>{ui('stockReportPartnerDetail')}</th>
          <th className={`${cell} text-right`}>{ui('stockReportIn')}</th>
          <th className={`${cell} text-right`}>{ui('stockReportOut')}</th>
          <th className={`${cell} text-right`}>{ui('stockReportBalance')}</th>
          <th className={`${cell} text-right`}>{ui('stockReportUnitCost')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <tr><td colSpan={columns + 1} className={`${cell} text-muted-foreground`} data-testid="DynamicStockDrill__empty">{ui('stockReportNoMovements')}</td></tr>
        )}
        {rows.map((r) => (
          <tr
            key={r.transaction_id}
            className="border-b border-border/30 cursor-pointer hover:bg-primary/10"
            onClick={() => onOpen(r)}
            data-testid="DynamicStockDrill__row"
          >
            <td className={`${cell} whitespace-nowrap`}>{dateText(r.movement_date)}</td>
            <td className={cell}><KindBadge movement={r} data-testid="KindBadge__stock" /></td>
            <td className={cell}>
              <button type="button" className="text-primary hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(r); }} data-testid="DynamicStockDrill__openMovement">
                {r.document_no || ui('stockReportNoNumber')}
              </button>
            </td>
            {showWarehouse && <td className={cell}>{r.warehouse_name}</td>}
            <td className={cell}>
              {r.bpartner_name}
              {r.detail && <span className="block text-xs text-muted-foreground">{r.detail}</span>}
            </td>
            <td className={cn(num, 'text-status-success-foreground')}>{units(r.qty_in)}</td>
            <td className={cn(num, 'text-destructive')}>{units(r.qty_out)}</td>
            <td className={num}>{unitsOrZero(r.running_qty)}</td>
            <td className={num}>{r.unit_cost == null ? '—' : formatCurrency(currency ?? null, r.unit_cost)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The Movements step: title and period, the summary and closing check, the search and type filter, and the table (newest first). */
function Movements({ params, target, period, warehouseText, clickedUnits, showWarehouse, locale, dateText, session, currency, onOpenMovement }) {
  const ui = useUI();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const { data, loading, error, errorCode, settled } = useReportQuery(MOVEMENTS_REPORT_ID, params, { locale, required: MOVEMENTS_REQUIRED, debounceMs: 0 });
  useDrillTiming(session, 'movements', settled, errorCode);
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const summary = useMemo(() => movementsSummary(rows, data?.openingRows), [rows, data]);
  // The SQL answers oldest first (its running balance follows that order); the table shows the newest first.
  const shown = useMemo(() => filterMovements(rows, { search, type }).reverse(), [rows, search, type]);
  const types = useMemo(() => movementTypes(rows), [rows]);
  const unitCost = target.unitCost ?? (rows.length ? rows[rows.length - 1].unit_cost : null);
  const matches = clickedUnits != null && sameAmount(summary.closing, clickedUnits);
  const meta = [target.categoryName, warehouseText, `${ui('stockReportDrillPeriod', { from: dateText(period.dateFrom), to: dateText(period.dateTo) })}${period.sinceCompare ? ui('stockReportDrillSince') : ''}`].filter(Boolean).join(' · ');
  const title = [target.productValue, target.productTitle || target.productName].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col gap-3 min-h-0" data-testid="DynamicStockDrill__movements">
      <div>
        <div className="text-[11px] font-semibold tracking-wide text-muted-foreground" data-testid="DynamicStockDrill__eyebrow">{ui('stockReportDrillEyebrow')}</div>
        <h2 className="text-lg font-semibold" data-testid="DynamicStockDrill__title">{title}</h2>
        <p className="text-xs text-muted-foreground" data-testid="DynamicStockDrill__meta">{meta}</p>
      </div>
      {data && (
        <SummaryFigures
          summary={summary}
          unitCost={unitCost}
          currency={currency}
          openingLabel={ui('stockReportStockAt', { date: dateText(addDays(period.dateFrom, -1)) })}
          closingLabel={ui('stockReportStockAt', { date: dateText(period.dateTo) })}
          data-testid="SummaryFigures__stock" />
      )}
      {data && clickedUnits != null && (
        <p className={cn('text-xs', matches ? 'text-status-success-foreground' : 'text-destructive')} data-testid="DynamicStockDrill__closingCheck">
          {ui(matches ? 'stockReportClosingMatches' : 'stockReportClosingDiffers', { closing: unitsOrZero(summary.closing), clicked: unitsOrZero(clickedUnits) })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          className="flex-1 min-w-[10rem]"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={ui('stockReportSearchMovements')}
          aria-label={ui('stockReportSearchMovements')}
          data-testid="DynamicStockDrill__search"
        />
        <select
          className="h-9 rounded-lg border border-[hsl(var(--border-control))] bg-card px-2 text-sm"
          value={type}
          onChange={(e) => setType(e.target.value)}
          aria-label={ui('stockReportDocType')}
          data-testid="DynamicStockDrill__type"
        >
          <option value="">{ui('stockReportAllTypes')}</option>
          {types.map((t) => <option key={t} value={t}>{ui(KIND_BADGE[t][0])}</option>)}
        </select>
      </div>
      <Status
        loading={loading}
        error={error}
        errorCode={errorCode}
        empty={false}
        data-testid="Status__stockDrill" />
      {data && (
        <>
          <div className="overflow-x-auto rounded-lg border border-border/40">
            <MovementsTable
              rows={shown}
              showWarehouse={showWarehouse}
              dateText={dateText}
              onOpen={onOpenMovement}
              currency={currency}
              data-testid="MovementsTable__stock" />
          </div>
          {/* "0 movimientos, … Haz clic en una fila…" would point at rows that do not exist: the empty-table line says it. */}
          {rows.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="DynamicStockDrill__count">
              {ui(rows.length === 1 ? 'stockReportMovementsCountOne' : 'stockReportMovementsCountMany', { count: formatGroupedNumber(rows.length) })}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** What a document is called in the crumb and the title: its own document type, but a transfer / inventory / consumption by kind (never the AD name of its movement type). */
function documentName(movement, head, ui) {
  const key = movementDocNameKey(movement);
  return key ? ui(key) : (head?.doc_type_name || movement.doc_type_name || '');
}

function DocumentLines({ lines, source, target, currency }) {
  const ui = useUI();
  const isInventory = source === 'M_Inventory';
  const manyWarehouses = new Set(lines.map((l) => l.warehouse_name)).size > 1 && source !== 'M_Movement';
  const total = lines.reduce((sum, l) => sum + Math.abs(Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0);
  const qtyText = (l) => {
    if (!isInventory) return unitsOrZero(Math.abs(Number(l.qty) || 0));
    const sign = Number(l.qty) > 0 ? '+' : '';
    return `${sign}${unitsOrZero(l.qty)}`;
  };
  return (
    <div className="overflow-x-auto rounded-lg border border-border/40">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-muted-foreground border-b border-border/40">
            <th className={`${cell} text-left`}>{ui('stockReportReference')}</th>
            <th className={`${cell} text-left`}>{ui('stockReportProduct')}</th>
            {manyWarehouses && <th className={`${cell} text-left`}>{ui('stockReportWarehouse')}</th>}
            <th className={`${cell} text-right`}>{ui(isInventory ? 'stockReportAdjustment' : 'stockReportQuantity')}</th>
            <th className={`${cell} text-right`}>{ui('stockReportUnitCost')}</th>
            <th className={`${cell} text-right`}>{ui('stockReportAmount')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const mine = l.product_id === target.productId;
            return (
              <tr key={`${l.line_no}-${i}`} className={cn('border-b border-border/30', mine && 'bg-primary/10 font-semibold')} {...(mine ? { 'data-source': true } : {})} data-testid="DynamicStockDrill__docLine">
                <td className={cell}>{l.product_value}</td>
                <td className={cell}>{l.product_name}</td>
                {manyWarehouses && <td className={cell}>{l.warehouse_name}</td>}
                <td className={num}>{qtyText(l)}</td>
                <td className={num}>{l.unit_cost == null ? '—' : formatCurrency(currency ?? null, l.unit_cost)}</td>
                <td className={num}>{l.unit_cost == null ? '—' : formatCurrency(currency ?? null, Math.abs(Number(l.qty) || 0) * Number(l.unit_cost))}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="font-semibold border-t border-border" data-testid="DynamicStockDrill__docTotal">
            <td className={cell} colSpan={manyWarehouses ? 5 : 4}>{ui('stockReportTotal')}</td>
            <td className={num}>{formatCurrency(currency ?? null, total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** The fields under a document's title: date, warehouse(s), partner (supplier or customer) and description. */
function documentFields(head, source, dateText, ui) {
  const fields = [['date', ui('dynamicReportDate'), dateText(head.document_date)]];
  if (source === 'M_Movement') {
    fields.push(['from', ui('stockReportWarehouseFrom'), head.warehouse_name], ['to', ui('stockReportWarehouseTo'), head.warehouse_to_name]);
  } else {
    fields.push(['warehouse', ui('stockReportWarehouse'), head.warehouse_name]);
  }
  fields.push(['partner', ui(head.is_sales ? 'stockReportCustomer' : 'stockReportSupplier'), head.bpartner_name], ['detail', ui('dynamicReportDescription'), head.description]);
  return fields.filter(([, , value]) => value);
}

/** The document the movement came from: its header, all its lines, what is related to it, and a way to open it in Etendo. */
function SourceDocument({ lines, movement, target, dateText, currency }) {
  const ui = useUI();
  const head = lines[0];
  const source = movement.source_table;
  const title = `${documentName(movement, head, ui)} ${head.document_no ?? ''}`.trim();
  const related = [
    head.invoice_no && `${head.invoice_doctype ?? ''} ${head.invoice_no}`.trim(),
    head.has_accounting && ui('stockReportAccountingEntry'),
  ].filter(Boolean);
  return (
    <div className="rounded-xl border border-border/40 p-4 flex flex-col gap-3" data-testid="DynamicStockDrill__sourceDocument">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-lg font-semibold" data-testid="DynamicStockDrill__docTitle">{title}</h2>
        {head.status_name && <span className="inline-flex items-center rounded-full bg-status-success px-2 py-0.5 text-[11px] font-semibold text-status-success-foreground" data-testid="DynamicStockDrill__docStatus">{head.status_name}</span>}
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
        {documentFields(head, source, dateText, ui).map(([key, label, value]) => (
          <div key={key} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words" data-testid={`DynamicStockDrill__doc-${key}`}>{value}</dd>
          </div>
        ))}
      </dl>
      <DocumentLines lines={lines} source={source} target={target} currency={currency} data-testid="DocumentLines__stock" />
      <div className="flex flex-wrap items-center gap-2" data-testid="DynamicStockDrill__related">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">{ui('stockReportRelated')}</span>
        {related.length
          ? related.map((label) => <span key={label} className="rounded-md border border-border px-2 py-0.5 text-xs">{label}</span>)
          : <span className="text-xs text-muted-foreground">{ui('stockReportRelatedNone')}</span>}
      </div>
    </div>
  );
}

/** The movement's own line, when the source document cannot be read in full (no contract for its kind): what the row says. */
function MovementLine({ movement, target, currency }) {
  const ui = useUI();
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-xs text-muted-foreground border-b border-border/40">
          <th className={`${cell} text-left`}>{ui('stockReportProduct')}</th>
          <th className={`${cell} text-right`}>{ui('stockReportIn')}</th>
          <th className={`${cell} text-right`}>{ui('stockReportOut')}</th>
          <th className={`${cell} text-right`}>{ui('stockReportUnitCost')}</th>
        </tr>
      </thead>
      <tbody>
        <tr className="border-b border-border/30 bg-primary/10 font-semibold" data-source data-testid="DynamicStockDrill__docLine">
          <td className={cell}>{target.productName}</td>
          <td className={num}>{units(movement.qty_in)}</td>
          <td className={num}>{units(movement.qty_out)}</td>
          <td className={num}>{movement.unit_cost == null ? '—' : formatCurrency(currency ?? null, movement.unit_cost)}</td>
        </tr>
      </tbody>
    </table>
  );
}

/** The Document step: "Documento origen" with every line of the document, or the movement's own line when it cannot be read; opens in Etendo. */
function MovementDocument({ movement, target, dateText, session, orgId, locale, currency }) {
  const ui = useUI();
  const doc = movementDocument(movement);
  const docParams = useMemo(() => documentParams({ orgId, movement }), [orgId, movement]);
  const { data, loading, error, errorCode, settled } = useReportQuery(DOCUMENT_REPORT_ID, docParams ?? {}, { locale, required: DOCUMENT_REQUIRED, debounceMs: 0, enabled: Boolean(docParams) });
  // The drill step `document`, like `movements`: timed from the click to the answer of the document query, `success` or `error`
  // (with its code). A source with no document query (nothing to read in full) has nothing to wait for: it is answered at once,
  // `no_document` when there is no window to open either (the end of the path), else `success`.
  useDrillTiming(session, 'document', settled, errorCode);
  useEffect(() => {
    if (docParams) return;
    trackReportEvent(REPORT_EVENTS.DRILLDOWN, { ...session, type: 'document', outcome: doc ? 'success' : 'no_document' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per document opened
  }, [movement.transaction_id]);
  const lines = data?.rows ?? [];
  return (
    <div className="flex flex-col gap-3" data-testid="DynamicStockDrill__document">
      <div className="text-[11px] font-semibold tracking-wide text-muted-foreground" data-testid="DynamicStockDrill__eyebrow">{ui('stockReportDocSource')}</div>
      {lines.length > 0
        ? <SourceDocument lines={lines} movement={movement} target={target} dateText={dateText} currency={currency} data-testid="SourceDocument__stock" />
        : (
          <>
            <Status loading={loading && Boolean(docParams)} error={docParams ? error : null} errorCode={errorCode} empty={false} data-testid="Status__stockDoc" />
            <MovementLine movement={movement} target={target} currency={currency} data-testid="MovementLine__stock" />
          </>
        )}
      {doc ? (
        <Button
          variant="outline"
          className="self-start h-9 gap-1.5 text-sm"
          onClick={() => {
            // A blocked pop-up returns null: the tab never opened (the step itself was already answered above).
            const tab = window.open(reportDocumentUrl(doc), '_blank');
            if (!tab) trackReportEvent(REPORT_EVENTS.DRILLDOWN, { ...session, type: 'document', outcome: 'error', errorCode: 'popup_blocked' });
          }}
          data-testid="DynamicStockDrill__openDocument"
        >
          <ArrowSquareOutIcon className="w-4 h-4" data-testid="ExternalLink__stockDrill" />{ui('stockReportOpenInEtendo')}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="DynamicStockDrill__noDocument">{ui('stockReportNoDocument')}</p>
      )}
    </div>
  );
}

/**
 * ETP-6417 T4 — the Stock report's drill-down side panel: Stock a fecha › product · warehouse › document. The movements step
 * lists the product's movements in the period (`period`, newest first) with the opening and closing stock and the average cost;
 * a movement (any part of its row) opens its document step: the source document with all its lines, what is related to it, and
 * a button to open it in Etendo. `clickedUnits` is the report's figure: the closing stock must equal it. Emits
 * `report_drilldown` `movements` (timed) and `document` (when the document step opens).
 */
export default function DynamicStockDrillPanel({ reportTitle, target, period, orgId, scopeWarehouses = '', scopeWarehouseNames = '', currency = null, clickedUnits = null, session, onClose }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const [movement, setMovement] = useState(null);
  const dateText = (raw) => (raw ? formatCalendarDate(raw, locale.replace('_', '-')) : '');
  const params = useMemo(() => (target ? movementsParams({ orgId, target, period, scopeWarehouses }) : null), [target, orgId, period, scopeWarehouses]);
  const close = () => { setMovement(null); onClose(); };
  const warehouseText = target?.warehouseName || scopeWarehouseNames || ui('stockReportAllWarehouses');
  // The warehouse column is only useful when the movements span more than one warehouse.
  const showWarehouse = Boolean(target) && !(target.warehouseId && !target.warehouseId.includes(','));
  const productCrumb = target ? `${target.productName} · ${warehouseText}` : '';

  const crumbs = [
    { key: 'report', label: reportTitle, go: close },
    target && { key: 'product', label: productCrumb, go: movement ? () => setMovement(null) : null },
    movement && { key: 'document', label: `${documentName(movement, null, ui)} ${movement.document_no ?? ''}`.trim(), go: null },
  ].filter(Boolean);

  return (
    <Sheet
      open={Boolean(target)}
      onOpenChange={(open) => !open && close()}
      data-testid="Sheet__stockDrill">
      <SheetContent side="right" className="w-[95vw] sm:max-w-3xl flex flex-col overflow-y-auto" data-testid="DynamicStockDrillPanel">
        {/* The crumbs below are the visible header (as in the prototype): the title only names the dialog for assistive tech. */}
        <SheetTitle className="sr-only" data-testid="SheetTitle__stockDrill">{crumbs[crumbs.length - 1].label}</SheetTitle>
        <SheetDescription asChild data-testid="SheetDescription__stockDrill">
          <nav aria-label={ui('dynamicReportDrillPath')} className="flex flex-wrap items-center gap-1 text-xs">
            {crumbs.map((c, i) => (
              <span key={c.key} className="inline-flex items-center gap-1">
                {i > 0 && <CaretRightIcon className="w-3 h-3" data-testid="ChevronRight__stockDrill" />}
                {c.go
                  ? <button type="button" className="hover:underline" onClick={c.go} data-testid={`DynamicStockDrill__crumb-${c.key}`}>{c.label}</button>
                  : <span aria-current="page" data-testid={`DynamicStockDrill__crumb-${c.key}`}>{c.label}</span>}
              </span>
            ))}
          </nav>
        </SheetDescription>
        {/* Kept mounted behind the document step: going back keeps the search and the type, and asks nothing again. */}
        {target && (
          <div hidden={Boolean(movement)}>
            <Movements
              key={`${target.productId}|${params.M_Warehouse_ID}|${period.dateFrom}|${period.dateTo}`}
              params={params}
              target={target}
              period={period}
              warehouseText={warehouseText}
              clickedUnits={clickedUnits}
              showWarehouse={showWarehouse}
              locale={locale}
              dateText={dateText}
              session={session}
              currency={currency}
              onOpenMovement={setMovement}
              data-testid="Movements__stock" />
          </div>
        )}
        {target && movement && <MovementDocument
          key={movement.transaction_id}
          movement={movement}
          target={target}
          dateText={dateText}
          session={session}
          orgId={orgId}
          locale={locale}
          currency={currency}
          data-testid="MovementDocument__stock" />}
      </SheetContent>
    </Sheet>
  );
}
