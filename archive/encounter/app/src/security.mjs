import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const cookieName = 'encounter_session';
const sessionSeconds = 3 * 24 * 60 * 60;

export function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function getToken(request) {
  return request.headers.cookie?.match(/(?:^|;\s*)encounter_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

export function userFor(store, request) {
  const token = getToken(request);
  if (!token) return undefined;
  return store.get('SELECT u.* FROM sessions s JOIN users u ON s.user_id = u.id ' +
    'WHERE s.token_hash = ? AND s.expires_at > ? AND u.suspended = 0', tokenHash(token), Date.now());
}

function setCookie(response, value, maxAge, secure) {
  response.setHeader('Set-Cookie', cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    maxAge + (secure ? '; Secure' : ''));
}

export function createSession(store, response, userId, secure) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  store.run('DELETE FROM sessions WHERE expires_at <= ?', now);
  store.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
    tokenHash(token), userId, now + sessionSeconds * 1000);
  setCookie(response, token, sessionSeconds, secure);
}

export function dropSession(store, request, response, secure) {
  const token = getToken(request);
  if (token) store.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token));
  setCookie(response, '', 0, secure);
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt, 64);
  return salt + ':' + hash.toString('hex');
}

export async function passwordMatches(password, stored) {
  const [salt, hash] = stored ? stored.split(':') : ['0'.repeat(32), '0'.repeat(128)];
  const candidate = await derive(password, salt, 64);
  return timingSafeEqual(candidate, Buffer.from(hash, 'hex')) && Boolean(stored);
}

export function normalizedUsername(value = '') {
  return value.trim().normalize('NFKC');
}

export function usernameKey(username) {
  return username.toLowerCase().normalize('NFKC');
}

export function validUsername(username) {
  const length = Array.from(username).length;
  return length >= 1 && length <= 24 && !/\p{Cc}/u.test(username);
}

export function sameOrigin(request, publicOrigin) {
  const site = request.headers.origin || request.headers.referer;
  if (!site) return false;
  try {
    return new URL(site).origin === (publicOrigin || 'http://' + request.headers.host);
  } catch {
    return false;
  }
}

export function rateLimiter() {
  const buckets = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) if (now >= bucket.reset) buckets.delete(key);
  }, 60_000);
  cleanup.unref();
  return (key, limit, windowMs) => {
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || now >= bucket.reset) {
      buckets.set(key, { count: 1, reset: now + windowMs });
      return true;
    }
    if (bucket.count >= limit) return false;
    bucket.count++;
    return true;
  };
}
