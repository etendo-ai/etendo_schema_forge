// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxCells.jsx
// @covers tools/app-shell/src/components/ui/truncated-text.jsx
// New file justification: InvoiceInboxPage.vitest.jsx renders the cells through a mocked DataTable and
// an i18n stub that returns keys; these tests need the real Radix tooltip and the real locale texts.
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Fixtures first: vi.mock factories run before imports.
const { clipState } = vi.hoisted(() => ({ clipState: { clipped: true } }));

import {
  DocumentCell, documentFileKind, InvoiceDateCell, NumberCell, StatusCell, VendorCell, TotalCell, formatReceived, UploadDateCell, formatPurgeDay, DISCARD_PURGE_DAYS,
} from '../InvoiceInboxCells.jsx';

const localeDir = join(process.cwd(), 'src', 'locales');
const labels = (l) => JSON.parse(readFileSync(join(localeDir, `${l}.json`), 'utf8')).genericLabels;
const EN = labels('en_US');
const ES = labels('es_ES');

/** `ui()` over the real locale files, with `{{x}}` / `{x}` interpolation. */
const makeUi = (dict) => (key, params) => String(dict[key] ?? key)
  .replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, p) => params?.[p] ?? '');

function stubMetrics() {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true, get() { return clipState.clipped ? 500 : 50; },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get() { return 100; },
  });
}

beforeEach(() => {
  clipState.clipped = true;
  stubMetrics();
});
afterEach(() => {
  delete HTMLElement.prototype.scrollWidth;
  delete HTMLElement.prototype.clientWidth;
});

const uiEs = makeUi(ES);
const uiEn = makeUi(EN);

describe('StatusCell — reason line per error code', () => {
  it.each([
    ['UNREADABLE', 'invoiceInboxErrorUnreadable'],
    ['SERVICE_FAILURE', 'invoiceInboxErrorServiceFailure'],
    ['FOREIGN_RECEIVER', 'invoiceInboxErrorForeignReceiver'],
    ['MISSING_FIELDS', 'invoiceInboxErrorMissingFields'],
    ['REFERENCE_TOO_LONG', 'invoiceInboxErrorReferenceTooLong'],
    ['CONFIRM_FAILED', 'invoiceInboxErrorConfirmFailed'],
    ['SOMETHING_NEW', 'invoiceInboxErrorUnknown'],
    [undefined, 'invoiceInboxErrorUnknown'],
    ['', 'invoiceInboxErrorUnknown'],
  ])('ERROR %s shows %s', (errorCode, key) => {
    const row = { id: 'e1', status: 'ERROR', errorCode };
    render(<StatusCell row={row} ui={uiEn} locale="en_US" />);
    expect(screen.getByTestId('invoice-inbox-status-reason-e1')).toHaveTextContent(EN[key]);
  });

  it('FOREIGN_RECEIVER reads "La factura no está emitida a tu empresa" in es_ES', () => {
    const row = { id: 'e1', status: 'ERROR', errorCode: 'FOREIGN_RECEIVER' };
    render(<StatusCell row={row} ui={uiEs} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-status-reason-e1')).toHaveTextContent('La factura no está emitida a tu empresa');
  });

  it('the reason opens a tooltip with the full text on hover/focus when it is clipped', () => {
    const row = { id: 'e1', status: 'ERROR', errorCode: 'UNREADABLE' };
    render(<StatusCell row={row} ui={uiEn} locale="en_US" />);
    const reason = screen.getByTestId('invoice-inbox-status-reason-e1');
    expect(screen.queryByTestId('invoice-inbox-status-reason-e1-tooltip')).toBeNull();
    fireEvent.pointerMove(reason);
    fireEvent.focus(reason);
    expect(screen.getByTestId('invoice-inbox-status-reason-e1-tooltip')).toHaveTextContent(EN.invoiceInboxErrorUnreadable);
    expect(reason).toHaveAttribute('aria-describedby');
  });

  it('opens on pointer move over the clipped reason too', () => {
    const row = { id: 'e1', status: 'ERROR', errorCode: 'UNREADABLE' };
    render(<StatusCell row={row} ui={uiEn} locale="en_US" />);
    const reason = screen.getByTestId('invoice-inbox-status-reason-e1');
    fireEvent.pointerMove(reason);
    fireEvent.focus(reason);
    expect(screen.getByTestId('invoice-inbox-status-reason-e1-tooltip')).toBeInTheDocument();
  });

  it('does not open the tooltip when the reason is not clipped', () => {
    clipState.clipped = false;
    const row = { id: 'e1', status: 'ERROR', errorCode: 'UNREADABLE' };
    render(<StatusCell row={row} ui={uiEn} locale="en_US" />);
    const reason = screen.getByTestId('invoice-inbox-status-reason-e1');
    fireEvent.pointerMove(reason);
    fireEvent.focus(reason);
    expect(screen.queryByTestId('invoice-inbox-status-reason-e1-tooltip')).toBeNull();
    expect(reason).not.toHaveAttribute('aria-describedby');
  });

  it('the reason is NOT a tab stop (ETP-6361: one Tab less before the row buttons) but stays in the DOM text and keeps its hover tooltip', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<StatusCell row={{ id: 'e1', status: 'ERROR', errorCode: 'UNREADABLE' }} ui={uiEn} locale="en_US" />);
    const reason = screen.getByTestId('invoice-inbox-status-reason-e1');
    expect(reason).not.toHaveAttribute('tabindex');
    expect(reason).toHaveTextContent(EN.invoiceInboxErrorUnreadable);
    await userEvent.setup().tab();
    expect(reason).not.toHaveFocus();
  });

  it('other clipped cell texts (file name of a PROCESSING row, vendor) stay tab stops', () => {
    render(<VendorCell row={{ id: 'v1', status: 'READY', extractedName: 'ACME SL', extractedTaxID: 'B123' }} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-name-v1')).toHaveAttribute('tabindex', '0');
  });

  it('CONFIRMED with an invoice shows "{doc} · Completada" in es_ES', () => {
    const row = { id: 'c1', status: 'CONFIRMED', 'invoice$_identifier': 'FAC-77' };
    render(<StatusCell row={row} ui={uiEs} locale="es_ES" />);
    const reason = screen.getByTestId('invoice-inbox-status-reason-c1');
    expect(reason).toHaveTextContent('FAC-77');
    expect(reason).toHaveTextContent('Completada');
    expect(reason).toHaveTextContent(/^FAC-77 · /);
  });

  it('CONFIRMED prefers the plain document number over the DAL identifier ("no - date - amount")', () => {
    const row = { id: 'c1', status: 'CONFIRMED', 'invoice$documentNo': '10000007', 'invoice$_identifier': '10000007 - 2026-08-10 - 121.00' };
    render(<StatusCell row={row} ui={uiEs} locale="es_ES" />);
    const reason = screen.getByTestId('invoice-inbox-status-reason-c1');
    expect(reason).toHaveTextContent(/^10000007 · Completada$/);
    expect(reason).not.toHaveTextContent('2026-08-10');
  });

  it('CONFIRMED falls back to the identifier when documentNo is empty', () => {
    const row = { id: 'c1', status: 'CONFIRMED', 'invoice$documentNo': '', 'invoice$_identifier': 'FAC-77' };
    render(<StatusCell row={row} ui={uiEs} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-status-reason-c1')).toHaveTextContent(/^FAC-77 · /);
  });

  it('CONFIRMED with only documentNo (no identifier) still shows the line', () => {
    render(<StatusCell row={{ id: 'c1', status: 'CONFIRMED', 'invoice$documentNo': '55' }} ui={uiEs} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-status-reason-c1')).toHaveTextContent(/^55 · /);
  });

  it('CONFIRMED without an invoice identifier shows no reason line', () => {
    render(<StatusCell row={{ id: 'c1', status: 'CONFIRMED' }} ui={uiEn} locale="en_US" />);
    expect(screen.queryByTestId('invoice-inbox-status-reason-c1')).toBeNull();
  });

  it.each(['PENDING_REVIEW', 'READY', 'PROCESSING'])('%s shows no reason line', (status) => {
    render(<StatusCell row={{ id: 'x1', status, errorCode: 'UNREADABLE', 'invoice$_identifier': 'F-1' }} ui={uiEn} locale="en_US" />);
    expect(screen.queryByTestId('invoice-inbox-status-reason-x1')).toBeNull();
  });

  it('the status wrapper may shrink: it is no longer whitespace-nowrap', () => {
    render(<StatusCell row={{ id: 'e1', status: 'ERROR', errorCode: 'UNREADABLE' }} ui={uiEn} locale="en_US" />);
    const wrapper = screen.getByTestId('invoice-inbox-status-e1');
    expect(wrapper.className).not.toContain('whitespace-nowrap');
    expect(wrapper.className).toContain('min-w-0');
  });

  it('DISCARDED shows "Se eliminará el {date}" (discard date + 90 days) with its own test id', () => {
    const row = { id: 'd1', status: 'DISCARDED', discardedAt: '2026-08-10T09:30:00Z' };
    render(<StatusCell row={row} ui={uiEs} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-discarded-at-d1')).toHaveTextContent(/^Se eliminará el 08\/11\/2026$/);
    expect(screen.queryByTestId('invoice-inbox-status-reason-d1')).toBeNull();
  });

  it('DISCARDED without a discardedAt shows no date line', () => {
    render(<StatusCell row={{ id: 'd1', status: 'DISCARDED' }} ui={uiEs} locale="es_ES" />);
    expect(screen.queryByTestId('invoice-inbox-discarded-at-d1')).toBeNull();
  });
});

describe('DocumentCell — file name', () => {
  const row = { id: 'f1', status: 'READY', fileName: 'a-very-long-supplier-invoice-name.pdf', source: 'UPLOAD' };

  it('has a testid, no native title, and a tooltip with the full name when clipped', () => {
    render(<DocumentCell row={row} ui={uiEn} locale="en_US" />);
    const name = screen.getByTestId('invoice-inbox-file-name-f1');
    expect(name).toHaveTextContent(row.fileName);
    expect(name).not.toHaveAttribute('title');
    expect(name).toHaveAttribute('tabindex', '0');
    act(() => name.focus());
    expect(screen.getByTestId('invoice-inbox-file-name-f1-tooltip')).toHaveTextContent(row.fileName);
  });

  it('shows no tooltip for a name that fits', () => {
    clipState.clipped = false;
    render(<DocumentCell row={row} ui={uiEn} locale="en_US" />);
    act(() => screen.getByTestId('invoice-inbox-file-name-f1').focus());
    expect(screen.queryByTestId('invoice-inbox-file-name-f1-tooltip')).toBeNull();
  });

  it('focusing or hovering the name never selects the row (no click handler, no checkbox)', () => {
    const onClick = vi.fn();
    render(<div onClick={onClick}><DocumentCell row={row} ui={uiEn} locale="en_US" /></div>);
    const name = screen.getByTestId('invoice-inbox-file-name-f1');
    act(() => name.focus());
    fireEvent.pointerMove(name);
    fireEvent.mouseEnter(name);
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('a checkbox rendered beside the cell still selects on click', () => {
    const onChange = vi.fn();
    render(
      <div>
        <input type="checkbox" data-testid="check" onChange={onChange} />
        <DocumentCell row={row} ui={uiEn} locale="en_US" />
      </div>,
    );
    act(() => screen.getByTestId('invoice-inbox-file-name-f1').focus());
    fireEvent.click(screen.getByTestId('check'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('VendorCell — name and tax id', () => {
  it('linked vendor: name + businessPartner$taxID + link icon, both truncated with tooltips', () => {
    const row = {
      id: 'v1', status: 'READY', businessPartner: 'bp1',
      'businessPartner$_identifier': 'ACME SL', 'businessPartner$taxID': 'B1234',
    };
    render(<VendorCell row={row} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-name-v1')).toHaveTextContent('ACME SL');
    expect(screen.getByTestId('invoice-inbox-vendor-tax-id-v1')).toHaveTextContent('B1234');
    expect(screen.getByTestId('Link2__85f13c')).toBeInTheDocument();
    act(() => screen.getByTestId('invoice-inbox-vendor-name-v1').focus());
    expect(screen.getByTestId('invoice-inbox-vendor-name-v1-tooltip')).toHaveTextContent('ACME SL');
    act(() => screen.getByTestId('invoice-inbox-vendor-tax-id-v1').focus());
    expect(screen.getByTestId('invoice-inbox-vendor-tax-id-v1-tooltip')).toHaveTextContent('B1234');
  });

  it('extracted vendor: extractedName + extractedTaxID and NO link icon', () => {
    const row = { id: 'v2', status: 'PENDING_REVIEW', extractedName: 'Extracted SL', extractedTaxID: 'X999' };
    render(<VendorCell row={row} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-name-v2')).toHaveTextContent('Extracted SL');
    expect(screen.getByTestId('invoice-inbox-vendor-tax-id-v2')).toHaveTextContent('X999');
    expect(screen.queryByTestId('Link2__85f13c')).toBeNull();
  });

  it('a vendor without tax id renders the name only', () => {
    render(<VendorCell row={{ id: 'v3', status: 'READY', extractedName: 'Only Name' }} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-name-v3')).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-inbox-vendor-tax-id-v3')).toBeNull();
  });

  it('no vendor data shows the muted placeholder, not a truncated text', () => {
    render(<VendorCell row={{ id: 'v4', status: 'READY' }} ui={uiEn} />);
    expect(screen.getByText(EN.invoiceInboxVendorNoData)).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-inbox-vendor-name-v4')).toBeNull();
  });
});

describe('VendorCell — the vendor line by match state (ETP-6361, the design\'s three variants)', () => {
  const extracted = (over) => ({ id: 'x', status: 'PENDING_REVIEW', extractedName: 'Nueva SL', extractedTaxID: 'B777', ...over });

  it('a NEW vendor shows the user-plus icon and "Proveedor nuevo" in blue, instead of the tax id', () => {
    render(<VendorCell row={extracted({ vendorState: 'new' })} ui={uiEs} />);
    const line = screen.getByTestId('invoice-inbox-vendor-new-x');
    expect(line).toHaveTextContent('Proveedor nuevo');
    expect(line.className).toMatch(/text-\[#2F55E8\]/);
    expect(screen.getByTestId('UserPlus__85f13c')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByTestId('invoice-inbox-vendor-tax-id-x')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-vendor-name-x')).toHaveTextContent('Nueva SL');
  });

  it('an AMBIGUOUS vendor shows the magnifier and "N Coincidencias" in red, singular for one', () => {
    const { unmount } = render(<VendorCell row={extracted({ vendorState: 'ambiguous', vendorCandidates: 3 })} ui={uiEs} />);
    const line = screen.getByTestId('invoice-inbox-vendor-ambiguous-x');
    expect(line).toHaveTextContent('3 Coincidencias');
    expect(line.className).toMatch(/text-\[#D50B3E\]/);
    expect(screen.getByTestId('Search__85f13c')).toHaveAttribute('aria-hidden', 'true');
    unmount();
    render(<VendorCell row={extracted({ vendorState: 'ambiguous', vendorCandidates: 1 })} ui={uiEs} />);
    expect(screen.getByTestId('invoice-inbox-vendor-ambiguous-x')).toHaveTextContent(/^1 Coincidencia$/);
  });

  it('a count that reached the matcher cap reads "10+ Coincidencias" / "10+ matches" (there may be more)', () => {
    const row = extracted({ vendorState: 'ambiguous', vendorCandidates: 10, vendorCandidatesCapped: true });
    const { unmount } = render(<VendorCell row={row} ui={uiEs} />);
    expect(screen.getByTestId('invoice-inbox-vendor-ambiguous-x')).toHaveTextContent(/^10\+ Coincidencias$/);
    unmount();
    render(<VendorCell row={row} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-ambiguous-x')).toHaveTextContent(/^10\+ matches$/);
  });

  it('an explicitly uncapped count (or no flag) keeps the plain number', () => {
    render(<VendorCell row={extracted({ vendorState: 'ambiguous', vendorCandidates: 9, vendorCandidatesCapped: false })} ui={uiEs} />);
    expect(screen.getByTestId('invoice-inbox-vendor-ambiguous-x')).toHaveTextContent(/^9 Coincidencias$/);
  });

  it('the texts are translated (English: "New vendor", "3 matches", "1 match")', () => {
    const { unmount } = render(<VendorCell row={extracted({ vendorState: 'new' })} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-new-x')).toHaveTextContent('New vendor');
    unmount();
    const second = render(<VendorCell row={extracted({ vendorState: 'ambiguous', vendorCandidates: 3 })} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-ambiguous-x')).toHaveTextContent('3 matches');
    second.unmount();
    render(<VendorCell row={extracted({ vendorState: 'ambiguous', vendorCandidates: 1 })} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-vendor-ambiguous-x')).toHaveTextContent(/^1 match$/);
  });

  it('a linked row (partner stored) keeps the link icon and the tax id, whatever the state says', () => {
    const row = { id: 'x', status: 'PENDING_REVIEW', businessPartner: 'bp1', 'businessPartner$_identifier': 'ACME', 'businessPartner$taxID': 'B1', vendorState: 'linked' };
    render(<VendorCell row={row} ui={uiEs} />);
    expect(screen.getByTestId('Link2__85f13c')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-vendor-tax-id-x')).toHaveTextContent('B1');
    expect(screen.queryByTestId('invoice-inbox-vendor-new-x')).toBeNull();
  });

  it('no state (confirmed without a stored partner, state unknowable), none, or an ambiguous with no count: the tax id only, never "Proveedor nuevo"', () => {
    for (const over of [{ status: 'CONFIRMED' }, { vendorState: 'none' }, { vendorState: 'ambiguous', vendorCandidates: 0 }, { vendorState: 'ambiguous' }]) {
      const { unmount } = render(<VendorCell row={extracted(over)} ui={uiEs} />);
      expect(screen.getByTestId('invoice-inbox-vendor-tax-id-x')).toHaveTextContent('B777');
      expect(screen.queryByTestId('invoice-inbox-vendor-new-x')).toBeNull();
      expect(screen.queryByTestId('invoice-inbox-vendor-ambiguous-x')).toBeNull();
      expect(screen.queryByTestId('Link2__85f13c')).toBeNull();
      unmount();
    }
  });

  it('a DISCARDED row never shows the badges: new and ambiguous fall back to the tax id only, no link icon', () => {
    for (const over of [{ vendorState: 'new' }, { vendorState: 'ambiguous', vendorCandidates: 3 }]) {
      const { unmount } = render(<VendorCell row={extracted({ status: 'DISCARDED', ...over })} ui={uiEs} />);
      expect(screen.getByTestId('invoice-inbox-vendor-tax-id-x')).toHaveTextContent('B777');
      expect(screen.queryByTestId('invoice-inbox-vendor-new-x')).toBeNull();
      expect(screen.queryByTestId('invoice-inbox-vendor-ambiguous-x')).toBeNull();
      expect(screen.queryByTestId('Link2__85f13c')).toBeNull();
      unmount();
    }
  });

  it('a DISCARDED linked row keeps the link icon and the tax id', () => {
    const row = { id: 'x', status: 'DISCARDED', businessPartner: 'bp1', 'businessPartner$_identifier': 'ACME', 'businessPartner$taxID': 'B1', vendorState: 'linked' };
    render(<VendorCell row={row} ui={uiEs} />);
    expect(screen.getByTestId('Link2__85f13c')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-vendor-tax-id-x')).toHaveTextContent('B1');
  });

  it('a new vendor without a read name still shows "Sin datos" (no name, no line)', () => {
    render(<VendorCell row={{ id: 'x', status: 'PENDING_REVIEW', vendorState: 'new' }} ui={uiEs} />);
    expect(screen.getByText(ES.invoiceInboxVendorNoData)).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-inbox-vendor-new-x')).toBeNull();
  });

  it('a PROCESSING row is still the placeholder, whatever the state', () => {
    render(<VendorCell row={{ id: 'x', status: 'PROCESSING', vendorState: 'new' }} ui={uiEs} />);
    expect(screen.queryByTestId('invoice-inbox-vendor-new-x')).toBeNull();
  });
});

describe('NumberCell — duplicate icon', () => {
  it('keeps its title and aria-label', () => {
    const row = { id: 'n1', status: 'READY', orderReference: 'F-1', duplicateOfInvoice: 'i1', 'duplicateOfInvoice$_identifier': 'INV-9' };
    render(<NumberCell row={row} ui={uiEn} />);
    const icon = screen.getByTestId('invoice-inbox-duplicate-n1');
    expect(icon).toHaveAttribute('title', expect.stringContaining('INV-9'));
    expect(icon).toHaveAttribute('aria-label', expect.stringContaining('INV-9'));
    expect(within(icon).queryByRole('tooltip')).toBeNull();
  });

  it('the duplicate tooltip and aria-label use the plain document number, not the identifier', () => {
    const row = {
      id: 'n1', status: 'READY', orderReference: 'F-1', duplicateOfInvoice: 'i1',
      'duplicateOfInvoice$documentNo': '10000003', 'duplicateOfInvoice$_identifier': '10000003 - 2026-08-01 - 99.00',
    };
    render(<NumberCell row={row} ui={uiEn} />);
    const icon = screen.getByTestId('invoice-inbox-duplicate-n1');
    expect(icon).toHaveAttribute('title', expect.stringContaining('10000003'));
    expect(icon.getAttribute('title')).not.toContain('2026-08-01');
    expect(icon.getAttribute('aria-label')).not.toContain('2026-08-01');
  });

  it('the duplicate label falls back to the identifier when the document number is empty', () => {
    const row = { id: 'n1', status: 'READY', orderReference: 'F-1', duplicateOfInvoice: 'i1', 'duplicateOfInvoice$documentNo': '', 'duplicateOfInvoice$_identifier': 'INV-9' };
    render(<NumberCell row={row} ui={uiEn} />);
    expect(screen.getByTestId('invoice-inbox-duplicate-n1')).toHaveAttribute('title', expect.stringContaining('INV-9'));
  });

  it('no duplicate icon on a settled row even with a document number', () => {
    render(<NumberCell row={{ id: 'n1', status: 'CONFIRMED', orderReference: 'F-1', duplicateOfInvoice: 'i1', 'duplicateOfInvoice$documentNo': '1' }} ui={uiEn} />);
    expect(screen.queryByTestId('invoice-inbox-duplicate-n1')).toBeNull();
  });
});

describe('documentFileKind / document icon by file type (ETP-6361, the design)', () => {
  const kindOf = (fileName, extra = {}) => documentFileKind({ fileName, ...extra });

  it('decides by the file-name extension, case-insensitively', () => {
    expect(kindOf('factura.pdf')).toBe('pdf');
    expect(kindOf('FACTURA.PDF')).toBe('pdf');
    expect(kindOf('ticket.jpg')).toBe('image');
    expect(kindOf('ticket.JPEG')).toBe('image');
    expect(kindOf('scan.png')).toBe('image');
    expect(kindOf('notes.txt')).toBe('generic');
    expect(kindOf('no-extension')).toBe('generic');
    expect(kindOf(undefined)).toBe('generic');
  });

  it('falls back to the content type only when the name says nothing', () => {
    expect(kindOf('upload', { mimeType: 'application/pdf' })).toBe('pdf');
    expect(kindOf('upload', { contentType: 'image/png' })).toBe('image');
    expect(kindOf('upload', { mimeType: 'text/plain' })).toBe('generic');
    expect(kindOf('a.pdf', { mimeType: 'image/png' })).toBe('pdf');
  });

  it.each([
    ['a.pdf', 'pdf'], ['a.jpg', 'image'], ['a.jpeg', 'image'], ['a.png', 'image'], ['a.xml', 'generic'],
  ])('DocumentCell draws the %s icon as "%s"', (fileName, kind) => {
    render(<DocumentCell row={{ id: 'k1', status: 'READY', fileName, source: 'UPLOAD' }} ui={uiEn} />);
    const icon = within(screen.getByTestId('invoice-inbox-document-k1')).getByTestId('FileIcon__85f13c');
    expect(icon).toHaveAttribute('data-file-kind', kind);
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('the icon circle has its own testid, outside the invoice-inbox-document- prefix, and is a circle', () => {
    render(<DocumentCell row={{ id: 'k1', status: 'READY', fileName: 'a.pdf', source: 'UPLOAD' }} ui={uiEn} />);
    const circle = screen.getByTestId('invoice-inbox-doctype-icon-k1');
    expect(circle.className).toMatch(/rounded-full/);
    expect(circle).toContainElement(screen.getByTestId('FileIcon__85f13c'));
    expect(screen.queryByTestId('invoice-inbox-document-icon-k1')).toBeNull();
  });

  it('the three kinds are three different glyphs', () => {
    const svgOf = (fileName) => {
      const { container, unmount } = render(<DocumentCell row={{ id: 'k2', status: 'READY', fileName, source: 'UPLOAD' }} ui={uiEn} />);
      const html = container.querySelector('[data-testid="FileIcon__85f13c"]').innerHTML;
      unmount();
      return html;
    };
    const glyphs = new Set([svgOf('a.pdf'), svgOf('a.png'), svgOf('a.xml')]);
    expect(glyphs.size).toBe(3);
  });
});

describe('DocumentCell — the file name opens the review from the keyboard (ETP-6361)', () => {
  const row = { id: 'o1', status: 'READY', fileName: 'supplier-invoice.pdf', source: 'UPLOAD' };

  it('with onOpen the name is a focusable <button type="button"> named "Open review of {name}"', () => {
    render(<DocumentCell row={row} ui={uiEn} onOpen={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Open review of supplier-invoice.pdf' });
    expect(button).toBe(screen.getByTestId('invoice-inbox-file-name-o1'));
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveTextContent('supplier-invoice.pdf');
    expect(button.className).toContain('focus-visible:ring-2');
    expect(button).not.toHaveAttribute('tabindex', '-1');
    act(() => button.focus());
    expect(button).toHaveFocus();
  });

  it('is tabbable (reachable with Tab) and click opens the row once', () => {
    const onOpen = vi.fn();
    render(<DocumentCell row={row} ui={uiEn} onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('invoice-inbox-file-name-o1'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(row);
  });

  it('Enter and Space (the native button activation) open it; the keydown is not the row click', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<DocumentCell row={row} ui={uiEn} onOpen={onOpen} />);
    await user.tab();
    expect(screen.getByTestId('invoice-inbox-file-name-o1')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('does not also fire the row click (propagation stopped): the review opens once', () => {
    const onOpen = vi.fn();
    const onRowClick = vi.fn();
    render(<div onClick={onRowClick}><DocumentCell row={row} ui={uiEn} onOpen={onOpen} /></div>);
    fireEvent.click(screen.getByTestId('invoice-inbox-file-name-o1'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('a clipped name still shows its full text in a tooltip on keyboard focus', () => {
    render(<DocumentCell row={row} ui={uiEn} onOpen={vi.fn()} />);
    act(() => screen.getByTestId('invoice-inbox-file-name-o1').focus());
    expect(screen.getByTestId('invoice-inbox-file-name-o1-tooltip')).toHaveTextContent('supplier-invoice.pdf');
  });

  it('a PROCESSING row cannot be opened: its name is plain text, not a button, even with onOpen', () => {
    const processing = { ...row, id: 'o2', status: 'PROCESSING' };
    render(<DocumentCell row={processing} ui={uiEn} onOpen={vi.fn()} />);
    const name = screen.getByTestId('invoice-inbox-file-name-o2');
    expect(name.tagName).not.toBe('BUTTON');
    expect(screen.queryByRole('button')).toBeNull();
    expect(name).toHaveTextContent('supplier-invoice.pdf');
  });

  it('without onOpen the name stays plain text', () => {
    render(<DocumentCell row={row} ui={uiEn} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the accessible name is translated (es_ES)', () => {
    render(<DocumentCell row={row} ui={uiEs} onOpen={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Abrir revisión de supplier-invoice.pdf' })).toBeInTheDocument();
  });
});

describe('DocumentCell — origin line', () => {
  const created = '2026-08-10T09:30:00Z';
  const upload = { id: 'u1', status: 'READY', fileName: 'a.pdf', source: 'UPLOAD', created };
  const email = { id: 'e1', status: 'READY', fileName: 'b.pdf', source: 'EMAIL', created };

  it('an UPLOAD row shows the manual-upload origin with its icon and NO date (the date has its own column)', () => {
    const { container } = render(<DocumentCell row={upload} ui={uiEn} locale="en_US" />);
    const source = screen.getByTestId('invoice-inbox-source-u1');
    expect(source).toHaveTextContent('Manual upload');
    expect(within(source).getByTestId('invoice-inbox-source-icon-u1')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByTestId('invoice-inbox-received-u1')).toBeNull();
    expect(container).not.toHaveTextContent('·');
  });

  it('an EMAIL row shows the translated origin and no date', () => {
    const { container } = render(<DocumentCell row={email} ui={makeUi(ES)} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-source-e1')).toHaveTextContent('Correo');
    expect(screen.queryByTestId('invoice-inbox-received-e1')).toBeNull();
    expect(container).not.toHaveTextContent('Carga manual');
  });

  it('both variants keep the same fixed-height second line, so the row height does not change', () => {
    const lineOf = (c, id) => c.container.querySelector(`[data-testid="invoice-inbox-source-${id}"]`).parentElement;
    const a = render(<DocumentCell row={upload} ui={uiEn} locale="en_US" />);
    const uploadLine = lineOf(a, 'u1');
    a.unmount();
    const b = render(<DocumentCell row={email} ui={uiEn} locale="en_US" />);
    const emailLine = lineOf(b, 'e1');
    expect(uploadLine.className).toContain('h-4');
    expect(emailLine.className).toBe(uploadLine.className);
  });
});

describe('UploadDateCell — "Fecha de carga" column (ETP-6361)', () => {
  const created = '2026-08-10T09:30:00Z';

  it('shows the day and, under it, the time', () => {
    render(<UploadDateCell row={{ id: 'u1', created }} locale="en_US" />);
    expect(screen.getByTestId('invoice-inbox-received-u1')).toHaveTextContent(/^08\/10\/2026$/);
    expect(screen.getByTestId('invoice-inbox-upload-time-u1')).toHaveTextContent(/\d{2}:\d{2}/);
  });

  it('formats the day with the locale (es_ES is day first)', () => {
    render(<UploadDateCell row={{ id: 'u1', created }} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-received-u1')).toHaveTextContent(/^10\/08\/2026$/);
  });

  it('draws the "new" bar only when the row is fresh: decorative bar plus a translated label', () => {
    const ui = (key) => key;
    const { rerender } = render(<UploadDateCell row={{ id: 'u1', created }} locale="en_US" ui={ui} />);
    expect(screen.queryByTestId('invoice-inbox-row-new-u1')).toBeNull();
    rerender(<UploadDateCell row={{ id: 'u1', created }} locale="en_US" ui={ui} fresh />);
    const bar = screen.getByTestId('invoice-inbox-row-new-u1');
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(bar.className).toMatch(/bg-primary/);
    expect(bar.className).toMatch(/w-\[3px\]/);
    expect(screen.getByText('invoiceInboxRowNew')).toHaveClass('sr-only');
  });

  it('shows a dash and no time while the date is unknown', () => {
    render(<UploadDateCell row={{ id: 'u1', created: null }} locale="en_US" />);
    expect(screen.queryByTestId('invoice-inbox-received-u1')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-upload-time-u1')).toBeNull();
    expect(document.body).toHaveTextContent('—');
  });
});

describe('formatPurgeDay / DISCARD_PURGE_DAYS (ETP-6361)', () => {
  it('the retention is 90 days', () => {
    expect(DISCARD_PURGE_DAYS).toBe(90);
  });

  it('adds 90 days to the discard date, formatted per locale (en_US month first, es_ES day first)', () => {
    expect(formatPurgeDay('2026-08-10T09:30:00Z', 'en_US')).toBe('11/08/2026');
    expect(formatPurgeDay('2026-08-10T09:30:00Z', 'es_ES')).toBe('08/11/2026');
  });

  it('honours an explicit number of days', () => {
    expect(formatPurgeDay('2026-08-10T09:30:00Z', 'es_ES', 1)).toBe('11/08/2026');
  });

  it('is empty for a missing or unreadable date', () => {
    for (const v of [null, undefined, '', 'not a date']) expect(formatPurgeDay(v, 'es_ES')).toBe('');
  });

  it('a DISCARDED row shows "Se eliminará el {date}" in es_ES and "Will be deleted on {date}" in en_US', () => {
    const row = { id: 'd1', status: 'DISCARDED', discardedAt: '2026-08-10T09:30:00Z' };
    const { unmount } = render(<StatusCell row={row} ui={makeUi(ES)} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-discarded-at-d1')).toHaveTextContent('Se eliminará el 08/11/2026');
    unmount();
    render(<StatusCell row={row} ui={uiEn} locale="en_US" />);
    expect(screen.getByTestId('invoice-inbox-discarded-at-d1')).toHaveTextContent('Will be deleted on 11/08/2026');
  });

  it('a non-DISCARDED row never shows the purge line, even with a discardedAt', () => {
    render(<StatusCell row={{ id: 'r1', status: 'READY', discardedAt: '2026-08-10T09:30:00Z' }} ui={uiEn} locale="en_US" />);
    expect(screen.queryByTestId('invoice-inbox-discarded-at-r1')).toBeNull();
  });
});

describe('TotalCell — the document currency (ETP-6051)', () => {
  const text = () => document.body.textContent.replace(/\s+/g, ' ');
  const money = (code, value) => formatCurrency(code, value).replace(/\s+/g, ' ');

  it('formats in the row currency when the row carries one (ISO string, isoCode object)', () => {
    const { unmount } = render(<TotalCell row={{ id: 't', status: 'READY', grandTotalAmount: 1234.5, currency: 'USD' }} currency="EUR" />);
    expect(text()).toBe(money('USD', 1234.5));
    expect(money('USD', 1234.5)).not.toBe(money('EUR', 1234.5));
    unmount();
    render(<TotalCell row={{ id: 't', status: 'READY', grandTotalAmount: 10, currency: { isoCode: 'GBP' } }} currency="EUR" />);
    expect(text()).toBe(money('GBP', 10));
  });

  it('reads the currency identifier when the column is an id', () => {
    render(<TotalCell row={{ id: 't', status: 'READY', grandTotalAmount: 10, currency: '100', 'currency$_identifier': 'GBP' }} currency="EUR" />);
    expect(text()).toBe(money('GBP', 10));
  });

  it('falls back to the organization currency for a row with none', () => {
    render(<TotalCell row={{ id: 't', status: 'READY', grandTotalAmount: 10 }} currency="EUR" />);
    expect(text()).toBe(money('EUR', 10));
  });

  it('a missing amount shows a dash and a PROCESSING row no amount', () => {
    const { unmount } = render(<TotalCell row={{ id: 't', status: 'READY' }} currency="EUR" />);
    expect(text()).toBe('—');
    unmount();
    render(<TotalCell row={{ id: 't', status: 'PROCESSING', grandTotalAmount: 10 }} currency="EUR" />);
    expect(text()).not.toContain('10');
  });
});

describe('PROCESSING placeholders (ETP-6361)', () => {
  it('are neutral grey skeletons (bg-muted, pulsing), never the primary tint of the shared default', () => {
    const row = { id: 'p', status: 'PROCESSING' };
    const { container } = render(<div><NumberCell row={row} ui={(k) => k} /><TotalCell row={row} currency="EUR" /></div>);
    const shimmers = container.querySelectorAll('[data-testid="Skeleton__85f13c"]');
    expect(shimmers.length).toBe(2);
    shimmers.forEach((el) => {
      expect(el.className).toMatch(/\bbg-muted\b/);
      expect(el.className).not.toMatch(/bg-primary/);
      expect(el.className).toMatch(/animate-pulse/);
    });
  });
});

describe('StatusCell — tag colours and spinner, as in the design (ETP-6361)', () => {
  const toneOf = (container) => [...container.querySelector('.status-tag').classList].find((c) => c.startsWith('status-tag--'));

  it.each([
    ['PENDING_REVIEW', 'status-tag--warning'],
    ['ERROR', 'status-tag--destructive'],
    ['PROCESSING', 'status-tag--gray'],
    ['READY', 'status-tag--blue'],
    ['CONFIRMED', 'status-tag--success'],
    ['DISCARDED', 'status-tag--gray'],
  ])('%s uses the %s tone', (status, tone) => {
    const { container } = render(<StatusCell row={{ id: 's', status }} ui={uiEn} locale="en_US" />);
    expect(toneOf(container)).toBe(tone);
  });

  it('only PROCESSING has the small spinning loader, and it stops under prefers-reduced-motion', () => {
    const { container, unmount } = render(<StatusCell row={{ id: 's', status: 'PROCESSING' }} ui={uiEn} locale="en_US" />);
    const spinner = screen.getByTestId('invoice-inbox-status-spinner-s');
    expect(spinner).toHaveAttribute('aria-hidden', 'true');
    expect(spinner.getAttribute('class')).toMatch(/animate-spin/);
    expect(spinner.getAttribute('class')).toMatch(/motion-reduce:animate-none/);
    expect(container.querySelector('.status-tag')).toHaveTextContent(/\S/);
    unmount();
    for (const status of ['PENDING_REVIEW', 'ERROR', 'READY', 'CONFIRMED', 'DISCARDED']) {
      const view = render(<StatusCell row={{ id: 'o', status }} ui={uiEn} locale="en_US" />);
      expect(screen.queryByTestId('invoice-inbox-status-spinner-o')).toBeNull();
      view.unmount();
    }
  });

  it('the created-invoice line is gray/500 text (a link that only turns blue on hover), like the design', () => {
    const row = { id: 'c1', status: 'CONFIRMED', invoice: 'I1', 'invoice$documentNo': 'FC1000140' };
    render(<MemoryRouter><StatusCell row={row} ui={uiEs} locale="es_ES" /></MemoryRouter>);
    const link = screen.getByTestId('invoice-inbox-status-reason-c1');
    expect(link.className).toMatch(/text-\[#6B7280\]/);
    expect(link.className).not.toMatch(/(^|\s)text-primary/);
  });

  it('the tag keeps the shared 24 px (no compact padding override) and the stack hangs 3 px out of the cell padding to keep the row height', () => {
    const { container } = render(<StatusCell row={{ id: 's', status: 'ERROR', errorCode: 'UNREADABLE' }} ui={uiEn} locale="en_US" />);
    expect(container.querySelector('.status-tag').getAttribute('style') ?? '').not.toMatch(/padding-(top|bottom): 2px/);
    expect(screen.getByTestId('invoice-inbox-status-s').firstElementChild.className).toMatch(/-my-\[3px\]/);
  });

  it('the sublines are 12 px / 16 px with the design letter-spacing, 2 px under the tag: red for an error, gray/500 for a discard', () => {
    const { unmount } = render(<StatusCell row={{ id: 'e', status: 'ERROR', errorCode: 'UNREADABLE' }} ui={uiEn} locale="en_US" />);
    const reason = screen.getByTestId('invoice-inbox-status-reason-e');
    expect(reason.className).toMatch(/text-\[#D50B3E\]/);
    expect(reason.className).toMatch(/text-xs/);
    expect(reason.className).toMatch(/leading-4/);
    expect(reason.className).toMatch(/tracking-\[-0\.06px\]/);
    expect(reason.className).toMatch(/mt-0\.5/);
    unmount();
    render(<StatusCell row={{ id: 'd', status: 'DISCARDED', discardedAt: '2026-08-10 09:30:00' }} ui={uiEn} locale="en_US" />);
    expect(screen.getByTestId('invoice-inbox-discarded-at-d').className).toMatch(/text-\[#6B7280\]/);
  });

  it('the PROCESSING spinner is 14 px', () => {
    render(<StatusCell row={{ id: 's', status: 'PROCESSING' }} ui={uiEn} locale="en_US" />);
    expect(screen.getByTestId('invoice-inbox-status-spinner-s').getAttribute('class')).toMatch(/h-3\.5 w-3\.5/);
  });
});

describe('missing-data dashes (ETP-6361)', () => {
  it('the invoice-date dash is the red "missing" signal, the number and total dashes are neutral muted', () => {
    const row = { id: 'm', status: 'PENDING_REVIEW' };
    render(<div><InvoiceDateCell row={row} locale="en_US" /><NumberCell row={row} ui={(k) => k} /><TotalCell row={row} currency="EUR" /></div>);
    const dashes = screen.getAllByText('—');
    expect(dashes).toHaveLength(3);
    expect(dashes[0].className).toMatch(/text-destructive/);
    expect(dashes[1].className).toMatch(/text-muted-foreground/);
    expect(dashes[2].className).toMatch(/text-muted-foreground/);
  });
});

describe('PROCESSING placeholder widths (ETP-6361)', () => {
  it('follow the design: vendor longest, number and total 110px, date 72px, pill shaped', () => {
    const row = { id: 'p', status: 'PROCESSING' };
    const { container } = render(
      <div>
        <VendorCell row={row} ui={(k) => k} />
        <NumberCell row={row} ui={(k) => k} />
        <InvoiceDateCell row={row} locale="en_US" />
        <TotalCell row={row} currency="EUR" />
      </div>,
    );
    const widths = [...container.querySelectorAll('[data-testid="Skeleton__85f13c"]')].map((el) => el.style.width);
    expect(widths).toEqual(['224px', '110px', '72px', '110px']);
    container.querySelectorAll('[data-testid="Skeleton__85f13c"]').forEach((el) => expect(el.className).toMatch(/rounded-full/));
  });
});

describe('StatusCell — CONFIRMED links to its invoice (ETP-6051)', () => {
  it('"{doc} · Completada" is a link to /purchase-invoice/{id}', () => {
    const row = { id: 'c1', status: 'CONFIRMED', invoice: 'INV-ID-1', 'invoice$documentNo': '10000007' };
    render(<MemoryRouter><StatusCell row={row} ui={uiEs} locale="es_ES" /></MemoryRouter>);
    const link = screen.getByTestId('invoice-inbox-status-reason-c1');
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', '/purchase-invoice/INV-ID-1');
    expect(link).toHaveTextContent('10000007 · Completada');
  });

  it('clicking the link does not open the review panel (the click does not reach the row)', () => {
    const onRow = vi.fn();
    const row = { id: 'c1', status: 'CONFIRMED', invoice: 'INV-ID-1', 'invoice$documentNo': '10000007' };
    render(<MemoryRouter><div onClick={onRow}><StatusCell row={row} ui={uiEs} locale="es_ES" /></div></MemoryRouter>);
    fireEvent.click(screen.getByTestId('invoice-inbox-status-reason-c1'));
    expect(onRow).not.toHaveBeenCalled();
  });

  it('without the invoice id the line is plain text, not a link', () => {
    render(<MemoryRouter><StatusCell row={{ id: 'c1', status: 'CONFIRMED', 'invoice$documentNo': '55' }} ui={uiEs} locale="es_ES" /></MemoryRouter>);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-status-reason-c1')).toHaveTextContent('55 · Completada');
  });
});

describe('row typography, as in the design (ETP-6361)', () => {
  it('the date, the file name and the total are semibold (600), not bold', () => {
    const row = { id: 'w', status: 'PENDING_REVIEW', fileName: 'factura.pdf', created: '2026-08-10 14:18:00', grandTotalAmount: 121, currency: 'EUR' };
    render(<div><UploadDateCell row={row} locale="en_US" ui={(k) => k} /><DocumentCell row={row} ui={(k) => k} /><TotalCell row={row} currency="EUR" /></div>);
    expect(screen.getByTestId('invoice-inbox-received-w').className).toMatch(/font-semibold/);
    expect(screen.getByTestId('invoice-inbox-file-name-w').className).toMatch(/font-semibold/);
    expect(screen.getByTestId('invoice-inbox-file-name-w').className).not.toMatch(/font-bold/);
    expect(screen.getByText(/121/).className).toMatch(/font-semibold/);
    expect(screen.getByText(/121/).className).not.toMatch(/font-bold/);
  });

  it('the time and the origin are gray/500 (#6B7280), the vendor tax id gray/600 (#555B6D), all 12 px with the design letter-spacing', () => {
    const row = { id: 'g', status: 'PENDING_REVIEW', fileName: 'f.pdf', source: 'EMAIL', created: '2026-08-10 14:18:00', extractedName: 'ACME', extractedTaxID: 'B123' };
    render(<div><UploadDateCell row={row} locale="en_US" ui={(k) => k} /><DocumentCell row={row} ui={(k) => k} /><VendorCell row={row} ui={(k) => k} /></div>);
    const time = screen.getByTestId('invoice-inbox-upload-time-g');
    expect(time.className).toMatch(/text-\[#6B7280\]/);
    expect(time.className).toMatch(/tracking-\[-0\.06px\]/);
    expect(screen.getByTestId('invoice-inbox-source-g').parentElement.className).toMatch(/text-\[#6B7280\]/);
    const taxLine = screen.getByTestId('invoice-inbox-vendor-tax-id-g').closest('div.flex');
    expect(taxLine.className).toMatch(/text-\[#555B6D\]/);
    expect(taxLine.className).toMatch(/text-xs/);
    expect(taxLine.className).toMatch(/tracking-\[-0\.06px\]/);
  });
});

describe('StatusCell — PROCESSING stage sub-label (ETP-6615)', () => {
  const stage = (id) => screen.queryByTestId(`invoice-inbox-status-stage-${id}`);

  it.each([
    ['queued', 'En cola', 'Queued'],
    ['reading', 'Leyendo', 'Reading'],
  ])('a PROCESSING row at stage %s reads "%s" in es_ES and "%s" in en_US', (processingStage, es, en) => {
    const row = { id: 'p1', status: 'PROCESSING', processingStage };
    const { unmount } = render(<StatusCell row={row} ui={uiEs} locale="es_ES" />);
    expect(stage('p1')).toHaveTextContent(es);
    unmount();
    render(<StatusCell row={row} ui={uiEn} locale="en_US" />);
    expect(stage('p1')).toHaveTextContent(en);
  });

  it.each([
    ['absent', undefined],
    ['unknown', 'warming-up'],
    ['null', null],
    ['empty', ''],
  ])('a PROCESSING row with a %s stage shows no stage label, only the tag', (_n, processingStage) => {
    render(<StatusCell row={{ id: 'p1', status: 'PROCESSING', processingStage }} ui={uiEs} locale="es_ES" />);
    expect(stage('p1')).toBeNull();
    expect(screen.getByText(ES.invoiceInboxStatusProcessing)).toBeInTheDocument();
  });

  it.each(['PENDING_REVIEW', 'READY', 'ERROR', 'CONFIRMED', 'DISCARDED'])('a %s row that carries processingStage shows no stage label', (status) => {
    render(<StatusCell row={{ id: 'x1', status, processingStage: 'queued' }} ui={uiEs} locale="es_ES" />);
    expect(stage('x1')).toBeNull();
    expect(screen.queryByText('En cola')).toBeNull();
  });

  it('an ERROR row still shows its reason, not the stage', () => {
    render(<StatusCell row={{ id: 'e1', status: 'ERROR', errorCode: 'UNREADABLE', processingStage: 'reading' }} ui={uiEn} locale="en_US" />);
    expect(screen.getByTestId('invoice-inbox-status-reason-e1')).toHaveTextContent(EN.invoiceInboxErrorUnreadable);
    expect(stage('e1')).toBeNull();
  });

  it('a CONFIRMED row still links its invoice and a DISCARDED row still shows the purge day', () => {
    const { unmount } = render(
      <MemoryRouter><StatusCell row={{ id: 'c1', status: 'CONFIRMED', invoice: 'inv1', 'invoice$documentNo': 'F-9', processingStage: 'queued' }} ui={uiEn} locale="en_US" /></MemoryRouter>,
    );
    expect(screen.getByTestId('invoice-inbox-status-reason-c1')).toHaveTextContent('F-9');
    expect(stage('c1')).toBeNull();
    unmount();
    render(<StatusCell row={{ id: 'd1', status: 'DISCARDED', discardedAt: '2026-08-10 09:30:00', processingStage: 'queued' }} ui={uiEn} locale="en_US" />);
    expect(screen.getByTestId('invoice-inbox-discarded-at-d1')).toHaveTextContent('2026');
    expect(stage('d1')).toBeNull();
  });

  it('the stage keys exist in en_US, es_ES and es_AR', () => {
    const AR = labels('es_AR');
    expect([EN.invoiceInboxStageQueued, EN.invoiceInboxStageReading]).toEqual(['Queued', 'Reading']);
    expect([ES.invoiceInboxStageQueued, ES.invoiceInboxStageReading]).toEqual(['En cola', 'Leyendo']);
    expect([AR.invoiceInboxStageQueued, AR.invoiceInboxStageReading]).toEqual(['En cola', 'Leyendo']);
  });
});

// ── ETP-6361 phase 3: audit instants are shown in the VIEWER's zone, whatever offset the server sent ──
describe('audit instants follow the viewer time zone (ETP-6361)', () => {
  const previousTz = process.env.TZ;
  const setZone = (tz) => { process.env.TZ = tz; };
  afterEach(() => {
    if (previousTz === undefined) delete process.env.TZ; else process.env.TZ = previousTz;
  });

  it('the zone pin works (Cordoba is UTC-3 in August)', () => {
    setZone('America/Argentina/Cordoba');
    expect(new Date('2026-08-10T12:00:00Z').getTimezoneOffset()).toBe(180);
  });

  it('an instant with a +00:00 offset shows the local wall time, not the offset-ignored one', () => {
    setZone('America/Argentina/Cordoba');
    expect(formatReceived('2026-08-10T12:30:00+00:00', 'es_ES')).toBe('10/08/2026, 09:30');
    expect(formatReceived('2026-08-10T12:30:00+00:00', 'en_US')).toBe('08/10/2026, 09:30');
  });

  it('an instant with a -03:00 offset shows the local wall time of the viewer (Cordoba and Madrid)', () => {
    setZone('America/Argentina/Cordoba');
    expect(formatReceived('2026-08-10T09:30:00-03:00', 'es_ES')).toBe('10/08/2026, 09:30');
    setZone('Europe/Madrid');
    expect(formatReceived('2026-08-10T09:30:00-03:00', 'es_ES')).toBe('10/08/2026, 14:30');
  });

  it('a zoneless instant (older backend) is read as UTC, and the clock is 24h with a comma between day and time', () => {
    setZone('America/Argentina/Cordoba');
    expect(formatReceived('2026-08-10 21:05:00', 'es_ES')).toBe('10/08/2026, 18:05');
    expect(formatReceived(null, 'es_ES')).toBe('');
    expect(formatReceived('not a date', 'es_ES')).toBe('');
  });

  it('"Fecha de carga" shows the viewer day and time, and the day can differ from the UTC one', () => {
    setZone('America/Argentina/Cordoba');
    render(<UploadDateCell row={{ id: 'u1', created: '2026-08-10T01:15:00+00:00' }} locale="es_ES" />);
    expect(screen.getByTestId('invoice-inbox-received-u1')).toHaveTextContent(/^09\/08\/2026$/);
    expect(screen.getByTestId('invoice-inbox-upload-time-u1')).toHaveTextContent(/^22:15$/);
  });

  it('the purge day is the viewer day plus 90 calendar days (a discard at 22:30 local is still the 9th)', () => {
    setZone('America/Argentina/Cordoba');
    expect(formatPurgeDay('2026-08-10T01:30:00+00:00', 'es_ES')).toBe('07/11/2026');
    expect(formatPurgeDay('2026-08-10T01:30:00-03:00', 'es_ES')).toBe('08/11/2026');
  });

  it('the purge day keeps the calendar day across a daylight-saving change', () => {
    setZone('Europe/Madrid');
    // 2026-10-20 12:00 CEST + 10 days crosses the 25 October change: still 12:00 local, 30 October.
    expect(formatPurgeDay('2026-10-20T10:00:00Z', 'es_ES', 10)).toBe('30/10/2026');
  });
});
