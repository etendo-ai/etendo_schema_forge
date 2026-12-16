// @covers tools/app-shell/src/components/contract-ui/ActionChoiceModal.jsx
//
// Generic "summary + pick one option" confirmation modal.
//
// The component is meant to be mounted from several windows without touching its code, so
// the contract pinned here is: everything that varies (title, summary headers and values,
// question, options, default option, both actions) comes from props, while layout and styles
// cannot be overridden by the consumer.

vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

import { createPortal } from 'react-dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ActionChoiceModal, { nextOptionId } from '../ActionChoiceModal.jsx';

const TITLE = 'Confirm sales quotation';
const QUESTION = 'How do you want to process the sale?';
const ORDER_ID = 'order';
const INVOICE_ID = 'invoice';
const ORDER_TEST_ID = 'option-order';
const INVOICE_TEST_ID = 'option-invoice';
const CONTINUE_TEST_ID = 'action-confirm-modal';

const COLUMNS = [
  { key: 'documentNo', label: 'Quotation' },
  { key: 'total', label: 'Total', testId: 'summary-total' },
];
const DATA = { documentNo: '1000155', total: '12,10 EUR' };
const OPTIONS = [
  { id: ORDER_ID, label: 'Create sales order', description: 'Ideal for stock', badge: 'Recommended', testId: ORDER_TEST_ID },
  { id: INVOICE_ID, label: 'Invoice directly', description: 'Ideal for services', testId: INVOICE_TEST_ID },
];

function renderModal(overrides = {}) {
  const props = {
    title: TITLE,
    summaryColumns: COLUMNS,
    summaryData: DATA,
    question: QUESTION,
    options: OPTIONS,
    defaultOptionId: ORDER_ID,
    onCancel: vi.fn(),
    onContinue: vi.fn(),
    ...overrides,
  };
  const view = render(<ActionChoiceModal {...props} />);
  return { ...view, props };
}

const isChecked = (testId) => screen.getByTestId(testId).getAttribute('aria-checked');

describe('ActionChoiceModal — configurable content', () => {
  it('renders the title, the question and every summary header with its value', () => {
    renderModal();
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    for (const column of COLUMNS) {
      expect(screen.getByText(column.label)).toBeInTheDocument();
    }
    expect(screen.getByText(DATA.documentNo)).toBeInTheDocument();
    expect(screen.getByTestId('summary-total')).toHaveTextContent(DATA.total);
  });

  it('renders one radio card per option with its label, description and optional badge', () => {
    renderModal();
    expect(screen.getAllByRole('radio')).toHaveLength(OPTIONS.length);
    const order = within(screen.getByTestId(ORDER_TEST_ID));
    expect(order.getByText('Create sales order')).toBeInTheDocument();
    expect(order.getByText('Ideal for stock')).toBeInTheDocument();
    expect(order.getByText('Recommended')).toBeInTheDocument();
    const invoice = within(screen.getByTestId(INVOICE_TEST_ID));
    expect(invoice.getByText('Ideal for services')).toBeInTheDocument();
    expect(invoice.queryByText('Recommended')).not.toBeInTheDocument();
  });

  it('supports any number of options', () => {
    const three = [...OPTIONS, { id: 'third', label: 'Third', description: 'Third option', testId: 'option-third' }];
    renderModal({ options: three });
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });
});

describe('ActionChoiceModal — selection', () => {
  it('starts with the default option selected', () => {
    renderModal({ defaultOptionId: INVOICE_ID });
    expect(isChecked(INVOICE_TEST_ID)).toBe('true');
    expect(isChecked(ORDER_TEST_ID)).toBe('false');
  });

  it('falls back to the first option when no default is given', () => {
    renderModal({ defaultOptionId: undefined });
    expect(isChecked(ORDER_TEST_ID)).toBe('true');
  });

  it('moves the selection when another card is clicked', () => {
    renderModal();
    fireEvent.click(screen.getByTestId(INVOICE_TEST_ID));
    expect(isChecked(INVOICE_TEST_ID)).toBe('true');
    expect(isChecked(ORDER_TEST_ID)).toBe('false');
  });

  it('renders the cards as native buttons so they are reachable and operable with the keyboard', () => {
    renderModal();
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.tagName).toBe('BUTTON');
    }
    expect(screen.getByRole('radiogroup', { name: QUESTION })).toBeInTheDocument();
  });
});

describe('ActionChoiceModal — actions', () => {
  it('passes the selected option id to onContinue', () => {
    const { props } = renderModal();
    fireEvent.click(screen.getByTestId(INVOICE_TEST_ID));
    fireEvent.click(screen.getByTestId(CONTINUE_TEST_ID));
    expect(props.onContinue).toHaveBeenCalledWith(INVOICE_ID);
  });

  it('labels the primary button with the generic continue key', () => {
    renderModal();
    expect(screen.getByTestId(CONTINUE_TEST_ID)).toHaveTextContent('continue');
  });

  it.each([
    ['the cancel button', () => screen.getByText('cancel')],
    ['the close icon', () => screen.getByRole('button', { name: 'close' })],
    ['the backdrop', () => screen.getByRole('dialog').parentElement],
  ])('calls onCancel from %s', (_, getTarget) => {
    const { props } = renderModal();
    fireEvent.click(getTarget());
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it('does not cancel when clicking inside the dialog', () => {
    const { props } = renderModal();
    fireEvent.click(screen.getByRole('dialog'));
    expect(props.onCancel).not.toHaveBeenCalled();
  });
});

describe('ActionChoiceModal — loading and error', () => {
  it('shows the processing label and disables the buttons and cards while loading', () => {
    renderModal({ loading: true });
    const primary = screen.getByTestId(CONTINUE_TEST_ID);
    expect(primary).toHaveTextContent('soProcessing');
    expect(primary).toBeDisabled();
    expect(screen.getByText('cancel')).toBeDisabled();
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toBeDisabled();
    }
  });

  it('shows the error message when given one', () => {
    renderModal({ error: 'Something failed' });
    expect(screen.getByRole('alert')).toHaveTextContent('Something failed');
  });

  it('keeps the line breaks of a multi-line error (one line per failed step)', () => {
    renderModal({ error: 'First failed\nSecond failed' });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('First failed\nSecond failed');
    expect(alert.style.whiteSpace).toBe('pre-line');
  });

  it('renders no error block without an error', () => {
    renderModal();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('ActionChoiceModal — fixed structure and style', () => {
  it('ignores style and className props so a consumer cannot deform the modal', () => {
    renderModal({ style: { width: 10 }, className: 'deformed' });
    const dialog = screen.getByRole('dialog');
    expect(dialog.style.width).toBe('720px');
    expect(dialog.className).toBe('');
  });

  it('paints the primary button with theme tokens, never the blue status palette', () => {
    renderModal();
    const primary = screen.getByTestId(CONTINUE_TEST_ID).getAttribute('style');
    expect(primary).toContain('hsl(var(--primary))');
    expect(primary).not.toContain('--status-info');
  });

  it('marks only the selected card with the strong foreground border', () => {
    renderModal();
    expect(screen.getByTestId(ORDER_TEST_ID).style.border).toContain('2px');
    expect(screen.getByTestId(INVOICE_TEST_ID).style.border).toContain('1px');
  });
});

// ── Single-option mode: one option is a direct confirmation, not a choice ─────────────

const SINGLE = {
  id: 'shipment',
  label: 'Create sales shipment',
  description: 'Draft with the 2 pending lines',
  badge: 'Draft',
  badgeTone: 'info',
  actionLabel: 'Create shipment',
  testId: 'option-shipment',
};

function renderSingle(overrides = {}) {
  return renderModal({ options: [SINGLE], defaultOptionId: undefined, ...overrides });
}

const dialog = () => screen.getByRole('dialog');
const primary = () => screen.getByTestId(CONTINUE_TEST_ID);
const escape = (target = document.activeElement) => fireEvent.keyDown(target, { key: 'Escape' });

describe('ActionChoiceModal — single option', () => {
  it('renders no radiogroup and no radio, and the option as a static, non-focusable card', () => {
    renderSingle();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    const card = screen.getByTestId(SINGLE.testId);
    expect(card.tagName).toBe('DIV');
    expect(card).not.toHaveAttribute('tabindex');
    expect(card).not.toHaveAttribute('role');
    expect(card.querySelector('button')).toBeNull();
  });

  it('renders the question above the card, and omits it when empty', () => {
    const { unmount } = renderSingle();
    const question = screen.getByText(QUESTION);
    expect(question.compareDocumentPosition(screen.getByTestId(SINGLE.testId)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
    renderSingle({ question: '' });
    expect(dialog().querySelector('p')).toBeNull();
  });

  it('shows label, badge and description on the card, and describes the dialog with the description', () => {
    renderSingle();
    const card = within(screen.getByTestId(SINGLE.testId));
    expect(card.getByText(SINGLE.label)).toBeInTheDocument();
    expect(card.getByText(SINGLE.badge)).toBeInTheDocument();
    expect(card.getByText(SINGLE.description)).toBeInTheDocument();
    expect(dialog()).toHaveAccessibleDescription(SINGLE.description);
  });

  it.each([
    ['info', 'info'],
    [undefined, 'success'],
    ['bogus', 'success'],
  ])('badgeTone %s renders data-badge-tone="%s"', (badgeTone, expected) => {
    renderSingle({ options: [{ ...SINGLE, badgeTone }] });
    expect(screen.getByText(SINGLE.badge)).toHaveAttribute('data-badge-tone', expected);
  });

  it('focuses the primary button, labelled with actionLabel and without the arrow icon', () => {
    renderSingle();
    expect(primary()).toHaveFocus();
    expect(primary()).toHaveTextContent(SINGLE.actionLabel);
    expect(screen.queryByTestId('ArrowRight__6f7a22')).toBeNull();
  });

  it.each([
    ['actionLabel wins over primaryLabel', { actionLabel: 'Create shipment' }, 'Explicit', 'Create shipment'],
    ['primaryLabel without actionLabel', { actionLabel: undefined }, 'Explicit', 'Explicit'],
    ['the continue key without either', { actionLabel: undefined }, undefined, 'continue'],
  ])('primary label: %s', (_, optionPatch, primaryLabel, expected) => {
    renderSingle({ options: [{ ...SINGLE, ...optionPatch }], primaryLabel });
    expect(primary()).toHaveTextContent(expected);
  });

  it('shows the spinner and the loading label while loading', () => {
    renderSingle({ loading: true, loadingLabel: 'Creating' });
    expect(screen.getByTestId('Loader2__6f7a22')).toBeInTheDocument();
    expect(primary()).toHaveTextContent('Creating');
    expect(primary()).toBeDisabled();
  });

  it('continues with the only option on Enter, the focus being on the primary button', async () => {
    const user = userEvent.setup();
    const { props } = renderSingle();
    await user.keyboard('{Enter}');
    expect(props.onContinue).toHaveBeenCalledTimes(1);
    expect(props.onContinue).toHaveBeenCalledWith(SINGLE.id);
  });

  it.each([
    ['Cancel', () => fireEvent.click(screen.getByText('cancel'))],
    ['the close icon', () => fireEvent.click(screen.getByRole('button', { name: 'close' }))],
    ['Esc', () => escape()],
    ['the backdrop', () => fireEvent.click(dialog().parentElement)],
  ])('cancels from %s without continuing', (_, act) => {
    const { props } = renderSingle();
    act();
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it('traps Tab in the close icon, Cancel and the primary button only', async () => {
    const user = userEvent.setup();
    render(<button type="button">outside</button>);
    renderSingle();
    const close = screen.getByRole('button', { name: 'close' });
    const cancel = screen.getByText('cancel');
    const visited = [];
    for (let i = 0; i < 4; i += 1) {
      await user.tab();
      visited.push(document.activeElement);
    }
    expect(visited).toEqual([close, cancel, primary(), close]);
    await user.tab({ shift: true });
    expect(primary()).toHaveFocus();
  });

  // ETP-6516 — a preview drawer stacked on a picker: while focus is inside another aria-modal layer
  // the trap of the modal underneath must neither move focus nor swallow Tab.
  it('does not pull focus back while it is inside another aria-modal layer stacked on top', () => {
    renderSingle();
    const layer = document.createElement('div');
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    const inner = document.createElement('button');
    layer.appendChild(inner);
    document.body.appendChild(layer);
    inner.focus();
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(inner).toHaveFocus();
    layer.remove();
  });
});

// ── Multi-option mode: keyboard model of the radio group ───────────────────────────────

const THREE = [
  ...OPTIONS,
  { id: 'third', label: 'Third', description: 'Third option', badge: 'New', badgeTone: 'info', testId: 'option-third' },
];

describe('nextOptionId', () => {
  it.each([
    ['ArrowRight', ORDER_ID, INVOICE_ID],
    ['ArrowDown', INVOICE_ID, 'third'],
    ['ArrowRight', 'third', ORDER_ID],
    ['ArrowLeft', ORDER_ID, 'third'],
    ['ArrowUp', INVOICE_ID, ORDER_ID],
    ['Home', 'third', ORDER_ID],
    ['End', ORDER_ID, 'third'],
    ['ArrowRight', 'unknown', INVOICE_ID],
    ['Enter', ORDER_ID, null],
    [' ', ORDER_ID, null],
  ])('%s from %s → %s', (key, current, expected) => {
    expect(nextOptionId(THREE, current, key)).toBe(expected);
  });

  it('returns null without options', () => {
    expect(nextOptionId([], undefined, 'ArrowRight')).toBeNull();
  });
});

describe('ActionChoiceModal — multiple options keyboard model', () => {
  const tabStops = () => screen.getAllByRole('radio').filter(r => r.tabIndex === 0);

  it('focuses the selected card and keeps it the only Tab stop of the group', () => {
    renderModal({ options: THREE });
    expect(screen.getByTestId(ORDER_TEST_ID)).toHaveFocus();
    expect(tabStops()).toEqual([screen.getByTestId(ORDER_TEST_ID)]);
  });

  it.each([
    ['ArrowLeft', 'option-third'],
    ['End', 'option-third'],
    ['ArrowRight', INVOICE_TEST_ID],
  ])('%s moves selection, focus and the Tab stop together', (key, expectedTestId) => {
    renderModal({ options: THREE });
    fireEvent.keyDown(document.activeElement, { key });
    const target = screen.getByTestId(expectedTestId);
    expect(target).toHaveAttribute('aria-checked', 'true');
    expect(target).toHaveFocus();
    expect(tabStops()).toEqual([target]);
  });

  it('Enter on a card selects it and continues with it', () => {
    const { props } = renderModal({ options: THREE });
    fireEvent.keyDown(screen.getByTestId('option-third'), { key: 'Enter' });
    expect(screen.getByTestId('option-third')).toHaveAttribute('aria-checked', 'true');
    expect(props.onContinue).toHaveBeenCalledTimes(1);
    expect(props.onContinue).toHaveBeenCalledWith('third');
  });

  it('Space on a card only selects it', async () => {
    const user = userEvent.setup();
    const { props } = renderModal({ options: THREE });
    screen.getByTestId(INVOICE_TEST_ID).focus();
    await user.keyboard(' ');
    expect(screen.getByTestId(INVOICE_TEST_ID)).toHaveAttribute('aria-checked', 'true');
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it('shows the arrow icon on the primary button and honours each card badge tone', () => {
    renderModal({ options: THREE, primaryLabel: 'Go' });
    expect(screen.getByTestId('ArrowRight__6f7a22')).toBeInTheDocument();
    expect(primary()).toHaveTextContent('Go');
    expect(screen.getByText('Recommended')).toHaveAttribute('data-badge-tone', 'success');
    expect(screen.getByText('New')).toHaveAttribute('data-badge-tone', 'info');
  });

  it('renders a custom option icon instead of the default one', () => {
    const CustomIcon = () => <svg data-testid="custom-icon" />;
    renderModal({ options: [{ ...OPTIONS[0], icon: CustomIcon }, OPTIONS[1]] });
    expect(within(screen.getByTestId(ORDER_TEST_ID)).getByTestId('custom-icon')).toBeInTheDocument();
    expect(within(screen.getByTestId(INVOICE_TEST_ID)).queryByTestId('custom-icon')).toBeNull();
  });
});

// ── Both modes: Esc ownership, loading lock, focus around loading ─────────────────────

const MODES = [
  ['single option', { options: [SINGLE], defaultOptionId: undefined }, () => primary()],
  ['multiple options', {}, () => screen.getByTestId(ORDER_TEST_ID)],
];

describe.each(MODES)('ActionChoiceModal — %s: closing and loading', (_, modeProps, submitControl) => {
  it('ignores an Esc a layer on top already handled (defaultPrevented)', () => {
    const { props } = renderModal(modeProps);
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    event.preventDefault();
    document.activeElement.dispatchEvent(event);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('ignores an Esc whose target is outside the dialog (a portalled inner layer keeps it)', () => {
    const layer = <span>{createPortal(<button type="button" data-testid="inner-layer">layer</button>, document.body)}</span>;
    const options = (modeProps.options ?? OPTIONS).map((o, i) => (i === 0 ? { ...o, label: layer } : o));
    const { props } = renderModal({ ...modeProps, options });
    escape(screen.getByTestId('inner-layer'));
    expect(props.onCancel).not.toHaveBeenCalled();
    escape(submitControl());
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Esc', () => escape()],
    ['the backdrop', () => fireEvent.click(dialog().parentElement)],
    ['the close icon', () => fireEvent.click(screen.getByRole('button', { name: 'close' }))],
  ])('ignores %s while loading', (__, act) => {
    const { props } = renderModal({ ...modeProps, loading: true });
    act();
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('parks focus on the dialog while loading and gives it back to the submit control after', () => {
    const { props, rerender } = renderModal(modeProps);
    expect(submitControl()).toHaveFocus();
    rerender(<ActionChoiceModal {...props} loading />);
    expect(dialog()).toHaveFocus();
    rerender(<ActionChoiceModal {...props} loading={false} error="failed" />);
    expect(submitControl()).toHaveFocus();
  });
});

// ── Extra content, primary gate and selection reporting (follow-up input flow) ────────

const EXTRA = 'extra-content';
const before = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe.each([
  ['single option', { options: [SINGLE], defaultOptionId: undefined }, () => screen.getByTestId(SINGLE.testId), SINGLE.id],
  ['multiple options', {}, () => screen.getByRole('radiogroup'), ORDER_ID],
])('ActionChoiceModal — %s: children and primaryDisabled', (_, modeProps, choiceArea, currentId) => {
  it('renders children between the option(s) and the error', () => {
    renderModal({ ...modeProps, error: 'failed', children: <div data-testid={EXTRA}>extra</div> });
    const extra = screen.getByTestId(EXTRA);
    expect(before(choiceArea(), extra)).toBe(true);
    expect(before(extra, screen.getByRole('alert'))).toBe(true);
  });

  it('calls a children function with the selected option id and renders its result', () => {
    const children = vi.fn((id) => <span data-testid={EXTRA}>{`for-${id}`}</span>);
    renderModal({ ...modeProps, children });
    expect(children).toHaveBeenCalledWith(currentId);
    expect(screen.getByTestId(EXTRA)).toHaveTextContent(`for-${currentId}`);
  });

  it.each([
    ['true', () => true, true],
    ['a function returning true for the selected id', () => vi.fn(id => id === currentId), true],
    ['false', () => false, false],
  ])('primaryDisabled %s gates the primary button (attribute and click)', (__, makeGate, disabled) => {
    const gate = makeGate();
    const { props } = renderModal({ ...modeProps, primaryDisabled: gate });
    if (vi.isMockFunction(gate)) expect(gate).toHaveBeenCalledWith(currentId);
    expect(primary().disabled).toBe(disabled);
    fireEvent.click(primary());
    if (disabled) {
      expect(props.onContinue).not.toHaveBeenCalled();
    } else {
      expect(props.onContinue).toHaveBeenCalledWith(currentId);
    }
  });
});

describe('ActionChoiceModal — selection-dependent children, gate and reporting', () => {
  it('single option: a disabled primary cannot take the initial focus, so Enter confirms nothing', async () => {
    const user = userEvent.setup();
    const { props } = renderSingle({ primaryDisabled: true });
    expect(primary()).not.toHaveFocus();
    await user.keyboard('{Enter}');
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it('multiple options: Enter on a card still continues while the primary is disabled (the caller must refuse it)', () => {
    const { props } = renderModal({ primaryDisabled: true });
    expect(primary()).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId(ORDER_TEST_ID), { key: 'Enter' });
    expect(props.onContinue).toHaveBeenCalledWith(ORDER_ID);
  });

  it('re-evaluates children and primaryDisabled when the selection moves', () => {
    renderModal({
      primaryDisabled: (id) => id === INVOICE_ID,
      children: (id) => id === INVOICE_ID && <input data-testid={EXTRA} aria-label="extra" />,
    });
    expect(screen.queryByTestId(EXTRA)).toBeNull();
    expect(primary()).toBeEnabled();
    fireEvent.click(screen.getByTestId(INVOICE_TEST_ID));
    expect(screen.getByTestId(EXTRA)).toBeInTheDocument();
    expect(primary()).toBeDisabled();
    fireEvent.click(screen.getByTestId(ORDER_TEST_ID));
    expect(screen.queryByTestId(EXTRA)).toBeNull();
    expect(primary()).toBeEnabled();
  });

  it.each([
    ['single option', { options: [SINGLE], defaultOptionId: undefined }],
    ['multiple options', {}],
  ])('does not report the initial selection on mount (%s)', (_, modeProps) => {
    const onSelectionChange = vi.fn();
    renderModal({ ...modeProps, onSelectionChange });
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it.each([
    ['a click on another card', () => fireEvent.click(screen.getByTestId(INVOICE_TEST_ID)), INVOICE_ID],
    ['ArrowRight', () => fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' }), INVOICE_ID],
    ['ArrowLeft (wrapping)', () => fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' }), 'third'],
    ['End', () => fireEvent.keyDown(document.activeElement, { key: 'End' }), 'third'],
  ])('reports %s once with the new id', (_, act, expectedId) => {
    const onSelectionChange = vi.fn();
    renderModal({ options: THREE, onSelectionChange });
    act();
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenCalledWith(expectedId);
  });

  it('does not report a click on the card that is already selected', () => {
    const onSelectionChange = vi.fn();
    renderModal({ onSelectionChange });
    fireEvent.click(screen.getByTestId(ORDER_TEST_ID));
    expect(onSelectionChange).not.toHaveBeenCalled();
  });
});

describe.each(MODES)('ActionChoiceModal — %s: focus when loading ends', (_, modeProps, submitControl) => {
  it('keeps the focus on a control that appeared inside the dialog (autofocused input)', () => {
    const { props, rerender } = renderModal(modeProps);
    rerender(<ActionChoiceModal {...props} loading />);
    rerender(
      <ActionChoiceModal {...props} loading={false}>
        {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
        <input data-testid={EXTRA} aria-label="extra" autoFocus />
      </ActionChoiceModal>,
    );
    expect(screen.getByTestId(EXTRA)).toHaveFocus();
  });

  it('keeps the focus on an enabled control inside the dialog that held it during loading', () => {
    const withInput = <input data-testid={EXTRA} aria-label="extra" />;
    const { props, rerender } = renderModal({ ...modeProps, children: withInput });
    screen.getByTestId(EXTRA).focus();
    rerender(<ActionChoiceModal {...props} loading />);
    expect(screen.getByTestId(EXTRA)).toHaveFocus();
    rerender(<ActionChoiceModal {...props} loading={false} />);
    expect(screen.getByTestId(EXTRA)).toHaveFocus();
  });

  it('returns the focus to the submit control when it had left the dialog', () => {
    const { props, rerender } = renderModal(modeProps);
    rerender(<ActionChoiceModal {...props} loading />);
    act(() => { document.activeElement.blur(); });
    expect(document.body).toHaveFocus();
    rerender(<ActionChoiceModal {...props} loading={false} />);
    expect(submitControl()).toHaveFocus();
  });

  it('with ZERO options renders no question and no cards: summary, children and a label-only primary', async () => {
    const { props } = renderModal({ options: [], defaultOptionId: undefined, children: <p data-testid="extra-body">body</p>, primaryLabel: 'Go' });
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByTestId('summary-total')).toHaveTextContent('12,10 EUR');
    expect(screen.getByTestId('extra-body')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(CONTINUE_TEST_ID));
    expect(props.onContinue).toHaveBeenCalledWith(undefined);
  });
});

// ETP-6516 — optional primary-button variants (`primaryTone`, `primaryIcon`) and dialog width (`width`).
// The defaults stay as they were (the default primary is the brand blue since ETP-6721), arrow when there are options, 720px.
describe('ActionChoiceModal — primary tone, icon and width', () => {
  const primary = () => screen.getByTestId(CONTINUE_TEST_ID);
  const dialog = () => screen.getByRole('dialog');

  it('keeps the default primary: brand blue background, the arrow icon and the 720px dialog', () => {
    renderModal();
    expect(primary().style.background).toContain('var(--primary)');
    expect(within(primary()).getByTestId('ArrowRight__6f7a22')).toBeInTheDocument();
    expect(within(primary()).queryByTestId('Check__6f7a22')).toBeNull();
    expect(dialog().style.width).toBe('720px');
  });

  it("primaryTone 'danger' paints the primary with the destructive colours", () => {
    renderModal({ primaryTone: 'danger' });
    expect(primary().style.background).toContain('var(--destructive)');
    expect(primary().style.color).toContain('var(--destructive-foreground)');
  });

  it("primaryTone 'primary' paints the primary with the blue primary token", () => {
    renderModal({ primaryTone: 'primary' });
    expect(primary().style.background).toContain('var(--primary)');
    expect(primary().style.color).toContain('var(--primary-foreground)');
  });

  // ETP-6516 — `optionTone: 'primary'` (selected card border + radio in blue) and `aboveOptions` (a slot above the cards).
  it("optionTone 'primary' paints only the selected card's border blue; the default stays dark", () => {
    const { unmount } = renderModal({ optionTone: 'primary' });
    const selected = screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true');
    const idle = screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'false');
    expect(selected.style.border).toContain('var(--primary)');
    expect(idle.style.border).not.toContain('var(--primary)');
    unmount();
    renderModal({});
    const dark = screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true');
    expect(dark.style.border).toContain('var(--foreground)');
  });

  it('aboveOptions renders before the choice cards', () => {
    renderModal({ aboveOptions: <div data-testid="above-slot">above</div> });
    const slot = screen.getByTestId('above-slot');
    const firstRadio = screen.getAllByRole('radio')[0];
    expect(slot.compareDocumentPosition(firstRadio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the default tone is the brand blue PopupButton primary (ETP-6721), not the old dark foreground', () => {
    renderModal({});
    expect(primary().style.background).toContain('var(--primary)');
    expect(primary().style.background).not.toContain('var(--foreground)');
  });

  it("primaryTone 'danger' also applies to a label-only primary (no options)", () => {
    renderModal({ options: [], defaultOptionId: undefined, primaryLabel: 'Go', primaryTone: 'danger' });
    expect(primary().style.background).toContain('var(--destructive)');
    expect(primary()).toHaveTextContent('Go');
  });

  it("primaryIcon 'check' swaps the arrow for the check icon", () => {
    renderModal({ primaryIcon: 'check' });
    expect(within(primary()).getByTestId('Check__6f7a22')).toBeInTheDocument();
    expect(within(primary()).queryByTestId('ArrowRight__6f7a22')).toBeNull();
  });

  it('shows the spinner instead of the custom icon while loading', () => {
    renderModal({ primaryIcon: 'check', loading: true });
    expect(within(primary()).getByTestId('Loader2__6f7a22')).toBeInTheDocument();
    expect(within(primary()).queryByTestId('Check__6f7a22')).toBeNull();
  });

  it('width replaces the dialog width', () => {
    renderModal({ width: 600 });
    expect(dialog().style.width).toBe('600px');
  });
});

const MULTI = [
  { id: 'a', label: 'A', description: 'First', testId: 'option-a' },
  { id: 'b', label: 'B', description: 'Second', testId: 'option-b' },
  { id: 'c', label: 'C', description: 'Third', testId: 'option-c' },
];
const LOCKED_A = [{ ...MULTI[0], locked: true }, MULTI[1], MULTI[2]];

function renderMulti(overrides = {}) {
  return renderModal({ options: MULTI, defaultOptionId: undefined, selectionMode: 'multiple', ...overrides });
}

const card = (id) => screen.getByTestId(`option-${id}`);

describe('ActionChoiceModal — multiple selection mode', () => {
  it('renders a labelled group of checkboxes (no radios), each one its own Tab stop', () => {
    renderMulti();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('group', { name: QUESTION })).toBeInTheDocument();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(MULTI.length);
    for (const box of boxes) {
      expect(box).toHaveAttribute('aria-checked', 'false');
      expect(box.tabIndex).toBe(0);
    }
  });

  it('toggles a card on and off with clicks when uncontrolled, reporting each change', () => {
    const onSelectionChange = vi.fn();
    renderMulti({ onSelectionChange });
    fireEvent.click(card('b'));
    expect(card('b')).toHaveAttribute('aria-checked', 'true');
    expect(onSelectionChange).toHaveBeenLastCalledWith(['b']);
    fireEvent.click(card('b'));
    expect(card('b')).toHaveAttribute('aria-checked', 'false');
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
  });

  it('starts from defaultSelectedIds when uncontrolled', () => {
    renderMulti({ defaultSelectedIds: ['c'] });
    expect(card('c')).toHaveAttribute('aria-checked', 'true');
    expect(card('a')).toHaveAttribute('aria-checked', 'false');
  });

  it('when controlled, a click only reports: the ticks follow selectedIds', () => {
    const onSelectionChange = vi.fn();
    const { props, rerender } = renderMulti({ selectedIds: [], onSelectionChange });
    fireEvent.click(card('a'));
    expect(onSelectionChange).toHaveBeenCalledWith(['a']);
    expect(card('a')).toHaveAttribute('aria-checked', 'false');
    rerender(<ActionChoiceModal {...props} selectedIds={['a']} />);
    expect(card('a')).toHaveAttribute('aria-checked', 'true');
  });

  it('passes onContinue the checked ids in option order, locked ones included', () => {
    const { props } = renderMulti({ options: LOCKED_A });
    fireEvent.click(card('c'));
    fireEvent.click(card('b'));
    fireEvent.click(primary());
    expect(props.onContinue).toHaveBeenCalledWith(['a', 'b', 'c']);
  });

  it('renders a locked card checked and disabled, and a click on it changes nothing', () => {
    const onSelectionChange = vi.fn();
    renderMulti({ options: LOCKED_A, onSelectionChange });
    expect(card('a')).toHaveAttribute('aria-checked', 'true');
    expect(card('a')).toBeDisabled();
    fireEvent.click(card('a'));
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(card('a')).toHaveAttribute('aria-checked', 'true');
  });

  it('Space toggles the focused card; Enter on a card neither toggles nor submits', async () => {
    const user = userEvent.setup();
    const { props } = renderMulti();
    card('b').focus();
    await user.keyboard(' ');
    expect(card('b')).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Enter}');
    expect(card('b')).toHaveAttribute('aria-checked', 'true');
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it.each([
    ['the first card when none is locked', MULTI, () => card('a')],
    ['the first toggleable card, skipping a locked one', LOCKED_A, () => card('b')],
    ['the primary button when every card is locked', MULTI.map(o => ({ ...o, locked: true })), () => primary()],
  ])('focuses %s on open', (_, options, expected) => {
    renderMulti({ options });
    expect(expected()).toHaveFocus();
  });

  it('hands the checked ids to primaryDisabled and to a children function', () => {
    const primaryDisabled = vi.fn(ids => ids.length === 0);
    const children = vi.fn(ids => <span data-testid={EXTRA}>{ids.join(',')}</span>);
    renderMulti({ options: LOCKED_A, primaryDisabled, children, defaultSelectedIds: [] });
    expect(primaryDisabled).toHaveBeenLastCalledWith(['a']);
    expect(screen.getByTestId(EXTRA)).toHaveTextContent('a');
    fireEvent.click(card('c'));
    expect(primaryDisabled).toHaveBeenLastCalledWith(['a', 'c']);
    expect(screen.getByTestId(EXTRA)).toHaveTextContent('a,c');
  });

  it('gates the primary on primaryDisabled until a card is ticked', () => {
    renderMulti({ primaryDisabled: ids => ids.length === 0 });
    expect(primary()).toBeDisabled();
    fireEvent.click(card('a'));
    expect(primary()).toBeEnabled();
  });

  it('with ONE option falls back to the static single-option card and continues with [id]', () => {
    const { props } = renderMulti({ options: [SINGLE] });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByTestId(SINGLE.testId).tagName).toBe('DIV');
    expect(primary()).toHaveFocus();
    fireEvent.click(primary());
    expect(props.onContinue).toHaveBeenCalledWith([SINGLE.id]);
  });

  it('primaryTestId replaces the default test id of the primary button', () => {
    renderMulti({ primaryTestId: 'custom-submit' });
    expect(screen.getByTestId('custom-submit')).toHaveTextContent('continue');
    expect(screen.queryByTestId(CONTINUE_TEST_ID)).toBeNull();
  });
});
