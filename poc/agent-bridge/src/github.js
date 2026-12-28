// Minimal GitHub REST client for the proof of concept.
// - Read-only by default. Writes require allowWrite AND the repository in writeAllowlist.
// - Conditional requests (ETag): an unchanged resource answers 304, which GitHub does not count
//   against the primary rate limit. This makes frequent read polling affordable.

export class GitHub {
  constructor({
    token, fetchImpl = globalThis.fetch, allowWrite = false, writeAllowlist = [],
    apiBase = 'https://api.github.com', readTimeoutMs = 10_000, writeTimeoutMs = 30_000,
  } = {}) {
    this.token = token;
    this.fetch = fetchImpl;
    this.allowWrite = allowWrite;
    this.writeAllowlist = new Set(writeAllowlist.map((r) => r.toLowerCase()));
    this.apiBase = apiBase;
    this.readTimeoutMs = readTimeoutMs;
    this.writeTimeoutMs = writeTimeoutMs;
    this.cache = new Map(); // path -> { etag, data }
    this.stats = { requests: 0, notModified: 0 };
  }

  headers(extra = {}) {
    const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...extra };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    return headers;
  }

  async get(path) {
    const cached = this.cache.get(path);
    const headers = this.headers(cached?.etag ? { 'if-none-match': cached.etag } : {});
    this.stats.requests += 1;
    const signal = AbortSignal.timeout(this.readTimeoutMs);
    try {
      const response = await this.fetch(`${this.apiBase}${path}`, { headers, signal });
      if (response.status === 304 && cached) {
        this.stats.notModified += 1;
        return { data: cached.data, changed: false, next: cached.next };
      }
      if (!response.ok) {
        throw Object.assign(new Error(`GitHub GET ${path} failed: ${response.status}`), { status: response.status });
      }
      const data = await response.json();
      const etag = response.headers.get('etag');
      const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
      if (etag) this.cache.set(path, { etag, data, next });
      else this.cache.delete(path);
      return { data, changed: true, next };
    } catch (error) {
      if (signal.aborted) {
        throw new Error(`GitHub GET ${path} timed out after ${this.readTimeoutMs} ms`, { cause: error });
      }
      throw error;
    }
  }

  // Follows rel="next" links (bounded). Long-running coordination issues easily exceed one page;
  // reading only the first page silently misses the newest comments.
  // Some lists are wrapped in an object; `pick` selects the array.
  async getAll(path, maxPages = 20, pick = (data) => data) {
    const base = new URL(this.apiBase);
    const apiPath = base.pathname.replace(/\/$/, '');
    const items = [];
    let current = path;
    for (let page = 0; page < maxPages; page += 1) {
      const result = await this.get(current);
      items.push(...pick(result.data));
      if (!result.next) return { data: items };

      const currentUrl = `${base.origin}${apiPath}${current}`;
      const next = URL.canParse(result.next, currentUrl) ? new URL(result.next, currentUrl) : null;
      if (!next || next.origin !== base.origin || !next.pathname.startsWith(`${apiPath}/`)) {
        throw new Error(`Invalid GitHub pagination link for ${path}`);
      }
      current = next.pathname.slice(apiPath.length) + next.search;
    }
    throw new Error(`GitHub pagination limit reached for ${path}`);
  }

  assertWritable(repo) {
    if (!this.allowWrite) throw new Error('write blocked: client is read-only (pass --allow-write)');
    if (!this.writeAllowlist.has(repo.toLowerCase())) {
      throw new Error(`write blocked: ${repo} is not in the write allowlist`);
    }
  }

  async post(repo, path, body) {
    this.assertWritable(repo);
    this.stats.requests += 1;
    const response = await this.fetch(`${this.apiBase}${path}`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.writeTimeoutMs),
    });
    if (!response.ok) throw new Error(`GitHub POST ${path} failed: ${response.status}`);
    return response.json();
  }
}
