import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  getDeleteWebsiteToastVariant,
  getRetryStorageCleanupToastVariant,
} from '../lib/storageCleanupFeedback';
import { purgeLocalWebsiteCaches } from '../lib/websiteErasure';
import {
  createDebouncedFocusVisibilityHandler,
  getCooldownRemainingSec,
} from '../lib/requestCoordinator';
import {
  Product,
  Order,
  ServiceTrialRecord,
  ServiceAccessStatus,
  ServiceTrialCategory,
  PaymentRequest,
  PaymentGatewayConfig,
  PaymentMethodType,
  PaymentRequestStatus,
  OrderStatus,
  PaymentStatus,
  Customer,
  InventoryMovement,
  LandingPage,
  AIAutomation,
  WebsiteRequest,
  TeamMember,
  SupportTicket,
  SupportTicketMessage,
  AppNotification,
  Invoice,
  Store,
  User,
  UserRole,
  OnboardingData,
  SubscribedWebsite,
  CreateSubscribedWebsiteInput,
  WebsiteSubscriptionPlanConfig,
  ServicePricingCatalogEntry,
  WebsiteLifecycleAuditLog,
  ApproveAndPublishResult,
  AdminWebsiteDeleteResult,
  AdminStorageCleanupRetryResult,
  WebsiteStorageCleanupJob,
  ErasureJobSummary,
  ErasureJobDiagnosticsResult,
  ErasureSchemaAudit,
  AdminErasureReverifyResult,
  WebsiteBlogPost,
  WebsiteBlogPostDraftInput,
  WebsiteBlogConfig,
  MerchantCheckoutSettings,
  MerchantGatewaySecretInput,
  MerchantGatewaySecretStatus,
  ProductCategory,
  WebsiteProductItem,
} from '../types';
import {
  INITIAL_STORES,
  INITIAL_USER,
  INITIAL_ONBOARDING,
  INITIAL_PRODUCTS,
  INITIAL_ORDERS,
  INITIAL_CUSTOMERS,
  INITIAL_INVENTORY_LOGS,
  INITIAL_LANDING_PAGES,
  INITIAL_AUTOMATIONS,
  INITIAL_WEBSITE_REQUESTS,
  INITIAL_TEAM_MEMBERS,
  INITIAL_SUPPORT_TICKETS,
  INITIAL_NOTIFICATIONS,
  INITIAL_INVOICES,
  INITIAL_SUBSCRIBED_WEBSITES,
} from '../data/mockData';
import {
  DEFAULT_WEBSITE_SUBSCRIPTION_PLAN,
  DashboardPlanId,
  evaluateServiceAccessState,
  getDashboardPlanById,
  normalizeDashboardPlanId,
  resolveAuthoritativeServicePrice,
} from '../data/pricingConfig';
import {
  NAGAD_PERSONAL_NUMBER,
  NAGAD_ACCOUNT_TYPE_EN,
  NAGAD_DEFAULT_ADMIN_INSTRUCTIONS,
} from '../data/paymentGatewaysConfig';
import {
  BUSINESS_CAPABILITY_REGISTRY,
  createDefaultBusinessWorkspace,
  normalizeBusinessNiche,
  sanitizePublicBusinessWorkspace,
} from '../data/businessCapabilities';
import {
  BLOG_SUBSCRIPTION_REQUIRED_MESSAGE,
  THIRTY_DAYS_MS,
  evaluateWebsiteBlogSubscriptionAccess,
  executeApproveAndPublishWorkflow,
  getWebsiteSubscriptionExpiryMs,
  hasDuplicateActiveTransactionReference,
  isPlatformAdminAccountEmail,
  isWebsitePaymentService,
  isWebsiteSubscriptionExpired,
  isWebsiteTrulyLive,
  validateClientWriteSessionOwnership,
  validateManualPaymentSubmissionInput,
} from '../lib/paymentWorkflow';
import {
  supabase,
  supabaseProjectRef,
  isSupabaseConfigured,
  ensureActiveSupabaseSession,
  verifyServicePricingViaServer,
  UUID_REGEX,
  validateSubdomainFormat,
  signInWithGoogle,
  signInWithEmail,
  signUpWithEmail,
  resetPasswordForEmail,
  updateUserPassword,
  resendVerificationEmail,
  signOutFromSupabase,
  peekAdminOAuthIntent,
  getUserProfile,
  upsertUserProfile,
  getSupabaseConfigStatus,
  fetchUserServiceTrials,
  activateServiceTrialInDb,
  RawServiceTrialRow,
  fetchUserPaymentRequests,
  fetchPaymentRequestByIdFromDb,
  createPaymentRequestInDb,
  adminApprovePaymentInDb,
  adminRejectPaymentInDb,
  RawPaymentRequestRow,
  fetchPublishedWebsiteBySubdomain,
  fetchPublishedWebsiteByDomain,
  normalizeCustomDomainHost,
  fetchSubscribedWebsiteByIdFromDb,
  publishClientWebsiteInDb,
  updateClientWebsiteInDb,
  unpublishClientWebsiteInDb,
  createSubscribedWebsiteInDb,
  fetchUserSubscribedWebsitesFromDb,
  checkRemoteSubdomainAvailability,
  cancelClientWebsiteSubscriptionInDb,
  adminUpdateWebsiteLifecycleInDb,
  adminDeleteSubscribedWebsiteInDb,
  adminRetryWebsiteStorageCleanupInDb,
  fetchPendingWebsiteStorageCleanupsFromDb,
  fetchAllWebsiteErasureJobsFromDb,
  fetchWebsiteErasureDiagnosticsFromDb,
  adminReverifyWebsiteErasureJobInDb,
  fetchWebsiteBlogPostsFromDb,
  createWebsiteBlogPostInDb,
  updateWebsiteBlogPostInDb,
  deleteWebsiteBlogPostInDb,
  updateWebsiteBlogConfigInDb,
  fetchMerchantCheckoutSettingsFromApi,
  saveMerchantCheckoutSettingsToApi,
  fetchUserStoresFromDb,
  createStoreInDb,
  updateStoreInDb,
  fetchPaymentGatewayConfigsFromDb,
  adminUpdatePaymentGatewayConfigInDb,
  fetchServicePricingCatalogFromDb,
  fetchWebsiteLifecycleAuditLogsFromDb,
  fetchStoreProductsFromDb,
  fetchProductsByIdsFromDb,
  createProductInDb,
  updateProductInDb,
  deleteProductInDb,
  fetchStoreProductCategoriesFromDb,
  createProductCategoryInDb,
  updateProductCategoryInDb,
  deleteProductCategoryInDb,
  fetchStoreOrdersFromDb,
  fetchOrdersForStoresFromDb,
  createOrderInDb,
  updateOrderInDb,
  fetchStoreCustomersFromDb,
  fetchCustomersForStoresFromDb,
  createCustomerInDb,
  updateCustomerInDb,
  deleteCustomerInDb,
  fetchStoreInventoryMovementsFromDb,
  fetchInventoryMovementsForStoresFromDb,
  createInventoryMovementInDb,
  fetchStoreMembersFromDb,
  inviteStoreMemberInDb,
  removeStoreMemberInDb,
  fetchSupportTicketsFromDb,
  createSupportTicketInDb,
  updateSupportTicketInDb,
  uploadWebsiteAssetToStorage,
  deleteWebsiteAssetFromStorage,
  submitPublicWebsiteOrderInDb,
  submitPublicWebsiteInquiryInDb,
  clearCustomerPortalSessionActive,
  clearCustomerOAuthIntentStorage,
  isCustomerPortalSessionActive,
  isOnStorefrontCustomerPath,
  isTenantSubdomainHost,
  getMainAppOrigin,
} from '../lib/supabase';
import {
  appendStatusHistoryEntry,
  buildOrderStatusHistory,
} from '../lib/customerPortal';
import {
  PublicCustomerInquiryInput,
  PublicCustomerOrderInput,
  buildWebsiteProductItemFromProduct,
  extractPublicStorefrontMeta,
  getEffectiveProductUnitPrice,
  isUntouchedDisabledBlogConfig,
  mapResolvedPublicWebsitePayload,
  mergeStoreProductsWithWebsites,
  normalizeCustomerPhone,
  normalizeWebsiteBlogConfig,
  phonesMatch,
  removeProductFromWebsiteCatalog,
  resolveEffectiveStorefrontBlogConfig,
  upsertProductIntoWebsiteCatalog,
  validatePublicCustomerInquiryInput,
  validatePublicCustomerOrderInput,
} from '../lib/storefrontSync';
import {
  AUTHORIZED_ADMIN_EMAIL,
  isAuthorizedAdminEmail,
  isAuthUserEmailVerified,
  verifyServerAdminSession,
} from '../lib/adminSecurity';
import { emitPaymentDiagnostic } from '../lib/paymentDiagnostics';
import {
  ThemePreference,
  ResolvedTheme,
  THEME_STORAGE_KEY,
  readStoredThemePreference,
  getSystemPrefersDark,
  resolveEffectiveTheme,
  applyResolvedThemeToDocument,
} from '../lib/theme';
import {
  StoreWorkspaceCoordinator,
  StoreWorkspaceResolution,
  StoreWorkspaceStatus,
  resolveTargetStoreIdForProduct,
} from '../lib/storeWorkspace';
import { sanitizeCheckoutSettingsForPublic } from '../lib/checkoutSettings';
import {
  UNCATEGORIZED_LABEL,
  detachDeletedCategoryFromProducts,
  ensureUniqueCategorySlug,
  isProductCompatibleWithCategory,
  resolveAllProductCategoryMatches,
  sanitizeCategoriesForTenant,
  sortProductCategories,
  validateProductCategoryInput,
} from '../lib/productCategories';

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'info' | 'warning' | 'error';
}

interface AppContextType {
  // Theme
  theme: ResolvedTheme;
  themePreference: ThemePreference;
  setThemePreference: (preference: ThemePreference) => void;
  toggleTheme: () => void;

  // Real Supabase Auth & User
  user: User | null;
  role: UserRole;
  sessionScope: 'merchant' | 'admin' | 'customer';
  isCustomerSessionOnly: boolean;
  isAuthenticated: boolean;
  isAuthLoading: boolean;
  setAuthenticatedUser: (user: User, options?: { scope?: 'merchant' | 'admin' | 'customer' }) => void;
  loginWithGoogle: (
    customRedirectTo?: string,
    options?: { nextPath?: string }
  ) => Promise<{ error: Error | null }>;
  loginAsCustomerWithGoogle: (subdomain: string, returnPath: string) => Promise<{ error: Error | null }>;
  transitionCustomerToMerchantOnboarding: () => Promise<{
    status: 'ready' | 'needs_auth' | 'cross_origin';
    targetPath: string;
    redirectUrl?: string;
  }>;
  hydrateMerchantWorkspace: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<{ user: User | null; error: Error | null }>;
  registerWithEmail: (name: string, email: string, password: string, businessName: string) => Promise<{ user: User | null; needsEmailConfirmation: boolean; error: Error | null }>;
  requestPasswordReset: (email: string) => Promise<{ error: Error | null }>;
  updatePassword: (password: string) => Promise<{ error: Error | null }>;
  resendVerification: (email: string) => Promise<{ error: Error | null }>;
  logout: (options?: { silent?: boolean }) => Promise<void>;
  switchRole: (role: UserRole) => void;

  // Stores
  stores: Store[];
  activeStore: Store;
  activeStoreId: string;
  isStoreInitializing: boolean;
  storeInitStatus: StoreWorkspaceStatus;
  storeInitError: string | null;
  retryStoreInitialization: () => Promise<string | undefined>;
  setActiveStoreId: (id: string) => void;
  updateActiveStore: (updated: Partial<Store>) => void;

  // Onboarding
  onboarding: OnboardingData;
  updateOnboarding: (data: Partial<OnboardingData>) => void;
  completeOnboarding: (overrides?: Partial<OnboardingData>) => Promise<void>;

  // Products
  products: Product[];
  productCategories: ProductCategory[];
  isCategoriesLoading: boolean;
  refreshProductCategories: () => Promise<void>;
  addProductCategory: (input: {
    storeId?: string;
    websiteId?: string;
    name: string;
    slug?: string;
    description?: string;
    imageUrl?: string;
    sortOrder?: number;
    isActive?: boolean;
  }) => Promise<{ category: ProductCategory | null; error?: string }>;
  updateProductCategory: (
    id: string,
    updates: Partial<{
      name: string;
      slug: string;
      description: string;
      imageUrl?: string;
      sortOrder: number;
      isActive: boolean;
      websiteId?: string;
    }>
  ) => Promise<{ category: ProductCategory | null; error?: string }>;
  deleteProductCategory: (
    id: string
  ) => Promise<{ success: boolean; detachedCount: number; error?: string }>;
  productSyncStatusMap: Record<string, 'saving' | 'saved' | 'syncing' | 'synced' | 'error'>;
  retryProductWebsiteSync: (productId: string) => Promise<{ success: boolean; message: string }>;
  addProduct: (product: Omit<Product, 'id' | 'salesCount' | 'rating'>) => Promise<Product | null>;
  updateProduct: (
    id: string,
    product: Partial<Product>,
    options?: { silentToast?: boolean }
  ) => Promise<Product | null>;
  batchUpdateProductCategoryAssignments: (
    patches: Array<{
      productId: string;
      categoryIds: string[];
      categoryId?: string;
      category: string;
    }>
  ) => Promise<{ updatedCount: number; failedCount: number; errors?: string[] }>;
  deleteProduct: (id: string) => Promise<boolean>;
  adjustProductStock: (id: string, delta: number, reason: string) => void;
  publishProductToWebsite: (
    productId: string,
    websiteId?: string
  ) => Promise<{ success: boolean; message: string }>;
  unpublishProductFromWebsite: (
    productId: string,
    websiteId?: string
  ) => Promise<{ success: boolean; message: string }>;
  ensureMerchantStore: (preferredName?: string) => Promise<string | undefined>;

  // Orders
  orders: Order[];
  isOrdersLoading: boolean;
  ordersLoadError: string | null;
  isOrderRealtimeLive: boolean;
  lastOrderSyncAt: string | null;
  orderSoundEnabled: boolean;
  setOrderSoundEnabled: (enabled: boolean) => void;
  refreshStoreOrders: (options?: { silent?: boolean }) => Promise<void>;
  addOrder: (order: Omit<Order, 'id' | 'orderNumber' | 'createdAt'>) => void;
  submitPublicCustomerOrder: (
    input: PublicCustomerOrderInput
  ) => Promise<{ success: boolean; message: string; order?: Order; code?: string }>;
  submitPublicCustomerInquiry: (
    input: PublicCustomerInquiryInput
  ) => Promise<{ success: boolean; message: string; ticketNumber?: string; code?: string }>;
  updateOrderStatus: (id: string, status: OrderStatus) => void;
  updateOrderPaymentStatus: (id: string, paymentStatus: PaymentStatus) => void;
  updateOrderTracking: (id: string, courierName: string, trackingCode: string) => void;

  // Customers
  customers: Customer[];
  refreshStoreCustomers: (options?: { silent?: boolean }) => Promise<void>;
  addCustomer: (customer: Omit<Customer, 'id' | 'totalSpent' | 'ordersCount' | 'lastOrderDate' | 'createdAt'>) => void;
  updateCustomer: (id: string, customer: Partial<Customer>) => void;
  deleteCustomer: (id: string) => void;
  addCustomerNote: (id: string, note: string) => void;

  // Inventory
  inventoryLogs: InventoryMovement[];

  // Landing Page Builder
  landingPages: LandingPage[];
  createLandingPage: (page: Omit<LandingPage, 'id' | 'visitors' | 'conversions' | 'updatedAt'>) => LandingPage;
  updateLandingPage: (id: string, page: Partial<LandingPage>) => void;
  deleteLandingPage: (id: string) => void;
  togglePublishLandingPage: (id: string) => void;

  // Automations
  automations: AIAutomation[];
  toggleAutomation: (id: string) => void;
  updateAutomation: (id: string, data: Partial<AIAutomation>) => void;
  testRunAutomation: (id: string) => void;

  // Website Requests (One-time bespoke)
  websiteRequests: WebsiteRequest[];
  addWebsiteRequest: (req: Omit<WebsiteRequest, 'id' | 'status' | 'createdAt'>) => void;
  updateWebsiteRequestStatus: (id: string, status: WebsiteRequest['status']) => void;

  // Subscribed Websites (GoAMAAS Website - ৳600/month recurring plan)
  websiteSubscriptionPlan: WebsiteSubscriptionPlanConfig;
  updateWebsiteSubscriptionPlanConfig: (updates: Partial<WebsiteSubscriptionPlanConfig>) => void;
  subscribedWebsites: SubscribedWebsite[];
  isWebsitesLoading: boolean;
  websitesLoadError: string | null;
  createSubscribedWebsite: (data: CreateSubscribedWebsiteInput) => Promise<SubscribedWebsite>;
  updateSubscribedWebsite: (
    id: string,
    updates: Partial<SubscribedWebsite>,
    options?: { saveAsDraftOnly?: boolean; silentToast?: boolean; clearDraft?: boolean }
  ) => Promise<{ success: boolean; error?: Error }>;
  saveWebsiteDraft: (id: string, updates: Partial<SubscribedWebsite>) => Promise<{ success: boolean; error?: Error }>;
  publishWebsiteUpdates: (id: string, updates?: Partial<SubscribedWebsite>) => Promise<{ success: boolean; message: string }>;
  uploadWebsiteAsset: (params: {
    file: File;
    folder: 'logos' | 'heroes' | 'banners' | 'products' | 'categories' | 'sections' | 'blog';
    websiteId?: string;
  }) => Promise<{ publicUrl: string | null; error: Error | null }>;
  removeWebsiteAsset: (publicUrl: string) => Promise<void>;
  blogPosts: WebsiteBlogPost[];
  isBlogLoading: boolean;
  createBlogPost: (input: WebsiteBlogPostDraftInput) => Promise<WebsiteBlogPost>;
  updateBlogPost: (postId: string, updates: Partial<WebsiteBlogPostDraftInput>) => Promise<WebsiteBlogPost>;
  deleteBlogPost: (postId: string) => Promise<void>;
  updateBlogConfig: (websiteId: string, config: WebsiteBlogConfig) => Promise<void>;
  refreshBlogPosts: (websiteId?: string) => Promise<void>;
  fetchWebsiteCheckoutSettings: (websiteId: string) => Promise<{
    checkoutSettings: MerchantCheckoutSettings | null;
    apiSecretStatuses: Record<string, MerchantGatewaySecretStatus>;
    error: Error | null;
  }>;
  saveWebsiteCheckoutSettings: (params: {
    websiteId: string;
    checkoutSettings: MerchantCheckoutSettings;
    gatewaySecrets?: Record<string, MerchantGatewaySecretInput>;
  }) => Promise<{
    success: boolean;
    checkoutSettings?: MerchantCheckoutSettings;
    apiSecretStatuses?: Record<string, MerchantGatewaySecretStatus>;
    error?: Error;
  }>;
  renewSubscribedWebsite: (id: string, reason?: string) => Promise<{ success: boolean; message: string }>;
  suspendSubscribedWebsite: (id: string, reason?: string) => Promise<{ success: boolean; message: string }>;
  reactivateSubscribedWebsite: (id: string, reason?: string) => Promise<{ success: boolean; message: string }>;
  adminDeleteSubscribedWebsite: (
    id: string,
    confirm?: { confirmSubdomain?: string; explicitConfirmed?: boolean; reason?: string }
  ) => Promise<AdminWebsiteDeleteResult>;
  pendingStorageCleanups: WebsiteStorageCleanupJob[];
  refreshPendingStorageCleanups: (options?: { forceRefresh?: boolean }) => Promise<void>;
  retryWebsiteStorageCleanup: (websiteId: string) => Promise<AdminStorageCleanupRetryResult>;
  fetchAllWebsiteErasureJobs: (
    statusFilter?: string,
    limit?: number,
    options?: { forceRefresh?: boolean }
  ) => Promise<{
    jobs: ErasureJobSummary[];
    schemaAudit: ErasureSchemaAudit;
    storageBuckets?: import('../lib/websiteErasure').WebsiteErasureReport['storageBuckets'];
    statusCode?: number;
    retryAfterSec?: number;
    error: string | null;
  }>;
  fetchWebsiteErasureDiagnostics: (
    websiteId: string,
    options?: { forceRefresh?: boolean }
  ) => Promise<ErasureJobDiagnosticsResult>;
  reverifyWebsiteErasureJob: (
    websiteId: string,
    options?: { objectPaths?: string[]; reason?: string; autoRetryCleanup?: boolean }
  ) => Promise<AdminErasureReverifyResult>;
  websiteLifecycleAuditLogs: WebsiteLifecycleAuditLog[];
  refreshWebsiteLifecycleAuditLogs: (options?: { forceRefresh?: boolean }) => Promise<void>;
  servicePricingCatalog: ServicePricingCatalogEntry[];
  isPricingCatalogLoading: boolean;
  isPricingCatalogLoaded: boolean;
  pricingCatalogError: string | null;
  refreshServicePricingCatalog: () => Promise<ServicePricingCatalogEntry[] | null>;
  checkSubdomainAvailability: (subdomain: string, excludeId?: string) => { available: boolean; reason?: string };
  checkSubdomainAvailabilityAsync: (subdomain: string, excludeId?: string) => Promise<{ available: boolean; reason?: string }>;
  refreshSubscribedWebsites: (options?: { forceRefresh?: boolean }) => Promise<void>;
  requestWebsiteContentUpdate: (websiteId: string, details: string) => void;

  // Subscriptions & Billing
  currentPlan: DashboardPlanId;
  trialDaysLeft: number;
  invoices: Invoice[];
  updatePlan: (plan: DashboardPlanId | Uppercase<DashboardPlanId>) => void;
  cancelSubscription: () => void;

  // Independent 7-Day Free Trial System For Every Service
  serviceTrials: ServiceTrialRecord[];
  isTrialsLoading: boolean;
  getServiceAccess: (serviceId: string, serviceName: string, category: ServiceTrialCategory) => ServiceAccessStatus;
  activateServiceTrial: (serviceId: string, serviceName: string, category: ServiceTrialCategory) => Promise<{ success: boolean; message: string; trial?: ServiceTrialRecord }>;
  refreshServiceTrials: () => Promise<void>;

  // Payment Requests & Gateways System
  paymentRequests: PaymentRequest[];
  isPaymentsLoading: boolean;
  paymentsLoadError: string | null;
  paymentGatewayConfigs: PaymentGatewayConfig[];
  isGatewaysLoading: boolean;
  refreshPaymentGatewayConfigs: () => Promise<PaymentGatewayConfig[] | null>;
  submitPaymentRequest: (params: {
    expectedUserId?: string;
    serviceType: 'website_subscription' | 'website_package' | 'dashboard_plan' | 'ai_automation';
    serviceId: string;
    serviceName: string;
    planTier: string;
    amount: number;
    paymentMethod: PaymentMethodType;
    transactionId?: string;
    senderNumber?: string;
    bankName?: string;
    bankAccountName?: string;
    bankReference?: string;
  }) => Promise<{ success: boolean; message: string; request?: PaymentRequest }>;
  adminApprovePayment: (requestId: string, notes?: string) => Promise<{ success: boolean; message: string }>;
  adminApproveAndPublishPayment: (
    requestId: string,
    notes?: string
  ) => Promise<ApproveAndPublishResult>;
  adminRetryPublishForPayment: (requestId: string) => Promise<ApproveAndPublishResult>;
  adminRejectPayment: (requestId: string, reason: string) => Promise<{ success: boolean; message: string }>;
  refreshPaymentRequests: (options?: { asAdmin?: boolean; forceRefresh?: boolean }) => Promise<void>;
  updatePaymentGatewayConfig: (id: string, updates: Partial<PaymentGatewayConfig>) => Promise<boolean>;
  publishWebsite: (websiteId: string) => Promise<{ success: boolean; message: string }>;
  unpublishWebsite: (websiteId: string) => Promise<{ success: boolean; message: string }>;
  cancelWebsiteSubscription: (websiteId: string) => Promise<{ success: boolean; message: string }>;
  resolvePublicWebsite: (
    subdomain: string,
    options?: { customDomain?: string }
  ) => Promise<{ site: SubscribedWebsite | null; notFound: boolean }>;

  // Team
  teamMembers: TeamMember[];
  addTeamMember: (member: Omit<TeamMember, 'id' | 'joinedAt'>) => void;
  removeTeamMember: (id: string) => void;

  // Support
  supportTickets: SupportTicket[];
  refreshSupportTickets: () => Promise<void>;
  createSupportTicket: (subject: string, category: SupportTicket['category'], priority: SupportTicket['priority'], text: string) => void;
  replySupportTicket: (ticketId: string, text: string) => void;
  resolveSupportTicket: (ticketId: string, nextStatus?: SupportTicket['status']) => void;

  // Notifications
  notifications: AppNotification[];
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  clearNotifications: () => void;

  // Toast
  toasts: ToastMessage[];
  showToast: (message: string, type?: ToastMessage['type']) => void;
  removeToast: (id: string) => void;

  // Reset
  resetDemoData: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

function getStored<T>(key: string, defaultValue: T): T {
  try {
    const item = localStorage.getItem(`goamaas_${key}`);
    return item ? JSON.parse(item) : defaultValue;
  } catch {
    return defaultValue;
  }
}

function setStored<T>(key: string, value: T): void {
  try {
    localStorage.setItem(`goamaas_${key}`, JSON.stringify(value));
  } catch (err) {
    console.error('Failed to save to localStorage:', err);
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Theme (Light, Dark, System)
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() =>
    readStoredThemePreference()
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => getSystemPrefersDark());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };
    setSystemPrefersDark(mediaQuery.matches);
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
    mediaQuery.addListener(handleChange);
    return () => mediaQuery.removeListener(handleChange);
  }, []);

  const theme: ResolvedTheme = resolveEffectiveTheme(themePreference, systemPrefersDark);

  useEffect(() => {
    applyResolvedThemeToDocument(theme);
  }, [theme]);

  const setThemePreference = useCallback((preference: ThemePreference) => {
    setThemePreferenceState(preference);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {}
  }, []);

  const toggleTheme = useCallback(() => {
    setThemePreference(theme === 'light' ? 'dark' : 'light');
  }, [theme, setThemePreference]);

  // Toast System
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, type: ToastMessage['type'] = 'success') => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      setToasts((prev) => [...prev, { id, message, type }]);
      setTimeout(() => {
        removeToast(id);
      }, 4000);
    },
    [removeToast]
  );

  // User & Auth State (Authoritative Supabase session when configured; never trust metadata/localStorage for admin role)
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [user, setUser] = useState<User | null>(() => {
    if (isSupabaseConfigured) return null;
    const stored = getStored<User | null>('user', INITIAL_USER);
    return stored ? { ...stored, role: 'merchant' } : null;
  });
  const [role, setRole] = useState<UserRole>('merchant');
  const [sessionScope, setSessionScope] = useState<'merchant' | 'admin' | 'customer'>(() =>
    isCustomerPortalSessionActive() ? 'customer' : 'merchant'
  );
  const sessionScopeRef = useRef<'merchant' | 'admin' | 'customer'>(sessionScope);
  const verifiedAdminUserIdRef = useRef<string | null>(null);

  // Real Stores (persisted in public.stores when Supabase is configured)
  const [stores, setStores] = useState<Store[]>(() =>
    isSupabaseConfigured ? [] : getStored('stores', INITIAL_STORES)
  );
  const [activeStoreId, setActiveStoreIdState] = useState<string>(() =>
    isSupabaseConfigured ? '' : getStored('activeStoreId', '')
  );
  const [isStoreInitializing, setIsStoreInitializing] = useState<boolean>(false);
  const [storeInitStatus, setStoreInitStatus] = useState<StoreWorkspaceStatus>(() =>
    isSupabaseConfigured ? 'idle' : 'ready'
  );
  const [storeInitError, setStoreInitError] = useState<string | null>(null);

  const userRef = useRef<User | null>(user);
  const roleRef = useRef<UserRole>(role);
  const isAuthLoadingRef = useRef<boolean>(isAuthLoading);
  const storesRef = useRef<Store[]>(stores);
  const activeStoreIdRef = useRef<string>(activeStoreId);
  const lastWebsitesFetchAtRef = useRef<number>(0);
  const lastPaymentsFetchAtRef = useRef<number>(0);
  const lastCleanupsFetchAtRef = useRef<number>(0);
  const lastAuditLogsFetchAtRef = useRef<number>(0);
  const lastOrdersFetchAtRef = useRef<number>(0);
  const lastCustomersFetchAtRef = useRef<number>(0);

  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    roleRef.current = role;
  }, [role]);
  useEffect(() => {
    sessionScopeRef.current = sessionScope;
  }, [sessionScope]);
  useEffect(() => {
    isAuthLoadingRef.current = isAuthLoading;
  }, [isAuthLoading]);
  useEffect(() => {
    storesRef.current = stores;
  }, [stores]);
  useEffect(() => {
    activeStoreIdRef.current = activeStoreId;
  }, [activeStoreId]);

  // Onboarding
  const [onboarding, setOnboarding] = useState<OnboardingData>(() => getStored('onboarding', INITIAL_ONBOARDING));

  useEffect(() => {
    setStored('onboarding', onboarding);
  }, [onboarding]);

  const onboardingRef = useRef<OnboardingData>(onboarding);
  useEffect(() => {
    onboardingRef.current = onboarding;
  }, [onboarding]);

  const updateOnboarding = (data: Partial<OnboardingData>) => {
    setOnboarding((prev) => ({ ...prev, ...data }));
  };

  const storeCoordinatorRef = useRef<StoreWorkspaceCoordinator | null>(null);
  if (!storeCoordinatorRef.current) {
    storeCoordinatorRef.current = new StoreWorkspaceCoordinator({
      fetchStores: fetchUserStoresFromDb,
      createStore: createStoreInDb,
      linkUserProfileStore: async (uid, sid) => {
        await upsertUserProfile({ id: uid, store_id: sid });
      },
      onStateChange: (snapshot) => {
        setIsStoreInitializing(snapshot.isInitializing);
        setStoreInitStatus(snapshot.status);
        setStoreInitError(snapshot.error);
        if (isSupabaseConfigured) {
          storesRef.current = snapshot.stores;
          activeStoreIdRef.current = snapshot.activeStoreId;
          setStores(snapshot.stores);
          setActiveStoreIdState(snapshot.activeStoreId);
        }
      },
    });
  }

  // Helper to construct User object strictly from Supabase auth user + authoritative public.profiles row
  const buildUserFromSession = async (
    sessionUser: any,
    overrideScope?: 'merchant' | 'admin' | 'customer'
  ): Promise<{ parsedUser: User; resolvedScope: 'merchant' | 'admin' | 'customer' }> => {
    const userId = sessionUser.id;
    const meta = sessionUser.user_metadata || {};
    const avatarUrl =
      typeof meta.avatar_url === 'string' && meta.avatar_url
        ? meta.avatar_url
        : typeof meta.picture === 'string' && meta.picture
        ? meta.picture
        : undefined;

    const isCustomerContext =
      overrideScope === 'customer' ||
      (overrideScope === undefined && isCustomerPortalSessionActive(userId));

    if (isCustomerContext) {
      const custName =
        (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
        (typeof meta.name === 'string' && meta.name.trim()) ||
        sessionUser.email?.split('@')[0] ||
        'Customer';
      return {
        parsedUser: {
          id: userId,
          name: custName,
          email: sessionUser.email || '',
          avatar: avatarUrl,
          role: 'merchant',
          storeId: '',
        },
        resolvedScope: 'customer',
      };
    }

    let { profile } = await getUserProfile(userId);

    const fullName =
      profile?.full_name ||
      meta.full_name ||
      meta.name ||
      sessionUser.email?.split('@')[0] ||
      'Merchant';

    const isOnAdminRoute =
      typeof window !== 'undefined' &&
      (window.location.pathname === '/admin' ||
        window.location.pathname.startsWith('/admin/') ||
        window.location.pathname === '/auth/callback' ||
        Boolean(peekAdminOAuthIntent()));

    // Ensure profile row exists for OAuth / confirmed merchant users without trusting metadata role
    // Never auto-provision a merchant profile row while inside /admin routes or /auth/callback
    if (!profile && isSupabaseConfigured && !isOnAdminRoute) {
      await upsertUserProfile({
        id: userId,
        full_name: fullName,
        email: sessionUser.email || '',
        role: 'merchant',
        onboarding_completed: Boolean(meta.onboarding_completed),
      });
      const refreshed = await getUserProfile(userId);
      profile = refreshed.profile;
    }

    // SECURITY: Never trust user_metadata.role or localStorage for admin authorization;
    // require authorized email + verified email + profile.role === 'admin' + server RPC is_admin()
    let verifiedRole: UserRole = 'merchant';
    if (
      isAuthorizedAdminEmail(sessionUser.email) &&
      isAuthUserEmailVerified(sessionUser) &&
      isSupabaseConfigured &&
      supabase &&
      (profile?.role === 'admin' || verifiedAdminUserIdRef.current === userId)
    ) {
      const { data: rpcAdmin, error: rpcErr } = await supabase.rpc('is_admin');
      if (!rpcErr && rpcAdmin === true) {
        verifiedRole = 'admin';
        verifiedAdminUserIdRef.current = userId;
      } else if (!rpcErr && rpcAdmin === false) {
        verifiedAdminUserIdRef.current = null;
      } else if (rpcErr && verifiedAdminUserIdRef.current === userId) {
        // Preserve already-verified admin role in this tab across transient TOKEN_REFRESHED network blips
        verifiedRole = 'admin';
      }
    }
    const verifiedStoreId =
      profile?.store_id && UUID_REGEX.test(profile.store_id) ? profile.store_id : '';

    const dbOnboardingCompleted = Boolean(profile?.onboarding_completed || meta.onboarding_completed);
    setOnboarding((prev) =>
      prev.completed === dbOnboardingCompleted
        ? prev
        : { ...prev, completed: dbOnboardingCompleted }
    );

    return {
      parsedUser: {
        id: userId,
        name: fullName,
        email: sessionUser.email || '',
        avatar: avatarUrl || profile?.avatar_url || undefined,
        role: verifiedRole,
        storeId: verifiedStoreId,
      },
      resolvedScope: verifiedRole === 'admin' ? 'admin' : 'merchant',
    };
  };

  const clearAuthenticatedSessionState = useCallback(() => {
    verifiedAdminUserIdRef.current = null;
    clearCustomerPortalSessionActive();
    sessionScopeRef.current = 'merchant';
    setSessionScope('merchant');
    storeCoordinatorRef.current?.resetForUnauthenticated();
    setUser(null);
    setRole('merchant');
    setPaymentsLoadError(null);
    setWebsitesLoadError(null);
    if (isSupabaseConfigured) {
      setStores([]);
      setActiveStoreIdState('');
      setIsStoreInitializing(false);
      setStoreInitStatus('idle');
      setStoreInitError(null);
      setProducts([]);
      setProductCategories([]);
      setOrders([]);
      setCustomers([]);
      setInventoryLogs([]);
      setTeamMembers([]);
      setSupportTickets([]);
      setInvoices([]);
      setNotifications([]);
      setSubscribedWebsites([]);
      setPaymentRequests([]);
      setServiceTrials([]);
      setWebsiteLifecycleAuditLogs([]);
      setPendingStorageCleanups([]);
      setServicePricingCatalog([]);
      setIsPricingCatalogLoaded(false);
      setIsPricingCatalogLoading(false);
      setPricingCatalogError(null);
      setCurrentPlan('starter');
      setOnboarding(INITIAL_ONBOARDING);
    }
    try {
      localStorage.removeItem('goamaas_user');
      localStorage.removeItem('goamaas_stores');
      localStorage.removeItem('goamaas_activeStoreId');
      localStorage.removeItem('goamaas_products');
      localStorage.removeItem('goamaas_productCategories');
      localStorage.removeItem('goamaas_orders');
      localStorage.removeItem('goamaas_customers');
      localStorage.removeItem('goamaas_inventoryLogs');
      localStorage.removeItem('goamaas_teamMembers');
      localStorage.removeItem('goamaas_supportTickets');
      localStorage.removeItem('goamaas_invoices');
      localStorage.removeItem('goamaas_subscribedWebsites');
      localStorage.removeItem('goamaas_payment_requests');
      localStorage.removeItem('goamaas_service_trials');
      if (isSupabaseConfigured) {
        localStorage.removeItem('goamaas_onboarding');
        localStorage.removeItem('goamaas_landingPages');
        localStorage.removeItem('goamaas_websiteRequests');
      }
    } catch {}
  }, []);

  const applyStableUserState = useCallback(
    (parsedUser: User, nextScope: 'merchant' | 'admin' | 'customer' = 'merchant') => {
      sessionScopeRef.current = nextScope;
      setSessionScope(nextScope);
      if (nextScope !== 'customer') {
        storeCoordinatorRef.current?.syncUserSession(parsedUser.id);
      }
      setUser((prev) => {
        if (
          prev &&
          prev.id === parsedUser.id &&
          prev.name === parsedUser.name &&
          prev.email === parsedUser.email &&
          prev.avatar === parsedUser.avatar &&
          prev.role === parsedUser.role &&
          prev.storeId === parsedUser.storeId
        ) {
          return prev;
        }
        return parsedUser;
      });
      setRole((prevRole) => (prevRole === parsedUser.role ? prevRole : parsedUser.role));
    },
    []
  );

  // Supabase Auth Listener & Persistent Session Initialization
  useEffect(() => {
    if (isSupabaseConfigured && supabase) {
      supabase.auth
        .getSession()
        .then(async ({ data: { session }, error }) => {
          if (error) {
            console.error('Supabase getSession error:', error);
          }
          if (session?.user) {
            try {
              const { parsedUser, resolvedScope } = await buildUserFromSession(session.user);
              applyStableUserState(parsedUser, resolvedScope);
            } catch (e) {
              console.error('Failed to parse Supabase session user:', e);
              clearAuthenticatedSessionState();
            }
          } else {
            clearAuthenticatedSessionState();
          }
          isAuthLoadingRef.current = false;
          setIsAuthLoading(false);
        })
        .catch(() => {
          isAuthLoadingRef.current = false;
          setIsAuthLoading(false);
        });

      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_OUT' || !session?.user) {
          clearAuthenticatedSessionState();
        } else if (session?.user) {
          try {
            const { parsedUser, resolvedScope } = await buildUserFromSession(session.user);
            applyStableUserState(parsedUser, resolvedScope);
          } catch (e) {
            console.error('Error during onAuthStateChange user sync:', e);
          }
        }
        isAuthLoadingRef.current = false;
        setIsAuthLoading(false);
      });

      return () => {
        subscription.unsubscribe();
      };
    } else {
      isAuthLoadingRef.current = false;
      setIsAuthLoading(false);
    }
  }, [applyStableUserState, clearAuthenticatedSessionState]);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setStored('user', user);
    } else {
      localStorage.removeItem('goamaas_user');
    }
    if (user) {
      setRole(user.role);
    }
  }, [user]);

  const setAuthenticatedUser = useCallback(
    (newUser: User, options?: { scope?: 'merchant' | 'admin' | 'customer' }) => {
      const nextScope =
        options?.scope ||
        (isCustomerPortalSessionActive(newUser.id)
          ? 'customer'
          : newUser.role === 'admin'
          ? 'admin'
          : 'merchant');
      const safeRole: UserRole =
        nextScope !== 'customer' &&
        isSupabaseConfigured &&
        newUser.role === 'admin' &&
        isAuthorizedAdminEmail(newUser.email)
          ? 'admin'
          : 'merchant';
      sessionScopeRef.current = nextScope;
      setSessionScope(nextScope);
      if (safeRole === 'admin') {
        verifiedAdminUserIdRef.current = newUser.id;
      }
      setUser((prev) => {
        if (
          prev &&
          prev.id === newUser.id &&
          prev.name === newUser.name &&
          prev.email === newUser.email &&
          prev.avatar === newUser.avatar &&
          prev.role === safeRole &&
          prev.storeId === newUser.storeId
        ) {
          return prev;
        }
        return { ...newUser, role: safeRole };
      });
      setRole((prevRole) => (prevRole === safeRole ? prevRole : safeRole));
    },
    []
  );

  const loginWithGoogle = async (
    customRedirectTo?: string,
    options?: { nextPath?: string }
  ): Promise<{ error: Error | null }> => {
    clearCustomerPortalSessionActive();
    clearCustomerOAuthIntentStorage();
    const result = await signInWithGoogle(
      customRedirectTo,
      options?.nextPath ? { nextPath: options.nextPath } : undefined
    );
    if (result.error) {
      showToast(result.error.message, 'error');
      return { error: result.error };
    }
    return { error: null };
  };

  const loginAsCustomerWithGoogle = async (
    subdomain: string,
    returnPath: string
  ): Promise<{ error: Error | null }> => {
    const result = await signInWithGoogle(undefined, {
      isCustomerFlow: true,
      subdomain,
      returnPath,
    });
    if (result.error) {
      showToast(result.error.message, 'error');
      return { error: result.error };
    }
    return { error: null };
  };

  const loginWithEmail = async (email: string, password: string): Promise<{ user: User | null; error: Error | null }> => {
    if (!isSupabaseConfigured || !supabase) {
      const status = getSupabaseConfigStatus();
      const errorMsg = `Supabase credentials (${status.missingVariables.join(', ')}) are not configured in environment variables.`;
      showToast(errorMsg, 'error');
      return { user: null, error: new Error(errorMsg) };
    }

    clearCustomerPortalSessionActive();
    clearCustomerOAuthIntentStorage();

    const { user: authUser, error } = await signInWithEmail(email, password);
    if (error || !authUser) {
      const err = error || new Error('Authentication failed');
      showToast(err.message, 'error');
      return { user: null, error: err };
    }

    const { parsedUser, resolvedScope } = await buildUserFromSession(authUser, 'merchant');
    applyStableUserState(parsedUser, resolvedScope);
    showToast(`Welcome back, ${parsedUser.name}!`, 'success');
    return { user: parsedUser, error: null };
  };

  const registerWithEmail = async (
    name: string,
    email: string,
    password: string,
    businessName: string
  ): Promise<{ user: User | null; needsEmailConfirmation: boolean; error: Error | null }> => {
    if (!isSupabaseConfigured || !supabase) {
      const status = getSupabaseConfigStatus();
      const errorMsg = `Supabase credentials (${status.missingVariables.join(', ')}) are not configured in environment variables.`;
      showToast(errorMsg, 'error');
      return { user: null, needsEmailConfirmation: false, error: new Error(errorMsg) };
    }

    clearCustomerPortalSessionActive();
    clearCustomerOAuthIntentStorage();

    const { user: authUser, needsEmailConfirmation, error } = await signUpWithEmail(
      name,
      email,
      password,
      businessName
    );

    if (error || !authUser) {
      const err = error || new Error('Registration failed');
      showToast(err.message, 'error');
      return { user: null, needsEmailConfirmation: false, error: err };
    }

    if (needsEmailConfirmation) {
      showToast('Registration successful! Please check your email to verify your account.', 'info');
      return { user: null, needsEmailConfirmation: true, error: null };
    }

    // Active session returned immediately: persist profile and primary store in PostgreSQL
    const { error: profileError } = await upsertUserProfile({
      id: authUser.id,
      full_name: name.trim(),
      email: email.trim(),
      role: 'merchant',
      onboarding_completed: false,
    });
    if (profileError) {
      console.error('Failed to create profile during signup:', profileError);
      showToast(`Account created, but profile initialization failed: ${profileError.message}`, 'warning');
      return { user: null, needsEmailConfirmation, error: new Error(`Account created in Auth, but profile setup failed: ${profileError.message}`) };
    }

    storeCoordinatorRef.current?.syncUserSession(authUser.id);
    const storeResolution = await storeCoordinatorRef.current?.initialize({
      userId: authUser.id,
      userName: name.trim(),
      preferredName: businessName.trim() || `${name.trim()}'s Store`,
      userRole: 'merchant',
      isAdminRoute: false,
      allowAutoProvision: true,
      defaultCategory: 'General E-Commerce',
      defaultCurrency: '৳',
    });

    if (storeResolution?.status === 'error' && storeResolution.error) {
      console.warn('[GoAMAAS] Initial store creation warning during signup:', storeResolution.error);
    }

    const resolvedStoreId = storeResolution?.storeId || '';
    const createdStore =
      storeResolution?.stores?.find((s) => s.id === resolvedStoreId) || storeResolution?.stores?.[0];
    if (resolvedStoreId && createdStore) {
      await upsertUserProfile({
        id: authUser.id,
        store_id: resolvedStoreId,
      });
      setStores(storeResolution?.stores || [createdStore]);
      setActiveStoreIdState(resolvedStoreId);
    }

    const parsedUser: User = {
      id: authUser.id,
      name: name.trim(),
      email: email.trim(),
      role: 'merchant',
      storeId: resolvedStoreId,
    };

    setUser(parsedUser);
    setRole('merchant');
    updateOnboarding({ businessName: businessName.trim(), completed: false });

    showToast(`Welcome ${name}! Your workspace "${businessName}" is ready.`, 'success');
    return { user: parsedUser, needsEmailConfirmation: false, error: null };
  };

  const requestPasswordReset = async (email: string): Promise<{ error: Error | null }> => {
    const result = await resetPasswordForEmail(email);
    if (result.error) {
      showToast(result.error.message, 'error');
    } else {
      showToast('Password recovery instructions sent to your email.', 'success');
    }
    return result;
  };

  const updatePassword = async (newPassword: string): Promise<{ error: Error | null }> => {
    const result = await updateUserPassword(newPassword);
    if (result.error) {
      showToast(result.error.message, 'error');
    } else {
      showToast('Password successfully updated!', 'success');
    }
    return result;
  };

  const resendVerification = async (email: string): Promise<{ error: Error | null }> => {
    const result = await resendVerificationEmail(email);
    if (result.error) {
      showToast(result.error.message, 'error');
    } else {
      showToast('Verification email resent. Please check your inbox.', 'success');
    }
    return result;
  };

  const logout = useCallback(
    async (options?: { silent?: boolean }) => {
      if (isSupabaseConfigured && supabase) {
        await signOutFromSupabase();
      }
      clearAuthenticatedSessionState();
      if (!options?.silent) {
        showToast('Signed out of GoAMAAS session', 'info');
      }
    },
    [clearAuthenticatedSessionState, showToast]
  );

  const switchRole = (newRole: UserRole) => {
    // SECURITY: Client-side role switching can never grant administrator privileges
    if (!isSupabaseConfigured || user?.role !== 'admin') {
      if (newRole === 'admin') {
        showToast('Unauthorized: Administrator privileges are verified server-side.', 'error');
      }
      return;
    }
    setRole(newRole);
  };

  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_stores');
      localStorage.removeItem('goamaas_activeStoreId');
    } else {
      setStored('stores', stores);
      setStored('activeStoreId', activeStoreId);
    }
  }, [stores, activeStoreId]);

  // Single-flight store workspace initialization after auth & profile resolve
  const resolveMerchantStoreForAction = useCallback(
    async (
      preferredName?: string,
      options?: { forceRefresh?: boolean; allowAutoProvision?: boolean }
    ): Promise<StoreWorkspaceResolution> => {
      if (!isSupabaseConfigured || !supabase) {
        const localStore =
          storesRef.current.find((s) => s.id === activeStoreIdRef.current) ||
          storesRef.current[0];
        return {
          storeId: localStore?.id || 'store-1',
          stores: storesRef.current,
          status: 'ready',
          reason: 'resolved',
        };
      }

      let currentUser = userRef.current;
      if (!currentUser?.id && isAuthLoadingRef.current) {
        // Auth bootstrap still in flight (e.g. page refresh or OAuth handoff); verify active session directly
        const authState = await ensureActiveSupabaseSession();
        if (authState.user) {
          currentUser = {
            id: authState.user.id,
            name:
              (authState.user.user_metadata?.full_name as string) ||
              (authState.user.user_metadata?.name as string) ||
              authState.user.email?.split('@')[0] ||
              'Merchant',
            email: authState.user.email || '',
            role: 'merchant',
            storeId: '',
          };
          storeCoordinatorRef.current?.syncUserSession(currentUser.id);
        } else {
          return {
            stores: [],
            status: 'loading',
            reason: 'auth_loading',
            error: 'Authentication is still initializing. Please try again in a moment.',
          };
        }
      }

      if (
        sessionScopeRef.current === 'customer' ||
        isCustomerPortalSessionActive(currentUser?.id) ||
        isOnStorefrontCustomerPath()
      ) {
        return {
          stores: [],
          status: 'idle',
          reason: 'unauthenticated',
          error: 'Customer storefront sessions cannot initialize merchant store workspaces.',
        };
      }

      if (!currentUser?.id) {
        return {
          stores: [],
          status: 'idle',
          reason: 'unauthenticated',
          error: 'Please sign in to access your store workspace.',
        };
      }

      const isOnAdminRoute =
        typeof window !== 'undefined' &&
        (window.location.pathname === '/admin' ||
          window.location.pathname.startsWith('/admin/') ||
          Boolean(peekAdminOAuthIntent()));

      const coordinator = storeCoordinatorRef.current!;
      const ob = onboardingRef.current;
      const websiteStoreIds = subscribedWebsitesRef.current
        .map((w) => w.storeId)
        .filter((sid): sid is string => Boolean(sid && UUID_REGEX.test(sid)));

      return coordinator.initialize({
        userId: currentUser.id,
        userName: currentUser.name,
        preferredName,
        profileStoreId: currentUser.storeId,
        websiteStoreIds,
        userRole: currentUser.role,
        isAdminRoute: isOnAdminRoute,
        allowAutoProvision: options?.allowAutoProvision !== false,
        forceRefresh: options?.forceRefresh,
        defaultCategory: ob.category || 'General E-Commerce',
        defaultCurrency: ob.currency || '৳',
        defaultPhone: ob.phone || '',
        defaultAddress: ob.city || '',
      });
    },
    []
  );

  // Synchronize authenticated user's stores with public.stores in PostgreSQL after auth completes
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || isAuthLoading || !user?.id) {
      return;
    }

    if (
      sessionScope === 'customer' ||
      isCustomerPortalSessionActive(user.id) ||
      isOnStorefrontCustomerPath()
    ) {
      return;
    }

    const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
    const isOnAdminRoute =
      pathname === '/admin' ||
      pathname.startsWith('/admin/') ||
      Boolean(peekAdminOAuthIntent());
    const isOnPreOnboardingOrAuthRoute =
      pathname === '/onboarding' ||
      pathname.startsWith('/onboarding/') ||
      pathname === '/auth/callback' ||
      pathname === '/login' ||
      pathname === '/register';

    void resolveMerchantStoreForAction(onboardingRef.current.businessName, {
      allowAutoProvision:
        user.role !== 'admin' && !isOnAdminRoute && !isOnPreOnboardingOrAuthRoute,
    });
  }, [isAuthLoading, user?.id, user?.role, user?.storeId, sessionScope, resolveMerchantStoreForAction]);

  const hydrateMerchantWorkspace = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured || !supabase || !userRef.current?.id) return;
    if (
      sessionScopeRef.current === 'customer' ||
      isCustomerPortalSessionActive(userRef.current.id) ||
      isOnStorefrontCustomerPath()
    ) {
      return;
    }
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
    const isOnAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
    const isPreOnboardingRoute =
      pathname === '/onboarding' || pathname.startsWith('/onboarding/');

    await Promise.all([
      resolveMerchantStoreForAction(onboardingRef.current.businessName, {
        allowAutoProvision:
          userRef.current.role !== 'admin' && !isOnAdminRoute && !isPreOnboardingRoute,
      }),
      (async () => {
        const { data } = await fetchUserSubscribedWebsitesFromDb();
        if (data) setSubscribedWebsites(data);
      })(),
    ]);
  }, [resolveMerchantStoreForAction]);

  const transitionCustomerToMerchantOnboarding = useCallback(async (): Promise<{
    status: 'ready' | 'needs_auth' | 'cross_origin';
    targetPath: string;
    redirectUrl?: string;
  }> => {
    if (isTenantSubdomainHost()) {
      const targetUrl = `${getMainAppOrigin()}/onboarding?from=customer_portal`;
      return {
        status: 'cross_origin',
        targetPath: '/onboarding',
        redirectUrl: targetUrl,
      };
    }

    clearCustomerPortalSessionActive();
    clearCustomerOAuthIntentStorage();

    if (!isSupabaseConfigured || !supabase) {
      sessionScopeRef.current = 'merchant';
      setSessionScope('merchant');
      const hasExistingStore = onboardingRef.current.completed && storesRef.current.length > 0;
      return {
        status: 'ready',
        targetPath: hasExistingStore ? '/dashboard' : '/onboarding',
      };
    }

    const authState = await ensureActiveSupabaseSession();
    if (!authState.user) {
      return {
        status: 'needs_auth',
        targetPath: '/login?redirect=%2Fonboarding',
      };
    }

    const [{ parsedUser, resolvedScope }, { profile }] = await Promise.all([
      buildUserFromSession(authState.user, 'merchant'),
      getUserProfile(authState.user.id),
    ]);
    applyStableUserState(parsedUser, resolvedScope);

    const storeResolution = await resolveMerchantStoreForAction(undefined, {
      allowAutoProvision: false,
      forceRefresh: true,
    });

    const { data: webData } = await fetchUserSubscribedWebsitesFromDb();
    if (webData) {
      setSubscribedWebsites(webData);
    }

    const meta = authState.user.user_metadata || {};
    const isAlreadyOnboarded =
      Boolean(profile?.onboarding_completed || meta.onboarding_completed) &&
      storeResolution.stores.length > 0;

    return {
      status: 'ready',
      targetPath: isAlreadyOnboarded ? '/dashboard' : '/onboarding',
    };
  }, [applyStableUserState, resolveMerchantStoreForAction]);

  const retryStoreInitialization = useCallback(async (): Promise<string | undefined> => {
    const res = await resolveMerchantStoreForAction(onboardingRef.current.businessName, {
      forceRefresh: true,
      allowAutoProvision: true,
    });
    if (res.status === 'ready' && res.storeId) {
      showToast('Store workspace is ready.', 'success');
      return res.storeId;
    }
    if (res.error) {
      showToast(res.error, 'error');
    }
    return undefined;
  }, [resolveMerchantStoreForAction, showToast]);

  // Clean fallback store to prevent undefined errors in UI components while loading
  const fallbackStore: Store = {
    id: user?.storeId || '',
    name: onboarding.businessName?.trim() || (user?.name ? `${user.name}'s Store` : 'My Store'),
    slug: 'my-store',
    category: 'General E-Commerce',
    currency: '৳',
    phone: '',
    address: '',
    createdAt: new Date().toISOString().split('T')[0],
  };

  const activeStore = stores.find((s) => s.id === activeStoreId) || stores[0] || fallbackStore;

  const setActiveStoreId = (id: string) => {
    storeCoordinatorRef.current?.selectActiveStore(id);
    setActiveStoreIdState(id);
    const target = storesRef.current.find((s) => s.id === id) || stores.find((s) => s.id === id);
    if (target) {
      showToast(`Switched active store to "${target.name}"`, 'info');
    }
  };

  const updateActiveStore = (updated: Partial<Store>) => {
    const targetStoreId = activeStore.id;
    setStores((prev) => {
      const exists = prev.some((s) => s.id === targetStoreId);
      if (exists) {
        return prev.map((s) => (s.id === targetStoreId ? { ...s, ...updated } : s));
      }
      return [{ ...activeStore, ...updated }];
    });

    if (isSupabaseConfigured && supabase && user?.id) {
      void (async () => {
        let resolvedTargetId = targetStoreId && UUID_REGEX.test(targetStoreId) ? targetStoreId : '';
        if (!resolvedTargetId) {
          const storeResolution = await resolveMerchantStoreForAction(
            updated.name || activeStore.name,
            { allowAutoProvision: true }
          );
          if (storeResolution.status !== 'ready' || !storeResolution.storeId || !UUID_REGEX.test(storeResolution.storeId)) {
            showToast(
              storeResolution.error || 'Failed to resolve store workspace in database',
              'error'
            );
            return;
          }
          resolvedTargetId = storeResolution.storeId;
          await upsertUserProfile({ id: user.id, store_id: resolvedTargetId });
        }

        const { data: saved, error } = await updateStoreInDb(resolvedTargetId, updated);
        if (error) {
          showToast(`Failed to save store settings: ${error.message}`, 'error');
          const { data: refreshed } = await fetchUserStoresFromDb();
          if (refreshed) {
            storeCoordinatorRef.current?.applyStoresFromExternalUpdate(refreshed, resolvedTargetId);
          }
          return;
        }
        if (saved) {
          const nextStores = storesRef.current.some((s) => s.id === saved.id)
            ? storesRef.current.map((s) => (s.id === saved.id ? saved : s))
            : [saved, ...storesRef.current];
          storeCoordinatorRef.current?.applyStoresFromExternalUpdate(nextStores, saved.id);
        }
        showToast('Store settings updated successfully', 'success');
      })();
      return;
    }

    showToast('Store settings updated successfully', 'success');
  };

  const completeOnboarding = async (overrides?: Partial<OnboardingData>): Promise<void> => {
    const mergedOnboarding: OnboardingData = {
      ...onboarding,
      ...(overrides || {}),
      completed: true,
    };
    setOnboarding(mergedOnboarding);

    const storePatch: Partial<Store> = {
      name: mergedOnboarding.businessName?.trim() || activeStore.name,
      category: mergedOnboarding.category || activeStore.category || 'General E-Commerce',
      currency: mergedOnboarding.currency || activeStore.currency || '৳',
      phone: mergedOnboarding.phone?.trim() ?? activeStore.phone ?? '',
      address: mergedOnboarding.city?.trim() || activeStore.address || '',
    };

    if (user && isSupabaseConfigured && supabase) {
      let validStoreId =
        activeStoreId && UUID_REGEX.test(activeStoreId)
          ? activeStoreId
          : activeStore.id && UUID_REGEX.test(activeStore.id)
          ? activeStore.id
          : undefined;

      if (!validStoreId) {
        const resolution = await resolveMerchantStoreForAction(
          storePatch.name || `${user.name}'s Store`,
          { allowAutoProvision: true }
        );
        if (resolution.storeId && UUID_REGEX.test(resolution.storeId)) {
          validStoreId = resolution.storeId;
        } else if (resolution.error) {
          showToast('Warning: Store workspace setup could not complete: ' + resolution.error, 'warning');
        }
      }

      if (validStoreId) {
        const { data: savedStore } = await updateStoreInDb(validStoreId, storePatch);
        if (savedStore) {
          const nextStores = storesRef.current.some((s) => s.id === savedStore.id)
            ? storesRef.current.map((s) => (s.id === savedStore.id ? savedStore : s))
            : [savedStore, ...storesRef.current];
          storeCoordinatorRef.current?.applyStoresFromExternalUpdate(nextStores, savedStore.id);
        }
      }

      const { error: profileError } = await upsertUserProfile({
        id: user.id,
        onboarding_completed: true,
        store_id: validStoreId,
      });
      if (profileError) {
        console.error('Failed to update profile onboarding status:', profileError);
        showToast('Warning: Profile update failed: ' + profileError.message, 'warning');
      }

      const { error: authError } = await supabase.auth.updateUser({
        data: { onboarding_completed: true, ...(validStoreId ? { store_id: validStoreId } : {}) },
      });
      if (authError) {
        console.error('Failed to update auth metadata onboarding status:', authError);
      }

      if (validStoreId) {
        setUser((prev) => (prev ? { ...prev, storeId: validStoreId! } : prev));
      }
    } else {
      updateActiveStore(storePatch);
    }
    showToast('Onboarding completed! Welcome to your dashboard.', 'success');
  };

  // Products & Product Categories (Real multi-tenant catalog; zero mock data when Supabase is configured)
  const [products, setProducts] = useState<Product[]>(() =>
    isSupabaseConfigured ? [] : getStored('products', INITIAL_PRODUCTS)
  );
  const productsRef = useRef<Product[]>(products);
  useEffect(() => {
    productsRef.current = products;
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_products');
    } else {
      setStored('products', products);
    }
  }, [products]);

  const [productCategories, setProductCategories] = useState<ProductCategory[]>(() =>
    isSupabaseConfigured ? [] : getStored('productCategories', [])
  );
  const productCategoriesRef = useRef<ProductCategory[]>(productCategories);
  const [isCategoriesLoading, setIsCategoriesLoading] = useState<boolean>(false);
  useEffect(() => {
    productCategoriesRef.current = productCategories;
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_productCategories');
    } else {
      setStored('productCategories', productCategories);
    }
  }, [productCategories]);

  const ensureMerchantStore = useCallback(
    async (preferredName?: string): Promise<string | undefined> => {
      const resolution = await resolveMerchantStoreForAction(preferredName, {
        allowAutoProvision: true,
      });
      return resolution.storeId;
    },
    [resolveMerchantStoreForAction]
  );

  const [subscribedWebsites, setSubscribedWebsites] = useState<SubscribedWebsite[]>(() =>
    isSupabaseConfigured ? [] : getStored('subscribedWebsites', INITIAL_SUBSCRIBED_WEBSITES)
  );

  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_subscribedWebsites');
    } else {
      setStored('subscribedWebsites', subscribedWebsites);
    }
  }, [subscribedWebsites]);

  const [blogPosts, setBlogPosts] = useState<WebsiteBlogPost[]>(() =>
    isSupabaseConfigured ? [] : getStored('blogPosts', [])
  );
  const [isBlogLoading, setIsBlogLoading] = useState<boolean>(false);

  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_blogPosts');
    } else {
      setStored('blogPosts', blogPosts);
    }
  }, [blogPosts]);

  const [productSyncStatusMap, setProductSyncStatusMap] = useState<
    Record<string, 'saving' | 'saved' | 'syncing' | 'synced' | 'error'>
  >({});

  const resolveTargetWebsiteForProduct = useCallback(
    (prod: Partial<Product> & { id?: string }, explicitWebsiteId?: string): SubscribedWebsite | undefined => {
      if (explicitWebsiteId) {
        const direct = subscribedWebsites.find((w) => w.id === explicitWebsiteId);
        if (direct) return direct;
      }
      if (prod.websiteId) {
        const byField = subscribedWebsites.find((w) => w.id === prod.websiteId);
        if (byField) return byField;
      }
      if (prod.id) {
        const byCatalog = subscribedWebsites.find(
          (w) =>
            Boolean(w.productCatalogMeta?.[prod.id!]) ||
            (w.servicesOrProducts || []).some((item) => item.productId === prod.id || item.id === prod.id)
        );
        if (byCatalog) return byCatalog;
      }
      const prodStoreMatch = prod.storeId
        ? subscribedWebsites.find((w) => w.storeId === prod.storeId)
        : undefined;
      if (prodStoreMatch) return prodStoreMatch;
      const activeStoreMatch = subscribedWebsites.find((w) => w.storeId && w.storeId === activeStore.id);
      if (activeStoreMatch) return activeStoreMatch;
      return subscribedWebsites[0];
    },
    [subscribedWebsites, activeStore.id]
  );

  const syncProductCatalogStateToWebsite = async (
    prod: Product,
    opts?: {
      targetWebsiteId?: string;
      forcePublish?: boolean;
      removeFromCatalog?: boolean;
      deleteMetaEntry?: boolean;
    }
  ): Promise<{ success: boolean; website?: SubscribedWebsite; error?: Error }> => {
    const latestWebsites =
      subscribedWebsitesRef.current.length > 0 ? subscribedWebsitesRef.current : subscribedWebsites;
    const site =
      (opts?.targetWebsiteId ? latestWebsites.find((w) => w.id === opts.targetWebsiteId) : null) ||
      resolveTargetWebsiteForProduct(prod, opts?.targetWebsiteId);
    if (!site) {
      if (prod.id) {
        setProductSyncStatusMap((prev) => ({ ...prev, [prod.id]: 'saved' }));
      }
      return { success: true };
    }

    if (prod.id && !opts?.deleteMetaEntry) {
      setProductSyncStatusMap((prev) => ({ ...prev, [prod.id]: 'syncing' }));
    }

    const storeScopedCategories = sortProductCategories(
      productCategoriesRef.current.filter(
        (c) =>
          (!site.storeId || !c.storeId || c.storeId === site.storeId) &&
          (!c.websiteId || c.websiteId === site.id)
      )
    );
    const matchedCategories = resolveAllProductCategoryMatches(prod, storeScopedCategories);
    const explicitlyClearedCategories =
      Array.isArray(prod.categoryIds) && prod.categoryIds.length === 0 && !prod.categoryId;

    const resolvedCategoryIds = explicitlyClearedCategories
      ? []
      : Array.isArray(prod.categoryIds) && prod.categoryIds.length > 0
      ? Array.from(new Set(prod.categoryIds))
      : matchedCategories.length > 0
      ? matchedCategories.map((c) => c.id)
      : prod.categoryId
      ? [prod.categoryId]
      : undefined;

    const resolvedCategoryId = explicitlyClearedCategories
      ? undefined
      : (resolvedCategoryIds && resolvedCategoryIds[0]) || matchedCategories[0]?.id || prod.categoryId;

    const resolvedCategoryLabel =
      matchedCategories.length > 0
        ? matchedCategories.map((c) => c.name).join(', ')
        : (prod.category || '').trim() || UNCATEGORIZED_LABEL;

    const resolvedCategorySlugs = matchedCategories.map((c) => c.slug).filter(Boolean);
    const resolvedCategorySlug = resolvedCategorySlugs[0];

    const existingMeta = { ...(site.productCatalogMeta || {}) };
    if (opts?.deleteMetaEntry) {
      delete existingMeta[prod.id];
    } else {
      existingMeta[prod.id] = {
        imageUrl: prod.image || undefined,
        discountPrice:
          typeof prod.discountPrice === 'number' && prod.discountPrice >= 0 && prod.discountPrice < prod.price
            ? prod.discountPrice
            : undefined,
        categoryId: resolvedCategoryId || undefined,
        categoryIds: resolvedCategoryIds,
        category: resolvedCategoryLabel,
        ...(resolvedCategorySlug ? { categorySlug: resolvedCategorySlug } : {}),
        ...(resolvedCategorySlugs.length > 0 ? { categorySlugs: resolvedCategorySlugs } : {}),
        websiteId: prod.websiteId ?? site.id,
        isVisible: opts?.removeFromCatalog ? false : prod.isVisible !== false,
        sortOrder: prod.sortOrder,
        isFeatured: prod.isFeatured === true,
        updatedAt: new Date().toISOString(),
      };
    }

    const currentlyInCatalog = (site.servicesOrProducts || []).some(
      (item) => item.productId === prod.id || item.id === prod.id
    );
    const shouldAppearInCatalog =
      !opts?.removeFromCatalog &&
      !opts?.deleteMetaEntry &&
      prod.status === 'active' &&
      prod.isVisible !== false &&
      (Boolean(opts?.forcePublish) || prod.websiteId === site.id || currentlyInCatalog);

    const nextCatalog = shouldAppearInCatalog
      ? upsertProductIntoWebsiteCatalog(site.servicesOrProducts || [], prod, {
          categoryMatch:
            matchedCategories.length > 0
              ? matchedCategories.map((c) => ({ id: c.id, name: c.name, slug: c.slug }))
              : explicitlyClearedCategories
              ? []
              : { id: prod.categoryId || '', name: resolvedCategoryLabel },
        })
      : removeProductFromWebsiteCatalog(site.servicesOrProducts || [], prod.id);

    if (isSupabaseConfigured && supabase && UUID_REGEX.test(site.id)) {
      const { success, error } = await updateClientWebsiteInDb(
        site.id,
        {
          servicesOrProducts: nextCatalog,
          productCatalogMeta: existingMeta,
          ...(storeScopedCategories.length > 0 ? { productCategories: storeScopedCategories } : {}),
        },
        {
          saveAsDraftOnly: false,
          clearDraft: false,
        }
      );
      if (!success || error) {
        if (prod.id && !opts?.deleteMetaEntry) {
          setProductSyncStatusMap((prev) => ({ ...prev, [prod.id]: 'error' }));
        }
        return {
          success: false,
          website: site,
          error: error || new Error('Failed to synchronize product catalog with website.'),
        };
      }
    }

    const today = new Date().toISOString().split('T')[0];
    const applySyncUpdate = (list: SubscribedWebsite[]) =>
      list.map((w) =>
        w.id === site.id
          ? {
              ...w,
              servicesOrProducts: nextCatalog,
              productCatalogMeta: existingMeta,
              lastUpdatedAt: today,
            }
          : w
      );
    subscribedWebsitesRef.current = applySyncUpdate(subscribedWebsitesRef.current);
    setSubscribedWebsites((prev) => applySyncUpdate(prev));

    if (prod.id && !opts?.deleteMetaEntry) {
      setProductSyncStatusMap((prev) => ({
        ...prev,
        [prod.id]: shouldAppearInCatalog ? 'synced' : 'saved',
      }));
    }

    return { success: true, website: site };
  };

  const addProduct = async (
    prodData: Omit<Product, 'id' | 'salesCount' | 'rating'>
  ): Promise<Product | null> => {
    const defaultWebsiteForActive =
      prodData.websiteId ||
      (prodData.isVisible !== false && prodData.status !== 'draft' && prodData.status !== 'archived'
        ? (subscribedWebsites.find((w) => w.storeId === activeStore.id) || subscribedWebsites[0])?.id
        : undefined);

    const normalizedInput: Omit<Product, 'id' | 'salesCount' | 'rating'> = {
      ...prodData,
      websiteId: defaultWebsiteForActive,
      price: Math.max(0, Number(prodData.price) || 0),
      discountPrice:
        typeof prodData.discountPrice === 'number' &&
        Number.isFinite(prodData.discountPrice) &&
        prodData.discountPrice >= 0 &&
        prodData.discountPrice < (Number(prodData.price) || 0)
          ? prodData.discountPrice
          : undefined,
      costPrice: Math.max(0, Number(prodData.costPrice) || 0),
      stock: Math.max(0, Math.trunc(Number(prodData.stock) || 0)),
      lowStockThreshold: Math.max(0, Math.trunc(Number(prodData.lowStockThreshold) || 10)),
      isVisible:
        prodData.isVisible !== undefined
          ? prodData.isVisible
          : prodData.status === 'active'
          ? true
          : Boolean(defaultWebsiteForActive),
    };

    if (isSupabaseConfigured && user?.id) {
      const storeResolution = await resolveMerchantStoreForAction(
        onboardingRef.current.businessName,
        { allowAutoProvision: true }
      );
      if (storeResolution.reason === 'stale') {
        return null;
      }
      const linkedWebsiteStoreId = normalizedInput.websiteId
        ? subscribedWebsitesRef.current.find((w) => w.id === normalizedInput.websiteId)?.storeId
        : undefined;
      const resolvedStoreId = resolveTargetStoreIdForProduct({
        linkedWebsiteStoreId,
        availableStores:
          storeResolution.stores.length > 0 ? storeResolution.stores : storesRef.current,
        resolvedStoreId: storeResolution.storeId,
      });

      if (!resolvedStoreId || !UUID_REGEX.test(resolvedStoreId)) {
        if (storeResolution.reason === 'auth_loading' || storeResolution.status === 'loading') {
          showToast(
            'Store workspace is still initializing. Please try again in a moment.',
            'warning'
          );
        } else if (storeResolution.reason === 'unauthenticated') {
          showToast('Please sign in again to create products.', 'error');
        } else {
          showToast(
            storeResolution.error ||
              'Unable to resolve your store workspace. Please click Retry Workspace Setup and try again.',
            'error'
          );
        }
        return null;
      }

      const { data, error } = await createProductInDb(resolvedStoreId, normalizedInput);
      if (error || !data) {
        showToast(error?.message || 'Failed to add product to database', 'error');
        return null;
      }

      const enrichedProduct: Product = {
        ...data,
        storeId: resolvedStoreId,
        image: normalizedInput.image ?? data.image,
        categoryIds: data.categoryIds ?? normalizedInput.categoryIds,
        discountPrice: normalizedInput.discountPrice ?? data.discountPrice,
        websiteId: normalizedInput.websiteId ?? data.websiteId,
        isVisible: normalizedInput.isVisible ?? data.isVisible,
        sortOrder: normalizedInput.sortOrder ?? data.sortOrder,
        isFeatured: normalizedInput.isFeatured ?? data.isFeatured,
      };

      setProducts((prev) => [enrichedProduct, ...prev.filter((p) => p.id !== enrichedProduct.id)]);
      setProductSyncStatusMap((prev) => ({ ...prev, [enrichedProduct.id]: 'saved' }));

      // Automatically sync active visible products & extended metadata with merchant's storefront
      // Storefront sync failures never block or roll back an already-persisted product.
      let syncWarningMessage: string | null = null;
      const currentWebsites = subscribedWebsitesRef.current;
      if (
        enrichedProduct.websiteId ||
        enrichedProduct.image ||
        enrichedProduct.discountPrice !== undefined ||
        (enrichedProduct.status === 'active' &&
          enrichedProduct.isVisible !== false &&
          currentWebsites.length > 0)
      ) {
        try {
          const syncRes = await syncProductCatalogStateToWebsite(enrichedProduct, {
            targetWebsiteId: enrichedProduct.websiteId,
            forcePublish: Boolean(
              enrichedProduct.status === 'active' &&
                enrichedProduct.isVisible !== false &&
                (enrichedProduct.websiteId || currentWebsites.length > 0)
            ),
          });
          if (!syncRes.success) {
            syncWarningMessage =
              syncRes.error?.message ||
              'Product saved to inventory, but website storefront sync failed. Click Retry Sync.';
            setProductSyncStatusMap((prev) => ({ ...prev, [enrichedProduct.id]: 'error' }));
          }
        } catch (syncErr: unknown) {
          syncWarningMessage =
            syncErr instanceof Error
              ? syncErr.message
              : 'Product saved to inventory, but website storefront sync failed. Click Retry Sync.';
          setProductSyncStatusMap((prev) => ({ ...prev, [enrichedProduct.id]: 'error' }));
        }
      }

      if (syncWarningMessage) {
        showToast(syncWarningMessage, 'warning');
      } else {
        showToast(
          enrichedProduct.status === 'active' &&
            enrichedProduct.isVisible !== false &&
            currentWebsites.length > 0
            ? `Added "${enrichedProduct.name}" and synced with your website`
            : `Added product "${enrichedProduct.name}"`,
          'success'
        );
      }
      return enrichedProduct;
    }

    const newProduct: Product = {
      ...normalizedInput,
      id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      isVisible: normalizedInput.isVisible ?? true,
      salesCount: 0,
      rating: 5.0,
    };
    setProducts((prev) => [newProduct, ...prev]);
    if (newProduct.websiteId || (newProduct.status === 'active' && newProduct.isVisible !== false && subscribedWebsites.length > 0)) {
      await syncProductCatalogStateToWebsite(newProduct, {
        targetWebsiteId: newProduct.websiteId,
        forcePublish: newProduct.status === 'active' && newProduct.isVisible !== false,
      });
    }
    showToast(`Added product "${prodData.name}"`, 'success');
    return newProduct;
  };

  const updateProduct = async (
    id: string,
    updated: Partial<Product>,
    options?: { silentToast?: boolean }
  ): Promise<Product | null> => {
    const baseList = productsRef.current.length > 0 ? productsRef.current : products;
    const existing = baseList.find((p) => p.id === id);
    if (!existing) {
      showToast('Product not found.', 'error');
      return null;
    }

    const sanitizedPatch: Partial<Product> = {
      ...updated,
      ...(updated.stock !== undefined && {
        stock: Math.max(0, Math.trunc(Number(updated.stock) || 0)),
      }),
      ...(updated.price !== undefined && {
        price: Math.max(0, Number(updated.price) || 0),
      }),
    };
    const effectivePrice = sanitizedPatch.price !== undefined ? sanitizedPatch.price : existing.price;
    if (sanitizedPatch.discountPrice !== undefined) {
      sanitizedPatch.discountPrice =
        typeof sanitizedPatch.discountPrice === 'number' &&
        Number.isFinite(sanitizedPatch.discountPrice) &&
        sanitizedPatch.discountPrice >= 0 &&
        sanitizedPatch.discountPrice < effectivePrice
          ? sanitizedPatch.discountPrice
          : undefined;
    }

    const prevSnapshot = baseList;
    const optimisticItem: Product = { ...existing, ...sanitizedPatch };
    const optimisticList = baseList.map((p) => (p.id === id ? optimisticItem : p));
    productsRef.current = optimisticList;
    setProducts(optimisticList);

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      setProductSyncStatusMap((prev) => ({ ...prev, [id]: 'saving' }));
      const { data, error } = await updateProductInDb(id, sanitizedPatch, existing.storeId || activeStore.id);
      if (error || !data) {
        productsRef.current = prevSnapshot;
        setProducts(prevSnapshot);
        setProductSyncStatusMap((prev) => ({ ...prev, [id]: 'error' }));
        showToast(error?.message || 'Failed to update product in database', 'error');
        return null;
      }

      const mergedConfirmed: Product = {
        ...existing,
        ...data,
        categoryId:
          'categoryId' in sanitizedPatch
            ? sanitizedPatch.categoryId
            : data.categoryId ?? existing.categoryId,
        categoryIds:
          'categoryIds' in sanitizedPatch
            ? sanitizedPatch.categoryIds
            : data.categoryIds ?? existing.categoryIds,
        category:
          'category' in sanitizedPatch
            ? (sanitizedPatch.category || existing.category)
            : data.category || existing.category,
        image: sanitizedPatch.image !== undefined ? sanitizedPatch.image : data.image || existing.image,
        discountPrice:
          'discountPrice' in sanitizedPatch ? sanitizedPatch.discountPrice : existing.discountPrice,
        websiteId:
          sanitizedPatch.websiteId !== undefined
            ? sanitizedPatch.websiteId
            : data.websiteId ?? existing.websiteId,
        isVisible:
          sanitizedPatch.isVisible !== undefined
            ? sanitizedPatch.isVisible
            : data.isVisible ?? existing.isVisible,
        sortOrder:
          sanitizedPatch.sortOrder !== undefined
            ? sanitizedPatch.sortOrder
            : data.sortOrder ?? existing.sortOrder,
        isFeatured:
          sanitizedPatch.isFeatured !== undefined
            ? sanitizedPatch.isFeatured
            : existing.isFeatured,
      };

      const confirmedList = (productsRef.current.length > 0 ? productsRef.current : prevSnapshot).map((p) =>
        p.id === id ? mergedConfirmed : p
      );
      productsRef.current = confirmedList;
      setProducts(confirmedList);

      // Keep website catalog & productCatalogMeta synchronized whenever linked or previously published
      const latestWebsitesCount =
        subscribedWebsitesRef.current.length > 0 ? subscribedWebsitesRef.current.length : subscribedWebsites.length;
      if (
        existing.websiteId &&
        mergedConfirmed.websiteId &&
        existing.websiteId !== mergedConfirmed.websiteId
      ) {
        await syncProductCatalogStateToWebsite(mergedConfirmed, {
          targetWebsiteId: existing.websiteId,
          forcePublish: false,
          removeFromCatalog: true,
        });
      }
      const syncRes = await syncProductCatalogStateToWebsite(mergedConfirmed, {
        targetWebsiteId: mergedConfirmed.websiteId || existing.websiteId,
        forcePublish: Boolean(
          mergedConfirmed.status === 'active' &&
            mergedConfirmed.isVisible !== false &&
            (mergedConfirmed.websiteId || latestWebsitesCount > 0)
        ),
        removeFromCatalog:
          mergedConfirmed.status !== 'active' ||
          mergedConfirmed.isVisible === false ||
          sanitizedPatch.websiteId === '',
      });
      if (!syncRes.success) {
        showToast(
          syncRes.error?.message ||
            'Product saved, but website catalog could not be refreshed automatically. Click Retry Sync.',
          'warning'
        );
      }

      if (!options?.silentToast) {
        showToast('Product details updated', 'success');
      }
      return mergedConfirmed;
    }

    await syncProductCatalogStateToWebsite(optimisticItem, {
      targetWebsiteId: optimisticItem.websiteId || existing.websiteId,
      forcePublish: optimisticItem.status === 'active' && optimisticItem.isVisible !== false,
      removeFromCatalog: optimisticItem.status !== 'active' || optimisticItem.isVisible === false,
    });
    if (!options?.silentToast) {
      showToast('Product details updated', 'success');
    }
    return optimisticItem;
  };

  const batchUpdateProductCategoryAssignments = async (
    patches: Array<{
      productId: string;
      categoryIds: string[];
      categoryId?: string;
      category: string;
    }>
  ): Promise<{ updatedCount: number; failedCount: number; errors?: string[] }> => {
    if (!patches || patches.length === 0) {
      return { updatedCount: 0, failedCount: 0 };
    }

    const baseList = productsRef.current.length > 0 ? productsRef.current : products;
    const prodById = new Map<string, Product>(baseList.map((p) => [p.id, p]));
    const confirmedMap = new Map<string, Product>();
    let failedCount = 0;
    const errors: string[] = [];

    for (const patch of patches) {
      const existing = prodById.get(patch.productId);
      if (!existing) continue;

      const cleanCatIds = Array.from(new Set((patch.categoryIds || []).filter(Boolean)));
      const normalizedPatch: Partial<Product> = {
        categoryIds: cleanCatIds,
        categoryId: patch.categoryId || cleanCatIds[0] || undefined,
        category: patch.category || UNCATEGORIZED_LABEL,
      };

      if (isSupabaseConfigured && user?.id && UUID_REGEX.test(existing.id)) {
        const { data, error } = await updateProductInDb(
          existing.id,
          normalizedPatch,
          existing.storeId || activeStore.id
        );
        if (error || !data) {
          failedCount += 1;
          if (error?.message && !errors.includes(error.message)) {
            errors.push(error.message);
          }
          continue;
        }
        confirmedMap.set(existing.id, {
          ...existing,
          ...data,
          categoryIds: cleanCatIds,
          categoryId: normalizedPatch.categoryId,
          category: normalizedPatch.category!,
          image: data.image || existing.image,
          discountPrice: existing.discountPrice,
          websiteId: data.websiteId ?? existing.websiteId,
          isVisible: data.isVisible ?? existing.isVisible,
          sortOrder: data.sortOrder ?? existing.sortOrder,
          isFeatured: existing.isFeatured,
        });
      } else {
        confirmedMap.set(existing.id, {
          ...existing,
          ...normalizedPatch,
        });
      }
    }

    if (confirmedMap.size === 0) {
      return { updatedCount: 0, failedCount, ...(errors.length > 0 ? { errors } : {}) };
    }

    const nextProducts = baseList.map((p) => confirmedMap.get(p.id) || p);
    productsRef.current = nextProducts;
    setProducts(nextProducts);

    // Sync all updated products per target website in ONE atomic website update call
    const latestWebsites =
      subscribedWebsitesRef.current.length > 0 ? subscribedWebsitesRef.current : subscribedWebsites;
    const productsBySiteId = new Map<string, Product[]>();

    for (const confirmed of confirmedMap.values()) {
      const site = resolveTargetWebsiteForProduct(confirmed, confirmed.websiteId);
      if (!site) continue;
      if (!productsBySiteId.has(site.id)) productsBySiteId.set(site.id, []);
      productsBySiteId.get(site.id)!.push(confirmed);
    }

    const today = new Date().toISOString().split('T')[0];
    const updatedSitesMap = new Map<string, { servicesOrProducts: WebsiteProductItem[]; productCatalogMeta: Record<string, any> }>();

    for (const [siteId, siteProducts] of productsBySiteId.entries()) {
      const site = latestWebsites.find((w) => w.id === siteId);
      if (!site) continue;

      const storeScopedCategories = sortProductCategories(
        productCategoriesRef.current.filter(
          (c) =>
            (!site.storeId || !c.storeId || c.storeId === site.storeId) &&
            (!c.websiteId || c.websiteId === site.id)
        )
      );
      const nextMeta = { ...(site.productCatalogMeta || {}) };
      let nextCatalog = [...(site.servicesOrProducts || [])];

      for (const prod of siteProducts) {
        const matchedCategories = resolveAllProductCategoryMatches(prod, storeScopedCategories);
        const explicitlyClearedCategories =
          Array.isArray(prod.categoryIds) && prod.categoryIds.length === 0 && !prod.categoryId;
        const resolvedCategoryIds = explicitlyClearedCategories
          ? []
          : Array.isArray(prod.categoryIds) && prod.categoryIds.length > 0
          ? Array.from(new Set(prod.categoryIds))
          : matchedCategories.length > 0
          ? matchedCategories.map((c) => c.id)
          : prod.categoryId
          ? [prod.categoryId]
          : undefined;
        const resolvedCategoryId = explicitlyClearedCategories
          ? undefined
          : (resolvedCategoryIds && resolvedCategoryIds[0]) || matchedCategories[0]?.id || prod.categoryId;
        const resolvedCategoryLabel =
          matchedCategories.length > 0
            ? matchedCategories.map((c) => c.name).join(', ')
            : (prod.category || '').trim() || UNCATEGORIZED_LABEL;
        const resolvedCategorySlugs = matchedCategories.map((c) => c.slug).filter(Boolean);
        const resolvedCategorySlug = resolvedCategorySlugs[0];

        nextMeta[prod.id] = {
          imageUrl: prod.image || undefined,
          discountPrice:
            typeof prod.discountPrice === 'number' && prod.discountPrice >= 0 && prod.discountPrice < prod.price
              ? prod.discountPrice
              : undefined,
          categoryId: resolvedCategoryId || undefined,
          categoryIds: resolvedCategoryIds,
          category: resolvedCategoryLabel,
          ...(resolvedCategorySlug ? { categorySlug: resolvedCategorySlug } : {}),
          ...(resolvedCategorySlugs.length > 0 ? { categorySlugs: resolvedCategorySlugs } : {}),
          websiteId: prod.websiteId ?? site.id,
          isVisible: prod.isVisible !== false,
          sortOrder: prod.sortOrder,
          isFeatured: prod.isFeatured === true,
          updatedAt: new Date().toISOString(),
        };

        const currentlyInCatalog = nextCatalog.some(
          (item) => item.productId === prod.id || item.id === prod.id
        );
        const shouldAppearInCatalog =
          prod.status === 'active' &&
          prod.isVisible !== false &&
          (prod.websiteId === site.id || currentlyInCatalog || latestWebsites.length > 0);

        nextCatalog = shouldAppearInCatalog
          ? upsertProductIntoWebsiteCatalog(nextCatalog, prod, {
              categoryMatch:
                matchedCategories.length > 0
                  ? matchedCategories.map((c) => ({ id: c.id, name: c.name, slug: c.slug }))
                  : explicitlyClearedCategories
                  ? []
                  : { id: prod.categoryId || '', name: resolvedCategoryLabel },
            })
          : removeProductFromWebsiteCatalog(nextCatalog, prod.id);
      }

      if (isSupabaseConfigured && supabase && UUID_REGEX.test(site.id)) {
        await updateClientWebsiteInDb(
          site.id,
          {
            servicesOrProducts: nextCatalog,
            productCatalogMeta: nextMeta,
            ...(storeScopedCategories.length > 0 ? { productCategories: storeScopedCategories } : {}),
          },
          { saveAsDraftOnly: false, clearDraft: false }
        );
      }

      updatedSitesMap.set(site.id, { servicesOrProducts: nextCatalog, productCatalogMeta: nextMeta });
    }

    if (updatedSitesMap.size > 0) {
      const applyWebsiteBatch = (list: SubscribedWebsite[]) =>
        list.map((w) => {
          const patch = updatedSitesMap.get(w.id);
          return patch
            ? {
                ...w,
                servicesOrProducts: patch.servicesOrProducts,
                productCatalogMeta: patch.productCatalogMeta,
                lastUpdatedAt: today,
              }
            : w;
        });
      subscribedWebsitesRef.current = applyWebsiteBatch(subscribedWebsitesRef.current);
      setSubscribedWebsites((prev) => applyWebsiteBatch(prev));
    }

    return {
      updatedCount: confirmedMap.size,
      failedCount,
      ...(errors.length > 0 ? { errors } : {}),
    };
  };

  const deleteProduct = async (id: string): Promise<boolean> => {
    const prod = products.find((p) => p.id === id);
    const prevSnapshot = products;
    setProducts((prev) => prev.filter((p) => p.id !== id));

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      const { error } = await deleteProductInDb(id, prod?.storeId || activeStore.id);
      if (error) {
        setProducts(prevSnapshot);
        showToast(error.message || 'Failed to delete product', 'error');
        return false;
      }
      if (prod) {
        await syncProductCatalogStateToWebsite(prod, {
          removeFromCatalog: true,
          deleteMetaEntry: true,
        });
      }
      showToast(`Deleted product "${prod?.name || id}"`, 'info');
      return true;
    }

    if (prod) {
      await syncProductCatalogStateToWebsite(prod, {
        removeFromCatalog: true,
        deleteMetaEntry: true,
      });
    }
    showToast(`Deleted product "${prod?.name || id}"`, 'info');
    return true;
  };

  const persistStoreCategoriesToWebsites = useCallback(
    async (
      targetStoreId: string,
      allCategoriesSnapshot: ProductCategory[],
      options?: { renamedFrom?: ProductCategory; updatedCategory?: ProductCategory; deletedCategory?: ProductCategory }
    ) => {
      const storeCategories = sortProductCategories(
        allCategoriesSnapshot.filter((c) => !targetStoreId || !c.storeId || c.storeId === targetStoreId)
      );
      const latestWebsites =
        subscribedWebsitesRef.current.length > 0 ? subscribedWebsitesRef.current : subscribedWebsites;
      const targetSites = latestWebsites.filter(
        (site) => !targetStoreId || !site.storeId || site.storeId === targetStoreId
      );
      if (targetSites.length === 0) return;

      const today = new Date().toISOString().split('T')[0];
      const patchedSitesMap = new Map<string, Partial<SubscribedWebsite>>();

      for (const site of targetSites) {
        let nextCatalog = site.servicesOrProducts ? [...site.servicesOrProducts] : [];
        let nextMeta = site.productCatalogMeta ? { ...site.productCatalogMeta } : undefined;

        if (options?.updatedCategory) {
          const updatedCat = options.updatedCategory;
          const prevNameLower = (options.renamedFrom?.name || '').trim().toLowerCase();
          const categoryById = new Map(storeCategories.map((c) => [c.id, c]));

          const applyCategoryRenameToEntry = <
            T extends {
              categoryId?: string;
              categoryIds?: string[];
              category?: string;
              categorySlug?: string;
              categorySlugs?: string[];
            }
          >(
            entry: T
          ): T | null => {
            const existingIds =
              Array.isArray(entry.categoryIds) && entry.categoryIds.length > 0
                ? entry.categoryIds.filter(Boolean)
                : entry.categoryId
                ? [entry.categoryId]
                : [];
            const legacyTokens = String(entry.category || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean);
            const matches =
              existingIds.includes(updatedCat.id) ||
              (existingIds.length === 0 &&
                (!updatedCat.websiteId || updatedCat.websiteId === site.id) &&
                prevNameLower.length > 0 &&
                legacyTokens.some((t) => t.toLowerCase() === prevNameLower));
            if (!matches) return null;

            const nextIds =
              existingIds.length > 0
                ? Array.from(new Set(existingIds.includes(updatedCat.id) ? existingIds : [...existingIds, updatedCat.id]))
                : [updatedCat.id];
            const matchedCats = nextIds
              .map((cid) => categoryById.get(cid))
              .filter((c): c is ProductCategory => Boolean(c));
            const nextLabel =
              matchedCats.length > 0
                ? matchedCats.map((c) => c.name).join(', ')
                : prevNameLower
                ? legacyTokens
                    .map((t) => (t.toLowerCase() === prevNameLower ? updatedCat.name : t))
                    .join(', ') || updatedCat.name
                : updatedCat.name;
            const nextSlugs = matchedCats.map((c) => c.slug).filter(Boolean);

            return {
              ...entry,
              categoryId: nextIds[0],
              categoryIds: nextIds,
              category: nextLabel,
              categorySlug: nextSlugs[0] || updatedCat.slug,
              ...(nextSlugs.length > 0 ? { categorySlugs: nextSlugs } : {}),
            };
          };

          nextCatalog = nextCatalog.map((item) => applyCategoryRenameToEntry(item) || item);
          if (nextMeta) {
            for (const [pid, meta] of Object.entries(nextMeta)) {
              if (!meta) continue;
              const updatedMeta = applyCategoryRenameToEntry(meta);
              if (updatedMeta) {
                nextMeta[pid] = {
                  ...updatedMeta,
                  updatedAt: new Date().toISOString(),
                };
              }
            }
          }
        }

        if (options?.deletedCategory) {
          const delCat = options.deletedCategory;
          const delNameLower = (delCat.name || '').trim().toLowerCase();
          const categoryById = new Map(storeCategories.map((c) => [c.id, c]));

          const applyCategoryDeleteToEntry = <
            T extends {
              categoryId?: string;
              categoryIds?: string[];
              category?: string;
              categorySlug?: string;
              categorySlugs?: string[];
            }
          >(
            entry: T
          ): T | null => {
            const existingIds =
              Array.isArray(entry.categoryIds) && entry.categoryIds.length > 0
                ? entry.categoryIds.filter(Boolean)
                : entry.categoryId
                ? [entry.categoryId]
                : [];
            const legacyTokens = String(entry.category || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean);
            const matches =
              existingIds.includes(delCat.id) ||
              (existingIds.length === 0 &&
                (!delCat.websiteId || delCat.websiteId === site.id) &&
                delNameLower.length > 0 &&
                legacyTokens.some((t) => t.toLowerCase() === delNameLower));
            if (!matches) return null;

            const remainingIds = existingIds.filter((cid) => cid !== delCat.id);
            const copy = { ...entry };
            if (remainingIds.length > 0) {
              const remainingCats = remainingIds
                .map((cid) => categoryById.get(cid))
                .filter((c): c is ProductCategory => Boolean(c));
              const nextLabel =
                remainingCats.length > 0
                  ? remainingCats.map((c) => c.name).join(', ')
                  : legacyTokens
                      .filter((t) => t.toLowerCase() !== delNameLower)
                      .join(', ') || UNCATEGORIZED_LABEL;
              const nextSlugs = remainingCats.map((c) => c.slug).filter(Boolean);
              copy.categoryIds = remainingIds;
              copy.categoryId = remainingIds[0];
              copy.category = nextLabel;
              if (nextSlugs.length > 0) {
                copy.categorySlug = nextSlugs[0];
                copy.categorySlugs = nextSlugs;
              } else {
                delete copy.categorySlug;
                delete copy.categorySlugs;
              }
              return copy;
            }

            const remainingLegacyTokens = legacyTokens.filter(
              (t) =>
                t.toLowerCase() !== delNameLower &&
                t.toLowerCase() !== UNCATEGORIZED_LABEL.toLowerCase() &&
                t.toLowerCase() !== 'general'
            );
            delete copy.categoryId;
            delete copy.categorySlug;
            delete copy.categorySlugs;
            copy.categoryIds = [];
            copy.category =
              remainingLegacyTokens.length > 0
                ? remainingLegacyTokens.join(', ')
                : UNCATEGORIZED_LABEL;
            return copy;
          };

          nextCatalog = nextCatalog.map((item) => applyCategoryDeleteToEntry(item) || item);
          if (nextMeta) {
            for (const [pid, meta] of Object.entries(nextMeta)) {
              if (!meta) continue;
              const updatedMeta = applyCategoryDeleteToEntry(meta);
              if (updatedMeta) {
                nextMeta[pid] = {
                  ...updatedMeta,
                  updatedAt: new Date().toISOString(),
                };
              }
            }
          }
        }

        const siteScopedCategories = storeCategories.filter(
          (c) => !c.websiteId || c.websiteId === site.id
        );
        const patch: Partial<SubscribedWebsite> = {
          productCategories: siteScopedCategories,
          ...(options?.updatedCategory || options?.deletedCategory
            ? {
                servicesOrProducts: nextCatalog,
                ...(nextMeta ? { productCatalogMeta: nextMeta } : {}),
              }
            : {}),
        };
        patchedSitesMap.set(site.id, patch);

        if (isSupabaseConfigured && supabase && UUID_REGEX.test(site.id)) {
          await updateClientWebsiteInDb(site.id, patch, {
            saveAsDraftOnly: false,
            clearDraft: false,
          });
        }
      }

      if (patchedSitesMap.size > 0) {
        const applyPatches = (list: SubscribedWebsite[]) =>
          list.map((w) => {
            const patch = patchedSitesMap.get(w.id);
            return patch ? { ...w, ...patch, lastUpdatedAt: today } : w;
          });
        subscribedWebsitesRef.current = applyPatches(subscribedWebsitesRef.current);
        setSubscribedWebsites((prev) => applyPatches(prev));
      }
    },
    [subscribedWebsites]
  );

  const mergeCategoriesFromSources = useCallback(
    (dbCategories: ProductCategory[], websitesList: SubscribedWebsite[], targetStoreIds: string[]): ProductCategory[] => {
      const mergedMap = new Map<string, ProductCategory>();
      for (const cat of dbCategories) {
        if (!cat?.id) continue;
        mergedMap.set(cat.id, cat);
      }
      const allowedStores = new Set(targetStoreIds.filter(Boolean));
      for (const site of websitesList) {
        if (!site?.productCategories || site.productCategories.length === 0) continue;
        const scoped = sanitizeCategoriesForTenant(site.productCategories, {
          storeId: site.storeId,
          activeOnly: false,
        });
        for (const cat of scoped) {
          if (allowedStores.size > 0 && cat.storeId && !allowedStores.has(cat.storeId)) continue;
          if (!mergedMap.has(cat.id)) {
            const existingBySlug = Array.from(mergedMap.values()).find(
              (c) => (c.storeId || '') === (cat.storeId || '') && c.slug === cat.slug
            );
            if (!existingBySlug) {
              mergedMap.set(cat.id, cat);
            }
          }
        }
      }
      return sortProductCategories(Array.from(mergedMap.values()));
    },
    []
  );

  const refreshProductCategories = useCallback(async () => {
    const storeIds = Array.from(
      new Set([
        ...(UUID_REGEX.test(activeStore.id) ? [activeStore.id] : []),
        ...storesRef.current.map((s) => s.id).filter((id) => UUID_REGEX.test(id)),
      ])
    );

    if (!isSupabaseConfigured || !supabase || !userRef.current?.id || storeIds.length === 0) {
      const localMerged = mergeCategoriesFromSources(
        productCategoriesRef.current,
        subscribedWebsitesRef.current,
        storeIds
      );
      if (localMerged.length > 0) {
        productCategoriesRef.current = localMerged;
        setProductCategories(localMerged);
      }
      return;
    }

    setIsCategoriesLoading(true);
    try {
      const results = await Promise.all(storeIds.map((sid) => fetchStoreProductCategoriesFromDb(sid)));
      const dbCategories: ProductCategory[] = [];
      for (const res of results) {
        if (!res.error && res.data) {
          dbCategories.push(...res.data);
        }
      }
      const merged = mergeCategoriesFromSources(dbCategories, subscribedWebsitesRef.current, storeIds);
      productCategoriesRef.current = merged;
      setProductCategories(merged);
    } finally {
      setIsCategoriesLoading(false);
    }
  }, [activeStore.id, mergeCategoriesFromSources]);

  const addProductCategory = async (input: {
    storeId?: string;
    websiteId?: string;
    name: string;
    slug?: string;
    description?: string;
    imageUrl?: string;
    sortOrder?: number;
    isActive?: boolean;
  }): Promise<{ category: ProductCategory | null; error?: string }> => {
    let targetStoreId = (input.storeId || '').trim();
    if (isSupabaseConfigured && userRef.current?.id) {
      if (!UUID_REGEX.test(targetStoreId)) {
        const resolved = await resolveMerchantStoreForAction(onboardingRef.current.businessName, {
          allowAutoProvision: true,
        });
        targetStoreId = resolved.storeId || (UUID_REGEX.test(activeStore.id) ? activeStore.id : '');
      }
      if (!UUID_REGEX.test(targetStoreId)) {
        const errMsg = 'Store workspace is still initializing. Please try again.';
        showToast(errMsg, 'error');
        return { category: null, error: errMsg };
      }
    } else if (!targetStoreId) {
      targetStoreId = activeStore.id || 'store-1';
    }

    const storeCategories = productCategoriesRef.current.filter(
      (c) => !c.storeId || c.storeId === targetStoreId
    );
    const hasManualSlug = typeof input.slug === 'string' && input.slug.trim().length > 0;
    const desiredSlug = hasManualSlug
      ? input.slug!
      : ensureUniqueCategorySlug(input.name, storeCategories, { storeId: targetStoreId });

    const validation = validateProductCategoryInput(
      {
        name: input.name,
        slug: desiredSlug,
        description: input.description,
        imageUrl: input.imageUrl,
        sortOrder:
          input.sortOrder !== undefined
            ? input.sortOrder
            : storeCategories.reduce((max, c) => Math.max(max, c.sortOrder || 0), -1) + 1,
      },
      storeCategories,
      { storeId: targetStoreId }
    );

    if (!validation.valid) {
      showToast(validation.error || 'Invalid category details', 'error');
      return { category: null, error: validation.error };
    }

    const nowIso = new Date().toISOString();
    let createdCategory: ProductCategory | null = null;

    if (isSupabaseConfigured && supabase && userRef.current?.id && UUID_REGEX.test(targetStoreId)) {
      const res = await createProductCategoryInDb(targetStoreId, {
        websiteId: input.websiteId,
        name: validation.normalized.name,
        slug: validation.normalized.slug,
        description: validation.normalized.description,
        imageUrl: validation.normalized.imageUrl,
        sortOrder: validation.normalized.sortOrder,
        isActive: input.isActive !== false,
      });

      if (res.error) {
        const errMsg = res.error.message || 'Failed to create category';
        showToast(errMsg, 'error');
        return { category: null, error: errMsg };
      }

      if (res.data) {
        createdCategory = res.data;
      } else if (res.tableUnavailable) {
        createdCategory = {
          id:
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          storeId: targetStoreId,
          ...(input.websiteId ? { websiteId: input.websiteId } : {}),
          name: validation.normalized.name,
          slug: validation.normalized.slug,
          description: validation.normalized.description,
          ...(validation.normalized.imageUrl ? { imageUrl: validation.normalized.imageUrl } : {}),
          sortOrder: validation.normalized.sortOrder,
          isActive: input.isActive !== false,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }
    } else {
      createdCategory = {
        id:
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        storeId: targetStoreId,
        ...(input.websiteId ? { websiteId: input.websiteId } : {}),
        name: validation.normalized.name,
        slug: validation.normalized.slug,
        description: validation.normalized.description,
        ...(validation.normalized.imageUrl ? { imageUrl: validation.normalized.imageUrl } : {}),
        sortOrder: validation.normalized.sortOrder,
        isActive: input.isActive !== false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    if (!createdCategory) {
      return { category: null, error: 'Failed to create category' };
    }

    const nextCategories = sortProductCategories([
      ...productCategoriesRef.current.filter((c) => c.id !== createdCategory!.id),
      createdCategory,
    ]);
    productCategoriesRef.current = nextCategories;
    setProductCategories(nextCategories);

    await persistStoreCategoriesToWebsites(targetStoreId, nextCategories);
    showToast(`Category "${createdCategory.name}" created`, 'success');
    return { category: createdCategory };
  };

  const updateProductCategory = async (
    id: string,
    updates: Partial<{
      name: string;
      slug: string;
      description: string;
      imageUrl?: string;
      sortOrder: number;
      isActive: boolean;
      websiteId?: string;
    }>
  ): Promise<{ category: ProductCategory | null; error?: string }> => {
    const existing = productCategoriesRef.current.find((c) => c.id === id);
    if (!existing) {
      const errMsg = 'Category not found.';
      showToast(errMsg, 'error');
      return { category: null, error: errMsg };
    }

    const targetStoreId = existing.storeId || activeStore.id;
    const siblingCategories = productCategoriesRef.current.filter(
      (c) => !c.storeId || c.storeId === targetStoreId
    );
    const nextName = updates.name !== undefined ? updates.name : existing.name;
    const nextSlug = updates.slug !== undefined ? updates.slug : existing.slug;
    const nextDescription =
      updates.description !== undefined ? updates.description : existing.description;
    const nextImageUrl = 'imageUrl' in updates ? updates.imageUrl : existing.imageUrl;
    const nextSortOrder =
      updates.sortOrder !== undefined ? updates.sortOrder : existing.sortOrder;
    const nextIsActive = updates.isActive !== undefined ? updates.isActive : existing.isActive;

    const validation = validateProductCategoryInput(
      {
        name: nextName,
        slug: nextSlug,
        description: nextDescription,
        imageUrl: nextImageUrl,
        sortOrder: nextSortOrder,
      },
      siblingCategories,
      { storeId: targetStoreId, excludeCategoryId: id }
    );

    if (!validation.valid) {
      showToast(validation.error || 'Invalid category details', 'error');
      return { category: null, error: validation.error };
    }

    const hasWebsiteUpdate = 'websiteId' in updates;
    const normalizedNextWebsiteId = hasWebsiteUpdate
      ? typeof updates.websiteId === 'string' && updates.websiteId.trim().length > 0
        ? updates.websiteId.trim()
        : undefined
      : existing.websiteId;

    const nowIso = new Date().toISOString();
    const { websiteId: _prevSiteId, ...existingWithoutWebsite } = existing;
    let updatedCategory: ProductCategory = {
      ...existingWithoutWebsite,
      ...(normalizedNextWebsiteId ? { websiteId: normalizedNextWebsiteId } : {}),
      name: validation.normalized.name,
      slug: validation.normalized.slug,
      description: validation.normalized.description,
      imageUrl: validation.normalized.imageUrl,
      sortOrder: validation.normalized.sortOrder,
      isActive: nextIsActive,
      updatedAt: nowIso,
    };

    if (isSupabaseConfigured && supabase && userRef.current?.id && UUID_REGEX.test(id) && UUID_REGEX.test(targetStoreId)) {
      const res = await updateProductCategoryInDb(id, targetStoreId, {
        name: validation.normalized.name,
        slug: validation.normalized.slug,
        description: validation.normalized.description,
        imageUrl: validation.normalized.imageUrl,
        sortOrder: validation.normalized.sortOrder,
        isActive: nextIsActive,
        ...(hasWebsiteUpdate ? { websiteId: normalizedNextWebsiteId } : {}),
      });
      if (res.error) {
        const errMsg = res.error.message || 'Failed to update category';
        showToast(errMsg, 'error');
        return { category: null, error: errMsg };
      }
      if (res.data) {
        updatedCategory = res.data;
      }
    }

    const nextCategories = sortProductCategories(
      productCategoriesRef.current.map((c) => (c.id === id ? updatedCategory : c))
    );
    productCategoriesRef.current = nextCategories;
    setProductCategories(nextCategories);

    // Keep linked products' category labels synced if category name changed (preserving multi-category assignments)
    const renamed = existing.name.trim() !== updatedCategory.name.trim();
    if (renamed) {
      const prevNameLower = existing.name.trim().toLowerCase();
      const categoriesById = new Map(nextCategories.map((c) => [c.id, c]));
      const dbUpdates: Array<{ id: string; storeId: string; patch: Partial<Product> }> = [];

      const applyRenameToProduct = (p: Product): Product => {
        if (targetStoreId && p.storeId && p.storeId !== targetStoreId) return p;
        const existingIds =
          Array.isArray(p.categoryIds) && p.categoryIds.length > 0
            ? p.categoryIds.filter(Boolean)
            : p.categoryId
            ? [p.categoryId]
            : [];
        const legacyTokens = String(p.category || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        const matched =
          existingIds.includes(id) ||
          (existingIds.length === 0 &&
            prevNameLower.length > 0 &&
            isProductCompatibleWithCategory(p, updatedCategory) &&
            legacyTokens.some((t) => t.toLowerCase() === prevNameLower));
        if (!matched) return p;

        const nextCatIds =
          existingIds.length > 0
            ? Array.from(new Set(existingIds.includes(id) ? existingIds : [...existingIds, id]))
            : [id];
        const matchedCats = nextCatIds
          .map((cid) => categoriesById.get(cid))
          .filter((c): c is ProductCategory => Boolean(c));
        const nextLabel =
          matchedCats.length > 0
            ? matchedCats.map((c) => c.name).join(', ')
            : legacyTokens
                .map((t) => (t.toLowerCase() === prevNameLower ? updatedCategory.name : t))
                .join(', ') || updatedCategory.name;

        const patch: Partial<Product> = {
          categoryIds: nextCatIds,
          categoryId: nextCatIds[0],
          category: nextLabel,
        };
        dbUpdates.push({ id: p.id, storeId: p.storeId || targetStoreId, patch });
        return { ...p, ...patch };
      };

      const nextProds = productsRef.current.map(applyRenameToProduct);
      productsRef.current = nextProds;
      setProducts(nextProds);

      if (isSupabaseConfigured && supabase && userRef.current?.id && UUID_REGEX.test(targetStoreId) && dbUpdates.length > 0) {
        const updateResults = await Promise.all(
          dbUpdates
            .filter((u) => UUID_REGEX.test(u.id))
            .map((u) => updateProductInDb(u.id, u.patch, u.storeId))
        );
        const failedUpdate = updateResults.find((r) => r.error);
        if (failedUpdate?.error) {
          showToast(
            `Category renamed, but one or more product records failed to update: ${failedUpdate.error.message}`,
            'warning'
          );
        }
      }
    }

    await persistStoreCategoriesToWebsites(targetStoreId, nextCategories, {
      renamedFrom: existing,
      updatedCategory,
    });
    showToast(`Updated category "${updatedCategory.name}"`, 'success');
    return { category: updatedCategory };
  };

  const deleteProductCategory = async (
    id: string
  ): Promise<{ success: boolean; detachedCount: number; error?: string }> => {
    const existing = productCategoriesRef.current.find((c) => c.id === id);
    if (!existing) {
      const errMsg = 'Category not found.';
      showToast(errMsg, 'error');
      return { success: false, detachedCount: 0, error: errMsg };
    }

    const targetStoreId = existing.storeId || activeStore.id;
    const nextCategories = sortProductCategories(
      productCategoriesRef.current.filter((c) => c.id !== id)
    );
    const { updatedProducts, affectedProductIds } = detachDeletedCategoryFromProducts(
      productsRef.current,
      existing,
      UNCATEGORIZED_LABEL,
      nextCategories,
      { enforceLegacyScope: true }
    );

    if (isSupabaseConfigured && supabase && userRef.current?.id && UUID_REGEX.test(targetStoreId)) {
      const res = await deleteProductCategoryInDb(id, targetStoreId);
      if (res.error) {
        const errMsg = res.error.message || 'Failed to delete category';
        showToast(errMsg, 'error');
        return { success: false, detachedCount: 0, error: errMsg };
      }

      if (affectedProductIds.length > 0) {
        const updateResults = await Promise.all(
          affectedProductIds
            .filter((pid) => UUID_REGEX.test(pid))
            .map((pid) => {
              const updatedProd = updatedProducts.find((p) => p.id === pid);
              const prevProd = productsRef.current.find((p) => p.id === pid);
              return updateProductInDb(
                pid,
                {
                  categoryIds: updatedProd?.categoryIds || [],
                  categoryId: updatedProd?.categoryId,
                  category: updatedProd?.category || UNCATEGORIZED_LABEL,
                },
                updatedProd?.storeId || prevProd?.storeId || targetStoreId
              );
            })
        );
        const failedDetach = updateResults.find((r) => r.error);
        if (failedDetach?.error) {
          const errMsg = failedDetach.error.message || 'Failed to update detached product categories';
          showToast(errMsg, 'error');
          return { success: false, detachedCount: 0, error: errMsg };
        }
      }
    }

    if (affectedProductIds.length > 0) {
      productsRef.current = updatedProducts;
      setProducts(updatedProducts);
    }

    productCategoriesRef.current = nextCategories;
    setProductCategories(nextCategories);

    await persistStoreCategoriesToWebsites(targetStoreId, nextCategories, {
      deletedCategory: existing,
    });

    const movedToUncategorizedCount = affectedProductIds.filter((pid) => {
      const updatedProd = updatedProducts.find((p) => p.id === pid);
      return !updatedProd?.categoryIds || updatedProd.categoryIds.length === 0;
    }).length;

    const msg =
      affectedProductIds.length > 0
        ? movedToUncategorizedCount === affectedProductIds.length
          ? `Deleted category "${existing.name}". ${affectedProductIds.length} product(s) moved to ${UNCATEGORIZED_LABEL}.`
          : `Deleted category "${existing.name}". Updated category assignments on ${affectedProductIds.length} product(s).`
        : `Deleted category "${existing.name}".`;
    showToast(msg, 'info');
    return { success: true, detachedCount: affectedProductIds.length };
  };

  const publishProductToWebsite = async (
    productId: string,
    websiteId?: string
  ): Promise<{ success: boolean; message: string }> => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) {
      const msg = 'Product not found.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    const targetSite =
      resolveTargetWebsiteForProduct(prod, websiteId) ||
      subscribedWebsites.find((w) => w.storeId === activeStore.id) ||
      subscribedWebsites[0];

    if (!targetSite) {
      const msg = 'Create your website first before publishing products to your public storefront.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    setProductSyncStatusMap((prev) => ({ ...prev, [productId]: 'syncing' }));
    let confirmedProd: Product = {
      ...prod,
      status: 'active',
      isVisible: true,
      websiteId: targetSite.id,
    };

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(productId)) {
      const targetStoreId =
        prod.storeId && UUID_REGEX.test(prod.storeId) ? prod.storeId : activeStore.id;
      const { data, error } = await updateProductInDb(
        productId,
        {
          status: 'active',
          isVisible: true,
          websiteId: targetSite.id,
        },
        targetStoreId
      );
      if (error || !data) {
        const msg = error?.message || 'Failed to update product status before publishing.';
        setProductSyncStatusMap((prev) => ({ ...prev, [productId]: 'error' }));
        showToast(msg, 'error');
        return { success: false, message: msg };
      }
      confirmedProd = {
        ...prod,
        ...data,
        categoryId: data.categoryId ?? prod.categoryId,
        categoryIds: data.categoryIds ?? prod.categoryIds,
        category: prod.category || data.category,
        image: prod.image || data.image,
        discountPrice: prod.discountPrice,
        status: 'active',
        isVisible: true,
        websiteId: targetSite.id,
      };
    }

    const syncRes = await syncProductCatalogStateToWebsite(confirmedProd, {
      targetWebsiteId: targetSite.id,
      forcePublish: true,
    });
    if (!syncRes.success) {
      const msg = syncRes.error?.message || 'Failed to publish product to website catalog.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    setProducts((prev) => prev.map((p) => (p.id === productId ? confirmedProd : p)));
    const okMsg =
      targetSite.deploymentStatus === 'live'
        ? `"${confirmedProd.name}" is now live on ${targetSite.fullDomainUrl}`
        : `"${confirmedProd.name}" added to ${targetSite.fullDomainUrl} catalog (will appear publicly once website goes live)`;
    showToast(okMsg, 'success');
    return { success: true, message: okMsg };
  };

  const unpublishProductFromWebsite = async (
    productId: string,
    websiteId?: string
  ): Promise<{ success: boolean; message: string }> => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) {
      const msg = 'Product not found.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    const targetSite = resolveTargetWebsiteForProduct(prod, websiteId);
    let confirmedProd: Product = {
      ...prod,
      isVisible: false,
    };

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(productId)) {
      const targetStoreId =
        prod.storeId && UUID_REGEX.test(prod.storeId) ? prod.storeId : activeStore.id;
      const { data, error } = await updateProductInDb(
        productId,
        {
          isVisible: false,
        },
        targetStoreId
      );
      if (error || !data) {
        const msg = error?.message || 'Failed to unpublish product.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }
      confirmedProd = {
        ...prod,
        ...data,
        categoryId: data.categoryId ?? prod.categoryId,
        categoryIds: data.categoryIds ?? prod.categoryIds,
        category: prod.category || data.category,
        image: prod.image || data.image,
        discountPrice: prod.discountPrice,
        isVisible: false,
        websiteId: prod.websiteId || targetSite?.id,
      };
    }

    const syncRes = await syncProductCatalogStateToWebsite(confirmedProd, {
      targetWebsiteId: targetSite?.id,
      removeFromCatalog: true,
    });
    if (!syncRes.success) {
      const msg = syncRes.error?.message || 'Failed to remove product from website catalog.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    setProducts((prev) => prev.map((p) => (p.id === productId ? confirmedProd : p)));
    const okMsg = `"${confirmedProd.name}" hidden from public storefront. Past order records remain intact.`;
    showToast(okMsg, 'info');
    return { success: true, message: okMsg };
  };

  const retryProductWebsiteSync = async (
    productId: string
  ): Promise<{ success: boolean; message: string }> => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) {
      return { success: false, message: 'Product not found.' };
    }
    const syncRes = await syncProductCatalogStateToWebsite(prod, {
      targetWebsiteId: prod.websiteId,
      forcePublish: prod.status === 'active' && prod.isVisible !== false,
      removeFromCatalog: prod.status !== 'active' || prod.isVisible === false,
    });
    if (!syncRes.success) {
      const msg = syncRes.error?.message || 'Sync failed. Please check your connection and try again.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }
    const msg =
      prod.status === 'active' && prod.isVisible !== false
        ? `"${prod.name}" synced with your website.`
        : `"${prod.name}" catalog state synced.`;
    showToast(msg, 'success');
    return { success: true, message: msg };
  };

  const adjustProductStock = (id: string, delta: number, reason: string) => {
    const prod = products.find((p) => p.id === id);
    if (!prod) return;
    if (delta === 0) return;

    const hasProdStore = Boolean(prod.storeId && UUID_REGEX.test(prod.storeId));
    const hasActiveStore = Boolean(activeStore?.id && UUID_REGEX.test(activeStore.id));
    if (hasProdStore && hasActiveStore && prod.storeId !== activeStore.id) {
      showToast('Access denied: Product does not belong to the active store.', 'error');
      return;
    }

    const previousStock = prod.stock;
    if (delta < 0 && previousStock + delta < 0) {
      showToast(
        `Cannot deduct ${Math.abs(delta)} units from "${prod.name}" (only ${previousStock} in stock).`,
        'error'
      );
      return;
    }
    const newStock = Math.max(0, previousStock + delta);
    const moveType: 'restock' | 'adjustment' = delta > 0 ? 'restock' : 'adjustment';

    const updatedLocalProd: Product = { ...prod, stock: newStock };
    setProducts((prev) =>
      prev.map((p) => (p.id === id ? updatedLocalProd : p))
    );

    const targetStoreId = hasProdStore ? (prod.storeId as string) : activeStore.id;

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(targetStoreId) && UUID_REGEX.test(id)) {
      void (async () => {
        setProductSyncStatusMap((prev) => ({ ...prev, [id]: 'saving' }));
        const { error: prodErr } = await updateProductInDb(id, { stock: newStock }, targetStoreId);
        if (prodErr) {
          setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, stock: previousStock } : p)));
          setProductSyncStatusMap((prev) => ({ ...prev, [id]: 'error' }));
          showToast(prodErr.message || 'Failed to update stock in database', 'error');
          return;
        }
        await syncProductCatalogStateToWebsite(updatedLocalProd, {
          targetWebsiteId: updatedLocalProd.websiteId,
        });
        const { data: logRow } = await createInventoryMovementInDb({
          storeId: targetStoreId,
          productId: id,
          productName: prod.name,
          type: moveType,
          quantityDelta: delta,
          newStock,
          reason,
        });
        if (logRow) {
          setInventoryLogs((prev) => [{ ...logRow, sku: prod.sku, operator: user.name || 'Store Merchant' }, ...prev]);
        }
        showToast(`Updated stock for "${prod.name}" by ${delta > 0 ? `+${delta}` : delta}`, 'success');
      })();
      return;
    }

    void syncProductCatalogStateToWebsite(updatedLocalProd, {
      targetWebsiteId: updatedLocalProd.websiteId,
    });
    const log: InventoryMovement = {
      id: `inv-${Date.now()}`,
      productId: id,
      productName: prod.name,
      sku: prod.sku,
      type: moveType,
      quantityDelta: delta,
      previousStock,
      newStock,
      reason,
      operator: user?.name || 'Store Merchant',
      date: new Date().toISOString().split('T')[0],
    };
    setInventoryLogs((prev) => [log, ...prev]);
    showToast(`Updated stock for "${prod.name}" by ${delta > 0 ? `+${delta}` : delta}`, 'success');
  };

  // Orders (Real multi-tenant orders across all merchant stores/websites; zero mock data when Supabase is configured)
  const [orders, setOrders] = useState<Order[]>(() =>
    isSupabaseConfigured ? [] : getStored('orders', INITIAL_ORDERS)
  );
  const [isOrdersLoading, setIsOrdersLoading] = useState<boolean>(false);
  const [ordersLoadError, setOrdersLoadError] = useState<string | null>(null);
  const [isOrderRealtimeLive, setIsOrderRealtimeLive] = useState<boolean>(false);
  const [lastOrderSyncAt, setLastOrderSyncAt] = useState<string | null>(null);
  const [orderSoundEnabled, setOrderSoundEnabledState] = useState<boolean>(() =>
    getStored<boolean>('order_sound_enabled', true)
  );
  const orderSoundEnabledRef = useRef<boolean>(orderSoundEnabled);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const initialOrdersHydratedRef = useRef<boolean>(false);
  const subscribedWebsitesRef = useRef<SubscribedWebsite[]>(subscribedWebsites);

  useEffect(() => {
    subscribedWebsitesRef.current = subscribedWebsites;
  }, [subscribedWebsites]);

  const setOrderSoundEnabled = useCallback((enabled: boolean) => {
    setOrderSoundEnabledState(enabled);
    orderSoundEnabledRef.current = enabled;
    setStored('order_sound_enabled', enabled);
  }, []);

  const playNewOrderChime = useCallback(() => {
    if (!orderSoundEnabledRef.current || typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [587.33, 880]; // crisp D5 -> A5 merchant ping
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.26);
      });
      setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 700);
    } catch {
      // Browser autoplay blocked — silently ignore
    }
  }, []);

  const merchantStoreIds = useMemo(() => {
    const ids = new Set<string>();
    if (activeStore?.id && UUID_REGEX.test(activeStore.id)) {
      ids.add(activeStore.id);
    }
    for (const w of subscribedWebsites) {
      if (w.storeId && UUID_REGEX.test(w.storeId)) {
        ids.add(w.storeId);
      }
    }
    return Array.from(ids);
  }, [activeStore?.id, subscribedWebsites]);

  const applyIncomingOrdersAndDetectNew = useCallback(
    (incomingOrders: Order[], notifyNew: boolean) => {
      const sorted = [...incomingOrders].sort(
        (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
      );
      setOrders(sorted);
      setLastOrderSyncAt(new Date().toISOString());

      if (!initialOrdersHydratedRef.current) {
        seenOrderIdsRef.current = new Set(sorted.map((o) => o.id));
        initialOrdersHydratedRef.current = true;
        return;
      }

      const newlyArrived = sorted.filter((o) => !seenOrderIdsRef.current.has(o.id));
      for (const o of sorted) {
        seenOrderIdsRef.current.add(o.id);
      }

      if (notifyNew && newlyArrived.length > 0) {
        const newest = newlyArrived[0];
        const notifId = `notif-order-${newest.id}`;
        setNotifications((prev) => {
          if (prev.some((n) => n.id === notifId)) return prev;
          const notif: AppNotification = {
            id: notifId,
            title:
              newlyArrived.length === 1
                ? `New Customer Order #${newest.orderNumber}`
                : `${newlyArrived.length} New Customer Orders Received`,
            message:
              newlyArrived.length === 1
                ? `${newest.customerName || 'A customer'} placed an order for ৳${Number(newest.total || 0).toLocaleString()}.`
                : `Latest order #${newest.orderNumber} from ${newest.customerName || 'a customer'} for ৳${Number(newest.total || 0).toLocaleString()}.`,
            type: 'order',
            link: '/dashboard/orders',
            read: false,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          };
          return [notif, ...prev];
        });
        showToast(
          newlyArrived.length === 1
            ? `New customer order #${newest.orderNumber} received!`
            : `${newlyArrived.length} new customer orders arrived!`,
          'success'
        );
        playNewOrderChime();
      }
    },
    [playNewOrderChime]
  );

  const refreshStoreOrders = useCallback(
    async (options?: { silent?: boolean; forceRefresh?: boolean }) => {
      if (!isSupabaseConfigured || !supabase || !user?.id || merchantStoreIds.length === 0) {
        return;
      }
      if (!options?.forceRefresh && getCooldownRemainingSec('supabase:rest:orders') > 0) {
        return;
      }
      const now = Date.now();
      if (!options?.forceRefresh && now - lastOrdersFetchAtRef.current < 3000) {
        return;
      }
      lastOrdersFetchAtRef.current = now;
      if (!options?.silent) {
        setIsOrdersLoading(true);
      }
      setOrdersLoadError(null);
      try {
        const { data, error } = await fetchOrdersForStoresFromDb(merchantStoreIds);
        if (error) {
          if (!options?.silent) {
            setOrdersLoadError(error.message || 'Unable to load store orders from database.');
          }
          return;
        }
        if (data) {
          applyIncomingOrdersAndDetectNew(data, true);
        }
      } finally {
        if (!options?.silent) {
          setIsOrdersLoading(false);
        }
      }
    },
    [user?.id, merchantStoreIds, applyIncomingOrdersAndDetectNew]
  );

  const refreshStoreCustomers = useCallback(
    async (options?: { silent?: boolean; forceRefresh?: boolean }) => {
      if (!isSupabaseConfigured || !supabase || !user?.id || merchantStoreIds.length === 0) {
        return;
      }
      if (!options?.forceRefresh && getCooldownRemainingSec('supabase:rest:customers') > 0) {
        return;
      }
      const now = Date.now();
      if (!options?.forceRefresh && now - lastCustomersFetchAtRef.current < 3000) {
        return;
      }
      lastCustomersFetchAtRef.current = now;
      const res = await fetchCustomersForStoresFromDb(merchantStoreIds);
      if (!res.error && res.data) {
        setCustomers(res.data);
      }
    },
    [user?.id, merchantStoreIds]
  );

  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_orders');
    } else {
      setStored('orders', orders);
    }
  }, [orders]);

  // Customers (Real multi-tenant customer list; zero mock data when Supabase is configured)
  const [customers, setCustomers] = useState<Customer[]>(() =>
    isSupabaseConfigured ? [] : getStored('customers', INITIAL_CUSTOMERS)
  );
  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_customers');
    } else {
      setStored('customers', customers);
    }
  }, [customers]);

  // Inventory Logs
  const [inventoryLogs, setInventoryLogs] = useState<InventoryMovement[]>(() =>
    isSupabaseConfigured ? [] : getStored('inventoryLogs', INITIAL_INVENTORY_LOGS)
  );
  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_inventoryLogs');
    } else {
      setStored('inventoryLogs', inventoryLogs);
    }
  }, [inventoryLogs]);

  const addCustomer = (
    custData: Omit<Customer, 'id' | 'totalSpent' | 'ordersCount' | 'lastOrderDate' | 'createdAt'>
  ) => {
    if (isSupabaseConfigured && user?.id) {
      void (async () => {
        const storeResolution = await resolveMerchantStoreForAction(undefined, {
          allowAutoProvision: true,
        });
        const targetStoreId = storeResolution.storeId;
        if (!targetStoreId || !UUID_REGEX.test(targetStoreId)) {
          showToast(
            storeResolution.error ||
              'Unable to resolve your store workspace. Please retry workspace setup and try again.',
            storeResolution.status === 'loading' ? 'warning' : 'error'
          );
          return;
        }
        const { data, error } = await createCustomerInDb(targetStoreId, {
          name: custData.name,
          phone: custData.phone,
          email: custData.email,
          city: custData.city,
          notes: custData.notes,
          ordersCount: 0,
          totalSpent: 0,
        });
        if (error || !data) {
          showToast(error?.message || 'Failed to add customer to database', 'error');
          return;
        }
        setCustomers((prev) => [data, ...prev.filter((c) => c.id !== data.id)]);
      })();
      return;
    }

    const today = new Date().toISOString().split('T')[0];
    const newCustomer: Customer = {
      ...custData,
      id: `cust-${Date.now()}`,
      totalSpent: 0,
      ordersCount: 1,
      lastOrderDate: today,
      createdAt: today,
    };
    setCustomers((prev) => [newCustomer, ...prev]);
  };

  const updateCustomer = (id: string, updated: Partial<Customer>) => {
    const prevSnapshot = customers;
    setCustomers((prev) => prev.map((c) => (c.id === id ? { ...c, ...updated } : c)));

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      void (async () => {
        const targetCust = customers.find((c) => c.id === id);
        const { data, error } = await updateCustomerInDb(id, updated, targetCust?.storeId || activeStore.id);
        if (error || !data) {
          setCustomers(prevSnapshot);
          showToast(error?.message || 'Failed to update customer in database', 'error');
          return;
        }
        setCustomers((prev) => prev.map((c) => (c.id === id ? data : c)));
      })();
    }
  };

  const deleteCustomer = (id: string) => {
    const prevSnapshot = customers;
    setCustomers((prev) => prev.filter((c) => c.id !== id));

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      void (async () => {
        const targetCust = customers.find((c) => c.id === id);
        const { error } = await deleteCustomerInDb(id, targetCust?.storeId || activeStore.id);
        if (error) {
          setCustomers(prevSnapshot);
          showToast(error.message || 'Failed to remove customer record', 'error');
          return;
        }
        showToast('Customer record removed', 'info');
      })();
      return;
    }

    showToast('Customer record removed', 'info');
  };

  const addCustomerNote = (id: string, note: string) => {
    const prevSnapshot = customers;
    setCustomers((prev) =>
      prev.map((c) => (c.id === id ? { ...c, notes: note } : c))
    );

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      void (async () => {
        const targetCust = customers.find((c) => c.id === id);
        const { data, error } = await updateCustomerInDb(id, { notes: note }, targetCust?.storeId || activeStore.id);
        if (error || !data) {
          setCustomers(prevSnapshot);
          showToast(error?.message || 'Failed to save customer note', 'error');
          return;
        }
        setCustomers((prev) => prev.map((c) => (c.id === id ? data : c)));
        showToast('Customer note updated', 'success');
      })();
      return;
    }

    showToast('Customer note updated', 'success');
  };

  const addOrder = (orderData: Omit<Order, 'id' | 'orderNumber' | 'createdAt'>) => {
    if (!Array.isArray(orderData.items) || orderData.items.length === 0) {
      showToast('Please select at least one product to create an order.', 'warning');
      return;
    }

    for (const item of orderData.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        showToast(`Invalid quantity for "${item.name}".`, 'error');
        return;
      }
      const matchingProd = products.find((p) => p.id === item.productId);
      if (matchingProd && matchingProd.stock < item.quantity) {
        showToast(
          `Insufficient stock for "${matchingProd.name}". Only ${matchingProd.stock} available.`,
          'error'
        );
        return;
      }
    }

    const orderNum = `ORD-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`;

    if (isSupabaseConfigured && user?.id) {
      void (async () => {
        const storeResolution = await resolveMerchantStoreForAction(undefined, {
          allowAutoProvision: true,
        });
        const targetStoreId = storeResolution.storeId;
        if (!targetStoreId || !UUID_REGEX.test(targetStoreId)) {
          showToast(
            storeResolution.error ||
              'Unable to resolve your store workspace. Please retry workspace setup and try again.',
            storeResolution.status === 'loading' ? 'warning' : 'error'
          );
          return;
        }
        const { data: createdOrder, error } = await createOrderInDb(targetStoreId, orderNum, orderData);
        if (error || !createdOrder) {
          showToast(error?.message || 'Failed to create order in database', 'error');
          return;
        }
        setOrders((prev) => [createdOrder, ...prev.filter((o) => o.id !== createdOrder.id)]);

        for (const item of orderData.items) {
          const matchingProd = products.find((p) => p.id === item.productId);
          if (matchingProd && UUID_REGEX.test(matchingProd.id)) {
            const nextSales = (matchingProd.salesCount || 0) + item.quantity;
            const nextStock = Math.max(0, matchingProd.stock - item.quantity);
            const { data: updatedProd } = await updateProductInDb(
              matchingProd.id,
              {
                salesCount: nextSales,
                stock: nextStock,
              },
              targetStoreId
            );
            if (updatedProd) {
              const mergedProd: Product = {
                ...matchingProd,
                ...updatedProd,
                image: matchingProd.image || updatedProd.image,
                discountPrice: matchingProd.discountPrice,
                websiteId: matchingProd.websiteId,
                isVisible: matchingProd.isVisible,
              };
              setProducts((prev) => prev.map((p) => (p.id === mergedProd.id ? mergedProd : p)));
              await syncProductCatalogStateToWebsite(mergedProd, {
                targetWebsiteId: mergedProd.websiteId,
              });
              const { data: logRow } = await createInventoryMovementInDb({
                storeId: targetStoreId,
                productId: mergedProd.id,
                productName: mergedProd.name,
                type: 'sale',
                quantityDelta: -item.quantity,
                newStock: nextStock,
                reason: `Order #${createdOrder.orderNumber}`,
              });
              if (logRow) {
                setInventoryLogs((prev) => [
                  { ...logRow, sku: mergedProd.sku, operator: user.name || 'Store Merchant' },
                  ...prev,
                ]);
              }
            }
          }
        }

        const existingCustomer = customers.find(
          (c) =>
            phonesMatch(c.phone, orderData.customerPhone) ||
            (c.email && orderData.customerEmail && c.email.toLowerCase() === orderData.customerEmail.toLowerCase())
        );
        if (existingCustomer && UUID_REGEX.test(existingCustomer.id)) {
          updateCustomer(existingCustomer.id, {
            totalSpent: existingCustomer.totalSpent + orderData.total,
            ordersCount: existingCustomer.ordersCount + 1,
          });
        } else {
          const { data: newCust } = await createCustomerInDb(targetStoreId, {
            name: orderData.customerName,
            phone: normalizeCustomerPhone(orderData.customerPhone),
            email: orderData.customerEmail,
            city: orderData.city,
            ordersCount: 1,
            totalSpent: orderData.total,
          });
          if (newCust) {
            setCustomers((prev) => [newCust, ...prev.filter((c) => c.id !== newCust.id)]);
          }
        }

        showToast(`New order #${createdOrder.orderNumber} created successfully!`, 'success');
      })();
      return;
    }

    const newOrder: Order = {
      ...orderData,
      id: `ord-${Date.now()}`,
      orderNumber: orderNum,
      createdAt: new Date().toISOString(),
    };
    setOrders((prev) => [newOrder, ...prev]);

    orderData.items.forEach((item) => {
      const targetProd = products.find((p) => p.id === item.productId);
      if (targetProd) {
        const nextStock = Math.max(0, targetProd.stock - item.quantity);
        const updatedProd: Product = {
          ...targetProd,
          stock: nextStock,
          salesCount: (targetProd.salesCount || 0) + item.quantity,
        };
        setProducts((prev) => prev.map((p) => (p.id === updatedProd.id ? updatedProd : p)));
        void syncProductCatalogStateToWebsite(updatedProd, {
          targetWebsiteId: updatedProd.websiteId,
        });
      }
    });

    const existingCustomer = customers.find(
      (c) =>
        phonesMatch(c.phone, orderData.customerPhone) ||
        (c.email && orderData.customerEmail && c.email.toLowerCase() === orderData.customerEmail.toLowerCase())
    );
    if (existingCustomer) {
      updateCustomer(existingCustomer.id, {
        totalSpent: existingCustomer.totalSpent + orderData.total,
        ordersCount: existingCustomer.ordersCount + 1,
        lastOrderDate: new Date().toISOString().split('T')[0],
      });
    } else {
      addCustomer({
        name: orderData.customerName,
        phone: normalizeCustomerPhone(orderData.customerPhone),
        email: orderData.customerEmail,
        city: orderData.city,
        notes: '',
        status: 'active',
        tags: [],
      });
    }

    showToast(`New order #${orderNum} created successfully!`, 'success');
  };

  const submitPublicCustomerOrder = async (
    input: PublicCustomerOrderInput
  ): Promise<{ success: boolean; message: string; order?: Order; code?: string }> => {
    const validation = validatePublicCustomerOrderInput(input);
    if (!validation.valid) {
      return {
        success: false,
        message: validation.error || 'Please review your order details and try again.',
        code: 'INVALID_INPUT',
      };
    }

    if (isSupabaseConfigured) {
      const { data, error, code } = await submitPublicWebsiteOrderInDb(input);
      if (error || !data) {
        return {
          success: false,
          message: error?.message || 'Unable to confirm your order right now.',
          code,
        };
      }

      // If the owning merchant happens to be viewing the same store in another tab/view, refresh live state
      if (user?.id && UUID_REGEX.test(activeStore.id)) {
        const matchingSite = subscribedWebsites.find(
          (w) => w.subdomain.toLowerCase() === input.subdomain.trim().toLowerCase()
        );
        if (matchingSite && matchingSite.storeId === activeStore.id) {
          setOrders((prev) => [data, ...prev.filter((o) => o.id !== data.id)]);
          void refreshSubscribedWebsites();
        }
      }

      return {
        success: true,
        message: `Order #${data.orderNumber} confirmed!`,
        order: data,
        code,
      };
    }

    // Offline local demo mode only (when Supabase is not configured)
    const cleanSub = input.subdomain.trim().toLowerCase();
    const targetSite = subscribedWebsites.find((w) => w.subdomain.toLowerCase() === cleanSub);
    if (!targetSite || !isWebsiteTrulyLive(targetSite)) {
      return {
        success: false,
        message: 'This storefront is not currently accepting online orders.',
        code: 'WEBSITE_NOT_AVAILABLE',
      };
    }

    let computedSubtotal = 0;
    const confirmedItems: Order['items'] = [];
    for (const line of input.items) {
      const catalogItem = (targetSite.servicesOrProducts || []).find(
        (ci) => ci.productId === line.productId || ci.id === line.productId
      );
      const storeProd = products.find((p) => p.id === line.productId);
      if (!catalogItem && !storeProd) {
        return {
          success: false,
          message: 'One or more selected products are no longer available.',
          code: 'PRODUCT_UNAVAILABLE',
        };
      }
      if (storeProd && storeProd.stock < line.quantity) {
        return {
          success: false,
          message:
            storeProd.stock <= 0
              ? `"${storeProd.name}" is currently out of stock.`
              : `Only ${storeProd.stock} unit(s) of "${storeProd.name}" remain in stock.`,
          code: 'INSUFFICIENT_STOCK',
        };
      }
      const unitPrice = storeProd
        ? getEffectiveProductUnitPrice(storeProd).unitPrice
        : Number(catalogItem?.discountPrice ?? catalogItem?.priceNumeric ?? 0) || 0;
      const parsedCatalogOrig = catalogItem?.originalPrice
        ? Number(String(catalogItem.originalPrice).replace(/[^0-9.]/g, '')) || undefined
        : undefined;
      computedSubtotal += unitPrice * line.quantity;
      confirmedItems.push({
        productId: line.productId,
        name: storeProd?.name || catalogItem?.name || 'Product',
        sku: storeProd?.sku || catalogItem?.sku || 'WEB-ITEM',
        quantity: line.quantity,
        price: unitPrice,
        originalPrice:
          storeProd && storeProd.discountPrice !== undefined && storeProd.discountPrice < storeProd.price
            ? storeProd.price
            : parsedCatalogOrig,
        imageUrl: storeProd?.image || catalogItem?.imageUrl,
        category: storeProd?.category || catalogItem?.category,
      });
    }

    if (confirmedItems.length > 0) {
      confirmedItems[0] = {
        ...confirmedItems[0],
        orderMeta: {
          orderSource: 'public_website',
          websiteId: targetSite.id,
          subdomain: cleanSub,
          websiteSubdomain: cleanSub,
          deliveryArea: input.deliveryArea?.trim() || undefined,
          deliveryMethod: input.deliveryMethod,
          deliveryInstructions: input.deliveryInstructions?.trim() || undefined,
          orderNotes: input.orderNotes?.trim() || undefined,
        },
      };
    }

    const normMethod = String(input.deliveryMethod || '').toLowerCase();
    const deliveryFee =
      normMethod === 'store pickup' || normMethod === 'store_pickup'
        ? 0
        : normMethod === 'outside dhaka' || normMethod === 'outside_dhaka'
        ? 120
        : 60;
    const grandTotal = computedSubtotal + deliveryFee;
    const orderNum = `ORD-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
    const fullAddr = input.deliveryArea?.trim()
      ? `${input.shippingAddress.trim()}, ${input.deliveryArea.trim()}`
      : input.shippingAddress.trim();

    const demoOrder: Order = {
      id: `ord-${Date.now()}`,
      orderNumber: orderNum,
      customerName: input.customerName.trim(),
      customerPhone: normalizeCustomerPhone(input.customerPhone),
      customerEmail: (input.customerEmail || '').trim(),
      shippingAddress: fullAddr,
      city: input.city.trim(),
      deliveryArea: input.deliveryArea?.trim() || undefined,
      deliveryMethod: input.deliveryMethod,
      deliveryInstructions: input.deliveryInstructions?.trim() || undefined,
      notes: input.orderNotes?.trim() || undefined,
      items: confirmedItems,
      subtotal: computedSubtotal,
      deliveryFee,
      discount: 0,
      total: grandTotal,
      status: 'pending',
      paymentStatus: 'pending',
      paymentMethod: input.paymentMethod,
      websiteId: targetSite.id,
      websiteSubdomain: cleanSub,
      source: `Website (${cleanSub}.amaas.xyz)`,
      createdAt: new Date().toISOString(),
    };

    setOrders((prev) => [demoOrder, ...prev]);
    for (const item of confirmedItems) {
      const storeProd = products.find((p) => p.id === item.productId);
      if (storeProd) {
        const nextStock = Math.max(0, storeProd.stock - item.quantity);
        const updatedProd: Product = {
          ...storeProd,
          stock: nextStock,
          salesCount: (storeProd.salesCount || 0) + item.quantity,
        };
        setProducts((prev) => prev.map((p) => (p.id === updatedProd.id ? updatedProd : p)));
        await syncProductCatalogStateToWebsite(updatedProd, { targetWebsiteId: targetSite.id });
      }
    }

    return {
      success: true,
      message: `Order #${demoOrder.orderNumber} confirmed!`,
      order: demoOrder,
      code: 'ORDER_CONFIRMED',
    };
  };

  const broadcastOrderTrackerUpdate = useCallback(
    (orderId: string) => {
      if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(orderId)) return;
      try {
        const sbClient = supabase;
        const ch = sbClient.channel(`storefront-order-${orderId}`);
        ch.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            void ch
              .send({
                type: 'broadcast',
                event: 'order_status_updated',
                payload: {
                  orderId,
                  updatedAt: new Date().toISOString(),
                },
              })
              .finally(() => {
                setTimeout(() => {
                  void sbClient.removeChannel(ch);
                }, 400);
              });
          }
        });
      } catch {
        // Non-fatal broadcast failure
      }
    },
    []
  );

  const updateOrderStatus = (id: string, status: OrderStatus) => {
    const targetOrder = orders.find((o) => o.id === id);
    if (!targetOrder || targetOrder.status === status) return;
    const wasCancelled = targetOrder.status === 'cancelled';
    const isNowCancelling = !wasCancelled && status === 'cancelled';
    const isUncancelling = wasCancelled && status !== 'cancelled';

    if (isUncancelling) {
      for (const item of targetOrder.items) {
        const matchingProd = products.find((p) => p.id === item.productId);
        if (matchingProd && item.quantity > 0 && matchingProd.stock < item.quantity) {
          showToast(
            `Cannot reactivate order #${targetOrder.orderNumber}: "${matchingProd.name}" only has ${matchingProd.stock} left in stock.`,
            'error'
          );
          return;
        }
      }
    }

    const nextStatusHistory = appendStatusHistoryEntry(
      buildOrderStatusHistory(targetOrder),
      status,
      targetOrder.createdAt
    );
    const nextItems =
      Array.isArray(targetOrder.items) && targetOrder.items.length > 0
        ? targetOrder.items.map((item, idx) =>
            idx === 0
              ? {
                  ...item,
                  orderMeta: {
                    ...(item.orderMeta || {}),
                    statusHistory: nextStatusHistory,
                  },
                }
              : item
          )
        : targetOrder.items;

    const prevSnapshot = orders;
    setOrders((prev) =>
      prev.map((o) =>
        o.id === id
          ? {
              ...o,
              status,
              statusHistory: nextStatusHistory,
              items: nextItems,
            }
          : o
      )
    );

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      void (async () => {
        // Hydrate any order products missing from local state before stock mutation
        let localProductMap = new Map(products.map((p) => [p.id, p]));
        if (isNowCancelling || isUncancelling) {
          const missingIds = targetOrder.items
            .map((it) => it.productId)
            .filter((pid) => UUID_REGEX.test(pid) && !localProductMap.has(pid));
          if (missingIds.length > 0) {
            const { data: fetchedProds } = await fetchProductsByIdsFromDb(missingIds);
            if (fetchedProds) {
              for (const fp of fetchedProds) {
                localProductMap.set(fp.id, fp);
              }
            }
          }
          if (isUncancelling) {
            for (const item of targetOrder.items) {
              const p = localProductMap.get(item.productId);
              if (p && item.quantity > 0 && p.stock < item.quantity) {
                setOrders(prevSnapshot);
                showToast(
                  `Cannot reactivate order #${targetOrder.orderNumber}: "${p.name}" only has ${p.stock} left in stock.`,
                  'error'
                );
                return;
              }
            }
          }
        }

        const { data, error } = await updateOrderInDb(
          id,
          {
            status,
            ...(Array.isArray(nextItems) && nextItems.length > 0 ? { items: nextItems } : {}),
          },
          targetOrder?.storeId || activeStore.id
        );
        if (error || !data) {
          setOrders(prevSnapshot);
          showToast(error?.message || 'Failed to update order status', 'error');
          return;
        }
        setOrders((prev) => prev.map((o) => (o.id === id ? data : o)));
        broadcastOrderTrackerUpdate(id);

        if (isNowCancelling || isUncancelling) {
          for (const item of targetOrder.items) {
            const matchingProd = localProductMap.get(item.productId);
            if (matchingProd && UUID_REGEX.test(matchingProd.id) && item.quantity > 0) {
              const delta = isNowCancelling ? item.quantity : -item.quantity;
              const nextStock = Math.max(0, matchingProd.stock + delta);
              const nextSales = Math.max(0, (matchingProd.salesCount || 0) - delta);
              const { data: updatedDbProd } = await updateProductInDb(
                matchingProd.id,
                {
                  stock: nextStock,
                  salesCount: nextSales,
                },
                matchingProd.storeId || targetOrder?.storeId || activeStore.id
              );
              if (updatedDbProd) {
                const mergedProd: Product = {
                  ...matchingProd,
                  ...updatedDbProd,
                  image: matchingProd.image || updatedDbProd.image,
                  discountPrice: matchingProd.discountPrice,
                  websiteId: matchingProd.websiteId,
                  isVisible: matchingProd.isVisible,
                };
                setProducts((prev) =>
                  prev.some((p) => p.id === mergedProd.id)
                    ? prev.map((p) => (p.id === mergedProd.id ? mergedProd : p))
                    : prev
                );
                await syncProductCatalogStateToWebsite(mergedProd, {
                  targetWebsiteId: mergedProd.websiteId,
                });
                const moveStoreId =
                  (mergedProd.storeId && UUID_REGEX.test(mergedProd.storeId) && mergedProd.storeId) ||
                  (targetOrder.storeId && UUID_REGEX.test(targetOrder.storeId) && targetOrder.storeId) ||
                  activeStore.id;
                if (UUID_REGEX.test(moveStoreId)) {
                  const { data: logRow } = await createInventoryMovementInDb({
                    storeId: moveStoreId,
                    productId: mergedProd.id,
                    productName: mergedProd.name,
                    type: isNowCancelling ? 'return' : 'sale',
                    quantityDelta: delta,
                    newStock: nextStock,
                    reason: isNowCancelling
                      ? `Cancelled Order #${targetOrder.orderNumber}`
                      : `Reactivated Order #${targetOrder.orderNumber}`,
                  });
                  if (logRow) {
                    setInventoryLogs((prev) => [
                      { ...logRow, sku: mergedProd.sku, operator: user.name || 'Store Merchant' },
                      ...prev,
                    ]);
                  }
                }
              }
            }
          }
          showToast(
            isNowCancelling
              ? `Order #${targetOrder.orderNumber} cancelled and inventory stock restored.`
              : `Order #${targetOrder.orderNumber} reactivated and stock re-reserved.`,
            'info'
          );
          return;
        }

        showToast(`Order status updated to "${status}"`, 'info');
      })();
      return;
    }

    if (isNowCancelling || isUncancelling) {
      targetOrder.items.forEach((item) => {
        const matchingProd = products.find((p) => p.id === item.productId);
        if (matchingProd && item.quantity > 0) {
          const delta = isNowCancelling ? item.quantity : -item.quantity;
          const updatedProd: Product = {
            ...matchingProd,
            stock: Math.max(0, matchingProd.stock + delta),
            salesCount: Math.max(0, (matchingProd.salesCount || 0) - delta),
          };
          setProducts((prev) => prev.map((p) => (p.id === updatedProd.id ? updatedProd : p)));
          void syncProductCatalogStateToWebsite(updatedProd, {
            targetWebsiteId: updatedProd.websiteId,
          });
        }
      });
    }
    showToast(`Order status updated to "${status}"`, 'info');
  };

  const updateOrderPaymentStatus = (id: string, paymentStatus: PaymentStatus) => {
    const prevSnapshot = orders;
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, paymentStatus } : o)));

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      void (async () => {
        const targetOrder = orders.find((o) => o.id === id);
        const { data, error } = await updateOrderInDb(id, { paymentStatus }, targetOrder?.storeId || activeStore.id);
        if (error || !data) {
          setOrders(prevSnapshot);
          showToast(error?.message || 'Failed to update order payment status', 'error');
          return;
        }
        setOrders((prev) => prev.map((o) => (o.id === id ? data : o)));
        broadcastOrderTrackerUpdate(id);
        showToast(`Payment status updated to "${paymentStatus}"`, 'info');
      })();
      return;
    }

    showToast(`Payment status updated to "${paymentStatus}"`, 'info');
  };

  const updateOrderTracking = (id: string, courierName: string, trackingCode: string) => {
    const targetOrder = orders.find((o) => o.id === id);
    const nextStatus: OrderStatus =
      targetOrder?.status === 'pending' ? 'shipped' : targetOrder?.status || 'shipped';
    const nextStatusHistory =
      targetOrder && nextStatus !== targetOrder.status
        ? appendStatusHistoryEntry(
            buildOrderStatusHistory(targetOrder),
            nextStatus,
            targetOrder.createdAt
          )
        : targetOrder?.statusHistory;
    const nextItems =
      targetOrder &&
      nextStatus !== targetOrder.status &&
      Array.isArray(targetOrder.items) &&
      targetOrder.items.length > 0
        ? targetOrder.items.map((item, idx) =>
            idx === 0
              ? {
                  ...item,
                  orderMeta: {
                    ...(item.orderMeta || {}),
                    statusHistory: nextStatusHistory,
                  },
                }
              : item
          )
        : undefined;
    const prevSnapshot = orders;

    setOrders((prev) =>
      prev.map((o) =>
        o.id === id
          ? {
              ...o,
              courierName,
              trackingCode,
              status: nextStatus,
              ...(nextStatusHistory ? { statusHistory: nextStatusHistory } : {}),
              ...(nextItems ? { items: nextItems } : {}),
            }
          : o
      )
    );

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      void (async () => {
        const { data, error } = await updateOrderInDb(
          id,
          {
            courierName,
            trackingCode,
            status: nextStatus,
            ...(nextItems ? { items: nextItems } : {}),
          },
          targetOrder?.storeId || activeStore.id
        );
        if (error || !data) {
          setOrders(prevSnapshot);
          showToast(error?.message || 'Failed to assign tracking code', 'error');
          return;
        }
        setOrders((prev) => prev.map((o) => (o.id === id ? data : o)));
        broadcastOrderTrackerUpdate(id);
        showToast(`Consignment ${trackingCode} assigned to ${courierName}`, 'success');
      })();
      return;
    }

    showToast(`Consignment ${trackingCode} assigned to ${courierName}`, 'success');
  };

  // Landing Page Builder
  const [landingPages, setLandingPages] = useState<LandingPage[]>(() =>
    getStored('landingPages', isSupabaseConfigured ? [] : INITIAL_LANDING_PAGES)
  );
  useEffect(() => setStored('landingPages', landingPages), [landingPages]);

  const createLandingPage = (
    pageData: Omit<LandingPage, 'id' | 'visitors' | 'conversions' | 'updatedAt'>
  ): LandingPage => {
    const newPage: LandingPage = {
      ...pageData,
      id: `lp-${Date.now()}`,
      visitors: 0,
      conversions: 0,
      updatedAt: new Date().toISOString().split('T')[0],
    };
    setLandingPages((prev) => [newPage, ...prev]);
    showToast(`Landing page "${pageData.title}" created!`, 'success');
    return newPage;
  };

  const updateLandingPage = (id: string, updated: Partial<LandingPage>) => {
    setLandingPages((prev) =>
      prev.map((lp) =>
        lp.id === id
          ? { ...lp, ...updated, updatedAt: new Date().toISOString().split('T')[0] }
          : lp
      )
    );
    showToast('Landing page settings saved', 'success');
  };

  const deleteLandingPage = (id: string) => {
    setLandingPages((prev) => prev.filter((lp) => lp.id !== id));
    showToast('Landing page removed', 'info');
  };

  const togglePublishLandingPage = (id: string) => {
    setLandingPages((prev) =>
      prev.map((lp) => (lp.id === id ? { ...lp, status: lp.status === 'published' ? 'draft' : 'published' } : lp))
    );
  };

  // Automations
  const [automations, setAutomations] = useState<AIAutomation[]>(() =>
    getStored('automations', INITIAL_AUTOMATIONS)
  );
  useEffect(() => setStored('automations', automations), [automations]);

  const toggleAutomation = (id: string) => {
    setAutomations((prev) =>
      prev.map((a) => {
        if (a.id === id) {
          const nextState = a.status === 'active' ? 'paused' : 'active';
          showToast(`Automation "${a.name}" is now ${nextState.toUpperCase()}`, 'info');
          return { ...a, status: nextState };
        }
        return a;
      })
    );
  };

  const updateAutomation = (id: string, data: Partial<AIAutomation>) => {
    setAutomations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, ...data } : a))
    );
    showToast('Automation configured successfully', 'success');
  };

  const testRunAutomation = (id: string) => {
    const auto = automations.find((a) => a.id === id);
    if (auto) {
      showToast(`Test execution of "${auto.name}" completed. Message delivered to test recipient.`, 'success');
    }
  };

  // Website Requests
  const [websiteRequests, setWebsiteRequests] = useState<WebsiteRequest[]>(() =>
    getStored('websiteRequests', isSupabaseConfigured ? [] : INITIAL_WEBSITE_REQUESTS)
  );
  useEffect(() => setStored('websiteRequests', websiteRequests), [websiteRequests]);

  const addWebsiteRequest = (
    req: Omit<WebsiteRequest, 'id' | 'status' | 'createdAt'>
  ) => {
    const newReq: WebsiteRequest = {
      ...req,
      id: `wreq-${Date.now()}`,
      status: 'Pending',
      createdAt: new Date().toISOString().split('T')[0],
    };
    setWebsiteRequests((prev) => [newReq, ...prev]);

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(user.id)) {
      const ticketNumber = `WEB-${Date.now().toString().slice(-5)}`;
      const summary = [
        `Business: ${req.businessName} (${req.businessCategory})`,
        `Architecture: ${req.desiredType}`,
        `Package: ${req.budgetTier}`,
        `Contact: ${req.contactName} | ${req.phone} | ${req.email}`,
        `Features: ${req.requiredFeatures.join(', ') || 'Standard'}`,
        `Brief: ${req.description}`,
      ].join('\n');

      void (async () => {
        const { data, error } = await createSupportTicketInDb({
          userId: user.id,
          ticketNumber,
          subject: `Custom Website Request — ${req.businessName}`,
          category: 'Website Service',
          priority: 'medium',
          messages: [
            {
              id: `msg-${Date.now()}`,
              sender: req.contactName || user.name || 'Merchant',
              text: summary,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              isStaff: false,
            },
          ],
        });
        if (error) {
          showToast(
            `Saved locally, but could not sync ticket to support queue: ${error.message}`,
            'warning'
          );
          return;
        }
        if (data) {
          setSupportTickets((prev) => [data, ...prev.filter((t) => t.id !== data.id)]);
        }
        showToast('Custom website inquiry submitted and logged to Support!', 'success');
      })();
      return;
    }

    showToast('Your custom website inquiry has been logged for engineering review!', 'success');
  };

  const updateWebsiteRequestStatus = (id: string, status: WebsiteRequest['status']) => {
    setWebsiteRequests((prev) =>
      prev.map((r) => (r.id === id ? { ...r, status } : r))
    );
    showToast(`Request status updated to "${status}"`, 'info');
  };

  // Subscribed Websites (AMAAS Website Lite - ৳600/month recurring plan)
  const [websiteSubscriptionPlan, setWebsiteSubscriptionPlan] = useState<WebsiteSubscriptionPlanConfig>(() =>
    getStored('websiteSubscriptionPlan', DEFAULT_WEBSITE_SUBSCRIPTION_PLAN)
  );

  useEffect(() => {
    setStored('websiteSubscriptionPlan', websiteSubscriptionPlan);
  }, [websiteSubscriptionPlan]);

  const updateWebsiteSubscriptionPlanConfig = (updates: Partial<WebsiteSubscriptionPlanConfig>) => {
    setWebsiteSubscriptionPlan((prev) => ({ ...prev, ...updates }));
    showToast('Website subscription plan configuration updated', 'success');
  };

  const checkSubdomainAvailability = (rawSubdomain: string, excludeId?: string): { available: boolean; reason?: string } => {
    const validation = validateSubdomainFormat(rawSubdomain);
    if (!validation.valid) {
      return { available: false, reason: validation.reason };
    }
    const clean = validation.clean;
    const isTaken = subscribedWebsites.some(
      (w) => w.subdomain.toLowerCase() === clean && w.id !== excludeId
    );
    if (isTaken) {
      return { available: false, reason: `"${clean}.amaas.xyz" is already registered by another merchant.` };
    }
    return { available: true };
  };

  const [isWebsitesLoading, setIsWebsitesLoading] = useState(false);
  const [websitesLoadError, setWebsitesLoadError] = useState<string | null>(null);

  const refreshSubscribedWebsites = useCallback(
    async (options?: { forceRefresh?: boolean }) => {
      if (!isSupabaseConfigured || !supabase || !userRef.current?.id) return;
      if (
        !options?.forceRefresh &&
        getCooldownRemainingSec('supabase:rest:subscribed_websites') > 0
      ) {
        return;
      }
      const now = Date.now();
      if (!options?.forceRefresh && now - lastWebsitesFetchAtRef.current < 3000) {
        return;
      }
      lastWebsitesFetchAtRef.current = now;
      setIsWebsitesLoading(true);
      try {
        const { data, error } = await fetchUserSubscribedWebsitesFromDb();
        if (!error && data) {
          setWebsitesLoadError(null);
          setSubscribedWebsites(data);
        } else if (error) {
          setWebsitesLoadError(error.message || 'Failed to load websites from database.');
          console.warn('[GoAMAAS] Failed to load websites from database:', error);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to load websites from database.';
        setWebsitesLoadError(msg);
        console.warn('[GoAMAAS] Error loading websites:', err);
      } finally {
        setIsWebsitesLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isAuthLoading && user?.id && isSupabaseConfigured) {
      if (
        sessionScope === 'customer' ||
        isCustomerPortalSessionActive(user.id) ||
        isOnStorefrontCustomerPath()
      ) {
        return;
      }
      void refreshSubscribedWebsites();
    }
  }, [isAuthLoading, user?.id, sessionScope, refreshSubscribedWebsites]);

  const checkSubdomainAvailabilityAsync = async (
    rawSubdomain: string,
    excludeId?: string
  ): Promise<{ available: boolean; reason?: string }> => {
    const local = checkSubdomainAvailability(rawSubdomain, excludeId);
    if (!local.available) {
      return local;
    }
    if (isSupabaseConfigured && supabase) {
      const remote = await checkRemoteSubdomainAvailability(rawSubdomain, excludeId);
      if (!remote.available) {
        return { available: false, reason: remote.reason };
      }
    }
    return { available: true };
  };

  const uploadWebsiteAsset = async (params: {
    file: File;
    folder: 'logos' | 'heroes' | 'banners' | 'products' | 'categories' | 'sections' | 'blog';
    websiteId?: string;
  }): Promise<{ publicUrl: string | null; error: Error | null }> => {
    const res = await uploadWebsiteAssetToStorage({
      file: params.file,
      folder: params.folder,
      websiteId: params.websiteId,
      storeId: activeStore?.id,
    });
    if (res.error) {
      showToast(res.error.message, 'error');
      return { publicUrl: null, error: res.error };
    }
    return { publicUrl: res.publicUrl, error: null };
  };

  const removeWebsiteAsset = async (publicUrl: string): Promise<void> => {
    if (!publicUrl) return;
    await deleteWebsiteAssetFromStorage(publicUrl);
  };

  const createSubscribedWebsite = async (
    data: CreateSubscribedWebsiteInput
  ): Promise<SubscribedWebsite> => {
    const subCheck = validateSubdomainFormat(data.subdomain);
    if (!subCheck.valid) {
      const validationMsg = subCheck.reason || 'Please enter a valid subdomain.';
      showToast(validationMsg, 'error');
      const validationErr = new Error(validationMsg) as Error & { toastShown?: boolean };
      validationErr.toastShown = true;
      throw validationErr;
    }
    const cleanSub = subCheck.clean;

    const expectedCreatorId = data.expectedUserId || user?.id;
    let resolvedStoreId: string | undefined;
    if (isSupabaseConfigured && supabase) {
      const authState = await ensureActiveSupabaseSession();
      const ownershipCheck = validateClientWriteSessionOwnership({
        authUserId: authState.user?.id,
        authUserEmail: authState.user?.email,
        expectedUserId: expectedCreatorId,
        actionLabel: 'website creation',
      });
      if (!ownershipCheck.allowed) {
        const msg =
          ownershipCheck.message ||
          'Active session account changed. Please sign in with your client Google account and try again.';
        emitPaymentDiagnostic({
          stage: 'CLIENT_SESSION_MISMATCH_BLOCKED',
          httpStatus: 403,
          errorCode: ownershipCheck.code || 'SESSION_MISMATCH',
          operation: 'CREATE_WEBSITE_PRECHECK',
          table: 'subscribed_websites',
          requestId: null,
          projectRef: supabaseProjectRef,
          hasUserId: Boolean(authState.user?.id),
          hasWebsiteId: false,
          originLayer: 'session_check',
        });
        showToast(msg, 'error');
        const mismatchErr = new Error(msg) as Error & { toastShown?: boolean };
        mismatchErr.toastShown = true;
        throw mismatchErr;
      }

      const requestedStoreId = data.storeId?.trim();
      if (
        requestedStoreId &&
        UUID_REGEX.test(requestedStoreId) &&
        stores.some((s) => s.id === requestedStoreId)
      ) {
        resolvedStoreId = requestedStoreId;
      } else if (authState.user?.id) {
        resolvedStoreId =
          (await ensureMerchantStore(data.businessName)) ||
          (UUID_REGEX.test(activeStore?.id || '') ? activeStore.id : undefined);
      }
    } else {
      resolvedStoreId = data.storeId || activeStore?.id || 'store-1';
    }

    const resolvedNiche = normalizeBusinessNiche(data.niche);
    const capabilityDef = BUSINESS_CAPABILITY_REGISTRY[resolvedNiche];
    const resolvedBusinessWorkspace = sanitizePublicBusinessWorkspace(
      data.businessWorkspace || createDefaultBusinessWorkspace(resolvedNiche)
    );
    const shouldSeedEcommerceProducts =
      capabilityDef.usesEcommerceProductsPrimary ||
      Boolean(resolvedBusinessWorkspace?.enabledAddons?.includes('online_store'));

    const websiteConfig: Record<string, any> = {
      headline: data.headline,
      subheadline: data.subheadline,
      heroCtaText: data.heroCtaText || capabilityDef.primaryCtaDefault || 'Contact Us',
      heroCtaLink: data.heroCtaLink || '',
      secondaryCtaText: data.secondaryCtaText || '',
      secondaryCtaLink: data.secondaryCtaLink || '',
      heroImageUrl: data.heroImageUrl || '',
      bannerImageUrl: data.bannerImageUrl || '',
      bannerTitle: data.bannerTitle || '',
      bannerSubtitle: data.bannerSubtitle || '',
      bannerCtaText: data.bannerCtaText || '',
      bannerCtaLink: data.bannerCtaLink || '',
      aboutText: data.aboutText,
      brandColor: data.brandColor,
      logoUrl: data.logoUrl || '',
      phone: data.phone || '',
      whatsappNumber: data.whatsappNumber || '',
      address: data.address || '',
      servicesOrProducts: data.servicesOrProducts || [],
      socialLinks: data.socialLinks || {},
      customLinks: data.customLinks || [],
      sections: data.sections || [],
      themeSettings: data.themeSettings || {},
      customDomain: data.customDomain || '',
      ownerName: data.ownerName || user?.name || 'Store Owner',
      email: data.email || '',
      nicheLabel: data.nicheLabel || data.templateName || capabilityDef.label || 'Business Storefront',
      templateId: data.templateId || 'tpl-modern-business',
      templateName: data.templateName || 'Modern Executive',
      ...(resolvedBusinessWorkspace ? { businessWorkspace: resolvedBusinessWorkspace } : {}),
      ...(data.blogConfig !== undefined ? { blogConfig: data.blogConfig } : {}),
      ...(data.blogPosts !== undefined
        ? { blogPosts: data.blogPosts.filter((p) => p && p.status === 'published') }
        : {}),
    };

    let newSite: SubscribedWebsite;

    if (isSupabaseConfigured && supabase) {
      const { data: dbSite, error: dbErr } = await createSubscribedWebsiteInDb({
        expectedUserId: expectedCreatorId,
        businessName: data.businessName,
        niche: data.niche,
        subdomain: cleanSub,
        storeId: resolvedStoreId,
        templateId: data.templateId,
        templateName: data.templateName,
        config: websiteConfig,
      });

      if (dbErr || !dbSite) {
        const errorMsg = dbErr?.message || 'Failed to save website to database.';
        showToast(errorMsg, 'error');
        const surfacedErr = new Error(errorMsg) as Error & { toastShown?: boolean };
        surfacedErr.toastShown = true;
        throw surfacedErr;
      }

      newSite = dbSite;

      // Persist initial website products into public.products ONLY when category uses commerce inventory or online_store add-on
      const targetStoreId =
        newSite.storeId && UUID_REGEX.test(newSite.storeId) ? newSite.storeId : resolvedStoreId;

      if (
        shouldSeedEcommerceProducts &&
        targetStoreId &&
        UUID_REGEX.test(targetStoreId) &&
        Array.isArray(data.servicesOrProducts) &&
        data.servicesOrProducts.length > 0
      ) {
        const createdProducts: Product[] = [];
        let failedProductCount = 0;

        for (let idx = 0; idx < data.servicesOrProducts.length; idx++) {
          const item = data.servicesOrProducts[idx];
          if (!item.name?.trim()) continue;
          const numericPrice =
            typeof item.priceNumeric === 'number' && Number.isFinite(item.priceNumeric)
              ? item.priceNumeric
              : Number(String(item.price || '0').replace(/[^0-9.]/g, '')) || 0;
          const skuCode = `WEB-${newSite.subdomain.slice(0, 6).toUpperCase()}-${idx + 1}-${Math.floor(100 + Math.random() * 900)}`;
          const { data: dbProd, error: prodErr } = await createProductInDb(targetStoreId, {
            name: item.name.trim(),
            sku: skuCode,
            category: item.category || newSite.nicheLabel || 'Website Catalog',
            price: numericPrice,
            costPrice: 0,
            stock: 50,
            lowStockThreshold: 5,
            status: item.isVisible === false ? 'draft' : 'active',
            description: item.description || '',
            image: item.imageUrl || undefined,
            websiteId: newSite.id,
            isVisible: item.isVisible ?? true,
            sortOrder: idx,
          });
          if (prodErr || !dbProd) {
            failedProductCount++;
            console.warn(
              `[GoAMAAS] Initial catalog product "${item.name}" could not be saved:`,
              prodErr?.message
            );
          } else {
            createdProducts.push(dbProd);
          }
        }

        if (createdProducts.length > 0) {
          const canonicalItems = createdProducts.map((cp, idx) =>
            buildWebsiteProductItemFromProduct(cp, idx)
          );
          const initialCatalogMeta: Record<string, any> = {};
          for (let idx = 0; idx < createdProducts.length; idx++) {
            const cp = createdProducts[idx];
            initialCatalogMeta[cp.id] = {
              imageUrl: cp.image || undefined,
              discountPrice: cp.discountPrice,
              websiteId: newSite.id,
              isVisible: cp.isVisible !== false,
              sortOrder: idx,
              updatedAt: new Date().toISOString(),
            };
          }

          await updateClientWebsiteInDb(
            newSite.id,
            {
              servicesOrProducts: canonicalItems,
              productCatalogMeta: initialCatalogMeta,
            },
            { saveAsDraftOnly: false }
          );

          newSite = {
            ...newSite,
            servicesOrProducts: canonicalItems,
            productCatalogMeta: initialCatalogMeta,
          };

          setProducts((prev) => [
            ...createdProducts,
            ...prev.filter((p) => !createdProducts.some((cp) => cp.id === p.id)),
          ]);
        }

        if (failedProductCount > 0) {
          showToast(
            `Website saved, but ${failedProductCount} initial catalog item(s) could not be synced. You can review them in the Website Editor.`,
            'warning'
          );
        }
      }

      if (Array.isArray(data.blogPosts) && data.blogPosts.length > 0) {
        const persistedPosts: WebsiteBlogPost[] = [];
        for (const draftPost of data.blogPosts) {
          if (!draftPost.title?.trim() || !draftPost.content?.trim()) continue;
          const { data: createdPost } = await createWebsiteBlogPostInDb({
            ...draftPost,
            websiteId: newSite.id,
            storeId: targetStoreId || newSite.storeId,
          });
          if (createdPost) {
            persistedPosts.push(createdPost);
          }
        }
        if (persistedPosts.length > 0) {
          const publishedOnly = persistedPosts.filter((p) => p.status === 'published');
          await updateClientWebsiteInDb(
            newSite.id,
            { blogPosts: publishedOnly },
            { saveAsDraftOnly: false }
          );
          newSite = {
            ...newSite,
            blogPosts: publishedOnly,
          };
          setBlogPosts((prev) => [
            ...persistedPosts,
            ...prev.filter((p) => !persistedPosts.some((cp) => cp.id === p.id)),
          ]);
        }
      }
    } else {
      const today = new Date().toISOString().split('T')[0];
      const generatedSiteId =
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `site-${Date.now()}`;
      const localBlogPosts = (data.blogPosts || []).map((bp) => ({
        ...bp,
        websiteId: generatedSiteId,
      }));

      newSite = {
        ...data,
        userId: user?.id,
        storeId: resolvedStoreId || data.storeId || activeStore?.id || 'store-1',
        id: generatedSiteId,
        subdomain: cleanSub,
        fullDomainUrl: `${cleanSub}.amaas.xyz`,
        blogPosts: localBlogPosts.filter((p) => p.status === 'published'),
        planName: websiteSubscriptionPlan.name,
        monthlyFee: websiteSubscriptionPlan.priceMonthly,
        subscriptionStatus: 'draft',
        paymentStatus: 'pending',
        deploymentStatus: 'draft',
        sslStatus: 'pending',
        subscribedAt: undefined,
        currentPeriodEnd: undefined,
        nextBillingDate: '',
        createdAt: today,
        lastUpdatedAt: today,
        resourceUsage: {
          pagesCount: 1,
          pagesLimit: websiteSubscriptionPlan.limits.maxPages,
          storageUsedMb: 0,
          storageLimitMb: websiteSubscriptionPlan.limits.maxStorageMb,
          bandwidthUsedGb: 0,
          bandwidthLimitGb: websiteSubscriptionPlan.limits.maxBandwidthGb,
          monthlyUpdatesUsed: 0,
          monthlyUpdatesLimit: websiteSubscriptionPlan.limits.monthlyUpdateRequests,
        },
      };
      if (localBlogPosts.length > 0) {
        setBlogPosts((prev) => [...localBlogPosts, ...prev]);
      }
    }

    setSubscribedWebsites((prev) => [newSite, ...prev.filter((s) => s.id !== newSite.id)]);

    const effectiveMonthlyFee = newSite.monthlyFee || websiteSubscriptionPlan.priceMonthly;

    const notif: AppNotification = {
      id: `notif-${Date.now()}`,
      title: 'Website Created — Payment Verification Required',
      message: `Your website "${newSite.businessName}" was saved. Submit your ৳${effectiveMonthlyFee} payment so our team can verify and automatically publish ${newSite.fullDomainUrl}.`,
      type: 'billing',
      read: false,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setNotifications((prev) => [notif, ...prev]);

    showToast(`Website "${newSite.businessName}" saved successfully!`, 'success');
    return newSite;
  };

  const updateSubscribedWebsite = async (
    id: string,
    updates: Partial<SubscribedWebsite>,
    options?: { saveAsDraftOnly?: boolean; silentToast?: boolean; clearDraft?: boolean }
  ): Promise<{ success: boolean; error?: Error }> => {
    const today = new Date().toISOString().split('T')[0];
    const existingSite = subscribedWebsites.find((w) => w.id === id);
    const saveAsDraftOnly = Boolean(options?.saveAsDraftOnly && existingSite?.deploymentStatus === 'live');
    const shouldClearDraft =
      options?.clearDraft !== undefined ? options.clearDraft : !saveAsDraftOnly;

    if (isSupabaseConfigured && supabase) {
      const { success, error } = await updateClientWebsiteInDb(id, updates, {
        saveAsDraftOnly,
        clearDraft: shouldClearDraft,
      });
      if (!success && error) {
        showToast(error.message || 'Failed to update website in database', 'error');
        return { success: false, error };
      }
    }

    setSubscribedWebsites((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        if (saveAsDraftOnly) {
          return {
            ...w,
            hasUnpublishedDraft: true,
            draftConfig: {
              ...(w.draftConfig || {}),
              ...updates,
            },
            lastUpdatedAt: today,
          };
        }
        return {
          ...w,
          ...updates,
          hasUnpublishedDraft: shouldClearDraft ? false : w.hasUnpublishedDraft,
          draftConfig: shouldClearDraft ? undefined : w.draftConfig,
          lastUpdatedAt: today,
        };
      })
    );

    if (!options?.silentToast) {
      showToast(
        saveAsDraftOnly
          ? 'Draft saved! Live website remains unchanged until you click Publish Updates.'
          : 'Website configuration saved successfully',
        'success'
      );
    }
    return { success: true };
  };

  const saveWebsiteDraft = async (
    id: string,
    updates: Partial<SubscribedWebsite>
  ): Promise<{ success: boolean; error?: Error }> => {
    return updateSubscribedWebsite(id, updates, { saveAsDraftOnly: true });
  };

  const publishWebsiteUpdates = async (
    id: string,
    updates?: Partial<SubscribedWebsite>
  ): Promise<{ success: boolean; message: string }> => {
    const site = subscribedWebsites.find((s) => s.id === id);
    if (!site) {
      return { success: false, message: 'Website not found' };
    }

    if (site.subscriptionStatus === 'suspended' || site.deploymentStatus === 'suspended') {
      const msg =
        'This website is suspended by an administrator and cannot be republished until reactivated.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }
    if (site.subscriptionStatus === 'cancelled') {
      const msg = 'This website subscription is cancelled and cannot be republished.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    const effectiveUpdates = updates || (site.draftConfig as Partial<SubscribedWebsite>) || {};
    if (Object.keys(effectiveUpdates).length > 0) {
      const saveRes = await updateSubscribedWebsite(id, effectiveUpdates, {
        saveAsDraftOnly: false,
        silentToast: true,
      });
      if (!saveRes.success) {
        return {
          success: false,
          message: saveRes.error?.message || 'Failed to save website updates before publishing.',
        };
      }
    }

    if (site.paymentStatus !== 'paid' && role !== 'admin') {
      const msg =
        'Draft saved! Submit and verify your ৳600 GoAMAAS Website payment to publish live automatically.';
      showToast(msg, 'info');
      return { success: false, message: msg };
    }

    return publishWebsite(id);
  };

  const [servicePricingCatalog, setServicePricingCatalog] = useState<ServicePricingCatalogEntry[]>([]);
  const [isPricingCatalogLoading, setIsPricingCatalogLoading] = useState<boolean>(false);
  const [isPricingCatalogLoaded, setIsPricingCatalogLoaded] = useState<boolean>(() => !isSupabaseConfigured);
  const [pricingCatalogError, setPricingCatalogError] = useState<string | null>(null);
  const [websiteLifecycleAuditLogs, setWebsiteLifecycleAuditLogs] = useState<WebsiteLifecycleAuditLog[]>([]);
  const [pendingStorageCleanups, setPendingStorageCleanups] = useState<WebsiteStorageCleanupJob[]>([]);
  const inFlightWebsiteDeletionIdsRef = useRef<Set<string>>(new Set());

  const refreshBlogPosts = useCallback(async (websiteId?: string) => {
    const targetSiteId = websiteId || subscribedWebsites[0]?.id;
    if (!targetSiteId) return;

    if (!isSupabaseConfigured || !supabase) {
      const targetSite = subscribedWebsites.find((w) => w.id === targetSiteId);
      if (targetSite?.blogPosts && targetSite.blogPosts.length > 0) {
        setBlogPosts(targetSite.blogPosts);
      }
      return;
    }

    setIsBlogLoading(true);
    try {
      const { data, error } = await fetchWebsiteBlogPostsFromDb(targetSiteId);
      if (!error && data) {
        setBlogPosts(data);
      } else {
        const targetSite = subscribedWebsites.find((w) => w.id === targetSiteId);
        if (targetSite?.blogPosts) {
          setBlogPosts(targetSite.blogPosts);
        }
      }
    } catch {
      // Keep existing blogPosts
    } finally {
      setIsBlogLoading(false);
    }
  }, [subscribedWebsites]);

  const assertBlogSubscriptionAndMerchantOwner = useCallback(
    (websiteId: string): SubscribedWebsite | undefined => {
      const targetSite = subscribedWebsites.find((s) => s.id === websiteId);
      if (role === 'admin' || isPlatformAdminAccountEmail(user?.email)) {
        const msg =
          'Unauthorized: Platform administrators cannot create, edit, or publish blog content on merchant websites.';
        showToast(msg, 'error');
        throw new Error(msg);
      }
      if (!targetSite) {
        if (isSupabaseConfigured) {
          return undefined;
        }
        showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'error');
        throw new Error(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);
      }
      if (
        isSupabaseConfigured &&
        user?.id &&
        targetSite.userId &&
        user.id.trim().toLowerCase() !== targetSite.userId.trim().toLowerCase() &&
        !targetSite.storeId
      ) {
        const msg = 'Unauthorized: You do not have permission to create blog posts for this website.';
        showToast(msg, 'error');
        throw new Error(msg);
      }
      const access = evaluateWebsiteBlogSubscriptionAccess(targetSite);
      if (!access.allowed) {
        showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
        throw new Error(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);
      }
      return targetSite;
    },
    [subscribedWebsites, role, user?.email, user?.id, showToast]
  );

  const createBlogPost = useCallback(
    async (input: WebsiteBlogPostDraftInput): Promise<WebsiteBlogPost> => {
      assertBlogSubscriptionAndMerchantOwner(input.websiteId);
      setIsBlogLoading(true);
      try {
        const { data, error } = await createWebsiteBlogPostInDb(input);
        if (error || !data) {
          const msg = error?.message || 'Failed to create blog post';
          showToast(msg, 'error');
          throw error || new Error(msg);
        }

        const nextAllPosts = [data, ...blogPosts.filter((p) => p.id !== data.id)];
        setBlogPosts(nextAllPosts);

        const targetWebsiteId = input.websiteId;
        if (targetWebsiteId) {
          const sitePostsPublished = nextAllPosts.filter(
            (p) =>
              p.websiteId === targetWebsiteId &&
              String(p.status || '').trim().toLowerCase() === 'published'
          );
          const existingSite = subscribedWebsites.find((s) => s.id === targetWebsiteId);
          const isPostPublished =
            String(data.status || '').trim().toLowerCase() === 'published';
          const shouldAutoEnableBlog =
            isPostPublished &&
            !existingSite?.blogConfig?.explicitlyDisabled &&
            (!existingSite?.blogConfig || isUntouchedDisabledBlogConfig(existingSite.blogConfig));
          const defaultBlogConfig = shouldAutoEnableBlog
            ? {
                enabled: true,
                title: `${existingSite?.businessName || 'Our'} Blog`,
                description: 'Latest news, updates and articles.',
              }
            : undefined;

          setSubscribedWebsites((prevSites) =>
            prevSites.map((s) =>
              s.id === targetWebsiteId
                ? {
                    ...s,
                    blogPosts: sitePostsPublished,
                    ...(defaultBlogConfig ? { blogConfig: defaultBlogConfig } : {}),
                  }
                : s
            )
          );
          await updateSubscribedWebsite(
            targetWebsiteId,
            {
              blogPosts: sitePostsPublished,
              ...(defaultBlogConfig ? { blogConfig: defaultBlogConfig } : {}),
            },
            { silentToast: true, clearDraft: false }
          );
        }

        showToast(`Post "${data.title}" saved successfully!`, 'success');
        return data;
      } finally {
        setIsBlogLoading(false);
      }
    },
    [assertBlogSubscriptionAndMerchantOwner, blogPosts, subscribedWebsites, showToast, updateSubscribedWebsite]
  );

  const updateBlogPost = useCallback(
    async (postId: string, updates: Partial<WebsiteBlogPostDraftInput>): Promise<WebsiteBlogPost> => {
      const existingPost = blogPosts.find((p) => p.id === postId);
      const targetSiteIdForGate = updates.websiteId || existingPost?.websiteId || '';
      if (targetSiteIdForGate) {
        assertBlogSubscriptionAndMerchantOwner(targetSiteIdForGate);
      }
      setIsBlogLoading(true);
      try {
        let updatedPost: WebsiteBlogPost;
        if (isSupabaseConfigured && supabase) {
          const { data, error } = await updateWebsiteBlogPostInDb(postId, updates);
          if (error || !data) {
            const msg = error?.message || 'Failed to update blog post';
            showToast(msg, 'error');
            throw error || new Error(msg);
          }
          updatedPost = data;
        } else {
          if (!existingPost) throw new Error('Blog post not found');
          updatedPost = {
            ...existingPost,
            ...updates,
            updatedAt: new Date().toISOString(),
            ...(updates.status === 'published' && !existingPost.publishedAt
              ? { publishedAt: new Date().toISOString() }
              : {}),
          };
        }

        const nextAllPosts = blogPosts.some((p) => p.id === postId)
          ? blogPosts.map((p) => (p.id === postId ? updatedPost : p))
          : [updatedPost, ...blogPosts];
        setBlogPosts(nextAllPosts);

        const targetWebsiteId = updatedPost.websiteId;
        if (targetWebsiteId) {
          const sitePostsPublished = nextAllPosts.filter(
            (p) =>
              p.websiteId === targetWebsiteId &&
              String(p.status || '').trim().toLowerCase() === 'published'
          );
          const existingSite = subscribedWebsites.find((s) => s.id === targetWebsiteId);
          const isPostPublished =
            String(updatedPost.status || '').trim().toLowerCase() === 'published';
          const shouldAutoEnableBlog =
            isPostPublished &&
            !existingSite?.blogConfig?.explicitlyDisabled &&
            (!existingSite?.blogConfig || isUntouchedDisabledBlogConfig(existingSite.blogConfig));
          const defaultBlogConfig = shouldAutoEnableBlog
            ? {
                enabled: true,
                title: `${existingSite?.businessName || 'Our'} Blog`,
                description: 'Latest news, updates and articles.',
              }
            : undefined;

          setSubscribedWebsites((prevSites) =>
            prevSites.map((s) =>
              s.id === targetWebsiteId
                ? {
                    ...s,
                    blogPosts: sitePostsPublished,
                    ...(defaultBlogConfig ? { blogConfig: defaultBlogConfig } : {}),
                  }
                : s
            )
          );
          await updateSubscribedWebsite(
            targetWebsiteId,
            {
              blogPosts: sitePostsPublished,
              ...(defaultBlogConfig ? { blogConfig: defaultBlogConfig } : {}),
            },
            { silentToast: true, clearDraft: false }
          );
        }

        showToast(`Post "${updatedPost.title}" updated successfully!`, 'success');
        return updatedPost;
      } finally {
        setIsBlogLoading(false);
      }
    },
    [assertBlogSubscriptionAndMerchantOwner, blogPosts, subscribedWebsites, showToast, updateSubscribedWebsite]
  );

  const deleteBlogPost = useCallback(
    async (postId: string): Promise<void> => {
      const existing = blogPosts.find((p) => p.id === postId);
      if (existing?.websiteId) {
        assertBlogSubscriptionAndMerchantOwner(existing.websiteId);
      }
      setIsBlogLoading(true);
      try {
        if (isSupabaseConfigured && supabase) {
          const { error } = await deleteWebsiteBlogPostInDb(postId);
          if (error) {
            showToast(error.message || 'Failed to delete blog post', 'error');
            throw error;
          }
        }

        const nextAllPosts = blogPosts.filter((p) => p.id !== postId);
        setBlogPosts(nextAllPosts);

        const targetWebsiteId = existing?.websiteId;
        if (targetWebsiteId) {
          const sitePostsPublished = nextAllPosts.filter(
            (p) => p.websiteId === targetWebsiteId && p.status === 'published'
          );
          setSubscribedWebsites((prevSites) =>
            prevSites.map((s) =>
              s.id === targetWebsiteId ? { ...s, blogPosts: sitePostsPublished } : s
            )
          );
          await updateSubscribedWebsite(
            targetWebsiteId,
            { blogPosts: sitePostsPublished },
            { silentToast: true, clearDraft: false }
          );
        }

        showToast('Blog post deleted successfully.', 'info');
      } finally {
        setIsBlogLoading(false);
      }
    },
    [assertBlogSubscriptionAndMerchantOwner, blogPosts, showToast, updateSubscribedWebsite]
  );

  const updateBlogConfig = useCallback(
    async (websiteId: string, config: WebsiteBlogConfig): Promise<void> => {
      assertBlogSubscriptionAndMerchantOwner(websiteId);
      if (isSupabaseConfigured && supabase) {
        const dbRes = await updateWebsiteBlogConfigInDb(websiteId, config);
        if (!dbRes.success) {
          const msg = dbRes.error?.message || 'Failed to update blog settings';
          showToast(msg, 'error');
          throw dbRes.error || new Error(msg);
        }
        setSubscribedWebsites((prev) =>
          prev.map((w) =>
            w.id === websiteId ? { ...w, blogConfig: config } : w
          )
        );
      } else {
        const res = await updateSubscribedWebsite(
          websiteId,
          { blogConfig: config },
          { silentToast: true, clearDraft: false }
        );
        if (!res.success) {
          throw res.error || new Error('Failed to update blog settings');
        }
      }
      showToast('Blog settings updated successfully!', 'success');
    },
    [assertBlogSubscriptionAndMerchantOwner, updateSubscribedWebsite, showToast]
  );

  const fetchWebsiteCheckoutSettings = useCallback(
    async (websiteId: string) => {
      const localSite = subscribedWebsites.find((w) => w.id === websiteId);
      if (!isSupabaseConfigured || !supabase) {
        return {
          checkoutSettings: localSite?.checkoutSettings
            ? sanitizeCheckoutSettingsForPublic(localSite.checkoutSettings) ?? null
            : null,
          apiSecretStatuses: {} as Record<string, MerchantGatewaySecretStatus>,
          error: null,
        };
      }
      const res = await fetchMerchantCheckoutSettingsFromApi(websiteId);
      if (res.checkoutSettings) {
        setSubscribedWebsites((prev) =>
          prev.map((w) =>
            w.id === websiteId ? { ...w, checkoutSettings: res.checkoutSettings! } : w
          )
        );
      }
      return res;
    },
    [subscribedWebsites]
  );

  const saveWebsiteCheckoutSettings = useCallback(
    async (params: {
      websiteId: string;
      checkoutSettings: MerchantCheckoutSettings;
      gatewaySecrets?: Record<string, MerchantGatewaySecretInput>;
    }) => {
      const sanitized =
        sanitizeCheckoutSettingsForPublic(params.checkoutSettings) ?? params.checkoutSettings;
      if (!isSupabaseConfigured || !supabase) {
        await updateSubscribedWebsite(
          params.websiteId,
          { checkoutSettings: sanitized },
          { silentToast: true, clearDraft: false }
        );
        showToast('Payment & delivery settings saved successfully!', 'success');
        return {
          success: true,
          checkoutSettings: sanitized,
          apiSecretStatuses: {},
        };
      }

      const apiRes = await saveMerchantCheckoutSettingsToApi({
        websiteId: params.websiteId,
        checkoutSettings: sanitized,
        gatewaySecrets: params.gatewaySecrets,
      });

      if (apiRes.error) {
        showToast(apiRes.error.message || 'Failed to save payment & delivery settings', 'error');
        return {
          success: false,
          error: apiRes.error,
        };
      }

      const savedSettings = apiRes.checkoutSettings || sanitized;
      const today = new Date().toISOString().split('T')[0];
      setSubscribedWebsites((prev) =>
        prev.map((w) =>
          w.id === params.websiteId
            ? {
                ...w,
                checkoutSettings: savedSettings,
                lastUpdatedAt: today,
              }
            : w
        )
      );
      showToast('Payment & delivery settings saved successfully!', 'success');
      return {
        success: true,
        checkoutSettings: savedSettings,
        apiSecretStatuses: apiRes.apiSecretStatuses,
      };
    },
    [updateSubscribedWebsite, showToast]
  );

  const refreshServicePricingCatalog = useCallback(async (): Promise<ServicePricingCatalogEntry[] | null> => {
    if (!isSupabaseConfigured || !supabase) {
      return null;
    }
    setIsPricingCatalogLoading(true);
    setPricingCatalogError(null);
    try {
      const { data, error } = await fetchServicePricingCatalogFromDb();
      if (error || !data) {
        const msg = error?.message || 'Unable to load active service pricing from database.';
        setPricingCatalogError(msg);
        setIsPricingCatalogLoaded(false);
        return null;
      }
      setServicePricingCatalog(data);
      setIsPricingCatalogLoaded(true);
      const liteEntry = data.find(
        (c) =>
          c.serviceType === 'website_subscription' &&
          c.serviceCode.trim().toLowerCase() === 'website_lite' &&
          c.isActive
      );
      if (liteEntry && liteEntry.priceBdt > 0) {
        setWebsiteSubscriptionPlan((prev) => ({
          ...prev,
          priceMonthly: liteEntry.priceBdt,
        }));
      }
      return data;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to load active service pricing from database.';
      setPricingCatalogError(msg);
      setIsPricingCatalogLoaded(false);
      return null;
    } finally {
      setIsPricingCatalogLoading(false);
    }
  }, []);

  const refreshWebsiteLifecycleAuditLogs = useCallback(
    async (options?: { forceRefresh?: boolean }) => {
      const currentUser = userRef.current;
      const currentRole = roleRef.current;
      if (
        !isSupabaseConfigured ||
        !supabase ||
        !currentUser?.id ||
        currentRole !== 'admin' ||
        currentUser.role !== 'admin'
      ) {
        return;
      }
      if (
        !options?.forceRefresh &&
        getCooldownRemainingSec('supabase:rest:website_lifecycle_audit_logs') > 0
      ) {
        return;
      }
      const now = Date.now();
      if (!options?.forceRefresh && now - lastAuditLogsFetchAtRef.current < 3000) {
        return;
      }
      lastAuditLogsFetchAtRef.current = now;
      const { data, error } = await fetchWebsiteLifecycleAuditLogsFromDb(100);
      if (!error && data) {
        setWebsiteLifecycleAuditLogs(data);
      }
    },
    []
  );

  const refreshPendingStorageCleanups = useCallback(
    async (options?: { forceRefresh?: boolean }) => {
      const currentUser = userRef.current;
      const currentRole = roleRef.current;
      if (
        !isSupabaseConfigured ||
        !supabase ||
        !currentUser?.id ||
        currentRole !== 'admin' ||
        currentUser.role !== 'admin'
      ) {
        setPendingStorageCleanups([]);
        return;
      }
      if (
        !options?.forceRefresh &&
        getCooldownRemainingSec('api:admin-action:read') > 0
      ) {
        return;
      }
      const now = Date.now();
      if (!options?.forceRefresh && now - lastCleanupsFetchAtRef.current < 3000) {
        return;
      }
      lastCleanupsFetchAtRef.current = now;
      const { data, error } = await fetchPendingWebsiteStorageCleanupsFromDb({
        forceRefresh: options?.forceRefresh,
      });
      if (!error && Array.isArray(data)) {
        setPendingStorageCleanups(data);
      }
    },
    []
  );

  useEffect(() => {
    if (isSupabaseConfigured && user?.id && role === 'admin' && user.role === 'admin') {
      void refreshWebsiteLifecycleAuditLogs();
      void refreshPendingStorageCleanups();
    } else if (isSupabaseConfigured) {
      setWebsiteLifecycleAuditLogs([]);
      setPendingStorageCleanups([]);
    }
  }, [user?.id, user?.role, role, refreshWebsiteLifecycleAuditLogs, refreshPendingStorageCleanups]);

  const renewSubscribedWebsite = useCallback(
    async (id: string, reason?: string): Promise<{ success: boolean; message: string }> => {
      const site = subscribedWebsitesRef.current.find((w) => w.id === id);
      if (!site) return { success: false, message: 'Website not found' };

      if (site.paymentStatus !== 'paid') {
        const msg = 'Cannot renew an unpaid website. Verify and approve a payment submission first.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }

      const cleanReason = (reason || '').trim();
      if (!cleanReason) {
        const msg = 'An explicit administrative reason is required to renew a website.';
        showToast(msg, 'warning');
        return { success: false, message: msg };
      }

      if (isSupabaseConfigured) {
        const serverCheck = await verifyServerAdminSession();
        if (
          serverCheck.status !== 'authorized' ||
          !serverCheck.admin ||
          !isAuthorizedAdminEmail(serverCheck.admin.email)
        ) {
          const msg =
            serverCheck.message ||
            'Unauthorized: Verified platform administrator role with TOTP MFA is required to renew subscriptions.';
          showToast(msg, 'error');
          return { success: false, message: msg };
        }
        const res = await adminUpdateWebsiteLifecycleInDb(id, 'renew', cleanReason);
        if (!res.success) {
          showToast(res.message || 'Failed to renew website subscription', 'error');
          return { success: false, message: res.message || 'Failed to renew website subscription' };
        }
        await Promise.all([
          refreshSubscribedWebsites({ forceRefresh: true }),
          refreshWebsiteLifecycleAuditLogs({ forceRefresh: true }),
        ]);
        const msg = res.message || 'Subscription renewed for 30 days.';
        showToast(msg, 'success');
        return { success: true, message: msg };
      }

      const nextDate = new Date();
      nextDate.setDate(nextDate.getDate() + 30);
      const formattedNext = nextDate.toISOString().split('T')[0];

      await updateSubscribedWebsite(id, {
        subscriptionStatus: 'active',
        nextBillingDate: formattedNext,
        gracePeriodEndsAt: undefined,
        notes: cleanReason,
      });
      setWebsiteLifecycleAuditLogs((prev) => [
        {
          id: `audit-${Date.now()}`,
          websiteId: id,
          adminId: userRef.current?.id || 'admin',
          action: 'renew',
          reason: cleanReason,
          previousStatus: site.subscriptionStatus,
          newStatus: 'active',
          previousDeploymentStatus: site.deploymentStatus,
          newDeploymentStatus: site.deploymentStatus,
          paymentStatusSnapshot: site.paymentStatus,
          previousPeriodEnd: site.nextBillingDate,
          newPeriodEnd: formattedNext,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      const msg = `Subscription renewed for 30 days until ${formattedNext}`;
      showToast(msg, 'success');
      return { success: true, message: msg };
    },
    [refreshSubscribedWebsites, refreshWebsiteLifecycleAuditLogs, showToast, updateSubscribedWebsite]
  );

  const suspendSubscribedWebsite = useCallback(
    async (id: string, reason?: string): Promise<{ success: boolean; message: string }> => {
      const site = subscribedWebsitesRef.current.find((w) => w.id === id);
      const cleanReason = (reason || '').trim();
      if (!cleanReason) {
        const msg = 'An explicit administrative reason is required to suspend a website.';
        showToast(msg, 'warning');
        return { success: false, message: msg };
      }

      if (isSupabaseConfigured) {
        const serverCheck = await verifyServerAdminSession();
        if (
          serverCheck.status !== 'authorized' ||
          !serverCheck.admin ||
          !isAuthorizedAdminEmail(serverCheck.admin.email)
        ) {
          const msg =
            serverCheck.message ||
            'Unauthorized: Verified platform administrator role with TOTP MFA is required to suspend websites.';
          showToast(msg, 'error');
          return { success: false, message: msg };
        }
        const res = await adminUpdateWebsiteLifecycleInDb(id, 'suspend', cleanReason);
        if (!res.success) {
          showToast(res.message || 'Failed to suspend website', 'error');
          return { success: false, message: res.message || 'Failed to suspend website' };
        }
        await Promise.all([
          refreshSubscribedWebsites({ forceRefresh: true }),
          refreshWebsiteLifecycleAuditLogs({ forceRefresh: true }),
        ]);
        const msg = res.message || `Website has been suspended: ${cleanReason}`;
        showToast(msg, 'warning');
        return { success: true, message: msg };
      }

      await updateSubscribedWebsite(id, {
        subscriptionStatus: 'suspended',
        deploymentStatus: 'suspended',
        notes: cleanReason,
      });
      setWebsiteLifecycleAuditLogs((prev) => [
        {
          id: `audit-${Date.now()}`,
          websiteId: id,
          adminId: userRef.current?.id || 'admin',
          action: 'suspend',
          reason: cleanReason,
          previousStatus: site?.subscriptionStatus || null,
          newStatus: 'suspended',
          previousDeploymentStatus: site?.deploymentStatus || null,
          newDeploymentStatus: 'suspended',
          paymentStatusSnapshot: site?.paymentStatus || null,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      const msg = `Website has been suspended: ${cleanReason}`;
      showToast(msg, 'warning');
      return { success: true, message: msg };
    },
    [refreshSubscribedWebsites, refreshWebsiteLifecycleAuditLogs, showToast, updateSubscribedWebsite]
  );

  const reactivateSubscribedWebsite = useCallback(
    async (id: string, reason?: string): Promise<{ success: boolean; message: string }> => {
      const site = subscribedWebsitesRef.current.find((w) => w.id === id);
      if (site && site.paymentStatus !== 'paid') {
        const msg = 'Cannot reactivate an unpaid website. Verify and approve a payment submission first.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }

      const cleanReason = (reason || '').trim();
      if (!cleanReason) {
        const msg = 'An explicit administrative reason is required to reactivate a website.';
        showToast(msg, 'warning');
        return { success: false, message: msg };
      }

      if (isSupabaseConfigured) {
        const serverCheck = await verifyServerAdminSession();
        if (
          serverCheck.status !== 'authorized' ||
          !serverCheck.admin ||
          !isAuthorizedAdminEmail(serverCheck.admin.email)
        ) {
          const msg =
            serverCheck.message ||
            'Unauthorized: Verified platform administrator role with TOTP MFA is required to reactivate websites.';
          showToast(msg, 'error');
          return { success: false, message: msg };
        }
        const res = await adminUpdateWebsiteLifecycleInDb(id, 'reactivate', cleanReason);
        if (!res.success) {
          showToast(res.message || 'Failed to reactivate website', 'error');
          return { success: false, message: res.message || 'Failed to reactivate website' };
        }
        await Promise.all([
          refreshSubscribedWebsites({ forceRefresh: true }),
          refreshWebsiteLifecycleAuditLogs({ forceRefresh: true }),
        ]);
        const msg = res.message || 'Website has been reactivated and brought online';
        showToast(msg, 'success');
        return { success: true, message: msg };
      }

      await updateSubscribedWebsite(id, {
        subscriptionStatus: 'active',
        deploymentStatus: 'live',
        notes: cleanReason,
      });
      setWebsiteLifecycleAuditLogs((prev) => [
        {
          id: `audit-${Date.now()}`,
          websiteId: id,
          adminId: userRef.current?.id || 'admin',
          action: 'reactivate',
          reason: cleanReason,
          previousStatus: site?.subscriptionStatus || null,
          newStatus: 'active',
          previousDeploymentStatus: site?.deploymentStatus || null,
          newDeploymentStatus: 'live',
          paymentStatusSnapshot: site?.paymentStatus || null,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      const msg = 'Website has been reactivated and brought online';
      showToast(msg, 'success');
      return { success: true, message: msg };
    },
    [refreshSubscribedWebsites, refreshWebsiteLifecycleAuditLogs, showToast, updateSubscribedWebsite]
  );

  const retryWebsiteStorageCleanup = useCallback(
    async (websiteId: string): Promise<AdminStorageCleanupRetryResult> => {
      if (!isSupabaseConfigured) {
        if (roleRef.current !== 'admin') {
          const msg = 'Unauthorized: Only verified administrators can retry storage cleanup.';
          showToast(msg, 'error');
          return { success: false, message: msg };
        }
        const msg =
          'Supabase is not configured. Storage cleanup retry requires a live server connection.';
        showToast(msg, 'error');
        return {
          success: false,
          code: 'SUPABASE_NOT_CONFIGURED',
          message: msg,
        };
      }

      const serverCheck = await verifyServerAdminSession();
      if (
        serverCheck.status !== 'authorized' ||
        !serverCheck.admin ||
        !isAuthorizedAdminEmail(serverCheck.admin.email)
      ) {
        const msg =
          serverCheck.message ||
          'Unauthorized: Verified platform administrator role with TOTP MFA is required.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }

      const res = await adminRetryWebsiteStorageCleanupInDb(websiteId);
      await Promise.all([
        refreshPendingStorageCleanups({ forceRefresh: true }),
        refreshWebsiteLifecycleAuditLogs({ forceRefresh: true }),
      ]);

      if (!res.success) {
        const msg = res.message || res.error?.message || 'Storage cleanup retry failed.';
        showToast(msg, 'error');
        return {
          ...res,
          success: false,
          message: msg,
        };
      }

      const retryToastVariant = getRetryStorageCleanupToastVariant(res);
      if (retryToastVariant === 'warning') {
        showToast(
          res.storageCleanupWarning || res.message || 'Storage cleanup result could not be recorded.',
          'warning'
        );
      } else {
        showToast(res.message || 'Storage asset cleanup completed.', 'success');
      }
      return res;
    },
    [refreshPendingStorageCleanups, refreshWebsiteLifecycleAuditLogs, showToast]
  );

  const fetchAllWebsiteErasureJobs = useCallback(
    async (
      statusFilter: string = 'all',
      limit: number = 100,
      options?: { forceRefresh?: boolean }
    ): Promise<{
      jobs: ErasureJobSummary[];
      schemaAudit: ErasureSchemaAudit;
      storageBuckets?: import('../lib/websiteErasure').WebsiteErasureReport['storageBuckets'];
      statusCode?: number;
      retryAfterSec?: number;
      error: string | null;
    }> => {
      const emptyAudit: ErasureSchemaAudit = { uninventoriedTables: [], uninventoriedCount: 0 };
      if (!isSupabaseConfigured) {
        return { jobs: [], schemaAudit: emptyAudit, error: null };
      }
      const serverCheck = await verifyServerAdminSession();
      if (
        serverCheck.status !== 'authorized' ||
        !serverCheck.admin ||
        !isAuthorizedAdminEmail(serverCheck.admin.email)
      ) {
        return {
          jobs: [],
          schemaAudit: emptyAudit,
          error:
            serverCheck.message ||
            'Unauthorized: Verified platform administrator role with TOTP MFA is required.',
        };
      }
      const res = await fetchAllWebsiteErasureJobsFromDb(statusFilter, limit, options);
      return {
        jobs: res.jobs,
        schemaAudit: res.schemaAudit,
        storageBuckets: res.storageBuckets,
        statusCode: res.statusCode,
        retryAfterSec: res.retryAfterSec,
        error: res.error ? res.error.message : null,
      };
    },
    []
  );

  const fetchWebsiteErasureDiagnostics = useCallback(
    async (
      websiteId: string,
      options?: { forceRefresh?: boolean }
    ): Promise<ErasureJobDiagnosticsResult> => {
      const emptyAudit: ErasureSchemaAudit = { uninventoriedTables: [], uninventoriedCount: 0 };
      if (!isSupabaseConfigured) {
        return {
          success: false,
          code: 'SUPABASE_NOT_CONFIGURED',
          message: 'Supabase is not configured. Live database diagnostics are unavailable.',
          websiteId,
          job: null,
          objects: [],
          blockingReferences: [],
          schemaAudit: emptyAudit,
        };
      }
      const serverCheck = await verifyServerAdminSession();
      if (
        serverCheck.status !== 'authorized' ||
        !serverCheck.admin ||
        !isAuthorizedAdminEmail(serverCheck.admin.email)
      ) {
        return {
          success: false,
          code: 'FORBIDDEN_ADMIN_REQUIRED',
          message:
            serverCheck.message ||
            'Unauthorized: Verified platform administrator role with TOTP MFA is required.',
          websiteId,
          job: null,
          objects: [],
          blockingReferences: [],
          schemaAudit: emptyAudit,
        };
      }
      return fetchWebsiteErasureDiagnosticsFromDb(websiteId, options);
    },
    []
  );

  const reverifyWebsiteErasureJob = useCallback(
    async (
      websiteId: string,
      options?: { objectPaths?: string[]; reason?: string; autoRetryCleanup?: boolean }
    ): Promise<AdminErasureReverifyResult> => {
      if (!isSupabaseConfigured) {
        const msg = 'Supabase is not configured. Fresh verification requires a live connection.';
        showToast(msg, 'error');
        return {
          success: false,
          code: 'SUPABASE_NOT_CONFIGURED',
          message: msg,
          reverifiedPaths: [],
          stillBlocked: [],
        };
      }
      const serverCheck = await verifyServerAdminSession();
      if (
        serverCheck.status !== 'authorized' ||
        !serverCheck.admin ||
        !isAuthorizedAdminEmail(serverCheck.admin.email)
      ) {
        const msg =
          serverCheck.message ||
          'Unauthorized: Verified platform administrator role with TOTP MFA is required.';
        showToast(msg, 'error');
        return {
          success: false,
          code: 'FORBIDDEN_ADMIN_REQUIRED',
          message: msg,
          reverifiedPaths: [],
          stillBlocked: [],
        };
      }

      const res = await adminReverifyWebsiteErasureJobInDb(websiteId, options);
      await Promise.all([
        refreshPendingStorageCleanups({ forceRefresh: true }),
        refreshWebsiteLifecycleAuditLogs({ forceRefresh: true }),
      ]);

      if (!res.success) {
        showToast(res.message || 'Fresh verification request failed.', 'error');
        return res;
      }

      if (res.stillBlocked.length > 0 || res.manualReviewRequired || res.cleanupStatus === 'partial_failed') {
        showToast(
          res.storageCleanupWarning ||
            res.message ||
            `${res.stillBlocked.length} object(s) remain preserved pending reference clearance.`,
          'warning'
        );
      } else {
        showToast(res.message || 'Objects re-verified and erased cleanly.', 'success');
      }
      return res;
    },
    [refreshPendingStorageCleanups, refreshWebsiteLifecycleAuditLogs, showToast]
  );

  const adminDeleteSubscribedWebsite = useCallback(
    async (
      id: string,
      confirm?: { confirmSubdomain?: string; explicitConfirmed?: boolean; reason?: string }
    ): Promise<AdminWebsiteDeleteResult> => {
      if (isSupabaseConfigured) {
        const serverCheck = await verifyServerAdminSession();
        if (
          serverCheck.status !== 'authorized' ||
          !serverCheck.admin ||
          !isAuthorizedAdminEmail(serverCheck.admin.email)
        ) {
          const msg =
            serverCheck.message ||
            'Unauthorized: Verified platform administrator role with TOTP MFA is required to delete websites.';
          showToast(msg, 'error');
          return { success: false, message: msg };
        }
      } else if (roleRef.current !== 'admin') {
        const msg = 'Unauthorized: Only verified administrators can delete websites.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }

      if (inFlightWebsiteDeletionIdsRef.current.has(id)) {
        const msg = 'Permanent deletion for this website is already in progress.';
        return { success: false, message: msg };
      }

      const targetSite = subscribedWebsitesRef.current.find((w) => w.id === id);
      const effectiveConfirm = {
        confirmSubdomain: confirm?.confirmSubdomain || '',
        explicitConfirmed: confirm?.explicitConfirmed === true,
        ...(confirm?.reason ? { reason: confirm.reason } : {}),
      };

      inFlightWebsiteDeletionIdsRef.current.add(id);
      try {
        if (isSupabaseConfigured) {
          const res = await adminDeleteSubscribedWebsiteInDb(id, effectiveConfirm);
          if (!res.success) {
            const msg = res.message || res.error?.message || 'Failed to permanently delete website';
            showToast(msg, 'error');
            return {
              ...res,
              success: false,
              message: msg,
            };
          }

          const deletedStoreId = res.deletedStoreId || null;
          const hasServerDeletedProdList = Array.isArray(res.deletedProductIds);
          const deletedProdIdSet = new Set(
            hasServerDeletedProdList
              ? res.deletedProductIds!
              : productsRef.current
                  .filter(
                    (p) =>
                      (deletedStoreId !== null && p.storeId === deletedStoreId) ||
                      (p.websiteId === id && res.isSharedStore !== true && res.storePreserved !== true)
                  )
                  .map((p) => p.id)
          );
          const preservedSharedSet = new Set(
            Array.isArray(res.preservedSharedProductIds) ? res.preservedSharedProductIds : []
          );

          setSubscribedWebsites((prev) => prev.filter((w) => w.id !== id));

          if (deletedStoreId !== null) {
            setProducts((prev) =>
              prev.filter((p) => p.storeId !== deletedStoreId && !deletedProdIdSet.has(p.id))
            );
            setStores((prev) => prev.filter((s) => s.id !== deletedStoreId));
            setOrders((prev) => prev.filter((o) => o.storeId !== deletedStoreId));
            setCustomers((prev) => prev.filter((c) => c.storeId !== deletedStoreId));
            setInventoryLogs((prev) =>
              prev.filter((l) => l.storeId !== deletedStoreId && !deletedProdIdSet.has(l.productId))
            );
            if (activeStoreIdRef.current === deletedStoreId) {
              setTeamMembers([]);
              setActiveStoreIdState('');
            }
          } else {
            setProducts((prev) =>
              prev
                .filter((p) => !deletedProdIdSet.has(p.id))
                .map((p) =>
                  p.websiteId === id || preservedSharedSet.has(p.id)
                    ? { ...p, websiteId: undefined }
                    : p
                )
            );
            if (deletedProdIdSet.size > 0) {
              setInventoryLogs((prev) => prev.filter((l) => !deletedProdIdSet.has(l.productId)));
            }
          }

          purgeLocalWebsiteCaches(id, deletedStoreId);

          await Promise.all([
            refreshSubscribedWebsites({ forceRefresh: true }),
            refreshWebsiteLifecycleAuditLogs({ forceRefresh: true }),
            refreshPendingStorageCleanups({ forceRefresh: true }),
          ]);
          const baseOkMsg =
            res.message ||
            'Website and all exclusively associated store data were permanently deleted.';
          const recordingPrefix =
            res.storageCleanupRecordingFailed === true
              ? `Cleanup Executed — Result Not Recorded${
                  res.storageCleanupRecordingErrorCode
                    ? ` (${res.storageCleanupRecordingErrorCode})`
                    : ''
                }: `
              : '';
          const toastVariant = getDeleteWebsiteToastVariant(res);
          const outcomeLabel =
            res.finalErasureOutcome === 'COMPLETED' && toastVariant !== 'warning'
              ? 'COMPLETED'
              : 'MANUAL REVIEW REQUIRED';
          const okMsg = res.storageCleanupWarning
            ? `${outcomeLabel} — ${recordingPrefix}${baseOkMsg} Warning: ${res.storageCleanupWarning}`
            : res.storageCleanupRecordingFailed === true
            ? `${outcomeLabel} — ${recordingPrefix}${baseOkMsg} Storage cleanup result was not recorded in the database.`
            : `${outcomeLabel} — ${baseOkMsg}`;
          showToast(okMsg, toastVariant);
          return {
            ...res,
            success: true,
            message: okMsg,
          };
        }

        const offlineMsg =
          'Supabase is not configured. Permanent website deletion requires a live database connection and cannot succeed offline.';
        showToast(offlineMsg, 'error');
        return {
          success: false,
          code: 'SUPABASE_NOT_CONFIGURED',
          message: offlineMsg,
        };
      } finally {
        inFlightWebsiteDeletionIdsRef.current.delete(id);
      }
    },
    [refreshSubscribedWebsites, refreshWebsiteLifecycleAuditLogs, refreshPendingStorageCleanups, showToast]
  );

  const requestWebsiteContentUpdate = (websiteId: string, details: string) => {
    const site = subscribedWebsites.find((w) => w.id === idOrFallback(websiteId));
    if (!site) return;

    if (site.resourceUsage.monthlyUpdatesUsed >= site.resourceUsage.monthlyUpdatesLimit) {
      showToast(
        `Monthly update limit reached (${site.resourceUsage.monthlyUpdatesLimit} updates/month). Please contact support for additional updates.`,
        'error'
      );
      return;
    }

    const updatedUsage = {
      ...site.resourceUsage,
      monthlyUpdatesUsed: site.resourceUsage.monthlyUpdatesUsed + 1,
    };

    updateSubscribedWebsite(site.id, {
      resourceUsage: updatedUsage,
    });

    const notif: AppNotification = {
      id: `notif-${Date.now()}`,
      title: 'Content Update Requested',
      message: `Update request submitted for ${site.fullDomainUrl}: "${details.slice(0, 60)}..."`,
      type: 'system',
      read: false,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setNotifications((prev) => [notif, ...prev]);

    showToast('Content update request submitted to GoAMAAS engineering team.', 'success');
  };

  const idOrFallback = (id: string) => id;

  // Subscriptions & Billing
  const [currentPlan, setCurrentPlan] = useState<DashboardPlanId>(() =>
    isSupabaseConfigured ? 'starter' : 'pro'
  );
  const [trialDaysLeft, setTrialDaysLeft] = useState<number>(7);
  const [invoices, setInvoices] = useState<Invoice[]>(() =>
    isSupabaseConfigured ? [] : getStored('invoices', INITIAL_INVOICES)
  );
  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_invoices');
    } else {
      setStored('invoices', invoices);
    }
  }, [invoices]);

  // ==============================================================================
  // Independent 7-Day Free Trial System For Every Service
  // ==============================================================================
  const [serviceTrials, setServiceTrials] = useState<ServiceTrialRecord[]>(() => {
    return getStored('service_trials', []);
  });
  const [isTrialsLoading, setIsTrialsLoading] = useState<boolean>(false);

  useEffect(() => {
    setStored('service_trials', serviceTrials);
  }, [serviceTrials]);

  // ==============================================================================
  // Payment Gateways & Manual Verification System
  // ==============================================================================
  const UNCONFIGURED_GATEWAY_SKELETONS: PaymentGatewayConfig[] = [
    {
      id: 'bkash',
      displayName: 'bKash Personal (Send Money)',
      isEnabled: false,
      accountNumber: '',
      accountName: '',
      instructions: '',
    },
    {
      id: 'nagad',
      displayName: 'Nagad Personal (Send Money)',
      isEnabled: false,
      accountNumber: '',
      accountName: '',
      instructions: '',
    },
    {
      id: 'bank_transfer',
      displayName: 'Official Bank Transfer',
      isEnabled: false,
      bankName: '',
      accountName: '',
      accountNumber: '',
      branchName: '',
      routingNumber: '',
      instructions: '',
    },
    {
      id: 'whatsapp_support',
      displayName: 'Official WhatsApp Billing & Domain Support',
      isEnabled: false,
      accountNumber: '',
      instructions: '',
    },
  ];

  const DEMO_OFFLINE_GATEWAY_CONFIGS: PaymentGatewayConfig[] = [
    {
      id: 'bkash',
      displayName: 'bKash Personal (Send Money)',
      isEnabled: true,
      accountNumber: '01700000000',
      accountName: 'Demo Merchant Account',
      instructions: 'Offline demo mode: enter any sample TrxID to test manual verification.',
    },
    {
      id: 'nagad',
      displayName: 'Nagad Personal (Send Money)',
      isEnabled: true,
      accountNumber: NAGAD_PERSONAL_NUMBER,
      accountName: NAGAD_ACCOUNT_TYPE_EN,
      instructions: NAGAD_DEFAULT_ADMIN_INSTRUCTIONS,
    },
    {
      id: 'bank_transfer',
      displayName: 'Official Bank Transfer',
      isEnabled: true,
      bankName: 'Demo Commercial Bank',
      accountName: 'DEMO MERCHANT',
      accountNumber: '0000000000000',
      branchName: 'Main Branch',
      routingNumber: '000000000',
      instructions: 'Offline demo mode: enter a sample deposit slip reference to test manual verification.',
    },
    {
      id: 'whatsapp_support',
      displayName: 'Official WhatsApp Billing & Domain Support',
      isEnabled: false,
      accountNumber: '',
      instructions: 'Configure official WhatsApp billing support number in Admin Console.',
    },
  ];

  const [paymentGatewayConfigs, setPaymentGatewayConfigs] = useState<PaymentGatewayConfig[]>(() => {
    if (isSupabaseConfigured) {
      return UNCONFIGURED_GATEWAY_SKELETONS;
    }
    const stored = getStored('payment_gateway_configs', DEMO_OFFLINE_GATEWAY_CONFIGS);
    return stored.map((gw) => {
      if (gw.id === 'nagad' && !gw.isEnabled && !gw.accountNumber?.trim()) {
        return {
          ...gw,
          displayName: 'Nagad Personal (Send Money)',
          isEnabled: true,
          accountNumber: NAGAD_PERSONAL_NUMBER,
          accountName: NAGAD_ACCOUNT_TYPE_EN,
          instructions: NAGAD_DEFAULT_ADMIN_INSTRUCTIONS,
        };
      }
      return gw;
    });
  });
  const [isGatewaysLoading, setIsGatewaysLoading] = useState<boolean>(false);
  const latestGatewayConfigsRef = useRef<PaymentGatewayConfig[]>(paymentGatewayConfigs);
  const pendingGatewayUpdatesRef = useRef<Record<string, Partial<PaymentGatewayConfig>>>({});
  const gatewaySaveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    latestGatewayConfigsRef.current = paymentGatewayConfigs;
    if (!isSupabaseConfigured) {
      setStored('payment_gateway_configs', paymentGatewayConfigs);
    } else {
      localStorage.removeItem('goamaas_payment_gateway_configs');
    }
  }, [paymentGatewayConfigs]);

  const refreshPaymentGatewayConfigs = useCallback(async (): Promise<PaymentGatewayConfig[] | null> => {
    if (!isSupabaseConfigured || !supabase || !user?.id) return null;
    setIsGatewaysLoading(true);
    try {
      const { data, error } = await fetchPaymentGatewayConfigsFromDb();
      if (!error && data && data.length > 0) {
        const normalized = data.map((gw) =>
          gw.id === 'nagad' &&
          gw.accountNumber?.replace(/\s+/g, '') === NAGAD_PERSONAL_NUMBER &&
          !gw.accountName?.trim()
            ? { ...gw, accountName: NAGAD_ACCOUNT_TYPE_EN }
            : gw
        );
        setPaymentGatewayConfigs(normalized);
        latestGatewayConfigsRef.current = normalized;
        return normalized;
      }
      return null;
    } finally {
      setIsGatewaysLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (
      user?.id &&
      isSupabaseConfigured &&
      sessionScope !== 'customer' &&
      !isCustomerPortalSessionActive(user.id) &&
      !isOnStorefrontCustomerPath()
    ) {
      void refreshPaymentGatewayConfigs();
    }
  }, [user?.id, sessionScope, refreshPaymentGatewayConfigs]);

  useEffect(() => {
    return () => {
      Object.values(gatewaySaveTimersRef.current).forEach(clearTimeout);
    };
  }, []);

  const publishWebsite = async (websiteId: string): Promise<{ success: boolean; message: string }> => {
    const site = subscribedWebsites.find((s) => s.id === websiteId);
    if (!site) {
      showToast('Website not found.', 'error');
      return { success: false, message: 'Website not found' };
    }

    if (site.subscriptionStatus === 'suspended' || site.deploymentStatus === 'suspended') {
      const msg =
        'This website has been suspended by an administrator and cannot be republished until reactivated.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    if (site.subscriptionStatus === 'cancelled') {
      const msg = 'Cancelled website subscriptions cannot be republished.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    if (site.paymentStatus !== 'paid' && role !== 'admin') {
      const msg = 'Payment verification required before public publishing can be enabled.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    if (isSupabaseConfigured) {
      // Promote any staged draftConfig into top-level config with embedded __storefrontMeta
      // before calling publish_client_website so 20261018 Production publishes all staged edits & hero images.
      if (site.hasUnpublishedDraft && site.draftConfig && Object.keys(site.draftConfig).length > 0) {
        const promoteRes = await updateClientWebsiteInDb(
          websiteId,
          site.draftConfig as Record<string, any>,
          { saveAsDraftOnly: false, clearDraft: true }
        );
        if (!promoteRes.success && promoteRes.error) {
          showToast(promoteRes.error.message, 'error');
          return { success: false, message: promoteRes.error.message };
        }
      }

      const { success, message, error } = await publishClientWebsiteInDb(websiteId);
      if (!success && error) {
        showToast(message || error.message, 'error');
        return { success: false, message: message || error.message };
      }
      await refreshSubscribedWebsites();
    } else {
      setSubscribedWebsites((prev) =>
        prev.map((s) =>
          s.id === websiteId
            ? {
                ...s,
                ...(s.draftConfig || {}),
                hasUnpublishedDraft: false,
                draftConfig: undefined,
                deploymentStatus: 'live',
                subscriptionStatus: 'active',
              }
            : s
        )
      );
    }

    showToast(`Website published! Accessible at https://${site.fullDomainUrl}`, 'success');
    return { success: true, message: 'Website published successfully' };
  };

  const unpublishWebsite = async (websiteId: string): Promise<{ success: boolean; message: string }> => {
    if (isSupabaseConfigured) {
      const { success, message, error } = await unpublishClientWebsiteInDb(websiteId);
      if (!success && error) {
        showToast(message || error.message, 'error');
        return { success: false, message: message || error.message };
      }
      await refreshSubscribedWebsites();
    } else {
      setSubscribedWebsites((prev) =>
        prev.map((s) => (s.id === websiteId ? { ...s, deploymentStatus: 'suspended' } : s))
      );
    }
    showToast('Website unpublished. Public visitors will see the maintenance notice.', 'info');
    return { success: true, message: 'Website unpublished' };
  };

  const cancelWebsiteSubscription = async (websiteId: string): Promise<{ success: boolean; message: string }> => {
    if (isSupabaseConfigured) {
      const { success, message, error } = await cancelClientWebsiteSubscriptionInDb(websiteId);
      if (!success && error) {
        showToast(message || error.message, 'error');
        return { success: false, message: message || error.message };
      }
      await refreshSubscribedWebsites();
    } else {
      setSubscribedWebsites((prev) =>
        prev.map((s) => (s.id === websiteId ? { ...s, subscriptionStatus: 'cancelled', deploymentStatus: 'suspended' } : s))
      );
    }
    showToast('Website subscription cancelled and unpublished. Historical data preserved.', 'info');
    return { success: true, message: 'Website subscription cancelled' };
  };

  const resolvePublicWebsite = async (
    subdomain: string,
    options?: { customDomain?: string }
  ): Promise<{ site: SubscribedWebsite | null; notFound: boolean }> => {
    const clean = subdomain.toLowerCase().trim();
    const cleanDomain = options?.customDomain ? normalizeCustomDomainHost(options.customDomain) : '';

    // 1. Fetch from Supabase RPC / tenant resolver API first to ensure server-verified authorization and sanitized data projection
    if (isSupabaseConfigured) {
      const { data } = clean
        ? await fetchPublishedWebsiteBySubdomain(clean)
        : cleanDomain
        ? await fetchPublishedWebsiteByDomain(cleanDomain)
        : { data: null };
      if (data) {
        const mapped = mapResolvedPublicWebsitePayload(data);
        if (!isWebsiteTrulyLive(mapped)) {
          return { site: null, notFound: true };
        }
        return { site: mapped, notFound: false };
      }
      return { site: null, notFound: true };
    }

    // 2. Fallback to local state ONLY if Supabase is not configured (offline demo mode)
    const stripWww = (host: string) => host.replace(/^www\./, '');
    const local = clean
      ? subscribedWebsites.find((s) => s.subdomain.toLowerCase() === clean)
      : cleanDomain
      ? subscribedWebsites.find((s) => {
          const siteDomain = normalizeCustomDomainHost(s.customDomain);
          return Boolean(siteDomain) && stripWww(siteDomain) === stripWww(cleanDomain);
        })
      : undefined;
    if (local && isWebsiteTrulyLive(local)) {
      const localCategories =
        local.productCategories && local.productCategories.length > 0
          ? local.productCategories.filter((c) => !c.websiteId || c.websiteId === local.id)
          : productCategories.filter(
              (c) =>
                (!local.storeId || !c.storeId || c.storeId === local.storeId) &&
                (!c.websiteId || c.websiteId === local.id)
            );
      const activeLocalCategories = localCategories.filter((c) => c && c.isActive);
      const linkedLocalProducts = products.filter((p) => p.websiteId === local.id);
      const resolvedProducts =
        linkedLocalProducts.length > 0
          ? linkedLocalProducts
              .filter((p) => p.status === 'active' && p.isVisible !== false)
              .map((p, idx) => {
                const matchedCats = resolveAllProductCategoryMatches(p, activeLocalCategories);
                return buildWebsiteProductItemFromProduct(
                  p,
                  idx,
                  matchedCats.length > 0
                    ? matchedCats.map((c) => ({ id: c.id, name: c.name, slug: c.slug }))
                    : undefined
                );
              })
          : (local.servicesOrProducts || []).filter((item) => item.isVisible !== false);

      const linkedLocalPosts = blogPosts.filter((p) => p.websiteId === local.id);
      const resolvedLocalPosts =
        linkedLocalPosts.length > 0
          ? linkedLocalPosts.filter(
              (p) => String(p.status || '').trim().toLowerCase() === 'published'
            )
          : (local.blogPosts || []).filter(
              (p) => p && String(p.status || '').trim().toLowerCase() === 'published'
            );
      const resolvedLocalBlogConfig = resolveEffectiveStorefrontBlogConfig(
        [local.blogConfig],
        resolvedLocalPosts.length,
        `${local.businessName || 'Our'} Blog`
      );
      const sanitizedLocalCheckout = sanitizeCheckoutSettingsForPublic(local.checkoutSettings);

      return {
        site: {
          ...local,
          servicesOrProducts: resolvedProducts,
          blogConfig: resolvedLocalBlogConfig,
          blogPosts: resolvedLocalPosts,
          ...(sanitizedLocalCheckout ? { checkoutSettings: sanitizedLocalCheckout } : {}),
          hasUnpublishedDraft: false,
          draftConfig: undefined,
        },
        notFound: false,
      };
    }

    return { site: null, notFound: true };
  };

  const updatePaymentGatewayConfig = async (
    id: string,
    updates: Partial<PaymentGatewayConfig>
  ): Promise<boolean> => {
    if (isSupabaseConfigured) {
      const serverCheck = await verifyServerAdminSession();
      if (
        serverCheck.status !== 'authorized' ||
        !serverCheck.admin ||
        !isAuthorizedAdminEmail(serverCheck.admin.email)
      ) {
        showToast(
          serverCheck.message ||
            'Unauthorized: Verified platform administrator role with TOTP MFA is required to update payment gateway settings.',
          'error'
        );
        return false;
      }
    } else if (role !== 'admin') {
      showToast('Unauthorized: Only verified administrators can update payment gateway settings.', 'error');
      return false;
    }

    const knownGatewayId =
      id === 'bkash' || id === 'nagad' || id === 'bank_transfer' || id === 'whatsapp_support'
        ? id
        : null;
    if (!knownGatewayId) return false;

    const currentGateway = latestGatewayConfigsRef.current.find((c) => c.id === knownGatewayId);
    const mergedGateway = currentGateway ? { ...currentGateway, ...updates } : updates;
    if (
      mergedGateway.isEnabled &&
      knownGatewayId !== 'whatsapp_support' &&
      !(mergedGateway.accountNumber || '').trim()
    ) {
      showToast('Please enter a valid receiving account number before enabling this gateway.', 'warning');
      return false;
    }

    if (!isSupabaseConfigured) {
      setPaymentGatewayConfigs((prev) => {
        const next = prev.map((c) => (c.id === knownGatewayId ? { ...c, ...updates } : c));
        latestGatewayConfigsRef.current = next;
        return next;
      });
      showToast('Payment gateway configuration saved and verified.', 'success');
      return true;
    }

    if (gatewaySaveTimersRef.current[knownGatewayId]) {
      clearTimeout(gatewaySaveTimersRef.current[knownGatewayId]);
      delete gatewaySaveTimersRef.current[knownGatewayId];
    }

    const delta: Partial<PaymentGatewayConfig> = {
      ...(pendingGatewayUpdatesRef.current[knownGatewayId] || {}),
      ...updates,
    };
    delete pendingGatewayUpdatesRef.current[knownGatewayId];

    const res = await adminUpdatePaymentGatewayConfigInDb(knownGatewayId, delta);
    if (!res.success) {
      showToast(res.message || 'Failed to save payment gateway configuration', 'error');
      await refreshPaymentGatewayConfigs();
      return false;
    }

    // Verify saved state from database before marking gateway enabled/verified in UI
    const verifiedConfigs = await refreshPaymentGatewayConfigs();
    const verifiedGateway = verifiedConfigs?.find((c) => c.id === knownGatewayId);
    if (
      !verifiedGateway ||
      (typeof delta.isEnabled === 'boolean' && verifiedGateway.isEnabled !== delta.isEnabled) ||
      (verifiedGateway.isEnabled &&
        knownGatewayId !== 'whatsapp_support' &&
        !(verifiedGateway.accountNumber || '').trim())
    ) {
      showToast(
        'Gateway configuration could not be verified after saving. Please review and try again.',
        'error'
      );
      return false;
    }

    showToast('Payment gateway configuration saved and verified.', 'success');
    return true;
  };

  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>(() =>
    isSupabaseConfigured ? [] : getStored('payment_requests', [])
  );
  const [isPaymentsLoading, setIsPaymentsLoading] = useState<boolean>(false);
  const [paymentsLoadError, setPaymentsLoadError] = useState<string | null>(null);
  const isSubmittingPaymentRef = useRef<boolean>(false);
  const processingPaymentIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_payment_requests');
    } else {
      setStored('payment_requests', paymentRequests);
    }
  }, [paymentRequests]);

  const mapRawPaymentRow = (r: RawPaymentRequestRow): PaymentRequest => ({
    id: r.id,
    userId: r.user_id,
    storeId: r.store_id || undefined,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    customerEmail: r.customer_email,
    serviceType: r.service_type,
    serviceId: r.service_id,
    serviceName: r.service_name,
    planTier: r.plan_tier,
    amount: Number(r.amount),
    currency: r.currency || '৳',
    paymentMethod: r.payment_method,
    transactionId: r.transaction_id || undefined,
    senderNumber: r.sender_number || undefined,
    bankName: r.bank_name || undefined,
    bankAccountName: r.bank_account_name || undefined,
    bankReference: r.bank_reference || undefined,
    status: r.status,
    adminNotes: r.admin_notes || undefined,
    reviewedBy: r.reviewed_by || undefined,
    reviewedAt: r.reviewed_at || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

  const refreshPaymentRequests = useCallback(
    async (options?: { asAdmin?: boolean; forceRefresh?: boolean }) => {
      const currentUser = userRef.current;
      const currentRole = roleRef.current;
      if (!currentUser?.id || !isSupabaseConfigured) return;
      if (!options?.forceRefresh && getCooldownRemainingSec('supabase:rest:payment_requests') > 0) {
        return;
      }
      const now = Date.now();
      if (!options?.forceRefresh && now - lastPaymentsFetchAtRef.current < 3000) {
        return;
      }
      lastPaymentsFetchAtRef.current = now;
      setIsPaymentsLoading(true);
      try {
        const isOnAdminSurface =
          typeof window !== 'undefined' &&
          (window.location.pathname === '/admin' ||
            window.location.pathname.startsWith('/admin/'));
        const isAdminQueue =
          Boolean(options?.asAdmin) ||
          (currentRole === 'admin' && currentUser.role === 'admin') ||
          verifiedAdminUserIdRef.current === currentUser.id ||
          (isOnAdminSurface && isAuthorizedAdminEmail(currentUser.email));

        const { data, error } = await fetchUserPaymentRequests(
          isAdminQueue ? undefined : currentUser.id,
          { isAdminQueue }
        );
        if (error) {
          setPaymentsLoadError(error.message || 'Failed to load payment requests from Supabase.');
        } else if (data) {
          setPaymentsLoadError(null);
          setPaymentRequests(data.map(mapRawPaymentRow));
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Failed to sync payment requests from Supabase.';
        setPaymentsLoadError(msg);
        console.warn('Failed to sync payment requests from Supabase:', err);
      } finally {
        setIsPaymentsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (user?.id) {
      if (
        sessionScope === 'customer' ||
        isCustomerPortalSessionActive(user.id) ||
        isOnStorefrontCustomerPath()
      ) {
        return;
      }
      void refreshPaymentRequests();
    } else if (isSupabaseConfigured) {
      setPaymentRequests([]);
      setPaymentsLoadError(null);
    }
  }, [user?.id, role, sessionScope, refreshPaymentRequests]);

  // Keep client dashboard synchronized when a payment request is pending verification
  // or approved while website publishing is transitioning to live.
  const hasActiveVerificationSyncNeed = paymentRequests.some((r) => {
    if (!user?.id) return false;
    if (role !== 'admin' && r.userId !== user.id) return false;
    if (r.status === 'pending') return true;
    if (r.status === 'approved' && isWebsitePaymentService(r.serviceType)) {
      const site = subscribedWebsites.find((w) => w.id === r.serviceId);
      return Boolean(site && !isWebsiteTrulyLive(site) && site.subscriptionStatus !== 'suspended');
    }
    return false;
  });

  useEffect(() => {
    if (
      !isSupabaseConfigured ||
      !user?.id ||
      !hasActiveVerificationSyncNeed ||
      sessionScope === 'customer' ||
      isCustomerPortalSessionActive(user.id) ||
      isOnStorefrontCustomerPath()
    ) {
      return;
    }

    const syncNow = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshPaymentRequests();
      void refreshSubscribedWebsites();
    };

    const debouncedFocusVisibilitySync = createDebouncedFocusVisibilityHandler(syncNow, {
      minIntervalMs: 4000,
    });

    const intervalId = window.setInterval(syncNow, 15000);
    window.addEventListener('focus', debouncedFocusVisibilitySync);
    document.addEventListener('visibilitychange', debouncedFocusVisibilitySync);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', debouncedFocusVisibilitySync);
      document.removeEventListener('visibilitychange', debouncedFocusVisibilitySync);
    };
  }, [user?.id, sessionScope, hasActiveVerificationSyncNeed, refreshPaymentRequests, refreshSubscribedWebsites]);

  const submitPaymentRequest = async (params: {
    expectedUserId?: string;
    serviceType: 'website_subscription' | 'website_package' | 'dashboard_plan' | 'ai_automation';
    serviceId: string;
    serviceName: string;
    planTier: string;
    amount: number;
    paymentMethod: PaymentMethodType;
    transactionId?: string;
    senderNumber?: string;
    bankName?: string;
    bankAccountName?: string;
    bankReference?: string;
  }): Promise<{ success: boolean; message: string; request?: PaymentRequest }> => {
    if (isSubmittingPaymentRef.current) {
      const msg = 'A payment submission is already in progress. Please wait.';
      return { success: false, message: msg };
    }

    // Verify authenticated user & refresh Supabase JWT if needed before any DB/API check
    const expectedSubmitterId = params.expectedUserId || user?.id || '';
    let effectiveUserId = user?.id || '';
    let effectiveUserEmail = user?.email || '';
    let effectiveUserName = user?.name || 'Merchant';

    if (isSupabaseConfigured) {
      const authState = await ensureActiveSupabaseSession();
      if (!authState.user) {
        const msg =
          authState.error?.message ||
          'Your login session has expired. Please sign in again to submit a payment request.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }
      const ownershipCheck = validateClientWriteSessionOwnership({
        authUserId: authState.user.id,
        authUserEmail: authState.user.email,
        expectedUserId: expectedSubmitterId,
        actionLabel: 'payment submission',
      });
      if (!ownershipCheck.allowed) {
        const msg =
          ownershipCheck.message ||
          'Active session account changed. Please sign in with your client Google account and try again.';
        emitPaymentDiagnostic({
          stage: 'CLIENT_SESSION_MISMATCH_BLOCKED',
          httpStatus: 403,
          errorCode: ownershipCheck.code || 'SESSION_MISMATCH',
          operation: 'SUBMIT_PAYMENT_PRECHECK',
          table: 'payment_requests',
          requestId: null,
          projectRef: supabaseProjectRef,
          hasUserId: Boolean(authState.user.id),
          hasWebsiteId: Boolean(params.serviceId),
          originLayer: 'session_check',
        });
        showToast(msg, 'error');
        return { success: false, message: msg };
      }
      effectiveUserId = authState.user.id;
      effectiveUserEmail = authState.user.email || effectiveUserEmail;
    } else if (!effectiveUserId) {
      const msg = 'Please sign in to submit a payment request.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    if (params.serviceType === 'dashboard_plan') {
      const msg = 'The GoAMAAS Merchant Dashboard is 100% free permanently. No subscription payment is required.';
      showToast(msg, 'info');
      return { success: false, message: msg };
    }

    const cleanServiceId = (params.serviceId || '').trim();
    if (!cleanServiceId) {
      const msg = 'Missing target service ID for payment submission.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    const submittedAmount = Number(params.amount);
    if (!Number.isFinite(submittedAmount) || submittedAmount <= 0) {
      const msg = 'Invalid payment amount specified.';
      showToast(msg, 'error');
      return { success: false, message: msg };
    }

    let resolvedServiceId = cleanServiceId;
    let resolvedPlanTier = (params.planTier || '').trim();

    if (params.serviceType === 'ai_automation') {
      resolvedServiceId = cleanServiceId.toLowerCase();
    }

    const isWebsitePayment =
      params.serviceType === 'website_subscription' || params.serviceType === 'website_package';

    emitPaymentDiagnostic({
      stage: 'PAYMENT_SUBMIT_STARTED',
      httpStatus: null,
      errorCode: null,
      requestId: null,
      projectRef: supabaseProjectRef,
      hasUserId: Boolean(effectiveUserId),
      hasWebsiteId: isWebsitePayment && Boolean(cleanServiceId),
    });

    let targetWebsite: SubscribedWebsite | undefined;
    if (isWebsitePayment) {
      if (isSupabaseConfigured && !UUID_REGEX.test(cleanServiceId)) {
        const msg = 'Invalid website ID. Please save your website first before submitting payment.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }
      targetWebsite = subscribedWebsites.find((w) => w.id === cleanServiceId);
      if (isSupabaseConfigured) {
        // Always fetch or refresh exact website record from Supabase to prevent stale modal/wizard state
        const { data: fetchedWebsite } = await fetchSubscribedWebsiteByIdFromDb(cleanServiceId);
        if (fetchedWebsite) {
          targetWebsite = fetchedWebsite;
          setSubscribedWebsites((prev) => [
            fetchedWebsite,
            ...prev.filter((w) => w.id !== fetchedWebsite.id),
          ]);
        }
      }
      if (!targetWebsite) {
        const msg = 'Target website not found. Please save your website before submitting payment.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }
      if (targetWebsite.userId && targetWebsite.userId !== effectiveUserId) {
        const msg = 'Unauthorized: You can only submit a payment request for your own website.';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }
      if (
        (!user?.name || user.name === 'Merchant') &&
        targetWebsite.ownerName &&
        targetWebsite.ownerName.trim()
      ) {
        effectiveUserName = targetWebsite.ownerName.trim();
      }
      if (!effectiveUserEmail && targetWebsite.email && targetWebsite.email.trim()) {
        effectiveUserEmail = targetWebsite.email.trim();
      }
    }

    // Enforce enabled payment gateway configuration across all payment methods
    const gatewayIdMap: Record<PaymentMethodType, string> = {
      bKash: 'bkash',
      Nagad: 'nagad',
      'Bank Transfer': 'bank_transfer',
    };
    const targetGatewayId = gatewayIdMap[params.paymentMethod];
    let targetGateway = latestGatewayConfigsRef.current.find((c) => c.id === targetGatewayId);
    if (
      (!targetGateway || !targetGateway.isEnabled || !(targetGateway.accountNumber || '').trim()) &&
      isSupabaseConfigured
    ) {
      const refreshedGateways = await refreshPaymentGatewayConfigs();
      const sourceGateways = refreshedGateways || latestGatewayConfigsRef.current;
      targetGateway = sourceGateways.find((c) => c.id === targetGatewayId);
    }
    if (!targetGateway || !targetGateway.isEnabled || !(targetGateway.accountNumber || '').trim()) {
      const msg = `${params.paymentMethod} payment is currently disabled or unavailable. Please choose an active payment method.`;
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    // Validate required payment fields (method, Transaction ID, sender phone, amount, target service)
    const inputCheck = validateManualPaymentSubmissionInput({
      paymentMethod: params.paymentMethod,
      transactionId: params.transactionId,
      bankReference: params.bankReference,
      senderNumber: params.senderNumber,
      amount: submittedAmount,
      serviceId: resolvedServiceId,
    });
    if (!inputCheck.valid) {
      const msg = inputCheck.error || 'Please complete all required payment verification fields.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    const canonicalTrx = inputCheck.normalizedReference;
    const canonicalSender = inputCheck.normalizedSender;

    // Prevent duplicate pending requests for the same service before network submission
    const hasDuplicatePendingService = paymentRequests.some((r) => {
      if (
        r.userId !== effectiveUserId ||
        r.serviceType !== params.serviceType ||
        r.status !== 'pending'
      ) {
        return false;
      }
      return r.serviceId.trim() === resolvedServiceId;
    });
    if (hasDuplicatePendingService) {
      const msg = 'A payment request for this service is already pending admin verification.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    if (hasDuplicateActiveTransactionReference(paymentRequests, canonicalTrx)) {
      const msg = `Transaction ID "${canonicalTrx}" has already been submitted and is pending or approved.`;
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    // Resolve storeId safely to avoid invalid UUID or foreign-key errors
    const candidateStoreId = isWebsitePayment
      ? targetWebsite?.storeId || activeStoreId
      : activeStoreId;
    const resolvedStoreId =
      candidateStoreId &&
      UUID_REGEX.test(candidateStoreId) &&
      (stores.some((s) => s.id === candidateStoreId) ||
        Boolean(isWebsitePayment && targetWebsite?.storeId === candidateStoreId))
        ? candidateStoreId
        : undefined;

    isSubmittingPaymentRef.current = true;
    try {
      let activeCatalog: ServicePricingCatalogEntry[] | undefined = undefined;
      let serverVerifiedAmount: number | null = null;

      if (isSupabaseConfigured) {
        // 1. Verify active pricing & exact target service via serverless /api/verify-pricing first
        const serverPricing = await verifyServicePricingViaServer({
          serviceType: params.serviceType,
          serviceId: resolvedServiceId,
          serviceName: params.serviceName,
          planTier: resolvedPlanTier,
        });

        if (serverPricing) {
          if (serverPricing.ok && serverPricing.resolvedPrice) {
            if (Array.isArray(serverPricing.catalog) && serverPricing.catalog.length > 0) {
              activeCatalog = serverPricing.catalog;
              setServicePricingCatalog(serverPricing.catalog);
              setIsPricingCatalogLoaded(true);
              setPricingCatalogError(null);
            }
            if (params.serviceType === 'ai_automation') {
              const monthlyAmt = Number(serverPricing.resolvedPrice.monthlyAmount || serverPricing.resolvedPrice.amount);
              const setupAmt = Number(serverPricing.resolvedPrice.setupAmount || monthlyAmt);
              if (submittedAmount !== monthlyAmt && submittedAmount !== setupAmt) {
                const msg = `Payment amount (৳${submittedAmount}) does not match the active automation package price (৳${monthlyAmt}).`;
                showToast(msg, 'error');
                return { success: false, message: msg };
              }
              serverVerifiedAmount = submittedAmount;
            } else {
              const verifiedAmt = Number(serverPricing.resolvedPrice.amount);
              if (submittedAmount !== verifiedAmt) {
                const msg = `Payment amount (৳${submittedAmount}) does not match the authoritative service price (৳${verifiedAmt}).`;
                showToast(msg, 'error');
                return { success: false, message: msg };
              }
              serverVerifiedAmount = verifiedAmt;
            }
            if (serverPricing.resolvedPrice.planTierLabel) {
              resolvedPlanTier = serverPricing.resolvedPrice.planTierLabel;
            }
          } else if (
            serverPricing.status === 400 ||
            serverPricing.status === 401 ||
            serverPricing.status === 403 ||
            serverPricing.status === 404 ||
            serverPricing.status === 422
          ) {
            const msg =
              serverPricing.error ||
              'Unable to verify payment eligibility for the selected service.';
            showToast(msg, 'error');
            return { success: false, message: msg };
          }
        }

        // 2. If serverless /api/verify-pricing is not mounted (e.g. local Vite dev) or returned 5xx,
        // verify directly against Supabase with refreshed JWT and safe catalog fallback
        if (serverVerifiedAmount === null) {
          const catalogRes = await fetchServicePricingCatalogFromDb();
          if (catalogRes.error || !catalogRes.data) {
            const msg =
              catalogRes.error?.message ||
              'Unable to verify active service pricing. Please check your connection or sign in again.';
            setPricingCatalogError(msg);
            showToast(msg, 'error');
            return { success: false, message: msg };
          }
          activeCatalog = catalogRes.data;
          setServicePricingCatalog(catalogRes.data);
          setIsPricingCatalogLoaded(true);
          setPricingCatalogError(null);
        }
      }

      let authoritativeAmount: number | null = serverVerifiedAmount;

      if (authoritativeAmount === null) {
        if (params.serviceType === 'ai_automation') {
          const monthlyExpected = resolveAuthoritativeServicePrice({
            serviceType: 'ai_automation',
            serviceId: resolvedServiceId,
            includeSetupFee: false,
            catalog: activeCatalog,
            requireCatalog: isSupabaseConfigured,
          });
          const setupExpected = resolveAuthoritativeServicePrice({
            serviceType: 'ai_automation',
            serviceId: resolvedServiceId,
            includeSetupFee: true,
            catalog: activeCatalog,
            requireCatalog: isSupabaseConfigured,
          });
          if (monthlyExpected === null || monthlyExpected <= 0) {
            const msg = 'The selected automation package is currently unavailable or inactive.';
            showToast(msg, 'error');
            return { success: false, message: msg };
          }
          if (submittedAmount !== monthlyExpected && submittedAmount !== setupExpected) {
            const msg = `Payment amount (৳${submittedAmount}) does not match the active automation package price (৳${monthlyExpected}).`;
            showToast(msg, 'error');
            return { success: false, message: msg };
          }
          if (isSupabaseConfigured && activeCatalog) {
            const autoEntry = activeCatalog.find(
              (entry) =>
                entry.serviceType === 'ai_automation' &&
                entry.serviceCode.trim().toLowerCase() === resolvedServiceId &&
                entry.isActive
            );
            if (autoEntry?.planTierLabel) {
              resolvedPlanTier = resolvedPlanTier || autoEntry.planTierLabel;
            }
          }
          authoritativeAmount = submittedAmount;
        } else {
          const expectedWebsiteAmount = resolveAuthoritativeServicePrice({
            serviceType: params.serviceType,
            serviceId: resolvedServiceId,
            serviceName: params.serviceName,
            planTier: resolvedPlanTier,
            websiteMonthlyFee: targetWebsite?.monthlyFee,
            catalog: activeCatalog,
            requireCatalog: isSupabaseConfigured,
          });
          if (
            expectedWebsiteAmount === null ||
            !Number.isFinite(expectedWebsiteAmount) ||
            expectedWebsiteAmount <= 0
          ) {
            const msg = 'The selected website plan or package is currently unavailable or inactive.';
            showToast(msg, 'error');
            return { success: false, message: msg };
          }
          if (submittedAmount !== expectedWebsiteAmount) {
            const msg = `Payment amount (৳${submittedAmount}) does not match the authoritative service price (৳${expectedWebsiteAmount}).`;
            showToast(msg, 'error');
            return { success: false, message: msg };
          }
          if (
            params.serviceType === 'website_subscription' &&
            isSupabaseConfigured &&
            activeCatalog
          ) {
            const liteEntry = activeCatalog.find(
              (entry) =>
                entry.serviceType === 'website_subscription' &&
                entry.serviceCode.trim().toLowerCase() === 'website_lite' &&
                entry.isActive
            );
            if (liteEntry?.planTierLabel) {
              resolvedPlanTier = liteEntry.planTierLabel;
            }
          }
          authoritativeAmount = expectedWebsiteAmount;
        }
      }

      emitPaymentDiagnostic({
        stage: 'PRICING_VERIFICATION_SUCCEEDED',
        httpStatus: 200,
        errorCode: null,
        requestId: null,
        projectRef: supabaseProjectRef,
        hasUserId: Boolean(effectiveUserId),
        hasWebsiteId: isWebsitePayment && Boolean(resolvedServiceId),
        source:
          serverVerifiedAmount !== null
            ? 'server_api'
            : isSupabaseConfigured
              ? 'supabase_fallback'
              : 'local',
      });

      const submitCustomerPhone =
        canonicalSender ||
        targetWebsite?.phone ||
        targetWebsite?.whatsappNumber ||
        activeStore?.phone ||
        onboarding.phone ||
        'Not provided';
      const canonicalBankRef =
        params.paymentMethod === 'Bank Transfer'
          ? canonicalTrx
          : (params.bankReference || '').trim().toUpperCase() || undefined;

      const { expectedUserId: _ignoredExpectedUserId, ...submitRest } = params;

      if (isSupabaseConfigured) {
        const { data, error } = await createPaymentRequestInDb({
          userId: effectiveUserId,
          expectedUserId: expectedSubmitterId || effectiveUserId,
          storeId: resolvedStoreId,
          customerName: effectiveUserName,
          customerPhone: submitCustomerPhone,
          customerEmail: effectiveUserEmail,
          ...submitRest,
          transactionId: canonicalTrx,
          senderNumber: canonicalSender,
          bankReference: canonicalBankRef,
          serviceId: resolvedServiceId,
          planTier: resolvedPlanTier,
          amount: authoritativeAmount,
        });

        if (error || !data || !UUID_REGEX.test(String(data.id || '')) || data.status !== 'pending') {
          const errorMsg =
            error?.message ||
            'Failed to confirm payment request creation in database. Please try again.';
          showToast(errorMsg, 'error');
          return { success: false, message: errorMsg };
        }

        const newReq = mapRawPaymentRow(data);
        setPaymentRequests((prev) => [newReq, ...prev.filter((r) => r.id !== newReq.id)]);
        showToast('Payment submitted and awaiting manual admin verification.', 'success');
        return { success: true, message: 'Payment submitted and awaiting admin verification.', request: newReq };
      }

      // Local state fallback (only when Supabase credentials are completely unconfigured)
      const now = new Date().toISOString();
      const fallbackReq: PaymentRequest = {
        id: `req-${Date.now()}`,
        userId: effectiveUserId,
        storeId: resolvedStoreId || activeStoreId || undefined,
        customerName: effectiveUserName,
        customerPhone: submitCustomerPhone,
        customerEmail: effectiveUserEmail,
        ...submitRest,
        transactionId: canonicalTrx,
        senderNumber: canonicalSender,
        bankReference: canonicalBankRef,
        serviceId: resolvedServiceId,
        planTier: resolvedPlanTier,
        amount: authoritativeAmount,
        status: 'pending',
        currency: '৳',
        createdAt: now,
        updatedAt: now,
      };
      setPaymentRequests((prev) => [fallbackReq, ...prev]);
      showToast('Payment submission received! Pending manual admin verification.', 'success');
      return { success: true, message: 'Payment submitted successfully', request: fallbackReq };
    } finally {
      isSubmittingPaymentRef.current = false;
    }
  };

  const runAdminPaymentWorkflow = async (
    requestId: string,
    mode: 'approve_and_publish' | 'retry_publish',
    notes?: string
  ): Promise<ApproveAndPublishResult> => {
    const cleanId = (requestId || '').trim();
    let effectiveAdminUserId = user?.id;
    let isCallerVerifiedAdmin = false;

    if (isSupabaseConfigured) {
      const serverCheck = await verifyServerAdminSession();
      if (
        serverCheck.status === 'authorized' &&
        serverCheck.admin &&
        isAuthorizedAdminEmail(serverCheck.admin.email)
      ) {
        isCallerVerifiedAdmin = true;
        effectiveAdminUserId = serverCheck.admin.id;
        if (user?.id !== serverCheck.admin.id || user?.role !== 'admin') {
          setAuthenticatedUser({
            id: serverCheck.admin.id,
            name: serverCheck.admin.name,
            email: AUTHORIZED_ADMIN_EMAIL,
            role: 'admin',
            storeId: '',
          });
        }
      } else {
        const failCode = serverCheck.status === 'mfa_required' ? 'MFA_REQUIRED' : 'FORBIDDEN';
        const failMsg =
          serverCheck.message ||
          'Unauthorized: Verified platform administrator role with TOTP MFA is required.';
        emitPaymentDiagnostic({
          stage: 'ADMIN_APPROVAL_FAILED',
          httpStatus: 403,
          errorCode: failCode,
          operation: mode,
          table: 'payment_requests',
          requestId: cleanId || null,
          projectRef: supabaseProjectRef,
          hasUserId: Boolean(serverCheck.admin?.id),
          hasWebsiteId: false,
          originLayer: 'session_check',
        });
        showToast(failMsg, 'error');
        return {
          success: false,
          paymentApproved: false,
          websitePublished: false,
          isWebsiteService: false,
          code: failCode,
          message: failMsg,
        };
      }
    } else {
      isCallerVerifiedAdmin = role === 'admin';
    }

    if (!isCallerVerifiedAdmin) {
      return {
        success: false,
        paymentApproved: false,
        websitePublished: false,
        isWebsiteService: false,
        code: 'FORBIDDEN',
        message: 'Unauthorized: Verified platform administrator role is required.',
      };
    }

    if (!cleanId) {
      return {
        success: false,
        paymentApproved: false,
        websitePublished: false,
        isWebsiteService: false,
        code: 'INVALID_REQUEST_ID',
        message: 'Invalid payment request ID.',
      };
    }

    if (processingPaymentIdsRef.current.has(cleanId)) {
      return {
        success: false,
        paymentApproved: false,
        websitePublished: false,
        isWebsiteService: false,
        code: 'IN_FLIGHT',
        message: 'This payment request is already being processed. Please wait.',
      };
    }

    processingPaymentIdsRef.current.add(cleanId);
    try {
      let targetRequest = paymentRequests.find((r) => r.id === cleanId) || null;
      if (isSupabaseConfigured) {
        const { data } = await fetchPaymentRequestByIdFromDb(cleanId);
        if (data) {
          targetRequest = mapRawPaymentRow(data);
        }
      }

      if (isSupabaseConfigured) {
        const callerMatchesOwner = Boolean(
          targetRequest?.userId &&
            effectiveAdminUserId &&
            targetRequest.userId.trim().toLowerCase() === effectiveAdminUserId.trim().toLowerCase()
        );

        emitPaymentDiagnostic({
          stage: 'ADMIN_APPROVAL_STARTED',
          httpStatus: null,
          errorCode: null,
          operation: mode,
          table: 'payment_requests',
          requestId: cleanId,
          projectRef: supabaseProjectRef,
          hasUserId: Boolean(effectiveAdminUserId),
          hasWebsiteId: Boolean(
            targetRequest &&
              isWebsitePaymentService(targetRequest.serviceType) &&
              targetRequest.serviceId
          ),
          callerMatchesRequestOwner: callerMatchesOwner,
        });

        const result = await executeApproveAndPublishWorkflow({
          mode,
          request: targetRequest,
          notes,
          callerRole: 'admin',
          callerUserId: effectiveAdminUserId,
          adapters: {
            requireUuidServiceId: true,
            approvePaymentRpc: (id, adminNotes) => adminApprovePaymentInDb(id, adminNotes),
            fetchPaymentRequestById: async (id) => {
              const { data } = await fetchPaymentRequestByIdFromDb(id);
              return data ? mapRawPaymentRow(data) : null;
            },
            fetchWebsiteById: async (websiteId) => {
              const { data } = await fetchSubscribedWebsiteByIdFromDb(websiteId);
              return data;
            },
            publishWebsiteRpc: (websiteId) => publishClientWebsiteInDb(websiteId),
          },
        });

        emitPaymentDiagnostic({
          stage: result.success ? 'ADMIN_APPROVAL_SUCCEEDED' : 'ADMIN_APPROVAL_FAILED',
          httpStatus: result.success ? 200 : 403,
          errorCode: result.success ? null : result.code || 'APPROVAL_FAILED',
          operation: mode,
          table: 'payment_requests',
          requestId: cleanId,
          projectRef: supabaseProjectRef,
          hasUserId: Boolean(effectiveAdminUserId),
          hasWebsiteId: Boolean(result.websiteId || (targetRequest && targetRequest.serviceId)),
          callerMatchesRequestOwner: callerMatchesOwner,
          originLayer: result.code === 'SELF_APPROVAL_FORBIDDEN' ? 'frontend_guard' : 'rpc',
        });

        await Promise.all([
          refreshPaymentRequests({ asAdmin: true }),
          refreshSubscribedWebsites(),
        ]);

        if (result.success) {
          showToast(result.message, result.suspendedHold ? 'warning' : 'success');
        } else if (result.partialFailure) {
          showToast(result.message, 'warning');
        } else {
          showToast(result.message, 'error');
        }
        return result;
      }

      // Offline / local fallback using the exact same workflow orchestrator
      let workingRequests = [...paymentRequests];
      let workingWebsites = [...subscribedWebsites];

      const result = await executeApproveAndPublishWorkflow({
        mode,
        request: targetRequest,
        notes,
        callerRole: role,
        callerUserId: user?.id,
        adapters: {
          requireUuidServiceId: false,
          approvePaymentRpc: async (id, adminNotes) => {
            const currentReq = workingRequests.find((r) => r.id === id);
            if (!currentReq) {
              return {
                success: false,
                code: 'NOT_FOUND',
                message: 'Payment request not found',
                error: new Error('Payment request not found'),
              };
            }
            if (currentReq.status !== 'pending') {
              return {
                success: false,
                code: 'ALREADY_SETTLED',
                message: `Payment request is already ${currentReq.status}`,
                error: new Error(`Payment request is already ${currentReq.status}`),
              };
            }
            if (isWebsitePaymentService(currentReq.serviceType)) {
              const targetId = (currentReq.serviceId || '').trim();
              const siteMatches = workingWebsites.filter((w) => w.id === targetId);
              if (siteMatches.length !== 1 || siteMatches[0].userId !== currentReq.userId) {
                return {
                  success: false,
                  code: 'TARGET_WEBSITE_INVALID',
                  message: 'Target website record is missing or ownership mismatched.',
                  error: new Error('Target website record is missing or ownership mismatched.'),
                };
              }
              const site = siteMatches[0];
              if (site.subscriptionStatus === 'cancelled') {
                return {
                  success: false,
                  code: 'WEBSITE_CANCELLED',
                  message: 'Cannot approve payment for a cancelled website subscription.',
                  error: new Error('Cannot approve payment for a cancelled website subscription.'),
                };
              }
              const nowMs = Date.now();
              const nowIso = new Date(nowMs).toISOString();
              const existingExpiryMs =
                site.paymentStatus === 'paid' ? getWebsiteSubscriptionExpiryMs(site) : null;
              const baseMs =
                existingExpiryMs !== null && existingExpiryMs > nowMs ? existingExpiryMs : nowMs;
              const nextPeriodMs = baseMs + THIRTY_DAYS_MS;
              const nextGraceMs = baseMs + 37 * 24 * 60 * 60 * 1000;
              const canAutoPublish =
                currentReq.serviceType === 'website_subscription' &&
                site.subscriptionStatus !== 'suspended' &&
                validateSubdomainFormat(site.subdomain).valid &&
                !workingWebsites.some(
                  (other) =>
                    other.id !== site.id &&
                    other.subdomain.toLowerCase() === site.subdomain.toLowerCase()
                );
              const promotedDraft = canAutoPublish && site.draftConfig ? site.draftConfig : {};

              workingWebsites = workingWebsites.map((w) =>
                w.id === targetId && w.userId === currentReq.userId
                  ? {
                      ...w,
                      ...promotedDraft,
                      hasUnpublishedDraft: canAutoPublish ? false : w.hasUnpublishedDraft,
                      draftConfig: canAutoPublish ? undefined : w.draftConfig,
                      subscriptionStatus:
                        w.subscriptionStatus === 'suspended' ? 'suspended' : 'active',
                      paymentStatus: 'paid',
                      deploymentStatus: canAutoPublish ? 'live' : w.deploymentStatus,
                      sslStatus: canAutoPublish ? 'active' : w.sslStatus,
                      subscribedAt: w.subscribedAt || nowIso,
                      currentPeriodEnd: new Date(nextPeriodMs).toISOString(),
                      nextBillingDate: new Date(nextPeriodMs).toISOString().split('T')[0],
                      gracePeriodEndsAt: new Date(nextGraceMs).toISOString(),
                    }
                  : w
              );
            }

            const nowIso = new Date().toISOString();
            workingRequests = workingRequests.map((r) =>
              r.id === id
                ? {
                    ...r,
                    status: 'approved',
                    adminNotes: (adminNotes || '').trim() || r.adminNotes,
                    reviewedBy: user?.id,
                    reviewedAt: nowIso,
                    updatedAt: nowIso,
                  }
                : r
            );

            return {
              success: true,
              code: 'APPROVED',
              message: 'Payment approved successfully.',
              requestId: id,
              error: null,
            };
          },
          fetchPaymentRequestById: async (id) => workingRequests.find((r) => r.id === id) || null,
          fetchWebsiteById: async (websiteId) =>
            workingWebsites.find((w) => w.id === websiteId) || null,
          publishWebsiteRpc: async (websiteId) => {
            const site = workingWebsites.find((w) => w.id === websiteId);
            if (!site) {
              return {
                success: false,
                message: 'Website record not found.',
                error: new Error('Website record not found.'),
              };
            }
            if (site.paymentStatus !== 'paid') {
              return {
                success: false,
                message: 'Verified payment approval required before publishing.',
                error: new Error('Verified payment approval required before publishing.'),
              };
            }
            if (
              site.subscriptionStatus !== 'active' ||
              isWebsiteSubscriptionExpired(site)
            ) {
              return {
                success: false,
                message: 'Cannot publish website while 30-day subscription is expired, inactive, or suspended.',
                error: new Error('Cannot publish website while 30-day subscription is expired, inactive, or suspended.'),
              };
            }
            const subValidation = validateSubdomainFormat(site.subdomain);
            if (!subValidation.valid) {
              return {
                success: false,
                message: subValidation.reason || 'Invalid subdomain format.',
                error: new Error(subValidation.reason || 'Invalid subdomain format.'),
              };
            }
            const collision = workingWebsites.some(
              (other) =>
                other.id !== site.id &&
                other.subdomain.toLowerCase() === subValidation.clean.toLowerCase()
            );
            if (collision) {
              return {
                success: false,
                message: 'Subdomain is already registered by another merchant.',
                error: new Error('Subdomain is already registered by another merchant.'),
              };
            }
            const promotedDraft = site.draftConfig || {};
            workingWebsites = workingWebsites.map((w) =>
              w.id === websiteId
                ? {
                    ...w,
                    ...promotedDraft,
                    hasUnpublishedDraft: false,
                    draftConfig: undefined,
                    deploymentStatus: 'live',
                    sslStatus: 'active',
                  }
                : w
            );
            return {
              success: true,
              message: `Website published at https://${site.fullDomainUrl}`,
              error: null,
            };
          },
        },
      });

      setPaymentRequests(workingRequests);
      setSubscribedWebsites(workingWebsites);

      if (result.success) {
        showToast(result.message, result.suspendedHold ? 'warning' : 'success');
      } else if (result.partialFailure) {
        showToast(result.message, 'warning');
      } else {
        showToast(result.message, 'error');
      }
      return result;
    } finally {
      processingPaymentIdsRef.current.delete(cleanId);
    }
  };

  const adminApproveAndPublishPayment = async (
    requestId: string,
    notes?: string
  ): Promise<ApproveAndPublishResult> => {
    return runAdminPaymentWorkflow(requestId, 'approve_and_publish', notes);
  };

  const adminRetryPublishForPayment = async (
    requestId: string
  ): Promise<ApproveAndPublishResult> => {
    return runAdminPaymentWorkflow(requestId, 'retry_publish');
  };

  const adminApprovePayment = async (
    requestId: string,
    notes?: string
  ): Promise<{ success: boolean; message: string }> => {
    const res = await runAdminPaymentWorkflow(requestId, 'approve_and_publish', notes);
    return { success: res.success, message: res.message };
  };

  const adminRejectPayment = async (
    requestId: string,
    reason: string
  ): Promise<{ success: boolean; message: string }> => {
    let isCallerVerifiedAdmin = false;
    if (isSupabaseConfigured) {
      const serverCheck = await verifyServerAdminSession();
      if (
        serverCheck.status === 'authorized' &&
        serverCheck.admin &&
        isAuthorizedAdminEmail(serverCheck.admin.email)
      ) {
        isCallerVerifiedAdmin = true;
        if (user?.id !== serverCheck.admin.id || user?.role !== 'admin') {
          setAuthenticatedUser({
            id: serverCheck.admin.id,
            name: serverCheck.admin.name,
            email: AUTHORIZED_ADMIN_EMAIL,
            role: 'admin',
            storeId: '',
          });
        }
      } else {
        const failMsg =
          serverCheck.message ||
          'Unauthorized: Verified platform administrator role with TOTP MFA is required.';
        showToast(failMsg, 'error');
        return { success: false, message: failMsg };
      }
    } else {
      isCallerVerifiedAdmin = role === 'admin';
    }
    if (!isCallerVerifiedAdmin) {
      return { success: false, message: 'Unauthorized. Admin role required.' };
    }

    const cleanId = (requestId || '').trim();
    const cleanReason = (reason || '').trim();
    if (!cleanReason) {
      const msg = 'Please enter a rejection reason so the merchant knows how to resolve it.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    if (processingPaymentIdsRef.current.has(cleanId)) {
      return { success: false, message: 'This payment request is already being processed.' };
    }

    processingPaymentIdsRef.current.add(cleanId);
    try {
      if (isSupabaseConfigured) {
        const { success, error } = await adminRejectPaymentInDb(cleanId, cleanReason);
        if (!success) {
          const msg = error?.message || 'Payment rejection failed';
          showToast(msg, 'error');
          return { success: false, message: msg };
        }
        await refreshPaymentRequests({ asAdmin: true });
        showToast('Payment rejected and reason recorded.', 'info');
        return { success: true, message: 'Payment rejected' };
      }

      const req = paymentRequests.find((r) => r.id === cleanId);
      if (!req) {
        const msg = 'Payment request not found';
        showToast(msg, 'error');
        return { success: false, message: msg };
      }

      if (req.status !== 'pending') {
        const msg = `Payment request is already ${req.status}`;
        showToast(msg, 'warning');
        return { success: false, message: msg };
      }

      const nowIso = new Date().toISOString();
      setPaymentRequests((prev) =>
        prev.map((r) => {
          if (r.id === cleanId) {
            return {
              ...r,
              status: 'rejected',
              adminNotes: cleanReason,
              reviewedBy: user?.id,
              reviewedAt: nowIso,
              updatedAt: nowIso,
            };
          }
          return r;
        })
      );

      showToast('Payment rejected and reason recorded.', 'info');
      return { success: true, message: 'Payment rejected' };
    } finally {
      processingPaymentIdsRef.current.delete(cleanId);
    }
  };

  // Synchronize trials with Supabase when authenticated user is present
  const refreshServiceTrials = async () => {
    if (!user?.id || !isSupabaseConfigured) return;
    setIsTrialsLoading(true);
    try {
      const { data, error } = await fetchUserServiceTrials(user.id);
      if (!error && data) {
        const mapped: ServiceTrialRecord[] = data.map((row: RawServiceTrialRow) => ({
          id: row.id,
          userId: row.user_id,
          storeId: row.store_id || undefined,
          serviceId: row.service_id,
          serviceName: row.service_name,
          serviceCategory: row.service_category,
          status: row.status,
          startedAt: row.started_at,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }));
        setServiceTrials(mapped);
      }
    } catch (err) {
      console.warn('Failed to sync service trials from remote database:', err);
    } finally {
      setIsTrialsLoading(false);
    }
  };

  useEffect(() => {
    if (
      user?.id &&
      sessionScope !== 'customer' &&
      !isCustomerPortalSessionActive(user.id) &&
      !isOnStorefrontCustomerPath()
    ) {
      refreshServiceTrials();
    }
  }, [user?.id, sessionScope]);

  // Evaluates real-time access status for any individual service module
  const getServiceAccess = (
    serviceId: string,
    serviceName: string,
    category: ServiceTrialCategory
  ): ServiceAccessStatus => {
    return evaluateServiceAccessState({
      serviceId,
      serviceName,
      category,
      role,
      userId: user?.id,
      paymentRequests,
      subscribedWebsites,
      serviceTrials,
    });
  };

  // Activates a dedicated 7-day free trial for a specific service
  const activateServiceTrial = async (
    serviceId: string,
    serviceName: string,
    category: ServiceTrialCategory
  ): Promise<{ success: boolean; message: string; trial?: ServiceTrialRecord }> => {
    const normalizedServiceId = (serviceId || '').trim().toLowerCase();
    if (category === 'dashboard' || category === 'landing_pages') {
      const msg = 'All core Merchant Dashboard features are 100% free permanently — no trial activation needed.';
      showToast(msg, 'info');
      return { success: true, message: msg };
    }
    if (
      category === 'website' ||
      normalizedServiceId === 'website_lite' ||
      normalizedServiceId === 'business_website_lite' ||
      normalizedServiceId === 'bespoke_web_dev'
    ) {
      const msg = 'Free trials are not available for Website Service. Paid verification is required.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    // Enforce authentication
    if (!user?.id) {
      const msg = 'Please sign in or register to activate your 7-day free trial.';
      showToast(msg, 'warning');
      return { success: false, message: msg };
    }

    // Client-side quick check
    const existing = serviceTrials.find((t) => t.serviceId === serviceId && t.userId === user.id);
    if (existing) {
      const msg = `You have already activated your 7-day free trial for ${serviceName}.`;
      showToast(msg, 'info');
      return { success: false, message: msg, trial: existing };
    }

    const validStoreId = activeStoreId && UUID_REGEX.test(activeStoreId) ? activeStoreId : undefined;

    // Server-side database activation in Supabase (never fall back to synthetic local trial on error)
    if (isSupabaseConfigured) {
      const { data, error, alreadyUsed } = await activateServiceTrialInDb({
        serviceId,
        serviceName,
        serviceCategory: category,
        userId: user.id,
        storeId: validStoreId,
      });

      if (alreadyUsed) {
        const msg = `You have already activated the 7-day free trial for ${serviceName}.`;
        showToast(msg, 'info');
        return { success: false, message: msg };
      }

      if (!error && data) {
        const newRecord: ServiceTrialRecord = {
          id: data.id,
          userId: data.user_id,
          storeId: data.store_id || undefined,
          serviceId: data.service_id,
          serviceName: data.service_name,
          serviceCategory: data.service_category,
          status: data.status,
          startedAt: data.started_at,
          expiresAt: data.expires_at,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
        };
        setServiceTrials((prev) => [newRecord, ...prev.filter((t) => t.serviceId !== serviceId)]);
        showToast(`7-Day Free Trial activated for ${serviceName}!`, 'success');
        return { success: true, message: 'Trial activated successfully', trial: newRecord };
      }

      const errMsg = error?.message || `Failed to activate 7-day free trial for ${serviceName}.`;
      showToast(errMsg, 'error');
      return { success: false, message: errMsg };
    }

    // Local state fallback ONLY when Supabase is not configured (offline demo mode)
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const fallbackRecord: ServiceTrialRecord = {
      id: `trial-${Date.now()}`,
      userId: user.id,
      storeId: validStoreId,
      serviceId,
      serviceName,
      serviceCategory: category,
      status: 'active',
      startedAt: now.toISOString(),
      expiresAt,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    setServiceTrials((prev) => [fallbackRecord, ...prev.filter((t) => t.serviceId !== serviceId)]);
    showToast(`7-Day Free Trial activated for ${serviceName}!`, 'success');
    return { success: true, message: 'Trial activated successfully', trial: fallbackRecord };
  };

  // Derive currentPlan and verified invoices from approved payment_requests in Supabase mode
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    if (!user?.id) {
      setCurrentPlan('starter');
      setInvoices([]);
      return;
    }

    const approvedDashboardReqs = paymentRequests
      .filter((r) => r.userId === user.id && r.status === 'approved' && r.serviceType === 'dashboard_plan')
      .sort((a, b) => new Date(b.reviewedAt || b.updatedAt || b.createdAt).getTime() - new Date(a.reviewedAt || a.updatedAt || a.createdAt).getTime());

    if (approvedDashboardReqs.length > 0) {
      const latestReq = approvedDashboardReqs[0];
      const resolvedPlan =
        normalizeDashboardPlanId(latestReq.serviceId) ||
        normalizeDashboardPlanId(latestReq.planTier) ||
        'starter';
      setCurrentPlan(resolvedPlan);
    } else {
      setCurrentPlan('starter');
    }

    const derivedInvoices: Invoice[] = paymentRequests
      .filter((r) =>
        role === 'admin'
          ? r.status === 'approved'
          : r.userId === user.id &&
            (r.status === 'approved' || r.status === 'pending' || r.status === 'rejected')
      )
      .map((r) => ({
        id: r.id,
        invoiceNumber: `INV-${r.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`,
        date: (r.reviewedAt || r.createdAt || new Date().toISOString()).split('T')[0],
        planName: `${r.serviceName} (${r.planTier})`,
        amount: r.amount,
        status: r.status === 'approved' ? 'Paid' : r.status === 'pending' ? 'Pending' : 'Failed',
      }));
    setInvoices(derivedInvoices);
  }, [paymentRequests, user?.id, role]);

  const updatePlan = (_newPlan: DashboardPlanId | Uppercase<DashboardPlanId>) => {
    showToast('All Merchant Dashboard features are 100% free permanently — no paid plan upgrade is required.', 'info');
  };

  const cancelSubscription = () => {
    showToast('Subscription set to cancel at end of current billing cycle.', 'info');
  };

  // Team (Multi-tenant store_members in Supabase mode)
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>(() =>
    isSupabaseConfigured ? [] : getStored('teamMembers', INITIAL_TEAM_MEMBERS)
  );
  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_teamMembers');
    } else {
      setStored('teamMembers', teamMembers);
    }
  }, [teamMembers]);

  const addTeamMember = (member: Omit<TeamMember, 'id' | 'joinedAt'>) => {
    if (isSupabaseConfigured && user?.id) {
      void (async () => {
        const storeResolution = await resolveMerchantStoreForAction(undefined, {
          allowAutoProvision: true,
        });
        const targetStoreId = storeResolution.storeId;
        if (!targetStoreId || !UUID_REGEX.test(targetStoreId)) {
          showToast(
            storeResolution.error ||
              'Unable to resolve your store workspace. Please retry workspace setup and try again.',
            storeResolution.status === 'loading' ? 'warning' : 'error'
          );
          return;
        }
        const { data, error } = await inviteStoreMemberInDb(targetStoreId, {
          name: member.name,
          email: member.email,
          role: member.role,
        });
        if (error || !data) {
          showToast(error?.message || 'Failed to invite team member', 'error');
          return;
        }
        setTeamMembers((prev) => [...prev.filter((m) => m.id !== data.id), data]);
        showToast(`Team invitation recorded for ${data.email}`, 'success');
      })();
      return;
    }

    const newMember: TeamMember = {
      ...member,
      id: `team-${Date.now()}`,
      joinedAt: new Date().toISOString().split('T')[0],
    };
    setTeamMembers((prev) => [...prev, newMember]);
    showToast(`Team invitation sent to ${member.email}`, 'success');
  };

  const removeTeamMember = (id: string) => {
    const prevSnapshot = teamMembers;
    setTeamMembers((prev) => prev.filter((m) => m.id !== id));

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(id)) {
      void (async () => {
        const { error } = await removeStoreMemberInDb(id, activeStore.id);
        if (error) {
          setTeamMembers(prevSnapshot);
          showToast(error.message || 'Failed to revoke team member access', 'error');
          return;
        }
        showToast('Team member access revoked', 'info');
      })();
      return;
    }

    showToast('Team member access revoked', 'info');
  };

  // Support Tickets (Multi-tenant support_tickets in Supabase mode)
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>(() =>
    isSupabaseConfigured ? [] : getStored('supportTickets', INITIAL_SUPPORT_TICKETS)
  );
  useEffect(() => {
    if (isSupabaseConfigured) {
      localStorage.removeItem('goamaas_supportTickets');
    } else {
      setStored('supportTickets', supportTickets);
    }
  }, [supportTickets]);

  const createSupportTicket = (
    subject: string,
    category: SupportTicket['category'],
    priority: SupportTicket['priority'],
    text: string
  ) => {
    const ticketNum = `AMAAS-${Date.now().toString().slice(-5)}-${Math.floor(10 + Math.random() * 90)}`;
    const initialMsg: SupportTicketMessage = {
      id: `msg-${Date.now()}`,
      sender: user?.name || (user?.email ? user.email.split('@')[0] : 'Store Merchant'),
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isStaff: role === 'admin',
    };

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(user.id)) {
      void (async () => {
        const { data, error } = await createSupportTicketInDb({
          userId: user.id,
          ticketNumber: ticketNum,
          subject,
          category,
          priority,
          messages: [initialMsg],
        });
        if (error || !data) {
          showToast(error?.message || 'Failed to submit support ticket', 'error');
          return;
        }
        setSupportTickets((prev) => [data, ...prev.filter((t) => t.id !== data.id)]);
        showToast(`Support ticket #${data.ticketNumber} created!`, 'success');
      })();
      return;
    }

    const today = new Date().toISOString().split('T')[0];
    const newTicket: SupportTicket = {
      id: `tkt-${Date.now()}`,
      ticketNumber: ticketNum,
      subject,
      category,
      priority,
      status: 'open',
      createdAt: today,
      updatedAt: today,
      messages: [initialMsg],
    };
    setSupportTickets((prev) => [newTicket, ...prev]);
    showToast(`Support ticket #${newTicket.ticketNumber} created!`, 'success');
  };

  const refreshSupportTickets = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase || !user?.id) return;
    const ticketsRes = await fetchSupportTicketsFromDb();
    if (!ticketsRes.error && ticketsRes.data) {
      setSupportTickets(ticketsRes.data);
    }
  }, [user?.id]);

  const submitPublicCustomerInquiry = async (
    input: PublicCustomerInquiryInput
  ): Promise<{ success: boolean; message: string; ticketNumber?: string; code?: string }> => {
    const validation = validatePublicCustomerInquiryInput(input);
    if (!validation.valid) {
      return {
        success: false,
        message: validation.error || 'Please review your inquiry details and try again.',
        code: 'INVALID_INPUT',
      };
    }

    if (isSupabaseConfigured) {
      const { data, error, code } = await submitPublicWebsiteInquiryInDb(input);
      if (error || !data) {
        return {
          success: false,
          message: error?.message || 'Unable to send your message right now.',
          code,
        };
      }

      if (user?.id) {
        const matchingSite = subscribedWebsites.find(
          (w) => w.subdomain.toLowerCase() === input.subdomain.trim().toLowerCase()
        );
        if (matchingSite) {
          void refreshSupportTickets();
        }
      }

      return {
        success: true,
        message: `Inquiry #${data.ticketNumber} received!`,
        ticketNumber: data.ticketNumber,
        code,
      };
    }

    // Offline local demo mode only (when Supabase is not configured)
    const cleanSub = input.subdomain.trim().toLowerCase();
    const targetSite = subscribedWebsites.find((w) => w.subdomain.toLowerCase() === cleanSub);
    if (!targetSite || !isWebsiteTrulyLive(targetSite)) {
      return {
        success: false,
        message: 'This website is not currently accepting inquiries.',
        code: 'WEBSITE_NOT_AVAILABLE',
      };
    }
    if (!targetSite.storeId) {
      return {
        success: false,
        message: 'This website is not linked to an active merchant store yet.',
        code: 'STORE_NOT_LINKED',
      };
    }

    const ticketNum = `INQ-${Date.now().toString().slice(-6)}`;
    const today = new Date().toISOString().split('T')[0];
    const demoTicket: SupportTicket = {
      id: `inq-${Date.now()}`,
      ticketNumber: ticketNum,
      subject:
        (input.subject || '').trim() ||
        (input.productName
          ? `Product Inquiry: ${input.productName}`
          : `Website Inquiry from ${input.customerName.trim()}`),
      category: 'Website Service',
      priority: 'medium',
      status: 'open',
      createdAt: today,
      updatedAt: today,
      messages: [
        {
          id: `msg-${Date.now()}`,
          sender: input.customerName.trim(),
          text: input.message.trim(),
          timestamp: new Date().toISOString(),
          isStaff: false,
          inquiryMeta: {
            source: 'public_website_inquiry',
            websiteId: targetSite.id,
            storeId: targetSite.storeId,
            subdomain: cleanSub,
            customerName: input.customerName.trim(),
            customerPhone: input.customerPhone?.trim() || undefined,
            customerEmail: input.customerEmail?.trim() || undefined,
            productName: input.productName?.trim() || undefined,
            productId: input.productId || undefined,
          },
        },
      ],
    };
    setSupportTickets((prev) => [demoTicket, ...prev]);

    return {
      success: true,
      message: `Inquiry #${ticketNum} received!`,
      ticketNumber: ticketNum,
      code: 'INQUIRY_CONFIRMED',
    };
  };

  const resolveSupportTicket = (
    ticketId: string,
    nextStatus: SupportTicket['status'] = 'resolved'
  ) => {
    const prevSnapshot = supportTickets;
    setSupportTickets((prev) =>
      prev.map((t) =>
        t.id === ticketId
          ? { ...t, status: nextStatus, updatedAt: new Date().toISOString().split('T')[0] }
          : t
      )
    );

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(ticketId)) {
      void (async () => {
        const { data, error } = await updateSupportTicketInDb(ticketId, { status: nextStatus });
        if (error || !data) {
          setSupportTickets(prevSnapshot);
          showToast(error?.message || 'Failed to update status', 'error');
          return;
        }
        setSupportTickets((prev) => prev.map((t) => (t.id === ticketId ? data : t)));
        showToast(nextStatus === 'resolved' ? 'Marked as resolved' : 'Re-opened inquiry', 'success');
      })();
      return;
    }

    showToast(nextStatus === 'resolved' ? 'Marked as resolved' : 'Re-opened inquiry', 'success');
  };

  const replySupportTicket = (ticketId: string, text: string) => {
    const target = supportTickets.find((t) => t.id === ticketId);
    if (!target) return;

    const newMsg: SupportTicketMessage = {
      id: `msg-${Date.now()}`,
      sender: user?.name || (user?.email ? user.email.split('@')[0] : 'Store Merchant'),
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isStaff: role === 'admin',
    };
    const nextMessages = [...target.messages, newMsg];
    const prevSnapshot = supportTickets;

    setSupportTickets((prev) =>
      prev.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              updatedAt: new Date().toISOString().split('T')[0],
              messages: nextMessages,
            }
          : t
      )
    );

    if (isSupabaseConfigured && user?.id && UUID_REGEX.test(ticketId)) {
      void (async () => {
        const { data, error } = await updateSupportTicketInDb(ticketId, { messages: nextMessages });
        if (error || !data) {
          setSupportTickets(prevSnapshot);
          showToast(error?.message || 'Failed to send ticket reply', 'error');
          return;
        }
        setSupportTickets((prev) => prev.map((t) => (t.id === ticketId ? data : t)));
        showToast('Reply dispatched to ticket', 'success');
      })();
      return;
    }

    showToast('Reply dispatched to ticket', 'success');
  };

  // Reset order detection refs cleanly on user switch / logout
  useEffect(() => {
    seenOrderIdsRef.current = new Set();
    initialOrdersHydratedRef.current = false;
  }, [user?.id]);

  const merchantStoreIdsKey = merchantStoreIds.join(',');

  // Synchronize store-scoped tables across ALL merchant stores & websites (products, orders, customers, inventory_movements, store_members)
  useEffect(() => {
    if (
      !isSupabaseConfigured ||
      !supabase ||
      !user?.id ||
      merchantStoreIds.length === 0 ||
      sessionScope === 'customer' ||
      isCustomerPortalSessionActive(user.id) ||
      isOnStorefrontCustomerPath()
    ) {
      return;
    }

    let cancelled = false;
    setIsOrdersLoading(true);
    (async () => {
      const storeIdsSnapshot = [...merchantStoreIds];
      const activeIdSnapshot = UUID_REGEX.test(activeStore.id)
        ? activeStore.id
        : storeIdsSnapshot[0];

      setIsCategoriesLoading(true);
      const [prodResults, catResults, ordRes, custRes, invRes, teamRes] = await Promise.all([
        Promise.all(storeIdsSnapshot.map((sid) => fetchStoreProductsFromDb(sid))),
        Promise.all(storeIdsSnapshot.map((sid) => fetchStoreProductCategoriesFromDb(sid))),
        fetchOrdersForStoresFromDb(storeIdsSnapshot),
        fetchCustomersForStoresFromDb(storeIdsSnapshot),
        fetchInventoryMovementsForStoresFromDb(storeIdsSnapshot),
        fetchStoreMembersFromDb(activeIdSnapshot),
      ]);
      if (cancelled) return;
      setIsOrdersLoading(false);
      setIsCategoriesLoading(false);

      const dbCats: ProductCategory[] = [];
      for (const cr of catResults) {
        if (!cr.error && cr.data) {
          dbCats.push(...cr.data);
        }
      }
      const mergedCategories = mergeCategoriesFromSources(
        dbCats,
        subscribedWebsitesRef.current,
        storeIdsSnapshot
      );
      productCategoriesRef.current = mergedCategories;
      setProductCategories(mergedCategories);

      const mergedProdMap = new Map<string, Product>();
      for (const pr of prodResults) {
        if (!pr.error && pr.data) {
          for (const p of pr.data) {
            if (!mergedProdMap.has(p.id)) mergedProdMap.set(p.id, p);
          }
        }
      }
      setProducts(
        mergeStoreProductsWithWebsites(
          Array.from(mergedProdMap.values()),
          subscribedWebsitesRef.current
        )
      );

      if (ordRes.error) {
        setOrdersLoadError(ordRes.error.message || 'Unable to load store orders.');
      } else if (ordRes.data) {
        setOrdersLoadError(null);
        applyIncomingOrdersAndDetectNew(ordRes.data, false);
      }
      if (!custRes.error && custRes.data) setCustomers(custRes.data);
      if (!invRes.error && invRes.data) setInventoryLogs(invRes.data);
      if (!teamRes.error && teamRes.data) setTeamMembers(teamRes.data);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, activeStore.id, merchantStoreIdsKey, sessionScope, applyIncomingOrdersAndDetectNew]);

  // Keep local product & category metadata merged whenever website catalog metadata refreshes
  useEffect(() => {
    if (!isSupabaseConfigured || subscribedWebsites.length === 0) return;
    setProducts((prev) =>
      prev.length > 0 ? mergeStoreProductsWithWebsites(prev, subscribedWebsites) : prev
    );
    setProductCategories((prev) =>
      mergeCategoriesFromSources(prev, subscribedWebsites, merchantStoreIds)
    );
  }, [subscribedWebsites, merchantStoreIds, mergeCategoriesFromSources]);

  // Multi-store Realtime order listener + resilient adaptive polling fallback + focus/visibility re-sync
  useEffect(() => {
    if (
      !isSupabaseConfigured ||
      !supabase ||
      !user?.id ||
      merchantStoreIds.length === 0 ||
      sessionScope === 'customer' ||
      isCustomerPortalSessionActive(user.id) ||
      isOnStorefrontCustomerPath()
    ) {
      setIsOrderRealtimeLive(false);
      return;
    }

    const sbClient = supabase;
    const storeIdSet = new Set(merchantStoreIds);
    const channels = merchantStoreIds.map((sid) => {
      const ch = sbClient
        .channel(`merchant-orders-${sid}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'orders',
            filter: `store_id=eq.${sid}`,
          },
          (payload) => {
            if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE' || payload.eventType === 'DELETE') {
              void refreshStoreOrders({ silent: true });
              if (payload.eventType === 'INSERT') {
                void Promise.all([
                  Promise.all(merchantStoreIds.map((s) => fetchStoreProductsFromDb(s))).then((results) => {
                    const map = new Map<string, Product>();
                    for (const res of results) {
                      if (!res.error && res.data) {
                        for (const p of res.data) map.set(p.id, p);
                      }
                    }
                    setProducts(
                      mergeStoreProductsWithWebsites(Array.from(map.values()), subscribedWebsitesRef.current)
                    );
                  }),
                  fetchCustomersForStoresFromDb(merchantStoreIds).then((res) => {
                    if (!res.error && res.data) setCustomers(res.data);
                  }),
                  fetchInventoryMovementsForStoresFromDb(merchantStoreIds).then((res) => {
                    if (!res.error && res.data) setInventoryLogs(res.data);
                  }),
                ]);
              }
            }
          }
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'customers',
            filter: `store_id=eq.${sid}`,
          },
          () => {
            void refreshStoreCustomers({ silent: true });
          }
        )
        .subscribe((status) => {
          setIsOrderRealtimeLive(status === 'SUBSCRIBED');
        });
      return ch;
    });

    const pollIntervalMs = isOrderRealtimeLive ? 35000 : 15000;
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (storeIdSet.size === 0) return;
      void refreshStoreOrders({ silent: true });
      void refreshStoreCustomers({ silent: true });
    }, pollIntervalMs);

    const handleVisibilityOrFocus = createDebouncedFocusVisibilityHandler(
      () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        void refreshStoreOrders({ silent: true });
        void refreshStoreCustomers({ silent: true });
      },
      { minIntervalMs: 4000 }
    );

    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('online', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(pollTimer);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('online', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      for (const ch of channels) {
        void sbClient.removeChannel(ch);
      }
      setIsOrderRealtimeLive(false);
    };
  }, [user?.id, merchantStoreIds, sessionScope, isOrderRealtimeLive, refreshStoreOrders, refreshStoreCustomers]);

  // Synchronize user-scoped support tickets & authoritative service pricing catalog
  useEffect(() => {
    if (
      !isSupabaseConfigured ||
      !supabase ||
      !user?.id ||
      sessionScope === 'customer' ||
      isCustomerPortalSessionActive(user.id) ||
      isOnStorefrontCustomerPath()
    ) {
      return;
    }

    let cancelled = false;
    (async () => {
      const [ticketsRes] = await Promise.all([
        fetchSupportTicketsFromDb(),
        refreshServicePricingCatalog(),
      ]);
      if (cancelled) return;

      if (!ticketsRes.error && ticketsRes.data) {
        setSupportTickets(ticketsRes.data);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, sessionScope, refreshServicePricingCatalog]);

  // Notifications
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    isSupabaseConfigured ? [] : getStored('notifications', INITIAL_NOTIFICATIONS)
  );
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setStored('notifications', notifications);
    }
  }, [notifications]);

  const markNotificationRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  };

  const markAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    showToast('All notifications marked as read', 'info');
  };

  const clearNotifications = () => {
    setNotifications([]);
    showToast('Notifications cleared', 'info');
  };

  // Reset demo data
  const resetDemoData = () => {
    localStorage.clear();
    setProducts(INITIAL_PRODUCTS);
    setOrders(INITIAL_ORDERS);
    setCustomers(INITIAL_CUSTOMERS);
    setInventoryLogs(INITIAL_INVENTORY_LOGS);
    setLandingPages(INITIAL_LANDING_PAGES);
    setAutomations(INITIAL_AUTOMATIONS);
    setWebsiteRequests(INITIAL_WEBSITE_REQUESTS);
    setWebsiteSubscriptionPlan(DEFAULT_WEBSITE_SUBSCRIPTION_PLAN);
    setSubscribedWebsites(INITIAL_SUBSCRIBED_WEBSITES);
    setTeamMembers(INITIAL_TEAM_MEMBERS);
    setSupportTickets(INITIAL_SUPPORT_TICKETS);
    setNotifications(INITIAL_NOTIFICATIONS);
    setInvoices(INITIAL_INVOICES);
    setStores(INITIAL_STORES);
    setUser(INITIAL_USER);
    setRole('merchant');
    setCurrentPlan('pro');
    setOnboarding(INITIAL_ONBOARDING);
    showToast('Workspace reset to empty state.', 'info');
  };

  return (
    <AppContext.Provider
      value={{
        theme,
        themePreference,
        setThemePreference,
        toggleTheme,
        user,
        role,
        sessionScope,
        isCustomerSessionOnly: sessionScope === 'customer',
        isAuthenticated: !!user,
        isAuthLoading,
        setAuthenticatedUser,
        loginWithGoogle,
        loginAsCustomerWithGoogle,
        transitionCustomerToMerchantOnboarding,
        hydrateMerchantWorkspace,
        loginWithEmail,
        registerWithEmail,
        requestPasswordReset,
        updatePassword,
        resendVerification,
        logout,
        switchRole,
        stores,
        activeStore,
        activeStoreId,
        isStoreInitializing,
        storeInitStatus,
        storeInitError,
        retryStoreInitialization,
        setActiveStoreId,
        updateActiveStore,
        onboarding,
        updateOnboarding,
        completeOnboarding,
        products,
        productCategories,
        isCategoriesLoading,
        refreshProductCategories,
        addProductCategory,
        updateProductCategory,
        deleteProductCategory,
        productSyncStatusMap,
        retryProductWebsiteSync,
        addProduct,
        updateProduct,
        batchUpdateProductCategoryAssignments,
        deleteProduct,
        adjustProductStock,
        publishProductToWebsite,
        unpublishProductFromWebsite,
        ensureMerchantStore,
        orders,
        isOrdersLoading,
        ordersLoadError,
        isOrderRealtimeLive,
        lastOrderSyncAt,
        orderSoundEnabled,
        setOrderSoundEnabled,
        refreshStoreOrders,
        addOrder,
        submitPublicCustomerOrder,
        submitPublicCustomerInquiry,
        updateOrderStatus,
        updateOrderPaymentStatus,
        updateOrderTracking,
        customers,
        refreshStoreCustomers,
        addCustomer,
        updateCustomer,
        deleteCustomer,
        addCustomerNote,
        inventoryLogs,
        landingPages,
        createLandingPage,
        updateLandingPage,
        deleteLandingPage,
        togglePublishLandingPage,
        automations,
        toggleAutomation,
        updateAutomation,
        testRunAutomation,
        websiteRequests,
        addWebsiteRequest,
        updateWebsiteRequestStatus,
        websiteSubscriptionPlan,
        updateWebsiteSubscriptionPlanConfig,
        subscribedWebsites,
        isWebsitesLoading,
        websitesLoadError,
        createSubscribedWebsite,
        updateSubscribedWebsite,
        saveWebsiteDraft,
        publishWebsiteUpdates,
        uploadWebsiteAsset,
        removeWebsiteAsset,
        blogPosts,
        isBlogLoading,
        createBlogPost,
        updateBlogPost,
        deleteBlogPost,
        updateBlogConfig,
        refreshBlogPosts,
        fetchWebsiteCheckoutSettings,
        saveWebsiteCheckoutSettings,
        renewSubscribedWebsite,
        suspendSubscribedWebsite,
        reactivateSubscribedWebsite,
        adminDeleteSubscribedWebsite,
        pendingStorageCleanups,
        refreshPendingStorageCleanups,
        retryWebsiteStorageCleanup,
        fetchAllWebsiteErasureJobs,
        fetchWebsiteErasureDiagnostics,
        reverifyWebsiteErasureJob,
        websiteLifecycleAuditLogs,
        refreshWebsiteLifecycleAuditLogs,
        servicePricingCatalog,
        isPricingCatalogLoading,
        isPricingCatalogLoaded,
        pricingCatalogError,
        refreshServicePricingCatalog,
        checkSubdomainAvailability,
        checkSubdomainAvailabilityAsync,
        refreshSubscribedWebsites,
        requestWebsiteContentUpdate,
        currentPlan,
        trialDaysLeft,
        invoices,
        updatePlan,
        cancelSubscription,
        serviceTrials,
        isTrialsLoading,
        getServiceAccess,
        activateServiceTrial,
        refreshServiceTrials,
        paymentRequests,
        isPaymentsLoading,
        paymentsLoadError,
        paymentGatewayConfigs,
        isGatewaysLoading,
        refreshPaymentGatewayConfigs,
        submitPaymentRequest,
        adminApprovePayment,
        adminApproveAndPublishPayment,
        adminRetryPublishForPayment,
        adminRejectPayment,
        refreshPaymentRequests,
        updatePaymentGatewayConfig,
        publishWebsite,
        unpublishWebsite,
        cancelWebsiteSubscription,
        resolvePublicWebsite,
        teamMembers,
        addTeamMember,
        removeTeamMember,
        supportTickets,
        refreshSupportTickets,
        createSupportTicket,
        replySupportTicket,
        resolveSupportTicket,
        notifications,
        markNotificationRead,
        markAllNotificationsRead,
        clearNotifications,
        toasts,
        showToast,
        removeToast,
        resetDemoData,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
