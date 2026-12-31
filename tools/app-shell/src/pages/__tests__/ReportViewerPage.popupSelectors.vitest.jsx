// @covers tools/app-shell/src/components/reports/PopupMultiSelector.jsx
// @covers tools/app-shell/src/pages/ReportViewerPage.jsx
// Coverage-recovery suite (ETP-4346 batch 2): targets the uncovered popup-style
// selectors in ReportViewerPage.jsx — SelectorPopup (popup-single inputStyle),
// PopupMultiSelector (popup inputStyle), the default inline SearchInput dropdown
// path (non-drawer, non-warehouse-arrow), and the cross-frame postMessage /
// print / auto-default-loading branches of ReportViewer that the existing
// suites (ReportViewerPage.vitest.jsx, ReportViewerPage.helpers.vitest.jsx)
// do not exercise.

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { assertAllActionsDisabledWhileRequiredEmpty } from './reportViewerTestHelpers';

// jsdom does not implement IntersectionObserver — SelectorPopup's infinite
// scroll sentinel needs a stub so the component can mount.
globalThis.IntersectionObserver = class IntersectionObserver {
  constructor() {}
  observe() {}
  unobserve() {}
  disconnect() {}
};

let mockSearchParams = new URLSearchParams({ report: 'report-1' });
const mockSetSearchParams = vi.fn();

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [mockSearchParams, mockSetSearchParams],
}));

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));

// ETP-5116 — ReportViewerPage now gates the finance category behind
// useWindowAccess()/WindowAccessGuard; defaults to 'full' so the existing
// suite's finance-category renders are unaffected.
vi.mock('@/auth/AuthContext.jsx', () => ({
  useAuth: () => ({
    token: 'test-token',
    selectedRole: { orgList: [] },
    selectedOrg: { id: 'org1' },
  }),
  useWindowAccess: () => 'full',
  WindowAccessGuard: (props) => (
    <div data-testid="window-access-guard" data-window-id={props.windowId} />
  ),
}));

// ETP-5402 QA follow-up — ReportViewerPage now filters its gallery/selected report against the
// caller's own per-report access map (fetchMyReportAccess()); full access to every catalog id
// keeps this file's existing fixtures (report-journal-entries and friends) visible, matching the
// `useWindowAccess: () => 'full'` mock above.
vi.mock('@/lib/rolesApi.js', () => ({
  fetchMyReportAccess: () => Promise.resolve({
    reportAccess: {
      'tax-report': 'full',
      'aging-receivable': 'full',
      'aging-payable': 'full',
      'balance-sheet': 'full',
      'profit-loss': 'full',
      'report-general-ledger': 'full',
      'report-journal-entries': 'full',
      'report-trial-balance': 'full',
      'inventory-stock-report': 'full',
    },
  }),
}));

vi.mock('@/components/layout/PageMetaContext', () => ({
  useSetPageMeta: vi.fn(),
}));

vi.mock('@/components/layout/FavoritesContext', () => ({
  useFavorites: () => ({
    toggleFavorite: vi.fn(),
    isFavorite: () => false,
  }),
}));

// Exposes what the product filter hands the drawer (ETP-5948); it renders whether open or not.
vi.mock('@/components/contract-ui/ProductSearchDrawer.jsx', () => ({
  default: (props) => (
    <div
      data-testid="product-drawer-props"
      data-value={props.value ?? ''}
      data-selected-ids={(props.selectedIds ?? []).join(',')}
    />
  ),
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }) => <button {...props}>{children}</button>,
}));
vi.mock('@/components/ui/date-field', () => ({
  DateField: () => <input type="date" data-testid="date-field" />,
}));
vi.mock('@/components/ui/dialog', () => ({
  // The close button carries no text content on purpose — the existing suites
  // query dialog contents by visible text, so an extra labelled control would
  // change their results. It exists solely so a test can drive the real
  // onOpenChange(false) path that the production Dialog owns.
  Dialog: ({ children, open, onOpenChange }) => (open ? (
    <div data-testid="dialog">
      <button type="button" data-testid="dialog-close" onClick={() => onOpenChange?.(false)} />
      {children}
    </div>
  ) : null),
  DialogContent: ({ children, className, 'data-testid': testId }) => (
    <div className={className} data-testid={testId}>{children}</div>
  ),
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h2>{children}</h2>,
  DialogFooter: ({ children }) => <div>{children}</div>,
}));

import ReportViewerPage, { PopupMultiSelector } from '../ReportViewerPage.jsx';

const BASE_REPORT = {
  id: 'report-1',
  title: { en_US: 'Report With Selectors' },
  type: 'listing',
  category: 'finance',
  outputs: ['pdf'],
};

function makeReportsListResponse(report) {
  return {
    ok: true,
    json: () => Promise.resolve([report]),
  };
}

function makeSelectorResponse(items, extra = {}) {
  return {
    ok: true,
    json: () => Promise.resolve({ items, ...extra }),
  };
}

describe('ReportViewerPage — popup-single selector (SelectorPopup)', () => {
  const POPUP_REPORT = {
    ...BASE_REPORT,
    parameters: [
      {
        name: 'acctId',
        type: 'search',
        selector: 'account',
        inputStyle: 'popup-single',
        label: { en_US: 'Account' },
        section: 'primary',
      },
    ],
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens the popup, loads options, and selects one', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_REPORT));
      if (typeof url === 'string' && url.includes('/sws/report-selectors/account')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'a1', name: 'Cash' }, { id: 'a2', name: 'Bank' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());

    // Opens the button which triggers the popup with the placeholder button text
    await user.click(screen.getByText('selectPlaceholder'));

    // The popup shows a search input and, once fetch resolves, the option list
    await waitFor(() => {
      expect(screen.getByText('Cash')).toBeInTheDocument();
      expect(screen.getByText('Bank')).toBeInTheDocument();
    });

    await user.click(screen.getByText('Cash'));

    // After selecting, the popup (with its option list) closes and the
    // selector button now shows "Cash" as its own display value instead.
    await waitFor(() => {
      expect(screen.queryByText('noResults')).not.toBeInTheDocument();
      expect(screen.getByText('Cash')).toBeInTheDocument();
    });
    // Only one "Cash" node remains — the popup list item is gone.
    expect(screen.getAllByText('Cash')).toHaveLength(1);
  });

  // ETP-6103 — the real loader must pass the walk's page size through, or every report popup
  // still walks 30 rows at a time behind the hold.
  it('asks the report selector for 100 rows when the popup opens on a committed value', async () => {
    const user = userEvent.setup();
    mockSearchParams = new URLSearchParams({ report: 'report-1', acctId: 'a2', _display_acctId: 'Bank' });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_REPORT));
      return Promise.resolve(makeSelectorResponse([{ id: 'a1', name: 'Cash' }, { id: 'a2', name: 'Bank' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());
    await user.click(screen.getByText('Bank'));

    await waitFor(() => expect(globalThis.fetch.mock.calls.some(([u]) => String(u).includes('/sws/report-selectors/account'))).toBe(true));
    const url = globalThis.fetch.mock.calls.map(([u]) => String(u)).find((u) => u.includes('/sws/report-selectors/account'));
    expect(url).toContain('limit=100');
    expect(url).toContain('offset=0');
  });

  it('shows noResults when the popup search returns nothing', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_REPORT));
      if (typeof url === 'string' && url.includes('/sws/report-selectors/account')) {
        return Promise.resolve(makeSelectorResponse([]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());
    await user.click(screen.getByText('selectPlaceholder'));

    await waitFor(() => {
      expect(screen.getByText('noResults')).toBeInTheDocument();
    });
  });

  it('closes the popup via the X button without selecting', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_REPORT));
      return Promise.resolve(makeSelectorResponse([{ id: 'a1', name: 'Cash' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());
    await user.click(screen.getByText('selectPlaceholder'));

    await waitFor(() => expect(screen.getByText('Cash')).toBeInTheDocument());

    // The popup is the shared SearchPopup (a Dialog): close it through the Dialog's own
    // onOpenChange(false) path, the one its X button and Escape drive.
    const popupDialog = screen.getByTestId('report-selector-popup').closest('[data-testid="dialog"]');
    await user.click(within(popupDialog).getByTestId('dialog-close'));

    await waitFor(() => {
      expect(screen.queryByText('Cash')).not.toBeInTheDocument();
    });
  });

  it('clears a previously selected popup-single value', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_REPORT));
      return Promise.resolve(makeSelectorResponse([{ id: 'a1', name: 'Cash' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());
    await user.click(screen.getByText('selectPlaceholder'));
    await waitFor(() => expect(screen.getByText('Cash')).toBeInTheDocument());
    await user.click(screen.getByText('Cash'));

    await waitFor(() => {
      // The clear (X) button next to the display value appears once a value is set
      const clearButtons = screen.getAllByTestId('X__3c998a');
      expect(clearButtons.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('filters popup options by typing a search query', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_REPORT));
      if (typeof url === 'string' && url.includes('q=Ban')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'a2', name: 'Bank' }]));
      }
      return Promise.resolve(makeSelectorResponse([{ id: 'a1', name: 'Cash' }, { id: 'a2', name: 'Bank' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());
    await user.click(screen.getByText('selectPlaceholder'));
    await waitFor(() => expect(screen.getByText('Cash')).toBeInTheDocument());

    const searchInputs = screen.getAllByPlaceholderText('Search...');
    await user.type(searchInputs[0], 'Ban');

    await waitFor(() => {
      expect(screen.getByText('Bank')).toBeInTheDocument();
    });
  });

  it('disables every report action while a required popup-single param is empty', async () => {
    const reqReport = {
      ...BASE_REPORT,
      parameters: [
        {
          name: 'acctId', type: 'search', selector: 'account', inputStyle: 'popup-single',
          label: { en_US: 'Account' }, section: 'primary', required: true,
        },
      ],
    };
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(reqReport));
      return Promise.resolve(makeSelectorResponse([]));
    });
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());
    // ETP-4900: the sidebar's own "Generate Report" button AND the top-bar
    // PDF/Excel/CSV/Print actions all share the same hasAllRequiredFilled
    // gate now, so with the required popup-single param empty none of them
    // is a reachable path to trigger a render — they're simply disabled.
    assertAllActionsDisabledWhileRequiredEmpty();
    const renderCalls = globalThis.fetch.mock.calls.filter(
      ([url]) => typeof url === 'string' && url.includes('/render')
    );
    expect(renderCalls.length).toBe(0);
  });

  // Regression test (ETP-5246): the popup's fixed width was widened again,
  // from w-[32rem] max-w-[90vw] (512px, capped at 90% viewport) to
  // w-[42rem] max-w-[90vw] (672px, capped at 90% viewport) so longer
  // account/org names don't get cut off. Asserts the container box (found
  // via the search input, which sits inside it) carries the new width
  // classes and neither of the old ones, so a future edit can't silently
  // narrow it back.
  it('renders the popup container with the widened w-[42rem] max-w-[90vw] classes (not the old w-96 or w-[32rem])', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_REPORT));
      return Promise.resolve(makeSelectorResponse([{ id: 'a1', name: 'Cash' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());
    await user.click(screen.getByText('selectPlaceholder'));

    await screen.findByPlaceholderText('Search...');
    const popupBox = screen.getByTestId('report-selector-popup');
    expect(popupBox.classList.contains('w-[42rem]')).toBe(true);
    expect(popupBox.classList.contains('max-w-[90vw]')).toBe(true);
    expect(popupBox.classList.contains('w-96')).toBe(false);
    expect(popupBox.classList.contains('w-[32rem]')).toBe(false);
  });

  it('passes dependsOn extraParams (account schema) when opening a dependent popup with a resolved dependency', async () => {
    const dependentReport = {
      ...BASE_REPORT,
      parameters: [
        {
          name: 'schemaId', type: 'text',
          label: { en_US: 'Schema' }, section: 'primary',
        },
        {
          name: 'acctId', type: 'search', selector: 'account', inputStyle: 'popup-single',
          label: { en_US: 'Account' }, section: 'primary', dependsOn: 'schemaId',
        },
      ],
    };
    let capturedUrl = null;
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(dependentReport));
      if (typeof url === 'string' && url.includes('/sws/report-selectors/account')) {
        capturedUrl = url;
        return Promise.resolve(makeSelectorResponse([{ id: 'a1', name: 'Cash' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    const user = userEvent.setup();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Account')).toBeInTheDocument());

    // Set the dependency value first so the dependsOn lookup resolves to a truthy value
    await user.type(screen.getByText('Schema').nextSibling, 'SCHEMA-1');

    await user.click(screen.getByText('selectPlaceholder'));

    await waitFor(() => {
      expect(capturedUrl).toBeTruthy();
    });
    expect(capturedUrl).toContain('selectedAcctSchemaId=SCHEMA-1');
  });
});

describe('ReportViewerPage — product filter drawer (ETP-5948)', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  const productReport = (multi) => ({
    ...BASE_REPORT,
    parameters: [{ name: 'productId', type: 'search', selector: 'product', multi, label: { en_US: 'Product' } }],
  });

  it.each([
    ['single-select opens on the chosen product', false, 'P-7'],
    ['multi-select marks its picks through selectedIds instead', true, ''],
  ])('%s', async (_label, multi, expectedValue) => {
    mockSearchParams = new URLSearchParams({ report: 'report-1', productId: 'P-7' });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(productReport(multi)));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);

    const drawer = await screen.findByTestId('product-drawer-props');
    expect(drawer).toHaveAttribute('data-value', expectedValue);
  });
});

describe('ReportViewerPage — popup multi-select (PopupMultiSelector)', () => {
  const MULTI_REPORT = {
    ...BASE_REPORT,
    parameters: [
      {
        name: 'bpIds', type: 'search', selector: 'businessPartner', inputStyle: 'popup',
        label: { en_US: 'Partners' }, section: 'primary',
      },
    ],
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens the modal, toggles checkboxes, and confirms the selection', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_REPORT));
      if (typeof url === 'string' && url.includes('businessPartner')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'bp1', name: 'Acme' }, { id: 'bp2', name: 'Globex' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getAllByText('Partners').length).toBeGreaterThanOrEqual(1));

    // "+" button opens the modal — its text is the label when nothing confirmed yet
    const openButton = screen.getAllByText('Partners').find((el) => el.closest('button'));
    await user.click(openButton);

    await waitFor(() => {
      expect(screen.getByText('Acme')).toBeInTheDocument();
      expect(screen.getByText('Globex')).toBeInTheDocument();
    });

    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[0]);
    await user.click(checkboxes[1]);

    await user.click(screen.getByText('accept'));

    // Confirmed tags should now show the partner names
    await waitFor(() => {
      expect(screen.getByText('Acme')).toBeInTheDocument();
      expect(screen.getByText('Globex')).toBeInTheDocument();
    });
  });

  // The manual report-adjust benchmark (e2e/tests/benchmarks) drives the picker through these ids and never runs in CI.
  it('exposes the ids the report-adjust benchmark depends on (open, option, confirm)', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_REPORT));
      if (typeof url === 'string' && url.includes('businessPartner')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'bp1', name: 'Acme' }, { id: 'bp2', name: 'Globex' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await user.click(await screen.findByTestId('PopupMultiSelector__open'));

    await waitFor(() => expect(screen.getAllByTestId('PopupMultiSelector__option')).toHaveLength(2));
    expect(screen.getByTestId('PopupMultiSelector__confirm')).toBeInTheDocument();
  });

  it('cancels the modal without confirming any selection', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_REPORT));
      return Promise.resolve(makeSelectorResponse([{ id: 'bp1', name: 'Acme' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getAllByText('Partners').length).toBeGreaterThanOrEqual(1));
    const openButton = screen.getAllByText('Partners').find((el) => el.closest('button'));
    await user.click(openButton);

    await waitFor(() => expect(screen.getByText('Acme')).toBeInTheDocument());

    // The sidebar also has a top "cancel" action reading the same 'cancel' key: take the dialog's own.
    const modalCancelButton = within(screen.getByTestId('dialog')).getByText('cancel').closest('button');
    expect(modalCancelButton).toBeTruthy();
    await user.click(modalCancelButton);

    await waitFor(() => {
      expect(screen.queryByText('Acme')).not.toBeInTheDocument();
    });
  });

  it('removes a confirmed tag and clears all confirmed items', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_REPORT));
      return Promise.resolve(makeSelectorResponse([{ id: 'bp1', name: 'Acme' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getAllByText('Partners').length).toBeGreaterThanOrEqual(1));
    const openButton = screen.getAllByText('Partners').find((el) => el.closest('button'));
    await user.click(openButton);
    await waitFor(() => expect(screen.getByText('Acme')).toBeInTheDocument());

    const checkbox = screen.getByRole('checkbox');
    await user.click(checkbox);
    await user.click(screen.getByText('accept'));

    await waitFor(() => expect(screen.getByText('Acme')).toBeInTheDocument());

    // clearAll button appears once confirmed items exist
    await user.click(screen.getByText('clearAll'));

    await waitFor(() => {
      expect(screen.queryByText('Acme')).not.toBeInTheDocument();
    });
  });

  // The picker remounts when its accordion section is folded and reopened, seeded from names only: the page hands
  // back the rows `onChange` gave it (`items`), so the pinned committed inactive row keeps its marker.
  it('keeps the inactive marker of a committed row after its section is folded and reopened', async () => {
    const user = userEvent.setup();
    let firstPage = [{ id: 'bp1', name: 'Acme', active: 'N' }];
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse({ ...MULTI_REPORT, sections: [{ id: 'primary', label: { en_US: 'Primary' } }] }));
      if (typeof url === 'string' && url.includes('businessPartner')) return Promise.resolve(makeSelectorResponse(firstPage));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await user.click(await screen.findByTestId('PopupMultiSelector__open'));
    await user.click(await screen.findByRole('checkbox', { name: /Acme/ }));
    await user.click(screen.getByTestId('PopupMultiSelector__confirm'));

    await user.click(screen.getByTestId('ReportSidebar__section-primary'));
    expect(screen.queryByTestId('PopupMultiSelector__open')).toBeNull();
    await user.click(screen.getByTestId('ReportSidebar__section-primary'));

    firstPage = [{ id: 'bp2', name: 'Globex', active: 'Y' }]; // the committed row is not on the first page any more
    await user.click(await screen.findByTestId('PopupMultiSelector__open'));
    await waitFor(() => expect(screen.getAllByTestId('PopupMultiSelector__option')).toHaveLength(2));
    const [pinned, other] = screen.getAllByTestId('PopupMultiSelector__option');
    expect(within(pinned).getByRole('checkbox', { name: /Acme/ })).toBeChecked();
    expect(within(pinned).getByTestId('PopupMultiSelector__inactive')).toBeInTheDocument();
    expect(within(other).queryByTestId('PopupMultiSelector__inactive')).toBeNull();
  });

  it('shows "N more" indicator when more than 3 partners are confirmed', async () => {
    const user = userEvent.setup();
    const manyPartners = Array.from({ length: 5 }, (_, i) => ({ id: `bp${i}`, name: `Partner ${i}` }));
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_REPORT));
      return Promise.resolve(makeSelectorResponse(manyPartners));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getAllByText('Partners').length).toBeGreaterThanOrEqual(1));
    const openButton = screen.getAllByText('Partners').find((el) => el.closest('button'));
    await user.click(openButton);
    await waitFor(() => expect(screen.getByText('Partner 0')).toBeInTheDocument());

    const checkboxes = screen.getAllByRole('checkbox');
    for (const cb of checkboxes) {
      await user.click(cb);
    }
    await user.click(screen.getByText('accept'));

    await waitFor(() => {
      expect(screen.getByText('andNMore')).toBeInTheDocument();
    });
  });
});

describe('ReportViewerPage — inline SearchInput dropdown (default, non-drawer)', () => {
  const SEARCH_REPORT = {
    ...BASE_REPORT,
    parameters: [
      {
        name: 'bpId', type: 'search', selector: 'businessPartner',
        label: { en_US: 'Business Partner' }, section: 'primary',
      },
    ],
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows dropdown options after typing 2+ chars and selects one', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(SEARCH_REPORT));
      if (typeof url === 'string' && url.includes('businessPartner')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'bp1', name: 'Acme Corp' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Business Partner')).toBeInTheDocument());

    const input = screen.getByPlaceholderText('search Business Partner…');
    await user.type(input, 'Ac');

    await waitFor(() => {
      expect(screen.getByText('Acme Corp')).toBeInTheDocument();
    });

    await user.click(screen.getByText('Acme Corp'));

    await waitFor(() => {
      expect(input).toHaveValue('Acme Corp');
    });
  });

  it('clears the value when the text input is emptied', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(SEARCH_REPORT));
      return Promise.resolve(makeSelectorResponse([{ id: 'bp1', name: 'Acme Corp' }]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Business Partner')).toBeInTheDocument());

    const input = screen.getByPlaceholderText('search Business Partner…');
    await user.type(input, 'Ac');
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
    await user.click(screen.getByText('Acme Corp'));
    await waitFor(() => expect(input).toHaveValue('Acme Corp'));

    await user.clear(input);
    expect(input).toHaveValue('');
  });

  it('renders multi-select tags and clears them when clear button is clicked', async () => {
    const multiSearchReport = {
      ...BASE_REPORT,
      parameters: [
        {
          name: 'bpIds', type: 'search', selector: 'businessPartner', multi: true,
          label: { en_US: 'Partners' }, section: 'primary',
        },
      ],
    };
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(multiSearchReport));
      if (typeof url === 'string' && url.includes('businessPartner')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'bp1', name: 'Acme' }, { id: 'bp2', name: 'Globex' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Partners')).toBeInTheDocument());

    const input = screen.getByPlaceholderText('search Partners…');
    await user.type(input, 'Ac');
    await waitFor(() => expect(screen.getByText('Acme')).toBeInTheDocument());
    await user.click(screen.getByText('Acme'));

    // Tag chip for Acme should now appear (multi mode keeps the input open for more selections)
    await waitFor(() => {
      expect(screen.getAllByText('Acme').length).toBeGreaterThanOrEqual(1);
    });

    // Clicking the X on the tag (its accessible name is the remove-filter label) removes it
    const removeButtons = screen.getAllByRole('button', { name: 'dynamicReportRemoveFilter' });
    await user.click(removeButtons[0]);

    await waitFor(() => {
      expect(screen.queryByText('Acme')).not.toBeInTheDocument();
    });
  });

  it('shows the dropdown-toggle arrow for the warehouse selector and toggles it', async () => {
    const warehouseReport = {
      ...BASE_REPORT,
      parameters: [
        {
          name: 'M_Warehouse_ID', type: 'search', selector: 'warehouse', inputStyle: 'dropdown',
          label: { en_US: 'Warehouse' }, section: 'primary',
        },
      ],
    };
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(warehouseReport));
      if (typeof url === 'string' && url.includes('warehouse')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'w1', name: 'Main WH' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Warehouse')).toBeInTheDocument());

    // minLength=0 (dropdown inputStyle) triggers a fetch on focus without typing
    const input = screen.getByPlaceholderText('search Warehouse…');
    await user.click(input);

    await waitFor(() => {
      expect(screen.getByText('Main WH')).toBeInTheDocument();
    });

    // The chevron toggle button is also present for the warehouse selector (non-multi)
    const toggle = screen.getByLabelText('Toggle Warehouse options');
    expect(toggle).toBeInTheDocument();
    await user.click(toggle);
  });
});

describe('ReportViewerPage — ReportViewer cross-frame + print + auto-default branches', () => {
  const AUTO_DEFAULT_REPORT = {
    ...BASE_REPORT,
    parameters: [
      {
        name: 'warehouseId', type: 'search', selector: 'warehouse', autoDefault: true,
        label: { en_US: 'Warehouse' }, section: 'primary',
      },
    ],
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('auto-loads the default value for a param with autoDefault:true', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(AUTO_DEFAULT_REPORT));
      if (typeof url === 'string' && url.includes('/sws/report-selectors/warehouse')) {
        return Promise.resolve(makeSelectorResponse([{ id: 'w1', name: 'Main Warehouse' }]));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Warehouse')).toBeInTheDocument());

    await waitFor(() => {
      const input = screen.getByPlaceholderText('search Warehouse…');
      expect(input).toHaveValue('Main Warehouse');
    });
  });

  it('handles fetch errors gracefully during auto-default resolution', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(AUTO_DEFAULT_REPORT));
      if (typeof url === 'string' && url.includes('/sws/report-selectors/warehouse')) {
        return Promise.reject(new Error('network down'));
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Warehouse')).toBeInTheDocument());
    // Should not crash; input remains empty since the auto-default fetch failed
    const input = screen.getByPlaceholderText('search Warehouse…');
    expect(input).toHaveValue('');
  });

  // Regression test (ETP — DrillDownViewer `ui is not defined`): DrillDownViewer
  // (ReportViewerPage.jsx ~line 1030) used `ui(f.labelKey)` / `ui('loadingDetails')`
  // / `ui('detailReport')` in its render without ever calling `useUI()` inside
  // that component's own scope — it silently relied on `ui` from the enclosing
  // ReportViewer closure, which does NOT apply to a separately-declared function
  // component. This threw `ReferenceError: ui is not defined` the first time either
  // drilldown dialog (aging or trial-balance) was opened, crashing the render tree
  // with a blank screen. Fixed by declaring `const ui = useUI();` at the top of
  // DrillDownViewer. These tests mount the real dialog via the same postMessage
  // wiring a real drill-down click uses, and assert the format buttons + iframe
  // title render via ui() without throwing.
  it('opens the aging-drilldown dialog and renders DrillDownViewer without throwing, with ui()-driven labels', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      if (typeof url === 'string' && url.includes('/render')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>detail</body></html>') });
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    act(() => {
      window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
        data: { type: 'aging-drilldown', bpId: 'bp-42', bpName: 'Acme Corp' },
      }));
    });

    // Dialog opens and DrillDownViewer mounts and renders — no ReferenceError.
    // Scope to the dialog since the sidebar export actions also render "PDF".
    let dialog;
    await waitFor(() => {
      dialog = screen.getByTestId('dialog');
      expect(within(dialog).getByText('PDF')).toBeInTheDocument();
    });
    expect(within(dialog).getByText('Excel')).toBeInTheDocument();
    expect(within(dialog).getByText('CSV')).toBeInTheDocument();
    // The "Vista Previa" button was removed from DrillDownViewer's format
    // selector (only PDF/Excel/CSV remain, matching the main ReportViewer).
    expect(within(dialog).queryByText('preview')).toBeNull();
    expect(within(dialog).getByTitle('detailReport')).toBeInTheDocument();

    // The render request went to the base report (no targetReportId override).
    await waitFor(() => {
      const renderCalls = globalThis.fetch.mock.calls.filter(([u]) => typeof u === 'string' && u.includes('/render'));
      expect(renderCalls.length).toBeGreaterThanOrEqual(1);
    });
    expect(globalThis.fetch.mock.calls.some(([u]) => typeof u === 'string' && u.includes(`/api/reports/${BASE_REPORT.id}/render`))).toBe(true);
  });

  it('opens the trial-balance-drilldown dialog (targeting report-general-ledger) and renders DrillDownViewer without throwing, with ui()-driven labels', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      if (typeof url === 'string' && url.includes('/render')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>detail</body></html>') });
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    act(() => {
      window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
        data: { type: 'trial-balance-drilldown', accountId: 'acc-1', accountName: 'Cash', accountValue: '1100' },
      }));
    });

    let dialog;
    await waitFor(() => {
      dialog = screen.getByTestId('dialog');
      expect(within(dialog).getByText('PDF')).toBeInTheDocument();
    });
    expect(within(dialog).getByText('Excel')).toBeInTheDocument();
    expect(within(dialog).getByText('CSV')).toBeInTheDocument();
    // The "Vista Previa" button was removed from DrillDownViewer's format
    // selector (only PDF/Excel/CSV remain, matching the main ReportViewer).
    expect(within(dialog).queryByText('preview')).toBeNull();
    expect(within(dialog).getByTitle('detailReport')).toBeInTheDocument();

    // targetReportId overrides the reportId used for the render request.
    await waitFor(() => {
      expect(globalThis.fetch.mock.calls.some(([u]) => typeof u === 'string' && u.includes('/api/reports/report-general-ledger/render'))).toBe(true);
    });
  });

  // "Open full report" opens the drill-down target under its OWN category: the aging reports live
  // under treasury, the General Ledger under finance — never a hard-coded finance.
  it.each([
    {
      label: 'aging drill-down from an aging report opens it under treasury',
      parent: { ...BASE_REPORT, id: 'aging-receivable', category: 'treasury' },
      message: { type: 'aging-drilldown', bpId: 'bp-42', bpName: 'Acme Corp' },
      report: 'aging-receivable',
      category: 'treasury',
    },
    {
      label: 'trial-balance drill-down opens the General Ledger under finance',
      parent: { ...BASE_REPORT, id: 'report-trial-balance', category: 'finance' },
      message: { type: 'trial-balance-drilldown', accountId: 'acc-1', accountName: 'Cash', accountValue: '1100' },
      report: 'report-general-ledger',
      category: 'finance',
    },
  ])('openFullReport: $label', async ({ parent, message, report, category }) => {
    const user = userEvent.setup();
    mockSearchParams = new URLSearchParams({ report: parent.id });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(parent));
      if (typeof url === 'string' && url.includes('/render')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>detail</body></html>') });
      }
      return Promise.resolve(makeSelectorResponse([]));
    });
    const openSpy = vi.fn();
    const originalOpen = window.open;
    window.open = openSpy;

    try {
      render(<ReportViewerPage />);
      await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());
      act(() => { window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: message })); });

      const dialog = await screen.findByTestId('dialog');
      await user.click(within(dialog).getByText('openFullReport'));

      expect(openSpy).toHaveBeenCalledTimes(1);
      const [url, target] = openSpy.mock.calls[0];
      expect(target).toBe('_blank');
      const opened = new URL(url);
      expect(opened.pathname).toMatch(/\/report-viewer$/);
      expect(opened.searchParams.get('report')).toBe(report);
      expect(opened.searchParams.get('category')).toBe(category);
    } finally {
      window.open = originalOpen;
    }
  });

  it('opens the invoice in a new tab on postMessage("navigate-invoice") defaulting to sales-invoice', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    const openSpy = vi.fn();
    const originalOpen = window.open;
    window.open = openSpy;

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
      data: { type: 'navigate-invoice', invoiceId: 'inv-99' },
    }));

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalled();
    });
    const [url, target] = openSpy.mock.calls[0];
    expect(url).toMatch(/\/sales-invoice\/inv-99$/);
    expect(target).toBe('_blank');

    // No embedded modal opens anymore — the invoice navigates in a real new tab.
    expect(screen.queryByTestId('dialog')).not.toBeInTheDocument();

    window.open = originalOpen;
  });

  it('opens the invoice in a new tab respecting an explicit docWindow from the postMessage', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    const openSpy = vi.fn();
    const originalOpen = window.open;
    window.open = openSpy;

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
      data: { type: 'navigate-invoice', invoiceId: 'inv-88', docWindow: 'purchase-invoice' },
    }));

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalled();
    });
    const [url, target] = openSpy.mock.calls[0];
    expect(url).toMatch(/\/purchase-invoice\/inv-88$/);
    expect(target).toBe('_blank');

    expect(screen.queryByTestId('dialog')).not.toBeInTheDocument();

    window.open = originalOpen;
  });

  // ETP-5013 follow-up: a Financial Account Transaction has no window of its
  // own — the report sends the PARENT account as invoiceId plus a docQuery
  // (`txnAny=<transaction id>`) so the financial-account window can deep-link to
  // the exact movement. The handler stays data-driven: it appends whatever
  // query the report supplies, never a window-specific param name.
  it('appends the report-supplied deep-link key/value to the opened URL', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    const openSpy = vi.fn();
    const originalOpen = window.open;
    window.open = openSpy;

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
      data: {
        type: 'navigate-invoice',
        invoiceId: 'acct-1',
        docWindow: 'financial-account',
        docQueryKey: 'txnAny',
        docQueryValue: 'txn-7',
      },
    }));

    await waitFor(() => expect(openSpy).toHaveBeenCalled());
    const [url] = openSpy.mock.calls[0];
    expect(url).toMatch(/\/financial-account\/acct-1\?txnAny=txn-7$/);

    window.open = originalOpen;
  });

  it('opens a clean URL with no trailing "?" when the report supplies no deep-link', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    const openSpy = vi.fn();
    const originalOpen = window.open;
    window.open = openSpy;

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    // An empty string is what Handlebars renders for a null doc_query_key — it
    // must be treated as "no query", not as a bare "?".
    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
      data: {
        type: 'navigate-invoice', invoiceId: 'inv-77', docWindow: 'sales-invoice',
        docQueryKey: '', docQueryValue: 'REC1',
      },
    }));

    await waitFor(() => expect(openSpy).toHaveBeenCalled());
    const [url] = openSpy.mock.calls[0];
    expect(url).toMatch(/\/sales-invoice\/inv-77$/);
    expect(url).not.toContain('?');

    window.open = originalOpen;
  });

  it('ignores unrelated postMessage payloads', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { type: 'something-else' } }));
    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: null }));

    // No dialog should have opened
    expect(screen.queryByTestId('dialog')).not.toBeInTheDocument();
  });

  it('calls contentWindow.print() when the iframe has rendered content', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      if (typeof url === 'string' && url.includes('/render')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>content</body></html>'), blob: () => Promise.resolve(new Blob()) });
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    const user = userEvent.setup();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());
    await user.click(screen.getByText('runReport'));
    await waitFor(() => {
      const renderCalls = globalThis.fetch.mock.calls.filter(([u]) => typeof u === 'string' && u.includes('/render'));
      expect(renderCalls.length).toBeGreaterThanOrEqual(1);
    });

    const iframe = screen.getByTitle('report');
    // Stub contentDocument/contentWindow so handlePrint's happy path runs
    const printSpy = vi.fn();
    Object.defineProperty(iframe, 'contentDocument', {
      value: { body: { innerHTML: '<p>content</p>' } },
      configurable: true,
    });
    Object.defineProperty(iframe, 'contentWindow', {
      value: { print: printSpy },
      configurable: true,
    });

    await user.click(screen.getByText('print'));
    expect(printSpy).toHaveBeenCalled();
  });

  it('prints the cached preview HTML from a sandboxed frame when the iframe body is empty', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      if (typeof url === 'string' && url.includes('/render')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>cached</body></html>'), blob: () => Promise.resolve(new Blob()) });
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    const openSpy = vi.fn();
    const originalOpen = window.open;
    window.open = openSpy;

    const user = userEvent.setup();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());
    await user.click(screen.getByText('runReport'));
    await waitFor(() => {
      const renderCalls = globalThis.fetch.mock.calls.filter(([u]) => typeof u === 'string' && u.includes('/render'));
      expect(renderCalls.length).toBeGreaterThanOrEqual(1);
    });

    // Force the "iframe has no rendered body" branch of handlePrint deterministically —
    // jsdom's about:blank + onload write timing makes the real DOM state non-empty by
    // the time the click fires, so stub contentDocument.body.innerHTML to '' explicitly.
    const iframe = screen.getByTitle('report');
    Object.defineProperty(iframe, 'contentDocument', {
      value: { body: { innerHTML: '' } },
      configurable: true,
    });

    await user.click(screen.getByText('print'));

    // The cached HTML is printed from a sandboxed frame, never from a scriptable same-origin popup.
    const frame = document.querySelector('iframe[data-report-print]');
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-modals');
    expect(frame.contentDocument.body.textContent).toBe('cached');
    expect(openSpy).not.toHaveBeenCalled();

    frame.remove();
    window.open = originalOpen;
  });

  it('does nothing on print when there is no rendered content and no cached preview', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BASE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });
    const openSpy = vi.fn();
    const originalOpen = window.open;
    window.open = openSpy;

    const user = userEvent.setup();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('print')).toBeInTheDocument());
    await user.click(screen.getByText('print'));

    expect(openSpy).not.toHaveBeenCalled();
    window.open = originalOpen;
  });
});

// New coverage (ETP-4898): the "Open in new tab" button added to
// DrillDownViewer's format-selector row, and the URL-query-param override
// getDefaultParams() gained so the standalone report page it opens can be
// pre-filled from the drill-down's params.
describe('ReportViewerPage — deep-link param overrides (getDefaultParams + searchParams)', () => {
  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const OVERRIDE_REPORT = {
    ...BASE_REPORT,
    parameters: [
      { name: 'fromAccountId', type: 'text', default: '', label: { en_US: 'From Account' } },
      { name: 'toAccountId', type: 'text', default: '99999', label: { en_US: 'To Account' } },
      { name: 'reportMode', type: 'text', default: 'summary', label: { en_US: 'Mode' } },
    ],
  };

  it('pre-fills sidebar params from matching URL query keys, leaving unmatched params at their contract default', async () => {
    mockSearchParams = new URLSearchParams({
      report: 'report-1',
      fromAccountId: '43000000',
      toAccountId: '43000000',
    });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(OVERRIDE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    // fromAccountId (contract default '') and toAccountId (contract default
    // '99999') both get overridden by the matching URL query param.
    expect(screen.getAllByDisplayValue('43000000')).toHaveLength(2);
    // reportMode has no matching URL key, so it keeps its contract default.
    expect(screen.getByDisplayValue('summary')).toBeInTheDocument();
  });

  it('keeps every param at its contract default when the URL carries no matching query keys', async () => {
    // No overrides in mockSearchParams beyond `report` itself.
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(OVERRIDE_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    expect(screen.getByDisplayValue('99999')).toBeInTheDocument();
    expect(screen.getByDisplayValue('summary')).toBeInTheDocument();
    // fromAccountId's contract default is '' — nothing to assert a display
    // value for, but it must NOT have picked up any of the other params.
    expect(screen.queryByDisplayValue('43000000')).not.toBeInTheDocument();
  });

  // NOTE (real, settled behavior — verified by direct investigation, not
  // assumed): a pre-existing, unrelated useEffect in ReportViewer
  // (`if (!(report.parameters||[]).some(p => p.name === 'orgId')) return;
  // setParams(prev => ({ ...prev, orgId: selectedOrgId||'' }))`, deps
  // `[report, selectedOrgId]`) always re-syncs `orgId` to the `selectedOrgId`
  // prop shortly after mount whenever the report declares an `orgId`
  // parameter. This fires AFTER getDefaultParams' initial state (which does
  // apply `searchParams.get('orgId') || selectedOrgId || ''`), so a URL
  // `orgId` that DIFFERS from the current `selectedOrgId` is only visible
  // for one transient render and is then clobbered back to `selectedOrgId`.
  // The two only appear to agree in real usage because a drill-down's
  // `baseParams` already carries the session's current `orgId` (kept in sync
  // by this same effect while browsing), so this is not reachable as a user
  // facing bug via the "open in new tab" flow — but it does mean the
  // `searchParams.get('orgId') || selectedOrgId` precedence in
  // getDefaultParams has no observable effect once a `selectedOrgId` is
  // present. This test asserts the real, settled DOM state.
  it('settles orgId to the selectedOrgId prop even when the URL carries a different orgId (pre-existing org-sync effect wins)', async () => {
    mockSearchParams = new URLSearchParams({ report: 'report-1', orgId: 'org-99' });
    const ORG_REPORT = {
      ...BASE_REPORT,
      parameters: [{ name: 'orgId', type: 'text', default: '', label: { en_US: 'Org' } }],
    };
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(ORG_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    // selectedOrgId in this suite's AuthContext mock is 'org1'.
    await waitFor(() => expect(screen.getByRole('textbox').value).toBe('org1'));
  });

  it('uses the URL orgId when it matches selectedOrgId (no conflicting resync)', async () => {
    mockSearchParams = new URLSearchParams({ report: 'report-1', orgId: 'org1' });
    const ORG_REPORT = {
      ...BASE_REPORT,
      parameters: [{ name: 'orgId', type: 'text', default: '', label: { en_US: 'Org' } }],
    };
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(ORG_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    await waitFor(() => expect(screen.getByRole('textbox').value).toBe('org1'));
  });
});

describe('ReportViewerPage — DrillDownViewer "Open in new tab" button (ETP-4898)', () => {
  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const BUTTON_REPORT = {
    ...BASE_REPORT,
    parameters: [
      { name: 'dateFrom', type: 'text', default: '2026-01-01', label: { en_US: 'Date From' } },
      { name: 'costCenterId', type: 'text', default: '', label: { en_US: 'Cost Center' } },
    ],
  };

  async function openTrialBalanceDrilldown() {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(BUTTON_REPORT));
      if (typeof url === 'string' && url.includes('/render')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>detail</body></html>') });
      }
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    act(() => {
      window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
        data: { type: 'trial-balance-drilldown', accountId: 'acc-1', accountName: 'Cash', accountValue: '43000000' },
      }));
    });

    let dialog;
    await waitFor(() => {
      dialog = screen.getByTestId('dialog');
      expect(within(dialog).getByText('openFullReport')).toBeInTheDocument();
    });
    return dialog;
  }

  it('opens a new tab with the report id, category, and forwarded drill-down params in the query string', async () => {
    const dialog = await openTrialBalanceDrilldown();

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => {});
    const user = userEvent.setup();
    await user.click(within(dialog).getByText('openFullReport'));

    expect(openSpy).toHaveBeenCalledTimes(1);
    const [url, target] = openSpy.mock.calls[0];
    expect(target).toBe('_blank');

    const parsed = new URL(url);
    expect(parsed.pathname.endsWith('/report-viewer')).toBe(true);
    expect(parsed.searchParams.get('report')).toBe('report-general-ledger');
    expect(parsed.searchParams.get('category')).toBe('finance');
    // extraParams (the account drilled into) win as fromAccountId/toAccountId.
    expect(parsed.searchParams.get('fromAccountId')).toBe('43000000');
    expect(parsed.searchParams.get('toAccountId')).toBe('43000000');
    // baseParams forwards the sidebar's current (contract-default) value too.
    expect(parsed.searchParams.get('dateFrom')).toBe('2026-01-01');
  });

  it('omits params whose value is an empty string from the forwarded query string', async () => {
    const dialog = await openTrialBalanceDrilldown();

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => {});
    const user = userEvent.setup();
    await user.click(within(dialog).getByText('openFullReport'));

    const [url] = openSpy.mock.calls[0];
    const parsed = new URL(url);
    // costCenterId's contract default is '' — the filtering guard in
    // openFullReport must drop it entirely, not forward the literal ''.
    expect(parsed.searchParams.has('costCenterId')).toBe(false);
  });

  it('still triggers the PDF/Excel/CSV render fetch as before (regression check, not new coverage)', async () => {
    const dialog = await openTrialBalanceDrilldown();
    const user = userEvent.setup();
    globalThis.fetch.mockClear();

    await user.click(within(dialog).getByText('PDF'));

    await waitFor(() => {
      expect(globalThis.fetch.mock.calls.some(([u]) => typeof u === 'string' && u.includes('/api/reports/report-general-ledger/render'))).toBe(true);
    });
  });

  // ETP-4898 follow-up: the account drill-down's extraParams also carry the
  // `_display_*` companion keys (same "code - name" shape the real account
  // popup selector produces), so the new tab's sidebar shows a resolved
  // label instead of an empty-looking placeholder for fromAccountId/toAccountId.
  it('propagates _display_fromAccountId/_display_toAccountId in "code - name" shape to the new tab URL', async () => {
    const dialog = await openTrialBalanceDrilldown();

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => {});
    const user = userEvent.setup();
    await user.click(within(dialog).getByText('openFullReport'));

    const [url] = openSpy.mock.calls[0];
    const parsed = new URL(url);
    // openTrialBalanceDrilldown() dispatches accountValue: '43000000', accountName: 'Cash'.
    expect(parsed.searchParams.get('_display_fromAccountId')).toBe('43000000 - Cash');
    expect(parsed.searchParams.get('_display_toAccountId')).toBe('43000000 - Cash');
  });
});

// New coverage (ETP-4898 follow-up): getDefaultParams() forwards the matching
// `_display_<name>` query key alongside the raw value, so a deep-linked
// popup-single or popup (multi) field resolves its human-readable label on
// first render instead of showing an empty placeholder / no chips.
describe('ReportViewerPage — getDefaultParams _display_* override for popup fields (ETP-4898)', () => {
  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const POPUP_SINGLE_DEEPLINK_REPORT = {
    ...BASE_REPORT,
    parameters: [
      {
        name: 'fromAccountId', type: 'search', selector: 'account', inputStyle: 'popup-single',
        label: { en_US: 'From Account' }, section: 'primary',
      },
    ],
  };

  it('resolves the popup-single button label from _display_<name> instead of showing the placeholder', async () => {
    mockSearchParams = new URLSearchParams({
      report: 'report-1',
      fromAccountId: '43000000',
      _display_fromAccountId: '43000000 - Some Account',
    });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_SINGLE_DEEPLINK_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('From Account')).toBeInTheDocument());

    expect(screen.getByText('43000000 - Some Account')).toBeInTheDocument();
    expect(screen.queryByText('selectPlaceholder')).not.toBeInTheDocument();
  });

  const POPUP_MULTI_DEEPLINK_REPORT = {
    ...BASE_REPORT,
    parameters: [
      {
        name: 'bPartnerId', type: 'search', selector: 'businessPartner', inputStyle: 'popup',
        label: { en_US: 'Partner' }, section: 'primary',
      },
    ],
  };

  it('resolves a popup (multi) field chip from _display_<name> instead of showing zero chips', async () => {
    mockSearchParams = new URLSearchParams({
      report: 'report-1',
      bPartnerId: 'abc123',
      _display_bPartnerId: 'Acme Corp',
    });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(POPUP_MULTI_DEEPLINK_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());

    // With a confirmed chip present, the open button switches its label to
    // "editSelection" instead of the raw field label — confirming this is
    // the seeded-chip path, not the empty/placeholder path.
    expect(screen.getByText('editSelection')).toBeInTheDocument();
  });
});

// New coverage (ETP-4898 follow-up): PopupMultiSelector previously never read
// an initial selection from props — `confirmed` always started as `[]`. It
// now seeds itself from `value`/`displayValue` on mount (the same shape
// `confirm()` writes back out: ids comma-joined, names ", "-joined).
describe('ReportViewerPage — PopupMultiSelector chip seeding from value/displayValue props (ETP-4898)', () => {
  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const MULTI_DEEPLINK_REPORT = {
    ...BASE_REPORT,
    parameters: [
      {
        name: 'bPartnerId', type: 'search', selector: 'businessPartner', inputStyle: 'popup',
        label: { en_US: 'Partner' }, section: 'primary',
      },
    ],
  };

  it('seeds exactly two chips from a comma-joined value + ", "-joined displayValue pair', async () => {
    mockSearchParams = new URLSearchParams({
      report: 'report-1', bPartnerId: 'id1,id2', _display_bPartnerId: 'Name One, Name Two',
    });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_DEEPLINK_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => {
      expect(screen.getByText('Name One')).toBeInTheDocument();
      expect(screen.getByText('Name Two')).toBeInTheDocument();
    });
    // Exactly two chips seeded — no "N more" indicator kicking in.
    expect(screen.queryByText('andNMore')).not.toBeInTheDocument();
  });

  it('falls back to the raw id as the chip label when displayValue has fewer names than ids', async () => {
    mockSearchParams = new URLSearchParams({
      report: 'report-1', bPartnerId: 'id1,id2', _display_bPartnerId: 'Name One',
    });
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_DEEPLINK_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => {
      expect(screen.getByText('Name One')).toBeInTheDocument();
      // names[1] is undefined -> falls back to the raw id, per `names[i] || id`.
      expect(screen.getByText('id2')).toBeInTheDocument();
    });
  });

  it('renders zero chips and keeps the plain label button when no value is deep-linked (no regression)', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(MULTI_DEEPLINK_REPORT));
      return Promise.resolve(makeSelectorResponse([]));
    });

    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getAllByText('Partner').length).toBeGreaterThanOrEqual(1));

    // Button still shows the plain label (not "editSelection"), meaning
    // `confirmed` seeded to `[]` — the pre-existing empty-state behavior.
    expect(screen.queryByText('editSelection')).not.toBeInTheDocument();
    expect(screen.queryByText('clearAll')).not.toBeInTheDocument();
  });
});

// ETP-5013 — General Ledger "navigable link" on the date cell. Clicking a GL
// line's date posts `gl-entry-drilldown` up to the shell, which opens a third
// drill-down dialog rendering the Journal Entries report filtered to that exact
// accounting entry (fact_acct_group_id). Mirrors the trial-balance-drilldown
// block above; the extra rigor here is the *cleared* dimension keys — the entry
// must render complete and balanced, so every GL sidebar filter that could cut
// it down to a subset of its own lines is explicitly blanked, not just left
// unset (DrillDownViewer spreads baseParams first, so unset keys leak through).
describe('ReportViewerPage — gl-entry-drilldown dialog (ETP-5013)', () => {
  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ report: 'report-1' });
    mockSetSearchParams.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Stands in for report-general-ledger's sidebar: every dimension filter the
  // GL report exposes, pre-filled with a non-empty contract default so the
  // "cleared, not merely unset" assertion below can actually fail if the
  // implementation stops blanking them.
  const GL_REPORT = {
    ...BASE_REPORT,
    id: 'report-general-ledger',
    parameters: [
      { name: 'dateFrom', type: 'text', default: '2026-01-01', label: { en_US: 'Date From' } },
      { name: 'dateTo', type: 'text', default: '2026-12-31', label: { en_US: 'Date To' } },
      { name: 'fromAccountId', type: 'text', default: 'acct-from', label: { en_US: 'From Account' } },
      { name: 'toAccountId', type: 'text', default: 'acct-to', label: { en_US: 'To Account' } },
      { name: 'bPartnerId', type: 'text', default: 'bp-1', label: { en_US: 'Partner' } },
      { name: 'productId', type: 'text', default: 'prod-1', label: { en_US: 'Product' } },
      { name: 'projectId', type: 'text', default: 'proj-1', label: { en_US: 'Project' } },
      { name: 'costCenterId', type: 'text', default: 'cc-1', label: { en_US: 'Cost Center' } },
      { name: 'groupBy', type: 'text', default: 'bpartner', label: { en_US: 'Group By' } },
    ],
  };

  function mockGlFetch(report = GL_REPORT) {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/reports') return Promise.resolve(makeReportsListResponse(report));
      if (typeof url === 'string' && url.includes('/render')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>entry</body></html>') });
      }
      return Promise.resolve(makeSelectorResponse([]));
    });
  }

  // The template sends `dateDisplay` — an ALREADY-FORMATTED dd/MM/yyyy string
  // produced by the shared report `formatDate` helper — not the raw column.
  // `pg` hands back fact_acct.dateacct as a native JS Date, so interpolating it
  // unformatted made Handlebars emit Date.toString() ("Wed Aug 26 2026 ...")
  // into the postMessage literal, which then broke the JE date filter and made
  // the modal title show a bogus year (ETP-5013).
  function postGlEntryDrilldown(data = { factAcctGroupId: 'fag-77', dateDisplay: '26/08/2026' }) {
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
        data: { type: 'gl-entry-drilldown', ...data },
      }));
    });
  }

  async function openEntryDrilldown(data) {
    mockSearchParams = new URLSearchParams({ report: 'report-general-ledger' });
    mockGlFetch();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());
    postGlEntryDrilldown(data);
    let dialog;
    await waitFor(() => {
      dialog = screen.getByTestId('dialog');
      expect(within(dialog).getByText('openFullReport')).toBeInTheDocument();
    });
    return dialog;
  }

  // Reads the body of the last POST made to the given render URL.
  function lastRenderBody(reportId) {
    const call = globalThis.fetch.mock.calls
      .filter(([u]) => typeof u === 'string' && u.includes(`/api/reports/${reportId}/render`))
      .at(-1);
    expect(call).toBeTruthy();
    return JSON.parse(call[1].body);
  }
  const lastRenderParams = (reportId) => lastRenderBody(reportId).params;

  // The entry drill-down's `isolateParams`: params blanked out of the RENDER
  // request only. factAcctGroupId alone identifies the accounting entry, so no
  // date range is derived from the clicked row either — dateFrom/dateTo are
  // isolated like the rest. These same keys must still reach "Open in new tab"
  // untouched (see the drillParams vs renderParams split in DrillDownViewer).
  const ISOLATED_PARAM_KEYS = [
    'dateFrom', 'dateTo',
    'fromAccountId', 'toAccountId',
    '_display_fromAccountId', '_display_toAccountId',
    'bPartnerId', 'productId', 'projectId', 'costCenterId',
    '_display_bPartnerId', '_display_productId', '_display_projectId', '_display_costCenterId',
    'groupBy',
  ];

  it('opens the drill-down dialog on a gl-entry-drilldown postMessage', async () => {
    mockSearchParams = new URLSearchParams({ report: 'report-general-ledger' });
    mockGlFetch();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    // No dialog before the message — proves the assertion below is caused by
    // the postMessage, not by something the page opens on mount.
    expect(screen.queryByTestId('dialog')).not.toBeInTheDocument();

    postGlEntryDrilldown();

    await waitFor(() => expect(screen.getByTestId('dialog')).toBeInTheDocument());
  });

  it('renders DrillDownViewer inside the dialog with its format actions and iframe', async () => {
    const dialog = await openEntryDrilldown();

    expect(within(dialog).getByText('PDF')).toBeInTheDocument();
    expect(within(dialog).getByText('Excel')).toBeInTheDocument();
    expect(within(dialog).getByText('CSV')).toBeInTheDocument();
    expect(within(dialog).getByTitle('detailReport')).toBeInTheDocument();
  });

  it('sandboxes the drill-down iframe without script permission', async () => {
    const dialog = await openEntryDrilldown();

    expect(within(dialog).getByTitle('detailReport').getAttribute('sandbox'))
      .toBe('allow-same-origin allow-modals');
  });

  it('sandboxes the report iframe without script permission', async () => {
    await openEntryDrilldown();

    expect(screen.getByTitle('report').getAttribute('sandbox')).toBe('allow-same-origin allow-modals');
  });

  it.each(['https://evil.example', 'null', ''])(
    'ignores a drill-down message posted from origin "%s"',
    async (origin) => {
      mockSearchParams = new URLSearchParams({ report: 'report-general-ledger' });
      mockGlFetch();
      render(<ReportViewerPage />);
      await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

      act(() => {
        window.dispatchEvent(new MessageEvent('message', {
          origin,
          data: { type: 'gl-entry-drilldown', factAcctGroupId: 'fag-77' },
        }));
      });

      expect(screen.queryByTestId('dialog')).not.toBeInTheDocument();
    },
  );

  it('titles the dialog with the pre-formatted entry date plus the shared details suffix', async () => {
    const dialog = await openEntryDrilldown({ factAcctGroupId: 'fag-77', dateDisplay: '26/08/2026' });

    // Same `<value><detailsSuffix>` shape as the aging drill-down's title
    // ({drillDownBp?.name}{ui('detailsSuffix')}) — one i18n key, no per-dialog
    // literal. ui() is mocked to echo the key, so a hardcoded English string in
    // the source would surface here as real prose instead of "detailsSuffix".
    const title = within(dialog).getByRole('heading');
    // Rendered verbatim: the string was already formatted upstream by the
    // template helper, so no Date parsing (and no timezone day-shift) happens
    // in the shell. A regression that re-parsed it would surface here.
    expect(title.textContent).toBe('26/08/2026detailsSuffix');
    expect(title.textContent).not.toMatch(/GMT|Invalid Date|NaN/);
  });

  it('never renders a raw Date.toString() in the title when the template regresses', async () => {
    // Defensive: even if a bad payload arrives, the shell must pass it straight
    // through as a string rather than reformatting/re-parsing it into a wrong year.
    const dialog = await openEntryDrilldown({ factAcctGroupId: 'fag-77', dateDisplay: '' });

    const title = within(dialog).getByRole('heading');
    expect(title.textContent).toBe('detailsSuffix');
    expect(title.textContent).not.toMatch(/2001/);
  });

  it('targets report-journal-entries for the render request, not the GL report', async () => {
    await openEntryDrilldown();

    await waitFor(() => {
      expect(globalThis.fetch.mock.calls.some(
        ([u]) => typeof u === 'string' && u.includes('/api/reports/report-journal-entries/render')
      )).toBe(true);
    });
  });

  it('sends factAcctGroupId as the only entry-identifying filter', async () => {
    await openEntryDrilldown({ factAcctGroupId: 'fag-77', dateDisplay: '26/08/2026' });

    await waitFor(() => {
      const sent = lastRenderParams('report-journal-entries');
      expect(sent.factAcctGroupId).toBe('fag-77');
    });
  });

  // ETP-6942: only a grouped listing is marked as rendered by the classic viewer (markClassicViewer).
  it('sends no classic viewer mark for reports that are not grouped listings, in the main render and in the drill-down', async () => {
    await openEntryDrilldown();
    await waitFor(() => lastRenderBody('report-journal-entries'));
    await userEvent.setup().click(screen.getByText('runReport'));
    await waitFor(() => lastRenderBody('report-general-ledger'));

    for (const reportId of ['report-journal-entries', 'report-general-ledger']) {
      const body = lastRenderBody(reportId);
      expect(Object.keys(body).sort(), reportId).toEqual(['format', 'locale', 'params']);
      expect(body.params, reportId).not.toHaveProperty('_viewer');
    }
  });

  it('never leaks the display date into the JE date filter params', async () => {
    // The regression this guards: a dd/MM/yyyy display string (or worse, a raw
    // Date.toString()) reaching dateFrom/dateTo makes the JE query blow up with
    // "invalid input syntax for type date".
    await openEntryDrilldown({ factAcctGroupId: 'fag-77', dateDisplay: '26/08/2026' });

    await waitFor(() => {
      const sent = lastRenderParams('report-journal-entries');
      expect(sent.dateFrom).toBe('');
      expect(sent.dateTo).toBe('');
    });
  });

  it('isolates every inherited dimension filter so the entry renders complete and balanced', async () => {
    await openEntryDrilldown();

    await waitFor(() => {
      const sent = lastRenderParams('report-journal-entries');
      // Each of these has a NON-EMPTY default in GL_REPORT, so leaving any of
      // them merely unset would leak the GL value through baseParams and cut
      // the entry down to a subset of its own lines (unbalanced).
      for (const key of ISOLATED_PARAM_KEYS) {
        expect(sent[key]).toBe('');
      }
    });
  });

  it('tolerates a missing dateDisplay without opening a broken dialog', async () => {
    const dialog = await openEntryDrilldown({ factAcctGroupId: 'fag-99' });

    // Still opens (factAcctGroupId is the only required field) and does not throw.
    expect(within(dialog).getByTitle('detailReport')).toBeInTheDocument();
    await waitFor(() => {
      expect(lastRenderParams('report-journal-entries').factAcctGroupId).toBe('fag-99');
    });
  });

  it('ignores a gl-entry-drilldown message without a factAcctGroupId', async () => {
    mockSearchParams = new URLSearchParams({ report: 'report-general-ledger' });
    mockGlFetch();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    postGlEntryDrilldown({ dateDisplay: '26/08/2026' });

    expect(screen.queryByTestId('dialog')).not.toBeInTheDocument();
  });

  it('closes the dialog when onOpenChange(false) fires', async () => {
    const dialog = await openEntryDrilldown();
    const user = userEvent.setup();

    await user.click(within(dialog).getByTestId('dialog-close'));

    await waitFor(() => expect(screen.queryByTestId('dialog')).not.toBeInTheDocument());
  });

  // The isolate/forward split (ETP-5013 follow-up, found in live testing): the
  // render request must be isolated, but "Open in new tab" must keep the user's
  // own GL filters (period, contact, ...) for context. Both behaviors derive
  // from the SAME extraParams object, so an implementation that blanks the
  // fields inside extraParams satisfies the render side while silently breaking
  // the new-tab side. These two tests only pass together.
  it('carries the parent report filters through to the "Open in new tab" URL', async () => {
    const dialog = await openEntryDrilldown({ factAcctGroupId: 'fag-77', dateDisplay: '26/08/2026' });

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => {});
    const user = userEvent.setup();
    await user.click(within(dialog).getByText('openFullReport'));

    const [url, target] = openSpy.mock.calls[0];
    expect(target).toBe('_blank');
    const parsed = new URL(url);
    expect(parsed.searchParams.get('report')).toBe('report-journal-entries');
    expect(parsed.searchParams.get('factAcctGroupId')).toBe('fag-77');
    // Every isolated key still has its GL_REPORT default here — isolation is a
    // render-time concern only, it must NOT reach the forwarded query string.
    expect(parsed.searchParams.get('dateFrom')).toBe('2026-01-01');
    expect(parsed.searchParams.get('dateTo')).toBe('2026-12-31');
    expect(parsed.searchParams.get('bPartnerId')).toBe('bp-1');
    expect(parsed.searchParams.get('productId')).toBe('prod-1');
    expect(parsed.searchParams.get('projectId')).toBe('proj-1');
    expect(parsed.searchParams.get('costCenterId')).toBe('cc-1');
    expect(parsed.searchParams.get('groupBy')).toBe('bpartner');
    expect(parsed.searchParams.get('fromAccountId')).toBe('acct-from');
    expect(parsed.searchParams.get('toAccountId')).toBe('acct-to');
  });

  it('keeps the render request isolated even after "Open in new tab" was used', async () => {
    const dialog = await openEntryDrilldown({ factAcctGroupId: 'fag-77', dateDisplay: '26/08/2026' });
    const user = userEvent.setup();

    vi.spyOn(window, 'open').mockImplementation(() => {});
    await user.click(within(dialog).getByText('openFullReport'));
    await user.click(within(dialog).getByText('PDF'));

    await waitFor(() => {
      const sent = lastRenderParams('report-journal-entries');
      expect(sent.factAcctGroupId).toBe('fag-77');
      for (const key of ISOLATED_PARAM_KEYS) {
        expect(sent[key]).toBe('');
      }
    });
  });

  it('leaves the other drill-downs unisolated (no isolateParams regression)', async () => {
    // The account drill-down has no isolateParams, so renderParams must fall
    // straight back to drillParams — its inherited filters keep working.
    mockSearchParams = new URLSearchParams({ report: 'report-general-ledger' });
    mockGlFetch();
    render(<ReportViewerPage />);
    await waitFor(() => expect(screen.getByText('runReport')).toBeInTheDocument());

    act(() => {
      window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin,
        data: { type: 'trial-balance-drilldown', accountId: 'acc-1', accountName: 'Cash', accountValue: '43000000' },
      }));
    });
    await waitFor(() => expect(screen.getByTestId('dialog')).toBeInTheDocument());

    await waitFor(() => {
      const sent = lastRenderParams('report-general-ledger');
      expect(sent.bPartnerId).toBe('bp-1');
      expect(sent.dateFrom).toBe('2026-01-01');
      // extraParams still win for the account being drilled into.
      expect(sent.fromAccountId).toBe('43000000');
    });
  });
});

// ETP-6239: the dynamic report caps a filter at MAX_PICKER_IDS and carries names as an array.
describe('PopupMultiSelector — maxItems cap and exact names (ETP-6239)', () => {
  it('blocks the selection past maxItems and says why; a selected item can still be unchecked', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([{ id: 'a', name: 'Acme' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'Gamma' }]));
    const onChange = vi.fn();
    render(<PopupMultiSelector selector="bpartner" label="Contacts" onChange={onChange} maxItems={2} />);
    await user.click(screen.getByText('Contacts'));
    await waitFor(() => expect(screen.getByText('Gamma')).toBeInTheDocument());
    const [a, b, c] = screen.getAllByRole('checkbox');
    await user.click(a);
    await user.click(b);
    expect(c).toBeDisabled();
    await user.click(c);
    expect(screen.getByTestId('PopupMultiSelector__maxItems')).toHaveTextContent('dynamicReportMaxItems'); // the region is always mounted; its text appears at the cap
    await user.click(a);
    expect(screen.getByTestId('PopupMultiSelector__maxItems')).toBeEmptyDOMElement(); // unchecking frees a slot
    expect(c).not.toBeDisabled();
    await user.click(c);
    await user.click(screen.getByText('accept'));
    expect(onChange).toHaveBeenCalledWith('b,c', 'Beta, Gamma', ['Beta', 'Gamma'], [{ id: 'b', name: 'Beta' }, { id: 'c', name: 'Gamma' }]);
  });

  it('seeds one chip per entry of displayNames, so a name with a comma stays one chip', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([]));
    render(<PopupMultiSelector selector="bpartner" label="Contacts" value="i1,i2" displayValue="A, B, Acme, S.L." displayNames={['A, B', 'Acme, S.L.']} onChange={vi.fn()} />);
    expect(screen.getByText('A, B')).toBeInTheDocument();
    expect(screen.getByText('Acme, S.L.')).toBeInTheDocument();
  });

  it('toggles exactly once per click on a row, whether the text or the box is clicked', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([{ id: 'a', name: 'Acme' }, { id: 'b', name: 'Beta' }]));
    const onChange = vi.fn();
    render(<PopupMultiSelector selector="bpartner" label="Contacts" onChange={onChange} />);
    await user.click(screen.getByText('Contacts'));
    await waitFor(() => expect(screen.getAllByTestId('PopupMultiSelector__option')).toHaveLength(2));
    const [rowA, rowB] = screen.getAllByTestId('PopupMultiSelector__option');
    await user.click(within(rowA).getByText('Acme'));
    expect(within(rowA).getByRole('checkbox')).toBeChecked();
    await user.click(within(rowB).getByRole('checkbox'));
    expect(within(rowB).getByRole('checkbox')).toBeChecked();
    await user.click(screen.getByText('accept'));
    expect(onChange).toHaveBeenCalledWith('a,b', 'Acme, Beta', ['Acme', 'Beta'], [{ id: 'a', name: 'Acme' }, { id: 'b', name: 'Beta' }]);
  });

  it('names the checkbox by the row text', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([{ id: 'a', name: 'Acme' }]));
    render(<PopupMultiSelector selector="bpartner" label="Contacts" onChange={vi.fn()} />);
    await user.click(screen.getByText('Contacts'));
    expect(await screen.findByRole('checkbox', { name: 'Acme' })).not.toBeChecked();
  });

  it('gives each confirmed chip a remove button named for the filter, and removes only that chip', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([]));
    const onChange = vi.fn();
    render(<PopupMultiSelector selector="bpartner" label="Contacts" value="i1,i2" displayValue="Acme, Beta" displayNames={['Acme', 'Beta']} onChange={onChange} />);
    const remove = screen.getAllByRole('button', { name: 'dynamicReportRemoveFilter' });
    expect(remove).toHaveLength(2);
    await user.click(remove[0]);
    expect(onChange).toHaveBeenCalledWith('i2', 'Beta', ['Beta'], [{ id: 'i2', name: 'Beta' }]);
  });
  // ETP-6618 (QA CP-8d): a committed row the first page does not hold (hundreds of System taxes) still reopens checked, on top.
  it('reopens with the committed rows checked and on top, even when the first page does not list them', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([{ id: 'x', name: 'Another tax' }]));
    render(<PopupMultiSelector selector="tax" label="Taxes" value="t1,t2" displayValue="IVA Normal, Entregas IVA 21%" displayNames={['IVA Normal', 'Entregas IVA 21%']} onChange={vi.fn()} />);
    await user.click(screen.getByText('editSelection'));
    await waitFor(() => expect(screen.getAllByTestId('PopupMultiSelector__option')).toHaveLength(3));
    const rows = screen.getAllByTestId('PopupMultiSelector__option');
    expect(within(rows[0]).getByRole('checkbox', { name: 'IVA Normal' })).toBeChecked();
    expect(within(rows[1]).getByRole('checkbox', { name: 'Entregas IVA 21%' })).toBeChecked();
    expect(within(rows[2]).getByRole('checkbox', { name: 'Another tax' })).not.toBeChecked();
  });

  // ETP-6618: the chips are seeded from names only, so the host hands back what `onChange` gave it (`items`) and a
  // pinned committed row keeps the inactive marker a search result shows.
  it('hands the picked rows back with their active flag, and a remount fed those items pins the inactive row marked', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([{ id: 'n1', name: 'IVA Normal', active: 'N' }]));
    const onChange = vi.fn();
    const first = render(<PopupMultiSelector selector="tax" label="Taxes" onChange={onChange} />);
    await user.click(screen.getByText('Taxes'));
    await user.click(await screen.findByRole('checkbox', { name: /IVA Normal/ }));
    await user.click(screen.getByText('accept'));
    const items = onChange.mock.calls.at(-1)[3];
    expect(items).toEqual([{ id: 'n1', name: 'IVA Normal', active: 'N' }]);
    first.unmount();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([{ id: 'x', name: 'Another tax', active: 'Y' }]));
    render(<PopupMultiSelector selector="tax" label="Taxes" value="n1" displayNames={['IVA Normal']} items={items} onChange={onChange} />);
    await user.click(screen.getByText('editSelection'));
    await waitFor(() => expect(screen.getAllByTestId('PopupMultiSelector__option')).toHaveLength(2));
    const [pinned, other] = screen.getAllByTestId('PopupMultiSelector__option');
    expect(within(pinned).getByTestId('PopupMultiSelector__inactive')).toBeInTheDocument();
    expect(within(other).queryByTestId('PopupMultiSelector__inactive')).toBeNull();
    // Kept as it was, the row's flag goes back out with the next confirm.
    await user.click(screen.getByText('accept'));
    expect(onChange.mock.calls.at(-1)[3]).toEqual([{ id: 'n1', name: 'IVA Normal', active: 'N' }]);
  });

  it('pins a committed row with no marker when the host passes no items', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([{ id: 'x', name: 'Another tax', active: 'Y' }]));
    render(<PopupMultiSelector selector="tax" label="Taxes" value="n1" displayNames={['IVA Normal']} onChange={vi.fn()} />);
    await user.click(screen.getByText('editSelection'));
    await waitFor(() => expect(screen.getAllByTestId('PopupMultiSelector__option')).toHaveLength(2));
    expect(screen.queryByTestId('PopupMultiSelector__inactive')).toBeNull();
  });
});

// ETP-6618 (QA pass 1): `secondaryKey` names a row's second value (the contact's tax id) to tell same-name rows apart.
describe('PopupMultiSelector — secondaryKey and title (ETP-6618)', () => {
  const ROWS = [{ id: 'a', name: 'Acme', identifier: 'B111' }, { id: 'b', name: 'Acme', identifier: '' }, { id: 'c', name: 'Beta' }];

  it.each([
    ['identifier', ['B111', null, null]],
    [undefined, [null, null, null]],
  ])('with secondaryKey=%s shows the muted value only on rows that carry one', async (secondaryKey, expected) => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse(ROWS));
    render(<PopupMultiSelector selector="bpartner" label="Contacts" onChange={vi.fn()} secondaryKey={secondaryKey} />);
    await user.click(screen.getByText('Contacts'));
    await waitFor(() => expect(screen.getAllByTestId('PopupMultiSelector__option')).toHaveLength(3));
    const shown = screen.getAllByTestId('PopupMultiSelector__option')
      .map((row) => within(row).queryByTestId('PopupMultiSelector__secondary')?.textContent ?? null);
    expect(shown).toEqual(expected);
  });

  it('titles the popup with one text node, prefix and label separated by a space', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValue(makeSelectorResponse([]));
    render(<PopupMultiSelector selector="bpartner" label="Contacts" onChange={vi.fn()} />);
    await user.click(screen.getByText('Contacts'));
    const title = within(screen.getByTestId('dialog')).getByRole('heading');
    expect([title.childNodes.length, title.textContent]).toEqual([1, 'selectLabelPrefix Contacts']);
  });
});

// ETP-6618: opt-in `paged` — limit/offset requests, an end-of-list sentinel, id dedupe, stale-answer drop and retry.
describe('PopupMultiSelector — paged list (ETP-6618)', () => {
  const RealIntersectionObserver = globalThis.IntersectionObserver;
  let observers;
  const row = (id) => ({ id, name: `Row ${id}` });
  const page = (ids, hasMore) => makeSelectorResponse(ids.map(row), { hasMore });
  const failed = () => ({ ok: false, status: 500, json: () => Promise.resolve({}) });
  const selectorUrls = () => globalThis.fetch.mock.calls.map(([url]) => url).filter((url) => url.includes('/sws/report-selectors/'));
  const paramsOf = (url) => new URL(url, 'http://localhost').searchParams;
  const rowNames = () => screen.queryAllByTestId('PopupMultiSelector__option').map((r) => r.textContent);
  // Fires the live end-of-list observer, as the browser does when the sentinel scrolls into view.
  const scrollToEnd = () => act(() => { observers.filter((o) => o.live).at(-1).callback([{ isIntersecting: true }]); });
  // Answers each request by its offset (and query): `byOffset[offset]` is a response or a function returning one.
  const serve = (byOffset, byQuery = {}) => {
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      const p = paramsOf(url);
      const answer = p.get('q') ? byQuery[p.get('q')] : byOffset[p.get('offset') ?? '0'];
      return Promise.resolve(typeof answer === 'function' ? answer() : answer);
    });
  };
  const open = async (user, props = {}) => {
    render(<PopupMultiSelector selector="tax" label="Taxes" onChange={vi.fn()} paged {...props} />);
    await user.click(screen.getByText(props.value ? 'editSelection' : 'Taxes'));
  };

  beforeEach(() => {
    observers = [];
    globalThis.IntersectionObserver = class {
      constructor(callback) { this.callback = callback; this.live = true; observers.push(this); }
      observe() {}
      unobserve() {}
      disconnect() { this.live = false; }
    };
  });
  afterEach(() => {
    globalThis.IntersectionObserver = RealIntersectionObserver;
    vi.restoreAllMocks();
  });

  it('asks for limit/offset and appends the next page at the end of the list, listing a repeated id once', async () => {
    const user = userEvent.setup();
    serve({ 0: page(['a', 'b'], true), 2: page(['b', 'c'], true) });
    await open(user);
    await waitFor(() => expect(rowNames()).toEqual(['Row a', 'Row b']));
    expect(paramsOf(selectorUrls()[0]).get('limit')).toBe('20');
    expect(paramsOf(selectorUrls()[0]).get('offset')).toBe('0');
    expect(screen.getByTestId('PopupMultiSelector__more')).toBeInTheDocument();
    scrollToEnd();
    await waitFor(() => expect(rowNames()).toEqual(['Row a', 'Row b', 'Row c']));
    expect(paramsOf(selectorUrls()[1]).get('offset')).toBe('2');
    expect(screen.getByTestId('PopupMultiSelector__more')).toBeInTheDocument(); // the page added a row and hasMore holds
  });

  it.each([
    ['the server answers hasMore:false', page(['c'], false), ['Row a', 'Row b', 'Row c']],
    ['the page adds no new row, even with hasMore:true', page(['a', 'b'], true), ['Row a', 'Row b']],
  ])('stops paging when %s', async (_name, second, expected) => {
    const user = userEvent.setup();
    serve({ 0: page(['a', 'b'], true), 2: second });
    await open(user);
    await waitFor(() => expect(rowNames()).toEqual(['Row a', 'Row b']));
    scrollToEnd();
    await waitFor(() => expect(selectorUrls()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('PopupMultiSelector__more')).toBeNull());
    expect(rowNames()).toEqual(expected);
  });

  it('restarts a new search from offset 0 and drops the answer of the page still in flight', async () => {
    const user = userEvent.setup();
    let answerLatePage;
    const latePage = new Promise((resolve) => { answerLatePage = resolve; });
    serve({ 0: page(['a', 'b'], true), 2: () => latePage }, { z: page(['z'], false) });
    await open(user);
    await waitFor(() => expect(rowNames()).toEqual(['Row a', 'Row b']));
    scrollToEnd();
    await waitFor(() => expect(selectorUrls()).toHaveLength(2));
    await user.type(screen.getByLabelText('search'), 'z');
    await waitFor(() => expect(rowNames()).toEqual(['Row z']));
    const searchUrl = paramsOf(selectorUrls().at(-1));
    expect([searchUrl.get('q'), searchUrl.get('offset')]).toEqual(['z', '0']);
    await act(async () => { answerLatePage(page(['late'], true)); await latePage; });
    expect(rowNames()).toEqual(['Row z']);
  });

  it('shows the error and a retry when a later page fails, with no sentinel; retry loads that page', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    serve({ 0: page(['a'], true), 1: () => (++attempts === 1 ? failed() : page(['b'], false)) });
    await open(user);
    await waitFor(() => expect(rowNames()).toEqual(['Row a']));
    scrollToEnd();
    expect(await screen.findByTestId('PopupMultiSelector__loadMoreError')).toHaveTextContent('searchPopupError');
    expect(screen.queryByTestId('PopupMultiSelector__more')).toBeNull();
    expect(rowNames()).toEqual(['Row a']);
    await user.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(rowNames()).toEqual(['Row a', 'Row b']));
    expect(screen.queryByTestId('PopupMultiSelector__loadMoreError')).toBeNull();
    expect(selectorUrls().map((url) => paramsOf(url).get('offset'))).toEqual(['0', '1', '1']);
  });

  it('shows the error and a retry (not "no results") when the first page fails; retry asks offset 0 again', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    serve({ 0: () => (++attempts === 1 ? failed() : page(['a'], false)) });
    await open(user);
    expect(await screen.findByTestId('PopupMultiSelector__loadMoreError')).toHaveTextContent('searchPopupError');
    expect(screen.queryByText('noResults')).toBeNull();
    expect(screen.queryByTestId('PopupMultiSelector__more')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(rowNames()).toEqual(['Row a']));
    expect(screen.queryByTestId('PopupMultiSelector__loadMoreError')).toBeNull();
    expect(selectorUrls().map((url) => paramsOf(url).get('offset'))).toEqual(['0', '0']);
  });

  it('lists a pinned committed row once when a later page returns it', async () => {
    const user = userEvent.setup();
    serve({ 0: page(['x'], true), 1: makeSelectorResponse([{ id: 't1', name: 'IVA Normal' }, row('y')], { hasMore: false }) });
    await open(user, { value: 't1', displayNames: ['IVA Normal'] });
    await waitFor(() => expect(rowNames()).toEqual(['IVA Normal', 'Row x']));
    scrollToEnd();
    await waitFor(() => expect(rowNames()).toEqual(['IVA Normal', 'Row x', 'Row y']));
    expect(screen.getByRole('checkbox', { name: 'IVA Normal' })).toBeChecked();
  });

  describe('default (no paged prop)', () => {
    it('pages by default, joining limit/offset to the extra query', async () => {
      const user = userEvent.setup();
      serve({ 0: page(['a'], false) });
      render(<PopupMultiSelector selector="product" label="Products" onChange={vi.fn()} extraQuery="&categoryIds=c1,c2" />);
      await user.click(screen.getByText('Products'));
      await waitFor(() => expect(rowNames()).toEqual(['Row a']));
      const first = paramsOf(selectorUrls()[0]);
      expect([first.get('categoryIds'), first.get('limit'), first.get('offset')]).toEqual(['c1,c2', '20', '0']);
    });
  });

  describe('unpaged (paged={false})', () => {
    it('asks without limit/offset and offers no sentinel even when the server says hasMore', async () => {
      const user = userEvent.setup();
      serve({ 0: page(['a'], true) });
      await open(user, { paged: false });
      await waitFor(() => expect(rowNames()).toEqual(['Row a']));
      const first = paramsOf(selectorUrls()[0]);
      expect([first.has('limit'), first.has('offset')]).toEqual([false, false]);
      expect(screen.queryByTestId('PopupMultiSelector__more')).toBeNull();
    });

    it('still shows "no results" and no retry when the first page fails', async () => {
      const user = userEvent.setup();
      serve({ 0: failed() });
      await open(user, { paged: false });
      expect(await screen.findByText('noResults')).toBeInTheDocument();
      expect(screen.queryByTestId('PopupMultiSelector__loadMoreError')).toBeNull();
    });
  });
});
