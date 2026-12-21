import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @covers tools/app-shell/src/components/contract-ui/PopupButton.jsx
 *
 * ETP-6575 guardrail — pop-up buttons are rounded and come from one place.
 * Design rule: app buttons are square, POP-UP buttons are rounded (pill). The footer buttons and
 * close icon of a migrated pop-up go through `<PopupButton>` (shape, size, focus ring, disabled
 * look); a raw `<button>` / ui `<Button>` there would drift from the other pop-ups again.
 * Dialogs not migrated yet are NOT listed here; add one when it adopts PopupButton.
 * Way out, deliberately visible in a diff: a `popup-button-ok: <reason>` comment on the line directly
 * above ONE specific raw button that is body content (a toggle), not a footer/close button. There is no
 * file-level opt-out: every listed file must import PopupButton and every other raw button fails.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
// Per-window custom components of pipeline windows live in artifacts/<window>/custom/ at the repo
// root; an entry starting with `artifacts/` is resolved there, every other one under tools/app-shell/src.
const REPO_ROOT = join(SRC, '..', '..', '..');
const resolveMigrated = (rel) => (rel.startsWith('artifacts/') ? join(REPO_ROOT, rel) : join(SRC, rel));
const MIGRATED = [
  'components/contract-ui/ActionChoiceModal.jsx',
  'components/contract-ui/ConfirmInOutModal.jsx',
  'components/contract-ui/ConfirmDocumentModal.jsx',
  'components/contract-ui/CreateInvoiceConfirmModal.jsx',
  'windows/custom/shared/SifSendingModal.jsx',
  'windows/custom/shared/InvoiceSifStep.jsx',
  'components/contract-ui/DeleteConfirmDialog.jsx',
  'components/contract-ui/ImportLinesModal.jsx',
  'windows/custom/fiscal-config/ChangeSifDialog.jsx',
  'windows/custom/conversion-rates/ManualRateDialog.jsx',
  'windows/custom/financial-account/NewTransactionModal.jsx',
  'windows/custom/financial-account/AccountFormStep.jsx',
  'components/attachments/ConfirmDeleteDialog.jsx',
  'components/LocaleChangeConfirmDialog.jsx',
  'components/SaveConflictDialog.jsx',
  'components/UnsavedChangesNavigationDialog.jsx',
  'components/contract-ui/AutoMatchCloseConfirmDialog.jsx',
  'components/contract-ui/ProcessParamDialog.jsx',
  'components/account/PlanChangeDialog.jsx',
  'windows/custom/shared/ConfirmPaymentModal.jsx',
  'windows/custom/shared/TaxSifModal.jsx',
  'windows/custom/shared/NewPaymentEntryModal.jsx',
  'artifacts/sales-quotation/custom/SendToEvaluationModal.jsx',
  'components/contract-ui/DocumentPickerModal.jsx',
  'artifacts/sales-quotation/custom/RejectQuotationModal.jsx',
  'windows/custom/shared/LifecycleConfirmModal.jsx',
  'windows/custom/purchase-invoice/AddPaymentModal.jsx',
  'windows/custom/calendar/PeriodsBulkDialogs.jsx',
  'windows/custom/financial-account/ArchiveAccountDialog.jsx',
  'windows/custom/financial-account/BankConnectionFlowUI.jsx',
  'windows/custom/financial-account/CashClose/CashCloseConfirmDialog.jsx',
  'windows/custom/financial-account/DeleteAccountDialog.jsx',
  'windows/custom/financial-account/ReconciledTxnsModal.jsx',
  'windows/custom/financial-account/StatementConfirmDialog.jsx',
  'windows/custom/financial-account/FundsTransferModal.jsx',
  'windows/custom/financial-account/ImportStatementModal.jsx',
  'windows/custom/financial-account/ManualStatementModal.jsx',
  'windows/custom/fiscal-calendar/CloseYearConfirmModal.jsx',
  'artifacts/payment-in/custom/NewPaymentModal.jsx',
  'artifacts/sales-quotation/custom/CreateRejectReasonModal.jsx',
  'artifacts/sales-order/custom/OrderConfirmModal.jsx',
  'artifacts/amortization/custom/AmortizationConfirmModal.jsx',
  'artifacts/physical-inventory/custom/GenerateLinesModal.jsx',
  'artifacts/physical-inventory/custom/InventoryCreateListModal.jsx',
  'artifacts/chart-of-accounts/custom/NewAccountModal.jsx',
  'components/contract-ui/CloneOrderModal.jsx',
  'components/ChangePasswordDialog.jsx',
  'windows/custom/fiscal-config/CertModal.jsx',
  'pages/custom-fields/CustomFieldDialog.jsx',
  'components/contract-ui/ConfirmResultModal.jsx',
  'components/contract-ui/BulkDocumentAction.jsx',
  'components/contract-ui/CreateReturnWizard.jsx',
  'components/contract-ui/InlineCreateModal.jsx',
  'components/contract-ui/RecordCreateModal.jsx',
  'components/contract-ui/SendDocumentModal.jsx',
  'components/contract-ui/ListModalWindow.jsx',
  'components/contract-ui/ListModalCompactDialog.jsx',
  'hooks/useRowDelete.jsx',
  'components/copilot/ocr/OcrReviewModal.jsx',
  'components/copilot/ocr/OcrLinesReviewModal.jsx',
  'windows/custom/shared/LocationEditorModal.jsx',
];

/** Lines (1-based) of raw `<button` / `<Button` openers not exempted by `popup-button-ok:` on the line above. */
export function findRawButtons(src) {
  const lines = src.split('\n');
  const found = [];
  lines.forEach((l, i) => {
    if (/<(button|Button)\b/.test(l) && !(lines[i - 1] ?? '').includes('popup-button-ok:')) found.push(i + 1);
  });
  return found;
}

/**
 * Number of `<DialogContent` openers NOT matched by a `hideClose` JSX attribute (0 = every shared
 * dialog drops its own X). Comments are stripped first and `hideClose={false}` does not count.
 * Limit: it compares counts per file, not per element, so one dialog with two `hideClose` cannot
 * cover another that has none; review still has to look at multi-dialog files.
 */
export function dialogContentsWithoutHideClose(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const openers = (code.match(/<DialogContent\b/g) ?? []).length;
  const hidden = (code.match(/\bhideClose(?!\w)(?!=\{\s*false\s*\})/g) ?? []).length;
  return Math.max(0, openers - hidden);
}

describe('popup buttons policy (ETP-6575)', () => {
  for (const rel of MIGRATED) {
    it(`${rel} uses PopupButton and no raw <button>/<Button>`, () => {
      const src = readFileSync(resolveMigrated(rel), 'utf8');
      assert.match(src, /PopupButton/, `${rel} must import PopupButton`);
      assert.deepEqual(findRawButtons(src), [], `${rel} has raw buttons; use <PopupButton> or put "popup-button-ok: <reason>" on the line above`);
    });
  }

  for (const rel of MIGRATED) {
    it(`${rel} drops the shared dialog X with hideClose, never a CSS child selector`, () => {
      const src = readFileSync(resolveMigrated(rel), 'utf8');
      assert.equal(src.includes('[&>button]:hidden'), false, `${rel} hides the dialog X with a CSS selector; use <DialogContent hideClose> + <PopupCloseButton>`);
      assert.equal(dialogContentsWithoutHideClose(src), 0, `${rel} has a <DialogContent> without hideClose; pass hideClose and render <PopupCloseButton>`);
    });
  }

  it('flags a DialogContent that keeps the built-in X', () => {
    assert.equal(dialogContentsWithoutHideClose('<DialogContent className="x">'), 1);
    assert.equal(dialogContentsWithoutHideClose('<DialogContent hideClose className="x">'), 0);
    assert.equal(dialogContentsWithoutHideClose('<DialogContent hideClose>\n<DialogContent>'), 1);
    assert.equal(dialogContentsWithoutHideClose('<DialogContent hideClose>\n<DialogContent hideClose>'), 0);
    assert.equal(dialogContentsWithoutHideClose('no dialog'), 0);
    assert.equal(dialogContentsWithoutHideClose('// hideClose\n<DialogContent>'), 1);
    assert.equal(dialogContentsWithoutHideClose('<DialogContent hideClose={false}>'), 1);
    assert.equal(dialogContentsWithoutHideClose('<DialogContent hideClose={running}>'), 0);
  });

  it('reports a raw multi-line <button> and honours the comment only on the line above', () => {
    const multiLine = 'x\n<button\n  type="button"\n  onClick={f}\n>\n';
    assert.deepEqual(findRawButtons(multiLine), [2]);
    assert.deepEqual(findRawButtons('<Button\n  variant="outline"\n/>'), [1]);
    assert.deepEqual(findRawButtons('// popup-button-ok: body toggle\n<button\n  type="button"\n>'), []);
    assert.deepEqual(findRawButtons('// popup-button-ok: body toggle\n\n<button\n>'), [3]);
    assert.deepEqual(findRawButtons('<PopupButton\n  variant="close"\n/>'), []);
  });
});
