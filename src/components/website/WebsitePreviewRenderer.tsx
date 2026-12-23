import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  CustomerCartLineItem,
  CustomerPortalProfile,
  Order,
  SubscribedWebsite,
  User,
  WebsiteSectionConfig,
  WebsiteProductItem,
  WebsiteBlogPost,
} from '../../types';
import {
  PublicCustomerInquiryInput,
  PublicCustomerOrderInput,
  buildGoogleMapsDirectionsUrl,
  resolveEffectiveStorefrontBlogConfig,
  validatePublicCustomerInquiryInput,
  validatePublicCustomerOrderInput,
} from '../../lib/storefrontSync';
import {
  buildStorefrontCategorySummaries,
  filterProductsByStorefrontCategory,
  getProductCategoryDisplayLabel,
} from '../../lib/productCategories';
import { GoogleMapsPreview } from './GoogleMapsPreview';
import {
  evaluateWebsiteBlogSubscriptionAccess,
} from '../../lib/paymentWorkflow';
import {
  buildRecommendedSectionsForNiche,
  isStorefrontOrderable,
  resolveBusinessCapabilities,
} from '../../data/businessCapabilities';
import { usePublicBusinessSections } from './PublicBusinessSections';
import {
  calculateAuthoritativeOrderTotals,
  getDeliveryOptionsForCheckout,
  mapProviderToOrderPaymentMethod,
  resolveDeliverySettings,
  resolveEnabledPaymentMethods,
  resolveWebsiteCheckoutSettings,
  validateCheckoutPaymentSelection,
} from '../../lib/checkoutSettings';
import {
  sanitizeEmailHref,
  sanitizeHrefUrl,
  sanitizeImageUrl,
  sanitizePhoneHref,
} from '../../lib/security';
import {
  clearScopedCartFromStorage,
  fetchCustomerCartFromPortal,
  fetchCustomerProfileFromPortal,
  getCustomerCartStorageKey,
  getGuestCartStorageKey,
  getSavedStorefrontLang,
  loadScopedCartFromStorage,
  mergeGuestAndCustomerCart,
  reconcileConflictingCart,
  resolveStoreScopeKey,
  revalidateCartAgainstCatalog,
  saveScopedCartToStorage,
  saveStorefrontLang,
  StorefrontLang,
  syncCustomerCartToPortal,
  updateCustomerProfileInPortal,
} from '../../lib/customerPortal';
import { CustomerPortalModal, CustomerPortalTab } from './CustomerPortalModal';
import { MerchantOrderInvoice } from './MerchantOrderInvoice';
import { CustomerOrderTracker } from './CustomerOrderTracker';
import { createDebouncedFocusVisibilityHandler } from '../../lib/requestCoordinator';
import {
  Globe,
  Phone,
  Mail,
  MapPin,
  Navigation,
  MessageSquare,
  Clock,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  Facebook,
  Instagram,
  Twitter,
  Linkedin,
  Youtube,
  ExternalLink,
  Quote,
  ShoppingBag,
  Shield,
  Plus,
  Minus,
  Trash2,
  X,
  AlertCircle,
  Loader2,
  Package,
  Eye,
  FileText,
  User as UserIcon,
  LogOut,
  Menu,
  Languages,
  BookOpen,
  ArrowLeft,
} from 'lucide-react';

const PRODUCT_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BD_DISTRICTS = [
  'Dhaka',
  'Chattogram',
  'Gazipur',
  'Narayanganj',
  'Sylhet',
  'Rajshahi',
  'Khulna',
  'Cumilla',
  'Barishal',
  'Rangpur',
  'Mymensingh',
  'Bogura',
];

type CartLineItem = CustomerCartLineItem;

export type WebsitePreviewEditorSectionTarget =
  | 'business'
  | 'hero'
  | 'banner'
  | 'sections'
  | 'products'
  | 'blog'
  | 'location';

interface WebsitePreviewRendererProps {
  site: Partial<SubscribedWebsite>;
  viewMode?: 'desktop' | 'mobile';
  showGraceBanner?: boolean;
  isPublicView?: boolean;
  customerUser?: User | null;
  customerAccessToken?: string | null;
  initialPortalParam?: string | null;
  initialOrderParam?: string | null;
  activeCategorySlug?: string | null;
  blogViewMode?: 'home' | 'listing' | 'post';
  blogPostSlug?: string | null;
  blogListingHref?: string;
  storeHomeHref?: string;
  onNavigateCategory?: (slug?: string) => void;
  onNavigateBlog?: (slug?: string) => void;
  onNavigateStoreHome?: (anchor?: string) => void;
  onCustomerGoogleSignIn?: (tab?: CustomerPortalTab) => Promise<void>;
  onCustomerSignOut?: () => Promise<void>;
  onStartCustomerBusiness?: () => Promise<void>;
  onSelectSection?: (section: WebsitePreviewEditorSectionTarget) => void;
  onSubmitOrder?: (
    input: PublicCustomerOrderInput
  ) => Promise<{ success: boolean; message: string; order?: Order; code?: string }>;
  onSubmitInquiry?: (
    input: PublicCustomerInquiryInput
  ) => Promise<{ success: boolean; message: string; ticketNumber?: string; code?: string }>;
  onOrderPlaced?: (order: Order) => void;
}

function isDarkHexColor(hex?: string): boolean {
  const raw = (hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(raw)) return false;
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

function createCheckoutAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `chk-${crypto.randomUUID()}`;
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createInquiryAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `inq-${crypto.randomUUID()}`;
  }
  return `inq-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function buildDefaultSections(site: Partial<SubscribedWebsite>): WebsiteSectionConfig[] {
  const capabilities = resolveBusinessCapabilities(site as SubscribedWebsite, null);
  const sections: WebsiteSectionConfig[] = [
    {
      id: 'sec-hero',
      type: 'hero',
      title:
        site.headline ||
        capabilities.definition.defaultHeadlineTemplate(site.businessName || 'Our Business'),
      subtitle: site.subheadline || capabilities.definition.defaultSubheadline,
      enabled: true,
      order: 0,
    },
  ];

  if ((site.bannerTitle && site.bannerTitle.trim()) || (site.bannerImageUrl && site.bannerImageUrl.trim())) {
    sections.push({
      id: 'sec-banner',
      type: 'banner',
      title: site.bannerTitle || 'Featured Highlight',
      subtitle: site.bannerSubtitle || '',
      imageUrl: site.bannerImageUrl,
      ctaText: site.bannerCtaText,
      ctaLink: site.bannerCtaLink,
      enabled: true,
      order: 1,
    });
  }

  if (site.aboutText === undefined || site.aboutText.trim().length > 0) {
    sections.push({
      id: 'sec-about',
      type: 'about',
      title: 'About Our Business',
      content:
        site.aboutText !== undefined
          ? site.aboutText
          : capabilities.definition.defaultAboutTemplate(site.businessName || 'Our Business'),
      enabled: true,
      order: 2,
    });
  }

  if (capabilities.definition.usesEcommerceProductsPrimary) {
    sections.push({
      id: 'sec-products',
      type: 'products',
      title: 'Featured Products & Offerings',
      subtitle: 'Browse available items below, view specifications, and order directly online.',
      enabled: true,
      order: 3,
    });
  } else {
    const recommended = buildRecommendedSectionsForNiche(capabilities.niche).filter(
      (s) => s.type !== 'hero' && s.type !== 'banner' && s.type !== 'about' && s.type !== 'contact' && s.type !== 'blog'
    );
    recommended.forEach((sec, idx) => {
      sections.push({
        ...sec,
        order: 3 + idx * 0.1,
      });
    });
    if (capabilities.showEcommerceNav && !sections.some((s) => s.type === 'products')) {
      sections.push({
        id: 'sec-products-addon',
        type: 'products',
        title: 'Online Store Add-on',
        subtitle: 'Browse retail products available for direct order.',
        enabled: true,
        order: 3.9,
      });
    }
  }

  const publishedPosts = (site.blogPosts || []).filter(
    (p) => p && String(p.status || '').trim().toLowerCase() === 'published'
  );
  const resolvedDefaultBlogCfg = resolveEffectiveStorefrontBlogConfig(
    [site.blogConfig],
    publishedPosts.length,
    `${site.businessName || 'Our'} Blog`
  );
  const hasBlogSubscriptionAccess = evaluateWebsiteBlogSubscriptionAccess(site).allowed;
  const isBlogEnabled = hasBlogSubscriptionAccess && resolvedDefaultBlogCfg?.enabled !== false;
  if (isBlogEnabled && publishedPosts.length > 0) {
    sections.push({
      id: 'sec-blog',
      type: 'blog',
      title: resolvedDefaultBlogCfg?.title || 'Stories & Updates',
      subtitle:
        resolvedDefaultBlogCfg?.description ||
        'Read our latest announcements, insights, and customer stories.',
      enabled: true,
      order: 4.5,
    });
  }

  if (
    capabilities.definition.usesEcommerceProductsPrimary &&
    capabilities.definition.defaultSectionTypes.includes('location')
  ) {
    sections.push({
      id: 'sec-location',
      type: 'location',
      title: 'Find Us',
      subtitle: 'Address & visiting directions',
      enabled: true,
      order: 4.9,
    });
  }

  sections.push({
    id: 'sec-contact',
    type: 'contact',
    title: 'Get in Touch',
    subtitle: 'Reach out to our team directly for bookings, pricing, or questions.',
    enabled: true,
    order: 5,
  });

  return sections;
}

function parseItemNumericPrice(item: WebsiteProductItem): number {
  if (typeof item.discountPrice === 'number' && Number.isFinite(item.discountPrice) && item.discountPrice >= 0) {
    return item.discountPrice;
  }
  if (typeof item.priceNumeric === 'number' && Number.isFinite(item.priceNumeric) && item.priceNumeric >= 0) {
    return item.priceNumeric;
  }
  const cleaned = Number(String(item.price || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(cleaned) && cleaned >= 0 ? cleaned : 0;
}

function parseItemOriginalPrice(item: WebsiteProductItem, effectiveUnitPrice: number): number | undefined {
  if (
    typeof item.originalPrice === 'number' &&
    Number.isFinite(item.originalPrice) &&
    item.originalPrice > effectiveUnitPrice
  ) {
    return item.originalPrice;
  }
  if (
    typeof item.discountPrice === 'number' &&
    typeof item.priceNumeric === 'number' &&
    item.priceNumeric > item.discountPrice
  ) {
    return item.priceNumeric;
  }
  return undefined;
}

export const WebsitePreviewRenderer: React.FC<WebsitePreviewRendererProps> = ({
  site,
  viewMode = 'desktop',
  showGraceBanner = false,
  isPublicView = false,
  customerUser = null,
  customerAccessToken = null,
  initialPortalParam = null,
  initialOrderParam = null,
  activeCategorySlug = null,
  blogViewMode,
  blogPostSlug = null,
  blogListingHref,
  storeHomeHref,
  onNavigateCategory,
  onNavigateBlog,
  onNavigateStoreHome,
  onCustomerGoogleSignIn,
  onCustomerSignOut,
  onStartCustomerBusiness,
  onSelectSection,
  onSubmitOrder,
  onSubmitInquiry,
  onOrderPlaced,
}) => {
  const [lang, setLang] = useState<StorefrontLang>(() =>
    isPublicView ? getSavedStorefrontLang() : 'en'
  );
  const toggleLang = () => {
    const next: StorefrontLang = lang === 'en' ? 'bn' : 'en';
    setLang(next);
    saveStorefrontLang(next);
  };

  // Customer Portal, Invoice & Order Tracking Overlays
  const [isPortalOpen, setIsPortalOpen] = useState(false);
  const [portalTab, setPortalTab] = useState<CustomerPortalTab>('orders');
  const [portalOrderQuery, setPortalOrderQuery] = useState<string | null>(null);
  const [customerProfile, setCustomerProfile] = useState<CustomerPortalProfile | null>(null);
  const [saveCheckoutAddress, setSaveCheckoutAddress] = useState(false);
  const [invoiceOrder, setInvoiceOrder] = useState<Order | null>(null);
  const [trackingOrderModal, setTrackingOrderModal] = useState<Order | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const isCustomerAuthenticated = Boolean(customerUser && customerAccessToken);

  useEffect(() => {
    if (!isAccountMenuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        setIsAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAccountMenuOpen]);

  useEffect(() => {
    if (!isCustomerAuthenticated) {
      setIsAccountMenuOpen(false);
    }
  }, [isCustomerAuthenticated]);

  const [inquiryName, setInquiryName] = useState('');
  const [inquiryContact, setInquiryContact] = useState('');
  const [inquiryEmail, setInquiryEmail] = useState('');
  const [inquirySubject, setInquirySubject] = useState('');
  const [inquiryNote, setInquiryNote] = useState('');
  const [inquiryProductContext, setInquiryProductContext] = useState<{
    name: string;
    productId?: string;
  } | null>(null);
  const [inquiryAttemptId, setInquiryAttemptId] = useState<string>(() => createInquiryAttemptId());
  const [isSubmittingInquiry, setIsSubmittingInquiry] = useState(false);
  const [inquiryFormError, setInquiryFormError] = useState<string | null>(null);
  const [confirmedInquiry, setConfirmedInquiry] = useState<{
    ticketNumber: string;
    customerName: string;
    subject: string;
  } | null>(null);
  const inquiryLockRef = useRef(false);
  const contactSectionRef = useRef<HTMLElement | null>(null);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);

  // Resilient image error states (reset whenever URL changes)
  const [brokenHeroImg, setBrokenHeroImg] = useState(false);
  const [brokenLogoImg, setBrokenLogoImg] = useState(false);
  const [brokenProductImages, setBrokenProductImages] = useState<Record<string, boolean>>({});

  // Product detail modal & per-card quantity selectors
  const [detailProduct, setDetailProduct] = useState<WebsiteProductItem | null>(null);
  const [cardQuantities, setCardQuantities] = useState<Record<string, number>>({});

  // Order Bag & Customer Checkout State (initialized with scoped persistence on public storefronts)
  const storeScopeKey = useMemo(() => resolveStoreScopeKey(site), [site]);
  const [cart, setCart] = useState<CartLineItem[]>(() => {
    if (!isPublicView) return [];
    const guestKey = getGuestCartStorageKey(resolveStoreScopeKey(site));
    return loadScopedCartFromStorage(guestKey);
  });
  const cartHydratedCustomerRef = useRef<string | null>(null);
  const cartVersionRef = useRef<number>(0);
  const lastSyncedCartRef = useRef<CartLineItem[]>([]);
  const suppressNextCartSyncRef = useRef<boolean>(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [city, setCity] = useState('Dhaka');
  const [deliveryArea, setDeliveryArea] = useState('');
  const checkoutSettings = useMemo(() => resolveWebsiteCheckoutSettings(site), [site]);
  const deliverySettings = useMemo(() => resolveDeliverySettings(site), [site]);
  const enabledPaymentMethods = useMemo(() => resolveEnabledPaymentMethods(site), [site]);
  const checkoutDeliveryOptions = useMemo(
    () => getDeliveryOptionsForCheckout(deliverySettings),
    [deliverySettings]
  );

  const [deliveryMethod, setDeliveryMethod] =
    useState<PublicCustomerOrderInput['deliveryMethod']>('Inside Dhaka');
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState<string>(
    () => resolveEnabledPaymentMethods(site)[0]?.id || ''
  );
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentSenderNumber, setPaymentSenderNumber] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  useEffect(() => {
    if (enabledPaymentMethods.length === 0) {
      if (selectedPaymentMethodId !== '') setSelectedPaymentMethodId('');
      return;
    }
    const stillExists = enabledPaymentMethods.some((m) => m.id === selectedPaymentMethodId);
    if (!stillExists) {
      setSelectedPaymentMethodId(enabledPaymentMethods[0].id);
    }
  }, [enabledPaymentMethods, selectedPaymentMethodId]);

  const selectedPaymentConfig = useMemo(
    () =>
      enabledPaymentMethods.find((m) => m.id === selectedPaymentMethodId) ||
      enabledPaymentMethods[0] ||
      null,
    [enabledPaymentMethods, selectedPaymentMethodId]
  );

  const paymentMethod: PublicCustomerOrderInput['paymentMethod'] = selectedPaymentConfig
    ? mapProviderToOrderPaymentMethod(selectedPaymentConfig.provider)
    : 'Cash on Delivery (COD)';

  useEffect(() => {
    if (checkoutDeliveryOptions.length === 0) return;
    const mapOptionValue = (key: string) => {
      if (key === 'inside_dhaka') return 'Inside Dhaka';
      if (key === 'outside_dhaka') return 'Outside Dhaka';
      if (key === 'store_pickup') return 'Store Pickup';
      return key;
    };
    const validValues = checkoutDeliveryOptions.map((o) => mapOptionValue(o.key));
    if (!validValues.includes(String(deliveryMethod || ''))) {
      setDeliveryMethod(validValues[0] as PublicCustomerOrderInput['deliveryMethod']);
    }
  }, [checkoutDeliveryOptions, deliveryMethod]);

  const [checkoutAttemptId, setCheckoutAttemptId] = useState<string>(() => createCheckoutAttemptId());
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [orderFormError, setOrderFormError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const submittingLockRef = useRef(false);
  const checkoutSectionRef = useRef<HTMLElement | null>(null);

  const heroCandidateUrl = useMemo(() => {
    const secHero = (site.sections || []).find((s) => s.type === 'hero');
    return ((site.heroImageUrl ?? secHero?.imageUrl) || '').trim();
  }, [site.heroImageUrl, site.sections]);

  useEffect(() => {
    setBrokenHeroImg(false);
  }, [heroCandidateUrl]);

  useEffect(() => {
    setBrokenLogoImg(false);
  }, [site.logoUrl]);

  const themeSettings = site.themeSettings || {};
  const brandColor = themeSettings.primaryColor || site.brandColor || '#2563EB';
  const backgroundColor = themeSettings.backgroundColor || '#FFFFFF';
  const surfaceColor = themeSettings.surfaceColor || '#F8FAFC';
  const textColor = themeSettings.textColor || '#0F172A';
  const isDarkThemeBg = isDarkHexColor(backgroundColor);

  const fontClass =
    themeSettings.fontStyle === 'editorial'
      ? 'font-serif'
      : themeSettings.fontStyle === 'bold'
      ? 'font-sans tracking-tight'
      : themeSettings.fontStyle === 'minimal'
      ? 'font-sans'
      : 'font-sans';

  const buttonRadiusClass =
    themeSettings.buttonStyle === 'pill'
      ? 'rounded-full'
      : themeSettings.buttonStyle === 'sharp'
      ? 'rounded-none'
      : 'rounded-lg';

  const heroLayout = themeSettings.heroLayout || (heroCandidateUrl ? 'split' : 'centered');

  const businessName = (site.businessName || '').trim() || 'Business Storefront';
  const headline = (site.headline || '').trim() || `Welcome to ${businessName}`;
  const subheadline = (site.subheadline || '').trim();
  const aboutText = (site.aboutText || '').trim();

  // Strictly use real configured contact values — never invent fake phone/email/address
  const phone = (site.phone || '').trim();
  const email = (site.email || '').trim();
  const address = (site.address || '').trim();
  const whatsappRaw = (site.whatsappNumber || phone || '').trim();
  const whatsappDigits = whatsappRaw.replace(/[^0-9]/g, '');
  const hasWhatsapp = whatsappDigits.length >= 8;

  const subdomain = (site.subdomain || 'yourbusiness').trim().toLowerCase();
  const fullDomainUrl = `${subdomain}.amaas.xyz`;
  const customDomain = (site.customDomain || '').trim().toLowerCase();
  const displayDomain = customDomain || fullDomainUrl;

  const visibleProducts: WebsiteProductItem[] = useMemo(() => {
    const seenIds = new Set<string>();
    const deduped: WebsiteProductItem[] = [];
    for (const item of site.servicesOrProducts || []) {
      if (!item || item.isVisible === false || (item.name || '').trim().length === 0) {
        continue;
      }
      const key = String(item.productId || item.id || '').trim();
      if (key) {
        if (seenIds.has(key)) continue;
        seenIds.add(key);
      }
      deduped.push(item);
    }
    return deduped;
  }, [site.servicesOrProducts]);

  const [storefrontSort, setStorefrontSort] = useState<
    'custom' | 'featured' | 'price-low' | 'price-high' | 'name' | 'newest'
  >(themeSettings.productShowcaseDefaultSort || 'custom');

  useEffect(() => {
    setStorefrontSort(themeSettings.productShowcaseDefaultSort || 'custom');
  }, [themeSettings.productShowcaseDefaultSort]);

  const sortedProducts: WebsiteProductItem[] = useMemo(() => {
    const list = [...visibleProducts];
    if (storefrontSort === 'featured') {
      return list.sort((a, b) => {
        const aFeat = a.isFeatured ? 1 : 0;
        const bFeat = b.isFeatured ? 1 : 0;
        return bFeat - aFeat;
      });
    }
    if (storefrontSort === 'price-low') {
      return list.sort((a, b) => parseItemNumericPrice(a) - parseItemNumericPrice(b));
    }
    if (storefrontSort === 'price-high') {
      return list.sort((a, b) => parseItemNumericPrice(b) - parseItemNumericPrice(a));
    }
    if (storefrontSort === 'name') {
      return list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }
    if (storefrontSort === 'newest') {
      return list.reverse();
    }
    return list;
  }, [visibleProducts, storefrontSort]);

  const categoriesList = site.productCategories || [];
  const categorySummaries = useMemo(
    () =>
      buildStorefrontCategorySummaries({
        categories: categoriesList,
        products: visibleProducts,
        storeId: site.storeId,
        websiteId: site.id,
      }),
    [categoriesList, visibleProducts, site.storeId, site.id]
  );

  const [internalActiveCategorySlug, setInternalActiveCategorySlug] = useState<string | null>(null);
  const effectiveCategorySlug =
    activeCategorySlug !== undefined ? activeCategorySlug : internalActiveCategorySlug;

  const activeCategoryObj = useMemo(() => {
    if (!effectiveCategorySlug) return null;
    const cleanSlug = effectiveCategorySlug.trim().toLowerCase();
    return (
      (categoriesList || []).find(
        (c) => c && c.slug.toLowerCase() === cleanSlug && c.isActive
      ) || null
    );
  }, [categoriesList, effectiveCategorySlug]);

  const filteredCatalogProducts = useMemo(() => {
    return filterProductsByStorefrontCategory(sortedProducts, activeCategoryObj);
  }, [sortedProducts, activeCategoryObj]);

  const handleSelectCategorySlug = (slug: string | null) => {
    if (onNavigateCategory) {
      onNavigateCategory(slug || undefined);
    } else {
      setInternalActiveCategorySlug(slug);
    }
  };

  const showcaseGridClass =
    themeSettings.productShowcaseColumns === 2
      ? 'grid grid-cols-1 sm:grid-cols-2 gap-5'
      : 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5';



  // Animation & Effect Styling
  const anims = themeSettings.animations;
  const animationsEnabled = anims ? anims.enabled !== false : true;
  const animReducedMotion = anims?.reducedMotion === true;
  const animSpeed = anims?.transitionSpeed || 'normal';
  const animReveal =
    animationsEnabled && !animReducedMotion ? anims?.sectionReveal || 'fade-up' : 'none';
  const hoverEffect =
    animationsEnabled && !animReducedMotion ? anims?.hoverEffect || 'lift' : 'none';
  const smoothScroll = anims ? anims.smoothScroll !== false : true;

  const animRevealClass =
    animReveal === 'fade-up'
      ? 'ams-anim-fade-up'
      : animReveal === 'fade-in'
      ? 'ams-anim-fade-in'
      : animReveal === 'zoom-in'
      ? 'ams-anim-zoom-in'
      : '';

  const cardHoverClass =
    hoverEffect === 'lift'
      ? 'transition-all duration-200 hover:-translate-y-1 hover:shadow-lg'
      : hoverEffect === 'scale'
      ? 'transition-all duration-200 hover:scale-[1.02] hover:shadow-lg'
      : hoverEffect === 'glow'
      ? 'transition-all duration-200 hover:ring-2 hover:ring-blue-400 hover:shadow-md'
      : '';
  const animHoverClass = cardHoverClass;

  const businessCapabilities = useMemo(
    () => resolveBusinessCapabilities(site as SubscribedWebsite, null),
    [site]
  );
  const storefrontOrderableEnabled = useMemo(
    () => isStorefrontOrderable(site as SubscribedWebsite),
    [site]
  );
  const { renderBusinessSection, menuBagCount, scrollToKitchenOrder } = usePublicBusinessSections({
    capabilities: businessCapabilities,
    workspace: businessCapabilities.workspace,
    subdomain,
    websiteId: site.id,
    businessName,
    siteAddress: address,
    locationSettings: themeSettings.location,
    brandColor,
    surfaceColor,
    textColor,
    buttonRadiusClass,
    animRevealClass,
    cardHoverClass,
    isPublicView,
    lang,
  });

  const visibleProductsRef = useRef(visibleProducts);
  visibleProductsRef.current = visibleProducts;
  const lastRemoteCartCheckRef = useRef<number>(0);

  // Keep cart synced if product stock or prices update after refresh
  useEffect(() => {
    setCart((prev) => {
      if (prev.length === 0) return prev;
      return revalidateCartAgainstCatalog(prev, visibleProducts);
    });
  }, [visibleProducts]);

  // Scoped customer cart hydration & safe guest-to-customer merge after Google Sign-In
  useEffect(() => {
    if (!isPublicView) return;
    const guestKey = getGuestCartStorageKey(storeScopeKey);

    if (!customerUser?.id || !customerAccessToken) {
      cartHydratedCustomerRef.current = null;
      cartVersionRef.current = 0;
      lastSyncedCartRef.current = [];
      setCustomerProfile(null);
      const guestItems = loadScopedCartFromStorage(guestKey);
      if (guestItems.length > 0 && visibleProductsRef.current.length > 0) {
        setCart(revalidateCartAgainstCatalog(guestItems, visibleProductsRef.current));
      }
      return;
    }

    const sessionPair = `${storeScopeKey}:${customerUser.id}`;
    if (cartHydratedCustomerRef.current === sessionPair) return;
    cartHydratedCustomerRef.current = sessionPair;

    let cancelled = false;
    (async () => {
      const custKey = getCustomerCartStorageKey(storeScopeKey, customerUser.id);
      const guestItems = loadScopedCartFromStorage(guestKey);
      const cachedCustItems = loadScopedCartFromStorage(custKey);
      const liveCatalog = visibleProductsRef.current;

      const [remoteCartRes, profRes] = await Promise.all([
        fetchCustomerCartFromPortal(subdomain, customerAccessToken),
        fetchCustomerProfileFromPortal(subdomain, customerAccessToken),
      ]);
      if (cancelled) return;

      const remoteSucceeded = !remoteCartRes.error;
      if (remoteSucceeded) {
        cartVersionRef.current = remoteCartRes.version;
        lastSyncedCartRef.current = remoteCartRes.items;
      }

      const baseCustomerItems = remoteSucceeded
        ? remoteCartRes.items
        : cachedCustItems;

      const merged = mergeGuestAndCustomerCart(
        guestItems,
        baseCustomerItems,
        liveCatalog
      );
      suppressNextCartSyncRef.current = guestItems.length === 0;
      setCart(merged);
      saveScopedCartToStorage(custKey, merged);
      if (guestItems.length > 0) {
        clearScopedCartFromStorage(guestKey);
        const pushRes = await syncCustomerCartToPortal(
          subdomain,
          customerAccessToken,
          merged.map((m) => ({ productId: m.productId, quantity: m.quantity })),
          remoteSucceeded ? remoteCartRes.version : undefined
        );
        if (!cancelled && !pushRes.error) {
          if (pushRes.conflict) {
            const reconciled = reconcileConflictingCart({
              baseItems: remoteCartRes.items,
              localItems: merged,
              serverItems: pushRes.items,
              liveCatalog: visibleProductsRef.current,
            });
            cartVersionRef.current = pushRes.version;
            lastSyncedCartRef.current = pushRes.items;
            suppressNextCartSyncRef.current = true;
            setCart(reconciled);
            saveScopedCartToStorage(custKey, reconciled);
            const retryRes = await syncCustomerCartToPortal(
              subdomain,
              customerAccessToken,
              reconciled.map((m) => ({ productId: m.productId, quantity: m.quantity })),
              pushRes.version
            );
            if (!retryRes.error && !retryRes.conflict) {
              cartVersionRef.current = retryRes.version;
              lastSyncedCartRef.current = retryRes.items;
            }
          } else {
            cartVersionRef.current = pushRes.version;
            lastSyncedCartRef.current = pushRes.items;
          }
        }
      }

      if (profRes.profile) {
        setCustomerProfile(profRes.profile);
        setCustomerName((prev) => prev || profRes.profile?.fullName || customerUser.name || '');
        setCustomerPhone((prev) => prev || profRes.profile?.phone || '');
        setCustomerEmail((prev) => prev || profRes.profile?.email || customerUser.email || '');
        const defaultAddr =
          profRes.profile.savedAddresses.find((a) => a.isDefault) ||
          profRes.profile.savedAddresses[0];
        if (defaultAddr) {
          setShippingAddress((prev) => prev || defaultAddr.shippingAddress);
          setCity((prev) => (prev === 'Dhaka' && defaultAddr.city ? defaultAddr.city : prev));
          setDeliveryArea((prev) => prev || defaultAddr.deliveryArea || '');
        }
      } else {
        setCustomerName((prev) => prev || customerUser.name || '');
        setCustomerEmail((prev) => prev || customerUser.email || '');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isPublicView, storeScopeKey, subdomain, customerUser?.id, customerUser?.name, customerUser?.email, customerAccessToken]);

  // Refresh cross-device cart when returning focus to this tab/device (debounced so focus + visibilitychange coalesce)
  useEffect(() => {
    if (!isPublicView || !customerUser?.id || !customerAccessToken) return;
    const custKey = getCustomerCartStorageKey(storeScopeKey, customerUser.id);
    const handleFocusOrVisibility = createDebouncedFocusVisibilityHandler(
      async () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        const now = Date.now();
        if (now - lastRemoteCartCheckRef.current < 2500) return;
        lastRemoteCartCheckRef.current = now;
        const remoteRes = await fetchCustomerCartFromPortal(subdomain, customerAccessToken);
        if (remoteRes.error) return;
        if (remoteRes.version > cartVersionRef.current) {
          const revalidated = revalidateCartAgainstCatalog(remoteRes.items, visibleProductsRef.current);
          cartVersionRef.current = remoteRes.version;
          lastSyncedCartRef.current = remoteRes.items;
          suppressNextCartSyncRef.current = true;
          setCart(revalidated);
          saveScopedCartToStorage(custKey, revalidated);
        }
      },
      { minIntervalMs: 2500 }
    );
    window.addEventListener('focus', handleFocusOrVisibility);
    document.addEventListener('visibilitychange', handleFocusOrVisibility);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisibility);
      document.removeEventListener('visibilitychange', handleFocusOrVisibility);
    };
  }, [isPublicView, storeScopeKey, subdomain, customerUser?.id, customerAccessToken]);

  // Persist cart changes locally (scoped per store & customer/guest) and sync with version check to portal API
  useEffect(() => {
    if (!isPublicView) return;
    if (customerUser?.id && customerAccessToken) {
      if (cartHydratedCustomerRef.current !== `${storeScopeKey}:${customerUser.id}`) {
        return;
      }
      const custKey = getCustomerCartStorageKey(storeScopeKey, customerUser.id);
      saveScopedCartToStorage(custKey, cart);
      if (suppressNextCartSyncRef.current) {
        suppressNextCartSyncRef.current = false;
        return;
      }
      const snapshotCart = cart;
      const timer = window.setTimeout(() => {
        void (async () => {
          const res = await syncCustomerCartToPortal(
            subdomain,
            customerAccessToken,
            snapshotCart.map((c) => ({ productId: c.productId, quantity: c.quantity })),
            cartVersionRef.current
          );
          if (res.error) return;
          if (res.conflict) {
            const reconciled = reconcileConflictingCart({
              baseItems: lastSyncedCartRef.current,
              localItems: snapshotCart,
              serverItems: res.items,
              liveCatalog: visibleProductsRef.current,
            });
            cartVersionRef.current = res.version;
            lastSyncedCartRef.current = res.items;
            suppressNextCartSyncRef.current = true;
            setCart(reconciled);
            saveScopedCartToStorage(custKey, reconciled);
            const retryRes = await syncCustomerCartToPortal(
              subdomain,
              customerAccessToken,
              reconciled.map((c) => ({ productId: c.productId, quantity: c.quantity })),
              res.version
            );
            if (!retryRes.error && !retryRes.conflict) {
              cartVersionRef.current = retryRes.version;
              lastSyncedCartRef.current = retryRes.items;
            }
          } else {
            cartVersionRef.current = res.version;
            lastSyncedCartRef.current = res.items;
          }
        })();
      }, 450);
      return () => window.clearTimeout(timer);
    }

    const guestKey = getGuestCartStorageKey(storeScopeKey);
    saveScopedCartToStorage(guestKey, cart);
  }, [isPublicView, storeScopeKey, subdomain, customerUser?.id, customerAccessToken, cart]);

  // Handle post-OAuth or direct ?portal= URL entry on public storefront
  useEffect(() => {
    if (!isPublicView || !initialPortalParam) return;
    if (initialPortalParam === 'account') {
      setPortalTab('account');
      setPortalOrderQuery(null);
      setIsPortalOpen(true);
    } else if (initialPortalParam === 'orders' || initialPortalParam === 'track') {
      setPortalTab('orders');
      setPortalOrderQuery(initialOrderParam || null);
      setIsPortalOpen(true);
    } else if (initialPortalParam === 'cart' || initialPortalParam === 'checkout') {
      setTimeout(() => scrollToCheckout(), 150);
    }
  }, [isPublicView, initialPortalParam, initialOrderParam]);

  const orderableCatalogItems = useMemo(
    () =>
      visibleProducts.filter((item) => {
        const pid = (item.productId || item.id || '').trim();
        const price = parseItemNumericPrice(item);
        if (isPublicView) {
          return PRODUCT_UUID_REGEX.test(pid) && price >= 0;
        }
        return Boolean(pid) && price >= 0;
      }),
    [visibleProducts, isPublicView]
  );

  const hasOrderableStorefront = storefrontOrderableEnabled && orderableCatalogItems.length > 0;

  const totalCartItems = useMemo(
    () => cart.reduce((sum, line) => sum + line.quantity, 0),
    [cart]
  );
  const cartSubtotal = useMemo(
    () => cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0),
    [cart]
  );
  const cartSavings = useMemo(
    () =>
      cart.reduce((sum, line) => {
        const diff =
          line.originalPrice && line.originalPrice > line.unitPrice
            ? line.originalPrice - line.unitPrice
            : 0;
        return sum + diff * line.quantity;
      }, 0),
    [cart]
  );
  const orderTotals = useMemo(
    () =>
      calculateAuthoritativeOrderTotals({
        lines: cart.map((line) => ({
          unitPrice: line.unitPrice,
          originalPrice: line.originalPrice,
          quantity: line.quantity,
        })),
        deliverySettings,
        deliveryMethod,
        city,
      }),
    [cart, deliverySettings, deliveryMethod, city]
  );
  const deliveryCharge = cart.length > 0 ? orderTotals.deliveryCharge : 0;
  const cartGrandTotal = cart.length > 0 ? orderTotals.grandTotal : 0;

  const scrollToCheckout = () => {
    if (checkoutSectionRef.current) {
      checkoutSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const getCardQuantity = (itemKey: string): number => {
    const val = cardQuantities[itemKey];
    return typeof val === 'number' && val >= 1 ? val : 1;
  };

  const setCardQuantity = (itemKey: string, nextQty: number, maxStock?: number) => {
    const bounded = maxStock !== undefined ? Math.min(Math.max(1, nextQty), Math.max(1, maxStock)) : Math.max(1, nextQty);
    setCardQuantities((prev) => ({ ...prev, [itemKey]: bounded }));
  };

  const handleAddItemToOrder = (item: WebsiteProductItem, qtyToAdd: number, jumpToCheckout = false) => {
    const pid = (item.productId || item.id || '').trim();
    if (!pid) return;

    const maxStock =
      typeof item.stock === 'number' && Number.isFinite(item.stock)
        ? Math.max(0, Math.trunc(item.stock))
        : undefined;
    if (item.inStock === false || (maxStock !== undefined && maxStock <= 0)) {
      return;
    }

    const unitPrice = parseItemNumericPrice(item);
    const originalPrice = parseItemOriginalPrice(item, unitPrice);

    setConfirmedOrder(null);
    setOrderFormError(null);
    setCheckoutAttemptId(createCheckoutAttemptId());

    setCart((prev) => {
      const existingIdx = prev.findIndex((c) => c.productId === pid);
      if (existingIdx >= 0) {
        const existing = prev[existingIdx];
        const combined = existing.quantity + Math.max(1, qtyToAdd);
        const capped = maxStock !== undefined ? Math.min(combined, maxStock) : combined;
        const copy = [...prev];
        copy[existingIdx] = {
          ...existing,
          unitPrice,
          originalPrice,
          maxStock,
          quantity: capped,
        };
        return copy;
      }
      const initialQty = maxStock !== undefined ? Math.min(Math.max(1, qtyToAdd), maxStock) : Math.max(1, qtyToAdd);
      return [
        ...prev,
        {
          productId: pid,
          name: item.name,
          sku: item.sku,
          unitPrice,
          originalPrice,
          quantity: initialQty,
          maxStock,
          imageUrl: item.imageUrl,
          category: item.category,
        },
      ];
    });

    if (jumpToCheckout) {
      setTimeout(() => scrollToCheckout(), 60);
    }
  };

  const handleUpdateCartQuantity = (productId: string, delta: number) => {
    setOrderFormError(null);
    setCheckoutAttemptId(createCheckoutAttemptId());
    setCart((prev) =>
      prev
        .map((line) => {
          if (line.productId !== productId) return line;
          const rawNext = line.quantity + delta;
          if (rawNext <= 0) return null;
          const capped =
            line.maxStock !== undefined ? Math.min(rawNext, line.maxStock) : rawNext;
          return { ...line, quantity: capped };
        })
        .filter((x): x is CartLineItem => Boolean(x))
    );
  };

  const handleRemoveFromCart = (productId: string) => {
    setOrderFormError(null);
    setCheckoutAttemptId(createCheckoutAttemptId());
    setCart((prev) => prev.filter((line) => line.productId !== productId));
  };

  const handleCityChange = (nextCity: string) => {
    setCity(nextCity);
    if (deliveryMethod !== 'Store Pickup' && deliverySettings.enabled) {
      const normalized = nextCity.trim().toLowerCase();
      const matchedExtraZone = (deliverySettings.extraZones || []).find(
        (z) => z.enabled && Array.isArray(z.matchCities) && z.matchCities.includes(normalized)
      );
      if (matchedExtraZone) {
        setDeliveryMethod(matchedExtraZone.key);
      } else if (normalized === 'dhaka') {
        setDeliveryMethod('Inside Dhaka');
      } else if (normalized.length >= 2) {
        setDeliveryMethod('Outside Dhaka');
      }
    }
  };

  const handleSubmitCustomerOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingLockRef.current || isSubmittingOrder) return;

    setOrderFormError(null);

    if (!isPublicView || !onSubmitOrder) {
      setOrderFormError(
        'Preview Mode: Customer orders are saved directly to your Merchant Orders Dashboard once your website is published live.'
      );
      return;
    }

    if (cart.length === 0) {
      setOrderFormError('Please add at least one product from the catalog above before placing an order.');
      return;
    }

    if (enabledPaymentMethods.length === 0 || !selectedPaymentConfig) {
      setOrderFormError(
        'Online checkout is currently unavailable because this store has not configured an active payment method.'
      );
      return;
    }

    const paymentSelectionCheck = validateCheckoutPaymentSelection({
      methodConfig: selectedPaymentConfig,
      paymentReference,
      paymentSenderNumber,
    });
    if (!paymentSelectionCheck.valid) {
      setOrderFormError(
        paymentSelectionCheck.error || 'Please verify your selected payment details and try again.'
      );
      return;
    }

    const selectedZone = (deliverySettings.extraZones || []).find(
      (z) => z.key === deliveryMethod || z.label === deliveryMethod
    );

    const orderPayload: PublicCustomerOrderInput = {
      subdomain,
      websiteId: site.id,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerEmail: customerEmail.trim() || undefined,
      shippingAddress: shippingAddress.trim(),
      city: city.trim(),
      deliveryArea: deliveryArea.trim() || undefined,
      deliveryInstructions: deliveryInstructions.trim() || undefined,
      orderNotes: orderNotes.trim() || undefined,
      deliveryMethod,
      deliveryZoneId: selectedZone?.id,
      paymentMethod,
      paymentMethodId: selectedPaymentConfig.id,
      paymentReference:
        selectedPaymentConfig.mode === 'manual' && selectedPaymentConfig.provider !== 'cod'
          ? paymentReference.trim() || undefined
          : undefined,
      paymentSenderNumber:
        selectedPaymentConfig.mode === 'manual' && selectedPaymentConfig.provider !== 'cod'
          ? paymentSenderNumber.trim() || undefined
          : undefined,
      items: cart.map((c) => ({
        productId: c.productId,
        quantity: c.quantity,
      })),
      checkoutAttemptId,
    };

    const clientValidation = validatePublicCustomerOrderInput(orderPayload);
    if (!clientValidation.valid) {
      setOrderFormError(clientValidation.error || 'Please check all required fields and try again.');
      return;
    }

    submittingLockRef.current = true;
    setIsSubmittingOrder(true);
    try {
      const result = await onSubmitOrder(orderPayload);
      if (!result.success || !result.order) {
        setOrderFormError(
          result.message || 'Unable to confirm your order right now. Please try again.'
        );
        return;
      }

      setConfirmedOrder(result.order);
      suppressNextCartSyncRef.current = true;
      setCart([]);
      lastSyncedCartRef.current = [];
      clearScopedCartFromStorage(getGuestCartStorageKey(storeScopeKey));
      if (customerUser?.id) {
        clearScopedCartFromStorage(getCustomerCartStorageKey(storeScopeKey, customerUser.id));
        if (customerAccessToken) {
          const cleared = await syncCustomerCartToPortal(subdomain, customerAccessToken, []);
          if (!cleared.error) {
            cartVersionRef.current = cleared.version;
          }
          if (saveCheckoutAddress && shippingAddress.trim()) {
            const newAddr = {
              id: `addr-${Date.now().toString(36)}`,
              label: deliveryArea.trim() || city.trim() || 'Saved Address',
              recipientName: customerName.trim(),
              phone: customerPhone.trim(),
              shippingAddress: shippingAddress.trim(),
              city: city.trim() || 'Dhaka',
              deliveryArea: deliveryArea.trim() || undefined,
              isDefault: (customerProfile?.savedAddresses?.length || 0) === 0,
            };
            const existingAddrs = customerProfile?.savedAddresses || [];
            const profRes = await updateCustomerProfileInPortal(subdomain, customerAccessToken, {
              fullName: customerName.trim(),
              phone: customerPhone.trim(),
              savedAddresses: [...existingAddrs, newAddr],
            });
            if (profRes.profile) setCustomerProfile(profRes.profile);
          }
        }
      }
      setOrderNotes('');
      setDeliveryInstructions('');
      setPaymentReference('');
      setPaymentSenderNumber('');
      setCheckoutAttemptId(createCheckoutAttemptId());
      onOrderPlaced?.(result.order);
      scrollToCheckout();
    } catch (err: unknown) {
      setOrderFormError(
        err instanceof Error
          ? err.message
          : 'Network error while submitting your order. Please check your connection and try again.'
      );
    } finally {
      setIsSubmittingOrder(false);
      submittingLockRef.current = false;
    }
  };

  const handleOpenProductInquiry = (item: WebsiteProductItem) => {
    const pid = (item.productId || item.id || '').trim();
    setConfirmedInquiry(null);
    setInquiryFormError(null);
    setInquiryProductContext({
      name: item.name,
      productId: PRODUCT_UUID_REGEX.test(pid) ? pid : undefined,
    });
    setInquirySubject(`Inquiry about ${item.name}`);
    setInquiryAttemptId(createInquiryAttemptId());
    if (contactSectionRef.current) {
      contactSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSubmitCustomerInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inquiryLockRef.current || isSubmittingInquiry) return;

    setInquiryFormError(null);

    if (!isPublicView || !onSubmitInquiry) {
      setInquiryFormError(
        'Preview Mode: Customer inquiries are delivered directly to your Merchant Inbox once your website is published live.'
      );
      return;
    }

    const payload: PublicCustomerInquiryInput = {
      subdomain,
      websiteId: site.id,
      inquiryAttemptId,
      customerName: inquiryName.trim(),
      customerPhone: inquiryContact.trim() || undefined,
      customerEmail: inquiryEmail.trim() || undefined,
      subject: inquirySubject.trim() || undefined,
      message: inquiryNote.trim(),
      productName: inquiryProductContext?.name || undefined,
      productId: inquiryProductContext?.productId || undefined,
    };

    const validation = validatePublicCustomerInquiryInput(payload);
    if (!validation.valid) {
      setInquiryFormError(validation.error || 'Please check all required fields and try again.');
      return;
    }

    inquiryLockRef.current = true;
    setIsSubmittingInquiry(true);
    try {
      const result = await onSubmitInquiry(payload);
      if (!result.success || !result.ticketNumber) {
        setInquiryFormError(
          result.message || 'Unable to send your message right now. Please try again.'
        );
        return;
      }

      setConfirmedInquiry({
        ticketNumber: result.ticketNumber,
        customerName: payload.customerName,
        subject:
          payload.subject ||
          (payload.productName
            ? `Product Inquiry: ${payload.productName}`
            : `Website Inquiry from ${payload.customerName}`),
      });
      setInquiryNote('');
      setInquirySubject('');
      setInquiryProductContext(null);
      setInquiryAttemptId(createInquiryAttemptId());
    } catch (err: unknown) {
      setInquiryFormError(
        err instanceof Error
          ? err.message
          : 'Network error while sending your message. Please try again.'
      );
    } finally {
      setIsSubmittingInquiry(false);
      inquiryLockRef.current = false;
    }
  };

  const customLinks = (site.customLinks || []).filter(
    (link) => (link.label || '').trim().length > 0 && (link.url || '').trim().length > 0
  );

  const socialLinks = site.socialLinks || {};
  const hasAnySocial = Boolean(
    socialLinks.facebook?.trim() ||
      socialLinks.instagram?.trim() ||
      socialLinks.twitter?.trim() ||
      socialLinks.linkedin?.trim() ||
      socialLinks.youtube?.trim()
  );

  const hasAnyDirectContact = Boolean(phone || email || address || hasWhatsapp);

  const rawPublishedBlogPosts = useMemo(
    () =>
      (site.blogPosts || []).filter(
        (p) => p && String(p.status || '').trim().toLowerCase() === 'published'
      ),
    [site.blogPosts]
  );

  const blogSubscriptionAccess = useMemo(
    () => evaluateWebsiteBlogSubscriptionAccess(site),
    [site]
  );

  const effectiveBlogConfig = useMemo(
    () =>
      resolveEffectiveStorefrontBlogConfig(
        [site.blogConfig],
        rawPublishedBlogPosts.length,
        `${businessName} Blog`
      ),
    [site.blogConfig, rawPublishedBlogPosts.length, businessName]
  );

  const isBlogEnabled =
    blogSubscriptionAccess.allowed && effectiveBlogConfig?.enabled !== false;

  const publishedBlogPosts = useMemo(() => {
    if (!isBlogEnabled) return [];
    return rawPublishedBlogPosts;
  }, [isBlogEnabled, rawPublishedBlogPosts]);

  const [readingBlogPost, setReadingBlogPost] = useState<WebsiteBlogPost | null>(null);
  const [blogCategoryFilter, setBlogCategoryFilter] = useState<string>('all');
  const [internalBlogView, setInternalBlogView] = useState<{
    mode: 'home' | 'listing' | 'post';
    slug?: string | null;
  }>({ mode: 'home', slug: null });

  const effectiveBlogMode: 'home' | 'listing' | 'post' =
    blogViewMode ?? internalBlogView.mode;
  const effectiveBlogSlug: string | null =
    blogViewMode !== undefined ? blogPostSlug : internalBlogView.slug || null;

  const activeRoutedPost: WebsiteBlogPost | null = useMemo(() => {
    if (effectiveBlogMode !== 'post' || !effectiveBlogSlug) return null;
    const normalizedTarget = effectiveBlogSlug.trim().toLowerCase();
    return (
      publishedBlogPosts.find(
        (p) => (p.slug || '').trim().toLowerCase() === normalizedTarget
      ) || null
    );
  }, [effectiveBlogMode, effectiveBlogSlug, publishedBlogPosts]);

  const openBlogListing = (e?: React.MouseEvent) => {
    if (onNavigateBlog) {
      e?.preventDefault();
      onNavigateBlog();
    } else if (isPublicView) {
      e?.preventDefault();
      setInternalBlogView({ mode: 'listing', slug: null });
    }
  };

  const openBlogPost = (post: WebsiteBlogPost) => {
    if (onNavigateBlog) {
      onNavigateBlog(post.slug);
    } else if (isPublicView) {
      setInternalBlogView({ mode: 'post', slug: post.slug });
    } else {
      setReadingBlogPost(post);
    }
  };

  const returnToStoreHome = (e?: React.MouseEvent, anchor?: string) => {
    if (effectiveBlogMode !== 'home') {
      e?.preventDefault();
      if (onNavigateStoreHome) {
        onNavigateStoreHome(anchor);
      } else {
        setInternalBlogView({ mode: 'home', slug: null });
        if (anchor && typeof document !== 'undefined') {
          setTimeout(() => {
            document.getElementById(anchor.replace(/^#/, ''))?.scrollIntoView({ behavior: 'smooth' });
          }, 50);
        }
      }
    }
  };

  const blogCategories = useMemo(() => {
    const set = new Set<string>();
    publishedBlogPosts.forEach((p) => {
      if (p.category && p.category.trim()) set.add(p.category.trim());
    });
    return Array.from(set);
  }, [publishedBlogPosts]);

  const displayedBlogPosts = useMemo(() => {
    if (blogCategoryFilter === 'all') return publishedBlogPosts;
    return publishedBlogPosts.filter((p) => p.category?.toLowerCase() === blogCategoryFilter.toLowerCase());
  }, [publishedBlogPosts, blogCategoryFilter]);

  const activeSections: WebsiteSectionConfig[] = useMemo(() => {
    let secs = (
      site.sections && site.sections.length > 0 ? site.sections : buildDefaultSections(site)
    )
      .filter((s) => s.enabled !== false)
      .slice();

    const heroExplicitlyDisabled = (site.sections || []).some(
      (s) => s.type === 'hero' && s.enabled === false
    );
    if (!heroExplicitlyDisabled && !secs.some((s) => s.type === 'hero')) {
      secs.unshift({
        id: 'sec-hero',
        type: 'hero',
        title:
          site.headline ||
          businessCapabilities.definition.defaultHeadlineTemplate(site.businessName || 'Our Business'),
        subtitle: site.subheadline || businessCapabilities.definition.defaultSubheadline,
        enabled: true,
        order: -1,
      });
    }

    if (isBlogEnabled && publishedBlogPosts.length > 0 && !secs.some((s) => s.type === 'blog')) {
      secs.push({
        id: 'sec-blog',
        type: 'blog',
        title: effectiveBlogConfig?.title || 'Stories & Updates',
        subtitle:
          effectiveBlogConfig?.description ||
          'Read our latest announcements, insights, and customer stories.',
        enabled: true,
        order: 4.5,
      });
    }

    const sorted = secs.sort((a, b) => a.order - b.order);
    let seenCanonicalLocation = false;
    return sorted.filter((sec) => {
      if (sec.type === 'location') {
        if (seenCanonicalLocation) return false;
        seenCanonicalLocation = true;
      }
      return true;
    });
  }, [
    site.sections,
    site.headline,
    site.subheadline,
    site.businessName,
    site.niche,
    site.businessWorkspace,
    businessCapabilities,
    isBlogEnabled,
    effectiveBlogConfig,
    publishedBlogPosts.length,
  ]);

  const hasAboutSection = activeSections.some((s) => s.type === 'about');
  const hasProductsSection =
    activeSections.some((s) => s.type === 'products') &&
    (businessCapabilities.showEcommerceNav || visibleProducts.length > 0);
  const hasContactSection = activeSections.some((s) => s.type === 'contact');
  const hasLocationSection = activeSections.some((s) => s.type === 'location');
  const hasHeroBlogCta = isBlogEnabled && publishedBlogPosts.length > 0;
  const hasBlogNav = isBlogEnabled && publishedBlogPosts.length > 0;
  const hasBlogSection = activeSections.some((s) => s.type === 'blog') && hasBlogNav;

  const primarySectionNavItem = useMemo(() => {
    if (activeSections.some((s) => s.type === 'menu')) {
      return { anchor: '#menu', label: lang === 'bn' ? 'মেনু' : 'Menu' };
    }
    if (activeSections.some((s) => s.type === 'courses')) {
      return { anchor: '#courses', label: lang === 'bn' ? 'কোর্সসমূহ' : 'Courses' };
    }
    if (activeSections.some((s) => s.type === 'properties')) {
      return { anchor: '#properties', label: lang === 'bn' ? 'প্রপার্টি' : 'Properties' };
    }
    if (activeSections.some((s) => s.type === 'rooms')) {
      return { anchor: '#rooms', label: lang === 'bn' ? 'রুমসমূহ' : 'Rooms' };
    }
    if (activeSections.some((s) => s.type === 'services')) {
      return { anchor: '#services-offerings', label: lang === 'bn' ? 'সেবাসমূহ' : 'Services' };
    }
    if (activeSections.some((s) => s.type === 'projects')) {
      return { anchor: '#projects', label: lang === 'bn' ? 'প্রজেক্ট' : 'Projects' };
    }
    if (hasProductsSection) {
      return { anchor: '#services', label: lang === 'bn' ? 'পণ্যসমূহ' : 'Products' };
    }
    if (activeSections.some((s) => s.type === 'custom_section')) {
      return { anchor: '#custom-offerings', label: lang === 'bn' ? 'অফারসমূহ' : 'Offerings' };
    }
    return null;
  }, [activeSections, hasProductsSection, lang]);

  const hasBookingFormSection = activeSections.some(
    (s) => s.type === 'booking_form' || s.type === 'reservations'
  );
  const bookingSectionAnchor = activeSections.some((s) => s.type === 'reservations') &&
    !activeSections.some((s) => s.type === 'booking_form')
    ? '#reservations'
    : '#booking-form';

  const resolvedStoreHomeHref = (storeHomeHref || '').trim() || '#';
  const resolvedBlogHref = (blogListingHref || '').trim() || (isPublicView ? '/blog' : '#blog');
  const buildStoreAnchorHref = (anchor: string) =>
    effectiveBlogMode !== 'home' && resolvedStoreHomeHref !== '#'
      ? `${resolvedStoreHomeHref}${anchor}`
      : anchor;

  const resolveCtaHref = (rawLink?: string, fallbackAnchor = '#services') => {
    const trimmed = (rawLink || '').trim();
    if (!trimmed || trimmed.toLowerCase() === 'whatsapp') {
      if (!trimmed && hasBookingFormSection && !businessCapabilities.definition.usesEcommerceProductsPrimary) {
        return bookingSectionAnchor;
      }
      if (hasOrderableStorefront && !trimmed) {
        return '#services';
      }
      if (hasWhatsapp) {
        return `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
          `Hello ${businessName}, I am visiting your website (${displayDomain}) and would like to inquire.`
        )}`;
      }
      const safeTel = sanitizePhoneHref(phone);
      if (safeTel) return safeTel;
      const safeEmail = sanitizeEmailHref(email);
      if (safeEmail) return safeEmail;
      return fallbackAnchor;
    }
    return sanitizeHrefUrl(trimmed, fallbackAnchor, { allowBareDomain: true });
  };

  const primaryCtaLabel =
    (site.heroCtaText || '').trim() ||
    (businessCapabilities.definition.usesEcommerceProductsPrimary
      ? hasOrderableStorefront
        ? 'Shop Catalog'
        : hasWhatsapp
          ? 'Chat on WhatsApp'
          : 'Explore Offerings'
      : businessCapabilities.definition.primaryCtaDefault);
  const primaryCtaHref = resolveCtaHref(
    site.heroCtaLink,
    hasBookingFormSection && !businessCapabilities.definition.usesEcommerceProductsPrimary
      ? bookingSectionAnchor
      : primarySectionNavItem?.anchor || (hasWhatsapp ? 'whatsapp' : '#contact')
  );
  const isPrimaryExternal = primaryCtaHref.startsWith('http');

  const secondaryCtaLabel =
    site.secondaryCtaText !== undefined
      ? site.secondaryCtaText.trim()
      : hasOrderableStorefront && primaryCtaHref !== '#checkout'
      ? 'Order Online'
      : primarySectionNavItem && primaryCtaHref !== primarySectionNavItem.anchor
      ? `View ${primarySectionNavItem.label}`
      : '';
  const secondaryCtaHref = resolveCtaHref(
    site.secondaryCtaLink ||
      (hasOrderableStorefront
        ? '#checkout'
        : primarySectionNavItem?.anchor || '#contact'),
    primarySectionNavItem?.anchor || '#contact'
  );

  const isSuspended =
    site.subscriptionStatus === 'suspended' || site.deploymentStatus === 'suspended';
  const isGracePeriod = site.subscriptionStatus === 'grace_period' || showGraceBanner;

  const formatProductPrice = (item: WebsiteProductItem): string => {
    const unit = parseItemNumericPrice(item);
    if (unit > 0) {
      return `৳${unit.toLocaleString()}`;
    }
    if (item.price && item.price.trim()) return item.price.trim();
    if (typeof item.priceNumeric === 'number' && Number.isFinite(item.priceNumeric)) {
      return `৳${item.priceNumeric.toLocaleString()}`;
    }
    return '';
  };

  const renderSection = (section: WebsiteSectionConfig) => {
    switch (section.type) {
      case 'hero': {
        const heroHeading = (site.headline || section.title || headline).trim();
        const heroDesc =
          site.subheadline !== undefined
            ? site.subheadline.trim()
            : (section.subtitle || subheadline).trim();
        const rawHeroImg = sanitizeImageUrl(site.heroImageUrl ?? section.imageUrl);
        const heroImg = !brokenHeroImg ? rawHeroImg : '';

        // Hero Cover Image Styling Controls
        const heroPos = themeSettings.heroImagePosition || 'center';
        const heroPosClass =
          heroPos === 'top'
            ? 'object-top'
            : heroPos === 'bottom'
            ? 'object-bottom'
            : heroPos === 'left'
            ? 'object-left'
            : heroPos === 'right'
            ? 'object-right'
            : 'object-center';

        const overlayOpacityPct =
          typeof themeSettings.heroOverlayOpacity === 'number'
            ? Math.max(0, Math.min(100, themeSettings.heroOverlayOpacity))
            : 65;
        const brightnessPct =
          typeof themeSettings.heroBrightness === 'number'
            ? Math.max(50, Math.min(150, themeSettings.heroBrightness))
            : 100;

        const heroHeightChoice = themeSettings.heroHeight || 'medium';
        const heroHeightClass =
          heroHeightChoice === 'compact'
            ? 'py-10 sm:py-14'
            : heroHeightChoice === 'tall'
            ? 'py-20 sm:py-32'
            : heroHeightChoice === 'full'
            ? 'min-h-[75vh] py-16 flex flex-col justify-center'
            : 'py-14 sm:py-20';

        const isDarkSurfaceBg = isDarkHexColor(surfaceColor) || isDarkThemeBg;
        const renderHeroBlogCta = (variant: 'surface' | 'overlay') => {
          if (!hasHeroBlogCta) return null;
          const useLightText = variant === 'overlay' || isDarkSurfaceBg;
          const isBrandLight = !isDarkHexColor(brandColor);
          const readableSurfaceAccent = isBrandLight ? '#0F172A' : brandColor;
          const accentBorder = useLightText
            ? isBrandLight
              ? brandColor
              : 'rgba(255,255,255,0.45)'
            : isBrandLight
            ? '#CBD5E1'
            : brandColor;

          return (
            <a
              href={resolvedBlogHref}
              data-testid="storefront-hero-blog-button"
              onClick={(e) => openBlogListing(e)}
              className={`group min-h-[44px] px-5 py-2.5 ${buttonRadiusClass} border font-semibold text-xs whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer ${animHoverClass} ${
                variant === 'overlay'
                  ? 'bg-slate-950/45 hover:bg-slate-950/65 text-white backdrop-blur-sm shadow-sm hover:shadow-md'
                  : isDarkSurfaceBg
                  ? 'bg-slate-900/85 hover:bg-slate-800 text-white shadow-sm hover:shadow-md'
                  : 'bg-white hover:bg-slate-50 shadow-sm hover:shadow-md'
              }`}
              style={{
                borderColor: accentBorder,
                ...(!useLightText ? { color: readableSurfaceAccent } : {}),
              }}
            >
              <BookOpen
                className="w-3.5 h-3.5 shrink-0"
                style={
                  useLightText && isBrandLight
                    ? { color: brandColor }
                    : undefined
                }
              />
              <span>{lang === 'bn' ? 'আমাদের ব্লগ দেখুন' : 'Explore Our Blog'}</span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
            </a>
          );
        };

        if (heroLayout === 'split' && heroImg) {
          return (
            <section
              key={section.id}
              className={`px-4 sm:px-8 border-b border-slate-200/70 dark:border-slate-800 ${heroHeightClass} ${animRevealClass}`}
              style={{ backgroundColor: surfaceColor }}
            >
              <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
                <div className="md:col-span-7 space-y-4 text-left">
                  {site.nicheLabel && (
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {site.nicheLabel}
                    </p>
                  )}
                  <h2
                    className="text-2xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight text-balance"
                    style={{ color: textColor }}
                  >
                    {heroHeading}
                  </h2>
                  {heroDesc && (
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                      {heroDesc}
                    </p>
                  )}
                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <a
                      href={primaryCtaHref}
                      target={isPrimaryExternal ? '_blank' : undefined}
                      rel={isPrimaryExternal ? 'noreferrer' : undefined}
                      className={`min-h-[44px] px-5 py-2.5 ${buttonRadiusClass} text-white font-semibold text-xs shadow-sm hover:opacity-90 ${animHoverClass} transition-all inline-flex items-center gap-1.5`}
                      style={{ backgroundColor: brandColor }}
                    >
                      <span>{primaryCtaLabel}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </a>
                    {secondaryCtaLabel && (
                      <a
                        href={secondaryCtaHref}
                        className={`min-h-[44px] px-5 py-2.5 ${buttonRadiusClass} border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 ${animHoverClass} font-semibold text-xs transition-colors inline-flex items-center`}
                      >
                        {secondaryCtaLabel}
                      </a>
                    )}
                    {renderHeroBlogCta('surface')}
                  </div>
                </div>

                <div className="md:col-span-5">
                  <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-md bg-slate-100 dark:bg-slate-800 aspect-[4/3] relative">
                    <img
                      src={heroImg}
                      alt={heroHeading}
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenHeroImg(true)}
                      className={`w-full h-full object-cover ${heroPosClass}`}
                      style={{
                        filter: brightnessPct !== 100 ? `brightness(${brightnessPct}%)` : undefined,
                      }}
                    />
                    {overlayOpacityPct > 0 && (
                      <div
                        className="absolute inset-0 bg-slate-950 pointer-events-none"
                        style={{ opacity: overlayOpacityPct / 300 }}
                      />
                    )}
                  </div>
                </div>
              </div>
            </section>
          );
        }

        if (heroLayout === 'cover' && heroImg) {
          return (
            <section
              key={section.id}
              className={`relative px-4 sm:px-8 text-center text-white overflow-hidden ${heroHeightClass} ${animRevealClass}`}
            >
              <img
                src={heroImg}
                alt={heroHeading}
                referrerPolicy="no-referrer"
                onError={() => setBrokenHeroImg(true)}
                className={`absolute inset-0 w-full h-full object-cover ${heroPosClass}`}
                style={{
                  filter: brightnessPct !== 100 ? `brightness(${brightnessPct}%)` : undefined,
                }}
              />
              <div
                className="absolute inset-0 bg-slate-950 transition-opacity"
                style={{ opacity: overlayOpacityPct / 100 }}
              />
              <div className="max-w-3xl mx-auto space-y-4 relative z-10">
                {site.nicheLabel && (
                  <p className="text-xs font-semibold uppercase tracking-wider text-white/90">
                    {site.nicheLabel}
                  </p>
                )}
                <h2 className="text-2xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight text-balance text-white drop-shadow-sm">
                  {heroHeading}
                </h2>
                {heroDesc && (
                  <p className="text-xs sm:text-sm text-slate-100 max-w-xl mx-auto leading-relaxed drop-shadow-xs">
                    {heroDesc}
                  </p>
                )}
                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  <a
                    href={primaryCtaHref}
                    target={isPrimaryExternal ? '_blank' : undefined}
                    rel={isPrimaryExternal ? 'noreferrer' : undefined}
                    className={`min-h-[44px] px-6 py-2.5 ${buttonRadiusClass} text-white font-semibold text-xs shadow-md hover:opacity-95 ${animHoverClass} transition-all inline-flex items-center gap-1.5`}
                    style={{ backgroundColor: brandColor }}
                  >
                    <span>{primaryCtaLabel}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </a>
                  {secondaryCtaLabel && (
                    <a
                      href={secondaryCtaHref}
                      className={`min-h-[44px] px-5 py-2.5 ${buttonRadiusClass} bg-white/20 hover:bg-white/30 text-white font-medium text-xs border border-white/30 backdrop-blur-xs ${animHoverClass} transition-colors inline-flex items-center`}
                    >
                      {secondaryCtaLabel}
                    </a>
                  )}
                  {renderHeroBlogCta('overlay')}
                </div>
              </div>
            </section>
          );
        }

        return (
          <section
            key={section.id}
            className={`px-4 sm:px-6 text-center text-white relative overflow-hidden ${heroHeightClass} ${animRevealClass}`}
            style={{
              background: `linear-gradient(135deg, ${brandColor} 0%, #0F172A 100%)`,
            }}
          >
            <div className="max-w-3xl mx-auto space-y-4 relative z-10">
              {site.nicheLabel && (
                <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
                  {site.nicheLabel}
                </p>
              )}
              <h2 className="text-2xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight text-balance text-white">
                {heroHeading}
              </h2>
              {heroDesc && (
                <p className="text-xs sm:text-sm text-slate-200 max-w-xl mx-auto leading-relaxed">
                  {heroDesc}
                </p>
              )}
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <a
                  href={primaryCtaHref}
                  target={isPrimaryExternal ? '_blank' : undefined}
                  rel={isPrimaryExternal ? 'noreferrer' : undefined}
                  className={`min-h-[44px] px-6 py-2.5 ${buttonRadiusClass} bg-white text-slate-900 font-bold text-xs shadow-md hover:bg-slate-100 ${animHoverClass} transition-all inline-flex items-center gap-1.5`}
                >
                  <span>{primaryCtaLabel}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </a>
                {secondaryCtaLabel && (
                  <a
                    href={secondaryCtaHref}
                    className={`min-h-[44px] px-5 py-2.5 ${buttonRadiusClass} bg-white/15 hover:bg-white/25 text-white font-medium text-xs border border-white/20 ${animHoverClass} transition-colors inline-flex items-center`}
                  >
                    {secondaryCtaLabel}
                  </a>
                )}
                {renderHeroBlogCta('overlay')}
              </div>
              {heroImg && (
                <div className="pt-6 max-w-2xl mx-auto">
                  <div className="rounded-2xl overflow-hidden border border-white/20 shadow-xl aspect-[16/9] bg-slate-900 relative">
                    <img
                      src={heroImg}
                      alt={heroHeading}
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenHeroImg(true)}
                      className={`w-full h-full object-cover ${heroPosClass}`}
                      style={{
                        filter: brightnessPct !== 100 ? `brightness(${brightnessPct}%)` : undefined,
                      }}
                    />
                    {overlayOpacityPct > 0 && (
                      <div
                        className="absolute inset-0 bg-slate-950 pointer-events-none"
                        style={{ opacity: overlayOpacityPct / 250 }}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        );
      }

      case 'banner': {
        const bTitle = (site.bannerTitle || section.title || '').trim();
        const bSub = (site.bannerSubtitle || section.subtitle || section.content || '').trim();
        const bImg = sanitizeImageUrl(site.bannerImageUrl || section.imageUrl);
        const bCtaText = (site.bannerCtaText || section.ctaText || '').trim();
        const bCtaHref = resolveCtaHref(site.bannerCtaLink || section.ctaLink, '#services');

        if (!bTitle && !bImg && !bSub) return null;

        const bannerLayout = themeSettings.bannerLayout || 'split';
        const bannerBg = themeSettings.bannerBgColor || surfaceColor;
        const bannerTxt = themeSettings.bannerTextColor || textColor;
        const bannerAlign = themeSettings.bannerAlignment || 'left';
        const bannerImgPos = themeSettings.bannerImagePosition || 'right';
        const bannerCtaStyle = themeSettings.bannerCtaStyle || 'solid';

        const ctaBtnClass =
          bannerCtaStyle === 'outline'
            ? `border border-current bg-transparent hover:bg-black/5 dark:hover:bg-white/10`
            : bannerCtaStyle === 'ghost'
            ? `bg-transparent hover:underline px-0`
            : `text-white shadow-xs hover:opacity-90`;

        const ctaBtnStyle =
          bannerCtaStyle === 'solid' ? { backgroundColor: brandColor } : undefined;

        // Option 1: Compact Promotional Strip (e.g. Free shipping alert)
        if (bannerLayout === 'strip') {
          return (
            <section
              key={section.id}
              className={`py-3 px-4 sm:px-6 border-y border-slate-200/80 ${animRevealClass}`}
              style={{ backgroundColor: bannerBg, color: bannerTxt }}
            >
              <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: brandColor }} />
                  <span className="font-bold truncate">{bTitle || 'Special Promotion'}</span>
                  {bSub && <span className="text-slate-500 hidden sm:inline">· {bSub}</span>}
                </div>
                {bCtaText && (
                  <a
                    href={bCtaHref}
                    target={bCtaHref.startsWith('http') ? '_blank' : undefined}
                    rel={bCtaHref.startsWith('http') ? 'noreferrer' : undefined}
                    className={`font-semibold inline-flex items-center gap-1 hover:underline text-xs`}
                    style={{ color: brandColor }}
                  >
                    <span>{bCtaText}</span>
                    <ChevronRight className="w-3 h-3" />
                  </a>
                )}
              </div>
            </section>
          );
        }

        // Option 2: Minimal Text-Only Announcement
        if (bannerLayout === 'minimal' || (!bImg && bannerLayout !== 'full')) {
          return (
            <section
              key={section.id}
              className={`py-8 px-4 sm:px-6 max-w-4xl mx-auto ${animRevealClass}`}
            >
              <div
                className={`p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-xs text-${bannerAlign}`}
                style={{ backgroundColor: bannerBg, color: bannerTxt }}
              >
                {bTitle && (
                  <h3 className="text-lg sm:text-2xl font-extrabold tracking-tight">
                    {bTitle}
                  </h3>
                )}
                {bSub && <p className="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">{bSub}</p>}
                {bCtaText && (
                  <div className="pt-4">
                    <a
                      href={bCtaHref}
                      target={bCtaHref.startsWith('http') ? '_blank' : undefined}
                      rel={bCtaHref.startsWith('http') ? 'noreferrer' : undefined}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 ${buttonRadiusClass} font-semibold text-xs ${ctaBtnClass}`}
                      style={ctaBtnStyle}
                    >
                      <span>{bCtaText}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
            </section>
          );
        }

        // Option 3: Full-Width Image Banner with overlay
        if (bannerLayout === 'full' && bImg) {
          return (
            <section
              key={section.id}
              className={`py-6 px-4 sm:px-6 max-w-5xl mx-auto ${animRevealClass}`}
            >
              <div className="relative rounded-2xl overflow-hidden min-h-[220px] sm:min-h-[280px] flex items-center p-6 sm:p-10 text-white shadow-md">
                <img
                  src={bImg}
                  alt={bTitle || businessName}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-slate-950/60" />
                <div className="relative z-10 max-w-xl space-y-3">
                  {bTitle && (
                    <h3 className="text-xl sm:text-3xl font-extrabold tracking-tight drop-shadow-sm">
                      {bTitle}
                    </h3>
                  )}
                  {bSub && (
                    <p className="text-xs sm:text-sm text-slate-100 leading-relaxed drop-shadow-xs">
                      {bSub}
                    </p>
                  )}
                  {bCtaText && (
                    <div className="pt-2">
                      <a
                        href={bCtaHref}
                        target={bCtaHref.startsWith('http') ? '_blank' : undefined}
                        rel={bCtaHref.startsWith('http') ? 'noreferrer' : undefined}
                        className={`inline-flex items-center gap-1.5 px-5 py-2.5 ${buttonRadiusClass} text-white font-semibold text-xs shadow-md hover:opacity-90 transition-opacity`}
                        style={{ backgroundColor: brandColor }}
                      >
                        <span>{bCtaText}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        }

        // Option 4 (Default): Split Image + Text Banner
        return (
          <section key={section.id} className={`py-8 px-4 sm:px-6 max-w-5xl mx-auto ${animRevealClass}`}>
            <div
              className="rounded-2xl overflow-hidden border border-slate-200 shadow-xs grid grid-cols-1 md:grid-cols-12 items-center"
              style={{ backgroundColor: bannerBg, color: bannerTxt }}
            >
              {bImg && bannerImgPos === 'left' && (
                <div className="md:col-span-5 h-48 md:h-full min-h-[200px] bg-slate-100 order-last md:order-first">
                  <img
                    src={bImg}
                    alt={bTitle || businessName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div
                className={`${bImg ? 'md:col-span-7' : 'md:col-span-12'} p-6 sm:p-8 space-y-3 text-${bannerAlign}`}
              >
                {bTitle && (
                  <h3 className="text-lg sm:text-2xl font-extrabold tracking-tight">
                    {bTitle}
                  </h3>
                )}
                {bSub && <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{bSub}</p>}
                {bCtaText && (
                  <div className="pt-1">
                    <a
                      href={bCtaHref}
                      target={bCtaHref.startsWith('http') ? '_blank' : undefined}
                      rel={bCtaHref.startsWith('http') ? 'noreferrer' : undefined}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 ${buttonRadiusClass} font-semibold text-xs transition-opacity ${ctaBtnClass}`}
                      style={ctaBtnStyle}
                    >
                      <span>{bCtaText}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
              {bImg && bannerImgPos !== 'left' && (
                <div className="md:col-span-5 h-48 md:h-full min-h-[200px] bg-slate-100">
                  <img
                    src={bImg}
                    alt={bTitle || businessName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>
          </section>
        );
      }

      case 'about': {
        const body = (section.content !== undefined ? section.content : aboutText).trim();
        const sectionImg = sanitizeImageUrl(section.imageUrl);
        if (!body && !sectionImg) return null;

        return (
          <section key={section.id} id="about" className="py-12 px-4 sm:px-6 max-w-5xl mx-auto">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
              <div className={`${sectionImg || address ? 'md:col-span-7' : 'md:col-span-12 max-w-3xl'} space-y-3`}>
                <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                  {section.title || 'About Our Business'}
                </h3>
                {section.subtitle && (
                  <p className="text-xs font-medium text-slate-500">{section.subtitle}</p>
                )}
                {body && (
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                    {body}
                  </p>
                )}
                <div className="pt-2 space-y-2 text-xs text-slate-700">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Direct customer ordering & verified store profile</span>
                  </div>
                </div>
              </div>

              {sectionImg ? (
                <div className="md:col-span-5">
                  <div className="rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 aspect-[4/3]">
                    <img
                      src={sectionImg}
                      alt={section.title || businessName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              ) : address || site.nicheLabel || phone ? (
                <div
                  className="md:col-span-5 p-6 rounded-2xl border border-slate-200 space-y-3"
                  style={{ backgroundColor: surfaceColor }}
                >
                  <h4 className="text-xs font-bold text-slate-900">Business Details</h4>
                  <div className="space-y-2 text-xs text-slate-600">
                    {(site.nicheLabel || site.niche) && (
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/80">
                        <span className="text-slate-400">Category</span>
                        <span className="font-semibold text-slate-800 capitalize">
                          {site.nicheLabel || site.niche}
                        </span>
                      </div>
                    )}
                    {address && (
                      <div className="flex items-start justify-between gap-4 pb-1.5 border-b border-slate-200/80">
                        <span className="text-slate-400 shrink-0">Location</span>
                        <span className="font-semibold text-slate-800 text-right">{address}</span>
                      </div>
                    )}
                    {phone && (
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/80">
                        <span className="text-slate-400">Phone</span>
                        <span className="font-semibold text-slate-800 font-mono tabular-nums">{phone}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Storefront</span>
                      <span className="font-semibold text-emerald-600 flex items-center gap-1">
                        <Shield className="w-3.5 h-3.5" /> Official Site
                      </span>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        );
      }

      case 'highlights': {
        const highlightItems = (section.items || []).filter((it) => (it.title || '').trim().length > 0);
        if (highlightItems.length === 0) return null;

        return (
          <section
            key={section.id}
            className="py-12 px-4 sm:px-6 border-t border-slate-200/70"
            style={{ backgroundColor: surfaceColor }}
          >
            <div className="max-w-5xl mx-auto space-y-6">
              <div className="space-y-1">
                <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                  {section.title || 'Why Customers Choose Us'}
                </h3>
                {section.subtitle && <p className="text-xs text-slate-500">{section.subtitle}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                {highlightItems.map((it) => (
                  <div
                    key={it.id}
                    className="p-5 rounded-xl bg-white border border-slate-200 space-y-2"
                  >
                    {sanitizeImageUrl(it.imageUrl) && (
                      <div className="w-full h-32 rounded-lg overflow-hidden bg-slate-100 mb-2">
                        <img
                          src={sanitizeImageUrl(it.imageUrl)}
                          alt={it.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <h4 className="text-sm font-bold text-slate-900">{it.title}</h4>
                    {it.description && (
                      <p className="text-xs text-slate-600 leading-relaxed">{it.description}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        );
      }

      case 'products': {
        if (!businessCapabilities.showEcommerceNav && visibleProducts.length === 0) {
          return null;
        }
        return (
          <React.Fragment key={section.id}>
            <section
              id="services"
              className={`py-12 px-4 sm:px-6 border-t border-slate-200/80 ${animRevealClass}`}
              style={{ backgroundColor: surfaceColor }}
            >
              <div className="max-w-5xl mx-auto space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-2 border-b border-slate-200/60">
                  <div className="space-y-1">
                    <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                      {section.title || 'Featured Products & Offerings'}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {section.subtitle ||
                        (hasOrderableStorefront
                          ? 'Select quantities below to add items to your order bag or place an instant order.'
                          : 'Explore our current catalog of products and services.')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {visibleProducts.length > 0 && (
                      <span className="text-xs text-slate-500 font-mono tabular-nums">
                        {visibleProducts.length} {visibleProducts.length === 1 ? 'item' : 'items'}
                      </span>
                    )}
                    {visibleProducts.length > 1 && (
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-slate-500 font-medium">Sort:</span>
                        <select
                          value={storefrontSort}
                          onChange={(e) => setStorefrontSort(e.target.value as any)}
                          aria-label="Sort products"
                          className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-medium focus:ring-1 focus:ring-blue-500 outline-none cursor-pointer"
                        >
                          <option value="custom">Default Order</option>
                          <option value="featured">Featured First</option>
                          <option value="price-low">Price: Low to High</option>
                          <option value="price-high">Price: High to Low</option>
                          <option value="name">Name: A to Z</option>
                          <option value="newest">Newest First</option>
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                {/* Storefront Category Showcase & Filtering Bar */}
                <div className="space-y-6">
                      {categorySummaries.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                              Product Categories
                            </h4>
                            {effectiveCategorySlug && (
                              <button
                                type="button"
                                onClick={() => handleSelectCategorySlug(null)}
                                className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                              >
                                View All Products
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                            <button
                              type="button"
                              onClick={() => handleSelectCategorySlug(null)}
                              className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-3 ${
                                !effectiveCategorySlug
                                  ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30 shadow-xs'
                                  : 'border-slate-200 bg-white hover:border-slate-300'
                              }`}
                            >
                              <div className="w-10 h-10 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                                <Package className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                  All Products
                                </p>
                                <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                                  {visibleProducts.length} items
                                </p>
                              </div>
                            </button>

                            {categorySummaries.map(({ category, productCount }) => {
                              const isSelected =
                                effectiveCategorySlug &&
                                category.slug.toLowerCase() === effectiveCategorySlug.toLowerCase();
                              return (
                                <button
                                  key={category.id}
                                  type="button"
                                  onClick={() => handleSelectCategorySlug(category.slug)}
                                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-3 ${
                                    isSelected
                                      ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30 shadow-xs'
                                      : 'border-slate-200 bg-white hover:border-slate-300'
                                  }`}
                                >
                                  {category.imageUrl ? (
                                    <img
                                      src={category.imageUrl}
                                      alt={category.name}
                                      referrerPolicy="no-referrer"
                                      className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0 bg-white"
                                    />
                                  ) : (
                                    <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center shrink-0">
                                      <Package className="w-5 h-5" />
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                      {category.name}
                                    </p>
                                    <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                                      {productCount} {productCount === 1 ? 'item' : 'items'}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {activeCategoryObj && (
                        <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-blue-50/80 border border-blue-200 text-xs text-blue-900">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">Showing category:</span>
                            <span className="font-bold">{activeCategoryObj.name}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSelectCategorySlug(null)}
                            className="font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            Clear Filter
                          </button>
                        </div>
                      )}

                      <div className={showcaseGridClass}>
                        {filteredCatalogProducts.length > 0 ? (
                          <>
                            {filteredCatalogProducts.map((item, idx) => {
                      const itemKey = (item.productId || item.id || `idx-${idx}`).trim();
                      const priceText = formatProductPrice(item);
                      const unitNumeric = parseItemNumericPrice(item);
                      const originalPrice = parseItemOriginalPrice(item, unitNumeric);
                      const availableStock =
                        typeof item.stock === 'number' && Number.isFinite(item.stock)
                          ? Math.max(0, Math.trunc(item.stock))
                          : undefined;
                      const isOutOfStock =
                        item.inStock === false || (availableStock !== undefined && availableStock <= 0);
                      const isLowStock =
                        !isOutOfStock && availableStock !== undefined && availableStock <= 5;
                      const canOrderOnline = isPublicView
                        ? PRODUCT_UUID_REGEX.test(itemKey) && unitNumeric >= 0
                        : Boolean(itemKey) && unitNumeric >= 0;
                      const selectedQty = getCardQuantity(itemKey);
                      const inBagLine = cart.find((c) => c.productId === itemKey);
                      const imgBroken = Boolean(brokenProductImages[itemKey]);

                      const safeProductPhoneHref = sanitizePhoneHref(phone);
                      const safeProductEmailHref = sanitizeEmailHref(email);
                      const productOrderHref = hasWhatsapp
                        ? `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
                            `Hello ${businessName}, I am interested in "${item.name}"${
                              priceText ? ` (${priceText})` : ''
                            }.`
                          )}`
                        : safeProductPhoneHref
                        ? safeProductPhoneHref
                        : safeProductEmailHref
                        ? `${safeProductEmailHref}?subject=${encodeURIComponent(`Inquiry: ${item.name}`)}`
                        : '#contact';

                      return (
                        <div
                          key={itemKey}
                          className={`rounded-xl bg-white border border-slate-200 hover:border-slate-300 shadow-xs overflow-hidden flex flex-col justify-between transition-all ${cardHoverClass}`}
                        >
                          <div>
                            <button
                              type="button"
                              onClick={() => setDetailProduct(item)}
                              className="w-full aspect-[4/3] bg-slate-100 border-b border-slate-100 overflow-hidden block relative text-left cursor-pointer group"
                            >
                              {sanitizeImageUrl(item.imageUrl) && !imgBroken ? (
                                <img
                                  src={sanitizeImageUrl(item.imageUrl)}
                                  alt={item.name}
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setBrokenProductImages((prev) => ({ ...prev, [itemKey]: true }))
                                  }
                                  className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                                />
                              ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 gap-1.5 bg-slate-50">
                                  <Package className="w-7 h-7 stroke-[1.5]" />
                                  <span className="text-[11px] font-medium text-slate-400">
                                    {item.category || businessName}
                                  </span>
                                </div>
                              )}
                            </button>

                            <div className="p-4 space-y-2">
                              {(() => {
                                const cardCatLabel = getProductCategoryDisplayLabel(
                                  item,
                                  categoriesList,
                                  { includeInactive: false, fallbackLabel: '' }
                                );
                                if (!cardCatLabel && !item.sku) return null;
                                return (
                                  <div className="text-[11px] text-slate-500 font-medium flex items-center gap-1.5 truncate">
                                    {cardCatLabel && <span>{cardCatLabel}</span>}
                                    {cardCatLabel && item.sku && <span aria-hidden="true">·</span>}
                                    {item.sku && (
                                      <span className="font-mono text-[10px] text-slate-400">
                                        {item.sku}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}

                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => setDetailProduct(item)}
                                  className="font-bold text-sm text-slate-900 leading-snug text-left hover:underline cursor-pointer"
                                >
                                  {item.name}
                                </button>
                                {priceText && (
                                  <div className="text-right shrink-0">
                                    <span
                                      className="font-bold font-mono tabular-nums text-sm block"
                                      style={{ color: brandColor }}
                                    >
                                      {priceText}
                                    </span>
                                    {originalPrice !== undefined && (
                                      <span className="text-[11px] font-mono tabular-nums text-slate-400 line-through block">
                                        ৳{originalPrice.toLocaleString()}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>

                              {item.description && (
                                <p className="text-xs text-slate-500 leading-relaxed line-clamp-2">
                                  {item.description}
                                </p>
                              )}

                              <div className="pt-1 flex items-center justify-between text-[11px]">
                                <span
                                  className={`font-medium ${
                                    isOutOfStock
                                      ? 'text-rose-600'
                                      : isLowStock
                                      ? 'text-amber-700'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {isOutOfStock
                                    ? 'Out of Stock'
                                    : isLowStock
                                    ? `Low Stock · ${availableStock} left`
                                    : availableStock !== undefined
                                    ? `In Stock · ${availableStock} available`
                                    : 'Available'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setDetailProduct(item)}
                                  className="text-slate-500 hover:text-slate-900 font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Details</span>
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 space-y-2.5">
                            {canOrderOnline ? (
                              isOutOfStock ? (
                                <button
                                  type="button"
                                  disabled
                                  className={`w-full min-h-[40px] px-3 py-2 ${buttonRadiusClass} bg-slate-200 text-slate-500 text-xs font-semibold cursor-not-allowed`}
                                >
                                  Currently Unavailable
                                </button>
                              ) : (
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="inline-flex items-center border border-slate-200 rounded-lg bg-white">
                                      <button
                                        type="button"
                                        aria-label="Decrease quantity"
                                        onClick={() =>
                                          setCardQuantity(itemKey, selectedQty - 1, availableStock)
                                        }
                                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="w-8 text-center text-xs font-mono font-bold tabular-nums text-slate-900">
                                        {selectedQty}
                                      </span>
                                      <button
                                        type="button"
                                        aria-label="Increase quantity"
                                        onClick={() =>
                                          setCardQuantity(itemKey, selectedQty + 1, availableStock)
                                        }
                                        className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => handleAddItemToOrder(item, selectedQty, false)}
                                      className={`flex-1 min-h-[36px] px-3 py-1.5 ${buttonRadiusClass} border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer transition-colors`}
                                    >
                                      {inBagLine
                                        ? `In Bag (${inBagLine.quantity}) · +Add`
                                        : 'Add to Bag'}
                                    </button>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => handleAddItemToOrder(item, selectedQty, true)}
                                    className={`w-full min-h-[40px] px-3.5 py-2 ${buttonRadiusClass} text-white text-xs font-semibold shadow-xs hover:opacity-90 transition-opacity flex items-center justify-center gap-1.5 cursor-pointer`}
                                    style={{ backgroundColor: brandColor }}
                                  >
                                    <ShoppingBag className="w-3.5 h-3.5" />
                                    <span>Order Now</span>
                                  </button>
                                </div>
                              )
                            ) : (
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleOpenProductInquiry(item)}
                                  className="text-xs font-semibold inline-flex items-center gap-1 hover:underline cursor-pointer"
                                  style={{ color: brandColor }}
                                >
                                  <span>Inquire Now</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                                {hasWhatsapp && (
                                  <a
                                    href={productOrderHref}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[11px] font-medium text-emerald-700 hover:underline"
                                  >
                                    WhatsApp
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </>
                ) : (
                  <div className="col-span-full text-center py-8 text-xs text-slate-400 bg-white rounded-xl border border-slate-200">
                    Catalog items will appear here once published.
                  </div>
                )}
                </div>
              </div>
            </div>
          </section>

            {/* PUBLIC CUSTOMER ORDER FORM SECTION (#checkout) */}
            {hasOrderableStorefront && (
              <section
                ref={checkoutSectionRef}
                id="checkout"
                className="py-12 px-4 sm:px-6 border-t border-slate-200/80 bg-white"
              >
                <div className="max-w-5xl mx-auto space-y-6">
                  <div className="space-y-1">
                    <h3
                      className="text-xl sm:text-2xl font-extrabold tracking-tight"
                      style={{ color: textColor }}
                    >
                      Place Your Order Online
                    </h3>
                    <p className="text-xs text-slate-500">
                      Complete your delivery details below. Product prices and stock availability are verified directly with {businessName}.
                    </p>
                  </div>

                  {confirmedOrder ? (
                    <div className="p-6 sm:p-8 rounded-2xl border border-emerald-200 bg-emerald-50/50 space-y-5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-emerald-200/80">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                            <CheckCircle2 className="w-5 h-5" />
                          </div>
                          <div>
                            <h4 className="text-base sm:text-lg font-extrabold text-slate-900">
                              Order Confirmed
                            </h4>
                            <p className="text-xs text-slate-600">
                              Thank you, <strong>{confirmedOrder.customerName}</strong>. Your order has been recorded with {businessName}.
                            </p>
                          </div>
                        </div>
                        <div className="text-left sm:text-right">
                          <span className="text-[11px] text-slate-500 block">Order Reference</span>
                          <span className="text-sm font-mono font-extrabold tabular-nums text-slate-900">
                            #{confirmedOrder.orderNumber}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                        <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-1.5">
                          <div className="font-bold text-slate-900 mb-1">Delivery Details</div>
                          <p className="text-slate-700 font-medium">{confirmedOrder.customerName}</p>
                          <p className="text-slate-600 font-mono tabular-nums">{confirmedOrder.customerPhone}</p>
                          {confirmedOrder.customerEmail && (
                            <p className="text-slate-600">{confirmedOrder.customerEmail}</p>
                          )}
                          <p className="text-slate-600">
                            {confirmedOrder.shippingAddress}, {confirmedOrder.city}
                          </p>
                          {confirmedOrder.deliveryMethod && (
                            <p className="text-slate-500">
                              Delivery: <strong className="text-slate-800">{confirmedOrder.deliveryMethod}</strong>
                            </p>
                          )}
                          <p className="text-slate-500">
                            Payment: <strong className="text-slate-800">{confirmedOrder.paymentMethod}</strong>
                          </p>
                        </div>

                        <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2">
                          <div className="font-bold text-slate-900">Ordered Items</div>
                          <div className="divide-y divide-slate-100">
                            {confirmedOrder.items.map((it, i) => (
                              <div
                                key={`${it.productId}-${i}`}
                                className="py-1.5 flex items-center justify-between gap-2"
                              >
                                <span className="text-slate-700 truncate">
                                  {it.name}{' '}
                                  <span className="font-mono text-slate-500">× {it.quantity}</span>
                                </span>
                                <span className="font-mono font-semibold tabular-nums text-slate-900 shrink-0">
                                  ৳{(it.price * it.quantity).toLocaleString()}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="pt-2 border-t border-slate-200 space-y-1">
                            <div className="flex justify-between text-slate-500">
                              <span>Delivery Charge</span>
                              <span className="font-mono tabular-nums">
                                ৳{(confirmedOrder.deliveryFee || 0).toLocaleString()}
                              </span>
                            </div>
                            <div className="flex justify-between font-bold text-sm text-slate-900">
                              <span>Total Payable</span>
                              <span className="font-mono tabular-nums" style={{ color: brandColor }}>
                                ৳{confirmedOrder.total.toLocaleString()}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <p className="text-xs text-slate-600">
                          {lang === 'bn' ? (
                            <>
                              আপনার অর্ডার নম্বর (<strong className="font-mono">#{confirmedOrder.orderNumber}</strong>) সংরক্ষণ করুন।
                            </>
                          ) : (
                            <>
                              Save your reference number (<strong className="font-mono">#{confirmedOrder.orderNumber}</strong>) for delivery updates.
                            </>
                          )}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setInvoiceOrder(confirmedOrder)}
                            className={`px-3.5 py-2 ${buttonRadiusClass} border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer`}
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>{lang === 'bn' ? 'ইনভয়েস ডাউনলোড' : 'View / Download Invoice'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setTrackingOrderModal(confirmedOrder)}
                            className={`px-3.5 py-2 ${buttonRadiusClass} text-white text-xs font-semibold hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer`}
                            style={{ backgroundColor: brandColor }}
                          >
                            <Package className="w-3.5 h-3.5" />
                            <span>{lang === 'bn' ? 'অর্ডার ট্র্যাক' : 'Track Order'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmedOrder(null)}
                            className={`px-3.5 py-2 ${buttonRadiusClass} border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer`}
                          >
                            {lang === 'bn' ? 'নতুন অর্ডার করুন' : 'Place Another Order'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => void handleSubmitCustomerOrder(e)}
                      className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
                    >
                      {/* Order Bag Summary Column */}
                      <div
                        className="lg:col-span-5 p-5 rounded-2xl border border-slate-200 space-y-4"
                        style={{ backgroundColor: surfaceColor }}
                      >
                        <div className="flex items-center justify-between">
                          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                            <ShoppingBag className="w-4 h-4" style={{ color: brandColor }} />
                            <span>Your Order Bag</span>
                          </h4>
                          <span className="text-xs font-mono tabular-nums text-slate-500">
                            {totalCartItems} {totalCartItems === 1 ? 'unit' : 'units'}
                          </span>
                        </div>

                        {cart.length === 0 ? (
                          <div className="p-5 rounded-xl bg-white border border-dashed border-slate-200 text-center space-y-3">
                            <p className="text-xs text-slate-500">
                              Your order bag is empty. Select a product from the catalog above or quick-add below:
                            </p>
                            <div className="flex flex-wrap justify-center gap-1.5">
                              {orderableCatalogItems
                                .filter(
                                  (it) =>
                                    it.inStock !== false &&
                                    (typeof it.stock !== 'number' || it.stock > 0)
                                )
                                .slice(0, 4)
                                .map((it) => (
                                  <button
                                    key={it.productId || it.id}
                                    type="button"
                                    onClick={() => handleAddItemToOrder(it, 1, false)}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span className="truncate max-w-[140px]">{it.name}</span>
                                  </button>
                                ))}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {cart.map((line) => (
                              <div
                                key={line.productId}
                                className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-bold text-slate-900 truncate">
                                    {line.name}
                                  </p>
                                  <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                                    ৳{line.unitPrice.toLocaleString()} × {line.quantity} ={' '}
                                    <strong className="text-slate-800">
                                      ৳{(line.unitPrice * line.quantity).toLocaleString()}
                                    </strong>
                                  </p>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <div className="inline-flex items-center border border-slate-200 rounded-lg bg-slate-50">
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateCartQuantity(line.productId, -1)}
                                      className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      aria-label="Decrease item quantity"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="w-6 text-center text-xs font-mono font-bold tabular-nums text-slate-900">
                                      {line.quantity}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateCartQuantity(line.productId, 1)}
                                      disabled={
                                        line.maxStock !== undefined && line.quantity >= line.maxStock
                                      }
                                      className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                      aria-label="Increase item quantity"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveFromCart(line.productId)}
                                    className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                    title="Remove item"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs">
                          <div className="flex justify-between text-slate-600">
                            <span>{lang === 'bn' ? 'সাবটোটাল' : 'Subtotal'}</span>
                            <span className="font-mono tabular-nums font-semibold">
                              ৳{cartSubtotal.toLocaleString()}
                            </span>
                          </div>
                          {cartSavings > 0 && (
                            <div className="flex justify-between text-emerald-700 font-medium">
                              <span>{lang === 'bn' ? 'ডিসকাউন্ট সাশ্রয়' : 'Product Savings'}</span>
                              <span className="font-mono tabular-nums">
                                -৳{cartSavings.toLocaleString()}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between text-slate-600">
                            <span>Delivery ({orderTotals.deliveryMethodLabel || deliveryMethod})</span>
                            <span className="font-mono tabular-nums font-semibold">
                              {cart.length > 0
                                ? deliveryCharge === 0
                                  ? 'Free'
                                  : `৳${deliveryCharge.toLocaleString()}`
                                : '৳0'}
                            </span>
                          </div>
                          {deliverySettings.enabled &&
                            typeof deliverySettings.freeDeliveryThreshold === 'number' &&
                            deliverySettings.freeDeliveryThreshold > 0 &&
                            deliveryMethod !== 'Store Pickup' && (
                              <div className="text-[11px] text-emerald-700 font-medium">
                                {orderTotals.freeDeliveryApplied
                                  ? `Free delivery applied (orders ৳${deliverySettings.freeDeliveryThreshold.toLocaleString()}+)`
                                  : `Add ৳${Math.max(
                                      0,
                                      deliverySettings.freeDeliveryThreshold - cartSubtotal
                                    ).toLocaleString()} more for free delivery`}
                              </div>
                            )}
                          <div className="pt-2 border-t border-slate-200 flex justify-between text-sm font-extrabold text-slate-900">
                            <span>{lang === 'bn' ? 'সর্বমোট মূল্য' : 'Total Payable'}</span>
                            <span className="font-mono tabular-nums" style={{ color: brandColor }}>
                              ৳{cartGrandTotal.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Customer Details & Delivery Form Column */}
                      <div className="lg:col-span-7 p-5 sm:p-6 rounded-2xl border border-slate-200 bg-white space-y-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-sm font-bold text-slate-900">
                            {lang === 'bn' ? 'গ্রাহক ও ডেলিভারির তথ্য' : 'Customer & Delivery Information'}
                          </h4>
                          {isPublicView && !isCustomerAuthenticated && onCustomerGoogleSignIn && (
                            <button
                              type="button"
                              onClick={() =>
                                void onCustomerGoogleSignIn('cart' as CustomerPortalTab).catch(() => {})
                              }
                              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <UserIcon className="w-3 h-3" />
                              <span>{lang === 'bn' ? 'Google দিয়ে দ্রুত তথ্য পূরণ' : 'Sign in with Google'}</span>
                            </button>
                          )}
                        </div>

                        {isPublicView && isCustomerAuthenticated && customerProfile?.savedAddresses && customerProfile.savedAddresses.length > 0 && (
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                            <span className="text-[11px] font-semibold text-slate-600 block">
                              {lang === 'bn' ? 'সংরক্ষিত ঠিকানা থেকে বেছে নিন:' : 'Use a saved delivery address:'}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {customerProfile.savedAddresses.map((addr) => (
                                <button
                                  key={addr.id}
                                  type="button"
                                  onClick={() => {
                                    setCustomerName(addr.recipientName || customerName);
                                    setCustomerPhone(addr.phone || customerPhone);
                                    setShippingAddress(addr.shippingAddress);
                                    handleCityChange(addr.city);
                                    setDeliveryArea(addr.deliveryArea || '');
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:border-slate-500 text-[11px] font-semibold text-slate-800 cursor-pointer"
                                >
                                  {addr.label} · {addr.city}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Full Name <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={customerName}
                              onChange={(e) => setCustomerName(e.target.value)}
                              placeholder="e.g. Tanvir Ahmed"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Mobile Number <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="tel"
                              required
                              value={customerPhone}
                              onChange={(e) => setCustomerPhone(e.target.value)}
                              placeholder="017XXXXXXXX"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 font-mono focus:bg-white focus:border-blue-500 outline-none"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              District / City <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              list="bd-districts-list"
                              value={city}
                              onChange={(e) => handleCityChange(e.target.value)}
                              placeholder="Dhaka"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                            />
                            <datalist id="bd-districts-list">
                              {BD_DISTRICTS.map((d) => (
                                <option key={d} value={d} />
                              ))}
                            </datalist>
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Area / Thana
                            </label>
                            <input
                              type="text"
                              value={deliveryArea}
                              onChange={(e) => setDeliveryArea(e.target.value)}
                              placeholder="e.g. Dhanmondi, Uttara"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Email (Optional)
                            </label>
                            <input
                              type="email"
                              value={customerEmail}
                              onChange={(e) => setCustomerEmail(e.target.value)}
                              placeholder="you@example.com"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Full Delivery Address <span className="text-rose-500">*</span>
                          </label>
                          <textarea
                            rows={2}
                            required
                            value={shippingAddress}
                            onChange={(e) => setShippingAddress(e.target.value)}
                            placeholder="House / Flat, Road, Block, Landmark"
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Delivery Option
                            </label>
                            <select
                              value={deliveryMethod}
                              onChange={(e) =>
                                setDeliveryMethod(
                                  e.target.value as PublicCustomerOrderInput['deliveryMethod']
                                )
                              }
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 font-medium focus:bg-white focus:border-blue-500 outline-none"
                            >
                              {checkoutDeliveryOptions.map((opt) => {
                                const val =
                                  opt.key === 'inside_dhaka'
                                    ? 'Inside Dhaka'
                                    : opt.key === 'outside_dhaka'
                                    ? 'Outside Dhaka'
                                    : opt.key === 'store_pickup'
                                    ? 'Store Pickup'
                                    : opt.key;
                                return (
                                  <option key={opt.key} value={val}>
                                    {opt.label} {opt.fee === 0 ? '(Free)' : `(৳${opt.fee.toLocaleString()})`}
                                  </option>
                                );
                              })}
                            </select>
                            {deliverySettings.deliveryInstructions && (
                              <p className="mt-1 text-[11px] text-slate-500">
                                {deliverySettings.deliveryInstructions}
                              </p>
                            )}
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Payment Method
                            </label>
                            {enabledPaymentMethods.length === 0 ? (
                              <div
                                data-testid="storefront-checkout-unavailable"
                                className="min-h-[42px] px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-[11px] font-medium flex items-center"
                              >
                                Online checkout is currently unavailable because this store has not enabled any payment methods.
                              </div>
                            ) : (
                              <select
                                data-testid="checkout-payment-method-select"
                                value={selectedPaymentConfig?.id || ''}
                                onChange={(e) => {
                                  setSelectedPaymentMethodId(e.target.value);
                                  setPaymentReference('');
                                  setPaymentSenderNumber('');
                                  setOrderFormError(null);
                                }}
                                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 font-medium focus:bg-white focus:border-blue-500 outline-none"
                              >
                                {enabledPaymentMethods.map((method) => (
                                  <option key={method.id} value={method.id}>
                                    {method.label}
                                    {method.mode === 'manual' && method.provider !== 'cod'
                                      ? ' (Manual Payment)'
                                      : method.mode === 'api'
                                      ? ' (Automated Gateway)'
                                      : ''}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>

                        {selectedPaymentConfig && selectedPaymentConfig.mode === 'manual' && selectedPaymentConfig.provider !== 'cod' && (
                          <div
                            data-testid="storefront-payment-instructions"
                            className="p-4 rounded-xl border border-blue-200 bg-blue-50/60 space-y-3"
                          >
                            <div className="space-y-1">
                              <p className="font-bold text-slate-900 text-xs">
                                {selectedPaymentConfig.label} Payment Details
                              </p>
                              {selectedPaymentConfig.bankName && (
                                <p className="text-slate-700">
                                  Bank: <strong>{selectedPaymentConfig.bankName}</strong>
                                  {selectedPaymentConfig.branchName
                                    ? ` · ${selectedPaymentConfig.branchName}`
                                    : ''}
                                </p>
                              )}
                              {selectedPaymentConfig.receivingNumber && (
                                <p className="text-slate-800 font-mono">
                                  Account / Number:{' '}
                                  <strong>{selectedPaymentConfig.receivingNumber}</strong>
                                  {selectedPaymentConfig.walletType
                                    ? ` (${selectedPaymentConfig.walletType})`
                                    : ''}
                                </p>
                              )}
                              {selectedPaymentConfig.accountName && (
                                <p className="text-slate-700">
                                  Account Title: <strong>{selectedPaymentConfig.accountName}</strong>
                                </p>
                              )}
                              {selectedPaymentConfig.routingNumber && (
                                <p className="text-slate-600 font-mono">
                                  Routing: {selectedPaymentConfig.routingNumber}
                                </p>
                              )}
                              {selectedPaymentConfig.instructions && (
                                <p className="text-slate-600 leading-relaxed pt-1">
                                  {selectedPaymentConfig.instructions}
                                </p>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Transaction ID / Reference{' '}
                                  {selectedPaymentConfig.requiresTransactionId !== false && (
                                    <span className="text-rose-500">*</span>
                                  )}
                                </label>
                                <input
                                  type="text"
                                  data-testid="checkout-payment-reference-input"
                                  required={selectedPaymentConfig.requiresTransactionId !== false}
                                  value={paymentReference}
                                  onChange={(e) => setPaymentReference(e.target.value)}
                                  placeholder="e.g. TRX9A82B1C"
                                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 font-mono"
                                />
                              </div>
                              <div>
                                <label className="block font-semibold text-slate-700 mb-1">
                                  Sender Number / Account (Optional)
                                </label>
                                <input
                                  type="text"
                                  data-testid="checkout-payment-sender-input"
                                  value={paymentSenderNumber}
                                  onChange={(e) => setPaymentSenderNumber(e.target.value)}
                                  placeholder="01XXXXXXXXX"
                                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 font-mono"
                                />
                              </div>
                            </div>
                          </div>
                        )}

                        {selectedPaymentConfig && selectedPaymentConfig.provider === 'cod' && selectedPaymentConfig.instructions && (
                          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 text-[11px]">
                            {selectedPaymentConfig.instructions}
                          </div>
                        )}

                        {selectedPaymentConfig && selectedPaymentConfig.mode === 'api' && !selectedPaymentConfig.apiProviderVerified && (
                          <div
                            data-testid="storefront-api-gateway-unavailable"
                            className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-[11px] leading-relaxed"
                          >
                            {selectedPaymentConfig.apiNotice ||
                              `${selectedPaymentConfig.label} automated payment verification is not connected yet.`}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Delivery Instructions (Optional)
                            </label>
                            <input
                              type="text"
                              value={deliveryInstructions}
                              onChange={(e) => setDeliveryInstructions(e.target.value)}
                              placeholder="e.g. Call before arrival"
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Order Notes (Optional)
                            </label>
                            <input
                              type="text"
                              value={orderNotes}
                              onChange={(e) => setOrderNotes(e.target.value)}
                              placeholder="Size, color, or gift note"
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                            />
                          </div>
                        </div>

                        {isPublicView && customerUser && (
                          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={saveCheckoutAddress}
                              onChange={(e) => setSaveCheckoutAddress(e.target.checked)}
                            />
                            <span>
                              {lang === 'bn'
                                ? 'এই ডেলিভারি ঠিকানা আমার অ্যাকাউন্টে সেভ করুন'
                                : 'Save this delivery address to my account'}
                            </span>
                          </label>
                        )}

                        {orderFormError && (
                          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 flex items-start gap-2">
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                            <span className="leading-relaxed">{orderFormError}</span>
                          </div>
                        )}

                        <button
                          type="submit"
                          data-testid="checkout-submit-order-btn"
                          disabled={
                            isSubmittingOrder ||
                            cart.length === 0 ||
                            enabledPaymentMethods.length === 0 ||
                            (selectedPaymentConfig?.mode === 'api' &&
                              !selectedPaymentConfig.apiProviderVerified)
                          }
                          className={`w-full min-h-[46px] px-5 py-3 ${buttonRadiusClass} text-white font-bold text-xs sm:text-sm shadow-sm hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer`}
                          style={{ backgroundColor: brandColor }}
                        >
                          {isSubmittingOrder ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Verifying Stock &amp; Saving Order...</span>
                            </>
                          ) : enabledPaymentMethods.length === 0 ? (
                            <span>Checkout Unavailable — No Active Payment Methods</span>
                          ) : (
                            <>
                              <ShoppingBag className="w-4 h-4" />
                              <span>
                                {cart.length > 0
                                  ? `Confirm Order · ৳${cartGrandTotal.toLocaleString()}`
                                  : 'Select Products Above to Order'}
                              </span>
                            </>
                          )}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </section>
            )}
          </React.Fragment>
        );
      }

      case 'testimonials': {
        const reviews = (section.items || []).filter(
          (it) => (it.description || it.title || '').trim().length > 0
        );
        if (reviews.length === 0) return null;

        return (
          <section key={section.id} className="py-12 px-4 sm:px-6 max-w-5xl mx-auto space-y-6">
            <div className="space-y-1">
              <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                {section.title || 'Customer Feedback'}
              </h3>
              {section.subtitle && <p className="text-xs text-slate-500">{section.subtitle}</p>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {reviews.map((rev) => (
                <div
                  key={rev.id}
                  className="p-5 rounded-xl border border-slate-200 space-y-3"
                  style={{ backgroundColor: surfaceColor }}
                >
                  <Quote className="w-4 h-4 text-slate-400" />
                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                    {rev.description || rev.title}
                  </p>
                  {(rev.author || rev.role) && (
                    <div className="text-xs text-slate-500 pt-1">
                      {rev.author && <strong className="text-slate-900">{rev.author}</strong>}
                      {rev.author && rev.role && <span className="mx-1.5">·</span>}
                      {rev.role && <span>{rev.role}</span>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'faq': {
        const faqs = (section.items || []).filter((it) => (it.title || '').trim().length > 0);
        if (faqs.length === 0) return null;

        return (
          <section
            key={section.id}
            className="py-12 px-4 sm:px-6 border-t border-slate-200/70"
            style={{ backgroundColor: surfaceColor }}
          >
            <div className="max-w-3xl mx-auto space-y-6">
              <div className="space-y-1 text-center">
                <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                  {section.title || 'Frequently Asked Questions'}
                </h3>
                {section.subtitle && <p className="text-xs text-slate-500">{section.subtitle}</p>}
              </div>

              <div className="space-y-2.5">
                {faqs.map((faq) => {
                  const isOpen = openFaqId === faq.id;
                  return (
                    <div
                      key={faq.id}
                      className="rounded-xl bg-white border border-slate-200 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                        className="w-full px-4 py-3.5 text-left flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <span>{faq.title}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && faq.description && (
                        <div className="px-4 pb-4 pt-1 text-xs text-slate-600 leading-relaxed border-t border-slate-100">
                          {faq.description}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        );
      }

      case 'blog': {
        if (!blogSubscriptionAccess.allowed || !isBlogEnabled || publishedBlogPosts.length === 0) {
          return null;
        }

        const blogTitle = section.title || site.blogConfig?.title || 'Stories & Updates';
        const blogSubtitle =
          section.subtitle ||
          site.blogConfig?.description ||
          'Read our latest announcements, product insights, and customer stories.';

        return (
          <section
            key={section.id}
            id="blog"
            className="py-14 px-4 sm:px-6 border-t border-slate-200/80 dark:border-slate-800"
            style={{ backgroundColor: surfaceColor }}
          >
            <div className="max-w-5xl mx-auto space-y-8">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-3 border-b border-slate-200/60 dark:border-slate-800">
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    {lang === 'bn' ? 'ব্লগ ও খবর' : 'From the Journal'}
                  </span>
                  <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                    {blogTitle}
                  </h3>
                  {blogSubtitle && (
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-xl">{blogSubtitle}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {blogCategories.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBlogCategoryFilter('all')}
                        className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                          blogCategoryFilter === 'all'
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        All
                      </button>
                      {blogCategories.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setBlogCategoryFilter(c)}
                          className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                            blogCategoryFilter === c
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  )}

                  {isPublicView && (
                    <button
                      type="button"
                      onClick={() => openBlogListing()}
                      className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{lang === 'bn' ? 'সব আর্টিকেল দেখুন' : 'View All Articles'}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {displayedBlogPosts.slice(0, 6).map((post) => {
                  const safeCover = sanitizeImageUrl(post.coverImageUrl);
                  return (
                    <article
                      key={post.id}
                      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between"
                    >
                      <div>
                        {safeCover ? (
                          <div className="h-44 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <img
                              src={safeCover}
                              alt={post.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                            />
                          </div>
                        ) : (
                          <div className="h-32 w-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                            <BookOpen className="w-8 h-8 opacity-40" />
                          </div>
                        )}

                        <div className="p-5 space-y-2.5">
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            {post.category && (
                              <span className="font-semibold px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300">
                                {post.category}
                              </span>
                            )}
                            <span>
                              {post.publishedAt ? new Date(post.publishedAt).toLocaleDateString() : ''}
                            </span>
                          </div>

                          <h4
                            onClick={() => openBlogPost(post)}
                            className="text-base font-bold text-slate-900 dark:text-white line-clamp-2 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                          >
                            {post.title}
                          </h4>

                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                            {post.excerpt || post.content.replace(/[#*`_]/g, '').slice(0, 130)}...
                          </p>
                        </div>
                      </div>

                      <div className="p-5 pt-0">
                        <button
                          type="button"
                          onClick={() => openBlogPost(post)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 cursor-pointer"
                        >
                          <span>{lang === 'bn' ? 'সম্পূর্ণ পড়ুন' : 'Read Article'}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
        );
      }

      case 'contact': {
        const locConfig = themeSettings.location;
        const effectiveAddr = (locConfig?.address || address || '').trim();
        const locShareUrl = (locConfig?.mapsShareUrl || '').trim();
        const hasCoords =
          typeof locConfig?.latitude === 'number' &&
          typeof locConfig?.longitude === 'number' &&
          Number.isFinite(locConfig.latitude) &&
          Number.isFinite(locConfig.longitude);
        const branchList = Array.isArray(locConfig?.branches) ? locConfig.branches : [];
        const dirUrl = buildGoogleMapsDirectionsUrl({
          businessName,
          address: effectiveAddr,
          mapsShareUrl: locShareUrl,
          resolvedMapUrl: locConfig?.resolvedMapUrl,
          placeName: locConfig?.placeName,
          latitude: locConfig?.latitude,
          longitude: locConfig?.longitude,
        });
        const showMapCard = Boolean(dirUrl || effectiveAddr || locShareUrl || hasCoords || branchList.length > 0);

        return (
          <section
            ref={contactSectionRef}
            key={section.id}
            id="contact"
            className="py-12 px-4 sm:px-6 max-w-5xl mx-auto space-y-6"
          >
            <div className="text-center space-y-1">
              <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                {section.title || 'Get in Touch'}
              </h3>
              {section.subtitle && <p className="text-xs text-slate-500">{section.subtitle}</p>}
            </div>

            <div className={`grid grid-cols-1 ${showMapCard ? 'md:grid-cols-2' : 'max-w-xl mx-auto'} gap-6`}>
              <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-900">Contact &amp; Customer Inquiry</h4>
                  {inquiryProductContext && (
                    <span className="text-[11px] font-medium text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">
                      Re: {inquiryProductContext.name}
                    </span>
                  )}
                </div>

                {hasAnyDirectContact ? (
                  <div className="space-y-2 text-xs text-slate-600 pb-2 border-b border-slate-100">
                    {phone && (
                      <a href={sanitizePhoneHref(phone) || '#contact'} className="flex items-center gap-2.5 hover:text-slate-900">
                        <Phone className="w-3.5 h-3.5 shrink-0" style={{ color: brandColor }} />
                        <span className="font-mono tabular-nums">{phone}</span>
                      </a>
                    )}
                    {email && (
                      <a href={sanitizeEmailHref(email) || '#contact'} className="flex items-center gap-2.5 hover:text-slate-900">
                        <Mail className="w-3.5 h-3.5 shrink-0" style={{ color: brandColor }} />
                        <span>{email}</span>
                      </a>
                    )}
                    {address && (
                      <div className="flex items-start gap-2.5">
                        <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: brandColor }} />
                        <span>{address}</span>
                      </div>
                    )}
                  </div>
                ) : !isPublicView ? (
                  <p className="text-xs text-slate-400">
                    Add your phone number, WhatsApp, email, or store address in Business Info to display direct contact options above.
                  </p>
                ) : null}

                {confirmedInquiry ? (
                  <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-bold text-slate-900">Message Sent to {businessName}</p>
                        <p className="text-slate-600">
                          Thank you, <strong>{confirmedInquiry.customerName}</strong>. Your inquiry ({confirmedInquiry.ticketNumber}) has been delivered to our team.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmedInquiry(null)}
                      className={`px-3 py-1.5 ${buttonRadiusClass} border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer`}
                    >
                      Send Another Inquiry
                    </button>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleSubmitCustomerInquiry(e)} className="space-y-2.5 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                          Your Name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={inquiryName}
                          onChange={(e) => setInquiryName(e.target.value)}
                          placeholder="Your full name"
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-xs focus:bg-white focus:ring-1 focus:ring-blue-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                          Mobile Number <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="tel"
                          value={inquiryContact}
                          onChange={(e) => setInquiryContact(e.target.value)}
                          placeholder="017XXXXXXXX"
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 font-mono text-xs focus:bg-white focus:ring-1 focus:ring-blue-500 outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                          Email (Optional)
                        </label>
                        <input
                          type="email"
                          value={inquiryEmail}
                          onChange={(e) => setInquiryEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-xs focus:bg-white focus:ring-1 focus:ring-blue-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                          Subject (Optional)
                        </label>
                        <input
                          type="text"
                          value={inquirySubject}
                          onChange={(e) => setInquirySubject(e.target.value)}
                          placeholder="Product question, pricing, bulk order..."
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-xs focus:bg-white focus:ring-1 focus:ring-blue-500 outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                        Message / Question <span className="text-rose-500">*</span>
                      </label>
                      <textarea
                        rows={3}
                        required
                        value={inquiryNote}
                        onChange={(e) => setInquiryNote(e.target.value)}
                        placeholder="Write your message or question for our team..."
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-xs focus:bg-white focus:ring-1 focus:ring-blue-500 outline-none"
                      />
                    </div>

                    {inquiryFormError && (
                      <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                        <span className="leading-relaxed">{inquiryFormError}</span>
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2 pt-0.5">
                      <button
                        type="submit"
                        disabled={isSubmittingInquiry}
                        className={`flex-1 py-2.5 px-4 ${buttonRadiusClass} text-white font-semibold text-xs shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer`}
                        style={{ backgroundColor: brandColor }}
                      >
                        {isSubmittingInquiry ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Sending Inquiry...</span>
                          </>
                        ) : (
                          <>
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Send Message</span>
                          </>
                        )}
                      </button>

                      {hasWhatsapp && (
                        <a
                          href={`https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
                            `Hello ${businessName}, I am contacting you from ${displayDomain}.\nName: ${
                              inquiryName || 'Visitor'
                            }\nPhone: ${inquiryContact || 'Not specified'}\nMessage: ${
                              inquiryNote || 'I would like to inquire about your offerings.'
                            }`
                          )}`}
                          target="_blank"
                          rel="noreferrer"
                          className={`py-2.5 px-3.5 ${buttonRadiusClass} border border-emerald-600 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5`}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                    </div>
                  </form>
                )}
              </div>

              {showMapCard && (
                <div
                  className="rounded-2xl border border-slate-200 overflow-hidden flex flex-col justify-between p-6 space-y-4 shadow-xs bg-white"
                >
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center text-white shadow-xs shrink-0"
                        style={{ backgroundColor: brandColor }}
                      >
                        <MapPin className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-sm font-bold text-slate-900 truncate">
                          {locConfig?.placeName || 'Store / Office Location'}
                        </h4>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {effectiveAddr || 'Visit us during regular business hours.'}
                        </p>
                      </div>
                    </div>
                    {dirUrl && (
                      <a
                        href={dirUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 ${buttonRadiusClass} text-white font-semibold text-xs shadow-xs hover:opacity-90 transition-opacity`}
                        style={{ backgroundColor: brandColor }}
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>{lang === 'bn' ? 'দিকনির্দেশনা পান' : 'Get Directions'}</span>
                      </a>
                    )}
                  </div>

                  {branchList.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-1.5 text-left">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Additional Branches ({branchList.length})
                      </p>
                      <div className="space-y-1">
                        {branchList.map((br) => (
                          <div key={br.id} className="text-xs text-slate-600 flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                            <span>
                              <strong className="text-slate-800">{br.name}:</strong>{' '}
                              {br.address || 'Branch Location'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        );
      }

      case 'location': {
        const locConfig = themeSettings.location;
        const effectiveAddr = (locConfig?.address || address || '').trim();
        const locShareUrl = (locConfig?.mapsShareUrl || '').trim();
        const hasCoords =
          typeof locConfig?.latitude === 'number' &&
          typeof locConfig?.longitude === 'number' &&
          Number.isFinite(locConfig.latitude) &&
          Number.isFinite(locConfig.longitude);
        const branchList = Array.isArray(locConfig?.branches) ? locConfig.branches : [];
        const hasLocationData = Boolean(
          effectiveAddr || locShareUrl || hasCoords || branchList.length > 0
        );
        if (!hasLocationData && isPublicView) return null;

        const dirUrl = buildGoogleMapsDirectionsUrl({
          address: effectiveAddr,
          mapsShareUrl: locShareUrl,
          resolvedMapUrl: locConfig?.resolvedMapUrl,
          businessName,
          placeName: locConfig?.placeName,
          latitude: locConfig?.latitude,
          longitude: locConfig?.longitude,
        });

        return (
          <section key={section.id} id="location" className={`py-12 px-4 sm:px-6 max-w-5xl mx-auto space-y-6 ${animRevealClass}`}>
            <div className="text-center space-y-1">
              <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                {section.title || 'Find Us'}
              </h3>
              {section.subtitle && <p className="text-xs text-slate-500">{section.subtitle}</p>}
            </div>

            {(effectiveAddr || locShareUrl || hasCoords || !isPublicView) && (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs space-y-4">
                {locConfig?.showMap !== false && (effectiveAddr || locShareUrl || hasCoords) ? (
                  <GoogleMapsPreview
                    variant="section"
                    location={locConfig}
                    address={effectiveAddr}
                    businessName={businessName}
                    placeName={locConfig?.placeName || businessName}
                    brandColor={brandColor}
                    buttonRadiusClass={buttonRadiusClass}
                    lang={lang}
                  />
                ) : (
                  <div className="flex flex-col md:flex-row items-center justify-between gap-4">
                    <div className="flex items-start gap-4 w-full md:w-auto">
                      <div
                        className="w-12 h-12 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-sm"
                        style={{ backgroundColor: brandColor }}
                      >
                        <MapPin className="w-6 h-6" />
                      </div>
                      <div className="space-y-1">
                        <h4 className="text-sm sm:text-base font-bold text-slate-900">
                          {locConfig?.placeName || businessName}
                        </h4>
                        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-md">
                          {effectiveAddr || 'Configure your physical address or Google Maps link in Location settings.'}
                        </p>
                        {phone && (
                          <p className="text-xs text-slate-500 font-mono">Contact: {phone}</p>
                        )}
                      </div>
                    </div>
                    {dirUrl && (
                      <a
                        href={dirUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`w-full md:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 ${buttonRadiusClass} text-white font-semibold text-xs shadow-sm hover:opacity-90 transition-opacity`}
                        style={{ backgroundColor: brandColor }}
                      >
                        <Navigation className="w-4 h-4" />
                        <span>{lang === 'bn' ? 'দিকনির্দেশনা পান' : 'Get Directions'}</span>
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            {branchList.length > 0 && (
              <div className="space-y-4 pt-2">
                <h4 className="text-base sm:text-lg font-bold text-center" style={{ color: textColor }}>
                  {lang === 'bn' ? 'আমাদের শাখাসমূহ' : 'Our Branch Locations'}
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {branchList.map((branch) => (
                    <div
                      key={branch.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
                    >
                      <GoogleMapsPreview
                        variant="card"
                        branch={branch}
                        location={{
                          ...locConfig,
                          showMap: locConfig?.showMap !== false && branch.showMap !== false,
                        }}
                        businessName={branch.name}
                        brandColor={brandColor}
                        buttonRadiusClass={buttonRadiusClass}
                        lang={lang}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        );
      }

      default: {
        const dynamicNode = renderBusinessSection(section);
        return dynamicNode ? <React.Fragment key={section.id}>{dynamicNode}</React.Fragment> : null;
      }
    }
  };

  return (
    <div
      className={`mx-auto text-slate-900 dark:text-slate-100 overflow-hidden transition-all duration-300 relative ${
        isDarkThemeBg ? 'dark ' : ''
      }${fontClass} ${
        isPublicView
          ? 'w-full min-h-screen rounded-none border-0 shadow-none'
          : viewMode === 'mobile'
          ? 'max-w-sm rounded-[36px] border-8 border-slate-900 shadow-2xl my-4'
          : 'w-full max-w-5xl rounded-2xl border border-slate-300 dark:border-slate-800 shadow-xl my-2'
      }`}
      style={{ backgroundColor }}
    >
      {animationsEnabled && (
        <style>{`
          ${smoothScroll ? 'html { scroll-behavior: smooth; }' : ''}
          @keyframes amsFadeUp {
            from { opacity: 0; transform: translateY(16px); }
            to { opacity: 1; transform: translateY(0); }
          }
          @keyframes amsFadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
          }
          @keyframes amsZoomIn {
            from { opacity: 0; transform: scale(0.96); }
            to { opacity: 1; transform: scale(1); }
          }
          .ams-anim-fade-up {
            animation: amsFadeUp ${
              animSpeed === 'fast' ? '0.3s' : animSpeed === 'relaxed' ? '0.75s' : '0.45s'
            } cubic-bezier(0.16, 1, 0.3, 1) forwards;
          }
          .ams-anim-fade-in {
            animation: amsFadeIn ${
              animSpeed === 'fast' ? '0.25s' : animSpeed === 'relaxed' ? '0.65s' : '0.4s'
            } ease-out forwards;
          }
          .ams-anim-zoom-in {
            animation: amsZoomIn ${
              animSpeed === 'fast' ? '0.3s' : animSpeed === 'relaxed' ? '0.7s' : '0.45s'
            } cubic-bezier(0.16, 1, 0.3, 1) forwards;
          }
          @media (prefers-reduced-motion: reduce) {
            .ams-anim-fade-up, .ams-anim-fade-in, .ams-anim-zoom-in {
              animation: none !important;
              opacity: 1 !important;
              transform: none !important;
            }
          }
        `}</style>
      )}
      {/* Browser Chrome Simulation Header */}
      {!isPublicView && (
        <div className="bg-slate-900 text-slate-300 px-4 py-2.5 flex items-center justify-between border-b border-slate-800 text-xs select-none">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-slate-800/80 text-[11px] font-mono text-slate-300 max-w-xs sm:max-w-md truncate">
            <Globe className="w-3 h-3 text-emerald-400 shrink-0" />
            <span className="text-emerald-400">https://</span>
            <span className="font-semibold text-white truncate">{displayDomain}</span>
          </div>

          <div className="text-[10px] text-slate-400 font-medium">
            {viewMode === 'mobile' ? 'Mobile' : 'Desktop'}
          </div>
        </div>
      )}

      {/* Grace Period Notification Banner */}
      {isGracePeriod && !isSuspended && (
        <div className="bg-amber-500 text-slate-950 px-4 py-2 text-xs font-semibold text-center flex items-center justify-center gap-2">
          <span>Subscription renewal is pending. Website remains live during the 7-day grace window.</span>
        </div>
      )}

      {/* Suspended Notice */}
      {isSuspended ? (
        <div className="p-12 text-center space-y-4 bg-slate-50 min-h-[400px] flex flex-col items-center justify-center">
          <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto">
            <Clock className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">Website Temporarily Paused</h2>
          <p className="text-xs text-slate-600 max-w-md">
            This business website ({displayDomain}) is currently inactive pending subscription renewal. Customer data and settings are safely preserved.
          </p>
          <div className="text-[11px] text-slate-400 font-mono">Hosted on GoAMAAS</div>
        </div>
      ) : (
        <div className="antialiased" style={{ color: textColor }}>
          {/* Top Navigation Bar */}
          <header
            onClick={
              !isPublicView && onSelectSection
                ? () => onSelectSection('business')
                : undefined
            }
            className={`border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs sticky top-0 z-20 ${
              !isPublicView && onSelectSection
                ? 'cursor-pointer hover:outline-2 hover:outline-dashed hover:outline-blue-500/60 hover:-outline-offset-2'
                : ''
            }`}
          >
            <div className="max-w-5xl mx-auto px-3 sm:px-6 py-3 sm:py-3.5 flex items-center justify-between gap-2 sm:gap-3">
              <a
                href={resolvedStoreHomeHref}
                onClick={(e) => {
                  if (!isPublicView && onSelectSection) {
                    e.preventDefault();
                    return;
                  }
                  returnToStoreHome(e);
                }}
                className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1"
              >
                {sanitizeImageUrl(site.logoUrl) && !brokenLogoImg ? (
                  <img
                    src={sanitizeImageUrl(site.logoUrl)}
                    alt={businessName}
                    referrerPolicy="no-referrer"
                    onError={() => setBrokenLogoImg(true)}
                    className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
                  />
                ) : (
                  <div
                    className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center text-white font-black text-sm shrink-0"
                    style={{ backgroundColor: brandColor }}
                  >
                    {businessName.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 truncate">
                  <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
                    {businessName}
                  </h1>
                  {(site.nicheLabel || site.niche) && (
                    <span className="text-[10px] text-slate-400 dark:text-slate-400 font-medium capitalize block truncate">
                      {site.nicheLabel || site.niche}
                    </span>
                  )}
                </div>
              </a>

              <nav
                aria-label="Storefront Navigation"
                className={`${
                  viewMode === 'mobile' ? 'hidden' : 'hidden md:flex'
                } items-center gap-5 text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0`}
              >
                <a
                  href={resolvedStoreHomeHref}
                  onClick={(e) => returnToStoreHome(e)}
                  className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors"
                >
                  {lang === 'bn' ? 'হোম' : 'Home'}
                </a>
                {primarySectionNavItem && (
                  <a
                    href={buildStoreAnchorHref(primarySectionNavItem.anchor)}
                    onClick={(e) => returnToStoreHome(e, primarySectionNavItem.anchor)}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors"
                  >
                    {primarySectionNavItem.label}
                  </a>
                )}
                {hasProductsSection && primarySectionNavItem?.anchor !== '#services' && (
                  <a
                    href={buildStoreAnchorHref('#services')}
                    onClick={(e) => returnToStoreHome(e, '#services')}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors"
                  >
                    {lang === 'bn' ? 'স্টোর' : 'Shop'}
                  </a>
                )}
                {hasBlogNav && (
                  <a
                    href={resolvedBlogHref}
                    data-testid="storefront-desktop-blog-link"
                    onClick={(e) => openBlogListing(e)}
                    className={`hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 whitespace-nowrap transition-colors ${
                      effectiveBlogMode !== 'home'
                        ? 'font-bold text-slate-900 dark:text-white underline'
                        : ''
                    }`}
                  >
                    {lang === 'bn' ? 'ব্লগ' : 'Blog'}
                  </a>
                )}
                {hasAboutSection && (
                  <a
                    href={buildStoreAnchorHref('#about')}
                    onClick={(e) => returnToStoreHome(e, '#about')}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors"
                  >
                    {lang === 'bn' ? 'আমাদের সম্পর্কে' : 'About'}
                  </a>
                )}
                {hasContactSection && (
                  <a
                    href={buildStoreAnchorHref('#contact')}
                    onClick={(e) => returnToStoreHome(e, '#contact')}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors"
                  >
                    {lang === 'bn' ? 'যোগাযোগ' : 'Contact'}
                  </a>
                )}
                {isPublicView && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsAccountMenuOpen(false);
                      setPortalTab('orders');
                      setPortalOrderQuery(null);
                      setIsPortalOpen(true);
                    }}
                    className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 cursor-pointer font-medium transition-colors"
                  >
                    {lang === 'bn' ? 'আমার অর্ডার' : 'My Orders'}
                  </button>
                )}
                {customLinks.slice(0, 1).map((link) => (
                  <a
                    key={link.id}
                    href={resolveCtaHref(link.url)}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4 transition-colors"
                  >
                    {link.label}
                  </a>
                ))}
              </nav>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {hasBlogNav && (
                  <a
                    href={resolvedBlogHref}
                    data-testid="storefront-mobile-header-blog-link"
                    onClick={(e) => openBlogListing(e)}
                    className={`${
                      viewMode === 'mobile' ? 'inline-flex' : 'md:hidden inline-flex'
                    } min-h-[36px] items-center px-2 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      effectiveBlogMode !== 'home'
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white underline underline-offset-4'
                        : 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
                    }`}
                  >
                    {lang === 'bn' ? 'ব্লগ' : 'Blog'}
                  </a>
                )}

                {isPublicView && (
                  <button
                    type="button"
                    onClick={toggleLang}
                    title={lang === 'en' ? 'বাংলায় দেখুন' : 'Switch to English'}
                    className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <Languages className="w-3.5 h-3.5" />
                    <span>{lang === 'en' ? 'BN' : 'EN'}</span>
                  </button>
                )}

                {hasOrderableStorefront && (
                  <button
                    type="button"
                    onClick={scrollToCheckout}
                    aria-label={lang === 'bn' ? `ব্যাগ (${totalCartItems})` : `Bag (${totalCartItems})`}
                    className={`min-h-[36px] inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 ${buttonRadiusClass} text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer`}
                    style={{ backgroundColor: brandColor }}
                  >
                    <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">{lang === 'bn' ? 'ব্যাগ' : 'Bag'}</span>
                    <span className="font-mono tabular-nums font-bold">
                      ({totalCartItems})
                    </span>
                  </button>
                )}

                {!hasOrderableStorefront &&
                  businessCapabilities.primaryModule === 'restaurant' &&
                  menuBagCount > 0 && (
                    <button
                      type="button"
                      onClick={scrollToKitchenOrder}
                      className={`min-h-[36px] inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 ${buttonRadiusClass} text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer`}
                      style={{ backgroundColor: brandColor }}
                    >
                      <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Order</span>
                      <span className="font-mono tabular-nums font-bold">({menuBagCount})</span>
                    </button>
                  )}

                {isPublicView && (
                  isCustomerAuthenticated ? (
                    <div className="relative shrink-0" ref={accountMenuRef}>
                      <button
                        type="button"
                        data-testid="storefront-account-menu-button"
                        aria-haspopup="menu"
                        aria-expanded={isAccountMenuOpen}
                        onClick={() => setIsAccountMenuOpen((prev) => !prev)}
                        className="min-h-[36px] inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
                      >
                        {sanitizeImageUrl(customerUser?.avatar) ? (
                          <img
                            src={sanitizeImageUrl(customerUser?.avatar)}
                            alt={customerUser?.name || ''}
                            referrerPolicy="no-referrer"
                            className="w-5 h-5 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <UserIcon className="w-3.5 h-3.5 shrink-0" style={{ color: brandColor }} />
                        )}
                        <span className="max-w-[54px] sm:max-w-[96px] truncate">
                          {customerUser?.name?.split(' ')[0] ||
                            (lang === 'bn' ? 'অ্যাকাউন্ট' : 'Account')}
                        </span>
                        <ChevronDown
                          className={`w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0 transition-transform ${
                            isAccountMenuOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {isAccountMenuOpen && (
                        <div
                          role="menu"
                          data-testid="storefront-account-menu"
                          className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1.5 z-40 text-left"
                        >
                          <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {customerUser?.name}
                            </p>
                            {customerUser?.email && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {customerUser.email}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAccountMenuOpen(false);
                              setPortalTab('orders');
                              setPortalOrderQuery(null);
                              setIsPortalOpen(true);
                            }}
                            className="w-full px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                          >
                            <Package className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                            <span>{lang === 'bn' ? 'আমার অর্ডার' : 'My Orders'}</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAccountMenuOpen(false);
                              setPortalTab('account');
                              setPortalOrderQuery(null);
                              setIsPortalOpen(true);
                            }}
                            className="w-full px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                          >
                            <UserIcon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                            <span>{lang === 'bn' ? 'আমার অ্যাকাউন্ট' : 'My Account'}</span>
                          </button>
                          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAccountMenuOpen(false);
                              setIsPortalOpen(false);
                              void onCustomerSignOut?.();
                            }}
                            className="w-full px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 flex items-center gap-2 cursor-pointer"
                          >
                            <LogOut className="w-3.5 h-3.5 shrink-0" />
                            <span>{lang === 'bn' ? 'সাইন আউট' : 'Sign Out'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid="storefront-signin-button"
                      onClick={() => {
                        setIsAccountMenuOpen(false);
                        setPortalTab('account');
                        setPortalOrderQuery(null);
                        setIsPortalOpen(true);
                      }}
                      className="min-h-[36px] inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
                    >
                      <UserIcon className="w-3.5 h-3.5 shrink-0" style={{ color: brandColor }} />
                      <span>{lang === 'bn' ? 'সাইন ইন' : 'Sign In'}</span>
                    </button>
                  )
                )}

                {!hasOrderableStorefront && hasWhatsapp ? (
                  <a
                    href={`https://wa.me/${whatsappDigits}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="WhatsApp"
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 ${buttonRadiusClass} text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 shrink-0`}
                    style={{ backgroundColor: brandColor }}
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">WhatsApp</span>
                  </a>
                ) : !hasOrderableStorefront && phone ? (
                  <a
                    href={sanitizePhoneHref(phone) || '#contact'}
                    aria-label="Call"
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 ${buttonRadiusClass} text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 shrink-0`}
                    style={{ backgroundColor: brandColor }}
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Call</span>
                  </a>
                ) : null}

                {isPublicView && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsAccountMenuOpen(false);
                      setMobileNavOpen((prev) => !prev);
                    }}
                    aria-label="Toggle Menu"
                    className="md:hidden min-h-[36px] p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                  >
                    {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
                  </button>
                )}
              </div>
            </div>

            {/* Compact Mobile Storefront Navigation Drawer */}
            {isPublicView && mobileNavOpen && (
              <div
                data-testid="storefront-mobile-menu"
                className="md:hidden border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 space-y-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {isCustomerAuthenticated ? (
                  <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {sanitizeImageUrl(customerUser?.avatar) ? (
                        <img
                          src={sanitizeImageUrl(customerUser?.avatar)}
                          alt={customerUser?.name || ''}
                          referrerPolicy="no-referrer"
                          className="w-7 h-7 rounded-full object-cover shrink-0"
                        />
                      ) : (
                        <div
                          className="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
                          style={{ backgroundColor: brandColor }}
                        >
                          {(customerUser?.name || 'C').charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {customerUser?.name}
                        </p>
                        {customerUser?.email && (
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {customerUser.email}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileNavOpen(false);
                        setIsPortalOpen(false);
                        void onCustomerSignOut?.();
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'সাইন আউট' : 'Sign Out'}</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="storefront-mobile-menu-signin"
                    onClick={() => {
                      setMobileNavOpen(false);
                      setPortalTab('account');
                      setPortalOrderQuery(null);
                      setIsPortalOpen(true);
                    }}
                    className="w-full min-h-[40px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <UserIcon className="w-4 h-4 shrink-0" />
                    <span>{lang === 'bn' ? 'সাইন ইন' : 'Sign In'}</span>
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={resolvedStoreHomeHref}
                    onClick={(e) => {
                      setMobileNavOpen(false);
                      returnToStoreHome(e);
                    }}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 transition-colors"
                  >
                    {lang === 'bn' ? 'হোম' : 'Home'}
                  </a>
                  {primarySectionNavItem && (
                    <a
                      href={buildStoreAnchorHref(primarySectionNavItem.anchor)}
                      onClick={(e) => {
                        setMobileNavOpen(false);
                        returnToStoreHome(e, primarySectionNavItem.anchor);
                      }}
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 transition-colors"
                    >
                      {primarySectionNavItem.label}
                    </a>
                  )}
                  {hasProductsSection && primarySectionNavItem?.anchor !== '#services' && (
                    <a
                      href={buildStoreAnchorHref('#services')}
                      onClick={(e) => {
                        setMobileNavOpen(false);
                        returnToStoreHome(e, '#services');
                      }}
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 transition-colors"
                    >
                      {lang === 'bn' ? 'স্টোর' : 'Shop'}
                    </a>
                  )}
                  {hasBlogNav && (
                    <a
                      href={resolvedBlogHref}
                      data-testid="storefront-mobile-menu-blog-link"
                      onClick={(e) => {
                        setMobileNavOpen(false);
                        openBlogListing(e);
                      }}
                      className={`px-3 py-2 rounded-lg transition-colors ${
                        effectiveBlogMode !== 'home'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-bold'
                          : 'bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100'
                      }`}
                    >
                      {lang === 'bn' ? 'ব্লগ' : 'Blog'}
                    </a>
                  )}
                  {hasAboutSection && (
                    <a
                      href={buildStoreAnchorHref('#about')}
                      onClick={(e) => {
                        setMobileNavOpen(false);
                        returnToStoreHome(e, '#about');
                      }}
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 transition-colors"
                    >
                      {lang === 'bn' ? 'আমাদের সম্পর্কে' : 'About'}
                    </a>
                  )}
                  {hasContactSection && (
                    <a
                      href={buildStoreAnchorHref('#contact')}
                      onClick={(e) => {
                        setMobileNavOpen(false);
                        returnToStoreHome(e, '#contact');
                      }}
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 transition-colors"
                    >
                      {lang === 'bn' ? 'যোগাযোগ' : 'Contact'}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      setPortalTab('orders');
                      setPortalOrderQuery(null);
                      setIsPortalOpen(true);
                    }}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 text-left inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Package className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span>{lang === 'bn' ? 'আমার অর্ডার' : 'My Orders'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      setPortalTab('account');
                      setPortalOrderQuery(null);
                      setIsPortalOpen(true);
                    }}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 text-left inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <UserIcon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span>
                      {isCustomerAuthenticated
                        ? lang === 'bn'
                          ? 'আমার অ্যাকাউন্ট'
                          : 'My Account'
                        : lang === 'bn'
                        ? 'গ্রাহক অ্যাকাউন্ট'
                        : 'Customer Account'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={toggleLang}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-100 text-left inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Languages className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'en' ? 'বাংলা ভাষা' : 'English'}</span>
                  </button>
                </div>
              </div>
            )}
          </header>

          {/* Dynamic Website Content: Public Blog Listing / Post Page OR Ordered Homepage Sections */}
          <main>
            {(effectiveBlogMode === 'listing' || effectiveBlogMode === 'post') &&
            !blogSubscriptionAccess.allowed ? (
              <section
                data-testid="storefront-blog-unavailable"
                className="py-16 px-4 sm:px-6 max-w-2xl mx-auto min-h-[60vh] flex items-center justify-center"
              >
                <div className="w-full p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 text-center space-y-4">
                  <BookOpen className="w-9 h-9 text-slate-400 mx-auto" />
                  <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    {lang === 'bn' ? 'ব্লগ অনুপলব্ধ' : 'Blog Currently Unavailable'}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {lang === 'bn'
                      ? 'এই ওয়েবসাইটের সাবস্ক্রিপশন সক্রিয় না থাকায় ব্লগ সেকশনটি এখন বন্ধ রয়েছে।'
                      : 'The storefront blog is unavailable while the website subscription is inactive.'}
                  </p>
                  <button
                    type="button"
                    onClick={(e) => returnToStoreHome(e)}
                    className={`px-5 py-2.5 ${buttonRadiusClass} text-white text-xs font-semibold cursor-pointer`}
                    style={{ backgroundColor: brandColor }}
                  >
                    {lang === 'bn' ? 'হোমপেজে ফিরুন' : 'Return to Storefront'}
                  </button>
                </div>
              </section>
            ) : effectiveBlogMode === 'listing' ? (
              <section className="py-10 sm:py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-8 min-h-[60vh]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={(e) => returnToStoreHome(e)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'স্টোরফ্রন্টে ফিরুন' : 'Back to Storefront'}</span>
                  </button>
                  <span className="text-xs font-mono text-slate-400">
                    {publishedBlogPosts.length} {publishedBlogPosts.length === 1 ? 'article' : 'articles'}
                  </span>
                </div>

                {sanitizeImageUrl(site.blogConfig?.coverImageUrl) && (
                  <div className="w-full h-52 sm:h-64 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800">
                    <img
                      src={sanitizeImageUrl(site.blogConfig?.coverImageUrl)}
                      alt={site.blogConfig?.title || `${businessName} Blog`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <span className="text-xs font-bold uppercase tracking-wider" style={{ color: brandColor }}>
                      {lang === 'bn' ? 'অফিসিয়াল ব্লগ' : 'Official Blog'}
                    </span>
                    <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight" style={{ color: textColor }}>
                      {site.blogConfig?.title || `${businessName} Blog`}
                    </h2>
                    {site.blogConfig?.description && (
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
                        {site.blogConfig.description}
                      </p>
                    )}
                  </div>

                  {blogCategories.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBlogCategoryFilter('all')}
                        className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                          blogCategoryFilter === 'all'
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        All
                      </button>
                      {blogCategories.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setBlogCategoryFilter(c)}
                          className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                            blogCategoryFilter === c
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {displayedBlogPosts.length === 0 ? (
                  <div className="p-12 rounded-2xl border border-slate-200 dark:border-slate-800 text-center space-y-3 bg-slate-50/70 dark:bg-slate-900/70">
                    <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {lang === 'bn' ? 'এখনো কোনো প্রকাশিত আর্টিকেল নেই' : 'No Published Articles Available'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Check back soon for new updates, stories, and announcements from {businessName}.
                    </p>
                    <button
                      type="button"
                      onClick={(e) => returnToStoreHome(e)}
                      className={`mt-2 px-4 py-2 ${buttonRadiusClass} text-white text-xs font-semibold cursor-pointer`}
                      style={{ backgroundColor: brandColor }}
                    >
                      {lang === 'bn' ? 'হোমপেজে যান' : 'Return to Home'}
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {displayedBlogPosts.map((post) => {
                      const safeCover = sanitizeImageUrl(post.coverImageUrl);
                      return (
                        <article
                          key={post.id}
                          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between"
                        >
                          <div>
                            {safeCover ? (
                              <div className="h-44 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <img
                                  src={safeCover}
                                  alt={post.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                                />
                              </div>
                            ) : (
                              <div className="h-32 w-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                                <BookOpen className="w-8 h-8 opacity-40" />
                              </div>
                            )}

                            <div className="p-5 space-y-2.5">
                              <div className="flex items-center justify-between text-[11px] text-slate-400">
                                {post.category && (
                                  <span className="font-semibold px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300">
                                    {post.category}
                                  </span>
                                )}
                                <span>
                                  {post.publishedAt ? new Date(post.publishedAt).toLocaleDateString() : ''}
                                </span>
                              </div>

                              <h3
                                onClick={() => openBlogPost(post)}
                                className="text-base font-bold text-slate-900 dark:text-white line-clamp-2 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                              >
                                {post.title}
                              </h3>

                              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                                {post.excerpt || post.content.replace(/[#*`_]/g, '').slice(0, 140)}...
                              </p>
                            </div>
                          </div>

                          <div className="p-5 pt-0">
                            <button
                              type="button"
                              onClick={() => openBlogPost(post)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
                              style={{ color: brandColor }}
                            >
                              <span>{lang === 'bn' ? 'সম্পূর্ণ পড়ুন' : 'Read Article'}</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            ) : effectiveBlogMode === 'post' ? (
              <article className="py-10 sm:py-14 px-4 sm:px-6 max-w-3xl mx-auto space-y-6 min-h-[60vh]">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <button
                    type="button"
                    onClick={(e) => openBlogListing(e)}
                    className="inline-flex items-center gap-1.5 font-semibold hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'সব আর্টিকেল' : 'All Blog Articles'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => returnToStoreHome(e)}
                    className="hover:text-slate-900 dark:hover:text-white underline underline-offset-4 cursor-pointer"
                  >
                    {businessName} Home
                  </button>
                </div>

                {!activeRoutedPost ? (
                  <div className="p-12 rounded-2xl border border-slate-200 dark:border-slate-800 text-center space-y-3 bg-slate-50/70 dark:bg-slate-900/70">
                    <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {lang === 'bn' ? 'আর্টিকেলটি পাওয়া যায়নি' : 'Article Not Found'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      This article may have been unpublished, moved, or is currently unavailable.
                    </p>
                    <div className="pt-2 flex items-center justify-center gap-3">
                      {publishedBlogPosts.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => openBlogListing(e)}
                          className={`px-4 py-2 ${buttonRadiusClass} text-white text-xs font-semibold cursor-pointer`}
                          style={{ backgroundColor: brandColor }}
                        >
                          Browse All Articles
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => returnToStoreHome(e)}
                        className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        Back to Storefront
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-6">
                    <div className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-5">
                      {activeRoutedPost.category && (
                        <span
                          className="inline-block text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                        >
                          {activeRoutedPost.category}
                        </span>
                      )}
                      <h2
                        className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight text-balance"
                        style={{ color: textColor }}
                      >
                        {activeRoutedPost.title}
                      </h2>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                        {activeRoutedPost.authorName && (
                          <span>
                            By <strong className="text-slate-800 dark:text-slate-200">{activeRoutedPost.authorName}</strong>
                          </span>
                        )}
                        {activeRoutedPost.publishedAt && (
                          <span>· {new Date(activeRoutedPost.publishedAt).toLocaleDateString()}</span>
                        )}
                      </div>
                    </div>

                    {sanitizeImageUrl(activeRoutedPost.coverImageUrl) && (
                      <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 max-h-96">
                        <img
                          src={sanitizeImageUrl(activeRoutedPost.coverImageUrl)}
                          alt={activeRoutedPost.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}

                    {activeRoutedPost.excerpt && (
                      <p
                        className="text-sm sm:text-base font-medium text-slate-700 dark:text-slate-200 italic border-l-4 pl-4 py-1"
                        style={{ borderColor: brandColor }}
                      >
                        {activeRoutedPost.excerpt}
                      </p>
                    )}

                    <div className="text-sm sm:text-base text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {activeRoutedPost.content}
                    </div>

                    {publishedBlogPosts.filter((p) => p.id !== activeRoutedPost.id).length > 0 && (
                      <div className="pt-8 border-t border-slate-200 dark:border-slate-800 space-y-4">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          {lang === 'bn' ? 'আরও পড়ুন' : 'More Published Articles'}
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {publishedBlogPosts
                            .filter((p) => p.id !== activeRoutedPost.id)
                            .slice(0, 2)
                            .map((rel) => (
                              <button
                                key={rel.id}
                                type="button"
                                onClick={() => openBlogPost(rel)}
                                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-white dark:hover:bg-slate-800 text-left space-y-1.5 transition-colors cursor-pointer"
                              >
                                {rel.category && (
                                  <span className="text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">
                                    {rel.category}
                                  </span>
                                )}
                                <div className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2">
                                  {rel.title}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {rel.publishedAt ? new Date(rel.publishedAt).toLocaleDateString() : ''}
                                </div>
                              </button>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            ) : (
              activeSections.map((sec) => {
                const rendered = renderSection(sec);
                if (!rendered) return null;
                if (isPublicView || !onSelectSection) return rendered;
                const targetMap: Record<WebsiteSectionConfig['type'], WebsitePreviewEditorSectionTarget> = {
                  hero: 'hero',
                  banner: 'banner',
                  products: 'products',
                  menu: 'sections',
                  reservations: 'sections',
                  services: 'sections',
                  staff: 'sections',
                  courses: 'sections',
                  batches: 'sections',
                  properties: 'sections',
                  agents: 'sections',
                  rooms: 'sections',
                  doctors: 'sections',
                  projects: 'sections',
                  vehicles: 'sections',
                  booking_form: 'sections',
                  custom_section: 'sections',
                  blog: 'blog',
                  contact: 'location',
                  location: 'location',
                  about: 'sections',
                  highlights: 'sections',
                  testimonials: 'sections',
                  faq: 'sections',
                };
                return (
                  <div
                    key={`editor-wrap-${sec.id}`}
                    onClick={() => onSelectSection(targetMap[sec.type])}
                    className="relative group/sec cursor-pointer hover:outline-2 hover:outline-dashed hover:outline-blue-500/60 hover:-outline-offset-2 transition-all"
                    title="Click to customize this section"
                  >
                    {rendered}
                  </div>
                );
              })
            )}
          </main>

          {/* Product Details Modal */}
          {detailProduct && (
            <div
              className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
              onClick={() => setDetailProduct(null)}
            >
              <div
                className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden text-slate-900"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
                  <div className="text-xs text-slate-500 font-medium truncate">
                    {getProductCategoryDisplayLabel(detailProduct, categoriesList, {
                      includeInactive: false,
                      fallbackLabel: businessName,
                    }) || businessName}
                    {detailProduct.sku ? ` · ${detailProduct.sku}` : ''}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailProduct(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {sanitizeImageUrl(detailProduct.imageUrl) && (
                  <div className="w-full aspect-[16/10] bg-slate-100 border-b border-slate-100 overflow-hidden">
                    <img
                      src={sanitizeImageUrl(detailProduct.imageUrl)}
                      alt={detailProduct.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-lg font-extrabold text-slate-900 leading-snug">
                      {detailProduct.name}
                    </h3>
                    <div className="text-right shrink-0">
                      <span
                        className="text-base font-extrabold font-mono tabular-nums block"
                        style={{ color: brandColor }}
                      >
                        {formatProductPrice(detailProduct)}
                      </span>
                      {parseItemOriginalPrice(
                        detailProduct,
                        parseItemNumericPrice(detailProduct)
                      ) !== undefined && (
                        <span className="text-xs font-mono tabular-nums text-slate-400 line-through">
                          ৳
                          {parseItemOriginalPrice(
                            detailProduct,
                            parseItemNumericPrice(detailProduct)
                          )?.toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>

                  {detailProduct.description && (
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                      {detailProduct.description}
                    </p>
                  )}

                  {(() => {
                    const pid = (detailProduct.productId || detailProduct.id || '').trim();
                    const avail =
                      typeof detailProduct.stock === 'number'
                        ? Math.max(0, Math.trunc(detailProduct.stock))
                        : undefined;
                    const out =
                      detailProduct.inStock === false || (avail !== undefined && avail <= 0);
                    const canOrder = isPublicView ? PRODUCT_UUID_REGEX.test(pid) : Boolean(pid);
                    if (!canOrder) return null;

                    return (
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                        <span
                          className={`text-xs font-semibold ${
                            out ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {out
                            ? 'Out of Stock'
                            : avail !== undefined
                            ? `In Stock (${avail} available)`
                            : 'Available'}
                        </span>
                        <button
                          type="button"
                          disabled={out}
                          onClick={() => {
                            handleAddItemToOrder(detailProduct, 1, true);
                            setDetailProduct(null);
                          }}
                          className={`min-h-[40px] px-5 py-2 ${buttonRadiusClass} text-white text-xs font-semibold shadow-xs hover:opacity-90 disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5`}
                          style={{ backgroundColor: brandColor }}
                        >
                          <ShoppingBag className="w-3.5 h-3.5" />
                          <span>{out ? 'Unavailable' : 'Add & Proceed to Order'}</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}

          {/* Footer — Strictly renders only configured business info, socials, and custom links */}
          <footer className="bg-slate-900 text-slate-400 py-8 px-4 sm:px-6 text-xs border-t border-slate-800">
            <div className="max-w-5xl mx-auto space-y-6">
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                <div className="space-y-1.5 text-left">
                  <div className="flex items-center gap-2.5">
                    {sanitizeImageUrl(site.logoUrl) && !brokenLogoImg && (
                      <img
                        src={sanitizeImageUrl(site.logoUrl)}
                        alt={businessName}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded-lg object-contain bg-white p-0.5"
                      />
                    )}
                    <span className="font-bold text-sm text-white">{businessName}</span>
                  </div>
                  {(themeSettings.location?.address || address) && (
                    <p className="text-[11px] text-slate-400 max-w-sm">
                      {themeSettings.location?.address || address}
                    </p>
                  )}
                  {(phone || email) && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 pt-0.5">
                      {phone && (
                        <a href={sanitizePhoneHref(phone) || '#contact'} className="hover:text-white font-mono tabular-nums">
                          {phone}
                        </a>
                      )}
                      {phone && email && <span aria-hidden="true">·</span>}
                      {email && (
                        <a href={sanitizeEmailHref(email) || '#contact'} className="hover:text-white">
                          {email}
                        </a>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-col items-start md:items-end gap-3">
                  {isPublicView && (
                    <div className="flex flex-wrap items-center gap-4 text-[11px]">
                      {hasBlogNav && (
                        <a
                          href={resolvedBlogHref}
                          data-testid="storefront-footer-blog-link"
                          onClick={(e) => openBlogListing(e)}
                          className="text-slate-300 hover:text-white hover:underline underline-offset-4"
                        >
                          {lang === 'bn' ? 'ব্লগ' : 'Blog'}
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPortalTab('orders');
                          setPortalOrderQuery(null);
                          setIsPortalOpen(true);
                        }}
                        className="text-slate-300 hover:text-white hover:underline underline-offset-4 cursor-pointer"
                      >
                        {lang === 'bn' ? 'আমার অর্ডার' : 'My Orders'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPortalTab('account');
                          setPortalOrderQuery(null);
                          setIsPortalOpen(true);
                        }}
                        className="text-slate-300 hover:text-white hover:underline underline-offset-4 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <UserIcon className="w-3 h-3" />
                        <span>
                          {isCustomerAuthenticated
                            ? lang === 'bn'
                              ? 'আমার অ্যাকাউন্ট'
                              : 'My Account'
                            : lang === 'bn'
                            ? 'সাইন ইন'
                            : 'Sign In'}
                        </span>
                      </button>
                    </div>
                  )}

                  {customLinks.length > 0 && (
                    <div className="flex flex-wrap items-center gap-4 text-[11px]">
                      {customLinks.map((link) => (
                        <a
                          key={link.id}
                          href={resolveCtaHref(link.url)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-300 hover:text-white hover:underline underline-offset-4"
                        >
                          {link.label}
                        </a>
                      ))}
                    </div>
                  )}

                  {hasAnySocial && (
                    <div className="flex items-center gap-3.5">
                      {socialLinks.facebook?.trim() && (
                        <a
                          href={resolveCtaHref(socialLinks.facebook)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-white transition-colors"
                          title="Facebook"
                        >
                          <Facebook className="w-4 h-4" />
                        </a>
                      )}
                      {socialLinks.instagram?.trim() && (
                        <a
                          href={resolveCtaHref(socialLinks.instagram)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-white transition-colors"
                          title="Instagram"
                        >
                          <Instagram className="w-4 h-4" />
                        </a>
                      )}
                      {socialLinks.twitter?.trim() && (
                        <a
                          href={resolveCtaHref(socialLinks.twitter)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-white transition-colors"
                          title="Twitter / X"
                        >
                          <Twitter className="w-4 h-4" />
                        </a>
                      )}
                      {socialLinks.linkedin?.trim() && (
                        <a
                          href={resolveCtaHref(socialLinks.linkedin)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-white transition-colors"
                          title="LinkedIn"
                        >
                          <Linkedin className="w-4 h-4" />
                        </a>
                      )}
                      {socialLinks.youtube?.trim() && (
                        <a
                          href={resolveCtaHref(socialLinks.youtube)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-white transition-colors"
                          title="YouTube"
                        >
                          <Youtube className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>
                  © {new Date().getFullYear()} {businessName}. All rights reserved.
                </span>
                <span className="font-mono text-[10px]">
                  Hosted on GoAMAAS · {fullDomainUrl}
                </span>
              </div>
            </div>
          </footer>

          {/* Floating WhatsApp Button on Public View ONLY when WhatsApp/Phone is configured */}
          {isPublicView && hasWhatsapp && (
            <a
              href={`https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
                `Hello ${businessName}, I am browsing your online store at ${displayDomain}!`
              )}`}
              target="_blank"
              rel="noreferrer"
              className="fixed bottom-5 right-5 z-40 px-4 py-2.5 rounded-full text-white font-bold text-xs shadow-2xl flex items-center gap-2 hover:scale-105 transition-transform"
              style={{ backgroundColor: '#25D366' }}
            >
              <MessageSquare className="w-4 h-4 fill-white" />
              <span>Chat with Us</span>
            </a>
          )}
          {/* Customer Portal Modal (Sign-in, Orders, Live Tracking, Saved Addresses) */}
          {isPublicView && (
            <CustomerPortalModal
              isOpen={isPortalOpen}
              initialTab={portalTab}
              initialOrderQuery={portalOrderQuery}
              initialProfile={customerProfile}
              site={site}
              subdomain={subdomain}
              user={isCustomerAuthenticated ? customerUser : null}
              accessToken={customerAccessToken}
              lang={lang}
              onClose={() => setIsPortalOpen(false)}
              onGoogleSignIn={async () => {
                await onCustomerGoogleSignIn?.(portalTab);
              }}
              onSignOut={async () => {
                await onCustomerSignOut?.();
                setIsPortalOpen(false);
              }}
              onProfileSynced={setCustomerProfile}
              onOpenInvoice={(ord) => setInvoiceOrder(ord)}
              onStartBusiness={onStartCustomerBusiness}
            />
          )}

          {/* Direct Order Tracker Modal (after instant checkout confirmation) */}
          {trackingOrderModal && (
            <div
              className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
              onClick={() => setTrackingOrderModal(null)}
            >
              <div
                className="w-full max-w-2xl bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                  <span className="text-xs font-extrabold text-slate-900">
                    {lang === 'bn' ? 'অর্ডার ট্র্যাকিং' : 'Order Status Tracker'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTrackingOrderModal(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-5 overflow-y-auto">
                  <CustomerOrderTracker
                    order={trackingOrderModal}
                    subdomain={subdomain}
                    accessToken={customerAccessToken}
                    site={site}
                    lang={lang}
                    onOrderRefreshed={setTrackingOrderModal}
                    onOpenInvoice={(ord) => setInvoiceOrder(ord)}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Merchant-Branded A4 Order Invoice Portal */}
          {invoiceOrder && (
            <MerchantOrderInvoice
              order={invoiceOrder}
              site={site}
              lang={lang}
              onClose={() => setInvoiceOrder(null)}
            />
          )}

          {/* Public Storefront Blog Post Reader Modal */}
          {readingBlogPost && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
              onClick={() => setReadingBlogPost(null)}
            >
              <div
                className="w-full max-w-2xl bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                  <span className="text-xs font-bold uppercase tracking-wider text-blue-600">
                    {readingBlogPost.category || 'Article'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReadingBlogPost(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="p-6 sm:p-8 overflow-y-auto space-y-5">
                  <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-950 leading-tight">
                    {readingBlogPost.title}
                  </h1>
                  <div className="flex items-center gap-3 text-xs text-slate-500 pb-3 border-b border-slate-100">
                    {readingBlogPost.authorName && (
                      <span>By <strong className="text-slate-800">{readingBlogPost.authorName}</strong></span>
                    )}
                    {readingBlogPost.publishedAt && (
                      <span>• {new Date(readingBlogPost.publishedAt).toLocaleDateString()}</span>
                    )}
                  </div>
                  {sanitizeImageUrl(readingBlogPost.coverImageUrl) && (
                    <div className="rounded-xl overflow-hidden bg-slate-100 max-h-72">
                      <img
                        src={sanitizeImageUrl(readingBlogPost.coverImageUrl)}
                        alt={readingBlogPost.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  {readingBlogPost.excerpt && (
                    <p className="text-sm font-medium text-slate-700 italic border-l-4 border-blue-500 pl-3 py-1">
                      {readingBlogPost.excerpt}
                    </p>
                  )}
                  <div className="text-xs sm:text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {readingBlogPost.content}
                  </div>
                </div>
                <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
                  <div className="text-xs text-slate-500">
                    Published on {displayDomain}
                  </div>
                  <button
                    type="button"
                    onClick={() => setReadingBlogPost(null)}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                  >
                    {lang === 'bn' ? 'বন্ধ করুন' : 'Back to Store'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
