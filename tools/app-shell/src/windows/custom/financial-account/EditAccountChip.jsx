import { CheckIcon } from '@phosphor-icons/react';

/**
 * Figma «Badge» (size sm, ETP-6516) for the «Editar cuenta» modal: 24px tall, padding 4/8, gap 2,
 * Inter 12/16 regular. Colours come from the StatusTag palette variables (`--status-*`), so they
 * follow dark mode.
 *
 * Measured in the Figma frames 2971-11337 / 3685-21081:
 *   Gray   (header Banco/EUR, style Rounded = radius/md)  fill #F3F5F9, text #40465C
 *   Green  (Conectada, style Pill + Check icon)           fill #EEFBF4, text #17663A  = `success`
 *   Orange (Sin conectar, style Pill)                     fill #FFF2EE, text #B82E00
 * Gray and Orange are the core's `gray` / `peach` StatusTag tones (`--status-gray-*`, `--status-peach-*`).
 */
const TONE_CLASSES = {
  gray: 'bg-[var(--status-gray-bg)] text-[var(--status-gray-fg)]',
  orange: 'bg-[var(--status-peach-bg)] text-[var(--status-peach-fg)]',
  green: 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]',
};

/**
 * @param {{ tone: 'gray'|'orange'|'green', shape?: 'rounded'|'pill', check?: boolean,
 *   testId: string, children: import('react').ReactNode }} props
 */
export function EditAccountChip({ tone, shape = 'pill', check = false, testId, children }) {
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center gap-0.5 px-2 py-1 text-xs font-normal leading-4 tracking-[-0.005em] whitespace-nowrap ${shape === 'pill' ? 'rounded-full' : 'rounded-md'} ${TONE_CLASSES[tone]}`}
      data-testid={testId}>
      {check ? <CheckIcon className="h-3.5 w-3.5 shrink-0" data-testid="EditAccountChipCheck__73027d" /> : null}
      {children}
    </span>
  );
}
