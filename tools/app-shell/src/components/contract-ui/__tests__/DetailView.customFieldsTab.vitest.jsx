// @covers tools/app-shell/src/components/contract-ui/DetailView.jsx
// @covers tools/app-shell/src/components/contract-ui/detailViewHelpers.jsx
// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
/**
 * ETP-6590 — the generated `customFields` custom tab inside a full DetailView render: the capability gate, the
 * self-hiding tab (main strip, customTabsAfterBottom strip, footer), the new-record rule and the record switch.
 * The REAL CustomFieldsTab is mounted; its backend answers (the record's window, `attrValues=true`) are served per
 * record by `useApiFetch`, so "the component never mounts" is observable as "no attrValues request".
 */
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DetailView } from '../DetailView.jsx';
import CustomFieldsTab from '@/components/custom-fields/CustomFieldsTab.jsx';

// Mutable ref so each test can flip the granted capability without re-mocking.
const capabilitiesRef = vi.hoisted(() => ({ current: {} }));
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({
  useCapabilitiesSafe: () => capabilitiesRef.current,
}));

// Mutable ref so a test can simulate a stale/direct deep-link via location.state.
const locationStateRef = vi.hoisted(() => ({ current: undefined }));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
    useLocation: () => ({ pathname: '/sales-order/123', search: '', state: locationStateRef.current }),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const mockHook = {
  loading: false,
  items: [],
  selected: { id: '123', documentNo: 'SO-001', documentStatus: 'DR', processed: false },
  editing: { id: '123', documentNo: 'SO-001', documentStatus: 'DR', processed: false },
  children: [],
  isDirtyHeader: false,
  loadingChildren: false,
  childrenLoading: false,
  error: null,
  handleChange: vi.fn(),
  handleSave: vi.fn().mockResolvedValue({}),
  handleCreate: vi.fn().mockResolvedValue({}),
  handleDelete: vi.fn().mockResolvedValue({}),
  handleDeleteChild: vi.fn(),
  handleSelect: vi.fn(),
  handleUpdateChild: vi.fn(),
  handleProcess: vi.fn(),
  handleSaveAndProcess: vi.fn().mockResolvedValue({}),
  fetchById: vi.fn().mockResolvedValue({}),
  fetchChildren: vi.fn(),
  refreshChildren: vi.fn(),
  isSaving: false,
  primeSaved: vi.fn(),
};

// Entity-layer spy. Every useEntity(entity, childEntity, ...) call is logged, and each hook gets a
// fetchChildren wrapper tagged with the child entity it was built for (null = the tab is
// hidden/ungated-less, so the real useEntity would early-return). Wrappers are cached per child
// entity so hook identity stays stable across renders, like the previous static mock.
const entitySpy = vi.hoisted(() => ({ calls: [], fetches: [], wrappers: new Map() }));
vi.mock('@/hooks/useEntity', () => ({
  useEntity: (_entity, childEntity) => {
    entitySpy.calls.push(childEntity);
    if (childEntity === undefined) return mockHook;
    if (!entitySpy.wrappers.has(childEntity)) {
      // Own enumerable live getters (DetailView spreads these hooks, so a prototype link would be lost,
      // and a plain spread would go stale when tests mutate mockHook.selected/editing).
      const wrapper = {};
      Object.keys(mockHook).forEach((k) => Object.defineProperty(wrapper, k, { enumerable: true, configurable: true, get: () => mockHook[k] }));
      Object.defineProperty(wrapper, 'fetchChildren', { enumerable: true, value: (...args) => {
        entitySpy.fetches.push({ childEntity, args });
        return mockHook.fetchChildren(...args);
      } });
      entitySpy.wrappers.set(childEntity, wrapper);
    }
    return entitySpy.wrappers.get(childEntity);
  },
  extractErrorMessage: async () => 'Error',
}));
vi.mock('@/hooks/useCatalogs', () => ({ useCatalogs: () => ({ catalogs: {}, loading: false }) }));
vi.mock('@/hooks/useDisplayLogic', () => ({ useDisplayLogic: () => ({ visibleFields: [], hiddenFields: new Set() }) }));
vi.mock('@/hooks/useCallout', () => ({ useCallout: () => ({ calloutResult: null, calloutLoading: false, executeCallout: vi.fn() }) }));
vi.mock('@/hooks/useCurrency', () => ({ useCurrency: () => 'EUR' }));
// useCurrencyId lives in its own module so mocking useCurrency (above) keeps working; null = still loading.
const orgCurrencyIdRef = vi.hoisted(() => ({ current: null }));
vi.mock('@/hooks/useCurrencyId', () => ({ useCurrencyId: () => orgCurrencyIdRef.current }));
vi.mock('@/hooks/useLineGrossAmount', () => ({
  useLineGrossAmount: () => ({ grossAmount: 0, calculate: vi.fn() }),
  ORDER_LINE_CONFIG: { qtyField: 'orderedQuantity', priceField: 'unitPrice', totalField: 'lineNetAmount' },
}));
vi.mock('@/hooks/useDocumentAction', () => ({ useDocumentAction: () => ({ executeAction: vi.fn(), loading: false }) }));
// Stable identities, like the real hooks (useUI is a useCallback): CustomFieldsTab lists `ui` in the deps of its read.
const i18nStable = vi.hoisted(() => {
  const t = (k) => k;
  return { t, locale: { locale: 'es_ES', setLocale: () => {} } };
});
vi.mock('@/i18n', () => ({
  useMenuLabel: () => i18nStable.t, useUI: () => i18nStable.t, useLabel: () => i18nStable.t,
  useLocaleSwitch: () => i18nStable.locale,
}));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: () => vi.fn() }));
vi.mock('@/components/layout/FavoritesContext', () => ({ useFavorites: () => ({ isFavorite: () => false, toggleFavorite: vi.fn() }) }));
vi.mock('@/components/CurrentWindowContext', () => ({ useRegisterWindowContext: () => {} }));
vi.mock('@/components/copilot/ocr/ocrDocTypes', () => ({ matchOcrDocType: () => null }));
vi.mock('@/lib/selectorContext.js', () => ({ buildHeaderSelectorContext: () => ({}), buildLineSelectorContext: () => ({}) }));
vi.mock('@/lib/selectorCatalog.js', () => ({ getCatalogOptions: () => [] }));
vi.mock('@/hooks/useNeoAction', () => ({ useNeoAction: () => ({ execute: vi.fn(), loading: false }) }));
vi.mock('@/lib/formatAmount.js', () => ({ formatAmount: (v) => (v != null ? String(v) : '—') }));
vi.mock('@/lib/resolveIdentifier.js', () => ({ resolveIdentifier: (data, f) => data?.[f] || data?._identifier || '' }));
vi.mock('@/lib/documentTotals', () => ({ resolveTotalDiscountPct: () => 0 }));
vi.mock('@/lib/backendErrors.js', async (importOriginal) => ({ ...(await importOriginal()), translateBackendError: (m) => m }));
const mockApiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));
vi.mock('@/utils/recordActions.js', () => ({ isDeleteVisibleForRecord: () => true }));
vi.mock('@/components/ui/dialog.jsx', () => ({
  Dialog: ({ children, open }) => (open ? <div data-testid="dialog">{children}</div> : null),
  DialogContent: ({ children }) => <div data-testid="dialog-content">{children}</div>,
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h2>{children}</h2>,
  DialogDescription: ({ children }) => <p>{children}</p>,
  DialogFooter: ({ children }) => <div data-testid="dialog-footer">{children}</div>,
  DialogClose: ({ children }) => children,
}));
vi.mock('../DocumentPrintDrawer.jsx', () => ({ default: () => null, printDocuments: vi.fn() }));
vi.mock('../SummaryBar.jsx', () => ({ SummaryBar: () => null }));
vi.mock('../DocumentTotalsPanel.jsx', () => ({ default: () => null }));
vi.mock('../LinesSelectionBar.jsx', () => ({ default: () => null }));
vi.mock('../DocumentStatusPill.jsx', () => ({ default: ({ status }) => <span data-testid="status-pill">{status}</span> }));

const MockForm = ({ data }) => <div data-testid="mock-form"><span>{data?.documentNo}</span></div>;
const MockTable = ({ data }) => <div data-testid="mock-table">{(data || []).map((r) => <div key={r.id}>{r.id}</div>)}</div>;
const MockPanel = vi.fn(() => <div data-testid="accounting-panel">Accounting Panel</div>);


const DEFS = [{ id: 'T1', name: 'Reference', dataType: 'T', sequenceNumber: 10 }];
const fieldsRecord = (id, definitions) => ({ id, spec: 'sales-order', editable: true, definitions, _attributes: {} });
const answers = vi.hoisted(() => ({ byRecord: {} }));
const respond = (data) => Promise.resolve({ ok: true, status: 200, json: async () => ({ response: { status: 0, data } }) });
// ETP-6747: the tab reads through the record's own window (`/<spec>/<entity>/<id>?attrValues=true`).
const respondFields = (rec) => Promise.resolve({
  ok: true, status: 200, json: async () => ({ response: rec ? {
    status: 0, customFields: { spec: rec.spec, definitions: rec.definitions },
    data: [{ id: rec.id, _customFieldsEditable: rec.editable, _customFields: {} }],
  } : { status: 0, data: [] } }),
});
function answerApiFetch(url) {
  const u = String(url);
  if (u.includes('attrValues=true')) {
    const id = decodeURIComponent(new URL(u, 'http://x').pathname.split('/').pop());
    return respondFields(answers.byRecord[id]);
  }
  return respond([]);
}
const definitionReads = () => mockApiFetch.mock.calls.filter(([u]) => String(u).includes('attrValues=true'));

const Other = () => <div data-testid="other-panel">other</div>;
const CF = { key: 'customFields', labelKey: 'customFields', Component: CustomFieldsTab, placement: 'tab', visibleWhenCapability: 'customFields', props: { spec: 'sales-order', config: {} } };
const CF_FOOTER = { ...CF, placement: undefined };
const OTHER = { key: 'pricing', label: 'Price', placement: 'tab', Component: Other };
const CF_TAB = 'tab-custom:customFields';

const base = (id) => ({ id, documentNo: `SO-${id}`, documentStatus: 'DR', processed: false });
function setRecord(id) {
  mockHook.selected = base(id);
  mockHook.editing = base(id);
}
function setNewRecord() {
  mockHook.selected = null;
  mockHook.editing = { documentStatus: 'DR' };
}

const tree = (props = {}) => (
  <MemoryRouter>
    <DetailView
      entity="header" detailEntity="lines" Form={MockForm} DetailTable={MockTable} DetailForm={null}
      summary={[]} statusField="documentStatus" processes={[]}
      addLineFields={{ entry: [], derived: [] }} api={{}} entityLabel="Sales Order" detailLabel="Lines"
      titleField="documentNo" windowName="sales-order" recordId="R1" token="test-token"
      apiBaseUrl="/api/sales-order" breadcrumb="Sales / Orders" {...props}
    />
  </MemoryRouter>
);
const renderView = async (props) => {
  let result;
  await act(async () => { result = render(tree(props)); });
  return result;
};
const rerenderView = async (result, props) => { await act(async () => { result.rerender(tree(props)); }); };
const isActive = (key) => screen.getByTestId(`tab-${key}`).classList.contains('text-foreground');

describe('DetailView — generated Custom fields tab (ETP-6590)', () => {
  beforeEach(() => {
    capabilitiesRef.current = { customFields: true };
    locationStateRef.current = undefined;
    answers.byRecord = { R1: fieldsRecord('R1', DEFS), R2: fieldsRecord('R2', DEFS) };
    mockApiFetch.mockReset();
    mockApiFetch.mockImplementation(answerApiFetch);
    setRecord('R1');
  });

  describe('capability gate', () => {
    const placements = [
      ['main tab strip', { customTabs: [OTHER, CF] }, true],
      ['customTabsAfterBottom strip (payment-in/out shape)', { customTabs: [OTHER, CF], customTabsAfterBottom: true }, true],
      ['footer placement', { customTabs: [CF_FOOTER] }, false],
    ];
    for (const [label, props, hasButton] of placements) {
      it(`${label}: without capabilities.customFields the tab is absent and the component never mounts`, async () => {
        capabilitiesRef.current = {};
        await renderView(props);
        expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument();
        expect(screen.queryByTestId('custom-fields-tab-panel')).not.toBeInTheDocument();
        expect(screen.queryByTestId('custom-fields-loading')).not.toBeInTheDocument();
        expect(definitionReads()).toHaveLength(0);
      });

      it(`${label}: customFields === false is the same as absent`, async () => {
        capabilitiesRef.current = { customFields: false };
        await renderView(props);
        expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument();
        expect(definitionReads()).toHaveLength(0);
      });

      it(`${label}: with the capability the tab mounts and reads its record`, async () => {
        await renderView(props);
        await waitFor(() => expect(screen.getByTestId('custom-fields-tab-panel')).toBeInTheDocument());
        if (hasButton) expect(screen.getByTestId(CF_TAB)).toBeInTheDocument();
        expect(definitionReads()).toHaveLength(1);
        expect(definitionReads()[0][0]).toBe('/sales-order/header/R1?attrValues=true');
      });
    }

    it('a sibling custom tab without a gate stays visible when customFields is not granted', async () => {
      capabilitiesRef.current = {};
      await renderView({ customTabs: [OTHER, CF] });
      expect(screen.getByTestId('tab-custom:pricing')).toBeInTheDocument();
    });
  });

  describe('self-hiding when the window has no definitions', () => {
    beforeEach(() => { answers.byRecord = { R1: fieldsRecord('R1', []), R2: fieldsRecord('R2', DEFS) }; });

    it('main strip: the button disappears after the first answer and the first tab stays usable', async () => {
      await renderView({ customTabs: [OTHER, CF] });
      await waitFor(() => expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument());
      expect(screen.getByTestId('tab-custom:pricing')).toBeInTheDocument();
      // The strip still resolves an active tab (no blank panel).
      expect(screen.getAllByRole('button').some((b) => b.classList.contains('text-foreground'))).toBe(true);
    });

    it('main strip: if the ACTIVE custom tab hides itself the strip falls back to a remaining tab', async () => {
      // Hold the first answer so the tab can be activated while it is still listed.
      let release;
      mockApiFetch.mockImplementation((url) => (String(url).includes('attrValues=true')
        ? new Promise((resolve) => { release = () => resolve(answerApiFetch(url)); })
        : answerApiFetch(url)));
      await renderView({ customTabs: [OTHER, CF] });
      await act(async () => { screen.getByTestId(CF_TAB).click(); });
      expect(isActive('custom:customFields')).toBe(true);
      await act(async () => { release(); });
      await waitFor(() => expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument());
      expect(isActive('lines')).toBe(true);
    });

    it('customTabsAfterBottom strip: the button disappears and the remaining tab is the active one', async () => {
      await renderView({ customTabs: [CF, OTHER], customTabsAfterBottom: true });
      await waitFor(() => expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument());
      expect(screen.getByTestId('tab-custom:pricing')).toBeInTheDocument();
      expect(isActive('custom:pricing')).toBe(true);
      expect(screen.getByTestId('other-panel')).toBeVisible();
    });

    it('customTabsAfterBottom strip: customFields as the only tab leaves no strip button at all', async () => {
      await renderView({ customTabs: [CF], customTabsAfterBottom: true });
      await waitFor(() => expect(definitionReads()).toHaveLength(1));
      await waitFor(() => expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument());
    });

    it('customTabsAfterBottom strip: when the active tab hides, the first shown tab becomes active', async () => {
      // customFields is first, so it is the active one at mount; it then hides itself.
      await renderView({ customTabs: [CF, OTHER], customTabsAfterBottom: true });
      await waitFor(() => expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument());
      expect(screen.getByTestId('other-panel')).toBeVisible();
    });

    it('the tab comes back when navigating to a record whose window has definitions (both strips)', async () => {
      for (const extra of [{}, { customTabsAfterBottom: true }]) {
        mockApiFetch.mockClear();
        setRecord('R1');
        const view = await renderView({ customTabs: [OTHER, CF], ...extra });
        await waitFor(() => expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument());
        setRecord('R2');
        await rerenderView(view, { customTabs: [OTHER, CF], recordId: 'R2', ...extra });
        await waitFor(() => expect(screen.getByTestId(CF_TAB)).toBeInTheDocument());
        view.unmount();
      }
    });
  });

  describe('new (unsaved) record', () => {
    it('main strip: the tab is hidden and nothing is requested', async () => {
      setNewRecord();
      await renderView({ recordId: 'new', customTabs: [OTHER, CF] });
      expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument();
      expect(definitionReads()).toHaveLength(0);
    });

    it('customTabsAfterBottom strip: the tab is hidden and nothing is requested', async () => {
      setNewRecord();
      await renderView({ recordId: 'new', customTabs: [OTHER, CF], customTabsAfterBottom: true });
      expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument();
      expect(screen.getByTestId('tab-custom:pricing')).toBeInTheDocument();
      expect(definitionReads()).toHaveLength(0);
    });

    for (const extra of [{}, { customTabsAfterBottom: true }]) {
      it(`appears after the record is saved when the window has definitions (${extra.customTabsAfterBottom ? 'bottom' : 'main'} strip)`, async () => {
        setNewRecord();
        const view = await renderView({ recordId: 'new', customTabs: [OTHER, CF], ...extra });
        expect(screen.queryByTestId(CF_TAB)).not.toBeInTheDocument();
        setRecord('R1');
        await rerenderView(view, { recordId: 'R1', customTabs: [OTHER, CF], ...extra });
        await waitFor(() => expect(screen.getByTestId(CF_TAB)).toBeInTheDocument());
        expect(definitionReads()).toHaveLength(1);
      });
    }
  });

  describe('real tab content', () => {
    it('activating the tab shows the definitions of the record, and the Save bar only after an edit', async () => {
      await renderView({ customTabs: [OTHER, CF] });
      await act(async () => { screen.getByTestId(CF_TAB).click(); });
      expect(await screen.findByTestId('field-T1')).toBeVisible();
      expect(screen.queryByTestId('custom-fields-save')).not.toBeInTheDocument();
    });
  });
});
