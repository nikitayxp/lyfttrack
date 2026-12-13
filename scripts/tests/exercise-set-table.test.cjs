const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

async function mountTables(t) {
  const inputs = [];
  const notes = [];
  const load = createSourceLoader({
    'react-native': {
      Platform: { select: values => values.default },
      StyleSheet: { create: styles => styles, hairlineWidth: 1 },
      Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput',
      TouchableOpacity: 'TouchableOpacity', View: 'View',
    },
    'react-native-reanimated': {},
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    '@/context/ToastContext': { useAppToast: () => ({}) },
    '@/context/WorkoutContext': { useWorkoutContext: () => ({
      updateSetInput: (...args) => inputs.push(args),
      updateExerciseNotes: (...args) => notes.push(args),
    }) },
  });
  const { ExerciseSetTable } = load('app/src/components/workout/ExerciseSetTable.tsx');
  const tables = ['bench', 'row'].map(id => React.createElement(ExerciseSetTable, {
    key: id,
    exercise: {
      id, notes: id,
      sets: [1, 2].map(number => ({ id: id + number, set_number: number, set_type: 'normal', side: 'both' })),
    },
    previousSets: [
      { setNumber: 2, weight: 30.25, reps: 8, rir: 0 },
      { setNumber: 1, weight: 20, reps: 12, rir: null },
    ],
    recordSetIds: new Set(),
  }));
  let tree;
  await act(async () => { tree = create(tables); });
  t.after(() => act(() => tree.unmount()));
  const [bench, row] = tree.root.findAllByType(ExerciseSetTable);
  return { bench, row, inputs, notes };
}

for (const width of [255, 330]) {
  test('one tap copies the matching previous set at width ' + width, async t => {
    const { row, inputs } = await mountTables(t);
    const header = row.find(node => node.type === 'View' && !!node.props.onLayout);
    await act(async () => { header.props.onLayout({ nativeEvent: { layout: { width } } }); });
    const copy = row.findAllByProps({ accessibilityLabel: 'workout.fillFromPrevious' });
    assert.equal(copy.length, 2);
    copy[1].props.onPress();
    assert.deepEqual(inputs, [
      ['row', 'row2', 'weightInput', '30.25'],
      ['row', 'row2', 'repsInput', '8'],
      ['row', 'row2', 'rirInput', '0'],
    ]);
  });
}

test('exercise notes and the side controls belong to their own card', async t => {
  const { bench, row, notes } = await mountTables(t);
  bench.findByProps({ accessibilityLabel: 'accessibility.exerciseNotes' }).props.onChangeText('Pause');
  row.findByProps({ accessibilityLabel: 'accessibility.exerciseNotes' }).props.onChangeText('Slow');
  assert.deepEqual(notes, [['bench', 'Pause'], ['row', 'Slow']]);
  const toggle = bench.find(node => node.props['aria-expanded'] === false);
  await act(async () => { toggle.props.onPress(); });
  assert.equal(bench.findAllByProps({ accessibilityRole: 'radiogroup' }).length, 2);
  assert.equal(row.findAllByProps({ accessibilityRole: 'radiogroup' }).length, 0);
});
