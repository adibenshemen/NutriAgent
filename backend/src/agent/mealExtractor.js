// Post-plan meal extraction via a dedicated Haiku call.
//
// Why Haiku instead of regex?
//   The regex approach required 3 nested fallbacks because we were trying to parse
//   a human-readable format programmatically. Haiku understands the plan semantically —
//   if the agent ever changes its phrasing, spacing, or ordering, Haiku adapts. Regex breaks.
//
// Why not a submit_meal_plan tool in the main agent loop?
//   Tool calls don't stream. Moving the plan into a tool call would either break the
//   streaming UX or add a full extra agent iteration. This call fires after the user
//   already has their plan text, so the small latency (~200-300ms) is invisible.
//
// Module structure:
//   parseHaikuResponse  — pure: JSON extraction + validation (exported for testing)
//   mergeNutrition      — pure: attach per-serving nutrition from recipeDataMap (exported for testing)
//   extractMealsFromPlan — async: orchestrates the Haiku call + the two pure steps

import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const EXTRACTION_PROMPT =
`Extract the meals from the meal plan below. Return ONLY a JSON array — no explanation, no markdown fences.

Each element must have exactly these fields:
  "meal_type"  — one of "breakfast", "lunch", "dinner" (lowercase)
  "meal_name"  — the recipe title exactly as it appears in the plan
  "recipe_url" — the URL from the markdown link, or null if there is none

Example output:
[
  {"meal_type":"breakfast","meal_name":"Greek Yogurt Parfait","recipe_url":"https://spoonacular.com/greek-yogurt-parfait-123"},
  {"meal_type":"lunch","meal_name":"Grilled Chicken Bowl","recipe_url":"https://spoonacular.com/grilled-chicken-bowl-456"},
  {"meal_type":"dinner","meal_name":"Salmon with Roasted Veggies","recipe_url":"https://spoonacular.com/salmon-789"}
]

Meal plan:
`;

// Parses and validates the JSON array from Haiku's response text.
// Tolerates leading/trailing prose by scanning for the first [...] block.
// Exported for unit testing.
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

// Enriches extracted meals with per-serving nutrition from recipeDataMap.
// The map is populated during the agent loop from search_recipes tool results —
// this is more reliable than parsing macros from plan text (which are already scaled
// by servings and would need to be reversed).
// Exported for unit testing.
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

// Main entry point — called from agent.js after the plan text is complete.
// Failure is non-fatal: if the Haiku call or JSON parse fails, returns [] so
// the rest of the agent response still reaches the user normally.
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
