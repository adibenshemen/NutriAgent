import Database from 'better-sqlite3';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DATABASE_PATH || join(__dirname, '../../data/nutriagent.db');

mkdirSync(dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id                  TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    age                 INTEGER,
    gender              TEXT,
    height_cm           REAL,
    weight_kg           REAL,
    goal                TEXT,
    activity_level      TEXT,
    dietary_preference  TEXT DEFAULT 'none',
    allergies           TEXT DEFAULT '[]',
    created_at          TEXT DEFAULT (datetime('now')),
    updated_at          TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS recent_meals (
    id          TEXT PRIMARY KEY,
    user_id     TEXT REFERENCES users(id),
    date        TEXT,
    meal_type   TEXT,
    meal_name   TEXT,
    recipe_url  TEXT,
    created_at  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS favorites (
    id          TEXT PRIMARY KEY,
    user_id     TEXT REFERENCES users(id),
    meal_name   TEXT,
    recipe_url  TEXT,
    saved_at    TEXT DEFAULT (datetime('now')),
    UNIQUE(user_id, recipe_url)
  );
`);

// ─── Migrations: add nutrition columns if not yet present ────────────────────

const nutritionCols = [
  'calories_per_serving REAL',
  'protein_per_serving  REAL',
  'carbs_per_serving    REAL',
  'fat_per_serving      REAL',
  'fiber_per_serving    REAL'
];

for (const col of nutritionCols) {
  try { db.exec(`ALTER TABLE recent_meals ADD COLUMN ${col}`); } catch {}
  try { db.exec(`ALTER TABLE favorites    ADD COLUMN ${col}`); } catch {}
}

try { db.exec(`ALTER TABLE users ADD COLUMN memory_notes TEXT DEFAULT '[]'`); } catch {}

export default db;
