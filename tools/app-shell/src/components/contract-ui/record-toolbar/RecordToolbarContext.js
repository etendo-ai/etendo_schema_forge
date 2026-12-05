import { createContext, useContext } from 'react';

/**
 * Responsive record toolbar contexts (ETP-5612).
 *
 * `RecordToolbarContext` is provided by RecordToolbarRow ONLY when the window opted in
 * (`window.recordToolbarOverflow`). Its value:
 *   { registerItem(id, entry), unregisterItem(id), leftRef, rightRef, hiddenActions: Set,
 *     hiddenBadges: Set, overflowed / collapsedBadges: descriptor refs (page order) }
 * where `entry` is `{ type: 'action'|'badge', elementRef, descriptorRef }`.
 *
 * `BadgeScopeContext` is `true` only inside the left (badge) group, so a DocumentStatusPill
 * rendered anywhere else — the right group, a modal, the "Other statuses" panel itself — never
 * registers as a toolbar badge.
 *
 * Without the provider every consumer is a pass-through: that is what keeps every window that did
 * not opt in byte-identical.
 */
export const RecordToolbarContext = createContext(null);
export const BadgeScopeContext = createContext(false);

export function useRecordToolbar() {
  return useContext(RecordToolbarContext);
}

const EMPTY = Object.freeze([]);

/**
 * Overflowed action descriptors for the kebab, page order (read at render time, so the handler and
 * label are always the trigger's current ones); `[]` outside an opted-in toolbar.
 */
export function useRecordToolbarOverflow() {
  const refs = useContext(RecordToolbarContext)?.overflowed;
  return refs ? refs.map((ref) => ref.current) : EMPTY;
}

/**
 * Style applied to an item moved out of view: still laid out (so its natural width stays
 * measurable and its host component — modals included — stays mounted) but invisible, out of the
 * flow and out of the pointer/focus path (`inert` is set alongside).
 */
export const HIDDEN_ITEM_STYLE = Object.freeze({
  position: 'absolute',
  top: 0,
  left: 0,
  visibility: 'hidden',
  pointerEvents: 'none',
});
