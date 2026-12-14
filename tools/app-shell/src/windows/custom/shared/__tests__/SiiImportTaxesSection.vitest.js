// @covers tools/app-shell/src/windows/custom/shared/SiiImportTaxesSection.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Every backend call goes through useApiFetch (docs/request-policy.md) — mock that boundary.
const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));

const flag = { enabled: true };
// The feature is the `siiImportDua` capability (backend flag sii-import-dua), read off the auth map.
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({ useCapabilitiesSafe: () => ({ siiImportDua: flag.enabled }) }));
vi.mock('@/i18n', () => ({
  useLabel: () => key => key,
  useMenuLabel: () => key => key,
  useUI: () => key => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/lib/backendErrors.js', () => ({ translateBackendErrorResponse: async () => 'backend-error' }));

// Child controls stubbed at their contract: the picker reports a tax, the amount input commits a
// parsed number, the delete dialog confirms.
vi.mock('@/components/contract-ui/SelectorInput.jsx', async () => {
  const { createElement } = await import('react');
  return {
    SelectorInput: ({ onChange, 'data-testid': testId }) => createElement('button', {
      type: 'button', 'data-testid': 'stub-selector-pick', 'data-root': testId,
      onClick: () => onChange('imp21', 'Importaciones 21%'),
    }, testId),
  };
});
vi.mock('@/components/forms/fields.jsx', async () => {
  const { createElement } = await import('react');
  return {
    MaskedAmountInput: ({ onCommit, 'aria-invalid': invalid, 'data-testid': testId }) => createElement('input', {
      'data-testid': testId, 'aria-invalid': invalid,
      onChange: e => onCommit(e.target.value === '' ? null : Number(e.target.value)),
    }),
  };
});
vi.mock('@/components/contract-ui/DeleteConfirmDialog.jsx', async () => {
  const { createElement } = await import('react');
  return {
    DeleteConfirmDialog: ({ open, onConfirm }) => (open
      ? createElement('button', { type: 'button', 'data-testid': 'stub-delete-confirm', onClick: onConfirm }, 'confirm')
      : null),
  };
});

import { createElement as h } from 'react';
import { render, renderHook, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { toast } from 'sonner';
import SiiImportTaxesSection from '../SiiImportTaxesSection.jsx';
import {
  selectImportTaxOptions, isImportTaxName, isCompensatoryTaxName, compensatoryBaseName,
  compensatoryNameRate, findCompensatoryTax, planCompensatoryLines, parseRate, rateLabel,
  useSiiDeferredVat, missingImportTaxFields, buildImportTaxBody, importDuaTotal, manualTaxAmount,
  useManualTaxTotal, useImportTaxSummary,
} from '../SiiImportTaxesSection.jsx';

describe('selectImportTaxOptions — the import-tax picker offers import taxes only', () => {
  it('keeps import and compensatory taxes (accent/case-insensitive) and drops the rest, in order', () => {
    const options = [
      { id: 'a', name: 'IVA 21%' },
      { id: 'b', name: 'Importaciones 21%' },
      { id: 'c', name: 'Compras IGIC IMPORTACIÓN 7%' },
      { id: 'd', name: 'Importaciones 21%=0%' },
      { id: 'e', name: 'IVA 10%' },
    ];
    expect(selectImportTaxOptions(options).map(o => o.id)).toEqual(['b', 'c', 'd']);
  });

  it('tolerates a missing catalog and skips entries without an id', () => {
    expect(selectImportTaxOptions(undefined)).toEqual([]);
    expect(selectImportTaxOptions([{ name: 'Importaciones 21%' }])).toEqual([]);
  });
});

describe('import / compensatory tax name heuristics', () => {
  it('isImportTaxName: "import" in the name, accent/case-insensitive, compensatory excluded', () => {
    expect(isImportTaxName('Importaciones 21%')).toBe(true);
    expect(isImportTaxName('Compras IGIC IMPORTACIÓN 7%')).toBe(true);
    expect(isImportTaxName('IVA 21%')).toBe(false);
    expect(isImportTaxName('Importaciones 21% = 0 %')).toBe(false);
    expect(isImportTaxName(null)).toBe(false);
  });

  it('isCompensatoryTaxName: an import tax with the "=0%" suffix, whitespace-tolerant', () => {
    expect(isCompensatoryTaxName('Importaciones 21%=0%')).toBe(true);
    expect(isCompensatoryTaxName('Importaciones 21% =0%')).toBe(true);
    expect(isCompensatoryTaxName('Importaciones 21%')).toBe(false);
    expect(isCompensatoryTaxName('IVA 21%=0%')).toBe(false);
    expect(isCompensatoryTaxName(undefined)).toBe(false);
  });

  it('compensatoryBaseName strips "=0%" and normalizes accents, case and spaces', () => {
    expect(compensatoryBaseName('Importaciones 21%=0%')).toBe('importaciones 21%');
    expect(compensatoryBaseName('  Compras IGIC  IMPORTACIÓN 7% = 0 %')).toBe('compras igic importacion 7%');
  });

  it('compensatoryNameRate reads the rate before "=0%", decimal comma included', () => {
    expect(compensatoryNameRate('Importaciones 21%=0%')).toBe(21);
    expect(compensatoryNameRate('Importaciones 5,5 % = 0%')).toBe(5.5);
    expect(compensatoryNameRate('Importaciones 21%')).toBeNull();
  });
});

const CATALOG = [
  { id: 'imp21', name: 'Importaciones 21%' },
  { id: 'comp21', name: 'Importaciones 21%=0%' },
  { id: 'compOther10', name: 'Otras importaciones 10%=0%' },
  { id: 'ivaComp', name: 'IVA 21%=0%' },
];

describe('findCompensatoryTax', () => {
  it('matches by name without "=0%" first', () => {
    expect(findCompensatoryTax('IMPORTACIONES 21%', 21, CATALOG)?.id).toBe('comp21');
  });

  it('falls back to a compensatory tax with the same rate in its name', () => {
    expect(findCompensatoryTax('Importaciones reducido', 10, CATALOG)?.id).toBe('compOther10');
  });

  it('returns null with no name match and no (or no matching) rate, or no catalog', () => {
    expect(findCompensatoryTax('Importaciones reducido', null, CATALOG)).toBeNull();
    expect(findCompensatoryTax('Importaciones reducido', 4, CATALOG)).toBeNull();
    expect(findCompensatoryTax('Importaciones 21%', 21, undefined)).toBeNull();
  });
});

describe('planCompensatoryLines — negative base AND quota (Classic "Caso 4", QA CP-18)', () => {
  const rateOf = row => row.serverRate;
  const imp = (id, base, amount, extra = {}) => ({
    id, tax: 'imp21', taxLabel: 'Importaciones 21%', taxableAmount: base, taxAmount: amount, serverRate: 21, ...extra,
  });
  const comp = (id, base, amount, extra = {}) => ({
    id, tax: 'comp21', taxLabel: 'Importaciones 21%=0%', taxableAmount: base, taxAmount: amount, serverRate: 0, ...extra,
  });

  it('plans one line per import tax with base and quota = minus the sums, ignoring drafts, non-import and 0% rows', () => {
    const rows = [
      imp('r1', 100, 21),
      imp('r2', 50.25, 10.55),
      imp(null, 999, 209.79),
      { id: 'r3', tax: 'iva21', taxLabel: 'IVA 21%', taxableAmount: 70, taxAmount: 14.7, serverRate: 21 },
    ];
    const plan = planCompensatoryLines(rows, rateOf, CATALOG);
    expect(plan.groups).toBe(1);
    expect(plan.missing).toEqual([]);
    expect(plan.toUpdate).toEqual([]);
    expect(plan.outOfSync).toBe(false);
    expect(plan.toCreate).toEqual([
      { tax: 'comp21', taxLabel: 'Importaciones 21%=0%', taxableAmount: -150.25, taxAmount: -31.55 },
    ]);
  });

  it('QA CP-18: 3.700 / 777 is compensated by -3.700 / -777, so the tax amounts net to zero', () => {
    const plan = planCompensatoryLines([imp('r1', 3700, 777)], rateOf, CATALOG);
    expect(plan.toCreate).toEqual([
      { tax: 'comp21', taxLabel: 'Importaciones 21%=0%', taxableAmount: -3700, taxAmount: -777 },
    ]);
  });

  it('skips a group whose compensatory row already has exactly that base and quota', () => {
    const plan = planCompensatoryLines([imp('r1', 100, 21), comp('c1', -100, -21)], rateOf, CATALOG);
    expect(plan.toCreate).toEqual([]);
    expect(plan.toUpdate).toEqual([]);
    expect(plan.outOfSync).toBe(false);
  });

  it('updates (not duplicates) a compensatory row left behind by an edit of the import line', () => {
    // The import line went from 100 to 200, or the row still carries the old quota 0.
    for (const stale of [comp('c1', -100, -21), comp('c1', -200, 0)]) {
      const plan = planCompensatoryLines([imp('r1', 200, 42), stale], rateOf, CATALOG);
      expect(plan.toCreate).toEqual([]);
      expect(plan.toUpdate).toEqual([
        { id: 'c1', tax: 'comp21', taxLabel: 'Importaciones 21%=0%', taxableAmount: -200, taxAmount: -42 },
      ]);
      expect(plan.outOfSync).toBe(true);
    }
  });

  it('flags a compensatory row whose import line was deleted, without planning anything for it', () => {
    const plan = planCompensatoryLines([comp('c1', -100, -21)], rateOf, CATALOG);
    expect(plan.groups).toBe(0);
    expect(plan.toCreate).toEqual([]);
    expect(plan.toUpdate).toEqual([]);
    expect(plan.outOfSync).toBe(true);
  });

  it('reports each import tax without a compensatory tax once in missing', () => {
    const rows = [
      { id: 'r1', tax: 'imp4', taxLabel: 'Importaciones 4%', taxableAmount: 10, taxAmount: 0.4, serverRate: 4 },
      { id: 'r2', tax: 'imp4', taxLabel: 'Importaciones 4%', taxableAmount: 20, taxAmount: 0.8, serverRate: 4 },
    ];
    const plan = planCompensatoryLines(rows, rateOf, CATALOG);
    expect(plan.toCreate).toEqual([]);
    expect(plan.missing).toEqual(['Importaciones 4%']);
  });

  it('with Multiple DUA groups per tax and DUA, each line carrying its DUA and date', () => {
    const rows = [
      imp('r1', 100, 21, { aeatsiiDua: ' DUA-A ', aeatsiiFechaDua: '2026-11-01' }),
      imp('r2', 40, 8.4, { aeatsiiDua: 'DUA-B', aeatsiiFechaDua: '2026-11-02' }),
      imp('r3', 60, 12.6, { aeatsiiDua: 'DUA-B', aeatsiiFechaDua: '2026-11-02' }),
      // DUA-A already compensated: same tax, same base and quota, same DUA.
      comp('c1', -100, -21, { aeatsiiDua: 'DUA-A' }),
    ];
    const plan = planCompensatoryLines(rows, rateOf, CATALOG, true);
    expect(plan.groups).toBe(2);
    expect(plan.toCreate).toEqual([{
      tax: 'comp21', taxLabel: 'Importaciones 21%=0%', taxableAmount: -100, taxAmount: -21,
      aeatsiiDua: 'DUA-B', aeatsiiFechaDua: '2026-11-02',
    }]);
    expect(plan.outOfSync).toBe(false);
  });

  it('without Multiple DUA the DUA is ignored: rows of one tax form a single group', () => {
    const rows = [imp('r1', 100, 21, { aeatsiiDua: 'DUA-A' }), imp('r2', 40, 8.4, { aeatsiiDua: 'DUA-B' })];
    const plan = planCompensatoryLines(rows, rateOf, CATALOG, false);
    expect(plan.groups).toBe(1);
    expect(plan.toCreate).toEqual([{ tax: 'comp21', taxLabel: 'Importaciones 21%=0%', taxableAmount: -140, taxAmount: -29.4 }]);
  });
});

describe('parseRate / rateLabel — the Tipo column', () => {
  it('parseRate accepts numbers and "10", "10%", "5,2 %" strings; null otherwise', () => {
    expect(parseRate(21)).toBe(21);
    expect(parseRate('10%')).toBe(10);
    expect(parseRate('5,2 %')).toBe(5.2);
    expect(parseRate('-3')).toBe(-3);
    expect(parseRate('')).toBeNull();
    expect(parseRate(null)).toBeNull();
    expect(parseRate('abc')).toBeNull();
    expect(parseRate(Number.NaN)).toBeNull();
  });

  it('rateLabel prefers the selector rate, falls back to the saved rate, else a dash', () => {
    expect(rateLabel({ tax: 't1', serverRate: 7 }, { t1: '21%' })).toBe('21%');
    expect(rateLabel({ tax: 't1', serverRate: 7 }, {})).toBe('7%');
    expect(rateLabel({ tax: '', serverRate: null }, { t1: '21' })).toBe('—');
  });
});

describe('useSiiDeferredVat — the compensatory line is offered only on deferred VAT', () => {
  const jsonResponse = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
  const props = { apiBaseUrl: '/sws/neo/purchase-invoice', recordId: 'inv 1', enabled: true, refreshKey: 'k1' };

  beforeEach(() => { mockApiFetch.mockReset(); });

  it('is false while loading, then true when the action answers deferredVat: true', async () => {
    let resolve;
    mockApiFetch.mockReturnValue(new Promise(r => { resolve = r; }));
    const { result } = renderHook(() => useSiiDeferredVat(props));
    expect(result.current).toBe(false);
    expect(mockApiFetch).toHaveBeenCalledWith('/header/inv%201/action/siiDeferredVat');
    resolve(jsonResponse({ deferredVat: true }));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('stays false on a non-OK answer, a rejected request, or a non-true value', async () => {
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ deferredVat: true }, false));
    const a = renderHook(() => useSiiDeferredVat(props));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(a.result.current).toBe(false);

    mockApiFetch.mockRejectedValueOnce(new Error('network'));
    const b = renderHook(() => useSiiDeferredVat(props));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    expect(b.result.current).toBe(false);

    mockApiFetch.mockResolvedValueOnce(jsonResponse({ deferredVat: 'Y' }));
    const c = renderHook(() => useSiiDeferredVat(props));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(3));
    expect(c.result.current).toBe(false);
  });

  it('does not ask the server when disabled (not F5/LC, flag off) or the record is unsaved', () => {
    const a = renderHook(() => useSiiDeferredVat({ ...props, enabled: false }));
    const b = renderHook(() => useSiiDeferredVat({ ...props, recordId: null }));
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(a.result.current).toBe(false);
    expect(b.result.current).toBe(false);
  });

  it('drops back to false when it becomes disabled, and refetches on a new refreshKey', async () => {
    mockApiFetch.mockResolvedValue(jsonResponse({ deferredVat: true }));
    const { result, rerender } = renderHook(p => useSiiDeferredVat(p), { initialProps: props });
    await waitFor(() => expect(result.current).toBe(true));
    rerender({ ...props, refreshKey: 'k2' });
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    rerender({ ...props, refreshKey: 'k2', enabled: false });
    await waitFor(() => expect(result.current).toBe(false));
  });
});

describe('importDuaTotal — the Total DUA line (QA CP-5)', () => {
  it('sums base + cuota of the import rows, the compensatory =0% and tax-less rows excluded', () => {
    expect(importDuaTotal([
      { tax: 'imp21', taxLabel: 'Importaciones 21%', taxableAmount: 3700, taxAmount: 777 },
      { tax: 'imp10', taxLabel: 'Importaciones 10%', taxableAmount: 100, taxAmount: 10 },
      { tax: 'comp21', taxLabel: 'Importaciones 21%=0%', taxableAmount: -3700, taxAmount: 0 },
      { tax: '', taxLabel: '', taxableAmount: 50, taxAmount: null },
    ])).toBe(4587);
  });

  it('is null with no import row carrying an amount', () => {
    expect(importDuaTotal([])).toBeNull();
    expect(importDuaTotal(null)).toBeNull();
    expect(importDuaTotal([{ tax: 'imp21', taxLabel: 'Importaciones 21%', taxableAmount: null, taxAmount: null }])).toBeNull();
  });
});

describe('manualTaxAmount / useManualTaxTotal — import taxes apart in the totals panel (QA CP-5b)', () => {
  const jsonResponse = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
  const props = { apiBaseUrl: '/sws/neo/purchase-invoice', recordId: 'inv 1', enabled: true, refreshKey: 'k1' };

  beforeEach(() => { mockApiFetch.mockReset(); });

  it('sums only the manual (Recalculate = N) tax lines', () => {
    expect(manualTaxAmount([
      { recalculate: true, taxAmount: 21 },
      { recalculate: false, taxAmount: 777 },
      { recalculate: 'N', taxAmount: 273.004 },
      { recalculate: false, taxAmount: null },
    ])).toBe(1050);
    expect(manualTaxAmount(null)).toBe(0);
  });

  it('reads the invoice tax lines and returns their manual tax amount', async () => {
    mockApiFetch.mockResolvedValue(jsonResponse({ response: { data: [
      { recalculate: true, taxAmount: 21 }, { recalculate: false, taxAmount: 1050 },
    ] } }));
    const { result } = renderHook(() => useManualTaxTotal(props));
    expect(result.current).toBe(0);
    expect(mockApiFetch).toHaveBeenCalledWith('/tax?parentId=inv%201');
    await waitFor(() => expect(result.current).toBe(1050));
  });

  it('returns the manual tax amount from one read', async () => {
    mockApiFetch.mockResolvedValue(jsonResponse({ response: { data: [
      { recalculate: false, tax: 'imp21', 'tax$_identifier': 'Importaciones 21%', taxableAmount: 5000, taxAmount: 1050 },
    ] } }));
    const { result } = renderHook(() => useImportTaxSummary(props));
    expect(result.current.taxAmount).toBe(0);
    await waitFor(() => expect(result.current.taxAmount).toBe(1050));
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
  });

  // QA CP-40: right after "Añadir línea compensatoria" the totals panel split the tax row as
  // -420 / +420 until a reload. The block hands over the rows it re-read after the write, and the
  // amount follows them at once, with no header change and no second read.
  const IMPORT_420 = { recalculate: false, tax: 'imp21', 'tax$_identifier': 'Importaciones 21%', taxableAmount: 2000, taxAmount: 420 };
  const COMP_420 = { recalculate: false, tax: 'comp21', 'tax$_identifier': 'Importaciones 21%=0%', taxableAmount: -2000, taxAmount: -420 };

  it('QA CP-40: follows the rows the block re-read after a compensatory line, the same figure a reload reads', async () => {
    mockApiFetch.mockResolvedValue(jsonResponse({ response: { data: [IMPORT_420] } }));
    const { result, rerender } = renderHook(p => useImportTaxSummary(p), { initialProps: props });
    await waitFor(() => expect(result.current.taxAmount).toBe(420));

    act(() => { result.current.applyRows([IMPORT_420, COMP_420, { recalculate: true, taxAmount: 7 }]); });
    expect(result.current.taxAmount).toBe(0);
    rerender(props);
    expect(result.current.taxAmount).toBe(0);
    expect(mockApiFetch).toHaveBeenCalledTimes(1);

    // A reload reads the same rows and lands on the same amount.
    mockApiFetch.mockResolvedValue(jsonResponse({ response: { data: [IMPORT_420, COMP_420] } }));
    const reloaded = renderHook(() => useImportTaxSummary(props));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(reloaded.result.current.taxAmount).toBe(0));
  });

  it('QA CP-40: a read already in flight does not overwrite newer rows with an older answer', async () => {
    let resolveRead;
    mockApiFetch.mockReturnValue(new Promise(resolve => { resolveRead = resolve; }));
    const { result } = renderHook(() => useImportTaxSummary(props));
    act(() => { result.current.applyRows([IMPORT_420, COMP_420]); });
    await act(async () => { resolveRead(jsonResponse({ response: { data: [IMPORT_420] } })); });
    expect(result.current.taxAmount).toBe(0);
  });

  it('applyRows is stable across renders and inert while disabled or unsaved', () => {
    const { result, rerender } = renderHook(p => useImportTaxSummary(p), { initialProps: { ...props, enabled: false } });
    const first = result.current.applyRows;
    act(() => { result.current.applyRows([IMPORT_420]); });
    expect(result.current.taxAmount).toBe(0);
    rerender({ ...props, enabled: false, refreshKey: 'k2' });
    expect(result.current.applyRows).toBe(first);
  });

  it('is 0 when disabled, unsaved, or on a failure', async () => {
    renderHook(() => useManualTaxTotal({ ...props, enabled: false }));
    renderHook(() => useManualTaxTotal({ ...props, recordId: null }));
    expect(mockApiFetch).not.toHaveBeenCalled();
    mockApiFetch.mockResolvedValueOnce(jsonResponse({}, false));
    const { result } = renderHook(() => useManualTaxTotal(props));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(0);
  });
});

describe('missingImportTaxFields / buildImportTaxBody — per-line DUA only required for SII', () => {
  const row = { tax: 'imp21', taxableAmount: 100, taxAmount: 21, aeatsiiDua: '', aeatsiiFechaDua: '' };

  it('with Multiple DUA, lacks the DUA and its date only when SII requires them', () => {
    expect([...missingImportTaxFields(row, true)]).toEqual(['aeatsiiDua', 'aeatsiiFechaDua']);
    expect([...missingImportTaxFields(row, true, true)]).toEqual(['aeatsiiDua', 'aeatsiiFechaDua']);
    expect(missingImportTaxFields(row, true, false).size).toBe(0);
    expect(missingImportTaxFields(row, false, true).size).toBe(0);
  });

  it('an optional empty DUA or date travels as null with Multiple DUA', () => {
    expect(buildImportTaxBody(row, true)).toEqual({
      tax: 'imp21', taxableAmount: 100, taxAmount: 21, aeatsiiDua: null, aeatsiiFechaDua: null,
    });
    expect(buildImportTaxBody(row, false)).toEqual({ tax: 'imp21', taxableAmount: 100, taxAmount: 21 });
  });
});

describe('SiiImportTaxesSection — the card', () => {
  const ui = key => key;
  const RECORD = 'inv-1';
  const SERVER_ROW = {
    id: 'tl-1', tax: 'imp21', 'tax$_identifier': 'Importaciones 21%', 'tax$rate': 21,
    taxableAmount: 100, taxAmount: 21, recalculate: false, lineNo: 20,
  };
  const AUTO_ROW = { id: 'tl-auto', tax: 'iva21', recalculate: true, lineNo: 30, taxableAmount: 5, taxAmount: 1 };
  let serverRows;
  let writeResponses;

  function respond(body, ok = true) {
    return Promise.resolve({ ok, status: ok ? 200 : 500, json: async () => body });
  }

  function routeApi() {
    mockApiFetch.mockImplementation((url, opts = {}) => {
      const method = opts.method ?? 'GET';
      if (url.includes('/lines/selectors/tax')) {
        return respond({ items: [
          { id: 'imp21', label: 'Importaciones 21%', labelPrefix: '21%' },
          { id: 'comp21', label: 'Importaciones 21%=0%', labelPrefix: '0%' },
        ] });
      }
      if (url.startsWith('/tax?parentId=')) return respond({ response: { data: serverRows } });
      if (url === '/tax/callout') return respond({ updates: { taxAmount: { value: 21 } } });
      const custom = writeResponses[method];
      if (custom) return custom(url, opts);
      return respond({ response: { data: [{ id: 'tl-new' }] } });
    });
  }

  function renderCard(props = {}) {
    const onHeaderRefresh = vi.fn();
    const utils = render(h(SiiImportTaxesSection, {
      ui, multiDua: false, recordId: RECORD, data: { id: RECORD }, apiBaseUrl: '/api/purchase-invoice',
      token: 't', readOnly: false, onHeaderRefresh, ...props,
    }));
    return { ...utils, onHeaderRefresh };
  }

  const writes = method => mockApiFetch.mock.calls.filter(([, o]) => o?.method === method);

  beforeEach(() => {
    flag.enabled = true;
    serverRows = [AUTO_ROW];
    writeResponses = {};
    mockApiFetch.mockReset();
    toast.success.mockReset();
    toast.error.mockReset();
    routeApi();
  });

  // QA (ETP-6284): "-1.000,00" showed as "-1.000,0" — the base column left ~60 px of text next to
  // the currency symbol. jsdom has no layout, so the column contract is what is guarded here.
  it('gives the editable base column room for a negative amount with its currency symbol', async () => {
    serverRows = [{ ...SERVER_ROW, taxableAmount: -1000 }];
    renderCard({ data: { id: RECORD, 'currency$_identifier': 'EUR' } });
    await screen.findByTestId('SiiImportTaxesSection__row_tl-1');
    expect(screen.getByTestId('SiiImportTaxesSection__colBase').className).toBe('w-40');
    expect(screen.getByTestId('SiiImportTaxesSection__colAmount').className).toBe('w-32');
    // The text itself is MaskedAmountInput's (formatCurrency, "-1.000,00"), mocked in this file.
  });

  it('renders nothing with the flag off', () => {
    flag.enabled = false;
    expect(renderCard().container).toBeEmptyDOMElement();
  });

  it('asks to save the invoice first while it is unsaved, with no request', () => {
    renderCard({ recordId: null });
    expect(screen.getByTestId('SiiImportTaxesSection__card__title')).toHaveTextContent('sifDataTabs.importTaxes.titleCount');
    expect(screen.queryByTestId('SiiImportTaxesSection__card__subtitle')).not.toBeInTheDocument();
    expect(screen.getByTestId('SiiImportTaxesSection__saveFirst')).toHaveTextContent('sifDataTabs.importTaxes.saveFirst');
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('read-only invoice: manual rows render as text, with no inputs, add or delete', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    renderCard({ readOnly: true });
    expect(await screen.findByTestId('SiiImportTaxesSection__row_tl-1')).toHaveTextContent('Importaciones 21%');
    expect(screen.queryByTestId('SiiImportTaxesSection__row_tl-auto')).toBeNull();
    expect(screen.queryByTestId('SelectorInput__siiImportTax')).toBeNull();
    expect(screen.queryByTestId('MaskedAmountInput__siiImportTaxBase')).toBeNull();
    expect(screen.queryByTestId('Button__siiImportTaxAdd')).toBeNull();
    expect(screen.queryByTestId('Button__siiImportTaxDelete')).toBeNull();
  });

  // FC1000070: the check is on in the form but not saved yet — the rows wait for the header save.
  it('while the header check is unsaved: rows read-only, a save hint, no add and no write', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    renderCard({ saveHeaderFirst: true });
    expect(await screen.findByTestId('SiiImportTaxesSection__row_tl-1')).toHaveTextContent('Importaciones 21%');
    expect(screen.getByTestId('SiiImportTaxesSection__saveHeaderFirst'))
      .toHaveTextContent('sifDataTabs.importTaxes.saveHeaderFirst');
    expect(screen.queryByTestId('Button__siiImportTaxAdd')).toBeNull();
    expect(screen.queryByTestId('Button__siiImportTaxDelete')).toBeNull();
    expect(screen.queryByTestId('SiiImportTaxesSection__empty')).toBeNull();
    expect(writes('POST')).toHaveLength(0);
  });

  it('shows the backend message when the server refuses a row with 422', async () => {
    writeResponses.POST = () => Promise.resolve({
      ok: false, status: 422,
      json: async () => ({ status: 422, error: 'validation_error', field: 'tax', detail: 'not an import' }),
    });
    renderCard();
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith(expect.stringMatching(/^\/tax\?parentId=inv-1/)));
    fireEvent.click(screen.getByTestId('Button__siiImportTaxAdd'));
    fireEvent.click(screen.getByTestId('stub-selector-pick'));
    fireEvent.change(screen.getByTestId('MaskedAmountInput__siiImportTaxBase'), { target: { value: '100' } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('backend-error'));
    expect(screen.queryByTestId('SiiImportTaxesSection__saveHeaderFirst')).toBeNull();
  });

  it('a draft row stays local and marked until complete, then is POSTed once', async () => {
    const { onHeaderRefresh } = renderCard();
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith(expect.stringMatching(/^\/tax\?parentId=inv-1/)));
    fireEvent.click(screen.getByTestId('Button__siiImportTaxAdd'));
    // Tax picked, base still empty: nothing is sent, the base cell is flagged.
    fireEvent.click(screen.getByTestId('stub-selector-pick'));
    await waitFor(() => expect(screen.getByTestId('MaskedAmountInput__siiImportTaxBase')).toHaveAttribute('aria-invalid', 'true'));
    expect(writes('POST').filter(([u]) => u === '/tax')).toHaveLength(0);

    serverRows = [AUTO_ROW, { ...SERVER_ROW, id: 'tl-new', lineNo: 40 }];
    fireEvent.change(screen.getByTestId('MaskedAmountInput__siiImportTaxBase'), { target: { value: '100' } });
    await waitFor(() => expect(onHeaderRefresh).toHaveBeenCalledTimes(1));
    const posts = writes('POST').filter(([u]) => u === '/tax');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body)).toEqual({
      tax: 'imp21', taxableAmount: 100, taxAmount: 21, parentId: 'inv-1', lineNo: 40, recalculate: false,
    });
  });

  it('a saved row PATCHes only when a value really changed', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    const { onHeaderRefresh } = renderCard();
    const base = await screen.findByTestId('MaskedAmountInput__siiImportTaxBase');
    fireEvent.change(base, { target: { value: '100' } });
    expect(writes('PATCH')).toHaveLength(0);

    fireEvent.change(base, { target: { value: '200' } });
    await waitFor(() => expect(writes('PATCH')).toHaveLength(1));
    expect(writes('PATCH')[0][0]).toBe('/tax/tl-1');
    expect(JSON.parse(writes('PATCH')[0][1].body)).toEqual({ tax: 'imp21', taxableAmount: 200, taxAmount: 21 });
    await waitFor(() => expect(onHeaderRefresh).toHaveBeenCalledTimes(1));
  });

  it('deletes a saved row only after confirmation, then refreshes the header', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    const { onHeaderRefresh } = renderCard();
    fireEvent.click(await screen.findByTestId('Button__siiImportTaxDelete'));
    expect(writes('DELETE')).toHaveLength(0);
    serverRows = [AUTO_ROW];
    fireEvent.click(screen.getByTestId('stub-delete-confirm'));
    await waitFor(() => expect(onHeaderRefresh).toHaveBeenCalledTimes(1));
    expect(writes('DELETE').map(([u]) => u)).toEqual(['/tax/tl-1']);
    expect(toast.success).toHaveBeenCalledWith('sifDataTabs.importTaxes.deleted');
    await waitFor(() => expect(screen.queryByTestId('SiiImportTaxesSection__row_tl-1')).toBeNull());
  });

  it('offers the compensatory line only on deferred VAT and POSTs it with a negative base and quota', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    const { unmount } = renderCard({ deferredVat: false });
    await screen.findByTestId('SiiImportTaxesSection__row_tl-1');
    expect(screen.queryByTestId('Button__siiImportTaxCompensate')).toBeNull();
    unmount();

    const { onHeaderRefresh } = renderCard({ deferredVat: true });
    const button = await screen.findByTestId('Button__siiImportTaxCompensate');
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(onHeaderRefresh).toHaveBeenCalled());
    const posts = writes('POST').filter(([u]) => u === '/tax');
    expect(JSON.parse(posts[0][1].body)).toEqual({
      tax: 'comp21', taxableAmount: -100, taxAmount: -21, parentId: 'inv-1', lineNo: 40, recalculate: false,
    });
    expect(toast.success).toHaveBeenCalledWith('sifDataTabs.importTaxes.compensatoryAdded');
  });

  // QA CP-40: the rows re-read after the compensatory write reach the totals panel directly.
  it('hands the rows it re-reads after the compensatory write to onTaxRowsLoaded', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    const onTaxRowsLoaded = vi.fn();
    renderCard({ deferredVat: true, onTaxRowsLoaded });
    const button = await screen.findByTestId('Button__siiImportTaxCompensate');
    await waitFor(() => expect(button).toBeEnabled());
    expect(onTaxRowsLoaded).toHaveBeenLastCalledWith([SERVER_ROW, AUTO_ROW]);
    const COMP = { ...SERVER_ROW, id: 'tl-comp', tax: 'comp21', 'tax$_identifier': 'Importaciones 21%=0%', taxableAmount: -100, taxAmount: -21, lineNo: 40 };
    serverRows = [SERVER_ROW, AUTO_ROW, COMP];
    fireEvent.click(button);
    await waitFor(() => expect(onTaxRowsLoaded).toHaveBeenLastCalledWith([SERVER_ROW, AUTO_ROW, COMP]));
    expect(manualTaxAmount(onTaxRowsLoaded.mock.lastCall[0])).toBe(0);
  });

  it('a compensatory row out of sync with its import line: warning, then the button PATCHes it', async () => {
    const STALE = {
      id: 'tl-comp', tax: 'comp21', 'tax$_identifier': 'Importaciones 21%=0%', 'tax$rate': 0,
      taxableAmount: -100, taxAmount: 0, recalculate: false, lineNo: 40,
    };
    serverRows = [SERVER_ROW, STALE, AUTO_ROW];
    const { onHeaderRefresh } = renderCard({ deferredVat: true });
    expect(await screen.findByTestId('SiiImportTaxesSection__compensatoryOutOfSync'))
      .toHaveTextContent('sifDataTabs.importTaxes.compensatoryOutOfSync');
    const button = screen.getByTestId('Button__siiImportTaxCompensate');
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveTextContent('sifDataTabs.importTaxes.updateCompensatory');
    fireEvent.click(button);
    await waitFor(() => expect(onHeaderRefresh).toHaveBeenCalled());
    expect(writes('POST').filter(([u]) => u === '/tax')).toHaveLength(0);
    expect(writes('PATCH').map(([u]) => u)).toEqual(['/tax/tl-comp']);
    expect(JSON.parse(writes('PATCH')[0][1].body)).toEqual({ tax: 'comp21', taxableAmount: -100, taxAmount: -21 });
    expect(toast.success).toHaveBeenCalledWith('sifDataTabs.importTaxes.compensatoryUpdated');
  });

  it('no out-of-sync warning while the compensatory row matches', async () => {
    serverRows = [SERVER_ROW, {
      id: 'tl-comp', tax: 'comp21', 'tax$_identifier': 'Importaciones 21%=0%', 'tax$rate': 0,
      taxableAmount: -100, taxAmount: -21, recalculate: false, lineNo: 40,
    }, AUTO_ROW];
    renderCard({ deferredVat: true });
    await screen.findByTestId('SiiImportTaxesSection__row_tl-comp');
    expect(screen.queryByTestId('SiiImportTaxesSection__compensatoryOutOfSync')).toBeNull();
  });

  it('a failed compensatory POST shows the error and no success toast', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    writeResponses.POST = () => respond({ error: 'x' }, false);
    renderCard({ deferredVat: true });
    const button = await screen.findByTestId('Button__siiImportTaxCompensate');
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('backend-error'));
    await waitFor(() => expect(button).toBeEnabled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('Multiple DUA: warns when any row has a DUA date after the accounting register date', async () => {
    const dated = (id, date) => ({ ...SERVER_ROW, id, aeatsiiDua: `DUA-${id}`, aeatsiiFechaDua: date });
    const hint = () => screen.queryByTestId('SiiImportTaxesSection__dateHint');
    const cases = [
      { rows: [dated('a', '2026-11-04'), dated('b', '2026-11-06')], reg: '2026-11-05', shown: true },
      { rows: [dated('a', '2026-11-04'), dated('b', '2026-11-05')], reg: '2026-11-05', shown: false },
      { rows: [dated('a', '2026-11-06')], reg: null, shown: false },
      { rows: [dated('a', '')], reg: '2026-11-05', shown: false },
    ];
    for (const { rows, reg, shown } of cases) {
      serverRows = [...rows, AUTO_ROW];
      const { unmount } = renderCard({ multiDua: true, readOnly: true, accountingRegisterDate: reg });
      await screen.findByTestId('SiiImportTaxesSection__row_a');
      if (shown) expect(hint()).toHaveTextContent('sifDataTabs.dua.dateAfterAccountingDate');
      else expect(hint()).toBeNull();
      unmount();
    }
  });

  it('without Multiple DUA the per-row date warning is never shown', async () => {
    serverRows = [{ ...SERVER_ROW, id: 'a', aeatsiiFechaDua: '2026-11-06' }, AUTO_ROW];
    renderCard({ multiDua: false, readOnly: true, accountingRegisterDate: '2026-11-05' });
    await screen.findByTestId('SiiImportTaxesSection__row_a');
    expect(screen.queryByTestId('SiiImportTaxesSection__dateHint')).toBeNull();
  });

  it('Multiple DUA: the row date warning uses the text the caller names (Fecha contable outside SII)', async () => {
    serverRows = [{ ...SERVER_ROW, id: 'a', aeatsiiDua: 'D', aeatsiiFechaDua: '2026-11-06' }, AUTO_ROW];
    renderCard({
      multiDua: true, readOnly: true, accountingRegisterDate: '2026-11-05',
      dateHintKey: 'sifDataTabs.dua.dateAfterAccountingDateNoSii',
    });
    await screen.findByTestId('SiiImportTaxesSection__row_a');
    expect(screen.getByTestId('SiiImportTaxesSection__dateHint'))
      .toHaveTextContent('sifDataTabs.dua.dateAfterAccountingDateNoSii');
  });

  it('is a section of the import block: title, no step number, only the Total DUA line (CP-5)', async () => {
    serverRows = [SERVER_ROW, { ...SERVER_ROW, id: 'tl-comp', tax: 'comp21', 'tax$_identifier': 'Importaciones 21%=0%', taxableAmount: -100, taxAmount: 0 }, AUTO_ROW];
    renderCard();
    await screen.findByTestId('SiiImportTaxesSection__row_tl-1');
    expect(screen.getByTestId('SiiImportTaxesSection__card__title')).toHaveTextContent('sifDataTabs.importTaxes.titleCount');
    expect(screen.queryByTestId('SiiImportTaxesSection__card__step')).toBeNull();
    expect(screen.queryByTestId('SiiImportTaxesSection__summary')).toBeNull();
    expect(screen.getByTestId('SiiImportTaxesSection__duaTotalLabel')).toHaveTextContent('sifDataTabs.importTaxes.duaTotal');
    // 100 base + 21 cuota of the import row; the compensatory =0% row does not count.
    expect(screen.getByTestId('SiiImportTaxesSection__duaTotalValue').textContent).toMatch(/121/);
    // The per-row amounts stay.
    expect(screen.getAllByTestId('SiiImportTaxesSection__amount').length).toBeGreaterThan(0);
    expect(screen.getByTestId('Button__siiImportTaxAdd')).toBeInTheDocument();
  });

  it('new design: heading carries the row count, one white card holds table + footer (add left, Total DUA right)', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    const uiWithParams = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);
    renderCard({ ui: uiWithParams, deferredVat: true, data: { id: RECORD, 'currency$_identifier': 'EUR' } });
    await screen.findByTestId('SiiImportTaxesSection__row_tl-1');
    expect(screen.getByTestId('SiiImportTaxesSection__card__title'))
      .toHaveTextContent('sifDataTabs.importTaxes.titleCount:{"count":1}');
    const card = screen.getByTestId('SiiImportTaxesSection__tableWrap');
    expect(card.className).toContain('bg-card');
    expect(screen.getByTestId('SiiImportTaxesSection__thead').className).toContain('bg-card');
    expect(screen.getByTestId('SiiImportTaxesSection__thead').className).not.toContain('bg-muted');
    const footer = screen.getByTestId('SiiImportTaxesSection__footer');
    expect(card).toContainElement(footer);
    expect(footer).toContainElement(screen.getByTestId('Button__siiImportTaxAdd'));
    expect(footer).toContainElement(screen.getByTestId('Button__siiImportTaxCompensate'));
    expect(footer).toContainElement(screen.getByTestId('SiiImportTaxesSection__duaTotal'));
    // Link-style actions (underlined text), and the delete icon in the destructive colour.
    expect(screen.getByTestId('Button__siiImportTaxAdd').className).toContain('underline');
    expect(screen.getByTestId('Button__siiImportTaxCompensate').className).toContain('underline');
    expect(screen.getByTestId('Button__siiImportTaxDelete').className).toContain('text-destructive');
  });

  it('new design: an editable invoice with no rows shows the card with only its footer actions', async () => {
    serverRows = [AUTO_ROW];
    renderCard();
    const footer = await screen.findByTestId('SiiImportTaxesSection__footer');
    expect(screen.queryByTestId('SiiImportTaxesSection__table')).toBeNull();
    expect(footer).toContainElement(screen.getByTestId('Button__siiImportTaxAdd'));
    expect(screen.queryByTestId('SiiImportTaxesSection__duaTotal')).toBeNull();
  });

  it('new design: read-only keeps the Total DUA in the footer, with no add buttons', async () => {
    serverRows = [SERVER_ROW, AUTO_ROW];
    renderCard({ readOnly: true });
    await screen.findByTestId('SiiImportTaxesSection__row_tl-1');
    const footer = screen.getByTestId('SiiImportTaxesSection__footer');
    expect(footer).toContainElement(screen.getByTestId('SiiImportTaxesSection__duaTotal'));
    expect(screen.queryByTestId('SiiImportTaxesSection__footerActions')).toBeNull();
    expect(screen.queryByTestId('Button__siiImportTaxAdd')).toBeNull();
  });

  it('Multiple DUA: the per-line DUA carries the asterisk only when SII requires it', async () => {
    serverRows = [{ ...SERVER_ROW, aeatsiiDua: 'D1', aeatsiiFechaDua: '2026-11-01' }, AUTO_ROW];
    const mark = () => screen.queryAllByTestId(/^RequiredMark__siiImportTax_/);
    const { unmount } = renderCard({ multiDua: true, duaRequired: true });
    await screen.findByTestId('SiiImportTaxesSection__row_tl-1');
    expect(mark()).toHaveLength(2);
    unmount();
    renderCard({ multiDua: true, duaRequired: false });
    await screen.findByTestId('SiiImportTaxesSection__row_tl-1');
    expect(mark()).toHaveLength(0);
  });

  it('Multiple DUA, organization not in SII: a row without DUA is saved with a null DUA', async () => {
    const { onHeaderRefresh } = renderCard({ multiDua: true, duaRequired: false });
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith(expect.stringMatching(/^\/tax\?parentId=inv-1/)));
    fireEvent.click(screen.getByTestId('Button__siiImportTaxAdd'));
    fireEvent.click(screen.getByTestId('stub-selector-pick'));
    serverRows = [AUTO_ROW, { ...SERVER_ROW, id: 'tl-new', lineNo: 40 }];
    fireEvent.change(screen.getByTestId('MaskedAmountInput__siiImportTaxBase'), { target: { value: '100' } });
    await waitFor(() => expect(onHeaderRefresh).toHaveBeenCalledTimes(1));
    const posts = writes('POST').filter(([u]) => u === '/tax');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body)).toMatchObject({ aeatsiiDua: null, aeatsiiFechaDua: null });
  });
});
