// 把 moyiluo.com 的模拟卷 fixture 导入题库：新增「模拟试卷」集合，按卷分组
// 用法：node scripts/import-mock-papers.mjs [fixtures.json]
// fixture 结构：[{ id, title, duration, sections, questions }]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../db/init.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_FILE = path.resolve(process.argv[2] || path.join(ROOT, 'mock-papers.json'));
const COLLECTION_ID = 'mock';
const COLLECTION_TITLE = '模拟试卷';
const COLLECTION_SUBTITLE = '六套限时模拟卷';

// 平台签名里的节点类型换成判题壳识别的类型
const TYPE_ALIAS = { TreeNode: 'tree', ListNode: 'node' };
const normalizeType = t => TYPE_ALIAS[t] || t;

function splitParams(text) {
  const parts = [];
  let depth = 0;
  let buf = '';
  for (const ch of text) {
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf);
  return parts;
}

function parseMethod(def) {
  const m = /^\s*([A-Za-z_$][\w$]*)\s*\((.*)\)\s*->\s*(.+?)\s*$/.exec(def || '');
  if (!m) return null;
  const params = splitParams(m[2]).map(part => {
    const i = part.indexOf(':');
    if (i < 0) throw new Error('无法解析参数：' + part);
    return { name: part.slice(0, i).trim(), type: normalizeType(part.slice(i + 1).trim()) };
  });
  return { name: m[1], params, ret: normalizeType(m[3].trim()) };
}

function signatureOf(method) {
  const params = method.params.map(p => `${p.name}: ${p.type}`).join(', ');
  return `${method.name}(${params}) -> ${method.ret}`;
}

// 示例输出在页面上是给人看的文本，判题比较的是判题壳打印的字符串
function expectedForJudge(text, ret) {
  const raw = String(text ?? '').trim();
  if (ret === 'string') {
    try {
      const v = JSON.parse(raw);
      if (typeof v === 'string') return v;
    } catch {}
    return raw;
  }
  if (ret.endsWith(']')) {
    try {
      return JSON.stringify(JSON.parse(raw));
    } catch {
      return raw;
    }
  }
  return raw;
}

function buildCases(q, method) {
  return (q.examples || []).map((ex, i) => {
    let obj;
    try {
      obj = JSON.parse(ex.input);
    } catch {
      throw new Error(`${q.id} 示例 ${i + 1} 输入不是 JSON 对象：${String(ex.input).slice(0, 40)}`);
    }
    const args = method.params.map(p => {
      if (!(p.name in obj)) throw new Error(`${q.id} 示例 ${i + 1} 缺少参数 ${p.name}`);
      return obj[p.name];
    });
    return {
      args,
      input: ex.input,
      expected: expectedForJudge(ex.expectedOutput, method.ret),
      expectedText: String(ex.expectedOutput ?? '').trim()
    };
  });
}

const papers = JSON.parse(fs.readFileSync(FIXTURE_FILE, 'utf8'));
const db = openDatabase();

// 幂等：先清掉上一次导入的模拟卷
const oldIds = db.prepare('SELECT id FROM questions WHERE collection_id = ?').all(COLLECTION_ID).map(r => r.id);
const delExample = db.prepare('DELETE FROM examples WHERE question_id = ?');
const delCase = db.prepare('DELETE FROM testcases WHERE question_id = ?');
const delProblem = db.prepare('DELETE FROM problems WHERE question_id = ?');
const delSolution = db.prepare('DELETE FROM solutions WHERE question_id = ?');
const delQuestion = db.prepare('DELETE FROM questions WHERE id = ?');
for (const id of oldIds) {
  delExample.run(id);
  delCase.run(id);
  delProblem.run(id);
  delSolution.run(id);
  delQuestion.run(id);
}
db.prepare('DELETE FROM groups WHERE collection_id = ?').run(COLLECTION_ID);
db.prepare('DELETE FROM collections WHERE id = ?').run(COLLECTION_ID);

const insertCollection = db.prepare('INSERT INTO collections(id, title, subtitle, sort) VALUES(?, ?, ?, ?)');
const insertGroup = db.prepare('INSERT INTO groups(id, collection_id, title, description, sort) VALUES(?, ?, ?, ?, ?)');
const insertQuestion = db.prepare(`INSERT INTO questions(
  id, collection_id, group_id, sort, title, tags, score, difficulty, time_limit, memory_limit,
  topic, description, input, output, method, starter_code, source, source_url, images, review
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const insertExample = db.prepare('INSERT INTO examples(question_id, sort, input, expected_output, explanation) VALUES(?, ?, ?, ?, ?)');
const insertProblem = db.prepare('INSERT INTO problems(question_id, mode, signature, name, ret, params, skipped, reason, compare, design, join_flag) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)');
const insertCase = db.prepare('INSERT INTO testcases(question_id, idx, input, args, expected, expected_text) VALUES(?, ?, ?, ?, ?, ?)');

const collectionSort = db.prepare('SELECT COALESCE(MAX(sort), -1) AS n FROM collections').get().n + 1;
insertCollection.run(COLLECTION_ID, COLLECTION_TITLE, COLLECTION_SUBTITLE, collectionSort);

let questionCount = 0;
let caseCount = 0;
db.exec('BEGIN');
try {
  papers.forEach((paper, pi) => {
    const groupId = 'paper-' + paper.title.replace(/[^\d]/g, '').padStart(2, '0');
    const scored = paper.questions.filter(q => q.kind === 'scored');
    const date = scored.find(q => q.examSessionDate)?.examSessionDate || '';
    const sections = paper.sections
      .filter(s => (s.questionIds || []).length)
      .map(s => `${s.title} ${s.questionIds.length} 题 × ${s.pointsPerQuestion} 分`)
      .join(' · ');
    insertGroup.run(groupId, COLLECTION_ID, paper.title, [date, `${paper.duration} 分钟`, sections].filter(Boolean).join(' · '), pi);

    scored.forEach((q, qi) => {
      const method = parseMethod(q.methodDefinition);
      if (!method) throw new Error(`${q.id} 缺少方法签名，无法判题`);
      const cases = buildCases(q, method);
      const section = paper.sections.find(s => s.id === q.sectionId);
      insertQuestion.run(
        q.id, COLLECTION_ID, groupId, qi + 1,
        q.title || '',
        JSON.stringify([]),
        q.score ?? null,
        q.difficulty || null,
        q.timeLimit || null,
        q.memoryLimit || null,
        section ? section.title : null,
        q.description || null,
        q.inputDescription || null,
        q.outputDescription || null,
        signatureOf(method),
        q.starterCode?.java || null,
        paper.title,
        null,
        JSON.stringify([]),
        null
      );
      (q.examples || []).forEach((ex, ei) => {
        insertExample.run(q.id, ei, ex.input ?? null, ex.expectedOutput ?? null, ex.explanation ?? null);
      });
      insertProblem.run(
        q.id, 'func', signatureOf(method), method.name, method.ret,
        JSON.stringify(method.params), 0, null, 'exact'
      );
      cases.forEach((c, ci) => {
        insertCase.run(q.id, ci + 1, c.input, JSON.stringify(c.args), c.expected, c.expectedText);
        caseCount++;
      });
      questionCount++;
    });
  });
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  db.close();
  throw err;
}

console.log(`已导入 ${papers.length} 套模拟卷 · ${questionCount} 道题 · ${caseCount} 条用例（来源：${FIXTURE_FILE}）`);
for (const g of db.prepare('SELECT id, title, description FROM groups WHERE collection_id = ? ORDER BY sort').all(COLLECTION_ID)) {
  const n = db.prepare('SELECT COUNT(*) AS n FROM questions WHERE collection_id = ? AND group_id = ?').get(COLLECTION_ID, g.id).n;
  console.log(`  ${g.title}（${n} 题）${g.description}`);
}
db.close();
