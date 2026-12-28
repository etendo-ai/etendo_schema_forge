// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewLines.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxMessages.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxFilters.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxPage.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewModel.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxConfirmModel.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewDrawer.jsx
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..');
const locales = Object.fromEntries(['en_US', 'es_ES', 'es_AR'].map((l) => [
  l, JSON.parse(readFileSync(join(here, '..', '..', '..', '..', 'locales', `${l}.json`), 'utf8')),
]));

// Every `invoiceInbox*` key literal in the window's sources, plus the shared generic labels the
// window reads through `ui()`.
const sources = readdirSync(dir).filter((f) => /\.(js|jsx)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8'));
const inboxKeys = [...new Set(sources.flatMap((src) => [...src.matchAll(/['"`](invoiceInbox[A-Za-z]+)['"`]/g)].map((m) => m[1])))];
const DISCARD_KEYS = [
  'invoiceInboxDiscardTitleOne', 'invoiceInboxDiscardTitleMany', 'invoiceInboxDiscardBodyOne', 'invoiceInboxDiscardBodyMany',
  'invoiceInboxDiscardInProgress', 'invoiceInboxDiscarding', 'invoiceInboxDiscardedOne', 'invoiceInboxDiscardedMany',
  'invoiceInboxDiscardPartial', 'invoiceInboxDiscardFailed', 'invoiceInboxDiscardReasonNotDiscardable',
  'invoiceInboxDiscardReasonNotFound', 'invoiceInboxDiscardReasonOrg', 'invoiceInboxDiscardReasonAccess',
  'invoiceInboxDiscardReasonFeatureDisabled', 'invoiceInboxDiscardReasonGeneric', 'invoiceInboxPurgeAt',
  'invoiceInboxRowActionSoon',
];
const SHARED_KEYS = ['comingSoon', 'copy', 'close', 'retry', 'refresh'];

describe('Invoice Inbox locale keys', () => {
  it('finds the keys the window uses', () => {
    assert.ok(inboxKeys.length > 40, `expected many keys, found ${inboxKeys.length}`);
  });

  // The "Resultado de tus cargas" panel was REMOVED (ETP-6361): its keys must not come back.
  const REMOVED_RESULT_KEYS = [
    'invoiceInboxResultTitle', 'invoiceInboxResultAria', 'invoiceInboxResultReadingTitle', 'invoiceInboxResultReadingHint',
    'invoiceInboxResultMixed', 'invoiceInboxResultDoneOne', 'invoiceInboxResultDoneMany', 'invoiceInboxResultDoneWithErrors',
    'invoiceInboxResultAllGoodHint', 'invoiceInboxResultReasonLine', 'invoiceInboxResultHandled', 'invoiceInboxResultGone',
    'invoiceInboxResultLoadError',
    'invoiceInboxResultViewBatch', 'invoiceInboxResultViewErrors', 'invoiceInboxFilterThisBatch', 'invoiceInboxFilterThisBatchErrors',
    'invoiceInboxFilterBatchClear', 'invoiceInboxResultDismiss',
  ];

  it('the removed result-panel and batch-filter keys are gone from the locales and the sources', () => {
    for (const key of REMOVED_RESULT_KEYS) {
      assert.ok(!inboxKeys.includes(key), `${key} is still used by the sources`);
      for (const json of Object.values(locales)) assert.equal(json.genericLabels[key], undefined, `${key} still in a locale`);
    }
  });

  it('the matching summary reuses the toast keys: invoiceInboxMatchSummary is gone and the four toast keys exist in every locale', () => {
    assert.ok(!inboxKeys.includes('invoiceInboxMatchSummary'));
    const toastKeys = ['invoiceInboxConfirmMatchedOne', 'invoiceInboxConfirmMatchedMany', 'invoiceInboxConfirmUnmatchedOne', 'invoiceInboxConfirmUnmatchedMany'];
    for (const key of toastKeys) assert.ok(inboxKeys.includes(key), `${key} not used by the sources`);
    for (const json of Object.values(locales)) {
      assert.equal(json.genericLabels.invoiceInboxMatchSummary, undefined);
      for (const key of toastKeys) assert.ok(json.genericLabels[key], key);
      assert.match(json.genericLabels.invoiceInboxConfirmMatchedMany, /\{count\}/);
      assert.match(json.genericLabels.invoiceInboxConfirmUnmatchedMany, /\{count\}/);
    }
    // es_AR keeps the same keys as es_ES (voseo/remito wording may differ, the keys may not).
    for (const key of Object.keys(locales.es_ES.genericLabels).filter((k) => /^invoiceInboxMatch|^invoiceInboxConfirm(Un)?[Mm]atched/.test(k))) {
      assert.ok(locales.es_AR.genericLabels[key], `es_AR misses ${key}`);
    }
  });

  it('the upload tray keeps its stay notice in every locale', () => {
    assert.ok(inboxKeys.includes('invoiceInboxUploadStayNotice'));
    for (const json of Object.values(locales)) assert.ok(json.genericLabels.invoiceInboxUploadStayNotice);
  });

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines every genericLabels key the window uses, non-empty`, () => {
      const missing = [...inboxKeys, ...SHARED_KEYS].filter((k) => typeof json.genericLabels?.[k] !== 'string' || !json.genericLabels[k].trim());
      assert.deepEqual(missing, []);
    });

    it(`${locale} has the "Invoice Inbox" menu label`, () => {
      assert.ok(json.menus?.['Invoice Inbox'], 'menus["Invoice Inbox"] missing');
    });
  }

  it('the parameterised messages keep the same placeholders in every locale', () => {
    const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
    for (const key of inboxKeys) {
      const base = placeholders(locales.en_US.genericLabels[key]);
      for (const locale of ['es_ES', 'es_AR']) {
        assert.deepEqual(placeholders(locales[locale].genericLabels[key]), base, `${locale}.${key}`);
      }
    }
  });

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines the ${DISCARD_KEYS.length} discard keys, used by the sources, non-empty`, () => {
      const missing = DISCARD_KEYS.filter((k) => typeof json.genericLabels?.[k] !== 'string' || !json.genericLabels[k].trim());
      assert.deepEqual(missing, []);
      assert.deepEqual(DISCARD_KEYS.filter((k) => !inboxKeys.includes(k)), []);
    });
  }

  it('the discard texts keep the same placeholders in every locale', () => {
    const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
    for (const key of DISCARD_KEYS) {
      for (const locale of ['es_ES', 'es_AR']) {
        assert.deepEqual(placeholders(locales[locale].genericLabels[key]), placeholders(locales.en_US.genericLabels[key]), `${locale}.${key}`);
      }
    }
  });

  it('no discard dialog body mentions a 30-day retention', () => {
    for (const [locale, json] of Object.entries(locales)) {
      for (const k of ['invoiceInboxDiscardBodyOne', 'invoiceInboxDiscardBodyMany']) {
        assert.doesNotMatch(json.genericLabels[k], /30/, `${locale}.${k}`);
      }
    }
  });

  it('es_ES texts the user reads', () => {
    const g = locales.es_ES.genericLabels;
    assert.equal(g.invoiceInboxDiscardTitleOne, '¿Descartar esta factura?');
    assert.match(g.invoiceInboxDiscardTitleMany, /¿Descartar \{+\s*count\s*\}+ facturas\?/);
    assert.match(g.invoiceInboxErrorForeignReceiver, /La factura no está emitida a tu empresa/);
  });

  // Review panel (ETP-6050): the invoiceInboxReview* keys.
  describe('review panel keys', () => {
    const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
    const reviewKeys = Object.keys(locales.en_US.genericLabels).filter((k) => k.startsWith('invoiceInboxReview'));

    it('there are 80+ review keys in en_US and the sources use them', () => {
      assert.ok(reviewKeys.length >= 80, `found ${reviewKeys.length}`);
      const usedReview = inboxKeys.filter((k) => k.startsWith('invoiceInboxReview'));
      assert.ok(usedReview.length >= 70, `sources use ${usedReview.length}`);
      assert.deepEqual(usedReview.filter((k) => !reviewKeys.includes(k)), []);
    });

    for (const locale of ['es_ES', 'es_AR']) {
      it(`${locale} defines exactly the review keys of en_US, non-empty, with the same placeholders`, () => {
        const g = locales[locale].genericLabels;
        const own = Object.keys(g).filter((k) => k.startsWith('invoiceInboxReview'));
        assert.deepEqual(own.sort(), [...reviewKeys].sort());
        for (const key of reviewKeys) {
          assert.ok(String(g[key]).trim(), `${locale}.${key} empty`);
          assert.deepEqual(placeholders(g[key]), placeholders(locales.en_US.genericLabels[key]), `${locale}.${key}`);
        }
      });
    }

    it('the singular variants carry no count placeholder and the plural ones do, in every locale', () => {
      for (const json of Object.values(locales)) {
        const g = json.genericLabels;
        for (const key of ['invoiceInboxReviewVendorAmbiguousTitleOne', 'invoiceInboxReviewProductAmbiguousTagOne', 'invoiceInboxReviewPendingOne']) {
          assert.deepEqual(placeholders(g[key]), [], key);
        }
        for (const key of ['invoiceInboxReviewVendorAmbiguousTitle', 'invoiceInboxReviewProductAmbiguousTag', 'invoiceInboxReviewPendingMany']) {
          assert.deepEqual(placeholders(g[key]), ['count'], key);
        }
      }
    });

    it('the Spanish singular texts read as the design does', () => {
      for (const l of ['es_ES', 'es_AR']) {
        assert.equal(locales[l].genericLabels.invoiceInboxReviewVendorAmbiguousTitleOne, 'Etendo AI propone 1 proveedor');
        assert.equal(locales[l].genericLabels.invoiceInboxReviewProductAmbiguousTagOne, '1 producto posible');
      }
    });

    it('es_ES review texts have no voseo', () => {
      for (const key of reviewKeys) {
        assert.doesNotMatch(locales.es_ES.genericLabels[key], /\b(Podés|Tenés|Querés|Revisalas|vos)\b/, key);
      }
    });
  });
});

// ETP-6050 S2: editing, autosave, line discount, resolution of vendor / product (31 new keys).
describe('review panel editing keys (S2)', () => {
  const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
  const S2_KEYS = [
    'invoiceInboxReviewColDiscount', 'invoiceInboxReviewLineDiscountDetail',
    'invoiceInboxSaveSaving', 'invoiceInboxSaveSaved', 'invoiceInboxSaveReloadedTitle',
    'invoiceInboxSaveErrorStale', 'invoiceInboxSaveErrorNotEditable', 'invoiceInboxSaveErrorNotReviewable',
    'invoiceInboxSaveErrorNotValid', 'invoiceInboxSaveErrorInvalidValue', 'invoiceInboxSaveErrorTooManyLines',
    'invoiceInboxSaveErrorLineNotFound', 'invoiceInboxSaveErrorUnknownVendor', 'invoiceInboxSaveErrorUnknownProduct',
    'invoiceInboxSaveErrorUnknownCategory', 'invoiceInboxSaveErrorUnknownUom', 'invoiceInboxSaveErrorTooLarge',
    'invoiceInboxSaveErrorAccess', 'invoiceInboxSaveErrorGeneric',
    'invoiceInboxReviewProductMatchManual', 'invoiceInboxReviewVendorLinkedManual',
    'invoiceInboxReviewProductCategory', 'invoiceInboxReviewProductUom', 'invoiceInboxReviewProductNewRequired',
    'invoiceInboxReviewProductCreateNewButton', 'invoiceInboxReviewVendorCreateNewButton',
    'invoiceInboxReviewFieldEmail', 'invoiceInboxReviewFieldPhone', 'invoiceInboxReviewLinesRequired',
    'invoiceInboxReviewReferenceTooLong', 'invoiceInboxReviewDateRawHint',
  ];

  it('lists 31 distinct keys', () => {
    assert.equal(new Set(S2_KEYS).size, 31);
  });

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines every S2 key, non-empty`, () => {
      assert.deepEqual(S2_KEYS.filter((k) => !String(json.genericLabels[k] ?? '').trim()), []);
    });
  }

  it('the S2 texts keep the same placeholders in every locale', () => {
    for (const key of S2_KEYS) {
      const base = placeholders(locales.en_US.genericLabels[key]);
      for (const locale of ['es_ES', 'es_AR']) assert.deepEqual(placeholders(locales[locale].genericLabels[key]), base, `${locale}.${key}`);
    }
    assert.deepEqual(placeholders(locales.en_US.genericLabels.invoiceInboxReviewReferenceTooLong), ['max']);
    assert.deepEqual(placeholders(locales.en_US.genericLabels.invoiceInboxReviewDateRawHint), ['date']);
  });

  it('every key the editor can show for a refusal exists (the model maps codes to these)', async () => {
    const { SAVE_ERROR_LABEL_KEYS } = await import('../invoiceInboxReviewModel.js');
    for (const key of Object.values(SAVE_ERROR_LABEL_KEYS)) {
      for (const [locale, json] of Object.entries(locales)) assert.ok(json.genericLabels[key], `${locale}.${key}`);
    }
  });

  it('the sources use the S2 keys (a key nothing reads is dead text)', () => {
    assert.deepEqual(S2_KEYS.filter((k) => !inboxKeys.includes(k)), []);
  });

  it('es_ES S2 texts have no voseo', () => {
    for (const key of S2_KEYS) {
      assert.doesNotMatch(locales.es_ES.genericLabels[key], /\b(Podés|Tenés|Querés|vos)\b/, key);
    }
  });
});


// ETP-6050 S2 addenda: tax by id, validator codes, line-based tax rows, unknown names (6 more keys).
describe('review panel keys added with the tax selector and the line codes (S2 addenda)', () => {
  const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
  const ADDENDA_KEYS = [
    'invoiceInboxReviewNameUnknown', 'invoiceInboxReviewTotalTaxLine', 'invoiceInboxReviewQuantityMissingError',
    'invoiceInboxReviewPriceMissingError', 'invoiceInboxSaveErrorUnknownTax', 'invoiceInboxReviewTaxPlaceholder',
  ];

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines the ${ADDENDA_KEYS.length} addenda keys, non-empty`, () => {
      assert.deepEqual(ADDENDA_KEYS.filter((k) => !String(json.genericLabels[k] ?? '').trim()), []);
    });
  }

  it('the sources read every addenda key (a key nothing reads is dead text)', () => {
    const readViaModel = new Set(['invoiceInboxSaveErrorUnknownTax']);
    assert.deepEqual(ADDENDA_KEYS.filter((k) => !inboxKeys.includes(k) && !readViaModel.has(k)), []);
    assert.ok(inboxKeys.includes('invoiceInboxSaveErrorUnknownTax'), 'mapped from the unknown_tax code');
  });

  it('the line-based tax row keeps the same {rate} and {base} placeholders as the document-based one, in every locale', () => {
    for (const [locale, json] of Object.entries(locales)) {
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReviewTotalTaxLine), ['base', 'rate'], locale);
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReviewTotalTax), ['base', 'rate'], locale);
    }
  });

  it('the other addenda texts carry no placeholder', () => {
    for (const [locale, json] of Object.entries(locales)) {
      for (const key of ADDENDA_KEYS.filter((k) => k !== 'invoiceInboxReviewTotalTaxLine')) {
        assert.deepEqual(placeholders(json.genericLabels[key]), [], `${locale}.${key}`);
      }
    }
  });

  it('es_ES has no voseo and es_AR uses it in the two "missing" errors', () => {
    const voseo = /\b(Podés|Tenés|Querés|Indicá|Elegí|vos)\b/;
    for (const key of ADDENDA_KEYS) assert.doesNotMatch(locales.es_ES.genericLabels[key], voseo, key);
    assert.match(locales.es_AR.genericLabels.invoiceInboxReviewQuantityMissingError, /Indicá/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxReviewPriceMissingError, /Indicá/);
  });

  it('the Spanish texts are translated (not the English ones left in place)', () => {
    for (const locale of ['es_ES', 'es_AR']) {
      for (const key of ADDENDA_KEYS) {
        assert.notEqual(locales[locale].genericLabels[key], locales.en_US.genericLabels[key], `${locale}.${key}`);
      }
    }
  });
});

// ETP-6051: confirm texts (dialog, toast, refusal reasons, banners).
describe('confirm keys', () => {
  const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
  const confirmKeys = Object.keys(locales.en_US.genericLabels).filter((k) => /^invoiceInbox(Confirm|Bulk)/.test(k) || k === 'invoiceInboxConfirming');
  const messages = readFileSync(join(dir, 'invoiceInboxMessages.js'), 'utf8');
  const reviewModel = readFileSync(join(dir, 'invoiceInboxReviewModel.js'), 'utf8');

  it('there are confirm keys and the sources use them', () => {
    assert.ok(confirmKeys.length >= 30, `found ${confirmKeys.length}`);
    assert.deepEqual(inboxKeys.filter((k) => /^invoiceInboxConfirm/.test(k) && !confirmKeys.includes(k)), []);
  });

  for (const locale of ['es_ES', 'es_AR']) {
    it(`${locale} defines exactly the confirm keys of en_US with the same placeholders`, () => {
      const g = locales[locale].genericLabels;
      const own = Object.keys(g).filter((k) => /^invoiceInbox(Confirm|Bulk)/.test(k) || k === 'invoiceInboxConfirming');
      assert.deepEqual(own.sort(), [...confirmKeys].sort());
      for (const key of confirmKeys) {
        assert.ok(String(g[key]).trim(), `${locale}.${key} empty`);
        assert.deepEqual(placeholders(g[key]), placeholders(locales.en_US.genericLabels[key]), `${locale}.${key}`);
      }
    });
  }

  it('every confirm error code has a translated reason and a translated panel message, in the three locales', () => {
    const reasonKeys = [...messages.matchAll(/:\s*'(invoiceInboxConfirmReason[A-Za-z]+)'/g)].map((m) => m[1]);
    const errorKeys = [...reviewModel.matchAll(/:\s*'(invoiceInboxConfirmError[A-Za-z]+)'/g)].map((m) => m[1]);
    assert.ok(reasonKeys.length >= 10 && errorKeys.length >= 6);
    for (const [locale, json] of Object.entries(locales)) {
      for (const key of [...reasonKeys, ...errorKeys, 'invoiceInboxConfirmReasonSeveral', 'invoiceInboxConfirmReasonGeneric', 'invoiceInboxSaveErrorNotConfirmable']) {
        assert.ok(String(json.genericLabels[key] ?? '').trim(), `${locale}.${key}`);
      }
    }
  });

  it('the candidate similarity key exists in the three locales with its placeholder', () => {
    for (const json of Object.values(locales)) assert.match(json.genericLabels.invoiceInboxReviewCandidateSimilarity ?? '', /\{similarity\}/);
  });

  it('price_list_tax_included says what to do (use a price list without taxes included)', () => {
    assert.match(locales.es_ES.genericLabels.invoiceInboxConfirmErrorPriceListTax, /sin impuestos incluidos/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxConfirmErrorPriceListTax, /sin impuestos incluidos/);
    assert.match(locales.en_US.genericLabels.invoiceInboxConfirmErrorPriceListTax, /without tax included/i);
    // The text names both sources of the list: the vendor's and the default one.
    assert.match(locales.es_ES.genericLabels.invoiceInboxConfirmErrorPriceListTax, /la del proveedor, o la predeterminada/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxConfirmErrorPriceListTax, /la del proveedor, o la predeterminada/);
    assert.match(locales.en_US.genericLabels.invoiceInboxConfirmErrorPriceListTax, /vendor's, or the default one/);
  });

  it('the failure-identifier texts exist in the three locales; es_AR uses voseo and es_ES does not where they address the user', () => {
    const keys = Object.keys(locales.en_US.genericLabels).filter((k) => /^invoiceInboxConfirm(Detail|Step)/.test(k));
    assert.equal(keys.length, 25); // + invoiceInboxConfirmDetailPaymentMethodUnusable
    for (const locale of Object.keys(locales)) {
      for (const key of keys) assert.ok(String(locales[locale].genericLabels[key] ?? '').trim(), `${locale}.${key}`);
    }
    assert.match(locales.es_AR.genericLabels.invoiceInboxConfirmDetailCompletionError, /intentá.*contactá/);
    assert.match(locales.es_ES.genericLabels.invoiceInboxConfirmDetailCompletionError, /inténtalo.*contacta/);
    for (const key of keys) assert.doesNotMatch(locales.es_ES.genericLabels[key], /\b(Podés|Tenés|Querés|Corregí|confirmá|intentá|contactá)\b/, key);
  });

  it('es_AR confirm texts use voseo where they address the user and es_ES does not', () => {
    for (const key of confirmKeys) {
      assert.doesNotMatch(locales.es_ES.genericLabels[key], /\b(Podés|Tenés|Querés|Cambiá|Revisá|usá|intentá)\b/, key);
    }
    const es = locales.es_ES.genericLabels.invoiceInboxConfirmErrorPriceListTax;
    const ar = locales.es_AR.genericLabels.invoiceInboxConfirmErrorPriceListTax;
    assert.match(ar, /Usá una lista sin impuestos incluidos e intentá de nuevo/);
    assert.match(es, /Usa una tarifa sin impuestos incluidos e inténtalo de nuevo/);
    assert.doesNotMatch(es, /\b(Usá|intentá)\b/);
    assert.doesNotMatch(ar, /\b(Usa|inténtalo)\b/);
  });

  it('the new-product name label key exists in the three locales and is not the generic product label', () => {
    for (const [locale, json] of Object.entries(locales)) {
      const label = json.genericLabels.invoiceInboxReviewProductName;
      assert.ok(String(label ?? '').trim(), `${locale}.invoiceInboxReviewProductName`);
    }
    assert.equal(locales.es_ES.genericLabels.invoiceInboxReviewProductName, 'Nombre del producto');
    assert.equal(locales.en_US.genericLabels.invoiceInboxReviewProductName, 'Product name');
    assert.ok(inboxKeys.includes('invoiceInboxReviewProductName'));
  });

  it('the duplicate notice says the invoice cannot be confirmed until resolved, in the three locales', () => {
    assert.match(locales.es_ES.genericLabels.invoiceInboxReviewDuplicateBody, /no se puede confirmar hasta resolverlo/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxReviewDuplicateBody, /no se puede confirmar hasta resolverlo/);
    assert.match(locales.en_US.genericLabels.invoiceInboxReviewDuplicateBody, /cannot be confirmed until this is resolved/);
  });

  it('the ISO-labelled total key carries its {currency} placeholder in the three locales', () => {
    for (const [locale, json] of Object.entries(locales)) {
      assert.match(json.genericLabels.invoiceInboxConfirmTotalCurrency, /\{currency\}/, locale);
    }
  });
});

describe('ETP-6361 keys (list view, reprocess, global discount, vendor select)', () => {
  const NEW_KEYS = [
    'invoiceInboxColUploadDate',
    'invoiceInboxFilterVendor', 'invoiceInboxFilterVendorAll', 'invoiceInboxFilterUploadDateAll', 'invoiceInboxFilterOrigin',
    'invoiceInboxFilterOriginAll', 'invoiceInboxFilterResultsOne', 'invoiceInboxFilterResultsMany', 'invoiceInboxFilterClear',
    'invoiceInboxFilterClearAll', 'invoiceInboxFilterEmptyTitle', 'invoiceInboxFilterEmptyHint',
    'invoiceInboxBulkReprocess', 'invoiceInboxReprocessing', 'invoiceInboxReprocessAction', 'invoiceInboxReprocessHeaderTitle',
    'invoiceInboxReprocessNoneReprocessable', 'invoiceInboxReprocessLimit', 'invoiceInboxReprocessTitleOne',
    'invoiceInboxReprocessTitleMany', 'invoiceInboxReprocessBodyOne', 'invoiceInboxReprocessBodyMany', 'invoiceInboxReprocessKeepsEdits',
    'invoiceInboxReprocessQueuedOne', 'invoiceInboxReprocessQueuedMany', 'invoiceInboxReprocessNone', 'invoiceInboxReprocessPartialOne', 'invoiceInboxReprocessPartialMany',
    'invoiceInboxReprocessFailed', 'invoiceInboxReprocessErrorTooMany', 'invoiceInboxReprocessErrorGeneric',
    'invoiceInboxReprocessSkipProcessing', 'invoiceInboxReprocessSkipConfirmed', 'invoiceInboxReprocessSkipDiscarded',
    'invoiceInboxReprocessSkipNotFound', 'invoiceInboxReprocessSkipOrg', 'invoiceInboxReprocessSkipOther',
    'invoiceInboxReviewTotalGlobalDiscount', 'invoiceInboxReviewDiscountRange', 'invoiceInboxReviewDiscountHint',
    'invoiceInboxReviewDiscountAria', 'invoiceInboxReviewDiscountInvalid', 'invoiceInboxReviewMissingDiscount',
    'invoiceInboxPurgeAt', 'invoiceInboxReviewVendorSearchPlaceholder', 'invoiceInboxReviewVendorCreateEntry',
    'invoiceInboxReviewProductTax', 'invoiceInboxReviewProductTaxLine', 'invoiceInboxReviewProductTaxUnset', 'invoiceInboxReviewSearchField',
    'invoiceInboxUploadPanelTitle', 'invoiceInboxUploadCounter', 'invoiceInboxUploadErrorsOne', 'invoiceInboxUploadErrorsMany',
    'invoiceInboxUploadComplete', 'invoiceInboxUploadChipDone', 'invoiceInboxUploadChipError', 'invoiceInboxUploadChipUnconfirmed',
    'invoiceInboxUploadRetry', 'invoiceInboxUploadRetryFile', 'invoiceInboxUploadCancelFile', 'invoiceInboxUploadDismissFile', 'invoiceInboxUploadProgressAria',
    'invoiceInboxRowNew', 'invoiceInboxDropSubtitle', 'invoiceInboxEmailCopy', 'invoiceInboxOpenReviewAria',
  ];
  const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines every new key, non-empty`, () => {
      assert.deepEqual(NEW_KEYS.filter((k) => typeof json.genericLabels[k] !== 'string' || !json.genericLabels[k].trim()), []);
    });
  }

  it('the new keys keep the same placeholders in every locale', () => {
    for (const key of NEW_KEYS) {
      for (const locale of ['es_ES', 'es_AR']) {
        assert.deepEqual(placeholders(locales[locale].genericLabels[key]), placeholders(locales.en_US.genericLabels[key]), `${locale}.${key}`);
      }
    }
  });

  it('the purge line is a translated sentence with the date placeholder', () => {
    assert.match(locales.es_ES.genericLabels.invoiceInboxPurgeAt, /^Se eliminará el \{+\s*date\s*\}+$/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxPurgeAt, /^Se eliminará el \{+\s*date\s*\}+$/);
    assert.match(locales.en_US.genericLabels.invoiceInboxPurgeAt, /\{+\s*date\s*\}+/);
  });

  it('the Spanish locales do not leave a new key in English', () => {
    for (const locale of ['es_ES', 'es_AR']) {
      for (const key of NEW_KEYS) {
        // "1 error" is the same word in English and Spanish.
        if (key === 'invoiceInboxPurgeAt' || key === 'invoiceInboxUploadErrorsOne') continue;
        assert.notEqual(locales[locale].genericLabels[key], locales.en_US.genericLabels[key], `${locale}.${key} is the English text`);
      }
    }
  });

  it('the reprocess outcome messages end with a full stop in every locale', () => {
    for (const [locale, json] of Object.entries(locales)) {
      for (const key of ['invoiceInboxReprocessPartialOne', 'invoiceInboxReprocessPartialMany', 'invoiceInboxReprocessNone', 'invoiceInboxReprocessFailed']) {
        assert.match(json.genericLabels[key], /\.$/, `${locale}.${key}`);
      }
    }
  });

  it('the removed Partial key is gone from the locales and the sources', () => {
    assert.ok(!inboxKeys.includes('invoiceInboxReprocessPartial'));
    for (const json of Object.values(locales)) assert.equal(json.genericLabels.invoiceInboxReprocessPartial, undefined);
  });

  it('the singular partial message says "1" and the plural one counts the skipped', () => {
    for (const json of Object.values(locales)) {
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReprocessPartialOne), ['queued', 'reasons', 'total']);
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReprocessPartialMany), ['queued', 'reasons', 'skipped', 'total']);
    }
  });

  it('list wording as in the design: "Con errores" tab, "Todas las fechas de carga" filter, "Fecha factura" column', () => {
    for (const locale of ['es_ES', 'es_AR']) {
      const l = locales[locale].genericLabels;
      assert.equal(l.invoiceInboxFilterError, 'Con errores', locale);
      assert.equal(l.invoiceInboxFilterUploadDateAll, 'Todas las fechas de carga', locale);
      assert.equal(l.invoiceInboxColDate, 'Fecha factura', locale);
      assert.equal(l.invoiceInboxColUploadDate, 'Fecha de carga', locale);
      assert.equal(l.invoiceInboxFilterVendorAll, 'Todos los proveedores', locale);
      assert.equal(l.invoiceInboxFilterOriginAll, 'Todos los orígenes', locale);
      assert.match(l.invoiceInboxOpenReviewAria, /^Abrir revisión de \{+\s*name\s*\}+$/, locale);
    }
    const en = locales.en_US.genericLabels;
    assert.equal(en.invoiceInboxFilterError, 'With errors');
    assert.equal(en.invoiceInboxFilterUploadDateAll, 'All upload dates');
    assert.equal(en.invoiceInboxColDate, 'Invoice date');
    assert.equal(en.invoiceInboxColUploadDate, 'Upload date');
    assert.match(en.invoiceInboxOpenReviewAria, /^Open review of \{+\s*name\s*\}+$/);
  });

  it('the old "upload date" filter placeholder key is gone (replaced by the "all dates" one)', () => {
    assert.ok(!inboxKeys.includes('invoiceInboxFilterUploadDate'));
    for (const json of Object.values(locales)) assert.equal(json.genericLabels.invoiceInboxFilterUploadDate, undefined);
  });

  it('the discount range message names its min and max', () => {
    for (const json of Object.values(locales)) {
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReviewDiscountRange), ['max', 'min']);
    }
  });
});

describe('ETP-6361 keys (vendor similarity choice, "Ninguno" text, structured address and region)', () => {
  const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
  const VENDOR_KEYS = [
    'invoiceInboxReviewVendorCreateNew', 'invoiceInboxReviewVendorLinkedBySimilarity', 'invoiceInboxReviewVendorLinkedBySimilarityPct',
    'invoiceInboxReviewVendorOthersProbableOne', 'invoiceInboxReviewVendorOthersProbable', 'invoiceInboxReviewVendorLinkedManual',
  ];
  // Generic labels the new-vendor address block reads through `ui()` (the Contacts location editor shares them).
  const ADDRESS_KEYS = [
    'streetNameLabel', 'buildingNumberLabel', 'buildingNumberEmptyPlaceholder', 'buildingNameLabel',
    'regionLabel', 'regionSearchPlaceholder', 'selectCountryFirst',
  ];
  const addressSource = readFileSync(join(dir, 'InvoiceInboxReviewVendorAddress.jsx'), 'utf8');

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines every vendor-match and address key, non-empty`, () => {
      const missing = [...VENDOR_KEYS, ...ADDRESS_KEYS].filter((k) => typeof json.genericLabels[k] !== 'string' || !json.genericLabels[k].trim());
      assert.deepEqual(missing, []);
    });
  }

  it('the keys keep the same placeholders in every locale', () => {
    for (const key of [...VENDOR_KEYS, ...ADDRESS_KEYS]) {
      for (const locale of ['es_ES', 'es_AR']) {
        assert.deepEqual(placeholders(locales[locale].genericLabels[key]), placeholders(locales.en_US.genericLabels[key]), `${locale}.${key}`);
      }
    }
  });

  it('the percentage chip carries {similarity} and the others line carries {count} (the singular none)', () => {
    for (const [locale, json] of Object.entries(locales)) {
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReviewVendorLinkedBySimilarityPct), ['similarity'], locale);
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReviewVendorLinkedBySimilarity), [], locale);
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReviewVendorOthersProbable), ['count'], locale);
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxReviewVendorOthersProbableOne), [], locale);
    }
  });

  it('"Ninguno - crear nuevo proveedor o elegir existente" reads as decided in the three locales', () => {
    assert.equal(locales.en_US.genericLabels.invoiceInboxReviewVendorCreateNew, 'None - create a new vendor or choose an existing one');
    assert.equal(locales.es_ES.genericLabels.invoiceInboxReviewVendorCreateNew, 'Ninguno - crear nuevo proveedor o elegir existente');
    assert.equal(locales.es_AR.genericLabels.invoiceInboxReviewVendorCreateNew, 'Ninguno - crear nuevo proveedor o elegir existente');
    for (const json of Object.values(locales)) assert.doesNotMatch(json.genericLabels.invoiceInboxReviewVendorCreateNew, /·/);
  });

  it('the chip says "Elegido por Copilot" in Spanish and "Chosen by Copilot" in English, with the percentage', () => {
    assert.match(locales.es_ES.genericLabels.invoiceInboxReviewVendorLinkedBySimilarityPct, /^Elegido por Copilot · \{+\s*similarity\s*\}+ %$/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxReviewVendorLinkedBySimilarityPct, /^Elegido por Copilot · \{+\s*similarity\s*\}+ %$/);
    assert.match(locales.en_US.genericLabels.invoiceInboxReviewVendorLinkedBySimilarityPct, /^Chosen by Copilot · \{+\s*similarity\s*\}+%$/);
  });

  it('the vendor chip matches the product chip wording per locale (the same "Elegido por Copilot · N %" style)', () => {
    for (const [locale, json] of Object.entries(locales)) {
      assert.equal(
        json.genericLabels.invoiceInboxReviewVendorLinkedBySimilarityPct.replace('{similarity}', 'N'),
        json.genericLabels.invoiceInboxReviewProductMatchSuggestedSimilarity.replace('{similarity}', 'N'),
        locale,
      );
    }
  });

  it('the Spanish locales do not leave a vendor-match key in English', () => {
    for (const locale of ['es_ES', 'es_AR']) {
      for (const key of VENDOR_KEYS) {
        assert.notEqual(locales[locale].genericLabels[key], locales.en_US.genericLabels[key], `${locale}.${key} is the English text`);
      }
    }
  });

  it('the Spanish address labels are translated; only the "s/n" placeholder is the same everywhere', () => {
    for (const locale of ['es_ES', 'es_AR']) {
      for (const key of ADDRESS_KEYS) {
        if (key === 'buildingNumberEmptyPlaceholder') {
          assert.equal(locales[locale].genericLabels[key], locales.en_US.genericLabels[key], `${locale}.${key}`);
        } else {
          assert.notEqual(locales[locale].genericLabels[key], locales.en_US.genericLabels[key], `${locale}.${key} is the English text`);
        }
      }
    }
  });

  it('es_AR and es_ES name the building fields as the Contacts editor does', () => {
    for (const locale of ['es_ES', 'es_AR']) {
      const g = locales[locale].genericLabels;
      assert.equal(g.streetNameLabel, 'Calle');
      assert.equal(g.buildingNumberLabel, 'Número');
      assert.equal(g.buildingNameLabel, 'Nombre del edificio');
      assert.equal(g.regionLabel, 'Región');
    }
  });

  it('es_ES says "Elegido por ti" and es_AR "Elegido por vos" for a vendor picked by the user', () => {
    assert.equal(locales.es_ES.genericLabels.invoiceInboxReviewVendorLinkedManual, 'Elegido por ti');
    assert.equal(locales.es_AR.genericLabels.invoiceInboxReviewVendorLinkedManual, 'Elegido por vos');
  });

  it('the sources read every invoiceInbox vendor-match key and the address block reads every address label (no dead text)', () => {
    for (const key of VENDOR_KEYS) assert.ok(inboxKeys.includes(key), `${key} is not read by the sources`);
    for (const key of ADDRESS_KEYS.filter((k) => k !== 'regionSearchPlaceholder')) {
      assert.match(addressSource, new RegExp(`['"\`]${key}['"\`]`), `${key} is not read by the address block`);
    }
    assert.match(addressSource, /['"`]regionSearchPlaceholder['"`]/);
  });
});

describe('Invoice Inbox phase-3 locale keys (ETP-6361)', () => {
  const PHASE3_KEYS = [
    'invoiceInboxReviewFieldAddress2', 'invoiceInboxConfirmSingleTitle', 'invoiceInboxConfirmSingleBody',
    'invoiceInboxConfirmSingleSummary', 'invoiceInboxConfirmSingleVendor', 'invoiceInboxConfirmSingleTotal',
    'invoiceInboxReviewConfirmedToast', 'invoiceInboxConfirmBatchTitleMany', 'invoiceInboxConfirmBatchBodyMany',
    'invoiceInboxConfirmBatchTitleNone',
  ];
  const placeholders = (text) => [...String(text).matchAll(/\{+\s*(\w+)\s*\}+/g)].map((m) => m[1]).sort();

  it('every key exists, non-empty, in en_US, es_ES and es_AR with the same placeholders', () => {
    for (const key of PHASE3_KEYS) {
      const reference = placeholders(locales.en_US.genericLabels[key]);
      for (const [locale, json] of Object.entries(locales)) {
        const text = json.genericLabels[key];
        assert.ok(typeof text === 'string' && text.trim() !== '', `${key} missing or empty in ${locale}`);
        assert.deepEqual(placeholders(text), reference, `${key} placeholders differ in ${locale}`);
      }
    }
    assert.deepEqual(placeholders(locales.en_US.genericLabels.invoiceInboxConfirmBatchTitleMany), ['count']);
  });

  it('the address first line reads "Primera línea" / "First line"', () => {
    assert.equal(locales.es_ES.genericLabels.invoiceInboxReviewFieldAddress, 'Primera línea');
    assert.equal(locales.es_AR.genericLabels.invoiceInboxReviewFieldAddress, 'Primera línea');
    assert.equal(locales.en_US.genericLabels.invoiceInboxReviewFieldAddress, 'First line');
  });
});

// ETP-6843: a confirmation that finds the vendor or a product another document created meanwhile.
describe('vendor / product already exists keys (ETP-6843)', () => {
  const NEW_KEYS = [
    'invoiceInboxConfirmReasonVendorExists', 'invoiceInboxConfirmReasonProductExists',
    'invoiceInboxSaveErrorVendorExists', 'invoiceInboxSaveErrorProductExists',
  ];
  // Rioplatense forms that must stay in es_AR only (the full denylist suite is locales/es-ES-no-voseo).
  const VOSEO = /(?<!\p{L})(abrí|revisá|confirmá|tenés|podés|vos)(?!\p{L})/iu;

  it('the sources use the four keys', () => {
    for (const key of NEW_KEYS) assert.ok(inboxKeys.includes(key), `${key} is not used by the sources`);
  });

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines the four keys, non-empty and without placeholders`, () => {
      for (const key of NEW_KEYS) {
        const text = json.genericLabels[key];
        assert.equal(typeof text, 'string', `${locale}.${key}`);
        assert.ok(text.trim(), `${locale}.${key} is empty`);
        assert.doesNotMatch(text, /\{/, `${locale}.${key}`);
      }
    });
  }

  it('es_ES addresses the user with tu, es_AR keeps its voseo', () => {
    for (const key of NEW_KEYS) assert.doesNotMatch(locales.es_ES.genericLabels[key], VOSEO, key);
    assert.match(locales.es_ES.genericLabels.invoiceInboxConfirmReasonVendorExists, /\babre\b/);
    assert.match(locales.es_ES.genericLabels.invoiceInboxSaveErrorVendorExists, /\brevisa\b.*\bconfirma\b/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxConfirmReasonVendorExists, /(?<!\p{L})abrí(?!\p{L})/u);
    assert.match(locales.es_AR.genericLabels.invoiceInboxSaveErrorProductExists, /(?<!\p{L})revisá(?!\p{L}).*(?<!\p{L})confirmá(?!\p{L})/u);
  });

  it('the notices tell the person the document was reloaded and what to do next', () => {
    for (const locale of ['en_US', 'es_ES', 'es_AR']) {
      const g = locales[locale].genericLabels;
      for (const key of ['invoiceInboxSaveErrorVendorExists', 'invoiceInboxSaveErrorProductExists']) {
        assert.match(g[key], /recarg|reload/i, `${locale}.${key}`);
      }
    }
  });
});

// ETP-6843: exchange-rate and supplier-address links, recheck, blocked drop, PDF errors and the "Impuesto" wording.
describe('ETP-6843 keys', () => {
  const placeholders = (s) => [...String(s).matchAll(/\{\{?\s*(\w+)\s*\}?\}/g)].map((m) => m[1]).sort();
  const NEW_KEYS = [
    'invoiceInboxDropBlockedPanelOpen',
    'invoiceInboxConfirmReasonVendorExists', 'invoiceInboxConfirmReasonProductExists',
    'invoiceInboxConfirmErrorVendorAddressIncompleteLinked', 'invoiceInboxConfirmErrorVendorAddressNotBillTo',
    'invoiceInboxConfirmReasonVendorAddressNotBillTo',
    'invoiceInboxBlockerRecheck', 'invoiceInboxBlockerExchangeRateStillMissing',
    'invoiceInboxBlockerVendorAddressOpenContact', 'invoiceInboxBlockerVendorAddressNoDocumentBody',
    'invoiceInboxBlockerVendorAddressNotBillToTitle', 'invoiceInboxBlockerVendorAddressNotBillToBody',
    'invoiceInboxBlockerVendorAddressIncompleteLinkedTitle', 'invoiceInboxBlockerVendorAddressStillMissing',
    'invoiceInboxReviewVendorAddressCreateNote', 'invoiceInboxReviewViewerPdfError',
    'invoiceInboxSaveErrorVendorExists', 'invoiceInboxSaveErrorProductExists', 'invoiceInboxSaveErrorAddressNotEditable',
    'pdfViewerInvalidFile', 'pdfViewerPasswordProtected', 'pdfViewerMissingFile',
    // CP-30b: an address text longer than its column (inline error, blocker banner, refusal, batch reason, backend text).
    'invoiceInboxReviewAddressTooLong', 'invoiceInboxBlockerAddressTooLongTitle', 'invoiceInboxBlockerAddressTooLongBody',
    'invoiceInboxConfirmErrorVendorAddressTooLong', 'invoiceInboxConfirmReasonVendorAddressTooLong', 'invoiceInboxAddressTooLongDetail',
  ];
  const PATH_KEYS = ['invoiceInboxConfirmErrorExchangeRate', 'invoiceInboxBlockerExchangeRateBody', 'invoiceInboxReviewCurrencyNoRateError'];
  const TAX_KEYS = [
    'invoiceInboxReviewColTax', 'invoiceInboxReviewTotalTax', 'invoiceInboxReviewTotalTaxLine',
    'invoiceInboxReviewLineTaxDetail', 'invoiceInboxReviewProductTaxLine', 'invoiceInboxReviewProductTaxUnset',
  ];
  // Rioplatense forms that must never reach the neutral Spanish, and the ones es_AR keeps.
  const VOSEO = /\b(Cargalo|Marcala|Marcá|Agregá|Cerrá|abrí|hacé|volvé|podés|revisá|confirmá|elegí|Asigná|acá|Tenés|Querés)\b/;

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines every new key, non-empty`, () => {
      const missing = [...NEW_KEYS, ...PATH_KEYS, ...TAX_KEYS].filter((k) => typeof json.genericLabels[k] !== 'string' || !json.genericLabels[k].trim());
      assert.deepEqual(missing, []);
    });
  }

  it('the new keys keep the same placeholders in en_US, es_ES and es_AR', () => {
    for (const key of [...NEW_KEYS, ...PATH_KEYS, ...TAX_KEYS]) {
      const base = placeholders(locales.en_US.genericLabels[key]);
      for (const locale of ['es_ES', 'es_AR']) assert.deepEqual(placeholders(locales[locale].genericLabels[key]), base, `${locale}.${key}`);
    }
  });

  it('the three texts that name where to add the rate carry the {path} placeholder, and only those', () => {
    for (const [locale, json] of Object.entries(locales)) {
      for (const key of PATH_KEYS) assert.ok(placeholders(json.genericLabels[key]).includes('path'), `${locale}.${key} has no {path}`);
      for (const key of ['invoiceInboxBlockerExchangeRateStillMissing', 'invoiceInboxBlockerRecheck', 'invoiceInboxBlockerVendorAddressNoDocumentBody']) {
        assert.ok(!placeholders(json.genericLabels[key]).includes('path'), `${locale}.${key} must not have {path}`);
      }
    }
  });

  it('the address-too-long texts keep their own placeholders in every locale', () => {
    for (const [locale, json] of Object.entries(locales)) {
      const g = json.genericLabels;
      assert.deepEqual(placeholders(g.invoiceInboxReviewAddressTooLong), ['length', 'max'], locale);
      assert.deepEqual(placeholders(g.invoiceInboxConfirmErrorVendorAddressTooLong), ['fields'], locale);
      assert.deepEqual(placeholders(g.invoiceInboxAddressTooLongDetail), ['fields'], locale);
      for (const key of ['invoiceInboxBlockerAddressTooLongTitle', 'invoiceInboxBlockerAddressTooLongBody', 'invoiceInboxConfirmReasonVendorAddressTooLong']) {
        assert.deepEqual(placeholders(g[key]), [], `${locale}.${key}`);
      }
    }
  });

  it('the linked-vendor incomplete refusal keeps its {fields} tail in every locale', () => {
    for (const [locale, json] of Object.entries(locales)) {
      assert.deepEqual(placeholders(json.genericLabels.invoiceInboxConfirmErrorVendorAddressIncompleteLinked), ['fields'], locale);
    }
  });

  it('the six "IVA" texts read "Impuesto" in Spanish and "Tax" in English, in every locale', () => {
    for (const key of TAX_KEYS) {
      for (const locale of ['es_ES', 'es_AR']) {
        const text = locales[locale].genericLabels[key];
        assert.match(text, /[Ii]mpuesto/, `${locale}.${key}`);
        assert.doesNotMatch(text, /\bIVA\b/, `${locale}.${key}`);
      }
      const en = locales.en_US.genericLabels[key];
      assert.match(en, /[Tt]ax/, `en_US.${key}`);
      assert.doesNotMatch(en, /\bVAT\b/, `en_US.${key}`);
    }
  });

  it('the totals row and the column keep their exact new wording', () => {
    assert.equal(locales.es_ES.genericLabels.invoiceInboxReviewColTax, 'Impuesto');
    assert.equal(locales.es_ES.genericLabels.invoiceInboxReviewTotalTax, 'Impuesto {rate}% s/ {base}');
    assert.equal(locales.en_US.genericLabels.invoiceInboxReviewColTax, 'Tax');
    assert.equal(locales.es_AR.genericLabels.invoiceInboxReviewColTax, 'Impuesto');
  });

  it('es_ES (neutral Spanish) has no voseo in any new or changed key', () => {
    for (const key of [...NEW_KEYS, ...PATH_KEYS, ...TAX_KEYS]) {
      assert.doesNotMatch(locales.es_ES.genericLabels[key], VOSEO, `es_ES.${key}`);
    }
  });

  it('es_AR keeps the voseo of the new imperatives', () => {
    const g = locales.es_AR.genericLabels;
    assert.match(g.invoiceInboxDropBlockedPanelOpen, /Cerrá/);
    assert.match(g.invoiceInboxBlockerExchangeRateBody, /Cargalo/);
    assert.match(g.invoiceInboxBlockerExchangeRateBody, /hacé clic/);
    assert.match(g.invoiceInboxBlockerVendorAddressNotBillToBody, /Marcá/);
    assert.match(g.invoiceInboxBlockerVendorAddressNoDocumentBody, /Agregá/);
    assert.match(g.invoiceInboxConfirmErrorVendorAddressNotBillTo, /volvé/);
    assert.match(g.invoiceInboxReviewProductTaxUnset, /Asigná el impuesto/);
    assert.match(g.invoiceInboxReviewVendorAddressCreateNote, /podés/);
    // and es_ES does not
    assert.match(locales.es_ES.genericLabels.invoiceInboxDropBlockedPanelOpen, /Cierra/);
    assert.match(locales.es_ES.genericLabels.invoiceInboxBlockerExchangeRateBody, /Añádelo/);
  });

  it('the sources use the new keys (no orphan key, no hardcoded copy of them)', () => {
    for (const key of NEW_KEYS.filter((k) => k.startsWith('invoiceInbox'))) {
      assert.ok(inboxKeys.includes(key) || sources.some((src) => src.includes(key)), `${key} is not used by the window sources`);
    }
  });

  it('the PDF viewer keys are the three the viewer maps from pdf.js error names', () => {
    const viewer = readFileSync(join(here, '..', '..', 'shared', 'PdfViewer.jsx'), 'utf8');
    for (const key of ['pdfViewerInvalidFile', 'pdfViewerPasswordProtected', 'pdfViewerMissingFile']) assert.ok(viewer.includes(key), key);
  });
});

// ETP-6843: the "Clave NIF País Residencia" of a new vendor (the seven labels are built from the code at run time).
describe('tax id key keys (ETP-6843)', () => {
  const CODES = ['1', '2', '3', '4', '5', '6', '7'];
  const KEYS = ['invoiceInboxReviewFieldTaxIdKey', ...CODES.map((c) => `invoiceInboxReviewTaxIdKey${c}`), 'invoiceInboxReviewTaxIdKeyHint', 'invoiceInboxReviewTaxIdKeySpanishHint'];

  it('the sources use the field label and the hints, and build the seven labels from the code', () => {
    for (const key of ['invoiceInboxReviewFieldTaxIdKey', 'invoiceInboxReviewTaxIdKeyHint', 'invoiceInboxReviewTaxIdKeySpanishHint']) {
      assert.ok(inboxKeys.includes(key), `${key} is not used by the sources`);
    }
    assert.ok(sources.some((src) => src.includes('invoiceInboxReviewTaxIdKey${code}')), 'the labels are no longer built from the code');
  });

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines every key, non-empty and without placeholders`, () => {
      for (const key of KEYS) {
        const text = json.genericLabels[key];
        assert.equal(typeof text, 'string', `${locale}.${key}`);
        assert.ok(text.trim(), `${locale}.${key} is empty`);
        assert.doesNotMatch(text, /\{/, `${locale}.${key}`);
      }
    });
  }

  it('the seven labels of a locale are all different, so the select options can be told apart', () => {
    for (const [locale, json] of Object.entries(locales)) {
      const labels = CODES.map((c) => json.genericLabels[`invoiceInboxReviewTaxIdKey${c}`]);
      assert.equal(new Set(labels).size, CODES.length, locale);
    }
  });

  it('the hint speaks of the key being NIF and of the tax id, in every language', () => {
    assert.match(locales.es_ES.genericLabels.invoiceInboxReviewTaxIdKeyHint, /NIF/);
    assert.match(locales.es_AR.genericLabels.invoiceInboxReviewTaxIdKeyHint, /NIF/);
    assert.match(locales.en_US.genericLabels.invoiceInboxReviewTaxIdKeyHint, /NIF/);
  });

  it('the Spanish-id hint says the key is not NIF and the tax id looks Spanish, in every language', () => {
    assert.match(locales.en_US.genericLabels.invoiceInboxReviewTaxIdKeySpanishHint, /not NIF/);
    assert.match(locales.en_US.genericLabels.invoiceInboxReviewTaxIdKeySpanishHint, /Spanish/);
    for (const locale of ['es_ES', 'es_AR']) {
      assert.match(locales[locale].genericLabels.invoiceInboxReviewTaxIdKeySpanishHint, /no es NIF/, locale);
      assert.match(locales[locale].genericLabels.invoiceInboxReviewTaxIdKeySpanishHint, /español/, locale);
    }
  });

  it('es_ES keeps the tuteo and es_AR the voseo (when it addresses the person at all)', () => {
    const VOSEO = /(?<!\p{L})(revisá|verificá|corregí)(?!\p{L})/iu;
    for (const key of ['invoiceInboxReviewTaxIdKeyHint', 'invoiceInboxReviewTaxIdKeySpanishHint']) {
      assert.doesNotMatch(locales.es_ES.genericLabels[key], VOSEO, key);
      assert.match(locales.es_AR.genericLabels[key], /(?<!\p{L})Revisá(?!\p{L})/u, `es_AR ${key}`);
      assert.match(locales.es_ES.genericLabels[key], /(?<!\p{L})Revisa(?!\p{L})/u, `es_ES ${key}`);
    }
  });
});

describe('product history origin keys', () => {
  const HISTORY_KEYS = ['invoiceInboxReviewProductMatchHistory', 'invoiceInboxReviewProductMatchHistorySimilar'];
  const sourceText = readFileSync(join(dir, 'InvoiceInboxReviewLines.jsx'), 'utf8');

  for (const [locale, json] of Object.entries(locales)) {
    it(`${locale} defines both history origin keys, non-empty and distinct`, () => {
      for (const key of HISTORY_KEYS) assert.ok(String(json.genericLabels[key] ?? '').trim(), `${locale}.${key}`);
      assert.notEqual(json.genericLabels[HISTORY_KEYS[0]], json.genericLabels[HISTORY_KEYS[1]]);
    });
  }

  it('the texts read as designed', () => {
    for (const l of ['es_ES', 'es_AR']) {
      assert.equal(locales[l].genericLabels[HISTORY_KEYS[0]], 'Según compras anteriores');
      assert.equal(locales[l].genericLabels[HISTORY_KEYS[1]], 'Similar a compras anteriores');
    }
    assert.equal(locales.en_US.genericLabels[HISTORY_KEYS[0]], 'Based on previous purchases');
    assert.equal(locales.en_US.genericLabels[HISTORY_KEYS[1]], 'Similar to previous purchases');
  });

  it('the review lines source uses both keys', () => {
    for (const key of HISTORY_KEYS) assert.ok(sourceText.includes(key), key);
  });
});

describe('payment method keys (parity)', () => {
  const NEW_KEYS = [
    'invoiceInboxReviewPaymentMethod', 'invoiceInboxReviewPaymentMethodRequired', 'invoiceInboxReviewPaymentMethodRaw',
    'invoiceInboxReviewPaymentMethodSourceHistory', 'invoiceInboxReviewPaymentMethodSourceVendor',
    'invoiceInboxConfirmDetailPaymentMethodUnusable', 'invoiceInboxReviewProductMatchSuggestedSimilarity',
  ];
  const REMOVED = [
    'invoiceInboxReviewPaymentMethodShowMore', 'invoiceInboxReviewPaymentMethodShowLess', 'invoiceInboxReviewPaymentMethodAmbiguous',
  ];
  const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it('every new key exists, non-empty, in the three locales with the same placeholders', () => {
    for (const key of NEW_KEYS) {
      const reference = placeholders(locales.en_US.genericLabels[key]);
      for (const [locale, json] of Object.entries(locales)) {
        assert.ok(String(json.genericLabels[key] ?? '').trim(), `${locale}.${key}`);
        assert.deepEqual(placeholders(json.genericLabels[key]), reference, `${locale}.${key} placeholders`);
      }
    }
    assert.deepEqual(placeholders(locales.en_US.genericLabels.invoiceInboxReviewPaymentMethodRaw), ['text']);
    assert.deepEqual(placeholders(locales.en_US.genericLabels.invoiceInboxReviewProductMatchSuggestedSimilarity), ['similarity']);
  });

  it('the new keys are used by the sources', () => {
    for (const key of NEW_KEYS.filter((k) => k !== 'invoiceInboxReviewProductMatchSuggestedSimilarity')) {
      assert.ok(inboxKeys.includes(key), `${key} is not used by the sources`);
    }
  });

  it('the removed show more / show less / ambiguous keys are in no locale and no source', () => {
    for (const key of REMOVED) {
      assert.ok(!inboxKeys.includes(key), `${key} is used by the sources`);
      for (const [locale, json] of Object.entries(locales)) assert.equal(json.genericLabels[key], undefined, `${locale}.${key}`);
    }
  });

  it('es_ES and es_AR read as designed', () => {
    for (const l of ['es_ES', 'es_AR']) {
      assert.equal(locales[l].genericLabels.invoiceInboxReviewPaymentMethod, 'Método de pago');
      assert.equal(locales[l].genericLabels.invoiceInboxReviewPaymentMethodRaw, 'El documento indica: {text}');
      assert.equal(locales[l].genericLabels.invoiceInboxReviewPaymentMethodSourceHistory, 'según tus últimas facturas');
    }
    assert.equal(locales.en_US.genericLabels.invoiceInboxReviewPaymentMethod, 'Payment method');
  });
});

