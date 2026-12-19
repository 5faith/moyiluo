// 生成判题用例：读取 SQLite 题库，把示例转成函数模式 / ACM 用例并写回数据库
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_TYPES } from '../lib/harness.mjs';
import { parseMethodString, parseJavaStarter, formatSignature } from '../lib/signature.mjs';
import { openDatabase } from '../db/init.mjs';
import { writeSeed } from '../db/dump.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERBOSE = process.argv.includes('--verbose');
const INT_RE = /^-?\d+$/;

/* ---------- 从数据库读取题库 ---------- */

const db = openDatabase();
const exRows = db.prepare('SELECT * FROM examples ORDER BY question_id, sort').all();
const exByQ = new Map();
for (const e of exRows) {
  if (!exByQ.has(e.question_id)) exByQ.set(e.question_id, []);
  exByQ.get(e.question_id).push({
    input: e.input ?? '',
    expectedOutput: e.expected_output ?? '',
    explanation: e.explanation ?? ''
  });
}
const qRows = db.prepare('SELECT * FROM questions ORDER BY collection_id, group_id, sort').all();
const gRows = db.prepare('SELECT * FROM groups ORDER BY collection_id, sort').all();
const cRows = db.prepare('SELECT * FROM collections ORDER BY sort').all();

const DATA = {
  collections: cRows.map(c => ({
    id: c.id,
    title: c.title,
    subtitle: c.subtitle || '',
    groups: gRows.filter(g => g.collection_id === c.id).map(g => ({
      id: g.id,
      title: g.title,
      desc: g.description || '',
      questions: qRows
        .filter(q => q.collection_id === c.id && q.group_id === g.id)
        .map(q => ({
          id: q.id,
          title: q.title,
          method: q.method || '',
          input: q.input || '',
          starterCode: q.starter_code || '',
          tags: JSON.parse(q.tags || '[]'),
          examples: exByQ.get(q.id) || []
        }))
    }))
  }))
};

/* ---------- 函数签名（method 优先，其次 starterCode） ---------- */

function signatureOf(q) {
  if (q.method) return parseMethodString(q.method);
  if (q.starterCode) return parseJavaStarter(q.starterCode);
  return null;
}

// 题目说明的参数名优先：让函数签名与题目描述、示例中的叫法保持一致
function docParamNames(q, sig) {
  if (!sig) return null;
  const names = [...String(q.input || '').matchAll(/^[•\-*]\s*([A-Za-z_$][\w$]*)\s*[：:]/gm)].map(m => m[1]);
  if (names.length !== sig.params.length) return null;
  if (new Set(names).size !== names.length) return null;
  return names;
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

function parseChars(text) {
  const s = String(text).trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!s) return [];
  const toks = s.includes(' ') || s.includes(',') ? s.split(/[\s,]+/) : Array.from(s);
  return toks.filter(Boolean);
}

function parseCharRows(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.map(parseChars);
}

function parseTree(text) {
  const toks = text.split(/\s+/).map(t => t.trim()).filter(Boolean);
  const arr = toks.map(t => (t === '#' || t === 'null') ? null : Number(t));
  while (arr.length && arr[arr.length - 1] === null) arr.pop();
  return arr;
}

function parseNode(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  let body = lines.join(' ');
  if (lines.length >= 2 && INT_RE.test(lines[0]) && splitNumbers(lines.slice(1).join(' ')).length === Number(lines[0])) {
    body = lines.slice(1).join(' ');
  }
  return splitNumbers(body).map(t => Number(t));
}

function parseArray(type, text) {
  if (type === 'string[]') {
    const t = text.trim();
    const unquote = x => (x.length >= 2 && x.startsWith('"') && x.endsWith('"')) ? x.slice(1, -1) : x;
    if (!t || t === '[]') return [];
    if (t.includes(',')) return t.split(',').map(x => unquote(x.trim()));
    if (t.includes('\n')) return t.split('\n').map(x => unquote(x.trim())).filter(Boolean);
    return t.split(/\s+/).filter(Boolean).map(unquote);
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
  if (type === 'char[]') return parseChars(text);
  if (type === 'char[][]') return parseCharRows(text);
  if (type === 'list<int>') return parseIntArray(text, 'int');
  if (type === 'list<long>') return parseIntArray(text, 'long');
  if (type === 'list<double>') {
    return splitNumbers(text).map(t => {
      const n = Number(t);
      if (!Number.isFinite(n)) throw new Error('double 非法：' + t);
      return n;
    });
  }
  if (type === 'list<string>') return parseArray('string[]', text);
  if (type === 'list<list<int>>') return parseRows(text, 'int[][]');
  if (type === 'list<list<string>>') return parseRows(text, 'string[][]');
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
  if (type === 'char') {
    const chars = parseChars(t);
    if (chars.length !== 1) throw new Error('char 非法');
    return chars[0];
  }
  if (type === 'tree') return parseTree(t);
  if (type === 'node') return parseNode(t);
  return parseArray(type, text);
}

function stripFirstLine(lines) {
  return lines.slice(1);
}

function parseSingleParam(type, text) {
  let lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (type === 'string') return lines.join('\n');
  if (type === 'tree') return parseTree(lines.join(' '));
  if (type === 'node') return parseNode(text);
  if (type === 'char[]') return parseChars(lines.join(''));
  if ((type === 'int[]' || type === 'long[]' || type === 'double[]' || type === 'list<int>' || type === 'list<long>' || type === 'list<double>') && lines.length === 1 && lines[0] === '0') {
    return [];
  }
  if (type === 'char[][]') {
    if (lines.length >= 2) {
      const head = lines[0].split(/[\s,]+/).filter(Boolean);
      if (head.length === 2 && head.every(x => INT_RE.test(x))) {
        const n = Number(head[0]);
        const m = Number(head[1]);
        const rest = stripFirstLine(lines);
        const rows = rest.map(parseChars);
        if (rest.length === n && rows.every(r => r.length === m)) lines = rest;
      }
    }
    return parseCharRows(lines.join('\n'));
  }
  if (type === 'string[]' || type === 'list<string>') {
    if (lines.length >= 2 && INT_RE.test(lines[0])) {
      const n = Number(lines[0]);
      const rest = lines.slice(1);
      if (rest.join(' ').split(/\s+/).filter(Boolean).length === n) lines = rest;
    }
    return parseArray(type, lines.join('\n'));
  }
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
          // 首行给了 "m n" 时行结构已经确定，直接返回，避免单行矩阵又被按空格拆成多行
          if (rest.length === n && rows.every(r => r.length === m)) return rows;
        } catch {}
      }
    }
    return parseRows(lines.join('\n'), type);
  }
  if (type === 'int[]' || type === 'long[]' || type === 'double[]' || type === 'list<int>' || type === 'list<long>' || type === 'list<double>') {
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
  // 单个字符串参数：题库示例常写成 { "参数名": "值" } 的 JSON 对象，直接取出该字段
  if (sig.params.length === 1 && sig.params[0].type === 'string' && text.trim().startsWith('{')) {
    try {
      const obj = parseJson(text);
      const v = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj[sig.params[0].name] : undefined;
      if (v && v.t === 'str') return [v.raw];
    } catch {}
  }
  const jsonLike = text.trim().startsWith('{') && !(sig.params.length === 1 && sig.params[0].type === 'string');
  if (jsonLike) {
    const obj = parseJson(text);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('输入不是对象');
    return sig.params.map(p => {
      if (!(p.name in obj)) throw new Error('缺少参数 ' + p.name);
      return fromJson(obj[p.name], p.type);
    });
  }
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new Error('输入为空');

  // [字符串, 字符串]：首行可能为空字符串（如 "" 与 "grid"）
  if (sig.params.length === 2 && sig.params.every(p => p.type === 'string')) {
    const raw = text.split('\n').map(l => l.trim());
    while (raw.length && raw[raw.length - 1] === '') raw.pop();
    if (raw.length === 2) return [raw[0], raw[1]];
  }
  if (sig.params.length === 1) return [parseSingleParam(sig.params[0].type, text)];

  const types = sig.params.map(p => p.type);
  const isArr = t => t.endsWith('[]');

  // [数组, 单个整数]：首行 "n k"，下一行 n 个数
  if (types.length === 2 && isArr(types[0]) && types[1] === 'int' && lines.length === 2) {
    const head = splitNumbers(lines[0]);
    if (head.length === 2 && INT_RE.test(head[0])) {
      const n = Number(head[0]);
      if (splitNumbers(lines[1]).length === n) {
        return [parseArray(types[0], lines[1]), Number(head[1])];
      }
    }
  }

  // [矩阵, 单个整数]：首行 "m n target"
  if (types.length === 2 && types[0] === 'int[][]' && types[1] === 'int') {
    const head = splitNumbers(lines[0]);
    if (head.length === 3 && head.every(x => INT_RE.test(x))) {
      const [m, , target] = head.map(Number);
      const rest = lines.slice(1);
      if (rest.length === m) return [parseRows(rest.join('\n'), 'int[][]'), target];
    }
  }

  // [数组, 数组]：两段 "n + 一行"，允许第一段为空
  if (types.length === 2 && isArr(types[0]) && isArr(types[1])) {
    const n1 = Number(lines[0]);
    // 首行是长度、次行是同为 0 的长度行（两侧都是空数组，值行被 trim 掉）
    if (lines.length === 2 && lines[0] === '0' && lines[1] === '0') return [[], []];
    if (lines.length === 4 && splitNumbers(lines[1]).length === n1 && Number(lines[2]) === splitNumbers(lines[3]).length) {
      return [parseArray(types[0], lines[1]), parseArray(types[1], lines[3])];
    }
    if (lines.length === 3 && n1 === 0) {
      return [[], parseArray(types[1], lines[2])];
    }
  }

  // [整数, 矩阵]：首行 "n m"，其后 m 行
  if (types.length === 2 && types[0] === 'int' && types[1] === 'int[][]') {
    const head = splitNumbers(lines[0]);
    if (head.length === 2) {
      const [n, m] = head.map(Number);
      const rest = lines.slice(1);
      if (rest.length === m) return [n, parseRows(rest.join('\n'), 'int[][]')];
    }
  }

  // [字符串, 字符串数组]：s、n、词典行（s 可能为空行，故用保留空行的 rawLines）
  if (types.length === 2 && types[0] === 'string' && (types[1] === 'string[]' || types[1] === 'list<string>')) {
    const rl = rawLines(text);
    if (rl.length === 3) return [rl[0], parseArray(types[1], rl[2])];
  }

  // [树, 整数]：首行 k，第二行层序
  if (types.length === 2 && types[0] === 'tree' && types[1] === 'int' && lines.length === 2) {
    return [parseTree(lines[1]), Number(lines[0])];
  }

  // [链表, 整数]：首行 n k，第二行 n 个数
  if (types.length === 2 && types[0] === 'node' && types[1] === 'int' && lines.length === 2) {
    const head = splitNumbers(lines[0]);
    if (head.length === 2) return [parseNode(lines[1]), Number(head[1])];
  }

  // [链表, 链表]：两段 "n + 一行"
  if (types.length === 2 && types[0] === 'node' && types[1] === 'node') {
    if (lines.length === 3) {
      const head = splitNumbers(lines[0]);
      if (head.length === 2) {
        const [n1, n2] = head.map(Number);
        if (n1 === 0) return [[], parseNode(lines[2])];
        if (n2 === 0) return [parseNode(lines[1]), []];
        if (splitNumbers(lines[1]).length === n1 && splitNumbers(lines[2]).length === n2) {
          return [parseNode(lines[1]), parseNode(lines[2])];
        }
      }
    }
    if (lines.length === 4) {
      const n1 = Number(lines[0]);
      const n2 = Number(lines[2]);
      if (splitNumbers(lines[1]).length === n1 && splitNumbers(lines[3]).length === n2) {
        return [parseNode(lines[1]), parseNode(lines[3])];
      }
    }
    if (lines.length === 2) {
      const head = splitNumbers(lines[0]);
      if (head.length === 2 && Number(head[0]) === 0) return [[], parseNode(lines[1])];
      if (head.length === 2 && Number(head[1]) === 0) return [parseNode(lines[1]), []];
    }
  }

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

function parseExpected(ret, raw, opts = {}) {
  const t = raw.replace(/\r/g, '').replace(/^\uFEFF/, '').trim();
  if (!t) return null;

  if (ret === 'string') return t;
  if (ret === 'boolean') {
    if (t === 'true' || t === 'false') return t;
    if (t === 'YES' || t === 'yes') return 'true';
    if (t === 'NO' || t === 'no') return 'false';
    return null;
  }
  if (ret === 'int') return INT_RE.test(t) ? String(Number(t)) : null;
  if (ret === 'long') return INT_RE.test(t) ? BigInt(t).toString() : null;
  if (ret === 'double') {
    const n = Number(t.replace(/\s+/g, ''));
    return Number.isFinite(n) ? String(n) : null;
  }
  if (ret === 'ulong[]') {
    const s = t.replace(/^\[/, '').replace(/\]$/, '').trim();
    const toks = s ? s.split(/[\s,]+/).filter(Boolean) : [];
    return '[' + toks.map(x => BigInt(x).toString()).join(',') + ']';
  }
  if (ret === 'char') return t.length === 1 ? t : null;
  if (ret === 'tree') {
    const toks = t.split(/\s+/).filter(Boolean);
    const arr = toks.map(x => (x === '#' || x === 'null') ? null : (INT_RE.test(x) ? Number(x) : null));
    while (arr.length && arr[arr.length - 1] === null) arr.pop();
    return '[' + arr.map(x => x === null ? 'null' : x).join(',') + ']';
  }
  if (ret === 'node') {
    if (t === '#') return '[]';
    return parseExpected('int[]', t);
  }
  if (ret === 'randomnode') {
    const rows = t.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.split(/[\s,]+/).filter(Boolean).map(Number));
    return JSON.stringify(rows);
  }
  if (ret === 'list<int>' || ret === 'list<long>') return parseExpected(ret === 'list<long>' ? 'long[]' : 'int[]', t);
  if (ret === 'list<string>') return parseExpected('string[]', t, opts);
  if (ret === 'list<list<int>>') {
    // 题库「自测输出展示」里 "[]" 表示唯一的空组合（返回值为 [[]]），与空列表区分不了，按约定转成 [[]]
    if (t === '[]') return '[[]]';
    if (t.startsWith('[')) {
      try {
        const arr = parseJson(t);
        if (Array.isArray(arr)) return JSON.stringify(arr.map(row => row.map(v => Number(numberText(v)))));
      } catch {}
    }
    const rows = t.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const s = l.replace(/^\[/, '').replace(/\]$/, '');
      return s ? s.split(/[\s,]+/).filter(Boolean).map(Number) : [];
    });
    return JSON.stringify(rows);
  }
  if (ret === 'list<list<string>>') {
    const unquote = x => (x.length >= 2 && x.startsWith('"') && x.endsWith('"')) ? x.slice(1, -1) : x;
    const rows = t.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.split(/[\s,]+/).filter(Boolean).map(unquote));
    return rows.length ? JSON.stringify(rows) : null;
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
    // 一行里可能只放一行数据（"-3 4"），也可能是空格分隔的多行（"1,6 8,15"）
    const rowTexts = l => {
      const s = l.trim();
      if (!s) return [];
      return s.includes(',') && /\s/.test(s) ? s.split(/\s+/).filter(Boolean) : [s];
    };
    const rows = t.split('\n').map(x => x.trim()).filter(Boolean).flatMap(x => rowTexts(x).map(y => splitRow(y, false)));
    if (!rows.length) return null;
    return '[' + rows.map(r => '[' + r.join(',') + ']').join(',') + ']';
  }

  if (ret === 'string[]') {
    const unquote = x => (x.length >= 2 && x.startsWith('"') && x.endsWith('"')) ? x.slice(1, -1) : x;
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
      // 有的题展示成单行空格分隔的多个结果，有的题结果本身就含空格（如 "/api 4"），只能逐题声明
      else if (opts.splitTokens) items = t.split(/\s+/).filter(Boolean);
      else items = [t];
    }
    return '[' + items.map(x => JSON.stringify(unquote(x))).join(',') + ']';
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

// 带环链表题的实例化参数：[节点值数组, 入环下标]
function cycleArgs(raw) {
  const lines = nonEmpty(raw);
  const [n, entry] = splitNumbers(lines[0]).map(Number);
  const values = splitNumbers(lines[1] || '').slice(0, n).map(Number);
  return [[values, entry]];
}

// 这两个题的参数需要成环，用 cycle 类型代替普通 node；入环题的期望答案按入环下标判
const CYCLE_IDS = new Set(['hot100:linked-list-cycle', 'hot100:linked-list-cycle-ii']);

const ADAPTERS = {
  // 环形链表类：首行 n entry，第二行 n 个节点值；判题器按 cycle 类型把尾节点接回 entry 下标
  '环形链表': cycleArgs,
  '环形链表 II': cycleArgs,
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
  },
  // 首行 m n，第二行单词，其后 m 行字符网格
  '单词搜索': raw => {
    const lines = nonEmpty(raw);
    const m = Number(splitNumbers(lines[0])[0]);
    return [parseCharRows(lines.slice(2, 2 + m).join('\n')), lines[1]];
  },
  // 二叉树守卫：层序用逗号分隔
  '二叉树守卫': raw => [parseTree(String(raw).replace(/,/g, ' '))],
  // 最近公共祖先：首行 p q，第二行层序
  '二叉树的最近公共祖先': raw => {
    const lines = nonEmpty(raw);
    const [p, q] = splitNumbers(lines[0]).map(Number);
    return [parseTree(lines[1]), p, q];
  },
  // 合并 K 个链表：首行 k，其后每行 "n + n 个值"
  '合并 K 个升序链表': raw => {
    const lines = nonEmpty(raw);
    const k = Number(lines[0]);
    const lists = [];
    for (let i = 1; i <= k; i++) {
      const toks = splitNumbers(lines[i] || '');
      const n = toks.length ? Number(toks[0]) : 0;
      lists.push(toks.slice(1, 1 + n).map(Number));
    }
    return [lists];
  },
  // 随机链表：首行 n，其后每行 "值 random 下标"
  '随机链表的复制': raw => {
    const lines = nonEmpty(raw);
    const n = Number(lines[0]);
    return [lines.slice(1, 1 + n).map(l => splitNumbers(l).map(Number))];
  },
  // 相交链表：三行分别为前缀 A、前缀 B、共享后缀
  '相交链表': raw => {
    const lines = nonEmpty(raw);
    const seg = line => {
      const toks = splitNumbers(line || '');
      const k = toks.length ? Number(toks[0]) : 0;
      return toks.slice(1, 1 + k).map(Number);
    };
    return [seg(lines[0] || '0'), seg(lines[1] || '0'), seg(lines[2] || '0')];
  }
};

/* ---------- 设计类题目 ---------- */

function designArg(type, tok) {
  if (type === 'int') return /^-?\d+$/.test(tok) ? Number(tok) : (tok.length === 1 ? tok.charCodeAt(0) - 97 : Number(tok));
  if (type === 'double') return Number(tok);
  return tok;
}

function designOps(lines, spec) {
  return lines.slice(1).map(line => {
    const toks = line.split(/\s+/).filter(Boolean);
    const name = toks[0];
    const def = spec.ops[name];
    if (!def) throw new Error('未知操作：' + name);
    return { name, args: toks.slice(1).map((t, i) => designArg(def.params[i] || 'string', t)) };
  });
}

const DESIGN_SPECS = {
  'hot100:min-stack': {
    className: 'MinStack',
    ctor: [],
    ops: {
      push: { method: 'push', params: ['int'], ret: 'void' },
      pop: { method: 'pop', params: [], ret: 'void' },
      top: { method: 'top', params: [], ret: 'int' },
      min: { method: 'getMin', params: [], ret: 'int' }
    },
    parse: (raw, spec) => ({ ctor: [], ops: designOps(nonEmpty(raw), spec) })
  },
  'hot100:implement-trie-prefix-tree': {
    className: 'Trie',
    ctor: [],
    ops: {
      insert: { method: 'insert', params: ['string'], ret: 'void' },
      contains: { method: 'search', params: ['string'], ret: 'boolean' },
      prefix: { method: 'startsWith', params: ['string'], ret: 'boolean' }
    },
    parse: (raw, spec) => ({ ctor: [], ops: designOps(nonEmpty(raw), spec) })
  },
  'hot100:lru-cache': {
    className: 'LRUCache',
    ctor: ['int'],
    ops: {
      get: { method: 'get', params: ['int'], ret: 'int' },
      put: { method: 'put', params: ['int', 'int'], ret: 'void' }
    },
    parse: (raw, spec) => {
      const lines = nonEmpty(raw);
      const capacity = Number(splitNumbers(lines[0])[0]);
      return { ctor: [capacity], ops: designOps(lines, spec) };
    }
  },
  'hot100:find-median-from-data-stream': {
    className: 'MedianFinder',
    ctor: [],
    ops: {
      add: { method: 'addNum', params: ['int'], ret: 'void' },
      median: { method: 'findMedian', params: [], ret: 'double' }
    },
    parse: (raw, spec) => ({ ctor: [], ops: designOps(nonEmpty(raw), spec) })
  }
};

// 这些题的字符串数组答案会展示成单行空格分隔的多个元素
const SPLIT_TOKEN_EXPECTED = new Set(['hot100:letter-combinations-of-a-phone-number', 'hot100:generate-parentheses']);

// 输出顺序不固定的题目：只比较内容，不比较顺序
const COMPARE = {
  'hot100:3sum': 'unordered_all',
  'hot100:subsets': 'unordered_all',
  'hot100:combination-sum': 'unordered_all',
  'hot100:group-anagrams': 'unordered_all',
  'hot100:permutations': 'unordered_rows',
  'hot100:generate-parentheses': 'unordered_rows',
  'hot100:letter-combinations-of-a-phone-number': 'unordered_rows',
  'hot100:palindrome-partitioning': 'unordered_rows',
  'hot100:top-k-frequent-elements': 'topk_freq',
  'hot100:flatten-binary-tree-to-linked-list': 'ignore_null',
  'hot100:n-queens': 'queens',
  'hot100:lowest-common-ancestor-of-a-binary-tree': 'first_value',
  'hot100:intersection-of-two-linked-lists': 'first_value'
};

// 示例输出与 LeetCode 返回值结构差异过大，暂不转函数模式
const SKIP_FUNC = {};

// 这些题的空输入示例语义与 LeetCode 不一致（示例给空数组，标准答案为包含空集），跳过
const SKIP_EMPTY_INPUT = new Set(['hot100:permutations', 'hot100:subsets']);

/* ---------- 构建 ---------- */

const pack = { generatedAt: new Date().toISOString(), total: DATA.collections.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.questions.length, 0), 0), problems: {} };
const stats = { func: 0, design: 0, acm: 0, downgraded: [], skippedExamples: 0, funcSamples: [], skipDetails: [] };

for (const c of DATA.collections) {
  for (const g of c.groups) {
    for (const q of g.questions) {
      const examples = (q.examples || []).filter(e => e && typeof e.input === 'string');
      const usable = [];
      for (const e of examples) {
        if (!String(e.expectedOutput || '').trim() || !String(e.input || '').trim()) { stats.skippedExamples++; continue; }
        if (SKIP_EMPTY_INPUT.has(q.id) && e.input.trim() === '0') { stats.skippedExamples++; continue; }
        usable.push(e);
      }
      const acmCases = usable.map(e => ({ input: e.input, expected: String(e.expectedOutput).replace(/\r/g, '').trim() }));

      let entry = null;
      let reason = '';

      const design = DESIGN_SPECS[q.id];
      if (design) {
        const cases = [];
        const skippedReasons = [];
        for (let i = 0; i < usable.length; i++) {
          const e = usable[i];
          try {
            const args = design.parse(e.input, design);
            const expected = String(e.expectedOutput).replace(/\r/g, '').trim();
            cases.push({ index: i + 1, input: e.input.replace(/\r/g, '').trim(), args, expected, expectedText: expected });
          } catch (err) {
            skippedReasons.push(`示例 ${i + 1}：${err.message}`);
          }
        }
        if (!cases.length) reason = skippedReasons[0] || '没有可用示例';
        else entry = { mode: 'design', design: { className: design.className, ctor: design.ctor, ops: design.ops }, cases, skipped: examples.length - cases.length };
      }

      let sig = null;
      let typeOk = false;
      if (!entry) {
        sig = signatureOf(q);
        if (q.id === 'hot100:lowest-common-ancestor-of-a-binary-tree') {
          sig = { name: 'lowestCommonAncestor', params: [{ name: 'root', type: 'tree' }, { name: 'p', type: 'treevalue' }, { name: 'q', type: 'treevalue' }], ret: 'tree' };
        }
        if (q.id === 'csdn:163831069') {
          sig = { name: 'calculateChannelMask', params: [{ name: 'maskStrA', type: 'string' }, { name: 'maskStrB', type: 'string' }], ret: 'ulong[]' };
        }
        // 判环题需要带环的链表，参数类型换成 cycle（[节点值数组, 入环下标]）
        if (CYCLE_IDS.has(q.id)) sig = { ...sig, params: [{ name: 'head', type: 'cycle' }] };
        const docNames = docParamNames(q, sig);
        if (docNames) sig = { ...sig, params: sig.params.map((p, i) => ({ ...p, name: docNames[i] })) };
        typeOk = !!sig && SUPPORTED_TYPES.has(sig.ret) && sig.params.every(p => SUPPORTED_TYPES.has(p.type));
        reason = q.starterCode && !sig ? '无法从 starterCode 解析出受支持的方法签名' : '';
        if (sig && !typeOk) reason = '签名包含暂不支持的 Java 类型';
        if (SKIP_FUNC[q.id]) { typeOk = false; reason = SKIP_FUNC[q.id]; }
      }

      if (!entry && typeOk) {
        if (!usable.length) {
          reason = '没有带期望输出的示例';
        } else {
          const cases = [];
          const skippedReasons = [];
          const compareType = CYCLE_IDS.has(q.id) && sig.ret === 'node' ? 'int' : (sig.ret === 'void' ? (sig.params[0]?.type || 'string') : sig.ret);
          for (let i = 0; i < usable.length; i++) {
            const e = usable[i];
            try {
              const adapter = ADAPTERS[q.title];
              const adapted = adapter ? adapter(e.input) : null;
              const args = adapted || parseArgs(q, sig, e.input);
              const isJoin = q.id === 'hot100:intersection-of-two-linked-lists';
              if (isJoin && args[2].length === 0 && String(e.expectedOutput).trim() !== '#') {
                throw new Error('示例前缀与共享后缀不一致');
              }
              if (!isJoin && args.length !== sig.params.length) {
                throw new Error(`解析出 ${args.length} 个参数，与签名 ${sig.params.length} 个不一致`);
              }
              const expected = parseExpected(compareType, e.expectedOutput, { splitTokens: SPLIT_TOKEN_EXPECTED.has(q.id) });
              if (expected == null) throw new Error(`期望输出无法解析：${JSON.stringify(String(e.expectedOutput).slice(0, 40))}`);
              cases.push({ index: i + 1, input: e.input.replace(/\r/g, '').trim(), args, expected, expectedText: String(e.expectedOutput).replace(/\r/g, '').trim() });
            } catch (err) {
              skippedReasons.push(`示例 ${i + 1}：${err.message}`);
            }
          }
          if (!cases.length) {
            reason = skippedReasons[0] || '示例无法转换成函数参数';
          } else {
            entry = { mode: 'func', signature: formatSignature(sig), name: sig.name, params: sig.params, ret: sig.ret, compare: COMPARE[q.id] || 'exact', join: q.id === 'hot100:intersection-of-two-linked-lists', cases, skipped: examples.length - cases.length };
            if (VERBOSE && skippedReasons.length) {
              stats.skipDetails.push({ title: q.title, id: q.id, reasons: skippedReasons });
            }
          }
        }
      }

      if (!entry) {
        entry = { mode: 'acm', reason: sig ? (reason || '无法自动映射输入参数') : '', cases: acmCases, skipped: examples.length - usable.length };
        stats.acm++;
        if (sig) stats.downgraded.push({ title: q.title, id: q.id, reason: entry.reason });
      } else if (entry.mode === 'design') {
        stats.design++;
      } else {
        stats.func++;
        if (VERBOSE && sig) stats.funcSamples.push({ title: q.title, name: sig.name, params: sig.params, firstArgs: entry.cases[0]?.args, firstExpected: entry.cases[0]?.expected });
      }

      pack.problems[q.id] = entry;
    }
  }
}

const insProblem = db.prepare('INSERT INTO problems(question_id, mode, signature, name, ret, params, skipped, reason, compare, design, join_flag) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insCase = db.prepare('INSERT INTO testcases(question_id, idx, input, args, expected, expected_text) VALUES(?, ?, ?, ?, ?, ?)');
db.exec('BEGIN');
try {
  db.exec('DELETE FROM testcases; DELETE FROM problems;');
  for (const [qid, p] of Object.entries(pack.problems)) {
    insProblem.run(qid, p.mode, p.signature || null, p.name || null, p.ret || null, JSON.stringify(p.params || []), p.skipped || 0, p.reason || null, p.compare || 'exact', p.design ? JSON.stringify(p.design) : null, p.join ? 1 : 0);
    (p.cases || []).forEach((c, i) => {
      insCase.run(qid, i + 1, c.input ?? null, c.args === undefined ? null : JSON.stringify(c.args), c.expected ?? null, c.expectedText ?? null);
    });
  }
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}

const seedBytes = writeSeed(db, path.join(ROOT, 'db', 'seed.sql'));
const caseCount = db.prepare('SELECT COUNT(*) AS n FROM testcases').get().n;
db.close();

console.log(`已更新数据库并导出 db/seed.sql（${(seedBytes / 1024 / 1024).toFixed(2)} MB，${caseCount} 个用例）`);
console.log(`  函数模式 ${stats.func} 题 · 设计类 ${stats.design} 题 · ACM 模式 ${stats.acm} 题（其中签名降级 ${stats.downgraded.length} 题）`);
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
  if (stats.skipDetails.length) {
    console.log('\n部分示例被跳过：');
    for (const s of stats.skipDetails) console.log(`  - ${s.title}：${s.reasons.join('；')}`);
  }
}
