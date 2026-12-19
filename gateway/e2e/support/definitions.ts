// @covers gateway/src/public-api/custom-fields.ts
// Seeds a custom field definition for a suite that needs one the tenant does not have (a mandatory
// one). The public API cannot create definitions (docs/public-api.md 4.14), so this goes through the
// app's own NEO endpoint (Settings -> Custom fields: spec `attribute-definition`) with the NEO token
// of the SAME API key the suite already holds (the client_credentials exchange the gateway does).
// It needs the NEO base URL (PUBLIC_API_E2E_NEO_URL, set by scripts/public-api-e2e-ci.mjs); without it
// or when the key's role may not write the definition, `seedDefinition` answers `{ skipReason }`.
import { MAIN_KEY } from './env.ts';

const NEO_URL = process.env.PUBLIC_API_E2E_NEO_URL?.trim().replace(/\/+$/, '');
const DEFINITION = '/sws/neo/attribute-definition/attributeDefinition';
/** ETGO_SF_SPEC of each window (module data, the same in every environment). */
const SPEC_IDS = {
  'sales-order': '5B0AC92CA0804E219BB2AEB6CE856C4C',
  product: '666574323DCC40D980C937AE6B34935D',
} as const;
const OPTION = '/sws/neo/attribute-definition/enumOption';

export interface SeededDefinition {
  id: string;
  code: string;
  /** Marks the definition mandatory or not; it only binds while active. */
  setMandatory(mandatory: boolean): Promise<void>;
  /** Leaves the tenant as found: clears `mandatory` and deactivates (retried once, throws naming the code if it fails), then tries to delete. */
  cleanup(): Promise<void>;
}

let token: Promise<string | undefined> | undefined;

async function neoToken(): Promise<string | undefined> {
  const [clientId, ...secret] = MAIN_KEY.split(':');
  const res = await fetch(`${NEO_URL}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret.join(':') }).toString(),
  });
  if (res.status !== 200) return undefined;
  return ((await res.json()) as { access_token?: string }).access_token;
}

async function neo(method: string, path: string, body?: unknown) {
  token ??= neoToken();
  const bearer = await token;
  if (!bearer) return { status: 401, json: undefined as any };
  const res = await fetch(`${NEO_URL}${path}`, {
    method,
    headers: { Accept: 'application/json', Authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, json };
}

const CODE_PREFIX = 'CF_E2E_';

/** Makes a definition stop binding: not mandatory, not active. Reads it first (NEO wants its `updated`). */
async function neutralize(id: string, label: string): Promise<void> {
  const read = await neo('GET', `${DEFINITION}/${id}`);
  const updated: string | undefined = read.json?.response?.data?.[0]?.updated;
  if (!updated) throw new Error(`the definition ${label} could not be read (${read.status})`);
  const res = await neo('PATCH', `${DEFINITION}/${id}`, { mandatory: false, active: false, updated });
  if (res.status !== 200) throw new Error(`PATCH of the definition ${label} answered ${res.status}`);
}

/** Definitions of an earlier run (CF_E2E_*) that still bind: a crashed run must not break this one. */
let leftovers: Promise<void> | undefined;

/** Once per process: a later seed of the same run must not deactivate the definitions seeded before it. */
function neutralizeLeftoversOnce(): Promise<void> {
  leftovers ??= neutralizeLeftovers().catch(() => {});
  return leftovers;
}

async function neutralizeLeftovers(): Promise<void> {
  const list = await neo('GET', `${DEFINITION}?_startRow=0&_endRow=500`);
  const rows: Array<{ id: string; searchKey?: string; active?: boolean; mandatory?: boolean }> = list.json?.response?.data ?? [];
  for (const row of rows) {
    if (row.searchKey?.startsWith(CODE_PREFIX) && (row.active || row.mandatory)) await neutralize(row.id, row.searchKey);
  }
}

export async function seedDefinition(
  window: keyof typeof SPEC_IDS,
  attributes: { code: string; name: string; dataType: 'T' | 'N' | 'D' | 'L'; sequenceNumber?: number; options?: string[] },
): Promise<SeededDefinition | { skipReason: string }> {
  if (!NEO_URL) return { skipReason: 'PUBLIC_API_E2E_NEO_URL is not set: the suite cannot seed a custom field definition (scripts/public-api-e2e-ci.mjs sets it)' };
  await neutralizeLeftoversOnce();
  const post = await neo('POST', DEFINITION, {
    spec: SPEC_IDS[window], searchKey: attributes.code, name: attributes.name, dataType: attributes.dataType,
    sequenceNumber: attributes.sequenceNumber ?? 99, active: true, mandatory: false,
  });
  let id: string | undefined = post.json?.response?.data?.[0]?.id;
  if (post.status === 200 && !id) {
    // Created but unreadable answer: find it by its search key so it cannot stay behind, binding.
    const list = await neo('GET', `${DEFINITION}?_startRow=0&_endRow=500`);
    const found = (list.json?.response?.data ?? []).find((row: { searchKey?: string }) => row.searchKey === attributes.code);
    if (found) await neutralize(found.id, attributes.code).catch(() => {});
    return { skipReason: `the definition ${attributes.code} was created but its id could not be read from the answer; it was deactivated` };
  }
  if (post.status !== 200 || !id) {
    return { skipReason: `the API key may not create a custom field definition through NEO (POST answered ${post.status}), so the mandatory case cannot be seeded` };
  }
  // A list needs its options: each one is a NEO enumOption keyed by its upper-cased label.
  for (const [index, label] of (attributes.options ?? []).entries()) {
    const option = await neo('POST', OPTION, { attributeDefinition: id, value: label.toUpperCase(), name: label, sequenceNumber: (index + 1) * 10 });
    if (option.status !== 200) {
      await neutralize(id, attributes.code).catch(() => {});
      return { skipReason: `the option ${label} of ${attributes.code} could not be created (POST answered ${option.status}); the definition was deactivated` };
    }
  }
  // NEO updates carry the `updated` of the record as it was read (optimistic concurrency).
  const update = async (changes: Record<string, unknown>) => {
    const read = await neo('GET', `${DEFINITION}/${id}`);
    const updated: string | undefined = read.json?.response?.data?.[0]?.updated;
    if (!updated) throw new Error(`the seeded definition ${attributes.code} could not be read (${read.status})`);
    const res = await neo('PATCH', `${DEFINITION}/${id}`, { ...changes, updated });
    if (res.status !== 200) throw new Error(`PATCH of the seeded definition ${attributes.code} answered ${res.status}`);
  };
  return {
    id,
    code: attributes.code,
    setMandatory: (mandatory) => update({ mandatory }),
    async cleanup() {
      // Everything rests on this PATCH (a definition with values cannot be deleted): a mandatory,
      // active definition left on the persistent account would break every later completion.
      try {
        await neutralize(id!, attributes.code);
      } catch {
        try {
          await neutralize(id!, attributes.code);
        } catch (error) {
          throw new Error(`could not deactivate the seeded custom field ${attributes.code} (id ${id}): it may still be mandatory and active, `
            + `which refuses every sales order completion; deactivate it in Settings -> Custom fields. ${(error as Error).message}`);
        }
      }
      await neo('DELETE', `${DEFINITION}/${id}`).catch(() => {});
    },
  };
}
