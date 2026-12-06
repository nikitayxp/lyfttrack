const assert = require('node:assert/strict');
const { test } = require('node:test');
const loadSource = require('./load-source.cjs');

test('card projection groups unordered bilingual sets and preserves social counts', () => {
  const { composeWorkoutCards } = loadSource()('app/src/services/workoutCardReadModel.ts');
  const workouts = [
    { id: 'one', user_id: 'owner', name: 'Training', workout_likes: [{ count: 4 }], workout_comments: [{ count: 19 }] },
    { id: 'two', user_id: 'other', name: 'Empty', workout_likes: null },
  ];
  const exercise = { id: 'bench', name: 'Bench Press', name_en: 'Bench Press', name_pt: 'Supino' };
  const sets = [
    { id: 'later', workout_id: 'one', exercise_id: 'bench', set_number: 2, weight: 30.25, reps: 8, set_type: 'working', exercises: [exercise] },
    { id: 'warmup', workout_id: 'one', exercise_id: 'bench', set_number: 1, weight: 10, reps: 5, set_type: 'warmup', exercises: exercise },
  ];
  const author = { id: 'owner', username: 'owner' };
  const [first, second] = composeWorkoutCards(workouts, sets, new Map([['owner', author]]), new Set(['one']));
  assert.equal(first.profile, author);
  assert.equal(first.totalVolume, 292);
  assert.equal(first.totalSets, 2);
  assert.equal(first.workingSets, 1);
  assert.equal(first.prCount, null);
  assert.equal(first.likes_count, 4);
  assert.equal(first.comments_count, 19);
  assert.equal(first.has_liked, true);
  assert.equal(first.exerciseNames.length, 1);
  assert.equal(first.exerciseGroups[0].name_pt, 'Supino');
  assert.deepEqual(Array.from(first.exerciseGroups[0].sets, set => set.id), ['warmup', 'later']);
  assert.equal(second.profile, null);
  assert.equal(second.totalSets, 0);
  assert.equal(second.comments_count, 0);
  assert.equal(second.has_liked, false);
  assert.equal(Object.hasOwn(second, 'latest_comment'), false);
  assert.equal(sets[0].id, 'later');
});
