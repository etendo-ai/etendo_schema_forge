// @covers tools/app-shell/src/hooks/useRecordWriteQueue.js
// @covers tools/app-shell/src/windows/custom/contacts/ContactsFinancialPanel.jsx
// @covers tools/app-shell/src/windows/custom/fiscal-models/models/303/FmModel303Page.jsx
// @covers tools/app-shell/src/windows/custom/amortization/AmortizationLinesTable.jsx
// @covers tools/app-shell/src/windows/custom/product/ProductPriceBar.jsx
import { test, expect } from '../../helpers/test.js';
import { login } from '../../helpers/auth.js';

/**
 * Single-flight writes — one record never has two writes in flight (ETP-5255, mocked).
 *
 * Etendo's optimistic lock is per RECORD: a write must echo the `updated` token it read, and
 * `apiFetch` injects the remembered one from a cache that is only refreshed by a *response*. Two
 * overlapping writes to one record therefore both carry the token the first is about to consume,
 * and the server refuses the second with a 409 `stale_record` against a record nobody else
 * touched. Four panels wrote one record from two independent UI triggers; each one is a case below:
 *
 *  - contacts   `ContactsFinancialPanel`  two commits of `creditLimit` (the only persisted field)
 *  - fiscal 303 `FmModel303Page`          an explicit Guardar, then Calcular while its PUT is open
 *  - amortization `AmortizationLinesTable` percentage `onBlur` + amount `onBlur` of one line
 *  - product    `ProductPriceBar`          the row's two `PriceStepper`s (`standardPrice`, `listPrice`)
 *
 * Properties guarded (each case opts into the ones its panel can reach):
 *
 *  1. Non-overlap. Asserted as NON-OVERLAP, never as arrival order: anything that dispatches two
 *     writes also dispatches them in order, so an order-only assertion passes against the exact
 *     bug. The mock holds each write open and records, per request, how many earlier writes were
 *     still unanswered when it arrived (`openOnArrival`).
 *  2. Token chaining. The second write carries the token the first one's RESPONSE returned. That
 *     guarantee lives below the panels, in `@etendo-ai/app-shell-core` (`auth/api.js`): once
 *     `useRecordWriteQueue` stopped the overlap, the replay still reused the consumed token because
 *     the version harvest of a response was a floating promise the queue did not wait for
 *     (reproduced 12/12 at `--workers=1`, once in ~30 under heavy parallel load). It is fixed by
 *     serialising versioned writes per record and awaiting the harvest. That layer is exercised
 *     here but not declared in `@covers`, because it lives in another repo (schema_forge_core).
 *     Fiscal 303 has no such test: its save goes to a bespoke route carrying the id in the QUERY
 *     STRING (`?id=…`), so `apiFetch`'s version cache never resolves a token for it.
 *  3. Writes to DIFFERENT records stay parallel — the guard against "fixing" the race by
 *     serialising everything. Contacts has no such test: its panel renders exactly one business
 *     partner.
 *  4. Fiscal 303 only: the save queued behind an open one replays the LATEST snapshot, because the
 *     panel sends a whole snapshot and a stale replay would silently undo the user's second edit.
 *     Other failure modes of that panel (queued save dropped on session end, a failed save not
 *     blocking later ones, unmount mid-flight) are covered at the unit level in
 *     `FmModel303Page.explicitSaveSingleFlight.vitest.jsx`.
 *  5. Amortization only: a rejected write is reported to the user. The refusal used to be swallowed
 *     (`if (res.ok)` with no `else`, inside a bare `catch {}`).
 *
 * To guard a fifth panel, add an entry to `CASES`; do not copy the mock and journal.
 *
 * Mock mode only. Routes are installed AFTER `login()` so they win over its generic `/sws/**`
 * catch-all (Playwright matches routes in reverse registration order). Each entity gets two globs
 * (`…/x/**` and `…/x**`): a glob ending in a bare `word**` does NOT cross a `/`, so one alone
 * misses `/x/<id>` or `/x/selectors/…`, which then fall through to the catch-all that answers every
 * write with a synthetic success — the journal stays empty and the failure looks nothing like a
 * mocking bug. See docs/e2e-testing-guide.md § "Gotcha: a route pattern ending in a bare `word**`".
 *
 * Run with (dev server must NOT be in `VITE_MOCK` mode — see the guide's gotcha on `dev-mock`):
 *   cd e2e && npx playwright test tests/flows/platform/single-flight-writes.mocked.spec.js \
 *     --project=mocked
 */

// ── Shared journal and mock plumbing ─────────────────────────────────────────

// follow-up: Share the openOnArrival write journal as an e2e helper

/**
 * Entries are appended when the request ARRIVES, not when it is answered, so a test can observe a
 * write that is still in flight. `finishedAt` stays `null` until the handler responds.
 *
 * @returns {{writes: Array<{recordId: string|null, body: any, sentUpdated: any,
 *   respondedUpdated: string|null, startedAt: number, finishedAt: number|null,
 *   openOnArrival: number}>}}
 */
const createJournal = () => ({ writes: [] });

/**
 * Journals one write and holds it open for `holdMs`. The hold is what makes an overlap observable
 * at all: without it, two concurrent writes and two serialised writes produce indistinguishable
 * timestamps. Resolves once the hold is over, with the entry so the caller can fill in
 * `respondedUpdated`.
 */
async function recordWrite(route, journal, { recordId = null, holdMs = 0 } = {}) {
  let body = null;
  try {
    body = JSON.parse(route.request().postData() ?? 'null');
  } catch {
    // A non-JSON body must surface in the assertions as `null`, not as an exception inside the
    // route handler (Playwright reports that as an unrelated "route was not handled" error).
  }

  const entry = {
    recordId,
    body,
    sentUpdated: body?.updated ?? null,
    respondedUpdated: null,
    startedAt: Date.now(),
    finishedAt: null,
    // How many other writes were still unanswered at the instant this one arrived. This — not a
    // comparison of arrival timestamps — is the direct measurement of overlap: 0 means the client
    // waited for the previous response, >0 means two writes were in flight at once.
    openOnArrival: journal.writes.filter((w) => w.finishedAt == null).length,
  };
  journal.writes.push(entry);

  if (holdMs > 0) {
    await new Promise((resolve) => { setTimeout(resolve, holdMs); });
  }
  entry.finishedAt = Date.now();
  return entry;
}

/**
 * The server-side state of a set of records. Each accepted write moves the record's token on, so
 * the NEXT write has to carry the new one. Tokens are deliberately not date-shaped: the client must
 * forward whatever opaque string the read returned, and a reused token has to be obvious in a
 * failure message instead of reading as "two timestamps that look alike".
 */
function createVersionedStore(seed) {
  const tokenOf = (id, n) => `${id}-V${n}`;
  const nextToken = (row) => tokenOf(row.id, Number(String(row.updated).split('-V')[1] ?? 1) + 1);
  let rows = seed.map((row) => ({ ...row, updated: tokenOf(row.id, 1) }));
  return {
    initialToken: (id) => tokenOf(id, 1),
    all: () => rows,
    get: (id) => rows.find((r) => r.id === id),
    /** Merges a write into the record and returns the stored row with its next token. */
    apply(id, body) {
      const previous = rows.find((r) => r.id === id) ?? { id, updated: tokenOf(id, 1) };
      const merged = { ...previous, ...(body ?? {}) };
      delete merged.updated;
      merged.updated = nextToken(previous);
      rows = rows.some((r) => r.id === id)
        ? rows.map((r) => (r.id === id ? merged : r))
        : [...rows, merged];
      return merged;
    },
  };
}

/** How many writes have been ANSWERED (as opposed to merely started). */
const settledCount = (journal) => journal.writes.filter((w) => w.finishedAt != null).length;

/** Every write the journal recorded for one record. */
const writesFor = (journal, recordId) => journal.writes.filter((w) => w.recordId === recordId);

const describeWrites = (journal) => JSON.stringify(
  journal.writes.map((w) => {
    const base = {
      id: w.recordId,
      fields: Object.keys(w.body ?? {}).filter((k) => k !== 'updated'),
      values: Object.fromEntries(Object.entries(w.body ?? {}).filter(([k]) => k !== 'updated')),
      sentUpdated: w.sentUpdated,
      startedAt: w.startedAt,
      finishedAt: w.finishedAt,
      openOnArrival: w.openOnArrival,
    };
    const identification = w.body?.manualData?.identification;
    return identification === undefined ? base : { ...base, identification };
  }),
  null,
  2,
);

/** Serves a `{ response: { data } }` JSON body. */
const fulfillData = (route, data, extra = {}) => route.fulfill({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ response: { data, ...extra } }),
});

// ── Shared assertions (each text exists once) ────────────────────────────────

function expectSerialised(journal, first, second, cfg) {
  // Arrival ORDER is not the property under test — the buggy code also dispatched in order. The
  // property is that the second write goes out only once the first has been answered, so the two
  // can never carry the same `updated` token.
  expect(
    second.openOnArrival,
    `The two writes to ${cfg.target} overlapped: the second arrived while ${second.openOnArrival} `
    + `earlier write(s) to the same record were still unanswered. ${cfg.keyHint} `
    + `Journal: ${describeWrites(journal)}`,
  ).toBe(0);

  expect(
    second.startedAt,
    `The two writes to ${cfg.target} overlapped: the second started at `
    + `+${second.startedAt - first.startedAt}ms while the first was still open (it finished at `
    + `+${first.finishedAt - first.startedAt}ms). ${cfg.keyHint} Journal: ${describeWrites(journal)}`,
  ).toBeGreaterThanOrEqual(first.finishedAt);
}

/** The queue must COALESCE a mid-flight edit, not drop it: every edited field has to arrive. */
function expectFieldsPersisted(journal, fields) {
  const sent = journal.writes.flatMap((w) => Object.keys(w.body ?? {})).filter((k) => k !== 'updated');
  expect(sent, `all edited fields must be persisted. Journal: ${describeWrites(journal)}`)
    .toEqual(expect.arrayContaining(fields));
}

function expectTokenChained(journal, first, second, initialToken, cfg) {
  // The read armed the first write.
  expect(
    first.sentUpdated,
    `The write to ${cfg.target} went out without an \`updated\` token — the server answers 400 `
    + `missing_updated. Body: ${JSON.stringify(first.body)}`,
  ).toBe(initialToken);

  // And the first write's RESPONSE must arm the second. Replaying the read's token here is the
  // whole defect: the server refuses it as a 409 `stale_record`, against a change the user
  // themself had just made.
  expect(
    second.sentUpdated,
    `The second write reused the token the first one consumed (${first.sentUpdated}). It must `
    + `carry the token the first write's response returned (${first.respondedUpdated}), or the `
    + `server refuses it with 409 stale_record. Journal: ${describeWrites(journal)}`,
  ).toBe(first.respondedUpdated);
}

function expectStillParallel(journal, writeA, writeB, cfg) {
  expect(writeA, `expected a write for the first record. Journal: ${describeWrites(journal)}`).toBeTruthy();
  expect(writeB, `expected a write for the second record. Journal: ${describeWrites(journal)}`).toBeTruthy();

  // Measured at arrival, because by the time the assertion runs the first record's write may well
  // have been answered — the question is whether B had to WAIT for it.
  expect(
    writeB.openOnArrival,
    `The write to the second ${cfg.parallel.noun} waited for the first to finish instead of going `
    + `out alongside it. The queue must be keyed by the record id, so different records stay `
    + `concurrent — serialising every record would turn this fix into a latency regression. `
    + `Journal: ${describeWrites(journal)}`,
  ).toBeGreaterThanOrEqual(1);
}

// ── Case: contacts — credit limit ────────────────────────────────────────────

const BP_ID = 'bp-sf-credit-001';

const BP_ROW = {
  id: BP_ID,
  name: 'Contacto crédito E2E',
  searchKey: 'BP_SF_CREDIT',
  documentStatus: 'DR',
  'documentStatus$_identifier': 'Borrador',
  customer: true,
  creditLimit: 1000,
  creditUsed: 0,
  active: true,
};

/** The stepper's own label; mock mode defaults to es_ES, so both locales are accepted. */
const CREDIT_LIMIT_LABEL = /^(Crédito límite|Credit limit)$/;

/**
 * The credit-limit stepper's root element.
 *
 * `CreditLimitStepper` destructures its props and never spreads them, so the `data-testid` the
 * codemod put on the JSX call site does not reach the DOM (reported, not patched — this spec must
 * not touch production code). The label span is the stable anchor: it sits in a header row whose
 * parent is the stepper root, so `../..` from the label is that root.
 */
const creditStepper = (page) => page
  .getByText(CREDIT_LIMIT_LABEL, { exact: true })
  .first()
  .locator('xpath=../..');

/**
 * The stepper's text box. ETP-5328 replaced the raw `<input type="number">` with
 * `MaskedAmountInput` (`type="text"` + `inputMode="decimal"`), so anchor on its explicit
 * `data-testid` rather than on the input's type.
 */
const creditInput = (page) => creditStepper(page).getByTestId('CreditLimitStepperInput');

/** The stepper's `+` button — inside the control row, the children are input, `−`, then `+`. */
const creditPlus = (page) => creditInput(page).locator('xpath=following-sibling::button[2]');

async function installContactsMock(page, { holdMs = 0 } = {}) {
  const journal = createJournal();
  const store = createVersionedStore([BP_ROW]);

  const bpHandler = async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();

    // Selector, defaults and callout lookups are not record traffic — let `login()`'s stub answer
    // them, exactly as the other contacts mocked specs do.
    if (/\/businessPartner\/(selectors|defaults)/.test(url) || /\/callout/.test(url)) {
      await route.fallback();
      return;
    }

    const isDetail = /\/businessPartner\/[^/?]+/.test(url);

    if (method === 'GET') {
      await fulfillData(route, store.all(), isDetail ? {} : { totalRows: 1 });
      return;
    }

    if (method === 'PATCH' && isDetail) {
      const entry = await recordWrite(route, journal, { recordId: BP_ID, holdMs });
      const merged = store.apply(BP_ID, entry.body);
      entry.respondedUpdated = merged.updated;
      await fulfillData(route, [merged]);
      return;
    }

    await route.fallback();
  };

  await page.route('**/sws/neo/contacts/businessPartner/**', bpHandler);
  await page.route('**/sws/neo/contacts/businessPartner**', bpHandler);

  return { journal, store };
}

async function openContacts(page, options) {
  await login(page);
  const mock = await installContactsMock(page, options);
  await page.goto(`/contacts/${BP_ID}`);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  // `financial` is a PRIMARY tab, and `renderPrimaryTabButtons` emits no `data-testid` at all
  // (reported, not patched — this spec must not touch production code), so the tab is reached by
  // its translated label. The contacts detail has exactly two primary tabs, General and Financial,
  // so matching on `financ` is unambiguous in both locales.
  await page.getByRole('button', { name: /financ/i }).first().click();
  return mock;
}

/**
 * `+` once (1000 → 1001), then `+` again after the first write is open (1001 → 1002). The two
 * clicks have to straddle the first PATCH, so nothing may be awaited between the poll and the
 * second click.
 */
async function contactsTwoCommits(page, { journal }) {
  const plus = creditPlus(page);
  await expect(plus).toBeVisible({ timeout: 15_000 });

  await plus.click();
  // Wait past the 400ms debounce so the first PATCH is actually open, then commit again. The poll
  // is on the journal rather than a fixed sleep, so a slow machine cannot turn this into a false
  // "the two did not overlap".
  await expect
    .poll(() => journal.writes.length, { timeout: 15_000, message: 'expected the first PATCH to be dispatched' })
    .toBe(1);
  await plus.click();

  await expect
    .poll(() => settledCount(journal), {
      timeout: 25_000,
      message: 'expected two answered PATCHes to /businessPartner/<id>',
    })
    .toBe(2);
}

// ── Case: fiscal 303 — manual data ───────────────────────────────────────────

const DECL = {
  id: 'decl-sf-303-001',
  model: '303',
  year: 2026,
  period: 'T1',
  status: 'draft',
  type: 'ord',
  incidents: { blocking: 0, warning: 0, items: [] },
};

/** The `redeme` identification checkbox's own label — mock mode defaults to es_ES. */
const REDEME_LABEL = /Registro de devoluci[oó]n mensual|Monthly VAT Refund Register/i;

/**
 * The glob of the declarations route ends in `declarations**` because the save carries the record
 * id in the query string; a pattern without the trailing `**` matches the bare GET/POST and
 * silently misses the PUT.
 */
async function installFiscal303Mock(page, { holdMs = 0 } = {}) {
  const journal = createJournal();

  // FmListPage gates both the "Nueva declaración" button and the row-visibility filter on
  // `activeModels[decl.model]`; the generic catch-all answers this URL with a shape that leaves
  // `activeModels['303']` undefined and silently hides every row. Mock it explicitly.
  await page.route('**/fiscal-models-catalog', (route) => {
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ 303: true, 349: false }),
    });
  });

  // "Calcular" also triggers a recompute (`handleCompute` → `computeBoxes303`) independently of the
  // save this case is about — mocked so that click has a clean, fast, well-shaped answer instead of
  // relying on the generic `/sws/**` fallback.
  await page.route('**/fiscal303/boxes**', (route) => {
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ boxes: [], summary: null, sources: [] }),
    });
  });

  await page.route('**/fiscal303/declarations**', async (route) => {
    const method = route.request().method();

    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([DECL]),
      });
      return;
    }

    if (method === 'PUT') {
      // `sentUpdated` is recorded for completeness only — this route is not on the generic
      // per-record path, so no optimistic-locking token is expected. Nothing asserts on it.
      await recordWrite(route, journal, { holdMs });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        // `manualDataApplied` must not be `false`: `persistManualData` collapses that into a
        // rejection, which would make the queue discard whatever was queued behind this write.
        body: JSON.stringify({ ok: true, manualDataApplied: true }),
      });
      return;
    }

    await route.fallback();
  });

  return { journal };
}

/**
 * Opens the seeded draft declaration's "Identificación" section. The 303 detail has no URL of its
 * own — `FmListPage` hands the selected declaration to the detail through state — so it is reached
 * by clicking the row, not by navigating.
 */
async function openFiscal303(page, options) {
  await login(page);
  const mock = await installFiscal303Mock(page, options);

  await page.goto('/fiscal-models');
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

  const row = page.locator('tr').filter({ hasText: String(DECL.year) }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();

  const identButton = page.getByRole('button', { name: /^Identificaci[oó]n$/i });
  await expect(identButton).toBeVisible({ timeout: 15_000 });
  await identButton.click();

  return mock;
}

/**
 * The `redeme` identification checkbox. Every checkbox in the section shares one codemod-generated
 * `data-testid` (reported, not patched), so each is identified by its own label text. The section
 * uses the local `CheckboxField` — a bare `<button role="checkbox" aria-checked>`, not wrapped in
 * a `<label>` — so the clickable element is the button itself.
 */
const redemeCheckbox = (page) => page
  .locator('.fm-aeat-ident-cb')
  .filter({ hasText: REDEME_LABEL })
  .first()
  .getByRole('checkbox');

/**
 * "Guardar" — `data-testid="FmModel303Page__save"`. Disables itself while its own save is in
 * flight, so it is clickable only for the FIRST of the two explicit saves.
 */
const guardarButton = (page) => page.getByTestId('FmModel303Page__save');

/**
 * "Calcular" — gated only by `computing`, never by `isSavingManualData`, so it is the one explicit
 * action that can genuinely be clicked while an earlier Guardar save is still in flight. No
 * `data-testid`; located by its translated label (`fm.action.compute`, es_ES in mock mode).
 */
const calcularButton = (page) => page.getByRole('button', { name: 'Calcular', exact: true });

/**
 * Edit 1 — tick `redeme`, click Guardar (the PUT is dispatched immediately and held open by the
 * mock). Edit 2, while that PUT is open — untick it and click Calcular, the only explicit action
 * that can request a second save right now.
 */
async function fiscal303GuardarThenCalcular(page, { journal }) {
  const redeme = redemeCheckbox(page);
  await expect(redeme).toBeVisible({ timeout: 15_000 });

  await redeme.click();
  await guardarButton(page).click();
  await expect
    .poll(() => journal.writes.length, {
      timeout: 20_000,
      message: 'expected the Guardar click to dispatch a PUT',
    })
    .toBe(1);

  await expect(guardarButton(page)).toBeDisabled();
  await redeme.click();
  await calcularButton(page).click();

  await expect
    .poll(() => settledCount(journal), {
      timeout: 30_000,
      message: 'expected two answered PUTs to /fiscal303/declarations',
    })
    .toBe(2);
}

function expectLatestSnapshotReplayed(journal, first, second) {
  // This panel sends a whole snapshot of the manual data, which is what makes a stale replay
  // dangerous rather than merely redundant: replaying the snapshot Guardar already saved would
  // silently undo the user's Calcular-time edit. `persistEditableFields` rebuilds the snapshot from
  // CURRENT state right before flushing, so the replay must carry the latest value rather than the
  // one queued at click time.
  expect(
    first.body?.manualData?.identification?.redeme,
    `the Guardar PUT must carry the first edit (redeme: true). Journal: ${describeWrites(journal)}`,
  ).toBe(true);
  expect(
    second.body?.manualData?.identification?.redeme,
    `the queued Calcular PUT replayed a stale snapshot — it must carry the state as of the `
    + `SECOND edit (redeme: false), otherwise the user's later edit is silently undone. `
    + `Journal: ${describeWrites(journal)}`,
  ).toBe(false);
}

// ── Case: amortization — lines ───────────────────────────────────────────────

const HEADER = {
  id: 'amort-sf-header-1',
  name: '31-05-2026',
  accountingDate: '2026-05-31',
  startingDate: '2026-05-01',
  totalAmortization: 5000,
  'currency$_identifier': 'EUR',
  // Draft: `isReadOnly = !editing || processed`, so the lines must be editable.
  processed: 'N',
  updated: 'HEADER-V1',
};

const LINE_A = {
  id: 'amort-sf-line-a',
  asset: 'asset-1',
  'asset$_identifier': 'Coche',
  amortizationPercentage: 8.33,
  amortizationAmount: 1500,
  'currency$_identifier': 'EUR',
};

const LINE_B = {
  id: 'amort-sf-line-b',
  asset: 'asset-2',
  'asset$_identifier': 'Furgoneta',
  amortizationPercentage: 4.17,
  amortizationAmount: 750,
  'currency$_identifier': 'EUR',
};

async function installAmortizationMock(page, { lines: seed = [LINE_A], holdMs = 0, putStatus = 200 } = {}) {
  const journal = createJournal();
  const store = createVersionedStore(seed);

  const linesHandler = async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();

    // Selector lookups are not record traffic — let `login()`'s stub answer them.
    if (/\/lines\/selectors\//.test(url) || /\/lines\/defaults/.test(url)) {
      await route.fallback();
      return;
    }

    const byId = url.match(/\/lines\/([^/?]+)/);

    if (method === 'GET') {
      const data = byId ? store.all().filter((r) => r.id === byId[1]) : store.all();
      await fulfillData(route, data, { totalRows: data.length });
      return;
    }

    if (method === 'PUT' && byId) {
      const recordId = byId[1];
      const entry = await recordWrite(route, journal, { recordId, holdMs });

      if (putStatus !== 200) {
        await route.fulfill({
          status: putStatus,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Amortization line rejected by the server' } }),
        });
        return;
      }

      const merged = store.apply(recordId, entry.body);
      entry.respondedUpdated = merged.updated;
      await fulfillData(route, [merged]);
      return;
    }

    await route.fallback();
  };

  await page.route('**/sws/neo/amortization/lines/**', linesHandler);
  await page.route('**/sws/neo/amortization/lines**', linesHandler);

  const headerHandler = async (route) => {
    const request = route.request();
    const url = request.url();
    if (request.method() !== 'GET' || /\/header\/selectors\//.test(url)) {
      await route.fallback();
      return;
    }
    const isDetail = /\/header\/[^/?]+/.test(url);
    await fulfillData(route, [HEADER], isDetail ? {} : { totalRows: 1 });
  };

  await page.route('**/sws/neo/amortization/header/**', headerHandler);
  await page.route('**/sws/neo/amortization/header**', headerHandler);

  return { journal, store };
}

async function openAmortization(page, options) {
  await login(page);
  const mock = await installAmortizationMock(page, options);
  await page.goto(`/amortization/${HEADER.id}`);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await expect(page.getByTestId('inline-lines-panel')).toBeVisible({ timeout: 15_000 });
  return mock;
}

/** The `<tr>` of one line. `data-row-id` is the row's only stable, id-bearing hook. */
const lineRow = (page, lineId) => page.locator(`[data-row-id="${lineId}"]`);

/**
 * Puts a row into inline-edit mode (or takes it out of it). The pencil lives in a hover-revealed
 * action strip and carries no `data-testid` — its label is in `aria-label`/`title`, so the name
 * pattern has to cover both locales (mock mode defaults to es_ES).
 */
async function toggleRowEdit(page, lineId) {
  const row = lineRow(page, lineId);
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole('button', { name: /editar línea|edit line/i }).click();
}

/**
 * The two amount inputs of a row in edit mode, in DOM order: percentage then amount. Both are
 * `MaskedAmountInput` (`type="text"` on purpose, so the browser does not reject the comma keystroke
 * under es-ES). `EditAmountCell` passes neither `name` nor `data-testid`, so the input falls back
 * to its stable, non-unique `field-number` testid: the pair is taken in DOM order, scoped to the
 * row. A per-field testid would be an improvement; reported, not patched.
 */
function numericInputs(page, lineId) {
  const inputs = lineRow(page, lineId).getByTestId('field-number');
  return { percentage: inputs.nth(0), amount: inputs.nth(1) };
}

/**
 * Two DIFFERENT triggers on one row: typing into `amount` moves focus off `percentage`, whose blur
 * fires PUT #1; Enter then blurs `amount` and fires PUT #2 while #1 is still open.
 */
async function amortizationTwoEdits(page, { journal }, { percentage: pct = '9.5', amount: amt = '1777' } = {}) {
  await toggleRowEdit(page, LINE_A.id);
  const { percentage, amount } = numericInputs(page, LINE_A.id);
  await expect(percentage).toBeVisible();

  await percentage.fill(pct);
  await amount.fill(amt);
  await amount.press('Enter');

  await expect
    .poll(() => settledCount(journal), { timeout: 20_000, message: 'expected two answered PUTs to /lines/<id>' })
    .toBe(2);
}

/**
 * Row A: edit, commit with Enter, then close edit mode from INSIDE the row (clicking outside it
 * would hit the outside-click handler and swallow the next row's pencil click). Row B: its write
 * must not wait for row A's, which is still open.
 */
async function amortizationEditTwoLines(page, { journal }) {
  await toggleRowEdit(page, LINE_A.id);
  const inputsA = numericInputs(page, LINE_A.id);
  await expect(inputsA.percentage).toBeVisible();
  await inputsA.percentage.fill('9.5');
  await inputsA.percentage.press('Enter');
  // The journal records a write on ARRIVAL, so this resolves while row A's PUT is still open.
  await expect.poll(() => journal.writes.length, { timeout: 10_000 }).toBe(1);
  await toggleRowEdit(page, LINE_A.id);

  await toggleRowEdit(page, LINE_B.id);
  const inputsB = numericInputs(page, LINE_B.id);
  await expect(inputsB.percentage).toBeVisible();
  await inputsB.percentage.fill('5.5');
  await inputsB.percentage.press('Enter');

  await expect
    .poll(() => journal.writes.length, { timeout: 20_000, message: 'expected one PUT per line' })
    .toBe(2);
}

async function amortizationRejectedEdit(page, { journal }) {
  await toggleRowEdit(page, LINE_A.id);
  const { percentage } = numericInputs(page, LINE_A.id);
  await expect(percentage).toBeVisible();
  await percentage.fill('9.5');
  await percentage.press('Enter');

  await expect.poll(() => settledCount(journal), { timeout: 20_000 }).toBeGreaterThan(0);
}

// ── Case: product — tariff prices ────────────────────────────────────────────

const PRODUCT = {
  id: 'prod-sf-1',
  searchKey: 'PROD-SF-1',
  name: 'Producto tarifas',
  _identifier: 'Producto tarifas',
  productType: 'I',
  'productType$_identifier': 'Item',
  purchase: true,
  sale: true,
  stocked: true,
  returnable: false,
  organization: 'org-1',
  client: 'client-1',
  updated: 'PRODUCT-V1',
};

const priceRow = (id, tariff) => ({
  id,
  product: PRODUCT.id,
  priceListVersion: `plv-${id}`,
  'priceListVersion$_identifier': `Version ${tariff}`,
  'priceList$_identifier': tariff,
  'priceListVersion$salesPriceList': true,
  'priceListVersion$default': true,
  'priceListVersion$validFromDate': '2026-01-01',
  standardPrice: '8',
  listPrice: '10',
  priceLimit: '10',
});

const ROW_A = priceRow('price-sf-a', 'Tarifa A');
const ROW_B = priceRow('price-sf-b', 'Tarifa B');

async function installProductPriceMock(page, { rows: seed = [ROW_A], holdMs = 0 } = {}) {
  const journal = createJournal();
  const store = createVersionedStore(seed);

  const priceHandler = async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();

    // Selector and defaults lookups are not record traffic — let `login()`'s stub answer them.
    if (/\/price\/selectors\//.test(url) || /\/price\/defaults/.test(url)) {
      await route.fallback();
      return;
    }

    const byId = url.match(/\/price\/([^/?]+)/);

    if (method === 'GET') {
      const data = byId ? store.all().filter((r) => r.id === byId[1]) : store.all();
      await fulfillData(route, data, { totalRows: data.length });
      return;
    }

    if (method === 'PATCH' && byId) {
      const recordId = byId[1];
      const entry = await recordWrite(route, journal, { recordId, holdMs });
      const merged = store.apply(recordId, entry.body);
      entry.respondedUpdated = merged.updated;
      await fulfillData(route, [merged]);
      return;
    }

    await route.fallback();
  };

  await page.route('**/sws/neo/product/price/**', priceHandler);
  await page.route('**/sws/neo/product/price**', priceHandler);

  await page.route('**/sws/neo/product/product/**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET' || /\/product\/product\/selectors\//.test(request.url())) {
      await route.fallback();
      return;
    }
    await fulfillData(route, [PRODUCT]);
  });

  return { journal, store };
}

async function openProductPricing(page, options) {
  await login(page);
  const mock = await installProductPriceMock(page, options);
  await page.goto(`/product/${PRODUCT.id}`);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  // "Contabilidad" is the default detail tab; the price bar lives in the non-default "Precio"
  // custom tab.
  await page.getByTestId('tab-custom:pricing').click();
  return mock;
}

/**
 * One tariff row, anchored on the row's own `price-delete-{id}` testid — the only id-bearing hook
 * the row emits. Every row of a price section sits on one CSS grid (`PRICE_ROW_GRID`), so a saved
 * row is `div.grid.items-end`; the add-tariff row shares those classes but has no
 * `price-delete-*` button, so the filter still picks exactly one row.
 */
const tariffRow = (page, rowId) => page
  .locator('div.grid.items-end')
  .filter({ has: page.getByTestId(`price-delete-${rowId}`) })
  .first();

/**
 * The `+` button of one of a row's two steppers, in DOM order: `standardPrice` (unit price) then
 * `listPrice`. `PriceStepper` emits no per-field `data-testid` (reported, not patched), so each
 * stepper is reached through its price input's stable testid. `MaskedAmountInput` gets no
 * `currency` prop here, so it renders the bare `<input>` with no wrapper and, inside a stepper, the
 * children are the input, the `−` button and the `+` button.
 */
function stepperPlus(page, rowId, field) {
  const index = field === 'standardPrice' ? 0 : 1;
  return tariffRow(page, rowId)
    .locator('input[data-testid="PriceStepperInput__d76b90"]')
    .nth(index)
    .locator('xpath=following-sibling::button[2]');
}

/**
 * Both clicks must land inside the stepper's 400ms debounce window: once the first write is in
 * flight the row's steppers are disabled (`disabled={saving}`), and `step()` bails out on a
 * disabled stepper — the second trigger would never be produced at all. Two consecutive Playwright
 * clicks are tens of milliseconds apart; if that is ever not enough, the failure is the "expected
 * two answered PATCHes" poll below, not a false green. Nothing may be awaited between the clicks.
 */
async function productTwoSteppers(page, { journal }) {
  const unitPlus = stepperPlus(page, ROW_A.id, 'standardPrice');
  const listPlus = stepperPlus(page, ROW_A.id, 'listPrice');
  await expect(unitPlus).toBeVisible({ timeout: 15_000 });

  await unitPlus.click();
  await listPlus.click();

  await expect
    .poll(() => settledCount(journal), {
      timeout: 20_000,
      message: 'expected two answered PATCHes to /price/<id> (one per stepper)',
    })
    .toBe(2);
}

async function productTwoRows(page, { journal }) {
  const plusA = stepperPlus(page, ROW_A.id, 'standardPrice');
  const plusB = stepperPlus(page, ROW_B.id, 'standardPrice');
  await expect(plusA).toBeVisible({ timeout: 15_000 });
  await expect(plusB).toBeVisible();

  await plusA.click();
  await plusB.click();

  await expect
    .poll(() => journal.writes.length, { timeout: 20_000, message: 'expected one PATCH per row' })
    .toBe(2);
}

// ── The cases ────────────────────────────────────────────────────────────────

/**
 * One entry per window. `open(page, options)` installs the mock and returns `{ journal, store? }`;
 * `twoWrites(page, mock, values?)` drives the gesture that produces two writes to one record and
 * resolves once both are answered. `holdMs` is how long each write is held open — it must outlast
 * the gesture's own debounce, or there is nothing to observe. Optional behaviours (`token`,
 * `parallel`, `latestSnapshot`, `rejection`) generate their test only when present.
 */
const CASES = [
  {
    title: 'Contacts — credit limit',
    target: `/businessPartner/${BP_ID}`,
    keyHint: 'Every credit/tax field PATCHes this one endpoint, so the queue has to be keyed by the '
      + 'business partner id, not by field name.',
    recordId: BP_ID,
    open: openContacts,
    // 1500ms comfortably exceeds the stepper's own 400ms debounce, so the second commit is
    // guaranteed to be requested while the first PATCH is still open.
    holdMs: 1_500,
    twoWrites: contactsTwoCommits,
    afterSerialised: (journal, first, second) => {
      // The queue must COALESCE the mid-flight edit, not drop it: the value the user last asked
      // for has to be what the server ends up holding.
      expect(
        second.body?.creditLimit,
        `the second PATCH must persist the value the user last committed (1002), not the one the `
        + `first write already stored. Journal: ${describeWrites(journal)}`,
      ).toBe(1002);
    },
    token: { holdMs: 1_500 },
  },
  {
    title: 'Modelo 303 — manual data',
    target: '/fiscal303/declarations',
    keyHint: 'Guardar disables itself while saving, so Calcular is the only click that can race it.',
    open: openFiscal303,
    // 2500ms comfortably outlasts the round trip of a single explicit click, so the second
    // explicit save is guaranteed to be requested while the first PUT is still open.
    holdMs: 2_500,
    twoWrites: fiscal303GuardarThenCalcular,
    latestSnapshot: { holdMs: 2_500 },
  },
  {
    title: 'Amortization — lines',
    target: `/lines/${LINE_A.id}`,
    keyHint: 'Writes to one record must be serialised by useRecordWriteQueue, keyed by recordId.',
    recordId: LINE_A.id,
    open: openAmortization,
    // 800ms is long enough that a second, unqueued write would demonstrably start inside the
    // first one's window, and short enough not to slow the suite down.
    holdMs: 800,
    twoWrites: amortizationTwoEdits,
    afterSerialised: (journal) => expectFieldsPersisted(journal, ['amortizationPercentage', 'amortizationAmount']),
    token: { holdMs: 150, values: { percentage: '7.25', amount: '1888' } },
    parallel: {
      noun: 'line',
      holdMs: 2_000,
      options: { lines: [LINE_A, LINE_B] },
      ids: [LINE_A.id, LINE_B.id],
      run: amortizationEditTwoLines,
    },
    rejection: { options: { putStatus: 500 }, run: amortizationRejectedEdit },
  },
  {
    title: 'Product — tariff prices',
    target: `/price/${ROW_A.id}`,
    keyHint: 'A per-input guard cannot see its sibling stepper — both must go through '
      + 'useRecordWriteQueue, keyed by row.id.',
    recordId: ROW_A.id,
    open: openProductPricing,
    holdMs: 800,
    twoWrites: productTwoSteppers,
    afterSerialised: (journal) => expectFieldsPersisted(journal, ['standardPrice', 'listPrice']),
    token: { holdMs: 150 },
    parallel: {
      noun: 'tariff row',
      holdMs: 2_000,
      options: { rows: [ROW_A, ROW_B] },
      ids: [ROW_A.id, ROW_B.id],
      run: productTwoRows,
    },
  },
];

// ── Tests ────────────────────────────────────────────────────────────────────

test.describe('Single-flight writes — one record never has two writes in flight', () => {
  for (const cfg of CASES) {
    test.describe(cfg.title, () => {
      test('two writes to the same record never overlap and the second waits for the first', async ({ page }) => {
        const mock = await cfg.open(page, { holdMs: cfg.holdMs });
        await cfg.twoWrites(page, mock);
        const { journal } = mock;

        expect(journal.writes, `exactly two writes expected. Journal: ${describeWrites(journal)}`)
          .toHaveLength(2);
        const [first, second] = journal.writes;

        if (cfg.recordId) {
          expect(first.recordId, `both writes must target the same record. Journal: ${describeWrites(journal)}`)
            .toBe(cfg.recordId);
          expect(second.recordId).toBe(cfg.recordId);
        }

        expectSerialised(journal, first, second, cfg);
        cfg.afterSerialised?.(journal, first, second);
      });

      if (cfg.token) {
        test('the second write carries the token the first write returned, never the one it reused', async ({ page }) => {
          const mock = await cfg.open(page, { holdMs: cfg.token.holdMs });
          await cfg.twoWrites(page, mock, cfg.token.values);
          const { journal, store } = mock;

          const [first, second] = writesFor(journal, cfg.recordId);
          expectTokenChained(journal, first, second, store.initialToken(cfg.recordId), cfg);
        });
      }

      if (cfg.parallel) {
        test('writes to different records still run in parallel', async ({ page }) => {
          // The guard against "fixing" the race by serialising everything: the queue is keyed by
          // the record id, so two records must remain independent. The long hold leaves ample room
          // for the UI interaction that triggers the second write while the first is still open.
          const mock = await cfg.open(page, { ...cfg.parallel.options, holdMs: cfg.parallel.holdMs });
          await cfg.parallel.run(page, mock);
          const { journal } = mock;

          const [idA, idB] = cfg.parallel.ids;
          expectStillParallel(journal, writesFor(journal, idA)[0], writesFor(journal, idB)[0], cfg);
        });
      }

      if (cfg.latestSnapshot) {
        test('the queued save replays the latest snapshot, not the one already saved', async ({ page }) => {
          const mock = await cfg.open(page, { holdMs: cfg.latestSnapshot.holdMs });
          await cfg.twoWrites(page, mock);

          const [first, second] = mock.journal.writes;
          expectLatestSnapshotReplayed(mock.journal, first, second);
        });
      }

      if (cfg.rejection) {
        test('a rejected write is reported to the user instead of failing silently', async ({ page }) => {
          const mock = await cfg.open(page, cfg.rejection.options);
          await cfg.rejection.run(page, mock);

          // The refusal used to produce no toast and no error state, and the edit just reappeared
          // with its old value after the next refetch — which reads to the user as "the app lost my
          // change". Sonner v2 marks each toast with data-type — see docs/e2e-testing-guide.md
          // § "Toast selectors".
          await expect(page.locator('[data-type="error"]')).toBeVisible({ timeout: 10_000 });
        });
      }
    });
  }
});
