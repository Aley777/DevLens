import { Readable } from 'node:stream';
import { Parser } from 'tar';
import { config } from './config.js';
import { isIgnored } from './analysis/lang.js';

export class GitHubError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

export function parseRepoRef(input) {
  const s = String(input || '').trim();
  let m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob|pull)\/([^/?#]+))?(?:\/[^?#]*)?(?:[?#].*)?$/i)
    || s.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i)
    || s.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (!m) return null;
  return { owner: m[1], name: m[2], ref: /\/tree\//.test(s) ? m[3] || null : null };
}

const headers = (extra = {}) => ({
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'DevLens/1.0',
  ...(config.githubToken ? { Authorization: `Bearer ${config.githubToken}` } : {}),
  ...extra,
});

async function explain(res) {
  if (res.status === 404) return new GitHubError('Repo bulunamadı. Private ise sunucuda GITHUB_TOKEN tanımlı olmalı.', 404);
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    return new GitHubError(`GitHub API rate limit doldu. ${reset ? new Date(reset).toISOString() + ' sonrası tekrar deneyin. ' : ''}GITHUB_TOKEN eklemek limiti yükseltir.`, 429);
  }
  if (res.status === 401) return new GitHubError('GITHUB_TOKEN geçersiz.', 502);
  return new GitHubError(`GitHub API hatası: ${res.status}`, 502);
}

async function ghJson(path) {
  const res = await fetch(`${config.githubApiUrl}${path}`, { headers: headers(), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw await explain(res);
  return res.json();
}

export async function getRepo(owner, name) {
  const r = await ghJson(`/repos/${owner}/${name}`);
  return { owner: r.owner.login, name: r.name, default_branch: r.default_branch, description: r.description, stars: r.stargazers_count, is_private: r.private, size_kb: r.size };
}

export const resolveCommit = async (owner, name, ref) => (await ghJson(`/repos/${owner}/${name}/commits/${encodeURIComponent(ref)}`)).sha;
export const getPull = (owner, name, n) => ghJson(`/repos/${owner}/${name}/pulls/${n}`);

export async function getPullFiles(owner, name, n, max = 300) {
  const out = [];
  for (let page = 1; out.length < max; page++) {
    const batch = await ghJson(`/repos/${owner}/${name}/pulls/${n}/files?per_page=100&page=${page}`);
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out.slice(0, max);
}

/**
 * Tek istekle repo tarball'ını indirir; diske yazmadan akıştan okur.
 * Dönen dizi: { path, size, content|null }
 */
export async function downloadSnapshot(owner, name, sha, { shouldRead }) {
  const { limits } = config;
  const res = await fetch(`${config.githubApiUrl}/repos/${owner}/${name}/tarball/${sha}`, { headers: headers(), signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw await explain(res);
  const len = Number(res.headers.get('content-length')) || 0;
  if (len > limits.maxArchiveBytes) throw new GitHubError(`Repo arşivi çok büyük (${Math.round(len / 1e6)} MB). Limit: ${Math.round(limits.maxArchiveBytes / 1e6)} MB.`, 413);

  const files = [];
  let readBytes = 0, truncated = false;
  const parser = new Parser();
  parser.on('entry', (entry) => {
    if (entry.type !== 'File') return entry.resume();
    const rel = entry.path.split('/').slice(1).join('/');
    if (!rel || isIgnored(rel)) return entry.resume();
    if (files.length >= limits.maxFiles) { truncated = true; return entry.resume(); }
    const size = entry.size || 0;
    if (!shouldRead(rel) || size > limits.maxFileBytes || readBytes + size > limits.maxArchiveBytes) {
      files.push({ path: rel, size, content: null });
      return entry.resume();
    }
    readBytes += size;
    const parts = [];
    entry.on('data', (c) => parts.push(c));
    entry.on('end', () => {
      const buf = Buffer.concat(parts);
      files.push({ path: rel, size, content: buf.includes(0) ? null : buf.toString('utf8') });
    });
  });
  await new Promise((resolve, reject) => {
    parser.on('end', resolve);
    parser.on('error', reject);
    const src = Readable.fromWeb(res.body);
    src.on('error', reject);
    src.pipe(parser);
  });
  return { files, truncated };
}
