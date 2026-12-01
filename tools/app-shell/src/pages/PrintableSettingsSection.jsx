import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useUI } from '@/i18n';
import {
  DEFAULT_SETTINGS, FONTS, FONT_SIZES, ROW_STRIPES, VARIANTS, currentSettings, saveDocTemplateSettings,
} from '@/lib/docTemplateConfigApi.js';
import { isHexColor, readableInk, softTint } from '@/windows/custom/shared/printableStyle.js';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const VARIANT_LABEL_KEYS = {
  classic: 'documentTemplatesClassic',
  compact: 'documentTemplatesCompact',
  modern: 'documentTemplatesModern',
};
const FONT_LABEL_KEYS = { sans: 'documentTemplatesFontSans', serif: 'documentTemplatesFontSerif', mono: 'documentTemplatesFontMono' };
const FONT_SIZE_LABEL_KEYS = { small: 'documentTemplatesSizeSmall', normal: 'documentTemplatesSizeNormal', large: 'documentTemplatesSizeLarge' };
const STRIPES_LABEL_KEYS = { on: 'documentTemplatesStripesOn', off: 'documentTemplatesStripesOff' };

const PALETTE_BASES = {
  documentTemplatesColorBlue: '#2F5BEA',
  documentTemplatesColorTeal: '#0F766E',
  documentTemplatesColorRed: '#B91C1C',
  documentTemplatesColorOrange: '#C2410C',
  documentTemplatesColorViolet: '#6D28D9',
  documentTemplatesColorNeutral: '#111827',
};
const UNSET = 'default';
const MAX_FOOTER = 500;

/** A select whose first option is "the design's own" (null). */
function ChoiceSelect({ id, value, onChange, options, labelKeys, unsetLabel, disabled, testId }) {
  const ui = useUI();
  return (
    <Select
      value={value ?? UNSET}
      onValueChange={(v) => onChange(v === UNSET ? null : v)}
      disabled={disabled}
      data-testid="Select__3f9ff6">
      <SelectTrigger id={id} data-testid={testId}><SelectValue data-testid="SelectValue__3f9ff6" /></SelectTrigger>
      <SelectContent data-testid="SelectContent__3f9ff6">
        <SelectItem value={UNSET} data-testid="SelectItem__3f9ff6">{unsetLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option} value={option} data-testid="SelectItem__3f9ff6">{ui(labelKeys[option])}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * ETP-5988 — One section of Settings → Printable documents: the design, the common options and a
 * live preview of one kind of printable (the commercial documents, or the list print). Each section
 * keeps its own draft and saves on its own: saving one never touches the other.
 *
 * @param {object} props
 * @param {string} props.id            prefix of the field ids and test ids
 * @param {string} props.title
 * @param {string} props.description
 * @param {string[]} props.docTypes    the document types this section saves together
 * @param {Array} props.configs        the organization's saved configurations
 * @param {boolean} [props.canEditOrganizationLogo] offer a shortcut to the logo upload field
 * @param {boolean} [props.withFooter] offer the footer text (documents only)
 * @param {boolean} [props.stripesOptIn] alternating rows are off unless chosen (the list print)
 * @param {boolean} [props.withShowLogo] offer "show the company logo" (the list print only)
 * @param {Function} props.Preview     preview component, receives `settings`
 * @param {Function} props.apiFetch
 * @param {Function} props.onReload    called after a partial failure to show the server's state
 * @param {boolean} props.loading
 */
export default function PrintableSettingsSection({
  id, title, description, docTypes, configs, canEditOrganizationLogo = false, withFooter = false, withShowLogo = false, stripesOptIn = false, Preview, apiFetch, onReload, loading,
}) {
  const ui = useUI();
  const [saved, setSaved] = useState(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState(DEFAULT_SETTINGS);
  const [saving, setSaving] = useState(false);

  // Keyed by what the server holds for THIS section's types, not by the `configs` array: the page
  // reloads it after any failed save, and a new array for the other tab's save must not wipe this
  // tab's unsaved draft.
  const serverKey = JSON.stringify(currentSettings(configs, docTypes));
  useEffect(() => {
    const settings = JSON.parse(serverKey);
    setSaved(settings);
    setDraft(settings);
  }, [serverKey]);

  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const busy = loading || saving;

  const save = async () => {
    setSaving(true);
    const results = await Promise.allSettled(
      docTypes.map((docType) => saveDocTemplateSettings(apiFetch, docType, draft, { withLogo: false, withFooter })));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) {
      // Some types may have been saved and others not: show the server's state, not ours.
      toast.error(ui('documentTemplatesSaveFailed'), { description: failed.reason?.message });
      await onReload();
    } else {
      setSaved(draft);
      toast.success(ui('documentTemplatesSaved'));
    }
    setSaving(false);
  };

  const color = isHexColor(draft.color) ? draft.color.toUpperCase() : null;
  const customColor = color !== null && !Object.values(PALETTE_BASES).includes(color);

  return (
    <section className="space-y-3" data-testid={`${id}__section`}>
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
        {canEditOrganizationLogo && (
          <Link
            to="/organization#org-logo-upload"
            data-testid={`${id}__organization-logo`}
            className="mt-1 inline-flex text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {ui('documentTemplatesChangeOrganizationLogo')}
          </Link>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card className="self-start" data-testid="Card__3f9ff6">
          <CardContent className="flex flex-col gap-4 p-6" data-testid="CardContent__3f9ff6">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-variant`} data-testid="Label__3f9ff6">{ui('documentTemplatesLabel')}</Label>
              <Select
                value={draft.variant}
                onValueChange={set('variant')}
                disabled={busy}
                data-testid="Select__3f9ff6">
                <SelectTrigger id={`${id}-variant`} data-testid={`${id}__variant`}><SelectValue data-testid="SelectValue__3f9ff6" /></SelectTrigger>
                <SelectContent data-testid="SelectContent__3f9ff6">
                  {VARIANTS.map((variant) => (
                    <SelectItem key={variant} value={variant} data-testid={`${id}__variant-${variant}`}>
                      {ui(VARIANT_LABEL_KEYS[variant])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <Label data-testid="Label__3f9ff6">{ui('documentTemplatesColor')}</Label>
              <div className="flex flex-wrap items-center gap-2" data-testid={`${id}__colors`}>
                <button
                  type="button"
                  className={`h-7 rounded-md border px-2 text-xs ${color ? '' : 'ring-2 ring-primary'}`}
                  onClick={() => set('color')(null)}
                  disabled={busy}
                  aria-pressed={!color}
                  data-testid={`${id}__color-default`}
                >
                  {ui('documentTemplatesColorDefault')}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(PALETTE_BASES).map(([labelKey, base]) => (
                  <button
                    key={labelKey}
                    type="button"
                    aria-pressed={color === base}
                    className="flex flex-col gap-1 rounded-md border p-2 text-left text-xs aria-pressed:ring-2 aria-pressed:ring-primary disabled:opacity-50"
                    onClick={() => set('color')(base)}
                    disabled={busy}
                    data-testid={`${id}__color-${base.slice(1)}`}>
                    {ui(labelKey)}
                    <span aria-hidden="true" className="flex h-5 overflow-hidden rounded border">
                      {Object.entries({ tint: softTint(base), base: base, ink: readableInk(base) }).map(([role, tone]) => (
                        <span key={role} className="flex-1" style={{ backgroundColor: tone }} />
                      ))}
                    </span>
                  </button>
                ))}
              </div>
              <div className={`space-y-2 rounded-md border p-2 ${customColor ? 'ring-2 ring-primary' : ''}`}>
                <label htmlFor={`${id}-custom-color`} className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                  {ui('documentTemplatesColorCustom')}
                  <input
                    id={`${id}-custom-color`}
                    type="color"
                    className="h-7 w-9 shrink-0 cursor-pointer rounded-md border bg-transparent p-0"
                    value={(color ?? '#2F5BEA').toLowerCase()}
                    onChange={(e) => set('color')(e.currentTarget.value.toUpperCase())}
                    disabled={busy}
                    data-testid={`${id}__color-custom`}
                  />
                </label>
                {customColor && (
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-5 flex-1 overflow-hidden rounded border"
                      aria-label={ui('documentTemplatesSelectedPalette')}
                      role="img"
                      data-testid={`${id}__custom-palette`}>
                      {Object.entries({ tint: softTint(color), base: color, ink: readableInk(color) }).map(([role, tone]) => (
                        <span key={role} className="flex-1" style={{ backgroundColor: tone }} />
                      ))}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">{color}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-font`} data-testid="Label__3f9ff6">{ui('documentTemplatesFont')}</Label>
              <ChoiceSelect
                id={`${id}-font`}
                testId={`${id}__font`}
                value={draft.font}
                onChange={set('font')}
                options={FONTS}
                labelKeys={FONT_LABEL_KEYS}
                unsetLabel={ui('documentTemplatesDesignDefault')}
                disabled={busy}
                data-testid="ChoiceSelect__3f9ff6" />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-size`} data-testid="Label__3f9ff6">{ui('documentTemplatesFontSize')}</Label>
              <ChoiceSelect
                id={`${id}-size`}
                testId={`${id}__size`}
                value={draft.fontSize}
                onChange={set('fontSize')}
                options={FONT_SIZES}
                labelKeys={FONT_SIZE_LABEL_KEYS}
                unsetLabel={ui('documentTemplatesDesignDefault')}
                disabled={busy}
                data-testid="ChoiceSelect__3f9ff6" />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-stripes`} data-testid="Label__3f9ff6">{ui('documentTemplatesStripes')}</Label>
              <ChoiceSelect
                id={`${id}-stripes`}
                testId={`${id}__stripes`}
                value={stripesOptIn && draft.rowStripes !== 'on' ? null : draft.rowStripes}
                onChange={set('rowStripes')}
                options={stripesOptIn ? ['on'] : ROW_STRIPES}
                labelKeys={STRIPES_LABEL_KEYS}
                unsetLabel={ui(stripesOptIn ? 'documentTemplatesStripesOff' : 'documentTemplatesDesignDefault')}
                disabled={busy}
                data-testid="ChoiceSelect__3f9ff6" />
            </div>

            {withShowLogo && (
              <label className="flex items-start gap-2 text-sm" htmlFor={`${id}-show-logo`}>
                <input
                  id={`${id}-show-logo`}
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={draft.showLogo === 'on'}
                  onChange={(e) => set('showLogo')(e.target.checked ? 'on' : null)}
                  disabled={busy}
                  data-testid={`${id}__show-logo`}
                />
                <span>
                  {ui('documentTemplatesShowLogo')}
                  <span className="block text-xs text-muted-foreground">{ui('documentTemplatesShowLogoHint')}</span>
                </span>
              </label>
            )}

            {withFooter && (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-footer`} data-testid="Label__3f9ff6">{ui('documentTemplatesFooter')}</Label>
                  <textarea
                    id={`${id}-footer`}
                    className="min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm"
                    maxLength={MAX_FOOTER}
                    value={draft.footerText ?? ''}
                    onChange={(e) => set('footerText')(e.target.value === '' ? null : e.target.value)}
                    disabled={busy}
                    data-testid={`${id}__footer`}
                  />
                  <p className="text-xs text-muted-foreground">{ui('documentTemplatesFooterHint')}</p>
                </div>
            )}

            <Button onClick={save} disabled={busy || !dirty} data-testid={`${id}__save`}>
              {ui('documentTemplatesSave')}
            </Button>
          </CardContent>
        </Card>
        <div className="min-w-0 space-y-2" data-testid={`${id}__preview`}>
          <p className="text-sm font-medium">{ui('documentTemplatesPreviewTitle')}</p>
          <p className="text-xs text-muted-foreground">{ui('documentTemplatesPreviewHint')}</p>
          <Preview settings={draft} data-testid="Preview__3f9ff6" />
        </div>
      </div>
    </section>
  );
}
