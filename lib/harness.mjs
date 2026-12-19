// Java 函数调用壳生成：把参数以字面量内联进 Main.java，按用例序号调用用户 Solution
export const SUPPORTED_TYPES = new Set([
  'void', 'char',
  'int', 'long', 'double', 'boolean',
  'string', 'string[]', 'string[][]',
  'int[]', 'int[][]',
  'long[]', 'double[]',
  'char[]', 'char[][]',
  'list<int>', 'list<long>', 'list<double>', 'list<boolean>', 'list<string>',
  'list<list<int>>', 'list<list<string>>',
  'tree', 'node', 'node[]'
]);

const BOXED = { int: 'Integer', long: 'Long', double: 'Double', boolean: 'Boolean', char: 'Character', string: 'String' };

const LONG_MAX = '9223372036854775807';
const LONG_MIN = '-9223372036854775808';

export function javaType(t) {
  if (!t) return null;
  if (t === 'void') return 'void';
  if (t === 'tree') return 'TreeNode';
  if (t === 'node') return 'ListNode';
  if (t === 'char') return 'char';
  if (t === 'string') return 'String';
  if (t === 'boolean') return 'boolean';
  if (t === 'int' || t === 'long' || t === 'double') return t;
  if (t.startsWith('list<') && t.endsWith('>')) {
    const inner = t.slice(5, -1);
    const innerJava = inner.startsWith('list<') ? javaType(inner) : BOXED[inner];
    return innerJava ? `List<${innerJava}>` : null;
  }
  if (t.endsWith('[]')) {
    const inner = javaType(t.slice(0, -2));
    return inner ? inner + '[]' : null;
  }
  return null;
}

function javaString(s) {
  return '"' + String(s)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t') + '"';
}

function arrayBody(type, value) {
  const inner = type.slice(0, -2);
  const items = Array.isArray(value) ? value : [];
  return '{' + items.map(v =>
    inner.endsWith('[]') ? arrayBody(inner, v) : javaLiteral(inner, v)
  ).join(',') + '}';
}

function javaChar(value) {
  const s = String(value ?? '');
  if (s.length !== 1) throw new Error('char 必须是单个字符: ' + JSON.stringify(s));
  if (s === "'") return "'\\''";
  if (s === '\\') return "'\\\\'";
  if (s === '\n') return "'\\n'";
  if (s === '\t') return "'\\t'";
  return `'${s}'`;
}

export function javaLiteral(type, value) {
  switch (type) {
    case 'int': {
      const n = Number(value);
      if (!Number.isInteger(n) || n < -2147483648 || n > 2147483647) throw new Error('int 越界: ' + value);
      return String(n);
    }
    case 'long': {
      const s = String(value);
      if (!/^-?\d+$/.test(s)) throw new Error('long 非法: ' + value);
      const big = BigInt(s);
      if (big > BigInt(LONG_MAX) || big < BigInt(LONG_MIN)) throw new Error('long 越界: ' + value);
      return big.toString() + 'L';
    }
    case 'double': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error('double 非法: ' + value);
      return String(n) + 'd';
    }
    case 'boolean':
      return value ? 'true' : 'false';
    case 'char':
      return javaChar(value);
    case 'string':
      return javaString(value == null ? '' : value);
    case 'tree': {
      if (!Array.isArray(value)) throw new Error('tree 需要层序数组');
      return `buildTree(new Integer[]{${value.map(v => v == null ? 'null' : String(v)).join(',')}})`;
    }
    case 'node': {
      if (!Array.isArray(value)) throw new Error('node 需要数组');
      return `buildList(new int[]{${value.map(v => String(v)).join(',')}})`;
    }
    default:
      if (type.startsWith('list<') && type.endsWith('>')) {
        const inner = type.slice(5, -1);
        const items = Array.isArray(value) ? value : [];
        if (!items.length) return 'new ArrayList<>()';
        return `new ArrayList<${javaType(inner)}>(Arrays.asList(${items.map(v => javaLiteral(inner, v)).join(',')}))`;
      }
      if (type.endsWith('[]')) {
        return `new ${javaType(type)}${arrayBody(type, value)}`;
      }
      throw new Error('不支持的参数类型: ' + type);
  }
}

const JSON_HELPER = `
class Json {
    static String q(String s) {
        StringBuilder b = new StringBuilder("\\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\\\\""); break;
                case '\\\\': b.append("\\\\\\\\"); break;
                case '\\n': b.append("\\\\n"); break;
                case '\\r': b.append("\\\\r"); break;
                case '\\t': b.append("\\\\t"); break;
                case '\\b': b.append("\\\\b"); break;
                case '\\f': b.append("\\\\f"); break;
                default:
                    if (c < 0x20) b.append(String.format("\\\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append("\\"").toString();
    }
    static String s(int v) { return Integer.toString(v); }
    static String s(long v) { return Long.toString(v); }
    static String s(double v) { return Double.toString(v); }
    static String s(boolean v) { return Boolean.toString(v); }
    static String s(String v) { return v == null ? "null" : v; }
    static String s(int[] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(a[i]); }
        return b.append(']').toString();
    }
    static String s(long[] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(a[i]); }
        return b.append(']').toString();
    }
    static String s(double[] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(a[i]); }
        return b.append(']').toString();
    }
    static String s(String[] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(a[i] == null ? "null" : q(a[i])); }
        return b.append(']').toString();
    }
    static String s(int[][] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(s(a[i])); }
        return b.append(']').toString();
    }
    static String s(long[][] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(s(a[i])); }
        return b.append(']').toString();
    }
    static String s(String[][] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(s(a[i])); }
        return b.append(']').toString();
    }
    static String s(List<?> a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.size(); i++) {
            if (i > 0) b.append(',');
            Object v = a.get(i);
            if (v == null) b.append("null");
            else if (v instanceof List) b.append(s((List<?>) v));
            else if (v instanceof String) b.append(q((String) v));
            else b.append(v.toString());
        }
        return b.append(']').toString();
    }
}
`;

const LIST_NODE_CLASS = 'class ListNode { int val; ListNode next; ListNode(int val) { this.val = val; } }';
const TREE_NODE_CLASS = 'class TreeNode { int val; TreeNode left, right; TreeNode(int val) { this.val = val; } }';

const LIST_BUILDER = `    static ListNode buildList(int[] a) {
        ListNode dummy = new ListNode(0), t = dummy;
        for (int v : a) { t.next = new ListNode(v); t = t.next; }
        return dummy.next;
    }`;

const TREE_BUILDER = `    static TreeNode buildTree(Integer[] a) {
        if (a.length == 0 || a[0] == null) return null;
        TreeNode root = new TreeNode(a[0]);
        Deque<TreeNode> q = new ArrayDeque<>();
        q.add(root);
        int i = 1;
        while (!q.isEmpty() && i < a.length) {
            TreeNode cur = q.poll();
            if (i < a.length) { if (a[i] != null) { cur.left = new TreeNode(a[i]); q.add(cur.left); } i++; }
            if (i < a.length) { if (a[i] != null) { cur.right = new TreeNode(a[i]); q.add(cur.right); } i++; }
        }
        return root;
    }`;

const LIST_SERIALIZER = `    static String s(ListNode head) {
        StringBuilder b = new StringBuilder("[");
        ListNode p = head;
        boolean first = true;
        while (p != null) { if (!first) b.append(','); first = false; b.append(p.val); p = p.next; }
        return b.append(']').toString();
    }`;

const TREE_SERIALIZER = `    static String s(TreeNode root) {
        if (root == null) return "[]";
        List<String> out = new ArrayList<>();
        Deque<TreeNode> q = new LinkedList<>();
        q.add(root);
        while (!q.isEmpty()) {
            TreeNode n = q.poll();
            if (n == null) { out.add("null"); continue; }
            out.add(String.valueOf(n.val));
            q.add(n.left);
            q.add(n.right);
        }
        while (!out.isEmpty() && out.get(out.size() - 1).equals("null")) out.remove(out.size() - 1);
        return "[" + String.join(",", out) + "]";
    }`;

export function genHarness(problem) {
  const { name, params, ret, cases } = problem;
  const retType = javaType(ret);
  if (!retType) throw new Error('不支持的返回类型: ' + ret);
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error('非法方法名: ' + name);

  const needTree = ret === 'tree' || params.some(p => p.type === 'tree');
  const needNode = ret === 'node' || params.some(p => p.type === 'node' || p.type === 'node[]');

  const out = [];
  out.push('import java.util.*;');
  out.push('');
  if (needNode) out.push(LIST_NODE_CLASS);
  if (needTree) out.push(TREE_NODE_CLASS);
  out.push('public class Main {');
  out.push('    static Solution sol = new Solution();');
  out.push('');
  out.push('    public static void main(String[] argv) throws Exception {');
  out.push('        int idx = Integer.parseInt(argv[0]);');
  out.push('        switch (idx) {');

  cases.forEach((c, i) => {
    out.push(`            case ${i}: {`);
    params.forEach((p, j) => {
      out.push(`                ${javaType(p.type)} v${j} = ${javaLiteral(p.type, c.args[j])};`);
    });
    const call = `sol.${name}(${params.map((_, j) => 'v' + j).join(', ')})`;
    if (retType === 'void') {
      if (!params.length) throw new Error('void 方法至少需要一个可输出的参数');
      out.push(`                ${call};`);
      out.push('                System.out.println("__RESULT__" + Json.s(v0));');
    } else {
      out.push(`                ${retType} r = ${call};`);
      out.push('                System.out.println("__RESULT__" + Json.s(r));');
    }
    out.push('                break;');
    out.push('            }');
  });

  out.push('            default: throw new IllegalArgumentException("bad case index: " + idx);');
  out.push('        }');
  out.push('    }');
  if (needNode) out.push(LIST_BUILDER);
  if (needTree) out.push(TREE_BUILDER);
  out.push('}');
  let helper = JSON_HELPER;
  const extras = [];
  if (needNode) extras.push(LIST_SERIALIZER);
  if (needTree) extras.push(TREE_SERIALIZER);
  if (extras.length) helper = helper.replace(/\n}\s*$/, '\n' + extras.join('\n') + '\n}');
  out.push(helper);
  return out.join('\n');
}
