const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

async function setup(t, resolveHistory = async () => [], resolveComments = async () => [], resolveRecords = async () => new Map(),
  resolveProfile = async id => ({ id, username: 'Owner' }),
  resolveSession = async id => ({ id, email: 'test@example.test' }),
  publishComment = async (workoutId, content) => ({ id: 'saved-comment', workout_id: workoutId, user_id: 'owner', content, created_at: '2026-10-19T12:00:00Z' }),
  resolveWeights = async () => [], resolveTrophies = async () => []) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let profileCalls = 0;
  let account = 'owner';
  const histories = [];
  const translate = key => key;
  const showToast = () => {};
  const value = () => ({ start() {}, stop() {} });
  const load = loadSource({
    'react-native': {
      ActivityIndicator: 'Spinner', Image: 'Image', Modal: 'Modal', Platform: { OS: 'web' },
      Pressable: 'Pressable', RefreshControl: 'Refresh', Text: 'Text', TextInput: 'Input',
      TouchableOpacity: 'Button', View: 'View', StyleSheet: { create: x => x },
      Animated: { Value: class {}, View: 'View', loop: value, sequence: value, timing: value },
      DeviceEventEmitter: { addListener: () => ({ remove() {} }) },
      FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent, ListFooterComponent, onEndReached, refreshControl }) => React.createElement('HistoryList', { onEndReached },
        ListHeaderComponent, data.map(item => React.createElement(React.Fragment, { key: item.id }, renderItem({ item }))), !data.length ? ListEmptyComponent : null, ListFooterComponent, refreshControl),
    },
    'expo-router': { router: {}, useFocusEffect: callback => React.useEffect(() => callback(), [callback]) },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'react-i18next': { useTranslation: () => ({ t: translate, i18n: { language: 'pt', resolvedLanguage: 'pt' } }) },
    '@/services/authSessionStore': { subscribeAuthSession: () => () => {} },
    '@/constants/theme': loadSource()('app/src/constants/Colors.ts'),
    '@/constants/Styles': { ACTIVE_OPACITY: 0.8, Radius: {} },
    '@/context/ToastContext': { useAppToast: () => ({ showToast }) },
    '@/context/WorkoutContext': { useWorkoutContext: () => ({ activeExercises: [] }) },
    '@/hooks/useWorkoutDelete': { useWorkoutDelete: () => ({ confirmAndDelete: async () => false }) },
    '@/services/authUserService': {
      getAuthenticatedUserOrThrow: async () => ({ id: account, email: 'test@example.test' }),
      getSessionUserOrThrow: () => resolveSession(account),
    },
    '@/services/profileService': { getProfile: async () => { profileCalls++; return resolveProfile(account); } },
    '@/services/measurementService': { getWeightHistory: resolveWeights },
    '@/services/statsService': { getAllTimePRs: resolveTrophies },
    '@/services/serviceErrors': { getErrorMessage: error => error.message },
    '@/services/workoutService': {
      getUserWorkouts: async (id, page, limit, filter) => { histories.push({ ...filter }); return resolveHistory(filter, page, id); },
      getUserWorkoutRecordCounts: resolveRecords,
      getUserWorkoutMonthBuckets: async () => [],
    },
    '@/services/interactionService': {
      getWorkoutComments: resolveComments,
      getCurrentCommentAuthorProfile: async () => ({ id: 'owner', username: 'Owner' }),
      addComment: publishComment,
    },
    '@/components/feed/FeedCommentsModal': { FeedCommentsModal: props => React.createElement('Comments', props) },
    '@/components/feed/WorkoutFeedCard': { WorkoutFeedCard: props => React.createElement('WorkoutCard', props) },
    '@/components/common/EmptyState': { EmptyState: props => React.createElement('EmptyState', props) },
    '@/components/profile/TrophyRoom': { TrophyRoom: () => null, TrophyRoomPreview: props => React.createElement('Records', props) },
    '@/components/profile/BodyWeightChart': { BodyWeightChart: () => null },
    '@/components/history/HistoryJumpBar': { HistoryJumpBar: props => React.createElement('HistoryFilter', props) },
    '@/utils/showAlert': { showAlert() {} },
  });
  const Screen = load('app/app/(tabs)/profile.tsx').default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  return { tree, histories,
    async nextPage() { await act(async () => tree.root.findByType('HistoryList').props.onEndReached()); },
    async refresh() { await act(async () => tree.root.findByType('Refresh').props.onRefresh()); },
    async switchAccount(id) {
      await act(async () => tree.update(null));
      account = id;
      await act(async () => tree.update(React.createElement(Screen)));
    },
    get profileCalls() { return profileCalls; }, async search(text) {
    await act(async () => tree.root.findByType('HistoryFilter').props.onChangeQuery(text));
    await act(async () => t.mock.timers.tick(300));
  } };
}

test('the initial profile focus shares the bootstrap profile and history requests', async t => {
  const app = await setup(t);
  assert.equal(app.profileCalls, 1);
  assert.equal(app.histories.length, 1);
});

test('workout history starts and shows cards while the profile card is still pending', async t => {
  let finishProfile;
  const app = await setup(t, async (_filter, _page, owner) => [{ id: 'early-workout', user_id: owner }],
    undefined, undefined, id => new Promise(resolve => {
      finishProfile = () => resolve({ id, username: 'Owner' });
    }));
  assert.equal(app.profileCalls, 1);
  assert.equal(app.histories.length, 1);
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.id, 'early-workout');
  await act(async () => finishProfile());
  assert.equal(app.histories.length, 1, 'loading the profile card must not repeat the history');
});

test('an old bootstrap cannot replace another account after both reads finish late', async t => {
  let finishProfile;
  let finishHistory;
  const app = await setup(t, (_filter, _page, id) => id === 'owner'
    ? new Promise(resolve => { finishHistory = () => resolve([{ id: 'old-workout', user_id: id }]); })
    : Promise.resolve([{ id: 'new-workout', user_id: id }]),
  undefined, undefined, id => id === 'owner'
    ? new Promise(resolve => { finishProfile = () => resolve({ id, username: 'Old Account' }); })
    : Promise.resolve({ id, username: 'New Account' }));
  assert.equal(typeof finishHistory, 'function');
  await app.switchAccount('other');
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.id, 'new-workout');
  await act(async () => { finishProfile(); finishHistory(); });
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.id, 'new-workout');
  assert.match(JSON.stringify(app.tree.toJSON()), /New Account/);
  assert.doesNotMatch(JSON.stringify(app.tree.toJSON()), /Old Account/);
});

test('a failed profile card still allows the signed-in account to view its history', async t => {
  const app = await setup(t, async (_filter, _page, id) => [{ id: 'available-workout', user_id: id }],
    undefined, undefined, async () => { throw new Error('Profile unavailable'); });
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.id, 'available-workout');
  assert.match(JSON.stringify(app.tree.toJSON()), /Profile unavailable/);
});

test('history shows its empty state while the profile details are pending', async t => {
  const app = await setup(t, undefined, undefined, undefined, () => new Promise(() => {}));
  assert.equal(app.tree.root.findByType('EmptyState').props.title, 'profile.noWorkoutsTitle');
});

test('history can load its second page while the profile details are pending', async t => {
  const app = await setup(t, async (_filter, page, id) => page === 0
    ? Array.from({ length: 20 }, (_, index) => ({ id: `first-${index}`, user_id: id }))
    : [{ id: 'next-page', user_id: id }],
  undefined, undefined, () => new Promise(() => {}));
  await app.nextPage();
  assert.equal(app.histories.length, 2);
  assert.ok(app.tree.root.findAllByType('WorkoutCard').some(card => card.props.workout.id === 'next-page'));
});

test('a session resolved after an account switch cannot start the old history request', async t => {
  let finishOldSession;
  const requestedAccounts = [];
  const app = await setup(t, async (_filter, _page, id) => {
    requestedAccounts.push(id);
    return [];
  }, undefined, undefined, undefined, id => id === 'owner'
    ? new Promise(resolve => { finishOldSession = () => resolve({ id }); })
    : Promise.resolve({ id }));

  await app.switchAccount('other');
  await act(async () => finishOldSession());
  assert.deepEqual(requestedAccounts, ['other']);
});

test('refresh waits for the in-flight history reset but can run while profile details load', async t => {
  let finishHistory;
  let historyRequests = 0;
  const app = await setup(t, () => ++historyRequests === 1
    ? new Promise(resolve => { finishHistory = () => resolve([]); })
    : Promise.resolve([]),
  undefined, undefined, () => new Promise(() => {}));
  await app.refresh();
  assert.equal(historyRequests, 1);
  await act(async () => finishHistory());
  await app.refresh();
  assert.equal(historyRequests, 2);
});

test('a failed history reset cannot skip to the second page', async t => {
  const app = await setup(t, async (_filter, page, id) => {
    if (page === 0) throw new Error('First page unavailable');
    return [{ id: 'older-workout', user_id: id }];
  }, undefined, undefined, () => new Promise(() => {}));
  await app.nextPage();
  assert.equal(app.histories.length, 1);
  assert.equal(app.tree.root.findByType('EmptyState').props.title, 'profile.historyUnavailableTitle');
});

test('profile shows cards while records are pending and enriches them later', async t => {
  let finish;
  const app = await setup(t, async () => [{id:'workout', user_id:'owner', prCount:null}], undefined,
    () => new Promise(resolve => { finish = resolve; }));
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.prCount, null);
  assert.equal(typeof finish, 'function');
  await act(async () => finish(new Map([['workout', 2]])));
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.prCount, 2);
});

test('failed record enrichment preserves cards and unknown counts', async t => {
  const app = await setup(t, async () => [{id:'workout', user_id:'owner', prCount:null}], undefined,
    async () => { throw new Error('offline'); });
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.prCount, null);
});

test('old record responses cannot change a newer filtered page with the same workout id', async t => {
  const pending = [];
  const app = await setup(t, async () => [{id:'workout', user_id:'owner', prCount:null}], undefined,
    () => new Promise(resolve => pending.push(resolve)));
  await app.search('newer');
  assert.equal(pending.length, 2);
  await act(async () => pending[1](new Map([['workout', 3]])));
  await act(async () => pending[0](new Map([['workout', 1]])));
  assert.equal(app.tree.root.findByType('WorkoutCard').props.workout.prCount, 3);
});

test('a slower old profile search cannot replace the newer history', async t => {
  const pending = new Map();
  const app = await setup(t, filter => filter?.search ? new Promise(resolve => pending.set(filter.search, resolve)) : []);
  await app.search('older');
  await app.search('newer');
  await act(async () => pending.get('newer')([{ id: 'newer', user_id: 'owner' }]));
  await act(async () => pending.get('older')([{ id: 'older', user_id: 'owner' }]));
  assert.deepEqual(app.tree.root.findAllByType('WorkoutCard').map(c => c.props.workout.id), ['newer']);
});

test('comments load in pages without replacing the full card count with the first page size', async t => {
  const offsets = [];
  const app = await setup(t,
    async () => [{ id: 'workout', user_id: 'owner', comments_count: 51 }],
    async (_id, options) => {
      const offset = options?.offset ?? 0;
      offsets.push(offset);
      return Array.from({ length: offset === 0 ? 50 : offset === 50 ? 1 : 0 }, (_, i) => ({ id: `c${offset + i}`, content: 'Comment' }));
    });
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  const first = app.tree.root.findByType('Comments');
  assert.equal(first.props.comments.length, 50);
  assert.equal(app.tree.root.findByType('WorkoutCard').props.commentsCount, 51);
  assert.equal(first.props.hasMore, true);
  await act(async () => first.props.onLoadMore());
  const next = app.tree.root.findByType('Comments');
  assert.equal(next.props.comments.length, 51);
  assert.equal(next.props.hasMore, true);
  await act(async () => next.props.onLoadMore());
  assert.equal(app.tree.root.findByType('Comments').props.hasMore, false);
  assert.deepEqual(offsets, [0, 50, 51]);
});

test('comments continue until an empty page when the server caps responses below the requested limit', async t => {
  const offsets = [];
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 23 }],
    async (_id, options) => {
      const offset = options.offset; offsets.push(offset);
      return Array.from({ length: Math.min(10, Math.max(0, 23 - offset)) }, (_, i) => ({ id: 'c' + (offset + i), content: 'Comment' }));
    });
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  assert.equal(app.tree.root.findByType('WorkoutCard').props.commentsCount, 23);
  for (let i = 0; i < 3; i++) {
    assert.equal(app.tree.root.findByType('Comments').props.hasMore, true);
    await act(async () => app.tree.root.findByType('Comments').props.onLoadMore());
  }
  assert.equal(app.tree.root.findByType('Comments').props.comments.length, 23);
  assert.equal(app.tree.root.findByType('Comments').props.hasMore, false);
  assert.deepEqual(offsets, [0, 10, 20, 23]);
});

test('publishing a comment preserves loaded pages and the new comment', async t => {
  const offsets = [];
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 51 }],
    async (_id, { offset }) => {
      offsets.push(offset);
      if (offset === 51) return [{ id: 'saved-comment', content: 'New comment' }];
      return Array.from({ length: offset === 0 ? 50 : offset === 50 ? 1 : 0 }, (_, i) => ({ id: `c${offset + i}`, content: 'Existing' }));
    });
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  await act(async () => app.tree.root.findByType('Comments').props.onLoadMore());
  await act(async () => app.tree.root.findByType('Comments').props.onChangeInput('New comment'));
  await act(async () => app.tree.root.findByType('Comments').props.onSend());
  assert.equal(app.tree.root.findByType('Comments').props.comments.length, 52);
  assert.equal(app.tree.root.findByType('Comments').props.comments.at(-1).id, 'saved-comment');
  assert.equal(app.tree.root.findByType('WorkoutCard').props.commentsCount, 52);
  assert.deepEqual(offsets, [0, 50]);
  await act(async () => app.tree.root.findByType('Comments').props.onLoadMore());
  assert.equal(app.tree.root.findByType('Comments').props.comments.length, 52);
  await act(async () => app.tree.root.findByType('Comments').props.onLoadMore());
  assert.equal(app.tree.root.findByType('WorkoutCard').props.commentsCount, 52);
  assert.equal(app.tree.root.findByType('Comments').props.hasMore, false);
  assert.deepEqual(offsets, [0, 50, 51, 52]);
});

test('an in-flight initial comments page preserves a comment published after it started', async t => {
  let finishPage;
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 50 }],
    () => new Promise(resolve => { finishPage = resolve; }));
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  await act(async () => app.tree.root.findByType('Comments').props.onChangeInput('New comment'));
  await act(async () => app.tree.root.findByType('Comments').props.onSend());
  await act(async () => finishPage(Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, content: 'Existing' }))));
  assert.equal(app.tree.root.findByType('Comments').props.comments.length, 51);
  assert.equal(app.tree.root.findByType('Comments').props.comments.at(-1).id, 'saved-comment');
});

test('an empty initial page cannot reset the count of a comment published while it loaded', async t => {
  let finishPage;
  const offsets = [];
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 0 }],
    (_id, { offset }) => { offsets.push(offset); return new Promise(resolve => { finishPage = resolve; }); });
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  await act(async () => app.tree.root.findByType('Comments').props.onChangeInput('First comment'));
  await act(async () => app.tree.root.findByType('Comments').props.onSend());
  await act(async () => finishPage([]));
  assert.equal(app.tree.root.findByType('Comments').props.comments.length, 1);
  assert.equal(app.tree.root.findByType('WorkoutCard').props.commentsCount, 1);
  assert.equal(app.tree.root.findByType('Comments').props.hasMore, false);
  assert.deepEqual(offsets, [0]);
});

test('an empty continuation page counts a comment published while it loaded', async t => {
  let finishPage;
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 1 }],
    async (_id, { offset }) => offset === 0 ? [{ id: 'existing', content: 'Existing' }]
      : new Promise(resolve => { finishPage = resolve; }));
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  await act(async () => { void app.tree.root.findByType('Comments').props.onLoadMore(); });
  await act(async () => app.tree.root.findByType('Comments').props.onChangeInput('New comment'));
  await act(async () => app.tree.root.findByType('Comments').props.onSend());
  await act(async () => finishPage([]));
  assert.equal(app.tree.root.findByType('Comments').props.comments.length, 2);
  assert.equal(app.tree.root.findByType('WorkoutCard').props.commentsCount, 2);
  assert.equal(app.tree.root.findByType('Comments').props.hasMore, false);
});

test('an empty first-page refresh removes stale comments and resets their count', async t => {
  let requests = 0;
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 1 }],
    async () => requests++ === 0 ? [{ id: 'deleted', content: 'Old comment' }] : []);
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  await act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  assert.equal(app.tree.root.findByType('Comments').props.comments.length, 0);
  assert.equal(app.tree.root.findByType('WorkoutCard').props.commentsCount, 0);
});


test('both history pages receive records even when the second page completes first', async t => {
  const pending = [];
  const app = await setup(t, async (_filter, page) => page === 0
    ? Array.from({length:20}, (_,i) => ({id:`w${i}`,user_id:'owner',prCount:null}))
    : [{id:'next',user_id:'owner',prCount:null}], undefined,
    () => new Promise(resolve => pending.push(resolve)));
  await app.nextPage();
  assert.equal(app.tree.root.findAllByType('WorkoutCard').length, 21);
  await act(async () => pending[1](new Map([['next', 2]])));
  await act(async () => pending[0](new Map(Array.from({length:20},(_,i)=>[`w${i}`,1]))));
  const cards=app.tree.root.findAllByType('WorkoutCard');
  assert.equal(cards[0].props.workout.prCount, 1);
  assert.equal(cards[20].props.workout.prCount, 2);
});

test('records from an unmounted account cannot update the next account with the same workout id', async t => {
  const pending = [];
  const app = await setup(t, async (_filter, _page, id) => [{id:'same-id',user_id:id,prCount:null}], undefined,
    () => new Promise(resolve => pending.push(resolve)));
  await app.switchAccount('other');
  await act(async () => pending[1](new Map([['same-id', 2]])));
  await act(async () => pending[0](new Map([['same-id', 99]])));
  const card=app.tree.root.findByType('WorkoutCard').props.workout;
  assert.equal(card.user_id,'other');
  assert.equal(card.prCount,2);
});

test('a new history filter can paginate while the previous filter has a pending page', async t => {
  const fullPage = (prefix) => Array.from({ length: 20 }, (_, index) => ({
    id: prefix + index, user_id: 'owner'
  }));
  let finishOldPage;
  const app = await setup(t, (filter, page) => {
    if (page === 0) return fullPage(filter.search || 'original-');
    if (filter.search) return [{ id: 'filtered-next', user_id: 'owner' }];
    return new Promise(resolve => { finishOldPage = resolve; });
  });
  await act(async () => { void app.tree.root.findByType('HistoryList').props.onEndReached(); });
  assert.equal(typeof finishOldPage, 'function');
  await app.search('filtered-');
  await app.nextPage();
  const ids = () => app.tree.root.findAllByType('WorkoutCard').map(card => card.props.workout.id);
  assert.ok(ids().includes('filtered-next'));
  await act(async () => finishOldPage([{ id: 'old-next', user_id: 'owner' }]));
  assert.ok(!ids().includes('old-next'));
});

test('a failed send on an earlier workout cannot replace the current comment text', async t => {
  let rejectSend;
  const app = await setup(t, async () => [
    { id: 'first', user_id: 'owner', name: 'First', comments_count: 7 },
    { id: 'second', user_id: 'owner', name: 'Second', comments_count: 3 },
  ], undefined, undefined, undefined, undefined, () => new Promise((_resolve, reject) => { rejectSend = reject; }));
  const cards = () => app.tree.root.findAllByType('WorkoutCard');
  const modal = () => app.tree.root.findByType('Comments').props;
  await act(async () => cards()[0].props.onOpenComments());
  await act(async () => modal().onChangeInput('First draft'));
  await act(async () => modal().onSend());
  await act(async () => modal().onClose());
  await act(async () => cards()[1].props.onOpenComments());
  await act(async () => modal().onChangeInput('Second draft'));
  await act(async () => rejectSend(new Error('Offline')));
  assert.equal(modal().workoutName, 'Second');
  assert.equal(modal().inputValue, 'Second draft');
  assert.equal(modal().isSending, false);
});

test('reopening the workout restores the failed comment when the composer is empty', async t => {
  let rejectSend;
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 1 }],
    async (_id, { offset }) => offset === 0 ? [{ id: 'existing', content: 'Existing comment' }] : [],
    undefined, undefined, undefined, () => new Promise((_resolve, reject) => { rejectSend = reject; }));
  const card = () => app.tree.root.findByType('WorkoutCard').props;
  const modal = () => app.tree.root.findByType('Comments').props;
  await act(async () => card().onOpenComments());
  await act(async () => modal().onChangeInput('Recover this text'));
  await act(async () => modal().onSend());
  await act(async () => modal().onClose());
  await act(async () => card().onOpenComments());
  await act(async () => modal().onLoadMore());
  await act(async () => rejectSend(new Error('Offline')));
  assert.equal(modal().inputValue, 'Recover this text');
  assert.deepEqual(Array.from(modal().comments, comment => comment.id), ['existing']);
  assert.equal(card().commentsCount, 1);
});

test('a page that sees the saved comment before its response keeps the count at one', async t => {
  const saved = { id: 'stored', workout_id: 'workout', user_id: 'owner', content: 'New comment', created_at: '2026-10-19T12:00:00Z' };
  let acceptSend;
  let stored = false;
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 0 }],
    async (_id, { offset }) => stored && offset === 0 ? [saved] : [],
    undefined, undefined, undefined, () => new Promise(resolve => { acceptSend = resolve; }));
  const card = () => app.tree.root.findByType('WorkoutCard').props;
  const modal = () => app.tree.root.findByType('Comments').props;
  await act(async () => card().onOpenComments());
  await act(async () => modal().onChangeInput(saved.content));
  await act(async () => modal().onSend());
  stored = true;
  await act(async () => modal().onClose());
  await act(async () => card().onOpenComments());
  await act(async () => modal().onLoadMore());
  await act(async () => acceptSend(saved));
  assert.deepEqual(Array.from(modal().comments, comment => comment.id), ['stored']);
  assert.equal(card().commentsCount, 1);
});

test('a deferred comment page stays in server order when an optimistic send settles', async t => {
  const page = Promise.withResolvers();
  const send = Promise.withResolvers();
  const oldest = { id: 'old', content: 'Old', created_at: '2026-10-19T10:00:00+00:00' };
  const middle = { id: 'middle', content: 'Middle', created_at: '2026-10-19T10:00:00.000100+00:00' };
  const newest = { id: 'new', content: 'New', created_at: '2026-10-19T10:00:00.000200+00:00' };
  const app = await setup(t, async () => [{ id: 'workout', user_id: 'owner', comments_count: 2 }],
    async (_id, { offset }) => offset === 0 ? [oldest] : page.promise,
    undefined, undefined, undefined, () => send.promise);
  const card = () => app.tree.root.findByType('WorkoutCard').props;
  const modal = () => app.tree.root.findByType('Comments').props;
  await act(async () => card().onOpenComments());
  await act(async () => modal().onLoadMore());
  await act(async () => modal().onChangeInput(newest.content));
  await act(async () => modal().onSend());
  await act(async () => page.resolve([middle]));
  await act(async () => send.resolve(newest));
  assert.deepEqual(Array.from(modal().comments, row => row.id), ['old', 'middle', 'new']);
  assert.equal(card().commentsCount, 3);
});

test('temporarily filtering out a workout preserves its in-flight comment lock', async t => {
  const sent = Promise.withResolvers();
  let sendCalls = 0;
  const app = await setup(t, async filter => filter?.search ? [] : [{ id: 'workout', user_id: 'owner', comments_count: 2 }],
    async () => [], undefined, undefined, undefined, () => { sendCalls++; return sent.promise; });
  const modal = () => app.tree.root.findByType('Comments').props;
  const open = () => act(async () => app.tree.root.findByType('WorkoutCard').props.onOpenComments());
  await open();
  await act(async () => modal().onChangeInput('First'));
  await act(async () => modal().onSend());
  await app.search('another workout');
  await app.search('');
  await open();
  assert.equal(modal().isSending, true);
  await act(async () => modal().onChangeInput('Second'));
  await act(async () => modal().onSend());
  assert.equal(sendCalls, 1);
  await act(async () => sent.resolve({ id: 'first', content: 'First', created_at: '2026-10-19T10:00:00Z' }));
  assert.equal(modal().isSending, false);
  assert.deepEqual(Array.from(modal().comments, row => row.id), ['first']);
});

test('a failed history continuation retries the same page and clears its error on success', async t => {
  const pages = [];
  const app = await setup(t, async (_filter, page, id) => {
    pages.push(page);
    if (page === 0) return Array.from({ length: 20 }, (_, index) => ({ id: 'initial-' + index, user_id: id }));
    if (pages.length === 2) throw Error('Next page unavailable');
    return [{ id: 'second-page', user_id: id }];
  });
  await app.nextPage();
  assert.equal(app.tree.root.findAllByType('Text').some(node => node.props.children === 'Next page unavailable'), true);
  assert.equal(app.tree.root.findAllByType('WorkoutCard').length, 20);
  await app.nextPage();
  assert.deepEqual(pages, [0, 1, 1]);
  assert.equal(app.tree.root.findAllByType('WorkoutCard').length, 21);
  assert.equal(app.tree.root.findAllByType('Text').some(node => node.props.children === 'Next page unavailable'), false);
});

function setupProgress(t, weights, records) {
  return setup(t, undefined, undefined, undefined, undefined, undefined, undefined, weights, records);
}

test('the first measurement is distinct from an empty history', async t => {
  const app = await setupProgress(t, async () => []);
  const labels = app.tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(labels.includes('profile.firstWeight'));
  assert.ok(!labels.includes('profile.trendNeedAnotherEntry'));
});

test('retrying records keeps the measurement and does not reload it', async t => {
  let reads = 0;
  let attempts = 0;
  const app = await setupProgress(t, async () => {
    reads++;
    return [{ id: 'm', weight: 75, recorded_at: '2026-12-01T10:00:00Z' }];
  }, async () => {
    if (++attempts === 1) throw new Error('private service detail');
    return [];
  });
  const records = () => app.tree.root.findByType('Records').props;
  assert.equal(records().error, 'profile.recordsUnavailable');
  assert.ok(app.tree.root.findAllByType('Text').some(node => node.props.children === '75 kg'));
  assert.ok(app.tree.root.findAllByType('Text').some(node => node.props.children === 'profile.trendNeedAnotherEntry'));
  await act(async () => records().onRetry());
  assert.equal(records().error, null);
  assert.equal(attempts, 2);
  assert.equal(reads, 1);
});

test('a failed weight request can recover without fetching trophies again', async t => {
  let attempts = 0;
  let reads = 0;
  const app = await setupProgress(t, async () => {
    if (++attempts === 1) throw new Error('private service detail');
    return [];
  }, async () => { reads++; return [{ exerciseId: 'press' }]; });
  const records = () => app.tree.root.findByType('Records').props;
  assert.equal(records().records.length, 1);
  assert.equal(records().error, null);
  const retry = app.tree.root.findByProps({ accessibilityLabel: 'profile.retryWeight' });
  await act(async () => retry.props.onPress());
  assert.equal(attempts, 2);
  assert.equal(reads, 1);
  assert.ok(app.tree.root.findAllByType('Text').some(node => node.props.children === 'profile.firstWeight'));
});

test('weight and the next entry keep the same hundredths in Portuguese', async t => {
  const app = await setupProgress(t, async () => [
    { id: 'm2', weight: 75.35, recorded_at: '2026-12-02T10:00:00Z' },
    { id: 'm1', weight: 75, recorded_at: '2026-12-01T10:00:00Z' },
  ]);
  assert.ok(app.tree.root.findAllByType('Text').some(node => node.props.children === '75,35 kg'));
  const button = app.tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'profile.logWeightTitle');
  await act(async () => button.props.onPress());
  assert.equal(app.tree.root.findByType('Input').props.value, '75,35');
});
