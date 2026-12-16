// @covers tools/app-shell/src/windows/custom/fiscal-monitor/FiscalMonitorPage.jsx
// @covers tools/app-shell/src/windows/custom/fiscal-monitor/FiscalMonitorPage.jsx
// Vitest render tests for FiscalMonitorPage

const stableApiFetch = vi.fn(() => Promise.resolve({ ok: true, json: async () => ({ response: { data: [] } }) }));

vi.mock('@/i18n', () => ({ useUI: () => (key) => key, getStoredLocale: () => 'en_US' }));
// ETP-5395 Fix 3 follow-up: FiscalMonitorPage is now gated by useWindowAccess — default to
// 'full' so this suite keeps exercising the window as before (mirrors financial-account's own
// ETP-4658 test convention). Mutable so a dedicated test can flip it to 'none'.
let currentWindowAccessTier = 'full';
const useWindowAccessSpy = vi.fn();
let currentDebugMode = false;
vi.mock('@/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ selectedOrg: { id: 'org-1', name: 'TestOrg' } }),
  useWindowAccess: (id) => { useWindowAccessSpy(id); return currentWindowAccessTier; },
  WindowAccessGuard: ({ windowId }) => <div data-testid="window-access-guard" data-window-id={windowId} />,
}));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => stableApiFetch }));
vi.mock('@/components/related-documents/helpers.js', async (importOriginal) => ({ ...(await importOriginal()), neoBase: (u) => u }));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: vi.fn() }));
const navigateMock = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigateMock }));
vi.mock('../../fiscal-config/useCertExpiry.js', () => ({
  useCertExpiry: () => ({ daysLeft: null }),
}));
vi.mock('../../fiscal-config/CertExpiryBanner.jsx', () => ({
  default: () => null,
}));
vi.mock('../useFiscalMonitor.js', () => ({
  useFiscalMonitor: () => ({
    loading: false,
    error: null,
    profile: 'sii',
    kpis: { sii: { issued: 2, received: 1, issuedPrevious: 0, receivedPrevious: 0 } },
    siiParentId: 'parent-1',
    tbaiValidationResults: [{ tbaiSyncinvoiceID: 't1', codigo: '5040', descripcion: 'mock reason' }],
    refetch: vi.fn(),
  }),
  SII_SPEC: 'sii-monitor',
  SII_EMITIDAS_ENTITY: 'a',
  SII_RECIBIDAS_ENTITY: 'b',
  SII_EMITIDAS_ANT_ENTITY: 'c',
  SII_RECIBIDAS_ANT_ENTITY: 'd',
  VF_SPEC: 'vf',
  VF_ACEPTADAS_ENTITY: 'e',
  VF_PARCIAL_ENTITY: 'f',
  VF_RECHAZADAS_ENTITY: 'g',
  VF_INVALIDAS_ENTITY: 'h',
  TBAI_SPEC: 'tbai',
  TBAI_ENTITY: 'i',
}));
vi.mock('../useDebugMode.js', () => ({
  useDebugMode: () => currentDebugMode,
}));
vi.mock('../fiscalMonitor.utils.js', () => ({
  computeKpis: () => ({}),
}));
vi.mock('../fiscalMonitorMockData.js', () => ({
  MOCK_MONITOR_DATA: {},
  MOCK_SII_ROWS: [],
  MOCK_TBAI_ROWS: [],
  MOCK_VF_ROWS: [],
  MOCK_TBAI_VALIDATION_RESULTS: [],
}));
vi.mock('../SiiMonitorSection.jsx', () => ({
  default: (props) => (
    <div data-testid="sii-section" data-parent={props.parentId}>
      <button
        data-testid="sii-open-invoice"
        onClick={() => props.onInvoiceOpen?.('inv-1', 'sales-invoice')}
      >
        open
      </button>
    </div>
  ),
}));
vi.mock('../TbaiMonitorSection.jsx', () => ({
  default: () => <div data-testid="tbai-section" />,
}));
vi.mock('../VerifactuMonitorSection.jsx', () => ({
  default: () => <div data-testid="verifactu-section" />,
}));
vi.mock('../FiscalMonitorDebugPanel.jsx', () => ({
  default: ({ onProfileChange }) => (
    <button data-testid="debug-panel" onClick={() => onProfileChange('tbai')} />
  ),
}));
// The stub must exercise onEdit: an inert stub is exactly why ETP-5027
// (frozen page on "Edit") went unnoticed.
vi.mock('../../shared/InvoicePreviewModal.jsx', () => ({
  default: (props) => (
    <div data-testid="invoice-preview" data-related-spec={props.relatedDocs?.spec ?? 'none'}>
      <button data-testid="invoice-preview-edit" onClick={() => props.onEdit?.('inv-1')}>
        Edit
      </button>
    </div>
  ),
}));
vi.mock('../../shared/PdfViewer.jsx', () => ({
  default: () => <div data-testid="pdf-viewer" />,
}));
vi.mock('react-pdf', () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock('../ContactDetailModal.jsx', () => ({
  default: () => <div data-testid="contact-detail" />,
}));
vi.mock('../fiscal-monitor.css', () => ({}));

import { render, screen, waitFor, act } from '@testing-library/react';
import FiscalMonitorPage from '../FiscalMonitorPage.jsx';

const baseProps = {
  token: 'test-token',
  apiBaseUrl: '/sws/neo/fiscal-monitor',
};

describe('FiscalMonitorPage', () => {
  beforeEach(() => {
    currentWindowAccessTier = 'full';
    currentDebugMode = false;
    useWindowAccessSpy.mockClear();
  });

  // ETP-4802 — the guard reads the GO feature, so a fiscal-monitor GO Access row takes effect.
  it('checks the fiscal-monitor GO feature, blocks on none and shows the page on read-only', async () => {
    currentWindowAccessTier = 'none';
    const { unmount } = render(<FiscalMonitorPage {...baseProps} />);
    expect(useWindowAccessSpy).toHaveBeenCalledWith('fiscal-monitor');
    expect(screen.getByTestId('window-access-guard').getAttribute('data-window-id'))
      .toBe('fiscal-monitor');
    unmount();

    currentWindowAccessTier = 'read-only';
    render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => expect(screen.getByTestId('sii-section')).toBeInTheDocument());
    expect(screen.queryByTestId('window-access-guard')).toBeNull();
  });

  it('keeps the page when the debug profile override is active even with tier none', async () => {
    currentDebugMode = true;
    const { rerender } = render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => expect(screen.getByTestId('sii-section')).toBeInTheDocument());
    await act(async () => { screen.getByTestId('debug-panel').click(); });
    currentWindowAccessTier = 'none';
    rerender(<FiscalMonitorPage {...baseProps} />);
    expect(screen.queryByTestId('window-access-guard')).toBeNull();
  });

  // ETP-5395 Fix 3 follow-up — before this fix, a 'none' tier still fired the fetch (via
  // useFiscalMonitor.js's shared fetchAllRows()), got a real backend 403, and rendered it
  // raw under a generic "errorTitle" heading with no way to retry that could ever help.
  it('renders WindowAccessGuard instead of the sections when the access tier is none', async () => {
    currentWindowAccessTier = 'none';
    render(<FiscalMonitorPage {...baseProps} />);
    expect(screen.getByTestId('window-access-guard')).toBeInTheDocument();
    expect(screen.queryByTestId('sii-section')).not.toBeInTheDocument();
  });

  it('renders SII section for sii profile', async () => {
    render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByTestId('sii-section')).toBeInTheDocument();
    });
  });

  it('does not render debug panel when debug mode is off', async () => {
    render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByTestId('sii-section')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('debug-panel')).toBeNull();
  });

  it('does not render tbai or verifactu sections for sii profile', async () => {
    render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByTestId('sii-section')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('tbai-section')).toBeNull();
    expect(screen.queryByTestId('verifactu-section')).toBeNull();
  });

  it('passes siiParentId to SiiMonitorSection', async () => {
    render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByTestId('sii-section')).toBeInTheDocument();
    });
    expect(screen.getByTestId('sii-section').getAttribute('data-parent')).toBe('parent-1');
  });
});

describe('FiscalMonitorPage invoice preview edit', () => {
  beforeEach(() => {
    navigateMock.mockClear();
    stableApiFetch.mockImplementation(() => Promise.resolve({
      ok: true,
      json: async () => ({ response: { data: [{ id: 'inv-1' }] } }),
    }));
  });

  afterEach(() => {
    stableApiFetch.mockImplementation(() => Promise.resolve({
      ok: true,
      json: async () => ({ response: { data: [] } }),
    }));
  });

  // ETP-5539 — when the id only resolves as a purchase invoice (the sales lookup is not ok),
  // the preview must get the purchase-invoice definition, not null.
  it('gives a purchase invoice preview the purchase-invoice related-documents definition', async () => {
    stableApiFetch.mockImplementation((url) => Promise.resolve(
      String(url).startsWith('/sales-invoice/')
        ? { ok: false, json: async () => ({}) }
        : { ok: true, json: async () => ({ response: { data: [{ id: 'inv-1' }] } }) },
    ));
    render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByTestId('sii-section')).toBeInTheDocument();
    });

    await act(async () => {
      screen.getByTestId('sii-open-invoice').click();
    });
    await waitFor(() => {
      expect(screen.getByTestId('invoice-preview')).toHaveAttribute('data-related-spec', 'purchase-invoice');
    });
  });

  it('navigates to the invoice detail and unmounts the modal on edit', async () => {
    render(<FiscalMonitorPage {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByTestId('sii-section')).toBeInTheDocument();
    });

    await act(async () => {
      screen.getByTestId('sii-open-invoice').click();
    });
    await waitFor(() => {
      expect(screen.getByTestId('invoice-preview')).toBeInTheDocument();
    });
    // ETP-5527 — a sales invoice preview gets the shared sales-invoice definition.
    expect(screen.getByTestId('invoice-preview')).toHaveAttribute('data-related-spec', 'sales-invoice');

    await act(async () => {
      screen.getByTestId('invoice-preview-edit').click();
    });

    expect(navigateMock).toHaveBeenCalledWith('/sales-invoice/inv-1');
    await waitFor(() => {
      expect(screen.queryByTestId('invoice-preview')).toBeNull();
    });
  });
});
