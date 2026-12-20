import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Phone,
} from 'lucide-react';
import type { WebsiteBranchLocation, WebsiteLocationSettings } from '../../types';
import {
  buildGoogleMapsEmbedState,
  clampMapHeight,
  isSafeGoogleMapsEmbedIframeSrc,
  resolveGoogleMapsShortUrl,
  type ResolvedGoogleMapsShortUrlResult,
} from '../../lib/googleMapsEmbed';

export type GoogleMapsPreviewVariant =
  | 'section'
  | 'card'
  | 'compact'
  | 'footer'
  | 'editor';

export interface GoogleMapsPreviewProps {
  location?: WebsiteLocationSettings | null;
  branch?: WebsiteBranchLocation | null;
  address?: string;
  mapsShareUrl?: string;
  resolvedMapUrl?: string;
  latitude?: number;
  longitude?: number;
  businessName?: string;
  placeName?: string;
  zoomLevel?: number;
  height?: number;
  variant?: GoogleMapsPreviewVariant;
  brandColor?: string;
  buttonRadiusClass?: string;
  showHeader?: boolean;
  showAddressText?: boolean;
  showDirectionsButton?: boolean;
  className?: string;
  lang?: 'en' | 'bn';
  onResolvedShortLink?: (resolved: ResolvedGoogleMapsShortUrlResult) => void;
}

function resolveHeightClasses(variant: GoogleMapsPreviewVariant, customHeight?: number): string {
  if (typeof customHeight === 'number' && Number.isFinite(customHeight)) {
    const h = clampMapHeight(customHeight);
    if (h <= 190) return 'h-[175px]';
    if (h <= 230) return 'h-[210px]';
    if (h <= 290) return 'h-[260px] sm:h-[280px]';
    if (h <= 340) return 'h-[280px] sm:h-[320px]';
    if (h <= 380) return 'h-[280px] sm:h-[360px]';
    if (h <= 440) return 'h-[300px] sm:h-[420px]';
    return 'h-[320px] sm:h-[480px]';
  }
  switch (variant) {
    case 'footer':
      return 'h-[175px]';
    case 'compact':
      return 'h-[200px] sm:h-[220px]';
    case 'editor':
      return 'h-[250px] sm:h-[280px]';
    case 'card':
      return 'h-[280px] sm:h-[320px]';
    case 'section':
    default:
      return 'h-[290px] sm:h-[360px]';
  }
}

export const GoogleMapsPreview: React.FC<GoogleMapsPreviewProps> = ({
  location,
  branch,
  address,
  mapsShareUrl,
  resolvedMapUrl,
  latitude,
  longitude,
  businessName = 'Business Location',
  placeName,
  zoomLevel,
  height,
  variant = 'card',
  brandColor = '#2563EB',
  buttonRadiusClass = 'rounded-xl',
  showHeader = true,
  showAddressText = true,
  showDirectionsButton = true,
  className = '',
  lang = 'en',
  onResolvedShortLink,
}) => {
  const isEditorVariant = variant === 'editor';
  const isFooterVariant = variant === 'footer';

  const isBranchMode = branch !== undefined && branch !== null;
  const effectiveShowMap = isBranchMode
    ? location?.showMap !== false && branch.showMap !== false
    : location?.showMap !== false;

  // Respect explicit merchant hide setting on public storefronts & templates
  if (!isEditorVariant && !effectiveShowMap) {
    return null;
  }

  const effectiveAddress = (
    isBranchMode ? branch.address ?? '' : address ?? location?.address ?? ''
  ).trim();
  const effectiveShareUrl = (
    isBranchMode ? branch.mapsShareUrl ?? '' : mapsShareUrl ?? location?.mapsShareUrl ?? ''
  ).trim();
  const effectiveResolvedUrl = (
    isBranchMode ? branch.resolvedMapUrl ?? '' : resolvedMapUrl ?? location?.resolvedMapUrl ?? ''
  ).trim();
  const effectiveLat = isBranchMode
    ? branch.latitude
    : latitude ?? location?.latitude;
  const effectiveLng = isBranchMode
    ? branch.longitude
    : longitude ?? location?.longitude;
  const effectiveZoom = isBranchMode
    ? branch.zoomLevel ?? location?.zoomLevel
    : zoomLevel ?? location?.zoomLevel;
  const effectiveHeight = height ?? location?.mapHeight;
  const explicitPlaceName = (
    (isBranchMode ? branch.name : '') ||
    placeName ||
    location?.placeName ||
    ''
  ).trim();
  const effectiveTitle = (
    explicitPlaceName ||
    businessName ||
    'Store / Office Location'
  ).trim();

  const [resolvedFallback, setResolvedFallback] =
    useState<ResolvedGoogleMapsShortUrlResult | null>(null);
  const [isResolving, setIsResolving] = useState(false);

  const initialEmbedState = buildGoogleMapsEmbedState({
    address: effectiveAddress,
    mapsShareUrl: effectiveShareUrl,
    resolvedMapUrl: effectiveResolvedUrl || resolvedFallback?.resolvedUrl,
    latitude: effectiveLat ?? resolvedFallback?.latitude,
    longitude: effectiveLng ?? resolvedFallback?.longitude,
    businessName,
    placeName: explicitPlaceName,
    zoomLevel: effectiveZoom,
  });

  // Attempt automatic short-link resolution in browser if stored link is unresolved
  useEffect(() => {
    setResolvedFallback(null);
  }, [effectiveShareUrl, effectiveAddress, effectiveLat, effectiveLng]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      initialEmbedState.status !== 'unresolved_short_link' ||
      !effectiveShareUrl ||
      resolvedFallback?.ok
    ) {
      return;
    }

    let cancelled = false;
    setIsResolving(true);
    void resolveGoogleMapsShortUrl(effectiveShareUrl)
      .then((res) => {
        if (cancelled) return;
        setResolvedFallback(res);
        if (res.ok && onResolvedShortLink) {
          onResolvedShortLink(res);
        }
      })
      .finally(() => {
        if (!cancelled) setIsResolving(false);
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveShareUrl, initialEmbedState.status]);

  const finalEmbedUrl =
    initialEmbedState.embedUrl &&
    isSafeGoogleMapsEmbedIframeSrc(initialEmbedState.embedUrl)
      ? initialEmbedState.embedUrl
      : null;

  if (!finalEmbedUrl && initialEmbedState.status === 'empty' && !isEditorVariant) {
    return null;
  }

  const heightClass = resolveHeightClasses(variant, effectiveHeight);
  const directionsHref =
    initialEmbedState.directionsUrl || initialEmbedState.openMapsUrl;

  if (isFooterVariant) {
    return (
      <div
        data-testid="google-maps-preview"
        data-map-variant="footer"
        className={`w-full space-y-2.5 ${className}`}
      >
        {finalEmbedUrl ? (
          <div
            className={`w-full ${heightClass} rounded-xl overflow-hidden border border-slate-700/80 bg-slate-800 relative`}
          >
            <iframe
              title={`Map for ${effectiveTitle}`}
              src={finalEmbedUrl}
              width="100%"
              height="100%"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              allowFullScreen
              className="w-full h-full border-0 block"
            />
          </div>
        ) : directionsHref ? (
          <div className="p-3 rounded-xl border border-slate-800 bg-slate-800/60 flex items-center justify-between gap-2 text-xs text-slate-300">
            <span className="truncate">{effectiveAddress || effectiveTitle}</span>
            <a
              href={directionsHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 font-semibold shrink-0"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'দিকনির্দেশনা' : 'Directions'}</span>
            </a>
          </div>
        ) : null}

        {showDirectionsButton && finalEmbedUrl && directionsHref && (
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-400 truncate">
              {effectiveAddress || effectiveTitle}
            </span>
            <a
              href={directionsHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-slate-200 hover:text-white font-semibold shrink-0"
            >
              <Navigation className="w-3 h-3" />
              <span>{lang === 'bn' ? 'দিকনির্দেশনা পান' : 'Get Directions'}</span>
            </a>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="google-maps-preview"
      data-map-variant={variant}
      data-map-status={initialEmbedState.status}
      className={`w-full space-y-3 ${className}`}
    >
      {(showHeader || showAddressText) && (effectiveAddress || effectiveTitle || branch) && (
        <div className="flex items-start gap-3">
          {showHeader && (
            <div
              className={`${
                variant === 'section' ? 'w-11 h-11 rounded-2xl' : 'w-9 h-9 rounded-xl'
              } flex items-center justify-center text-white shadow-xs shrink-0`}
              style={{ backgroundColor: brandColor }}
            >
              <MapPin className={variant === 'section' ? 'w-5 h-5' : 'w-4 h-4'} />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-0.5 text-left">
            {showHeader && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {effectiveTitle}
                </h4>
                {isEditorVariant && !effectiveShowMap && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                    Hidden on Public Site
                  </span>
                )}
              </div>
            )}
            {showAddressText && effectiveAddress && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {effectiveAddress}
              </p>
            )}
            {branch?.phone && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 mr-3 font-mono">
                <Phone className="w-3 h-3 shrink-0" />
                <span>{branch.phone}</span>
              </p>
            )}
            {branch?.hours && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                <Clock className="w-3 h-3 shrink-0" />
                <span>{branch.hours}</span>
              </p>
            )}
            {initialEmbedState.latitude !== undefined &&
              initialEmbedState.longitude !== undefined &&
              variant === 'section' && (
                <div className="pt-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                    <span>
                      {initialEmbedState.latitude.toFixed(4)}, {initialEmbedState.longitude.toFixed(4)}
                    </span>
                  </span>
                </div>
              )}
          </div>
        </div>
      )}

      {finalEmbedUrl ? (
        <div
          className={`w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 relative shadow-xs`}
        >
          <iframe
            title={`Google Map for ${effectiveTitle}`}
            src={finalEmbedUrl}
            width="100%"
            height="100%"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            allowFullScreen
            className="w-full h-full border-0 block"
          />
        </div>
      ) : initialEmbedState.status === 'unresolved_short_link' ? (
        <div className="w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-slate-600 dark:text-slate-300">
            {isResolving ? (
              <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0 mt-0.5" />
            ) : (
              <MapPin className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                {isResolving
                  ? 'Resolving shared Google Maps pin...'
                  : 'Short Google Maps Link Saved'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isResolving
                  ? 'Fetching exact map coordinates.'
                  : 'Add a street address or re-paste the link in Dashboard Location settings to render the embedded map.'}
              </p>
            </div>
          </div>
          {directionsHref && (
            <a
              href={directionsHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold text-xs shrink-0 hover:bg-slate-50"
            >
              <span>Open Google Maps</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      ) : isEditorVariant ? (
        <div className="w-full py-6 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 text-center text-xs text-slate-500 dark:text-slate-400">
          {initialEmbedState.error
            ? initialEmbedState.error
            : 'Enter a physical address, coordinates, or Google Maps link above to preview the live interactive map here.'}
        </div>
      ) : null}

      {showDirectionsButton && finalEmbedUrl && directionsHref && (
        <div className="w-full pt-0.5">
          <a
            href={directionsHref}
            target="_blank"
            rel="noreferrer"
            className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 ${buttonRadiusClass} text-white font-semibold text-xs shadow-xs hover:opacity-90 transition-opacity`}
            style={{ backgroundColor: brandColor }}
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'দিকনির্দেশনা পান' : 'Get Directions'}</span>
          </a>
        </div>
      )}
    </div>
  );
};
