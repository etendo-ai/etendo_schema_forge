// @covers tools/app-shell/src/windows/custom/contacts/BillingPreferencesForm.jsx
// @covers tools/app-shell/src/hooks/useEntity.js
/**
 * Changing a payment method in "Preferencias de facturación" clears the financial account
 * (`BillingPreferencesForm` resets it, because the account list is filtered by the method).
 * Rendered here with the REAL chain the contacts window uses — `useEntity` state, the real
 * `EntityForm` and `CreatableSearchSelect` — and a save answered the way core answers it: an FK
 * set to null comes back with NO `<fk>$_identifier` key at all.
 *
 * The header must be clean after that save. It used to stay dirty on exactly
 * `account$_identifier` / `pOFinancialAccount$_identifier` (ETP-5673): Save stayed enabled and a
 * second save PATCHed only `updated`. The existing BillingPreferencesForm tests mock EntityForm,
 * which is why this lives in its own file.
 */
import React, { useImperativeHandle, forwardRef } from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

vi.mock('@/i18n', async (importOriginal) => ({ ...(await importOriginal()), useUI: () => (k) => k }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/auth/AuthContext.jsx', () => ({ useAuth: () => ({ logout: vi.fn() }) }));

import { useEntity } from '@/hooks/useEntity';
import BillingPreferencesForm from '../BillingPreferencesForm';
import { neoResponse, jsonResponse, resetRecordVersionsForTests } from '@/test/realApiFetch.js';

const API = 'http://localhost/sws/neo/contacts';
const RECORD = {
  id: 'bp-1',
  name: 'Tercero España',
  customer: true,
  vendor: true,
  paymentMethod: 'PM-CASH',
  'paymentMethod$_identifier': 'Efectivo',
  account: 'ACC-CAJA',
  'account$_identifier': 'Caja',
  pOPaymentMethod: 'PM-CASH',
  'pOPaymentMethod$_identifier': 'Efectivo',
  pOFinancialAccount: 'ACC-CAJA',
  'pOFinancialAccount$_identifier': 'Caja',
  updated: '2026-10-16T17:06:35-03:00',
};
const PAYMENT_METHODS = [
  { id: 'PM-CASH', label: 'Efectivo' },
  { id: 'PM-WIRE', label: 'Transferencia bancaria' },
];

let patches;
/** The row as the backend holds it, i.e. what the test loaded into the form. */
let stored;

/**
 * Core's echo: the whole stored row with the written fields applied, and `$_identifier` only for
 * an FK that has a value.
 */
function coreEcho(body) {
  const row = { ...stored, ...body, updated: 'v2' };
  for (const [key, value] of Object.entries(body)) {
    if (value == null) delete row[`${key}$_identifier`];
    const pm = PAYMENT_METHODS.find(p => p.id === value);
    if (pm) row[`${key}$_identifier`] = pm.label;
  }
  return row;
}

function installFetch() {
  globalThis.fetch = vi.fn(async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    const method = String(init.method || 'GET').toUpperCase();
    if (method === 'PATCH') {
      const body = JSON.parse(init.body);
      patches.push(body);
      return neoResponse([coreEcho(body)]);
    }
    if (/\/selectors\/(FIN|PO)_Paymentmethod_ID/.test(url)) {
      return jsonResponse({ items: PAYMENT_METHODS });
    }
    if (url.includes('/selectors/')) return jsonResponse({ items: [] });
    return neoResponse([]);
  });
}

const Harness = forwardRef(function Harness(_props, ref) {
  const hook = useEntity('businessPartner', null, { apiBaseUrl: API, token: 't', skipListFetch: true });
  useImperativeHandle(ref, () => hook);
  if (!hook.editing) return null;
  return (
    <BillingPreferencesForm
      data={hook.editing}
      entity="businessPartner"
      onChange={hook.handleChange}
      api={{}}
      token="t"
      apiBaseUrl={API}
      editing={hook.editing}
    />
  );
});

async function pickPaymentMethod(fieldKey, optionId) {
  const chip = await screen.findByTestId(`field-${fieldKey}-chip`);
  fireEvent.click(chip);
  const input = await screen.findByTestId(`field-${fieldKey}`);
  fireEvent.focus(input);
  const option = await screen.findByTestId(`option-${fieldKey}-${optionId}`);
  fireEvent.mouseDown(option);
  fireEvent.click(option);
}

beforeEach(() => {
  patches = [];
  stored = RECORD;
  resetRecordVersionsForTests();
  installFetch();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BillingPreferencesForm — payment method change clears the account (ETP-5673)', () => {
  it('clears the account and its label in the form when the payment method changes', async () => {
    const ref = React.createRef();
    render(<Harness ref={ref} />);
    act(() => { ref.current.handleSelect(RECORD); });

    await pickPaymentMethod('paymentMethod', 'PM-WIRE');

    await waitFor(() => expect(ref.current.editing.paymentMethod).toBe('PM-WIRE'));
    expect(ref.current.editing.account).toBeNull();
    expect(ref.current.editing['account$_identifier']).toBeNull();
  });

  it('leaves the header clean after saving both payment method changes', async () => {
    const ref = React.createRef();
    render(<Harness ref={ref} />);
    act(() => { ref.current.handleSelect(RECORD); });

    await pickPaymentMethod('paymentMethod', 'PM-WIRE');
    await waitFor(() => expect(ref.current.editing.paymentMethod).toBe('PM-WIRE'));
    await pickPaymentMethod('pOPaymentMethod', 'PM-WIRE');
    await waitFor(() => expect(ref.current.editing.pOPaymentMethod).toBe('PM-WIRE'));

    await act(async () => { await ref.current.handleSave({ silent: true }); });

    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ account: null, pOFinancialAccount: null });
    expect(ref.current.dirtyHeaderFieldKeys).toEqual([]);
    expect(ref.current.isDirtyHeader).toBe(false);
    expect(ref.current.selected['account$_identifier']).toBeNull();
    expect(ref.current.selected['pOFinancialAccount$_identifier']).toBeNull();
  });

  // Third cause: the account was ALREADY empty when the record loaded (the common "Efectivo"
  // contact with no Cuenta). Core serialises no `$_identifier` for a null FK, so the loaded record
  // has `account: null` and NO `account$_identifier` key, while the form's clear writes the label
  // as `null`. The save response omits the label again, so `null` vs a missing key stayed apart.
  it('leaves the header clean after saving when the account was already empty', async () => {
    const ref = React.createRef();
    render(<Harness ref={ref} />);
    stored = { ...RECORD, account: null, pOFinancialAccount: null };
    delete stored['account$_identifier'];
    delete stored['pOFinancialAccount$_identifier'];
    act(() => { ref.current.handleSelect(stored); });

    await pickPaymentMethod('paymentMethod', 'PM-WIRE');
    await waitFor(() => expect(ref.current.editing.paymentMethod).toBe('PM-WIRE'));
    await pickPaymentMethod('pOPaymentMethod', 'PM-WIRE');
    await waitFor(() => expect(ref.current.editing.pOPaymentMethod).toBe('PM-WIRE'));

    await act(async () => { await ref.current.handleSave({ silent: true }); });

    expect(patches).toHaveLength(1);
    expect(ref.current.dirtyHeaderFieldKeys).toEqual([]);
    expect(ref.current.isDirtyHeader).toBe(false);
  });
});
