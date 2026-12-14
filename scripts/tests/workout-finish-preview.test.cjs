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

  const preview = prepareWorkoutFinish(exercises);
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

test('the preview checks the sets selected for saving and keeps the original draft', () => {
  const { prepareWorkoutFinish } = load('app/src/utils/workoutFinishPreview.ts');
  const first = { set_number: 100, completed: true, weightInput: '20', repsInput: '8', side: 'left' };
  const last = { ...first, set_number: 101, completed: false };
  const exercise = { id: 'press', name: 'Press' };
  const blocks = [{ exercise, sets: [first, last] }];
  const included = prepareWorkoutFinish(blocks);
  assert.equal(included.canSave, false);
  assert.equal(included.setConflict, exercise);
  assert.equal(last.set_number, 101);
  assert.equal(last.completed, false);
});

test('same set numbers are valid for different sides or exercises', () => {
  const { prepareWorkoutFinish } = load('app/src/utils/workoutFinishPreview.ts');
  const left = { set_number: 1, completed: true, side: 'left' };
  const right = { ...left, side: 'right' };
  const block = { exercise: { id: 'press', name: 'Press' }, sets: [left, right] };
  assert.equal(prepareWorkoutFinish([block, { exercise: { id: 'row', name: 'Row' }, sets: [left] }]).canSave, true);
  assert.equal(prepareWorkoutFinish([{ ...block, sets: [left, left] }]).canSave, false);
});
