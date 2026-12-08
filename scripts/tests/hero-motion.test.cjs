const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

test('changing motion preference preserves the pinned hero root and cleans its animation', async t => {
  let reduced = false;
  let reverted = 0;
  const empty = () => null;
  const replacements = {
    'next/link': 'a',
    '@/components/home/workout-showcase': { WorkoutPreview: empty, ShowcaseDescription: empty },
    'lucide-react': { Activity: empty, Dumbbell: empty, Layers: empty, Rocket: empty, TrendingUp: empty },
    sonner: { toast() {} },
    gsap: { gsap: { registerPlugin() {}, context: () => ({ revert: () => { reverted++; } }) } },
    'gsap/ScrollTrigger': { ScrollTrigger: {} },
    '@/components/ui/flow-field-background': { __esModule: true, default: empty },
    '@/lib/use-reduced-motion': { useReducedMotion: () => reduced },
    '@/lib/utils': { cn: (...parts) => parts.filter(Boolean).join(' ') },
  };
  const load = createSourceLoader(replacements, {
    window: { innerWidth: 390, innerHeight: 844, addEventListener() {}, removeEventListener() {} },
    cancelAnimationFrame() {},
  }, 'site');
  const { CinematicHero: Hero } = load('site/src/components/ui/cinematic-hero.tsx');
  let tree;
  await act(async () => { tree = create(React.createElement(Hero)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(tree.toJSON().type, 'div');
  await act(async () => { reduced = true; tree.update(React.createElement(Hero)); });
  assert.equal(tree.toJSON().type, 'div');
  assert.equal(reverted, 1);
  assert.equal(tree.root.findAllByType('canvas').length, 0);
  assert.equal(tree.root.findByType('a').props.href, 'https://lyfttrack-app.vercel.app/');
});
