const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const loadSource = require('./load-source.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;

for (const [screen, section] of [['sign-in', 'signIn'], ['sign-up', 'signUp']]) {
  test(`${screen} records terms before Google, reports failures and allows retry`, async t => {
    let acceptTerms, attempts = 0;
    const events = [];
    const termsPending = new Promise(resolve => { acceptTerms = resolve; });
    const passthrough = ({ children }) => children;
    const native = Object.fromEntries(['KeyboardAvoidingView', 'ScrollView', 'Text', 'TextInput', 'TouchableOpacity', 'View', 'ActivityIndicator'].map(name => [name, name]));
    const load = loadSource({
      'react-native': { ...native, Platform: { OS: 'ios', select: values => values.default }, StyleSheet: { create: value => value } },
      '@expo/vector-icons': { AntDesign: 'AntDesign', Ionicons: 'Ionicons' },
      'expo-router': { router: {}, useNavigation: () => ({}), useFocusEffect: () => {} },
      'react-i18next': { useTranslation: () => ({ t: key => key }) },
      '@/components/auth/AuthAmbientGlow': { AuthAmbientGlow: passthrough },
      '@/components/auth/AuthFeedback': { AuthFeedback: ({ feedback }) => feedback?.message ?? null },
      '@/components/auth/PasswordRequirements': { PasswordRequirements: () => null },
      '@/components/auth/AuthLanguageToggle': { AuthLanguageToggle: () => null },
      '@/components/ui/AppButton': { AppButton: 'AppButton' },
      '@/services/authService': {
        markTermsAcceptedForOAuth: async () => { events.push('terms'); await termsPending; },
        startGoogleOAuth: async () => {
          events.push('start');
          const error = ['oauth-cancelled', 'oauth-insecure-context', 'oauth-start-failed'][attempts++];
          if (error) throw Error(error);
        },
      },
      '@/services/profileService': { checkUsernameAvailability: async () => true },
      '@/services/signUpDraft': { loadSignUpDraft: async () => null },
      '@/services/authRedirects': { getPasswordResetRedirectTo: () => 'https://app.example.test/reset-password' },
      '@/services/supabase': { supabase: { auth: {} } },
    });
    const Screen = load(`app/app/(auth)/${screen}.tsx`).default;
    let tree;
    await act(async () => { tree = create(React.createElement(Screen)); });
    t.after(async () => { await act(async () => tree.unmount()); });
    const button = () => tree.root.findAllByType('TouchableOpacity').find(node => /continueWithGoogle/.test(node.props.accessibilityLabel || ''));
    assert.equal(tree.root.findByType('KeyboardAvoidingView').props.behavior, 'padding');
    assert.equal(tree.root.findByType('ScrollView').props.keyboardShouldPersistTaps, 'handled');
    assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === 'auth.' + section + '.title'));
    await act(async () => { void button().props.onPress(); void button().props.onPress(); });
    assert.deepEqual(events, ['terms']);
    assert.equal(button().props.disabled, true);
    assert.equal(button().findAllByType('ActivityIndicator').length, 1);
    await act(async () => acceptTerms());
    assert.equal(button().props.disabled, false);
    assert.deepEqual(events, ['terms', 'start']);
    assert.match(JSON.stringify(tree.toJSON()), new RegExp('auth\\.' + section + '\\.googleCancelled'));
    await act(async () => button().props.onPress());
    assert.match(JSON.stringify(tree.toJSON()), /auth\.googleSecureContext/);
    await act(async () => button().props.onPress());
    assert.match(JSON.stringify(tree.toJSON()), new RegExp('auth\\.' + section + '\\.googleError'));
    await act(async () => button().props.onPress());
    assert.equal(button().props.disabled, false);
    assert.equal(attempts, 4);
  });
}
