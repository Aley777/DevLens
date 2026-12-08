const SEV = ['low', 'medium', 'high', 'critical'];
const pick = (v, steps) => { let s = null; for (const [min, sev, effort] of steps) if (v >= min) s = { severity: sev, effort }; return s; };

/**
 * Teknik borç kuralları. effort = tahmini düzeltme süresi (dakika).
 * Mesajlar kullanıcıya doğrudan gösterilir (Türkçe).
 */
export function detectDebt({ files, cycles, fanThresholds = { out: 25, in: 30 } }) {
  const items = [];
  const add = (path, type, severity, message, effort, line = null) => items.push({ path, type, severity, message, effort_minutes: effort, line });
  const sourceFiles = files.filter((f) => f.is_source);

  for (const f of sourceFiles) {
    for (const fn of f.functions || []) {
      const c = pick(fn.complexity, [[10, 'low', 20 + (fn.complexity - 10) * 3], [15, 'medium', 40 + (fn.complexity - 15) * 4], [25, 'high', 90 + (fn.complexity - 25) * 5], [40, 'critical', 180]]);
      if (c) add(f.path, 'complex_function', c.severity, `${fn.name}() döngüsel karmaşıklığı ${fn.complexity}`, c.effort, fn.line);
      const l = pick(fn.length, [[60, 'low', 15], [100, 'medium', 30], [200, 'high', 60]]);
      if (l) add(f.path, 'long_function', l.severity, `${fn.name}() ${fn.length} satır`, l.effort, fn.line);
      const n = pick(fn.nesting, [[5, 'medium', 15], [7, 'high', 30]]);
      if (n) add(f.path, 'deep_nesting', n.severity, `${fn.name}() iç içe seviye ${fn.nesting}`, n.effort, fn.line);
      const p = pick(fn.params, [[6, 'low', 10], [9, 'medium', 20]]);
      if (p) add(f.path, 'many_params', p.severity, `${fn.name}() ${fn.params} parametre alıyor`, p.effort, fn.line);
    }
    const big = pick(f.loc, [[600, 'low', 30], [1000, 'medium', 60], [2000, 'high', 120]]);
    if (big) add(f.path, 'large_file', big.severity, `${f.loc} satırlık dosya`, big.effort);
    if (f.fan_out >= fanThresholds.out) add(f.path, 'high_coupling', 'medium', `${f.fan_out} farklı dosyaya bağımlı (god module adayı)`, 60);
    if (f.fan_in >= fanThresholds.in) add(f.path, 'high_coupling', 'low', `${f.fan_in} dosya tarafından kullanılıyor; değişiklikleri yüksek risk taşır`, 30);
    if (f.todo_count > 0) add(f.path, 'todo_marker', f.todo_count >= 5 ? 'medium' : 'low', `${f.todo_count} adet TODO/FIXME/HACK notu`, f.todo_count * 10);
    const entryLike = /(^|\/)(index|main|app|server|cli|manage|__init__|__main__|setup|conftest)\.[a-z]+$|(^|\/)(pages|routes|app|bin|scripts|cmd|migrations)\//i.test(f.path);
    if (!f.is_test && f.fan_in === 0 && !entryLike && f.language !== 'go' && f.language !== 'java' && f.loc >= 30) {
      add(f.path, 'dead_code_candidate', 'low', 'Hiçbir dosya tarafından içe aktarılmıyor (kullanılmayan kod olabilir)', 10);
    }
  }

  for (const c of cycles) {
    const sev = c.files.length > 5 ? 'critical' : c.files.length > 2 ? 'high' : 'medium';
    add(c.sample[0], 'circular_dependency', sev, `${c.files.length} dosyalık döngü: ${c.sample.join(' → ')}`, 45 * Math.max(1, c.files.length - 1));
  }

  const tests = sourceFiles.filter((f) => f.is_test).length;
  const prod = sourceFiles.length - tests;
  if (prod >= 15 && tests / prod < 0.1) add(null, 'low_test_coverage', 'medium', `${prod} kaynak dosya için yalnızca ${tests} test dosyası var`, 240);

  const rank = (s) => SEV.indexOf(s);
  items.sort((a, b) => rank(b.severity) - rank(a.severity) || b.effort_minutes - a.effort_minutes);

  const totalLoc = sourceFiles.reduce((s, f) => s + f.loc, 0);
  const minutes = items.reduce((s, i) => s + i.effort_minutes, 0);
  // Sonar tarzı oran: düzeltme maliyeti / (satır başına 12 dk geliştirme maliyeti)
  const ratio = totalLoc ? minutes / (totalLoc * 12) : 0;
  const grade = ratio <= 0.05 ? 'A' : ratio <= 0.1 ? 'B' : ratio <= 0.2 ? 'C' : ratio <= 0.5 ? 'D' : 'E';
  const bySeverity = Object.fromEntries(SEV.map((s) => [s, items.filter((i) => i.severity === s).length]));
  return { items, summary: { minutes, hours: Math.round((minutes / 60) * 10) / 10, ratio: Math.round(ratio * 1000) / 1000, grade, count: items.length, bySeverity } };
}
