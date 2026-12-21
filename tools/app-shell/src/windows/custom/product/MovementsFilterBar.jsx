import { DateRangePopover } from '@/components/ui/date-range-popover.jsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MOVEMENTS_EXTRA_PRESETS } from './productMovements';

// The same pill as the "Summary / Warehouses" switch of the side panel (`ProductSidebar`): a `muted`
// track, the selected option on `card` with a soft shadow and a dark label.
const SEGMENT_TRACK = { background: 'hsl(var(--muted))' };
const SEGMENT_ACTIVE = { background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', fontWeight: 500 };
const SEGMENT_IDLE = { color: 'hsl(var(--foreground))', fontWeight: 400 };

const DIRECTION_OPTIONS = [['all', 'all'], ['in', 'productMovementsIn'], ['out', 'productMovementsOut']];

/** One segment of the direction toggle. */
function DirectionButton({ active, label, onSelect }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={`h-8 rounded-lg px-3 text-sm transition-all${active ? ' shadow-sm' : ''}`}
      style={active ? SEGMENT_ACTIVE : SEGMENT_IDLE}
    >
      {label}
    </button>
  );
}

/**
 * Direction toggle, period picker and (optionally) warehouse select above a list of stock movements.
 * Shared by the product's Movements tab and the Stock report's drill (ETP-6711), so both filter the same way.
 * The warehouse select shows only when `warehouses` is given: the drill has no use for it. `bordered` draws a box around the direction
 * toggle (the drill's choice; the product tab keeps its borderless pill).
 */
export function MovementsFilterBar({ ui, direction, onDirectionChange, dateRange, onDateRangeChange, warehouseId = null, onWarehouseChange, warehouses = null, bordered = false }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label={ui('productMovementsDirection')} className={`inline-flex h-10 items-center gap-1 rounded-xl p-1${bordered ? ' border border-border' : ''}`} style={SEGMENT_TRACK} data-testid="product-movements-direction">
        {DIRECTION_OPTIONS.map(([value, labelKey]) => (
          <DirectionButton
            key={value}
            active={direction === value}
            label={ui(labelKey)}
            onSelect={() => onDirectionChange(value)}
            data-testid="DirectionButton__763719" />
        ))}
      </div>
      <DateRangePopover
        value={dateRange}
        onChange={onDateRangeChange}
        extraPresets={MOVEMENTS_EXTRA_PRESETS}
        data-testid="DateRangePopover__763719" />
      {warehouses && (
        <Select
          value={warehouseId ?? 'all'}
          onValueChange={(value) => onWarehouseChange(value === 'all' ? null : value)}
          data-testid="Select__763719">
          <SelectTrigger className="w-[200px]" aria-label={ui('productMovementsWarehouse')} data-testid="product-movements-warehouse">
            <SelectValue data-testid="SelectValue__763719" />
          </SelectTrigger>
          <SelectContent data-testid="SelectContent__763719">
            <SelectItem value="all" data-testid="SelectItem__763719">{ui('productMovementsAllWarehouses')}</SelectItem>
            {warehouses.map((w) => <SelectItem key={w.id} value={w.id} data-testid="SelectItem__763719">{w.name}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
