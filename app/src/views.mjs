export const escape = (value = '') => String(value).replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const brief = (text, max = 175) => Array.from(text).length > max
  ? Array.from(text).slice(0, max).join('') + '…' : text;
const nav = [['/square', '广场'], ['/insights', 'AI 洞察'], ['/people', '找人'], ['/me', '我的']];
const statusLabels = { open: '可以聊', busy: '暂时忙碌', '': '未设置' };
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
export const time = (stamp) => timeFormat.format(stamp);
const notice = (error) => error ? '<p class="notice error" role="alert">' + escape(error) + '</p>' : '';
const stageTips = {
  morning: '好的想法，往往从别人的真实经历开始。也可以在广场发帖找队友。',
  build: '找到真正有这个需求的人，和 TA 聊聊你的方案。',
  tryout: '别闭门造车，邀请几个人来体验你的半成品。',
  beforeDemo: '三分钟很短。让大家在 Demo 之前就了解你的作品。',
};

function eventGuide(stage, extra = '') {
  return stageTips[stage] ? '<aside class="notice event-guide"><p>' + stageTips[stage] + '</p>' + extra + '</aside>' : '';
}

export function usernameField(username, { error, login = false, nameTag = false } = {}) {
  const placeholder = login ? '输入注册时的用户名' : nameTag ? '姓名牌上的名字' : '1–24 个字符，用户名不可重复';
  return '<label>用户名<input name="username" required maxlength="48" autocomplete="username" ' +
    'placeholder="' + placeholder + '" value="' +
    escape(username) + '"' + (error ? ' aria-invalid="true" aria-describedby="username-error">' +
      '<small class="field-error" id="username-error" role="alert">' + escape(error) + '</small>' : '>') +
    (nameTag ? '<small>请和姓名牌上的名字保持一致，方便大家当面找到你。</small>' : '') + '</label>';
}

function richText(value) {
  return value.split(/(https?:\/\/[^\s<>"'，。！？、；：）】》]+)/gi).map((part, index) => {
    if (index % 2 === 0) return escape(part);
    const tail = part.match(/[.,!?;:]+$/)?.[0] || '';
    const url = tail ? part.slice(0, -tail.length) : part;
    try {
      new URL(url);
      return '<a href="' + escape(url) + '" target="_blank" rel="noopener noreferrer">' +
        escape(url) + '</a>' + escape(tail);
    } catch {
      return escape(part);
    }
  }).join('');
}

function menu(active) {
  return '<nav class="menu" aria-label="主导航">' + nav.map(([path, label]) =>
    '<a href="' + path + '"' + (active === path ? ' aria-current="page"' : '') + '>' +
    label + '</a>').join('') + '</nav>';
}

export function page(context, title, body, active = '') {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    '<meta name="theme-color" content="#fbf8f1"><title>' + escape(title) + ' · 相遇</title>' +
    '<link rel="stylesheet" href="/assets/app.css"><script src="/assets/app.js" defer></script>' +
    '</head><body><header class="top"><div class="top-inner">' +
    '<a class="brand" href="/"><span class="brand-mark" aria-hidden="true"></span>相遇</a>' +
    '<div class="event-tag">Ship it Sunday #016</div>' +
    (context.user ? menu(active) : '') + '</div></header>' +
    '<main id="main" class="shell">' + body + '</main></body></html>';
}

function heading(title, description, action = '') {
  return '<div class="page-title"><div><h1>' + title + '</h1>' +
    (description ? '<p>' + description + '</p>' : '') + '</div>' + action + '</div>';
}

function privacy(context) {
  return '你发布的内容对本场已解锁成员可见，也可能出现在注册成员的广场预览中。公开内容可能由 AI 服务归纳整理。请勿发布保密信息或未经同意的他人隐私。会场位置由你自行填写，可随时隐藏。' +
    (context.contact ? '联系管理员：' + escape(context.contact) + '。' : '如需举报或删除协助，请现场联系活动工具维护者。');
}

function sourceLabel(source) {
  return source === 'seed' ? '<span class="tag seed">调研种子</span>' : '';
}

function authorLabel(post) {
  return post.source === 'seed' ? '赛前调研' : escape(post.username);
}

function siteAuthorBadge(context, id, linked = true) {
  if (!id || id !== context.siteAuthorId) return '';
  return linked ? '<a class="author-badge" href="/people/' + id +
    '" aria-label="查看本站作者的会场位置和帖子">本站作者</a>' : '<span class="author-badge">本站作者</span>';
}

function findLink(id, source) {
  return id && source === 'participant'
    ? '<a class="person-link" href="/people/' + id + '">找 TA <span aria-hidden="true">↗</span></a>' : '';
}

function postTitle(post) {
  return escape(post.title || brief(post.body.replace(/\s+/g, ' '), 33));
}

function preview(posts) {
  return '<section class="previews"><h2>先看看大家可以聊什么</h2>' + posts.map((post) =>
    '<article class="preview">' + sourceLabel('seed') + '<h3>' + postTitle(post) + '</h3>' +
    '<p>' + escape(brief(post.body, 105)) + '</p></article>').join('') + '</section>';
}

export function welcome(context, { register, invite, next, posts, error, blocked, username, usernameError, stage }) {
  const alternate = new URLSearchParams();
  if (next) alternate.set('next', next);
  const query = alternate.size ? '?' + escape(alternate.toString()) : '';
  const form = '<section class="panel auth"><div class="auth-tabs">' +
    '<a href="/register' + query + '"' + (register ? ' aria-current="page"' : '') + '>注册</a>' +
    '<a href="/login' + query + '"' + (!register ? ' aria-current="page"' : '') + '>登录</a></div>' +
    (blocked ? '<p class="notice" role="status">' + escape(blocked) + '</p>' :
    '<form method="post" action="' + (register ? '/register' : '/login') + '">' + notice(error) +
    '<input type="hidden" name="next" value="' + escape(next) + '">' +
    (register ? '<label>活动邀请码<input name="invite" required maxlength="64" value="' + escape(invite) +
      '" autocomplete="off"></label>' : '') +
    usernameField(username, { error: usernameError, login: !register, nameTag: register }) +
    '<label>密码<input name="password" type="password" required maxlength="128" placeholder="6–128 个字符" ' +
    (register ? 'minlength="6" autocomplete="new-password">'
      : 'autocomplete="current-password">') + '</label>' +
    (register ? '<label class="check"><input type="checkbox" name="consent" required>' +
      '<span>我已阅读并同意使用说明与数据用途。</span></label><p class="fine">' + privacy(context) + '</p>' : '') +
    '<button>' + (register ? '加入活动' : '进入广场') + '</button></form>') + '</section>';
  return page(context, register ? '注册' : '登录', '<div class="welcome-grid"><section class="welcome-copy">' +
    '<div class="event-line">12 月 6 日 · AI Hacker House</div>' +
    '<h1>好的作品，<br><span>不必一个人完成。</span></h1>' +
    '<p>交换灵感，发现真实需求，碰撞不同观点，寻找第一批体验者。</p>' +
    '<p>别等到 Demo 才让大家认识你的作品。从现在开始，让更多人了解、参与并见证它的诞生。</p>' +
    '</section>' + form + '</div>' + eventGuide(stage) + preview(posts));
}

function postForm({ action, title = '', body = '', min = 1, label, error,
  bodyHelp = '', bodyNote = '', bodyPlaceholder = '你遇到了什么，或者想和谁聊聊？' }) {
  return '<form class="panel editor" method="post" action="' + action + '" data-counter-form>' + notice(error) +
    '<label>标题 <small>选填</small><input name="title" maxlength="100" value="' + escape(title) +
    '" placeholder="给这段分享起个名字"></label>' + bodyHelp +
    '<label>正文<textarea name="body" rows="6" maxlength="4000" required data-counter-input placeholder="' +
    escape(bodyPlaceholder) + '">' + escape(body) + '</textarea></label>' + bodyNote +
    '<div class="form-footer"><span class="muted" data-counter data-min="' + min + '">' +
    (min > 1 ? '至少 ' + min + ' 个非空白字符' : '支持文字和链接') +
    '</span><button>' + label + '</button></div></form>';
}

function contributeLink(next) {
  return '/contribute' + (next ? '?next=' + escape(encodeURIComponent(next)) : '');
}

function unlockCount({ postCount, extraPosts, commentCount }) {
  if (!postCount) return '';
  return '发布后可浏览全部 <strong>' + postCount + ' 条帖子</strong>' +
    (commentCount ? '和 ' + commentCount + ' 条公开评论' : '') +
    (extraPosts ? '，其中 <strong>' + extraPosts + ' 条帖子</strong>在预览之外' : '') + '。';
}

function unlockPanel(unlock, next, description = '') {
  const count = unlockCount(unlock);
  return '<section id="unlock" class="panel unlock-panel"><h2>用一个想法，交换更多灵感</h2>' +
    (description ? '<p>' + description + '</p>' : '') +
    '<p>分享至少' + unlock.min + '字，即可解锁全部帖子、AI洞察和现场找人功能</p>' +
    (count ? '<p>' + count + '</p>' : '') +
    '<a class="button" href="' + contributeLink(next) + '">写下我的第一条分享</a></section>';
}

export function unlockRequired(context, { unlock, next }) {
  return page(context, '解锁广场', '<a class="back" href="/square">← 返回广场</a>' + unlockPanel(unlock, next));
}

export function contribute(context, { unlock, fields, error, next }) {
  const { min } = unlock;
  const count = unlockCount(unlock);
  const action = contributeLink(next);
  const guideTitle = '不知道写什么？试试这些方向';
  const directions = '<ul>' +
    '<li>你什么时候特别想认识新朋友？又是什么让你放弃了？</li>' +
    '<li>有没有一段让你印象深刻的相遇？为什么它能够发生？</li>' +
    '<li>用过哪些社交产品？哪些地方让你觉得好用、尴尬或失望？</li>' +
    '<li>有没有什么社交需求，是现有产品始终没有满足的？</li>' +
    '<li>你认为 AI 在人与人的交往中应该扮演什么角色？</li>' +
    '<li>你观察到了什么值得解决的社交需求或痛点？</li>' +
    '<li>有没有关于社交产品的思考、猜想，或者还没想明白的问题？</li>' +
    '<li>有什么问题想听听其他参赛者的看法？</li></ul>';
  const bodyHelp = '<details class="tip contribution-guide"><summary>' + guideTitle + '</summary><div>' +
    '<p>分享一段真实经历、一个疑问或一段开发进展，即可解锁其他参与者的分享、AI 需求洞察和现场找人功能。</p>' +
    '<p>不必有答案，也不必是一份完整的产品创意。哪怕是一段吐槽、一个疑问或一次失败的经历，都可能收获有价值的灵感和共鸣。' +
    '如果已经在做作品，也可以请大家聊聊他们遇到的实际问题。</p>' +
    '<p>不限主题，不限表达形式。无需透露自己的核心参赛创意，分享你愿意公开的部分即可。</p>' +
    directions + '</div></details>';
  const back = next?.endsWith('#comments') ? escape(next) : '/square';
  return page(context, '首次分享',
    '<a class="back" href="' + back + '">← 返回预览</a>' +
    heading('用一个想法，交换更多灵感', '分享一段经历、一个疑问或一段开发进展。写满 ' + min + ' 字即可解锁。') +
    (count ? '<p class="notice">' + count + '</p>' : '') +
    postForm({ ...fields, action, min, error, label: '发布并解锁', bodyHelp,
      bodyPlaceholder: '分享经历或想法，也可以发帖找队友、推广作品，或者为作品拉拉票。' }), '/square');
}

function postCard(context, post) {
  return '<article class="panel post-card"><div class="post-meta"><span>' + authorLabel(post) +
    '</span>' + siteAuthorBadge(context, post.author_id) + sourceLabel(post.source) +
    '<time>' + time(post.created_at) + '</time></div>' +
    '<h2><a href="/posts/' + post.id + '">' + postTitle(post) + '</a></h2>' +
    '<p class="post-body">' + escape(brief(post.body, 175)) + '</p><div class="post-actions">' +
    '<a class="muted" href="/posts/' + post.id + '#comments">评论 ' + post.comment_count + '</a>' +
    findLink(post.author_id, post.source) + '</div></article>';
}

function teaserCard(post) {
  const body = Array.from(post.body.replace(/\s+/g, ' '));
  const excerpt = body.slice(0, Math.min(44, body.length - 1)).join('');
  return '<article class="panel post-card preview-teaser" aria-hidden="true">' +
    '<h2>' + escape(post.title ? brief(post.title, 28) : '更多分享') + '</h2>' +
    (excerpt ? '<p class="muted">' + escape(excerpt) + '…</p>' : '') + '</article>';
}

export function square(context, { posts, search = '', pageNumber = 1, hasMore, phase, stage, preview }) {
  const query = (number) => '?' + escape(new URLSearchParams({ q: search, page: number }).toString());
  const extra = stage === 'beforeDemo'
    ? '<p>今天有哪些人了解过你的作品？还有谁值得邀请来体验一下？</p>'
    : stage === 'build' || stage === 'tryout'
      ? '<p>不用等作品全部完成，就可以邀请其他 Builder 来看看。</p>' +
        '<p>比起听三分钟的产品介绍，人们往往更容易理解一个自己亲身体验过、甚至参与过改进的作品。</p>'
      : '';
  const list = '<div class="post-stack">' + (posts.length ? posts.map((post) => postCard(context, post)).join('') :
      '<p class="panel empty">' + (search ? '没有找到相关帖子，试试其他关键词。' : '还没有帖子，来写第一条分享吧。') +
      '</p>') + (preview?.teaser ? teaserCard(preview.teaser) : '') + '</div>';
  const guide = !search && pageNumber === 1 ? eventGuide(stage, extra) : '';
  if (preview) {
    return page(context, '广场预览', heading('现场广场 <span class="tag preview-label">预览模式</span>', escape(phase),
      '<a class="button secondary" href="#unlock">解锁全部</a>') + guide + list + unlockPanel(preview) +
      '<form class="preview-logout" method="post" action="/logout"><button class="subtle">退出登录</button></form>', '/square');
  }
  return page(context, '广场', heading('现场广场', escape(phase),
    '<a class="button" href="/posts/new">写一条分享</a>') + guide +
    '<form class="search" action="/square" method="get" role="search">' +
    '<input name="q" aria-label="搜索帖子" placeholder="搜原帖里的关键词" maxlength="120" value="' +
    escape(search) + '"><button class="secondary">搜索</button></form>' + list +
    '<nav class="pager" aria-label="帖子分页">' +
    (pageNumber > 1 ? '<a href="/square' + query(pageNumber - 1) + '">上一页</a>' : '') +
    (hasMore ? '<a href="/square' + query(pageNumber + 1) + '">下一页</a>' : '') + '</nav>', '/square');
}

const writingPrompts = [
  ['找人讨论一下', '你想和大家聊哪个问题？哪些经历或观点会帮助你想清楚？'],
  ['验证我的想法', '你想解决谁的什么问题？可以请有过类似经历的人聊聊他们是怎么应对的。'],
  ['招募体验者', '让更多人亲身体验你的作品，而不只是晚上听你介绍。写下怎么体验，以及你想听到什么反馈。'],
  ['分享开发进展', '今天做到了哪一步？可以分享一个新发现，或者聊聊现在卡在哪儿。'],
  ['介绍我的作品', '从想法到作品，让关注你的人看到它是如何一步步实现的。可以附上体验链接。'],
];

function writingGuide() {
  return '<div class="writing-guide"><p>你可以尝试：</p><div class="writing-options">' +
    writingPrompts.map(([label, hint]) =>
      '<button class="secondary" type="button" aria-pressed="false" data-writing-prompt="' +
      escape(hint) + '">' + label + '</button>').join('') +
    '</div><p class="fine writing-hint" data-writing-hint aria-live="polite"></p></div>';
}

export function editPost(context, { post, fields, error, stage }) {
  const action = post ? '/posts/' + post.id + '/edit' : '/posts/new';
  const title = post ? '编辑分享' : '今天正在做什么？';
  const description = post ? '' : stage === 'morning'
    ? '分享一个真实需求、一段经历，或者一个想找人聊聊的想法。'
    : '分享开发进展、遇到的问题，或者邀请其他人来体验你的作品……';
  return page(context, title, '<a class="back" href="' + (post ? '/posts/' + post.id : '/square') +
    '">← 返回</a>' + heading(title, description) +
    postForm({ ...post, ...fields, action, error, label: post ? '保存修改' : '发布分享',
      bodyHelp: post ? '' : writingGuide(),
      bodyNote: post ? '' : '<p class="fine muted">越早让别人参与进来，你就越有机会获得真实反馈，也让更多人理解你的作品。</p>',
    }), '/square');
}

function removeForm(action, label) {
  return '<form method="post" action="' + action + '" data-confirm="确定' + label +
    '吗？"><button class="subtle danger">' + label + '</button></form>';
}

export function postDetail(context, { post, comments, error, fields = {}, unlock }) {
  const isAuthor = post.author_id === context.user.id;
  const commentForm = unlock
    ? unlockPanel(unlock, '/posts/' + post.id + '#comments', '解锁后即可发表评论。')
    : '<form method="post" action="/posts/' + post.id + '/comments">' + notice(error) +
      '<label>写评论<textarea name="body" rows="3" required maxlength="1200">' + escape(fields.body) +
      '</textarea></label><button>发表评论</button></form>';
  return page(context, post.title || '帖子详情',
    '<a class="back" href="/square">← 广场</a>' + (unlock ? '<span class="tag preview-label">预览模式</span>' : '') +
    '<article class="panel detail">' +
    '<div class="post-meta"><span>' + authorLabel(post) + '</span>' + siteAuthorBadge(context, post.author_id) + sourceLabel(post.source) +
    '<time>' + time(post.created_at) + '</time></div>' +
    (post.title ? '<h1>' + escape(post.title) + '</h1>' : '') +
    '<div class="post-body">' + richText(post.body) + '</div>' +
    (!isAuthor && post.source === 'participant'
      ? '<p class="fine muted post-guidance">正在做相关方向？不妨找作者当面聊聊，TA 可能就是你的第一位用户。</p>' : '') +
    '<div class="post-actions">' +
    findLink(post.author_id, post.source) +
    (isAuthor ? '<a href="/posts/' + post.id + '/edit">编辑</a>' +
      removeForm('/posts/' + post.id + '/delete', '删除帖子') : '') + '</div></article>' +
    '<section id="comments" class="panel comments"><h2>评论 <span class="muted">' + comments.length + '</span></h2>' +
    (isAuthor && comments.some((comment) => comment.author_id !== context.user.id)
      ? '<p class="notice">有人对你的想法感兴趣。比起继续打字，不如当面交流几分钟。</p>' : '') +
    (comments.length ? comments.map((comment) => '<article class="comment"><div class="post-meta"><span>' +
      escape(comment.username) + '</span>' + siteAuthorBadge(context, comment.author_id) + sourceLabel(comment.kind) +
      '<time>' + time(comment.created_at) +
      '</time></div><p class="post-body">' + richText(comment.body) + '</p><div class="post-actions">' +
      findLink(comment.author_id, comment.kind) +
      (comment.author_id === context.user.id ? removeForm('/comments/' + comment.id + '/delete', '删除评论') : '') +
      '</div></article>').join('') : '<p class="muted">还没有评论。</p>') +
    commentForm + '</section>', '/square');
}

export function insightContent({ result, pending, error }) {
  const errorText = error === 'timeout' ? '模型响应超时' : error === 'format' ? '模型返回格式异常' : '模型服务暂不可用';
  let status = '';
  if (error) status = '<p class="notice">' + errorText +
    (result ? '，当前显示上次成功生成的洞察。' : '，可以先去广场查看原帖。') + '</p>';
  else if (pending) status = '<p class="notice">正在整理新增内容，可以先浏览原帖。</p>';
  if (!result) return status || '<p class="panel empty">暂无洞察，欢迎先去广场分享。</p>';
  const label = result.mode === 'model' ? 'AI 整理' : '关键词整理';
  return status + '<p class="insight-stamp">' + label + ' · ' + time(result.generatedAt) + '</p>' +
    (result.themes.length ? '<div class="post-stack">' + result.themes.map((theme) =>
      '<article class="panel insight"><h2>' + escape(theme.title) + '</h2><p>' +
      escape(theme.summary) + '</p>' +
      (theme.scene ? '<p><strong>常见场景</strong> ' + escape(theme.scene) + '</p>' : '') +
      (theme.viewpoints ? '<p><strong>不同观点</strong> ' + escape(theme.viewpoints) + '</p>' : '') +
      '<div class="evidence"><h3>相关原帖</h3><p class="muted">' + theme.people + ' 位现场作者 · ' +
      theme.fieldCount + ' 篇现场投稿 · ' + theme.seedCount + ' 条调研种子</p><ul>' +
      theme.posts.map((post) => '<li><a href="/posts/' + post.id + '">' + postTitle(post) + '</a>' +
        sourceLabel(post.source) + '</li>').join('') + '</ul></div></article>').join('') +
      '</div>' : '<p class="panel empty">还没有可整理的投稿。</p>');
}

export function insights(context, state) {
  return page(context, 'AI 洞察', heading('AI 洞察', '从分享中看看大家在关心什么，点进原帖了解完整背景。') +
    '<section id="insight-content" data-refresh="/insights/content">' + insightContent(state) + '</section>', '/insights');
}

function deskMap(map, selected, editable, markers = new Map(), search = '') {
  if (!map.rows.length) return '<p class="muted">会场地图尚未配置，可以填写文字位置说明。</p>';
  const tiles = map.rows.map((row) => '<div class="map-row">' + row.map((desk) => {
    if (!desk) return '<span class="aisle" aria-hidden="true"></span>';
    const label = escape(desk.label);
    const shape = desk.shape === 'round' ? ' map-round' : desk.shape === 'slanted' ? ' map-slanted' : '';
    if (editable) return '<label class="map-choice' + shape + '"><input type="radio" name="desk" value="' +
      escape(desk.id) + '"' + (selected === desk.id ? ' checked' : '') + '><span>' + label + '</span></label>';
    const count = markers.get(desk.id) || 0;
    const active = selected === desk.id;
    const classes = 'map-cell' + shape + (active ? ' occupied' : '');
    if (count) {
      const query = escape(new URLSearchParams({ q: search, desk: desk.id }).toString());
      return '<a class="' + classes + '" href="/people?' + query + '#members">' +
        label + '<span class="map-count">' + count + ' 人</span></a>';
    }
    return '<div class="' + classes + '">' + label + '</div>';
  }).join('') + '</div>').join('');
  return '<div class="map"><p class="map-name">' + escape(map.name) + '</p>' +
    (map.note ? '<p class="map-note">' + escape(map.note) + '</p>' : '') + tiles + '</div>';
}

function personDetails(person, locationOpen, desks) {
  if (!locationOpen) return '<p class="muted">活动位置展示已关闭。</p>';
  if (!person.location_visible) return '<p class="muted">对方尚未分享位置。</p>';
  const desk = desks.find(({ id }) => id === person.desk)?.label;
  return '<p class="availability ' + escape(person.availability) + '">' +
    statusLabels[person.availability] + '</p>' +
    (!desk && !person.location ? '<p class="muted">对方尚未分享位置。</p>' : '') +
    (desk ? '<p><strong>' + escape(desk) + '</strong></p>' : '') +
    (person.location ? '<p>' + escape(person.location) + '</p>' : '') +
    (person.location_updated_at ? '<p class="muted">本人更新于 ' + time(person.location_updated_at) + '</p>' : '');
}

export function people(context, { event, locationOpen, people, search, person, authorPosts, desk }) {
  const desks = event.map.rows.flat().filter(Boolean);
  if (person) {
    const canSeeDesk = locationOpen && person.location_visible && desks.some(({ id }) => id === person.desk);
    return page(context, '找 ' + person.username, '<a class="back" href="/people">← 找人</a>' +
      heading('找 ' + escape(person.username) + siteAuthorBadge(context, person.id, false), '到桌边后，可以用姓名牌确认。') +
      '<section class="panel person">' + personDetails(person, locationOpen, desks) +
      (locationOpen && person.location_visible && person.availability === 'busy' ?
        '<p class="notice">对方现在可能在忙，晚一点再去找 TA 吧。</p>' : '') +
      (canSeeDesk ? deskMap(event.map, person.desk, false) : '') + '</section>' +
      (authorPosts ? '<section class="author-posts"><h2>作者的帖子</h2>' +
        (authorPosts.length ? '<div class="post-stack">' + authorPosts.map((post) => postCard(context, post)).join('') + '</div>'
          : '<p class="panel empty">暂无公开帖子。</p>') + '</section>' : ''), '/people');
  }
  const markers = new Map();
  if (locationOpen) for (const member of people) {
    if (member.location_visible && member.desk) markers.set(member.desk, (markers.get(member.desk) || 0) + 1);
  }
  const members = desk ? people.filter((member) => member.location_visible && member.desk === desk) : people;
  const deskLabel = desks.find(({ id }) => id === desk)?.label;
  return page(context, '找人', heading('会场找人', '按姓名牌上的名字找人，也可以点地图上有人的桌位。',
    '<a class="button secondary" href="/me#location">设置我的位置</a>') +
    '<form class="search" role="search"><input name="q" aria-label="搜索会场成员" maxlength="120" ' +
    'placeholder="输入姓名牌上的名字或桌位" value="' + escape(search) + '">' +
    '<button class="secondary">搜索</button></form>' +
    (locationOpen ? '<section class="panel person">' + deskMap(event.map, desk, false, markers, search) + '</section>' :
      '<p class="notice">活动位置展示已关闭。</p>') +
    '<section id="members">' + (deskLabel ? heading(escape(deskLabel), '', '<a href="/people#members">查看所有成员</a>') : '') +
    '<ul class="people-list">' + (members.length ? members.map((member) => '<li class="panel person"><h2><a href="/people/' +
      member.id + '">' + escape(member.username) + '</a>' + siteAuthorBadge(context, member.id) +
      '</h2>' +
      personDetails(member, locationOpen, desks) + '</li>').join('') : '<li class="panel empty">没有找到会场成员。</li>') +
    '</ul></section>', '/people');
}

export function me(context, { event, locationOpen, posts, comments, error, fields }) {
  const user = { ...context.user, ...fields };
  const desk = event.map.rows.flat().some((item) => item?.id === user.desk) ? user.desk : '';
  return page(context, '我的', heading(escape(context.user.username) + siteAuthorBadge(context, context.user.id),
    '已解锁广场与 AI 洞察') +
    '<section class="panel profile" id="location"><h2>会场位置</h2>' +
    '<p class="muted">在地图上点你所在的桌，也可以只填写文字位置。开启公开后，其他已解锁成员可以查看。</p>' +
    (!locationOpen ? '<p class="notice">活动位置展示已关闭。</p>' : '') +
    '<form method="post" action="/me">' + notice(error) +
    (event.map.rows.length ? '<fieldset><legend>标记桌位</legend>' + deskMap(event.map, desk, true) +
      '<label class="check"><input type="radio" name="desk" value=""' + (!desk ? ' checked' : '') +
      '> 未选择</label></fieldset>' : '') +
    '<label>位置补充说明<input name="location" maxlength="120" value="' + escape(user.location) +
    '" placeholder="例如：靠过道的一侧"></label>' +
    '<label>交流状态<select name="availability">' +
    Object.entries(statusLabels).map(([value, label]) => '<option value="' + value + '"' +
      (user.availability === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>' +
    '<label class="check"><input type="checkbox" name="location_visible"' +
    (user.location_visible && locationOpen ? ' checked' : '') + (locationOpen ? '' : ' disabled') +
    '><span>向活动成员公开位置和交流状态</span></label>' +
    '<div class="form-footer"><button>保存设置</button>' +
    '<button class="subtle danger" type="submit" formaction="/me/clear" data-confirm-button="确定清除位置资料吗？">清除位置资料</button></div>' +
    '</form></section><section class="panel profile"><h2>我的帖子</h2>' +
    (posts.length ? '<ul class="plain-list">' + posts.map((post) => '<li>' +
      (post.hidden ? '<span>' + postTitle(post) + ' <small>已隐藏</small></span>' +
        removeForm('/posts/' + post.id + '/delete', '删除帖子')
        : '<a href="/posts/' + post.id + '">' + postTitle(post) + '</a><span class="muted">' +
          time(post.created_at) + '</span>') + '</li>').join('') + '</ul>'
      : '<p class="muted">暂无帖子。</p>') + '<h2>我的评论</h2>' +
    (comments.length ? '<ul class="plain-list">' + comments.map((comment) =>
      '<li>' + (comment.hidden || comment.post_hidden ? '<span>' + escape(brief(comment.body, 42)) +
        ' <small>已隐藏</small></span>' : '<a href="/posts/' + comment.post_id + '#comments">' +
        escape(brief(comment.body, 42)) + '</a>') +
      removeForm('/comments/' + comment.id + '/delete?from=me', '删除评论') + '</li>').join('') + '</ul>'
      : '<p class="muted">暂无评论。</p>') + '</section>' +
    '<section class="panel profile"><h2>使用说明与隐私</h2><p>' + privacy(context) + '</p>' +
    '<form method="post" action="/logout"><button class="secondary">退出登录</button></form></section>', '/me');
}

export function problem(context, title, message) {
  return page(context, title, heading(escape(title), escape(message)) + '<a class="button secondary" href="/">返回首页</a>');
}
