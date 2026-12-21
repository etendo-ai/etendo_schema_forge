// @covers artifacts/purchase-order/custom/PurchaseOrderActions.jsx
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// ETP-5295 — the REAL reader, not a stub: the computation blocks extracted below now call
// `readOrderPendingDocs(data)`, so the harness feeds them the same function the component uses.
import { readOrderPendingDocs } from '../../../../tools/app-shell/src/windows/custom/shared/orderPendingDocs.js';
import { translateBackendErrorBody } from '../../../../tools/app-shell/src/lib/backendErrors.js';
import { orderSummaryAmounts } from '../../../../tools/app-shell/src/windows/custom/shared/orderSummary.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '..', 'PurchaseOrderActions.jsx'), 'utf8');

function idxOf(source, marker) {
  const i = source.indexOf(marker);
  assert.ok(i !== -1, `marker not found: ${marker}`);
  return i;
}

function sliceBetween(source, startMarker, endMarker) {
  const start = idxOf(source, startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, `marker not found after "${startMarker}": ${endMarker}`);
  return source.slice(start, end);
}

// ETP-6760 — the two popups, cut out of the source so each contract is asserted on its own modal.
const confirmSrc = sliceBetween(src, 'export function ConfirmModal', '// ── CreateDocsModal');
const createDocsSrc = src.slice(idxOf(src, 'export function CreateDocsModal'));

describe('PurchaseOrderActions', () => {
  it('exports a default function component', () => {
    assert.match(src, /export default function PurchaseOrderActions/);
  });

  it('accepts data, recordId, token, and apiBaseUrl props', () => {
    assert.match(src, /\{\s*data.*recordId.*token.*apiBaseUrl/);
  });

  it('distinguishes draft vs completed orders by documentStatus', () => {
    assert.match(src, /const isDraft\s*=\s*isDraftStatus\(status\)/);
    assert.match(src, /const isCompleted\s*=\s*isCompletedStatus\(status\)/);
  });

  it('listens for purchase-order:open-confirm-modal events', () => {
    assert.match(src, /purchase-order:open-confirm-modal/);
    assert.match(src, /addEventListener\('purchase-order:open-confirm-modal'/);
  });

  it('listens for purchase-order:open-actions-modal events', () => {
    assert.match(src, /purchase-order:open-actions-modal/);
  });

  it('uses createPortal for modal rendering', () => {
    assert.match(src, /createPortal/);
    assert.match(src, /document\.body/);
  });

  // ETP-5255 — "renders ConfirmModal only when draft and showConfirm is true" used to live
  // here as `assert.match(src, /\{isDraft && showConfirm && createPortal\(/)`. It is gone
  // rather than re-pointed at the new expression, for two reasons.
  //
  // It was a source-text assertion, of the kind forbidden since ETP-4958. And it was pinning
  // the defect: `isDraft` in that gate unmounted the modal the instant `onRefresh()` reloaded
  // the just-confirmed record as CO, so a failed goods-receipt/invoice step was reported
  // nowhere — no error, no toast, no retry path — and the expression could not be corrected
  // without turning this test red. Re-writing the regex would have re-pinned whatever shape
  // came next, which is the same mistake in a new form.
  //
  // The two real properties (the modal does not OPEN outside draft; once open it SURVIVES the
  // DR→CO transition, on both render paths) are asserted behaviourally in
  // tools/app-shell/src/windows/custom/purchase-order/__tests__/
  //   GeneratedPurchaseOrderActions.confirmModalLifecycle.vitest.jsx
  // which mounts THIS module (via `@generated/...`) and drives the real open event. Verified
  // non-vacuous: both survival tests fail against the pre-fix source.
  it('renders ConfirmModal through a portal', () => {
    assert.match(src, /<ConfirmModal/);
  });

  it('confirms order via documentAction endpoint with docAction=CO', () => {
    assert.match(src, /action\/documentAction/);
    assert.match(src, /docAction:\s*['"]CO['"]/);
    assert.match(src, /method:\s*'POST'/);
  });

  it('creates goods receipt via createGoodsReceipt action', () => {
    assert.match(src, /action\/createGoodsReceipt/);
  });

  it('creates purchase invoice via createPurchaseInvoice action', () => {
    assert.match(src, /action\/createPurchaseInvoice/);
  });

  it('dispatches purchase-order:document-created after confirmation', () => {
    assert.match(src, /purchase-order:document-created/);
    assert.match(src, /dispatchEvent/);
  });

  // ETP-4779 (reject cycle #2) — QA's live retest on localhost:3100 showed the
  // "Documentos" panel STILL never updated after confirming a Draft order with
  // "Crear albarán de proveedor" + "Crear factura" both checked, even after
  // RelatedDocuments.jsx gained its event listener in the previous fix pass.
  // Root cause, found by reproducing live: handleConfirm dispatched
  // purchase-order:document-created right after Step 1 (documentAction=CO),
  // BEFORE Steps 2/3 (createGoodsReceipt / createPurchaseInvoice) had even
  // run — so the listener's refetch always raced ahead of document creation
  // and came back empty, with no later event to catch up. CreateDocsModal
  // (the separate "Gestionar" modal for already-CO orders, further below in
  // this file) never had this bug — it already dispatched once, after its
  // POST(s) resolved.
  describe('event dispatch ordering — must fire AFTER receipt/invoice creation, not right after Step 1 (ETP-4779)', () => {
    it('does NOT dispatch document-created inside the Step 1 (documentAction) success block', () => {
      const step1Block = src.match(
        /if\s*\(!orderConfirmed\)\s*\{\s*try\s*\{[\s\S]*?setOrderConfirmed\(true\);[\s\S]*?\}\s*catch\s*\(e\)\s*\{[\s\S]*?\}\s*\}/,
      );
      assert.ok(step1Block, 'could not locate the Step 1 try/catch block');
      assert.doesNotMatch(
        step1Block[0],
        /purchase-order:document-created/,
        'the event must not be dispatched from inside Step 1 — that runs before the receipt/invoice POSTs',
      );
    });

    it('dispatches document-created after both currentReceipt/currentInvoice are resolved, right before onConfirmed(result)', () => {
      assert.match(
        src,
        /const finalReceipt\s*=\s*currentReceipt\s*\?\?\s*receiptResult;\s*const finalInvoice\s*=\s*currentInvoice\s*\?\?\s*invoiceResult;[\s\S]*?if\s*\(finalReceipt\s*\|\|\s*finalInvoice\)\s*\{\s*window\.dispatchEvent\(new CustomEvent\('purchase-order:document-created'\)\);\s*\}\s*onConfirmed\(result\);/,
      );
    });

    it('guards the dispatch so it never fires when neither a receipt nor an invoice was created', () => {
      assert.match(src, /if\s*\(finalReceipt\s*\|\|\s*finalInvoice\)\s*\{\s*window\.dispatchEvent/);
    });

    it('the errors.length early-return sits BEFORE the dispatch — a failed step must not fire the event for a half-finished result', () => {
      const errorsIdx = src.indexOf('if (errors.length > 0) {');
      const dispatchIdx = src.lastIndexOf("window.dispatchEvent(new CustomEvent('purchase-order:document-created'))");
      assert.ok(errorsIdx >= 0 && dispatchIdx >= 0);
      assert.ok(errorsIdx < dispatchIdx);
    });

    it('handleClose also dispatches when closing after a partial success (receipt or invoice already created)', () => {
      assert.match(
        src,
        /const handleClose\s*=\s*\(\)\s*=>\s*\{\s*if\s*\(orderConfirmed\s*\|\|\s*receiptResult\s*\|\|\s*invoiceResult\)\s*\{[\s\S]*?if\s*\(receiptResult\s*\|\|\s*invoiceResult\)\s*\{\s*window\.dispatchEvent\(new CustomEvent\('purchase-order:document-created'\)\);\s*\}\s*onConfirmed\(result\);/,
      );
    });
  });

  it('exposes receipt + invoice optional cards inside the confirm modal', () => {
    assert.match(confirmSrc, /poCreateReceiptTitle/);
    assert.match(confirmSrc, /soCreateInvoiceTitle/);
    assert.match(confirmSrc, /testId: 'purchase-order-confirm-receipt-card'/);
    assert.match(confirmSrc, /testId: 'purchase-order-confirm-invoice-card'/);
  });

  it('calculates pending procurement quantity from order lines', () => {
    assert.match(src, /qtyOrdered/);
    assert.match(src, /qtyDelivered/);
    assert.match(src, /qtyPending/);
  });

  it('exposes draft-aware Gestionar button via i18n keys', () => {
    assert.match(src, /needsReceipt/);
    assert.match(src, /needsInvoice/);
    assert.match(src, /poManageReceiptAndInvoice/);
    assert.match(src, /poManageReceipt/);
    assert.match(src, /poManageInvoice/);
  });

  // ETP-6760 — the totals arithmetic (ETP-4006 draft-only discount factor, ETP-5132 gross as-is,
  // ETP-4567 negative totals through formatCurrency) moved out of this file into the shared
  // `orderSummary.js`, which both order windows use; its numbers are proven in
  // tools/app-shell/src/windows/custom/shared/__tests__/orderSummary.test.js. What remains
  // Purchase-specific, and is pinned here, is the wiring: both popups build their summary strip
  // from that one module and tell it to also read `grandTotal` for the gross.
  describe('popup summary strip comes from the shared orderSummary (ETP-4006 / ETP-5132 / ETP-6760)', () => {
    it('builds the strip of both popups with orderSummary and the Purchase options', () => {
      assert.match(src, /import \{ orderSummary, selectedDocIds \} from '@\/windows\/custom\/shared\/orderSummary\.js'/);
      assert.match(confirmSrc, /orderSummary\(ui, d, lineCount, 'purchase-order-confirm-grand-total', PURCHASE_SUMMARY_OPTIONS\)/);
      assert.match(createDocsSrc, /orderSummary\(ui, d, lineCount, undefined, PURCHASE_SUMMARY_OPTIONS\)/);
    });

    it('does not re-implement the totals or the money format next to the shared module', () => {
      assert.doesNotMatch(src, /const discountPct\b/);
      assert.doesNotMatch(src, /const grossBase\b/);
      assert.doesNotMatch(src, /const round2\b/);
      assert.doesNotMatch(src, /formatCurrency\(currency, grandTotal\)/);
      assert.doesNotMatch(src, /'0,00'/);
    });

    it('Purchase reads the gross total from grandTotal when grandTotalAmount is absent', () => {
      const literal = src.match(/const PURCHASE_SUMMARY_OPTIONS = (\{[^}]*\});/);
      assert.ok(literal, 'could not locate PURCHASE_SUMMARY_OPTIONS');
      // eslint-disable-next-line no-new-func -- evaluating the literal option object under test
      const options = new Function(`return ${literal[1]};`)();
      assert.deepEqual(orderSummaryAmounts({ documentStatus: 'CO', grandTotal: 55 }, options),
        { totalLines: 55, grandTotal: 55 });
    });

    it('does not double-discount a Draft purchase order whose grandTotalAmount is already GET-time-compensated (ETP-5132)', () => {
      // The backend already applied the pending 10% to grandTotalAmount (100 -> 90); only the raw
      // net (summedLineAmount) takes the client-side factor. The superseded ETP-4017 formula gave 81.
      const { totalLines, grandTotal } = orderSummaryAmounts(
        { documentStatus: 'DR', etgoTotalDiscount: 10, grandTotalAmount: 90, summedLineAmount: 100 },
        { grossFallbackKey: 'grandTotal' },
      );
      assert.equal(totalLines, 90);
      assert.equal(grandTotal, 90);
    });
  });

  it('navigates to receipt and purchase-invoice detail after creation', () => {
    assert.match(src, /\/goods-receipt\//);
    assert.match(src, /\/purchase-invoice\//);
  });

  // ── Idempotent retry coverage ──────────────────────────────────────────────

  describe('ConfirmModal — idempotent retry', () => {
    it('tracks per-step persisted state in component', () => {
      assert.match(src, /\[orderConfirmed,\s*setOrderConfirmed\]\s*=\s*useState\(false\)/);
      assert.match(src, /\[receiptResult,\s*setReceiptResult\]\s*=\s*useState\(null\)/);
      assert.match(src, /\[invoiceResult,\s*setInvoiceResult\]\s*=\s*useState\(null\)/);
    });

    it('skips order confirmation when orderConfirmed is already true', () => {
      assert.match(src, /if\s*\(!orderConfirmed\)\s*\{[\s\S]*?action\/documentAction[\s\S]*?setOrderConfirmed\(true\)/);
    });

    it('skips createGoodsReceipt when receiptResult is already populated', () => {
      assert.match(src, /if\s*\(createReceipt\s*&&\s*!receiptResult\)/);
    });

    it('skips createPurchaseInvoice when invoiceResult is already populated', () => {
      assert.match(src, /if\s*\(createInvoice\s*&&\s*!invoiceResult\)/);
    });

    it('persists each step result in state right after success', () => {
      assert.match(src, /setReceiptResult\(currentReceipt\)/);
      assert.match(src, /setInvoiceResult\(currentInvoice\)/);
    });

    it('falls back to persisted state when assembling onConfirmed payload', () => {
      assert.match(src, /currentReceipt\s*\?\?\s*receiptResult/);
      assert.match(src, /currentInvoice\s*\?\?\s*invoiceResult/);
    });

    it('locks the receipt card once the receipt was created', () => {
      assert.match(confirmSrc, /locked:\s*Boolean\(receiptResult\)/);
    });

    it('locks the invoice card once the invoice was created', () => {
      assert.match(confirmSrc, /locked:\s*Boolean\(invoiceResult\)/);
    });

    it('shows soAlreadyCreated label on the locked card subtitle', () => {
      assert.match(src, /receiptResult\s*\?\s*ui\('soAlreadyCreated'\)/);
      assert.match(src, /invoiceResult\s*\?\s*ui\('soAlreadyCreated'\)/);
    });

    it('runs receipt and invoice steps independently (each in its own try/catch)', () => {
      // Step 2 has its own try/catch — failure does NOT throw out of handleConfirm
      assert.match(
        src,
        /if\s*\(createReceipt\s*&&\s*!receiptResult\)\s*\{\s*try\s*\{[\s\S]*?action\/createGoodsReceipt[\s\S]*?\}\s*catch\s*\(e\)\s*\{[\s\S]*?errors\.push/,
      );
      // Step 3 has its own try/catch — runs even if step 2 failed
      assert.match(
        src,
        /if\s*\(createInvoice\s*&&\s*!invoiceResult\)\s*\{\s*try\s*\{[\s\S]*?action\/createPurchaseInvoice[\s\S]*?\}\s*catch\s*\(e\)\s*\{[\s\S]*?errors\.push/,
      );
    });

    it('aggregates errors from steps 2 and 3 instead of stopping on the first', () => {
      assert.match(src, /const errors\s*=\s*\[\]/);
      assert.match(src, /if\s*\(errors\.length\s*>\s*0\)\s*\{[\s\S]*?setError\(errors\.join\('\\n'\)\)/);
    });

    it('aborts before steps 2 and 3 only when step 1 (documentAction) fails', () => {
      assert.match(
        src,
        /if\s*\(!orderConfirmed\)\s*\{\s*try\s*\{[\s\S]*?action\/documentAction[\s\S]*?\}\s*catch\s*\(e\)\s*\{[\s\S]*?setError[\s\S]*?return;\s*\}/,
      );
    });

    it('uses poOrderConfirmedReceiptError prefix for receipt failures', () => {
      assert.match(src, /ui\('poOrderConfirmedReceiptError'\)/);
    });

    it('hands one errorNode (message + period-recovery link) to both the choice popup and the fiscal-data step', () => {
      assert.match(confirmSrc, /const errorNode = error \? \(/);
      assert.match(confirmSrc, /<PeriodRecoveryLink recovery=\{errorRecovery\}/);
      assert.equal((confirmSrc.match(/error=\{errorNode\}/g) || []).length, 2);
    });

    it('routes close-after-partial-success through onConfirmed so the page reloads on the result modal', () => {
      assert.match(
        src,
        /const handleClose\s*=\s*\(\)\s*=>\s*\{[\s\S]*?if\s*\(orderConfirmed\s*\|\|\s*receiptResult\s*\|\|\s*invoiceResult\)[\s\S]*?onConfirmed\(result\)[\s\S]*?return;[\s\S]*?\}[\s\S]*?onClose\(\);/,
      );
      // Both the choice popup (Cancelar / X) and the fiscal-data step close through handleClose.
      assert.match(confirmSrc, /onCancel=\{handleClose\}/);
      assert.match(confirmSrc, /<InvoiceSifStepModal[\s\S]*?onClose=\{handleClose\}/);
    });
  });

  // ETP-5276: the createGoodsReceipt failure paths (mirroring OrderCreateInvoice.jsx's
  // ETP-4888 pattern on the sales side) now route the raw backend message through
  // translateBackendError(msg, ui) before it becomes the thrown Error's message. Each test
  // below extracts the REAL throw expression from the live source (balanced-paren slicing,
  // not a hand-copied duplicate) and executes it, so reverting the wiring at either call site
  // fails only that test.
  describe('createGoodsReceipt failure — real backend message survives translateBackendError (ETP-5276)', () => {
    // Extracts the argument list of the first `callPrefix(...)` call found AFTER `marker` in
    // `source` (balanced-paren aware, so nested `(...)` in the expression don't truncate it).
    function extractCallExprAfter(source, marker, callPrefix) {
      const markerIdx = source.indexOf(marker);
      assert.ok(markerIdx !== -1, `marker not found: ${marker}`);
      const callIdx = source.indexOf(callPrefix, markerIdx);
      assert.ok(callIdx !== -1, `call not found after marker "${marker}": ${callPrefix}`);
      const parenStart = callIdx + callPrefix.length;
      let depth = 1;
      let i = parenStart;
      for (; i < source.length; i++) {
        if (source[i] === '(') depth++;
        else if (source[i] === ')') { depth--; if (depth === 0) break; }
      }
      assert.ok(depth === 0, `unbalanced parens extracting "${callPrefix}" after "${marker}"`);
      return source.slice(parenStart, i);
    }

    // Same as above, but finds the call PRECEDING the marker (for call sites where the marker
    // text — an i18n key — sits INSIDE the call's own argument list).
    function extractCallExprAround(source, marker, callPrefix) {
      const markerIdx = source.indexOf(marker);
      assert.ok(markerIdx !== -1, `marker not found: ${marker}`);
      const callIdx = source.lastIndexOf(callPrefix, markerIdx);
      assert.ok(callIdx !== -1, `call not found before marker "${marker}": ${callPrefix}`);
      const parenStart = callIdx + callPrefix.length;
      let depth = 1;
      let i = parenStart;
      for (; i < source.length; i++) {
        if (source[i] === '(') depth++;
        else if (source[i] === ')') { depth--; if (depth === 0) break; }
      }
      assert.ok(depth === 0, `unbalanced parens extracting "${callPrefix}" around "${marker}"`);
      return source.slice(parenStart, i);
    }

    const REAL_MESSAGE = 'No storage locator found for warehouse: Central';
    // ConfirmModal's expression falls back through e?.error?.message || e?.response?.message
    // || e?.message, so a flat {status,message} body resolves via the last branch.
    const flatErrBody = (message = REAL_MESSAGE) => ({ status: 'error', message });
    // CreateDocsModal's expression only checks e?.error?.message || e?.response?.message (no
    // e?.message fallback at this call site), so it needs the nested shape to resolve.
    const nestedErrBody = (message = REAL_MESSAGE) => ({ error: { message } });

    describe('ConfirmModal.handleConfirm — receipt step (createGoodsReceipt)', () => {
      function resolveMessage(e, res) {
        const expr = extractCallExprAround(src, 'poOrderConfirmedReceiptError', 'throw new Error(');
        // translateBackendError is stubbed as identity — this proves the RAW backend message
        // survives end-to-end through the extra function call, not translateBackendError's own
        // mapping table (already covered by backendErrors.test.js).
        const fn = new Function('e', 'res', 'ui', 'translateBackendError', `return ${expr};`);
        return fn(e, res, (k) => k, (msg) => msg);
      }

      it('appends the real backend message after the ui() prefix for a flat 400 body', () => {
        assert.equal(
          resolveMessage(flatErrBody(), { status: 400 }),
          `poOrderConfirmedReceiptError ${REAL_MESSAGE}`,
        );
      });

      it('does not fall back to the generic "Error (400)" suffix', () => {
        assert.doesNotMatch(resolveMessage(flatErrBody(), { status: 400 }), /Error \(400\)$/);
      });
    });

    // Step 1 (documentAction CO): the real rawMsg line and throw expression run with the real
    // translateBackendErrorBody, so the refusal is rendered from its identity while the legacy
    // @OrderWithoutLines@ token and unkeyed prose keep their old outcome.
    describe('ConfirmModal.handleConfirm — Step 1 (documentAction/confirm)', () => {
      const es = JSON.parse(readFileSync(join(__dirname, '../../../../tools/app-shell/src/locales/es_ES.json'), 'utf8')).genericLabels;
      const esUi = (key, params = {}) => Object.entries(params)
        .reduce((text, [p, v]) => text.replace(`{${p}}`, v), es[key] ?? key);

      function resolveMessage(e, processRes) {
        const from = src.indexOf('action/documentAction');
        const rawMsgLine = src.slice(from).match(/const rawMsg = [^;]+;/)[0];
        const expr = extractCallExprAfter(src, 'action/documentAction', 'throw new Error(');
        return new Function('e', 'processRes', 'ui', 'translateBackendErrorBody',
          `${rawMsgLine}\nreturn ${expr};`)(e, processRes, esUi, translateBackendErrorBody);
      }

      const cases = [
        ['translates the missing-exchange-rate refusal from its identity',
          { error: { message: 'prose', messageKeys: ['ETGO_ExchangeRateMissingOnComplete'],
            messageParams: { orgCurrency: 'EUR', documentCurrency: 'USD' } } },
          'No se puede confirmar el documento: falta la Tasa de cambio de EUR a USD.'],
        ['still maps the legacy @OrderWithoutLines@ token', { message: '@OrderWithoutLines@' }, es.soNoLinesError],
        ['keeps unkeyed backend prose', flatErrBody(), REAL_MESSAGE],
        ['falls back to Error (status) for an empty body', null, 'Error (500)'],
      ];
      for (const [label, body, expected] of cases) {
        it(label, () => {
          assert.equal(resolveMessage(body, { status: 500 }), expected);
        });
      }
    });

    describe('CreateDocsModal.handleCreate — receipt step (sibling to ConfirmModal, ETP-5276)', () => {
      const createDocsModalSrc = src.slice(src.indexOf('export function CreateDocsModal'));

      function resolveMessage(e, res) {
        const expr = extractCallExprAfter(createDocsModalSrc, 'action/createGoodsReceipt', 'throw new Error(');
        // This call site has no ui() prefix of its own, but the expression still references
        // `ui` as translateBackendError's second argument, so it must be in scope too.
        return new Function('e', 'res', 'ui', 'translateBackendError', `return ${expr};`)(
          e, res, (k) => k, (msg) => msg);
      }

      it('surfaces the real backend message for a nested {error:{message}} 400 body', () => {
        assert.equal(resolveMessage(nestedErrBody(), { status: 400 }), REAL_MESSAGE);
      });

      it('does not fall back to the generic "Error (400)" message', () => {
        assert.notEqual(resolveMessage(nestedErrBody(), { status: 400 }), 'Error (400)');
      });
    });
  });

  // ETP-6760 — both popups are the generic ActionChoiceModal in multiple mode (the same modal
  // Sales uses), with the shared orderSummary strip and the shared InvoiceSifStepModal. The old
  // hand-rolled PoCheckboxCard / overlay / card / button styles, and the ETP-5381 `implied` flag
  // with its data-implied hook, are gone: the sole-action behaviour is ActionChoiceModal's own
  // single-option mode (proven in ActionChoiceModal's tests and the Purchase vitest).
  describe('ETP-6760 — both popups render the generic ActionChoiceModal (multiple mode)', () => {
    for (const [name, modalSrc, testId] of [
      ['ConfirmModal', confirmSrc, 'purchase-order-confirm-modal'],
      ['CreateDocsModal', createDocsSrc, 'purchase-order-docs-modal'],
    ]) {
      describe(name, () => {
        it('renders exactly one ActionChoiceModal in multiple selection mode', () => {
          assert.equal((modalSrc.match(/<ActionChoiceModal/g) || []).length, 1);
          assert.match(modalSrc, /selectionMode="multiple"/);
        });

        it('exposes the dialog test id and the shared check-icon primary', () => {
          assert.match(modalSrc, new RegExp(`testId="${testId}"`));
          assert.match(modalSrc, /primaryIcon="check"/);
        });

        it('feeds the checked cards from the two booleans through the shared selectedDocIds', () => {
          assert.match(modalSrc, /selectedIds=\{purchaseDocIds\(createReceipt, createInvoice\)\}/);
          assert.match(modalSrc, /setCreateReceipt\(ids\.includes\(OPTION_RECEIPT\)\)/);
          assert.match(modalSrc, /setCreateInvoice\(ids\.includes\(OPTION_INVOICE\)\)/);
        });

        it('swaps to the InvoiceSifStepModal dialog (not an inline panel) while the fiscal-data step is active', () => {
          assert.match(modalSrc, /if \(sif\.active\) \{\s*return \(\s*<InvoiceSifStepModal/);
          assert.match(modalSrc, /onContinue=\{\(\) => sif\.start\(handle(Confirm|Create)\)\}/);
        });
      });
    }

    it('keeps no Purchase-specific card component, local overlay or implied-card plumbing', () => {
      assert.doesNotMatch(src, /PoCheckboxCard/);
      assert.doesNotMatch(src, /InvoiceSifStepPanel|SIF_STEP_DIALOG_WIDTH/);
      assert.doesNotMatch(src, /overlayStyle|cardStyle|closeBtn|btnPrimaryStyle/);
      assert.doesNotMatch(src, /data-implied|implied=\{/);
    });

    it('maps the receipt option to the Purchase receipt id and the invoice to invoice for selectedDocIds', () => {
      assert.match(src, /const OPTION_RECEIPT = 'receipt';/);
      assert.match(src, /const OPTION_INVOICE = 'invoice';/);
      assert.match(src, /selectedDocIds\(receipt, invoice, OPTION_RECEIPT, OPTION_INVOICE\)/);
    });

    /**
     * Evaluate the real `primaryLabel` IIFE of ConfirmModal.
     */
    function confirmPrimaryLabel(createReceipt, createInvoice) {
      const block = `${sliceBetween(confirmSrc, 'const primaryLabel = (() => {', '})();')}})();`;
      // eslint-disable-next-line no-new-func -- deliberately eval'ing the literal source under test
      return new Function('createReceipt', 'createInvoice', 'ui', `${block}\nreturn primaryLabel;`)(
        createReceipt, createInvoice, (k) => k);
    }

    // The condition guarding each create endpoint in handleConfirm, evaluated for a tick state.
    function confirmCreates(endpoint, { createReceipt = false, createInvoice = false, receiptResult = null, invoiceResult = null }) {
      const at = idxOf(confirmSrc, `action/${endpoint}`);
      const ifIdx = confirmSrc.lastIndexOf('if (', at);
      const start = confirmSrc.indexOf('(', ifIdx);
      let depth = 1;
      let i = start + 1;
      for (; i < confirmSrc.length; i++) {
        if (confirmSrc[i] === '(') depth++;
        else if (confirmSrc[i] === ')') { depth--; if (depth === 0) break; }
      }
      assert.equal(depth, 0, 'unbalanced parens in the extracted condition');
      // eslint-disable-next-line no-new-func -- deliberately eval'ing the literal source under test
      return new Function('createReceipt', 'createInvoice', 'receiptResult', 'invoiceResult',
        `return Boolean(${confirmSrc.slice(start + 1, i)});`)(createReceipt, createInvoice, receiptResult, invoiceResult);
    }

    // The CONFIRM popup keeps both cards genuinely optional (no sole-action shortcut): ticking is
    // the only way a document gets created, and the primary says which.
    describe('ConfirmModal — confirm matrix (none / receipt only / invoice only / both)', () => {
      const matrix = [
        ['none', { createReceipt: false, createInvoice: false }, false, false, 'soConfirmOrderActionOnly'],
        ['receipt only', { createReceipt: true, createInvoice: false }, true, false, 'poConfirmOrderActionReceipt'],
        ['invoice only', { createReceipt: false, createInvoice: true }, false, true, 'soConfirmOrderActionInvoice'],
        ['both', { createReceipt: true, createInvoice: true }, true, true, 'poConfirmOrderActionBoth'],
      ];
      for (const [label, ticks, receipt, invoice, primary] of matrix) {
        it(`${label}: creates receipt=${receipt}, invoice=${invoice} and labels the primary ${primary}`, () => {
          assert.equal(confirmCreates('createGoodsReceipt', ticks), receipt);
          assert.equal(confirmCreates('createPurchaseInvoice', ticks), invoice);
          assert.equal(confirmPrimaryLabel(ticks.createReceipt, ticks.createInvoice), primary);
        });
      }

      it('starts with both cards unchecked', () => {
        assert.match(confirmSrc, /const \[createReceipt,\s+setCreateReceipt\]\s+=\s+useState\(false\)/);
        assert.match(confirmSrc, /const \[createInvoice,\s+setCreateInvoice\]\s+=\s+useState\(false\)/);
      });

      it('has no soleAction shortcut and keeps the "(optional)" question', () => {
        assert.doesNotMatch(confirmSrc, /soleAction/);
        assert.match(confirmSrc, /question=\{ui\('soGenerateDocs'\)\}/);
        assert.doesNotMatch(confirmSrc, /soGenerateDocsImplied/);
      });

      it('does not re-create a document whose card is locked (already created)', () => {
        assert.equal(confirmCreates('createGoodsReceipt', { createReceipt: true, receiptResult: { id: 'r1' } }), false);
        assert.equal(confirmCreates('createPurchaseInvoice', { createInvoice: true, invoiceResult: { id: 'i1' } }), false);
      });

      it('shows the formal «podrá» warning in a warning InfoBanner', () => {
        assert.match(confirmSrc, /<InfoBanner\s+tone="warning"/);
        assert.match(confirmSrc, /data-testid="purchase-order-confirm-warning"/);
        assert.match(confirmSrc, /ui\('poConfirmWarning'\)/);
      });
    });

    /**
     * Evaluate CreateDocsModal's real decision chain for a given modal state, plus the three
     * gates that state has to pass to reach the network: the early return in handleCreate and
     * the two per-endpoint branches.
     */
    describe('CreateDocsModal — pending actions decide the cards and what is created', () => {
      function condFrom(source, ifIdx) {
        assert.ok(ifIdx !== -1, 'no `if (` found near the requested marker');
        const start = source.indexOf('(', ifIdx);
        let depth = 1;
        let i = start + 1;
        for (; i < source.length; i++) {
          if (source[i] === '(') depth++;
          else if (source[i] === ')') { depth--; if (depth === 0) break; }
        }
        assert.equal(depth, 0, 'unbalanced parens in the extracted condition');
        return source.slice(start + 1, i);
      }
      const condAfter = (source, marker) => condFrom(source, source.indexOf('if (', idxOf(source, marker)));
      const condBefore = (source, marker) => condFrom(source, source.lastIndexOf('if (', idxOf(source, marker)));
      function grabDecl(source, name) {
        const m = new RegExp(`\\bconst ${name}\\s*=[^;]*;`).exec(source);
        assert.ok(m, `declaration not found: const ${name}`);
        return m[0];
      }

      function docsDecision({
        needsReceipt = false, needsInvoice = false,
        createReceipt = false, createInvoice = false, loading = false,
      } = {}) {
        const decls = ['soleAction', 'receiptWanted', 'invoiceWanted', 'canCreate']
          .map(n => grabDecl(createDocsSrc, n)).join('\n');
        // eslint-disable-next-line no-new-func -- deliberately eval'ing the literal source under test
        const fn = new Function('needsReceipt', 'needsInvoice', 'createReceipt', 'createInvoice', 'loading', `
          ${decls}
          return {
            soleAction:    Boolean(soleAction),
            receiptWanted: Boolean(receiptWanted),
            invoiceWanted: Boolean(invoiceWanted),
            canCreate:     Boolean(canCreate),
            bailsOut:      Boolean(${condAfter(createDocsSrc, 'const handleCreate')}),
            postsReceipt:  Boolean(${condBefore(createDocsSrc, 'action/createGoodsReceipt')}),
            postsInvoice:  Boolean(${condBefore(createDocsSrc, 'action/createPurchaseInvoice')}),
          };`);
        return fn(needsReceipt, needsInvoice, createReceipt, createInvoice, loading);
      }

      const sectionLabel = (soleAction) => {
        // eslint-disable-next-line no-new-func -- deliberately eval'ing the literal source under test
        return new Function('soleAction', 'ui',
          `return ${sliceBetween(createDocsSrc, 'soleAction ? ui(', '}\n')};`)(soleAction, k => k);
      };

      // [label, pending state, ticks, expected]. The sole-pending rows take NO tick: that is the
      // user's position the instant the popup opens (single-option card, no checkbox).
      const matrix = [
        ['both pending, nothing ticked: a real choice, primary disabled, nothing posted',
          { needsReceipt: true, needsInvoice: true }, {},
          { soleAction: false, canCreate: false, bailsOut: true, postsReceipt: false, postsInvoice: false, label: 'soGenerateDocs' }],
        ['both pending, receipt ticked: posts only the receipt',
          { needsReceipt: true, needsInvoice: true }, { createReceipt: true },
          { soleAction: false, canCreate: true, bailsOut: false, postsReceipt: true, postsInvoice: false, label: 'soGenerateDocs' }],
        ['both pending, invoice ticked: posts only the invoice',
          { needsReceipt: true, needsInvoice: true }, { createInvoice: true },
          { soleAction: false, canCreate: true, bailsOut: false, postsReceipt: false, postsInvoice: true, label: 'soGenerateDocs' }],
        ['only the receipt pending: implied, primary active on open, posts the receipt only',
          { needsReceipt: true }, {},
          { soleAction: true, canCreate: true, bailsOut: false, postsReceipt: true, postsInvoice: false, label: 'soGenerateDocsImplied' }],
        ['only the invoice pending: implied, primary active on open, posts the invoice only',
          { needsInvoice: true }, {},
          { soleAction: true, canCreate: true, bailsOut: false, postsReceipt: false, postsInvoice: true, label: 'soGenerateDocsImplied' }],
      ];
      for (const [label, pending, ticks, expected] of matrix) {
        it(label, () => {
          const r = docsDecision({ ...pending, ...ticks });
          assert.equal(r.soleAction, expected.soleAction);
          assert.equal(r.canCreate, expected.canCreate);
          assert.equal(r.bailsOut, expected.bailsOut);
          assert.equal(r.postsReceipt, expected.postsReceipt);
          assert.equal(r.postsInvoice, expected.postsInvoice);
          assert.equal(sectionLabel(r.soleAction), expected.label);
        });
      }

      it('a click while loading never reaches the network, and the primary is gated on canCreate', () => {
        assert.equal(docsDecision({ needsReceipt: true, loading: true }).bailsOut, true);
        assert.match(createDocsSrc, /primaryDisabled=\{!canCreate\}/);
        assert.match(createDocsSrc, /loading=\{loading \|\| sif\.loading\}/);
      });

      it('offers a card only for what is still pending', () => {
        assert.match(createDocsSrc, /needsReceipt && \{[\s\S]*?testId: 'purchase-order-docs-receipt-card'/);
        assert.match(createDocsSrc, /needsInvoice && \{[\s\S]*?testId: 'purchase-order-docs-invoice-card'/);
        assert.match(createDocsSrc, /\]\.filter\(Boolean\)/);
      });

      it('titles the popup from what is pending (poManageDocsLabel) and labels the primary «create»', () => {
        assert.match(createDocsSrc, /title=\{poManageDocsLabel\(ui, needsReceipt, needsInvoice\) \?\? ui\('soManageDocsTitle'\)\}/);
        assert.match(createDocsSrc, /primaryLabel=\{ui\('create'\)\}/);
        assert.match(createDocsSrc, /confirmLabel=\{ui\('create'\)\}/);
      });

      it('sends the fiscal-data fields with the invoice request only', () => {
        assert.match(createDocsSrc, /action\/createPurchaseInvoice`,\s*\{ method: 'POST', body: JSON\.stringify\(withSifFields\(\{\}, sif\)\) \}/);
        assert.match(createDocsSrc, /action\/createGoodsReceipt`,\s*\{ method: 'POST', body: JSON\.stringify\(\{\}\) \}/);
      });

      it('reads the «Líneas» column from derived.lineCount', () => {
        assert.match(createDocsSrc, /\n\s+lineCount,\n\s+\} = derived;/);
        assert.match(src, /lineCount: linesLoaded \? orderLines\.length : null/);
      });
    });
  });

  describe('semantic color roles (ETP-4781 / ETP-6760)', () => {
    it('the confirmation warning is the shared warning InfoBanner, not hand-coloured divs', () => {
      assert.match(confirmSrc, /<InfoBanner\s+tone="warning"/);
      assert.doesNotMatch(src, /status-warning-bg|status-info-bg/);
    });
  });

  // ETP-4312 / ETP-5674: ConfirmResultModal derives its title, banner and "Ver …" label
  // from each doc's type. The caller hands it only `docs`; a title/primary/currency prop
  // would be silently ignored (and was how "Ver factura" ended up on a receipt-only result).
  describe('ConfirmResultModal receives only docs, never presentational props (ETP-4312)', () => {
    it('passes no title, primary or currency prop to the modal', () => {
      const element = src.match(/<ConfirmResultModal[\s\S]*?\/>/);
      assert.ok(element, 'ConfirmResultModal element not found');
      assert.doesNotMatch(element[0], /\b(title|primary|currency)=/);
    });
  });

  // ETP-4468: "Confirmar" must not discard an unsaved header edit — force-save
  // first, and the in-memory data prop must win over the stale server fetch.
  describe('force-save before confirm (ETP-4468)', () => {
    it('accepts an onSave prop on the default-exported component', () => {
      assert.match(src, /export default function PurchaseOrderActions\(\{[^}]*onSave[^}]*\}\)/);
    });

    it('threads onSave down to the internal ConfirmModal usage', () => {
      assert.match(src, /<ConfirmModal[\s\S]*?onSave=\{onSave\}[\s\S]*?\/>/);
    });

    it('ConfirmModal accepts an onSave prop', () => {
      assert.match(src, /export function ConfirmModal\(\{[^}]*onSave[^}]*\}\)/);
    });

    it('in-memory data wins over the stale freshData fetch', () => {
      assert.match(src, /const d\s*=\s*data \|\| freshData \|\| \{\}/);
      assert.doesNotMatch(src, /const d\s*=\s*freshData \|\| data \|\| \{\}/);
    });

    it('calls onSave before the documentAction POST and aborts on failure', () => {
      assert.match(
        src,
        /if\s*\(onSave\)\s*\{\s*const saved\s*=\s*await onSave\(\);\s*if\s*\(!saved\?\.id\)\s*\{[\s\S]*?setError\([\s\S]*?setLoading\(false\);\s*return;\s*\}\s*\}/,
      );
      const saveGuardIdx = src.indexOf('if (onSave) {');
      const step1Idx = src.indexOf('action/documentAction');
      assert.ok(saveGuardIdx >= 0 && step1Idx >= 0 && saveGuardIdx < step1Idx);
    });

    it('shows the dedicated poSaveBeforeConfirmError message on save-guard failure (not the generic poErrorOccurred)', () => {
      assert.match(src, /if\s*\(!saved\?\.id\)\s*\{\s*setError\(ui\('poSaveBeforeConfirmError'\)\);/);
    });
  });

  // ETP-4717 (Pair 2 — P2): the Send button/modal must only be available once
  // the purchase order is Confirmed (CO), not while it is still Draft (DR).
  // Grid and Form-view must agree on the same rule.
  //
  // ETP-5260 moved the Send BUTTON out of this file into the shared
  // topbarSecondary slot (PurchaseOrderSecondaryActions.jsx / DocumentSecondaryActions.jsx)
  // — see that component's own test for the isCompleted-only button-visibility
  // assertion. This file keeps ONLY the SendDocumentModal (opened via the
  // 'purchase-order:open-send-modal' window event dispatched from the button's
  // new home), so what's left to pin here is the modal's own CO-only gate.
  describe('SendDocumentModal render gated by document status (ETP-4717 / ETP-5260)', () => {
    it('does NOT gate the SendDocumentModal render on isDraft', () => {
      assert.doesNotMatch(
        src,
        /\{\(isDraft \|\| isCompleted\) && showSend && createPortal\(\s*<SendDocumentModal/,
      );
    });

    it('gates the SendDocumentModal render on isCompleted only', () => {
      assert.match(src, /\{isCompleted && showSend && createPortal\(\s*<SendDocumentModal/);
    });

    it('opens the modal by listening for the purchase-order:open-send-modal window event, not a local button click', () => {
      assert.match(src, /addEventListener\('purchase-order:open-send-modal'/);
      assert.match(src, /setShowSend\(true\)/);
    });
  });

  // ETP-4567 (QA finding 2): the grand-total amount showed a hardcoded '0,00' whenever the
  // computed total was <= 0 (e.g. a fully-negative order). ETP-6760: the amount is now rendered by
  // the shared orderSummary through formatCurrency unconditionally (a negative total is proven
  // there); this file only guards that no local gated rendering comes back.
  describe('grand-total modal amount renders negative totals correctly (ETP-4567)', () => {
    it('does not gate grandTotal behind a >0 ternary that falls back to a hardcoded 0,00 string', () => {
      assert.doesNotMatch(src, /grandTotal > 0 \?/);
      assert.doesNotMatch(src, /'0,00'/);
    });
  });

  // ETP-4567 (QA finding — bug B): `qtyPending`/`totalPending` are floored via
  // `Math.max(0, ...)`, and `needsReceipt`/`needsInvoice` gate on `> 0`. For a
  // confirmed PO with a NEGATIVE grandTotalAmount and no invoice yet, the real
  // pending amount is negative — the clamp floors it to 0, so `needsInvoice`
  // is always false. This hides the "Gestionar pedido" button AND the "Crear
  // factura" checkbox inside CreateDocsModal, and makes ManageDocsLauncher
  // silently no-op (`nothingToManage = true`) instead of opening the modal —
  // a grid row quick action that does nothing.
  //
  // These tests extract the LITERAL computation source from the file (not a
  // hand-copied re-implementation) and execute it via `new Function(...)`, so
  // they exercise the real arithmetic/branching and will track the fix
  // automatically once the clamp is dropped for `!== 0` comparisons.
  describe('needsInvoice/needsReceipt pending computation (ETP-4567 bug B)', () => {
    function extractComputationBlocks(source) {
      // ETP-4567: post-fix source drops the Math.max(0, ...) clamp entirely —
      // qtyPending/totalPending are now plain (possibly negative) differences.
      const re = /const qtyOrdered[\s\S]*?const totalPending\s*=\s*totalOrder - totalInvoiced;/g;
      return [...source.matchAll(re)].map(m => m[0]);
    }
    function extractNeedsBlocks(source, needsVarName) {
      // ETP-4567: post-fix source compares against 0 with !== instead of the
      // clamp-dependent > 0 (which always failed for a floored-to-zero pending).
      // ETP-5295 — ManageDocsLauncher's needs* lines carry an extra `fetched != null && `
      // guard (hooks hoisted above the loading early-return, so the derivation must be
      // null-safe); the main-component occurrence has no such guard. The optional
      // non-capturing group matches both.
      //
      // ETP-5295 — the block now STARTS one line earlier, at the
      // `const { needsPrimaryDoc, needsInvoiceDoc } = readOrderPendingDocs(data);`
      // destructuring, instead of at `const ${needsVarName}`. That line is part of the
      // computation under test now: without it, `needsPrimaryDoc`/`needsInvoiceDoc` would be
      // free variables inside the `new Function(...)` harness and the eval threw
      // `ReferenceError: needsReceipt is not defined`. Including it keeps the harness feeding on
      // the LITERAL source (the whole point of this suite) rather than on a hand-copied
      // re-implementation of the `??` fallback.
      const re = new RegExp(
        `const \\{ needsPrimaryDoc, needsInvoiceDoc \\} = readOrderPendingDocs\\(data\\);`
        + `[\\s\\S]*?const ${needsVarName}\\s*=\\s*(?:fetched != null && )?\\(?needsPrimaryDoc \\?\\? \\(qtyPending !== 0`
        + `[\\s\\S]*?const needsInvoice\\s*=\\s*(?:fetched != null && )?\\(?needsInvoiceDoc \\?\\? \\(totalPending !== 0 && !invoiceDraft\\)\\)?;`,
        'g',
      );
      return [...source.matchAll(re)].map(m => m[0]);
    }

    const compBlocks = extractComputationBlocks(src);
    const needsBlocks = extractNeedsBlocks(src, 'needsReceipt');

    it('finds exactly 2 occurrences of the computation+needs blocks (main component + ManageDocsLauncher)', () => {
      assert.equal(compBlocks.length, 2);
      assert.equal(needsBlocks.length, 2);
    });

    // ETP-5295 — two free variables remain in the extracted source and each is wired
    // DELIBERATELY, not merely "made to run":
    //
    //   `fetched`              — only present in the ManageDocsLauncher occurrence's
    //                            `fetched != null && ` guard. Passed as always-loaded (`true`):
    //                            this suite's concern is the pending arithmetic, not the loading
    //                            state, which `useOrderWindow`/launcher render tests cover.
    //   `readOrderPendingDocs` — the REAL shared reader is injected (imported at the top of this
    //                            file), NOT a stub. So what the annotation branch does is decided
    //                            by production code, and the default `data` below (which carries
    //                            only `grandTotalAmount`, no `needsPrimaryDoc`/`needsInvoiceDoc`)
    //                            makes it return `undefined` for both flags. `undefined` is what
    //                            makes `??` fall through to the local derivation — which is
    //                            exactly the arithmetic the ETP-4567 cases below were written to
    //                            measure, so they keep measuring it and nothing else. Hard-coding
    //                            a `() => ({})` stub would have measured the same thing today but
    //                            would stop tracking the real absent-annotation contract (e.g. a
    //                            reader that ever returned `false` instead of `undefined` for an
    //                            absent flag would break every caller and not one test here).
    //
    // `annotations` lets the ETP-5295 cases further down flip the other branch on, through the
    // same real reader and the same literal source.
    function evaluate(siteIndex, {
      grandTotalAmount, invoicesComplete = [], receiptsDraft = [], invoiceDraft = null, annotations = {},
    }) {
      const body = `${compBlocks[siteIndex]}\n${needsBlocks[siteIndex]}\nreturn { qtyPending, totalPending, needsReceipt, needsInvoice };`;
      // eslint-disable-next-line no-new-func -- deliberately eval'ing the literal source under test
      const fn = new Function(
        'data', 'orderLines', 'invoicesComplete', 'receiptsDraft', 'invoiceDraft', 'fetched', 'readOrderPendingDocs',
        body,
      );
      return fn(
        { grandTotalAmount, ...annotations },
        [], invoicesComplete, receiptsDraft, invoiceDraft, true, readOrderPendingDocs,
      );
    }

    const sites = [
      ['main component (Gestionar button + CreateDocsModal gate)', 0],
      ['ManageDocsLauncher', 1],
    ];

    for (const [siteName, siteIndex] of sites) {
      describe(siteName, () => {
        it('RED: needsInvoice is true for a negative grandTotal with no invoice yet (currently false — the clamp floors negative pending to 0)', () => {
          const { needsInvoice } = evaluate(siteIndex, { grandTotalAmount: -450.75 });
          assert.equal(needsInvoice, true);
        });

        it('regression guard: fully invoiced positive PO — needsInvoice stays false', () => {
          const { needsInvoice } = evaluate(siteIndex, {
            grandTotalAmount: 100,
            invoicesComplete: [{ grandTotalAmount: 100, documentStatus: 'CO' }],
          });
          assert.equal(needsInvoice, false);
        });

        it('regression guard: partially invoiced positive PO — needsInvoice stays true', () => {
          const { needsInvoice } = evaluate(siteIndex, {
            grandTotalAmount: 100,
            invoicesComplete: [{ grandTotalAmount: 60, documentStatus: 'CO' }],
          });
          assert.equal(needsInvoice, true);
        });

        // NOTE (flagged, not decided here — see report): this asserts the fix's
        // INTENDED post-fix behavior per the investigation, not a pre-existing
        // bug. Under the old clamp this state (pending < 0 for a POSITIVE PO)
        // was always hidden; the `!== 0` fix makes it reachable again because
        // pending is nonzero (just negative). Whether an over-invoiced positive
        // PO should re-show "Crear factura" is a product judgment call above
        // this test's scope — it is written here only to document/pin the
        // fix's actual resulting behavior once applied.
        it('documents post-fix behavior: over-invoiced positive PO (pending=-40) → needsInvoice=true, a state unreachable under the old clamp', () => {
          const { needsInvoice } = evaluate(siteIndex, {
            grandTotalAmount: 100,
            invoicesComplete: [{ grandTotalAmount: 140, documentStatus: 'CO' }],
          });
          assert.equal(needsInvoice, true);
        });
      });
    }

    it('ManageDocsLauncher does not treat a negative-total PO as "nothing to manage" (would otherwise silently no-op the quick action)', () => {
      const { needsReceipt, needsInvoice } = evaluate(1, { grandTotalAmount: -450.75 });
      const nothingToManage = !needsReceipt && !needsInvoice;
      assert.equal(nothingToManage, false);
    });
    // ETP-5295 — the branch the ETP-4567 cases above deliberately never reach: a record that
    // DOES carry the backend annotations. The whole point of the fix is that the server's answer
    // wins over this component's own arithmetic, so that the list kebab (which has nothing but
    // the annotation) and this component (which has the real receipts/invoices/lines) can never
    // disagree again. Each case below sets up local arithmetic that would produce the OPPOSITE
    // answer, so a regression that dropped the annotation — or subordinated it to the local
    // derivation — turns the test red instead of silently reinstating two sources of truth.
    describe('backend annotation wins over the local derivation (ETP-5295)', () => {
      for (const [siteName, siteIndex] of sites) {
        describe(siteName, () => {
          it('needsInvoiceDoc:false suppresses an invoice entry the local arithmetic would have set true', () => {
            // Local derivation says TRUE (100 ordered, nothing invoiced, no draft).
            const local = evaluate(siteIndex, { grandTotalAmount: 100 });
            assert.equal(local.needsInvoice, true, 'precondition: local arithmetic must say true here');

            const { needsInvoice } = evaluate(siteIndex, {
              grandTotalAmount: 100,
              annotations: { needsInvoiceDoc: false },
            });
            assert.equal(needsInvoice, false);
          });

          it('needsPrimaryDoc:false suppresses a receipt entry the local arithmetic would have set true', () => {
            const { needsReceipt } = evaluate(siteIndex, {
              grandTotalAmount: 100,
              annotations: { needsPrimaryDoc: false },
            });
            assert.equal(needsReceipt, false);
          });

          it('needsInvoiceDoc:true forces the invoice entry on even though the document is fully invoiced locally', () => {
            const local = evaluate(siteIndex, {
              grandTotalAmount: 100,
              invoicesComplete: [{ grandTotalAmount: 100, documentStatus: 'CO' }],
            });
            assert.equal(local.needsInvoice, false, 'precondition: local arithmetic must say false here');

            const { needsInvoice } = evaluate(siteIndex, {
              grandTotalAmount: 100,
              invoicesComplete: [{ grandTotalAmount: 100, documentStatus: 'CO' }],
              annotations: { needsInvoiceDoc: true },
            });
            assert.equal(needsInvoice, true);
          });

          it('needsPrimaryDoc:true forces the receipt entry on even though a draft receipt already covers it', () => {
            const { needsReceipt } = evaluate(siteIndex, {
              grandTotalAmount: 100,
              receiptsDraft: [{ documentStatus: 'DR' }],
              annotations: { needsPrimaryDoc: true },
            });
            assert.equal(needsReceipt, true);
          });

          it("accepts the AD string form ('N' is false, not truthy)", () => {
            const { needsReceipt, needsInvoice } = evaluate(siteIndex, {
              grandTotalAmount: 100,
              annotations: { needsPrimaryDoc: 'N', needsInvoiceDoc: 'N' },
            });
            assert.equal(needsReceipt, false);
            assert.equal(needsInvoice, false);
          });
        });
      }

      // `readAnnotatedFlag` returns `undefined` — never `false` — for an ABSENT annotation, and
      // the fallback operator is `??`, never `||`. That pairing is the load-bearing detail: with
      // `||`, a genuine `needsInvoiceDoc: false` from the server would be discarded and the local
      // arithmetic would silently take over, reinstating precisely the two-sources-of-truth
      // disagreement this ticket removed. A source-text assertion is used here on purpose — the
      // difference between `??` and `||` is invisible to a behavioural test whenever the local
      // derivation happens to agree with the annotation.
      it('uses ?? (not ||) so an explicit false annotation is not discarded', () => {
        for (const block of needsBlocks) {
          assert.match(block, /needsPrimaryDoc \?\? \(/);
          assert.match(block, /needsInvoiceDoc \?\? \(/);
          assert.doesNotMatch(block, /needsPrimaryDoc \|\|/);
          assert.doesNotMatch(block, /needsInvoiceDoc \|\|/);
        }
      });
    });
  });

  // ETP-4567 (QA finding — bug B, item 4): same clamp-adjacent pattern in the
  // subtitle copy shown inside each checkbox card. `qtyOrdered > 0` /
  // `totalOrder > 0` gate the quantified "X pending" subtitle — for a negative
  // qty/total the subtitle silently falls back to the generic
  // poCreateReceiptCheckDesc/poCreateInvoiceCheckDesc copy instead of telling
  // the user what's actually pending.
  describe('subtitle text falls back to generic copy for negative qty/total (ETP-4567 bug B, item 4)', () => {
    function extractSubtitleBlock(varName, fallbackKey) {
      const re = new RegExp(`const ${varName} = [\\s\\S]*?ui\\('${fallbackKey}'\\);`);
      const m = src.match(re);
      assert.ok(m, `expected to find a ${varName} block ending in ui('${fallbackKey}')`);
      return m[0];
    }

    const mockUi = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key);
    // Lightweight stand-in matching the real fmtNum's number->string contract —
    // not itself under test, only needed to satisfy the extracted expression.
    const fmtNum = (v, decimals = 2) =>
      v != null && v !== '' && !isNaN(Number(v))
        ? Number(v).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
        : '0';

    it('RED: receiptSubtitle shows the quantified pending message, not the generic fallback, for negative qtyOrdered', () => {
      const block = extractSubtitleBlock('receiptSubtitle', 'poCreateReceiptCheckDesc');
      // eslint-disable-next-line no-new-func -- deliberately eval'ing the literal source under test
      const fn = new Function('qtyOrdered', 'qtyDelivered', 'qtyPending', 'ui', 'fmtNum', `${block}\nreturn receiptSubtitle;`);
      const result = fn(-5, 0, 5, mockUi, fmtNum);
      assert.notEqual(result, 'poCreateReceiptCheckDesc');
      assert.match(result, /poQtyPendingReceipt/);
    });

    it('RED: invoiceSubtitle shows the quantified pending message, not the generic fallback, for negative totalOrder', async () => {
      const { formatCurrency } = await import('../../../../tools/app-shell/src/lib/formatCurrency.js');
      const block = extractSubtitleBlock('invoiceSubtitle', 'poCreateInvoiceCheckDesc');
      // eslint-disable-next-line no-new-func -- deliberately eval'ing the literal source under test
      const fn = new Function(
        'totalOrder', 'totalInvoiced', 'totalPending', 'currency', 'ui', 'fmtNum', 'formatCurrency',
        `${block}\nreturn invoiceSubtitle;`,
      );
      const result = fn(-100, 0, -100, 'EUR', mockUi, fmtNum, formatCurrency);
      assert.notEqual(result, 'poCreateInvoiceCheckDesc');
      assert.match(result, /poAmountPendingInvoice/);
    });
  });
});
