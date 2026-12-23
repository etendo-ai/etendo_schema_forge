// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxWindowLink.jsx
// New file justification: InvoiceInboxWindowLink.jsx is a new component file (ETP-6843); the drawer tests only see it
// through the banners, always with no window access.
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let mockCapabilities = {};
let mockWindowAccess = {};
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({
  useCapabilitiesSafe: () => mockCapabilities,
  useWindowAccessSafe: () => mockWindowAccess,
}));
// Menu labels as the Spanish menu translates them; unknown keys come back as they are.
const MENU = { Finance: 'Finanzas', 'Conversion Rates': 'Tipos de cambio', Settings: 'Configuración', 'Currency Conversion': 'Conversión de divisas' };
vi.mock('@/i18n', () => ({
  useUI: () => (key, params = {}) => ({
    withPath: 'Añádelo en {path} para poder confirmar.',
    withPathAtStart: '{path} no tiene tipo de cambio.',
    plain: 'Un texto sin ruta.',
    contact: 'Abrir proveedor en Contactos',
    invoiceInboxBlockerVendorAddressOpenContact: 'Abrir proveedor en Contactos',
  }[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => params[name] ?? ''),
  useMenuLabel: () => (key) => MENU[key] ?? key,
}));

import { ConversionRatesText, ContactLink, InboxWindowLink } from '../InvoiceInboxWindowLink.jsx';

const inRouter = (ui) => <MemoryRouter>{ui}</MemoryRouter>;

beforeEach(() => { mockCapabilities = {}; mockWindowAccess = {}; });

describe('ConversionRatesText', () => {
  it('with access: the path is a link to the Conversion Rates route, in a new tab, between the surrounding text', () => {
    mockWindowAccess = { 116: 'full' };
    render(inRouter(<p data-testid="host"><ConversionRatesText textKey="withPath" /></p>));
    const link = screen.getByTestId('invoice-inbox-conversion-rates-link');
    expect(link).toHaveTextContent('Finanzas › Tipos de cambio');
    expect(link.getAttribute('href')).toBe('/conversion-rates');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByTestId('host')).toHaveTextContent('Añádelo en Finanzas › Tipos de cambio para poder confirmar.');
    expect(screen.queryByTestId('invoice-inbox-conversion-rates-link-plain')).toBeNull();
  });

  it('read-only access is enough to open it', () => {
    mockWindowAccess = { 116: 'read-only' };
    render(inRouter(<ConversionRatesText textKey="withPath" />));
    expect(screen.getByTestId('invoice-inbox-conversion-rates-link')).toBeInTheDocument();
  });

  it('flag currencyConversionV2 ON: the path is Settings › Currency Conversion (same route)', () => {
    mockCapabilities = { currencyConversionV2: true };
    mockWindowAccess = { 116: 'full' };
    render(inRouter(<ConversionRatesText textKey="withPath" />));
    const link = screen.getByTestId('invoice-inbox-conversion-rates-link');
    expect(link).toHaveTextContent('Configuración › Conversión de divisas');
    expect(link.getAttribute('href')).toBe('/conversion-rates');
  });

  it('flag OFF: the path is Finance › Conversion Rates', () => {
    mockCapabilities = { currencyConversionV2: false };
    mockWindowAccess = { 116: 'full' };
    render(inRouter(<ConversionRatesText textKey="withPath" />));
    expect(screen.getByTestId('invoice-inbox-conversion-rates-link')).toHaveTextContent('Finanzas › Tipos de cambio');
  });

  it('without access to the window: the path is plain bold text, no link at all', () => {
    mockWindowAccess = { 116: 'none' };
    render(inRouter(<p data-testid="host"><ConversionRatesText textKey="withPath" /></p>));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-conversion-rates-link')).toBeNull();
    const plain = screen.getByTestId('invoice-inbox-conversion-rates-link-plain');
    expect(plain.tagName).toBe('B');
    expect(plain).toHaveTextContent('Finanzas › Tipos de cambio');
    expect(screen.getByTestId('host')).toHaveTextContent('Añádelo en Finanzas › Tipos de cambio para poder confirmar.');
  });

  it('with no window access map at all it fails closed to plain text', () => {
    mockWindowAccess = undefined;
    render(inRouter(<ConversionRatesText textKey="withPath" />));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-conversion-rates-link-plain')).toBeInTheDocument();
  });

  it('a text without {path} renders as it is, with no link and no bold', () => {
    mockWindowAccess = { 116: 'full' };
    render(inRouter(<p data-testid="host"><ConversionRatesText textKey="plain" /></p>));
    expect(screen.getByTestId('host')).toHaveTextContent('Un texto sin ruta.');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-conversion-rates-link-plain')).toBeNull();
  });

  it('a path at the very start of the text works too', () => {
    mockWindowAccess = { 116: 'full' };
    render(inRouter(<p data-testid="host"><ConversionRatesText textKey="withPathAtStart" /></p>));
    expect(screen.getByTestId('host')).toHaveTextContent('Finanzas › Tipos de cambio no tiene tipo de cambio.');
  });

  it('keeps the other params of the text and takes the test id the caller gives (also for the plain variant)', () => {
    mockWindowAccess = { 116: 'full' };
    const { unmount } = render(inRouter(<ConversionRatesText textKey="withPath" testId="custom-link" />));
    expect(screen.getByTestId('custom-link')).toBeInTheDocument();
    unmount();
    mockWindowAccess = {};
    render(inRouter(<ConversionRatesText textKey="withPath" testId="custom-link" />));
    expect(screen.getByTestId('custom-link-plain')).toBeInTheDocument();
  });

  it('a click on the link does not reach the clickable area around it', () => {
    mockWindowAccess = { 116: 'full' };
    const onParentClick = vi.fn();
    render(inRouter(<div onClick={onParentClick}><ConversionRatesText textKey="withPath" /></div>));
    fireEvent.click(screen.getByTestId('invoice-inbox-conversion-rates-link'));
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('outside a router it is a plain anchor with the same href and target', () => {
    mockWindowAccess = { 116: 'full' };
    render(<ConversionRatesText textKey="withPath" />);
    const link = screen.getByTestId('invoice-inbox-conversion-rates-link');
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('/conversion-rates');
    expect(link).toHaveAttribute('target', '_blank');
  });
});

describe('ContactLink', () => {
  it('with the supplier id and access to Contacts: a link to the supplier in a new tab', () => {
    mockWindowAccess = { 123: 'full' };
    render(inRouter(<ContactLink vendorId="V1" />));
    const link = screen.getByTestId('invoice-inbox-vendor-contact-link');
    expect(link).toHaveTextContent('Abrir proveedor en Contactos');
    expect(link.getAttribute('href')).toBe('/contacts/V1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('read-only access is enough', () => {
    mockWindowAccess = { 123: 'read-only' };
    render(inRouter(<ContactLink vendorId="V1" />));
    expect(screen.getByTestId('invoice-inbox-vendor-contact-link')).toBeInTheDocument();
  });

  it('renders nothing without a supplier id', () => {
    mockWindowAccess = { 123: 'full' };
    const { container } = render(inRouter(<ContactLink vendorId={null} />));
    expect(container).toBeEmptyDOMElement();
    const again = render(inRouter(<ContactLink />));
    expect(again.container).toBeEmptyDOMElement();
  });

  it('renders nothing without access to Contacts (no dead link), also when only another window is allowed', () => {
    mockWindowAccess = { 116: 'full' };
    const { container } = render(inRouter(<ContactLink vendorId="V1" />));
    expect(container).toBeEmptyDOMElement();
    mockWindowAccess = { 123: 'none' };
    const second = render(inRouter(<ContactLink vendorId="V1" />));
    expect(second.container).toBeEmptyDOMElement();
  });

  it('encodes the id in the route', () => {
    mockWindowAccess = { 123: 'full' };
    render(inRouter(<ContactLink vendorId="a/b" />));
    expect(screen.getByTestId('invoice-inbox-vendor-contact-link').getAttribute('href')).toBe('/contacts/a%2Fb');
  });
});

describe('InboxWindowLink', () => {
  it('takes a custom class and test id and keeps its click inside', () => {
    const onParentClick = vi.fn();
    render(inRouter(<div onClick={onParentClick}><InboxWindowLink to="/x" className="mine" testId="the-link">Ir</InboxWindowLink></div>));
    const link = screen.getByTestId('the-link');
    expect(link).toHaveClass('mine');
    fireEvent.click(link);
    expect(onParentClick).not.toHaveBeenCalled();
  });
});
