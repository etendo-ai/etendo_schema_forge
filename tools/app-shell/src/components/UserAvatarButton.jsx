import { useNavigate } from 'react-router-dom';
import { BuildingsIcon, CaretRightIcon, CookieIcon, PlusCircleIcon, SignOutIcon, UserCircleIcon, UserIcon } from '@phosphor-icons/react';
import { useAuth } from '@/auth/AuthContext.jsx';
import { useUI } from '@/i18n';
import { useLocaleSwitch } from '@/i18n/index.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.jsx';
import { useLogout } from '@/auth/useLogout.js';
import { useFeatureFlag, MY_COMPANIES_PAGE } from '@/lib/flags';
import { ADMIN_NAME_I18N_KEY, resolveRoleDisplayName } from '@/lib/roleNameI18n.js';
import { useSupportSession } from '@/hooks/useSupportSession.js';
import { Tag } from '@/components/ui/tag.jsx';
import { LanguageMenuSection } from '@/components/LanguageMenuSection.jsx';
import { isGtmInstalled, showCookieBanner } from '@/lib/marketing/gtm.js';


// Figma (ETP-6365): 316px white card, 8px radius, 8px vertical padding, 8px between groups.
const MENU_CONTENT_CLASS =
  'flex w-[316px] max-w-[calc(100vw-16px)] flex-col gap-2 rounded-lg border-0 bg-white p-0 py-2 ' +
  'shadow-[0_0_0_1px_rgba(27,26,31,0.1),0_24px_48px_rgba(27,26,31,0.03),0_10px_18px_rgba(27,26,31,0.03),0_5px_8px_rgba(27,26,31,0.04),0_2px_4px_rgba(27,26,31,0.04)]';
const DIVIDER_CLASS = 'm-0 h-px bg-[#E3E7EC]';
const GROUP_HEADING_CLASS = 'px-4 py-1 text-xs leading-6 font-normal tracking-[-0.005em] text-[#6B7280]';
const ITEM_CLASS = 'h-8 gap-0 rounded-md px-2 py-1 text-sm leading-6 font-normal text-[#1B1A1F] cursor-pointer';
const ICON_CELL_CLASS = 'flex w-6 shrink-0 items-center justify-center mr-2';
const ICON_CLASS = 'h-5 w-5 text-[#81848F]';

/**
 * Button that opens a small user menu with identity details and logout.
 * - Default (compact): avatar circle with the username initial.
 * - expanded=true: full row with user icon + username + chevron (for sidebar footer).
 */
export function UserAvatarButton({ expanded = false }) {
  const { username, selectedRole, selectedOrg, account } = useAuth();
  const email = account?.email || null;
  const logout = useLogout();
  const ui = useUI();
  const navigate = useNavigate();
  const { locale, setLocale } = useLocaleSwitch();
  // ETP-5351 — the plan and the account (password, sign-in methods, email, subscription) belong to
  // the customer; a support session leaves them alone, and its routes redirect home anyway.
  const { isSupportMode } = useSupportSession();
  // ETP-5734 — gates the entry only; `/companies` is registered unconditionally.
  const myCompaniesEnabled = useFeatureFlag(MY_COMPANIES_PAGE);
  // ETP-5115: the menu used to decide whether to offer "change password" by reading a value
  // stashed in localStorage at login, which is why an SSO account saw no such option at all — not
  // disabled with a reason, simply absent. The account screen asks the server what the account
  // actually has, so the guess is gone and the entry is unconditional.

  const gtmInstalled = isGtmInstalled();
  // A divider is only drawn between groups that both have something to show.
  const showEnvironmentsGroup = !isSupportMode;
  const showAccountGroup = !isSupportMode || gtmInstalled;

  const initial = username?.charAt(0).toUpperCase() || '?';
  // ETP-5329: role label precedence, highest first:
  //   1. selectedRole.isClientAdmin -> the localized generic admin label (ADMIN_NAME_I18N_KEY),
  //      exactly what Settings > Users shows. A tenant admin's default role IS the client-admin
  //      AD_Role: it has no composed templates (so no effectiveRoleNames) and its raw name is
  //      tenant-specific ("<Company> Admin"), which used to leak into this menu (QA CP-6/CP-7).
  //   2. effectiveRoleNames -> the composed template role names (backend-resolved from the
  //      personal role's AD_Role_Inheritance), each translated via the shared roleNameI18n map
  //      (same mechanism as the "Roles" chips: RoleChipsCell, UserRolesTab, RoleSummaryCard...)
  //      so e.g. "Sales" renders as "Ventas" in es_ES, joined with '-'.
  //   3. selectedRole.name, untranslated — a legitimate state (rolling deploy, or a personal
  //      role with zero composed templates yet), not an error.
  const isClientAdmin = selectedRole?.isClientAdmin === true;
  const adminLabel = isClientAdmin ? ui(ADMIN_NAME_I18N_KEY) : null;
  let roleDisplay = selectedRole?.name;
  if (isClientAdmin) {
    roleDisplay = adminLabel;
  } else if (selectedRole?.effectiveRoleNames?.length) {
    roleDisplay = selectedRole.effectiveRoleNames
      .map((name) => resolveRoleDisplayName(ui, name))
      .join('-');
  }
  // The avatar badge initial follows the raw role name, except for the client admin, whose raw
  // name starts with the tenant's company name — it takes the admin label's initial instead
  // ("A"dministrator / "A"dministrador). The personal-role case deliberately keeps the raw-name
  // initial rather than the first composed role's.
  const roleInitial = (adminLabel || selectedRole?.name)?.charAt(0).toUpperCase() || '';

  const trigger = expanded ? (
    <button
      type="button"
      aria-label={username || ui('account')}
      data-testid="topbar-user-menu"
      className="flex w-full items-center gap-2.5 px-3 py-2 text-sm rounded-md text-foreground hover:bg-muted/50 transition-colors"
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <UserIcon className="h-4 w-4" data-testid="User__9f3744" />
      </span>
      <span className="flex-1 text-left truncate">{username || '—'}</span>
      <CaretRightIcon
        className="h-4 w-4 shrink-0 text-muted-foreground"
        data-testid="ChevronRight__9f3744" />
    </button>
  ) : (
    <button
      type="button"
      aria-label={username || ui('account')}
      data-testid="topbar-user-menu"
      className="relative h-10 w-10 flex items-center justify-center rounded-lg bg-page-bg text-muted-foreground hover:text-foreground transition-colors"
      title={username}
    >
      <div className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold bg-[hsl(var(--border-subtle))] text-foreground transition-colors">
        {initial}
      </div>
      {roleInitial && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-muted text-[8px] font-bold text-muted-foreground ring-1 ring-background">
          {roleInitial}
        </span>
      )}
    </button>
  );

  return (
    <DropdownMenu data-testid="DropdownMenu__9f3744">
      <DropdownMenuTrigger asChild data-testid="DropdownMenuTrigger__9f3744">
        {expanded ? (
          <div className="w-full">{trigger}</div>
        ) : (
          trigger
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={12}
        className={MENU_CONTENT_CLASS}
        data-testid="DropdownMenuContent__9f3744">
        <div className="flex items-center px-2 py-1" data-testid="user-menu-header">
          <span className="flex shrink-0 items-center px-1">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F3F5F9]">
              <UserIcon
                className="h-6 w-6 text-[#9A9CA8]"
                aria-hidden="true"
                data-testid="UserIcon__9f3744" />
            </span>
          </span>
          <div className="min-w-0 flex-1 pl-2 pr-4">
            <p className="truncate text-sm font-semibold leading-5 text-[#1B1A1F]">{username || '—'}</p>
            {email && (
              <p
                className="truncate text-[11px] font-normal leading-4 tracking-[-0.005em] text-[#6B7280]"
                title={email}
                data-testid="user-menu-email"
              >
                {email}
              </p>
            )}
            {(selectedRole?.name || selectedOrg?.name) && (
              <div className="flex flex-wrap gap-1 pt-1">
                {selectedRole?.name && (
                  <Tag
                    title={roleDisplay}
                    className="break-words tracking-[-0.005em]"
                    style={{ background: '#EBEFFF', color: '#2B48BC', whiteSpace: 'normal' }}
                    data-testid="user-menu-role"
                  >
                    {roleDisplay}
                  </Tag>
                )}
                {selectedOrg?.name && (
                  <Tag
                    title={selectedOrg.name}
                    className="max-w-full gap-1 tracking-[-0.005em]"
                    style={{ background: '#F3F5F9', color: '#40465C' }}
                    data-testid="user-menu-org"
                  >
                    <BuildingsIcon
                      className="h-3.5 w-3.5 shrink-0 text-[#81848F]"
                      aria-hidden="true"
                      data-testid="BuildingsIcon__9f3744" />
                    <span className="truncate">{selectedOrg.name}</span>
                  </Tag>
                )}
              </div>
            )}
          </div>
        </div>

        {setLocale && (
          <>
            <DropdownMenuSeparator className={DIVIDER_CLASS} data-testid="DropdownMenuSeparator__9f3744" />
            <LanguageMenuSection
              locale={locale}
              setLocale={setLocale}
              data-testid="LanguageMenuSection__9f3744" />
          </>
        )}

        {showEnvironmentsGroup && (
          <>
            <DropdownMenuSeparator className={DIVIDER_CLASS} data-testid="DropdownMenuSeparator__9f3744" />
            <div role="group" aria-label={ui('userMenuEnvironmentsAndCompanies')}>
              <p className={GROUP_HEADING_CLASS}>{ui('userMenuEnvironmentsAndCompanies')}</p>
              <div className="px-2">
                {myCompaniesEnabled && (
                  <DropdownMenuItem
                    onSelect={() => navigate('/companies')}
                    className={ITEM_CLASS}
                    data-testid="menu-my-companies"
                  >
                    <span className={ICON_CELL_CLASS}>
                      <BuildingsIcon className={ICON_CLASS} data-testid="Building2__menu-my-companies" />
                    </span>
                    {ui('myCompaniesMenuAction')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={() => navigate('/upgrade')}
                  className={ITEM_CLASS}
                  data-testid="menu-tenant-upgrade"
                >
                  <span className={ICON_CELL_CLASS}>
                    <PlusCircleIcon className={ICON_CLASS} data-testid="PlusCircle__9f3744" />
                  </span>
                  {ui('upgradeMenuAction')}
                </DropdownMenuItem>
              </div>
            </div>
          </>
        )}

        {showAccountGroup && (
          <>
            <DropdownMenuSeparator className={DIVIDER_CLASS} data-testid="DropdownMenuSeparator__9f3744" />
            <div className="px-2">
              {!isSupportMode && (
                <DropdownMenuItem
                  onSelect={() => navigate('/account')}
                  className={ITEM_CLASS}
                  data-testid="menu-account"
                >
                  <span className={ICON_CELL_CLASS}>
                    <UserCircleIcon className={ICON_CLASS} data-testid="User__menu-account" />
                  </span>
                  {ui('userMenuMyAccount')}
                </DropdownMenuItem>
              )}
              {/* ETP-6363 — reopens HubSpot's cookie banner (loaded by GTM), so the choice can be
                  changed. Only where GTM is loaded: elsewhere there is no banner to reopen. */}
              {gtmInstalled && (
                <DropdownMenuItem
                  onSelect={() => showCookieBanner()}
                  className={ITEM_CLASS}
                  data-testid="menu-cookie-settings"
                >
                  <span className={ICON_CELL_CLASS}>
                    <CookieIcon className={ICON_CLASS} data-testid="Cookie__menu-cookie-settings" />
                  </span>
                  {ui('userMenuCookiePreferences')}
                </DropdownMenuItem>
              )}
            </div>
          </>
        )}

        <DropdownMenuSeparator className={DIVIDER_CLASS} data-testid="DropdownMenuSeparator__9f3744" />
        <div className="px-2">
          <DropdownMenuItem
            onClick={logout}
            className={`${ITEM_CLASS} text-[#F53D6B] focus:text-[#F53D6B]`}
            data-testid="user-menu-logout">
            <span className={ICON_CELL_CLASS}>
              <SignOutIcon className="h-5 w-5 text-[#D50B3E]" data-testid="LogOut__9f3744" />
            </span>
            {ui('logout')}
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
