// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendorAddress.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxReviewModel.js
// New file justification: the address form of a vendor that EXISTS in Etendo without any address (ETP-6843, CP-01) is new UI.
// It reuses the new-vendor address block, whose suite (InvoiceInboxReviewVendorAddress.vitest.jsx) always mounts a NEW vendor.
import { useMemo, useState } from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const labels = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', 'es_ES.json'), 'utf8')).genericLabels;
const L = (key, params = {}) => String(labels[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, k) => params[k] ?? '');

vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useUI: () => (key, params) => globalThis.__L(key, params),
  useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));
globalThis.__L = L;
const mockFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockFetch }));
let mockCapabilities = {};
vi.mock('@/hooks/useCapabilitiesSafe.js', async () => ({
  ...(await vi.importActual('@/hooks/useCapabilitiesSafe.js')),
  useCapabilitiesSafe: () => mockCapabilities,
}));

import InvoiceInboxReviewVendor from '../InvoiceInboxReviewVendor.jsx';
import { clearCountryListCache } from '../useCountryIdByName.js';
import { ReviewEditorContext } from '../useInvoiceInboxReviewEditor.js';
import { applyOperationLocally, missingSet } from '../invoiceInboxReviewModel.js';

const API = '/sws/neo/invoice-inbox';
const tid = (id) => screen.getByTestId(id);
const maybe = (id) => screen.queryByTestId(id);
const jsonRes = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

const COUNTRIES = [{ id: 'ES', label: 'España' }, { id: 'FR', label: 'Francia' }];
const REGIONS = { ES: [{ id: 'R-MAD', label: 'Madrid' }], FR: [{ id: 'R-IDF', label: 'Île-de-France' }] };

let commits;
function installSelectors() {
  mockFetch.mockImplementation(async (url) => {
    const parsed = new URL(url, 'http://x');
    if (parsed.pathname.endsWith('/C_Country_ID')) return jsonRes({ items: COUNTRIES, hasMore: false });
    if (parsed.pathname.endsWith('/C_Region_ID')) {
      return jsonRes({ items: REGIONS[parsed.searchParams.get('C_Country_ID') ?? parsed.searchParams.get('country')] ?? [], hasMore: false });
    }
    return jsonRes({ items: [], hasMore: false });
  });
}

function Harness({ initial, readOnly = false }) {
  const [doc, setDoc] = useState(initial);
  const editor = useMemo(() => ({
    apiBaseUrl: API,
    commit: (key, op, hint) => {
      commits.push({ key, op });
      setDoc((current) => applyOperationLocally(current, op, hint));
    },
  }), []);
  return (
    <ReviewEditorContext.Provider value={editor}>
      <InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly={readOnly} apiBaseUrl={API} />
    </ReviewEditorContext.Provider>
  );
}

const DRAFT = { address: 'Calle Mayor 1', postalCode: '50004', city: 'Zaragoza' };
const linkedDoc = (vendorExtra = {}, missing = []) => ({
  header: {
    vendor: {
      state: 'linked', id: 'V1', matchedBy: 'taxId', details: { name: 'ACME SL', taxId: 'B1234', city: '' }, candidates: [], extracted: { name: 'ACME SL' },
      ...vendorExtra,
    },
  },
  validation: { missing },
});
const creatableDoc = (draft = DRAFT, extra = {}, missing = []) => linkedDoc({ addressMissingKind: 'noLocation', addressCreatable: true, addressDraft: draft, ...extra }, missing);

const saved = () => commits.map(({ key, op }) => ({ key, op }));
function typeAndBlur(testId, text) {
  const input = tid(testId);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

beforeEach(() => {
  clearCountryListCache();
  commits = [];
  mockCapabilities = {};
  mockFetch.mockReset();
  installSelectors();
});

describe('the address form of a linked vendor that has none (ETP-6843)', () => {
  it('shows only when the vendor is linked AND its address is creatable', async () => {
    const { unmount } = render(<Harness initial={creatableDoc()} />);
    expect(tid('invoice-inbox-review-vendor-address')).toBeInTheDocument();
    expect(tid('invoice-inbox-review-vendor-address-note')).toHaveTextContent(L('invoiceInboxReviewVendorAddressCreateNote'));
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    unmount();
    // linked, but not creatable (it has addresses, or nothing printed): no form
    render(<Harness initial={linkedDoc({ addressMissingKind: 'notBillTo', addressCreatable: false })} />);
    expect(maybe('invoice-inbox-review-vendor-address')).toBeNull();
  });

  it('is not shown for a vendor that is still to be created, nor for a linked one with an older answer (no verdict)', () => {
    const { unmount } = render(<Harness initial={{ header: { vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo' } } }, validation: { missing: [] } }} />);
    expect(maybe('invoice-inbox-review-vendor-address')).toBeNull();
    unmount();
    render(<Harness initial={linkedDoc()} />);
    expect(maybe('invoice-inbox-review-vendor-address')).toBeNull();
  });

  it('is prefilled from the draft of the document, flat layout (flag off): first line, postal code, city, no building fields', async () => {
    render(<Harness initial={creatableDoc({ ...DRAFT, address2: 'Planta 2' })} />);
    expect(tid('invoice-inbox-review-vendor-address-address')).toHaveValue('Calle Mayor 1');
    expect(tid('invoice-inbox-review-vendor-address-address2')).toHaveValue('Planta 2');
    expect(tid('invoice-inbox-review-vendor-address-postalcode')).toHaveValue('50004');
    expect(tid('invoice-inbox-review-vendor-address-city')).toHaveValue('Zaragoza');
    expect(maybe('invoice-inbox-review-vendor-address-buildingnumber')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-address-buildingname')).toBeNull();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
  });

  it('with the structured flag on it adds the number and building name, prefilled', async () => {
    mockCapabilities = { structuredAddressForSepa: true };
    render(<Harness initial={creatableDoc({ ...DRAFT, address: 'Calle Mayor', buildingNumber: '45', buildingName: 'Torre' })} />);
    expect(tid('invoice-inbox-review-vendor-address-address')).toHaveValue('Calle Mayor');
    expect(tid('invoice-inbox-review-vendor-address-buildingnumber')).toHaveValue('45');
    expect(tid('invoice-inbox-review-vendor-address-buildingname')).toHaveValue('Torre');
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
  });

  it.each([['flag on', { structuredAddressForSepa: true }], ['flag off', {}]])('%s: shows the vendor\'s own tax id (not the document\'s), read-only, and never edits it', async (_name, capabilities) => {
    mockCapabilities = capabilities;
    render(<Harness initial={creatableDoc({ ...DRAFT, taxId: 'DOC-TAX' })} />);
    const taxId = tid('invoice-inbox-review-vendor-address-taxid');
    expect(taxId).toHaveValue('B1234');
    expect(taxId).toHaveAttribute('readonly');
    fireEvent.change(taxId, { target: { value: 'Z9' } });
    fireEvent.blur(taxId);
    await act(async () => { await Promise.resolve(); });
    expect(commits).toHaveLength(0);
  });

  it('editing a field sends ONE linkedVendorAddress op with that field, under its own key (never a newVendor op)', async () => {
    render(<Harness initial={creatableDoc()} />);
    typeAndBlur('invoice-inbox-review-vendor-address-city', 'Huesca');
    typeAndBlur('invoice-inbox-review-vendor-address-address', 'Calle Larga 5');
    await waitFor(() => expect(commits).toHaveLength(2));
    expect(saved()).toEqual([
      { key: 'vendor:address:field:city', op: { op: 'linkedVendorAddress', fields: { city: 'Huesca' } } },
      { key: 'vendor:address:field:address', op: { op: 'linkedVendorAddress', fields: { address: 'Calle Larga 5' } } },
    ]);
    expect(commits.every(({ op }) => op.op !== 'newVendor')).toBe(true);
    expect(tid('invoice-inbox-review-vendor-address-city')).toHaveValue('Huesca');
  });

  it('the vendor stays linked after an edit: its card and the form are still there', async () => {
    render(<Harness initial={creatableDoc()} />);
    typeAndBlur('invoice-inbox-review-vendor-address-city', 'Huesca');
    await waitFor(() => expect(commits).toHaveLength(1));
    expect(tid('invoice-inbox-review-vendor-address')).toBeInTheDocument();
    expect(screen.getByText('ACME SL')).toBeInTheDocument();
  });

  it('with the flag on, the number and building name go as their own linkedVendorAddress keys', async () => {
    mockCapabilities = { structuredAddressForSepa: true };
    render(<Harness initial={creatableDoc({ address: 'Calle Mayor', city: 'Zaragoza', postalCode: '50004' })} />);
    typeAndBlur('invoice-inbox-review-vendor-address-buildingnumber', '12');
    typeAndBlur('invoice-inbox-review-vendor-address-buildingname', 'Torre Norte');
    await waitFor(() => expect(commits).toHaveLength(2));
    expect(saved().map(({ key }) => key)).toEqual(['vendor:address:field:buildingNumber', 'vendor:address:field:buildingName']);
    expect(commits[0].op.fields).toEqual({ buildingNumber: '12' });
  });

  it('changing the country saves country and region in ONE patch under ONE key, clearing a stale region', async () => {
    render(<Harness initial={creatableDoc({ ...DRAFT, countryName: 'ES', region: 'R-MAD', regionName: 'Madrid' })} />);
    await within(tid('invoice-inbox-review-vendor-new-region-field-field')).findByTestId('inline-add-field-inbox-vendor-region-chip');
    fireEvent.click(within(tid('invoice-inbox-review-vendor-new-country-field')).getByTestId('inline-add-field-inbox-vendor-country-chip'));
    const box = await screen.findByTestId('inline-add-field-inbox-vendor-country');
    fireEvent.focus(box);
    fireEvent.click(box);
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-country-FR'));
    await waitFor(() => expect(saved()).toEqual([
      { key: 'vendor:address:location', op: { op: 'linkedVendorAddress', fields: { countryName: 'FR', region: '' } } },
    ]));
    expect(within(tid('invoice-inbox-review-vendor-new-region-field-field')).queryByTestId('inline-add-field-inbox-vendor-region-chip')).toBeNull();
  });

  it('picking a region saves it as its own linkedVendorAddress patch under the same key', async () => {
    render(<Harness initial={creatableDoc({ ...DRAFT, countryName: 'ES' })} />);
    const box = await screen.findByTestId('inline-add-field-inbox-vendor-region');
    fireEvent.focus(box);
    fireEvent.click(box);
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-MAD'));
    await waitFor(() => expect(commits).toHaveLength(1));
    expect(commits[0].key).toBe('vendor:address:location');
    expect(commits[0].op).toEqual({ op: 'linkedVendorAddress', fields: expect.objectContaining({ region: 'R-MAD' }) });
  });

  it('without write access (read-only) the fields are read-only, there are no pickers and nothing is requested or saved', async () => {
    render(<Harness initial={creatableDoc({ ...DRAFT, countryName: 'ES', region: 'R-MAD', regionName: 'Madrid' })} readOnly />);
    for (const id of ['address', 'postalcode', 'city']) {
      expect(tid(`invoice-inbox-review-vendor-address-${id}`)).toHaveAttribute('readonly');
    }
    expect(tid('invoice-inbox-review-vendor-address-city')).toHaveValue('Zaragoza');
    expect(tid('invoice-inbox-review-vendor-new-region-field')).toHaveValue('Madrid');
    expect(maybe('inline-add-field-inbox-vendor-region')).toBeNull();
    fireEvent.change(tid('invoice-inbox-review-vendor-address-city'), { target: { value: 'X' } });
    fireEvent.blur(tid('invoice-inbox-review-vendor-address-city'));
    await act(async () => { await Promise.resolve(); });
    expect(commits).toHaveLength(0);
  });

  it('an empty draft still shows the (empty) form so the person can type the address', async () => {
    render(<Harness initial={creatableDoc({})} />);
    expect(tid('invoice-inbox-review-vendor-address-address')).toHaveValue('');
    typeAndBlur('invoice-inbox-review-vendor-address-address', 'Calle Nueva 3');
    await waitFor(() => expect(commits).toHaveLength(1));
    expect(commits[0].op).toEqual({ op: 'linkedVendorAddress', fields: { address: 'Calle Nueva 3' } });
  });

  it('flag on: a blocker that names the missing street and city paints them (the form is the one place to fix it)', async () => {
    mockCapabilities = { structuredAddressForSepa: true };
    render(<Harness initial={creatableDoc({ postalCode: '50004' }, {}, ['vendorAddress'])} />);
    await waitFor(() => expect(tid('invoice-inbox-review-vendor-address-address-field')).toBeInTheDocument());
    expect(tid('invoice-inbox-review-vendor-address-address-field').textContent).toContain('*');
  });
});

describe('the local overlay of a linkedVendorAddress edit', () => {
  it('merges the patch into the draft and keeps the vendor linked, without touching the other keys', () => {
    const doc = creatableDoc({ address: 'A', city: 'C' });
    const next = applyOperationLocally(doc, { op: 'linkedVendorAddress', fields: { city: 'D', postalCode: '1' } });
    expect(next.header.vendor.state).toBe('linked');
    expect(next.header.vendor.id).toBe('V1');
    expect(next.header.vendor.addressDraft).toEqual({ address: 'A', city: 'D', postalCode: '1' });
    expect(next.header.vendor.addressCreatable).toBe(true);
  });

  it('an op with no fields leaves the draft as it was, and an absent draft starts one', () => {
    const doc = linkedDoc({ addressCreatable: true });
    expect(applyOperationLocally(doc, { op: 'linkedVendorAddress', fields: {} }).header.vendor.addressDraft).toEqual({});
    expect(applyOperationLocally(doc, { op: 'linkedVendorAddress', fields: { address: 'X' } }).header.vendor.addressDraft).toEqual({ address: 'X' });
  });
});
