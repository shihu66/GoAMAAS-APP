import React, { useState } from 'react';
import {
  AIRecommendedBusinessConfig,
  BusinessAddonId,
} from '../../types';
import { generateAIBusinessConfig } from '../../lib/businessWorkspaceApi';
import { BUSINESS_CAPABILITY_REGISTRY } from '../../data/businessCapabilities';
import { Sparkles, Loader2, Check, AlertCircle, Wand2 } from 'lucide-react';

interface AIBusinessSetupPanelProps {
  businessName?: string;
  onApplyRecommendation: (recommendation: AIRecommendedBusinessConfig) => void;
}

const ADDON_LABELS: Record<BusinessAddonId, string> = {
  blog: 'Blog & Articles',
  online_store: 'Online Store & Cart',
  appointments: 'Appointment / Slot Booking',
  custom_builder: 'Custom Form & Sections',
};

export const AIBusinessSetupPanel: React.FC<AIBusinessSetupPanelProps> = ({
  businessName,
  onApplyRecommendation,
}) => {
  const [promptText, setPromptText] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draftConfig, setDraftConfig] = useState<AIRecommendedBusinessConfig | null>(null);

  const handleGenerate = async () => {
    const clean = promptText.trim();
    if (clean.length < 10) {
      setErrorMsg('Describe your business in a sentence or two (at least 10 characters).');
      return;
    }

    setErrorMsg(null);
    setIsGenerating(true);
    try {
      const res = await generateAIBusinessConfig({
        description: clean,
        businessName: businessName?.trim() || undefined,
      });

      if (res.recommendation) {
        setDraftConfig(res.recommendation);
      } else {
        setErrorMsg(
          res.code === 'AI_CONFIG_KEY_MISSING'
            ? 'Smart setup requires server Gemini configuration. Choose any business category manually below.'
            : res.error || 'Could not generate configuration. Try selecting a category below.'
        );
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const toggleDraftAddon = (addon: BusinessAddonId) => {
    if (!draftConfig) return;
    const exists = draftConfig.recommendedAddons.includes(addon);
    const nextAddons = exists
      ? draftConfig.recommendedAddons.filter((a) => a !== addon)
      : [...draftConfig.recommendedAddons, addon];
    setDraftConfig({
      ...draftConfig,
      recommendedAddons: nextAddons,
    });
  };

  const detectedCap = draftConfig
    ? BUSINESS_CAPABILITY_REGISTRY[draftConfig.recommendedNiche]
    : null;

  return (
    <div className="p-5 sm:p-6 rounded-2xl bg-slate-50/80 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-800/70 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-950 dark:text-white tracking-tight">
              Configure Automatically with Business Description
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
              Describe what your business offers (e.g., dental clinic, pizza bistro, coaching academy, auto garage) to pre-select modules, sections, and starter offerings.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="text"
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleGenerate();
            }
          }}
          placeholder="e.g. Modern beauty & hair salon in Banani offering facials, bridal styling, and stylist bookings"
          className="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
        />
        <button
          type="button"
          disabled={isGenerating}
          onClick={() => void handleGenerate()}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Analyzing...</span>
            </>
          ) : (
            <>
              <Wand2 className="w-4 h-4" />
              <span>Suggest Setup</span>
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {draftConfig && detectedCap && (
        <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900/60 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                Recommended Blueprint · {detectedCap.label}
              </div>
              <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                {draftConfig.headline}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {draftConfig.reasoning}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onApplyRecommendation(draftConfig);
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>Apply &amp; Customize</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300 block">
                Suggested Add-on Modules (Toggle to Customize)
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {(Object.keys(ADDON_LABELS) as BusinessAddonId[]).map((addonKey) => {
                  const active = draftConfig.recommendedAddons.includes(addonKey);
                  return (
                    <label
                      key={addonKey}
                      className="flex items-center gap-2.5 p-2 rounded-lg border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={() => toggleDraftAddon(addonKey)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {ADDON_LABELS[addonKey]}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300 block">
                Starter Items &amp; Sections
              </span>
              <div className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                <p>
                  <strong className="text-slate-800 dark:text-slate-200">Sections:</strong>{' '}
                  {draftConfig.recommendedSections.join(' · ')}
                </p>
                {draftConfig.starterItems.slice(0, 4).map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800 last:border-none"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {item.name}
                    </span>
                    <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400 shrink-0">
                      {item.price > 0 ? `৳${item.price.toLocaleString()}` : 'Custom'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
