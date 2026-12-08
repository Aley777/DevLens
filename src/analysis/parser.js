import { parse } from '@babel/parser';

const FN_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod']);
const NEST_TYPES = new Set(['IfStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement', 'SwitchStatement', 'TryStatement']);
const BRANCH_TYPES = new Set(['IfStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement', 'CatchClause', 'ConditionalExpression']);
const SKIP_KEYS = new Set(['loc', 'start', 'end', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'tokens', 'errors']);

export function lineStats(source, lang) {
  const commentStart = lang === 'python' ? /^#/ : /^(\/\/|\/\*|\*)/;
  const todoRe = lang === 'python' ? /#.*\b(TODO|FIXME|HACK|XXX)\b/ : /(\/\/|\/\*|^\s*\*).*\b(TODO|FIXME|HACK|XXX)\b/;
  let loc = 0, todos = 0;
  for (const line of source.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    if (todoRe.test(t)) todos++;
    if (!commentStart.test(t)) loc++;
  }
  return { loc, todos };
}

const keyName = (n) => (n.key && !n.computed ? n.key.name ?? n.key.value : undefined);

/** JS/TS: Babel AST ile import çıkarımı + fonksiyon bazlı döngüsel karmaşıklık. */
export function analyzeJs(source, filename) {
  const isTs = /\.[cm]?tsx?$/.test(filename);
  const plugins = isTs ? (/\.tsx$/.test(filename) ? ['typescript', 'jsx'] : ['typescript']) : ['jsx'];
  plugins.push('decorators-legacy');
  const ast = parse(source, {
    sourceType: 'unambiguous', errorRecovery: true, plugins,
    allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowImportExportEverywhere: true,
  });

  const imports = [];
  const fns = [];
  const mod = { complexity: 1, nest: 0, maxNesting: 0 };

  const addImport = (spec, kind) => { if (typeof spec === 'string' && spec) imports.push({ spec, kind }); };

  function visit(node, fn) {
    if (!node || typeof node.type !== 'string') return;
    let cur = fn;
    if (FN_TYPES.has(node.type)) {
      cur = {
        name: node.__name || node.id?.name || keyName(node) || '(anonymous)',
        line: node.loc.start.line, length: node.loc.end.line - node.loc.start.line + 1,
        complexity: 1, nest: 0, maxNesting: 0, params: node.params?.length ?? 0,
      };
      fns.push(cur);
    }
    switch (node.type) {
      case 'ImportDeclaration': addImport(node.source.value, node.importKind === 'type' ? 'type' : 'static'); break;
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration':
        if (node.source) addImport(node.source.value, node.exportKind === 'type' ? 'type' : 'reexport');
        break;
      case 'CallExpression': {
        const c = node.callee, a0 = node.arguments[0];
        if (c.type === 'Import' && a0?.type === 'StringLiteral') addImport(a0.value, 'dynamic');
        else if (c.type === 'Identifier' && c.name === 'require' && a0?.type === 'StringLiteral') addImport(a0.value, 'require');
        break;
      }
      case 'TSImportEqualsDeclaration':
        if (node.moduleReference?.expression?.value) addImport(node.moduleReference.expression.value, 'require');
        break;
      case 'VariableDeclarator':
        if (node.id?.name && node.init && (node.init.type === 'ArrowFunctionExpression' || node.init.type === 'FunctionExpression')) node.init.__name = node.id.name;
        break;
      case 'ObjectProperty': case 'ClassProperty':
        if (node.value && (node.value.type === 'ArrowFunctionExpression' || node.value.type === 'FunctionExpression')) node.value.__name = keyName(node);
        break;
      default:
    }
    if (BRANCH_TYPES.has(node.type) || (node.type === 'SwitchCase' && node.test) ||
        (node.type === 'LogicalExpression' && (node.operator === '&&' || node.operator === '||' || node.operator === '??'))) {
      cur.complexity++;
    }
    const nests = NEST_TYPES.has(node.type);
    if (nests) { cur.nest++; if (cur.nest > cur.maxNesting) cur.maxNesting = cur.nest; }
    for (const key in node) {
      if (SKIP_KEYS.has(key) || key === '__name') continue;
      const v = node[key];
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c === 'object') visit(c, cur); }
      else if (v && typeof v === 'object') visit(v, cur);
    }
    if (nests) cur.nest--;
  }
  visit(ast.program, mod);

  const moduleExtra = mod.complexity - 1;
  const complexityTotal = fns.reduce((s, f) => s + f.complexity, 0) + moduleExtra;
  const complexityMax = Math.max(fns.reduce((m, f) => Math.max(m, f.complexity), 0), moduleExtra ? moduleExtra + 1 : 0);
  const maxNesting = Math.max(mod.maxNesting, ...fns.map((f) => f.maxNesting), 0);
  return {
    imports,
    functions: fns.map(({ name, line, length, complexity, maxNesting: nesting, params }) => ({ name, line, length, complexity, nesting, params })),
    complexityTotal, complexityMax, maxNesting,
  };
}

/** Regex tabanlı yedek çözümleme (JS parse hatası olduğunda). */
export function importsFromRegex(source) {
  const out = [];
  const re = /(?:import\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?|export\s+[\w*{}\s,]+\s+from\s+|require\s*\(\s*|import\s*\(\s*)['"]([^'"\n]+)['"]/g;
  let m;
  while ((m = re.exec(source))) out.push({ spec: m[1], kind: 'static' });
  return out;
}

// ---------------------------------------------------------------------------
// Python / Go / Java: regex tabanlı (yaklaşık) çözümleme.
// ---------------------------------------------------------------------------
const DECISION = {
  python: /\b(if|elif|for|while|except|case|and|or)\b/g,
  go: /\b(if|for|case|select)\b|&&|\|\|/g,
  java: /\b(if|for|while|case|catch)\b|&&|\|\|/g,
};
const FN_START = {
  python: /^(\s*)(?:async\s+)?def\s+(\w+)/,
  go: /^()func\s+(?:\([^)]*\)\s*)?(\w+)/,
  java: /^(\s*)(?:(?:public|private|protected|static|final|abstract|synchronized)\s+)+[\w<>\[\],.?\s]+?\s+(\w+)\s*\([^;]*$/,
};

export function analyzeGeneric(source, lang) {
  const imports = [];
  let pkg = null;
  if (lang === 'python') {
    for (const line of source.split('\n')) {
      let m = line.match(/^\s*import\s+([\w.,\s]+?)(?:\s+#.*)?$/);
      if (m) { for (const part of m[1].split(',')) { const s = part.trim().split(/\s+as\s+/)[0]; if (s) imports.push({ spec: s, kind: 'static' }); } continue; }
      m = line.match(/^\s*from\s+(\.*[\w.]*)\s+import\s+(.+?)(?:\s+#.*)?$/);
      if (m) {
        const names = m[2].replace(/[()\\]/g, '').split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter((s) => s && s !== '*');
        imports.push({ spec: m[1], names, kind: 'static' });
      }
    }
  } else if (lang === 'go') {
    for (const b of source.matchAll(/import\s*\(([\s\S]*?)\)/g)) for (const q of b[1].matchAll(/"([^"]+)"/g)) imports.push({ spec: q[1], kind: 'static' });
    for (const s of source.matchAll(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) imports.push({ spec: s[1], kind: 'static' });
  } else if (lang === 'java') {
    pkg = source.match(/^\s*package\s+([\w.]+)\s*;/m)?.[1] || null;
    for (const m of source.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+?)(\.\*)?\s*;/gm)) if (!m[2]) imports.push({ spec: m[1], kind: 'static' });
  }

  // Fonksiyon sınırları: bir fonksiyon, sonraki fonksiyon başlangıcına kadar sürer.
  const lines = source.split('\n');
  const starts = [];
  const startRe = FN_START[lang];
  lines.forEach((l, i) => {
    const m = startRe.exec(l);
    if (m) starts.push({ i, name: m[2], indent: m[1].length });
  });
  const isComment = (t) => (lang === 'python' ? t.startsWith('#') : /^(\/\/|\/\*|\*)/.test(t));
  const functions = starts.map((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].i : lines.length;
    let cc = 1, depth = 0, maxDepth = 0, maxIndent = 0, params = 0;
    for (let j = s.i; j < end; j++) {
      const t = lines[j].trim();
      if (!t || isComment(t)) continue;
      cc += (t.match(DECISION[lang]) || []).length;
      if (lang === 'python') maxIndent = Math.max(maxIndent, lines[j].match(/^\s*/)[0].replace(/\t/g, '    ').length);
      else for (const ch of t) { if (ch === '{') { depth++; if (depth > maxDepth) maxDepth = depth; } else if (ch === '}') depth--; }
      if (j === s.i) { const p = t.match(/\(([^)]*)\)/)?.[1]; params = p?.trim() ? p.split(',').filter((x) => x.trim() && !/^(self|cls)$/.test(x.trim())).length : 0; }
    }
    const nesting = lang === 'python' ? Math.max(0, Math.round((maxIndent - s.indent) / 4) - 1) : Math.max(0, maxDepth - 2);
    return { name: s.name, line: s.i + 1, length: end - s.i, complexity: cc, nesting, params };
  });
  const complexityTotal = functions.reduce((a, f) => a + f.complexity, 0);
  return {
    imports, pkg, functions, complexityTotal,
    complexityMax: functions.reduce((m, f) => Math.max(m, f.complexity), 0),
    maxNesting: functions.reduce((m, f) => Math.max(m, f.nesting), 0),
  };
}

/** Tek giriş noktası. Asla fırlatmaz; parse hatasını işaretler. */
export function analyzeFile(path, lang, source) {
  const stats = lineStats(source, lang);
  try {
    if (lang === 'javascript' || lang === 'typescript') return { ...stats, ...analyzeJs(source, path), parseError: false };
    return { ...stats, ...analyzeGeneric(source, lang), parseError: false };
  } catch {
    return {
      ...stats, imports: lang === 'javascript' || lang === 'typescript' ? importsFromRegex(source) : [],
      functions: [], complexityTotal: 0, complexityMax: 0, maxNesting: 0, parseError: true,
    };
  }
}
