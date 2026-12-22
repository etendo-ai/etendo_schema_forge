import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog.jsx';
import { Button } from '@/components/ui/button.jsx';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { ArrowsClockwiseIcon, CaretLeftIcon, CaretRightIcon, ClockCounterClockwiseIcon, CopyIcon, EnvelopeSimpleIcon, GearIcon } from '@phosphor-icons/react';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { StatusTag } from '@/components/ui/status-tag.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table.jsx';
import { formatDateTimeParts } from '@/lib/formatDateTime.js';
import { useLocaleSwitch, useMenuLabel, useUI } from '@/i18n';
import { toastOptions } from './invoiceInboxMessages.js';

const PATH = '/invoice-mail-settings';
const COPY_TOAST_ID = 'invoice-inbox-mail-copy';
const inputClass = 'rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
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

const PAGE_SIZE = 50;

function useMail(apiBaseUrl, offset) {
  const apiFetch = useApiFetch(apiBaseUrl?.replace(/\/invoice-(?:inbox|mail-history)\/?$/, ''));
  const [result, setResult] = useState({});
  const [version, setVersion] = useState(0);
  const params = new URLSearchParams();
  if (offset != null) params.set('historyOffset', offset);
  const url = params.size ? PATH + '?' + params : PATH;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setResult({});
      try {
        const response = await apiFetch(url, { signal });
        const data = response?.ok ? await response.json() : null;
        if (!signal.aborted) setResult({ url, data, forbidden: response?.status === 403, failed: !data });
      } catch {
        if (!signal.aborted) setResult({ url, failed: true });
      }
    }
    load();
    return () => controller.abort();
  }, [apiFetch, url, version]);
  return {
    ...(result.url === url ? result : {}),
    apiFetch,
    refresh: () => setVersion((value) => value + 1),
    update: (data) => setResult({ url, data }),
  };
}

function MailNotice({ mail }) {
  const ui = useUI();
  if (mail.data) return null;
  if (mail.forbidden) return <p role="alert">{ui('invoiceMailForbidden')}</p>;
  if (!mail.failed) return <p role="status">{ui('invoiceMailLoading')}</p>;
  return (
    <div role="alert" className="flex items-center gap-3 text-sm">
      {ui('invoiceMailLoadError')}
      <Button variant="outline" onClick={mail.refresh} data-testid="Button__c7323a">{ui('invoiceMailRetry')}</Button>
    </div>
  );
}

function Receipt({ row, ui, locale }) {
  const delivered = row.state === 'DELIVERED';
  const processing = row.state === 'READY';
  const pendingOrRejectedTone = processing ? 'warning' : 'destructive';
  const status = delivered || processing || row.state === 'DELIVERY_FAILED' ? row.state : 'REJECTED_INVOICE';
  const reason = row.reason || (status !== row.state ? row.state : null);
  const date = formatDateTimeParts(row.receivedAt, locale);
  return (
    <TableRow data-testid="TableRow__c7323a">
      <TableCell data-testid="TableCell__c7323a">
        <time dateTime={row.receivedAt} className="whitespace-nowrap tabular-nums">
          <span className="font-semibold">{date?.date ?? '—'}</span>
          <span className="block text-xs text-muted-foreground">{date?.time}</span>
        </time>
      </TableCell>
      <TableCell className="break-all font-medium" data-testid="TableCell__c7323a">{row.sender || ui('invoiceMailUnknown')}</TableCell>
      <TableCell data-testid="TableCell__c7323a">
        <StatusTag
          label={reasonLabel(ui, status)}
          tone={delivered ? 'success' : pendingOrRejectedTone}
          data-testid="StatusTag__c7323a" />
      </TableCell>
      <TableCell className="whitespace-normal break-all" data-testid="TableCell__c7323a">
        {row.attachments?.length ? (
          <ul className="space-y-1">
            {row.attachments.map((item) => (
              <li key={item.part}>
                {item.fileName}
                {(!item.documentId || !delivered) && (
                  <span className="block text-xs text-muted-foreground">
                    {reasonLabel(ui, item.documentId ? 'DELIVERED' : item.reason)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : '—'}
      </TableCell>
      <TableCell
        className="whitespace-normal text-muted-foreground"
        data-testid="TableCell__c7323a">{reason ? reasonLabel(ui, reason) : '—'}</TableCell>
    </TableRow>
  );
}

function HistoryTable({ rows, ui }) {
  const { locale } = useLocaleSwitch();
  return (
    <Table
      className="min-w-[860px] text-sm"
      aria-label={ui('invoiceMailHistory')}
      data-testid="Table__c7323a">
      <TableHeader className="bg-muted/50" data-testid="TableHeader__c7323a">
        <TableRow data-testid="TableRow__c7323a">
          <TableHead className="w-44" data-testid="TableHead__c7323a">{ui('invoiceMailDate')}</TableHead>
          <TableHead className="w-1/4" data-testid="TableHead__c7323a">{ui('invoiceMailSender')}</TableHead>
          <TableHead className="w-36" data-testid="TableHead__c7323a">{ui('invoiceMailStatus')}</TableHead>
          <TableHead className="w-1/4" data-testid="TableHead__c7323a">{ui('invoiceMailFiles')}</TableHead>
          <TableHead data-testid="TableHead__c7323a">{ui('invoiceMailDetail')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody data-testid="TableBody__c7323a">
        {rows.map((row) => <Receipt
          locale={locale}
          row={row}
          key={row.id}
          ui={ui}
          data-testid="Receipt__c7323a" />)}
        {!rows.length && (
          <TableRow data-testid="TableRow__c7323a">
            <TableCell
              colSpan={5}
              className="h-48 text-center text-muted-foreground"
              data-testid="TableCell__c7323a">
              <EnvelopeSimpleIcon
                className="mx-auto mb-2 h-8 w-8"
                aria-hidden="true"
                data-testid="EnvelopeSimpleIcon__c7323a" />
              {ui('invoiceMailEmpty')}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}

export function InvoiceMailHistoryPage({ apiBaseUrl }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const [offset, setOffset] = useState(0);
  const mail = useMail(apiBaseUrl, offset);
  const { data } = mail;
  const title = ui('invoiceMailHistory');
  const breadcrumb = tMenu('Settings') + ' / ' + title;
  useSetPageMeta({ title, breadcrumb }, [title, breadcrumb]);
  return (
    <section data-testid="invoice-mail-history" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-tl-2xl bg-card text-sm" aria-label={title}>
      {!data && <div className="p-4"><MailNotice mail={mail} data-testid="MailNotice__c7323a" /></div>}
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <div className="mr-auto flex min-w-0 flex-wrap items-center gap-2">
              <EnvelopeSimpleIcon
                className="h-5 w-5 text-muted-foreground"
                aria-hidden="true"
                data-testid="EnvelopeSimpleIcon__c7323a" />
              <span className="font-semibold">{data.orgName}</span>
              <span className="break-all text-muted-foreground">{data.enabled ? data.address : ui('invoiceMailDisabled')}</span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={mail.refresh}
              data-testid="Button__c7323a">
              <ArrowsClockwiseIcon
                className="h-4 w-4"
                aria-hidden="true"
                data-testid="ArrowsClockwiseIcon__c7323a" />
              {ui('invoiceMailRefresh')}
            </Button>
            <ConfigureMail
              mail={mail}
              onSave={(saved) => { setOffset(0); mail.update(saved); }}
              data-testid="ConfigureMail__c7323a" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <HistoryTable rows={data.history} ui={ui} data-testid="HistoryTable__c7323a" />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border py-2 pl-2 pr-20">
            <Button
              size="sm"
              variant="ghost"
              disabled={!offset}
              onClick={() => setOffset(offset - PAGE_SIZE)}
              data-testid="Button__c7323a">
              <CaretLeftIcon
                className="h-4 w-4"
                aria-hidden="true"
                data-testid="CaretLeftIcon__c7323a" />
              {ui('invoiceMailPrevious')}
            </Button>
            <span className="tabular-nums">{1 + offset / PAGE_SIZE}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={!data.hasMore}
              onClick={() => setOffset(offset + PAGE_SIZE)}
              data-testid="Button__c7323a">
              {ui('invoiceMailNext')}
              <CaretRightIcon
                className="h-4 w-4"
                aria-hidden="true"
                data-testid="CaretRightIcon__c7323a" />
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function SettingsForm({ mail, onSave, saving, setSaving, onCancel }) {
  const ui = useUI();
  const { data } = mail;
  const maxLength = Math.min(64, 253 - (data.domain?.length || 0));
  const [enabled, setEnabled] = useState(data.enabled);
  const [localPart, setLocalPart] = useState(data.address?.split('@')[0] || data.suggestedLocalPart || '');
  const [senders, setSenders] = useState(data.senders.join('\n'));
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    const alias = localPart.trim().toLowerCase();
    if ((enabled || alias) && (!/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(alias)
      || alias.length > maxLength)) {
      setError('invoiceMailInvalid');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await mail.apiFetch(PATH + '?orgId=' + encodeURIComponent(data.orgId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled, localPart: alias || undefined,
          senders: senders.split(/[\n,]/).map((line) => line.trim()).filter(Boolean),
        }),
      });
      if (response?.status === 409) {
        const problem = await response.json();
        setError(problem.code === 'alias_taken' || problem.error?.code === 'alias_taken'
          ? 'invoiceMailTaken' : 'invoiceMailUnavailable');
      } else if (response?.status === 403) {
        setError('invoiceMailForbidden');
      } else if (response?.ok) {
        onSave(await response.json());
      } else {
        setError('invoiceMailSaveError');
      }
    } catch {
      setError('invoiceMailSaveError');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="space-y-3 text-sm" onSubmit={save}>
      <label className="flex items-center gap-2">
        <input className="h-4 w-4 accent-primary" type="checkbox" disabled={saving} checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)} />
        {ui('invoiceMailEnable')}
      </label>
      <label className="grid gap-1.5 font-medium">
        {ui('invoiceMailAlias')}
        <span className="flex items-center rounded-md border border-border bg-muted">
          <input aria-label={ui('invoiceMailAlias')} className={inputClass + ' h-9 min-w-0 flex-1 rounded-r-none border-y-0 border-l-0 font-normal'} required={enabled} maxLength={maxLength}
            disabled={saving} value={localPart} autoCapitalize="none" spellCheck={false}
            onChange={(event) => { setLocalPart(event.target.value); setError(''); }} />
          <span className="break-all px-3 text-muted-foreground">@{data.domain}</span>
        </span>
        <span className="text-xs font-normal text-muted-foreground">{ui('invoiceMailInvalid')}</span>
      </label>
      {data.address && localPart.trim().toLowerCase() !== data.address.split('@')[0] && (
        <p className="text-sm font-medium">{ui('invoiceMailRename')}</p>
      )}
      {!data.domain && <p role="alert">{ui('invoiceMailUnavailable')}</p>}
      <label className="grid gap-1.5 font-medium">
        {ui('invoiceMailSenders')}
        <textarea className={inputClass + ' font-normal'} rows={3} disabled={saving} value={senders}
          onChange={(event) => setSenders(event.target.value)} />
        <span className="text-xs text-muted-foreground">{ui('invoiceMailSendersHint')}</span>
      </label>
      {error && <p role="alert" className="text-destructive">{ui(error)}</p>}
      <DialogFooter
        className="border-t border-border pt-4"
        data-testid="DialogFooter__c7323a">
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onCancel}
          data-testid="Button__c7323a">{ui('cancel')}</Button>
        <Button
          type="submit"
          disabled={saving || !data.domain}
          data-testid="Button__c7323a">{ui('save')}</Button>
      </DialogFooter>
    </form>
  );
}

function ConfigureMail({ mail, onSave, triggerClassName }) {
  const ui = useUI();
  const { data } = mail;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className={triggerClassName}
        onClick={() => setOpen(true)}
        data-testid="Button__c7323a">
        <GearIcon className="h-4 w-4" aria-hidden="true" data-testid="GearIcon__c7323a" />
        {ui('invoiceMailConfigure')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => { if (!saving) setOpen(value); }}
        data-testid="Dialog__c7323a">
        <DialogContent
          className="max-h-[90vh] w-[calc(100%-2rem)] overflow-y-auto border-border bg-card p-5 text-card-foreground sm:rounded-xl"
          hideClose={saving}
          data-testid="DialogContent__c7323a">
          <DialogHeader
            className="border-b border-border pb-4 pr-6 text-left"
            data-testid="DialogHeader__c7323a">
            <DialogTitle
              className="flex items-center gap-2 text-lg font-semibold"
              data-testid="DialogTitle__c7323a">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <EnvelopeSimpleIcon
                  className="h-5 w-5"
                  aria-hidden="true"
                  data-testid="EnvelopeSimpleIcon__c7323a" />
              </span>
              {ui('invoiceMailSettings')}
            </DialogTitle>
            <DialogDescription className="text-sm" data-testid="DialogDescription__c7323a">
              <span className="font-semibold text-foreground">{data.orgName}</span> · {ui('invoiceMailDescription')}
            </DialogDescription>
          </DialogHeader>
          <MailNotice mail={mail} data-testid="MailNotice__c7323a" />
          {data && (
            <>
              <SettingsForm
                mail={mail}
                saving={saving}
                setSaving={setSaving}
                onCancel={() => setOpen(false)}
                onSave={(saved) => { setOpen(false); onSave(saved); }}
                data-testid="SettingsForm__c7323a" />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function InvoiceInboxEmailSettings({ apiBaseUrl, onHistory }) {
  const ui = useUI();
  const mail = useMail(apiBaseUrl);
  const { data } = mail;
  const [status, setStatus] = useState('');
  const latestCopy = useRef(null);
  const address = data?.enabled ? data.address : null;

  // Clipboard writes cannot be cancelled. Only the latest click on the current address may notify.
  useLayoutEffect(() => () => { latestCopy.current = null; }, [address]);

  async function copy() {
    const attempt = Symbol();
    latestCopy.current = attempt;
    let tone = 'success';
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      tone = 'error';
    }
    if (latestCopy.current !== attempt) return;
    const message = tone === 'success' ? 'invoiceMailCopied' : 'invoiceMailCopyError';
    toast[tone](ui(message), { ...toastOptions(tone), id: COPY_TOAST_ID });
  }

  if (mail.forbidden) return null;
  return (
    <section className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3 text-sm 2xl:px-5 2xl:py-4" data-testid="invoice-inbox-email-card">
      <header className="flex flex-wrap items-center justify-between gap-1.5">
        <h2 className="flex items-center gap-2 font-semibold">
          <EnvelopeSimpleIcon
            className="h-4 w-4 shrink-0"
            aria-hidden="true"
            data-testid="EnvelopeSimpleIcon__c7323a" />
          {ui('invoiceMailSettings')}
        </h2>
        {data && (
          <div className="flex flex-wrap items-center gap-1.5 [&>button]:gap-1 [&>button]:px-2">
            <ConfigureMail
              mail={mail}
              triggerClassName="bg-card"
              onSave={(saved) => { mail.update(saved); setStatus('invoiceMailSaved'); }}
              data-testid="ConfigureMail__c7323a" />
            <Button
              size="sm"
              variant="outline"
              className="bg-card"
              onClick={() => onHistory()}
              data-testid="Button__c7323a">
              <ClockCounterClockwiseIcon
                className="h-4 w-4"
                aria-hidden="true"
                data-testid="ClockCounterClockwiseIcon__c7323a" />
              {ui('invoiceMailHistory')}
            </Button>
          </div>
        )}
      </header>
      <MailNotice mail={mail} data-testid="MailNotice__c7323a" />
      {data && (
        <div className="flex items-center gap-2">
          {address ? (
            <>
              <code className="min-w-0 break-all">{address}</code>
              <Button size="sm" variant="ghost" className="gap-1.5 px-2" onClick={copy} data-testid="Button__c7323a">
                <CopyIcon className="h-4 w-4" aria-hidden="true" data-testid="CopyIcon__c7323a" />{ui('copy')}
              </Button>
            </>
          ) : <span>{ui('invoiceMailDisabled')}</span>}
        </div>
      )}
      {status && <p role="status">{ui(status)}</p>}
      {data?.enabled && data.deliveryReady === false && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-status-warning-foreground">
          {ui('invoiceMailPendingIdentity')}
          <Button
            size="sm"
            variant="outline"
            onClick={() => { setStatus(''); mail.refresh(); }}
            data-testid="invoice-mail-check-delivery">
            {ui('invoiceMailCheckDelivery')}
          </Button>
        </div>
      )}
    </section>
  );
}
