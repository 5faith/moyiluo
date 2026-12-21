// Node.js 服务：SQLite 题库 + 静态前端 + Java 判题接口
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDatabase, DEFAULT_DB } from './db/init.mjs';
import { genHarness, genDesignHarness } from './lib/harness.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const INDEX_FILE = path.join(PUBLIC_DIR, 'index.html');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
// JDK 路径优先取 JAVA_HOME，其次依赖 PATH，仍可用 JAVA / JAVAC 单独覆盖
const JAVA_HOME = process.env.JAVA_HOME || '';
const BIN_EXT = process.platform === 'win32' ? '.exe' : '';
const JAVA = process.env.JAVA || (JAVA_HOME ? path.join(JAVA_HOME, 'bin', 'java' + BIN_EXT) : 'java');
const JAVAC = process.env.JAVAC || (JAVA_HOME ? path.join(JAVA_HOME, 'bin', 'javac' + BIN_EXT) : 'javac');
const DB_FILE = process.env.DB_FILE || DEFAULT_DB;

const BODY_LIMIT = 512 * 1024;
const OUTPUT_LIMIT = 64 * 1024;
const COMPILE_TIMEOUT = 20_000;
const DEFAULT_TIME_LIMIT = 1000;
const JVM_STARTUP_GRACE = 1500;
const MEMORY_LIMIT = '256m';

const db = openDatabase(DB_FILE);
const stmtQuestion = db.prepare('SELECT * FROM questions WHERE id = ?');
const stmtExamples = db.prepare('SELECT * FROM examples WHERE question_id = ? ORDER BY sort');
const stmtProblem = db.prepare('SELECT * FROM problems WHERE question_id = ?');
const stmtCases = db.prepare('SELECT * FROM testcases WHERE question_id = ? ORDER BY idx');
const stmtSolutions = db.prepare('SELECT approach_key, approach_title, approach_desc, lang, code, verified FROM solutions WHERE question_id = ? ORDER BY id');
const stmtAllCollections = db.prepare('SELECT * FROM collections ORDER BY sort');
const stmtAllGroups = db.prepare('SELECT * FROM groups ORDER BY collection_id, sort');
const stmtAllQuestions = db.prepare('SELECT * FROM questions ORDER BY collection_id, group_id, sort');
const stmtAllExamples = db.prepare('SELECT * FROM examples ORDER BY question_id, sort');
const stmtAllProblems = db.prepare('SELECT question_id, mode, signature FROM problems');
const stmtDraft = db.prepare('SELECT code, updated_at FROM drafts WHERE question_id = ? AND mode = ?');
const stmtSaveDraft = db.prepare(`INSERT INTO drafts(question_id, mode, code, updated_at) VALUES(?, ?, ?, datetime('now'))
  ON CONFLICT(question_id, mode) DO UPDATE SET code = excluded.code, updated_at = excluded.updated_at`);

/* ---------- 数据访问 ---------- */

function rowToExample(r) {
  return { input: r.input ?? '', expectedOutput: r.expected_output ?? '', explanation: r.explanation || '' };
}

function rowToQuestion(r, examples = []) {
  return {
    id: r.id,
    title: r.title,
    tags: JSON.parse(r.tags || '[]'),
    score: r.score ?? undefined,
    difficulty: r.difficulty || '',
    timeLimit: r.time_limit || '',
    memoryLimit: r.memory_limit || '',
    topic: r.topic || '',
    description: r.description || '',
    input: r.input || '',
    output: r.output || '',
    method: r.method || '',
    starterCode: r.starter_code || '',
    source: r.source || '',
    sourceUrl: r.source_url || '',
    images: JSON.parse(r.images || '[]'),
    review: r.review || '',
    examples
  };
}

function getQuestion(id) {
  const row = stmtQuestion.get(id);
  if (!row) return null;
  return rowToQuestion(row, stmtExamples.all(id).map(rowToExample));
}

function getProblem(id) {
  const p = stmtProblem.get(id);
  if (!p) return null;
  const cases = stmtCases.all(id).map(c => ({
    index: c.idx,
    input: c.input ?? '',
    args: c.args ? JSON.parse(c.args) : null,
    expected: c.expected ?? '',
    expectedText: c.expected_text ?? ''
  }));
  return {
    mode: p.mode,
    signature: p.signature || '',
    name: p.name,
    ret: p.ret,
    params: JSON.parse(p.params || '[]'),
    skipped: p.skipped || 0,
    reason: p.reason || '',
    compare: p.compare || 'exact',
    design: p.design ? JSON.parse(p.design) : null,
    join: !!p.join_flag,
    cases
  };
}

let libraryCache = null;
function getLibrary() {
  if (libraryCache) return libraryCache;
  const groups = stmtAllGroups.all();
  const questions = stmtAllQuestions.all();
  const examplesByQ = new Map();
  for (const e of stmtAllExamples.all()) {
    if (!examplesByQ.has(e.question_id)) examplesByQ.set(e.question_id, []);
    examplesByQ.get(e.question_id).push(rowToExample(e));
  }
  const qByGroup = new Map();
  for (const q of questions) {
    const key = q.collection_id + '/' + q.group_id;
    if (!qByGroup.has(key)) qByGroup.set(key, []);
    qByGroup.get(key).push(rowToQuestion(q, examplesByQ.get(q.id) || []));
  }
  const modes = {};
  const signatures = {};
  for (const p of stmtAllProblems.all()) {
    modes[p.question_id] = p.mode;
    if (p.signature) signatures[p.question_id] = p.signature;
  }
  const collections = stmtAllCollections.all().map(c => {
    const gs = groups.filter(g => g.collection_id === c.id).map(g => ({
      id: g.id,
      title: g.title,
      desc: g.description || '',
      questions: qByGroup.get(c.id + '/' + g.id) || []
    }));
    return { id: c.id, title: c.title, subtitle: c.subtitle || '', groups: gs };
  });
  libraryCache = {
    data: {
      source: 'sqlite',
      generatedAt: new Date().toISOString(),
      total: questions.length,
      collections
    },
    modes,
    signatures
  };
  return libraryCache;
}

/* ---------- 输出比较 ---------- */

function normalize(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trimEnd());
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join('\n');
}

function sameOutput(actual, expected) {
  const a = normalize(actual);
  const b = normalize(expected);
  if (a === b) return true;
  return a.split(/\s+/).join(' ') === b.split(/\s+/).join(' ');
}

function parseTimeLimit(text) {
  const m = /(\d+(?:\.\d+)?)\s*(ms|毫秒|s|秒)?/.exec(String(text || ''));
  if (!m) return DEFAULT_TIME_LIMIT;
  return /ms|毫秒/.test(m[2] || '') ? Number(m[1]) : Number(m[1]) * 1000;
}

/* ---------- 进程执行 ---------- */

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {});
    } else {
      child.kill('SIGKILL');
    }
  } catch {}
}

function runProcess(cmd, args, { cwd, timeoutMs, stdin }) {
  return new Promise(resolve => {
    const started = Date.now();
    let child;
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ spawnError: e, timeMs: 0 });
      return;
    }
    const out = [];
    const err = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;
    let overflow = false;
    let spawnError = null;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, Math.max(500, timeoutMs));
    child.stdout.on('data', d => {
      outBytes += d.length;
      if (outBytes > OUTPUT_LIMIT) {
        overflow = true;
        killTree(child);
      } else out.push(d);
    });
    child.stderr.on('data', d => {
      errBytes += d.length;
      if (errBytes > OUTPUT_LIMIT) {
        overflow = true;
        killTree(child);
      } else err.push(d);
    });
    child.on('error', e => { spawnError = e; });
    child.stdin.on('error', () => {});
    child.stdin.end(stdin ?? '');
    child.on('close', code => {
      clearTimeout(timer);
      resolve({
        code,
        timedOut,
        overflow,
        spawnError,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        timeMs: Date.now() - started
      });
    });
  });
}

/* ---------- 判题 ---------- */

const CASE_LABEL = {
  passed: '通过',
  wrong_answer: '答案错误',
  runtime_error: '运行错误',
  timeout: '运行超时',
  output_limit: '输出超限',
  internal_error: '执行失败'
};

const RESULT_MARK = '__RESULT__';

function clip(text, max = 8000) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) + '\n…（已截断）' : s;
}

function extractResult(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf(RESULT_MARK);
    if (idx >= 0) return lines[i].slice(idx + RESULT_MARK.length);
  }
  return null;
}

function sortRows(value, deep) {
  if (!Array.isArray(value)) return value;
  const arr = value.map(v => deep ? sortRows(v, true) : v);
  arr.sort((a, b) => {
    const sa = typeof a === 'string' ? a : JSON.stringify(a);
    const sb = typeof b === 'string' ? b : JSON.stringify(b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
  return arr;
}

function normalizeUnordered(text, deep) {
  try {
    const v = JSON.parse(text);
    if (!Array.isArray(v)) return text;
    return JSON.stringify(sortRows(v, deep));
  } catch {
    return text;
  }
}

function normalizeIgnoreNull(text) {
  try {
    const v = JSON.parse(text);
    if (!Array.isArray(v)) return text;
    return JSON.stringify(v.filter(x => x !== null));
  } catch {
    return text;
  }
}

// N 皇后：实际返回棋盘字符串，统一转成每行的皇后列下标后排序比较
function normalizeQueens(text, actual) {
  try {
    const v = JSON.parse(text);
    if (!Array.isArray(v)) return text;
    const sols = v.map(sol => Array.isArray(sol)
      ? sol.map(x => actual ? String(x).indexOf('Q') : Number(x))
      : []);
    sols.sort((a, b) => {
      const sa = JSON.stringify(a);
      const sb = JSON.stringify(b);
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    });
    return JSON.stringify(sols);
  } catch {
    return text;
  }
}

// 前 K 个高频元素：并列时允许任意一组，只比较频率分布
function checkTopK(actualText, expectedText, input) {
  try {
    const a = JSON.parse(actualText);
    const b = JSON.parse(expectedText);
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    if (new Set(a).size !== a.length) return false;
    const lines = String(input || '').split('\n').map(s => s.trim()).filter(Boolean);
    const nums = lines.length > 1 ? lines[1].split(/\s+/).filter(Boolean).map(Number) : [];
    const freq = new Map();
    for (const n of nums) freq.set(n, (freq.get(n) || 0) + 1);
    const fa = a.map(x => freq.get(x) || 0).sort((x, y) => x - y);
    const fb = b.map(x => freq.get(x) || 0).sort((x, y) => x - y);
    return JSON.stringify(fa) === JSON.stringify(fb);
  } catch {
    return false;
  }
}

// 最近公共祖先：只比较返回子树的根节点值
function normalizeFirst(text) {
  try {
    const v = JSON.parse(text);
    if (Array.isArray(v)) return JSON.stringify(v.length ? [v[0]] : []);
  } catch {}
  return text;
}

function sameFuncOutput(problem, actual, expected, testcase = {}) {
  const ret = problem.ret;
  const compare = problem.compare || 'exact';
  let a = String(actual).trim();
  let b = String(expected).trim();
  if (compare === 'unordered_rows' || compare === 'unordered_all') {
    const deep = compare === 'unordered_all';
    a = normalizeUnordered(a, deep);
    b = normalizeUnordered(b, deep);
  } else if (compare === 'ignore_null') {
    a = normalizeIgnoreNull(a);
    b = normalizeIgnoreNull(b);
  } else if (compare === 'queens') {
    a = normalizeQueens(a, true);
    b = normalizeQueens(b, false);
  } else if (compare === 'first_value') {
    a = normalizeFirst(a);
    b = normalizeFirst(b);
  } else if (compare === 'topk_freq') {
    return checkTopK(a, b, testcase.input);
  }
  if (ret === 'double') {
    const x = Number(a);
    const y = Number(b);
    return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y));
  }
  return a === b;
}

function compileArgs(files) {
  return ['-J-Dstdout.encoding=UTF-8', '-J-Dstderr.encoding=UTF-8', '-encoding', 'UTF-8', '-proc:none', ...files];
}

function javaArgs(dir, extra = []) {
  return [
    '-Xmx' + MEMORY_LIMIT,
    '-XX:+UseSerialGC',
    '-Dfile.encoding=UTF-8',
    '-Dstdout.encoding=UTF-8',
    '-Dstderr.encoding=UTF-8',
    '-cp', dir,
    'Main',
    ...extra
  ];
}

function compileFailure(build, started) {
  if (build.spawnError) {
    return { status: 500, body: { error: '无法启动 javac，请确认 JAVA_HOME 指向有效 JDK 或 javac 已在 PATH 中：' + build.spawnError.message } };
  }
  if (build.timedOut) {
    return {
      status: 200,
      body: { status: 'compile_error', compileError: '编译超时（超过 ' + COMPILE_TIMEOUT + ' ms）', cases: [], total: 0, passed: 0, skipped: 0, timeMs: Date.now() - started }
    };
  }
  if (build.code !== 0) {
    return {
      status: 200,
      body: {
        status: 'compile_error',
        compileError: clip([build.stdout, build.stderr].filter(Boolean).join('\n')),
        cases: [],
        total: 0,
        passed: 0,
        skipped: 0,
        timeMs: Date.now() - started
      }
    };
  }
  return null;
}

async function judgeAcm(q, cases, code) {
  const started = Date.now();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moyiluo-judge-'));
  try {
    await fs.writeFile(path.join(dir, 'Main.java'), code, 'utf8');
    const build = await runProcess(JAVAC, compileArgs(['Main.java']), { cwd: dir, timeoutMs: COMPILE_TIMEOUT });
    const failure = compileFailure(build, started);
    if (failure) return failure;

    const limit = parseTimeLimit(q.timeLimit) + JVM_STARTUP_GRACE;
    const results = [];
    for (let i = 0; i < cases.length; i++) {
      const e = cases[i];
      const expected = String(e.expected ?? e.expectedOutput ?? '');
      const run = await runProcess(JAVA, javaArgs(dir), { cwd: dir, timeoutMs: limit, stdin: e.input });
      let st;
      if (run.spawnError) st = 'internal_error';
      else if (run.timedOut) st = 'timeout';
      else if (run.overflow) st = 'output_limit';
      else if (run.code !== 0) st = 'runtime_error';
      else st = sameOutput(run.stdout, expected) ? 'passed' : 'wrong_answer';

      results.push({
        index: i + 1,
        status: st,
        label: CASE_LABEL[st] || st,
        timeMs: run.timeMs || 0,
        input: e.input,
        expected,
        stdout: clip(run.stdout),
        stderr: clip(run.stderr)
      });
    }

    const passed = results.filter(c => c.status === 'passed').length;
    const overall = passed === results.length ? 'accepted' : results.find(c => c.status !== 'passed').status;
    return {
      status: 200,
      body: {
        mode: 'acm',
        status: overall,
        total: results.length,
        passed,
        skipped: Math.max(0, q.examples.length - cases.length),
        timeMs: Date.now() - started,
        compileError: null,
        cases: results
      }
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function judgeFunc(q, pack, code) {
  if (!pack || !pack.cases.length) {
    return { status: 400, body: { error: '该题暂无可用测试用例' } };
  }
  let harness;
  try {
    harness = genHarness(pack);
  } catch (err) {
    return { status: 500, body: { error: '生成函数调用壳失败：' + err.message } };
  }

  const started = Date.now();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moyiluo-judge-'));
  try {
    await fs.writeFile(path.join(dir, 'Solution.java'), 'import java.util.*;\n' + code, 'utf8');
    await fs.writeFile(path.join(dir, 'Main.java'), harness, 'utf8');
    const build = await runProcess(JAVAC, compileArgs(['Solution.java', 'Main.java']), { cwd: dir, timeoutMs: COMPILE_TIMEOUT });
    const failure = compileFailure(build, started);
    if (failure) return failure;

    const limit = parseTimeLimit(q.timeLimit) + JVM_STARTUP_GRACE;
    const results = [];
    for (let i = 0; i < pack.cases.length; i++) {
      const c = pack.cases[i];
      const run = await runProcess(JAVA, javaArgs(dir, [String(i)]), { cwd: dir, timeoutMs: limit });
      let st;
      let actual = '';
      let hasResult = false;
      if (run.spawnError) st = 'internal_error';
      else if (run.timedOut) st = 'timeout';
      else if (run.overflow) st = 'output_limit';
      else if (run.code !== 0) st = 'runtime_error';
      else {
        const res = extractResult(run.stdout);
        if (res == null) st = 'runtime_error';
        else {
          hasResult = true;
          actual = res;
          st = sameFuncOutput(pack, res, c.expected, c) ? 'passed' : 'wrong_answer';
        }
      }
      results.push({
        index: i + 1,
        status: st,
        label: CASE_LABEL[st] || st,
        timeMs: run.timeMs || 0,
        input: c.input,
        expected: c.expected,
        stdout: clip(hasResult ? actual : run.stdout),
        stderr: clip(run.stderr)
      });
    }

    const passed = results.filter(c => c.status === 'passed').length;
    const overall = passed === results.length ? 'accepted' : results.find(c => c.status !== 'passed').status;
    return {
      status: 200,
      body: {
        mode: 'func',
        status: overall,
        total: results.length,
        passed,
        skipped: pack.skipped || 0,
        timeMs: Date.now() - started,
        compileError: null,
        cases: results
      }
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function judgeDesign(q, pack, code) {
  if (!pack || !pack.design || !pack.cases.length) {
    return { status: 400, body: { error: '该题暂无可用设计类用例' } };
  }
  let harness;
  try {
    harness = genDesignHarness(pack.design, pack.cases);
  } catch (err) {
    return { status: 500, body: { error: '生成设计类调用壳失败：' + err.message } };
  }

  const className = pack.design.className;
  const started = Date.now();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moyiluo-judge-'));
  try {
    await fs.writeFile(path.join(dir, className + '.java'), 'import java.util.*;\n' + code, 'utf8');
    await fs.writeFile(path.join(dir, 'Main.java'), harness, 'utf8');
    const build = await runProcess(JAVAC, compileArgs([className + '.java', 'Main.java']), { cwd: dir, timeoutMs: COMPILE_TIMEOUT });
    const failure = compileFailure(build, started);
    if (failure) return failure;

    const limit = parseTimeLimit(q.timeLimit) + JVM_STARTUP_GRACE;
    const results = [];
    for (let i = 0; i < pack.cases.length; i++) {
      const c = pack.cases[i];
      const run = await runProcess(JAVA, javaArgs(dir, [String(i)]), { cwd: dir, timeoutMs: limit });
      let st;
      let actual = '';
      if (run.spawnError) st = 'internal_error';
      else if (run.timedOut) st = 'timeout';
      else if (run.overflow) st = 'output_limit';
      else if (run.code !== 0) st = 'runtime_error';
      else {
        actual = String(run.stdout).trim();
        st = sameOutput(actual, c.expected) ? 'passed' : 'wrong_answer';
      }
      results.push({
        index: i + 1,
        status: st,
        label: CASE_LABEL[st] || st,
        timeMs: run.timeMs || 0,
        input: c.input,
        expected: c.expected,
        stdout: clip(actual || run.stdout),
        stderr: clip(run.stderr)
      });
    }

    const passed = results.filter(c => c.status === 'passed').length;
    const overall = passed === results.length ? 'accepted' : results.find(c => c.status !== 'passed').status;
    return {
      status: 200,
      body: {
        mode: 'design',
        status: overall,
        total: results.length,
        passed,
        skipped: pack.skipped || 0,
        timeMs: Date.now() - started,
        compileError: null,
        cases: results
      }
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function judge({ problemId, code }) {
  const q = getQuestion(problemId);
  if (!q) return { status: 404, body: { error: '题目不存在：' + problemId } };

  const pack = getProblem(problemId);
  const mode = pack?.mode || (q.method ? null : 'acm');

  if (mode === 'func') return judgeFunc(q, pack, code);
  if (mode === 'design') return judgeDesign(q, pack, code);
  if (mode !== 'acm') {
    return { status: 400, body: { error: '该题暂未开放在线判题（用例未生成或函数签名类型暂不支持）' } };
  }

  const cases = pack?.cases?.length
    ? pack.cases
    : q.examples
        .filter(e => String(e.expectedOutput || '').trim())
        .map(e => ({ input: e.input, expected: String(e.expectedOutput).trim() }));
  if (!cases.length) return { status: 400, body: { error: '该题没有可用测试用例' } };
  return judgeAcm(q, cases, code);
}

// 编译运行任务串行排队，避免并发抢占 CPU
let chain = Promise.resolve();
function serial(task) {
  const next = chain.then(task, task);
  chain = next.catch(() => {});
  return next;
}

/* ---------- HTTP ---------- */

function commonHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
}

function sendJson(res, status, body) {
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store'
  });
  res.end(buf);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', d => {
      size += d.length;
      if (size > limit) {
        reject(Object.assign(new Error('提交内容过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  commonHeaders(res);
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      try {
        const buf = await fs.readFile(INDEX_FILE);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
        res.end(buf);
      } catch {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('缺少 public/index.html');
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/library') {
      sendJson(res, 200, getLibrary());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/solutions') {
      const questionId = String(url.searchParams.get('questionId') || '');
      if (!questionId) {
        sendJson(res, 400, { error: '缺少 questionId' });
        return;
      }
      sendJson(res, 200, { questionId, solutions: stmtSolutions.all(questionId) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/draft') {
      const questionId = String(url.searchParams.get('questionId') || '');
      const mode = String(url.searchParams.get('mode') || '');
      if (!questionId) {
        sendJson(res, 400, { error: '缺少 questionId' });
        return;
      }
      const row = stmtDraft.get(questionId, mode);
      sendJson(res, 200, {
        questionId,
        mode,
        code: row ? row.code : null,
        updatedAt: row ? row.updated_at : null
      });
      return;
    }

    if (url.pathname === '/api/draft') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: '仅支持 POST' });
        return;
      }
      const raw = await readBody(req, BODY_LIMIT);
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        sendJson(res, 400, { error: '请求体不是合法 JSON' });
        return;
      }
      const questionId = String(payload.questionId || '');
      const mode = String(payload.mode || '');
      const code = String(payload.code ?? '');
      if (!questionId) {
        sendJson(res, 400, { error: '缺少 questionId' });
        return;
      }
      if (!['func', 'design', 'acm'].includes(mode)) {
        sendJson(res, 400, { error: 'mode 不合法' });
        return;
      }
      if (!getQuestion(questionId)) {
        sendJson(res, 404, { error: '题目不存在：' + questionId });
        return;
      }
      stmtSaveDraft.run(questionId, mode, code);
      const row = stmtDraft.get(questionId, mode);
      sendJson(res, 200, { ok: true, questionId, mode, updatedAt: row ? row.updated_at : null });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      const questions = db.prepare('SELECT COUNT(*) AS n FROM questions').get().n;
      const cases = db.prepare('SELECT COUNT(*) AS n FROM testcases').get().n;
      const solutions = db.prepare('SELECT COUNT(*) AS n FROM solutions').get().n;
      sendJson(res, 200, { ok: true, db: DB_FILE, questions, cases, solutions, java: JAVA, javac: JAVAC });
      return;
    }

    if (url.pathname === '/api/judge') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: '仅支持 POST' });
        return;
      }
      const raw = await readBody(req, BODY_LIMIT);
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        sendJson(res, 400, { error: '请求体不是合法 JSON' });
        return;
      }
      const problemId = String(payload?.problemId || '');
      const code = String(payload?.code || '');
      if (!problemId) {
        sendJson(res, 400, { error: '缺少 problemId' });
        return;
      }
      if (!code.trim()) {
        sendJson(res, 400, { error: '代码不能为空' });
        return;
      }
      if (Buffer.byteLength(code, 'utf8') > BODY_LIMIT) {
        sendJson(res, 413, { error: '代码超过 512 KB 限制' });
        return;
      }
      const result = await serial(() => judge({ problemId, code }));
      sendJson(res, result.status, result.body);
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    const code = err?.statusCode || 500;
    sendJson(res, code, { error: err?.message || '服务内部错误' });
  }
});

server.listen(PORT, HOST, () => {
  const total = db.prepare('SELECT COUNT(*) AS n FROM questions').get().n;
  console.log(`服务已启动：http://${HOST}:${PORT}/`);
  console.log(`数据库 ${DB_FILE} · 题目 ${total} 道 · 编译 ${JAVAC} · 运行 ${JAVA}`);
});
