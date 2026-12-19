// Java 函数调用壳生成：把参数以字面量内联进 Main.java，按用例序号调用用户 Solution
export const SUPPORTED_TYPES = new Set([
  'void',
  'int', 'long', 'double', 'boolean',
  'string', 'string[]', 'string[][]',
  'int[]', 'int[][]',
  'long[]', 'double[]'
]);

const LONG_MAX = '9223372036854775807';
const LONG_MIN = '-9223372036854775808';

export function javaType(t) {
  if (!t) return null;
  if (t === 'void') return 'void';
  if (t === 'string') return 'String';
  if (t === 'boolean') return 'boolean';
  if (t === 'int' || t === 'long' || t === 'double') return t;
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
    case 'string':
      return javaString(value == null ? '' : value);
    default:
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
}
`;

export function genHarness(problem) {
  const { name, params, ret, cases } = problem;
  const retType = javaType(ret);
  if (!retType) throw new Error('不支持的返回类型: ' + ret);
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error('非法方法名: ' + name);

  const out = [];
  out.push('import java.util.*;');
  out.push('');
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
  out.push('}');
  out.push(JSON_HELPER);
  return out.join('\n');
}
