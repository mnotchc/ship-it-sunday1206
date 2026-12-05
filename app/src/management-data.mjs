import { visiblePost } from './storage.mjs';

export const postExportFields = 'p.id, p.author_id, p.seed_key, p.title, p.body, p.created_at, p.updated_at';
export const commentExportFields = 'c.id, c.post_id, c.author_id, c.body, c.created_at, c.updated_at';

export function stats(store) {
  return store.get(`SELECT
    (SELECT count(*) FROM users WHERE kind = 'participant') AS participants,
    (SELECT count(*) FROM users WHERE kind = 'participant' AND unlocked_at IS NOT NULL) AS unlocked,
    (SELECT count(*) FROM posts p JOIN users u ON u.id = p.author_id
        WHERE u.kind = 'participant' AND ${visiblePost}) AS participant_posts,
    (SELECT count(*) FROM comments c JOIN users cu ON cu.id = c.author_id
        JOIN posts p ON p.id = c.post_id LEFT JOIN users u ON u.id = p.author_id
        WHERE c.hidden = 0 AND cu.kind = 'participant' AND cu.suspended = 0 AND ${visiblePost}
        AND (p.author_id IS NULL OR u.kind = 'participant')) AS participant_comments,
    (SELECT count(*) FROM posts WHERE author_id IS NULL AND hidden = 0) AS seeds,
    (SELECT count(*) FROM users WHERE kind = 'test') AS test_accounts`);
}

export function exportData(store) {
  return store.transaction(() => ({
    stats: stats(store),
    posts: store.all('SELECT ' + postExportFields + ' FROM posts p LEFT JOIN users u ON p.author_id = u.id ' +
      'WHERE ' + visiblePost + ' AND (p.author_id IS NULL OR u.kind = ?) ORDER BY p.id', 'participant'),
    comments: store.all('SELECT ' + commentExportFields + ' FROM comments c JOIN posts p ON p.id = c.post_id ' +
      'JOIN users cu ON c.author_id = cu.id LEFT JOIN users u ON p.author_id = u.id ' +
      'WHERE c.hidden = 0 AND cu.kind = ? AND cu.suspended = 0 AND ' + visiblePost +
      ' AND (p.author_id IS NULL OR u.kind = ?) ORDER BY c.id', 'participant', 'participant'),
  }));
}
