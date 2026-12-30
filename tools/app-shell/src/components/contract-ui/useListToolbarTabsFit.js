import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Width (px) the required width must drop below the available width before tabs that
 * were wrapped come back inline. Only the wrapped → inline direction pays it, so a width
 * change caused by the move itself (a scrollbar appearing, a rounding difference) cannot
 * flip the decision back and forth.
 */
export const LIST_TOOLBAR_TABS_HYSTERESIS_PX = 8;

/**
 * Pure fit decision for the list toolbar's subset tabs (ETP-5509).
 *
 * The main row is `[tabs] <tabsGap> [filters…] <groupGap> [actions]`. Every width it takes
 * is a NATURAL (max-content) width — what the element needs to render on one line — so the
 * decision never depends on where the tabs currently are or on whether the filters are
 * wrapping, which is what keeps it from oscillating and lets wrapped tabs come back.
 *
 * @param {object} m
 * @param {number} m.available    content width of the main row
 * @param {number} m.tabs         natural width of the subset tabs
 * @param {number} m.tabsGap      gap between the tabs and the filters cluster
 * @param {number[]} m.leftItems  natural widths of the filters cluster's flex items
 * @param {number} m.leftGap      gap between items of the filters cluster
 * @param {number} m.groupGap     minimum gap between the filters and the actions cluster
 * @param {number} m.actions      natural width of the actions cluster
 * @param {boolean} m.wasInline   the current placement, for hysteresis
 * @returns {boolean} whether the tabs fit on the main row
 */
export function computeListToolbarTabsInline({
  available, tabs, tabsGap = 0, leftItems = [], leftGap = 0, groupGap = 0, actions, wasInline = true,
}) {
  const items = leftItems.filter((w) => w > 0);
  const leftNatural = items.reduce((sum, w) => sum + w, 0) + leftGap * Math.max(items.length - 1, 0);
  const required = tabs + tabsGap + leftNatural + groupGap + actions;
  const budget = wasInline ? available : available - LIST_TOOLBAR_TABS_HYSTERESIS_PX;
  return required <= budget;
}

/**
 * The elements' natural (max-content) widths, whatever their current boxes: a filter slot that
 * grows (`flex-1`, `w-full`) or wraps its own content (`flex-wrap`, e.g. the chart of
 * accounts toolbar slot) reports its laid-out width, not what it needs on one line, so each
 * box is briefly sized to `max-content` and read. All styles are written before any width is
 * read (one layout, not one per element), and restored before the browser paints or delivers
 * resize notifications, so nothing flickers and no observer fires.
 */
function naturalWidthsOf(elements) {
  const saved = elements.map((el) => el.style.cssText);
  elements.forEach((el) => {
    el.style.width = 'max-content';
    el.style.maxWidth = 'none';
    el.style.flex = 'none';
  });
  const widths = elements.map((el) => el.getBoundingClientRect().width);
  elements.forEach((el, i) => { el.style.cssText = saved[i]; });
  return widths;
}

// The cluster's laid-out items: an element rendered with `display: contents` has no box of
// its own, so its children are the flex items (ListFilterBar flows its controls this way).
function flexItemsOf(el) {
  return Array.from(el.children).flatMap((child) => (
    getComputedStyle(child).display === 'contents' ? flexItemsOf(child) : [child]
  ));
}
const columnGapOf = (el) => Number.parseFloat(getComputedStyle(el).columnGap) || 0;
const marginLeftOf = (el) => Number.parseFloat(getComputedStyle(el).marginLeft) || 0;

// The part of the row its items can use.
function contentWidthOf(el) {
  const style = getComputedStyle(el);
  const padding = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  return el.getBoundingClientRect().width - padding;
}

/**
 * Every width the fit needs, or null without a layout. An action draws its compact look only from
 * its `data-toolbar-compact` attribute, which is taken off while measuring: the decision always
 * uses the FULL width, so compacting cannot change it back (no oscillation). `tabsEl` is null without subset tabs.
 */
function measureToolbar({ rowEl, leftEl, actionsEl, tabsEl }) {
  const available = contentWidthOf(rowEl);
  if (available <= 0) return null;
  const gaps = {
    tabsGap: columnGapOf(rowEl),
    leftGap: columnGapOf(leftEl),
    groupGap: columnGapOf(rowEl) + marginLeftOf(actionsEl),
  };
  const items = flexItemsOf(leftEl);
  const compacted = Array.from(actionsEl.querySelectorAll('[data-toolbar-compact]'));
  const saved = compacted.map((el) => el.getAttribute('data-toolbar-compact'));
  compacted.forEach((el) => el.removeAttribute('data-toolbar-compact'));
  const [actions, ...widths] = naturalWidthsOf([actionsEl, ...items, ...(tabsEl ? [tabsEl] : [])]);
  compacted.forEach((el, i) => el.setAttribute('data-toolbar-compact', saved[i]));
  return {
    ...gaps,
    available,
    actions,
    leftItems: widths.slice(0, items.length),
    tabs: tabsEl ? widths[items.length] : 0,
  };
}

/**
 * Decides, by measurement, whether the list toolbar's subset tabs fit on the main row or
 * must move to a line of their own, and whether the actions must take their compact look
 * (`data-toolbar-compact`, ETP-6745). Returns callback refs for the elements it measures:
 *   rowRef     the main row (its content width is the space available)
 *   leftRef    the filters cluster (its flex items are summed, each at its natural width)
 *   actionsRef the actions cluster
 *   tabsRef    the subset tabs — one element, moved by CSS, never remounted
 *
 * `compactActions` is true only when the filters and the full actions do not fit on one line
 * WITHOUT the tabs: the tabs move first.
 *
 * Re-measures on any size change of those elements (ResizeObserver) and when a control is
 * added to or removed from the filters cluster, at any depth (MutationObserver). Without a
 * layout (hidden, not yet painted, jsdom) the available width is 0 and the current
 * placement is kept, so the default — tabs inline, a single row, full labels — stands.
 *
 * @param {boolean} enabled  whether the window has subset tabs at all
 * @param {object} [options]
 * @param {boolean} [options.compactable]  whether the actions may become compact
 * @param {boolean} [options.frozen]  keep the last decision while the actions are temporarily
 *   different (rows selected hide Print), so nothing moves under the pointer; unfreezing
 *   measures again before the browser paints
 */
export function useListToolbarTabsFit(enabled, { compactable = false, frozen = false } = {}) {
  const [tabsInline, setTabsInline] = useState(true);
  const [compactActions, setCompactActions] = useState(false);
  const inlineRef = useRef(true);
  const compactRef = useRef(false);
  const [rowEl, rowRef] = useState(null);
  const [leftEl, leftRef] = useState(null);
  const [actionsEl, actionsRef] = useState(null);
  const [tabsEl, tabsRef] = useState(null);

  useLayoutEffect(() => {
    const hasTargets = rowEl && leftEl && actionsEl && (!enabled || tabsEl);
    if (frozen || !(enabled || compactable) || !hasTargets) return undefined;

    const measure = () => {
      const widths = measureToolbar({ rowEl, leftEl, actionsEl, tabsEl: enabled ? tabsEl : null });
      if (!widths) return;
      if (enabled) {
        inlineRef.current = computeListToolbarTabsInline({ ...widths, wasInline: inlineRef.current });
        setTabsInline(inlineRef.current);
      }
      // Same fit and hysteresis, with no tabs on the row.
      compactRef.current = compactable
        && !(enabled && inlineRef.current)
        && !computeListToolbarTabsInline({ ...widths, tabs: 0, tabsGap: 0, wasInline: !compactRef.current });
      setCompactActions(compactRef.current);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;

    // Deferred to the next frame: moving the tabs resizes observed elements, and doing
    // it inside the observer callback would trip the browser's ResizeObserver loop error.
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resizeObserver = new ResizeObserver(schedule);
    const observeAll = () => {
      resizeObserver.disconnect();
      [rowEl, actionsEl, tabsEl, ...flexItemsOf(leftEl)]
        .filter(Boolean)
        .forEach((el) => resizeObserver.observe(el));
    };
    observeAll();
    const mutationObserver = typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => { observeAll(); schedule(); });
    // subtree: a control can appear inside a `display: contents` child (e.g. the status filter
    // once its column metadata loads).
    mutationObserver?.observe(leftEl, { childList: true, subtree: true });

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver?.disconnect();
    };
  }, [enabled, compactable, frozen, rowEl, leftEl, actionsEl, tabsEl]);

  return {
    tabsInline: enabled && tabsInline,
    compactActions: compactable && compactActions,
    rowRef, leftRef, actionsRef, tabsRef,
  };
}
