// @covers tools/app-shell/src/components/contract-ui/ReportDrawer.jsx
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Mock i18n hooks. useUI is wrapped in vi.fn() (rather than a bare arrow
// factory) so the ETP-5300 translation-regression describe below can swap in
// a Spanish translator via mockImplementation() and prove the labels reach
// the jsreport payload — every other describe keeps the default English
// pass-through (key => key) untouched.
const identity = vi.hoisted(() => (key) => key);
vi.mock('@/i18n', () => ({
  useUI: vi.fn(() => identity),
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useLocale: () => ({}),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
  getStoredLocale: () => 'es_ES',
}));

// Mock useAnimatedOpen to just pass through
vi.mock('@/lib/useAnimatedOpen.js', () => ({
  useAnimatedOpen: (open) => ({
    shouldRender: open,
    isClosing: false,
  }),
}));

// Mock resolveIdentifier and statusBadge
vi.mock('@/lib/resolveIdentifier.js', () => ({
  resolveIdentifier: (row, key) => row?.[key] ?? '',
}));

vi.mock('@/lib/statusBadge.js', () => ({
  statusLabel: (raw) => raw,
}));

// Mock global fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

import { useUI } from '@/i18n';
import ReportDrawer from '../ReportDrawer.jsx';
import { buildPrintable } from '../../../../../../templates/reports/printables.js';
import { buildListingHelpers } from '../../../../../../templates/reports/listingTemplate.js';
import Handlebars from 'handlebars';

const BASE_PROPS = {
  open: true,
  onClose: vi.fn(),
  windowName: 'sales-order',
  columns: [
    { key: 'documentNo', label: 'Document No', type: 'string' },
    { key: 'grandTotal', label: 'Total', type: 'amount' },
  ],
  title: 'Sales Orders Report',
  apiBaseUrl: 'http://localhost:8080/etendo/neo',
  entity: 'sales-order',
  token: 'test-token',
  activeFilters: [],
};

describe('ReportDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: jsreport not available, API returns empty data
    mockFetch.mockImplementation((url) => {
      if (url.includes('/api/reports/printables')) {
        return Promise.resolve({ ok: false });
      }
      // Data fetch
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          response: {
            data: [
              { id: '1', documentNo: 'SO-001', grandTotal: 100 },
            ],
          },
        }),
      });
    });
  });

  it('returns null when open is false', () => {
    const { container } = render(
      <ReportDrawer {...BASE_PROPS} open={false} />
    );
    expect(container.innerHTML).toBe('');
  });

  it('sends one column per key and only the displayed row values', async () => {
    const columns = [...BASE_PROPS.columns, { key: 'grandTotal', label: 'Repeated' }];
    render(<ReportDrawer {...BASE_PROPS} columns={columns} />);
    const preview = () => mockFetch.mock.calls.find(([path]) => path === '/api/reports/printables');
    await waitFor(() => expect(preview()).toBeDefined());
    const payload = JSON.parse(preview()[1].body);
    expect(payload.columns).toEqual(BASE_PROPS.columns);
    expect(payload.rows).toEqual([{ documentNo: 'SO-001', grandTotal: '100,00' }]);
  });

  it('renders the report title when open', async () => {
    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => {
      expect(screen.getByText('Sales Orders Report')).toBeInTheDocument();
    });
  });

  it('renders format buttons (preview, pdf, excel, csv)', async () => {
    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => {
      expect(screen.getByText('preview')).toBeInTheDocument();
      expect(screen.getByText('pdf')).toBeInTheDocument();
      expect(screen.getByText('excel')).toBeInTheDocument();
      expect(screen.getByText('csv')).toBeInTheDocument();
    });
  });

  it('renders the print button', async () => {
    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => {
      expect(screen.getByText('print')).toBeInTheDocument();
    });
  });

  it('calls onClose when close button is clicked', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<ReportDrawer {...BASE_PROPS} onClose={onClose} />);
    // Find the close button (X icon button, last button in the toolbar)
    const buttons = document.querySelectorAll('button');
    const closeBtn = Array.from(buttons).pop();
    if (closeBtn) {
      await user.click(closeBtn);
      expect(onClose).toHaveBeenCalled();
    }
  });

  it('shows jsreport unavailable banner when jsreport is down', async () => {
    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => {
      expect(screen.getByText('reportServiceUnavailable')).toBeInTheDocument();
    });
  });

  it('renders the iframe for preview', () => {
    render(<ReportDrawer {...BASE_PROPS} />);
    const iframe = screen.getByTitle('Report Preview');
    expect(iframe).toBeInTheDocument();
  });

  it('shows record count after data loads', async () => {
    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => {
      const recordsText = screen.queryByText(/1.*records/);
      // The records text might show as "1 records" from our mock
      expect(recordsText).toBeTruthy();
    });
  });

  it('renders backdrop that calls onClose on click', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<ReportDrawer {...BASE_PROPS} onClose={onClose} />);
    // Backdrop is the first fixed div with bg-black/30
    const backdrop = document.querySelector('.fixed.bg-black\\/30, [class*="bg-black"]');
    if (backdrop) {
      await user.click(backdrop);
      expect(onClose).toHaveBeenCalled();
    }
  });
});

describe('ReportDrawer — ETP-5300 preview re-render regression', () => {
  // This describe manages its own fetch mock per-test (mockReportService),
  // so calls must not accumulate across tests — the top-level describe's
  // beforeEach does not apply here (sibling describe block).
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mockReportService({ serviceOk = true } = {}) {
    mockFetch.mockImplementation((url, options) => {
      if (url === '/api/reports/printables') {
        if (!serviceOk) return Promise.resolve({ ok: false, status: 503 });
        if (JSON.parse(options.body).format === 'pdf') {
          return Promise.resolve(new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }));
        }
        return Promise.resolve(new Response('<html><body>report</body></html>'));
      }
      // Entity data fetch (fetchAllRecords via apiFetch)
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          response: { data: [{ id: '1', documentNo: 'SO-001', grandTotal: 100 }] },
        }),
      });
    });
  }

  // Number of render/export calls sent to jsreport so far. We assert on this
  // observable side effect rather than iframe DOM content — jsdom's
  // iframe.onload / contentDocument.write behavior is unreliable in tests.
  function renderCallCount() {
    return mockFetch.mock.calls.filter(
      ([url]) => typeof url === 'string' && url.includes('/api/reports/printables')
    ).length;
  }

  it('re-clicking the preview button re-renders the report on every click', async () => {
    const user = userEvent.setup();
    mockReportService();

    render(<ReportDrawer {...BASE_PROPS} />);

    // Wait past the initial automatic preview render. jsreportAvailable starts
    // as null (before the ping resolves), so the very first render pass may
    // take the local-HTML fallback branch; the effect re-runs once
    // jsreportAvailable flips to true and only then hits jsreport.
    await waitFor(() => expect(renderCallCount()).toBeGreaterThanOrEqual(1));

    const previewButton = screen.getByText('preview');

    // Snapshot the count right before each click rather than asserting a fixed
    // absolute total, since the exact number of pre-click renders depends on
    // effect-rerun timing (jsreportAvailable/reportRows resolution order).
    const before1 = renderCallCount();
    await user.click(previewButton);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThan(before1));

    const before2 = renderCallCount();
    await user.click(previewButton);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThan(before2));
  });

  it('clicking preview when it is already the active format still triggers a re-render', async () => {
    const user = userEvent.setup();
    mockReportService();

    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThanOrEqual(1));

    // activeFormat is already 'preview' (the component's initial state) — this
    // click produces NO activeFormat value transition. The fix must not rely
    // on such a transition to re-fire the render effect (that's what
    // previewNonce is for).
    const previewButton = screen.getByText('preview');
    const before = renderCallCount();
    await user.click(previewButton);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThan(before));
  });

  it('PDF then preview still redisplays the report', async () => {
    const user = userEvent.setup();
    mockReportService();
    URL.createObjectURL = vi.fn(() => 'blob:generated');
    URL.revokeObjectURL = vi.fn();

    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThanOrEqual(1));

    const pdfButton = screen.getByText('pdf');
    await waitFor(() => expect(pdfButton).not.toBeDisabled());

    const beforePdf = renderCallCount();
    await user.click(pdfButton);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThan(beforePdf));

    const previewButton = screen.getByText('preview');
    const beforePreview = renderCallCount();
    await user.click(previewButton);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThan(beforePreview));
  });

  it('sandboxes the preview iframe and shows the PDF in a separate frame typed as PDF', async () => {
    const user = userEvent.setup();
    mockReportService();
    URL.createObjectURL = vi.fn(() => 'blob:generated');
    URL.revokeObjectURL = vi.fn();

    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThanOrEqual(1));
    const preview = screen.getByTitle('Report Preview');
    expect(preview.getAttribute('sandbox')).toBe('allow-same-origin allow-modals');

    await waitFor(() => expect(screen.getByText('pdf')).not.toBeDisabled());
    await user.click(screen.getByText('pdf'));

    const pdf = await screen.findByTitle('PDF Preview');
    expect(pdf.getAttribute('src')).toBe('blob:generated');
    // Whatever content type the server answered, the unsandboxed frame only ever gets a PDF.
    expect(URL.createObjectURL.mock.calls[0][0].type).toBe('application/pdf');
    // The sandboxed frame is never navigated to the blob.
    expect(preview.getAttribute('src')).toBeNull();

    await user.click(screen.getByText('preview'));
    expect(screen.queryByTitle('PDF Preview')).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:generated');
  });

  it('does not attach a late listing export to a reopened drawer', async () => {
    const user = userEvent.setup();
    mockReportService();
    URL.createObjectURL = vi.fn(() => 'blob:stale');
    const { rerender } = render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => expect(screen.getByText('pdf')).toBeEnabled());
    let complete;
    mockFetch.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    await user.click(screen.getByText('pdf'));
    rerender(<ReportDrawer {...BASE_PROPS} open={false} />);
    rerender(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => expect(screen.getByText('pdf')).toBeEnabled());
    await act(async () => complete(new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } })));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('releases the PDF when replaced, when switching to HTML and when closed', async () => {
    const user = userEvent.setup();
    mockReportService();
    let index = 0;
    URL.createObjectURL = vi.fn(() => 'blob:listing-' + ++index);
    URL.revokeObjectURL = vi.fn();
    const { rerender } = render(<ReportDrawer {...BASE_PROPS} />);
    const showPdf = async () => {
      const pdf = screen.getByText('pdf');
      await waitFor(() => expect(pdf).toBeEnabled());
      await user.click(pdf);
      await waitFor(() => expect(pdf).toBeEnabled());
    };
    await showPdf();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await showPdf();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:listing-1');
    await user.click(screen.getByText('preview'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:listing-2');
    await showPdf();
    rerender(<ReportDrawer {...BASE_PROPS} open={false} />);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:listing-3');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
  });

  it('reopening the drawer after switching format resets activeFormat back to preview', async () => {
    const user = userEvent.setup();
    mockReportService();

    const { rerender } = render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => expect(renderCallCount()).toBeGreaterThanOrEqual(1));

    // Switch away from the default 'preview' format.
    // The shown format says so through aria-pressed, never with the primary style: that one is Print's.
    const primaryButtons = () => screen.getAllByRole('button')
      .filter((button) => /(^|\s)bg-primary(\s|$)/.test(button.className)).map((button) => button.textContent);
    const preview = screen.getByText('preview').closest('button');
    expect(preview).toHaveAttribute('aria-pressed', 'true');
    expect(primaryButtons()).toEqual(['print']);
    const pdfButton = screen.getByText('pdf').closest('button');
    await waitFor(() => expect(pdfButton).not.toBeDisabled());
    expect(pdfButton).toHaveAttribute('aria-pressed', 'false');
    // Excel and CSV only download: they are never the shown format.
    for (const name of ['excel', 'csv']) {
      expect(screen.getByText(name).closest('button')).not.toHaveAttribute('aria-pressed');
    }
    await user.click(pdfButton);
    await waitFor(() => expect(pdfButton).toHaveAttribute('aria-pressed', 'true'));
    expect(pdfButton).toHaveClass('bg-card', 'border');
    expect(preview).toHaveAttribute('aria-pressed', 'false');
    expect(primaryButtons()).toEqual(['print']);

    // Close the drawer. Per the fix's comment (ETP-5300, Lea's QA comment),
    // ListView always renders <ReportDrawer/> and only toggles `open` — the
    // component itself is never unmounted — so `rerender` (not a fresh
    // `render`) is the faithful way to reproduce the bug here.
    rerender(<ReportDrawer {...BASE_PROPS} open={false} />);

    // Reopen.
    rerender(<ReportDrawer {...BASE_PROPS} open={true} />);

    await waitFor(() => {
      const previewButton = screen.getByText('preview').closest('button');
      expect(previewButton).toHaveAttribute('aria-pressed', 'true');
    });
    const pdfButtonAfterReopen = screen.getByText('pdf').closest('button');
    expect(pdfButtonAfterReopen).toHaveAttribute('aria-pressed', 'false');
  });

  it('the offline preview keeps export disabled and retries the authenticated endpoint', async () => {
    const user = userEvent.setup();
    mockReportService({ serviceOk: false });

    render(<ReportDrawer {...BASE_PROPS} />);
    await waitFor(() => {
      expect(screen.getByText('reportServiceUnavailable')).toBeInTheDocument();
    });

    const previewButton = screen.getByText('preview');
    await waitFor(() => expect(previewButton).not.toBeDisabled());

    await user.click(previewButton);

    expect(renderCallCount()).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('button', { name: 'pdf' })).toBeDisabled();
  });
});

describe('ReportDrawer — embedded jsreport HELPERS_CODE formatCurrency', () => {
  it('uses the canonical helper builder only on the server', async () => {
    const { buildJsreportHelpersString } = await import('../../../../../../templates/reports/helpers/report-html-helpers.js');
    expect(buildListingHelpers()).toContain(buildJsreportHelpersString());
  });

  it('the resulting HELPERS_CODE actually groups thousands correctly (real function, not a stub)', async () => {
    const { buildJsreportHelpersString } = await import('../../../../../../templates/reports/helpers/report-html-helpers.js');
    const built = buildJsreportHelpersString();
    const startIdx = built.indexOf('function formatCurrency(');
    const braceStart = built.indexOf('{', startIdx);
    let depth = 0, i = braceStart;
    for (; i < built.length; i++) {
      if (built[i] === '{') depth++;
      else if (built[i] === '}') { depth--; if (depth === 0) break; }
    }
    const groupStart = built.indexOf('function __groupEsEs(');
    const groupBraceStart = built.indexOf('{', groupStart);
    let gDepth = 0, gi = groupBraceStart;
    for (; gi < built.length; gi++) {
      if (built[gi] === '{') gDepth++;
      else if (built[gi] === '}') { gDepth--; if (gDepth === 0) break; }
    }
    const fn = new Function(`${built.slice(groupStart, gi + 1)}\n${built.slice(startIdx, i + 1)}; return formatCurrency;`)();
    expect(fn(1355.2)).toBe('1.355,20');
  });
});

describe('ReportDrawer — ETP-5300 translated report labels (Lea QA follow-up)', () => {
  // Reproduces the bug the user found live: "records", "Filters:", "Yes"/"No",
  // "Total: … records" and "Generated by Etendo Go" were hardcoded English
  // literals in the jsreport payload/template regardless of the app locale.
  // The fix threads `reportLabels` (sourced from `ui()`) into the payload's
  // `data.meta` — asserted here directly on the JSON body sent to
  // `/api/reports/printables`, since that is what the server-side Handlebars
  // template actually reads (the template itself is not executed in jsdom).
  const ES_LABELS = {
    records: 'registros',
    filters: 'Filtros',
    total: 'Total',
    reportGeneratedBy: 'Generado por Etendo Go',
    yes: 'Sí',
    no: 'No',
    report: 'Informe',
  };
  const esUi = (key) => ES_LABELS[key] ?? key;

  beforeEach(() => {
    vi.clearAllMocks();
    // Stable reference across renders, matching useUI()'s real memoization
    // contract (see reportLabels' useMemo comment in ReportDrawer.jsx).
    useUI.mockImplementation(() => esUi);
    mockFetch.mockImplementation((url) => {
      if (typeof url === 'string' && url.includes('/api/reports/printables')) {
        return Promise.resolve({
          ok: true,
          text: () => Promise.resolve('<html><body>report</body></html>'),
          blob: () => Promise.resolve(new Blob(['<html></html>'])),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          response: { data: [{ id: '1', documentNo: 'SO-001', grandTotal: 100 }] },
        }),
      });
    });
  });

  // Restore the default English pass-through so later tests/files are never
  // affected by this describe's override (clearAllMocks() clears call
  // history but not a previously-set mockImplementation).
  afterEach(() => {
    useUI.mockImplementation(() => identity);
  });

  function lastReportPayload() {
    const call = mockFetch.mock.calls
      .filter(([url]) => typeof url === 'string' && url.includes('/api/reports/printables'))
      .pop();
    if (!call) return null;
    const [, options] = call;
    return JSON.parse(options.body);
  }

  it('threads Spanish-translated labels into the jsreport payload meta instead of hardcoded English', async () => {
    render(<ReportDrawer {...BASE_PROPS} />);

    await waitFor(() => expect(lastReportPayload()).not.toBeNull());

    const request = lastReportPayload();
    expect(request).toEqual({
      kind: 'listing', format: 'html', spec: 'sales-order', locale: 'es_ES',
      meta: { title: BASE_PROPS.title, filters: [] },
      columns: BASE_PROPS.columns, rows: [{ documentNo: 'SO-001', grandTotal: '100,00' }],
    });
    const meta = buildPrintable(request).data.meta;
    expect(meta.generatedByLabel).toBe('Generado por Etendo');
    expect(meta.recordsLabel).toBe('registros');
    expect(meta.totalLabel).toBe('Total');
    expect(meta.filtersLabel).toBe('Filtros');
    expect(meta.yesLabel).toBe('Sí');
    expect(meta.noLabel).toBe('No');
  });

  it('falls back to the translated report title (not the hardcoded "Report") when no title prop is given', async () => {
    const { title, ...propsWithoutTitle } = BASE_PROPS;
    render(<ReportDrawer {...propsWithoutTitle} />);

    await waitFor(() => expect(lastReportPayload()).not.toBeNull());

    expect(lastReportPayload().meta.title).toBe('Informe');
  });
});

// ETP-6719 — the list export follows the UI locale: the payload says which, and the listing template writes
// typed number cells in Excel and keeps formatCurrency in the PDF.
describe('Server-owned listing template — locale and typed Excel cells (ETP-6719)', () => {
  const COLUMNS = [
    { key: 'name', label: 'Name', type: 'string' },
    { key: 'total', label: 'Total', type: 'amount' },
    { key: 'qty', label: 'Qty', type: 'quantity' },
  ];
  const ROWS = [{ name: 'A', total: -1234.5, qty: 3 }, { name: 'B', total: null, qty: 2.5 }];

  function render_(format, columns = COLUMNS, rows = ROWS) {
    return buildPrintable({
      kind: 'listing', format, spec: 'sales-order', locale: 'es_ES', meta: { title: 'T', filters: [] }, columns, rows,
    });
  }

  /** Compiles the exact template + helpers string the payload carries, as jsreport would. */
  function compile(payload) {
    const names = [...payload.template.helpers.matchAll(/^function\s+(\w+)\s*\(/gm)].map((m) => m[1]);
    const fns = new Function(`${payload.template.helpers}\nreturn { ${names.join(', ')} };`)();
    const hb = Handlebars.create();
    for (const [n, fn] of Object.entries(fns)) hb.registerHelper(n, fn);
    return hb.compile(payload.template.content)(payload.data);
  }

  it('puts the stored locale, the Excel flag and the numeric column types in meta', async () => {
    const xlsx = (render_('xlsx')).data.meta;
    expect(xlsx.locale).toBe('es_ES');
    expect(xlsx.isXlsx).toBe(true);
    expect(xlsx.numericTypes).toEqual({ number: true, price: true, quantity: true, decimal: true, integer: true });
    const pdf = (render_('pdf')).data.meta;
    expect(pdf.isXlsx).toBe(false);
    const csv = (render_('csv')).data.meta;
    expect(csv.locale).toBe('es_ES');
  });

  it('Excel: amount cells are typed numbers with the #,##0.00 format, an empty amount is a string cell', async () => {
    const html = compile(render_('xlsx'));
    expect(html).toContain('<td class="cell-amount" data-cell-type="number" data-cell-format-str="#,##0.00">-1234.5</td>');
    expect(html).toMatch(/<td class="cell-amount" data-cell-type="string" data-cell-format-str="#,##0\.00"><\/td>/);
    expect(html).not.toContain('1.234,50');
  });

  it('Excel: a `number` column is a typed number cell too', async () => {
    const payload = render_('xlsx', [{ key: 'n', label: 'N', type: 'number' }], [{ n: -3.5 }]);
    expect(compile(payload)).toContain('<td data-cell-type="number">-3.5</td>');
  });

  it('Excel: a quantity column is a typed number cell, a text column stays untyped', async () => {
    const html = compile(render_('xlsx'));
    expect(html).toContain('<td data-cell-type="number">3</td>');
    expect(html).toContain('<td data-cell-type="number">2.5</td>');
    expect(html).toContain('<td>A</td>');
  });

  it('PDF: the amount keeps going through formatCurrency, with no typed cell', async () => {
    const html = compile(render_('pdf'));
    expect(html).toMatch(/<td class="cell-amount">[^<]*1[.,]234[.,]50[^<]*<\/td>/);
    expect(html).not.toContain('data-cell-type');
  });

  it('CSV: BOM first, ";" separator and "," decimal for es_ES, amounts at two decimals, negatives not neutralized', async () => {
    const csv = compile(render_('csv'));
    expect(csv.charCodeAt(0)).toBe(0xFEFF);
    expect(csv.slice(1).split('\n')).toEqual(['Name;Total;Qty', 'A;-1234,50;3', 'B;;2,5', '']);
  });
});

describe('ReportDrawer — data fetch paging and list query', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockImplementation((url) => Promise.resolve(url.includes('/api/reports/printables')
      ? { ok: false }
      : { ok: true, json: () => Promise.resolve({ response: { data: [] } }) }));
  });

  it.each([
    ['a short third page ends the fetch', 400, ['0', '200', '400']],
    ['endless full pages stop at the 10,000 row cap', Infinity, Array.from({ length: 50 }, (_, i) => String(i * 200))],
  ])('sends the same _sortBy and filters on every page past the first batch of 200: %s', async (_name, lastStart, starts) => {
    const page = (n, from) => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}`, documentNo: `D${from + i}` }));
    mockFetch.mockImplementation((url) => {
      if (url.includes('/api/reports/printables')) return Promise.resolve({ ok: false });
      const start = Number(new URL(url, 'http://x').searchParams.get('_startRow'));
      const rows = start < lastStart ? page(200, start) : page(7, start);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: rows } }) });
    });
    render(<ReportDrawer {...BASE_PROPS}
      buildListQuery={() => new URLSearchParams('_sortBy=documentNo+desc&criteria=%5B1%5D')} />);
    const total = lastStart === Infinity ? 10000 : 407;
    await waitFor(() => expect(screen.getByText(`${total} records`)).toBeInTheDocument(), { timeout: 10000 });
    const params = mockFetch.mock.calls.map(([u]) => u)
      .filter(u => typeof u === 'string' && u.includes('_startRow='))
      .map(u => new URL(u, 'http://x').searchParams);
    expect(params.map(p => p.get('_startRow'))).toEqual(starts);
    expect(params.map(p => p.get('_sortBy'))).toEqual(starts.map(() => 'documentNo desc'));
    expect(params.map(p => p.get('criteria'))).toEqual(starts.map(() => '[1]'));
  }, 20000);

  it('sends the list query with its sort, custom-field sort included, on every page and drops only attrGrid', async () => {
    const gridQuery = '_sortBy=documentNo+desc&attrSortDef=A&attrSortDir=asc&criteria=%5B1%5D&active=true&attrGrid=true';
    const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, documentNo: `D${i}` }));
    mockFetch.mockImplementation((url) => Promise.resolve(url.includes('/api/reports/printables')
      ? { ok: false }
      : { ok: true, json: () => Promise.resolve({ response: { data: rows(/_startRow=0(&|$)/.test(url) ? 200 : 7) } }) }));
    render(<ReportDrawer {...BASE_PROPS} buildListQuery={() => new URLSearchParams(gridQuery)} />);
    await waitFor(() => expect(screen.getByText('207 records')).toBeInTheDocument());

    const pages = mockFetch.mock.calls.map(([u]) => u)
      .filter(u => typeof u === 'string' && u.includes('_startRow='))
      .map(u => Object.fromEntries(new URL(u, 'http://x').searchParams));
    const list = { _sortBy: 'documentNo desc', attrSortDef: 'A', attrSortDir: 'asc', criteria: '[1]', active: 'true' };
    expect(pages).toEqual([
      { ...list, _startRow: '0', _endRow: '199' },
      { ...list, _startRow: '200', _endRow: '399' },
    ]);
  });

  const native = { fieldName: 'documentStatus', operator: 'equals', value: 'CO' };
  const customLeaf = { attrFilter: { definitionId: 'A', operator: 'iContains', value: 'red & 50%' } };

  it.each([
    ['AND, as attrFilters', {
      attrFilters: JSON.stringify([customLeaf.attrFilter]),
      criteria: JSON.stringify([native]),
    }],
    ['OR, as attrFilter leaves of criteria', {
      criteria: JSON.stringify([{ _constructor: 'AdvancedCriteria', operator: 'or', criteria: [native, customLeaf] }]),
    }],
  ])('sends the custom-field filters of the list unchanged on every page (%s)', async (_name, filters) => {
    const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, documentNo: `D${i}` }));
    mockFetch.mockImplementation((url) => Promise.resolve(url.includes('/api/reports/printables')
      ? { ok: false }
      : { ok: true, json: () => Promise.resolve({ response: { data: rows(url.includes('_startRow=0&') ? 200 : 7) } }) }));
    render(<ReportDrawer {...BASE_PROPS} buildListQuery={() => new URLSearchParams(filters)} />);
    await waitFor(() => expect(screen.getByText('207 records')).toBeInTheDocument());

    const pages = mockFetch.mock.calls.map(([u]) => u)
      .filter(u => typeof u === 'string' && u.includes('_startRow='))
      .map(u => new URL(u, 'http://x').searchParams);
    expect(pages.map(p => p.get('_startRow'))).toEqual(['0', '200']);
    for (const page of pages) {
      expect(page.get('attrFilters')).toBe(filters.attrFilters ?? null);
      expect(page.get('criteria')).toBe(filters.criteria);
    }
  });
});

describe('ReportDrawer — the list query drives the refetch', () => {
  // Stable identities, as ListView's memoised columns are: only the list query may change.
  const PROPS = { ...BASE_PROPS, activeFilters: [] };
  const query = (value) => () => new URLSearchParams({ criteria: value });
  const ok = (ids) => ({ ok: true, json: () => Promise.resolve({ response: { data: ids.map(id => ({ id, documentNo: id })) } }) });
  let listResponses;

  const listUrls = () => mockFetch.mock.calls.map(([u]) => u)
    .filter(u => typeof u === 'string' && u.includes('_startRow='));
  const exportButtons = () => ['preview', 'pdf', 'excel', 'csv', 'print'].map(k => screen.getByText(k).closest('button'));

  beforeEach(() => {
    vi.clearAllMocks();
    listResponses = [];
    mockFetch.mockImplementation((url) => {
      if (url === '/api/reports/printables') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<html><body>rendered</body></html>') });
      }
      if (url.includes('_startRow=')) return Promise.resolve(listResponses.shift() ?? ok(['A', 'B']));
      return Promise.resolve(ok([]));
    });
  });

  it('refetches only when the query output changes, not when the builder is merely recreated', async () => {
    const { rerender } = render(<ReportDrawer {...PROPS} buildListQuery={query('one')} />);
    await waitFor(() => expect(screen.getByText('2 records')).toBeInTheDocument());

    rerender(<ReportDrawer {...PROPS} buildListQuery={query('one')} />);
    await waitFor(() => expect(screen.getByText('excel').closest('button')).not.toBeDisabled());
    expect(listUrls()).toHaveLength(1);

    listResponses.push(ok(['C']));
    rerender(<ReportDrawer {...PROPS} buildListQuery={query('two')} />);
    await waitFor(() => expect(screen.getByText('1 records')).toBeInTheDocument());
    expect(listUrls().map(u => new URL(u, 'http://x').searchParams.get('criteria'))).toEqual(['one', 'two']);
  });

  it('fetches again with the new order when only the sort of the open list changes', async () => {
    const sorted = (sortBy) => () => new URLSearchParams({ criteria: 'one', _sortBy: sortBy });
    const { rerender } = render(<ReportDrawer {...PROPS} buildListQuery={sorted('documentNo asc')} />);
    await waitFor(() => expect(screen.getByText('2 records')).toBeInTheDocument());

    listResponses.push(ok(['B', 'A', 'C']));
    rerender(<ReportDrawer {...PROPS} buildListQuery={sorted('documentNo desc')} />);
    await waitFor(() => expect(screen.getByText('3 records')).toBeInTheDocument());
    expect(listUrls().map(u => new URL(u, 'http://x').searchParams.get('_sortBy')))
      .toEqual(['documentNo asc', 'documentNo desc']);
  });

  it('drops the previous rows while refetching and keeps exports disabled when that refetch fails', async () => {
    const frameText = () => screen.getByTitle('Report Preview').contentDocument.documentElement?.textContent ?? '';
    const { rerender } = render(<ReportDrawer {...PROPS} buildListQuery={query('one')} />);
    await waitFor(() => exportButtons().forEach(b => expect(b).not.toBeDisabled()));
    await waitFor(() => expect(frameText()).toContain('rendered'));

    let failRefetch;
    listResponses.push(new Promise((_resolve, reject) => { failRefetch = reject; }));
    rerender(<ReportDrawer {...PROPS} buildListQuery={query('two')} />);
    await waitFor(() => expect(screen.getByText('loadingAllRecords')).toBeInTheDocument());
    expect(screen.queryByText('2 records')).not.toBeInTheDocument();
    exportButtons().forEach(b => expect(b).toBeDisabled());
    expect(frameText()).not.toContain('rendered');

    failRefetch(new Error('boom'));
    await waitFor(() => expect(screen.queryByText('loadingAllRecords')).not.toBeInTheDocument());
    expect(screen.queryByText('2 records')).not.toBeInTheDocument();
    exportButtons().forEach(b => expect(b).toBeDisabled());
  });

  it('reads again for a new filterRows, with nothing exportable until the newly filtered rows arrive', async () => {
    const buildListQuery = query('one');
    const onlyA = (rows) => rows.filter(row => row.id === 'A');
    const { rerender } = render(<ReportDrawer {...PROPS} buildListQuery={buildListQuery} />);
    await waitFor(() => exportButtons().forEach(b => expect(b).not.toBeDisabled()));

    let arrive;
    listResponses.push(new Promise((resolve) => { arrive = resolve; }));
    rerender(<ReportDrawer {...PROPS} buildListQuery={buildListQuery} filterRows={onlyA} />);
    await waitFor(() => expect(listUrls()).toHaveLength(2));
    expect(screen.queryByText('2 records')).not.toBeInTheDocument();
    exportButtons().forEach(b => expect(b).toBeDisabled());

    await act(async () => { arrive(ok(['A', 'B'])); });
    await waitFor(() => expect(screen.getByText('1 records')).toBeInTheDocument());
    await waitFor(() => exportButtons().forEach(b => expect(b).not.toBeDisabled()));
  });

  it('prints the provided rows without fetching, whatever the list query says', async () => {
    const rows = [{ id: 'P1', documentNo: 'P1' }];
    const { rerender } = render(<ReportDrawer {...PROPS} rows={rows} buildListQuery={query('one')} />);
    await waitFor(() => expect(screen.getByText('1 records')).toBeInTheDocument());

    rerender(<ReportDrawer {...PROPS} rows={rows} buildListQuery={query('two')} />);
    expect(screen.getByText('1 records')).toBeInTheDocument();
    expect(listUrls()).toEqual([]);
  });
});

// Every export path prints the text the grid cell shows; Excel and CSV keep amounts as numbers.
describe('ReportDrawer — cells read as the grid shows them (ETP-6745)', () => {
  const columns = [
    { key: 'posted', column: 'Posted', type: 'boolean', badge: true,
      badgeLabels: { true: { es_ES: 'Contabilizado', en_US: 'Posted' }, false: { es_ES: 'Sin contabilizar', en_US: 'Not posted' } } },
    { key: 'level', type: 'enum', enumLabels: { S: 'Subaccount' } },
    { key: 'date', type: 'date' },
    { key: 'done', type: 'percent' },
    { key: 'total', type: 'amount' },
    { key: 'custom', type: 'custom', render: () => null, exportText: (row) => `pill ${row.level}` },
  ];
  const rows = [
    { id: '1', posted: 'N', level: 'S', date: '2026-03-12', done: null, total: 1234.5 },
    { id: '2', posted: 'E', level: 'S', date: null, done: 40, total: null },
  ];
  const DATE = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date('2026-03-12T00:00:00'));
  const SHOWN = [
    ['Not posted', 'Subaccount', DATE, '0%', '1.234,50', 'pill S'],
    ['postedStatusError', 'Subaccount', '—', '40%', '—', 'pill S'],
  ];

  // Serves `records` as the list and keeps the body of every render request, by format.
  function serve(records, { serviceUp = true } = {}) {
    const sent = {};
    mockFetch.mockImplementation((url, options) => {
      if (url === '/api/reports/printables') {
        const request = JSON.parse(options.body);
        sent[request.format] = request;
        return Promise.resolve(serviceUp
          ? { ok: true, text: () => Promise.resolve('<html></html>'), blob: () => Promise.resolve(new Blob(['x'])) }
          : { ok: false, status: 503 });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: records } }) });
    });
    return sent;
  }

  // The request each format sends, as the drawer builds it.
  async function requestsFor(records, shownColumns) {
    const user = userEvent.setup();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const sent = serve(records);
    render(<ReportDrawer {...BASE_PROPS} columns={shownColumns} />);
    await waitFor(() => expect(sent.html).toBeDefined());
    for (const [format, label] of [['xlsx', 'excel'], ['csv', 'csv']]) {
      await waitFor(() => expect(screen.getByText(label).closest('button')).toBeEnabled());
      await user.click(screen.getByText(label));
      await waitFor(() => expect(sent[format]).toBeDefined());
    }
    return sent;
  }

  // What the report server renders from a request: its own template over the request's data.
  function serverRender(request) {
    const { template, data } = buildPrintable(request);
    const names = [...template.helpers.matchAll(/^function\s+(\w+)\s*\(/gm)].map((m) => m[1]);
    const helpers = new Function(`${template.helpers}\nreturn { ${names.join(', ')} };`)();
    const hb = Handlebars.create();
    Object.entries(helpers).forEach(([name, fn]) => hb.registerHelper(name, fn));
    return hb.compile(template.content)(data);
  }

  const tableText = (html) => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tbody tr')]
    .map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent.trim()));
  const csvLines = (request) => serverRender(request).split('\n').slice(1, -1);
  const expectScalarCellsPerColumn = (request) => request.rows.forEach((row) => {
    expect(Object.keys(row)).toEqual(request.columns.map(c => c.key));
    Object.values(row).forEach(value => expect(['string', 'number']).toContain(typeof value));
  });

  it('in the server listing, with typed amounts in Excel and CSV', async () => {
    const sent = await requestsFor(rows, columns);
    Object.values(sent).forEach(expectScalarCellsPerColumn);
    expect(tableText(serverRender(sent.html))).toEqual(SHOWN);
    const xlsx = serverRender(sent.xlsx);
    expect(tableText(xlsx)[0][4]).toBe('1234.5');
    expect(xlsx).toContain('data-cell-type="number"');
    expect(csvLines(sent.csv))
      .toEqual([`Not posted;Subaccount;${DATE};0%;1234,50;pill S`, 'postedStatusError;Subaccount;—;40%;;pill S']);
  }, 20000);

  it('never turns a resolved "no" into "yes" in the server template', async () => {
    const sent = serve([{ id: '1', flag: false }, { id: '2', flag: 'Y' }]);
    render(<ReportDrawer {...BASE_PROPS} columns={[{ key: 'flag', type: 'boolean' }]} />);
    await waitFor(() => expect(sent.html).toBeDefined());
    const html = serverRender(sent.html);
    expect(tableText(html)).toEqual([['no'], ['yes']]);
    expect(html).toContain('<span class="no">no</span>');
  });

  it('in the HTML fallback used without the report service', async () => {
    serve(rows, { serviceUp: false });
    render(<ReportDrawer {...BASE_PROPS} columns={columns} />);
    const cells = () => [...(screen.getByTitle('Report Preview').contentDocument.querySelectorAll('tbody td'))];
    await waitFor(() => expect(cells()).toHaveLength(12));
    expect(cells().map(c => c.textContent)).toEqual(SHOWN.flat());
  });

  it('writes a cell with its own words as a number in data files only when the column gives one', async () => {
    const pill = {
      exportText: (row) => (row.total == null ? '=Paid' : `${row.total} EUR`),
      exportValue: (row) => row.total,
    };
    const money = [
      { key: 'pill', type: 'custom', render: () => null, ...pill },
      { key: 'total', type: 'amount', ...pill },
      { key: 'words', type: 'amount', exportText: (row) => `about ${row.total ?? 'nothing'}` },
    ];
    const sent = await requestsFor([{ id: '1', total: -106 }, { id: '2', total: 0 }, { id: '3', total: null }], money);

    const words = ['about -106', 'about 0', 'about nothing'];
    expect(tableText(serverRender(sent.html)))
      .toEqual(['-106 EUR', '0 EUR', '=Paid'].map((t, i) => [t, t, words[i]]));
    const xlsx = serverRender(sent.xlsx);
    expect(tableText(xlsx)).toEqual([['-106', '-106', words[0]], ['0', '0', words[1]], ['=Paid', '=Paid', words[2]]]);
    expect(xlsx.match(/data-cell-type="number"/g)).toHaveLength(4);
    expect(csvLines(sent.csv))
      .toEqual([`-106,00;-106,00;${words[0]}`, `0,00;0,00;${words[1]}`, `'=Paid;'=Paid;${words[2]}`]);
  }, 20000);
});
