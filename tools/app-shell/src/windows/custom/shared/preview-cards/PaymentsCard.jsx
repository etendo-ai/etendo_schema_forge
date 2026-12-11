import { useNavigate } from 'react-router-dom';
import { useUI } from '@/i18n';
import { formatCalendarDate } from '@/lib/dateOnly';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { paymentAmountOnInvoice, paymentDisplayState } from '../paymentStatuses';
import { REMITTANCE_EPSILON } from '../invoiceRemittance.js';
import { ArrowsLeftRightIcon } from '@phosphor-icons/react';
import RemittanceInfoBanner, { remittancesOf } from '../RemittanceInfoBanner.jsx';


function fmtPayDate(raw) {
  return formatCalendarDate(raw, 'es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
}

function SectionCard({ title, titleRight, children }) {
  return (
    <div className="mx-4 mt-5">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{title}</span>
        {titleRight}
      </div>
      <div className="bg-card rounded-xl border border-border-subtle overflow-hidden">
        {children}
      </div>
    </div>
  );
}

function DirBadge({ isIn, size = 26 }) {
  const bg = isIn ? 'var(--status-success-bg)' : 'var(--status-destructive-bg)';
  const color = isIn ? 'var(--status-success-fg)' : 'hsl(var(--destructive))';
  const half = Math.round(size * 0.5);
  return (
    <div style={{ width: size, height: size, borderRadius: 7, background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center', color, flexShrink: 0 }}>
      {isIn
        ? <svg width={half} height={half} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14"/><polyline points="19 12 12 19 5 12"/></svg>
        : <svg width={half} height={half} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5"/><polyline points="5 12 12 5 19 12"/></svg>}
    </div>
  );
}

const METHOD_ICONS = {
  transfer: <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7h18M3 7l4-4M3 7l4 4M21 17H3M21 17l-4-4M21 17l-4 4"/></svg>,
  card:     <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>,
  cash:     <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>,
  direct:   <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4v16M4 8h12a3 3 0 0 1 0 6H4M14 14l4 4M14 14l4-4"/></svg>,
};

function resolveMethodKey(name) {
  const s = (name || '').toLowerCase();
  if (s.includes('transferencia') || s.includes('transfer')) return 'transfer';
  if (s.includes('tarjeta') || s.includes('card')) return 'card';
  if (s.includes('efectivo') || s.includes('cash')) return 'cash';
  if (s.includes('domiciliac') || s.includes('direct')) return 'direct';
  return 'transfer';
}

// Tone + copy per display state; the pill shape itself never changes.
const STATE_TAGS = {
  error: { testid: 'payments-card-state-error', bg: 'var(--status-destructive-bg)', fg: 'var(--status-destructive-fg)', labelKey: 'cpPaymentStateError' },
  // ETP-6247 — undone by a remittance return. Same "Anulado" and destructive tone as the payment
  // window's own RPVOID badge; never "Depositado", it no longer settles anything.
  voided: { testid: 'payments-card-state-voided', bg: 'var(--status-destructive-bg)', fg: 'var(--status-destructive-fg)', labelKey: 'statusVoid' },
  // ETP-6247 — in a confirmed remittance, not collected yet. Amber like the remittance window's own
  // REM_SENT badge; never "Depositado", the money has not moved.
  remitted: { testid: 'payments-card-state-remitted', bg: 'var(--status-warning-bg)', fg: 'var(--status-warning-fg)', labelKey: 'statusRemSent' },
  // ETP-6247 CP-54 — confirmed but not executed: nothing moved, so never "Depositado".
  awaitingExecution: { testid: 'payments-card-state-awaiting-execution', bg: 'var(--status-warning-bg)', fg: 'var(--status-warning-fg)', labelKey: 'statusAwaitingExecution' },
  inProgress: { testid: 'payments-card-state-in-progress', bg: 'var(--status-warning-bg)', fg: 'var(--status-warning-fg)', labelKey: 'cpPaymentStateInProgress' },
  deposited: { testid: 'payments-card-state-deposited', bg: 'var(--status-success-bg)', fg: 'var(--status-success-fg)', labelKey: 'statusDeposited' },
  draft: { testid: 'payments-card-state-draft', bg: 'hsl(var(--muted))', fg: 'hsl(var(--muted-foreground))', dot: 'hsl(var(--text-disabled))', labelKey: 'statusDraft' },
};

function StateTag({ payment, ui }) {
  // Same helper the invoice's payment modal uses, so a transfer the bank has only authorized reads
  // the same on both — it used to say "Depositado" here and "Pago en progreso" there (ETP-4895).
  const tag = STATE_TAGS[paymentDisplayState(payment)];
  return (
    <span
      data-testid={tag.testid}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '1px 7px', borderRadius: 5, background: tag.bg, color: tag.fg, fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap' }}
    >
      <span style={{ width: 5, height: 5, borderRadius: '50%', background: tag.dot || tag.fg, flexShrink: 0 }} />
      {ui(tag.labelKey)}
    </span>
  );
}

// Resolves the title-right slot (credit-note badge / add-payment action / blocked hint / fully-paid
// check) shown next to the "Payments" section title. No hooks used — pure derivation from props.
function resolvePaymentsTitleRight({ isCreditNote, canAddPayment, addPaymentBlockedByDraft, addPaymentBlockedByRemittance, isFullyPaid, isIn, onAddPayment, ui }) {
  if (isCreditNote) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 500, padding: '1px 8px', borderRadius: 5, background: 'var(--status-info-bg)', color: 'var(--status-info-fg)' }}>
        <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--status-info-fg)', flexShrink: 0 }} />
        {ui('creditBalance')}
      </span>
    );
  }
  if (canAddPayment) {
    return (
      <button
        onClick={onAddPayment}
        className="text-xs font-medium text-foreground underline decoration-gray-600 hover:decoration-gray-900 transition-colors"
      >
        {ui(isIn ? 'previewCardAddCollection' : 'previewCardAddPayment')}
      </button>
    );
  }
  // ETP-6247 — the whole outstanding is in a confirmed remittance: nothing the user does here
  // unblocks it and the banner says what happens next, so no dead action is shown.
  if (addPaymentBlockedByRemittance) return null;
  if (addPaymentBlockedByDraft) {
    // Shown, but inert: the reason it is unavailable is what the user needs to act on.
    return (
      <span
        className="text-xs font-medium text-muted-foreground"
        title={ui('cpAddPaymentBlockedByDraft')}
        data-testid="payments-card-add-blocked-draft"
      >
        {ui(isIn ? 'previewCardAddCollection' : 'previewCardAddPayment')}
      </span>
    );
  }
  if (isFullyPaid) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 500, color: 'var(--status-success-fg)' }}>
        <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        {isIn ? ui('cobrada') : ui('pagada')}
      </span>
    );
  }
  return null;
}

// Resolves the empty-state label shown when there are no payments yet.
function resolvePaymentsEmptyLabel({ isCreditNote, isIn, ui }) {
  if (isCreditNote) return ui('noApplicationsRegistered');
  return isIn ? ui('noCobroYet') : ui('noPagoYet');
}

function PaymentsEmptyState({ emptyLabel }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '20px 16px', gap: 8 }}>
      {/* Neutral document icon — the empty state has no direction, so no in/out arrow. */}
      <div style={{ width: 36, height: 36, borderRadius: 8, background: 'hsl(var(--muted))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'hsl(var(--text-disabled))', flexShrink: 0 }}>
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="16" y2="17" />
        </svg>
      </div>
      <p style={{ fontSize: 12, color: 'hsl(var(--text-disabled))', textAlign: 'center', margin: 0 }}>
        {emptyLabel}
      </p>
    </div>
  );
}

function PaymentRow({ payment: p, idx, isLast, isIn, currencyCode, paymentWindow, ui, navigate }) {
  const methodRaw = p['paymentMethod$_identifier'] || p.paymentMethod || '';
  const methodKey = resolveMethodKey(methodRaw);
  // ETP-6247 — a remitted payment has not moved money yet, and a voided one no longer settles
  // anything: both neutral, no sign; the voided one is also struck through.
  const state = paymentDisplayState(p);
  const neutral = state === 'remitted' || state === 'awaitingExecution' || state === 'voided';
  let amtColor = isIn ? 'var(--status-success-fg)' : 'hsl(var(--foreground))';
  let amtSign = isIn ? '+ ' : '− ';
  if (neutral) {
    amtColor = 'hsl(var(--muted-foreground))';
    amtSign = '';
  }
  const currency = currencyCode || p['currency$_identifier'] || '';
  return (
    <div
      onClick={() => navigate(`/${paymentWindow}/${p.id}`)}
      style={{
        display: 'grid',
        gridTemplateColumns: '26px 1fr auto',
        gap: 8,
        padding: '11px 14px',
        borderBottom: isLast ? 'none' : '0.5px solid hsl(var(--muted))',
        alignItems: 'center',
        cursor: 'pointer',
      }}
      className="hover:bg-muted transition-colors"
      data-testid={`PaymentsCard__row-${idx}`}
    >
      <DirBadge isIn={isIn} data-testid="DirBadge__c6fe34" />
      <div style={{ minWidth: 0 }}>
        <div style={{ font: '600 12px/16px JetBrains Mono, monospace', color: 'hsl(var(--foreground))', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {p.documentNo || p.id}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2, color: 'hsl(var(--text-disabled))' }}>
          {/* ETP-6247 — a payment a remittance created reads as that remittance (its "method"). */}
          {p.remittanceDocumentNo ? (
            <>
              <ArrowsLeftRightIcon size={12} style={{ flexShrink: 0 }} data-testid="ArrowsLeftRight__c6fe34" />
              <span data-testid={`PaymentsCard__remittance-method-${idx}`} style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {ui('remittancePaymentLink', { documentNo: p.remittanceDocumentNo })}
              </span>
            </>
          ) : (
            <>
              <span style={{ display: 'inline-flex' }}>{METHOD_ICONS[methodKey]}</span>
              <span style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {methodRaw || fmtPayDate(p.paymentDate)}
              </span>
            </>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 }}>
        <span
          className="tabular-nums"
          data-testid={`PaymentsCard__amount-${idx}`}
          style={{ font: '600 13px/17px Inter', color: amtColor, whiteSpace: 'nowrap', textDecoration: state === 'voided' ? 'line-through' : undefined }}
        >
          {/* ETP-6247 — this invoice's share: one grouped remittance payment can pay several. */}
          {amtSign}{formatCurrency(currency, paymentAmountOnInvoice(p))}
        </span>
        <StateTag payment={p} ui={ui} data-testid="StateTag__c6fe34" />
      </div>
    </div>
  );
}

function PaymentsList({ payments, isIn, currencyCode, totalOutstanding, totalRemitted = 0, paymentWindow, ui, navigate }) {
  // ETP-6247 — the part of the outstanding in a confirmed remittance is its own row: it is still
  // owed, but the remittance collects it, so "Pendiente de pago" shows only the free part.
  const remitted = Math.min(Math.max(0, totalRemitted), Math.max(0, totalOutstanding));
  const freeOutstanding = totalOutstanding - remitted;
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {payments.map((p, idx) => (
        <PaymentRow
          key={p.id || idx}
          payment={p}
          idx={idx}
          isLast={idx === payments.length - 1}
          isIn={isIn}
          currencyCode={currencyCode}
          paymentWindow={paymentWindow}
          ui={ui}
          navigate={navigate}
          data-testid="PaymentRow__c6fe34"
        />
      ))}
      {freeOutstanding > REMITTANCE_EPSILON && (
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 14px', borderTop: '0.5px solid hsl(var(--muted))', background: 'var(--status-warning-bg)' }}>
          <span style={{ fontSize: 12, color: 'var(--status-warning-fg)' }}>{ui('invoicePendingPayment')}</span>
          <span className="tabular-nums" style={{ fontSize: 12, fontWeight: 600, color: 'var(--status-warning-fg)' }}>
            {formatCurrency(currencyCode, freeOutstanding)}
          </span>
        </div>
      )}
      {remitted > REMITTANCE_EPSILON && (
        <div
          data-testid="PaymentsCard__remitted"
          style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 14px', borderTop: '0.5px solid hsl(var(--muted))', background: 'var(--status-warning-bg)' }}
        >
          <span style={{ fontSize: 12, color: 'var(--status-warning-fg)' }}>{ui('remittanceInvoiceChip')}</span>
          <span className="tabular-nums" style={{ fontSize: 12, fontWeight: 600, color: 'var(--status-warning-fg)' }}>
            {formatCurrency(currencyCode, remitted)}
          </span>
        </div>
      )}
    </div>
  );
}

// Resolves the card body: loading spinner text / empty state / payments list. No hooks used —
// navigate and ui are passed in from the caller, which is the component that owns them.
function resolvePaymentsContent({ loading, payments, isCreditNote, isIn, currencyCode, totalOutstanding, totalRemitted, paymentWindow, ui, navigate }) {
  if (loading) {
    return <p className="text-xs text-muted-foreground py-4 text-center">{ui('loading')}</p>;
  }
  if (payments.length === 0) {
    const emptyLabel = resolvePaymentsEmptyLabel({ isCreditNote, isIn, ui });
    return <PaymentsEmptyState emptyLabel={emptyLabel} data-testid="PaymentsEmptyState__c6fe34" />;
  }
  return (
    <PaymentsList
      payments={payments}
      isIn={isIn}
      currencyCode={currencyCode}
      totalOutstanding={totalOutstanding}
      totalRemitted={totalRemitted}
      paymentWindow={paymentWindow}
      ui={ui}
      navigate={navigate}
      data-testid="PaymentsList__c6fe34"
    />
  );
}

/**
 * PaymentsCard — payment history in invoice preview panel.
 *
 * Props:
 *   payments        array   — from invoicePayments action: { id, documentNo, paymentDate, paymentMethod$_identifier, amount, appliedToInvoice, status }
 *   currencyCode    string
 *   totalOutstanding number
 *   canAddPayment   boolean
 *   totalRemitted   number  — the part of totalOutstanding in a confirmed remittance (ETP-6247)
 *   addPaymentBlockedByDraft boolean — invoice takes payments, but the drafts on it already
 *                            reserve the whole outstanding
 *   addPaymentBlockedByRemittance boolean — invoice takes payments, but its whole outstanding is
 *                            in a confirmed remittance (ETP-6247)
 *   isFullyPaid     boolean
 *   loading         boolean
 *   onAddPayment    function
 *   specName        string  — 'sales-invoice' | 'purchase-invoice'
 */
export default function PaymentsCard({
  payments = [],
  currencyCode = '',
  totalOutstanding = 0,
  totalRemitted = 0,
  canAddPayment = false,
  addPaymentBlockedByDraft = false,
  addPaymentBlockedByRemittance = false,
  isFullyPaid = false,
  isCreditNote = false,
  loading = false,
  onAddPayment,
  specName = 'purchase-invoice',
}) {
  const ui = useUI();
  const navigate = useNavigate();
  const isIn = specName === 'sales-invoice';
  const paymentWindow = isIn ? 'payment-in' : 'payment-out';

  const titleRight = resolvePaymentsTitleRight({ isCreditNote, canAddPayment, addPaymentBlockedByDraft, addPaymentBlockedByRemittance, isFullyPaid, isIn, onAddPayment, ui });
  const content = resolvePaymentsContent({ loading, payments, isCreditNote, isIn, currencyCode, totalOutstanding, totalRemitted, paymentWindow, ui, navigate });

  return (
    <SectionCard
      title={ui(isIn ? 'previewCardCollectionsTitle' : 'previewCardPayments')}
      titleRight={titleRight}
      data-testid="SectionCard__c6fe34">
      {/* ETP-6247 — where the remitted part sits and what happens next. */}
      {!loading && !isCreditNote && remittancesOf(payments).length > 0 && (
        <div style={{ padding: '10px 10px 0' }}>
          <RemittanceInfoBanner
            payments={payments}
            isSales={isIn}
            ui={ui}
            onOpen={(remittanceId) => navigate(`/remittance/${remittanceId}`)}
            compact
            testid="PaymentsCard__remittance-banner"
            data-testid="RemittanceInfoBanner__c6fe34" />
        </div>
      )}
      {content}
    </SectionCard>
  );
}
