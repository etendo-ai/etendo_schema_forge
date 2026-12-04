import { MinusIcon, PlusIcon } from '@phosphor-icons/react';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/forms/fields';

const STEP_BTN = 'flex h-full w-9 shrink-0 items-center justify-center border-l border-[hsl(var(--border-subtle))] text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] disabled:opacity-50';
const NO_SPINNER = '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

/**
 * Splits a label such as «Tolerancia de fechas (días)» into its name and its trailing unit, so the
 * unit can read in muted text after the name (Figma «Editar Cuenta», ETP-6516). A label without a
 * trailing parenthesis comes back whole, with no unit.
 *
 * @param {string} label
 * @returns {{ name: string, unit: string }}
 */
export function splitUnitLabel(label) {
  const whole = String(label ?? '');
  const text = whole.trimEnd();
  const open = text.lastIndexOf('(');
  if (!text.endsWith(')') || open < 0) return { name: whole, unit: '' };
  const unit = text.slice(open);
  // The unit must be a single, innermost pair: no ')' before the closing one.
  if (unit.indexOf(')') !== unit.length - 1) return { name: whole, unit: '' };
  return { name: text.slice(0, open).trimEnd(), unit };
}

/** Next stepper value, kept inside [min, max] and free of float noise (0.1 + 0.2). */
export function nextStepValue(raw, delta, { min, max, step }) {
  const current = Number(String(raw).trim() === '' ? 0 : raw);
  const base = Number.isFinite(current) ? current : 0;
  const decimals = (String(step).split('.')[1] || '').length;
  const stepped = Number((base + delta * step).toFixed(decimals));
  return Math.min(max, Math.max(min, stepped));
}

/**
 * Small number stepper — «input − +» in one 40px box — for the reconciliation tolerances
 * (ETP-6516). The value stays the RAW string the user typed (see `useReconciliationSettings`), so the
 * box can still be emptied while editing; −/+ replace it with the stepped number. Same min/max/step as
 * the plain input it replaces; validation and the error line stay with the caller (`error`).
 *
 * @param {{
 *   label: string, value: string, onChange: (next: string) => void,
 *   min?: number, max?: number, step?: number, testId: string,
 *   decreaseLabel: string, increaseLabel: string, error?: import('react').ReactNode,
 * }} props
 */
export function ToleranceStepper({
  label, value, onChange, min = 0, max = Number.POSITIVE_INFINITY, step = 1, testId,
  decreaseLabel, increaseLabel, error = null,
}) {
  const { name, unit } = splitUnitLabel(label);
  const apply = (delta) => onChange(String(nextStepValue(value, delta, { min, max, step })));
  return (
    <Field
      label={(
        <span className="whitespace-nowrap">
          {name}
          {unit ? <span className="font-normal text-[hsl(var(--muted-foreground))]">{` ${unit}`}</span> : null}
        </span>
      )}
      className="min-w-0 flex-1"
      data-testid={`Field__${testId}`}>
      <div className="flex h-10 items-stretch overflow-hidden rounded-lg border border-[hsl(var(--border-control))] bg-card shadow-[0_1px_2px_hsl(var(--foreground) / 0.05)] focus-within:ring-1 focus-within:ring-focus-ring">
        <Input
          type="number"
          min={min}
          max={Number.isFinite(max) ? max : undefined}
          step={step}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-3 shadow-none focus-visible:ring-0 ${NO_SPINNER}`}
          data-testid={testId}
        />
        <button
          type="button"
          onClick={() => apply(-1)}
          aria-label={decreaseLabel}
          data-testid={`${testId}-decrease`}
          className={STEP_BTN}
        >
          <MinusIcon size={16} data-testid={`Minus__${testId}`} />
        </button>
        <button
          type="button"
          onClick={() => apply(1)}
          aria-label={increaseLabel}
          data-testid={`${testId}-increase`}
          className={STEP_BTN}
        >
          <PlusIcon size={16} data-testid={`Plus__${testId}`} />
        </button>
      </div>
      {error}
    </Field>
  );
}
