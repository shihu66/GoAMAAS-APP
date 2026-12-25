import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import { CheckCircle2, AlertTriangle, AlertCircle, Info, X } from 'lucide-react';
import { PREMIUM_EASE } from './MotionPrimitives';

export const ToastContainer: React.FC = () => {
  const { toasts, removeToast } = useApp();
  const prefersReducedMotion = useReducedMotion();

  return (
    <div
      aria-live="polite"
      className="fixed bottom-20 sm:bottom-5 right-4 sm:right-5 z-[60] flex flex-col gap-2 max-w-md w-[calc(100%-2rem)] sm:w-full pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const accent =
            toast.type === 'success'
              ? {
                  border: 'border-emerald-200/90 dark:border-emerald-800/70',
                  iconBg: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400',
                  Icon: CheckCircle2,
                }
              : toast.type === 'error'
              ? {
                  border: 'border-rose-200/90 dark:border-rose-800/70',
                  iconBg: 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400',
                  Icon: AlertCircle,
                }
              : toast.type === 'warning'
              ? {
                  border: 'border-amber-200/90 dark:border-amber-800/70',
                  iconBg: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400',
                  Icon: AlertTriangle,
                }
              : {
                  border: 'border-blue-200/90 dark:border-blue-800/70',
                  iconBg: 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400',
                  Icon: Info,
                };
          const { Icon } = accent;

          return (
            <motion.div
              key={toast.id}
              layout
              role="status"
              initial={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : { opacity: 0, y: 12, scale: 0.96 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 6, scale: 0.96 }
              }
              transition={{ duration: 0.2, ease: PREMIUM_EASE }}
              className={`pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border shadow-lg backdrop-blur-md bg-white/95 dark:bg-[#141C2B]/95 text-slate-900 dark:text-slate-100 ${accent.border}`}
            >
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${accent.iconBg}`}
              >
                <Icon className="w-4 h-4" strokeWidth={1.75} />
              </div>
              <div className="flex-1 pt-0.5 text-xs sm:text-sm font-medium leading-relaxed text-slate-800 dark:text-slate-100">
                {toast.message}
              </div>
              <button
                type="button"
                onClick={() => removeToast(toast.id)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-[0.95] transition-all shrink-0 p-1 rounded-lg cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
