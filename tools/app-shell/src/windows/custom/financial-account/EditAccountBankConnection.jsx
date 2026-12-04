import { ArrowsClockwiseIcon, BankIcon, InfoIcon, WarningIcon } from '@phosphor-icons/react';
import { DateInput } from '@/components/forms/fields';
import { LastSyncLabel } from '@/components/financial-accounts/LastSyncLabel.jsx';
import { BankSyncIcon } from '@/components/financial-accounts/BankSyncIcon.jsx';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { BankImportSettingsFields } from './BankImportSettingsFields.jsx';
import { LegacyBankImportSettings } from './LegacyBankImportSettings.jsx';
import { BankSyncBanner } from './BankSyncBanner.jsx';
import { EditAccountChip } from './EditAccountChip.jsx';

/**
 * Background/foreground tokens for the two banners inside the bank connection panel. Spelled out as
 * whole class strings rather than composed at runtime: Tailwind's scanner only sees literals, so a
 * `bg-[var(--status-${tone}-bg)]` template would produce no CSS at all.
 */
export const BANNER_TONE_CLASSES = {
  warning: { bg: 'bg-[var(--status-warning-bg)]', fg: 'text-[var(--status-warning-fg)]' },
  info: { bg: 'bg-[var(--status-info-bg)]', fg: 'text-[var(--status-info-fg)]' },
};

// ETP-6516 (Figma «Editar Cuenta»): the connect / reconnect call to action is an outline button, the
// same family as the sync button below; the old solid dark pill is gone from this block.
const OUTLINE_BTN = 'inline-flex shrink-0 items-center gap-2 rounded-lg border border-[hsl(var(--border-control))] bg-card px-3 py-1.5 text-sm font-medium text-[hsl(var(--foreground))] shadow-[0_1px_2px_hsl(var(--foreground) / 0.05)] hover:bg-[hsl(var(--muted))] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-card';

// ETP-6154 — while fetching the button must read BUSY, not merely disabled: info-tinted, full
// opacity, a progress cursor, the bobbing icon and "Trayendo extractos…". Two whole class strings rather
// than overrides, so no two utilities compete for the same property.
const SYNC_BTN_BASE = 'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium shadow-[0_1px_2px_hsl(var(--foreground) / 0.05)]';
const SYNC_BTN_IDLE = `${SYNC_BTN_BASE} border-[hsl(var(--border-control))] bg-card text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] disabled:opacity-50`;
const SYNC_BTN_SYNCING = `${SYNC_BTN_BASE} border-status-info-border bg-status-info text-status-info-foreground cursor-progress`;

/**
 * Status chip beside the auto-sync subtitle, in four states: connected (green with a check, per
 * Figma), deactivated and linked-but-not-live (gray), never connected («Sin conectar», orange).
 * Wording is picked through a plain if-chain: inline it was a nested ternary (Sonar S3358).
 */
export function BankConnectionStatusBadge({ ui, connected, deactivated, hasBankLink }) {
  let label;
  let tone = 'orange';
  if (connected) {
    label = ui('financeAccountsBankConnectionStatusConnected');
    tone = 'green';
  } else if (deactivated) {
    label = ui('financeAccountsBankConnectionStatusDeactivated');
    tone = 'gray';
  } else {
    label = ui('financeAccountsBankConnectionStatusDisconnected');
    if (hasBankLink) tone = 'gray';
  }
  return (
    <EditAccountChip tone={tone} check={connected} testId="edit-account-connection-status-badge" data-testid="EditAccountChip__status">
      {label}
    </EditAccountChip>
  );
}

/**
 * "Sincronizar movimientos bancarios" in the bank connection title row.
 *
 * ETP-6154: disabled, with its icon bobbing, while a fetch of this account runs — `bankConnection.syncing`
 * is the window's shared bank-sync state, so a sync started from the list row or the statements
 * tab counts too. The tooltip trigger is a wrapper span because a disabled button fires no pointer
 * events, which would hide the "in progress" tooltip exactly when it matters.
 */
export function BankSyncButton({ ui, bankConnection, busy }) {
  const { syncing } = bankConnection;
  const tooltip = ui(syncing ? 'financeAccountsBankSyncInProgress' : 'financeAccountsBankSyncTooltip');
  return (
    <TooltipProvider data-testid="TooltipProvider__73027d">
      <Tooltip delayDuration={0} data-testid="Tooltip__73027d">
        <TooltipTrigger asChild data-testid="TooltipTrigger__73027d">
          <span className="inline-flex shrink-0" data-testid="bank-connection-edit-sync-wrap">
            <button
              type="button"
              disabled={busy || syncing || !bankConnection.connected}
              aria-busy={syncing}
              onClick={bankConnection.handleSync}
              data-testid="bank-connection-edit-sync"
              className={syncing ? SYNC_BTN_SYNCING : SYNC_BTN_IDLE}
            >
              <BankSyncIcon
                spinning={syncing}
                className={syncing ? 'h-4 w-4' : 'h-4 w-4 text-[hsl(var(--text-disabled))]'}
                data-testid="bank-connection-edit-sync-icon" />
              {ui(syncing ? 'financeAccountsBankSyncBadge' : 'financeAccountsMenuSyncNow')}
            </button>
          </span>
        </TooltipTrigger>
        <TooltipContent data-testid="TooltipContent__73027d">{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Sub line of the title row: «<banco> · Última sincronización: hace 3 días» (only while connected and
 * not syncing — ETP-6154: the age is about to change and the banner already says what is happening)
 * or, for an account that was never connected, the auto-sync subtitle. The status chip always closes it.
 */
function ConnectionSubline({ ui, bankConnection, connected, deactivated, hasBankLink }) {
  const providerName = bankConnection.status?.providerName;
  const showLastSync = connected && !bankConnection.syncing;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
      {hasBankLink ? null : (
        <span className="text-xs text-[hsl(var(--muted-foreground))]">{ui('financeAccountsBankConnectionAutoSyncSubtitle')}</span>
      )}
      {hasBankLink && providerName ? (
        <span className="font-medium text-[hsl(var(--foreground))]" data-testid="edit-account-connection-provider">{providerName}</span>
      ) : null}
      {hasBankLink && providerName && showLastSync ? <span aria-hidden="true">·</span> : null}
      {showLastSync ? (
        <LastSyncLabel
          date={bankConnection.status?.lastSyncDate}
          prefixKey="financeAccountsEditLastSyncAgo"
          className="text-xs text-[hsl(var(--muted-foreground))]"
          data-testid="bank-connection-last-sync"
        />
      ) : null}
      <BankConnectionStatusBadge
        ui={ui}
        connected={connected}
        deactivated={deactivated}
        hasBankLink={hasBankLink}
        data-testid="BankConnectionStatusBadge__73027d" />
    </div>
  );
}

/** The call to action on the right of the title row; at most one of the three is ever rendered. */
function ConnectionAction({
  ui, bankConnection, busy, onConnect, onReconnect, connectEligible, hasBankLink, deactivated, panelVisible,
}) {
  if (!hasBankLink) {
    return (
      <button
        type="button"
        onClick={onConnect}
        disabled={!connectEligible}
        data-testid="edit-account-connect-bank"
        className={OUTLINE_BTN}
      >
        <BankIcon className="h-4 w-4 text-[hsl(var(--text-disabled))]" data-testid="Bank__73027d" />
        {ui('financeAccountsMenuConnect')}
      </button>
    );
  }
  if (deactivated) {
    return (
      <button
        type="button"
        onClick={onReconnect}
        disabled={busy}
        data-testid="edit-account-reconnect-bank"
        className={OUTLINE_BTN}
      >
        <ArrowsClockwiseIcon className="h-4 w-4 text-[hsl(var(--text-disabled))]" data-testid="ReconnectIcon__73027d" />
        {ui('financeAccountsBankConnectionReconnect')}
      </button>
    );
  }
  return panelVisible ? (
    <BankSyncButton ui={ui} bankConnection={bankConnection} busy={busy} data-testid="BankSyncButton__73027d" />
  ) : null;
}

/**
 * Bank connection block, in one of three states (ETP-4764), restyled to the Figma «Editar Cuenta»
 * frames (ETP-6516) with no change of behaviour:
 *
 * - **connected** — title row (name + «<banco> · última sincronización» + chip, sync button on the
 *   right) over the gray card with the import settings and the re-auth notice.
 * - **deactivated** (soft-disconnected) — the same title row with the «Reconectar» call to action. The
 *   account still holds its bank link, so offering a from-scratch «Conectar banco» here would create a
 *   second connection and orphan the existing one.
 * - **unconnected** — a gray card with the «Conectar banco» button, enabled only when the account's
 *   country makes it eligible (ETP-4896, see `saltEdgeEligibility.js`); otherwise it is disabled and
 *   the reason is spelled out inside the card, since this is the one surface where the Country field
 *   that causes it is on screen.
 */
export function BankConnectionSection({
  ui, bankConnection, busy, reauthMessage, reauthTone, onConnect, onReconnect, connectEligible,
}) {
  // All three states come from the connection hook's live view, never from the account record the
  // modal was opened with — reconnecting from inside the modal changes the state under it.
  const connected = bankConnection.connected;
  const deactivated = !connected && bankConnection.reconnectable;
  const hasBankLink = bankConnection.hasBankLink;
  // The panel also covers the "linked but not live" case (status still says disconnected, or its
  // fetch failed): it renders with the sync button disabled rather than vanishing, so the import
  // settings stay reachable. Only the explicitly deactivated state replaces it with «Reconectar».
  const panelVisible = hasBankLink && !deactivated && !bankConnection.loading;
  return (
    <div className="flex flex-col gap-3" data-testid="edit-account-connection-section">
      <div
        className={`flex items-start justify-between gap-3 ${hasBankLink ? '' : 'rounded-lg bg-[hsl(var(--muted))] px-4 py-3'}`}
        data-testid="edit-account-connection-header">
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-5 text-[hsl(var(--foreground))]">{ui('financeAccountsEditConnectionSection')}</p>
          <ConnectionSubline
            ui={ui}
            bankConnection={bankConnection}
            connected={connected}
            deactivated={deactivated}
            hasBankLink={hasBankLink}
            data-testid="ConnectionSubline__73027d" />
          {/* ETP-4896: the reason the button is disabled. Spelled out only here — the list row and
              the row kebab hide their connect affordance outright, since neither has room to
              explain it, and this is the surface where the Country field that decides it is visible. */}
          {!hasBankLink && !connectEligible ? (
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]" data-testid="edit-account-connect-country-hint">
              {ui('financeAccountsBankConnectionSpainOnly')}
            </p>
          ) : null}
        </div>
        <ConnectionAction
          ui={ui}
          bankConnection={bankConnection}
          busy={busy}
          onConnect={onConnect}
          onReconnect={onReconnect}
          connectEligible={connectEligible}
          hasBankLink={hasBankLink}
          deactivated={deactivated}
          panelVisible={panelVisible}
          data-testid="ConnectionAction__73027d" />
      </div>
      {hasBankLink && bankConnection.loading ? (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{ui('financeAccountsBankConnectionLoading')}</p>
      ) : null}
      {deactivated && !bankConnection.loading ? (
        <p className="text-xs text-[hsl(var(--muted-foreground))]" data-testid="edit-account-deactivated-hint">
          {ui('financeAccountsBankConnectionDeactivatedHint')}
        </p>
      ) : null}
      {panelVisible ? (
        <BankConnectionPanel
          ui={ui}
          bankConnection={bankConnection}
          busy={busy}
          reauthMessage={reauthMessage}
          reauthTone={reauthTone}
          data-testid="BankConnectionPanel__73027d" />
      ) : null}
    </div>
  );
}

/** Import settings of the connection: «Importar desde/hasta» + grouping, in the gray card. */
function ImportSettings({ ui, bankConnection }) {
  if (!bankConnection.importSettingsEnabled) {
    return (
      <LegacyBankImportSettings
        bankConnection={bankConnection}
        warningTone={BANNER_TONE_CLASSES.warning}
        data-testid="LegacyBankImportSettings__73027d" />
    );
  }
  // ETP-6151 — date + grouping come from the component the connect flow's account picker also
  // renders, so both ask for them in the same words. "Importar hasta" is edit-only and sits between
  // them, as it always has. The range error rides in the `footer` slot so it still reads right under
  // the dates; the ETP-5181 fetch-interval notice follows it, with the re-authorization banner below.
  return (
    <BankImportSettingsFields
      importFromDate={bankConnection.form.importFromDate}
      statementGrouping={bankConnection.form.statementGrouping}
      onChange={(patch) => bankConnection.setForm((f) => ({ ...f, ...patch }))}
      maxFetchInterval={bankConnection.status?.maxFetchInterval}
      showRequiredErrors={bankConnection.settingsDirty}
      testIdPrefix="bank-connection"
      gridClassName="sm:grid-cols-3"
      footer={bankConnection.rangeInvalid ? (
        // ETP-5104. The error belongs to the PAIR of dates, so it sits under the whole grid.
        <p className="text-xs text-destructive" data-testid="bank-connection-import-range-error">
          {ui('financeAccountsBankConnectionImportRangeInvalid')}
        </p>
      ) : null}
      data-testid="BankImportSettingsFields__73027d">
      <DateInput
        label={ui('financeAccountsBankConnectionImportTo')}
        name="bank-connection-import-to"
        value={bankConnection.form.importToDate || ''}
        onChange={(v) => bankConnection.setForm((f) => ({ ...f, importToDate: v }))}
        data-testid="DateInput__73027d" />
    </BankImportSettingsFields>
  );
}

/**
 * Re-authorization notice. Amber only inside the last week before the consent lapses (see
 * `buildReauthTone`); informational blue for the ~83 days before that, so the notices above and
 * below are never both shouting and the amber one means something when it appears.
 */
function ReauthNotice({ ui, bankConnection, busy, reauthMessage, reauthTone }) {
  if (!reauthMessage) return null;
  const toneClasses = BANNER_TONE_CLASSES[reauthTone] ?? BANNER_TONE_CLASSES.info;
  // `AlertTriangle` on a blue banner reads as a mismatch — same call BlockingBpBanner.jsx made when
  // product moved the credit-limit notice to info: the icon follows the tone, not the component.
  const ReauthIcon = reauthTone === 'warning' ? WarningIcon : InfoIcon;
  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-3 ${toneClasses.bg}`}
      data-testid="bank-connection-edit-reauth-banner"
      data-tone={reauthTone}
    >
      <span className={`flex items-center gap-2 text-sm font-medium ${toneClasses.fg}`}>
        {/* Tone-neutral testid: this slot is an AlertTriangle or an Info depending on urgency,
            so naming it after either one would go stale on the other. */}
        <ReauthIcon
          className={`h-4 w-4 shrink-0 ${toneClasses.fg}`}
          data-testid="bank-connection-edit-reauth-icon" />
        {reauthMessage}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={bankConnection.handleReconnect}
        data-testid="bank-connection-edit-reauth-link"
        className={`shrink-0 text-sm font-medium underline disabled:opacity-50 ${toneClasses.fg}`}
      >
        {ui('financeAccountsBankConnectionReauth')}
      </button>
    </div>
  );
}

/** The gray card under the title row: sync banner, import settings and the re-auth notice. */
export function BankConnectionPanel({ ui, bankConnection, busy, reauthMessage, reauthTone = 'info' }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-[hsl(var(--muted))] p-3" data-testid="bank-connection-panel">
      {/* ETP-6154 — the list's banner sits behind this modal's overlay, so the panel shows its
          own, scoped to this account. */}
      <BankSyncBanner
        accounts={bankConnection.syncingAccounts}
        data-testid="bank-connection-edit-sync-banner" />
      <ImportSettings ui={ui} bankConnection={bankConnection} data-testid="ImportSettings__73027d" />
      <ReauthNotice
        ui={ui}
        bankConnection={bankConnection}
        busy={busy}
        reauthMessage={reauthMessage}
        reauthTone={reauthTone}
        data-testid="ReauthNotice__73027d" />
    </div>
  );
}
