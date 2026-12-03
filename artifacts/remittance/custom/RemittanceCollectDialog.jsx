import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from '@/lib/notify.jsx';
import { useLocaleSwitch, useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import ActionChoiceModal from '@/components/contract-ui/ActionChoiceModal.jsx';
import { InfoBanner } from '@/components/InfoBanner';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { useCurrency } from '@/hooks/useCurrency';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { fetchLinesTotal } from './remittanceDueItemsApi.js';
import { fileActionErrorMessage, markRemittanceCollected } from './remittanceFileApi.js';
import RemittanceStatusChange, { RemittanceBannerText } from './RemittanceStatusChange.jsx';
import { directionalKey, settledStatusFor, useRemittanceDirection } from './remittanceDirection.js';

/**
 * ETP-6247 — «Pasar a Cobrada» / «Pasar a Pagada» (`markCollected`, `confirmModal`, routed by
 * RemittanceProcessConfirmModal): the bank collected (or paid) the remittance. It leaves from the
 * remittance's current status, Pendiente de envío (PR) or Enviada al banco (SB), so the «from» chip is
 * that status; the wording and the «to» chip follow the remittance's direction (CP-14,
 * remittanceDirection.js): a payment remittance reads «Pagada», «pago», «proveedores». Built on
 * ActionChoiceModal with no options, like the return dialog. It shows what is settled (receipts,
 * total, the remittance's fecha esperada, which is the settlement date) and tells what it
 * does (ETP-6516: a blue «Efectos de la confirmación» banner, as in the Figma): the payments are settled at that date and the invoices become collected. It posts the
 * action itself; success toasts, refreshes the record and closes, a refusal toasts (translated)
 * and keeps the dialog open.
 */
export default function RemittanceCollectDialog({ record, apiBaseUrl, onRefresh, onClose }) {
  const ui = useUI();
  // ETP-6516 — the lines carry no currency: use the session currency, as the lines grid does (EUR-only remittances).
  const sessionCurrency = useCurrency();
  const { locale } = useLocaleSwitch();
  const apiFetch = useApiFetch(apiBaseUrl);
  const remittanceId = record?.id;
  const [totals, setTotals] = useState(null);
  const [busy, setBusy] = useState(false);
  const direction = useRemittanceDirection(record, apiFetch);
  const key = (base) => ui(directionalKey(base, direction));

  useEffect(() => {
    let cancelled = false;
    fetchLinesTotal(apiFetch, remittanceId).then((result) => { if (!cancelled) setTotals(result); });
    return () => { cancelled = true; };
  }, [apiFetch, remittanceId]);

  const handleCollect = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await markRemittanceCollected(apiFetch, remittanceId);
      toast.success(key('remittanceCollectedSuccess'));
      onRefresh?.();
      onClose?.();
    } catch (err) {
      toast.error(fileActionErrorMessage(err, ui, directionalKey('remittanceMarkCollectedError', direction)));
      setBusy(false);
    }
  };

  const content = (
    <ActionChoiceModal
      title={key('remittanceCollectTitle')}
      summaryColumns={[
        { key: 'count', label: ui('remittanceConfirmInvoices'), testId: 'remittance-collect-count' },
        { key: 'total', label: ui('remittanceConfirmTotal'), testId: 'remittance-collect-total' },
        { key: 'date', label: ui('remittanceConfirmDueDate'), testId: 'remittance-collect-date' },
      ]}
      summaryData={{
        count: totals?.count ?? '—',
        total: formatCurrency(sessionCurrency, totals?.total),
        date: record?.dueDate ? formatCalendarDate(record.dueDate, locale) : '—',
      }}
      options={[]}
      onCancel={() => { if (!busy) onClose?.(); }}
      onContinue={handleCollect}
      loading={busy}
      primaryLabel={key('remittanceCollectAction')}
      loadingLabel={key('remittanceCollectAction')}
      primaryTone="primary"
      testId="remittance-collect-dialog"
      data-testid="ActionChoiceModal__remittance-collect">
      <div className="flex flex-col gap-5">
        <RemittanceStatusChange from={record?.remittanceStatus === 'PR' ? 'PR' : 'SB'} to={settledStatusFor(direction)} data-testid="RemittanceStatusChange__collect" />
        <InfoBanner tone="info" dismissible={false} data-testid="remittance-collect-warning">
          <RemittanceBannerText title={ui('remittanceCollectEffectsTitle')}>{key('remittanceCollectWarning')}</RemittanceBannerText>
        </InfoBanner>
      </div>
    </ActionChoiceModal>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
