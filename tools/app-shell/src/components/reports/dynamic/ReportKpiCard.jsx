import { InfoIcon } from '@phosphor-icons/react';
import { Card, CardContent } from '@/components/ui/card';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * ETP-6594: one headline figure of a report (P&L, Stock) on the shared `ui/card`. `hint` adds an info tooltip after the
 * label (its button is `${testId}Info`); `children` is the footer (trend pill, "vs …", a link); `tone="negative"` reads the
 * value in red (a loss); any other tone keeps it neutral.
 * Test ids: the card is `testId`, the value `${testId}Value`.
 */
export default function ReportKpiCard({ testId, label, hint, value, tone, children }) {
  return (
    <Card className="min-w-0 shadow-none" data-testid={testId}>
      <CardContent className="flex flex-col gap-2 px-5 py-4" data-testid="CardContent__998ce3">
        <span className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
          {label}
          {hint && (
            <TooltipProvider>
              <Tooltip delayDuration={200} data-testid="Tooltip__998ce3">
                <TooltipTrigger asChild data-testid="TooltipTrigger__998ce3">
                  <button type="button" className="rounded-full hover:text-foreground focus-visible:outline focus-visible:outline-2" aria-label={hint} data-testid={`${testId}Info`}>
                    <InfoIcon className="w-3.5 h-3.5" aria-hidden="true" data-testid="InfoIcon__998ce3" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs font-normal" data-testid="TooltipContent__998ce3">{hint}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </span>
        <span className={cn('text-xl sm:text-2xl font-semibold tabular-nums whitespace-nowrap', tone === 'negative' && 'text-destructive')} data-testid={`${testId}Value`}>{value}</span>
        {children}
      </CardContent>
    </Card>
  );
}
