const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

test('the workout catalogue leaves exercise rows to the virtualized viewport', async t => {
  const translate = key => key;
  const toast = () => {};
  const animation = new Proxy({}, { get: () => () => animation });
  const catalog = Array.from({ length: 300 }, (_, i) => ({ id: `exercise-${i}`, name: `Bench ${i}`, muscle_group: 'chest', equipment: 'barbell' }));
  function List({ sections, renderItem, ListHeaderComponent, ListEmptyComponent }) {
    return React.createElement(React.Fragment, null, ListHeaderComponent,
      sections.flatMap(s => s.data).slice(0, 3).map(item => React.createElement(React.Fragment, { key: item.id }, renderItem({ item }))),
      !sections.length ? ListEmptyComponent : null);
  }
  const load = loadSource({
    'react-native': { ActivityIndicator: 'Spinner', Platform: { OS: 'web' }, ScrollView: 'ScrollView', SectionList: List,
      StyleSheet: { create: x => x }, Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Button', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    'react-native-reanimated': { __esModule: true, default: { View: 'View' }, FadeInDown: animation, FadeInUp: animation, LinearTransition: animation },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': { router: {}, useFocusEffect: cb => React.useEffect(() => cb(), [cb]) },
    'react-i18next': { useTranslation: () => ({ t: translate }) },
    '@/constants/theme': loadSource()('app/src/constants/Colors.ts'),
    '@/constants/Styles': { ACTIVE_OPACITY: 0.8, Radius: {}, Spacing: {} },
    '@/context/PreferencesContext': { usePreferences: () => ({ language: 'pt' }) },
    '@/context/WorkoutContext': { useWorkoutContext: () => ({ hasActiveWorkout: false }) },
    '@/context/ToastContext': { useAppToast: () => ({ showToast: toast }) },
    '@/components/common/DismissibleBottomSheet': { DismissibleBottomSheet: ({ visible, children }) => visible ? children : null },
    '@/components/common/ExerciseThumbnail': { ExerciseThumbnail: () => React.createElement('Thumbnail') },
    '@/components/ui/Chip': { Chip: () => null },
    '@/components/common/EmptyState': { EmptyState: () => null },
    '@/services/exerciseCatalogService': { getExercisesCatalog: async () => catalog, getRecentExerciseIds: async () => [], orderExercisesByIds: x => x },
    '@/services/serviceErrors': { getErrorMessage: e => e.message },
    '@/services/templateService': { getTemplates: async () => [] },
    '@/utils/confirmAction': {},
    '@/utils/showAlert': {},
  });
  const Screen = load('app/app/(tabs)/workout.tsx').default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const mode = tree.root.findAllByType('Button').find(b => b.props.accessibilityLabel === 'workout.exercisesModeLabel');
  assert.ok(mode);
  await act(async () => mode.props.onPress());
  const list = tree.root.findAllByType(List)[0];
  assert.ok(list, 'catalogue bypassed the native virtualized list');
  assert.equal(list.props.sections.flatMap(s => s.data).length, 300);
  assert.equal(tree.root.findAllByType('Thumbnail').length, 3);
});
test('the active workout picker delegates row rendering to a bounded SectionList', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ts = require('typescript');
  const filename = path.resolve(__dirname, '../../app/app/workout/active.tsx');
  const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let picker;
  function visit(node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      && node.tagName.getText(source) === 'SectionList') {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      if (attributes.some(attr => attr.name.getText(source) === 'sections' && attr.initializer?.getText(source).includes('pickerSections'))) {
        picker = new Map(attributes.map(attr => [attr.name.getText(source), attr.initializer?.getText(source)]));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(picker, 'active workout picker must use SectionList for its exercise rows');
  for (const key of ['initialNumToRender', 'maxToRenderPerBatch', 'windowSize']) {
    assert.match(picker.get(key), /^\{(?:[1-9]|1[0-2])\}$/, key + ' should keep the mounted window bounded');
  }
  assert.ok(picker.has('renderItem'));
  assert.ok(picker.has('renderSectionHeader'));
  assert.ok(picker.has('ListEmptyComponent'));
});


test('shared catalogue projection searches both languages and keeps translated group order', () => {
  const { projectExerciseCatalog } = loadSource()('app/src/utils/exerciseSearch.ts');
  const catalog = [
    { id: 'squat', name: 'Squat', name_pt: 'Agachamento', muscle_group: 'quads', equipment: 'barbell' },
    { id: 'bench', name: 'Bench Press', name_pt: 'Supino', muscle_group: 'chest', equipment: 'barbell', aliases: ['Pressão horizontal'] },
    { id: 'private', name: 'Chest Fly', name_pt: 'Aberturas', muscle_group: 'chest', equipment: 'dumbbell', is_custom: true },
  ];
  const pt = key => ({ 'exercise.muscles.chest': 'Peito', 'exercise.muscles.quadriceps': 'Quadríceps' })[key] ?? key;
  const en = key => ({ 'exercise.muscles.chest': 'Chest', 'exercise.muscles.quadriceps': 'Quads' })[key] ?? key;
  const ids = sections => Array.from(sections.flatMap(section => section.data.map(exercise => exercise.id)));
  for (const [language, translate] of [['pt', pt], ['en', en]]) {
    const project = options => projectExerciseCatalog(catalog, { language, translate, ...options });
    assert.deepEqual(ids(project({ query: 'pressao horizontal' })), ['bench']);
    assert.deepEqual(ids(project({ query: 'Supino', equipment: 'barbell' })), ['bench']);
    assert.deepEqual(ids(project({ query: 'Supino', equipment: 'dumbbell' })), []);
    assert.deepEqual(ids(project({ muscle: 'custom' })), ['private']);
    assert.deepEqual(ids(project({ muscle: 'recent', recentIds: ['absent', 'bench', 'squat'] })), ['bench', 'squat']);
    assert.deepEqual(ids(project({ muscle: 'recent', recentIds: ['squat', 'bench'], query: 'bench' })), ['bench']);
    assert.deepEqual(ids(project({ muscle: 'chest' })), ['bench', 'private']);
    assert.deepEqual(ids(project({})), ['bench', 'private', 'squat']);
  }
  assert.notEqual(projectExerciseCatalog(catalog, {language:'pt',translate:pt})[0].title,
    projectExerciseCatalog(catalog, {language:'en',translate:en})[0].title);
  assert.deepEqual(ids(projectExerciseCatalog(catalog.filter(row => !row.is_custom), { language: 'pt', translate: pt, muscle: 'custom' })), []);
});
