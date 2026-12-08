// DevLens istemcisi: framework'süz, XSS'e karşı yalnızca DOM API (textContent) kullanır.
const $app = document.getElementById('app');
const T = { complex_function: 'Karmaşık fonksiyon', long_function: 'Uzun fonksiyon', deep_nesting: 'Derin iç içe yapı', many_params: 'Çok parametre', large_file: 'Büyük dosya',
  high_coupling: 'Yüksek bağımlılık', todo_marker: 'TODO/FIXME', dead_code_candidate: 'Kullanılmayan kod adayı', circular_dependency: 'Döngüsel bağımlılık', low_test_coverage: 'Test eksikliği' };
const SEV = { low: 'Düşük', medium: 'Orta', high: 'Yüksek', critical: 'Kritik' };
const STATUS = { queued: 'Sırada', running: 'Çalışıyor', completed: 'Tamamlandı', failed: 'Başarısız' };
const LANGCOL = { javascript: '#c9a100', typescript: '#2f4bd6', python: '#1f8a5b', go: '#0d9bb5', java: '#b9770e' };
let pollTimer = null, cfg = { aiEnabled: false };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('tr-TR'));
const chip = (text, cls = '') => h('span', { class: `chip ${cls}` }, text);
const ago = (d) => { const s = (Date.now() - new Date(d)) / 1000; return s < 60 ? 'az önce' : s < 3600 ? `${Math.floor(s / 60)} dk önce` : s < 86400 ? `${Math.floor(s / 3600)} sa önce` : `${Math.floor(s / 86400)} gün önce`; };

async function api(path, opts) {
  const res = await fetch(`/api${path}`, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts?.body ? JSON.stringify(opts.body) : undefined });
  if (res.status === 401) { window.location.replace('/login'); throw new Error('Your session has expired.'); }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `İstek başarısız (${res.status})`);
  return data;
}
const mount = (...nodes) => { $app.replaceChildren(...nodes); window.scrollTo(0, 0); };
const errBox = (e) => h('div', { class: 'err', role: 'alert' }, e.message || String(e));

// ---------------------------------------------------------------- Home
async function home() {
  clearTimeout(pollTimer);
  const input = h('input', { type: 'text', class: 'grow', placeholder: 'https://github.com/owner/repo', 'aria-label': 'GitHub repository bağlantısı', required: true });
  const branch = h('input', { type: 'text', placeholder: 'branch (isteğe bağlı)', 'aria-label': 'Branch', style: { width: '180px' } });
  const msg = h('div');
  const btn = h('button', {}, 'Analiz et');
  const submit = async () => {
    msg.replaceChildren(); btn.disabled = true; btn.textContent = 'Başlatılıyor…';
    try { const r = await api('/analyses', { method: 'POST', body: { url: input.value, branch: branch.value } }); location.hash = `#/a/${r.analysisId}/overview`; }
    catch (e) { msg.replaceChildren(errBox(e)); } finally { btn.disabled = false; btn.textContent = 'Analiz et'; }
  };
  btn.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  const recent = h('div', { class: 'recent' }, h('p', { class: 'note' }, 'Yükleniyor…'));
  mount(
    h('h1', {}, 'Kod tabanını bir bakışta anla.'),
    h('p', { class: 'lede' }, 'Bir GitHub repository bağlantısı ver; klasör yapısını, modüller arası bağımlılıkları, döngüleri, karmaşıklığı ve teknik borcu çıkaralım. Sonra koda soru sor, PR\'ın riskini ölç.'),
    h('div', { class: 'panel' }, h('div', { class: 'row' }, input, branch, btn), msg),
    h('div', { class: 'panel', style: { marginTop: '18px' } }, h('h2', {}, 'Son analizler'), recent),
  );
  try {
    const list = await api('/analyses');
    recent.replaceChildren(...(list.length ? list.map((a) => h('a', { href: `#/a/${a.id}/overview` },
      h('span', {}, h('b', {}, a.repository), ' ', h('span', { class: 'note' }, `${a.branch || ''} · ${ago(a.createdAt)}`)),
      h('span', { class: 'row' }, a.cycles ? chip(`${a.cycles} döngü`, 'high') : null, a.grade ? chip(`Borç ${a.grade}`, a.grade <= 'B' ? 'low' : a.grade === 'C' ? 'medium' : 'high') : null, chip(STATUS[a.status], a.status)))) : [h('p', { class: 'note' }, 'Henüz analiz yok. Yukarıdan bir repo ekleyin.')]));
  } catch (e) { recent.replaceChildren(errBox(e)); }
}

// ---------------------------------------------------------------- Analysis shell
const TABS = [['overview', 'Genel bakış'], ['structure', 'Yapı'], ['graph', 'Bağımlılıklar'], ['complexity', 'Karmaşıklık'], ['debt', 'Teknik borç'], ['ask', 'AI soru-cevap'], ['pr', 'PR risk']];

async function analysis(id, tab = 'overview') {
  clearTimeout(pollTimer);
  let a;
  try { a = await api(`/analyses/${id}`); } catch (e) { return mount(errBox(e)); }
  const head = h('div', { class: 'row', style: { justifyContent: 'space-between' } },
    h('div', {}, h('h2', { style: { margin: 0, fontSize: '24px' } }, a.repository), h('span', { class: 'note mono' }, `${a.branch || ''}${a.commit ? ' @ ' + a.commit.slice(0, 7) : ''}`)),
    h('div', { class: 'row' }, chip(STATUS[a.status], a.status),
      h('button', { class: 'ghost', onclick: async () => { try { const r = await api('/analyses', { method: 'POST', body: { url: a.repository, branch: a.branch } }); location.hash = `#/a/${r.analysisId}/overview`; } catch (e) { alert(e.message); } } }, 'Yeniden analiz et')));
  if (a.status === 'failed') return mount(head, h('div', { class: 'err' }, `Analiz başarısız: ${a.error || 'bilinmeyen hata'}`), h('a', { href: '#/' }, 'Ana sayfaya dön'));
  if (a.status !== 'completed') {
    mount(head, h('div', { class: 'panel', style: { marginTop: '16px' } }, h('b', {}, a.stage || 'Sırada'), h('div', { class: 'progress' }, h('i', { style: { width: `${a.progress}%` } })), h('p', { class: 'note' }, 'Büyük repolar birkaç dakika sürebilir. Sayfayı kapatabilirsiniz; analiz arka planda devam eder.')));
    pollTimer = setTimeout(() => analysis(id, tab), 2000);
    return;
  }
  const body = h('div', {}, h('p', { class: 'note' }, 'Yükleniyor…'));
  mount(head,
    h('nav', { class: 'tabs', 'aria-label': 'Analiz bölümleri' }, TABS.map(([k, label]) => h('a', { href: `#/a/${id}/${k}`, 'aria-current': k === tab ? 'page' : null }, label))),
    body);
  try { body.replaceChildren(await views[tab](a)); if (views[`${tab}After`]) await views[`${tab}After`](a, body); } catch (e) { body.replaceChildren(errBox(e)); }
}

// ---------------------------------------------------------------- Views
const stat = (value, label, cls = '') => h('div', { class: `stat ${cls}` }, h('b', {}, value), h('span', {}, label));
const fileLink = (p) => h('span', { class: 'mono' }, p);
const gradeCls = (g) => (g <= 'B' ? 'ok' : g === 'C' ? 'warn' : 'bad');

const views = {
  async overview(a) {
    const s = a.summary;
    const totalLoc = Object.values(s.languages).reduce((x, l) => x + l.loc, 0) || 1;
    return h('div', { class: 'grid' },
      s.repo.description ? h('p', { class: 'lede', style: { margin: 0 } }, s.repo.description) : null,
      s.truncated ? h('div', { class: 'err' }, 'Repo çok büyük olduğu için analiz kısmi: dosya sayısı limitine ulaşıldı.') : null,
      h('div', { class: 'grid g4' },
        stat(fmt(s.sourceFiles), `kaynak dosya (${fmt(s.files)} toplam)`), stat(fmt(s.loc), 'satır kod'),
        stat(fmt(s.cycles), `döngüsel bağımlılık${s.cycles ? ` · ${s.filesInCycles} dosya` : ''}`, s.cycles ? 'bad' : 'ok'),
        stat(s.debt.grade, `teknik borç · ~${s.debt.hours} saat`, gradeCls(s.debt.grade)),
        stat(s.avgComplexity, `ort. karmaşıklık · en yüksek ${s.maxComplexity}`, s.maxComplexity >= 25 ? 'warn' : ''), stat(fmt(s.functions), 'fonksiyon'), stat(fmt(s.edges), 'iç bağımlılık bağı'), stat(fmt(s.testFiles), 'test dosyası', s.testFiles ? '' : 'warn')),
      h('div', { class: 'grid g2' },
        h('div', { class: 'panel' }, h('h2', {}, 'Diller'),
          ...Object.entries(s.languages).sort((x, y) => y[1].loc - x[1].loc).slice(0, 8).map(([l, v]) => h('div', { class: 'row', style: { gap: '8px', margin: '6px 0' } },
            h('span', { style: { width: '90px' } }, l), h('div', { class: 'bar', style: { flex: 1 } }, h('i', { style: { width: `${(v.loc / totalLoc) * 100}%`, background: LANGCOL[l] || 'var(--blue)' } })), h('span', { class: 'note num' }, `${fmt(v.loc)} satır`))),
          s.approximateLanguages?.length ? h('p', { class: 'note' }, `${s.approximateLanguages.join(', ')} için çözümleme regex tabanlıdır (yaklaşık).`) : null),
        h('div', { class: 'panel' }, h('h2', {}, 'En çok kullanılan dosyalar'), s.hubs.length ? h('table', {}, h('tbody', {}, s.hubs.map((x) => h('tr', {}, h('td', {}, fileLink(x.path)), h('td', { class: 'num' }, `${x.fanIn} kullanıcı`))))) : h('p', { class: 'note' }, 'Dosyalar arası bağımlılık bulunamadı.'))),
      h('div', { class: 'panel' }, h('h2', {}, 'Başlıca dış bağımlılıklar'), h('div', { class: 'row', style: { gap: '6px' } }, s.externalDeps.length ? s.externalDeps.map((d) => chip(`${d.name} · ${d.count}`)) : 'Bulunamadı.')));
  },

  async structure(a) {
    const files = await api(`/analyses/${a.id}/tree`);
    const root = { name: '', children: new Map(), loc: 0, files: 0 };
    for (const f of files) {
      let n = root; const parts = f.p.split('/');
      parts.forEach((part, i) => {
        n.loc += f.loc; n.files++;
        if (i === parts.length - 1) n.children.set(part, { name: part, file: f, loc: f.loc });
        else { if (!n.children.has(part)) n.children.set(part, { name: part, children: new Map(), loc: 0, files: 0 }); n = n.children.get(part); }
      });
    }
    const maxLoc = Math.max(1, ...files.map((f) => f.loc));
    const render = (node, depth) => h('ul', {}, [...node.children.values()].sort((x, y) => (!!y.children - !!x.children) || x.name.localeCompare(y.name)).map((c) => {
      if (c.file) return h('li', {}, h('div', {}, h('span', { class: 'mono' }, c.name), h('span', { class: 'meta' }, c.file.cy ? chip('döngü', 'high') : null, c.file.cc >= 15 ? chip(`cc ${c.file.cc}`, c.file.cc >= 25 ? 'high' : 'medium') : null, c.file.src ? h('span', { class: 'bar', style: { width: '70px' } }, h('i', { style: { width: `${Math.min(100, (c.loc / maxLoc) * 100)}%` } })) : null, h('span', { style: { width: '60px', textAlign: 'right' } }, c.file.src ? fmt(c.loc) : ''))));
      const sub = h('div', { hidden: depth >= 1 }, render(c, depth + 1));
      const btn = h('button', { class: 'dir', 'aria-expanded': String(depth < 1), onclick: () => { sub.hidden = !sub.hidden; btn.setAttribute('aria-expanded', String(!sub.hidden)); btn.firstChild.textContent = sub.hidden ? '▸ ' : '▾ '; } }, h('span', {}, depth < 1 ? '▾ ' : '▸ '), c.name);
      return h('li', {}, h('div', {}, btn, h('span', { class: 'meta' }, `${fmt(c.files)} dosya · ${fmt(c.loc)} satır`)), sub);
    }));
    const treeBox = h('div', { class: 'tree panel' }, render(root, 0));
    const mapBox = h('div', { id: 'treemap', class: 'panel', hidden: true, style: { height: '620px', padding: 0, position: 'relative' } });
    const toggle = h('button', { class: 'ghost', onclick: () => { const showMap = mapBox.hidden; mapBox.hidden = !showMap; treeBox.hidden = showMap; toggle.textContent = showMap ? 'Ağaç görünümü' : 'Treemap görünümü'; if (showMap) drawTreemap(mapBox, root); } }, 'Treemap görünümü');
    return h('div', {}, h('div', { class: 'row', style: { marginBottom: '10px' } }, toggle, h('span', { class: 'note' }, 'Treemap: alan = satır sayısı, renk = en yüksek karmaşıklık.')), treeBox, mapBox);
  },

  async graph(a) {
    const box = h('div', { id: 'graph', role: 'img', 'aria-label': 'Bağımlılık grafiği' });
    const level = h('select', { 'aria-label': 'Seviye' }, h('option', { value: 'file' }, 'Dosya seviyesi'), h('option', { value: 'folder' }, 'Klasör seviyesi'));
    const only = h('label', { class: 'row', style: { gap: '6px' } }, h('input', { type: 'checkbox', id: 'onlyCycles' }), 'Sadece döngüler');
    const search = h('input', { type: 'search', placeholder: 'Dosya ara…', 'aria-label': 'Dosya ara' });
    const info = h('span', { class: 'note' });
    const cyclesBox = h('div', { class: 'panel', style: { marginTop: '14px' } });
    const state = { a, box, level, only, search, info, cyclesBox };
    views._graphState = state;
    return h('div', {}, h('div', { class: 'row', style: { marginBottom: '8px' } }, level, only, search, info),
      h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: LANGCOL.javascript } }), 'JavaScript'), h('span', {}, h('i', { style: { background: LANGCOL.typescript } }), 'TypeScript'), h('span', {}, h('i', { style: { background: LANGCOL.python } }), 'Python'), h('span', {}, h('i', { style: { background: 'var(--red)' } }), 'Döngü içinde'), h('span', {}, 'Boyut = kullanılma sayısı · kesikli çizgi = yalnızca tip import\'u')), box, cyclesBox);
  },
  async graphAfter(a) { await drawGraph(views._graphState); },

  async complexity(a) {
    const d = await api(`/analyses/${a.id}/complexity?limit=40`);
    const colors = { '1-5': 'var(--green)', '6-10': 'var(--blue)', '11-20': 'var(--amber)', '21-50': 'var(--red)', '51+': 'var(--red)' };
    const order = ['1-5', '6-10', '11-20', '21-50', '51+'];
    const dist = Object.fromEntries(d.distribution.map((x) => [x.bucket, x.n]));
    const maxN = Math.max(1, ...Object.values(dist));
    return h('div', { class: 'grid' },
      h('div', { class: 'panel' }, h('h2', {}, 'Fonksiyon karmaşıklığı dağılımı'), h('p', { class: 'note' }, 'Döngüsel karmaşıklık (cc): 10 üstü gözden geçirmeye, 25 üstü bölmeye değer.'),
        ...order.map((k) => h('div', { class: 'row', style: { gap: '10px', margin: '6px 0' } }, h('span', { class: 'mono', style: { width: '56px' } }, k), h('div', { class: 'bar', style: { flex: 1, background: 'var(--line)' } }, h('i', { style: { width: `${((dist[k] || 0) / maxN) * 100}%`, background: colors[k] } })), h('span', { class: 'note' }, fmt(dist[k] || 0)))), h('p', { class: 'note' }, d.note)),
      h('div', { class: 'panel scroll' }, h('h2', {}, 'En karmaşık fonksiyonlar'), h('table', {}, h('thead', {}, h('tr', {}, ['Fonksiyon', 'Dosya', 'cc', 'Satır', 'İç içe', 'Param.'].map((x, i) => h('th', { class: i > 1 ? 'num' : '' }, x)))),
        h('tbody', {}, d.functions.map((f) => h('tr', {}, h('td', { class: 'mono' }, f.name), h('td', { class: 'mono' }, `${f.path}:${f.line}`), h('td', { class: 'num' }, chip(f.complexity, f.complexity >= 25 ? 'high' : f.complexity >= 15 ? 'medium' : 'low')), h('td', { class: 'num' }, f.length), h('td', { class: 'num' }, f.nesting), h('td', { class: 'num' }, f.params)))))),
      h('div', { class: 'panel scroll' }, h('h2', {}, 'Dosya bazında toplam karmaşıklık'), h('table', {}, h('thead', {}, h('tr', {}, ['Dosya', 'Satır', 'Fonk.', 'Toplam cc', 'Maks cc'].map((x, i) => h('th', { class: i ? 'num' : '' }, x)))),
        h('tbody', {}, d.files.slice(0, 25).map((f) => h('tr', {}, h('td', { class: 'mono' }, f.path), h('td', { class: 'num' }, fmt(f.loc)), h('td', { class: 'num' }, f.fn_count), h('td', { class: 'num' }, fmt(f.complexity_total)), h('td', { class: 'num' }, f.complexity_max)))))));
  },

  async debt(a) {
    const d = await api(`/analyses/${a.id}/debt?limit=150`);
    const s = d.summary;
    return h('div', { class: 'grid' },
      h('div', { class: 'grid g4' }, stat(s.grade, 'Teknik borç notu', gradeCls(s.grade)), stat(`~${s.hours} sa`, 'tahmini düzeltme süresi'), stat(fmt(s.count), 'bulgu'), stat(`${s.bySeverity.critical + s.bySeverity.high}`, 'yüksek/kritik bulgu', s.bySeverity.critical + s.bySeverity.high ? 'bad' : 'ok')),
      h('div', { class: 'grid g2' },
        h('div', { class: 'panel' }, h('h2', {}, 'Türlere göre'), h('table', {}, h('tbody', {}, d.byType.map((t) => h('tr', {}, h('td', {}, T[t.type] || t.type), h('td', { class: 'num' }, t.count), h('td', { class: 'num note' }, `${Math.round(t.minutes / 6) / 10} sa`)))))),
        h('div', { class: 'panel' }, h('h2', {}, 'En borçlu dosyalar'), h('table', {}, h('tbody', {}, d.topFiles.map((t) => h('tr', {}, h('td', { class: 'mono' }, t.path), h('td', { class: 'num' }, t.count), h('td', { class: 'num note' }, `${Math.round(t.minutes / 6) / 10} sa`))))))),
      h('div', { class: 'panel scroll' }, h('h2', {}, 'Bulgular'), h('table', {}, h('thead', {}, h('tr', {}, ['Önem', 'Tür', 'Konum', 'Detay', 'Süre'].map((x, i) => h('th', { class: i === 4 ? 'num' : '' }, x)))),
        h('tbody', {}, d.items.map((i) => h('tr', {}, h('td', {}, chip(SEV[i.severity], i.severity)), h('td', {}, T[i.type] || i.type), h('td', { class: 'mono' }, i.path ? `${i.path}${i.line ? ':' + i.line : ''}` : 'proje'), h('td', {}, i.message), h('td', { class: 'num note' }, `${i.effort_minutes} dk`)))))),
      h('p', { class: 'note' }, 'Not: süreler yaklaşık tahminlerdir; not, düzeltme maliyetinin satır başına 12 dk geliştirme maliyetine oranıyla hesaplanır (A ≤ %5, B ≤ %10, C ≤ %20, D ≤ %50).'));
  },

  async ask(a) {
    const q = h('textarea', { class: 'grow', rows: 2, placeholder: 'Örn. Kimlik doğrulama nasıl çalışıyor? / server.js hangi modüllere bağımlı?', 'aria-label': 'Soru' });
    const out = h('div', { style: { marginTop: '14px' } });
    const btn = h('button', {}, 'Sor');
    const run = async (text) => {
      if (text) q.value = text;
      btn.disabled = true; btn.textContent = 'Düşünüyor…'; out.replaceChildren();
      try {
        const r = await api(`/analyses/${a.id}/ask`, { method: 'POST', body: { question: q.value } });
        out.replaceChildren(h('div', { class: 'panel' }, chip(r.mode === 'llm' ? 'AI cevabı' : 'Arama sonuçları'), h('div', { class: 'answer', style: { marginTop: '8px' } }, renderMd(r.answer)),
          r.snippets ? r.snippets.map((s) => h('div', {}, h('p', { class: 'mono' }, `${s.path}:${s.start}-${s.end}`), h('pre', { class: 'mono', style: { overflow: 'auto', background: 'var(--blue-soft)', padding: '8px' } }, s.text))) : null,
          r.sources.length ? h('p', { class: 'note' }, 'Kaynaklar: ', r.sources.map((s) => h('span', { class: 'mono', style: { marginRight: '10px' } }, `${s.path}:${s.start}-${s.end}`))) : null));
      } catch (e) { out.replaceChildren(errBox(e)); } finally { btn.disabled = false; btn.textContent = 'Sor'; }
    };
    btn.addEventListener('click', () => run());
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) run(); });
    const samples = ['Bu proje ne yapıyor ve ana modüller neler?', 'Hangi dosyalar en riskli, neden?', 'Döngüsel bağımlılıkları nasıl çözerim?'];
    return h('div', {}, h('div', { class: 'panel' }, h('div', { class: 'row' }, q, btn), h('div', { class: 'hint' }, samples.map((s) => h('button', { class: 'ghost', onclick: () => run(s) }, s))),
      cfg.aiEnabled ? null : h('p', { class: 'note' }, 'AI modeli yapılandırılmamış (ANTHROPIC_API_KEY). Şimdilik ilgili kod parçaları listelenir.')), out);
  },

  async pr(a) {
    const input = h('input', { type: 'text', placeholder: 'PR numarası veya bağlantısı (örn. 123)', 'aria-label': 'PR numarası', class: 'grow' });
    const out = h('div', { style: { marginTop: '14px' } });
    const btn = h('button', {}, 'Riski hesapla');
    const run = async () => {
      btn.disabled = true; btn.textContent = 'Analiz ediliyor…'; out.replaceChildren();
      try { out.replaceChildren(prResult(await api(`/analyses/${a.id}/pr-risk`, { method: 'POST', body: { pr: input.value } }))); }
      catch (e) { out.replaceChildren(errBox(e)); } finally { btn.disabled = false; btn.textContent = 'Riski hesapla'; }
    };
    btn.addEventListener('click', run); input.addEventListener('keydown', (e) => e.key === 'Enter' && run());
    return h('div', {}, h('div', { class: 'panel' }, h('div', { class: 'row' }, input, btn), h('p', { class: 'note' }, `${a.repository} reposundaki bir PR'ın değişen dosyaları, bağımlılık grafiği ve karmaşıklık verisiyle birlikte puanlanır.`)), out);
  },
};

function prResult(r) {
  const cls = r.level;
  return h('div', { class: 'grid' },
    h('div', { class: 'panel' }, h('div', { class: 'row', style: { gap: '24px' } }, h('div', {}, h('div', { class: 'score' }, r.score), h('span', { class: 'note' }, '/ 100')), h('div', {}, chip({ low: 'Düşük risk', medium: 'Orta risk', high: 'Yüksek risk', critical: 'Kritik risk' }[r.level], cls), h('h2', { style: { margin: '6px 0 0' } }, `#${r.pr.number} ${r.pr.title}`), h('span', { class: 'note' }, `${r.pr.author} · ${r.pr.head} → ${r.pr.base} · `), h('a', { href: r.pr.url, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub\'da aç'))),
      ...(r.warnings || []).map((w) => h('div', { class: 'err' }, w))),
    r.aiSummary ? h('div', { class: 'panel' }, h('h2', {}, 'AI değerlendirmesi'), h('div', { class: 'answer' }, renderMd(r.aiSummary))) : null,
    h('div', { class: 'grid g2' },
      h('div', { class: 'panel' }, h('h2', {}, 'Risk faktörleri'), r.factors.length ? h('table', {}, h('tbody', {}, r.factors.map((f) => h('tr', {}, h('td', {}, h('b', {}, f.label), h('div', { class: 'note' }, f.detail)), h('td', { class: 'num' }, `+${f.points}`))))) : h('p', { class: 'note' }, 'Belirgin bir risk faktörü yok.'),
        r.suggestions.length ? h('div', {}, h('h3', { style: { marginTop: '14px' } }, 'Öneriler'), h('ul', {}, r.suggestions.map((s) => h('li', {}, s)))) : null),
      h('div', { class: 'panel' }, h('h2', {}, `Etkilenen dosyalar (${r.impactedCount})`), r.impacted.length ? h('div', { style: { maxHeight: '320px', overflow: 'auto' } }, h('table', {}, h('tbody', {}, r.impacted.map((i) => h('tr', {}, h('td', { class: 'mono' }, i.path), h('td', { class: 'num note' }, i.depth === 1 ? 'doğrudan' : `${i.depth}. seviye`)))))) : h('p', { class: 'note' }, 'Bu değişiklikten etkilenen başka dosya bulunamadı.')),
    ),
    h('div', { class: 'panel scroll' }, h('h2', {}, 'Değişen dosyalar'), h('table', {}, h('thead', {}, h('tr', {}, ['Dosya', 'Durum', '+/−', 'cc', 'Kullanıcı'].map((x, i) => h('th', { class: i > 1 ? 'num' : '' }, x)))),
      h('tbody', {}, r.files.slice(0, 60).map((f) => h('tr', {}, h('td', { class: 'mono' }, f.path, f.inCycle ? ' ' : '', f.inCycle ? chip('döngü', 'high') : null), h('td', {}, f.status), h('td', { class: 'num' }, `+${f.additions} −${f.deletions}`), h('td', { class: 'num' }, f.complexityMax ?? '–'), h('td', { class: 'num' }, f.fanIn ?? '–')))))));
}

// Minimal ve güvenli markdown: önce DOM'a metin olarak ekler (HTML yorumlamaz).
function renderMd(text) {
  const out = document.createDocumentFragment();
  text.split(/```(?:\w+)?\n?/).forEach((part, i) => {
    if (i % 2) return out.append(h('pre', {}, part.trim()));
    part.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).forEach((tok) => {
      if (/^`[^`]+`$/.test(tok)) out.append(h('code', {}, tok.slice(1, -1)));
      else if (/^\*\*[^*]+\*\*$/.test(tok)) out.append(h('b', {}, tok.slice(2, -2)));
      else out.append(document.createTextNode(tok));
    });
  });
  return out;
}

// ---------------------------------------------------------------- Treemap
function drawTreemap(box, root) {
  box.replaceChildren();
  const toH = (n) => (n.children ? { name: n.name, children: [...n.children.values()].map(toH) } : { name: n.name, value: Math.max(1, n.loc), cc: n.file.cc, src: n.file.src });
  const hier = d3.hierarchy(toH(root)).sum((d) => d.value || 0).sort((x, y) => y.value - x.value);
  const w = box.clientWidth, hgt = box.clientHeight;
  d3.treemap().size([w, hgt]).paddingInner(1).paddingTop((d) => (d.depth ? 14 : 0)).round(true)(hier);
  const color = (cc, src) => (!src ? '#e9e6dd' : cc >= 25 ? '#d12e4f' : cc >= 15 ? '#e0a23a' : cc >= 8 ? '#8fa3f0' : '#b9c4f7');
  const svg = d3.select(box).append('svg').attr('width', w).attr('height', hgt);
  const g = svg.selectAll('g').data(hier.descendants().filter((d) => d.depth > 0 && d.depth <= 3 || !d.children)).join('g').attr('transform', (d) => `translate(${d.x0},${d.y0})`);
  g.append('rect').attr('width', (d) => Math.max(0, d.x1 - d.x0)).attr('height', (d) => Math.max(0, d.y1 - d.y0)).attr('fill', (d) => (d.children ? 'none' : color(d.data.cc, d.data.src))).attr('stroke', (d) => (d.children ? '#bdb8a9' : 'none'));
  g.append('title').text((d) => `${d.ancestors().reverse().slice(1).map((x) => x.data.name).join('/')} — ${d.value} satır`);
  g.filter((d) => d.x1 - d.x0 > 50 && d.y1 - d.y0 > 14).append('text').attr('x', 3).attr('y', 11).attr('font-size', 11).attr('fill', '#16181d').text((d) => d.data.name.slice(0, Math.floor((d.x1 - d.x0) / 6.5)));
}

// ---------------------------------------------------------------- Dependency graph
async function drawGraph(st) {
  const { a, box, level, only, search, info, cyclesBox } = st;
  const cycles = await api(`/analyses/${a.id}/cycles`);
  cyclesBox.replaceChildren(h('h2', {}, `Döngüsel bağımlılıklar (${cycles.length})`),
    ...(cycles.length ? cycles.slice(0, 30).map((c) => h('div', { style: { padding: '8px 0', borderBottom: '1px solid var(--line)' } }, chip(`${c.size} dosya`, c.size > 5 ? 'critical' : 'high'), ' ',
      h('button', { class: 'ghost', style: { padding: '2px 8px', fontSize: '12px' }, onclick: () => { st.highlight?.(new Set(c.files)); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, 'Grafikte göster'), h('div', { class: 'mono', style: { marginTop: '4px', wordBreak: 'break-all' } }, c.sample.join(' → ')))) : [h('p', { class: 'note' }, 'Döngüsel bağımlılık bulunamadı. 🎉')]));

  async function load() {
    box.replaceChildren(h('p', { class: 'note', style: { padding: '12px' } }, 'Yükleniyor…'));
    const data = await api(`/analyses/${a.id}/graph?level=${level.value}`);
    box.replaceChildren();
    let nodes = data.nodes.map((n) => ({ ...n })), edges = data.edges.map((e) => ({ ...e }));
    if (only.querySelector('input').checked) {
      nodes = nodes.filter((n) => n.inCycle || n.folderCycle);
      const ids = new Set(nodes.map((n) => n.id)); edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.inCycle);
    }
    info.textContent = `${nodes.length} düğüm · ${edges.length} bağ${data.truncated ? ' · en önemli düğümler gösteriliyor' : ''}`;
    if (!nodes.length) return box.replaceChildren(h('p', { class: 'note', style: { padding: '12px' } }, 'Gösterilecek bağımlılık yok.'));
    const w = box.clientWidth, hgt = box.clientHeight;
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${w} ${hgt}`);
    svg.append('defs').selectAll('marker').data([['n', '#9aa0ad'], ['c', '#d12e4f']]).join('marker').attr('id', (d) => `arr-${d[0]}`).attr('viewBox', '0 -4 8 8').attr('refX', 14).attr('markerWidth', 6).attr('markerHeight', 6).attr('orient', 'auto').append('path').attr('d', 'M0,-4L8,0L0,4').attr('fill', (d) => d[1]);
    const layer = svg.append('g');
    svg.call(d3.zoom().scaleExtent([0.1, 6]).on('zoom', (ev) => layer.attr('transform', ev.transform)));
    const isFolder = data.level === 'folder';
    const rad = (n) => (isFolder ? 6 + Math.sqrt(n.loc) / 6 : 4 + Math.sqrt(n.fanIn) * 2.2);
    const col = (n) => (n.inCycle || n.folderCycle ? '#d12e4f' : n.isTest ? '#a6a395' : isFolder ? '#2f4bd6' : LANGCOL[n.language] || '#2f4bd6');
    const link = layer.append('g').selectAll('line').data(edges).join('line').attr('stroke', (e) => (e.inCycle ? '#d12e4f' : '#9aa0ad')).attr('stroke-opacity', (e) => (e.inCycle ? 1 : 0.45)).attr('stroke-width', (e) => (e.inCycle ? 1.8 : isFolder ? Math.min(4, 0.6 + Math.log2(1 + e.weight)) : 0.8)).attr('stroke-dasharray', (e) => (e.kind === 'type' ? '3 3' : null)).attr('marker-end', (e) => `url(#arr-${e.inCycle ? 'c' : 'n'})`);
    const sim = d3.forceSimulation(nodes).force('link', d3.forceLink(edges).id((d) => d.id).distance(isFolder ? 120 : 50).strength(0.4)).force('charge', d3.forceManyBody().strength(isFolder ? -400 : -90)).force('center', d3.forceCenter(w / 2, hgt / 2)).force('collide', d3.forceCollide().radius((d) => rad(d) + 2));
    const label = (d) => d.id.split('/').pop();
    const node = layer.append('g').selectAll('g').data(nodes).join('g').style('cursor', 'pointer').call(d3.drag().on('start', (ev, d) => { if (!ev.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; }).on('drag', (ev, d) => { d.fx = ev.x; d.fy = ev.y; }).on('end', (ev, d) => { if (!ev.active) sim.alphaTarget(0); d.fx = d.fy = null; }));
    node.append('circle').attr('r', rad).attr('fill', col).attr('stroke', '#fff').attr('stroke-width', 1.5);
    node.append('title').text((d) => (isFolder ? `${d.id}\n${d.files} dosya, ${d.loc} satır` : `${d.id}\n${d.loc} satır · cc ${d.cc} · ${d.fanIn} kullanıcı · ${d.fanOut} bağımlılık`));
    node.filter((d) => isFolder || d.fanIn >= 4 || d.inCycle).append('text').text(label).attr('x', 8).attr('y', 3).attr('font-size', 10).attr('fill', '#16181d').attr('paint-order', 'stroke').attr('stroke', '#fff').attr('stroke-width', 3);
    sim.on('tick', () => { link.attr('x1', (e) => e.source.x).attr('y1', (e) => e.source.y).attr('x2', (e) => e.target.x).attr('y2', (e) => e.target.y); node.attr('transform', (d) => `translate(${d.x},${d.y})`); });
    const panel = h('div', { class: 'side', hidden: true }); box.append(panel);
    node.on('click', (ev, d) => {
      const outs = edges.filter((e) => e.source.id === d.id).map((e) => e.target.id), ins = edges.filter((e) => e.target.id === d.id).map((e) => e.source.id);
      panel.hidden = false;
      panel.replaceChildren(h('b', { class: 'mono', style: { wordBreak: 'break-all' } }, d.id), h('h3', { style: { marginTop: '10px' } }, `Bağımlı olduğu (${outs.length})`), h('div', { class: 'mono' }, outs.slice(0, 25).map((x) => h('div', {}, x))), h('h3', { style: { marginTop: '10px' } }, `Kullananlar (${ins.length})`), h('div', { class: 'mono' }, ins.slice(0, 25).map((x) => h('div', {}, x))), h('button', { class: 'ghost', style: { marginTop: '10px' }, onclick: () => (panel.hidden = true) }, 'Kapat'));
    });
    st.highlight = (set) => { node.style('opacity', (d) => (set.has(d.id) ? 1 : 0.12)); link.style('opacity', (e) => (set.has(e.source.id) && set.has(e.target.id) ? 1 : 0.05)); };
    search.oninput = () => { const t = search.value.trim().toLowerCase(); if (!t) { node.style('opacity', 1); link.style('opacity', null); return; } st.highlight(new Set(nodes.filter((n) => n.id.toLowerCase().includes(t)).map((n) => n.id))); };
  }
  level.onchange = load; only.querySelector('input').onchange = load;
  await load();
}

// ---------------------------------------------------------------- Router
async function route() {
  const m = location.hash.match(/^#\/a\/(\d+)(?:\/(\w+))?/);
  if (m) return analysis(Number(m[1]), TABS.some(([k]) => k === m[2]) ? m[2] : 'overview');
  return home();
}
window.addEventListener('hashchange', route);
async function initializeApp() {
  try {
    const [{ user }, c] = await Promise.all([api('/auth/me'), api('/config')]);
    cfg = c;
    const tools = document.getElementById('account-tools');
    const email = document.getElementById('account-email');
    const logout = document.getElementById('logout-button');
    email.textContent = user.name || user.email;
    tools.hidden = false;
    logout.addEventListener('click', async () => {
      logout.disabled = true;
      try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); }
      finally { window.location.replace('/login'); }
    });
    route();
  } catch (error) {
    if (!window.location.pathname.endsWith('/login')) window.location.replace('/login');
  }
}
initializeApp();
