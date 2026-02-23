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
