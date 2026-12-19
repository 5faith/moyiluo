// 本地 Java 判题服务：静态托管题库页面 + /api/judge 编译运行接口
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { genHarness } from './lib/harness.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const JAVA = process.env.JAVA || 'java';
const JAVAC = process.env.JAVAC || 'javac';

const DATA_FILE = path.join(ROOT, 'moyiluo-187.json');
const PAGE_FILE = path.join(ROOT, 'moyiluo-187.html');

const BODY_LIMIT = 512 * 1024;   // 提交代码上限
const OUTPUT_LIMIT = 64 * 1024;  // 单路输出上限
const COMPILE_TIMEOUT = 20_000;
const DEFAULT_TIME_LIMIT = 1000;
const JVM_STARTUP_GRACE = 1500;
const MEMORY_LIMIT = '256m';

const DATA = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
const QUESTIONS = new Map();
for (const c of DATA.collections) {
  for (const g of c.groups) {
    for (const q of g.questions) QUESTIONS.set(q.id, q);
  }
}

// 用例包（函数模式 / ACM 模式），由 scripts/build-cases.mjs 生成
let PACK = { problems: {} };
try {
  PACK = JSON.parse(await fs.readFile(path.join(ROOT, 'testcases.json'), 'utf8'));
} catch {}
const MODES = {};
const SIGS = {};
for (const [id, p] of Object.entries(PACK.problems || {})) {
  MODES[id] = p.mode;
  if (p.signature) SIGS[id] = p.signature;
}

// 把判题模式与函数签名注入页面，前端据此选择函数模板或 ACM 模板
const PAGE_HTML = await fs.readFile(PAGE_FILE, 'utf8');
const INJECT = `<script>window.JUDGE_MODES=${JSON.stringify(MODES)};window.JUDGE_SIGS=${JSON.stringify(SIGS)};</script>\n`;
const PAGE = Buffer.from(PAGE_HTML.replace('<script>', INJECT + '<script>'), 'utf8');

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
  // 退一步忽略行内空白差异（多余空格 / Tab）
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

function clip(text, max = 8000) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) + '\n…（已截断）' : s;
}

const RESULT_MARK = '__RESULT__';

function extractResult(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf(RESULT_MARK);
    if (idx >= 0) return lines[i].slice(idx + RESULT_MARK.length);
  }
  return null;
}

function sameFuncOutput(ret, actual, expected) {
  const a = String(actual).trim();
  const b = String(expected).trim();
  if (ret === 'double') {
    const x = Number(a);
    const y = Number(b);
    return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y));
  }
  return a === b;
}

function compileFailure(build, started) {
  if (build.spawnError) {
    return { status: 500, body: { error: '无法启动 javac，请确认 JDK 已安装并在 PATH 中：' + build.spawnError.message } };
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

function compileArgs(files) {
  return [
    '-J-Dstdout.encoding=UTF-8',
    '-J-Dstderr.encoding=UTF-8',
    '-encoding', 'UTF-8',
    '-proc:none',
    ...files
  ];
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
    const skipped = Math.max(0, (q.examples || []).length - cases.length);
    return {
      status: 200,
      body: { mode: 'acm', status: overall, total: results.length, passed, skipped, timeMs: Date.now() - started, compileError: null, cases: results }
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function judgeFunc(q, pack, code) {
  if (!pack || !pack.cases || !pack.cases.length) {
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
    await fs.writeFile(path.join(dir, 'Solution.java'), code, 'utf8');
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
          st = sameFuncOutput(pack.ret, res, c.expected) ? 'passed' : 'wrong_answer';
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

async function judge({ problemId, code }) {
  const q = QUESTIONS.get(problemId);
  if (!q) return { status: 404, body: { error: '题目不存在：' + problemId } };

  const pack = PACK.problems?.[problemId];
  const mode = pack?.mode || (q.method ? null : 'acm');

  if (mode === 'func') return judgeFunc(q, pack, code);
  if (mode !== 'acm') {
    return { status: 400, body: { error: '该题暂未开放在线判题（用例未生成或函数签名类型暂不支持）' } };
  }

  const cases = pack?.cases?.length
    ? pack.cases
    : (q.examples || [])
        .filter(e => e && typeof e.input === 'string' && String(e.expectedOutput || '').trim())
        .map(e => ({ input: e.input, expected: String(e.expectedOutput).trim() }));
  if (!cases.length) return { status: 400, body: { error: '该题没有可用测试用例' } };
  return judgeAcm(q, cases, code);
}

// 编译运行任务串行排队，避免多个 javac 抢占 CPU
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
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/moyiluo-187.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': PAGE.length, 'Cache-Control': 'no-cache' });
      res.end(PAGE);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/moyiluo-187.json') {
      const buf = await fs.readFile(DATA_FILE);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/modes') {
      sendJson(res, 200, MODES);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/signatures') {
      sendJson(res, 200, SIGS);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true, total: QUESTIONS.size, java: JAVA, javac: JAVAC, pack: Object.keys(PACK.problems || {}).length });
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
  console.log(`判题服务已启动：http://${HOST}:${PORT}/`);
  console.log(`题库 ${QUESTIONS.size} 题 · 编译命令 ${JAVAC} · 运行命令 ${JAVA}`);
});
