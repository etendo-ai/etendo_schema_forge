import menuConfig from '../menu.json' with { type: 'json' };
import { isHiddenByCapability } from './capabilityVisibility.js';

/**
 * Pure helpers behind the list toolbar's declarative navigation buttons
 * (`decisions.json` -> `window.listViewOptions.toolbarLinks`, rendered by
 * `components/contract-ui/ListToolbarLinks.jsx`).
 *
 * A link points at a `menu.json` entry (`menuItem`, the entry's `name`) instead of carrying a route,
 * a capability or a window id of its own: the destination, the per-account rollout capability and
 * the AD window the role needs access to all come from that one entry, so the button can never
 * show for a user who could not open the destination from the sidebar or by URL.
 */

const ALL_MENU_ITEMS = menuConfig.menu.flatMap(group => group.items || []);

/**
 * The `menu.json` item whose `name` is `menuItem`, or null when there is none.
 *
 * @param {string|null|undefined} menuItem
 * @param {object[]} [items] menu items to search (defaults to the app's menu.json)
 * @returns {object|null}
 */
export function findMenuItem(menuItem, items = ALL_MENU_ITEMS) {
  if (!menuItem) return null;
  return items.find(item => item?.name === menuItem) || null;
}

/**
 * The router path of a menu item, the same rule the sidebar uses (`item.path || item.name`).
 *
 * @param {object} item a menu.json item
 * @returns {string} an absolute path
 */
export function menuItemRoute(item) {
  return `/${item.path || item.name}`;
}

/**
 * Whether the current user can open the menu item a toolbar link points at. Fails CLOSED on every
 * axis, mirroring the route guard of the destination page:
 * - the item's `capability` / `hideWhenCapability` axes (`isHiddenByCapability`, the function the
 *   sidebar filters with);
 * - when the item has a `windowId`, the role's window access tier must be a granted one (anything
 *   other than `read-only` / `full`, including a not-yet-loaded map, hides the button).
 *
 * @param {object|null} item a menu.json item (null = unresolved link, hidden)
 * @param {Record<string, boolean>|null|undefined} capabilities
 * @param {Record<string, string>|null|undefined} windowAccess id -> tier
 * @returns {boolean}
 */
export function isMenuItemReachable(item, capabilities, windowAccess) {
  if (!item) return false;
  if (isHiddenByCapability(item, capabilities)) return false;
  if (!item.windowId) return true;
  const tier = windowAccess?.[item.windowId];
  return tier === 'read-only' || tier === 'full';
}
