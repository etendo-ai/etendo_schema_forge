import React, { useContext, useId, useLayoutEffect, useRef } from 'react';
import { RecordToolbarContext, BadgeScopeContext, HIDDEN_ITEM_STYLE } from './RecordToolbarContext.js';

function RegisteredItem({ ctx, type, id, descriptor, children }) {
  const elementRef = useRef(null);
  const descriptorRef = useRef(descriptor);
  // Latest handler/label without re-registering: the kebab reads the ref when it renders.
  descriptorRef.current = descriptor;
  const { registerItem, unregisterItem } = ctx;
  useLayoutEffect(() => {
    registerItem(id, { type, elementRef, descriptorRef });
    return () => unregisterItem(id);
  }, [id, type, registerItem, unregisterItem]);

  const hidden = type === 'action' ? ctx.hiddenActions.has(id) : ctx.hiddenBadges.has(id);
  const dataAttr = type === 'action' ? { 'data-rt-action': id } : { 'data-rt-badge': id };
  return (
    <span
      ref={elementRef}
      {...dataAttr}
      className="inline-flex shrink-0 items-center"
      style={hidden ? HIDDEN_ITEM_STYLE : undefined}
      aria-hidden={hidden ? 'true' : undefined}
      // React 18 only emits `inert` as a string attribute.
      inert={hidden ? '' : undefined}
    >
      {children}
    </span>
  );
}

/**
 * One action trigger of the record toolbar's right group (ETP-5612). Wrap the BUTTON only — never
 * the component that hosts its modal: an overflowed trigger stays mounted (hidden), so whatever it
 * opens keeps working, and the kebab entry calls the very same `onSelect`.
 *
 * Outside an opted-in toolbar (`window.recordToolbarOverflow`) this renders `children` unchanged —
 * no extra node — so shared components keep their exact markup in every other window.
 *
 * Props: id (stable per action), kind ('primary' never moves | 'secondary' may move into ⋮ |
 * 'indicator' never moves and is not counted), label (kebab text, already translated), icon
 * (component), onSelect, disabled, title (disabled reason), destructive.
 */
export function ToolbarAction({ id, kind = 'secondary', label, icon, onSelect, disabled = false, title, destructive = false, children }) {
  const ctx = useContext(RecordToolbarContext);
  if (!ctx) return children;
  return (
    <RegisteredItem
      ctx={ctx}
      type="action"
      id={id}
      descriptor={{ id, kind, label, icon, onSelect, disabled, title, destructive }}
      data-testid="RegisteredItem__toolbarAction">
      {children}
    </RegisteredItem>
  );
}

/**
 * One status badge of the record toolbar's left group (ETP-5612). DocumentStatusPill wraps itself
 * automatically; use this only for a badge that is not a DocumentStatusPill. Pass-through outside
 * the left group of an opted-in toolbar.
 */
export function ToolbarBadge({ children }) {
  const ctx = useContext(RecordToolbarContext);
  const inBadgeGroup = useContext(BadgeScopeContext);
  const id = useId();
  if (!ctx || !inBadgeGroup) return children;
  return (
    <RegisteredItem
      ctx={ctx}
      type="badge"
      id={id}
      descriptor={{ id, render: () => children }}
      data-testid="RegisteredItem__toolbarBadge">
      {children}
    </RegisteredItem>
  );
}
