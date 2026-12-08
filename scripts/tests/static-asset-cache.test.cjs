const assert = require('node:assert/strict');
const { test } = require('node:test');
const { matches, cacheHeaders, matchingRewrites } = require('../verify-web-cache.cjs');
const config = require('../../app/vercel.json');

test('missing hashed scripts cannot fall through to the SPA document', () => {
  const path = '/_expo/static/js/web/missing-00000000000000000000000000000000.js';
  assert.ok(cacheHeaders(path).length);
  assert.equal(matchingRewrites(path).length, 0);
});

test('unhashed paths are not given asset cache headers', () => {
  for (const path of ['/_expo/static/js/web/entry.js', '/_expo/static/js/web/[id].js', '/_expo/static/js/web/entry-abcd.js', '/profile.html', '/assets/image.png']) {
    assert.deepEqual(cacheHeaders(path), [], path);
  }
});

test('training and authentication responses set browser security headers', () => {
  const paths = ['/', '/profile', '/sign-in', '/sign-up', '/callback', '/reset-password', '/verify'];
  const required = {
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };

  for (const path of paths) {
    const headers = Object.fromEntries(config.headers
      .filter(rule => matches(rule.source, path))
      .flatMap(rule => rule.headers)
      .map(({ key, value }) => [key.toLowerCase(), value]));

    for (const [key, value] of Object.entries(required)) {
      assert.equal(headers[key], value, path + ' ' + key);
    }
  }
});
