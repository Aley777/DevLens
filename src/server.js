import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { api } from './routes/api.js';
import { auth } from './routes/auth.js';
import { requireAuth, requirePageAuth } from './auth.js';
import { startWorker } from './jobs/worker.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  await migrate();
  let stopWorker = async () => {};
  let server;

  if (config.runWeb) {
    const app = express();
    app.set('trust proxy', 1);
    app.disable('x-powered-by');
    app.use(helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"] } },
    }));
    app.use(express.json({ limit: '50kb' }));
    app.get('/healthz', (_req, res) => pool.query('SELECT 1').then(() => res.json({ ok: true }), () => res.status(503).json({ ok: false })));

    // Public authentication endpoints; application data remains behind a user session.
    app.use('/api/auth', auth);
    app.use('/api', requireAuth, api);

    // The login screen and its stylesheet/script are public.
    app.get('/login', (_req, res) => res.sendFile(path.join(root, 'public/login.html')));
    app.get('/auth.js', (_req, res) => res.sendFile(path.join(root, 'public/auth.js')));
    app.get('/styles.css', (_req, res) => res.sendFile(path.join(root, 'public/styles.css')));

    // All application pages and static assets require a valid account session.
    app.use(requirePageAuth);
    app.get('/vendor/d3.min.js', (_req, res) => res.sendFile(path.join(root, 'node_modules/d3/dist/d3.min.js')));
    app.use(express.static(path.join(root, 'public'), { maxAge: config.env === 'production' ? '1h' : 0 }));
    app.get('*', (_req, res) => res.sendFile(path.join(root, 'public/index.html')));
    app.use((err, _req, res, _next) => {
      console.error('[server]', err);
      res.status(500).json({ error: 'An unexpected server error occurred.' });
    });
    server = app.listen(config.port, () => console.log(`[web] listening on port ${config.port} (account authentication enabled)`));
  }
  if (config.runWorker) stopWorker = startWorker();

  const shutdown = async (sig) => {
    console.log(`[server] ${sig} received, shutting down`);
    server?.close();
    await stopWorker();
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => { console.error('[fatal]', e); process.exit(1); });
