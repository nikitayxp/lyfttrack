const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { create, act } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

test('motion preference uses a stable server snapshot and follows live changes', async t => {
  let matches = true;
  const listeners = new Set();
  const media = {
    get matches() { return matches; },
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  };
  const load = createSourceLoader({}, { window: { matchMedia: () => media } }, 'site');
  const { useReducedMotion } = load('site/src/lib/use-reduced-motion.ts');
  function Consumer() {
    const reduced = useReducedMotion();
    return React.createElement('p', null, String(reduced));
  }
  assert.equal(renderToString(React.createElement(Consumer)), '<p>false</p>');
  let tree;
  await act(async () => { tree = create(React.createElement(Consumer)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(tree.root.findByType('p').children.join(''), 'true');
  await act(async () => { matches = false; listeners.forEach(listener => listener()); });
  assert.equal(tree.root.findByType('p').children.join(''), 'false');
});
