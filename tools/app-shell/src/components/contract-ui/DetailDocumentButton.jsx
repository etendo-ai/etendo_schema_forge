import React from 'react';
import { PrinterIcon, EnvelopeSimpleIcon } from '@phosphor-icons/react';
import { evaluateFieldCondition } from '@/lib/evaluateFieldCondition.js';

/**
 * Send / Print document icon button of the detail toolbar (ETP-5612 extraction from
 * DetailView.jsx, under the no-growth guardrail). Moved verbatim. Both open DocumentPrintDrawer
 * through `onOpen` (DetailView's `setShowPrint(true)`).
 *
 * Send / Preview — uses DocumentPrintDrawer. Icon unified with RowQuickActions (envelope/Mail) so
 * the same "send document" affordance looks identical in detail and list views.
 * Print — shown when documentPreview is not provided.
 */
export default function DetailDocumentButton({
  documentPreview, hidePrint, hidePrintWhen, isNew, recordId, data, sqBtnSize, ui, onOpen,
}) {
  return (
    <>
              {documentPreview && !isNew && recordId && (
                <button
                  onClick={onOpen}
                  className={`${sqBtnSize} flex items-center justify-center rounded-lg bg-card border border-[hsl(var(--border-control))] shadow-[0px_1px_2px_0px_hsl(var(--foreground))0D] text-[#828FA3] hover:bg-[hsl(var(--muted))] transition-colors`}
                  title={ui('sendPreview')}
                  data-testid="action-document-preview"
                >
                  <EnvelopeSimpleIcon className="h-5 w-5" data-testid="Mail__fa3275" />
                </button>
              )}
              {!documentPreview && !hidePrint && !isNew && recordId && !evaluateFieldCondition(hidePrintWhen, data) && (
                <button
                  onClick={onOpen}
                  className={`${sqBtnSize} flex items-center justify-center rounded-lg border border-border text-[#828FA3] hover:bg-[hsl(var(--muted))] transition-colors`}
                  title={ui('print')}
                  data-testid="action-document-print"
                >
                  <PrinterIcon className="h-5 w-5" data-testid="Printer__fa3275" />
                </button>
              )}
    </>
  );
}
