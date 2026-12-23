export type UserRole = 'merchant' | 'admin' | 'staff';

export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  role: UserRole;
  storeId: string;
}

export interface Store {
  id: string;
  name: string;
  slug: string;
  category: string;
  currency: string;
  logo?: string;
  phone: string;
  address: string;
  createdAt: string;
}

export interface ProductCategory {
  id: string;
  storeId: string;
  websiteId?: string;
  name: string;
  slug: string;
  description?: string;
  imageUrl?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  storeId?: string;
  name: string;
  sku: string;
  category: string;
  categoryId?: string;
  categoryIds?: string[];
  price: number;
  discountPrice?: number;
  costPrice: number;
  stock: number;
  lowStockThreshold: number;
  status: 'active' | 'draft' | 'archived';
  description: string;
  rating: number;
  salesCount: number;
  image?: string;
  websiteId?: string;
  isVisible?: boolean;
  sortOrder?: number;
  isFeatured?: boolean;
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  at: string;
  note?: string;
}

export interface MerchantBrandingSnapshot {
  businessName: string;
  logoUrl?: string;
  brandColor?: string;
  phone?: string;
  email?: string;
  address?: string;
  websiteUrl?: string;
  subdomain?: string;
}

export interface CustomerSavedAddress {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  shippingAddress: string;
  city: string;
  deliveryArea?: string;
  isDefault?: boolean;
}

export interface CustomerPortalProfile {
  authUserId: string;
  fullName: string;
  email: string;
  avatarUrl?: string;
  phone: string;
  savedAddresses: CustomerSavedAddress[];
}

export interface CustomerCartLineItem {
  productId: string;
  name: string;
  sku?: string;
  unitPrice: number;
  originalPrice?: number;
  quantity: number;
  maxStock?: number;
  imageUrl?: string;
  category?: string;
}

export interface OrderItemMetadata {
  orderSource?: 'public_website' | 'manual_dashboard';
  websiteId?: string;
  subdomain?: string;
  websiteSubdomain?: string;
  deliveryArea?: string;
  deliveryMethod?: string;
  deliveryInstructions?: string;
  orderNotes?: string;
  customerAuthUserId?: string;
  discountTotal?: number;
  merchantPaymentMethodId?: string;
  paymentProvider?: MerchantPaymentProvider;
  paymentMode?: MerchantPaymentMode;
  paymentReference?: string;
  paymentSenderNumber?: string;
  paymentVerificationStatus?: 'not_required' | 'pending' | 'verified' | 'rejected';
  freeDeliveryApplied?: boolean;
  statusHistory?: OrderStatusHistoryEntry[];
  merchantBrandingSnapshot?: MerchantBrandingSnapshot;
}

export interface OrderItem {
  productId: string;
  name: string;
  price: number;
  originalPrice?: number;
  quantity: number;
  sku: string;
  imageUrl?: string;
  category?: string;
  orderMeta?: OrderItemMetadata;
}

export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export type PaymentStatus = 'paid' | 'pending' | 'failed' | 'refunded';

export type MerchantPaymentProvider =
  | 'cod'
  | 'bkash'
  | 'nagad'
  | 'rocket'
  | 'bank_transfer'
  | 'sslcommerz';

export type MerchantPaymentMode = 'manual' | 'api';

export interface MerchantPaymentMethodConfig {
  id: string;
  provider: MerchantPaymentProvider;
  mode: MerchantPaymentMode;
  label: string;
  enabled: boolean;
  receivingNumber?: string;
  walletType?: 'personal' | 'agent' | 'merchant';
  accountName?: string;
  bankName?: string;
  branchName?: string;
  routingNumber?: string;
  instructions?: string;
  requiresTransactionId?: boolean;
  apiConfigured?: boolean;
  apiProviderVerified?: boolean;
  apiMerchantAccount?: string;
  apiNotice?: string;
  sortOrder?: number;
  updatedAt?: string;
}

export interface MerchantDeliveryZone {
  id: string;
  key: string;
  label: string;
  fee: number;
  enabled: boolean;
  matchCities?: string[];
}

export interface MerchantDeliverySettings {
  enabled: boolean;
  insideCityLabel: string;
  insideCityCharge: number;
  outsideCityLabel: string;
  outsideCityCharge: number;
  storePickupEnabled: boolean;
  storePickupLabel: string;
  freeDeliveryThreshold?: number | null;
  extraZones?: MerchantDeliveryZone[];
  deliveryInstructions?: string;
  updatedAt?: string;
}

export interface MerchantCheckoutSettings {
  configured?: boolean;
  paymentMethods: MerchantPaymentMethodConfig[];
  deliverySettings: MerchantDeliverySettings;
  updatedAt?: string;
}

export interface MerchantGatewaySecretInput {
  provider: Exclude<MerchantPaymentProvider, 'cod' | 'bank_transfer'>;
  environment?: 'sandbox' | 'live';
  merchantAccount?: string;
  merchantId?: string;
  storeId?: string;
  appKey?: string;
  appSecret?: string;
  username?: string;
  password?: string;
  storePassword?: string;
}

export interface MerchantGatewaySecretStatus {
  provider: Exclude<MerchantPaymentProvider, 'cod' | 'bank_transfer'>;
  configured: boolean;
  providerVerified: boolean;
  environment?: 'sandbox' | 'live';
  merchantAccount?: string;
  hasAppKey?: boolean;
  hasAppSecret?: boolean;
  hasUsername?: boolean;
  hasPassword?: boolean;
  hasStoreId?: boolean;
  hasStorePassword?: boolean;
  updatedAt?: string;
}

export interface Order {
  id: string;
  storeId?: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAuthUserId?: string;
  items: OrderItem[];
  subtotal?: number;
  total: number;
  deliveryFee: number;
  discount: number;
  status: OrderStatus;
  statusHistory?: OrderStatusHistoryEntry[];
  paymentStatus: PaymentStatus;
  paymentMethod: 'Cash on Delivery (COD)' | 'bKash' | 'Nagad' | 'Rocket' | 'Card' | 'Bank Transfer' | 'SSLCommerz';
  paymentMode?: MerchantPaymentMode;
  paymentReference?: string;
  paymentSenderNumber?: string;
  paymentVerificationStatus?: 'not_required' | 'pending' | 'verified' | 'rejected';
  shippingAddress: string;
  city: string;
  deliveryArea?: string;
  deliveryMethod?: string;
  deliveryInstructions?: string;
  notes?: string;
  courierName?: string;
  trackingCode?: string;
  source?: string;
  websiteId?: string;
  websiteSubdomain?: string;
  merchantBrandingSnapshot?: MerchantBrandingSnapshot;
  createdAt: string;
}

export interface Customer {
  id: string;
  storeId?: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  totalSpent: number;
  ordersCount: number;
  lastOrderDate: string;
  notes: string;
  status: 'active' | 'vip' | 'inactive';
  tags: string[];
  createdAt: string;
}

export interface InventoryMovement {
  id: string;
  storeId?: string;
  productId: string;
  productName: string;
  sku: string;
  type: 'restock' | 'sale' | 'adjustment' | 'return';
  quantityDelta: number;
  previousStock: number;
  newStock: number;
  reason: string;
  operator: string;
  date: string;
}

export interface LandingPageSection {
  hero: boolean;
  features: boolean;
  productHighlight: boolean;
  pricing: boolean;
  reviews: boolean;
  faq: boolean;
  contact: boolean;
}

export interface LandingPage {
  id: string;
  title: string;
  slug: string;
  templateId: 'fashion-chic' | 'tech-launch' | 'artisan-craft' | 'direct-order';
  headline: string;
  subheadline: string;
  ctaText: string;
  ctaLink: string;
  themeColor: string;
  status: 'published' | 'draft';
  visitors: number;
  conversions: number;
  sections: LandingPageSection;
  updatedAt: string;
}

export interface AIAutomation {
  id: string;
  name: string;
  channel: 'WhatsApp' | 'Messenger' | 'SMS' | 'Email';
  description: string;
  status: 'active' | 'paused' | 'draft';
  trigger: string;
  action: string;
  executionCount: number;
  successRate: number;
  lastTriggered: string;
  config: {
    welcomeMessage?: string;
    autoReplyDelaySec?: number;
    fallbackEmail?: string;
    keywords?: string[];
  };
}

export interface WebsiteRequest {
  id: string;
  businessName: string;
  businessCategory: string;
  desiredType: 'E-Commerce Store' | 'Corporate Showcase' | 'Custom Web App' | 'Wholesale B2B';
  requiredFeatures: string[];
  budgetTier: 'Starter Website (৳8,000)' | 'Business Website (৳15,000)' | 'Advanced Website (৳25,000)' | string;
  contactName: string;
  phone: string;
  email: string;
  description: string;
  status: 'Pending' | 'Reviewing' | 'In Progress' | 'Completed';
  domainIncluded: boolean;
  createdAt: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'admin' | 'manager' | 'staff';
  status: 'active' | 'invited';
  avatar?: string;
  joinedAt: string;
}

export interface PublicInquiryMetadata {
  source?: 'public_website_inquiry';
  websiteId?: string;
  storeId?: string;
  subdomain?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  productName?: string;
  productId?: string;
  inquirySubject?: string;
}

export interface SupportTicketMessage {
  id: string;
  sender: string;
  text: string;
  timestamp: string;
  isStaff: boolean;
  inquiryMeta?: PublicInquiryMetadata;
}

export interface SupportTicket {
  id: string;
  ticketNumber: string;
  subject: string;
  category: 'Billing' | 'Technical' | 'Integration' | 'Website Service' | 'General';
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  messages: SupportTicketMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: 'order' | 'inventory' | 'system' | 'billing';
  read: boolean;
  link?: string;
  timestamp: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  date: string;
  planName: string;
  amount: number;
  status: 'Paid' | 'Pending' | 'Failed';
  downloadUrl?: string;
}

export interface OnboardingData {
  businessName: string;
  businessType: string;
  category: string;
  currency?: string;
  phone: string;
  city: string;
  productsOffered: string;
  primaryGoal: string;
  completed: boolean;
}

export type BusinessNiche =
  | 'restaurant'
  | 'cafe'
  | 'ecommerce'
  | 'fashion'
  | 'grocery'
  | 'electronics'
  | 'gym'
  | 'salon'
  | 'education'
  | 'real_estate'
  | 'hotel'
  | 'clinic'
  | 'architecture'
  | 'agency'
  | 'portfolio'
  | 'automotive'
  | 'other';

export type BusinessModuleId =
  | 'commerce'
  | 'restaurant'
  | 'booking'
  | 'education'
  | 'real_estate'
  | 'hospitality'
  | 'healthcare'
  | 'services'
  | 'automotive'
  | 'general';

export type BusinessAddonId =
  | 'blog'
  | 'online_store'
  | 'appointments'
  | 'custom_builder';

export interface WebsiteResourceUsage {
  pagesCount: number;
  pagesLimit: number;
  storageUsedMb: number;
  storageLimitMb: number;
  bandwidthUsedGb: number;
  bandwidthLimitGb: number;
  monthlyUpdatesUsed: number;
  monthlyUpdatesLimit: number;
}

export type WebsiteSectionType =
  | 'hero'
  | 'banner'
  | 'about'
  | 'highlights'
  | 'products'
  | 'menu'
  | 'reservations'
  | 'services'
  | 'staff'
  | 'courses'
  | 'batches'
  | 'properties'
  | 'agents'
  | 'rooms'
  | 'doctors'
  | 'projects'
  | 'vehicles'
  | 'booking_form'
  | 'custom_section'
  | 'testimonials'
  | 'faq'
  | 'contact'
  | 'location'
  | 'blog';

export interface WebsiteSectionItem {
  id: string;
  title: string;
  subtitle?: string;
  description?: string;
  author?: string;
  role?: string;
  imageUrl?: string;
}

export interface WebsiteSectionConfig {
  id: string;
  type: WebsiteSectionType;
  title: string;
  subtitle?: string;
  content?: string;
  imageUrl?: string;
  ctaText?: string;
  ctaLink?: string;
  enabled: boolean;
  order: number;
  items?: WebsiteSectionItem[];
}

export interface WebsiteAnimationSettings {
  enabled?: boolean;
  intensity?: 'subtle' | 'normal' | 'expressive';
  transitionSpeed?: 'fast' | 'normal' | 'relaxed';
  reducedMotion?: boolean;
  sectionReveal?: 'fade-up' | 'fade-in' | 'slide-left' | 'slide-right' | 'zoom-in' | 'none';
  hoverEffect?: 'lift' | 'scale' | 'glow' | 'none';
  smoothScroll?: boolean;
}

export interface WebsiteBranchLocation {
  id: string;
  name: string;
  address?: string;
  mapsShareUrl?: string;
  resolvedMapUrl?: string;
  latitude?: number;
  longitude?: number;
  phone?: string;
  hours?: string;
  zoomLevel?: number;
  showMap?: boolean;
}

export interface WebsiteLocationSettings {
  address?: string;
  mapsShareUrl?: string;
  resolvedMapUrl?: string;
  latitude?: number;
  longitude?: number;
  placeName?: string;
  zoomLevel?: number;
  mapHeight?: number;
  showMap?: boolean;
  branches?: WebsiteBranchLocation[];
}

export interface WebsiteThemeSettings {
  paletteId?: string;
  primaryColor?: string;
  accentColor?: string;
  backgroundColor?: string;
  surfaceColor?: string;
  textColor?: string;
  fontStyle?: 'modern' | 'editorial' | 'bold' | 'minimal';
  buttonStyle?: 'rounded' | 'pill' | 'sharp';
  heroLayout?: 'split' | 'centered' | 'cover';
  // Hero Cover Image Controls
  heroImagePosition?: 'center' | 'top' | 'bottom' | 'left' | 'right' | 'custom';
  heroOverlayOpacity?: number; // 0 to 100
  heroBrightness?: number; // 50 to 150 (percentage)
  heroHeight?: 'compact' | 'medium' | 'tall' | 'full';
  // Promotional Banner Controls
  bannerLayout?: 'full' | 'split' | 'strip' | 'minimal';
  bannerBgColor?: string;
  bannerTextColor?: string;
  bannerAlignment?: 'left' | 'center' | 'right';
  bannerImagePosition?: 'left' | 'right' | 'background';
  bannerCtaStyle?: 'solid' | 'outline' | 'ghost';
  // Product Showcase Presentation Controls
  productShowcaseDefaultSort?: 'custom' | 'featured' | 'price-low' | 'price-high' | 'name' | 'newest';
  productShowcaseColumns?: 2 | 3;
  // Animation & Location Embeds
  animations?: WebsiteAnimationSettings;
  location?: WebsiteLocationSettings;
}

export interface WebsiteCustomLink {
  id: string;
  label: string;
  url: string;
}

export interface ProductCatalogMetaEntry {
  imageUrl?: string;
  discountPrice?: number;
  categoryId?: string;
  categoryIds?: string[];
  category?: string;
  categorySlug?: string;
  categorySlugs?: string[];
  websiteId?: string;
  isVisible?: boolean;
  sortOrder?: number;
  isFeatured?: boolean;
  updatedAt?: string;
}

export interface WebsiteProductItem {
  id: string;
  productId?: string;
  sku?: string;
  name: string;
  price?: string;
  priceNumeric?: number;
  discountPrice?: number;
  originalPrice?: string;
  description: string;
  imageUrl?: string;
  categoryId?: string;
  categoryIds?: string[];
  category?: string;
  categorySlug?: string;
  categorySlugs?: string[];
  stock?: number;
  inStock?: boolean;
  isVisible?: boolean;
  sortOrder?: number;
  isFeatured?: boolean;
  publishedAt?: string;
}

export interface WebsiteEditableFields {
  businessName?: string;
  logoUrl?: string;
  heroImageUrl?: string;
  headline?: string;
  subheadline?: string;
  heroCtaText?: string;
  heroCtaLink?: string;
  secondaryCtaText?: string;
  secondaryCtaLink?: string;
  bannerImageUrl?: string;
  bannerTitle?: string;
  bannerSubtitle?: string;
  bannerCtaText?: string;
  bannerCtaLink?: string;
  aboutText?: string;
  phone?: string;
  email?: string;
  address?: string;
  whatsappNumber?: string;
  brandColor?: string;
  templateId?: string;
  templateName?: string;
  servicesOrProducts?: WebsiteProductItem[];
  productCatalogMeta?: Record<string, ProductCatalogMetaEntry>;
  productCategories?: ProductCategory[];
  socialLinks?: {
    facebook?: string;
    instagram?: string;
    twitter?: string;
    linkedin?: string;
    youtube?: string;
  };
  customLinks?: WebsiteCustomLink[];
  sections?: WebsiteSectionConfig[];
  themeSettings?: WebsiteThemeSettings;
  customDomain?: string;
  blogConfig?: WebsiteBlogConfig;
  blogPosts?: WebsiteBlogPost[];
  checkoutSettings?: MerchantCheckoutSettings;
  businessWorkspace?: PublicBusinessWorkspaceConfig;
}

export interface SubscribedWebsite {
  id: string;
  userId?: string;
  storeId: string;
  businessName: string;
  ownerName: string;
  email: string;
  phone: string;
  niche: BusinessNiche;
  nicheLabel: string;
  templateId: string;
  templateName: string;
  subdomain: string; // e.g. "urbanfashion"
  fullDomainUrl: string; // "urbanfashion.amaas.xyz"
  customDomain?: string;
  brandColor: string;
  logoUrl?: string;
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
  address: string;
  headline: string;
  subheadline: string;
  aboutText: string;
  servicesOrProducts: WebsiteProductItem[];
  productCatalogMeta?: Record<string, ProductCatalogMetaEntry>;
  productCategories?: ProductCategory[];
  whatsappNumber: string;
  socialLinks: {
    facebook?: string;
    instagram?: string;
    twitter?: string;
    linkedin?: string;
    youtube?: string;
  };
  customLinks?: WebsiteCustomLink[];
  sections?: WebsiteSectionConfig[];
  themeSettings?: WebsiteThemeSettings;
  blogConfig?: WebsiteBlogConfig;
  blogPosts?: WebsiteBlogPost[];
  checkoutSettings?: MerchantCheckoutSettings;
  businessWorkspace?: PublicBusinessWorkspaceConfig;
  hasUnpublishedDraft?: boolean;
  draftConfig?: WebsiteEditableFields;
  planName: string; // 'GoAMAAS Website'
  monthlyFee: number; // 600
  subscriptionStatus: 'active' | 'grace_period' | 'past_due' | 'suspended' | 'cancelled' | 'draft';
  paymentStatus: 'paid' | 'pending' | 'failed' | 'pending_review';
  deploymentStatus:
    | 'live'
    | 'deploying'
    | 'ready'
    | 'provisioning'
    | 'maintenance'
    | 'suspended'
    | 'draft'
    | 'failed';
  sslStatus: 'active' | 'pending';
  subscribedAt?: string;
  currentPeriodEnd?: string;
  nextBillingDate: string;
  gracePeriodEndsAt?: string;
  createdAt: string;
  lastUpdatedAt: string;
  resourceUsage: WebsiteResourceUsage;
  notes?: string;
}

export interface CreateSubscribedWebsiteInput {
  expectedUserId?: string;
  storeId?: string;
  businessName: string;
  ownerName: string;
  email: string;
  phone: string;
  niche: BusinessNiche;
  nicheLabel: string;
  templateId: string;
  templateName: string;
  subdomain: string;
  customDomain?: string;
  brandColor: string;
  logoUrl?: string;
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
  address: string;
  headline: string;
  subheadline: string;
  aboutText: string;
  servicesOrProducts: WebsiteProductItem[];
  whatsappNumber: string;
  socialLinks: SubscribedWebsite['socialLinks'];
  customLinks?: WebsiteCustomLink[];
  sections?: WebsiteSectionConfig[];
  themeSettings?: WebsiteThemeSettings;
  blogConfig?: WebsiteBlogConfig;
  blogPosts?: WebsiteBlogPost[];
  checkoutSettings?: MerchantCheckoutSettings;
  businessWorkspace?: PublicBusinessWorkspaceConfig;
}

export interface WebsiteSubscriptionPlanConfig {
  id: string;
  name: string;
  priceMonthly: number;
  badge: string;
  subtitle: string;
  description: string;
  subdomainFormat: string;
  features: string[];
  limits: {
    maxPages: number;
    maxStorageMb: number;
    maxBandwidthGb: number;
    monthlyUpdateRequests: number;
    gracePeriodDays: number;
  };
  disclosures: string[];
  isVisible: boolean;
}

// ==============================================================================
// Service Trials System (Independent 7-Day Free Trial For Every Service)
// ==============================================================================
export type ServiceTrialCategory = 'dashboard' | 'ai_automation' | 'website' | 'landing_pages';

export type ServiceTrialStatus = 'active' | 'expired' | 'converted';

export interface ServiceTrialRecord {
  id: string;
  userId: string;
  storeId?: string | null;
  serviceId: string;
  serviceName: string;
  serviceCategory: ServiceTrialCategory;
  status: ServiceTrialStatus;
  startedAt: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceAccessStatus {
  serviceId: string;
  serviceName: string;
  serviceCategory: ServiceTrialCategory;
  status: 'available' | 'trial_active' | 'trial_expired' | 'subscribed';
  hasAccess: boolean;
  trialRecord?: ServiceTrialRecord;
  daysRemaining?: number;
  hoursRemaining?: number;
  formattedExpiresAt?: string;
  isExpired: boolean;
}

// ==============================================================================
// Payment Requests & Gateways System
// ==============================================================================
export type PaymentMethodType = 'bKash' | 'Nagad' | 'Bank Transfer';

export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentRequest {
  id: string;
  userId: string;
  storeId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  serviceType: 'website_subscription' | 'website_package' | 'dashboard_plan' | 'ai_automation';
  serviceId: string;
  serviceName: string;
  planTier: string;
  amount: number;
  currency: string;
  paymentMethod: PaymentMethodType;
  transactionId?: string;
  senderNumber?: string;
  bankName?: string;
  bankAccountName?: string;
  bankReference?: string;
  status: PaymentRequestStatus;
  adminNotes?: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentGatewayConfig {
  id: 'bkash' | 'nagad' | 'bank_transfer' | 'whatsapp_support';
  displayName: string;
  isEnabled: boolean;
  accountNumber?: string;
  accountName?: string;
  bankName?: string;
  branchName?: string;
  routingNumber?: string;
  instructions: string;
}

export interface ServicePricingCatalogEntry {
  serviceType: 'website_subscription' | 'website_package' | 'dashboard_plan' | 'ai_automation';
  serviceCode: string;
  planTierLabel: string;
  priceBdt: number;
  setupFeeBdt: number;
  isActive: boolean;
  updatedAt?: string;
}

export interface WebsiteLifecycleAuditLog {
  id: string;
  websiteId: string;
  adminId: string;
  action: 'suspend' | 'reactivate' | 'renew' | 'delete';
  reason: string;
  verifiedPaymentRequestId?: string | null;
  previousStatus?: string | null;
  newStatus?: string | null;
  previousDeploymentStatus?: string | null;
  newDeploymentStatus?: string | null;
  paymentStatusSnapshot?: string | null;
  previousPeriodEnd?: string | null;
  newPeriodEnd?: string | null;
  createdAt: string;
}

export interface AdminPaymentApprovalRpcResult {
  success: boolean;
  code?: string;
  message: string;
  requestId?: string;
  websiteId?: string;
  autoPublished?: boolean;
  deploymentStatus?: SubscribedWebsite['deploymentStatus'];
  currentPeriodEnd?: string;
  gracePeriodEnd?: string;
  error: Error | null;
}

export interface AdminWebsiteDeleteResult {
  success: boolean;
  message: string;
  code?: string;
  deletedWebsiteId?: string;
  deletedStoreId?: string | null;
  preservedStoreId?: string | null;
  isSharedStore?: boolean;
  storePreserved?: boolean;
  storePreservationReasons?: string[];
  deletedProductIds?: string[];
  preservedSharedProductIds?: string[];
  deletedCounts?: {
    products?: number;
    inventoryMovements?: number;
    customers?: number;
    orders?: number;
    storeMembers?: number;
    blogPosts?: number;
    businessModuleRecords?: number;
    productCategories?: number;
    productCategoryAssignments?: number;
    merchantCheckoutSettings?: number;
    merchantPaymentGatewaySecrets?: number;
  };
  deletedStorageObjects?: number;
  storageCleanupStatus?: string;
  manualReviewRequired?: boolean;
  manualReviewAssetPaths?: string[];
  preservedReferencedAssetPaths?: string[];
  failedStoragePaths?: string[];
  concurrentReferenceConflicts?: string[];
  storageCleanupSkipped?: boolean;
  storageCleanupWarning?: string;
  storageCleanupRecordingFailed?: boolean;
  storageCleanupRecordingErrorCode?: string;
  staleLeaseRejected?: boolean;
  rejectedReservationPaths?: string[];
  auditLogId?: string;
  schemaAudit?: ErasureSchemaAudit;
  erasureReport?: import('../lib/websiteErasure').WebsiteErasureReport;
  finalVerification?: import('../lib/websiteErasure').FinalErasureVerificationGate;
  finalErasureOutcome?: 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED';
}

export interface AdminStorageCleanupRetryResult {
  success: boolean;
  message: string;
  code?: string;
  idempotent?: boolean;
  websiteId?: string;
  cleanupStatus?: string;
  deletedStorageObjects?: number;
  failedStoragePaths?: string[];
  manualReviewRequired?: boolean;
  manualReviewAssetPaths?: string[];
  preservedReferencedAssetPaths?: string[];
  concurrentReferenceConflicts?: string[];
  storageCleanupWarning?: string;
  storageCleanupRecordingFailed?: boolean;
  storageCleanupRecordingErrorCode?: string;
  staleLeaseRejected?: boolean;
  rejectedReservationPaths?: string[];
  erasureReport?: import('../lib/websiteErasure').WebsiteErasureReport;
  finalVerification?: import('../lib/websiteErasure').FinalErasureVerificationGate;
  finalErasureOutcome?: 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED';
  statusCode?: number;
  retryAfterSec?: number;
}

export interface PostDeleteDanglingReference {
  objectPath: string;
  referencedByTable?: string | null;
  reason?: string | null;
  detectedAt?: string | null;
}

export interface ErasureBlockingReference {
  objectPath: string;
  table: string;
  recordId?: string | null;
  column?: string | null;
  websiteId?: string | null;
  subdomain?: string | null;
  businessName?: string | null;
  storeId?: string | null;
  ownerId?: string | null;
  detail?: string | null;
}

export interface ErasureObjectDiagnostic {
  objectPath: string;
  bucket: string;
  state: 'deleted' | 'preserved_shared_reference' | 'failed_retryable' | 'queued_cleanup' | 'manual_review_blocked';
  ownershipProven: boolean;
  canRequestReverify: boolean;
  reservationStatus?: string | null;
  reservationReason?: string | null;
  leaseExpired?: boolean | null;
  leaseExpiresAt?: string | null;
  referencedByTable?: string | null;
  reason: string;
  remediation: string;
  blockingReferences: ErasureBlockingReference[];
  hasReservation?: boolean;
  legacyUnreserved?: boolean;
  pathOwnerId?: string | null;
  pathScopeId?: string | null;
  ownerMismatch?: boolean;
  provenanceStatus?: string | null;
}

export interface ErasureJobFileStats {
  totalFiles: number;
  deletedFiles: number;
  retainedFiles: number;
  unresolvedFiles: number;
  failedFiles?: number;
  manualReviewFiles?: number;
  queuedFiles?: number;
}

export interface ErasureReservationCounts {
  reserved: number;
  failed: number;
  manual_review: number;
  referenced_aborted: number;
  deleted: number;
  released: number;
}

export interface ErasureSchemaAudit {
  uninventoriedTables: Array<{ table: string; reason: string }>;
  uninventoriedCount: number;
}

export interface ErasureJobSummary {
  id: string;
  websiteId: string;
  auditLogId?: string | null;
  ownerUserId: string;
  deletedStoreId?: string | null;
  preservedStoreId?: string | null;
  isSharedStore: boolean;
  storePreserved: boolean;
  subdomain: string;
  businessName?: string | null;
  cleanupStatus: 'pending' | 'partial_failed' | 'manual_review_required' | 'completed' | 'skipped';
  deletedObjectsCount: number;
  attemptCount: number;
  cleanupObjectPaths?: string[];
  deletedObjectPaths?: string[];
  failedObjectPaths: string[];
  manualReviewPaths: string[];
  manualReviewRequired: boolean;
  preservedReferencePaths?: string[];
  abortedReferencePaths?: string[];
  postDeleteReferencedPaths?: PostDeleteDanglingReference[];
  hasPostDeleteDanglingReferences?: boolean;
  lastError?: string | null;
  lastAttemptAt?: string | null;
  createdAt: string;
  source?: 'cleanup_job' | 'audit_log_only';
  fileStats: ErasureJobFileStats;
  reservationCounts?: ErasureReservationCounts;
  fullyErasedVerified: boolean;
  erasureMetadata?: Record<string, unknown>;
}

export interface ErasureJobDiagnosticsResult {
  success: boolean;
  code?: string;
  message: string;
  websiteId: string;
  job: ErasureJobSummary | null;
  auditOnlyRecord?: {
    auditLogId: string;
    websiteId: string;
    adminId: string;
    reason?: string | null;
    createdAt: string;
    noCleanupJobReason?: string;
  } | null;
  objects: ErasureObjectDiagnostic[];
  blockingReferences: ErasureBlockingReference[];
  schemaAudit: ErasureSchemaAudit;
  storageBuckets?: {
    scannedBuckets: string[];
    unexpectedBuckets: string[];
    discoveryOk: boolean;
    discoveryWarning?: string;
  };
  erasureReport?: import('../lib/websiteErasure').WebsiteErasureReport;
  finalVerification?: import('../lib/websiteErasure').FinalErasureVerificationGate;
  statusCode?: number;
  retryAfterSec?: number;
}

export interface AdminErasureReverifyResult extends AdminStorageCleanupRetryResult {
  reverifiedPaths: string[];
  stillBlocked: Array<{
    objectPath: string;
    code: string;
    reason: string;
    references?: ErasureBlockingReference[];
  }>;
  schemaAudit?: ErasureSchemaAudit;
  job?: ErasureJobSummary | null;
  objects?: ErasureObjectDiagnostic[];
  blockingReferences?: ErasureBlockingReference[];
}

export interface WebsiteStorageCleanupJob {
  id: string;
  websiteId: string;
  ownerUserId: string;
  deletedStoreId?: string | null;
  preservedStoreId?: string | null;
  isSharedStore: boolean;
  storePreserved: boolean;
  subdomain: string;
  businessName?: string | null;
  cleanupStatus: 'pending' | 'partial_failed' | 'manual_review_required' | 'completed' | 'skipped';
  deletedObjectsCount: number;
  attemptCount: number;
  failedObjectPaths: string[];
  manualReviewPaths: string[];
  manualReviewRequired: boolean;
  preservedReferencePaths?: string[];
  abortedReferencePaths?: string[];
  postDeleteReferencedPaths?: PostDeleteDanglingReference[];
  hasPostDeleteDanglingReferences?: boolean;
  lastError?: string | null;
  lastAttemptAt?: string | null;
  createdAt: string;
  fileStats?: ErasureJobFileStats;
  fullyErasedVerified?: boolean;
}

export interface ApproveAndPublishResult {
  success: boolean;
  paymentApproved: boolean;
  websitePublished: boolean;
  isWebsiteService: boolean;
  partialFailure?: boolean;
  suspendedHold?: boolean;
  websiteId?: string;
  subdomain?: string;
  fullDomainUrl?: string;
  deploymentStatus?: SubscribedWebsite['deploymentStatus'];
  subscriptionStatus?: SubscribedWebsite['subscriptionStatus'];
  paymentStatus?: SubscribedWebsite['paymentStatus'];
  code?: string;
  message: string;
}

export type ClientWebsiteLifecycleStage =
  | 'draft_awaiting_payment'
  | 'payment_pending'
  | 'payment_rejected'
  | 'live'
  | 'expired'
  | 'renewal_pending'
  | 'approved_unpublished'
  | 'suspended'
  | 'cancelled';

export interface ClientWebsiteStatusDescriptor {
  stage: ClientWebsiteLifecycleStage;
  label: string;
  paymentStatusLabel: 'Unpaid' | 'Pending Admin Verification' | 'Paid / Approved' | 'Rejected';
  publicationStatusLabel:
    | 'Private — Not Published'
    | 'Live & Public'
    | 'Offline — Subscription Expired'
    | 'Offline — Ready to Publish'
    | 'Offline — Suspended';
  description: string;
  isPubliclyAccessible: boolean;
  isExpired: boolean;
  canSubmitInitialPayment: boolean;
  canSubmitRenewalPayment: boolean;
  hasPendingRenewalWhileLive: boolean;
  pendingRequest?: PaymentRequest;
  latestApprovedRequest?: PaymentRequest;
  latestRejectedRequest?: PaymentRequest;
  subscriptionStartIso?: string;
  subscriptionExpiryIso?: string;
}

export interface VerifiedPaymentReceipt {
  receiptNumber: string;
  requestId: string;
  platformName: string;
  companyName: string;
  clientName: string;
  businessName: string;
  clientEmail: string;
  clientPhone: string;
  websiteId?: string;
  websiteName: string;
  subdomain?: string;
  websiteUrl?: string;
  serviceType: PaymentRequest['serviceType'];
  planName: string;
  amountBdt: number;
  currency: string;
  paymentMethod: PaymentMethodType;
  transactionId: string;
  senderNumber?: string;
  approvedAtIso: string;
  subscriptionStartIso: string;
  subscriptionExpiryIso: string;
  statusLabel: 'PAID / APPROVED';
}

export type WebsiteBlogPostStatus = 'published' | 'draft';

export interface WebsiteBlogConfig {
  enabled: boolean;
  explicitlyDisabled?: boolean;
  title?: string;
  description?: string;
  coverImageUrl?: string;
}

export interface WebsiteBlogPost {
  id: string;
  websiteId: string;
  storeId?: string;
  title: string;
  slug: string;
  excerpt?: string;
  content: string;
  coverImageUrl?: string;
  category?: string;
  status: WebsiteBlogPostStatus;
  publishedAt?: string;
  authorName?: string;
  createdAt: string;
  updatedAt: string;
}

export type WebsiteBlogPostDraftInput = Omit<WebsiteBlogPost, 'id' | 'createdAt' | 'updatedAt'>;

// Blog type aliases for convenience and backwards compatibility
export type BlogPost = WebsiteBlogPost;
export type BlogSettings = WebsiteBlogConfig;

// ==============================================================================
// Multi-Business Platform Architecture & Module Data Models
// ==============================================================================

export interface CustomFieldDefinition {
  id: string;
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'date' | 'boolean' | 'textarea';
  options?: string[];
  required?: boolean;
  appliesTo?: 'setup' | 'booking_form' | 'item';
  placeholder?: string;
  defaultValue?: string;
}

export interface BusinessReviewHighlight {
  id: string;
  author: string;
  rating: number;
  comment: string;
  dateLabel?: string;
  itemName?: string;
}

// --- Restaurant & Food Business ---
export interface RestaurantMenuVariant {
  id: string;
  name: string;
  priceDelta: number;
}

export interface RestaurantMenuItem {
  id: string;
  name: string;
  category: string;
  price: number;
  description?: string;
  imageUrl?: string;
  dietaryTags?: Array<'veg' | 'vegan' | 'halal' | 'spicy' | 'gluten_free' | 'chef_special' | 'bestseller'>;
  prepTimeMinutes?: number;
  available: boolean;
  variants?: RestaurantMenuVariant[];
  addons?: RestaurantMenuVariant[];
}

export interface TableReservationRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  partySize: number;
  reservationDate: string;
  reservationTime: string;
  tablePreference?: string;
  specialNotes?: string;
  status: 'pending' | 'confirmed' | 'seated' | 'completed' | 'cancelled';
  createdAt: string;
}

export interface KitchenOrderRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  fulfillmentType: 'delivery' | 'pickup' | 'dine_in';
  tableNumber?: string;
  deliveryAddress?: string;
  items: Array<{
    menuItemId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    variantName?: string;
    addons?: string[];
  }>;
  totalAmount: number;
  status: 'received' | 'preparing' | 'ready' | 'dispatched' | 'served' | 'cancelled';
  paymentStatus: 'pending' | 'paid';
  notes?: string;
  createdAt: string;
}

// --- Salon, Beauty, Clinic, Automotive & Booking ---
export interface ServiceOfferingItem {
  id: string;
  name: string;
  category?: string;
  durationMinutes: number;
  price: number;
  description?: string;
  imageUrl?: string;
  available: boolean;
  assignedStaffIds?: string[];
}

export interface StaffProfileItem {
  id: string;
  name: string;
  roleTitle: string;
  specialty?: string;
  workingDays?: string[];
  workingHours?: string;
  bio?: string;
  avatarUrl?: string;
  available: boolean;
}

export interface DoctorProfileItem {
  id: string;
  name: string;
  qualification: string;
  specialization: string;
  consultationFee: number;
  bio?: string;
  avatarUrl?: string;
  available: boolean;
}

export interface ChamberLocationItem {
  id: string;
  name: string;
  address: string;
  phone?: string;
  roomNumber?: string;
  mapLink?: string;
}

export interface VisitingScheduleItem {
  id: string;
  doctorId: string;
  chamberId: string;
  daysOfWeek: string[];
  startTime: string;
  endTime: string;
  slotMinutes: number;
  maxPatientsPerSlot: number;
}

export interface AppointmentBookingRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  referenceCode: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  serviceId?: string;
  serviceName: string;
  staffId?: string;
  staffName?: string;
  appointmentDate: string;
  appointmentTime: string;
  durationMinutes?: number;
  priceAmount?: number;
  notes?: string;
  vehicleModel?: string;
  status: 'pending' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';
  paymentStatus: 'pending' | 'paid';
  createdAt: string;
}

// --- Education & Coaching ---
export interface CourseProgramItem {
  id: string;
  title: string;
  category?: string;
  durationLabel: string;
  feeAmount: number;
  syllabusSummary?: string;
  instructorName?: string;
  mode: 'in_person' | 'online' | 'hybrid';
  imageUrl?: string;
  available: boolean;
}

export interface CourseBatchSchedule {
  id: string;
  courseId: string;
  courseTitle: string;
  batchName: string;
  scheduleLabel: string;
  startDate: string;
  seatsTotal: number;
  seatsEnrolled: number;
  instructorName?: string;
  status: 'open' | 'ongoing' | 'full' | 'completed';
}

export interface StudentEnrollmentRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  studentCode: string;
  studentName: string;
  phone: string;
  email?: string;
  guardianPhone?: string;
  courseId?: string;
  courseTitle: string;
  batchId?: string;
  batchName?: string;
  enrollmentStatus: 'pending' | 'active' | 'completed' | 'withdrawn';
  feeTotal: number;
  feePaid: number;
  feeStatus: 'unpaid' | 'partial' | 'paid';
  notes?: string;
  createdAt: string;
}

export interface AttendanceLogRecord {
  id: string;
  websiteId: string;
  batchId: string;
  batchName: string;
  sessionDate: string;
  records: Array<{
    studentId: string;
    studentName: string;
    status: 'present' | 'absent' | 'late';
  }>;
  createdAt: string;
}

// --- Real Estate ---
export interface PropertyListingItem {
  id: string;
  title: string;
  listingType: 'sale' | 'rent';
  propertyType: 'apartment' | 'house' | 'commercial' | 'land' | 'villa' | 'duplex';
  price: number;
  priceLabel?: string;
  location: string;
  areaSqft?: number;
  bedrooms?: number;
  bathrooms?: number;
  description?: string;
  imageUrl?: string;
  agentId?: string;
  agentName?: string;
  status: 'available' | 'reserved' | 'sold' | 'rented';
  featured?: boolean;
}

export interface RealEstateAgentItem {
  id: string;
  name: string;
  title: string;
  specialty?: string;
  publicContactLabel?: string;
  bio?: string;
  avatarUrl?: string;
  activeListingsCount?: number;
}

export interface SiteVisitRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  visitorName: string;
  visitorPhone: string;
  visitorEmail?: string;
  propertyId?: string;
  propertyTitle: string;
  preferredDate: string;
  preferredTime: string;
  agentName?: string;
  notes?: string;
  status: 'requested' | 'scheduled' | 'visited' | 'closed' | 'cancelled';
  createdAt: string;
}

// --- Hotel & Accommodation ---
export interface HotelRoomItem {
  id: string;
  name: string;
  roomType: string;
  nightlyRate: number;
  maxGuests: number;
  bedConfig?: string;
  amenities: string[];
  description?: string;
  imageUrl?: string;
  totalUnits: number;
  available: boolean;
}

export interface HotelReservationRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  bookingCode: string;
  guestName: string;
  guestPhone: string;
  guestEmail?: string;
  roomId?: string;
  roomName: string;
  checkInDate: string;
  checkOutDate: string;
  guestsCount: number;
  totalAmount: number;
  specialRequests?: string;
  status: 'pending' | 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled';
  paymentStatus: 'pending' | 'paid';
  createdAt: string;
}

// --- Professional Services & Agencies ---
export interface AgencyProjectItem {
  id: string;
  title: string;
  clientCategory?: string;
  summary?: string;
  deliverables?: string[];
  imageUrl?: string;
  status: 'proposal' | 'in_progress' | 'review' | 'completed';
}

// --- Automotive & Repair ---
export interface VehicleRepairJobRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  jobNumber: string;
  customerName: string;
  customerPhone: string;
  vehicleMakeModel: string;
  plateNumber?: string;
  serviceRequested: string;
  technicianName?: string;
  estimatedCost: number;
  scheduledDate: string;
  status: 'checked_in' | 'inspecting' | 'in_repair' | 'ready' | 'delivered' | 'cancelled';
  paymentStatus: 'pending' | 'paid';
  notes?: string;
  createdAt: string;
}

export interface EventItem {
  id: string;
  title: string;
  category: string;
  eventDate: string;
  location: string;
  ticketPrice: number;
  capacity: number;
  registeredCount: number;
  description?: string;
  available: boolean;
}

export interface DigitalProductItem {
  id: string;
  title: string;
  category: string;
  price: number;
  downloadUrl: string;
  fileSize?: string;
  salesCount: number;
  available: boolean;
}

export interface LogisticsShipmentItem {
  id: string;
  trackingNumber: string;
  recipientName: string;
  destination: string;
  serviceType: string;
  status: 'dispatched' | 'in_transit' | 'out_for_delivery' | 'delivered';
  courierName?: string;
  estimatedDelivery?: string;
}

export interface NonProfitCampaignItem {
  id: string;
  title: string;
  category: string;
  targetAmount: number;
  raisedAmount: number;
  donorCount: number;
  description?: string;
  active: boolean;
}

export interface GymMembershipPlanItem {
  id: string;
  name: string;
  durationMonths: number;
  price: number;
  features: string[];
  popular?: boolean;
}

// --- Custom Business Builder & Public Submission Envelope ---
export interface CustomBusinessSectionBlock {
  id: string;
  title: string;
  subtitle?: string;
  layout: 'grid' | 'list' | 'highlight';
  items: Array<{
    id: string;
    title: string;
    subtitle?: string;
    meta?: string;
    description?: string;
    imageUrl?: string;
  }>;
}

export interface CustomWorkflowSubmissionRecord {
  id: string;
  websiteId: string;
  storeId?: string;
  submissionType: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  summaryTitle: string;
  fields: Record<string, string>;
  status: 'new' | 'in_review' | 'approved' | 'completed' | 'archived';
  createdAt: string;
}

/**
 * Public-safe business module configuration stored in subscribed_websites.config.businessWorkspace.
 * Strictly contains storefront-visible catalogs, schedules, staff bios, and setup metadata (NO private customer PII).
 */
export interface PublicBusinessWorkspaceConfig {
  primaryModule: BusinessModuleId;
  enabledModules: BusinessModuleId[];
  enabledAddons: BusinessAddonId[];
  categorySettings: Record<string, string>;
  customFields: CustomFieldDefinition[];
  customBookingTitle?: string;
  customBookingSubmitLabel?: string;
  reviews?: BusinessReviewHighlight[];
  menuItems?: RestaurantMenuItem[];
  serviceOfferings?: ServiceOfferingItem[];
  staffProfiles?: StaffProfileItem[];
  doctorProfiles?: DoctorProfileItem[];
  chamberLocations?: ChamberLocationItem[];
  visitingSchedules?: VisitingScheduleItem[];
  courses?: CourseProgramItem[];
  batches?: CourseBatchSchedule[];
  properties?: PropertyListingItem[];
  agents?: RealEstateAgentItem[];
  hotelRooms?: HotelRoomItem[];
  agencyProjects?: AgencyProjectItem[];
  vehicleTypesSupported?: string[];
  events?: EventItem[];
  digitalProducts?: DigitalProductItem[];
  shipments?: LogisticsShipmentItem[];
  campaigns?: NonProfitCampaignItem[];
  membershipPlans?: GymMembershipPlanItem[];
  customSections?: CustomBusinessSectionBlock[];
  aiSummary?: string;
  updatedAt?: string;
}

/**
 * Merchant-private operational workspace records (NEVER included in resolve-tenant or public responses).
 */
export type BusinessRecordKind =
  | 'table_reservation'
  | 'kitchen_order'
  | 'appointment'
  | 'student_enrollment'
  | 'attendance_log'
  | 'site_visit'
  | 'hotel_reservation'
  | 'repair_job'
  | 'custom_submission';

export interface BusinessOperationalRecord {
  id: string;
  websiteId: string;
  storeId: string;
  recordType: BusinessRecordKind;
  status: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  title: string;
  scheduledAt?: string;
  amount?: number;
  paymentStatus?: 'pending' | 'partial' | 'paid' | 'not_required';
  payload: Record<string, any>;
  createdAt: string;
  updatedAt?: string;
}

export interface AIRecommendedBusinessConfig {
  detectedCategory: BusinessNiche;
  recommendedNiche: BusinessNiche;
  primaryModule: BusinessModuleId;
  recommendedModules: BusinessModuleId[];
  recommendedAddons: BusinessAddonId[];
  headline: string;
  subheadline: string;
  reasoning: string;
  recommendedSections: WebsiteSectionType[];
  suggestedSections: Array<{
    type: WebsiteSectionType;
    title: string;
    subtitle?: string;
    enabled: boolean;
  }>;
  suggestedDashboardTools: string[];
  suggestedCustomFields: CustomFieldDefinition[];
  suggestedWorkflows: string[];
  categorySettings: Record<string, string>;
  starterHeadline: string;
  starterSubheadline: string;
  starterCtaText: string;
  starterItems: Array<{
    name: string;
    price: number;
    description: string;
    category?: string;
    durationMinutes?: number;
  }>;
  rationale: string;
}

