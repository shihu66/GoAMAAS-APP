import React, { useId } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLanguage } from '../../context/LanguageContext';
import { isPrivatePath, isTenantPath, localizedPath, stripLanguagePrefix } from '../../seo/seoConfig';
import { PREMIUM_EASE } from './MotionPrimitives';

interface LanguageSwitcherProps {
  size?: 'xs' | 'sm' | 'md';
  fullWidth?: boolean;
  compactLabels?: boolean;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  size = 'sm',
  fullWidth = false,
  compactLabels = false,
}) => {
  const { lang, setLang, t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();
  const pillId = useId();

  const handleSelect = (next: 'en' | 'bn') => {
    setLang(next);
    const p = location.pathname;
    // Only rewrite URL on public marketing routes so auth/dashboard/tenant paths stay untouched
    if (!isPrivatePath(p) && !isTenantPath(p)) {
      const { basePath } = stripLanguagePrefix(p);
      const target = localizedPath(basePath, next);
      if (target !== p) {
        navigate(`${target}${location.search}${location.hash}`);
      }
    }
  };

  const btnPadding =
    size === 'md'
      ? 'min-h-[42px] px-3.5 py-2 text-xs'
      : size === 'xs'
      ? 'min-h-[34px] px-2 py-1 text-[11px]'
      : 'min-h-[34px] px-2.5 py-1 text-xs';

  const options: Array<{ value: 'en' | 'bn'; label: string }> = [
    { value: 'en', label: compactLabels ? 'EN' : 'English' },
    { value: 'bn', label: 'বাংলা' },
  ];

  return (
    <div
      role="group"
      aria-label={t.nav.languageAria}
      className={`inline-flex items-center p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      {options.map((opt) => {
        const active = lang === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => handleSelect(opt.value)}
            aria-pressed={active}
            className={`relative ${btnPadding} ${
              fullWidth ? 'flex-1' : ''
            } rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              active
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {active && (
              <motion.span
                layoutId={`lang-pill-${pillId}`}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { duration: 0.2, ease: PREMIUM_EASE }
                }
                aria-hidden="true"
                className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-xs border border-slate-200/70 dark:border-slate-700/80"
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
};
