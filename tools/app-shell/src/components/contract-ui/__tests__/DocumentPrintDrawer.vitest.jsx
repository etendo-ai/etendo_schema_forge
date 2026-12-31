// @covers tools/app-shell/src/components/contract-ui/DocumentPrintDrawer.jsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const translate = vi.hoisted(() => key => key);
vi.mock('@/i18n', () => ({
  useUI: () => translate,
}));

vi.mock('@/lib/useAnimatedOpen.js', () => ({
  useAnimatedOpen: (open) => ({ shouldRender: open, isClosing: false }),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from 'sonner';
import DocumentPrintDrawer, { printDocuments } from '../DocumentPrintDrawer.jsx';

describe('DocumentPrintDrawer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    URL.revokeObjectURL = vi.fn();
    toast.error.mockClear();
  });

  it('does not render when open is false', () => {
    const { container } = render(
      <DocumentPrintDrawer open={false} onClose={vi.fn()} windowName="purchase-order" documentIds={['d1']} token="tok" />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders when open is true', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('<html>Doc</html>'),
      json: () => Promise.resolve({}),
    });
    render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="purchase-order" documentIds={['d1']} token="tok" />,
    );
    expect(screen.getByText('documentPreview')).toBeInTheDocument();
  });

  it('shows navigation arrows when multiple documents', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('<html>Doc</html>'),
    });
    render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="sales-order" documentIds={['d1', 'd2', 'd3']} token="tok" />,
    );
    // 1 of 3 counter
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('does not show navigation for single document', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('<html>Doc</html>'),
    });
    render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="sales-order" documentIds={['d1']} token="tok" />,
    );
    expect(screen.queryByText('1 / 1')).not.toBeInTheDocument();
  });

  it('calls onClose when backdrop clicked', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('<html>Doc</html>'),
    });
    const onClose = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <DocumentPrintDrawer open={true} onClose={onClose} windowName="order" documentIds={['d1']} token="tok" />,
    );
    // Click the backdrop (first child div with fixed inset-0)
    const backdrop = container.querySelector('.fixed.inset-0');
    if (backdrop) await user.click(backdrop);
    expect(onClose).toHaveBeenCalled();
  });

  it('handles fetch error gracefully', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network'));
    render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
    );
    await waitFor(() => {
      expect(screen.getByText('Network')).toBeInTheDocument();
    });
  });

  it('shows the translated generic message for an HTTP error, never the server text (ETP-6783)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ error: "ENOENT: no such file, open '/app/artifacts/x/report-contract.json'" }),
    });
    render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
    );
    await waitFor(() => {
      expect(screen.getByText('actionFailed')).toBeInTheDocument();
    });
    expect(screen.queryByText(/ENOENT|artifacts/)).not.toBeInTheDocument();
  });

  it('renders with no token (skips fetch)', () => {
    const { container } = render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="" />,
    );
    expect(container.innerHTML).not.toBe('');
  });

  it('renders with empty documentIds', () => {
    const { container } = render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={[]} token="tok" />,
    );
    expect(container.innerHTML).not.toBe('');
  });

  it('does not render when windowName is empty', () => {
    const { container } = render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="" documentIds={['d1']} token="tok" />,
    );
    // reportId = 'print-' which is truthy, but still renders the drawer
    expect(container.innerHTML).not.toBe('');
  });

  it('shows download button', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('<html>Doc</html>'),
    });
    render(
      <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
    );
    expect(screen.getByText('download')).toBeInTheDocument();
  });

  // ETP-4728 — the report service failures on the Download button must surface via
  // toast, not fail silently (previously: no content-type/status check, no
  // user-visible feedback beyond a bare "PDF generation failed").
  describe('handleDownload — the report service error handling (ETP-4728)', () => {
    const mockFetchByUrl = (pdfResponse) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
        if (url.endsWith('/render') && JSON.parse(options.body).format === 'html') {
          return Promise.resolve({ ok: true, text: () => Promise.resolve('<html>Doc</html>') });
        }
        if (url.endsWith('/render') && JSON.parse(options.body).format === 'pdf') return pdfResponse();
        return Promise.resolve({ ok: true, text: () => Promise.resolve('') });
      });
    };

    it('toasts a service-unavailable message when the the report service fetch itself rejects (connection refused)', async () => {
      const user = userEvent.setup();
      mockFetchByUrl(() => Promise.reject(new TypeError('Failed to fetch')));
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
      );
      await waitFor(() => expect(screen.getByText('download')).toBeInTheDocument());
      await user.click(screen.getByText('download'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('reportServiceUnavailable'));
    });

    it('toasts a PDF-generation-failed message on a non-2xx the report service response', async () => {
      const user = userEvent.setup();
      mockFetchByUrl(() => Promise.resolve({ ok: false, status: 500, text: () => Promise.resolve('Internal Server Error') }));
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
      );
      await waitFor(() => expect(screen.getByText('download')).toBeInTheDocument());
      await user.click(screen.getByText('download'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('pdfGenerationFailed'));
    });

    it('toasts a PDF-generation-failed message when the report service returns a non-PDF body', async () => {
      const user = userEvent.setup();
      mockFetchByUrl(() => Promise.resolve({
        ok: true,
        headers: { get: (h) => (h === 'content-type' ? 'text/plain' : null) },
        text: () => Promise.resolve('not a pdf'),
      }));
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
      );
      await waitFor(() => expect(screen.getByText('download')).toBeInTheDocument());
      await user.click(screen.getByText('download'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('pdfGenerationFailed'));
    });

    it('downloads successfully when the report service returns a real PDF', async () => {
      const user = userEvent.setup();
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      URL.createObjectURL = vi.fn(() => 'blob:generated');
      URL.revokeObjectURL = vi.fn();
      mockFetchByUrl(() => Promise.resolve({
        ok: true,
        headers: { get: (h) => (h === 'content-type' ? 'application/pdf' : null) },
        blob: () => Promise.resolve(new Blob(['%PDF'])),
      }));
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
      );
      await waitFor(() => expect(screen.getByText('download')).toBeInTheDocument());
      await user.click(screen.getByText('download'));
      await waitFor(() => expect(clickSpy).toHaveBeenCalled());
      expect(toast.error).not.toHaveBeenCalled();
    });
  });

  // ETP-4728 (Hallazgo 2) — the drawer previously had no real print action,
  // only Download + a disabled "send by email" placeholder. This adds a
  // working print button for the document currently open in the drawer.
  describe('handlePrint — Imprimir button (ETP-4728 Hallazgo 2)', () => {
    it('shows a print button', () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('<html>Doc</html>'),
      });
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
      );
      expect(screen.getByText('print')).toBeInTheDocument();
    });

    it('opens a print window for the current document on click', async () => {
      const user = userEvent.setup();
      URL.createObjectURL = vi.fn(() => 'blob:generated');
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
      vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
        if (url.endsWith('/render') && JSON.parse(options.body).format === 'html') {
          return Promise.resolve({ ok: true, text: () => Promise.resolve('<html>Doc</html>') });
        }
        if (url.endsWith('/render') && JSON.parse(options.body).format === 'pdf') {
          return Promise.resolve({
            ok: true,
            headers: { get: (h) => (h === 'content-type' ? 'application/pdf' : null) },
            blob: () => Promise.resolve(new Blob(['%PDF'])),
          });
        }
        return Promise.resolve({ ok: true, text: () => Promise.resolve('') });
      });
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
      );
      await waitFor(() => expect(screen.getByText('print')).toBeInTheDocument());
      await user.click(screen.getByText('print'));
      await waitFor(() => expect(openSpy).toHaveBeenCalledWith('blob:generated', '_blank'));
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('toasts a service-unavailable message when the report service is unreachable', async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
        if (url.endsWith('/render') && JSON.parse(options.body).format === 'html') {
          return Promise.resolve({ ok: true, text: () => Promise.resolve('<html>Doc</html>') });
        }
        if (url.endsWith('/render') && JSON.parse(options.body).format === 'pdf') return Promise.reject(new TypeError('Failed to fetch'));
        return Promise.resolve({ ok: true, text: () => Promise.resolve('') });
      });
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={['d1']} token="tok" />,
      );
      await waitFor(() => expect(screen.getByText('print')).toBeInTheDocument());
      await user.click(screen.getByText('print'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('reportServiceUnavailable'));
    });

    it('does nothing when there is no current document', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
      render(
        <DocumentPrintDrawer open={true} onClose={vi.fn()} windowName="order" documentIds={[]} token="tok" />,
      );
      const printBtn = screen.getByText('print').closest('button');
      expect(printBtn).toBeDisabled();
      expect(openSpy).not.toHaveBeenCalled();
    });
  });
});

// ETP-4728 — printDocuments is a fire-and-forget onClick handler in ListView
// (never awaited/caught by its caller), so it must swallow its own failures
// and surface them via toast — otherwise they were unhandled promise
// rejections, invisible to the user.
describe('printDocuments (ETP-4728)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    URL.revokeObjectURL = vi.fn();
    toast.error.mockClear();
  });

  const mockFetchByUrl = (pdfResponse) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      if (url.endsWith('/render') && JSON.parse(options.body).format === 'html') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html>Doc</html>') });
      }
      if (url.endsWith('/render') && JSON.parse(options.body).format === 'pdf') return pdfResponse();
      return Promise.resolve({ ok: true, text: () => Promise.resolve('') });
    });
  };

  it('does nothing when token or documentIds are missing — inverted: the cookie carries the session', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 403 });
    await printDocuments('order', [], 'tok');
    await printDocuments('order', ['d1'], '');
    // ETP-4576 — inverted on purpose: under the cookie scheme the client holds no token,
    // so the request MUST still go out. The old expectation encoded the guard that made
    // this call silently disappear for every authenticated user.
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('toasts a service-unavailable message when the report service is unreachable, using the injected translator', async () => {
    mockFetchByUrl(() => Promise.reject(new TypeError('Failed to fetch')));
    const translate = vi.fn((key) => `t:${key}`);
    await printDocuments('order', ['d1'], 'tok', translate);
    expect(toast.error).toHaveBeenCalledWith('t:reportServiceUnavailable');
  });

  it('falls back to the raw key when no translator is injected', async () => {
    mockFetchByUrl(() => Promise.reject(new TypeError('Failed to fetch')));
    await printDocuments('order', ['d1'], 'tok');
    expect(toast.error).toHaveBeenCalledWith('reportServiceUnavailable');
  });

  it('submits one authorized batch by ID and excludes drafts before calling the server', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:batch');
    vi.spyOn(window, 'open').mockReturnValue(null);
    const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }));
    await printDocuments('payment-in', ['p1', { id: 'draft', documentStatus: 'DR' }, 'p2'], '');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe('/api/reports/print-payment-in/render');
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({ format: 'pdf', locale: expect.any(String), params: { documentIds: ['p1', 'p2'] } });
  });

  it('opens a print window on success', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:generated');
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    mockFetchByUrl(() => Promise.resolve({
      ok: true,
      headers: { get: (h) => (h === 'content-type' ? 'application/pdf' : null) },
      blob: () => Promise.resolve(new Blob(['%PDF'])),
    }));
    await printDocuments('order', ['d1'], 'tok');
    expect(openSpy).toHaveBeenCalledWith('blob:generated', '_blank');
    expect(toast.error).not.toHaveBeenCalled();
  });

  // ETP-4561 (sink inventory row 13): window.open only ever receives the app-created blob URL.
  it('opens only the app blob URL even when the document id is hostile', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:generated');
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    mockFetchByUrl(() => Promise.resolve({
      ok: true,
      headers: { get: (h) => (h === 'content-type' ? 'application/pdf' : null) },
      blob: () => Promise.resolve(new Blob(['%PDF'])),
    }));
    await printDocuments('order', ['javascript:alert(1)'], 'tok');
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith('blob:generated', '_blank');
  });
});
