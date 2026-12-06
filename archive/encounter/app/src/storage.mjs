import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import eventDefaults from '../config/event.example.json' with { type: 'json' };
import { seeds, seedOrder } from './seeds.mjs';

export function databasePath(local, env = process.env) {
  return local ? env.LOCAL_DATABASE_PATH || './data/demo.sqlite' : env.DATABASE_PATH || './data/encounter.sqlite';
}

export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON');
  const store = {
    db,
    get: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
    run: (sql, ...args) => db.prepare(sql).run(...args),
    transaction(action) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = action();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    changed(invalidate = false) {
      db.exec(invalidate
        ? 'UPDATE analysis SET revision = revision + 1, invalidated = revision + 1, retry_at = 0 WHERE id = 1'
        : 'UPDATE analysis SET revision = revision + 1 WHERE id = 1');
    },
  };
  if (store.get('PRAGMA user_version').user_version === 0) {
    store.transaction(() => {
      if (store.get('PRAGMA user_version').user_version !== 0) return;
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL,
          username_key TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'participant' CHECK (kind IN ('participant', 'test')),
          created_at INTEGER NOT NULL,
          unlocked_at INTEGER,
          suspended INTEGER NOT NULL DEFAULT 0,
          badge TEXT NOT NULL DEFAULT '',
          location TEXT NOT NULL DEFAULT '',
          desk TEXT NOT NULL DEFAULT '',
          availability TEXT NOT NULL DEFAULT '',
          location_visible INTEGER NOT NULL DEFAULT 0,
          location_updated_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS posts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          author_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          seed_key TEXT UNIQUE,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS comments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
          author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id, id);
        CREATE TABLE IF NOT EXISTS event_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          config TEXT NOT NULL DEFAULT '{}'
        );
        CREATE TABLE IF NOT EXISTS analysis (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          revision INTEGER NOT NULL DEFAULT 0,
          invalidated INTEGER NOT NULL DEFAULT 0,
          completed INTEGER NOT NULL DEFAULT -1,
          snapshot TEXT,
          error TEXT,
          retry_at INTEGER NOT NULL DEFAULT 0,
          lease_owner TEXT,
          lease_until INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO event_settings (id) VALUES (1);
        INSERT OR IGNORE INTO analysis (id) VALUES (1);
        PRAGMA user_version = 1;
      `);
    });
  }
  if (store.get('PRAGMA user_version').user_version === 1) {
    store.transaction(() => {
      if (store.get('PRAGMA user_version').user_version !== 1) return;
      db.exec(`
        ALTER TABLE posts ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE comments ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE event_settings ADD COLUMN seeds_initialized INTEGER NOT NULL DEFAULT 0;
        UPDATE event_settings SET seeds_initialized = 1 WHERE EXISTS (SELECT 1 FROM posts WHERE seed_key IS NOT NULL);
        CREATE TABLE admin_account (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          username TEXT NOT NULL,
          username_key TEXT NOT NULL,
          password_hash TEXT NOT NULL
        );
        CREATE TABLE admin_sessions (
          token_hash TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL
        );
        CREATE TABLE admin_actions (
          id INTEGER PRIMARY KEY,
          username TEXT NOT NULL,
          action TEXT NOT NULL,
          target_id INTEGER,
          created_at INTEGER NOT NULL
        );
        PRAGMA user_version = 2;
      `);
    });
  }
  if (store.get('PRAGMA user_version').user_version === 2) {
    store.transaction(() => {
      if (store.get('PRAGMA user_version').user_version !== 2) return;
      db.exec(`
        CREATE TABLE registration_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          invite_code TEXT NOT NULL DEFAULT 'shipit001',
          paused INTEGER NOT NULL DEFAULT 0,
          account_limit INTEGER NOT NULL DEFAULT 130 CHECK (account_limit > 0),
          registered_count INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO registration_settings (id, registered_count) SELECT 1, COUNT(*) FROM users;
        PRAGMA user_version = 3;
      `);
    });
  }
  if (store.get('PRAGMA user_version').user_version === 3) {
    store.transaction(() => {
      if (store.get('PRAGMA user_version').user_version !== 3) return;
      db.exec(`
        ALTER TABLE event_settings ADD COLUMN site_author_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
        PRAGMA user_version = 4;
      `);
    });
  }
  if (store.get('PRAGMA user_version').user_version === 4) {
    store.transaction(() => {
      if (store.get('PRAGMA user_version').user_version !== 4) return;
      db.exec(`
        ALTER TABLE users ADD COLUMN counts_toward_registration INTEGER NOT NULL DEFAULT 1;
        CREATE TRIGGER count_new_registration AFTER INSERT ON users
          WHEN NEW.counts_toward_registration = 1
        BEGIN
          UPDATE registration_settings SET registered_count = registered_count + 1 WHERE id = 1;
        END;
        PRAGMA user_version = 5;
      `);
    });
  }
  return store;
}

export const postFields = `p.*, u.username, COALESCE(u.kind, 'seed') AS source,
  (SELECT COUNT(*) FROM comments c JOIN users cu ON c.author_id = cu.id
    WHERE c.post_id = p.id AND c.hidden = 0 AND cu.suspended = 0 AND cu.kind = 'participant') AS comment_count`;
export const visiblePost = "p.hidden = 0 AND (p.author_id IS NULL OR (u.suspended = 0 AND u.kind = 'participant'))";

export function registrationSettings(store) {
  return store.get('SELECT invite_code, paused, account_limit, registered_count FROM registration_settings WHERE id = 1');
}

export function siteAuthorId(store) {
  return store.get('SELECT site_author_id FROM event_settings WHERE id = 1').site_author_id;
}

const guidanceTimes = {
  morning: '2026-12-06T09:30:00+08:00',
  build: '2026-12-06T12:00:00+08:00',
  tryout: '2026-12-06T15:00:00+08:00',
  beforeDemo: '2026-12-06T18:00:00+08:00',
  demo: '2026-12-06T19:00:00+08:00',
};

export function eventSettings(store) {
  return {
    phase: '活动交流',
    locationEnabled: true,
    locationEndsAt: '',
    map: eventDefaults.map,
    ...JSON.parse(store.get('SELECT config FROM event_settings WHERE id = 1').config),
  };
}

export function guidanceStage(event, now = Date.now()) {
  const times = { ...guidanceTimes, ...event.guidanceTimes };
  if (now >= Date.parse(times.demo)) return '';
  return Object.keys(guidanceTimes).findLast((stage) => now >= Date.parse(times[stage])) || '';
}

export function locationsOpen(event) {
  return event.locationEnabled && (!event.locationEndsAt || Date.now() < Date.parse(event.locationEndsAt));
}

export function importSeeds(store, replace = false) {
  return store.transaction(() => {
    let count = 0;
    const now = Date.now();
    const { newest } = store.get('SELECT MAX(created_at) AS newest FROM posts WHERE seed_key IS NOT NULL');
    for (const [position, number] of seedOrder.entries()) {
      const [title, body] = seeds[number - 1];
      const publishedAt = (newest ?? now) - position * 60_000;
      count += store.run(`INSERT INTO posts (seed_key, title, body, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(seed_key) DO UPDATE SET title = excluded.title, body = excluded.body,
          created_at = excluded.created_at, updated_at = excluded.updated_at
        WHERE ? AND (posts.title <> excluded.title OR posts.body <> excluded.body OR posts.created_at <> excluded.created_at)`,
      `prd-${number}`, title, body, publishedAt, now, Number(replace)).changes;
    }
    if (count) store.changed(replace);
    return count;
  });
}
