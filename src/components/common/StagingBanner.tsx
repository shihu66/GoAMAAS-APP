import React, { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { checkGoogleOAuthProviderStatus, isStagingSupabaseRuntime } from '../../lib/supabase';

export function StagingBanner() {
  const isStagingRuntime = isStagingSupabaseRuntime();

  useEffect(() => {
    if (!isStagingRuntime) return;
    void checkGoogleOAuthProviderStatus();
  }, [isStagingRuntime]);

  if (!isStagingRuntime) return null;

  return (
    <div
      data-testid="staging-environment-banner"
      role="status"
      className="bg-amber-400/95 text-slate-950 px-4 py-2 text-center text-xs sm:text-sm font-semibold shadow-xs sticky top-0 z-50 flex items-center justify-center gap-2 border-b border-amber-500/70 backdrop-blur-sm"
    >
      <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span>
        Staging environment active — connected to Supabase Staging (umiheyukaddfaupsyooh). Actions here are isolated from Production.
      </span>
    </div>
  );
}
