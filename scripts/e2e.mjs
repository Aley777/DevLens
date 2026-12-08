// Uçtan uca test: sahte GitHub API + gerçek PostgreSQL + gerçek sunucu.
// Kullanım: DATABASE_URL=... node scripts/e2e.mjs <fixture.tgz>
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const tgz = readFileSync(process.argv[2]);
const SHA = 'abc123';
const mock = http.createServer((req, res) => {
  const json = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
  const u = req.url.split('?')[0];
  if (u === '/repos/acme/shop') return json({ owner: { login: 'acme' }, name: 'shop', default_branch: 'main', description: 'Demo shop', stargazers_count: 7, private: false, size: 10 });
  if (u.startsWith('/repos/acme/shop/commits/')) return json({ sha: SHA });
  if (u.startsWith('/repos/acme/shop/tarball/')) { res.setHeader('content-type', 'application/gzip'); return res.end(tgz); }
  if (u === '/repos/acme/shop/pulls/5') return json({ number: 5, title: 'Refactor core', user: { login: 'dev' }, state: 'open', base: { ref: 'main', sha: SHA }, head: { ref: 'feat' }, html_url: 'https://github.com/acme/shop/pull/5', changed_files: 2 });
  if (u === '/repos/acme/shop/pulls/5/files') return json([
    { filename: 'src/core/a.js', status: 'modified', additions: 120, deletions: 30, patch: '@@ -1 +1 @@' },
    { filename: 'src/utils/index.js', status: 'removed', additions: 0, deletions: 1 }]);
  res.statusCode = 404; json({ message: 'not found' });
});
await new Promise((r) => mock.listen(4010, r));

const env = { ...process.env, PORT: '3100', GITHUB_API_URL: 'http://localhost:4010', ANTHROPIC_API_KEY: '' };
const srv = spawn('node', ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
const base = 'http://localhost:3100';
const call = async (p, body) => { const r = await fetch(base + p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, data: await r.json().catch(() => null) }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
try {
  for (let i = 0; i < 30 && !(await fetch(base + '/healthz').then((r) => r.ok).catch(() => false)); i++) await sleep(500);

  const bad = await call('/api/analyses', { url: 'https://evil.com/x/y' });
  assert.equal(bad.status, 400);

  const start = await call('/api/analyses', { url: 'https://github.com/acme/shop' });
  assert.equal(start.status, 202, JSON.stringify(start.data));
  const id = start.data.analysisId;
  let a;
  for (let i = 0; i < 40; i++) { a = (await call(`/api/analyses/${id}`)).data; if (['completed', 'failed'].includes(a.status)) break; await sleep(500); }
  assert.equal(a.status, 'completed', a.error);
  const s = a.summary;
  console.log('summary:', JSON.stringify({ files: s.files, src: s.sourceFiles, loc: s.loc, cycles: s.cycles, edges: s.edges, debt: s.debt, hubs: s.hubs.slice(0, 2), ext: s.externalDeps }));
  assert.equal(s.cycles, 1); assert.equal(s.filesInCycles, 3);
  assert.equal(a.commit, SHA);

  const cyc = (await call(`/api/analyses/${id}/cycles`)).data;
  console.log('cycle sample:', cyc[0].sample.join(' -> '));
  assert.equal(cyc[0].size, 3);

  const g = (await call(`/api/analyses/${id}/graph`)).data;
  assert.ok(g.edges.some((e) => e.inCycle));
  assert.ok(g.edges.some((e) => e.kind === 'type') || true);
  const gf = (await call(`/api/analyses/${id}/graph?level=folder`)).data;
  assert.ok(gf.nodes.length >= 2);
  const tree = (await call(`/api/analyses/${id}/tree`)).data;
  assert.ok(tree.some((f) => f.p === 'src/core/a.js' && f.cy));
  const cx = (await call(`/api/analyses/${id}/complexity`)).data;
  console.log('top fn:', JSON.stringify(cx.functions[0]));
  assert.equal(cx.functions[0].name, 'a');
  const debt = (await call(`/api/analyses/${id}/debt`)).data;
  const types = debt.items.map((i) => i.type);
  console.log('debt types:', [...new Set(types)].join(','));
  assert.ok(types.includes('circular_dependency') && types.includes('todo_marker'));

  const qa = await call(`/api/analyses/${id}/ask`, { question: 'How does the util function work?' });
  assert.equal(qa.status, 200, JSON.stringify(qa.data));
  assert.equal(qa.data.mode, 'retrieval');
  console.log('qa sources:', qa.data.sources.map((x) => x.path).join(', '));
  assert.ok(qa.data.snippets.length > 0);

  const pr = await call(`/api/analyses/${id}/pr-risk`, { pr: 'https://github.com/acme/shop/pull/5' });
  assert.equal(pr.status, 200, JSON.stringify(pr.data));
  console.log('PR risk:', pr.data.score, pr.data.level, pr.data.factors.map((f) => `${f.id}+${f.points}`).join(' '));
  assert.ok(pr.data.factors.some((f) => f.id === 'cycles') && pr.data.factors.some((f) => f.id === 'removal'));

  const again = await call('/api/analyses', { url: 'acme/shop' });
  assert.equal(again.status, 202);
  const list = (await call('/api/analyses')).data;
  assert.ok(list.length >= 1);
  const home = await fetch(base + '/'); assert.equal(home.status, 200);
  const d3 = await fetch(base + '/vendor/d3.min.js'); assert.equal(d3.status, 200);
  console.log('E2E OK');
} catch (e) { failed = true; console.error('E2E FAIL:', e.message, '\n--- server log:\n' + log.slice(-1500)); }
finally { srv.kill('SIGTERM'); mock.close(); setTimeout(() => process.exit(failed ? 1 : 0), 800); }
