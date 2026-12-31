import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
// ETP-5073 / DOC-08: the side menu is the "another window" half of the unsaved-changes guard —
// every one of these links leaves the current window, which is exactly when an in-progress edit
// used to be lost silently. GuardedNavLink keeps the anchor semantics (cmd/middle-click still
// open a new tab, unguarded, because those leave the form untouched) and routes an ordinary
// click through the navigation gate.
import { GuardedNavLink } from '@/components/GuardedNavLink.jsx';
import {
  sideMenuNavProps, sideMenuNavClass, sideMenuNavWidth, collapseButtonProps,
  useDrawerEscape, useDrawerInitialFocus,
} from './drawerProps.js';
import { useAuth } from '@/auth/AuthContext.jsx';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip.jsx';
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from '@/components/ui/popover.jsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.jsx';
import { Button } from '@/components/ui/button.jsx';
import { TruncatedText } from '@/components/ui/truncated-text';
import { UserAvatarButton } from '@/components/UserAvatarButton.jsx';
import {
  ArrowLineLeft,
  ArrowLineRight,
  ShoppingCart,
  CaretRightIcon,
  CaretDownIcon,
  HeadsetIcon,
  FileCodeIcon,
  QuestionIcon,
  ChatCircleIcon,
  ArrowSquareOutIcon,
  CircleNotchIcon,
  CheckIcon,
  SparkleIcon,
  BookOpenIcon,
  ClipboardText as ClipboardCheck,
  HouseSimple,
  Star,
  AddressBook,
  ShareNetwork,
  ShoppingBag,
  Bank,
  Wallet,
  SealPercent,
  Package,
  Briefcase,
  Users,
  Presentation,
  Plug,
  Gear,
  Flask,
  SquaresFour,
  Eye,
  FileCode,
  Storefront,
} from '@phosphor-icons/react';
import { cn } from '@/lib/utils.js';
import { useMenuLabel, useUI, useLocaleSwitch } from '@/i18n';
import { useFavorites } from '@/components/layout/FavoritesContext';
import { useFeatureFlag, PUBLIC_API_KEYS, DOC_TEMPLATE_SELECTION } from '@/lib/flags';
import { useEnvironmentSwitch } from '@/hooks/useEnvironmentSwitch.js';
import { getApiBase } from '@/hooks/useNeoResource.js';
import { useSupportSession } from '@/hooks/useSupportSession.js';
import { isSupportRestrictedMenuItem } from '@/lib/supportSession.js';
import {
  environmentCommercialLabel,
  environmentPlanLabelKey,
  environmentRelationshipLabel,
  isProductiveEnvironment,
} from '@/lib/environmentPresentation.js';
import { DOCS_BASE_URL } from '@/components/support/helpDocs.js';
import menuConfig from '@/menu.json';
import { isHiddenByCapability } from '@/lib/capabilityVisibility.js';
import { useFirstStepsProgressOptional } from '@/pages/first-steps/FirstStepsContext.jsx';

// Thin-line stroke for every rail icon, active or not (Figma Navigation Rail).
const RAIL_ICON_WEIGHT = 'light';

// Active option card shared by sub-items, popover items and direct links: normal weight, white
// card with a border and rounded corners. Inactive entries keep a transparent border so the
// layout and hit targets do not shift.
function getActiveOptionClass(isActive) {
  return isActive
    ? 'rounded-md border bg-card text-foreground border-border-control'
    : 'rounded-md border border-transparent hover:bg-muted/50';
}

const ICON_MAP = {
  ClipboardCheck,
  HouseSimple,
  Star,
  AddressBook,
  Share2:         ShareNetwork,
  ShoppingCart,
  ShoppingBag,
  Building2:      Bank,
  Wallet,
  // Lucide `BadgePercent`: Phosphor's equivalent is SealPercent (ETP-6380).
  BadgePercent:   SealPercent,
  Package,
  Briefcase,
  Users,
  Presentation,
  Plug,
  Settings:       Gear,
  FlaskConical:   Flask,
  LayoutDashboard: SquaresFour,
  Eye,
  FileJson:       FileCode,
  Store:          Storefront,
};

/** Capabilities some menu item is the `hideWhenCapability` alternate of (ETP-6365). */
const ALTERNATE_CAPABILITIES = new Set(
  menuConfig.menu.flatMap(group => group.items || []).map(item => item.hideWhenCapability).filter(Boolean),
);

/** `menu.json` group that carries the onboarding checklist. */
const FIRST_STEPS_GROUP = 'First Steps';

// Keep feature metadata on the menu entry itself. Favorites are persisted as a reduced `{name,
// label}` shape, so this index lets an old favorite inherit the canonical gate without keeping a
// second hand-maintained item-name map in the component.
const MENU_ITEM_FEATURE_FLAGS = Object.freeze(
  Object.fromEntries(
    menuConfig.menu.flatMap(group => group.items || [])
      .filter(item => item.featureFlag)
      .map(item => [item.name, item.featureFlag])
  )
);

// Saved favorites can outlive the retired menu entries. Keep those links hidden.
const RETIRED_FAVORITE_NAMES = new Set(['quick-sales-order', 'quick-purchase-order']);

function CollapsedGroupPopover({
  group,
  iconKey,
  isGroupActive,
  items,
  currentPath,
  locationSearch,
  tMenu,
  emptyLabel,
}) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef(null);

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 120);
  };

  const GroupIcon = ICON_MAP[iconKey] || Package;
  return (
    <Popover open={open} onOpenChange={setOpen} data-testid="Popover__247c75">
      <PopoverTrigger asChild data-testid="PopoverTrigger__247c75">
        <button
          type="button"
          aria-label={tMenu(group)}
          // Same hook as the EXPANDED group header (line ~296). Without it
          // `menu-group-<slug>` simply does not exist while the menu is
          // collapsed, so anything navigating the menu by that selector -- an
          // e2e spec, a walkthrough `navPath` hop -- silently fails to find a
          // group that is right there on screen. The slug derivation is
          // duplicated rather than shared because the two renderers already
          // duplicate the `menu-item-` one; keep the three in step.
          data-testid={`menu-group-${group.replace(/\s+/g, '-').toLowerCase()}`}
          onMouseEnter={() => { cancelClose(); setOpen(true); }}
          onMouseLeave={scheduleClose}
          onClick={(event) => {
            // Hover already opened it: a pointer click must not toggle it closed. Keyboard clicks
            // and the walkthrough's `el.click()` (both detail 0) still toggle.
            if (event.detail === 0) return;
            event.preventDefault(); // skips Radix's own toggle
            cancelClose();
            setOpen(true);
          }}
          className={cn(
            'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
            isGroupActive
              ? 'bg-card text-foreground shadow-sm ring-1 ring-border-control'
              : 'bg-page-bg text-muted-foreground hover:text-foreground'
          )}
        >
          <GroupIcon
            weight={RAIL_ICON_WEIGHT}
            className="h-5 w-5"
            data-testid="GroupIcon__247c75" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        sideOffset={8}
        onMouseEnter={cancelClose}
        onMouseLeave={scheduleClose}
        className="w-52 p-0 overflow-hidden"
        data-testid="PopoverContent__247c75">
        <p className="px-3 pt-3 pb-1 text-xs font-semibold text-[hsl(var(--muted-foreground))] uppercase tracking-wide">
          {tMenu(group)}
        </p>
        <div className="pb-2">
          {items.length === 0 && emptyLabel && (
            <p className="px-3 py-2 text-xs text-muted-foreground italic">
              {emptyLabel}
            </p>
          )}
          {items.map((item) => {
            const itemPath = item.path || item.name;
            const currentFull = currentPath + locationSearch;
            const isItemActive = matchesItem(item, currentPath, currentFull);
            return (
              <GuardedNavLink
                key={item.name}
                to={`/${itemPath}`}
                className={cn(
                  'mx-2 flex w-[calc(100%-1rem)] items-center px-3 py-2 text-sm transition-colors',
                  getActiveOptionClass(isItemActive),
                  !isItemActive && 'text-foreground'
                )}
                data-testid={`menu-item-${item.slug || item.name?.replace(/\s+/g, '-').toLowerCase()}`}>
                {tMenu(item.label)}
              </GuardedNavLink>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Whether the current location belongs to a menu item.
 *
 * A plain target (`payment-in`) matches its own path and anything below it
 * (`payment-in/<id>`). A target with a query string (`report-viewer?category=treasury`)
 * matches when the pathname is the same and every query param of the target is present in
 * the current URL with the same value — extra params are allowed, so an open report
 * (`report-viewer?category=treasury&report=aging-payable`) still highlights its Informes
 * entry (ETP-6389).
 */
function matchesItem(item, currentPath, currentFull) {
  const target = item.path || item.name;
  const queryIdx = target.indexOf('?');
  if (queryIdx !== -1) {
    const targetPath = target.slice(0, queryIdx);
    const currentQueryIdx = currentFull.indexOf('?');
    const fullPath = currentQueryIdx === -1 ? currentFull : currentFull.slice(0, currentQueryIdx);
    if (fullPath !== targetPath) return false;
    const targetParams = new URLSearchParams(target.slice(queryIdx + 1));
    const currentParams = new URLSearchParams(currentQueryIdx === -1 ? '' : currentFull.slice(currentQueryIdx + 1));
    for (const [key, value] of targetParams) {
      if (currentParams.get(key) !== value) return false;
    }
    return true;
  }
  return currentPath === target || currentPath.startsWith(target + '/');
}

export function findActiveGroup(menuGroups, pathname, search) {
  const currentPath = pathname.replace(/^\//, '');
  const currentFull = currentPath + (search || '');
  return menuGroups.find((g) =>
    g.group !== 'Favorites' &&
    g.items.some((item) => matchesItem(item, currentPath, currentFull))
  ) || null;
}

/**
 * The company's own logo as a same-origin URL, from the relative `logoUrl` that
 * `GET /sws/go/environments` reports (ETP-6610). Anything that is not a plain relative path is
 * ignored so the payload can never point the sidebar at an arbitrary origin.
 */
function companyLogoUrl(env) {
  const logoUrl = env?.logoUrl;
  if (typeof logoUrl !== 'string' || !logoUrl.startsWith('/') || logoUrl.startsWith('//')) {
    return null;
  }
  return `${getApiBase()}${logoUrl}`;
}

/**
 * A company logo that falls back to `fallbackSrc` (the Etendo icon) when there is none or the
 * image fails to load, so the switcher never shows a broken image. `failed` resets when `src`
 * changes (a different current company). A shown company logo has an empty `alt`: the company
 * name is written right next to it, so a name alt would be read twice.
 */
function CompanyLogo({ src, fallbackSrc, alt, className, ...rest }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  const showCompany = Boolean(src) && !failed;
  return (
    <img
      src={showCompany ? src : fallbackSrc}
      alt={showCompany ? '' : alt}
      className={cn(className, 'object-contain')}
      onError={showCompany ? () => setFailed(true) : undefined}
      {...rest} />
  );
}

/**
 * One company in the switcher. The name is shown in full, wrapping over as many lines as it needs
 * (the row grows; the menu scrolls), and the plan / commercial / relationship labels go on their
 * own line below it. The current company is
 * NOT a disabled item: a disabled Radix item is dimmed to half opacity, which made the one row
 * that answers "where am I?" the least visible. It is highlighted, marked with a check and
 * `aria-current`, and selecting it simply closes the menu.
 */
function CompanyOption({ env, isCurrent, switching, onSwitch, logoSrc, ui }) {
  const commercialLabel = environmentCommercialLabel(env, ui);
  const relationshipLabel = environmentRelationshipLabel(env, ui);
  const name = env.clientName || env.orgName || ui('yourCompany');
  return (
    <DropdownMenuItem
      disabled={switching !== null}
      onSelect={() => { if (!isCurrent) onSwitch(env); }}
      aria-current={isCurrent ? 'true' : undefined}
      className={cn(
        'items-start gap-2 py-2',
        isCurrent && 'bg-primary/10 focus:bg-primary/15'
      )}
      data-testid={`company-option-${env.clientId}`}
    >
      <CompanyLogo src={companyLogoUrl(env)} fallbackSrc={logoSrc} alt="" className="mt-0.5 h-6 w-6 shrink-0 rounded-lg"
        data-testid={`company-option-logo-${env.clientId}`} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span
          className={cn(
            'whitespace-normal break-words [overflow-wrap:anywhere] text-sm leading-snug',
            isCurrent ? 'font-semibold text-primary' : 'font-medium text-foreground'
          )}
          title={name}
        >
          {name}
        </span>
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
          {/* Intended (ETP-5047): a canceled productive environment gets the muted chip with the "Productive" label — productive, but not paying. */}
          <span className={cn(
            'rounded-full px-1.5 py-0.5 text-[11px] font-medium',
            isProductiveEnvironment(env)
              ? 'bg-status-success text-status-success-foreground'
              : 'bg-muted text-muted-foreground'
          )}>
            {ui(environmentPlanLabelKey(env))}
          </span>
          {commercialLabel && <span>{commercialLabel}</span>}
          {relationshipLabel && <span>· {relationshipLabel}</span>}
        </span>
      </span>
      {switching === env.clientId && (
        <CircleNotchIcon className="mt-0.5 h-4 w-4 shrink-0 animate-spin" data-testid="Loader2__247c75" />
      )}
      {isCurrent && switching !== env.clientId && (
        <span className="mt-0.5 flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
          <CheckIcon className="h-4 w-4" aria-hidden="true" data-testid="Check__247c75" />
          {ui('currentCompany')}
        </span>
      )}
    </DropdownMenuItem>
  );
}

/**
 * The company switcher's menu, shared by the expanded selector and the collapsed rail button:
 * every company the user can switch to, or the current company alone when the list cannot be read.
 */
function CompanySwitcherMenuContent({
  environments, currentClientId, switching, onSwitch, logoSrc, fallbackName, ui, side, align = 'start',
}) {
  return (
    <DropdownMenuContent
      side={side}
      align={align}
      className="w-80 max-w-[calc(100vw-2rem)]"
      data-testid="DropdownMenuContent__247c75"
    >
      <DropdownMenuLabel data-testid="DropdownMenuLabel__247c75">{ui('switchCompany')}</DropdownMenuLabel>
      <DropdownMenuSeparator data-testid="DropdownMenuSeparator__247c75" />
      {environments.length > 0 ? (
        environments.map((env) => (
          <CompanyOption
            key={env.clientId}
            env={env}
            isCurrent={env.clientId === currentClientId}
            switching={switching}
            onSwitch={onSwitch}
            logoSrc={logoSrc}
            ui={ui}
            data-testid="CompanyOption__247c75" />
        ))
      ) : (
        // No platform token, or the list could not be read: showing the
        // current company alone beats an empty menu.
        (<DropdownMenuItem disabled data-testid="DropdownMenuItem__247c75">
          <img
            src={logoSrc}
            alt=""
            className="h-5 w-5 mr-2 rounded-lg"
          />
          <TruncatedText
            text={fallbackName}
            className="flex-1 pointer-events-auto"
            data-testid="TruncatedText__247c75" />
        </DropdownMenuItem>)
      )}
    </DropdownMenuContent>
  );
}

/** The product's brand name, shown as-is in every language (not a translatable label). */
const ETENDO_WORDMARK_TEXT = 'etendo.ai';

const COLLAPSED_W = 56;
const EXPANDED_W = 240;

// ETP-6655 — dimmed layer behind the open phone drawer; a tap on it closes the drawer.
function DrawerBackdrop({ visible, onClose }) {
  if (!visible) return null;
  return (
    <div
      className="fixed inset-0 z-40 bg-black/40"
      onClick={onClose}
      aria-hidden="true"
      data-testid="sidebar-drawer-backdrop"
    />
  );
}

function deriveMenuGroupRenderProps(gIdx, resolvedMenuGroups, expanded, g, activeGroup, openGroups) {
  const prevSection = gIdx > 0 ? resolvedMenuGroups[gIdx - 1].section : null;
  const showSectionLabel = expanded && g.section && g.section !== prevSection;
  const Icon = ICON_MAP[g.icon] || Package;
  const isGroupActive = activeGroup?.group === g.group && g.group !== 'Favorites';
  const isOpen = openGroups[g.group];
  const visibleItems = g.items.filter(i => !i.hidden);
  const isDirect = visibleItems.length === 1 && g.group !== 'Favorites';
  return {showSectionLabel, Icon, isGroupActive, isOpen, visibleItems, isDirect};
}

function ExpandedDirectLink({ group, singleItem, Icon, showSectionLabel, sectionLabel, isItemActive, isGroupActive, itemLabel }) {
  const itemPath = singleItem.path || singleItem.name;
  const isActive = isItemActive || isGroupActive;
  return (
    <div>
      {showSectionLabel && (
        <div className="px-4 pt-4 pb-1">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">{sectionLabel}</span>
        </div>
      )}
      <div className="px-2 py-0.5">
        <GuardedNavLink
          to={`/${itemPath}`}
          className={cn(
            'flex w-full items-center gap-2.5 px-3 py-1.5 text-sm transition-colors',
            getActiveOptionClass(isActive)
          )}
          data-testid={`menu-item-${singleItem.slug || singleItem.name?.replace(/\s+/g, '-').toLowerCase()}`}>
          <Icon
            weight={RAIL_ICON_WEIGHT}
            className={cn('h-5 w-5 shrink-0', !isActive && 'text-muted-foreground')}
            data-testid="Icon__247c75" />
          <span className={cn('flex-1 text-left truncate', !isActive && 'text-text-primary')}>
            {itemLabel}
          </span>
          <FirstStepsCountBadge groupName={group.group} data-testid="FirstStepsCountBadge__247c75" />
        </GuardedNavLink>
      </div>
    </div>
  );
}

// The parent group is never highlighted in the expanded rail; only the open
// state (see `openGroups`) and the active item mark where the user is. Same 1px
// transparent border as the option cards so every top-level row lines up.
const GROUP_HEADER_CLASS = 'border border-transparent hover:bg-muted/50';

function ExpandedGroupSection({
  group,
  Icon,
  showSectionLabel,
  sectionLabel,
  groupLabel,
  isOpen,
  onToggle,
  emptyFavoritesLabel,
  visibleItems,
  overflowItems,
  isFavorites,
  favOverflowOpen,
  onShowMoreFavorites,
  andNMoreLabel,
  renderItem,
  renderFavoriteOverflowItem,
}) {
  return (
    <div>
      {showSectionLabel && (
        <div className="px-4 pt-4 pb-1">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">{sectionLabel}</span>
        </div>
      )}
      <div className="px-2 py-0.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!!isOpen}
          data-testid={`menu-group-${group.group.replace(/\s+/g, '-').toLowerCase()}`}
          className={cn(
            'flex w-full items-center gap-2.5 px-3 py-1.5 text-sm transition-colors',
            GROUP_HEADER_CLASS
          )}
        >
          <Icon
            weight={RAIL_ICON_WEIGHT}
            className="h-5 w-5 shrink-0 text-muted-foreground"
            data-testid="Icon__247c75" />
          <span className="flex-1 text-left truncate text-text-primary">
            {groupLabel}
          </span>
          <CaretDownIcon
            className={cn(
              'h-3.5 w-3.5 shrink-0 transition-transform duration-200 text-muted-foreground',
              isOpen && 'rotate-180'
            )}
            data-testid="ChevronDown__247c75" />
        </button>
      </div>
      {isOpen && (
        <div className="py-0.5">
          {isFavorites && group.items.length === 0 && (
            <p className="pl-[52px] pr-4 py-1.5 text-xs text-muted-foreground italic">
              {emptyFavoritesLabel}
            </p>
          )}
          {visibleItems.map(renderItem)}
          {isFavorites && overflowItems.length > 0 && (
            favOverflowOpen
              ? overflowItems.map(renderFavoriteOverflowItem)
              : (
                <button
                  type="button"
                  onClick={onShowMoreFavorites}
                  className="flex w-full items-center pl-[52px] pr-4 py-1.5 text-sm text-muted-foreground hover:bg-muted/50 transition-colors"
                >
                  <span className="flex-1 text-left">{andNMoreLabel}</span>
                  <CaretDownIcon className="h-3.5 w-3.5 shrink-0" data-testid="ChevronDown__247c75" />
                </button>
              )
          )}
        </div>
      )}
    </div>
  );
}

/**
 * ETP-5190 — `x/7` progress on the First Steps entry.
 *
 * Only ever an ADDITION to the label: this badge never hides or disables the entry, whatever the
 * count says, because the checklist has to stay reachable after the one-time dashboard redirect
 * has been spent (and after every step is done, to un-tick one). The ONE thing that removes the
 * entry is ETP-5364's explicit `dismissed` flag — a deliberate act by the user, never a
 * consequence of the count reaching its total. That removal is NOT done here: like every other
 * menu axis it is an item-level predicate in `filterMenuGroupsByAccess`
 * (`"hideWhenFirstStepsDismissed"` in menu.json), applied before `SideMenu` is handed its groups.
 * Filtering it in this component instead is what made the entry flash in and out on reload.
 *
 * Renders nothing while the state is loading, when it failed to load, or when the sidebar is
 * rendered outside a `FirstStepsProvider` (bare component tests) — a badge that flashed `1/7`
 * before the real count arrived would read as progress being lost.
 */
function FirstStepsCountBadge({ groupName, collapsed = false }) {
  const progress = useFirstStepsProgressOptional();
  if (groupName !== FIRST_STEPS_GROUP || !progress || progress.loading || progress.error) {
    return null;
  }
  // Collapsed, the label is gone and `3/7` does not fit in the 40px tile, so only the
  // outstanding count is shown — and nothing at all once there is none left to do.
  if (collapsed) {
    const remaining = progress.total - progress.completedCount;
    if (remaining <= 0) return null;
    return (
      <span
        className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none ring-2 ring-background"
        style={{ background: 'hsl(var(--primary))', color: 'hsl(var(--foreground))' }}
        data-testid="menu-first-steps-progress-collapsed"
      >
        {remaining}
      </span>
    );
  }
  return (
    <span
      className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold leading-none text-muted-foreground"
      data-testid="menu-first-steps-progress"
    >
      {progress.completedCount}/{progress.total}
    </span>
  );
}

// Unread support messages. Brand lime + ink (the skin's highlight pair), not the action blue:
// blue with dark text read as a loud, low-contrast blob next to the muted menu items.
function UnreadBadge({ unreadCount, expanded }) {
  if (unreadCount <= 0) return null;
  const label = unreadCount > 9 ? '9+' : unreadCount;
  if (expanded) {
    return (
      <span
        className="flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none tabular-nums"
        style={{ background: 'hsl(var(--accent-highlight))', color: 'hsl(var(--accent-highlight-foreground))' }}
      >
        {label}
      </span>
    );
  }
  return (
    <span
      className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none tabular-nums ring-2 ring-background"
      style={{ background: 'hsl(var(--accent-highlight))', color: 'hsl(var(--accent-highlight-foreground))' }}
    >
      {label}
    </span>
  );
}

// Customer portal for filing a bug report directly (bypasses the AI chat entirely) —
// a separate, more formal channel from the conversational support flow.
const REPORT_BUG_URL = 'https://etendoproject.atlassian.net/servicedesk/customer/portals';

// Epic ETP-3504 (11-30): with the unified help & support flag ON (`direct`), "Ayuda y soporte" opens
// a menu with three options: ValerIA (opens the Copilot), the Support panel and the Documentation.
// With the flag OFF the legacy menu (report bug + open chat) is kept.
function HelpEntryPoint({ expanded, onOpenChat, unreadCount, ui, direct = false }) {
  const trigger = !expanded ? (
    <button
      type="button"
      aria-label={ui('helpAndSupport')}
      title={ui('helpAndSupport')}
      className="relative flex h-10 w-10 items-center justify-center rounded-lg bg-page-bg text-muted-foreground hover:text-foreground transition-colors"
    >
      <HeadsetIcon className="h-5 w-5" data-testid="Headphones__247c75" />
      <UnreadBadge
        unreadCount={unreadCount}
        expanded={false}
        data-testid="UnreadBadge__247c75" />
    </button>
  ) : (
    <button
      type="button"
      className="flex w-full items-center gap-2.5 px-3 py-2 text-sm rounded-md text-foreground hover:bg-muted/50 transition-colors"
    >
      <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <HeadsetIcon className="h-4 w-4" data-testid="Headphones__247c75" />
      </span>
      <span className="flex-1 text-left truncate">{ui('helpAndSupport')}</span>
      <UnreadBadge unreadCount={unreadCount} expanded data-testid="UnreadBadge__247c75" />
      {unreadCount === 0 && (
        <CaretRightIcon
          className="h-4 w-4 shrink-0 text-muted-foreground"
          data-testid="ChevronRight__247c75" />
      )}
    </button>
  );

  if (direct) {
    return (
      <DropdownMenu data-testid="HelpMenu__247c75">
        <DropdownMenuTrigger asChild data-testid="HelpMenuTrigger__247c75">
          {expanded ? <div className="w-full">{trigger}</div> : trigger}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="right"
          align="end"
          sideOffset={12}
          className="w-80"
          data-testid="HelpMenuContent__247c75"
        >
          <DropdownMenuItem onClick={onOpenChat} className="py-2.5 px-3 text-[15px] whitespace-nowrap" data-testid="help-open-copilot">
            <SparkleIcon className="h-[18px] w-[18px] mr-2" data-testid="Sparkles__247c75" />
            {ui('helpValeria')}
            <span className="ml-auto flex items-center">
              <UnreadBadge unreadCount={unreadCount} expanded data-testid="UnreadBadge__247c75" />
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="py-2.5 px-3 text-[15px] whitespace-nowrap" data-testid="help-menu-report-bug">
            <a href={REPORT_BUG_URL} target="_blank" rel="noopener noreferrer">
              <QuestionIcon className="h-[18px] w-[18px] mr-2" data-testid="HelpCircle__247c75" />
              {ui('helpSupportPanel')}
              <ArrowSquareOutIcon className="h-3.5 w-3.5 ml-auto text-muted-foreground" data-testid="ExternalLink__247c75" />
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="py-2.5 px-3 text-[15px] whitespace-nowrap" data-testid="help-menu-docs">
            <a href={DOCS_BASE_URL} target="_blank" rel="noopener noreferrer">
              <BookOpenIcon className="h-[18px] w-[18px] mr-2" data-testid="BookOpen__247c75" />
              {ui('helpDocs')}
              <ArrowSquareOutIcon className="h-3.5 w-3.5 ml-auto text-muted-foreground" data-testid="ExternalLink__247c75" />
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <DropdownMenu data-testid="HelpMenu__247c75">
      <DropdownMenuTrigger asChild data-testid="HelpMenuTrigger__247c75">
        {expanded ? <div className="w-full">{trigger}</div> : trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={12}
        className="w-60"
        data-testid="HelpMenuContent__247c75"
      >
        <DropdownMenuItem asChild className="py-2.5 px-3 text-[15px]" data-testid="help-menu-report-bug">
          <a href={REPORT_BUG_URL} target="_blank" rel="noopener noreferrer">
            <QuestionIcon className="h-[18px] w-[18px] mr-2" data-testid="HelpCircle__247c75" />
            {ui('helpReportBug')}
            <ArrowSquareOutIcon className="h-3.5 w-3.5 ml-auto text-muted-foreground" data-testid="ExternalLink__247c75" />
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenChat} className="py-2.5 px-3 text-[15px]" data-testid="help-menu-open-chat">
          <ChatCircleIcon className="h-[18px] w-[18px] mr-2" data-testid="MessageCircle__247c75" />
          {ui('helpOpenChat')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ArtifactsLink({ expanded, isActive, tMenu }) {
  if (!expanded) {
    return (
      <Tooltip delayDuration={0} data-testid="Tooltip__247c75">
        <TooltipTrigger asChild data-testid="TooltipTrigger__247c75">
          <GuardedNavLink
            to="/artifacts"
            className={cn(
              'flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
              isActive ? 'text-foreground bg-muted' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
            data-testid="NavLink__247c75">
            <FileCodeIcon className="h-5 w-5" data-testid="FileJson__247c75" />
          </GuardedNavLink>
        </TooltipTrigger>
        <TooltipContent side="right" data-testid="TooltipContent__247c75">{tMenu('Artifacts')}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <GuardedNavLink
      to="/artifacts"
      className={cn(
        'flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors',
        isActive ? 'text-foreground bg-muted' : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
      )}
      data-testid="NavLink__247c75">
      <FileCodeIcon className="h-4 w-4" data-testid="FileJson__247c75" />
      <span>{tMenu('Artifacts')}</span>
    </GuardedNavLink>
  );
}

function SideMenuFooter({ expanded, onHelpClick, unreadCount, ui, isArtifactsActive, tMenu, showHelp = true, helpOpensDirectly = false }) {
  return (
    <div className={cn(
      'flex flex-col shrink-0 pb-2',
      expanded ? 'px-2 gap-1 pt-2' : 'px-2 gap-1'
    )}>
      <div className={cn('border-t border-[hsl(var(--border-subtle))] mb-1', expanded ? 'mx-[-8px]' : 'w-10')} />
      {showHelp && (
        <HelpEntryPoint
          expanded={expanded}
          onOpenChat={onHelpClick}
          unreadCount={unreadCount}
          ui={ui}
          direct={helpOpensDirectly}
          data-testid="HelpEntryPoint__247c75" />
      )}
      <div className={cn('flex items-center', expanded ? '' : 'justify-center')}>
        <UserAvatarButton expanded={expanded} data-testid="UserAvatarButton__247c75" />
      </div>
      {import.meta.env.VITE_SHOW_ARTIFACTS === 'true' && (
        <ArtifactsLink
          expanded={expanded}
          isActive={isArtifactsActive}
          tMenu={tMenu}
          data-testid="ArtifactsLink__247c75" />
      )}
    </div>
  );
}

export default function SideMenu({
  menuGroups,
  expanded,
  onToggle,
  onHelpClick,
  unreadCount = 0,
  logoSrc = '/logo-etendo-ai.png',
  helpOpensDirectly = false,
  // ETP-6655 — 'rail' is the desktop sidebar; 'drawer' is the off-canvas phone menu (< 768 px).
  variant = 'rail',
  open = false,
  onClose,
  onNavigate,
}) {
  const isDrawer = variant === 'drawer';
  const { selectedOrg, capabilities } = useAuth();
  const location = useLocation();
  const currentPath = location.pathname.replace(/^\//, '');
  const { favorites } = useFavorites();
  const showPublicApiKeys = useFeatureFlag(PUBLIC_API_KEYS);
  const showDocTemplateSelection = useFeatureFlag(DOC_TEMPLATE_SELECTION);
  // Unconditional since ETP-4966: owning more than one environment is a shipped
  // capability, so the switcher is always available. The hook already returns an
  // empty list for a session that cannot list environments, which is what keeps
  // an account with a single company showing that company alone.
  const { environments, switchTo, switching, currentClientId } = useEnvironmentSwitch();
  const currentEnvironment = environments.find(env => env.clientId === currentClientId);
  const currentLogoUrl = companyLogoUrl(currentEnvironment);
  // ETP-5351 — a support session cannot change company (useEnvironmentSwitch already refuses to),
  // so the company button stays as the label of where the operator is and does not open. It also
  // hides the help entry point (see SideMenuFooter below).
  const { isSupportMode } = useSupportSession();

  // ETP-6365 — two entries can share one route when they are alternates of a capability
  // (`capability: K` / `hideWhenCapability: K`, e.g. Currency Conversion / Conversion Rates): a
  // favorite of that route takes the label of the member visible now, never the other's.
  const favNameMap = useMemo(() => {
    const map = {};
    for (const g of menuConfig.menu) {
      if (g.group === 'Favorites') continue;
      for (const item of g.items || []) {
        const alternate = item.hideWhenCapability || ALTERNATE_CAPABILITIES.has(item.capability);
        if (alternate && isHiddenByCapability(item, capabilities)) continue;
        map[item.path || item.name] = item.favname || item.label;
      }
    }
    return map;
  }, [capabilities]);

  const featureFlagValues = useMemo(() => ({
    [PUBLIC_API_KEYS]: showPublicApiKeys,
    [DOC_TEMPLATE_SELECTION]: showDocTemplateSelection,
  }), [showPublicApiKeys, showDocTemplateSelection]);

  // Applied to Favorites TOO. Favorites are rebuilt from the user's own saved list rather than
  // from menuGroups, so returning early for that group let a favourited flag-gated item stay
  // visible with the flag off — the one hole through which a gated entry could still be reached.
  // An explicitly declared but unknown flag fails closed; ordinary entries with no featureFlag
  // remain visible.
  const resolvedMenuGroups = useMemo(() => menuGroups
    .map((g) => {
      const items = g.group === 'Favorites' ? favorites : (g.items || []);
      return {
        ...g,
        items: items.filter((item) => {
          // ETP-5351 — Favorites again: AppLayout drops these entries from menuGroups, not from
          // the saved favorites list.
          if (isSupportMode && isSupportRestrictedMenuItem(item)) return false;
          if (g.group === 'Favorites' && RETIRED_FAVORITE_NAMES.has(item.name)) return false;
          const flag = item.featureFlag || MENU_ITEM_FEATURE_FLAGS[item.name];
          return flag == null || featureFlagValues[flag] === true;
        }),
      };
    }), [menuGroups, favorites, featureFlagValues, isSupportMode]);

  const activeGroup = findActiveGroup(resolvedMenuGroups, location.pathname, location.search);
  const tMenu = useMenuLabel();
  const ui = useUI();
  const { locale } = useLocaleSwitch();

  const [openGroups, setOpenGroups] = useState(() => {
    const initial = {};
    if (activeGroup) initial[activeGroup.group] = true;
    return initial;
  });

  useEffect(() => {
    setOpenGroups(activeGroup ? { [activeGroup.group]: true } : {});
    // `activeGroup?.group` (a stable primitive, not the whole recomputed-every-
    // render object) is also a dependency: `menuGroups` can change without any
    // navigation when role-filtered data (ETP-4598's allowedIds) resolves after
    // an initial render where AD-backed items were filtered out. Without this,
    // a direct/deep-link page load into a filtered group's route could permanently
    // leave that group collapsed — the active group only gets (re)computed here
    // on location changes, never in reaction to menuGroups itself changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search, activeGroup?.group]);

  const [favOverflowOpen, setFavOverflowOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const FAVORITES_VISIBLE = 2;

  const toggleGroup = (group) => {
    if (group === 'Favorites') setFavOverflowOpen(false);
    setOpenGroups(prev => ({ [group]: !prev[group] }));
  };

  const handleHelpClick = () => {
    if (typeof onHelpClick === 'function') {
      onHelpClick();
      return;
    }
    setHelpOpen(true);
  };

  const width = expanded ? EXPANDED_W : COLLAPSED_W;
  // The company the session is in; the organization name is only the fallback for a session
  // that cannot list environments.
  const companyName = currentEnvironment?.clientName || selectedOrg?.name || ui('yourCompany');
  const companyMenu = (side) => (
    <CompanySwitcherMenuContent
      environments={environments}
      currentClientId={currentClientId}
      switching={switching}
      onSwitch={switchTo}
      logoSrc={logoSrc}
      fallbackName={selectedOrg?.name || ui('yourCompany')}
      ui={ui}
      side={side}
      data-testid="CompanySwitcherMenuContent__247c75" />
  );

  useDrawerEscape({ isDrawer, open, onClose });
  const drawerProps = sideMenuNavProps({ isDrawer, open, onClose, onNavigate });
  const drawerCloseRef = useDrawerInitialFocus({ isDrawer, open });

  return (
    <TooltipProvider data-testid="TooltipProvider__247c75">
      <DrawerBackdrop
        visible={isDrawer && open}
        onClose={onClose}
        data-testid="DrawerBackdrop__247c75" />
      <nav
        aria-label={ui('navigation')}
        className={cn(
          'fixed inset-y-0 left-0 flex flex-col bg-page-bg overflow-hidden',
          sideMenuNavClass({ isDrawer, open })
        )}
        style={{ width: sideMenuNavWidth({ isDrawer, expandedWidth: EXPANDED_W, width }) }}
        {...drawerProps}
      >
        {/* Header (ETP-6610, Figma Etendo AI 2026 node 2260-28849): the Etendo brand is fixed at
            the top in both states and the current company sits below it, never in its place. */}
        {expanded ? (
          <div className="flex shrink-0 flex-col gap-2 px-3 pt-3">
            <div className="flex items-center gap-2">
              <img
                src={logoSrc}
                alt=""
                className="h-10 w-10 shrink-0 rounded-xl"
                data-testid="etendo-ai-logo" />
              <span
                className="flex-1 min-w-0 truncate text-base font-semibold tracking-[-0.01em] text-foreground"
                data-testid="etendo-ai-wordmark"
              >
                {ETENDO_WORDMARK_TEXT}
              </span>
              {/* data-testid="sidebar-collapse" / "sidebar-expand" are the stable
                  hooks for this pair (same contract as "company-switcher"
                  below). The guided walkthrough's `navPath` clicks
                  "sidebar-expand" to open the menu before clicking a section, so
                  renaming either one breaks a shipped tour, not just a test. */}
              <button
                type="button"
                ref={drawerCloseRef}
                {...collapseButtonProps({ isDrawer, onClose, onToggle, ui })}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground transition-colors"
              >
                <ArrowLineLeft className="h-5 w-5" data-testid="PanelLeftClose__247c75" />
              </button>
            </div>
            <DropdownMenu data-testid="DropdownMenu__247c75">
              {/* data-testid="company-switcher" is the stable E2E hook for this button.
                  aria-label is ui('switchCompany') -> the TRANSLATED string ("Cambiar
                  empresa"), so it cannot serve as a language-independent selector. */}
              <DropdownMenuTrigger asChild disabled={isSupportMode} data-testid="DropdownMenuTrigger__247c75">
                <button
                  type="button"
                  aria-label={ui('switchCompany')}
                  disabled={isSupportMode}
                  data-testid="company-switcher"
                  className="flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border border-border-control bg-card pl-1.5 pr-2 hover:bg-muted/60 transition-colors disabled:cursor-default disabled:hover:bg-card"
                >
                  <CompanyLogo
                    src={currentLogoUrl}
                    fallbackSrc={logoSrc}
                    alt="Etendo"
                    className="h-6 w-6 shrink-0 rounded-md"
                    data-testid="company-switcher-logo" />
                  {/* One line, as the Figma draws it (ETP-6610): logo, name, chevron. The plan and
                      commercial labels are in the opened list, on each company's row. */}
                  <TruncatedText
                    text={companyName}
                    className="min-w-0 flex-1 text-left text-sm font-medium leading-tight text-foreground"
                    data-testid="company-switcher-name" />
                  {!isSupportMode && (
                    <CaretDownIcon
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      data-testid="ChevronDown__247c75" />
                  )}
                </button>
              </DropdownMenuTrigger>
              {companyMenu('bottom')}
            </DropdownMenu>
          </div>
        ) : (
          <div className="flex shrink-0 flex-col items-center gap-2 py-3">
            <img
              src={logoSrc}
              alt="Etendo AI"
              className="h-10 w-10 shrink-0 rounded-xl"
              data-testid="etendo-ai-logo-collapsed" />
            <Tooltip delayDuration={0} data-testid="Tooltip__247c75">
              <TooltipTrigger asChild data-testid="TooltipTrigger__247c75">
                <button
                  type="button"
                  onClick={onToggle}
                  aria-label={ui('expandMenu')}
                  data-testid="sidebar-expand"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground transition-colors"
                >
                  <ArrowLineRight className="h-5 w-5" data-testid="PanelLeftOpen__247c75" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" data-testid="TooltipContent__247c75">{ui('expandMenu')}</TooltipContent>
            </Tooltip>
            {/* The current company stays visible on the rail: its logo opens the same switcher,
                to the right like the collapsed groups' popovers. */}
            <DropdownMenu data-testid="DropdownMenu__247c75">
              <Tooltip delayDuration={0} data-testid="Tooltip__247c75">
                <TooltipTrigger asChild data-testid="TooltipTrigger__247c75">
                  <DropdownMenuTrigger asChild disabled={isSupportMode} data-testid="DropdownMenuTrigger__247c75">
                    <button
                      type="button"
                      aria-label={ui('switchCompany')}
                      disabled={isSupportMode}
                      data-testid="company-switcher-collapsed"
                      className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-muted/60 transition-colors disabled:cursor-default disabled:hover:bg-transparent"
                    >
                      <CompanyLogo
                        src={currentLogoUrl}
                        fallbackSrc={logoSrc}
                        alt=""
                        className="h-7 w-7 shrink-0 rounded-md"
                        data-testid="company-switcher-logo-collapsed" />
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="right" data-testid="TooltipContent__247c75">{companyName}</TooltipContent>
              </Tooltip>
              {companyMenu('right')}
            </DropdownMenu>
          </div>
        )}

        {/* Menu groups */}
        <div className={cn('flex-1 overflow-auto sidebar-scroll', expanded ? 'pb-2' : 'flex flex-col py-2 px-2 gap-3')}>
          {resolvedMenuGroups.map((g, gIdx) => {
            const {
              showSectionLabel,
              Icon,
              isGroupActive,
              isOpen,
              visibleItems,
              isDirect
            } = deriveMenuGroupRenderProps(gIdx, resolvedMenuGroups, expanded, g, activeGroup, openGroups);

            /* ── COLLAPSED ── */
            if (!expanded) {
              if (isDirect) {
                const singleItem = visibleItems[0];
                const itemPath = singleItem.path || singleItem.name;
                const isItemActive = matchesItem(singleItem, currentPath, currentPath + location.search);
                return (
                  <div
                    key={g.group}
                    className="flex justify-center"
                  >
                    <Tooltip delayDuration={0} data-testid="Tooltip__247c75">
                      <TooltipTrigger asChild data-testid="TooltipTrigger__247c75">
                        <GuardedNavLink
                          to={`/${itemPath}`}
                          className={cn(
                            'relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
                            isItemActive || isGroupActive
                              ? 'bg-card text-foreground shadow-sm ring-1 ring-border-control'
                              : 'bg-page-bg text-muted-foreground hover:text-foreground'
                          )}
                          data-testid={`menu-item-${singleItem.slug || singleItem.name?.replace(/\s+/g, '-').toLowerCase()}`}>
                          <Icon
                            weight={RAIL_ICON_WEIGHT}
                            className="h-5 w-5"
                            data-testid="Icon__247c75" />
                          <FirstStepsCountBadge
                            groupName={g.group}
                            collapsed
                            data-testid="FirstStepsCountBadge__247c75" />
                        </GuardedNavLink>
                      </TooltipTrigger>
                      <TooltipContent side="right" data-testid="TooltipContent__247c75">{tMenu(singleItem.label)}</TooltipContent>
                    </Tooltip>
                  </div>
                );
              }

              return (
                <div
                  key={g.group}
                  className="flex justify-center"
                >
                  <CollapsedGroupPopover
                    group={g.group}
                    iconKey={g.icon}
                    isGroupActive={isGroupActive}
                    items={g.items}
                    currentPath={currentPath}
                    locationSearch={location.search}
                    tMenu={tMenu}
                    emptyLabel={g.group === 'Favorites' ? ui('noFavoritesYet') : null}
                    data-testid="CollapsedGroupPopover__247c75" />
                </div>
              );
            }

            /* ── EXPANDED — direct link ── */
            if (isDirect) {
              const singleItem = visibleItems[0];
              const itemPath = singleItem.path || singleItem.name;
              const isItemActive = matchesItem(singleItem, currentPath, currentPath + location.search);
              return (
                <ExpandedDirectLink
                  key={g.group}
                  group={g}
                  singleItem={singleItem}
                  Icon={Icon}
                  showSectionLabel={showSectionLabel}
                  sectionLabel={tMenu(g.section)}
                  isItemActive={isItemActive}
                  isGroupActive={isGroupActive}
                  itemLabel={tMenu(singleItem.label)}
                  data-testid="ExpandedDirectLink__247c75" />
              );
            }

            /* ── EXPANDED — group with sub-items ── */
            const isFavorites = g.group === 'Favorites';
            const renderMenuItemLink = (item) => {
              const itemPath = item.path || item.name;
              const currentFull = currentPath + location.search;
              const isItemActive = !isFavorites && matchesItem(item, currentPath, currentFull);
              return (
                <GuardedNavLink
                  key={item.name}
                  to={`/${itemPath}`}
                  className={cn(
                    'mx-2 flex w-[calc(100%-1rem)] items-center pl-[44px] pr-3 py-1.5 text-sm transition-colors',
                    getActiveOptionClass(isItemActive),
                    !isItemActive && 'text-text-primary'
                  )}
                  data-testid={`menu-item-${item.slug || item.name?.replace(/\s+/g, '-').toLowerCase()}`}>
                  <span>
                    {isFavorites
                      ? (item.labels?.[locale] || tMenu(favNameMap[item.path || item.name] || item.label))
                      : tMenu(item.label)}
                  </span>
                </GuardedNavLink>
              );
            };
            const renderFavoriteOverflowItem = (item) => {
              const itemPath = item.path || item.name;
              return (
                <GuardedNavLink
                  key={item.name}
                  to={`/${itemPath}`}
                  className="mx-2 flex w-[calc(100%-1rem)] items-center rounded-md border border-transparent pl-[44px] pr-3 py-1.5 text-sm text-text-primary hover:bg-muted/50 transition-colors"
                  data-testid="NavLink__247c75">
                  <span>
                    {item.labels?.[locale] || tMenu(favNameMap[itemPath] || item.label)}
                  </span>
                </GuardedNavLink>
              );
            };
            const visibleSubItems = isFavorites ? g.items.slice(0, FAVORITES_VISIBLE) : g.items;
            const overflowSubItems = isFavorites ? g.items.slice(FAVORITES_VISIBLE) : [];
            return (
              <ExpandedGroupSection
                key={g.group}
                group={g}
                Icon={Icon}
                showSectionLabel={showSectionLabel}
                sectionLabel={tMenu(g.section)}
                groupLabel={tMenu(g.group)}
                isOpen={isOpen}
                onToggle={() => toggleGroup(g.group)}
                emptyFavoritesLabel={ui('noFavoritesYet')}
                visibleItems={visibleSubItems}
                overflowItems={overflowSubItems}
                isFavorites={isFavorites}
                favOverflowOpen={favOverflowOpen}
                onShowMoreFavorites={() => setFavOverflowOpen(true)}
                andNMoreLabel={ui('andNMore', { n: g.items.length - FAVORITES_VISIBLE })}
                renderItem={renderMenuItemLink}
                renderFavoriteOverflowItem={renderFavoriteOverflowItem}
                data-testid="ExpandedGroupSection__247c75" />
            );
          })}
        </div>

        <SideMenuFooter
          expanded={expanded}
          onHelpClick={handleHelpClick}
          unreadCount={unreadCount}
          ui={ui}
          helpOpensDirectly={helpOpensDirectly}
          isArtifactsActive={location.pathname.startsWith('/artifacts')}
          tMenu={tMenu}
          // ETP-5351 — the operator in a support session IS support: no help chat, no
          // "report a bug" portal, so the whole help entry point goes.
          showHelp={!isSupportMode}
          data-testid="SideMenuFooter__247c75" />
      </nav>
      <Dialog open={helpOpen} onOpenChange={setHelpOpen} data-testid="Dialog__247c75">
        <DialogContent data-testid="DialogContent__247c75">
          <DialogHeader data-testid="DialogHeader__247c75">
            <DialogTitle data-testid="DialogTitle__247c75">{ui('helpAndSupport')}</DialogTitle>
            <DialogDescription data-testid="DialogDescription__247c75">{ui('helpComingSoon')}</DialogDescription>
          </DialogHeader>
          <DialogFooter data-testid="DialogFooter__247c75">
            <Button
              variant="outline"
              onClick={() => setHelpOpen(false)}
              data-testid="Button__247c75">
              {ui('close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
