import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Shield } from 'lucide-react';
import { useLanguage, usePageSeo } from '../../context/LanguageContext';
import {
  getLegalPage,
  getLocalizedLegal,
  type LegalPageConfig,
} from '../../seo/legalPagesData';
import { SITE_ORIGIN, localizedPath } from '../../seo/seoConfig';
import { buildBreadcrumbSchema, buildPageJsonLdGraph } from '../../seo/schemaBuilders';

interface LegalPageProps {
  slug: LegalPageConfig['slug'];
}

export const LegalPage: React.FC<LegalPageProps> = ({ slug }) => {
  const { lang } = useLanguage();
  const config = getLegalPage(slug);
  const content = useMemo(
    () => (config ? getLocalizedLegal(config, lang) : null),
    [config, lang]
  );

  const jsonLd = useMemo(() => {
    if (!config || !content) return undefined;
    const pageUrl = `${SITE_ORIGIN}${localizedPath(config.slug, lang)}`;
    const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
    return buildPageJsonLdGraph([
      buildBreadcrumbSchema([
        { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
        { name: content.h1, url: pageUrl },
      ]),
    ]);
  }, [config, content, lang]);

  usePageSeo({
    title: content?.seoTitle || 'GoAMAAS Legal',
    description: content?.seoDescription,
    jsonLd,
  });

  if (!config || !content) return null;

  return (
    <div className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-14 sm:py-20">
      <article className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <header className="space-y-4 border-b border-slate-200 dark:border-slate-800 pb-8">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
            <Shield className="w-4 h-4" />
            <span>{content.eyebrow}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-950 dark:text-white tracking-tight">
            {content.h1}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            {content.subtitle}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {lang === 'bn' ? 'সর্বশেষ আপডেট' : 'Last updated'}: {config.lastmod}
          </p>
        </header>

        {/* Explicit Owner / Legal Counsel Approval Notice */}
        <aside className="rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-6 space-y-3">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{content.reviewNoticeTitle}</span>
          </div>
          <p className="text-xs sm:text-sm text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
            {content.reviewNoticeBody}
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs text-amber-900/85 dark:text-amber-200/85">
            {content.reviewItems.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </aside>

        <div className="space-y-8">
          {content.sections.map((section, idx) => (
            <section key={idx} className="space-y-3">
              <h2 className="text-xl font-bold text-slate-950 dark:text-white tracking-tight">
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
                <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                  {section.bullets.map((b, bIdx) => (
                    <li key={bIdx}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        <footer className="pt-8 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-5 text-xs font-medium text-blue-600 dark:text-blue-400">
          <Link to={localizedPath('/privacy', lang)} className="hover:underline">
            {lang === 'bn' ? 'প্রাইভেসি পলিসি' : 'Privacy Policy'}
          </Link>
          <Link to={localizedPath('/terms', lang)} className="hover:underline">
            {lang === 'bn' ? 'ব্যবহারের শর্তাবলি' : 'Terms of Service'}
          </Link>
          <Link to={localizedPath('/refund-policy', lang)} className="hover:underline">
            {lang === 'bn' ? 'রিফান্ড পলিসি' : 'Refund Policy'}
          </Link>
          <Link to={localizedPath('/contact', lang)} className="hover:underline">
            {lang === 'bn' ? 'যোগাযোগ' : 'Contact AMAAS Technologies'}
          </Link>
        </footer>
      </article>
    </div>
  );
};
