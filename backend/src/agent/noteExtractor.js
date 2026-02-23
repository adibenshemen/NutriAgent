import Anthropic from '@anthropic-ai/sdk';
import { addMemoryNotes } from '../memory/userMemory.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function extractAndSaveNotes(userId, history) {
  if (!history?.length) return;

  // Only look at user turns — extract insights from what the user said
  const userMessages = history
    .filter(h => h.role === 'user')
    .map(h => h.content)
    .join('\n');

  if (!userMessages.trim()) return;

  try {
    const response = await client.messages.create({
      model:      'claude-haiku-4-5-20251001',
      max_tokens: 256,
      messages: [{
        role:    'user',
        content: `Based on what this user said, extract 1-3 short personal insights to remember for future meal planning sessions.
Focus on: food likes/dislikes, lifestyle details, health goals, constraints, or anything specific they mentioned that isn't already in their profile.
If nothing new and meaningful was said, return an empty JSON array.
Return ONLY a JSON array of short strings, e.g. ["Prefers lighter dinners", "Dislikes tofu"].

User messages:
${userMessages}`
      }]
    });

    const text = response.content.find(b => b.type === 'text')?.text ?? '[]';
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return;

    const notes = JSON.parse(match[0]);
    if (Array.isArray(notes) && notes.length > 0) {
      addMemoryNotes(userId, notes);
      console.log(`🧠 Saved ${notes.length} memory note(s) for user ${userId}:`, notes);
    }
  } catch (err) {
    console.warn('Note extraction failed (non-critical):', err.message);
  }
}
