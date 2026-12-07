import { test, expect } from '../helpers/test.js';
import { appendFileSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { login } from '../helpers/auth.js';
import { chooseReportOption } from '../helpers/selectors.js';

// @covers tools/app-shell/src/pages/ReportViewerPage.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportView.jsx
// @covers tools/app-shell/src/components/reports/dynamic/DynamicReportPanel.jsx

/**
 * Idea #20 benchmark (ETP-6490): how long, and how many clicks, it takes to open a report and to adjust
 * it, in the old viewer (parameters + "Generar") against the interactive view. Not a test: it measures,
 * against a real backend and real data, and writes one NDJSON line per run for etendo-kpis'
 * `npm run report-benchmark:load`. Driven by scripts/bench/report-adjust.sh, which starts the dev server
 * with the dynamic-report flags off (BENCH_VIEWER=old) or on (BENCH_VIEWER=new); skipped without BENCH_OUT.
 *
 * Rules (plan, fixed before measuring): every scripted click, option pick or native select change is
 * one action, and so is a key press that commits instead of a click; typing is free. The clock runs
 * from just before the first action to the moment the data is on screen: the old viewer's /render
 * answer plus the iframe's rows; the new view's /query answer plus its rows, or, for the changes that
 * send no query (account level, comparison), the table's own change. Each run starts from a freshly
 * loaded and opened report; the first run of each cell is a warm-up the loader discards.
 *
 * Scenarios per report: opening, period, bPartner, accountLevel, comparison. No organization scenario
 * (the GO tenants have one org, so the new view hides that select), and no comparison on the trial
 * balance (only the interactive view offers it).
 *
 * Env: BENCH_VIEWER old|new, BENCH_COMPANY (label), BENCH_CREDENTIALS (JSON with email/password),
 * BENCH_OUT (NDJSON, appended), BENCH_FACT_ROWS, BENCH_COMMIT, BENCH_REPS (default 10),
 * BENCH_REPORTS / BENCH_SCENARIOS (comma lists to narrow a run).
 */

const VIEWER = process.env.BENCH_VIEWER;
const OUT = process.env.BENCH_OUT;
const REPS = Number(process.env.BENCH_REPS || 10);
const COMPANY = process.env.BENCH_COMPANY || 'large';
const FACT_ROWS = process.env.BENCH_FACT_ROWS ? Number(process.env.BENCH_FACT_ROWS) : null;
const CREDENTIALS = process.env.BENCH_CREDENTIALS ? JSON.parse(readFileSync(process.env.BENCH_CREDENTIALS, 'utf8')) : null;
const only = (name) => (process.env[name] ? process.env[name].split(',') : null);

const QUERY = /\/api\/reports\/[^/]+\/query/;
const RENDER = /\/api\/reports\/[^/]+\/render/;
const YEAR = new Date().getFullYear();
const PREVIOUS_YEAR = String(YEAR - 1);
// Fiscal years are listed as "<year> (<calendar>)".
const yearLabel = (year) => new RegExp(`^${year}\\b`);

// Account level each report is switched to: one both viewers offer, other than the report's default.
const REPORTS = {
  'profit-loss': { level: 'S', yearSelector: true, compare: true },
  'balance-sheet': { level: 'S', yearSelector: true, compare: true },
  'report-trial-balance': { level: 'C', yearSelector: false, compare: false },
};
const SCENARIOS = ['opening', 'period', 'bPartner', 'accountLevel', 'comparison'];

/** Counts the actions of one scripted path (see the rules above). */
function actions(page) {
  let count = 0;
  return {
    click: async (locator) => { count += 1; await locator.click(); },
    // A select change is one logical action (trigger click + item click).
    choose: async (testId, value) => { count += 1; await chooseReportOption(page, testId, value); },
    press: async (locator, key) => { count += 1; await locator.press(key); },
    type: (locator, text) => locator.fill(text),
    get count() { return count; },
    page,
  };
}

const pad = (n) => String(n).padStart(2, '0');
const esDate = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
/** The trial balance's period scenario: the current quarter up to today, as the new view's "Trimestre" sets it. */
function quarterToDate() {
  const today = new Date();
  return { from: esDate(new Date(today.getFullYear(), today.getMonth() - (today.getMonth() % 3), 1)), to: esDate(today) };
}
/** The trial balance's opening range in the old viewer, which starts with no dates: the year to date. */
const yearToDate = () => ({ from: esDate(new Date(YEAR, 0, 1)), to: esDate(new Date()) });

// --- old viewer: parameters sidebar + "Generar" + iframe ---------------------------------------------
const old = {
  param: (page, name) => page.getByTestId(`ReportSidebar__param-${name}`),
  async ready(page) {
    await expect(page.frameLocator('iframe').locator('tr').first()).toBeVisible({ timeout: 120_000 });
  },
  async run(a) {
    const rendered = a.page.waitForResponse(RENDER, { timeout: 120_000 });
    await a.click(a.page.getByTestId('ReportSidebar__run'));
    await rendered;
    await old.ready(a.page);
  },
  /** Loads the report and gets it to data on screen: the old viewer starts empty, its fiscal year unset. */
  async prepare(a, report, cfg) {
    await a.page.goto(`/report-viewer?report=${report}`);
    if (cfg.yearSelector) await old.pickYear(a, 'yearId', String(YEAR));
    else await old.dates(a, yearToDate());
    await old.run(a);
  },
  async open(page, report, cfg) { await old.prepare(actions(page), report, cfg); },
  async pickYear(a, param, year) {
    await a.click(old.param(a.page, param).getByRole('button').first());
    await a.click(a.page.getByTestId(/^report-selector-popup-option-/).filter({ hasText: yearLabel(year) }).first());
  },
  /** Types both dates: focus (1) + type (free) + Enter to commit (1) each. */
  async dates(a, { from, to }) {
    for (const [name, value] of [['dateFrom', from], ['dateTo', to]]) {
      const input = old.param(a.page, name).locator('input');
      await a.click(input);
      await a.type(input, value);
      await a.press(input, 'Enter');
    }
  },
  async section(a, id) { await a.click(a.page.getByTestId(`ReportSidebar__section-${id}`)); },
  scenarios: {
    opening: (a, report, cfg) => old.prepare(a, report, cfg),
    async period(a, report, cfg) {
      if (cfg.yearSelector) {
        await old.pickYear(a, 'yearId', PREVIOUS_YEAR);
      } else {
        await old.dates(a, quarterToDate());
      }
      await old.run(a);
    },
    async bPartner(a) {
      await old.section(a, 'dimensiones');
      await a.click(old.param(a.page, 'bPartnerId').getByTestId('PopupMultiSelector__open'));
      await a.click(a.page.getByTestId('PopupMultiSelector__option').first());
      await a.click(a.page.getByTestId('PopupMultiSelector__confirm'));
      await old.run(a);
    },
    async accountLevel(a, report, cfg) {
      await old.section(a, 'agrupacion');
      await a.click(a.page.getByTestId('field-accountLevel-chip'));
      await a.click(a.page.getByTestId(`option-accountLevel-${cfg.level}`));
      await old.run(a);
    },
    async comparison(a) {
      await old.section(a, 'comparacion');
      await a.click(old.param(a.page, 'compareTo').getByRole('switch'));
      await old.pickYear(a, 'referenceYearId', PREVIOUS_YEAR);
      await old.run(a);
    },
  },
};

// --- new view: in-place filters, /query, DOM changes -----------------------------------------------
// The select is a Radix list: its items exist only while open, so read them (untimed) by opening it and closing it again.
const optionsOf = async (page, testId) => {
  await page.getByTestId(testId).click();
  const items = page.locator(`[data-testid^="${testId}-option-"]`);
  const options = await items.evaluateAll((els, prefix) => els.map((el) => ({ value: el.dataset.testid.slice(prefix.length), text: el.textContent })), `${testId}-option-`);
  await page.keyboard.press('Escape');
  return options;
};
const optionValue = async (page, testId, year) => (await optionsOf(page, testId)).find((o) => yearLabel(year).test(o.text))?.value;
const rows = (page) => page.getByTestId('DynamicReportTable__row');
const neu = {
  async ready(page) {
    await expect(page.getByTestId('DynamicReportView')).toBeVisible({ timeout: 60_000 });
    await expect(rows(page).first()).toBeVisible({ timeout: 120_000 });
  },
  async open(page, report) {
    const queried = page.waitForResponse(QUERY, { timeout: 120_000 });
    await page.goto(`/report-viewer?report=${report}`);
    await queried;
    await neu.ready(page);
  },
  /** Arms the /query wait before the action, so a fast answer is never missed. */
  async queried(a, action) {
    const queried = a.page.waitForResponse(QUERY, { timeout: 120_000 });
    await action();
    await queried;
    // The previous rows stay on screen (faded) while a query runs: wait for the new answer to be parsed and rendered.
    await expect(a.page.getByTestId('DynamicReportView__loading')).toBeHidden({ timeout: 120_000 });
    await neu.ready(a.page);
  },
  scenarios: {
    async opening(a, report) { await neu.open(a.page, report); },
    async period(a, report, cfg) {
      await neu.queried(a, async () => (cfg.yearSelector
        ? a.choose('DynamicReportPanel__year', cfg.yearOption)
        : a.click(a.page.getByTestId('DynamicReportPanel__shortcut-quarter'))));
    },
    async bPartner(a) {
      const picker = a.page.getByTestId('DynamicReportPanel__picker-bPartnerId');
      await a.click(picker.getByTestId('PopupMultiSelector__open'));
      await a.click(a.page.getByTestId('PopupMultiSelector__option').first());
      await neu.queried(a, () => a.click(a.page.getByTestId('PopupMultiSelector__confirm')));
    },
    async accountLevel(a, report, cfg) {
      const { before } = cfg;
      await a.choose('DynamicReportPanel__level', cfg.level);
      await expect.poll(() => a.page.getByTestId('DynamicReportTable').innerHTML(), { timeout: 60_000 }).not.toBe(before);
      await neu.ready(a.page);
    },
    async comparison(a) {
      await a.choose('DynamicReportPanel__compare', cfg.compareOption);
      await expect(a.page.getByTestId('DynamicReportTable__variation').first()).toBeVisible({ timeout: 60_000 });
    },
  },
};

// Page reads a scenario needs, done before the clock starts so no round-trip is timed.
neu.before = {
  period: async (page, cfg) => (cfg.yearSelector ? { yearOption: await optionValue(page, 'DynamicReportPanel__year', PREVIOUS_YEAR) } : {}),
  comparison: async (page) => ({ compareOption: (await optionsOf(page, 'DynamicReportPanel__compare'))[1]?.value }), // the first real comparison, after "none"
  accountLevel: async (page) => ({ before: await page.getByTestId('DynamicReportTable').innerHTML() }),
};

const VIEWERS = { old, new: neu };

test.describe('Report adjust benchmark (ETP-6490)', () => {
  test.skip(!OUT || !VIEWERS[VIEWER] || !CREDENTIALS, 'run through scripts/bench/report-adjust.sh (BENCH_OUT, BENCH_VIEWER, BENCH_CREDENTIALS)');

  for (const [report, cfg] of Object.entries(REPORTS)) {
    if (only('BENCH_REPORTS') && !only('BENCH_REPORTS').includes(report)) continue;
    for (const scenario of SCENARIOS) {
      if (only('BENCH_SCENARIOS') && !only('BENCH_SCENARIOS').includes(scenario)) continue;
      if (scenario === 'comparison' && !cfg.compare) continue;

      test(`${VIEWER} · ${report} · ${scenario}`, async ({ page }) => {
        const viewer = VIEWERS[VIEWER];
        await login(page, { user: CREDENTIALS.email, password: CREDENTIALS.password });
        for (let rep = 0; rep <= REPS; rep += 1) {
          if (scenario !== 'opening') await viewer.open(page, report, cfg); // untimed: start from data on screen
          const before = (await viewer.before?.[scenario]?.(page, cfg)) ?? {};
          const a = actions(page);
          const t0 = performance.now();
          await viewer.scenarios[scenario](a, report, { ...cfg, ...before, page });
          const ms = Math.round(performance.now() - t0);
          appendFileSync(OUT, `${JSON.stringify({
            company: COMPANY, factAcctRows: FACT_ROWS, viewer: VIEWER, report, scenario, rep, warmup: rep === 0,
            ms, clicks: a.count, measuredAt: new Date().toISOString(), commit: process.env.BENCH_COMMIT || null,
          })}\n`);
          if (scenario === 'opening') await page.goto('about:blank');
        }
      });
    }
  }
});
