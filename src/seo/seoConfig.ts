export type SeoLanguage = 'en' | 'bn';

export const SITE_ORIGIN = 'https://www.amaas.xyz';
export const APP_ORIGIN = 'https://app.amaas.xyz';
export const OG_IMAGE_PATH = '/og-banner.png';
export const OG_IMAGE_URL = `${SITE_ORIGIN}${OG_IMAGE_PATH}`;
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_ALT_BY_LANG: Record<SeoLanguage, string> = {
  en: 'GoAMAAS — Website Builder & Business Platform in Bangladesh by AMAAS Technologies',
  bn: 'GoAMAAS — বাংলাদেশের ওয়েবসাইট বিল্ডার ও বিজনেস প্ল্যাটফর্ম — AMAAS Technologies'.normalize('NFC'),
};
export const OG_IMAGE_ALT = OG_IMAGE_ALT_BY_LANG.en;

export const SITE_LASTMOD_DEFAULT = '2026-12-23';

/**
 * Verified organization details strictly from the repository.
 * `sameAs` is intentionally empty until the owner supplies verified official social URLs.
 */
export const COMPANY_INFO = {
  brandName: 'GoAMAAS',
  legalName: 'AMAAS Technologies',
  url: SITE_ORIGIN,
  appUrl: APP_ORIGIN,
  telephone: '+8801605012812',
  logoUrl: `${SITE_ORIGIN}/favicon.svg`,
  mapsUrl: 'https://www.google.com/maps/dir/?api=1&destination=Fulbarigate,+KUET-9203,+Khulna,+Bangladesh',
  address: {
    streetAddress: 'Fulbarigate, KUET-9203',
    addressLocality: 'Khulna',
    postalCode: '9203',
    addressCountry: 'BD',
  },
  sameAs: [] as readonly string[],
} as const;

export const PRIVATE_PATH_PREFIXES = [
  '/admin',
  '/dashboard',
  '/onboarding',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/auth',
  '/api',
] as const;

export const DUPLICATE_TENANT_PREFIXES = ['/sites/', '/site/'] as const;

export function normalizeSeoPath(pathname: string): string {
  const raw = (pathname || '/').split('?')[0].split('#')[0].trim();
  if (!raw || raw === '/') return '/';
  const withLeadingSlash = raw.startsWith('/') ? raw : `/${raw}`;
  const collapsed = withLeadingSlash.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : '/';
}

export function stripLanguagePrefix(pathname: string): { lang: SeoLanguage; basePath: string } {
  const normalized = normalizeSeoPath(pathname);
  if (normalized === '/bn') {
    return { lang: 'bn', basePath: '/' };
  }
  if (normalized.startsWith('/bn/')) {
    const rest = normalized.slice(3);
    return { lang: 'bn', basePath: normalizeSeoPath(rest) };
  }
  return { lang: 'en', basePath: normalized };
}

export function localizedPath(basePath: string, lang: SeoLanguage): string {
  const normalized = stripLanguagePrefix(basePath).basePath;
  if (lang === 'bn') {
    return normalized === '/' ? '/bn/' : `/bn${normalized}`;
  }
  return normalized;
}

export function isAppHost(hostname?: string): boolean {
  const host = (hostname || '').toLowerCase().trim();
  return host === 'app.amaas.xyz';
}

export function isPrivatePath(pathname: string): boolean {
  const { basePath } = stripLanguagePrefix(pathname);
  return PRIVATE_PATH_PREFIXES.some(
    (prefix) => basePath === prefix || basePath.startsWith(`${prefix}/`)
  );
}

export function isTenantPath(pathname: string): boolean {
  const normalized = normalizeSeoPath(pathname);
  return (
    normalized.startsWith('/s/') ||
    normalized.startsWith('/sites/') ||
    normalized.startsWith('/site/')
  );
}

export function getCanonicalUrl(pathname: string, options?: { hostname?: string }): string {
  const host = (options?.hostname || '').toLowerCase().trim();
  if (host === 'app.amaas.xyz') {
    const normalized = normalizeSeoPath(pathname);
    return `${APP_ORIGIN}${normalized}`;
  }
  const { lang, basePath } = stripLanguagePrefix(pathname);
  const pathPart = localizedPath(basePath, lang);
  return `${SITE_ORIGIN}${pathPart}`;
}

export interface HreflangLink {
  hreflang: 'en' | 'bn' | 'x-default';
  href: string;
}

export function getHreflangLinks(pathname: string): HreflangLink[] {
  const { basePath } = stripLanguagePrefix(pathname);
  const enPath = localizedPath(basePath, 'en');
  const bnPath = localizedPath(basePath, 'bn');
  return [
    { hreflang: 'en', href: `${SITE_ORIGIN}${enPath}` },
    { hreflang: 'bn', href: `${SITE_ORIGIN}${bnPath}` },
    { hreflang: 'x-default', href: `${SITE_ORIGIN}${enPath}` },
  ];
}

export function getTenantCanonicalUrl(params: {
  subdomain?: string | null;
  customDomain?: string | null;
  subPath?: string;
}): string {
  const cleanSubPath = (() => {
    const p = normalizeSeoPath(params.subPath || '/');
    return p === '/' ? '/' : p;
  })();
  const cleanCustom = (params.customDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (cleanCustom && cleanCustom.includes('.') && !cleanCustom.endsWith('.amaas.xyz')) {
    return `https://${cleanCustom}${cleanSubPath}`;
  }
  const cleanSub = (params.subdomain || '').trim().toLowerCase();
  if (cleanSub) {
    return `https://${cleanSub}.amaas.xyz${cleanSubPath}`;
  }
  return `${SITE_ORIGIN}/`;
}

export interface LocalizedMeta {
  title: string;
  description: string;
}

export interface RouteSeoEntry {
  basePath: string;
  lastmod: string;
  ogType: 'website' | 'article';
  en: LocalizedMeta;
  bn: LocalizedMeta;
}

export const CORE_MARKETING_SEO: Record<string, RouteSeoEntry> = {
  '/': {
    basePath: '/',
    lastmod: SITE_LASTMOD_DEFAULT,
    ogType: 'website',
    en: {
      title: 'GoAMAAS — Website Builder & Business Platform in Bangladesh',
      description:
        'Launch a business website in Bangladesh for ৳600/mo with free hosting and .amaas.xyz subdomain. Manage ecommerce orders, stock, and customers free.',
    },
    bn: {
      title: 'GoAMAAS — বাংলাদেশের ওয়েবসাইট বিল্ডার ও বিজনেস প্ল্যাটফর্ম'.normalize('NFC'),
      description:
        'বাংলাদেশে মাসে ৳৬০০-এ ফ্রি হোস্টিং ও .amaas.xyz সাবডোমেইনসহ ব্যবসার ওয়েবসাইট চালু করুন। ই-কমার্স অর্ডার, স্টক ও কাস্টমার পরিচালনা করুন বিনামূল্যে।'.normalize(
          'NFC'
        ),
    },
  },
  '/features': {
    basePath: '/features',
    lastmod: SITE_LASTMOD_DEFAULT,
    ogType: 'website',
    en: {
      title: 'Platform Features — GoAMAAS Website & Commerce Tools',
      description:
        'Explore GoAMAAS tools: visual website builder, multi-channel orders, warehouse inventory, COD landing pages, CRM, analytics, and AI automations.',
    },
    bn: {
      title: 'প্ল্যাটফর্ম ফিচার — GoAMAAS ওয়েবসাইট ও কমার্স টুলস',
      description:
        'GoAMAAS-এর ভিজ্যুয়াল ওয়েবসাইট বিল্ডার, মাল্টি-চ্যানেল অর্ডার, ইনভেন্টরি ট্র্যাকিং, COD ল্যান্ডিং পেজ, কাস্টমার CRM ও অ্যানালিটিক্স ফিচার দেখুন।',
    },
  },
  '/solutions': {
    basePath: '/solutions',
    lastmod: SITE_LASTMOD_DEFAULT,
    ogType: 'website',
    en: {
      title: 'Industry Solutions — GoAMAAS for Small Businesses',
      description:
        'See how GoAMAAS powers fashion boutiques, electronics shops, organic food brands, D2C sellers, clinics, and wholesale businesses in Bangladesh.',
    },
    bn: {
      title: 'ব্যবসাভিত্তিক সলিউশন — ছোট ব্যবসার জন্য GoAMAAS',
      description:
        'ফ্যাশন বুটিক, ইলেকট্রনিক্স শপ, অর্গানিক ফুড, D2C ব্র্যান্ড, ক্লিনিক ও পাইকারি ব্যবসার জন্য GoAMAAS-এর কার্যকর ওয়েবসাইট ও অর্ডার সমাধান জানুন।',
    },
  },
  '/pricing': {
    basePath: '/pricing',
    lastmod: SITE_LASTMOD_DEFAULT,
    ogType: 'website',
    en: {
      title: 'GoAMAAS Pricing — Free Dashboard (৳0) & Website (৳600/mo)',
      description:
        'Compare transparent BDT pricing: 100% free Merchant Dashboard (৳0/mo), GoAMAAS Website (৳600/mo), AI automation plans, and custom web packages.',
    },
    bn: {
      title: 'GoAMAAS প্রাইসিং — ফ্রি ড্যাশবোর্ড ও ৳৬০০/মাস ওয়েবসাইট',
      description:
        'বাংলাদেশি টাকায় স্বচ্ছ প্রাইসিং: আজীবন ফ্রি মার্চেন্ট ড্যাশবোর্ড (৳০), GoAMAAS Website (৳৬০০/মাস), AI অটোমেশন ও কাস্টম ওয়েবসাইট প্যাকেজ।',
    },
  },
  '/about': {
    basePath: '/about',
    lastmod: SITE_LASTMOD_DEFAULT,
    ogType: 'website',
    en: {
      title: 'About AMAAS Technologies — Makers of GoAMAAS',
      description:
        'Learn how AMAAS Technologies in Fulbarigate, Khulna builds simple website creation and commerce operations software for growing small businesses.',
    },
    bn: {
      title: 'আমাদের সম্পর্কে — AMAAS Technologies ও GoAMAAS',
      description:
        'জানুন কীভাবে খুলনার ফুলবাড়িগেট, কুয়েট-৯২০৩ থেকে AMAAS Technologies ছোট ব্যবসার জন্য সহজ ওয়েবসাইট ও কমার্স ম্যানেজমেন্ট সফটওয়্যার তৈরি করছে।',
    },
  },
  '/contact': {
    basePath: '/contact',
    lastmod: SITE_LASTMOD_DEFAULT,
    ogType: 'website',
    en: {
      title: 'Contact GoAMAAS — Support, Sales & Custom Web Briefs',
      description:
        'Contact AMAAS Technologies in Khulna, Bangladesh (+8801605012812) for GoAMAAS website subscriptions, AI automation setup, or custom web projects.',
    },
    bn: {
      title: 'যোগাযোগ — GoAMAAS সাপোর্ট, সেলস ও কাস্টম ওয়েব প্রজেক্ট',
      description:
        'GoAMAAS ওয়েবসাইট সাবস্ক্রিপশন, AI অটোমেশন বা কাস্টম ওয়েবসাইট প্রজেক্টের জন্য খুলনায় AMAAS Technologies (+8801605012812) টিমের সাথে যোগাযোগ করুন।',
    },
  },
  '/create-website': {
    basePath: '/create-website',
    lastmod: SITE_LASTMOD_DEFAULT,
    ogType: 'website',
    en: {
      title: 'Create Your Business Website — GoAMAAS Website Builder',
      description:
        'Build, preview, and publish your mobile-ready business website on GoAMAAS for ৳600/mo with free hosting and a free businessname.amaas.xyz subdomain.',
    },
    bn: {
      title: 'ব্যবসার ওয়েবসাইট তৈরি করুন — GoAMAAS বিল্ডার',
      description:
        'মাসে ৳৬০০-এ ফ্রি ক্লাউড হোস্টিং ও businessname.amaas.xyz সাবডোমেইনসহ মোবাইল-রেডি ব্যবসার ওয়েবসাইট তৈরি, প্রিভিউ ও পাবলিশ করুন।',
    },
  },
};

export const SAAS_LANDING_PATHS = [
  '/website-builder',
  '/ecommerce-website-builder',
  '/ai-automation',
  '/business-management-platform',
  '/landing-page-builder',
  '/custom-website-development',
] as const;

export const LEGAL_PAGE_PATHS = [
  '/privacy',
  '/terms',
  '/refund-policy',
] as const;
