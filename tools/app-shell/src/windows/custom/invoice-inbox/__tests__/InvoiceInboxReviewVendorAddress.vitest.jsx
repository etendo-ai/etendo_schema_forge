// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendorAddress.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendor.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewPickers.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useCountryIdByName.js
// New file justification: the new-vendor address block (ETP-6361) reads the `structuredAddressForSepa`
// capability, and vi.mock of the capabilities hook is file-wide, so it cannot live in the panel-wide
// InvoiceInboxReviewEditing.vitest.jsx (which mounts the whole drawer and never sets a capability).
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
import { ReviewEditorContext } from '../useInvoiceInboxReviewEditor.js';
import { applyOperationLocally, missingSet, MAX_TEXT } from '../invoiceInboxReviewModel.js';

const API = '/sws/neo/invoice-inbox';
const tid = (id) => screen.getByTestId(id);
const maybe = (id) => screen.queryByTestId(id);

const COUNTRIES = [{ id: 'ES', label: 'España' }, { id: 'FR', label: 'Francia' }];
const REGIONS = { ES: [{ id: 'R-MAD', label: 'Madrid' }, { id: 'R-BCN', label: 'Barcelona' }], FR: [{ id: 'R-IDF', label: 'Île-de-France' }] };
const jsonRes = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

/** Selector calls by kind, newest last. */
let countryCalls;
let regionCalls;
/** The countries the lookup answers; an empty list leaves the country unresolved. */
let countries;

function installSelectors() {
  mockFetch.mockImplementation(async (url) => {
    const parsed = new URL(url, 'http://x');
    if (parsed.pathname.endsWith('/C_Country_ID')) {
      countryCalls.push(url);
      return jsonRes({ items: countries, hasMore: false });
    }
    if (parsed.pathname.endsWith('/C_Region_ID')) {
      regionCalls.push(url);
      const country = parsed.searchParams.get('C_Country_ID') ?? parsed.searchParams.get('country');
      return jsonRes({ items: REGIONS[country] ?? [], hasMore: false });
    }
    return jsonRes({ items: [], hasMore: false });
  });
}

/** The panel's editor, reduced to what the vendor section reads: `commit(key, op, hint)`. The document follows the ops. */
let commits;
function Harness({ initial }) {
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
      <InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly={false} apiBaseUrl={API} />
    </ReviewEditorContext.Provider>
  );
}

const newVendorDoc = (extracted = {}, missing = []) => ({
  header: { vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo SL', taxId: 'X1', ...extracted } } },
  validation: { missing },
});
const mount = (extracted, missing) => render(<Harness initial={newVendorDoc(extracted, missing)} />);

/** What was saved: each commit's key and the fields of its newVendor op. */
const saved = () => commits.map(({ key, op }) => ({ key, fields: op.fields }));
const savedKeys = () => commits.flatMap(({ op }) => Object.keys(op.fields ?? {}));

function typeAndBlur(testId, text) {
  const input = tid(testId);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

beforeEach(() => {
  commits = []; countryCalls = []; regionCalls = [];
  countries = COUNTRIES;
  mockCapabilities = {};
  mockFetch.mockReset();
  installSelectors();
});

describe('new vendor address — structured layout (flag ON)', () => {
  beforeEach(() => { mockCapabilities = { structuredAddressForSepa: true }; });

  it('labels the first line "Calle", required, with the city required too, and no flat "Dirección"', async () => {
    mount();
    const street = within(tid('invoice-inbox-review-vendor-new-address-field'));
    expect(street.getByText(L('streetNameLabel'))).toBeInTheDocument();
    expect(tid('invoice-inbox-review-vendor-new-address-field').textContent).toContain('*');
    expect(tid('invoice-inbox-review-vendor-new-city-field').textContent).toContain('*');
    expect(screen.queryByText(L('invoiceInboxReviewFieldAddress'))).toBeNull();
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('adds a row under the street with Número (placeholder s/n) and Nombre del edificio, both optional', async () => {
    mount();
    const row = within(tid('invoice-inbox-review-vendor-new-building-row'));
    expect(row.getByText(L('buildingNumberLabel'))).toBeInTheDocument();
    expect(row.getByText(L('buildingNameLabel'))).toBeInTheDocument();
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber')).toHaveAttribute('placeholder', L('buildingNumberEmptyPlaceholder'));
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber-field').textContent).not.toContain('*');
    expect(tid('invoice-inbox-review-vendor-new-buildingname-field').textContent).not.toContain('*');
    // The row sits under the one that holds the street.
    const street = tid('invoice-inbox-review-vendor-new-address-field');
    expect(street.compareDocumentPosition(tid('invoice-inbox-review-vendor-new-building-row')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('caps the street at 60, the number at 16 and the building name at 35 characters', async () => {
    mount();
    expect(tid('invoice-inbox-review-vendor-new-address')).toHaveAttribute('maxlength', '60');
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber')).toHaveAttribute('maxlength', '16');
    expect(tid('invoice-inbox-review-vendor-new-buildingname')).toHaveAttribute('maxlength', '35');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('shows the values the document carried in each field', async () => {
    mount({ address: 'Calle Mayor', buildingNumber: '12', buildingName: 'Torre Norte', city: 'Madrid' });
    expect(tid('invoice-inbox-review-vendor-new-address')).toHaveValue('Calle Mayor');
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber')).toHaveValue('12');
    expect(tid('invoice-inbox-review-vendor-new-buildingname')).toHaveValue('Torre Norte');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('typing the street, the number and the building name saves each as its own newVendor key', async () => {
    mount();
    typeAndBlur('invoice-inbox-review-vendor-new-address', 'Calle Mayor');
    typeAndBlur('invoice-inbox-review-vendor-new-buildingnumber', '12');
    typeAndBlur('invoice-inbox-review-vendor-new-buildingname', 'Torre Norte');
    await waitFor(() => expect(commits).toHaveLength(3));
    expect(saved()).toEqual([
      { key: 'vendor:field:address', fields: { address: 'Calle Mayor' } },
      { key: 'vendor:field:buildingNumber', fields: { buildingNumber: '12' } },
      { key: 'vendor:field:buildingName', fields: { buildingName: 'Torre Norte' } },
    ]);
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber')).toHaveValue('12');
  });

  it('a vendorAddress blocker paints the empty street and city red; the optional building fields are not', async () => {
    mount({}, ['vendorAddress']);
    expect(tid('invoice-inbox-review-vendor-new-address')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-vendor-new-city')).toHaveAttribute('aria-invalid', 'true');
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber')).not.toHaveAttribute('aria-invalid');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('a vendorAddress blocker does not paint a street and a city that are filled', async () => {
    mount({ address: 'Calle Mayor', city: 'Madrid' }, ['vendorAddress']);
    expect(tid('invoice-inbox-review-vendor-new-address')).not.toHaveAttribute('aria-invalid');
    expect(tid('invoice-inbox-review-vendor-new-city')).not.toHaveAttribute('aria-invalid');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('without the blocker nothing is painted red, whatever is empty', async () => {
    mount();
    expect(tid('invoice-inbox-review-vendor-new-address')).not.toHaveAttribute('aria-invalid');
    expect(tid('invoice-inbox-review-vendor-new-city')).not.toHaveAttribute('aria-invalid');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });
});

describe('new vendor address — flat layout (flag OFF)', () => {
  it.each([
    ['capability false', { structuredAddressForSepa: false }],
    ['capability missing', {}],
    ['capability not a boolean true', { structuredAddressForSepa: 'true' }],
  ])('%s: one "Dirección" line, no building fields, city not required', async (_name, capabilities) => {
    mockCapabilities = capabilities;
    mount();
    expect(within(tid('invoice-inbox-review-vendor-new-address-field')).getByText(L('invoiceInboxReviewFieldAddress'))).toBeInTheDocument();
    expect(screen.queryByText(L('streetNameLabel'))).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-building-row')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-buildingnumber')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-buildingname')).toBeNull();
    expect(tid('invoice-inbox-review-vendor-new-address-field').textContent).not.toContain('*');
    expect(tid('invoice-inbox-review-vendor-new-city-field').textContent).not.toContain('*');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('keeps the general text limit on the flat address', async () => {
    mount();
    expect(tid('invoice-inbox-review-vendor-new-address')).toHaveAttribute('maxlength', String(MAX_TEXT));
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('a vendorAddress blocker paints nothing red: the flat layout has no required address', async () => {
    mount({}, ['vendorAddress']);
    expect(tid('invoice-inbox-review-vendor-new-address')).not.toHaveAttribute('aria-invalid');
    expect(tid('invoice-inbox-review-vendor-new-city')).not.toHaveAttribute('aria-invalid');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('editing every visible field never sends buildingNumber or buildingName, even if the document carried them', async () => {
    mount({ buildingNumber: '99', buildingName: 'Torre' });
    for (const [id, text] of [
      ['name', 'Otro SL'], ['taxid', 'Z9'], ['address', 'Calle Larga 5'], ['postalcode', '28001'], ['city', 'Madrid'], ['email', 'a@b.es'], ['phone', '600'],
    ]) typeAndBlur(`invoice-inbox-review-vendor-new-${id}`, text);
    await waitFor(() => expect(commits).toHaveLength(7));
    expect(savedKeys()).toEqual(['name', 'taxId', 'address', 'postalCode', 'city', 'email', 'phone']);
  });
});

/** The wrapper of the region field (`ReviewField` appends `-field` to the test id it is given, which already ends in `-field`). */
const REGION_FIELD = 'invoice-inbox-review-vendor-new-region-field-field';
const regionField = () => within(tid(REGION_FIELD));

/** Opens the region picker (committed chip first when it has a value, the box itself when empty) and focuses its search. */
async function openRegion() {
  const chip = regionField().queryByTestId('inline-add-field-inbox-vendor-region-chip');
  if (chip) fireEvent.click(chip);
  const box = await screen.findByTestId('inline-add-field-inbox-vendor-region');
  fireEvent.focus(box);
  fireEvent.click(box);
  return box;
}

describe.each([['ON', { structuredAddressForSepa: true }], ['OFF', {}]])('new vendor address — region picker (flag %s)', (_flag, capabilities) => {
  beforeEach(() => { mockCapabilities = capabilities; });

  it('is shown with its "Región" label and no required marker', async () => {
    mount();
    expect(tid(REGION_FIELD)).toHaveTextContent(L('regionLabel'));
    expect(tid(REGION_FIELD).textContent).not.toContain('*');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('stays disabled with "Selecciona un país primero" while the country id is unknown, and asks for no region', async () => {
    countries = [];
    mount({ countryName: 'Atlantis' });
    await waitFor(() => expect(countryCalls).toHaveLength(1));
    const control = tid('invoice-inbox-review-vendor-new-region');
    expect(control).toBeDisabled();
    expect(control).toHaveAttribute('placeholder', L('selectCountryFirst'));
    expect(regionCalls).toHaveLength(0);
  });

  it('is disabled while the country lookup is still pending, then turns into the picker', async () => {
    let release;
    mockFetch.mockImplementation((url) => {
      if (String(url).includes('C_Country_ID')) return new Promise((resolve) => { release = () => resolve(jsonRes({ items: COUNTRIES })); });
      return Promise.resolve(jsonRes({ items: REGIONS.ES }));
    });
    mount();
    expect(tid('invoice-inbox-review-vendor-new-region')).toBeDisabled();
    await act(async () => { release(); await Promise.resolve(); });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    expect(await screen.findByTestId('inline-add-field-inbox-vendor-region')).toBeInTheDocument();
  });

  it('is disabled and the rest of the form still saves when the country lookup fails', async () => {
    mockFetch.mockRejectedValue(new Error('down'));
    mount();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(tid('invoice-inbox-review-vendor-new-region')).toBeDisabled();
    typeAndBlur('invoice-inbox-review-vendor-new-city', 'Madrid');
    await waitFor(() => expect(commits).toHaveLength(1));
  });

  it('enables once the country resolves (the default country when the document names none) and lists ITS regions', async () => {
    mount();
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    expect(countryCalls.map((u) => new URL(u, 'http://x').searchParams.get('q'))).toEqual([L('invoiceInboxReviewCountryDefault')]);
    await openRegion();
    await waitFor(() => expect(regionCalls.length).toBeGreaterThan(0));
    const url = new URL(regionCalls.at(-1), 'http://x');
    expect(url.pathname).toContain('/contacts/locationAddress/selectors/C_Region_ID');
    expect(url.searchParams.get('C_Country_ID')).toBe('ES');
    expect(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-MAD')).toBeInTheDocument();
    expect(screen.getByTestId('inline-add-option-inbox-vendor-region-R-BCN')).toBeInTheDocument();
  });

  it('resolves the country the document names, not the default', async () => {
    mount({ countryName: 'Francia' });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    expect(countryCalls.map((u) => new URL(u, 'http://x').searchParams.get('q'))).toEqual(['Francia']);
    await openRegion();
    await waitFor(() => expect(regionCalls.length).toBeGreaterThan(0));
    expect(new URL(regionCalls.at(-1), 'http://x').searchParams.get('C_Country_ID')).toBe('FR');
  });

  it('picking a region saves its id as the region key and shows its name', async () => {
    mount();
    await openRegion();
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-BCN'));
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:region', fields: { region: 'R-BCN' } }]));
    await waitFor(() => expect(regionField().getByTestId('inline-add-field-inbox-vendor-region-chip')).toHaveTextContent('Barcelona'));
  });

  it('shows the region name the server echoed for the saved id', async () => {
    mount({ region: 'R-MAD', regionName: 'Madrid' });
    expect(await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip')).toHaveTextContent('Madrid');
  });

  it('shows no region label when only a name came without an id', async () => {
    mount({ regionName: 'Madrid' });
    await waitFor(() => expect(countryCalls).toHaveLength(1));
    expect(tid(REGION_FIELD)).not.toHaveTextContent('Madrid');
  });

  it('clearing the region sends region: "" (the key is not left out)', async () => {
    mount({ region: 'R-MAD', regionName: 'Madrid' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    fireEvent.mouseDown(regionField().getByLabelText(L('clear')));
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:region', fields: { region: '' } }]));
    await waitFor(() => expect(tid(REGION_FIELD)).not.toHaveTextContent('Madrid'));
  });
});

/** Picks `id` in the country picker (the committed country shows as a chip: its click opens the search). */
async function pickCountry(id) {
  fireEvent.click(within(tid('invoice-inbox-review-vendor-new-country-field')).getByTestId('inline-add-field-inbox-vendor-country-chip'));
  const box = await screen.findByTestId('inline-add-field-inbox-vendor-country');
  fireEvent.focus(box);
  fireEvent.click(box);
  fireEvent.mouseDown(await screen.findByTestId(`inline-add-option-inbox-vendor-country-${id}`));
}

describe('new vendor address — changing the country', () => {
  beforeEach(() => { mockCapabilities = { structuredAddressForSepa: true }; });

  it('clears the region (region: "" first) and then saves the country name, in that order', async () => {
    mount({ region: 'R-MAD', regionName: 'Madrid' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry('FR');
    await waitFor(() => expect(saved()).toEqual([
      { key: 'vendor:field:region', fields: { region: '' } },
      { key: 'vendor:field:countryName', fields: { countryName: 'Francia' } },
    ]));
    expect(regionField().queryByTestId('inline-add-field-inbox-vendor-region-chip')).toBeNull();
    expect(tid(REGION_FIELD)).not.toHaveTextContent('Madrid');
  });

  it('with no region chosen it saves only the country: no region key at all', async () => {
    mount();
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await pickCountry('FR');
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:countryName', fields: { countryName: 'Francia' } }]));
    expect(savedKeys()).not.toContain('region');
  });

  it('the region list follows the picked country (its id, without another lookup by name)', async () => {
    mount();
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    const lookups = countryCalls.length;
    await pickCountry('FR');
    await openRegion();
    await waitFor(() => expect(new URL(regionCalls.at(-1), 'http://x').searchParams.get('C_Country_ID')).toBe('FR'));
    expect(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-IDF')).toBeInTheDocument();
    // Only the country picker itself asked for countries after the pick.
    expect(countryCalls.slice(lookups).every((url) => new URL(url, 'http://x').searchParams.get('q') !== 'Francia')).toBe(true);
  });

  it('a country the lookup could not resolve is enough once the user picks it: the region turns on', async () => {
    countries = [];
    mount({ countryName: 'Atlantis' });
    await waitFor(() => expect(countryCalls).toHaveLength(1));
    expect(tid('invoice-inbox-review-vendor-new-region')).toBeDisabled();
    countries = COUNTRIES;
    await pickCountry('ES');
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    expect(await screen.findByTestId('inline-add-field-inbox-vendor-region')).toBeInTheDocument();
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:countryName', fields: { countryName: 'España' } }]));
  });
});

describe('new vendor address — read-only section', () => {
  it('shows the saved region as plain text, with no picker and no selector request', async () => {
    mockCapabilities = { structuredAddressForSepa: true };
    const doc = newVendorDoc({ region: 'R-MAD', regionName: 'Madrid', buildingNumber: '12', address: 'Calle Mayor' });
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly apiBaseUrl={API} />);
    expect(tid('invoice-inbox-review-vendor-new-region-field')).toHaveValue('Madrid');
    expect(tid('invoice-inbox-review-vendor-new-region-field')).toHaveAttribute('readonly');
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber')).toHaveValue('12');
    expect(tid('invoice-inbox-review-vendor-new-buildingnumber')).toHaveAttribute('readonly');
    expect(maybe('inline-add-field-inbox-vendor-region')).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
