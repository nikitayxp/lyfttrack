const assert = require('node:assert/strict');
const { test } = require('node:test');
const createSourceLoader = require('./load-source.cjs');

const load = createSourceLoader({
  'expo-haptics': {},
  'react-native': { Platform: { OS: 'web' } },
  '@react-native-async-storage/async-storage': {},
  '@/services/supabase': {},
  '@/services/authUserService': {},
  '@/services/workoutReadModels': {},
});

test('the finish preview counts exactly the sets that will be saved', () => {
  const { prepareWorkoutFinish } = load('app/src/utils/workoutFinishPreview.ts');
  const { toCompletedSetDrafts } = load('app/src/services/workoutSetPreparation.ts');
  const empty = { set_number: 1, weight: null, reps: null, rir: null, weightInput: '', repsInput: '', completed: false, set_type: 'normal', side: 'both' };
  const sets = [
    { ...empty, weight: 30.25, reps: 8, weightInput: '30.25', repsInput: '8' },
    { ...empty, set_number: 2, weight: 10, reps: 5, completed: true, set_type: 'warmup' },
    { ...empty, set_number: 3 },
  ];
  const exercises = [
    { exercise: { id: 'bench', name: 'Bench Press', name_pt: 'Supino' }, sets, notes: '  Slow descent  ' },
    { exercise: { id: 'row', name: 'Row' }, sets: [empty] },
  ];

  const preview = prepareWorkoutFinish(exercises, true);
  const saved = toCompletedSetDrafts(preview.setDrafts);
  assert.equal(preview.setCount, saved.length);
  assert.equal(preview.setCount, 2);
  assert.equal(preview.totalVolume, 292);
  assert.equal(preview.exerciseNames.length, 1);
  assert.equal(preview.exerciseNames[0].name_pt, 'Supino');
  assert.equal(preview.notesByExerciseId.bench, 'Slow descent');
  assert.equal(saved[0].weight, 30.25);
  assert.equal(saved[0].reps, 8);
  assert.equal(saved[1].setType, 'warmup');
  assert.equal(sets[0].completed, false);
  assert.equal(prepareWorkoutFinish([]).setCount, 0);
});

test('including unchecked entries is an explicit choice and never changes the draft', () => {
  const { prepareWorkoutFinish } = load('app/src/utils/workoutFinishPreview.ts');
  const filled = { set_number: 1, weight: 20, reps: 12, weightInput: '20', repsInput: '12', completed: false };
  const blank = { set_number: 2, weightInput: ' ', repsInput: '', rirInput: '2', completed: false };
  const exercises = [
    { exercise: { id: 'a', name: 'Bench' }, sets: [{ ...filled, completed: true }] },
    { exercise: { id: 'b', name: 'Row' }, sets: [filled, blank], notes: 'Slow' },
  ];
  const pending = prepareWorkoutFinish(exercises);
  assert.equal(pending.uncheckedCount, 1);
  assert.equal(pending.canSave, false);
  const checked = prepareWorkoutFinish(exercises, false);
  assert.equal(checked.canSave, true);
  assert.equal(checked.setCount, 1);
  assert.equal(checked.totalVolume, 240);
  assert.equal(checked.exerciseNames.length, 1);
  assert.equal(checked.setDrafts[1].completed, false);
  const all = prepareWorkoutFinish(exercises, true);
  assert.equal(all.canSave, true);
  assert.equal(all.totalVolume, 480);
  assert.equal(all.exerciseNames.length, 2);
  assert.equal(all.notesByExerciseId.b, 'Slow');
  assert.equal(all.setDrafts[2].completed, false);
  assert.equal(filled.completed, false);
  assert.equal(prepareWorkoutFinish([exercises[1]], false).canSave, false);
  assert.equal(prepareWorkoutFinish([exercises[0]]).canSave, true);
  assert.equal(prepareWorkoutFinish([]).canSave, false);
});
