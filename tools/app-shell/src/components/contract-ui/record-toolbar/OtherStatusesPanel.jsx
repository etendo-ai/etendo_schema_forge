import React, { useState } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';
import { useUI } from '@/i18n';
import { BadgeScopeContext } from './RecordToolbarContext.js';

// Figma "+N" badge: 28px pill, 4px 8px padding, 2px gap, #F3F5F9 fill, 14px Plus #81848F, label #40465C.
export const PLUS_PILL_CLS = 'inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full bg-[#F3F5F9] px-2 py-1 text-sm leading-5 text-[#40465C]';

// Same layered shadow as the ⋮ kebab panel (DetailMoreActionsMenu) — Figma uses it for both.
export const FLOATING_PANEL_SHADOW = '0px 0px 0px 1px hsl(var(--foreground) / 0.1), 0px 24px 48px hsl(var(--foreground) / 0.03), 0px 10px 18px hsl(var(--foreground) / 0.03), 0px 5px 8px hsl(var(--foreground) / 0.04), 0px 2px 4px hsl(var(--foreground) / 0.04)';

function PlusPillContent({ count }) {
  return (
    <>
      <PlusIcon size={14} color="#81848F" aria-hidden="true" data-testid="PlusIcon__otherStatuses" />
      <span>{count}</span>
    </>
  );
}

/** Invisible width probe of the "+N" pill (measured by useRecordToolbarLayout). */
export function PlusPillProbe({ count }) {
  return (
    <span data-rt-plus-probe="" aria-hidden="true" className={`${PLUS_PILL_CLS} invisible pointer-events-none absolute left-0 top-0`}>
      <PlusPillContent count={count} data-testid="PlusPillContent__probe" />
    </span>
  );
}

/**
 * "+N" pill of the record toolbar's badge group and its "Other statuses" panel (ETP-5612, Figma
 * "Hover Otros estados"). The panel is information, not an action: it opens on hover or keyboard
 * focus of the pill, closes on pointer leave, blur or Escape, and nothing in it is selectable —
 * the WAI-ARIA tooltip pattern, hence Radix Tooltip (not Popover, which is a click-opened dialog).
 *
 * `badges` are the collapsed badge descriptors; each row re-renders the badge's own element
 * outside the badge scope, so it keeps its look and never registers as a toolbar badge again.
 */
export default function OtherStatusesPanel({ badges }) {
  const ui = useUI();
  const count = badges.length;
  // Controlled so a click keeps the panel open (Radix closes a tooltip on trigger pointer-down,
  // which made the pill look dead when clicked). Hover/focus still open it, leave/blur/Esc close it.
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider data-testid="TooltipProvider__otherStatuses">
      <Tooltip open={open} onOpenChange={setOpen} delayDuration={0} disableHoverableContent data-testid="Tooltip__otherStatuses">
        <TooltipTrigger asChild data-testid="TooltipTrigger__otherStatuses">
          <button
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setOpen(true)}
            data-rt-plus=""
            className={`${PLUS_PILL_CLS} cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
            aria-label={ui('moreStatusesCount', { count })}
            data-testid="record-toolbar-more-statuses"
          >
            <PlusPillContent count={count} data-testid="PlusPillContent__otherStatuses" />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="bottom"
          align="start"
          className="flex w-auto min-w-[158px] select-none flex-col gap-2 rounded-lg bg-card px-0 py-2 text-foreground"
          style={{ boxShadow: FLOATING_PANEL_SHADOW }}
          data-testid="record-toolbar-other-statuses"
        >
          <div className="px-4 py-1 text-xs leading-6 tracking-[-0.005em] text-[#6B7280]">{ui('otherStatuses')}</div>
          <BadgeScopeContext.Provider value={false}>
            {badges.map((badge, index) => (
              <div
                key={badge.id}
                className="flex h-9 items-center px-2 py-1"
                data-testid={`record-toolbar-other-statuses-item-${index}`}
              >
                {badge.render()}
              </div>
            ))}
          </BadgeScopeContext.Provider>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
