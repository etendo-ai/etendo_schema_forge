// @covers tools/app-shell/src/components/reports/reportActionBridge.js
// @covers tools/app-shell/src/pages/ReportViewerPage.jsx
/**
 * Report templates render into an iframe that inherits the app CSP: inline
 * `on*` attributes violate `script-src-attr`. Links use `data-report-action`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPORT_ACTION_TYPES } from '../src/components/reports/reportActionBridge.js';

const ARTIFACTS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'artifacts');
const templates = readdirSync(ARTIFACTS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  .flatMap((d) => readdirSync(join(ARTIFACTS, d)).filter((f) => /^template.*\.hbs$/.test(f)).map((f) => join(ARTIFACTS, d, f)))
  .filter((p) => existsSync(p));

describe('report templates — no inline event handlers', () => {
  it('finds report templates', () => assert.ok(templates.length > 0));
  for (const p of templates) {
    const src = readFileSync(p, 'utf8');
    it(`${p.split('/artifacts/')[1]} has no on* attribute`, () => {
      assert.doesNotMatch(src, /\son[a-z]+\s*=/i);
    });
    it(`${p.split('/artifacts/')[1]} only uses known data-report-action types`, () => {
      for (const m of src.matchAll(/data-report-action="([^"]*)"/g)) {
        assert.ok(REPORT_ACTION_TYPES.includes(m[1]), `unknown action ${m[1]}`);
      }
    });
  }

  it('ReportViewerPage attaches the bridge in both iframe writers (main viewer and drill-down modal)', () => {
    const page = readFileSync(join(ARTIFACTS, '..', 'tools', 'app-shell', 'src', 'pages', 'ReportViewerPage.jsx'), 'utf8');
    assert.equal([...page.matchAll(/d\.close\(\);\s*attachReportActionBridge\(d\);/g)].length, 2);
  });
});
