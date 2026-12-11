import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRightIcon, CircleNotchIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { useMenuLabel, useUI } from '@/i18n';
import { useAuth, useWindowAccess } from '@/auth/AuthContext.jsx';
import { useApiFetch } from '@/auth/useApiFetch.js';
import InvoicePreview from '@/windows/custom/shared/InvoicePreview.jsx';
import { SALES_RELATED_DOCS, PURCHASE_RELATED_DOCS } from '@/components/related-documents';
import { useDialogFocusTrap } from './ActionChoiceModal.jsx';
import { specApiBase } from './invoicePreviewTarget.js';

/**
 * ETP-6516 — the invoice documents this drawer can preview, by spec. `windowId` is the Classic AD
 * window the spec's access tier is read from (the same ids the sales / purchase invoice windows
 * guard themselves with, so a read-only tier hides the preview's writes exactly as it does there).
 *
 * Sales invoices preview with their generated PDF (`useInvoicePdf`, through `InvoicePreview`).
 * Purchase invoices have no generated report: their left panel is the supplier's own document
 * (the attachment slot), the summary and the sections are the same.
 */
export const INVOICE_PREVIEW_SPECS = {
  'sales-invoice': { windowId: '167', menuKey: 'Sales Invoice', relatedDocs: SALES_RELATED_DOCS['sales-invoice'] },
  'purchase-invoice': { windowId: '183', menuKey: 'Purchase Invoice', relatedDocs: PURCHASE_RELATED_DOCS['purchase-invoice'] },
};

// A preview layer on top of a modal: it takes focus, restores it to the opener on close, keeps Tab
// inside (the shared dialog trap, which stands down for a modal stacked on top of it) and closes on
// Escape. Escape is ignored while something inside has its own layer open (the payment or send
// modal the preview launches: it is a second child of the drawer) or when an inner control already
// consumed the key, so only the top layer closes and the picker underneath is never touched.
function useDrawerKeyboard(ref, onClose) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useDialogFocusTrap(ref);

  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.focus?.();
    return () => {
      if (opener && opener !== document.body && opener.isConnected) opener.focus?.();
    };
  }, [ref]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const drawer = ref.current;
      if (!drawer || drawer.children.length > 1) return;
      const active = document.activeElement;
      if (active && active !== document.body && !drawer.contains(active)) return;
      event.preventDefault();
      onCloseRef.current?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ref]);
}

function useInvoiceRecord(spec, recordId, apiBaseUrl) {
  const apiFetch = useApiFetch(specApiBase(apiBaseUrl, spec));
  const [state, setState] = useState({ status: 'loading', invoice: null });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading', invoice: null });
    (async () => {
      try {
        const res = await apiFetch(`/header/${encodeURIComponent(recordId)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const invoice = json?.response?.data?.[0] ?? json?.data?.[0] ?? null;
        if (!invoice?.id) throw new Error('empty');
        if (!cancelled) setState({ status: 'ready', invoice });
      } catch {
        if (!cancelled) setState({ status: 'error', invoice: null });
      }
    })();
    return () => { cancelled = true; };
  }, [apiFetch, recordId]);

  return state;
}

// While the record loads, or when it cannot be read: the same right-hand card, with the way out
// («Abrir factura» still works, it opens the full window) so the user is never stuck on a spinner.
function DrawerFallback({ failed, onClose, onOpen }) {
  const ui = useUI();
  return (
    <div className="fixed inset-0 bg-foreground/30" onClick={onClose} data-testid="invoice-preview-drawer-fallback">
      <div
        className="absolute bottom-2 right-2 top-2 flex w-[380px] max-w-[calc(100vw-16px)] flex-col rounded-xl bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted"
          aria-label={ui('close')}
          data-testid="invoice-preview-drawer-close"
        >
          <XIcon size={16} data-testid="X__invoice-preview-drawer" />
        </button>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          {failed ? (
            <>
              <WarningCircleIcon className="h-8 w-8 text-status-warning-foreground" data-testid="AlertCircle__invoice-preview-drawer" />
              <p className="text-sm text-muted-foreground" role="alert">{ui('invoicePreviewLoadError')}</p>
              <Button size="sm" variant="outline" onClick={onOpen} className="gap-1" data-testid="invoice-preview-drawer-open">
                <ArrowUpRightIcon data-testid="ArrowUpRight__invoice-preview-drawer" />
                {ui('invoicePreviewOpen')}
              </Button>
            </>
          ) : (
            <div className="flex items-center gap-2 text-muted-foreground" role="status">
              <CircleNotchIcon className="h-5 w-5 animate-spin" data-testid="Loader2__invoice-preview-drawer" />
              <span className="text-sm">{ui('loading')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * ETP-6516 — an invoice PREVIEW side drawer over the current window: what Facturas de venta shows
 * when a row is clicked (title and contact, header actions, summary card, collections / payments,
 * emails, related documents, and the PDF on the left), for a host that must not take the user out
 * of the page it is in (the remittance, from a line or from the picker).
 *
 * It reuses `InvoicePreview` (the same component the sales and purchase invoice windows render),
 * fed by the record read from `<spec>/header/<id>`. The PDF stays graceful: a failed render shows
 * `InvoicePreview`'s own «No se pudo generar el PDF» state and the rest keeps working. «Abrir
 * factura» (the preview's last action) closes the drawer and navigates to the invoice window, the
 * old behaviour of the link.
 *
 * Close with ✕, the backdrop (both animated, `GenericPreviewModal`) or Escape. It is a portal at
 * z-60, above the z-50 modals (a picker keeps its state underneath).
 *
 * @param {string} spec         `sales-invoice` | `purchase-invoice` (`INVOICE_PREVIEW_SPECS`)
 * @param {string} recordId     the invoice id
 * @param {string} apiBaseUrl   the HOST window's NEO base; the invoice spec's base is derived from it
 * @param {Function} onClose
 */
export default function InvoicePreviewDrawer({ spec, recordId, apiBaseUrl, onClose }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const navigate = useNavigate();
  const { token } = useAuth();
  const config = INVOICE_PREVIEW_SPECS[spec];
  const tier = useWindowAccess(config?.windowId);
  const { status, invoice } = useInvoiceRecord(spec, recordId, apiBaseUrl);
  const drawerRef = useRef(null);
  useDrawerKeyboard(drawerRef, onClose);

  const openInvoice = useCallback(() => {
    onClose?.();
    navigate(`/${spec}/${recordId}`);
  }, [navigate, onClose, spec, recordId]);

  if (!config) return null;
  const label = status === 'ready' ? `${tMenu(config.menuKey)} ${invoice.documentNo ?? ''}`.trim() : ui('loading');

  return createPortal(
    <div
      ref={drawerRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      className="fixed inset-0 z-[60] outline-none"
      data-testid="invoice-preview-drawer"
    >
      {status === 'ready' ? (
        <InvoicePreview
          invoice={invoice}
          specName={spec}
          relatedDocs={config.relatedDocs}
          token={token}
          apiBaseUrl={specApiBase(apiBaseUrl, spec)}
          windowName={spec}
          readOnly={tier === 'read-only'}
          editAction={{ labelKey: 'invoicePreviewOpen', icon: ArrowUpRightIcon }}
          onClose={onClose}
          onEdit={openInvoice}
          data-testid="InvoicePreview__invoice-preview-drawer" />
      ) : (
        <DrawerFallback failed={status === 'error'} onClose={onClose} onOpen={openInvoice} data-testid="DrawerFallback__invoice-preview-drawer" />
      )}
    </div>,
    document.body,
  );
}
