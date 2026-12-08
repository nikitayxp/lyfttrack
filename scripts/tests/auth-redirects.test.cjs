const assert = require('node:assert/strict');
const { test } = require('node:test');
const createSourceLoader = require('./load-source.cjs');

const config = {
  EXPO_PUBLIC_AUTH_WEB_URL: ' https://auth.example.test/ ',
  EXPO_PUBLIC_SITE_URL: 'https://site.example.test/',
  EXPO_PUBLIC_PASSWORD_RESET_REDIRECT: 'https://recovery.example.test/return',
  EXPO_PUBLIC_EMAIL_CHANGE_REDIRECT: 'https://change.example.test/return',
};

function setup({ platform = 'web', dev = false, origin, env = config } = {}) {
  return createSourceLoader({
    'expo-linking': { createURL: path => 'lyfttrack://' + path },
    'react-native': { Platform: { OS: platform } },
    get ['@/services/supabase']() { throw Error('Redirects must not load the data client'); },
  }, {
    process: { env },
    __DEV__: dev,
    window: origin ? { location: { origin } } : undefined,
  })('app/src/services/authRedirects.ts');
}

test('the auth redirect policy preserves LAN, development and deployed browser return destinations', () => {
  const cases = [
    { dev: true, origin: 'http://localhost:18181', reset: 'http://localhost:8081/reset-password', google: 'http://localhost:18181/callback' },
    { dev: true, origin: 'http://desktop-box:8081', reset: 'http://localhost:8081/reset-password', google: 'http://desktop-box:8081/callback' },
    { dev: false, origin: 'http://192.0.2.1:8081', reset: 'http://192.0.2.1:8081/reset-password', google: 'http://192.0.2.1:8081/callback' },
    { dev: false, origin: 'https://preview.example.test/', reset: 'https://preview.example.test/reset-password', google: 'https://preview.example.test/callback' },
  ];
  for (const { dev, origin, reset, google } of cases) {
    const policy = setup({ dev, origin });
    assert.equal(policy.getGoogleOAuthRedirectTo(), google);
    assert.equal(policy.getPasswordResetRedirectTo(), reset);
    assert.equal(policy.getEmailChangeRedirectTo(), config.EXPO_PUBLIC_EMAIL_CHANGE_REDIRECT);
  }
  assert.equal(setup({ dev: true }).getGoogleOAuthRedirectTo(), 'http://localhost:8081/callback');
  assert.equal(setup().getGoogleOAuthRedirectTo(), 'https://auth.example.test/callback');
});

test('native redirects keep the callback scheme and ignore localhost overrides', () => {
  for (const platform of ['android', 'ios']) {
    const native = setup({ platform });
    assert.equal(native.getGoogleOAuthRedirectTo(), 'lyfttrack://callback');
    assert.equal(native.getPasswordResetRedirectTo(), config.EXPO_PUBLIC_PASSWORD_RESET_REDIRECT);
  }
  const fallback = setup({ platform: 'android', env: {
    ...config,
    EXPO_PUBLIC_PASSWORD_RESET_REDIRECT: 'http://127.0.0.1:8081/reset-password',
    EXPO_PUBLIC_EMAIL_CHANGE_REDIRECT: 'http://localhost:8081/sign-in',
    EXPO_PUBLIC_AUTH_WEB_URL: 'http://localhost:8081',
  } });
  assert.equal(fallback.getPasswordResetRedirectTo(), 'https://site.example.test/reset-password');
  assert.equal(fallback.getEmailChangeRedirectTo(), 'https://site.example.test/sign-in');
  assert.equal(setup({ env: {} }).getGoogleOAuthRedirectTo(), 'https://lyfttrack-app.vercel.app/callback');
});
