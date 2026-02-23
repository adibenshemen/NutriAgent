'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, RotateCcw } from 'lucide-react';
import { useUser } from '../../lib/useUser';
import { api } from '../../lib/api';
import Navbar from '../../components/Navbar';
import LoadingAgent from '../../components/LoadingAgent';
import MealPlanDisplay from '../../components/MealPlanDisplay';

export default function Dashboard() {
  const { userId, user, loading } = useUser();
  const router = useRouter();

  const [message,       setMessage]       = useState('');
  const [generating,    setGenerating]    = useState(false);
  const [conversations, setConversations] = useState([]);
  const [streamingPlan, setStreamingPlan] = useState('');
  const [favorites,     setFavorites]     = useState([]);
  const [error,         setError]         = useState('');
  const [status,        setStatus]        = useState('');
  const planRef    = useRef('');
  const bottomRef  = useRef(null);

  useEffect(() => {
    if (!loading && !user) router.replace('/');
  }, [user, loading, router]);

  useEffect(() => {
    if (!userId) return;
    api.getFavorites(userId)
      .then(data => setFavorites(data.favorites ?? []))
      .catch(() => {});
  }, [userId]);

  // Scroll to bottom whenever conversation or streaming content changes
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversations, streamingPlan]);

  async function generate(e) {
    e.preventDefault();
    if (!userId || generating || !message.trim()) return;

    const userMsg = message.trim();

    // Build history from completed exchanges
    const history = conversations.map(c => ({
      role:    c.role,
      content: c.role === 'assistant' ? c.plan : c.content
    }));

    setConversations(prev => [...prev, { role: 'user', content: userMsg }]);
    setGenerating(true);
    setStreamingPlan('');
    setError('');
    setStatus('');
    setMessage('');
    planRef.current = '';

    await api.generatePlanStream(
      userId,
      userMsg,
      history,
      (chunk) => {
        planRef.current += chunk;
        setStreamingPlan(planRef.current);
      },
      (extractedMeals) => {
        setConversations(prev => [...prev, {
          role:  'assistant',
          plan:  planRef.current,
          meals: extractedMeals ?? []
        }]);
        setStreamingPlan('');
        setGenerating(false);
      },
      (err) => {
        setError(err);
        setGenerating(false);
      },
      (text) => setStatus(text)
    );
  }

  function reset() {
    setConversations([]);
    setStreamingPlan('');
    setError('');
    setStatus('');
    planRef.current = '';
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) return null;

  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long'
  });

  const isThinking      = generating && !streamingPlan;
  const hasConversation = conversations.length > 0;

  return (
    <div className="min-h-screen pb-24 sm:pb-8">
      <Navbar />

      <main className="max-w-2xl mx-auto px-4 pt-6 space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <p className="text-sm text-gray-400">{today}</p>
            <h1 className="text-2xl font-bold text-gray-900 mt-1">
              Hey {user.name.split(' ')[0]}! 👋
            </h1>
            <p className="text-gray-500 text-sm mt-1">
              Tell me about today and I'll build your meal plan.
            </p>
          </div>
          {hasConversation && (
            <button
              onClick={reset}
              className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-gray-600 transition-colors mt-1 flex-shrink-0"
              title="Start a new conversation"
            >
              <RotateCcw size={14} />
              New
            </button>
          )}
        </div>

        {/* Conversation thread */}
        {conversations.map((msg, i) =>
          msg.role === 'user' ? (
            <div key={i} className="flex justify-end">
              <div className="bg-brand-600 text-white text-sm px-4 py-2.5 rounded-2xl rounded-tr-sm max-w-xs">
                {msg.content}
              </div>
            </div>
          ) : (
            <MealPlanDisplay
              key={i}
              plan={msg.plan}
              meals={msg.meals}
              userId={userId}
              favorites={favorites}
            />
          )
        )}

        {/* Actively generating */}
        {generating && (
          <>
            {isThinking && <LoadingAgent status={status} />}
            {streamingPlan && (
              <MealPlanDisplay
                plan={streamingPlan}
                meals={[]}
                userId={userId}
                favorites={favorites}
              />
            )}
          </>
        )}

        {/* Error */}
        {error && (
          <div className="p-4 bg-red-50 border border-red-100 rounded-xl text-red-600 text-sm">
            {error}
          </div>
        )}

        {/* Empty state */}
        {!hasConversation && !generating && !error && (
          <div className="text-center py-16 text-gray-400">
            <Sparkles size={36} className="mx-auto mb-3 opacity-30" />
            <p className="text-sm">Your meal plan will appear here</p>
          </div>
        )}

        <div ref={bottomRef} />

        {/* Input */}
        <form onSubmit={generate} className="flex gap-3">
          <input
            className="input flex-1"
            type="text"
            placeholder={hasConversation ? 'Ask a follow-up...' : "e.g. 'I did 45 min yoga this morning' or just press Generate"}
            value={message}
            onChange={e => setMessage(e.target.value)}
            disabled={generating}
          />
          <button type="submit" className="btn-primary flex items-center gap-2" disabled={generating}>
            {generating
              ? <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              : <Sparkles size={16} />}
            <span className="hidden sm:inline">{hasConversation ? 'Send' : 'Generate'}</span>
          </button>
        </form>
      </main>
    </div>
  );
}
