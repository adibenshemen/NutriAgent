import { Router } from 'express';
import { getUserById, createUser, updateUser } from '../memory/userMemory.js';

const router = Router();

// ─── Validation ───────────────────────────────────────────────────────────────

const ACTIVITY_LEVELS  = ['sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extra_active'];
const GOALS            = ['lose_weight', 'maintain', 'gain_muscle'];
const DIETARY_PREFS    = ['none', 'vegetarian', 'vegan', 'pescetarian'];
const UUID_RE          = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Validates user fields and returns an array of error strings.
// `requireAll` = true for POST (every field must be present and valid).
// `requireAll` = false for PUT (only validate fields that were sent).
function validateUserFields(fields, requireAll = false) {
  const errors = [];
  const has = key => requireAll || key in fields;

  if (has('id')) {
    if (!fields.id || !UUID_RE.test(fields.id))
      errors.push('id must be a valid UUID');
  }

  if (has('name')) {
    if (!fields.name || typeof fields.name !== 'string' || !fields.name.trim())
      errors.push('name is required');
    else if (fields.name.trim().length > 100)
      errors.push('name must be 100 characters or fewer');
  }

  if (has('age')) {
    const age = Number(fields.age);
    if (!Number.isInteger(age) || age < 10 || age > 120)
      errors.push('age must be an integer between 10 and 120');
  }

  if (has('gender')) {
    if (!['male', 'female'].includes(fields.gender))
      errors.push('gender must be "male" or "female"');
  }

  if (has('height_cm')) {
    const h = Number(fields.height_cm);
    if (!Number.isFinite(h) || h < 50 || h > 300)
      errors.push('height_cm must be a number between 50 and 300');
  }

  if (has('weight_kg')) {
    const w = Number(fields.weight_kg);
    if (!Number.isFinite(w) || w < 20 || w > 500)
      errors.push('weight_kg must be a number between 20 and 500');
  }

  if (has('activity_level')) {
    if (!ACTIVITY_LEVELS.includes(fields.activity_level))
      errors.push(`activity_level must be one of: ${ACTIVITY_LEVELS.join(', ')}`);
  }

  if (has('goal')) {
    if (!GOALS.includes(fields.goal))
      errors.push(`goal must be one of: ${GOALS.join(', ')}`);
  }

  // Optional fields — only validate if explicitly present in the payload
  if ('dietary_preference' in fields && fields.dietary_preference !== undefined) {
    if (!DIETARY_PREFS.includes(fields.dietary_preference))
      errors.push(`dietary_preference must be one of: ${DIETARY_PREFS.join(', ')}`);
  }

  if ('allergies' in fields && fields.allergies !== undefined) {
    if (!Array.isArray(fields.allergies) || !fields.allergies.every(a => typeof a === 'string'))
      errors.push('allergies must be an array of strings');
  }

  return errors;
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// GET /api/users/:id
router.get('/:id', (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

// POST /api/users — called on first onboarding with the localStorage UUID
router.post('/', (req, res) => {
  const { id, name, age, gender, height_cm, weight_kg, activity_level, goal, dietary_preference, allergies } = req.body;
  const fields = { id, name, age, gender, height_cm, weight_kg, activity_level, goal, dietary_preference, allergies };

  const errors = validateUserFields(fields, true);
  if (errors.length > 0) return res.status(400).json({ error: errors.join('; ') });

  try {
    createUser(fields);
    res.status(201).json({ success: true, id });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint')) {
      return res.status(409).json({ error: 'User already exists' });
    }
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/users/:id
router.put('/:id', (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const allowed = ['name', 'age', 'gender', 'height_cm', 'weight_kg', 'activity_level', 'goal', 'dietary_preference', 'allergies'];
  const updates = {};
  for (const field of allowed) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'No valid fields to update' });
  }

  const errors = validateUserFields(updates, false);
  if (errors.length > 0) return res.status(400).json({ error: errors.join('; ') });

  updateUser(req.params.id, updates);
  res.json({ success: true });
});

export default router;
