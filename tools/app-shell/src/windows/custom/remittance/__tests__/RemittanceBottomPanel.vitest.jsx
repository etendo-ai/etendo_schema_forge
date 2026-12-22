// @covers artifacts/remittance/custom/RemittanceBottomPanel.jsx
// @covers artifacts/remittance/custom/dueSettledLinesStore.js
//
// The remittance bottom section: the «Seleccionar desde factura» trigger (panel-rendered once
// there are lines, inside the lines empty state before that) and the lines total. The total goes
// through the real `fetchLinesTotal` and `formatCurrency`; only the request boundary
// (`useApiFetch`) and the heavy picker are stubbed.
const mockApiFetch = vi.fn();
const mockSessionCurrency = { value: 'EUR' };
vi.mock('@/hooks/useCurrency', () => ({ useCurrency: () => mockSessionCurrency.value }));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));

// Stable translator (a new function per render would re-run every effect that depends on it).
const mockUi = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);
vi.mock('@/i18n', () => ({ useUI: () => mockUi, useLocaleSwitch: () => ({ locale: 'es-ES' }) }));

vi.mock('@/components/contract-ui', () => ({
  LinesEmptyState: (props) => (
    <div
      data-testid="lines-empty-state"
      data-can-add-line={String(props.canAddLine)}
      data-description={props.description}
      data-title={props.title}
      data-appearance={props.appearance}
    >
      {props.secondaryAction}
    </div>
  ),
}));

vi.mock('@generated/remittance/custom/SelectDueItemsModal', () => ({
  default: (props) => (
    <div data-testid="due-items-modal" data-remittance-id={props.remittanceId} data-api={props.apiBaseUrl}>
      <button type="button" data-testid="due-items-modal-success" onClick={() => props.onSuccess(2)}>ok</button>
      <button type="button" data-testid="due-items-modal-close" onClick={() => props.onClose()}>close</button>
    </div>
  ),
}));

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ACTION_SLOT_WIDTH_PX } from '@/lib/linesActionSlot.js';
import RemittanceBottomPanel, { canSelectDueItems, totalRowRightInset, LINES_GRID_CELL_PADDING_PX, LINES_GRID_RIGHT_SPACER_PX, LINES_GRID_IN_PLACE_INPUT_INSET_PX } from '@generated/remittance/custom/RemittanceBottomPanel.jsx';
import { registerReadinessRecheck, registerRecordRefresh } from '@generated/remittance/custom/dueSettledLinesStore.js';
import enUS from '@/locales/en_US.json';
import esES from '@/locales/es_ES.json';
import esAR from '@/locales/es_AR.json';

const EmptyState = RemittanceBottomPanel.linesEmptyState;

const API = '/sws/neo/remittance';
const PENDING = { id: 'rem-1', processed: false, remittanceType: 'type-1', financialAccount: 'acc-1' };
const LINES = [
  { id: 'l1', amount: 1000, currency: 'EUR' },
  { id: 'l2', amount: 202.3, currency: 'EUR' },
];

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

const summaryAnswer = (amount, count) => jsonResponse({ response: { data: [{ amount, id: count, isGridSummary: true }] } });

function renderPanel(props = {}) {
  return render(<RemittanceBottomPanel data={PENDING} apiBaseUrl={API} lines={LINES} {...props} />);
}

let reloadSpy;
const originalLocation = window.location;

beforeEach(() => {
  mockApiFetch.mockReset();
  mockApiFetch.mockResolvedValue(summaryAnswer(1202.3, 2));
  reloadSpy = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, writable: true, value: { ...originalLocation, reload: reloadSpy } });
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, writable: true, value: originalLocation });
});

describe('canSelectDueItems', () => {
  it('is true for an unprocessed remittance with both a type and an account', () => {
    expect(canSelectDueItems(PENDING)).toBe(true);
    // A new (unsaved) record qualifies too: the empty state saves it first.
    expect(canSelectDueItems({ remittanceType: 't', financialAccount: 'a' })).toBe(true);
  });

  it('is false once processed, as a boolean or as Y', () => {
    expect(canSelectDueItems({ ...PENDING, processed: true })).toBe(false);
    expect(canSelectDueItems({ ...PENDING, processed: 'Y' })).toBe(false);
  });

  it('is false without a remittance type or without a financial account', () => {
    expect(canSelectDueItems({ ...PENDING, remittanceType: null })).toBe(false);
    expect(canSelectDueItems({ ...PENDING, financialAccount: '' })).toBe(false);
    expect(canSelectDueItems(null)).toBe(false);
  });
});

describe('RemittanceBottomPanel — with lines', () => {
  it('draws the trigger and the total in the lines footer of an editable pending remittance', async () => {
    renderPanel();
    const footer = screen.getByTestId('remittance-lines-footer');
    expect(footer).toContainElement(screen.getByTestId('action-select-due-items'));
    expect(screen.getByTestId('action-select-due-items')).toHaveTextContent('remittanceSelectFromInvoices');
    expect(await screen.findByTestId('remittance-lines-total')).toBeInTheDocument();
    expect(footer).toContainElement(screen.getByTestId('remittance-lines-total'));
  });

  // ETP-6516 (Figma «Fila Total») — the total is the last row of the table, the add link sits under it.
  it('draws the total as a full-width, 36px row with the muted band and a top border, the link below it', async () => {
    renderPanel();
    const total = await screen.findByTestId('remittance-lines-total');
    const footer = screen.getByTestId('remittance-lines-footer');
    expect(footer.style.flexDirection).toBe('column');
    expect(footer.children[0]).toBe(total);
    expect(footer.children[1]).toContainElement(screen.getByTestId('action-select-due-items'));
    expect(total.style.height).toBe('36px');
    expect(total.style.background).toBe('hsl(var(--muted))');
    expect(total.style.borderTop).toBe('1px solid hsl(var(--sf-border-input))');
    expect(total.style.justifyContent).toBe('space-between');
  });

  it('shows «Total» 14/20 semibold, a neutral badge with the count and the amount 14/20 semibold', async () => {
    mockApiFetch.mockResolvedValue(summaryAnswer(257.73, 1));
    renderPanel({ lines: [{ id: 'l1', amount: 257.73, currency: 'EUR' }] });
    const title = await screen.findByTestId('remittance-lines-total-title');
    expect(title).toHaveTextContent('total');
    expect(title.style.fontSize).toBe('14px');
    expect(title.style.lineHeight).toBe('20px');
    expect(title.style.fontWeight).toBe('600');
    const count = screen.getByTestId('remittance-lines-total-count');
    expect(count).toHaveTextContent('remittanceLinesCountOne:{"count":1}');
    expect(count.querySelector('.tag--neutral')).not.toBeNull();
    const amount = screen.getByTestId('remittance-lines-total-amount');
    expect(amount).toHaveTextContent('257,73 €');
    expect(amount.style.fontSize).toBe('14px');
    expect(amount.style.lineHeight).toBe('20px');
    expect(amount.style.fontWeight).toBe('600');
    // The label wraps the word and the badge; the group keeps the full «Total · 1 Línea» wording for assistive tech.
    expect(screen.getByTestId('remittance-lines-total-label')).toContainElement(title);
    expect(screen.getByTestId('remittance-lines-total-label')).toContainElement(count);
    expect(screen.getByTestId('remittance-lines-total')).toHaveAttribute('aria-label', 'remittanceLinesTotalOne:{"count":1}');
  });

  // The total sits under «A remesar», the grid's LAST column (the footer sums it; product-owner decision,
  // ETP-6516): every line ends with a 48px spacer. Read-only: after the cell's 12px padding. Editable: after
  // the 158px action slot and the in-place input's 36px (3px cell padding + 1px border + 32px `pr-8`).
  it('insets the total under the A remesar amount: spacer + padding read-only; spacer + action slot + input inset when editable', async () => {
    const { unmount } = renderPanel();
    let total = await screen.findByTestId('remittance-lines-total');
    expect(total.style.paddingLeft).toBe('8px');
    expect(total.style.paddingRight).toBe(`${36 + 48 + 158}px`);
    unmount();
    renderPanel({ isDocumentReadOnly: true });
    total = await screen.findByTestId('remittance-lines-total');
    expect(total.style.paddingRight).toBe(`${12 + 48}px`);
  });

  it('keeps the insets in step with the generic lines grid (48px spacer, 8px checkbox padding)', () => {
    const panelSource = readFileSync(join(__dirname, '../../../../components/contract-ui/InlineLinesPanel.jsx'), 'utf8');
    expect(panelSource).toMatch(/const LINE_RIGHT_SPACER_PX = 48;/);
    expect(panelSource).toMatch(/cellPaddingX: 12,/);
    expect(LINES_GRID_RIGHT_SPACER_PX).toBe(48);
    expect(LINES_GRID_CELL_PADDING_PX).toBe(12);
    expect(totalRowRightInset(false)).toBe(60);
    expect(LINES_GRID_IN_PLACE_INPUT_INSET_PX).toBe(36);
    // The in-place input's own chrome (ResettableAmountInput): `pr-8` clears the reset icon; the cell is `0 3px`.
    const inputSource = readFileSync(join(__dirname, '../../../../components/contract-ui/ResettableAmountInput.jsx'), 'utf8');
    expect(inputSource).toMatch(/h-8 w-full pr-8 /);
    expect(panelSource).toMatch(/padding: editable \? '0 3px'/);
    expect(totalRowRightInset(true)).toBe(36 + 48 + ACTION_SLOT_WIDTH_PX);
  });

  it('offers the add action as a blue text link (no outline button) under the total', async () => {
    renderPanel();
    await screen.findByTestId('remittance-lines-total');
    const link = screen.getByTestId('action-select-due-items');
    expect(link.className).toContain('text-primary');
    expect(link.className).not.toMatch(/\bborder\b|bg-primary/);
  });

  it('keeps the primary (filled) button in the empty state', () => {
    render(<EmptyState data={PENDING} apiBaseUrl={API} />);
    const button = screen.getByTestId('action-select-due-items-empty-state');
    expect(button.className).toContain('bg-primary');
    expect(button.className).toContain('text-primary-foreground');
    expect(button.className).toContain('h-8');
  });

  it('renders the total over every line from the grid summary, in the lines’ currency', async () => {
    mockApiFetch.mockResolvedValue(summaryAnswer(1202.3, 4));
    renderPanel();
    expect(await screen.findByTestId('remittance-lines-total-count')).toHaveTextContent('remittanceLinesCount:{"count":4}');
    expect(screen.getByTestId('remittance-lines-total')).toHaveAttribute('aria-label', 'remittanceLinesTotal:{"count":4}');
    expect(screen.getByTestId('remittance-lines-total-amount')).toHaveTextContent('1.202,30 €');
    const [url] = mockApiFetch.mock.calls[0];
    expect(url).toMatch(/^\/lines\?parentId=rem-1&_summary=/);
  });

  // ETP-6516 — the real line payload has neither `currency$_identifier` nor an ISO `currency` (REM's text
  // SQL-logic column); the grid gets its symbol from DetailView's session-currency back-fill, so the total
  // falls back to the session currency too (it showed «$»).
  it('formats the total with the session currency when the lines carry no currency', async () => {
    mockApiFetch.mockResolvedValue(summaryAnswer(40.91, 1));
    renderPanel({ lines: [{ id: 'l1', amount: 40.91 }] });
    expect(await screen.findByTestId('remittance-lines-total-amount')).toHaveTextContent('40,91 €');
  });

  it('falls back to the loaded lines when the summary request fails', async () => {
    mockApiFetch.mockResolvedValue(jsonResponse({}, { ok: false, status: 500 }));
    renderPanel();
    expect(await screen.findByTestId('remittance-lines-total-count')).toHaveTextContent('remittanceLinesCount:{"count":2}');
    expect(screen.getByTestId('remittance-lines-total-amount')).toHaveTextContent('1.202,30 €');
  });

  it('re-reads the total when DetailView hands over a new lines array', async () => {
    const { rerender } = renderPanel();
    await screen.findByTestId('remittance-lines-total');
    expect(mockApiFetch).toHaveBeenCalledTimes(1);

    mockApiFetch.mockResolvedValue(summaryAnswer(1000, 1));
    rerender(<RemittanceBottomPanel data={PENDING} apiBaseUrl={API} lines={[LINES[0]]} />);
    await waitFor(() => expect(screen.getByTestId('remittance-lines-total-count').textContent).toBe('remittanceLinesCountOne:{"count":1}'));
    expect(mockApiFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [1, 'remittanceLinesTotalOne', 'remittanceLinesCountOne'],
    [2, 'remittanceLinesTotal', 'remittanceLinesCount'],
    [7, 'remittanceLinesTotal', 'remittanceLinesCount'],
  ])('labels a total of %i line(s) with %s (group) and %s (badge)', async (count, groupKey, badgeKey) => {
    mockApiFetch.mockResolvedValue(summaryAnswer(10, count));
    renderPanel();
    await waitFor(() => expect(screen.getByTestId('remittance-lines-total-count').textContent).toBe(`${badgeKey}:{"count":${count}}`));
    expect(screen.getByTestId('remittance-lines-total')).toHaveAttribute('aria-label', `${groupKey}:{"count":${count}}`);
  });

  it.each([['en_US', enUS], ['es_ES', esES], ['es_AR', esAR]])('ships the badge count labels in %s', (_loc, json) => {
    expect(json.genericLabels.remittanceLinesCountOne).toEqual(expect.stringMatching(/^1 /));
    expect(json.genericLabels.remittanceLinesCount).toEqual(expect.stringMatching(/^\{count\} /));
  });

  it.each([['en_US', enUS], ['es_ES', esES], ['es_AR', esAR]])('ships the singular and plural total labels in %s', (_loc, json) => {
    // The singular may spell the 1 out; the plural must interpolate the count.
    expect(json.genericLabels.remittanceLinesTotalOne).toEqual(expect.stringMatching(/\S/));
    expect(json.genericLabels.remittanceLinesTotalOne).not.toBe(json.genericLabels.remittanceLinesTotal);
    expect(json.genericLabels.remittanceLinesTotal).toEqual(expect.stringMatching(/\{count\}/));
  });

  it('still shows the total on a processed remittance, without the trigger', async () => {
    renderPanel({ data: { ...PENDING, processed: true } });
    expect(await screen.findByTestId('remittance-lines-total')).toBeInTheDocument();
    expect(screen.getByTestId('remittance-lines-footer')).toBeInTheDocument();
    expect(screen.queryByTestId('action-select-due-items')).toBeNull();
  });

  it.each([
    ['processed as Y', { data: { ...PENDING, processed: 'Y' } }],
    ['no remittance type', { data: { ...PENDING, remittanceType: null } }],
    ['no financial account', { data: { ...PENDING, financialAccount: null } }],
    ['a read-only document', { isDocumentReadOnly: true }],
    ['a read-only window', { windowReadOnly: true }],
  ])('hides the trigger for %s but keeps the total', async (_label, props) => {
    renderPanel(props);
    expect(await screen.findByTestId('remittance-lines-total')).toBeInTheDocument();
    expect(screen.queryByTestId('action-select-due-items')).toBeNull();
  });

  it('takes the id from recordId when the data has none', async () => {
    renderPanel({ data: { ...PENDING, id: undefined }, recordId: 'rem-route' });
    await screen.findByTestId('remittance-lines-total');
    expect(mockApiFetch.mock.calls[0][0]).toMatch(/^\/lines\?parentId=rem-route&/);
  });

  it('renders nothing without lines', () => {
    const { container } = renderPanel({ lines: [] });
    expect(container).toBeEmptyDOMElement();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('renders nothing for an unsaved record (no id, no recordId)', () => {
    const { container } = renderPanel({ data: { ...PENDING, id: undefined } });
    expect(container).toBeEmptyDOMElement();
  });

  describe('adding invoices from a remittance that already has lines', () => {
    const trigger = () => screen.getByTestId('action-select-due-items');
    const succeed = () => fireEvent.click(screen.getByTestId('due-items-modal-success'));

    it('opens the picker for this remittance straight away when there is no save step', async () => {
      renderPanel();
      expect(screen.queryByTestId('due-items-modal')).toBeNull();
      fireEvent.click(trigger());
      const modal = screen.getByTestId('due-items-modal');
      expect(modal).toHaveAttribute('data-remittance-id', 'rem-1');
      expect(modal).toHaveAttribute('data-api', API);
      await screen.findByTestId('remittance-lines-total');
    });

    it('refreshes the remittance in place after a selection (record + readiness), without reloading', async () => {
      const refreshRecord = vi.fn();
      const recheck = vi.fn();
      const onRefresh = vi.fn();
      const unregister = [registerRecordRefresh('rem-1', refreshRecord), registerReadinessRecheck('rem-1', recheck)];
      try {
        renderPanel({ onRefresh });
        fireEvent.click(trigger());
        succeed();
        expect(refreshRecord).toHaveBeenCalledTimes(1);
        expect(recheck).toHaveBeenCalledTimes(1);
        // The registered refresh already re-reads the record: the slot's callback would be a second read.
        expect(onRefresh).not.toHaveBeenCalled();
        expect(reloadSpy).not.toHaveBeenCalled();
        expect(screen.queryByTestId('due-items-modal')).toBeNull();
        await screen.findByTestId('remittance-lines-total');
      } finally {
        unregister.forEach((off) => off());
      }
    });

    it('falls back to the slot onRefresh when no record refresh is registered for this remittance', async () => {
      const onRefresh = vi.fn();
      const otherRefresh = vi.fn();
      const off = registerRecordRefresh('rem-other', otherRefresh);
      try {
        renderPanel({ onRefresh });
        fireEvent.click(trigger());
        succeed();
        expect(onRefresh).toHaveBeenCalledTimes(1);
        expect(otherRefresh).not.toHaveBeenCalled();
        expect(reloadSpy).not.toHaveBeenCalled();
        expect(screen.queryByTestId('due-items-modal')).toBeNull();
        await screen.findByTestId('remittance-lines-total');
      } finally {
        off();
      }
    });

    it('awaits onSave before opening the picker', async () => {
      let finishSave;
      const onSave = vi.fn(() => new Promise((resolve) => { finishSave = resolve; }));
      renderPanel({ onSave });
      fireEvent.click(trigger());
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('due-items-modal')).toBeNull();

      await act(async () => { finishSave(true); });
      expect(screen.getByTestId('due-items-modal')).toBeInTheDocument();
      await screen.findByTestId('remittance-lines-total');
    });

    it('does not open the picker when saving fails', async () => {
      const onSave = vi.fn().mockResolvedValue(false);
      renderPanel({ onSave });
      await act(async () => { fireEvent.click(trigger()); });
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('due-items-modal')).toBeNull();
      await screen.findByTestId('remittance-lines-total');
    });

    it('ignores further clicks while the save is in flight, and accepts them again after a failed one', async () => {
      const resolvers = [];
      const onSave = vi.fn(() => new Promise((resolve) => { resolvers.push(resolve); }));
      renderPanel({ onSave });
      fireEvent.click(trigger());
      fireEvent.click(trigger());
      expect(onSave).toHaveBeenCalledTimes(1);

      await act(async () => { resolvers[0](false); });
      fireEvent.click(trigger());
      expect(onSave).toHaveBeenCalledTimes(2);
      await act(async () => { resolvers[1](true); });
      expect(screen.getByTestId('due-items-modal')).toBeInTheDocument();
      await screen.findByTestId('remittance-lines-total');
    });

    it('closes the picker without refreshing when it is dismissed', async () => {
      const onRefresh = vi.fn();
      renderPanel({ onRefresh });
      fireEvent.click(trigger());
      fireEvent.click(screen.getByTestId('due-items-modal-close'));
      expect(screen.queryByTestId('due-items-modal')).toBeNull();
      expect(onRefresh).not.toHaveBeenCalled();
      expect(reloadSpy).not.toHaveBeenCalled();
      await screen.findByTestId('remittance-lines-total');
    });
  });
});

// Deleting a line does not move the header's `updated`, the only thing «Antes de confirmar» re-reads on,
// so the panel (which sees the lines) re-runs the registered check when the set of line ids changes.
describe('RemittanceBottomPanel — readiness check follows the lines', () => {
  const [L1, L2] = LINES;
  const L3 = { id: 'l3', amount: 5, currency: 'EUR' };
  const unregister = [];
  let recheck;

  beforeEach(() => {
    recheck = vi.fn();
    unregister.push(registerReadinessRecheck('rem-1', recheck));
  });
  afterEach(() => { unregister.splice(0).forEach((off) => off()); });

  const panel = (lines, data = PENDING) => <RemittanceBottomPanel data={data} apiBaseUrl={API} lines={lines} />;
  async function mount(lines, data) {
    const view = render(panel(lines, data));
    await act(async () => {});
    return {
      update: async (next, nextData = data) => {
        view.rerender(panel(next, nextData));
        await act(async () => {});
      },
      container: view.container,
    };
  }

  it('does not check on the first mount, nor when the lines of the record arrive', async () => {
    await mount(LINES);
    expect(recheck).not.toHaveBeenCalled();

    const late = await mount([]);
    await late.update(LINES);
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each([
    ['one line is deleted', [L1, L2, L3], [L1, L3]],
    ['several lines are deleted at once', [L1, L2, L3], [L2]],
  ])('checks once when %s', async (_name, before, after) => {
    const view = await mount(before);
    await view.update(after);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it('checks when the last line is deleted, although the panel then renders nothing', async () => {
    const view = await mount([L1]);
    await view.update([]);
    expect(view.container).toBeEmptyDOMElement();
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the same lines are re-read (new array, edited amount)', [{ ...L2 }, { ...L1, amount: 1 }]],
    // Only the picker adds lines, and its own refresh already runs the check.
    ['lines are only added', [L1, L2, L3]],
  ])('does not check when %s', async (_name, next) => {
    const view = await mount(LINES);
    await view.update(next);
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each([
    ['with lines', [L3]],
    ['without lines', []],
  ])('does not check when switching to another record %s', async (_name, nextLines) => {
    const other = { ...PENDING, id: 'rem-2' };
    const otherRecheck = vi.fn();
    const view = await mount(LINES);
    unregister.push(registerReadinessRecheck('rem-2', otherRecheck));
    // The header switches first: the previous record's lines are still the ones handed over.
    await view.update(LINES, other);
    await view.update(nextLines, other);
    expect(recheck).not.toHaveBeenCalled();
    expect(otherRecheck).not.toHaveBeenCalled();
  });

  it('checks deletions of the new record after a switch', async () => {
    const other = { ...PENDING, id: 'rem-2' };
    const first = [L1];
    const view = await mount(first);
    const otherRecheck = vi.fn();
    unregister.push(registerReadinessRecheck('rem-2', otherRecheck));
    await view.update(first, other);
    await view.update([L2, L3], other);
    await view.update([], other);
    expect(otherRecheck).toHaveBeenCalledTimes(1);
  });

  it('does not take another record’s lines still on screen at mount as deleted ones', async () => {
    const view = await mount([{ id: 'stale-1' }]);
    await view.update(LINES);
    expect(recheck).not.toHaveBeenCalled();
  });
});

describe('RemittanceBottomPanel — static slots', () => {
  it('turns off the generic line totals (the panel draws its own)', () => {
    expect(RemittanceBottomPanel.showLineTotals).toBe(false);
  });

  it('exposes the lines empty state', () => {
    expect(typeof RemittanceBottomPanel.linesEmptyState).toBe('function');
  });
});

describe('RemittanceBottomPanel.linesEmptyState', () => {
  const baseProps = { data: PENDING, recordId: 'rem-1', apiBaseUrl: API, onRefresh: vi.fn() };

  it('offers no «add line» and explains where lines come from', () => {
    render(<EmptyState {...baseProps} />);
    const empty = screen.getByTestId('lines-empty-state');
    expect(empty).toHaveAttribute('data-can-add-line', 'false');
    expect(empty).toHaveAttribute('data-description', 'remittanceLinesEmptyDescription');
    expect(empty).toHaveAttribute('data-title', 'remittanceLinesEmptyTitle');
    // ETP-6516 (Figma): bare layout, no card or file icon.
    expect(empty).toHaveAttribute('data-appearance', 'figma');
  });

  it('shows the button on a pending remittance with type and account', () => {
    render(<EmptyState {...baseProps} />);
    expect(screen.getByTestId('action-select-due-items-empty-state')).toHaveTextContent('remittanceSelectFromInvoices');
  });

  it.each([
    ['processed', { ...PENDING, processed: true }],
    ['no remittance type', { ...PENDING, remittanceType: undefined }],
    ['no financial account', { ...PENDING, financialAccount: undefined }],
  ])('hides the button when %s', (_label, data) => {
    render(<EmptyState {...baseProps} data={data} />);
    expect(screen.getByTestId('lines-empty-state')).toBeInTheDocument();
    expect(screen.queryByTestId('action-select-due-items-empty-state')).toBeNull();
  });

  it('saves before opening and opens once the save succeeds', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<EmptyState {...baseProps} onSave={onSave} />);
    await act(async () => { fireEvent.click(screen.getByTestId('action-select-due-items-empty-state')); });
    expect(onSave).toHaveBeenCalledTimes(1);
    // An already saved, unedited remittance must not be saved again.
    // A failed save must not open the picker either: the refresh after importing would drop the edits.
    expect(onSave).toHaveBeenCalledWith('order', { skipSaveWhenClean: true, abortOnFailedSave: true });
    expect(screen.getByTestId('due-items-modal')).toHaveAttribute('data-remittance-id', 'rem-1');
  });

  it('does not open when the save fails', async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    render(<EmptyState {...baseProps} onSave={onSave} />);
    await act(async () => { fireEvent.click(screen.getByTestId('action-select-due-items-empty-state')); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('due-items-modal')).toBeNull();
  });

  it('opens straight away when there is no save step', () => {
    render(<EmptyState {...baseProps} />);
    fireEvent.click(screen.getByTestId('action-select-due-items-empty-state'));
    expect(screen.getByTestId('due-items-modal')).toBeInTheDocument();
  });

  it('a new remittance: saves first, then the picker re-opens on the saved record through forceOpen', async () => {
    const newData = { remittanceType: 'type-1', financialAccount: 'acc-1' };
    const onSave = vi.fn().mockResolvedValue(true);
    const { rerender } = render(<EmptyState data={newData} apiBaseUrl={API} onSave={onSave} />);
    await act(async () => { fireEvent.click(screen.getByTestId('action-select-due-items-empty-state')); });
    expect(onSave).toHaveBeenCalledTimes(1);
    // Still no id: there is nothing to open the picker on yet.
    expect(screen.queryByTestId('due-items-modal')).toBeNull();

    // The save remounts the detail on the record's route; DetailView asks to re-open.
    const onForceOpenHandled = vi.fn();
    rerender(
      <EmptyState
        data={{ ...newData, id: 'rem-new' }}
        apiBaseUrl={API}
        onSave={onSave}
        forceOpen
        onForceOpenHandled={onForceOpenHandled}
      />,
    );
    expect(screen.getByTestId('due-items-modal')).toHaveAttribute('data-remittance-id', 'rem-new');
    expect(onForceOpenHandled).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('re-reads the header and the lines (onRefresh) after a selection, without reloading the page', () => {
    const onRefresh = vi.fn();
    render(<EmptyState {...baseProps} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByTestId('action-select-due-items-empty-state'));
    fireEvent.click(screen.getByTestId('due-items-modal-success'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('due-items-modal')).toBeNull();
  });

  it('refreshes in place after the first import (record + readiness), not through onRefresh', () => {
    const refreshRecord = vi.fn();
    const recheck = vi.fn();
    const onRefresh = vi.fn();
    const unregister = [registerRecordRefresh('rem-1', refreshRecord), registerReadinessRecheck('rem-1', recheck)];
    try {
      render(<EmptyState {...baseProps} onRefresh={onRefresh} />);
      fireEvent.click(screen.getByTestId('action-select-due-items-empty-state'));
      fireEvent.click(screen.getByTestId('due-items-modal-success'));
      expect(refreshRecord).toHaveBeenCalledTimes(1);
      expect(recheck).toHaveBeenCalledTimes(1);
      expect(onRefresh).not.toHaveBeenCalled();
      expect(screen.queryByTestId('due-items-modal')).toBeNull();
    } finally {
      unregister.forEach((off) => off());
    }
  });

  it('saves once on a double click while the save is in flight', async () => {
    let finishSave;
    const onSave = vi.fn(() => new Promise((resolve) => { finishSave = resolve; }));
    render(<EmptyState {...baseProps} onSave={onSave} />);
    const button = screen.getByTestId('action-select-due-items-empty-state');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => { finishSave(true); });
    expect(screen.getByTestId('due-items-modal')).toBeInTheDocument();
  });

  it('without a registered record refresh, falls back to onRefresh and still re-runs the check', () => {
    const recheck = vi.fn();
    const onRefresh = vi.fn();
    const off = registerReadinessRecheck('rem-1', recheck);
    try {
      render(<EmptyState {...baseProps} onRefresh={onRefresh} />);
      fireEvent.click(screen.getByTestId('action-select-due-items-empty-state'));
      fireEvent.click(screen.getByTestId('due-items-modal-success'));
      expect(onRefresh).toHaveBeenCalledTimes(1);
      expect(recheck).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it('closes the picker on dismiss without refreshing', () => {
    const onRefresh = vi.fn();
    render(<EmptyState {...baseProps} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByTestId('action-select-due-items-empty-state'));
    fireEvent.click(screen.getByTestId('due-items-modal-close'));
    expect(screen.queryByTestId('due-items-modal')).toBeNull();
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
