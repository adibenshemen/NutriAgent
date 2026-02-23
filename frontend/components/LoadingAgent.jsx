'use client';

import { useEffect, useState } from 'react';
import { Brain } from 'lucide-react';

const STEPS = [
  'Checking your nutrition rules…',
  'Calculating your daily calorie target…',
  'Searching for the perfect breakfast…',
  'Finding a power lunch for you…',
  'Crafting your dinner…',
  'Reviewing your full meal plan…'
];

export default function LoadingAgent({ status = '' }) {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (status) return; // real status arrived — stop cycling
    const interval = setInterval(() => {
      setStepIndex(prev => (prev + 1) % STEPS.length);
    }, 2500);
    return () => clearInterval(interval);
  }, [status]);

  const displayText = status || STEPS[stepIndex];

  return (
    <div className="flex flex-col items-center justify-center gap-6 py-20 text-center">
      <div className="relative">
        <div className="absolute inset-0 rounded-full bg-brand-200 animate-ping opacity-40" />
        <div className="relative w-16 h-16 bg-brand-100 rounded-full flex items-center justify-center">
          <Brain size={30} className="text-brand-600 animate-pulse" />
        </div>
      </div>

      <div className="space-y-2">
        <p className="font-semibold text-gray-800 text-lg">Agent thinking…</p>
        <p className="text-gray-500 text-sm max-w-xs transition-all duration-300">
          {displayText}
        </p>
      </div>

      <div className="flex gap-1.5">
        {STEPS.map((_, i) => (
          <div
            key={i}
            className={`h-1.5 rounded-full transition-all duration-500 ${
              i === stepIndex ? 'w-6 bg-brand-500' : 'w-1.5 bg-gray-200'
            }`}
          />
        ))}
      </div>
    </div>
  );
}
