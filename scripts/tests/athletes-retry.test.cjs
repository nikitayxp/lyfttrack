const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

async function setup(t, screen, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  const translate = key => key;
  const load = loadSource({
    'react-native': {
      ActivityIndicator: 'Spinner', Image: 'Image', Platform: { OS: 'web', select: options => options.web ?? options.default },
      RefreshControl: 'RefreshControl', ScrollView: 'ScrollView', StyleSheet: { create: styles => styles },
      Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Button', View: 'View',
    },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': { router: {} },
    'react-i18next': { useTranslation: () => ({ t: translate }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/context/WorkoutContext': { useWorkoutContext: () => ({ hasActiveWorkout: false }) },
    '@/components/common/BackButton': { BackButton: () => null },
    '@/context/ToastContext': { useAppToast: () => ({}) },
    '@/services/socialService': {
      getAllAthletes: options.loadDefault ?? (async () => []),
      getFriends: async () => [],
      getPendingRequests: async () => [],
      getLiveFriendWorkouts: async () => [],
      searchUsers: async query => {
        requests.push(query);
        if (options.search) return options.search(query);
        if (requests.length === 1) throw new Error('Data read timed out. Please try again.');
        return [{ id: 'athlete-id', username: 'trainingmate', relation: 'none' }];
      },
    },
    '@/utils/showAlert': {},
    '@/utils/confirmAction': {},
  });
  const Screen = load('app/app/(tabs)/' + screen + '.tsx').default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const type = value => act(async () => tree.root.findByType('Input').props.onChangeText(value));
  const tick = time => act(async () => t.mock.timers.tick(time));
  const hasText = value => tree.root.findAllByType('Text').some(text => text.props.children === value);
  return { tree, type, tick, requests, hasText };
}

test('athlete search can retry the same query after a read timeout', async t => {
  const { tree, type, tick, requests, hasText } = await setup(t, 'athletes', {
    loadDefault: async () => [{ id: 'default-id', username: 'Default athlete', relation: 'none' }],
  });
  assert.equal(hasText('Default athlete'), true);
  await type('mate');
  await tick(300);
  assert.deepEqual(requests, ['mate']);
  const retry = tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === 'common.retry');
  assert.ok(retry, 'the read error should offer a retry');
  await act(async () => retry.props.onPress());
  assert.deepEqual(requests, ['mate', 'mate']);
  assert.ok(tree.root.findAllByType('Text').some(text => text.props.children === 'trainingmate'));
  assert.equal(tree.root.findAllByType('Button').some(button => button.props.accessibilityLabel === 'common.retry'), false);
});

test('social search releases loading when cleared and ignores results that resolve out of order', async t => {
  const pending = new Map();
  const app = await setup(t, 'social', { search: value => new Promise(resolve => pending.set(value, resolve)) });
  await app.type('older');
  await app.tick(320);
  await app.type('newer');
  await app.tick(320);
  await act(async () => pending.get('newer')([{ id: 'b', username: 'New athlete', relation: 'none' }]));
  await act(async () => pending.get('older')([{ id: 'a', username: 'Old athlete', relation: 'none' }]));
  assert.equal(app.hasText('New athlete'), true);
  assert.equal(app.hasText('Old athlete'), false);
  await app.type('late');
  await app.tick(320);
  await app.type('');
  assert.equal(app.hasText('social.search.startTyping'), true);
  await act(async () => pending.get('late')([{ id: 'c', username: 'Late athlete', relation: 'none' }]));
  assert.equal(app.hasText('Late athlete'), false);
  assert.deepEqual(app.requests, ['older', 'newer', 'late']);
  await app.type('refreshable');
  const refresh = app.tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh;
  await act(async () => { refresh(); });
  await act(async () => pending.get('refreshable')([{ id: 'd', username: 'Current athlete', relation: 'none' }]));
  await app.tick(320);
  assert.equal(app.hasText('Current athlete'), true);
  assert.deepEqual(app.requests, ['older', 'newer', 'late', 'refreshable']);
});

test('returning to the same search in one batch starts a replacement request', async t => {
  const pending = [];
  const app = await setup(t, 'social', { search: value => new Promise(resolve => pending.push(resolve)) });
  await app.type('mate');
  await app.tick(320);
  await act(async () => {
    const change = app.tree.root.findByType('Input').props.onChangeText;
    change('other');
    change('mate');
  });
  await app.tick(320);
  assert.deepEqual(app.requests, ['mate', 'mate']);
  await act(async () => pending[1]([{ id: 'new', username: 'Current athlete', relation: 'none' }]));
  await act(async () => pending[0]([{ id: 'old', username: 'Old athlete', relation: 'none' }]));
  assert.equal(app.hasText('Current athlete'), true);
  assert.equal(app.hasText('Old athlete'), false);
});
