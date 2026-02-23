import { v4 as uuidv4 } from 'uuid';
import db from './db.js';

// ─── Users ────────────────────────────────────────────────────────────────────

export function getUserById(id) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return null;
  return {
    ...user,
    allergies:    JSON.parse(user.allergies     || '[]'),
    memory_notes: JSON.parse(user.memory_notes  || '[]')
  };
}

export function createUser(data) {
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

// ─── Recent Meals (used by agent for variety enforcement) ─────────────────────

export function getRecentMeals(userId, days = 14) {
  return db.prepare(`
    SELECT meal_name, recipe_url, meal_type, date FROM recent_meals
    WHERE user_id = ?
      AND date >= date('now', '-${days} days')
    ORDER BY date DESC
  `).all(userId);
}

// ─── Meal History (grouped by date, used by history UI page) ─────────────────

export function getMealHistory(userId, limit = 30) {
  const meals = db.prepare(`
    SELECT * FROM recent_meals
    WHERE user_id = ?
    ORDER BY date DESC, meal_type ASC
    LIMIT ?
  `).all(userId, limit);

  // Group into [{ date, meals: [...] }] for the frontend
  const byDate = {};
  for (const meal of meals) {
    if (!byDate[meal.date]) byDate[meal.date] = [];
    byDate[meal.date].push(meal);
  }
  return Object.entries(byDate).map(([date, meals]) => ({ date, meals }));
}

export function saveRecentMeals(userId, meals) {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

  // Clear today's entries first so re-generating doesn't create duplicates
  db.prepare('DELETE FROM recent_meals WHERE user_id = ? AND date = ?').run(userId, today);

  const insert = db.prepare(`
    INSERT INTO recent_meals
      (id, user_id, date, meal_type, meal_name, recipe_url,
       calories_per_serving, protein_per_serving, carbs_per_serving, fat_per_serving, fiber_per_serving)
    VALUES
      (@id, @userId, @date, @meal_type, @meal_name, @recipe_url,
       @calories_per_serving, @protein_per_serving, @carbs_per_serving, @fat_per_serving, @fiber_per_serving)
  `);

  const insertMany = db.transaction((meals) => {
    for (const meal of meals) {
      insert.run({
        id:                   uuidv4(),
        userId,
        date:                 today,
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

export function getFavorites(userId) {
  const favorites = db.prepare(
    'SELECT * FROM favorites WHERE user_id = ? ORDER BY saved_at DESC'
  ).all(userId);

  // Enrich favorites that are missing nutrition data from recent_meals (most recent entry wins)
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

// ─── Memory Notes (learned preferences across sessions) ───────────────────────

export function getMemoryNotes(userId) {
  const user = db.prepare('SELECT memory_notes FROM users WHERE id = ?').get(userId);
  return JSON.parse(user?.memory_notes || '[]');
}

export function addMemoryNotes(userId, newNotes) {
  if (!newNotes?.length) return;
  const existing = getMemoryNotes(userId);
  // Keep last 20 notes max to avoid prompt bloat
  const merged = [...existing, ...newNotes].slice(-20);
  db.prepare('UPDATE users SET memory_notes = ? WHERE id = ?')
    .run(JSON.stringify(merged), userId);
}
