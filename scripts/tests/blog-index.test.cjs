const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const createSourceLoader = require('./load-source.cjs');

test('the article index lists actual posts and preserves the requested language', () => {
  let query = new URLSearchParams();
  const load = createSourceLoader({
    'next/navigation': { useSearchParams: () => query },
    'next/link': ({ children, ...props }) => React.createElement('a', props, children),
  }, {}, 'site');
  const { BLOG_POSTS } = load('site/src/lib/blog-data.ts');
  const { SiteLanguageProvider } = load('site/src/lib/use-site-language.ts');
  const Page = load('site/src/app/blog/page.tsx').default;
  for (const language of ['pt', 'en']) {
    query = new URLSearchParams({ lang: language });
    const markup = renderToStaticMarkup(React.createElement(SiteLanguageProvider, { initialLanguage: language }, React.createElement(Page)));
    for (const post of BLOG_POSTS) {
      assert.ok(markup.includes(post.title[language]));
      assert.ok(markup.includes(`/blog/${post.slug}?lang=${language}`));
    }
    assert.ok(markup.includes(`/?lang=${language}`));
  }
});
