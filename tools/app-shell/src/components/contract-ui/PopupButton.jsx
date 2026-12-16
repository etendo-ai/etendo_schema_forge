import { forwardRef } from 'react';
import { useUI } from '@/i18n';
import { MODAL_STYLES } from './modal-styles.js';

/**
 * Shared pop-up buttons (ETP-6575). Design rule: app buttons are square (8px), POP-UP buttons are
 * rounded (pill, borderRadius 360). Every pop-up footer button and close icon goes through
 * `PopupButton`, so the shape, 40px height, 14/500 font, padding, colours, keyboard focus ring and
 * the disabled look live in ONE place. There is deliberately NO hover change (the Figma "PopUps"
 * buttons have none). `ActionChoiceModal` is built on it, so every pop-up matches it by construction.
 *
 * Variants: `primary` (the default: brand blue `--primary`, #325CFF, Figma Etendo AI 2026; the black
 * foreground pill came from the obsolete SaaS Etendo 2025 Figma), `brand` (alias of `primary`, kept so
 * existing callers keep working), `danger` (destructive),
 * `secondary` (cancel / back) and `close` (the corner icon). `labelOnly` makes the padding symmetric
 * (a primary with no icon on its left). `loading` behaves as disabled for the look. Disabled/loading `primary`/`brand`
 * turn light blue (#B0BEFF, `--primary-disabled`) with white text and `danger` stays light grey (Figma
 * primary-gray-disabled), no opacity; `secondary`/`close`
 * only get `cursor: not-allowed` (Figma defines no other disabled state for them). A consumer's
 * `style` is merged last (e.g. to position a close icon) but should not re-style the shape.
 */

// Inline styles cannot express :focus-visible, so the keyboard focus outline is a Tailwind utility
// (outline, not ring: Tailwind's ring is a box-shadow and an inline box-shadow would override it).
export const POPUP_FOCUS_RING_CLS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--focus-ring))]';

const FONT_FAMILY = 'Inter, sans-serif';

const primary = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  height: 40, padding: '8px 20px 8px 12px', borderRadius: 360, border: 'none',
  background: 'hsl(var(--primary))', color: 'hsl(var(--primary-foreground))',
  fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: 500, lineHeight: '24px',
  cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
};

export const POPUP_BUTTON_STYLES = Object.freeze({
  primary,
  brand: primary,
  danger: { ...primary, background: 'hsl(var(--destructive))', color: 'hsl(var(--destructive-foreground))' },
  secondary: { ...MODAL_STYLES.btnCancel, width: 'auto', padding: '8px 20px', lineHeight: '24px', whiteSpace: 'nowrap', flexShrink: 0 },
  close: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: 2, borderRadius: 360, border: 'none', background: 'transparent',
    color: 'hsl(var(--sf-icon-outline-secondary))', cursor: 'pointer', flexShrink: 0,
  },
});

const SOLID_VARIANTS = new Set(['primary', 'brand', 'danger']);

// Figma "Button / Pill / Primary / Disabled" grey fill (#D1D4DB) with white text, no opacity dimming.
// Used by `danger` while `disabled` or `loading` (primary/brand use DISABLED_PRIMARY below).
/**
 * Geometry of a `secondary` pill WITH a leading icon (Figma Etendo AI 2026): 12px left of the 20px
 * icon, 8px icon-to-label gap, 20px right of the label (the solid variants' default geometry).
 * Only the layout changes; colours, border and disabled look stay those of `secondary`.
 */
const SECONDARY_WITH_ICON = Object.freeze({
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '8px 20px 8px 12px',
});

const DISABLED_SOLID = Object.freeze({
  background: 'hsl(var(--sf-primary-gray-disabled))', color: 'hsl(var(--sf-on-primary-gray-disabled))', cursor: 'not-allowed',
});

// ETP-6721 (Figma Etendo AI 2026): a disabled primary/brand is light blue (#B0BEFF) with white text; danger stays grey.
const DISABLED_PRIMARY = Object.freeze({
  background: 'hsl(var(--primary-disabled))', color: 'hsl(var(--primary-foreground))', cursor: 'not-allowed',
});

export function popupButtonStyle(variant = 'primary', { labelOnly = false, inactive = false, withIcon = false } = {}) {
  const variantBase = POPUP_BUTTON_STYLES[variant] ?? POPUP_BUTTON_STYLES.primary;
  const base = variant === 'secondary' && withIcon ? { ...variantBase, ...SECONDARY_WITH_ICON } : variantBase;
  if (!SOLID_VARIANTS.has(variant)) return inactive ? { ...base, cursor: 'not-allowed' } : base;
  const sized = labelOnly ? { ...base, padding: '8px 20px' } : base;
  if (!inactive) return sized;
  return { ...sized, ...(variant === 'danger' ? DISABLED_SOLID : DISABLED_PRIMARY) };
}

/**
 * `icon`: optional leading icon (pass a 20px one), rendered before the label. On `secondary` it also
 * switches to the icon geometry; a text-only `secondary` keeps its symmetric `8px 20px` padding.
 */
export const PopupButton = forwardRef(function PopupButton(
  { variant = 'primary', labelOnly = false, icon = null, loading = false, disabled = false, type = 'button', className, style, children, ...rest },
  ref,
) {
  const cls = className ? `${POPUP_FOCUS_RING_CLS} ${className}` : POPUP_FOCUS_RING_CLS;
  return (
    <button
      ref={ref}
      type={type}
      disabled={loading || disabled}
      className={cls}
      style={{ ...popupButtonStyle(variant, { labelOnly, inactive: loading || disabled, withIcon: icon != null }), ...style }}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});

/** Pop-up footer row: right-aligned; whole buttons wrap to the next row when they do not fit (a pill's label never wraps). Pass `style` to change layout. */
export function PopupFooter({ style, children, ...rest }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, ...style }} {...rest}>
      {children}
    </div>
  );
}

/**
 * The pop-up corner close (Figma: 24x24 round, 20px icon, top-right). Render it INSIDE a
 * `<DialogContent hideClose>` so the shared dialog's own 16px X is not drawn, and pass the dialog's
 * existing cancel/close handler. `disabled` mirrors a busy/saving state that blocks closing.
 */
export function PopupCloseButton({ onClick, disabled = false, style, ...rest }) {
  const ui = useUI();
  return (
    <PopupButton
      variant="close"
      onClick={onClick}
      disabled={disabled}
      aria-label={ui('close')}
      style={{ position: 'absolute', top: 8, right: 8, ...style }}
      data-testid="PopupButton__7b6d04"
      {...rest}>
      {/* Inline Phosphor "X" glyph, so the close does not depend on an icon import (tests mock them). */}
      <svg width="20" height="20" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">
        <path d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z" />
      </svg>
    </PopupButton>
  );
}
