import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Calendar, Clock } from 'lucide-react';
import { useLanguage, usePageSeo } from '../../context/LanguageContext';
import { GOAMAAS_BLOG_POSTS, getLocalizedBlogPost } from '../../seo/blogPosts';
import { SITE_ORIGIN, localizedPath } from '../../seo/seoConfig';
import { buildBreadcrumbSchema, buildPageJsonLdGraph } from '../../seo/schemaBuilders';

export const MarketingBlogIndexPage: React.FC = () => {
  const { lang } = useLanguage();

  const seo = useMemo(
    () =>
      lang === 'bn'
        ? {
            title: 'GoAMAAS ব্লগ — ছোট ব্যবসার প্রবৃদ্ধির গাইড',
            description:
              'ব্যবসার ওয়েবসাইট চালু, COD ই-কমার্স অর্ডার পরিচালনা, ইনভেন্টরি ও AI চ্যাটবট অটোমেশনের ওপর বাস্তবসম্মত টিউটোরিয়াল পড়ুন।',
          }
        : {
            title: 'GoAMAAS Blog — Guides for Growing Small Businesses',
            description:
              'Practical tutorials on launching business websites, managing COD ecommerce orders, automating customer chat, and scaling small business operations.',
          },
    [lang]
  );

  const jsonLd = useMemo(() => {
    const blogUrl = `${SITE_ORIGIN}${localizedPath('/blog', lang)}`;
    const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
    return buildPageJsonLdGraph([
      buildBreadcrumbSchema([
        { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
        { name: lang === 'bn' ? 'ব্লগ' : 'Blog', url: blogUrl },
      ]),
    ]);
  }, [lang]);

  usePageSeo({
    title: seo.title,
    description: seo.description,
    jsonLd,
  });

  return (
    <div className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-14 sm:py-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <header className="max-w-3xl space-y-4">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">
            <BookOpen className="w-4 h-4" />
            <span>{lang === 'bn' ? 'GoAMAAS ব্লগ' : 'GoAMAAS Editorial Blog'}</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-950 dark:text-white tracking-tight leading-[1.12]">
            {lang === 'bn'
              ? 'ছোট ব্যবসার জন্য বাস্তবসম্মত গাইড ও টিউটোরিয়াল'
              : 'Practical Guides for Growing Small Businesses'}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            {seo.description}
          </p>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-7">
          {GOAMAAS_BLOG_POSTS.map((post) => {
            const localized = getLocalizedBlogPost(post, lang);
            return (
              <article
                key={post.slug}
                className="group rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/70 p-7 flex flex-col justify-between gap-6 hover:border-blue-500/60 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-4 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <span className="text-blue-600 dark:text-blue-400 font-semibold">
                      {localized.category}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      {post.datePublished}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {localized.readingTime}
                    </span>
                  </div>
                  <h2 className="text-xl font-bold text-slate-950 dark:text-white tracking-tight group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                    <Link to={localizedPath(`/blog/${post.slug}`, lang)}>{localized.title}</Link>
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {localized.excerpt}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-slate-200/70 dark:border-slate-800">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {post.authorName}
                  </span>
                  <Link
                    to={localizedPath(`/blog/${post.slug}`, lang)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'bn' ? 'পড়ুন' : 'Read article'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
