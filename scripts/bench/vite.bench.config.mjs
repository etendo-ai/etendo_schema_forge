// ETP-6490: the app-shell Vite config with its own dependency cache, so the benchmark's dev server
// never rewrites tools/app-shell/node_modules/.vite under a running `make dev` (a shared cache makes
// :3100 load React twice). Run from tools/app-shell: `npx vite --config ../../scripts/bench/vite.bench.config.mjs`.
import base from '../../tools/app-shell/vite.config.js';

export default (env) => ({
  ...base(env),
  cacheDir: process.env.BENCH_VITE_CACHE_DIR || 'node_modules/.vite-bench',
});
