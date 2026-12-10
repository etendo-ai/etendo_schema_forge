// @covers tools/app-shell/src/components/reports/dynamic/DynamicTaxView.jsx
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import contract from '@generated/tax-report/report-contract.json';

const apiFetchMock = vi.fn();
vi.mock('@/lib/observability.js', () => ({ track: vi.fn() }));
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetchMock }));
vi.mock('@/i18n', () => ({
  useUI: () => (key, params) => (params ? `${key}:${Object.values(params).join(',')}` : key),
  useMenuLabel: () => (key) => key,
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: vi.fn() }));
vi.mock('@/components/ui/date-field', () => ({
  DateField: ({ value, onChange, 'data-testid': testId }) => <input data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} />,
}));
vi.mock('@/components/reports/PopupMultiSelector.jsx', () => ({
  PopupMultiSelector: ({ label, paged, secondaryKey, 'data-testid': testId }) => <button type="button" data-testid={testId} data-paged={String(paged)} data-secondary={secondaryKey ?? ''}>{label}</button>,
}));
// Radix Select cannot be driven by jsdom: a native <select> double (the trigger's data-testid/id/data-value reach it).
vi.mock('@/components/ui/select', () => import('@/test/nativeSelectMock.jsx'));

import DynamicTaxView from '../DynamicTaxView.jsx';

const REPORT = { id: contract.reportId, category: contract.category, title: contract.title, parameters: contract.parameters, sections: contract.sections, body: contract.body };
const json = (body) => ({ ok: true, status: 200, json: () => Promise.resolve(body), blob: () => Promise.resolve(new Blob(['x'])) });
const amounts = { taxBaseAmt: 100, taxAmt: 21, totalAmt: 121 };
const VIEW = {
  groupBy: 'tax',
  kpis: [],
  sides: [{
    side: 'sales', invoiceCount: 1, contactCount: 1, ...amounts,
    groups: [{ key: 'sales|tax:t21', level: 'tax', id: 't21', label: 'IVA 21%', rate: 21, invoiceCount: 1, ...amounts, invoices: [{ docNo: 'F-1', invoiceId: 'i1', rate: 21, ...amounts }] }],
  }],
};

function route(url) {
  if (url.endsWith('/tax-report')) return Promise.resolve(json({ response: { data: { view: VIEW } } }));
  if (url.endsWith('/render')) return Promise.resolve(json({}));
  return Promise.resolve(json({ items: [] }));
}
const renderBody = () => JSON.parse(apiFetchMock.mock.calls.filter(([url]) => url.endsWith('/render')).at(-1)[1].body);

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 15, 12));
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(route);
});
afterEach(() => vi.useRealTimers());

describe('DynamicTaxView export', () => {
  it('asks the render for the panel filter labels and the groups the screen has open', async () => {
    render(<DynamicTaxView report={REPORT} onBack={vi.fn()} selectedOrgId="O1" />);
    await screen.findByTestId('DynamicTaxView__table');

    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith('/render'))).toBe(true));
    expect(renderBody()).toMatchObject({ format: 'pdf', dynamicLabels: true, params: { groupBy: 'tax', expandedGroups: 'default' } });

    // A group the user opened by hand is sent by key, so the export shows its invoices as the screen does.
    fireEvent.click(screen.getByTestId('DynamicTaxView__toggle'));
    expect(await screen.findByTestId('DynamicTaxView__invoice')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(renderBody().params.expandedGroups).toBe('sales|tax:t21'));
  });
});

describe('DynamicTaxView pickers', () => {
  // ETP-6618: a System tax list runs to hundreds of rows, so Impuesto and Categoria de impuesto page; Contacto too (QA pass 1),
  // and only Contacto names each row's tax id, as two contacts may share a name.
  it('pages the tax, tax-category and contact pickers; only the contact one shows the identifier', async () => {
    render(<DynamicTaxView report={REPORT} onBack={vi.fn()} selectedOrgId="O1" />);
    await screen.findByTestId('DynamicTaxView__table');
    const picker = (name) => screen.getByTestId(`DynamicReportPanel__${name}`).dataset;
    expect(['taxIds', 'taxCategoryIds', 'bPartnerId'].map((name) => [picker(name).paged, picker(name).secondary]))
      .toEqual([['true', ''], ['true', ''], ['true', 'identifier']]);
  });
});

describe('DynamicTaxView filters (QA pass 1)', () => {
  it('offers no Tipo Impuesto nor Moneda select, and neither the query nor the export sends taxType or currencyId', async () => {
    render(<DynamicTaxView report={REPORT} onBack={vi.fn()} selectedOrgId="O1" />);
    await screen.findByTestId('DynamicTaxView__table');
    const select = (name) => screen.queryByTestId(`DynamicReportPanel__select-${name}`);
    expect(['dateType', 'transactionType', 'taxType', 'currencyId'].map((name) => select(name) !== null)).toEqual([true, true, false, false]);

    fireEvent.click(screen.getByTestId('DynamicReportView__export-pdf'));
    await waitFor(() => expect(apiFetchMock.mock.calls.some(([url]) => url.endsWith('/render'))).toBe(true));
    const queryBody = JSON.parse(apiFetchMock.mock.calls.filter(([url]) => url.endsWith('/tax-report')).at(-1)[1].body);
    for (const sent of [queryBody, renderBody().params]) {
      expect(sent).toHaveProperty('transactionType');
      expect(Object.keys(sent).filter((k) => /taxType|currencyId/.test(k))).toEqual([]);
    }
  });
});
