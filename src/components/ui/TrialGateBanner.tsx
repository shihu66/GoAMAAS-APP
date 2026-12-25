import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { ServiceTrialCategory, ServiceAccessStatus } from '../../types';
import { Lock, ArrowRight, Loader2, Check, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';

interface TrialGateBannerProps {
  serviceId: string;
  serviceName: string;
  category: ServiceTrialCategory;
  serviceDescription: string;
  features: string[];
  subscribePath?: string;
  subscribePriceLabel?: string;
}

export const TrialGateBanner: React.FC<TrialGateBannerProps> = ({
  serviceId,
  serviceName,
  category,
  serviceDescription,
  features,
  subscribePath = '/dashboard/billing',
  subscribePriceLabel,
}) => {
  const { getServiceAccess, activateServiceTrial } = useApp();
  const access: ServiceAccessStatus = getServiceAccess(serviceId, serviceName, category);
  const [loading, setLoading] = useState(false);

  const handleActivate = async () => {
    setLoading(true);
    await activateServiceTrial(serviceId, serviceName, category);
    setLoading(false);
  };

  const isExpired = access.status === 'trial_expired';
  const readableCategory = category
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div className="ui-card ui-page-enter p-7 sm:p-10 rounded-2xl max-w-2xl mx-auto my-8 text-center space-y-6">
      <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
        {isExpired ? (
          <Lock className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Zap className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
        )}
      </div>

      <div className="space-y-2 max-w-lg mx-auto">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {readableCategory}
          <span className="mx-1.5" aria-hidden="true">·</span>
          {isExpired ? 'Trial Expired' : 'Independent 7-Day Free Trial'}
        </p>
        <h2 className="text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white tracking-tight text-balance">
          {isExpired ? `Reactivate ${serviceName}` : `Activate 7-Day Free Trial for ${serviceName}`}
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
          {isExpired
            ? `Your 7-day free trial for ${serviceName} ended on ${access.formattedExpiresAt}. All of your configured data and settings are safely preserved. Upgrade to a paid subscription to continue.`
            : serviceDescription}
        </p>
      </div>

      <div className="p-4 sm:p-5 rounded-xl bg-slate-50/90 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 text-left max-w-lg mx-auto">
        <p className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
          {isExpired ? 'Features awaiting reactivation' : 'Included in this 7-day trial'}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          {features.map((f, i) => (
            <div key={i} className="flex items-start gap-2">
              <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
              <span>{f}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
        {!isExpired ? (
          <button
            type="button"
            onClick={handleActivate}
            disabled={loading}
            className="ui-press w-full sm:w-auto min-h-[42px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm shadow-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" strokeWidth={1.75} />
            ) : (
              <Zap className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            )}
            <span>Start 7-Day Free Trial</span>
          </button>
        ) : (
          <Link
            to={subscribePath}
            className="ui-press w-full sm:w-auto min-h-[42px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm shadow-xs flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <span>Upgrade Subscription{subscribePriceLabel ? ` (${subscribePriceLabel})` : ''}</span>
            <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.75} />
          </Link>
        )}

        <Link
          to="/dashboard/billing"
          className="ui-press w-full sm:w-auto min-h-[42px] px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 font-medium text-sm flex items-center justify-center whitespace-nowrap"
        >
          View All Services &amp; Plans
        </Link>
      </div>

      <p className="text-xs text-slate-400 dark:text-slate-500">
        Activating this trial does not affect or consume any other service trial in your account.
      </p>
    </div>
  );
};
