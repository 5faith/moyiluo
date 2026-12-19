// 从 LeetCode 中文站抓取每道原理题的 Java 初始代码，写入 questions.starter_code / method
import { openDatabase } from '../db/init.mjs';
import { parseJavaStarter, formatSignature } from '../lib/signature.mjs';

const FORCE = process.argv.includes('--force');
const CONCURRENCY = 3;

const db = openDatabase();
const rows = db.prepare(`
  SELECT id, title, source_url, starter_code
  FROM questions
  WHERE collection_id = 'principles' AND source_url IS NOT NULL
  ORDER BY id
`).all().filter(r => FORCE || !r.starter_code);

const update = db.prepare('UPDATE questions SET starter_code = ?, method = ? WHERE id = ?');

const stats = { ok: 0, parsed: 0, unsupported: [], failed: [] };
const queue = [...rows];

async function fetchJava(row) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(row.source_url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9'
        },
        signal: AbortSignal.timeout(20_000)
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const html = await res.text();
      const m = /"code":"((?:[^"\\]|\\.)*)","lang":"Java","langSlug":"java"/.exec(html);
      if (!m) throw new Error('页面中没有 Java 代码片段');
      return JSON.parse('"' + m[1] + '"');
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise(r => setTimeout(r, 600 * attempt));
    }
  }
}

async function worker() {
  while (queue.length) {
    const row = queue.shift();
    try {
      const java = await fetchJava(row);
      const sig = parseJavaStarter(java);
      update.run(java, sig ? formatSignature(sig) : null, row.id);
      stats.ok++;
      if (sig) stats.parsed++;
      else stats.unsupported.push({ id: row.id, title: row.title });
      console.log(`${sig ? '✓' : '·'} ${row.id} ${row.title}${sig ? '  ' + formatSignature(sig) : '（类型暂不支持，保留初始代码）'}`);
    } catch (err) {
      stats.failed.push({ id: row.id, title: row.title, error: err.message });
      console.log(`✗ ${row.id} ${row.title}：${err.message}`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));

console.log(`\n抓取完成：成功 ${stats.ok} 道，解析出方法签名 ${stats.parsed} 道，类型暂不支持 ${stats.unsupported.length} 道，失败 ${stats.failed.length} 道`);
if (stats.unsupported.length) {
  console.log('类型暂不支持：');
  for (const x of stats.unsupported) console.log(`  - ${x.title} (${x.id})`);
}
if (stats.failed.length) {
  console.log('抓取失败：');
  for (const x of stats.failed) console.log(`  - ${x.title}：${x.error}`);
}

db.close();
