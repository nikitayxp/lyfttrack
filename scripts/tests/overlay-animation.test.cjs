const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

function setup(platform = 'web', { hasDocument = true } = {}) {
  let toast = null;
  let dismissed = 0;
  const sharedValues = [];
  const animations = [];
  const portalNodes = [];
  const keyListeners = new Set();
  const body = {
    style: { overscrollBehaviorY: 'auto', overflow: 'visible' },
    children: [],
    append(node) {
      node.parentNode?.removeChild(node);
      this.children.push(node);
      node.parentNode = this;
    },
    removeChild(node) {
      this.children = this.children.filter(child => child !== node);
      node.parentNode = null;
    },
  };
  const document = {
    body,
    documentElement: { style: { overscrollBehaviorY: 'auto' } },
    addEventListener(name, callback) { if (name === 'keydown') keyListeners.add(callback); },
    removeEventListener(name, callback) { if (name === 'keydown') keyListeners.delete(callback); },
    createElement() {
      const node = { style: {}, attributes: {}, parentNode: null, setAttribute(name, value) { this.attributes[name] = value; } };
      portalNodes.push(node);
      return node;
    },
  };
  const dismissToast = () => { dismissed++; };
  const load = createSourceLoader({
    'react-native': {
      View: 'View', Text: 'Text', Pressable: 'Pressable', TouchableOpacity: 'Button',
      ActivityIndicator: 'Spinner', Modal: 'Modal',
      Platform: { OS: platform, select: values => values[platform] ?? values.default },
      StyleSheet: { create: styles => styles, absoluteFill: {} },
    },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: 'AnimatedView' },
      useSharedValue(initial) {
        return React.useState(() => {
          let current = initial;
          const value = { get: () => current, set: next => { current = next; } };
          sharedValues.push(value);
          return value;
        })[0];
      },
      useAnimatedStyle: fn => fn(),
      withTiming(target, options, complete) {
        animations.push({ target, duration: options.duration, complete });
        return target;
      },
      withSpring: target => target,
      cancelAnimation() {},
      runOnJS: fn => fn,
      Easing: { cubic: 'cubic', quad: 'quad', out: value => value, in: value => value },
    },
    'react-native-gesture-handler': {
      GestureHandlerRootView: 'GestureRoot', GestureDetector: 'GestureDetector',
      Gesture: { Pan: () => {
        const gesture = {};
        for (const name of ['enabled', 'activeOffsetY', 'failOffsetX', 'onUpdate', 'onEnd']) {
          gesture[name] = value => { gesture[`${name}Value`] = value; return gesture; };
        }
        return gesture;
      } },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    'react-dom': { createPortal: (children, target) => React.createElement('Portal', { target }, children) },
    '@/context/ToastContext': { useAppToast: () => ({ toast, dismissToast }) },
  }, { document: hasDocument ? document : undefined });
  return {
    load, sharedValues, animations, portalNodes, document, keyListeners,
    setToast(value) { toast = value; },
    get dismissed() { return dismissed; },
  };
}

test('native toast uses the shared-value accessors and keeps swipe dismissal', async t => {
  const fixture = setup('android');
  fixture.setToast({ message: 'Saved', tone: 'info' });
  const { AppToastHost } = fixture.load('app/src/components/common/AppToastHost.tsx');
  let tree;
  await act(async () => { tree = create(React.createElement(AppToastHost)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(fixture.sharedValues[0].get(), 0);
  const gesture = tree.root.findByType('GestureDetector').props.gesture;
  await act(async () => gesture.onEndValue({ translationX: 80, velocityX: 0, translationY: 0, velocityY: 0 }));
  assert.equal(fixture.dismissed, 1);
  fixture.setToast(null);
  await act(async () => tree.update(React.createElement(AppToastHost)));
  assert.equal(fixture.sharedValues[0].get(), 1);
  assert.equal(tree.toJSON(), null);
});

test('web toast reuses its portal and removes it after dismissal or unmount', async t => {
  const fixture = setup();
  const { AppToastHost } = fixture.load('app/src/components/common/AppToastHost.web.tsx');
  let tree;
  await act(async () => { tree = create(React.createElement(AppToastHost)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(fixture.document.body.children.length, 0);
  fixture.setToast({ message: 'First' });
  await act(async () => tree.update(React.createElement(AppToastHost)));
  const node = tree.root.findByType('Portal').props.target;
  assert.equal(fixture.document.body.children[0], node);
  fixture.setToast({ message: 'Second' });
  await act(async () => tree.update(React.createElement(AppToastHost)));
  assert.equal(fixture.portalNodes.length, 1);
  assert.equal(tree.root.findByType('Portal').props.target, node);
  fixture.setToast(null);
  await act(async () => tree.update(React.createElement(AppToastHost)));
  assert.equal(fixture.document.body.children.length, 0);
  fixture.setToast({ message: 'Third' });
  await act(async () => tree.update(React.createElement(AppToastHost)));
  await act(async () => tree.unmount());
  assert.equal(fixture.document.body.children.length, 0);
});

test('web confirmation keeps its fade-out and detaches the portal after closing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fixture = setup();
  const { ConfirmModal } = fixture.load('app/src/components/common/ConfirmModal.web.tsx');
  const props = { visible: true, title: 'Confirm', confirmLabel: 'Save', cancelLabel: 'Cancel', onConfirm() {}, onCancel() {} };
  let tree;
  await act(async () => { tree = create(React.createElement(ConfirmModal, props)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(fixture.document.body.children.length, 1);
  assert.equal(fixture.portalNodes[0].attributes.role, 'dialog');
  await act(async () => tree.update(React.createElement(ConfirmModal, { ...props, visible: false })));
  assert.equal(fixture.document.body.children.length, 1);
  await act(async () => t.mock.timers.tick(140));
  assert.equal(tree.toJSON(), null);
  assert.equal(fixture.document.body.children.length, 0);
});

test('web overlays keep their layers and leave no nodes after a rapid close and reopen', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fixture = setup();
  const { AppToastHost } = fixture.load('app/src/components/common/AppToastHost.web.tsx');
  const { ConfirmModal } = fixture.load('app/src/components/common/ConfirmModal.web.tsx');
  let cancelled = 0;
  const props = { visible: true, title: 'Confirm', confirmLabel: 'Save', cancelLabel: 'Cancel',
    onConfirm() {}, onCancel() { cancelled++; } };
  const render = visible => React.createElement(React.Fragment, null,
    React.createElement(ConfirmModal, { ...props, visible }),
    React.createElement(AppToastHost));
  let tree;
  await act(async () => { tree = create(render(true)); });
  fixture.setToast({ message: 'Saved', tone: 'info' });
  await act(async () => tree.update(render(false)));
  await act(async () => tree.update(render(true)));
  await act(async () => t.mock.timers.tick(140));
  const [dialog, toast] = fixture.document.body.children;
  assert.equal(fixture.document.body.children.length, 2);
  assert.equal(dialog.attributes.role, 'dialog');
  assert.ok(Number(toast.style.zIndex) > Number(dialog.style.zIndex));
  assert.equal(fixture.keyListeners.size, 1);
  for (const listener of fixture.keyListeners) listener({ key: 'Escape' });
  assert.equal(cancelled, 1);
  await act(async () => tree.unmount());
  assert.deepEqual(fixture.document.body.children, []);
  assert.equal(fixture.keyListeners.size, 0);
});

test('web overlays can render when there is no document', async () => {
  const fixture = setup('web', { hasDocument: false });
  fixture.setToast({ message: 'Saved', tone: 'info' });
  const { AppToastHost } = fixture.load('app/src/components/common/AppToastHost.web.tsx');
  const { ConfirmModal } = fixture.load('app/src/components/common/ConfirmModal.web.tsx');
  let tree;
  await act(async () => {
    tree = create(React.createElement(React.Fragment, null,
      React.createElement(ConfirmModal, { visible: true, title: 'Confirm', onCancel() {} }),
      React.createElement(AppToastHost)));
  });
  assert.equal(tree.toJSON(), null);
  await act(async () => tree.unmount());
});

test('bottom sheet enables input after entry and restores body scrolling after exit', async t => {
  const fixture = setup();
  const { DismissibleBottomSheet } = fixture.load('app/src/components/common/DismissibleBottomSheet.tsx');
  const props = { visible: true, onClose() {}, children: 'Content' };
  let tree;
  await act(async () => { tree = create(React.createElement(DismissibleBottomSheet, props)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(fixture.document.body.style.overflow, 'hidden');
  assert.ok(tree.root.findAllByType('AnimatedView').some(view => view.props.pointerEvents === 'none'));
  const enter = fixture.animations.find(animation => animation.duration === 220 && animation.complete);
  await act(async () => enter.complete(true));
  assert.ok(tree.root.findAllByType('AnimatedView').some(view => view.props.pointerEvents === 'auto'));
  assert.equal(tree.root.findByType('Modal').props.onRequestClose, props.onClose);
  await act(async () => tree.update(React.createElement(DismissibleBottomSheet, { ...props, dismissible: false })));
  assert.equal(tree.root.findByType('Modal').props.onRequestClose, undefined);
  assert.equal(tree.root.findByType('Pressable').props.disabled, true);
  assert.ok(tree.root.findAllByType('GestureDetector').every(node => node.props.gesture.enabledValue === false));
  await act(async () => tree.update(React.createElement(DismissibleBottomSheet, { ...props, visible: false })));
  const exit = fixture.animations.find(animation => animation.target === 300 && animation.complete);
  await act(async () => exit.complete(true));
  assert.equal(tree.toJSON(), null);
  assert.equal(fixture.document.body.style.overflow, 'visible');
  assert.equal(fixture.document.documentElement.style.overscrollBehaviorY, 'auto');
});
