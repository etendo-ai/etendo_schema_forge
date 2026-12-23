import { useEffect, useState } from 'react';
import { useUI } from '@/i18n';
import { requestPrintable } from '@/lib/printables.js';
import PrintablePreviewFrame from './PrintablePreviewFrame.jsx';

/**
 * ETP-5988 — Preview of the list-print design being edited: a fictitious list rendered with the
 * settings as they are NOW through the same jsreport template as the print drawer. Always with a
 * configuration, never null: once saved, even an all-unset one is a configured list print (no
 * alternating rows), so the preview must show that, not the print of an organization with none. A render failure
 * is shown as text, never swallowed.
 *
 * @param {{settings: object}} props
 */
export default function ListingTemplatePreview({ settings }) {
  const ui = useUI();
  const [html, setHtml] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    requestPrintable({ kind: 'listing-preview', format: 'html', settings }, { translate: ui })
      .then((res) => res.text())
      .then((markup) => { if (!cancelled) setHtml(markup); })
      .catch((e) => { if (!cancelled) { setHtml(''); setError(e.message); } });
    return () => { cancelled = true; };
  }, [settings, ui]);

  if (error) {
    return (
      <p className="text-sm text-destructive" data-testid="ListingTemplatePreview__error">
        {ui('documentTemplatesPreviewFailed')}: {error}
      </p>
    );
  }
  return (
    <PrintablePreviewFrame
      html={html}
      title={ui('documentTemplatesPreviewTitle')}
      pageWidth={1123}
      pageHeight={794}
      testId="ListingTemplatePreview__frame"
      data-testid="PrintablePreviewFrame__abd9c6" />
  );
}
