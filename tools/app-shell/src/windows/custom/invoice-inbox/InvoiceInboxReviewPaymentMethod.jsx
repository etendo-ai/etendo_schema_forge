import { useCallback, useMemo } from 'react';
import { useUI } from '@/i18n';
import { CreatableSearchSelect } from '@/components/contract-ui/CreatableSearchSelect.jsx';
import { deriveSelectorUrl } from '@/components/copilot/ocr/ocrQuery.js';
import { formatGroupedNumber } from '@/lib/formatCurrency.js';
import { AiChip, ReviewField, ReviewTag } from './InvoiceInboxReviewParts.jsx';
import { buildOp } from './invoiceInboxReviewModel.js';
import {
  PAYMENT_METHOD_SOURCE_LABEL, paymentMethodSimilarityOf, paymentMethodSourceOf, paymentMethodSuggestionsOf,
  unresolvedPaymentMethodText,
} from './invoiceInboxPaymentMethod.js';
import { useReviewEditor } from './useInvoiceInboxReviewEditor.js';

const METHOD_ID = 'invoice-inbox-review-payment-method';
const METHOD_FIELD = { key: METHOD_ID, id: METHOD_ID, required: true, clearable: false };
// An invoice from a vendor is a purchase document: the selector lists the methods allowed for payments out.
const METHOD_SELECTOR_CONTEXT = Object.freeze({ IsSOTrx: 'N' });
// The selector's own trigger, painted like the other required controls of the panel when the method is missing.
const METHOD_INVALID_CLASS = ' [&>div]:border-destructive [&>div]:bg-[var(--status-destructive-bg)] [&>div]:hover:bg-[var(--status-destructive-bg)] [&_input]:bg-transparent';

/** The origin tag: the Copilot chip (with its percent) for a method chosen by similarity, a neutral tag otherwise. */
function SourceTag({ source, similarity }) {
  const ui = useUI();
  if (source === 'similar') {
    const label = similarity == null
      ? ui('invoiceInboxReviewProductMatchSuggested')
      : ui('invoiceInboxReviewProductMatchSuggestedSimilarity', { similarity: formatGroupedNumber(similarity, { maximumFractionDigits: 0 }) });
    return <AiChip label={label} testId="invoice-inbox-review-payment-method-source" data-testid="AiChip__payment-method-source" />;
  }
  return (
    <ReviewTag
      tone="neutral"
      label={ui(PAYMENT_METHOD_SOURCE_LABEL[source])}
      testId="invoice-inbox-review-payment-method-source"
      data-testid="ReviewTag__payment-method-source" />
  );
}

/**
 * ETP-6890 — the payment METHOD of the invoice, before the payment terms: ONE selector. A tag says where the method
 * came from (document, the vendor's latest invoices, the vendor, default, Copilot by similarity with its percent, or
 * the user). The methods the backend suggests (`paymentMethodSuggestions`, best first) come FIRST when the dropdown
 * opens, each with its percent; the rest follow as the server returns them. Required: empty it shows the red error and
 * the red border, and blocks the confirmation (`paymentMethod` in `validation.missing`). "The document says X" shows
 * when the document printed a method that was not chosen. A pick is a `setHeader {paymentMethodId}` edit, saved by the
 * same autosave as the payment term.
 */
export default function InvoiceInboxReviewPaymentMethod({ header, missing, editable, locked, organizationId }) {
  const ui = useUI();
  const editor = useReviewEditor();
  const method = header?.paymentMethod;
  const source = paymentMethodSourceOf(header);
  const rawText = unresolvedPaymentMethodText(header);
  const label = ui('invoiceInboxReviewPaymentMethod');
  const suggestions = useMemo(
    () => paymentMethodSuggestionsOf(header),
    [header?.paymentMethodSuggestions, header?.paymentMethodCandidates],
  );
  // id -> {position, similarity}: the dropdown sorts the loaded options by it (the others keep the server order).
  const suggestionMap = useMemo(
    () => new Map(suggestions.map((item, position) => [item.id, { position, similarity: item.similarity }])),
    [suggestions],
  );
  const sortOptions = useCallback((a, b) => {
    const left = suggestionMap.get(a.id)?.position ?? Number.MAX_SAFE_INTEGER;
    const right = suggestionMap.get(b.id)?.position ?? Number.MAX_SAFE_INTEGER;
    return left - right;
  }, [suggestionMap]);
  const renderOption = useCallback((opt) => {
    const similarity = suggestionMap.get(opt.id)?.similarity;
    // The shared row puts the "selected" check inline before this content: an inline name with the percent floated
    // to the right keeps both on the check's line (a block / flex child would drop under it).
    return (
      <>
        {similarity != null && (
          <span className="float-right ml-3 mt-0.5 text-xs text-muted-foreground" data-testid={`invoice-inbox-review-payment-method-option-${opt.id}-similarity`}>
            {formatGroupedNumber(similarity, { maximumFractionDigits: 0 })}%
          </span>
        )}
        {opt.name}
      </>
    );
  }, [suggestionMap]);
  const selectorContext = useMemo(
    () => (organizationId ? { ...METHOD_SELECTOR_CONTEXT, organization: organizationId } : METHOD_SELECTOR_CONTEXT),
    [organizationId],
  );
  const select = (id, name) => {
    // Picking the method Copilot already shows (`similar`) is the user ACCEPTING it: the edit is sent so it becomes `manual`.
    if (id && (id !== method?.id || source === 'similar')) editor.commit('header:paymentMethod', buildOp.setHeader({ paymentMethodId: id }), { name });
  };
  return (
    <div className="min-w-0" data-testid="invoice-inbox-review-payment-method-wrap">
      <ReviewField
        label={label}
        testId={METHOD_ID}
        value={method?.name}
        disabled={locked}
        required
        invalid={missing}
        tag={source && source !== 'similar'
          // The tag is taller than the label text: negative margins keep it from growing the label row, so this field
          // lines up with its neighbour in the header grid.
          ? <span className="-my-1.5 inline-flex" data-testid="invoice-inbox-review-payment-method-source-wrap">
            <SourceTag source={source} data-testid="SourceTag__payment-method" />
          </span>
          : null}
        error={missing ? ui('invoiceInboxReviewPaymentMethodRequired') : null}
        control={editable ? (
          <div
            className={missing ? METHOD_INVALID_CLASS.trimStart() : undefined}
            aria-invalid={missing || undefined}
            data-invalid={missing || undefined}
            data-testid="invoice-inbox-review-payment-method-control">
            <CreatableSearchSelect
              field={METHOD_FIELD}
              value={method?.id ?? ''}
              displayValue={method?.name}
              resolvedLabel={label}
              selectorUrl={deriveSelectorUrl(editor.apiBaseUrl, 'purchase-invoice', 'header', 'FIN_Paymentmethod_ID')}
              selectorContext={selectorContext}
              serverSearch
              sortOptions={suggestions.length > 0 ? sortOptions : undefined}
              renderOption={suggestions.length > 0 ? renderOption : undefined}
              onChange={select}
              data-testid="CreatableSearchSelect__payment-method" />
          </div>
        ) : null}
        data-testid="ReviewField__payment-method" />
      {source === 'similar' && (
        // The Copilot chip is too wide for the label row at normal widths (it would wrap and push this field's input
        // down): it sits under the selector instead.
        <div className="mt-1.5 flex" data-testid="invoice-inbox-review-payment-method-source-wrap">
          <SourceTag source={source} similarity={paymentMethodSimilarityOf(header)} data-testid="SourceTag__payment-method" />
        </div>
      )}
      {rawText && (
        <p className="mt-1.5 truncate text-xs text-muted-foreground" title={rawText} data-testid="invoice-inbox-review-payment-method-raw">
          {ui('invoiceInboxReviewPaymentMethodRaw', { text: rawText })}
        </p>
      )}
    </div>
  );
}
