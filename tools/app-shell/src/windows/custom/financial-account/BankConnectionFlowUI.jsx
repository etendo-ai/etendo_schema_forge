import { useEffect, useState } from 'react';
import { CircleNotchIcon, BankIcon } from '@phosphor-icons/react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useUI } from '@/i18n';
import { usePsd2ImportSettingsFlag } from '@/hooks/usePsd2ImportSettingsFlag.js';
import {
  BankImportSettingsFields,
  defaultImportFromDate,
  importSettingsIncomplete,
} from './BankImportSettingsFields.jsx';
import { DEFAULT_STATEMENT_GROUPING } from './bankImportSettingsShared.js';
import { chunkIban } from '@/lib/validateIban.js';

/**
 * Renders the two native surfaces of the bank connect flow driven by {@code useBankConnectionFlow}:
 * a non-dismissable "waiting for bank authentication" overlay while the Salt Edge popup is open,
 * and the bank-account selection modal shown once the connection returns its accounts.
 *
 * ETP-6151 — the selection modal also asks for the import settings the link persists in the same
 * transaction: "Importar desde" (defaults to the first day of the current month) and the statement
 * grouping (starts on {@code DEFAULT_STATEMENT_GROUPING}, Classic's 1BD; required). "Vincular cuenta" is
 * enabled as soon as an account is selected (date and grouping have defaults), and `confirmSelection` receives them as its second argument.
 *
 * @param {{ flow: ReturnType<typeof import('@/hooks/useBankConnectionFlow').useBankConnectionFlow> }} props
 */
export function BankConnectionFlowUI({ flow }) {
  const ui = useUI();
  const { connecting, selection, confirmSelection, cancelSelection } = flow;

  return (
    <>
      <Dialog open={connecting} data-testid="Dialog__bankconnflow">
        <DialogContent
          // ETP-5102: the close button DialogContent always renders is hidden here on purpose.
          // This overlay is informational — the flow is cancelled by closing the Salt Edge popup,
          // which the popup.closed poll picks up. A visible X that cannot settle waitForConnection
          // reads as a broken control.
          className="max-w-sm bg-card"
          hideClose
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
          data-testid="bank-connection-connecting-overlay"
        >
          <DialogHeader data-testid="DialogHeader__bankconnflow">
            <DialogTitle className="flex items-center justify-center gap-2 text-center" data-testid="DialogTitle__bankconnflow">
              <CircleNotchIcon className="h-5 w-5 animate-spin text-[var(--status-info-fg)]" data-testid="Loader2__bankconnflow" />
              {ui('financeAccountsBankConnectionConnecting')}
            </DialogTitle>
          </DialogHeader>
          <p className="text-center text-xs text-[hsl(var(--muted-foreground))]">{ui('financeAccountsBankConnectionConnectingHint')}</p>
        </DialogContent>
      </Dialog>
      <BankConnectionAccountSelectModal
        selection={selection}
        onConfirm={confirmSelection}
        onCancel={cancelSelection}
        data-testid="BankConnectionAccountSelectModal__5f0f32" />
    </>
  );
}

/** Colour/cursor classes of an account row: linked (muted, inert), selected, or idle. */
function accountOptionStateClass(isLinked, isSelected) {
  if (isLinked) return 'cursor-not-allowed border-[hsl(var(--border-subtle))] bg-[hsl(var(--muted))] opacity-60';
  if (isSelected) return 'border-[var(--status-info-fg)] bg-[var(--status-info-bg)]';
  return 'border-[hsl(var(--border-subtle))] hover:bg-[hsl(var(--muted))]';
}

function BankConnectionAccountSelectModal({ selection, onConfirm, onCancel }) {
  const ui = useUI();
  // ETP-6151 — flag `psd2-statement-import-settings`. Off: only the account list, and "Vincular"
  // needs just an account, as before.
  const importSettingsEnabled = usePsd2ImportSettingsFlag();
  const [selected, setSelected] = useState(null);
  const [importSettings, setImportSettings] = useState(() => ({
    importFromDate: defaultImportFromDate(),
    statementGrouping: DEFAULT_STATEMENT_GROUPING,
  }));

  // The modal stays mounted between flows, so every new selection starts from a clean slate: no
  // account picked, the date back on the first of the CURRENT month (the tab may have been open
  // across a month change) and the default grouping.
  useEffect(() => {
    if (!importSettingsEnabled || !selection) return;
    setSelected(null);
    setImportSettings({ importFromDate: defaultImportFromDate(), statementGrouping: DEFAULT_STATEMENT_GROUPING });
  }, [selection, importSettingsEnabled]);

  const open = !!selection;
  const accounts = selection?.accounts ?? [];
  const providerName = selection?.providerName;
  const providerLogoUrl = selection?.providerLogoUrl;
  // ETP-6517 — accounts already linked to a financial account come back flagged `linked`; they are
  // shown but never selectable, so a duplicate financial account cannot be created from here.
  const allLinked = accounts.length > 0 && accounts.every((acc) => acc.linked);
  const selectedAccount = accounts.find((acc) => acc.saltEdgeAccountId === selected);
  const canConfirm = !!selectedAccount && !selectedAccount.linked && !(importSettingsEnabled && importSettingsIncomplete(importSettings));

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => { if (!value) onCancel?.(); }}
      data-testid="Dialog__bankconnselect">
      {/* The base DialogContent is a one-column grid whose implicit track is `auto` (min-content), so a
            long unbreakable row would widen the whole dialog; `minmax(0,1fr)` lets children shrink. */}
      <DialogContent className="bg-card grid-cols-[minmax(0,1fr)]" data-testid="bank-connection-account-select-modal">
        <DialogHeader data-testid="DialogHeader__bankconnselect">
          <DialogTitle className="flex items-center gap-2" data-testid="DialogTitle__bankconnselect">
            {providerLogoUrl ? (
              <img
                src={providerLogoUrl}
                alt=""
                className="h-6 w-6 rounded border border-[hsl(var(--border-subtle))] bg-card object-contain p-0.5"
              />
            ) : null}
            <span>
              {providerName
                ? ui('financeAccountsBankConnectionSelectTitleBank', { bank: providerName })
                : ui('financeAccountsBankConnectionSelectTitle')}
            </span>
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{ui('financeAccountsBankConnectionSelectHint')}</p>
        <div className="mt-2 flex w-full min-w-0 flex-col gap-2">
          {accounts.map((acc) => {
            const isLinked = !!acc.linked;
            const isSelected = !isLinked && selected === acc.saltEdgeAccountId;
            const compact = (v) => String(v ?? '').replace(/\s+/g, '').toUpperCase();
            // Sandbox names already embed the IBAN; only a name that adds information is shown.
            const secondaryName = acc.iban && acc.name && !compact(acc.name).includes(compact(acc.iban))
              ? acc.name : '';
            const subtitle = [secondaryName, acc.currency].filter(Boolean).join(' · ');
            const title = acc.iban ? chunkIban(acc.iban) : (acc.name || acc.saltEdgeAccountId);
            return (
              <button
                type="button"
                key={acc.saltEdgeAccountId}
                disabled={isLinked}
                aria-disabled={isLinked}
                onClick={() => { if (!isLinked) setSelected(acc.saltEdgeAccountId); }}
                data-testid={`bank-connection-account-option-${acc.saltEdgeAccountId}`}
                className={`flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-lg border p-3 text-left transition-colors ${accountOptionStateClass(isLinked, isSelected)}`}
              >
                <BankIcon
                  className="h-5 w-5 flex-none text-[hsl(var(--muted-foreground))]"
                  data-testid="Landmark__5f0f32" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[hsl(var(--foreground))]">
                    {title}
                  </span>
                  {subtitle ? (
                    <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">
                      {subtitle}
                    </span>
                  ) : null}
                  {isLinked ? (
                    <span
                      className="flex min-w-0 items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]"
                      data-testid={`bank-connection-account-linked-${acc.saltEdgeAccountId}`}
                    >
                      <span className="shrink-0 rounded bg-[hsl(var(--border-subtle))] px-1.5 py-0.5 font-medium">
                        {ui('financeAccountsBankConnectionAlreadyLinked')}
                      </span>
                      {acc.linkedAccountName ? (
                        <span
                          className="min-w-0 truncate"
                          title={acc.linkedAccountName}
                          data-testid={`bank-connection-account-linked-name-${acc.saltEdgeAccountId}`}
                        >
                          {acc.linkedAccountName}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
        {allLinked && (
          <p
            className="text-xs text-[hsl(var(--muted-foreground))]"
            data-testid="bank-connection-all-linked-hint"
          >
            {ui('financeAccountsBankConnectionAllLinked')}
          </p>
        )}
        {importSettingsEnabled && !allLinked && (
        <div className="mt-2 flex flex-col gap-3 border-t border-[hsl(var(--border-subtle))] pt-4">
          {/* Keyed by connection so a new flow also drops the "touched" state behind the required
              errors, not just the values. */}
          <BankImportSettingsFields
            key={selection?.connectionId ?? 'none'}
            importFromDate={importSettings.importFromDate}
            statementGrouping={importSettings.statementGrouping}
            onChange={(patch) => setImportSettings((s) => ({ ...s, ...patch }))}
            maxFetchInterval={selection?.maxFetchInterval}
            testIdPrefix="bank-connection-link"
            data-testid="BankImportSettingsFields__5f0f32" />
        </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            data-testid="bank-connection-account-select-cancel"
            className="rounded-lg border border-[hsl(var(--border-subtle))] px-4 py-2 text-sm font-medium text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"
          >
            {ui('cancel')}
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => (importSettingsEnabled
              ? onConfirm?.(selected, { ...importSettings })
              : onConfirm?.(selected))}
            data-testid="bank-connection-account-select-confirm"
            className="rounded-lg bg-[hsl(var(--foreground))] px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[hsl(var(--accent-highlight))] hover:text-[hsl(var(--accent-highlight-foreground))] disabled:bg-[hsl(var(--border-control))] disabled:text-primary-foreground disabled:hover:bg-[hsl(var(--border-control))] disabled:hover:text-primary-foreground"
          >
            {ui('financeAccountsBankConnectionSelectConfirm')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
