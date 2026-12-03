import { useUI } from '@/i18n';
import { isEditableStatus } from '../../lib/docStatus.js';

export default function LinesEmptyState({
  data,
  onAddLine,
  canAddLine = true,
  description,
  title,
  secondaryAction,
  margin = '24px 16px',
  padding = '32px 24px',
  appearance = 'default',
}) {
  const ui = useUI();
  const isDraft = !data?.documentStatus || isEditableStatus(data.documentStatus);
  if (!isDraft) return null;

  const primaryButton = canAddLine ? (
    <button
      type="button"
      data-testid="action-add-lines-empty-state"
      onClick={onAddLine}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        borderRadius: 8,
        padding: '6px 14px',
        fontSize: 13,
        fontWeight: 500,
        background: 'hsl(var(--foreground))',
        color: 'hsl(var(--card))',
        border: 'none',
        cursor: 'pointer',
      }}
    >
      + {ui('addLines')}
    </button>
  ) : null;

  // Opt-in `appearance="figma"` (remittance, ETP-6516): no card, no file icon, a Plus Jakarta 600 20/28
  // title, a 12/20 description in a 340px column (two lines) and the action centred on the plain tab background. The
  // default markup below is untouched, so every other window renders exactly as before.
  if (appearance === 'figma') {
    return (
      <div
        className="flex flex-col items-center justify-center px-6 py-16 text-center"
        style={{ margin }}
        data-testid="lines-empty-state"
        data-appearance="figma">
        <span data-testid="lines-empty-state-title" className="font-['Plus_Jakarta_Sans',Inter,sans-serif] text-xl font-semibold leading-7 tracking-[-0.005em] text-foreground">
          {title ?? ui('noLinesYet')}
        </span>
        <span data-testid="lines-empty-state-description" className="mb-4 w-[340px] max-w-full text-xs leading-5 tracking-[-0.005em] text-[#282833]">
          {description ?? ui('addLinesManually')}
        </span>
        {secondaryAction ? (
          <div className="flex gap-2">
            {primaryButton}
            {secondaryAction}
          </div>
        ) : primaryButton}
      </div>
    );
  }

  return (
    <div style={{
      margin,
      padding,
      background: 'var(--color-background-secondary)',
      borderRadius: 'var(--border-radius-lg)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
    }} data-testid="lines-empty-state">
      <div style={{
        width: 40,
        height: 40,
        borderRadius: 'var(--border-radius-md)',
        background: 'var(--color-background-tertiary)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 12,
      }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="hsl(var(--text-disabled))" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="13" y2="17" />
        </svg>
      </div>
      <span data-testid="lines-empty-state-title" style={{ fontSize: 14, fontWeight: 500, color: 'var(--color-text-primary)', marginBottom: 4 }}>
        {title ?? ui('noLinesYet')}
      </span>
      <span data-testid="lines-empty-state-description" style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 20 }}>
        {description ?? ui('addLinesManually')}
      </span>
      {secondaryAction ? (
        <div style={{ display: 'flex', gap: 8 }}>
          {primaryButton}
          {secondaryAction}
        </div>
      ) : primaryButton}
    </div>
  );
}
