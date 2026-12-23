/**
 * ETP-6049 — backend codes of the Invoice Inbox mapped to `genericLabels` keys (pure).
 *
 * The SPA never shows a backend label for these: the `Status` reference list translations
 * (`AD_REF_LIST_TRL`) are the English text in every language, `Error_Code` rows carry no
 * identifier, and the upload messages (`ETGO_InvoiceInbox*` in `AD_MESSAGE`) are English only.
 * Every code is translated here, by code; an unknown code gets a generic text.
 *
 * Sources (com.etendoerp.go): the reference lists of ETGO_INCOMING_DOCUMENT; per-file codes in
 * `InvoiceInboxIntake` (`results[].code`); request codes in `InvoiceInboxUploadEndpoint`
 * (`error.code` of the NEO error envelope); discard codes in `InvoiceInboxHeaderHandler` (the
 * `discard` action).
 */

import { translateBackendError } from '../../../lib/backendErrors.js';

// Give inbox notifications enough time to read, with an explicit close button.
const TOAST_SUCCESS_MS = 6000;
const TOAST_PROBLEM_MS = 10000;
export function toastOptions(tone) {
  return { duration: tone === 'success' ? TOAST_SUCCESS_MS : TOAST_PROBLEM_MS, closeButton: true };
}

export const STATUS_LABEL_KEYS = Object.freeze({
  PROCESSING: 'invoiceInboxStatusProcessing',
  PENDING_REVIEW: 'invoiceInboxStatusPendingReview',
  ERROR: 'invoiceInboxStatusError',
  READY: 'invoiceInboxStatusReady',
  CONFIRMED: 'invoiceInboxStatusConfirmed',
  DISCARDED: 'invoiceInboxStatusDiscarded',
});

/**
 * `StatusTag` tone per status (ETP-6361, the design's tag colours): Pendiente de revisión yellow, Con error red (the TAG text; the list's TAB is "Con errores"),
 * Procesando grey (the list also draws a small spinner in it), Lista para confirmar blue, Confirmada green,
 * Descartada grey. `blue` and `gray` are the Figma Badge tones of the shared tag.
 */
export const STATUS_TONES = Object.freeze({
  PROCESSING: 'gray',
  PENDING_REVIEW: 'warning',
  ERROR: 'destructive',
  READY: 'blue',
  CONFIRMED: 'success',
  DISCARDED: 'gray',
});

export const ERROR_CODE_LABEL_KEYS = Object.freeze({
  UNREADABLE: 'invoiceInboxErrorUnreadable',
  SERVICE_FAILURE: 'invoiceInboxErrorServiceFailure',
  FOREIGN_RECEIVER: 'invoiceInboxErrorForeignReceiver',
  MISSING_FIELDS: 'invoiceInboxErrorMissingFields',
  REFERENCE_TOO_LONG: 'invoiceInboxErrorReferenceTooLong',
  CONFIRM_FAILED: 'invoiceInboxErrorConfirmFailed',
});
const ERROR_CODE_FALLBACK_KEY = 'invoiceInboxErrorUnknown';

/** Per-file refusal of a 200 upload answer (`results[].code`). */
export const FILE_RESULT_LABEL_KEYS = Object.freeze({
  unsupported_type: 'invoiceInboxFileUnsupportedType',
  empty_file: 'invoiceInboxFileEmpty',
  invalid_content: 'invoiceInboxFileInvalidContent',
  store_failed: 'invoiceInboxFileStoreFailed',
});

/** Request refusal (`error.code` of a non-2xx upload answer). */
export const UPLOAD_ERROR_LABEL_KEYS = Object.freeze({
  feature_disabled: 'invoiceInboxUploadFeatureDisabled',
  access_denied: 'invoiceInboxUploadAccessDenied',
  org_not_allowed: 'invoiceInboxUploadOrgNotAllowed',
  request_too_large: 'invoiceInboxUploadTooLarge',
  not_multipart: 'invoiceInboxUploadFailed',
  no_files: 'invoiceInboxUploadFailed',
  too_many_files: 'invoiceInboxErrorTooMany',
});
const UPLOAD_FALLBACK_KEY = 'invoiceInboxUploadFailed';

/**
 * Codes after which no other file of the queue can succeed (the account, the role or the
 * organization is refused): the rest of the queue is not sent.
 */
export const QUEUE_STOPPING_CODES = new Set(['feature_disabled', 'access_denied', 'org_not_allowed']);

/**
 * Refusal of one discard (`error.code` of the action's answer), as a reason fragment shown after
 * a colon in the toast. `access_denied` and `not_found` are derived from a code-less 403 / 404
 * (`discardFailureCode`).
 */
export const DISCARD_ERROR_LABEL_KEYS = Object.freeze({
  not_discardable: 'invoiceInboxDiscardReasonNotDiscardable',
  not_found: 'invoiceInboxDiscardReasonNotFound',
  org_not_allowed: 'invoiceInboxDiscardReasonOrg',
  access_denied: 'invoiceInboxDiscardReasonAccess',
  feature_disabled: 'invoiceInboxDiscardReasonFeatureDisabled',
});
export const DISCARD_FALLBACK_KEY = 'invoiceInboxDiscardReasonGeneric';

/**
 * Discard codes after which no other document can succeed (the account or the role is refused):
 * the rest of the batch is not sent. `org_not_allowed` is per row (another row may belong to a
 * writable organization), so it does not stop the batch.
 */
export const DISCARD_STOPPING_CODES = new Set(['feature_disabled', 'access_denied']);

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

/** The code of a failed discard: `error.code`, else derived from the HTTP status, else null. */
export function discardFailureCode({ code, httpStatus }) {
  if (code) return code;
  if (httpStatus === HTTP_FORBIDDEN) return 'access_denied';
  if (httpStatus === HTTP_NOT_FOUND) return 'not_found';
  return null;
}

export function discardReasonKey(code) {
  return DISCARD_ERROR_LABEL_KEYS[code] ?? DISCARD_FALLBACK_KEY;
}

/**
 * ETP-6361 — why ONE document of a reprocess was left alone (`results[].reason`, outcome `skipped`), as a
 * fragment shown after a colon in the toast. The status of the row is the reason in the other words, so
 * an unknown reason falls back to a generic text.
 */
export const REPROCESS_SKIP_LABEL_KEYS = Object.freeze({
  processing: 'invoiceInboxReprocessSkipProcessing',
  confirmed: 'invoiceInboxReprocessSkipConfirmed',
  discarded: 'invoiceInboxReprocessSkipDiscarded',
  not_found: 'invoiceInboxReprocessSkipNotFound',
  org_not_allowed: 'invoiceInboxReprocessSkipOrg',
});
export const REPROCESS_SKIP_FALLBACK_KEY = 'invoiceInboxReprocessSkipOther';

export function reprocessSkipKey(reason) {
  return REPROCESS_SKIP_LABEL_KEYS[reason] ?? REPROCESS_SKIP_FALLBACK_KEY;
}

/** Whole-request refusal of a reprocess (`error.code`; nothing was queued). */
export const REPROCESS_ERROR_LABEL_KEYS = Object.freeze({
  too_many_documents: 'invoiceInboxReprocessErrorTooMany',
  invalid_request: 'invoiceInboxReprocessErrorGeneric',
  feature_disabled: 'invoiceInboxDiscardReasonFeatureDisabled',
  access_denied: 'invoiceInboxDiscardReasonAccess',
});
export const REPROCESS_ERROR_FALLBACK_KEY = 'invoiceInboxReprocessErrorGeneric';

export function reprocessErrorKey(code) {
  return REPROCESS_ERROR_LABEL_KEYS[code] ?? REPROCESS_ERROR_FALLBACK_KEY;
}

/**
 * The toast of a finished reprocess (pure). `result` is `{total, queued: string[], skipped: [{id, reason}],
 * failed: {code}|{reasonText}|null}` (`useInvoiceInboxReprocess`). `reasons` are `genericLabels` keys (the
 * distinct reasons of the documents left alone, in order), or `{reasonText}` / `{reasonKey}` for a refused
 * request; the caller translates them and fills `params.reasons` / `params.reason`.
 *
 * @returns {{tone: 'success'|'warning'|'error', key: string, params: object, reasonKeys: string[],
 *   reason: {reasonKey?: string, reasonText?: string}|null}}
 */
export function reprocessToast(result) {
  if (result.failed) {
    const { code, reasonText } = result.failed;
    return {
      tone: 'error',
      key: 'invoiceInboxReprocessFailed',
      params: {},
      reasonKeys: [],
      reason: reasonText ? { reasonText } : { reasonKey: reprocessErrorKey(code) },
    };
  }
  const queued = result.queued.length;
  const reasonKeys = [...new Set(result.skipped.map((entry) => reprocessSkipKey(entry.reason)))];
  if (queued === result.total) {
    return queued === 1
      ? { tone: 'success', key: 'invoiceInboxReprocessQueuedOne', params: {}, reasonKeys, reason: null }
      : { tone: 'success', key: 'invoiceInboxReprocessQueuedMany', params: { count: queued }, reasonKeys, reason: null };
  }
  if (queued === 0) return { tone: 'warning', key: 'invoiceInboxReprocessNone', params: {}, reasonKeys, reason: null };
  const skipped = result.total - queued;
  return {
    tone: 'warning',
    // One key per grammatical number of the documents left alone (ETP-6361, QA D7).
    key: skipped === 1 ? 'invoiceInboxReprocessPartialOne' : 'invoiceInboxReprocessPartialMany',
    params: { queued, total: result.total, skipped },
    reasonKeys,
    reason: null,
  };
}

/**
 * Refusal of one confirm (`error.code` of the action's answer), as a reason fragment shown after a
 * colon in the toast (ETP-6051). `access_denied` and `not_found` are derived from a code-less 403 /
 * 404 (`discardFailureCode`, shared).
 */
export const CONFIRM_ERROR_LABEL_KEYS = Object.freeze({
  not_confirmable: 'invoiceInboxConfirmReasonNotConfirmable',
  not_found: 'invoiceInboxDiscardReasonNotFound',
  org_not_allowed: 'invoiceInboxConfirmReasonOrg',
  access_denied: 'invoiceInboxConfirmReasonAccess',
  feature_disabled: 'invoiceInboxDiscardReasonFeatureDisabled',
  stale_document: 'invoiceInboxConfirmReasonStale',
  vendor_exists: 'invoiceInboxConfirmReasonVendorExists',
  product_exists: 'invoiceInboxConfirmReasonProductExists',
  not_valid: 'invoiceInboxConfirmReasonNotValid',
  duplicate_invoice: 'invoiceInboxConfirmReasonDuplicate',
  missing_exchange_rate: 'invoiceInboxConfirmReasonExchangeRate',
  vendor_address_missing: 'invoiceInboxConfirmReasonVendorAddress',
  vendor_address_incomplete: 'invoiceInboxConfirmReasonVendorAddressIncomplete',
  vendor_address_too_long: 'invoiceInboxConfirmReasonVendorAddressTooLong',
  vendor_address_not_bill_to: 'invoiceInboxConfirmReasonVendorAddressNotBillTo',
  QUOTA_EXCEEDED: 'invoiceInboxConfirmReasonQuota',
  price_list_tax_included: 'invoiceInboxConfirmReasonPriceListTax',
  confirm_failed: 'invoiceInboxConfirmReasonFailed',
});
export const CONFIRM_FALLBACK_KEY = 'invoiceInboxConfirmReasonGeneric';
/** Several different reasons in one batch. */
export const CONFIRM_SEVERAL_KEY = 'invoiceInboxConfirmReasonSeveral';

/**
 * Confirm codes after which no other document can succeed (the account, the role or the plan quota
 * is refused): the rest of the queue is not sent. Per-document refusals (`org_not_allowed`,
 * `not_valid`, `duplicate_invoice`, `missing_exchange_rate`, `confirm_failed`…) do not stop it.
 */
export const CONFIRM_STOPPING_CODES = new Set(['feature_disabled', 'access_denied', 'QUOTA_EXCEEDED']);

export function confirmReasonKey(code) {
  return CONFIRM_ERROR_LABEL_KEYS[code] ?? CONFIRM_FALLBACK_KEY;
}

/**
 * The reason of a failed confirm is stored as an IDENTIFIER (`{code, params}`, ETP-6051), never as
 * translated text: the SPA translates it here, with the same table for the stored path
 * (`review.errorInfo`) and the live 422 (`error.detailCode` / `error.detailParams`). `step_failed` and
 * `search_key_exists` carry the failed `step`, translated through `CONFIRM_STEP_KEYS`.
 */
export const CONFIRM_FAILED_DETAIL_KEYS = Object.freeze({
  no_lookups: 'invoiceInboxConfirmDetailNoLookups',
  completion_error: 'invoiceInboxConfirmDetailCompletionError',
  no_vendor_category: 'invoiceInboxConfirmDetailNoVendorCategory',
  no_product_sequence: 'invoiceInboxConfirmDetailNoProductSequence',
  no_file: 'invoiceInboxConfirmDetailNoFile',
  attach_failed: 'invoiceInboxConfirmDetailAttachFailed',
  currency_mismatch: 'invoiceInboxConfirmDetailCurrencyMismatch',
  total_mismatch: 'invoiceInboxConfirmDetailTotalMismatch',
  step_failed: 'invoiceInboxConfirmDetailStepFailed',
  search_key_exists: 'invoiceInboxConfirmDetailSearchKeyExists',
  payment_term_mismatch: 'invoiceInboxConfirmDetailPaymentTermMismatch',
  payment_method_unusable: 'invoiceInboxConfirmDetailPaymentMethodUnusable',
  refused: 'invoiceInboxConfirmDetailRefused',
  step_refused_status: 'invoiceInboxConfirmDetailStepRefusedStatus',
  vendor_address_incomplete: 'invoiceInboxConfirmDetailVendorAddressIncomplete',
  vendor_address_missing: 'invoiceInboxConfirmDetailVendorAddressMissing',
});

/** The failed step of a `step_failed` / `search_key_exists` detail, by `params.step`. */
export const CONFIRM_STEP_KEYS = Object.freeze({
  vendor: 'invoiceInboxConfirmStepVendor',
  vendorAddress: 'invoiceInboxConfirmStepVendorAddress',
  header: 'invoiceInboxConfirmStepHeader',
  line: 'invoiceInboxConfirmStepLine',
  product: 'invoiceInboxConfirmStepProduct',
  paymentTerm: 'invoiceInboxConfirmStepPaymentTerm',
  creation: 'invoiceInboxConfirmStepCreation',
});

/**
 * The names the backend gives the fields it refuses as missing (`Missing required field(s): streetName, cityName`) →
 * the label key the person sees on the form. A name not listed is an internal one and is never shown.
 */
export const MISSING_FIELD_LABEL_KEYS = Object.freeze({
  streetName: 'streetNameLabel',
  address: 'streetNameLabel',
  addressLine1: 'streetNameLabel',
  cityName: 'invoiceInboxReviewFieldCity',
  city: 'invoiceInboxReviewFieldCity',
  buildingNumber: 'buildingNumberLabel',
  buildingName: 'buildingNameLabel',
  postalCode: 'invoiceInboxReviewFieldPostalCode',
  postal: 'invoiceInboxReviewFieldPostalCode',
  country: 'invoiceInboxReviewFieldCountry',
  countryName: 'invoiceInboxReviewFieldCountry',
});

const MISSING_FIELDS_PREFIX = 'missing required field(s):';
const LINE_TERMINATORS = ['\n', '\r', '\u2028', '\u2029'];

/**
 * The field list after the case-insensitive "Missing required field(s):" prefix, or null when `text` is not that sentence
 * (also null when nothing follows the prefix or the list spans several lines). Plain string ops on purpose: a regex such as
 * `\s*(.+)$` backtracks super-linearly (Sonar javascript:S5852).
 */
function missingFieldsList(text) {
  if (typeof text !== 'string' || !text.toLowerCase().startsWith(MISSING_FIELDS_PREFIX)) return null;
  const rest = text.slice(MISSING_FIELDS_PREFIX.length);
  // A whitespace-only list keeps its last character, so it still reads as "the sentence with no known field".
  const body = rest.trimStart() || rest.slice(-1);
  return body === '' || LINE_TERMINATORS.some((ch) => body.includes(ch)) ? null : body;
}

/** The labels of the known field names of a list (`['streetName', 'x']` → `['Calle']`), without repeats. */
function missingFieldLabels(ui, names) {
  const labels = names.map((name) => MISSING_FIELD_LABEL_KEYS[String(name).trim()]).filter(Boolean).map((key) => ui(key));
  return [...new Set(labels)];
}

/**
 * ": Calle, Ciudad" (every field is needed) or " (al menos uno de: …)" (any one is enough) after a vendor address
 * refusal; nothing when the refusal names no known field. `names` are `vendor.extracted` keys (`address`, `city`…).
 *
 * @param {Function} ui the `useUI()` translator
 * @param {{fields?: string[], missing?: string[], require?: string}} [params]
 */
export function vendorAddressFieldsTail(ui, params = {}) {
  // A field may come as a bare key or as an object (`{field, max}` of `vendor_address_too_long`).
  const names = [...(Array.isArray(params?.fields) ? params.fields : []), ...(Array.isArray(params?.missing) ? params.missing : [])]
    .map((name) => (name !== null && typeof name === 'object' ? name.field ?? name.name : name));
  const labels = missingFieldLabels(ui, names);
  if (labels.length === 0) return '';
  const fields = labels.join(', ');
  // DEFENSIVE: the backend only sends `require: 'all'`; `'any'` (and its locale key `invoiceInboxConfirmFieldsAnyOf`) is never produced today.
  return params.require === 'any' ? ` (${ui('invoiceInboxConfirmFieldsAnyOf', { fields })})` : `: ${fields}`;
}

const TOO_LONG_PREFIX = 'field(s) exceed maximum length:';

/**
 * The backend's raw "Field(s) exceed maximum length: streetName" in the user's language (ETP-6843, CP-30b): the friendly
 * "address texts too long" message, naming the known fields as labels; null when `text` is not that sentence.
 */
function localizeTooLongText(ui, text) {
  if (typeof text !== 'string' || !text.toLowerCase().startsWith(TOO_LONG_PREFIX)) return null;
  const body = text.slice(TOO_LONG_PREFIX.length);
  if (LINE_TERMINATORS.some((ch) => body.includes(ch))) return null;
  return ui('invoiceInboxAddressTooLongDetail', { fields: vendorAddressFieldsTail(ui, { fields: body.split(',') }) });
}

/** "Missing required field(s): streetName, cityName" in the user's language, never with the internal names; null when `text` is not that sentence. */
function localizeMissingFieldsText(ui, text) {
  const list = missingFieldsList(text);
  if (list === null) return null;
  const labels = missingFieldLabels(ui, list.split(','));
  return labels.length > 0
    ? ui('invoiceInboxConfirmDetailMissingFields', { fields: labels.join(', ') })
    : ui('invoiceInboxConfirmDetailMissingFieldsGeneric');
}

/** The " (a, b)" tail of a failed step: the field names it lists, as labels on the vendor address step, as they came elsewhere. */
function missingTail(ui, params) {
  if (!Array.isArray(params.missing) || params.missing.length === 0) return '';
  const names = params.step === 'vendorAddress' ? missingFieldLabels(ui, params.missing) : params.missing;
  return names.length > 0 ? ` (${names.join(', ')})` : '';
}

function stepText(ui, params) {
  return ui(CONFIRM_STEP_KEYS[params.step] ?? CONFIRM_STEP_KEYS.creation, { n: params.n ?? '', name: params.name ?? '' });
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * A raw backend reason in the user's language (ETP-6361, live QA: "The tax ID check digit does not
 * match..." and "The Period does not exist or it is not opened" reached the UI in English).
 *
 * The reason text comes from other layers (the contacts handlers, the completion process), so it is
 * translated with the app's shared backend-error table, the same one every other window uses: FIRST
 * by `messageKeys` (the AD message keys the backend named, a stable identity, e.g. `PeriodNotAvailable`),
 * then by the exact known text (e.g. the tax id check digit). An unknown text, or none, is returned
 * as it came (the English reason) rather than hidden.
 *
 * @param {Function} ui the `useUI()` translator
 * @param {string|null|undefined} raw the backend's reason text
 * @param {string[]} [messageKeys] the AD message keys the backend named for it
 * @returns {string|null} `null` when there is no text and no key to translate
 */
export function localizeBackendReason(ui, raw, messageKeys = undefined) {
  const text = nonEmpty(raw) ?? '';
  const missingFields = localizeMissingFieldsText(ui, text) ?? localizeTooLongText(ui, text);
  if (missingFields) return missingFields;
  const keys = Array.isArray(messageKeys) ? messageKeys.filter((key) => typeof key === 'string' && key !== '') : [];
  if (!text && keys.length === 0) return null;
  const translated = translateBackendError(text, ui, keys.length > 0 ? { messageKeys: keys } : {});
  return nonEmpty(translated);
}

/**
 * The text of the reason a confirm failed, in the user's language.
 *
 * @param {Function} ui the `useUI()` translator
 * @param {{code?: string, params?: object, text?: string}|null} info the identifier (`errorInfo` of the
 *   review answer, or `{code: detailCode, params: detailParams}` of the live 422)
 * @param {string|null} [legacy] the raw stored string: legacy free text of rows written before the
 *   identifier, shown as it is when there is no `info`
 * @returns {string|null} `null` when there is nothing to show (the caller shows the no-detail text)
 */
export function confirmFailedDetail(ui, info, legacy = null) {
  const code = info?.code;
  if (!code) return localizeBackendReason(ui, legacy);
  const params = info.params ?? {};
  const key = CONFIRM_FAILED_DETAIL_KEYS[code];
  if (!key) {
    return localizeBackendReason(ui, nonEmpty(params.reason) ?? nonEmpty(params.message) ?? nonEmpty(info.text), params.messageKeys)
      ?? nonEmpty(legacy);
  }
  if (code === 'step_failed' || code === 'search_key_exists') {
    const missing = missingTail(ui, params);
    const reason = localizeBackendReason(ui, params.reason, params.messageKeys) ?? '';
    return ui(key, { step: stepText(ui, params), reason, missing });
  }
  if (code === 'vendor_address_incomplete') {
    return ui(key, { fields: vendorAddressFieldsTail(ui, params) });
  }
  if (code === 'step_refused_status') return ui(key, { step: stepText(ui, params), status: params.status ?? '' });
  if (code === 'refused') return ui(key, { ...params, message: localizeBackendReason(ui, params.message, params.messageKeys) ?? '' });
  return ui(key, { ...params });
}

/** ETP-6615: the sub-label of a PROCESSING row, by the server's `processingStage`. Unknown stage -> no label. */
export const PROCESSING_STAGE_LABEL_KEYS = Object.freeze({
  queued: 'invoiceInboxStageQueued',
  reading: 'invoiceInboxStageReading',
});

export function processingStageLabelKey(stage) {
  return typeof stage === 'string' && Object.hasOwn(PROCESSING_STAGE_LABEL_KEYS, stage)
    ? PROCESSING_STAGE_LABEL_KEYS[stage]
    : null;
}

export function statusLabelKey(status) {
  return STATUS_LABEL_KEYS[status] ?? null;
}

export function errorCodeLabelKey(code) {
  return ERROR_CODE_LABEL_KEYS[code] ?? ERROR_CODE_FALLBACK_KEY;
}

export function fileResultLabelKey(code) {
  return FILE_RESULT_LABEL_KEYS[code] ?? UPLOAD_FALLBACK_KEY;
}

export function uploadErrorLabelKey(code) {
  return UPLOAD_ERROR_LABEL_KEYS[code] ?? UPLOAD_FALLBACK_KEY;
}
