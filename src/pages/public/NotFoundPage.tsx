import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Home } from 'lucide-react';
import { useLanguage, usePageSeo } from '../../context/LanguageContext';
import { localizedPath } from '../../seo/seoConfig';

export const NotFoundPage: React.FC = () => {
  const { lang } = useLanguage();

  usePageSeo({
    title:
      lang === 'bn'
        ? 'পেজ পাওয়া যায়নি (৪০৪) — GoAMAAS'
        : 'Page Not Found (404) — GoAMAAS',
    description:
      lang === 'bn'
        ? 'আপনি যে পেজটি খুঁজছেন সেটি পাওয়া যায়নি। GoAMAAS-এর হোমপেজ, প্রাইসিং অথবা ওয়েবসাইট বিল্ডারে ফিরে যান।'
        : 'The page you requested could not be found. Return to the GoAMAAS homepage, pricing, or website builder.',
    robots: 'noindex, follow',
    skipHreflang: true,
  });

  return (
    <div className="min-h-[70vh] bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center px-4 py-20">
      <div className="max-w-lg w-full text-center space-y-6">
        <p className="text-sm font-mono font-bold text-blue-600 dark:text-blue-400">404</p>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-950 dark:text-white tracking-tight">
          {lang === 'bn' ? 'পেজটি পাওয়া যায়নি' : 'Page not found'}
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
          {lang === 'bn'
            ? 'দুঃখিত, এই লিংকটি বিদ্যমান নেই বা সরানো হয়েছে। নিচের গুরুত্বপূর্ণ পেজগুলোতে যেতে পারেন।'
            : 'Sorry, this URL does not exist or may have moved. Head back to one of our core pages below.'}
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <Link
            to={localizedPath('/', lang)}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
          >
            <Home className="w-4 h-4" />
            <span>{lang === 'bn' ? 'হোমপেজ' : 'Go to Homepage'}</span>
          </Link>
          <Link
            to={localizedPath('/pricing', lang)}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors"
          >
            <span>{lang === 'bn' ? 'প্রাইসিং দেখুন' : 'View Pricing'}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    </div>
  );
};
