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
