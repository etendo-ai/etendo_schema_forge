import { useEffect, useState } from 'react';
import { useUI } from '@/i18n';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog.jsx';
import { PopupButton, PopupCloseButton } from '@/components/contract-ui/PopupButton.jsx';

import { useApiFetch } from '@/auth/useApiFetch.js';
import { translateBackendErrorBody } from '@/lib/backendErrors.js';
const CLOSED_STATUSES = new Set(['C', 'P']);
const ACTION_BY_DIRECTION = { close: 'closeYear', undo: 'undoCloseYear' };

// This modal is rendered by fiscal-calendar's generated YearPage.jsx via the menuActions
// mechanism, so `apiBaseUrl` arrives as `api.baseUrl` (a hardcoded per-spec constant, e.g.
// "/sws/neo/fiscal-calendar") — correct for the closeYear/undoCloseYear action below, which
// really is a fiscal-calendar/year action. But the periodControl status check reads data that
// still lives on the untouched `open-close-period-control` spec (ETP-4478 rework — periodControl/
// documents were never merged into fiscal-calendar), so that fetch needs a different base:
// swap the trailing spec segment for the real one instead of reusing `apiBaseUrl` as-is.
function periodControlApiBase(apiBaseUrl) {
  return `${apiBaseUrl.replace(/\/[^/]*$/, '')}/open-close-period-control`;
}

// periodControl's LIST endpoint goes through NEO's generic DefaultJsonDataService (classic
// Openbravo datasource), which does NOT support arbitrary `fieldName=value` query params — a
// plain `?year=<id>` is silently ignored and returns ALL periods across every year unfiltered
// (confirmed live). The classic Openbravo `criteria` JSON-array param is the real mechanism.
function yearCriteria(yearId) {
  return `criteria=${encodeURIComponent(JSON.stringify([{ fieldName: 'year', operator: 'equals', value: yearId }]))}`;
}

export default function CloseYearConfirmModal({ direction, isOpen, currentRecord, token, apiBaseUrl, onClose, onSaved }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const [openCount, setOpenCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    // Only the close direction warns: the backend closes the year's open periods itself.
    setOpenCount(0); // never show a previous year's count while this one loads
    if (!isOpen || !currentRecord?.id || direction !== 'close') return;
    apiFetch(`${periodControlApiBase(apiBaseUrl)}/periodControl?${yearCriteria(currentRecord.id)}`, {
      baseUrl: '',
    })
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed: ${res.status}`);
        return res.json();
      })
      .then((body) => {
        // periodControl's LIST wraps rows as { response: { data: [...] } } (classic NEO
        // DefaultJsonDataService envelope), not a flat { data: [...] } — matches
        // useEntity.js's exact fallback pattern.
        const periods = body?.response?.data ?? (Array.isArray(body) ? body : []);
        setOpenCount(periods.filter((p) => !CLOSED_STATUSES.has(p.status)).length);
      })
      // The count is informational only (the backend decides), so a failed lookup just hides the warning.
      .catch(() => setOpenCount(0));
  }, [isOpen, currentRecord?.id, direction, apiBaseUrl, apiFetch]);

  const handleConfirm = async () => {
    setSubmitting(true);
    setSubmitError('');
    try {
      const action = ACTION_BY_DIRECTION[direction];
      // ETP-5424 — closing a year posts the regularization entries synchronously and can
      // outlive the default timeout; a cut-off write here invites a second close.
      const res = await apiFetch(`/year/${currentRecord.id}/action/${action}`, {
        method: 'POST',
        body: JSON.stringify({}),
        timeout: 0,
      });
      if (!res.ok) {
        // Classic's refusals (not balanced, already regularized, next period missing) are the useful part.
        const body = await res.json().catch(() => null);
        throw new Error(translateBackendErrorBody(body, ui, ui('genericError')));
      }
      onSaved?.();
      onClose?.();
    } catch (err) {
      // A failed close/undo-close must never look like a success — keep the modal
      // open and show an error instead of calling onSaved/onClose.
      setSubmitError(err?.message || ui('genericError'));
    } finally {
      setSubmitting(false);
    }
  };

  const titleKey = direction === 'close' ? 'closeYearTitle' : 'undoCloseYearTitle';
  const bodyKey = direction === 'close' ? 'closeYearBody' : 'undoCloseYearBody';

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose?.()} data-testid="Dialog__closeyear">
      <DialogContent className="max-w-sm" hideClose data-testid="close-year-modal">
        <PopupCloseButton onClick={onClose} disabled={submitting} data-testid="PopupCloseButton__closeyear" />
        <DialogHeader data-testid="DialogHeader__closeyear">
          <DialogTitle data-testid="DialogTitle__closeyear">{ui(titleKey)}</DialogTitle>
        </DialogHeader>
        <p className="text-sm" data-testid="close-year-body">{ui(bodyKey)}</p>
        {direction === 'close' && openCount > 0 && (
          <p className="text-sm" data-testid="close-year-open-periods-warning">{ui('closeYearOpenPeriodsWarning', { count: openCount })}</p>
        )}
        {submitError && (
          <p className="text-sm text-destructive" data-testid="close-year-submit-error">{submitError}</p>
        )}
        <DialogFooter className="gap-2 pt-2" data-testid="DialogFooter__closeyear">
          <PopupButton variant="secondary" data-testid="close-year-cancel" onClick={onClose}>{ui('cancel')}</PopupButton>
          <PopupButton
            variant="danger"
            labelOnly
            data-testid="close-year-confirm"
            disabled={submitting}
            onClick={handleConfirm}
          >
            {ui(titleKey)}
          </PopupButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
