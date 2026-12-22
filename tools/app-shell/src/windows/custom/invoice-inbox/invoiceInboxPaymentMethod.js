/**
 * ETP-6890 — pure helpers for the payment METHOD of an inbox review: where the method came from and
 * the suggested methods of the selector. No React, no i18n.
 */

/**
 * Source value (backend) → `genericLabels` key of its tag. `printed` / `default` / `manual` reuse the currency labels;
 * `similar` is the Copilot chip (the same one the product line uses, with the percent when the answer has it).
 */
export const PAYMENT_METHOD_SOURCE_LABEL = Object.freeze({
  similar: 'invoiceInboxReviewProductMatchSuggested',
  printed: 'invoiceInboxReviewSourceOcr',
  history: 'invoiceInboxReviewPaymentMethodSourceHistory',
  vendor: 'invoiceInboxReviewPaymentMethodSourceVendor',
  default: 'invoiceInboxReviewSourceDefault',
  manual: 'invoiceInboxReviewSourceManual',
});

/** The source of the shown method, or null (no method, an older answer or an unknown value) so no tag is shown. */
export function paymentMethodSourceOf(header) {
  if (!header?.paymentMethod?.id) return null;
  const source = header.paymentMethodSource;
  return Object.hasOwn(PAYMENT_METHOD_SOURCE_LABEL, source) ? source : null;
}

/**
 * The lowest similarity percent shown next to a suggested method. It mirrors the backend floor for suggestions
 * (`SUGGESTION_MIN_PERCENT`): a lower number would only read as a weak match next to a method the rules proposed
 * (the right family, a different spelling), so those rows keep their place at the top without a percent.
 */
export const MIN_SHOWN_SIMILARITY = 40;

/** The similarity percent of a method chosen by similarity (`source: 'similar'`), or null when the answer has none. */
export function paymentMethodSimilarityOf(header) {
  if (header?.paymentMethodSource !== 'similar') return null;
  const value = Number(header?.paymentMethodSimilarity);
  return Number.isFinite(value) && header?.paymentMethodSimilarity != null ? Math.round(value) : null;
}

/**
 * The methods the selector offers FIRST, in the backend's order (best first), as `{id, name, similarity}`
 * (`similarity` null when unknown or below `MIN_SHOWN_SIMILARITY`: no percent is shown). Without `paymentMethodSuggestions` (an older answer)
 * the ambiguous-match `paymentMethodCandidates` stand in, without percents.
 */
export function paymentMethodSuggestionsOf(header) {
  let list = [];
  if (Array.isArray(header?.paymentMethodSuggestions)) list = header.paymentMethodSuggestions;
  else if (Array.isArray(header?.paymentMethodCandidates)) list = header.paymentMethodCandidates;
  return list
    .filter((item) => item?.id)
    .map((item) => {
      const similarity = Math.round(Number(item.similarity));
      return { id: item.id, name: item.name, similarity: Number.isFinite(similarity) && similarity >= MIN_SHOWN_SIMILARITY ? similarity : null };
    });
}

/** The text the document printed as method when none was resolved ('' otherwise). */
export function unresolvedPaymentMethodText(header) {
  if (header?.paymentMethod?.id) return '';
  const raw = header?.paymentMethodRaw;
  return typeof raw === 'string' ? raw.trim() : '';
}
