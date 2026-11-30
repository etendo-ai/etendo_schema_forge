import { CheckCircleIcon, InfoIcon, WarningIcon, LockIcon, ProhibitIcon, PaperPlaneRightIcon } from '@phosphor-icons/react';
import { InfoBanner } from '@/components/InfoBanner';
import { useMemo } from 'react';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { getApiBase } from '@/hooks/useNeoResource.js';
import { directionalKey, useRemittanceDirection } from './remittanceDirection.js';

/**
 * ETP-6148 — what the remittance's status means for the user, under the top bar
 * (`window.customComponents.subHeader`, the record-wide notice slot). One translated sentence per
 * REM status code (`remittanceStatus`, list REM_RemittanceStatus); a code without an entry, or a
 * new record that has no status yet, renders nothing. Not dismissible: it explains the state the
 * record is in, it is not a one-off advice.
 */
const STATUS_BANNERS = {
  PE: { tone: 'info', icon: InfoIcon, key: 'remittanceBannerPending' },
  PR: { tone: 'info', icon: LockIcon, key: 'remittanceBannerProcessed' },
  SB: { tone: 'info', icon: PaperPlaneRightIcon, key: 'remittanceBannerSent' },
  CT: { tone: 'success', icon: CheckCircleIcon, key: 'remittanceBannerCollected' },
  PT: { tone: 'success', icon: CheckCircleIcon, key: 'remittanceBannerPaid' },
  CP: { tone: 'warning', icon: WarningIcon, key: 'remittanceBannerPartiallyCollected' },
  PP: { tone: 'warning', icon: WarningIcon, key: 'remittanceBannerPartiallyPaid' },
  AN: { tone: 'danger', icon: ProhibitIcon, key: 'remittanceBannerVoided' },
};

// ETP-6247 — a remittance settled by GO's «Cobrada» (markCollected sets EM_Etar_Automaticprocess
// = Y; it stays N until then) was confirmed first: the Cobrada/Pagada banner says where its SEPA file
// is downloaded. The file is not stored; «Descargar fichero» generates it on the fly.
const FILE_BANNER_KEYS = {
  CT: 'remittanceBannerCollectedFile',
  PT: 'remittanceBannerPaidFile',
};

function isAutomated(value) {
  return value === true || value === 'Y';
}

// ETP-6247 (CP-14) — the two statuses whose sentence names the settlement still to come («las facturas
// siguen sin cobrar», «Pásala a Cobrada») have a payment variant (`<key>Payment`). The settled ones
// already have their own codes (PT, PP).
const DIRECTIONAL_BANNERS = new Set(['PR', 'SB']);

export function remittanceStatusBanner(status, automated = false, direction = null) {
  const banner = STATUS_BANNERS[status] ?? null;
  if (banner && isAutomated(automated) && FILE_BANNER_KEYS[status]) {
    return { ...banner, key: FILE_BANNER_KEYS[status] };
  }
  if (banner && DIRECTIONAL_BANNERS.has(status)) {
    return { ...banner, key: directionalKey(banner.key, direction) };
  }
  return banner;
}

// The subHeader slot receives only the record, so the banner reads the remittance spec on its own.
const remittanceApiBase = () => `${getApiBase()}/sws/neo/remittance`;

export default function RemittanceStatusBanner({ data }) {
  const ui = useUI();
  const apiFetch = useApiFetch(useMemo(remittanceApiBase, []));
  const needsDirection = DIRECTIONAL_BANNERS.has(data?.remittanceStatus);
  const direction = useRemittanceDirection(needsDirection ? data : null, apiFetch);
  if (!data?.id) return null;
  const banner = remittanceStatusBanner(data.remittanceStatus, data.eTARAutomaticprocess, direction);
  if (!banner) return null;
  return (
    <InfoBanner
      tone={banner.tone}
      icon={banner.icon}
      dismissible={false}
      className="mb-4"
      data-status={data.remittanceStatus}
      data-testid="remittance-status-banner"
    >
      {ui(banner.key)}
    </InfoBanner>
  );
}
