// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxDropZone.jsx
// New file justification: no test renders the inbox's top block on its own; InvoiceInboxPage.vitest.jsx
// stubs it, so its layout contract (two equal cards, the button after the text) had no guard.
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

import InvoiceInboxDropZone, { InvoiceInboxFileInput } from '../InvoiceInboxDropZone.jsx';

describe('InvoiceInboxDropZone', () => {
  it('renders the drop card and the e-mail card side by side in one grid', () => {
    render(<InvoiceInboxDropZone onPick={vi.fn()} />);
    const drop = screen.getByTestId('invoice-inbox-dropzone');
    const email = screen.getByTestId('invoice-inbox-email-card');
    expect(drop.parentElement).toBe(email.parentElement);
    expect(drop.parentElement).toHaveClass('grid');
  });

  it('lays the cards out in two equal columns from the lg breakpoint (and one column below it)', () => {
    render(<InvoiceInboxDropZone onPick={vi.fn()} />);
    const grid = screen.getByTestId('invoice-inbox-dropzone').parentElement;
    expect(grid).toHaveClass('grid-cols-1');
    expect(grid.className).toContain('lg:[grid-template-columns:minmax(0,1fr)_minmax(0,1fr)]');
    expect(grid.className).not.toMatch(/minmax\(0,[23]fr\)/);
  });

  it('keeps the icon and the texts on the left and the upload button on the right', () => {
    render(<InvoiceInboxDropZone onPick={vi.fn()} />);
    const drop = screen.getByTestId('invoice-inbox-dropzone');
    const title = screen.getByText('invoiceInboxDropTitle');
    const button = screen.getByTestId('invoice-inbox-upload-button');
    expect(drop).toContainElement(title);
    expect(drop).toContainElement(button);
    expect(drop).toContainElement(screen.getByTestId('Upload__6da916'));
    expect(screen.getByText('invoiceInboxDropSubtitle')).toBeInTheDocument();
    expect(screen.getByText('invoiceInboxDropHint')).toBeInTheDocument();
    expect(button).toHaveTextContent('invoiceInboxUploadButton');
    // Document order: icon box, text block, then the button.
    const textBlock = title.parentElement;
    expect(textBlock.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(drop.lastElementChild).toBe(button);
    expect(textBlock).toHaveClass('flex-1');
    expect(button).toHaveClass('flex-none');
  });

  it('the button calls onPick', () => {
    const onPick = vi.fn();
    render(<InvoiceInboxDropZone onPick={onPick} />);
    fireEvent.click(screen.getByTestId('invoice-inbox-upload-button'));
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('the e-mail card shows the example address with its copy button disabled', () => {
    render(<InvoiceInboxDropZone onPick={vi.fn()} />);
    expect(screen.getByText('invoiceInboxEmailExample')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-inbox-email-copy')).toBeDisabled();
  });
});

describe('InvoiceInboxFileInput', () => {
  it('forwards the picked files to onFiles and resets the input', () => {
    const onFiles = vi.fn();
    const ref = createRef();
    render(<InvoiceInboxFileInput ref={ref} onFiles={onFiles} />);
    const input = screen.getByTestId('invoice-inbox-file-input');
    expect(input).toHaveAttribute('multiple');
    const file = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(ref.current).toBe(input);
  });

  it('does not call onFiles when nothing was picked', () => {
    const onFiles = vi.fn();
    render(<InvoiceInboxFileInput onFiles={onFiles} />);
    fireEvent.change(screen.getByTestId('invoice-inbox-file-input'), { target: { files: [] } });
    expect(onFiles).not.toHaveBeenCalled();
  });
});
