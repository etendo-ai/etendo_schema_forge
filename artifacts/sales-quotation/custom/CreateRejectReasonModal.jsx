import { useState, useMemo, useRef, useEffect } from 'react';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { PopupButton, PopupCloseButton } from '@/components/contract-ui/PopupButton.jsx';

/**
 * Inline-create sub-modal opened from RejectQuotationModal when the user
 * clicks "+ Crear razón". Posts to the dedicated NEO action endpoint
 * (`POST /sws/neo/sales-quotation/quotation/{quotationId}/action/createRejectReason`)
 * and returns the new `{ id, name }` to the parent modal so the typeahead
 * can preselect it without an extra round-trip.
 *
 * The endpoint is hosted on the quotation entity for routing convenience —
 * the handler ignores the recordId for create. See
 * com.etendoerp.go.schemaforge.CreateRejectReasonHandler.
 */
export default function CreateRejectReasonModal({
  initialName,
  quotationId,
  apiBaseUrl,
  token,
  onClose,
  onCreated,
}) {
  const ui = useUI();
  const [name, setName] = useState(initialName || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);

  // ETP-4576 - the credential belongs to apiFetch, not to the component: it picks the
  // active scheme's headers, and the CSRF proof on every unsafe method.
  // Empty base ON PURPOSE: every URL below is already absolute, and several address a
  // DIFFERENT spec than this window's. resolveApiUrl only skips the prefix when the path
  // starts with that same base, so a configured base turns a cross-spec call into
  // /sws/neo/<this>/sws/neo/<other>/... and a 404.
  const apiFetch = useApiFetch('');

  useEffect(() => { inputRef.current?.focus(); }, []);

  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && !loading;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(
        `${apiBaseUrl}/quotation/${quotationId}/action/createRejectReason`,
        { method: 'POST', body: JSON.stringify({ name: trimmed }) },
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.response?.message || err?.message || `Error (${res.status})`);
      }
      const payload = await res.json();
      const created = payload?.response?.data ?? payload;
      const id = created?.id;
      const newName = created?.name ?? trimmed;
      if (!id) throw new Error('Missing id in response');
      onCreated?.({ id, name: newName });
    } catch (err) {
      setError(`${ui('rejectReasonCreateError')}${err.message || ''}`);
      setLoading(false);
    }
  };

  return (
    <div onClick={onClose} style={overlayStyle}>
      <div onClick={(e) => e.stopPropagation()} style={cardStyle}>

        <div style={{ padding: '14px 16px 0', position: 'relative' }}>
          <PopupCloseButton onClick={onClose} disabled={loading} style={{ top: 6, right: 6 }} data-testid="create-reject-reason-close" />
          <div style={{ fontSize: 14, fontWeight: 500, color: 'hsl(var(--foreground))', marginBottom: 12 }}>
            {ui('createRejectReasonTitle')}
          </div>
        </div>

        <div style={{ padding: '0 16px 14px' }}>
          <label htmlFor="reject-reason-name"
            style={{ display: 'block', fontSize: 11, color: 'hsl(var(--foreground))', fontWeight: 500, marginBottom: 6 }}>
            {ui('rejectReasonNameLabel')}
          </label>
          <input
            ref={inputRef}
            id="reject-reason-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={ui('rejectReasonNamePlaceholder')}
            disabled={loading}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canSubmit) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            style={inputStyle}
            maxLength={60}
          />
        </div>

        {error && (
          <div style={{
            padding: '8px 16px', fontSize: 12, color: 'hsl(var(--destructive))',
            background: 'var(--status-destructive-bg)', borderTop: '0.5px solid hsl(var(--destructive) / 0.35)',
          }}>
            {error}
          </div>
        )}

        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8,
          padding: '12px 16px', borderTop: '0.5px solid hsl(var(--border-subtle))',
        }}>
          <PopupButton variant="secondary" onClick={onClose} disabled={loading} data-testid="create-reject-reason-cancel">
            {ui('cancel')}
          </PopupButton>
          <PopupButton
            onClick={handleSubmit}
            loading={loading}
            disabled={!canSubmit}
            labelOnly={!loading}
            icon={loading ? (
              <svg style={{ width: 20, height: 20, animation: 'spin 1s linear infinite' }}
                viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
              </svg>
            ) : null}
            data-testid="create-reject-reason-confirm"
          >
            {loading ? ui('soProcessing') : ui('rejectReasonCreateConfirm')}
          </PopupButton>
          <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        </div>
      </div>
    </div>
  );
}

const overlayStyle = {
  position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 60,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  backgroundColor: 'hsl(var(--foreground) / 0.3)',
};

const cardStyle = {
  width: 400, maxHeight: '80vh', display: 'flex', flexDirection: 'column',
  overflow: 'hidden', borderRadius: 12, backgroundColor: 'hsl(var(--card))',
  boxShadow: '0 8px 30px hsl(var(--foreground) / 0.12)', border: '0.5px solid hsl(var(--border-subtle))',
};

const inputStyle = {
  width: '100%', fontSize: 13, color: 'hsl(var(--foreground))',
  border: '1px solid hsl(var(--border-control))', borderRadius: 6, padding: '7px 10px',
  background: 'hsl(var(--card))',
  outline: 'none',
};

