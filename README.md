# NutriAgent

A personalized AI meal planning assistant powered by a ReAct agent. NutriAgent reasons about your goals, dietary restrictions, and daily activity — then searches real recipes, calculates your exact calorie targets, and builds a tailored meal plan. Every session refines its understanding of your preferences.

[▶ Watch the demo](https://drive.google.com/file/d/1Zcr3MQKdmTX9ePyJBpXJcQYLIJ3RQvtA/view?usp=sharing)

---

## What Makes It Agentic

Most AI meal planners are one-shot: send a prompt, get a response. NutriAgent uses a **ReAct loop** — it reasons, acts, observes results, and decides what to do next before writing its final answer.

On a typical request the agent:

1. Reads the system prompt (user profile, calorie targets, 14-day meal history, saved favorites, learned preferences)
2. Decides which tools it needs and calls all of them **in parallel** in a single turn
3. Observes the results (real recipes with nutrition data, calories burned, knowledge base guidelines)
4. Calculates serving sizes to hit per-meal calorie targets
5. Writes the final plan

If a tool fails (Spoonacular quota exceeded, API Ninjas timeout), the agent recognizes the error in the tool result and self-corrects: it retries with a broader query, falls back to the MET (Metabolic Equivalent of Task) estimation formula, or draws on its own nutrition knowledge — without the user ever seeing a failure.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Next.js Frontend                         │
│   Onboarding → Dashboard → History → Profile                   │
│   SSE client streams plan text in real time                     │
└────────────────────────────┬────────────────────────────────────┘
                             │ HTTP + SSE
┌────────────────────────────▼────────────────────────────────────┐
│                      Express API (port 3001)                    │
│                                                                 │
│  POST /api/agent/generate                                       │
│  ├── Rate limit: 10 req / 15 min                                │
│  ├── Pre-compute TDEE (see below)                               │
│  └── runAgent() ──────────────────────────────────────────────┐ │
│                                                               │ │
│  ┌────────────────────────────────────────────────────────┐  │ │
│  │               ReAct Loop (max 12 iterations)           │  │ │
│  │                                                        │  │ │
│  │  ┌──────────┐    tool_use     ┌────────────────────┐  │  │ │
│  │  │          │ ──────────────► │  Promise.all([...]) │  │  │ │
│  │  │  Claude  │                 │                    │  │  │ │
│  │  │ Haiku    │ ◄── results ──  │ ┌────────────────┐ │  │  │ │
│  │  │          │                 │ │ search_recipes │ │  │  │ │
│  │  │          │    end_turn     │ │  Spoonacular   │ │  │  │ │
│  │  │          │ ──────────────► │ └────────────────┘ │  │  │ │
│  │  └──────────┘   (plan text)   │ ┌────────────────┐ │  │  │ │
│  │                               │ │ calories_burned│ │  │  │ │
│  │                               │ │  API Ninjas    │ │  │  │ │
│  │                               │ │  + MET fallbck │ │  │  │ │
│  │                               │ └────────────────┘ │  │  │ │
│  │                               │ ┌────────────────┐ │  │  │ │
│  │                               │ │  query_kb      │ │  │  │ │
│  │                               │ │  local RAG     │ │  │  │ │
│  │                               │ └────────────────┘ │  │  │ │
│  │                               └────────────────────┘  │  │ │
│  └────────────────────────────────────────────────────────┘  │ │
│                                                               │ │
│  After loop: extractMealsFromPlan() ── Haiku call             │ │
│              saveRecentMeals()      ── SQLite write           │ │
│              extractAndSaveNotes()  ── non-blocking           │ │
└───────────────────────────────────────────────────────────────┘─┘
                    │                         │
        ┌───────────▼──────┐      ┌───────────▼──────────────┐
        │   SQLite Memory  │      │     Local RAG System     │
        │                  │      │                          │
        │ users            │      │ Xenova/all-MiniLM-L6-v2  │
        │ recent_meals     │      │ In-memory vector store   │
        │ favorites        │      │ 4 knowledge base docs    │
        │ memory_notes     │      │ Cosine similarity search │
        └──────────────────┘      └──────────────────────────┘
```

---

## Key Design Decisions

### Parallel tool execution
All tools needed for a plan fire in a single turn via `Promise.all`. Recipe searches for breakfast, lunch, and dinner run concurrently — not sequentially. This cuts tool-use latency roughly in half when three searches are needed.

### Agentic RAG — the agent decides when to use the knowledge base
The knowledge base is not queried on every request. The tool description instructs the agent to call `query_knowledge_base` only when the user's profile or request makes it relevant: a non-default dietary preference, any allergy, a weight-loss or muscle-gain goal, or a workout timing question. Routine requests skip the knowledge base entirely. The retrieval uses local sentence embeddings (no external embedding API) and cosine similarity with a 0.3 relevance threshold.

### Post-loop meal extraction
After the agent writes the plan, a dedicated Haiku call parses the meal names and URLs from the plan text and returns them as structured JSON. The extraction fires after `onChunk` streams the plan to the user, so the latency (~200–300ms) is invisible — the user already sees the full plan while meal cards load a moment later. Per-serving nutrition is sourced from the `recipeDataMap` populated during tool calls, not from parsing the plan text.

### TDEE pre-computed server-side
TDEE (Total Daily Energy Expenditure) is calculated before the agent runs and injected directly into the system prompt. TDEE is derived from BMR (Basal Metabolic Rate — the calories your body burns at rest) using the Mifflin-St Jeor formula, multiplied by a PAL (Physical Activity Level) factor based on the user's lifestyle, then adjusted for their goal (−500 kcal for weight loss, +300 for muscle gain). The agent receives exact per-meal calorie targets and never recalculates them, eliminating a common failure mode where language models miscalculate nutrition formulas.

### Long-term memory
Every session contributes to two memory stores. The **recent meals table** (14-day window) is injected into every system prompt so the agent avoids repetition. A **non-blocking background call** after each session extracts 1–3 preference insights ("dislikes tofu", "prefers lighter dinners") and appends them to `memory_notes`, capped at 20 entries per user to prevent prompt bloat. These notes are included in every future system prompt.

### Self-correction paths

| Failure | Agent behavior |
|---|---|
| Spoonacular quota exceeded (402) | Tool returns an explicit error message. Agent suggests meals from its own knowledge without fabricating URLs. |
| No recipes returned | Tool returns `no_results`. Agent retries with a broader query. |
| API Ninjas timeout | `getCaloriesBurned` falls back to a MET (Metabolic Equivalent of Task) lookup table and returns an estimate. |
| Knowledge base returns no matches | Returns `"No relevant guidelines found — use your general nutrition knowledge."` Agent proceeds without crashing. |

---

## Stack

| Layer | Technology |
|---|---|
| AI model | Claude Haiku 4.5 (`claude-haiku-4-5-20251001`) via `@anthropic-ai/sdk` |
| Backend | Node.js 20 + Express |
| Database | SQLite (`better-sqlite3`) with WAL mode |
| Embeddings | `@xenova/transformers` — `Xenova/all-MiniLM-L6-v2`, runs locally |
| External APIs | Spoonacular (recipes), API Ninjas (calories burned) |
| Frontend | Next.js 14 App Router, Tailwind CSS, `lucide-react` |
| Streaming | Server-Sent Events (SSE) |
| Tests | Node.js native test runner (`node:test`) |

---

## Getting Started

### Prerequisites

- Node.js 20+
- A [Spoonacular API key](https://spoonacular.com/food-api) (free tier: 150 req/day)
- An [API Ninjas key](https://api-ninjas.com/) (free tier)
- An Anthropic API key

### 1. Clone and install

```bash
git clone https://github.com/your-username/nutriagent.git
cd nutriagent

# Backend
cd backend && npm install

# Frontend
cd ../frontend && npm install
```

### 2. Configure environment variables

```bash
# backend/.env
ANTHROPIC_API_KEY=sk-ant-...
SPOONACULAR_API_KEY=...
API_NINJAS_KEY=...
PORT=3001
```

```bash
# frontend/.env.local
NEXT_PUBLIC_API_URL=http://localhost:3001
```

### 3. Start both servers

```bash
# Terminal 1 — backend
cd backend && npm run dev

# Terminal 2 — frontend
cd frontend && npm run dev
```

Open [http://localhost:3000](http://localhost:3000). On first visit you'll be walked through a short onboarding form (name, body stats, goal, dietary preferences). Your UUID is stored in `localStorage` — no account needed.

> **Note on first startup:** The sentence embedding model (`all-MiniLM-L6-v2`, ~25MB) downloads automatically on the first request and is cached locally. Subsequent starts are instant.

---

## Project Structure

```
nutriagent/
├── backend/
│   └── src/
│       ├── agent/
│       │   ├── agent.js          # ReAct loop orchestrator
│       │   ├── tools.js          # Tool definitions + implementations + TDEE calc
│       │   ├── prompts.js        # System prompt builder
│       │   ├── mealExtractor.js  # Post-loop meal parsing (Haiku call)
│       │   └── noteExtractor.js  # Session insight extraction (non-blocking)
│       ├── memory/
│       │   ├── db.js             # SQLite init + migrations
│       │   └── userMemory.js     # User / meals / favorites / notes CRUD
│       ├── rag/
│       │   ├── vectorStore.js    # Embedding, chunking, cosine similarity search
│       │   └── knowledge/        # 4 markdown knowledge base files
│       ├── routes/
│       │   ├── agent.js          # POST /api/agent/generate (SSE, rate-limited)
│       │   ├── users.js          # User profile CRUD with full validation
│       │   └── meals.js          # Meal history + favorites endpoints
│       ├── tests/
│       │   ├── tdee.test.js          # 39 tests — Mifflin-St Jeor, PAL, goal adj.
│       │   ├── mealExtractor.test.js # 23 tests — JSON parsing, nutrition merge
│       │   ├── vectorStore.test.js   # 27 tests — cosine similarity, chunking
│       │   └── validation.test.js    # 30 tests — user field validation
│       └── index.js              # Server entry point
│
├── frontend/
│   └── src/
│       ├── app/
│       │   ├── page.jsx          # Landing / onboarding
│       │   ├── dashboard/        # Meal plan generation
│       │   ├── history/          # Meal history + favorites
│       │   └── profile/          # Edit profile
│       ├── components/           # MealCard, MealPlanDisplay, OnboardingForm, Navbar
│       └── lib/
│           ├── api.js            # Fetch wrapper + SSE client
│           └── useUser.js        # User identity hook (localStorage UUID)
│
└── docs/
    ├── implementation-guide-basic.md    # Architecture, agent flow, RAG, memory
    ├── implementation-guide-backend.md  # Backend reference
    └── implementation-guide-frontend.md # Frontend reference
```

---

## Running Tests

```bash
cd backend
npm test
```

119 tests across 4 suites, using Node.js's built-in test runner (no extra dependencies).

| Suite | Coverage |
|---|---|
| `tdee.test.js` | BMR formula for both genders, all 5 PAL multipliers, all 3 goal adjustments, meal splits, integer rounding |
| `mealExtractor.test.js` | JSON extraction with leading/trailing prose, invalid meal types, null URLs, immutability, nutrition merging |
| `vectorStore.test.js` | Cosine similarity correctness, ranking, threshold filtering, paragraph chunking |
| `validation.test.js` | All user fields — UUID format, numeric ranges, enum membership, partial PUT semantics |

---

## How a Request Flows

The user's profile (vegan, muscle gain goal, nut allergy) is already saved from onboarding. They open the app and type:

**"Did 45 minutes of cycling this morning. Feeling like Asian food today."**

```
1. Route handler pre-computes TDEE and fetches favorites from SQLite

2. Agent iteration 1 — tool_use (all fired in parallel):
   ├── query_knowledge_base("vegan muscle gain protein targets")
   │   └── Retrieves: high-protein plant sources, leucine minimums, meal timing rules
   ├── get_calories_burned(activity="cycling", weight_kg=72, duration_minutes=45)
   │   └── Returns: 480 kcal burned → added to daily target
   ├── search_recipes("miso soup breakfast", exclude_ingredients="chicken,beef,...")
   ├── search_recipes("tofu stir fry lunch", exclude_ingredients="chicken,beef,...")
   └── search_recipes("teriyaki tempeh dinner", exclude_ingredients="chicken,beef,...")

3. Agent iteration 2 — end_turn:
   Writes plan using real recipe URLs and per-serving nutrition data.
   Serving sizes calculated: meal_target ÷ calories_per_serving, rounded to nearest 0.5.

4. Post-loop (after plan streams to user):
   ├── extractMealsFromPlan() → Haiku extracts structured meal data as JSON
   ├── saveRecentMeals()      → 3 meals written to SQLite
   └── extractAndSaveNotes()  → non-blocking: "enjoys Asian cuisine" saved to memory
```

Total agent iterations: **2**.
