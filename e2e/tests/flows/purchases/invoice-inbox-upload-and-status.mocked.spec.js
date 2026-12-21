// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxConfirmPreview.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/index.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxPage.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxToolbar.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxTable.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxUploadTray.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxSelectionBar.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxUpload.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useProcessingRowsPoll.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxDiscard.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxDiscardDialog.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxRowActions.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxConfirmDialog.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInvoiceInboxConfirm.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxConfirmModel.js
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxCells.jsx
// @covers tools/app-shell/src/windows/custom/invoice-inbox/InvoiceInboxInvoiceLink.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Invoice Inbox — open from the Purchases menu, counters, ERROR rows first in "All", per-file uploads,
 * client-side refusals, PROCESSING placeholders refreshed by polling, disabled batch bar (mocked).
 *
 * `login()` grants every capability (incl. `invoiceInbox`) and full window access, so the menu
 * entry is offered. Every request under /sws/neo/invoice-inbox is answered here; routes are
 * installed AFTER login() so they win over its generic /sws/** stub.
 */

const SPEC = 'invoice-inbox';

const row = (id, status, extra = {}) => ({
  id, status, fileName: `${id}.pdf`, source: 'UPLOAD', created: '2026-08-10T09:30:00Z', ...extra,
});

function seedRows() {
  return [
    row('proc1', 'PROCESSING'),
    row('ready1', 'READY', { orderReference: 'F-100', grandTotalAmount: 100, invoiceDate: '2026-08-01', extractedName: 'Vendor A' }),
    row('review1', 'PENDING_REVIEW', { extractedName: 'Vendor B' }),
    row('err1', 'ERROR', { errorCode: 'UNREADABLE' }),
    row('conf1', 'CONFIRMED', { extractedName: 'Vendor C' }),
    row('disc1', 'DISCARDED'),
  ];
}

const PENDING = new Set(['PROCESSING', 'PENDING_REVIEW', 'READY']);

/** Evaluates the criteria the page sends (equals / inSet on status or id). */
function matches(rowData, criteria) {
  return criteria.every(({ fieldName, operator, value }) => {
    const actual = rowData[fieldName];
    return operator === 'inSet' ? value.includes(actual) : actual === value;
  });
}

async function installInboxMock(page, state) {
  state.listRequests = [];
  state.uploads = [];
  state.discards = [];
  state.confirms = [];
  state.confirmBodies = [];
  state.reviewTimes = [];
  state.inFlight = 0;
  state.maxInFlight = 0;
  state.invoiceSeq = 0;
  state.reprocesses = [];
  state.gates = [];
  await page.route(`**/sws/neo/${SPEC}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST' && url.pathname.endsWith('/upload')) {
      state.uploads.push(req.postData() ?? '');
      state.rows.unshift(row(`up${state.uploads.length}`, 'PROCESSING'));
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ results: [{ status: 'accepted', incomingDocumentId: `up${state.uploads.length}` }] }),
      });
      return;
    }
    // ETP-6615: review-time reports (upload share and panel time).
    if (req.method() === 'POST' && url.pathname.endsWith('/review-time')) {
      const body = req.postDataJSON();
      state.reviewTimes.push(body.entries);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ applied: body.entries.length, ignored: 0, results: [] }) });
      return;
    }
    const discard = url.pathname.match(/\/header\/([^/]+)\/action\/discard$/);
    if (req.method() === 'POST' && discard) {
      const id = decodeURIComponent(discard[1]);
      state.discards.push(id);
      if (state.refuse?.has(id)) {
        await route.fulfill({
          status: 409, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'not_discardable', message: 'Not discardable' } }),
        });
        return;
      }
      const target = state.rows.find((r) => r.id === id);
      if (target) { target.status = 'DISCARDED'; target.discardedAt = '2026-08-10T09:30:00Z'; }
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ id, status: 'DISCARDED', discardedAt: '2026-08-10T09:30:00Z', alreadyDiscarded: false }),
      });
      return;
    }
    if (req.method() === 'POST' && url.pathname.endsWith('/reprocess')) {
      const { ids } = JSON.parse(req.postData() ?? '{}');
      state.reprocesses.push(ids);
      for (const id of ids) {
        const target = state.rows.find((r) => r.id === id);
        if (target) { target.status = 'PROCESSING'; delete target.errorCode; }
      }
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ queued: ids.length, skipped: 0, results: ids.map((id) => ({ id, outcome: 'queued', status: 'PROCESSING' })) }),
      });
      return;
    }
    const review = url.pathname.match(/\/header\/([^/]+)\/action\/review$/);
    if (req.method() === 'GET' && review) {
      const id = decodeURIComponent(review[1]);
      const target = state.rows.find((r) => r.id === id);
      if (!target || state.reviewGone?.has(id)) {
        await route.fulfill({ status: 404, json: { error: { code: 'not_found' } } });
        return;
      }
      await route.fulfill({
        status: 200,
        json: {
          id, status: target.status, errorCode: target.errorCode, editable: true,
          currency: { id: 'EUR1', isoCode: 'EUR', symbol: '€', scale: 2 },
          document: { header: {}, lines: [], validation: { missing: [] }, ...state.reviewDocuments?.[id] },
        },
      });
      return;
    }
    const confirm = url.pathname.match(/\/header\/([^/]+)\/action\/confirm$/);
    if (req.method() === 'POST' && confirm) {
      const id = decodeURIComponent(confirm[1]);
      state.confirms.push(id);
      state.confirmBodies.push(req.postDataJSON());
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      await new Promise((resolve) => { setTimeout(resolve, state.confirmDelay ?? 120); });
      state.inFlight -= 1;
      const forced = state.confirmRefuse?.[id];
      if (forced === 'abort') { await route.abort('failed'); return; }
      if (forced) {
        await route.fulfill({ status: forced.status, contentType: 'application/json', body: JSON.stringify({ error: forced.error }) });
        return;
      }
      state.invoiceSeq += 1;
      const documentNo = state.docNos?.[id] ?? `FC${1000142 + state.invoiceSeq}`;
      const target = state.rows.find((r) => r.id === id);
      if (target) { target.status = 'CONFIRMED'; target.invoice = `inv-${id}`; target['invoice$documentNo'] = documentNo; }
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          id, status: 'CONFIRMED', invoice: { id: `inv-${id}`, documentNo, identifier: documentNo },
          adjusted: false, createdVendor: false, createdProducts: state.createdProducts?.[id] ?? 0,
          totalMismatch: Boolean(state.mismatch?.has(id)), alreadyConfirmed: false,
        }),
      });
      return;
    }
    if (req.method() === 'GET' && url.pathname.endsWith('/header')) {
      const q = url.searchParams;
      const criteria = JSON.parse(q.get('criteria') ?? '[]');
      state.listRequests.push({ criteria, noCount: q.get('_noCount'), sortBy: q.get('_sortBy') });
      const found = state.rows.filter((r) => matches(r, criteria));
      const start = Number(q.get('_startRow') ?? 0);
      const end = Number(q.get('_endRow') ?? found.length);
      const body = JSON.stringify({ response: { data: found.slice(start, end + 1), totalRows: found.length } });
      // The answer is computed NOW; a held request delivers it later (a late answer of a tab the user left).
      const gate = state.gates.find((g) => !g.released && q.get('_noCount') !== 'false' && g.match(criteria, q.get('_sortBy')));
      if (gate) {
        gate.hits += 1;
        await gate.promise;
        try {
          await route.fulfill({ status: 200, contentType: 'application/json', body });
        } catch {
          // The page aborted the request meanwhile: nothing to deliver.
        }
        gate.done = true;
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body });
      return;
    }
    await route.fallback();
  });
}

async function openInbox(page, state) {
  await login(page);
  await installInboxMock(page, state);
  // The entry lives inside the Purchases group: hover it open, then click the item.
  await page.getByTestId('menu-group-purchases').hover();
  await page.getByTestId('menu-item-invoice-inbox').click();
  // The hover-opened Purchases popover would keep covering the table while the mouse is on it.
  await page.mouse.move(900, 700);
  await expect(page.getByTestId('menu-item-goods-receipt')).toHaveCount(0);
  await expect(page).toHaveURL(/\/invoice-inbox/);
  await expect(page.getByTestId('invoice-inbox-page')).toBeVisible();
}

/** Holds the answer of every list-page request `match(criteria, sortBy)` accepts until `release()`. Count and by-id reads pass. */
function holdList(state, match) {
  const gate = { match, hits: 0, released: false, done: false };
  gate.promise = new Promise((resolve) => { gate.release = () => { gate.released = true; resolve(); }; });
  state.gates.push(gate);
  return gate;
}
const hasStatus = (status) => (criteria) => criteria.some((c) => c.fieldName === 'status' && (c.operator === 'inSet' ? c.value.includes(status) : c.value === status))
  && !criteria.some((c) => c.fieldName === 'id');
const isByIdRead = (r) => r.criteria.some((c) => c.fieldName === 'id' && c.operator === 'inSet');

const pdf = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 ${name}`) });

test.describe('Invoice Inbox', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('opens from the menu and shows a counter per tab', async ({ page }) => {
    await openInbox(page, state);
    // pending = PROCESSING + PENDING_REVIEW + READY = 3, error = 1, confirmed = 1, discarded = 1, all = 5
    await expect(page.getByTestId('invoice-inbox-filter-count-pending')).toHaveText('3');
    await expect(page.getByTestId('invoice-inbox-filter-count-error')).toHaveText('1');
    await expect(page.getByTestId('invoice-inbox-filter-count-confirmed')).toHaveText('1');
    await expect(page.getByTestId('invoice-inbox-filter-count-discarded')).toHaveText('1');
    await expect(page.getByTestId('invoice-inbox-filter-count-all')).toHaveText('5');
    expect(state.listRequests.some((r) => r.noCount === 'false')).toBe(true);
  });

  test('"All" lists every status but DISCARDED, in the server order (newest upload first by default)', async ({ page }) => {
    await openInbox(page, state);
    const docs = page.locator('[data-testid^="invoice-inbox-document-"]');
    await expect(docs).toHaveCount(5);
    await expect(page.getByTestId('invoice-inbox-document-err1')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-document-disc1')).toHaveCount(0);
    // The order is the server's: the page asks for it with `_sortBy` (no client-side "ERROR first" any more).
    expect(state.listRequests.some((r) => r.sortBy === '-created')).toBe(true);
    // ...and the DOM keeps exactly the order the mock returned (every seed row but DISCARDED).
    const expectedOrder = seedRows().filter((r) => r.status !== 'DISCARDED').map((r) => `invoice-inbox-document-${r.id}`);
    const domOrder = await docs.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    expect(domOrder).toEqual(expectedOrder);
  });

  test('the list header order, the tab labels and the closed date filter label follow the design', async ({ page }) => {
    await openInbox(page, state);
    await expect(page.getByTestId('invoice-inbox-filter-pending')).toContainText('Pendientes');
    await expect(page.getByTestId('invoice-inbox-filter-error')).toContainText('Con errores');
    await expect(page.getByTestId('invoice-inbox-filter-confirmed')).toContainText('Confirmadas');
    await expect(page.getByTestId('invoice-inbox-filter-discarded')).toContainText('Descartadas');
    await expect(page.getByTestId('invoice-inbox-filter-all')).toContainText('Todas');
    await expect(page.getByTestId('invoice-inbox-filter-date')).toContainText('Todas las fechas de carga');
    const expected = ['Fecha de carga', 'Documento', 'Proveedor', 'Nº factura', 'Fecha factura', 'Estado', 'Total'];
    // The shared table does not forward its data-testid to the DOM, so scope by the (single) table element.
    const table = page.locator('table').first();
    await expect(table.getByRole('columnheader', { name: 'Total' })).toBeVisible();
    const labels = await table.locator('th').evaluateAll((ths) => ths.map((th) => (th.textContent ?? '').replace(/[▲▼↑↓]/g, '').trim()).filter(Boolean));
    // Keep each expected label once, in the order the header renders them.
    const seen = labels.filter((l) => expected.includes(l));
    expect([...new Set(seen)]).toEqual(expected);
  });

  test('the "Fecha de carga" sort arrow shows only for a non-default order', async ({ page }) => {
    await openInbox(page, state);
    const header = (name) => page.locator('table').first().getByRole('columnheader', { name: new RegExp(`^${name}`) });
    // Default order (newest upload first): no arrow, yet the column still sorts on click.
    await expect(header('Fecha de carga')).toBeVisible();
    await expect(header('Fecha de carga')).not.toContainText(/[▲▼]/);
    // Sorting by another column shows the arrow on it...
    await header('Total').getByRole('button').click();
    await expect(header('Total')).toContainText(/[▲▼]/);
    // ...clicking "Fecha de carga" returns to its natural (newest first) order, which is the default again: no arrow anywhere...
    await header('Fecha de carga').getByRole('button').click();
    await expect(header('Total')).not.toContainText(/[▲▼]/);
    await expect(header('Fecha de carga')).not.toContainText(/[▲▼]/);
    // ...and clicking it once more flips to oldest first, a non-default order, so its arrow appears.
    await header('Fecha de carga').getByRole('button').click();
    await expect(header('Fecha de carga')).toContainText(/[▲▼]/);
  });

  test('every tab counter is a borderless rounded pill with the same accessible text', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-pending').click();
    const selected = page.getByTestId('invoice-inbox-filter-count-pending');
    const plain = page.getByTestId('invoice-inbox-filter-count-error');
    await expect(selected).toBeVisible();
    await expect(plain).toBeVisible();
    for (const counter of [selected, plain]) {
      await expect(counter).toHaveCSS('border-top-width', '0px');
      const radius = await counter.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
      expect(radius).toBeGreaterThanOrEqual(9);
    }
    // The number and its accessible text are kept on every tab.
    await expect(plain).toHaveText('1');
    await expect(page.getByTestId('invoice-inbox-filter-error')).toContainText('Con errores');
    await expect(page.getByTestId('invoice-inbox-filter-error').getByText(/1 documento/)).toHaveCount(1);
    // Selecting another tab keeps every counter borderless.
    await page.getByTestId('invoice-inbox-filter-error').click();
    await expect(page.getByTestId('invoice-inbox-filter-count-error')).toHaveCSS('border-top-width', '0px');
    await expect(page.getByTestId('invoice-inbox-filter-count-pending')).toHaveCSS('border-top-width', '0px');
  });

  test('the view-bar filters and "Actualizar" are 40px high', async ({ page }) => {
    await openInbox(page, state);
    const bar = page.getByTestId('invoice-inbox-view-bar');
    const boxes = {
      vendor: await bar.locator('> div').first().boundingBox(),
      date: await page.getByTestId('invoice-inbox-filter-date').boundingBox(),
      origin: await page.getByTestId('invoice-inbox-filter-origin').boundingBox(),
      refresh: await page.getByTestId('invoice-inbox-refresh').boundingBox(),
    };
    for (const [name, box] of Object.entries(boxes)) {
      expect(box, name).not.toBeNull();
      expect(box.height, name).toBeGreaterThanOrEqual(38);
      expect(box.height, name).toBeLessThanOrEqual(42);
    }
  });

  test('row metrics: 24px status tag, semibold (600) date, file name and Total, row ~57px', async ({ page }) => {
    await openInbox(page, state);
    const row = page.locator('tr').filter({ has: page.getByTestId('invoice-inbox-document-ready1') });
    const tag = await row.getByTestId('invoice-inbox-status-ready1').locator('.flex > *').first().boundingBox();
    expect(tag.height).toBeGreaterThanOrEqual(23.5);
    expect(tag.height).toBeLessThanOrEqual(24.5);
    await expect(row.getByTestId('invoice-inbox-received-ready1')).toHaveCSS('font-weight', '600');
    await expect(row.getByTestId('invoice-inbox-file-name-ready1')).toHaveCSS('font-weight', '600');
    await expect(row.locator('span.tabular-nums.font-semibold').last()).toHaveCSS('font-weight', '600');
    const rowBox = await row.boundingBox();
    expect(rowBox.height).toBeGreaterThanOrEqual(55);
    expect(rowBox.height).toBeLessThanOrEqual(59);
  });

  test('keyboard: Enter on a file-name button opens the review once; PROCESSING rows expose no such button', async ({ page }) => {
    await openInbox(page, state);
    // A PROCESSING row keeps its name as plain text: no button inside its document cell.
    await expect(page.getByTestId('invoice-inbox-document-proc1').getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-file-name-proc1').locator('xpath=self::button')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-document-proc1')).toBeVisible();
    const button = page.getByTestId('invoice-inbox-file-name-ready1');
    await expect(button).toHaveAccessibleName('Abrir revisión de ready1.pdf');
    await button.focus();
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('invoice-inbox-review-drawer')).toHaveCount(1);
    await expect(page.getByTestId('invoice-inbox-review-drawer')).toBeVisible();
  });

  test('the document icon follows the file type: pdf, image and generic', async ({ page }) => {
    state.rows.push(
      row('img1', 'READY', { fileName: 'scan.png' }),
      row('img2', 'READY', { fileName: 'photo.jpg' }),
    );
    await openInbox(page, state);
    const kindOf = (id) => page.getByTestId(`invoice-inbox-document-${id}`).locator('[data-file-kind]');
    await expect(kindOf('ready1')).toHaveAttribute('data-file-kind', 'pdf');
    await expect(kindOf('img1')).toHaveAttribute('data-file-kind', 'image');
    await expect(kindOf('img2')).toHaveAttribute('data-file-kind', 'image');
  });

  test('a tab shows only its status', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-discarded').click();
    await expect(page.getByTestId('invoice-inbox-document-disc1')).toBeVisible();
    await expect(page.locator('[data-testid^="invoice-inbox-document-"]')).toHaveCount(1);
  });

  test('uploading 3 files sends one request per file and the new rows show up in the list', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);
    await expect.poll(() => state.uploads.length).toBe(3);
    for (const body of state.uploads) expect(body).toContain('name="files"');
    // Every file was delivered: the tray stays with one accepted card per file and the "Completada"
    // chip until the user closes it with the X.
    const tray = page.getByTestId('invoice-inbox-upload-tray');
    await expect(tray).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-upload-complete')).toBeVisible();
    await expect(tray.locator('[data-status="accepted"]')).toHaveCount(3);
    await page.getByTestId('invoice-inbox-upload-close').click();
    await expect(tray).toHaveCount(0);
    for (const id of ['up1', 'up2', 'up3']) {
      await expect(page.getByTestId(`invoice-inbox-document-${id}`)).toBeVisible();
    }
  });

  test('with many uploads only the card list scrolls (at most ~3 rows tall); the tray header stays put', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles(Array.from({ length: 12 }, (_, i) => pdf(`f${i}.pdf`)));
    await expect.poll(() => state.uploads.length).toBe(12);
    const list = page.getByTestId('invoice-inbox-upload-tray-list');
    await expect(list).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-upload-complete')).toBeVisible();
    await expect(list.locator('[data-status="accepted"]')).toHaveCount(12);
    const { clientHeight, scrollHeight } = await list.evaluate((el) => ({ clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }));
    expect(clientHeight).toBeLessThanOrEqual(158);
    expect(scrollHeight).toBeGreaterThan(clientHeight);
    // The header is outside the scrolling region, so scrolling the list does not move it.
    const title = page.getByTestId('invoice-inbox-upload-title');
    const before = await title.boundingBox();
    await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const after = await title.boundingBox();
    expect(after.y).toBe(before.y);
    await expect(page.getByTestId('invoice-inbox-upload-item-11')).toBeInViewport();
  });

  test('an upload operation sends ONE review-time report with an equal ms share per delivered document', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);
    await expect.poll(() => state.uploads.length).toBe(3);
    await expect(page.getByTestId('invoice-inbox-upload-complete')).toBeVisible();
    await expect.poll(() => state.reviewTimes.length).toBe(1);
    const entries = state.reviewTimes[0];
    expect(entries.map((e) => e.id).sort()).toEqual(['up1', 'up2', 'up3']);
    expect(new Set(entries.map((e) => e.ms)).size).toBe(1);
    expect(entries[0].ms).toBeGreaterThan(0);
    expect(entries.every((e) => e.source === 'upload')).toBe(true);
  });

  test('a .webp next to a pdf: the pdf is uploaded and the toast names the .webp', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles([
      pdf('ok.pdf'), { name: 'photo.webp', mimeType: 'image/webp', buffer: Buffer.from('webp') },
    ]);
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'photo.webp' })).toBeVisible();
    await expect.poll(() => state.uploads.length).toBe(1);
    expect(state.uploads[0]).toContain('ok.pdf');
    expect(state.uploads[0]).not.toContain('photo.webp');
  });

  // ETP-6843: one notice per refusal reason, naming the file, long enough to read (10 s), with a close button.
  test('several files with a wrong format: ONE toast in Spanish names every refused file, the valid ones still upload', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles([
      pdf('ok1.pdf'), pdf('ok2.pdf'),
      { name: 'carta.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('docx') },
      { name: 'foto.webp', mimeType: 'image/webp', buffer: Buffer.from('webp') },
    ]);
    const toast = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: 'archivos no se han cargado' });
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText('2 archivos no se han cargado (carta.docx, foto.webp): solo se aceptan archivos PDF, JPG o PNG.');
    await expect.poll(() => state.uploads.length).toBe(2);
    expect(state.uploads.join('')).not.toContain('carta.docx');
    // Still readable after the old 4 s default.
    await page.waitForTimeout(5_000);
    await expect(toast).toBeVisible();
    await expect(toast.getByRole('button', { name: /close|cerrar/i })).toBeVisible();
  });

  test('one wrong-format file among valid ones names it in the singular form', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles([
      pdf('ok.pdf'), { name: 'carta.docx', mimeType: 'application/msword', buffer: Buffer.from('doc') },
    ]);
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'carta.docx' });
    await expect(toast).toContainText('carta.docx no se ha cargado: solo se aceptan archivos PDF, JPG o PNG.');
    await expect.poll(() => state.uploads.length).toBe(1);
  });

  // ETP-6843: the review panel is a modal over the page; a file dropped behind it used to be ignored in silence
  // (and, without a guard, the browser would open the file). Now an info toast says why and nothing is uploaded.
  test('a file dropped while the review panel is open shows an info toast, uploads nothing and the page stays put', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-name-ready1').click();
    await expect(page.getByTestId('invoice-inbox-review-drawer')).toBeVisible();
    const startUrl = page.url();
    const dataTransfer = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['%PDF-1.4 dropped'], 'soltado.pdf', { type: 'application/pdf' }));
      return dt;
    });
    await page.getByTestId('invoice-inbox-dropzone').dispatchEvent('drop', { dataTransfer });
    const toast = page.locator('[data-sonner-toast][data-type="info"]').filter({ hasText: 'Cierra el panel para cargar archivos.' });
    await expect(toast).toHaveCount(1);
    expect(state.uploads).toHaveLength(0);
    await expect(page.getByTestId('invoice-inbox-upload-tray')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-review-drawer')).toBeVisible();
    expect(page.url()).toBe(startUrl);
    // Closing the panel turns the drop zone back on.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('invoice-inbox-review-drawer')).toHaveCount(0);
    await page.getByTestId('invoice-inbox-dropzone').dispatchEvent('drop', { dataTransfer });
    await expect.poll(() => state.uploads.length).toBe(1);
  });

  test('21 files: a toast warns and no request is sent', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles(Array.from({ length: 21 }, (_, i) => pdf(`f${i}.pdf`)));
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: /20/ })).toBeVisible();
    expect(state.uploads).toHaveLength(0);
    await expect(page.getByTestId('invoice-inbox-upload-tray')).toHaveCount(0);
  });

  test('PROCESSING rows show placeholders and a poll replaces them with the read values', async ({ page }) => {
    await openInbox(page, state);
    const procRow = page.getByTestId('invoice-inbox-document-proc1');
    await expect(procRow).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-status-proc1')).toBeVisible();
    // Reader finishes: the next poll by id answers READY with data.
    const idx = state.rows.findIndex((r) => r.id === 'proc1');
    state.rows[idx] = row('proc1', 'READY', { orderReference: 'F-POLLED', extractedName: 'Polled SL' });
    await expect(page.getByText('F-POLLED')).toBeVisible({ timeout: 15_000 });
    expect(state.listRequests.some((r) => r.criteria.some((c) => c.fieldName === 'id' && c.operator === 'inSet'))).toBe(true);
  });

  test('the batch bar shows the selection with Discard and Confirm enabled for a confirmable row; Confirm is disabled, with its tooltip, for an unreadable one', async ({ page }) => {
    await openInbox(page, state);
    const reviewRow = page.locator('tr').filter({ has: page.getByTestId('invoice-inbox-document-review1') });
    await reviewRow.getByRole('checkbox').check({ force: true });
    await expect(page.getByTestId('invoice-inbox-selection-bar')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-bulk-mark-review')).toBeDisabled();
    await expect(page.getByTestId('invoice-inbox-bulk-confirm')).toBeEnabled();
    await expect(page.getByTestId('invoice-inbox-bulk-discard')).toBeEnabled();
    await reviewRow.getByRole('checkbox').uncheck({ force: true });
    await page.locator('tr').filter({ has: page.getByTestId('invoice-inbox-document-err1') }).getByRole('checkbox').check({ force: true });
    await expect(page.getByTestId('invoice-inbox-bulk-confirm')).toBeDisabled();
    await expect(page.getByTestId('invoice-inbox-bulk-confirm').locator('xpath=..')).toHaveAttribute('title', 'Ninguno de los documentos seleccionados se puede confirmar');
  });

  const rowOf = (page, id) => page.locator('tr').filter({ has: page.getByTestId(`invoice-inbox-document-${id}`) });

  test('select two rows, confirm in the dialog: one POST per row, a toast and updated counters', async ({ page }) => {
    await openInbox(page, state);
    await rowOf(page, 'ready1').getByRole('checkbox').check({ force: true });
    await rowOf(page, 'review1').getByRole('checkbox').check({ force: true });
    await page.getByTestId('invoice-inbox-bulk-discard').click();
    await expect(page.getByTestId('invoice-inbox-discard-dialog')).toBeVisible();
    await page.getByTestId('invoice-inbox-discard-confirm').click();
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-discard-dialog')).toHaveCount(0);
    expect([...state.discards].sort()).toEqual(['ready1', 'review1']);
    // pending 3 -> 1 (PROCESSING left), discarded 1 -> 3
    await expect(page.getByTestId('invoice-inbox-filter-count-pending')).toHaveText('1');
    await expect(page.getByTestId('invoice-inbox-filter-count-discarded')).toHaveText('3');
    await expect(page.getByTestId('invoice-inbox-selection-bar')).toHaveCount(0);
  });

  test('a 409 on one row: the other is discarded and a warning toast shows', async ({ page }) => {
    state.refuse = new Set(['review1']);
    await openInbox(page, state);
    await rowOf(page, 'ready1').getByRole('checkbox').check({ force: true });
    await rowOf(page, 'review1').getByRole('checkbox').check({ force: true });
    await page.getByTestId('invoice-inbox-bulk-discard').click();
    await page.getByTestId('invoice-inbox-discard-confirm').click();
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-discard-dialog')).toHaveCount(0);
    expect([...state.discards].sort()).toEqual(['ready1', 'review1']);
    await expect(page.getByTestId('invoice-inbox-filter-count-discarded')).toHaveText('2');
    await expect(page.getByTestId('invoice-inbox-filter-count-pending')).toHaveText('2');
  });

  test('the row trash (revealed on hover) discards that single row after confirming', async ({ page }) => {
    await openInbox(page, state);
    const target = rowOf(page, 'err1');
    await target.hover();
    await target.getByTestId('invoice-inbox-row-discard-err1').click();
    await expect(page.getByTestId('invoice-inbox-discard-dialog-title')).toBeVisible();
    await page.getByTestId('invoice-inbox-discard-confirm').click();
    await expect.poll(() => state.discards).toEqual(['err1']);
    await expect(page.getByTestId('invoice-inbox-filter-count-discarded')).toHaveText('2');
  });

  test('CONFIRMED and PROCESSING rows have no trash on hover', async ({ page }) => {
    await openInbox(page, state);
    const confirmed = rowOf(page, 'conf1');
    await confirmed.hover();
    await expect(confirmed.getByTestId('invoice-inbox-row-edit-conf1')).toBeVisible();
    await expect(confirmed.getByTestId('invoice-inbox-row-discard-conf1')).toHaveCount(0);
    await expect(rowOf(page, 'proc1').getByTestId('invoice-inbox-row-actions-proc1')).toHaveCount(0);
  });

  test('on hover the Total amount gives way to exactly the three actions, anchored at the cell right edge; no sideways scroll at 1440px', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    state.rows.push(
      row('big1', 'READY', { currency: 'EUR', grandTotalAmount: 1234567.89, invoiceDate: '2026-08-01', extractedName: 'Vendor Big' }),
      row('neg1', 'READY', { currency: 'EUR', grandTotalAmount: -1234567.89, invoiceDate: '2026-08-01', extractedName: 'Vendor Neg' }),
    );
    await openInbox(page, state);
    for (const [id, text] of [['ready1', '100'], ['big1', '1.234.567,89'], ['neg1', '1.234.567,89']]) {
      const target = rowOf(page, id);
      const amount = target.getByTestId(`invoice-inbox-total-${id}`);
      const band = target.getByTestId(`invoice-inbox-row-actions-${id}`);
      // At rest: the amount shows, the band is in the DOM but transparent.
      await page.mouse.move(0, 0);
      await expect(amount, id).toHaveCSS('opacity', '1');
      await expect(amount, id).toContainText(text);
      await expect(band, id).toHaveCSS('opacity', '0');
      // The transparent band must not swallow clicks meant for the row.
      await expect(band, id).toHaveCSS('pointer-events', 'none');
      // Hover: the amount is replaced (opacity 0, still in the DOM with its text) by the three buttons.
      await target.hover();
      await expect(amount, id).toHaveCSS('opacity', '0');
      await expect(amount, id).toContainText(text);
      await expect(band, id).toHaveCSS('opacity', '1');
      await expect(band, id).toHaveCSS('pointer-events', 'auto');
      for (const action of ['edit', 'reprocess', 'discard']) {
        await expect(band.getByTestId(`invoice-inbox-row-${action}-${id}`), `${id} ${action}`).toBeVisible();
      }
      await expect(band.locator('button'), id).toHaveCount(3);
      await expect(target.getByTestId(`invoice-inbox-row-more-${id}`), id).toHaveCount(0);
      // The band lies inside the Total cell, anchored at its right edge.
      const [b, c] = [await band.boundingBox(), await target.locator('td').last().boundingBox()];
      expect(b, id).not.toBeNull();
      expect(c, id).not.toBeNull();
      expect(b.x, id).toBeGreaterThanOrEqual(c.x - 0.5);
      expect(b.y, id).toBeGreaterThanOrEqual(c.y - 0.5);
      expect(b.y + b.height, id).toBeLessThanOrEqual(c.y + c.height + 0.5);
      // Right-anchored at the cell's content edge (its own right padding is the only gap).
      const padRight = await target.locator('td').last().evaluate((el) => parseFloat(getComputedStyle(el).paddingRight) || 0);
      expect(Math.abs((b.x + b.width) - (c.x + c.width - padRight)), `${id}: band ${JSON.stringify(b)} cell ${JSON.stringify(c)} padRight ${padRight}`).toBeLessThanOrEqual(1);
    }
    // No horizontal scroll: no ancestor of the table overflows sideways.
    const overflow = await page.locator('table').first().evaluate((table) => {
      const out = [];
      for (let el = table.parentElement; el; el = el.parentElement) {
        if (el.scrollWidth - el.clientWidth > 0) out.push(el.tagName + '.' + el.className);
      }
      return out;
    });
    expect(overflow).toEqual([]);
  });

  test('keyboard: focusing a control inside the row reveals the actions and hides the amount', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openInbox(page, state);
    const target = rowOf(page, 'ready1');
    const amount = target.getByTestId('invoice-inbox-total-ready1');
    const band = target.getByTestId('invoice-inbox-row-actions-ready1');
    await page.mouse.move(0, 0);
    await expect(amount).toHaveCSS('opacity', '1');
    await expect(band).toHaveCSS('opacity', '0');
    await target.getByTestId('invoice-inbox-file-name-ready1').focus();
    // Tab through the row: the first action button must be reachable, passing only controls of this row.
    const path = [];
    for (let n = 0; n < 4; n += 1) {
      await page.keyboard.press('Tab');
      path.push(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName));
      if (path.at(-1) === 'invoice-inbox-row-edit-ready1') break;
    }
    expect(path.at(-1), `focus path: ${path.join(' > ')}`).toBe('invoice-inbox-row-edit-ready1');
    await expect(band).toHaveCSS('opacity', '1');
    await expect(amount).toHaveCSS('opacity', '0');
    await expect(amount).toContainText('100');
  });

  test('CONFIRMED and DISCARDED rows offer only edit; PROCESSING keeps its amount slot and has no band', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openInbox(page, state);
    const confirmed = rowOf(page, 'conf1');
    await confirmed.hover();
    const confirmedBand = confirmed.getByTestId('invoice-inbox-row-actions-conf1');
    await expect(confirmedBand).toHaveCSS('opacity', '1');
    await expect(confirmedBand.locator('button')).toHaveCount(1);
    await expect(confirmed.getByTestId('invoice-inbox-row-edit-conf1')).toBeVisible();
    await expect(confirmed.getByTestId('invoice-inbox-row-reprocess-conf1')).toHaveCount(0);
    await expect(confirmed.getByTestId('invoice-inbox-row-discard-conf1')).toHaveCount(0);
    const processing = rowOf(page, 'proc1');
    await processing.hover();
    await expect(processing.getByTestId('invoice-inbox-row-actions-proc1')).toHaveCount(0);
    // A PROCESSING row's Total is a shimmer placeholder: it stays in place, fully opaque, on hover and on focus.
    const procTotal = processing.getByTestId('invoice-inbox-total-proc1');
    await expect(procTotal).toBeVisible();
    await expect(procTotal).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await page.getByTestId('invoice-inbox-filter-discarded').click();
    const discarded = rowOf(page, 'disc1');
    await expect(discarded).toBeVisible();
    await discarded.hover();
    const discardedBand = discarded.getByTestId('invoice-inbox-row-actions-disc1');
    await expect(discardedBand).toHaveCSS('opacity', '1');
    await expect(discardedBand.locator('button')).toHaveCount(1);
    await expect(discarded.getByTestId('invoice-inbox-row-edit-disc1')).toBeVisible();
    await expect(discarded.getByTestId('invoice-inbox-row-reprocess-disc1')).toHaveCount(0);
    await expect(discarded.getByTestId('invoice-inbox-row-discard-disc1')).toHaveCount(0);
  });
});

test.describe('Invoice Inbox — stale list on tab / sort change and polled status changes', () => {
  let state;
  const docs = (page) => page.locator('[data-testid^="invoice-inbox-document-"]');
  const skeleton = (page) => page.getByTestId('invoice-inbox-table-loading');
  const progress = (page) => page.getByTestId('invoice-inbox-progress-bar');
  const rowOf = (page, id) => page.locator('tr').filter({ has: page.getByTestId(`invoice-inbox-document-${id}`) });
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('a tab change drops the previous rows at once and shows the skeleton, with no progress bar', async ({ page }) => {
    await openInbox(page, state);
    await expect(docs(page)).toHaveCount(5);
    const gate = holdList(state, hasStatus('DISCARDED'));
    await page.getByTestId('invoice-inbox-filter-discarded').click();
    await expect.poll(() => gate.hits).toBe(1);
    await expect(docs(page)).toHaveCount(0);
    await expect(skeleton(page)).toBeVisible();
    await expect(progress(page)).toHaveCount(0);
    gate.release();
    await expect(page.getByTestId('invoice-inbox-document-disc1')).toBeVisible();
    await expect(docs(page)).toHaveCount(1);
    await expect(skeleton(page)).toHaveCount(0);
  });

  test('a sort change drops the previous rows at once and shows the skeleton, with no progress bar', async ({ page }) => {
    await openInbox(page, state);
    await expect(docs(page)).toHaveCount(5);
    const gate = holdList(state, (criteria, sortBy) => sortBy === '-grandTotalAmount');
    await page.locator('table').first().getByRole('columnheader', { name: /^Total/ }).getByRole('button').click();
    await expect.poll(() => gate.hits).toBe(1);
    await expect(docs(page)).toHaveCount(0);
    await expect(skeleton(page)).toBeVisible();
    await expect(progress(page)).toHaveCount(0);
    gate.release();
    await expect(docs(page)).toHaveCount(5);
    await expect(skeleton(page)).toHaveCount(0);
  });

  test('a late answer of the previous tab does not overwrite the current tab', async ({ page }) => {
    await openInbox(page, state);
    const gate = holdList(state, hasStatus('CONFIRMED'));
    await page.getByTestId('invoice-inbox-filter-confirmed').click();
    await expect.poll(() => gate.hits).toBe(1);
    await page.getByTestId('invoice-inbox-filter-discarded').click();
    await expect(page.getByTestId('invoice-inbox-document-disc1')).toBeVisible();
    gate.release();
    await expect.poll(() => gate.done).toBe(true);
    await expect(page.getByTestId('invoice-inbox-document-disc1')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-document-conf1')).toHaveCount(0);
    await expect(docs(page)).toHaveCount(1);
  });

  test('a polled row that settles outside the active tab is refetched with the tab criteria and leaves without "Actualizar"', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-error').click();
    const target = rowOf(page, 'err1');
    await target.hover();
    await target.getByTestId('invoice-inbox-row-reprocess-err1').click();
    await page.getByTestId('invoice-inbox-reprocess-confirm').click();
    await expect.poll(() => state.reprocesses).toEqual([['err1']]);
    await page.getByTestId('invoice-inbox-filter-pending').click();
    await expect(page.getByTestId('invoice-inbox-document-err1')).toBeVisible();
    // The reader fails: the next poll finds ERROR, which is not a Pendientes status.
    const before = state.listRequests.length;
    const idx = state.rows.findIndex((r) => r.id === 'err1');
    state.rows[idx] = row('err1', 'ERROR', { errorCode: 'UNREADABLE' });
    await expect(page.getByTestId('invoice-inbox-document-err1')).toHaveCount(0, { timeout: 20_000 });
    const after = state.listRequests.slice(before);
    expect(after.some(isByIdRead)).toBe(true);
    expect(after.some((r) => !isByIdRead(r) && r.noCount !== 'false' && hasStatus('PENDING_REVIEW')(r.criteria))).toBe(true);
    await expect(page.getByTestId('invoice-inbox-document-proc1')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-filter-count-error')).toHaveText('1');
  });

  test('with the review panel open, a polled row that settles outside the tab only refreshes the counters; the list is refetched after closing', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-pending').click();
    await expect(page.getByTestId('invoice-inbox-document-proc1')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-filter-count-error')).toHaveText('1');
    await rowOf(page, 'ready1').getByTestId('invoice-inbox-document-ready1').click();
    const drawer = page.getByTestId('invoice-inbox-review-drawer');
    const position = page.getByTestId('invoice-inbox-review-position');
    await expect(drawer).toBeVisible();
    // No "n de total" counter any more.
    await expect(position).toHaveCount(0);
    const pageReads = () => state.listRequests.filter((r) => !isByIdRead(r) && r.noCount !== 'false' && hasStatus('PENDING_REVIEW')(r.criteria)).length;
    const idPolls = () => state.listRequests.filter(isByIdRead).length;
    const basePages = pageReads();
    const basePolls = idPolls();
    // The reader fails: the next poll finds ERROR, which is not a Pendientes status.
    const idx = state.rows.findIndex((r) => r.id === 'proc1');
    state.rows[idx] = row('proc1', 'ERROR', { errorCode: 'UNREADABLE' });
    await expect(page.getByTestId('invoice-inbox-filter-count-error')).toHaveText('2', { timeout: 20_000 });
    expect(idPolls()).toBeGreaterThan(basePolls);
    // No page-1 reset; the open document stays open (its index may move as a row ahead of it becomes reviewable).
    expect(pageReads()).toBe(basePages);
    await expect(page.getByTestId('invoice-inbox-document-proc1')).toBeVisible();
    // The settled row stays in the list (now reviewable, so the total grows) and the open document keeps its place.
    await expect(position).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await page.getByTestId('invoice-inbox-review-close').click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-document-proc1')).toHaveCount(0, { timeout: 10_000 });
    expect(pageReads()).toBeGreaterThan(basePages);
    await expect(page.getByTestId('invoice-inbox-document-ready1')).toBeVisible();
  });

  test('a row that is still PROCESSING does not refetch the list on every poll', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-pending').click();
    await expect(page.getByTestId('invoice-inbox-document-proc1')).toBeVisible();
    await expect(skeleton(page)).toHaveCount(0);
    const pageReads = () => state.listRequests.filter((r) => !isByIdRead(r) && r.noCount !== 'false').length;
    const idPolls = () => state.listRequests.filter(isByIdRead).length;
    const basePolls = idPolls();
    const basePages = pageReads();
    // Two polls (2.5 s each, the fast phase), the row stays PROCESSING.
    await expect.poll(idPolls, { timeout: 20_000 }).toBeGreaterThanOrEqual(basePolls + 2);
    expect(pageReads()).toBe(basePages);
    await expect(page.getByTestId('invoice-inbox-document-proc1')).toBeVisible();
  });

  test('PROCESSING rows show their stage (En cola / Leyendo) under the tag and the labels go when the poll settles them (ETP-6615)', async ({ page }) => {
    state.rows = [
      row('q1', 'PROCESSING', { processingStage: 'queued' }),
      row('r1', 'PROCESSING', { processingStage: 'reading' }),
      row('plain1', 'PROCESSING'),
    ];
    await openInbox(page, state);
    await expect(page.getByTestId('invoice-inbox-status-stage-q1')).toHaveText('En cola');
    await expect(page.getByTestId('invoice-inbox-status-stage-r1')).toHaveText('Leyendo');
    await expect(page.getByTestId('invoice-inbox-status-stage-plain1')).toHaveCount(0);
    // The reader finishes: the next poll returns both rows as PENDING_REVIEW, and the stage labels disappear.
    state.rows = state.rows.map((r) => (r.id === 'plain1' ? r : row(r.id, 'PENDING_REVIEW', { extractedName: 'Vendor Z' })));
    await expect(page.getByTestId('invoice-inbox-status-stage-q1')).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByTestId('invoice-inbox-status-stage-r1')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-document-q1')).toBeVisible();
  });

  test('after discarding a row in Errores, Descartadas never shows Con error rows: skeleton first, then discarded rows', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-error').click();
    await expect(page.getByTestId('invoice-inbox-document-err1')).toBeVisible();
    const gate = holdList(state, hasStatus('DISCARDED'));
    const target = rowOf(page, 'err1');
    await target.hover();
    await target.getByTestId('invoice-inbox-row-discard-err1').click();
    await page.getByTestId('invoice-inbox-discard-confirm').click();
    await page.getByTestId('invoice-inbox-filter-discarded').click();
    await expect.poll(() => gate.hits).toBe(1);
    await expect(skeleton(page)).toBeVisible();
    await expect(docs(page)).toHaveCount(0);
    await expect(progress(page)).toHaveCount(0);
    gate.release();
    await expect(page.getByTestId('invoice-inbox-document-disc1')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-document-err1')).toBeVisible();
    await expect(docs(page)).toHaveCount(2);
    await expect(page.getByTestId('invoice-inbox-status-err1')).not.toContainText('Con error');
    await expect(page.getByTestId('invoice-inbox-status-err1')).toContainText('Descartad');
    expect(state.discards).toEqual(['err1']);
  });
});

test.describe('Invoice Inbox — batch confirm', () => {
  let state;
  const toasts = (page) => page.locator('[data-sonner-toast]');
  const pick = async (page, ...ids) => {
    for (const id of ids) await page.locator('tr').filter({ has: page.getByTestId(`invoice-inbox-document-${id}`) }).getByRole('checkbox').check({ force: true });
  };
  const openConfirm = async (page) => {
    await page.getByTestId('invoice-inbox-bulk-confirm').click();
    await expect(page.getByTestId('invoice-inbox-confirm-dialog')).toBeVisible();
  };

  test.beforeEach(() => {
    state = { rows: seedRows(), confirmRefuse: {}, docNos: {}, mismatch: new Set(), createdProducts: {} };
    state.rows.push(row('cf1', 'ERROR', { errorCode: 'CONFIRM_FAILED', grandTotalAmount: 40, invoiceDate: '2026-08-02' }));
    state.rows.find((r) => r.id === 'review1').grandTotalAmount = 50;
  });

  test('two rows go ONE AT A TIME in list order; the toast gives the numbering range and the counters, the rows and their link update', async ({ page }) => {
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await expect(page.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveText('¿Confirmar 2 facturas?');
    await expect(page.getByTestId('invoice-inbox-confirm-dialog-body')).toHaveText('Los documentos se registrarán en Etendo con los datos y las asociaciones que has revisado.');
    // No amounts, vendors or summary table; the buttons read Cancelar / Confirmar.
    await expect(page.getByTestId('invoice-inbox-confirm-totals')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-confirm-dialog')).not.toContainText('150');
    await expect(page.getByTestId('invoice-inbox-confirm-cancel')).toHaveText('Cancelar');
    await expect(page.getByTestId('invoice-inbox-confirm-confirm')).toHaveText('Confirmar');
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    await expect(page.getByTestId('invoice-inbox-confirm-dialog')).toHaveCount(0);
    expect(state.confirms).toEqual(['ready1', 'review1']);
    // ETP-6615: the time in the dialog is split equally: both documents carry the same positive shareMs.
    expect(state.confirmBodies).toHaveLength(2);
    expect(state.confirmBodies[0].timing.shareMs).toBeGreaterThan(0);
    expect(state.confirmBodies[1].timing.shareMs).toBe(state.confirmBodies[0].timing.shareMs);
    expect(state.maxInFlight).toBe(1);
    await expect(toasts(page).filter({ hasText: '2 facturas registradas en Etendo' })).toContainText('FC1000143 a FC1000144');
    await expect(page.getByTestId('invoice-inbox-selection-bar')).toHaveCount(0);
    // confirmed 1 -> 3, pending (PROCESSING + READY + PENDING_REVIEW) 3 -> 1
    await expect(page.getByTestId('invoice-inbox-filter-count-confirmed')).toHaveText('3');
    await expect(page.getByTestId('invoice-inbox-filter-count-pending')).toHaveText('1');
  });

  test('a CONFIRMED row shows "{doc} · Completada" as a link to its purchase invoice, and clicking it does not open the review panel', async ({ page }) => {
    state.rows.find((r) => r.id === 'conf1').invoice = 'inv-conf1';
    state.rows.find((r) => r.id === 'conf1')['invoice$documentNo'] = 'FC77';
    await openInbox(page, state);
    const link = page.getByTestId('invoice-inbox-status-reason-conf1');
    await expect(link).toHaveText('FC77 · Completada');
    await expect(link).toHaveAttribute('href', /\/purchase-invoice\/inv-conf1$/);
    await link.click();
    await expect(page.getByTestId('invoice-inbox-review-drawer')).toHaveCount(0);
    await expect(page).toHaveURL(/\/purchase-invoice\/inv-conf1/);
  });

  test('non contiguous numbers are listed, not shown as a range', async ({ page }) => {
    state.docNos = { ready1: 'FC10', review1: 'FC12' };
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    const toast = toasts(page).filter({ hasText: '2 facturas registradas en Etendo' });
    await expect(toast).toContainText('FC10, FC12');
    await expect(toast).not.toContainText(' a FC12');
  });

  test('the dialog counts skipped rows, a failed row does not stop the others and the toast is a warning with its reason', async ({ page }) => {
    state.confirmRefuse = { review1: { status: 409, error: { code: 'duplicate_invoice' } } };
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1', 'err1');
    await openConfirm(page);
    await expect(page.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveText('¿Confirmar 2 facturas?');
    const skipped = page.getByTestId('invoice-inbox-confirm-skipped');
    await expect(skipped).toContainText('1 documento seleccionado');
    // The skipped note is the shared warning banner: role status, no dismiss button.
    await expect(skipped).toHaveAttribute('role', 'status');
    await expect(skipped.getByRole('button')).toHaveCount(0);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    const toast = toasts(page).filter({ hasText: '1 no se pudo confirmar' });
    await expect(toast).toContainText('ya existe una factura de este proveedor con el mismo número');
    // The unreadable row is never sent.
    expect(state.confirms).toEqual(['ready1', 'review1']);
  });

  for (const [name, error, text] of [
    ['closed period', { code: 'confirm_failed', detailCode: 'refused', detailParams: { message: 'The Period does not exist or it is not opened', messageKeys: ['PeriodNotAvailable'] } }, 'El período contable de la fecha del documento no está abierto.'],
    ['invalid tax id', { code: 'confirm_failed', detailCode: 'step_failed', detailParams: { step: 'vendor', reason: 'The tax ID check digit does not match. Review the number.' } }, 'Nuevo proveedor: El dígito de control no coincide. Revisa el número.'],
  ]) {
    test(`batch confirm refused with ${name}: the toast shows the localized Spanish reason`, async ({ page }) => {
      state.confirmRefuse = { ready1: { status: 422, error } };
      await openInbox(page, state);
      await pick(page, 'ready1');
      await openConfirm(page);
      await page.getByTestId('invoice-inbox-confirm-confirm').click();
      const toast = toasts(page).filter({ hasText: text });
      await expect(toast).toBeVisible();
      await expect(toast).not.toContainText('check digit');
    });
  }

  test('a partial batch toast names the real reason (not the generic text) and is still visible after 5 seconds', async ({ page }) => {
    state.confirmRefuse = {
      review1: { status: 422, error: { code: 'confirm_failed', detailCode: 'refused', detailParams: { message: 'Periodo contable cerrado' } } },
    };
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    const toast = toasts(page).filter({ hasText: '1 no se pudo confirmar' });
    await expect(toast).toContainText('Periodo contable cerrado');
    await expect(toast).not.toContainText('no se pudo crear la factura');
    expect(state.confirms).toEqual(['ready1', 'review1']);
    // Problem toasts last 10 s (the global default is ~4 s). A real 5 s wait leaves a 5 s margin on both
    // sides of the threshold; the page also polls and animates, so a fake clock would only add risk here.
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(5000);
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('Periodo contable cerrado');
  });

  test('a stopping code (the feature flag is off) stops the run: the rest is reported as unsent', async ({ page }) => {
    state.confirmRefuse = { ready1: { status: 403, error: { code: 'feature_disabled' } } };
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    const toast = toasts(page).filter({ hasText: '1 sin confirmar' });
    await expect(toast).toBeVisible();
    expect(state.confirms).toEqual(['ready1']);
  });

  test('a network failure stops the run and tells the user', async ({ page }) => {
    state.confirmRefuse = { ready1: 'abort' };
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    await expect(toasts(page).filter({ hasText: '1 sin confirmar' })).toBeVisible();
    expect(state.confirms).toEqual(['ready1']);
  });

  test('while it runs the dialog shows the progress and ignores Escape', async ({ page }) => {
    state.confirmDelay = 700;
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    await expect(page.getByTestId('invoice-inbox-confirm-dialog-body')).toContainText(/Confirmando \d de 2/);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('invoice-inbox-confirm-dialog')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-confirm-confirm')).toBeDisabled();
    await expect(page.getByTestId('invoice-inbox-confirm-dialog')).toHaveCount(0, { timeout: 10_000 });
    expect(state.confirms).toEqual(['ready1', 'review1']);
  });

  test('a failed confirm (ERROR / CONFIRM_FAILED) is confirmable again from the batch bar', async ({ page }) => {
    await openInbox(page, state);
    await pick(page, 'cf1');
    await expect(page.getByTestId('invoice-inbox-bulk-confirm')).toBeEnabled();
    await openConfirm(page);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    await expect(toasts(page).filter({ hasText: 'Factura registrada en Etendo' })).toBeVisible();
    expect(state.confirms).toEqual(['cf1']);
  });

  test('a row whose live review 404s (confirmed by someone else) is skipped; the other row still confirms', async ({ page }) => {
    state.reviewGone = new Set(['ready1']);
    await openInbox(page, state);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await expect(page.getByTestId('invoice-inbox-confirm-skipped')).toBeVisible();
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    await expect(toasts(page).filter({ hasText: 'Factura registrada en Etendo' })).toBeVisible();
    expect(state.confirms).toEqual(['review1']);
  });

  test('new products and a printed-total mismatch are announced in the toast only; the dialog has no such notes', async ({ page }) => {
    state.rows.find((r) => r.id === 'ready1').newProducts = 2;
    state.rows.find((r) => r.id === 'ready1').totalMismatch = 'Y';
    state.createdProducts = { ready1: 2 };
    state.mismatch = new Set(['ready1']);
    // The dialog warns from the LIVE review (printed total 121 vs lines 100 + 21 % = 121 would not): lines
    // add up to 100, the printed total says 150.
    state.reviewDocuments = { ready1: { header: { totalSource: 'printed', totalAmount: 150 }, lines: [{ index: 0, quantity: 1, unitPrice: 100, taxRate: 0, tax: { state: 'resolved', rate: 0 } }] } };
    await openInbox(page, state);
    await pick(page, 'ready1');
    await openConfirm(page);
    await expect(page.getByTestId('invoice-inbox-confirm-new-products')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-confirm-mismatch')).toHaveCount(0);
    await page.getByTestId('invoice-inbox-confirm-confirm').click();
    const toast = toasts(page).filter({ hasText: 'Factura registrada en Etendo' });
    await expect(toast).toContainText('2 productos creados');
    await expect(toast).toContainText('1 con total distinto al impreso');
  });

  test('a stale list-row mismatch flag does not warn when the live review lines match the printed total', async ({ page }) => {
    state.rows.find((r) => r.id === 'ready1').totalMismatch = 'Y';
    state.reviewDocuments = { ready1: { header: { totalSource: 'printed', totalAmount: 100 }, lines: [{ index: 0, quantity: 1, unitPrice: 100, taxRate: 0, tax: { state: 'resolved', rate: 0 } }] } };
    await openInbox(page, state);
    await pick(page, 'ready1');
    await openConfirm(page);
    await expect(page.getByTestId('invoice-inbox-confirm-dialog-title')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-confirm-mismatch')).toHaveCount(0);
  });

  test('uploading shows no "results of your uploads" panel', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-file-input').setInputFiles([pdf('a.pdf')]);
    await expect.poll(() => state.uploads.length).toBe(1);
    await expect(page.getByTestId('invoice-inbox-document-up1')).toBeVisible();
    await expect(page.locator('[data-testid^="invoice-inbox-result"]')).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sf:invoice-inbox:uploads:')))).toEqual([]);
  });

  test('rows in two currencies: each row total is formatted in its own currency and the dialog shows no amounts', async ({ page }) => {
    const ready = state.rows.find((r) => r.id === 'ready1');
    ready.currency = 'USD';
    ready.grandTotalAmount = 100;
    state.rows.find((r) => r.id === 'review1').currency = 'EUR';
    await openInbox(page, state);
    await expect(page.getByTestId('invoice-inbox-document-ready1').locator('xpath=ancestor::tr')).toContainText(/\$/);
    await pick(page, 'ready1', 'review1');
    await openConfirm(page);
    await expect(page.getByTestId('invoice-inbox-confirm-total-USD')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-confirm-total-EUR')).toHaveCount(0);
  });

  test('when every selected live review is gone nothing can be confirmed: "Ninguna factura se puede confirmar", no body, the skipped banner, Confirmar disabled', async ({ page }) => {
    state.reviewGone = new Set(['ready1']);
    await openInbox(page, state);
    await pick(page, 'ready1');
    await openConfirm(page);
    await expect(page.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveText('Ninguna factura se puede confirmar');
    await expect(page.getByTestId('invoice-inbox-confirm-dialog-body')).toHaveCount(0);
    await expect(page.getByTestId('invoice-inbox-confirm-skipped')).toBeVisible();
    await expect(page.getByTestId('invoice-inbox-confirm-confirm')).toBeDisabled();
    await expect(page.getByTestId('invoice-inbox-confirm-cancel')).toBeEnabled();
    expect(state.confirms).toEqual([]);
  });

  test('Cancel sends nothing', async ({ page }) => {
    await openInbox(page, state);
    await pick(page, 'ready1');
    await openConfirm(page);
    await page.getByTestId('invoice-inbox-confirm-cancel').click();
    await expect(page.getByTestId('invoice-inbox-confirm-dialog')).toHaveCount(0);
    expect(state.confirms).toEqual([]);
  });
});

test.describe('Invoice Inbox — vendor state on the vendor cell', () => {
  let state;
  test.beforeEach(() => {
    state = {
      rows: [
        row('vnew', 'READY', { extractedName: 'Nuevo SL', extractedTaxID: 'B11111111', vendorState: 'new' }),
        row('vamb3', 'PENDING_REVIEW', { extractedName: 'Ambiguo SA', extractedTaxID: 'B22222222', vendorState: 'ambiguous', vendorCandidates: 3 }),
        row('vamb1', 'PENDING_REVIEW', { extractedName: 'Ambiguo Uno SA', extractedTaxID: 'B33333333', vendorState: 'ambiguous', vendorCandidates: 1 }),
        row('vambcap', 'PENDING_REVIEW', {
          extractedName: 'Ambiguo Tope SA', extractedTaxID: 'B33333334', vendorState: 'ambiguous', vendorCandidates: 10, vendorCandidatesCapped: true,
        }),
        row('vlink', 'READY', {
          businessPartner: 'bp1', 'businessPartner$_identifier': 'Linked SL', 'businessPartner$taxID': 'B44444444', vendorState: 'linked',
        }),
        row('vconf', 'CONFIRMED', { businessPartner: 'bp2', 'businessPartner$_identifier': 'Confirmed SL', 'businessPartner$taxID': 'B55555555' }),
        row('vconfx', 'CONFIRMED', { extractedName: 'Sin Socio SL', extractedTaxID: 'B66666666' }),
        row('vproc', 'PROCESSING'),
        row('dnew', 'DISCARDED', { extractedName: 'Descartado Nuevo SL', extractedTaxID: 'B77777777', vendorState: 'new' }),
        row('damb', 'DISCARDED', { extractedName: 'Descartado Ambiguo SA', extractedTaxID: 'B88888888', vendorState: 'ambiguous', vendorCandidates: 3 }),
        row('dlink', 'DISCARDED', {
          businessPartner: 'bp3', 'businessPartner$_identifier': 'Discarded Linked SL', 'businessPartner$taxID': 'B99999999', vendorState: 'linked',
        }),
      ],
    };
  });

  const vendorOf = (page, id) => page.locator('tr').filter({ has: page.getByTestId(`invoice-inbox-document-${id}`) });

  test('new: user-plus icon + "Proveedor nuevo" in #2F55E8, no tax id line', async ({ page }) => {
    await openInbox(page, state);
    const r = vendorOf(page, 'vnew');
    const line = r.getByTestId('invoice-inbox-vendor-new-vnew');
    await expect(line).toBeVisible();
    await expect(line).toHaveText('Proveedor nuevo');
    await expect(line).toHaveCSS('color', 'rgb(47, 85, 232)');
    await expect(line.locator('svg')).toHaveCount(1);
    await expect(r.getByTestId('invoice-inbox-vendor-tax-id-vnew')).toHaveCount(0);
    await expect(r.getByTestId('invoice-inbox-vendor-ambiguous-vnew')).toHaveCount(0);
  });

  test('ambiguous with 3 candidates: magnifier + "3 Coincidencias" in #D50B3E', async ({ page }) => {
    await openInbox(page, state);
    const r = vendorOf(page, 'vamb3');
    const line = r.getByTestId('invoice-inbox-vendor-ambiguous-vamb3');
    await expect(line).toBeVisible();
    await expect(line).toHaveText('3 Coincidencias');
    await expect(line).toHaveCSS('color', 'rgb(213, 11, 62)');
    await expect(line.locator('svg')).toHaveCount(1);
    await expect(r.getByTestId('invoice-inbox-vendor-new-vamb3')).toHaveCount(0);
    await expect(r.getByTestId('invoice-inbox-vendor-tax-id-vamb3')).toHaveCount(0);
  });

  test('ambiguous with the candidate list capped: "10+ Coincidencias"; uncapped 3 stays "3 Coincidencias"', async ({ page }) => {
    await openInbox(page, state);
    await expect(vendorOf(page, 'vambcap').getByTestId('invoice-inbox-vendor-ambiguous-vambcap')).toHaveText('10+ Coincidencias');
    await expect(vendorOf(page, 'vamb3').getByTestId('invoice-inbox-vendor-ambiguous-vamb3')).toHaveText('3 Coincidencias');
  });

  test('ambiguous with 1 candidate: singular "1 Coincidencia" in #D50B3E', async ({ page }) => {
    await openInbox(page, state);
    const line = vendorOf(page, 'vamb1').getByTestId('invoice-inbox-vendor-ambiguous-vamb1');
    await expect(line).toHaveText('1 Coincidencia');
    await expect(line).toHaveCSS('color', 'rgb(213, 11, 62)');
    await expect(line.locator('svg')).toHaveCount(1);
  });

  test('linked: link icon + tax id (gray), name from the business partner, no state line', async ({ page }) => {
    await openInbox(page, state);
    const r = vendorOf(page, 'vlink');
    await expect(r.getByTestId('invoice-inbox-vendor-name-vlink')).toHaveText('Linked SL');
    const taxId = r.getByTestId('invoice-inbox-vendor-tax-id-vlink');
    await expect(taxId).toHaveText('B44444444');
    const line = taxId.locator('xpath=ancestor::div[1]');
    await expect(line.locator('svg')).toHaveCount(1);
    for (const color of ['rgb(47, 85, 232)', 'rgb(213, 11, 62)']) await expect(taxId).not.toHaveCSS('color', color);
    await expect(r.getByTestId('invoice-inbox-vendor-new-vlink')).toHaveCount(0);
    await expect(r.getByTestId('invoice-inbox-vendor-ambiguous-vlink')).toHaveCount(0);
  });

  test('CONFIRMED rows without a vendorState show the tax id only, never "Proveedor nuevo"', async ({ page }) => {
    await openInbox(page, state);
    for (const [id, taxId] of [['vconf', 'B55555555'], ['vconfx', 'B66666666']]) {
      const r = vendorOf(page, id);
      await expect(r.getByTestId(`invoice-inbox-vendor-tax-id-${id}`)).toHaveText(taxId);
      await expect(r.getByTestId(`invoice-inbox-vendor-new-${id}`)).toHaveCount(0);
      await expect(r.getByTestId(`invoice-inbox-vendor-ambiguous-${id}`)).toHaveCount(0);
      await expect(r).not.toContainText('Proveedor nuevo');
      await expect(r).not.toContainText('Coincidencia');
    }
  });

  test('a PROCESSING row (no vendorState) shows no state line', async ({ page }) => {
    await openInbox(page, state);
    const r = vendorOf(page, 'vproc');
    await expect(r.getByTestId('invoice-inbox-vendor-new-vproc')).toHaveCount(0);
    await expect(r.getByTestId('invoice-inbox-vendor-ambiguous-vproc')).toHaveCount(0);
    await expect(r).not.toContainText('Proveedor nuevo');
  });

  test('DISCARDED rows show the tax id only, never a new/ambiguous state line', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-discarded').click();
    for (const [id, taxId] of [['dnew', 'B77777777'], ['damb', 'B88888888']]) {
      const r = vendorOf(page, id);
      await expect(r.getByTestId(`invoice-inbox-vendor-tax-id-${id}`)).toHaveText(taxId);
      await expect(r.getByTestId(`invoice-inbox-vendor-new-${id}`)).toHaveCount(0);
      await expect(r.getByTestId(`invoice-inbox-vendor-ambiguous-${id}`)).toHaveCount(0);
      await expect(r).not.toContainText('Proveedor nuevo');
      await expect(r).not.toContainText('Coincidencia');
    }
  });

  test('DISCARDED row linked to a partner keeps the link icon with the tax id', async ({ page }) => {
    await openInbox(page, state);
    await page.getByTestId('invoice-inbox-filter-discarded').click();
    const r = vendorOf(page, 'dlink');
    const taxId = r.getByTestId('invoice-inbox-vendor-tax-id-dlink');
    await expect(taxId).toHaveText('B99999999');
    await expect(taxId.locator('xpath=ancestor::div[1]').locator('svg')).toHaveCount(1);
    await expect(r.getByTestId('invoice-inbox-vendor-new-dlink')).toHaveCount(0);
    await expect(r.getByTestId('invoice-inbox-vendor-ambiguous-dlink')).toHaveCount(0);
  });
});

test.describe('Invoice Inbox — audit instants in the viewer time zone (Cordoba, UTC-3)', () => {
  test.use({ timezoneId: 'America/Argentina/Cordoba' });

  test('"Fecha de carga" shows the browser-local day and time of an instant sent with a +00:00 offset', async ({ page }) => {
    const state = { rows: [row('tz1', 'READY', { created: '2026-08-10T01:15:00+00:00' }), row('tz2', 'READY', { created: '2026-08-10T12:30:00-03:00' })] };
    await openInbox(page, state);
    // 01:15 UTC is still the 9th, 22:15 in Cordoba; 12:30-03:00 is 12:30 there.
    await expect(page.getByTestId('invoice-inbox-received-tz1')).toHaveText('09/08/2026');
    await expect(page.getByTestId('invoice-inbox-upload-time-tz1')).toHaveText('22:15');
    await expect(page.getByTestId('invoice-inbox-received-tz2')).toHaveText('10/08/2026');
    await expect(page.getByTestId('invoice-inbox-upload-time-tz2')).toHaveText('12:30');
  });
});
