// @covers tools/app-shell/src/components/contract-ui/DetailView.jsx
// @covers tools/app-shell/src/components/contract-ui/detailViewHelpers.jsx
// @covers tools/app-shell/src/components/contract-ui/inlineLineUpdateHandlers.js
// @covers tools/app-shell/src/lib/backendErrors.js
/**
 * ETP-4557 — the DetailView inline error fallback (`extractErrorMessage`) must not
 * toast server internals (SQL, Java class names), while actionable messages survive.
 * Uses the real `lib/backendErrors.js`; harness mirrors DetailView.notesMaxLength.
 */
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { DetailView } from '../DetailView.jsx';

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
    useLocation: () => ({ pathname: '/sales-order/123', search: '' }),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const mockHook = {
  loading: false,
  items: [],
  selected: { id: '123', documentNo: 'SO-001', documentStatus: 'DR', processed: false, notes: '' },
  editing: { id: '123', documentNo: 'SO-001', documentStatus: 'DR', processed: false, notes: '' },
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

vi.mock('@/hooks/useEntity', () => ({
  useEntity: () => mockHook,
  extractErrorMessage: async () => 'Error',
}));

vi.mock('@/hooks/useCatalogs', () => ({
  useCatalogs: () => ({ catalogs: {}, loading: false }),
}));

vi.mock('@/hooks/useDisplayLogic', () => ({
  useDisplayLogic: () => ({ visibleFields: [], hiddenFields: new Set() }),
}));

vi.mock('@/hooks/useCallout', () => ({
  useCallout: () => ({
    calloutResult: null,
    calloutLoading: false,
    executeCallout: vi.fn(),
  }),
}));

vi.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => 'EUR',
}));

vi.mock('@/hooks/useLineGrossAmount', () => ({
  useLineGrossAmount: () => ({ grossAmount: 0, calculate: vi.fn(), prepareLineForPost: (line) => line }),
  ORDER_LINE_CONFIG: {
    qtyField: 'orderedQuantity',
    priceField: 'unitPrice',
    totalField: 'lineNetAmount',
  },
}));

vi.mock('@/hooks/useDocumentAction', () => ({
  useDocumentAction: () => ({
    executeAction: vi.fn(),
    loading: false,
  }),
}));

vi.mock('@/i18n', () => ({
  useMenuLabel: () => (k) => k,
  useUI: () => (k, params) => {
    if (k === 'requiredFieldsMissing') return 'Completa todos los campos obligatorios';
    return params?.fields ? `${k}:${params.fields}` : k;
  },
  getStoredLocale: () => 'es_ES',
  useLabel: () => (column) => ({ DateFrom: 'Fecha de inicio' })[column] ?? null,
}));

vi.mock('@/components/layout/PageMetaContext', () => ({
  useSetPageMeta: () => vi.fn(),
}));

vi.mock('@/components/layout/FavoritesContext', () => ({
  useFavorites: () => ({
    isFavorite: () => false,
    toggleFavorite: vi.fn(),
  }),
}));

vi.mock('@/components/CurrentWindowContext', () => ({
  useRegisterWindowContext: () => {},
}));

vi.mock('@/components/copilot/ocr/ocrDocTypes', () => ({
  matchOcrDocType: () => null,
}));

vi.mock('@/lib/selectorContext.js', () => ({
  buildHeaderSelectorContext: () => ({}),
  buildLineSelectorContext: () => ({}),
}));

vi.mock('@/lib/selectorCatalog.js', () => ({
  getCatalogOptions: () => [],
}));

vi.mock('@/lib/formatAmount.js', () => ({
  formatAmount: (v) => v != null ? String(v) : '—',
}));

vi.mock('@/lib/resolveIdentifier.js', () => ({
  resolveIdentifier: (data, f) => data?.[f] || data?._identifier || '',
}));

vi.mock('@/lib/documentTotals', () => ({
  resolveTotalDiscountPct: () => 0,
}));

vi.mock('@/utils/recordActions.js', () => ({
  isDeleteVisibleForRecord: () => true,
}));

vi.mock('@/lib/utils.js', () => ({
  cn: (...args) => args.filter(Boolean).join(' '),
}));

vi.mock('@/components/ui/dialog.jsx', () => ({
  Dialog: ({ children, open }) => (open ? <div data-testid="dialog">{children}</div> : null),
  DialogContent: ({ children }) => <div data-testid="dialog-content">{children}</div>,
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h2>{children}</h2>,
  DialogDescription: ({ children }) => <p>{children}</p>,
  DialogFooter: ({ children }) => <div data-testid="dialog-footer">{children}</div>,
  DialogClose: ({ children }) => children,
}));

vi.mock('../DocumentPrintDrawer.jsx', () => ({
  default: () => null,
  printDocuments: vi.fn(),
}));

vi.mock('../SummaryBar.jsx', () => ({
  SummaryBar: () => null,
}));

vi.mock('../DocumentTotalsPanel.jsx', () => ({
  default: () => null,
}));

vi.mock('../LinesSelectionBar.jsx', () => ({
  default: () => null,
}));

vi.mock('../DocumentStatusPill.jsx', () => ({
  default: ({ status }) => <span data-testid="status-pill">{status}</span>,
}));


const MockForm = ({ data }) => (
  <div data-testid="mock-form">
    <span>{data?.documentNo}</span>
  </div>
);

const MockTable = ({ data }) => (
  <div data-testid="mock-table">
    {(data || []).map((r) => <div key={r.id}>{r.id}</div>)}
  </div>
);

function renderDetailView(props = {}) {
  return render(
    <MemoryRouter>
      <DetailView
        entity="header"
        detailEntity="lines"
        Form={MockForm}
        DetailTable={MockTable}
        DetailForm={null}
        summary={[]}
        statusField="documentStatus"
        processes={[]}
        addLineFields={{ entry: [], derived: [] }}
        api={{}}
        entityLabel="Sales Order"
        detailLabel="Lines"
        titleField="documentNo"
        windowName="sales-order"
        recordId="123"
        token="test-token"
        apiBaseUrl="/api/sales-order"
        breadcrumb="Sales / Orders"
        notesField="notes"
        {...props}
      />
    </MemoryRouter>,
  );
}

/** Enters edit mode (click on the notes display div) and returns the textarea. */
function openNotesTextarea() {
  const wrapper = screen.getByTestId('notes-textarea');
  const displayDiv = wrapper.querySelector('[role="textbox"]');
  fireEvent.click(displayDiv);
  const textarea = wrapper.querySelector('textarea');
  expect(textarea).toBeTruthy();
  return textarea;
}

describe('DetailView inline save — backend error safety (ETP-4557)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHook.selected = { id: '123', documentNo: 'SO-001', documentStatus: 'DR', processed: false, notes: 'x' };
    mockHook.editing = { id: '123', documentNo: 'SO-001', documentStatus: 'DR', processed: false, notes: 'x' };
  });

  async function saveNotesFailingWith(message) {
    globalThis.fetch = vi.fn().mockImplementation(async () => new Response(
      JSON.stringify({ error: { message } }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    ));
    renderDetailView();
    fireEvent.blur(openNotesTextarea());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    return toast.error.mock.calls[0][0];
  }

  it.each([
    'ERROR: duplicate key value violates unique constraint "c_order_pkey"',
    'could not extract ResultSet; SELECT o.id FROM c_order o WHERE o.id = ?',
    'org.hibernate.exception.ConstraintViolationException: could not execute statement',
  ])('replaces the internal message %s with the generic one', async (message) => {
    expect(await saveNotesFailingWith(message)).toBe('backendGenericError');
  });

  it('keeps an actionable business message', async () => {
    const message = 'Cannot delete a line from a completed order';
    expect(await saveNotesFailingWith(message)).toBe(message);
  });
});

describe('DetailView line save — a required field sent empty (ETP-6929)', () => {
  // The grid and the form hand their callbacks here, so each write path runs its real handler.
  const grid = {};
  const form = {};
  const LineTable = (props) => { grid[props.entity] = props; return null; };
  const LineForm = (props) => { form[props.entity] = props; return null; };
  const LINE_FIELDS = [
    { key: 'startingDate', column: 'DateFrom', type: 'date', label: 'Starting Date' },
    { key: 'account', column: 'Acct', type: 'selector', label: 'Account', labels: { en_US: 'Account', es_ES: 'Cuenta' } },
  ];
  LineForm.fields = LINE_FIELDS;
  const ROW = { id: 'L1', startingDate: '2026-01-01', account: 'A1' };

  beforeEach(() => {
    vi.clearAllMocks();
    mockHook.children = [ROW];
  });
  afterEach(() => { mockHook.children = []; });

  function rejectWith(error) {
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ error }), { status: 400, headers: { 'Content-Type': 'application/json' } },
    ));
  }
  const missing = (...fields) => ({ status: 400, code: 'MISSING_REQUIRED_FIELDS', message: 'Missing required fields', fields });

  async function saveLine(entity, layout) {
    renderDetailView({
      notesField: undefined,
      linesLayout: layout === 'inline' ? 'inlineEditable' : 'table',
      DetailTable: LineTable,
      DetailForm: LineForm,
      addLineFields: { entry: LINE_FIELDS, derived: [] },
      secondaryTabs: [{ key: 'costing', label: 'Costing', Table: LineTable, Form: LineForm, addLineFields: { entry: LINE_FIELDS } }],
    });
    if (entity === 'costing') fireEvent.click(await screen.findByTestId('tab-costing'));
    await waitFor(() => expect(grid[entity]).toBeTruthy());
    if (layout === 'inline') {
      await act(() => grid[entity].onUpdateRow(ROW, 'startingDate', '').catch((e) => { if (!e.userNotified) throw e; }));
    } else {
      act(() => grid[entity].onRowClick(ROW));
      await waitFor(() => expect(form[entity]).toBeTruthy());
      act(() => form[entity].onChange('startingDate', '', 'DateFrom'));
      // The panel's own Save, not the header one (which carries `action-save`).
      const save = () => screen.getAllByRole('button', { name: /^save$/i }).find((b) => b.dataset.testid !== 'action-save');
      await waitFor(() => expect(save()).toBeTruthy());
      fireEvent.click(save());
    }
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    return toast.error.mock.calls[0][0];
  }

  it.each([
    ['lines', 'inline'], ['lines', 'sidebar'], ['costing', 'inline'], ['costing', 'sidebar'],
  ])('names the field with its visible label (%s, %s)', async (entity, layout) => {
    rejectWith(missing('startingDate'));
    expect(await saveLine(entity, layout)).toBe('saveMissingRequired:Fecha de inicio');
  });

  it('names every field, with its per-locale label when it has one', async () => {
    rejectWith(missing('startingDate', 'account'));
    expect(await saveLine('costing', 'inline')).toBe('saveMissingRequired:Fecha de inicio, Cuenta');
  });

  it('shows the translated generic message when a field is not on the line', async () => {
    rejectWith(missing('startingDate', 'somethingElse'));
    expect(await saveLine('costing', 'inline')).toBe('Completa todos los campos obligatorios');
  });

  it('keeps a specific explanation sent under the same code', async () => {
    rejectWith({ ...missing('startingDate'), message: 'A person needs a first name.' });
    expect(await saveLine('costing', 'inline')).toBe('A person needs a first name.');
  });
});
