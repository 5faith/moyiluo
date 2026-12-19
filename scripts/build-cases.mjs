// 生成 testcases.json：把题目示例转成可判题的用例（函数模式 / ACM 模式）
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_TYPES } from '../lib/harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERBOSE = process.argv.includes('--verbose');

const DATA = JSON.parse(await fs.readFile(path.join(ROOT, 'moyiluo-187.json'), 'utf8'));
const INT_RE = /^-?\d+$/;

/* ---------- 函数签名 ---------- */

function parseSignature(method) {
  const m = /^\s*([A-Za-z_$][\w$]*)\s*\((.*)\)\s*->\s*(.+?)\s*$/.exec(method || '');
  if (!m) return null;
  const [, name, rawParams, ret] = m;
  const parts = [];
  let depth = 0;
  let buf = '';
  for (const ch of rawParams) {
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(buf);
      buf = '';
    } else buf += ch;
  }
  if (buf.trim()) parts.push(buf);
  const params = [];
  for (const p of parts) {
    const idx = p.indexOf(':');
    if (idx < 0) return null;
    const pname = p.slice(0, idx).trim();
    const ptype = p.slice(idx + 1).trim();
    if (!pname || !ptype) return null;
    params.push({ name: pname, type: ptype });
  }
  return { name, params, ret: ret.trim() };
}

/* ---------- 极简 JSON 解析（保留数字原始文本，避免 long 精度丢失） ---------- */

function parseJson(text) {
  let i = 0;
  const fail = msg => { throw new Error('JSON ' + msg + '（位置 ' + i + '）'); };
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const str = () => {
    i++;
    let out = '';
    while (i < text.length) {
      const c = text[i++];
      if (c === '"') return { t: 'str', raw: out };
      if (c === '\\') {
        const e = text[i++];
        if (e === 'n') out += '\n';
        else if (e === 't') out += '\t';
        else if (e === 'r') out += '\r';
        else if (e === 'b') out += '\b';
        else if (e === 'f') out += '\f';
        else if (e === 'u') { out += String.fromCharCode(parseInt(text.slice(i, i + 4), 16)); i += 4; }
        else out += e;
      } else out += c;
    }
    fail('字符串未闭合');
  };
  const val = () => {
    ws();
    const c = text[i];
    if (c === '{') {
      i++; const obj = {}; ws();
      if (text[i] === '}') { i++; return obj; }
      while (true) {
        ws();
        if (text[i] !== '"') fail('缺少键名');
        const k = str().raw;
        ws();
        if (text[i] !== ':') fail('缺少冒号');
        i++;
        obj[k] = val();
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return obj; }
        fail('对象未闭合');
      }
    }
    if (c === '[') {
      i++; const arr = []; ws();
      if (text[i] === ']') { i++; return arr; }
      while (true) {
        arr.push(val());
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return arr; }
        fail('数组未闭合');
      }
    }
    if (c === '"') return str();
    if (text.startsWith('true', i)) { i += 4; return { t: 'bool', v: true }; }
    if (text.startsWith('false', i)) { i += 5; return { t: 'bool', v: false }; }
    if (text.startsWith('null', i)) { i += 4; return { t: 'null' }; }
    const m = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (m) { i += m[0].length; return { t: 'num', raw: m[0] }; }
    fail('非法字符');
  };
  const v = val();
  ws();
  if (i !== text.length) fail('尾部多余内容');
  return v;
}

function numberText(v) {
  if (v && v.t === 'num') return v.raw;
  if (v && v.t === 'str' && /^-?\d+(\.\d+)?$/.test(v.raw)) return v.raw;
  throw new Error('期望数字');
}

function longText(v) {
  const s = numberText(v);
  if (!INT_RE.test(s)) throw new Error('long 必须是整数：' + s);
  return BigInt(s).toString();
}

function fromJson(v, type) {
  if (type === 'int') {
    const n = Number(numberText(v));
    if (!Number.isInteger(n) || n < -2147483648 || n > 2147483647) throw new Error('int 越界');
    return n;
  }
  if (type === 'long') return longText(v);
  if (type === 'double') {
    const n = Number(numberText(v));
    if (!Number.isFinite(n)) throw new Error('double 非法');
    return n;
  }
  if (type === 'boolean') {
    if (!v || v.t !== 'bool') throw new Error('期望布尔值');
    return v.v;
  }
  if (type === 'string') {
    if (!v || v.t !== 'str') throw new Error('期望字符串');
    return v.raw;
  }
  if (type.endsWith('[]')) {
    if (!Array.isArray(v)) throw new Error('期望数组');
    return v.map(x => fromJson(x, type.slice(0, -2)));
  }
  throw new Error('不支持的参数类型：' + type);
}

/* ---------- 文本输入解析 ---------- */

function splitNumbers(text) {
  const s = text.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!s) return [];
  return (s.includes(',') ? s.split(',') : s.split(/\s+/)).map(x => x.trim()).filter(Boolean);
}

function parseIntArray(text, kind) {
  const toks = splitNumbers(text);
  return toks.map(t => {
    if (!INT_RE.test(t)) throw new Error(kind + ' 包含非整数：' + t);
    if (kind === 'int') {
      const n = Number(t);
      if (n < -2147483648 || n > 2147483647) throw new Error('int 越界：' + t);
      return n;
    }
    return BigInt(t).toString();
  });
}

function splitRow(text, stringRow) {
  const s = text.trim().replace(/[()\[\]]/g, '');
  const parts = (s.includes(',') ? s.split(',') : s.split(/\s+/)).map(x => x.trim()).filter(Boolean);
  return parts.map(x => {
    if (stringRow) return x;
    if (!INT_RE.test(x)) throw new Error('矩阵行包含非整数：' + x);
    const n = Number(x);
    if (n < -2147483648 || n > 2147483647) throw new Error('int 越界：' + x);
    return n;
  });
}

function parseRows(text, type) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const stringRow = type === 'string[][]';
  const rows = [];
  if (lines.length > 1) {
    for (const line of lines) rows.push(splitRow(line, stringRow));
  } else if (lines.length === 1) {
    const groups = lines[0].replace(/^\[/, '').replace(/\]$/, '').split(/\s+/).filter(Boolean);
    for (const g of groups) rows.push(splitRow(g, stringRow));
  }
  return rows;
}

function parseArray(type, text) {
  if (type === 'string[]') {
    const t = text.trim();
    if (!t || t === '[]') return [];
    if (t.includes(',')) return t.split(',').map(x => x.trim());
    if (t.includes('\n')) return t.split('\n').map(x => x.trim()).filter(Boolean);
    return t.split(/\s+/).filter(Boolean);
  }
  if (type === 'int[]') return parseIntArray(text, 'int');
  if (type === 'long[]') return parseIntArray(text, 'long');
  if (type === 'double[]') {
    return splitNumbers(text).map(t => {
      const n = Number(t);
      if (!Number.isFinite(n)) throw new Error('double 非法：' + t);
      return n;
    });
  }
  if (type === 'int[][]') return parseRows(text, 'int[][]');
  if (type === 'string[][]') return parseRows(text, 'string[][]');
  throw new Error('不支持的数组类型：' + type);
}

function parseValue(type, text) {
  const t = text.trim();
  if (type === 'string') return t;
  if (type === 'int') {
    if (!INT_RE.test(t)) throw new Error('期望单个整数，实际：' + JSON.stringify(t.slice(0, 40)));
    const n = Number(t);
    if (n < -2147483648 || n > 2147483647) throw new Error('int 越界');
    return n;
  }
  if (type === 'long') {
    if (!INT_RE.test(t)) throw new Error('期望单个整数，实际：' + JSON.stringify(t.slice(0, 40)));
    return BigInt(t).toString();
  }
  if (type === 'double') {
    const n = Number(t);
    if (!Number.isFinite(n)) throw new Error('double 非法：' + t);
    return n;
  }
  if (type === 'boolean') {
    if (t === 'true') return true;
    if (t === 'false') return false;
    throw new Error('boolean 非法');
  }
  return parseArray(type, text);
}

function stripFirstLine(lines) {
  return lines.slice(1);
}

function parseSingleParam(type, text) {
  let lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (type === 'string') return lines.join('\n');
  if (type === 'int[][]' || type === 'string[][]') {
    if (lines.length >= 2) {
      const head = lines[0].split(/[\s,]+/).filter(Boolean);
      if (head.length === 2 && head.every(x => INT_RE.test(x))) {
        const n = Number(head[0]);
        const m = Number(head[1]);
        const rest = stripFirstLine(lines);
        const stringRow = type === 'string[][]';
        try {
          const rows = rest.map(l => splitRow(l, stringRow));
          if (rest.length === n && rows.every(r => r.length === m)) lines = rest;
        } catch {}
      }
    }
    return parseRows(lines.join('\n'), type);
  }
  if (type === 'int[]' || type === 'long[]' || type === 'double[]') {
    if (lines.length >= 2 && INT_RE.test(lines[0])) {
      const n = Number(lines[0]);
      const rest = lines.slice(1);
      try {
        if (splitNumbers(rest.join(' ')).length === n) lines = rest;
      } catch {}
    }
    return parseArray(type, lines.join('\n'));
  }
  return parseValue(type, lines.join('\n'));
}

function parseArgs(q, sig, rawInput) {
  const text = rawInput.replace(/\r/g, '').replace(/^\uFEFF/, '');
  if (text.trim().startsWith('{')) {
    const obj = parseJson(text);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('输入不是对象');
    return sig.params.map(p => {
      if (!(p.name in obj)) throw new Error('缺少参数 ' + p.name);
      return fromJson(obj[p.name], p.type);
    });
  }
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new Error('输入为空');
  if (sig.params.length === 1) return [parseSingleParam(sig.params[0].type, text)];
  if (lines.length === sig.params.length) {
    return sig.params.map((p, i) => parseValue(p.type, lines[i]));
  }
  const allScalar = sig.params.every(p => !p.type.endsWith('[]'));
  if (allScalar && lines.length === 1) {
    const toks = lines[0].split(/\s+/).filter(Boolean);
    if (toks.length === sig.params.length) {
      return sig.params.map((p, i) => parseValue(p.type, toks[i]));
    }
  }
  throw new Error(`参数 ${sig.params.length} 个，但输入有 ${lines.length} 行，无法自动映射`);
}

/* ---------- 期望输出规范化 ---------- */

function parseExpected(ret, raw) {
  const t = raw.replace(/\r/g, '').replace(/^\uFEFF/, '').trim();
  if (!t) return null;

  if (ret === 'string') return t;
  if (ret === 'boolean') {
    if (t === 'true' || t === 'false') return t;
    return null;
  }
  if (ret === 'int') return INT_RE.test(t) ? String(Number(t)) : null;
  if (ret === 'long') return INT_RE.test(t) ? BigInt(t).toString() : null;
  if (ret === 'double') {
    const n = Number(t.replace(/\s+/g, ''));
    return Number.isFinite(n) ? String(n) : null;
  }

  if (ret === 'int[]' || ret === 'long[]') {
    let items = null;
    if (t.startsWith('[')) {
      try {
        const arr = parseJson(t);
        if (Array.isArray(arr)) items = arr.map(x => numberText(x));
      } catch {}
    }
    if (!items) items = t.split(',').length > 1 ? t.split(',') : t.split(/\s+/);
    items = items.map(x => x.trim()).filter(Boolean);
    if (!items.every(x => INT_RE.test(x))) return null;
    const norm = items.map(x => ret === 'long' ? BigInt(x).toString() : String(Number(x)));
    return '[' + norm.join(',') + ']';
  }

  if (ret === 'int[][]') {
    if (t.startsWith('[')) {
      try {
        const arr = parseJson(t);
        if (Array.isArray(arr) && arr.every(Array.isArray)) {
          return '[' + arr.map(row => '[' + row.map(v => String(Number(numberText(v)))).join(',') + ']').join(',') + ']';
        }
      } catch {}
    }
    const pairs = [...t.matchAll(/\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/g)];
    if (pairs.length) {
      return '[' + pairs.map(m => `[${Number(m[1])},${Number(m[2])}]`).join(',') + ']';
    }
    const rows = parseRows(t, 'int[][]');
    if (!rows.length) return null;
    return '[' + rows.map(r => '[' + r.join(',') + ']').join(',') + ']';
  }

  if (ret === 'string[]') {
    let items = null;
    if (t.startsWith('[')) {
      try {
        const arr = JSON.parse(t);
        if (Array.isArray(arr)) items = arr.map(x => String(x));
      } catch {}
    }
    if (!items) {
      if (t.includes(',')) items = t.split(',').map(x => x.trim());
      else if (t.includes('\n')) items = t.split('\n').map(x => x.trim()).filter(Boolean);
      else items = [t];
    }
    return '[' + items.map(x => JSON.stringify(x)).join(',') + ']';
  }

  if (ret === 'string[][]') {
    if (!t.startsWith('[')) return null;
    let arr;
    try { arr = JSON.parse(t); } catch { return null; }
    if (!Array.isArray(arr) || !arr.every(Array.isArray)) return null;
    return '[' + arr.map(row => '[' + row.map(x => JSON.stringify(String(x))).join(',') + ']').join(',') + ']';
  }

  return null;
}

/* ---------- 特殊输入格式的逐题适配 ---------- */

const nonEmpty = raw => raw.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
const rawLines = raw => {
  const arr = raw.replace(/\r/g, '').split('\n').map(l => l.trim());
  while (arr.length && !arr[arr.length - 1]) arr.pop();
  return arr;
};

const ADAPTERS = {
  // 首行 n windowSize，其余行为 scores
  '数据中心最佳维护窗口（变长）': raw => {
    const lines = nonEmpty(raw);
    const [n, w] = splitNumbers(lines[0]).map(Number);
    return [n, w, parseIntArray(lines.slice(1).join(' '), 'int')];
  },
  // 首行 power，第二行 target maxHour
  '省电时段有多少': raw => {
    const lines = nonEmpty(raw);
    const [target, maxHour] = splitNumbers(lines[1]);
    return [parseIntArray(lines[0], 'int'), BigInt(target).toString(), Number(maxHour)];
  },
  // 只给 goods 序列，n 取长度
  '仓储货物有序出库': raw => {
    const goods = parseIntArray(nonEmpty(raw)[0], 'int');
    return [goods.length, goods];
  },
  // 首行 n m，其后 prices、queries
  '仓库查询': raw => {
    const lines = nonEmpty(raw);
    const [n, m] = splitNumbers(lines[0]).map(Number);
    return [n, m, parseIntArray(lines[1], 'int'), parseIntArray(lines[2], 'int')];
  },
  // 首行 n limit，第二行 prices
  '小牛牛超市选品': raw => {
    const lines = nonEmpty(raw);
    const [n, limit] = splitNumbers(lines[0]).map(Number);
    return [n, limit, parseIntArray(lines[1], 'int')];
  },
  // 首行 n m，其后每行一条边
  '图的遍历': raw => {
    const lines = nonEmpty(raw);
    const [n, m] = splitNumbers(lines[0]).map(Number);
    return [n, m, parseRows(lines.slice(1).join('\n'), 'int[][]')];
  },
  // 首行 n，第二行边（可能为空行），第三行 start target
  '小菊的寻宝之旅': raw => {
    const lines = rawLines(raw);
    const edges = lines[1] ? parseRows(lines[1], 'int[][]') : [];
    const [start, target] = splitNumbers(lines[2]).map(Number);
    return [Number(lines[0]), edges, start, target];
  },
  // 首行 k m w，第二行 cooldowns
  '技能释放分组': raw => {
    const lines = nonEmpty(raw);
    const [k, m, w] = splitNumbers(lines[0]).map(Number);
    return [k, m, w, parseIntArray(lines[1], 'int')];
  },
  // 首行 count total，其后 values、decays
  '原料加工安排': raw => {
    const lines = nonEmpty(raw);
    const [count, total] = splitNumbers(lines[0]).map(Number);
    return [count, total, parseIntArray(lines[1], 'long'), parseIntArray(lines[2], 'long')];
  },
  // 首行 n，其后坐标行
  '无人机巡检航线规划': raw => {
    const lines = nonEmpty(raw);
    return [Number(lines[0]), parseRows(lines.slice(1).join('\n'), 'int[][]')];
  },
  // 首行 capacity，第二行 q（忽略），其后操作
  '手机桌面整理': raw => {
    const lines = nonEmpty(raw);
    return [Number(lines[0]), lines.slice(2)];
  },
  // 首行 n m，第二行质数列表
  '统计特殊数字': raw => {
    const lines = nonEmpty(raw);
    const n = BigInt(splitNumbers(lines[0])[0]).toString();
    return [n, parseArray('string[]', lines[1])];
  },
  // 首行 waterLevel rows cols，其后矩阵
  '抗洪救灾': raw => {
    const lines = nonEmpty(raw);
    const [water, rows, cols] = splitNumbers(lines[0]).map(Number);
    return [water, rows, cols, parseRows(lines.slice(1).join('\n'), 'int[][]')];
  }
};

/* ---------- 构建 ---------- */

const pack = { generatedAt: new Date().toISOString(), total: DATA.collections.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.questions.length, 0), 0), problems: {} };
const stats = { func: 0, acm: 0, downgraded: [], skippedExamples: 0, funcSamples: [] };

for (const c of DATA.collections) {
  for (const g of c.groups) {
    for (const q of g.questions) {
      const examples = (q.examples || []).filter(e => e && typeof e.input === 'string');
      const usable = [];
      for (const e of examples) {
        if (!String(e.expectedOutput || '').trim()) { stats.skippedExamples++; continue; }
        usable.push(e);
      }
      const acmCases = usable.map(e => ({ input: e.input, expected: String(e.expectedOutput).replace(/\r/g, '').trim() }));

      const sig = q.method ? parseSignature(q.method) : null;
      let typeOk = !!sig && SUPPORTED_TYPES.has(sig.ret) && sig.params.every(p => SUPPORTED_TYPES.has(p.type));
      let entry = null;
      let reason = '';

      if (sig && !typeOk) reason = '签名包含暂不支持的 Java 类型';
      if (typeOk) {
        if (!usable.length) {
          reason = '没有带期望输出的示例';
        } else {
          try {
            const cases = [];
            for (let i = 0; i < usable.length; i++) {
              const e = usable[i];
              const adapter = ADAPTERS[q.title];
              const args = adapter ? adapter(e.input) : parseArgs(q, sig, e.input);
              if (args.length !== sig.params.length) {
                throw new Error(`示例 ${i + 1} 解析出 ${args.length} 个参数，与签名 ${sig.params.length} 个不一致`);
              }
              const expected = parseExpected(sig.ret, e.expectedOutput);
              if (expected == null) throw new Error(`示例 ${i + 1} 期望输出无法解析：${JSON.stringify(String(e.expectedOutput).slice(0, 40))}`);
              cases.push({ index: i + 1, input: e.input.replace(/\r/g, '').trim(), args, expected, expectedText: String(e.expectedOutput).replace(/\r/g, '').trim() });
            }
            entry = { mode: 'func', name: sig.name, params: sig.params, ret: sig.ret, cases, skipped: examples.length - usable.length };
          } catch (err) {
            reason = err.message;
          }
        }
      }

      if (!entry) {
        entry = { mode: 'acm', reason: sig ? (reason || '无法自动映射输入参数') : '', cases: acmCases, skipped: examples.length - usable.length };
        stats.acm++;
        if (sig) stats.downgraded.push({ title: q.title, id: q.id, reason: entry.reason });
      } else {
        stats.func++;
        if (VERBOSE) stats.funcSamples.push({ title: q.title, name: sig.name, params: sig.params, firstArgs: entry.cases[0]?.args, firstExpected: entry.cases[0]?.expected });
      }

      pack.problems[q.id] = entry;
    }
  }
}

await fs.writeFile(path.join(ROOT, 'testcases.json'), JSON.stringify(pack, null, 1), 'utf8');

console.log(`已生成 testcases.json：共 ${pack.total} 题`);
console.log(`  函数模式 ${stats.func} 题 · ACM 模式 ${stats.acm} 题（其中签名降级 ${stats.downgraded.length} 题）`);
console.log(`  跳过无期望输出的示例 ${stats.skippedExamples} 个`);
if (stats.downgraded.length) {
  console.log('  降级清单：');
  for (const d of stats.downgraded) console.log(`    - ${d.title}：${d.reason}`);
}
if (VERBOSE) {
  console.log('\n函数模式首例参数抽样：');
  for (const s of stats.funcSamples) {
    console.log(`  ${s.title} | ${s.name}(${s.params.map(p => p.type + ' ' + p.name).join(', ')})`);
    console.log(`    args=${JSON.stringify(s.firstArgs)}`);
    console.log(`    expected=${s.firstExpected}`);
  }
}
