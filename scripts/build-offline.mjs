// 导出离线题库数据：把题库、题解思路与 Java 解法打进 Android 安装包的 assets
// 用法：node scripts/build-offline.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../db/init.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'www');

const db = openDatabase();

const collections = db.prepare('SELECT * FROM collections ORDER BY sort').all();
const groups = db.prepare('SELECT * FROM groups ORDER BY collection_id, sort').all();
const questions = db.prepare('SELECT * FROM questions ORDER BY collection_id, group_id, sort').all();
const examples = db.prepare('SELECT * FROM examples ORDER BY question_id, sort').all();
const problems = db.prepare('SELECT question_id, mode, signature FROM problems').all();
const solutions = db.prepare('SELECT * FROM solutions ORDER BY id').all();

const exByQ = new Map();
for (const e of examples) {
  if (!exByQ.has(e.question_id)) exByQ.set(e.question_id, []);
  exByQ.get(e.question_id).push({ input: e.input ?? '', expectedOutput: e.expected_output ?? '', explanation: e.explanation || '' });
}

const solByQ = {};
for (const s of solutions) {
  (solByQ[s.question_id] ||= []).push({
    approach_title: s.approach_title || '参考解法',
    approach_desc: s.approach_desc || '',
    lang: s.lang,
    code: s.code || ''
  });
}

const qToGroup = new Map();
for (const q of questions) qToGroup.set(q.id, q.collection_id + '/' + q.group_id);

const modes = {};
const signatures = {};
for (const p of problems) {
  modes[p.question_id] = p.mode;
  if (p.signature) signatures[p.question_id] = p.signature;
}

const data = {
  source: 'offline',
  generatedAt: new Date().toISOString(),
  total: questions.length,
  collections: collections.map(c => ({
    id: c.id,
    title: c.title,
    subtitle: c.subtitle || '',
    groups: groups.filter(g => g.collection_id === c.id).map(g => ({
      id: g.id,
      title: g.title,
      desc: g.description || '',
      questions: questions
        .filter(q => q.collection_id === c.id && q.group_id === g.id)
        .map(q => ({
          id: q.id,
          title: q.title,
          tags: JSON.parse(q.tags || '[]'),
          score: q.score ?? undefined,
          difficulty: q.difficulty || '',
          timeLimit: q.time_limit || '',
          memoryLimit: q.memory_limit || '',
          topic: q.topic || '',
          description: q.description || '',
          input: q.input || '',
          output: q.output || '',
          method: q.method || '',
          starterCode: q.starter_code || '',
          source: q.source || '',
          sourceUrl: q.source_url || '',
          images: JSON.parse(q.images || '[]'),
          review: q.review || '',
          examples: exByQ.get(q.id) || []
        }))
    }))
  }))
};

const payload = { data, modes, signatures, solutions: solByQ };
fs.mkdirSync(OUT_DIR, { recursive: true });

// 页面里插入 data.js（离线时由它提供题库，不依赖后端接口）
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const injected = html.replace(/(\r?\n)<script>(\r?\n)/, '$1<script src="data.js"></script>$1<script>$2');
if (injected === html) throw new Error('index.html 中未找到主脚本标签，无法注入 data.js');
fs.writeFileSync(path.join(OUT_DIR, 'index.html'), injected, 'utf8');

const js = 'window.__CAMP_DATA__=' + JSON.stringify(payload) + ';\n';
fs.writeFileSync(path.join(OUT_DIR, 'data.js'), js, 'utf8');

const size = (Buffer.byteLength(js) / 1024 / 1024).toFixed(2);
console.log(`离线数据已导出：${OUT_DIR}`);
console.log(`  ${questions.length} 题 · ${solutions.length} 个解法 · data.js ${size} MB`);
db.close();
