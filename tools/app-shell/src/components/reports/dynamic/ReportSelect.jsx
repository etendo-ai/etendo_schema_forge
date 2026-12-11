import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

// Radix Select forbids an item with value '' — the empty choice travels as this sentinel (same as EntityForm).
const EMPTY = '__empty__';
const isEmpty = (v) => v === '' || v == null;

/**
 * The report panels' select: the shared `ui/select` with the report conventions.
 * `options` = [{ value, label }] (a '' value is allowed); `onChange(value)` emits the plain value.
 * The trigger carries `testId`, `id` (for a `Field htmlFor`) and `data-value` (locale-free E2E assertions);
 * each item is `${testId}-option-${value || '__empty__'}`. The list sits at z-60 so it opens above a Sheet.
 */
export default function ReportSelect({ value, onChange, options, testId, id, disabled, ariaLabel, className }) {
  return (
    <Select
      value={isEmpty(value) ? EMPTY : String(value)}
      onValueChange={(v) => onChange(v === EMPTY ? '' : v)}
      disabled={disabled}
      data-testid="Select__40969a">
      <SelectTrigger id={id} aria-label={ariaLabel} className={cn('h-9', className)} data-value={value ?? ''} data-testid={testId}>
        <SelectValue data-testid="SelectValue__40969a" />
      </SelectTrigger>
      <SelectContent className="z-[60]" data-testid="SelectContent__40969a">
        {options.map((o) => {
          const v = isEmpty(o.value) ? EMPTY : String(o.value);
          return <SelectItem key={v} value={v} data-testid={`${testId}-option-${v}`}>{o.label}</SelectItem>;
        })}
      </SelectContent>
    </Select>
  );
}
