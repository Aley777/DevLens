const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));
const int = (v, d) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d);

export const config = {
  env: env.NODE_ENV || 'development',
  port: int(env.PORT, 3000),
  databaseUrl: env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/devlens',
  databaseSsl: bool(env.DATABASE_SSL, false),
  githubApiUrl: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, ''),
  githubToken: env.GITHUB_TOKEN || '',
  anthropicApiKey: env.ANTHROPIC_API_KEY || '',
  anthropicModel: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  appUser: env.APP_USER || 'devlens',
  appPassword: env.APP_PASSWORD || '',
  runWeb: bool(env.RUN_WEB, true),
  runWorker: bool(env.RUN_WORKER, true),
  workerConcurrency: int(env.WORKER_CONCURRENCY, 1),
  keepAnalyses: int(env.KEEP_ANALYSES_PER_REPO, 3),
  limits: {
    maxFileBytes: int(env.MAX_FILE_BYTES, 300_000),
    maxFiles: int(env.MAX_FILES, 5000),
    maxParseFiles: 3000,
    maxArchiveBytes: int(env.MAX_ARCHIVE_MB, 120) * 1e6,
    maxChunks: 8000,
  },
};
