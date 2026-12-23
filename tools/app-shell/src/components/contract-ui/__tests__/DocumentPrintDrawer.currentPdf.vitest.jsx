// @covers tools/app-shell/src/components/contract-ui/DocumentPrintDrawer.jsx
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DocumentPrintDrawer, { printDocuments } from '../DocumentPrintDrawer.jsx';

const { translate, buildPdf, legacy } = vi.hoisted(() => ({
  translate: key => key, buildPdf: vi.fn(), legacy: vi.fn(),
}));
vi.mock('@/i18n', () => ({ useUI: () => translate }));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => legacy }));
vi.mock('@/windows/custom/shared/documentPdfRegistry.js', () => ({
  hasClientPdf: spec => spec === 'sales-order', buildClientPdfBlob: buildPdf,
}));
vi.mock('@/lib/useAnimatedOpen.js', () => ({
  useAnimatedOpen: open => ({ shouldRender: open, isClosing: false }),
}));

function deferPdf() {
  let resolve;
  let reject;
  buildPdf.mockReturnValueOnce(new Promise((yes, no) => { resolve = yes; reject = no; }));
  return { resolve, reject };
}

const drawer = (ids, open = true) => (
  <DocumentPrintDrawer open={open} onClose={vi.fn()} windowName="sales-order" documentIds={ids} />
);

function expectUnavailable() {
  expect(screen.getByText('download')).toBeDisabled();
  expect(screen.getByText('print')).toBeDisabled();
}

describe('Registered document PDF ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    buildPdf.mockReset();
    URL.createObjectURL = vi.fn(blob => 'blob:' + blob.id);
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it('blocks both actions until the displayed PDF is ready and never uses the legacy report', async () => {
    const user = userEvent.setup();
    const pending = deferPdf();
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const popup = vi.spyOn(window, 'open').mockReturnValue(null);
    render(drawer(['orderA']));
    expectUnavailable();
    await user.click(screen.getByText('download'));
    expect(legacy).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ id: 'orderA' }));
    expect(screen.getByTitle('Document Print').src).toContain('blob:orderA');
    await user.click(screen.getByText('download'));
    expect(download.mock.instances[0].href).toBe('blob:orderA');
    expect(download.mock.instances[0].download).toBe('sales-order-orderA.pdf');
    await user.click(screen.getByText('print'));
    expect(popup).toHaveBeenCalledWith('blob:orderA', '_blank');
    expect(buildPdf).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveBeenCalled();
  });

  it('ignores a late previous result during paging and releases the old URL on failure', async () => {
    const user = userEvent.setup();
    const first = deferPdf();
    const next = deferPdf();
    const retry = deferPdf();
    render(drawer(['orderA', 'orderB']));
    await user.click(screen.getByTestId('ChevronRight__8d2ae7'));
    await act(async () => next.resolve({ id: 'orderB' }));
    await act(async () => first.resolve({ id: 'orderA' }));
    expect(screen.getByTitle('Document Print').src).toContain('blob:orderB');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId('ChevronLeft__8d2ae7'));
    expectUnavailable();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:orderB');
    await act(async () => retry.reject(new Error('Render failed')));
    expect(screen.getByText('Render failed')).toBeInTheDocument();
    expect(screen.getByTitle('Document Print').src).not.toContain('blob:orderB');
    expectUnavailable();
    expect(legacy).not.toHaveBeenCalled();
  });

  it('clears the current PDF on close and ignores late errors after reopening the same record', async () => {
    const ready = deferPdf();
    const stale = deferPdf();
    const current = deferPdf();
    const { rerender } = render(drawer(['one']));
    await act(async () => ready.resolve({ id: 'one' }));
    rerender(drawer(['one'], false));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:one');
    rerender(drawer(['one']));
    expectUnavailable();
    rerender(drawer(['one'], false));
    rerender(drawer(['one']));
    await act(async () => current.resolve({ id: 'fresh' }));
    await act(async () => stale.reject(new Error('Old request failed')));
    expect(screen.getByTitle('Document Print').src).toContain('blob:fresh');
    expect(screen.queryByText('Old request failed')).toBeNull();
    expect(screen.getByText('download')).toBeEnabled();
  });

  it('releases the bulk PDF immediately when the popup is blocked', async () => {
    buildPdf.mockResolvedValueOnce({ id: 'batch' });
    vi.spyOn(window, 'open').mockReturnValue(null);
    await printDocuments('sales-order', ['one', 'two']);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:batch');
  });

  it('releases a temporary PDF when the native viewer sends no events', async () => {
    vi.useFakeTimers();
    try {
      buildPdf.mockResolvedValueOnce({ id: 'batch' });
      vi.spyOn(window, 'open').mockReturnValue({ print: vi.fn() });
      await printDocuments('sales-order', ['one', 'two']);
      vi.advanceTimersByTime(60_000);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:batch');
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the bulk PDF for the popup and releases it after printing', async () => {
    const popup = { print: vi.fn() };
    buildPdf.mockResolvedValueOnce({ id: 'batch' });
    vi.spyOn(window, 'open').mockReturnValue(popup);
    await printDocuments('sales-order', ['one', 'two']);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    popup.onload();
    expect(popup.print).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:batch');
  });
});
