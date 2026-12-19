// 把当前 SQLite 数据库导出为 db/seed.sql
import fs from 'node:fs';

function literal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

function insert(table, columns, rows) {
  return rows.map(row => {
    const values = columns.map(c => literal(row[c])).join(', ');
    return `INSERT INTO ${table}(${columns.join(', ')}) VALUES(${values});`;
  });
}

export function dumpDatabase(db) {
  const parts = [
    '-- 由 Node.js + SQLite 导出，请勿手工修改',
    'DELETE FROM testcases;',
    'DELETE FROM problems;',
    'DELETE FROM solutions;',
    'DELETE FROM examples;',
    'DELETE FROM questions;',
    'DELETE FROM groups;',
    'DELETE FROM collections;',
    ''
  ];

  parts.push(...insert('collections', ['id', 'title', 'subtitle', 'sort'],
    db.prepare('SELECT * FROM collections ORDER BY sort').all()));
  parts.push(...insert('groups', ['id', 'collection_id', 'title', 'description', 'sort'],
    db.prepare('SELECT * FROM groups ORDER BY collection_id, sort').all()));
  parts.push(...insert('questions', [
    'id', 'collection_id', 'group_id', 'sort', 'title', 'tags', 'score', 'difficulty',
    'time_limit', 'memory_limit', 'topic', 'description', 'input', 'output', 'method',
    'starter_code', 'source', 'source_url', 'images', 'review'
  ], db.prepare('SELECT * FROM questions ORDER BY collection_id, group_id, sort').all()));
  parts.push(...insert('examples', ['question_id', 'sort', 'input', 'expected_output', 'explanation'],
    db.prepare('SELECT * FROM examples ORDER BY question_id, sort').all()));
  parts.push(...insert('problems', ['question_id', 'mode', 'signature', 'name', 'ret', 'params', 'skipped', 'reason', 'compare', 'design', 'join_flag'],
    db.prepare('SELECT * FROM problems ORDER BY question_id').all()));
  parts.push(...insert('testcases', ['question_id', 'idx', 'input', 'args', 'expected', 'expected_text'],
    db.prepare('SELECT * FROM testcases ORDER BY question_id, idx').all()));
  parts.push(...insert('solutions', ['question_id', 'approach_key', 'approach_title', 'approach_desc', 'lang', 'code', 'verified', 'created_at'],
    db.prepare('SELECT * FROM solutions ORDER BY question_id, id').all()));

  return ['BEGIN;', ...parts, 'COMMIT;', ''].join('\n');
}

export function writeSeed(db, file) {
  const sql = dumpDatabase(db);
  fs.writeFileSync(file, sql, 'utf8');
  return Buffer.byteLength(sql, 'utf8');
}
