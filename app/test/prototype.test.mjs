import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/storage.mjs';
import { setAdminAccount } from '../src/admin-auth.mjs';

const invite = 'shipit001';
const password = 'fixture-password';
const firstPost = '我希望认识愿意一起做项目的伙伴。上次活动认识了几位做设计的朋友，后来大家都忙各自的事，我想看看有什么办法能自然地再次见面。';

async function start(t, options = {}) {
  const app = spawn(process.execPath, ['src/server.mjs', ...(options.local ? ['--local'] : [])], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATABASE_PATH: ':memory:', LOCAL_DATABASE_PATH: ':memory:',
      PUBLIC_BASE_URL: '', FIRST_POST_MIN_CHARS: '50', AI_REFRESH_INTERVAL_SECONDS: '1',
      AI_TIMEOUT_SECONDS: '0.7', LLM_BASE_URL: '', LLM_API_KEY: '', LLM_MODEL: '', ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(app, 'exit');
  const stop = async () => {
    if (app.exitCode === null && app.signalCode === null) app.kill();
    await exited;
  };
  t.after(stop);
  let stderr = '';
  app.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const origin = await Promise.race([
    new Promise((resolve) => {
      let stdout = '';
      app.stdout.setEncoding('utf8').on('data', (chunk) => {
        stdout += chunk;
        const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
    }),
    exited.then(() => { throw new Error(stderr || '应用启动失败'); }),
  ]);
  return {
    origin,
    stop,
    session() {
      let cookie = '';
      return async (path, fields, originOverride = origin) => {
        const response = await fetch(origin + path, {
          method: fields === undefined ? 'GET' : 'POST',
          headers: { Cookie: cookie, Origin: originOverride },
          body: fields === undefined ? undefined : new URLSearchParams(fields),
          redirect: 'manual',
        });
        const nextCookie = response.headers.get('set-cookie');
        if (nextCookie) cookie = nextCookie.split(';', 1)[0];
        const binary = response.headers.get('content-type') === 'application/octet-stream';
        return { status: response.status, location: response.headers.get('location'),
          disposition: response.headers.get('content-disposition'),
          release: response.headers.get('x-encounter-release'),
          cookie: nextCookie, body: binary ? Buffer.from(await response.arrayBuffer()) : await response.text() };
      };
    },
  };
}

async function register(client, username) {
  return client('/register', { username, password, invite, consent: 'on' });
}

async function eventually(check) {
  for (let attempt = 0; attempt < 70; attempt++) {
    const result = await check();
    if (result) return result;
    await wait(75);
  }
  assert.fail('等待后台更新超时');
}

test('注册、解锁、帖子评论和找人权限', { timeout: 15_000 }, async (t) => {
  const app = await start(t, { local: true, env: { SHIP_IT_RELEASE: 'fixture-release' } });
  const first = app.session();
  const second = app.session();
  const visitor = app.session();
  const health = await visitor('/health');
  assert.equal(health.body, 'ok');
  assert.equal(health.release, 'fixture-release');
  assert.equal((await visitor('/square')).status, 303);
  assert.equal((await visitor('/insights/content')).status, 401);
  const welcome = (await visitor('/?invite=旧链接邀请码')).body;
  assert.match(welcome, /活动邀请码/);
  assert.match(welcome, /placeholder="1–24 个字符，用户名不可重复"/);
  assert.match(welcome, /placeholder="6–128 个字符"/);
  assert.doesNotMatch(welcome, /旧链接邀请码|shipit001/);
  assert.equal((await visitor('/register', { username: '未注册', password, invite: '错误', consent: 'on' })).status, 422);

  const registered = await register(first, '甲');
  assert.equal(registered.location, '/contribute');
  assert.match(registered.cookie, /HttpOnly; SameSite=Lax/);
  const duplicateName = await register(second, '甲');
  assert.equal(duplicateName.status, 409);
  assert.match(duplicateName.body, /aria-invalid="true" aria-describedby="username-error"><small class="field-error" id="username-error" role="alert">用户名已被使用/);
  assert.equal((await register(second, '探路乙')).status, 303);
  assert.match((await first('/contribute')).body, /至少 50 个非空白字符/);
  assert.equal((await first('/square')).location, '/contribute?next=%2Fsquare');
  assert.equal((await first('/insights/content')).status, 403);
  assert.equal((await first('/posts/new', { body: '不可越过首次贡献' })).status, 403);
  assert.equal((await first('/contribute', { body: '太 短' })).status, 422);
  assert.equal((await first('/contribute', { body: firstPost })).status, 303);
  assert.equal((await second('/contribute', { body: firstPost + '体验反馈。' })).status, 303);

  const title = "会场'约聊";
  const created = await first('/posts/new', { title, body: '<script>test</script> https://example.org/demo' });
  const path = created.location;
  assert.match(path, /^\/posts\/\d+$/);
  assert.equal((await first('/posts/new', { body: '跨站提交' }, 'https://invalid.example')).status, 403);
  const detail = (await second(path)).body;
  assert.match(detail, /&lt;script&gt;test&lt;\/script&gt;/);
  assert.match(detail, /href="https:\/\/example\.org\/demo"/);
  assert.match((await second('/square?q=' + encodeURIComponent(title))).body, /会场&#39;约聊/);
  assert.equal((await second(path + '/delete', {})).status, 403);
  assert.equal((await second(path + '/comments', { body: '来聊' })).status, 303);
  const myComments = (await second('/me')).body;
  const remove = myComments.match(/action="(\/comments\/\d+\/delete\?from=me)"/)[1];
  assert.match((await first(path)).body, /来聊/);
  assert.equal((await first(remove, {})).status, 403);
  assert.equal((await second(remove, {})).location, '/me');
  assert.doesNotMatch((await first(path)).body, /来聊/);
  assert.equal((await first(path + '/edit', { title: '改过标题', body: '短帖' })).location, path);
  assert.match((await second(path)).body, /改过标题/);

  const author = (await second(path)).body.match(/href="(\/people\/\d+)">找 TA/)[1];
  assert.match((await second(author)).body, /尚未分享位置/);
  assert.equal((await first('/me', { location: '入口右侧', badge: '42',
    availability: 'busy', location_visible: 'on' })).status, 303);
  assert.equal((await second('/me', { location: 'B 区 2 桌', availability: 'open', location_visible: 'on' })).status, 303);
  assert.match((await first('/people')).body, /B 区 2 桌/);
  const position = (await second(author)).body;
  assert.match(position, /入口右侧/);
  assert.match(position, /暂时忙碌/);
  assert.match((await second('/people?q=42')).body, />甲<\/a>/);
  assert.equal((await first('/me', { location: '入口右侧', badge: '42', availability: 'open' })).status, 303);
  assert.doesNotMatch((await second(author)).body, /入口右侧/);
  assert.doesNotMatch((await second('/people?q=42')).body, />甲<\/a>/);

  assert.equal((await first(path + '/delete', {})).status, 303);
  assert.equal((await second(path)).status, 404);
  assert.equal((await first('/logout', {})).location, '/login');
  assert.equal((await first('/login', { username: '甲', password: 'bad' })).status, 401);
  assert.equal((await first('/login', { username: '甲', password })).location, '/square');

  const rules = await eventually(async () => {
    const current = (await second('/insights/content')).body;
    return current.includes('关键词整理') && current.includes('2 位现场作者') && current;
  });
  assert.match(rules, /相关原帖/);
  assert.match(rules, /2 位现场作者/);
});

test('洞察溯源、格式异常和超时时的降级', { timeout: 16_000 }, async (t) => {
  let mode = 'ok';
  let seen;
  const model = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks));
    seen = JSON.parse(payload.messages[1].content);
    if (mode === 'slow') return;
    const ids = mode === 'invalid' ? [999999] : [seen[0].id];
    const result = { themes: [{ title: '现场主题', summary: '从共同任务开始交流。', scene: '活动后回访', ids }] };
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  t.after(() => {
    model.closeAllConnections();
    model.close();
  });
  const app = await start(t, { env: {
    LLM_BASE_URL: 'http://127.0.0.1:' + model.address().port + '/v1',
    LLM_API_KEY: 'fixture-key', LLM_MODEL: 'fixture-model',
  } });
  const user = app.session();
  await register(user, '模型验证');
  await user('/contribute', { title: '初次讨论', body: firstPost });
  await user('/me', { location: '不发送给模型的桌位', badge: 'X-1', availability: 'open', location_visible: 'on' });
  const insight = await eventually(async () => {
    const { body } = await user('/insights/content');
    return body.includes('现场主题') && body;
  });
  assert.match(insight, /\/posts\/1/);
  assert.match(insight, /1 位现场作者/);
  assert.doesNotMatch(JSON.stringify(seen), /模型验证|不发送给模型的桌位|fixture-password|fixture-key/);

  mode = 'invalid';
  await user('/posts/new', { body: '补充记录' });
  const failure = await eventually(async () => {
    const { body } = await user('/insights/content');
    return body.includes('模型返回格式异常') && body;
  });
  assert.match(failure, /现场主题/);
  assert.doesNotMatch(failure, /999999/);

  mode = 'slow';
  assert.equal((await user('/posts/1/delete', {})).status, 303);
  assert.doesNotMatch((await user('/insights/content')).body, /\/posts\/1/);
  await eventually(async () => (await user('/insights/content')).body.includes('模型响应超时'));
  assert.match((await user('/square')).body, /补充记录/);
  assert.equal((await user('/posts/new', { body: '洞察超时仍能发帖' })).status, 303);
});

test('独立后台登录、内容管理、备份和导出', { timeout: 18_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'encounter-admin-test-'));
  const dbPath = join(dir, 'test.sqlite');
  const backupPath = join(dir, 'backup.sqlite');
  let app;
  t.after(async () => {
    await app?.stop();
    for (const path of [dbPath, backupPath]) {
      for (const suffix of ['', '-wal', '-shm']) await rm(path + suffix, { force: true });
    }
    await rmdir(dir);
  });
  const setup = openStore(dbPath);
  const adminPassword = 'fixture-admin-password';
  await setAdminAccount(setup, '后台验证', adminPassword);
  setup.db.close();

  app = await start(t, { env: { DATABASE_PATH: dbPath } });
  const operator = app.session();
  const participant = app.session();
  assert.equal((await register(participant, '普通成员')).location, '/contribute');
  await participant('/contribute', { title: '第一条帖子', body: firstPost });
  assert.equal((await participant('/admin')).location, '/admin/login');
  assert.equal((await participant('/admin/data/export', {})).status, 401);
  assert.equal((await participant('/admin/login', { username: '普通成员', password })).status, 401);
  assert.equal((await operator('/admin/login', { username: '后台验证', password: '错误' })).status, 401);
  const login = await operator('/admin/login', { username: '后台验证', password: adminPassword });
  assert.equal(login.location, '/admin');
  assert.match(login.cookie, /encounter_admin=.*Path=\/admin; HttpOnly; SameSite=Strict/);
  assert.equal((await operator('/square')).status, 303);
  const members = (await operator('/admin/users?q=普通')).body;
  assert.match(members, /普通成员/);
  assert.match(members, /参赛者/);
  assert.doesNotMatch(members, /测试账号/);
  assert.equal((await operator('/admin/users/new', {
    username: '后台创建', password, kind: 'participant',
  }, 'https://invalid.example')).status, 403);
  const testName = "后台'创建";
  assert.equal((await operator('/admin/users/new', { username: testName, password, kind: 'test' })).status, 303);
  assert.match((await operator('/admin/users/2')).body, /后台&#39;创建/);
  assert.match((await operator('/admin/users?q=' + encodeURIComponent(testName))).body, /参赛者/);
  const duplicateUser = await operator('/admin/users/new', { username: testName, password, kind: 'test' });
  assert.equal(duplicateUser.status, 422);
  assert.match(duplicateUser.body, /class="field-error" id="username-error" role="alert">用户名已被使用/);

  assert.equal((await participant('/admin/users/1/site-author', {})).status, 401);
  assert.equal((await operator('/admin/users/1/site-author', {})).location, '/admin/users/1');
  assert.match((await operator('/admin/users/1')).body, /取消本站作者/);
  assert.equal((await participant('/me', { location: '会场左侧', location_visible: 'on' })).status, 303);
  const authorLink = (await participant('/square')).body.match(/class="author-badge" href="(\/people\/1)"/)?.[1];
  assert.equal(authorLink, '/people/1');
  const authorProfile = (await participant(authorLink)).body;
  assert.match(authorProfile, /会场左侧/);
  assert.match(authorProfile, /作者的帖子/);
  assert.match(authorProfile, /第一条帖子/);
  assert.equal((await app.session()(authorLink)).status, 303);
  assert.equal((await operator('/admin/users/2/site-author', {})).status, 303);
  assert.doesNotMatch((await participant('/square')).body, /本站作者/);
  assert.equal((await operator('/admin/users/2/clear-site-author', {})).status, 303);
  assert.match((await operator('/admin/users/2')).body, /设为本站作者/);
  assert.equal((await operator('/admin/users/1/site-author', {})).status, 303);

  assert.equal((await operator('/admin/posts/new', { title: '活动调研问题', body: '种子正文' })).status, 303);
  assert.equal((await operator('/admin/posts/2/edit', { title: '活动新问题', body: '修改后的种子正文' })).status, 303);
  assert.match((await app.session()('/')).body, /活动新问题/);
  assert.match((await participant('/posts/2')).body, /活动新问题/);
  await participant('/posts/1/comments', { body: '给原帖留一条评论' });
  assert.match((await participant('/posts/1')).body, /class="comment"[\s\S]+class="author-badge" href="\/people\/1"/);
  assert.match((await operator('/admin/comments/1')).body, /给原帖留一条评论/);
  assert.equal((await operator('/admin/comments/1/hide', {})).status, 303);
  assert.doesNotMatch((await participant('/posts/1')).body, /给原帖留一条评论/);
  const restored = await operator('/admin/comments/1/restore', {});
  assert.equal(restored.status, 303);
  assert.match((await participant('/posts/1')).body, /给原帖留一条评论/);
  assert.equal((await operator('/admin/posts/1/hide', {})).status, 303);
  assert.equal((await participant('/posts/1')).status, 404);
  assert.equal((await participant('/me', { location: '会场左侧' })).status, 303);
  const hiddenProfile = (await participant(authorLink)).body;
  assert.doesNotMatch(hiddenProfile, /会场左侧|第一条帖子/);
  assert.match(hiddenProfile, /暂无公开帖子/);
  assert.match((await participant('/me')).body, /第一条帖子/);
  const exported = await operator('/admin/data/export', {});
  assert.match(exported.disposition, /attachment;.*\.json/);
  const data = JSON.parse(exported.body);
  assert.deepEqual(data.posts.map((post) => post.title), ['活动新问题']);
  assert.deepEqual(data.comments, []);
  assert.doesNotMatch(exported.body, /password_hash|token_hash/);

  const saved = await operator('/admin/data/backup', {});
  assert.match(saved.disposition, /attachment;.*\.sqlite/);
  assert.equal(saved.body.subarray(0, 15).toString(), 'SQLite format 3');
  await writeFile(backupPath, saved.body);
  const copy = openStore(backupPath);
  try {
    assert.equal(copy.get('SELECT count(*) AS count FROM posts').count, 2);
    assert.equal(copy.get('PRAGMA integrity_check').integrity_check, 'ok');
  } finally {
    copy.db.close();
  }

  assert.equal((await participant('/admin/registration')).location, '/admin/login');
  const settings = (await operator('/admin/registration')).body;
  assert.match(settings, /value="shipit001"/);
  assert.match(settings, /value="130"/);
  assert.match(settings, /已占用 1 个名额/);
  const registration = { invite_code: '现场新码', account_limit: '3' };
  const change = await operator('/admin/registration', { ...registration, paused: 'on' });
  assert.equal(change.location, '/admin/registration');
  const newcomer = app.session();
  assert.doesNotMatch((await newcomer('/register')).body, /type="password"/);
  const signup = (username, code) => app.session()('/register', { username, password, invite: code, consent: 'on' });
  const paused = await signup('暂停期间注册', '现场新码');
  assert.equal(paused.status, 403);
  assert.match(paused.body, /注册已暂停/);
  const existingMember = app.session();
  assert.equal((await existingMember('/login', { username: '普通成员', password })).location, '/square');
  assert.equal((await operator('/admin/registration', registration)).status, 303);
  assert.equal((await signup('尝试旧码', invite)).status, 422);
  assert.doesNotMatch((await newcomer('/register?invite=现场新码')).body, /现场新码/);
  const attempts = await Promise.all(['新成员甲', '新成员乙', '新成员丙']
    .map((username) => signup(username, '现场新码')));
  assert.equal(attempts.filter(({ status }) => status === 303).length, 2);
  assert.equal(attempts.filter(({ body }) => body.includes('注册名额已满')).length, 1);
  assert.match((await operator('/admin/registration')).body, /已占用 3 个名额 · 剩余 0 个/);

  const reset = await operator('/admin/users/1', { username: '普通成员', kind: 'participant', password: '新的参与者密码' });
  assert.equal(reset.status, 303);
  assert.equal((await participant('/square')).location, '/login?next=%2Fsquare&expired=1');
  assert.match((await operator('/admin/users/1/delete')).body, /1 条帖子和 1 条评论/);
  assert.match((await operator('/admin/users/1')).body, /普通成员/);
  assert.equal((await operator('/admin/users/1/delete', {})).status, 303);
  assert.equal((await participant(authorLink)).location, '/login?next=%2Fpeople%2F1&expired=1');
  assert.equal((await operator('/admin/posts/1')).status, 404);
  assert.match((await operator('/admin/registration')).body, /已占用 3 个名额/);
  assert.match((await operator('/admin/data')).body, /删除账号/);
  assert.equal((await operator('/admin/logout', {})).location, '/admin/login');
  assert.equal((await operator('/admin/data')).location, '/admin/login');
});
