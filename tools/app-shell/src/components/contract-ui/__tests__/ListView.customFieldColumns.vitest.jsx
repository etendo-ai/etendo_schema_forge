// @covers tools/app-shell/src/components/contract-ui/ListView.jsx
// @covers tools/app-shell/src/components/custom-fields/customFieldColumns.js
import { act, render } from '@testing-library/react';

/**
 * Custom fields as list columns: the gates, the first request carrying a restored custom-field filter or sort,
 * the recovery from a refusal of it, the cleanup of stale references, the OR junction and the print drawer.
 *
 * Unlike the other ListView suites this one keeps the real `gridQuery` (the `attrFilters` param is built by
 * `extractQueryParamConditions` + `mergeAttrFilterSegments`) and drives a stateful `useEntity` fake, so it records
 * what each render would send and can feed back a list response (`meta`) or a failure (`listError`).
 */

const state = vi.hoisted(() => ({
  flagEnabled: true,
  capabilities: { customFields: true },
  accessLoaded: true,
  gridViewActive: true,
  restored: null,
  meta: null,
  listError: null,
  calls: [],
  hook: null,
  tableProps: null,
  reportProps: null,
  refresh: null,
  gridViewColumns: null,
  filterBarColumns: null,
  filterBarProps: null,
  respond: null,
  savedPresets: {},
}));

vi.mock('@/lib/flags', () => ({
  GRID_COLUMN_VIEWS: 'grid-column-views',
  useFeatureFlag: () => state.flagEnabled,
}));
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({ useCapabilitiesSafe: () => state.capabilities }));
vi.mock('@/hooks/useAccessLoadedSafe.js', () => ({ useAccessLoadedSafe: () => state.accessLoaded }));
vi.mock('@/lib/listViewSession.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readListState: () => state.restored,
  persistListState: vi.fn(),
}));
vi.mock('@/hooks/useGridView.js', () => ({
  gridViewColumnId: (column) => `list:field:${column.key}`,
  useGridView: (options) => {
    state.gridViewColumns = options.columns;
    const columns = options.columns.map((column) => ({ ...column, gridViewId: `list:field:${column.key}` }));
    return {
      enabled: options.enabled,
      active: options.enabled && state.gridViewActive,
      columns,
      availableIds: columns.map((c) => c.gridViewId),
      availableKeys: columns.map((c) => c.key),
      columnSizing: {},
      columnVisibility: {},
      visibleIds: columns.map((c) => c.gridViewId),
      loading: false,
      loadError: false,
      saveState: 'idle',
      dirty: false,
      announcement: null,
      save: vi.fn(),
      retryLoad: vi.fn(),
      resizeHandler: () => () => {},
      resizeBy: vi.fn(),
      isResizable: () => false,
      widthBounds: () => ({ min: 80, max: 1200 }),
      reorderable: () => false,
      moveColumn: vi.fn(),
      moveByKeyboard: vi.fn(),
      labelFor: (id) => id,
      setVisibility: vi.fn(),
      canHide: () => true,
    };
  },
}));
vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/test-entity', search: '' }),
  NavLink: ({ children, ...props }) => <a {...props}>{children}</a>,
}));
vi.mock('@/i18n', () => ({
  useLabel: () => (key) => key,
  useMenuLabel: () => (key, { field } = {}) => (field ? null : key),
  useUI: () => (key) => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'es_ES', setLocale: vi.fn() }),
}));
vi.mock('@/hooks/useEntity', async () => {
  const { useState } = await import('react');
  return {
    useEntity: (_entity, _child, options) => {
      const [sortColumn, setSortColumn] = useState(options.initialSortColumn);
      const [sortDirection, setSortDirection] = useState(options.initialSortDirection);
      state.calls.push(options);
      // The resolved query, as the real hook keys it: a custom-field sort whose column is not known sorts by the
      // tie-break alone, so it resolves to the same query as the window's own sort.
      const sortDef = options.columnDefs?.[sortColumn];
      const resolvedSort = sortColumn?.startsWith('cf:') && !sortDef?.attrSortDef
        ? `${options.tieBreakSortColumn}:${options.tieBreakSortDirection}`
        : `${sortColumn}:${sortDirection}`;
      state.hook = {
        // The sort params as the real hook composes them: a custom field travels as attrSortDef/attrSortDir.
        buildListQuery: () => {
          const query = new URLSearchParams(options.trailingFilter ?? '');
          if (sortDef?.attrSortDef) {
            query.append('attrSortDef', sortDef.attrSortDef);
            query.append('attrSortDir', sortDirection);
          } else if (!sortColumn?.startsWith('cf:')) {
            query.append('_sortBy', `${sortColumn} ${sortDirection}`);
          }
          return query;
        },
        items: [],
        loading: false,
        loadingMore: false,
        hasMore: false,
        listQueryKey: [resolvedSort, options.trailingFilter ?? '', JSON.stringify(options.baseFilter ?? null)].join('|'),
        refresh: state.refresh,
        loadMore: vi.fn(),
        meta: state.respond ? state.respond(options.trailingFilter) : state.meta,
        listError: state.listError,
        sortColumn,
        sortDirection,
        setSortColumn,
        setSortDirection,
      };
      return state.hook;
    },
  };
});
vi.mock('@/lib/buildUrlWithParams.js', () => ({ buildUrlWithParams: (url) => url }));
vi.mock('@/lib/selectorCatalog.js', () => ({ getCatalogOptions: () => [] }));
vi.mock('../ProductSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('../ProductStockSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('../SelectorInput.jsx', () => ({ SelectorInput: () => null }));
vi.mock('../InlineSearchCombo.jsx', () => ({ InlineSearchCombo: () => null }));
vi.mock('../RowQuickActions.jsx', () => ({ default: () => null }));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: vi.fn() }));
vi.mock('@/components/layout/FavoritesContext', () => ({
  useFavorites: () => ({ favorites: [], toggleFavorite: vi.fn(), isFavorite: () => false }),
}));
vi.mock('../ListDownloadMenu.jsx', () => ({ default: () => null }));
vi.mock('../ReportDrawer.jsx', () => ({
  default: (props) => {
    state.reportProps = props;
    return null;
  },
}));
vi.mock('../DocumentPrintDrawer.jsx', () => ({ default: () => null, printDocuments: vi.fn() }));
vi.mock('../ListFilterBar.jsx', () => ({
  ListFilterBar: (props) => {
    state.filterBarColumns = props.columns;
    state.filterBarProps = props;
    return <div data-testid="list-filter-bar" />;
  },
}));
vi.mock('@/hooks/useWindowFilterPresets', async () => {
  const { useState } = await import('react');
  return {
    useWindowFilterPresets: () => {
      const [presets, setPresets] = useState({});
      return {
        presets,
        // Stored through JSON, as the backend does.
        savePreset: (name, preset) => {
          state.savedPresets[name] = JSON.parse(JSON.stringify(preset));
          setPresets({ ...state.savedPresets });
        },
        deletePreset: vi.fn(),
      };
    },
  };
});

import { ListView } from '../ListView.jsx';
import { DataTable } from '../DataTable.jsx';

function GeneratedTable(props) {
  state.tableProps = props;
  return <table data-testid="mock-table"><tbody /></table>;
}
GeneratedTable.listColumns = [
  { key: 'documentNo', column: 'DocumentNo', label: 'Document number' },
  { key: 'name', column: 'Name', label: 'Name' },
];

function CustomTable(props) {
  state.tableProps = props;
  return <table data-testid="mock-table"><tbody /></table>;
}

const DEFINITIONS = [
  { id: 'A', dataType: 'T', name: 'Color' },
  { id: 'B', dataType: 'N', name: 'Weight' },
];
const metaWith = (definitions) => ({ attributeGrid: { definitions } });

const baseProps = {
  entity: 'header',
  Table: GeneratedTable,
  entityLabel: 'Test',
  windowName: 'test-window',
  apiBaseUrl: 'http://localhost/api',
  gridColumnViewsSurface: true,
  customFieldsSurface: true,
};

const restoredState = (extra) => ({ v: 1, ...extra });
const cfCondition = (field, value = 'x') => ({ field, operator: 'iContains', value });
const plainCondition = { field: 'name', operator: 'iContains', value: 'n' };

function attrFiltersOf(trailingFilter) {
  if (!trailingFilter) return [];
  return new URLSearchParams(trailingFilter).getAll('attrFilters').map((value) => JSON.parse(value));
}
const criteriaOf = (trailingFilter) => JSON.parse(new URLSearchParams(trailingFilter ?? '').get('criteria') ?? 'null');
const lastCall = () => state.calls.at(-1);
const extraKeys = () => (state.tableProps.gridView?.extraColumns ?? []).map((c) => c.key);

function renderList(props = {}) {
  const view = render(<ListView {...baseProps} {...props} />);
  return { ...view, rerenderSame: () => view.rerender(<ListView {...baseProps} {...props} />) };
}

beforeEach(() => {
  Object.assign(state, {
    flagEnabled: true,
    capabilities: { customFields: true },
    accessLoaded: true,
    gridViewActive: true,
    restored: null,
    meta: null,
    listError: null,
    calls: [],
    hook: null,
    tableProps: null,
    reportProps: null,
    gridViewColumns: null,
    filterBarColumns: null,
    filterBarProps: null,
    respond: null,
    savedPresets: {},
    refresh: vi.fn(),
  });
});

describe('ListView — custom-field columns', () => {
  describe('gates', () => {
    it('appends the custom-field columns and asks for attrGrid when every gate holds', () => {
      state.meta = metaWith(DEFINITIONS);
      renderList();

      expect(lastCall().attrGrid).toBe(true);
      expect(extraKeys()).toEqual(['cf:A', 'cf:B']);
      // The table's own columns are never replaced: DataTable appends the extra ones.
      expect(state.tableProps.columns).toBeUndefined();
    });

    // ETP-6591 (live QA BUG-1): a custom wrapper (no static `listColumns`, columns of its own) on a grid-view surface
    // gets the columns too: they travel in `gridView`, which every audited surface forwards to DataTable.
    it('hands the custom-field columns to a custom Table that declares no listColumns', () => {
      state.meta = metaWith(DEFINITIONS);
      renderList({ Table: CustomTable });

      expect(lastCall().attrGrid).toBe(true);
      expect(extraKeys()).toEqual(['cf:A', 'cf:B']);
    });

    it.each([
      ['the window did not opt in', () => ({ customFieldsSurface: false })],
      ['the role lacks the capability', () => { state.capabilities = {}; return {}; }],
      ['the window is not a grid-view surface', () => ({ gridColumnViewsSurface: false })],
      ['the grid-column-views flag is off', () => { state.flagEnabled = false; return {}; }],
    ])('adds no column and no attrGrid when %s', (_label, arrange) => {
      state.meta = metaWith(DEFINITIONS);
      renderList(arrange());

      expect(lastCall().attrGrid).toBe(false);
      expect(state.tableProps.gridView?.extraColumns).toBeUndefined();
      expect(Object.keys(lastCall().columnDefs).some((key) => key.startsWith('cf:'))).toBe(false);
    });
  });

  describe('visibility before the personal view loads', () => {
    it('keeps the custom-field columns hidden while the grid view is not active', () => {
      state.meta = metaWith(DEFINITIONS);
      state.gridViewActive = false;
      renderList();

      expect(state.tableProps.hiddenColumns).toEqual(expect.arrayContaining(['cf:A', 'cf:B']));
    });

    it('hands their visibility to the grid view once it is active', () => {
      state.meta = metaWith(DEFINITIONS);
      renderList();

      expect(state.tableProps.hiddenColumns ?? []).not.toContain('cf:A');
    });
  });

  describe('a restored custom-field filter or sort', () => {
    it('travels in the FIRST request, before the definitions arrive', () => {
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A', 'red')] },
        sortColumn: 'cf:A',
        sortDirection: 'asc',
      });
      renderList();

      const first = state.calls[0];
      expect(attrFiltersOf(first.trailingFilter)).toEqual([
        [{ definitionId: 'A', operator: 'iContains', value: 'red' }],
      ]);
      expect(first.initialSortColumn).toBe('cf:A');
      expect(first.columnDefs['cf:A'].attrSortDef).toBe('A');
      expect(first.tieBreakSortColumn).toBe('creationDate');
      expect(first.attrGrid).toBe(true);
    });

    it('is sent optimistically while the role access is still loading', () => {
      state.accessLoaded = false;
      state.capabilities = {};
      state.restored = restoredState({ advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A')] } });
      renderList();

      expect(attrFiltersOf(state.calls[0].trailingFilter)).toHaveLength(1);
    });

    it('is not sent once access is loaded without the capability', () => {
      state.capabilities = {};
      state.restored = restoredState({ advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A')] } });
      renderList();

      expect(attrFiltersOf(state.calls[0].trailingFilter)).toEqual([]);
    });

    it('sends every custom-field condition in ONE attrFilters param', () => {
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A', 'red'), { field: 'cf:B', operator: 'equals', value: '3' }] },
      });
      renderList();

      const params = new URLSearchParams(state.calls[0].trailingFilter);
      expect(params.getAll('attrFilters')).toHaveLength(1);
      expect(JSON.parse(params.get('attrFilters')).map((f) => f.definitionId)).toEqual(['A', 'B']);
    });

    it('after a refusal (400) reloads exactly once without the restored params, with no loop', () => {
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A')] },
        sortColumn: 'cf:A',
        sortDirection: 'asc',
      });
      const { rerenderSame } = renderList();
      expect(attrFiltersOf(lastCall().trailingFilter)).toHaveLength(1);

      state.listError = 400;
      rerenderSame();
      rerenderSame();
      rerenderSame();

      const after = lastCall();
      expect(attrFiltersOf(after.trailingFilter)).toEqual([]);
      expect(after.columnDefs['cf:A']).toBeUndefined();
      const distinctQueries = new Set(state.calls.map((call) => call.trailingFilter ?? ''));
      expect(distinctQueries.size).toBe(2);
    });
  });

  // BUG-6 (live QA): once the reload brings the definitions, the stale-sort fallback swaps `cf:A` for the window
  // sort. Both resolve to the same backend query, so a second, identical GET must not be sent.
  it('after a refusal, sends no second identical request when the stale sort falls back to the window sort', () => {
    state.restored = restoredState({
      advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A')] },
      sortColumn: 'cf:A',
      sortDirection: 'asc',
    });
    const { rerenderSame } = renderList({ listSortBy: 'documentNo desc' });

    state.listError = 400;
    rerenderSame();
    expect(state.refresh).toHaveBeenCalledTimes(1);

    state.listError = null;
    state.meta = metaWith([]);
    rerenderSame();
    rerenderSame();

    expect(state.hook.sortColumn).toBe('documentNo');
    expect(state.refresh).toHaveBeenCalledTimes(1);
  });

  // The dedupe by `listQueryKey` must only swallow a repeat of the query already asked for, never a real change.
  it('reloads once per distinct resolved query, including a return to an earlier one (A -> B -> A)', () => {
    renderList({ listSortBy: 'documentNo desc' });
    expect(state.refresh).not.toHaveBeenCalled();

    act(() => state.hook.setSortColumn('name'));
    expect(state.hook.listQueryKey).toContain('name:');
    expect(state.refresh).toHaveBeenCalledTimes(1);

    act(() => state.hook.setSortColumn('documentNo'));
    expect(state.hook.listQueryKey).toContain('documentNo:');
    expect(state.refresh).toHaveBeenCalledTimes(2);

    act(() => state.hook.setSortColumn('name'));
    expect(state.refresh).toHaveBeenCalledTimes(3);
  });

  it('reloads when only the sort direction changes (same column, different key)', () => {
    renderList({ listSortBy: 'documentNo desc' });
    act(() => state.hook.setSortDirection('asc'));
    expect(state.refresh).toHaveBeenCalledTimes(1);
  });

  describe('stale custom-field references', () => {
    it('drops a condition and a sort on a deactivated definition once the definitions arrive', () => {
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A', 'kept'), cfCondition('cf:GONE')] },
        sortColumn: 'cf:GONE',
        sortDirection: 'asc',
      });
      const { rerenderSame } = renderList();
      expect(state.hook.sortColumn).toBe('cf:GONE');

      state.meta = metaWith(DEFINITIONS);
      rerenderSame();

      expect(attrFiltersOf(lastCall().trailingFilter)).toEqual([
        [{ definitionId: 'A', operator: 'iContains', value: 'kept' }],
      ]);
      expect(state.hook.sortColumn).toBe('creationDate');
      expect(state.hook.sortDirection).toBe('desc');
    });

    it('keeps a restored sort on a definition that still exists', () => {
      state.restored = restoredState({ sortColumn: 'cf:A', sortDirection: 'asc' });
      const { rerenderSame } = renderList();
      state.meta = metaWith(DEFINITIONS);
      rerenderSame();

      expect(state.hook.sortColumn).toBe('cf:A');
      expect(lastCall().columnDefs['cf:A'].attrSortDef).toBe('A');
    });

    it('drops every custom-field condition and sort when the capability is off', () => {
      state.capabilities = {};
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'and', conditions: [plainCondition, cfCondition('cf:A')] },
        sortColumn: 'cf:A',
        sortDirection: 'asc',
      });
      renderList();

      expect(attrFiltersOf(lastCall().trailingFilter)).toEqual([]);
      expect(lastCall().trailingFilter).toContain('criteria=');
      expect(state.hook.sortColumn).toBe('creationDate');
    });

    it('waits for the definitions before dropping anything while the feature is on', () => {
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:GONE')] },
        sortColumn: 'cf:GONE',
        sortDirection: 'asc',
      });
      renderList();

      expect(attrFiltersOf(lastCall().trailingFilter)).toHaveLength(1);
      expect(state.hook.sortColumn).toBe('cf:GONE');
    });
  });

  describe('OR junction', () => {
    const nativeLeaf = expect.objectContaining({ fieldName: 'name', operator: 'iContains', value: 'n' });
    const cfLeaf = (definitionId, rest) => ({ attrFilter: { definitionId, operator: 'iContains', ...rest } });
    const orBlock = (...criteria) => [{ _constructor: 'AdvancedCriteria', operator: 'or', criteria }];
    const applyFilter = (advancedFilter) => act(() => state.filterBarProps.onAdvancedFilterChange(advancedFilter));

    it('sends a restored OR filter in the FIRST request, as a criteria leaf and with no attrFilters', () => {
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'or', conditions: [plainCondition, cfCondition('cf:A', 'red')] },
      });
      const { rerenderSame } = renderList();

      const first = state.calls[0];
      expect(criteriaOf(first.trailingFilter)).toEqual(orBlock(nativeLeaf, cfLeaf('A', { value: 'red' })));
      expect(attrFiltersOf(first.trailingFilter)).toEqual([]);

      state.meta = metaWith(DEFINITIONS);
      rerenderSame();
      // Never an unfiltered request, before or after the definitions arrive.
      expect(new Set(state.calls.map((call) => call.trailingFilter))).toEqual(new Set([first.trailingFilter]));
    });

    it('keeps an AND filter as before: the custom condition in attrFilters, only the native one in criteria', () => {
      state.meta = metaWith(DEFINITIONS);
      renderList();
      applyFilter({ rowOperator: 'and', conditions: [plainCondition, cfCondition('cf:A', 'red')] });

      expect(criteriaOf(lastCall().trailingFilter)).toEqual([nativeLeaf]);
      expect(attrFiltersOf(lastCall().trailingFilter)).toEqual([
        [{ definitionId: 'A', operator: 'iContains', value: 'red' }],
      ]);
    });

    it('carries between, isNull and list values inside the OR leaves', () => {
      state.meta = metaWith([
        ...DEFINITIONS,
        { id: 'D', dataType: 'D', name: 'Due' },
        { id: 'L', dataType: 'L', name: 'Size', options: [{ value: 'S' }, { value: 'M' }] },
      ]);
      renderList();
      applyFilter({
        rowOperator: 'or',
        conditions: [
          { field: 'cf:D', operator: 'between', value: ['2026-01-01', '2026-02-01'] },
          { field: 'cf:B', operator: 'isNull', value: null },
          { field: 'cf:L', operator: 'equals', value: ['S', 'M'] },
        ],
      });

      expect(criteriaOf(lastCall().trailingFilter)).toEqual(orBlock(
        { attrFilter: { definitionId: 'D', operator: 'between', start: '2026-01-01', end: '2026-02-01' } },
        { attrFilter: { definitionId: 'B', operator: 'isNull' } },
        { attrFilter: { definitionId: 'L', operator: 'equals', value: ['S', 'M'] } },
      ));
      expect(attrFiltersOf(lastCall().trailingFilter)).toEqual([]);
    });

    it('saves an OR preset with a custom field and applies it again as a real OR', () => {
      state.meta = metaWith(DEFINITIONS);
      renderList();
      const draft = { rowOperator: 'or', conditions: [plainCondition, cfCondition('cf:A', 'red')] };
      applyFilter(draft);
      const applied = lastCall().trailingFilter;

      act(() => state.filterBarProps.onSavePreset('mine', draft));
      expect(state.savedPresets.mine.advancedFilter).toEqual(draft);

      applyFilter(null);
      expect(lastCall().trailingFilter ?? null).toBeNull();

      act(() => state.filterBarProps.onApplyPreset('mine'));
      expect(lastCall().trailingFilter).toBe(applied);
      expect(criteriaOf(applied)).toEqual(orBlock(nativeLeaf, cfLeaf('A', { value: 'red' })));
      expect(attrFiltersOf(applied)).toEqual([]);
    });

    it('after a refusal (400) of a restored OR filter, reloads with the native condition alone', () => {
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'or', conditions: [plainCondition, cfCondition('cf:A')] },
      });
      const { rerenderSame } = renderList();

      state.listError = 400;
      rerenderSame();
      rerenderSame();

      expect(criteriaOf(lastCall().trailingFilter)).toEqual([nativeLeaf]);
      expect(new Set(state.calls.map((call) => call.trailingFilter)).size).toBe(2);
    });
  });

  describe('print drawer', () => {
    it('gets the query of the list, with the active custom-field filter', () => {
      state.meta = metaWith(DEFINITIONS);
      state.restored = restoredState({
        advancedFilter: { rowOperator: 'and', conditions: [cfCondition('cf:A', 'red')] },
      });
      renderList();

      expect(attrFiltersOf(state.reportProps.buildListQuery().toString())).toEqual([
        [{ definitionId: 'A', operator: 'iContains', value: 'red' }],
      ]);
    });

    it('gets no custom-field column', () => {
      state.meta = metaWith(DEFINITIONS);
      renderList();

      expect(state.reportProps.columns.map((c) => c.key)).toEqual(['documentNo', 'name']);
    });

    it('gets the custom-field sort in the list query', () => {
      state.meta = metaWith(DEFINITIONS);
      state.restored = restoredState({ sortColumn: 'cf:A', sortDirection: 'asc' });
      renderList();

      const query = state.reportProps.buildListQuery();
      expect([query.get('attrSortDef'), query.get('attrSortDir')]).toEqual(['A', 'asc']);
    });

    it('gets a plain sort in the list query', () => {
      state.restored = restoredState({ sortColumn: 'name', sortDirection: 'desc' });
      renderList({ listSortBy: 'documentNo asc' });

      expect(state.reportProps.buildListQuery().get('_sortBy')).toBe('name desc');
    });
  });

  describe('filter-only columns', () => {
    function FilterOnlyTable(props) {
      state.tableProps = props;
      return <table data-testid="mock-table"><tbody /></table>;
    }
    FilterOnlyTable.listColumns = [
      { key: 'name', column: 'Name', label: 'Name' },
      { key: 'roleFilter', column: 'Role', label: 'Role', filterOnly: true },
      { key: 'active', column: 'Isactive', label: 'Active', type: 'status', filterOnly: true },
    ];

    it('keeps them out of the personal grid view and its "Columns" menu', () => {
      renderList({ Table: FilterOnlyTable });

      expect(state.gridViewColumns.map((c) => c.key)).toEqual(['name']);
      expect(state.tableProps.gridView.availableKeys).toEqual(['name']);
      expect(state.tableProps.gridView.availableIds).toEqual(['list:field:name']);
    });

    it('still offers them to the filter bar', () => {
      renderList({ Table: FilterOnlyTable });

      expect(state.filterBarColumns.map((c) => c.key)).toEqual(['name', 'roleFilter', 'active']);
    });

    it('does not enable the grid view when every column is filter-only', () => {
      function OnlyFilters(props) {
        state.tableProps = props;
        return <table data-testid="mock-table"><tbody /></table>;
      }
      OnlyFilters.listColumns = [{ key: 'active', column: 'Isactive', filterOnly: true }];
      renderList({ Table: OnlyFilters });

      expect(state.gridViewColumns).toEqual([]);
    });
  });

  // ETP-6833 — the backend narrows `meta.listTotals` by the custom-field filter; the SPA must only send the filter
  // and render whatever totals the response of THAT request carries.
  describe('footer totals under a custom-field filter', () => {
    const TOTAL_COL = { key: 'grandTotalAmount', column: 'GrandTotal', type: 'amount', label: 'Total' };
    const totalsMeta = (amount) => ({
      ...metaWith(DEFINITIONS),
      listTotals: { orgCurrencyIso: 'EUR', rowCount: 1, columns: { grandTotalAmount: { amount, iso: 'EUR', approximate: false, missingRateCurrencies: [] } } },
    });
    function TotalsTable(props) {
      state.tableProps = props;
      return <DataTable columns={[TOTAL_COL]} data={[{ id: 'r1', grandTotalAmount: 1 }]} meta={props.meta} />;
    }
    const footerText = () => document.querySelector('tfoot tr')?.textContent.replace(/\u00a0/g, ' ');
    const filterBy = (value) => act(() => state.filterBarProps.onAdvancedFilterChange({
      rowOperator: 'and', conditions: [cfCondition('cf:A', value)],
    }));

    it('sends attrFilters and renders the totals of that response, then refreshes them when the filter changes', () => {
      // The fake backend answers per request: 500 unfiltered, 40 for red, 7 for blue.
      state.respond = (trailing) => {
        const ids = attrFiltersOf(trailing).flat().map((f) => f.value);
        if (ids.includes('red')) return totalsMeta(40);
        if (ids.includes('blue')) return totalsMeta(7);
        return totalsMeta(500);
      };
      renderList({ Table: TotalsTable });
      expect(attrFiltersOf(lastCall().trailingFilter)).toEqual([]);
      expect(footerText()).toContain('500,00');

      filterBy('red');
      expect(attrFiltersOf(lastCall().trailingFilter)).toEqual([[{ definitionId: 'A', operator: 'iContains', value: 'red' }]]);
      expect(footerText()).toContain('40,00');
      expect(footerText()).not.toContain('500,00');

      filterBy('blue');
      expect(footerText()).toContain('7,00');
      expect(footerText()).not.toContain('40,00');
    });
  });
});
