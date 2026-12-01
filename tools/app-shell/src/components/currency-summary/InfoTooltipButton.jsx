import { useState } from 'react';
import { InfoIcon } from '@phosphor-icons/react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

/**
 * Round (i) button whose hover tooltip explains a summary figure. Shared by the Cuentas
 * "Saldo" header and the Receipts / Payments sidebar header (ETP-5778).
 *
 * @param {object} props
 * @param {string} props.label - already-translated text: the aria-label and, unless `content` is given, the tooltip body
 * @param {string} [props.content] - tooltip body when it differs from the aria-label
 * @param {string} [props.testId='balance-info-button']
 * @param {string} [props.contentTestId='balance-info-tooltip']
 * @param {boolean} [props.openOnClick=false] - opt-in (ETP-6247): a click or tap OPENS the tooltip (controlled
 *   `open`), so it works on touch where hover does not exist. Keyboard focus and Escape keep working. Off by
 *   default: the tooltip is then the uncontrolled hover/focus one every other caller already has.
 * @param {string} [props.contentClassName='max-w-[260px]'] - width/typography classes of the tooltip body
 */
export function InfoTooltipButton({
  label,
  content,
  testId = 'balance-info-button',
  contentTestId = 'balance-info-tooltip',
  openOnClick = false,
  contentClassName = 'max-w-[260px]',
}) {
  const [open, setOpen] = useState(false);
  // Radix closes a tooltip on the trigger's pointerdown; the click then re-opens it. With the opt-in off
  // `open` / `onOpenChange` stay undefined, so Radix keeps its own uncontrolled state.
  const controlled = openOnClick ? { open, onOpenChange: setOpen } : {};
  const onClick = openOnClick
    // preventDefault is load-bearing: Radix composes this handler with its own, which skips its default
    // (close on click) when the event is default-prevented; without it the tap would close what it opens.
    ? (event) => { event.preventDefault(); setOpen(true); }
    : undefined;
  return (
    <TooltipProvider data-testid="TooltipProvider__5d6a4a">
      <Tooltip delayDuration={150} data-testid="Tooltip__5d6a4a" {...controlled}>
        <TooltipTrigger asChild data-testid="TooltipTrigger__5d6a4a">
          <button
            type="button"
            aria-label={label}
            data-testid={testId}
            onClick={onClick}
            className="flex h-6 w-6 items-center justify-center rounded-full text-[hsl(var(--text-disabled))] hover:bg-[hsl(var(--muted))]"
          >
            <InfoIcon className="h-4 w-4" data-testid="Info__5d6a4a" />
          </button>
        </TooltipTrigger>
        <TooltipContent
          className={contentClassName}
          collisionPadding={openOnClick ? 16 : undefined}
          data-testid={contentTestId}>
          {content ?? label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
