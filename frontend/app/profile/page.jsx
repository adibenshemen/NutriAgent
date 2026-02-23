'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Save, CheckCircle } from 'lucide-react';
import { useUser } from '../../lib/useUser';
import Navbar from '../../components/Navbar';

const ACTIVITY_LEVELS = [
  { value: 'sedentary',         label: 'Sedentary' },
  { value: 'lightly_active',    label: 'Lightly active' },
  { value: 'moderately_active', label: 'Moderately active' },
  { value: 'very_active',       label: 'Very active' },
  { value: 'extra_active',      label: 'Extra active' }
];

const GOALS = [
  { value: 'lose_weight',  label: 'Lose weight' },
  { value: 'maintain',     label: 'Maintain' },
  { value: 'gain_muscle',  label: 'Gain muscle' }
];

const DIETARY_PREFS = [
  { value: 'none',        label: 'No restriction' },
  { value: 'vegetarian',  label: 'Vegetarian' },
  { value: 'vegan',       label: 'Vegan' },
  { value: 'pescetarian', label: 'Pescetarian' }
];

const ALLERGY_OPTIONS = ['dairy', 'gluten', 'nut', 'peanut', 'soy', 'egg', 'fish'];

export default function Profile() {
  const { userId, user, loading, updateProfile } = useUser();
  const router = useRouter();

  const [form,    setForm]    = useState(null);
  const [saving,  setSaving]  = useState(false);
  const [saved,   setSaved]   = useState(false);
  const [error,   setError]   = useState('');

  useEffect(() => {
    if (!loading && !user) router.replace('/');
  }, [user, loading, router]);

  useEffect(() => {
    if (user) {
      setForm({
        name:               user.name,
        age:                user.age,
        gender:             user.gender,
        height_cm:          user.height_cm,
        weight_kg:          user.weight_kg,
        activity_level:     user.activity_level,
        goal:               user.goal,
        dietary_preference: user.dietary_preference ?? 'none',
        allergies:          Array.isArray(user.allergies) ? user.allergies : []
      });
    }
  }, [user]);

  function set(field, value) {
    setSaved(false);
    setForm(prev => ({ ...prev, [field]: value }));
  }

  function toggleAllergy(a) {
    setSaved(false);
    setForm(prev => ({
      ...prev,
      allergies: prev.allergies.includes(a)
        ? prev.allergies.filter(x => x !== a)
        : [...prev.allergies, a]
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await updateProfile({
        ...form,
        age:       Number(form.age),
        height_cm: Number(form.height_cm),
        weight_kg: Number(form.weight_kg)
      });
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading || !form) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-24 sm:pb-8">
      <Navbar />

      <main className="max-w-2xl mx-auto px-4 pt-6">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">My Profile</h1>

        <form onSubmit={handleSubmit} className="card space-y-5">

          {/* Name */}
          <div>
            <label className="label">Name</label>
            <input className="input" type="text" value={form.name}
              onChange={e => set('name', e.target.value)} required />
          </div>

          {/* Age + Gender */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Age</label>
              <input className="input" type="number" min="16" max="90"
                value={form.age} onChange={e => set('age', e.target.value)} required />
            </div>
            <div>
              <label className="label">Gender</label>
              <select className="input" value={form.gender}
                onChange={e => set('gender', e.target.value)}>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
            </div>
          </div>

          {/* Height + Weight */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Height (cm)</label>
              <input className="input" type="number" min="100" max="250"
                value={form.height_cm} onChange={e => set('height_cm', e.target.value)} required />
            </div>
            <div>
              <label className="label">Weight (kg)</label>
              <input className="input" type="number" min="30" max="300"
                value={form.weight_kg} onChange={e => set('weight_kg', e.target.value)} required />
            </div>
          </div>

          {/* Activity level */}
          <div>
            <label className="label">Activity level</label>
            <select className="input" value={form.activity_level}
              onChange={e => set('activity_level', e.target.value)}>
              {ACTIVITY_LEVELS.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          {/* Goal */}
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

          {/* Dietary preference */}
          <div>
            <label className="label">Dietary preference</label>
            <div className="grid grid-cols-2 gap-2">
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

          {/* Allergies */}
          <div>
            <label className="label">Allergies</label>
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

          <button type="submit" className="btn-primary w-full flex items-center justify-center gap-2"
            disabled={saving}>
            {saved ? (
              <><CheckCircle size={16} /> Saved!</>
            ) : saving ? (
              <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Saving…</>
            ) : (
              <><Save size={16} /> Save changes</>
            )}
          </button>
        </form>
      </main>
    </div>
  );
}
