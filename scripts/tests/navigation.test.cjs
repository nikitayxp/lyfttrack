const assert = require('node:assert/strict');
const { test } = require('node:test');
const createSourceLoader = require('./load-source.cjs');

test('back uses internal history and replaces direct links with the route fallback', () => {
  let hasHistory = true;
  const calls = [];
  const router = {
    canGoBack: () => hasHistory,
    back: () => calls.push('back'),
    replace: route => calls.push(route),
  };
  const { goBack } = createSourceLoader({ 'expo-router': { router } })('app/src/utils/navigation.ts');
  goBack('/(auth)/sign-up');
  hasHistory = false;
  goBack('/(auth)/sign-up');
  goBack('/(tabs)/profile');
  assert.deepEqual(calls, ['back', '/(auth)/sign-up', '/(tabs)/profile']);
});
