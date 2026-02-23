import Anthropic from '@anthropic-ai/sdk';
import { TOOL_DEFINITIONS, executeTool } from './tools.js';
import { buildSystemPrompt, buildUserMessage } from './prompts.js';
import { getRecentMeals, saveRecentMeals, getMemoryNotes } from '../memory/userMemory.js';
import { extractMealsFromPlan } from './mealExtractor.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MAX_ITERATIONS = 12;

function buildStatusMessage(toolNames, iterations) {
  const parts = [];
  if (toolNames.includes('query_knowledge_base')) parts.push('checking nutrition guidelines');
  if (toolNames.includes('get_calories_burned'))  parts.push('calculating workout calories');
  const recipeCount = toolNames.filter(n => n === 'search_recipes').length;
  if (recipeCount > 0) parts.push(`searching for ${recipeCount > 1 ? `${recipeCount} recipes` : 'a recipe'}`);

  if (parts.length === 0) return iterations > 1 ? 'Refining your meal plan...' : null;

  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  if (parts.length === 1) return cap(parts[0]) + '...';
  return cap(parts.slice(0, -1).join(', ') + ' & ' + parts[parts.length - 1]) + '...';
}

export async function runAgent(user, userMessage, tdee, favorites, history = [], onChunk, onStatus) {
  const recentMeals  = getRecentMeals(user.id);
  const memoryNotes  = getMemoryNotes(user.id);
  const systemPrompt = buildSystemPrompt(user, recentMeals, favorites, tdee, memoryNotes);
  const currentMessage = buildUserMessage(userMessage);

  const messages = [
    ...history.map(h => ({ role: h.role, content: h.content })),
    { role: 'user', content: currentMessage }
  ];

  let iterations   = 0;
  let finalText    = null;
  const recipeDataMap = new Map(); // url → per-serving nutrition from tool results

  console.log(`\n🤖 Agent started for user: ${user.name} (${user.id})`);

  while (iterations < MAX_ITERATIONS) {
    iterations++;
    console.log(`\n--- Iteration ${iterations} ---`);

    const response = await client.messages.create({
      model:      'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      system:     systemPrompt,
      tools:      TOOL_DEFINITIONS,
      messages
    });

    console.log(`Stop reason: ${response.stop_reason}`);
    messages.push({ role: 'assistant', content: response.content });

    if (response.stop_reason === 'end_turn') {
      onStatus?.('Writing your meal plan...');
      const textBlock = response.content.find(b => b.type === 'text');
      finalText = textBlock?.text ?? '';
      if (onChunk) onChunk(finalText);
      console.log('✅ Agent finished.');
      break;
    }

    if (response.stop_reason === 'tool_use') {
      const toolUseBlocks = response.content.filter(b => b.type === 'tool_use');
      const status = buildStatusMessage(toolUseBlocks.map(t => t.name), iterations);
      if (status) onStatus?.(status);
      const toolResults = await Promise.all(toolUseBlocks.map(async (toolUse) => {
        console.log(`  🔧 Calling tool: ${toolUse.name}`, JSON.stringify(toolUse.input));
        let result;
        try {
          result = await executeTool(toolUse.name, toolUse.input);
        } catch (err) {
          result = { error: 'execution_error', message: err.message };
        }
        // Capture per-serving nutrition from search_recipes so we don't rely on text parsing
        if (toolUse.name === 'search_recipes' && result.recipes) {
          for (const r of result.recipes) {
            if (r.url && r.calories_per_serving) recipeDataMap.set(r.url, r);
          }
        }
        console.log(`  ✓ Tool result:`, JSON.stringify(result).slice(0, 200));
        return {
          type:        'tool_result',
          tool_use_id: toolUse.id,
          content:     JSON.stringify(result)
        };
      }));

      messages.push({ role: 'user', content: toolResults });
      continue;
    }

    console.warn(`Unexpected stop_reason: ${response.stop_reason}`);
    break;
  }

  if (!finalText) {
    throw new Error('Agent did not produce a final response within the iteration limit.');
  }

  const extractedMeals = await extractMealsFromPlan(finalText, recipeDataMap);
  if (extractedMeals.length > 0) {
    saveRecentMeals(user.id, extractedMeals);
    console.log(`💾 Saved ${extractedMeals.length} meals to history`);
  }

  return { plan: finalText, meals: extractedMeals, iterations };
}

