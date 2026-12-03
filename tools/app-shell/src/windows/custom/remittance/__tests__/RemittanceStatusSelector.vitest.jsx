// @covers artifacts/remittance/custom/RemittanceStatusSelector.jsx
// @covers artifacts/remittance/custom/RemittanceStatusChange.jsx
// @covers artifacts/remittance/custom/remittanceStatusFlow.js
//
// ETP-6247 — the header status chip as a selector: on PR and SB it opens a popover with the three flow
// chips (current dimmed and marked, the valid transitions clickable) and opens the step dialog.
// Real Popover and chips; the step dialogs are stubbed (they have their own suites).
const mockUi = (key) => key;
vi.mock('@/i18n', () => ({ useUI: () => mockUi, useLocale: () => ({}) }));
vi.mock('@generated/remittance/custom/RemittanceSentDialog.jsx', () => ({
  default: (props) => (
    <div data-testid="selector-sent-dialog" data-record={props.record?.id} data-api={props.apiBaseUrl}>
      <button type="button" data-testid="selector-dialog-refresh" onClick={() => props.onRefresh()}>refresh</button>
      <button type="button" data-testid="selector-dialog-close" onClick={() => props.onClose()}>close</button>
    </div>
  ),
}));
vi.mock('@generated/remittance/custom/RemittanceConfirmDialog.jsx', () => ({
  default: (props) => (
    <div data-testid="host-confirm-dialog" data-record={props.record?.id} data-process={props.process?.name} data-grouping={props.process?.params?.[0]?.key}>
      <button type="button" data-testid="host-confirm-close" onClick={() => props.onClose()}>close</button>
    </div>
  ),
}));
vi.mock('@generated/remittance/custom/RemittanceCollectDialog.jsx', () => ({
  default: (props) => <div data-testid="selector-collect-dialog" data-record={props.record?.id} />,
}));
vi.mock('@generated/remittance/custom/RemittancePendingSendDialog.jsx', () => ({
  default: (props) => <div data-testid="selector-pending-send-dialog" data-record={props.record?.id} />,
}));
const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import RemittanceStatusSelector, { SELECTABLE_STATUSES } from '@generated/remittance/custom/RemittanceStatusSelector.jsx';
import { REMITTANCE_STATUS_STEPS, isStepAllowed } from '@generated/remittance/custom/remittanceStatusFlow.js';
import { refreshRemittanceInPlace } from '@generated/remittance/custom/dueSettledLinesStore.js';

const renderSelector = (status, extra = {}) => {
  const onRefresh = vi.fn();
  const utils = render(<RemittanceStatusSelector data={{ id: 'rem-1', remittanceStatus: status }} apiBaseUrl="/sws/neo/remittance" onRefresh={onRefresh} {...extra} />);
  return { ...utils, onRefresh };
};
const open = () => fireEvent.click(screen.getByTestId('remittance-status-selector'));
const option = (status) => screen.getByTestId(`remittance-status-option-${status}`);

describe('RemittanceStatusSelector', () => {
  it.each([['PE'], ['CT'], ['PT'], ['CP'], ['PP'], ['AN'], [undefined]])('renders nothing on %s (the plain pill stays)', (status) => {
    const { container } = renderSelector(status);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing without a record id', () => {
    const { container } = render(<RemittanceStatusSelector data={{ remittanceStatus: 'PR' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is offered exactly on PR and SB', () => {
    expect([...SELECTABLE_STATUSES].sort()).toEqual(['PR', 'SB']);
  });

  it('on PR the trigger is the current chip with a chevron, and the menu is closed until clicked', () => {
    renderSelector('PR');
    const trigger = screen.getByTestId('remittance-status-selector');
    expect(trigger).toHaveTextContent('remittanceStatusPr');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('remittance-status-menu')).toBeNull();
  });

  it('on PR the menu lists the three chips: PR current and dimmed, «Enviada al banco» and «Cobrada» clickable', () => {
    renderSelector('PR');
    open();
    expect(['PR', 'SB', 'CT'].map((s) => option(s).disabled)).toEqual([true, false, false]);
    expect(option('PR')).toHaveAttribute('data-current', 'true');
    expect(option('SB')).not.toHaveAttribute('data-current');
    expect(option('SB')).toHaveTextContent('remittanceStatusSb');
    expect(option('CT')).toHaveTextContent('remittanceStatusCt');
  });

  // ETP-6516 — the current status is shown normally, checked (✓ + aria-checked), and is not actionable.
  it('the current option is a checked menuitemradio with a ✓, the others are unchecked', () => {
    renderSelector('PR');
    open();
    expect(option('PR')).toHaveAttribute('role', 'menuitemradio');
    expect(option('PR')).toHaveAttribute('aria-checked', 'true');
    expect(within(option('PR')).getByTestId('remittance-status-option-check')).toBeInTheDocument();
    expect(option('SB')).toHaveAttribute('aria-checked', 'false');
    expect(within(option('SB')).queryByTestId('remittance-status-option-check')).toBeNull();
    expect(option('PR').className).not.toContain('opacity-50');
  });

  it('on SB «Pendiente de envío» (the way back) and «Cobrada» are clickable, SB is current', () => {
    renderSelector('SB');
    open();
    expect(['PR', 'SB', 'CT'].map((s) => option(s).disabled)).toEqual([false, true, false]);
    expect(option('SB')).toHaveAttribute('data-current', 'true');
  });

  it('choosing «Enviada al banco» closes the menu and opens the sent dialog on the record, with the api base', () => {
    renderSelector('PR');
    open();
    fireEvent.click(option('SB'));
    expect(screen.queryByTestId('remittance-status-menu')).toBeNull();
    expect(screen.getByTestId('selector-sent-dialog')).toHaveAttribute('data-record', 'rem-1');
    expect(screen.getByTestId('selector-sent-dialog')).toHaveAttribute('data-api', '/sws/neo/remittance');
  });

  it('choosing «Cobrada» from SB opens the collect dialog', () => {
    renderSelector('SB');
    open();
    fireEvent.click(option('CT'));
    expect(screen.getByTestId('selector-collect-dialog')).toHaveAttribute('data-record', 'rem-1');
  });

  it('choosing «Cobrada» from PR opens the collect dialog (PR -> Cobrada, ETP-6247)', () => {
    renderSelector('PR');
    open();
    fireEvent.click(option('CT'));
    expect(screen.getByTestId('selector-collect-dialog')).toHaveAttribute('data-record', 'rem-1');
  });

  it('choosing «Pendiente de envío» from SB opens the way-back dialog', () => {
    renderSelector('SB');
    open();
    fireEvent.click(option('PR'));
    expect(screen.getByTestId('selector-pending-send-dialog')).toHaveAttribute('data-record', 'rem-1');
  });

  it.each([['PR'], ['SB']])('the current option (%s) is disabled and opens nothing', (status) => {
    renderSelector(status);
    open();
    fireEvent.click(option(status));
    expect(screen.queryByTestId('selector-sent-dialog')).toBeNull();
    expect(screen.queryByTestId('selector-collect-dialog')).toBeNull();
    expect(screen.queryByTestId('selector-pending-send-dialog')).toBeNull();
  });

  // CP-14 — the settled chip follows the remittance's direction, read from the type selector.
  it('on a payment remittance the settled option reads «Pagada»', async () => {
    mockApiFetch.mockResolvedValue({ ok: true, json: async () => ({ items: [{ id: 'type-pay', direction: 'payment' }] }) });
    renderSelector('PR', { data: { id: 'rem-1', remittanceStatus: 'PR', financialAccount: 'acc-pay', remittanceType: 'type-pay' } });
    open();
    expect(await screen.findByText('remittanceStatusPt')).toBeInTheDocument();
    expect(option('CT')).toHaveTextContent('remittanceStatusPt');
  });

  it('the dialog refreshes the record through onRefresh and closing removes it', () => {
    const { onRefresh } = renderSelector('PR');
    open();
    fireEvent.click(option('SB'));
    fireEvent.click(screen.getByTestId('selector-dialog-refresh'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('selector-dialog-close'));
    expect(screen.queryByTestId('selector-sent-dialog')).toBeNull();
  });
});

describe('RemittanceStatusSelector — «Confirmar» dialog host', () => {
  const fire = () => act(() => { window.dispatchEvent(new CustomEvent('remittance:open-confirm-modal')); });

  it('opens the confirm dialog (with the declared grouping param) on the header «Confirmar» event, for a saved pending remittance', () => {
    renderSelector('PE', { data: { id: 'rem-1', remittanceStatus: 'PE', processed: false } });
    expect(screen.queryByTestId('host-confirm-dialog')).toBeNull();
    fire();
    expect(screen.getByTestId('host-confirm-dialog')).toHaveAttribute('data-record', 'rem-1');
    expect(screen.getByTestId('host-confirm-dialog')).toHaveAttribute('data-process', 'confirm');
    expect(screen.getByTestId('host-confirm-dialog')).toHaveAttribute('data-grouping', 'grouping');
    fireEvent.click(screen.getByTestId('host-confirm-close'));
    expect(screen.queryByTestId('host-confirm-dialog')).toBeNull();
  });

  it('ignores the event on an unsaved or already processed remittance', () => {
    const { unmount } = renderSelector('PE', { data: { remittanceStatus: 'PE', processed: false } });
    fire();
    expect(screen.queryByTestId('host-confirm-dialog')).toBeNull();
    unmount();
    renderSelector('PR', { data: { id: 'rem-1', remittanceStatus: 'PR', processed: 'Y' } });
    fire();
    expect(screen.queryByTestId('host-confirm-dialog')).toBeNull();
  });

  // CP-13 — the confirm dialog refreshes the record as soon as `confirm` succeeds; the record turns
  // processed (Pendiente de envío) but the dialog, already open, must stay to show its success step.
  it('keeps the open dialog mounted when the record turns processed under it', () => {
    const { rerender } = renderSelector('PE', { data: { id: 'rem-1', remittanceStatus: 'PE', processed: false } });
    fire();
    rerender(<RemittanceStatusSelector data={{ id: 'rem-1', remittanceStatus: 'PR', processed: true }} apiBaseUrl="/sws/neo/remittance" onRefresh={vi.fn()} />);
    expect(screen.getByTestId('host-confirm-dialog')).toHaveAttribute('data-record', 'rem-1');
    fireEvent.click(screen.getByTestId('host-confirm-close'));
    expect(screen.queryByTestId('host-confirm-dialog')).toBeNull();
    // Once processed, the header event no longer opens it.
    fire();
    expect(screen.queryByTestId('host-confirm-dialog')).toBeNull();
  });

  it('stops listening once unmounted', () => {
    const { unmount } = renderSelector('PE', { data: { id: 'rem-1', remittanceStatus: 'PE', processed: false } });
    unmount();
    fire();
    expect(screen.queryByTestId('host-confirm-dialog')).toBeNull();
  });
});

// W4 — markCollected's gate is a NEGATIVE list («not PE/CT/…»), so a record without a status would pass
// it; isStepAllowed refuses every step on such a record.
describe('isStepAllowed (remittanceStatusFlow.js)', () => {
  it.each([[null], [undefined], ['']])('offers no step when the status is %s', (status) => {
    for (const { process } of REMITTANCE_STATUS_STEPS) {
      expect(isStepAllowed(process, { id: 'rem-1', remittanceStatus: status })).toBe(false);
    }
    expect(isStepAllowed('markCollected', { id: 'rem-1' })).toBe(false);
  });

  it('follows each declared gate once the status is known', () => {
    const allowed = (status) => REMITTANCE_STATUS_STEPS
      .filter(({ process }) => isStepAllowed(process, { remittanceStatus: status }))
      .map(({ process }) => process);
    expect(allowed('PR')).toEqual(['markSent', 'markCollected']);
    expect(allowed('SB')).toEqual(['markPendingSend', 'markCollected']);
    for (const status of ['PE', 'CT', 'PT', 'CP', 'PP', 'AN']) expect(allowed(status)).toEqual([]);
  });

  it('an unknown process is never allowed', () => {
    expect(isStepAllowed('nope', { remittanceStatus: 'PR' })).toBe(false);
    expect(isStepAllowed(null, { remittanceStatus: 'PR' })).toBe(false);
  });
});

// ETP-6516 — the slot's `onRefresh` (DetailView's record + lines refetch) is shared with the grid's ↺ of a flagged line.
describe('RemittanceStatusSelector — shares DetailView\'s refresh', () => {
  it('registers onRefresh for the record (latest callback) and unregisters on unmount', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = render(<RemittanceStatusSelector data={{ id: 'rem-1', remittanceStatus: 'PE' }} apiBaseUrl="/sws/neo/remittance" onRefresh={first} />);
    rerender(<RemittanceStatusSelector data={{ id: 'rem-1', remittanceStatus: 'PE' }} apiBaseUrl="/sws/neo/remittance" onRefresh={second} />);
    expect(refreshRemittanceInPlace('rem-1')).toBe(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    unmount();
    expect(refreshRemittanceInPlace('rem-1')).toBe(false);
  });

  it('registers nothing without a record id', () => {
    const { unmount } = render(<RemittanceStatusSelector data={{}} apiBaseUrl="/sws/neo/remittance" onRefresh={vi.fn()} />);
    expect(refreshRemittanceInPlace(undefined)).toBe(false);
    unmount();
  });
});
