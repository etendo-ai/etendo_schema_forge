import { useMemo } from 'react';
import { useUI } from '@/i18n';
import { useAuth } from '@/auth/AuthContext.jsx';
import DocumentStatusPill from '@/components/contract-ui/DocumentStatusPill.jsx';
import { useFiscalConfig } from '@/windows/custom/fiscal-config/useFiscalConfig.js';
import { getInvoiceFiscalTargets } from '@/windows/custom/shared/fiscalTargets.js';
import { fiscalStatusConfig } from '@/windows/custom/shared/FiscalStatusBadge.jsx';
import { resolveInvoiceFiscalBadges } from '@/windows/custom/shared/fiscalBadgeStatus.js';

const SYSTEM_LABEL = { sii: 'SII', tbai: 'TicketBAI', verifactu: 'Verifactu' };

/**
 * ETP-5612 — fiscal status of the invoice in the record toolbar, one pill per applicable system
 * ("SII · Enviada", "Verifactu · Pendiente"). Which systems apply, their eligibility, the 'PE'
 * default and the label/tone catalogue are the grid's own (`fiscalBadgeStatus.js`,
 * `FiscalStatusBadge.jsx`). Each pill is a DocumentStatusPill, so inside a responsive record
 * toolbar it groups into "+N" like every other status badge. Renders nothing for a draft/new
 * record and for a system that does not apply to the invoice.
 */
export default function InvoiceFiscalBadges({ data, apiBaseUrl }) {
  const ui = useUI();
  const { selectedOrg } = useAuth();
  const { profile, earliestSiiCutoverDate, earliestVerifactuCutoverDate } = useFiscalConfig(selectedOrg?.id ?? null, apiBaseUrl);
  const targets = useMemo(() => getInvoiceFiscalTargets('sales-invoice', profile), [profile]);
  if (!data?.id) return null;
  const badges = resolveInvoiceFiscalBadges(targets, data, { earliestSiiCutoverDate, earliestVerifactuCutoverDate });
  return badges.map(({ system, status }) => {
    const cfg = fiscalStatusConfig(status);
    return (
      <DocumentStatusPill
        key={system}
        status={status}
        label={`${SYSTEM_LABEL[system]} · ${cfg ? ui(cfg.key) : status}`}
        tone={cfg?.tone ?? 'neutral'}
        showIcon={false}
        testId={`fiscal-badge-${system}`}
      />
    );
  });
}
