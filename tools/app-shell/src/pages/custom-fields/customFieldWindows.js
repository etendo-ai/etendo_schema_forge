import { isCustomFieldsWindow } from '@/components/custom-fields/customFieldColumns.js';

/**
 * ETP-6592 — the Settings page offers a window only if a user can see its custom fields: the window ships in the
 * app and opts into `window.customFields` (the same contract flag that adds its Custom fields tab). The backend
 * accepts more windows than that (`?attributeTargets=true`); the rest stay reachable through the API only.
 *
 * Vite-only (import.meta.glob), kept out of customFieldsApi.js so the API helpers stay importable from Node (E2E).
 */
const contractLoaderBySpec = new Map(
  Object.entries(import.meta.glob('@generated/*/contract.json'))
    .map(([path, load]) => [path.split('/').at(-2), load]),
);

async function showsCustomFieldsTab(spec, loaders) {
  const load = loaders.get(spec);
  if (!load) return false;
  // A contract chunk that fails to load hides only its window, as WindowLoader does, not the whole page.
  const contract = await load().then(mod => mod.default, () => null);
  return isCustomFieldsWindow((contract?.frontendContract ?? contract)?.window);
}

/**
 * The targets whose window shows the Custom fields tab, in their order.
 * `loaders` (spec → contract module loader) defaults to the generated contracts; tests pass their own.
 */
export async function keepTargetsWithTab(targets, loaders = contractLoaderBySpec) {
  const shown = await Promise.all(targets.map(target => showsCustomFieldsTab(target.spec, loaders)));
  return targets.filter((_, index) => shown[index]);
}
