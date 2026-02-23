import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHaikuResponse, mergeNutrition } from '../agent/mealExtractor.js';

// ─── parseHaikuResponse ───────────────────────────────────────────────────────
// Tests the JSON extraction + validation logic.
// extractMealsFromPlan itself is not tested here because it makes a live
// Anthropic API call — the two exported pure functions cover the logic that
// can actually break.

describe('parseHaikuResponse – valid input', () => {
  test('parses a clean JSON array with all three meals', () => {
    const text = JSON.stringify([
      { meal_type: 'breakfast', meal_name: 'Greek Yogurt Parfait', recipe_url: 'https://example.com/yogurt' },
      { meal_type: 'lunch',     meal_name: 'Chicken Bowl',         recipe_url: 'https://example.com/chicken' },
      { meal_type: 'dinner',    meal_name: 'Salmon and Veggies',   recipe_url: 'https://example.com/salmon' },
    ]);

    const result = parseHaikuResponse(text);
    assert.equal(result.length, 3);
    assert.equal(result[0].meal_name, 'Greek Yogurt Parfait');
    assert.equal(result[1].meal_type, 'lunch');
    assert.equal(result[2].recipe_url, 'https://example.com/salmon');
  });

  test('accepts null recipe_url (meal from memory with no link)', () => {
    const text = JSON.stringify([
      { meal_type: 'breakfast', meal_name: 'Oatmeal', recipe_url: null },
    ]);
    const result = parseHaikuResponse(text);
    assert.equal(result.length, 1);
    assert.equal(result[0].recipe_url, null);
  });

  test('extracts JSON even when Haiku adds leading explanation text', () => {
    const text = 'Here are the meals from the plan:\n' +
      JSON.stringify([{ meal_type: 'lunch', meal_name: 'Pasta', recipe_url: null }]);

    const result = parseHaikuResponse(text);
    assert.equal(result.length, 1);
    assert.equal(result[0].meal_name, 'Pasta');
  });

  test('extracts JSON even when Haiku adds trailing text', () => {
    const text = JSON.stringify([{ meal_type: 'dinner', meal_name: 'Steak', recipe_url: 'https://example.com' }]) +
      '\n\nI hope this helps!';

    const result = parseHaikuResponse(text);
    assert.equal(result.length, 1);
    assert.equal(result[0].meal_name, 'Steak');
  });

  test('all three meal_type values are accepted', () => {
    const text = JSON.stringify([
      { meal_type: 'breakfast', meal_name: 'A', recipe_url: null },
      { meal_type: 'lunch',     meal_name: 'B', recipe_url: null },
      { meal_type: 'dinner',    meal_name: 'C', recipe_url: null },
    ]);
    const result = parseHaikuResponse(text);
    assert.equal(result.length, 3);
  });
});

describe('parseHaikuResponse – invalid / malformed input', () => {
  test('returns [] for completely empty string', () => {
    assert.deepEqual(parseHaikuResponse(''), []);
  });

  test('returns [] when response has no JSON array', () => {
    assert.deepEqual(parseHaikuResponse('Sorry, I could not find any meals.'), []);
  });

  test('returns [] for malformed JSON', () => {
    assert.deepEqual(parseHaikuResponse('[{meal_type: breakfast, meal_name: Oats}]'), []);
  });

  test('filters out items with invalid meal_type', () => {
    const text = JSON.stringify([
      { meal_type: 'snack',     meal_name: 'Apple',  recipe_url: null }, // invalid
      { meal_type: 'breakfast', meal_name: 'Oatmeal', recipe_url: null }, // valid
    ]);
    const result = parseHaikuResponse(text);
    assert.equal(result.length, 1);
    assert.equal(result[0].meal_name, 'Oatmeal');
  });

  test('filters out items with missing meal_name', () => {
    const text = JSON.stringify([
      { meal_type: 'lunch', meal_name: '', recipe_url: null },
      { meal_type: 'dinner', recipe_url: null }, // no meal_name key
    ]);
    assert.deepEqual(parseHaikuResponse(text), []);
  });

  test('filters out null items within the array', () => {
    const text = JSON.stringify([
      null,
      { meal_type: 'breakfast', meal_name: 'Eggs', recipe_url: null },
    ]);
    const result = parseHaikuResponse(text);
    assert.equal(result.length, 1);
    assert.equal(result[0].meal_name, 'Eggs');
  });

  test('returns [] when the top-level value is an object, not an array', () => {
    const text = JSON.stringify({ meal_type: 'breakfast', meal_name: 'Oats' });
    assert.deepEqual(parseHaikuResponse(text), []);
  });
});

// ─── mergeNutrition ───────────────────────────────────────────────────────────
// Tests that per-serving nutrition from recipeDataMap is correctly attached.

const BREAKFAST_URL = 'https://example.com/yogurt';
const LUNCH_URL     = 'https://example.com/chicken';

const BASE_MEALS = [
  { meal_type: 'breakfast', meal_name: 'Greek Yogurt Parfait', recipe_url: BREAKFAST_URL },
  { meal_type: 'lunch',     meal_name: 'Chicken Bowl',         recipe_url: LUNCH_URL },
  { meal_type: 'dinner',    meal_name: 'Home Pasta',           recipe_url: null },
];

const NUTRITION = {
  calories_per_serving: 300,
  protein_per_serving:  25,
  carbs_per_serving:    35,
  fat_per_serving:      8,
  fiber_per_serving:    3,
};

describe('mergeNutrition – nutrition attachment', () => {
  test('attaches all 5 nutrition fields when URL is in the map', () => {
    const map = new Map([[BREAKFAST_URL, NUTRITION]]);
    const result = mergeNutrition(BASE_MEALS, map);

    const breakfast = result.find(m => m.meal_type === 'breakfast');
    assert.equal(breakfast.calories_per_serving, 300);
    assert.equal(breakfast.protein_per_serving,   25);
    assert.equal(breakfast.carbs_per_serving,     35);
    assert.equal(breakfast.fat_per_serving,        8);
    assert.equal(breakfast.fiber_per_serving,      3);
  });

  test('leaves meal unchanged when URL is not in the map', () => {
    const map = new Map([[BREAKFAST_URL, NUTRITION]]); // only breakfast
    const result = mergeNutrition(BASE_MEALS, map);

    const lunch = result.find(m => m.meal_type === 'lunch');
    assert.equal(lunch.calories_per_serving, undefined);
    assert.equal(lunch.meal_name, 'Chicken Bowl'); // original fields intact
  });

  test('leaves meal unchanged when recipe_url is null', () => {
    const map = new Map([[BREAKFAST_URL, NUTRITION]]);
    const result = mergeNutrition(BASE_MEALS, map);

    const dinner = result.find(m => m.meal_type === 'dinner');
    assert.equal(dinner.calories_per_serving, undefined);
    assert.equal(dinner.meal_name, 'Home Pasta');
  });

  test('does not overwrite meal_type or meal_name with tool data fields', () => {
    // recipeDataMap entries have id, title, url from Spoonacular — these should not
    // bleed into the meal object (which uses meal_name / recipe_url instead)
    const toolData = { ...NUTRITION, id: 99, title: 'Different Title', url: 'https://other.com' };
    const map = new Map([[BREAKFAST_URL, toolData]]);
    const result = mergeNutrition(BASE_MEALS, map);

    const breakfast = result.find(m => m.meal_type === 'breakfast');
    assert.equal(breakfast.meal_name, 'Greek Yogurt Parfait'); // not overwritten
    assert.equal(breakfast.recipe_url, BREAKFAST_URL);         // not overwritten
  });

  test('empty map → all meals returned without nutrition', () => {
    const result = mergeNutrition(BASE_MEALS, new Map());
    assert.ok(result.every(m => m.calories_per_serving === undefined));
  });

  test('empty meals array → returns empty array', () => {
    assert.deepEqual(mergeNutrition([], new Map([[BREAKFAST_URL, NUTRITION]])), []);
  });

  test('preserves original meal objects (does not mutate input)', () => {
    const map = new Map([[BREAKFAST_URL, NUTRITION]]);
    const original = { meal_type: 'breakfast', meal_name: 'Yogurt', recipe_url: BREAKFAST_URL };
    mergeNutrition([original], map);
    // original should not have been mutated
    assert.equal(original.calories_per_serving, undefined);
  });
});
