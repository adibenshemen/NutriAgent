import 'dotenv/config';
import express   from 'express';
import cors      from 'cors';
import rateLimit from 'express-rate-limit';
import './memory/db.js'; // self-initializes on import
import { initVectorStore } from './rag/vectorStore.js';
import usersRouter  from './routes/users.js';
import mealsRouter  from './routes/meals.js';
import agentRouter  from './routes/agent.js';

const app  = express();
const PORT = process.env.PORT ?? 3001;

// ─── Middleware ───────────────────────────────────────────────────────────────

app.use(cors({ origin: 'http://localhost:3000' }));
app.use(express.json());

// General rate limit across all API routes — guards against scraping and
// runaway clients. The tighter per-route limit on /api/agent/generate is
// applied separately in routes/agent.js.
app.use('/api', rateLimit({
  windowMs:        60 * 1000, // 1 minute
  limit:           120,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  message:         { error: 'Too many requests. Please slow down.' }
}));

// ─── Routes ──────────────────────────────────────────────────────────────────

app.use('/api/users',  usersRouter);
app.use('/api/meals',  mealsRouter);
app.use('/api/agent',  agentRouter);

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// ─── Startup ─────────────────────────────────────────────────────────────────

async function start() {
  try {
    // 1. DB is already initialized (self-runs on import)
    console.log('✅ Database ready');

    // 2. Load and embed knowledge base files (downloads model on first run)
    await initVectorStore();

    // 3. Start HTTP server
    app.listen(PORT, () => {
      console.log(`\n🚀 NutriAgent backend running on http://localhost:${PORT}`);
    });

  } catch (err) {
    console.error('❌ Startup failed:', err);
    process.exit(1);
  }
}

start();
