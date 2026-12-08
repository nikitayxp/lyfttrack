const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

async function showPicker(t, { catalog, recent, muscle = 'chest' }) {
  let result;
  let changedAccount;
  let tree;
  const { useActiveExercisePicker } = createSourceLoader({
    '@/services/authSessionStore': {
      onAuthAccountChange(listener) {
        changedAccount = listener;
        return () => { changedAccount = null; };
      },
    },
    '@/services/exerciseCatalogService': { getExercisesCatalog: catalog, getRecentExerciseIds: recent },
  })('app/src/hooks/useActiveExercisePicker.ts');
  function Picker({ visible, filter }) {
    result = useActiveExercisePicker(visible, filter, 'all');
    return null;
  }
  await act(async () => { tree = create(React.createElement(Picker, { visible: true, filter: muscle })); });
  t.after(() => act(async () => tree.unmount()));
  return {
    select: (filter, visible = true) => act(async () => tree.update(React.createElement(Picker, { visible, filter }))),
    changeAccount: () => act(async () => changedAccount()),
    get result() { return result; },
  };
}

test('the active picker ignores results arriving after changing filters or accounts', async t => {
  const chest = Promise.withResolvers();
  let resolveBack;
  const picker = await showPicker(t, {
    catalog: ({ muscle }) => muscle === 'chest' ? chest.promise : new Promise(resolve => { resolveBack = resolve; }),
    recent: async () => [],
  });
  await picker.select('back');
  await act(async () => resolveBack([{ id: 'row' }]));
  await act(async () => chest.resolve([{ id: 'press' }]));
  assert.equal(picker.result.exercises[0].id, 'row');

  await picker.select('chest');
  await picker.select('back');
  const oldBack = resolveBack;
  await picker.changeAccount();
  await act(async () => oldBack([{ id: 'old-account-row' }]));
  assert.equal(picker.result.exercises.length, 0);
  assert.equal(picker.result.loading, true);
  await act(async () => resolveBack([{ id: 'new-account-row' }]));
  assert.equal(picker.result.exercises[0].id, 'new-account-row');
});

test('recent exercise failures leave the full catalogue usable and retryable', async t => {
  let recentReads = 0;
  let catalogReads = 0;
  const picker = await showPicker(t, {
    muscle: 'all',
    catalog: async () => { catalogReads++; return [{ id: 'press' }, { id: 'row' }]; },
    recent: async () => { if (++recentReads === 1) throw Error('Recent exercises unavailable'); return ['row']; },
  });
  assert.equal(picker.result.exercises.length, 2);
  assert.equal(picker.result.error, null);
  await picker.select('recent');
  assert.equal(picker.result.error, 'Recent exercises unavailable');
  assert.equal(catalogReads, 1);
  await act(async () => picker.result.retry());
  assert.equal(picker.result.error, null);
  assert.equal(picker.result.exercises[0].id, 'row');
  assert.equal(recentReads, 2);
});
