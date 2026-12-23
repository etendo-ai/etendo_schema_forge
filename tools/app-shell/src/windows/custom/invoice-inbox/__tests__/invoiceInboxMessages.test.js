// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxMessages.js
// New file justification: no existing test covers the messages module (the locales test only reads keys).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISCARD_ERROR_LABEL_KEYS, DISCARD_FALLBACK_KEY, DISCARD_STOPPING_CODES,
  discardFailureCode, discardReasonKey,
  CONFIRM_ERROR_LABEL_KEYS, CONFIRM_FALLBACK_KEY, CONFIRM_SEVERAL_KEY, CONFIRM_STOPPING_CODES, confirmReasonKey,
  CONFIRM_FAILED_DETAIL_KEYS, CONFIRM_STEP_KEYS, confirmFailedDetail, vendorAddressFieldsTail, localizeBackendReason,
  reprocessToast, reprocessSkipKey, reprocessErrorKey, REPROCESS_SKIP_LABEL_KEYS, REPROCESS_ERROR_LABEL_KEYS,
  REPROCESS_SKIP_FALLBACK_KEY, REPROCESS_ERROR_FALLBACK_KEY,
  PROCESSING_STAGE_LABEL_KEYS, processingStageLabelKey,
} from '../invoiceInboxMessages.js';
import { SAVE_ERROR_LABEL_KEYS, saveErrorKey } from '../invoiceInboxReviewModel.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

describe('discardFailureCode', () => {
  it('prefers the envelope code', () => {
    assert.equal(discardFailureCode({ code: 'not_discardable', httpStatus: 409 }), 'not_discardable');
    assert.equal(discardFailureCode({ code: 'org_not_allowed', httpStatus: 403 }), 'org_not_allowed');
  });
  it('derives access_denied from a code-less 403 and not_found from a 404', () => {
    assert.equal(discardFailureCode({ code: null, httpStatus: 403 }), 'access_denied');
    assert.equal(discardFailureCode({ code: null, httpStatus: 404 }), 'not_found');
  });
  it('is null for anything else', () => {
    assert.equal(discardFailureCode({ code: null, httpStatus: 500 }), null);
    assert.equal(discardFailureCode({ httpStatus: 409 }), null);
  });
});

describe('discardReasonKey', () => {
  it('maps every known code to its key', () => {
    for (const [code, key] of Object.entries(DISCARD_ERROR_LABEL_KEYS)) assert.equal(discardReasonKey(code), key);
    assert.equal(discardReasonKey('not_discardable'), 'invoiceInboxDiscardReasonNotDiscardable');
  });
  it('falls back for unknown or null codes', () => {
    assert.equal(discardReasonKey('weird'), DISCARD_FALLBACK_KEY);
    assert.equal(discardReasonKey(null), DISCARD_FALLBACK_KEY);
    assert.equal(discardReasonKey(undefined), DISCARD_FALLBACK_KEY);
  });
});

describe('DISCARD_STOPPING_CODES', () => {
  it('stops on feature_disabled and access_denied only', () => {
    assert.deepEqual([...DISCARD_STOPPING_CODES].sort(), ['access_denied', 'feature_disabled']);
    assert.equal(DISCARD_STOPPING_CODES.has('org_not_allowed'), false);
    assert.equal(DISCARD_STOPPING_CODES.has('not_discardable'), false);
  });
});

describe('confirmReasonKey / CONFIRM_STOPPING_CODES', () => {
  it('maps every known confirm code to its key', () => {
    for (const [code, key] of Object.entries(CONFIRM_ERROR_LABEL_KEYS)) assert.equal(confirmReasonKey(code), key, code);
    assert.equal(confirmReasonKey('price_list_tax_included'), 'invoiceInboxConfirmReasonPriceListTax');
    assert.equal(confirmReasonKey('QUOTA_EXCEEDED'), 'invoiceInboxConfirmReasonQuota');
  });
  it('vendor_exists and product_exists (ETP-6843) have their own batch reason and do not stop the run', () => {
    assert.equal(confirmReasonKey('vendor_exists'), 'invoiceInboxConfirmReasonVendorExists');
    assert.equal(confirmReasonKey('product_exists'), 'invoiceInboxConfirmReasonProductExists');
    assert.equal(CONFIRM_STOPPING_CODES.has('vendor_exists'), false);
    assert.equal(CONFIRM_STOPPING_CODES.has('product_exists'), false);
  });
  it('vendor_address_not_bill_to (ETP-6843) has its own batch reason and does not stop the run', () => {
    assert.equal(confirmReasonKey('vendor_address_not_bill_to'), 'invoiceInboxConfirmReasonVendorAddressNotBillTo');
    assert.equal(CONFIRM_ERROR_LABEL_KEYS.vendor_address_not_bill_to, 'invoiceInboxConfirmReasonVendorAddressNotBillTo');
    assert.equal(CONFIRM_STOPPING_CODES.has('vendor_address_not_bill_to'), false);
    // and the two address refusals that came before keep theirs
    assert.equal(confirmReasonKey('vendor_address_missing'), 'invoiceInboxConfirmReasonVendorAddress');
    assert.equal(confirmReasonKey('vendor_address_incomplete'), 'invoiceInboxConfirmReasonVendorAddressIncomplete');
  });
  it('falls back for unknown, invalid_request and null codes', () => {
    for (const code of ['weird', 'invalid_request', null, undefined]) assert.equal(confirmReasonKey(code), CONFIRM_FALLBACK_KEY, String(code));
    assert.notEqual(CONFIRM_SEVERAL_KEY, CONFIRM_FALLBACK_KEY);
  });
  it('stops on feature_disabled, access_denied and QUOTA_EXCEEDED only', () => {
    assert.deepEqual([...CONFIRM_STOPPING_CODES].sort(), ['QUOTA_EXCEEDED', 'access_denied', 'feature_disabled']);
    for (const code of ['org_not_allowed', 'price_list_tax_included', 'duplicate_invoice', 'missing_exchange_rate', 'vendor_address_missing', 'not_valid', 'confirm_failed']) {
      assert.equal(CONFIRM_STOPPING_CODES.has(code), false, code);
    }
  });
  it('a code-less 403 / 404 derive access_denied / not_found, which have confirm reasons', () => {
    assert.equal(confirmReasonKey(discardFailureCode({ code: null, httpStatus: 403 })), 'invoiceInboxConfirmReasonAccess');
    assert.equal(confirmReasonKey(discardFailureCode({ code: null, httpStatus: 404 })), 'invoiceInboxDiscardReasonNotFound');
  });
});

describe('confirmFailedDetail step_refused_status (ETP-6051)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const l = (loc) => JSON.parse(readFileSync(join(here, '..', '..', '..', '..', 'locales', `${loc}.json`), 'utf8')).genericLabels;
  const uiOf = (loc) => { const d = l(loc); return (key, params = {}) => String(d[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? ''); };
  it('names the translated step and the HTTP status; an unknown step reads as creation', () => {
    const info = { code: 'step_refused_status', params: { step: 'vendorAddress', status: 400 } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), info), 'El servidor rechazó el paso «Dirección del nuevo proveedor» (código 400). Contacta con soporte.');
    assert.match(confirmFailedDetail(uiOf('en_US'), info), /New vendor address.*400/);
    assert.match(confirmFailedDetail(uiOf('es_AR'), { code: 'step_refused_status', params: { step: 'invoice', status: 500 } }), /«Creación» \(código 500\)/);
  });
});

describe('confirmFailedDetail step_refused_status renders the step parameters (ETP-6051)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const labels = (loc) => JSON.parse(readFileSync(join(here, '..', '..', '..', '..', 'locales', `${loc}.json`), 'utf8')).genericLabels;
  const uiOf = (loc) => { const d = labels(loc); return (key, params = {}) => String(d[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? ''); };
  it('a line step carries its number and a product step its name', () => {
    for (const loc of ['en_US', 'es_ES', 'es_AR']) {
      const line = confirmFailedDetail(uiOf(loc), { code: 'step_refused_status', params: { step: 'line', n: 3, status: 400 } });
      assert.match(line, /3/, loc);
      assert.match(line, /400/, loc);
      const product = confirmFailedDetail(uiOf(loc), { code: 'step_refused_status', params: { step: 'product', name: 'Cable', status: 500 } });
      assert.match(product, /'Cable'/, loc);
      assert.doesNotMatch(product, /''/, loc);
    }
  });
});

describe('confirmFailedDetail (the failure identifier, ETP-6051)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const locales = Object.fromEntries(['en_US', 'es_ES', 'es_AR'].map((l) => [
    l, JSON.parse(readFileSync(join(here, '..', '..', '..', '..', 'locales', `${l}.json`), 'utf8')).genericLabels,
  ]));
  // a ui() that interpolates `{name}` from the given locale
  const uiOf = (locale) => (key, params = {}) => String(locales[locale][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');

  it('every code the backend writes and every step has a translation in the three locales', () => {
    const codes = ['no_lookups', 'completion_error', 'no_vendor_category', 'no_product_sequence', 'no_file', 'attach_failed',
      'currency_mismatch', 'total_mismatch', 'step_failed', 'search_key_exists', 'payment_term_mismatch', 'payment_method_unusable', 'refused', 'step_refused_status', 'vendor_address_incomplete', 'vendor_address_missing'];
    assert.deepEqual(Object.keys(CONFIRM_FAILED_DETAIL_KEYS).sort(), [...codes].sort());
    assert.deepEqual(Object.keys(CONFIRM_STEP_KEYS).sort(), ['creation', 'header', 'line', 'paymentTerm', 'product', 'vendor', 'vendorAddress']);
    for (const locale of Object.keys(locales)) {
      for (const key of [...Object.values(CONFIRM_FAILED_DETAIL_KEYS), ...Object.values(CONFIRM_STEP_KEYS)]) {
        assert.ok(String(locales[locale][key] ?? '').trim(), `${locale}.${key}`);
      }
    }
  });

  it('translates a step failure with its translated step, reason and missing fields', () => {
    const info = { code: 'step_failed', params: { step: 'line', n: 2, reason: 'Required fields are missing', missing: ['unitPrice', 'tax'] } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), info), 'Línea 2: Required fields are missing (unitPrice, tax)');
    assert.equal(confirmFailedDetail(uiOf('en_US'), info), 'Line 2: Required fields are missing (unitPrice, tax)');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'step_failed', params: { step: 'product', name: 'Cable', reason: 'x' } }), "Nuevo producto 'Cable': x");
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'step_failed', params: { step: 'weird', reason: 'x' } }), 'Creación: x');
  });

  it('translates the codes with their params', () => {
    assert.match(confirmFailedDetail(uiOf('es_ES'), { code: 'total_mismatch', params: { invoice: '121.02', document: '121.00' } }), /121\.02.*121\.00/);
    assert.equal(confirmFailedDetail(uiOf('es_AR'), { code: 'search_key_exists', params: { step: 'product', name: 'Cable' } }), "Nuevo producto 'Cable': la clave de búsqueda ya existe");
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'refused', params: { message: 'Período cerrado' } }), 'Período cerrado');
    assert.equal(confirmFailedDetail(uiOf('en_US'), { code: 'no_file', params: {} }), 'The original file of the document is no longer available.');
  });

  it('translates the payment term mismatch and the payment term creation step', () => {
    assert.match(confirmFailedDetail(uiOf('es_ES'), { code: 'payment_term_mismatch', params: {} }), /condición de pago ya no genera el vencimiento/);
    assert.match(confirmFailedDetail(uiOf('en_US'), { code: 'payment_term_mismatch', params: {} }), /no longer produces the selected due date/);
    assert.equal(confirmFailedDetail(uiOf('es_AR'), { code: 'step_failed', params: { step: 'paymentTerm', reason: 'x' } }), 'Nueva condición de pago: x');
  });

  it('translates payment_method_unusable (the stored method was deactivated) in the three locales', () => {
    assert.equal(CONFIRM_FAILED_DETAIL_KEYS.payment_method_unusable, 'invoiceInboxConfirmDetailPaymentMethodUnusable');
    assert.match(confirmFailedDetail(uiOf('es_ES'), { code: 'payment_method_unusable', params: {} }), /método de pago ya no está disponible/);
    assert.match(confirmFailedDetail(uiOf('es_AR'), { code: 'payment_method_unusable', params: {} }), /método de pago ya no está disponible/);
    assert.match(confirmFailedDetail(uiOf('en_US'), { code: 'payment_method_unusable', params: {} }), /payment method is not available any more/);
  });

  it('an unknown code falls back to params.reason, params.message, then text', () => {
    const ui = uiOf('es_ES');
    assert.equal(confirmFailedDetail(ui, { code: 'brand_new', params: { reason: 'r', message: 'm' }, text: 't' }), 'r');
    assert.equal(confirmFailedDetail(ui, { code: 'brand_new', params: { message: 'm' }, text: 't' }), 'm');
    assert.equal(confirmFailedDetail(ui, { code: 'brand_new', params: {}, text: 't' }), 't');
    assert.equal(confirmFailedDetail(ui, { code: 'brand_new' }), null);
  });

  it('without an identifier it shows the legacy free text as it is, or nothing', () => {
    const ui = uiOf('es_ES');
    assert.equal(confirmFailedDetail(ui, null, 'line 2: tax is required'), 'line 2: tax is required');
    assert.equal(confirmFailedDetail(ui, undefined, '   '), null);
    assert.equal(confirmFailedDetail(ui, null), null);
  });
});

describe('confirmFailedDetail translates the backend reason (ETP-6361, live QA)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const locales = Object.fromEntries(['en_US', 'es_ES', 'es_AR'].map((l) => [
    l, JSON.parse(readFileSync(join(here, '..', '..', '..', '..', 'locales', `${l}.json`), 'utf8')).genericLabels,
  ]));
  const uiOf = (locale) => (key, params = {}) => String(locales[locale][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');
  const TAX = 'The tax ID check digit does not match. Review the number.';
  const PERIOD = 'The Period does not exist or it is not opened';

  it('step_failed with the tax id check digit reason (a new vendor) is translated in the three locales', () => {
    const info = { code: 'step_failed', params: { step: 'vendor', reason: TAX } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), info), 'Nuevo proveedor: El dígito de control no coincide. Revisa el número.');
    assert.equal(confirmFailedDetail(uiOf('es_AR'), info), 'Nuevo proveedor: El dígito de control no coincide. Revisá el número.');
    assert.equal(confirmFailedDetail(uiOf('en_US'), info), 'New vendor: The check digit does not match. Review the number.');
  });

  it('refused with the period message keys is translated by identity, whatever its English text says', () => {
    const info = { code: 'refused', params: { message: PERIOD, messageKeys: ['PeriodNotAvailable'] } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), info), 'El período contable de la fecha del documento no está abierto.');
    assert.equal(confirmFailedDetail(uiOf('en_US'), info), "The accounting period of the document's date is not open.");
    const odd = { code: 'refused', params: { message: 'texto distinto', messageKeys: ['PeriodNotAvailable'] } };
    assert.equal(confirmFailedDetail(uiOf('es_AR'), odd), 'El período contable de la fecha del documento no está abierto.');
  });

  it('a refusal recorded BEFORE the message keys existed is recognised by its exact text', () => {
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'refused', params: { message: PERIOD } }),
      'El período contable de la fecha del documento no está abierto.');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'step_failed', params: { step: 'header', reason: PERIOD } }),
      'Cabecera de la factura: El período contable de la fecha del documento no está abierto.');
  });

  it('the legacy free text and an unknown code are translated when known, else kept as the English reason', () => {
    assert.equal(confirmFailedDetail(uiOf('es_ES'), null, TAX), 'El dígito de control no coincide. Revisa el número.');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'brand_new', params: { reason: TAX } }), 'El dígito de control no coincide. Revisa el número.');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'refused', params: { message: 'Something unforeseen' } }), 'Something unforeseen');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'refused', params: { message: 'Something unforeseen', messageKeys: ['NoSuchKey'] } }), 'Something unforeseen');
  });
});

describe('reprocessToast (ETP-6361)', () => {
  const ok = (id) => id;
  it('every document queued: a success, singular for one and counted for many', () => {
    assert.deepEqual(reprocessToast({ total: 1, queued: [ok('a')], skipped: [], failed: null }),
      { tone: 'success', key: 'invoiceInboxReprocessQueuedOne', params: {}, reasonKeys: [], reason: null });
    assert.deepEqual(reprocessToast({ total: 3, queued: ['a', 'b', 'c'], skipped: [], failed: null }),
      { tone: 'success', key: 'invoiceInboxReprocessQueuedMany', params: { count: 3 }, reasonKeys: [], reason: null });
  });

  it('some documents skipped: a warning with queued, total and skipped, and the distinct reasons in order', () => {
    const out = reprocessToast({
      total: 4, queued: ['a'],
      skipped: [{ id: 'b', reason: 'processing' }, { id: 'c', reason: 'confirmed' }, { id: 'd', reason: 'processing' }],
      failed: null,
    });
    assert.equal(out.tone, 'warning');
    assert.equal(out.key, 'invoiceInboxReprocessPartialMany');
    assert.deepEqual(out.params, { queued: 1, total: 4, skipped: 3 });
    assert.deepEqual(out.reasonKeys, ['invoiceInboxReprocessSkipProcessing', 'invoiceInboxReprocessSkipConfirmed']);
  });

  it('exactly ONE document skipped uses the singular partial message', () => {
    const out = reprocessToast({ total: 3, queued: ['a', 'b'], skipped: [{ id: 'c', reason: 'confirmed' }], failed: null });
    assert.equal(out.key, 'invoiceInboxReprocessPartialOne');
    assert.deepEqual(out.params, { queued: 2, total: 3, skipped: 1 });
  });

  it('two or more skipped use the plural partial message', () => {
    const out = reprocessToast({ total: 3, queued: ['a'], skipped: [{ id: 'b', reason: 'confirmed' }, { id: 'c', reason: 'confirmed' }], failed: null });
    assert.equal(out.key, 'invoiceInboxReprocessPartialMany');
    assert.equal(out.params.skipped, 2);
  });

  it('nothing queued: a warning "none" with the reasons', () => {
    const out = reprocessToast({ total: 2, queued: [], skipped: [{ id: 'a', reason: 'discarded' }, { id: 'b', reason: 'not_found' }], failed: null });
    assert.equal(out.tone, 'warning');
    assert.equal(out.key, 'invoiceInboxReprocessNone');
    assert.deepEqual(out.reasonKeys, ['invoiceInboxReprocessSkipDiscarded', 'invoiceInboxReprocessSkipNotFound']);
  });

  it('an unknown or missing skip reason falls back to the generic one', () => {
    const out = reprocessToast({ total: 2, queued: [], skipped: [{ id: 'a', reason: 'weird' }, { id: 'b', reason: null }], failed: null });
    assert.deepEqual(out.reasonKeys, [REPROCESS_SKIP_FALLBACK_KEY]);
  });

  it('a refused request is an error with the reason of its code', () => {
    assert.deepEqual(reprocessToast({ total: 21, queued: [], skipped: [], failed: { code: 'too_many_documents' } }), {
      tone: 'error', key: 'invoiceInboxReprocessFailed', params: {}, reasonKeys: [], reason: { reasonKey: 'invoiceInboxReprocessErrorTooMany' },
    });
  });

  it('a network failure shows its already translated text instead of a key', () => {
    const out = reprocessToast({ total: 1, queued: [], skipped: [], failed: { code: 'network', reasonText: 'Sin conexion' } });
    assert.equal(out.tone, 'error');
    assert.deepEqual(out.reason, { reasonText: 'Sin conexion' });
  });

  it('a refusal with an unknown or null code uses the generic error', () => {
    for (const code of ['boom', null, undefined]) {
      assert.deepEqual(reprocessToast({ total: 1, queued: [], skipped: [], failed: { code } }).reason, { reasonKey: REPROCESS_ERROR_FALLBACK_KEY });
    }
  });

  it('maps every documented skip reason and refusal code', () => {
    for (const [reason, key] of Object.entries(REPROCESS_SKIP_LABEL_KEYS)) assert.equal(reprocessSkipKey(reason), key);
    for (const [code, key] of Object.entries(REPROCESS_ERROR_LABEL_KEYS)) assert.equal(reprocessErrorKey(code), key);
    assert.deepEqual(Object.keys(REPROCESS_SKIP_LABEL_KEYS).sort(), ['confirmed', 'discarded', 'not_found', 'org_not_allowed', 'processing']);
    assert.deepEqual(Object.keys(REPROCESS_ERROR_LABEL_KEYS).sort(), ['access_denied', 'feature_disabled', 'invalid_request', 'too_many_documents']);
  });
});

describe('the new vendor address refusal never shows internal field names (ETP-6361)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const locales = Object.fromEntries(['en_US', 'es_ES', 'es_AR'].map((l) => [
    l, JSON.parse(readFileSync(join(here, '..', '..', '..', '..', 'locales', `${l}.json`), 'utf8')).genericLabels,
  ]));
  const uiOf = (locale) => (key, params = {}) => String(locales[locale][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');
  const RAW = 'Missing required field(s): streetName, cityName';

  it('step_failed on the vendor address step translates the stored English reason', () => {
    const info = { code: 'step_failed', params: { step: 'vendorAddress', reason: RAW } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), info), 'Dirección del nuevo proveedor: Faltan datos obligatorios: Calle, Ciudad');
    assert.equal(confirmFailedDetail(uiOf('es_AR'), info), 'Dirección del nuevo proveedor: Faltan datos obligatorios: Calle, Ciudad');
    assert.equal(confirmFailedDetail(uiOf('en_US'), info), 'New vendor address: Required fields are missing: Street, City');
  });

  it('the legacy text and an unknown code with that reason are translated too', () => {
    assert.equal(confirmFailedDetail(uiOf('es_ES'), null, RAW), 'Faltan datos obligatorios: Calle, Ciudad');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), { code: 'brand_new', params: { reason: RAW } }), 'Faltan datos obligatorios: Calle, Ciudad');
  });

  it('a field name nobody knows is dropped, never shown; with none known the sentence is generic', () => {
    assert.equal(confirmFailedDetail(uiOf('es_ES'), null, 'Missing required field(s): streetName, secretColumn'), 'Faltan datos obligatorios: Calle');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), null, 'Missing required field(s): secretColumn'), 'Faltan datos obligatorios.');
    assert.equal(confirmFailedDetail(uiOf('en_US'), null, 'Missing required field(s): secretColumn'), 'Required fields are missing.');
  });

  it('the missing-fields sentence is matched case-insensitively, tolerates spacing, and rejects an empty or multi-line list', () => {
    const es = uiOf('es_ES');
    assert.equal(confirmFailedDetail(es, null, 'MISSING REQUIRED FIELD(S):    streetName'), 'Faltan datos obligatorios: Calle');
    assert.equal(confirmFailedDetail(es, null, 'Missing required field(s):   '), 'Faltan datos obligatorios.');
    assert.equal(confirmFailedDetail(es, null, 'Missing required field(s):'), 'Missing required field(s):');
    assert.equal(confirmFailedDetail(es, null, 'Missing required field(s): streetName\ncityName'), 'Missing required field(s): streetName\ncityName');
  });

  it('the missing list of the vendor address step is shown as labels, other steps keep theirs', () => {
    const info = { code: 'step_failed', params: { step: 'vendorAddress', reason: 'x', missing: ['streetName', 'weird'] } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), info), 'Dirección del nuevo proveedor: x (Calle)');
  });

  it('the stored detail vendor_address_incomplete names its fields as labels (all) or "at least one of" (any)', () => {
    const all = { code: 'vendor_address_incomplete', params: { fields: ['address', 'city'], require: 'all' } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), all), 'La dirección del proveedor nuevo está incompleta: Calle, Ciudad.');
    assert.equal(confirmFailedDetail(uiOf('en_US'), all), "The new vendor's address is incomplete: Street, City.");
    const any = { code: 'vendor_address_incomplete', params: { fields: ['address', 'postalCode', 'city', 'countryName'], require: 'any' } };
    assert.equal(confirmFailedDetail(uiOf('es_AR'), any), 'La dirección del proveedor nuevo está incompleta (al menos uno de: Calle, Código postal, Ciudad, País).');
    assert.equal(confirmFailedDetail(uiOf('en_US'), { code: 'vendor_address_incomplete', params: { fields: ['internalName'] } }), "The new vendor's address is incomplete.");
  });

  it('vendorAddressFieldsTail never shows an unknown field name', () => {
    const ui = uiOf('en_US');
    assert.equal(vendorAddressFieldsTail(ui, { fields: ['countryName'] }), ': Country');
    assert.equal(vendorAddressFieldsTail(ui, { fields: ['x'] }), '');
    assert.equal(vendorAddressFieldsTail(ui, {}), '');
    assert.equal(vendorAddressFieldsTail(ui, undefined), '');
  });

  it('a vendor_address_missing detail code (a linked vendor with no address) never says the new vendor\'s address is incomplete', () => {
    for (const locale of Object.keys(locales)) {
      const text = confirmFailedDetail(uiOf(locale), { code: 'vendor_address_missing', params: { missing: ['streetName', 'cityName'] } });
      assert.equal(text, locales[locale].invoiceInboxConfirmDetailVendorAddressMissing, locale);
      assert.doesNotMatch(text, /streetName|cityName/, locale);
      assert.notEqual(text, locales[locale].invoiceInboxConfirmDetailVendorAddressIncomplete.replace('{fields}', ''), locale);
    }
    assert.equal(confirmFailedDetail(uiOf('en_US'), { code: 'vendor_address_missing', params: {} }), 'The vendor has no usable address. Complete the address.');
  });

  it('vendor_address_missing and vendor_address_incomplete refuse with two different texts that both end with a period', () => {
    for (const locale of Object.keys(locales)) {
      const l = locales[locale];
      assert.notEqual(l.invoiceInboxConfirmErrorVendorAddress, l.invoiceInboxConfirmErrorVendorAddressIncomplete.replace('{fields}', ''), locale);
      for (const key of ['invoiceInboxConfirmErrorVendorAddress', 'invoiceInboxConfirmErrorVendorAddressIncomplete', 'invoiceInboxConfirmDetailVendorAddressMissing', 'invoiceInboxConfirmDetailVendorAddressIncomplete']) {
        assert.match(l[key], /\.$/, `${locale}.${key}`);
      }
    }
  });

  it('the confirm refusal code vendor_address_missing has a localized text in the three locales', () => {
    for (const locale of Object.keys(locales)) {
      assert.ok(locales[locale].invoiceInboxConfirmErrorVendorAddress.length > 10, locale);
      assert.doesNotMatch(locales[locale].invoiceInboxConfirmErrorVendorAddress, /streetName|cityName/);
    }
  });
});

describe('vendor_address_too_long messages (ETP-6843, CP-30b)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const locales = Object.fromEntries(['en_US', 'es_ES', 'es_AR'].map((l) => [
    l, JSON.parse(readFileSync(join(here, '..', '..', '..', '..', 'locales', `${l}.json`), 'utf8')).genericLabels,
  ]));
  const uiOf = (locale) => (key, params = {}) => String(locales[locale][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');

  it('the confirm batch reason and the save refusal key are mapped by code', () => {
    assert.equal(confirmReasonKey('vendor_address_too_long'), 'invoiceInboxConfirmReasonVendorAddressTooLong');
    assert.equal(CONFIRM_ERROR_LABEL_KEYS.vendor_address_too_long, 'invoiceInboxConfirmReasonVendorAddressTooLong');
    assert.equal(saveErrorKey('vendor_address_too_long'), 'invoiceInboxConfirmErrorVendorAddressTooLong');
    assert.equal(SAVE_ERROR_LABEL_KEYS.vendor_address_too_long, 'invoiceInboxConfirmErrorVendorAddressTooLong');
  });

  it('is a per-document refusal, not one that stops the batch', () => {
    assert.equal(CONFIRM_STOPPING_CODES.has('vendor_address_too_long'), false);
  });

  it('vendorAddressFieldsTail accepts bare keys, {field, max} objects and a mix, deduplicated by label', () => {
    const ui = uiOf('en_US');
    assert.equal(vendorAddressFieldsTail(ui, { fields: ['address'] }), ': Street');
    assert.equal(vendorAddressFieldsTail(ui, { fields: [{ field: 'address', max: 60 }] }), ': Street');
    assert.equal(vendorAddressFieldsTail(ui, { fields: [{ field: 'address', max: 60 }, { field: 'buildingNumber', max: 16 }, { field: 'buildingName', max: 35 }] }),
      ': Street, Number, Building name');
    assert.equal(vendorAddressFieldsTail(ui, { fields: ['address', { field: 'buildingName', max: 35 }] }), ': Street, Building name');
    assert.equal(vendorAddressFieldsTail(ui, { fields: ['address', { field: 'streetName', max: 60 }] }), ': Street');
  });

  it('vendorAddressFieldsTail drops an unknown, name-less or null object entry instead of crashing', () => {
    const ui = uiOf('en_US');
    assert.equal(vendorAddressFieldsTail(ui, { fields: [{ field: 'internalColumn', max: 5 }] }), '');
    assert.equal(vendorAddressFieldsTail(ui, { fields: [{ max: 60 }, null, {}] }), '');
    assert.equal(vendorAddressFieldsTail(ui, { fields: [null, { field: 'address', max: 60 }] }), ': Street');
    assert.equal(vendorAddressFieldsTail(ui, { fields: [{ name: 'address' }] }), ': Street');
  });

  it('localizeBackendReason turns the raw English "Field(s) exceed maximum length" into the friendly text in every locale', () => {
    const raw = 'Field(s) exceed maximum length: streetName';
    assert.equal(localizeBackendReason(uiOf('en_US'), raw), 'The vendor address has texts that are too long: Street. Shorten them and confirm again.');
    assert.equal(localizeBackendReason(uiOf('es_ES'), raw), 'La dirección del proveedor tiene textos demasiado largos: Calle. Acórtalos y vuelve a confirmar.');
    assert.equal(localizeBackendReason(uiOf('es_AR'), raw), 'La dirección del proveedor tiene textos demasiado largos: Calle. Acortalos y volvé a confirmar.');
    assert.doesNotMatch(localizeBackendReason(uiOf('es_ES'), raw), /streetName|exceed/);
  });

  it('is matched case-insensitively, lists several known fields and keeps the labels deduplicated', () => {
    const es = uiOf('es_ES');
    assert.equal(localizeBackendReason(es, 'FIELD(S) EXCEED MAXIMUM LENGTH: streetName, buildingNumber'),
      'La dirección del proveedor tiene textos demasiado largos: Calle, Número. Acórtalos y vuelve a confirmar.');
    assert.equal(localizeBackendReason(es, 'Field(s) exceed maximum length: streetName, address'),
      'La dirección del proveedor tiene textos demasiado largos: Calle. Acórtalos y vuelve a confirmar.');
  });

  it('an unknown field name is never shown: the sentence stays friendly with no field tail', () => {
    assert.equal(localizeBackendReason(uiOf('en_US'), 'Field(s) exceed maximum length: secretColumn'),
      'The vendor address has texts that are too long. Shorten them and confirm again.');
    assert.equal(localizeBackendReason(uiOf('es_ES'), 'Field(s) exceed maximum length: secretColumn, streetName'),
      'La dirección del proveedor tiene textos demasiado largos: Calle. Acórtalos y vuelve a confirmar.');
  });

  it('a multi-line body is not that sentence and is kept as the raw text', () => {
    const raw = 'Field(s) exceed maximum length: streetName\ncityName';
    assert.equal(localizeBackendReason(uiOf('en_US'), raw), raw);
  });

  it('other English texts are not mistaken for it', () => {
    assert.equal(localizeBackendReason(uiOf('en_US'), 'Something unforeseen'), 'Something unforeseen');
    assert.equal(localizeBackendReason(uiOf('en_US'), null), null);
    assert.equal(localizeBackendReason(uiOf('en_US'), ''), null);
  });

  it('confirmFailedDetail translates the stored raw reason of a failed vendor address step and a legacy string', () => {
    const raw = 'Field(s) exceed maximum length: streetName';
    const info = { code: 'step_failed', params: { step: 'vendorAddress', reason: raw } };
    assert.equal(confirmFailedDetail(uiOf('es_ES'), info), 'Dirección del nuevo proveedor: La dirección del proveedor tiene textos demasiado largos: Calle. Acórtalos y vuelve a confirmar.');
    assert.equal(confirmFailedDetail(uiOf('es_ES'), null, raw), 'La dirección del proveedor tiene textos demasiado largos: Calle. Acórtalos y vuelve a confirmar.');
  });
});

describe('processingStageLabelKey (ETP-6615)', () => {
  it('maps the two server stages to their label keys', () => {
    assert.equal(processingStageLabelKey('queued'), 'invoiceInboxStageQueued');
    assert.equal(processingStageLabelKey('reading'), 'invoiceInboxStageReading');
    assert.deepEqual(Object.keys(PROCESSING_STAGE_LABEL_KEYS).sort(), ['queued', 'reading']);
  });

  it('returns null for an unknown, empty, null or undefined stage', () => {
    for (const stage of ['warming-up', 'QUEUED', '', null, undefined, 0, {}]) {
      assert.equal(processingStageLabelKey(stage), null, String(stage));
    }
  });

  it('does not resolve inherited object properties', () => {
    assert.equal(processingStageLabelKey('toString'), null);
    assert.equal(processingStageLabelKey('constructor'), null);
  });
});
