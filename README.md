# DevLens — Codebase Intelligence Platform

GitHub repository bağlantısı ver; DevLens projeyi analiz etsin:

| Özellik | Nasıl çalışır |
|---|---|
| Proje analizi | Repo tarball'ı tek istekle indirilir (diske yazılmaz), arka plan job'ı ile işlenir |
| Yapı görselleştirme | Klasör ağacı (LOC / karmaşıklık rozetleri) + treemap |
| Bağımlılık grafiği | Dosya ve klasör seviyesinde force-directed graf (d3), tsconfig alias ve monorepo workspace çözümü |
| Circular dependency | Tarjan SCC (iteratif), her döngü için en kısa örnek halka; type-only import'lar döngü sayılmaz |
| Karmaşıklık | JS/TS: Babel AST ile fonksiyon bazlı cyclomatic complexity, iç içe seviye, uzunluk, parametre sayısı |
| Teknik borç | Kural tabanlı bulgular + tahmini düzeltme süresi + A–E notu |
| AI soru-cevap | PostgreSQL full-text arama (RAG) + bağımlılık grafı bağlamı → Claude; kaynak dosya:satır referanslı |
| PR risk analizi | Boyut, kapsam, karmaşıklık, blast radius (dolaylı bağımlılar), döngüler, test eksikliği, hassas yollar, silinen dosyalar → 0-100 skor |

**Dil desteği:** JavaScript/TypeScript tam AST ile. Python, Go, Java regex tabanlı (import grafiği doğru, karmaşıklık yaklaşık).

## Render'a deploy

1. Bu klasörü bir GitHub reposuna push edin.
2. Render Dashboard → **New → Blueprint** → repoyu seçin. `render.yaml` hem web servisini hem PostgreSQL'i oluşturur.
3. Servis ortam değişkenlerini girin (Dashboard → Environment):
   - `APP_PASSWORD` — **mutlaka ayarlayın.** Boşsa uygulama herkese açıktır ve GitHub/Anthropic kotanızı herkes kullanabilir. Kullanıcı adı `APP_USER` (varsayılan `devlens`).
   - `GITHUB_TOKEN` — rate limit'i 60 → 5000/saat yapar. Token'ın eriştiği private repolar da analiz edilebilir olur.
   - `ANTHROPIC_API_KEY` — AI cevapları ve PR özeti için. Yoksa soru-cevap sadece ilgili kod parçalarını listeler.
4. Deploy bitince `/healthz` 200 dönmeli. Şema, açılışta otomatik uygulanır (`src/schema.sql`, idempotent).

Render notları:
- Free web servisi 15 dk hareketsizlikten sonra uyur; uyurken kuyruktaki iş de durur. Ciddi kullanım için `starter` plan önerilir.
- Free PostgreSQL 30 gün sonra silinir; kalıcı kullanım için ücretli plan seçin.
- Dış (external) DB URL'si kullanacaksanız `DATABASE_SSL=true` yapın.
- Varsayılan olarak worker web sürecinin içinde çalışır (`RUN_WORKER=true`). Trafik artınca `render.yaml` içindeki worker bloğunu açın, web'de `RUN_WORKER=false` yapın.

## Yerelde çalıştırma

```bash
cp .env.example .env        # DATABASE_URL vb. düzenleyin (Node 20+, PostgreSQL 13+)
export $(grep -v '^#' .env | xargs)
npm install
npm start                   # http://localhost:3000
npm test                    # birim testleri
DATABASE_URL=... node scripts/e2e.mjs fixture.tgz   # sahte GitHub ile uçtan uca test
```

## Mimari

```
public/            vanilla JS SPA (d3 ile graf/treemap), XSS'e karşı yalnızca DOM API
src/server.js      Express + helmet (CSP) + basic auth + rate limit; web ve worker aynı süreçte veya ayrı
src/routes/api.js  REST API
src/jobs/          PostgreSQL tabanlı kuyruk (FOR UPDATE SKIP LOCKED, yeniden deneme, stale job kurtarma)
src/analysis/      pipeline → parser (AST) → resolver → graph (Tarjan) → debt → chunker
src/ai/            llm.js (Anthropic Messages API), qa.js (retrieval + prompt)
src/pr/risk.js     PR risk skoru
```

Akış: `POST /api/analyses` → job kuyruğa → worker tarball'ı indirir → AST/import çıkarımı → bağımlılık grafı ve döngüler → teknik borç → arama indeksi → tek transaction'da kayıt. Her repo için son `KEEP_ANALYSES_PER_REPO` (3) analiz saklanır.

### API

| Method | Yol |
|---|---|
| POST | `/api/analyses` `{url, branch?}` |
| GET | `/api/analyses`, `/api/analyses/:id` |
| GET | `/api/analyses/:id/{tree,graph?level=file\|folder,cycles,complexity,debt}` |
| POST | `/api/analyses/:id/ask` `{question}` |
| POST | `/api/analyses/:id/pr-risk` `{pr}` (numara veya PR URL'si) |

## Bilinen sınırlar ve yol haritası

- Limitler: dosya başı 300 KB, 5000 dosya, 120 MB arşiv (env ile değiştirilebilir). Aşılırsa analiz kısmi olur ve arayüzde uyarılır.
- RAG şu an Postgres full-text (camelCase/snake_case açılımlı) kullanıyor. Anlamsal arama için `pgvector` + embedding eklenebilir; `chunks` tablosu buna hazır.
- Kullanıcı hesabı yok; tek parola ile korunur. Çok kullanıcılı kullanım için GitHub OAuth eklenmeli (kullanıcı başına token, private repo erişimi).
- Teknik borç ve PR risk mesajları Türkçe, `src/analysis/debt.js` ve `src/pr/risk.js` içinde.
- Python `import os` gibi standart kütüphane importları "dış bağımlılık" listesinde görünebilir.
- Git geçmişi (churn, hotspot) henüz kullanılmıyor; GitHub commits API ile eklenebilir.
- GitHub webhook ile PR açıldığında otomatik risk yorumu: planlanabilir; `jobs` altyapısı hazır.
