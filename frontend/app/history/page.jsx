'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Heart, Calendar } from 'lucide-react';
import { useUser } from '../../lib/useUser';
import { api } from '../../lib/api';
import Navbar from '../../components/Navbar';
import MealCard from '../../components/MealCard';

export default function History() {
  const { userId, user, loading } = useUser();
  const router = useRouter();

  const [history,   setHistory]   = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [tab,       setTab]       = useState('history'); // 'history' | 'favorites'
  const [fetching,  setFetching]  = useState(true);

  useEffect(() => {
    if (!loading && !user) router.replace('/');
  }, [user, loading, router]);

  useEffect(() => {
    if (!userId) return;
    Promise.all([
      api.getMealHistory(userId),
      api.getFavorites(userId)
    ]).then(([h, f]) => {
      setHistory(h.history ?? []);
      setFavorites(f.favorites ?? []);
    }).catch(console.error)
      .finally(() => setFetching(false));
  }, [userId]);

  function refreshFavorites() {
    if (!userId) return;
    api.getFavorites(userId)
      .then(f => setFavorites(f.favorites ?? []))
      .catch(console.error);
  }

  const favoriteUrls = new Set(favorites.map(f => f.recipe_url));

  if (loading || fetching) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-24 sm:pb-8">
      <Navbar />

      <main className="max-w-2xl mx-auto px-4 pt-6 space-y-6">
        <h1 className="text-2xl font-bold text-gray-900">My Meals</h1>

        {/* Tabs */}
        <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit">
          <button
            onClick={() => setTab('history')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
              tab === 'history'
                ? 'bg-white text-gray-900 shadow-sm'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <Calendar size={15} />
            History
          </button>
          <button
            onClick={() => setTab('favorites')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
              tab === 'favorites'
                ? 'bg-white text-gray-900 shadow-sm'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <Heart size={15} />
            Favorites
            {favorites.length > 0 && (
              <span className="bg-red-100 text-red-500 text-xs rounded-full px-1.5">
                {favorites.length}
              </span>
            )}
          </button>
        </div>

        {/* History tab */}
        {tab === 'history' && (
          <div className="space-y-6">
            {history.length === 0 ? (
              <div className="text-center py-16 text-gray-400">
                <Calendar size={36} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm">No meal history yet — generate your first plan!</p>
              </div>
            ) : (
              history.map(day => (
                <div key={day.date}>
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">
                    {new Date(day.date).toLocaleDateString('en-GB', {
                      weekday: 'long', day: 'numeric', month: 'long'
                    })}
                  </p>
                  <div className="space-y-2">
                    {day.meals.map((meal, i) => (
                      <MealCard
                        key={i}
                        meal={meal}
                        userId={userId}
                        isFavorite={favoriteUrls.has(meal.recipe_url)}
                        onFavoriteChange={refreshFavorites}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Favorites tab */}
        {tab === 'favorites' && (
          <div className="space-y-2">
            {favorites.length === 0 ? (
              <div className="text-center py-16 text-gray-400">
                <Heart size={36} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm">No favorites yet — heart a meal to save it!</p>
              </div>
            ) : (
              favorites.map((fav, i) => (
                <MealCard
                  key={i}
                  meal={fav}
                  userId={userId}
                  isFavorite={true}
                  onFavoriteChange={refreshFavorites}
                />
              ))
            )}
          </div>
        )}
      </main>
    </div>
  );
}
