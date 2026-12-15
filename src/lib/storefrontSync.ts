import {
  MerchantCheckoutSettings,
  OrderItem,
  OrderItemMetadata,
  Product,
  ProductCatalogMetaEntry,
  PublicBusinessWorkspaceConfig,
  SubscribedWebsite,
  WebsiteBlogConfig,
  WebsiteBlogPost,
  WebsiteCustomLink,
  WebsiteProductItem,
  WebsiteSectionConfig,
  WebsiteThemeSettings,
} from '../types';
import { sanitizePublicBusinessWorkspace } from '../data/businessCapabilities';
import {
  isValidCustomerPaymentReference,
  sanitizeCheckoutSettingsForPublic,
} from './checkoutSettings';

export const STOREFRONT_META_SOCIAL_KEY = '__storefrontMeta';

const ALLOWED_SOCIAL_KEYS = ['facebook', 'instagram', 'twitter', 'linkedin', 'youtube'] as const;

/**
 * Validates and normalizes Google Maps URLs and share links securely.
 * Supports:
 * - https://maps.app.goo.gl/... / https://goo.gl/maps/...
 * - https://www.google.com/maps/... / https://maps.google.com/...
 * Returns sanitized URL and optionally extracted latitude & longitude.
 */
export function validateAndNormalizeGoogleMapsUrl(rawUrl?: string): {
  valid: boolean;
  normalizedUrl?: string;
  latitude?: number;
  longitude?: number;
  error?: string;
} {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false };
  }

  // Enforce http/https protocol
  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith('http://') || trimmed.startsWith('https://') ? trimmed : `https://${trimmed}`);
  } catch {
    return { valid: false, error: 'Please enter a valid Google Maps link (e.g. https://maps.app.goo.gl/... or https://maps.google.com/...)' };
  }

  const hostname = parsed.hostname.toLowerCase();
  const isGoogleMapsHost =
    hostname === 'maps.app.goo.gl' ||
    hostname === 'goo.gl' ||
    hostname === 'maps.google.com' ||
    hostname.endsWith('.google.com') ||
    hostname === 'google.com';

  if (!isGoogleMapsHost) {
    return { valid: false, error: 'Only official Google Maps links (maps.google.com, maps.app.goo.gl, goo.gl/maps) are supported.' };
  }

  // Attempt coordinates extraction: @lat,lng,zoom or ?q=lat,lng or &ll=lat,lng
  let lat: number | undefined;
  let lng: number | undefined;

  const atMatch = parsed.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const pLat = parseFloat(atMatch[1]);
    const pLng = parseFloat(atMatch[2]);
    if (Number.isFinite(pLat) && Number.isFinite(pLng) && pLat >= -90 && pLat <= 90 && pLng >= -180 && pLng <= 180) {
      lat = pLat;
      lng = pLng;
    }
  }

  if (lat === undefined) {
    const qParam = parsed.searchParams.get('q') || parsed.searchParams.get('ll') || '';
    const qMatch = qParam.match(/^(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (qMatch) {
      const pLat = parseFloat(qMatch[1]);
      const pLng = parseFloat(qMatch[2]);
      if (Number.isFinite(pLat) && Number.isFinite(pLng) && pLat >= -90 && pLat <= 90 && pLng >= -180 && pLng <= 180) {
        lat = pLat;
        lng = pLng;
      }
    }
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    latitude: lat,
    longitude: lng,
  };
}

/**
 * Generates an authoritative "Get Directions" link for Google Maps.
 * Priority:
 * 1. Resolved coordinates (daddr=lat,lng)
 * 2. Verified Google Maps share URL
 * 3. Business Name + Exact Physical Address query
 */
export function buildGoogleMapsDirectionsUrl(options: {
  businessName?: string;
  address?: string;
  mapsShareUrl?: string;
  latitude?: number;
  longitude?: number;
}): string | undefined {
  const { businessName, address, mapsShareUrl, latitude, longitude } = options;

  if (typeof latitude === 'number' && typeof longitude === 'number' && Number.isFinite(latitude) && Number.isFinite(longitude)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;
  }

  if (mapsShareUrl && mapsShareUrl.trim()) {
    const validated = validateAndNormalizeGoogleMapsUrl(mapsShareUrl);
    if (validated.valid && validated.normalizedUrl) {
      if (validated.latitude && validated.longitude) {
        return `https://www.google.com/maps/dir/?api=1&destination=${validated.latitude},${validated.longitude}`;
      }
      return validated.normalizedUrl;
    }
  }

  const cleanAddr = (address || '').trim();
  const cleanBiz = (businessName || '').trim();
  if (cleanAddr) {
    const query = cleanBiz ? `${cleanBiz}, ${cleanAddr}` : cleanAddr;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  return undefined;
}

export function slugifyBlogTitle(title: string): string {
  return (title || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `post-${Date.now()}`;
}

export function isUntouchedDisabledBlogConfig(raw: any): boolean {
  if (!raw || typeof raw !== 'object') return false;
  if (raw.enabled !== false) return false;
  if (raw.explicitlyDisabled === true || raw.explicitly_disabled === true) return false;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const desc = typeof raw.description === 'string' ? raw.description.trim() : '';
  const coverRaw =
    typeof raw.coverImageUrl === 'string'
      ? raw.coverImageUrl.trim()
      : typeof raw.cover_image_url === 'string'
      ? raw.cover_image_url.trim()
      : '';
  return (!title || title === 'Our Blog') && !desc && !coverRaw;
}

export function normalizeWebsiteBlogConfig(raw?: any): SubscribedWebsite['blogConfig'] {
  if (!raw || typeof raw !== 'object') {
    return { enabled: false, title: 'Our Blog', description: 'Latest news, updates and articles.' };
  }
  const coverUrlRaw = typeof raw.coverImageUrl === 'string'
    ? raw.coverImageUrl
    : typeof raw.cover_image_url === 'string'
    ? raw.cover_image_url
    : '';
  const explicitlyDisabled =
    raw.enabled === false &&
    (raw.explicitlyDisabled === true || raw.explicitly_disabled === true);
  return {
    enabled: Boolean(raw.enabled),
    ...(explicitlyDisabled ? { explicitlyDisabled: true } : {}),
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Our Blog',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    coverImageUrl: coverUrlRaw.trim() || undefined,
  };
}

export function resolveEffectiveStorefrontBlogConfig(
  candidates: Array<any>,
  publishedPostsCount: number,
  fallbackTitle = 'Our Blog'
): WebsiteBlogConfig | undefined {
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    if (publishedPostsCount > 0 && isUntouchedDisabledBlogConfig(candidate)) {
      continue;
    }
    return normalizeWebsiteBlogConfig(candidate);
  }
  if (publishedPostsCount > 0) {
    return {
      enabled: true,
      title: fallbackTitle,
      description: 'Latest news, updates and articles.',
    };
  }
  const firstCandidate = candidates.find(
    (c) => c && typeof c === 'object' && !Array.isArray(c)
  );
  return firstCandidate ? normalizeWebsiteBlogConfig(firstCandidate) : undefined;
}

export interface PublicStorefrontMetaEnvelope {
  heroImageUrl?: string;
  heroCtaText?: string;
  heroCtaLink?: string;
  secondaryCtaText?: string;
  secondaryCtaLink?: string;
  bannerImageUrl?: string;
  bannerTitle?: string;
  bannerSubtitle?: string;
  bannerCtaText?: string;
  bannerCtaLink?: string;
  customLinks?: WebsiteCustomLink[];
  sections?: WebsiteSectionConfig[];
  themeSettings?: WebsiteThemeSettings;
  customDomain?: string;
  nicheLabel?: string;
  blogConfig?: SubscribedWebsite['blogConfig'];
  blogPosts?: SubscribedWebsite['blogPosts'];
  checkoutSettings?: MerchantCheckoutSettings;
  businessWorkspace?: PublicBusinessWorkspaceConfig;
}

export function sanitizeSocialLinksObject(raw: unknown): SubscribedWebsite['socialLinks'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const src = raw as Record<string, unknown>;
  const clean: SubscribedWebsite['socialLinks'] = {};
  for (const key of ALLOWED_SOCIAL_KEYS) {
    const val = src[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      clean[key] = val.trim();
    }
  }
  return clean;
}

export function embedPublicStorefrontMetaInConfig(
  rawConfig: Record<string, any>
): Record<string, any> {
  const cleanSocials = sanitizeSocialLinksObject(rawConfig.socialLinks);
  const existingMeta =
    rawConfig.socialLinks &&
    typeof rawConfig.socialLinks === 'object' &&
    !Array.isArray(rawConfig.socialLinks) &&
    rawConfig.socialLinks[STOREFRONT_META_SOCIAL_KEY] &&
    typeof rawConfig.socialLinks[STOREFRONT_META_SOCIAL_KEY] === 'object' &&
    !Array.isArray(rawConfig.socialLinks[STOREFRONT_META_SOCIAL_KEY])
      ? (rawConfig.socialLinks[STOREFRONT_META_SOCIAL_KEY] as Partial<PublicStorefrontMetaEnvelope>)
      : undefined;

  const rawBlogCfg = rawConfig.blogConfig ?? existingMeta?.blogConfig;
  const resolvedMetaBlogConfig =
    rawBlogCfg && typeof rawBlogCfg === 'object' && !Array.isArray(rawBlogCfg)
      ? normalizeWebsiteBlogConfig(rawBlogCfg)
      : undefined;
  const rawBlogPostsSource = Array.isArray(rawConfig.blogPosts)
    ? rawConfig.blogPosts
    : Array.isArray(existingMeta?.blogPosts)
    ? existingMeta.blogPosts
    : undefined;
  const resolvedMetaBlogPosts = Array.isArray(rawBlogPostsSource)
    ? rawBlogPostsSource.filter((p: any) => p && String(p.status || '').trim().toLowerCase() === 'published')
    : undefined;

  const rawCheckoutSettings = rawConfig.checkoutSettings ?? existingMeta?.checkoutSettings;
  const resolvedCheckoutSettings = sanitizeCheckoutSettingsForPublic(rawCheckoutSettings);
  const resolvedBusinessWorkspace = sanitizePublicBusinessWorkspace(
    rawConfig.businessWorkspace ?? existingMeta?.businessWorkspace
  );

  const meta: PublicStorefrontMetaEnvelope = {
    heroImageUrl: typeof rawConfig.heroImageUrl === 'string' ? rawConfig.heroImageUrl.trim() : '',
    heroCtaText: typeof rawConfig.heroCtaText === 'string' ? rawConfig.heroCtaText.trim() : '',
    heroCtaLink: typeof rawConfig.heroCtaLink === 'string' ? rawConfig.heroCtaLink.trim() : '',
    secondaryCtaText:
      typeof rawConfig.secondaryCtaText === 'string' ? rawConfig.secondaryCtaText.trim() : '',
    secondaryCtaLink:
      typeof rawConfig.secondaryCtaLink === 'string' ? rawConfig.secondaryCtaLink.trim() : '',
    bannerImageUrl:
      typeof rawConfig.bannerImageUrl === 'string' ? rawConfig.bannerImageUrl.trim() : '',
    bannerTitle: typeof rawConfig.bannerTitle === 'string' ? rawConfig.bannerTitle.trim() : '',
    bannerSubtitle:
      typeof rawConfig.bannerSubtitle === 'string' ? rawConfig.bannerSubtitle.trim() : '',
    bannerCtaText:
      typeof rawConfig.bannerCtaText === 'string' ? rawConfig.bannerCtaText.trim() : '',
    bannerCtaLink:
      typeof rawConfig.bannerCtaLink === 'string' ? rawConfig.bannerCtaLink.trim() : '',
    customLinks: Array.isArray(rawConfig.customLinks) ? rawConfig.customLinks : [],
    sections: Array.isArray(rawConfig.sections) ? rawConfig.sections : undefined,
    themeSettings:
      rawConfig.themeSettings &&
      typeof rawConfig.themeSettings === 'object' &&
      !Array.isArray(rawConfig.themeSettings)
        ? rawConfig.themeSettings
        : undefined,
    customDomain: typeof rawConfig.customDomain === 'string' ? rawConfig.customDomain.trim() : '',
    nicheLabel: typeof rawConfig.nicheLabel === 'string' ? rawConfig.nicheLabel.trim() : '',
    ...(rawConfig.themeSettings && typeof rawConfig.themeSettings === 'object' && !Array.isArray(rawConfig.themeSettings)
      ? { themeSettings: rawConfig.themeSettings }
      : {}),
    ...(resolvedMetaBlogConfig ? { blogConfig: resolvedMetaBlogConfig } : {}),
    ...(resolvedMetaBlogPosts !== undefined ? { blogPosts: resolvedMetaBlogPosts } : {}),
    ...(resolvedCheckoutSettings ? { checkoutSettings: resolvedCheckoutSettings } : {}),
    ...(resolvedBusinessWorkspace ? { businessWorkspace: resolvedBusinessWorkspace } : {}),
  };

  return {
    ...rawConfig,
    ...(rawConfig.blogConfig !== undefined && resolvedMetaBlogConfig
      ? { blogConfig: resolvedMetaBlogConfig }
      : {}),
    ...(rawConfig.blogPosts !== undefined && resolvedMetaBlogPosts !== undefined
      ? { blogPosts: resolvedMetaBlogPosts }
      : {}),
    ...(rawConfig.checkoutSettings !== undefined && resolvedCheckoutSettings
      ? { checkoutSettings: resolvedCheckoutSettings }
      : {}),
    ...(rawConfig.businessWorkspace !== undefined && resolvedBusinessWorkspace
      ? { businessWorkspace: resolvedBusinessWorkspace }
      : {}),
    socialLinks: {
      ...cleanSocials,
      [STOREFRONT_META_SOCIAL_KEY]: meta,
    },
  };
}

export function extractPublicStorefrontMeta(raw: Record<string, any> | null | undefined): {
  socialLinks: SubscribedWebsite['socialLinks'];
  heroImageUrl?: string;
  heroCtaText?: string;
  heroCtaLink?: string;
  secondaryCtaText?: string;
  secondaryCtaLink?: string;
  bannerImageUrl?: string;
  bannerTitle?: string;
  bannerSubtitle?: string;
  bannerCtaText?: string;
  bannerCtaLink?: string;
  customLinks: WebsiteCustomLink[];
  sections?: WebsiteSectionConfig[];
  themeSettings?: WebsiteThemeSettings;
  customDomain?: string;
  nicheLabel?: string;
  blogConfig?: SubscribedWebsite['blogConfig'];
  blogPosts?: SubscribedWebsite['blogPosts'];
  checkoutSettings?: MerchantCheckoutSettings;
  businessWorkspace?: PublicBusinessWorkspaceConfig;
} {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cfg = src.config && typeof src.config === 'object' ? src.config : {};
  const rawSocials =
    (src.socialLinks && typeof src.socialLinks === 'object' ? src.socialLinks : null) ||
    (cfg.socialLinks && typeof cfg.socialLinks === 'object' ? cfg.socialLinks : {}) ||
    {};

  const metaRaw =
    rawSocials[STOREFRONT_META_SOCIAL_KEY] &&
    typeof rawSocials[STOREFRONT_META_SOCIAL_KEY] === 'object' &&
    !Array.isArray(rawSocials[STOREFRONT_META_SOCIAL_KEY])
      ? (rawSocials[STOREFRONT_META_SOCIAL_KEY] as PublicStorefrontMetaEnvelope)
      : {};

  const pickStr = (key: keyof PublicStorefrontMetaEnvelope): string | undefined => {
    const topVal = src[key];
    if (typeof topVal === 'string' && topVal.trim().length > 0) return topVal.trim();
    const cfgVal = cfg[key];
    if (typeof cfgVal === 'string' && cfgVal.trim().length > 0) return cfgVal.trim();
    if (topVal === '' || cfgVal === '') return undefined;
    const metaVal = metaRaw[key];
    if (typeof metaVal === 'string' && metaVal.trim().length > 0) return metaVal.trim();
    return undefined;
  };

  const customLinks: WebsiteCustomLink[] = Array.isArray(src.customLinks)
    ? src.customLinks
    : Array.isArray(cfg.customLinks)
    ? cfg.customLinks
    : Array.isArray(metaRaw.customLinks)
    ? metaRaw.customLinks
    : [];

  const sections: WebsiteSectionConfig[] | undefined = Array.isArray(src.sections)
    ? src.sections
    : Array.isArray(cfg.sections)
    ? cfg.sections
    : Array.isArray(metaRaw.sections)
    ? metaRaw.sections
    : undefined;

  const themeSettings: WebsiteThemeSettings | undefined =
    src.themeSettings && typeof src.themeSettings === 'object' && !Array.isArray(src.themeSettings)
      ? src.themeSettings
      : cfg.themeSettings &&
        typeof cfg.themeSettings === 'object' &&
        !Array.isArray(cfg.themeSettings)
      ? cfg.themeSettings
      : metaRaw.themeSettings &&
        typeof metaRaw.themeSettings === 'object' &&
        !Array.isArray(metaRaw.themeSettings)
      ? metaRaw.themeSettings
      : undefined;

  const rawBlogConfig = src.blogConfig || cfg.blogConfig || metaRaw.blogConfig;
  const blogConfig =
    rawBlogConfig && typeof rawBlogConfig === 'object'
      ? normalizeWebsiteBlogConfig(rawBlogConfig)
      : undefined;
  const blogPosts = Array.isArray(src.blogPosts)
    ? src.blogPosts
    : Array.isArray(cfg.blogPosts)
    ? cfg.blogPosts
    : Array.isArray(metaRaw.blogPosts)
    ? metaRaw.blogPosts
    : [];

  const checkoutSettings = sanitizeCheckoutSettingsForPublic(
    src.checkoutSettings || cfg.checkoutSettings || metaRaw.checkoutSettings
  );
  const businessWorkspace = sanitizePublicBusinessWorkspace(
    src.businessWorkspace || cfg.businessWorkspace || metaRaw.businessWorkspace
  );

  return {
    socialLinks: sanitizeSocialLinksObject(rawSocials),
    heroImageUrl: pickStr('heroImageUrl'),
    heroCtaText: pickStr('heroCtaText'),
    heroCtaLink: pickStr('heroCtaLink'),
    secondaryCtaText: pickStr('secondaryCtaText'),
    secondaryCtaLink: pickStr('secondaryCtaLink'),
    bannerImageUrl: pickStr('bannerImageUrl'),
    bannerTitle: pickStr('bannerTitle'),
    bannerSubtitle: pickStr('bannerSubtitle'),
    bannerCtaText: pickStr('bannerCtaText'),
    bannerCtaLink: pickStr('bannerCtaLink'),
    customLinks,
    sections,
    themeSettings,
    customDomain: pickStr('customDomain'),
    nicheLabel: pickStr('nicheLabel'),
    blogConfig,
    blogPosts: blogPosts.filter((p: any) => p && String(p.status || '').trim().toLowerCase() === 'published'),
    ...(checkoutSettings ? { checkoutSettings } : {}),
    ...(businessWorkspace ? { businessWorkspace } : {}),
  };
}

export function mapResolvedPublicWebsitePayload(data: Record<string, any>): SubscribedWebsite {
  const storefrontMeta = extractPublicStorefrontMeta(
    data.config && typeof data.config === 'object'
      ? { ...data.config, ...data }
      : data
  );
  const resolvedBlogPosts: WebsiteBlogPost[] = Array.isArray(data.blogPosts)
    ? data.blogPosts.filter(
        (p: any) => p && String(p.status || '').trim().toLowerCase() === 'published'
      )
    : Array.isArray(storefrontMeta.blogPosts)
    ? storefrontMeta.blogPosts.filter(
        (p: any) => p && String(p.status || '').trim().toLowerCase() === 'published'
      )
    : [];
  const resolvedBlogConfig = resolveEffectiveStorefrontBlogConfig(
    [
      data.blogConfig,
      data.blog_config,
      storefrontMeta.blogConfig,
      data.config?.blogConfig,
    ],
    resolvedBlogPosts.length,
    `${data.businessName || data.business_name || 'Our'} Blog`
  );
  const resolvedCheckoutSettings = sanitizeCheckoutSettingsForPublic(
    data.checkoutSettings ||
      data.checkout_settings ||
      storefrontMeta.checkoutSettings ||
      data.config?.checkoutSettings
  );
  const resolvedBusinessWorkspace = sanitizePublicBusinessWorkspace(
    data.businessWorkspace ||
      data.business_workspace ||
      storefrontMeta.businessWorkspace ||
      data.config?.businessWorkspace
  );

  return {
    id: data.id || `site-${data.subdomain}`,
    storeId: data.storeId || data.store_id || '',
    businessName: data.businessName || data.business_name || 'Business',
    ownerName: data.ownerName || 'Merchant',
    email: data.email ?? data.config?.email ?? '',
    phone: data.phone ?? data.config?.phone ?? '',
    niche: data.niche || 'ecommerce',
    nicheLabel: storefrontMeta.nicheLabel || data.template_name || 'Business Storefront',
    templateId: data.templateId || data.template_id || data.config?.templateId || 'tpl-modern-business',
    templateName: data.templateName || data.template_name || 'Modern Executive',
    subdomain: data.subdomain,
    fullDomainUrl: data.fullDomainUrl || data.full_domain || `${data.subdomain}.amaas.xyz`,
    customDomain: storefrontMeta.customDomain,
    brandColor: data.brandColor || data.config?.brandColor || '#2563EB',
    logoUrl: data.logoUrl || data.config?.logoUrl || undefined,
    heroImageUrl: storefrontMeta.heroImageUrl,
    heroCtaText: storefrontMeta.heroCtaText,
    heroCtaLink: storefrontMeta.heroCtaLink,
    secondaryCtaText: storefrontMeta.secondaryCtaText,
    secondaryCtaLink: storefrontMeta.secondaryCtaLink,
    bannerImageUrl: storefrontMeta.bannerImageUrl,
    bannerTitle: storefrontMeta.bannerTitle,
    bannerSubtitle: storefrontMeta.bannerSubtitle,
    bannerCtaText: storefrontMeta.bannerCtaText,
    bannerCtaLink: storefrontMeta.bannerCtaLink,
    address: data.address ?? data.config?.address ?? '',
    headline: data.headline || data.config?.headline || 'Welcome to our official website',
    subheadline: data.subheadline ?? data.config?.subheadline ?? '',
    aboutText: data.aboutText ?? data.config?.aboutText ?? '',
    servicesOrProducts: (
      data.servicesOrProducts ||
      data.config?.servicesOrProducts ||
      data.config?.items ||
      []
    ).filter((item: any) => item && item.isVisible !== false),
    whatsappNumber: data.whatsappNumber ?? data.config?.whatsappNumber ?? data.phone ?? '',
    socialLinks: storefrontMeta.socialLinks,
    customLinks: storefrontMeta.customLinks || [],
    sections: storefrontMeta.sections,
    themeSettings: storefrontMeta.themeSettings,
    blogConfig: resolvedBlogConfig,
    blogPosts: resolvedBlogPosts,
    ...(resolvedCheckoutSettings ? { checkoutSettings: resolvedCheckoutSettings } : {}),
    ...(resolvedBusinessWorkspace ? { businessWorkspace: resolvedBusinessWorkspace } : {}),
    planName: data.planName || data.plan_tier || 'GoAMAAS Website',
    monthlyFee: Number(data.monthlyFee || data.monthly_fee || 600),
    subscriptionStatus: data.subscriptionStatus || data.status || 'active',
    paymentStatus: data.paymentStatus || data.payment_status || 'paid',
    deploymentStatus: data.deploymentStatus || data.deployment_status || 'live',
    sslStatus: 'active',
    subscribedAt: data.subscribedAt || data.subscribed_at || undefined,
    currentPeriodEnd: data.currentPeriodEnd || data.current_period_end || undefined,
    nextBillingDate:
      data.nextBillingDate ||
      (data.currentPeriodEnd || data.current_period_end
        ? new Date(data.currentPeriodEnd || data.current_period_end).toISOString().split('T')[0]
        : ''),
    createdAt: data.createdAt || data.created_at || new Date().toISOString(),
    lastUpdatedAt: data.lastUpdatedAt || data.updated_at || new Date().toISOString(),
    resourceUsage: data.resourceUsage || data.resource_usage || {
      pagesCount: 1,
      pagesLimit: 10,
      storageUsedMb: 12,
      storageLimitMb: 1024,
      bandwidthUsedGb: 1.2,
      bandwidthLimitGb: 25,
      monthlyUpdatesUsed: 0,
      monthlyUpdatesLimit: 999,
    },
  };
}

// ==============================================================================
// Store <-> Website Product Synchronization & Publishing State
// ==============================================================================

export type ProductWebsiteSyncState = 'published' | 'update_pending' | 'unavailable' | 'draft';

export function getEffectiveProductUnitPrice(product: {
  price: number;
  discountPrice?: number;
}): { unitPrice: number; hasDiscount: boolean; originalPrice?: number } {
  const basePrice = Math.max(0, Number(product.price) || 0);
  const disc =
    typeof product.discountPrice === 'number' && Number.isFinite(product.discountPrice)
      ? Number(product.discountPrice)
      : 0;
  if (disc > 0 && disc < basePrice) {
    return { unitPrice: disc, hasDiscount: true, originalPrice: basePrice };
  }
  return { unitPrice: basePrice, hasDiscount: false };
}

export function buildWebsiteProductItemFromProduct(
  product: Product,
  sortOrderOverride?: number
): WebsiteProductItem {
  const { unitPrice, hasDiscount, originalPrice } = getEffectiveProductUnitPrice(product);
  const cleanStock = Math.max(0, Math.trunc(Number(product.stock) || 0));
  const inStock = product.status === 'active' && cleanStock > 0;

  return {
    id: product.id,
    productId: product.id,
    sku: (product.sku || '').trim() || undefined,
    name: product.name.trim(),
    price: `৳${unitPrice.toLocaleString()}`,
    priceNumeric: Math.max(0, Number(product.price) || 0),
    discountPrice: hasDiscount ? unitPrice : undefined,
    originalPrice: hasDiscount && originalPrice ? `৳${originalPrice.toLocaleString()}` : undefined,
    description: (product.description || '').trim(),
    imageUrl: (product.image || '').trim() || undefined,
    category: (product.category || '').trim() || undefined,
    stock: cleanStock,
    inStock,
    isVisible: product.isVisible !== false && product.status !== 'archived',
    sortOrder: sortOrderOverride ?? product.sortOrder ?? 0,
    isFeatured: product.isFeatured === true,
    publishedAt: new Date().toISOString(),
  };
}

export function upsertProductIntoWebsiteCatalog(
  existingItems: WebsiteProductItem[],
  product: Product,
  options?: { visible?: boolean }
): WebsiteProductItem[] {
  const targetVisible = options?.visible ?? (product.isVisible !== false && product.status === 'active');
  const normalizedProduct: Product = {
    ...product,
    isVisible: targetVisible,
  };
  const nextEntry = buildWebsiteProductItemFromProduct(normalizedProduct);
  const cleanSku = (product.sku || '').trim().toLowerCase();

  let matched = false;
  const deduplicated: WebsiteProductItem[] = [];
  const seenProductIds = new Set<string>();

  for (const item of existingItems || []) {
    if (!item) continue;
    const itemProdId = (item.productId || item.id || '').trim();
    const isMatch =
      itemProdId === product.id ||
      (cleanSku.length > 0 && (item.sku || '').trim().toLowerCase() === cleanSku);

    if (isMatch) {
      if (!matched) {
        deduplicated.push({
          ...nextEntry,
          sortOrder: product.sortOrder ?? item.sortOrder ?? deduplicated.length,
        });
        seenProductIds.add(product.id);
        matched = true;
      }
      continue;
    }

    if (itemProdId && seenProductIds.has(itemProdId)) {
      continue;
    }
    if (itemProdId) {
      seenProductIds.add(itemProdId);
    }
    deduplicated.push(item);
  }

  if (!matched && targetVisible) {
    deduplicated.push({
      ...nextEntry,
      sortOrder: product.sortOrder ?? deduplicated.length,
    });
  }

  return deduplicated.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export function removeProductFromWebsiteCatalog(
  existingItems: WebsiteProductItem[],
  productId: string,
  sku?: string
): WebsiteProductItem[] {
  const cleanId = (productId || '').trim();
  const cleanSku = (sku || '').trim().toLowerCase();
  return (existingItems || []).filter((item) => {
    if (!item) return false;
    if ((item.productId || '').trim() === cleanId || (item.id || '').trim() === cleanId) {
      return false;
    }
    if (cleanSku && (item.sku || '').trim().toLowerCase() === cleanSku) {
      return false;
    }
    return true;
  });
}

/**
 * Merges `public.products` rows with rich website metadata (`productCatalogMeta` & `servicesOrProducts`)
 * so `image`, `discountPrice`, `websiteId`, `isVisible`, and `sortOrder` persist reliably even when
 * `public.products` uses the Production `20261018` schema baseline.
 */
export function mergeStoreProductsWithWebsites(
  dbProducts: Product[],
  websites: SubscribedWebsite[]
): Product[] {
  if (!websites || websites.length === 0) {
    return dbProducts;
  }

  return dbProducts.map((prod) => {
    let resolvedWebsiteId = prod.websiteId;
    let resolvedImage = prod.image;
    let resolvedDiscountPrice = prod.discountPrice;
    let resolvedIsVisible = prod.isVisible;
    let resolvedSortOrder = prod.sortOrder;
    let resolvedIsFeatured = prod.isFeatured;

    for (const site of websites) {
      const metaMap = site.productCatalogMeta || {};
      const metaEntry: ProductCatalogMetaEntry | undefined = metaMap[prod.id];

      const publishedMatch = (site.servicesOrProducts || []).find(
        (item) =>
          item &&
          (item.productId === prod.id ||
            item.id === prod.id ||
            (prod.sku && item.sku && item.sku.trim().toLowerCase() === prod.sku.trim().toLowerCase()))
      );

      if (metaEntry || publishedMatch) {
        if (!resolvedWebsiteId) {
          resolvedWebsiteId = metaEntry?.websiteId || site.id;
        }
        if (!resolvedImage) {
          resolvedImage = metaEntry?.imageUrl || publishedMatch?.imageUrl || undefined;
        }
        if (resolvedDiscountPrice === undefined) {
          resolvedDiscountPrice =
            metaEntry?.discountPrice ?? publishedMatch?.discountPrice ?? undefined;
        }
        if (resolvedIsVisible === undefined || prod.websiteId === undefined) {
          if (publishedMatch && publishedMatch.isVisible !== false) {
            resolvedIsVisible = true;
          } else if (metaEntry?.isVisible !== undefined) {
            resolvedIsVisible = metaEntry.isVisible;
          } else {
            resolvedIsVisible = Boolean(publishedMatch && publishedMatch.isVisible !== false);
          }
        }
        if (resolvedSortOrder === undefined) {
          resolvedSortOrder = metaEntry?.sortOrder ?? publishedMatch?.sortOrder ?? 0;
        }
        if (resolvedIsFeatured === undefined) {
          if (metaEntry?.isFeatured !== undefined) {
            resolvedIsFeatured = metaEntry.isFeatured;
          } else if (publishedMatch?.isFeatured !== undefined) {
            resolvedIsFeatured = publishedMatch.isFeatured;
          }
        }
        break;
      }
    }

    return {
      ...prod,
      websiteId: resolvedWebsiteId,
      image: resolvedImage,
      discountPrice: resolvedDiscountPrice,
      isVisible: resolvedIsVisible ?? false,
      sortOrder: resolvedSortOrder,
      isFeatured: resolvedIsFeatured ?? false,
    };
  });
}

export function computeProductWebsiteSyncState(
  product: Product,
  websites: SubscribedWebsite[]
): {
  state: ProductWebsiteSyncState;
  website: SubscribedWebsite | null;
  publishedItem: WebsiteProductItem | null;
} {
  const targetSite =
    (product.websiteId ? websites.find((w) => w.id === product.websiteId) : null) ||
    websites.find((w) =>
      (w.servicesOrProducts || []).some(
        (it) => it && (it.productId === product.id || it.id === product.id)
      )
    ) ||
    null;

  const publishedItem = targetSite
    ? (targetSite.servicesOrProducts || []).find(
        (it) =>
          it &&
          it.isVisible !== false &&
          (it.productId === product.id ||
            it.id === product.id ||
            (product.sku && it.sku && it.sku.trim().toLowerCase() === product.sku.trim().toLowerCase()))
      ) || null
    : null;

  if (product.stock <= 0 || product.status === 'archived') {
    return { state: 'unavailable', website: targetSite, publishedItem };
  }

  if (!targetSite || product.status === 'draft' || !publishedItem || product.isVisible === false) {
    // Check if staged in draftConfig.servicesOrProducts on targetSite
    const stagedInDraft = targetSite?.draftConfig?.servicesOrProducts?.some(
      (it) => it && it.isVisible !== false && (it.productId === product.id || it.id === product.id)
    );
    if (stagedInDraft) {
      return { state: 'update_pending', website: targetSite || null, publishedItem };
    }
    return { state: 'draft', website: targetSite, publishedItem: null };
  }

  // Product is present in published servicesOrProducts — check if any field drifted or site is not yet live
  const { unitPrice, hasDiscount } = getEffectiveProductUnitPrice(product);
  const expectedDiscount = hasDiscount ? unitPrice : undefined;
  const priceDrifted =
    (publishedItem.priceNumeric !== undefined && publishedItem.priceNumeric !== product.price) ||
    (publishedItem.discountPrice ?? undefined) !== expectedDiscount;
  const contentDrifted =
    publishedItem.name.trim() !== product.name.trim() ||
    (publishedItem.description || '').trim() !== (product.description || '').trim() ||
    (publishedItem.imageUrl || '') !== (product.image || '') ||
    (publishedItem.stock !== undefined && publishedItem.stock !== product.stock);

  if (priceDrifted || contentDrifted || targetSite.deploymentStatus !== 'live') {
    return { state: 'update_pending', website: targetSite, publishedItem };
  }

  return { state: 'published', website: targetSite, publishedItem };
}

// ==============================================================================
// Public Storefront Customer Checkout Validation & Order Metadata Helpers
// ==============================================================================

export type PublicDeliveryMethod =
  | 'Inside Dhaka'
  | 'Outside Dhaka'
  | 'Store Pickup'
  | 'inside_dhaka'
  | 'outside_dhaka'
  | 'store_pickup'
  | string;

export interface PublicCustomerOrderInput {
  subdomain: string;
  websiteId?: string;
  checkoutAttemptId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  shippingAddress: string;
  city: string;
  deliveryArea?: string;
  deliveryInstructions?: string;
  orderNotes?: string;
  customer?: {
    name?: string;
    phone?: string;
    email?: string;
    address?: string;
    city?: string;
    area?: string;
    deliveryInstructions?: string;
    orderNotes?: string;
  };
  deliveryMethod: PublicDeliveryMethod;
  deliveryZoneId?: string;
  paymentMethod: 'Cash on Delivery (COD)' | 'bKash' | 'Nagad' | 'Rocket' | 'Bank Transfer' | 'SSLCommerz';
  paymentMethodId?: string;
  paymentReference?: string;
  paymentSenderNumber?: string;
  items: Array<{
    productId: string;
    quantity: number;
  }>;
}

export const BD_OR_INTL_PHONE_REGEX = /^(?:\+?8801[3-9]\d{8}|01[3-9]\d{8}|\+?[1-9]\d{7,14})$/;

export function normalizeCustomerPhone(raw: string): string {
  return (raw || '').replace(/[\s()-]+/g, '').trim();
}

export function getBangladeshPhoneVariants(raw: string): string[] {
  const cleaned = normalizeCustomerPhone(raw);
  if (!cleaned || cleaned.toLowerCase() === 'notprovided' || !/\d/.test(cleaned)) return [];
  const digits = cleaned.replace(/^\+/, '');
  const variants = new Set<string>([cleaned]);

  if (/^8801[3-9]\d{8}$/.test(digits)) {
    const local = `0${digits.slice(3)}`;
    variants.add(local);
    variants.add(digits);
    variants.add(`+${digits}`);
  } else if (/^01[3-9]\d{8}$/.test(digits)) {
    variants.add(digits);
    variants.add(`88${digits}`);
    variants.add(`+88${digits}`);
  }

  return Array.from(variants);
}

export function phonesMatch(a?: string | null, b?: string | null): boolean {
  const va = getBangladeshPhoneVariants(String(a || ''));
  const vb = new Set(getBangladeshPhoneVariants(String(b || '')));
  if (va.length === 0 || vb.size === 0) return false;
  return va.some((variant) => vb.has(variant));
}

export function validatePublicCustomerOrderInput(
  input: PublicCustomerOrderInput
): { valid: boolean; error?: string } {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Invalid order payload.' };
  }
  const subdomain = (input.subdomain || '').trim().toLowerCase();
  if (!subdomain || subdomain.length < 3) {
    return { valid: false, error: 'Invalid storefront identifier.' };
  }
  const name = (input.customerName || input.customer?.name || '').trim();
  if (name.length < 2) {
    return { valid: false, error: 'Please enter your full name.' };
  }
  const phone = normalizeCustomerPhone(input.customerPhone || input.customer?.phone || '');
  if (!BD_OR_INTL_PHONE_REGEX.test(phone)) {
    return {
      valid: false,
      error: 'Please enter a valid mobile number (e.g., 017XXXXXXXX or +88017XXXXXXXX).',
    };
  }
  const email = (input.customerEmail || input.customer?.email || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid email address or leave it blank.' };
  }
  const address = (input.shippingAddress || input.customer?.address || '').trim();
  if (address.length < 5) {
    return { valid: false, error: 'Please enter your full delivery address.' };
  }
  const city = (input.city || input.customer?.city || '').trim();
  if (city.length < 2) {
    return { valid: false, error: 'Please select or enter your district / city.' };
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return { valid: false, error: 'Your order bag is empty. Please add at least one item.' };
  }
  for (const item of input.items) {
    if (!item.productId || typeof item.productId !== 'string') {
      return { valid: false, error: 'Invalid product selection in order.' };
    }
    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) {
      return { valid: false, error: 'Item quantity must be a whole number of at least 1.' };
    }
  }
  if (input.paymentReference && !isValidCustomerPaymentReference(input.paymentReference)) {
    return {
      valid: false,
      error: 'Payment Transaction ID / Reference must be 4–64 valid characters.',
    };
  }
  return { valid: true };
}

export function extractOrderMetadataFromItems(items: OrderItem[] | null | undefined): OrderItemMetadata {
  if (!Array.isArray(items) || items.length === 0) return {};
  const firstMeta = items[0]?.orderMeta;
  if (!firstMeta || typeof firstMeta !== 'object') return {};
  return firstMeta;
}

export interface PublicCustomerInquiryInput {
  subdomain: string;
  websiteId?: string;
  inquiryAttemptId: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  subject?: string;
  message: string;
  productName?: string;
  productId?: string;
}

export function validatePublicCustomerInquiryInput(
  input: PublicCustomerInquiryInput
): { valid: boolean; error?: string } {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Invalid inquiry payload.' };
  }
  const subdomain = (input.subdomain || '').trim().toLowerCase();
  if (!subdomain || subdomain.length < 3) {
    return { valid: false, error: 'Invalid storefront identifier.' };
  }
  const name = (input.customerName || '').trim();
  if (name.length < 2) {
    return { valid: false, error: 'Please enter your name.' };
  }
  const phone = normalizeCustomerPhone(input.customerPhone || '');
  const email = (input.customerEmail || '').trim();
  if (!phone && !email) {
    return {
      valid: false,
      error: 'Please enter your phone number or email address so we can reply to you.',
    };
  }
  if (phone && !BD_OR_INTL_PHONE_REGEX.test(phone)) {
    return {
      valid: false,
      error: 'Please enter a valid mobile number (e.g., 017XXXXXXXX or +88017XXXXXXXX).',
    };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  const message = (input.message || '').trim();
  if (message.length < 3) {
    return { valid: false, error: 'Please enter your message or question (at least 3 characters).' };
  }
  return { valid: true };
}
