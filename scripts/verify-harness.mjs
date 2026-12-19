// 校验函数模式：用空实现 Solution 编译并逐个用例运行，确认壳代码与字面量可用
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { genHarness, javaType } from '../lib/harness.mjs';
import { openDatabase } from '../db/init.mjs';

const db = openDatabase();
const stmtCases = db.prepare('SELECT * FROM testcases WHERE question_id = ? ORDER BY idx');
const problems = db.prepare("SELECT * FROM problems WHERE mode = 'func'").all().map(r => ({
  id: r.question_id,
  name: r.name,
  ret: r.ret,
  params: JSON.parse(r.params || '[]'),
  cases: stmtCases.all(r.question_id).map(c => ({ args: c.args ? JSON.parse(c.args) : [] }))
}));

function defaultReturn(type) {
  if (type === 'int') return '0';
  if (type === 'long') return '0L';
  if (type === 'double') return '0.0';
  if (type === 'boolean') return 'false';
  if (type === 'string') return '""';
  return 'null';
}

function stubSolution(problem) {
  const params = problem.params.map((p, i) => `${javaType(p.type)} p${i}`).join(', ');
  const body = problem.ret === 'void' ? '' : `        return ${defaultReturn(problem.ret)};`;
  return `import java.util.*;\npublic class Solution {\n    public ${javaType(problem.ret)} ${problem.name}(${params}) {\n${body}\n    }\n}\n`;
}

function run(cmd, args, cwd, timeoutMs) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    const out = [];
    const err = [];
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', d => out.push(d));
    child.stderr.on('data', d => err.push(d));
    child.on('error', e => { clearTimeout(timer); resolve({ code: -1, stdout: '', stderr: String(e), timedOut }); });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut });
    });
  });
}

let failed = 0;
for (const p of problems) {
  const id = p.id;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moyiluo-verify-'));
  try {
    await fs.writeFile(path.join(dir, 'Solution.java'), stubSolution(p), 'utf8');
    await fs.writeFile(path.join(dir, 'Main.java'), genHarness(p), 'utf8');
    const build = await run('javac', ['-encoding', 'UTF-8', '-proc:none', 'Solution.java', 'Main.java'], dir, 30000);
    if (build.code !== 0) {
      failed++;
      console.log(`✗ 编译失败 ${p.name} (${id})`);
      console.log((build.stdout + build.stderr).split('\n').slice(0, 12).join('\n'));
      continue;
    }
    for (let i = 0; i < p.cases.length; i++) {
      const r = await run('java', ['-Xmx256m', '-cp', dir, 'Main', String(i)], dir, 15000);
      if (r.code !== 0 || !r.stdout.includes('__RESULT__')) {
        failed++;
        console.log(`✗ 运行失败 ${p.name} (${id}) 用例 ${i + 1}`);
        console.log((r.stdout + r.stderr).split('\n').slice(0, 10).join('\n'));
        break;
      }
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

console.log(`\n函数模式校验完成：${problems.length} 题，失败 ${failed} 题`);
process.exit(failed ? 1 : 0);
