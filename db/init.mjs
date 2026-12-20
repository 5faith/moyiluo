// SQLite 数据层：建库、从 json 导入题目与判题用例
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_DB = path.join(ROOT, 'data', 'app.db');
const DATA_FILE = path.join(ROOT, 'moyiluo-187.json');
const PACK_FILE = path.join(ROOT, 'testcases.json');
const SCHEMA_FILE = path.join(ROOT, 'db', 'schema.sql');
const SEED_FILE = path.join(ROOT, 'db', 'seed.sql');

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    if (fallback === null) throw new Error('读取失败：' + file);
    return fallback;
  }
}

function importRows(db, data, pack) {
  const insColl = db.prepare('INSERT INTO collections(id, title, subtitle, sort) VALUES(?, ?, ?, ?)');
  const insGroup = db.prepare('INSERT INTO groups(id, collection_id, title, description, sort) VALUES(?, ?, ?, ?, ?)');
  const insQuestion = db.prepare(`INSERT INTO questions(
    id, collection_id, group_id, sort, title, tags, score, difficulty, time_limit, memory_limit,
    topic, description, input, output, method, starter_code, source, source_url, images, review
  ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insExample = db.prepare('INSERT INTO examples(question_id, sort, input, expected_output, explanation) VALUES(?, ?, ?, ?, ?)');
  const insProblem = db.prepare('INSERT INTO problems(question_id, mode, signature, name, ret, params, skipped, reason) VALUES(?, ?, ?, ?, ?, ?, ?, ?)');
  const insCase = db.prepare('INSERT INTO testcases(question_id, idx, input, args, expected, expected_text) VALUES(?, ?, ?, ?, ?, ?)');

  db.exec('DELETE FROM testcases; DELETE FROM problems; DELETE FROM solutions; DELETE FROM examples; DELETE FROM questions; DELETE FROM groups; DELETE FROM collections;');

  let questionCount = 0;
  data.collections.forEach((c, ci) => {
    insColl.run(c.id, c.title, c.subtitle || null, ci);
    c.groups.forEach((g, gi) => {
      insGroup.run(g.id, c.id, g.title, g.desc || null, gi);
      g.questions.forEach((q, qi) => {
        insQuestion.run(
          q.id, c.id, g.id, qi,
          q.title || '',
          JSON.stringify(q.tags || []),
          q.score ?? null,
          q.difficulty || null,
          q.timeLimit || null,
          q.memoryLimit || null,
          q.topic || null,
          q.description || null,
          q.input || null,
          q.output || null,
          q.method || null,
          q.starterCode || null,
          q.source || null,
          q.sourceUrl || null,
          JSON.stringify(q.images || []),
          q.review || null
        );
        (q.examples || []).forEach((e, ei) => {
          insExample.run(q.id, ei, e.input ?? null, e.expectedOutput ?? null, e.explanation ?? null);
        });
        questionCount++;
      });
    });
  });

  let caseCount = 0;
  for (const [qid, p] of Object.entries(pack.problems || {})) {
    insProblem.run(qid, p.mode, p.signature || null, p.name || null, p.ret || null, JSON.stringify(p.params || []), p.skipped || 0, p.reason || null);
    (p.cases || []).forEach((c, i) => {
      insCase.run(qid, i + 1, c.input ?? null, Array.isArray(c.args) ? JSON.stringify(c.args) : null, c.expected ?? null, c.expectedText ?? null);
      caseCount++;
    });
  }

  return { questionCount, caseCount };
}

export function initDatabase(dbPath = DEFAULT_DB) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(fs.readFileSync(SCHEMA_FILE, 'utf8'));

  // 优先从 SQL 种子库导入；没有种子时退回 json
  if (fs.existsSync(SEED_FILE)) {
    try {
      db.exec(fs.readFileSync(SEED_FILE, 'utf8'));
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      db.close();
      throw err;
    }
    const questionCount = db.prepare('SELECT COUNT(*) AS n FROM questions').get().n;
    const caseCount = db.prepare('SELECT COUNT(*) AS n FROM testcases').get().n;
    return { db, questionCount, caseCount };
  }

  const data = readJson(DATA_FILE);
  const pack = readJson(PACK_FILE, { problems: {} });
  db.exec('BEGIN');
  try {
    const counts = importRows(db, data, pack);
    db.exec('COMMIT');
    return { db, ...counts };
  } catch (err) {
    db.exec('ROLLBACK');
    db.close();
    throw err;
  }
}

export function openDatabase(dbPath = DEFAULT_DB) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  if (!fs.existsSync(dbPath)) return initDatabase(dbPath).db;
  const db = new DatabaseSync(dbPath);
  const hasTable = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'questions'").get();
  if (!hasTable) {
    db.close();
    return initDatabase(dbPath).db;
  }
  // 建表语句都是 IF NOT EXISTS，老库打开时补齐后加的表（如 drafts）
  db.exec(fs.readFileSync(SCHEMA_FILE, 'utf8'));
  return db;
}
