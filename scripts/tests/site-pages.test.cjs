const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const createSourceLoader = require('./load-source.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

function loadSite(environment = {}, replacements = {}) {
  return createSourceLoader({
    'next/link': { __esModule: true, default: 'a' },
    'next/navigation': { useSearchParams: () => new URLSearchParams(environment.window?.location?.search) },
    ...replacements,
  }, environment, 'site');
}

test('blog resolves promised route parameters and rejects unknown posts', async () => {
  const load = loadSite({}, {
    'next/navigation': { notFound() { throw Error('NOT_FOUND'); } },
    '@/components/blog/blog-article-view': { BlogArticleView: () => null },
  });
  const Page = load('site/src/app/blog/[slug]/page.tsx').default;
  const article = await Page({ params: Promise.resolve({ slug: 'active-workout-system' }) });
  assert.equal(article.props.post.slug, 'active-workout-system');
  await assert.rejects(async () => Page({ params: Promise.resolve({ slug: 'missing' }) }), /NOT_FOUND/);
});

test('English legal documents keep their language when switching documents or returning home', async t => {
  const values = new Map();
  const document = { documentElement: { lang: 'pt-PT' } };
  const window = {
    location: { href: 'http://localhost/termos?lang=en', search: '?lang=en' },
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    addEventListener() {}, removeEventListener() {},
    history: { replaceState() {} },
  };
  const load = loadSite({ window, document });
  const { SiteLanguageProvider } = load('site/src/lib/use-site-language.ts');
  const { LegalDocumentView } = load('site/src/components/legal/legal-document-view.tsx');
  const { TERMS_OF_SERVICE } = load('site/src/lib/legal.ts');
  let tree;
  await act(async () => { tree = create(React.createElement(SiteLanguageProvider, { initialLanguage: 'en' }, React.createElement(LegalDocumentView, { document: TERMS_OF_SERVICE }))); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const links = tree.root.findAllByType('a').map(link => link.props.href);
  assert.ok(links.includes('/privacidade?lang=en'));
  assert.ok(links.includes('/?lang=en'));
  assert.equal(document.documentElement.lang, 'en');
});

test('cookie consent follows language changes and essential-only never enables optional categories', async t => {
  const values = new Map();
  const listeners = new Map();
  const window = {
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    addEventListener(name, listener) {
      const callbacks = listeners.get(name) ?? new Set();
      callbacks.add(listener);
      listeners.set(name, callbacks);
    },
    removeEventListener: (name, listener) => listeners.get(name)?.delete(listener),
    dispatchEvent: event => listeners.get(event.type)?.forEach(listener => listener(event)),
  };
  const document = { documentElement: {} };
  const load = loadSite({ window, document, CustomEvent: class { constructor(type) { this.type = type; } } });
  const { SiteLanguageProvider, useSiteLanguage } = load('site/src/lib/use-site-language.ts');
  const { CookieConsentBanner } = load('site/src/components/ui/cookie-consent-banner.tsx');
  let changeLanguage;
  function Controls() {
    [, changeLanguage] = useSiteLanguage();
    return null;
  }
  let tree;
  await act(async () => { tree = create(React.createElement(SiteLanguageProvider, { initialLanguage: 'pt' }, React.createElement(Controls), React.createElement(CookieConsentBanner))); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(tree.root.findByProps({ role: 'dialog' }).props['aria-label'], 'Consentimento de cookies');
  await act(async () => changeLanguage('en'));
  assert.equal(tree.root.findByProps({ role: 'dialog' }).props['aria-label'], 'Cookie consent');
  const essential = tree.root.findAllByType('button').find(button => button.children.join('') === 'Essential only');
  assert.ok(essential);
  await act(async () => essential.props.onClick());
  assert.equal(tree.root.findAllByProps({ role: 'dialog' }).length, 0);
  const key = 'lyfttrack.cookie.consent';
  const record = JSON.parse(values.get(key));
  assert.deepEqual(record.preferences, { essential: true, analytics: false, marketing: false });
  await act(async () => {
    values.set(key, JSON.stringify({ ...record, version: 1 }));
    window.dispatchEvent({ type: 'storage', key, storageArea: window.localStorage });
  });
  assert.equal(tree.root.findByProps({ role: 'dialog' }).props['aria-label'], 'Cookie consent');
  await act(async () => {
    values.set(key, JSON.stringify(record));
    window.dispatchEvent({ type: 'storage', key, storageArea: window.localStorage });
  });
  assert.equal(tree.root.findAllByProps({ role: 'dialog' }).length, 0);
});

test('cookie consent stays usable for this page when browser storage is blocked', () => {
  const window = {
    get localStorage() { throw new Error('Storage blocked'); },
    dispatchEvent() {},
  };
  const api = loadSite({ window, CustomEvent: class {} })('site/src/lib/cookie-consent.ts');
  assert.equal(api.hasConsent('analytics'), false);
  assert.equal(api.hasConsent('marketing'), false);
  api.writeConsent(api.ESSENTIAL_ONLY);
  assert.equal(api.readStoredConsent()?.preferences.essential, true);
  assert.equal(api.hasConsent('analytics'), false);
});

test('session storage events do not restore an outdated optional consent choice', () => {
  const values = new Map();
  const handlers = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem() { throw new Error('Storage quota'); },
  };
  const window = {
    localStorage: storage,
    addEventListener: (type, handler) => handlers.set(type, handler),
    removeEventListener: type => handlers.delete(type),
    dispatchEvent() {},
  };
  const api = loadSite({ window, CustomEvent: class {} })('site/src/lib/cookie-consent.ts');
  values.set(api.CONSENT_STORAGE_KEY, JSON.stringify({
    version: api.CONSENT_VERSION, decidedAt: '2026-10-19T12:00:00Z', preferences: api.ACCEPT_ALL,
  }));
  assert.equal(api.hasConsent('analytics'), true);
  let updates = 0;
  const unsubscribe = api.subscribeToConsent(() => { updates++; });
  api.writeConsent(api.ESSENTIAL_ONLY);
  handlers.get('storage')({ key: null, storageArea: {} });
  assert.equal(api.hasConsent('analytics'), false);
  assert.equal(updates, 0);
  values.delete(api.CONSENT_STORAGE_KEY);
  handlers.get('storage')({ key: null, storageArea: storage });
  assert.equal(api.readStoredConsent(), null);
  assert.equal(updates, 1);
  unsubscribe();
});

test('the initial site language comes from the requested URL and ignores a supplied language header', () => {
  const load = loadSite({ Headers }, {
    'next/server': { NextResponse: { next: options => options.request.headers } },
  });
  const { proxy } = load('site/src/proxy.ts');
  for (const [query, expected] of [['?lang=en', 'en'], ['?lang=pt&lang=en', 'pt'], ['?lang=unknown', null], ['', null]]) {
    const headers = proxy({
      headers: new Headers({ 'x-lyfttrack-site-language': 'en' }),
      nextUrl: new URL('http://localhost/blog' + query),
    });
    assert.equal(headers.get('x-lyfttrack-site-language'), expected);
  }
});

test('localized links preserve other search parameters and fragments', () => {
  const { siteLanguageHref } = loadSite()('site/src/lib/site-language.ts');
  assert.equal(siteLanguageHref('/blog?ref=home&lang=pt&lang=en#posts', 'en'), '/blog?ref=home&lang=en#posts');
});
