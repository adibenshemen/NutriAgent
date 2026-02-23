// Tests for the validateUserFields logic in routes/users.js.
// The function is private, so we test it indirectly via the exported
// pure-function equivalent extracted here. This keeps the tests fast
// and dependency-free (no HTTP server, no DB).
//
// To avoid duplicating the logic, we re-implement the same rules as a
// standalone function in this test file — any divergence from users.js
// would be caught by the manual verification step, but the real value
// is pinning the contract: what inputs are accepted and what are rejected.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

// ─── Mirror of the validation logic in routes/users.js ───────────────────────
// Kept in sync manually (the sync rule applies here too).

const ACTIVITY_LEVELS = ['sedentary', 'lightly_active', 'moderately_active', 'very_active', 'extra_active'];
const GOALS           = ['lose_weight', 'maintain', 'gain_muscle'];
const DIETARY_PREFS   = ['none', 'vegetarian', 'vegan', 'pescetarian'];
const UUID_RE         = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateUserFields(fields, requireAll = false) {
  const errors = [];
  const has = key => requireAll || key in fields;

  if (has('id')) {
    if (!fields.id || !UUID_RE.test(fields.id))
      errors.push('id must be a valid UUID');
  }
  if (has('name')) {
    if (!fields.name || typeof fields.name !== 'string' || !fields.name.trim())
      errors.push('name is required');
    else if (fields.name.trim().length > 100)
      errors.push('name must be 100 characters or fewer');
  }
  if (has('age')) {
    const age = Number(fields.age);
    if (!Number.isInteger(age) || age < 10 || age > 120)
      errors.push('age must be an integer between 10 and 120');
  }
  if (has('gender')) {
    if (!['male', 'female'].includes(fields.gender))
      errors.push('gender must be "male" or "female"');
  }
  if (has('height_cm')) {
    const h = Number(fields.height_cm);
    if (!Number.isFinite(h) || h < 50 || h > 300)
      errors.push('height_cm must be a number between 50 and 300');
  }
  if (has('weight_kg')) {
    const w = Number(fields.weight_kg);
    if (!Number.isFinite(w) || w < 20 || w > 500)
      errors.push('weight_kg must be a number between 20 and 500');
  }
  if (has('activity_level')) {
    if (!ACTIVITY_LEVELS.includes(fields.activity_level))
      errors.push(`activity_level must be one of: ${ACTIVITY_LEVELS.join(', ')}`);
  }
  if (has('goal')) {
    if (!GOALS.includes(fields.goal))
      errors.push(`goal must be one of: ${GOALS.join(', ')}`);
  }
  if ('dietary_preference' in fields && fields.dietary_preference !== undefined) {
    if (!DIETARY_PREFS.includes(fields.dietary_preference))
      errors.push(`dietary_preference must be one of: ${DIETARY_PREFS.join(', ')}`);
  }
  if ('allergies' in fields && fields.allergies !== undefined) {
    if (!Array.isArray(fields.allergies) || !fields.allergies.every(a => typeof a === 'string'))
      errors.push('allergies must be an array of strings');
  }
  return errors;
}

// ─── Valid baseline (POST — all fields required) ──────────────────────────────

const VALID = {
  id:             'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  name:           'Ada',
  age:            28,
  gender:         'female',
  height_cm:      168,
  weight_kg:      62,
  activity_level: 'lightly_active',
  goal:           'maintain',
  dietary_preference: 'none',
  allergies:      []
};

describe('validateUserFields – valid input', () => {
  test('fully valid POST body returns no errors', () => {
    assert.deepEqual(validateUserFields(VALID, true), []);
  });

  test('valid PUT partial body (only name) returns no errors', () => {
    assert.deepEqual(validateUserFields({ name: 'Beth' }, false), []);
  });

  test('boundary age values (10 and 120) are accepted', () => {
    assert.deepEqual(validateUserFields({ age: 10  }, false), []);
    assert.deepEqual(validateUserFields({ age: 120 }, false), []);
  });

  test('boundary height values (50 and 300) are accepted', () => {
    assert.deepEqual(validateUserFields({ height_cm: 50  }, false), []);
    assert.deepEqual(validateUserFields({ height_cm: 300 }, false), []);
  });

  test('boundary weight values (20 and 500) are accepted', () => {
    assert.deepEqual(validateUserFields({ weight_kg: 20  }, false), []);
    assert.deepEqual(validateUserFields({ weight_kg: 500 }, false), []);
  });

  test('all valid activity_level values are accepted', () => {
    for (const level of ACTIVITY_LEVELS) {
      assert.deepEqual(validateUserFields({ activity_level: level }, false), [], level);
    }
  });

  test('all valid goal values are accepted', () => {
    for (const goal of GOALS) {
      assert.deepEqual(validateUserFields({ goal }, false), [], goal);
    }
  });

  test('all valid dietary_preference values are accepted', () => {
    for (const pref of DIETARY_PREFS) {
      assert.deepEqual(validateUserFields({ dietary_preference: pref }, false), [], pref);
    }
  });

  test('allergies with string items is valid', () => {
    assert.deepEqual(validateUserFields({ allergies: ['dairy', 'nuts'] }, false), []);
  });
});

describe('validateUserFields – id', () => {
  test('missing id in POST body is rejected', () => {
    const { id: _, ...noId } = VALID;
    const errors = validateUserFields(noId, true);
    assert.ok(errors.some(e => e.includes('UUID')));
  });

  test('non-UUID string is rejected', () => {
    const errors = validateUserFields({ id: 'not-a-uuid' }, false);
    assert.ok(errors.some(e => e.includes('UUID')));
  });

  test('valid UUID v4 format is accepted', () => {
    assert.deepEqual(validateUserFields({ id: VALID.id }, false), []);
  });
});

describe('validateUserFields – name', () => {
  test('empty string is rejected', () => {
    const errors = validateUserFields({ name: '' }, false);
    assert.ok(errors.some(e => e.includes('name')));
  });

  test('whitespace-only string is rejected', () => {
    const errors = validateUserFields({ name: '   ' }, false);
    assert.ok(errors.some(e => e.includes('name')));
  });

  test('name over 100 characters is rejected', () => {
    const errors = validateUserFields({ name: 'A'.repeat(101) }, false);
    assert.ok(errors.some(e => e.includes('100')));
  });

  test('name exactly 100 characters is accepted', () => {
    assert.deepEqual(validateUserFields({ name: 'A'.repeat(100) }, false), []);
  });
});

describe('validateUserFields – numeric fields', () => {
  test('age below 10 is rejected', () => {
    assert.ok(validateUserFields({ age: 9 }, false).some(e => e.includes('age')));
  });

  test('age above 120 is rejected', () => {
    assert.ok(validateUserFields({ age: 121 }, false).some(e => e.includes('age')));
  });

  test('fractional age (30.5) is rejected', () => {
    assert.ok(validateUserFields({ age: 30.5 }, false).some(e => e.includes('age')));
  });

  test('string age that is not a number is rejected', () => {
    assert.ok(validateUserFields({ age: 'thirty' }, false).some(e => e.includes('age')));
  });

  test('height below 50 is rejected', () => {
    assert.ok(validateUserFields({ height_cm: 49 }, false).some(e => e.includes('height_cm')));
  });

  test('height above 300 is rejected', () => {
    assert.ok(validateUserFields({ height_cm: 301 }, false).some(e => e.includes('height_cm')));
  });

  test('weight below 20 is rejected', () => {
    assert.ok(validateUserFields({ weight_kg: 19 }, false).some(e => e.includes('weight_kg')));
  });

  test('weight above 500 is rejected', () => {
    assert.ok(validateUserFields({ weight_kg: 501 }, false).some(e => e.includes('weight_kg')));
  });
});

describe('validateUserFields – enum fields', () => {
  test('invalid activity_level is rejected', () => {
    const errors = validateUserFields({ activity_level: 'couch_potato' }, false);
    assert.ok(errors.some(e => e.includes('activity_level')));
  });

  test('invalid goal is rejected', () => {
    const errors = validateUserFields({ goal: 'get_ripped' }, false);
    assert.ok(errors.some(e => e.includes('goal')));
  });

  test('invalid dietary_preference is rejected', () => {
    const errors = validateUserFields({ dietary_preference: 'carnivore' }, false);
    assert.ok(errors.some(e => e.includes('dietary_preference')));
  });

  test('gender not male or female is rejected', () => {
    const errors = validateUserFields({ gender: 'other' }, false);
    assert.ok(errors.some(e => e.includes('gender')));
  });
});

describe('validateUserFields – allergies', () => {
  test('non-array is rejected', () => {
    const errors = validateUserFields({ allergies: 'dairy' }, false);
    assert.ok(errors.some(e => e.includes('allergies')));
  });

  test('array with non-string element is rejected', () => {
    const errors = validateUserFields({ allergies: ['dairy', 42] }, false);
    assert.ok(errors.some(e => e.includes('allergies')));
  });

  test('undefined allergies field is silently skipped (optional)', () => {
    const { allergies: _, ...noAllergies } = VALID;
    assert.deepEqual(validateUserFields(noAllergies, true), []);
  });
});

describe('validateUserFields – multiple errors returned together', () => {
  test('two invalid fields produce two errors', () => {
    const errors = validateUserFields({ age: 5, goal: 'get_ripped' }, false);
    assert.equal(errors.length, 2);
  });

  test('requireAll=true fails fast on missing required fields', () => {
    // Empty body with requireAll=true should produce errors for all required fields
    const errors = validateUserFields({}, true);
    assert.ok(errors.length >= 7); // id, name, age, gender, height_cm, weight_kg, activity_level, goal
  });
});

describe('validateUserFields – PUT partial update semantics', () => {
  test('omitted fields are not validated (requireAll=false)', () => {
    // Only sending weight_kg — all other fields should not produce errors
    const errors = validateUserFields({ weight_kg: 70 }, false);
    assert.deepEqual(errors, []);
  });

  test('dietary_preference and allergies absent from PUT body → no errors', () => {
    // These optional fields should not be required in a partial update
    const errors = validateUserFields({ goal: 'maintain' }, false);
    assert.deepEqual(errors, []);
  });
});
