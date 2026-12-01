// ETP-6490: minimal NEO client for the benchmark scripts (Node, outside the SPA): account login →
// environment → NEO JWT, then JSON requests against /sws/neo. Errors throw with the response body.
const json = async (res) => {
  const text = await res.text();
  try { return text ? JSON.parse(text) : null; } catch { return { raw: text }; }
};

export async function connect({ baseUrl, email, password }) {
  const login = await fetch(`${baseUrl}/sws/go/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  const session = await json(login);
  if (!login.ok || !session?.token) throw new Error(`login failed (${login.status}): ${JSON.stringify(session)}`);
  const auth = { Authorization: `Bearer ${session.token}` };
  const envs = await json(await fetch(`${baseUrl}/sws/go/environments`, { headers: auth }));
  const env = (envs?.environments ?? envs ?? []).find?.((e) => e.ownedByAccount) ?? null;
  if (!env) throw new Error(`no owned environment: ${JSON.stringify(envs).slice(0, 300)}`);
  const neo = await json(await fetch(`${baseUrl}/sws/go/login?userId=${env.adminUserId}`, { headers: auth }));
  if (!neo?.token) throw new Error(`NEO token failed: ${JSON.stringify(neo).slice(0, 300)}`);
  return client(baseUrl, neo.token, env);
}

function client(baseUrl, token, env) {
  async function request(method, path, body) {
    const res = await fetch(`${baseUrl}/sws/neo/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Accept-Language': 'es_ES' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await json(res);
    if (!res.ok || data?.response?.status < 0 || data?.error) {
      const err = new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(data).slice(0, 600)}`);
      err.status = res.status; err.data = data;
      throw err;
    }
    return data;
  }
  const rows = (data) => data?.response?.data ?? data?.data ?? [];
  return {
    env,
    request,
    list: async (path, params = {}) => rows(await request('GET', `${path}?${new URLSearchParams(params)}`)),
    create: async (path, body) => {
      const data = await request('POST', path, body);
      return rows(data)[0] ?? data?.response?.data ?? data;
    },
    action: (path, id, column, body = {}) => request('POST', `${path}/${id}/action/${column}`, body),
  };
}
