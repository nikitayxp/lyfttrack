const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

test('rest runs to its deadline, can be skipped, and starts again from the displayed preset', async t => {
  let now = 10_000;
  let deadline = null;
  let preset = 90;
  const calls = [];
  const intervals = new Set();
  const load = createSourceLoader({
    'react-native': {
      Pressable: 'Pressable',
      StyleSheet: { create: rules => rules },
      Text: 'Text',
      View: 'View',
    },
    'react-i18next': { useTranslation: () => ({
      t: (key, values) => values?.time ? `${key} ${values.time}` : key,
    }) },
    '@/context/WorkoutContext': { useWorkoutContext: () => ({
      restDeadlineMs: deadline,
      restPresetSeconds: preset,
      startRest(seconds) { calls.push(seconds); deadline = now + seconds * 1000; },
      skipRest() { calls.push('skip'); deadline = null; },
    }) },
  }, {
    Date: class extends Date { static now() { return now; } },
    setInterval: callback => (intervals.add(callback), callback),
    clearInterval: callback => intervals.delete(callback),
  });
  const { WorkoutRestTimer } = load('app/src/components/workout/WorkoutRestTimer.tsx');
  let tree;
  const render = () => React.createElement(WorkoutRestTimer);
  await act(async () => { tree = create(render()); });
  t.after(async () => { await act(async () => tree.unmount()); });

  const action = () => tree.root.findByType('Pressable');
  const texts = () => tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(texts().includes('workout.startRest 01:30'));
  await act(async () => { action().props.onPress(); tree.update(render()); });
  assert.deepEqual(calls, [90]);
  assert.ok(texts().includes('01:30'));

  now += 24_001;
  await act(async () => { for (const callback of intervals) callback(); });
  assert.ok(texts().includes('01:06'));
  await act(async () => { action().props.onPress(); tree.update(render()); });
  assert.deepEqual(calls, [90, 'skip']);
  assert.equal(intervals.size, 0);

  preset = 45;
  await act(async () => tree.update(render()));
  assert.ok(texts().includes('workout.startRest 00:45'));
  await act(async () => { action().props.onPress(); tree.update(render()); });
  assert.equal(calls.at(-1), 45);
  await act(async () => { action().props.onPress(); tree.update(render()); });

  deadline = now + 15_000;
  await act(async () => tree.update(render()));
  now += 18_000;
  await act(async () => { for (const callback of intervals) callback(); });
  assert.ok(texts().includes('workout.restComplete'));
  assert.equal(intervals.size, 0);
});
