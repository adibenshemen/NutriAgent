import axios from 'axios';
import { queryVectorStore } from '../rag/vectorStore.js';

// ─── Tool Definitions ─────────────────────────────────────────────────────────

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
        activity: {
          type: 'string',
          description: 'The exercise activity (e.g. "yoga", "running", "HIIT", "weightlifting", "cycling", "swimming", "walking")'
        },
        weight_kg:        { type: 'number', description: 'User\'s weight in kg' },
        duration_minutes: { type: 'number', description: 'Duration in minutes' }
      },
      required: ['activity', 'weight_kg', 'duration_minutes']
    }
  },

  {
    name: 'search_recipes',
    description:
      'Search for recipes by dish type or main ingredient — no nutritional filters. ' +
      'Call this for each meal that needs a recipe — typically breakfast, lunch, and dinner. ' +
      'All calls go in the same parallel turn. Skip a meal only if the user already specified exactly what they want to eat for it. ' +
      'Returns up to 3 recipes with full nutrition per serving. ' +
      'Use the returned calories_per_serving and the meal calorie target from the system prompt ' +
      'to calculate how many servings the user should eat (round to nearest 0.5). ' +
      'Scale all macros by that multiplier.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Short 2-3 word dish search. Keep it simple and generic — Spoonacular fails on specific queries. Good: "eggs breakfast", "salmon bowl", "fish dinner", "pasta lunch". Bad: "light post-swim gluten-free eggs toast".'
        },
        exclude_ingredients: {
          type: 'string',
          description: 'Comma-separated ingredients to exclude — use the exclusion list from the system prompt. Do not pass intolerances separately, this already handles everything.'
        }
      },
      required: ['query']
    }
  }
];

// ─── TDEE (exported for use in routes, not as an agent tool) ─────────────────

const PAL = {
  sedentary:          1.2,
  lightly_active:     1.375,
  moderately_active:  1.55,
  very_active:        1.725,
  extra_active:       1.9
};

const GOAL_ADJUSTMENT = {
  lose_weight:  -500,
  maintain:        0,
  gain_muscle:  +300
};

const MEAL_SPLIT = {
  lose_weight:  { breakfast: 0.30, lunch: 0.35, dinner: 0.25 },
  maintain:     { breakfast: 0.25, lunch: 0.35, dinner: 0.30 },
  gain_muscle:  { breakfast: 0.25, lunch: 0.35, dinner: 0.30 }
};

export function calculateTDEE(user) {
  const bmr = user.gender === 'male'
    ? 10 * user.weight_kg + 6.25 * user.height_cm - 5 * user.age + 5
    : 10 * user.weight_kg + 6.25 * user.height_cm - 5 * user.age - 161;

  const tdee           = Math.round(bmr * PAL[user.activity_level]);
  const goal_adj       = GOAL_ADJUSTMENT[user.goal] ?? 0;
  const target         = tdee + goal_adj;
  const split          = MEAL_SPLIT[user.goal] ?? MEAL_SPLIT.maintain;

  return {
    bmr:              Math.round(bmr),
    tdee,
    target_calories:  target,
    meal_targets: {
      breakfast: Math.round(target * split.breakfast),
      lunch:     Math.round(target * split.lunch),
      dinner:    Math.round(target * split.dinner)
    }
  };
}

// ─── Tool Implementations ────────────────────────────────────────────────────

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

    return {
      recipes: results.map(r => {
        const n = r.nutrition?.nutrients ?? [];
        const get = name => Math.round(n.find(x => x.name === name)?.amount ?? 0);
        return {
          id:       r.id,
          title:    r.title,
          url:      r.sourceUrl ?? `https://spoonacular.com/recipes/${r.id}`,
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

// ─── Knowledge Base ───────────────────────────────────────────────────────────

export async function queryKnowledgeBase({ query }) {
  const results = await queryVectorStore(query, 3, 0.3);
  if (!results.length) {
    return { result: 'No relevant guidelines found — use your general nutrition knowledge.' };
  }
  return { result: results.map(r => r.content).join('\n\n---\n\n') };
}

// ─── Tool Router ─────────────────────────────────────────────────────────────

export async function executeTool(toolName, toolInput) {
  switch (toolName) {
    case 'query_knowledge_base': return await queryKnowledgeBase(toolInput);
    case 'get_calories_burned':  return await getCaloriesBurned(toolInput);
    case 'search_recipes':       return await searchRecipes(toolInput);
    default: return { error: 'unknown_tool', tool: toolName };
  }
}
