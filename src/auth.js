import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { query } from './db.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'devlens_session';
const SESSION_DAYS = 30;
const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;

function cookies(header = '') {
  return Object.fromEntries(header.split(';').map((part) => {
    const i = part.indexOf('=');
    if (i < 0) return ['', ''];
    let value = part.slice(i + 1).trim();
    try { value = decodeURIComponent(value); } catch { value = ''; }
    return [part.slice(0, i).trim(), value];
  }).filter(([key]) => key));
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [algorithm, saltHex, hashHex] = String(stored || '').split('$');
  if (algorithm !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`);
}

export function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

export async function issueSession(userId, res) {
  const token = crypto.randomBytes(32).toString('base64url');
  await query(
    `INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`,
    [hashToken(token), userId],
  );
  setSessionCookie(res, token);
}

async function resolveUser(req) {
  const token = cookies(req.headers.cookie)[COOKIE];
  if (!token || token.length > 200) return null;
  const { rows } = await query(
    `SELECT u.id, u.name, u.email FROM user_sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at > now()`, [hashToken(token)],
  );
  return rows[0] || null;
}

export async function requireAuth(req, res, next) {
  try {
    const user = await resolveUser(req);
    if (!user) return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    req.user = user;
    next();
  } catch (error) { next(error); }
}

export async function requirePageAuth(req, res, next) {
  try {
    const user = await resolveUser(req);
    if (!user) return res.redirect('/login');
    req.user = user;
    next();
  } catch (error) { next(error); }
}

export async function revokeSession(req) {
  const token = cookies(req.headers.cookie)[COOKIE];
  if (token) await query('DELETE FROM user_sessions WHERE token_hash=$1', [hashToken(token)]);
}
