import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateTDEE } from '../agent/tools.js';

// Reference user: male, 80kg, 180cm, 30yo — easy round numbers for hand-verification
// BMR (male) = 10*80 + 6.25*180 - 5*30 + 5 = 800 + 1125 - 150 + 5 = 1780
const BASE = {
  gender: 'male', weight_kg: 80, height_cm: 180, age: 30,
  activity_level: 'sedentary', goal: 'maintain'
};

describe('calculateTDEE – BMR formula (Mifflin-St Jeor)', () => {
  test('male: 10w + 6.25h - 5age + 5', () => {
    assert.equal(calculateTDEE(BASE).bmr, 1780);
  });

  test('female: 10w + 6.25h - 5age - 161', () => {
    // BMR = 10*60 + 6.25*165 - 5*25 - 161 = 600 + 1031.25 - 125 - 161 = 1345.25 → 1345
    const user = { ...BASE, gender: 'female', weight_kg: 60, height_cm: 165, age: 25 };
    assert.equal(calculateTDEE(user).bmr, 1345);
  });

  test('BMR is rounded to nearest integer', () => {
    // Deliberately use values that produce a non-integer BMR
    // Female: 10*55 + 6.25*162 - 5*28 - 161 = 550 + 1012.5 - 140 - 161 = 1261.5 → 1262
    const user = { ...BASE, gender: 'female', weight_kg: 55, height_cm: 162, age: 28 };
    assert.equal(calculateTDEE(user).bmr, 1262);
  });
});

describe('calculateTDEE – PAL multipliers', () => {
  const bmr = 1780; // BASE user's BMR

  test('sedentary × 1.2', () => {
    assert.equal(calculateTDEE({ ...BASE, activity_level: 'sedentary' }).tdee,
      Math.round(bmr * 1.2)); // 2136
  });

  test('lightly_active × 1.375', () => {
    assert.equal(calculateTDEE({ ...BASE, activity_level: 'lightly_active' }).tdee,
      Math.round(bmr * 1.375)); // 2448
  });

  test('moderately_active × 1.55', () => {
    assert.equal(calculateTDEE({ ...BASE, activity_level: 'moderately_active' }).tdee,
      Math.round(bmr * 1.55)); // 2759
  });

  test('very_active × 1.725', () => {
    assert.equal(calculateTDEE({ ...BASE, activity_level: 'very_active' }).tdee,
      Math.round(bmr * 1.725)); // 3071
  });

  test('extra_active × 1.9', () => {
    assert.equal(calculateTDEE({ ...BASE, activity_level: 'extra_active' }).tdee,
      Math.round(bmr * 1.9)); // 3382
  });
});

describe('calculateTDEE – goal adjustments', () => {
  test('lose_weight subtracts 500 kcal from TDEE', () => {
    const r = calculateTDEE({ ...BASE, goal: 'lose_weight' });
    assert.equal(r.target_calories, r.tdee - 500);
  });

  test('maintain adds 0 kcal', () => {
    const r = calculateTDEE({ ...BASE, goal: 'maintain' });
    assert.equal(r.target_calories, r.tdee);
  });

  test('gain_muscle adds 300 kcal', () => {
    const r = calculateTDEE({ ...BASE, goal: 'gain_muscle' });
    assert.equal(r.target_calories, r.tdee + 300);
  });

  test('unknown goal defaults to 0 adjustment (nullish coalescing)', () => {
    const r = calculateTDEE({ ...BASE, goal: 'bulk' });
    assert.equal(r.target_calories, r.tdee);
  });
});

describe('calculateTDEE – meal splits', () => {
  test('lose_weight: 30% breakfast / 35% lunch / 25% dinner', () => {
    const r = calculateTDEE({ ...BASE, goal: 'lose_weight' });
    const t = r.target_calories;
    assert.equal(r.meal_targets.breakfast, Math.round(t * 0.30));
    assert.equal(r.meal_targets.lunch,     Math.round(t * 0.35));
    assert.equal(r.meal_targets.dinner,    Math.round(t * 0.25));
  });

  test('maintain: 25% breakfast / 35% lunch / 30% dinner', () => {
    const r = calculateTDEE({ ...BASE, goal: 'maintain' });
    const t = r.target_calories;
    assert.equal(r.meal_targets.breakfast, Math.round(t * 0.25));
    assert.equal(r.meal_targets.lunch,     Math.round(t * 0.35));
    assert.equal(r.meal_targets.dinner,    Math.round(t * 0.30));
  });

  test('gain_muscle: same split as maintain', () => {
    const r = calculateTDEE({ ...BASE, goal: 'gain_muscle' });
    const t = r.target_calories;
    assert.equal(r.meal_targets.breakfast, Math.round(t * 0.25));
    assert.equal(r.meal_targets.lunch,     Math.round(t * 0.35));
    assert.equal(r.meal_targets.dinner,    Math.round(t * 0.30));
  });

  test('unknown goal falls back to maintain splits', () => {
    const r = calculateTDEE({ ...BASE, goal: 'bulk' });
    const t = r.target_calories;
    assert.equal(r.meal_targets.breakfast, Math.round(t * 0.25));
    assert.equal(r.meal_targets.lunch,     Math.round(t * 0.35));
    assert.equal(r.meal_targets.dinner,    Math.round(t * 0.30));
  });

  test('meal targets are integers (Math.round applied)', () => {
    const r = calculateTDEE(BASE);
    assert.equal(r.meal_targets.breakfast, Math.trunc(r.meal_targets.breakfast));
    assert.equal(r.meal_targets.lunch,     Math.trunc(r.meal_targets.lunch));
    assert.equal(r.meal_targets.dinner,    Math.trunc(r.meal_targets.dinner));
  });
});
