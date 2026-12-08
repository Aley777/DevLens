import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFile } from '../src/analysis/parser.js';
import { createResolver } from '../src/analysis/resolver.js';
import { findCycles, transitiveDependents } from '../src/analysis/graph.js';
import { detectDebt } from '../src/analysis/debt.js';
import { scorePullRequest } from '../src/pr/risk.js';
import { parseRepoRef } from '../src/github.js';
import { tokenize } from '../src/ai/qa.js';

test('JS/TS: import çeşitleri ve karmaşıklık', () => {
  const src = `
import a from './a';
import type { T } from './types';
export * from './re';
const x = require('lodash');
async function f(p) { const m = await import('./dyn'); if (p && m) { for (const i of p) { if (i) return 1; } } return p ? 1 : 2; }
`;
  const r = analyzeFile('src/x.ts', 'typescript', src);
  assert.equal(r.parseError, false);
  assert.deepEqual(r.imports.map((i) => `${i.kind}:${i.spec}`).sort(), ['dynamic:./dyn', 'reexport:./re', 'require:lodash', 'static:./a', 'type:./types']);
  const fn = r.functions.find((f) => f.name === 'f');
  assert.equal(fn.complexity, 1 + 1 /*if*/ + 1 /*&&*/ + 1 /*for*/ + 1 /*if*/ + 1 /*?:*/);
  assert.equal(fn.nesting, 3);
});

test('JS: parse hatasında çökmez, regex yedeği kullanır', () => {
  const r = analyzeFile('bad.js', 'javascript', "import x from './ok';\nconst = = = ;;; {{{");
  assert.ok(r.imports.some((i) => i.spec === './ok') || r.parseError);
});

test('Python import ve fonksiyon çıkarımı', () => {
  const r = analyzeFile('pkg/m.py', 'python', 'import os\nfrom .util import helper as h\nfrom pkg.core import a, b\n\ndef f(x, y):\n    if x and y:\n        return 1\n    return 0\n');
  assert.equal(r.imports.length, 3);
  assert.equal(r.functions[0].complexity, 3);
});

test('Resolver: relatif, index, ESM .js→.ts, alias, dış paket', () => {
  const paths = ['src/a.ts', 'src/lib/index.ts', 'src/b.ts', 'pkg/__init__.py', 'pkg/util.py', 'pkg/m.py'];
  const contents = new Map([['tsconfig.json', '{ /* c */ "compilerOptions": { "baseUrl": ".", "paths": { "@app/*": ["src/*"] }, }, }']]);
  const r = createResolver(paths, contents);
  assert.equal(r('src/a.ts', 'typescript', { spec: './lib' }).target, 'src/lib/index.ts');
  assert.equal(r('src/a.ts', 'typescript', { spec: './b.js' }).target, 'src/b.ts');
  assert.equal(r('src/a.ts', 'typescript', { spec: '@app/b' }).target, 'src/b.ts');
  assert.equal(r('src/a.ts', 'typescript', { spec: '@scope/pkg/deep' }).external, '@scope/pkg');
  assert.equal(r('pkg/m.py', 'python', { spec: '.util', names: ['h'] }).target, 'pkg/util.py');
});

test('Döngü tespiti (Tarjan) ve type-only kenarların yoksayılması', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e'];
  const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'a' }, { source: 'c', target: 'd' }, { source: 'd', target: 'e', kind: 'static' }, { source: 'e', target: 'd', kind: 'type' }];
  const cycles = findCycles(nodes, edges);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0].files, ['a', 'b', 'c']);
  assert.deepEqual(cycles[0].sample, ['a', 'b', 'c', 'a']);
});

test('Döngü tespiti büyük zincirde stack taşırmaz', () => {
  const n = 50000;
  const nodes = Array.from({ length: n }, (_, i) => `n${i}`);
  const edges = nodes.map((s, i) => ({ source: s, target: `n${(i + 1) % n}` }));
  assert.equal(findCycles(nodes, edges)[0].files.length, n);
});

test('Transitive dependents', () => {
  const edges = [{ source_path: 'b', target_path: 'a' }, { source_path: 'c', target_path: 'b' }, { source_path: 'd', target_path: 'c' }];
  const d = transitiveDependents(['a'], edges);
  assert.equal(d.get('c'), 2); assert.equal(d.size, 3);
});

test('Teknik borç: karmaşık fonksiyon, döngü, not', () => {
  const files = [{ path: 'a.js', is_source: true, is_test: false, loc: 100, fan_in: 1, fan_out: 1, todo_count: 2, language: 'javascript', functions: [{ name: 'big', line: 3, length: 120, complexity: 30, nesting: 6, params: 7 }] }];
  const { items, summary } = detectDebt({ files, cycles: [{ files: ['a.js', 'b.js'], sample: ['a.js', 'b.js', 'a.js'] }] });
  const types = items.map((i) => i.type);
  for (const t of ['complex_function', 'long_function', 'deep_nesting', 'many_params', 'todo_marker', 'circular_dependency']) assert.ok(types.includes(t), t);
  assert.ok(summary.minutes > 0 && 'ABCDE'.includes(summary.grade));
});

test('PR risk skoru', () => {
  const changed = [{ path: 'src/auth/login.js', status: 'modified', additions: 300, deletions: 50 }, { path: 'package.json', status: 'modified', additions: 2, deletions: 1 }];
  const dbFiles = [{ path: 'src/auth/login.js', complexity_max: 30, fan_in: 5, in_cycle: true }];
  const edges = Array.from({ length: 20 }, (_, i) => ({ source_path: `u${i}`, target_path: 'src/auth/login.js' }));
  const r = scorePullRequest({ changed, dbFiles, edges });
  const ids = r.factors.map((f) => f.id);
  for (const id of ['size', 'complexity', 'blast', 'cycles', 'tests', 'sensitive']) assert.ok(ids.includes(id), id);
  assert.ok(r.score >= 50 && r.score <= 100);
  const small = scorePullRequest({ changed: [{ path: 'README.md', status: 'modified', additions: 1, deletions: 0 }], dbFiles: [], edges: [] });
  assert.equal(small.level, 'low');
});

test('GitHub URL ayrıştırma', () => {
  assert.deepEqual(parseRepoRef('https://github.com/expressjs/express'), { owner: 'expressjs', name: 'express', ref: null });
  assert.equal(parseRepoRef('https://github.com/a/b.git').name, 'b');
  assert.equal(parseRepoRef('https://github.com/a/b/tree/dev').ref, 'dev');
  assert.equal(parseRepoRef('git@github.com:a/b.git').owner, 'a');
  assert.equal(parseRepoRef('a/b').name, 'b');
  assert.equal(parseRepoRef('https://evil.com/a/b'), null);
});

test('Soru tokenizasyonu', () => {
  assert.deepEqual(tokenize('How does the AuthService validate tokens?'), ['does', 'auth', 'service', 'validate', 'tokens'].filter((w) => w !== 'does'));
});
