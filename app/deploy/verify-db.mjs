import { DatabaseSync } from 'node:sqlite';

const [current, snapshot] = process.argv.slice(2);
const db = new DatabaseSync(current, { readOnly: true });
try {
  db.prepare('ATTACH DATABASE ? AS baseline').run(snapshot);
  const summary = [];
  for (const [table, label] of [['users', '账号'], ['posts', '帖子'], ['comments', '评论']]) {
    const { total, missing } = db.prepare(`SELECT count(*) AS total,
      count(*) FILTER (WHERE now.id IS NULL) AS missing
      FROM baseline.${table} previous LEFT JOIN main.${table} now ON now.id = previous.id`).get();
    if (missing) throw new Error(`备份中的${label}有 ${missing} 条未在当前数据库找到。`);
    summary.push(`${total} 条${label}`);
  }
  console.log('备份中的记录已保留：' + summary.join('、') + '。');
} finally {
  db.close();
}
