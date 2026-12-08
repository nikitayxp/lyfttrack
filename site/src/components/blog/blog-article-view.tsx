'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import type { BlogPost } from '@/lib/blog-data';
import { presentBlogPost } from '@/lib/blog-presentation';
import { siteLanguageHref } from '@/lib/site-language';
import { useSiteLanguage } from '@/lib/use-site-language';

export function BlogArticleView({ post }: { post: BlogPost }) {
  const [language, setLanguage] = useSiteLanguage();
  const article = presentBlogPost(post, language);

  const backLabel = language === 'pt' ? 'Voltar aos artigos' : 'Back to articles';

  const sectionRows = useMemo(() => {
    return post.sections.map((section) => ({
      heading: section.heading[language],
      paragraphs: section.paragraphs.map((paragraph) => paragraph[language]),
    }));
  }, [language, post.sections]);

  return (
    <div className="article-shell">
      <header className="article-topbar">
        <Link href={siteLanguageHref('/blog', language)} className="btn-outline no-underline">
          {backLabel}
        </Link>

        <div className="article-controls">
          <div className="segmented">
            <button
              type="button"
              className={`segment ${language === 'pt' ? 'active' : ''}`}
              onClick={() => setLanguage('pt')}
            >
              PT
            </button>
            <button
              type="button"
              className={`segment ${language === 'en' ? 'active' : ''}`}
              onClick={() => setLanguage('en')}
            >
              EN
            </button>
          </div>
        </div>
      </header>

      <main className="article-main">
        <p className="article-meta">
          {article.category} · {article.publishedOn} · {article.readingTime}
        </p>
        <h1 className="article-title">{article.title}</h1>
        <p className="article-lead">{article.excerpt}</p>

        <div className="article-content">
          {sectionRows.map((section) => (
            <section key={section.heading} className="article-section">
              <h2>{section.heading}</h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
