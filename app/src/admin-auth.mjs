import { randomBytes } from 'node:crypto';
import { hashPassword, normalizedUsername, tokenHash, usernameKey, validUsername } from './security.mjs';

const cookieName = 'encounter_admin';
const sessionSeconds = 4 * 60 * 60;

export async function setAdminAccount(store, username, password) {
  const name = normalizedUsername(username);
  if (!validUsername(name)) throw new Error('管理员用户名须为 2–24 个字符，可用文字、数字、空格、下划线及连字符。');
  if (Array.from(password).length < 12 || password.length > 128 || !password.trim()) {
    throw new Error('管理员密码须为 12–128 个字符。');
  }
  const hash = await hashPassword(password);
  store.transaction(() => {
    store.run(`INSERT INTO admin_account (id, username, username_key, password_hash) VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET username = excluded.username, username_key = excluded.username_key,
      password_hash = excluded.password_hash`, name, usernameKey(name), hash);
    store.run('DELETE FROM admin_sessions');
  });
}

function tokenFrom(request) {
  return request.headers.cookie?.match(/(?:^|;\s*)encounter_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function setCookie(response, value, maxAge, secure) {
  response.setHeader('Set-Cookie', cookieName + '=' + value + '; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=' +
    maxAge + (secure ? '; Secure' : ''));
}

export function adminFor(store, request) {
  const token = tokenFrom(request);
  if (!token) return undefined;
  return store.get(`SELECT a.username FROM admin_account a JOIN admin_sessions s
    WHERE a.id = 1 AND s.token_hash = ? AND s.expires_at > ?`, tokenHash(token), Date.now());
}

export function startAdminSession(store, response, verifiedHash, secure) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  const created = store.transaction(() => {
    if (store.get('SELECT password_hash FROM admin_account WHERE id = 1')?.password_hash !== verifiedHash) return false;
    store.run('DELETE FROM admin_sessions WHERE expires_at <= ?', now);
    store.run('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)',
      tokenHash(token), now + sessionSeconds * 1000);
    return true;
  });
  if (created) setCookie(response, token, sessionSeconds, secure);
  return created;
}

export function endAdminSession(store, request, response, secure) {
  const token = tokenFrom(request);
  if (token) store.run('DELETE FROM admin_sessions WHERE token_hash = ?', tokenHash(token));
  setCookie(response, '', 0, secure);
}
