/**
 * Breadcrumb published by ListModalWindow to the TopBar.
 *
 * The TopBar renders links when handed an array of `{ label, href? }` items and plain text when
 * handed a string. A list-modal window that declares `config.backTo` (the route of its parent
 * window) gets its penultimate level linked to that route, so the level the user would reach
 * with the Back button is also reachable from the breadcrumb.
 *
 * @param {string|undefined} breadcrumb  ' / '-separated menu path of the window, if any
 * @param {string} label                 the window's own translated label (fallback)
 * @param {(s: string) => string} tMenu  menu-label translator
 * @param {string|undefined} backTo      route of the parent window (`config.backTo`)
 * @returns {string|Array<{label: string, href?: string}>}
 */
export function buildListModalBreadcrumb(breadcrumb, label, tMenu, backTo) {
  if (!breadcrumb) return label;
  const levels = breadcrumb.split(' / ').map((s) => tMenu(s.trim()));
  if (!backTo || levels.length < 2) return levels.join(' / ');
  const linkedIndex = levels.length - 2;
  return levels.map((level, index) => (
    index === linkedIndex ? { label: level, href: backTo } : { label: level }
  ));
}
