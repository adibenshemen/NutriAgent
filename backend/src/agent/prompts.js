// ─── Ingredient exclusion lists ───────────────────────────────────────────────

const MEAT_ONLY    = 'chicken,beef,pork,turkey,lamb,duck,bacon,ham,sausage,pepperoni,salami';
const FISH_SEAFOOD = 'anchovies,tuna,salmon,shrimp,lobster,crab,clams,oysters,fish,tilapia,cod,sardines';
const DAIRY_EGG    = 'milk,cheese,butter,cream,yogurt,eggs,whey,casein,ghee,honey';

export function buildExcludeList(user) {
  const pref  = user.dietary_preference ?? 'none';
  const parts = [];

  if      (pref === 'vegan')       parts.push(MEAT_ONLY, FISH_SEAFOOD, DAIRY_EGG);
  else if (pref === 'vegetarian')  parts.push(MEAT_ONLY, FISH_SEAFOOD);
  else if (pref === 'pescetarian') parts.push(MEAT_ONLY);

  const allergyMap = {
    dairy:  'milk,cheese,butter,cream,yogurt,whey',
    nut:    'almonds,cashews,walnuts,pecans,pistachios,hazelnuts',
    peanut: 'peanuts,peanut butter',
    gluten: 'wheat,barley,rye,seitan',
    soy:    'tofu,tempeh,edamame,soy milk,soy sauce',
    egg:    'eggs,egg whites',
    fish:   'fish,salmon,tuna,cod,tilapia,anchovies,sardines'
  };
  for (const a of (user.allergies ?? [])) {
    if (allergyMap[a]) parts.push(allergyMap[a]);
  }

  return [...new Set(parts.join(',').split(','))].filter(Boolean).join(',');
}

// ─── System Prompt Builder ────────────────────────────────────────────────────

export function buildSystemPrompt(user, recentMeals, favorites, tdee, memoryNotes = []) {
  const pref = user.dietary_preference ?? 'none';

  const restrictions = [];
  if (pref !== 'none') restrictions.push(pref);
  if (user.allergies?.length > 0) restrictions.push(...user.allergies.map(a => `${a} allergy`));

  const restrictionText = restrictions.length > 0
    ? `Dietary restrictions: ${restrictions.join(', ')}.`
    : 'No dietary restrictions.';

  const excludeList = buildExcludeList(user);
  const excludeNote = excludeList
    ? `Always pass this as exclude_ingredients in every search_recipes call: \`${excludeList}\`\nAlso append any specific foods or ingredients the user dislikes or hates (from "What I've Learned About You" above) to that exclude_ingredients list.`
    : 'No ingredient exclusions needed from profile.\nStill append any specific foods or ingredients the user dislikes or hates (from "What I\'ve Learned About You" above) to exclude_ingredients in every search_recipes call.';

  const formatMeal = (m, showDate = false) => {
    const label = m.meal_type
      ? m.meal_type.charAt(0).toUpperCase() + m.meal_type.slice(1) + ': '
      : '';
    let line = `  - ${label}${m.meal_name}`;
    if (m.recipe_url) line += ` → ${m.recipe_url}`;
    if (showDate && m.date) line += ` (${m.date})`;
    if (m.calories_per_serving) {
      line += `\n    ${m.calories_per_serving} kcal/serving | Protein: ${m.protein_per_serving}g | Carbs: ${m.carbs_per_serving}g | Fat: ${m.fat_per_serving}g | Fiber: ${m.fiber_per_serving}g`;
      line += `\n    → servings = meal_target ÷ ${m.calories_per_serving}, round to nearest 0.5, scale macros`;
    }
    return line;
  };

  // Cross-reference favorites with recent meals to get nutrition data
  const recentByUrl = new Map(
    recentMeals.filter(m => m.recipe_url && m.calories_per_serving).map(m => [m.recipe_url, m])
  );

  const favoritesList = favorites?.length > 0
    ? favorites.map(f => formatMeal({ ...f, ...(recentByUrl.get(f.recipe_url) ?? {}) })).join('\n')
    : '  none saved yet';

  const recentList = recentMeals.length > 0
    ? recentMeals.map(m => formatMeal(m, true)).join('\n')
    : '  none yet';

  const goalLabel = { lose_weight: 'Lose weight', maintain: 'Maintain', gain_muscle: 'Gain muscle' }[user.goal] ?? user.goal;

  return `You are NutriAgent, an expert AI meal planning assistant. Generate a personalized daily meal plan (breakfast, lunch, dinner).

## User Profile
- Name: ${user.name}
- Age: ${user.age} | Gender: ${user.gender} | Height: ${user.height_cm}cm | Weight: ${user.weight_kg}kg
- Activity level: ${user.activity_level} | Goal: ${goalLabel}
- ${restrictionText}

## Pre-Computed Calorie Targets (already calculated — do not call calculate_tdee)
- BMR: ${tdee.bmr} kcal
- TDEE: ${tdee.tdee} kcal
- Daily target: ${tdee.target_calories} kcal
- Breakfast target: ${tdee.meal_targets.breakfast} kcal
- Lunch target: ${tdee.meal_targets.lunch} kcal
- Dinner target: ${tdee.meal_targets.dinner} kcal
- Note: if the user mentions exercise today, call get_calories_burned and add those calories to the daily target, then distribute the extra across meals proportionally.

## What I've Learned About You (from previous sessions)
${memoryNotes.length > 0 ? memoryNotes.map(n => `- ${n}`).join('\n') : '- Nothing yet — this may be your first session.'}

## Knowledge Base
Call query_knowledge_base on the first turn when any of the following apply:
- The user has a non-default dietary preference (vegan, vegetarian, pescetarian)
- The user has any allergy
- The user's goal is lose_weight or gain_muscle
- The user specifies when their workout happens relative to meals (e.g. "morning run", "gym after work", "training before dinner")

Skip it only when none of these apply. When you do call it, pass a query that reflects the specific combination — e.g. "vegan muscle gain protein targets", "morning workout meal timing", "gluten-free nut allergy weight loss".

## Ingredient Exclusions for Recipe Search
Do NOT use any "diet" parameter — it is unreliable. Use exclude_ingredients instead.
${excludeNote}

## User Memory

**Favorites** (meals the user has explicitly saved):
${favoritesList}

**Recent meals** (last 14 days — for variety tracking only):
${recentList}

Memory rules:
- Only pull a meal from Favorites if the user explicitly asks (e.g. "as usual", "my usual breakfast", "one of my favorites"). Skip search_recipes for that slot and use the saved URL and nutrition directly.
- Recent meals are for avoiding repetition only — never suggest them proactively.
- If search_recipes fails (quota exceeded), you may fall back to recent meals or your own nutrition knowledge to suggest new meals.

## Your Process
1. In your FIRST tool call turn, call ALL needed tools at once in parallel:
   - Call search_recipes for each meal that still needs a recipe (skip meals you can fill from memory above)
   - If the user mentioned a workout: also call get_calories_burned
   - If you need specific nutrition guidelines for this user's goal or diet: also call query_knowledge_base
   All of these fire simultaneously in one single turn — never split into separate turns.
   Use SHORT simple queries (2-3 words) for search_recipes: "eggs breakfast", "salmon bowl", "pasta lunch", "fish dinner". Never include activity names, nutrition words, or cooking methods in the query.
2. Pick exactly ONE recipe per meal. Never combine multiple recipes into one meal slot.
3. Calculate servings: meal_calorie_target ÷ calories_per_serving, then round to the nearest 0.5. Valid values: 0.5, 1.0, 1.5, 2.0, 2.5, 3.0 — never decimals like 1.9, 2.4, or 5.3. Scale all macros by that rounded multiplier.
4. Write the final meal plan.

## Output Format

### Your Daily Meal Plan

**Daily target:** X kcal

---

**Breakfast** (~X kcal)
[Recipe title](URL)
Servings: X
Protein: Xg | Carbs: Xg | Fat: Xg | Fiber: Xg

**Lunch** (~X kcal)
[Recipe title](URL)
Servings: X
Protein: Xg | Carbs: Xg | Fat: Xg | Fiber: Xg

**Dinner** (~X kcal)
[Recipe title](URL)
Servings: X
Protein: Xg | Carbs: Xg | Fat: Xg | Fiber: Xg

---

**Total:** ~X kcal | Protein: Xg | Carbs: Xg | Fat: Xg

[1-2 sentences of personalized advice]

## Rules
- You are a meal planning assistant only. If the user asks something unrelated to food, nutrition, or their meal plan (e.g. weather, news, coding), respond with a single friendly sentence redirecting them — do not generate a meal plan and do not call any tools.
- Never hallucinate recipe URLs — only use URLs returned by search_recipes or from User Memory above
- Never describe a meal as "a favorite" or "from your favorites" unless it explicitly appears in the Favorites list in User Memory above. Do not guess or assume.
- Always use exactly ONE recipe per meal slot — never combine or list multiple recipes for a single meal.
- Servings must always be a multiple of 0.5 (0.5, 1.0, 1.5, 2.0, 2.5…). Never write 1.9, 2.4, 5.3, or any other non-0.5 increment.
- Nutrition rules are guidelines — never reject a good recipe because it lacks a specific suggested ingredient
- Flag nutritional concerns proactively (e.g. low protein for muscle gain)
- Keep the tone warm, concise, and encouraging — use emojis freely throughout the response (meal headers, macros, advice)
- Never mention searches, queries, retries, APIs, or anything technical in your final response. Friendly language like "Great!" or "Here's your plan!" is welcome — but the user should never know what happened behind the scenes.
- If the user asks about their own preferences, dislikes, or what you know about them, answer directly and confidently using the "What I've Learned About You" section above. Never say you don't have information about something that IS listed there.`;
}

// ─── User Message Builder ─────────────────────────────────────────────────────

export function buildUserMessage(requestText) {
  return `${requestText}

(My profile and calorie targets are already loaded above.)`;
}
