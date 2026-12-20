PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT NOT NULL,
  collection_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, id),
  FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  score INTEGER,
  difficulty TEXT,
  time_limit TEXT,
  memory_limit TEXT,
  topic TEXT,
  description TEXT,
  input TEXT,
  output TEXT,
  method TEXT,
  starter_code TEXT,
  source TEXT,
  source_url TEXT,
  images TEXT NOT NULL DEFAULT '[]',
  review TEXT
);

CREATE INDEX IF NOT EXISTS idx_questions_group ON questions(collection_id, group_id, sort);

CREATE TABLE IF NOT EXISTS examples (
  question_id TEXT NOT NULL,
  sort INTEGER NOT NULL,
  input TEXT,
  expected_output TEXT,
  explanation TEXT,
  PRIMARY KEY (question_id, sort),
  FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS problems (
  question_id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  signature TEXT,
  name TEXT,
  ret TEXT,
  params TEXT NOT NULL DEFAULT '[]',
  skipped INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  compare TEXT NOT NULL DEFAULT 'exact',
  design TEXT,
  join_flag INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS testcases (
  question_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  input TEXT,
  args TEXT,
  expected TEXT,
  expected_text TEXT,
  PRIMARY KEY (question_id, idx),
  FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS solutions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id TEXT NOT NULL,
  approach_key TEXT NOT NULL,
  approach_title TEXT NOT NULL,
  approach_desc TEXT,
  lang TEXT NOT NULL,
  code TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (question_id, approach_key, lang),
  FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_solutions_question ON solutions(question_id);

CREATE TABLE IF NOT EXISTS drafts (
  question_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  code TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (question_id, mode),
  FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
);
