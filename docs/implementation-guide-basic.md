# NutriAgent – AI Meal Planning Agent
## Basic Implementation Guide (Overview)

---

## Table of Contents
1. [Project Concept](#1-project-concept)
2. [Requirements Coverage](#2-requirements-coverage)
3. [System Architecture](#3-system-architecture)
4. [Tech Stack](#4-tech-stack)
5. [Data Models](#5-data-models)
6. [Agent Interaction Flow](#6-agent-interaction-flow)
7. [Tools Overview](#7-tools-overview)
8. [Self-Correction Strategies](#8-self-correction-strategies)
9. [Long-Term Memory Design](#9-long-term-memory-design)
10. [Agentic RAG Design](#10-agentic-rag-design)
11. [Environment Variables](#11-environment-variables)
12. [Quick Start](#12-quick-start)

---

## 1. Project Concept

NutriAgent is a personalized AI meal planning assistant. The user tells the agent their health profile (once, stored permanently), then each day they describe their activity level. The agent:

1. Retrieves the user's stored profile and meal history from memory
2. Uses the pre-computed TDEE (Total Daily Energy Expenditure) based on their stats
3. Looks up calories burned from the day's activity
4. Adjusts the daily calorie target accordingly
5. Searches for three recipes (breakfast, lunch, dinner) that match the user's dietary preferences, allergies, and calorie budget
6. Delivers a complete, personalized meal plan

**Example interaction:**
> "I'm 26 years old, vegetarian, 160 cm and 50 kg. I want to gain muscle. Today I have a 1 hour 15 minute yoga class."

The agent responds with a full daily menu – three recipes with ingredients, macros, and preparation notes – tailored exactly to this person's profile.

---

## 2. Requirements Coverage

| Requirement | Implementation in NutriAgent |
|---|---|
| **Agentic Logic (ReAct)** | The agent runs a Thought → Action → Observation loop using Claude claude-haiku-4-5-20251001 with Anthropic tool use. It explicitly reasons before each tool call and after each result. |
| **External API Integration** | Two external APIs: Spoonacular (recipe search) and API Ninjas (calories burned from exercise). |
| **Short-Term Memory** | The full multi-turn conversation history is passed on every request, enabling natural follow-up ("replace the lunch", "make it higher protein") without re-stating context. |
| **Long-Term Memory** | Three layers: (1) User profile in the `users` table (demographics, goals, dietary preferences, allergies). (2) Recent meals and favorites in `recent_meals` and `favorites` tables — injected into every prompt. (3) `memory_notes` — a JSON array of learned personal insights extracted after each session by a separate AI pass (noteExtractor), stored in the `users` table and injected into future prompts. |
| **RAG** | Four nutrition knowledge base documents are embedded locally using `@xenova/transformers`. The agent queries this vector store via the `query_knowledge_base` tool to retrieve authoritative nutrition guidelines. |
| **Streaming** | The agent route uses Server-Sent Events (SSE) to stream plan text chunks, status messages, and the final meals array to the frontend in real time. |

---

## 3. System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Frontend (Next.js)                   │
│  dashboard/page.jsx → multi-turn chat UI                    │
│  SSE stream consumer → renders chunks as they arrive        │
└───────────────────────────┬─────────────────────────────────┘
                            │ POST /api/agent/generate (SSE)
                            │ body: { user_id, message, history[] }
┌───────────────────────────▼─────────────────────────────────┐
│                    Backend (Express)                         │
│  routes/agent.js → pre-computes TDEE, builds context,       │
│                    starts SSE stream, fires noteExtractor    │
│  agent/agent.js  → ReAct loop (max 12 iterations)           │
│  agent/prompts.js → system prompt with full memory context  │
│  agent/noteExtractor.js → post-session insight extraction   │
└───┬───────────────────┬──────────────────┬──────────────────┘
    │                   │                  │
    ▼                   ▼                  ▼
SQLite DB         Vector Store       External APIs
users             (in-memory)        Spoonacular
recent_meals      4 .md files        API Ninjas
favorites         MiniLM-L6-v2
```

---

## 4. Tech Stack

| Layer | Technology |
|---|---|
| AI Model | Claude claude-haiku-4-5-20251001 (agent loop + noteExtractor) |
| Backend | Node.js + Express |
| Database | SQLite via better-sqlite3 |
| Embeddings | @xenova/transformers (all-MiniLM-L6-v2, local) |
| Frontend | Next.js 14 + Tailwind CSS |
| Recipe API | Spoonacular |
| Activity API | API Ninjas |
| Streaming | Server-Sent Events (SSE) |

---

## 5. Data Models

### 5.1 User Profile (`users` table)

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | UUID generated client-side on first visit |
| name | TEXT | |
| age | INTEGER | |
| gender | TEXT | |
| height_cm | REAL | |
| weight_kg | REAL | |
| goal | TEXT | e.g. "lose weight", "gain muscle", "maintain" |
| activity_level | TEXT | sedentary / lightly_active / moderately_active / very_active / extra_active |
| dietary_preference | TEXT DEFAULT 'none' | Single string — e.g. "vegetarian", "vegan", "none" |
| allergies | TEXT DEFAULT '[]' | JSON array string — e.g. '["peanuts","gluten"]' |
| memory_notes | TEXT DEFAULT '[]' | JSON array of AI-extracted personal insights from past sessions |
| created_at | TEXT | |
| updated_at | TEXT | |

### 5.2 Recent Meals (`recent_meals` table)

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | UUID |
| user_id | TEXT | FK → users.id |
| date | TEXT | YYYY-MM-DD |
| meal_type | TEXT | breakfast / lunch / dinner |
| meal_name | TEXT | |
| recipe_url | TEXT | |
| calories_per_serving | REAL | |
| protein_per_serving | REAL | |
| carbs_per_serving | REAL | |
| fat_per_serving | REAL | |
| fiber_per_serving | REAL | |
| created_at | TEXT | |

**Note:** `saveRecentMeals` DELETEs all of a user's entries for today before inserting, preventing duplicates when the same day's plan is re-generated.

### 5.3 Favorites (`favorites` table)

| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | UUID |
| user_id | TEXT | FK → users.id |
| meal_name | TEXT | |
| recipe_url | TEXT | |
| calories_per_serving | REAL | |
| protein_per_serving | REAL | |
| carbs_per_serving | REAL | |
| fat_per_serving | REAL | |
| fiber_per_serving | REAL | |
| saved_at | TEXT | |
| — | UNIQUE(user_id, recipe_url) | prevents duplicate favorites |

**Note:** `getFavorites` cross-references with `recent_meals` to enrich any favorites rows that are missing nutrition data. Enriched nutrition is persisted back to the `favorites` table permanently so future fetches are self-contained.

---

## 6. Agent Interaction Flow

```
POST /api/agent/generate
        │
        ▼
Route pre-computes TDEE (Mifflin-St Jeor + PAL + goal adjustment)
        │
        ▼
Load memory context:
  - User profile (getUserProfile)
  - Recent meals (getRecentMeals)
  - Favorites (getFavorites)
  - Memory notes (getMemoryNotes)
  - Build exclude list (dietary_preference + allergies)
        │
        ▼
Build system prompt (prompts.js) injecting all context + TDEE
        │
        ▼
SSE stream opens → frontend starts receiving events
        │
        ▼
Agent ReAct loop (max 12 iterations):
  ┌─────────────────────────────────────────────┐
  │  Claude reasons (Thought)                   │
  │  Calls a tool (Action) — one of:            │
  │    • query_knowledge_base                   │
  │    • get_calories_burned                    │
  │    • search_recipes                         │
  │  Receives tool result (Observation)         │
  │  Emits {type:'status'} SSE event            │
  └─────────────────────────────────────────────┘
        │
        ▼ (Claude produces final text response)
Stream text chunks as {type:'chunk', text} SSE events
        │
        ▼
extractMealsFromPlan:
  - Uses recipeDataMap (url→nutrition captured from search_recipes results)
  - Falls back to regex text parsing
  - Falls back to name+url only as last resort
        │
        ▼
Emit {type:'done', meals:[]} SSE event
        │
        ▼ (async, non-blocking)
extractAndSaveNotes:
  - noteExtractor.js calls Haiku to extract 1–3 personal insights
    from the user's messages in this conversation
  - Saves new notes to users.memory_notes (keeps last 20)
```

**SSE event types:**
| Event | Shape | When |
|---|---|---|
| `chunk` | `{type:'chunk', text:'...'}` | Each streamed token of the final plan |
| `status` | `{type:'status', text:'...'}` | Each tool call (e.g. "Searching recipes…") |
| `done` | `{type:'done', meals:[]}` | After full response, with parsed meal array |
| `error` | `{type:'error', message:'...'}` | On any unhandled exception |

**Multi-turn chat:** The frontend maintains a `conversations[]` array and passes the full `history` array (prior turns as `{role, content}` pairs) with every request. The agent uses this history so users can refine plans without re-stating context.

---

## 7. Tools Overview

The agent has **3 tools**. TDEE is not a tool — it is pre-computed server-side by the route and injected into the system prompt before the agent loop starts.

| Tool | Purpose | Key Parameters |
|---|---|---|
| `query_knowledge_base` | Retrieves nutrition guidelines from the local RAG vector store | `query` (string) |
| `get_calories_burned` | Looks up calories burned for an activity via API Ninjas | `activity` (string), `duration_minutes` (number), `weight_kg` (number) |
| `search_recipes` | Searches Spoonacular for recipes matching a query, excluding unwanted ingredients | `query` (string), `exclude_ingredients` (string, comma-separated) |

`search_recipes` returns an array of recipe objects with: `id, title, url, calories_per_serving, protein_per_serving, carbs_per_serving, fat_per_serving, fiber_per_serving`.

The system prompt instructs Claude to pass the user's dietary/allergy exclusions as the `exclude_ingredients` parameter when calling `search_recipes`.

---

## 8. Self-Correction Strategies

| Strategy | How It Works |
|---|---|
| **Max iterations cap** | Loop exits after 12 iterations even if incomplete, preventing infinite loops |
| **Tool error handling** | Each tool catches errors and returns a descriptive error string so Claude can reason about failures and retry |
| **ReAct loop** | Claude sees each tool result before deciding its next action — it can compensate for poor results by trying different queries |
| **Fallback meal extraction** | `extractMealsFromPlan` uses a 3-tier strategy: recipeDataMap → regex → name+url only |
| **DELETE-before-INSERT** | Prevents duplicate recent_meal rows when the agent re-runs for the same day |

---

## 9. Long-Term Memory Design

NutriAgent uses **three layers of persistent memory**:

### Layer 1 – User Profile
Stored in the `users` table. Captured during onboarding (name, age, gender, height, weight, goal, activity level, dietary preference, allergies). Injected into every system prompt. Updated via profile edit page.

### Layer 2 – Meal History
`recent_meals` (last 7 days) and `favorites` are loaded before each agent call and injected into the system prompt. This prevents the agent from recommending the same meals repeatedly and lets it reference what the user has enjoyed.

### Layer 3 – Memory Notes (Cross-Session AI Extraction)
After every conversation, `extractAndSaveNotes` fires asynchronously. `noteExtractor.js` uses Claude Haiku to read the user's messages from the session and extract 1–3 short personal insights (e.g. "User prefers spicy food", "User is training for a marathon"). These are appended to `users.memory_notes` (capped at 20 entries) and injected into the system prompt on future sessions, giving the agent a growing understanding of the user's preferences without requiring the user to repeat themselves.

### Multi-Turn History (Within-Session)
The full conversation history (`{role, content}` pairs) is passed from the frontend on every request. This enables natural follow-up messages within a session ("swap out the dinner", "make the lunch lower carb") without any re-statement of context.

---

## 10. Agentic RAG Design

### Why RAG?
The agent needs accurate, domain-specific nutrition knowledge — calorie targets for different goals, macro ratios, meal composition rules, and high-protein food lists — that go beyond what a general LLM reliably knows. These are stored in four curated knowledge base documents and retrieved on demand.

### Pipeline

```
User message
    │
    ▼
Agent decides it needs nutrition knowledge
    │
    ▼
Calls query_knowledge_base(query="...")
    │
    ▼
vectorStore.search(query, topK=3)
    ├── Embed query with all-MiniLM-L6-v2 (local, no API call)
    ├── Cosine similarity against all stored chunk embeddings
    └── Return top 3 chunks
    │
    ▼
Chunks injected as tool result → Claude synthesizes answer
```

### Knowledge Base Documents

The four documents embedded at startup:

**1. `meal-composition-rules.md`**
```markdown
# Meal Composition Rules for NutriAgent

## Breakfast
- Should provide 25–30% of daily calories
- Must include a protein source (eggs, Greek yogurt, cottage cheese, protein powder, tofu)
- Should include complex carbohydrates for sustained energy
- Limit added sugars to under 10g
- Good options: oatmeal with protein, egg-based dishes, Greek yogurt parfaits

## Lunch
- Should provide 30–35% of daily calories
- Must include lean protein (chicken, fish, legumes, tofu, tempeh)
- Should include vegetables (aim for 2+ cups)
- Include whole grains or starchy vegetables for energy
- Good options: grain bowls, salads with protein, wraps, soups with legumes

## Dinner
- Should provide 30–35% of daily calories
- Focus on lean protein and vegetables
- Moderate carbohydrates (less than lunch if cutting)
- Good options: stir-fries, baked proteins with roasted vegetables, curries

## Snacks (if included)
- 100–200 calories each
- Prioritise protein and fibre to prevent hunger
- Examples: apple with nut butter, cheese and crackers, edamame

## General Rules
- Every meal should have protein, fat, and carbohydrates
- Aim for 25–35g fibre per day across all meals
- Hydration: recommend water with every meal
- Variety: avoid repeating the same meal two days in a row
```

**2. `calorie-targets.md`**
```markdown
# Calorie Targets by Goal

## How TDEE Is Calculated
Total Daily Energy Expenditure (TDEE) = BMR × Activity Level Multiplier

### BMR (Mifflin-St Jeor)
- Men: (10 × weight_kg) + (6.25 × height_cm) − (5 × age) + 5
- Women: (10 × weight_kg) + (6.25 × height_cm) − (5 × age) − 161

### Activity Multipliers
| Level | Multiplier |
|---|---|
| Sedentary (desk job, no exercise) | 1.2 |
| Lightly active (1–3 days/week) | 1.375 |
| Moderately active (3–5 days/week) | 1.55 |
| Very active (6–7 days/week) | 1.725 |
| Extra active (athlete/physical job) | 1.9 |

## Calorie Adjustments by Goal
| Goal | Adjustment |
|---|---|
| Lose weight | TDEE − 500 kcal/day (approx. 0.5 kg/week loss) |
| Maintain weight | TDEE (no adjustment) |
| Gain muscle | TDEE + 300 kcal/day (lean bulk) |

## Exercise Calorie Bonus
- Calories burned from the day's reported activity are ADDED to the calorie target
- Example: TDEE target is 1800 kcal. User burns 400 kcal cycling. Daily target = 2200 kcal.
- This ensures the user eats enough to fuel their workout without under-eating

## Minimum Calorie Floors
- Women: never recommend below 1200 kcal/day
- Men: never recommend below 1500 kcal/day
```

**3. `macro-ratios.md`**
```markdown
# Macro Ratios by Goal

## Standard Distribution (Maintenance)
- Protein: 25–30% of calories
- Carbohydrates: 45–50% of calories
- Fat: 25–30% of calories

## Weight Loss
- Protein: 30–35% (higher to preserve muscle)
- Carbohydrates: 35–40% (reduce refined carbs)
- Fat: 25–30%
- Practical targets: 1.6–2.2g protein per kg bodyweight

## Muscle Gain
- Protein: 25–30%
- Carbohydrates: 45–55% (fuel for training)
- Fat: 20–25%
- Practical targets: 1.8–2.5g protein per kg bodyweight

## Vegetarian/Vegan Adjustments
- Protein sources: legumes, tofu, tempeh, seitan, dairy (if vegetarian), edamame
- Combine incomplete proteins across meals (beans + rice, hummus + pita)
- Consider B12, iron, zinc, and omega-3 adequacy

## Low-Carb / Keto (if requested)
- Carbohydrates: under 50g/day (keto) or 100–130g/day (low-carb)
- Fat: 60–75% of calories
- Protein: 20–25%
- Only use this if the user explicitly requests it
```

**4. `high-protein-foods.md`**
```markdown
# High-Protein Food Reference

## Animal Sources (per 100g cooked)
| Food | Protein | Calories |
|---|---|---|
| Chicken breast | 31g | 165 kcal |
| Turkey breast | 29g | 135 kcal |
| Tuna (canned) | 26g | 116 kcal |
| Salmon | 25g | 208 kcal |
| Eggs (2 large) | 12g | 140 kcal |
| Greek yogurt | 10g | 59 kcal |
| Cottage cheese | 11g | 98 kcal |
| Beef (lean) | 26g | 215 kcal |
| Shrimp | 24g | 99 kcal |

## Plant Sources (per 100g cooked)
| Food | Protein | Calories |
|---|---|---|
| Tempeh | 19g | 195 kcal |
| Edamame | 11g | 122 kcal |
| Lentils | 9g | 116 kcal |
| Black beans | 8g | 132 kcal |
| Chickpeas | 9g | 164 kcal |
| Tofu (firm) | 8g | 76 kcal |
| Seitan | 25g | 370 kcal |
| Hemp seeds | 32g | 553 kcal |
| Quinoa | 4g | 120 kcal |

## Protein Powders (per serving)
- Whey isolate: ~25g protein / 110 kcal
- Pea protein: ~21g protein / 100 kcal
- Casein: ~24g protein / 120 kcal

## Tips
- Pair plant proteins to ensure complete amino acid profiles
- Distribute protein evenly across meals (every meal should have 20–40g)
- Post-workout: prioritise fast-digesting proteins (whey, chicken, fish)
```

---

## 11. Environment Variables

### Backend (`.env`)
```
ANTHROPIC_API_KEY=sk-ant-...
SPOONACULAR_API_KEY=...
API_NINJAS_KEY=...
PORT=3001
```

### Frontend (`.env.local`)
```
NEXT_PUBLIC_API_URL=http://localhost:3001
```

---

## 12. Quick Start

```bash
# Backend
cd backend
cp .env.example .env   # fill in API keys
npm install
npm run dev            # starts on port 3001

# Frontend
cd frontend
cp .env.local.example .env.local
npm install
npm run dev            # starts on port 3000
```

Open `http://localhost:3000`. On first visit, the `useUser` hook auto-generates a UUID stored in localStorage. The onboarding form runs once, then the dashboard multi-turn chat is available at every subsequent visit.

The main agent endpoint is:
```
POST http://localhost:3001/api/agent/generate
Content-Type: application/json
Body: { "user_id": "...", "message": "...", "history": [] }
```
The response is a text/event-stream (SSE). Events arrive as `data: {...}\n\n` lines and are parsed client-side.
