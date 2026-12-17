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

async function showsCustomFieldsTab(spec) {
  const load = contractLoaderBySpec.get(spec);
  if (!load) return false;
  const contract = (await load()).default;
  return isCustomFieldsWindow((contract?.frontendContract ?? contract)?.window);
}

/** The targets whose window shows the Custom fields tab, in their order. */
export async function keepTargetsWithTab(targets) {
  const shown = await Promise.all(targets.map(target => showsCustomFieldsTab(target.spec)));
  return targets.filter((_, index) => shown[index]);
}
