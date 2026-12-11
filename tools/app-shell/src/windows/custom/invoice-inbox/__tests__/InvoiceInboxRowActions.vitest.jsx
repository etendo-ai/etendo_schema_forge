// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxRowActions.jsx
// New file justification: no existing test covers the row actions (the Page test mocks DataTable and never renders them).
import { render, screen, fireEvent, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const labels = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', 'es_ES.json'), 'utf8')).genericLabels;
vi.mock('@/i18n', () => ({ useUI: () => (key, p) => String(globalThis.__labels[key] ?? key).replace(/\{\{?\s*(\w+)\s*\}?\}/g, (_, k) => p?.[k] ?? '') }));
globalThis.__labels = labels;

import InvoiceInboxRowActions, { INVOICE_INBOX_ROW_ACTION_COUNT, INVOICE_INBOX_ROW_ACTIONS_WIDTH_PX } from '../InvoiceInboxRowActions.jsx';

const renderFor = (status, onDiscard = vi.fn(), onOpen = vi.fn(), onReprocess = vi.fn()) => {
  render(<InvoiceInboxRowActions row={{ id: 'x', status }} onDiscard={onDiscard} onOpen={onOpen} onReprocess={onReprocess} />);
  return onDiscard;
};

describe('InvoiceInboxRowActions', () => {
  it('the widest row has 3 buttons (edit, reprocess, trash) and there is no kebab', () => {
    expect(INVOICE_INBOX_ROW_ACTION_COUNT).toBe(3);
    expect(INVOICE_INBOX_ROW_ACTIONS_WIDTH_PX).toBe(3 * 32 + 2 * 2);
    renderFor('READY');
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByTestId('invoice-inbox-row-more-x')).toBeNull();
  });

  it('the edit button takes keyboard focus (the band is reachable with Tab; it is not a mouse-only layer)', () => {
    renderFor('READY');
    const edit = screen.getByTestId('invoice-inbox-row-edit-x');
    act(() => edit.focus());
    expect(document.activeElement).toBe(edit);
    expect(edit).not.toBeDisabled();
  });

  it.each(['PENDING_REVIEW', 'ERROR', 'READY'])('%s shows the reprocess button, which calls onReprocess(row) only', (status) => {
    const onDiscard = vi.fn();
    const onOpen = vi.fn();
    const onReprocess = vi.fn();
    renderFor(status, onDiscard, onOpen, onReprocess);
    const btn = screen.getByTestId('invoice-inbox-row-reprocess-x');
    expect(btn).not.toHaveAttribute('aria-disabled');
    fireEvent.click(btn);
    expect(onReprocess).toHaveBeenCalledTimes(1);
    expect(onReprocess).toHaveBeenCalledWith({ id: 'x', status });
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each(['PROCESSING', 'CONFIRMED', 'DISCARDED'])('%s has no reprocess button', (status) => {
    renderFor(status);
    expect(screen.queryByTestId('invoice-inbox-row-reprocess-x')).toBeNull();
  });

  it('without an onReprocess handler the reprocess button is not rendered', () => {
    render(<InvoiceInboxRowActions row={{ id: 'x', status: 'READY' }} onDiscard={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.queryByTestId('invoice-inbox-row-reprocess-x')).toBeNull();
  });

  it('the reprocess button carries the translated label', () => {
    renderFor('READY');
    expect(screen.getByTestId('invoice-inbox-row-reprocess-x')).toHaveAttribute('aria-label', labels.invoiceInboxReprocessAction);
  });

  it('PROCESSING shows nothing', () => {
    renderFor('PROCESSING');
    expect(screen.queryByTestId('invoice-inbox-row-actions-x')).toBeNull();
  });

  it.each(['CONFIRMED', 'DISCARDED'])('%s shows the pencil only', (status) => {
    renderFor(status);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByTestId('invoice-inbox-row-edit-x')).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-inbox-row-discard-x')).toBeNull();
  });

  it.each(['PENDING_REVIEW', 'ERROR', 'READY'])('%s also shows the trash, which calls onDiscard(row)', (status) => {
    const onDiscard = renderFor(status);
    fireEvent.click(screen.getByTestId('invoice-inbox-row-discard-x'));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledWith({ id: 'x', status });
  });

  it('the pencil is live (not aria-disabled) and calls onOpen(row) once; it does not discard', () => {
    const onOpen = vi.fn();
    const onDiscard = renderFor('READY', vi.fn(), onOpen);
    const pencil = screen.getByTestId('invoice-inbox-row-edit-x');
    expect(pencil).not.toHaveAttribute('aria-disabled');
    fireEvent.click(pencil);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ id: 'x', status: 'READY' });
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it.each(['CONFIRMED', 'DISCARDED', 'ERROR', 'PENDING_REVIEW'])('the pencil of a %s row opens the panel too', (status) => {
    const onOpen = vi.fn();
    renderFor(status, vi.fn(), onOpen);
    fireEvent.click(screen.getByTestId('invoice-inbox-row-edit-x'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('without onOpen the pencil click does not throw', () => {
    render(<InvoiceInboxRowActions row={{ id: 'x', status: 'READY' }} onDiscard={vi.fn()} />);
    expect(() => fireEvent.click(screen.getByTestId('invoice-inbox-row-edit-x'))).not.toThrow();
  });

  it('the band is inert while hidden: pointer-events-none at rest, pointer-events-auto on row hover, focus in the row or on the band', () => {
    renderFor('READY');
    const cls = screen.getByTestId('invoice-inbox-row-actions-x').className;
    expect(cls).toMatch(/(^|\s)pointer-events-none(\s|$)/);
    expect(cls).toMatch(/group-hover\/row:pointer-events-auto/);
    expect(cls).toMatch(/group-focus-within\/row:pointer-events-auto/);
    expect(cls).toMatch(/(^|\s)focus-within:pointer-events-auto/);
  });

  it('the trash is not aria-disabled', () => {
    renderFor('READY');
    expect(screen.getByTestId('invoice-inbox-row-discard-x')).not.toHaveAttribute('aria-disabled');
  });

  it('the pencil tooltip is the plain Edit label, not "coming soon"', async () => {
    renderFor('READY');
    fireEvent.focus(screen.getByTestId('invoice-inbox-row-edit-x'));
    expect((await screen.findAllByText(labels['quickAction.edit'])).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Próximamente/)).toBeNull();
  });

  it('clicking an action does not bubble to the row', () => {
    const rowClick = vi.fn();
    render(<div onClick={rowClick}><InvoiceInboxRowActions row={{ id: 'x', status: 'READY' }} onDiscard={vi.fn()} onOpen={vi.fn()} /></div>);
    fireEvent.click(screen.getByTestId('invoice-inbox-row-discard-x'));
    fireEvent.click(screen.getByTestId('invoice-inbox-row-edit-x'));
    expect(rowClick).not.toHaveBeenCalled();
  });
});
