import { query, tx, bulkInsert } from '../db.js';
import { config } from '../config.js';
import { getRepo, resolveCommit, downloadSnapshot } from '../github.js';
import { languageOf, isSource, isTestPath, shouldRead, SOURCE_LANGS } from './lang.js';
import { analyzeFile } from './parser.js';
import { createResolver } from './resolver.js';
import { findCycles, degreeMetrics } from './graph.js';
import { detectDebt } from './debt.js';
import { chunkFile, summaryChunk } from './chunker.js';

const tick = () => new Promise((r) => setImmediate(r));
const setStage = (id, stage, progress) => query('UPDATE analyses SET stage=$2, progress=$3 WHERE id=$1', [id, stage, progress]);

export async function markAnalysisFailed(analysisId, err) {
  await query(`UPDATE analyses SET status='failed', error=$2, finished_at=now() WHERE id=$1`, [analysisId, String(err?.message || err).slice(0, 1000)]);
}

export async function runAnalysis(analysisId) {
  const { rows } = await query(
    `SELECT a.id, a.branch, a.repository_id, r.owner, r.name FROM analyses a JOIN repositories r ON r.id=a.repository_id WHERE a.id=$1`, [analysisId]);
  const a = rows[0];
  if (!a) return;
  await query(`UPDATE analyses SET status='running', started_at=now(), error=NULL WHERE id=$1`, [analysisId]);

  // 1) Repo bilgisi + commit
  await setStage(analysisId, 'GitHub\'dan commit çözümleniyor', 5);
  const repo = await getRepo(a.owner, a.name);
  const branch = a.branch || repo.default_branch;
  const sha = await resolveCommit(a.owner, a.name, branch);
  await query('UPDATE analyses SET commit_sha=$2, branch=$3 WHERE id=$1', [analysisId, sha, branch]);

  // 2) Arşiv indirme
  await setStage(analysisId, 'Kaynak kod indiriliyor', 15);
  const { files: raw, truncated } = await downloadSnapshot(a.owner, a.name, sha, { shouldRead });
  if (!raw.length) throw new Error('Repoda analiz edilecek dosya bulunamadı.');

  // 3) AST / import çıkarımı
  await setStage(analysisId, 'AST çözümleniyor', 30);
  const files = [];
  const contents = new Map();
  let parsed = 0;
  for (const f of raw) {
    const language = languageOf(f.path);
    const src = isSource(f.path);
    const rec = {
      path: f.path, language, size: f.size, loc: 0, is_source: src, is_test: isTestPath(f.path), functions: [], imports: [],
      fn_count: 0, complexity_total: 0, complexity_max: 0, max_nesting: 0, todo_count: 0, parse_error: false, fan_in: 0, fan_out: 0, in_cycle: false,
    };
    if (f.content !== null) {
      if (/(^|\/)(tsconfig[^/]*\.json|jsconfig\.json|package\.json|go\.mod)$/.test(f.path)) contents.set(f.path, f.content);
      if (src && parsed < config.limits.maxParseFiles) {
        const r = analyzeFile(f.path, language, f.content);
        parsed++;
        Object.assign(rec, {
          loc: r.loc, todo_count: r.todos, functions: r.functions, imports: r.imports, pkg: r.pkg,
          fn_count: r.functions.length, complexity_total: r.complexityTotal, complexity_max: r.complexityMax, max_nesting: r.maxNesting, parse_error: r.parseError,
        });
        rec.content = f.content;
        if (parsed % 40 === 0) { await tick(); await setStage(analysisId, `AST çözümleniyor (${parsed} dosya)`, 30 + Math.min(30, Math.floor(parsed / 100))); }
      } else if (language === 'markdown') {
        rec.content = f.content;
        rec.loc = f.content.split('\n').filter((l) => l.trim()).length;
      }
    }
    files.push(rec);
  }

  // 4) Bağımlılık grafiği + döngüler
  await setStage(analysisId, 'Bağımlılık grafiği kuruluyor', 65);
  const javaFqcn = new Map();
  for (const f of files) if (f.language === 'java' && f.pkg) javaFqcn.set(`${f.pkg}.${f.path.split('/').pop().replace(/\.java$/, '')}`, f.path);
  const resolve = createResolver(files.map((f) => f.path), contents, javaFqcn);
  const edgeMap = new Map();
  const external = new Map();
  for (const f of files) {
    if (!f.is_source) continue;
    for (const imp of f.imports) {
      const { target, external: ext } = resolve(f.path, f.language, imp);
      if (target && target !== f.path) {
        const key = `${f.path}\u0000${target}`;
        const prev = edgeMap.get(key);
        if (!prev || (prev.kind === 'type' && imp.kind !== 'type')) edgeMap.set(key, { source: f.path, target, kind: imp.kind });
      } else if (ext) {
        if (!external.has(ext)) external.set(ext, new Set());
        external.get(ext).add(f.path);
      }
    }
  }
  const edges = [...edgeMap.values()];
  const sourcePaths = files.filter((f) => f.is_source).map((f) => f.path);
  const cycles = findCycles(sourcePaths, edges);
  const inCycle = new Set(cycles.flatMap((c) => c.files));
  const deg = degreeMetrics(sourcePaths, edges);
  const cycleSets = cycles.map((c) => new Set(c.files));
  for (const e of edges) e.in_cycle = e.kind !== 'type' && cycleSets.some((s) => s.has(e.source) && s.has(e.target));
  const importsOf = new Map(), importedBy = new Map();
  for (const e of edges) {
    if (!importsOf.has(e.source)) importsOf.set(e.source, []);
    if (!importedBy.has(e.target)) importedBy.set(e.target, []);
    importsOf.get(e.source).push(e.target);
    importedBy.get(e.target).push(e.source);
  }
  for (const f of files) if (f.is_source) { f.fan_in = deg.fanIn(f.path); f.fan_out = deg.fanOut(f.path); f.in_cycle = inCycle.has(f.path); }

  // 5) Teknik borç
  await setStage(analysisId, 'Teknik borç hesaplanıyor', 78);
  const debt = detectDebt({ files, cycles });

  // 6) Arama indeksi (RAG için)
  await setStage(analysisId, 'Arama indeksi oluşturuluyor', 85);
  const chunks = [];
  for (const f of files) {
    if (f.content === undefined || chunks.length >= config.limits.maxChunks) continue;
    if (f.is_source && !f.is_test) chunks.push(summaryChunk(f, importsOf.get(f.path) || [], importedBy.get(f.path) || []));
    for (const c of chunkFile(f.path, f.content)) { if (chunks.length < config.limits.maxChunks) chunks.push(c); }
  }

  // 7) Özet
  const src = files.filter((f) => f.is_source);
  const langs = {};
  for (const f of files) { if (f.language === 'other' || f.language === 'json') continue; (langs[f.language] ||= { files: 0, loc: 0 }); langs[f.language].files++; langs[f.language].loc += f.loc; }
  const allFns = src.flatMap((f) => f.functions);
  const summary = {
    repo: { owner: a.owner, name: a.name, description: repo.description, stars: repo.stars, branch, sha },
    files: files.length, sourceFiles: src.length, testFiles: src.filter((f) => f.is_test).length,
    loc: src.reduce((s, f) => s + f.loc, 0), languages: langs,
    functions: allFns.length,
    avgComplexity: allFns.length ? Math.round((allFns.reduce((s, f) => s + f.complexity, 0) / allFns.length) * 10) / 10 : 0,
    maxComplexity: allFns.reduce((m, f) => Math.max(m, f.complexity), 0),
    cycles: cycles.length, filesInCycles: inCycle.size,
    edges: edges.length, parseErrors: src.filter((f) => f.parse_error).length,
    debt: debt.summary,
    externalDeps: [...external].map(([name, set]) => ({ name, count: set.size })).sort((x, y) => y.count - x.count).slice(0, 25),
    hubs: src.filter((f) => f.fan_in > 0).sort((x, y) => y.fan_in - x.fan_in).slice(0, 10).map((f) => ({ path: f.path, fanIn: f.fan_in, fanOut: f.fan_out })),
    truncated: truncated || parsed >= config.limits.maxParseFiles,
    approximateLanguages: [...new Set(src.map((f) => f.language))].filter((l) => l !== 'javascript' && l !== 'typescript'),
  };

  // 8) Kalıcı yazma (tek transaction)
  await setStage(analysisId, 'Sonuçlar kaydediliyor', 92);
  await tx(async (c) => {
    const id = analysisId;
    await c.query('DELETE FROM files WHERE analysis_id=$1', [id]);
    await bulkInsert(c, 'files', ['analysis_id', 'path', 'language', 'size', 'loc', 'is_source', 'is_test', 'fn_count', 'complexity_total', 'complexity_max', 'max_nesting', 'todo_count', 'fan_in', 'fan_out', 'in_cycle', 'parse_error'],
      files.map((f) => ({ analysis_id: id, ...f })));
    await bulkInsert(c, 'dependencies', ['analysis_id', 'source_path', 'target_path', 'kind', 'in_cycle'],
      edges.map((e) => ({ analysis_id: id, source_path: e.source, target_path: e.target, kind: e.kind, in_cycle: !!e.in_cycle })));
    await bulkInsert(c, 'cycles', ['analysis_id', 'size', 'files', 'sample'], cycles.map((cy) => ({ analysis_id: id, size: cy.files.length, files: cy.files, sample: cy.sample })));
    await bulkInsert(c, 'functions', ['analysis_id', 'path', 'name', 'line', 'length', 'complexity', 'nesting', 'params'],
      src.flatMap((f) => f.functions.filter((fn) => fn.complexity >= 4).map((fn) => ({ analysis_id: id, path: f.path, ...fn }))));
    await bulkInsert(c, 'debt_items', ['analysis_id', 'path', 'type', 'severity', 'message', 'line', 'effort_minutes'], debt.items.map((d) => ({ analysis_id: id, ...d })));
    await bulkInsert(c, 'chunks', ['analysis_id', 'path', 'kind', 'start_line', 'end_line', 'content', 'tokens'], chunks.map((ch) => ({ analysis_id: id, ...ch })));
    await c.query(`UPDATE analyses SET status='completed', stage='Tamamlandı', progress=100, summary=$2, finished_at=now() WHERE id=$1`, [id, JSON.stringify(summary)]);
  });

  // 9) Eski analizleri temizle
  await query(
    `DELETE FROM analyses WHERE repository_id=$1 AND id NOT IN (
       SELECT id FROM analyses WHERE repository_id=$1 ORDER BY created_at DESC LIMIT $2)`,
    [a.repository_id, config.keepAnalyses]);
}
