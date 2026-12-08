import { query } from '../db.js';

export async function enqueue(type, payload, { maxAttempts = 2 } = {}) {
  const { rows } = await query(
    'INSERT INTO jobs (type, payload, max_attempts) VALUES ($1,$2,$3) RETURNING id',
    [type, JSON.stringify(payload), maxAttempts],
  );
  return rows[0].id;
}

/** SKIP LOCKED ile birden fazla worker güvenle iş çekebilir. */
export async function claim() {
  const { rows } = await query(`
    UPDATE jobs SET status='running', locked_at=now(), attempts=attempts+1
    WHERE id = (
      SELECT id FROM jobs WHERE status='queued' AND run_at <= now()
      ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
    ) RETURNING *`);
  return rows[0] || null;
}

export const complete = (id) =>
  query(`UPDATE jobs SET status='done', finished_at=now(), locked_at=NULL WHERE id=$1`, [id]);

/** Deneme hakkı varsa üstel geri çekilmeyle yeniden kuyruğa al; yoksa failed. Final ise true döner. */
export async function fail(job, err) {
  const final = job.attempts >= job.max_attempts;
  const delaySec = 15 * 2 ** (job.attempts - 1);
  await query(
    `UPDATE jobs SET status=$2, last_error=$3, locked_at=NULL,
       run_at = now() + ($4 || ' seconds')::interval,
       finished_at = CASE WHEN $2='failed' THEN now() END
     WHERE id=$1`,
    [job.id, final ? 'failed' : 'queued', String(err?.message || err).slice(0, 2000), String(delaySec)],
  );
  return final;
}

/** Süreç çökmesiyle askıda kalan işleri kurtar. */
export async function recoverStale(minutes = 20) {
  const { rowCount } = await query(
    `UPDATE jobs SET status='queued', locked_at=NULL
     WHERE status='running' AND locked_at < now() - ($1 || ' minutes')::interval`,
    [String(minutes)],
  );
  return rowCount;
}
