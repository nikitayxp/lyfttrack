const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;

async function mountFeed(t, {
  getFeedWorkouts = async () => [{ id: 'w1', user_id: 'owner', prCount: null }],
  getUserWorkoutRecordCounts = async () => new Map(),
  getCommentPreviews = async () => null,
  toggleLike = async () => ({ liked: true }),
  showAlert = () => {},
} = {}) {
  const authListeners = new Set();
  let focus;
  let mounts = 0;
  const translate = key => key;
  const toast = () => {};
  const animation = { springify() { return animation; }, damping() { return animation; }, stiffness() { return animation; }, duration() { return animation; }, delay() { return animation; } };
  function Card(props) { React.useEffect(() => { mounts += 1; }, []); return React.createElement('WorkoutCard', props); }
  function List({ data, renderItem, ListHeaderComponent, ListEmptyComponent, refreshControl, onEndReached }) {
    return React.createElement('FeedList', { onEndReached }, ListHeaderComponent, refreshControl,
      data.length === 0 ? ListEmptyComponent : data.map((item, index) => React.createElement(React.Fragment, { key: item.id }, renderItem({ item, index }))));
  }
  const load = createSourceLoader({
    '@/services/authSessionStore': { subscribeAuthSession(listener) {
      authListeners.add(listener);
      listener({ session: { user: { id: 'owner' } } });
      return () => authListeners.delete(listener);
    } },
    '@/constants/Styles': { ACTIVE_OPACITY: 0.8, Radius: {} },
    'react-native': { ActivityIndicator: 'Spinner', FlatList: List, RefreshControl: 'Refresh', StyleSheet: { create: value => value }, Text: 'Text', TouchableOpacity: 'Button', View: 'View', DeviceEventEmitter: { addListener: () => ({ remove() {} }) } },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' }, FadeInDown: animation, FadeInUp: animation, LinearTransition: animation },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': { router: {}, useFocusEffect: callback => { React.useEffect(() => { focus = callback; return callback(); }, [callback]); } },
    'react-i18next': { useTranslation: () => ({ t: translate }) },
    '@/services/interactionService': { toggleLike },
    '@/services/authUserService': { getSessionUserOrThrow: async () => ({ id: 'owner' }) },
    '@/services/serviceErrors': { getErrorMessage: error => error.message },
    '@/services/workoutService': {
      getFeedWorkoutPage: async (page, size) => {
        const workouts = await getFeedWorkouts(page, size);
        return { workouts, commentPreviews: getCommentPreviews(workouts), recordCounts: getUserWorkoutRecordCounts(workouts) };
      },
    },
    '@/services/import/importEvents': { WORKOUTS_IMPORTED_EVENT: 'import' },
    '@/components/common/EmptyState': { EmptyState: props => React.createElement('EmptyState', props) },
    '@/components/feed/FeedCommentsModal': { FeedCommentsModal: () => null },
    '@/components/feed/WorkoutFeedCard': { WorkoutFeedCard: Card },
    '@/context/ToastContext': { useAppToast: () => ({ showToast: toast }) },
    '@/hooks/useWorkoutDelete': { useWorkoutDelete: () => ({ confirmAndDelete: async () => false }), WORKOUT_DELETED_EVENT: 'delete' },
    '@/utils/showAlert': { showAlert },
  });
  const Screen = load('app/app/(tabs)/index.tsx').default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  return {
    get mounts() { return mounts; },
    cards() { return tree.root.findAllByType('WorkoutCard').map(card => card.props.workout); },
    card(id) { return tree.root.findAllByType('WorkoutCard').find(node => node.props.workout.id === id).props; },
    async changeAccount(id) {
      await act(async () => authListeners.forEach(listener => listener({ session: { user: { id } } })));
    },
    async focus() { await act(async () => { if (focus) focus(); }); },
    async refresh() { await act(async () => tree.root.findByType('Refresh').props.onRefresh()); },
    async nextPage() { await act(async () => tree.root.findByType('FeedList').props.onEndReached()); },
    async retry() { await act(async () => tree.root.findByType('EmptyState').props.onActionPress()); },
  };
}

test('returning to the feed preserves existing cards instead of replaying their mount', async t => {
  const app = await mountFeed(t);
  assert.equal(app.mounts, 1);
  await app.focus();
  assert.equal(app.mounts, 1, 'The existing workout card remounted when the tab regained focus');
});

test('feed cards appear while records are pending', async t => {
  let finishRecords;
  const app = await mountFeed(t, {
    getFeedWorkouts: async () => [{ id: 'w1', user_id: 'friend', totalSets: 3, prCount: null }],
    getUserWorkoutRecordCounts: () => new Promise(resolve => { finishRecords = resolve; }),
  });
  assert.deepEqual(app.cards().map(card => [card.id, card.totalSets, card.prCount]), [['w1', 3, null]]);
  await act(async () => finishRecords(new Map([['w1', 2]])));
  assert.equal(app.cards()[0].prCount, 2);
  assert.equal(app.mounts, 1);
});

for (const commentsFirst of [true, false]) {
  test(`previews and records both reach the same card with ${commentsFirst ? 'comments' : 'records'} first`, async t => {
    const comments = Promise.withResolvers();
    const records = Promise.withResolvers();
    const app = await mountFeed(t, {
      getCommentPreviews: () => comments.promise,
      getUserWorkoutRecordCounts: () => records.promise,
    });
    const preview = { author: 'Ana', content: 'Boa!' };
    const showComments = () => comments.resolve(new Map([['w1', preview]]));
    const showRecords = () => records.resolve(new Map([['w1', 3]]));
    await act(async () => commentsFirst ? showComments() : showRecords());
    const [first] = app.cards();
    assert.equal(commentsFirst ? first.latest_comment : first.prCount, commentsFirst ? preview : 3);
    await act(async () => commentsFirst ? showRecords() : showComments());
    assert.equal(app.cards()[0].latest_comment, preview);
    assert.equal(app.cards()[0].prCount, 3);
    assert.equal(app.mounts, 1);
  });
}

test('a late preview cannot overwrite a refreshed workout', async t => {
  const pending = [];
  const app = await mountFeed(t, {
    getCommentPreviews: () => new Promise(resolve => pending.push(resolve)),
  });
  await app.refresh();
  await act(async () => pending[1](new Map([['w1', { content: 'new' }]])));
  await act(async () => pending[0](new Map([['w1', { content: 'old' }]])));
  assert.equal(app.cards()[0].latest_comment.content, 'new');
});

test('an old record response cannot replace counts from a refreshed feed', async t => {
  const pending = [];
  const app = await mountFeed(t, {
    getFeedWorkouts: async () => [{ id: 'w1', user_id: 'friend', prCount: null }],
    getUserWorkoutRecordCounts: () => new Promise(resolve => pending.push(resolve)),
  });
  await app.refresh();
  assert.equal(pending.length, 2);
  await act(async () => pending[1](new Map([['w1', 4]])));
  await act(async () => pending[0](new Map([['w1', 1]])));
  assert.equal(app.cards()[0].prCount, 4);
});

test('records still enrich the visible cards if a refresh fails', async t => {
  let loads = 0;
  let finishRecords;
  const app = await mountFeed(t, {
    getFeedWorkouts: async () => {
      if (++loads > 1) throw new Error('Refresh failed');
      return [{ id: 'w1', user_id: 'friend', prCount: null }];
    },
    getUserWorkoutRecordCounts: () => new Promise(resolve => { finishRecords = resolve; }),
  });
  await app.refresh();
  await act(async () => finishRecords(new Map([['w1', 4]])));
  assert.deepEqual(app.cards().map(card => [card.id, card.prCount]), [['w1', 4]]);
});

test('a failed record lookup leaves the feed cards visible with unknown counts', async t => {
  let calls = 0;
  t.mock.method(console, 'warn', () => {});
  const app = await mountFeed(t, {
    getUserWorkoutRecordCounts: async () => { calls++; throw new Error('Records unavailable'); },
  });
  assert.equal(calls, 1);
  assert.deepEqual(app.cards().map(card => [card.id, card.prCount]), [['w1', null]]);
});

test('a late page does not replace a refreshed feed', async t => {
  let finishOldPage;
  let loads = 0;
  const app = await mountFeed(t, {
    getFeedWorkouts: () => ++loads === 1
      ? new Promise(resolve => { finishOldPage = resolve; })
      : Promise.resolve([{ id: 'new', user_id: 'friend', prCount: null }]),
  });
  await app.refresh();
  await act(async () => finishOldPage([{ id: 'old', user_id: 'friend', prCount: null }]));
  assert.deepEqual(app.cards().map(card => card.id), ['new']);
});

test('record counts can resolve out of order across two visible pages', async t => {
  const pending = [];
  const app = await mountFeed(t, {
    getFeedWorkouts: async (page, size) => page === 0
      ? Array.from({ length: size }, (_, index) => ({ id: `first-${index}`, user_id: 'friend', prCount: null }))
      : [{ id: 'second', user_id: 'friend', prCount: null }],
    getUserWorkoutRecordCounts: () => new Promise(resolve => pending.push(resolve)),
  });
  await app.nextPage();
  assert.equal(app.cards().length, 21);
  assert.equal(pending.length, 2);
  await act(async () => pending[1](new Map([['second', 2]])));
  await act(async () => pending[0](new Map([['first-0', 1]])));
  assert.equal(app.cards().find(card => card.id === 'first-0').prCount, 1);
  assert.equal(app.cards().find(card => card.id === 'second').prCount, 2);
});

test('a failed first feed page waits for a requested retry before paginating', async t => {
  const pages = [];
  let available = false;
  const app = await mountFeed(t, {
    getFeedWorkouts: async (page, size) => {
      pages.push(page);
      if (!available) throw new Error('Feed unavailable');
      return page === 0
        ? Array.from({ length: size }, (_, index) => ({ id: `first-${index}`, user_id: 'friend', prCount: null }))
        : [{ id: 'second-page', user_id: 'friend', prCount: null }];
    },
  });

  await app.nextPage();
  await app.nextPage();
  assert.deepEqual(pages, [0]);
  assert.equal(app.cards().length, 0);

  available = true;
  await app.retry();
  assert.equal(app.cards().length, 20);
  await app.nextPage();
  assert.deepEqual(pages, [0, 0, 1]);
  assert.equal(app.cards().at(-1).id, 'second-page');
});


test('likes start immediately, deduplicate double taps and settle independently', async t => {
  const calls = [];
  const alerts = [];
  const app = await mountFeed(t, {
    getFeedWorkouts: async () => [
      { id: 'w1', user_id: 'owner', has_liked: false, likes_count: 7 },
      { id: 'w2', user_id: 'friend', has_liked: true, likes_count: 4 },
    ],
    toggleLike: id => new Promise((resolve, reject) => calls.push({ id, resolve, reject })),
    showAlert: (_toast, title, detail) => alerts.push([title, detail]),
  });

  await act(async () => {
    app.card('w1').onToggleLike();
    app.card('w1').onToggleLike();
    app.card('w2').onToggleLike();
  });
  assert.deepEqual(calls.map(call => call.id), ['w1', 'w2']);
  assert.deepEqual([app.card('w1').likeCount, app.card('w2').likeCount], [8, 3]);
  assert.equal(app.card('w1').isLikePending, true);
  await act(async () => calls[1].reject(new Error('Write failed')));
  assert.equal(app.card('w2').likeCount, 4);
  assert.equal(app.card('w2').isLikePending, false);
  assert.deepEqual(alerts, [['feed.likeUpdateError', 'Write failed']]);
  await act(async () => calls[0].resolve({ liked: false }));
  assert.equal(app.card('w1').likeCount, 7);
  assert.equal(app.card('w1').hasLiked, false);
  assert.equal(app.card('w1').isLikePending, false);
});

test('a late like result cannot change a different account or release its pending like', async t => {
  const calls = [];
  const alerts = [];
  const app = await mountFeed(t, {
    getFeedWorkouts: async () => [{ id: 'w1', user_id: 'owner', has_liked: false, likes_count: 2 }],
    toggleLike: id => new Promise((resolve, reject) => calls.push({ id, resolve, reject })),
    showAlert: (_toast, _title, detail) => alerts.push(detail),
  });
  await act(async () => { app.card('w1').onToggleLike(); });
  assert.equal(calls.length, 1);
  await app.changeAccount('other-account');
  assert.equal(app.card('w1').likeCount, 2);
  assert.equal(app.card('w1').isLikePending, false);
  await act(async () => { app.card('w1').onToggleLike(); });
  assert.equal(calls.length, 2);
  await act(async () => calls[0].reject(new Error('Old write failed')));
  assert.deepEqual(alerts, []);
  assert.equal(app.card('w1').isLikePending, true);
  await act(async () => { app.card('w1').onToggleLike(); });
  assert.equal(calls.length, 2);
  await act(async () => calls[1].resolve({ liked: true }));
  assert.equal(app.card('w1').likeCount, 3);
  assert.equal(app.card('w1').isLikePending, false);
});

test('refresh keeps an in-flight like when its workout disappears and returns', async t => {
  let visible = true;
  let finish;
  let writes = 0;
  const app = await mountFeed(t, {
    getFeedWorkouts: async () => visible ? [{ id: 'w1', user_id: 'owner', has_liked: false, likes_count: 7 }] : [],
    toggleLike: async () => {
      writes += 1;
      return new Promise(resolve => { finish = resolve; });
    },
  });
  await act(async () => { app.card('w1').onToggleLike(); });
  visible = false;
  await app.refresh();
  assert.equal(app.cards().length, 0);
  visible = true;
  await app.refresh();
  assert.equal(app.card('w1').likeCount, 8);
  assert.equal(app.card('w1').isLikePending, true);
  await act(async () => { app.card('w1').onToggleLike(); });
  assert.equal(writes, 1);
  await act(async () => finish({ liked: true }));
  assert.equal(app.card('w1').likeCount, 8);
  assert.equal(app.card('w1').isLikePending, false);
});
