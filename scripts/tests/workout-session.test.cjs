const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

const exercise = id => ({
  id: `block-${id}`,
  exercise: { id, name: id },
  defaultRestSeconds: 90,
  sets: [],
  notes: `notes-${id}`,
});

async function setup(t, options = {}) {
  const values = options.values ?? new Map(options.initialValues);
  let appStateListener;
  let context;
  let elapsedSeconds;
  const load = createSourceLoader({
    'react-native': {
      Platform: { OS: options.platform ?? 'ios' },
      AppState: { currentState: 'active', addEventListener: (_event, callback) => {
        appStateListener = callback;
        return { remove() {} };
      } },
      Animated: { Value: class { setValue() {} stopAnimation() {} }, timing() {}, sequence: () => ({ start() {} }) },
      Vibration: { vibrate() {} },
    },
    'expo-haptics': { impactAsync: async () => {}, ImpactFeedbackStyle: { Light: 'light' } },
    'expo-keep-awake': { activateKeepAwakeAsync: async () => {}, deactivateKeepAwake: async () => {} },
    '@react-native-async-storage/async-storage': {
      getItem: async key => values.get(key) ?? null,
      setItem: async (key, value) => {
        await options.beforeWrite?.(key, value);
        values.set(key, value);
      },
      removeItem: async key => { values.delete(key); },
    },
    '@/services/exerciseReferences': { getPreviousExercisePerformance: options.getPerformance ?? (async () => []) },
  }, { Date: options.Date ?? Date, window: options.window, document: options.document });
  const { WorkoutProvider, useWorkoutContext, useWorkoutElapsedSeconds } = load('app/src/context/WorkoutContext.tsx');
  const storage = load('app/src/services/offlineSyncService.ts');
  function Consumer() {
    context = useWorkoutContext();
    React.useEffect(() => { options.onMount?.(context.currentUserId); }, []);
    options.onRender?.();
    return null;
  }
  function TimerConsumer() {
    elapsedSeconds = useWorkoutElapsedSeconds();
    return null;
  }
  const renderWorkout = currentUserId => React.createElement(WorkoutProvider, { currentUserId }, React.createElement(Consumer), React.createElement(TimerConsumer));
  let tree;
  await act(async () => { tree = create(renderWorkout('A')); });
  t.after(async () => { await act(async () => tree.unmount()); });
  return {
    get current() { return { ...context, elapsedSeconds }; },
    storage,
    values,
    changeUser: id => act(async () => tree.update(renderWorkout(id))),
    background: () => act(async () => appStateListener('background')),
    run: fn => act(async () => fn(context)),
  };
}

test('a resolved account mounts workout consumers only once on startup', async t => {
  const mountedAccounts = [];
  await setup(t, { onMount: id => mountedAccounts.push(id) });
  assert.deepEqual(mountedAccounts, ['A']);
});

test('workout data consumers are not rendered by each clock tick', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = Date.UTC(2026, 9, 19, 12);
  let renders = 0;
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const app = await setup(t, { Date: Clock, onRender: () => { renders += 1; } });
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  const before = renders;
  now += 2000;
  await act(async () => t.mock.timers.tick(2000));
  assert.equal(app.current.elapsedSeconds, 2);
  assert.equal(renders, before, 'the clock notified a data-only consumer');
});

test('discarding a paused workout resets pause and its saved elapsed value', async t => {
  const app = await setup(t);
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await app.run(c => c.toggleTimerPause());
  assert.equal(app.current.isTimerPaused, true);
  await app.run(c => c.clearExercises());
  await app.run(c => c.setActiveExercisesWithRef([exercise('new')]));
  assert.equal(app.current.isTimerPaused, false);
  assert.equal(app.current.elapsedSeconds, 0);
});

test('completing a set starts rest at its prescribed duration and skipping keeps the set completed', async t => {
  let now = Date.UTC(2026, 10, 19, 12);
  class Clock extends Date {
    static now() { return now; }
  }
  const app = await setup(t, { Date: Clock });
  await app.run(c => c.setActiveExercisesWithRef([{ ...exercise('A'), defaultRestSeconds: 45 }]));
  const block = app.current.activeExercises[0];
  await app.run(c => c.addSet(block.id));
  const set = app.current.activeExercises[0].sets[0];
  await app.run(c => c.handleSetCompletionToggle(block.id, set.id));
  assert.equal(app.current.restDeadlineMs, now + 45_000);
  now += 3000;
  await app.run(c => c.skipRest());
  assert.equal(app.current.restDeadlineMs, null);
  assert.equal(app.current.activeExercises[0].sets[0].completed, true);
  await app.run(c => c.handleSetCompletionToggle(block.id, set.id));
  assert.equal(app.current.restDeadlineMs, null);
  await app.run(c => c.handleSetCompletionToggle(block.id, set.id));
  assert.equal(app.current.restDeadlineMs, now + 45_000);
});

test('rest with a zero prescription is skipped and manual rest cannot cross accounts or discard', async t => {
  const app = await setup(t);
  await app.run(c => c.setActiveExercisesWithRef([{ ...exercise('A'), defaultRestSeconds: 0 }]));
  const block = app.current.activeExercises[0];
  await app.run(c => c.addSet(block.id));
  await app.run(c => c.handleSetCompletionToggle(block.id, app.current.activeExercises[0].sets[0].id));
  assert.equal(app.current.restDeadlineMs, null);
  await app.run(c => c.startRest(90));
  assert.ok(app.current.restDeadlineMs > Date.now());
  await app.changeUser('B');
  assert.equal(app.current.restDeadlineMs, null);
  await app.changeUser('A');
  assert.equal(app.current.restDeadlineMs, null);
  await app.run(c => c.startRest(90));
  await app.run(c => c.clearExercises());
  assert.equal(app.current.restDeadlineMs, null);
});

test('changing accounts clears live data and preserves the previous account draft before debounce', async t => {
  const app = await setup(t);
  await app.run(c => { c.setWorkoutName('Workout A'); c.setActiveExercisesWithRef([exercise('A')]); });
  await app.changeUser(null);
  await app.changeUser('B');
  assert.equal(app.current.currentUserId, 'B');
  assert.equal(app.current.activeExercises.length, 0);
  assert.equal(app.current.workoutName, null);
  const previous = await app.storage.loadWorkoutDraft('A');
  assert.equal(previous?.exercises[0]?.notes, 'notes-A');
  assert.equal(await app.storage.loadWorkoutDraft('B'), null);
  await app.changeUser('A');
  assert.equal(app.current.activeExercises[0]?.notes, 'notes-A');
  assert.equal(app.current.workoutName, 'Workout A');
  assert.equal(app.current.didRestoreDraft, true);
});

test('token refresh for the same account retains the active session', async t => {
  const app = await setup(t);
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  const startedAt = app.current.clock.startedAtMs;
  await app.changeUser('A');
  assert.equal(app.current.activeExercises[0]?.exercise.id, 'A');
  assert.equal(app.current.clock.startedAtMs, startedAt);
});

test('save identity survives pause, resume and restoring the same account draft', async t => {
  let now = Date.UTC(2026, 9, 18, 12);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const app = await setup(t, { Date: Clock });
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  const sessionStart = app.current.clock.sessionStartedAtMs;
  assert.equal(typeof sessionStart, 'number');
  const timerStart = app.current.clock.startedAtMs;
  await app.run(c => c.toggleTimerPause());
  now += 60_000;
  await app.run(c => c.toggleTimerPause());
  assert.notEqual(app.current.clock.startedAtMs, timerStart);
  assert.equal(app.current.clock.sessionStartedAtMs, sessionStart);
  await app.changeUser('B');
  const saved = await app.storage.loadWorkoutDraft('A');
  assert.equal(saved.sessionStartTime, new Date(sessionStart).toISOString());
  await app.changeUser('A');
  assert.equal(app.current.clock.sessionStartedAtMs, sessionStart);
});

test('restoring a paused workout retains ten seconds and the original save identity', async t => {
  let now = Date.UTC(2026, 9, 18, 12);
  class Clock extends Date {
    static now() { return now; }
  }
  const app = await setup(t, { Date: Clock });
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  const started = now;
  now += 10_000;
  await app.run(c => c.toggleTimerPause());
  now += 120_000;
  await app.changeUser('B');
  await app.changeUser('A');
  assert.equal(app.current.isTimerPaused, true);
  assert.equal(app.current.elapsedSeconds, 10);
  const times = app.current.getWorkoutSaveTimes();
  assert.equal(Date.parse(times.sessionStartTime), started);
  assert.equal(Date.parse(times.endTime) - Date.parse(times.startTime), 10_000);
});

test('an exercise request started by another account cannot add to the new workout', async t => {
  let resolvePerformance;
  const app = await setup(t, { getPerformance: () => new Promise(resolve => { resolvePerformance = resolve; }) });
  await app.run(c => c.addExercise({ id: 'A', name: 'Private A' }));
  await app.changeUser('B');
  await app.run(() => resolvePerformance([]));
  assert.equal(app.current.activeExercises.length, 0);
  assert.equal(await app.storage.loadWorkoutDraft('B'), null);
});

test('a cleared completed draft is not recreated when the account changes', async t => {
  const app = await setup(t);
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await app.run(c => c.clearDraft());
  await app.changeUser('B');
  assert.equal(await app.storage.loadWorkoutDraft('A'), null);
});

test('saving suppresses background drafts but a new session can persist again', async t => {
  let now = Date.UTC(2026, 10, 2, 12);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const app = await setup(t, { Date: Clock });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  await app.background();
  assert.ok(await app.storage.loadWorkoutDraft('A'));
  await app.run(c => c.clearDraft());
  await app.background();
  assert.equal(await app.storage.loadWorkoutDraft('A'), null);
  await app.run(c => c.clearExercises());
  now += 1000;
  await app.run(c => c.addExercise({ id: 'squat', name: 'Squat' }));
  await app.background();
  const nextDraft = await app.storage.loadWorkoutDraft('A');
  assert.equal(nextDraft?.exercises[0]?.exerciseId, 'squat');
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const pastSets = [{ setType: 'warmup' }, { setType: 'normal' }, { setType: 'drop' }];
const types = block => Array.from(block.sets, set => set.set_type);

test('history after saving cannot recreate the completed workout draft', async t => {
  const history = deferred();
  const app = await setup(t, { getPerformance: () => history.promise });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  const block = app.current.activeExercises[0];
  await app.run(c => c.clearDraft());
  assert.equal(await app.storage.loadWorkoutDraft('A'), null);
  await app.run(() => history.resolve(pastSets));
  await app.background();
  assert.equal(await app.storage.loadWorkoutDraft('A'), null, 'late history recreated a saved workout');
  assert.equal(app.current.activeExercises[0], block, 'the summary must keep its exercise snapshot');
});

test('focusing a blank set protects its row from a shorter pending history', async t => {
  const history = deferred();
  const app = await setup(t, { getPerformance: () => history.promise });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  const block = app.current.activeExercises[0];
  const focusedSet = block.sets[1];
  await app.run(c => c.markExerciseInteracted?.(block.id));
  assert.equal(app.current.activeExercises[0], block, 'focus alone should not edit or persist the workout');
  await app.run(() => history.resolve([{ setType: 'failure' }]));
  assert.equal(app.current.activeExercises[0].sets[1], focusedSet, 'history removed the focused row');
  assert.deepEqual(types(app.current.activeExercises[0]), ['warmup', 'normal']);
});

test('history queued in the save batch cannot persist a completed session', async t => {
  const history = deferred();
  const app = await setup(t, { getPerformance: () => history.promise });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  await app.run(async c => {
    history.resolve(pastSets);
    await Promise.resolve();
    await c.clearDraft();
  });
  await app.background();
  assert.equal(await app.storage.loadWorkoutDraft('A'), null, 'batched history recreated a completed session');
  // Background persistence must also stay disabled while the summary is open.
  await app.run(c => c.setWorkoutName('Completed workout summary'));
  await app.background();
  assert.equal(await app.storage.loadWorkoutDraft('A'), null);
});

test('an added exercise shows up before its history and only takes the past set types', async t => {
  const history = deferred();
  let requests = 0;
  const app = await setup(t, { getPerformance: () => { requests += 1; return history.promise; } });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  assert.equal(app.current.activeExercises.length, 1, 'exercise waited for history before appearing');
  const initial = app.current.activeExercises[0];
  assert.deepEqual(types(initial), ['warmup', 'normal']);
  assert.equal(app.current.hasActiveWorkout, true);
  await app.run(() => history.resolve(pastSets.map(set => ({ ...set, weight: 100, reps: 12, rir: 2 }))));
  const seeded = app.current.activeExercises[0];
  assert.equal(seeded.id, initial.id);
  assert.equal(seeded.sets[0].id, initial.sets[0].id);
  assert.deepEqual(types(seeded), ['warmup', 'normal', 'drop']);
  assert.ok(seeded.sets.every(set => set.weightInput === '' && set.repsInput === '' && set.rirInput === '' && !set.completed));
  assert.equal(requests, 1);
});

for (const [name, edit] of [
  ['input', (c, block) => c.updateSetInput(block.id, block.sets[0].id, 'weightInput', '32.5')],
  ['set type', (c, block) => c.updateSetType(block.id, block.sets[0].id, 'failure')],
  ['set side', (c, block) => c.updateSetSide(block.id, block.sets[0].id, 'left')],
  ['added set', (c, block) => c.addSet(block.id)],
  ['removed set', (c, block) => c.removeSet(block.id, block.sets[0].id)],
  ['notes', (c, block) => c.updateExerciseNotes(block.id, 'Changed notes')],
  ['completed set', (c, block) => c.handleSetCompletionToggle(block.id, block.sets[0].id, { weightInput: '50', repsInput: '10' })],
]) {
  test(`late history keeps ${name} edits`, async t => {
    const history = deferred();
    const app = await setup(t, { getPerformance: () => history.promise });
    await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
    assert.equal(app.current.activeExercises.length, 1);
    await app.run(c => edit(c, c.activeExercises[0]));
    const edited = app.current.activeExercises[0];
    await app.run(() => history.resolve(pastSets));
    assert.equal(app.current.activeExercises[0], edited, 'history replaced a block the user edited');
  });
}

test('late history follows its block after reordering', async t => {
  const history = deferred();
  const app = await setup(t, { getPerformance: () => history.promise });
  await app.run(c => c.setActiveExercisesWithRef([exercise('other')]));
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  const id = app.current.activeExercises[1]?.id;
  assert.ok(id);
  await app.run(c => c.moveExercise(1, 'up'));
  await app.run(() => history.resolve(pastSets));
  assert.equal(app.current.activeExercises[0].id, id);
  assert.deepEqual(types(app.current.activeExercises[0]), ['warmup', 'normal', 'drop']);
  assert.deepEqual(app.current.activeExercises[1].sets, []);
});

for (const action of ['discard', 'remove']) {
  test(`${action} and add again ignores the old history response`, async t => {
    const oldHistory = deferred();
    const newHistory = deferred();
    let requests = 0;
    const app = await setup(t, { getPerformance: () => (++requests === 1 ? oldHistory.promise : newHistory.promise) });
    await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
    await app.run(c => action === 'discard' ? c.clearExercises() : c.removeExercise(0));
    await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
    const replacement = app.current.activeExercises[0];
    assert.ok(replacement);
    await app.run(() => oldHistory.resolve(pastSets));
    assert.equal(app.current.activeExercises.length, 1);
    assert.equal(app.current.activeExercises[0], replacement);
    await app.run(() => newHistory.resolve([{ setType: 'failure' }]));
    assert.deepEqual(types(app.current.activeExercises[0]), ['failure']);
  });
}

test('a failed history request leaves the blank exercise usable', async t => {
  const history = deferred();
  const app = await setup(t, { getPerformance: () => history.promise });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  const initial = app.current.activeExercises[0];
  assert.ok(initial);
  await app.run(() => history.reject(new Error('offline')));
  assert.equal(app.current.activeExercises.length, 1);
  assert.equal(app.current.activeExercises[0], initial);
});

test('resetting the session drops pending history even if the block stays', async t => {
  const history = deferred();
  const app = await setup(t, { getPerformance: () => history.promise });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  const block = app.current.activeExercises[0];
  assert.ok(block);
  await app.run(c => c.resetWorkoutSession());
  await app.run(() => history.resolve(pastSets));
  assert.equal(app.current.activeExercises[0], block);
});

test('history from before an account switch cannot touch the restored draft', async t => {
  const history = deferred();
  const app = await setup(t, { getPerformance: () => history.promise });
  await app.run(c => c.addExercise({ id: 'press', name: 'Press' }));
  await app.changeUser('B');
  await app.changeUser('A');
  const restored = app.current.activeExercises[0];
  assert.ok(restored);
  await app.run(() => history.resolve(pastSets));
  assert.equal(app.current.activeExercises[0], restored);
  assert.deepEqual(types(restored), ['warmup', 'normal']);
});

test('restoring an unnamed draft keeps its display name localizable', async t => {
  const app = await setup(t);
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await app.background();
  const draft = await app.storage.loadWorkoutDraft('A');
  assert.equal(draft.workoutName, undefined);
  await app.changeUser('B');
  await app.changeUser('A');
  assert.equal(app.current.didRestoreDraft, true);
  assert.equal(app.current.workoutName, null);
  assert.equal(app.current.activeExercises[0]?.exercise.id, 'A');
});

test('a completed workout cannot be restored after its in-flight draft write finishes', async t => {
  const write = deferred();
  const app = await setup(t, { beforeWrite: key => key.endsWith(':A') ? write.promise : undefined });
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await app.background();
  let clearing;
  await app.run(c => { clearing = c.clearDraft(); });
  await app.changeUser('B');
  await app.run(c => c.setActiveExercisesWithRef([exercise('B')]));
  await app.background();
  assert.equal((await app.storage.loadWorkoutDraft('B'))?.exercises[0]?.exerciseId, 'B');
  await act(async () => { write.resolve(); await clearing; });
  assert.equal(await app.storage.loadWorkoutDraft('A'), null);
  await app.changeUser('A');
  assert.equal(app.current.activeExercises.length, 0);
});

test('a legacy version-two draft restores omitted names and side without changing its storage key', async t => {
  const startTime = '2026-10-19T12:00:00.000Z';
  const olderDraft = { schemaVersion: 2, draftId: 'A:' + startTime, userId: 'A', startTime, savedAt: startTime, templateId: null, exercises: [{
    id: 'legacy-block', exerciseId: 'press', exerciseName: 'Press', muscle_group: null, equipment: null, defaultRestSeconds: 90,
    sets: [{ id: 'legacy-set', set_number: 1, set_type: 'warmup', weight: 20, reps: 8, rir: null, completed: true, weightInput: '20', repsInput: '8', rirInput: '' }],
  }] };
  const app = await setup(t, { initialValues: [['lyfttrack:workout_draft:A', JSON.stringify(olderDraft)]] });
  assert.equal(app.current.didRestoreDraft, true);
  assert.equal(app.current.clock.sessionStartedAtMs, Date.parse(startTime));
  assert.equal(app.current.activeExercises[0].exercise.name, 'Press');
  assert.equal(app.current.activeExercises[0].sets[0].side, 'both');
  assert.equal(app.current.activeExercises[0].sets[0].set_type, 'warmup');
});

test('pagehide writes the web mirror before the asynchronous copy completes', async t => {
  const write = deferred();
  const mirror = new Map();
  const { app, leave } = await openWorkoutTab(t, mirror, { beforeWrite: () => write.promise });
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  leave();
  assert.equal(JSON.parse(mirror.get('lyfttrack:workout_draft_sync:A')).exercises[0].exerciseId, 'A');
  assert.equal(app.values.has('lyfttrack:workout_draft:A'), false);
  let clearing;
  await app.run(c => { clearing = c.clearDraft(); });
  leave();
  assert.equal(mirror.size, 0);
  await act(async () => { write.resolve(); await clearing; });
  assert.equal(await app.storage.loadWorkoutDraft('A'), null);
});

test('a failed draft write can retry on background without a new edit', async t => {
  let attempts = 0;
  const app = await setup(t, {
    beforeWrite: () => {
      if (++attempts === 1) throw new Error('Storage unavailable');
    },
  });
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await app.background();
  assert.equal(await app.storage.loadWorkoutDraft('A'), null);
  await app.background();
  assert.equal((await app.storage.loadWorkoutDraft('A'))?.exercises[0].notes, 'notes-A');
});

test('a background event during a failed write retries only the pending edit', async t => {
  const write = deferred();
  let attempts = 0;
  const app = await setup(t, { beforeWrite: () => ++attempts === 1 ? write.promise : undefined });
  await app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await app.background();
  await app.background();
  await app.run(() => { write.reject(new Error('Storage unavailable')); });
  assert.equal((await app.storage.loadWorkoutDraft('A'))?.exercises[0].notes, 'notes-A');
  assert.equal(attempts, 2);
});

async function openWorkoutTab(t, values, options = {}) {
  const listeners = new Map();
  const target = {
    addEventListener: (event, listener) => listeners.set(event, listener),
    removeEventListener: event => listeners.delete(event),
  };
  const localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const app = await setup(t, { ...options, platform: 'web', values, window: { ...target, localStorage }, document: target });
  return { app, leave: () => listeners.get('pagehide')(), notify: () => listeners.get('storage')() };
}

test('leaving an idle tab preserves later edits made in another tab', async t => {
  const values = new Map();
  const first = await openWorkoutTab(t, values);
  await first.app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await first.app.background();
  const second = await openWorkoutTab(t, values);
  assert.equal(second.app.current.didRestoreDraft, true);
  await second.app.run(c => c.updateExerciseNotes('block-A', 'new note'));
  second.leave();
  await second.app.storage.loadWorkoutDraft('A');
  first.leave();
  assert.equal((await first.app.storage.loadWorkoutDraft('A')).exercises[0].notes, 'new note');
});

test('restoring an idle tab cannot recreate a draft cleared in another tab', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const values = new Map();
  const first = await openWorkoutTab(t, values);
  await first.app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await first.app.background();
  const second = await openWorkoutTab(t, values);
  assert.equal(second.app.current.didRestoreDraft, true);
  await first.app.run(c => c.clearDraft());
  t.mock.timers.tick(1000);
  assert.equal(await second.app.storage.loadWorkoutDraft('A'), null);
  await second.app.background();
  second.leave();
  await second.app.changeUser(null);
  assert.equal(await second.app.storage.loadWorkoutDraft('A'), null);
});

test('a stale edit and discard cannot replace the other tab before its storage event arrives', async t => {
  const values = new Map();
  const first = await openWorkoutTab(t, values);
  await first.app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await first.app.background();
  const second = await openWorkoutTab(t, values);
  await first.app.run(c => c.updateExerciseNotes('block-A', 'newer'));
  await first.app.background();
  await second.app.run(c => c.updateExerciseNotes('block-A', 'stale'));
  await second.app.background();
  assert.equal((await second.app.storage.loadWorkoutDraft('A')).exercises[0].notes, 'newer');
  assert.equal(second.app.current.draftConflict, 'changed');
  await second.app.run(c => c.clearDraft());
  assert.equal((await second.app.storage.loadWorkoutDraft('A')).exercises[0].notes, 'newer');
});

test('opening the latest workout cancels pending edits and restores the correct account', async t => {
  const values = new Map();
  const first = await openWorkoutTab(t, values);
  await first.app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await first.app.background();
  const second = await openWorkoutTab(t, values);
  await second.app.run(c => c.updateExerciseNotes('block-A', 'unsaved'));
  await first.app.run(c => c.updateExerciseNotes('block-A', 'latest'));
  await first.app.background();
  await second.app.run(() => second.notify());
  assert.equal(second.app.current.draftConflict, 'changed');
  assert.equal(second.app.current.activeExercises[0].notes, 'unsaved');
  await second.app.run(c => c.openLatestDraft());
  assert.equal(second.app.current.activeExercises[0].notes, 'latest');
  assert.equal(second.app.current.draftConflict, null);
  await second.app.run(c => c.updateExerciseNotes('block-A', 'resumed'));
  await second.app.background();
  assert.equal((await first.app.storage.loadWorkoutDraft('A')).exercises[0].notes, 'resumed');
  await first.app.changeUser('B');
  await first.app.run(() => first.notify());
  assert.equal(first.app.current.draftConflict, null);
  assert.equal(first.app.current.activeExercises.length, 0);
});

test('a removed workout stays cleared after opening the latest version', async t => {
  const values = new Map();
  const first = await openWorkoutTab(t, values);
  await first.app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await first.app.background();
  const second = await openWorkoutTab(t, values);
  await first.app.run(c => c.clearDraft());
  await second.app.run(() => second.notify());
  assert.equal(second.app.current.draftConflict, 'removed');
  await second.app.run(c => c.openLatestDraft());
  assert.equal(second.app.current.hasActiveWorkout, false);
  assert.equal(second.app.current.didRestoreDraft, false);
  assert.equal(second.app.current.clock, null);
  await second.app.background();
  assert.equal(await first.app.storage.loadWorkoutDraft('A'), null);
});

test('a late response for the old workout cannot clear the new session', async t => {
  const values = new Map();
  const first = await openWorkoutTab(t, values);
  await first.app.run(c => c.setActiveExercisesWithRef([exercise('A')]));
  await first.app.background();
  const finishOld = first.app.current.clearDraft;
  const second = await openWorkoutTab(t, values);
  await second.app.run(c => c.setActiveExercisesWithRef([exercise('B')]));
  await second.app.background();
  await first.app.run(() => first.notify());
  await first.app.run(c => c.openLatestDraft());
  await first.app.run(() => finishOld());
  assert.equal((await second.app.storage.loadWorkoutDraft('A'))?.exercises[0].exerciseId, 'B');
});

test('a malformed newer draft falls back to a valid older web mirror', async t => {
  const startTime = '2026-10-19T12:00:00.000Z';
  const workout = { schemaVersion: 2, draftId: 'A:' + startTime, userId: 'A', startTime, savedAt: startTime, templateId: null };
  const mirror = JSON.stringify({ ...workout, exercises: [{ id: 'existing', exerciseId: 'press', exerciseName: 'Press', sets: [] }] });
  const malformed = JSON.stringify({ ...workout, savedAt: '2026-10-19T12:01:00.000Z', exercises: [{ sets: null }] });
  const app = await setup(t, {
    platform: 'web',
    window: { addEventListener() {}, removeEventListener() {}, localStorage: { getItem: () => mirror, setItem() {} } },
    document: { addEventListener() {}, removeEventListener() {} },
    initialValues: [['lyfttrack:workout_draft:A', malformed]],
  });
  assert.equal(app.current.isDraftRecoveryPending, false);
  assert.equal(app.current.activeExercises[0]?.exercise.name, 'Press');
});

test('a draft with an invalid timestamp falls back to a valid older web mirror', async t => {
  const startTime = '2026-10-19T12:00:00.000Z';
  const workout = { schemaVersion: 2, draftId: 'A:' + startTime, userId: 'A', startTime, savedAt: startTime, templateId: null };
  const mirror = JSON.stringify({ ...workout, exercises: [{ id: 'existing', exerciseId: 'press', exerciseName: 'Press', sets: [] }] });
  const malformed = JSON.stringify({ ...workout, sessionStartTime: { toString: null, valueOf: null }, savedAt: { toString: null, valueOf: null }, exercises: [] });
  const app = await setup(t, {
    platform: 'web',
    window: { addEventListener() {}, removeEventListener() {}, localStorage: { getItem: () => mirror, setItem() {} } },
    document: { addEventListener() {}, removeEventListener() {} },
    initialValues: [['lyfttrack:workout_draft:A', malformed]],
  });
  assert.equal(app.current.isDraftRecoveryPending, false);
  assert.equal(app.current.activeExercises[0]?.exercise.name, 'Press');
});
