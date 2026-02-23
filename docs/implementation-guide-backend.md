# NutriAgent – Backend Implementation Guide

---

## Table of Contents
1. [Project Structure](#1-project-structure)
2. [Setup](#2-setup)
3. [Database](#3-database)
4. [Memory Module](#4-memory-module)
5. [RAG Module](#5-rag-module)
6. [Tools](#6-tools)
7. [Agent](#7-agent)
8. [API Routes](#8-api-routes)
9. [Server Entry Point](#9-server-entry-point)
10. [Tests](#10-tests)
11. [Running the Backend](#11-running-the-backend)

---

## 1. Project Structure

```
backend/
├── src/
│   ├── agent/
│   │   ├── agent.js          # ReAct loop (claude-haiku, max 12 iterations, SSE callbacks)
│   │   ├── tools.js          # 3 agent tool definitions + TDEE utility (server-side)
│   │   ├── prompts.js        # System prompt builder (injects TDEE, memory, notes)
│   │   ├── mealExtractor.js  # 3-level regex fallback to extract meals from plan text
│   │   └── noteExtractor.js  # Post-session: extracts personal insights via Haiku
│   ├── rag/
│   │   ├── vectorStore.js    # Embedding + similarity search
│   │   └── knowledge/        # The 4 .md knowledge base files
│   ├── memory/
│   │   ├── db.js             # SQLite setup + schema + migrations
│   │   └── userMemory.js     # Profile, meals, favorites, memory notes CRUD
│   ├── routes/
│   │   ├── agent.js          # POST /api/agent/generate  (SSE stream)
│   │   ├── users.js          # GET/POST/PUT /api/users
│   │   └── meals.js          # History + favorites endpoints
│   └── index.js              # Express server entry point
├── src/tests/
│   ├── tdee.test.js          # calculateTDEE: BMR formula, PAL multipliers, goal adjustments
│   ├── mealExtractor.test.js # parseHaikuResponse, mergeNutrition: parsing, enrichment, edge cases
│   ├── vectorStore.test.js   # cosineSimilarity math, threshold/topK retrieval logic, chunkText
│   └── validation.test.js    # validateUserFields: all field rules, POST vs PUT semantics
├── data/                     # SQLite .db file lives here (git-ignored)
├── .env
├── .env.example
└── package.json
```

---

## 2. Setup

### `package.json`

```json
{
  "name": "nutriagent-backend",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "nodemon src/index.js",
    "start": "node src/index.js",
    "test": "node --test src/tests/tdee.test.js src/tests/mealExtractor.test.js src/tests/vectorStore.test.js src/tests/validation.test.js"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^0.39.0",
    "@xenova/transformers": "^2.17.0",
    "axios": "^1.7.0",
    "better-sqlite3": "^11.0.0",
    "cors": "^2.8.5",
    "dotenv": "^16.4.0",
    "express": "^4.19.0",
    "express-rate-limit": "^8.2.1",
    "uuid": "^10.0.0"
  },
  "devDependencies": {
    "nodemon": "^3.1.0"
  }
}
```

> **`"type": "module"`** tells Node.js to use ES module syntax (`import`/`export`) instead of the older CommonJS syntax (`require`). This is the modern standard.

### `.env.example`

```env
# Anthropic
ANTHROPIC_API_KEY=sk-ant-...

# External APIs
SPOONACULAR_API_KEY=your_spoonacular_key
API_NINJAS_KEY=your_api_ninjas_key

# Server
PORT=3001
NODE_ENV=development

# Database
DATABASE_PATH=./data/nutriagent.db
```

---

## 3. Database

### `src/memory/db.js`

Sets up the SQLite database, creates the three tables on first run, and exports the `db` instance used everywhere else.

The schema uses `ALTER TABLE … ADD COLUMN` migrations rather than re-creating tables. This is intentional: it means the app can be updated and restarted without losing existing user data. Each migration is wrapped in a try/catch — SQLite throws if the column already exists, so first-run adds the column and every subsequent run silently ignores the error.

```js
import Database from 'better-sqlite3';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DATABASE_PATH || join(__dirname, '../../data/nutriagent.db');

mkdirSync(dirname(dbPath), { recursive: true });

const db = new Database(dbPath);

// WAL mode: multiple reads can happen while a write is in progress,
// which matters when the agent is streaming and the UI fetches history simultaneously.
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

// ─── Migrations ───────────────────────────────────────────────────────────────
// Nutrition columns were added after initial release.
// try/catch silently ignores "column already exists" on repeated restarts.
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

// memory_notes stores AI-extracted personal insights from past sessions.
// It lives on the user row (not a separate table) because it's always
// loaded alongside the profile — no extra JOIN needed.
try { db.exec(`ALTER TABLE users ADD COLUMN memory_notes TEXT DEFAULT '[]'`); } catch {}

export default db;
```

---

## 4. Memory Module

### `src/memory/userMemory.js`

All database reads and writes go through this file. No other part of the app touches `db` directly. This keeps database logic in one place and makes it easy to change the storage layer without touching agent or route code.

```js
import { v4 as uuidv4 } from 'uuid';
import db from './db.js';

// ─── Users ────────────────────────────────────────────────────────────────────

export function getUserById(id) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return null;
  // SQLite can't store arrays natively, so they're stored as JSON strings
  // and parsed back to real arrays on every read.
  return {
    ...user,
    allergies:    JSON.parse(user.allergies     || '[]'),
    memory_notes: JSON.parse(user.memory_notes  || '[]')
  };
}

export function createUser(data) {
  // The user ID is generated client-side (uuid in localStorage) and passed in.
  // The backend doesn't generate it — this lets the frontend know the ID
  // before the server responds, simplifying the onboarding flow.
  db.prepare(`
    INSERT INTO users
      (id, name, age, gender, height_cm, weight_kg, goal, activity_level, dietary_preference, allergies)
    VALUES
      (@id, @name, @age, @gender, @height_cm, @weight_kg, @goal, @activity_level, @dietary_preference, @allergies)
  `).run({
    id:                 data.id,
    name:               data.name,
    age:                data.age,
    gender:             data.gender,
    height_cm:          data.height_cm,
    weight_kg:          data.weight_kg,
    goal:               data.goal,
    activity_level:     data.activity_level,
    dietary_preference: data.dietary_preference ?? 'none',
    allergies:          JSON.stringify(data.allergies ?? [])
  });
}

export function updateUser(id, data) {
  // Build the SQL UPDATE dynamically — only update fields that were sent.
  // This lets the profile page send partial updates without overwriting
  // fields it doesn't render (e.g. memory_notes).
  const fields = [];
  const values = { id };
  const scalarFields = ['name', 'age', 'gender', 'height_cm', 'weight_kg', 'goal', 'activity_level', 'dietary_preference'];
  for (const field of scalarFields) {
    if (data[field] !== undefined) {
      fields.push(`${field} = @${field}`);
      values[field] = data[field];
    }
  }
  if (data.allergies !== undefined) {
    fields.push('allergies = @allergies');
    values.allergies = JSON.stringify(data.allergies);
  }
  if (fields.length === 0) return;
  fields.push(`updated_at = datetime('now')`);
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = @id`).run(values);
}

// ─── Recent Meals ─────────────────────────────────────────────────────────────

// Used by the agent — last 14 days injected into the system prompt
// so the agent avoids recommending the same meals repeatedly.
export function getRecentMeals(userId, days = 14) {
  return db.prepare(`
    SELECT meal_name, recipe_url, meal_type, date FROM recent_meals
    WHERE user_id = ?
      AND date >= date('now', '-${days} days')
    ORDER BY date DESC
  `).all(userId);
}

// Used by the history UI page — returns meals grouped into [{date, meals:[]}]
export function getMealHistory(userId, limit = 30) {
  const meals = db.prepare(`
    SELECT * FROM recent_meals
    WHERE user_id = ?
    ORDER BY date DESC, meal_type ASC
    LIMIT ?
  `).all(userId, limit);
  const byDate = {};
  for (const meal of meals) {
    if (!byDate[meal.date]) byDate[meal.date] = [];
    byDate[meal.date].push(meal);
  }
  return Object.entries(byDate).map(([date, meals]) => ({ date, meals }));
}

// Called automatically after every successful agent response.
// DELETE-before-INSERT: if the user hits "Generate" twice on the same day,
// the old rows are replaced rather than duplicated.
export function saveRecentMeals(userId, meals) {
  const today = new Date().toISOString().slice(0, 10);
  db.prepare('DELETE FROM recent_meals WHERE user_id = ? AND date = ?').run(userId, today);

  const insert = db.prepare(`
    INSERT INTO recent_meals
      (id, user_id, date, meal_type, meal_name, recipe_url,
       calories_per_serving, protein_per_serving, carbs_per_serving, fat_per_serving, fiber_per_serving)
    VALUES
      (@id, @userId, @date, @meal_type, @meal_name, @recipe_url,
       @calories_per_serving, @protein_per_serving, @carbs_per_serving, @fat_per_serving, @fiber_per_serving)
  `);
  // db.transaction batches the 3 inserts into one atomic write
  const insertMany = db.transaction((meals) => {
    for (const meal of meals) {
      insert.run({
        id: uuidv4(), userId, date: today,
        meal_type:            meal.meal_type,
        meal_name:            meal.meal_name,
        recipe_url:           meal.recipe_url           ?? null,
        calories_per_serving: meal.calories_per_serving ?? null,
        protein_per_serving:  meal.protein_per_serving  ?? null,
        carbs_per_serving:    meal.carbs_per_serving    ?? null,
        fat_per_serving:      meal.fat_per_serving      ?? null,
        fiber_per_serving:    meal.fiber_per_serving    ?? null
      });
    }
  });
  insertMany(meals);
}

// ─── Favorites ────────────────────────────────────────────────────────────────

// getFavorites cross-references recent_meals to fill in nutrition data
// for favorites that were saved before nutrition columns existed, or whose
// recent_meals entry has since aged out. When enrichment happens, the
// nutrition is written back to the favorites row permanently so future
// fetches are self-contained and don't need to re-join.
export function getFavorites(userId) {
  const favorites = db.prepare(
    'SELECT * FROM favorites WHERE user_id = ? ORDER BY saved_at DESC'
  ).all(userId);

  const recentNutrition = db.prepare(`
    SELECT recipe_url, calories_per_serving, protein_per_serving,
           carbs_per_serving, fat_per_serving, fiber_per_serving
    FROM recent_meals
    WHERE user_id = ? AND calories_per_serving IS NOT NULL
    ORDER BY date DESC
  `).all(userId);

  const nutritionByUrl = new Map();
  for (const r of recentNutrition) {
    if (!nutritionByUrl.has(r.recipe_url)) nutritionByUrl.set(r.recipe_url, r);
  }

  const persistNutrition = db.prepare(`
    UPDATE favorites
    SET calories_per_serving = @calories_per_serving,
        protein_per_serving  = @protein_per_serving,
        carbs_per_serving    = @carbs_per_serving,
        fat_per_serving      = @fat_per_serving,
        fiber_per_serving    = @fiber_per_serving
    WHERE user_id = @userId AND recipe_url = @recipe_url
  `);

  return favorites.map(f => {
    if (f.calories_per_serving) return f;
    const n = nutritionByUrl.get(f.recipe_url);
    if (!n) return f;
    persistNutrition.run({ userId, recipe_url: f.recipe_url, ...n });
    return { ...f, ...n };
  });
}

export function addFavorite(userId, { meal_name, recipe_url, calories_per_serving, protein_per_serving, carbs_per_serving, fat_per_serving, fiber_per_serving }) {
  db.prepare(`
    INSERT INTO favorites (id, user_id, meal_name, recipe_url, calories_per_serving, protein_per_serving, carbs_per_serving, fat_per_serving, fiber_per_serving)
    VALUES (@id, @userId, @meal_name, @recipe_url, @calories_per_serving, @protein_per_serving, @carbs_per_serving, @fat_per_serving, @fiber_per_serving)
  `).run({
    id: uuidv4(), userId, meal_name, recipe_url,
    calories_per_serving: calories_per_serving ?? null,
    protein_per_serving:  protein_per_serving  ?? null,
    carbs_per_serving:    carbs_per_serving    ?? null,
    fat_per_serving:      fat_per_serving      ?? null,
    fiber_per_serving:    fiber_per_serving    ?? null
  });
}

export function removeFavorite(userId, recipe_url) {
  db.prepare(
    'DELETE FROM favorites WHERE user_id = ? AND recipe_url = ?'
  ).run(userId, recipe_url);
}

// ─── Memory Notes ─────────────────────────────────────────────────────────────

// These are AI-extracted personal insights that persist across sessions.
// They're stored as a JSON array on the user row (not a separate table)
// because they're always loaded together with the profile.
export function getMemoryNotes(userId) {
  const user = db.prepare('SELECT memory_notes FROM users WHERE id = ?').get(userId);
  return JSON.parse(user?.memory_notes || '[]');
}

// Appends new notes and trims to the last 20 to prevent the prompt from
// growing unboundedly. The oldest insights are dropped first.
export function addMemoryNotes(userId, newNotes) {
  if (!newNotes?.length) return;
  const existing = getMemoryNotes(userId);
  const merged = [...existing, ...newNotes].slice(-20);
  db.prepare('UPDATE users SET memory_notes = ? WHERE id = ?')
    .run(JSON.stringify(merged), userId);
}
```

---

## 5. RAG Module

### `src/rag/vectorStore.js`

Loads all knowledge base `.md` files at startup, embeds them with a local sentence-transformer model, and stores the vectors in memory. Exposes `queryVectorStore` which the agent calls via the `query_knowledge_base` tool.

```js
import { pipeline } from '@xenova/transformers';
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

let embedder  = null;
let documents = []; // { content, embedding, source }

// ─── Embedding ────────────────────────────────────────────────────────────────

async function getEmbedder() {
  if (!embedder) {
    // First run: downloads ~25MB model and caches it locally
    // Subsequent runs: loads from cache instantly
    embedder = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
  }
  return embedder;
}

async function embed(text) {
  const model  = await getEmbedder();
  const output = await model(text, { pooling: 'mean', normalize: true });
  return Array.from(output.data); // array of 384 numbers
}

// ─── Chunking ─────────────────────────────────────────────────────────────────

// Splits text into paragraph-based chunks of ~600 chars.
// Smaller chunks = more precise similarity matching.
// Exported for unit testing (pure function, no dependencies).
export function chunkText(text, maxLength = 600) {
  const paragraphs = text.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let current  = '';

  for (const para of paragraphs) {
    if (current.length + para.length > maxLength && current) {
      chunks.push(current);
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

// ─── Cosine Similarity ────────────────────────────────────────────────────────

// Measures how similar two vectors are: 1.0 = identical, 0 = unrelated, -1 = opposite.
// Exported for unit testing (pure math, no dependencies).
export function cosineSimilarity(a, b) {
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot  += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

// ─── Initialization ───────────────────────────────────────────────────────────

// Called once at server startup — reads, chunks, and embeds all .md files
export async function initVectorStore() {
  const knowledgeDir = join(__dirname, 'knowledge');
  const files        = readdirSync(knowledgeDir).filter(f => f.endsWith('.md'));

  console.log(`📚 Indexing ${files.length} knowledge base files...`);
  documents = [];

  for (const file of files) {
    const content = readFileSync(join(knowledgeDir, file), 'utf-8');
    const chunks  = chunkText(content);

    for (const chunk of chunks) {
      const embedding = await embed(chunk);
      documents.push({ content: chunk, embedding, source: file });
    }
  }

  console.log(`✅ Vector store ready: ${documents.length} chunks indexed`);
}

// ─── Query ────────────────────────────────────────────────────────────────────

// Embeds the query, scores all chunks, returns the top K above the threshold
export async function queryVectorStore(query, topK = 3, threshold = 0.3) {
  if (!documents.length) return [];

  const queryEmbedding = await embed(query);

  return documents
    .map(doc => ({ ...doc, score: cosineSimilarity(queryEmbedding, doc.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .filter(d => d.score >= threshold);
}
```

---

## 6. Tools

### `src/agent/tools.js`

Contains the Anthropic tool definitions (the schema Claude sees when deciding which tool to call) and the implementations. There are **3 agent tools** — `query_knowledge_base`, `get_calories_burned`, and `search_recipes`.

**Why TDEE is not a tool:** TDEE is calculated server-side before the agent starts and injected into the system prompt. This avoids wasting one agent iteration (and one API call) on a deterministic formula that has no variability. The agent can't do better than the server here — so we don't give it the choice.

**Why `search_recipes` uses `exclude_ingredients` instead of `diet`/`intolerances`:** Spoonacular's `diet` and `intolerances` filters are unreliable in practice — they miss many non-conforming recipes and over-filter others. `exclude_ingredients` is simpler and more predictable: if you say "exclude chicken,beef", those words won't appear in results. The system prompt builds the exclusion list server-side from the user's dietary preference and allergies, and tells Claude to pass it on every recipe call.

```js
import axios from 'axios';
import { queryVectorStore } from '../rag/vectorStore.js';

// ─── Tool Definitions (Anthropic SDK format) ──────────────────────────────────
// These schemas tell Claude what tools exist and when to use them.
// The description wording is load-bearing: explicit conditions tell the agent
// exactly when to call each tool rather than leaving it to self-assessment.

export const TOOL_DEFINITIONS = [
  {
    name: 'query_knowledge_base',
    description:
      'Query the nutrition knowledge base for relevant guidelines, rules, or recommendations. ' +
      'Call this on the first turn when any of the following apply: ' +
      'the user has a non-default dietary preference (vegan, vegetarian, pescetarian); ' +
      'has any allergy; ' +
      'has a goal of lose_weight or gain_muscle; ' +
      'or specifies when their workout happens relative to meals (e.g. morning workout, evening gym, training before dinner). ' +
      'Skip it only when none of these apply.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'What to look up, e.g. "protein targets for muscle gain" or "vegan meal planning rules"'
        }
      },
      required: ['query']
    }
  },

  {
    name: 'get_calories_burned',
    description:
      'Look up how many calories a specific activity burns for this user\'s weight. ' +
      'Only call this if the user explicitly mentioned a workout today. ' +
      'Skip entirely if no exercise was mentioned.',
    input_schema: {
      type: 'object',
      properties: {
        activity:         { type: 'string', description: 'The exercise activity (e.g. "yoga", "running", "HIIT")' },
        weight_kg:        { type: 'number', description: 'User\'s weight in kg' },
        duration_minutes: { type: 'number', description: 'Duration in minutes' }
      },
      required: ['activity', 'weight_kg', 'duration_minutes']
    }
  },

  {
    name: 'search_recipes',
    description:
      'Search for recipes by dish type or main ingredient. ' +
      'Call this for each meal that needs a recipe — typically breakfast, lunch, and dinner. ' +
      'All calls go in the same parallel turn. Skip a meal only if the user already specified exactly what they want. ' +
      'Returns up to 3 recipes with full nutrition per serving. ' +
      'Use the returned calories_per_serving and the meal calorie target from the system prompt ' +
      'to calculate how many servings the user should eat (round to nearest 0.5). ' +
      'Scale all macros by that multiplier.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Short 2-3 word dish search. Keep it simple — Spoonacular fails on specific queries. Good: "eggs breakfast", "salmon bowl". Bad: "light post-swim gluten-free eggs toast".'
        },
        exclude_ingredients: {
          type: 'string',
          description: 'Comma-separated ingredients to exclude — use the exclusion list from the system prompt. This handles dietary restrictions and allergies.'
        }
      },
      required: ['query']
    }
  }
];

// ─── TDEE (exported for use in routes, NOT an agent tool) ─────────────────────
// TDEE is pre-computed server-side and injected into the system prompt.
// There's no reason to let the agent call it — it's deterministic and the
// agent has no additional information the server doesn't already have.

const PAL = {
  sedentary:          1.2,
  lightly_active:     1.375,
  moderately_active:  1.55,
  very_active:        1.725,
  extra_active:       1.9
};

const GOAL_ADJUSTMENT = { lose_weight: -500, maintain: 0, gain_muscle: +300 };

const MEAL_SPLIT = {
  lose_weight:  { breakfast: 0.30, lunch: 0.35, dinner: 0.25 },
  maintain:     { breakfast: 0.25, lunch: 0.35, dinner: 0.30 },
  gain_muscle:  { breakfast: 0.25, lunch: 0.35, dinner: 0.30 }
};

export function calculateTDEE(user) {
  // Mifflin-St Jeor formula — gold standard for TDEE estimation
  const bmr = user.gender === 'male'
    ? 10 * user.weight_kg + 6.25 * user.height_cm - 5 * user.age + 5
    : 10 * user.weight_kg + 6.25 * user.height_cm - 5 * user.age - 161;

  const tdee   = Math.round(bmr * PAL[user.activity_level]);
  const target = tdee + (GOAL_ADJUSTMENT[user.goal] ?? 0);
  const split  = MEAL_SPLIT[user.goal] ?? MEAL_SPLIT.maintain;

  return {
    bmr:             Math.round(bmr),
    tdee,
    target_calories: target,
    meal_targets: {
      breakfast: Math.round(target * split.breakfast),
      lunch:     Math.round(target * split.lunch),
      dinner:    Math.round(target * split.dinner)
    }
  };
}

// ─── Tool Implementations ─────────────────────────────────────────────────────

// MET (Metabolic Equivalent of Task) fallback: when API Ninjas can't find
// the activity, we estimate using standard fitness science values.
// Formula: calories = MET × weight_kg × hours
const MET_FALLBACK = {
  yoga: 2.5, walking: 3.5, pilates: 3.0, cycling: 7.5,
  swimming: 8.0, running: 9.8, hiit: 10.0, weightlifting: 5.0, default: 4.0
};

export async function getCaloriesBurned({ activity, weight_kg, duration_minutes }) {
  try {
    const response = await axios.get('https://api.api-ninjas.com/v1/caloriesburned', {
      params: { activity, weight_lbs: Math.round(weight_kg * 2.20462), duration_minutes },
      headers: { 'X-Api-Key': process.env.API_NINJAS_KEY },
      timeout: 5000
    });
    if (response.data?.length > 0) {
      return {
        activity:        response.data[0].name,
        calories_burned: Math.round(response.data[0].total_calories),
        duration_minutes,
        source:          'api_ninjas'
      };
    }
  } catch (err) {
    console.warn('API Ninjas failed, using MET fallback:', err.message);
  }

  const key = activity.toLowerCase().replace(/\s+/g, '');
  const met = MET_FALLBACK[key] ?? MET_FALLBACK.default;
  return {
    activity,
    calories_burned: Math.round(met * weight_kg * (duration_minutes / 60)),
    duration_minutes,
    source: 'met_fallback'
  };
}

export async function searchRecipes({ query, exclude_ingredients }) {
  try {
    const params = {
      apiKey:             process.env.SPOONACULAR_API_KEY,
      query,
      addRecipeNutrition: true,
      number:             3,
      sort:               'popularity'
    };
    if (exclude_ingredients) params.excludeIngredients = exclude_ingredients;

    const response = await axios.get(
      'https://api.spoonacular.com/recipes/complexSearch',
      { params, timeout: 8000 }
    );

    const results = response.data.results ?? [];
    if (results.length === 0) {
      return { error: 'no_results', message: 'No recipes found. Try a broader query.' };
    }

    // Return per-serving nutrition — agent uses this to calculate how many servings
    // to recommend, then scales macros accordingly
    return {
      recipes: results.map(r => {
        const n = r.nutrition?.nutrients ?? [];
        const get = name => Math.round(n.find(x => x.name === name)?.amount ?? 0);
        return {
          id:                   r.id,
          title:                r.title,
          url:                  r.sourceUrl ?? `https://spoonacular.com/recipes/${r.id}`,
          calories_per_serving: get('Calories'),
          protein_per_serving:  get('Protein'),
          carbs_per_serving:    get('Carbohydrates'),
          fat_per_serving:      get('Fat'),
          fiber_per_serving:    get('Fiber')
        };
      })
    };

  } catch (err) {
    if (err.response?.status === 402) {
      return { error: 'quota_exceeded', message: 'Spoonacular daily quota exceeded. Do not retry — suggest meals from your own knowledge without recipe links.' };
    }
    return { error: 'api_error', message: err.message };
  }
}

export async function queryKnowledgeBase({ query }) {
  const results = await queryVectorStore(query, 3, 0.3);
  if (!results.length) {
    return { result: 'No relevant guidelines found — use your general nutrition knowledge.' };
  }
  return { result: results.map(r => r.content).join('\n\n---\n\n') };
}

// ─── Tool Router ──────────────────────────────────────────────────────────────

export async function executeTool(toolName, toolInput) {
  switch (toolName) {
    case 'query_knowledge_base': return await queryKnowledgeBase(toolInput);
    case 'get_calories_burned':  return await getCaloriesBurned(toolInput);
    case 'search_recipes':       return await searchRecipes(toolInput);
    default: return { error: 'unknown_tool', tool: toolName };
  }
}
```

---

## 7. Agent

### `src/agent/prompts.js`

Builds the system prompt dynamically by injecting all user context — profile, TDEE targets, memory notes, favorites, and recent meals. The system prompt is the "briefing" Claude gets before the conversation starts.

Key design decisions:
- **TDEE targets are injected verbatim** so Claude doesn't need to call any formula tool. It reads the targets directly and uses them for calculations.
- **Memory notes appear under "What I've Learned About You"** — a clear framing that tells Claude these are facts it can cite confidently when the user asks about their own preferences.
- **Favorites use `formatMeal`** which includes per-serving nutrition, so Claude knows the calorie cost of each favorite and can immediately tell the user how many servings to eat.
- **The exclude list is built server-side** from `dietary_preference` + `allergies` and injected as an explicit instruction telling Claude to pass it in every `search_recipes` call.

```js
// See src/agent/prompts.js for the full implementation.
// Key exported functions:

export function buildSystemPrompt(user, recentMeals, favorites, tdee, memoryNotes = []) {
  // Builds the full system prompt string.
  // Sections: User Profile, Pre-Computed Calorie Targets, What I've Learned About You,
  //           Ingredient Exclusions, User Memory (Favorites + Recent), Process, Output Format, Rules.
}

export function buildExcludeList(user) {
  // Maps dietary_preference → ingredient exclusion strings
  // Maps each allergy → specific ingredients to exclude
  // Returns a comma-separated string for use in exclude_ingredients param
}

export function buildUserMessage(requestText) {
  // Appends a reminder that profile and targets are already loaded,
  // preventing Claude from re-asking for information it already has.
}
```

---

### `src/agent/agent.js`

The ReAct loop. Calls Claude with tools, executes all tool calls sequentially within each iteration, and loops until Claude produces a final `end_turn` response.

Key design decisions:
- **`history` param**: Prior conversation turns are prepended to the messages array. This enables multi-turn chat — the user can ask "swap the lunch" and Claude has context to do it without re-generating the whole plan.
- **`recipeDataMap`**: Nutrition data is captured directly from `search_recipes` tool results (not by parsing Claude's text). Text parsing is fragile; tool results are structured JSON. This map is passed to `extractMealsFromPlan` so nutrition is reliably stored.
- **`onStatus` callback**: Fires a human-readable status string on each tool call ("Searching for 3 recipes...", "Calculating workout calories..."). The route forwards this as a `{type:'status'}` SSE event so the UI can show what's happening in real time.
- **`MAX_ITERATIONS = 12`**: Safety cap to prevent runaway loops if the model gets stuck.

```js
import Anthropic from '@anthropic-ai/sdk';
import { TOOL_DEFINITIONS, executeTool } from './tools.js';
import { buildSystemPrompt, buildUserMessage } from './prompts.js';
import { getRecentMeals, saveRecentMeals, getMemoryNotes } from '../memory/userMemory.js';
import { extractMealsFromPlan } from './mealExtractor.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MAX_ITERATIONS = 12;

export async function runAgent(user, userMessage, tdee, favorites, history = [], onChunk, onStatus) {
  const recentMeals  = getRecentMeals(user.id);
  const memoryNotes  = getMemoryNotes(user.id);
  const systemPrompt = buildSystemPrompt(user, recentMeals, favorites, tdee, memoryNotes);
  const currentMessage = buildUserMessage(userMessage);

  // Prior history + current message — gives Claude full conversation context
  const messages = [
    ...history.map(h => ({ role: h.role, content: h.content })),
    { role: 'user', content: currentMessage }
  ];

  let iterations   = 0;
  let finalText    = null;
  // Captures url→nutrition directly from search_recipes tool results.
  // More reliable than regex-parsing Claude's text output.
  const recipeDataMap = new Map();

  while (iterations < MAX_ITERATIONS) {
    iterations++;

    const response = await client.messages.create({
      model:      'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      system:     systemPrompt,
      tools:      TOOL_DEFINITIONS,
      messages
    });

    messages.push({ role: 'assistant', content: response.content });

    if (response.stop_reason === 'end_turn') {
      onStatus?.('Writing your meal plan...');
      const textBlock = response.content.find(b => b.type === 'text');
      finalText = textBlock?.text ?? '';
      if (onChunk) onChunk(finalText);
      break;
    }

    if (response.stop_reason === 'tool_use') {
      const toolUseBlocks = response.content.filter(b => b.type === 'tool_use');
      // Emit a status message to the frontend (e.g. "Searching for 3 recipes...")
      const status = buildStatusMessage(toolUseBlocks.map(t => t.name), iterations);
      if (status) onStatus?.(status);

      const toolResults = [];
      for (const toolUse of toolUseBlocks) {
        let result;
        try {
          result = await executeTool(toolUse.name, toolUse.input);
        } catch (err) {
          result = { error: 'execution_error', message: err.message };
        }
        // Capture nutrition from search_recipes results directly
        if (toolUse.name === 'search_recipes' && result.recipes) {
          for (const r of result.recipes) {
            if (r.url && r.calories_per_serving) recipeDataMap.set(r.url, r);
          }
        }
        toolResults.push({
          type:        'tool_result',
          tool_use_id: toolUse.id,
          content:     JSON.stringify(result)
        });
      }
      messages.push({ role: 'user', content: toolResults });
    }
  }

  if (!finalText) {
    throw new Error('Agent did not produce a final response within the iteration limit.');
  }

  // extractMealsFromPlan is async (makes a Haiku call) — fires after the user
  // already has the plan text, so the ~200-300ms latency is invisible to them.
  const extractedMeals = await extractMealsFromPlan(finalText, recipeDataMap);
  if (extractedMeals.length > 0) {
    saveRecentMeals(user.id, extractedMeals);
  }

  return { plan: finalText, meals: extractedMeals, iterations };
}
// extractMealsFromPlan imported from ./mealExtractor.js — see that section below.
```

---

### `src/agent/mealExtractor.js`

Extracts the structured meal list from the agent's final plan text using a dedicated Haiku call, then enriches the results with per-serving nutrition from `recipeDataMap`.

**Why Haiku extraction instead of regex?**
The previous approach used 3 nested regex fallbacks to parse the plan's markdown. Any format drift — a reworded heading, an extra space, a different capitalisation — silently broke the extraction. Haiku understands the plan semantically, so phrasing changes don't matter. The module also became simpler: two pure functions (`parseHaikuResponse`, `mergeNutrition`) plus the async orchestrator.

**Why not a `submit_meal_plan` tool in the main agent loop?**
Tool calls don't stream. Routing the plan through a tool would either lose the streaming UX or add a full extra agent iteration (~800ms). This extraction call fires *after* the user already has their plan text, so the ~200–300ms latency is invisible.

**Module structure:**
- `parseHaikuResponse` — pure: extracts and validates the JSON array from Haiku's text response. Tolerates leading/trailing prose by scanning for the first `[...]` block. Exported for unit testing.
- `mergeNutrition` — pure: attaches per-serving nutrition from `recipeDataMap`. Only picks the 5 nutrition fields — Spoonacular fields like `id`, `title`, `url` are not copied. Exported for unit testing.
- `extractMealsFromPlan` — async: calls Haiku, then runs the two pure steps. Returns `[]` on any failure (non-fatal: the user already has their plan).

```js
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const EXTRACTION_PROMPT =
`Extract the meals from the meal plan below. Return ONLY a JSON array — no explanation, no markdown fences.

Each element must have exactly these fields:
  "meal_type"  — one of "breakfast", "lunch", "dinner" (lowercase)
  "meal_name"  — the recipe title exactly as it appears in the plan
  "recipe_url" — the URL from the markdown link, or null if there is none

Meal plan:
`;

export function parseHaikuResponse(text) {
  try {
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return [];
    const parsed = JSON.parse(match[0]);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item =>
      item !== null &&
      typeof item === 'object' &&
      ['breakfast', 'lunch', 'dinner'].includes(item.meal_type) &&
      typeof item.meal_name === 'string' &&
      item.meal_name.trim() !== ''
    );
  } catch {
    return [];
  }
}

export function mergeNutrition(meals, recipeDataMap) {
  return meals.map(meal => {
    if (!meal.recipe_url) return meal;
    const d = recipeDataMap.get(meal.recipe_url);
    if (!d) return meal;
    return {
      ...meal,
      calories_per_serving: d.calories_per_serving,
      protein_per_serving:  d.protein_per_serving,
      carbs_per_serving:    d.carbs_per_serving,
      fat_per_serving:      d.fat_per_serving,
      fiber_per_serving:    d.fiber_per_serving,
    };
  });
}

export async function extractMealsFromPlan(planText, recipeDataMap = new Map()) {
  try {
    const response = await client.messages.create({
      model:      'claude-haiku-4-5-20251001',
      max_tokens: 512,
      messages:   [{ role: 'user', content: EXTRACTION_PROMPT + planText }]
    });
    const text  = response.content.find(b => b.type === 'text')?.text ?? '';
    const meals = parseHaikuResponse(text);
    return mergeNutrition(meals, recipeDataMap);
  } catch (err) {
    console.warn('Meal extraction failed (non-critical):', err.message);
    return [];
  }
}
```

---

### `src/agent/noteExtractor.js`

Runs asynchronously after every conversation (fire-and-forget from the route). Uses a separate Haiku call to extract personal insights from what the user said in this session, then stores them in `users.memory_notes`.

Why a separate call instead of asking the main agent to do it? The main agent's job is to produce a meal plan — adding note extraction to its responsibilities would change its output format and require extra prompt engineering. A clean separation means the main agent stays focused.

```js
import Anthropic from '@anthropic-ai/sdk';
import { addMemoryNotes } from '../memory/userMemory.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function extractAndSaveNotes(userId, history) {
  if (!history?.length) return;

  // Only look at user messages — the agent's responses don't contain new user facts
  const userMessages = history
    .filter(h => h.role === 'user')
    .map(h => h.content)
    .join('\n');

  if (!userMessages.trim()) return;

  try {
    const response = await client.messages.create({
      model:      'claude-haiku-4-5-20251001',
      max_tokens: 256,
      messages: [{
        role:    'user',
        content: `Based on what this user said, extract 1-3 short personal insights to remember for future meal planning sessions.
Focus on: food likes/dislikes, lifestyle details, health goals, constraints, or anything specific they mentioned that isn't already in their profile.
If nothing new and meaningful was said, return an empty JSON array.
Return ONLY a JSON array of short strings, e.g. ["Prefers lighter dinners", "Dislikes tofu"].

User messages:
${userMessages}`
      }]
    });

    const text = response.content.find(b => b.type === 'text')?.text ?? '[]';
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return;

    const notes = JSON.parse(match[0]);
    if (Array.isArray(notes) && notes.length > 0) {
      addMemoryNotes(userId, notes);
    }
  } catch (err) {
    // Non-critical — note extraction failure should never break the user experience
    console.warn('Note extraction failed (non-critical):', err.message);
  }
}
```

---

## 8. API Routes

### `src/routes/users.js`

All user input is validated before hitting the database. `validateUserFields` is a private helper that returns a list of error strings — both routes call it and return a `400` with all errors joined if any fail. The function takes a `requireAll` flag: `true` for POST (every required field must be present), `false` for PUT (only validate what was sent).

Fields validated:
- `id` — UUID regex (`/^[0-9a-f]{8}-...-[0-9a-f]{12}$/i`)
- `name` — non-empty string, ≤ 100 chars
- `age` — integer 10–120
- `gender` — `"male"` or `"female"`
- `height_cm` — finite number 50–300
- `weight_kg` — finite number 20–500
- `activity_level` — one of 5 enum values
- `goal` — one of 3 enum values
- `dietary_preference` — optional; if present, must be one of 4 enum values
- `allergies` — optional; if present, must be an array of strings

```js
import { Router } from 'express';
import { getUserById, createUser, updateUser } from '../memory/userMemory.js';

const router = Router();

const ACTIVITY_LEVELS = ['sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extra_active'];
const GOALS           = ['lose_weight', 'maintain', 'gain_muscle'];
const DIETARY_PREFS   = ['none', 'vegetarian', 'vegan', 'pescetarian'];
const UUID_RE         = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateUserFields(fields, requireAll = false) {
  const errors = [];
  const has = key => requireAll || key in fields;

  if (has('id')) {
    if (!fields.id || !UUID_RE.test(fields.id))
      errors.push('id must be a valid UUID');
  }
  if (has('name')) {
    if (!fields.name || typeof fields.name !== 'string' || !fields.name.trim())
      errors.push('name is required');
    else if (fields.name.trim().length > 100)
      errors.push('name must be 100 characters or fewer');
  }
  if (has('age')) {
    const age = Number(fields.age);
    if (!Number.isInteger(age) || age < 10 || age > 120)
      errors.push('age must be an integer between 10 and 120');
  }
  if (has('gender')) {
    if (!['male', 'female'].includes(fields.gender))
      errors.push('gender must be "male" or "female"');
  }
  if (has('height_cm')) {
    const h = Number(fields.height_cm);
    if (!Number.isFinite(h) || h < 50 || h > 300)
      errors.push('height_cm must be a number between 50 and 300');
  }
  if (has('weight_kg')) {
    const w = Number(fields.weight_kg);
    if (!Number.isFinite(w) || w < 20 || w > 500)
      errors.push('weight_kg must be a number between 20 and 500');
  }
  if (has('activity_level')) {
    if (!ACTIVITY_LEVELS.includes(fields.activity_level))
      errors.push(`activity_level must be one of: ${ACTIVITY_LEVELS.join(', ')}`);
  }
  if (has('goal')) {
    if (!GOALS.includes(fields.goal))
      errors.push(`goal must be one of: ${GOALS.join(', ')}`);
  }
  if ('dietary_preference' in fields && fields.dietary_preference !== undefined) {
    if (!DIETARY_PREFS.includes(fields.dietary_preference))
      errors.push(`dietary_preference must be one of: ${DIETARY_PREFS.join(', ')}`);
  }
  if ('allergies' in fields && fields.allergies !== undefined) {
    if (!Array.isArray(fields.allergies) || !fields.allergies.every(a => typeof a === 'string'))
      errors.push('allergies must be an array of strings');
  }
  return errors;
}

router.get('/:id', (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

router.post('/', (req, res) => {
  const { id, name, age, gender, height_cm, weight_kg, activity_level, goal, dietary_preference, allergies } = req.body;
  const fields = { id, name, age, gender, height_cm, weight_kg, activity_level, goal, dietary_preference, allergies };

  const errors = validateUserFields(fields, true);
  if (errors.length > 0) return res.status(400).json({ error: errors.join('; ') });

  try {
    createUser(fields);
    res.status(201).json({ success: true, id });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint'))
      return res.status(409).json({ error: 'User already exists' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const allowed = ['name', 'age', 'gender', 'height_cm', 'weight_kg', 'activity_level', 'goal', 'dietary_preference', 'allergies'];
  const updates = {};
  for (const field of allowed) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }
  if (Object.keys(updates).length === 0)
    return res.status(400).json({ error: 'No valid fields to update' });

  const errors = validateUserFields(updates, false);
  if (errors.length > 0) return res.status(400).json({ error: errors.join('; ') });

  updateUser(req.params.id, updates);
  res.json({ success: true });
});

export default router;
```

---

### `src/routes/meals.js`

Routes are keyed on `/:userId/` rather than query params — cleaner REST structure and easier to read in logs.

```js
import { Router } from 'express';
import { getMealHistory, getFavorites, addFavorite, removeFavorite } from '../memory/userMemory.js';

const router = Router();

// History page — returns [{date, meals:[]}] grouped by date, newest first
router.get('/:userId/history', (req, res) => {
  res.json(getMealHistory(req.params.userId, 30));
});

// Get all saved favorites (enriched with nutrition from recent_meals if needed)
router.get('/:userId/favorites', (req, res) => {
  res.json({ favorites: getFavorites(req.params.userId) });
});

// Save a meal to favorites — called when the user clicks the heart icon
router.post('/:userId/favorites', (req, res) => {
  addFavorite(req.params.userId, req.body);
  res.status(201).json({ success: true });
});

// Remove a favorite by recipe_url (not by ID — the URL is the stable identifier)
router.delete('/:userId/favorites', (req, res) => {
  removeFavorite(req.params.userId, req.body.recipe_url);
  res.json({ success: true });
});

export default router;
```

---

### `src/routes/agent.js`

This route uses SSE (Server-Sent Events) instead of a regular JSON response. SSE lets the server push multiple events over a single long-lived HTTP connection — the frontend receives status messages and plan chunks as they arrive, rather than waiting for the whole response.

Why SSE instead of WebSockets? SSE is unidirectional (server → client) which is exactly what we need here. It's simpler to implement and works natively with `fetch` in the browser. WebSockets would add unnecessary complexity for a one-way streaming use case.

`extractAndSaveNotes` is called **after** `res.end()` — fire-and-forget. The user has already received their meal plan; note extraction can fail silently without affecting the user experience.

The `/generate` route has a tight per-IP rate limit. Each request makes Anthropic + Spoonacular calls; without a limit a tight loop would drain both quotas in minutes. 10 requests per 15 minutes is generous for real use (a typical user generates 1–3 plans per day) and protective against abuse.

```js
import { Router }    from 'express';
import rateLimit      from 'express-rate-limit';
import { getUserById, getFavorites } from '../memory/userMemory.js';
import { runAgent }   from '../agent/agent.js';
import { calculateTDEE } from '../agent/tools.js';
import { extractAndSaveNotes } from '../agent/noteExtractor.js';

const generateLimiter = rateLimit({
  windowMs:        15 * 60 * 1000,
  limit:           10,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  message:         { error: 'Too many requests. Please wait a few minutes before generating another plan.' }
});

const router = Router();

// POST /api/agent/generate — streams response as SSE
router.post('/generate', generateLimiter, async (req, res) => {
  const { user_id, message, history = [] } = req.body;

  if (!user_id) return res.status(400).json({ error: 'user_id is required' });

  const user = getUserById(user_id);
  if (!user) return res.status(404).json({ error: 'User not found. Please complete your profile first.' });

  // SSE headers — tells the browser to keep the connection open and expect events
  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection',    'keep-alive');

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    // Pre-compute TDEE server-side — no need to burn an agent iteration on a formula
    const tdee      = calculateTDEE(user);
    const favorites = getFavorites(user.id);
    const userMessage = message?.trim() || 'Please generate my meal plan for today.';

    const result = await runAgent(
      user, userMessage, tdee, favorites, history,
      (chunk)  => send({ type: 'chunk',  text: chunk }),   // plan text arrives here
      (status) => send({ type: 'status', text: status })   // "Searching recipes..." etc
    );

    // Send the parsed meal array so the UI can render meal cards immediately
    send({ type: 'done', meals: result.meals });

    // Non-blocking: extract personal insights from this conversation and save them.
    // Runs after the response is sent — failure here doesn't affect the user.
    extractAndSaveNotes(user.id, [
      ...history,
      { role: 'user',      content: userMessage },
      { role: 'assistant', content: result.plan }
    ]);

  } catch (err) {
    console.error('Agent error:', err);
    send({ type: 'error', message: err.message });
  } finally {
    res.end();
  }
});

export default router;
```

---

## 9. Server Entry Point

### `src/index.js`

```js
import 'dotenv/config';
import express   from 'express';
import cors      from 'cors';
import rateLimit from 'express-rate-limit';

import { initVectorStore } from './rag/vectorStore.js';
import usersRouter         from './routes/users.js';
import mealsRouter         from './routes/meals.js';
import agentRouter         from './routes/agent.js';

const app  = express();
const PORT = process.env.PORT || 3001;

app.use(cors({ origin: 'http://localhost:3000' }));
app.use(express.json());

// General rate limit — prevents scraping and runaway clients.
// The tighter per-route limit on /api/agent/generate is applied in routes/agent.js.
app.use('/api', rateLimit({
  windowMs:        60 * 1000, // 1 minute
  limit:           120,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  message:         { error: 'Too many requests. Please slow down.' }
}));

app.use('/api/users', usersRouter);
app.use('/api/meals', mealsRouter);
app.use('/api/agent', agentRouter);

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

async function start() {
  try {
    // Initialize the RAG vector store before accepting any requests
    await initVectorStore();
    app.listen(PORT, () => {
      console.log(`🚀 NutriAgent backend running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

start();
```

---

## 10. Tests

Uses Node.js built-in test runner (`node:test`) — no extra dependencies. All three test files are pure unit tests that run in milliseconds with no network calls, no DB, and no ML model required.

```bash
npm test
```

### `src/tests/tdee.test.js`

Tests `calculateTDEE` from `tools.js`. Covers every branch of the Mifflin-St Jeor formula and all business logic: both gender formulas (with hand-verified numbers), all 5 PAL multipliers, all 3 goal adjustments, meal splits for every goal, and the `?? 0` / `?? MEAL_SPLIT.maintain` nullish coalescing fallbacks for unknown goal values.

### `src/tests/mealExtractor.test.js`

Tests the two exported pure functions from `mealExtractor.js`. `extractMealsFromPlan` itself is not unit-tested because it makes a live Anthropic API call — the logic that can silently break is fully covered by testing its two steps in isolation.

**`parseHaikuResponse`** — valid input: clean JSON array, `null` recipe_url, JSON embedded in leading/trailing prose. Invalid input: empty string, no JSON array, malformed JSON, invalid `meal_type`, missing `meal_name`, `null` items, object instead of array.

**`mergeNutrition`** — attaches all 5 nutrition fields when URL matches, leaves meal unchanged when URL is absent or null, does not overwrite `meal_name`/`recipe_url` with Spoonacular's `id`/`title`/`url` fields, does not mutate the input meal objects.

### `src/tests/validation.test.js`

Tests the `validateUserFields` logic from `routes/users.js`. The function is private to the route file, so the test mirrors it as a standalone pure function (kept in sync manually).

Covers: all valid enum values accepted, all boundary numeric values (age 10/120, height 50/300, weight 20/500), UUID regex, name length, fractional age rejected, string-as-number rejected, invalid enums rejected, non-array allergies rejected, optional fields absent from PUT body → no errors, `requireAll=true` catches all missing required fields at once, two invalid fields produce two errors.

### `src/tests/vectorStore.test.js`

Tests `cosineSimilarity` and `chunkText` from `vectorStore.js`, plus the retrieval pipeline logic (threshold + topK) using synthetic pre-computed embeddings — no ML model invoked.
- **`cosineSimilarity`**: boundary cases (1.0, 0.0, -1.0), 45° unit vectors (cos = 1/√2), non-unit vector scaling invariance
- **Retrieval pipeline**: correct ranking, threshold filtering (excludes below-threshold results), topK limiting, edge cases (nothing passes threshold, everything passes)
- **`chunkText`**: single paragraph, multi-paragraph combining, maxLength splitting, empty/whitespace inputs, blank paragraph filtering

---

## 11. Running the Backend

```bash
cd backend
npm install

cp .env.example .env
# Fill in ANTHROPIC_API_KEY, SPOONACULAR_API_KEY, API_NINJAS_KEY

npm run dev
```

**First run output:**
```
📚 Indexing 4 knowledge base files...
✅ Vector store ready: 47 chunks indexed
🚀 NutriAgent backend running on http://localhost:3001
```

On the first run `@xenova/transformers` downloads the `all-MiniLM-L6-v2` model (~25MB) and caches it locally. Every subsequent start skips the download and indexes immediately.

### API Endpoint Summary

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/users` | Create user (onboarding) |
| `GET` | `/api/users/:id` | Get user profile |
| `PUT` | `/api/users/:id` | Update user profile |
| `POST` | `/api/agent/generate` | Generate meal plan (SSE stream) |
| `GET` | `/api/meals/:userId/history` | Meal history grouped by date |
| `GET` | `/api/meals/:userId/favorites` | Get all favorites |
| `POST` | `/api/meals/:userId/favorites` | Save a favorite |
| `DELETE` | `/api/meals/:userId/favorites` | Remove a favorite (body: `{recipe_url}`) |

---

*See `implementation-guide-basic.md` for architecture and data model overview.*
*See `implementation-guide-frontend.md` for the Next.js frontend reference.*
