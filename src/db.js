import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      technology TEXT NOT NULL,
      description TEXT,
      questions_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      quiz_id TEXT NOT NULL REFERENCES quizzes(id),
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT,
      time_limit_min INTEGER,
      question_ids_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      current_index INTEGER NOT NULL DEFAULT 0,
      current_shown_at INTEGER,
      started_at INTEGER,
      finished_at INTEGER,
      score INTEGER,
      max_score INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS answers (
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      selected_json TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      time_ms INTEGER NOT NULL,
      answered_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, position)
    );
  `);
  return db;
}

/** Charge les questionnaires JSON du dossier data/quizzes (sans écraser ceux importés plus tard). */
export function seedQuizzes(db, dir) {
  if (!fs.existsSync(dir)) return;
  const insert = db.prepare(
    `INSERT INTO quizzes (id, name, technology, description, questions_json) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, technology = excluded.technology,
       description = excluded.description, questions_json = excluded.questions_json`
  );
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const q = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    insert.run(q.slug, q.name, q.technology, q.description || null, JSON.stringify(q.questions));
  }
}
