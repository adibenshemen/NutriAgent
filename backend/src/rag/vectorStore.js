import { pipeline } from '@xenova/transformers';
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

let embedder  = null;
let documents = [];

// ─── Embedding ────────────────────────────────────────────────────────────────

async function getEmbedder() {
  if (!embedder) {
    // First run: downloads ~25MB model and caches locally
    // Subsequent runs: loads from cache instantly
    embedder = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
  }
  return embedder;
}

async function embed(text) {
  const model  = await getEmbedder();
  const output = await model(text, { pooling: 'mean', normalize: true });
  return Array.from(output.data);
}

// ─── Chunking ─────────────────────────────────────────────────────────────────

export function chunkText(text, maxLength = 600) {
  const paragraphs = text.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let current  = '';

  for (const para of paragraphs) {
    if (current.length + para.length > maxLength && current) {
      chunks.push(current);
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

// ─── Cosine Similarity ────────────────────────────────────────────────────────

export function cosineSimilarity(a, b) {
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot  += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

// ─── Initialization ───────────────────────────────────────────────────────────

export async function initVectorStore() {
  const knowledgeDir = join(__dirname, 'knowledge');
  const files        = readdirSync(knowledgeDir).filter(f => f.endsWith('.md'));

  console.log(`📚 Indexing ${files.length} knowledge base files...`);
  documents = [];

  for (const file of files) {
    const content = readFileSync(join(knowledgeDir, file), 'utf-8');
    const chunks  = chunkText(content);

    for (const chunk of chunks) {
      const embedding = await embed(chunk);
      documents.push({ content: chunk, embedding, source: file });
    }
  }

  console.log(`✅ Vector store ready: ${documents.length} chunks indexed`);
}

// ─── Query ────────────────────────────────────────────────────────────────────

export async function queryVectorStore(query, topK = 3, threshold = 0.3) {
  if (!documents.length) return [];

  const queryEmbedding = await embed(query);

  return documents
    .map(doc => ({ ...doc, score: cosineSimilarity(queryEmbedding, doc.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .filter(d => d.score >= threshold);
}
