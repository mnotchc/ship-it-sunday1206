import { escape, page, time, usernameField } from './views.mjs';

const tabs = { users: '账号', registration: '注册设置', posts: '帖子', comments: '评论', data: '数据库' };

function tip(error) {
  return error ? '<p class="notice error" role="alert">' + escape(error) + '</p>' : '';
}

function layout(title, body, active = '') {
  const nav = active ? '<nav class="admin-menu" aria-label="后台导航">' +
    Object.entries(tabs).map(([key, label]) => '<a href="/admin/' + key + '"' +
      (key === active ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') +
    '<form action="/admin/logout" method="post"><button class="subtle">退出后台</button></form></nav>' : '';
  return page({}, title, nav + '<div class="page-title"><h1>' + title + '</h1></div>' + body);
}

function link(path, label, style = 'secondary') {
  return '<a class="button ' + style + '" href="' + path + '">' + label + '</a>';
}

function submit(path, label, style = 'secondary') {
  return '<form method="post" action="' + path + '"><button class="' + style + '">' + label + '</button></form>';
}

export function login({ error, username, enabled }) {
  return layout('管理后台', '<section class="panel admin-login">' + (enabled ?
    '<form method="post" action="/admin/login">' + tip(error) +
    '<label>管理员账号<input name="username" required maxlength="48" autocomplete="username" placeholder="输入管理员用户名" value="' +
    escape(username) + '"></label><label>管理员密码<input name="password" required maxlength="128" ' +
    'type="password" placeholder="12–128 个字符" autocomplete="current-password"></label><button>登录后台</button></form>'
    : '<p>管理员账号尚未设置。请在运行网站的电脑上完成初始化。</p>') + '</section>');
}

function contentLabel(type, entry) {
  const label = type === 'posts' && entry.title ? entry.title : entry.body;
  return escape(label.length > 54 ? label.slice(0, 54) + '…' : label);
}

export function entries(type, { rows, query, number, more, authorId }) {
  const path = '/admin/' + type;
  const url = (page) => path + '?' + escape(new URLSearchParams({ q: query, page }).toString());
  const cards = rows.map((row) => {
    const target = path + '/' + row.id;
    if (type === 'users') return '<li class="panel admin-card"><h2><a href="' + target + '">' +
      escape(row.username) + '</a>' + (row.id === authorId ? ' <span class="author-badge">本站作者</span>' : '') +
      '</h2><p class="muted">#' + row.id + ' · ' +
      (row.kind === 'participant' ? '参赛者 · ' : '') + (row.suspended ? '已暂停' : row.unlocked_at ? '已解锁' : '未解锁') +
      '</p></li>';
    return '<li class="panel admin-card"><h2><a href="' + target + '">' + contentLabel(type, row) +
      '</a></h2><p class="muted">#' + row.id + ' · ' + escape(row.username || '调研种子') +
      (row.hidden ? ' · 已隐藏' : row.author_paused ? ' · 作者已暂停' : '') + '</p></li>';
  }).join('');
  return layout(tabs[type], '<div class="admin-toolbar"><form role="search" class="search" action="' + path +
    '"><input aria-label="搜索' + tabs[type] + '" name="q" maxlength="100" value="' + escape(query) +
    '" placeholder="搜索' + tabs[type] + '"><button class="secondary">搜索</button></form>' +
    (type === 'users' ? link(path + '/new', '新增账号') : type === 'posts' ? link(path + '/new', '新增种子') : '') +
    '</div>' + (rows.length ? '<ul class="admin-list">' + cards + '</ul>' : '<p class="panel empty">暂无记录。</p>') +
    '<nav class="pager" aria-label="后台分页">' + (number > 1 ? '<a href="' + url(number - 1) + '">上一页</a>' : '') +
    (more ? '<a href="' + url(number + 1) + '">下一页</a>' : '') + '</nav>', type);
}

export function userForm({ user, fields = {}, error, usernameError, isSiteAuthor }) {
  const item = { ...user, ...fields };
  const path = '/admin/users/' + (user ? user.id : 'new');
  return layout(user ? '编辑账号' : '新增账号', '<section class="panel"><form method="post" action="' + path + '">' +
    tip(error) + (user ? '<p class="muted">账号 #' + user.id + ' · ' + (user.unlocked_at ? '已解锁' : '未解锁') +
      (isSiteAuthor ? ' <span class="author-badge">本站作者</span>' : '') + '</p>' : '') +
    usernameField(item.username, { error: usernameError }) +
    (user ? '<label class="check"><input type="checkbox" name="suspended"' +
      (item.suspended ? ' checked' : '') + '> 暂停账号</label>' : '') +
    '<label>' + (user ? '新密码（留空保留现有密码）' : '初始密码') +
    '<input type="password" name="password" minlength="6" maxlength="128" placeholder="6–128 个字符" autocomplete="new-password"' +
    (user ? '' : ' required') + '></label><div class="admin-actions"><button>保存账号</button>' +
    (user ? link(path + '/delete', '删除账号', 'subtle danger') : '') + '</div></form>' +
    (user ? '<div class="admin-actions admin-author-control">' +
      (isSiteAuthor ? submit(path + '/clear-site-author', '取消本站作者')
        : submit(path + '/site-author', '设为本站作者')) + '</div>' : '') + '</section>', 'users');
}

export function seedForm({ seed, fields, error }) {
  const item = { ...seed, ...fields };
  return layout(seed ? '编辑调研种子' : '新增调研种子', '<section class="panel"><form method="post" action="/admin/posts/' +
    (seed ? seed.id + '/edit' : 'new') + '">' + tip(error) +
    '<label>标题<input name="title" required maxlength="100" value="' + escape(item.title) + '"></label>' +
    '<label>正文<textarea name="body" required maxlength="4000" rows="7">' + escape(item.body) +
    '</textarea></label><button>保存种子</button></form></section>', 'posts');
}

export function content(type, item) {
  const path = '/admin/' + type + '/' + item.id;
  const post = type === 'posts';
  return layout(post ? '帖子详情' : '评论详情', '<article class="panel admin-card"><p class="muted">#' +
    item.id + ' · ' + escape(item.username || '调研种子') + ' · ' + time(item.created_at) +
    (item.hidden ? ' · 已隐藏' : '') + '</p>' + (post && item.title ? '<h2>' + escape(item.title) + '</h2>' : '') +
    (!post ? '<a href="/admin/posts/' + item.post_id + '">查看所属帖子</a>' : '') +
    '<p class="post-body">' + escape(item.body) + '</p><div class="admin-actions">' +
    (post && !item.author_id ? link(path + '/edit', '编辑种子') : '') +
    submit(path + (item.hidden ? '/restore' : '/hide'), item.hidden ? '恢复公开' : '隐藏') +
    link(path + '/delete', '删除', 'subtle danger') + '</div></article>', type);
}

export function confirmDelete(type, entry, impact) {
  const label = { users: '账号', posts: '帖子', comments: '评论' }[type];
  return layout('删除' + label, '<section class="panel admin-card"><p>' +
    (type === 'users' ? escape(entry.username) : contentLabel(type, entry)) + ' · #' + entry.id + '</p>' +
    '<p>' + escape(impact) + '</p><div class="admin-actions">' +
    submit('/admin/' + type + '/' + entry.id + '/delete', '确认删除', 'danger-button') +
    link('/admin/' + type + '/' + entry.id, '取消') + '</div></section>', type);
}

export function registration(settings, fields = {}) {
  const current = { ...settings, ...fields };
  const remaining = Math.max(0, settings.account_limit - settings.registered_count);
  const status = settings.paused ? '已暂停' : remaining ? '开放中' : '名额已满';
  return layout('注册设置', '<section class="panel admin-card">' +
    '<p><strong>' + status + '</strong> · 已占用 ' + settings.registered_count + ' 个名额 · 剩余 ' + remaining + ' 个</p>' +
    '<form method="post" action="/admin/registration">' + tip(fields.error) +
    '<label>当前邀请码<input name="invite_code" value="' + escape(current.invite_code) +
    '" required maxlength="64" autocomplete="off"><small>同一个邀请码可重复使用。换码保存后，旧码立即失效。</small></label>' +
    '<label>注册总量上限<input name="account_limit" type="number" value="' + escape(current.account_limit) +
    '" required min="1" step="1"><small>每次注册成功占用一个名额。</small></label>' +
    '<label class="check"><input type="checkbox" name="paused"' + (current.paused ? ' checked' : '') +
    '> <span>暂停公开注册。已有账号仍可登录。</span></label>' +
    '<button>保存注册设置</button></form></section>', 'registration');
}

export function data(counts, actions) {
  const details = [['participants', '参赛账号'], ['unlocked', '已解锁'], ['participant_posts', '现场帖子'],
    ['participant_comments', '现场评论'], ['seeds', '调研种子']];
  return layout('数据库', '<div class="admin-list"><section class="panel admin-card"><h2>活动数据</h2>' +
    '<dl class="admin-counts">' + details.map(([key, label]) => '<div><dt>' + label + '</dt><dd>' +
      counts[key] + '</dd></div>').join('') + '</dl><div class="admin-actions">' +
    submit('/admin/data/backup', '下载 SQLite 备份') + submit('/admin/data/export', '导出 JSON') + '</div>' +
    '<p class="muted">SQLite 备份包含完整数据库，请妥善保存。JSON 包含统计和当前可见的现场内容及调研种子。</p>' +
    '</section><section class="panel admin-card"><h2>最近操作</h2>' +
    (actions.length ? '<ul class="plain-list">' + actions.map((item) => '<li><span>' + escape(item.username) +
      ' · ' + escape(item.action) + (item.target_id ? ' #' + item.target_id : '') +
      '</span><span class="muted">' + time(item.created_at) + '</span></li>').join('') + '</ul>'
      : '<p class="muted">暂无管理操作。</p>') + '</section></div>', 'data');
}
