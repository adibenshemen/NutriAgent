import { Router }    from 'express';
import rateLimit      from 'express-rate-limit';
import { getUserById, getFavorites } from '../memory/userMemory.js';
import { runAgent }   from '../agent/agent.js';
import { calculateTDEE } from '../agent/tools.js';
import { extractAndSaveNotes } from '../agent/noteExtractor.js';

const router = Router();

// Tight limit on the generate endpoint — each hit makes Anthropic + Spoonacular calls.
// 10 requests per 15 minutes per IP is generous for real use (a user typically needs
// 1-3 plans per day) and prevents quota drain from tight loops.
const generateLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  limit:          10,
  standardHeaders: 'draft-7',
  legacyHeaders:  false,
  message:        { error: 'Too many requests. Please wait a few minutes before generating another plan.' }
});

// POST /api/agent/generate — streams response as SSE
router.post('/generate', generateLimiter, async (req, res) => {
  const { user_id, message, history = [] } = req.body;

  if (!user_id) return res.status(400).json({ error: 'user_id is required' });

  const user = getUserById(user_id);
  if (!user) return res.status(404).json({ error: 'User not found. Please complete your profile first.' });

  // ── Set up SSE ────────────────────────────────────────────────────────────
  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection',    'keep-alive');

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    // ── Pre-compute server-side (fast, no external calls) ───────────────────
    const tdee        = calculateTDEE(user);
    const favorites   = getFavorites(user.id);
    const userMessage = message?.trim() || 'Please generate my meal plan for today.';

    // ── Run agent — agent decides when to query KB ──────────────────────────
    const result = await runAgent(
      user, userMessage, tdee, favorites, history,
      (chunk)  => send({ type: 'chunk',  text: chunk }),
      (status) => send({ type: 'status', text: status })
    );

    // ── Send final meals for the quick-cards UI ─────────────────────────────
    send({ type: 'done', meals: result.meals });

    // ── Extract & save memory notes in background (non-blocking) ────────────
    extractAndSaveNotes(user.id, [
      ...history,
      { role: 'user',      content: userMessage },
      { role: 'assistant', content: result.plan }
    ]);

  } catch (err) {
    console.error('Agent error:', err);
    send({ type: 'error', message: err.message });
  } finally {
    res.end();
  }
});

export default router;
