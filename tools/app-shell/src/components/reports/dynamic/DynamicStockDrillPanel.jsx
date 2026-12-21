import { useEffect, useMemo, useState } from 'react';
import { ArrowSquareOutIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusTag } from '@/components/ui/status-tag';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { useUI, useLocaleSwitch } from '@/i18n';
import { formatCurrency, formatGroupedNumber } from '@/lib/formatCurrency.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { getDateBounds } from '@/lib/dateRangeBounds.js';
import { MovementsFilterBar } from '@/windows/custom/product/MovementsFilterBar.jsx';
import { formatMovementDateTime } from '@/windows/custom/product/productMovements.js';
import { cn } from '@/lib/utils';
import { reportDocumentUrl } from '@/components/reports/reportDocumentUrl.js';
import { sameAmount } from './drillDown.js';
import { DrillCrumbs, Status, useDrillTiming } from './DynamicDrillPanel.jsx';
import { useReportQuery } from './useReportQuery.js';
import { REPORT_EVENTS, trackReportEvent } from './reportTelemetry.js';
import { addDays, documentParams, filterMovements, movementDocNameKey, movementDocument, movementKind, movementKindLabelKey, movementsSummary, movementTone, movementTypes } from './stockReport.js';
import ReportSelect from './ReportSelect.jsx';
import { REPORT_TABLE } from './reportChrome.jsx';

/** The drill-down's own contract: the movements of one product between two dates (`inventory-stock-movements`). */
export const MOVEMENTS_REPORT_ID = 'inventory-stock-movements';
const MOVEMENTS_REQUIRED = Object.freeze(['orgId', 'M_Product_ID', 'dateFrom', 'dateTo']);
/** The source document's contract: every line of the document a movement came from (`inventory-stock-document`). */
export const DOCUMENT_REPORT_ID = 'inventory-stock-document';
const DOCUMENT_REQUIRED = Object.freeze(['orgId', 'sourceTable', 'docId']);
const UNITS = { minimumFractionDigits: 0, maximumFractionDigits: 2 };
const units = (v) => (v == null || v === 0 ? '' : formatGroupedNumber(v, UNITS));
const unitsOrZero = (v) => (v == null ? '' : formatGroupedNumber(v, UNITS));
// A movement total with its sign and tone; a zero total (no ins / no outs) is a plain neutral "0", never "+0" / "−0" in colour.
const signedUnits = (v, sign, tone) => (Number(v) ? [`${sign}${unitsOrZero(v)}`, tone] : [unitsOrZero(v), '']);
// ui/table cells clip on one line by default; drill cells wrap (partner detail, descriptions).
const cell = `${REPORT_TABLE.cell} whitespace-normal`;
const head = `${REPORT_TABLE.cell} h-auto text-xs font-semibold text-text-primary`;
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
    ['ins', ui('stockReportIns'), ...signedUnits(summary.ins, '+', 'text-status-success-foreground')],
    ['outs', ui('stockReportOuts'), ...signedUnits(summary.outs, '−', 'text-destructive')],
    ['closing', closingLabel, unitsOrZero(summary.closing), ''],
    ['avgCost', ui('stockReportCost'), cost, ''],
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

// The type of a movement as a badge, named like the product's Movements tab (ETP-6711): same eight types, same colours (a transfer neutral, the rest by sign).
const TONE_VARIANT = { in: 'green', out: 'orange', neutral: 'neutral' };

function KindBadge({ movement }) {
  const ui = useUI();
  const kind = movementKind(movement);
  return <Tag variant={TONE_VARIANT[movementTone(movement)]} label={ui(movementKindLabelKey(kind))} data-testid={`DynamicStockDrill__kind-${kind}`} />;
}

/** The date of a movement and, next to it, its time: the process instant, as the product's Movements tab shows it (same helper, same zone). */
function MovementWhen({ movement }) {
  const { date, time } = formatMovementDateTime({ etgoProcessTime: movement.process_date, movementDate: movement.movement_date });
  return (
    <span className="inline-flex items-baseline gap-2">
      <span className="font-medium tabular-nums">{date}</span>
      {time ? <span className="text-xs tabular-nums text-muted-foreground" data-testid="DynamicStockDrill__time">{time}</span> : null}
    </span>
  );
}

function MovementsTable({ rows, showWarehouse, dateText, onOpen, currency }) {
  const ui = useUI();
  const columns = showWarehouse ? 8 : 7;
  return (
    <Table className="text-sm" data-testid="Table__508f54">
      <TableHeader data-testid="TableHeader__508f54">
        <TableRow className="hover:bg-transparent" data-testid="TableRow__508f54">
          <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('dynamicReportDate')}</TableHead>
          <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('stockReportType')}</TableHead>
          <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('stockReportDocument')}</TableHead>
          {showWarehouse && <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('stockReportWarehouse')}</TableHead>}
          <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('stockReportIn')}</TableHead>
          <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('stockReportOut')}</TableHead>
          <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('productMovementsCost')}</TableHead>
          <TableHead className={`${head} text-right`} title={ui(showWarehouse ? 'productMovementsStockAfterTotalHint' : 'productMovementsStockAfterWarehouseHint')} data-testid="TableHead__508f54">{ui('productMovementsStockAfter')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody data-testid="TableBody__508f54">
        {rows.length === 0 && (
          <TableRow data-testid="TableRow__508f54"><TableCell colSpan={columns + 1} className={`${cell} text-muted-foreground`} data-testid="DynamicStockDrill__empty">{ui('stockReportNoMovements')}</TableCell></TableRow>
        )}
        {rows.map((r) => (
          <TableRow
            key={r.transaction_id}
            className="cursor-pointer"
            onClick={() => onOpen(r)}
            data-testid="DynamicStockDrill__row"
          >
            <TableCell className={`${cell} whitespace-nowrap`} data-testid="TableCell__508f54"><MovementWhen movement={r} /></TableCell>
            <TableCell className={cell} data-testid="TableCell__508f54"><KindBadge movement={r} data-testid="KindBadge__stock" /></TableCell>
            <TableCell className={cell} data-testid="TableCell__508f54">
              <Button type="button" variant="link" className="h-auto p-0" onClick={(e) => { e.stopPropagation(); onOpen(r); }} data-testid="DynamicStockDrill__openMovement">
                {r.document_no || ui('stockReportNoNumber')}
              </Button>
            </TableCell>
            {showWarehouse && <TableCell className={cell} data-testid="TableCell__508f54">{r.warehouse_name}</TableCell>}
            <TableCell
              className={cn(num, 'text-status-success-foreground')}
              data-testid="TableCell__508f54">{units(r.qty_in)}</TableCell>
            <TableCell className={cn(num, 'text-destructive')} data-testid="TableCell__508f54">{units(r.qty_out)}</TableCell>
            <TableCell className={num} data-testid="TableCell__508f54">{r.transaction_cost == null ? '—' : formatCurrency(currency ?? null, r.transaction_cost)}</TableCell>
            <TableCell className={num} data-testid="TableCell__508f54">{unitsOrZero(r.running_qty)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The Movements step: title and period, the summary and closing check, the search and type filter, and the table (newest first). */
function Movements({ params, target, period, warehouseText, clickedUnits, showWarehouse, locale, dateText, session, currency, onOpenMovement }) {
  const ui = useUI();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [dateRange, setDateRange] = useState(null);
  const [direction, setDirection] = useState('all');
  const { data, loading, error, errorCode, settled } = useReportQuery(MOVEMENTS_REPORT_ID, params, { locale, required: MOVEMENTS_REQUIRED, debounceMs: 0 });
  useDrillTiming(session, 'movements', settled, errorCode);
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const summary = useMemo(() => movementsSummary(rows, data?.openingRows), [rows, data]);
  // The SQL answers oldest first (its running balance follows that order); the table shows the newest first.
  const shown = useMemo(() => filterMovements(rows, { search, type, direction, range: getDateBounds(dateRange), typeLabel: (r) => ui(movementKindLabelKey(movementKind(r))) }).reverse(), [rows, search, type, direction, dateRange, ui]);
  const types = useMemo(() => movementTypes(rows), [rows]);
  const unitCost = target.unitCost ?? (rows.length ? rows[rows.length - 1].unit_cost : null);
  const matches = clickedUnits != null && sameAmount(summary.closing, clickedUnits);
  const meta = [target.categoryName, warehouseText, `${ui('stockReportDrillPeriod', { from: dateText(period.dateFrom), to: dateText(period.dateTo) })}${period.sinceCompare ? ui('stockReportDrillSince') : ''}`].filter(Boolean).join(' · ');
  const title = [target.productValue, target.productTitle || target.productName].filter(Boolean).join(' · ');
  const totalCount = formatGroupedNumber(rows.length);
  const totalKey = rows.length === 1 ? 'stockReportMovementsCountOne' : 'stockReportMovementsCountMany';
  const countText = shown.length === rows.length
    ? ui(totalKey, { count: totalCount })
    : ui('stockReportMovementsCountFiltered', { shown: formatGroupedNumber(shown.length), count: totalCount });
  return (
    <div className="flex flex-col gap-3 min-h-0" data-testid="DynamicStockDrill__movements">
      <div>
        <div className="text-xs font-semibold tracking-wide text-muted-foreground" data-testid="DynamicStockDrill__eyebrow">{ui('stockReportDrillEyebrow')}</div>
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
      <MovementsFilterBar
        ui={ui}
        direction={direction}
        onDirectionChange={setDirection}
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        data-testid="MovementsFilterBar__stockDrill" />
      <div className="flex flex-wrap gap-2">
        <Input
          className="flex-1 min-w-[10rem]"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={ui('stockReportSearchMovements')}
          aria-label={ui('stockReportSearchMovements')}
          data-testid="DynamicStockDrill__search"
        />
        <ReportSelect
          className="w-auto min-w-40"
          value={type}
          onChange={setType}
          options={[{ value: '', label: ui('stockReportAllTypes') }, ...types.map((t) => ({ value: t, label: ui(movementKindLabelKey(t)) }))]}
          ariaLabel={ui('stockReportDocType')}
          testId="DynamicStockDrill__type"
          data-testid="ReportSelect__508f54" />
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
          {/* "0 movimientos, … Haz clic en una fila…" would point at rows that do not exist: the empty-table line says it. With the
              search or the type filter on, the count is of the rows shown out of all the product's movements ("2 de 35 movimientos"). */}
          {shown.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="DynamicStockDrill__count">
              {countText}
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
      <Table className="text-sm" data-testid="Table__508f54">
        <TableHeader data-testid="TableHeader__508f54">
          <TableRow className="hover:bg-transparent" data-testid="TableRow__508f54">
            <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('stockReportReference')}</TableHead>
            <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('stockReportProduct')}</TableHead>
            {manyWarehouses && <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('stockReportWarehouse')}</TableHead>}
            <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui(isInventory ? 'stockReportAdjustment' : 'stockReportQuantity')}</TableHead>
            <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('stockReportUnitCost')}</TableHead>
            <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('stockReportAmount')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody data-testid="TableBody__508f54">
          {lines.map((l, i) => {
            const mine = l.product_id === target.productId;
            return (
              <TableRow key={`${l.line_no}-${i}`} className={cn(mine && 'bg-primary/10 font-semibold')} {...(mine ? { 'data-source': true } : {})} data-testid="DynamicStockDrill__docLine">
                <TableCell className={cell} data-testid="TableCell__508f54">{l.product_value}</TableCell>
                <TableCell className={cell} data-testid="TableCell__508f54">{l.product_name}</TableCell>
                {manyWarehouses && <TableCell className={cell} data-testid="TableCell__508f54">{l.warehouse_name}</TableCell>}
                <TableCell className={num} data-testid="TableCell__508f54">{qtyText(l)}</TableCell>
                <TableCell className={num} data-testid="TableCell__508f54">{l.unit_cost == null ? '—' : formatCurrency(currency ?? null, l.unit_cost)}</TableCell>
                <TableCell className={num} data-testid="TableCell__508f54">{l.unit_cost == null ? '—' : formatCurrency(currency ?? null, Math.abs(Number(l.qty) || 0) * Number(l.unit_cost))}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        <TableFooter data-testid="TableFooter__508f54">
          <TableRow className="font-semibold" data-testid="DynamicStockDrill__docTotal">
            <TableCell
              className={cell}
              colSpan={manyWarehouses ? 5 : 4}
              data-testid="TableCell__508f54">{ui('stockReportTotal')}</TableCell>
            <TableCell className={num} data-testid="TableCell__508f54">{formatCurrency(currency ?? null, total)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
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
        {head.status_name && <StatusTag status={head.status_code} label={head.status_name} data-testid="DynamicStockDrill__docStatus" />}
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
        <span className="text-xs font-semibold tracking-wide text-muted-foreground">{ui('stockReportRelated')}</span>
        {related.length
          ? related.map((label) => <Tag key={label} variant="neutral" label={label} data-testid="Tag__508f54" />)
          : <span className="text-xs text-muted-foreground">{ui('stockReportRelatedNone')}</span>}
      </div>
    </div>
  );
}

/** The movement's own line, when the source document cannot be read in full (no contract for its kind): what the row says. */
function MovementLine({ movement, target, currency }) {
  const ui = useUI();
  return (
    <Table className="text-sm" data-testid="Table__508f54">
      <TableHeader data-testid="TableHeader__508f54">
        <TableRow className="hover:bg-transparent" data-testid="TableRow__508f54">
          <TableHead className={`${head} text-left`} data-testid="TableHead__508f54">{ui('stockReportProduct')}</TableHead>
          <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('stockReportIn')}</TableHead>
          <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('stockReportOut')}</TableHead>
          <TableHead className={`${head} text-right`} data-testid="TableHead__508f54">{ui('stockReportUnitCost')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody data-testid="TableBody__508f54">
        <TableRow className="bg-primary/10 font-semibold" data-source data-testid="DynamicStockDrill__docLine">
          <TableCell className={cell} data-testid="TableCell__508f54">{target.productName}</TableCell>
          <TableCell className={num} data-testid="TableCell__508f54">{units(movement.qty_in)}</TableCell>
          <TableCell className={num} data-testid="TableCell__508f54">{units(movement.qty_out)}</TableCell>
          <TableCell className={num} data-testid="TableCell__508f54">{movement.unit_cost == null ? '—' : formatCurrency(currency ?? null, movement.unit_cost)}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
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
      <div className="text-xs font-semibold tracking-wide text-muted-foreground" data-testid="DynamicStockDrill__eyebrow">{ui('stockReportDocSource')}</div>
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
          className="self-start"
          onClick={() => {
            // A blocked pop-up returns null: the tab never opened (the step itself was already answered above).
            const tab = window.open(reportDocumentUrl(doc), '_blank');
            if (!tab) trackReportEvent(REPORT_EVENTS.DRILLDOWN, { ...session, type: 'document', outcome: 'error', errorCode: 'popup_blocked' });
          }}
          data-testid="DynamicStockDrill__openDocument"
        >
          <ArrowSquareOutIcon data-testid="ExternalLink__stockDrill" />{ui('stockReportOpenInEtendo')}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="DynamicStockDrill__noDocument">{ui('stockReportNoDocument')}</p>
      )}
    </div>
  );
}

/**
 * ETP-6417 T4 — the Stock report's drill-down side panel: Stock a fecha › product · warehouse › document. The movements step
 * lists the product's movements in the period (`period`, newest first) with the opening and closing stock and the cost;
 * a movement (any part of its row) opens its document step: the source document with all its lines, what is related to it, and
 * a button to open it in Etendo. `clickedUnits` is the report's figure: the closing stock must equal it. Emits
 * `report_drilldown` `movements` (timed) and `document` (when the document step opens).
 */
export default function DynamicStockDrillPanel({ reportTitle, target, period, orgId, scopeWarehouses = '', scopeWarehouseNames = '', currency = null, clickedUnits = null, drillWidth = null, session, onClose }) {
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
      <SheetContent
        side="right"
        resizable
        storageKey="stock-drill"
        defaultWidth={drillWidth ?? undefined}
        resizeLabel={ui('resizePanel')}
        className="w-[95vw] sm:max-w-3xl flex flex-col overflow-y-auto"
        data-testid="DynamicStockDrillPanel">
        {/* The crumbs below are the visible header (as in the prototype): the title only names the dialog for assistive tech. */}
        <SheetTitle className="sr-only" data-testid="SheetTitle__stockDrill">{crumbs[crumbs.length - 1].label}</SheetTitle>
        <SheetDescription asChild data-testid="SheetDescription__stockDrill">
          <DrillCrumbs
            crumbs={crumbs}
            label={ui('dynamicReportDrillPath')}
            prefix="DynamicStockDrill"
            data-testid="DrillCrumbs__508f54" />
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
