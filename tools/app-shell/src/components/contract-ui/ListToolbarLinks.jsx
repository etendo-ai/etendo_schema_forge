import { useNavigate } from 'react-router-dom';
import { FunnelIcon, TrayIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { useUI } from '@/i18n';
import { useCapabilitiesSafe, useWindowAccessSafe } from '@/hooks/useCapabilitiesSafe.js';
import { findMenuItem, isMenuItemReachable, menuItemRoute } from '@/lib/listToolbarLinks.js';

// The icons a `toolbarLinks` entry may name. Add a Phosphor icon here to offer it to decisions.json.
const LINK_ICONS = { tray: TrayIcon, funnel: FunnelIcon };

// Outlined primary button (Figma): primary border and text on a light primary tint, 40px high.
const LINK_BUTTON_CLASS =
  'h-10 gap-2 rounded-lg border border-primary bg-primary/10 px-3 text-sm font-medium leading-6 text-primary '
  + 'transition-colors hover:bg-primary/15 hover:text-primary [&_svg]:size-5';

/**
 * One navigation button of the list toolbar. A component per link (not a loop of hooks in the
 * parent) so the access hooks run a fixed number of times however many links a window declares.
 */
function ListToolbarLink({ link }) {
  const navigate = useNavigate();
  const ui = useUI();
  const capabilities = useCapabilitiesSafe();
  const windowAccess = useWindowAccessSafe();
  const item = findMenuItem(link.menuItem);
  if (!isMenuItemReachable(item, capabilities, windowAccess)) return null;
  const Icon = LINK_ICONS[link.icon];
  const label = ui(link.labelKey);
  return (
    <Button
      type="button"
      variant="outline"
      className={LINK_BUTTON_CLASS}
      onClick={() => navigate(menuItemRoute(item))}
      title={link.tooltipKey ? ui(link.tooltipKey) : label}
      data-testid={link.testId || `list-toolbar-link-${link.key || link.menuItem}`}
    >
      {Icon && <Icon className="h-5 w-5" aria-hidden="true" data-testid={`${link.testId || link.key}-icon`} />}
      {label}
    </Button>
  );
}

/**
 * The list toolbar's declarative navigation buttons (`listViewOptions.toolbarLinks`), drawn just
 * before the New button. Each entry:
 * `{ key, menuItem, labelKey, tooltipKey?, icon?, testId? }` — `menuItem` is a `menu.json` item
 * `name`; the route, the rollout capability and the window access all come from it, so a link is
 * hidden for anyone who could not open that destination. Entries that do not resolve render nothing.
 */
export default function ListToolbarLinks({ links }) {
  if (!Array.isArray(links) || links.length === 0) return null;
  return links.map(link => (
    <ListToolbarLink
      key={link.key || link.menuItem}
      link={link}
      data-testid="list-toolbar-link-item"
    />
  ));
}
