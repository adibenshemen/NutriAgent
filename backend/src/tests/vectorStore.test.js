import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cosineSimilarity, chunkText } from '../rag/vectorStore.js';

// ─── cosineSimilarity ─────────────────────────────────────────────────────────
// The vectors below are hand-verified so tests don't silently rely on floating-
// point coincidences. Normalized vectors are used where possible because the
// embedder always returns unit vectors (normalize: true).

describe('cosineSimilarity – boundary values', () => {
  test('identical vectors → 1.0', () => {
    const v = [1, 0, 0];
    assert.equal(cosineSimilarity(v, v), 1);
  });

  test('orthogonal vectors → 0.0', () => {
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  });

  test('opposite vectors → -1.0', () => {
    assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1);
  });

  test('symmetric: sim(a,b) === sim(b,a)', () => {
    const a = [0.6, 0.8];
    const b = [0.8, 0.6];
    assert.equal(cosineSimilarity(a, b), cosineSimilarity(b, a));
  });
});

describe('cosineSimilarity – general values', () => {
  test('45-degree angle between unit vectors → ~0.707', () => {
    // [1/√2, 1/√2] is 45° from [1, 0]; cos(45°) = 1/√2 ≈ 0.7071
    const a = [1, 0];
    const b = [1 / Math.SQRT2, 1 / Math.SQRT2];
    const result = cosineSimilarity(a, b);
    assert.ok(Math.abs(result - Math.SQRT1_2) < 1e-9,
      `Expected ~0.7071 but got ${result}`);
  });

  test('non-unit vectors: similarity equals cosine of angle between them', () => {
    // Scaling a vector does not change cosine similarity
    const a = [3, 4];      // magnitude 5
    const b = [6, 8];      // magnitude 10 — same direction as a
    assert.ok(Math.abs(cosineSimilarity(a, b) - 1) < 1e-9);
  });

  test('partial alignment: returns value between 0 and 1', () => {
    const result = cosineSimilarity([0.6, 0.8, 0], [1, 0, 0]);
    // dot = 0.6, magA = 1, magB = sqrt(0.36+0.64) = 1 → sim = 0.6
    assert.ok(Math.abs(result - 0.6) < 1e-9);
  });
});

// ─── Threshold + topK retrieval logic ────────────────────────────────────────
// queryVectorStore itself can't be called in tests (requires the async ML model
// embedder). Instead we test the retrieval pipeline — map → sort → slice → filter
// — using synthetic pre-computed embeddings and the exported cosineSimilarity.
// This confirms that the algorithm correctly ranks, limits, and thresholds results.

describe('Retrieval pipeline (threshold + topK)', () => {
  // Synthetic documents with hand-crafted embeddings.
  // All vectors are unit vectors so similarity = dot product (easier to reason about).
  const docs = [
    { content: 'protein for muscle gain',  embedding: [1.0,  0.0,  0.0] },  // sim = 1.0
    { content: 'vegan meal timing',        embedding: [0.6,  0.8,  0.0] },  // sim = 0.6
    { content: 'general hydration tips',   embedding: [0.0,  0.6,  0.8] },  // sim = 0.0
    { content: 'calorie deficit basics',   embedding: [-0.5, 0.5, 0.71] },  // sim = -0.5
  ];

  function search(queryVec, topK, threshold) {
    return docs
      .map(doc => ({ ...doc, score: cosineSimilarity(queryVec, doc.embedding) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .filter(d => d.score >= threshold);
  }

  test('returns results sorted by descending similarity', () => {
    const results = search([1, 0, 0], 4, -1); // threshold -1: keep all
    assert.equal(results[0].content, 'protein for muscle gain');  // 1.0
    assert.equal(results[1].content, 'vegan meal timing');        // 0.6
    assert.equal(results[2].content, 'general hydration tips');   // 0.0
    assert.equal(results[3].content, 'calorie deficit basics');   // -0.5
  });

  test('threshold=0.3 excludes below-threshold results', () => {
    const results = search([1, 0, 0], 4, 0.3);
    assert.equal(results.length, 2);
    assert.equal(results[0].content, 'protein for muscle gain');
    assert.equal(results[1].content, 'vegan meal timing');
  });

  test('topK limits results even when more pass threshold', () => {
    const results = search([1, 0, 0], 1, -1); // topK=1, no threshold
    assert.equal(results.length, 1);
    assert.equal(results[0].content, 'protein for muscle gain');
  });

  test('topK applied before threshold: only top topK checked against threshold', () => {
    // topK=2 keeps the two highest-similarity docs (1.0, 0.6) then threshold=0.5 filters.
    // The 0.0 and -0.5 docs are already excluded by slice — threshold never sees them.
    const results = search([1, 0, 0], 2, 0.5);
    assert.equal(results.length, 2); // both 1.0 and 0.6 pass threshold=0.5
  });

  test('no results when all scores below threshold', () => {
    const results = search([1, 0, 0], 4, 0.99);
    assert.equal(results.length, 1); // only sim=1.0 passes
    assert.equal(results[0].content, 'protein for muscle gain');
  });

  test('empty when threshold exceeds all results', () => {
    const results = search([1, 0, 0], 4, 1.1);
    assert.equal(results.length, 0);
  });
});

// ─── chunkText ────────────────────────────────────────────────────────────────
describe('chunkText', () => {
  test('single short paragraph → one chunk unchanged', () => {
    const result = chunkText('Hello world.');
    assert.deepEqual(result, ['Hello world.']);
  });

  test('multiple paragraphs within maxLength → combined into one chunk', () => {
    const result = chunkText('First paragraph.\n\nSecond paragraph.', 600);
    assert.equal(result.length, 1);
    assert.ok(result[0].includes('First paragraph.'));
    assert.ok(result[0].includes('Second paragraph.'));
  });

  test('paragraph that would exceed maxLength → starts a new chunk', () => {
    const para1 = 'A'.repeat(400);
    const para2 = 'B'.repeat(300);
    // Combined length 700 > maxLength 600 → should split into 2 chunks
    const result = chunkText(`${para1}\n\n${para2}`, 600);
    assert.equal(result.length, 2);
    assert.equal(result[0], para1);
    assert.equal(result[1], para2);
  });

  test('three paragraphs: first two fit, third forces new chunk', () => {
    const para1 = 'A'.repeat(200);
    const para2 = 'B'.repeat(200);
    const para3 = 'C'.repeat(400);
    // para1+para2 combined = ~402 chars (with \n\n) — fits in 600
    // adding para3 would make ~806 chars > 600 → para3 goes to chunk 2
    const result = chunkText(`${para1}\n\n${para2}\n\n${para3}`, 600);
    assert.equal(result.length, 2);
    assert.ok(result[0].includes('A'));
    assert.ok(result[0].includes('B'));
    assert.ok(result[1].includes('C'));
  });

  test('empty string → empty array', () => {
    assert.deepEqual(chunkText(''), []);
  });

  test('whitespace-only string → empty array', () => {
    assert.deepEqual(chunkText('   \n\n  \n\n  '), []);
  });

  test('filters out blank paragraphs between real content', () => {
    const result = chunkText('Intro.\n\n\n\nConclusion.');
    assert.equal(result.length, 1);
    assert.ok(result[0].includes('Intro.'));
    assert.ok(result[0].includes('Conclusion.'));
  });
});
