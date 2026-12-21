// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/i18n', () => {
  const ui = (k) => k;
  return { useUI: () => ui, useLocaleSwitch: () => ({ locale: 'es_ES' }) };
});
const mockTrack = vi.fn();
vi.mock('@/lib/observability.js', () => ({ track: (...args) => mockTrack(...args) }));
vi.mock('@/hooks/useUnsavedChangesGuard.js', () => ({ useUnsavedChangesGuard: () => {} }));
// The app's shared data cache (DataProvider). Null by default (no provider: every read goes to the network); a test
// sets a real query cache to cover the cached reads (ETP-6747).
const mockDataCache = { value: null };
vi.mock('@etendo-ai/app-shell-core/data', async (importOriginal) => ({
  ...(await importOriginal()),
  useOptionalDataCache: () => mockDataCache.value,
}));
vi.mock('@/lib/backendErrors.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    extractBackendErrorCode: () => null, extractBackendMessageKeys: () => undefined, hasMappedMessageKey: () => false,
    isDuplicateConflict: () => false,
    // The stale refusal goes through the real translator, so the toast is the production mapping's key. Its ui
    // brackets the key: the translator drops a translation equal to its key as missing.
    translateBackendErrorBody: (body, ui, fallback) => (body?.error === 'stale_record'
      ? actual.translateBackendErrorBody(body, (k) => `[${k}]`, fallback)
      : body?.error?.message ?? fallback),
  };
});
// EntityForm is the real form elsewhere; here a stub exposing value, read-only state and errors per field.
vi.mock('@/components/contract-ui/EntityForm.jsx', () => ({
  EntityForm: ({ fields, data, onChange, readOnly, fieldErrors }) => (
    <div>
      {fields.map((f) => (
        <label key={f.key}>
          {f.label}
          <input
            data-testid={`cf-${f.key}`}
            value={data[f.key] ?? ''}
            disabled={readOnly}
            onChange={(e) => onChange(f.key, e.target.value)} />
          {fieldErrors?.[f.key] && <span data-testid={`cf-err-${f.key}`}>{fieldErrors[f.key]}</span>}
        </label>
      ))}
    </div>
  ),
}));

import { toast } from 'sonner';
import { createQueryCache } from '@etendo-ai/app-shell-core/data';
import CustomFieldsTab from '../CustomFieldsTab.jsx';

// ETP-6747: the record's own window answers (`attrValues=true`); fixtures are written in the tab's shape and sent
// in the wire shape of com.etendoerp.go `CustomFieldValuesPayload`.
const wire = ({ id, spec, editable, definitions, _attributes }) => ({
  response: {
    status: 0,
    customFields: { spec, definitions },
    data: [{
      id, updated: `upd-${id}`, _customFieldsVersion: `ver-${id}`, _customFieldsEditable: editable,
      _customFields: Object.fromEntries(Object.entries(_attributes).map(([key, { value }]) => [key, value])),
    }],
  },
});
const ok = (record) => ({ ok: true, status: 200, json: async () => wire(record) });
const record = (overrides = {}) => ({
  id: 'R1', spec: 'sales-order', editable: true,
  definitions: [
    { id: 'T1', name: 'Ref', dataType: 'T', sequenceNumber: 10 },
    { id: 'N1', name: 'Qty', dataType: 'N', sequenceNumber: 20 },
  ],
  _attributes: { T1: { value: 'abc' } },
  ...overrides,
});

describe('CustomFieldsTab (ETP-6590)', () => {
  beforeEach(() => { mockApiFetch.mockReset(); vi.mocked(toast.success).mockClear(); vi.mocked(toast.error).mockClear(); });

  // ETP-6747 repro: a manual role reaches the window but not the Settings window (`attribute-definition` spec), so
  // both calls must go through the record's own window and never through `/attribute-definition/`.
  it('reads and writes through the record\'s window, never the attribute-definition spec', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record()));
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" entity="header" />);
    expect(mockApiFetch.mock.calls[0][0]).toBe('/sales-order/header/R1?attrValues=true');
    const qty = await screen.findByTestId('cf-N1');
    expect(screen.getByTestId('cf-T1').value).toBe('abc');
    fireEvent.change(qty, { target: { value: '5' } });
    mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
    fireEvent.click(screen.getByTestId('custom-fields-save'));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    const [path, options] = mockApiFetch.mock.calls[1];
    expect(path).toBe('/sales-order/header/R1?attrValues=true');
    expect(options.method).toBe('PATCH');
    expect(JSON.parse(options.body)).toEqual({ updated: 'upd-R1', _customFieldsVersion: 'ver-R1', _customFields: { N1: 5 } });
    await waitFor(() => expect(screen.queryByTestId('custom-fields-save')).toBeNull());
    expect(mockApiFetch.mock.calls.some(([url]) => url.includes('/attribute-definition/'))).toBe(false);
  });

  it('a save that finishes after switching record does not show the old record', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record()));
    const { rerender } = render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" entity="header" />);
    fireEvent.change(await screen.findByTestId('cf-N1'), { target: { value: '5' } });
    let finishSave;
    mockApiFetch.mockReturnValueOnce(new Promise((resolve) => { finishSave = resolve; }));
    fireEvent.click(screen.getByTestId('custom-fields-save'));
    mockApiFetch.mockResolvedValueOnce(ok(record({ id: 'R2', _attributes: { T1: { value: 'second' } } })));
    rerender(<CustomFieldsTab recordId="R2" data={{ id: 'R2' }} spec="sales-order" entity="header" />);
    await waitFor(() => expect(screen.getByTestId('cf-T1').value).toBe('second'));
    finishSave(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId('cf-T1').value).toBe('second');
    expect(screen.getByTestId('cf-N1').value).toBe('');
  });

  it('hides itself when the window has no custom fields', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record({ definitions: [], _attributes: {} })));
    const onVisibilityChange = vi.fn();
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" entity="header" onVisibilityChange={onVisibilityChange} />);
    await waitFor(() => expect(onVisibilityChange).toHaveBeenCalledWith(false));
  });

  it('renders read-only when the server answers editable: false', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false })));
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" entity="header" />);
    expect((await screen.findByTestId('cf-T1')).disabled).toBe(true);
    expect(screen.getByTestId('custom-fields-locked-hint')).toBeTruthy();
  });

  it('shows a refusal naming one field under that field', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record()));
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" entity="header" />);
    fireEvent.change(await screen.findByTestId('cf-N1'), { target: { value: '7' } });
    mockApiFetch.mockResolvedValueOnce({
      ok: false, status: 422, json: async () => ({ error: { message: 'Bad number', field: 'N1' } }),
    });
    fireEvent.click(screen.getByTestId('custom-fields-save'));
    expect((await screen.findByTestId('cf-err-N1')).textContent).toBe('Bad number');
  });

  it('renders nothing and reads nothing on a new record, and declares itself hidden while new', () => {
    const { container } = render(<CustomFieldsTab recordId="new" isNew data={{}} spec="sales-order" entity="header" />);
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
    expect(CustomFieldsTab.hiddenWhileNew).toBe(true);
    expect(CustomFieldsTab.requiresSavedRecord).toBeUndefined();
  });

  const refusal = (status, body = {}) => ({ ok: false, status, json: async () => body });
  const readCalls = () => mockApiFetch.mock.calls.filter(([, options]) => !options?.method);
  const writeBody = () => JSON.parse(mockApiFetch.mock.calls.find(([, options]) => options?.method === 'PATCH')[1].body);
  const props = (extra = {}) => ({ recordId: 'R1', data: { id: 'R1' }, spec: 'sales-order', entity: 'header', ...extra });

  describe('visibility reporting', () => {
    it('reports true when the window has definitions, and never reports before the first answer', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const onVisibilityChange = vi.fn();
      render(<CustomFieldsTab {...props({ onVisibilityChange })} />);
      expect(onVisibilityChange).not.toHaveBeenCalled();
      await screen.findByTestId('cf-T1');
      expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
    });

    it('reports false when every definition has a data type the tab cannot render', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ definitions: [{ id: 'Z', name: 'Odd', dataType: 'Z' }] })));
      const onVisibilityChange = vi.fn();
      render(<CustomFieldsTab {...props({ onVisibilityChange })} />);
      await waitFor(() => expect(onVisibilityChange).toHaveBeenCalledWith(false));
    });
  });

  describe('new (unsaved) record', () => {
    it('reads nothing while new and reads once the record is saved (isNew flips, id arrives)', async () => {
      const { rerender, container } = render(<CustomFieldsTab recordId="new" isNew data={{}} spec="sales-order" entity="header" />);
      expect(mockApiFetch).not.toHaveBeenCalled();
      expect(container.innerHTML).toBe('');
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      rerender(<CustomFieldsTab recordId="R1" isNew={false} data={{ id: 'R1' }} spec="sales-order" entity="header" />);
      expect(await screen.findByTestId('cf-T1')).toBeTruthy();
      expect(readCalls()).toHaveLength(1);
    });

    it('reads nothing without a spec', () => {
      render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} />);
      expect(mockApiFetch).not.toHaveBeenCalled();
    });
  });

  describe('re-read triggers', () => {
    // QA BUG-2 — DetailView hands the tab `data = {}` first and the record a render later (and the lock of a
    // completed document flips with it); that used to change the re-read key once and send a second GET.
    it('reads once per open while the header record arrives (data {} → record, lock settling)', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { rerender } = render(<CustomFieldsTab {...props({ data: {}, isDocumentReadOnly: false })} />);
      rerender(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't1' }, isDocumentReadOnly: true })} />);
      await screen.findByTestId('cf-T1');
      rerender(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't1' }, isDocumentReadOnly: true })} />);
      await act(async () => {});
      expect(readCalls()).toHaveLength(1);
    });

    it('reads once when the record is already loaded on open', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't1' } })} />);
      await screen.findByTestId('cf-T1');
      await act(async () => {});
      expect(readCalls()).toHaveLength(1);
    });

    it('reads once for a record switch even when the previous record\'s data is still on screen', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { rerender } = render(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't1' } })} />);
      await screen.findByTestId('cf-T1');
      mockApiFetch.mockResolvedValueOnce(ok(record({ id: 'R2' })));
      rerender(<CustomFieldsTab {...props({ recordId: 'R2', data: { id: 'R1', updated: 't1' } })} />);
      rerender(<CustomFieldsTab {...props({ recordId: 'R2', data: { id: 'R2', updated: 'u1' } })} />);
      await act(async () => {});
      expect(readCalls()).toHaveLength(2);
      expect(readCalls()[1][0]).toContain('/R2?attrValues=true');
    });

    it('re-reads when data.updated changes and keeps showing the record meanwhile', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { rerender } = render(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't1' } })} />);
      await screen.findByTestId('cf-T1');
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'fresh' } } })));
      rerender(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't2' } })} />);
      await waitFor(() => expect(screen.getByTestId('cf-T1').value).toBe('fresh'));
      expect(readCalls()).toHaveLength(2);
    });

    // ETP-6747 (Alex S1): a re-read from a `data.updated` change, not a 409, merges the draft the same way.
    it('a data.updated re-read drops the draft of a server-changed field and keeps the unchanged one', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
      const { rerender } = render(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't1' } })} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'mine' } });
      fireEvent.change(screen.getByTestId('cf-N1'), { target: { value: '7' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'theirs' }, N1: { value: 5 } } })));
      rerender(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't2' } })} />);
      await waitFor(() => expect(screen.getByTestId('cf-T1').value).toBe('theirs'));
      expect(screen.getByTestId('cf-N1').value).toBe('7');
      expect(screen.getByTestId('custom-fields-save')).toBeTruthy();
      expect(readCalls()).toHaveLength(2);
      expect(toast.error).not.toHaveBeenCalled();
    });

    // A keystroke landing while the re-read is in flight joins the draft before the answer merges it, so it is
    // judged like any other drafted key: kept on a field the server did not change, dropped on one it did.
    it('a field typed while a re-read is in flight is kept unless the server changed that field', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
      const { rerender } = render(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't1' } })} />);
      await screen.findByTestId('cf-T1');
      let finishRead;
      mockApiFetch.mockReturnValueOnce(new Promise((resolve) => { finishRead = resolve; }));
      rerender(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 't2' } })} />);
      await waitFor(() => expect(readCalls()).toHaveLength(2));
      fireEvent.change(screen.getByTestId('cf-N1'), { target: { value: '8' } });
      fireEvent.change(screen.getByTestId('cf-T1'), { target: { value: 'typed' } });
      await act(async () => { finishRead(ok(record({ _attributes: { T1: { value: 'theirs' }, N1: { value: 5 } } }))); });
      expect(screen.getByTestId('cf-N1').value).toBe('8');
      expect(screen.getByTestId('cf-T1').value).toBe('theirs');
    });

    it('re-reads when isDocumentReadOnly flips, so a completed document becomes read-only', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { rerender } = render(<CustomFieldsTab {...props({ isDocumentReadOnly: false })} />);
      expect((await screen.findByTestId('cf-T1')).disabled).toBe(false);
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false })));
      rerender(<CustomFieldsTab {...props({ isDocumentReadOnly: true })} />);
      await waitFor(() => expect(screen.getByTestId('cf-T1').disabled).toBe(true));
      expect(readCalls()).toHaveLength(2);
    });

    it('a record change resets the draft and reads the new record', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { rerender } = render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'edited' } });
      expect(screen.getByTestId('custom-fields-save')).toBeTruthy();
      mockApiFetch.mockResolvedValueOnce(ok(record({ id: 'R2', _attributes: { T1: { value: 'other' } } })));
      rerender(<CustomFieldsTab {...props({ recordId: 'R2', data: { id: 'R2' } })} />);
      await waitFor(() => expect(screen.getByTestId('cf-T1').value).toBe('other'));
      expect(screen.queryByTestId('custom-fields-save')).toBeNull();
      expect(readCalls()[1][0]).toContain('/R2?attrValues=true');
    });

    it('ignores the answer of a previous record that arrives late', async () => {
      let releaseFirst;
      mockApiFetch.mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = resolve; }));
      const { rerender } = render(<CustomFieldsTab {...props()} />);
      mockApiFetch.mockResolvedValueOnce(ok(record({ id: 'R2', _attributes: { T1: { value: 'second' } } })));
      rerender(<CustomFieldsTab {...props({ recordId: 'R2', data: { id: 'R2' } })} />);
      await waitFor(() => expect(screen.getByTestId('cf-T1').value).toBe('second'));
      await act(async () => { releaseFirst(ok(record({ _attributes: { T1: { value: 'STALE' } } }))); });
      expect(screen.getByTestId('cf-T1').value).toBe('second');
    });
  });

  describe('server-decided read-only', () => {
    it('disables every input, shows the hint and offers no Save / Discard', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false })));
      render(<CustomFieldsTab {...props()} />);
      await screen.findByTestId('cf-T1');
      expect(screen.getByTestId('cf-T1').disabled).toBe(true);
      expect(screen.getByTestId('cf-N1').disabled).toBe(true);
      expect(screen.getByTestId('custom-fields-locked-hint')).toBeTruthy();
      expect(screen.queryByTestId('custom-fields-save')).toBeNull();
      expect(screen.queryByTestId('custom-fields-discard')).toBeNull();
    });

    it('drops the draft when a re-read says the record is no longer editable', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { rerender } = render(<CustomFieldsTab {...props({ isDocumentReadOnly: false })} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'typed' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false })));
      rerender(<CustomFieldsTab {...props({ isDocumentReadOnly: true })} />);
      await waitFor(() => expect(screen.getByTestId('cf-T1').disabled).toBe(true));
      expect(screen.getByTestId('cf-T1').value).toBe('abc');
      expect(screen.queryByTestId('custom-fields-save')).toBeNull();
    });

    it('trusts the server over the document status: isDocumentReadOnly alone does not lock', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: true })));
      render(<CustomFieldsTab {...props({ isDocumentReadOnly: true })} />);
      expect((await screen.findByTestId('cf-T1')).disabled).toBe(false);
      expect(screen.queryByTestId('custom-fields-locked-hint')).toBeNull();
    });

    it('accessReadOnly locks the inputs without the locked hint', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: true })));
      render(<CustomFieldsTab {...props({ accessReadOnly: true })} />);
      expect((await screen.findByTestId('cf-T1')).disabled).toBe(true);
      expect(screen.queryByTestId('custom-fields-locked-hint')).toBeNull();
      expect(screen.queryByTestId('custom-fields-save')).toBeNull();
    });
  });

  describe('write payload', () => {
    it('clearing a mandatory field is sent as null (no client-side mandatory rule)', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({
        definitions: [{ id: 'T1', name: 'Ref', dataType: 'T', mandatory: true }],
      })));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: '' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: {} })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(writeBody()._customFields).toEqual({ T1: null });
    });

    it('whitespace-only text is sent as null', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: '   ' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: {} })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(writeBody()._customFields).toEqual({ T1: null });
    });

    it('does not offer Save when the edit equals the stored value, and Discard restores it', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      const input = await screen.findByTestId('cf-T1');
      fireEvent.change(input, { target: { value: 'abc' } });
      expect(screen.queryByTestId('custom-fields-save')).toBeNull();
      fireEvent.change(input, { target: { value: 'zzz' } });
      fireEvent.click(screen.getByTestId('custom-fields-discard'));
      expect(screen.getByTestId('cf-T1').value).toBe('abc');
      expect(screen.queryByTestId('custom-fields-actions')).toBeNull();
    });

    it('confirms a successful save with a translated toast', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'new' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'new' } } })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('customFieldsTabSaved'));
    });

    // ETP-6592 (KR3.2 usage): one event per successful save, window and field count only.
    it('tracks custom_field_values_saved with the spec and the number of fields saved, no values', async () => {
      mockTrack.mockClear();
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'new' } });
      fireEvent.change(screen.getByTestId('cf-N1'), { target: { value: '4' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'new' }, N1: { value: 4 } } })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(mockTrack).toHaveBeenCalledTimes(1));
      expect(mockTrack).toHaveBeenCalledWith('custom_field_values_saved', { specName: 'sales-order', count: 2 });
    });

    it('a tracker that throws does not turn a successful save into an error', async () => {
      mockTrack.mockReset();
      mockTrack.mockImplementation(() => { throw new Error('tracker down'); });
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'new' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'new' } } })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('customFieldsTabSaved'));
      await waitFor(() => expect(screen.queryByTestId('custom-fields-save')).toBeNull());
      expect(toast.error).not.toHaveBeenCalled();
      expect(mockTrack).toHaveBeenCalled();
      mockTrack.mockReset();
    });

    it('does not track a refused save', async () => {
      mockTrack.mockClear();
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-N1'), { target: { value: '7' } });
      mockApiFetch.mockResolvedValueOnce(refusal(422, { error: { message: 'Bad number', field: 'N1' } }));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await screen.findByTestId('cf-err-N1');
      expect(mockTrack).not.toHaveBeenCalled();
    });
  });

  describe('errors', () => {
    it('keeps the draft and the other fields when a refusal names a field, and clears it on edit', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-N1'), { target: { value: '7' } });
      mockApiFetch.mockResolvedValueOnce(refusal(422, { error: { message: 'Bad number', field: 'N1' } }));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      expect((await screen.findByTestId('cf-err-N1')).textContent).toBe('Bad number');
      expect(toast.error).not.toHaveBeenCalled();
      expect(screen.getByTestId('cf-N1').value).toBe('7');
      fireEvent.change(screen.getByTestId('cf-N1'), { target: { value: '8' } });
      expect(screen.queryByTestId('cf-err-N1')).toBeNull();
    });

    for (const [label, status, body] of [
      ['unknown field', 422, { error: { message: 'Gone', field: 'NOT_A_DEFINITION' } }],
      ['403', 403, { error: { message: 'Forbidden' } }],
      ['404', 404, { error: { message: 'Not found' } }],
      ['422 without field', 422, { error: { message: 'Rejected' } }],
    ]) {
      it(`${label}: toasts the message and re-reads the record`, async () => {
        mockApiFetch.mockResolvedValueOnce(ok(record()));
        render(<CustomFieldsTab {...props()} />);
        fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'x' } });
        mockApiFetch.mockResolvedValueOnce(refusal(status, body));
        mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false })));
        fireEvent.click(screen.getByTestId('custom-fields-save'));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(body.error.message));
        await waitFor(() => expect(readCalls()).toHaveLength(2));
        await waitFor(() => expect(screen.getByTestId('cf-T1').disabled).toBe(true));
        expect(screen.queryByTestId('cf-err-NOT_A_DEFINITION')).toBeNull();
      });
    }

    // ETP-6747 S1: the window's PATCH refuses a save over a newer version with 409 stale_record.
    it('409 stale_record: toasts the stale message and re-reads the record through its window', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'mine' } });
      mockApiFetch.mockResolvedValueOnce(refusal(409, {
        status: 409, error: 'stale_record',
        message: 'This record was modified by someone else after you read it. Your changes were not saved.',
      }));
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'theirs' }, N1: { value: 9 } } })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('[backendError.staleRecord]'));
      await waitFor(() => expect(readCalls()).toHaveLength(2));
      expect(readCalls()[1][0]).toBe('/sales-order/header/R1?attrValues=true');
      // The edited field changed on the server too: it shows their value, never the draft (no silent overwrite).
      await waitFor(() => expect(screen.getByTestId('cf-T1').value).toBe('theirs'));
      expect(screen.getByTestId('cf-N1').value).toBe('9');
      expect(screen.queryByTestId('custom-fields-save')).toBeNull();
      expect(toast.success).not.toHaveBeenCalled();
      expect(mockApiFetch.mock.calls.some(([url]) => url.includes('/attribute-definition/'))).toBe(false);
    });

    it('409 stale_record: a drafted field the server did not change keeps the draft', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-T1'), { target: { value: 'mine' } });
      mockApiFetch.mockResolvedValueOnce(refusal(409, { status: 409, error: 'stale_record', message: 'stale' }));
      // Only the header (or another field) changed: T1 is still the value read before.
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 9 } } })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(readCalls()).toHaveLength(2));
      await waitFor(() => expect(screen.getByTestId('cf-N1').value).toBe('9'));
      expect(screen.getByTestId('cf-T1').value).toBe('mine');
      expect(screen.getByTestId('custom-fields-save')).toBeTruthy();
    });

    it('a load error shows the message with Retry, and Retry reads again', async () => {
      mockApiFetch.mockResolvedValueOnce(refusal(500, { error: { message: 'Boom' } }));
      render(<CustomFieldsTab {...props()} />);
      expect((await screen.findByTestId('custom-fields-load-error')).textContent).toContain('Boom');
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      fireEvent.click(screen.getByTestId('custom-fields-retry'));
      expect(await screen.findByTestId('cf-T1')).toBeTruthy();
      expect(screen.queryByTestId('custom-fields-load-error')).toBeNull();
    });
  });

  // ETP-6747: DetailView mounts every tab-placement component on record open, opened or not, and remounts it on a
  // reopen. Reading through the record's window, each mount was one more record GET (Contacts cache spec: the reopen
  // re-read the record). The read goes through the app's shared data cache, like the record itself.
  describe('shared data cache (ETP-6747)', () => {
    const scope = { auth: 'tok', client: 'C', role: 'R', org: 'O', authRevision: 1 };
    beforeEach(() => { mockDataCache.value = { cache: createQueryCache(), scope, recordStaleTime: 30_000 }; });
    afterEach(() => { mockDataCache.value = null; });
    const props = (extra = {}) => ({ recordId: 'R1', data: { id: 'R1', updated: 'u1' }, spec: 'sales-order', entity: 'header', ...extra });

    it('a remount of the same record reuses the cached read', async () => {
      mockApiFetch.mockResolvedValue(ok(record()));
      const first = render(<CustomFieldsTab {...props()} />);
      await screen.findByTestId('cf-T1');
      first.unmount();
      render(<CustomFieldsTab {...props()} />);
      await screen.findByTestId('cf-T1');
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    });

    it('two mounts at once share one request', async () => {
      mockApiFetch.mockResolvedValue(ok(record()));
      render(<><CustomFieldsTab {...props()} /><CustomFieldsTab {...props()} /></>);
      await waitFor(() => expect(screen.getAllByTestId('cf-T1')).toHaveLength(2));
      expect(mockApiFetch).toHaveBeenCalledTimes(1);
    });

    it('a record that changed on the server is read again, past the cache', async () => {
      mockApiFetch.mockResolvedValue(ok(record()));
      const view = render(<CustomFieldsTab {...props()} />);
      await screen.findByTestId('cf-T1');
      view.rerender(<CustomFieldsTab {...props({ data: { id: 'R1', updated: 'u2' } })} />);
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    });

    it('after a save the next mount reads the record again', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const view = render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('cf-N1'), { target: { value: '5' } });
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(screen.queryByTestId('custom-fields-save')).toBeNull());
      view.unmount();
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
      render(<CustomFieldsTab {...props()} />);
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(3));
      expect(mockApiFetch.mock.calls[2][1]?.method ?? 'GET').toBe('GET');
    });

    it('another record is its own cache entry', async () => {
      mockApiFetch.mockResolvedValue(ok(record()));
      const view = render(<CustomFieldsTab {...props()} />);
      await screen.findByTestId('cf-T1');
      view.unmount();
      mockApiFetch.mockResolvedValue(ok(record({ id: 'R2' })));
      render(<CustomFieldsTab {...props({ recordId: 'R2', data: { id: 'R2' } })} />);
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(mockApiFetch.mock.calls[1][0]).toBe('/sales-order/header/R2?attrValues=true');
    });
  });
});
