// @covers tools/app-shell/src/lib/gridFitWidth.js
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitColumnWidthPx } from '../gridFitWidth.js';

let host;

function build({ header = 'Name', body = ['a'], footer = null, otherBody = ['x'] } = {}) {
  host.innerHTML = `
    <div id="wrap">
      <table id="head"><thead><tr>
        <th id="th" data-w="${header}"><div id="sep" role="separator"></div></th>
      </tr></thead></table>
      <table id="body"><tbody>
        ${body.map((w) => `<tr><td data-grid-column="name" data-w="${w}">${w}</td><td data-grid-column="other" data-w="${otherBody[0]}"></td></tr>`).join('')}
      </tbody>${footer ? `<tfoot><tr><td data-grid-column="name" data-w="${footer}"></td></tr></tfoot>` : ''}</table>
    </div>`;
  return host.querySelector('#sep');
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const w = this.dataset?.w;
    return { width: w && /^\d+$/.test(w) ? Number(w) : (w?.length ?? 0) };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  host.remove();
});

describe('fitColumnWidthPx', () => {
  it('returns the widest body cell plus slack when a value is longer than the header', () => {
    expect(fitColumnWidthPx(build({ header: '40', body: ['100', '220', '90'] }), 'name')).toBe(222);
  });

  it('keeps the header width when it is wider than every value', () => {
    expect(fitColumnWidthPx(build({ header: '300', body: ['100'] }), 'name')).toBe(302);
  });

  it('counts footer cells and ignores neighbouring columns', () => {
    expect(fitColumnWidthPx(build({ header: '40', body: ['50'], footer: '400', otherBody: ['900'] }), 'name')).toBe(402);
  });

  it('does not measure cells of a table nested in the list', () => {
    const sep = build({ header: '40', body: ['50'] });
    const nested = document.createElement('table');
    nested.innerHTML = '<tbody><tr><td data-grid-column="name" data-w="999"></td></tr></tbody>';
    host.querySelector('#body td').appendChild(nested);
    expect(fitColumnWidthPx(sep, 'name')).toBe(52);
  });

  it('returns null without a table, without marked cells, or without layout', () => {
    const lone = document.createElement('div');
    host.appendChild(lone);
    expect(fitColumnWidthPx(lone, 'name')).toBeNull();
    expect(fitColumnWidthPx(build({ body: [] }), 'name')).toBeNull();
    expect(fitColumnWidthPx(build({ header: '0', body: ['0'] }), 'name')).toBeNull();
  });

  it('removes its measuring node and ignores inline sizing on the clones', () => {
    const sep = build({ header: '40', body: ['60'] });
    host.querySelector('#body td').style.maxWidth = '10px';
    const before = host.querySelector('#wrap').children.length;
    fitColumnWidthPx(sep, 'name');
    expect(host.querySelector('#wrap').children.length).toBe(before);
    expect(document.querySelectorAll('[aria-hidden="true"] table').length).toBe(0);
  });
});
