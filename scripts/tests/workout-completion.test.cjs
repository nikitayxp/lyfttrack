const assert = require('node:assert/strict');
const { test } = require('node:test');
const loadSource = require('./load-source.cjs');

const input = {
  name: 'Upper body',
  startTime: '2026-12-06T12:15:00Z',
  sessionStartTime: '2026-12-06T12:10:00Z',
  setDrafts: [{ exerciseId: 'bench', setNumber: 1, weight: 15, reps: 5, completed: true }],
};

test('a confirmed save with unavailable records clears the draft before reporting success', async () => {
  const saved = { workoutId: 'saved-workout', insertedSetCount: 1, prCheckFailed: true };
  const events = [];
  let releaseSave;
  let releaseDraft;
  const persisted = new Promise(resolve => { releaseSave = resolve; });
  const removed = new Promise(resolve => { releaseDraft = resolve; });
  const load = loadSource({
    '@/services/sessionRepository': { finishWorkout: async actual => {
      events.push('saving');
      assert.equal(actual, input);
      return persisted;
    } },
  });
  const { completeWorkout } = load('app/src/services/workoutCompletion.ts');
  const completion = completeWorkout(input, async () => {
    events.push('clearing');
    await removed;
  }).then(result => { events.push('complete'); return result; });
  assert.deepEqual(events, ['saving']);
  releaseSave(saved);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['saving', 'clearing']);
  releaseDraft();
  assert.equal(await completion, saved);
  assert.deepEqual(events, ['saving', 'clearing', 'complete']);
});

test('a rejected or unconfirmed save keeps the draft available for retry with the same session identity', async () => {
  const failure = new Error('Temporary write failure');
  const results = [{ insertedSetCount: 0 }, { insertedSetCount: 1, workoutId: 'saved-workout' }];
  const sessions = [];
  let discarded = 0;
  const load = loadSource({
    '@/services/sessionRepository': { finishWorkout: async actual => {
      sessions.push(actual.sessionStartTime);
      if (sessions.length === 1) throw failure;
      return results.shift();
    } },
  });
  const { completeWorkout } = load('app/src/services/workoutCompletion.ts');
  const clearDraft = async () => { discarded += 1; };
  await assert.rejects(completeWorkout(input, clearDraft), error => error === failure);
  assert.equal((await completeWorkout(input, clearDraft)).insertedSetCount, 0);
  assert.equal(discarded, 0);
  assert.equal((await completeWorkout(input, clearDraft)).workoutId, 'saved-workout');
  assert.equal(discarded, 1);
  assert.deepEqual(sessions, Array(3).fill(input.sessionStartTime));
});
