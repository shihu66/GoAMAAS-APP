import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  SubscribedWebsite,
  BusinessNiche,
  Product,
  PaymentRequest,
  WebsiteSectionConfig,
  WebsiteSectionType,
  WebsiteSectionItem,
  WebsiteThemeSettings,
  WebsiteCustomLink,
  WebsiteProductItem,
  WebsiteBlogConfig,
  WebsiteBranchLocation,
  BusinessAddonId,
  PublicBusinessWorkspaceConfig,
} from '../../types';
import {
  BUSINESS_CAPABILITY_REGISTRY,
  buildRecommendedSectionsForNiche,
  createDefaultBusinessWorkspace,
  normalizeBusinessNiche,
  resolveBusinessCapabilities,
  sanitizePublicBusinessWorkspace,
} from '../../data/businessCapabilities';
import { WebsitePreviewRenderer } from '../../components/website/WebsitePreviewRenderer';
import { GoogleMapsPreview } from '../../components/website/GoogleMapsPreview';
import { TemplateSelectorModal } from '../../components/website/TemplateSelectorModal';
import { CuratedWebsiteTemplate } from '../../data/websiteTemplates';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { ManualPaymentModal } from '../../components/payment/ManualPaymentModal';
import { PaymentReceiptModal } from '../../components/payment/PaymentReceiptModal';
import { CATEGORY_SPECS, THEME_PALETTES } from '../../data/websiteBuilderConfig';
import {
  buildWebsiteProductItemFromProduct,
  buildGoogleMapsDirectionsUrl,
  validateAndNormalizeGoogleMapsUrl,
} from '../../lib/storefrontSync';
import {
  resolveGoogleMapsShortUrl,
  sanitizeWebsiteLocationSettings,
} from '../../lib/googleMapsEmbed';
import { sanitizeImageUrl } from '../../lib/security';
import {
  Globe,
  CreditCard,
  ExternalLink,
  Copy,
  AlertTriangle,
  Clock,
  Sparkles,
  Plus,
  Send,
  ShieldCheck,
  Smartphone,
  Monitor,
  HardDrive,
  Activity,
  Layers,
  MessageSquare,
  FileText,
  Loader2,
  Palette,
  ShoppingBag,
  Trash2,
  ArrowUp,
  ArrowDown,
  Image as ImageIcon,
  Ban,
  Building,
  Eye,
  EyeOff,
  Save,
  Upload,
  ChevronDown,
  ChevronUp,
  Link2,
  RotateCcw,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Receipt,
  Megaphone,
  MapPin,
  Navigation,
  Sliders,
  Star,
  BookOpen,
  Check,
} from 'lucide-react';
import {
  formatSubscriptionDateDisplay,
  getPublicWebsiteHref,
  isWebsiteSubscriptionExpired,
  isWebsiteTrulyLive,
  resolveClientWebsiteLifecycleState,
} from '../../lib/paymentWorkflow';

function createInitialSections(site: SubscribedWebsite, draft?: SubscribedWebsite['draftConfig']): WebsiteSectionConfig[] {
  const sourceSections = draft?.sections ?? site.sections;
  if (Array.isArray(sourceSections) && sourceSections.length > 0) {
    return sourceSections
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((s, idx) => ({
        ...s,
        order: idx,
        items: s.items ? s.items.map((it) => ({ ...it })) : undefined,
      }));
  }

  const headline = draft?.headline ?? site.headline ?? 'Quality Products & Attentive Service';
  const subheadline =
    draft?.subheadline ??
    site.subheadline ??
    'Explore our featured offerings and reach out directly to place your order.';
  const aboutText = draft?.aboutText ?? site.aboutText ?? '';
  const bannerTitle = draft?.bannerTitle ?? site.bannerTitle ?? '';
  const bannerImageUrl = draft?.bannerImageUrl ?? site.bannerImageUrl ?? '';

  return [
    {
      id: 'sec-hero',
      type: 'hero',
      title: headline,
      subtitle: subheadline,
      enabled: true,
      order: 0,
    },
    {
      id: 'sec-banner',
      type: 'banner',
      title: bannerTitle || 'Special Announcement',
      subtitle: draft?.bannerSubtitle ?? site.bannerSubtitle ?? '',
      imageUrl: bannerImageUrl || undefined,
      ctaText: draft?.bannerCtaText ?? site.bannerCtaText ?? 'Learn More',
      ctaLink: draft?.bannerCtaLink ?? site.bannerCtaLink ?? '#services',
      enabled: Boolean(bannerTitle || bannerImageUrl),
      order: 1,
    },
    {
      id: 'sec-about',
      type: 'about',
      title: 'About Our Business',
      content: aboutText,
      enabled: Boolean(aboutText.trim()),
      order: 2,
    },
    {
      id: 'sec-products',
      type: 'products',
      title: 'Featured Products & Offerings',
      subtitle: 'Select any item below to inquire or order directly.',
      enabled: true,
      order: 3,
    },
    {
      id: 'sec-contact',
      type: 'contact',
      title: 'Get in Touch',
      subtitle: 'Reach out directly for pricing, availability, or support.',
      enabled: true,
      order: 4,
    },
  ];
}

const SECTION_TYPE_LABELS: Record<WebsiteSectionType, string> = {
  hero: 'Hero Header',
  banner: 'Promotional Banner',
  about: 'About Story',
  highlights: 'Key Highlights',
  products: 'Product Showcase',
  menu: 'Menu & Dishes',
  reservations: 'Table Reservations',
  services: 'Services & Packages',
  staff: 'Staff & Team Roster',
  courses: 'Courses & Programs',
  batches: 'Batch Schedules',
  properties: 'Property Listings',
  agents: 'Property Advisors',
  rooms: 'Rooms & Suites',
  doctors: 'Doctors & Chamber Hours',
  projects: 'Portfolio Projects',
  vehicles: 'Supported Vehicles & Diagnostics',
  booking_form: 'Online Booking & Request Form',
  custom_section: 'Custom Showcase Block',
  blog: 'Blog & Articles',
  testimonials: 'Customer Testimonials',
  faq: 'FAQ Accordion',
  contact: 'Contact & Details',
  location: 'Find Us (Google Maps)',
};

const MODULE_ADDON_OPTIONS: Array<{ id: BusinessAddonId; label: string; desc: string }> = [
  { id: 'blog', label: 'Blog & Articles', desc: 'Publish articles and guides on your storefront.' },
  { id: 'online_store', label: 'Online Store & Cart', desc: 'Add physical products, shopping bag, and checkout.' },
  { id: 'appointments', label: 'Appointments & Booking Form', desc: 'Collect scheduled appointment or booking requests.' },
  { id: 'custom_builder', label: 'Custom Fields & Sections', desc: 'Add custom blocks and tailored intake fields.' },
];

export const SubscribedWebsitePage: React.FC = () => {
  const navigate = useNavigate();
  const {
    activeStore,
    subscribedWebsites,
    isWebsitesLoading,
    websiteSubscriptionPlan,
    products,
    updateProduct,
    updateSubscribedWebsite,
    saveWebsiteDraft,
    publishWebsiteUpdates,
    uploadWebsiteAsset,
    removeWebsiteAsset,
    requestWebsiteContentUpdate,
    showToast,
    publishWebsite,
    unpublishWebsite,
    cancelWebsiteSubscription,
    paymentGatewayConfigs,
    paymentRequests,
    isPaymentsLoading,
    refreshPaymentRequests,
    refreshSubscribedWebsites,
    blogPosts,
    refreshBlogPosts,
  } = useApp();

  const { t, lang } = useLanguage();
  const [searchParams] = useSearchParams();
  const [selectedWebsiteId, setSelectedWebsiteId] = useState<string>('');

  const activeWebsite: SubscribedWebsite | undefined =
    subscribedWebsites.find((s) => s.id === selectedWebsiteId) ||
    subscribedWebsites.find((s) => s.storeId === activeStore?.id) ||
    subscribedWebsites[0];

  // Visual Editor Tab State (Structured Studio Panels)
  const [editorTab, setEditorTab] = useState<
    'business' | 'hero' | 'banner' | 'sections' | 'products' | 'blog' | 'location' | 'animations' | 'publish'
  >(() => {
    const param = searchParams.get('tab');
    if (param === 'design' || param === 'business') return 'business';
    if (param === 'hero') return 'hero';
    if (param === 'banner') return 'banner';
    if (param === 'sections') return 'sections';
    if (param === 'products') return 'products';
    if (param === 'blog') return 'blog';
    if (param === 'settings' || param === 'location') return 'location';
    if (param === 'animations') return 'animations';
    if (param === 'publish') return 'publish';
    return 'business';
  });
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);

  // Saving / Uploading / Action States
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);
  const [isResolvingMapUrl, setIsResolvingMapUrl] = useState(false);
  const [resolvingBranchId, setResolvingBranchId] = useState<string | null>(null);
  const [mapResolveNotice, setMapResolveNotice] = useState<string | null>(null);
  const [editTemplateId, setEditTemplateId] = useState<string>('minimal-clean');
  const [editTemplateName, setEditTemplateName] = useState<string>('Minimal Daylight');

  // Protect against accidental tab close with unsaved edits
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Dialogs & Modals
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isUnpublishDialogOpen, setIsUnpublishDialogOpen] = useState(false);
  const [isCancelSubDialogOpen, setIsCancelSubDialogOpen] = useState(false);
  const [receiptTargetRequest, setReceiptTargetRequest] = useState<PaymentRequest | null>(null);

  // Editable Website State (Hydrated from activeWebsite + draftConfig)
  const [editBusinessName, setEditBusinessName] = useState('');
  const [editLogoUrl, setEditLogoUrl] = useState('');
  const [editHeroImageUrl, setEditHeroImageUrl] = useState('');
  const [editHeadline, setEditHeadline] = useState('');
  const [editSubheadline, setEditSubheadline] = useState('');
  const [editHeroCtaText, setEditHeroCtaText] = useState('');
  const [editHeroCtaLink, setEditHeroCtaLink] = useState('');
  const [editSecondaryCtaText, setEditSecondaryCtaText] = useState('');
  const [editSecondaryCtaLink, setEditSecondaryCtaLink] = useState('');

  const [editBannerImageUrl, setEditBannerImageUrl] = useState('');
  const [editBannerTitle, setEditBannerTitle] = useState('');
  const [editBannerSubtitle, setEditBannerSubtitle] = useState('');
  const [editBannerCtaText, setEditBannerCtaText] = useState('');
  const [editBannerCtaLink, setEditBannerCtaLink] = useState('');

  const [editAbout, setEditAbout] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editCustomDomain, setEditCustomDomain] = useState('');

  const [editSocialFacebook, setEditSocialFacebook] = useState('');
  const [editSocialInstagram, setEditSocialInstagram] = useState('');
  const [editSocialTwitter, setEditSocialTwitter] = useState('');
  const [editSocialLinkedin, setEditSocialLinkedin] = useState('');
  const [editSocialYoutube, setEditSocialYoutube] = useState('');
  const [editCustomLinks, setEditCustomLinks] = useState<WebsiteCustomLink[]>([]);

  const [editNiche, setEditNiche] = useState<BusinessNiche>('ecommerce');
  const [editBrandColor, setEditBrandColor] = useState('#2563EB');
  const [editThemeSettings, setEditThemeSettings] = useState<WebsiteThemeSettings>({
    primaryColor: '#2563EB',
    backgroundColor: '#FFFFFF',
    surfaceColor: '#F8FAFC',
    textColor: '#0F172A',
    fontStyle: 'modern',
    buttonStyle: 'rounded',
    heroLayout: 'split',
  });

  const [editSections, setEditSections] = useState<WebsiteSectionConfig[]>([]);
  const [editLegacyItems, setEditLegacyItems] = useState<WebsiteProductItem[]>([]);
  const [editBlogConfig, setEditBlogConfig] = useState<WebsiteBlogConfig>({
    enabled: true,
    title: '',
    description: '',
    coverImageUrl: '',
  });
  const [editBusinessWorkspace, setEditBusinessWorkspace] = useState<PublicBusinessWorkspaceConfig>(() =>
    createDefaultBusinessWorkspace('ecommerce')
  );
  const [updateRequestText, setUpdateRequestText] = useState('');

  // Hydrate editor from activeWebsite (preferring staged draftConfig when hasUnpublishedDraft is true)
  const hydrateEditorFromWebsite = (site: SubscribedWebsite, useDraft = true) => {
    const draft = useDraft && site.hasUnpublishedDraft ? site.draftConfig : undefined;

    setEditBusinessName(draft?.businessName ?? site.businessName ?? '');
    setEditLogoUrl(draft?.logoUrl ?? site.logoUrl ?? '');
    setEditHeroImageUrl(draft?.heroImageUrl ?? site.heroImageUrl ?? '');
    setEditHeadline(draft?.headline ?? site.headline ?? '');
    setEditSubheadline(draft?.subheadline ?? site.subheadline ?? '');
    setEditHeroCtaText(draft?.heroCtaText ?? site.heroCtaText ?? '');
    setEditHeroCtaLink(draft?.heroCtaLink ?? site.heroCtaLink ?? '');
    setEditSecondaryCtaText(draft?.secondaryCtaText ?? site.secondaryCtaText ?? '');
    setEditSecondaryCtaLink(draft?.secondaryCtaLink ?? site.secondaryCtaLink ?? '');

    setEditBannerImageUrl(draft?.bannerImageUrl ?? site.bannerImageUrl ?? '');
    setEditBannerTitle(draft?.bannerTitle ?? site.bannerTitle ?? '');
    setEditBannerSubtitle(draft?.bannerSubtitle ?? site.bannerSubtitle ?? '');
    setEditBannerCtaText(draft?.bannerCtaText ?? site.bannerCtaText ?? '');
    setEditBannerCtaLink(draft?.bannerCtaLink ?? site.bannerCtaLink ?? '');

    setEditAbout(draft?.aboutText ?? site.aboutText ?? '');
    setEditPhone(draft?.phone ?? site.phone ?? '');
    setEditEmail(draft?.email ?? site.email ?? '');
    setEditWhatsapp(draft?.whatsappNumber ?? site.whatsappNumber ?? '');
    setEditAddress(draft?.address ?? site.address ?? '');
    setEditCustomDomain(draft?.customDomain ?? site.customDomain ?? '');

    const socials = draft?.socialLinks ?? site.socialLinks ?? {};
    setEditSocialFacebook(socials.facebook || '');
    setEditSocialInstagram(socials.instagram || '');
    setEditSocialTwitter(socials.twitter || '');
    setEditSocialLinkedin(socials.linkedin || '');
    setEditSocialYoutube(socials.youtube || '');

    setEditCustomLinks(
      (draft?.customLinks ?? site.customLinks ?? []).map((l) => ({ ...l }))
    );

    setEditNiche(site.niche || 'ecommerce');
    setEditTemplateId(draft?.templateId ?? site.templateId ?? 'minimal-clean');
    setEditTemplateName(draft?.templateName ?? site.templateName ?? 'Minimal Daylight');
    const primary =
      draft?.themeSettings?.primaryColor ??
      draft?.brandColor ??
      site.themeSettings?.primaryColor ??
      site.brandColor ??
      '#2563EB';
    setEditBrandColor(primary);

    const srcTheme = draft?.themeSettings ?? site.themeSettings ?? {};
    setEditThemeSettings({
      primaryColor: primary,
      backgroundColor: srcTheme.backgroundColor || '#FFFFFF',
      surfaceColor: srcTheme.surfaceColor || '#F8FAFC',
      textColor: srcTheme.textColor || '#0F172A',
      fontStyle: srcTheme.fontStyle || 'modern',
      buttonStyle: srcTheme.buttonStyle || 'rounded',
      heroLayout: srcTheme.heroLayout || (site.heroImageUrl ? 'cover' : 'split'),
      heroImagePosition: srcTheme.heroImagePosition || 'center',
      heroOverlayOpacity:
        typeof srcTheme.heroOverlayOpacity === 'number' ? srcTheme.heroOverlayOpacity : 40,
      heroBrightness:
        typeof srcTheme.heroBrightness === 'number' ? srcTheme.heroBrightness : 100,
      heroHeight: srcTheme.heroHeight || 'medium',
      bannerLayout: srcTheme.bannerLayout || 'split',
      bannerBgColor: srcTheme.bannerBgColor || '#F8FAFC',
      bannerTextColor: srcTheme.bannerTextColor || '#0F172A',
      bannerAlignment: srcTheme.bannerAlignment || 'left',
      bannerImagePosition: srcTheme.bannerImagePosition || 'left',
      bannerCtaStyle: srcTheme.bannerCtaStyle || 'solid',
      productShowcaseDefaultSort: srcTheme.productShowcaseDefaultSort || 'custom',
      productShowcaseColumns: srcTheme.productShowcaseColumns === 2 ? 2 : 3,
      animations: srcTheme.animations || {
        enabled: true,
        intensity: 'normal',
        transitionSpeed: 'normal',
        reducedMotion: false,
        sectionReveal: 'fade-up',
        hoverEffect: 'lift',
        smoothScroll: true,
      },
      location: srcTheme.location
        ? {
            ...srcTheme.location,
            address: srcTheme.location.address ?? draft?.address ?? site.address ?? '',
            showMap: srcTheme.location.showMap !== false,
          }
        : {
            address: draft?.address ?? site.address ?? '',
            mapsShareUrl: '',
            showMap: true,
          },
    });

    setEditSections(createInitialSections(site, draft));
    setEditLegacyItems(
      (draft?.servicesOrProducts ?? site.servicesOrProducts ?? []).map((item) => ({ ...item }))
    );
    const srcBlogConfig = draft?.blogConfig ?? site.blogConfig;
    const resolvedBlogEnabled = srcBlogConfig?.enabled ?? true;
    setEditBlogConfig({
      enabled: resolvedBlogEnabled,
      ...(srcBlogConfig?.enabled === false && srcBlogConfig?.explicitlyDisabled
        ? { explicitlyDisabled: true }
        : {}),
      title: srcBlogConfig?.title || `${draft?.businessName ?? site.businessName ?? 'Business'} Blog`,
      description: srcBlogConfig?.description || 'Stories, tips, and updates for our customers.',
      coverImageUrl: srcBlogConfig?.coverImageUrl || '',
    });

    const normalizedNiche = normalizeBusinessNiche(site.niche || activeStore?.category || 'ecommerce');
    const resolvedSiteCaps = resolveBusinessCapabilities(site, activeStore);
    const srcWorkspace = draft?.businessWorkspace ?? site.businessWorkspace;
    const mergedWorkspace: PublicBusinessWorkspaceConfig = srcWorkspace
      ? {
          ...createDefaultBusinessWorkspace(normalizedNiche),
          ...srcWorkspace,
          enabledAddons: Array.from(
            new Set<BusinessAddonId>([
              ...(srcWorkspace.enabledAddons ?? resolvedSiteCaps.workspace.enabledAddons ?? []),
              ...(resolvedBlogEnabled ? (['blog'] as BusinessAddonId[]) : []),
            ])
          ),
        }
      : resolvedSiteCaps.workspace;
    setEditBusinessWorkspace(mergedWorkspace);
    setIsDirty(false);
  };

  useEffect(() => {
    if (activeWebsite) {
      hydrateEditorFromWebsite(activeWebsite, true);
      void refreshBlogPosts(activeWebsite.id);
    }
  }, [activeWebsite?.id]);

  useEffect(() => {
    if (activeWebsite && !isDirty) {
      hydrateEditorFromWebsite(activeWebsite, true);
    }
  }, [
    activeWebsite?.lastUpdatedAt,
    activeWebsite?.hasUnpublishedDraft,
    activeWebsite?.deploymentStatus,
  ]);

  // Auto-synced store products from the single Products & Inventory catalog (tenant-scoped to activeWebsite's store)
  const websiteDbProducts = useMemo(() => {
    if (!activeWebsite) return [];
    const catalogProdIds = new Set(
      (activeWebsite.servicesOrProducts || [])
        .map((it) => it.productId || it.id)
        .filter(Boolean)
    );
    return products
      .filter((p) => {
        if (p.status === 'archived') return false;
        if (activeWebsite.storeId && p.storeId && p.storeId !== activeWebsite.storeId) {
          return false;
        }
        if (p.websiteId === activeWebsite.id) return true;
        if (activeWebsite.productCatalogMeta?.[p.id]) return true;
        if (catalogProdIds.has(p.id)) return true;
        if (activeWebsite.storeId && p.storeId) {
          return (
            p.storeId === activeWebsite.storeId &&
            (!p.websiteId || !subscribedWebsites.some((w) => w.id === p.websiteId))
          );
        }
        return !p.storeId && !p.websiteId;
      })
      .slice()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }, [products, activeWebsite, subscribedWebsites]);

  // Unified showcase product items for preview and publishing (preserving SKU, discountPrice, stock, and inStock)
  const unifiedWebsiteProducts = useMemo<WebsiteProductItem[]>(() => {
    if (!activeWebsite) return [];
    const catalogProdIds = new Set(
      (activeWebsite.servicesOrProducts || [])
        .map((it) => it.productId || it.id)
        .filter(Boolean)
    );
    const visibleDbMapped: WebsiteProductItem[] = websiteDbProducts
      .filter((p) => {
        if (p.status !== 'active' || p.isVisible === false) return false;
        return (
          p.websiteId === activeWebsite.id ||
          Boolean(activeWebsite.productCatalogMeta?.[p.id]) ||
          catalogProdIds.has(p.id) ||
          !p.websiteId
        );
      })
      .map((p, idx) => buildWebsiteProductItemFromProduct(p, p.sortOrder ?? idx));

    const dbIds = new Set(websiteDbProducts.map((p) => p.id));
    const dbSkus = new Set(
      websiteDbProducts.map((p) => (p.sku || '').trim().toLowerCase()).filter(Boolean)
    );
    const dbNames = new Set(websiteDbProducts.map((p) => p.name.trim().toLowerCase()));

    const remainingLegacy = editLegacyItems.filter((item) => {
      const itemSku = (item.sku || '').trim().toLowerCase();
      return (
        item.isVisible !== false &&
        (!item.productId || !dbIds.has(item.productId)) &&
        !dbIds.has(item.id) &&
        (!itemSku || !dbSkus.has(itemSku)) &&
        !dbNames.has((item.name || '').trim().toLowerCase())
      );
    });

    return [...visibleDbMapped, ...remainingLegacy];
  }, [activeWebsite, websiteDbProducts, editLegacyItems]);

  const activeWebsiteBlogPosts = useMemo(() => {
    if (!activeWebsite) return [];
    const fromCtx = blogPosts.filter((p) => p.websiteId === activeWebsite.id);
    return fromCtx.length > 0 ? fromCtx : (activeWebsite.blogPosts || []);
  }, [blogPosts, activeWebsite]);

  const publishedWebsiteBlogPosts = useMemo(
    () => activeWebsiteBlogPosts.filter((p) => p.status === 'published'),
    [activeWebsiteBlogPosts]
  );

  const markDirty = () => setIsDirty(true);
  const [heroUploadError, setHeroUploadError] = useState<string | null>(null);
  const [heroUploadSuccess, setHeroUploadSuccess] = useState<string | null>(null);

  const buildEditablePayload = (overrides?: {
    heroImageUrl?: string;
    logoUrl?: string;
    bannerImageUrl?: string;
  }): Partial<SubscribedWebsite> => {
    const resolvedHeroUrl =
      overrides?.heroImageUrl !== undefined ? overrides.heroImageUrl.trim() : editHeroImageUrl.trim();
    const resolvedLogoUrl =
      overrides?.logoUrl !== undefined ? overrides.logoUrl.trim() : editLogoUrl.trim();
    const resolvedBannerUrl =
      overrides?.bannerImageUrl !== undefined
        ? overrides.bannerImageUrl.trim()
        : editBannerImageUrl.trim();

    const cleanSocials: SubscribedWebsite['socialLinks'] = {};
    if (editSocialFacebook.trim()) cleanSocials.facebook = editSocialFacebook.trim();
    if (editSocialInstagram.trim()) cleanSocials.instagram = editSocialInstagram.trim();
    if (editSocialTwitter.trim()) cleanSocials.twitter = editSocialTwitter.trim();
    if (editSocialLinkedin.trim()) cleanSocials.linkedin = editSocialLinkedin.trim();
    if (editSocialYoutube.trim()) cleanSocials.youtube = editSocialYoutube.trim();

    const normalizedSections = editSections.map((sec, index) => {
      const updated: WebsiteSectionConfig = {
        ...sec,
        order: index,
      };
      if (sec.type === 'hero') {
        updated.title = editHeadline.trim() || sec.title;
        updated.subtitle = editSubheadline.trim();
        updated.imageUrl = resolvedHeroUrl || undefined;
      } else if (sec.type === 'about') {
        updated.content = editAbout.trim();
      } else if (sec.type === 'banner') {
        updated.title = editBannerTitle.trim() || sec.title;
        updated.subtitle = editBannerSubtitle.trim();
        updated.imageUrl = resolvedBannerUrl || undefined;
        updated.ctaText = editBannerCtaText.trim() || sec.ctaText;
        updated.ctaLink = editBannerCtaLink.trim() || sec.ctaLink;
      }
      return updated;
    });

    const foundCat = CATEGORY_SPECS.find((c) => c.id === editNiche);
    const normalizedCustomDomain = editCustomDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');

    return {
      businessName: editBusinessName.trim(),
      niche: editNiche,
      nicheLabel: foundCat?.label || activeWebsite?.nicheLabel || editNiche,
      templateId: editTemplateId || activeWebsite?.templateId,
      templateName: editTemplateName || activeWebsite?.templateName,
      brandColor: editBrandColor,
      logoUrl: resolvedLogoUrl || '',
      heroImageUrl: resolvedHeroUrl || '',
      headline: editHeadline.trim(),
      subheadline: editSubheadline.trim(),
      heroCtaText: editHeroCtaText.trim(),
      heroCtaLink: editHeroCtaLink.trim(),
      secondaryCtaText: editSecondaryCtaText.trim(),
      secondaryCtaLink: editSecondaryCtaLink.trim(),
      bannerImageUrl: resolvedBannerUrl || '',
      bannerTitle: editBannerTitle.trim(),
      bannerSubtitle: editBannerSubtitle.trim(),
      bannerCtaText: editBannerCtaText.trim(),
      bannerCtaLink: editBannerCtaLink.trim(),
      aboutText: editAbout.trim(),
      phone: editPhone.trim(),
      email: editEmail.trim(),
      whatsappNumber: editWhatsapp.trim(),
      address: editAddress.trim(),
      customDomain: normalizedCustomDomain,
      socialLinks: cleanSocials,
      customLinks: editCustomLinks.filter((l) => l.label.trim() && l.url.trim()),
      sections: normalizedSections,
      themeSettings: {
        ...editThemeSettings,
        primaryColor: editBrandColor,
        location: sanitizeWebsiteLocationSettings({
          ...(editThemeSettings.location || {}),
          address: (editThemeSettings.location?.address ?? editAddress).trim(),
        }),
      },
      servicesOrProducts: unifiedWebsiteProducts,
      businessWorkspace: sanitizePublicBusinessWorkspace({
        ...editBusinessWorkspace,
        enabledAddons: editBlogConfig.enabled
          ? Array.from(new Set([...(editBusinessWorkspace.enabledAddons || []), 'blog']))
          : (editBusinessWorkspace.enabledAddons || []).filter((a) => a !== 'blog'),
        updatedAt: new Date().toISOString(),
      }),
      blogConfig: {
        enabled: editBlogConfig.enabled,
        ...(editBlogConfig.enabled === false && editBlogConfig.explicitlyDisabled
          ? { explicitlyDisabled: true }
          : {}),
        title: editBlogConfig.title?.trim() || undefined,
        description: editBlogConfig.description?.trim() || undefined,
        coverImageUrl: editBlogConfig.coverImageUrl?.trim() || undefined,
      },
      blogPosts: publishedWebsiteBlogPosts,
    };
  };

  const handleUploadImage = async (
    file: File | undefined,
    folder: 'logos' | 'heroes' | 'banners' | 'products' | 'sections' | 'blog',
    key: string,
    onDone: (publicUrl: string) => void
  ) => {
    if (!file || !activeWebsite) return;
    if (folder === 'heroes') {
      setHeroUploadError(null);
      setHeroUploadSuccess(null);
    }
    setUploadingKey(key);
    try {
      const { publicUrl, error } = await uploadWebsiteAsset({
        file,
        folder,
        websiteId: activeWebsite.id,
      });
      if (error || !publicUrl) {
        const msg = error?.message || 'Image upload failed.';
        if (folder === 'heroes') setHeroUploadError(msg);
        showToast(msg, 'error');
        return;
      }
      onDone(publicUrl);

      // Immediately persist hero/logo/banner asset references to the database so refreshing or
      // re-signing in never loses an uploaded image!
      if (folder === 'heroes' || folder === 'logos' || folder === 'banners') {
        const overridePatch =
          folder === 'heroes'
            ? { heroImageUrl: publicUrl }
            : folder === 'logos'
            ? { logoUrl: publicUrl }
            : { bannerImageUrl: publicUrl };
        const nextPayload = buildEditablePayload(overridePatch);
        const isSiteLive = activeWebsite.deploymentStatus === 'live';
        const saveRes = isSiteLive
          ? await saveWebsiteDraft(activeWebsite.id, nextPayload)
          : await updateSubscribedWebsite(activeWebsite.id, nextPayload, {
              saveAsDraftOnly: false,
              silentToast: true,
            });
        if (saveRes.success) {
          setIsDirty(false);
          if (folder === 'heroes') {
            setHeroUploadSuccess(
              isSiteLive
                ? 'Hero image uploaded and saved to draft. Click "Publish Hero to Live Website" below to update your live site.'
                : 'Hero image uploaded and saved to your website.'
            );
          }
        } else if (folder === 'heroes' && saveRes.error) {
          setHeroUploadError(saveRes.error.message);
          markDirty();
        }
      } else {
        markDirty();
      }
      showToast('Image uploaded and saved.', 'success');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleRemoveHeroImage = async () => {
    if (!activeWebsite) return;
    const prevUrl = editHeroImageUrl;
    setEditHeroImageUrl('');
    setHeroUploadError(null);
    setHeroUploadSuccess(null);
    if (prevUrl && prevUrl.startsWith('http') && prevUrl !== activeWebsite.heroImageUrl) {
      void removeWebsiteAsset(prevUrl);
    }
    const nextPayload = buildEditablePayload({ heroImageUrl: '' });
    const isSiteLive = activeWebsite.deploymentStatus === 'live';
    const saveRes = isSiteLive
      ? await saveWebsiteDraft(activeWebsite.id, nextPayload)
      : await updateSubscribedWebsite(activeWebsite.id, nextPayload, {
          saveAsDraftOnly: false,
          silentToast: true,
        });
    if (saveRes.success) {
      setIsDirty(false);
      setHeroUploadSuccess(
        isSiteLive
          ? 'Hero image removed in draft. Click "Publish Updates" to apply to your live website.'
          : 'Hero image removed and saved.'
      );
    } else {
      markDirty();
    }
  };

  // Live Real-Time Preview Object
  const livePreviewSite = useMemo<Partial<SubscribedWebsite>>(() => {
    if (!activeWebsite) return {};
    return {
      ...activeWebsite,
      ...buildEditablePayload(),
    };
  }, [
    activeWebsite,
    editBusinessName,
    editNiche,
    editBrandColor,
    editLogoUrl,
    editHeroImageUrl,
    editHeadline,
    editSubheadline,
    editHeroCtaText,
    editHeroCtaLink,
    editSecondaryCtaText,
    editSecondaryCtaLink,
    editBannerImageUrl,
    editBannerTitle,
    editBannerSubtitle,
    editBannerCtaText,
    editBannerCtaLink,
    editAbout,
    editPhone,
    editEmail,
    editWhatsapp,
    editAddress,
    editCustomDomain,
    editSocialFacebook,
    editSocialInstagram,
    editSocialTwitter,
    editSocialLinkedin,
    editSocialYoutube,
    editCustomLinks,
    editSections,
    editThemeSettings,
    editBlogConfig,
    editBusinessWorkspace,
    publishedWebsiteBlogPosts,
    unifiedWebsiteProducts,
  ]);

  const editorCaps = useMemo(() => {
    if (!activeWebsite) return resolveBusinessCapabilities(null, activeStore);
    return resolveBusinessCapabilities(
      {
        ...activeWebsite,
        niche: editNiche,
        businessWorkspace: editBusinessWorkspace,
        blogConfig: editBlogConfig,
      },
      activeStore
    );
  }, [activeWebsite, activeStore, editNiche, editBusinessWorkspace, editBlogConfig]);

  const handleToggleEditorAddon = (addonId: BusinessAddonId) => {
    const currentlyHas = (editBusinessWorkspace.enabledAddons || []).includes(addonId);
    const nextAddons = currentlyHas
      ? (editBusinessWorkspace.enabledAddons || []).filter((a) => a !== addonId)
      : Array.from(new Set([...(editBusinessWorkspace.enabledAddons || []), addonId]));

    setEditBusinessWorkspace((prev) => ({
      ...prev,
      enabledAddons: nextAddons,
      updatedAt: new Date().toISOString(),
    }));

    if (addonId === 'blog') {
      const nextEnabled = !currentlyHas;
      setEditBlogConfig((prev) => ({
        ...prev,
        enabled: nextEnabled,
        explicitlyDisabled: !nextEnabled,
      }));
    }

    if (addonId === 'online_store') {
      setEditSections((prev) => {
        const hasProd = prev.some((s) => s.type === 'products');
        if (!currentlyHas && !hasProd) {
          return [
            ...prev,
            {
              id: `sec-products-${Date.now()}`,
              type: 'products',
              title: 'Online Store Catalog',
              subtitle: 'Order products directly with bag & checkout.',
              enabled: true,
              order: prev.length,
            },
          ];
        }
        return prev.map((s) =>
          s.type === 'products' ? { ...s, enabled: !currentlyHas } : s
        );
      });
    }

    if (addonId === 'appointments') {
      setEditSections((prev) => {
        const hasBooking = prev.some((s) => s.type === 'booking_form' || s.type === 'reservations');
        if (!currentlyHas && !hasBooking) {
          return [
            ...prev,
            {
              id: `sec-booking_form-${Date.now()}`,
              type: 'booking_form',
              title: 'Book Appointment / Request',
              subtitle: 'Select a preferred time slot directly online.',
              enabled: true,
              order: prev.length,
            },
          ];
        }
        return prev;
      });
    }

    markDirty();
  };

  const handleApplyIndustrySectionsPreset = () => {
    const preset = buildRecommendedSectionsForNiche(editNiche);
    setEditSections(
      preset.map((s, idx) => ({
        ...s,
        order: idx,
        ...(s.type === 'hero' ? { title: editHeadline || s.title, subtitle: editSubheadline || s.subtitle } : {}),
        ...(s.type === 'about' ? { content: editAbout || s.content } : {}),
      }))
    );
    markDirty();
    showToast(`Applied ${editorCaps.definition.label} recommended section layout.`, 'info');
  };

  const handleApplyCuratedTemplate = (tpl: CuratedWebsiteTemplate) => {
    setEditTemplateId(tpl.id);
    setEditTemplateName(tpl.name);
    setEditBrandColor(tpl.brandColor);
    setEditThemeSettings((prev) => ({
      ...prev,
      ...tpl.themeSettings,
      paletteId: tpl.id,
      primaryColor: tpl.brandColor,
      accentColor: tpl.accentColor,
      backgroundColor: tpl.bgColor,
      textColor: tpl.textColor,
      animations: prev.animations,
      location: prev.location,
    }));
    markDirty();
    showToast(
      lang === 'bn'
        ? `"${tpl.nameBn}" ডিজাইন প্রয়োগ করা হয়েছে`
        : `Applied "${tpl.name}" design theme.`,
      'success'
    );
  };

  const handleSaveDraftClick = async () => {
    if (!activeWebsite) return;
    if (!editBusinessName.trim()) {
      showToast('Business name cannot be empty.', 'error');
      setEditorTab('business');
      return;
    }

    setSaveErrorText(null);
    setIsSavingDraft(true);
    try {
      const res = await saveWebsiteDraft(activeWebsite.id, buildEditablePayload());
      if (res.success) {
        setIsDirty(false);
        setSaveErrorText(null);
      } else {
        setSaveErrorText(res.error?.message || 'Save failed');
      }
    } catch (err: any) {
      setSaveErrorText(err?.message || 'Save failed');
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handlePublishUpdatesClick = async () => {
    if (!activeWebsite) return;
    if (activeWebsite.subscriptionStatus === 'suspended' || activeWebsite.deploymentStatus === 'suspended') {
      showToast(
        'This website has been suspended by an administrator and cannot be republished until reactivated.',
        'error'
      );
      return;
    }
    if (activeWebsite.subscriptionStatus === 'cancelled') {
      showToast('This website subscription has been cancelled and cannot be republished.', 'error');
      return;
    }
    if (!editBusinessName.trim()) {
      showToast('Business name cannot be empty.', 'error');
      setEditorTab('business');
      return;
    }

    const isPaid = activeWebsite.paymentStatus === 'paid';
    const isSubValid =
      activeWebsite.subscriptionStatus === 'active' ||
      activeWebsite.subscriptionStatus === 'grace_period';

    if (!isPaid || !isSubValid) {
      setIsSavingDraft(true);
      await saveWebsiteDraft(activeWebsite.id, buildEditablePayload());
      setIsSavingDraft(false);
      setIsDirty(false);
      const hasPendingReq = paymentRequests.some(
        (r) =>
          (r.serviceType === 'website_subscription' || r.serviceType === 'website_package') &&
          r.serviceId.trim().toLowerCase() === activeWebsite.id.trim().toLowerCase() &&
          r.status === 'pending'
      );
      if (hasPendingReq && !isPaid) {
        showToast(
          'Draft saved! Your submitted payment is awaiting admin verification — your website will publish automatically once approved.',
          'info'
        );
        return;
      }
      showToast(
        'Draft saved! Complete your subscription payment below — your website publishes automatically once verified.',
        'info'
      );
      setIsPaymentModalOpen(true);
      return;
    }

    setIsPublishing(true);
    try {
      const res = await publishWebsiteUpdates(activeWebsite.id, buildEditablePayload());
      if (res.success) {
        setIsDirty(false);
      } else {
        showToast(res.message || 'Could not publish updates.', 'error');
      }
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDiscardDraft = async () => {
    if (!activeWebsite) return;
    hydrateEditorFromWebsite(activeWebsite, false);
    if (activeWebsite.hasUnpublishedDraft) {
      await updateSubscribedWebsite(
        activeWebsite.id,
        {
          businessName: activeWebsite.businessName,
          headline: activeWebsite.headline,
          subheadline: activeWebsite.subheadline,
        },
        { silentToast: true }
      );
    }
    showToast('Reverted editor to current published configuration.', 'info');
  };

  // Section Management Handlers
  const handleToggleSection = (id: string) => {
    setEditSections((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const nextEnabled = !s.enabled;
        if (s.type === 'banner' && nextEnabled && !editBannerTitle.trim()) {
          setEditBannerTitle('Limited-Time Featured Offer');
        }
        if (s.type === 'about' && nextEnabled && !editAbout.trim()) {
          setEditAbout('We are committed to high-quality products and responsive customer support.');
        }
        return { ...s, enabled: nextEnabled };
      })
    );
    markDirty();
  };

  const handleMoveSection = (index: number, direction: 'up' | 'down') => {
    setEditSections((prev) => {
      if (direction === 'up' && index === 0) return prev;
      if (direction === 'down' && index === prev.length - 1) return prev;
      const target = direction === 'up' ? index - 1 : index + 1;
      const next = [...prev];
      const temp = next[index];
      next[index] = next[target];
      next[target] = temp;
      return next.map((s, idx) => ({ ...s, order: idx }));
    });
    markDirty();
  };

  const handleAddSection = (type: WebsiteSectionType) => {
    const newId = `sec-${type}-${Date.now()}`;
    let defaultItems: WebsiteSectionItem[] | undefined;
    let defaultTitle = SECTION_TYPE_LABELS[type];
    let defaultSub = '';

    if (type === 'highlights') {
      defaultTitle = 'Why Choose Us';
      defaultSub = 'What sets our business apart for every customer.';
      defaultItems = [
        {
          id: `item-${Date.now()}-1`,
          title: 'Authentic Quality',
          description: 'Every item is inspected carefully before dispatch.',
        },
        {
          id: `item-${Date.now()}-2`,
          title: 'Fast Local Delivery',
          description: 'Prompt doorstep delivery across Dhaka and nationwide.',
        },
        {
          id: `item-${Date.now()}-3`,
          title: 'Direct Support',
          description: 'Reach our team directly on WhatsApp or phone.',
        },
      ];
    } else if (type === 'testimonials') {
      defaultTitle = 'What Customers Say';
      defaultItems = [
        {
          id: `rev-${Date.now()}-1`,
          title: 'Customer Review',
          description: 'Fast response and genuinely reliable product quality.',
          author: 'Verified Customer',
          role: 'Dhaka',
        },
      ];
    } else if (type === 'faq') {
      defaultTitle = 'Frequently Asked Questions';
      defaultItems = [
        {
          id: `faq-${Date.now()}-1`,
          title: 'How do I place an order?',
          description: 'Select any item in our catalog to send your order inquiry directly on WhatsApp or call us.',
        },
      ];
    } else if (type === 'banner') {
      defaultTitle = editBannerTitle || 'Seasonal Promotion';
      defaultSub = editBannerSubtitle || 'Explore our newest arrivals and featured bundles.';
      if (!editBannerTitle) setEditBannerTitle(defaultTitle);
      if (!editBannerSubtitle) setEditBannerSubtitle(defaultSub);
    } else if (type === 'location') {
      defaultTitle = 'Find Us';
      defaultSub = 'Address & visiting directions';
    } else if (type === 'blog') {
      defaultTitle = editBlogConfig.title?.trim() || 'Stories & Updates';
      defaultSub = editBlogConfig.description?.trim() || 'Read our latest news, product insights, and updates.';
    }

    setEditSections((prev) => [
      ...prev,
      {
        id: newId,
        type,
        title: defaultTitle,
        subtitle: defaultSub,
        enabled: true,
        order: prev.length,
        items: defaultItems,
      },
    ]);
    setExpandedSectionId(newId);
    markDirty();
  };

  const handleRemoveSection = (id: string) => {
    setEditSections((prev) =>
      prev.filter((s) => s.id !== id).map((s, idx) => ({ ...s, order: idx }))
    );
    if (expandedSectionId === id) setExpandedSectionId(null);
    markDirty();
  };

  const handleUpdateSectionField = (
    id: string,
    field: keyof WebsiteSectionConfig,
    value: any
  ) => {
    setEditSections((prev) =>
      prev.map((s) => (s.id === id ? { ...s, [field]: value } : s))
    );
    markDirty();
  };

  const handleAddSectionItem = (sectionId: string) => {
    setEditSections((prev) =>
      prev.map((s) => {
        if (s.id !== sectionId) return s;
        const nextItems = [
          ...(s.items || []),
          {
            id: `si-${Date.now()}`,
            title: s.type === 'faq' ? 'New Question' : 'Highlight Title',
            description: 'Details...',
            author: s.type === 'testimonials' ? 'Customer Name' : undefined,
          },
        ];
        return { ...s, items: nextItems };
      })
    );
    markDirty();
  };

  const handleUpdateSectionItem = (
    sectionId: string,
    itemId: string,
    field: keyof WebsiteSectionItem,
    value: string
  ) => {
    setEditSections((prev) =>
      prev.map((s) => {
        if (s.id !== sectionId) return s;
        return {
          ...s,
          items: (s.items || []).map((it) =>
            it.id === itemId ? { ...it, [field]: value } : it
          ),
        };
      })
    );
    markDirty();
  };

  const handleRemoveSectionItem = (sectionId: string, itemId: string) => {
    setEditSections((prev) =>
      prev.map((s) => {
        if (s.id !== sectionId) return s;
        return {
          ...s,
          items: (s.items || []).filter((it) => it.id !== itemId),
        };
      })
    );
    markDirty();
  };

  // Product Showcase Presentation Controls (visibility, featured, ordering synced to Products catalog)
  const handleToggleDbProductVisibility = async (p: Product) => {
    if (!activeWebsite) return;
    const currentlyShown = p.isVisible !== false && p.status === 'active';
    const nextVisible = !currentlyShown;
    await updateProduct(p.id, {
      isVisible: nextVisible,
      status: nextVisible ? 'active' : p.status,
      websiteId: nextVisible ? activeWebsite.id : p.websiteId,
    });
  };

  const handleToggleDbProductFeatured = async (p: Product) => {
    const nextFeatured = !p.isFeatured;
    await updateProduct(p.id, {
      isFeatured: nextFeatured,
    });
  };

  const handleMoveDbProduct = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= websiteDbProducts.length) return;

    const reordered = websiteDbProducts.slice();
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    for (let i = 0; i < reordered.length; i += 1) {
      const item = reordered[i];
      if ((item.sortOrder ?? i) !== i || item.id === moved.id || i === index || i === targetIndex) {
        await updateProduct(item.id, { sortOrder: i }, { silentToast: true });
      }
    }
    showToast('Product showcase order updated.', 'success');
  };

  const handleToggleLegacyProductVisibility = (legacyIndex: number) => {
    setEditLegacyItems((prev) =>
      prev.map((it, idx) =>
        idx === legacyIndex ? { ...it, isVisible: it.isVisible === false } : it
      )
    );
    markDirty();
  };

  const handleMoveLegacyProduct = (legacyIndex: number, direction: 'up' | 'down') => {
    setEditLegacyItems((prev) => {
      const targetIndex = direction === 'up' ? legacyIndex - 1 : legacyIndex + 1;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const next = prev.slice();
      const [moved] = next.splice(legacyIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    markDirty();
  };

  const handleCopyLink = () => {
    if (!activeWebsite) return;
    navigator.clipboard.writeText(`https://${activeWebsite.fullDomainUrl}`);
    showToast('Website URL copied to clipboard!', 'info');
  };

  const handleConfirmUnpublish = async () => {
    if (!activeWebsite) return;
    setIsActionLoading(true);
    try {
      const res = await unpublishWebsite(activeWebsite.id);
      if (res.success) {
        showToast('Website unpublished. Public visitors can no longer access it.', 'info');
      } else {
        showToast(res.message || 'Failed to unpublish website.', 'error');
      }
    } finally {
      setIsActionLoading(false);
      setIsUnpublishDialogOpen(false);
    }
  };

  const handleConfirmCancelSubscription = async () => {
    if (!activeWebsite) return;
    setIsActionLoading(true);
    try {
      const res = await cancelWebsiteSubscription(activeWebsite.id);
      if (res.success) {
        showToast('Website subscription cancelled.', 'info');
      } else {
        showToast(res.message || 'Failed to cancel subscription.', 'error');
      }
    } finally {
      setIsActionLoading(false);
      setIsCancelSubDialogOpen(false);
    }
  };

  const handleSendUpdateRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWebsite || !updateRequestText.trim()) return;
    requestWebsiteContentUpdate(activeWebsite.id, updateRequestText);
    setUpdateRequestText('');
    setIsRequestModalOpen(false);
  };

  if (isWebsitesLoading && subscribedWebsites.length === 0) {
    return (
      <div className="p-12 text-center flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        <p className="text-xs text-slate-500 font-medium">Loading your website workspace...</p>
      </div>
    );
  }

  if (!activeWebsite) {
    return (
      <div className="p-8 sm:p-12 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-6 max-w-2xl mx-auto shadow-xs">
        <div className="w-16 h-16 rounded-2xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto shadow-xs">
          <Globe className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
            GoAMAAS Website · ৳{websiteSubscriptionPlan.priceMonthly}/month · 30-day cycle
          </span>
          <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            Build &amp; Host Your Business Website for ৳{websiteSubscriptionPlan.priceMonthly}/month
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
            One simple plan with free GoAMAAS hosting, your own{' '}
            <code className="font-mono text-blue-600">businessname.amaas.xyz</code> subdomain, optional custom domain support, and a full self-service Visual Website Editor.
          </p>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={() => navigate('/create-website')}
            className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-md transition-colors inline-flex items-center gap-2 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-amber-300" />
            <span>Create Your Website Now</span>
          </button>
        </div>
      </div>
    );
  }

  const isExpired = isWebsiteSubscriptionExpired(activeWebsite);
  const isSuspended = activeWebsite.subscriptionStatus === 'suspended';
  const isCancelled = activeWebsite.subscriptionStatus === 'cancelled';
  const isPaid = activeWebsite.paymentStatus === 'paid' && !isExpired;
  const isPublishEligible =
    activeWebsite.paymentStatus === 'paid' &&
    activeWebsite.subscriptionStatus === 'active' &&
    !isExpired;
  const isLive = isWebsiteTrulyLive(activeWebsite);

  const websitePaymentRequests = paymentRequests
    .filter(
      (r) =>
        (r.serviceType === 'website_subscription' || r.serviceType === 'website_package') &&
        r.serviceId.trim().toLowerCase() === activeWebsite.id.trim().toLowerCase()
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const approvedWebsitePayments = websitePaymentRequests.filter((r) => r.status === 'approved');
  const latestApprovedPayment = approvedWebsitePayments[0];
  const latestWebsitePayment = websitePaymentRequests[0];
  const hasPendingWebsitePayment = websitePaymentRequests.some((r) => r.status === 'pending');

  const lifecycleState = resolveClientWebsiteLifecycleState(activeWebsite, paymentRequests);

  // Legacy items not yet migrated to DB products
  const dbIdsSet = new Set(websiteDbProducts.map((p) => p.id));
  const dbNamesSet = new Set(websiteDbProducts.map((p) => p.name.trim().toLowerCase()));
  const unmigratedLegacyItems = editLegacyItems
    .map((item, idx) => ({ item, idx }))
    .filter(
      ({ item }) =>
        (!item.productId || !dbIdsSet.has(item.productId)) &&
        !dbIdsSet.has(item.id) &&
        !dbNamesSet.has((item.name || '').trim().toLowerCase())
    );

  const effectiveFee = activeWebsite.monthlyFee || websiteSubscriptionPlan.priceMonthly;

  return (
    <div className="space-y-6">
      {/* Multi-Website Switcher & Create Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <Globe className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="font-bold text-slate-900 dark:text-white">
            Website Workspace:
          </span>
          {subscribedWebsites.length > 1 ? (
            <select
              value={activeWebsite.id}
              onChange={(e) => setSelectedWebsiteId(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold text-xs"
            >
              {subscribedWebsites.map((site) => {
                const siteLifecycle = resolveClientWebsiteLifecycleState(site, paymentRequests);
                return (
                  <option key={site.id} value={site.id}>
                    {site.businessName} — {site.fullDomainUrl} ({siteLifecycle.label})
                  </option>
                );
              })}
            </select>
          ) : (
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {activeWebsite.businessName} ({activeWebsite.fullDomainUrl})
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => navigate('/create-website')}
          className="px-3.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5 text-blue-600" />
          <span>Create Another Website</span>
        </button>
      </div>

      {/* Top Subscription, Lifecycle Status & Domain Header Card */}
      <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="space-y-2.5">
            {/* Primary Lifecycle Badge + Separate Payment & Publication Statuses */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-bold ${
                  lifecycleState.stage === 'live'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                    : lifecycleState.stage === 'expired' ||
                      lifecycleState.stage === 'payment_rejected' ||
                      lifecycleState.stage === 'suspended'
                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                    : lifecycleState.stage === 'payment_pending' ||
                      lifecycleState.stage === 'renewal_pending'
                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                }`}
              >
                {lifecycleState.stage === 'live' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : lifecycleState.stage === 'payment_pending' ||
                  lifecycleState.stage === 'renewal_pending' ? (
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                ) : lifecycleState.stage === 'expired' ||
                  lifecycleState.stage === 'payment_rejected' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{lifecycleState.label}</span>
              </span>

              <span className="text-slate-500 dark:text-slate-400">
                Payment:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {lifecycleState.paymentStatusLabel}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                |
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Publication:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {lifecycleState.publicationStatusLabel}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                |
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                ৳{effectiveFee}/30 days
              </span>
            </div>

            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              {activeWebsite.businessName}
            </h1>

            {/* Domain & Public Storefront Actions */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white font-semibold">
                <Globe
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isLive ? 'text-emerald-500' : 'text-slate-400'
                  }`}
                />
                <span>https://{activeWebsite.fullDomainUrl}</span>
              </div>
              <button
                type="button"
                onClick={handleCopyLink}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                title="Copy Subdomain URL"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>

              {activeWebsite.customDomain && (
                <span className="text-xs font-mono text-blue-600 dark:text-blue-400 px-2">
                  Custom Domain: {activeWebsite.customDomain}
                </span>
              )}

              {isLive ? (
                <a
                  href={getPublicWebsiteHref(activeWebsite)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shadow-xs"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Live Website</span>
                </a>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                  <Ban className="w-3 h-3" />
                  <span>
                    {isExpired ? 'Offline — Subscription Expired' : 'Private — Offline until approved'}
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Billing, Receipt & Lifecycle Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {latestApprovedPayment && (
              <button
                type="button"
                onClick={() => setReceiptTargetRequest(latestApprovedPayment)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-slate-800 dark:text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>View Receipt</span>
              </button>
            )}

            {isLive && (
              <button
                type="button"
                onClick={() => setIsUnpublishDialogOpen(true)}
                disabled={isActionLoading}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
              >
                Unpublish
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsRequestModalOpen(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-semibold text-xs flex items-center gap-1.5 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5 text-blue-600" />
              <span>Request Team Edit</span>
            </button>

            {!isCancelled && (
              <button
                type="button"
                disabled={hasPendingWebsitePayment}
                onClick={() => setIsPaymentModalOpen(true)}
                className={`min-h-[40px] px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                  isExpired
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>
                  {hasPendingWebsitePayment
                    ? isExpired
                      ? 'Renewal Under Verification'
                      : 'Payment Under Verification'
                    : isExpired
                    ? `Renew Website +30 Days (৳${effectiveFee})`
                    : isPaid
                    ? `Extend +30 Days (৳${effectiveFee})`
                    : lifecycleState.stage === 'payment_rejected'
                    ? `Resubmit Payment (৳${effectiveFee})`
                    : `Submit Payment to Publish (৳${effectiveFee})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* 30-Day Subscription Period Summary Strip */}
        {(lifecycleState.subscriptionStartIso || lifecycleState.subscriptionExpiryIso) && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 text-xs">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 block">
                Subscription Start Date
              </span>
              <span className="font-bold font-mono text-slate-900 dark:text-white mt-0.5 block">
                {formatSubscriptionDateDisplay(lifecycleState.subscriptionStartIso, true)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 block">
                30-Day Expiry Date
              </span>
              <span
                className={`font-bold font-mono mt-0.5 block ${
                  isExpired
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {formatSubscriptionDateDisplay(lifecycleState.subscriptionExpiryIso, true)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 block">
                Saved Subdomain & Data
              </span>
              <span className="font-semibold text-slate-700 dark:text-slate-300 mt-0.5 block">
                Preserved under your Google account
              </span>
            </div>
          </div>
        )}

        {/* Expired — Renew to Publish Banner (Issue 7 & 8) */}
        {isExpired && !isCancelled && (
          <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-100 text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <strong className="text-sm block">{lifecycleState.label}</strong>
                <p className="text-[11px] text-rose-800 dark:text-rose-200/90 leading-relaxed">
                  {lifecycleState.description}
                </p>
              </div>
            </div>
            {!hasPendingWebsitePayment && (
              <button
                type="button"
                onClick={() => setIsPaymentModalOpen(true)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shrink-0 cursor-pointer whitespace-nowrap"
              >
                Renew to Republish (৳{effectiveFee})
              </button>
            )}
          </div>
        )}

        {/* Admin Suspension Banner */}
        {isSuspended && (
          <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200 text-xs flex items-start gap-2.5">
            <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <strong>Website Suspended by Administrator</strong>
              <p className="text-[11px] mt-0.5">
                Public access to <code className="font-mono">{activeWebsite.fullDomainUrl}</code> is currently suspended. Your saved website data and products remain intact.
              </p>
            </div>
          </div>
        )}

        {/* Payment Verification & Instant Publishing Status Banner */}
        {latestWebsitePayment && (
          <div
            className={`p-4 rounded-xl border text-xs space-y-2.5 ${
              latestWebsitePayment.status === 'pending'
                ? 'bg-amber-50/80 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100'
                : latestWebsitePayment.status === 'rejected'
                ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-950 dark:text-rose-100'
                : isLive
                ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100'
                : 'bg-blue-50/80 dark:bg-blue-950/30 border-blue-300 dark:border-blue-800 text-blue-950 dark:text-blue-100'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {latestWebsitePayment.status === 'pending' ? (
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                ) : latestWebsitePayment.status === 'rejected' ? (
                  <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                )}

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">
                      Latest Payment:{' '}
                      {latestWebsitePayment.status === 'pending'
                        ? isExpired
                          ? 'Renewal Pending Admin Verification'
                          : 'Pending Admin Verification'
                        : latestWebsitePayment.status === 'approved'
                        ? 'Approved / Paid'
                        : 'Rejected'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/80 font-mono text-[11px] font-semibold tabular-nums">
                      {latestWebsitePayment.paymentMethod} · ৳{latestWebsitePayment.amount.toLocaleString()}
                    </span>
                    {(latestWebsitePayment.transactionId || latestWebsitePayment.bankReference) && (
                      <span className="font-mono text-[11px] opacity-90">
                        TrxID: {latestWebsitePayment.transactionId || latestWebsitePayment.bankReference}
                      </span>
                    )}
                  </div>

                  {latestWebsitePayment.status === 'pending' && (
                    <p className="text-[11px] opacity-90 leading-relaxed">
                      Submitted on{' '}
                      <span className="font-mono tabular-nums">
                        {new Date(latestWebsitePayment.createdAt).toLocaleString()}
                      </span>
                      {latestWebsitePayment.senderNumber
                        ? ` from ${latestWebsitePayment.senderNumber}`
                        : ''}
                      . Once an authorized administrator verifies this transfer,{' '}
                      <code className="font-mono font-semibold">
                        https://{activeWebsite.fullDomainUrl}
                      </code>{' '}
                      will automatically publish live for 30 days.
                    </p>
                  )}

                  {latestWebsitePayment.status === 'rejected' && (
                    <div className="space-y-1">
                      <p className="text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                        Rejection Reason:{' '}
                        <span className="font-normal">
                          {latestWebsitePayment.adminNotes ||
                            'Transaction ID or transfer details could not be verified.'}
                        </span>
                      </p>
                      <p className="text-[11px] opacity-85">
                        Please verify your Transaction ID and sender number, then submit a corrected payment request.
                      </p>
                    </div>
                  )}

                  {latestWebsitePayment.status === 'approved' && (
                    <p className="text-[11px] opacity-90 leading-relaxed">
                      {isLive ? (
                        <>
                          Verified and published live at{' '}
                          <code className="font-mono font-semibold">
                            https://{activeWebsite.fullDomainUrl}
                          </code>
                          .
                        </>
                      ) : isPublishEligible ? (
                        <>
                          Your payment is verified and 30-day subscription is active, but the website is currently unpublished. Click <strong>Publish Website Now</strong> to make it live.
                        </>
                      ) : isExpired ? (
                        <>
                          Prior 30-day period completed. Submit a renewal payment above to extend for another 30 days and republish.
                        </>
                      ) : (
                        <>Payment record verified.</>
                      )}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {latestWebsitePayment.status === 'pending' && (
                  <button
                    type="button"
                    disabled={isPaymentsLoading || isWebsitesLoading}
                    onClick={() => {
                      void refreshPaymentRequests();
                      void refreshSubscribedWebsites();
                      showToast('Synced latest payment & website status.', 'info');
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        isPaymentsLoading || isWebsitesLoading ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Refresh Status</span>
                  </button>
                )}

                {latestWebsitePayment.status === 'rejected' && !hasPendingWebsitePayment && (
                  <button
                    type="button"
                    onClick={() => setIsPaymentModalOpen(true)}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Resubmit Payment</span>
                  </button>
                )}

                {latestWebsitePayment.status === 'approved' && (
                  <button
                    type="button"
                    onClick={() => setReceiptTargetRequest(latestWebsitePayment)}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>Receipt</span>
                  </button>
                )}

                {latestWebsitePayment.status === 'approved' && isPublishEligible && !isLive && (
                  <button
                    type="button"
                    disabled={isActionLoading}
                    onClick={async () => {
                      setIsActionLoading(true);
                      try {
                        const res = await publishWebsite(activeWebsite.id);
                        if (!res.success) {
                          showToast(res.message || 'Could not publish website.', 'error');
                        }
                      } finally {
                        setIsActionLoading(false);
                      }
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {isActionLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Globe className="w-3.5 h-3.5" />
                    )}
                    <span>Publish Website Now</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Website Payment & Verified Receipt History (Preserves Initial + All Renewal Receipts) */}
        {websitePaymentRequests.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Website Payment &amp; Receipt History ({websitePaymentRequests.length})
              </span>
              <Link
                to="/dashboard/billing"
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                Full Billing History
              </Link>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3.5 py-2 font-semibold">Submitted</th>
                    <th className="px-3.5 py-2 font-semibold">Method &amp; TrxID</th>
                    <th className="px-3.5 py-2 font-semibold">Amount</th>
                    <th className="px-3.5 py-2 font-semibold">Status</th>
                    <th className="px-3.5 py-2 font-semibold text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {websitePaymentRequests.map((reqItem) => (
                    <tr key={reqItem.id} className="bg-white dark:bg-slate-900">
                      <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatSubscriptionDateDisplay(reqItem.createdAt, true)}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {reqItem.paymentMethod}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {reqItem.transactionId || reqItem.bankReference || '—'}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                        {reqItem.currency}
                        {reqItem.amount.toLocaleString()}
                      </td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${
                            reqItem.status === 'approved'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : reqItem.status === 'rejected'
                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {reqItem.status === 'approved'
                            ? 'Approved / Paid'
                            : reqItem.status === 'rejected'
                            ? 'Rejected'
                            : 'Pending'}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        {reqItem.status === 'approved' ? (
                          <button
                            type="button"
                            onClick={() => setReceiptTargetRequest(reqItem)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-[11px] cursor-pointer"
                          >
                            <Receipt className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            <span>View / PDF</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {reqItem.status === 'pending' ? 'Awaiting approval' : 'Not issued'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 3-COLUMN VISUAL WEBSITE STUDIO WORKSPACE                                  */}
      {/* ========================================================================= */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Studio Header Toolbar */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/80">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsTemplateModalOpen(true)}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{t.workspace.builder.chooseTemplateBtn}</span>
            </button>

            <span className="hidden sm:inline-block text-xs text-slate-400">|</span>

            <StatusBadge
              tone={
                saveErrorText
                  ? 'rejected'
                  : isSavingDraft || isPublishing
                  ? 'pending'
                  : isDirty
                  ? 'pending'
                  : 'approved'
              }
              label={
                saveErrorText
                  ? t.workspace.builder.statusFailed
                  : isSavingDraft || isPublishing
                  ? t.workspace.builder.statusSaving
                  : isDirty
                  ? t.workspace.builder.statusUnsaved
                  : activeWebsite.hasUnpublishedDraft
                  ? t.workspace.builder.statusDraftReady
                  : t.workspace.builder.statusSaved
              }
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Device Switcher */}
            <div className="inline-flex p-1 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setPreviewDevice('desktop')}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-colors ${
                  previewDevice === 'desktop'
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.workspace.builder.desktopPreview}</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice('mobile')}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-colors ${
                  previewDevice === 'mobile'
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.workspace.builder.mobilePreview}</span>
              </button>
            </div>

            {(isDirty || activeWebsite.hasUnpublishedDraft) && (
              <button
                type="button"
                onClick={() => void handleDiscardDraft()}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                title="Revert unpublished draft edits"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Discard</span>
              </button>
            )}

            <button
              type="button"
              disabled={isSavingDraft || isPublishing}
              onClick={() => void handleSaveDraftClick()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-900 dark:text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSavingDraft ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5 text-blue-600" />
              )}
              <span>{t.workspace.builder.saveDraftBtn}</span>
            </button>

            <button
              type="button"
              disabled={isPublishing || isSavingDraft || isSuspended || isCancelled}
              onClick={() => void handlePublishUpdatesClick()}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isPublishing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              )}
              <span>
                {isSuspended
                  ? 'Suspended (Admin Hold)'
                  : isLive
                  ? t.workspace.builder.publishChangesBtn
                  : isPublishEligible
                  ? t.workspace.builder.payAndPublishBtn
                  : 'Save & Activate'}
              </span>
            </button>
          </div>
        </div>

        {/* 3-Column Studio Body: Category Rail (2 cols) + Live Preview Canvas (6 cols) + Inspector Panel (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          {/* COLUMN 1: CLEAN BEGINNER SECTION RAIL (2 cols) */}
          <nav
            aria-label="Website builder sections"
            className="lg:col-span-2 p-2.5 bg-slate-50/50 dark:bg-slate-900/50 flex lg:flex-col gap-1 overflow-x-auto"
          >
            {[
              { id: 'business', label: 'Business Info', icon: Building },
              { id: 'hero', label: 'Hero & Design', icon: Sparkles },
              { id: 'banner', label: 'Promo Banner', icon: Megaphone },
              {
                id: 'sections',
                label: `Sections (${editSections.filter((s) => s.enabled).length})`,
                icon: Layers,
              },
              ...(editorCaps.showEcommerceNav || unifiedWebsiteProducts.length > 0
                ? [
                    {
                      id: 'products',
                      label: `Product Showcase (${unifiedWebsiteProducts.length})`,
                      icon: ShoppingBag,
                    },
                  ]
                : []),
              {
                id: 'blog',
                label: `Blog (${publishedWebsiteBlogPosts.length})`,
                icon: BookOpen,
              },
              { id: 'location', label: 'Contact & Map', icon: MapPin },
              { id: 'animations', label: 'Effects', icon: Activity },
              { id: 'publish', label: 'Publish', icon: Globe },
            ].map((item) => {
              const Icon = item.icon;
              const active = editorTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setEditorTab(item.id as any)}
                  className={`min-h-[42px] px-3 py-2 rounded-xl flex items-center gap-2 text-xs whitespace-nowrap lg:whitespace-normal text-left transition-colors cursor-pointer shrink-0 lg:shrink ${
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold border border-blue-200/70 dark:border-blue-800/60'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 font-medium border border-transparent'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                    }`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* COLUMN 2: INTERACTIVE REAL-TIME PREVIEW CANVAS (6 cols desktop, order below/top as needed) */}
          <div className="lg:col-span-6 p-3 sm:p-5 bg-slate-100/80 dark:bg-slate-950/60 flex flex-col space-y-2.5 lg:order-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-1">
              <span className="font-medium">
                {t.workspace.builder.clickToEditHint}
              </span>
              <span className="font-mono text-slate-400">
                {editTemplateName || activeWebsite.templateName || 'Modern'}
              </span>
            </div>

            <div className="max-h-[760px] overflow-y-auto scrollbar-thin flex justify-center">
              <WebsitePreviewRenderer
                site={livePreviewSite}
                viewMode={previewDevice}
                showGraceBanner={isExpired}
                onSelectSection={(targetTab) => setEditorTab(targetTab)}
              />
            </div>
          </div>

          {/* COLUMN 3: CONTEXTUAL INSPECTOR PANEL (4 cols) */}
          <div className="lg:col-span-4 p-4 sm:p-5 space-y-5 max-h-[820px] overflow-y-auto scrollbar-thin text-xs lg:order-3">
            {/* TAB 1: HERO & PROMOTIONAL BANNER */}
            {editorTab === 'hero' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Hero Section &amp; Call-to-Action
                  </h3>

                  {/* Hero Image Upload */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block font-semibold text-slate-700 dark:text-slate-300">
                        Hero Image (Cloud Storage)
                      </label>
                      <span className="text-[11px] text-slate-500">
                        PNG, JPG, WEBP · Max 5 MB
                      </span>
                    </div>
                    {editHeroImageUrl ? (
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                        <img
                          src={sanitizeImageUrl(editHeroImageUrl)}
                          alt="Hero banner"
                          referrerPolicy="no-referrer"
                          className="w-full h-36 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer inline-flex items-center gap-1">
                            {uploadingKey === 'hero' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {uploadingKey === 'hero' ? 'Uploading...' : 'Replace Hero Image'}
                            </span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                void handleUploadImage(
                                  f,
                                  'heroes',
                                  'hero',
                                  setEditHeroImageUrl
                                );
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => void handleRemoveHeroImage()}
                            className="text-rose-600 font-semibold hover:underline cursor-pointer"
                          >
                            Remove Hero Image
                          </button>
                        </div>

                        {isLive && editHeroImageUrl !== (activeWebsite.heroImageUrl || '') && (
                          <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                              Saved to draft — publish to show on live website
                            </span>
                            <button
                              type="button"
                              disabled={isPublishing}
                              onClick={() => void handlePublishUpdatesClick()}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                            >
                              {isPublishing ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Send className="w-3 h-3" />
                              )}
                              <span>Publish Hero to Live Website</span>
                            </button>
                          </div>
                        )}

                        {isLive && editHeroImageUrl === (activeWebsite.heroImageUrl || '') && (
                          <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Live on https://{activeWebsite.fullDomainUrl}</span>
                          </p>
                        )}
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 cursor-pointer text-slate-600 dark:text-slate-300 font-semibold">
                        {uploadingKey === 'hero' ? (
                          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-blue-600" />
                        )}
                        <span>
                          {uploadingKey === 'hero'
                            ? 'Uploading to Storage...'
                            : 'Upload Hero Image (PNG/JPG/WEBP)'}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleUploadImage(
                              f,
                              'heroes',
                              'hero',
                              setEditHeroImageUrl
                            );
                          }}
                        />
                      </label>
                    )}

                    {heroUploadError && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{heroUploadError}</span>
                      </p>
                    )}
                    {heroUploadSuccess && !heroUploadError && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{heroUploadSuccess}</span>
                      </p>
                    )}
                  </div>

                  {/* Hero Layout Selector */}
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Hero Layout Style
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['split', 'centered', 'cover'] as const).map((layout) => (
                        <button
                          key={layout}
                          type="button"
                          onClick={() => {
                            setEditThemeSettings((prev) => ({ ...prev, heroLayout: layout }));
                            markDirty();
                          }}
                          className={`py-2 px-3 rounded-lg border font-semibold capitalize cursor-pointer ${
                            editThemeSettings.heroLayout === layout
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {layout}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Hero Heading
                    </label>
                    <input
                      type="text"
                      value={editHeadline}
                      onChange={(e) => {
                        setEditHeadline(e.target.value);
                        markDirty();
                      }}
                      placeholder="e.g. Curated Modern Apparel for Everyday Wear"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Hero Description
                    </label>
                    <textarea
                      rows={2}
                      value={editSubheadline}
                      onChange={(e) => {
                        setEditSubheadline(e.target.value);
                        markDirty();
                      }}
                      placeholder="Welcome visitors and highlight what you offer..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Primary CTA Text
                      </label>
                      <input
                        type="text"
                        value={editHeroCtaText}
                        onChange={(e) => {
                          setEditHeroCtaText(e.target.value);
                          markDirty();
                        }}
                        placeholder="Order on WhatsApp"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        CTA Destination (#anchor, whatsapp, or URL)
                      </label>
                      <input
                        type="text"
                        list="cta-destinations"
                        value={editHeroCtaLink}
                        onChange={(e) => {
                          setEditHeroCtaLink(e.target.value);
                          markDirty();
                        }}
                        placeholder="whatsapp or #services"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                      <datalist id="cta-destinations">
                        <option value="whatsapp">Direct WhatsApp Inquiry</option>
                        <option value="#services">Products / Catalog Section</option>
                        <option value="#contact">Contact Section</option>
                        <option value="#about">About Section</option>
                      </datalist>
                    </div>
                  </div>

                  <details className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 group">
                    <summary className="cursor-pointer list-none flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <span>More Hero Options (Secondary Button &amp; Image Styling)</span>
                      <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180" />
                    </summary>

                    <div className="pt-3.5 mt-3 border-t border-slate-200 dark:border-slate-700 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Secondary CTA Text (Optional)
                          </label>
                          <input
                            type="text"
                            value={editSecondaryCtaText}
                            onChange={(e) => {
                              setEditSecondaryCtaText(e.target.value);
                              markDirty();
                            }}
                            placeholder="View Offerings"
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Secondary CTA Destination
                          </label>
                          <input
                            type="text"
                            value={editSecondaryCtaLink}
                            onChange={(e) => {
                              setEditSecondaryCtaLink(e.target.value);
                              markDirty();
                            }}
                            placeholder="#services"
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                          />
                        </div>
                      </div>

                      {/* Image Positioning */}
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Image Focal Point / Positioning
                        </label>
                        <div className="grid grid-cols-5 gap-1.5 text-xs">
                          {(['center', 'top', 'bottom', 'left', 'right'] as const).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() => {
                                setEditThemeSettings((prev) => ({ ...prev, heroImagePosition: pos }));
                                markDirty();
                              }}
                              className={`py-1.5 px-2 rounded-lg border capitalize font-semibold transition-colors cursor-pointer ${
                                (editThemeSettings.heroImagePosition || 'center') === pos
                                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {pos}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Overlay Opacity */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Dark Overlay Opacity
                          </label>
                          <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                            {editThemeSettings.heroOverlayOpacity ?? 40}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          step="5"
                          value={editThemeSettings.heroOverlayOpacity ?? 40}
                          onChange={(e) => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              heroOverlayOpacity: Number(e.target.value),
                            }));
                            markDirty();
                          }}
                          className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer"
                        />
                        <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                          <span>Transparent (0%)</span>
                          <span>Balanced (40%)</span>
                          <span>Solid Dark (100%)</span>
                        </div>
                      </div>

                      {/* Image Brightness */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Image Brightness
                          </label>
                          <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                            {editThemeSettings.heroBrightness ?? 100}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min="50"
                          max="150"
                          step="5"
                          value={editThemeSettings.heroBrightness ?? 100}
                          onChange={(e) => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              heroBrightness: Number(e.target.value),
                            }));
                            markDirty();
                          }}
                          className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer"
                        />
                        <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                          <span>Dim (50%)</span>
                          <span>Normal (100%)</span>
                          <span>High (150%)</span>
                        </div>
                      </div>

                      {/* Hero Height */}
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Hero Height Dimension
                        </label>
                        <div className="grid grid-cols-4 gap-1.5 text-xs">
                          {([
                            { id: 'compact', label: 'Compact' },
                            { id: 'medium', label: 'Medium' },
                            { id: 'tall', label: 'Tall' },
                            { id: 'full', label: 'Full Screen' },
                          ] as const).map((h) => (
                            <button
                              key={h.id}
                              type="button"
                              onClick={() => {
                                setEditThemeSettings((prev) => ({ ...prev, heroHeight: h.id }));
                                markDirty();
                              }}
                              className={`py-1.5 px-2 rounded-lg border font-semibold transition-colors cursor-pointer ${
                                (editThemeSettings.heroHeight || 'medium') === h.id
                                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {h.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </details>
                </div>
              </div>
            )}

            {/* TAB 3: PROMOTIONAL BANNER */}
            {editorTab === 'banner' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Promotional Banner
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Configure high-converting announcements, seasonal sales, or coupon offers.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const existingBanner = editSections.find((s) => s.type === 'banner');
                      if (existingBanner) {
                        handleToggleSection(existingBanner.id);
                      } else {
                        handleAddSection('banner');
                      }
                    }}
                    className={`ui-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium text-xs cursor-pointer ${
                      editSections.some((s) => s.type === 'banner' && s.enabled)
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {editSections.some((s) => s.type === 'banner' && s.enabled) ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                        <span>Banner Enabled</span>
                      </>
                    ) : (
                      'Enable Banner'
                    )}
                  </button>
                </div>

                {/* Banner 4 Layouts */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Banner Layout Style
                  </label>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      { id: 'full', label: 'Full-Width Image', desc: 'Background cover with text overlay' },
                      { id: 'split', label: 'Split Image + Text', desc: 'Side-by-side card structure' },
                      { id: 'strip', label: 'Compact Strip', desc: 'Clean single-row highlight' },
                      { id: 'minimal', label: 'Minimal Text', desc: 'Announcement bar without image' },
                    ].map((lay) => (
                      <button
                        key={lay.id}
                        type="button"
                        onClick={() => {
                          setEditThemeSettings((prev) => ({ ...prev, bannerLayout: lay.id as any }));
                          markDirty();
                        }}
                        className={`p-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                          (editThemeSettings.bannerLayout || 'split') === lay.id
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100 ring-1 ring-blue-500'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="font-bold block text-xs">{lay.label}</span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                          {lay.desc}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Banner Image Upload (shown for layouts that support images) */}
                {editThemeSettings.bannerLayout !== 'minimal' && (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Banner Image
                    </label>
                    {editBannerImageUrl ? (
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                        <img
                          src={sanitizeImageUrl(editBannerImageUrl)}
                          alt="Promotional banner"
                          className="w-full h-28 rounded-lg object-cover"
                        />
                        <div className="flex items-center justify-between">
                          <label className="text-blue-600 font-semibold hover:underline cursor-pointer">
                            <span>Replace Banner Image</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                              className="hidden"
                              onChange={(e) =>
                                void handleUploadImage(
                                  e.target.files?.[0],
                                  'banners',
                                  'banner',
                                  (url) => {
                                    setEditBannerImageUrl(url);
                                    setEditSections((prev) =>
                                      prev.map((s) =>
                                        s.type === 'banner' ? { ...s, enabled: true, imageUrl: url } : s
                                      )
                                    );
                                  }
                                )
                              }
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setEditBannerImageUrl('');
                              markDirty();
                            }}
                            className="text-rose-600 font-semibold hover:underline cursor-pointer"
                          >
                            Remove Image
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 p-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 cursor-pointer text-slate-600 dark:text-slate-300 font-semibold">
                        {uploadingKey === 'banner' ? (
                          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                        ) : (
                          <Upload className="w-4 h-4 text-blue-600" />
                        )}
                        <span>Upload Banner Image</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                          className="hidden"
                          onChange={(e) =>
                            void handleUploadImage(
                              e.target.files?.[0],
                              'banners',
                              'banner',
                              (url) => {
                                setEditBannerImageUrl(url);
                                setEditSections((prev) =>
                                  prev.map((s) =>
                                    s.type === 'banner' ? { ...s, enabled: true, imageUrl: url } : s
                                  )
                                );
                              }
                            )
                          }
                        />
                      </label>
                    )}
                  </div>
                )}

                {/* Banner Colors & Alignment */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Background Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={editThemeSettings.bannerBgColor || '#F8FAFC'}
                        onChange={(e) => {
                          setEditThemeSettings((prev) => ({ ...prev, bannerBgColor: e.target.value }));
                          markDirty();
                        }}
                        className="w-7 h-7 rounded cursor-pointer border-0 p-0"
                      />
                      <input
                        type="text"
                        value={editThemeSettings.bannerBgColor || '#F8FAFC'}
                        onChange={(e) => {
                          setEditThemeSettings((prev) => ({ ...prev, bannerBgColor: e.target.value }));
                          markDirty();
                        }}
                        className="flex-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Text Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={editThemeSettings.bannerTextColor || '#0F172A'}
                        onChange={(e) => {
                          setEditThemeSettings((prev) => ({ ...prev, bannerTextColor: e.target.value }));
                          markDirty();
                        }}
                        className="w-7 h-7 rounded cursor-pointer border-0 p-0"
                      />
                      <input
                        type="text"
                        value={editThemeSettings.bannerTextColor || '#0F172A'}
                        onChange={(e) => {
                          setEditThemeSettings((prev) => ({ ...prev, bannerTextColor: e.target.value }));
                          markDirty();
                        }}
                        className="flex-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Text Alignment
                    </label>
                    <div className="grid grid-cols-3 gap-1 text-xs">
                      {(['left', 'center', 'right'] as const).map((al) => (
                        <button
                          key={al}
                          type="button"
                          onClick={() => {
                            setEditThemeSettings((prev) => ({ ...prev, bannerAlignment: al }));
                            markDirty();
                          }}
                          className={`py-1 rounded-lg border capitalize font-semibold transition-colors cursor-pointer ${
                            (editThemeSettings.bannerAlignment || 'left') === al
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {al}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      CTA Button Style
                    </label>
                    <div className="grid grid-cols-3 gap-1 text-xs">
                      {(['solid', 'outline', 'ghost'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            setEditThemeSettings((prev) => ({ ...prev, bannerCtaStyle: st }));
                            markDirty();
                          }}
                          className={`py-1 rounded-lg border capitalize font-semibold transition-colors cursor-pointer ${
                            (editThemeSettings.bannerCtaStyle || 'solid') === st
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Banner Content Inputs */}
                <div className="space-y-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Banner Heading
                    </label>
                    <input
                      type="text"
                      value={editBannerTitle}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditBannerTitle(val);
                        if (val.trim()) {
                          setEditSections((prev) =>
                            prev.map((s) => (s.type === 'banner' ? { ...s, enabled: true } : s))
                          );
                        }
                        markDirty();
                      }}
                      placeholder="e.g. Seasonal Clearance — Up to 30% Off on Selected Styles"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Subtitle / Promo Terms
                    </label>
                    <input
                      type="text"
                      value={editBannerSubtitle}
                      onChange={(e) => {
                        setEditBannerSubtitle(e.target.value);
                        markDirty();
                      }}
                      placeholder="e.g. Valid until stocks last. Free delivery inside Dhaka."
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        CTA Button Label
                      </label>
                      <input
                        type="text"
                        value={editBannerCtaText}
                        onChange={(e) => {
                          setEditBannerCtaText(e.target.value);
                          markDirty();
                        }}
                        placeholder="Shop Now"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        CTA Destination (#anchor / link)
                      </label>
                      <input
                        type="text"
                        value={editBannerCtaLink}
                        onChange={(e) => {
                          setEditBannerCtaLink(e.target.value);
                          markDirty();
                        }}
                        placeholder="#services or whatsapp"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: WEBSITE SECTIONS (ADD, REMOVE, REORDER, CUSTOMIZE) */}
            {editorTab === 'sections' && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Page Sections &amp; Layout Order
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Reorder sections up or down, toggle visibility, or add industry &amp; trust blocks.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyIndustrySectionsPreset}
                    className="px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold text-[11px] whitespace-nowrap cursor-pointer shrink-0"
                  >
                    Reset to Industry Preset
                  </button>
                </div>

                {!editorCaps.definition.usesEcommerceProductsPrimary && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      Edit {editorCaps.definition.itemPluralLabel.toLowerCase()} &amp; schedule items in your workspace:
                    </span>
                    <Link
                      to={editorCaps.primaryWorkspacePath}
                      className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Manage {editorCaps.definition.itemPluralLabel} →
                    </Link>
                  </div>
                )}

                {/* Add Section Buttons (Category-Recommended + Universal Blocks) */}
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(
                    new Set<WebsiteSectionType>([
                      ...editorCaps.definition.defaultSectionTypes.filter(
                        (t) => t !== 'hero' && t !== 'contact'
                      ),
                      ...(editorCaps.enabledAddons.has('online_store') ? (['products'] as WebsiteSectionType[]) : []),
                      ...(editorCaps.enabledAddons.has('appointments') ? (['booking_form'] as WebsiteSectionType[]) : []),
                      ...(editorCaps.enabledAddons.has('custom_builder') ? (['custom_section'] as WebsiteSectionType[]) : []),
                      'highlights',
                      'testimonials',
                      'faq',
                      'banner',
                      'about',
                      'blog',
                      'location',
                    ])
                  ).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => handleAddSection(type)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-blue-500 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3 text-blue-600" />
                      <span>{SECTION_TYPE_LABELS[type]}</span>
                    </button>
                  ))}
                </div>

                {/* Ordered Section List */}
                <div className="space-y-2.5">
                  {editSections.map((sec, idx) => {
                    const isExpanded = expandedSectionId === sec.id;
                    const canDelete = sec.type !== 'hero';

                    return (
                      <div
                        key={sec.id}
                        className={`rounded-xl border transition-colors ${
                          sec.enabled
                            ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                            : 'border-slate-200/60 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 opacity-65'
                        }`}
                      >
                        <div className="p-3 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedSectionId(isExpanded ? null : sec.id)}
                            className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <span className="text-[11px] font-mono text-slate-400">
                              0{idx + 1}.
                            </span>
                            <div className="truncate">
                              <span className="font-bold text-slate-900 dark:text-white block truncate">
                                {sec.title || SECTION_TYPE_LABELS[sec.type]}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {SECTION_TYPE_LABELS[sec.type]}
                              </span>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveSection(idx, 'up')}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                              title="Move section up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === editSections.length - 1}
                              onClick={() => handleMoveSection(idx, 'down')}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                              title="Move section down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleSection(sec.id)}
                              className={`p-1 rounded cursor-pointer ${
                                sec.enabled ? 'text-emerald-600' : 'text-slate-400'
                              }`}
                              title={sec.enabled ? 'Visible on website' : 'Hidden'}
                            >
                              {sec.enabled ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleRemoveSection(sec.id)}
                                className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Delete section"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setExpandedSectionId(isExpanded ? null : sec.id)}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="p-3.5 border-t border-slate-100 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-800/30">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                Section Heading
                              </label>
                              <input
                                type="text"
                                value={sec.type === 'hero' ? editHeadline : sec.title}
                                onChange={(e) => {
                                  if (sec.type === 'hero') {
                                    setEditHeadline(e.target.value);
                                    markDirty();
                                  } else {
                                    handleUpdateSectionField(sec.id, 'title', e.target.value);
                                  }
                                }}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
                            </div>

                            {sec.type !== 'about' && (
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  Subtitle
                                </label>
                                <input
                                  type="text"
                                  value={sec.type === 'hero' ? editSubheadline : sec.subtitle || ''}
                                  onChange={(e) => {
                                    if (sec.type === 'hero') {
                                      setEditSubheadline(e.target.value);
                                      markDirty();
                                    } else {
                                      handleUpdateSectionField(sec.id, 'subtitle', e.target.value);
                                    }
                                  }}
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                                />
                              </div>
                            )}

                            {sec.type === 'about' && (
                              <div className="space-y-2.5">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                    About Story Copy
                                  </label>
                                  <textarea
                                    rows={3}
                                    value={editAbout}
                                    onChange={(e) => {
                                      setEditAbout(e.target.value);
                                      handleUpdateSectionField(sec.id, 'content', e.target.value);
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                                  />
                                </div>

                                {/* Optional About Section Image */}
                                <div className="flex items-center justify-between gap-2">
                                  {sec.imageUrl ? (
                                    <div className="flex items-center gap-2">
                                      <img
                                        src={sanitizeImageUrl(sec.imageUrl)}
                                        alt="Section"
                                        className="w-12 h-10 rounded object-cover"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUpdateSectionField(sec.id, 'imageUrl', undefined)
                                        }
                                        className="text-rose-600 font-semibold text-[11px] cursor-pointer"
                                      >
                                        Remove Image
                                      </button>
                                    </div>
                                  ) : (
                                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-[11px] cursor-pointer">
                                      <Upload className="w-3 h-3 text-blue-600" />
                                      <span>Upload About Image</span>
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                                        className="hidden"
                                        onChange={(e) =>
                                          void handleUploadImage(
                                            e.target.files?.[0],
                                            'sections',
                                            `sec-${sec.id}`,
                                            (url) =>
                                              handleUpdateSectionField(sec.id, 'imageUrl', url)
                                          )
                                        }
                                      />
                                    </label>
                                  )}
                                </div>
                              </div>
                            )}

                            {/* Section Items Editor (Highlights / Testimonials / FAQ) */}
                            {(sec.type === 'highlights' ||
                              sec.type === 'testimonials' ||
                              sec.type === 'faq') && (
                              <div className="space-y-2.5 pt-1">
                                <div className="flex items-center justify-between">
                                  <span className="font-semibold text-[11px] text-slate-600 dark:text-slate-300">
                                    Entries ({(sec.items || []).length})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleAddSectionItem(sec.id)}
                                    className="text-blue-600 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>Add Entry</span>
                                  </button>
                                </div>

                                {(sec.items || []).map((it) => (
                                  <div
                                    key={it.id}
                                    className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <input
                                        type="text"
                                        value={it.title}
                                        onChange={(e) =>
                                          handleUpdateSectionItem(
                                            sec.id,
                                            it.id,
                                            'title',
                                            e.target.value
                                          )
                                        }
                                        placeholder={
                                          sec.type === 'faq' ? 'Question' : 'Title'
                                        }
                                        className="flex-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveSectionItem(sec.id, it.id)}
                                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                    <textarea
                                      rows={2}
                                      value={it.description || ''}
                                      onChange={(e) =>
                                        handleUpdateSectionItem(
                                          sec.id,
                                          it.id,
                                          'description',
                                          e.target.value
                                        )
                                      }
                                      placeholder={
                                        sec.type === 'faq'
                                          ? 'Answer...'
                                          : sec.type === 'testimonials'
                                          ? 'Customer quote...'
                                          : 'Highlight description...'
                                      }
                                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                                    />
                                    {sec.type === 'testimonials' && (
                                      <div className="grid grid-cols-2 gap-2">
                                        <input
                                          type="text"
                                          value={it.author || ''}
                                          onChange={(e) =>
                                            handleUpdateSectionItem(
                                              sec.id,
                                              it.id,
                                              'author',
                                              e.target.value
                                            )
                                          }
                                          placeholder="Customer Name"
                                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                                        />
                                        <input
                                          type="text"
                                          value={it.role || ''}
                                          onChange={(e) =>
                                            handleUpdateSectionItem(
                                              sec.id,
                                              it.id,
                                              'role',
                                              e.target.value
                                            )
                                          }
                                          placeholder="City / Role"
                                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                                        />
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: PRODUCT SHOWCASE (AUTO-SYNCED FROM SINGLE PRODUCTS SECTION) */}
            {editorTab === 'products' && (() => {
              const productsSection = editSections.find((s) => s.type === 'products');
              return (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Product Showcase
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Products are managed exclusively in the Products section and sync here automatically for storefront display.
                      </p>
                    </div>
                    <Link
                      to="/dashboard/products"
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs inline-flex items-center gap-1 shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Manage Products</span>
                    </Link>
                  </div>

                  {/* Showcase Presentation Settings */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        Showcase Section Presentation
                      </span>
                      {productsSection && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={productsSection.enabled}
                            onChange={() => handleToggleSection(productsSection.id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          <span>Show section on site</span>
                        </label>
                      )}
                    </div>

                    {productsSection && (
                      <div className="space-y-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            Showcase Heading
                          </label>
                          <input
                            type="text"
                            value={productsSection.title}
                            onChange={(e) =>
                              handleUpdateSectionField(productsSection.id, 'title', e.target.value)
                            }
                            placeholder="Featured Products & Offerings"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            Showcase Subtitle
                          </label>
                          <input
                            type="text"
                            value={productsSection.subtitle || ''}
                            onChange={(e) =>
                              handleUpdateSectionField(productsSection.id, 'subtitle', e.target.value)
                            }
                            placeholder="Explore our current catalog of products and services."
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Default Sort Order
                        </label>
                        <select
                          value={editThemeSettings.productShowcaseDefaultSort || 'custom'}
                          onChange={(e) => {
                            const val = e.target.value as NonNullable<
                              WebsiteThemeSettings['productShowcaseDefaultSort']
                            >;
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              productShowcaseDefaultSort: val,
                            }));
                            markDirty();
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                        >
                          <option value="custom">Custom Showcase Order</option>
                          <option value="featured">Featured First</option>
                          <option value="newest">Newest First</option>
                          <option value="price-low">Price: Low to High</option>
                          <option value="price-high">Price: High to Low</option>
                          <option value="name">Name: A to Z</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Desktop Grid Layout
                        </label>
                        <select
                          value={String(editThemeSettings.productShowcaseColumns === 2 ? 2 : 3)}
                          onChange={(e) => {
                            const cols = Number(e.target.value) === 2 ? 2 : 3;
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              productShowcaseColumns: cols,
                            }));
                            markDirty();
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                        >
                          <option value="3">3 Columns (Standard)</option>
                          <option value="2">2 Columns (Large Cards)</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Auto-Synced Products List (Presentation Controls Only) */}
                  {websiteDbProducts.length === 0 && unmigratedLegacyItems.length === 0 ? (
                    <div className="p-8 text-center rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 space-y-2.5">
                      <ShoppingBag className="w-7 h-7 text-slate-400 mx-auto" />
                      <p className="font-semibold text-slate-700 dark:text-slate-300">
                        No store products available yet
                      </p>
                      <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                        Add products, pricing, images, and inventory in your dedicated Products section — they will appear here automatically.
                      </p>
                      <Link
                        to="/dashboard/products"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Products in Products Section</span>
                      </Link>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {websiteDbProducts.map((p, dbIdx) => {
                        const visible =
                          p.isVisible !== false &&
                          p.status === 'active' &&
                          (!p.websiteId || p.websiteId === activeWebsite.id);
                        return (
                          <div
                            key={p.id}
                            className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                              visible
                                ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                                : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200/60 dark:border-slate-800 opacity-70'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {p.image ? (
                                <img
                                  src={sanitizeImageUrl(p.image)}
                                  alt={p.name}
                                  className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                                  <ShoppingBag className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 dark:text-white truncate">
                                  {p.name}
                                </div>
                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                                    ৳{(p.discountPrice ?? p.price).toLocaleString()}
                                  </span>
                                  {typeof p.discountPrice === 'number' && p.discountPrice < p.price && (
                                    <span className="font-mono line-through text-slate-400">
                                      ৳{p.price.toLocaleString()}
                                    </span>
                                  )}
                                  <span>·</span>
                                  <span>{p.stock > 0 ? `${p.stock} in stock` : 'Out of stock'}</span>
                                  <span>·</span>
                                  <span className={visible ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                                    {visible ? 'Shown on storefront' : 'Hidden'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={dbIdx === 0}
                                onClick={() => void handleMoveDbProduct(dbIdx, 'up')}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                title="Move up in showcase"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={dbIdx === websiteDbProducts.length - 1}
                                onClick={() => void handleMoveDbProduct(dbIdx, 'down')}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                title="Move down in showcase"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleDbProductVisibility(p)}
                                className={`p-1.5 rounded-lg cursor-pointer ${
                                  visible
                                    ? 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                    : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                                title={visible ? 'Hide from storefront' : 'Show in storefront'}
                              >
                                {visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleDbProductFeatured(p)}
                                className={`p-1.5 rounded-lg cursor-pointer ${
                                  p.isFeatured
                                    ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                    : 'text-slate-300 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                                title={
                                  p.isFeatured
                                    ? 'Featured in showcase (click to unfeature)'
                                    : 'Mark as Featured'
                                }
                              >
                                <Star className={`w-4 h-4 ${p.isFeatured ? 'fill-amber-400' : ''}`} />
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {unmigratedLegacyItems.map(({ item, idx }, listIdx) => {
                        const visible = item.isVisible !== false;
                        return (
                          <div
                            key={item.id || idx}
                            className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                              visible
                                ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                                : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200/60 dark:border-slate-800 opacity-65'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {item.imageUrl ? (
                                <img
                                  src={sanitizeImageUrl(item.imageUrl)}
                                  alt={item.name}
                                  className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                                  <ShoppingBag className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 dark:text-white truncate">
                                  {item.name}
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                                  {item.price && (
                                    <span className="font-mono font-semibold text-blue-600">
                                      {item.price}
                                    </span>
                                  )}
                                  <span>·</span>
                                  <span>{visible ? 'Shown on storefront' : 'Hidden'}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={listIdx === 0}
                                onClick={() => handleMoveLegacyProduct(idx, 'up')}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                title="Move up"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={listIdx === unmigratedLegacyItems.length - 1}
                                onClick={() => handleMoveLegacyProduct(idx, 'down')}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                title="Move down"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleLegacyProductVisibility(idx)}
                                className={`p-1.5 rounded-lg cursor-pointer ${
                                  visible ? 'text-emerald-600' : 'text-slate-400'
                                }`}
                                title={visible ? 'Hide from storefront' : 'Show in storefront'}
                              >
                                {visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                    <span>Add, edit, delete, or restock items:</span>
                    <Link
                      to="/dashboard/products"
                      className="text-blue-600 dark:text-blue-400 font-semibold hover:underline inline-flex items-center gap-1"
                    >
                      <span>Go to Products &amp; Inventory</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              );
            })()}

            {/* TAB 1: BUSINESS INFO, BRANDING, THEME & DOMAIN */}
            {editorTab === 'business' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Business Profile &amp; Core Identity
                  </h3>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Business Name *
                    </label>
                    <input
                      type="text"
                      value={editBusinessName}
                      onChange={(e) => {
                        setEditBusinessName(e.target.value);
                        markDirty();
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Business Industry Category
                    </label>
                    <select
                      value={editNiche}
                      onChange={(e) => {
                        const nextNiche = normalizeBusinessNiche(e.target.value);
                        const nextDef = BUSINESS_CAPABILITY_REGISTRY[nextNiche];
                        setEditNiche(nextNiche);
                        setEditBusinessWorkspace((prev) => ({
                          ...createDefaultBusinessWorkspace(nextNiche),
                          ...prev,
                          primaryModule: nextDef.primaryModule,
                          enabledModules: Array.from(new Set([nextDef.primaryModule, ...(nextDef.defaultEnabledModules || [])])),
                        }));
                        markDirty();
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      {CATEGORY_SPECS.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                    <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>Primary workspace: <strong className="text-slate-700 dark:text-slate-300">{editorCaps.definition.label}</strong></span>
                      {!editorCaps.definition.usesEcommerceProductsPrimary && (
                        <Link
                          to={editorCaps.primaryWorkspacePath}
                          className="font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                        >
                          Open Workspace →
                        </Link>
                      )}
                    </div>
                  </div>
                </div>

                {/* Composable Business Modules & Add-ons */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="block font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wider">
                      Composable Website Add-ons
                    </label>
                    <span className="text-[11px] text-slate-400">Multi-module</span>
                  </div>
                  <div className="space-y-2">
                    {MODULE_ADDON_OPTIONS.map((opt) => {
                      const isChecked =
                        opt.id === 'blog'
                          ? editBlogConfig.enabled
                          : (editBusinessWorkspace.enabledAddons || []).includes(opt.id);
                      return (
                        <label
                          key={opt.id}
                          className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 cursor-pointer hover:border-blue-400 transition-colors"
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleEditorAddon(opt.id)}
                            className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          <div className="min-w-0">
                            <span className="block font-semibold text-slate-900 dark:text-white text-xs">
                              {opt.label}
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                              {opt.desc}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Business Logo Upload */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="block font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wider">
                    Business Logo (Separate from Hero Cover)
                  </label>
                  {editLogoUrl ? (
                    <div className="flex items-center gap-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <img
                        src={sanitizeImageUrl(editLogoUrl)}
                        alt="Business logo"
                        className="w-14 h-14 rounded-xl object-contain bg-white p-1 border border-slate-200"
                      />
                      <div className="space-y-1.5">
                        <label className="text-blue-600 font-semibold hover:underline cursor-pointer block">
                          <span>
                            {uploadingKey === 'logo' ? 'Uploading...' : 'Replace Logo'}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                            className="hidden"
                            onChange={(e) =>
                              void handleUploadImage(
                                e.target.files?.[0],
                                'logos',
                                'logo',
                                setEditLogoUrl
                              )
                            }
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setEditLogoUrl('');
                            markDirty();
                          }}
                          className="text-rose-600 font-semibold hover:underline cursor-pointer block"
                        >
                          Remove Logo
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label className="flex items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 cursor-pointer text-slate-600 dark:text-slate-300 font-semibold">
                      {uploadingKey === 'logo' ? (
                        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                      ) : (
                        <Upload className="w-4 h-4 text-blue-600" />
                      )}
                      <span>Upload Business Logo (PNG/JPG/SVG)</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                        className="hidden"
                        onChange={(e) =>
                          void handleUploadImage(
                            e.target.files?.[0],
                            'logos',
                            'logo',
                            setEditLogoUrl
                          )
                        }
                      />
                    </label>
                  )}
                </div>

                {/* Theme Palette & Custom Colors */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <label className="block font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wider">
                    Storefront Color Palette &amp; Accents
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {THEME_PALETTES.map((pal) => (
                      <button
                        key={pal.id}
                        type="button"
                        onClick={() => {
                          setEditBrandColor(pal.brandColor);
                          setEditThemeSettings((prev) => ({
                            ...prev,
                            primaryColor: pal.brandColor,
                            backgroundColor: pal.bgColor,
                            textColor: pal.textColor,
                          }));
                          markDirty();
                        }}
                        className={`p-2.5 rounded-xl border text-left flex items-center gap-2.5 cursor-pointer ${
                          editBrandColor.toLowerCase() === pal.brandColor.toLowerCase()
                            ? 'border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/40 dark:bg-blue-950/30'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="w-5 h-5 rounded-full shrink-0"
                          style={{ backgroundColor: pal.brandColor }}
                        />
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {pal.name}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Brand Primary Color
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={editBrandColor}
                          onChange={(e) => {
                            setEditBrandColor(e.target.value);
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              primaryColor: e.target.value,
                            }));
                            markDirty();
                          }}
                          className="w-8 h-8 rounded cursor-pointer border-0 p-0"
                        />
                        <input
                          type="text"
                          value={editBrandColor}
                          onChange={(e) => {
                            setEditBrandColor(e.target.value);
                            markDirty();
                          }}
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Store Background
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={editThemeSettings.backgroundColor || '#FFFFFF'}
                          onChange={(e) => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              backgroundColor: e.target.value,
                            }));
                            markDirty();
                          }}
                          className="w-8 h-8 rounded cursor-pointer border-0 p-0"
                        />
                        <input
                          type="text"
                          value={editThemeSettings.backgroundColor || '#FFFFFF'}
                          onChange={(e) => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              backgroundColor: e.target.value,
                            }));
                            markDirty();
                          }}
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Typography & Button Style */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Typography Font Family
                    </label>
                    <select
                      value={editThemeSettings.fontStyle || 'modern'}
                      onChange={(e) => {
                        setEditThemeSettings((prev) => ({
                          ...prev,
                          fontStyle: e.target.value as any,
                        }));
                        markDirty();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                    >
                      <option value="modern">Modern Sans (Clean)</option>
                      <option value="editorial">Editorial Serif (Luxury)</option>
                      <option value="bold">Bold Geometric</option>
                      <option value="minimal">Clean Minimal</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Button Corner Shape
                    </label>
                    <select
                      value={editThemeSettings.buttonStyle || 'rounded'}
                      onChange={(e) => {
                        setEditThemeSettings((prev) => ({
                          ...prev,
                          buttonStyle: e.target.value as any,
                        }));
                        markDirty();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                    >
                      <option value="rounded">Rounded Corners (8px)</option>
                      <option value="pill">Pill Capsule</option>
                      <option value="sharp">Sharp Square (0px)</option>
                    </select>
                  </div>
                </div>

                {/* Social Profiles */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wider">
                    Social Media Profiles
                  </h4>
                  <input
                    type="url"
                    value={editSocialFacebook}
                    onChange={(e) => {
                      setEditSocialFacebook(e.target.value);
                      markDirty();
                    }}
                    placeholder="Facebook URL (https://facebook.com/...)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <input
                    type="url"
                    value={editSocialInstagram}
                    onChange={(e) => {
                      setEditSocialInstagram(e.target.value);
                      markDirty();
                    }}
                    placeholder="Instagram URL (https://instagram.com/...)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <input
                    type="url"
                    value={editSocialTwitter}
                    onChange={(e) => {
                      setEditSocialTwitter(e.target.value);
                      markDirty();
                    }}
                    placeholder="Twitter / X URL (https://x.com/...)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <input
                    type="url"
                    value={editSocialLinkedin}
                    onChange={(e) => {
                      setEditSocialLinkedin(e.target.value);
                      markDirty();
                    }}
                    placeholder="LinkedIn URL (https://linkedin.com/...)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <input
                    type="url"
                    value={editSocialYoutube}
                    onChange={(e) => {
                      setEditSocialYoutube(e.target.value);
                      markDirty();
                    }}
                    placeholder="YouTube URL (https://youtube.com/...)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                </div>

                {/* Custom Business Links */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 text-xs uppercase tracking-wider">
                      <Link2 className="w-3.5 h-3.5 text-blue-600" />
                      <span>Footer Policy &amp; Custom Links</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        setEditCustomLinks((prev) => [
                          ...prev,
                          { id: `cl-${Date.now()}`, label: '', url: '' },
                        ]);
                        markDirty();
                      }}
                      className="text-blue-600 font-semibold hover:underline cursor-pointer text-xs"
                    >
                      + Add Link
                    </button>
                  </div>

                  {editCustomLinks.map((link, idx) => (
                    <div key={link.id} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={link.label}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEditCustomLinks((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, label: val } : l))
                          );
                          markDirty();
                        }}
                        placeholder="Label (e.g. Return Policy)"
                        className="w-2/5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                      />
                      <input
                        type="text"
                        value={link.url}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEditCustomLinks((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, url: val } : l))
                          );
                          markDirty();
                        }}
                        placeholder="https://..."
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setEditCustomLinks((prev) => prev.filter((_, i) => i !== idx));
                          markDirty();
                        }}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Custom Domain */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wider">
                    Optional Custom Domain
                  </h4>
                  <input
                    type="text"
                    value={editCustomDomain}
                    onChange={(e) => {
                      setEditCustomDomain(e.target.value);
                      markDirty();
                    }}
                    placeholder="e.g. www.yourbusiness.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                  />
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                    <p>
                      <strong>Included Free:</strong>{' '}
                      <code className="font-mono text-blue-600">{activeWebsite.fullDomainUrl}</code> + GoAMAAS Hosting.
                    </p>
                    <p>
                      <strong>Custom Domain DNS:</strong> Point a <code className="font-mono">CNAME</code> record for <code className="font-mono">www</code> to <code className="font-mono">cname.amaas.xyz</code>.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 6: LOCATION & CONTACT */}
            {editorTab === 'location' && (
              <div className="space-y-5">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Location, Branches &amp; Google Maps Preview
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Configure your primary location and any branch offices. When your Find Us section is enabled, all supported Google Maps links and coordinates render an interactive map there.
                  </p>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Location / Place Title (Optional)
                    </label>
                    <input
                      type="text"
                      value={editThemeSettings.location?.placeName || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditThemeSettings((prev) => ({
                          ...prev,
                          location: {
                            ...(prev.location || { address: editAddress, mapsShareUrl: '', showMap: true }),
                            placeName: val,
                          },
                        }));
                        markDirty();
                      }}
                      placeholder={editBusinessName || 'Main Store / Head Office'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Physical Store / Office Address
                    </label>
                    <textarea
                      rows={2}
                      value={editAddress}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditAddress(val);
                        setEditThemeSettings((prev) => ({
                          ...prev,
                          location: {
                            ...(prev.location || { mapsShareUrl: '', showMap: true }),
                            address: val,
                          },
                        }));
                        markDirty();
                      }}
                      placeholder="e.g. Level 4, Plot 12, Road 5, Block C, Banani, Dhaka 1213"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs"
                    />
                  </div>

                  {/* Google Maps Integration */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-rose-600" />
                        <span className="font-bold text-slate-900 dark:text-white text-xs">
                          Google Maps Link &amp; Coordinates
                        </span>
                      </div>
                      <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-600 dark:text-slate-400 font-medium">
                        <input
                          type="checkbox"
                          checked={editThemeSettings.location?.showMap !== false}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              location: {
                                ...(prev.location || { address: editAddress, mapsShareUrl: '' }),
                                showMap: checked,
                              },
                            }));
                            markDirty();
                          }}
                          className="rounded text-blue-600 focus:ring-blue-500"
                        />
                        <span>Show Interactive Map on Site</span>
                      </label>
                    </div>

                    <div>
                      <input
                        type="url"
                        value={editThemeSettings.location?.mapsShareUrl || ''}
                        onChange={(e) => {
                          const rawVal = e.target.value;
                          const norm = validateAndNormalizeGoogleMapsUrl(rawVal);
                          setMapResolveNotice(null);
                          setEditThemeSettings((prev) => ({
                            ...prev,
                            location: {
                              ...(prev.location || { address: editAddress, showMap: true }),
                              mapsShareUrl: rawVal,
                              resolvedMapUrl: norm.isShortLink ? prev.location?.resolvedMapUrl : norm.normalizedUrl,
                              latitude:
                                norm.valid && typeof norm.latitude === 'number'
                                  ? norm.latitude
                                  : !rawVal.trim()
                                  ? undefined
                                  : prev.location?.latitude,
                              longitude:
                                norm.valid && typeof norm.longitude === 'number'
                                  ? norm.longitude
                                  : !rawVal.trim()
                                  ? undefined
                                  : prev.location?.longitude,
                              placeName:
                                prev.location?.placeName || norm.placeName || undefined,
                            },
                          }));
                          markDirty();

                          if (norm.valid && norm.isShortLink && norm.normalizedUrl) {
                            const targetShort = norm.normalizedUrl;
                            setIsResolvingMapUrl(true);
                            void resolveGoogleMapsShortUrl(targetShort)
                              .then((resolved) => {
                                if (resolved.ok) {
                                  setEditThemeSettings((curr) => {
                                    if ((curr.location?.mapsShareUrl || '').trim() !== rawVal.trim()) {
                                      return curr;
                                    }
                                    return {
                                      ...curr,
                                      location: {
                                        ...(curr.location || { address: editAddress, showMap: true }),
                                        resolvedMapUrl: resolved.resolvedUrl || curr.location?.resolvedMapUrl,
                                        latitude:
                                          typeof resolved.latitude === 'number'
                                            ? resolved.latitude
                                            : curr.location?.latitude,
                                        longitude:
                                          typeof resolved.longitude === 'number'
                                            ? resolved.longitude
                                            : curr.location?.longitude,
                                        placeName:
                                          curr.location?.placeName || resolved.placeName || undefined,
                                      },
                                    };
                                  });
                                  setMapResolveNotice(
                                    typeof resolved.latitude === 'number'
                                      ? 'Short share link automatically resolved to exact map coordinates.'
                                      : 'Short share link resolved.'
                                  );
                                } else {
                                  setMapResolveNotice(resolved.error || null);
                                }
                              })
                              .finally(() => setIsResolvingMapUrl(false));
                          }
                        }}
                        placeholder="Paste Google Maps share, place, search, or embed URL..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono text-xs"
                      />
                      <p className="text-[10px] text-slate-400 mt-1">
                        Supports maps.app.goo.gl share links, goo.gl/maps, full Google Maps place/search URLs, embed URLs, or coordinates below.
                      </p>
                    </div>

                    {/* Latitude & Longitude Fine-Tuning */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Latitude (Optional)
                        </label>
                        <input
                          type="number"
                          step="any"
                          min={-90}
                          max={90}
                          value={
                            typeof editThemeSettings.location?.latitude === 'number'
                              ? editThemeSettings.location.latitude
                              : ''
                          }
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            const num = raw === '' ? undefined : Number(raw);
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              location: {
                                ...(prev.location || { address: editAddress, showMap: true }),
                                latitude:
                                  typeof num === 'number' && Number.isFinite(num) && num >= -90 && num <= 90
                                    ? num
                                    : undefined,
                              },
                            }));
                            markDirty();
                          }}
                          placeholder="e.g. 23.7937"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Longitude (Optional)
                        </label>
                        <input
                          type="number"
                          step="any"
                          min={-180}
                          max={180}
                          value={
                            typeof editThemeSettings.location?.longitude === 'number'
                              ? editThemeSettings.location.longitude
                              : ''
                          }
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            const num = raw === '' ? undefined : Number(raw);
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              location: {
                                ...(prev.location || { address: editAddress, showMap: true }),
                                longitude:
                                  typeof num === 'number' && Number.isFinite(num) && num >= -180 && num <= 180
                                    ? num
                                    : undefined,
                              },
                            }));
                            markDirty();
                          }}
                          placeholder="e.g. 90.4066"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono text-xs"
                        />
                      </div>
                    </div>

                    {/* Map Display Height & Zoom */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Map Height
                        </label>
                        <select
                          value={editThemeSettings.location?.mapHeight || 350}
                          onChange={(e) => {
                            const heightVal = Number(e.target.value) || 350;
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              location: {
                                ...(prev.location || { address: editAddress, showMap: true }),
                                mapHeight: heightVal,
                              },
                            }));
                            markDirty();
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                        >
                          <option value={280}>Compact (280px)</option>
                          <option value={350}>Standard (350px)</option>
                          <option value={420}>Tall (420px)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Map Zoom Level
                        </label>
                        <select
                          value={editThemeSettings.location?.zoomLevel || 15}
                          onChange={(e) => {
                            const zoomVal = Number(e.target.value) || 15;
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              location: {
                                ...(prev.location || { address: editAddress, showMap: true }),
                                zoomLevel: zoomVal,
                              },
                            }));
                            markDirty();
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                        >
                          <option value={12}>City Overview (12x)</option>
                          <option value={14}>Neighborhood (14x)</option>
                          <option value={15}>Street View (15x)</option>
                          <option value={17}>Building Pin (17x)</option>
                        </select>
                      </div>
                    </div>

                    {/* Maps Validation Feedback */}
                    {(Boolean(editThemeSettings.location?.mapsShareUrl) || isResolvingMapUrl || mapResolveNotice) && (() => {
                      const rawShare = editThemeSettings.location?.mapsShareUrl || '';
                      const res = rawShare ? validateAndNormalizeGoogleMapsUrl(rawShare) : null;
                      const dirUrl = buildGoogleMapsDirectionsUrl({
                        address: editAddress,
                        mapsShareUrl: rawShare,
                        resolvedMapUrl: editThemeSettings.location?.resolvedMapUrl,
                        businessName: editBusinessName,
                        placeName: editThemeSettings.location?.placeName,
                        latitude: editThemeSettings.location?.latitude,
                        longitude: editThemeSettings.location?.longitude,
                      });
                      return (
                        <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {isResolvingMapUrl ? (
                              <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-medium">
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                <span>Resolving Google Maps short link...</span>
                              </div>
                            ) : res && res.valid ? (
                              <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Valid Google Maps link detected</span>
                                {typeof editThemeSettings.location?.latitude === 'number' &&
                                  typeof editThemeSettings.location?.longitude === 'number' && (
                                    <span className="font-mono text-[10px] bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-200">
                                      ({editThemeSettings.location.latitude.toFixed(4)}, {editThemeSettings.location.longitude.toFixed(4)})
                                    </span>
                                  )}
                              </div>
                            ) : res ? (
                              <div className="flex items-center gap-1 text-amber-600 dark:text-amber-400 text-[11px]">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>{res.error || 'Enter a valid Google Maps URL'}</span>
                              </div>
                            ) : null}

                            {dirUrl && (
                              <a
                                href={dirUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-semibold hover:underline text-[11px]"
                              >
                                <Navigation className="w-3 h-3" />
                                <span>Test Directions Link</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            )}
                          </div>
                          {mapResolveNotice && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {mapResolveNotice}
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {/* Live Embedded Map Preview Inside Dashboard Location Tab */}
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Live Map Preview
                      </span>
                      <GoogleMapsPreview
                        variant="editor"
                        location={editThemeSettings.location}
                        address={editAddress}
                        businessName={editBusinessName}
                        brandColor={editBrandColor}
                        showDirectionsButton={false}
                        onResolvedShortLink={(resolved) => {
                          if (!resolved.ok) return;
                          setEditThemeSettings((curr) => ({
                            ...curr,
                            location: {
                              ...(curr.location || { address: editAddress, showMap: true }),
                              resolvedMapUrl: resolved.resolvedUrl || curr.location?.resolvedMapUrl,
                              latitude:
                                typeof resolved.latitude === 'number'
                                  ? resolved.latitude
                                  : curr.location?.latitude,
                              longitude:
                                typeof resolved.longitude === 'number'
                                  ? resolved.longitude
                                  : curr.location?.longitude,
                            },
                          }));
                        }}
                      />
                    </div>
                  </div>

                  {/* Additional Branch Locations */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="font-bold text-slate-900 dark:text-white text-xs">
                          Additional Branch Locations
                        </h4>
                        <p className="text-[10px] text-slate-500">
                          Showcase multiple outlets or offices, each with its own live Google Map.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const newBranch: WebsiteBranchLocation = {
                            id: `branch-${Date.now()}`,
                            name: `Branch ${(editThemeSettings.location?.branches?.length || 0) + 2}`,
                            address: '',
                            mapsShareUrl: '',
                            showMap: true,
                          };
                          setEditThemeSettings((prev) => ({
                            ...prev,
                            location: {
                              ...(prev.location || { address: editAddress, showMap: true }),
                              branches: [...(prev.location?.branches || []), newBranch],
                            },
                          }));
                          markDirty();
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Branch</span>
                      </button>
                    </div>

                    {(editThemeSettings.location?.branches || []).length > 0 && (
                      <div className="space-y-3">
                        {(editThemeSettings.location?.branches || []).map((branch, idx) => (
                          <div
                            key={branch.id}
                            className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                                Branch #{idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditThemeSettings((prev) => ({
                                    ...prev,
                                    location: {
                                      ...(prev.location || { address: editAddress, showMap: true }),
                                      branches: (prev.location?.branches || []).filter(
                                        (b) => b.id !== branch.id
                                      ),
                                    },
                                  }));
                                  markDirty();
                                }}
                                className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                                title="Remove branch"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <input
                              type="text"
                              value={branch.name}
                              onChange={(e) => {
                                const val = e.target.value;
                                setEditThemeSettings((prev) => ({
                                  ...prev,
                                  location: {
                                    ...(prev.location || { address: editAddress, showMap: true }),
                                    branches: (prev.location?.branches || []).map((b) =>
                                      b.id === branch.id ? { ...b, name: val } : b
                                    ),
                                  },
                                }));
                                markDirty();
                              }}
                              placeholder="Branch name (e.g. Dhanmondi Flagship)"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                            />

                            <input
                              type="text"
                              value={branch.address || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setEditThemeSettings((prev) => ({
                                  ...prev,
                                  location: {
                                    ...(prev.location || { address: editAddress, showMap: true }),
                                    branches: (prev.location?.branches || []).map((b) =>
                                      b.id === branch.id ? { ...b, address: val } : b
                                    ),
                                  },
                                }));
                                markDirty();
                              }}
                              placeholder="Branch street address"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                            />

                            <div className="grid grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={branch.phone || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setEditThemeSettings((prev) => ({
                                    ...prev,
                                    location: {
                                      ...(prev.location || { address: editAddress, showMap: true }),
                                      branches: (prev.location?.branches || []).map((b) =>
                                        b.id === branch.id ? { ...b, phone: val } : b
                                      ),
                                    },
                                  }));
                                  markDirty();
                                }}
                                placeholder="Branch phone (optional)"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                              />
                              <input
                                type="text"
                                value={branch.hours || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setEditThemeSettings((prev) => ({
                                    ...prev,
                                    location: {
                                      ...(prev.location || { address: editAddress, showMap: true }),
                                      branches: (prev.location?.branches || []).map((b) =>
                                        b.id === branch.id ? { ...b, hours: val } : b
                                      ),
                                    },
                                  }));
                                  markDirty();
                                }}
                                placeholder="Hours (e.g. 10AM-9PM)"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                              />
                            </div>

                            <input
                              type="url"
                              value={branch.mapsShareUrl || ''}
                              onChange={(e) => {
                                const rawUrl = e.target.value;
                                const norm = validateAndNormalizeGoogleMapsUrl(rawUrl);
                                setEditThemeSettings((prev) => ({
                                  ...prev,
                                  location: {
                                    ...(prev.location || { address: editAddress, showMap: true }),
                                    branches: (prev.location?.branches || []).map((b) =>
                                      b.id === branch.id
                                        ? {
                                            ...b,
                                            mapsShareUrl: rawUrl,
                                            resolvedMapUrl: norm.isShortLink
                                              ? b.resolvedMapUrl
                                              : norm.normalizedUrl,
                                            latitude:
                                              norm.valid && typeof norm.latitude === 'number'
                                                ? norm.latitude
                                                : b.latitude,
                                            longitude:
                                              norm.valid && typeof norm.longitude === 'number'
                                                ? norm.longitude
                                                : b.longitude,
                                          }
                                        : b
                                    ),
                                  },
                                }));
                                markDirty();

                                if (norm.valid && norm.isShortLink && norm.normalizedUrl) {
                                  setResolvingBranchId(branch.id);
                                  void resolveGoogleMapsShortUrl(norm.normalizedUrl)
                                    .then((resolved) => {
                                      if (!resolved.ok) return;
                                      setEditThemeSettings((curr) => ({
                                        ...curr,
                                        location: {
                                          ...(curr.location || { address: editAddress, showMap: true }),
                                          branches: (curr.location?.branches || []).map((b) =>
                                            b.id === branch.id
                                              ? {
                                                  ...b,
                                                  resolvedMapUrl:
                                                    resolved.resolvedUrl || b.resolvedMapUrl,
                                                  latitude:
                                                    typeof resolved.latitude === 'number'
                                                      ? resolved.latitude
                                                      : b.latitude,
                                                  longitude:
                                                    typeof resolved.longitude === 'number'
                                                      ? resolved.longitude
                                                      : b.longitude,
                                                }
                                              : b
                                          ),
                                        },
                                      }));
                                    })
                                    .finally(() => setResolvingBranchId(null));
                                }
                              }}
                              placeholder="Branch Google Maps URL (optional)"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                            />
                            {resolvingBranchId === branch.id && (
                              <p className="text-[10px] text-blue-600 flex items-center gap-1">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Resolving branch Google Maps link...</span>
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Direct Contact Numbers & Email */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wider">
                      Direct Customer Contact Channels
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Phone Number
                        </label>
                        <input
                          type="text"
                          value={editPhone}
                          onChange={(e) => {
                            setEditPhone(e.target.value);
                            markDirty();
                          }}
                          placeholder="+880 1..."
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          WhatsApp Number
                        </label>
                        <input
                          type="text"
                          value={editWhatsapp}
                          onChange={(e) => {
                            setEditWhatsapp(e.target.value);
                            markDirty();
                          }}
                          placeholder="+880 1..."
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Business Email Address
                      </label>
                      <input
                        type="email"
                        value={editEmail}
                        onChange={(e) => {
                          setEditEmail(e.target.value);
                          markDirty();
                        }}
                        placeholder="contact@yourbusiness.com"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 7: ANIMATION & EFFECTS */}
            {editorTab === 'animations' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Animation &amp; Interactive Effects
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Tailor transition speeds, scroll reveals, and micro-interactions for a premium feel.
                    </p>
                  </div>
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={editThemeSettings.animations?.enabled !== false}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setEditThemeSettings((prev) => ({
                          ...prev,
                          animations: {
                            ...(prev.animations || {
                              intensity: 'normal',
                              transitionSpeed: 'normal',
                              reducedMotion: false,
                              sectionReveal: 'fade-up',
                              hoverEffect: 'lift',
                              smoothScroll: true,
                            }),
                            enabled: checked,
                          },
                        }));
                        markDirty();
                      }}
                      className="rounded text-blue-600 focus:ring-blue-500"
                    />
                    <span>{editThemeSettings.animations?.enabled !== false ? 'Animations On' : 'Animations Off'}</span>
                  </label>
                </div>

                <div className="space-y-3.5">
                  {/* Animation Intensity */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Visual Intensity
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {([
                        { id: 'subtle', label: 'Subtle', desc: 'Gentle transitions' },
                        { id: 'normal', label: 'Normal', desc: 'Balanced & modern' },
                        { id: 'expressive', label: 'Expressive', desc: 'Prominent motion' },
                      ] as const).map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              animations: {
                                ...(prev.animations || {
                                  enabled: true,
                                  transitionSpeed: 'normal',
                                  reducedMotion: false,
                                  sectionReveal: 'fade-up',
                                  hoverEffect: 'lift',
                                  smoothScroll: true,
                                }),
                                intensity: it.id,
                              },
                            }));
                            markDirty();
                          }}
                          className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                            (editThemeSettings.animations?.intensity || 'normal') === it.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100 font-bold'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50'
                          }`}
                        >
                          <span className="block">{it.label}</span>
                          <span className="text-[10px] text-slate-400 block font-normal">{it.desc}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Transition Speed */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Global Transition Speed
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {([
                        { id: 'fast', label: 'Fast (0.3s)' },
                        { id: 'normal', label: 'Normal (0.45s)' },
                        { id: 'relaxed', label: 'Relaxed (0.75s)' },
                      ] as const).map((sp) => (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              animations: {
                                ...(prev.animations || {
                                  enabled: true,
                                  intensity: 'normal',
                                  reducedMotion: false,
                                  sectionReveal: 'fade-up',
                                  hoverEffect: 'lift',
                                  smoothScroll: true,
                                }),
                                transitionSpeed: sp.id,
                              },
                            }));
                            markDirty();
                          }}
                          className={`py-1.5 px-2 rounded-lg border font-semibold transition-colors cursor-pointer ${
                            (editThemeSettings.animations?.transitionSpeed || 'normal') === sp.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {sp.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Section Reveal Style */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Section Scroll Reveal Style
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {([
                        { id: 'fade-up', label: 'Fade Up' },
                        { id: 'fade-in', label: 'Fade In' },
                        { id: 'zoom-in', label: 'Zoom In' },
                        { id: 'slide-left', label: 'Slide Left' },
                        { id: 'slide-right', label: 'Slide Right' },
                        { id: 'none', label: 'No Animation' },
                      ] as const).map((rev) => (
                        <button
                          key={rev.id}
                          type="button"
                          onClick={() => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              animations: {
                                ...(prev.animations || {
                                  enabled: true,
                                  intensity: 'normal',
                                  transitionSpeed: 'normal',
                                  reducedMotion: false,
                                  hoverEffect: 'lift',
                                  smoothScroll: true,
                                }),
                                sectionReveal: rev.id,
                              },
                            }));
                            markDirty();
                          }}
                          className={`py-1.5 px-2 rounded-lg border capitalize font-semibold transition-colors cursor-pointer ${
                            (editThemeSettings.animations?.sectionReveal || 'fade-up') === rev.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {rev.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Card & Button Hover Effect */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Product Card &amp; Button Hover Effect
                    </label>
                    <div className="grid grid-cols-4 gap-1.5 text-xs">
                      {([
                        { id: 'lift', label: 'Smooth Lift' },
                        { id: 'scale', label: 'Subtle Scale' },
                        { id: 'glow', label: 'Ring Glow' },
                        { id: 'none', label: 'Static' },
                      ] as const).map((hov) => (
                        <button
                          key={hov.id}
                          type="button"
                          onClick={() => {
                            setEditThemeSettings((prev) => ({
                              ...prev,
                              animations: {
                                ...(prev.animations || {
                                  enabled: true,
                                  intensity: 'normal',
                                  transitionSpeed: 'normal',
                                  reducedMotion: false,
                                  sectionReveal: 'fade-up',
                                  smoothScroll: true,
                                }),
                                hoverEffect: hov.id,
                              },
                            }));
                            markDirty();
                          }}
                          className={`py-1.5 px-2 rounded-lg border font-semibold transition-colors cursor-pointer ${
                            (editThemeSettings.animations?.hoverEffect || 'lift') === hov.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {hov.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Smooth Scroll & Reduced Motion */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                    <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Smooth Page Scrolling
                      </span>
                      <input
                        type="checkbox"
                        checked={editThemeSettings.animations?.smoothScroll !== false}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setEditThemeSettings((prev) => ({
                            ...prev,
                            animations: {
                              ...(prev.animations || {
                                enabled: true,
                                intensity: 'normal',
                                transitionSpeed: 'normal',
                                reducedMotion: false,
                                sectionReveal: 'fade-up',
                                hoverEffect: 'lift',
                              }),
                              smoothScroll: checked,
                            },
                          }));
                          markDirty();
                        }}
                        className="rounded text-blue-600 focus:ring-blue-500"
                      />
                    </label>

                    <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <div>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                          Honor Prefers-Reduced-Motion
                        </span>
                        <span className="text-[10px] text-slate-400 block">
                          Disables animations for users with vestibular motion sensitivity
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={editThemeSettings.animations?.reducedMotion === true}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setEditThemeSettings((prev) => ({
                            ...prev,
                            animations: {
                              ...(prev.animations || {
                                enabled: true,
                                intensity: 'normal',
                                transitionSpeed: 'normal',
                                sectionReveal: 'fade-up',
                                hoverEffect: 'lift',
                                smoothScroll: true,
                              }),
                              reducedMotion: checked,
                            },
                          }));
                          markDirty();
                        }}
                        className="rounded text-blue-600 focus:ring-blue-500"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: BLOG & ARTICLES CONFIGURATION */}
            {editorTab === 'blog' && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Blog &amp; Editorial Settings
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Optional Blog module shared on your existing storefront website. Navigation stays hidden until at least one article is published.
                    </p>
                  </div>
                  <Link
                    to="/dashboard/blog"
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs inline-flex items-center gap-1 shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Write Posts</span>
                  </Link>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <div>
                      <span className="text-xs font-bold text-slate-900 dark:text-white block">
                        Enable Blog on Storefront
                      </span>
                      <span className="text-[11px] text-slate-500 block">
                        Shows Blog link in navigation when published articles exist
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={editBlogConfig.enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setEditBlogConfig((prev) => ({
                          ...prev,
                          enabled: checked,
                          explicitlyDisabled: !checked,
                        }));
                        markDirty();
                      }}
                      className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                    />
                  </label>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Blog Title / Name
                    </label>
                    <input
                      type="text"
                      value={editBlogConfig.title || ''}
                      onChange={(e) => {
                        setEditBlogConfig((prev) => ({ ...prev, title: e.target.value }));
                        markDirty();
                      }}
                      placeholder={`${editBusinessName || 'Store'} Blog`}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Blog Description
                    </label>
                    <textarea
                      rows={2}
                      value={editBlogConfig.description || ''}
                      onChange={(e) => {
                        setEditBlogConfig((prev) => ({ ...prev, description: e.target.value }));
                        markDirty();
                      }}
                      placeholder="Stories, product guides, and announcements."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs resize-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Blog Cover Image (Optional)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editBlogConfig.coverImageUrl || ''}
                        onChange={(e) => {
                          setEditBlogConfig((prev) => ({ ...prev, coverImageUrl: e.target.value }));
                          markDirty();
                        }}
                        placeholder="https://..."
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                      />
                      <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0">
                        {uploadingKey === 'blog-cover' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                        ) : (
                          <Upload className="w-3.5 h-3.5 text-blue-600" />
                        )}
                        <span>Upload</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                          className="hidden"
                          onChange={(e) =>
                            void handleUploadImage(
                              e.target.files?.[0],
                              'blog',
                              'blog-cover',
                              (url) => {
                                setEditBlogConfig((prev) => ({ ...prev, coverImageUrl: url }));
                                markDirty();
                              }
                            )
                          }
                        />
                      </label>
                    </div>
                    {editBlogConfig.coverImageUrl && (
                      <div className="relative h-24 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                        <img
                          src={sanitizeImageUrl(editBlogConfig.coverImageUrl)}
                          alt="Blog cover"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      Articles Summary
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {publishedWebsiteBlogPosts.length} published ·{' '}
                      {Math.max(0, activeWebsiteBlogPosts.length - publishedWebsiteBlogPosts.length)} draft
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Create, edit, publish, or keep posts as private drafts inside the Blog &amp; Articles manager. Draft articles never appear on your live website.
                  </p>
                  <Link
                    to="/dashboard/blog"
                    className="w-full min-h-[38px] px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Open Blog &amp; Article Manager</span>
                  </Link>
                </div>
              </div>
            )}

            {/* TAB 8: PREVIEW & PUBLISH */}
            {editorTab === 'publish' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Preview &amp; Publish Website
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Review your live status, test on mobile/desktop, and publish changes to your live storefront.
                  </p>
                </div>

                {/* Device Switcher */}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Preview Mode:
                  </span>
                  <div className="inline-flex p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">
                    <button
                      type="button"
                      onClick={() => setPreviewDevice('desktop')}
                      className={`px-3 py-1 rounded-md flex items-center gap-1.5 cursor-pointer ${
                        previewDevice === 'desktop'
                          ? 'bg-blue-50 text-blue-700 font-bold dark:bg-blue-950 dark:text-blue-300'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
                      }`}
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      <span>Desktop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewDevice('mobile')}
                      className={`px-3 py-1 rounded-md flex items-center gap-1.5 cursor-pointer ${
                        previewDevice === 'mobile'
                          ? 'bg-blue-50 text-blue-700 font-bold dark:bg-blue-950 dark:text-blue-300'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Mobile</span>
                    </button>
                  </div>
                </div>

                {/* Live Domain Card */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
                    Public Storefront URL
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-slate-900 dark:text-white truncate">
                      <Globe className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span className="truncate">https://{activeWebsite.fullDomainUrl}</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                      title="Copy link"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold uppercase tracking-wider text-[10px] ${
                        isLive
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : isSuspended
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {isLive ? '● Live' : isSuspended ? '● Suspended' : '● Unpublished'}
                    </span>
                    <span className="text-slate-500">
                      Payment: <strong className="text-slate-700 dark:text-slate-300 capitalize">{activeWebsite.paymentStatus}</strong>
                    </span>
                    <span className="text-slate-500">
                      Subscription: <strong className="text-slate-700 dark:text-slate-300 capitalize">{activeWebsite.subscriptionStatus.replace('_', ' ')}</strong>
                    </span>
                  </div>
                </div>

                {/* Unsaved Edits Indicator */}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isDirty
                          ? 'bg-amber-500'
                          : activeWebsite.hasUnpublishedDraft
                          ? 'bg-blue-500'
                          : 'bg-emerald-500'
                      }`}
                    />
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {isDirty
                        ? 'You have unsaved changes in preview'
                        : activeWebsite.hasUnpublishedDraft
                        ? 'Staged draft saved (ready to publish)'
                        : isLive
                        ? 'All changes are currently live'
                        : 'Saved to draft'}
                    </span>
                  </div>
                </div>

                {/* Primary Action Buttons */}
                <div className="space-y-2 pt-2">
                  <button
                    type="button"
                    disabled={isPublishing || isSavingDraft || isSuspended || isCancelled}
                    onClick={() => void handlePublishUpdatesClick()}
                    className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm shadow-md inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isPublishing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-amber-300" />
                    )}
                    <span>
                      {isSuspended
                        ? 'Website Suspended by Administrator'
                        : isLive
                        ? 'Publish Updates to Live Website'
                        : isPublishEligible
                        ? 'Publish Website Live Now'
                        : 'Save & Publish Website'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isSavingDraft || isPublishing}
                    onClick={() => void handleSaveDraftClick()}
                    className="w-full py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-800 dark:text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSavingDraft ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5 text-blue-600" />
                    )}
                    <span>Save Changes as Draft</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Resource Usage & Subscription Controls Footer */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Active Sections</span>
            <Layers className="w-3.5 h-3.5 text-blue-500" />
          </div>
          <div className="mt-1.5 text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
            {editSections.filter((s) => s.enabled).length}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{editorCaps.showEcommerceNav ? 'Catalog Products' : editorCaps.definition.itemPluralLabel}</span>
            <ShoppingBag className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="mt-1.5 text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
            {editorCaps.showEcommerceNav
              ? `${unifiedWebsiteProducts.filter((p) => p.isVisible !== false).length} visible`
              : `${
                  editBusinessWorkspace.menuItems?.length ||
                  editBusinessWorkspace.serviceOfferings?.length ||
                  editBusinessWorkspace.courses?.length ||
                  editBusinessWorkspace.properties?.length ||
                  editBusinessWorkspace.hotelRooms?.length ||
                  0
                } configured`}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Media Storage</span>
            <HardDrive className="w-3.5 h-3.5 text-blue-500" />
          </div>
          <div className="mt-1.5 text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
            {activeWebsite.resourceUsage.storageLimitMb} MB included
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Bandwidth</span>
            <Activity className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="mt-1.5 text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
            {activeWebsite.resourceUsage.bandwidthLimitGb} GB / mo
          </div>
        </div>
      </div>

      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 font-bold text-xs text-slate-900 dark:text-white">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            <span>Subscription Lifecycle Controls</span>
          </div>
          <p className="text-xs text-slate-500 max-w-xl">
            GoAMAAS Website is billed at ৳{activeWebsite.monthlyFee || websiteSubscriptionPlan.priceMonthly} per 30-day cycle with free hosting and subdomain included. You can unpublish or cancel your subscription anytime.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isCancelled && (
            <button
              type="button"
              onClick={() => setIsCancelSubDialogOpen(true)}
              className="px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/30 hover:bg-rose-100 text-rose-700 dark:text-rose-400 font-semibold text-xs transition-colors cursor-pointer"
            >
              Cancel Subscription
            </button>
          )}

          {(() => {
            const whatsappGateway = paymentGatewayConfigs.find(
              (g) =>
                g.id === 'whatsapp_support' &&
                g.isEnabled &&
                (g.accountNumber || '').replace(/\D/g, '').length >= 8
            );
            if (whatsappGateway?.accountNumber) {
              const cleanDigits = whatsappGateway.accountNumber.replace(/\D/g, '');
              return (
                <a
                  href={`https://wa.me/${cleanDigits}?text=${encodeURIComponent(
                    `Hello GoAMAAS! I need assistance with my website "${activeWebsite.businessName}" (${activeWebsite.fullDomainUrl}).`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center gap-1.5"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>GoAMAAS Support</span>
                </a>
              );
            }
            return (
              <Link
                to="/dashboard/support"
                className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>GoAMAAS Support</span>
              </Link>
            );
          })()}
        </div>
      </div>

      {/* Modal: Concierge Update Request */}
      <Modal
        isOpen={isRequestModalOpen}
        onClose={() => setIsRequestModalOpen(false)}
        title="Request Concierge Website Update"
        description={`Includes up to ${activeWebsite.resourceUsage.monthlyUpdatesLimit} assisted update requests per billing cycle.`}
        maxWidth="md"
      >
        <form onSubmit={handleSendUpdateRequest} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Describe Requested Changes *
            </label>
            <textarea
              required
              rows={4}
              placeholder="Describe any layout or content assistance you would like from our team..."
              value={updateRequestText}
              onChange={(e) => setUpdateRequestText(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsRequestModalOpen(false)}
              className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Submit Request</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Manual Payment Submission Modal (Bound to Exact Website ID for Initial or Renewal Payment) */}
      <ManualPaymentModal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        serviceType="website_subscription"
        serviceId={activeWebsite.id}
        serviceName={`GoAMAAS Website (${activeWebsite.fullDomainUrl})`}
        planTier="GoAMAAS Website"
        amount={effectiveFee}
        targetWebsite={activeWebsite}
        onSuccess={() => {
          showToast(
            isExpired
              ? 'Renewal payment submitted! Your website will be republished for 30 days once verified by an administrator.'
              : 'Payment submitted! Your website will automatically publish live for 30 days once verified.',
            'success'
          );
        }}
      />

      {/* Official Verified Payment Receipt Modal */}
      <PaymentReceiptModal
        isOpen={Boolean(receiptTargetRequest)}
        onClose={() => setReceiptTargetRequest(null)}
        request={receiptTargetRequest}
        website={activeWebsite}
        isLatestApprovedForWebsite={
          Boolean(
            receiptTargetRequest &&
              latestApprovedPayment &&
              receiptTargetRequest.id === latestApprovedPayment.id
          )
        }
      />

      {/* Unpublish Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isUnpublishDialogOpen}
        onClose={() => setIsUnpublishDialogOpen(false)}
        onConfirm={() => void handleConfirmUnpublish()}
        title="Take Website Offline"
        message={`Are you sure you want to unpublish "${activeWebsite.businessName}"? Visitors to https://${activeWebsite.fullDomainUrl} will see that the site is offline. Your content and products remain safely saved.`}
        confirmLabel="Unpublish Website"
        cancelLabel="Stay Live"
        isDestructive={true}
      />

      {/* Template Selector Modal */}
      <TemplateSelectorModal
        isOpen={isTemplateModalOpen}
        onClose={() => setIsTemplateModalOpen(false)}
        activeTemplateId={editTemplateId}
        businessName={editBusinessName}
        onSelectTemplate={handleApplyCuratedTemplate}
      />

      {/* Cancel Subscription Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isCancelSubDialogOpen}
        onClose={() => setIsCancelSubDialogOpen(false)}
        onConfirm={() => void handleConfirmCancelSubscription()}
        title="Cancel Website Subscription"
        message={`Are you sure you want to cancel the GoAMAAS Website subscription for "${activeWebsite.businessName}"? Your website will be taken offline immediately.`}
        confirmLabel="Yes, Cancel Subscription"
        cancelLabel="Keep Subscription"
        isDestructive={true}
      />
    </div>
  );
};
