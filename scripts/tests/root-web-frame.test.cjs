const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

function eventTarget(values = {}) {
  const listeners = new Map();
  return Object.assign(values, {
    addEventListener(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
    },
    removeEventListener(name, listener) { listeners.get(name)?.delete(listener); },
    emit(name) { for (const listener of listeners.get(name) ?? []) listener(); },
    get listenerCount() { return [...listeners.values()].reduce((sum, set) => sum + set.size, 0); },
  });
}

async function setup(t, initialWidth = 375, navigator = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }) {
  let segments = ['(auth)', 'sign-in'];
  const bodyClasses = new Set();
  let mounts = 0;
  let changeDraft;
  const css = new Map();
  const style = {
    getPropertyValue: name => css.get(name) ?? '',
    setProperty: (name, value) => css.set(name, value),
    removeProperty: name => css.delete(name),
  };
  const document = {
    documentElement: { style },
    body: { style: {}, classList: {
      toggle(name, enabled) { if (enabled) bodyClasses.add(name); else bodyClasses.delete(name); },
      remove(name) { bodyClasses.delete(name); },
    } },
    getElementById: () => null,
  };
  const viewport = eventTarget({ height: 800 });
  const window = eventTarget({ innerWidth: initialWidth, innerHeight: 800, visualViewport: viewport, navigator,
    location: { pathname: '/callback' }, scrollTo() {} });
  function PreferencesProvider({ children }) {
    const [draft, setDraft] = React.useState('');
    changeDraft = setDraft;
    React.useEffect(() => { mounts++; }, []);
    return React.createElement('SessionProbe', { draft }, children);
  }
  const passthrough = ({ children }) => children;
  const empty = () => null;
  const Stack = Object.assign(passthrough, { Screen: empty });
  const colors = createSourceLoader()('app/src/constants/Colors.ts');
  const load = createSourceLoader({
    'react-native': { View: 'View', ActivityIndicator: empty, Platform: { OS: 'web', select: values => values.web ?? values.default },
      StyleSheet: { create: value => value, absoluteFillObject: {} } },
    'expo-router': { DarkTheme: { colors: {} }, ThemeProvider: passthrough, Stack, useSegments: () => segments, router: { replace() {} } },
    'expo-status-bar': { StatusBar: empty },
    'expo-linear-gradient': { LinearGradient: empty },
    'expo-web-browser': { maybeCompleteAuthSession() {} },
    'react-native-safe-area-context': { SafeAreaProvider: passthrough },
    '@/constants/theme': colors,
    '@/services/authService': { applyPendingTermsAcceptance: async () => {} },
    '@/services/authSetup': { needsUsernameReview: () => false, needsOptionalOnboarding: () => false },
    '@/services/supabase': { isDeletedAuthAccount: async () => false, subscribeDeletedAuthAccounts: () => () => {}, supabase: { auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    } } },
    '@/components/ui/flow-field-background': { __esModule: true, default: 'FlowBackground' },
    '@/components/ui/SplashLoader': { SplashLoader: empty },
    '@/components/workout/MinimizedWorkoutBar': { MinimizedWorkoutBar: empty },
    '@/components/common/AppToastHost': { AppToastHost: empty },
    '@/components/common/ConfirmHost': { ConfirmHost: empty },
    '@/context/PreferencesContext': { PreferencesProvider },
    '@/context/ConfirmContext': { ConfirmProvider: passthrough },
    '@/context/ToastContext': { ToastProvider: passthrough },
    '@/context/WorkoutContext': { WorkoutProvider: passthrough },
  }, { window, document });
  const Root = load('app/app/_layout.tsx').default;
  let tree;
  await act(async () => { tree = create(React.createElement(Root)); });
  t.after(async () => { if (tree) await act(async () => tree.unmount()); });
  return {
    css, viewport, window, bodyClasses,
    get background() { return tree.root.findAllByType('FlowBackground')[0]; },
    get hasDeviceFrame() { return tree.root.findAllByProps({ testID: 'app-device-frame' }).length > 0; },
    async navigate(nextSegments) {
      segments = nextSegments;
      await act(async () => tree.update(React.createElement(Root)));
    },
    get mounts() { return mounts; },
    get draft() { return tree.root.findByType('SessionProbe').props.draft; },
    get shellHeight() {
      const shell = tree.root.findAllByType('View').find(node => node.props.testID === 'app-web-shell');
      return Object.assign({}, ...shell.props.style.filter(Boolean)).height;
    },
    async typeDraft(value) { await act(async () => changeDraft(value)); },
    async resize(nextWidth, visualHeight = viewport.height) {
      await act(async () => {
        window.innerWidth = nextWidth;
        viewport.height = visualHeight;
        window.emit('resize');
        viewport.emit('resize');
        tree.update(React.createElement(Root));
      });
    },
    async pan(top) {
      await act(async () => {
        viewport.offsetTop = top;
        viewport.emit('scroll');
      });
    },
    async unmount() { await act(async () => tree.unmount()); tree = null; },
  };
}

test('resizing the desktop frame retains the mounted app and unsaved input', async t => {
  const screen = await setup(t);
  await screen.typeDraft('unsent comment');
  await screen.resize(1280);
  assert.equal(screen.draft, 'unsent comment');
  await screen.resize(375);
  assert.equal(screen.draft, 'unsent comment');
  assert.equal(screen.mounts, 1);
});

test('the active workout and its portals use the same phone frame at desktop widths', async t => {
  const screen = await setup(t, 1036);
  const background = screen.background;
  assert.ok(background);
  const frameClass = 'desktop-mockup-active';
  assert.equal(screen.bodyClasses.has(frameClass), true);
  await screen.navigate(['workout', 'active']);
  assert.ok(screen.background === background);
  assert.equal(screen.hasDeviceFrame, true);
  assert.equal(screen.bodyClasses.has(frameClass), true);
  await screen.resize(375);
  assert.equal(screen.hasDeviceFrame, true);
  assert.equal(screen.bodyClasses.has(frameClass), true);
});

test('a phone browser stays full viewport in landscape and on the active workout route', async t => {
  const phone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' };
  const screen = await setup(t, 1024, phone);
  assert.equal(screen.hasDeviceFrame, false);
  assert.equal(screen.background, undefined);
  assert.equal(screen.bodyClasses.has('desktop-mockup-active'), false);
  await screen.navigate(['workout', 'active']);
  await screen.resize(390);
  assert.equal(screen.hasDeviceFrame, false);
  assert.equal(screen.background, undefined);
});

test('an Android tablet keeps the phone frame in a narrow split view', async t => {
  const tablet = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Tablet) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' };
  const screen = await setup(t, 540, tablet);
  assert.equal(screen.hasDeviceFrame, true);
  assert.equal(screen.bodyClasses.has('desktop-mockup-active'), true);
});

test('a visual-only keyboard resize publishes the same visible height for body portals', async t => {
  const screen = await setup(t);
  await screen.resize(375, 400);
  assert.equal(screen.window.innerHeight, 800);
  assert.equal(screen.shellHeight, 400);
  assert.equal(screen.css.get('--app-visible-viewport-height'), '400px');
  await screen.resize(375, 800);
  assert.equal(screen.css.get('--app-visible-viewport-height'), '800px');
  await screen.unmount();
  assert.equal(screen.css.has('--app-visible-viewport-height'), false);
  assert.equal(screen.viewport.listenerCount, 0);
});

test('a wide browser with a virtual keyboard also uses the visible viewport', async t => {
  const screen = await setup(t, 1280);
  await screen.resize(1280, 400);
  assert.equal(screen.shellHeight, 400);
  assert.equal(screen.css.get('--app-visible-viewport-height'), '400px');
});

test('visual viewport panning updates portal position without a layout or height resize', async t => {
  const screen = await setup(t);
  await screen.pan(120);
  assert.equal(screen.window.innerHeight, 800);
  assert.equal(screen.viewport.height, 800);
  assert.equal(screen.shellHeight, 800);
  assert.equal(screen.css.get('--app-visible-viewport-top'), '120px');
  await screen.pan(0);
  assert.equal(screen.css.get('--app-visible-viewport-top'), '0px');
  await screen.unmount();
  assert.equal(screen.css.has('--app-visible-viewport-top'), false);
});
