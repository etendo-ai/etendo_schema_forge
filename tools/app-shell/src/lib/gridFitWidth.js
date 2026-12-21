/**
 * Fit a list column to its content (explicit user gesture on the column separator).
 *
 * Default widths stay constants per type and are never measured from content, so columns do not
 * move on sort or paging. This module only runs when the user asks for it, and measures the cells
 * as rendered (formatted amounts, dates, pills, FK links), so no per-type knowledge is needed.
 */

// Same rounding slack as NO_TRUNCATE_CELL_CHROME_PX (linesContentWidth.js).
const FIT_SLACK_PX = 2;

function collectBodyCells(root, columnKey) {
  const marked = Array.from(root.querySelectorAll('[data-grid-column]'))
    .filter((el) => el.dataset.gridColumn === columnKey && !el.closest('thead'));
  if (!marked.length) return [];
  // The first match decides which table is the list body, so cells of a nested table are skipped.
  const bodyTable = marked[0].closest('table');
  return marked.filter((el) => el.closest('table') === bodyTable);
}

// The header may live in its own sticky table, so climb until an ancestor holds the body cells.
function findBodyCells(headerTable, columnKey) {
  for (let node = headerTable; node; node = node.parentElement) {
    const cells = collectBodyCells(node, columnKey);
    if (cells.length) return cells;
  }
  return [];
}

function stripSizing(el) {
  for (const prop of ['width', 'minWidth', 'maxWidth']) el.style[prop] = '';
}

function naturalWidthsPx(cells, host) {
  const container = document.createElement('div');
  container.setAttribute('aria-hidden', 'true');
  container.style.cssText = 'position:absolute;visibility:hidden;left:-99999px;top:0;pointer-events:none';
  const table = document.createElement('table');
  table.style.cssText = 'table-layout:auto;width:max-content;white-space:nowrap';
  const body = document.createElement('tbody');
  const clones = cells.map((cell) => {
    const clone = cell.cloneNode(true);
    stripSizing(clone);
    clone.querySelectorAll('[style]').forEach(stripSizing);
    const row = document.createElement('tr');
    row.appendChild(clone);
    body.appendChild(row);
    return clone;
  });
  table.appendChild(body);
  container.appendChild(table);
  host.appendChild(container);
  try {
    return clones.map((clone) => clone.getBoundingClientRect().width);
  } finally {
    container.remove();
  }
}

/**
 * @param {Element} fromElement an element inside the column header cell (the resize separator)
 * @param {string} columnKey the column's `data-grid-column` marker
 * @returns {number|null} natural width in px (header and widest cell, plus slack), or null when
 *   it cannot be measured (no table, no marked cells, no layout engine)
 */
export function fitColumnWidthPx(fromElement, columnKey) {
  const headerCell = fromElement?.closest?.('th');
  const headerTable = headerCell?.closest('table');
  if (!headerCell || !headerTable || !columnKey) return null;
  const cells = findBodyCells(headerTable, columnKey);
  if (!cells.length) return null;
  const host = headerTable.parentElement ?? document.body;
  const widest = Math.max(0, ...naturalWidthsPx([headerCell, ...cells], host));
  return widest > 0 ? Math.ceil(widest) + FIT_SLACK_PX : null;
}
