const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

test('preference changes in one batch persist in order and hydrate together after restart', async t => {
  let value = JSON.stringify({ language: 'en', countWorkingSetsOnly: false });
  const writes = [];
  const languages = [];
  const load = loadSource({
    '@react-native-async-storage/async-storage': {
      getItem: async () => value,
      setItem: async (key, payload) => {
        assert.equal(key, 'lyfttrack:preferences:v1');
        await new Promise(resolve => writes.push({ payload, resolve }));
        value = payload;
      },
    },
    'expo-localization': { getLocales: () => [{ languageCode: 'pt' }] },
    '@/i18n': { changeLanguage: async language => { languages.push(language); } },
  });
  const { PreferencesProvider, usePreferences } = load('app/src/context/PreferencesContext.tsx');
  let preferences;
  function Consumer() { preferences = usePreferences(); return null; }
  const render = key => React.createElement(PreferencesProvider, { key }, React.createElement(Consumer));
  let tree;
  await act(async () => { tree = create(render('first')); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(preferences.language, 'en');
  let language, sets;
  await act(async () => {
    language = preferences.setLanguage('pt');
    sets = preferences.setCountWorkingSetsOnly(true);
  });
  assert.equal(preferences.language, 'pt');
  assert.equal(preferences.countWorkingSetsOnly, true);
  assert.equal(writes.length, 1, 'a newer write started while an older write could still finish last');
  await act(async () => { writes[0].resolve(); await language; });
  assert.equal(writes.length, 2);
  assert.deepEqual(JSON.parse(writes[1].payload), { language: 'pt', countWorkingSetsOnly: true });
  await act(async () => { writes[1].resolve(); await sets; });
  await act(async () => tree.update(render('restarted')));
  assert.equal(preferences.language, 'pt');
  assert.equal(preferences.countWorkingSetsOnly, true);
  assert.equal(preferences.isHydrated, true);
  assert.deepEqual(languages, ['en', 'pt', 'pt']);
});
