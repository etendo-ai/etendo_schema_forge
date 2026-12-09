/**
 * ETP-6589 — the windows that accept custom fields, named and grouped the way the sidebar names and groups
 * them. The backend lists the windows (`?attributeTargets=true`: spec name, spec id and the AD window name);
 * the page shows each one under its sidebar label and group (`menu.json`, translated by `useMenuLabel`), so an
 * administrator reads "Ventas › Pedido" instead of an AD window or table name. A window the sidebar does not
 * list keeps the backend's AD window name, in a trailing group.
 *
 * Dependency-free (the menu is passed in) so it runs under plain unit tests.
 */

/** Group key of the windows the sidebar does not list. */
export const OTHER_GROUP = '';

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** Whether a row of `?attributeTargets=true` names a window the page can configure. */
export function isCustomFieldTarget(target) {
  return Boolean(target && typeof target === 'object' && clean(target.spec) && clean(target.specId));
}

/**
 * Spec name to its first visible sidebar entry (`{ group, label }`).
 *
 * @param {Array<{group: string, items: Array<{name: string, label?: string, hidden?: boolean}>}>} menu
 */
export function buildMenuEntryBySpec(menu) {
  const bySpec = new Map();
  for (const group of Array.isArray(menu) ? menu : []) {
    if (group?.hidden) continue;
    for (const item of group?.items ?? []) {
      if (!item?.name || item.hidden || bySpec.has(item.name)) continue;
      bySpec.set(item.name, { group: group.group, label: item.label || item.name });
    }
  }
  return bySpec;
}

/**
 * The targets as the page lists them: grouped in sidebar order, each with a readable label.
 *
 * @param {Array<object>} targets rows of `?attributeTargets=true`
 * @param {Map<string, {group: string, label: string}>} menuEntryBySpec from {@link buildMenuEntryBySpec}
 * @param {(label: string) => string} [translate] the menu label translator (`useMenuLabel`)
 * @returns {Array<{group: string, label: string, windows: Array<{spec: string, specId: string, label: string, fullLabel: string}>}>}
 */
export function groupTargets(targets, menuEntryBySpec, translate = (label) => label) {
  const groups = new Map();
  const groupOrder = [...new Set([...menuEntryBySpec.values()].map(entry => entry.group))];
  for (const target of (targets ?? []).filter(isCustomFieldTarget)) {
    const entry = menuEntryBySpec.get(target.spec);
    const group = entry ? entry.group : OTHER_GROUP;
    const label = entry ? (translate(entry.label) || entry.label) : (clean(target.label) || target.spec);
    if (!groups.has(group)) {
      groups.set(group, { group, label: group ? (translate(group) || group) : '', windows: [] });
    }
    const groupLabel = groups.get(group).label;
    // `fullLabel` tells apart windows the sidebar names alike in two groups (Sales › Order, Purchases › Order).
    const fullLabel = groupLabel ? `${groupLabel} › ${label}` : label;
    groups.get(group).windows.push({ spec: target.spec, specId: target.specId, label, fullLabel });
  }
  const rank = (group) => (group === OTHER_GROUP ? Number.MAX_SAFE_INTEGER : groupOrder.indexOf(group));
  return [...groups.values()].sort((a, b) => rank(a.group) - rank(b.group));
}
