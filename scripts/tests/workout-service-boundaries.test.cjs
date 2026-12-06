const assert = require('node:assert/strict');
const { test } = require('node:test');
const loadSource = require('./load-source.cjs');

test('optional IDs share trimming and preserve server-side validation of nonempty values', () => {
  const { normalizeOptionalId } = loadSource()('app/src/utils/inputValidation.ts');
  for (const empty of [null, undefined, '', ' \t\n ']) {
    assert.equal(normalizeOptionalId(empty), null);
  }
  assert.equal(normalizeOptionalId('  exercise-123 '), 'exercise-123');
  assert.equal(normalizeOptionalId(' invalid uuid '), 'invalid uuid');
});

test('likes load and authenticate without loading the workout read service', async () => {
  const authorizations = [];
  const load = loadSource({
    '@/services/supabase': { supabase: {} },
    '@/services/authUserService': { getAuthenticatedUserOrThrow: async () => { authorizations.push('auth'); return { id: 'owner' }; } },
    get ['@/services/workoutService']() { throw Error('Workout read service accessed'); },
  });
  const { toggleLike } = load('app/src/services/interactionService.ts');
  await assert.rejects(toggleLike('  '), /Workout id is required/);
  assert.deepEqual(authorizations, ['auth']);
});
