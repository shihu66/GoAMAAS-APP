import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ChevronDown } from 'lucide-react';
import { useLanguage, usePageSeo } from '../../context/LanguageContext';
import { AnimatedAccordionPanel } from '../../components/ui/MotionPrimitives';
import {
  getLocalizedLanding,
  getSaasLandingPage,
  type SaasLandingPageConfig,
} from '../../seo/landingPagesData';
import { SITE_ORIGIN, localizedPath } from '../../seo/seoConfig';
import {
  buildBreadcrumbSchema,
  buildFaqPageSchema,
  buildPageJsonLdGraph,
  buildServiceOfferSchema,
} from '../../seo/schemaBuilders';

interface SaasLandingPageProps {
  slug: SaasLandingPageConfig['slug'];
}

export const SaasLandingPage: React.FC<SaasLandingPageProps> = ({ slug }) => {
  const { lang } = useLanguage();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const config = getSaasLandingPage(slug);

  const content = useMemo(
    () => (config ? getLocalizedLanding(config, lang) : null),
    [config, lang]
  );

  const jsonLd = useMemo(() => {
    if (!config || !content) return undefined;
    const pageUrl = `${SITE_ORIGIN}${localizedPath(config.slug, lang)}`;
    const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
    return buildPageJsonLdGraph([
      buildBreadcrumbSchema([
        { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
        { name: content.eyebrow, url: pageUrl },
      ]),
      buildServiceOfferSchema({
        id: config.id,
        name: content.h1,
        description: content.seoDescription,
        url: pageUrl,
        serviceType: config.serviceType,
        offers: content.pricingItems.map((item) => ({
          name: item.label,
          price: item.priceNumeric,
          priceCurrency: 'BDT',
          description: item.summary,
        })),
      }),
      ...(content.faqs.length > 0 ? [buildFaqPageSchema(content.faqs)] : []),
    ]);
  }, [config, content, lang]);

  usePageSeo({
    title: content?.seoTitle || 'GoAMAAS',
    description: content?.seoDescription,
    jsonLd,
  });

  if (!config || !content) return null;

  const toLocal = (p: string) => {
    if (p.startsWith('/dashboard') || p.startsWith('/login') || p.startsWith('/register')) {
      return p;
    }
    return localizedPath(p, lang);
  };

  return (
    <div className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Breadcrumb & Hero */}
      <section className="relative pt-12 pb-16 sm:pt-20 sm:pb-24 border-b border-slate-200/80 dark:border-slate-800/80 overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:28px_28px] opacity-35 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_20%,#000_50%,transparent_100%)]"
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <nav aria-label="Breadcrumb" className="text-xs text-slate-500 dark:text-slate-400">
            <ol className="flex items-center gap-2">
              <li>
                <Link to={toLocal('/')} className="hover:text-blue-600 dark:hover:text-blue-400">
                  {lang === 'bn' ? 'হোম' : 'Home'}
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li className="text-slate-700 dark:text-slate-200 font-medium">{content.eyebrow}</li>
            </ol>
          </nav>

          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 tracking-wide uppercase">
              {content.eyebrow}
            </p>
            <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-950 dark:text-white tracking-tight leading-[1.12] text-balance">
              {content.h1}
            </h1>
            <p className="text-sm sm:text-base lg:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              {content.subtitle}
            </p>
            <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <Link
                to={toLocal(content.primaryCtaPath)}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm transition-colors shadow-xs whitespace-nowrap"
              >
                <span>{content.primaryCtaLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to={toLocal(content.secondaryCtaPath)}
                className="min-h-[48px] inline-flex items-center justify-center px-6 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold text-sm transition-colors whitespace-nowrap"
              >
                {content.secondaryCtaLabel}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Overview */}
      <section className="py-16 sm:py-20 border-b border-slate-200/70 dark:border-slate-800/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white tracking-tight">
            {content.overviewHeading}
          </h2>
          {content.overviewParagraphs.map((paragraph, idx) => (
            <p
              key={idx}
              className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl"
            >
              {paragraph}
            </p>
          ))}
        </div>
      </section>

      {/* Features Grid */}
      <section className="py-16 sm:py-20 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200/70 dark:border-slate-800/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white tracking-tight">
            {content.featuresHeading}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {content.features.map((feat, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-6 sm:p-7 space-y-3"
              >
                <CheckCircle2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <h3 className="text-base sm:text-lg font-bold text-slate-950 dark:text-white tracking-tight">
                  {feat.title}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {feat.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Verified Pricing Snapshot */}
      <section className="py-16 sm:py-20 border-b border-slate-200/70 dark:border-slate-800/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white tracking-tight">
              {content.pricingHeading}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {content.pricingNote}
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {content.pricingItems.map((item, idx) => (
              <div
                key={idx}
                className="ui-card ui-card-interactive rounded-2xl p-6 sm:p-7 space-y-3"
              >
                <h3 className="text-base font-bold text-slate-950 dark:text-white">{item.label}</h3>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-blue-600 dark:text-blue-400 font-mono tabular-nums">
                    {item.price}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">{item.period}</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.summary}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ Accordion */}
      <section className="py-16 sm:py-20 border-b border-slate-200/70 dark:border-slate-800/70">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white tracking-tight">
            {content.faqHeading}
          </h2>
          <div className="space-y-3">
            {content.faqs.map((faq, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left font-semibold text-sm sm:text-base text-slate-900 dark:text-white cursor-pointer"
                  >
                    <span>{faq.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 text-slate-500 transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                  <AnimatedAccordionPanel isOpen={isOpen}>
                    <div className="px-6 pb-5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-3">
                      {faq.a}
                    </div>
                  </AnimatedAccordionPanel>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Internal Linking */}
      <section className="py-16 sm:py-20 bg-slate-50/70 dark:bg-slate-900/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-950 dark:text-white tracking-tight">
            {content.relatedHeading}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {content.relatedLinks.map((link, idx) => (
              <Link
                key={idx}
                to={toLocal(link.path)}
                className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 hover:border-blue-500/60 transition-colors space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-950 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400">
                    {link.label}
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all" />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {link.description}
                </p>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
