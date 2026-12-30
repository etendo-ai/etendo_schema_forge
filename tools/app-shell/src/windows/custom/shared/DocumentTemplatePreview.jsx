import { useEffect, useState } from 'react';
import { useUI } from '@/i18n';
import { requestPrintable } from '@/lib/printables.js';
import PrintablePreviewFrame from './PrintablePreviewFrame.jsx';

/**
 * ETP-5988 — Preview of the document design being edited: a fictitious sales invoice, with the
 * company's own header and logo, rendered with the settings as they are NOW (saved or not) through
 * the same renderer as a real document. A render failure is shown as text, never swallowed.
 *
 * @param {{settings: object}} props
 */
export default function DocumentTemplatePreview({ settings }) {
  const ui = useUI();
  const [html, setHtml] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    requestPrintable({ kind: 'document-preview', format: 'html', settings }, { translate: ui })
      .then((res) => res.text())
      .then((markup) => { if (!cancelled) setHtml(markup); })
      .catch((e) => { if (!cancelled) { setHtml(''); setError(e.message); } });
    return () => { cancelled = true; };
  }, [settings, ui]);

  if (error) {
    return (
      <p className="text-sm text-destructive" data-testid="DocumentTemplatePreview__error">
        {ui('documentTemplatesPreviewFailed')}: {error}
      </p>
    );
  }
  return (
    <PrintablePreviewFrame
      html={html}
      title={ui('documentTemplatesPreviewTitle')}
      pageWidth={794}
      pageHeight={1123}
      testId="DocumentTemplatePreview__frame"
      data-testid="PrintablePreviewFrame__199a01" />
  );
}
