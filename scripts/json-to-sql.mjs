// 把爬虫 JSON（题目 + 判题用例）导出为 db/seed.sql
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILE = path.join(ROOT, 'moyiluo-187.json');
const PACK_FILE = path.join(ROOT, 'testcases.json');
const SEED_FILE = path.join(ROOT, 'db', 'seed.sql');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (fallback !== undefined) return fallback;
    throw err;
  }
}

const data = readJson(DATA_FILE);
const pack = readJson(PACK_FILE, { problems: {} });

const q = v => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};

const body = [
  '-- 由 scripts/json-to-sql.mjs 生成，请勿手工修改',
  'DELETE FROM testcases;',
  'DELETE FROM problems;',
  'DELETE FROM solutions;',
  'DELETE FROM examples;',
  'DELETE FROM questions;',
  'DELETE FROM groups;',
  'DELETE FROM collections;',
  ''
];

let questionCount = 0;
let exampleCount = 0;
data.collections.forEach((c, ci) => {
  body.push(`INSERT INTO collections(id, title, subtitle, sort) VALUES(${q(c.id)}, ${q(c.title)}, ${q(c.subtitle)}, ${ci});`);
  c.groups.forEach((g, gi) => {
    body.push(`INSERT INTO groups(id, collection_id, title, description, sort) VALUES(${q(g.id)}, ${q(c.id)}, ${q(g.title)}, ${q(g.desc)}, ${gi});`);
    g.questions.forEach((item, qi) => {
      body.push(
        'INSERT INTO questions(' +
        'id, collection_id, group_id, sort, title, tags, score, difficulty, time_limit, memory_limit, ' +
        'topic, description, input, output, method, starter_code, source, source_url, images, review' +
        `) VALUES(${q(item.id)}, ${q(c.id)}, ${q(g.id)}, ${qi}, ${q(item.title)}, ${q(JSON.stringify(item.tags || []))}, ` +
        `${q(item.score ?? null)}, ${q(item.difficulty ?? null)}, ${q(item.timeLimit ?? null)}, ${q(item.memoryLimit ?? null)}, ` +
        `${q(item.topic ?? null)}, ${q(item.description ?? null)}, ${q(item.input ?? null)}, ${q(item.output ?? null)}, ` +
        `${q(item.method ?? null)}, ${q(item.starterCode ?? null)}, ${q(item.source ?? null)}, ${q(item.sourceUrl ?? null)}, ` +
        `${q(JSON.stringify(item.images || []))}, ${q(item.review ?? null)});`
      );
      (item.examples || []).forEach((e, ei) => {
        body.push(`INSERT INTO examples(question_id, sort, input, expected_output, explanation) VALUES(${q(item.id)}, ${ei}, ${q(e.input ?? null)}, ${q(e.expectedOutput ?? null)}, ${q(e.explanation ?? null)});`);
        exampleCount++;
      });
      questionCount++;
    });
  });
});

let caseCount = 0;
for (const [qid, p] of Object.entries(pack.problems || {})) {
  body.push(`INSERT INTO problems(question_id, mode, signature, name, ret, params, skipped, reason) VALUES(${q(qid)}, ${q(p.mode)}, ${q(p.signature ?? null)}, ${q(p.name ?? null)}, ${q(p.ret ?? null)}, ${q(JSON.stringify(p.params || []))}, ${p.skipped || 0}, ${q(p.reason ?? null)});`);
  (p.cases || []).forEach((c, i) => {
    body.push(`INSERT INTO testcases(question_id, idx, input, args, expected, expected_text) VALUES(${q(qid)}, ${i + 1}, ${q(c.input ?? null)}, ${q(Array.isArray(c.args) ? JSON.stringify(c.args) : null)}, ${q(c.expected ?? null)}, ${q(c.expectedText ?? null)});`);
    caseCount++;
  });
}

const sql = ['BEGIN;', ...body, 'COMMIT;'].join('\n');

fs.mkdirSync(path.dirname(SEED_FILE), { recursive: true });
fs.writeFileSync(SEED_FILE, sql + '\n', 'utf8');

const size = (fs.statSync(SEED_FILE).size / 1024 / 1024).toFixed(2);
console.log(`已生成 ${path.relative(ROOT, SEED_FILE)}（${size} MB）`);
console.log(`  题目 ${questionCount} 道 · 示例 ${exampleCount} 个 · 用例 ${caseCount} 个`);
