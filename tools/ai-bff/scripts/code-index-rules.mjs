/**
 * What goes into the local code index (flag `support-code-index`): shallow copies of the source trees the
 * support agent needs to read how the product behaves, never binaries, build output or secrets.
 *
 * Pure rules (no file system): `includeFile(repo, path, size)` decides one file of one repository, with the
 * path relative to that repository's root. The builder (build-code-index.mjs) walks the files and the tests
 * (test/codeIndex.test.js) pin the rules.
 */

export const REPOS = ['etendo_core', 'com.etendoerp.go', 'schema_forge'];

/** Larger files are generated or data dumps, not code a person reads... */
export const MAX_FILE_BYTES = 400_000;
/** ...except the application-dictionary tables allowed below (AD_MESSAGE alone is 1.8 MB of error texts). */
export const MAX_SOURCEDATA_BYTES = 3_000_000;

/** Never copied, wherever they are: the same shapes the core's SupportCodeSearch.SECRET_PATH drops. */
export const SECRET_PATH = /(^|\/)(\.env[^/]*|[^/]*\.(pem|key|p12|pfx|jks|keystore|crt)|[^/]*secrets?[^/]*|[^/]*credentials?[^/]*|id_[rd]sa[^/]*|[^/]*\.tfstate|[^/]*\.tfvars|\.npmrc|\.netrc|\.ssh|\.aws|\.gnupg)(\/|$)/i;

/**
 * Directories that are never source, at any depth. Not `lib`, `web` or `build`: they are real package names in
 * the Java and JS trees (tools/app-shell/src/lib, org.openbravo...web); every repository rule below already
 * names the trees it takes, which leaves out each repository's own web, lib, build and referencedata roots.
 */
const SKIP_DIR = /(^|\/)(node_modules|\.git|coverage|\.gradle|\.next|dist)(\/|$)/;

const SKIP_FILE = /(\.min\.js|\.map|\.snap|\.lock|\.jar|\.class|\.png|\.jpg|\.jpeg|\.gif|\.ico|\.svg|\.woff2?|\.ttf|\.pdf|\.zip|\.gz|\.xlsx?|\.jrxml|\.jasper)$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i;

const CODE = /\.(java|xsql|sql|groovy|kt)$/i;
const JS = /\.(js|jsx|mjs|ts|tsx)$/i;

/**
 * Application-dictionary tables (sourcedata) worth reading: messages, processes, lists, validations, selectors,
 * callouts, element names and the Etendo Go specs. AD_COLUMN, AD_FIELD, AD_TAB, menus and trees are
 * megabytes of layout that only add noise.
 */
const SOURCEDATA_ALLOW = /^(AD_MESSAGE|AD_PROCESS|AD_PROCESS_PARA|AD_REF_LIST|AD_REF_TABLE|AD_VAL_RULE|AD_CALLOUT|AD_MODEL_OBJECT|AD_MODEL_OBJECT_MAPPING|AD_PREFERENCE|AD_ELEMENT|AD_TABLE|AD_WINDOW|OBUIAPP_PROCESS|OBUIAPP_PARAMETER|OBUISEL_SELECTOR|OBUISEL_SELECTOR_FIELD|ETGO_[A-Z0-9_]+|ETAPI_[A-Z0-9_]+)\.xml$/;

const DB_MODEL = /(^|\/)src-db\/database\/model\/.+\.(xml|sql)$/;
const DB_SOURCEDATA = /(^|\/)src-db\/database\/sourcedata\/([^/]+\.xml)$/;

/** A Java / SQL source tree: `src`, `src-core`, `src-util` at the repo root or under a module of modules_core. */
const JAVA_TREE = /^(modules_core\/[^/]+\/)?(src|src-core|src-util)\//;

function dbFile(path) {
  if (DB_MODEL.test(path)) return true;
  const m = DB_SOURCEDATA.exec(path);
  return Boolean(m) && SOURCEDATA_ALLOW.test(m[2]);
}

/** Generated sources (javasqlc output of the module scripts under src-util/.../build): copies of what the .xsql say. */
const GENERATED = /(^|\/)src-util\/[^/]+\/build\//;

function etendoCore(path) {
  if (GENERATED.test(path)) return false;
  if (path.startsWith('modules_core/')) {
    return JAVA_TREE.test(path) ? CODE.test(path) : /^modules_core\/[^/]+\/src-db\//.test(path) && dbFile(path);
  }
  if (JAVA_TREE.test(path)) return CODE.test(path);
  return path.startsWith('src-db/') && dbFile(path);
}

function goModule(path) {
  if (/^(src|src-util|src-test)\//.test(path)) return CODE.test(path);
  return path.startsWith('src-db/') && dbFile(path);
}

function schemaForge(path) {
  if (/^tools\/app-shell\/src\//.test(path)) return JS.test(path);
  if (/^gateway\/src\//.test(path)) return JS.test(path);
  if (/^cli\/src\//.test(path)) return JS.test(path) || /\/data-fixes\/sql\/.+\.sql$/.test(path);
  // The decisions of each window and its custom / generated front end: they state what is editable, required, derived.
  // (contract.json is the generated API description: megabytes of schema, no behaviour.)
  if (/^artifacts\/[^/]+\//.test(path)) return /\/decisions\.json$/.test(path) || JS.test(path);
  return false;
}

const BY_REPO = { etendo_core: etendoCore, 'com.etendoerp.go': goModule, schema_forge: schemaForge };

/**
 * Whether the file goes into the index.
 *
 * @param {string} repo one of {@link REPOS}
 * @param {string} path relative to the repository root, with forward slashes
 * @param {number} size bytes
 */
export function includeFile(repo, path, size = 0) {
  const rule = BY_REPO[repo];
  if (!rule || typeof path !== 'string' || !path || path.startsWith('/') || path.split('/').includes('..')) return false;
  if (size > (DB_SOURCEDATA.test(path) ? MAX_SOURCEDATA_BYTES : MAX_FILE_BYTES)) return false;
  if (SECRET_PATH.test(path) || SKIP_DIR.test(path) || SKIP_FILE.test(path)) return false;
  return rule(path);
}

/** Sparse-checkout patterns (gitignore style) so a URL build downloads only the trees the rules can use. */
export const SPARSE = {
  etendo_core: ['/src/', '/src-core/', '/src-util/', '/src-db/database/model/', '/src-db/database/sourcedata/', '/modules_core/', '!/modules_core/*/web/', '!/modules_core/*/referencedata/'],
  'com.etendoerp.go': ['/src/', '/src-util/', '/src-test/', '/src-db/database/model/', '/src-db/database/sourcedata/'],
  schema_forge: ['/tools/app-shell/src/', '/gateway/src/', '/cli/src/', '/artifacts/'],
};
