/**
 * @covers tools/app-shell/src/components/reports/reportActionBridge.js
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { attachReportActionBridge, REPORT_ACTION_TYPES } from '../reportActionBridge.js';

const fakeWindow = () => ({ postMessage: vi.fn(), location: { origin: 'https://app.test' } });

describe('attachReportActionBridge', () => {
  let doc;
  beforeEach(() => {
    doc = document.implementation.createHTMLDocument('r');
    doc.body.innerHTML = `
      <span id="bp" data-report-action="aging-drilldown" data-bp-id="X" data-bp-name="O'Brien"><b id="child">x</b></span>
      <span id="tb" data-report-action="trial-balance-drilldown" data-account-id="1" data-account-value="4000"
        data-account-name="Ventas" data-dimension-group-by="bpartner" data-dimension-id="" data-dimension-value="V"></span>
      <span id="bad" data-report-action="evil-type" data-x="1"></span>
      <p id="out">text</p>`;
  });

  it('posts the dataset of the closest action element from a nested click, to the own origin', () => {
    const w = fakeWindow();
    attachReportActionBridge(doc, w);
    doc.getElementById('child').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'aging-drilldown', bpId: 'X', bpName: "O'Brien" }, 'https://app.test');
  });

  it('keeps the validated action type when the element also has a data-type attribute', () => {
    const w = fakeWindow();
    attachReportActionBridge(doc, w);
    const action = doc.getElementById('bp');
    action.dataset.type = 'unrelated-type';
    action.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(w.postMessage).toHaveBeenCalledWith(
      { type: 'aging-drilldown', bpId: 'X', bpName: "O'Brien" }, 'https://app.test');
  });

  it('keeps empty values as empty-string keys', () => {
    const w = fakeWindow();
    attachReportActionBridge(doc, w);
    doc.getElementById('tb').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(w.postMessage).toHaveBeenCalledWith({
      type: 'trial-balance-drilldown', accountId: '1', accountValue: '4000', accountName: 'Ventas',
      dimensionGroupBy: 'bpartner', dimensionId: '', dimensionValue: 'V',
    }, 'https://app.test');
  });

  it('ignores clicks outside an action element and unknown types', () => {
    const w = fakeWindow();
    attachReportActionBridge(doc, w);
    doc.getElementById('out').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    doc.getElementById('bad').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(w.postMessage).not.toHaveBeenCalled();
  });

  it('does not duplicate messages when attached twice and stops after detach', () => {
    const w = fakeWindow();
    attachReportActionBridge(doc, w);
    const detach = attachReportActionBridge(doc, w);
    doc.getElementById('bp').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    detach();
    doc.getElementById('bp').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('exposes the four known action types', () => {
    expect([...REPORT_ACTION_TYPES].sort()).toEqual(
      ['aging-drilldown', 'gl-entry-drilldown', 'navigate-invoice', 'trial-balance-drilldown']);
  });
});
