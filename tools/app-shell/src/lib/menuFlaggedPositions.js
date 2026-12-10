/**
 * ETP-6631 — a menu entry that sits somewhere else while a feature flag is on.
 *
 * `menu.json` declares it on the entry itself: `"flagPosition": { "flag": "<key>", "after": "<item name>" }`.
 * With the flag on, the entry is moved to sit right after `after` in the same list; with it off, or when `after`
 * is not in the list (the role cannot see it), the list is left exactly as it was, so flag off is byte for byte
 * today's menu. The entry is never hidden: that is `featureFlag`'s job, not this one.
 *
 * Pure (no React, no flag reads): `flagValues` is the same `{ [flagKey]: boolean }` map the sidebar already
 * resolves for `featureFlag`. Returns the SAME array when nothing moves, so a `useMemo` over it stays stable.
 *
 * To retire the flag, move the entry to its place in `menu.json` and delete its `flagPosition`.
 */
export function applyFlaggedPositions(items, flagValues = {}) {
  if (!Array.isArray(items)) return items;
  const movers = items.filter((item) => item?.flagPosition?.flag && flagValues[item.flagPosition.flag] === true);
  if (!movers.length) return items;
  let result = items;
  for (const mover of movers) {
    const afterName = mover.flagPosition.after;
    if (afterName === mover.name || !result.some((item) => item?.name === afterName)) continue;
    const rest = result.filter((item) => item !== mover);
    const at = rest.findIndex((item) => item?.name === afterName);
    result = [...rest.slice(0, at + 1), mover, ...rest.slice(at + 1)];
  }
  return result;
}
