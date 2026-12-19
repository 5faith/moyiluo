// 函数签名解析：既支持数据里的 DSL（name(a: int) -> int），也支持编辑器里的整段 Java 代码
export function javaTypeToDsl(java) {
  const t = String(java || '').replace(/\s+/g, ' ').trim().replace(/\s*\[\s*\]/g, '[]');
  if (!t) return null;
  const scalar = {
    void: 'void', int: 'int', long: 'long', double: 'double', boolean: 'boolean',
    char: 'char', String: 'string', 'java.lang.String': 'string',
    Integer: 'int', Long: 'long', Double: 'double', Boolean: 'boolean', Character: 'char',
    TreeNode: 'tree', ListNode: 'node', Node: 'randomnode'
  };
  if (Object.prototype.hasOwnProperty.call(scalar, t)) return scalar[t];
  const lm = /^List\s*<(.+)>$/.exec(t);
  if (lm) {
    const inner = javaTypeToDsl(lm[1].trim());
    return inner ? `list<${inner}>` : null;
  }
  if (t.endsWith('[]')) {
    const inner = javaTypeToDsl(t.slice(0, -2));
    return inner ? inner + '[]' : null;
  }
  return null;
}

export function parseMethodString(method) {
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
    const ptype = normalizeType(p.slice(idx + 1).trim());
    if (!pname || !ptype) return null;
    params.push({ name: pname, type: ptype });
  }
  return { name, params, ret: normalizeType(ret.trim()) };
}

function normalizeType(t) {
  if (!t) return null;
  if (/^[a-z]+(\[\])*$/.test(t) || t.startsWith('list<') || t === 'treevalue') return t;
  return javaTypeToDsl(t) || t;
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let buf = '';
  for (const ch of text) {
    if (ch === '<' || ch === '[' || ch === '(') depth++;
    if (ch === '>' || ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(buf);
      buf = '';
    } else buf += ch;
  }
  if (buf.trim()) parts.push(buf);
  return parts;
}

function parseJavaParams(text) {
  const params = [];
  for (const raw of splitTopLevel(text)) {
    const p = raw.trim();
    if (!p) continue;
    // 形如：int[] nums / String text / int[][] matrix
    const m = /^(.*?)\s+([A-Za-z_$][\w$]*)$/.exec(p);
    if (!m) return null;
    const type = javaTypeToDsl(m[1]);
    if (!type) return null;
    params.push({ name: m[2], type });
  }
  return params;
}

export function parseJavaStarter(code) {
  if (!code || typeof code !== 'string') return null;
  let src = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
  const classMatch = /class\s+([A-Za-z_$][\w$]*)/.exec(src);
  const className = classMatch ? classMatch[1] : null;
  // 设计类题目（MinStack / Trie / LRU 等）不是单方法结构，暂不按函数模式处理
  if (className && className !== 'Solution') return null;

  const re = /(?:(public|private|protected)\s+)?(?:static\s+)?(?:final\s+)?([A-Za-z_$][\w$]*(?:\s*<[^;{}()]*>)?(?:\s*\[\s*\])*)\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:throws\s+[\w.,\s]+)?\{/g;
  const candidates = [];
  let m;
  while ((m = re.exec(src))) {
    const [, modifier, ret, name, rawParams] = m;
    if (name === className || name === 'main') continue;
    const retDsl = javaTypeToDsl(ret);
    if (!retDsl) continue;
    const params = parseJavaParams(rawParams);
    if (!params) continue;
    candidates.push({ name, params, ret: retDsl, isPublic: modifier === 'public' });
  }
  if (!candidates.length) return null;
  return candidates.find(c => c.isPublic) || candidates[0];
}

export function formatSignature(sig) {
  if (!sig) return '';
  // cycle 只是判题器构造带环链表的内部参数类型，对使用者仍显示为 node
  const DISPLAY = { cycle: 'node' };
  return `${sig.name}(${sig.params.map(p => `${p.name}: ${DISPLAY[p.type] || p.type}`).join(', ')}) -> ${sig.ret}`;
}
