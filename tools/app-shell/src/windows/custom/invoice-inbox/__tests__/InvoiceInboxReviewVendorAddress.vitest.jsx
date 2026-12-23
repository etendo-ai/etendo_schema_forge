// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewVendorAddress.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewTaxIdKey.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxTaxIdKey.js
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
  useLocaleSwitch: () => ({ locale: globalThis.__locale }),
}));
globalThis.__L = L;
globalThis.__locale = 'es_ES';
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

const COUNTRIES = [{ id: 'ES', label: 'España' }, { id: 'FR', label: 'Francia' }];
const REGIONS = { ES: [{ id: 'R-MAD', label: 'Madrid' }, { id: 'R-BCN', label: 'Barcelona' }], FR: [{ id: 'R-IDF', label: 'Île-de-France' }], DE: [{ id: 'R-BAV', label: 'Baviera' }], '100': [{ id: 'R-NY', label: 'Nueva York' }], '105': [{ id: 'R-NH', label: 'Holanda Septentrional' }] };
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

const newVendorDoc = (extracted = {}, missing = [], missingDetail = undefined) => ({
  header: { vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo SL', taxId: 'X1', ...extracted } } },
  validation: { missing, ...(missingDetail ? { missingDetail } : {}) },
});
const mount = (extracted, missing, missingDetail) => render(<Harness initial={newVendorDoc(extracted, missing, missingDetail)} />);

/** What was saved: each commit's key and the fields of its newVendor op. */
const saved = () => commits.map(({ key, op }) => ({ key, fields: op.fields }));
const savedKeys = () => commits.flatMap(({ op }) => Object.keys(op.fields ?? {}));
/** The "Clave NIF País Residencia" writes, in order (a country pick can re-suggest it as a second op of its own). */
const keySaves = () => commits.filter((c) => c.key === 'vendor:field:taxIdKey').map((c) => c.op.fields);
const KEY_OP = (taxIdKey) => ({ key: 'vendor:field:taxIdKey', fields: { taxIdKey } });

function typeAndBlur(testId, text) {
  const input = tid(testId);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

beforeEach(() => {
  clearCountryListCache();
  commits = []; countryCalls = []; regionCalls = [];
  globalThis.__locale = 'es_ES';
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

  it('keeps its layout: NIF/CIF + Calle, Número + Nombre del edificio, then postal code + city + country + region, with no second line', async () => {
    mount();
    expect(maybe('invoice-inbox-review-vendor-new-address2')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-address2-row')).toBeNull();
    expect(screen.queryByText('Segunda línea')).toBeNull();
    expect(screen.queryByText('Primera línea')).toBeNull();
    const group = tid('invoice-inbox-review-vendor-new-locality-city-group');
    expect(within(group).getByTestId('invoice-inbox-review-vendor-new-postalcode')).toBeInTheDocument();
    expect(within(group).getByTestId('invoice-inbox-review-vendor-new-city')).toBeInTheDocument();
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
  ])('%s: "Primera línea" and "Segunda línea", no building fields, city not required', async (_name, capabilities) => {
    mockCapabilities = capabilities;
    mount();
    expect(within(tid('invoice-inbox-review-vendor-new-address-field')).getByText('Primera línea')).toBeInTheDocument();
    expect(within(tid('invoice-inbox-review-vendor-new-address2-field')).getByText('Segunda línea')).toBeInTheDocument();
    expect(screen.queryByText('Dirección')).toBeNull();
    expect(screen.queryByText(L('streetNameLabel'))).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-building-row')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-buildingnumber')).toBeNull();
    expect(maybe('invoice-inbox-review-vendor-new-buildingname')).toBeNull();
    expect(tid('invoice-inbox-review-vendor-new-address-field').textContent).not.toContain('*');
    expect(tid('invoice-inbox-review-vendor-new-city-field').textContent).not.toContain('*');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('caps the flat address and the city at 60 and the postal code at 10, as the server does', async () => {
    mount();
    expect(tid('invoice-inbox-review-vendor-new-address')).toHaveAttribute('maxlength', '60');
    expect(tid('invoice-inbox-review-vendor-new-address2')).toHaveAttribute('maxlength', '60');
    expect(tid('invoice-inbox-review-vendor-new-city')).toHaveAttribute('maxlength', '60');
    expect(tid('invoice-inbox-review-vendor-new-postalcode')).toHaveAttribute('maxlength', '10');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('lays out: tax id + first line, then second line beside the postal code, then city / country / region', async () => {
    mount();
    const row = tid('invoice-inbox-review-vendor-new-address2-row');
    expect(within(row).getByTestId('invoice-inbox-review-vendor-new-address2')).toBeInTheDocument();
    expect(within(row).getByTestId('invoice-inbox-review-vendor-new-postalcode')).toBeInTheDocument();
    const before = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(tid('invoice-inbox-review-vendor-new-address-field'), row)).toBe(true);
    const locality = tid('invoice-inbox-review-vendor-new-locality-row');
    expect(before(row, locality)).toBe(true);
    expect(within(locality).getByTestId('invoice-inbox-review-vendor-new-city')).toBeInTheDocument();
    expect(within(locality).queryByTestId('invoice-inbox-review-vendor-new-postalcode')).toBeNull();
    expect(within(locality).getByTestId('invoice-inbox-review-vendor-new-region-field-field')).toBeInTheDocument();
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('the second line is optional, empty by default, and shows what the document carried', async () => {
    mount();
    expect(tid('invoice-inbox-review-vendor-new-address2-field').textContent).not.toContain('*');
    expect(tid('invoice-inbox-review-vendor-new-address2')).toHaveValue('');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('editing the second line is sent as address2 in the newVendor operation', async () => {
    mount();
    typeAndBlur('invoice-inbox-review-vendor-new-address2', 'Planta 3');
    await waitFor(() => expect(commits).toHaveLength(1));
    expect(commits[0].op.op).toBe('newVendor');
    expect(commits[0].op.fields).toEqual({ address2: 'Planta 3' });
    expect(tid('invoice-inbox-review-vendor-new-address2')).toHaveValue('Planta 3');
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
      ['name', 'Otro SL'], ['taxid', 'Z9'], ['address', 'Calle Larga 5'], ['address2', 'Piso 2'], ['postalcode', '28001'], ['city', 'Madrid'], ['email', 'a@b.es'], ['phone', '600'],
    ]) typeAndBlur(`invoice-inbox-review-vendor-new-${id}`, text);
    await waitFor(() => expect(commits).toHaveLength(8));
    expect(savedKeys()).toEqual(['name', 'taxId', 'address', 'address2', 'postalCode', 'city', 'email', 'phone']);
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
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { region: 'R-BCN' } }]));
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
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { region: '' } }]));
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

  it('clears the region and saves the country ISO code in ONE patch (the server checks a region against the country of the same patch)', async () => {
    mount({ region: 'R-MAD', regionName: 'Madrid' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry('FR');
    // A country pick sends the country alone: the key is re-seeded by the server, never written by the SPA.
    await waitFor(() => expect(saved()).toEqual([
      { key: 'vendor:field:location', fields: { countryName: 'FR', region: '' } },
    ]));
    expect(regionField().queryByTestId('inline-add-field-inbox-vendor-region-chip')).toBeNull();
    expect(tid(REGION_FIELD)).not.toHaveTextContent('Madrid');
  });

  it('with no region chosen it saves only the country: no region key at all', async () => {
    mount();
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await pickCountry('FR');
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: 'FR' } }]));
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
    // Spain suggests the key the vendor already has (NIF): nothing else is written.
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: 'ES' } }]));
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

describe('new vendor address — required parts, from the local state (flag ON, ETP-6361)', () => {
  beforeEach(() => { mockCapabilities = { structuredAddressForSepa: true }; });
  const invalid = (id) => tid(`invoice-inbox-review-vendor-new-${id}`).getAttribute('aria-invalid') === 'true';
  const error = (id) => maybe(`invoice-inbox-review-vendor-new-${id}-error`)?.textContent ?? null;

  it('only the building name filled: street and city turn red with their localized message, the backend said nothing', async () => {
    mount({ buildingName: 'Edificio Solo' });
    expect(invalid('address')).toBe(true);
    expect(invalid('city')).toBe(true);
    expect(error('address')).toBe(L('invoiceInboxReviewAddressStreetRequired'));
    expect(error('city')).toBe(L('invoiceInboxReviewAddressCityRequired'));
    expect(invalid('buildingnumber')).toBe(false);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('clearing the street of a complete address paints it at once; typing it again clears the paint', async () => {
    mount({ address: 'Calle Mayor', city: 'Madrid' });
    expect(invalid('address')).toBe(false);
    typeAndBlur('invoice-inbox-review-vendor-new-address', '');
    await waitFor(() => expect(invalid('address')).toBe(true));
    expect(invalid('city')).toBe(false);
    typeAndBlur('invoice-inbox-review-vendor-new-address', 'Calle Larga');
    await waitFor(() => expect(invalid('address')).toBe(false));
    expect(error('address')).toBeNull();
  });

  it('clearing the city paints only the city', async () => {
    mount({ address: 'Calle Mayor', city: 'Madrid', postalCode: '28001' });
    typeAndBlur('invoice-inbox-review-vendor-new-city', '');
    await waitFor(() => expect(invalid('city')).toBe(true));
    expect(invalid('address')).toBe(false);
  });

  it('a street of spaces counts as empty', async () => {
    mount({ address: '   ', city: 'Madrid' });
    expect(invalid('address')).toBe(true);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('a country printed on the document alone is enough to require street and city', async () => {
    mount({ country: 'Spain' });
    expect(invalid('address')).toBe(true);
    expect(invalid('city')).toBe(true);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('honours the parts the backend names in validation.missing', async () => {
    mount({ address: 'Calle', city: '' }, ['vendorAddress.city']);
    expect(invalid('city')).toBe(true);
    expect(invalid('address')).toBe(false);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('the server detail paints the fields it lists, postal code and a printed country that matches nothing included', async () => {
    mount({ address: 'Calle', country: 'Narnia' }, ['vendorAddress'], {
      vendorAddress: { structured: true, require: 'all', fields: ['address', 'city', 'postalCode', 'countryName'] },
    });
    expect(invalid('address')).toBe(false);
    expect(invalid('city')).toBe(true);
    expect(invalid('postalcode')).toBe(true);
    expect(error('postalcode')).toBe(L('invoiceInboxReviewAddressPostalRequired'));
    expect(within(tid('invoice-inbox-review-vendor-new-country-field')).getByText(L('invoiceInboxReviewAddressCountryRequired'))).toBeInTheDocument();
    await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
  });

  it('require "any" (flag OFF, nothing printed) paints no single field', async () => {
    mockCapabilities = {};
    mount({}, ['vendorAddress'], { vendorAddress: { structured: false, require: 'any', fields: ['address', 'postalCode', 'city', 'countryName'] } });
    for (const id of ['address', 'city', 'postalcode']) expect(invalid(id)).toBe(false);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('flag OFF: the same input paints nothing (postal code and city alone are allowed)', async () => {
    mockCapabilities = {};
    mount({ buildingName: 'Edificio Solo', postalCode: '28001' });
    expect(invalid('address')).toBe(false);
    expect(invalid('city')).toBe(false);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });
});

describe('new vendor address — country in any language (ETP-6361)', () => {
  const EN_COUNTRIES = [{ id: 'ES', label: 'Spain' }, { id: 'FR', label: 'France' }];
  beforeEach(() => { mockCapabilities = { structuredAddressForSepa: true }; });

  it.each([['Spain'], ['Espana'], ['ES'], ['España'], ['SPAIN']])('printed %s enables the region picker in es_ES, where the selector says "España"', async (printed) => {
    mount({ country: printed });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await openRegion();
    await waitFor(() => expect(new URL(regionCalls.at(-1), 'http://x').searchParams.get('C_Country_ID')).toBe('ES'));
  });

  it('a printed France resolves to France, not to the default', async () => {
    mount({ country: 'France' });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await openRegion();
    await waitFor(() => expect(new URL(regionCalls.at(-1), 'http://x').searchParams.get('C_Country_ID')).toBe('FR'));
  });

  it('a stored ISO code shows the selector label of the language of the screen, and keeps the saved region', async () => {
    mount({ countryName: 'ES', region: 'R-MAD', regionName: 'Madrid' });
    expect(await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip')).toHaveTextContent('Madrid');
    expect(within(tid('invoice-inbox-review-vendor-new-country-field')).getByTestId('inline-add-field-inbox-vendor-country-chip')).toHaveTextContent('España');
  });

  it.each([['en_US'], ['es_AR']])('the same stored ISO code resolves in %s too (region kept, country labelled in that language)', async (locale) => {
    globalThis.__locale = locale;
    countries = locale === 'en_US' ? EN_COUNTRIES : COUNTRIES;
    mount({ countryName: 'ES', region: 'R-MAD', regionName: 'Madrid' });
    expect(await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip')).toHaveTextContent('Madrid');
    const expected = locale === 'en_US' ? 'Spain' : 'España';
    expect(within(tid('invoice-inbox-review-vendor-new-country-field')).getByTestId('inline-add-field-inbox-vendor-country-chip')).toHaveTextContent(expected);
  });

  it('a label stored by an older version ("España") still resolves in another locale', async () => {
    globalThis.__locale = 'en_US';
    countries = EN_COUNTRIES;
    mount({ countryName: 'España', region: 'R-MAD', regionName: 'Madrid' });
    expect(await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip')).toHaveTextContent('Madrid');
  });

  it('read only: the stored code is shown by name in the language of the screen, with no request', async () => {
    const doc = newVendorDoc({ countryName: 'ES' });
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly apiBaseUrl={API} />);
    expect(tid('invoice-inbox-review-vendor-new-country')).toHaveValue('España');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('picking the country that is already the vendor\'s (stored as its ISO code) saves nothing and keeps its region', async () => {
    mount({ countryName: 'ES', region: 'R-MAD', regionName: 'Madrid' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry('ES');
    await act(async () => { await Promise.resolve(); });
    expect(commits).toHaveLength(0);
    expect(regionField().getByTestId('inline-add-field-inbox-vendor-region-chip')).toHaveTextContent('Madrid');
  });

  it('picking the same country when it is stored as a printed name writes its ISO code and the region the server drops in ONE patch', async () => {
    mount({ country: 'Spain', region: 'R-MAD', regionName: 'Madrid' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry('ES');
    await waitFor(() => expect(saved()).toEqual([
      { key: 'vendor:field:location', fields: { countryName: 'ES', region: 'R-MAD' } },
    ]));
  });

  it('picking the same country when nothing is stored (Spain by default) saves nothing', async () => {
    mount();
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await pickCountry('ES');
    await act(async () => { await Promise.resolve(); });
    expect(commits).toHaveLength(0);
  });
});

describe('new vendor address — a printed country the tenant has no name for (ETP-6361, review B2)', () => {
  const DE_COUNTRIES = [{ id: 'ES', label: 'España' }, { id: 'DE', label: 'Alemania' }];
  beforeEach(() => { mockCapabilities = {}; countries = DE_COUNTRIES; });

  it('a printed "Deutschland" enables the region; picking a region stores the ISO code and the region in ONE patch', async () => {
    mount({ country: 'Deutschland' });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    expect(commits).toHaveLength(0); // showing it writes nothing
    await openRegion();
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-BAV'));
    await waitFor(() => expect(saved()).toEqual([
      { key: 'vendor:field:location', fields: { countryName: 'DE', region: 'R-BAV' } },
    ]));
  });

  it('picking the country again turns the printed name into its ISO code, with no region to re-send', async () => {
    mount({ country: 'Deutschland' });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await pickCountry('DE');
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: 'DE' } }]));
  });

  it('a stored ISO code is sent unchanged with the region (one patch, no extra write)', async () => {
    mount({ countryName: 'DE' });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await openRegion();
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-BAV'));
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: 'DE', region: 'R-BAV' } }]));
  });

  it('clearing the region of a stored country keeps the country in the same patch', async () => {
    mount({ countryName: 'DE', region: 'R-BAV', regionName: 'Baviera' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    fireEvent.mouseDown(regionField().getByLabelText(L('clear')));
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: 'DE', region: '' } }]));
  });

  it('every country / region write shares one key, so a quick country-then-region pick can never replay in the wrong order', async () => {
    mount({ countryName: 'ES', region: 'R-MAD', regionName: 'Madrid' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry('DE');
    await openRegion();
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-BAV'));
    await waitFor(() => expect(commits).toHaveLength(2));
    expect(new Set(commits.map((c) => c.key))).toEqual(new Set(['vendor:field:location']));
    expect(commits[1].op.fields).toEqual({ countryName: 'DE', region: 'R-BAV' });
  });
});

describe('new vendor address — a country without regions (ETP-6361)', () => {
  beforeEach(() => { mockCapabilities = {}; countries = [{ id: 'AD', label: 'Andorra' }]; });

  it('shows "this country has no regions" when the list is empty', async () => {
    mount({ countryName: 'Andorra' });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await openRegion();
    expect(await screen.findByText(L('invoiceInboxReviewNoRegions'))).toBeInTheDocument();
  });

  it('Escape closes only the open list: it never reaches the listeners of the drawer around it', async () => {
    const drawerListener = vi.fn();
    document.addEventListener('keydown', drawerListener, true);
    try {
      mount({ countryName: 'Andorra' });
      await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
      const box = await openRegion();
      await screen.findByText(L('invoiceInboxReviewNoRegions'));
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(drawerListener).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByText(L('invoiceInboxReviewNoRegions'))).toBeNull());
      // The list is closed: the next Escape belongs to the drawer again.
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(drawerListener).toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', drawerListener, true);
    }
  });
});

describe('new vendor address — a country the browser cannot name is stored as id:<c_country_id> (ETP-6361, NEW-1)', () => {
  // Real core ids: numeric legacy ones. The stored value is the marker `id:<id>`.
  const US_ID = '100';
  const NL_ID = '105';
  const US = `id:${US_ID}`;
  const NL = `id:${NL_ID}`;
  const LISTS = {
    es_ES: [{ id: US_ID, label: 'Estados Unidos de América' }, { id: NL_ID, label: 'Holanda' }],
    es_AR: [{ id: US_ID, label: 'Estados Unidos de América' }, { id: NL_ID, label: 'Holanda' }],
    en_US: [{ id: US_ID, label: 'United States of America' }, { id: NL_ID, label: 'Netherlands (Holland)' }],
  };
  const LABELS = { es_ES: 'Estados Unidos de América', es_AR: 'Estados Unidos de América', en_US: 'United States of America' };
  beforeEach(() => { mockCapabilities = { structuredAddressForSepa: true }; });

  it.each([['es_ES'], ['es_AR'], ['en_US']])('picking the country stores id:<id>, not the %s label, in ONE patch with the cleared region', async (locale) => {
    globalThis.__locale = locale;
    countries = LISTS[locale];
    mount({ countryName: US, region: 'R-NY', regionName: 'Nueva York' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry(NL_ID);
    await waitFor(() => expect(saved().filter((c) => c.key === 'vendor:field:location')).toEqual([{ key: 'vendor:field:location', fields: { countryName: NL, region: '' } }]));
  });

  it('a country the browser cannot name (an EU one included) writes only the country: no key op, the server re-seeds it by id', async () => {
    countries = LISTS.es_ES;
    mount({ countryName: US, region: 'R-NY', regionName: 'Nueva York' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry(NL_ID);
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: NL, region: '' } }]));
    await act(async () => { await Promise.resolve(); });
    expect(keySaves()).toEqual([]);
  });

  it('the select follows the key the server answered for that pick (the apply response replaces the document)', async () => {
    countries = LISTS.es_ES;
    // The server re-seeds the key from the country id (Holanda is in the EU: 2) and answers the whole review.
    const serverCommit = (current, op) => {
      const next = applyOperationLocally(current, op);
      if (!op.fields || !('countryName' in op.fields)) return next;
      const vendor = next.header.vendor;
      return { ...next, header: { ...next.header, vendor: { ...vendor, extracted: { ...vendor.extracted, taxIdKey: '2' } } } };
    };
    function ServerHarness() {
      const [doc, setDoc] = useState(newVendorDoc({ countryName: US, region: 'R-NY', regionName: 'Nueva York' }));
      const editor = useMemo(() => ({
        apiBaseUrl: API,
        commit: (key, op) => { commits.push({ key, op }); setDoc((current) => serverCommit(current, op)); },
      }), []);
      return (
        <ReviewEditorContext.Provider value={editor}>
          <InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly={false} apiBaseUrl={API} />
        </ReviewEditorContext.Provider>
      );
    }
    render(<ServerHarness />);
    expect(tid('invoice-inbox-review-vendor-new-taxidkey')).toHaveAttribute('data-value', '1');
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry(NL_ID);
    await waitFor(() => expect(tid('invoice-inbox-review-vendor-new-taxidkey')).toHaveAttribute('data-value', '2'));
    expect(keySaves()).toEqual([]);
  });

  it.each([['es_ES'], ['es_AR'], ['en_US']])('reopened in %s: the stored marker shows the label of that locale, enables the region and keeps the saved region', async (locale) => {
    globalThis.__locale = locale;
    countries = LISTS[locale];
    mount({ countryName: US, region: 'R-NY', regionName: 'Nueva York' });
    expect(await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip')).toHaveTextContent('Nueva York');
    expect(within(tid('invoice-inbox-review-vendor-new-country-field')).getByTestId('inline-add-field-inbox-vendor-country-chip')).toHaveTextContent(LABELS[locale]);
    await openRegion();
    await waitFor(() => expect(new URL(regionCalls.at(-1), 'http://x').searchParams.get('C_Country_ID')).toBe(US_ID));
    // The whole list is read once (to find the id), never a search by the marker text.
    expect(countryCalls.every((url) => new URL(url, 'http://x').searchParams.get('q') !== US)).toBe(true);
    expect(commits).toHaveLength(0);
  });

  it('picking a region of an id-stored country sends the marker unchanged with it, in one patch', async () => {
    countries = LISTS.es_ES;
    mount({ countryName: NL });
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    await openRegion();
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-region-R-NH'));
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: NL, region: 'R-NH' } }]));
  });

  it('picking the same id-stored country again saves nothing', async () => {
    countries = LISTS.es_ES;
    mount({ countryName: US, region: 'R-NY', regionName: 'Nueva York' });
    await regionField().findByTestId('inline-add-field-inbox-vendor-region-chip');
    await pickCountry(US_ID);
    await act(async () => { await Promise.resolve(); });
    expect(commits).toHaveLength(0);
  });

  it('read only with a failing lookup: the field stays empty, never the raw marker', async () => {
    mockFetch.mockImplementation(async () => jsonRes({}, false));
    const doc = newVendorDoc({ countryName: US });
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly apiBaseUrl={API} />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(tid('invoice-inbox-review-vendor-new-country')).toHaveValue('');
  });

  it('read only: an id-stored country is shown by its label from the selector (never the raw marker)', async () => {
    countries = LISTS.es_AR;
    globalThis.__locale = 'es_AR';
    const doc = newVendorDoc({ countryName: US });
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly apiBaseUrl={API} />);
    await waitFor(() => expect(tid('invoice-inbox-review-vendor-new-country')).toHaveValue('Estados Unidos de América'));
  });
});

describe.each([['ON', { structuredAddressForSepa: true }], ['OFF', {}]])('new vendor address — tax id key row above the tax id (ETP-6843, flag %s)', (_flag, capabilities) => {
  beforeEach(() => { mockCapabilities = capabilities; });

  it('draws "Clave NIF País Residencia" before the tax id + street row, and the address rows stay together under it', async () => {
    mount({ taxId: 'B81639719' });
    const keyField = tid('invoice-inbox-review-vendor-new-taxidkey-field');
    const taxIdField = tid('invoice-inbox-review-vendor-new-taxid-field');
    const addressField = tid('invoice-inbox-review-vendor-new-address-field');
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(keyField.compareDocumentPosition(taxIdField) & FOLLOWING).toBeTruthy();
    expect(keyField.compareDocumentPosition(addressField) & FOLLOWING).toBeTruthy();
    // The tax id and the street share ONE row, right after the key.
    expect(taxIdField.parentElement).toBe(addressField.parentElement);
    expect(taxIdField.parentElement).not.toContainElement(keyField);
    expect(keyField.compareDocumentPosition(taxIdField.parentElement) & FOLLOWING).toBeTruthy();
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });
});

describe.each([['ON', { structuredAddressForSepa: true }], ['OFF', {}]])('new vendor address — address texts longer than their column (ETP-6843, CP-30b, flag %s)', (flag, capabilities) => {
  beforeEach(() => { mockCapabilities = capabilities; });
  const tooLong = (max, length) => L('invoiceInboxReviewAddressTooLong', { max, length });
  const error = (id) => maybe(`invoice-inbox-review-vendor-new-${id}-error`)?.textContent ?? null;
  const invalid = (id) => tid(`invoice-inbox-review-vendor-new-${id}`).getAttribute('aria-invalid') === 'true';

  it('the first line / street of 68 chars shows "Máximo 60 caracteres (68)" and is painted invalid', async () => {
    mount({ address: 'a'.repeat(68), city: 'Madrid' });
    expect(error('address')).toBe(tooLong(60, 68));
    expect(error('address')).toBe('Máximo 60 caracteres (68)');
    expect(invalid('address')).toBe(true);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('at the limit (60) there is no message and no invalid mark', async () => {
    mount({ address: 'a'.repeat(60), city: 'Madrid' });
    expect(error('address')).toBeNull();
    expect(invalid('address')).toBe(false);
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('shortening the overflowing street clears the message', async () => {
    mount({ address: 'a'.repeat(68), city: 'Madrid' });
    expect(error('address')).toBe(tooLong(60, 68));
    typeAndBlur('invoice-inbox-review-vendor-new-address', 'a'.repeat(60));
    await waitFor(() => expect(error('address')).toBeNull());
    expect(invalid('address')).toBe(false);
  });

  it('the length counted is the trimmed one', async () => {
    mount({ address: `  ${'a'.repeat(60)}  `, city: 'Madrid' });
    expect(error('address')).toBeNull();
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  if (flag === 'OFF') {
    it('the second line of 61 chars shows "Máximo 60 caracteres (61)"; at 60 it does not', async () => {
      const { unmount } = mount({ address: 'Calle', address2: 'b'.repeat(61) });
      expect(error('address2')).toBe(tooLong(60, 61));
      expect(invalid('address2')).toBe(true);
      unmount();
      mount({ address: 'Calle', address2: 'b'.repeat(60) });
      expect(error('address2')).toBeNull();
      await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
    });

    it('the building number / name fields do not exist, so nothing about them is shown', async () => {
      mount({ address: 'Calle', buildingNumber: '9'.repeat(40), buildingName: 'n'.repeat(80) });
      expect(maybe('invoice-inbox-review-vendor-new-buildingnumber')).toBeNull();
      expect(maybe('invoice-inbox-review-vendor-new-buildingname')).toBeNull();
      expect(screen.queryByText(/Máximo/)).toBeNull();
      await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
    });
  } else {
    it('building number of 17 chars shows "Máximo 16 caracteres (17)" and name of 36 shows "Máximo 35 caracteres (36)"', async () => {
      mount({ address: 'Calle', city: 'Madrid', buildingNumber: '9'.repeat(17), buildingName: 'n'.repeat(36) });
      expect(error('buildingnumber')).toBe(tooLong(16, 17));
      expect(error('buildingname')).toBe(tooLong(35, 36));
      expect(invalid('buildingnumber')).toBe(true);
      expect(invalid('buildingname')).toBe(true);
      expect(error('address')).toBeNull();
      await waitFor(() => expect(countryCalls).toHaveLength(1));
    });

    it('building number of exactly 16 and name of exactly 35 chars show no message', async () => {
      mount({ address: 'Calle', city: 'Madrid', buildingNumber: '9'.repeat(16), buildingName: 'n'.repeat(35) });
      expect(error('buildingnumber')).toBeNull();
      expect(error('buildingname')).toBeNull();
      await waitFor(() => expect(countryCalls).toHaveLength(1));
    });

    it('an empty street keeps its "Indica la calle" message (the required message, not the length one)', async () => {
      mount({ address: '', city: 'Madrid', buildingName: 'Torre' });
      expect(error('address')).toBe(L('invoiceInboxReviewAddressStreetRequired'));
      await waitFor(() => expect(countryCalls).toHaveLength(1));
    });

    it('a street that is both empty-flagged by the server and overflowing is impossible; an overflowing one shows the length message over the required one', async () => {
      mount({ address: 'a'.repeat(70), city: 'Madrid' }, ['vendorAddress.street']);
      expect(error('address')).toBe(tooLong(60, 70));
      await waitFor(() => expect(countryCalls).toHaveLength(1));
    });
  }

  it('read only: the section renders the overflowing value without crashing', () => {
    const doc = newVendorDoc({ address: 'a'.repeat(68) });
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly apiBaseUrl={API} />);
    expect(tid('invoice-inbox-review-vendor-new-address')).toHaveValue('a'.repeat(68));
  });
});

describe('new vendor address — a country the server lists as missing is shown as not chosen (ETP-6843, D1)', () => {
  const GB = { id: 'GB', label: 'Reino Unido' };
  const COUNTRY_FIELD = 'invoice-inbox-review-vendor-new-country-field';
  const SERVER_LISTS_COUNTRY = { vendorAddress: { structured: true, require: 'all', fields: ['countryName'] } };
  const countryBox = () => within(tid(COUNTRY_FIELD));
  const hasChip = () => countryBox().queryByTestId('inline-add-field-inbox-vendor-country-chip');
  beforeEach(() => { mockCapabilities = { structuredAddressForSepa: true }; countries = [...COUNTRIES, GB]; });

  /** Opens the country list (the chip when a country is committed, the box itself otherwise). */
  async function openCountry() {
    const chip = hasChip();
    if (chip) fireEvent.click(chip);
    const box = await screen.findByTestId('inline-add-field-inbox-vendor-country');
    fireEvent.focus(box);
    fireEvent.click(box);
    return box;
  }

  it('baseline: a printed "UK" the browser resolves and the server does NOT list is a chosen country (chip, region enabled)', async () => {
    mount({ country: 'UK', address: 'Calle', city: 'London' });
    expect(await countryBox().findByTestId('inline-add-field-inbox-vendor-country-chip')).toHaveTextContent('Reino Unido');
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
  });

  it('the same "UK" with the server listing the country: not chosen (no "Reino Unido", no tick), region picker asks for a country first', async () => {
    mount({ country: 'UK', address: 'Calle', city: 'London' }, ['vendorAddress'], SERVER_LISTS_COUNTRY);
    await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
    expect(tid(COUNTRY_FIELD)).not.toHaveTextContent('Reino Unido');
    expect(within(tid(COUNTRY_FIELD)).getByText(L('invoiceInboxReviewAddressCountryRequired'))).toBeInTheDocument();
    const region = tid('invoice-inbox-review-vendor-new-region');
    expect(region).toBeDisabled();
    expect(region).toHaveAttribute('placeholder', L('selectCountryFirst'));
    expect(regionCalls).toHaveLength(0);
    // Nothing in the list is ticked (no row is the committed value), not even "Reino Unido".
    await openCountry();
    expect(await screen.findByTestId('inline-add-option-inbox-vendor-country-GB')).toHaveAttribute('aria-selected', 'false');
    for (const row of screen.getAllByRole('option')) expect(row).toHaveAttribute('aria-selected', 'false');
  });

  it('the unresolved country shows the "País" placeholder input, not an (empty) chip', async () => {
    mount({ country: 'UK', address: 'Calle', city: 'London' }, ['vendorAddress'], SERVER_LISTS_COUNTRY);
    await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
    expect(hasChip()).toBeNull();
    expect(await screen.findByTestId('inline-add-field-inbox-vendor-country')).toHaveAttribute('placeholder', L('invoiceInboxReviewFieldCountry'));
  });

  it('a normally resolved country ("España" printed, nothing listed) is chosen: chip and the matching row ticked', async () => {
    mount({ country: 'España', address: 'Calle', city: 'Madrid' });
    expect(await countryBox().findByTestId('inline-add-field-inbox-vendor-country-chip')).toHaveTextContent('España');
    await openCountry();
    expect(await screen.findByTestId('inline-add-option-inbox-vendor-country-ES')).toHaveAttribute('aria-selected', 'true');
  });

  it('once the user picks one, it shows as chosen again: chip, region enabled, the country saved', async () => {
    mount({ country: 'UK', address: 'Calle', city: 'London' }, ['vendorAddress'], SERVER_LISTS_COUNTRY);
    await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
    expect(tid(COUNTRY_FIELD)).not.toHaveTextContent('Reino Unido');
    await openCountry();
    fireEvent.mouseDown(await screen.findByTestId('inline-add-option-inbox-vendor-country-GB'));
    expect(await countryBox().findByTestId('inline-add-field-inbox-vendor-country-chip')).toHaveTextContent('Reino Unido');
    await waitFor(() => expect(maybe('invoice-inbox-review-vendor-new-region')).toBeNull());
    expect(await screen.findByTestId('inline-add-field-inbox-vendor-region')).toBeInTheDocument();
    await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: 'GB' } }]));
  });

  it('read only: the server listing does not blank the country (nothing is editable, the printed value stays)', async () => {
    const doc = newVendorDoc({ country: 'España' }, ['vendorAddress'], SERVER_LISTS_COUNTRY);
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly apiBaseUrl={API} />);
    expect(tid('invoice-inbox-review-vendor-new-country')).toHaveValue('España');
  });
});

describe('new vendor — "Clave NIF País Residencia"', () => {
  const KEY = 'invoice-inbox-review-vendor-new-taxidkey';
  const trigger = () => tid(KEY);
  const hint = () => maybe('invoice-inbox-review-vendor-new-taxidkey-hint');
  const optionLabel = (code) => L(`invoiceInboxReviewTaxIdKey${code}`);

  // Radix Select asks the DOM for what jsdom lacks.
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => {};
    Element.prototype.scrollIntoView ??= () => {};
  });
  beforeEach(() => { mockCapabilities = { structuredAddressForSepa: true }; });

  async function pickKey(code) {
    fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByTestId(`${KEY}-option-${code}`));
  }

  it('is a select over the seven keys of the list, labelled, with the NIF key when the server seeded none', async () => {
    mount();
    expect(within(tid(`${KEY}-field`)).getByText(L('invoiceInboxReviewFieldTaxIdKey'))).toBeInTheDocument();
    expect(trigger()).toHaveAttribute('data-value', '1');
    expect(trigger()).toHaveTextContent(optionLabel('1'));
    fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    for (const code of ['1', '2', '3', '4', '5', '6', '7']) {
      expect(await screen.findByTestId(`${KEY}-option-${code}`)).toHaveTextContent(optionLabel(code));
    }
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('shows the key the server seeded', async () => {
    mount({ taxIdKey: '4' });
    expect(trigger()).toHaveAttribute('data-value', '4');
    expect(trigger()).toHaveTextContent(optionLabel('4'));
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('a code that is not one of the list reads as the NIF key', async () => {
    mount({ taxIdKey: '9' });
    expect(trigger()).toHaveAttribute('data-value', '1');
    await waitFor(() => expect(countryCalls).toHaveLength(1));
  });

  it('is drawn in both address layouts, right under the tax id', async () => {
    for (const structured of [true, false]) {
      mockCapabilities = structured ? { structuredAddressForSepa: true } : {};
      const { unmount } = mount();
      expect(trigger()).toBeInTheDocument();
      await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
      unmount();
      countryCalls = [];
    }
  });

  it('picking a key writes it as a newVendor field of its own key; picking the one it has writes nothing', async () => {
    mount();
    await pickKey('3');
    await waitFor(() => expect(saved()).toEqual([KEY_OP('3')]));
    expect(trigger()).toHaveAttribute('data-value', '3');
    await pickKey('3');
    await act(async () => { await Promise.resolve(); });
    expect(commits).toHaveLength(1);
  });

  it('read only: the label as plain text, no select', async () => {
    const doc = newVendorDoc({ taxIdKey: '2' });
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly apiBaseUrl={API} />);
    expect(tid(KEY)).not.toHaveAttribute('data-value');
    expect(tid(KEY)).toHaveValue(optionLabel('2'));
    expect(tid(KEY)).toHaveAttribute('readonly');
    await act(async () => { await Promise.resolve(); });
    expect(commits).toHaveLength(0);
  });

  it('is not shown for a vendor that is linked', () => {
    const doc = { header: { vendor: { state: 'linked', id: 'V1', name: 'Existing SL', candidates: [], details: { name: 'Existing SL', taxId: 'B81639719' } } }, validation: { missing: [] } };
    render(<InvoiceInboxReviewVendor document={doc} missing={missingSet(doc)} readOnly={false} apiBaseUrl={API} />);
    expect(maybe(KEY)).toBeNull();
    expect(maybe(`${KEY}-field`)).toBeNull();
  });

  describe('a country pick', () => {
    it('sends the country alone, whatever the country: the key is never written by the SPA', async () => {
      countries = [{ id: 'ES', label: 'España' }, { id: 'FR', label: 'Francia' }, { id: 'AR', label: 'Argentina' }];
      mount({ countryName: 'ES' });
      await pickCountry('FR');
      await waitFor(() => expect(saved()).toEqual([{ key: 'vendor:field:location', fields: { countryName: 'FR' } }]));
      await pickCountry('AR');
      await waitFor(() => expect(commits).toHaveLength(2));
      await pickCountry('ES');
      await waitFor(() => expect(commits).toHaveLength(3));
      expect(saved().map((c) => c.key)).toEqual(['vendor:field:location', 'vendor:field:location', 'vendor:field:location']);
      expect(keySaves()).toEqual([]);
    });

    it('leaves the select on the key it had until the server answers', async () => {
      mount({ taxIdKey: '3', countryName: 'ES' });
      await pickCountry('FR');
      await waitFor(() => expect(commits).toHaveLength(1));
      expect(trigger()).toHaveAttribute('data-value', '3');
    });

    it('the key the person picked survives a later country pick (nothing is written over it)', async () => {
      mount();
      await pickKey('3');
      await waitFor(() => expect(keySaves()).toEqual([{ taxIdKey: '3' }]));
      await pickCountry('FR');
      await waitFor(() => expect(saved().some((c) => c.key === 'vendor:field:location')).toBe(true));
      await act(async () => { await Promise.resolve(); });
      expect(keySaves()).toEqual([{ taxIdKey: '3' }]);
      expect(trigger()).toHaveAttribute('data-value', '3');
    });
  });

  describe('the hint', () => {
    it('shows with key 1 when the tax id fits no Spanish shape, and says so with its localized text', async () => {
      mount({ taxId: 'FR64443061841' });
      expect(hint()).toHaveTextContent(L('invoiceInboxReviewTaxIdKeyHint'));
      await waitFor(() => expect(countryCalls).toHaveLength(1));
    });

    it('is not shown for a Spanish NIF, a blank tax id or any other key', async () => {
      for (const extracted of [{ taxId: 'B81639719' }, { taxId: '' }, { taxId: 'FR64443061841', taxIdKey: '2' }, { taxId: '30-71564823-3', taxIdKey: '4' }]) {
        const { unmount } = mount(extracted);
        expect(hint()).toBeNull();
        await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
        unmount();
        countryCalls = [];
      }
    });

    it('goes away when the key is changed to another one', async () => {
      mount({ taxId: 'FR64443061841' });
      expect(hint()).not.toBeNull();
      await pickKey('2');
      await waitFor(() => expect(hint()).toBeNull());
    });

    it('follows the tax id as it is edited', async () => {
      mount({ taxId: 'B81639719' });
      expect(hint()).toBeNull();
      typeAndBlur('invoice-inbox-review-vendor-new-taxid', 'FR64443061841');
      await waitFor(() => expect(hint()).not.toBeNull());
    });

    describe('a Spanish vendor with a key that is not NIF', () => {
      const SPANISH = 'invoiceInboxReviewTaxIdKeySpanishHint';
      const VALID_CIF = 'B12345674';
      afterEach(() => { globalThis.__L = L; });

      it.each(['2', '4', '5', '6'])('key %s with a valid Spanish tax id and no country asks to check the key', async (taxIdKey) => {
        mount({ taxId: VALID_CIF, taxIdKey });
        expect(hint()).toHaveTextContent(L(SPANISH));
        await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
      });

      it.each(['1', '3', '7'])('key %s does not', async (taxIdKey) => {
        mount({ taxId: VALID_CIF, taxIdKey });
        expect(hint()).toBeNull();
        await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
      });

      it('a valid NIF, NIE and an ES-prefixed CIF count too; a wrong check digit or a foreign id does not', async () => {
        for (const [taxId, shown] of [['12345678Z', true], ['X1234567L', true], ['ESB12345674', true], ['B12345670', false], ['FR64443061841', false], ['', false]]) {
          const { unmount } = mount({ taxId, taxIdKey: '4' });
          expect(hint() !== null, taxId).toBe(shown);
          await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
          unmount();
          countryCalls = [];
        }
      });

      it('shows for Spain by name or by code, and for a printed country nobody recognises', async () => {
        for (const countryName of ['ES', 'España', 'Narnia']) {
          const { unmount } = mount({ taxId: VALID_CIF, taxIdKey: '2', countryName });
          expect(hint(), countryName).not.toBeNull();
          await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
          unmount();
          countryCalls = [];
        }
      });

      it('does not show for another country, one the browser names or one stored by its id', async () => {
        for (const countryName of ['FR', 'Francia', 'id:105', 'id:100']) {
          const { unmount } = mount({ taxId: VALID_CIF, taxIdKey: '2', countryName });
          expect(hint(), countryName).toBeNull();
          await act(async () => { await Promise.resolve(); });
          unmount();
          countryCalls = [];
        }
      });

      it('never shows two hints: the key-1 foreign-id hint is the only one with key 1, the Spanish one the only one otherwise', async () => {
        mount({ taxId: 'FR64443061841', taxIdKey: '1' });
        expect(screen.getAllByRole('status').filter((el) => el.dataset.testid === 'invoice-inbox-review-vendor-new-taxidkey-hint')).toHaveLength(1);
        expect(hint()).toHaveTextContent(L('invoiceInboxReviewTaxIdKeyHint'));
        await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
      });

      it('appears and goes away as the key is changed', async () => {
        mount({ taxId: VALID_CIF, taxIdKey: '1' });
        expect(hint()).toBeNull();
        await pickKey('4');
        await waitFor(() => expect(hint()).toHaveTextContent(L(SPANISH)));
        await pickKey('1');
        await waitFor(() => expect(hint()).toBeNull());
      });

      it.each(['en_US', 'es_ES', 'es_AR'])('reads in %s', async (locale) => {
        const text = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', `${locale}.json`), 'utf8')).genericLabels;
        globalThis.__L = (key, params = {}) => String(text[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, k) => params[k] ?? '');
        globalThis.__locale = locale;
        mount({ taxId: VALID_CIF, taxIdKey: '4' });
        expect(hint()).toHaveTextContent(text[SPANISH]);
        expect(text[SPANISH]).toBeTruthy();
        await waitFor(() => expect(countryCalls.length).toBeGreaterThan(0));
      });
    });
  });
});
