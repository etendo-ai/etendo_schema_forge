import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { DownloadSimpleIcon, WarningIcon, ReceiptIcon, UserIcon, StackIcon, CheckCircleIcon, CalendarBlankIcon } from '@phosphor-icons/react';
import { toast } from '@/lib/notify.jsx';
import { useLocaleSwitch, useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { getApiBase } from '@/hooks/useNeoResource.js';
import { StatusTag } from '@/components/ui/status-tag';
import { TruncatedText } from '@/components/ui/truncated-text';
import ActionChoiceModal from '@/components/contract-ui/ActionChoiceModal.jsx';
import { InfoBanner } from '@/components/InfoBanner';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { useCurrency } from '@/hooks/useCurrency';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { fetchLinesTotal } from './remittanceDueItemsApi.js';
import {
  GROUPING_NONE,
  confirmRemittance,
  downloadRemittanceFile,
  fetchFileReadiness,
  fileActionErrorMessage,
  problemsFromError,
} from './remittanceFileApi.js';
import { AccountLogoAvatar } from '@/components/financial-accounts/AccountLogoAvatar';
import { fetchAccountLogo, fetchSepaFileData } from './sepaFileDataApi.js';
import { ReadinessProblemsBlock } from './RemittanceFileCard.jsx';
import { RemittanceBannerText } from './RemittanceStatusChange.jsx';
import { directionalKey, useRemittanceDirection } from './remittanceDirection.js';

/** The grouping param declared on processOverrides.confirm (its options and default), if any. */
export function groupingParam(process) {
  return (process?.params ?? []).find((p) => p?.key === 'grouping') ?? null;
}

/**
 * What the dialog summarizes: the readiness `summary` when the backend sends it (distinct invoices),
 * otherwise the lines grid summary (a count of LINES, labelled as receipts) and the header's due date.
 */
export function confirmSummary(readiness, linesTotal, record) {
  const summary = readiness?.summary;
  if (summary && (summary.invoiceCount != null || summary.totalAmount != null)) {
    return {
      countKey: summary.invoiceCount != null ? 'remittanceConfirmInvoices' : 'remittanceConfirmReceipts',
      count: summary.invoiceCount ?? summary.lineCount,
      total: summary.totalAmount,
      currency: summary.currency,
      dueDate: summary.dueDate ?? record?.dueDate ?? null,
    };
  }
  return {
    countKey: 'remittanceConfirmReceipts',
    count: linesTotal?.count ?? null,
    total: linesTotal?.total ?? null,
    currency: null,
    dueDate: record?.dueDate ?? null,
  };
}

// What each grouping option means, shown under its card (ActionChoiceModal needs a description), and the
// label key a card falls back to when its option carries none (the single «Sin agrupar» card without a param).
const GROUPING_CARD = {
  [GROUPING_NONE]: { labelKey: 'remittanceGroupingNone', descriptionKey: 'remittanceGroupingNoneDescription', icon: ReceiptIcon },
  // ETP-6247 — GGP: one payment per business partner, whatever the due dates (the backend's own
  // grouping value next to P and GGPD). One person icon, where GGPD's stack icon (the Figma one for a
  // grouped card) reads «several».
  GGP: { descriptionKey: 'remittanceGroupingByBpDescription', icon: UserIcon },
  GGPD: { descriptionKey: 'remittanceGroupingByBpAndDueDateDescription', icon: StackIcon },
};

// ETP-6247 (CP-14) — the grouping texts that name the counterpart («cliente», «cobro», «recibo») and
// have a payment variant (`<key>Payment`: «proveedor», «transferencia», «pago»).
const PAYMENT_WORDED_KEYS = new Set([
  'remittanceGroupingByBp', 'remittanceGroupingByBpAndDueDate', 'remittanceGroupingNoneDescription',
  'remittanceGroupingByBpDescription', 'remittanceGroupingByBpAndDueDateDescription',
]);

/** The key worded for the direction when it has a payment variant, else the key itself. */
export function groupingTextKey(key, direction) {
  return PAYMENT_WORDED_KEYS.has(key) ? directionalKey(key, direction) : key;
}

/** The choice cards: the grouping param's options, or the single «Sin agrupar» card without a param. */
function groupingOptions(param, ui, direction = null) {
  const options = param?.options?.length ? param.options : [{ value: GROUPING_NONE }];
  return options.map((option) => {
    const card = GROUPING_CARD[option.value] ?? {};
    return {
      id: option.value,
      label: ui(groupingTextKey(option.label ?? card.labelKey, direction)),
      description: card.descriptionKey ? ui(groupingTextKey(card.descriptionKey, direction)) : '',
      icon: card.icon,
      testId: `remittance-confirm-grouping-${option.value}`,
    };
  });
}

// Confirming leaves the remittance Pendiente de envío (PR); it no longer settles anything.
const CONFIRMED_STATUS = { PR: { key: 'remittanceStatusPr', tone: 'warning' }, SB: { key: 'remittanceStatusSb', tone: 'blue' } };

/** «ES91 •••• •••• 1234»: the country and check digits and the last four characters of an IBAN. */
export function maskIban(iban) {
  const value = String(iban ?? '').replace(/\s+/g, '').toUpperCase();
  return value.length > 8 ? `${value.slice(0, 4)} •••• •••• ${value.slice(-4)}` : value;
}

// ETP-6516 (Figma «Remesa confirmada»): one cell of the summary card, a small muted label over a
// bold value and an optional muted sub-line; `wide` spans both columns of the card's grid.
function ConfirmedCell({ label, subline, wide = false, children, testId }) {
  return (
    <div className={`flex flex-col gap-1 px-6 py-4 ${wide ? 'col-span-2' : ''}`} data-testid={testId}>
      <span className="text-xs text-[hsl(var(--muted-foreground))]">{label}</span>
      <span className="flex min-w-0 items-center gap-2 text-base font-semibold text-foreground">{children}</span>
      {subline && <TruncatedText text={subline} className="min-w-0 text-xs text-[hsl(var(--muted-foreground))]" data-testid="TruncatedText__confirmed-subline" />}
    </div>
  );
}

/** «Adeudo SEPA» (a direct debit scheme) or «Transferencia SEPA» (a credit transfer), from the readiness scheme. */
export function schemeLabelKey(scheme) {
  if (scheme === 'CORE' || scheme === 'B2B') return 'remittanceConfirmedSchemeDebit';
  if (scheme === 'SCT') return 'remittanceConfirmedSchemeTransfer';
  return null;
}

/**
 * ETP-6247 — the success step of «Confirmar remesa» («¡Remesa confirmada!»), in the same modal:
 * a «Resumen de remesa» card (ETP-6516, Figma: remittance, status chip | total, invoices | fecha
 * esperada, type + scheme | account with a masked IBAN) and «Descargar fichero» (the on-the-fly `downloadFile`, as everywhere else: the file is
 * not stored on the remittance), «Cerrar». Nothing is downloaded by itself. Every way of leaving (Cerrar, ×, Esc, the backdrop) goes through
 * `onFinish`, which closes it (the page behind was already refreshed when `confirm` succeeded).
 */
function ConfirmedStep({ record, summary, result, scheme, apiBaseUrl, onFinish }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch(apiBaseUrl);
  const rootApiFetch = useApiFetch(useMemo(() => getApiBase(), []));
  const [account, setAccount] = useState(null);
  const [logo, setLogo] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(null);

  useEffect(() => {
    if (!record?.financialAccount) return undefined;
    let cancelled = false;
    fetchSepaFileData(apiFetch, record.id, record.financialAccount, record.organization ?? null)
      .then((data) => { if (!cancelled) setAccount(data); })
      .catch(() => {});
    fetchAccountLogo(rootApiFetch, record.financialAccount).then((found) => { if (!cancelled) setLogo(found); });
    return () => { cancelled = true; };
  }, [apiFetch, rootApiFetch, record?.id, record?.financialAccount, record?.organization]);

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadRemittanceFile(apiFetch, record.id);
    } catch (err) {
      setDownloadError(fileActionErrorMessage(err, ui, 'remittanceFileDownloadError'));
    } finally {
      setDownloading(false);
    }
  };

  const type = record?.['remittanceType$_identifier'];
  const accountName = account?.accountName ?? record?.['financialAccount$_identifier'] ?? '';
  const accountIban = account?.iban ? maskIban(account.iban) : null;
  const schemeKey = schemeLabelKey(scheme);
  const statusChip = CONFIRMED_STATUS[result.status];
  const content = (
    <ActionChoiceModal
      title={(
        <span className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-status-success text-status-success-foreground" aria-hidden="true">
            <CheckCircleIcon size={24} data-testid="CheckCircle__confirmed" />
          </span>
          {ui('remittanceConfirmedTitle')}
        </span>
      )}
      options={[]}
      onCancel={onFinish}
      onContinue={handleDownload}
      loading={downloading}
      error={downloadError}
      primaryLabel={ui('remittanceFileDownload')}
      loadingLabel={ui('remittanceFileDownload')}
      primaryTone="primary"
      primaryIcon={<DownloadSimpleIcon size={20} aria-hidden="true" data-testid="Download__confirmed" />}
      cancelLabel={ui('close')}
      width={700}
      testId="remittance-confirmed-dialog"
      data-testid="ActionChoiceModal__remittance-confirmed">
      <div className="flex flex-col gap-4" data-testid="remittance-confirmed-body">
        <p className="m-0 text-sm leading-6 text-foreground" data-testid="remittance-confirmed-subtitle">
          {ui('remittanceConfirmedSubtitle')}
        </p>
        <div className="flex flex-col gap-2 rounded-lg bg-[hsl(var(--muted))]/60 p-1">
          <p className="m-0 px-3 pt-2 text-sm font-medium text-foreground" data-testid="remittance-confirmed-heading">{ui('remittanceConfirmedSummary')}</p>
          <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-[hsl(var(--border-subtle))] bg-card [&>*]:border-b [&>*]:border-[hsl(var(--border-subtle))] [&>*:nth-child(odd):not(:first-child)]:border-l [&>*:nth-last-child(-n+2)]:border-b-0" data-testid="remittance-confirmed-summary">
            <ConfirmedCell wide label={ui('remittanceConfirmedRemittance')} testId="remittance-confirmed-name">
              {[record?.documentNo, record?.name].filter(Boolean).join(' · ') || '—'}
            </ConfirmedCell>
            <ConfirmedCell label={ui('remittanceConfirmedStatus')} testId="remittance-confirmed-status">
              {statusChip && <StatusTag status={result.status} label={ui(statusChip.key)} tone={statusChip.tone} data-testid="StatusTag__confirmed" />}
            </ConfirmedCell>
            <ConfirmedCell label={ui('remittanceConfirmTotal')} testId="remittance-confirmed-total">
              <span className="tabular-nums">{formatCurrency(summary.currency, summary.total)}</span>
            </ConfirmedCell>
            <ConfirmedCell label={ui(summary.countKey)} testId="remittance-confirmed-count">{summary.count ?? '—'}</ConfirmedCell>
            <ConfirmedCell label={ui('remittanceConfirmDueDate')} testId="remittance-confirmed-due-date">
              <CalendarBlankIcon size={16} aria-hidden="true" className="text-[hsl(var(--muted-foreground))]" data-testid="CalendarBlank__confirmed" />
              {summary.dueDate ? formatCalendarDate(summary.dueDate, locale) : '—'}
            </ConfirmedCell>
            {type && (
              <ConfirmedCell label={ui('remittanceConfirmedType')} subline={schemeKey ? ui(schemeKey) : null} testId="remittance-confirmed-type">{type}</ConfirmedCell>
            )}
            {accountName && (
              <ConfirmedCell label={ui('remittanceConfirmedAccount')} subline={accountIban} testId="remittance-confirmed-account">
                <AccountLogoAvatar account={{ type: 'B', ...logo }} data-testid="AccountLogoAvatar__confirmed" />
                <TruncatedText text={accountName} className="w-auto min-w-0 flex-1" data-testid="TruncatedText__confirmed-account" />
              </ConfirmedCell>
            )}
          </div>
        </div>
      </div>
    </ActionChoiceModal>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}

/**
 * ETP-6247 — «Confirmar» of a remittance (processOverrides.confirm, `confirmModal`), built on
 * ActionChoiceModal (the Figma «PopUps» confirm: summary strip, choice cards, footer), like the
 * follow-up document modal. The grouping is the selected card (`onContinue(optionId)`). It re-checks
 * `fileReadiness` and lists any problem (Confirmar stays disabled), summarizes what is being sent
 * (invoices, total, fecha esperada), asks the grouping and warns that confirming cannot be
 * undone: the payments are created AND settled and the remittance ends Cobrada or Pagada. Confirming
 * posts the atomic `confirm` action itself (not DetailView's `handleProcess`, which would drop its
 * response) and moves to the success step, which offers «Descargar fichero» (generated on the fly by
 * `downloadFile`, nothing is stored on the remittance); the record is refreshed as soon as `confirm` succeeds
 * (CP-13), with the success step still open. The texts follow the remittance's direction (CP-14). A refusal keeps
 * the dialog open; a readiness refusal lists its problems.
 */
export default function RemittanceConfirmDialog({ process, record, apiBaseUrl, onRefresh, onClose }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch(apiBaseUrl);
  const remittanceId = record?.id;
  const param = groupingParam(process);
  const [readiness, setReadiness] = useState(null);
  const [linesTotal, setLinesTotal] = useState(null);
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const check = useCallback(async () => {
    setChecking(true);
    setCheckFailed(false);
    try {
      const [ready, totals] = await Promise.all([
        fetchFileReadiness(apiFetch, remittanceId),
        fetchLinesTotal(apiFetch, remittanceId),
      ]);
      setReadiness(ready);
      setLinesTotal(totals);
      setProblems(ready.problems);
    } catch {
      setCheckFailed(true);
    } finally {
      setChecking(false);
    }
  }, [apiFetch, remittanceId]);

  useEffect(() => { check(); }, [check]);

  // ETP-6516 — neither the readiness summary nor the lines total carry a currency: session currency fallback.
  const sessionCurrency = useCurrency();
  const baseSummary = confirmSummary(readiness, linesTotal, record);
  const summary = { ...baseSummary, currency: baseSummary.currency ?? sessionCurrency };
  const direction = useRemittanceDirection(record, apiFetch, { scheme: readiness?.scheme });
  const canConfirm = !checking && !busy && !checkFailed && readiness?.ready === true && problems.length === 0;

  const handleConfirm = async (grouping) => {
    if (!canConfirm) return;
    setBusy(true);
    try {
      const confirmed = await confirmRemittance(apiFetch, remittanceId, grouping ?? GROUPING_NONE);
      // The success step lives in this dialog's own state, so the page behind is refreshed right away
      // (CP-13: it must not keep showing «Pendiente» under the success step); the host keeps the dialog
      // mounted while it is open (ConfirmHost in RemittanceStatusSelector). It always offers the
      // download: the file is generated on the fly, nothing has to be attached first.
      setResult(confirmed);
      setBusy(false);
      onRefresh?.();
    } catch (err) {
      const refused = problemsFromError(err);
      if (refused.length > 0) setProblems(refused);
      toast.error(fileActionErrorMessage(err, ui, 'remittanceConfirmError'));
      setBusy(false);
    }
  };

  const dueDate = summary.dueDate ? formatCalendarDate(summary.dueDate, locale) : '—';
  const options = useMemo(() => groupingOptions(param, ui, direction), [param, ui, direction]);
  const defaultOptionId = options.some((o) => o.id === param?.defaultValue) ? param.defaultValue : options[0].id;
  const summaryColumns = [
    { key: 'count', label: ui(summary.countKey), testId: 'remittance-confirm-count' },
    { key: 'total', label: ui('remittanceConfirmTotal'), testId: 'remittance-confirm-total' },
    { key: 'dueDate', label: ui('remittanceConfirmDueDate'), testId: 'remittance-confirm-due-date' },
  ];
  const summaryData = {
    count: summary.count ?? '—',
    total: formatCurrency(summary.currency, summary.total),
    dueDate,
  };

  // The record was already refreshed when `confirm` succeeded; leaving the success step only closes.
  const finish = () => { onClose?.(); };
  if (result) {
    return <ConfirmedStep record={record} summary={summary} result={result} scheme={readiness?.scheme ?? null} apiBaseUrl={apiBaseUrl} onFinish={finish} data-testid="ConfirmedStep__remittance" />;
  }

  const content = (
    <ActionChoiceModal
      title={ui('remittanceConfirmTitle')}
      summaryColumns={summaryColumns}
      summaryData={summaryData}
      question={ui(param?.label ?? 'remittanceGrouping')}
      options={options}
      defaultOptionId={defaultOptionId}
      onCancel={() => { if (!busy) onClose?.(); }}
      onContinue={handleConfirm}
      loading={busy}
      primaryLabel={ui('confirm')}
      loadingLabel={ui('confirm')}
      primaryDisabled={!canConfirm}
      primaryIcon="check"
      primaryTone="primary"
      optionTone="primary"
      width={828}
      aboveOptions={(
        <InfoBanner
          tone="info"
          dismissible={false}
          data-testid="remittance-confirm-info">
          <RemittanceBannerText title={ui('remittanceConfirmInfoTitle')}>{ui(directionalKey('remittanceConfirmInfo', direction))}</RemittanceBannerText>
        </InfoBanner>
      )}
      testId="remittance-confirm-dialog"
      data-testid="ActionChoiceModal__remittance-confirm">
      <div className="flex flex-col gap-3" data-testid="remittance-confirm-body">
        {checking && <p className="m-0 text-xs text-[hsl(var(--muted-foreground))]" data-testid="remittance-confirm-checking">{ui('remittanceFileReadinessChecking')}</p>}
        {!checking && checkFailed && (
          <p className="m-0 text-sm text-[hsl(var(--muted-foreground))]" data-testid="remittance-confirm-check-failed">{ui('remittanceFileReadinessLoadError')}</p>
        )}
        {!checking && !checkFailed && problems.length > 0 && (
          <div className="flex items-start gap-3 rounded-[0_8px_8px_0] border-l-2 border-status-warning-border bg-status-warning px-4 py-2" data-testid="remittance-confirm-problems-banner">
            <WarningIcon className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-foreground" aria-hidden="true" data-testid="AlertTriangle__confirm" />
            <div className="min-w-0 flex-1">
              <ReadinessProblemsBlock
                problems={problems}
                onNavigate={onClose}
                hideIcon
                testId="remittance-confirm-problems"
                data-testid="ReadinessProblemsBlock__confirm" />
            </div>
          </div>
        )}
      </div>
    </ActionChoiceModal>
  );
  // Portal: the click comes from the detail topbar, whose ancestors must not become the containing
  // block of the modal's `position: fixed` overlay.
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
