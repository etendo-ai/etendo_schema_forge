// @covers artifacts/aging-payable/template.hbs
// @covers artifacts/aging-receivable/template.hbs
// @covers artifacts/report-trial-balance/template.hbs
// @covers artifacts/report-general-ledger/template.hbs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import Handlebars from 'handlebars';
import { JSDOM } from 'jsdom';
import { registerReportHelpers } from '../../../templates/reports/helpers/report-html-helpers.js';
import { attachReportActionBridge } from '../src/components/reports/reportActionBridge.js';
import { expandBrandingPartial } from './reportBrandingPartialHelper.js';

// ETP-6779 — a record name is user input. With quotes and markup in it, a rendered report must keep it
// as inert data: no extra element, no inline handler, and the drill-down receives the exact name.
const NAME = `O'Brien "Q" &amp; <b data-injected="1">x</b>`;

const ARTIFACTS = resolve(import.meta.dirname, '../../../artifacts');

function render(report, data) {
  const hbs = Handlebars.create();
  const dir = join(ARTIFACTS, report);
  registerReportHelpers(hbs, readFileSync(join(dir, 'helpers.js'), 'utf8'));
  const source = expandBrandingPartial(readFileSync(join(dir, 'template.hbs'), 'utf8'));
  return new JSDOM(hbs.compile(source)(data)).window.document;
}

function assertInert(doc) {
  assert.equal(doc.querySelector('[data-injected]'), null, 'the name was parsed as markup');
  assert.equal(doc.querySelector('script'), null, 'a script element was rendered');
  const handlers = [...doc.querySelectorAll('*')].flatMap((el) => el.getAttributeNames().filter((a) => a.startsWith('on')));
  assert.deepEqual(handlers, [], 'inline event handlers were rendered');
}

/** Clicks every `[data-report-action=action]` and returns what the bridge posted. */
function clickAll(doc, action) {
  const posted = [];
  const detach = attachReportActionBridge(doc, {
    location: { origin: 'https://app.example' },
    postMessage: (data, origin) => posted.push({ data, origin }),
  });
  doc.querySelectorAll(`[data-report-action="${action}"]`).forEach((el) => {
    el.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
  });
  detach();
  return posted;
}

for (const report of ['aging-payable', 'aging-receivable']) {
  describe(`${report} with a hostile contact name`, () => {
    const row = { bPartnerId: 'bp-1', bPartner: NAME, docs: [{ invoiceId: 'inv-1', docNo: NAME }] };
    for (const showDetails of [false, true]) {
      it(`keeps it inert (${showDetails ? 'detail' : 'summary'} view)`, () => {
        const doc = render(report, { rows: [row], meta: { showDetails, params: { showDetails }, labels: {}, ui: {} } });
        assertInert(doc);
        assert.ok(doc.body.textContent.includes(NAME), 'the name is not shown as text');
      });
    }

    it('hands the exact name to the drill-down as data', () => {
      const doc = render(report, { rows: [row], meta: { params: {}, labels: {}, ui: {} } });
      const posted = clickAll(doc, 'aging-drilldown');
      assert.deepEqual(posted, [{
        data: { type: 'aging-drilldown', bpId: 'bp-1', bpName: NAME },
        origin: 'https://app.example',
      }]);
    });
  });
}

describe('report-trial-balance with a hostile account name', () => {
  const account = { account_id: 'acc-1', account_no: NAME, account_name: NAME };
  const views = {
    flat: { rows: [account], meta: { params: { groupBy: '', accountLevel: 'S' }, labels: {} } },
    'grouped by dimension': {
      rows: [account],
      meta: {
        params: { groupBy: 'bpartner', accountLevel: 'S' },
        labels: {},
        tbGroups: [{ ...account, dimensionRows: [{ dimensionId: 'd-1', dimensionValue: NAME }] }],
      },
    },
  };
  for (const [view, data] of Object.entries(views)) {
    it(`keeps it inert and drills down with the exact name (${view})`, () => {
      const doc = render('report-trial-balance', data);
      assertInert(doc);
      const posted = clickAll(doc, 'trial-balance-drilldown');
      assert.ok(posted.length > 0, 'no drill-down link rendered');
      for (const { data: message } of posted) assert.equal(message.accountName, NAME);
    });
  }
});

describe('report-general-ledger with hostile record names', () => {
  const entry = { fact_acct_group_id: 'g-1', dateacct: '2026-01-31', bpname: NAME, productname: NAME, groupbyname: NAME };
  const account = { value: NAME, name: NAME, opening: {}, closing: {}, rows: [entry] };
  const views = {
    'grouped by dimension': { params: { groupBy: 'bpartner', showDimensions: 'true' }, groups: [{ dimensionValue: NAME, accounts: [account] }] },
    flat: { params: { groupBy: '', showDimensions: 'true' }, groups: [{ accounts: [account] }], accounts: [account] },
  };
  for (const [view, meta] of Object.entries(views)) {
    it(`keeps them inert and keeps the entry drill-down (${view})`, () => {
      const doc = render('report-general-ledger', { rows: [entry], meta: { ...meta, labels: {}, ui: {} } });
      assertInert(doc);
      assert.ok(doc.body.textContent.includes(NAME), 'the name is not shown as text');
      const posted = clickAll(doc, 'gl-entry-drilldown');
      assert.ok(posted.length > 0, 'no drill-down link rendered');
      assert.equal(posted[0].data.factAcctGroupId, 'g-1');
    });
  }
});
