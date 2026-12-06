const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

test('exercise creation validates required fields, locks duplicate taps and preserves a failed draft', async t => {
  const calls = [];
  const alerts = [];
  const created = [];
  const close = () => created.push('closed');
  const translate = key => ({ 'exercise.muscles.chest': 'Peito', 'exercise.equipment.barbell': 'Barra' })[key] ?? key;
  const load = loadSource({
    'react-native': { ActivityIndicator: 'Spinner', Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Button', View: 'View', StyleSheet: { create: value => value } },
    'react-i18next': { useTranslation: () => ({ t: translate }) },
    '@/components/common/DismissibleBottomSheet': { DismissibleBottomSheet: ({ children }) => children },
    '@/context/ToastContext': { useAppToast: () => ({ showToast() {} }) },
    '@/constants/Styles': { ACTIVE_OPACITY: 0.8, Radius: {} },
    '@/services/exerciseCatalogService': {
      createExercise: input => new Promise((resolve, reject) => calls.push({ input, resolve, reject })),
    },
    '@/services/workoutService': { getErrorMessage: error => error.message },
    '@/utils/showAlert': { showAlert: (_toast, title, message) => alerts.push([title, message]) },
  });
  const { CustomExerciseSheet } = load('app/src/components/common/CustomExerciseSheet.tsx');
  let tree;
  await act(async () => { tree = create(React.createElement(CustomExerciseSheet, {
    visible: true, onClose: close, onCreated: exercise => created.push(exercise),
  })); });
  t.after(() => act(async () => tree.unmount()));
  const button = name => tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === name);
  const submit = () => button('common.create').props.onPress();
  const input = () => tree.root.findByType('Input').props;
  await act(async () => { submit(); });
  await act(async () => input().onChangeText('  Supino meu  '));
  await act(async () => { submit(); });
  await act(async () => button('Peito').props.onPress());
  await act(async () => { submit(); });
  await act(async () => button('Barra').props.onPress());
  assert.deepEqual(alerts.map(([, message]) => message), [
    'validation.exerciseNameRequired', 'validation.selectMuscleGroup', 'validation.selectEquipment',
  ]);
  assert.equal(calls.length, 0);
  await act(async () => { submit(); submit(); });
  assert.equal(calls.length, 1);
  assert.equal(button('common.create').props.disabled, true);
  assert.deepEqual({ ...calls[0].input }, { name: 'Supino meu', muscleGroup: 'chest', equipment: 'barbell' });
  await act(async () => calls[0].reject(new Error('Offline')));
  assert.equal(input().value, '  Supino meu  ');
  assert.deepEqual(alerts.at(-1), ['exercise.errors.create', 'Offline']);
  assert.deepEqual(created, []);
  await act(async () => { submit(); });
  const exercise = { id: 'my-exercise' };
  await act(async () => calls[1].resolve(exercise));
  assert.deepEqual(created, ['closed', exercise]);
  assert.equal(input().value, '');
});
