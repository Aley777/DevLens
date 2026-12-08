import express from 'express';
import helmet from 'helmet';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { api } from './routes/api.js';
import { startWorker } from './jobs/worker.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
}
function basicAuth(req, res, next) {
  if (!config.appPassword || req.path === '/healthz') return next();
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && token) {
    const [user, ...rest] = Buffer.from(token, 'base64').toString().split(':');
    if (safeEqual(user, config.appUser) && safeEqual(rest.join(':'), config.appPassword)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="DevLens"').status(401).send('Kimlik doğrulama gerekli');
}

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
    app.get('/healthz', (_req, res) => pool.query('SELECT 1').then(() => res.json({ ok: true }), () => res.status(503).json({ ok: false })));
    app.use(basicAuth);
    app.use(express.json({ limit: '50kb' }));
    app.use('/api', api);
    app.get('/vendor/d3.min.js', (_req, res) => res.sendFile(path.join(root, 'node_modules/d3/dist/d3.min.js')));
    app.use(express.static(path.join(root, 'public'), { maxAge: config.env === 'production' ? '1h' : 0 }));
    app.get('*', (_req, res) => res.sendFile(path.join(root, 'public/index.html')));
    server = app.listen(config.port, () => console.log(`[web] http://localhost:${config.port}${config.appPassword ? ' (basic auth açık)' : ' (UYARI: APP_PASSWORD tanımlı değil, uygulama herkese açık)'}`));
  }
  if (config.runWorker) stopWorker = startWorker();

  const shutdown = async (sig) => {
    console.log(`[server] ${sig} alındı, kapatılıyor`);
    server?.close();
    await (await stopWorker)();
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => { console.error('[fatal]', e); process.exit(1); });
