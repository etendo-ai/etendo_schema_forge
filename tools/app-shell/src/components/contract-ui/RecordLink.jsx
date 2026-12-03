import { ArrowUpRightIcon } from '@phosphor-icons/react';
import { useNavigate } from 'react-router-dom';
import { useRecordPreview } from './RecordPreviewContext.js';

/**
 * ETP-6148 — a value that opens another window's record: underlined, with the ↗ icon, the look of
 * DataTable's FK link and of the «Pago» column in Financial Account › Movimientos. `to` is the
 * route (usually from `resolveColumnLink` in fkNavigation.js). The click stops propagating, so
 * the row's own click (or a picker row's toggle) does not fire as well; `onNavigate` runs just
 * before navigating (a modal closes itself there).
 *
 * ETP-6516 — opt-in PREVIEW instead of navigation. When `onPreview` is given, or a host provides
 * `RecordPreviewContext` above, a click calls `onPreview(to)` / `open(to)` and, if that does not
 * return `false`, opens the host's preview and does NOT navigate (nor run `onNavigate`: the page the
 * link sits in stays put, so a modal around it keeps its state). Returning `false` declines and the
 * click navigates as usual. With neither, the link is exactly what it was.
 *
 * Mount it only when a route resolved: it calls `useNavigate()`, which needs a Router, and a
 * caller that renders it conditionally keeps working outside one.
 */
export function RecordLink({ to, onNavigate, onPreview, children, iconTestId = 'ArrowUpRight__record-link', 'data-testid': dataTestId = 'record-link' }) {
  const navigate = useNavigate();
  const hostPreview = useRecordPreview();
  const openPreview = onPreview ?? hostPreview?.open;
  const handleClick = (e) => {
    e.stopPropagation();
    if (openPreview && openPreview(to) !== false) return;
    onNavigate?.();
    navigate(to);
  };
  return (
    <button
      type="button"
      onClick={handleClick}
      className="inline-flex max-w-full min-w-0 items-center gap-1 text-left underline decoration-[hsl(var(--border-control))] underline-offset-4 hover:decoration-[hsl(var(--foreground))]"
      data-testid={dataTestId}
    >
      <span className="min-w-0 truncate">{children}</span>
      <ArrowUpRightIcon className="h-3 w-3 shrink-0" aria-hidden="true" data-testid={iconTestId} />
    </button>
  );
}

export default RecordLink;
