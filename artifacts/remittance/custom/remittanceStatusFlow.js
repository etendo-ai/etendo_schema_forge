// ETP-6247 — the remittance status flow, in ONE place for the header status selector
// (RemittanceStatusSelector) and the grid's row menu (windows/custom/remittance/index.jsx).
//
// Each step is a TARGET status, the header action that moves a remittance there and its dialog. Whether a
// step is offered on a record is the action's own `processOverrides.<process>.displayLogicRaw` in
// decisions.json, evaluated on the record, so the two menus and the declared visibility cannot diverge:
//   PR «Pendiente de envío»  <- markPendingSend, from SB (the way back of markSent)
//   SB «Enviada al banco»    <- markSent, from PR
//   CT «Cobrada» / PT «Pagada» <- markCollected, from PR or SB (the backend picks CT or PT by direction)
// The current status is never a target of its own step (each displayLogicRaw excludes it).

import { evalRowVisibleWhen } from '@/utils/recordActions.js';
import decisions from '../decisions.json';
import RemittancePendingSendDialog from './RemittancePendingSendDialog.jsx';
import RemittanceSentDialog from './RemittanceSentDialog.jsx';
import RemittanceCollectDialog from './RemittanceCollectDialog.jsx';
import { settledStatusFor } from './remittanceDirection.js';

export const REMITTANCE_STATUS_STEPS = [
  { status: 'PR', process: 'markPendingSend', Dialog: RemittancePendingSendDialog },
  { status: 'SB', process: 'markSent', Dialog: RemittanceSentDialog },
  { status: 'CT', process: 'markCollected', Dialog: RemittanceCollectDialog },
];

/** The step dialogs by action name (the row menu opens them by name). */
export const REMITTANCE_STEP_DIALOGS = Object.fromEntries(REMITTANCE_STATUS_STEPS.map((s) => [s.process, s.Dialog]));

/**
 * Whether `process` can run on `record` now: its declared displayLogicRaw, evaluated on the record.
 * A record without a status never offers a step: markCollected's gate is a NEGATIVE list («not
 * PE/CT/…»), which an empty status would pass.
 */
export function isStepAllowed(process, record) {
  const override = process ? decisions.window.processOverrides[process] : null;
  const status = record?.remittanceStatus;
  if (!override || status == null || status === '') return false;
  return evalRowVisibleWhen(override.displayLogicRaw, record);
}

/** The status chip a step shows: the settled one of the remittance's direction for the collect step. */
export function stepChipStatus(step, direction) {
  return step.process === 'markCollected' ? settledStatusFor(direction) : step.status;
}
