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
 * Invoice Inbox — the upload and status flows across the page, in a real browser (mocked).
 *
 * Four flow tests, one per journey: the main journey (menu, tabs, uploads, polling, batch confirm,
 * the link to the invoice), discarding, the list layout and keyboard, and the browser time zone.
 * The behavior of each component (cells, dialogs, toasts, error reasons, poll and list rules) is
 * tested in Vitest under tools/app-shell/src/windows/custom/invoice-inbox/__tests__; add a case
 * there, or a step to one of these flows, never a new test() for one component.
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

const pdf = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 ${name}`) });
const rowOf = (page, id) => page.locator('tr').filter({ has: page.getByTestId(`invoice-inbox-document-${id}`) });
const docs = (page) => page.locator('[data-testid^="invoice-inbox-document-"]');
const toasts = (page) => page.locator('[data-sonner-toast]');
const count = (page, tab) => page.getByTestId(`invoice-inbox-filter-count-${tab}`);
const pick = async (page, ...ids) => {
  for (const id of ids) await rowOf(page, id).getByRole('checkbox').check({ force: true });
};

test.describe('Invoice Inbox', () => {
  let state;
  test.beforeEach(() => { state = { rows: seedRows() }; });

  test('journey: menu, tabs, upload three files, polling, batch confirm and the link to the invoice', async ({ page }) => {
    await test.step('opens from the Purchases menu with a counter per tab', async () => {
      await openInbox(page, state);
      // pending = PROCESSING + PENDING_REVIEW + READY = 3, error = 1, confirmed = 1, discarded = 1, all = 5
      await expect(count(page, 'pending')).toHaveText('3');
      await expect(count(page, 'error')).toHaveText('1');
      await expect(count(page, 'confirmed')).toHaveText('1');
      await expect(count(page, 'discarded')).toHaveText('1');
      await expect(count(page, 'all')).toHaveText('5');
      expect(state.listRequests.some((r) => r.noCount === 'false')).toBe(true);
    });

    await test.step('"All" lists every status but DISCARDED, in the server order', async () => {
      await expect(docs(page)).toHaveCount(5);
      await expect(page.getByTestId('invoice-inbox-document-disc1')).toHaveCount(0);
      expect(state.listRequests.some((r) => r.sortBy === '-created')).toBe(true);
      const expectedOrder = seedRows().filter((r) => r.status !== 'DISCARDED').map((r) => `invoice-inbox-document-${r.id}`);
      expect(await docs(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))).toEqual(expectedOrder);
    });

    await test.step('a tab shows only its status', async () => {
      await page.getByTestId('invoice-inbox-filter-discarded').click();
      await expect(page.getByTestId('invoice-inbox-document-disc1')).toBeVisible();
      await expect(docs(page)).toHaveCount(1);
      await page.getByTestId('invoice-inbox-filter-all').click();
      await expect(docs(page)).toHaveCount(5);
    });

    await test.step('uploading three files sends one request per file and lists the new rows', async () => {
      await page.getByTestId('invoice-inbox-file-input').setInputFiles([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);
      await expect.poll(() => state.uploads.length).toBe(3);
      for (const body of state.uploads) expect(body).toContain('name="files"');
      const tray = page.getByTestId('invoice-inbox-upload-tray');
      await expect(page.getByTestId('invoice-inbox-upload-complete')).toBeVisible();
      await expect(tray.locator('[data-status="accepted"]')).toHaveCount(3);
      await page.getByTestId('invoice-inbox-upload-close').click();
      await expect(tray).toHaveCount(0);
      for (const id of ['up1', 'up2', 'up3']) await expect(page.getByTestId(`invoice-inbox-document-${id}`)).toBeVisible();
    });

    await test.step('files with a wrong format: ONE toast in Spanish names every refused file, with a close button, and nothing is uploaded', async () => {
      const before = state.uploads.length;
      await page.getByTestId('invoice-inbox-file-input').setInputFiles([
        { name: 'carta.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('docx') },
        { name: 'foto.webp', mimeType: 'image/webp', buffer: Buffer.from('webp') },
      ]);
      const toast = toasts(page).filter({ hasText: 'archivos no se han cargado' });
      await expect(toast).toHaveCount(1);
      await expect(toast).toContainText('2 archivos no se han cargado (carta.docx, foto.webp): solo se aceptan archivos PDF, JPG o PNG.');
      await expect(toast.getByRole('button', { name: /close|cerrar/i })).toBeVisible();
      expect(state.uploads).toHaveLength(before);
      await toast.getByRole('button', { name: /close|cerrar/i }).click();
      await expect(toast).toHaveCount(0);
    });

    await test.step('a file dropped while the review panel is open shows an info toast, uploads nothing and the page stays put', async () => {
      await page.getByTestId('invoice-inbox-file-name-ready1').click();
      await expect(page.getByTestId('invoice-inbox-review-drawer')).toBeVisible();
      const startUrl = page.url();
      const before = state.uploads.length;
      const dataTransfer = await page.evaluateHandle(() => {
        const dt = new DataTransfer();
        dt.items.add(new File(['%PDF-1.4 dropped'], 'soltado.pdf', { type: 'application/pdf' }));
        return dt;
      });
      await page.getByTestId('invoice-inbox-dropzone').dispatchEvent('drop', { dataTransfer });
      await expect(toasts(page).filter({ hasText: 'Cierra el panel para cargar archivos.' })).toHaveCount(1);
      expect(state.uploads).toHaveLength(before);
      await expect(page.getByTestId('invoice-inbox-upload-tray')).toHaveCount(0);
      await expect(page.getByTestId('invoice-inbox-review-drawer')).toBeVisible();
      expect(page.url()).toBe(startUrl);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('invoice-inbox-review-drawer')).toHaveCount(0);
    });

    await test.step('a poll replaces a PROCESSING placeholder with the read values', async () => {
      await expect(page.getByTestId('invoice-inbox-status-proc1')).toBeVisible();
      const idx = state.rows.findIndex((r) => r.id === 'proc1');
      state.rows[idx] = row('proc1', 'READY', { orderReference: 'F-POLLED', extractedName: 'Polled SL' });
      await expect(page.getByText('F-POLLED')).toBeVisible({ timeout: 15_000 });
      expect(state.listRequests.some((r) => r.criteria.some((c) => c.fieldName === 'id' && c.operator === 'inSet'))).toBe(true);
    });

    await test.step('two rows are confirmed one at a time; the toast gives the numbering range and the counters update', async () => {
      await pick(page, 'ready1', 'review1');
      await page.getByTestId('invoice-inbox-bulk-confirm').click();
      await expect(page.getByTestId('invoice-inbox-confirm-dialog-title')).toHaveText('¿Confirmar 2 facturas?');
      await page.getByTestId('invoice-inbox-confirm-confirm').click();
      await expect(page.getByTestId('invoice-inbox-confirm-dialog')).toHaveCount(0);
      expect(state.confirms).toEqual(['ready1', 'review1']);
      // The time in the dialog is split equally between the documents.
      expect(state.confirmBodies[0].timing.shareMs).toBeGreaterThan(0);
      expect(state.confirmBodies[1].timing.shareMs).toBe(state.confirmBodies[0].timing.shareMs);
      expect(state.maxInFlight).toBe(1);
      await expect(toasts(page).filter({ hasText: '2 facturas registradas en Etendo' })).toContainText('FC1000143 a FC1000144');
      await expect(page.getByTestId('invoice-inbox-selection-bar')).toHaveCount(0);
      // confirmed 1 -> 3; pending: the 3 uploads + proc1 (now READY) are left.
      await expect(count(page, 'confirmed')).toHaveText('3');
      await expect(count(page, 'pending')).toHaveText('4');
    });

    await test.step('a confirmed row links to its purchase invoice without opening the review panel', async () => {
      const link = page.getByTestId('invoice-inbox-status-reason-ready1');
      await expect(link).toHaveText('FC1000143 · Completada');
      await expect(link).toHaveAttribute('href', /\/purchase-invoice\/inv-ready1$/);
      await link.click();
      await expect(page.getByTestId('invoice-inbox-review-drawer')).toHaveCount(0);
      await expect(page).toHaveURL(/\/purchase-invoice\/inv-ready1/);
    });
  });

  test('discard: two rows from the batch bar, then one from its row trash', async ({ page }) => {
    await openInbox(page, state);

    await test.step('the batch bar discards the selected rows after the dialog', async () => {
      await pick(page, 'ready1', 'review1');
      await page.getByTestId('invoice-inbox-bulk-discard').click();
      await expect(page.getByTestId('invoice-inbox-discard-dialog')).toBeVisible();
      await page.getByTestId('invoice-inbox-discard-confirm').click();
      await expect(toasts(page).first()).toBeVisible();
      await expect(page.getByTestId('invoice-inbox-discard-dialog')).toHaveCount(0);
      expect([...state.discards].sort()).toEqual(['ready1', 'review1']);
      await expect(count(page, 'pending')).toHaveText('1');
      await expect(count(page, 'discarded')).toHaveText('3');
      await expect(page.getByTestId('invoice-inbox-selection-bar')).toHaveCount(0);
    });

    await test.step('the row trash, revealed on hover, discards that row only', async () => {
      const target = rowOf(page, 'err1');
      await target.hover();
      await target.getByTestId('invoice-inbox-row-discard-err1').click();
      await expect(page.getByTestId('invoice-inbox-discard-dialog-title')).toBeVisible();
      await page.getByTestId('invoice-inbox-discard-confirm').click();
      await expect.poll(() => state.discards.at(-1)).toBe('err1');
      expect(state.discards).toHaveLength(3);
      await expect(count(page, 'discarded')).toHaveText('4');
    });
  });

  test('list layout and keyboard at 1440px: sizes, hover band, focus and the upload tray', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    state.rows.push(
      row('big1', 'READY', { currency: 'EUR', grandTotalAmount: 1234567.89, invoiceDate: '2026-08-01', extractedName: 'Vendor Big' }),
      row('neg1', 'READY', { currency: 'EUR', grandTotalAmount: -1234567.89, invoiceDate: '2026-08-01', extractedName: 'Vendor Neg' }),
    );
    await openInbox(page, state);
    const table = page.locator('table').first();

    await test.step('the header order, the tab labels and the date filter label follow the design', async () => {
      for (const [tab, label] of [['pending', 'Pendientes'], ['error', 'Con errores'], ['confirmed', 'Confirmadas'], ['discarded', 'Descartadas'], ['all', 'Todas']]) {
        await expect(page.getByTestId(`invoice-inbox-filter-${tab}`)).toContainText(label);
      }
      await expect(page.getByTestId('invoice-inbox-filter-date')).toContainText('Todas las fechas de carga');
      const expected = ['Fecha de carga', 'Documento', 'Proveedor', 'Nº factura', 'Fecha factura', 'Estado', 'Total'];
      await expect(table.getByRole('columnheader', { name: 'Total' })).toBeVisible();
      const labels = await table.locator('th').evaluateAll((ths) => ths.map((th) => (th.textContent ?? '').replace(/[▲▼↑↓]/g, '').trim()).filter(Boolean));
      expect([...new Set(labels.filter((l) => expected.includes(l)))]).toEqual(expected);
    });

    await test.step('every tab counter is a borderless rounded pill with its accessible text', async () => {
      await page.getByTestId('invoice-inbox-filter-pending').click();
      for (const tab of ['pending', 'error']) {
        await expect(count(page, tab)).toHaveCSS('border-top-width', '0px');
        expect(await count(page, tab).evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThanOrEqual(9);
      }
      await expect(count(page, 'error')).toHaveText('1');
      await expect(page.getByTestId('invoice-inbox-filter-error').getByText(/1 documento/)).toHaveCount(1);
      await page.getByTestId('invoice-inbox-filter-all').click();
      await expect(count(page, 'pending')).toHaveCSS('border-top-width', '0px');
    });

    await test.step('the view-bar filters and "Actualizar" are 40px high', async () => {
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

    await test.step('row metrics: 24px status tag, semibold date, file name and Total, row ~57px', async () => {
      const target = rowOf(page, 'ready1');
      const tag = await target.getByTestId('invoice-inbox-status-ready1').locator('.flex > *').first().boundingBox();
      expect(tag.height).toBeGreaterThanOrEqual(23.5);
      expect(tag.height).toBeLessThanOrEqual(24.5);
      await expect(target.getByTestId('invoice-inbox-received-ready1')).toHaveCSS('font-weight', '600');
      await expect(target.getByTestId('invoice-inbox-file-name-ready1')).toHaveCSS('font-weight', '600');
      await expect(target.locator('span.tabular-nums.font-semibold').last()).toHaveCSS('font-weight', '600');
      const rowBox = await target.boundingBox();
      expect(rowBox.height).toBeGreaterThanOrEqual(55);
      expect(rowBox.height).toBeLessThanOrEqual(59);
    });

    await test.step('on hover the Total gives way to the three actions at the cell right edge; no sideways scroll', async () => {
      for (const [id, text] of [['ready1', '100'], ['big1', '1.234.567,89'], ['neg1', '1.234.567,89']]) {
        const target = rowOf(page, id);
        const amount = target.getByTestId(`invoice-inbox-total-${id}`);
        const band = target.getByTestId(`invoice-inbox-row-actions-${id}`);
        await page.mouse.move(0, 0);
        await expect(amount, id).toHaveCSS('opacity', '1');
        await expect(amount, id).toContainText(text);
        await expect(band, id).toHaveCSS('opacity', '0');
        // The transparent band must not swallow clicks meant for the row.
        await expect(band, id).toHaveCSS('pointer-events', 'none');
        await target.hover();
        await expect(amount, id).toHaveCSS('opacity', '0');
        await expect(band, id).toHaveCSS('opacity', '1');
        await expect(band, id).toHaveCSS('pointer-events', 'auto');
        await expect(band.locator('button'), id).toHaveCount(3);
        const [b, c] = [await band.boundingBox(), await target.locator('td').last().boundingBox()];
        expect(b.x, id).toBeGreaterThanOrEqual(c.x - 0.5);
        expect(b.y, id).toBeGreaterThanOrEqual(c.y - 0.5);
        expect(b.y + b.height, id).toBeLessThanOrEqual(c.y + c.height + 0.5);
        const padRight = await target.locator('td').last().evaluate((el) => parseFloat(getComputedStyle(el).paddingRight) || 0);
        expect(Math.abs((b.x + b.width) - (c.x + c.width - padRight)), id).toBeLessThanOrEqual(1);
      }
      const overflow = await table.evaluate((el) => {
        const out = [];
        for (let a = el.parentElement; a; a = a.parentElement) if (a.scrollWidth - a.clientWidth > 0) out.push(`${a.tagName}.${a.className}`);
        return out;
      });
      expect(overflow).toEqual([]);
    });

    await test.step('Tab from the file name reaches the row actions, which then replace the amount', async () => {
      const target = rowOf(page, 'ready1');
      const amount = target.getByTestId('invoice-inbox-total-ready1');
      const band = target.getByTestId('invoice-inbox-row-actions-ready1');
      await page.mouse.move(0, 0);
      await expect(band).toHaveCSS('opacity', '0');
      await target.getByTestId('invoice-inbox-file-name-ready1').focus();
      const path = [];
      for (let n = 0; n < 4; n += 1) {
        await page.keyboard.press('Tab');
        path.push(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName));
        if (path.at(-1) === 'invoice-inbox-row-edit-ready1') break;
      }
      expect(path.at(-1), `focus path: ${path.join(' > ')}`).toBe('invoice-inbox-row-edit-ready1');
      await expect(band).toHaveCSS('opacity', '1');
      await expect(amount).toHaveCSS('opacity', '0');
    });

    await test.step('with many uploads only the card list scrolls; the tray header stays put', async () => {
      await page.getByTestId('invoice-inbox-file-input').setInputFiles(Array.from({ length: 12 }, (_, i) => pdf(`f${i}.pdf`)));
      await expect.poll(() => state.uploads.length).toBe(12);
      const list = page.getByTestId('invoice-inbox-upload-tray-list');
      await expect(page.getByTestId('invoice-inbox-upload-complete')).toBeVisible();
      await expect(list.locator('[data-status="accepted"]')).toHaveCount(12);
      const { clientHeight, scrollHeight } = await list.evaluate((el) => ({ clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }));
      expect(clientHeight).toBeLessThanOrEqual(158);
      expect(scrollHeight).toBeGreaterThan(clientHeight);
      const title = page.getByTestId('invoice-inbox-upload-title');
      const before = await title.boundingBox();
      await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      expect((await title.boundingBox()).y).toBe(before.y);
      await expect(page.getByTestId('invoice-inbox-upload-item-11')).toBeInViewport();
      await page.getByTestId('invoice-inbox-upload-close').click();
    });

    await test.step('Enter on a file-name button opens the review once; a PROCESSING row has no such button', async () => {
      await expect(page.getByTestId('invoice-inbox-document-proc1').getByRole('button')).toHaveCount(0);
      const button = page.getByTestId('invoice-inbox-file-name-ready1');
      await expect(button).toHaveAccessibleName('Abrir revisión de ready1.pdf');
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('invoice-inbox-review-drawer')).toHaveCount(1);
      await expect(page.getByTestId('invoice-inbox-review-drawer')).toBeVisible();
    });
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
