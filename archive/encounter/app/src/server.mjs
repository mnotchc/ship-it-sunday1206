import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { openStore, databasePath, eventSettings, guidanceStage, locationsOpen, postFields, visiblePost, registrationSettings,
  siteAuthorId } from './storage.mjs';
import { insightWorker, loadInsights } from './insights.mjs';
import { stats } from './management-data.mjs';
import { createSession, dropSession, userFor, getToken, hashPassword, passwordMatches, sameOrigin, rateLimiter,
  normalizedUsername, usernameKey, validUsername } from './security.mjs';
import { HttpError, redirect, send, readForm } from './http.mjs';
import { adminRouter } from './admin.mjs';
import * as views from './views.mjs';

const env = process.env;
const local = process.argv.includes('--local');
const host = env.HOST || '127.0.0.1';
const port = Number(env.PORT || (local ? 8786 : 8080));
const publicOrigin = env.PUBLIC_BASE_URL ? new URL(env.PUBLIC_BASE_URL).origin : '';
const min = Number(env.FIRST_POST_MIN_CHARS || 20);
const interval = Number(env.AI_REFRESH_INTERVAL_SECONDS || 60) * 1000;
const timeout = Number(env.AI_TIMEOUT_SECONDS || 25) * 1000;
if (publicOrigin && (!publicOrigin.startsWith('https://') || host !== '127.0.0.1')) {
  throw new Error('公网模式需要 HTTPS 地址，应用需监听 127.0.0.1。');
}
if (!Number.isInteger(min) || min < 1 || min > 4000) throw new Error('首次投稿门槛须在 1–4000 字符之间。');
if (!Number.isFinite(interval) || !Number.isFinite(timeout) || interval < 1000 || timeout < 100 ||
    interval > 600_000 || timeout > 120_000) throw new Error('AI 更新间隔或超时设置超出范围。');
const modelConfig = { interval, timeout };
if ([env.LLM_BASE_URL, env.LLM_API_KEY, env.LLM_MODEL].some(Boolean)) {
  if (![env.LLM_BASE_URL, env.LLM_API_KEY, env.LLM_MODEL].every(Boolean)) {
    throw new Error('请同时设置 LLM_BASE_URL、LLM_API_KEY 和 LLM_MODEL。');
  }
  modelConfig.endpoint = env.LLM_BASE_URL.replace(/\/+$/, '') + '/chat/completions';
  modelConfig.key = env.LLM_API_KEY;
  modelConfig.model = env.LLM_MODEL;
}

const store = openStore(databasePath(local, env));
const stopInsights = insightWorker(store, modelConfig);
const limit = rateLimiter();
const admin = adminRouter(store, publicOrigin);
const assets = new Map([
  ['/assets/app.css', ['text/css', 'app.css']],
  ['/assets/app.js', ['text/javascript', 'app.js']],
].map(([path, [type, name]]) => [path, { type, data: readFileSync(new URL('../public/' + name, import.meta.url)) }]));

function safeNext(value) {
  const path = value?.trim() || '';
  return /^\/(?:square|insights|me|people(?:\/\d+)?|posts\/(?:new|\d+(?:#comments)?))$/.test(path) ? path : '';
}

function withNext(path, next) {
  return path + (next ? '?next=' + encodeURIComponent(next) : '');
}

function seedPreview() {
  return store.all('SELECT title, body FROM posts WHERE author_id IS NULL AND hidden = 0 ' +
    'ORDER BY created_at DESC, id DESC LIMIT 2');
}

const previewLimit = 3;

function unlockInfo() {
  const { participant_posts, seeds, participant_comments } = stats(store);
  const postCount = participant_posts + seeds;
  return { min, postCount, extraPosts: Math.max(0, postCount - previewLimit), commentCount: participant_comments };
}

function squarePreview() {
  return store.all('SELECT ' + postFields + ' FROM posts p LEFT JOIN users u ON p.author_id = u.id ' +
    'WHERE ' + visiblePost + ' ORDER BY p.author_id IS NULL, comment_count DESC, p.created_at DESC, p.id DESC LIMIT ?',
  previewLimit + 1);
}

function getPost(id, ownerId = null) {
  const post = store.get('SELECT ' + postFields + ' FROM posts p LEFT JOIN users u ON p.author_id = u.id ' +
    'WHERE p.id = ? AND ((' + visiblePost + ') OR p.author_id = ?)', id, ownerId);
  if (!post) throw new HttpError(404, '帖子已删除或当前不可见。');
  return post;
}

function getComments(id) {
  return store.all('SELECT c.*, u.username, u.kind FROM comments c JOIN users u ON c.author_id = u.id ' +
    "WHERE c.post_id = ? AND c.hidden = 0 AND u.suspended = 0 AND u.kind = 'participant' ORDER BY c.id", id);
}

function postFieldsFrom(fields, minimum = 1) {
  const title = (fields.title || '').trim();
  const body = (fields.body || '').trim();
  const count = Array.from(body.replace(/\s/gu, '')).length;
  let error = '';
  if (count < minimum) error = minimum > 1 ? '请写满 ' + minimum + ' 个非空白字符后再发布。' : '请填写正文。';
  else if (title.length > 100 || body.length > 4000) error = '标题最多 100 字符，正文最多 4000 字符。';
  return { title, body, error };
}

function insertPost(user, { title, body }, unlock = false) {
  return store.transaction(() => {
    const now = Date.now();
    if (unlock && !store.run('UPDATE users SET unlocked_at = ? WHERE id = ? AND unlocked_at IS NULL',
      now, user.id).changes) return;
    const result = store.run('INSERT INTO posts (author_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      user.id, title, body, now, now);
    if (user.kind === 'participant') store.changed();
    return result.lastInsertRowid;
  });
}

function profilePage(context, event, fields, error) {
  return views.me(context, {
    event, fields, error, locationOpen: locationsOpen(event),
    posts: store.all('SELECT * FROM posts WHERE author_id = ? ORDER BY id DESC', context.user.id),
    comments: store.all('SELECT c.*, NOT (' + visiblePost + ') AS post_hidden FROM comments c JOIN posts p ON c.post_id = p.id ' +
      'LEFT JOIN users u ON p.author_id = u.id WHERE c.author_id = ? ORDER BY c.id DESC', context.user.id),
  });
}

async function authPage(request, response, context, url, fields, post) {
  const register = url.pathname !== '/login';
  const next = safeNext(fields?.next || url.searchParams.get('next'));
  if (context.user) return redirect(response, next || '/square');
  const invite = fields?.invite?.trim() || '';
  const registration = register ? registrationSettings(store) : null;
  const unavailable = registration && registrationUnavailable(registration);
  const posts = seedPreview();
  const show = (error = '', status = 200, { blocked = unavailable?.message, usernameError } = {}) =>
    send(response, status, views.welcome(context, {
      register, invite, next, posts, error, blocked, username: fields?.username, usernameError,
      stage: guidanceStage(eventSettings(store)),
    }));
  if (!post) {
    if (getToken(request)) dropSession(store, request, response, Boolean(publicOrigin));
    return show(url.searchParams.has('expired') ? '登录状态已过期，请重新登录。' : '');
  }
  const username = normalizedUsername(fields.username);
  const key = usernameKey(username);
  const password = fields.password || '';
  if (register) {
    if (unavailable) return show('', unavailable.status);
    if (invite !== registration.invite_code) return show('活动邀请码不正确。', 422);
    if (!fields.consent) return show('请阅读并确认使用说明。', 422);
    if (!validUsername(username)) {
      return show('', 422, { usernameError: '用户名需为 1–24 个字符。' });
    }
    if (Array.from(password).length < 6 || password.length > 128) return show('密码需要 6–128 个字符。', 422);
    const passwordHash = await hashPassword(password);
    const result = store.transaction(() => {
      const current = registrationSettings(store);
      const blocked = registrationUnavailable(current);
      if (blocked) return { blocked };
      if (invite !== current.invite_code) return { wrongInvite: true };
      const user = store.get('INSERT INTO users (username, username_key, password_hash, created_at) ' +
        'VALUES (?, ?, ?, ?) ON CONFLICT(username_key) DO NOTHING RETURNING id',
      username, key, passwordHash, Date.now());
      return { user };
    });
    if (result.blocked) return show('', result.blocked.status, { blocked: result.blocked.message });
    if (result.wrongInvite) return show('活动邀请码不正确。', 422);
    if (!result.user) return show('', 409, { usernameError: '用户名已被使用，可以在姓名牌名字后加上团队名或方向。' });
    createSession(store, response, result.user.id, Boolean(publicOrigin));
    return redirect(response, '/square');
  }
  if (!username || !password || password.length > 128) return show('用户名或密码不正确。', 401);
  const user = store.get('SELECT id, password_hash, unlocked_at, suspended FROM users WHERE username_key = ?', key);
  if (!await passwordMatches(password, user?.password_hash) || !user || user.suspended) {
    return show('用户名或密码不正确，或账号已暂停。', 401);
  }
  createSession(store, response, user.id, Boolean(publicOrigin));
  return redirect(response, next || '/square');
}

function registrationUnavailable(settings) {
  if (settings.paused) return { status: 403, message: '注册已暂停，已有账号仍可登录。' };
  if (settings.registered_count >= settings.account_limit) {
    return { status: 409, message: '注册名额已满，已有账号仍可登录。' };
  }
  return null;
}

async function route(request, response, context) {
  const url = new URL(request.url, 'http://localhost');
  const path = url.pathname;
  const post = request.method === 'POST';
  if (!post && request.method !== 'GET') throw new HttpError(405, '请求方式不支持。');
  if (path === '/admin' || path.startsWith('/admin/')) return admin(request, response, url);

  if (!post && path === '/health') {
    store.get('SELECT 1');
    if (env.SHIP_IT_RELEASE) response.setHeader('X-Encounter-Release', env.SHIP_IT_RELEASE);
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return response.end('ok');
  }
  if (!post && assets.has(path)) {
    const { type, data } = assets.get(path);
    response.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
    return response.end(data);
  }
  const auth = path === '/login' || path === '/register' || (!post && path === '/');
  let fields;
  if (post) {
    if (!sameOrigin(request, publicOrigin)) throw new HttpError(403, '请在活动页面内提交表单。');
    const ip = publicOrigin && request.headers['cf-connecting-ip'] || request.socket.remoteAddress;
    const key = auth ? ip + ':' + path : 'write:' + (context.user?.id ?? ip);
    const quota = path === '/register' ? 20 : auth ? 35 : 50;
    if (!limit(key, quota, 60_000)) throw new HttpError(429, '操作有点频繁，请稍后重试。');
    fields = await readForm(request);
  }
  if (auth) return authPage(request, response, context, url, fields, post);
  if (post && path === '/logout') {
    dropSession(store, request, response, Boolean(publicOrigin));
    return redirect(response, '/login');
  }
  const user = context.user;
  if (!user) {
    if (path === '/insights/content' || post) throw new HttpError(401, '登录状态已失效，请重新登录。');
    const next = safeNext(path);
    const params = new URLSearchParams();
    if (next) params.set('next', next);
    if (getToken(request)) params.set('expired', '1');
    return redirect(response, '/login' + (params.size ? '?' + params : ''));
  }
  if (path === '/contribute') {
    const next = safeNext(url.searchParams.get('next'));
    if (user.unlocked_at) return redirect(response, next || '/square');
    const input = post && postFieldsFrom(fields, min);
    if (post && !input.error) {
      insertPost(user, input, true);
      return redirect(response, next || '/square');
    }
    return send(response, input?.error ? 422 : 200,
      views.contribute(context, { unlock: unlockInfo(), fields: input, error: input?.error, next }));
  }

  const event = eventSettings(store);
  context.siteAuthorId = siteAuthorId(store);
  if (!post && path === '/square') {
    const stage = guidanceStage(event);
    if (!user.unlocked_at) {
      const posts = squarePreview();
      return send(response, 200, views.square(context, {
        posts: posts.slice(0, previewLimit), phase: event.phase, stage,
        preview: { ...unlockInfo(), teaser: posts[previewLimit] },
      }));
    }
    const search = (url.searchParams.get('q') || '').trim().slice(0, 120);
    const requestedPage = Number(url.searchParams.get('page'));
    const pageNumber = Math.min(10_000, Math.max(1, Math.trunc(requestedPage) || 1));
    const posts = store.all('SELECT ' + postFields + ' FROM posts p LEFT JOIN users u ON p.author_id = u.id ' +
      'WHERE ' + visiblePost + ' AND (instr(lower(p.title), lower(?)) > 0 OR instr(lower(p.body), lower(?)) > 0) ' +
      'ORDER BY p.created_at DESC, p.id DESC LIMIT 21 OFFSET ?', search, search, (pageNumber - 1) * 20);
    return send(response, 200, views.square(context, {
      posts: posts.slice(0, 20), search, pageNumber, hasMore: posts.length > 20,
      phase: event.phase, stage,
    }));
  }
  const postMatch = /^\/posts\/(\d+)(?:\/(edit|delete|comments))?$/.exec(path);
  if (!user.unlocked_at) {
    if (path === '/insights/content') throw new HttpError(403, '请先完成首次分享。');
    if (!post && path === '/posts/new') return redirect(response, '/contribute');
    if (!post && postMatch && !postMatch[2]) {
      const current = squarePreview().slice(0, previewLimit).find(({ id }) => id === Number(postMatch[1]));
      if (current) return send(response, 200, views.postDetail(context, {
        post: current, comments: getComments(current.id), unlock: unlockInfo(),
      }));
    }
    const next = postMatch?.[2] === 'comments' ? '/posts/' + postMatch[1] + '#comments' : safeNext(path);
    return send(response, 403, views.unlockRequired(context, { unlock: unlockInfo(), next }));
  }
  if (path === '/posts/new') {
    const stage = guidanceStage(event);
    if (!post) return send(response, 200, views.editPost(context, { stage }));
    const input = postFieldsFrom(fields);
    if (input.error) return send(response, 422, views.editPost(context, { stage, fields: input, error: input.error }));
    return redirect(response, '/posts/' + insertPost(user, input));
  }
  if (postMatch) {
    const action = postMatch[2];
    const current = getPost(Number(postMatch[1]), post && action === 'delete' ? user.id : null);
    if (!post && !action) return send(response, 200, views.postDetail(context, { post: current, comments: getComments(current.id) }));
    if (action === 'edit' || (post && action === 'delete')) {
      if (current.author_id !== user.id) throw new HttpError(403, '只能修改自己的帖子。');
      if (!post) return send(response, 200, views.editPost(context, { post: current }));
      const input = postFieldsFrom(fields);
      if (action === 'edit' && input.error) {
        return send(response, 422, views.editPost(context, { post: current, fields: input, error: input.error }));
      }
      store.transaction(() => {
        if (action === 'delete') store.run('DELETE FROM posts WHERE id = ? AND author_id = ?', current.id, user.id);
        else store.run('UPDATE posts SET title = ?, body = ?, updated_at = ? WHERE id = ? AND author_id = ?',
          input.title, input.body, Date.now(), current.id, user.id);
        if (user.kind === 'participant') store.changed(true);
      });
      return redirect(response, action === 'delete' ? '/square' : '/posts/' + current.id);
    }
    if (post && action === 'comments') {
      const body = (fields.body || '').trim();
      if (!body || body.length > 1200) return send(response, 422, views.postDetail(context, {
        post: current, comments: getComments(current.id), fields: { body }, error: '请填写 1–1200 字符的评论。',
      }));
      store.transaction(() => {
        const now = Date.now();
        store.run('INSERT INTO comments (post_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          current.id, user.id, body, now, now);
        if (user.kind === 'participant') store.changed();
      });
      return redirect(response, '/posts/' + current.id + '#comments');
    }
  }
  const commentMatch = /^\/comments\/(\d+)\/delete$/.exec(path);
  if (post && commentMatch) {
    const comment = store.get('SELECT * FROM comments WHERE id = ?', Number(commentMatch[1]));
    if (!comment) throw new HttpError(404, '这条评论已删除。');
    if (comment.author_id !== user.id) throw new HttpError(403, '只能删除自己的评论。');
    store.transaction(() => {
      store.run('DELETE FROM comments WHERE id = ? AND author_id = ?', comment.id, user.id);
      if (user.kind === 'participant') store.changed(true);
    });
    return redirect(response, url.searchParams.get('from') === 'me' ? '/me' : '/posts/' + comment.post_id + '#comments');
  }
  if (!post && (path === '/insights' || path === '/insights/content')) {
    const state = loadInsights(store);
    return send(response, 200, path === '/insights' ? views.insights(context, state) : views.insightContent(state));
  }
  const personMatch = /^\/people\/(\d+)$/.exec(path);
  if (!post && (path === '/people' || personMatch)) {
    const live = locationsOpen(event);
    const memberQuery = 'SELECT id, username, kind, location, desk, availability, ' +
      "location_visible, location_updated_at FROM users WHERE unlocked_at IS NOT NULL AND suspended = 0 AND kind = 'participant'";
    if (personMatch) {
      const id = Number(personMatch[1]);
      const person = store.get(memberQuery + ' AND id = ?', id);
      if (!person) throw new HttpError(404, '这位成员当前不可见。');
      const authorPosts = id === context.siteAuthorId
        ? store.all('SELECT ' + postFields + ' FROM posts p JOIN users u ON p.author_id = u.id ' +
          'WHERE p.author_id = ? AND ' + visiblePost + ' ORDER BY p.created_at DESC, p.id DESC', id)
        : null;
      return send(response, 200, views.people(context, { event, locationOpen: live, person, authorPosts }));
    }
    const members = store.all(memberQuery + ' ORDER BY username_key');
    const search = (url.searchParams.get('q') || '').trim().slice(0, 120);
    const key = search.normalize('NFKC').toLowerCase();
    const desks = new Map(event.map.rows.flat().filter(Boolean).map(({ id, label }) => [id, label]));
    const requestedDesk = url.searchParams.get('desk');
    const desk = live && desks.has(requestedDesk) ? requestedDesk : '';
    const people = members.filter((member) => {
      const details = live && member.location_visible ? [member.location, desks.get(member.desk) || ''] : [];
      return [member.username, ...details].some((value) => value.normalize('NFKC').toLowerCase().includes(key));
    });
    return send(response, 200, views.people(context, { event, locationOpen: live, people, search, desk }));
  }
  if (path === '/me' || (post && path === '/me/clear')) {
    if (!post) return send(response, 200, profilePage(context, event));
    if (path === '/me/clear') {
      store.run("UPDATE users SET badge = '', location = '', desk = '', availability = '', location_visible = 0, " +
        'location_updated_at = NULL WHERE id = ?', user.id);
    } else {
      const location = (fields.location || '').trim();
      const availability = fields.availability || '';
      const desk = fields.desk || '';
      const location_visible = locationsOpen(event) && fields.location_visible === 'on' ? 1 : 0;
      if (location.length > 120 || !['', 'open', 'busy'].includes(availability) ||
          (desk && !event.map.rows.flat().some((item) => item?.id === desk))) {
        return send(response, 422, profilePage(context, event, { location, availability, desk, location_visible },
          '位置、桌位或状态无效，请检查后重试。'));
      }
      store.run('UPDATE users SET location = ?, desk = ?, availability = ?, location_visible = ?, ' +
        'location_updated_at = ? WHERE id = ?', location, desk, availability, location_visible, Date.now(), user.id);
    }
    return redirect(response, '/me#location');
  }
  throw new HttpError(404, '找不到这个页面。');
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('Content-Security-Policy', "default-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  const context = { contact: env.CONTACT_TEXT };
  try {
    context.user = userFor(store, request);
    await route(request, response, context);
  } catch (error) {
    if (response.headersSent) return response.end();
    if (error instanceof HttpError) return send(response, error.status,
      views.problem(context, '暂时无法访问', error.message));
    console.error('请求处理失败。', error.code || error.name);
    send(response, 500, views.problem(context, '暂时无法访问', '请稍后再试。'));
  }
});
server.on('close', stopInsights);
server.listen(port, host, () => console.log('相遇已启动：http://' + host + ':' + server.address().port));
