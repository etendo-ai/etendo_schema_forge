// @covers tools/app-shell/src/components/reports/reportFrame.js
import { describe, it, expect, beforeEach, vi } from 'vitest';

const STRICT = 'allow-same-origin allow-modals';

async function loadModule() {
  vi.resetModules();
  return import('../reportFrame.js');
}

/** A document whose sandboxed frames never run listeners attached by the app (WebKit without allow-scripts). */
function listenerBlockingDocument() {
  const frame = {
    setAttribute: () => {},
    remove: () => {},
    contentWindow: { Event },
    contentDocument: { addEventListener: () => {}, dispatchEvent: () => true },
  };
  return { createElement: () => frame, body: { appendChild: () => {} } };
}

describe('report frame sandbox (ETP-6779)', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('grants no script permission where the app listeners run inside the frame', async () => {
    const { reportFrameSandbox } = await loadModule();
    expect(reportFrameSandbox()).toBe(STRICT);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('adds allow-scripts only where the engine would otherwise drop the drill-down listeners', async () => {
    const { reportFrameSandbox } = await loadModule();
    expect(reportFrameSandbox(listenerBlockingDocument())).toBe(`${STRICT} allow-scripts`);
  });

  it('prints from one sandboxed frame and calls print once its content has loaded', async () => {
    const { printReportHtml } = await loadModule();
    printReportHtml('<html><body>first</body></html>');
    printReportHtml('<html><body>second</body></html>');

    const frames = document.querySelectorAll('iframe[data-report-print]');
    expect(frames).toHaveLength(1);
    expect(frames[0].getAttribute('sandbox')).toBe(STRICT);
    expect(frames[0].contentDocument.body.textContent).toBe('second');

    const print = vi.fn();
    frames[0].contentWindow.print = print;
    frames[0].contentWindow.onload();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('has the print handler in place before closing the document, which may fire load at once', async () => {
    const { printReportHtml } = await loadModule();
    const print = vi.fn();
    const win = {
      focus: () => {},
      print,
      // WebKit, with nothing left to load, fires `load` inside close().
      document: { open: () => {}, write: () => {}, close() { win.onload?.(); } },
    };
    const spy = vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(win);
    // Sandbox detection needs a real frame document; the print frame is the faked one.
    const sandboxDoc = vi.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get')
      .mockReturnValue({ addEventListener: () => {}, dispatchEvent: () => true });
    win.Event = Event;

    printReportHtml('<html></html>');

    expect(print).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    sandboxDoc.mockRestore();
  });
});
