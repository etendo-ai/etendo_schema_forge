import { useEffect, useRef, useState } from 'react';
import { useUI } from '@/i18n';
import { formatGroupedNumber, formatPlainDecimal } from '@/lib/formatCurrency.js';
import { parseLocaleNumber } from '@/lib/parseLocaleNumber.js';
import { formatMoney } from './invoiceInboxMoney.js';
import {
  buildOp, computeTotals, discountOutOfRange, documentTotal, GLOBAL_DISCOUNT_MAX, normalizeGlobalDiscount, sameNumber,
} from './invoiceInboxReviewModel.js';
import { CommitInput } from './InvoiceInboxReviewInputs.jsx';
import { useReviewEditor } from './useInvoiceInboxReviewEditor.js';

const MAX_RATE_DECIMALS = 2;
const MAX_DISCOUNT_DECIMALS = 4;
const DISCOUNT_ERROR_CODE = 'invalid_discount';
/** `validation.missing` code of an out-of-range OCR discount. */
const DISCOUNT_MISSING_CODE = 'discount';

const hasDiscount = (discount) => discount != null && Number(discount) !== 0;

function TotalRow({ label, value, testId, first = false }) {
  return (
    <div className={`flex justify-between px-3.5 pb-2.5 text-sm leading-snug text-muted-foreground ${first ? 'pt-2.5' : ''}`}>
      <span data-testid={`${testId}-label`}>{label}</span>
      <span className="tabular-nums" data-testid={testId}>{value}</span>
    </div>
  );
}

/**
 * ETP-6361 — the "Descuento global" row of the totals card (design `review.jsx`, without the checkbox: the
 * discount is always active). An editable percent (0 to 100, empty or 0 removes it, autosaved as
 * `setHeader {discount}`) and, on the right, the amount it takes off (`−x`, or "—" with none). A refusal of the
 * server (`invalid_discount`, 422) or an out-of-range OCR reading shows its message under the field; the typed
 * value is never kept as the document's. Read only (a settled document, no editor): the percent as text, and
 * the row is left out when there is no discount.
 */
function GlobalDiscountRow({ discount, amount, linesBase, currency, scale, locked, outOfRange, missingCode, first }) {
  const ui = useUI();
  const editor = useReviewEditor();
  const editable = Boolean(editor) && !locked;
  const has = hasDiscount(discount);
  const save = editor?.save;
  const refusedNow = save?.status === 'error' && save.code === DISCOUNT_ERROR_CODE;
  // The 422 belongs to the ATTEMPT that was refused (the text typed when it was sent), not to the editor's last
  // save: its message stays under the field (also after a blur, when the input is back to the saved value) until
  // the user focuses or edits the field again, or a new save starts; that takes the header's copy with it. The
  // refused text is not sent again by a blur or Enter (`skipText`). The row is keyed by document, so another
  // document never inherits it.
  const [refusedText, setRefusedText] = useState(null);
  const draftRef = useRef(null);
  const attemptRef = useRef(null);
  useEffect(() => { setRefusedText(refusedNow ? attemptRef.current : null); }, [refusedNow, save]);
  const onDraftChange = (text) => {
    draftRef.current = text;
    // Focus and every edit report their text; a blur (null) keeps the message.
    if (text !== null && refusedText !== null) {
      setRefusedText(null);
      editor?.dismissSaveError(DISCOUNT_ERROR_CODE);
    }
  };
  if (!editable && !has) return null;
  const refused = refusedText !== null;
  let error = null;
  if (refused) error = ui('invoiceInboxReviewDiscountRange', save?.params ?? { min: 0, max: GLOBAL_DISCOUNT_MAX });
  else if (outOfRange || missingCode) error = ui('invoiceInboxReviewMissingDiscount');
  const shown = (value) => (value == null ? '' : formatGroupedNumber(value, { maximumFractionDigits: MAX_DISCOUNT_DECIMALS }));
  return (
    <div className={`px-3.5 pb-2.5 text-sm leading-snug text-muted-foreground ${first ? 'pt-2.5' : ''}`} data-testid="invoice-inbox-review-discount">
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <label htmlFor="invoice-inbox-review-discount-input" data-testid="invoice-inbox-review-discount-label">
            {ui('invoiceInboxReviewTotalGlobalDiscount')}
          </label>
          {has && !error && (
            <span className="text-xs tabular-nums" data-testid="invoice-inbox-review-discount-hint">
              {ui('invoiceInboxReviewDiscountHint', { base: formatMoney(currency, linesBase, scale) })}
            </span>
          )}
        </span>
        <span className="flex items-center gap-1.5">
          {editable ? (
            <span className="inline-flex items-center gap-1">
              <CommitInput
                id="invoice-inbox-review-discount-input"
                value={discount ?? null}
                display={(value) => (value == null || Number(value) === 0 ? '' : shown(value))}
                plain={(value) => (value == null || Number(value) === 0 ? '' : formatPlainDecimal(value))}
                parse={(text) => normalizeGlobalDiscount(parseLocaleNumber(text))}
                same={(a, b) => sameNumber(a, b, { absentIsZero: true })}
                onDraftChange={onDraftChange}
                skipText={refusedText}
                onCommit={(value) => {
                  attemptRef.current = draftRef.current;
                  editor.commit('header:discount', buildOp.setHeader({ discount: value }));
                }}
                invalid={Boolean(error)}
                placeholder="0"
                ariaLabel={ui('invoiceInboxReviewDiscountAria')}
                className="h-8 w-[68px] px-2 text-right text-[13px] tabular-nums"
                testId="invoice-inbox-review-discount-input"
                data-testid="CommitInput__discount" />
              <span aria-hidden="true">%</span>
            </span>
          ) : (
            <span className="tabular-nums" data-testid="invoice-inbox-review-discount-percent">{`${shown(discount)} %`}</span>
          )}
          <span className="min-w-[72px] text-right tabular-nums" data-testid="invoice-inbox-review-discount-amount">
            {amount > 0 ? `−${formatMoney(currency, amount, scale)}` : '—'}
          </span>
        </span>
      </div>
      {error && (
        <p className="mt-1 text-xs text-destructive" role="alert" data-testid="invoice-inbox-review-discount-error">{error}</p>
      )}
    </div>
  );
}

/**
 * ETP-6050 F5 — the totals card: the "Descuento global" row (ETP-6361), Base imponible (after the discount),
 * one "IVA {rate}% s/ {base}" row per rate (from the lines) and the Total on a muted band (bold, a red
 * asterisk, a large amount), in the document's currency (`formatCurrency`). Always shown: with no lines it
 * shows zeros.
 *
 * @param {{lines: object[], currency: string, scale?: number, invoiceTotal?: number|null,
 *   globalDiscount?: number|string|null, missing?: Set<string>, locked?: boolean, documentId?: string|null}} props `scale` = the
 *   currency's decimals; `locked` = a settled document (the discount is not editable)
 */
export default function InvoiceInboxReviewTotals({
  lines, currency, scale = 2, invoiceTotal = null, globalDiscount = null, missing = null, locked = false, documentId = null,
}) {
  const ui = useUI();
  const editor = useReviewEditor();
  const totals = computeTotals(lines, scale, globalDiscount ?? 0);
  const total = documentTotal(totals, invoiceTotal, scale);
  // The row exists while it can be edited, or when there is a discount to show (same rule as the row itself).
  const showDiscount = (Boolean(editor) && !locked) || hasDiscount(globalDiscount);
  const discountRow = showDiscount && (
    <GlobalDiscountRow
      key={documentId ?? 'none'}
      first
      discount={globalDiscount}
      amount={totals.discount}
      linesBase={totals.linesBase}
      currency={currency}
      scale={scale}
      locked={locked}
      outOfRange={discountOutOfRange(globalDiscount)}
      missingCode={Boolean(missing?.has(DISCOUNT_MISSING_CODE))}
      data-testid="GlobalDiscountRow__totals" />
  );
  return (
    <section className="overflow-hidden rounded-xl border border-border" data-testid="invoice-inbox-review-totals">
      {discountRow}
      <TotalRow
        first={!showDiscount}
        label={ui('invoiceInboxReviewTotalBase')}
        value={formatMoney(currency, totals.base, scale)}
        testId="invoice-inbox-review-total-base"
        data-testid="TotalRow__9b4c54" />
      {totals.taxes.map((tax) => (
        <TotalRow
          key={`${tax.rate}-${tax.docTaxAmount ?? 'D'}`}
          label={ui(tax.docTaxAmount === 'L' ? 'invoiceInboxReviewTotalTaxLine' : 'invoiceInboxReviewTotalTax', {
            rate: formatGroupedNumber(tax.rate, { maximumFractionDigits: MAX_RATE_DECIMALS }),
            base: formatMoney(currency, tax.base, scale),
          })}
          value={formatMoney(currency, tax.amount, scale)}
          testId={`invoice-inbox-review-total-tax-${tax.rate}${tax.docTaxAmount === 'L' ? '-L' : ''}`}
          data-testid="TotalRow__9b4c54" />
      ))}
      <div className="flex items-baseline justify-between border-t border-border bg-muted/50 px-3.5 py-3">
        <span className="text-[15px] font-bold leading-tight" data-testid="invoice-inbox-review-total-label">
          {ui('invoiceInboxReviewTotal')}
          <span className="ml-[3px] text-destructive" aria-hidden="true">*</span>
        </span>
        <span className="text-xl font-extrabold leading-tight tracking-tight tabular-nums" data-testid="invoice-inbox-review-total">
          {formatMoney(currency, total, scale)}
        </span>
      </div>
    </section>
  );
}
