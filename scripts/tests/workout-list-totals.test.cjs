const assert = require('node:assert/strict');
const { test } = require('node:test');
const createSourceLoader = require('./load-source.cjs');

function setup(cap=1000, rpc = async () => ({data: [], error: null}), {
  setRequests = [], setsPerWorkout = 60, exposesCount = true,
  embeddedHistory = false, embeddedCount = true, requests = [], transformSet = set => set,
  relations = [], viewerId = 'owner', friendship = [], requestsToBeFriends = [], visibility = 'friends',
} = {}) {
  const workouts = Array.from({ length: 20 }, (_, i) => ({
    id: `w${i}`, user_id: 'owner', name: `Workout ${i}`,
    start_time: '2026-10-17T09:00:00Z', end_time: '2026-10-17T10:00:00Z',
  }));
  const sets = Array.from({ length: workouts.length * setsPerWorkout }, (_, i) => transformSet({
    id: `s${String(i).padStart(5, '0')}`, workout_id: workouts[Math.floor(i / setsPerWorkout)].id,
    exercise_id: 'exercise', set_number: i % setsPerWorkout + 1, weight: 10, reps: 2,
    set_type: i % setsPerWorkout === 0 ? 'warmup' : 'normal',
    exercises: { id: 'exercise', name: 'Exercise' },
  }));
  const supabase = {
    rpc,
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'owner-token', user: { id: viewerId } } }, error: null }),
      getUser: async () => ({ data: { user: { id: viewerId } }, error: null }),
    },
    from(table) {
      const rowsByTable = { workouts, sets, workout_exercises_read: relations, friends: friendship, friend_requests: requestsToBeFriends, profiles: [{ id: 'owner', visibility }] };
      let rows = [...(rowsByTable[table] ?? [])];
      let from = 0, to = 999;
      let countMode;
      let includesHistorySets = false;
      let embeddedSetLimit = cap;
      const query = {
        select(projection, options) {
          countMode = options?.count;
          includesHistorySets = embeddedHistory && table === 'workouts' && projection.includes('history_sets:sets');
          return query;
        },
        maybeSingle() { requests.push(table); return Promise.resolve({data:rows[0] ?? null,error:null}); },
        eq(key, value) {
          if (key !== 'viewer_likes.user_id') rows = rows.filter(r => r[key] === value);
          return query;
        },
        in(key, values) { rows = rows.filter(r => values.includes(r[key])); return query; },
        gt(key, value) { rows = rows.filter(r => r[key] > value); return query; },
        not() { return query; }, or() { return query; },
        order(key, { ascending }) { rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1)); return query; },
        range(a, b) { from = a; to = b; return query; },
        limit(n, options) {
          if (options?.referencedTable === 'history_sets') embeddedSetLimit = Math.min(n, cap);
          else to = n - 1;
          return query;
        },
        then(resolve, reject) {
          const page = rows.slice(from, Math.min(to + 1, from + cap));
          const data = includesHistorySets ? page.map(row => {
            const children = sets.filter(set => set.workout_id === row.id);
            return {
              ...row,
              history_sets: children.slice(0, embeddedSetLimit).map(({workout_id, ...set}) => set),
              history_set_count: embeddedCount ? [{ count: children.length }] : undefined,
              viewer_likes: row.id === 'w0' ? [{ workout_id: row.id }] : [],
              workout_likes: [{ count: 7 }],
            };
          }) : page;
          requests.push(table);
          const count = exposesCount && countMode === 'exact' ? rows.length : null;
          if (table === 'sets') setRequests.push([data.length, countMode]);
          return Promise.resolve({ data, count, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  return createSourceLoader({ '@/services/supabase': { supabase } })('app/src/services/workoutService.ts');
}

test('initial own history can use complete sets and the viewer like in the workouts response', async () => {
  const requests = [];
  const service = setup(1000, undefined, { embeddedHistory: true, requests });
  const workouts = await service.getUserWorkouts('owner', 0, 20, {}, { deferRecords: true });
  assert.equal(workouts.length, 20);
  assert.ok(workouts.every(workout => workout.totalSets === 60 && workout.totalVolume === 1200));
  assert.equal(workouts[0].has_liked, true);
  assert.equal(workouts[0].likes_count, 7);
  assert.equal(workouts[1].has_liked, false);
  assert.deepEqual(requests.sort(), ['profile_cards', 'workouts']);
});

test('independent API caps and omitted counts fall back to complete paginated sets', async () => {
  for (const fixture of [{ cap: 19, count: true }, { cap: 1000, count: false }]) {
    const setRequests = [];
    const service = setup(fixture.cap, undefined, { embeddedHistory: true, embeddedCount: fixture.count, setRequests });
    const workouts = await service.getUserWorkouts('owner', 0, 10, {}, { deferRecords: true });
    assert.equal(workouts.length, 10);
    assert.ok(setRequests.length > 0);
    assert.ok(workouts.every(workout => workout.totalSets === 60 && workout.workingSets === 59 && workout.exerciseGroups[0].sets.length === 60));
  }
});

for (const method of ['getFeedWorkouts', 'getUserWorkouts']) {
  test(`${method} keeps every workout total when the page contains more than 1000 sets`, async () => {
    const service = setup();
    const workouts = await (method === 'getFeedWorkouts' ? service[method]() : service[method]('owner'));
    assert.equal(workouts.length, 20);
    for (const workout of workouts) {
      assert.equal(workout.totalSets, 60);
      assert.equal(workout.workingSets, 59);
      assert.equal(workout.totalVolume, 1200);
      assert.equal(workout.exerciseGroups[0].sets.length, 60);
    }
  });
}

for (const method of ['getFeedWorkoutPage', 'getUserWorkouts']) {
  test(`${method} skips the empty follow-up when the exact count fits in one response`, async () => {
    const setRequests = [];
    const service = setup(1000, undefined, { setRequests, setsPerWorkout: 12 });
    const history = method === 'getFeedWorkoutPage'
      ? (await service.getFeedWorkoutPage()).workouts
      : await service.getUserWorkouts('owner', 0, 20, undefined, { deferRecords: true });
    assert.equal(history.length, 20);
    assert.ok(history.every(workout => workout.totalSets === 12 && workout.totalVolume === 240));
    assert.deepEqual(setRequests, [[240, 'exact']]);
  });

  test(`${method} continues when the response cap is below the exact count`, async () => {
    const setRequests = [];
    const service = setup(137, undefined, { setRequests, setsPerWorkout: 12 });
    const history = method === 'getFeedWorkoutPage'
      ? (await service.getFeedWorkoutPage()).workouts
      : await service.getUserWorkouts('owner');
    assert.equal(history.length, 20);
    assert.ok(history.every(workout => workout.totalSets === 12 && workout.exerciseGroups[0].sets.length === 12));
    assert.deepEqual(setRequests, [[137, 'exact'], [103, undefined], [0, undefined]]);
  });

  test(`${method} keeps paginating when the server omits the exact count`, async () => {
    const setRequests = [];
    const service = setup(1000, undefined, { setRequests, setsPerWorkout: 12, exposesCount: false });
    const history = method === 'getFeedWorkoutPage'
      ? (await service.getFeedWorkoutPage()).workouts
      : await service.getUserWorkouts('owner');
    assert.equal(history.length, 20);
    assert.ok(history.every(workout => workout.totalSets === 12));
    assert.deepEqual(setRequests, [[240, 'exact'], [0, undefined]]);
  });
}

test('details keep all sets beyond the project cap',async()=>{
 const service=setup(17);
 const details=await service.getWorkoutDetails('w0');
 assert.equal(details.totalSets,60);
});

test('deferred history returns complete cards before requesting records', async () => {
  let calls = 0;
  let finish;
  const service = setup(1000, () => { calls++; return new Promise(resolve => { finish = resolve; }); });
  const history = service.getUserWorkouts('owner', 0, 20, undefined, { deferRecords: true });
  const result = await Promise.race([history, new Promise(resolve => setTimeout(() => resolve(null), 100))]);
  assert.ok(result, 'history must not wait for the records RPC');
  assert.equal(calls, 0);
  assert.equal(result[0].prCount, null);
  assert.equal(result[0].totalSets, 60);
  const records = service.getUserWorkoutRecordCounts(result);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  finish({ data: result.map(w => ({workout_id:w.id, exercise_id:'exercise', has_history:true, best_weight:1, best_e1rm:1})), error: null });
  assert.equal((await records).get(result[0].id), 1);
});

test('cards and details agree when a previously recorded exercise has zero maxima', async () => {
  const prior = [{ workout_id: 'w0', exercise_id: 'exercise', has_history: true, best_weight: 0, best_e1rm: 0 }];
  const service = setup(1000, async () => ({ data: prior, error: null }), { setsPerWorkout: 3 });
  const cards = await service.getUserWorkouts('owner');
  const details = await service.getWorkoutDetails('w0');
  assert.equal(cards[0].prCount, 1);
  assert.deepEqual(Array.from(details.recordSetIds), ['s00000']);
});

test('record lookup failure leaves the workout detail available with unknown records', async () => {
  const service = setup(1000, async () => ({ data: null, error: { message: 'offline' } }), { setsPerWorkout: 3 });
  const details = await service.getWorkoutDetails('w0');
  assert.equal(details.totalSets, 3);
  assert.equal(details.prCheckFailed, true);
  assert.deepEqual(Array.from(details.recordSetIds), []);
});

test('historical cards and details agree on persisted totals across repeated exercise blocks', async () => {
  const values = [
    { weight: 12.25, reps: 2 },
    { weight: 21.25, reps: 2 },
    { weight: null, reps: 3, set_type: null },
    { weight: 15, reps: undefined },
    { weight: -10, reps: 4 },
  ];
  const service = setup(1000, undefined, {
    embeddedHistory: true,
    setsPerWorkout: values.length,
    transformSet: set => ({
      ...set,
      ...values[set.set_number - 1],
      workout_exercise_id: set.set_number <= 2 ? 'first-block' : 'second-block',
    }),
  });
  const cards = await service.getUserWorkouts('owner');
  const card = cards.find(workout => workout.id === 'w0');
  const details = await service.getWorkoutDetails('w0');
  for (const workout of [card, details]) {
    assert.equal(workout.totalVolume, 67);
    assert.equal(workout.totalSets, 5);
    assert.equal(workout.workingSets, 4);
  }
  assert.equal(card.exerciseGroups.length, 1);
  assert.equal(details.exercises.length, 2);
});

test('details preserve the order and identity of mixed current and legacy exercise blocks', async () => {
  const exercise = { id: 'exercise', name: 'Bench Press', name_pt: 'Supino' };
  const relations = [
    { workout_id: 'w0', id: 'linked', order: 1, rest_time: 60, notes: 'First block', exercise_id: exercise.id, exercises: exercise },
    { workout_id: 'w0', id: 'legacy-slot', order: 2, rest_time: 30, exercise_id: exercise.id, exercises: [exercise] },
    { workout_id: 'w0', id: 'empty', order: 3, rest_time: 30, exercise_id: exercise.id, exercises: exercise },
  ];
  const service = setup(1000, undefined, {
    relations,
    setsPerWorkout: 5,
    transformSet: set => ({
      ...set,
      side: set.set_number === 3 ? 'left' : undefined,
      workout_exercise_id: ['linked', 'linked', null, 'orphan', null][set.set_number - 1],
      exercise_id: set.set_number === 5 ? 'unknown' : exercise.id,
      set_number: set.set_number < 3 ? 3 - set.set_number : set.set_number,
    }),
  });
  const result = await service.getWorkoutDetails('w0');
  assert.deepEqual(Array.from(result.exercises, block => [
    block.id, block.order, block.exercise_name, block.notes, Array.from(block.sets, set => set.id),
  ]), [
    ['linked', 1, 'Bench Press', 'First block', ['s00001', 's00000']],
    ['legacy-slot', 2, 'Bench Press', null, ['s00002']],
    ['empty', 3, 'Bench Press', null, []],
    ['orphan', 4, 'Bench Press', null, ['s00003']],
    [null, 5, 'Unknown exercise', null, ['s00004']],
  ]);
  assert.equal(result.exercises[0].rest_time, 60);
  assert.equal(result.exercises[1].sets[0].side, 'left');
  assert.equal(result.exercises[0].sets[0].side, 'both');
  assert.equal(result.totalSets, 5);
});

test('details give one trophy across repeated exercise blocks, with stable ties', async () => {
  const prior = [{ workout_id: 'w0', exercise_id: 'exercise', has_history: true, best_weight: 10, best_e1rm: 12 }];
  const service = setup(1000, async () => ({ data: prior, error: null }), {
    setsPerWorkout: 4,
    transformSet: set => ({
      ...set,
      workout_exercise_id: set.set_number < 3 ? 'first-block' : 'second-block',
      weight: set.set_number === 1 ? 12 : 15,
      reps: set.set_number === 2 ? 2 : 3,
    }),
  });
  const details = await service.getWorkoutDetails('w0');
  assert.equal(details.exercises.length, 2);
  assert.equal(details.prCount, 1);
  assert.deepEqual(Array.from(details.recordSetIds), ['s00002']);
});

test('a summary without history never awards a record, and RIR only adjusts the stats estimate', async () => {
  const load = createSourceLoader();
  const { findWorkoutRecordSets } = load('app/src/utils/personalRecords.ts');
  const { estimateOneRepMax } = load('app/src/utils/estimateOneRepMax.ts');
  const set = { exerciseId: 'exercise', weight: 30, reps: 3, rir: 1 };
  const summary = { exercise_id: 'exercise', best_weight: 30, best_e1rm: 33 };
  assert.equal(findWorkoutRecordSets([set], [{ ...summary, has_history: false }]).length, 0);
  assert.equal(findWorkoutRecordSets([set], [{ ...summary, has_history: true }]).length, 0);
  assert.equal(estimateOneRepMax(set.weight, set.reps, set.rir), 34);
});

test('workout details require an accepted pair for friends-only workouts', async () => {
  const accepted = [{ id: 'accepted', user_low_id: 'guest', user_high_id: 'owner' }];
  const pending = [{ id: 'sent', from_user_id: 'guest', to_user_id: 'owner', status: 'pending' }];
  for (const [options, visible, checksPair] of [
    [{ viewerId: 'owner' }, true, false],
    [{ viewerId: 'guest', friendship: accepted }, true, true],
    [{ viewerId: 'guest', requestsToBeFriends: pending }, false, true],
    [{ viewerId: 'guest' }, false, true],
    [{ viewerId: 'guest', friendship: accepted, visibility: 'private' }, false, false],
    [{ viewerId: 'guest', visibility: 'public' }, true, false],
  ]) {
    const requests = [];
    const service = setup(1000, undefined, { ...options, requests, setsPerWorkout: 1 });
    const details = service.getWorkoutDetails('w0');
    if (visible) assert.equal((await details).totalSets, 1);
    else await assert.rejects(details, /permission/);
    assert.equal(requests.filter(table => table === 'friends').length, Number(checksPair));
    assert.ok(!requests.includes('friend_requests'));
  }
});
