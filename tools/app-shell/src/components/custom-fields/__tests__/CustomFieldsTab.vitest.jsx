// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/i18n', () => {
  const ui = (k) => k;
  return { useUI: () => ui, useLocaleSwitch: () => ({ locale: 'es_ES' }) };
});
vi.mock('@/hooks/useUnsavedChangesGuard.js', () => ({ useUnsavedChangesGuard: () => {} }));
vi.mock('@/lib/backendErrors.js', () => ({
  extractBackendErrorCode: () => null, extractBackendMessageKeys: () => undefined, hasMappedMessageKey: () => false,
  isDuplicateConflict: () => false, translateBackendErrorBody: (body, ui, fallback) => body?.error?.message ?? fallback,
}));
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

import CustomFieldsTab from '../CustomFieldsTab.jsx';

const ok = (record) => ({ ok: true, status: 200, json: async () => ({ response: { status: 0, data: [record] } }) });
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
  beforeEach(() => mockApiFetch.mockReset());

  it('reads the record fields and posts only the changed keys', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record()));
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" />);
    expect(mockApiFetch.mock.calls[0][0]).toBe('/attribute-definition/attributeDefinition?attrSpec=sales-order&attrRecord=R1');
    const qty = await screen.findByTestId('cf-N1');
    expect(screen.getByTestId('cf-T1').value).toBe('abc');
    fireEvent.change(qty, { target: { value: '5' } });
    mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
    fireEvent.click(screen.getByTestId('custom-fields-save'));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
    const [path, options] = mockApiFetch.mock.calls[1];
    expect(path).toBe('/attribute-definition/attributeValue');
    expect(JSON.parse(options.body)).toEqual({ attrSpec: 'sales-order', recordId: 'R1', values: { N1: 5 } });
    await waitFor(() => expect(screen.queryByTestId('custom-fields-save')).toBeNull());
  });

  it('a save that finishes after switching record does not show the old record', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record()));
    const { rerender } = render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" />);
    fireEvent.change(await screen.findByTestId('cf-N1'), { target: { value: '5' } });
    let finishSave;
    mockApiFetch.mockReturnValueOnce(new Promise((resolve) => { finishSave = resolve; }));
    fireEvent.click(screen.getByTestId('custom-fields-save'));
    mockApiFetch.mockResolvedValueOnce(ok(record({ id: 'R2', _attributes: { T1: { value: 'second' } } })));
    rerender(<CustomFieldsTab recordId="R2" data={{ id: 'R2' }} spec="sales-order" />);
    await waitFor(() => expect(screen.getByTestId('cf-T1').value).toBe('second'));
    finishSave(ok(record({ _attributes: { T1: { value: 'abc' }, N1: { value: 5 } } })));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId('cf-T1').value).toBe('second');
    expect(screen.getByTestId('cf-N1').value).toBe('');
  });

  it('hides itself when the window has no custom fields', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record({ definitions: [], _attributes: {} })));
    const onVisibilityChange = vi.fn();
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" onVisibilityChange={onVisibilityChange} />);
    await waitFor(() => expect(onVisibilityChange).toHaveBeenCalledWith(false));
  });

  it('renders read-only when the server answers editable: false', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false })));
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" />);
    expect((await screen.findByTestId('cf-T1')).disabled).toBe(true);
    expect(screen.getByTestId('custom-fields-locked-hint')).toBeTruthy();
  });

  it('shows a refusal naming one field under that field', async () => {
    mockApiFetch.mockResolvedValueOnce(ok(record()));
    render(<CustomFieldsTab recordId="R1" data={{ id: 'R1' }} spec="sales-order" />);
    fireEvent.change(await screen.findByTestId('cf-N1'), { target: { value: '7' } });
    mockApiFetch.mockResolvedValueOnce({
      ok: false, status: 422, json: async () => ({ error: { message: 'Bad number', field: 'N1' } }),
    });
    fireEvent.click(screen.getByTestId('custom-fields-save'));
    expect((await screen.findByTestId('cf-err-N1')).textContent).toBe('Bad number');
  });

  it('renders nothing and reads nothing on a new record, and declares itself hidden while new', () => {
    const { container } = render(<CustomFieldsTab recordId="new" isNew data={{}} spec="sales-order" />);
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
    expect(CustomFieldsTab.hiddenWhileNew).toBe(true);
    expect(CustomFieldsTab.requiresSavedRecord).toBeUndefined();
  });
});
