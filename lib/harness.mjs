// Java 函数调用壳生成：把参数以字面量内联进 Main.java，按用例序号调用用户 Solution
export const SUPPORTED_TYPES = new Set([
  'void', 'char', 'ulong',
  'int', 'long', 'double', 'boolean',
  'string', 'string[]', 'string[][]',
  'int[]', 'int[][]',
  'long[]', 'double[]',
  'ulong[]',
  'char[]', 'char[][]',
  'list<int>', 'list<long>', 'list<double>', 'list<boolean>', 'list<string>',
  'list<list<int>>', 'list<list<string>>',
  'tree', 'treevalue', 'node', 'node[]', 'randomnode', 'cycle'
]);

const BOXED = { int: 'Integer', long: 'Long', double: 'Double', boolean: 'Boolean', char: 'Character', string: 'String' };

const LONG_MAX = '9223372036854775807';
const LONG_MIN = '-9223372036854775808';

export function javaType(t) {
  if (!t) return null;
  if (t === 'void') return 'void';
  if (t === 'tree' || t === 'treevalue') return 'TreeNode';
  if (t === 'node' || t === 'cycle') return 'ListNode';
  if (t === 'randomnode') return 'Node';
  if (t === 'ulong') return 'long';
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
    case 'ulong':
      return `Long.parseUnsignedLong("${String(value)}")`;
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
    case 'cycle': {
      if (!Array.isArray(value) || value.length !== 2 || !Array.isArray(value[0])) {
        throw new Error('cycle 需要 [节点值数组, 入环下标]');
      }
      const vals = value[0].map(v => String(v)).join(',');
      const entry = Number(value[1]);
      if (!Number.isInteger(entry)) throw new Error('cycle 入环下标必须是整数: ' + value[1]);
      return `buildCycle(new int[]{${vals}}, ${entry})`;
    }
    case 'randomnode': {
      if (!Array.isArray(value)) throw new Error('randomnode 需要 [值, random 下标] 数组');
      return `buildRandom(new int[][]{${value.map(p => `new int[]{${p[0]},${p[1]}}`).join(',')}})`;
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
    static String sUnsigned(long[] a) {
        if (a == null) return "null";
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.length; i++) { if (i > 0) b.append(','); b.append(Long.toUnsignedString(a[i])); }
        return b.append(']').toString();
    }
}
`;

const LIST_NODE_CLASS = 'class ListNode { int val; ListNode next; ListNode(int val) { this.val = val; } }';
const TREE_NODE_CLASS = 'class TreeNode { int val; TreeNode left, right; TreeNode(int val) { this.val = val; } }';
const RANDOM_NODE_CLASS = 'class Node { int val; Node next, random; Node(int val) { this.val = val; } }';

const LIST_BUILDER = `    static ListNode buildList(int[] a) {
        ListNode dummy = new ListNode(0), t = dummy;
        for (int v : a) { t.next = new ListNode(v); t = t.next; }
        return dummy.next;
    }`;

const CYCLE_BUILDER = `    static ListNode[] buildCycle(int[] a, int entry) {
        ListNode[] arr = new ListNode[a.length];
        for (int i = 0; i < a.length; i++) arr[i] = new ListNode(a[i]);
        for (int i = 0; i + 1 < a.length; i++) arr[i].next = arr[i + 1];
        if (a.length > 0 && entry >= 0 && entry < a.length) arr[a.length - 1].next = arr[entry];
        return arr;
    }`;

const CYCLE_INDEX = `    static int cycleIndex(ListNode[] arr, ListNode node) {
        if (node == null) return -1;
        for (int i = 0; i < arr.length; i++) if (arr[i] == node) return i;
        return -1;
    }`;

const INTERSECT_BUILDER = `    static ListNode prepend(int[] a, ListNode tail) {
        ListNode h = tail;
        for (int i = a.length - 1; i >= 0; i--) { ListNode n = new ListNode(a[i]); n.next = h; h = n; }
        return h;
    }
    static ListNode[] buildIntersect(int[] pa, int[] pb, int[] shared) {
        ListNode tail = buildList(shared);
        return new ListNode[]{prepend(pa, tail), prepend(pb, tail)};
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

const FIND_NODE = `    static TreeNode findNode(TreeNode root, int val) {
        if (root == null) return null;
        if (root.val == val) return root;
        TreeNode left = findNode(root.left, val);
        return left != null ? left : findNode(root.right, val);
    }`;

const RANDOM_BUILDER = `    static Node buildRandom(int[][] p) {
        if (p.length == 0) return null;
        Node[] a = new Node[p.length];
        for (int i = 0; i < p.length; i++) a[i] = new Node(p[i][0]);
        for (int i = 0; i < p.length; i++) {
            a[i].next = i + 1 < p.length ? a[i + 1] : null;
            a[i].random = p[i][1] < 0 ? null : a[p[i][1]];
        }
        return a[0];
    }`;

const RANDOM_SERIALIZER = `    static String s(Node head) {
        List<Node> a = new ArrayList<>();
        for (Node p = head; p != null; p = p.next) a.add(p);
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < a.size(); i++) {
            if (i > 0) b.append(',');
            Node p = a.get(i);
            b.append('[').append(p.val).append(',').append(a.indexOf(p.random)).append(']');
        }
        return b.append(']').toString();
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

  const hasTreeValue = params.some(p => p.type === 'treevalue');
  const cycleArg = params.findIndex(p => p.type === 'cycle');
  const needCycle = cycleArg >= 0;
  const needTree = ret === 'tree' || params.some(p => p.type === 'tree' || p.type === 'treevalue');
  const needNode = ret === 'node' || needCycle || params.some(p => p.type === 'node' || p.type === 'node[]');
  const needRandom = ret === 'randomnode' || params.some(p => p.type === 'randomnode');

  const out = [];
  out.push('import java.util.*;');
  out.push('');
  if (needNode) out.push(LIST_NODE_CLASS);
  if (needTree) out.push(TREE_NODE_CLASS);
  if (needRandom) out.push(RANDOM_NODE_CLASS);
  out.push('public class Main {');
  out.push('    static Solution sol = new Solution();');
  out.push('');
  out.push('    public static void main(String[] argv) throws Exception {');
  out.push('        int idx = Integer.parseInt(argv[0]);');
  out.push('        switch (idx) {');

  cases.forEach((c, i) => {
    out.push(`            case ${i}: {`);
    if (problem.join) {
      const [a, b, shared] = c.args;
      out.push(`                ListNode[] pair = buildIntersect(${javaLiteral('int[]', a)}, ${javaLiteral('int[]', b)}, ${javaLiteral('int[]', shared)});`);
      out.push('                ListNode v0 = pair[0];');
      out.push('                ListNode v1 = pair[1];');
    } else {
      params.forEach((p, j) => {
        if (p.type === 'treevalue') {
          out.push(`                TreeNode v${j} = findNode(v0, ${Number(c.args[j])});`);
        } else if (p.type === 'cycle') {
          out.push(`                ListNode[] cyc${j} = ${javaLiteral('cycle', c.args[j])};`);
          out.push(`                ListNode v${j} = cyc${j}.length == 0 ? null : cyc${j}[0];`);
        } else {
          out.push(`                ${javaType(p.type)} v${j} = ${javaLiteral(p.type, c.args[j])};`);
        }
      });
    }
    const call = `sol.${name}(${params.map((_, j) => 'v' + j).join(', ')})`;
    if (retType === 'void') {
      if (!params.length) throw new Error('void 方法至少需要一个可输出的参数');
      out.push(`                ${call};`);
      out.push('                System.out.println("__RESULT__" + Json.s(v0));');
    } else if (ret === 'node' && needCycle) {
      out.push(`                ListNode r = ${call};`);
      out.push(`                System.out.println("__RESULT__" + cycleIndex(cyc${cycleArg}, r));`);
    } else {
      out.push(`                ${retType} r = ${call};`);
      out.push(`                System.out.println("__RESULT__" + Json.${ret === 'ulong[]' ? 'sUnsigned' : 's'}(r));`);
    }
    out.push('                break;');
    out.push('            }');
  });

  out.push('            default: throw new IllegalArgumentException("bad case index: " + idx);');
  out.push('        }');
  out.push('    }');
  if (needNode) out.push(LIST_BUILDER);
  if (needCycle) out.push(CYCLE_BUILDER);
  if (needCycle) out.push(CYCLE_INDEX);
  if (problem.join) out.push(INTERSECT_BUILDER);
  if (needTree) out.push(TREE_BUILDER);
  if (needRandom) out.push(RANDOM_BUILDER);
  if (hasTreeValue) out.push(FIND_NODE);
  out.push('}');
  let helper = JSON_HELPER;
  const extras = [];
  if (needNode) extras.push(LIST_SERIALIZER);
  if (needTree) extras.push(TREE_SERIALIZER);
  if (needRandom) extras.push(RANDOM_SERIALIZER);
  if (extras.length) helper = helper.replace(/\n}\s*$/, '\n' + extras.join('\n') + '\n}');
  out.push(helper);
  return out.join('\n');
}

// 设计类题目：按操作序列实例化并调用，收集有返回值的方法输出
export function genDesignHarness(design, cases) {
  const { className, ctor = [], ops } = design;
  if (!/^[A-Za-z_$][\w$]*$/.test(className)) throw new Error('非法类名: ' + className);

  const out = [];
  out.push('import java.util.*;');
  out.push('');
  out.push('public class Main {');
  out.push('    public static void main(String[] argv) throws Exception {');
  out.push('        int idx = Integer.parseInt(argv[0]);');
  out.push('        List<String> out = new ArrayList<>();');
  out.push('        switch (idx) {');

  cases.forEach((c, i) => {
    const args = c.args || {};
    const ctorArgs = (args.ctor || []).map((v, j) => javaLiteral(ctor[j], v)).join(', ');
    out.push(`            case ${i}: {`);
    out.push(`                ${className} obj = new ${className}(${ctorArgs});`);
    for (const op of (args.ops || [])) {
      const spec = ops[op.name];
      if (!spec) throw new Error('未知操作: ' + op.name);
      const callArgs = (op.args || []).map((v, j) => javaLiteral(spec.params[j], v)).join(', ');
      const call = `obj.${spec.method}(${callArgs})`;
      if (spec.ret === 'void') out.push(`                ${call};`);
      else if (spec.ret === 'boolean') out.push(`                out.add(${call} ? "YES" : "NO");`);
      else out.push(`                out.add(String.valueOf(${call}));`);
    }
    out.push('                break;');
    out.push('            }');
  });

  out.push('            default: throw new IllegalArgumentException("bad case index: " + idx);');
  out.push('        }');
  out.push('        System.out.println(String.join(" ", out));');
  out.push('    }');
  out.push('}');
  return out.join('\n');
}
