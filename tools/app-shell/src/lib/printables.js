import { apiFetch } from '@etendo-ai/app-shell-core/auth/api';
import { getStoredLocale } from '@etendo-ai/app-shell-core/i18n';

// Only settings exposed by the editor may accompany a request. In particular a
// loaded configuration also carries metadata that the renderer must never use.
export function printableSettings(config) {
  if (!config) return undefined;
  const { variant, color, font, fontSize, rowStripes, showLogo, footerText } = config;
  return { variant, color, font, fontSize, rowStripes, showLogo, footerText };
}

async function postRender(fetchReport, path, request, token, translate) {
  let response;
  try {
    response = await fetchReport(path, {
      method: 'POST', baseUrl: '', token, timeout: 0,
      body: JSON.stringify(request),
    });
  } catch {
    throw new Error(translate('reportServiceUnavailable'));
  }
  const contentType = response.headers?.get('content-type')?.split(';')[0];
  if (!response.ok || (request.format === 'pdf' && contentType !== 'application/pdf')) {
    // Renderer errors can contain a document. Never echo the upstream body.
    const message = translate(request.format === 'pdf' ? 'pdfGenerationFailed' : 'actionFailed');
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response;
}

export function requestPrintable(request, { token, translate = (key) => key, fetchReport = apiFetch } = {}) {
  return postRender(fetchReport, '/api/reports/printables', {
    ...request, locale: getStoredLocale(), settings: printableSettings(request.settings),
  }, token, translate);
}

export async function requestDocumentPdf(spec, recordIds, { settings, token, translate, showExchangeRate } = {}) {
  const response = await requestPrintable({
    kind: 'document', format: 'pdf', spec, recordIds, settings,
    ...(showExchangeRate && { showExchangeRate: true }),
  }, { token, translate });
  return response.blob();
}

/** Existing print-* artifacts own their templates. Multiple records are paginated on the server. */
export async function requestReportPdf(reportId, documentIds, { fetchReport = apiFetch, token, translate } = {}) {
  const params = documentIds.length === 1 ? { documentId: documentIds[0] } : { documentIds };
  const response = await postRender(fetchReport, `/api/reports/${reportId}/render`, {
    format: 'pdf', params, locale: getStoredLocale(),
  }, token, translate ?? ((key) => key));
  return response.blob();
}
