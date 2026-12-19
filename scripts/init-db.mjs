// CLI：重建 SQLite 数据库（会删除旧的 data/app.db）
import fs from 'node:fs';
import { DEFAULT_DB, initDatabase } from '../db/init.mjs';

for (const suffix of ['', '-wal', '-shm', '-journal']) {
  const file = DEFAULT_DB + suffix;
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
}

const { db, questionCount, caseCount } = initDatabase(DEFAULT_DB);
const collections = db.prepare('SELECT COUNT(*) AS n FROM collections').get().n;
const funcs = db.prepare("SELECT COUNT(*) AS n FROM problems WHERE mode = 'func'").get().n;
db.close();

console.log(`数据库已重建：${DEFAULT_DB}`);
console.log(`  题型 ${collections} 个 · 题目 ${questionCount} 道 · 用例 ${caseCount} 个 · 函数模式 ${funcs} 道`);
