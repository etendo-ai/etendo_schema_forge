// @covers tools/app-shell/src/windows/custom/shared/PdfViewer.jsx
// New file justification: PdfViewer.vitest.jsx stubs a document that always loads; this one stubs a document that FAILS
// so the error branch (heading, cause by pdf.js error name, no raw message) is exercised (ETP-6843).
const pdfState = vi.hoisted(() => ({ error: null }));

vi.mock('react-pdf', async () => {
  const { useEffect, useState } = await import('react');
  function Document({ file, onLoadSuccess, onLoadError, error, children }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (pdfState.error) {
        onLoadError?.(pdfState.error);
        setFailed(true);
      } else {
        onLoadSuccess?.({ numPages: 1 });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [file]);
    return <div data-testid="pdf-document">{failed ? error : children}</div>;
  }
  function Page() { return <div data-testid="pdf-page" />; }
  return { Document, Page, pdfjs: { GlobalWorkerOptions: {} } };
});
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'pdf.worker.js' }));
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PdfViewer, { pdfLoadErrorDetailKey } from '../PdfViewer.jsx';

class FixedResizeObserver {
  constructor(callback) { this.callback = callback; }
  observe() { this.callback([{ contentRect: { width: 800, height: 1000 } }]); }
  unobserve() { /* nothing observed */ }
  disconnect() { /* nothing observed */ }
}
const originalResizeObserver = globalThis.ResizeObserver;
beforeAll(() => { globalThis.ResizeObserver = FixedResizeObserver; });
afterAll(() => { globalThis.ResizeObserver = originalResizeObserver; });

const namedError = (name, message = 'Invalid PDF structure.') => Object.assign(new Error(message), { name });
let warn;
beforeEach(() => {
  pdfState.error = null;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe('PdfViewer — a file that cannot be opened (ETP-6843)', () => {
  it('shows the generic invoice heading by default (every existing caller keeps its wording)', () => {
    pdfState.error = namedError('InvalidPDFException');
    render(<PdfViewer url="blob:a" />);
    expect(screen.getByTestId('pdf-viewer-error')).toHaveTextContent('invoicePdfError');
  });

  it('shows the heading the caller passes (errorMessage) instead of the invoice one', () => {
    pdfState.error = namedError('InvalidPDFException');
    render(<PdfViewer url="blob:a" errorMessage="No se pudo mostrar el documento." />);
    expect(screen.getByTestId('pdf-viewer-error')).toHaveTextContent('No se pudo mostrar el documento.');
    expect(screen.getByTestId('pdf-viewer-error')).not.toHaveTextContent('invoicePdfError');
  });

  it.each([
    ['InvalidPDFException', 'pdfViewerInvalidFile'],
    ['PasswordException', 'pdfViewerPasswordProtected'],
    ['MissingPDFException', 'pdfViewerMissingFile'],
  ])('%s shows the translated cause %s and never the raw pdf.js message', (name, key) => {
    pdfState.error = namedError(name, 'Raw pdf.js English text');
    render(<PdfViewer url="blob:a" />);
    expect(screen.getByTestId('pdf-viewer-error-detail')).toHaveTextContent(key);
    expect(screen.queryByText(/Raw pdf\.js English text/)).toBeNull();
    expect(screen.queryByText(/Invalid PDF structure/)).toBeNull();
  });

  it('an error name it does not know shows the heading and NO cause line (and no raw message)', () => {
    pdfState.error = namedError('SomethingElseException', 'Weird internal failure');
    render(<PdfViewer url="blob:a" />);
    expect(screen.getByTestId('pdf-viewer-error')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-viewer-error-detail')).toBeNull();
    expect(screen.queryByText(/Weird internal failure/)).toBeNull();
  });

  it('an error with no name or message (null, a string) shows the heading only', () => {
    pdfState.error = 'boom';
    render(<PdfViewer url="blob:a" />);
    expect(screen.getByTestId('pdf-viewer-error')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-viewer-error-detail')).toBeNull();
  });

  it('the raw error goes to the console (console.warn), not to the screen', () => {
    const err = namedError('InvalidPDFException');
    pdfState.error = err;
    render(<PdfViewer url="blob:a" />);
    expect(warn).toHaveBeenCalledWith('[PdfViewer] could not load the file', err);
  });

  it('a file that loads shows no error at all', () => {
    render(<PdfViewer url="blob:a" />);
    expect(screen.queryByTestId('pdf-viewer-error')).toBeNull();
    expect(screen.getAllByTestId('pdf-page')).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('pdfLoadErrorDetailKey', () => {
  it('maps the three exception names and nothing else', () => {
    expect(pdfLoadErrorDetailKey({ name: 'InvalidPDFException' })).toBe('pdfViewerInvalidFile');
    expect(pdfLoadErrorDetailKey({ name: 'PasswordException' })).toBe('pdfViewerPasswordProtected');
    expect(pdfLoadErrorDetailKey({ name: 'MissingPDFException' })).toBe('pdfViewerMissingFile');
    expect(pdfLoadErrorDetailKey({ name: 'UnexpectedResponseException' })).toBeNull();
    expect(pdfLoadErrorDetailKey(null)).toBeNull();
    expect(pdfLoadErrorDetailKey(undefined)).toBeNull();
  });

  it('every key it returns exists in all three locales', () => {
    for (const locale of ['en_US', 'es_ES', 'es_AR']) {
      const labels = JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', `${locale}.json`), 'utf8')).genericLabels;
      for (const name of ['InvalidPDFException', 'PasswordException', 'MissingPDFException']) {
        expect(labels[pdfLoadErrorDetailKey({ name })], `${locale} ${name}`).toBeTruthy();
      }
    }
  });
});
