import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SIF_OPEN_SEND_EVENT, getSifBodyKey, isSifSendRequestFor } from './sifSending.js';
import SifSendingModal from './SifSendingModal.jsx';

function notifyInvoiceUpdated(specName, invoiceId) {
  window.dispatchEvent(new CustomEvent(`${specName}:invoice-updated`, { detail: { invoiceId } }));
}

/**
 * Hosts the "send to the fiscal system" modal for the invoice open in the form view,
 * on behalf of the form kebab entry (`SifSendMenuItem`).
 *
 * ETP-5700 — the kebab cannot keep the modal: `DetailMoreActionsMenu` unmounts its
 * content as soon as the menu closes. The invoice window mounts this host next to its
 * form (`sales-invoice/index.jsx`, `purchase-invoice/index.jsx`) unconditionally, so the
 * request is never lost. The kebab entry already computed the pending targets with
 * `useInvoiceSifSending`, so the host only opens the modal for them.
 *
 * Once a send finishes it fires `${specName}:invoice-updated`, the event the window's
 * topbar already listens to in order to force-refresh the record (and with it the fiscal
 * badges), and fires it again when the modal closes. ETP-6759: it used to fire only on close
 * and only when a target succeeded, so a refused send left the header on «Pendiente» although
 * the fiscal status had changed to Error, and a success kept the old badge behind the result
 * dialog. Any finished send can change the fiscal status, so the outcome does not matter.
 *
 * @param {object} props
 * @param {string} props.apiBaseUrl the window's NEO base (`/sws/neo/<spec>`)
 * @param {string} props.recordId the open invoice id
 */
export default function SifSendModalHost({ apiBaseUrl, recordId }) {
  const specName = apiBaseUrl?.split('/').filter(Boolean).pop() || 'sales-invoice';
  const base = (apiBaseUrl || '').replace(/\/[^/]+$/, '');
  const [request, setRequest] = useState(null);
  const sentRef = useRef(false);

  useEffect(() => {
    if (!recordId) return undefined;
    const onRequest = (event) => {
      if (!isSifSendRequestFor(event, specName, recordId)) return;
      const pendingTargets = event.detail?.pendingTargets;
      if (!pendingTargets?.sendSii && !pendingTargets?.sendTbai) return;
      sentRef.current = false;
      setRequest({ recordId: event.detail.recordId, pendingTargets });
    };
    window.addEventListener(SIF_OPEN_SEND_EVENT, onRequest);
    return () => window.removeEventListener(SIF_OPEN_SEND_EVENT, onRequest);
  }, [specName, recordId]);

  if (!request || typeof document === 'undefined') return null;

  return createPortal(
    <SifSendingModal
      pendingTargets={request.pendingTargets}
      bodyKey={getSifBodyKey(specName, request.pendingTargets)}
      base={base}
      specName={specName}
      recordId={request.recordId}
      titleId="send-to-sif-menu-title"
      onClose={() => {
        const sent = sentRef.current;
        sentRef.current = false;
        setRequest(null);
        if (sent) notifyInvoiceUpdated(specName, request.recordId);
      }}
      onAfterSend={() => {
        sentRef.current = true;
        notifyInvoiceUpdated(specName, request.recordId);
      }}
      data-testid="SifSendingModal__menuHost" />,
    document.body,
  );
}
