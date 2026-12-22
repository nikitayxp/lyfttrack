const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

const { WorkoutDetailSets } = loadSource({
  'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: value => value } },
  '@expo/vector-icons': { Ionicons: 'Icon' },
  'react-i18next': { useTranslation: () => ({ t: key => key }) },
  '@/constants/Styles': { Radius: {} },
  '@/constants/theme': { Colors: { dark: {} } },
})('app/src/components/workout/WorkoutDetailSets.tsx');

async function render(t, { notes, isOwnWorkout = true, sets = [] }) {
  let screen;
  await act(async () => {
    screen = create(React.createElement(WorkoutDetailSets, {
      notes,
      isOwnWorkout,
      rows: sets,
    }));
  });
  t.after(() => act(() => screen.unmount()));
  return screen.root;
}

test('exercise notes keep line breaks on my saved workout', async t => {
  const notes = 'Pause < 60 s\nLoad > 20 kg';
  const root = await render(t, { notes });
  assert.equal(root.findAllByProps({ children: notes }).length, 1);
});

test('other workouts and blank notes do not show an exercise note', async t => {
  const shared = await render(t, { isOwnWorkout: false, notes: 'Private cue' });
  assert.equal(shared.findAllByProps({ children: 'Private cue' }).length, 0);
  const empty = await render(t, { notes: '   ' });
  assert.equal(empty.findAllByProps({ children: '   ' }).length, 0);
});

test('each side stays with its weight, record and set type when set numbers match', async t => {
  const root = await render(t, { sets: [
    { id: 'left', side: 'left', number: 1, type: 'Warm-up', weight: '15', reps: '8', rir: '—', isRecord: false },
    { id: 'right', side: 'right', number: 1, type: 'Work', weight: '20', reps: '9', rir: '2', isRecord: true },
    { id: 'both', side: 'both', number: 2, type: 'Drop', weight: '10', reps: '6', rir: '1', isRecord: false },
  ] });
  const [, left, right, both] = root.children;
  const labels = row => row.findAllByType('Text').flatMap(node => node.children);
  assert.ok(labels(left).includes('workoutDetails.leftSide'));
  assert.ok(labels(left).includes('15'));
  assert.ok(labels(left).includes('—'));
  assert.ok(labels(right).includes('workoutDetails.rightSide'));
  assert.ok(labels(right).includes('20'));
  assert.equal(right.findByType('Icon').props.name, 'trophy');
  assert.ok(labels(both).includes('Drop'));
  assert.ok(!labels(both).some(label => label.endsWith('Side')));
});
