const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

async function mount(t, options) {
  const calls = [];
  const applied = [];
  const templateIds = [];
  const fetch = (kind, id) => new Promise((resolve, reject) => calls.push({ kind, id, resolve, reject }));
  const load = loadSource({
    '@/services/templateService': { getTemplateById: id => fetch('template', id) },
    '@/services/workoutService': { getWorkoutDetails: id => fetch('copy', id) },
    '@/services/exerciseCatalogService': { getExercisesByIds: async ids => Array.from(ids, id => ({ id })) },
    '@/services/exerciseAdoptionService': {
      adoptForeignCustomExercises: async rows => new Map(rows.map(row => [row.id, row])),
      getCopiedExerciseNotes: (_id, _exercise, notes) => notes,
    },
    '@/hooks/useActiveWorkoutState': {
      createExerciseBlock: (exercise, rest) => ({ exercise, rest }),
      createExerciseBlockFromSets: (exercise, sets, options) => ({ exercise, sets, ...options }),
    },
  });
  const activeExercisesRef = { current: [] };
  const { useWorkoutPreload } = load('app/src/hooks/useWorkoutPreload.ts');
  let result;
  const onLoaded = (...args) => applied.push(args);
  const onTemplateSelected = id => templateIds.push(id);
  function Probe(props) {
    result = useWorkoutPreload({ activeExercisesRef, ...props, onLoaded, onTemplateSelected });
    return null;
  }
  let tree;
  await act(async () => { tree = create(React.createElement(Probe, options)); });
  t.after(() => act(async () => tree.unmount()));
  return {
    calls, applied, templateIds,
    get result() { return result; },
    async update(changes) {
      options = { ...options, ...changes };
      await act(async () => tree.update(React.createElement(Probe, options)));
    },
  };
}

test('copy takes precedence, preserves sets and rejects a late response after the source changes', async t => {
  const probe = await mount(t, { templateId: ' plan ', copyFromWorkoutId: ' old ' });
  assert.deepEqual(probe.calls.map(({kind,id}) => [kind,id]), [['copy','old']]);
  assert.equal(probe.result.canRetry, false);
  await probe.update({ copyFromWorkoutId: 'new' });
  assert.equal(probe.result.isLoading, true);
  await act(async () => probe.calls[0].resolve({ name: 'Old', exercises: [] }));
  assert.equal(probe.applied.length, 0);
  await act(async () => probe.calls[1].resolve({
    name: 'New', exercises: [{ exercise_id: 'bench', rest_time: 45, notes: 'note', sets: [
      { set_type: 'warmup', weight: 20, reps: 6, rir: 2, side: 'left' },
    ] }],
  }));
  assert.equal(probe.applied.length, 1);
  const [blocks, title] = probe.applied[0];
  assert.equal(title, 'New');
  assert.equal(blocks[0].defaultRestSeconds, 45);
  assert.equal(blocks[0].notes, 'note');
  assert.equal(blocks[0].sets[0].side, 'left');
  assert.equal(probe.result.isLoading, false);
});

test('waits for draft recovery and keeps the recovered session even when the URL names a template', async t => {
  const probe = await mount(t, { templateId: 'plan', isDraftRecoveryPending: true });
  assert.equal(probe.calls.length, 0);
  await probe.update({ isDraftRecoveryPending: false, didRestoreDraft: true });
  assert.equal(probe.calls.length, 0);
  assert.equal(probe.applied.length, 0);
  assert.equal(probe.result.isLoading, false);
  assert.equal(probe.result.blocked, true);
  await probe.update({ enabled: false, didRestoreDraft: false });
  assert.equal(probe.calls.length, 0);
});

test('handles permission failure and retries only a failed template', async t => {
  const probe = await mount(t, { templateId: 'plan' });
  await act(async () => probe.calls[0].reject(new Error('Forbidden')));
  assert.equal(probe.result.error, 'Forbidden');
  assert.equal(probe.result.canRetry, true);
  await act(async () => { probe.result.retry(); });
  assert.equal(probe.result.error, null);
  await act(async () => probe.calls[1].resolve({ name: 'Plan', exercises: [{ exercise: { id: 'bench' }, rest_seconds: 45 }] }));
  assert.equal(probe.applied.length, 1);
  assert.equal(probe.applied[0][0][0].rest, 45);
  assert.deepEqual(probe.templateIds, ['plan']);
  await probe.update({ copyFromWorkoutId: 'private' });
  await act(async () => probe.calls[2].reject(new Error('Workout unavailable')));
  assert.equal(probe.result.error, 'Workout unavailable');
  assert.equal(probe.result.canRetry, false);
});

for (const source of [{ templateId: 'plan' }, { copyFromWorkoutId: 'other' }]) {
  const name = Object.keys(source)[0];
  test(name + ' cannot replace a minimized workout or its template', async t => {
    const activeExercisesRef = { current: [{ notes: 'Pause' }] };
    const probe = await mount(t, { ...source, activeExercisesRef });
    assert.equal(probe.calls.length, 0);
    assert.deepEqual(probe.templateIds, []);
    assert.equal(probe.result.blocked, true);
    assert.equal(probe.result.isLoading, false);
    await act(async () => probe.result.dismissNotice());
    assert.equal(probe.result.blocked, false);
    assert.equal(probe.calls.length, 0);
  });

  test(name + ' ignores a late result if a workout has started', async t => {
    const activeExercisesRef = { current: [] };
    const probe = await mount(t, { ...source, activeExercisesRef });
    activeExercisesRef.current = [{ notes: 'Pause' }];
    await act(async () => probe.calls[0].resolve({ name: 'Other', exercises: [] }));
    assert.equal(probe.applied.length, 0);
    assert.deepEqual(probe.templateIds, []);
    assert.equal(probe.result.blocked, true);
    assert.equal(probe.result.isLoading, false);
  });
}
