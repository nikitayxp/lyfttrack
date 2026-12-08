import type { BlogPost, LanguageCode } from '@/lib/blog-data';
import { siteLanguageHref } from '@/lib/site-language';

const BLOG_TAGS = {
  pt: { Training: 'Treino', Programming: 'Planeamento', Product: 'Produto' },
  en: { Training: 'Training', Programming: 'Programming', Product: 'Product' },
};

export function presentBlogPost(post: BlogPost, language: LanguageCode) {
  return {
    title: post.title[language],
    excerpt: post.excerpt[language],
    category: BLOG_TAGS[language][post.tag],
    readingTime: `${post.readTimeMinutes} ${language === 'pt' ? 'min de leitura' : 'min read'}`,
    publishedOn: new Date(post.publishedAt).toLocaleDateString(language === 'pt' ? 'pt-PT' : 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }),
    href: siteLanguageHref(`/blog/${post.slug}`, language),
  };
}
