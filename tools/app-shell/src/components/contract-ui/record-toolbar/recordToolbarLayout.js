/**
 * Pure layout rules of the responsive record toolbar (ETP-5612, `window.recordToolbarOverflow`).
 *
 * Given the natural widths of every toolbar item, decides which right-group actions move into the
 * ⋮ kebab and which left-group status badges collapse into the "+N" pill. No DOM access, so the
 * rules are testable in plain node; `useRecordToolbarLayout` feeds it from the real layout.
 *
 * Right group (actions):
 *   - Count cap: at most MAX_BUTTONS_ABOVE_BREAKPOINT (5) primary + secondary buttons stay visible
 *     above RECORD_TOOLBAR_BREAKPOINT, and MAX_BUTTONS_AT_BREAKPOINT (4) at or below it
 *     (`capActive`). The kebab and `indicator` items (e.g. the sales-invoice payment badge) never
 *     count and never move.
 *   - The width safety net below only runs at the breakpoint or narrower (`capActive`).
 *   - `primary` items never move. Secondaries move in two tiers: first those LEFT of the kebab,
 *     right to left; then the rest (right of the kebab), right to left.
 *   - Safety net: if, after the cap, the toolbar still does not fit (with the left group reduced to
 *     its collapsed minimum), more secondaries move, in the same order.
 *
 * Left group (badges), at any width: when every badge does not fit next to the right group,
 * the first VISIBLE_BADGES_WHEN_COLLAPSED stay (page order) and the rest collapse into "+N".
 *
 * Geometry unknown (`rowWidth` 0, e.g. jsdom) → only the count cap can apply; nothing else moves.
 */

export const RECORD_TOOLBAR_BREAKPOINT = 1280;
export const MAX_BUTTONS_AT_BREAKPOINT = 4;
export const MAX_BUTTONS_ABOVE_BREAKPOINT = 5;
export const VISIBLE_BADGES_WHEN_COLLAPSED = 2;
export const DEFAULT_KEBAB_WIDTH = 40;

const sum = (values) => values.reduce((total, value) => total + value, 0);
const gapsBetween = (itemCount, gap) => gap * Math.max(itemCount - 1, 0);

/** Secondary actions in the order they move into the kebab (see module doc). */
export function overflowCandidates(actions) {
  const secondaries = actions.filter((action) => action.kind === 'secondary');
  const beforeKebab = secondaries.filter((action) => action.beforeKebab).reverse();
  const afterKebab = secondaries.filter((action) => !action.beforeKebab).reverse();
  return [...beforeKebab, ...afterKebab];
}

function rightGroupWidth({ actions, hidden, rightFixed, kebabPresent, kebabWidth, gap }) {
  const visible = actions.filter((action) => !hidden.has(action.id));
  const showKebab = kebabPresent || hidden.size > 0;
  const widths = [...visible.map((action) => action.width), ...rightFixed, ...(showKebab ? [kebabWidth] : [])];
  return sum(widths) + gapsBetween(widths.length, gap);
}

function leftGroupWidth(leftFixed, badgeWidths, gap) {
  const widths = [...leftFixed, ...badgeWidths];
  return sum(widths) + gapsBetween(widths.length, gap);
}

/**
 * @param {object} input
 * @param {number} input.rowWidth        content width of the toolbar row (0 = unknown)
 * @param {number} [input.gap]           gap between items and between the two groups
 * @param {number[]} [input.leftFixed]   widths of left items that never collapse (Cancel)
 * @param {{id:string,width:number}[]} [input.badges]  status badges, page order
 * @param {number} [input.plusPillWidth] width of the "+N" pill
 * @param {number[]} [input.rightFixed]  widths of right items that are not actions nor the kebab
 * @param {{id:string,kind:'primary'|'secondary'|'indicator',width:number,beforeKebab:boolean}[]} [input.actions]
 * @param {boolean} [input.kebabPresent] the kebab is shown for its own menu items
 * @param {number} [input.kebabWidth]
 * @param {boolean} [input.capActive]    viewport ≤ RECORD_TOOLBAR_BREAKPOINT
 * @returns {{ hiddenActions: string[], hiddenBadges: string[] }} ids, page order
 */
export function computeRecordToolbarLayout({
  rowWidth,
  gap = 8,
  leftFixed = [],
  badges = [],
  plusPillWidth = 0,
  rightFixed = [],
  actions = [],
  kebabPresent = false,
  kebabWidth = DEFAULT_KEBAB_WIDTH,
  capActive = false,
  maxButtons = capActive ? MAX_BUTTONS_AT_BREAKPOINT : MAX_BUTTONS_ABOVE_BREAKPOINT,
  minBadges = VISIBLE_BADGES_WHEN_COLLAPSED,
}) {
  const hidden = new Set();
  const candidates = overflowCandidates(actions);
  const buttonCount = actions.filter((action) => action.kind !== 'indicator').length;

  while (buttonCount - hidden.size > maxButtons && candidates.length > 0) {
    hidden.add(candidates.shift().id);
  }

  const geometryKnown = rowWidth > 0;
  const widthOfRight = () => rightGroupWidth({ actions, hidden, rightFixed, kebabPresent, kebabWidth, gap });

  if (capActive && geometryKnown) {
    const collapsible = badges.length > minBadges;
    const leftMin = leftGroupWidth(
      leftFixed,
      [...badges.slice(0, minBadges).map((badge) => badge.width), ...(collapsible ? [plusPillWidth] : [])],
      gap,
    );
    while (leftMin + gap + widthOfRight() > rowWidth && candidates.length > 0) {
      hidden.add(candidates.shift().id);
    }
  }

  let hiddenBadges = [];
  if (geometryKnown && badges.length > minBadges) {
    const leftAvailable = rowWidth - widthOfRight() - gap;
    const leftFull = leftGroupWidth(leftFixed, badges.map((badge) => badge.width), gap);
    if (leftFull > leftAvailable) hiddenBadges = badges.slice(minBadges).map((badge) => badge.id);
  }

  return {
    hiddenActions: actions.filter((action) => hidden.has(action.id)).map((action) => action.id),
    hiddenBadges,
  };
}
