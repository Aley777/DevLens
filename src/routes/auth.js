import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { query, tx } from '../db.js';
import { hashPassword, verifyPassword, issueSession, revokeSession, clearSessionCookie, requireAuth } from '../auth.js';

export const auth = Router();
const limiter = rateLimit({ windowMs: 15 * 60_000, max: 12, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Please try again later.' } });
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function publicUser(user) { return { id: user.id, name: user.name, email: user.email }; }

async function createAccount(req, res, next) {
  try {
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (name.length < 2 || name.length > 60) return res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    if (email.length > 254 || !emailPattern.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 10 || password.length > 128) return res.status(400).json({ error: 'Password must be between 10 and 128 characters.' });

    const passwordHash = await hashPassword(password);
    const user = await tx(async (client) => {
      const { rows: countRows } = await client.query('SELECT COUNT(*)::int AS count FROM users');
      const { rows } = await client.query(
        `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO NOTHING RETURNING id, name, email`, [name, email, passwordHash],
      );
      if (!rows[0]) return null;
      // The first account adopts analyses created before account-based access was introduced.
      if (countRows[0].count === 0) await client.query('UPDATE repositories SET user_id=$1 WHERE user_id IS NULL', [rows[0].id]);
      return rows[0];
    });
    if (!user) return res.status(409).json({ error: 'An account with this email already exists.' });
    await issueSession(user.id, res);
    res.status(201).json({ user: publicUser(user) });
  } catch (error) { next(error); }
}

auth.post('/register', limiter, createAccount);
auth.post('/login', limiter, async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!emailPattern.test(email) || password.length > 128) return res.status(400).json({ error: 'Enter a valid email and password.' });
    const { rows } = await query('SELECT id, name, email, password_hash FROM users WHERE email=$1', [email]);
    if (!rows[0] || !(await verifyPassword(password, rows[0].password_hash))) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    await issueSession(rows[0].id, res);
    res.json({ user: publicUser(rows[0]) });
  } catch (error) { next(error); }
});

auth.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));
auth.post('/logout', async (req, res, next) => {
  try { await revokeSession(req); clearSessionCookie(res); res.status(204).end(); }
  catch (error) { next(error); }
});

auth.use((error, _req, res, _next) => {
  console.error('[auth]', error);
  res.status(500).json({ error: 'An unexpected authentication error occurred.' });
});
