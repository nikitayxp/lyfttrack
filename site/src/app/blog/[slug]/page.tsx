import { notFound } from 'next/navigation';
import { BlogArticleView } from '@/components/blog/blog-article-view';
import { BLOG_POSTS, getBlogPostBySlug } from '@/lib/blog-data';

type BlogPageProps = {
  params: Promise<{
    slug: string;
  }>;
};

export function generateStaticParams() {
  return BLOG_POSTS.map((post) => ({
    slug: post.slug,
  }));
}

export default async function BlogPostPage({ params }: BlogPageProps) {
  const { slug } = await params;
  const post = getBlogPostBySlug(slug);

  if (!post) {
    notFound();
  }

  return <BlogArticleView post={post} />;
}
