import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { query } from '../db.js';
import { enqueue } from '../jobs/queue.js';
import { parseRepoRef, getRepo, GitHubError } from '../github.js';
import { answerQuestion } from '../ai/qa.js';
import { analyzePullRequest } from '../pr/risk.js';
import { llmEnabled } from '../ai/llm.js';
import { findCycles, folderOf } from '../analysis/graph.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const limiter = (windowMs, max, message) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { error: message } });
const int = (v, d, min, max) => Math.min(max, Math.max(min, Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d));

export const api = Router();

api.get('/config', (_req, res) => res.json({ aiEnabled: llmEnabled() }));

async function loadAnalysis(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, 'Geçersiz analiz id');
  const { rows } = await query(
    `SELECT a.*, r.owner, r.name, r.description, r.stars FROM analyses a JOIN repositories r ON r.id=a.repository_id WHERE a.id=$1 AND r.user_id=$2`, [id, req.user.id]);
  if (!rows[0]) throw new HttpError(404, 'Analiz bulunamadı');
  return rows[0];
}
async function loadCompleted(req) {
  const a = await loadAnalysis(req);
  if (a.status !== 'completed') throw new HttpError(409, 'Analiz henüz tamamlanmadı');
  return a;
}
const publicAnalysis = (a) => ({
  id: a.id, repository: `${a.owner}/${a.name}`, branch: a.branch, commit: a.commit_sha, status: a.status, stage: a.stage, progress: a.progress,
  error: a.error, createdAt: a.created_at, startedAt: a.started_at, finishedAt: a.finished_at, summary: a.summary,
});

// --- Analiz başlat / listele --------------------------------------------------
api.post('/analyses', limiter(60 * 60_000, 20, 'Saatte en fazla 20 analiz başlatabilirsiniz.'), h(async (req, res) => {
  const ref = parseRepoRef(req.body?.url);
  if (!ref) throw new HttpError(400, 'Geçerli bir GitHub repository bağlantısı girin (örn. https://github.com/owner/repo).');
  const branch = typeof req.body?.branch === 'string' && /^[\w./-]{1,100}$/.test(req.body.branch.trim()) ? req.body.branch.trim() : ref.ref;
  const info = await getRepo(ref.owner, ref.name);
  const { rows: [repo] } = await query(
    `INSERT INTO repositories (user_id, owner, name, default_branch, description, stars, is_private) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (user_id, owner, name) WHERE user_id IS NOT NULL
     DO UPDATE SET default_branch=EXCLUDED.default_branch, description=EXCLUDED.description, stars=EXCLUDED.stars, is_private=EXCLUDED.is_private
     RETURNING id`, [req.user.id, info.owner, info.name, info.default_branch, info.description, info.stars, info.is_private]);
  const effBranch = branch || info.default_branch;
  const { rows: active } = await query(
    `SELECT id FROM analyses WHERE repository_id=$1 AND branch=$2 AND status IN ('queued','running') ORDER BY id DESC LIMIT 1`, [repo.id, effBranch]);
  if (active[0]) return res.status(200).json({ analysisId: active[0].id, repositoryId: repo.id, reused: true });
  const { rows: [an] } = await query(`INSERT INTO analyses (repository_id, branch, stage) VALUES ($1,$2,'Sırada') RETURNING id`, [repo.id, effBranch]);
  await enqueue('analyze_repository', { analysisId: an.id });
  res.status(202).json({ analysisId: an.id, repositoryId: repo.id });
}));

api.get('/analyses', h(async (req, res) => {
  const { rows } = await query(
    `SELECT a.id, r.owner, r.name, a.branch, a.status, a.stage, a.progress, a.created_at,
            a.summary->>'loc' AS loc, a.summary->'debt'->>'grade' AS grade, a.summary->>'cycles' AS cycles
       FROM analyses a JOIN repositories r ON r.id=a.repository_id WHERE r.user_id=$1 ORDER BY a.created_at DESC LIMIT $2`, [req.user.id, int(req.query.limit, 20, 1, 100)]);
  res.json(rows.map((r) => ({ id: r.id, repository: `${r.owner}/${r.name}`, branch: r.branch, status: r.status, stage: r.stage, progress: r.progress, createdAt: r.created_at, loc: r.loc ? Number(r.loc) : null, grade: r.grade, cycles: r.cycles ? Number(r.cycles) : null })));
}));

api.get('/analyses/:id', h(async (req, res) => res.json(publicAnalysis(await loadAnalysis(req)))));

api.delete('/analyses/:id', h(async (req, res) => {
  const a = await loadAnalysis(req);
  await query('DELETE FROM analyses WHERE id=$1', [a.id]);
  res.status(204).end();
}));

// --- Yapı ----------------------------------------------------------------------
api.get('/analyses/:id/tree', h(async (req, res) => {
  const a = await loadCompleted(req);
  const { rows } = await query(
    `SELECT path, language, size, loc, is_source, is_test, complexity_max, fan_in, in_cycle, todo_count FROM files WHERE analysis_id=$1 ORDER BY path`, [a.id]);
  res.json(rows.map((r) => ({ p: r.path, l: r.language, s: r.size, loc: r.loc, src: r.is_source, t: r.is_test, cc: r.complexity_max, fi: r.fan_in, cy: r.in_cycle, td: r.todo_count })));
}));

// --- Bağımlılık grafiği --------------------------------------------------------
api.get('/analyses/:id/graph', h(async (req, res) => {
  const a = await loadCompleted(req);
  const level = req.query.level === 'folder' ? 'folder' : 'file';
  const [{ rows: files }, { rows: deps }] = await Promise.all([
    query(`SELECT path, language, loc, complexity_max, fan_in, fan_out, in_cycle, is_test FROM files WHERE analysis_id=$1 AND is_source`, [a.id]),
    query(`SELECT source_path, target_path, kind, in_cycle FROM dependencies WHERE analysis_id=$1`, [a.id]),
  ]);
  if (level === 'file') {
    const limit = int(req.query.limit, 300, 20, 1500);
    const nodes = files.filter((f) => f.fan_in + f.fan_out > 0 || f.in_cycle)
      .sort((x, y) => Number(y.in_cycle) - Number(x.in_cycle) || (y.fan_in + y.fan_out) - (x.fan_in + x.fan_out)).slice(0, limit);
    const keep = new Set(nodes.map((n) => n.path));
    return res.json({
      level, total: files.length, truncated: nodes.length < files.filter((f) => f.fan_in + f.fan_out > 0 || f.in_cycle).length,
      nodes: nodes.map((n) => ({ id: n.path, language: n.language, loc: n.loc, cc: n.complexity_max, fanIn: n.fan_in, fanOut: n.fan_out, inCycle: n.in_cycle, isTest: n.is_test })),
      edges: deps.filter((d) => keep.has(d.source_path) && keep.has(d.target_path)).map((d) => ({ source: d.source_path, target: d.target_path, kind: d.kind, inCycle: d.in_cycle })),
    });
  }
  const depth = int(req.query.depth, 2, 1, 5);
  const groups = new Map();
  for (const f of files) {
    const k = folderOf(f.path, depth);
    const g = groups.get(k) || { id: k, files: 0, loc: 0, cc: 0, inCycle: false };
    g.files++; g.loc += f.loc; g.cc = Math.max(g.cc, f.complexity_max); g.inCycle ||= f.in_cycle;
    groups.set(k, g);
  }
  const em = new Map();
  for (const d of deps) {
    const s = folderOf(d.source_path, depth), t = folderOf(d.target_path, depth);
    if (s === t) continue;
    const key = `${s}\u0000${t}`;
    const e = em.get(key) || { source: s, target: t, weight: 0, kind: 'static' };
    e.weight++; em.set(key, e);
  }
  const edges = [...em.values()];
  const folderCycles = findCycles([...groups.keys()], edges);
  const cyc = folderCycles.map((c) => new Set(c.files));
  for (const e of edges) e.inCycle = cyc.some((s) => s.has(e.source) && s.has(e.target));
  for (const g of groups.values()) g.folderCycle = cyc.some((s) => s.has(g.id));
  res.json({ level, nodes: [...groups.values()], edges, folderCycles });
}));

api.get('/analyses/:id/cycles', h(async (req, res) => {
  const a = await loadCompleted(req);
  const { rows } = await query('SELECT id, size, files, sample FROM cycles WHERE analysis_id=$1 ORDER BY size DESC, id LIMIT 200', [a.id]);
  res.json(rows);
}));

// --- Karmaşıklık -----------------------------------------------------------------
api.get('/analyses/:id/complexity', h(async (req, res) => {
  const a = await loadCompleted(req);
  const limit = int(req.query.limit, 50, 1, 200);
  const [fns, files, dist] = await Promise.all([
    query('SELECT path, name, line, length, complexity, nesting, params FROM functions WHERE analysis_id=$1 ORDER BY complexity DESC, length DESC LIMIT $2', [a.id, limit]),
    query(`SELECT path, language, loc, fn_count, complexity_total, complexity_max, max_nesting FROM files WHERE analysis_id=$1 AND is_source ORDER BY complexity_total DESC LIMIT $2`, [a.id, limit]),
    query(`SELECT CASE WHEN complexity<=5 THEN '1-5' WHEN complexity<=10 THEN '6-10' WHEN complexity<=20 THEN '11-20' WHEN complexity<=50 THEN '21-50' ELSE '51+' END AS bucket, count(*)::int AS n
             FROM functions WHERE analysis_id=$1 GROUP BY 1`, [a.id]),
  ]);
  res.json({ functions: fns.rows, files: files.rows, distribution: dist.rows, note: 'Dağılım yalnızca karmaşıklığı ≥4 olan fonksiyonları kapsar.' });
}));

// --- Teknik borç -----------------------------------------------------------------
api.get('/analyses/:id/debt', h(async (req, res) => {
  const a = await loadCompleted(req);
  const type = typeof req.query.type === 'string' ? req.query.type : null;
  const severity = typeof req.query.severity === 'string' ? req.query.severity : null;
  const [items, byType, topFiles] = await Promise.all([
    query(`SELECT path, type, severity, message, line, effort_minutes FROM debt_items
            WHERE analysis_id=$1 AND ($2::text IS NULL OR type=$2) AND ($3::text IS NULL OR severity=$3)
            ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, effort_minutes DESC
            LIMIT $4 OFFSET $5`, [a.id, type, severity, int(req.query.limit, 100, 1, 500), int(req.query.offset, 0, 0, 1e6)]),
    query('SELECT type, count(*)::int AS count, sum(effort_minutes)::int AS minutes FROM debt_items WHERE analysis_id=$1 GROUP BY type ORDER BY minutes DESC', [a.id]),
    query('SELECT path, count(*)::int AS count, sum(effort_minutes)::int AS minutes FROM debt_items WHERE analysis_id=$1 AND path IS NOT NULL GROUP BY path ORDER BY minutes DESC LIMIT 15', [a.id]),
  ]);
  res.json({ summary: a.summary.debt, byType: byType.rows, topFiles: topFiles.rows, items: items.rows });
}));

// --- AI soru-cevap -----------------------------------------------------------------
api.post('/analyses/:id/ask', limiter(10 * 60_000, 30, 'Çok fazla soru sordunuz, birkaç dakika sonra tekrar deneyin.'), h(async (req, res) => {
  const a = await loadCompleted(req);
  const q = String(req.body?.question || '').trim();
  if (q.length < 3 || q.length > 1000) throw new HttpError(400, 'Soru 3-1000 karakter olmalı.');
  res.json(await answerQuestion(a, q));
}));

// --- PR risk analizi ---------------------------------------------------------------
api.post('/analyses/:id/pr-risk', limiter(10 * 60_000, 20, 'Çok fazla PR analizi istendi, biraz bekleyin.'), h(async (req, res) => {
  const a = await loadCompleted(req);
  const raw = String(req.body?.pr ?? '').trim();
  const n = Number(raw.match(/pull\/(\d+)/)?.[1] ?? raw.replace(/^#/, ''));
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'PR numarası veya bağlantısı girin.');
  res.json(await analyzePullRequest(a, n));
}));

api.use((_req, _res, next) => next(new HttpError(404, 'Endpoint bulunamadı')));
api.use((err, _req, res, _next) => {
  const status = err instanceof HttpError || err instanceof GitHubError ? err.status : 500;
  if (status >= 500) console.error('[api]', err);
  res.status(status).json({ error: status >= 500 && !(err instanceof GitHubError) ? 'Beklenmeyen bir hata oluştu.' : err.message });
});
