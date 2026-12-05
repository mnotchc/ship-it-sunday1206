import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { backup } from 'node:sqlite';
import { openStore, eventSettings, importSeeds, visiblePost } from './storage.mjs';

const [command, first, second, third] = process.argv.slice(2);
const dbPath = process.env.DATABASE_PATH || './data/encounter.sqlite';
const store = command ? openStore(dbPath) : null;
const print = (value) => console.log(JSON.stringify(value, null, 2));
const bodyFields = 'p.id, p.author_id, p.seed_key, p.title, p.body, p.created_at, p.updated_at';
const commentFields = 'c.id, c.post_id, c.author_id, c.body, c.created_at, c.updated_at';

function id(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('请输入有效的数字 ID。');
  return number;
}

function stats() {
  return store.get(`SELECT
    (SELECT count(*) FROM users WHERE kind = 'participant') AS participants,
    (SELECT count(*) FROM users WHERE kind = 'participant' AND unlocked_at IS NOT NULL) AS unlocked,
    (SELECT count(*) FROM posts p JOIN users u ON u.id = p.author_id
        WHERE u.kind = 'participant' AND u.suspended = 0) AS participant_posts,
    (SELECT count(*) FROM comments c JOIN users cu ON cu.id = c.author_id
        JOIN posts p ON p.id = c.post_id LEFT JOIN users u ON u.id = p.author_id
        WHERE cu.kind = 'participant' AND cu.suspended = 0 AND ${visiblePost}
        AND (p.author_id IS NULL OR u.kind = 'participant')) AS participant_comments,
    (SELECT count(*) FROM posts WHERE author_id IS NULL) AS seeds,
    (SELECT count(*) FROM users WHERE kind = 'test') AS test_accounts`);
}

function saveConfig(config) {
  store.run('UPDATE event_settings SET config = ? WHERE id = 1', JSON.stringify(config));
}

function validateConfig(config) {
  const map = config?.map;
  if (!config || typeof config.phase !== 'string' || !config.phase.trim() || config.phase.length > 60 ||
      typeof config.locationEnabled !== 'boolean' || typeof config.locationEndsAt !== 'string' ||
      (config.locationEndsAt && (!/(Z|[+-]\d{2}:\d{2})$/.test(config.locationEndsAt) ||
        !Number.isFinite(Date.parse(config.locationEndsAt)))) ||
      !map || typeof map.name !== 'string' || map.name.length > 60 ||
      !Array.isArray(map.rows) || map.rows.length > 16) {
    throw new Error('活动配置不符合格式，请参照 config/event.example.json。');
  }
  const deskIds = new Set();
  for (const row of map.rows) {
    if (!Array.isArray(row) || !row.length || row.length > 10) throw new Error('每行须有 1–10 格。');
    for (const desk of row) {
      if (desk === null) continue;
      if (!desk || typeof desk.id !== 'string' || !/^[A-Za-z0-9_-]{1,24}$/.test(desk.id) ||
          typeof desk.label !== 'string' || !desk.label.trim() || desk.label.length > 40 || deskIds.has(desk.id)) {
        throw new Error('桌位 ID 须唯一，并填写有效的桌位名称。');
      }
      deskIds.add(desk.id);
    }
  }
}

function changeAccount(action, userId) {
  store.transaction(() => {
    const record = store.get('SELECT id FROM users WHERE id = ?', userId);
    if (!record) throw new Error('没有找到该账号。');
    if (action === 'test') store.run("UPDATE users SET kind = 'test' WHERE id = ?", userId);
    else store.run('UPDATE users SET suspended = ? WHERE id = ?', action === 'suspend' ? 1 : 0, userId);
    if (action === 'suspend') store.run('DELETE FROM sessions WHERE user_id = ?', userId);
    store.changed(true);
  });
}

async function main() {
  switch (command) {
    case 'users':
      return print(store.all('SELECT id, username, kind, created_at, unlocked_at, suspended FROM users ORDER BY id'));
    case 'posts':
      return print(store.all('SELECT ' + bodyFields + ' FROM posts p ORDER BY p.id DESC'));
    case 'comments':
      return print(store.all('SELECT ' + commentFields + ' FROM comments c ORDER BY c.id DESC'));
    case 'stats':
      return print(stats());
    case 'seed':
      if (first === '--replace') return print({ changed: importSeeds(store, true) });
      return print({ imported: importSeeds(store) });
    case 'seed-add':
    case 'seed-edit': {
      const editing = command === 'seed-edit';
      const title = (editing ? second : first)?.trim();
      const file = editing ? third : second;
      const body = file ? readFileSync(file, 'utf8').trim() : '';
      if (!title || title.length > 100 || !body || body.length > 4000) throw new Error('请填写标题和正文文件。');
      const result = store.transaction(() => {
        const now = Date.now();
        const result = editing
          ? store.run('UPDATE posts SET title = ?, body = ?, updated_at = ? WHERE id = ? AND author_id IS NULL',
            title, body, now, id(first))
          : store.run('INSERT INTO posts (title, body, created_at, updated_at) VALUES (?, ?, ?, ?)', title, body, now, now);
        if (!result.changes) throw new Error('没有找到该种子内容。');
        store.changed(editing);
        return editing ? id(first) : result.lastInsertRowid;
      });
      return print({ id: result });
    }
    case 'remove-post':
    case 'remove-comment': {
      const table = command === 'remove-post' ? 'posts' : 'comments';
      return print(store.transaction(() => {
        const { changes } = store.run('DELETE FROM ' + table + ' WHERE id = ?', id(first));
        if (changes) store.changed(true);
        return { removed: changes };
      }));
    }
    case 'suspend':
    case 'restore':
    case 'test':
      changeAccount(command, id(first));
      return print({ updated: id(first) });
    case 'config': {
      if (!first) return print(eventSettings(store));
      const config = JSON.parse(readFileSync(first, 'utf8'));
      validateConfig(config);
      saveConfig(config);
      return print({ updated: true });
    }
    case 'refresh-insights':
      store.run('UPDATE analysis SET revision = revision + 1, retry_at = 0 WHERE id = 1');
      return print({ queued: true });
    case 'export':
      return print(store.transaction(() => ({
        stats: stats(),
        posts: store.all('SELECT ' + bodyFields + ' FROM posts p LEFT JOIN users u ON p.author_id = u.id ' +
          'WHERE p.author_id IS NULL OR (u.kind = ? AND u.suspended = 0) ORDER BY p.id', 'participant'),
        comments: store.all('SELECT ' + commentFields + ' FROM comments c JOIN posts p ON p.id = c.post_id ' +
          'JOIN users cu ON c.author_id = cu.id LEFT JOIN users u ON p.author_id = u.id ' +
          'WHERE cu.kind = ? AND cu.suspended = 0 AND (p.author_id IS NULL OR (u.kind = ? AND u.suspended = 0)) ' +
          'ORDER BY c.id', 'participant', 'participant'),
      })));
    case 'backup': {
      if (!first) throw new Error('请指定备份文件路径。');
      const target = resolve(first);
      if (existsSync(target)) throw new Error('备份文件已存在，请更换路径。');
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      await backup(store.db, target);
      return print({ backup: target });
    }
    case 'close-locations':
      store.transaction(() => {
        saveConfig({ ...eventSettings(store), locationEnabled: false });
        store.run("UPDATE users SET badge = '', location = '', desk = '', availability = '', location_visible = 0, " +
          'location_updated_at = NULL');
      });
      return print({ closed: true });
    case 'purge':
      if (first !== '--confirm') throw new Error('清理将删除全部注册、会话和现场内容。确认后使用 purge --confirm。');
      store.transaction(() => {
        store.run('DELETE FROM users');
        store.run('UPDATE analysis SET snapshot = NULL, error = NULL WHERE id = 1');
        store.changed(true);
      });
      return print({ purged: true });
    default:
      console.log('命令：users | posts | comments | stats | seed [--replace] | seed-add <标题> <文件> | ' +
        'seed-edit <ID> <标题> <文件> | remove-post <ID> | remove-comment <ID> | suspend <ID> | restore <ID> | ' +
        'test <ID> | config [文件] | refresh-insights | export | backup <文件> | close-locations | purge --confirm');
      if (command) process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  store?.db.close();
}
