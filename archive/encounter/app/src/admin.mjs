import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup } from 'node:sqlite';
import { adminFor, endAdminSession, startAdminSession } from './admin-auth.mjs';
import { HttpError, readForm, redirect, send } from './http.mjs';
import { exportData, stats } from './management-data.mjs';
import { hashPassword, normalizedUsername, passwordMatches, rateLimiter, sameOrigin, usernameKey, validUsername } from './security.mjs';
import { registrationSettings, siteAuthorId } from './storage.mjs';
import * as ui from './admin-views.mjs';

const pageSize = 25;
const userColumns = 'id, username, kind, unlocked_at, suspended';
const contentQueries = {
  posts: 'SELECT p.*, u.username, u.suspended AS author_paused FROM posts p LEFT JOIN users u ON u.id = p.author_id',
  comments: 'SELECT p.*, u.username, u.suspended AS author_paused FROM comments p JOIN users u ON u.id = p.author_id',
};

function audit(store, admin, action, id = null) {
  store.run('INSERT INTO admin_actions (username, action, target_id, created_at) VALUES (?, ?, ?, ?)',
    admin.username, action, id, Date.now());
}

function list(store, type, url) {
  const query = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const number = Math.min(10_000, Math.max(1, Math.trunc(Number(url.searchParams.get('page'))) || 1));
  const offset = (number - 1) * pageSize;
  const limit = pageSize + 1;
  const rows = type === 'users'
    ? store.all('SELECT ' + userColumns + ' FROM users WHERE instr(username_key, ?) > 0 ' +
      'ORDER BY id DESC LIMIT ? OFFSET ?', usernameKey(normalizedUsername(query)), limit, offset)
    : store.all(contentQueries[type] + ' WHERE instr(lower(p.body), lower(?)) > 0 ' +
      (type === 'posts' ? 'OR instr(lower(p.title), lower(?)) > 0 ' : '') + 'ORDER BY p.id DESC LIMIT ? OFFSET ?',
    ...(type === 'posts' ? [query, query] : [query]), limit, offset);
  return ui.entries(type, { rows: rows.slice(0, pageSize), query, number, more: rows.length > pageSize,
    authorId: type === 'users' ? siteAuthorId(store) : null });
}

function recordFor(store, type, id) {
  const item = type === 'users'
    ? store.get('SELECT ' + userColumns + ' FROM users WHERE id = ?', id)
    : store.get(contentQueries[type] + ' WHERE p.id = ?', id);
  if (!item) throw new HttpError(404, '找不到这条记录。');
  return item;
}

async function saveUser(store, admin, user, fields) {
  const username = normalizedUsername(fields.username);
  const key = usernameKey(username);
  const password = fields.password || '';
  if (!validUsername(username)) return { usernameError: '用户名需为 1–24 个字符。' };
  if ((!user || password) && (Array.from(password).length < 6 || password.length > 128)) {
    return { error: '账号密码需要 6–128 个字符。' };
  }
  const hash = password ? await hashPassword(password) : null;
  return store.transaction(() => {
    const duplicate = store.get('SELECT id FROM users WHERE username_key = ?', key);
    if (duplicate && duplicate.id !== user?.id) return { usernameError: '用户名已被使用，请换一个。' };
    if (user) {
      const previous = recordFor(store, 'users', user.id);
      const suspended = fields.suspended === 'on' ? 1 : 0;
      store.run(`UPDATE users SET username = ?, username_key = ?, suspended = ?,
        password_hash = COALESCE(?, password_hash) WHERE id = ?`, username, key, suspended, hash, user.id);
      if (suspended || hash) store.run('DELETE FROM sessions WHERE user_id = ?', user.id);
      if (previous.suspended !== suspended) store.changed(true);
      audit(store, admin, hash ? '修改账号并重设密码' : '修改账号', user.id);
    } else {
      const { lastInsertRowid } = store.run(`INSERT INTO users
        (username, username_key, password_hash, created_at, counts_toward_registration)
        VALUES (?, ?, ?, ?, 0)`, username, key, hash, Date.now());
      audit(store, admin, '新增账号', lastInsertRowid);
    }
    return {};
  });
}

function saveSeed(store, admin, item, fields) {
  const title = (fields.title || '').trim();
  const body = (fields.body || '').trim();
  if (!title || !body || title.length > 100 || body.length > 4000) return '请填写标题和正文，标题最多 100 字符，正文最多 4000 字符。';
  store.transaction(() => {
    const now = Date.now();
    if (item) {
      const result = store.run('UPDATE posts SET title = ?, body = ?, updated_at = ? WHERE id = ? AND author_id IS NULL',
        title, body, now, item.id);
      if (!result.changes) throw new HttpError(404, '找不到这条调研种子。');
      audit(store, admin, '编辑调研种子', item.id);
    } else {
      const { lastInsertRowid } = store.run('INSERT INTO posts (title, body, created_at, updated_at) VALUES (?, ?, ?, ?)',
        title, body, now, now);
      audit(store, admin, '新增调研种子', lastInsertRowid);
    }
    store.changed(Boolean(item));
  });
  return '';
}

function deleteImpact(store, type, id) {
  if (type === 'users') {
    const { posts, comments } = store.get(`SELECT
      (SELECT count(*) FROM posts WHERE author_id = ?) AS posts,
      (SELECT count(*) FROM comments c JOIN posts p ON p.id = c.post_id
        WHERE c.author_id = ? OR p.author_id = ?) AS comments`, id, id, id);
    return '将删除此账号，以及 ' + posts + ' 条帖子和 ' + comments + ' 条评论。';
  }
  if (type === 'posts') {
    const { count } = store.get('SELECT count(*) AS count FROM comments WHERE post_id = ?', id);
    return '将删除此帖子及其 ' + count + ' 条评论。';
  }
  return '将删除此评论。';
}

function moderate(store, admin, type, id, action) {
  const label = { users: '账号', posts: '帖子', comments: '评论' }[type];
  store.transaction(() => {
    const result = action === 'delete'
      ? store.run('DELETE FROM ' + type + ' WHERE id = ?', id)
      : store.run('UPDATE ' + type + ' SET hidden = ? WHERE id = ?', action === 'hide' ? 1 : 0, id);
    if (!result.changes) throw new HttpError(404, '找不到这条记录。');
    store.changed(true);
    const verb = { delete: '删除', hide: '隐藏', restore: '恢复公开' }[action];
    audit(store, admin, verb + label, id);
  });
}

async function backupBytes(store) {
  const dir = await mkdtemp(join(tmpdir(), 'encounter-backup-'));
  const file = join(dir, 'snapshot.sqlite');
  try {
    await backup(store.db, file);
    return await readFile(file);
  } finally {
    await rm(file, { force: true });
    await rmdir(dir);
  }
}

function attachment(response, bytes, extension, type) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  response.writeHead(200, { 'Content-Type': type,
    'Content-Disposition': 'attachment; filename="encounter-' + date + '.' + extension + '"' });
  response.end(bytes);
}

export function adminRouter(store, publicOrigin) {
  const secure = Boolean(publicOrigin);
  const limit = rateLimiter();
  let backupRunning = false;
  return async (request, response, url) => {
    const path = url.pathname === '/admin/' ? '/admin' : url.pathname;
    const post = request.method === 'POST';
    let fields;
    if (post) {
      if (!sameOrigin(request, publicOrigin)) throw new HttpError(403, '请在管理后台内提交表单。');
      if (path === '/admin/login') {
        const ip = publicOrigin && request.headers['cf-connecting-ip'] || request.socket.remoteAddress;
        if (!limit(ip, 8, 10 * 60_000)) throw new HttpError(429, '登录尝试过于频繁，请稍后重试。');
      }
      fields = await readForm(request);
    }
    const admin = adminFor(store, request);
    if (path === '/admin/login') {
      if (admin) return redirect(response, '/admin');
      const account = store.get('SELECT username_key, password_hash FROM admin_account WHERE id = 1');
      if (!account || !post) return send(response, account ? 200 : 503, ui.login({ enabled: Boolean(account) }));
      const username = normalizedUsername(fields.username);
      const password = fields.password || '';
      const hash = usernameKey(username) === account.username_key ? account.password_hash : undefined;
      if (password && password.length <= 128 && await passwordMatches(password, hash) &&
          startAdminSession(store, response, hash, secure)) return redirect(response, '/admin');
      return send(response, 401, ui.login({ enabled: true, username, error: '管理员账号或密码不正确。' }));
    }
    if (!admin) {
      if (post) throw new HttpError(401, '请先登录管理后台。');
      return redirect(response, '/admin/login');
    }
    if (post && path === '/admin/logout') {
      endAdminSession(store, request, response, secure);
      return redirect(response, '/admin/login');
    }
    if (!post && path === '/admin') return redirect(response, '/admin/users');
    if (path === '/admin/registration') {
      const settings = registrationSettings(store);
      if (!post) return send(response, 200, ui.registration(settings));
      const invite = (fields.invite_code || '').trim();
      const cap = Number(fields.account_limit);
      const paused = fields.paused === 'on' ? 1 : 0;
      const submitted = { invite_code: invite, account_limit: fields.account_limit, paused };
      if (!invite || invite.length > 64 || /[\r\n]/.test(invite)) {
        return send(response, 422, ui.registration(settings, { ...submitted, error: '邀请码须为 1–64 个字符。' }));
      }
      if (!Number.isSafeInteger(cap) || cap < 1) {
        return send(response, 422, ui.registration(settings, { ...submitted, error: '注册总量上限须为正整数。' }));
      }
      store.transaction(() => {
        store.run('UPDATE registration_settings SET invite_code = ?, paused = ?, account_limit = ? WHERE id = 1',
          invite, paused, cap);
        audit(store, admin, '更新注册设置');
      });
      return redirect(response, path);
    }
    if (!post && path === '/admin/data') {
      const actions = store.all('SELECT username, action, target_id, created_at FROM admin_actions ORDER BY id DESC LIMIT 12');
      return send(response, 200, ui.data(stats(store), actions));
    }
    if (post && path === '/admin/data/export') {
      const data = exportData(store);
      audit(store, admin, '导出 JSON');
      return attachment(response, JSON.stringify(data, null, 2), 'json', 'application/json; charset=utf-8');
    }
    if (post && path === '/admin/data/backup') {
      if (backupRunning) throw new HttpError(409, '正在生成备份，请稍后再试。');
      backupRunning = true;
      try {
        const bytes = await backupBytes(store);
        if (!adminFor(store, request)) throw new HttpError(401, '登录状态已失效，请重新登录。');
        audit(store, admin, '下载数据库备份');
        return attachment(response, bytes, 'sqlite', 'application/octet-stream');
      } finally {
        backupRunning = false;
      }
    }
    const match = /^\/admin\/(users|posts|comments)(?:\/(new|[1-9]\d*)(?:\/(edit|hide|restore|delete|site-author|clear-site-author))?)?$/.exec(path);
    if (!match) throw new HttpError(404, '找不到这个后台页面。');
    const [, type, key, action] = match;
    if (!key && !post) return send(response, 200, list(store, type, url));
    if (!key || (key === 'new' && (action || type === 'comments'))) {
      throw new HttpError(404, '找不到这个后台页面。');
    }
    const item = key === 'new' ? null : recordFor(store, type, Number(key));
    if (type === 'users' && !action) {
      const result = post ? await saveUser(store, admin, item, fields) : {};
      const failed = result.error || result.usernameError;
      if (post && !failed) return redirect(response, '/admin/users');
      return send(response, failed ? 422 : 200, ui.userForm({ user: item, fields: post ? {
        username: fields.username, suspended: fields.suspended === 'on',
      } : {}, isSiteAuthor: item?.id === siteAuthorId(store), ...result }));
    }
    if (post && type === 'users' && (action === 'site-author' || action === 'clear-site-author')) {
      store.transaction(() => {
        const changed = action === 'site-author'
          ? store.run('UPDATE event_settings SET site_author_id = ? WHERE id = 1 AND EXISTS (SELECT 1 FROM users WHERE id = ?)',
            item.id, item.id)
          : store.run('UPDATE event_settings SET site_author_id = NULL WHERE id = 1 AND site_author_id = ?', item.id);
        if (changed.changes) audit(store, admin, action === 'site-author' ? '设置本站作者' : '取消本站作者', item.id);
      });
      return redirect(response, '/admin/users/' + item.id);
    }
    if (type === 'posts' && (!item || action === 'edit')) {
      if (item?.author_id) throw new HttpError(403, '只有调研种子可以在后台编辑。');
      const error = post ? saveSeed(store, admin, item, fields) : '';
      if (post && !error) return redirect(response, item ? '/admin/posts/' + item.id : '/admin/posts');
      return send(response, error ? 422 : 200, ui.seedForm({ seed: item, fields, error }));
    }
    if (action === 'delete') {
      if (!post) return send(response, 200, ui.confirmDelete(type, item, deleteImpact(store, type, item.id)));
      moderate(store, admin, type, item.id, action);
      return redirect(response, '/admin/' + type);
    }
    if (type !== 'users') {
      if (!post && !action) return send(response, 200, ui.content(type, item));
      if (post && (action === 'hide' || action === 'restore')) {
        moderate(store, admin, type, item.id, action);
        return redirect(response, '/admin/' + type + '/' + item.id);
      }
    }
    throw new HttpError(404, '找不到这个后台页面。');
  };
}
