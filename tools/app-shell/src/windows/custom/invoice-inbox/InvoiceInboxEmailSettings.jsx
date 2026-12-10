import { useEffect, useState } from 'react';
import { CopyIcon, EnvelopeSimpleIcon } from '@phosphor-icons/react';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useUI } from '@/i18n';

const PATH = '/invoice-mail-settings';
const inputClass = 'rounded-md border border-border bg-background px-3 py-2 text-sm';
const buttonClass = 'rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium disabled:opacity-50';

const reasonLabels = {
  AMBIGUOUS_ALIAS: 'invoiceMailRejected',
  DELIVERY_FAILED: 'invoiceMailFailed',
  DELIVERED: 'invoiceMailDelivered',
  INDETERMINATE: 'invoiceMailUnverified',
  READY: 'invoiceMailProcessing',
  REJECTED_AUTHENTICATION: 'invoiceMailUnverified',
  REJECTED_CONTENT: 'invoiceMailUnsafe',
  REJECTED_INVOICE: 'invoiceMailRejected',
  no_valid_attachments: 'invoiceMailNoAttachments',
  sender_not_allowed: 'invoiceMailSenderRejected',
  unsupported_type: 'invoiceMailUnsupported',
  invalid_content: 'invoiceMailInvalidFile',
};

function reasonLabel(ui, reason) {
  return ui(reasonLabels[reason] ?? 'invoiceMailRejected');
}

function MailHistory({ rows, ui }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold">{ui('invoiceMailHistory')}</summary>
      {rows.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{ui('invoiceMailEmpty')}</p>}
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id} className="py-2 text-sm">
            <p className="break-all font-medium">{row.sender || reasonLabel(ui, row.state)}</p>
            <p className="text-muted-foreground">
              <time dateTime={row.receivedAt}>{new Date(row.receivedAt).toLocaleString()}</time>
              {' · '}{reasonLabel(ui, row.reason ?? row.state)}
            </p>
            {!!row.attachments?.length && (
              <ul className="mt-1 list-inside list-disc">
                {row.attachments.map((attachment) => (
                  <li key={attachment.part} className="break-all">
                    {attachment.fileName} {' · '}
                    {reasonLabel(ui, attachment.documentId ? 'DELIVERED' : attachment.reason)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function InvoiceInboxEmailSettings({ apiBaseUrl }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl?.replace(/\/invoice-inbox\/?$/, ''));
  const [requestedOrg, setRequestedOrg] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [senders, setSenders] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const path = requestedOrg ? `${PATH}?orgId=${encodeURIComponent(requestedOrg)}` : PATH;
    async function load() {
      setData(null);
      setStatus('');
      setForbidden(false);
      try {
        const response = await apiFetch(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response?.status === 403) {
          setForbidden(true);
          return;
        }
        if (!response?.ok) throw new Error('mail settings could not load');
        const settings = await response.json();
        if (controller.signal.aborted) return;
        setData(settings);
        setEnabled(settings.enabled);
        setSenders(settings.senders.join('\n'));
      } catch {
        if (!controller.signal.aborted) setStatus('invoiceMailLoadError');
      }
    }
    load();
    return () => controller.abort();
  }, [apiFetch, requestedOrg, refresh]);

  async function save(event) {
    event.preventDefault();
    if (!data || saving) return;
    setSaving(true);
    setStatus('');
    try {
      const response = await apiFetch(`${PATH}?orgId=${encodeURIComponent(data.orgId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, senders: senders.split(/[\n,]/).map((line) => line.trim()).filter(Boolean) }),
      });
      if (!response?.ok) throw new Error('mail settings could not save');
      const settings = await response.json();
      setData(settings);
      setEnabled(settings.enabled);
      setSenders(settings.senders.join('\n'));
      setStatus('invoiceMailSaved');
    } catch {
      setStatus('invoiceMailSaveError');
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(data.address);
      setStatus('invoiceMailCopied');
    } catch {
      setStatus('invoiceMailCopyError');
    }
  }

  if (forbidden) return null;
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3" data-testid="invoice-inbox-email-card">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <EnvelopeSimpleIcon
          className="h-5 w-5"
          aria-hidden="true"
          data-testid="EnvelopeSimpleIcon__c7323a" />
        {ui('invoiceMailSettings')}
      </h2>
      {status && <p role="status" className="text-sm">{ui(status)}</p>}
      {!data && !status && <p role="status" className="text-sm text-muted-foreground">{ui('invoiceMailLoading')}</p>}
      {data && (
        <>
          <form className="space-y-3" onSubmit={save}>
            <label className="grid gap-1 text-sm">
              {ui('invoiceMailOrganization')}
              <select className={inputClass} disabled={saving} value={data.orgId}
                onChange={(event) => setRequestedOrg(event.target.value)}>
                {data.organizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
              </select>
            </label>
            {data.enabled && data.address && (
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 break-all text-xs">{data.address}</code>
                <button type="button" className={buttonClass} onClick={copy}>
                  <CopyIcon
                    className="mr-1 inline h-4 w-4"
                    aria-hidden="true"
                    data-testid="CopyIcon__c7323a" />
                  {ui('copy')}
                </button>
              </div>
            )}
            {data.enabled && !data.deliveryReady && (
              <p className="text-sm text-muted-foreground">{ui('invoiceMailPendingIdentity')}</p>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={saving} checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)} />
              {ui('invoiceMailEnable')}
            </label>
            <label className="grid gap-1 text-sm">
              {ui('invoiceMailSenders')}
              <textarea className={inputClass} rows={3} disabled={saving} value={senders}
                onChange={(event) => setSenders(event.target.value)} />
              <span className="text-xs text-muted-foreground">{ui('invoiceMailSendersHint')}</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={saving} className={buttonClass}>{ui('save')}</button>
              <button type="button" disabled={saving} className={buttonClass}
                onClick={() => setRefresh((value) => value + 1)}>{ui('invoiceMailRefresh')}</button>
            </div>
          </form>
          <MailHistory rows={data.history} ui={ui} data-testid="MailHistory__c7323a" />
        </>
      )}
    </section>
  );
}
