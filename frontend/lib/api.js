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

// ─── Users ───────────────────────────────────────────────────────────────────

export const api = {
  getUser: (userId) =>
    request(`/api/users/${userId}`),

  createUser: (profile) =>
    request('/api/users', { method: 'POST', body: JSON.stringify(profile) }),

  updateUser: (userId, updates) =>
    request(`/api/users/${userId}`, { method: 'PUT', body: JSON.stringify(updates) }),

  // ─── Meal History ─────────────────────────────────────────────────────────

  getMealHistory: (userId) =>
    request(`/api/meals/${userId}/history`),

  // ─── Favorites ───────────────────────────────────────────────────────────

  getFavorites: (userId) =>
    request(`/api/meals/${userId}/favorites`),

  addFavorite: (userId, meal) =>
    request(`/api/meals/${userId}/favorites`, { method: 'POST', body: JSON.stringify(meal) }),

  removeFavorite: (userId, recipe_url) =>
    request(`/api/meals/${userId}/favorites`, { method: 'DELETE', body: JSON.stringify({ recipe_url }) }),

  // ─── Agent (streaming) ───────────────────────────────────────────────────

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
      buffer = lines.pop(); // keep incomplete line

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
