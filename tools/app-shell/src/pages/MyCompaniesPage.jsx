import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  CaretDownIcon,
  CaretRightIcon,
  CircleNotchIcon,
  EnvelopeSimpleOpenIcon,
  DotsThreeIcon,
  PlusIcon,
} from '@phosphor-icons/react';
import { useUI, useLocaleSwitch } from '@/i18n';
import { COMPANY_ACTIONS, useFeatureFlag } from '@/lib/flags';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SubscriptionSection } from '@/components/account/SubscriptionSection.jsx';
import { ConfirmDialog } from '@/components/OAuth2ClientDialog.jsx';
import { ENVIRONMENT_LIST_REFRESH_EVENT, useEnvironmentSwitch } from '@/hooks/useEnvironmentSwitch.js';
import { useLogout } from '@/auth/useLogout.js';
import { detectBasePath } from '@/lib/neoBaseUrl.js';
import { formatCalendarDate } from '@/lib/dateOnly.js';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { UPGRADE_ERROR_CODES, createPortalSession } from '@/lib/upgrade/api.js';
import {
  environmentCommercialLabel,
  environmentPlanLabelKey,
  environmentTrialLabel,
  isProductiveEnvironment,
} from '@/lib/environmentPresentation.js';
import { ADMIN_NAME_I18N_KEY, resolveRoleDisplayName } from '@/lib/roleNameI18n.js';
import {
  COMPANY_ACTION_ERRORS,
  INVITATION_ANSWER_ERRORS,
  MAX_COMPANY_NAME_LENGTH,
  answerInvitation,
  fetchCompanyEnvironments,
  fetchMyInvitations,
  leaveCompany,
  renameCompany,
} from '@/lib/myCompanies/api.js';
import { companyPlanPrice, groupCompanies } from '@/lib/myCompanies/companies.js';
import { FROM_QUERY_PARAM, SUBSCRIPTION_QUERY_PARAM } from '@/lib/myCompanies/subscriptionPath.js';
import {
  SUBSCRIPTION_MANAGE_SOURCES,
  myCompaniesSource,
  trackMyCompaniesEnterClicked,
  trackMyCompaniesEnterFailed,
  trackMyCompaniesSubscriptionOpened,
  trackMyCompaniesViewed,
  trackSubscriptionManageClicked,
} from '@/lib/myCompanies/telemetry.js';

const SHORT_DATE = { day: 'numeric', month: 'short', year: 'numeric' };

/**
 * The account's role in an invited company, labelled exactly as the user menu labels the
 * session's own role (ETP-5329): the localized admin label for a client-admin role, else the
 * translated template names composed into the personal role, else the raw role name.
 */
function roleLabel(env, ui) {
  if (env.roleIsClientAdmin === true) return ui(ADMIN_NAME_I18N_KEY);
  if (Array.isArray(env.roleTemplateNames) && env.roleTemplateNames.length > 0) {
    return env.roleTemplateNames.map((name) => resolveRoleDisplayName(ui, name)).join('-');
  }
  return env.roleName || '—';
}

/**
 * The renewal cell of an owned company: the renewal date of the productive environment's OWN
 * subscription, the trial countdown for a demo, plus the commercial warning (payment grace,
 * suspended) when the backend reports one. The amount lives in the plan cell (ETP-6731).
 *
 * ETP-5051 O-1b — per row, whatever environment the session is in: the date is the row's
 * `renewalAt` from `GET /sws/go/environments`, which the backend sets only while that
 * environment's subscription is actually renewing (active or trialing, not past due, not
 * scheduled to cancel) and sends as null otherwise; the null check stays as a guard for an older
 * backend with no key. Never the environment's `renewalDueAt`: that is the payment-grace anchor,
 * empty while the subscription is current and the end of the last paid period once it is past due.
 */
function renewalLabel(env, ui, locale) {
  if (!isProductiveEnvironment(env)) return environmentTrialLabel(env, ui) || '—';
  return env.renewalAt ? formatCalendarDate(env.renewalAt, locale, SHORT_DATE) : '—';
}

/** Translation key of the plan price for a billing interval; an unknown one shows no period. */
const PLAN_PRICE_KEYS = {
  month: 'myCompaniesPlanPricePerMonth',
  year: 'myCompaniesPlanPricePerYear',
};

/**
 * ETP-6731 — the plan cell of an owned company: "<plan> · <price>/<interval>" from the catalog plan
 * of its open subscription (no provider call), else the "Productive" / "Demo" label as before.
 * The catalog price, not a live charge: promotions show in the unfolded subscription section.
 */
function planLabel(env, ui) {
  const plan = companyPlanPrice(env);
  if (!plan) return ui(environmentPlanLabelKey(env));
  const price = formatCurrency(plan.currency, plan.value);
  return ui(PLAN_PRICE_KEYS[plan.interval] || 'myCompaniesPlanPrice', { plan: plan.planName, price });
}

function RenewalCell({ env, ui, locale }) {
  const commercial = environmentCommercialLabel(env, ui);
  const primary = renewalLabel(env, ui, locale);
  return (
    <div className="flex flex-col">
      <span>{primary}</span>
      {commercial && (
        <span className="text-xs text-destructive" data-testid={`my-companies-commercial-${env.clientId}`}>
          {commercial}
        </span>
      )}
    </div>
  );
}

function EnterButton({ env, isCurrent, switching, onEnter, ui }) {
  const busy = switching === env.clientId;
  return (
    <Button
      type="button"
      size="sm"
      variant={isCurrent ? 'outline' : 'default'}
      disabled={isCurrent || Boolean(switching)}
      onClick={() => onEnter(env)}
      data-testid={`my-companies-enter-${env.clientId}`}
    >
      {busy
        ? <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" data-testid="Loader2__my-companies-enter" />
        : ui('myCompaniesEnter')}
    </Button>
  );
}

function CompanyName({ env, isCurrent, ui }) {
  return (
    <div className="flex items-center gap-2">
      <span className="font-medium">{env.clientName}</span>
      {isCurrent && (
        <Badge variant="secondary" data-testid={`my-companies-current-${env.clientId}`}>
          {ui('myCompaniesCurrent')}
        </Badge>
      )}
    </div>
  );
}

/**
 * ETP-6060 — the toggle that unfolds a productive owned row into that company's own subscription
 * (plan, status, renewal, limits and their usage). Only rows where something was paid offer it,
 * the same rule as the manage action; invited companies never do.
 */
function SubscriptionToggle({ env, expanded, onToggle, ui }) {
  const Icon = expanded ? CaretDownIcon : CaretRightIcon;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-expanded={expanded}
      onClick={() => onToggle(env.clientId)}
      data-testid={`my-companies-subscription-toggle-${env.clientId}`}
    >
      <Icon className="mr-1 h-4 w-4" data-testid="SubscriptionToggle__icon" />
      {ui(expanded ? 'myCompaniesHideSubscription' : 'myCompaniesShowSubscription')}
    </Button>
  );
}

function OwnedCompaniesTable({
  companies, currentClientId, switching, onEnter, onManage, managing, onRename, actionsEnabled, ui,
  locale,
  initiallyExpanded,
}) {
  // Folded by default: each unfolded row reads its subscription live from the provider. A billing
  // banner's CTA names the company to unfold (`?subscription=<clientId>`).
  const [expanded, setExpanded] = useState(
    () => new Set(initiallyExpanded ? [initiallyExpanded] : []),
  );
  const toggle = useCallback((clientId) => {
    // Only an opening counts; read from the render's set, outside the state updater.
    if (!expanded.has(clientId)) trackMyCompaniesSubscriptionOpened('toggle');
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      return next;
    });
  }, [expanded]);
  // A billing CTA that opened the page with a row unfolded counts once, as a 'link' opening.
  const linkTracked = useRef(false);
  useEffect(() => {
    if (linkTracked.current || !initiallyExpanded) return;
    if (companies.some((env) => env.clientId === initiallyExpanded && isProductiveEnvironment(env))) {
      linkTracked.current = true;
      trackMyCompaniesSubscriptionOpened('link');
    }
  }, [companies, initiallyExpanded]);
  return (
    <Table data-testid="my-companies-owned-table">
      <TableHeader data-testid="TableHeader__44c7f5">
        <TableRow data-testid="TableRow__44c7f5">
          <TableHead data-testid="TableHead__44c7f5">{ui('myCompaniesColCompany')}</TableHead>
          <TableHead data-testid="TableHead__44c7f5">{ui('myCompaniesColPlan')}</TableHead>
          <TableHead data-testid="TableHead__44c7f5">{ui('myCompaniesColRenewal')}</TableHead>
          <TableHead data-testid="TableHead__44c7f5">{ui('myCompaniesColUsers')}</TableHead>
          <TableHead className="w-0" data-testid="TableHead__44c7f5" />
          <TableHead className="w-0" data-testid="TableHead__44c7f5" />
          <TableHead className="w-0" data-testid="TableHead__44c7f5" />
        </TableRow>
      </TableHeader>
      <TableBody data-testid="TableBody__44c7f5">
        {companies.map((env) => {
          const isCurrent = env.clientId === currentClientId;
          // ETP-5051 O-1b — the portal opened from a row is that row's environment's own (the
          // client id travels with the request), so it is offered only where something was paid.
          const canManage = isProductiveEnvironment(env);
          const isExpanded = canManage && expanded.has(env.clientId);
          // ETP-6733 — Rename puts the menu on every owned company; without it (flag off) the menu
          // only exists where there is a subscription to manage.
          const canRename = actionsEnabled;
          return (
            <Fragment key={env.clientId}>
              <TableRow data-testid={`my-companies-owned-${env.clientId}`}>
                <TableCell data-testid="TableCell__44c7f5"><CompanyName env={env} isCurrent={isCurrent} ui={ui} data-testid="CompanyName__44c7f5" /></TableCell>
                <TableCell data-testid={`my-companies-plan-${env.clientId}`}>{planLabel(env, ui)}</TableCell>
                <TableCell data-testid="TableCell__44c7f5"><RenewalCell env={env} ui={ui} locale={locale} data-testid="RenewalCell__44c7f5" /></TableCell>
                <TableCell data-testid="TableCell__44c7f5">{Number.isInteger(env.userCount) ? env.userCount : '—'}</TableCell>
                <TableCell data-testid="TableCell__44c7f5">
                  {canManage && (
                    <SubscriptionToggle
                      env={env}
                      expanded={isExpanded}
                      onToggle={toggle}
                      ui={ui}
                      data-testid="SubscriptionToggle__44c7f5" />
                  )}
                </TableCell>
                <TableCell className="text-right" data-testid="TableCell__44c7f5">
                  <EnterButton
                    env={env}
                    isCurrent={isCurrent}
                    switching={switching}
                    onEnter={onEnter}
                    ui={ui}
                    data-testid="EnterButton__44c7f5" />
                </TableCell>
                <TableCell data-testid="TableCell__44c7f5">
                  {(canRename || canManage) && (
                    <DropdownMenu data-testid="DropdownMenu__44c7f5">
                      <DropdownMenuTrigger asChild data-testid="DropdownMenuTrigger__44c7f5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={ui('myCompaniesActions')}
                          data-testid={`my-companies-actions-${env.clientId}`}
                        >
                          <DotsThreeIcon className="h-4 w-4" data-testid="MoreHorizontal__my-companies" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" data-testid="DropdownMenuContent__44c7f5">
                        {canRename && (
                          <DropdownMenuItem
                            onSelect={() => onRename(env)}
                            data-testid={`my-companies-rename-${env.clientId}`}
                          >
                            {ui('myCompaniesRename')}
                          </DropdownMenuItem>
                        )}
                        {canManage && (
                          <DropdownMenuItem
                            disabled={managing}
                            onSelect={() => onManage(env)}
                            data-testid={`my-companies-manage-${env.clientId}`}
                          >
                            {ui('myCompaniesManageSubscription')}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </TableCell>
              </TableRow>
              {isExpanded && (
                <TableRow
                  className="hover:bg-transparent"
                  data-testid={`my-companies-subscription-${env.clientId}`}
                >
                  <TableCell colSpan={7} className="bg-muted/30 p-4" data-testid="TableCell__44c7f5">
                    <SubscriptionSection
                      apiBaseUrl={detectBasePath().apiBase}
                      clientId={env.clientId}
                      manageSource={SUBSCRIPTION_MANAGE_SOURCES.MY_COMPANIES_SECTION}
                      data-testid={`SubscriptionSection__company-${env.clientId}`} />
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

function InvitedCompaniesTable({
  companies, currentClientId, switching, onEnter, onLeave, actionsEnabled, ui,
}) {
  return (
    <Table data-testid="my-companies-invited-table">
      <TableHeader data-testid="TableHeader__44c7f5">
        <TableRow data-testid="TableRow__44c7f5">
          <TableHead data-testid="TableHead__44c7f5">{ui('myCompaniesColCompany')}</TableHead>
          <TableHead data-testid="TableHead__44c7f5">{ui('myCompaniesColRole')}</TableHead>
          <TableHead data-testid="TableHead__44c7f5">{ui('myCompaniesColOwner')}</TableHead>
          <TableHead className="w-0" data-testid="TableHead__44c7f5" />
          <TableHead className="w-0" data-testid="TableHead__44c7f5" />
        </TableRow>
      </TableHeader>
      <TableBody data-testid="TableBody__44c7f5">
        {companies.map((env) => {
          const isCurrent = env.clientId === currentClientId;
          return (
            <TableRow key={env.clientId} data-testid={`my-companies-invited-${env.clientId}`}>
              <TableCell data-testid="TableCell__44c7f5"><CompanyName env={env} isCurrent={isCurrent} ui={ui} data-testid="CompanyName__44c7f5" /></TableCell>
              <TableCell data-testid="TableCell__44c7f5">{roleLabel(env, ui)}</TableCell>
              <TableCell data-testid="TableCell__44c7f5">{env.ownerName || '—'}</TableCell>
              <TableCell className="text-right" data-testid="TableCell__44c7f5">
                <EnterButton
                  env={env}
                  isCurrent={isCurrent}
                  switching={switching}
                  onEnter={onEnter}
                  ui={ui}
                  data-testid="EnterButton__44c7f5" />
              </TableCell>
              <TableCell data-testid="TableCell__44c7f5">
                {actionsEnabled && (
                  <DropdownMenu data-testid="DropdownMenu__invited">
                    <DropdownMenuTrigger asChild data-testid="DropdownMenuTrigger__invited">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={ui('myCompaniesActions')}
                        data-testid={`my-companies-invited-actions-${env.clientId}`}
                      >
                        <DotsThreeIcon className="h-4 w-4" data-testid="MoreHorizontal__my-companies-invited" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" data-testid="DropdownMenuContent__invited">
                      <DropdownMenuItem
                        className="text-destructive"
                        onSelect={() => onLeave(env)}
                        data-testid={`my-companies-leave-${env.clientId}`}
                      >
                        {ui('myCompaniesLeave')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * A pending invitation, answered in place (ETP-6733): Accept joins the company without the email
 * link, Decline asks for confirmation first because only a new invitation undoes it. While one
 * answer is in flight every button is disabled, so two answers never race. With the
 * `company-actions` flag off it only points at the email link, as before ETP-6733.
 */
function PendingInvitation({
  invitation, ui, locale, answering, onAccept, onDecline, actionsEnabled,
}) {
  const inviter = invitation.inviterName || invitation.inviterEmail;
  // `invitedAt` is a full ISO instant, not a calendar date: `new Date` is the right parser here.
  const invitedOn = invitation.invitedAt
    ? formatCalendarDate(new Date(invitation.invitedAt), locale, SHORT_DATE)
    : null;
  const busy = answering !== null;
  const accepting = answering?.id === invitation.id && answering.answer === 'accept';
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border bg-muted/40 px-4 py-3 sm:flex-row sm:items-center"
      data-testid={`my-companies-invitation-${invitation.id}`}
    >
      <div className="flex flex-1 items-start gap-3">
        <EnvelopeSimpleOpenIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" data-testid="MailOpen__my-companies" />
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold">
            {ui('myCompaniesInvitationTitle', { company: invitation.clientName })}
          </span>
          {inviter && invitedOn && (
            <span className="text-xs text-muted-foreground">
              {ui('myCompaniesInvitationFrom', { inviter, date: invitedOn })}
            </span>
          )}
        </div>
      </div>
      {!actionsEnabled && (
        <span className="text-xs text-muted-foreground">{ui('myCompaniesInvitationHint')}</span>
      )}
      {actionsEnabled && (
        <div className="flex shrink-0 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onDecline(invitation)}
            data-testid={`my-companies-invitation-decline-${invitation.id}`}
          >
            {ui('myCompaniesInvitationDecline')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => onAccept(invitation)}
            data-testid={`my-companies-invitation-accept-${invitation.id}`}
          >
            {accepting && (
              <CircleNotchIcon className="mr-2 h-4 w-4 animate-spin" data-testid="Loader2__my-companies-accept" />
            )}
            {ui('myCompaniesInvitationAccept')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The toast for a refused rename: a taken name, an invalid one, or anything else. */
function renameErrorKey(err) {
  if (err?.code === COMPANY_ACTION_ERRORS.nameInUse) return 'myCompaniesRenameNameInUse';
  if (err?.code === COMPANY_ACTION_ERRORS.nameRequired || err?.code === COMPANY_ACTION_ERRORS.nameTooLong) {
    return 'myCompaniesRenameInvalid';
  }
  return 'myCompaniesRenameError';
}

/** The toast for a refused leave: the owner (or an ownerless legacy company), or anything else. */
function leaveErrorKey(err) {
  if (err?.code === COMPANY_ACTION_ERRORS.ownerCannotLeave || err?.code === COMPANY_ACTION_ERRORS.ownerUnknown) {
    return 'myCompaniesLeaveNotAllowed';
  }
  return 'myCompaniesLeaveError';
}

/** Tells every mounted company switcher (the side menu) to re-read the account's companies. */
function refreshEnvironmentLists() {
  globalThis.dispatchEvent(new Event(ENVIRONMENT_LIST_REFRESH_EVENT));
}

/** The toast for a refused answer: a gone invitation, one already accepted, or anything else. */
function answerErrorKey(err) {
  if (err?.code === INVITATION_ANSWER_ERRORS.closed || err?.code === INVITATION_ANSWER_ERRORS.notFound) {
    return 'myCompaniesInvitationClosed';
  }
  if (err?.code === INVITATION_ANSWER_ERRORS.alreadyAccepted) {
    return 'myCompaniesInvitationAlreadyAccepted';
  }
  return 'myCompaniesInvitationAnswerError';
}

function SectionTitle({ label, count }) {
  return (
    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {label} · {count}
    </h3>
  );
}

/**
 * "Mis empresas" (ETP-5734): every company of the signed-in account, split into the ones it
 * owns and the ones it was invited to, plus the invitations still waiting for an answer.
 *
 * Entering a company reuses the environment switch of the side-menu picker — a re-login with a
 * full navigation, not a state change. The page reads its own detailed list, so the hook's own
 * list fetch is turned off.
 */
export default function MyCompaniesPage() {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { switchTo, switching, currentClientId } = useEnvironmentSwitch({ enabled: false });
  const logout = useLogout();
  // ETP-6733 — answer invitations, rename and leave from here. The backend checks the same flag.
  const actionsEnabled = useFeatureFlag(COMPANY_ACTIONS);
  // 'loading' | 'loaded' | 'error'
  const [status, setStatus] = useState('loading');
  const [groups, setGroups] = useState({ owned: [], invited: [], pendingInvitations: [] });
  const [managing, setManaging] = useState(false);
  // ETP-6733 — `{ id, answer }` while an invitation answer is in flight, else null.
  const [answering, setAnswering] = useState(null);
  // The invitation whose decline is waiting for confirmation, else null.
  const [declineTarget, setDeclineTarget] = useState(null);
  // ETP-6733 — `{ env, name }` while the rename dialog is open, else null.
  const [renameTarget, setRenameTarget] = useState(null);
  const [renaming, setRenaming] = useState(false);
  // The invited company whose leave is waiting for confirmation, else null.
  const [leaveTarget, setLeaveTarget] = useState(null);
  const [leaving, setLeaving] = useState(false);
  // One view per visit: a retry after a load error must not count the visit twice.
  const viewTracked = useRef(false);

  const viewSource = myCompaniesSource(searchParams.get(FROM_QUERY_PARAM));

  // `silent` refreshes in place after an answer: no spinner replacing the page, and a failed
  // refresh keeps what is on screen instead of an error state.
  const load = useCallback(async ({ silent = false } = {}) => {
    const { apiBase } = detectBasePath();
    if (!silent) setStatus('loading');
    try {
      const [environments, invitations] = await Promise.all([
        fetchCompanyEnvironments(apiBase),
        // Invitations are secondary: failing to read them must not hide the companies.
        fetchMyInvitations(apiBase).catch(() => []),
      ]);
      const grouped = groupCompanies(environments, invitations);
      setGroups(grouped);
      setStatus('loaded');
      if (!viewTracked.current) {
        viewTracked.current = true;
        trackMyCompaniesViewed(grouped.owned.length + grouped.invited.length, viewSource);
      }
    } catch {
      if (!silent) setStatus('error');
    }
  }, [viewSource]);

  useEffect(() => { load(); }, [load]);

  const handleEnter = useCallback(async (env) => {
    // Tracked before the switch: a successful one navigates away from inside the hook.
    trackMyCompaniesEnterClicked(env);
    const entered = await switchTo(env);
    if (!entered) {
      trackMyCompaniesEnterFailed(env);
      toast.error(ui('myCompaniesEnterError', { company: env.clientName }));
    }
  }, [switchTo, ui]);

  const handleManage = useCallback(async (env) => {
    trackSubscriptionManageClicked(SUBSCRIPTION_MANAGE_SOURCES.MY_COMPANIES_MENU);
    setManaging(true);
    try {
      const session = await createPortalSession(detectBasePath().apiBase, env.clientId);
      if (!session?.url) throw new Error('Portal session carried no url');
      window.location.assign(session.url);
    } catch (err) {
      // A row with no subscription of its own is not a transient failure: no "please try again".
      toast.error(ui(err?.code === UPGRADE_ERROR_CODES.portalNoSubscription
        ? UPGRADE_ERROR_CODES.portalNoSubscription
        : 'subscriptionManageError'));
    } finally {
      setManaging(false);
    }
  }, [ui]);

  /**
   * Sends one answer and refreshes the list whatever the outcome: an accepted invitation moves to
   * "Soy invitado", a declined one disappears, and one that closed meanwhile (expired, revoked,
   * answered from the email) disappears too.
   */
  const answer = useCallback(async (invitation, choice) => {
    setAnswering({ id: invitation.id, answer: choice });
    const company = invitation.clientName;
    try {
      await answerInvitation(detectBasePath().apiBase, invitation.id, choice);
      toast.success(ui(choice === 'accept' ? 'myCompaniesInvitationAccepted' : 'myCompaniesInvitationDeclined',
        { company }));
      // An accepted company is now one the side-menu switcher can enter.
      if (choice === 'accept') refreshEnvironmentLists();
    } catch (err) {
      toast.error(ui(answerErrorKey(err), { company }));
    } finally {
      setAnswering(null);
    }
    await load({ silent: true });
  }, [load, ui]);

  const handleAccept = useCallback((invitation) => answer(invitation, 'accept'), [answer]);

  const handleDeclineConfirmed = useCallback(async () => {
    if (!declineTarget) return;
    await answer(declineTarget, 'decline');
    setDeclineTarget(null);
  }, [answer, declineTarget]);

  const openRename = useCallback((env) => setRenameTarget({ env, name: env.clientName || '' }), []);

  const renameName = renameTarget ? renameTarget.name.trim() : '';
  const renameUnchanged = !!renameTarget && renameName === (renameTarget.env.clientName || '').trim();
  const canSubmitRename = renameName.length > 0 && !renameUnchanged;

  const handleRenameConfirmed = useCallback(async () => {
    if (!renameTarget || !canSubmitRename || renaming) return;
    setRenaming(true);
    try {
      const result = await renameCompany(detectBasePath().apiBase, renameTarget.env.clientId, renameName);
      toast.success(ui('myCompaniesRenamed', { company: result?.clientName || renameName }));
      setRenameTarget(null);
      refreshEnvironmentLists();
      await load({ silent: true });
    } catch (err) {
      // The dialog stays open with what was typed, so a taken name can be corrected in place.
      toast.error(ui(renameErrorKey(err)));
    } finally {
      setRenaming(false);
    }
  }, [renameTarget, canSubmitRename, renaming, renameName, ui, load]);

  /**
   * Leaving the company the session is in ends the session: it has no member user there any more.
   * The next login enters another company of the account, or the onboarding when none is left.
   */
  const handleLeaveConfirmed = useCallback(async () => {
    if (!leaveTarget || leaving) return;
    const env = leaveTarget;
    setLeaving(true);
    try {
      await leaveCompany(detectBasePath().apiBase, env.clientId);
      toast.success(ui('myCompaniesLeft', { company: env.clientName }));
      setLeaveTarget(null);
      if (env.clientId === currentClientId) {
        logout();
        return;
      }
      refreshEnvironmentLists();
      await load({ silent: true });
    } catch (err) {
      toast.error(ui(leaveErrorKey(err), { company: env.clientName }));
    } finally {
      setLeaving(false);
    }
  }, [leaveTarget, leaving, currentClientId, logout, ui, load]);

  const { owned, invited, pendingInvitations } = groups;
  const isEmpty = owned.length === 0 && invited.length === 0 && pendingInvitations.length === 0;

  return (
    <div className="space-y-6 p-6" data-testid="MyCompaniesPage">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{ui('myCompaniesTitle')}</h2>
          <p className="text-muted-foreground">{ui('myCompaniesSubtitle')}</p>
        </div>
        <Button type="button" onClick={() => navigate('/upgrade')} data-testid="my-companies-new">
          <PlusIcon className="mr-2 h-4 w-4" data-testid="Plus__my-companies" />
          {ui('myCompaniesNewCompany')}
        </Button>
      </div>

      {status === 'loading' && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="my-companies-loading">
          <CircleNotchIcon className="h-4 w-4 animate-spin" data-testid="Loader2__my-companies" />
          {ui('loading')}
        </div>
      )}

      {status === 'error' && (
        <div className="space-y-3" data-testid="my-companies-error">
          <p className="text-sm text-muted-foreground">{ui('myCompaniesLoadError')}</p>
          <Button type="button" variant="outline" size="sm" onClick={load} data-testid="my-companies-retry">
            {ui('retry')}
          </Button>
        </div>
      )}

      {status === 'loaded' && (
        <>
          {pendingInvitations.length > 0 && (
            <div className="space-y-2" data-testid="my-companies-invitations">
              {pendingInvitations.map((invitation) => (
                <PendingInvitation
                  key={invitation.id}
                  invitation={invitation}
                  ui={ui}
                  locale={locale}
                  answering={answering}
                  onAccept={handleAccept}
                  onDecline={setDeclineTarget}
                  actionsEnabled={actionsEnabled}
                  data-testid="PendingInvitation__44c7f5" />
              ))}
            </div>
          )}

          {owned.length > 0 && (
            <section className="space-y-2" data-testid="my-companies-owned">
              <SectionTitle
                label={ui('myCompaniesOwnedSection')}
                count={owned.length}
                data-testid="SectionTitle__44c7f5" />
              <Card data-testid="Card__44c7f5">
                <CardContent className="p-0" data-testid="CardContent__44c7f5">
                  <OwnedCompaniesTable
                    companies={owned}
                    currentClientId={currentClientId}
                    switching={switching}
                    onEnter={handleEnter}
                    onManage={handleManage}
                    managing={managing}
                    onRename={openRename}
                    actionsEnabled={actionsEnabled}
                    ui={ui}
                    locale={locale}
                    initiallyExpanded={searchParams.get(SUBSCRIPTION_QUERY_PARAM)}
                    data-testid="OwnedCompaniesTable__44c7f5" />
                </CardContent>
              </Card>
            </section>
          )}

          {invited.length > 0 && (
            <section className="space-y-2" data-testid="my-companies-invited">
              <SectionTitle
                label={ui('myCompaniesInvitedSection')}
                count={invited.length}
                data-testid="SectionTitle__44c7f5" />
              <Card data-testid="Card__44c7f5">
                <CardContent className="p-0" data-testid="CardContent__44c7f5">
                  <InvitedCompaniesTable
                    companies={invited}
                    currentClientId={currentClientId}
                    switching={switching}
                    onEnter={handleEnter}
                    onLeave={setLeaveTarget}
                    actionsEnabled={actionsEnabled}
                    ui={ui}
                    data-testid="InvitedCompaniesTable__44c7f5" />
                </CardContent>
              </Card>
            </section>
          )}

          {isEmpty && (
            <p className="text-sm text-muted-foreground" data-testid="my-companies-empty">
              {ui('myCompaniesEmpty')}
            </p>
          )}
        </>
      )}

      {declineTarget && (
        <ConfirmDialog
          open
          title={ui('myCompaniesInvitationDeclineTitle', { company: declineTarget.clientName })}
          description={ui('myCompaniesInvitationDeclineDescription')}
          confirmLabel={ui('myCompaniesInvitationDecline')}
          variant="destructive"
          loading={answering?.answer === 'decline'}
          onOpenChange={(open) => { if (!open && !answering) setDeclineTarget(null); }}
          onConfirm={handleDeclineConfirmed}
          data-testid="ConfirmDialog__my-companies-decline" />
      )}

      {renameTarget && (
        <ConfirmDialog
          open
          title={ui('myCompaniesRenameTitle')}
          description={ui('myCompaniesRenameDescription', { company: renameTarget.env.clientName })}
          confirmLabel={ui('myCompaniesRenameConfirm')}
          loading={renaming}
          confirmDisabled={!canSubmitRename}
          onOpenChange={(open) => { if (!open && !renaming) setRenameTarget(null); }}
          onConfirm={handleRenameConfirmed}
          data-testid="ConfirmDialog__my-companies-rename"
        >
          <div className="space-y-2">
            <Label htmlFor="my-companies-rename-input" data-testid="Label__my-companies-rename">
              {ui('myCompaniesRenameLabel')}
            </Label>
            <Input
              id="my-companies-rename-input"
              autoFocus
              value={renameTarget.name}
              maxLength={MAX_COMPANY_NAME_LENGTH}
              disabled={renaming}
              onChange={(event) => setRenameTarget((current) => current && { ...current, name: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleRenameConfirmed();
                }
              }}
              data-testid="my-companies-rename-input" />
          </div>
        </ConfirmDialog>
      )}

      {leaveTarget && (
        <ConfirmDialog
          open
          title={ui('myCompaniesLeaveTitle', { company: leaveTarget.clientName })}
          description={ui(leaveTarget.clientId === currentClientId
            ? 'myCompaniesLeaveDescriptionCurrent'
            : 'myCompaniesLeaveDescription')}
          confirmLabel={ui('myCompaniesLeave')}
          variant="destructive"
          loading={leaving}
          onOpenChange={(open) => { if (!open && !leaving) setLeaveTarget(null); }}
          onConfirm={handleLeaveConfirmed}
          data-testid="ConfirmDialog__my-companies-leave" />
      )}
    </div>
  );
}
