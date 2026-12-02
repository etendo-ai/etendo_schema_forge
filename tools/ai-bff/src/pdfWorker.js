import { parentPort, workerData } from 'node:worker_threads';

/**
 * Runs inside a worker thread (see attachmentContent.js `pdfText`): PDF parsing is CPU-bound and a crafted
 * file can spin for ever, so it never runs on the BFF's event loop. The parent kills this thread on timeout.
 * Reads at most `maxPages` pages; replies { text, pages (total), readPages } or { error }.
 */
try {
  const { getDocumentProxy } = await import('unpdf');
  const { data, maxPages } = workerData;
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const readPages = Math.min(pdf.numPages, maxPages);
  const texts = [];
  for (let n = 1; n <= readPages; n += 1) {
    const content = await (await pdf.getPage(n)).getTextContent();
    texts.push(content.items.filter(item => item.str != null).map(item => item.str + (item.hasEOL ? '\n' : '')).join(''));
  }
  const text = texts.join('\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');
  parentPort.postMessage({ text, pages: pdf.numPages, readPages });
} catch (error) {
  parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) });
}
