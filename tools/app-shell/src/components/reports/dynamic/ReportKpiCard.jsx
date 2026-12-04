import { InfoIcon } from '@phosphor-icons/react';
import { Card, CardContent } from '@/components/ui/card';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

// An inset bar on the card's leading edge: good news / bad news.
const TONE_CLASS = {
  positive: 'shadow-[inset_3px_0_0_hsl(var(--accent-highlight))]',
  negative: 'shadow-[inset_3px_0_0_hsl(var(--destructive))]',
};

/**
 * ETP-6594: one headline figure of a report (P&L, Stock) on the shared `ui/card`. `hint` adds an info tooltip after the
 * label (its button is `${testId}Info`); `children` is the footer (trend pill, "vs …", a link); `tone` paints the bar.
 * Test ids: the card is `testId`, the value `${testId}Value`.
 */
export default function ReportKpiCard({ testId, label, hint, value, tone, children }) {
  return (
    <Card className={cn('min-w-0 shadow-none', TONE_CLASS[tone])} data-testid={testId}>
      <CardContent className="flex flex-col gap-1 p-4">
        <span className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
          {label}
          {hint && (
            <TooltipProvider>
              <Tooltip delayDuration={200}>
                <TooltipTrigger asChild>
                  <button type="button" className="rounded-full hover:text-foreground focus-visible:outline focus-visible:outline-2" aria-label={hint} data-testid={`${testId}Info`}>
                    <InfoIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs font-normal">{hint}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </span>
        <span className="text-xl sm:text-2xl font-semibold tabular-nums whitespace-nowrap" data-testid={`${testId}Value`}>{value}</span>
        {children}
      </CardContent>
    </Card>
  );
}
