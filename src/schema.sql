CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_sessions_expiry_idx ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS repositories (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  default_branch TEXT,
  description TEXT,
  stars INT,
  is_private BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Scope repositories to the account that created them. Existing legacy rows remain unassigned.
ALTER TABLE repositories ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE repositories DROP CONSTRAINT IF EXISTS repositories_owner_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS repositories_user_owner_name_uidx
  ON repositories (user_id, owner, name) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS analyses (
  id BIGSERIAL PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  branch TEXT,
  commit_sha TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  stage TEXT,
  progress INT NOT NULL DEFAULT 0,
  summary JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS analyses_repo_idx ON analyses (repository_id, created_at DESC);

CREATE TABLE IF NOT EXISTS files (
  id BIGSERIAL PRIMARY KEY,
  analysis_id BIGINT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  language TEXT,
  size INT NOT NULL DEFAULT 0,
  loc INT NOT NULL DEFAULT 0,
  is_source BOOLEAN NOT NULL DEFAULT false,
  is_test BOOLEAN NOT NULL DEFAULT false,
  fn_count INT NOT NULL DEFAULT 0,
  complexity_total INT NOT NULL DEFAULT 0,
  complexity_max INT NOT NULL DEFAULT 0,
  max_nesting INT NOT NULL DEFAULT 0,
  todo_count INT NOT NULL DEFAULT 0,
  fan_in INT NOT NULL DEFAULT 0,
  fan_out INT NOT NULL DEFAULT 0,
  in_cycle BOOLEAN NOT NULL DEFAULT false,
  parse_error BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS files_analysis_idx ON files (analysis_id, path);

CREATE TABLE IF NOT EXISTS dependencies (
  id BIGSERIAL PRIMARY KEY,
  analysis_id BIGINT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  source_path TEXT NOT NULL,
  target_path TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'static',
  in_cycle BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS deps_analysis_idx ON dependencies (analysis_id);

CREATE TABLE IF NOT EXISTS cycles (
  id BIGSERIAL PRIMARY KEY,
  analysis_id BIGINT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  size INT NOT NULL,
  files TEXT[] NOT NULL,
  sample TEXT[] NOT NULL
);
CREATE INDEX IF NOT EXISTS cycles_analysis_idx ON cycles (analysis_id);

CREATE TABLE IF NOT EXISTS functions (
  id BIGSERIAL PRIMARY KEY,
  analysis_id BIGINT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  line INT NOT NULL,
  length INT NOT NULL,
  complexity INT NOT NULL,
  nesting INT NOT NULL DEFAULT 0,
  params INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS functions_analysis_idx ON functions (analysis_id, complexity DESC);

CREATE TABLE IF NOT EXISTS debt_items (
  id BIGSERIAL PRIMARY KEY,
  analysis_id BIGINT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  path TEXT,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  message TEXT NOT NULL,
  line INT,
  effort_minutes INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS debt_analysis_idx ON debt_items (analysis_id, effort_minutes DESC);

CREATE TABLE IF NOT EXISTS chunks (
  id BIGSERIAL PRIMARY KEY,
  analysis_id BIGINT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'code',
  start_line INT NOT NULL,
  end_line INT NOT NULL,
  content TEXT NOT NULL,
  tokens TEXT NOT NULL DEFAULT '',
  tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', replace(replace(path, '/', ' '), '.', ' ') || ' ' || content || ' ' || tokens)
  ) STORED
);
CREATE INDEX IF NOT EXISTS chunks_tsv_idx ON chunks USING GIN (tsv);
CREATE INDEX IF NOT EXISTS chunks_analysis_idx ON chunks (analysis_id);

CREATE TABLE IF NOT EXISTS pr_reviews (
  id BIGSERIAL PRIMARY KEY,
  analysis_id BIGINT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  pr_number INT NOT NULL,
  score INT NOT NULL,
  level TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id BIGSERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 2,
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs (status, run_at);
