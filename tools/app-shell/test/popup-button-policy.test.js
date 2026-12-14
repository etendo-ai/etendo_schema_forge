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
 * Way out, deliberately visible in a diff: a `popup-button-ok: <reason>` comment in the file, or on the
 * line directly above one specific raw button that is body content (a toggle), not a footer/close button.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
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
];

describe('popup buttons policy (ETP-6575)', () => {
  for (const rel of MIGRATED) {
    it(`${rel} uses PopupButton and no raw <button>/<Button>`, () => {
      const src = readFileSync(join(SRC, rel), 'utf8');
      if (src.includes('popup-button-ok:')) return;
      assert.match(src, /PopupButton/, `${rel} must import PopupButton`);
      const lines = src.split('\n');
      const raw = lines.filter((l, i) => /<(button|Button)[\s>]/.test(l) && !(lines[i - 1] ?? '').includes('popup-button-ok:'));
      assert.deepEqual(raw, [], `${rel} has raw buttons; use <PopupButton> or add "popup-button-ok: <reason>"`);
    });
  }
});
