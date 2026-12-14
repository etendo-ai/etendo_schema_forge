import { dirname, resolve } from 'path';
import { createRequire } from 'module';

// ETP-6365: the round flag SVGs of `circle-flags` (`flags/<code>.svg`), found wherever npm installed
// the package (hoisted to the workspace root or local), for `import.meta.glob('circle-flags-svg/*.svg')`
// in the Currency Conversion window. Resolved through the package's package.json. Shared by
// vite.config.js and vitest.config.js so both alias `circle-flags-svg` to the same directory.
export const CIRCLE_FLAGS_DIR = resolve(
  dirname(createRequire(import.meta.url).resolve('circle-flags/package.json')),
  'flags',
);
