// CLI：把当前数据库导出为 db/seed.sql
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, DEFAULT_DB } from '../db/init.mjs';
import { writeSeed } from '../db/dump.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED_FILE = path.join(ROOT, 'db', 'seed.sql');

const db = openDatabase(DEFAULT_DB);
const bytes = writeSeed(db, SEED_FILE);
const counts = {
  questions: db.prepare('SELECT COUNT(*) AS n FROM questions').get().n,
  examples: db.prepare('SELECT COUNT(*) AS n FROM examples').get().n,
  cases: db.prepare('SELECT COUNT(*) AS n FROM testcases').get().n,
  func: db.prepare("SELECT COUNT(*) AS n FROM problems WHERE mode = 'func'").get().n,
  solutions: db.prepare('SELECT COUNT(*) AS n FROM solutions').get().n
};
db.close();

console.log(`已导出 ${path.relative(ROOT, SEED_FILE)}（${(bytes / 1024 / 1024).toFixed(2)} MB）`);
console.log(`  题目 ${counts.questions} 道 · 示例 ${counts.examples} 个 · 用例 ${counts.cases} 个 · 函数模式 ${counts.func} 道 · 题解 ${counts.solutions} 条`);
