const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

async function setup(t, options = {}) {
  const translate = key => key;
  const toast = () => {};
  const animation = new Proxy({}, { get: () => () => animation });
  const exercise = { id: 'exercise', name: 'Bench', muscle_group: 'chest', equipment: 'barbell' };
  const original = { id: 'template', user_id: 'owner', name: 'Original', notes: 'Original notes', created_at: 'now',
    exercises: [{ id: 'relation', order_index: 1, rest_seconds: 90, exercise }] };
  const saves = [];
  const creations = [];
  const second = { ...original, id: 'second', name: 'Second', exercises: [{ ...original.exercises[0], rest_seconds: 45 }] };
  function SectionList({ sections, renderItem, renderSectionHeader, ListHeaderComponent, ListEmptyComponent }) {
    return React.createElement(React.Fragment, null, ListHeaderComponent,
      sections.map((section, sectionIndex) => React.createElement(React.Fragment, { key: section.key ?? sectionIndex },
        renderSectionHeader?.({ section }),
        section.data.map((item, index) => React.createElement(React.Fragment, { key: item.id ?? index }, renderItem({ item, index, section }))))),
      !sections.length ? ListEmptyComponent : null);
  }
  const load = loadSource({
    'react-native': { ActivityIndicator: 'Spinner', Platform: { OS: 'web' }, ScrollView: 'ScrollView', SectionList,
      StyleSheet: { create: x => x }, Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Button', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    'react-native-reanimated': { __esModule: true, default: { View: 'View' }, FadeInDown: animation, FadeInUp: animation, LinearTransition: animation },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': { router: {}, useFocusEffect: cb => React.useEffect(() => cb(), [cb]) },
    'react-i18next': { useTranslation: () => ({ t: translate }) },
    '@/constants/theme': loadSource()('app/src/constants/Colors.ts'),
    '@/constants/Styles': { ACTIVE_OPACITY: 0.8, Radius: {}, Spacing: {} },
    '@/context/PreferencesContext': { usePreferences: () => ({ language: 'pt' }) },
    '@/context/WorkoutContext': { useWorkoutContext: () => ({ hasActiveWorkout: options.hasActiveWorkout ?? false }) },
    '@/context/ToastContext': { useAppToast: () => ({ showToast: toast }) },
    '@/components/common/DismissibleBottomSheet': { DismissibleBottomSheet: ({ visible, children }) => visible ? children : null },
    '@/components/common/ExerciseThumbnail': { ExerciseThumbnail: () => null },
    '@/components/ui/Chip': { Chip: () => null },
    '@/components/common/EmptyState': { EmptyState: () => null },
    '@/services/exerciseCatalogService': { getExercisesCatalog: async () => [exercise], getRecentExerciseIds: async () => [], orderExercisesByIds: x => x },
    '@/services/serviceErrors': { getErrorMessage: e => e.message },
    '@/services/templateService': { getTemplates: async () => [original, second].map(template => ({ ...template, exerciseCount: 1, exerciseNames: [exercise] })),
      getTemplateById: id => options.load ? options.load(id, original, second) : Promise.resolve(id === 'second' ? second : original),
      saveTemplate: async (...args) => { creations.push(args); return original; },
      updateTemplate: async (...args) => { saves.push(args); return options.save ? options.save(...args) : original; } },
    '@/utils/confirmAction': {},
    '@/utils/showAlert': { showAlert() {} },
  });
  const Screen = load('app/app/(tabs)/workout.tsx').default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const button = label => tree.root.findAllByType('Button').find(b => b.props.accessibilityLabel === label);
  const resume = button('workout.minimizedResumeA11y');
  await act(async () => button('workout.templatesModeLabel').props.onPress());
  const edit = index => tree.root.findAllByType('Button').filter(b => b.props.accessibilityLabel === 'workout.editTemplateA11y')[index].props.onPress();
  const name = () => tree.root.findAllByType('Input').find(input => input.props.accessibilityLabel === 'accessibility.templateName');
  return { resume, button, edit, name, saves, creations, original, second };
}

test('an active workout can be resumed and templates can be edited without starting another workout', async t => {
  const { resume, button, edit, name, original } = await setup(t, { hasActiveWorkout: true });
  assert.ok(resume);
  assert.equal(button(original.name).props.disabled, true);
  await act(async () => edit(0));
  assert.equal(name().props.value, original.name);
});

test('saving the template editor passes the snapshot captured when editing began', async t => {
  const { button, edit, name, saves, original } = await setup(t);
  await act(async () => edit(0));
  await act(async () => name().props.onChangeText('Locally edited'));
  await act(async () => button('workout.editTemplate').props.onPress());
  assert.equal(saves.length, 1);
  assert.equal(saves[0][1], 'Locally edited');
  assert.equal(saves[0][3], original);
});

test('a late template load cannot replace the last template opened or the snapshot used to retry', async t => {
  let finishOld;
  let attempts = 0;
  const { button, edit, name, saves, second } = await setup(t, {
    load: (id, original, latest) => id === 'second' ? Promise.resolve(latest) : new Promise(resolve => { finishOld = () => resolve(original); }),
    save: async () => { if (++attempts === 1) throw Error('Temporary failure'); },
  });
  await act(async () => { edit(0); });
  await act(async () => { edit(1); });
  assert.equal(name().props.value, 'Second');
  await act(async () => name().props.onChangeText('Updated second'));
  await act(async () => finishOld());
  assert.equal(name().props.value, 'Updated second');
  await act(async () => button('workout.editTemplate').props.onPress());
  assert.equal(name().props.value, 'Updated second');
  await act(async () => button('workout.editTemplate').props.onPress());
  assert.equal(saves.length, 2);
  for (const [id, title, exercises, snapshot] of saves) {
    assert.equal(id, second.id);
    assert.equal(title, 'Updated second');
    assert.equal(exercises[0].restSeconds, 45);
    assert.equal(snapshot, second);
  }
});

test('creating a model after closing an edit starts with an empty draft', async t => {
  const { button, edit, name, saves, creations } = await setup(t);
  await act(async () => edit(0));
  await act(async () => name().props.onChangeText('Stale edit'));
  await act(async () => button('common.cancel').props.onPress());
  await act(async () => button('workout.createTemplate').props.onPress());
  assert.equal(name().props.value, '');
  await act(async () => name().props.onChangeText('New template'));
  await act(async () => button('accessibility.addSpecificExercise').props.onPress());
  await act(async () => {
    const submit = button('workout.saveTemplate').props.onPress;
    submit();
    submit();
  });
  assert.equal(saves.length, 0);
  assert.equal(creations.length, 1);
  assert.equal(creations[0][0], 'New template');
  assert.deepEqual(Array.from(creations[0][1]), ['exercise']);
});
