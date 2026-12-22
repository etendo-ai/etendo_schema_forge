// @covers artifacts/return-material-receipt/custom/ReturnMaterialReceiptBottomPanel.jsx
// Regression tests for the return-material-receipt import-only lines pattern
// (ETP-4462). Lines can only be created by importing from a source shipment:
// decisions.json sets window.maxDetailLines = 0, so the generated page passes
// an always-false addLineGuard and DetailView forwards canAddLine={false} to
// this panel's custom empty state. The empty state must then:
//   - hide the manual "+ add lines" button (action-add-lines-empty-state)
//   - keep the "import from shipment" secondary button
//   - switch the description to the import-only key (linesImportOnlyFromShipment)
// Tests the live artifact copy (artifacts/return-material-receipt/custom/
// ReturnMaterialReceiptBottomPanel.jsx — the one the generated page imports)
// via the @generated alias. Harness mirrors GoodsReceiptBottomPanel.vitest.jsx.

// Mocks must come before imports (Vitest hoisting)

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useLabel: () => (key) => key,
}));

// Stub LinesBottomSection (heavy generic component) but keep the REAL shared
// LinesEmptyState so the canAddLine gating is exercised end-to-end through the
// panel's custom empty state.
vi.mock('@/components/contract-ui', async () => {
  const actualEmptyState = await vi.importActual('@/components/contract-ui/LinesEmptyState.jsx');
  return {
    LinesBottomSection: (props) => (
      <div
        data-testid="lines-bottom-section"
        data-show-totals={String(props.showTotals)}
        data-has-related={String(!!props.relatedDocuments)}
      />
    ),
    LinesEmptyState: actualEmptyState.default,
  };
});

vi.mock('@generated/return-material-receipt/custom/RelatedDocuments', () => ({
  default: () => <div data-testid="related-documents" />,
}));

// The import modal is heavy (fetch + ImportLinesModal). Stub it so we can
// assert it gets rendered with the right props.
vi.mock('@/windows/custom/return-material-receipt/ImportFromShipmentModal', () => ({
  default: (props) => (
    <div data-testid="mock-import-modal" data-target-id={props.targetId}>
      <button type="button" data-testid="mock-import-success" onClick={() => props.onSuccess()}>ok</button>
    </div>
  ),
}));

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ReturnMaterialReceiptBottomPanel from '@generated/return-material-receipt/custom/ReturnMaterialReceiptBottomPanel.jsx';

const ReturnReceiptLinesEmptyState = ReturnMaterialReceiptBottomPanel.linesEmptyState;

const DRAFT_WITH_BP = { id: 'REC-1', documentStatus: 'DR', businessPartner: 'BP-1' };

const BASE_PROPS = {
  data: DRAFT_WITH_BP,
  onAddLine: vi.fn(),
  recordId: 'REC-1',
  token: 'test-token',
  apiBaseUrl: '/sws/neo/return-material-receipt',
  onRefresh: vi.fn(),
};

describe('ReturnMaterialReceiptBottomPanel (default export / static slots)', () => {
  it('renders LinesBottomSection with showTotals=false and a relatedDocuments component', () => {
    render(<ReturnMaterialReceiptBottomPanel data={DRAFT_WITH_BP} />);
    const section = screen.getByTestId('lines-bottom-section');
    expect(section).toHaveAttribute('data-show-totals', 'false');
    expect(section).toHaveAttribute('data-has-related', 'true');
  });

  it('exposes linesEmptyState and detailExtraActions statics', () => {
    expect(ReturnMaterialReceiptBottomPanel.linesEmptyState).toBeTypeOf('function');
    expect(ReturnMaterialReceiptBottomPanel.detailExtraActions).toBeTruthy();
  });

  it('keeps line totals hidden', () => {
    expect(ReturnMaterialReceiptBottomPanel.showLineTotals).toBe(false);
  });

  // DetailView suppresses the whole add-line area for maxDetailLines:0 windows,
  // so once a draft has lines the panel itself must re-render the import
  // trigger above LinesBottomSection (gated on lines + draft + partner).
  describe('with-lines import trigger', () => {
    const LINES = [{ id: 'line-1' }];
    const baseProps = {
      recordId: 'REC-1',
      token: 'test-token',
      apiBaseUrl: '/sws/neo/return-material-receipt',
    };

    it('renders the import trigger when draft with a partner and lines exist', () => {
      render(<ReturnMaterialReceiptBottomPanel {...baseProps} data={DRAFT_WITH_BP} lines={LINES} />);
      expect(screen.getByText('importFromShipment')).toBeInTheDocument();
      // LinesBottomSection still renders below the trigger.
      expect(screen.getByTestId('lines-bottom-section')).toBeInTheDocument();
    });

    it('does NOT render the trigger when the header has no business partner', () => {
      render(
        <ReturnMaterialReceiptBottomPanel
          {...baseProps}
          data={{ id: 'REC-1', documentStatus: 'DR' }}
          lines={LINES}
        />
      );
      expect(screen.queryByText('importFromShipment')).not.toBeInTheDocument();
    });

    it('does NOT render the trigger when there are no lines (empty state owns the import CTA)', () => {
      render(<ReturnMaterialReceiptBottomPanel {...baseProps} data={DRAFT_WITH_BP} lines={[]} />);
      expect(screen.queryByText('importFromShipment')).not.toBeInTheDocument();
    });

    describe('importing from that trigger', () => {
      let reloadSpy;
      const originalLocation = window.location;

      beforeEach(() => {
        reloadSpy = vi.fn();
        Object.defineProperty(window, 'location', { configurable: true, writable: true, value: { ...originalLocation, reload: reloadSpy } });
      });

      afterEach(() => {
        Object.defineProperty(window, 'location', { configurable: true, writable: true, value: originalLocation });
      });

      const renderTrigger = (slotProps) => render(
        <ReturnMaterialReceiptBottomPanel {...baseProps} data={DRAFT_WITH_BP} lines={LINES} {...slotProps} />,
      );

      it('saves through the slot onSave, then refreshes through the slot onRefresh, without reloading', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn().mockResolvedValue(true);
        const onRefresh = vi.fn();
        renderTrigger({ onSave, onRefresh });

        await user.click(screen.getByText('importFromShipment'));
        expect(onSave).toHaveBeenCalledTimes(1);
        await user.click(await screen.findByTestId('mock-import-success'));

        expect(onRefresh).toHaveBeenCalledTimes(1);
        expect(reloadSpy).not.toHaveBeenCalled();
        expect(screen.queryByTestId('mock-import-modal')).not.toBeInTheDocument();
      });

      it('saves once on a double click while the save is in flight, and again after a failed one', async () => {
        const user = userEvent.setup();
        const resolvers = [];
        const onSave = vi.fn(() => new Promise((resolve) => { resolvers.push(resolve); }));
        renderTrigger({ onSave, onRefresh: vi.fn() });

        await user.dblClick(screen.getByText('importFromShipment'));
        expect(onSave).toHaveBeenCalledTimes(1);
        await act(async () => { resolvers[0](false); });
        await user.click(screen.getByText('importFromShipment'));
        expect(onSave).toHaveBeenCalledTimes(2);
        await act(async () => { resolvers[1](true); });
        expect(screen.getByTestId('mock-import-modal')).toBeInTheDocument();
      });

      it('does not open the import modal when saving fails', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn().mockResolvedValue(false);
        renderTrigger({ onSave, onRefresh: vi.fn() });

        await user.click(screen.getByText('importFromShipment'));

        expect(onSave).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('mock-import-modal')).not.toBeInTheDocument();
      });
    });

    it('does NOT render the trigger when the document is completed', () => {
      render(
        <ReturnMaterialReceiptBottomPanel
          {...baseProps}
          data={{ id: 'REC-1', documentStatus: 'CO', businessPartner: 'BP-1' }}
          lines={LINES}
        />
      );
      expect(screen.queryByText('importFromShipment')).not.toBeInTheDocument();
    });
  });
});

describe('ReturnReceiptLinesEmptyState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('default / canAddLine=true', () => {
    it('renders the manual add button, the import button, and the manual+import description', () => {
      render(<ReturnReceiptLinesEmptyState {...BASE_PROPS} />);
      expect(screen.getByTestId('action-add-lines-empty-state')).toBeInTheDocument();
      expect(screen.getByTestId('action-import-shipment-empty-state')).toBeInTheDocument();
      expect(screen.getByTestId('lines-empty-state-description'))
        .toHaveTextContent('addLinesManuallyOrImportFromShipment');
    });

    it('renders the same with an explicit canAddLine={true}', () => {
      render(<ReturnReceiptLinesEmptyState {...BASE_PROPS} canAddLine={true} />);
      expect(screen.getByTestId('action-add-lines-empty-state')).toBeInTheDocument();
      expect(screen.getByTestId('lines-empty-state-description'))
        .toHaveTextContent('addLinesManuallyOrImportFromShipment');
    });
  });

  describe('import-only / canAddLine=false', () => {
    it('hides the manual add button, shows the import-only description, keeps the import button', () => {
      render(<ReturnReceiptLinesEmptyState {...BASE_PROPS} canAddLine={false} />);
      expect(screen.queryByTestId('action-add-lines-empty-state')).not.toBeInTheDocument();
      expect(screen.getByTestId('lines-empty-state-description'))
        .toHaveTextContent('linesImportOnlyFromShipment');
      expect(screen.getByTestId('action-import-shipment-empty-state')).toBeInTheDocument();
    });

    it('opens ImportFromShipmentModal when import is clicked and onSave resolves truthy', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue(true);
      render(<ReturnReceiptLinesEmptyState {...BASE_PROPS} canAddLine={false} onSave={onSave} />);
      expect(screen.queryByTestId('mock-import-modal')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('action-import-shipment-empty-state'));

      expect(onSave).toHaveBeenCalledTimes(1);
      // A saved, unedited draft is not saved again; a failed save of the edits keeps the modal closed.
      expect(onSave).toHaveBeenCalledWith('order', { skipSaveWhenClean: true, abortOnFailedSave: true });
      const modal = await screen.findByTestId('mock-import-modal');
      expect(modal).toHaveAttribute('data-target-id', 'REC-1');
    });

    it('does NOT open the modal when onSave resolves falsy (save failed)', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue(false);
      render(<ReturnReceiptLinesEmptyState {...BASE_PROPS} canAddLine={false} onSave={onSave} />);

      await user.click(screen.getByTestId('action-import-shipment-empty-state'));

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('mock-import-modal')).not.toBeInTheDocument();
    });

    it('saves once on a double click while the save is in flight', async () => {
      const user = userEvent.setup();
      let finishSave;
      const onSave = vi.fn(() => new Promise((resolve) => { finishSave = resolve; }));
      render(<ReturnReceiptLinesEmptyState {...BASE_PROPS} canAddLine={false} onSave={onSave} />);

      await user.dblClick(screen.getByTestId('action-import-shipment-empty-state'));

      expect(onSave).toHaveBeenCalledTimes(1);
      await act(async () => { finishSave(true); });
      expect(screen.getByTestId('mock-import-modal')).toBeInTheDocument();
    });

    it('hides the import button when the header has no business partner yet', () => {
      render(
        <ReturnReceiptLinesEmptyState
          {...BASE_PROPS}
          canAddLine={false}
          data={{ id: 'REC-1', documentStatus: 'DR' }}
        />
      );
      expect(screen.queryByTestId('action-import-shipment-empty-state')).not.toBeInTheDocument();
      expect(screen.queryByTestId('action-add-lines-empty-state')).not.toBeInTheDocument();
    });
  });
});

describe('ReturnMaterialReceiptBottomPanel.lineMenuActions', () => {
  it('returns [] when the document is not draft', () => {
    const items = ReturnMaterialReceiptBottomPanel.lineMenuActions({
      data: { documentStatus: 'CO', businessPartner: 'BP-1' },
      importRef: { current: {} },
    });
    expect(items).toEqual([]);
  });

  it('returns [] when there is no business partner', () => {
    const items = ReturnMaterialReceiptBottomPanel.lineMenuActions({
      data: { documentStatus: 'DR' },
      importRef: { current: {} },
    });
    expect(items).toEqual([]);
  });

  it('returns the import-shipment item wired to the imperative handle when draft with a partner', () => {
    const openImportModal = vi.fn();
    const items = ReturnMaterialReceiptBottomPanel.lineMenuActions({
      data: DRAFT_WITH_BP,
      importRef: { current: { openImportModal } },
    });
    expect(items.map((i) => i.key)).toEqual(['import-shipment']);
    items[0].onClick();
    expect(openImportModal).toHaveBeenCalled();
  });
});
