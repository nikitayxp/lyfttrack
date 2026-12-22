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

test('the preview flags a filled field that would be saved with a different value', () => {
  const { prepareWorkoutFinish } = load('app/src/utils/workoutFinishPreview.ts');
  const exercise = { id: 'bench', name: 'Bench Press' };
  const valid = { set_number: 1, weightInput: '30,25', weight: 30.25, repsInput: '8', reps: 8, rirInput: '', rir: null, completed: true };
  for (const [field, input, value, limit] of [
    ['weight', '1050', 1000, 1000],
    ['weight', '1001', 1001, 1000],
    ['weight', '.', null, 1000],
    ['reps', '1001', 1000, 1000],
    ['rir', '11', 10, 10],
  ]) {
    const set = { ...valid, set_number: 2, [field + 'Input']: input, [field]: value };
    const preview = prepareWorkoutFinish([{ exercise, sets: [valid, set] }]);
    assert.equal(preview.inputConflict?.exercise.id, exercise.id);
    assert.equal(preview.inputConflict.setNumber, 2);
    assert.equal(preview.inputConflict.field, field);
    assert.equal(preview.inputConflict.limit, limit);
    assert.equal(set[field + 'Input'], input);
  }
  const limits = { ...valid, set_number: 2, weightInput: '1000', weight: 1000, repsInput: '1000', reps: 1000, rirInput: '10', rir: 10 };
  assert.equal(prepareWorkoutFinish([{ exercise, sets: [valid, limits] }]).inputConflict, null);
});
