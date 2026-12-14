import { CheckIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { CircleFlag } from '@/components/ui/circle-flag.jsx';

export const APP_LOCALES = Object.freeze([
  { code: 'en_US', label: 'English' },
  { code: 'es_ES', label: 'Español' },
]);

/** The language menu's order (Figma, ETP-6365): Español first. */
const MENU_LOCALES = ['es_ES', 'en_US']
  .map((code) => APP_LOCALES.find((entry) => entry.code === code))
  .filter(Boolean);

/** Flag (lowercase ISO 3166 region) of a locale code: `es_ES` -> `es`. No region -> `null`. */
export function localeFlagCode(code) {
  const region = /^[a-z]{2,3}[_-]([A-Za-z]{2})$/.exec(String(code ?? ''))?.[1];
  return region ? region.toLowerCase() : null;
}

/**
 * Language group of the user menu (and the portal's): "Idiomas" heading with no icon, then one row
 * per language with its round flag, label and, on the active one, a soft background and a check.
 * Shared by `UserAvatarButton` and the portal user menu.
 */
export function LanguageMenuSection({ locale, setLocale, testIdFor = (code) => `user-menu-language-${code}`, className = '' }) {
  const ui = useUI();
  return (
    <div role="group" aria-label={ui('userMenuLanguages')} className={className}>
      <p className="px-4 py-1 text-xs leading-6 font-normal tracking-[-0.005em] text-[#6B7280]">
        {ui('userMenuLanguages')}
      </p>
      <div className="px-2">
        {MENU_LOCALES.map((l) => {
          const selected = locale === l.code;
          const flag = localeFlagCode(l.code);
          return (
            <button
              key={l.code}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              onClick={() => setLocale(l.code)}
              data-testid={testIdFor(l.code)}
              data-selected={selected ? 'true' : undefined}
              className={`flex h-8 w-full items-center rounded-md px-2 py-1 text-left text-sm leading-6 font-normal text-[#1B1A1F] transition-colors ${
                selected ? 'bg-[#F3F5F9]' : 'hover:bg-muted/50'
              }`}
            >
              {flag ? (
                <span className="flex w-6 shrink-0 items-center pl-1" aria-hidden="true">
                  <CircleFlag code={flag} className="h-5 w-5" data-testid={`${testIdFor(l.code)}-flag`} />
                </span>
              ) : null}
              <span className="flex-1 px-2">{l.label}</span>
              {selected ? <CheckIcon
                className="mr-1 h-5 w-5 shrink-0 text-[#325CFF]"
                aria-hidden="true"
                data-testid="CheckIcon__e79f3c" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
