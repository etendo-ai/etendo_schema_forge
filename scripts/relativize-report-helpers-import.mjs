#!/usr/bin/env node
/**
 * Rewrite the report-i18n import of the report helper modules in an assembled
 * report-server build context, from the published-package specifier to the relative one.
 *
 * WHY THIS EXISTS
 * ---------------
 * `templates/reports/helpers/report-html-helpers.js` imports the shared report-i18n module
 * from the PUBLISHED `@etendo-ai/schema-forge-cli` package. The report-server image does
 * not install that package, but its build context carries core's `cli/src` next to this
 * repo's `templates/`, so there the relative specifier is the one that resolves. Without
 * this rewrite the container dies on startup with `ERR_MODULE_NOT_FOUND` (ETP-4910).
 * Called by `scripts/assemble-report-server-context.sh`.
 *
 * Cross-repo drift between these modules and their moved copies in schema_forge_core is
 * guarded on the core side by `scripts/check-cross-repo-duplicates.mjs` (ETP-4980).
 *
 * Usage:
 *   node scripts/relativize-report-helpers-import.mjs <dir>
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo-relative directory holding the helper modules, in this repo and in the context. */
export const HELPERS_DIR = 'templates/reports/helpers';

/** The helper modules whose import is rewritten, in a stable order. */
export const HELPER_MODULES = ['common.js', 'jsreport-helpers.js', 'report-html-helpers.js'];

/** The report-i18n import as committed in this repo (published package). */
export const PACKAGE_IMPORT_LINE =
  "import { RETURN_LABELS, DOC_TYPE_LABEL_OVERRIDES } from '@etendo-ai/schema-forge-cli/src/report-i18n.js';";

/** The same import in the relative form that resolves inside the assembled context. */
export const RELATIVE_IMPORT_LINE =
  "import { RETURN_LABELS, DOC_TYPE_LABEL_OVERRIDES } from '../../../cli/src/report-i18n.js';";

/**
 * CRLF is a checkout artifact, not a content difference.
 *
 * @param {string} text Raw module source.
 * @returns {string} The same source with `\r\n` collapsed to `\n`.
 */
export function normalizeNewlines(text) {
  return text.replace(/\r\n/g, '\n');
}

/**
 * Rewrite module source from the package import to the relative one. A module that does
 * not carry the package import is returned unchanged apart from line endings.
 *
 * @param {string} text Raw module source.
 * @returns {string} The source with the relative report-i18n import.
 */
export function toRelativeImport(text) {
  return normalizeNewlines(text).split(PACKAGE_IMPORT_LINE).join(RELATIVE_IMPORT_LINE);
}

/**
 * Rewrite the report-i18n import of every helper module already present under `dir`, in
 * place. Idempotent; a module without the package import is left untouched.
 *
 * @param {string} dir Root of the tree to rewrite (the assembled context, e.g.).
 * @returns {string[]} The modules that were rewritten.
 */
export function relativizeImport(dir) {
  const rewritten = [];
  for (const name of HELPER_MODULES) {
    const target = join(dir, HELPERS_DIR, name);
    if (!existsSync(target)) continue;
    const current = readFileSync(target, 'utf8');
    const relative = toRelativeImport(current);
    if (relative === current) continue;
    writeFileSync(target, relative);
    rewritten.push(name);
  }
  return rewritten;
}

/** CLI entry point: `node scripts/relativize-report-helpers-import.mjs <dir>`. */
function main(argv) {
  const dir = argv[0];
  if (!dir) {
    console.error('usage: node scripts/relativize-report-helpers-import.mjs <dir>');
    process.exitCode = 2;
    return;
  }
  const root = resolve(dir);
  const rewritten = relativizeImport(root);
  console.log(
    rewritten.length
      ? `relative report-i18n import written for: ${rewritten.join(', ')} (under ${root})`
      : `no helper module under ${root} needed the import rewrite`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
