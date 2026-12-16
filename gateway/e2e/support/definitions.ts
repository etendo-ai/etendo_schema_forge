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
} as const;

export interface SeededDefinition {
  id: string;
  code: string;
  /** Marks the definition mandatory or not; it only binds while active. */
  setMandatory(mandatory: boolean): Promise<void>;
  /** Leaves the tenant as found: deletes the definition, or, when it holds values, deactivates it and clears `mandatory`. */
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

export async function seedDefinition(
  window: keyof typeof SPEC_IDS,
  attributes: { code: string; name: string; dataType: 'T' | 'N' | 'D' | 'L'; sequenceNumber?: number },
): Promise<SeededDefinition | { skipReason: string }> {
  if (!NEO_URL) return { skipReason: 'PUBLIC_API_E2E_NEO_URL is not set: the suite cannot seed a custom field definition (scripts/public-api-e2e-ci.mjs sets it)' };
  const post = await neo('POST', DEFINITION, {
    spec: SPEC_IDS[window], searchKey: attributes.code, name: attributes.name, dataType: attributes.dataType,
    sequenceNumber: attributes.sequenceNumber ?? 99, active: true, mandatory: false,
  });
  const id: string | undefined = post.json?.response?.data?.[0]?.id;
  if (post.status !== 200 || !id) {
    return { skipReason: `the API key may not create a custom field definition through NEO (POST answered ${post.status}), so the mandatory case cannot be seeded` };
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
      // Order matters: a definition that is not mandatory can no longer refuse any completion.
      await update({ mandatory: false, active: false }).catch(() => {});
      await neo('DELETE', `${DEFINITION}/${id}`).catch(() => {});
    },
  };
}
