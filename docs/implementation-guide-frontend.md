# NutriAgent – Frontend Implementation Guide

---

## Table of Contents
1. [Project Structure](#1-project-structure)
2. [Setup](#2-setup)
3. [API Client](#3-api-client)
4. [User Identity Hook](#4-user-identity-hook)
5. [Layout & Global Styles](#5-layout--global-styles)
6. [Pages](#6-pages)
7. [Components](#7-components)
8. [Running the Frontend](#8-running-the-frontend)

---

## 1. Project Structure

```
frontend/
├── app/
│   ├── layout.jsx              # Root layout — dark background, font, metadata
│   ├── page.jsx                # Landing: checks localStorage → onboarding or dashboard
│   ├── globals.css             # Tailwind base + custom animations
│   ├── dashboard/
│   │   └── page.jsx            # Main meal planner page
│   ├── history/
│   │   └── page.jsx            # Lightweight meal history grouped by date
│   └── profile/
│       └── page.jsx            # Edit user profile
├── components/
│   ├── OnboardingForm.jsx      # Multi-step form for new users
│   ├── Navbar.jsx              # Top navigation bar
│   ├── MealPlanDisplay.jsx     # Renders the full agent response + meal cards
│   ├── MealCard.jsx            # Single meal (breakfast / lunch / dinner)
│   └── LoadingAgent.jsx        # Animated "agent is thinking" state
├── lib/
│   ├── api.js                  # All fetch calls to the Express backend
│   └── useUser.js              # Hook: reads/writes localStorage UUID
├── .env.local
├── next.config.mjs
├── tailwind.config.js
└── package.json
```

---

## 2. Setup

### `package.json`

```json
{
  "name": "nutriagent-frontend",
  "version": "1.0.0",
  "scripts": {
    "dev":   "next dev",
    "build": "next build",
    "start": "next start"
  },
  "dependencies": {
    "next":       "^14.2.0",
    "react":      "^18.3.0",
    "react-dom":  "^18.3.0",
    "lucide-react": "^0.400.0",
    "uuid":       "^10.0.0"
  },
  "devDependencies": {
    "tailwindcss":  "^3.4.0",
    "autoprefixer": "^10.4.0",
    "postcss":      "^8.4.0"
  }
}
```

### `.env.local`

```env
NEXT_PUBLIC_API_URL=http://localhost:3001
```

### `tailwind.config.js`

```js
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx}', './components/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Primary accent — emerald green
        brand: {
          400: '#34d399',
          500: '#10b981',
          600: '#059669',
        },
      },
      animation: {
        'pulse-slow': 'pulse 2.5s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'fade-in':    'fadeIn 0.4s ease-out',
        'slide-up':   'slideUp 0.4s ease-out',
      },
      keyframes: {
        fadeIn:  { from: { opacity: 0 }, to: { opacity: 1 } },
        slideUp: { from: { opacity: 0, transform: 'translateY(16px)' },
                   to:   { opacity: 1, transform: 'translateY(0)' } },
      },
    },
  },
  plugins: [],
};
```

### `next.config.mjs`

```js
/** @type {import('next').NextConfig} */
const nextConfig = {};
export default nextConfig;
```

---

## 3. API Client

### `lib/api.js`

Single file that owns all communication with the Express backend. Every page and component imports from here — never writes raw `fetch` calls directly. This makes it easy to change URLs or add auth headers in one place.

`generatePlanStream` is the only function that doesn't use the shared `request` helper — SSE requires reading from a `ReadableStream`, not parsing a JSON body. It opens a fetch connection, reads chunks as they arrive, and dispatches callbacks based on the `type` field of each SSE event.

```js
const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

async function request(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Request failed: ${res.status}`);
  return data;
}

export const api = {
  // ── Users ──────────────────────────────────────────────────────────────────
  getUser:    (userId)       => request(`/api/users/${userId}`),
  createUser: (profile)      => request('/api/users', { method: 'POST', body: JSON.stringify(profile) }),
  updateUser: (userId, data) => request(`/api/users/${userId}`, { method: 'PUT', body: JSON.stringify(data) }),

  // ── Meal History ───────────────────────────────────────────────────────────
  getMealHistory: (userId) => request(`/api/meals/${userId}/history`),

  // ── Favorites ─────────────────────────────────────────────────────────────
  getFavorites:   (userId)       => request(`/api/meals/${userId}/favorites`),
  addFavorite:    (userId, meal) => request(`/api/meals/${userId}/favorites`, { method: 'POST', body: JSON.stringify(meal) }),
  removeFavorite: (userId, recipe_url) =>
    request(`/api/meals/${userId}/favorites`, { method: 'DELETE', body: JSON.stringify({ recipe_url }) }),

  // ── Agent (streaming SSE) ─────────────────────────────────────────────────
  // onChunk:  called with each text fragment as the plan streams in
  // onDone:   called with the parsed meals array when the response is complete
  // onError:  called if the server sends an error event
  // onStatus: called with status strings ("Searching for recipes...", etc)
  // history:  prior conversation turns — enables multi-turn chat
  generatePlanStream: async (userId, message, history, onChunk, onDone, onError, onStatus) => {
    const res = await fetch(`${BASE_URL}/api/agent/generate`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ user_id: userId, message, history })
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      onError?.(data.error ?? `Request failed: ${res.status}`);
      return;
    }

    const reader  = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep the last incomplete line for next iteration

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const data = JSON.parse(line.slice(6));
          if (data.type === 'chunk')  onChunk?.(data.text);
          if (data.type === 'done')   onDone?.(data.meals);
          if (data.type === 'error')  onError?.(data.message);
          if (data.type === 'status') onStatus?.(data.text);
        } catch {}
      }
    }
  }
};
```

---

## 4. User Identity Hook

### `lib/useUser.js`

Manages user identity. On mount, reads the UUID from `localStorage`. If none exists, **generates one immediately** (rather than waiting for onboarding) and saves it. Then tries to fetch the user profile — if the server returns 404, it means the UUID exists but onboarding hasn't been completed yet, so `user` stays `null` and the onboarding form is shown.

Why generate the UUID client-side? The UUID is the user's permanent identity. By generating it before onboarding, the `createUser` call can pass the ID the frontend already knows — avoiding an extra round-trip to get the server-assigned ID back.

```js
'use client';

import { useState, useEffect } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { api } from './api';

const USER_ID_KEY = 'nutriagent_user_id';

export function useUser() {
  const [userId,  setUserId]  = useState(null);
  const [user,    setUser]    = useState(null);
  const [loading, setLoading] = useState(true);

  // On mount: load or generate UUID from localStorage
  useEffect(() => {
    let id = localStorage.getItem(USER_ID_KEY);
    if (!id) {
      id = uuidv4();
      localStorage.setItem(USER_ID_KEY, id);
    }
    setUserId(id);
  }, []);

  // When userId is known, try to fetch the profile
  useEffect(() => {
    if (!userId) return;
    api.getUser(userId)
      .then(data => { setUser(data); setLoading(false); })
      .catch(err => {
        // 404 = new user who hasn't completed onboarding yet — this is normal
        setUser(null);
        setLoading(false);
      });
  }, [userId]);

  // Called after onboarding form is submitted — creates the profile on the server
  async function saveProfile(profile) {
    if (!userId) return;
    await api.createUser({ ...profile, id: userId });
    const fresh = await api.getUser(userId);
    setUser(fresh);
  }

  // Called when the user saves changes on the profile page
  async function updateProfile(updates) {
    if (!userId || !user) return;
    await api.updateUser(userId, updates);
    const fresh = await api.getUser(userId);
    setUser(fresh);
  }

  return { userId, user, loading, saveProfile, updateProfile };
}
```

---

## 5. Layout & Global Styles

### `app/globals.css`

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  body {
    @apply bg-gray-950 text-gray-100 antialiased;
  }

  /* Custom scrollbar to match dark theme */
  ::-webkit-scrollbar       { width: 6px; }
  ::-webkit-scrollbar-track { @apply bg-gray-900; }
  ::-webkit-scrollbar-thumb { @apply bg-gray-700 rounded-full; }
}

@layer utilities {
  .card {
    @apply bg-gray-900 border border-gray-800 rounded-2xl p-6;
  }
  .btn-primary {
    @apply bg-brand-500 hover:bg-brand-600 text-white font-semibold
           px-6 py-3 rounded-xl transition-colors duration-200 disabled:opacity-50
           disabled:cursor-not-allowed;
  }
  .btn-ghost {
    @apply text-gray-400 hover:text-gray-100 hover:bg-gray-800
           px-4 py-2 rounded-lg transition-colors duration-200;
  }
  .input {
    @apply bg-gray-800 border border-gray-700 rounded-xl px-4 py-3
           text-gray-100 placeholder-gray-500 focus:outline-none
           focus:border-brand-500 transition-colors w-full;
  }
  .label {
    @apply block text-sm font-medium text-gray-400 mb-1.5;
  }
}
```

### `app/layout.jsx`

```jsx
import './globals.css';

export const metadata = {
  title:       'NutriAgent — AI Meal Planner',
  description: 'Personalized daily meal plans powered by AI',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
```

---

## 6. Pages

### `app/page.jsx` — Landing

Checks `localStorage` on load. Returning users go straight to the dashboard. New users see the onboarding form.

```jsx
'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useUser }   from '@/lib/useUser';
import OnboardingForm from '@/components/OnboardingForm';

export default function LandingPage() {
  const { user, loading, login } = useUser();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) router.push('/dashboard');
  }, [user, loading, router]);

  if (loading) return <FullScreenSpinner />;
  if (user)    return null; // redirecting

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 py-16">
      {/* Hero */}
      <div className="text-center mb-12 animate-fade-in">
        <div className="inline-flex items-center gap-2 bg-brand-500/10 border border-brand-500/20
                        text-brand-400 text-sm font-medium px-4 py-1.5 rounded-full mb-6">
          ✨ AI-Powered Nutrition
        </div>
        <h1 className="text-5xl font-bold text-white mb-4 leading-tight">
          Your Personal<br />
          <span className="text-brand-400">Meal Planner</span>
        </h1>
        <p className="text-gray-400 text-lg max-w-md mx-auto">
          Tell us about yourself once. Get a personalized 3-meal plan every day,
          tailored to your goals and activity.
        </p>
      </div>

      {/* Onboarding form */}
      <div className="w-full max-w-lg animate-slide-up">
        <OnboardingForm onComplete={login} />
      </div>
    </main>
  );
}

function FullScreenSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
```

---

### `app/dashboard/page.jsx` — Multi-Turn Chat Meal Planner

The dashboard implements a **multi-turn chat UI**. Each exchange is stored in a `conversations[]` array. When the user submits, the full prior conversation is sent as `history` to the backend, giving the agent context to handle follow-ups like "swap the dinner" or "make it lower carb" without re-stating the whole plan.

Key design decisions:
- **`planRef` (useRef)**: The streaming plan text accumulates in a ref (not state) to avoid re-render on every character. State is only updated with the accumulated string for display, not on every token.
- **`streamingPlan`**: Shows the plan while it's streaming. On `done`, it's cleared and the complete entry is added to `conversations[]`.
- **`bottomRef`**: Auto-scrolls the page as new content arrives, so the user always sees the latest output without manually scrolling.
- **Reset button**: Clears `conversations[]` to start a fresh session. The backend's memory (recent meals, memory notes) persists regardless.

```jsx
'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, RotateCcw } from 'lucide-react';
import { useUser } from '../../lib/useUser';
import { api } from '../../lib/api';
import Navbar from '../../components/Navbar';
import LoadingAgent from '../../components/LoadingAgent';
import MealPlanDisplay from '../../components/MealPlanDisplay';

export default function Dashboard() {
  const { userId, user, loading } = useUser();
  const router = useRouter();

  const [message,       setMessage]       = useState('');
  const [generating,    setGenerating]    = useState(false);
  const [conversations, setConversations] = useState([]); // [{role, content/plan/meals}]
  const [streamingPlan, setStreamingPlan] = useState('');
  const [favorites,     setFavorites]     = useState([]);
  const [error,         setError]         = useState('');
  const [status,        setStatus]        = useState('');
  const planRef   = useRef('');   // accumulates streaming text without re-renders
  const bottomRef = useRef(null); // for auto-scroll

  useEffect(() => {
    if (!loading && !user) router.replace('/');
  }, [user, loading, router]);

  useEffect(() => {
    if (!userId) return;
    api.getFavorites(userId).then(data => setFavorites(data.favorites ?? [])).catch(() => {});
  }, [userId]);

  // Auto-scroll to bottom as content arrives
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversations, streamingPlan]);

  async function generate(e) {
    e.preventDefault();
    if (!userId || generating || !message.trim()) return;

    const userMsg = message.trim();

    // Build history from prior completed turns (user messages + assistant plan text)
    const history = conversations.map(c => ({
      role:    c.role,
      content: c.role === 'assistant' ? c.plan : c.content
    }));

    // Add user message to UI immediately for responsiveness
    setConversations(prev => [...prev, { role: 'user', content: userMsg }]);
    setGenerating(true);
    setStreamingPlan('');
    setError('');
    setStatus('');
    setMessage('');
    planRef.current = '';

    await api.generatePlanStream(
      userId, userMsg, history,
      (chunk) => {
        // Accumulate in ref, then push to state for display
        planRef.current += chunk;
        setStreamingPlan(planRef.current);
      },
      (extractedMeals) => {
        // Stream complete — move to conversations array
        setConversations(prev => [...prev, {
          role:  'assistant',
          plan:  planRef.current,
          meals: extractedMeals ?? []
        }]);
        setStreamingPlan('');
        setGenerating(false);
      },
      (err) => { setError(err); setGenerating(false); },
      (text) => setStatus(text)
    );
  }

  function reset() {
    setConversations([]);
    setStreamingPlan('');
    setError('');
    setStatus('');
    planRef.current = '';
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center">
    <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
  </div>;

  if (!user) return null;

  const isThinking      = generating && !streamingPlan;
  const hasConversation = conversations.length > 0;

  return (
    <div className="min-h-screen pb-24 sm:pb-8">
      <Navbar />
      <main className="max-w-2xl mx-auto px-4 pt-6 space-y-6">

        {/* Conversation thread */}
        {conversations.map((msg, i) =>
          msg.role === 'user' ? (
            <div key={i} className="flex justify-end">
              <div className="bg-brand-600 text-white text-sm px-4 py-2.5 rounded-2xl rounded-tr-sm max-w-xs">
                {msg.content}
              </div>
            </div>
          ) : (
            <MealPlanDisplay key={i} plan={msg.plan} meals={msg.meals} userId={userId} favorites={favorites} />
          )
        )}

        {/* Streaming / loading states */}
        {generating && (
          <>
            {isThinking && <LoadingAgent status={status} />}
            {streamingPlan && <MealPlanDisplay plan={streamingPlan} meals={[]} userId={userId} favorites={favorites} />}
          </>
        )}

        {error && <div className="p-4 bg-red-50 border border-red-100 rounded-xl text-red-600 text-sm">{error}</div>}

        <div ref={bottomRef} />

        {/* Input */}
        <form onSubmit={generate} className="flex gap-3">
          <input
            className="input flex-1"
            type="text"
            placeholder={hasConversation ? 'Ask a follow-up...' : "e.g. 'I did 45 min yoga this morning'"}
            value={message}
            onChange={e => setMessage(e.target.value)}
            disabled={generating}
          />
          <button type="submit" className="btn-primary flex items-center gap-2" disabled={generating}>
            <Sparkles size={16} />
            <span className="hidden sm:inline">{hasConversation ? 'Send' : 'Generate'}</span>
          </button>
        </form>
      </main>
    </div>
  );
}
```

---

### `app/history/page.jsx` — Meal History

```jsx
'use client';

import { useState, useEffect } from 'react';
import { useRouter }           from 'next/navigation';
import { useUser }             from '@/lib/useUser';
import { api }                 from '@/lib/api';
import Navbar                  from '@/components/Navbar';
import { ExternalLink, UtensilsCrossed } from 'lucide-react';

const MEAL_ICONS = { breakfast: '🌅', lunch: '☀️', dinner: '🌙' };

export default function HistoryPage() {
  const { user, loading, logout } = useUser();
  const router = useRouter();
  const [history, setHistory] = useState({});
  const [fetching, setFetching] = useState(true);

  useEffect(() => {
    if (!loading && !user) { router.push('/'); return; }
    if (user) {
      api.getHistory(user.id)
        .then(setHistory)
        .finally(() => setFetching(false));
    }
  }, [user, loading, router]);

  if (loading || !user) return null;

  const dates = Object.keys(history).sort((a, b) => b.localeCompare(a));

  return (
    <div className="min-h-screen">
      <Navbar user={user} onLogout={logout} />

      <main className="max-w-2xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-bold text-white mb-8">Meal History</h1>

        {fetching && (
          <div className="flex justify-center py-20">
            <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {!fetching && dates.length === 0 && (
          <div className="card flex flex-col items-center py-20 text-center">
            <UtensilsCrossed size={40} className="text-gray-700 mb-4" />
            <p className="text-gray-400">No meal history yet.</p>
            <p className="text-gray-600 text-sm mt-1">Generate your first meal plan on the dashboard.</p>
          </div>
        )}

        <div className="space-y-6">
          {dates.map(date => (
            <div key={date} className="card animate-fade-in">
              <p className="text-sm font-semibold text-brand-400 mb-4">
                {new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
                  weekday: 'long', month: 'long', day: 'numeric',
                })}
              </p>
              <div className="space-y-3">
                {history[date].map(meal => (
                  <div key={meal.id} className="flex items-center justify-between
                                                 py-2 border-b border-gray-800 last:border-0">
                    <div className="flex items-center gap-3">
                      <span className="text-lg">{MEAL_ICONS[meal.meal_type] || '🍽'}</span>
                      <div>
                        <p className="text-gray-100 text-sm font-medium">{meal.recipe_name}</p>
                        <p className="text-gray-500 text-xs capitalize">{meal.meal_type}</p>
                      </div>
                    </div>
                    {meal.source_url && (
                      <a
                        href={meal.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-gray-600 hover:text-brand-400 transition-colors"
                      >
                        <ExternalLink size={14} />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
```

---

### `app/profile/page.jsx` — Edit Profile

```jsx
'use client';

import { useState, useEffect } from 'react';
import { useRouter }           from 'next/navigation';
import { useUser }             from '@/lib/useUser';
import { api }                 from '@/lib/api';
import Navbar                  from '@/components/Navbar';
import { Save } from 'lucide-react';

const GOALS           = ['lose_weight', 'maintain', 'gain_muscle'];
const ACTIVITY_LEVELS = ['sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extra_active'];
const DIETS           = ['vegetarian', 'vegan', 'gluten free', 'dairy free', 'paleo', 'ketogenic'];

export default function ProfilePage() {
  const { user, loading, logout, updateUser } = useUser();
  const router  = useRouter();
  const [form,   setForm]   = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved,  setSaved]  = useState(false);

  useEffect(() => {
    if (!loading && !user) { router.push('/'); return; }
    if (user) setForm({ ...user });
  }, [user, loading, router]);

  if (loading || !user || !form) return null;

  function set(field, value) {
    setForm(prev => ({ ...prev, [field]: value }));
  }

  function toggleDiet(diet) {
    const prefs = form.dietary_preferences.includes(diet)
      ? form.dietary_preferences.filter(d => d !== diet)
      : [...form.dietary_preferences, diet];
    set('dietary_preferences', prefs);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const updated = await api.updateUser(user.id, form);
      updateUser(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen">
      <Navbar user={user} onLogout={logout} />

      <main className="max-w-xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-bold text-white mb-8">Your Profile</h1>

        <div className="space-y-6">

          {/* Body stats */}
          <div className="card">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-4">
              Body Stats
            </h2>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Age" type="number"
                value={form.age} onChange={v => set('age', Number(v))} />
              <Field label="Weight (kg)" type="number"
                value={form.weight_kg} onChange={v => set('weight_kg', Number(v))} />
              <Field label="Height (cm)" type="number"
                value={form.height_cm} onChange={v => set('height_cm', Number(v))} />
              <div>
                <label className="label">Gender</label>
                <select className="input" value={form.gender} onChange={e => set('gender', e.target.value)}>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                </select>
              </div>
            </div>
          </div>

          {/* Goal */}
          <div className="card">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-4">Goal</h2>
            <div className="grid grid-cols-3 gap-3">
              {GOALS.map(g => (
                <button key={g}
                  onClick={() => set('goal', g)}
                  className={`py-2.5 rounded-xl text-sm font-medium border transition-colors
                    ${form.goal === g
                      ? 'bg-brand-500/20 border-brand-500 text-brand-400'
                      : 'border-gray-700 text-gray-400 hover:border-gray-600'}`}>
                  {g.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          {/* Activity level */}
          <div className="card">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-4">
              Baseline Activity Level
            </h2>
            <div className="space-y-2">
              {ACTIVITY_LEVELS.map(level => (
                <button key={level}
                  onClick={() => set('activity_level', level)}
                  className={`w-full text-left px-4 py-2.5 rounded-xl text-sm border transition-colors
                    ${form.activity_level === level
                      ? 'bg-brand-500/20 border-brand-500 text-brand-400'
                      : 'border-gray-700 text-gray-400 hover:border-gray-600'}`}>
                  {level.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          {/* Dietary preferences */}
          <div className="card">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-4">
              Dietary Preferences
            </h2>
            <div className="flex flex-wrap gap-2">
              {DIETS.map(diet => (
                <button key={diet}
                  onClick={() => toggleDiet(diet)}
                  className={`px-3 py-1.5 rounded-full text-sm border transition-colors
                    ${form.dietary_preferences.includes(diet)
                      ? 'bg-brand-500/20 border-brand-500 text-brand-400'
                      : 'border-gray-700 text-gray-400 hover:border-gray-600'}`}>
                  {diet}
                </button>
              ))}
            </div>
          </div>

          {/* Save */}
          <button
            onClick={handleSave}
            disabled={saving}
            className="btn-primary w-full flex items-center justify-center gap-2">
            <Save size={16} />
            {saving ? 'Saving…' : saved ? '✓ Saved' : 'Save Changes'}
          </button>

        </div>
      </main>
    </div>
  );
}

function Field({ label, type, value, onChange }) {
  return (
    <div>
      <label className="label">{label}</label>
      <input
        className="input"
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
      />
    </div>
  );
}
```

---

## 7. Components

### `components/Navbar.jsx`

```jsx
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, History, User, LogOut } from 'lucide-react';

const NAV_LINKS = [
  { href: '/dashboard', label: 'Plan',    icon: <LayoutDashboard size={16} /> },
  { href: '/history',   label: 'History', icon: <History size={16} /> },
  { href: '/profile',   label: 'Profile', icon: <User size={16} /> },
];

export default function Navbar({ user, onLogout }) {
  const path = usePathname();

  return (
    <nav className="border-b border-gray-800 bg-gray-950/80 backdrop-blur-sm sticky top-0 z-50">
      <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between">

        {/* Logo */}
        <Link href="/dashboard" className="flex items-center gap-2">
          <span className="text-brand-400 text-xl">🥗</span>
          <span className="font-bold text-white">NutriAgent</span>
        </Link>

        {/* Links */}
        <div className="flex items-center gap-1">
          {NAV_LINKS.map(link => (
            <Link key={link.href} href={link.href}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm
                          transition-colors ${path === link.href
                            ? 'bg-gray-800 text-white'
                            : 'text-gray-400 hover:text-white hover:bg-gray-900'}`}>
              {link.icon}
              {link.label}
            </Link>
          ))}

          {user && (
            <button
              onClick={onLogout}
              className="ml-2 text-gray-600 hover:text-gray-400 transition-colors"
              title="Reset profile">
              <LogOut size={16} />
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
```

---

### `components/OnboardingForm.jsx`

Multi-step form for new users. Calls `api.createUser` and then passes the created user back to the landing page via `onComplete`.

```jsx
'use client';

import { useState } from 'react';
import { api }      from '@/lib/api';
import { ChevronRight, ChevronLeft } from 'lucide-react';

const GOALS           = ['lose_weight', 'maintain', 'gain_muscle'];
const ACTIVITY_LEVELS = ['sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extra_active'];
const DIETS           = ['vegetarian', 'vegan', 'gluten free', 'dairy free', 'paleo', 'ketogenic'];

const STEP_LABELS = ['About you', 'Body stats', 'Food preferences'];

const INITIAL = {
  name: '', age: '', gender: 'female',
  height_cm: '', weight_kg: '',
  goal: 'maintain', activity_level: 'lightly_active',
  dietary_preferences: [], allergies: [], disliked_foods: [],
};

export default function OnboardingForm({ onComplete }) {
  const [step,    setStep]    = useState(0);
  const [form,    setForm]    = useState(INITIAL);
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState(null);
  const [tagInput, setTagInput] = useState({ allergies: '', disliked_foods: '' });

  function set(field, value) {
    setForm(prev => ({ ...prev, [field]: value }));
  }

  function toggleDiet(diet) {
    const prefs = form.dietary_preferences.includes(diet)
      ? form.dietary_preferences.filter(d => d !== diet)
      : [...form.dietary_preferences, diet];
    set('dietary_preferences', prefs);
  }

  function addTag(field, value) {
    const trimmed = value.trim().toLowerCase();
    if (trimmed && !form[field].includes(trimmed)) {
      set(field, [...form[field], trimmed]);
    }
    setTagInput(prev => ({ ...prev, [field]: '' }));
  }

  function removeTag(field, tag) {
    set(field, form[field].filter(t => t !== tag));
  }

  function handleTagKey(e, field) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(field, tagInput[field]);
    }
  }

  async function handleSubmit() {
    setSaving(true);
    setError(null);
    try {
      const user = await api.createUser({
        ...form,
        age:       Number(form.age),
        height_cm: Number(form.height_cm),
        weight_kg: Number(form.weight_kg),
      });
      onComplete(user);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="card">
      {/* Step indicator */}
      <div className="flex items-center gap-2 mb-8">
        {STEP_LABELS.map((label, i) => (
          <div key={i} className="flex items-center gap-2 flex-1">
            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold
              ${i <= step ? 'bg-brand-500 text-white' : 'bg-gray-800 text-gray-500'}`}>
              {i + 1}
            </div>
            <span className={`text-xs hidden sm:block ${i <= step ? 'text-gray-300' : 'text-gray-600'}`}>
              {label}
            </span>
            {i < STEP_LABELS.length - 1 && (
              <div className={`flex-1 h-px ${i < step ? 'bg-brand-500' : 'bg-gray-800'}`} />
            )}
          </div>
        ))}
      </div>

      {/* Step 0 — About you */}
      {step === 0 && (
        <div className="space-y-4 animate-fade-in">
          <h2 className="text-xl font-bold text-white mb-6">Tell us about yourself</h2>
          <div>
            <label className="label">Your name</label>
            <input className="input" placeholder="Sarah" value={form.name}
              onChange={e => set('name', e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Age</label>
              <input className="input" type="number" placeholder="26" value={form.age}
                onChange={e => set('age', e.target.value)} />
            </div>
            <div>
              <label className="label">Gender</label>
              <select className="input" value={form.gender} onChange={e => set('gender', e.target.value)}>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Step 1 — Body stats */}
      {step === 1 && (
        <div className="space-y-4 animate-fade-in">
          <h2 className="text-xl font-bold text-white mb-6">Body stats & goal</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Height (cm)</label>
              <input className="input" type="number" placeholder="160" value={form.height_cm}
                onChange={e => set('height_cm', e.target.value)} />
            </div>
            <div>
              <label className="label">Weight (kg)</label>
              <input className="input" type="number" placeholder="50" value={form.weight_kg}
                onChange={e => set('weight_kg', e.target.value)} />
            </div>
          </div>

          <div>
            <label className="label">Goal</label>
            <div className="grid grid-cols-3 gap-2">
              {GOALS.map(g => (
                <button key={g} onClick={() => set('goal', g)}
                  className={`py-2.5 rounded-xl text-sm font-medium border transition-colors
                    ${form.goal === g
                      ? 'bg-brand-500/20 border-brand-500 text-brand-400'
                      : 'border-gray-700 text-gray-400 hover:border-gray-600'}`}>
                  {g.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="label">Baseline activity level</label>
            <select className="input" value={form.activity_level}
              onChange={e => set('activity_level', e.target.value)}>
              {ACTIVITY_LEVELS.map(l => (
                <option key={l} value={l}>{l.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Step 2 — Food preferences */}
      {step === 2 && (
        <div className="space-y-5 animate-fade-in">
          <h2 className="text-xl font-bold text-white mb-6">Food preferences</h2>

          <div>
            <label className="label">Dietary preferences</label>
            <div className="flex flex-wrap gap-2">
              {DIETS.map(diet => (
                <button key={diet} onClick={() => toggleDiet(diet)}
                  className={`px-3 py-1.5 rounded-full text-sm border transition-colors
                    ${form.dietary_preferences.includes(diet)
                      ? 'bg-brand-500/20 border-brand-500 text-brand-400'
                      : 'border-gray-700 text-gray-400 hover:border-gray-600'}`}>
                  {diet}
                </button>
              ))}
            </div>
          </div>

          <TagField
            label="Allergies"
            placeholder="e.g. nuts, dairy — press Enter to add"
            tags={form.allergies}
            inputValue={tagInput.allergies}
            onInputChange={v => setTagInput(p => ({ ...p, allergies: v }))}
            onKeyDown={e => handleTagKey(e, 'allergies')}
            onAdd={() => addTag('allergies', tagInput.allergies)}
            onRemove={tag => removeTag('allergies', tag)}
          />

          <TagField
            label="Disliked foods"
            placeholder="e.g. mushrooms — press Enter to add"
            tags={form.disliked_foods}
            inputValue={tagInput.disliked_foods}
            onInputChange={v => setTagInput(p => ({ ...p, disliked_foods: v }))}
            onKeyDown={e => handleTagKey(e, 'disliked_foods')}
            onAdd={() => addTag('disliked_foods', tagInput.disliked_foods)}
            onRemove={tag => removeTag('disliked_foods', tag)}
          />
        </div>
      )}

      {error && <p className="text-red-400 text-sm mt-4">{error}</p>}

      {/* Navigation */}
      <div className="flex justify-between mt-8">
        <button
          onClick={() => setStep(s => s - 1)}
          className={`btn-ghost flex items-center gap-1 ${step === 0 ? 'invisible' : ''}`}>
          <ChevronLeft size={16} /> Back
        </button>

        {step < 2 ? (
          <button
            onClick={() => setStep(s => s + 1)}
            className="btn-primary flex items-center gap-1">
            Next <ChevronRight size={16} />
          </button>
        ) : (
          <button onClick={handleSubmit} disabled={saving} className="btn-primary">
            {saving ? 'Creating your profile…' : "Let's go →"}
          </button>
        )}
      </div>
    </div>
  );
}

function TagField({ label, placeholder, tags, inputValue, onInputChange, onKeyDown, onAdd, onRemove }) {
  return (
    <div>
      <label className="label">{label}</label>
      <div className="flex gap-2 mb-2">
        <input
          className="input"
          placeholder={placeholder}
          value={inputValue}
          onChange={e => onInputChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button onClick={onAdd} className="btn-ghost border border-gray-700 rounded-xl px-3">
          Add
        </button>
      </div>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {tags.map(tag => (
            <span key={tag}
              className="flex items-center gap-1 bg-gray-800 text-gray-300 text-xs
                         px-2.5 py-1 rounded-full">
              {tag}
              <button onClick={() => onRemove(tag)} className="text-gray-500 hover:text-gray-300 ml-0.5">
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
```

---

### `components/LoadingAgent.jsx`

Shown while the agent is running — gives the user a sense of what's happening behind the scenes.

Two-layer status system:
- **`status` prop** — real status strings sent by the backend via SSE (`onStatus` callback in `dashboard/page.jsx`). When a real status arrives, the component stops cycling and shows it immediately.
- **Fallback cycling** — if no real status has arrived yet (first moments before tools fire), the component auto-cycles through friendly placeholder steps every 2.5 seconds so the UI never looks frozen.

The progress dots below always track `stepIndex` (the cycling position) rather than the real status, giving a continuous sense of motion even when real status messages are sparse.

```jsx
'use client';

import { useEffect, useState } from 'react';
import { Brain } from 'lucide-react';

const STEPS = [
  'Checking your nutrition rules…',
  'Calculating your daily calorie target…',
  'Searching for the perfect breakfast…',
  'Finding a power lunch for you…',
  'Crafting your dinner…',
  'Reviewing your full meal plan…'
];

export default function LoadingAgent({ status = '' }) {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (status) return; // real status arrived — stop cycling
    const interval = setInterval(() => {
      setStepIndex(prev => (prev + 1) % STEPS.length);
    }, 2500);
    return () => clearInterval(interval);
  }, [status]);

  const displayText = status || STEPS[stepIndex];

  return (
    <div className="flex flex-col items-center justify-center gap-6 py-20 text-center">
      <div className="relative">
        <div className="absolute inset-0 rounded-full bg-brand-200 animate-ping opacity-40" />
        <div className="relative w-16 h-16 bg-brand-100 rounded-full flex items-center justify-center">
          <Brain size={30} className="text-brand-600 animate-pulse" />
        </div>
      </div>

      <div className="space-y-2">
        <p className="font-semibold text-gray-800 text-lg">Agent thinking…</p>
        <p className="text-gray-500 text-sm max-w-xs transition-all duration-300">
          {displayText}
        </p>
      </div>

      <div className="flex gap-1.5">
        {STEPS.map((_, i) => (
          <div
            key={i}
            className={`h-1.5 rounded-full transition-all duration-500 ${
              i === stepIndex ? 'w-6 bg-brand-500' : 'w-1.5 bg-gray-200'
            }`}
          />
        ))}
      </div>
    </div>
  );
}
```

---

### `components/MealPlanDisplay.jsx`

Renders one complete agent turn: quick meal cards at the top, then the full markdown plan below.

Key design decisions:
- **Two data sources**: `meals` (structured array from `done` SSE event — nutrition, URLs) and `plan` (raw markdown text from streaming chunks). The cards come from `meals`; the full formatted plan comes from `plan`.
- **`renderMarkdown`**: A lightweight in-file markdown-to-HTML converter. Why not a library? The agent output is predictable — only headers, bold, links, and HR. A 10-line regex chain is simpler and has zero dependencies.
- **`dangerouslySetInnerHTML`**: Safe here because the content is produced by our own Claude agent, not user input. The rendered HTML only contains anchors, strong, h3, hr, br — no scripts.
- **`favorites` prop**: Passed down from the dashboard, which fetches favorites once on mount. `MealPlanDisplay` derives a `Set` of favorited URLs for O(1) lookup per card.
- **`showMacros={false}`** on cards here: nutrition is already shown in the markdown plan text below, so we suppress it in the cards to avoid duplication.

```jsx
'use client';

import MealCard from './MealCard';

// Simple markdown → HTML renderer for the meal plan text
function renderMarkdown(text) {
  return text.trim()
    // Headers
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    // Links [text](url)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    // Horizontal rule
    .replace(/^---$/gm, '<hr />')
    // Line breaks
    .replace(/\n/g, '<br />')
    // Remove breaks immediately after block elements to avoid double spacing
    .replace(/(<\/h3>)(<br \/>)+/g, '$1')
    .replace(/(<hr \/>)(<br \/>)+/g, '$1');
}

export default function MealPlanDisplay({ plan, meals, userId, favorites = [] }) {
  const favoriteUrls = new Set(favorites.map(f => f.recipe_url));

  return (
    <div className="space-y-6">
      {/* Quick meal cards — extracted from agent output */}
      {meals.length > 0 && (
        <div className="space-y-3">
          {meals.map((meal, i) => (
            <MealCard
              key={i}
              meal={meal}
              userId={userId}
              isFavorite={favoriteUrls.has(meal.recipe_url)}
              showMacros={false}
            />
          ))}
        </div>
      )}

      {/* Full markdown plan from agent */}
      <div
        className="meal-plan-content card text-sm leading-relaxed"
        dangerouslySetInnerHTML={{ __html: renderMarkdown(plan) }}
      />
    </div>
  );
}
```

---

### `components/MealCard.jsx`

Displays a single meal with optional nutrition macros and a toggle-able favorite (heart) button.

Key design decisions:
- **`meal` prop (object)**: The card receives the full meal object from `extractMealsFromPlan` (which captured nutrition from `recipeDataMap`). Fields: `meal_name`, `meal_type`, `recipe_url`, `calories_per_serving`, `protein_per_serving`, `carbs_per_serving`, `fat_per_serving`, `fiber_per_serving`.
- **`showMacros` prop**: Controls whether per-serving nutrition is shown. Set to `false` from `MealPlanDisplay` (nutrition is already in the markdown plan). Set to `true` on the Favorites page where the full card is the main content.
- **Real add/remove toggle**: Unlike the old version which was add-only, this card calls `api.removeFavorite` when the user un-hearts a saved meal. The backend identifies favorites by `recipe_url`.
- **`onFavoriteChange` callback**: After a successful toggle, the parent can re-fetch favorites to refresh state. The dashboard currently doesn't use this; the Favorites page does.
- **Local `favorited` state + `useEffect` sync**: The card manages its own visual state immediately on click (for responsiveness), but also syncs from `isFavorite` prop when the parent re-renders (e.g., after `refreshFavorites` on the Favorites page).

```jsx
'use client';

import { useState, useEffect } from 'react';
import { Heart, ExternalLink } from 'lucide-react';
import { api } from '../lib/api';

export default function MealCard({ meal, userId, isFavorite = false, onFavoriteChange, showMacros = true }) {
  const [favorited, setFavorited] = useState(isFavorite);
  const [busy,      setBusy]      = useState(false);

  // Keep in sync when parent re-renders (e.g. after refreshFavorites)
  useEffect(() => { setFavorited(isFavorite); }, [isFavorite]);

  async function toggleFavorite() {
    if (!userId || busy) return;
    setBusy(true);
    try {
      const url = meal.recipe_url ?? meal.url;
      if (favorited) {
        await api.removeFavorite(userId, url);
      } else {
        await api.addFavorite(userId, {
          meal_name:            meal.meal_name ?? meal.title,
          recipe_url:           url,
          calories_per_serving: meal.calories_per_serving ?? null,
          protein_per_serving:  meal.protein_per_serving  ?? null,
          carbs_per_serving:    meal.carbs_per_serving    ?? null,
          fat_per_serving:      meal.fat_per_serving      ?? null,
          fiber_per_serving:    meal.fiber_per_serving    ?? null,
        });
      }
      setFavorited(prev => !prev);
      onFavoriteChange?.();
    } catch (err) {
      console.error('Favorite toggle failed:', err.message);
    } finally {
      setBusy(false);
    }
  }

  const name = meal.meal_name ?? meal.title ?? 'Unnamed recipe';
  const url  = meal.recipe_url ?? meal.url;

  return (
    <div className="flex items-start gap-3 p-4 bg-white rounded-xl border border-gray-100 shadow-sm">
      <div className="flex-1 min-w-0">
        {meal.meal_type && (
          <p className="text-xs font-medium text-brand-600 uppercase tracking-wide mb-0.5 capitalize">
            {meal.meal_type}
          </p>
        )}
        <p className="font-semibold text-gray-900 truncate">{name}</p>
        {showMacros && meal.calories_per_serving && (
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1.5 text-xs text-gray-400">
            <span>{meal.calories_per_serving} kcal/srv</span>
            {meal.protein_per_serving != null && <span>Protein: {meal.protein_per_serving}g</span>}
            {meal.carbs_per_serving   != null && <span>Carbs: {meal.carbs_per_serving}g</span>}
            {meal.fat_per_serving     != null && <span>Fat: {meal.fat_per_serving}g</span>}
            {meal.fiber_per_serving   != null && <span>Fiber: {meal.fiber_per_serving}g</span>}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 flex-shrink-0 mt-0.5">
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer"
            className="text-gray-400 hover:text-brand-600 transition-colors"
            title="Open recipe">
            <ExternalLink size={16} />
          </a>
        )}
        <button
          onClick={toggleFavorite}
          disabled={busy}
          className={`transition-colors ${favorited ? 'text-red-400' : 'text-gray-300 hover:text-red-400'}`}
          title={favorited ? 'Remove from favorites' : 'Save to favorites'}
        >
          <Heart size={18} fill={favorited ? 'currentColor' : 'none'} />
        </button>
      </div>
    </div>
  );
}
```

---

## 8. Running the Frontend

```bash
cd frontend
npm install

cp .env.local.example .env.local
# Set NEXT_PUBLIC_API_URL=http://localhost:3001

npm run dev
```

Open `http://localhost:3000`.

### First-time user flow
1. Landing page renders the onboarding form (3 steps)
2. On submit → user is created in the backend → UUID saved to `localStorage`
3. Redirect to `/dashboard`

### Returning user flow
1. Landing page reads UUID from `localStorage`
2. Fetches user profile from backend → redirects to `/dashboard` automatically

### Full local development setup
Run both servers in separate terminal tabs:

```bash
# Terminal 1 — backend
cd backend && npm run dev

# Terminal 2 — frontend
cd frontend && npm run dev
```

---

*See `implementation-guide-basic.md` for architecture overview.*
*See `implementation-guide-backend.md` for the Express backend reference.*
