// @covers tools/app-shell/src/components/contract-ui/SendDocumentModal.jsx
// Both the HTML preview and the PDF use the authenticated report service and timeout: 0.
// The real client performs every request; only its options are recorded
// (see `@/test/recordApiFetch.js`).
import { allIconsAs } from '@/test/iconMock.js';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  registerErrorTranslator, resetErrorTranslatorForTests,
} from '@etendo-ai/app-shell-core/auth';

const TRANSLATED = 'No se pudo completar la acción. Intenta nuevamente.';

vi.mock('@/i18n', () => ({
  useUI: () => (key, params) => {
    if (key === 'networkErrorRetry' || key === 'reportServiceUnavailable') return 'No se pudo completar la acción. Intenta nuevamente.';
    return params ? `${key}:${JSON.stringify(params)}` : key;
  },
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@phosphor-icons/react', async importOriginal => allIconsAs(() => null, importOriginal));

// A PDF blob is previewed through the react-pdf viewer (ETP-5598); pdfjs cannot run in jsdom.
vi.mock('@/windows/custom/shared/PdfViewer.jsx', () => ({
  default: ({ url }) => <div data-testid="pdf-viewer" data-url={url} />,
}));

vi.mock('@/auth/useApiFetch.js', async (importOriginal) => {
  const { wrapUseApiFetchModule } = await import('@/test/recordApiFetch.js');
  return wrapUseApiFetchModule(await importOriginal());
});

import { toast } from 'sonner';
import { apiFetchCallsTo, resetApiFetchCalls } from '@/test/recordApiFetch.js';
import SendDocumentModal from '../SendDocumentModal.jsx';

// No pdfBlobUrl, and a window without a client-side PDF builder ('order' is not in
// documentPdfRegistry): the modal has to render the preview itself through the report service.
const BASE = {
  documentType: 'Invoice',
  documentNo: 'INV-001',
  bpName: 'ACME',
  bpEmail: 'user@domain.com',
  documentId: 'doc-1',
  windowName: 'order',
  token: 'tok',
  onClose: vi.fn(),
  allowEmail: true,
  pdfBlobUrl: null,
  pdfBlobLoading: false,
  cachePreviewBeforeSend: false,
};

function stubFetch({ pdf } = {}) {
  global.fetch = vi.fn((url, opts) => {
    const u = String(url);
    if (u.includes('/render') && JSON.parse(opts.body).format === 'html') {
      return Promise.resolve({ ok: true, status: 200, text: async () => '<html>Doc</html>', json: async () => ({}) });
    }
    if (u.includes('/render') && JSON.parse(opts.body).format === 'pdf') {
      return pdf ? pdf() : Promise.resolve(new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }));
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ response: { data: [] } }) });
  });
}

describe('SendDocumentModal — render timeout opt-out and pdf network failure (ETP-5424)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetApiFetchCalls();
    registerErrorTranslator((key) => (key === 'networkErrorRetry' ? TRANSLATED : key));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    resetErrorTranslatorForTests();
    vi.restoreAllMocks();
  });

  it('the preview render passes timeout: 0', async () => {
    stubFetch();
    render(<SendDocumentModal {...BASE} />);

    await waitFor(() => expect(apiFetchCallsTo('/render').length).toBeGreaterThanOrEqual(1));
    expect(apiFetchCallsTo('/render')[0].options.timeout).toBe(0);
  });

  it('the render behind Download PDF passes timeout: 0', async () => {
    const user = userEvent.setup();
    stubFetch();
    render(<SendDocumentModal {...BASE} />);
    await waitFor(() => expect(apiFetchCallsTo('/render').length).toBe(1));

    await user.click(screen.getByText('downloadPdf'));

    await waitFor(() => expect(apiFetchCallsTo('/render').length).toBe(2));
    expect(apiFetchCallsTo('/render')[1].options.timeout).toBe(0);
  });

  it('a dropped connection on the PDF download shows the translated retry text', async () => {
    const user = userEvent.setup();
    stubFetch({ pdf: () => Promise.reject(new TypeError('Failed to fetch')) });
    render(<SendDocumentModal {...BASE} />);
    await waitFor(() => expect(apiFetchCallsTo('/render').length).toBe(1));

    await user.click(screen.getByText('downloadPdf'));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith(TRANSLATED);
    for (const [msg] of vi.mocked(toast.error).mock.calls) {
      expect(String(msg)).not.toMatch(/Failed to fetch/);
    }
  });
});
