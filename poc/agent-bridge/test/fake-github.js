// In-memory GitHub REST fake. Synthetic data only: no real project content in this repository.

export function fakeFetch(routes, { etags = true } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const path = url.replace('https://api.github.com', '');
    calls.push({ path, method: init.method ?? 'GET', headers: init.headers, body: init.body });
    const handler = routes[`${init.method ?? 'GET'} ${path}`];
    if (!handler) return response(404, { message: 'not found' });
    const data = typeof handler === 'function' ? handler(init) : handler;
    const tag = `"${Buffer.from(JSON.stringify(data)).toString('base64').slice(0, 16)}"`;
    if (etags && init.headers?.['if-none-match'] === tag) return response(304, null, tag);
    return response(200, data, etags ? tag : undefined);
  };
  fn.calls = calls;
  return fn;
}

export function response(status, data, etag) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => (name.toLowerCase() === 'etag' ? (etag ?? null) : null) },
    json: async () => data,
  };
}

export const SHA_OLD = 'a'.repeat(40);
export const SHA_NEW = 'b'.repeat(40);

export function comment(id, body, at, login = 'example-owner') {
  return {
    id,
    body,
    html_url: `https://github.com/example/demo/issues/1#issuecomment-${id}`,
    created_at: at,
    updated_at: at,
    user: { login },
    author_association: login === 'example-owner' ? 'OWNER' : 'NONE',
  };
}

export function codexState(sha, { findings = false, unresolved = false, status = 'completed' } = {}) {
  const state = { code_review: { commit_sha: sha, has_any_findings: findings, has_unresolved_findings: unresolved, status } };
  return `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ${JSON.stringify(state)} -->\nSummary`;
}

export function pull(number, sha, labels = []) {
  return {
    number,
    title: `Demo change ${number}`,
    state: 'open',
    html_url: `https://github.com/example/demo/pull/${number}`,
    updated_at: '2026-12-01T10:00:00Z',
    head: { sha },
    labels: labels.map((name) => ({ name })),
    body: '',
    user: { login: 'example-owner' },
    author_association: 'OWNER',
  };
}
