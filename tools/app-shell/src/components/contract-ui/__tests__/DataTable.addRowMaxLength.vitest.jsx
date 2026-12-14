// @covers tools/app-shell/src/components/contract-ui/DataTable.jsx
/**
 * ETP-5323 — DataTable's add-row `renderInputCell` text `<input>` must apply the
 * field's `maxLength` (mirrors InlineLinesPanel.maxLength.vitest.jsx's edit-mode
 * coverage for the SAME regression: a brand-new line's Description must not be
 * typeable past its AD column length either, e.g. C_OrderLine/C_InvoiceLine's
 * 2000-char limit).
 *
 * Mirrors the DataTable.inlineAdd.vitest.jsx mock setup.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/i18n', () => ({
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useUI: () => (key) => key,
  useLocale: () => ({}),
  useLocaleSwitch: () => ({ locale: 'en_US', setLocale: vi.fn() }),
}));

vi.mock('@/lib/buildUrlWithParams.js', () => ({ buildUrlWithParams: (url) => url }));
vi.mock('@/lib/selectorCatalog.js', () => ({ getCatalogOptions: () => [] }));
vi.mock('@/lib/statusBadge.js', () => ({
  getStatusDotColor: () => 'bg-gray-400',
  getStatusGridPillClass: () => '',
  getStatusPillClass: () => '',
  getStatusTone: () => 'neutral',
  statusLabel: (raw) => raw,
}));
vi.mock('@/components/ui/status-tag', () => ({
  StatusTag: ({ status, label }) => <span data-testid="status-tag">{label || status}</span>,
}));
vi.mock('@/components/ui/tag', () => ({ Tag: ({ label }) => <span>{label}</span> }));
vi.mock('@/lib/resolveIdentifier.js', () => ({
  resolveIdentifier: (row, key) => row?.[key + '$_identifier'] ?? row?.[key] ?? '',
}));
vi.mock('@/lib/resolveColumnLabel.js', () => ({ resolveColumnLabel: (col) => col.label ?? col.key }));
vi.mock('@/lib/formatAmount.js', () => ({ formatAmount: (val) => (val != null ? String(val) : '') }));
vi.mock('@/lib/applyCalloutUpdates.js', () => ({
  applyCalloutUpdates: (prev, updates) => ({ ...prev, ...updates }),
}));
vi.mock('../ProductSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('../ProductStockSearchDrawer.jsx', () => ({ default: () => null }));
vi.mock('../SelectorInput.jsx', () => ({ SelectorInput: () => <div data-testid="selector-input" /> }));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { DataTable } from '../DataTable.jsx';

function renderAddRow(fields, onAdd = vi.fn()) {
  const columns = fields.map((f) => ({ key: f.key, label: f.label ?? f.key, type: f.type }));
  return render(
    <DataTable
      columns={columns}
      data={[]}
      addRow={{ active: true, fields, onAdd, onCancel: vi.fn(), catalogs: {} }}
      selectable={false}
    />,
  );
}

describe('DataTable inline add-row — text maxLength (ETP-5323)', () => {
  it('applies the field maxLength as the HTML attribute on the add-row text input', () => {
    renderAddRow([
      { key: 'description', label: 'Description', type: 'string', maxLength: 2000 },
    ]);
    const input = screen.getByTestId('inline-add-field-description');
    expect(input).toHaveAttribute('maxlength', '2000');
  });

  it('does not add a maxlength attribute when the field declares none (regression guard)', () => {
    renderAddRow([
      { key: 'description', label: 'Description', type: 'string' },
    ]);
    const input = screen.getByTestId('inline-add-field-description');
    expect(input).not.toHaveAttribute('maxlength');
  });

  it('prevents typing past the configured maxLength on the add-row input', async () => {
    renderAddRow([
      { key: 'description', label: 'Description', type: 'string', maxLength: 10 },
    ]);
    const input = screen.getByTestId('inline-add-field-description');
    await userEvent.type(input, 'This description is way longer than ten characters');

    expect(input.value.length).toBeLessThanOrEqual(10);
    expect(input.value).toBe('This descr');
  });
});

describe('DataTable inline add-row — shared core validator (ETP-4557)', () => {
  it('applies a declared validation.maxLength and the inferred inputMode', () => {
    renderAddRow([
      { key: 'etgoEmail', column: 'EM_Etgo_Email', label: 'Email', type: 'string', validation: { maxLength: 40 } },
    ]);
    const input = screen.getByTestId('inline-add-field-etgoEmail');
    expect(input).toHaveAttribute('maxlength', '40');
    expect(input).toHaveAttribute('inputmode', 'email');
  });

  it('blocks the add request for an invalid value, flags the input, and saves after a correction', async () => {
    const onAdd = vi.fn(() => Promise.resolve(true));
    renderAddRow([
      { key: 'etgoEmail', column: 'EM_Etgo_Email', label: 'Email', type: 'string' },
    ], onAdd);
    const input = screen.getByTestId('inline-add-field-etgoEmail');
    fireEvent.change(input, { target: { value: 'not-an-email' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('inline-add-field-etgoEmail')).toHaveAttribute('aria-invalid', 'true'));
    expect(onAdd).not.toHaveBeenCalled();

    const fresh = screen.getByTestId('inline-add-field-etgoEmail');
    fireEvent.change(fresh, { target: { value: 'ok@acme.com' } });
    fireEvent.keyDown(fresh, { key: 'Enter' });
    await waitFor(() => expect(onAdd).toHaveBeenCalled());
  });

  it('sends a changed phone normalised: "+34 910 56 54 00" reaches onAdd as "+34910565400"', async () => {
    const onAdd = vi.fn(() => Promise.resolve(true));
    renderAddRow([
      { key: 'etgoPhone', column: 'EM_Etgo_Phone', label: 'Phone', type: 'string', maxLength: 15, validation: { maxLength: 15 } },
    ], onAdd);
    const input = screen.getByTestId('inline-add-field-etgoPhone');
    fireEvent.change(input, { target: { value: '+34 910 56 54 00' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    expect(onAdd.mock.calls[0][0].etgoPhone).toBe('+34910565400');
  });
});

describe('DataTable inline add-row — error association (ETP-4557)', () => {
  it('describes the invalid input with its message and drops it once corrected', async () => {
    renderAddRow([{ key: 'etgoEmail', column: 'EM_Etgo_Email', label: 'Email', type: 'string' }]);
    const input = screen.getByTestId('inline-add-field-etgoEmail');
    expect(input).not.toHaveAttribute('aria-describedby');
    fireEvent.change(input, { target: { value: 'not-an-email' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('inline-add-field-etgoEmail'))
      .toHaveAccessibleDescription('sendModalInvalidEmail'));

    fireEvent.change(screen.getByTestId('inline-add-field-etgoEmail'), { target: { value: 'ok@acme.com' } });
    expect(screen.getByTestId('inline-add-field-etgoEmail')).not.toHaveAttribute('aria-describedby');
  });

  it('describes an invalid numeric input too', async () => {
    renderAddRow([{ key: 'quantity', label: 'Quantity', type: 'number', min: 5 }]);
    const input = screen.getByTestId('inline-add-field-quantity');
    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('inline-add-field-quantity'))
      .toHaveAccessibleDescription('fieldMinValueError'));
    expect(screen.getByTestId('inline-add-field-quantity')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('DataTable inline add-row — error association on non-text controls (ETP-4557)', () => {
  const required = (key, extra) => ({ key, label: key, required: true, ...extra });

  it.each([
    ['static select', required('kind', { type: 'select', options: [{ value: 'a', label: 'A' }] })],
    ['search combo', required('partner', { type: 'search' })],
    ['selector combo', required('tax', { type: 'selector', column: 'C_Tax_ID' })],
    ['date picker', required('dueDate', { type: 'date' })],
    ['lookup button', required('product', { type: 'search', lookup: true, column: 'M_Product_ID' })],
  ])('describes a missing required %s', async (_label, field) => {
    const fields = [{ key: 'description', label: 'Description', type: 'string' }, field];
    render(
      <DataTable
        columns={fields.map((f) => ({ key: f.key, label: f.label, type: f.type }))}
        data={[]}
        addRow={{ active: true, fields, onAdd: vi.fn(), onCancel: vi.fn(), catalogs: {}, apiBaseUrl: '/api', entity: 'lines' }}
        apiBaseUrl="/api"
        entity="lines"
        selectable={false}
      />,
    );
    const control = () => screen.getByTestId(`inline-add-field-${field.key}`);
    expect(control()).not.toHaveAttribute('aria-describedby');

    fireEvent.keyDown(screen.getByTestId('inline-add-field-description'), { key: 'Enter' });

    await waitFor(() => expect(control()).toHaveAccessibleDescription('requiredFieldsMissing'));
    expect(control()).toHaveAttribute('aria-invalid', 'true');
  });
});
