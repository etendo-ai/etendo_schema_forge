// Relative import on purpose: the review model loads this file, and plain `node --test` has no `@/` alias.
import { getTaxIdError, normalizeTaxId, TAX_ID_FORMAT_ERROR_KEY } from '../../../lib/taxIdValidation.js';

/**
 * ETP-6843 — the "Clave NIF País Residencia" (AD list `OBTIK_TaxIDKey`) of the NEW vendor of the inbox review.
 *
 * The server seeds `vendor.extracted.taxIdKey`, re-seeds it when the country or the tax id change (only while the stored key
 * still equals the seed of the old values) and accepts it back as a `newVendor` field. The SPA only edits it and shows two
 * non-blocking hints; it never suggests a key itself (the server's EU flag is the source of truth).
 */

/** The codes of the list, in the order of the AD list; the labels are the `invoiceInboxReviewTaxIdKey<code>` locale keys. */
export const TAX_ID_KEY_CODES = Object.freeze(['1', '2', '3', '4', '5', '6', '7']);
/** NIF: the key of a vendor resident in Spain, and the fallback when the server sent none. */
export const DEFAULT_TAX_ID_KEY = '1';

/** The locale key of the label of a code. */
export function taxIdKeyLabelKey(code) {
  return `invoiceInboxReviewTaxIdKey${code}`;
}

/** The code of `vendor.extracted.taxIdKey`, or the default when it is blank or not one of the list. */
export function effectiveTaxIdKey(value) {
  const code = String(value ?? '').trim();
  return TAX_ID_KEY_CODES.includes(code) ? code : DEFAULT_TAX_ID_KEY;
}

/** A tax id with the Spanish VAT prefix ("ESB12345678") read as the Spanish number it prefixes. */
function withoutSpanishPrefix(clean) {
  return clean.length === 11 && clean.startsWith('ES') ? clean.slice(2) : clean;
}

/**
 * Whether the key `1` (NIF) sits next to a tax id that CLEARLY is not a Spanish NIF / CIF / NIE: its shape fits none
 * (`getTaxIdError` answers the format error). A wrong check digit is not "clearly": it may be a typo or a misread.
 * Blank tax ids never warn. Only a non-blocking hint: nothing is refused.
 */
export function taxIdLooksForeignForNif(key, taxId) {
  if (effectiveTaxIdKey(key) !== DEFAULT_TAX_ID_KEY) return false;
  const clean = withoutSpanishPrefix(normalizeTaxId(taxId));
  if (!clean) return false;
  return getTaxIdError(clean) === TAX_ID_FORMAT_ERROR_KEY;
}

/** Whether the tax id has the shape AND the check digit of a Spanish NIF / CIF / NIE (an `ES` prefix is ignored). Blank is not. */
export function taxIdLooksSpanish(taxId) {
  const clean = withoutSpanishPrefix(normalizeTaxId(taxId));
  return clean !== '' && getTaxIdError(clean) === null;
}

/** The keys that say "not a Spanish NIF": NOI, official document of the country, residence certificate, other proof. */
const NON_NIF_KEYS = Object.freeze(['2', '4', '5', '6']);

/**
 * The locale key of the ONE non-blocking hint to show under the tax id, or null:
 * - key `1` (NIF) with a tax id that clearly is not Spanish: `invoiceInboxReviewTaxIdKeyHint`;
 * - key 2, 4, 5 or 6 for a vendor read as Spanish (`spanishCountry`: country blank, Spain or unresolved) whose tax id is a
 *   valid Spanish NIF / CIF / NIE: `invoiceInboxReviewTaxIdKeySpanishHint`.
 * The two never apply together (they need different keys).
 */
export function taxIdKeyHintKey({ key, taxId, spanishCountry }) {
  if (taxIdLooksForeignForNif(key, taxId)) return 'invoiceInboxReviewTaxIdKeyHint';
  if (spanishCountry && NON_NIF_KEYS.includes(effectiveTaxIdKey(key)) && taxIdLooksSpanish(taxId)) {
    return 'invoiceInboxReviewTaxIdKeySpanishHint';
  }
  return null;
}
