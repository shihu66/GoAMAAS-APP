import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { Language, TRANSLATIONS, TranslationDictionary } from '../data/translations';
import {
  OG_IMAGE_ALT_BY_LANG,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_URL,
  OG_IMAGE_WIDTH,
  SITE_ORIGIN,
  getCanonicalUrl,
  getHreflangLinks,
  isAppHost,
  isPrivatePath,
  isTenantPath,
  stripLanguagePrefix,
} from '../seo/seoConfig';
import { buildSoftwareApplicationSchema, type JsonLdNode } from '../seo/schemaBuilders';

export const LANGUAGE_STORAGE_KEY = 'goamaas_lang';

interface LanguageContextValue {
  lang: Language;
  setLang: (next: Language) => void;
  toggleLang: () => void;
  t: TranslationDictionary;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

export function resolveInitialLanguage(storedValue?: string | null, pathname?: string): Language {
  if (pathname) {
    const { lang: urlLang } = stripLanguagePrefix(pathname);
    if (urlLang === 'bn') return 'bn';
  }
  if (storedValue === 'bn') return 'bn';
  if (storedValue === 'en') return 'en';
  return 'en';
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    if (typeof window === 'undefined') return 'en';
    const pathname = window.location.pathname;
    if (pathname === '/bn' || pathname.startsWith('/bn/')) {
      return 'bn';
    }
    try {
      return resolveInitialLanguage(window.localStorage.getItem(LANGUAGE_STORAGE_KEY), pathname);
    } catch {
      return 'en';
    }
  });

  const setLang = useCallback((next: Language) => {
    const normalized: Language = next === 'bn' ? 'bn' : 'en';
    setLangState(normalized);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage quota errors in restricted frames
      }
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'en' ? 'bn' : 'en');
  }, [lang, setLang]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const path = typeof window !== 'undefined' ? window.location.pathname : '';
    const isAdminRoute = path === '/admin' || path.startsWith('/admin/');
    document.documentElement.lang = isAdminRoute ? 'en' : lang;
  }, [lang]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang,
      toggleLang,
      t: TRANSLATIONS[lang],
    }),
    [lang, setLang, toggleLang]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: 'en',
      setLang: () => {},
      toggleLang: () => {},
      t: TRANSLATIONS.en,
    };
  }
  return ctx;
}

function upsertMeta(selector: string, attrs: Record<string, string>, content: string): void {
  let el = document.querySelector(selector);
  if (!el) {
    el = document.createElement('meta');
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel: string, href: string, extraAttrs?: Record<string, string>): void {
  const selector = extraAttrs?.hreflang
    ? `link[rel="${rel}"][hreflang="${extraAttrs.hreflang}"]`
    : `link[rel="${rel}"]:not([hreflang])`;
  let el = document.querySelector(selector);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    if (extraAttrs) {
      for (const [k, v] of Object.entries(extraAttrs)) {
        el.setAttribute(k, v);
      }
    }
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export interface PageSeoParams {
  title: string;
  description?: string;
  robots?: string;
  ogType?: 'website' | 'article';
  ogImage?: string;
  ogImageAlt?: string;
  canonicalOverride?: string;
  skipHreflang?: boolean;
  jsonLd?: JsonLdNode;
}

export function usePageSeo(params: PageSeoParams): void {
  const jsonLdString = params.jsonLd ? JSON.stringify(params.jsonLd) : '';

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const p = window.location.pathname;
    if (p === '/admin' || p.startsWith('/admin/')) return;

    const hostname = window.location.hostname;
    const privateOrApp = isAppHost(hostname) || isPrivatePath(p);
    const tenantRoute = isTenantPath(p);
    const resolvedRobots = params.robots
      ? params.robots
      : privateOrApp
      ? 'noindex, nofollow, noarchive'
      : 'index, follow';

    upsertMeta('meta[name="robots"]', { name: 'robots' }, resolvedRobots);

    if (params.canonicalOverride) {
      upsertLink('canonical', params.canonicalOverride);
      upsertMeta('meta[property="og:url"]', { property: 'og:url' }, params.canonicalOverride);
    } else if (!privateOrApp && !tenantRoute) {
      const canonicalUrl = getCanonicalUrl(p, { hostname });
      upsertLink('canonical', canonicalUrl);
      upsertMeta('meta[property="og:url"]', { property: 'og:url' }, canonicalUrl);
    }

    // Reciprocal hreflang links for bilingual public marketing routes
    document.querySelectorAll('link[rel="alternate"][hreflang]').forEach((node) => {
      if (params.skipHreflang || privateOrApp || tenantRoute || resolvedRobots.startsWith('noindex')) {
        node.remove();
      }
    });
    if (!params.skipHreflang && !privateOrApp && !tenantRoute && !resolvedRobots.startsWith('noindex')) {
      for (const item of getHreflangLinks(p)) {
        upsertLink('alternate', item.href, { hreflang: item.hreflang });
      }
    }

    const { lang: pathLang } = stripLanguagePrefix(p);
    upsertMeta(
      'meta[property="og:locale"]',
      { property: 'og:locale' },
      pathLang === 'bn' ? 'bn_BD' : 'en_BD'
    );
    upsertMeta(
      'meta[property="og:locale:alternate"]',
      { property: 'og:locale:alternate' },
      pathLang === 'bn' ? 'en_BD' : 'bn_BD'
    );
    upsertMeta('meta[property="og:type"]', { property: 'og:type' }, params.ogType || 'website');

    const imgUrl = params.ogImage || OG_IMAGE_URL;
    const imgAlt = params.ogImageAlt || OG_IMAGE_ALT_BY_LANG[pathLang];
    upsertMeta('meta[property="og:image"]', { property: 'og:image' }, imgUrl);
    upsertMeta('meta[property="og:image:type"]', { property: 'og:image:type' }, 'image/png');
    upsertMeta('meta[property="og:image:width"]', { property: 'og:image:width' }, String(OG_IMAGE_WIDTH));
    upsertMeta('meta[property="og:image:height"]', { property: 'og:image:height' }, String(OG_IMAGE_HEIGHT));
    upsertMeta('meta[property="og:image:alt"]', { property: 'og:image:alt' }, imgAlt);
    upsertMeta('meta[name="twitter:card"]', { name: 'twitter:card' }, 'summary_large_image');
    upsertMeta('meta[name="twitter:image"]', { name: 'twitter:image' }, imgUrl);
    upsertMeta('meta[name="twitter:image:alt"]', { name: 'twitter:image:alt' }, imgAlt);

    if (params.title) {
      document.title = params.title;
      upsertMeta('meta[property="og:title"]', { property: 'og:title' }, params.title);
      upsertMeta('meta[name="twitter:title"]', { name: 'twitter:title' }, params.title);
    }

    if (params.description) {
      upsertMeta('meta[name="description"]', { name: 'description' }, params.description);
      upsertMeta('meta[property="og:description"]', { property: 'og:description' }, params.description);
      upsertMeta('meta[name="twitter:description"]', { name: 'twitter:description' }, params.description);
    }

    if (jsonLdString && !privateOrApp && !tenantRoute) {
      let serialized = jsonLdString;
      if (pathLang === 'bn' && params.jsonLd && Array.isArray(params.jsonLd['@graph'])) {
        const localizedGraph = (params.jsonLd['@graph'] as JsonLdNode[]).map((node) =>
          node['@type'] === 'SoftwareApplication' && node['@id'] === `${SITE_ORIGIN}/#software`
            ? buildSoftwareApplicationSchema('bn')
            : node
        );
        serialized = JSON.stringify({ ...params.jsonLd, '@graph': localizedGraph });
      }
      let scriptEl = document.getElementById('goamaas-jsonld') as HTMLScriptElement | null;
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.id = 'goamaas-jsonld';
        scriptEl.type = 'application/ld+json';
        document.head.appendChild(scriptEl);
      }
      scriptEl.textContent = serialized;
    }
  }, [
    params.title,
    params.description,
    params.robots,
    params.ogType,
    params.ogImage,
    params.ogImageAlt,
    params.canonicalOverride,
    params.skipHreflang,
    jsonLdString,
  ]);
}
