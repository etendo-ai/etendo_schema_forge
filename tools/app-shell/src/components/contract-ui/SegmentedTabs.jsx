/**
 * Figma segmented control: a 40px muted group of 32px tabs, the active one raised on a card.
 * Shared by the list toolbar's subset tabs (ListView) and custom windows' top bars (ETP-5736).
 * Presentational only: the caller owns the active index and translates labels and `ariaLabel`.
 * Must not import icons — custom-window tests mock `@phosphor-icons/react` with a narrow icon set.
 *
 * @param {object} props
 * Optional per-item counter (ETP-6049): `count` (a number) renders a small badge after the label;
 * `countLabel` is its accessible text (already translated, e.g. "12 documents"). An item without
 * `count` renders exactly as before, and so does `count: null` (e.g. while the number loads).
 *
 * ETP-6594 (all optional, existing callers unchanged): item `disabled` and `ariaLabel`; `toggle` marks each button
 * with `aria-pressed` (a pressed-button group, e.g. date shortcuts; `active=-1` = none pressed); `fill` stretches
 * the group to its container with equal buttons; `columns` (2 or 3) lays the buttons out on a grid and lets long
 * labels wrap (the 18rem report panel).
 *
 * @param {Array<{key:string, label:string, testId:string, count?:number|null, countLabel?:string, countTestId?:string, disabled?:boolean, ariaLabel?:string}>} props.items
 * @param {number} props.active index of the active item
 * @param {(index:number)=>void} props.onChange
 * @param {string} [props.ariaLabel] accessible name of the group (already translated)
 * @param {string} [props.ariaLabelledby] id of an element naming the group, instead of `ariaLabel`
 * @param {boolean} [props.toggle]
 * @param {boolean} [props.fill]
 * @param {2|3} [props.columns]
 * @param {string} [props.testId]
 */
// Static class map: a template `grid-cols-${n}` would be purged by Tailwind.
const GRID_COLUMNS = { 2: 'grid grid-cols-2', 3: 'grid grid-cols-3' };

export default function SegmentedTabs({ items, active, onChange, ariaLabel, ariaLabelledby, toggle = false, fill = false, columns, testId }) {
  const grid = GRID_COLUMNS[columns];
  let layout = 'inline-flex items-center h-10';
  if (grid) layout = `${grid} w-full`;
  else if (fill) layout = 'flex items-center w-full h-10';
  return (
    <div role="group" aria-label={ariaLabel} aria-labelledby={ariaLabelledby} data-testid={testId} className={`${layout} gap-1 rounded-xl bg-[hsl(var(--muted))] p-1`}>
      {items.map((item, i) => (
        <button
          key={item.key}
          type="button"
          onClick={() => onChange(i)}
          disabled={item.disabled}
          aria-pressed={toggle ? active === i : undefined}
          aria-label={item.ariaLabel}
          data-testid={item.testId}
          className={[
            'font-medium text-[hsl(var(--foreground))] rounded-lg transition-all disabled:cursor-not-allowed disabled:opacity-50',
            grid ? 'min-h-8 px-2 py-1 text-xs leading-4 whitespace-normal' : 'h-8 px-3 text-sm leading-6 whitespace-nowrap',
            fill && !grid ? 'flex-1' : '',
            active === i
              ? 'bg-card shadow-sm'
              : 'bg-[hsl(var(--muted))] enabled:hover:brightness-95',
          ].join(' ')}
        >
          {item.label}
          {item.count != null && (
            <>
              {/* The badge is decorative; screen readers get `countLabel` (or the bare number)
                  as visually hidden text, so the tab reads e.g. "Pendientes, 12 documentos". */}
              <span
                aria-hidden="true"
                className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-md border border-[hsl(var(--border-control))] px-1.5 text-xs font-medium leading-5 tabular-nums text-muted-foreground"
                data-testid={item.countTestId}
              >
                {item.count}
              </span>
              <span className="sr-only">{`, ${item.countLabel ?? item.count}`}</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}
