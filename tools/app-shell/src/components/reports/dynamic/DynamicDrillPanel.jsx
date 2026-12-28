import { useEffect, useMemo, useRef, useState } from 'react';
import { CaretRightIcon, ArrowSquareOutIcon, CircleNotchIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUI, useLocaleSwitch } from '@/i18n';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { cn } from '@/lib/utils';
import { reportDocumentUrl } from '@/components/reports/reportDocumentUrl.js';
import { docTypeLabel } from '@etendo-ai/schema-forge-cli/src/report-i18n.js';
import { useReportQuery } from './useReportQuery.js';
import { REPORT_TABLE, ReportError } from './reportChrome.jsx';
import { REPORT_EVENTS, resultOf, startReportTiming, trackReportEvent } from './reportTelemetry.js';
import {
  ENTRY_REPORT_ID, ENTRY_REQUIRED_PARAMS, LEDGER_LINE_CAP, LEDGER_REPORT_ID, entryDocument, entryParams, filterLedgerRows,
  isManualEntry, ledgerParams, ledgerReportUrl, ledgerSummary, sameAmount, sqlDateDay,
} from './drillDown.js';

const amount = (v) => formatCurrency(null, v);
// ui/table cells clip on one line by default; drill cells wrap (descriptions, account names).
const cell = `${REPORT_TABLE.cell} whitespace-normal`;
const head = `${REPORT_TABLE.cell} h-auto text-xs font-semibold text-text-primary`;
const num = `${cell} text-right tabular-nums`;

function useErrorText(error, errorCode) {
  const ui = useUI();
  if (!error) return null;
  if (errorCode === 'network') return error;
  const keys = { org_access_denied: 'reportErrorOrgAccess', report_access_denied: 'reportErrorReportAccess', report_timeout: 'reportErrorTimeout' };
  return ui(keys[errorCode] || 'dynamicReportErrorGeneric');
}

/** report_drilldown for one step, timed from the click (this mount) to its first answer. */
export function useDrillTiming(session, type, settled, errorCode) {
  const [stop] = useState(() => startReportTiming(REPORT_EVENTS.DRILLDOWN, { ...session, type }));
  const sent = useRef(false);
  useEffect(() => {
    if (!settled || sent.current) return;
    sent.current = true;
    stop(resultOf(errorCode));
  }, [settled, errorCode, stop]);
}

export function Status({ loading, error, errorCode, empty }) {
  const ui = useUI();
  const errorText = useErrorText(error, errorCode);
  if (errorText) return <ReportError testId="DynamicDrillPanel__error" data-testid="ReportError__7ed12e">{errorText}</ReportError>;
  if (loading && empty) return <CircleNotchIcon className="w-4 h-4 animate-spin text-muted-foreground" data-testid="DynamicDrillPanel__loading" />;
  if (empty) return <p className="text-sm text-muted-foreground" data-testid="DynamicDrillPanel__empty">{ui('noResults')}</p>;
  return null;
}

/** ETP-6512: "Abrir mayor completo": the same ledger in the General Ledger report, in a new tab. */
function FullLedgerLink({ params }) {
  const ui = useUI();
  const basePath = window.location.pathname.replace(/\/[^/]*$/, ''); // same pattern as the report viewer's new-tab link
  return (
    <a
      href={ledgerReportUrl({ basePath, params })}
      target="_blank"
      rel="noopener noreferrer"
      className="self-start inline-flex items-center gap-1 text-xs text-primary hover:underline"
      data-testid="DynamicDrillPanel__openFullLedger"
    >
      {ui('dynamicReportOpenFullLedger')}
      <ArrowSquareOutIcon className="w-3.5 h-3.5" data-testid="ArrowSquareOut__fullLedger" />
    </a>
  );
}

function Ledger({ params, sign, locale, dateText, onOpenEntry, session, allLines, onLoadAll, atDate = false, clicked = null, calculated = 0, canOpenFullLedger = false }) {
  const ui = useUI();
  const [search, setSearch] = useState('');
  // One line past the cap tells a capped ledger from one that has exactly the cap.
  const limit = allLines ? undefined : LEDGER_LINE_CAP + 1;
  const { data, loading, error, errorCode, settled } = useReportQuery(LEDGER_REPORT_ID, params, { locale, limit, debounceMs: 0 });
  useDrillTiming(session, 'ledger', settled, errorCode);
  const loaded = data?.rows ?? [];
  const capped = !allLines && loaded.length > LEDGER_LINE_CAP;
  const rows = useMemo(() => (capped ? loaded.slice(0, LEDGER_LINE_CAP) : loaded), [capped, loaded]);
  const summary = useMemo(() => ledgerSummary(rows, data?.openingRows, sign), [rows, data, sign]);
  const shown = useMemo(() => filterLedgerRows(rows, search), [rows, search]);
  // Opening, closing and movement carry the report row's sign (ETP-6722 CP-16), so they read like the report;
  // debit and credit stay raw. For a balance AT A DATE (ETP-6083) the closing is the amount clicked.
  const totals = [
    ['opening', 'dynamicReportOpening', summary.openingSigned],
    ['debit', 'dynamicReportDebit', summary.debit],
    ['credit', 'dynamicReportCredit', summary.credit],
    ['closing', 'dynamicReportClosing', summary.closingSigned],
    ['movement', 'dynamicReportMovement', summary.movement],
  ].filter(([key]) => !capped || key === 'opening'); // the sums of a capped ledger would be wrong
  return (
    <div className="flex flex-col gap-3 min-h-0" data-testid="DynamicDrillPanel__ledger">
      {params.dateFrom && params.dateTo && (
        <p className="text-xs text-muted-foreground" data-testid="DynamicDrillPanel__period">
          {ui('dynamicReportPeriodChip')}: <span className="font-semibold text-foreground">{dateText(params.dateFrom)} – {dateText(params.dateTo)}</span>
        </p>
      )}
      {canOpenFullLedger && <FullLedgerLink params={params} data-testid="FullLedgerLink__7ed12e" />}
      {data && (
        <dl className="grid grid-cols-5 gap-2 text-xs">
          {totals.map(([key, labelKey, value]) => (
            <div key={key} className="rounded-lg border border-border/40 p-2">
              <dt className="text-muted-foreground">{ui(labelKey)}</dt>
              <dd className="font-semibold tabular-nums" data-testid={`DynamicDrillPanel__${key}`}>{amount(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {data && sign === 'C' && (
        <p className="text-xs text-muted-foreground" data-testid="DynamicDrillPanel__signNote">{ui('dynamicReportSignNote')}</p>
      )}
      {atDate && data && !capped && clicked != null && (
        <p
          className={cn('text-xs', sameAmount(summary.closingSigned, clicked) ? 'text-status-success-foreground' : 'text-destructive')}
          data-testid="DynamicDrillPanel__closingCheck"
        >
          {ui(sameAmount(summary.closingSigned, clicked) ? 'dynamicReportClosingMatches' : 'dynamicReportClosingDiffers', { closing: amount(summary.closingSigned), clicked: amount(clicked) })}
        </p>
      )}
      {atDate && calculated !== 0 && (
        <p className="text-xs text-muted-foreground" data-testid="DynamicDrillPanel__calculatedNote">{ui('dynamicReportIncludesCalculated', { calculated: amount(calculated) })}</p>
      )}
      {capped && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="DynamicDrillPanel__capped">
          <span>{ui('dynamicReportLedgerCapped', { count: LEDGER_LINE_CAP })}</span>
          <Button variant="outline" className="h-7 text-xs" disabled={loading} onClick={onLoadAll} data-testid="DynamicDrillPanel__loadAll">
            {ui('dynamicReportLoadAllLines')}
          </Button>
        </div>
      )}
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={ui('dynamicReportSearchLines')}
        aria-label={ui('dynamicReportSearchLines')}
        data-testid="DynamicDrillPanel__search"
      />
      <Status
        loading={loading}
        error={error}
        errorCode={errorCode}
        empty={!shown.length}
        data-testid="Status__7ed12e" />
      {shown.length > 0 && (
        <Table className="text-sm" data-testid="Table__7ed12e">
          <TableHeader data-testid="TableHeader__7ed12e">
            <TableRow className="hover:bg-transparent" data-testid="TableRow__7ed12e">
              <TableHead className={`${head} text-left`} data-testid="TableHead__7ed12e">{ui('dynamicReportDate')}</TableHead>
              <TableHead className={`${head} text-left`} data-testid="TableHead__7ed12e">{ui('dynamicReportDescription')}</TableHead>
              <TableHead className={`${head} text-right`} data-testid="TableHead__7ed12e">{ui('dynamicReportDebit')}</TableHead>
              <TableHead className={`${head} text-right`} data-testid="TableHead__7ed12e">{ui('dynamicReportCredit')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody data-testid="TableBody__7ed12e">
            {shown.map((r, i) => (
              <TableRow key={`${r.fact_acct_group_id}-${i}`} data-testid="DynamicDrillPanel__ledgerRow">
                <TableCell className={cell} data-testid="TableCell__7ed12e">
                  {onOpenEntry ? (
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0"
                      onClick={() => onOpenEntry({ id: r.fact_acct_group_id, display: dateText(r.dateacct) })}
                      data-testid="DynamicDrillPanel__openEntry"
                    >
                      {dateText(r.dateacct)}
                    </Button>
                  ) : dateText(r.dateacct)}
                </TableCell>
                <TableCell className={cell} data-testid="TableCell__7ed12e">{r.groupbyname}</TableCell>
                <TableCell className={num} data-testid="TableCell__7ed12e">{amount(r.amtacctdr)}</TableCell>
                <TableCell className={num} data-testid="TableCell__7ed12e">{amount(r.amtacctcr)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function Entry({ params, locale, accountValue, session, onOpenAccount = null }) {
  const ui = useUI();
  const { data, loading, error, errorCode, settled } = useReportQuery(ENTRY_REPORT_ID, params, { locale, required: ENTRY_REQUIRED_PARAMS, debounceMs: 0 });
  useDrillTiming(session, 'entry', settled, errorCode);
  const rows = data?.rows ?? [];
  const doc = entryDocument(rows);
  const manual = isManualEntry(doc);
  // The end of the path: an entry with no window to open is a drill-down that stops here (Q5).
  const loadedWithoutDocument = rows.length > 0 && !doc;
  useEffect(() => {
    if (loadedWithoutDocument) trackReportEvent(REPORT_EVENTS.DRILLDOWN, { ...session, type: 'document', outcome: 'no_document' });
  }, [loadedWithoutDocument, session]);
  const openDocument = () => {
    // A blocked pop-up returns null: the tab never opened.
    const tab = window.open(reportDocumentUrl(doc), '_blank');
    trackReportEvent(REPORT_EVENTS.DRILLDOWN, { ...session, type: 'document', outcome: tab ? 'success' : 'error' });
  };
  return (
    <div className="flex flex-col gap-3" data-testid="DynamicDrillPanel__entry">
      <Status
        loading={loading}
        error={error}
        errorCode={errorCode}
        empty={!rows.length}
        data-testid="Status__7ed12e" />
      {rows.length > 0 && (
        <>
          {/* ETP-6722 obs 3: which entry this is. The type as the Journal list prints it (`docTypeLabel`). */}
          <dl className="grid grid-cols-3 gap-2 text-xs" data-testid="DynamicDrillPanel__entryHeader">
            {[
              ['entryNo', 'dynamicReportEntry', rows[0].entry_no],
              ['date', 'dynamicReportDate', formatCalendarDate(sqlDateDay(rows[0].dateacct), locale.replace('_', '-'))],
              ['document', 'journalDocument', [docTypeLabel(rows[0].docbasetype, rows[0].isreturn, rows[0].document_type, locale), rows[0].documentno].filter(Boolean).join(' ')],
            ].map(([key, labelKey, value]) => (
              <div key={key} className="min-w-0">
                <dt className="text-muted-foreground">{ui(labelKey)}</dt>
                <dd className="font-semibold break-words" data-testid={`DynamicDrillPanel__entry-${key}`}>{value ?? '—'}</dd>
              </div>
            ))}
          </dl>
          <Table className="text-sm" data-testid="Table__7ed12e">
            <TableHeader data-testid="TableHeader__7ed12e">
              <TableRow className="hover:bg-transparent" data-testid="TableRow__7ed12e">
                <TableHead className={`${head} text-left`} data-testid="TableHead__7ed12e">{ui('dynamicReportConcept')}</TableHead>
                <TableHead className={`${head} text-right`} data-testid="TableHead__7ed12e">{ui('dynamicReportDebit')}</TableHead>
                <TableHead className={`${head} text-right`} data-testid="TableHead__7ed12e">{ui('dynamicReportCredit')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody data-testid="TableBody__7ed12e">
              {rows.map((r, i) => (
                <TableRow
                  key={`${r.account_no}-${i}`}
                  className={cn(r.account_no === accountValue && 'bg-primary/10 font-semibold')}
                  data-source={r.account_no === accountValue || undefined}
                  data-testid="DynamicDrillPanel__entryRow"
                >
                  <TableCell className={cell} data-testid="TableCell__7ed12e">
                    {onOpenAccount ? (
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto p-0 text-left whitespace-normal"
                        onClick={() => onOpenAccount({ node_id: r.account_id, value: r.account_no, name: r.account_name, sign: 'D' })}
                        data-testid="DynamicDrillPanel__openAccount"
                      >
                        {r.account_no} - {r.account_name}
                      </Button>
                    ) : `${r.account_no} - ${r.account_name}`}
                  </TableCell>
                  <TableCell className={num} data-testid="TableCell__7ed12e">{amount(r.amtacctdr)}</TableCell>
                  <TableCell className={num} data-testid="TableCell__7ed12e">{amount(r.amtacctcr)}</TableCell>
                </TableRow>
              ))}
              <TableRow className="font-semibold hover:bg-transparent" data-testid="DynamicDrillPanel__entryTotal">
                <TableCell className={cell} data-testid="TableCell__7ed12e">{ui('dynamicReportTotalRow')}</TableCell>
                <TableCell className={num} data-testid="DynamicDrillPanel__entryTotalDebit">{amount(rows.reduce((t, r) => t + (Number(r.amtacctdr) || 0), 0))}</TableCell>
                <TableCell className={num} data-testid="DynamicDrillPanel__entryTotalCredit">{amount(rows.reduce((t, r) => t + (Number(r.amtacctcr) || 0), 0))}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          {manual && <p className="text-xs text-muted-foreground" data-testid="DynamicDrillPanel__manualEntry">{ui('dynamicReportManualEntry')}</p>}
          {doc ? (
            <Button
              variant="outline"
              className="self-start"
              onClick={openDocument}
              data-testid="DynamicDrillPanel__openDocument"
            >
              <ArrowSquareOutIcon className="w-4 h-4" data-testid="ExternalLink__7ed12e" />{ui(manual ? 'dynamicReportOpenManualEntry' : 'dynamicReportOpenDocument')}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground" data-testid="DynamicDrillPanel__noDocument">{ui('dynamicReportNoDocument')}</p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The panel's path. From an account: report › account › entry (the account goes back to its ledger). From an entry
 * (`startEntry`, ETP-6513): report › entry › account (the entry goes back to itself). The last crumb has no `go`.
 */
function drillCrumbs({ reportTitle, close, account, entry, startEntry, entryLabel, backToEntry, backToLedger }) {
  const accountCrumb = account && { key: 'account', label: `${account.value} - ${account.name}` };
  const entryCrumb = entry && { key: 'entry', label: `${entryLabel} ${entry.display}` };
  const steps = startEntry
    ? [{ ...entryCrumb, go: account ? backToEntry : null }, accountCrumb]
    : [accountCrumb && { ...accountCrumb, go: entry ? backToLedger : null }, entryCrumb && { ...entryCrumb, go: null }];
  return [{ key: 'report', label: reportTitle, go: close }, ...steps].filter(Boolean);
}

/** The breadcrumb of a drill panel: each crumb with a `go` is a button back to its step; `prefix` names the test ids (`<prefix>__crumb-<key>`). */
export function DrillCrumbs({ crumbs, label, prefix = 'DynamicDrillPanel' }) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
      {crumbs.map((c, i) => (
        <span key={c.key} className="inline-flex items-center gap-1">
          {i > 0 && <CaretRightIcon className="w-3 h-3" aria-hidden="true" data-testid="ChevronRight__7ed12e" />}
          {c.go
            ? <button type="button" className="rounded-sm hover:text-foreground hover:underline focus-visible:outline focus-visible:outline-2" onClick={c.go} data-testid={`${prefix}__crumb-${c.key}`}>{c.label}</button>
            : <span aria-current="page" className="font-medium text-foreground" data-testid={`${prefix}__crumb-${c.key}`}>{c.label}</span>}
        </span>
      ))}
    </nav>
  );
}

/**
 * ETP-6080 F9 — the drill-down side panel: report › account (its ledger, with the view's period and
 * filters) › entry (the whole entry, source account highlighted) › document (new tab). Each crumb
 * goes back to its step. An entry whose table has no window mapped ends the drill-down there (Q5).
 * Each step emits `report_drilldown` (ledger / entry timed, document when the tab opens).
 *
 * ETP-6513: `startEntry` (`{ id, display }`) opens the panel at an entry instead (the Journal: report › entry ›
 * document); each line's account then opens that account's ledger with the view's period and filters (report › entry
 * › account), and the entry crumb goes back.
 *
 * ETP-6512: `startEntry.accountValue` highlights that account's lines (the General Ledger's line opens its entry), and
 * `canOpenFullLedger` adds "Abrir mayor completo" to the ledger step (the General Ledger report itself, in a new tab).
 */
export default function DynamicDrillPanel({ reportTitle, account: startAccount = null, startEntry = null, range = null, queryParams, session, canOpenEntry = true, canOpenLedger = true, canOpenFullLedger = false, atDate = false, clicked = null, calculated = 0, drillWidth = null, onClose }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const [openedEntry, setEntry] = useState(null);
  const [lineAccount, setLineAccount] = useState(null);
  const [allLines, setAllLines] = useState(false);
  const entry = startEntry ?? openedEntry;
  const account = startEntry ? lineAccount : startAccount;
  const dateText = (raw) => (raw ? formatCalendarDate(sqlDateDay(raw), locale.replace('_', '-')) : '');
  const ledger = useMemo(() => account && ledgerParams(queryParams, account, range, { atDate }), [account, range, queryParams, atDate]);
  const entryQuery = useMemo(() => entry && entryParams(queryParams, entry.id), [entry, queryParams]);
  const close = () => { setEntry(null); setLineAccount(null); setAllLines(false); onClose(); };
  const crumbs = drillCrumbs({
    reportTitle, close, account, entry, startEntry, entryLabel: ui('dynamicReportEntry'),
    backToEntry: () => { setLineAccount(null); setAllLines(false); },
    backToLedger: () => setEntry(null),
  });
  // The step shown: the entry opened from the ledger, or (from an entry) the ledger of a line's account.
  const showLedger = startEntry ? Boolean(account) : Boolean(account) && !entry;

  return (
    <Sheet
      open={Boolean(startAccount || startEntry)}
      onOpenChange={(open) => !open && close()}
      data-testid="Sheet__7ed12e">
      <SheetContent
        side="right"
        resizable
        storageKey="report-drill"
        defaultWidth={drillWidth ?? undefined}
        resizeLabel={ui('resizePanel')}
        className="w-[90vw] sm:max-w-2xl flex flex-col overflow-y-auto"
        data-testid="DynamicDrillPanel">
        <SheetTitle className="text-base" data-testid="SheetTitle__7ed12e">{crumbs[crumbs.length - 1].label}</SheetTitle>
        <SheetDescription asChild data-testid="SheetDescription__7ed12e">
          <DrillCrumbs crumbs={crumbs} label={ui('dynamicReportDrillPath')} data-testid="DrillCrumbs__7ed12e" />
        </SheetDescription>
        {showLedger && <Ledger
          params={ledger}
          sign={account?.sign}
          atDate={atDate}
          clicked={clicked}
          calculated={calculated}
          locale={locale}
          dateText={dateText}
          onOpenEntry={canOpenEntry && !startEntry ? setEntry : null}
          session={session}
          allLines={allLines}
          onLoadAll={() => setAllLines(true)}
          canOpenFullLedger={canOpenFullLedger}
          data-testid="Ledger__7ed12e" />}
        {entry && !showLedger && <Entry
          key={entry.id}
          params={entryQuery}
          locale={locale}
          accountValue={account?.value ?? startEntry?.accountValue}
          session={session}
          onOpenAccount={startEntry && canOpenLedger ? setLineAccount : null}
          data-testid="Entry__7ed12e" />}
      </SheetContent>
    </Sheet>
  );
}
