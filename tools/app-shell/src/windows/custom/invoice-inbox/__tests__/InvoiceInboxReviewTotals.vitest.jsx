// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewTotals.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewInputs.jsx
// New file justification: the discount row's refusal handling (W4) is driven by the editor's `save` state and
// `dismissSaveError`, which the stateful fake of the Editing suite cannot script call by call.
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key) }));

import InvoiceInboxReviewTotals from '../InvoiceInboxReviewTotals.jsx';
import { CommitInput } from '../InvoiceInboxReviewInputs.jsx';
import { ReviewEditorContext } from '../useInvoiceInboxReviewEditor.js';

const REFUSED = { status: 'error', code: 'invalid_discount', params: { min: 0, max: 100 } };
const IDLE = { status: 'idle' };
const lines = [{ quantity: 2, unitPrice: 50, taxRate: 21 }];
const tid = (id) => screen.getByTestId(id);
const maybe = (id) => screen.queryByTestId(id);

function makeEditor(save = IDLE) {
  return { save, commit: vi.fn(), dismissSaveError: vi.fn(), registerFlush: vi.fn(() => () => {}) };
}
const withEditor = (editor, ui) => <ReviewEditorContext.Provider value={editor}>{ui}</ReviewEditorContext.Provider>;
const totals = (props = {}) => <InvoiceInboxReviewTotals lines={lines} currency="EUR" scale={2} {...props} />;

/** Types `text`, commits with Enter (the attempt), then the editor answers with the refusal. */
function refuse(editor, text = '150') {
  const view = render(withEditor(editor, totals()));
  const input = tid('invoice-inbox-review-discount-input');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(editor.commit).toHaveBeenCalledTimes(1);
  const refused = { ...editor, save: REFUSED };
  view.rerender(withEditor(refused, totals()));
  return { view, input, refused };
}

describe('GlobalDiscountRow — the 422 belongs to the refused attempt (ETP-6361)', () => {
  it('shows the range message under the field after the refusal, while the input holds the refused text', () => {
    refuse(makeEditor());
    expect(tid('invoice-inbox-review-discount-error')).toHaveTextContent('invoiceInboxReviewDiscountRange:{"min":0,"max":100}');
    expect(tid('invoice-inbox-review-discount-input')).toHaveAttribute('aria-invalid', 'true');
  });

  it('uses the 0..100 default range when the refusal carries no params', () => {
    const editor = makeEditor();
    const { view, refused } = refuse(editor);
    view.rerender(withEditor({ ...refused, save: { status: 'error', code: 'invalid_discount' } }, totals()));
    expect(tid('invoice-inbox-review-discount-error')).toHaveTextContent('{"min":0,"max":100}');
  });

  it('a refusal with another code shows nothing under the field', () => {
    const editor = makeEditor();
    const view = render(withEditor(editor, totals()));
    const input = tid('invoice-inbox-review-discount-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    view.rerender(withEditor({ ...editor, save: { status: 'error', code: 'invalid_value' } }, totals()));
    expect(maybe('invoice-inbox-review-discount-error')).toBeNull();
  });

  it('changing the text to a different one hides the message and dismisses the editor error with its code', () => {
    const { input, refused } = refuse(makeEditor());
    expect(refused.dismissSaveError).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '15' } });
    expect(maybe('invoice-inbox-review-discount-error')).toBeNull();
    expect(refused.dismissSaveError).toHaveBeenCalledWith('invalid_discount');
  });

  it('a blur alone KEEPS the message (the input is back at the saved value) and dismisses nothing', () => {
    const { input, refused } = refuse(makeEditor());
    fireEvent.blur(input);
    expect(tid('invoice-inbox-review-discount-error')).toBeInTheDocument();
    expect(refused.dismissSaveError).not.toHaveBeenCalled();
    expect(input).toHaveValue('');
  });

  it('focusing the field again clears the message and dismisses the editor error', () => {
    const { input, refused } = refuse(makeEditor());
    fireEvent.blur(input);
    fireEvent.focus(input);
    expect(maybe('invoice-inbox-review-discount-error')).toBeNull();
    expect(refused.dismissSaveError).toHaveBeenCalledWith('invalid_discount');
  });

  it('the refused text is sent ONCE: neither a blur nor Enter on it commits again', () => {
    const { input, refused } = refuse(makeEditor());
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(refused.commit).toHaveBeenCalledTimes(1);
  });

  it('another document never inherits the message (the row is keyed by documentId)', () => {
    const editor = makeEditor();
    const view = render(withEditor(editor, totals({ documentId: 'D1' })));
    const input = tid('invoice-inbox-review-discount-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '150' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    view.rerender(withEditor({ ...editor, save: REFUSED }, totals({ documentId: 'D1' })));
    expect(tid('invoice-inbox-review-discount-error')).toBeInTheDocument();
    view.rerender(withEditor({ ...editor, save: REFUSED }, totals({ documentId: 'D2' })));
    expect(maybe('invoice-inbox-review-discount-error')).toBeNull();
  });

  it('a second refused attempt shows the message again', () => {
    const { view, input, refused } = refuse(makeEditor(), '150');
    fireEvent.change(input, { target: { value: '200' } });
    expect(maybe('invoice-inbox-review-discount-error')).toBeNull();
    // The editor cleared its error (dismissSaveError) and the new attempt is sent and refused again.
    const idle = { ...refused, save: IDLE };
    view.rerender(withEditor(idle, totals()));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(idle.commit).toHaveBeenCalledTimes(2);
    view.rerender(withEditor({ ...idle, save: { ...REFUSED } }, totals()));
    expect(tid('invoice-inbox-review-discount-error')).toBeInTheDocument();
  });

  it('with no refusal there is no message and no dismiss call while typing', () => {
    const editor = makeEditor();
    render(withEditor(editor, totals()));
    const input = tid('invoice-inbox-review-discount-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '10' } });
    expect(maybe('invoice-inbox-review-discount-error')).toBeNull();
    expect(editor.dismissSaveError).not.toHaveBeenCalled();
  });
});

describe('CommitInput onDraftChange contract (ETP-6361)', () => {
  const mountInput = (props = {}) => {
    const editor = makeEditor();
    const onCommit = vi.fn();
    render(withEditor(editor, (
      <CommitInput value={7} display={(v) => `${v} %`} plain={(v) => String(v)} onCommit={onCommit} testId="ci" {...props} />
    )));
    return { input: tid('ci'), onCommit };
  };

  it('focus reports the saved value as plain text', () => {
    const onDraftChange = vi.fn();
    const { input } = mountInput({ onDraftChange });
    fireEvent.focus(input);
    expect(onDraftChange).toHaveBeenCalledTimes(1);
    expect(onDraftChange).toHaveBeenLastCalledWith('7');
  });

  it('every change reports the typed text', () => {
    const onDraftChange = vi.fn();
    const { input } = mountInput({ onDraftChange });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.change(input, { target: { value: '88' } });
    expect(onDraftChange.mock.calls.map((c) => c[0])).toEqual(['7', '8', '88']);
  });

  it('skipText: settle does not commit text equal to it (blur and Enter)', () => {
    const { input, onCommit } = mountInput({ skipText: '150' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '150' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('skipText: a different text is still committed', () => {
    const { input, onCommit } = mountInput({ skipText: '150' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '15' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledWith('15');
  });

  it('a null skipText skips nothing', () => {
    const { input, onCommit } = mountInput({ skipText: null });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '15' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith('15');
  });

  it('blur reports null', () => {
    const onDraftChange = vi.fn();
    const { input } = mountInput({ onDraftChange });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.blur(input);
    expect(onDraftChange).toHaveBeenLastCalledWith(null);
  });

  it('callers without the prop are unaffected: they still edit and commit on blur', () => {
    const { input, onCommit } = mountInput();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith('9');
  });
});
