import { Router } from 'express';
import { getUserById, getMealHistory, getFavorites, addFavorite, removeFavorite } from '../memory/userMemory.js';

const router = Router();

function requireUser(req, res, next) {
  const user = getUserById(req.params.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  req.user = user;
  next();
}

// GET /api/meals/:userId/history
router.get('/:userId/history', requireUser, (req, res) => {
  res.json({ history: getMealHistory(req.user.id) });
});

// GET /api/meals/:userId/favorites
router.get('/:userId/favorites', requireUser, (req, res) => {
  res.json({ favorites: getFavorites(req.user.id) });
});

// POST /api/meals/:userId/favorites
router.post('/:userId/favorites', requireUser, (req, res) => {
  const { meal_name, recipe_url } = req.body;
  if (!meal_name || !recipe_url) {
    return res.status(400).json({ error: 'meal_name and recipe_url are required' });
  }
  try {
    addFavorite(req.user.id, { meal_name, recipe_url });
    res.status(201).json({ success: true });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint')) {
      return res.status(409).json({ error: 'Already in favorites' });
    }
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/meals/:userId/favorites
router.delete('/:userId/favorites', requireUser, (req, res) => {
  const { recipe_url } = req.body;
  if (!recipe_url) return res.status(400).json({ error: 'recipe_url is required' });
  removeFavorite(req.user.id, recipe_url);
  res.json({ success: true });
});

export default router;
