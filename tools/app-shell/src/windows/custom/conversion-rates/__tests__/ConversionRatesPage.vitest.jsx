// @covers tools/app-shell/src/windows/custom/conversion-rates/ConversionRatesPage.jsx

vi.mock('@/i18n', () => ({
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useUI: () => (key) => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'es_ES', setLocale: vi.fn() }),
}));

const route = vi.hoisted(() => ({ search: '' }));
vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(route.search), vi.fn()],
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

// Stable across renders, as the real hook: a new function each render would re-run every load effect.
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetch }));
vi.mock('@/hooks/useCurrency.jsx', () => ({ useCurrency: () => 'EUR', useCurrencyId: () => 'eur-id' }));
vi.mock('@/hooks/useCopyLinkAction.js', () => ({ useCopyPageLink: () => vi.fn() }));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: () => {} }));

// Toolbar and drawers are out of scope: stubs that render nothing.
vi.mock('@etendo-ai/app-shell-core/components/ui/distinct-values-filter.jsx', () => ({ DistinctValuesFilter: () => null }));
vi.mock('@/components/ui/date-field', () => ({ DateField: () => null }));
vi.mock('@/components/contract-ui/RefreshButton.jsx', () => ({ RefreshButton: () => null }));
vi.mock('@/components/contract-ui/ListSortPopover.jsx', () => ({ ListSortPopover: () => null }));
const printing = vi.hoisted(() => ({ drawer: null, download: null, downloads: [] }));
vi.mock('@/components/contract-ui/ReportDrawer.jsx', () => ({
  default: (props) => { printing.drawer = props; return null; },
}));
vi.mock('@/components/contract-ui/ListDownloadMenu.jsx', () => ({
  default: (props) => { printing.download = props; printing.downloads.push(props); return null; },
}));
vi.mock('../ManualRateDialog.jsx', () => ({ ManualRateDialog: () => null, DIALOG_MODES: {} }));

const DELETE_ROW = vi.hoisted(() => ({
  id: 'rate-1', toCurrency: 'usd-id', validFromDate: '2026-11-01T00:00:00', sMFCRSynced: false,
}));

// The list exposes its delete action and the name of each listed currency; the confirm dialog
// exposes its confirm button.
vi.mock('../CurrencyRatesList.jsx', () => ({
  CurrencyRatesList: ({ onDelete, entries }) => (
    <>
      <button type="button" data-testid="stub-row-delete" onClick={() => onDelete(DELETE_ROW)}>delete</button>
      {entries.map((e) => <span key={e.currencyId} data-testid={`stub-name-${e.isoCode}`}>{e.name}</span>)}
    </>
  ),
}));
vi.mock('@/components/contract-ui/DeleteConfirmDialog.jsx', () => ({
  DeleteConfirmDialog: ({ open, onConfirm }) => (open
    ? <button type="button" data-testid="stub-delete-confirm" onClick={onConfirm}>confirm</button>
    : null),
}));

const api = vi.hoisted(() => ({
  fetchCurrentRates: vi.fn(),
  fetchHistory: vi.fn(),
  deleteManualRate: vi.fn(),
  fetchServerClock: vi.fn(),
  fetchManualCurrencyOptions: vi.fn(),
}));
vi.mock('../conversionRatesApi.js', () => api);

import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConversionRatesPage from '../ConversionRatesPage.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  route.search = '';
  api.fetchCurrentRates.mockResolvedValue([]);
  api.fetchHistory.mockResolvedValue([]);
  api.fetchServerClock.mockResolvedValue({ now: '2026-11-20T10:00:00', timeZone: 'UTC' });
  api.fetchManualCurrencyOptions.mockResolvedValue([]);
});

describe('ConversionRatesPage — currency names', () => {
  it('a currency with no rate in force shows the server name, not the Intl one', async () => {
    api.fetchHistory.mockResolvedValue([
      { id: 'r-jpy', toCurrency: 'jpy-id', 'toCurrency$_identifier': 'JPY', validFromDate: '2026-11-01T00:00:00' },
    ]);
    api.fetchManualCurrencyOptions.mockResolvedValue([{ id: 'jpy-id', isoCode: 'JPY', name: 'Yen Japonés', symbol: '¥' }]);
    render(<ConversionRatesPage apiBaseUrl="/sws/neo/conversion-rates" />);

    await waitFor(() => expect(screen.getByTestId('stub-name-JPY')).toHaveTextContent('Yen Japonés'));
    expect(api.fetchManualCurrencyOptions.mock.calls[0][2]).toEqual({ withoutRates: false });
  });
});

describe('ConversionRatesPage — delete confirmation', () => {
  it('a fast double click on Eliminar sends one delete', async () => {
    const user = userEvent.setup();
    let resolveDelete;
    api.deleteManualRate.mockImplementation(() => new Promise((r) => { resolveDelete = r; }));
    render(<ConversionRatesPage apiBaseUrl="/sws/neo/conversion-rates" />);

    await user.click(screen.getByTestId('stub-row-delete'));
    const confirm = await screen.findByTestId('stub-delete-confirm');
    act(() => {
      confirm.click();
      confirm.click();
    });

    expect(api.deleteManualRate).toHaveBeenCalledTimes(1);
    expect(api.deleteManualRate.mock.calls[0][1]).toBe('rate-1');
    await act(async () => { resolveDelete({ ok: true, status: 200 }); });
    await waitFor(() => expect(screen.queryByTestId('stub-delete-confirm')).not.toBeInTheDocument());
    expect(api.deleteManualRate).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('convRateDeleted');
  });
});

describe('ConversionRatesPage — direct download', () => {
  it('exports the filtered rows, columns and filters it passes to the print drawer', async () => {
    const user = userEvent.setup();
    route.search = 'currency=jpy-id';
    api.fetchHistory.mockResolvedValue([
      { id: 'r-jpy', toCurrency: 'jpy-id', 'toCurrency$_identifier': 'JPY', validFromDate: '2026-11-01T00:00:00' },
      { id: 'r-usd', toCurrency: 'usd-id', 'toCurrency$_identifier': 'USD', validFromDate: '2026-11-01T00:00:00' },
    ]);
    render(<ConversionRatesPage apiBaseUrl="/sws/neo/conversion-rates" />);
    await waitFor(() => expect(screen.getByTestId('stub-name-JPY')).toBeInTheDocument());

    await user.click(screen.getByTestId('convrate-print'));

    const exported = printing.download.getRows();
    expect(exported.length).toBeGreaterThan(0);
    expect(exported).toEqual(printing.drawer.rows);
    expect(JSON.stringify(exported)).not.toContain('USD');
    expect(printing.download.columns).toBe(printing.drawer.columns);
    expect(printing.download.activeFilters).toBe(printing.drawer.activeFilters);
  });

  it.each([
    ['desktop', 1280, false],
    ['phone', 500, true],
  ])('with room for every action, a %s viewport (%ipx) gives Export compact=%s', async (_label, innerWidth, compact) => {
    const original = window.innerWidth;
    window.innerWidth = innerWidth;
    // jsdom has no layout: only the toolbar row has a width, so everything fits in it.
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function stubRect() {
      return { width: this.dataset?.testid === 'convrate-toolbar' ? 1600 : 0 };
    });
    try {
      render(<ConversionRatesPage apiBaseUrl="/sws/neo/conversion-rates" />);
      await waitFor(() => expect(printing.download.disabled).toBe(false));
      expect(printing.download.compact).toBe(compact);
    } finally {
      rect.mockRestore();
      window.innerWidth = original;
    }
  });
});

describe('ConversionRatesPage — Export waits for the rows of the shown filters', () => {
  const ROW = { id: 'r-jpy', toCurrency: 'jpy-id', 'toCurrency$_identifier': 'JPY', validFromDate: '2026-11-01T00:00:00' };
  const page = () => <ConversionRatesPage apiBaseUrl="/sws/neo/conversion-rates" />;
  const isDisabled = () => printing.download.disabled;

  it('is disabled on first load and enabled when the rows arrive', async () => {
    let arrive;
    api.fetchHistory.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
    render(page());
    expect(isDisabled()).toBe(true);
    await waitFor(() => expect(api.fetchHistory).toHaveBeenCalled());
    expect(isDisabled()).toBe(true);

    await act(async () => { arrive([ROW]); });

    expect(isDisabled()).toBe(false);
  });

  it('stays disabled after a failed load', async () => {
    api.fetchHistory.mockRejectedValue(new Error('boom'));
    render(page());

    await waitFor(() => expect(api.fetchHistory).toHaveBeenCalled());
    await act(async () => {});

    expect(isDisabled()).toBe(true);
  });

  it.each([
    ['period', 'period=thisYear'],
    ['status', 'status=HISTORIC'],
  ])('is never enabled with the old rows after the %s changes', async (_filter, search) => {
    api.fetchHistory.mockResolvedValue([ROW]);
    const { rerender } = render(page());
    await waitFor(() => expect(isDisabled()).toBe(false));
    let arrive;
    api.fetchHistory.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
    printing.downloads = [];

    route.search = search;
    rerender(page());

    // Every render since the change, the first one included: the header already names the new filter.
    await waitFor(() => expect(arrive).toBeDefined());
    expect(printing.downloads.length).toBeGreaterThan(0);
    expect(printing.downloads.filter((p) => !p.disabled)).toHaveLength(0);

    await act(async () => { arrive([ROW]); });
    expect(isDisabled()).toBe(false);
  });
});
