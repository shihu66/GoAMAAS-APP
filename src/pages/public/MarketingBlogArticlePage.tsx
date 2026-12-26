import React, { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Calendar, Clock, User } from 'lucide-react';
import { useLanguage, usePageSeo } from '../../context/LanguageContext';
import { getBlogPostBySlug, getLocalizedBlogPost } from '../../seo/blogPosts';
import { SITE_ORIGIN, localizedPath } from '../../seo/seoConfig';
import {
  buildArticleSchema,
  buildBreadcrumbSchema,
  buildPageJsonLdGraph,
} from '../../seo/schemaBuilders';
import { NotFoundPage } from './NotFoundPage';

export const MarketingBlogArticlePage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const { lang } = useLanguage();
  const post = slug ? getBlogPostBySlug(slug) : undefined;
  const content = useMemo(
    () => (post ? getLocalizedBlogPost(post, lang) : null),
    [post, lang]
  );

  const jsonLd = useMemo(() => {
    if (!post || !content) return undefined;
    const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
    const blogUrl = `${SITE_ORIGIN}${localizedPath('/blog', lang)}`;
    const articleUrl = `${SITE_ORIGIN}${localizedPath(`/blog/${post.slug}`, lang)}`;
    return buildPageJsonLdGraph([
      buildBreadcrumbSchema([
        { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
        { name: lang === 'bn' ? 'ব্লগ' : 'Blog', url: blogUrl },
        { name: content.title, url: articleUrl },
      ]),
      buildArticleSchema({
        url: articleUrl,
        headline: content.title,
        description: content.seoDescription,
        datePublished: post.datePublished,
        dateModified: post.dateModified,
        authorName: post.authorName,
        inLanguage: lang,
        keywords: post.keywords,
      }),
    ]);
  }, [post, content, lang]);

  usePageSeo({
    title: content?.seoTitle || 'Article Not Found — GoAMAAS',
    description: content?.seoDescription,
    ogType: post ? 'article' : 'website',
    robots: post ? 'index, follow' : 'noindex, follow',
    skipHreflang: !post,
    jsonLd,
  });

  if (!post || !content) {
    return <NotFoundPage />;
  }

  return (
    <div className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-14 sm:py-20">
      <article className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="space-y-5 border-b border-slate-200 dark:border-slate-800 pb-8">
          <Link
            to={localizedPath('/blog', lang)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'সব আর্টিকেল দেখুন' : 'Back to GoAMAAS Blog'}</span>
          </Link>

          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">
            {content.category}
          </p>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-950 dark:text-white tracking-tight leading-[1.15]">
            {content.title}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            {content.excerpt}
          </p>
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-500 dark:text-slate-400 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" />
              {post.authorName}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              {post.datePublished}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              {content.readingTime}
            </span>
          </div>
        </div>

        <div className="space-y-8">
          {content.sections.map((section, idx) => (
            <section key={idx} className="space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold text-slate-950 dark:text-white tracking-tight">
                {section.heading}
              </h2>
              {section.paragraphs.map((p, pIdx) => (
                <p
                  key={pIdx}
                  className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed"
                >
                  {p}
                </p>
              ))}
              {section.bullets && (
                <ul className="list-disc pl-5 space-y-2 text-sm sm:text-base text-slate-600 dark:text-slate-300">
                  {section.bullets.map((b, bIdx) => (
                    <li key={bIdx}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 p-7 space-y-4">
          <h2 className="text-lg font-bold text-slate-950 dark:text-white">
            {lang === 'bn' ? 'পরবর্তী ধাপ' : 'Next Steps on GoAMAAS'}
          </h2>
          <div className="flex flex-wrap gap-3">
            {content.relatedLinks.map((link, idx) => {
              const isExternal = /^https?:\/\//i.test(link.path);
              const className =
                'inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white hover:border-blue-500 transition-colors';
              if (isExternal) {
                return (
                  <a
                    key={idx}
                    href={link.path}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={className}
                  >
                    <span>{link.label}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-blue-600" />
                  </a>
                );
              }
              return (
                <Link
                  key={idx}
                  to={
                    link.path.startsWith('/register')
                      ? link.path
                      : localizedPath(link.path, lang)
                  }
                  className={className}
                >
                  <span>{link.label}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-blue-600" />
                </Link>
              );
            })}
          </div>
        </section>
      </article>
    </div>
  );
};
