import React from 'react';
import { CheckIcon, CircleNotchIcon, ArrowUUpLeftIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { toast } from '@/lib/notify.jsx';
import {
  evalDisplayLogicRaw, getButtonClass, getProcessButtonVariant, dispatchProcessAction, maybeSaveBeforeProcess,
  isDangerProcess, getDangerIconClass, resolveProcessLabel, resolveDetailRows, executeDetailProcessImpl,
} from './detailViewHelpers.jsx';
import { ToolbarAction } from './record-toolbar/ToolbarItem.jsx';

/**
 * Process buttons of the detail toolbar (ETP-5612 extraction from DetailView.jsx, which is under
 * the no-growth guardrail `.claude/hooks/check-detailview-growth.mjs`). Moved verbatim:
 *   - header process buttons — only shown for existing records, evaluated locally or by server
 *     visibility;
 *   - detail-entity process buttons — visible only for the single-line-click case. The multi-row
 *     (selectedChildRows) case is rendered exclusively by the bulk action bar above the lines table
 *     (see isDetailBulkBarVisible) to avoid rendering these buttons twice.
 */
export default function DetailProcessButtons({
  isNew, windowReadOnly, processes, data, displayLogic, hook, salesTheme,
  processConfirmModal, setConfirmProcess, setParamDialogProcess, showProcessLoadingState,
  saveBtnCls, ui, tMenu, saveBeforeProcesses, isDirty,
  detailProcesses, selectedChildRows, selectedLine, executingDetailProcess,
  setDetailParamDialogProcess, detailProcessDeps,
}) {
  return (
    <>
              {!isNew && !windowReadOnly && processes
                .filter(p => p.displayLogicRaw
                  ? evalDisplayLogicRaw(p.displayLogicRaw, data)
                  : displayLogic?.visibility?.[p.name] !== false)
                .filter(p => !p.requiresLines || hook.children.length > 0)
                .map(p => {
                  const isPrimary = p.style === 'positive';
                  const btnClass = getButtonClass(salesTheme, p, isPrimary);
                  const processCtx = { processConfirmModal, setConfirmProcess, setParamDialogProcess, handleProcess: hook.handleProcess };
                  // ETP-4542: match the running-process id (columnName ?? name) set by the
                  // hook. Only reflect the loading state when the window opted in.
                  const isRunning = showProcessLoadingState
                    && hook.runningProcess != null
                    && hook.runningProcess === (p.columnName ?? p.name);
                  const runProcess = async () => {
                        for (const g of (p.requiresFieldMax ?? [])) {
                          const condOk = !g.conditionalOnField || data?.[g.conditionalOnField] === g.conditionalValue;
                          if (condOk && Number(data?.[g.field] ?? 0) > Number(g.max)) {
                            toast.error(ui(g.errorKey));
                            return;
                          }
                        }
                        // ETP-4542: opt-in per window (saveBeforeProcesses). Persist pending
                        // changes silently before running the process; abort if that save fails
                        // (handleSave already surfaced the error). See maybeSaveBeforeProcess.
                        const canProceed = await maybeSaveBeforeProcess({
                          saveBeforeProcesses, isDirty, handleSave: hook.handleSave,
                        });
                        if (!canProceed) return;
                        dispatchProcessAction(p, processCtx);
                      };
                  // ETP-5612: positive processes are the toolbar's primary action; the rest may overflow into ⋮.
                  return (
                    <ToolbarAction
                      key={p.name}
                      id={`process-${p.name}`}
                      kind={isPrimary ? 'primary' : 'secondary'}
                      label={tMenu(resolveProcessLabel(p, data))}
                      icon={isDangerProcess(p) ? ArrowUUpLeftIcon : undefined}
                      onSelect={runProcess}
                      disabled={isRunning || hook.isSaving}
                      data-testid="ToolbarAction__process">
                    <Button
                      variant={getProcessButtonVariant(p)}
                      size="default"
                      className={`${btnClass} ${saveBtnCls}`.trim()}
                      disabled={isRunning || hook.isSaving}
                      onClick={runProcess}
                      data-testid="Button__fa3275">
                      {isRunning
                        ? (
                          <>
                            <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" data-testid="Loader2__process-running" />
                            {ui('generating')}
                          </>
                        )
                        : (
                          <>
                            {isDangerProcess(p) && <ArrowUUpLeftIcon size={16} className={getDangerIconClass(p)} data-testid="Undo2__fa3275" />}{p.style === 'positive' && <CheckIcon size={16} className="mr-1" data-testid="Check__process" />}
                            {tMenu(resolveProcessLabel(p, data))}
                          </>
                        )}
                    </Button>
                    </ToolbarAction>
                  );
                })}

              {!isNew && !windowReadOnly && detailProcesses.length > 0 && selectedChildRows.length === 0 && selectedLine && detailProcesses
                .map(p => {
                  const isPrimary = p.style === 'positive';
                  const btnClass = getButtonClass(salesTheme, p, isPrimary);
                  const runDetailProcess = () => {
                        const rows = resolveDetailRows(selectedChildRows, selectedLine);
                        p.params?.some(param => !param.hidden)
                          ? setDetailParamDialogProcess({ ...p, _rows: rows })
                          : executeDetailProcessImpl(p, {}, rows, detailProcessDeps);
                      };
                  return (
                    <ToolbarAction
                      key={`detail-${p.name}`}
                      id={`detail-process-${p.name}`}
                      label={tMenu(p.label) || p.label}
                      onSelect={runDetailProcess}
                      disabled={executingDetailProcess}
                      data-testid="ToolbarAction__detailProcess">
                    <Button
                      variant="outline"
                      size="default"
                      className={`${btnClass} ${saveBtnCls}`.trim()}
                      disabled={executingDetailProcess}
                      onClick={runDetailProcess}
                      data-testid="Button__detail-process">
                      {tMenu(p.label) || p.label}
                    </Button>
                    </ToolbarAction>
                  );
                })}
    </>
  );
}
