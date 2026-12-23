/**
 * Trusted server-side printables. Both the Vite API and the deployed report service call
 * this adapter after validating the request, authorizing access and loading record data.
 * No browser value is evaluated as a renderer option, template, helper, CSS or URL.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  buildCommercialHelpers, buildPrintableManifest, JSREPORT_CHROME_A4,
} from '../../tools/app-shell/src/windows/custom/shared/printableSources.js';
import {
  applyTemplateConfigData, resolveDocumentTemplate,
} from '../../tools/app-shell/src/windows/custom/shared/documentTemplateVariants.js';
import { resolveListingCss } from '../../tools/app-shell/src/windows/custom/shared/printableStyle.js';
import { SAMPLE_INVOICE_DATA } from '../../tools/app-shell/src/windows/custom/shared/documentTemplateSample.js';
import { REPORT_CSS } from './listingCss.js';
import { buildListingHelpers, CSV_TEMPLATE, LISTING_TEMPLATE, SAMPLE_ROWS } from './listingTemplate.js';
import { buildModelHelpers, HTML as MODEL_HTML, CSS as MODEL_CSS } from './model349Template.js';

const locales = join(dirname(fileURLToPath(import.meta.url)), '../../tools/app-shell/src/locales');
const dictionaries = Object.fromEntries(['en_US', 'es_ES', 'es_AR'].map((locale) => {
  const file = join(locales, locale + '.json');
  const { genericLabels } = JSON.parse(readFileSync(file, 'utf8'));
  return [locale, { genericLabels }];
}));
const NUMERIC_TYPES = { number: true, price: true, quantity: true, decimal: true, integer: true };
const LISTING_CHROME = {
  format: 'A4', landscape: true, marginTop: '10mm', marginBottom: '10mm', marginLeft: '10mm', marginRight: '10mm',
};

function template(format, content, helpers, chrome = JSREPORT_CHROME_A4) {
  const recipes = { html: 'html', pdf: 'chrome-pdf', xlsx: 'html-to-xlsx', csv: 'text' };
  if (!Object.hasOwn(recipes, format)) throw new Error('Unknown printable format');
  return {
    content, engine: 'handlebars', helpers, recipe: recipes[format],
    ...(format === 'pdf' && { chrome: { ...chrome } }),
  };
}

function listingSample(labels) {
  return {
    meta: { title: labels.documentTemplatesSampleListTitle, filters: [] },
    columns: [
      { key: 'documentNo', label: labels.documentTemplatesSampleDocNo, type: 'string' },
      { key: 'date', label: labels.documentTemplatesSampleDate, type: 'date' },
      { key: 'partner', label: labels.documentTemplatesSamplePartner, type: 'string' },
      { key: 'status', label: labels.documentTemplatesSampleStatus, type: 'string' },
      { key: 'amount', label: labels.documentTemplatesSampleAmount, type: 'amount' },
    ],
    rows: SAMPLE_ROWS,
  };
}

function imageSource(url) {
  // Only embedded raster images from the authenticated backend can enter an <img>.
  return typeof url === 'string' && /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-zA-Z0-9+/]+=*$/.test(url) ? url : null;
}

function listing(request, { separators, logo }) {
  const { kind, format, locale, settings } = request;
  const labels = dictionaries[locale].genericLabels;
  const { columns, rows, meta } = kind === 'listing-preview' ? listingSample(labels) : request;
  return {
    template: template(format, format === 'csv' ? CSV_TEMPLATE : LISTING_TEMPLATE,
      buildListingHelpers(separators), LISTING_CHROME),
    data: {
      css: resolveListingCss(settings, REPORT_CSS),
      columns,
      rows,
      meta: {
        title: meta.title, filters: meta.filters ?? [], generatedAt: new Date().toISOString(),
        recordCount: rows.length, locale, isXlsx: format === 'xlsx', numericTypes: NUMERIC_TYPES,
        logo: settings?.showLogo === 'on' ? imageSource(logo) : null,
        recordsLabel: labels.records, filtersLabel: labels.filters, totalLabel: labels.total,
        generatedByLabel: labels.reportGeneratedBy, yesLabel: labels.yes, noLabel: labels.no,
      },
    },
  };
}

function sampleInvoice(company, logo) {
  if (!company) return SAMPLE_INVOICE_DATA;
  return {
    ...SAMPLE_INVOICE_DATA,
    companyName: company.name || SAMPLE_INVOICE_DATA.companyName,
    companyAddress1: company.address1, companyAddress2: company.address2,
    companyCityLine: company.cityLine, companyTaxId: company.taxId, companyLogoDataUrl: logo,
  };
}

// Wrap the body of our own trusted HTML layout once, keeping one head and page style.
// Every document runs under its own Handlebars context, including labels and QR data.
export function paginated(content) {
  const start = content.indexOf('<body>');
  const end = content.lastIndexOf('</body>');
  if (start < 0 || end < start) throw new Error('Invalid printable layout');
  return content.slice(0, start + 6)
    + '{{#each documents}}{{#unless @first}}<div style="break-before:page"></div>{{/unless}}'
    + content.slice(start + 6, end) + '{{/each}}' + content.slice(end);
}

function document(request, { documentData, company, logo, separators }) {
  const { kind, locale, settings, format } = request;
  const preview = kind === 'document-preview';
  const spec = preview ? 'sales-invoice' : request.spec;
  const manifest = buildPrintableManifest(spec, { [locale]: dictionaries[locale] });
  const commercial = manifest.family === 'commercial';
  const design = commercial ? settings : null;
  const { template: content, css } = resolveDocumentTemplate(design, manifest.template.content, manifest.css);
  const source = preview ? [sampleInvoice(company, logo)] : documentData;
  const documents = source.map(record => applyTemplateConfigData({
    ...record,
    companyLogoDataUrl: imageSource(record.companyLogoDataUrl),
    ticketbaiQrDataUrl: imageSource(record.ticketbaiQrDataUrl),
    verifactuQrDataUrl: imageSource(record.verifactuQrDataUrl),
    labels: manifest.labels[locale],
  }, design));
  const helpers = commercial ? buildCommercialHelpers(documents[0].rateDecimals, separators) : manifest.helpers;
  const multi = documents.length > 1;
  return {
    template: template(format, multi ? paginated(content) : content, helpers),
    data: multi ? { documents, css } : { ...documents[0], css },
  };
}

function model349({ meta, rows }, { separators }) {
  return {
    template: template('pdf', MODEL_HTML, buildModelHelpers(separators)),
    data: {
      ...meta, operators: rows, css: MODEL_CSS,
      totalOperators: rows.length, totalAmount: rows.reduce((sum, row) => sum + Number(row.base || 0), 0),
      totalRectifOps: 0, totalRectifAmount: 0,
    },
  };
}

export function buildPrintable(request, context = {}) {
  if (!Object.hasOwn(dictionaries, request.locale)) throw new Error('Unknown printable locale');
  switch (request.kind) {
    case 'document':
    case 'document-preview':
      return document(request, context);
    case 'listing':
    case 'listing-preview':
      return listing(request, context);
    case 'model-349':
      return model349(request, context);
    default:
      throw new Error('Unknown printable type');
  }
}
