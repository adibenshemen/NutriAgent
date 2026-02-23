'use client';

import { useState } from 'react';
import { Salad } from 'lucide-react';

const ACTIVITY_LEVELS = [
  { value: 'sedentary',         label: 'Sedentary',         desc: 'Little to no exercise' },
  { value: 'lightly_active',    label: 'Lightly active',    desc: '1-3 days/week' },
  { value: 'moderately_active', label: 'Moderately active', desc: '3-5 days/week' },
  { value: 'very_active',       label: 'Very active',       desc: '6-7 days/week' },
  { value: 'extra_active',      label: 'Extra active',      desc: 'Athlete / physical job' }
];

const GOALS = [
  { value: 'lose_weight',   label: 'Lose weight' },
  { value: 'maintain',      label: 'Maintain weight' },
  { value: 'gain_muscle',   label: 'Gain muscle' }
];

const DIETARY_PREFS = [
  { value: 'none',        label: 'No restriction' },
  { value: 'vegetarian',  label: 'Vegetarian' },
  { value: 'vegan',       label: 'Vegan' },
  { value: 'pescetarian', label: 'Pescetarian' }
];

const ALLERGY_OPTIONS = ['dairy', 'gluten', 'nut', 'peanut', 'soy', 'egg', 'fish'];

export default function OnboardingForm({ onComplete }) {
  const [step,    setStep]    = useState(1);
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState('');
  const [form,    setForm]    = useState({
    name:               '',
    age:                '',
    gender:             'female',
    height_cm:          '',
    weight_kg:          '',
    activity_level:     'lightly_active',
    goal:               'maintain',
    dietary_preference: 'none',
    allergies:          []
  });

  function set(field, value) {
    setForm(prev => ({ ...prev, [field]: value }));
  }

  function toggleAllergy(allergy) {
    setForm(prev => ({
      ...prev,
      allergies: prev.allergies.includes(allergy)
        ? prev.allergies.filter(a => a !== allergy)
        : [...prev.allergies, allergy]
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onComplete({
        ...form,
        age:       Number(form.age),
        height_cm: Number(form.height_cm),
        weight_kg: Number(form.weight_kg)
      });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-50 to-white flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-brand-100 rounded-2xl mb-4">
            <Salad size={28} className="text-brand-600" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Welcome to NutriAgent</h1>
          <p className="text-gray-500 mt-1 text-sm">Tell us about yourself to get started</p>
        </div>

        <form onSubmit={handleSubmit} className="card space-y-5">
          {/* Step 1 — Basic info */}
          {step === 1 && (
            <>
              <h2 className="font-semibold text-gray-800">Step 1 of 2 — About you</h2>

              <div>
                <label className="label">Name</label>
                <input
                  className="input"
                  type="text"
                  placeholder="Your name"
                  value={form.name}
                  onChange={e => set('name', e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="label">Age</label>
                  <input className="input" type="number" min="16" max="90"
                    placeholder="e.g. 28"
                    value={form.age}
                    onChange={e => set('age', e.target.value)}
                    required />
                </div>
                <div>
                  <label className="label">Gender</label>
                  <select className="input" value={form.gender} onChange={e => set('gender', e.target.value)}>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="label">Height (cm)</label>
                  <input className="input" type="number" min="100" max="250"
                    placeholder="e.g. 165"
                    value={form.height_cm}
                    onChange={e => set('height_cm', e.target.value)}
                    required />
                </div>
                <div>
                  <label className="label">Weight (kg)</label>
                  <input className="input" type="number" min="30" max="300"
                    placeholder="e.g. 65"
                    value={form.weight_kg}
                    onChange={e => set('weight_kg', e.target.value)}
                    required />
                </div>
              </div>

              <button type="button" className="btn-primary w-full mt-2"
                onClick={() => setStep(2)}
                disabled={!form.name || !form.age || !form.height_cm || !form.weight_kg}>
                Continue
              </button>
            </>
          )}

          {/* Step 2 — Goals & diet */}
          {step === 2 && (
            <>
              <h2 className="font-semibold text-gray-800">Step 2 of 2 — Goals & Diet</h2>

              <div>
                <label className="label">Activity level</label>
                <select className="input" value={form.activity_level}
                  onChange={e => set('activity_level', e.target.value)}>
                  {ACTIVITY_LEVELS.map(({ value, label, desc }) => (
                    <option key={value} value={value}>{label} — {desc}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="label">Goal</label>
                <div className="grid grid-cols-3 gap-2">
                  {GOALS.map(({ value, label }) => (
                    <button key={value} type="button"
                      onClick={() => set('goal', value)}
                      className={`py-2 px-3 rounded-xl text-sm font-medium border transition-colors
                        ${form.goal === value
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-brand-300'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="label">Dietary preference</label>
                <div className="flex flex-wrap gap-2">
                  {DIETARY_PREFS.map(({ value, label }) => (
                    <button key={value} type="button"
                      onClick={() => set('dietary_preference', value)}
                      className={`py-2 px-3 rounded-xl text-sm font-medium border transition-colors
                        ${form.dietary_preference === value
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-brand-300'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="label">Allergies (select all that apply)</label>
                <div className="flex flex-wrap gap-2">
                  {ALLERGY_OPTIONS.map(a => (
                    <button key={a} type="button"
                      onClick={() => toggleAllergy(a)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors capitalize
                        ${form.allergies.includes(a)
                          ? 'bg-red-500 text-white border-red-500'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-red-300'}`}>
                      {a}
                    </button>
                  ))}
                </div>
              </div>

              {error && <p className="text-red-500 text-sm">{error}</p>}

              <div className="flex gap-3 mt-2">
                <button type="button" className="btn-secondary flex-1"
                  onClick={() => setStep(1)}>Back</button>
                <button type="submit" className="btn-primary flex-1" disabled={saving}>
                  {saving ? 'Saving…' : "Let's go!"}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
