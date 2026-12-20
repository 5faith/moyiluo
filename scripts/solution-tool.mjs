// 题解数据工具：校验 Java 解法、导入数据库并导出 db/seed.sql
// 用法：
//   node scripts/solution-tool.mjs verify <solutions.json> [...]
//   node scripts/solution-tool.mjs import <solutions.json> [...]
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../db/init.mjs';
import { writeSeed } from '../db/dump.mjs';

const API = process.env.JUDGE_API || 'http://127.0.0.1:8787/api/judge';
const REVIEW_SECTIONS = ['问题抽象', '思路一', '思路二', '思路三', '正确性说明', '复杂度对比', '边界与易错点', '机试建议'];
const REQUIRED_KEYS = ['optimal', 'exam', 'general'];

function readEntries(files) {
  const entries = [];
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(raw)) throw new Error(`${file} 顶层必须是数组`);
    for (const item of raw) {
      if (!item || !item.questionId) throw new Error(`${file} 存在缺少 questionId 的条目`);
      entries.push({ ...item, file });
    }
  }
  return entries;
}

async function judge(questionId, code) {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ problemId: questionId, code })
  });
  let body = null;
  try { body = await res.json(); } catch {}
  return { status: res.status, body };
}

async function verifyEntry(entry, verbose) {
  const results = [];
  for (const sol of entry.solutions || []) {
    const r = await judge(entry.questionId, sol.code || '');
    const body = r.body || {};
    const ok = body.status === 'accepted';
    results.push({ sol, ok, body });
    if (!ok && verbose) {
      console.log(`  ✗ ${entry.questionId} / ${sol.key || sol.title || '未命名'}：${body.error || body.status || r.status}`);
      const bad = (body.cases || []).find(c => c.status !== 'passed');
      if (bad) {
        console.log(`    用例 ${bad.index} 期望 ${JSON.stringify(bad.expected)} 实际 ${JSON.stringify(bad.stdout)}`);
        if (bad.stderr) console.log('    ' + String(bad.stderr).split('\n').slice(0, 3).join('\n    '));
      } else if (body.compileError) {
        console.log('    ' + String(body.compileError).split('\n').slice(0, 6).join('\n    '));
      }
    }
  }
  return results;
}

function checkEntry(entry) {
  const problems = [];
  const solutions = entry.solutions || [];
  if (solutions.length !== 3) problems.push(`解法必须正好 3 个（最优解 + 机试好记解 + 通用解），当前 ${solutions.length} 个`);
  const keys = new Set(solutions.map(s => s.key));
  for (const k of REQUIRED_KEYS) {
    if (!keys.has(k)) problems.push(`缺少解法 ${k}`);
  }
  for (const s of solutions) {
    if (!s.key || !s.title || !s.code) problems.push('解法缺少 key/title/code');
    if (!s.desc) problems.push(`${s.key} 缺少 desc（一句话说明思路）`);
    if ((s.code || '').includes('System.out')) problems.push(`${s.key} 包含 System.out 输出`);
    if ((s.code || '').includes('Scanner')) problems.push(`${s.key} 包含 Scanner 读入`);
  }
  if (entry.review) {
    const missing = REVIEW_SECTIONS.filter(x => !entry.review.includes(x));
    if (missing.length) problems.push('题解缺少章节：' + missing.join('、'));
  } else {
    problems.push('缺少题解 review');
  }
  return problems;
}

async function cmdVerify(files) {
  const entries = readEntries(files);
  let failedQuestions = 0, failedSolutions = 0, totalSolutions = 0;
  for (const entry of entries) {
    const structure = checkEntry(entry);
    if (structure.length) {
      failedQuestions++;
      console.log(`✗ ${entry.questionId} 结构问题：${structure.join('；')}`);
    }
    const results = await verifyEntry(entry, true);
    totalSolutions += results.length;
    const bad = results.filter(r => !r.ok);
    failedSolutions += bad.length;
    if (bad.length) {
      failedQuestions++;
      console.log(`✗ ${entry.questionId}：${results.length - bad.length}/${results.length} 通过`);
    } else {
      console.log(`✓ ${entry.questionId}：${results.length}/${results.length} 通过`);
    }
  }
  console.log(`\n校验完成：${entries.length} 题，${totalSolutions} 个解法，失败 ${failedSolutions} 个，涉及 ${failedQuestions} 题`);
  return failedQuestions === 0 && failedSolutions === 0 ? 0 : 1;
}

async function cmdImport(files) {
  const entries = readEntries(files);
  const db = openDatabase();
  const latest = db.prepare('UPDATE questions SET review = ? WHERE id = ?');
  const del = db.prepare('DELETE FROM solutions WHERE question_id = ? AND lang = ?');
  const ins = db.prepare('INSERT INTO solutions(question_id, approach_key, approach_title, approach_desc, lang, code, verified) VALUES(?, ?, ?, ?, ?, ?, 1)');

  let imported = 0, rejected = 0, reviews = 0;
  for (const entry of entries) {
    if (!db.prepare('SELECT 1 FROM questions WHERE id = ?').get(entry.questionId)) {
      console.log(`✗ 跳过未知题目 ${entry.questionId}`);
      rejected++;
      continue;
    }
    const results = await verifyEntry(entry, true);
    const passed = results.filter(r => r.ok);
    if (!passed.length) {
      console.log(`✗ ${entry.questionId} 没有通过校验的解法，跳过`);
      rejected++;
      continue;
    }
    db.exec('BEGIN');
    try {
      if (entry.review) {
        latest.run(entry.review, entry.questionId);
        reviews++;
      }
      del.run(entry.questionId, 'java');
      passed.forEach((r, i) => {
        ins.run(
          entry.questionId,
          r.sol.key || 'approach-' + (i + 1),
          r.sol.title || '解法 ' + (i + 1),
          r.sol.desc || null,
          'java',
          r.sol.code
        );
      });
      db.exec('COMMIT');
      imported++;
      if (passed.length < 2) console.log(`! ${entry.questionId} 仅 ${passed.length} 个解法通过`);
      if (passed.length !== results.length) console.log(`! ${entry.questionId} ${results.length - passed.length} 个解法未通过，已跳过`);
    } catch (err) {
      db.exec('ROLLBACK');
      console.log(`✗ ${entry.questionId} 写入失败：${err.message}`);
      rejected++;
    }
  }
  const bytes = writeSeed(db, path.resolve('db', 'seed.sql'));
  const count = db.prepare('SELECT COUNT(*) AS n FROM solutions').get().n;
  db.close();
  console.log(`\n导入完成：${imported} 题，题解 ${count} 条，更新题解思路 ${reviews} 篇，拒绝 ${rejected} 题；seed.sql ${(bytes / 1024 / 1024).toFixed(2)} MB`);
  return rejected ? 1 : 0;
}

const [cmd, ...files] = process.argv.slice(2);
if (!cmd || !files.length) {
  console.log('用法：node scripts/solution-tool.mjs <verify|import> <solutions.json> [...]');
  process.exit(2);
}
const code = cmd === 'verify' ? await cmdVerify(files) : cmd === 'import' ? await cmdImport(files) : 2;
if (!['verify', 'import'].includes(cmd)) console.log('未知命令：' + cmd);
process.exit(code);
