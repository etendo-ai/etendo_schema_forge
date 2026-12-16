// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxUploadTray.jsx
// @covers tools/app-shell/src/components/ui/truncated-text.jsx
// New file justification: no test renders the tray on its own; InvoiceInboxPage.vitest.jsx stubs i18n to
// keys, while these cases assert the real Spanish texts per line state and need the real Radix tooltip.
import { render, screen, fireEvent, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { clipState } = vi.hoisted(() => ({ clipState: { clipped: true } }));

// The tray reads `useUI()`; serve the real es_ES texts through it.
vi.mock('@/i18n', async () => {
  const { readFileSync: read } = await import('node:fs');
  const { join: joinPath } = await import('node:path');
  const dict = JSON.parse(read(joinPath(process.cwd(), 'src', 'locales', 'es_ES.json'), 'utf8')).genericLabels;
  const ui = (key, params) => String(dict[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, p) => params?.[p] ?? '');
  return { useUI: () => ui, useLocaleSwitch: () => ({ locale: 'es_ES' }) };
});

import InvoiceInboxUploadTray, { itemMessage } from '../InvoiceInboxUploadTray.jsx';

const ES = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', 'es_ES.json'), 'utf8')).genericLabels;
const ui = (key, params) => String(ES[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, p) => params?.[p] ?? '');

beforeEach(() => {
  clipState.clipped = true;
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return clipState.clipped ? 500 : 50; } });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return 100; } });
});
afterEach(() => {
  delete HTMLElement.prototype.scrollWidth;
  delete HTMLElement.prototype.clientWidth;
});

const item = (over) => ({ key: 'k', name: 'a.pdf', status: 'queued', ...over });

describe('itemMessage per state', () => {
  it.each([
    ['queued', item({ status: 'queued' }), 'En cola'],
    ['sending', item({ status: 'uploading' }), 'Enviando…'],
    ['refused with a key', item({ status: 'rejected', reasonKey: 'invoiceInboxFileUnsupportedType' }), ES.invoiceInboxFileUnsupportedType],
    ['refused with translated text', item({ status: 'rejected', reasonText: 'Sin conexión' }), 'Sin conexión'],
    ['unconfirmed', item({ status: 'unconfirmed', reasonKey: 'invoiceInboxUploadUnconfirmed' }), ES.invoiceInboxUploadUnconfirmed],
    ['delivered', item({ status: 'accepted' }), 'Entregada · se leerá en unos instantes'],
  ])('%s', (_name, it_, message) => {
    expect(itemMessage(it_, ui)).toBe(message);
  });
});

describe('InvoiceInboxUploadTray', () => {
  const props = (items, over = {}) => ({
    items, finished: false, onClose: vi.fn(), onRemove: vi.fn(), onRetry: vi.fn(), ...over,
  });

  it('renders nothing without items', () => {
    const { container } = render(<InvoiceInboxUploadTray {...props([])} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the title, the "N de M cargados" chip and one card per file with data-status', () => {
    const items = [
      item({ key: '1', status: 'uploading', progress: 40, size: 6.4 * 1024 * 1024 }),
      item({ key: '2', name: 'b.pdf', status: 'accepted' }),
      item({ key: '3', name: 'c.pdf', status: 'queued' }),
    ];
    render(<InvoiceInboxUploadTray {...props(items)} />);
    expect(screen.getByTestId('invoice-inbox-upload-title')).toHaveTextContent('Carga de facturas');
    expect(screen.getByTestId('invoice-inbox-upload-progress')).toHaveTextContent('1 de 3 cargados');
    expect(screen.getByTestId('invoice-inbox-upload-item-0')).toHaveAttribute('data-status', 'uploading');
    expect(screen.getByTestId('invoice-inbox-upload-item-1')).toHaveAttribute('data-status', 'accepted');
    expect(screen.getByTestId('invoice-inbox-upload-item-2')).toHaveAttribute('data-status', 'queued');
  });

  it('uploading: real percentage, progress ring, size and the X', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'uploading', progress: 79, size: 6.4 * 1024 * 1024 })])} />);
    expect(screen.getByTestId('invoice-inbox-upload-item-percent-0')).toHaveTextContent('79%');
    expect(screen.getByTestId('invoice-inbox-upload-item-ring-0')).toHaveAttribute('aria-valuenow', '79');
    expect(screen.getByTestId('invoice-inbox-upload-item-size-0')).toHaveTextContent('6,4 MB');
    expect(screen.getByTestId('invoice-inbox-upload-item-remove-0')).toHaveAttribute('aria-label', 'Cancelar la carga de a.pdf');
  });

  it('a11y: the ring has a name with the file, the percent is aria-hidden and only the header chips are a live region', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'uploading', progress: 40 })])} />);
    expect(screen.getByTestId('invoice-inbox-upload-item-ring-0')).toHaveAttribute('aria-label', 'Cargando a.pdf');
    expect(screen.getByTestId('invoice-inbox-upload-item-percent-0')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('invoice-inbox-upload-tray')).not.toHaveAttribute('aria-live');
    const live = screen.getByTestId('invoice-inbox-upload-progress').closest('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live.contains(screen.getByTestId('invoice-inbox-upload-item-percent-0'))).toBe(false);
    expect(live.contains(screen.getByTestId('invoice-inbox-upload-item-0'))).toBe(false);
  });

  it('uploading with no known progress: the ring spins and no number is shown (no fake 0%)', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'uploading', progress: null, size: 2 * 1024 * 1024 })])} />);
    expect(screen.queryByTestId('invoice-inbox-upload-item-percent-0')).toBeNull();
    const ring = screen.getByTestId('invoice-inbox-upload-item-ring-0');
    expect(ring).toHaveAttribute('data-indeterminate', 'true');
    expect(ring).not.toHaveAttribute('aria-valuenow');
    expect(screen.getByTestId('invoice-inbox-upload-item-size-0')).toHaveTextContent('2,0 MB');
  });

  it('uploading at 0% shows "0%" (a real value, not the absence of one)', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'uploading', progress: 0 })])} />);
    expect(screen.getByTestId('invoice-inbox-upload-item-percent-0')).toHaveTextContent('0%');
    expect(screen.getByTestId('invoice-inbox-upload-item-ring-0')).toHaveAttribute('data-indeterminate', 'false');
  });

  it('queued: "En cola" and the X', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'queued' })])} />);
    expect(screen.getByTestId('invoice-inbox-upload-item-queued-0')).toHaveTextContent('En cola');
    expect(screen.getByTestId('invoice-inbox-upload-item-remove-0')).toBeInTheDocument();
  });

  it('delivered: a "Cargado" chip and no X', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'accepted' })])} />);
    expect(screen.getByTestId('invoice-inbox-upload-item-chip-0')).toHaveTextContent('Cargado');
    expect(screen.queryByTestId('invoice-inbox-upload-item-remove-0')).toBeNull();
  });

  describe('scroll region of the card list (ETP-6361)', () => {
    const many = (n) => Array.from({ length: n }, (_, i) => item({ key: `k${i}`, name: `f${i}.pdf`, status: 'queued' }));

    it('wraps every card in ONE keyboard-focusable region named after the panel, capped to 3 rows', () => {
      render(<InvoiceInboxUploadTray {...props(many(12))} />);
      const region = screen.getByTestId('invoice-inbox-upload-tray-list');
      expect(region).toHaveAttribute('role', 'region');
      expect(region).toHaveAttribute('tabindex', '0');
      expect(region).toHaveAttribute('aria-label', ES.invoiceInboxUploadPanelTitle);
      expect(region.className).toContain('max-h-[158px]');
      expect(region).toHaveClass('overflow-y-auto');
      expect(region.querySelectorAll('[data-testid^="invoice-inbox-upload-item-"][data-status]')).toHaveLength(12);
    });

    it('keeps the header, the counter and the stay notice OUTSIDE the scrolling region', () => {
      render(<InvoiceInboxUploadTray {...props(many(4), { pending: 2 })} />);
      const region = screen.getByTestId('invoice-inbox-upload-tray-list');
      expect(screen.getByTestId('invoice-inbox-upload-tray')).toContainElement(region);
      for (const id of ['invoice-inbox-upload-title', 'invoice-inbox-upload-progress', 'invoice-inbox-upload-stay-notice']) {
        const element = screen.getByTestId(id);
        expect(region.contains(element)).toBe(false);
      }
    });

    it('is reachable with the keyboard (focusable) and renders no region without items', () => {
      const { rerender } = render(<InvoiceInboxUploadTray {...props(many(1))} />);
      const region = screen.getByTestId('invoice-inbox-upload-tray-list');
      act(() => region.focus());
      expect(region).toHaveFocus();
      rerender(<InvoiceInboxUploadTray {...props([])} />);
      expect(screen.queryByTestId('invoice-inbox-upload-tray-list')).toBeNull();
    });
  });

  it('the X calls onRemove with the item key', () => {
    const onRemove = vi.fn();
    render(<InvoiceInboxUploadTray {...props([item({ key: 'k9', status: 'uploading', progress: 3 })], { onRemove })} />);
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-item-remove-0'));
    expect(onRemove).toHaveBeenCalledWith('k9');
  });

  it('refused with a retryable failure: "Error al cargar", its reason, "Reintentar" and a dismiss X; the counter shows the error', () => {
    const onRetry = vi.fn();
    const onRemove = vi.fn();
    const items = [item({ key: 'a', status: 'accepted' }), item({ key: 'b', name: 'b.pdf', status: 'rejected', reasonKey: 'invoiceInboxUploadFailed', retryable: true })];
    render(<InvoiceInboxUploadTray {...props(items, { finished: true, onRetry, onRemove })} />);
    expect(screen.getByTestId('invoice-inbox-upload-item-chip-1')).toHaveTextContent('Error al cargar');
    expect(screen.getByTestId('invoice-inbox-upload-item-message-1')).toHaveTextContent(ES.invoiceInboxUploadFailed);
    expect(screen.getByTestId('invoice-inbox-upload-errors')).toHaveTextContent('1 error');
    expect(screen.getByTestId('invoice-inbox-upload-item-remove-1')).toHaveAttribute('aria-label', 'Quitar b.pdf de la lista');
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-item-retry-1'));
    expect(onRetry).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-item-remove-1'));
    expect(onRemove).toHaveBeenCalledWith('b');
  });

  it('narrow screens (ETP-6361): the chip, "Reintentar" and the X of a card are ONE cluster beside the name, so the cluster wraps as a whole instead of clipping', () => {
    const items = [item({ key: 'b', name: 'b.pdf', status: 'rejected', reasonKey: 'invoiceInboxUploadFailed', retryable: true })];
    render(<InvoiceInboxUploadTray {...props(items, { finished: true })} />);
    const cluster = screen.getByTestId('invoice-inbox-upload-item-status-0');
    expect(cluster).toContainElement(screen.getByTestId('invoice-inbox-upload-item-chip-0'));
    expect(cluster).toContainElement(screen.getByTestId('invoice-inbox-upload-item-retry-0'));
    expect(cluster).toContainElement(screen.getByTestId('invoice-inbox-upload-item-remove-0'));
    expect(cluster).not.toContainElement(screen.getByTestId('invoice-inbox-upload-item-name-0'));
    expect(cluster.parentElement).toBe(screen.getByTestId('invoice-inbox-upload-item-0'));
    expect(screen.getByTestId('invoice-inbox-upload-title')).toHaveTextContent('Carga de facturas');
  });

  it('a file the server refused has no "Reintentar"', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'rejected', reasonKey: 'invoiceInboxFileUnsupportedType', retryable: false })], { finished: true })} />);
    expect(screen.queryByTestId('invoice-inbox-upload-item-retry-0')).toBeNull();
    expect(screen.getByTestId('invoice-inbox-upload-item-message-0')).toHaveTextContent(ES.invoiceInboxFileUnsupportedType);
  });

  it('unconfirmed: an amber "Sin confirmar" chip with its message, no retry, not counted as an error', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'unconfirmed', reasonKey: 'invoiceInboxUploadUnconfirmed', retryable: false })], { finished: true })} />);
    expect(screen.getByTestId('invoice-inbox-upload-item-chip-0')).toHaveTextContent('Sin confirmar');
    expect(screen.queryByTestId('invoice-inbox-upload-item-retry-0')).toBeNull();
    expect(screen.queryByTestId('invoice-inbox-upload-errors')).toBeNull();
  });

  it('errors counter is plural from two failures', () => {
    const failed = (key) => item({ key, status: 'rejected', reasonKey: 'invoiceInboxUploadFailed', retryable: true });
    render(<InvoiceInboxUploadTray {...props([failed('1'), failed('2')], { finished: true })} />);
    expect(screen.getByTestId('invoice-inbox-upload-errors')).toHaveTextContent('2 errores');
  });

  it('shows "Completada" instead of the counter once every file is delivered', () => {
    render(<InvoiceInboxUploadTray {...props([item({ key: '1', status: 'accepted' }), item({ key: '2', status: 'accepted' })], { finished: true })} />);
    expect(screen.getByTestId('invoice-inbox-upload-complete')).toHaveTextContent('Completada');
    expect(screen.queryByTestId('invoice-inbox-upload-progress')).toBeNull();
  });

  it('shows the stay notice only while files are pending', () => {
    const { rerender } = render(<InvoiceInboxUploadTray {...props([item({ status: 'uploading' })], { pending: 2 })} />);
    expect(screen.getByTestId('invoice-inbox-upload-stay-notice')).toHaveTextContent('2 en cola');
    rerender(<InvoiceInboxUploadTray {...props([item({ status: 'accepted' })], { finished: true, pending: 0 })} />);
    expect(screen.queryByTestId('invoice-inbox-upload-stay-notice')).toBeNull();
  });

  it('offers the close button only when finished, and it calls onClose', () => {
    const { rerender } = render(<InvoiceInboxUploadTray {...props([item({ status: 'uploading' })])} />);
    expect(screen.queryByTestId('invoice-inbox-upload-close')).toBeNull();
    const onClose = vi.fn();
    rerender(<InvoiceInboxUploadTray {...props([item({ status: 'accepted' })], { finished: true, onClose })} />);
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('name and message are focusable and open the full text in a tooltip when clipped', () => {
    render(<InvoiceInboxUploadTray {...props([item({ name: 'a-very-long-supplier-invoice-name.pdf', status: 'rejected', reasonKey: 'invoiceInboxUploadFailed' })])} />);
    const name = screen.getByTestId('invoice-inbox-upload-item-name-0');
    const message = screen.getByTestId('invoice-inbox-upload-item-message-0');
    expect(name).toHaveAttribute('tabindex', '0');
    expect(message).toHaveAttribute('tabindex', '0');
    expect(screen.queryByTestId('invoice-inbox-upload-item-name-0-tooltip')).toBeNull();
    act(() => name.focus());
    expect(screen.getByTestId('invoice-inbox-upload-item-name-0-tooltip')).toHaveTextContent('a-very-long-supplier-invoice-name.pdf');
    act(() => message.focus());
    expect(screen.getByTestId('invoice-inbox-upload-item-message-0-tooltip')).toHaveTextContent(ES.invoiceInboxUploadFailed);
  });

  it('opens on pointer move over a clipped message', () => {
    render(<InvoiceInboxUploadTray {...props([item({ status: 'rejected', reasonKey: 'invoiceInboxUploadFailed' })])} />);
    const message = screen.getByTestId('invoice-inbox-upload-item-message-0');
    fireEvent.pointerMove(message);
    fireEvent.focus(message);
    expect(screen.getByTestId('invoice-inbox-upload-item-message-0-tooltip')).toBeInTheDocument();
  });

  it('does not open a tooltip when the text is not clipped', () => {
    clipState.clipped = false;
    render(<InvoiceInboxUploadTray {...props([item({ status: 'rejected', reasonKey: 'invoiceInboxUploadFailed' })])} />);
    const message = screen.getByTestId('invoice-inbox-upload-item-message-0');
    act(() => message.focus());
    expect(screen.queryByTestId('invoice-inbox-upload-item-message-0-tooltip')).toBeNull();
  });
});
