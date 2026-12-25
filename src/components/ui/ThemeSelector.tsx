import React, { useId } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Sun, Moon, Monitor } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import type { ThemePreference } from '../../lib/theme';
import { PREMIUM_EASE } from './MotionPrimitives';

interface ThemeSelectorProps {
  compact?: boolean;
  className?: string;
}

export const ThemeSelector: React.FC<ThemeSelectorProps> = ({
  compact = false,
  className = '',
}) => {
  const { themePreference, setThemePreference } = useApp();
  const { lang } = useLanguage();
  const prefersReducedMotion = useReducedMotion();
  const pillId = useId();
  const isBn = lang === 'bn';

  const options: Array<{
    value: ThemePreference;
    label: string;
    icon: React.FC<{ className?: string; strokeWidth?: number }>;
  }> = [
    { value: 'light', label: isBn ? 'লাইট' : 'Light', icon: Sun },
    { value: 'dark', label: isBn ? 'ডার্ক' : 'Dark', icon: Moon },
    { value: 'system', label: isBn ? 'সিস্টেম' : 'System', icon: Monitor },
  ];

  return (
    <div
      role="group"
      aria-label={isBn ? 'থিম নির্বাচন করুন' : 'Select theme'}
      className={`inline-flex items-center p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 ${className}`}
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = themePreference === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => setThemePreference(opt.value)}
            aria-pressed={active}
            aria-label={opt.label}
            title={opt.label}
            className={`relative inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
              compact ? 'min-h-[34px] min-w-[34px] px-2 text-xs' : 'min-h-[34px] px-2.5 py-1 text-xs'
            } ${
              active
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {active && (
              <motion.span
                layoutId={`theme-pill-${pillId}`}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { duration: 0.2, ease: PREMIUM_EASE }
                }
                aria-hidden="true"
                className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-xs border border-slate-200/70 dark:border-slate-700/80"
              />
            )}
            <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            {!compact && <span className="relative z-10">{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
};
