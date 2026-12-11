import { useCallback, useLayoutEffect, useState } from 'react';
import { computeRecordToolbarLayout, DEFAULT_KEBAB_WIDTH } from './recordToolbarLayout.js';
import { useIsPhoneViewport as useIsMobile } from '@/hooks/useIsPhoneViewport.js';

const EMPTY_LAYOUT = Object.freeze({ hiddenActions: [], hiddenBadges: [] });
const SKIP_SELECTOR = '[data-rt-action],[data-rt-badge],[data-rt-kebab],[data-rt-plus],[data-rt-plus-probe]';

const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);
const sameLayout = (a, b) => sameIds(a.hiddenActions, b.hiddenActions) && sameIds(a.hiddenBadges, b.hiddenBadges);

function byDomOrder(a, b) {
  if (a.el === b.el) return 0;
  // eslint-disable-next-line no-bitwise
  return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

function isInFlow(el) {
  return el.offsetWidth > 0 && getComputedStyle(el).position !== 'absolute';
}

/** Widths of a group's direct children that are neither registered items nor toolbar chrome. */
function fixedWidths(group) {
  return Array.from(group.children)
    .filter((el) => !el.matches(SKIP_SELECTOR) && !el.querySelector(SKIP_SELECTOR) && isInFlow(el))
    .map((el) => el.offsetWidth);
}

function registeredIn(items, type, group) {
  const found = [];
  for (const [id, entry] of items) {
    const el = entry.elementRef.current;
    // An item outside its group (e.g. inside a portal'd modal) or rendering nothing is ignored.
    if (entry.type === type && el && group.contains(el) && el.childElementCount > 0) {
      found.push({ id, el, descriptor: entry.descriptorRef.current });
    }
  }
  return found.sort(byDomOrder);
}

/** Reads the current geometry of the toolbar into computeRecordToolbarLayout's input. */
export function readToolbarGeometry(row, left, right, items) {
  const rowStyle = getComputedStyle(row);
  const rowWidth = row.clientWidth
    - (Number.parseFloat(rowStyle.paddingLeft) || 0)
    - (Number.parseFloat(rowStyle.paddingRight) || 0);
  const gap = Number.parseFloat(getComputedStyle(right).columnGap) || 8;
  const kebab = right.querySelector('[data-rt-kebab]');
  const kebabPresent = !!kebab && kebab.getAttribute('data-rt-kebab') === 'own' && kebab.offsetWidth > 0;
  const kebabWidth = kebab && kebab.offsetWidth > 0 ? kebab.offsetWidth : DEFAULT_KEBAB_WIDTH;
  return {
    rowWidth: Math.max(rowWidth, 0),
    gap,
    leftFixed: fixedWidths(left),
    badges: registeredIn(items, 'badge', left).map(({ id, el }) => ({ id, width: el.offsetWidth })),
    plusPillWidth: left.querySelector('[data-rt-plus-probe]')?.offsetWidth ?? 0,
    rightFixed: fixedWidths(right),
    actions: registeredIn(items, 'action', right).map(({ id, el, descriptor }) => ({
      id,
      kind: descriptor?.kind ?? 'secondary',
      width: el.offsetWidth,
      // eslint-disable-next-line no-bitwise
      beforeKebab: kebab ? !!(kebab.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) : true,
    })),
    kebabPresent,
    kebabWidth,
  };
}

/**
 * Measures the record toolbar and returns `{ hiddenActions, hiddenBadges }` (ids, page order).
 * Re-measured after every render of the row and whenever the row, a group or any registered item
 * changes size (ResizeObserver: window resize, side panel, zoom, fonts, a label that changes).
 * Hidden items keep their natural width (they are only visibility:hidden), so the result is a pure
 * function of the widths and never oscillates; state only changes when the id lists do.
 */
export default function useRecordToolbarLayout({ rowRef, leftRef, rightRef, itemsRef, capActive, registryVersion }) {
  const [layout, setLayout] = useState(EMPTY_LAYOUT);
  // ETP-6655 — on a phone one badge is enough before the rest collapse into the "+N" pill.
  const mobile = useIsMobile();

  const measure = useCallback(() => {
    const row = rowRef.current;
    const left = leftRef.current;
    const right = rightRef.current;
    if (!row || !left || !right) return;
    const next = computeRecordToolbarLayout({
      ...readToolbarGeometry(row, left, right, itemsRef.current),
      capActive,
      ...(mobile ? { minBadges: 1 } : {}),
    });
    setLayout((prev) => (sameLayout(prev, next) ? prev : next));
  }, [rowRef, leftRef, rightRef, itemsRef, capActive, mobile]);

  useLayoutEffect(() => { measure(); });

  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => measure());
    [rowRef.current, leftRef.current, rightRef.current].forEach((el) => el && observer.observe(el));
    for (const entry of itemsRef.current.values()) {
      if (entry.elementRef.current) observer.observe(entry.elementRef.current);
    }
    return () => observer.disconnect();
  }, [measure, registryVersion, rowRef, leftRef, rightRef, itemsRef]);

  return layout;
}
