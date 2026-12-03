import { cn } from '@/lib/utils';
import { DEFAULT_REPORT_LAYOUT } from './reportLayout.js';

/**
 * ETP-6511 — the base layout of every dynamic report. Render only: it knows nothing about reports,
 * state or data. Zones: `toolbar` (top bar), `filters` (the "Personalizar informe" panel, or null
 * for a report without one), `report` (the sheet) and `overlays` (the drill-down sheets).
 *
 * `layout` is the report's resolved opt-outs (`resolveReportLayout`): the layout drops the panel with
 * `filters: 'none'` and the drill-down sheets with `drill: false`.
 *
 * `side` comes from `REPORT_LAYOUT.filtersSide`. The DOM order stays filters → report, so keyboard
 * and screen-reader order do not change; only the visual order flips. On a phone the panel is
 * always on top.
 */
export default function DynamicReportLayout({ side = 'left', layout = DEFAULT_REPORT_LAYOUT, toolbar, filters, report, overlays, 'data-testid': testId = 'DynamicReportLayout' }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid={testId}>
      {toolbar}
      <div className={cn('flex-1 min-h-0 flex flex-col', side === 'right' ? 'md:flex-row-reverse' : 'md:flex-row')} data-testid="DynamicReportLayout__body">
        {layout.filters !== 'none' && filters}
        <main className="flex-1 min-w-0 overflow-auto p-4" data-testid="DynamicReportLayout__main">
          {report}
        </main>
      </div>
      {layout.drill && overlays}
    </div>
  );
}
