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

test('article cards and details agree on category, title and reading time in both languages', () => {
  const load = createSourceLoader({
    'next/navigation': { useSearchParams: () => new URLSearchParams() },
    'next/link': ({ children, ...props }) => React.createElement('a', props, children),
  }, {}, 'site');
  const { BLOG_POSTS } = load('site/src/lib/blog-data.ts');
  const { BlogArticleView } = load('site/src/components/blog/blog-article-view.tsx');
  const { SiteLanguageProvider } = load('site/src/lib/use-site-language.ts');
  const Index = load('site/src/app/blog/page.tsx').default;
  const categories = { pt: { Training: 'Treino', Programming: 'Planeamento', Product: 'Produto' },
    en: { Training: 'Training', Programming: 'Programming', Product: 'Product' } };
  for (const language of ['pt', 'en']) {
    const render = element => renderToStaticMarkup(React.createElement(SiteLanguageProvider, { initialLanguage: language }, element));
    const listing = render(React.createElement(Index));
    for (const post of BLOG_POSTS) {
      const detail = render(React.createElement(BlogArticleView, { post }));
      const category = categories[language][post.tag];
      const length = post.readTimeMinutes + (language === 'pt' ? ' min de leitura' : ' min read');
      assert.ok(listing.includes(category + ' · ' + length));
      assert.ok(detail.includes(category + ' · '));
      assert.ok(detail.includes(length));
      assert.ok(detail.includes(post.title[language]));
      assert.ok(detail.includes('/blog?lang=' + language));
    }
  }
});
