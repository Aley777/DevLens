import { claim, complete, fail, recoverStale } from './queue.js';
import { runAnalysis, markAnalysisFailed } from '../analysis/pipeline.js';
import { config } from '../config.js';

const handlers = {
  analyze_repository: {
    run: (payload) => runAnalysis(payload.analysisId),
    onFinalFailure: (payload, err) => markAnalysisFailed(payload.analysisId, err),
  },
};

export function startWorker() {
  let stopping = false;
  let active = 0;
  const log = (...a) => console.log('[worker]', ...a);

  async function tick() {
    while (!stopping && active < config.workerConcurrency) {
      const job = await claim();
      if (!job) return;
      active++;
      (async () => {
        const h = handlers[job.type];
        try {
          if (!h) throw new Error(`Bilinmeyen iş tipi: ${job.type}`);
          log(`job ${job.id} (${job.type}) başladı, deneme ${job.attempts}`);
          await h.run(job.payload);
          await complete(job.id);
          log(`job ${job.id} bitti`);
        } catch (err) {
          console.error(`[worker] job ${job.id} hata:`, err.message);
          const final = await fail(job, err);
          if (final && h?.onFinalFailure) await h.onFinalFailure(job.payload, err).catch(() => {});
        } finally {
          active--;
        }
      })();
    }
  }

  const loop = setInterval(() => tick().catch((e) => console.error('[worker] tick', e.message)), 2000);
  const rec = setInterval(() => recoverStale().catch(() => {}), 5 * 60_000);
  recoverStale().catch(() => {});
  log(`başladı (concurrency=${config.workerConcurrency})`);

  return async function stop() {
    stopping = true;
    clearInterval(loop);
    clearInterval(rec);
    const t0 = Date.now();
    while (active > 0 && Date.now() - t0 < 20_000) await new Promise((r) => setTimeout(r, 250));
  };
}
