# Goal-Specific Nutrition Rules — NutriAgent

## Weight Loss
Calorie approach:
- Daily deficit: 500 kcal below TDEE (built into calculate_tdee)
- Do not exceed a 750 kcal deficit — muscle loss risk increases
- Eat back 50% of exercise calories (maintain partial deficit)

Macro priorities:
- Protein: 1.6-2.0g per kg bodyweight — preserves muscle during deficit
- Carbs: prefer low GI sources only — oats, lentils, sweet potato, quinoa, barley
- Fat: 25-30% of calories — do not go lower, hormones depend on dietary fat
- Fiber: aim for 30g+ per day — increases satiety significantly

Meal strategy:
- Large breakfast — shown to reduce total daily calorie consumption
- Avoid liquid calories (juices, smoothies without fiber) — low satiety
- Soup and broth-based meals are highly satiating at low calorie cost
- Avoid refined carbs: white bread, white rice, pasta, pastries, cereals
- Protein at every meal — prevents muscle catabolism
- Good weight loss foods: eggs, chicken breast, fish, legumes, leafy greens,
  cottage cheese, Greek yogurt, vegetables, oats

Flags:
- If total daily protein < 1.4g/kg: warn and adjust recipes toward higher protein
- If total daily calories < 1200 (female) or < 1500 (male): flag as too low

## Muscle Gain
Calorie approach:
- Daily surplus: 300 kcal above TDEE (lean bulk — minimizes fat gain)
- Eat back 100% of exercise calories + maintain the 300 kcal surplus
- Dirty bulk (large surplus) is not recommended — leads to excess fat gain

Macro priorities:
- Protein: 1.6-2.2g per kg bodyweight — essential for muscle protein synthesis
- Carbs: 45-55% of calories — primary fuel for training and recovery
- Fat: 20-30% of calories
- Do not drop carbs to lose fat while in a muscle gain phase

Meal strategy:
- 30g protein minimum per meal — non-negotiable
- Post-workout meal is the most important meal of the day:
  fast carbs (banana, white rice, oats) + 35g+ protein within 1 hour
- Casein protein at dinner (cottage cheese, Greek yogurt, milk) —
  slow-releasing, supports overnight muscle repair
- Never skip breakfast — muscle synthesis is impaired in a fasted state
- Good muscle gain foods: eggs, Greek yogurt, tofu, tempeh, chicken, fish,
  quinoa, lentils, brown rice, oats, sweet potato, whole milk, cottage cheese

Flags:
- If any meal has < 25g protein: flag and suggest a higher-protein alternative
- If total daily protein < 1.6g/kg: flag and adjust

## Maintenance
Calorie approach:
- Target = TDEE (no adjustment)
- Eat back 100% of exercise calories

Macro priorities:
- Balanced: 30% protein, 45% carbs, 25% fat (flexible)
- No strict targets — focus on whole foods and variety
- Micronutrient diversity is the priority

Meal strategy:
- Rotate protein sources across the week (eggs, legumes, fish, dairy, meat)
- Include a wide variety of vegetables and fruits — aim for different colors
- Mix of cooked and raw vegetables
- No foods are off-limits — moderation over restriction
- Satisfying meals preferred over calorie-optimized meals
- Good maintenance foods: anything whole, minimally processed, varied

Flags:
- No specific flags — flexibility is the point of maintenance
- If user reports low energy: check iron, B12, vitamin D sources in meal plan
