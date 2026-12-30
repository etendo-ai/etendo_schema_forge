/**
 * Sandbox of the frames that show or print report HTML (ETP-6779). A report carries record names,
 * which are user input, so its document gets the least it needs:
 *
 * - `allow-same-origin`: the app writes the HTML into the frame and attaches the drill-down bridge.
 * - `allow-modals`: `print()` of the frame.
 * - `allow-scripts`: NOT granted, except where the engine would otherwise refuse to run the app's own
 *   listeners inside the frame (WebKit), which would break drill-down and print-on-load. Together with
 *   `allow-same-origin` it does not contain scripts, so there the protection against script is the
 *   template escaping; popups, forms and top navigation stay blocked.
 */
const BASE_SANDBOX = 'allow-same-origin allow-modals';

let detected;

/** Whether a listener attached by the app runs inside a frame that has no `allow-scripts`. */
function listenersRunWithoutScripts(doc) {
  const frame = doc.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  doc.body.appendChild(frame);
  let ran = false;
  frame.contentDocument.addEventListener('probe', () => { ran = true; });
  frame.contentDocument.dispatchEvent(new frame.contentWindow.Event('probe'));
  frame.remove();
  return ran;
}

export function reportFrameSandbox(doc = document) {
  detected ??= listenersRunWithoutScripts(doc) ? BASE_SANDBOX : `${BASE_SANDBOX} allow-scripts`;
  return detected;
}

/**
 * Prints report HTML from a hidden sandboxed frame. It replaces a `window.open` + `document.write`
 * popup, which was an unsandboxed document of the app origin.
 */
export function printReportHtml(html) {
  document.querySelector('iframe[data-report-print]')?.remove();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', reportFrameSandbox());
  frame.setAttribute('data-report-print', '');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  win.document.open();
  win.document.write(html);
  // Assigned after open() (which drops window listeners) and before close(): with nothing left to
  // load, WebKit fires `load` inside close().
  win.onload = () => {
    win.focus();
    win.print();
  };
  win.document.close();
}
