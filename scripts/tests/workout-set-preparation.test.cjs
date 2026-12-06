const assert = require('node:assert/strict');
const { test } = require('node:test');
const loadSource = require('./load-source.cjs');

const load = loadSource();
const entry = 'app/src/services/workoutSetPreparation.ts';

test('set preparation shares the persisted precision, bounds and side defaults', () => {
  const { buildSetInsertRow, calculateSetVolume, normalizeWorkoutSetNumbers } = load(entry);
  const draft = { exerciseId: ' press ', setNumber: 101, weight: 30.256, reps: 8.8, rir: 12, setType: 'warmup', side: 'left' };
  const expected = { setNumber: 100, weight: 30.26, reps: 8, rir: 10 };
  assert.deepEqual({ ...normalizeWorkoutSetNumbers(draft) }, expected);
  const saved = buildSetInsertRow('workout', draft);
  assert.equal(saved.exercise_id, 'press');
  assert.equal(saved.set_number, expected.setNumber);
  assert.equal(saved.weight, expected.weight);
  assert.equal(saved.reps, expected.reps);
  assert.equal(saved.rir, expected.rir);
  assert.equal(saved.set_type, 'warmup');
  assert.equal(saved.side, 'left');
  assert.equal(calculateSetVolume([draft]), Math.round(saved.weight * saved.reps));
  assert.equal(buildSetInsertRow('workout', { ...draft, exerciseId: null }), null);
  const incomplete = buildSetInsertRow('workout', { exerciseId: 'press', setNumber: 2, weight: null, reps: null, side: 'right' });
  assert.equal(incomplete.weight, null);
  assert.equal(incomplete.reps, null);
  assert.equal(incomplete.side, 'right');
  assert.equal(calculateSetVolume([{ exerciseId: 'press', setNumber: 2, weight: incomplete.weight, reps: incomplete.reps }, draft]), 242);
});
