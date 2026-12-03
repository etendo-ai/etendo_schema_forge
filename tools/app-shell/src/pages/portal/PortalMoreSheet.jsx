import {
  ArrowLeftIcon, CaretRightIcon, CheckIcon, TranslateIcon, UserCircleIcon, XIcon,
} from '@phosphor-icons/react';
import { useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { useLocaleSwitch, useUI } from '@/i18n';
import { cn } from '@/lib/utils';
import { Sheet, SheetOverlay, SheetPortal } from '@/components/ui/sheet';
import { APP_LOCALES } from '@/components/LanguageMenuSection.jsx';
import { usePortalClientId, usePortalEtendoClick } from './PortalBits.jsx';
import { etendoLinkFor } from './portalMarketingLinks.js';

/*
 * The mobile "Más" bottom sheet and its "Idioma" step (designer's frames "Bottom Sheet Más" /
 * "Bottom Sheet Idioma", 2026-12-03; CSS from the Figma). Built on the app's `Sheet` (Radix
 * Dialog): role=dialog, aria-modal, focus trap, Escape and a click on the dimmed page close it.
 * Opening focuses the sheet itself, so no button shows a focus ring until the keyboard moves.
 *
 * Figma: 16px from the sides and 28px from the bottom, white, radius 26, a 32×4 #E3E7EC handle 8px
 * from the top, a 68px header (padding 20, 600 20/28 title), the close X 8px from the top right
 * corner, blocks with 20px side padding, 52px menu items, a 16px 20px footer. The "Idioma" step has
 * no CSS of its own yet and reuses these. Still picked by us: the page dim (app scrim at 35%), the
 * slide-in, the back button's place, and the "Idioma" body's spacing.
 */

/** The languages the portal offers, in the design's order (Español first; no Português). */
const PORTAL_LANGUAGES = ['es_ES', 'en_US']
  .map((code) => APP_LOCALES.find((entry) => entry.code === code))
  .filter(Boolean);

const SHEET_CONTENT = [
  'fixed inset-x-4 bottom-7 z-50 flex max-h-[85vh] flex-col overflow-hidden rounded-[26px] bg-white',
  'text-[#1B1A1F] outline-none md:hidden',
  'motion-safe:data-[state=open]:[animation:slide-in-from-bottom_200ms_ease-out]',
].join(' ');

/** A 40px round icon button of the sheet's header (close, back): no background, keyboard ring only. */
const ICON_BUTTON = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#81848F] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The Figma's "_Base Menu Item": 52px, padding 4px 8px. */
const MENU_ITEM = 'flex h-[52px] w-full items-center rounded-lg px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The sheet's header: an optional back arrow, the title, and the X 8px from the corner. */
function SheetHeader({ title, onBack, onClose }) {
  const ui = useUI();
  return (
    <div className="relative flex h-[68px] shrink-0 items-center gap-1 p-5">
      {onBack ? (
        <button type="button" aria-label={ui('back')} onClick={onBack} className={cn(ICON_BUTTON, '-my-2 -ml-3')} data-testid="portal-language-back">
          <ArrowLeftIcon size={22.22} aria-hidden="true" data-testid="ArrowLeft__618ff3" />
        </button>
      ) : null}
      <DialogPrimitive.Title className="min-w-0 flex-1 truncate pr-8 text-xl font-semibold leading-7 tracking-[-0.005em] text-[#1B1A1F] [font-family:inherit]">
        {title}
      </DialogPrimitive.Title>
      <button type="button" aria-label={ui('close')} onClick={onClose} className={cn(ICON_BUTTON, 'absolute right-2 top-2')} data-testid="portal-more-close">
        <XIcon size={22.22} aria-hidden="true" data-testid="X__618ff3" />
      </button>
    </div>
  );
}

/**
 * The footer of both steps: a top rule and "Creado con etendo.ai" as plain text, like the top band
 * (user decision 2026-12-03); the same link as the band (`learnMore`, with `portal_ref`), counted as
 * a `mobile` Etendo click.
 */
function SheetFooter() {
  const ui = useUI();
  const href = etendoLinkFor('learnMore', usePortalClientId());
  const countClick = usePortalEtendoClick();
  return (
    <div className="shrink-0 border-t border-[#E3E7EC] px-5 py-4 text-center">
      <a
        href={href}
        onClick={() => countClick('learnMore', 'mobile')}
        target="_blank"
        rel="noopener noreferrer"
        className="text-xs leading-4 tracking-[-0.005em] text-[#6B7280] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="portal-more-created-with"
      >
        {ui('portalCreatedWithEtendoAi')}
      </a>
    </div>
  );
}

/** One "_Base Menu Item": leading 20px icon, label (and supporting text), trailing caret. */
function MenuItem({
  Icon, label, supporting = null, onClick, testId, supportingTestId,
}) {
  return (
    <button type="button" onClick={onClick} className={cn(MENU_ITEM, 'hover:bg-[#F3F5F9]')} data-testid={testId}>
      <span className="flex shrink-0 pl-1">
        <Icon size={20} className="text-[#81848F]" aria-hidden="true" data-testid="Icon__618ff3" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col pl-2 pr-4">
        <span className="truncate text-sm leading-6 text-[#1B1A1F]">{label}</span>
        {supporting ? (
          <span className="truncate text-xs leading-5 tracking-[-0.005em] text-[#6B7280]" data-testid={supportingTestId}>{supporting}</span>
        ) : null}
      </span>
      <span className="flex shrink-0 pr-1">
        <CaretRightIcon size={20} className="text-[#81848F]" aria-hidden="true" data-testid="CaretRight__618ff3" />
      </span>
    </button>
  );
}

/** The "Cuenta" card: the customer's name and email (`/me`), on #F3F5F9. */
function AccountCard({ name, email }) {
  const ui = useUI();
  return (
    <div className="px-5">
      <div className="flex flex-col gap-2 rounded-2xl bg-[#F3F5F9] p-4" data-testid="portal-more-user">
        <span className="text-sm leading-5 text-[#6B7280]">{ui('account')}</span>
        <div className="flex min-w-0 items-center gap-2" data-testid="portal-user-menu-header">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F5F9]">
            <UserCircleIcon size={24} className="text-[#9A9CA8]" aria-hidden="true" data-testid="UserCircle__618ff3" />
          </span>
          <span className="flex min-w-0 flex-col">
            {name ? <span className="-my-0.5 truncate text-sm leading-5 text-[#40465C]" title={name}>{name}</span> : null}
            {email ? (
              <span className="truncate text-base font-medium leading-6 tracking-[-0.005em] text-[#1B1A1F]" title={email} data-testid="portal-user-menu-email">{email}</span>
            ) : null}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * "Más": the kinds outside the bottom bar (not in the Figma; a menu block above the account, in
 * the same item style), the account card and "Preferencias" → "Idioma".
 */
function MoreStep({ kinds, identity, onKind, onLanguage }) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const current = APP_LOCALES.find((entry) => entry.code === locale) ?? PORTAL_LANGUAGES[0];
  const name = identity?.businessPartnerName;
  const email = identity?.email;
  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      {kinds.length > 0 ? (
        <div className="flex flex-col px-5 pb-3 pt-2" data-testid="portal-more-kinds">
          {kinds.map(({ kind, Icon, label }) => (
            <MenuItem
              key={kind}
              Icon={Icon}
              label={label}
              onClick={() => onKind(kind)}
              testId={`portal-bottom-nav-${kind.toLowerCase()}`}
              data-testid="MenuItem__618ff3" />
          ))}
        </div>
      ) : null}
      {name || email ? <AccountCard name={name} email={email} data-testid="AccountCard__618ff3" /> : null}
      <div className="flex flex-col px-5 pb-3 pt-2">
        <span className="flex h-8 items-center px-4 py-1 text-xs leading-6 tracking-[-0.005em] text-[#6B7280]">{ui('portalPreferences')}</span>
        <MenuItem
          Icon={TranslateIcon}
          label={ui('language')}
          supporting={current.label}
          onClick={onLanguage}
          testId="portal-more-language"
          supportingTestId="portal-more-language-current"
          data-testid="MenuItem__618ff3" />
      </div>
    </div>
  );
}

/**
 * "Idioma": the portal's languages with the current one checked; "Aplicar idioma" stays disabled
 * until another one is picked, then switches through the portal's language switch and goes back
 * to "Más" (now in the new language).
 */
function LanguageStep({ onApplied }) {
  const ui = useUI();
  const { locale, setLocale } = useLocaleSwitch();
  const active = PORTAL_LANGUAGES.some((entry) => entry.code === locale) ? locale : PORTAL_LANGUAGES[0].code;
  const [picked, setPicked] = useState(active);
  const changed = picked !== active;
  const apply = () => {
    if (!changed || !setLocale) return;
    setLocale(picked);
    onApplied();
  };
  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-5 pb-4">
      <p className="text-sm font-medium leading-5 text-[#1B1A1F]">{ui('portalLanguageSheetHint')}</p>
      <div role="radiogroup" aria-label={ui('language')} className="flex flex-col">
        {PORTAL_LANGUAGES.map((entry) => {
          const selected = picked === entry.code;
          return (
            <button
              key={entry.code}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setPicked(entry.code)}
              className={cn(MENU_ITEM, selected ? 'bg-[#F3F5F9]' : 'hover:bg-[#F3F5F9]')}
              data-testid={`portal-language-${entry.code.slice(0, 2).toLowerCase()}`}
            >
              <span className="min-w-0 flex-1 truncate pl-1 pr-4 text-sm leading-6 text-[#1B1A1F]">{entry.label}</span>
              {selected ? (
                <span className="flex shrink-0 pr-1">
                  <CheckIcon size={20} className="text-[#325CFF]" aria-hidden="true" data-testid="Check__618ff3" />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <p className="text-xs leading-4 tracking-[-0.005em] text-[#6B7280]">{ui('portalLanguageAppliesEverywhere')}</p>
      <button
        type="button"
        onClick={apply}
        disabled={!changed}
        className="flex h-10 w-full items-center justify-center rounded-full bg-[#325CFF] px-3 py-2 text-sm font-medium leading-6 text-white hover:bg-[#2849CC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-[#B0BEFF]"
        data-testid="portal-language-apply"
      >
        <span className="px-2">{ui('portalApplyLanguage')}</span>
      </button>
    </div>
  );
}

/**
 * The mobile "Más" bottom sheet (replaces the 2026-11-25 popover). `kinds`: the document kinds the
 * bottom bar does not show (`{ kind, Icon, label }`), opening their lists; then the customer's
 * account card and "Idioma", which opens the language step.
 */
export default function PortalMoreSheet({
  open, onOpenChange, kinds, identity, onKind,
}) {
  const ui = useUI();
  const [step, setStep] = useState('more');
  const changeOpen = (next) => {
    if (!next) setStep('more');
    onOpenChange(next);
  };
  const language = step === 'language';
  return (
    <Sheet open={open} onOpenChange={changeOpen} data-testid="Sheet__618ff3">
      <SheetPortal data-testid="SheetPortal__618ff3">
        <SheetOverlay className="bg-[hsl(var(--scrim)/0.35)] md:hidden" data-testid="portal-more-backdrop" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={SHEET_CONTENT}
          // Focus the sheet, not its first button: no focus ring shows on open (keyboard focus
          // still moves into the sheet and stays trapped there).
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            event.currentTarget?.focus?.();
          }}
          data-testid="portal-more-menu">
          <span className="absolute left-1/2 top-2 h-1 w-8 -translate-x-1/2 rounded-[20px] bg-[#E3E7EC]" aria-hidden="true" />
          <SheetHeader
            title={language ? ui('language') : ui('portalMore')}
            onBack={language ? () => setStep('more') : null}
            onClose={() => changeOpen(false)}
            data-testid="SheetHeader__618ff3" />
          {language ? (
            <LanguageStep onApplied={() => setStep('more')} data-testid="LanguageStep__618ff3" />
          ) : (
            <MoreStep
              kinds={kinds}
              identity={identity}
              onKind={onKind}
              onLanguage={() => setStep('language')}
              data-testid="MoreStep__618ff3" />
          )}
          <SheetFooter data-testid="SheetFooter__618ff3" />
        </DialogPrimitive.Content>
      </SheetPortal>
    </Sheet>
  );
}
