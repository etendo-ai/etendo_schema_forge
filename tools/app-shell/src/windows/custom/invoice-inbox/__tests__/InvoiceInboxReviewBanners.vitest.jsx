// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxReviewBanners.jsx
// New file justification: the blocker banners were only seen through the whole drawer (no window access, no editor);
// ETP-6843 gave them links, the "Volver a comprobar" action and per-state variants that need both controlled.
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const labels = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', 'es_ES.json'), 'utf8')).genericLabels;
const L = (key, params = {}) => String(labels[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, k) => params[k] ?? '');
globalThis.__L = L;

let mockCapabilities = {};
let mockWindowAccess = {};
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({
  useCapabilitiesSafe: () => mockCapabilities,
  useWindowAccessSafe: () => mockWindowAccess,
}));
const MENU = { Finance: 'Finanzas', 'Conversion Rates': 'Tipos de cambio', Settings: 'Configuración', 'Currency Conversion': 'Conversión de divisas' };
vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useUI: () => (key, params) => globalThis.__L(key, params),
  useMenuLabel: () => (key) => MENU[key] ?? key,
}));

import InvoiceInboxReviewBanners, { InvoiceInboxReviewRefusal } from '../InvoiceInboxReviewBanners.jsx';
import { ReviewEditorContext } from '../useInvoiceInboxReviewEditor.js';

const tid = (id) => screen.getByTestId(id);
const maybe = (id) => screen.queryByTestId(id);

const reviewOf = ({ vendor, missing = [], header = {}, status = 'PENDING_REVIEW' } = {}) => ({
  id: 'D1', status, editable: true,
  document: {
    header: { vendor: vendor ?? { state: 'linked', id: 'V1', details: { name: 'ACME' } }, duplicate: { state: 'none', invoices: [], inbox: [] }, ...header },
    lines: [], validation: { missing },
  },
});

function renderBanners(review, { editor } = {}) {
  const tree = (
    <MemoryRouter>
      <InvoiceInboxReviewBanners review={review} />
    </MemoryRouter>
  );
  return render(editor === undefined ? tree : <ReviewEditorContext.Provider value={editor}>{tree}</ReviewEditorContext.Provider>);
}

beforeEach(() => { mockCapabilities = {}; mockWindowAccess = { 116: 'full', 123: 'full' }; });

describe('exchange-rate blocker banner (ETP-6843)', () => {
  const missing = ['exchangeRate'];
  const body = () => tid('invoice-inbox-review-banner-blocker-exchangeRate-body');

  it('names the window as a link to the Conversion Rates route (flag off: Finance › Conversion Rates)', () => {
    renderBanners(reviewOf({ missing }), { editor: { recheck: vi.fn() } });
    expect(tid('invoice-inbox-review-banner-blocker-exchangeRate-title')).toHaveTextContent(L('invoiceInboxBlockerExchangeRateTitle'));
    const link = within(body()).getByTestId('invoice-inbox-conversion-rates-link');
    expect(link).toHaveTextContent('Finanzas › Tipos de cambio');
    expect(link.getAttribute('href')).toBe('/conversion-rates');
    expect(body()).toHaveTextContent(L('invoiceInboxBlockerExchangeRateBody', { path: 'Finanzas › Tipos de cambio' }));
  });

  it('flag currencyConversionV2 on: Settings › Currency Conversion', () => {
    mockCapabilities = { currencyConversionV2: true };
    renderBanners(reviewOf({ missing }), { editor: { recheck: vi.fn() } });
    expect(tid('invoice-inbox-conversion-rates-link')).toHaveTextContent('Configuración › Conversión de divisas');
  });

  it('without access to the window the path is bold text, no link', () => {
    mockWindowAccess = { 116: 'none' };
    renderBanners(reviewOf({ missing }), { editor: { recheck: vi.fn() } });
    expect(maybe('invoice-inbox-conversion-rates-link')).toBeNull();
    expect(tid('invoice-inbox-conversion-rates-link-plain')).toHaveTextContent('Finanzas › Tipos de cambio');
  });

  it('"Volver a comprobar" calls the editor recheck; a recheck that left the blocker shows the still-missing line', async () => {
    const recheck = vi.fn().mockResolvedValue(true);
    renderBanners(reviewOf({ missing }), { editor: { recheck } });
    expect(maybe('invoice-inbox-blocker-exchange-rate-recheck-still')).toBeNull();
    fireEvent.click(tid('invoice-inbox-blocker-exchange-rate-recheck'));
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('invoice-inbox-blocker-exchange-rate-recheck-still')).toHaveTextContent(L('invoiceInboxBlockerExchangeRateStillMissing'));
  });

  it('the button is disabled while checking and the previous still-missing line is cleared while it runs', async () => {
    let finish;
    const recheck = vi.fn()
      .mockResolvedValueOnce(true)
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    renderBanners(reviewOf({ missing }), { editor: { recheck } });
    fireEvent.click(tid('invoice-inbox-blocker-exchange-rate-recheck'));
    await screen.findByTestId('invoice-inbox-blocker-exchange-rate-recheck-still');
    fireEvent.click(tid('invoice-inbox-blocker-exchange-rate-recheck'));
    await waitFor(() => expect(tid('invoice-inbox-blocker-exchange-rate-recheck')).toBeDisabled());
    expect(maybe('invoice-inbox-blocker-exchange-rate-recheck-still')).toBeNull();
    await act(async () => { finish(false); });
    expect(tid('invoice-inbox-blocker-exchange-rate-recheck')).not.toBeDisabled();
    expect(maybe('invoice-inbox-blocker-exchange-rate-recheck-still')).toBeNull();
  });

  it('a recheck that failed (false) shows no still-missing line', async () => {
    const recheck = vi.fn().mockResolvedValue(false);
    renderBanners(reviewOf({ missing }), { editor: { recheck } });
    fireEvent.click(tid('invoice-inbox-blocker-exchange-rate-recheck'));
    await waitFor(() => expect(recheck).toHaveBeenCalled());
    expect(maybe('invoice-inbox-blocker-exchange-rate-recheck-still')).toBeNull();
  });

  it('a recheck that rejects does not leave the button stuck', async () => {
    const recheck = vi.fn().mockRejectedValue(new Error('boom'));
    renderBanners(reviewOf({ missing }), { editor: { recheck } });
    const click = () => fireEvent.click(tid('invoice-inbox-blocker-exchange-rate-recheck'));
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    click();
    await waitFor(() => expect(tid('invoice-inbox-blocker-exchange-rate-recheck')).not.toBeDisabled());
    process.off('unhandledRejection', unhandled);
  });

  it('with no editor (a read-only form) the text and link stay but there is no "Volver a comprobar"', () => {
    renderBanners(reviewOf({ missing }));
    expect(tid('invoice-inbox-conversion-rates-link')).toBeInTheDocument();
    expect(maybe('invoice-inbox-blocker-exchange-rate-recheck')).toBeNull();
  });

  it('a currency the tenant does not have shows its own text, with no rate link and no recheck', () => {
    renderBanners(reviewOf({ missing, header: { currencyUnavailable: 'CHF' } }), { editor: { recheck: vi.fn() } });
    expect(tid('invoice-inbox-review-banner-blocker-exchangeRate-body')).toHaveTextContent(L('invoiceInboxBlockerCurrencyUnavailableBody'));
    expect(maybe('invoice-inbox-conversion-rates-link')).toBeNull();
    expect(maybe('invoice-inbox-blocker-exchange-rate-recheck')).toBeNull();
  });

  it('a confirmed document shows no blocker banner at all', () => {
    renderBanners(reviewOf({ missing, status: 'CONFIRMED' }), { editor: { recheck: vi.fn() } });
    expect(maybe('invoice-inbox-review-banner-blocker-exchangeRate')).toBeNull();
  });
});

describe('vendorAddress blocker banner of a vendor that exists in Etendo (ETP-6843)', () => {
  const missing = ['vendorAddress'];
  const linked = (extra = {}) => ({ state: 'linked', id: 'V1', details: { name: 'ACME' }, ...extra });
  const title = () => tid('invoice-inbox-review-banner-blocker-vendorAddress-title');
  const body = () => tid('invoice-inbox-review-banner-blocker-vendorAddress-body');

  it('no address at all and nothing usable in the document: says so, links to the supplier in Contacts and offers the recheck', () => {
    renderBanners(reviewOf({ vendor: linked({ addressMissingKind: 'noLocation', addressCreatable: false }), missing }), { editor: { recheck: vi.fn() } });
    expect(title()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressTitle'));
    expect(body()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressNoDocumentBody'));
    const link = within(body()).getByTestId('invoice-inbox-vendor-contact-link');
    expect(link).toHaveTextContent(L('invoiceInboxBlockerVendorAddressOpenContact'));
    expect(link.getAttribute('href')).toBe('/contacts/V1');
    expect(tid('invoice-inbox-blocker-vendor-address-recheck')).toHaveTextContent(L('invoiceInboxBlockerRecheck'));
  });

  it('an older answer without the verdict falls back to the same banner', () => {
    renderBanners(reviewOf({ vendor: linked(), missing }), { editor: { recheck: vi.fn() } });
    expect(body()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressNoDocumentBody'));
  });

  it('addresses but none is a billing one: its own title and body, the same link and recheck', () => {
    renderBanners(reviewOf({ vendor: linked({ addressMissingKind: 'notBillTo', addressCreatable: false }), missing }), { editor: { recheck: vi.fn() } });
    expect(title()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressNotBillToTitle'));
    expect(body()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressNotBillToBody'));
    expect(tid('invoice-inbox-vendor-contact-link').getAttribute('href')).toBe('/contacts/V1');
    expect(tid('invoice-inbox-blocker-vendor-address-recheck')).toBeInTheDocument();
  });

  it('the document printed a creatable address but it is incomplete: "incomplete address" banner, nothing to link to, no recheck', () => {
    renderBanners(reviewOf({ vendor: linked({ addressMissingKind: 'noLocation', addressCreatable: true, addressDraft: { address: 'Calle 1' } }), missing }), { editor: { recheck: vi.fn() } });
    expect(title()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressIncompleteLinkedTitle'));
    expect(body()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressIncompleteBody'));
    expect(maybe('invoice-inbox-vendor-contact-link')).toBeNull();
    expect(maybe('invoice-inbox-blocker-vendor-address-recheck')).toBeNull();
  });

  it('a creatable address that is complete raises no blocker: nothing shows', () => {
    renderBanners(reviewOf({ vendor: linked({ addressMissingKind: 'noLocation', addressCreatable: true, addressDraft: { address: 'Calle 1', city: 'Zaragoza', postalCode: '50004' } }), missing: [] }), { editor: { recheck: vi.fn() } });
    expect(maybe('invoice-inbox-review-banner-blocker-vendorAddress')).toBeNull();
  });

  it('a NEW vendor keeps its own incomplete-address wording, without links or recheck', () => {
    renderBanners(reviewOf({ vendor: { state: 'new', candidates: [], extracted: { name: 'Nuevo SL' } }, missing }), { editor: { recheck: vi.fn() } });
    expect(title()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressIncompleteTitle'));
    expect(body()).toHaveTextContent(L('invoiceInboxBlockerVendorAddressIncompleteBody'));
    expect(maybe('invoice-inbox-vendor-contact-link')).toBeNull();
    expect(maybe('invoice-inbox-blocker-vendor-address-recheck')).toBeNull();
  });

  it('without access to Contacts there is no link, but the recheck stays', () => {
    mockWindowAccess = { 116: 'full' };
    renderBanners(reviewOf({ vendor: linked({ addressMissingKind: 'noLocation' }), missing }), { editor: { recheck: vi.fn() } });
    expect(maybe('invoice-inbox-vendor-contact-link')).toBeNull();
    expect(tid('invoice-inbox-blocker-vendor-address-recheck')).toBeInTheDocument();
  });

  it('a linked vendor with no id shows no link (nothing to open)', () => {
    renderBanners(reviewOf({ vendor: { state: 'linked', details: { name: 'ACME' } }, missing }), { editor: { recheck: vi.fn() } });
    expect(maybe('invoice-inbox-vendor-contact-link')).toBeNull();
  });

  it('with no editor (a read-only form) only the link shows: no recheck button', () => {
    renderBanners(reviewOf({ vendor: linked({ addressMissingKind: 'notBillTo' }), missing }));
    expect(tid('invoice-inbox-vendor-contact-link')).toBeInTheDocument();
    expect(maybe('invoice-inbox-blocker-vendor-address-recheck')).toBeNull();
  });

  it('a recheck that leaves the address missing says so with the vendor wording, not the exchange-rate one', async () => {
    const recheck = vi.fn().mockResolvedValue(true);
    renderBanners(reviewOf({ vendor: linked({ addressMissingKind: 'noLocation' }), missing }), { editor: { recheck } });
    fireEvent.click(tid('invoice-inbox-blocker-vendor-address-recheck'));
    expect(await screen.findByTestId('invoice-inbox-blocker-vendor-address-recheck-still')).toHaveTextContent(L('invoiceInboxBlockerVendorAddressStillMissing'));
    expect(maybe('invoice-inbox-blocker-exchange-rate-recheck-still')).toBeNull();
  });
});

describe('addressTooLong blocker banner (ETP-6843, CP-30b)', () => {
  const missing = ['addressTooLong'];

  it('a new vendor with an overflowing address text: its own title and body, no link and no recheck', () => {
    renderBanners(reviewOf({ vendor: { state: 'new', extracted: { address: 'x'.repeat(68) } }, missing }), { editor: { recheck: vi.fn() } });
    expect(tid('invoice-inbox-review-banner-blocker-addressTooLong-title')).toHaveTextContent(L('invoiceInboxBlockerAddressTooLongTitle'));
    expect(tid('invoice-inbox-review-banner-blocker-addressTooLong-body')).toHaveTextContent(L('invoiceInboxBlockerAddressTooLongBody'));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a linked vendor whose address is created shows the same banner', () => {
    renderBanners(reviewOf({ vendor: { state: 'linked', id: 'V1', addressCreatable: true, addressDraft: { address: 'x'.repeat(68) } }, missing }));
    expect(tid('invoice-inbox-review-banner-blocker-addressTooLong-title')).toHaveTextContent(L('invoiceInboxBlockerAddressTooLongTitle'));
  });

  it('no banner when nothing overflows', () => {
    renderBanners(reviewOf({ vendor: { state: 'new', extracted: { address: 'Calle' } }, missing: [] }));
    expect(maybe('invoice-inbox-review-banner-blocker-addressTooLong')).toBeNull();
  });
});

describe('InvoiceInboxReviewRefusal (ETP-6843)', () => {
  const renderRefusal = (props) => render(<MemoryRouter><InvoiceInboxReviewRefusal onDismiss={vi.fn()} {...props} /></MemoryRouter>);

  it('the exchange-rate refusal names where to add it, as a link with access', () => {
    renderRefusal({ refusalKey: 'invoiceInboxConfirmErrorExchangeRate' });
    const link = tid('invoice-inbox-refusal-conversion-rates-link');
    expect(link).toHaveTextContent('Finanzas › Tipos de cambio');
    expect(link.getAttribute('href')).toBe('/conversion-rates');
    expect(tid('invoice-inbox-review-refusal')).toHaveTextContent(L('invoiceInboxConfirmErrorExchangeRate', { path: 'Finanzas › Tipos de cambio' }));
  });

  it('flag on and no access: Settings path as plain text', () => {
    mockCapabilities = { currencyConversionV2: true };
    mockWindowAccess = {};
    renderRefusal({ refusalKey: 'invoiceInboxConfirmErrorExchangeRate' });
    expect(maybe('invoice-inbox-refusal-conversion-rates-link')).toBeNull();
    expect(tid('invoice-inbox-refusal-conversion-rates-link-plain')).toHaveTextContent('Configuración › Conversión de divisas');
  });

  it.each([
    'invoiceInboxConfirmErrorDuplicate',
    'invoiceInboxConfirmErrorVendorAddress',
    'invoiceInboxConfirmErrorVendorAddressNotBillTo',
    'invoiceInboxConfirmErrorQuota',
  ])('%s has no placeholder: plain text, no link', (refusalKey) => {
    renderRefusal({ refusalKey });
    expect(tid('invoice-inbox-review-refusal')).toHaveTextContent(L(refusalKey));
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('the incomplete address of a LINKED vendor lists the fields it still needs', () => {
    renderRefusal({ refusalKey: 'invoiceInboxConfirmErrorVendorAddressIncompleteLinked', fields: ['city', 'postalCode'], require: 'all' });
    const text = tid('invoice-inbox-review-refusal').textContent;
    expect(text).toContain('La dirección que se creará en el proveedor está incompleta');
    expect(text).not.toContain('{fields}');
    expect(text.length).toBeGreaterThan(L('invoiceInboxConfirmErrorVendorAddressIncompleteLinked').length);
  });

  it('the address-too-long refusal lists the offending fields as labels from {field, max} objects, never the internal names', () => {
    renderRefusal({
      refusalKey: 'invoiceInboxConfirmErrorVendorAddressTooLong',
      fields: [{ field: 'address', max: 60 }, { field: 'buildingName', max: 35 }, { field: 'secretColumn', max: 1 }],
    });
    const text = tid('invoice-inbox-review-refusal').textContent;
    expect(text).toContain('La dirección del proveedor tiene textos demasiado largos: Calle, Nombre del edificio.');
    expect(text).not.toMatch(/secretColumn|\{fields\}|buildingName/);
  });

  it('the address-too-long refusal with no fields leaves a clean sentence (no placeholder left over)', () => {
    renderRefusal({ refusalKey: 'invoiceInboxConfirmErrorVendorAddressTooLong' });
    expect(tid('invoice-inbox-review-refusal').textContent).not.toContain('{fields}');
    expect(tid('invoice-inbox-review-refusal')).toHaveTextContent('La dirección del proveedor tiene textos demasiado largos.');
  });

  it('dismisses', () => {
    const onDismiss = vi.fn();
    render(<MemoryRouter><InvoiceInboxReviewRefusal refusalKey="invoiceInboxConfirmErrorDuplicate" onDismiss={onDismiss} /></MemoryRouter>);
    fireEvent.click(tid('invoice-inbox-review-refusal-dismiss'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
