const MAX_CHARS = 3500;

/** camelCase / snake_case tanımlayıcıları kelimelere böl: tam metin aramasını kod için iyileştirir. */
export function expandTokens(text) {
  const ids = new Set(text.match(/[A-Za-z_][A-Za-z0-9_]{3,}/g) || []);
  const out = new Set();
  for (const id of ids) {
    for (const w of id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[_\s]+/)) if (w.length > 2) out.add(w.toLowerCase());
    if (out.size > 500) break;
  }
  return [...out].join(' ');
}

export function chunkFile(path, content, { windowSize = 70, overlap = 10 } = {}) {
  const lines = content.split('\n');
  const chunks = [];
  for (let s = 0; s < lines.length; s += windowSize - overlap) {
    const slice = lines.slice(s, s + windowSize);
    let text = slice.join('\n');
    if (!text.trim()) continue;
    if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS);
    chunks.push({ path, kind: 'code', start_line: s + 1, end_line: s + slice.length, content: text, tokens: expandTokens(text) });
    if (s + windowSize >= lines.length) break;
  }
  return chunks;
}

/** Dosya başına yapısal özet: "X dosyası ne yapar, kimi import eder, kim onu import eder?" sorularına cevap verir. */
export function summaryChunk(file, imports, importedBy) {
  const fns = (file.functions || []).slice(0, 25).map((f) => `${f.name}(cc=${f.complexity})`).join(', ');
  const content = [
    `Dosya: ${file.path} (${file.language}, ${file.loc} LOC, max karmaşıklık ${file.complexity_max})`,
    imports.length ? `İçe aktardığı dosyalar: ${imports.slice(0, 20).join(', ')}` : 'Projedeki başka dosyaları içe aktarmıyor.',
    importedBy.length ? `Bu dosyayı kullananlar (${importedBy.length}): ${importedBy.slice(0, 20).join(', ')}` : 'Projede doğrudan kullanılmıyor.',
    fns ? `Fonksiyonlar: ${fns}` : '',
  ].filter(Boolean).join('\n');
  return { path: file.path, kind: 'summary', start_line: 1, end_line: 1, content, tokens: expandTokens(content) };
}
