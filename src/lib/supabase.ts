import { createClient, SupabaseClient, User as SupabaseUser, Session } from '@supabase/supabase-js';
import {
  SubscribedWebsite,
  WebsiteResourceUsage,
  Store,
  PaymentGatewayConfig,
  Product,
  ProductCategory,
  Order,
  OrderItem,
  OrderStatus,
  PaymentStatus,
  Customer,
  InventoryMovement,
  TeamMember,
  SupportTicket,
  SupportTicketMessage,
  ServicePricingCatalogEntry,
  WebsiteLifecycleAuditLog,
  WebsiteEditableFields,
  WebsiteBlogPost,
  WebsiteBlogPostDraftInput,
  WebsiteBlogConfig,
  AdminPaymentApprovalRpcResult,
  AdminWebsiteDeleteResult,
  AdminStorageCleanupRetryResult,
  WebsiteStorageCleanupJob,
  ErasureSchemaAudit,
  ErasureJobSummary,
  ErasureJobDiagnosticsResult,
  AdminErasureReverifyResult,
  MerchantCheckoutSettings,
  MerchantGatewaySecretInput,
  MerchantGatewaySecretStatus,
} from '../types';
import {
  completeOneClickDeleteFollowUp,
  mapAdminWebsiteActionApiBody,
  resolveFinalErasureOutcome,
  type RawAdminWebsiteActionApiBody,
} from './storageCleanupFeedback';
import { sanitizeImageUrl, validateImageFileBinaryAndExtension } from './security';
import {
  AI_AUTOMATION_PACKAGES,
  DASHBOARD_SUBSCRIPTION_PLANS,
  DEFAULT_WEBSITE_SUBSCRIPTION_PLAN,
  WEBSITE_DEVELOPMENT_PACKAGES,
  normalizeDashboardPlanId,
  resolveAuthoritativeServicePrice,
} from '../data/pricingConfig';
import {
  BLOG_SUBSCRIPTION_REQUIRED_MESSAGE,
  evaluateWebsiteBlogSubscriptionAccess,
  validateClientWriteSessionOwnership,
  validateManualPaymentSubmissionInput,
} from './paymentWorkflow';
import { emitPaymentDiagnostic } from './paymentDiagnostics';
import {
  PublicCustomerInquiryInput,
  PublicCustomerOrderInput,
  embedPublicStorefrontMetaInConfig,
  extractOrderMetadataFromItems,
  extractPublicStorefrontMeta,
  normalizeWebsiteBlogConfig,
  resolveEffectiveStorefrontBlogConfig,
} from './storefrontSync';
import {
  DEFAULT_MERCHANT_DELIVERY_SETTINGS,
  sanitizeCheckoutSettingsForPublic,
} from './checkoutSettings';
import { sanitizePublicBusinessWorkspace } from '../data/businessCapabilities';
import {
  coalesceInFlight,
  getCachedValue,
  setCachedValue,
  invalidateCacheByPrefix,
  parseRetryAfterSeconds,
  getCooldownRemainingSec,
  setCooldown,
  clearCooldown,
  HttpStatusError,
  retryWithBackoff,
  formatRateLimitWaitMessage,
} from './requestCoordinator';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const RESERVED_PLATFORM_SUBDOMAINS: ReadonlySet<string> = new Set([
  'admin', 'amaas', 'api', 'app', 'assets', 'auth', 'billing', 'blog', 'bot', 'bots',
  'cdn', 'dashboard', 'demo', 'dev', 'development', 'dns', 'docs', 'email', 'files', 'ftp',
  'goamaas', 'help', 'imap', 'login', 'mail', 'media', 'ns1', 'ns2', 'oauth', 'official',
  'pay', 'payment', 'payments', 'pop', 'portal', 'preview', 'prod', 'production', 'register', 'root',
  'shop', 'smtp', 'ssh', 'stage', 'staging', 'static', 'status', 'store', 'support', 'test',
  'testing', 'webhook', 'webhooks', 'www',
]);

export function validateSubdomainFormat(raw: string): {
  valid: boolean;
  clean: string;
  reason?: string;
} {
  const trimmed = (raw || '').toLowerCase().trim();
  if (!trimmed) {
    return { valid: false, clean: '', reason: 'Subdomain cannot be empty.' };
  }
  if (trimmed.length < 3) {
    return { valid: false, clean: trimmed, reason: 'Subdomain must be at least 3 characters long.' };
  }
  if (trimmed.length > 30) {
    return { valid: false, clean: trimmed, reason: 'Subdomain cannot exceed 30 characters.' };
  }
  if (!/^[a-z0-9-]+$/.test(trimmed)) {
    return {
      valid: false,
      clean: trimmed,
      reason: 'Subdomain can only contain lowercase letters, numbers, and internal hyphens.',
    };
  }
  if (trimmed.startsWith('-') || trimmed.endsWith('-')) {
    return { valid: false, clean: trimmed, reason: 'Subdomain cannot start or end with a hyphen.' };
  }
  if (trimmed.startsWith('xn--')) {
    return { valid: false, clean: trimmed, reason: 'Punycode (xn--) subdomains are not allowed.' };
  }
  if (RESERVED_PLATFORM_SUBDOMAINS.has(trimmed)) {
    return { valid: false, clean: trimmed, reason: `"${trimmed}" is a reserved system keyword.` };
  }
  return { valid: true, clean: trimmed };
}

export function sanitizeStoreSlug(raw: string, fallbackSuffix = 'store'): string {
  const cleaned = (raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  const suffix = fallbackSuffix
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 8) || '01';
  if (!cleaned || cleaned.length < 3 || RESERVED_PLATFORM_SUBDOMAINS.has(cleaned) || cleaned.startsWith('xn--')) {
    return `store-${cleaned || 'merchant'}-${suffix}`.replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56);
  }
  return `${cleaned}-${suffix}`.replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56);
}

// Environment variables (safe for Vite client runtime, dynamic defines, and Node/testing)
const getEnvVar = (key: string): string => {
  const isUrlKey = key.endsWith('_URL');
  try {
    // @ts-ignore
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env[key]) {
      // @ts-ignore
      const val = import.meta.env[key];
      if (typeof val === 'string' && val.trim()) {
        if (isUrlKey) {
          if (val.trim().startsWith('https://')) return val.trim();
        } else {
          return val.trim();
        }
      }
    }
  } catch {}

  try {
    if (typeof process !== 'undefined' && process.env && process.env[key]) {
      const pVal = process.env[key];
      if (typeof pVal === 'string' && pVal.trim()) {
        if (isUrlKey) {
          if (pVal.trim().startsWith('https://')) return pVal.trim();
        } else {
          return pVal.trim();
        }
      }
    }
  } catch {}

  return '';
};

const readStaticViteEnv = (): {
  url: string;
  anonKey: string;
  env: string;
} => {
  let url = '';
  let anonKey = '';
  let env = '';
  try {
    // @ts-ignore - static property accesses are inlined by Vite `define`
    const rawUrl = import.meta.env.VITE_SUPABASE_URL;
    if (typeof rawUrl === 'string' && rawUrl.trim().startsWith('https://')) {
      url = rawUrl.trim();
    }
  } catch {}
  try {
    // @ts-ignore - static property accesses are inlined by Vite `define`
    const rawKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (typeof rawKey === 'string' && rawKey.trim()) {
      anonKey = rawKey.trim();
    }
  } catch {}
  try {
    // @ts-ignore - static property accesses are inlined by Vite `define`
    const rawEnv = import.meta.env.VITE_SUPABASE_ENV;
    if (typeof rawEnv === 'string' && rawEnv.trim()) {
      env = rawEnv.trim();
    }
  } catch {}
  return { url, anonKey, env };
};

const staticViteEnv = readStaticViteEnv();

export const supabaseUrl =
  staticViteEnv.url ||
  getEnvVar('VITE_SUPABASE_URL') ||
  getEnvVar('NEXT_PUBLIC_SUPABASE_URL') ||
  getEnvVar('SUPABASE_URL');
const supabaseAnonKey =
  staticViteEnv.anonKey ||
  getEnvVar('VITE_SUPABASE_ANON_KEY') ||
  getEnvVar('VITE_SUPABASE_PUBLISHABLE_KEY') ||
  getEnvVar('NEXT_PUBLIC_SUPABASE_ANON_KEY') ||
  getEnvVar('SUPABASE_ANON_KEY') ||
  getEnvVar('SUPABASE_PUBLISHABLE_KEY');
export const supabaseEnv =
  staticViteEnv.env || getEnvVar('VITE_SUPABASE_ENV') || getEnvVar('SUPABASE_ENV');

export const STAGING_SUPABASE_PROJECT_REF = 'umiheyukaddfaupsyooh';
export const STAGING_SUPABASE_URL = `https://${STAGING_SUPABASE_PROJECT_REF}.supabase.co`;

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : typeof Buffer !== 'undefined'
          ? Buffer.from(padded, 'base64').toString('utf8')
          : '';
    if (!jsonStr) return null;
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function validateSupabaseClientCredentials(
  url: string,
  anonKey: string
): { valid: boolean; missingVariables: string[] } {
  const missingVariables: string[] = [];
  const cleanUrl = (url || '').trim();
  const cleanKey = (anonKey || '').trim();

  let urlProjectRef = '';
  if (!cleanUrl || cleanUrl === 'https://your-project.supabase.co' || !cleanUrl.startsWith('https://')) {
    missingVariables.push('VITE_SUPABASE_URL');
  } else {
    try {
      const parsed = new URL(cleanUrl);
      const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
      if (match) urlProjectRef = match[1].toLowerCase();
    } catch {
      missingVariables.push('VITE_SUPABASE_URL');
    }
  }

  if (
    !cleanKey ||
    cleanKey === 'your-anon-key-here' ||
    cleanKey === 'your-anon-key' ||
    cleanKey.startsWith('sb_secret_')
  ) {
    missingVariables.push('VITE_SUPABASE_ANON_KEY');
  } else {
    const parts = cleanKey.split('.');
    if (parts.length === 3) {
      const claims = decodeBase64UrlJson(parts[1]);
      if (claims) {
        if (claims.role === 'service_role') {
          missingVariables.push('VITE_SUPABASE_ANON_KEY (service_role key is not allowed on client)');
        } else if (
          typeof claims.ref === 'string' &&
          claims.ref.trim() &&
          urlProjectRef &&
          claims.ref.trim().toLowerCase() !== urlProjectRef
        ) {
          missingVariables.push('VITE_SUPABASE_ANON_KEY (project ref does not match VITE_SUPABASE_URL)');
        }
      }
    }
  }

  return {
    valid: missingVariables.length === 0,
    missingVariables,
  };
}

export function extractSupabaseProjectRef(url: string): string {
  try {
    const parsed = new URL((url || '').trim());
    const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1].toLowerCase() : parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

export const supabaseProjectRef: string = extractSupabaseProjectRef(supabaseUrl);

const credentialCheck = validateSupabaseClientCredentials(supabaseUrl, supabaseAnonKey);

// Check if credentials exist, are non-secret public values, and belong to the same Supabase project
export const isSupabaseConfigured: boolean = credentialCheck.valid;

export function isStagingSupabaseRuntime(
  url: string = supabaseUrl,
  configured: boolean = isSupabaseConfigured
): boolean {
  if (!configured) return false;
  try {
    const parsed = new URL((url || '').trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === `${STAGING_SUPABASE_PROJECT_REF}.supabase.co`
    );
  } catch {
    return false;
  }
}

export interface SupabaseConfigStatus {
  isConfigured: boolean;
  environment?: string;
  projectRef?: string;
  missingVariables: string[];
  setupInstructions: string[];
  redirectUrl: string;
}

export const getSupabaseConfigStatus = (): SupabaseConfigStatus => {
  const { missingVariables } = validateSupabaseClientCredentials(supabaseUrl, supabaseAnonKey);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const redirectUrl = `${currentOrigin}/auth/callback`;

  const setupInstructions = [
    '1. Create or open your project at https://supabase.com/dashboard.',
    '2. Go to Project Settings -> API and copy the Project URL and anon/publishable public API key from the SAME project.',
    '3. In your environment or .env.local file, configure:\n   VITE_SUPABASE_URL="https://<your-project-ref>.supabase.co"\n   VITE_SUPABASE_ANON_KEY="<your-anon-key>"\n   VITE_SUPABASE_ENV="staging"',
    '4. To enable Google OAuth: Go to Supabase Dashboard -> Authentication -> Providers -> Google.',
    '5. In Google Cloud Console (APIs & Services -> Credentials -> OAuth 2.0 Client IDs), set Authorized redirect URI to your Supabase callback URL (e.g. https://<project-ref>.supabase.co/auth/v1/callback).',
    `6. In Supabase Dashboard -> Authentication -> URL Configuration, add "${redirectUrl}" and "${currentOrigin}/reset-password" to Authorized Redirect URLs.`,
    '7. Execute supabase/schema.sql in Supabase SQL Editor to provision tables, triggers, and Row Level Security policies.',
  ];

  return {
    isConfigured: isSupabaseConfigured,
    environment: supabaseEnv || undefined,
    projectRef: supabaseProjectRef || undefined,
    missingVariables,
    setupInstructions,
    redirectUrl,
  };
};

export interface InitialOAuthUrlSnapshot {
  pathname: string;
  search: string;
  code: string | null;
  flowId: string | null;
  storefront: string | null;
  returnPath: string | null;
  error: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  hasImplicitTokens: boolean;
  isCrossOriginStorefrontBridge: boolean;
  hasCallbackPayload: boolean;
}

export function extractTenantSubdomainFromHostname(hostname?: string | null): string {
  const host = (hostname || '').trim().toLowerCase().split(':')[0];
  if (!host) return '';
  let candidate = '';
  if (host.endsWith('.amaas.xyz') && host !== 'amaas.xyz') {
    candidate = host.slice(0, -'.amaas.xyz'.length);
  } else if (host.endsWith('.localhost') && host !== 'localhost') {
    candidate = host.slice(0, -'.localhost'.length);
  }
  if (!candidate || candidate.includes('.')) return '';
  return validateSubdomainFormat(candidate).valid ? candidate : '';
}

export function normalizeCustomDomainHost(hostname?: string | null): string {
  return (hostname || '').trim().toLowerCase().split(':')[0].replace(/\.+$/, '');
}

export function isCustomDomainHost(hostname?: string | null): boolean {
  const host = normalizeCustomDomainHost(hostname);
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]'
  ) {
    return false;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  if (host === 'amaas.xyz' || host.endsWith('.amaas.xyz')) return false;
  if (host.endsWith('.localhost')) return false;
  if (
    host.endsWith('.vercel.app') ||
    host.endsWith('.run.app') ||
    host.endsWith('.web.app') ||
    host.endsWith('.firebaseapp.com') ||
    host.endsWith('.googleusercontent.com') ||
    host.endsWith('.aistudio.google.com')
  ) {
    return false;
  }
  try {
    const configuredAppUrl = String(import.meta.env?.VITE_APP_URL || '').trim();
    if (configuredAppUrl) {
      const appHost = normalizeCustomDomainHost(new URL(configuredAppUrl).hostname);
      if (appHost && host === appHost) return false;
    }
  } catch {
    // Ignore malformed VITE_APP_URL
  }
  if (host.length > 253 || host.startsWith('xn--') || !host.includes('.')) {
    return false;
  }
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host);
}

export function getSharedPkceCookieDomain(hostname?: string | null): string | null {
  const host = (
    hostname ||
    (typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : '')
  )
    .trim()
    .toLowerCase()
    .split(':')[0];
  if (!host) return null;
  if (host === 'amaas.xyz' || host.endsWith('.amaas.xyz')) {
    return '.amaas.xyz';
  }
  return null;
}

function isPkceVerifierStorageKey(key: string): boolean {
  return key.includes('-code-verifier');
}

function getPkceCookieName(key: string): string {
  return `goamaas_pkce_${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export function writeSharedPkceCookie(key: string, value: string): void {
  if (typeof document === 'undefined') return;
  const domain = getSharedPkceCookieDomain();
  if (!domain) return;
  const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const secureFlag = isHttps ? '; Secure' : '';
  document.cookie = `${getPkceCookieName(key)}=${encodeURIComponent(value)}; Domain=${domain}; Path=/; Max-Age=600; SameSite=Lax${secureFlag}`;
}

export function readSharedPkceCookie(key: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const prefix = `${getPkceCookieName(key)}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return trimmed.slice(prefix.length);
      }
    }
  }
  return null;
}

export function clearSharedPkceCookie(key: string): void {
  if (typeof document === 'undefined') return;
  const domain = getSharedPkceCookieDomain();
  if (!domain) return;
  const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const secureFlag = isHttps ? '; Secure' : '';
  document.cookie = `${getPkceCookieName(key)}=; Domain=${domain}; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${secureFlag}`;
}

export const SUPABASE_AUTH_STORAGE_KEY: string = supabaseProjectRef
  ? `sb-${supabaseProjectRef}-auth-token`
  : 'supabase.auth.token';
export const BRIDGE_EPHEMERAL_STORAGE_KEY = 'goamaas-pkce-bridge-token';

export const pkceCookieBridgedStorage = {
  getItem: (key: string): string | null => {
    let val: string | null = null;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        val = window.localStorage.getItem(key);
      } catch {
        val = null;
      }
    }
    if (!val && isPkceVerifierStorageKey(key)) {
      val = readSharedPkceCookie(key);
    }
    return val;
  },
  setItem: (key: string, value: string): void => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Ignore storage exceptions
      }
    }
    if (isPkceVerifierStorageKey(key)) {
      writeSharedPkceCookie(key, value);
    }
  },
  removeItem: (key: string): void => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // Ignore storage exceptions
      }
    }
    if (isPkceVerifierStorageKey(key)) {
      clearSharedPkceCookie(key);
    }
  },
};

export function createPkceCookieFirstMemoryStorage(
  sourceStorageKey: string = SUPABASE_AUTH_STORAGE_KEY,
  bridgeStorageKey: string = BRIDGE_EPHEMERAL_STORAGE_KEY
) {
  const mem = new Map<string, string>();
  const accessedVerifierKeys = new Set<string>();
  const diagnostics = {
    verifierCookieExists: false,
    verifierInLocalStorage: false,
    verifierRetrieved: false,
  };

  const mapToSourceKey = (key: string): string => {
    if (bridgeStorageKey && sourceStorageKey && key.startsWith(bridgeStorageKey)) {
      return `${sourceStorageKey}${key.slice(bridgeStorageKey.length)}`;
    }
    return key;
  };

  return {
    getItem: (key: string): string | null => {
      const memVal = mem.get(key);
      if (memVal !== undefined) {
        return memVal;
      }
      const mappedKey = mapToSourceKey(key);
      if (isPkceVerifierStorageKey(mappedKey)) {
        const cookieVal = readSharedPkceCookie(mappedKey);
        if (cookieVal) {
          diagnostics.verifierCookieExists = true;
          diagnostics.verifierRetrieved = true;
          accessedVerifierKeys.add(mappedKey);
          return cookieVal;
        }
        if (typeof window !== 'undefined' && window.localStorage) {
          try {
            const lsVal = window.localStorage.getItem(mappedKey);
            if (lsVal) {
              diagnostics.verifierInLocalStorage = true;
              diagnostics.verifierRetrieved = true;
              accessedVerifierKeys.add(mappedKey);
              return lsVal;
            }
          } catch {}
        }
      }
      return null;
    },
    setItem: (key: string, value: string): void => {
      mem.set(key, value);
    },
    removeItem: (key: string): void => {
      // Keep ephemeral state clean in memory ONLY; defer .amaas.xyz cookie deletion
      // until exchangeCodeForSession succeeds so failures retain diagnostic evidence.
      mem.delete(key);
    },
    clearConsumedCookies: (): void => {
      for (const k of accessedVerifierKeys) {
        clearSharedPkceCookie(k);
      }
      clearSharedPkceCookie(`${sourceStorageKey}-code-verifier`);
      clearSharedPkceCookie(`${sourceStorageKey}-flows-code-verifier`);
      accessedVerifierKeys.clear();
    },
    getDiagnostics: () => ({ ...diagnostics }),
  };
}

let pendingImplicitHashTokens: { access_token: string; refresh_token: string } | null = null;
let rootOAuthBridgeConsumed = false;

function captureInitialOAuthUrlSnapshot(): InitialOAuthUrlSnapshot {
  if (typeof window === 'undefined' || !window.location) {
    return {
      pathname: '',
      search: '',
      code: null,
      flowId: null,
      storefront: null,
      returnPath: null,
      error: null,
      errorCode: null,
      errorDescription: null,
      hasImplicitTokens: false,
      isCrossOriginStorefrontBridge: false,
      hasCallbackPayload: false,
    };
  }

  try {
    const pathname = window.location.pathname || '/';
    const search = window.location.search || '';
    const rawHash = (window.location.hash || '').replace(/^#/, '');
    const searchParams = new URLSearchParams(search);
    const hashParams = new URLSearchParams(rawHash);

    const code = searchParams.get('code') || null;
    const flowId = searchParams.get('sb_flow_id') || null;
    const rawStorefront = (searchParams.get('storefront') || '').trim().toLowerCase();
    const storefront =
      rawStorefront && validateSubdomainFormat(rawStorefront).valid ? rawStorefront : null;
    const rawReturnPath = (searchParams.get('return_path') || searchParams.get('portal_return') || '').trim();
    const returnPath = rawReturnPath || null;

    const error = searchParams.get('error') || hashParams.get('error') || null;
    const errorCode = searchParams.get('error_code') || hashParams.get('error_code') || null;
    const errorDescription =
      searchParams.get('error_description') || hashParams.get('error_description') || null;

    const handoffAccessToken = hashParams.get('sb_handoff_at');
    const handoffRefreshToken = hashParams.get('sb_handoff_rt');
    const accessToken = handoffAccessToken || hashParams.get('access_token');
    const refreshToken = handoffRefreshToken || hashParams.get('refresh_token');
    const hasImplicitTokens = Boolean(accessToken && refreshToken);
    if (accessToken && refreshToken) {
      pendingImplicitHashTokens = {
        access_token: accessToken,
        refresh_token: refreshToken,
      };
      // Scrub internal handoff tokens from location.hash synchronously before GoTrueClient initializes
      if (handoffAccessToken && window.history?.replaceState) {
        try {
          window.history.replaceState(window.history.state, '', `${pathname}${search}`);
        } catch {
          // Ignore history replacement errors
        }
      }
    }

    const onTenantHost = Boolean(extractTenantSubdomainFromHostname(window.location.hostname));
    const isCrossOriginStorefrontBridge = Boolean(
      storefront && !onTenantHost && pathname === '/auth/callback'
    );
    const hasCallbackPayload = Boolean(code || error || errorCode || hasImplicitTokens);

    return {
      pathname,
      search,
      code,
      flowId,
      storefront,
      returnPath,
      error,
      errorCode,
      errorDescription,
      hasImplicitTokens,
      isCrossOriginStorefrontBridge,
      hasCallbackPayload,
    };
  } catch {
    return {
      pathname: '',
      search: '',
      code: null,
      flowId: null,
      storefront: null,
      returnPath: null,
      error: null,
      errorCode: null,
      errorDescription: null,
      hasImplicitTokens: false,
      isCrossOriginStorefrontBridge: false,
      hasCallbackPayload: false,
    };
  }
}

// Captured synchronously BEFORE createClient() auto-initializes GoTrueClient and strips ?code or #access_token
const initialOAuthUrlSnapshot: InitialOAuthUrlSnapshot = captureInitialOAuthUrlSnapshot();

export function getInitialOAuthUrlSnapshot(): InitialOAuthUrlSnapshot {
  return initialOAuthUrlSnapshot;
}

/**
 * Returns a one-time /auth/callback redirect target when Supabase GoTrue redirected back to a
 * non-callback route (such as Site URL "/") and GoTrueClient already stripped ?code or #access_token
 * from window.location before React Router mounted.
 */
export function consumeRootOAuthBridgeRedirect(): string | null {
  if (rootOAuthBridgeConsumed) return null;
  if (!initialOAuthUrlSnapshot.hasCallbackPayload) return null;
  const p = initialOAuthUrlSnapshot.pathname;
  if (!p || p === '/auth/callback' || p === '/reset-password' || p.startsWith('/admin')) {
    return null;
  }

  rootOAuthBridgeConsumed = true;
  const forwarded = new URLSearchParams();
  if (initialOAuthUrlSnapshot.code) forwarded.set('code', initialOAuthUrlSnapshot.code);
  if (initialOAuthUrlSnapshot.flowId) forwarded.set('sb_flow_id', initialOAuthUrlSnapshot.flowId);
  if (initialOAuthUrlSnapshot.storefront) {
    forwarded.set('storefront', initialOAuthUrlSnapshot.storefront);
  }
  if (initialOAuthUrlSnapshot.returnPath) {
    forwarded.set('return_path', initialOAuthUrlSnapshot.returnPath);
  }
  if (initialOAuthUrlSnapshot.error) forwarded.set('error', initialOAuthUrlSnapshot.error);
  if (initialOAuthUrlSnapshot.errorCode) {
    forwarded.set('error_code', initialOAuthUrlSnapshot.errorCode);
  }
  if (initialOAuthUrlSnapshot.errorDescription) {
    forwarded.set('error_description', initialOAuthUrlSnapshot.errorDescription);
  }
  const qs = forwarded.toString();
  return qs ? `/auth/callback?${qs}` : '/auth/callback';
}

// Singleton Supabase client (gracefully null if unconfigured)
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: !initialOAuthUrlSnapshot.isCrossOriginStorefrontBridge,
        storageKey: SUPABASE_AUTH_STORAGE_KEY,
        storage: typeof window !== 'undefined' ? pkceCookieBridgedStorage : undefined,
      },
    })
  : null;

/**
 * Safely hydrates an implicit-flow #access_token/#refresh_token URL fragment via setSession()
 * when flowType is 'pkce' (e.g. legacy recovery or magic-link redirects), scrubbing tokens from the URL.
 */
export async function hydrateImplicitHashSessionIfNeeded(options?: {
  customerSubdomain?: string;
}): Promise<{
  session: Session | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { session: null, error: null };
  }

  let tokens = pendingImplicitHashTokens;
  pendingImplicitHashTokens = null;

  if (!tokens && typeof window !== 'undefined' && window.location?.hash) {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const accessToken = hashParams.get('sb_handoff_at') || hashParams.get('access_token');
    const refreshToken = hashParams.get('sb_handoff_rt') || hashParams.get('refresh_token');
    if (accessToken && refreshToken) {
      tokens = { access_token: accessToken, refresh_token: refreshToken };
    }
  }

  if (!tokens) {
    return { session: null, error: null };
  }

  if (typeof window !== 'undefined' && window.history?.replaceState) {
    try {
      const cleanUrl = `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(window.history.state, '', cleanUrl);
    } catch {
      // Ignore history replacement errors
    }
  }

  if (options?.customerSubdomain !== undefined) {
    try {
      const parts = tokens.access_token.split('.');
      const claims = parts.length === 3 ? decodeBase64UrlJson(parts[1]) : null;
      const sub = typeof claims?.sub === 'string' ? claims.sub.trim() : '';
      if (sub) {
        setCustomerPortalSessionActive(sub, options.customerSubdomain);
      }
    } catch {
      // Ignore JWT decode fallback errors
    }
  }

  try {
    const { data, error } = await supabase.auth.setSession({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    });
    return { session: data.session ?? null, error: error ?? null };
  } catch (err: unknown) {
    return {
      session: null,
      error: err instanceof Error ? err : new Error('Failed to establish session from callback token.'),
    };
  }
}

export interface UserProfileRecord {
  id: string;
  full_name: string | null;
  email: string | null;
  avatar_url?: string | null;
  role: 'merchant' | 'admin';
  onboarding_completed: boolean;
  store_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export const ADMIN_OAUTH_INTENT_KEY = 'goamaas_admin_oauth_intent_v1';
export const MERCHANT_OAUTH_INTENT_KEY = 'goamaas_merchant_oauth_intent_v1';
export const CUSTOMER_OAUTH_INTENT_KEY = 'goamaas_customer_oauth_intent_v1';
export const CUSTOMER_PORTAL_SESSION_KEY = 'goamaas_customer_portal_session_v1';
export const OAUTH_FLOW_SOURCE_KEY = 'goamaas_oauth_flow_source_v1';
const ADMIN_OAUTH_INTENT_MAX_AGE_MS = 10 * 60 * 1000;

export function isSafeInternalRedirectPath(path?: string | null): boolean {
  if (!path || typeof path !== 'string') return false;
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return false;
  const trimmed = path.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('/login') ||
    lower.startsWith('/register') ||
    lower.startsWith('/auth/callback') ||
    lower.startsWith('/admin')
  ) {
    return false;
  }
  return true;
}

export function clearMerchantOAuthIntentStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(MERCHANT_OAUTH_INTENT_KEY);
  } catch {}
  try {
    window.localStorage.removeItem(MERCHANT_OAUTH_INTENT_KEY);
  } catch {}
}

export function setMerchantOAuthIntent(nextPath = '/dashboard'): void {
  if (typeof window === 'undefined') return;
  const safeNext = isSafeInternalRedirectPath(nextPath) ? nextPath.trim() : '/dashboard';
  const serialized = JSON.stringify({ nextPath: safeNext, createdAt: Date.now() });
  setOAuthFlowSource('merchant');
  try {
    window.sessionStorage.setItem(MERCHANT_OAUTH_INTENT_KEY, serialized);
  } catch {}
  try {
    window.localStorage.setItem(MERCHANT_OAUTH_INTENT_KEY, serialized);
  } catch {}
}

export function peekMerchantOAuthIntent(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      window.sessionStorage.getItem(MERCHANT_OAUTH_INTENT_KEY) ||
      window.localStorage.getItem(MERCHANT_OAUTH_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { nextPath?: string; createdAt?: number };
    if (
      typeof parsed.createdAt !== 'number' ||
      Date.now() - parsed.createdAt > ADMIN_OAUTH_INTENT_MAX_AGE_MS
    ) {
      clearMerchantOAuthIntentStorage();
      return null;
    }
    return isSafeInternalRedirectPath(parsed.nextPath) ? parsed.nextPath!.trim() : null;
  } catch {
    return null;
  }
}

export function consumeMerchantOAuthIntent(): string | null {
  const target = peekMerchantOAuthIntent();
  clearMerchantOAuthIntentStorage();
  return target;
}

function clearAdminOAuthIntentStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ADMIN_OAUTH_INTENT_KEY);
  } catch {
    // Ignore storage exceptions
  }
  try {
    window.localStorage.removeItem(ADMIN_OAUTH_INTENT_KEY);
  } catch {
    // Ignore storage exceptions
  }
}

export interface CustomerOAuthIntentPayload {
  subdomain: string;
  returnPath: string;
  createdAt: number;
}

export function clearCustomerOAuthIntentStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(CUSTOMER_OAUTH_INTENT_KEY);
  } catch {}
  try {
    window.localStorage.removeItem(CUSTOMER_OAUTH_INTENT_KEY);
  } catch {}
}

export function setCustomerOAuthIntent(subdomain: string, returnPath: string): void {
  if (typeof window === 'undefined') return;
  const cleanSub = (subdomain || '').trim().toLowerCase();
  const safePath = isSafeInternalRedirectPath(returnPath) ? returnPath.trim() : '/';
  const payload: CustomerOAuthIntentPayload = {
    subdomain: cleanSub,
    returnPath: safePath,
    createdAt: Date.now(),
  };
  const serialized = JSON.stringify(payload);
  setOAuthFlowSource('customer');
  try {
    window.sessionStorage.setItem(CUSTOMER_OAUTH_INTENT_KEY, serialized);
  } catch {}
  try {
    window.localStorage.setItem(CUSTOMER_OAUTH_INTENT_KEY, serialized);
  } catch {}
}

export function peekCustomerOAuthIntent(): CustomerOAuthIntentPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      window.sessionStorage.getItem(CUSTOMER_OAUTH_INTENT_KEY) ||
      window.localStorage.getItem(CUSTOMER_OAUTH_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomerOAuthIntentPayload>;
    if (
      typeof parsed.createdAt !== 'number' ||
      Date.now() - parsed.createdAt > ADMIN_OAUTH_INTENT_MAX_AGE_MS
    ) {
      clearCustomerOAuthIntentStorage();
      return null;
    }
    const safeReturn =
      typeof parsed.returnPath === 'string' && isSafeInternalRedirectPath(parsed.returnPath)
        ? parsed.returnPath.trim()
        : '/';
    return {
      subdomain: String(parsed.subdomain || '').trim().toLowerCase(),
      returnPath: safeReturn,
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

export function consumeCustomerOAuthIntent(): CustomerOAuthIntentPayload | null {
  const target = peekCustomerOAuthIntent();
  clearCustomerOAuthIntentStorage();
  return target;
}

export function setCustomerPortalSessionActive(userId: string, subdomain?: string): void {
  if (typeof window === 'undefined' || !userId) return;
  const serialized = JSON.stringify({
    userId,
    subdomain: (subdomain || '').trim().toLowerCase(),
    establishedAt: Date.now(),
  });
  try {
    window.localStorage.setItem(CUSTOMER_PORTAL_SESSION_KEY, serialized);
  } catch {}
}

export function isCustomerPortalSessionActive(userId?: string | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(CUSTOMER_PORTAL_SESSION_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { userId?: string };
    if (!parsed?.userId) return false;
    if (userId && parsed.userId !== userId) return false;
    return true;
  } catch {
    return false;
  }
}

export function clearCustomerPortalSessionActive(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CUSTOMER_PORTAL_SESSION_KEY);
  } catch {}
}

export function isTenantSubdomainHost(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(extractTenantSubdomainFromHostname(window.location.hostname));
}

export function getMainAppOrigin(): string {
  if (typeof window === 'undefined') return 'https://app.amaas.xyz';
  const host = window.location.hostname.toLowerCase();
  const protocol = window.location.protocol === 'http:' ? 'http:' : 'https:';
  const port = window.location.port ? `:${window.location.port}` : '';
  if (host.endsWith('.amaas.xyz') && host !== 'amaas.xyz') {
    return isTenantSubdomainHost() ? 'https://app.amaas.xyz' : window.location.origin;
  }
  if (host.endsWith('.localhost') && host !== 'localhost') {
    return `${protocol}//localhost${port}`;
  }
  return window.location.origin;
}

export function isOnStorefrontCustomerPath(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname || '/';
  if (path.startsWith('/s/') || path.startsWith('/sites/') || path.startsWith('/site/')) {
    return true;
  }
  if (isTenantSubdomainHost() || isCustomDomainHost(window.location.hostname)) {
    return !path.startsWith('/dashboard') && !path.startsWith('/admin') && !path.startsWith('/onboarding');
  }
  return false;
}

function setOAuthFlowSource(source: 'admin' | 'merchant' | 'customer'): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify({ source, createdAt: Date.now() });
  try {
    window.sessionStorage.setItem(OAUTH_FLOW_SOURCE_KEY, serialized);
  } catch {
    // Ignore storage exceptions
  }
  try {
    window.localStorage.setItem(OAUTH_FLOW_SOURCE_KEY, serialized);
  } catch {
    // Ignore storage exceptions
  }
}

export function consumeOAuthFlowSource(): 'admin' | 'merchant' | 'customer' | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null = null;
  try {
    raw =
      window.sessionStorage.getItem(OAUTH_FLOW_SOURCE_KEY) ||
      window.localStorage.getItem(OAUTH_FLOW_SOURCE_KEY);
  } catch {
    raw = null;
  }
  try {
    window.sessionStorage.removeItem(OAUTH_FLOW_SOURCE_KEY);
  } catch {}
  try {
    window.localStorage.removeItem(OAUTH_FLOW_SOURCE_KEY);
  } catch {}

  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { source?: string; createdAt?: number };
    if (
      typeof parsed.createdAt !== 'number' ||
      Date.now() - parsed.createdAt > ADMIN_OAUTH_INTENT_MAX_AGE_MS
    ) {
      return null;
    }
    if (parsed.source === 'admin' || parsed.source === 'merchant' || parsed.source === 'customer') {
      return parsed.source;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Records non-authoritative post-OAuth destination for /admin sign-in in both sessionStorage
 * and localStorage (with strict 10-minute expiry) so standalone /admin PWAs and browser tabs
 * preserve intent across Google OAuth redirects while keeping redirectTo a clean exact URL.
 * Authorization is NEVER derived from this storage value.
 */
export function setAdminOAuthIntent(nextPath = '/admin'): void {
  if (typeof window === 'undefined') return;
  const safeNext =
    nextPath.startsWith('/admin') && nextPath !== '/admin/login' ? nextPath : '/admin';
  const serialized = JSON.stringify({ nextPath: safeNext, createdAt: Date.now() });
  setOAuthFlowSource('admin');
  try {
    window.sessionStorage.setItem(ADMIN_OAUTH_INTENT_KEY, serialized);
  } catch {
    // Ignore storage exceptions
  }
  try {
    window.localStorage.setItem(ADMIN_OAUTH_INTENT_KEY, serialized);
  } catch {
    // Ignore storage exceptions
  }
}

export function peekAdminOAuthIntent(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      window.sessionStorage.getItem(ADMIN_OAUTH_INTENT_KEY) ||
      window.localStorage.getItem(ADMIN_OAUTH_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { nextPath?: string; createdAt?: number };
    if (
      typeof parsed.createdAt !== 'number' ||
      Date.now() - parsed.createdAt > ADMIN_OAUTH_INTENT_MAX_AGE_MS
    ) {
      clearAdminOAuthIntentStorage();
      return null;
    }
    const candidate = (parsed.nextPath || '').trim();
    if (candidate === '/admin' || (candidate.startsWith('/admin/') && candidate !== '/admin/login')) {
      return candidate;
    }
    return '/admin';
  } catch {
    return null;
  }
}

export function consumeAdminOAuthIntent(): string | null {
  const target = peekAdminOAuthIntent();
  clearAdminOAuthIntentStorage();
  return target;
}

/**
 * Read-only preflight check against Supabase Auth /auth/v1/settings to verify whether
 * the Google OAuth provider is enabled before navigating the browser away to raw JSON 400.
 */
export async function checkGoogleOAuthProviderStatus(): Promise<{
  enabled: boolean;
  checked: boolean;
  errorMessage?: string;
}> {
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    return {
      enabled: false,
      checked: false,
      errorMessage: 'Authentication service credentials are not configured.',
    };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 3500) : null;

  try {
    const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/settings`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
      },
      signal: controller?.signal,
    });

    if (!response.ok) {
      return { enabled: true, checked: false };
    }

    const settings = (await response.json()) as {
      external?: Record<string, boolean>;
    };

    if (settings?.external && settings.external.google === false) {
      const projectHint = supabaseProjectRef ? ` (project: ${supabaseProjectRef})` : '';
      return {
        enabled: false,
        checked: true,
        errorMessage: `Google Sign-In is disabled in the connected Supabase project${projectHint}. Enable the Google provider in Supabase Dashboard → Authentication → Providers → Google, or verify VITE_SUPABASE_URL points to the intended project.`,
      };
    }

    return { enabled: true, checked: true };
  } catch {
    // Do not block sign-in on transient preflight fetch failures
    return { enabled: true, checked: false };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export interface SignInWithGoogleOptions {
  isAdminFlow?: boolean;
  isCustomerFlow?: boolean;
  subdomain?: string;
  returnPath?: string;
  nextPath?: string;
  skipWindowRedirect?: boolean;
}

const EMBEDDED_WEBVIEW_UA_REGEX =
  /(FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\/|MicroMessenger|WeChat|BytedanceWebview|TikTok|Musical_ly|Snapchat|Twitter|LinkedInApp|\bwv\b|; wv\))/i;

/**
 * Detects embedded social/messenger in-app WebViews where Google OAuth returns 403 disallowed_useragent.
 */
export function isEmbeddedInAppWebViewUserAgent(userAgent?: string): boolean {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent
      : '';
  if (!ua) return false;
  return EMBEDDED_WEBVIEW_UA_REGEX.test(ua);
}

/**
 * Builds Google OAuth query parameters.
 * Customer & Admin flows use clean { prompt: 'select_account' } without requesting offline refresh tokens.
 */
export function buildGoogleOAuthQueryParams(
  options?: SignInWithGoogleOptions
): Record<string, string> {
  if (options?.isAdminFlow || options?.isCustomerFlow) {
    return {
      prompt: 'select_account',
    };
  }
  return {
    access_type: 'offline',
    prompt: 'select_account',
  };
}

export interface CrossOriginStorefrontBridgeTarget {
  storefront: string;
  returnPath: string;
  origin: string;
}

export function resolveStorefrontOriginFromSubdomain(
  subdomain: string,
  currentLocation?: { protocol?: string; hostname?: string; port?: string }
): string {
  const clean = (subdomain || '').trim().toLowerCase();
  if (!validateSubdomainFormat(clean).valid) {
    return 'https://app.amaas.xyz';
  }
  const host = (
    currentLocation?.hostname ||
    (typeof window !== 'undefined' ? window.location.hostname : '')
  ).toLowerCase();
  if (host.endsWith('.localhost') || host === 'localhost') {
    const protocol =
      currentLocation?.protocol ||
      (typeof window !== 'undefined' ? window.location.protocol : 'http:');
    const port =
      currentLocation?.port ||
      (typeof window !== 'undefined' && window.location.port ? `:${window.location.port}` : '');
    return `${protocol === 'http:' ? 'http:' : 'https:'}//${clean}.localhost${port}`;
  }
  return `https://${clean}.amaas.xyz`;
}

export function getCrossOriginStorefrontBridgeTarget(
  searchParams?: URLSearchParams
): CrossOriginStorefrontBridgeTarget | null {
  if (isTenantSubdomainHost()) return null;
  const rawStorefront = (
    searchParams?.get('storefront') ||
    initialOAuthUrlSnapshot.storefront ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!rawStorefront || !validateSubdomainFormat(rawStorefront).valid) {
    return null;
  }
  const rawReturn =
    searchParams?.get('return_path') ||
    searchParams?.get('portal_return') ||
    initialOAuthUrlSnapshot.returnPath ||
    '';
  const returnPath = isSafeInternalRedirectPath(rawReturn) ? rawReturn.trim() : '/?portal=account';
  return {
    storefront: rawStorefront,
    returnPath,
    origin: resolveStorefrontOriginFromSubdomain(rawStorefront),
  };
}

export function buildCrossOriginStorefrontHandoffUrl(
  storefront: string,
  returnPath: string,
  accessToken: string,
  refreshToken: string,
  originOverride?: string
): string {
  const cleanSub = (storefront || '').trim().toLowerCase();
  if (!validateSubdomainFormat(cleanSub).valid) {
    throw new Error('Invalid merchant storefront subdomain for OAuth handoff.');
  }
  const safeReturn = isSafeInternalRedirectPath(returnPath) ? returnPath.trim() : '/?portal=account';
  const baseOrigin = originOverride
    ? originOverride.replace(/\/+$/, '')
    : resolveStorefrontOriginFromSubdomain(cleanSub);
  const query = new URLSearchParams({ portal_return: safeReturn }).toString();
  const fragment = new URLSearchParams({
    sb_handoff_at: accessToken,
    sb_handoff_rt: refreshToken,
  }).toString();
  return `${baseOrigin}/auth/callback?${query}#${fragment}`;
}

export function buildCrossOriginStorefrontErrorUrl(
  storefront: string,
  returnPath: string,
  errorParams: { error?: string | null; errorCode?: string | null; errorDescription?: string | null },
  originOverride?: string
): string {
  const cleanSub = (storefront || '').trim().toLowerCase();
  if (!validateSubdomainFormat(cleanSub).valid) {
    return '/login';
  }
  const safeReturn = isSafeInternalRedirectPath(returnPath) ? returnPath.trim() : '/?portal=account';
  const baseOrigin = originOverride
    ? originOverride.replace(/\/+$/, '')
    : resolveStorefrontOriginFromSubdomain(cleanSub);
  const qs = new URLSearchParams({ portal_return: safeReturn });
  if (errorParams.error) qs.set('error', errorParams.error);
  if (errorParams.errorCode) qs.set('error_code', errorParams.errorCode);
  if (errorParams.errorDescription) qs.set('error_description', errorParams.errorDescription);
  return `${baseOrigin}/auth/callback?${qs.toString()}`;
}

/**
 * Performs the PKCE authorization code exchange on app.amaas.xyz inside an isolated
 * ephemeral Supabase client that:
 * 1) Sets persistSession: true (GoTrueClient discards custom auth.storage when persistSession is false!)
 * 2) Uses a separate bridge storageKey so BroadcastChannel & navigator locks never interfere with
 *    open merchant dashboard sessions in app.amaas.xyz localStorage
 * 3) Reads the .amaas.xyz PKCE verifier cookie via key mapping back to SUPABASE_AUTH_STORAGE_KEY
 * 4) Preserves the verifier cookie if exchange fails (for diagnosis) and clears it only on success.
 */
export async function exchangeCrossOriginStorefrontPkceCode(
  code: string,
  flowId?: string,
  clientOverride?: { url?: string; anonKey?: string; projectRef?: string }
): Promise<{ session: Session | null; error: Error | null }> {
  const effectiveUrl = clientOverride?.url || supabaseUrl;
  const effectiveKey = clientOverride?.anonKey || supabaseAnonKey;
  const effectiveRef = clientOverride?.projectRef || extractSupabaseProjectRef(effectiveUrl) || supabaseProjectRef;
  const sourceStorageKey = effectiveRef
    ? `sb-${effectiveRef}-auth-token`
    : SUPABASE_AUTH_STORAGE_KEY;

  if (!effectiveUrl || !effectiveKey || (!clientOverride && !isSupabaseConfigured)) {
    return { session: null, error: new Error('Supabase client is not configured.') };
  }

  const expectedVerifierKey = flowId
    ? `${sourceStorageKey}-flow-${flowId}-code-verifier`
    : `${sourceStorageKey}-code-verifier`;
  const bridgeStorage = createPkceCookieFirstMemoryStorage(
    sourceStorageKey,
    BRIDGE_EPHEMERAL_STORAGE_KEY
  );
  const preCheckCookieExists = Boolean(
    readSharedPkceCookie(expectedVerifierKey) ||
      readSharedPkceCookie(`${sourceStorageKey}-code-verifier`)
  );
  let preCheckLocalStorageExists = false;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      preCheckLocalStorageExists = Boolean(
        window.localStorage.getItem(expectedVerifierKey) ||
          window.localStorage.getItem(`${sourceStorageKey}-code-verifier`)
      );
    } catch {
      preCheckLocalStorageExists = false;
    }
  }

  try {
    const ephemeralClient = createClient(effectiveUrl, effectiveKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: BRIDGE_EPHEMERAL_STORAGE_KEY,
        storage: bridgeStorage,
      },
    });
    const { data, error } = await ephemeralClient.auth.exchangeCodeForSession(
      code,
      flowId ? { flowId } : undefined
    );
    const diag = bridgeStorage.getDiagnostics();
    const exchangeSucceeded = Boolean(data?.session?.access_token && data?.session?.refresh_token && !error);

    try {
      console.info('[GoAMAAS PKCE Bridge] Callback exchange', {
        callbackOrigin: typeof window !== 'undefined' ? window.location?.origin : 'ssr',
        expectedStorageKey: expectedVerifierKey,
        bridgeStorageKey: BRIDGE_EPHEMERAL_STORAGE_KEY,
        verifierCookieExists: preCheckCookieExists || diag.verifierCookieExists,
        verifierInLocalStorage: preCheckLocalStorageExists || diag.verifierInLocalStorage,
        verifierRetrieved: diag.verifierRetrieved,
        exchangeSucceeded,
        errorName: error?.name || null,
      });
    } catch {}

    if (exchangeSucceeded && data?.session) {
      bridgeStorage.clearConsumedCookies();
      return {
        session: data.session,
        error: null,
      };
    }

    return {
      session: null,
      error: error ?? new Error('PKCE exchange did not return an authenticated session.'),
    };
  } catch (err: unknown) {
    const diag = bridgeStorage.getDiagnostics();
    try {
      console.warn('[GoAMAAS PKCE Bridge] Callback exchange exception', {
        callbackOrigin: typeof window !== 'undefined' ? window.location?.origin : 'ssr',
        expectedStorageKey: expectedVerifierKey,
        verifierCookieExists: preCheckCookieExists || diag.verifierCookieExists,
        verifierInLocalStorage: preCheckLocalStorageExists || diag.verifierInLocalStorage,
        verifierRetrieved: diag.verifierRetrieved,
        exchangeSucceeded: false,
        errorName: err instanceof Error ? err.name : 'UnknownError',
      });
    } catch {}
    return {
      session: null,
      error: err instanceof Error ? err : new Error('Failed to complete PKCE code exchange.'),
    };
  }
}

/**
 * Builds the exact OAuth callback URL.
 * Customer sign-ins on *.amaas.xyz tenant storefronts reuse the already-allowlisted
 * https://app.amaas.xyz/auth/callback endpoint with strict storefront + return_path parameters,
 * keeping Google OAuth & Supabase configuration unified and preserving merchant login unchanged.
 */
export function buildGoogleOAuthRedirectTo(
  originOverride?: string,
  customRedirectTo?: string,
  options?: Pick<SignInWithGoogleOptions, 'isCustomerFlow' | 'subdomain' | 'returnPath'>
): string {
  if (customRedirectTo && customRedirectTo.trim()) {
    return customRedirectTo.trim();
  }
  const rawOrigin =
    (originOverride && originOverride.trim()) ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://app.amaas.xyz');
  const cleanOrigin = rawOrigin.replace(/\/+$/, '');

  if (options?.isCustomerFlow) {
    try {
      const parsedOrigin = new URL(cleanOrigin);
      const hostname = parsedOrigin.hostname.toLowerCase();
      const hostTenant = extractTenantSubdomainFromHostname(hostname);
      if (hostTenant && hostname.endsWith('.amaas.xyz')) {
        const storefront =
          options.subdomain && validateSubdomainFormat(options.subdomain).valid
            ? options.subdomain.trim().toLowerCase()
            : hostTenant;
        const safeReturn = isSafeInternalRedirectPath(options.returnPath)
          ? options.returnPath!.trim()
          : '/?portal=account';
        const qs = new URLSearchParams({
          storefront,
          return_path: safeReturn,
        });
        return `https://app.amaas.xyz/auth/callback?${qs.toString()}`;
      }
    } catch {
      // Fallback to same-origin callback if origin cannot be parsed
    }
  }

  return `${cleanOrigin}/auth/callback`;
}

/**
 * Initiates the real Google OAuth sign-in flow through Supabase Auth.
 * Never simulates authentication and never exposes authorized emails in query strings.
 */
export async function signInWithGoogle(
  customRedirectTo?: string,
  options?: SignInWithGoogleOptions
): Promise<{ data: { provider: string; url: string } | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      data: null,
      error: new Error(
        `Supabase is not configured. Missing environment variables: ${status.missingVariables.join(', ')}.`
      ),
    };
  }

  try {
    if (typeof navigator !== 'undefined' && isEmbeddedInAppWebViewUserAgent(navigator.userAgent)) {
      return {
        data: null,
        error: new Error(
          'Google Sign-In cannot run inside an in-app browser (such as Facebook, Instagram, or WhatsApp). Please tap the menu icon and choose "Open in Chrome" or "Open in Safari" to continue with Google.'
        ),
      };
    }

    // Preflight check so disabled provider in Supabase Auth returns an actionable UI error instead of raw JSON 400
    const providerStatus = await checkGoogleOAuthProviderStatus();
    if (!providerStatus.enabled) {
      return {
        data: null,
        error: new Error(
          providerStatus.errorMessage ||
            'Google Sign-In provider is currently disabled in Supabase Authentication settings.'
        ),
      };
    }

    // Storefront customer logins on *.amaas.xyz reuse the working https://app.amaas.xyz/auth/callback
    // endpoint with PKCE verifier bridged across .amaas.xyz cookies; main app & local flows use same origin.
    const redirectTo = buildGoogleOAuthRedirectTo(undefined, customRedirectTo, options);

    if (options?.isAdminFlow) {
      clearMerchantOAuthIntentStorage();
      clearCustomerOAuthIntentStorage();
      clearCustomerPortalSessionActive();
      setAdminOAuthIntent(options.nextPath || '/admin');
    } else if (options?.isCustomerFlow) {
      clearAdminOAuthIntentStorage();
      clearMerchantOAuthIntentStorage();
      setCustomerOAuthIntent(
        options.subdomain || '',
        options.returnPath || (options.subdomain ? `/s/${options.subdomain}?portal=account` : '/')
      );
    } else {
      clearAdminOAuthIntentStorage();
      clearCustomerOAuthIntentStorage();
      clearCustomerPortalSessionActive();
      if (options?.nextPath && isSafeInternalRedirectPath(options.nextPath)) {
        setMerchantOAuthIntent(options.nextPath);
      } else {
        clearMerchantOAuthIntentStorage();
        setOAuthFlowSource('merchant');
      }
    }

    const queryParams = buildGoogleOAuthQueryParams(options);

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        queryParams,
      },
    });

    if (options?.isCustomerFlow) {
      const legacyVerifierKey = `${SUPABASE_AUTH_STORAGE_KEY}-code-verifier`;
      let verifierInLocalStorage = false;
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          verifierInLocalStorage = Boolean(window.localStorage.getItem(legacyVerifierKey));
        } catch {
          verifierInLocalStorage = false;
        }
      }
      const verifierCookieExists = Boolean(readSharedPkceCookie(legacyVerifierKey));
      let parsedRedirectOrigin = '';
      try {
        parsedRedirectOrigin = new URL(redirectTo).origin;
      } catch {}
      try {
        console.info('[GoAMAAS PKCE Bridge] OAuth initiation', {
          initiationOrigin: typeof window !== 'undefined' ? window.location?.origin : 'ssr',
          redirectOrigin: parsedRedirectOrigin,
          expectedStorageKey: legacyVerifierKey,
          verifierInLocalStorage,
          verifierCookieExists,
          cookieDomain: getSharedPkceCookieDomain(),
          oauthUrlGenerated: Boolean(data?.url && !error),
        });
      } catch {}
    }

    if (error) {
      try {
        if ((import.meta as any).env?.DEV) {
          console.warn('[GoAMAAS Auth] Google OAuth initiation failed:', error.name || 'AuthError');
        }
      } catch {}
      return { data: null, error };
    }

    if (data?.url && !options?.skipWindowRedirect && typeof window !== 'undefined') {
      let isInIframe = false;
      try {
        isInIframe = window.self !== window.top;
      } catch {
        isInIframe = true;
      }

      if (isInIframe) {
        let navigatedTop = false;
        try {
          if (window.top && window.top.location) {
            window.top.location.assign(data.url);
            navigatedTop = true;
          }
        } catch {
          navigatedTop = false;
        }
        if (!navigatedTop) {
          const opened = window.open(data.url, '_blank', 'noopener,noreferrer');
          if (!opened) {
            return {
              data: null,
              error: new Error(
                'Google Sign-In cannot open inside an embedded frame. Please open this storefront directly in a new browser tab and try again.'
              ),
            };
          }
        }
      } else {
        window.location.assign(data.url);
      }
    }

    return { data, error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error:
        err instanceof Error
          ? err
          : new Error('An unexpected error occurred during Google sign-in.'),
    };
  }
}

/**
 * Signs in with email and password via Supabase Auth.
 */
export async function signInWithEmail(email: string, password: string): Promise<{ user: SupabaseUser | null; session: Session | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      user: null,
      session: null,
      error: new Error(`Supabase is not configured. Missing environment variables: ${status.missingVariables.join(', ')}.`),
    };
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      return { user: null, session: null, error };
    }

    return { user: data.user, session: data.session, error: null };
  } catch (err: unknown) {
    return {
      user: null,
      session: null,
      error: err instanceof Error ? err : new Error('Failed to sign in with email and password'),
    };
  }
}

/**
 * Registers a new account with email and password via Supabase Auth.
 */
export async function signUpWithEmail(
  name: string,
  email: string,
  password: string,
  businessName: string
): Promise<{ user: SupabaseUser | null; session: Session | null; needsEmailConfirmation: boolean; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      user: null,
      session: null,
      needsEmailConfirmation: false,
      error: new Error(`Supabase is not configured. Missing environment variables: ${status.missingVariables.join(', ')}.`),
    };
  }

  try {
    const origin = window.location.origin;
    const emailRedirectTo = `${origin}/auth/callback`;
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: name.trim(),
          business_name: businessName.trim(),
          role: 'merchant',
          onboarding_completed: false,
        },
        emailRedirectTo,
      },
    });

    if (error) {
      return { user: null, session: null, needsEmailConfirmation: false, error };
    }

    // If Supabase has email confirmation enabled, user is returned but session is null
    const needsEmailConfirmation = Boolean(data.user && !data.session);

    return {
      user: data.user,
      session: data.session,
      needsEmailConfirmation,
      error: null,
    };
  } catch (err: unknown) {
    return {
      user: null,
      session: null,
      needsEmailConfirmation: false,
      error: err instanceof Error ? err : new Error('Failed to create account with email and password'),
    };
  }
}

/**
 * Requests a real password reset link sent to the user's email via Supabase Auth.
 */
export async function resetPasswordForEmail(email: string, customRedirectTo?: string): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      error: new Error(`Supabase is not configured. Missing environment variables: ${status.missingVariables.join(', ')}.`),
    };
  }

  try {
    const origin = window.location.origin;
    const redirectTo = customRedirectTo || `${origin}/reset-password`;
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo,
    });

    return { error };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err : new Error('Failed to send password recovery email'),
    };
  }
}

/**
 * Updates the authenticated user's password in Supabase Auth.
 */
export async function updateUserPassword(newPassword: string): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      error: new Error(`Supabase is not configured. Missing environment variables: ${status.missingVariables.join(', ')}.`),
    };
  }

  try {
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });

    return { error };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err : new Error('Failed to update account password'),
    };
  }
}

/**
 * Resends the signup email verification link via Supabase Auth.
 */
export async function resendVerificationEmail(email: string): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      error: new Error(`Supabase is not configured. Missing environment variables: ${status.missingVariables.join(', ')}.`),
    };
  }

  try {
    const origin = window.location.origin;
    const emailRedirectTo = `${origin}/auth/callback`;
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        emailRedirectTo,
      },
    });

    return { error };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err : new Error('Failed to resend confirmation email'),
    };
  }
}

/**
 * Fetches user profile from Supabase PostgreSQL public.profiles table.
 * Accurately reports missing configuration or database errors.
 */
export async function getUserProfile(userId: string): Promise<{ profile: UserProfileRecord | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      profile: null,
      error: new Error(`Supabase is not configured. Missing: ${status.missingVariables.join(', ')}.`),
    };
  }

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      return { profile: null, error };
    }

    return { profile: data as UserProfileRecord | null, error: null };
  } catch (err: unknown) {
    return {
      profile: null,
      error: err instanceof Error ? err : new Error('Failed to query user profile from Supabase'),
    };
  }
}

/**
 * Upserts user profile in Supabase PostgreSQL public.profiles table.
 * Never silently reports success when Supabase is unconfigured or returns an error.
 */
export async function upsertUserProfile(profile: Partial<UserProfileRecord> & { id: string }): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const status = getSupabaseConfigStatus();
    return {
      error: new Error(`Supabase is not configured. Missing: ${status.missingVariables.join(', ')}. Unable to persist profile.`),
    };
  }

  try {
    const payload: Record<string, any> = {
      id: profile.id,
      updated_at: new Date().toISOString(),
    };
    if (profile.full_name !== undefined) payload.full_name = profile.full_name;
    if (profile.email !== undefined) payload.email = profile.email;
    if (profile.avatar_url !== undefined) payload.avatar_url = profile.avatar_url;
    if (profile.onboarding_completed !== undefined) payload.onboarding_completed = profile.onboarding_completed;
    // Never allow client-side role elevation to 'admin'; only pass 'merchant' when explicitly initializing
    if (profile.role === 'merchant') {
      payload.role = 'merchant';
    }
    if (profile.store_id === null) {
      payload.store_id = null;
    } else if (typeof profile.store_id === 'string' && UUID_REGEX.test(profile.store_id.trim())) {
      payload.store_id = profile.store_id.trim();
    }

    const { error } = await supabase
      .from('profiles')
      .upsert(payload, { onConflict: 'id' });

    return { error };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err : new Error('Failed to persist user profile in Supabase'),
    };
  }
}

/**
 * Signs out from the active Supabase session.
 */
export async function signOutFromSupabase(): Promise<{ error: Error | null }> {
  if (!supabase) {
    return { error: null };
  }

  const { error } = await supabase.auth.signOut();
  return { error };
}

export type { SupabaseUser, Session };

// ==============================================================================
// Service Trials Database API
// ==============================================================================
export interface RawServiceTrialRow {
  id: string;
  user_id: string;
  store_id?: string | null;
  service_id: string;
  service_name: string;
  service_category: 'dashboard' | 'ai_automation' | 'website' | 'landing_pages';
  status: 'active' | 'expired' | 'converted';
  started_at: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export async function fetchUserServiceTrials(userId: string): Promise<{ data: RawServiceTrialRow[] | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('service_trials')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      // If table has not been created yet in remote Supabase, gracefully report error
      return { data: null, error };
    }
    return { data: (data as RawServiceTrialRow[]) || [], error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to query service trials from Supabase'),
    };
  }
}

export async function activateServiceTrialInDb(params: {
  serviceId: string;
  serviceName: string;
  serviceCategory: 'dashboard' | 'ai_automation' | 'website' | 'landing_pages';
  userId: string;
  storeId?: string | null;
}): Promise<{ data: RawServiceTrialRow | null; error: Error | null; alreadyUsed?: boolean }> {
  if (!isSupabaseConfigured || !supabase) {
    return {
      data: null,
      error: new Error('Supabase is not configured. Please ensure credentials are set up.'),
    };
  }

  const normalizedServiceId = (params.serviceId || '').trim().toLowerCase();
  if (
    params.serviceCategory === 'website' ||
    normalizedServiceId === 'website_lite' ||
    normalizedServiceId === 'business_website_lite' ||
    normalizedServiceId === 'bespoke_web_dev'
  ) {
    return {
      data: null,
      error: new Error('Free trials are not available for Website Service. Paid verification is required.'),
    };
  }

  if (!UUID_REGEX.test((params.userId || '').trim())) {
    return {
      data: null,
      error: new Error('Authentication required: invalid user session identifier.'),
    };
  }

  try {
    const validStoreId =
      params.storeId && UUID_REGEX.test(params.storeId.trim()) ? params.storeId.trim() : null;

    // 1. Try invoking the secure server-side stored procedure if available
    const { data: rpcData, error: rpcError } = await supabase.rpc('activate_service_trial', {
      p_service_id: params.serviceId.trim(),
      p_service_name: params.serviceName.trim(),
      p_service_category: params.serviceCategory,
      p_store_id: validStoreId,
    });

    if (!rpcError && rpcData) {
      const response = rpcData as { success: boolean; code?: string; message?: string; trial?: RawServiceTrialRow };
      if (!response.success && response.code === 'TRIAL_ALREADY_USED') {
        return { data: response.trial || null, error: new Error(response.message || 'Trial already activated'), alreadyUsed: true };
      }
      if (!response.success) {
        return { data: null, error: new Error(response.message || 'Trial activation denied by policy.') };
      }
      if (response.success && response.trial) {
        return { data: response.trial, error: null };
      }
    }

    if (rpcError && rpcError.code !== 'PGRST202') {
      return { data: null, error: new Error(rpcError.message || 'Failed to activate trial') };
    }

    // 2. Direct table insert fallback ONLY if RPC is not yet deployed (PGRST202), still protected by RLS and unique constraint
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: insertData, error: insertError } = await supabase
      .from('service_trials')
      .insert({
        user_id: params.userId.trim(),
        store_id: validStoreId,
        service_id: params.serviceId.trim(),
        service_name: params.serviceName.trim(),
        service_category: params.serviceCategory,
        status: 'active',
        started_at: now.toISOString(),
        expires_at: expiresAt,
      })
      .select('*')
      .single();

    if (insertError) {
      // 23505 is PostgreSQL unique_violation code
      if (insertError.code === '23505' || insertError.message.includes('duplicate key') || insertError.message.includes('uq_user_service_trial')) {
        return { data: null, error: new Error('You have already activated the 7-day free trial for this service.'), alreadyUsed: true };
      }
      return { data: null, error: new Error(insertError.message || 'Failed to activate trial') };
    }

    return { data: insertData as RawServiceTrialRow, error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to activate trial in database'),
    };
  }
}

// ==============================================================================
// Payment Requests Database API
// ==============================================================================
export interface RawPaymentRequestRow {
  id: string;
  user_id: string;
  store_id?: string | null;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  service_type: 'website_subscription' | 'website_package' | 'dashboard_plan' | 'ai_automation';
  service_id: string;
  service_name: string;
  plan_tier: string;
  amount: number;
  currency: string;
  payment_method: 'bKash' | 'Nagad' | 'Bank Transfer';
  transaction_id?: string | null;
  sender_number?: string | null;
  bank_name?: string | null;
  bank_account_name?: string | null;
  bank_reference?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  admin_notes?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export const PAYMENT_REQUESTS_RESTRICTED_INSERT_COLUMNS = [
  'id',
  'currency',
  'status',
  'admin_notes',
  'reviewed_by',
  'reviewed_at',
  'created_at',
  'updated_at',
] as const;

export const PAYMENT_REQUESTS_CLIENT_INSERT_COLUMNS = [
  'user_id',
  'store_id',
  'customer_name',
  'customer_phone',
  'customer_email',
  'service_type',
  'service_id',
  'service_name',
  'plan_tier',
  'amount',
  'payment_method',
  'transaction_id',
  'sender_number',
  'bank_name',
  'bank_account_name',
  'bank_reference',
] as const;

export const PAYMENT_REQUEST_CLIENT_CONFIRM_SELECT =
  'id, user_id, store_id, customer_name, customer_phone, customer_email, service_type, service_id, service_name, plan_tier, amount, currency, payment_method, transaction_id, sender_number, bank_name, bank_account_name, bank_reference, status, created_at, updated_at';

export type ClientPaymentRequestInsertPayload = {
  user_id: string;
  store_id?: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  service_type: 'website_subscription' | 'website_package' | 'dashboard_plan' | 'ai_automation';
  service_id: string;
  service_name: string;
  plan_tier: string;
  amount: number;
  payment_method: 'bKash' | 'Nagad' | 'Bank Transfer';
  transaction_id?: string;
  sender_number?: string;
  bank_name?: string;
  bank_account_name?: string;
  bank_reference?: string;
};

/**
 * Builds a strict least-privilege client INSERT payload for public.payment_requests.
 * Server-defaulted lifecycle columns (`id`, `currency`, `status`, `created_at`, `updated_at`),
 * admin review columns (`admin_notes`, `reviewed_by`, `reviewed_at`), and unused optional null
 * columns are intentionally omitted so PostgreSQL column defaults populate them without
 * requesting extra column-level INSERT privileges.
 */
export function buildClientPaymentRequestInsertPayload(input: {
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
  paymentMethod: 'bKash' | 'Nagad' | 'Bank Transfer';
  transactionId?: string | null;
  senderNumber?: string | null;
  bankName?: string | null;
  bankAccountName?: string | null;
  bankReference?: string | null;
}): ClientPaymentRequestInsertPayload {
  const payload: ClientPaymentRequestInsertPayload = {
    user_id: input.userId.trim(),
    customer_name: input.customerName.trim(),
    customer_phone: input.customerPhone.trim(),
    customer_email: input.customerEmail.trim(),
    service_type: input.serviceType,
    service_id: input.serviceId.trim(),
    service_name: input.serviceName.trim(),
    plan_tier: input.planTier.trim(),
    amount: Number(input.amount),
    payment_method: input.paymentMethod,
  };

  if (input.storeId && UUID_REGEX.test(input.storeId.trim())) {
    payload.store_id = input.storeId.trim();
  }

  const cleanSender = (input.senderNumber || '').trim();
  if (cleanSender) {
    payload.sender_number = cleanSender;
  }

  if (input.paymentMethod === 'Bank Transfer') {
    const cleanBankRef = (input.bankReference || input.transactionId || '').trim().toUpperCase();
    if (cleanBankRef) {
      payload.bank_reference = cleanBankRef;
    }
    const cleanTrx = (input.transactionId || '').trim().toUpperCase();
    if (cleanTrx) {
      payload.transaction_id = cleanTrx;
    }
    const cleanBankName = (input.bankName || '').trim();
    if (cleanBankName) {
      payload.bank_name = cleanBankName;
    }
    const cleanBankAccount = (input.bankAccountName || '').trim();
    if (cleanBankAccount) {
      payload.bank_account_name = cleanBankAccount;
    }
  } else {
    const cleanTrx = (input.transactionId || '').trim().toUpperCase();
    if (cleanTrx) {
      payload.transaction_id = cleanTrx;
    }
  }

  const allowedSet = new Set<string>(PAYMENT_REQUESTS_CLIENT_INSERT_COLUMNS);
  for (const key of Object.keys(payload)) {
    if (!allowedSet.has(key)) {
      delete (payload as Record<string, unknown>)[key];
    }
  }

  return payload;
}

export async function fetchUserPaymentRequests(
  userId?: string,
  options?: { isAdminQueue?: boolean }
): Promise<{
  data: RawPaymentRequestRow[] | null;
  error: Error | null;
  status?: number;
  code?: string;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  const client = supabase;
  const isAdminQueue = Boolean(options?.isAdminQueue || !userId);
  const inflightKey = `supabase:read:payment_requests:${isAdminQueue ? 'admin' : userId || 'self'}`;
  const cooldownRemaining = getCooldownRemainingSec('supabase:rest:payment_requests');
  if (cooldownRemaining > 0) {
    return {
      data: null,
      error: new Error(formatRateLimitWaitMessage(cooldownRemaining, 'payment queue requests')),
      status: 429,
      code: 'RATE_LIMITED',
    };
  }

  return coalesceInFlight(inflightKey, async () => {
    if (isAdminQueue) {
      emitPaymentDiagnostic({
        stage: 'ADMIN_QUEUE_FETCH_STARTED',
        httpStatus: null,
        errorCode: null,
        operation: 'SELECT_QUEUE',
        table: 'payment_requests',
        requestId: null,
        projectRef: supabaseProjectRef,
        hasUserId: Boolean(userId),
        hasWebsiteId: false,
      });
    }
    try {
      let query = client
        .from('payment_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (!isAdminQueue && userId) {
        query = query.eq('user_id', userId);
      }
      const { data, error, status } = await query;
      if (error) {
        if (status === 429) {
          setCooldown('supabase:rest:payment_requests', 10);
        }
        if (isAdminQueue) {
          emitPaymentDiagnostic({
            stage: 'ADMIN_QUEUE_FETCH_FAILED',
            httpStatus: typeof status === 'number' ? status : null,
            errorCode: error.code || 'QUERY_ERROR',
            operation: 'SELECT_QUEUE',
            table: 'payment_requests',
            requestId: null,
            projectRef: supabaseProjectRef,
            hasUserId: Boolean(userId),
            hasWebsiteId: false,
          });
        }
        return {
          data: null,
          error: new Error(error.message || 'Failed to fetch payment requests'),
          status: typeof status === 'number' ? status : undefined,
          code: error.code,
        };
      }
      clearCooldown('supabase:rest:payment_requests');
      const rows = (data as RawPaymentRequestRow[]) || [];
      if (isAdminQueue) {
        emitPaymentDiagnostic({
          stage: 'ADMIN_QUEUE_FETCH_SUCCEEDED',
          httpStatus: typeof status === 'number' ? status : 200,
          errorCode: null,
          requestId: null,
          projectRef: supabaseProjectRef,
          hasUserId: Boolean(userId),
          hasWebsiteId: false,
          rowCount: rows.length,
        });
      }
      return {
        data: rows,
        error: null,
        status: typeof status === 'number' ? status : 200,
      };
    } catch (err: unknown) {
      if (isAdminQueue) {
        emitPaymentDiagnostic({
          stage: 'ADMIN_QUEUE_FETCH_FAILED',
          httpStatus: null,
          errorCode: 'FETCH_EXCEPTION',
          requestId: null,
          projectRef: supabaseProjectRef,
          hasUserId: Boolean(userId),
          hasWebsiteId: false,
        });
      }
      return {
        data: null,
        error: err instanceof Error ? err : new Error('Failed to fetch payment requests'),
        code: 'FETCH_EXCEPTION',
      };
    }
  });
}

export async function fetchAdminPaymentRequestsFromDb(): Promise<{
  data: RawPaymentRequestRow[] | null;
  error: Error | null;
  status?: number;
  code?: string;
}> {
  return fetchUserPaymentRequests(undefined, { isAdminQueue: true });
}

export async function createPaymentRequestInDb(params: {
  userId: string;
  expectedUserId?: string;
  storeId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  serviceType: 'website_subscription' | 'website_package' | 'dashboard_plan' | 'ai_automation';
  serviceId: string;
  serviceName: string;
  planTier: string;
  amount: number;
  paymentMethod: 'bKash' | 'Nagad' | 'Bank Transfer';
  transactionId?: string;
  senderNumber?: string;
  bankName?: string;
  bankAccountName?: string;
  bankReference?: string;
}): Promise<{ data: RawPaymentRequestRow | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return {
      data: null,
      error: new Error('Supabase is not configured.'),
    };
  }
  try {
    const authState = await ensureActiveSupabaseSession();
    const authUser = authState.user;
    if (!authUser) {
      return {
        data: null,
        error:
          authState.error ||
          new Error('Authentication required: please sign in to submit payment.'),
      };
    }

    const ownershipCheck = validateClientWriteSessionOwnership({
      authUserId: authUser.id,
      authUserEmail: authUser.email,
      expectedUserId: params.expectedUserId || params.userId,
      actionLabel: 'payment submission',
    });
    if (!ownershipCheck.allowed) {
      emitPaymentDiagnostic({
        stage: 'CLIENT_SESSION_MISMATCH_BLOCKED',
        httpStatus: 403,
        errorCode: ownershipCheck.code || 'SESSION_MISMATCH',
        operation: 'INSERT_PRECHECK',
        table: 'payment_requests',
        requestId: null,
        projectRef: supabaseProjectRef,
        hasUserId: Boolean(authUser.id),
        hasWebsiteId: Boolean(params.serviceId),
        originLayer: 'session_check',
      });
      return {
        data: null,
        error: new Error(ownershipCheck.message || 'Active session account mismatch.'),
      };
    }

    const validation = validateManualPaymentSubmissionInput({
      paymentMethod: params.paymentMethod,
      transactionId: params.transactionId,
      bankReference: params.bankReference,
      senderNumber: params.senderNumber,
      amount: params.amount,
      serviceId: params.serviceId,
    });
    if (!validation.valid) {
      return {
        data: null,
        error: new Error(validation.error || 'Invalid payment submission details.'),
      };
    }

    const cleanServiceId = (params.serviceId || '').trim();
    const submittedAmount = Number(params.amount);
    let resolvedServiceId = cleanServiceId;
    let resolvedPlanTier = (params.planTier || '').trim();

    let siteStoreId: string | null = null;
    let siteBusinessName = '';
    let siteConfig: Record<string, unknown> = {};

    if (
      params.serviceType === 'website_subscription' ||
      params.serviceType === 'website_package'
    ) {
      if (!UUID_REGEX.test(cleanServiceId)) {
        return {
          data: null,
          error: new Error('Invalid website ID format. Please save your website first before submitting payment.'),
        };
      }

      const { data: siteRow, error: siteErr } = await supabase
        .from('subscribed_websites')
        .select('id, user_id, store_id, business_name, monthly_fee, plan_tier, config')
        .eq('id', cleanServiceId)
        .maybeSingle();

      if (siteErr) {
        return {
          data: null,
          error: new Error(siteErr.message || 'Failed to verify website ownership before submitting payment.'),
        };
      }
      if (!siteRow) {
        return {
          data: null,
          error: new Error('Target website not found or you do not have permission to submit payment for it.'),
        };
      }
      if (siteRow.user_id !== authUser.id) {
        return {
          data: null,
          error: new Error('Unauthorized: You can only submit a payment request for your own website.'),
        };
      }

      siteStoreId =
        typeof (siteRow as { store_id?: unknown }).store_id === 'string'
          ? ((siteRow as { store_id: string }).store_id || '').trim() || null
          : null;
      siteBusinessName =
        typeof (siteRow as { business_name?: unknown }).business_name === 'string'
          ? ((siteRow as { business_name: string }).business_name || '').trim()
          : '';
      siteConfig =
        typeof (siteRow as { config?: unknown }).config === 'object' &&
        (siteRow as { config?: unknown }).config !== null
          ? ((siteRow as { config: Record<string, unknown> }).config)
          : {};

      if (params.serviceType === 'website_subscription') {
        const { data: liteRow, error: liteErr } = await supabase
          .from('service_pricing_catalog')
          .select('*')
          .eq('service_type', 'website_subscription')
          .eq('service_code', 'website_lite')
          .maybeSingle();

        const liteTableMissing = Boolean(
          liteErr && isMissingServicePricingTableError(liteErr)
        );

        if (liteErr && !liteTableMissing) {
          return {
            data: null,
            error: new Error(liteErr.message || 'Unable to verify website subscription pricing from database.'),
          };
        }

        const typedLite = liteRow as RawServicePricingCatalogRow | null;

        if (!liteTableMissing && typedLite) {
          if (!typedLite.is_active || !(Number(typedLite.price_bdt) > 0)) {
            return {
              data: null,
              error: new Error('The GoAMAAS Website subscription plan is currently unavailable or inactive.'),
            };
          }
          const catalogPrice = Number(typedLite.price_bdt);
          const expectedMonthlyFee =
            Number(siteRow.monthly_fee) > 0 ? Number(siteRow.monthly_fee) : catalogPrice;
          if (submittedAmount !== expectedMonthlyFee) {
            return {
              data: null,
              error: new Error(
                `Payment amount mismatch: expected ৳${expectedMonthlyFee}, received ৳${submittedAmount}.`
              ),
            };
          }
          resolvedPlanTier = typedLite.plan_tier_label || resolvedPlanTier || 'GoAMAAS Website';
        } else {
          // Table missing in Production DB or unseeded (`!typedLite`): check whether catalog has any rows at all
          let catalogHasAnyRows = false;
          if (!liteTableMissing) {
            const { count } = await supabase
              .from('service_pricing_catalog')
              .select('service_code', { count: 'exact', head: true });
            catalogHasAnyRows = Boolean(count && count > 0);
          }
          if (catalogHasAnyRows) {
            return {
              data: null,
              error: new Error('The GoAMAAS Website subscription plan is currently unavailable or inactive.'),
            };
          }
          // Authoritative server fallback using protected subscribed_websites.monthly_fee
          const expectedMonthlyFee =
            Number(siteRow.monthly_fee) > 0
              ? Number(siteRow.monthly_fee)
              : DEFAULT_WEBSITE_SUBSCRIPTION_PLAN.priceMonthly;
          if (submittedAmount !== expectedMonthlyFee) {
            return {
              data: null,
              error: new Error(
                `Payment amount mismatch: expected ৳${expectedMonthlyFee}, received ৳${submittedAmount}.`
              ),
            };
          }
          resolvedPlanTier =
            (typeof (siteRow as any).plan_tier === 'string' && (siteRow as any).plan_tier.trim()) ||
            resolvedPlanTier ||
            DEFAULT_WEBSITE_SUBSCRIPTION_PLAN.name;
        }
      } else {
        const { data: pkgRows, error: pkgErr } = await supabase
          .from('service_pricing_catalog')
          .select('*')
          .eq('service_type', 'website_package');

        const pkgTableMissing = Boolean(
          pkgErr && isMissingServicePricingTableError(pkgErr)
        );

        if (pkgErr && !pkgTableMissing) {
          return {
            data: null,
            error: new Error(pkgErr.message || 'Unable to verify website package pricing from database.'),
          };
        }

        const rawPkgList = (pkgRows as RawServicePricingCatalogRow[]) || [];
        if (pkgTableMissing || rawPkgList.length === 0) {
          const fallbackPkgPrice = resolveAuthoritativeServicePrice({
            serviceType: 'website_package',
            serviceId: cleanServiceId,
            serviceName: params.serviceName,
            planTier: resolvedPlanTier,
            requireCatalog: false,
          });
          if (!fallbackPkgPrice || fallbackPkgPrice <= 0) {
            return {
              data: null,
              error: new Error('The selected website package is currently unavailable or inactive.'),
            };
          }
          if (submittedAmount !== fallbackPkgPrice) {
            return {
              data: null,
              error: new Error(
                `Payment amount mismatch: expected ৳${fallbackPkgPrice}, received ৳${submittedAmount}.`
              ),
            };
          }
        } else {
          const lowerTier = resolvedPlanTier.toLowerCase();
          const lowerName = (params.serviceName || '').trim().toLowerCase();
          const inferredPackageCode =
            lowerTier.includes('starter') || lowerName.includes('starter')
              ? 'starter_web'
              : lowerTier.includes('business') || lowerName.includes('business')
              ? 'business_web'
              : lowerTier.includes('advanced') || lowerName.includes('advanced')
              ? 'advanced_web'
              : lowerName.includes('custom setup') || lowerTier === 'one-time'
              ? 'custom_setup'
              : '';

          const matchedPkg = rawPkgList.find((row) => {
            if (!row.is_active || !(Number(row.price_bdt) > 0)) return false;
            const rowCode = (row.service_code || '').trim().toLowerCase();
            const rowLabel = (row.plan_tier_label || '').trim().toLowerCase();
            if (inferredPackageCode) return rowCode === inferredPackageCode;
            return (
              rowCode === lowerTier ||
              rowCode === lowerName ||
              rowLabel === lowerTier ||
              rowLabel === lowerName
            );
          });

          if (!matchedPkg) {
            return {
              data: null,
              error: new Error('The selected website package is currently unavailable or inactive.'),
            };
          }

          const expectedPkgPrice = Number(matchedPkg.price_bdt);
          if (submittedAmount !== expectedPkgPrice) {
            return {
              data: null,
              error: new Error(
                `Payment amount mismatch for ${matchedPkg.plan_tier_label}: expected ৳${expectedPkgPrice}, received ৳${submittedAmount}.`
              ),
            };
          }
        }
      }
    } else if (params.serviceType === 'dashboard_plan') {
      const canonicalPlanId = normalizeDashboardPlanId(cleanServiceId);
      if (!canonicalPlanId) {
        return {
          data: null,
          error: new Error('Invalid or unrecognized dashboard plan selected.'),
        };
      }

      const { data: planRow, error: planErr } = await supabase
        .from('service_pricing_catalog')
        .select('*')
        .eq('service_type', 'dashboard_plan')
        .eq('service_code', canonicalPlanId)
        .maybeSingle();

      if (planErr) {
        return {
          data: null,
          error: new Error(planErr.message || 'Unable to verify dashboard plan pricing from database.'),
        };
      }

      const typedPlanRow = planRow as RawServicePricingCatalogRow | null;
      const expectedPlanPrice = Number(typedPlanRow?.price_bdt);
      if (!typedPlanRow || !typedPlanRow.is_active || !Number.isFinite(expectedPlanPrice) || expectedPlanPrice <= 0) {
        return {
          data: null,
          error: new Error('The selected dashboard plan is currently unavailable or inactive.'),
        };
      }

      if (submittedAmount !== expectedPlanPrice) {
        return {
          data: null,
          error: new Error(
            `Payment amount mismatch for ${typedPlanRow.plan_tier_label} plan: expected ৳${expectedPlanPrice}, received ৳${submittedAmount}.`
          ),
        };
      }

      resolvedServiceId = canonicalPlanId;
      resolvedPlanTier = (typedPlanRow.plan_tier_label || resolvedPlanTier).trim();
    } else if (params.serviceType === 'ai_automation') {
      const canonicalAutoCode = cleanServiceId.toLowerCase();
      const { data: autoRow, error: autoErr } = await supabase
        .from('service_pricing_catalog')
        .select('*')
        .eq('service_type', 'ai_automation')
        .eq('service_code', canonicalAutoCode)
        .maybeSingle();

      const autoTableMissing = Boolean(
        autoErr && isMissingServicePricingTableError(autoErr)
      );

      if (autoErr && !autoTableMissing) {
        return {
          data: null,
          error: new Error(autoErr.message || 'Unable to verify automation package pricing from database.'),
        };
      }

      const typedAutoRow = autoRow as RawServicePricingCatalogRow | null;
      if (autoTableMissing) {
        const monthlyFallback = resolveAuthoritativeServicePrice({
          serviceType: 'ai_automation',
          serviceId: canonicalAutoCode,
          includeSetupFee: false,
          requireCatalog: false,
        });
        const setupFallback = resolveAuthoritativeServicePrice({
          serviceType: 'ai_automation',
          serviceId: canonicalAutoCode,
          includeSetupFee: true,
          requireCatalog: false,
        });
        if (!monthlyFallback || monthlyFallback <= 0) {
          return {
            data: null,
            error: new Error('The selected automation package is currently unavailable or inactive.'),
          };
        }
        if (submittedAmount !== monthlyFallback && submittedAmount !== setupFallback) {
          return {
            data: null,
            error: new Error(
              `Payment amount mismatch: expected ৳${monthlyFallback}, received ৳${submittedAmount}.`
            ),
          };
        }
        resolvedServiceId = canonicalAutoCode;
      } else {
        const expectedAutoPrice = Number(typedAutoRow?.price_bdt);
        const expectedSetupFee = Number(typedAutoRow?.setup_fee_bdt) || 0;
        if (!typedAutoRow || !typedAutoRow.is_active || !Number.isFinite(expectedAutoPrice) || expectedAutoPrice <= 0) {
          return {
            data: null,
            error: new Error('The selected automation package is currently unavailable or inactive.'),
          };
        }

        if (
          submittedAmount !== expectedAutoPrice &&
          submittedAmount !== expectedAutoPrice + expectedSetupFee
        ) {
          return {
            data: null,
            error: new Error(
              `Payment amount mismatch for ${typedAutoRow.plan_tier_label}: expected ৳${expectedAutoPrice}, received ৳${submittedAmount}.`
            ),
          };
        }

        resolvedServiceId = canonicalAutoCode;
        resolvedPlanTier = (resolvedPlanTier || typedAutoRow.plan_tier_label).trim();
      }
    } else {
      return {
        data: null,
        error: new Error('Invalid service type specified for payment request.'),
      };
    }

    const candidateStoreId =
      (params.storeId && UUID_REGEX.test(params.storeId.trim()) ? params.storeId.trim() : null) ||
      (siteStoreId && UUID_REGEX.test(siteStoreId) ? siteStoreId : null);

    // Verify store_id exists in public.stores before inserting into payment_requests
    // so an orphaned subscribed_websites.store_id can never trigger FK violation 23503.
    let validStoreId: string | null = null;
    if (candidateStoreId) {
      const { data: storeCheck } = await supabase
        .from('stores')
        .select('id')
        .eq('id', candidateStoreId)
        .maybeSingle();
      if (storeCheck && typeof (storeCheck as { id?: unknown }).id === 'string') {
        validStoreId = (storeCheck as { id: string }).id;
      }
    }

    const canonicalTrxId = validation.normalizedReference;
    const canonicalBankRef =
      params.paymentMethod === 'Bank Transfer'
        ? validation.normalizedReference
        : (params.bankReference || '').trim().toUpperCase() || null;

    const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
    const safeCustomerName =
      (params.customerName || '').trim() ||
      (typeof siteConfig.ownerName === 'string' ? siteConfig.ownerName.trim() : '') ||
      (typeof meta.full_name === 'string' ? meta.full_name.trim() : '') ||
      (typeof meta.name === 'string' ? meta.name.trim() : '') ||
      siteBusinessName ||
      'Merchant';

    const safeCustomerEmail =
      (params.customerEmail || '').trim() ||
      (authUser.email || '').trim() ||
      (typeof siteConfig.email === 'string' ? siteConfig.email.trim() : '') ||
      'not-provided@amaas.xyz';

    const safeCustomerPhone =
      (params.customerPhone || '').trim() ||
      validation.normalizedSender ||
      (typeof siteConfig.phone === 'string' ? siteConfig.phone.trim() : '') ||
      'Not provided';

    const safeServiceName =
      (params.serviceName || '').trim() ||
      (siteBusinessName ? `GoAMAAS Website (${siteBusinessName})` : 'GoAMAAS Service');

    const safePlanTier = resolvedPlanTier || 'GoAMAAS Website';

    const isWebsiteTarget =
      params.serviceType === 'website_subscription' || params.serviceType === 'website_package';

    emitPaymentDiagnostic({
      stage: 'PAYMENT_REQUEST_INSERT_STARTED',
      httpStatus: null,
      errorCode: null,
      operation: 'INSERT_RETURNING',
      table: 'payment_requests',
      requestId: null,
      projectRef: supabaseProjectRef,
      hasUserId: Boolean(authUser.id),
      hasWebsiteId: isWebsiteTarget && UUID_REGEX.test(resolvedServiceId),
    });

    const insertPayload = buildClientPaymentRequestInsertPayload({
      userId: authUser.id,
      storeId: validStoreId,
      customerName: safeCustomerName,
      customerPhone: safeCustomerPhone,
      customerEmail: safeCustomerEmail,
      serviceType: params.serviceType,
      serviceId: resolvedServiceId,
      serviceName: safeServiceName,
      planTier: safePlanTier,
      amount: submittedAmount,
      paymentMethod: params.paymentMethod,
      transactionId: canonicalTrxId,
      senderNumber: validation.normalizedSender,
      bankName: params.bankName,
      bankAccountName: params.bankAccountName,
      bankReference: canonicalBankRef,
    });

    const { data, error, status } = await supabase
      .from('payment_requests')
      .insert(insertPayload)
      .select(PAYMENT_REQUEST_CLIENT_CONFIRM_SELECT)
      .single();

    if (error) {
      emitPaymentDiagnostic({
        stage: 'PAYMENT_REQUEST_INSERT_FAILED',
        httpStatus: typeof status === 'number' ? status : null,
        errorCode: error.code || 'INSERT_ERROR',
        operation: 'INSERT_RETURNING',
        table: 'payment_requests',
        requestId: null,
        projectRef: supabaseProjectRef,
        hasUserId: Boolean(authUser.id),
        hasWebsiteId: isWebsiteTarget && UUID_REGEX.test(resolvedServiceId),
      });

      if (error.code === '23505') {
        const errMsg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
        if (errMsg.includes('uq_payment_requests_pending_user_service')) {
          return {
            data: null,
            error: new Error('A payment request for this service is already pending admin verification.'),
          };
        }
        if (
          errMsg.includes('uq_payment_requests_active_transaction_id') ||
          errMsg.includes('uq_payment_requests_active_bank_reference')
        ) {
          return {
            data: null,
            error: new Error(
              `Transaction ID "${canonicalTrxId}" has already been submitted and is pending or approved.`
            ),
          };
        }
        return {
          data: null,
          error: new Error('Duplicate payment request or Transaction ID detected.'),
        };
      }
      return { data: null, error: new Error(error.message || 'Failed to submit payment request to database') };
    }

    const insertedRow = data as RawPaymentRequestRow | null;
    if (
      !insertedRow ||
      !UUID_REGEX.test(String(insertedRow.id || '')) ||
      insertedRow.status !== 'pending'
    ) {
      emitPaymentDiagnostic({
        stage: 'PAYMENT_REQUEST_INSERT_FAILED',
        httpStatus: typeof status === 'number' ? status : null,
        errorCode: 'UNCONFIRMED_ROW',
        operation: 'INSERT_RETURNING',
        table: 'payment_requests',
        requestId: null,
        projectRef: supabaseProjectRef,
        hasUserId: Boolean(authUser.id),
        hasWebsiteId: isWebsiteTarget && UUID_REGEX.test(resolvedServiceId),
      });
      return {
        data: null,
        error: new Error('Failed to confirm payment request creation in database. Please retry.'),
      };
    }

    emitPaymentDiagnostic({
      stage: 'PAYMENT_REQUEST_INSERT_SUCCEEDED',
      httpStatus: typeof status === 'number' ? status : 201,
      errorCode: null,
      operation: 'INSERT_RETURNING',
      table: 'payment_requests',
      requestId: insertedRow.id,
      projectRef: supabaseProjectRef,
      hasUserId: Boolean(authUser.id),
      hasWebsiteId: isWebsiteTarget && UUID_REGEX.test(resolvedServiceId),
    });

    return { data: insertedRow, error: null };
  } catch (err: unknown) {
    emitPaymentDiagnostic({
      stage: 'PAYMENT_REQUEST_INSERT_FAILED',
      httpStatus: null,
      errorCode: 'INSERT_EXCEPTION',
      operation: 'INSERT_RETURNING',
      table: 'payment_requests',
      requestId: null,
      projectRef: supabaseProjectRef,
      hasUserId: Boolean(params.userId),
      hasWebsiteId:
        (params.serviceType === 'website_subscription' ||
          params.serviceType === 'website_package') &&
        UUID_REGEX.test((params.serviceId || '').trim()),
    });
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to submit payment request'),
    };
  }
}

export async function fetchPaymentRequestByIdFromDb(
  requestId: string
): Promise<{ data: RawPaymentRequestRow | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: new Error('Supabase not configured') };
  }
  const cleanId = (requestId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    return { data: null, error: new Error('Invalid payment request ID format') };
  }
  try {
    const { data, error } = await supabase
      .from('payment_requests')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle();
    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to load payment request') };
    }
    return { data: (data as RawPaymentRequestRow | null) || null, error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to load payment request'),
    };
  }
}

export async function adminApprovePaymentInDb(
  requestId: string,
  notes?: string
): Promise<AdminPaymentApprovalRpcResult> {
  if (!isSupabaseConfigured || !supabase) {
    const err = new Error('Supabase not configured');
    return { success: false, message: err.message, error: err };
  }
  const cleanRequestId = (requestId || '').trim();
  if (!cleanRequestId || !UUID_REGEX.test(cleanRequestId)) {
    const err = new Error('Invalid payment request ID format');
    return { success: false, code: 'INVALID_REQUEST_ID', message: err.message, error: err };
  }
  try {
    const { revalidateAdminBeforeAction } = await import('./adminSecurity');
    const precheck = await revalidateAdminBeforeAction({
      action: 'admin_approve_payment',
      targetType: 'payment_request',
      targetId: cleanRequestId,
      requireAal2: true,
    });
    if (!precheck.allowed) {
      const msg =
        precheck.errorMessage ||
        'Verified TOTP multi-factor authenticator verification (AAL2) is required.';
      const code =
        precheck.mfaRequirement === 'mfa_setup_required'
          ? 'MFA_SETUP_REQUIRED'
          : precheck.mfaRequirement === 'mfa_aal2_required'
            ? 'MFA_REQUIRED'
            : 'FORBIDDEN_ADMIN_REQUIRED';
      return { success: false, code, message: msg, error: new Error(msg) };
    }

    const apiRes = await callServerAdminWebsiteActionApi({
      action: 'approve_payment',
      requestId: cleanRequestId,
      notes: (notes || '').trim() || undefined,
    });
    if (apiRes.handled) {
      if (!apiRes.success) {
        return {
          success: false,
          code: apiRes.code || 'APPROVE_FAILED',
          message: apiRes.message,
          error: new Error(apiRes.message),
        };
      }
      return {
        success: true,
        code: apiRes.code || 'APPROVED',
        message: apiRes.message || 'Payment approved successfully.',
        requestId: apiRes.requestId || cleanRequestId,
        websiteId: apiRes.websiteId,
        autoPublished: apiRes.autoPublished,
        deploymentStatus: apiRes.deploymentStatus as SubscribedWebsite['deploymentStatus'],
        currentPeriodEnd: apiRes.currentPeriodEnd,
        gracePeriodEnd: apiRes.gracePeriodEnd,
        error: null,
      };
    }

    const failClosedMsg =
      apiRes.message ||
      'Server-side administrative action endpoint (/api/admin-website-action) is unavailable. Payment approval aborted fail-closed.';
    return {
      success: false,
      code: apiRes.code || 'ADMIN_API_UNREACHABLE',
      message: failClosedMsg,
      error: new Error(failClosedMsg),
    };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error('Failed to approve payment');
    return { success: false, code: 'EXCEPTION', message: error.message, error };
  }
}

export async function adminRejectPaymentInDb(requestId: string, reason: string): Promise<{ success: boolean; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: false, error: new Error('Supabase not configured') };
  }
  const cleanRequestId = (requestId || '').trim();
  if (!cleanRequestId || !UUID_REGEX.test(cleanRequestId)) {
    return { success: false, error: new Error('Invalid payment request ID format') };
  }
  const cleanReason = (reason || '').trim();
  if (!cleanReason) {
    return { success: false, error: new Error('Please provide a reason for rejecting this payment request.') };
  }
  try {
    const { revalidateAdminBeforeAction } = await import('./adminSecurity');
    const precheck = await revalidateAdminBeforeAction({
      action: 'admin_reject_payment',
      targetType: 'payment_request',
      targetId: cleanRequestId,
      requireAal2: true,
    });
    if (!precheck.allowed) {
      return {
        success: false,
        error: new Error(
          precheck.errorMessage ||
            'Verified TOTP multi-factor authenticator verification (AAL2) is required.'
        ),
      };
    }

    const apiRes = await callServerAdminWebsiteActionApi({
      action: 'reject_payment',
      requestId: cleanRequestId,
      reason: cleanReason,
    });
    if (apiRes.handled) {
      return {
        success: apiRes.success,
        error: apiRes.success ? null : new Error(apiRes.message),
      };
    }

    return {
      success: false,
      error: new Error(
        apiRes.message ||
          'Server-side administrative action endpoint (/api/admin-website-action) is unavailable. Payment rejection aborted fail-closed.'
      ),
    };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err : new Error('Failed to reject payment') };
  }
}

// ==============================================================================
// Supabase Storage API for Website Media Assets ('website-assets' bucket)
// ==============================================================================

export const WEBSITE_ASSETS_BUCKET = 'website-assets';
export const MAX_WEBSITE_ASSET_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_WEBSITE_ASSET_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Resizes and compresses an image in the browser to a compact WebP/JPEG data URL (<= ~115 KB)
 * strictly for pre-authentication local previews or when the Storage bucket is confirmed
 * unprovisioned on a project, preventing multi-megabyte raw base64 blobs from ever entering state or DB.
 */
export async function compressImageFileToCompactDataUrl(
  file: File,
  opts?: { maxWidth?: number; maxHeight?: number; maxChars?: number }
): Promise<string> {
  const binaryCheck = await validateImageFileBinaryAndExtension(file, 10 * 1024 * 1024);
  if (!binaryCheck.ok) {
    throw new Error(binaryCheck.error);
  }
  const rawDataUrl = sanitizeImageUrl(await readFileAsDataUrl(file));
  if (!rawDataUrl) {
    throw new Error('Blocked unsafe or non-raster image data URI.');
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  const maxWidth = opts?.maxWidth ?? 1280;
  const maxHeight = opts?.maxHeight ?? 960;
  const maxChars = opts?.maxChars ?? 155_000;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width || 800;
        let height = img.naturalHeight || img.height || 600;
        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        const preferredMime = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
        let quality = 0.82;
        let candidate = canvas.toDataURL(preferredMime, quality);
        if (!candidate.startsWith('data:image/')) {
          candidate = canvas.toDataURL('image/jpeg', quality);
        }

        while (candidate.length > maxChars && quality > 0.42) {
          quality = Math.round((quality - 0.12) * 100) / 100;
          candidate = canvas.toDataURL('image/jpeg', quality);
        }

        const safeCandidate = sanitizeImageUrl(candidate);
        resolve(safeCandidate && safeCandidate.length < rawDataUrl.length ? safeCandidate : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

/**
 * Verifies whether a public Supabase Storage bucket exists on the configured project.
 *
 * IMPORTANT: Never use `supabase.storage.getBucket()` or `listBuckets()` with an `anon`
 * or `authenticated` key — `storage.buckets` enforces RLS with no client SELECT policy,
 * causing `/storage/v1/bucket/:id` to return `404 Bucket not found (NoSuchBucket)` even
 * when the bucket exists. Probing the public object endpoint resolves bucket existence
 * accurately (`NoSuchKey` / `Object not found` = bucket exists; `NoSuchBucket` = missing).
 */
export async function checkPublicStorageBucketExists(
  bucketId: string = WEBSITE_ASSETS_BUCKET
): Promise<{ exists: boolean; indeterminate?: boolean; projectRef: string; code?: string }> {
  const cleanBase = supabaseUrl.replace(/\/+$/, '');
  if (!cleanBase) {
    return { exists: false, indeterminate: true, projectRef: supabaseProjectRef };
  }
  try {
    const probeUrl = `${cleanBase}/storage/v1/object/public/${encodeURIComponent(bucketId)}/__bucket_probe__`;
    const resp = await fetch(probeUrl, { method: 'GET' });
    if (resp.ok) {
      return { exists: true, projectRef: supabaseProjectRef, code: 'OK' };
    }
    const body = (await resp.json().catch(() => null)) as
      | { code?: string; error?: string; message?: string; statusCode?: string }
      | null;
    const errCode = (body?.code || '').trim();
    const lowerMsg = (body?.message || body?.error || '').trim().toLowerCase();

    if (errCode === 'NoSuchKey' || lowerMsg === 'object not found' || body?.error === 'not_found') {
      return { exists: true, projectRef: supabaseProjectRef, code: errCode || 'NoSuchKey' };
    }
    if (errCode === 'NoSuchBucket' || lowerMsg === 'bucket not found') {
      return { exists: false, projectRef: supabaseProjectRef, code: 'NoSuchBucket' };
    }
    return { exists: true, indeterminate: true, projectRef: supabaseProjectRef, code: errCode || undefined };
  } catch {
    return { exists: true, indeterminate: true, projectRef: supabaseProjectRef };
  }
}

export function classifyWebsiteStorageUploadError(
  uploadErr: unknown,
  opts?: { bucketConfirmedMissing?: boolean; projectRef?: string }
): Error {
  const errObj =
    typeof uploadErr === 'object' && uploadErr !== null
      ? (uploadErr as {
          message?: string;
          code?: string;
          statusCode?: string | number;
          status?: number;
        })
      : {};

  const rawMessage = typeof errObj.message === 'string' ? errObj.message.trim() : '';
  const lowerMsg = rawMessage.toLowerCase();
  const errCode = typeof errObj.code === 'string' ? errObj.code.trim() : '';
  const statusCodeStr =
    errObj.statusCode !== undefined && errObj.statusCode !== null ? String(errObj.statusCode).trim() : '';
  const httpStatus = typeof errObj.status === 'number' ? errObj.status : NaN;

  // 1. Permission, authentication, or Row-Level Security errors must NEVER be reported as a missing bucket
  if (
    statusCodeStr === '401' ||
    statusCodeStr === '403' ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    errCode === 'AccessDenied' ||
    errCode === 'Unauthorized' ||
    errCode === 'InvalidJWT' ||
    lowerMsg.includes('row-level security') ||
    lowerMsg.includes('permission denied') ||
    lowerMsg.includes('unauthorized') ||
    lowerMsg.includes('not authorized') ||
    lowerMsg.includes('access denied') ||
    lowerMsg.includes('forbidden') ||
    lowerMsg.includes('jwt')
  ) {
    return new Error(
      'Upload permission denied by Storage security policy. Please ensure you are signed in with an active account and try again.'
    );
  }

  // 2. File size & MIME type limits enforced by bucket configuration
  if (
    statusCodeStr === '413' ||
    httpStatus === 413 ||
    errCode === 'EntityTooLarge' ||
    lowerMsg.includes('exceeded the maximum allowed size') ||
    lowerMsg.includes('payload too large')
  ) {
    return new Error('Image exceeds the 5 MB maximum upload size. Please choose a smaller image.');
  }

  if (
    statusCodeStr === '415' ||
    httpStatus === 415 ||
    errCode === 'InvalidMimeType' ||
    lowerMsg.includes('mime type')
  ) {
    return new Error('Unsupported file type. Please upload PNG, JPG, WEBP, GIF, or AVIF images.');
  }

  // 3. Missing bucket — ONLY when structured NoSuchBucket / exact "bucket not found" AND confirmed absent via public probe
  const looksLikeMissingBucket =
    errCode === 'NoSuchBucket' || lowerMsg === 'bucket not found';

  if (looksLikeMissingBucket) {
    if (opts?.bucketConfirmedMissing) {
      const refLabel = opts.projectRef || supabaseProjectRef || 'unknown-project';
      return new Error(
        `Supabase Storage bucket "${WEBSITE_ASSETS_BUCKET}" is not yet provisioned on Supabase project "${refLabel}".`
      );
    }
    return new Error(
      'Unable to complete Storage upload under current session permissions. Please refresh your sign-in session and try again.'
    );
  }

  return new Error(rawMessage || 'Failed to upload image to Supabase Storage');
}

export async function uploadWebsiteAssetToStorage(params: {
  file: File;
  folder: 'logos' | 'heroes' | 'banners' | 'products' | 'categories' | 'sections' | 'blog';
  websiteId?: string;
  storeId?: string;
}): Promise<{ publicUrl: string | null; storagePath?: string; usedCompactFallback?: boolean; error: Error | null }> {
  const { file, folder, websiteId, storeId } = params;
  if (!file || file.size <= 0) {
    return { publicUrl: null, error: new Error('Please choose a non-empty image file.') };
  }
  if (file.size > MAX_WEBSITE_ASSET_BYTES) {
    return {
      publicUrl: null,
      error: new Error('Image exceeds the 5 MB maximum upload size. Please choose a smaller image.'),
    };
  }
  const mime = (file.type || '').toLowerCase().trim();
  if (!ALLOWED_WEBSITE_ASSET_MIMES.has(mime)) {
    return {
      publicUrl: null,
      error: new Error('Unsupported file type. Please upload PNG, JPG, WEBP, GIF, or AVIF images.'),
    };
  }
  const binaryCheck = await validateImageFileBinaryAndExtension(file, MAX_WEBSITE_ASSET_BYTES);
  if (!binaryCheck.ok) {
    return {
      publicUrl: null,
      error: new Error(binaryCheck.error),
    };
  }

  // Offline demo mode only (when Supabase credentials are not configured)
  if (!isSupabaseConfigured || !supabase) {
    try {
      const dataUrl = await compressImageFileToCompactDataUrl(file);
      return { publicUrl: dataUrl, usedCompactFallback: true, error: null };
    } catch (err: unknown) {
      return {
        publicUrl: null,
        error: err instanceof Error ? err : new Error('Failed to load local preview image'),
      };
    }
  }

  try {
    const authState = await ensureActiveSupabaseSession();
    if (authState.error || !authState.session?.access_token || !authState.user) {
      return {
        publicUrl: null,
        error:
          authState.error ||
          new Error('Authentication required: please sign in to upload website assets.'),
      };
    }

    const ownerUid = authState.session.user?.id || authState.user.id;

    const rawName = (file.name || 'image.png').toLowerCase();
    const dotIdx = rawName.lastIndexOf('.');
    const rawExt = dotIdx >= 0 ? rawName.slice(dotIdx + 1) : 'png';
    const safeExt = rawExt.replace(/[^a-z0-9]/g, '').slice(0, 6) || 'png';
    const rawBase = dotIdx >= 0 ? rawName.slice(0, dotIdx) : rawName;
    const safeBase =
      rawBase
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 36) || 'asset';

    const cleanScope =
      (websiteId && UUID_REGEX.test(websiteId.trim()) ? websiteId.trim() : '') ||
      (storeId && UUID_REGEX.test(storeId.trim()) ? storeId.trim() : 'general');
    const rand = Math.random().toString(36).slice(2, 8);
    // Strict owner-first folder structure: <auth.uid()>/<scope>/<folder>/<timestamp>-<rand>-<name>.<ext>
    const storagePath = `${ownerUid}/${cleanScope}/${folder}/${Date.now()}-${rand}-${safeBase}.${safeExt}`;

    const { error: uploadErr } = await supabase.storage
      .from(WEBSITE_ASSETS_BUCKET)
      .upload(storagePath, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: mime === 'image/jpg' ? 'image/jpeg' : mime,
      });

    if (uploadErr) {
      const errCode = (uploadErr as { code?: string }).code || '';
      const lowerMsg = (uploadErr.message || '').trim().toLowerCase();
      let bucketConfirmedMissing = false;

      if (errCode === 'NoSuchBucket' || lowerMsg === 'bucket not found') {
        const probe = await checkPublicStorageBucketExists(WEBSITE_ASSETS_BUCKET);
        bucketConfirmedMissing = !probe.exists && !probe.indeterminate;
      }

      // Strictly when the Storage bucket itself is confirmed unprovisioned on the connected project
      // (never on 401/403 RLS errors), store a compact resized WebP/JPEG so uploads persist cleanly
      // without storing large raw base64 blobs.
      if (bucketConfirmedMissing) {
        try {
          const compactUrl = await compressImageFileToCompactDataUrl(file);
          return {
            publicUrl: compactUrl,
            usedCompactFallback: true,
            error: null,
          };
        } catch {
          // Fall through to structured error classification below if canvas compression fails
        }
      }

      return {
        publicUrl: null,
        error: classifyWebsiteStorageUploadError(uploadErr, {
          bucketConfirmedMissing,
          projectRef: supabaseProjectRef,
        }),
      };
    }

    const { data: pubData } = supabase.storage.from(WEBSITE_ASSETS_BUCKET).getPublicUrl(storagePath);
    if (!pubData?.publicUrl) {
      return {
        publicUrl: null,
        error: new Error('Image uploaded, but public URL could not be generated.'),
      };
    }

    return {
      publicUrl: pubData.publicUrl,
      storagePath,
      error: null,
    };
  } catch (err: unknown) {
    return {
      publicUrl: null,
      error: err instanceof Error ? err : new Error('Unexpected error uploading image to Supabase Storage'),
    };
  }
}

export async function deleteWebsiteAssetFromStorage(
  publicUrlOrPath: string
): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !publicUrlOrPath) {
    return { error: null };
  }
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { error: new Error('Authentication required') };
    }

    const marker = `/object/public/${WEBSITE_ASSETS_BUCKET}/`;
    const markerIdx = publicUrlOrPath.indexOf(marker);
    const objectPath =
      markerIdx >= 0
        ? decodeURIComponent(publicUrlOrPath.slice(markerIdx + marker.length).split('?')[0])
        : publicUrlOrPath.replace(/^\/+/, '');

    if (!objectPath || !objectPath.startsWith(`${user.id}/`)) {
      return { error: null };
    }

    const { error } = await supabase.storage.from(WEBSITE_ASSETS_BUCKET).remove([objectPath]);
    return { error: error ? new Error(error.message) : null };
  } catch (err: unknown) {
    return { error: err instanceof Error ? err : new Error('Failed to delete storage asset') };
  }
}

// ==============================================================================
// Subscribed Websites Management API (Database-First Multi-Tenant Integration)
// ==============================================================================

// Columns restricted to database defaults, triggers, and SECURITY DEFINER RPCs.
// Authenticated merchant INSERT payloads MUST NEVER include any of these columns.
export const SUBSCRIBED_WEBSITES_RESTRICTED_INSERT_COLUMNS = [
  'currency',
  'subscribed_at',
  'current_period_end',
  'grace_period_end',
  'deployment_status',
  'resource_usage',
  'created_at',
  'payment_status',
  'updated_at',
  'notes',
] as const;

// Least-privilege columns permitted for authenticated merchant INSERT across all schema revisions.
// Plan/billing fields (plan_tier, monthly_fee) and lifecycle/audit fields are intentionally omitted
// so PostgreSQL column defaults and protect_subscribed_website_security() populate them safely.
export const SUBSCRIBED_WEBSITES_MERCHANT_INSERT_COLUMNS = [
  'user_id',
  'store_id',
  'business_name',
  'niche',
  'subdomain',
  'full_domain',
  'template_id',
  'template_name',
  'status',
  'config',
] as const;

export type MerchantWebsiteInsertPayload = {
  user_id: string;
  store_id?: string;
  business_name: string;
  niche: string;
  subdomain: string;
  full_domain: string;
  template_id: string;
  template_name: string;
  status: 'active';
  config: Record<string, any>;
};

export function sanitizeWebsiteConfigForInsert(rawConfig: Record<string, any> | undefined): Record<string, any> {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return {};
  }
  const restrictedSet = new Set<string>(SUBSCRIBED_WEBSITES_RESTRICTED_INSERT_COLUMNS);
  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(rawConfig)) {
    if (restrictedSet.has(key) || key === '__privateWorkspace') continue;
    if (value !== undefined) {
      cleaned[key] =
        key === 'checkoutSettings' && value && typeof value === 'object'
          ? sanitizeCheckoutSettingsForPublic(value as MerchantCheckoutSettings)
          : key === 'businessWorkspace' && value && typeof value === 'object'
            ? sanitizePublicBusinessWorkspace(value)
            : value;
    }
  }
  return embedPublicStorefrontMetaInConfig(cleaned);
}

export function buildMerchantWebsiteInsertPayload(params: {
  userId: string;
  businessName: string;
  niche: string;
  subdomain: string;
  storeId?: string;
  templateId?: string;
  templateName?: string;
  config?: Record<string, any>;
}): { payload: MerchantWebsiteInsertPayload | null; cleanSubdomain: string; error: Error | null } {
  const trimmedUserId = (params.userId || '').trim();
  if (!UUID_REGEX.test(trimmedUserId)) {
    return {
      payload: null,
      cleanSubdomain: '',
      error: new Error('Authentication required: invalid user session identifier.'),
    };
  }

  const trimmedBusinessName = (params.businessName || '').trim();
  if (!trimmedBusinessName) {
    return {
      payload: null,
      cleanSubdomain: '',
      error: new Error('Business name is required to create a website.'),
    };
  }

  const subValidation = validateSubdomainFormat(params.subdomain);
  if (!subValidation.valid) {
    return {
      payload: null,
      cleanSubdomain: subValidation.clean,
      error: new Error(subValidation.reason || 'Invalid subdomain format'),
    };
  }
  const cleanSubdomain = subValidation.clean;

  const payload: MerchantWebsiteInsertPayload = {
    user_id: trimmedUserId,
    business_name: trimmedBusinessName,
    niche: (params.niche || 'ecommerce').trim(),
    subdomain: cleanSubdomain,
    full_domain: `${cleanSubdomain}.amaas.xyz`,
    template_id: (params.templateId || 'tpl-modern-business').trim() || 'tpl-modern-business',
    template_name: (params.templateName || 'Modern Executive').trim() || 'Modern Executive',
    status: 'active',
    config: sanitizeWebsiteConfigForInsert(params.config),
  };

  if (params.storeId && UUID_REGEX.test(params.storeId.trim())) {
    payload.store_id = params.storeId.trim();
  }

  // Runtime defense-in-depth: guarantee restricted columns can never leak into merchant INSERT
  const allowedSet = new Set<string>(SUBSCRIBED_WEBSITES_MERCHANT_INSERT_COLUMNS);
  for (const key of Object.keys(payload)) {
    if (!allowedSet.has(key)) {
      delete (payload as Record<string, unknown>)[key];
    }
  }

  return { payload, cleanSubdomain, error: null };
}

export function mapDatabaseRowToSubscribedWebsite(row: any): SubscribedWebsite {
  const config = (row.config as Record<string, any>) || {};
  const storefrontMeta = extractPublicStorefrontMeta(config);
  const draftRaw =
    config.draft && typeof config.draft === 'object' && !Array.isArray(config.draft)
      ? (config.draft as WebsiteEditableFields)
      : undefined;
  const hasDraft = Boolean(draftRaw && Object.keys(draftRaw).length > 0);
  const cleanSubdomain = (row.subdomain || '').toLowerCase().trim();
  const fullDomain = row.full_domain || `${cleanSubdomain}.amaas.xyz`;
  const productCatalogMeta =
    config.productCatalogMeta &&
    typeof config.productCatalogMeta === 'object' &&
    !Array.isArray(config.productCatalogMeta)
      ? config.productCatalogMeta
      : undefined;

  return {
    id: row.id,
    userId: row.user_id,
    storeId: row.store_id || '',
    businessName: row.business_name || 'Business',
    ownerName: config.ownerName || 'Store Owner',
    email: config.email || '',
    phone: config.phone || '',
    niche: (row.niche as any) || 'ecommerce',
    nicheLabel: storefrontMeta.nicheLabel || row.template_name || 'Business Storefront',
    templateId: row.template_id || config.templateId || 'tpl-modern-business',
    templateName: row.template_name || 'Modern Executive',
    subdomain: cleanSubdomain,
    fullDomainUrl: fullDomain,
    customDomain: storefrontMeta.customDomain,
    brandColor: config.brandColor || '#2563EB',
    logoUrl: config.logoUrl || undefined,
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
    address: config.address || '',
    headline: config.headline || 'Welcome to our official website',
    subheadline: config.subheadline || 'Explore our catalog and connect with our team.',
    aboutText: config.aboutText || '',
    servicesOrProducts: Array.isArray(config.servicesOrProducts)
      ? config.servicesOrProducts
      : Array.isArray(config.items)
      ? config.items
      : [],
    productCatalogMeta,
    productCategories: Array.isArray(config.productCategories)
      ? config.productCategories
      : storefrontMeta.productCategories,
    whatsappNumber: config.whatsappNumber ?? config.phone ?? '',
    socialLinks: storefrontMeta.socialLinks,
    customLinks: storefrontMeta.customLinks || [],
    sections: storefrontMeta.sections,
    themeSettings: storefrontMeta.themeSettings,
    blogConfig: config.blogConfig
      ? normalizeWebsiteBlogConfig(config.blogConfig)
      : storefrontMeta.blogConfig,
    blogPosts: Array.isArray(config.blogPosts)
      ? config.blogPosts
      : storefrontMeta.blogPosts || [],
    checkoutSettings:
      config.checkoutSettings && typeof config.checkoutSettings === 'object'
        ? sanitizeCheckoutSettingsForPublic(config.checkoutSettings as MerchantCheckoutSettings)
        : storefrontMeta.checkoutSettings,
    businessWorkspace: sanitizePublicBusinessWorkspace(
      config.businessWorkspace || storefrontMeta.businessWorkspace
    ),
    hasUnpublishedDraft: hasDraft,
    draftConfig: hasDraft ? draftRaw : undefined,
    planName: row.plan_tier || 'GoAMAAS Website',
    monthlyFee: Number(row.monthly_fee) || 600,
    subscriptionStatus: (row.status as SubscribedWebsite['subscriptionStatus']) || 'active',
    paymentStatus: (row.payment_status as SubscribedWebsite['paymentStatus']) || 'pending',
    deploymentStatus:
      (row.deployment_status as SubscribedWebsite['deploymentStatus']) || 'deploying',
    sslStatus: 'active',
    subscribedAt: row.subscribed_at ? new Date(row.subscribed_at).toISOString() : undefined,
    currentPeriodEnd: row.current_period_end
      ? new Date(row.current_period_end).toISOString()
      : undefined,
    nextBillingDate: row.current_period_end
      ? new Date(row.current_period_end).toISOString().split('T')[0]
      : '',
    gracePeriodEndsAt: row.grace_period_end ? new Date(row.grace_period_end).toISOString() : undefined,
    createdAt: row.created_at
      ? new Date(row.created_at).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0],
    lastUpdatedAt: row.updated_at
      ? new Date(row.updated_at).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0],
    resourceUsage: (row.resource_usage as WebsiteResourceUsage) || {
      pagesCount: 1,
      pagesLimit: 10,
      storageUsedMb: 0,
      storageLimitMb: 1024,
      bandwidthUsedGb: 0,
      bandwidthLimitGb: 25,
      monthlyUpdatesUsed: 0,
      monthlyUpdatesLimit: 999,
    },
    notes: row.notes,
  };
}

export async function createSubscribedWebsiteInDb(params: {
  expectedUserId?: string;
  businessName: string;
  niche: string;
  subdomain: string;
  storeId?: string;
  templateId?: string;
  templateName?: string;
  config: Record<string, any>;
}): Promise<{ data: SubscribedWebsite | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: new Error('Supabase client is not configured') };
  }
  try {
    let {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) {
      const refreshed = await supabase.auth.refreshSession();
      session = refreshed.data.session;
    }

    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr || !user || !session?.access_token) {
      return {
        data: null,
        error: new Error('Authentication required: please sign in to save your website.'),
      };
    }

    if (session.user?.id && session.user.id !== user.id) {
      const refreshed = await supabase.auth.refreshSession();
      session = refreshed.data.session;
      if (!session?.access_token || session.user?.id !== user.id) {
        return {
          data: null,
          error: new Error('Your login session changed. Please sign in again and retry.'),
        };
      }
    }

    const ownershipCheck = validateClientWriteSessionOwnership({
      authUserId: user.id,
      authUserEmail: user.email,
      expectedUserId: params.expectedUserId,
      actionLabel: 'website creation',
    });
    if (!ownershipCheck.allowed) {
      emitPaymentDiagnostic({
        stage: 'CLIENT_SESSION_MISMATCH_BLOCKED',
        httpStatus: 403,
        errorCode: ownershipCheck.code || 'SESSION_MISMATCH',
        operation: 'INSERT_PRECHECK',
        table: 'subscribed_websites',
        requestId: null,
        projectRef: supabaseProjectRef,
        hasUserId: Boolean(user.id),
        hasWebsiteId: false,
        originLayer: 'session_check',
      });
      return {
        data: null,
        error: new Error(ownershipCheck.message || 'Active session account mismatch.'),
      };
    }

    const { payload, cleanSubdomain, error: buildErr } = buildMerchantWebsiteInsertPayload({
      userId: user.id,
      businessName: params.businessName,
      niche: params.niche,
      subdomain: params.subdomain,
      storeId: params.storeId,
      templateId: params.templateId,
      templateName: params.templateName,
      config: params.config,
    });

    if (buildErr || !payload) {
      return { data: null, error: buildErr || new Error('Invalid website creation payload') };
    }

    let { data, error } = await supabase
      .from('subscribed_websites')
      .insert(payload)
      .select('*')
      .single();

    // If an admin updated service_pricing_catalog.price_bdt away from the table's column default (600),
    // passing NULL for plan_tier/monthly_fee lets protect_subscribed_website_security() auto-populate
    // the authoritative catalog fee & label without ever touching restricted lifecycle/payment columns.
    if (error && /invalid monthly_fee/i.test(error.message || '')) {
      const catalogDeferredPayload: Record<string, any> = {
        ...payload,
        plan_tier: null,
        monthly_fee: null,
      };
      const retryRes = await supabase
        .from('subscribed_websites')
        .insert(catalogDeferredPayload)
        .select('*')
        .single();
      data = retryRes.data;
      error = retryRes.error;
    }

    if (error) {
      const msg = error.message || 'Database error creating website';
      if (
        error.code === '23505' ||
        /duplicate key|unique constraint|subscribed_websites_subdomain_key|idx_subscribed_websites_subdomain/i.test(
          msg
        )
      ) {
        return {
          data: null,
          error: new Error(
            `The subdomain "${cleanSubdomain}" is already registered. Please choose another subdomain.`
          ),
        };
      }
      if (error.code === '42501' || /permission denied/i.test(msg)) {
        return {
          data: null,
          error: new Error(
            `Website creation was rejected by database permissions (${msg}). Please verify your account session and store permissions.`
          ),
        };
      }
      return { data: null, error: new Error(msg) };
    }

    if (!data) {
      return { data: null, error: new Error('Failed to create website: no record returned from database') };
    }

    const mapped = mapDatabaseRowToSubscribedWebsite(data);
    return { data: mapped, error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Unexpected error while creating website in database'),
    };
  }
}

export async function fetchUserSubscribedWebsitesFromDb(): Promise<{ data: SubscribedWebsite[] | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  const client = supabase;
  const cooldownRemaining = getCooldownRemainingSec('supabase:rest:subscribed_websites');
  if (cooldownRemaining > 0) {
    return {
      data: null,
      error: new Error(formatRateLimitWaitMessage(cooldownRemaining, 'website list requests')),
    };
  }
  return coalesceInFlight('supabase:read:subscribed_websites', async () => {
    try {
      const { data: { user } } = await client.auth.getUser();
      if (!user) {
        return { data: [], error: null };
      }

      const { data, error, status } = await client
        .from('subscribed_websites')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        if (status === 429) {
          setCooldown('supabase:rest:subscribed_websites', 10);
        }
        return { data: null, error: new Error(error.message || 'Failed to fetch websites') };
      }

      clearCooldown('supabase:rest:subscribed_websites');
      const mapped = (data || []).map(mapDatabaseRowToSubscribedWebsite);
      return { data: mapped, error: null };
    } catch (err: unknown) {
      return {
        data: null,
        error: err instanceof Error ? err : new Error('Unexpected error while loading websites from database'),
      };
    }
  });
}

export async function checkRemoteSubdomainAvailability(
  subdomain: string,
  excludeId?: string
): Promise<{ available: boolean; reason?: string; error?: Error | null }> {
  const subValidation = validateSubdomainFormat(subdomain);
  if (!subValidation.valid) {
    return { available: false, reason: subValidation.reason };
  }
  const clean = subValidation.clean;

  if (isSupabaseConfigured && supabase) {
    try {
      // If editing an existing draft website owned by the caller, allow its own current subdomain
      if (excludeId && UUID_REGEX.test(excludeId.trim())) {
        const { data: ownRow } = await supabase
          .from('subscribed_websites')
          .select('id, subdomain')
          .eq('id', excludeId.trim())
          .maybeSingle();
        if (ownRow && (ownRow.subdomain || '').toLowerCase().trim() === clean) {
          return { available: true };
        }
      }

      const { data: rpcData, error: rpcError } = await supabase.rpc('check_subdomain_availability', {
        p_subdomain: clean,
      });

      if (!rpcError && rpcData && typeof rpcData === 'object') {
        const res = rpcData as { available: boolean; reason?: string };
        return { available: Boolean(res.available), reason: res.reason };
      }

      if (rpcError) {
        return {
          available: false,
          reason: 'Could not verify subdomain uniqueness with database. Please try again.',
          error: new Error(rpcError.message),
        };
      }
    } catch (err) {
      console.warn('[GoAMAAS] Remote subdomain check warning:', err);
      return {
        available: false,
        reason: 'Could not verify subdomain uniqueness with database. Please try again.',
        error: err instanceof Error ? err : new Error('Network error during subdomain check'),
      };
    }
  }

  return { available: true };
}

// ==============================================================================
// Public Multi-Tenant Subdomain Resolution API
// ==============================================================================
function isPublicSitePayloadActiveAndUnexpired(site: Record<string, any> | null | undefined): {
  allowed: boolean;
  expired: boolean;
} {
  if (!site || typeof site !== 'object') {
    return { allowed: false, expired: false };
  }
  const subStatus = String(site.subscriptionStatus || site.status || '');
  const payStatus = String(site.paymentStatus || site.payment_status || '');
  const depStatus = String(site.deploymentStatus || site.deployment_status || '');
  const periodEndRaw = site.currentPeriodEnd || site.current_period_end || '';
  const periodEndMs = periodEndRaw ? Date.parse(String(periodEndRaw)) : NaN;
  const nowMs = Date.now();

  const expired =
    subStatus === 'grace_period' ||
    subStatus === 'past_due' ||
    (Number.isFinite(periodEndMs) && periodEndMs <= nowMs);

  const allowed =
    !expired &&
    subStatus === 'active' &&
    (payStatus === '' || payStatus === 'paid') &&
    depStatus === 'live';

  return { allowed, expired };
}

export function normalizeResolvedPublicSitePayload(rawSite: Record<string, any>): Record<string, any> {
  const storefrontMeta = extractPublicStorefrontMeta(rawSite);
  const rawItems = Array.isArray(rawSite.servicesOrProducts) ? rawSite.servicesOrProducts : [];
  const visibleItems = rawItems.filter((item: any) => item && item.isVisible !== false);
  const rawBlogPosts = Array.isArray(rawSite.blogPosts)
    ? rawSite.blogPosts
    : Array.isArray(rawSite.blog_posts)
    ? rawSite.blog_posts
    : Array.isArray(storefrontMeta.blogPosts)
    ? storefrontMeta.blogPosts
    : [];
  const publishedBlogPosts = rawBlogPosts
    .map((p: any) => {
      if (!p || typeof p !== 'object') return null;
      if ('website_id' in p || 'cover_image_url' in p || 'published_at' in p || !('websiteId' in p)) {
        return mapDatabaseRowToWebsiteBlogPost(p);
      }
      return p;
    })
    .filter((p: any) => p && String(p.status || '').trim().toLowerCase() === 'published');
  const normalizedBlogConfig = resolveEffectiveStorefrontBlogConfig(
    [rawSite.blogConfig, rawSite.blog_config, storefrontMeta.blogConfig],
    publishedBlogPosts.length
  );
  const rawCheckoutSettings =
    rawSite.checkoutSettings ||
    rawSite.checkout_settings ||
    storefrontMeta.checkoutSettings;
  const resolvedCheckoutSettings =
    rawCheckoutSettings && typeof rawCheckoutSettings === 'object'
      ? sanitizeCheckoutSettingsForPublic(rawCheckoutSettings as MerchantCheckoutSettings)
      : undefined;

  return {
    ...rawSite,
    heroImageUrl: storefrontMeta.heroImageUrl || undefined,
    heroCtaText: storefrontMeta.heroCtaText || undefined,
    heroCtaLink: storefrontMeta.heroCtaLink || undefined,
    secondaryCtaText: storefrontMeta.secondaryCtaText || undefined,
    secondaryCtaLink: storefrontMeta.secondaryCtaLink || undefined,
    bannerImageUrl: storefrontMeta.bannerImageUrl || undefined,
    bannerTitle: storefrontMeta.bannerTitle || undefined,
    bannerSubtitle: storefrontMeta.bannerSubtitle || undefined,
    bannerCtaText: storefrontMeta.bannerCtaText || undefined,
    bannerCtaLink: storefrontMeta.bannerCtaLink || undefined,
    customDomain: storefrontMeta.customDomain || undefined,
    nicheLabel: storefrontMeta.nicheLabel || rawSite.nicheLabel || rawSite.templateName || 'Business Storefront',
    socialLinks: storefrontMeta.socialLinks,
    customLinks: storefrontMeta.customLinks || [],
    sections: storefrontMeta.sections,
    themeSettings: storefrontMeta.themeSettings,
    blogConfig: normalizedBlogConfig,
    blogPosts: publishedBlogPosts,
    ...(resolvedCheckoutSettings ? { checkoutSettings: resolvedCheckoutSettings } : {}),
    ...(Array.isArray(rawSite.productCategories)
      ? { productCategories: rawSite.productCategories }
      : storefrontMeta.productCategories !== undefined
      ? { productCategories: storefrontMeta.productCategories }
      : {}),
    servicesOrProducts: visibleItems,
  };
}

export async function fetchPublishedWebsiteBySubdomain(
  subdomain: string
): Promise<{ data: any | null; error: Error | null; notFound?: boolean; expired?: boolean }> {
  const subValidation = validateSubdomainFormat(subdomain);
  if (!subValidation.valid) {
    return { data: null, error: null, notFound: true };
  }
  const cleanSubdomain = subValidation.clean;

  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    // 1. Check server-side resolver API endpoint first if running in browser
    if (typeof window !== 'undefined') {
      try {
        const res = await fetch(
          `/api/resolve-tenant?subdomain=${encodeURIComponent(cleanSubdomain)}`,
          { cache: 'no-store' }
        );
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/json')) {
          const json = await res.json();
          if (res.ok && json && json.found === true && json.site) {
            const check = isPublicSitePayloadActiveAndUnexpired(json.site);
            if (!check.allowed) {
              return { data: null, error: null, notFound: true, expired: check.expired };
            }
            return { data: normalizeResolvedPublicSitePayload(json.site), error: null };
          }
          if (
            (res.status === 404 || res.status === 400) &&
            json &&
            json.found === false &&
            (json.subdomain === cleanSubdomain || res.status === 400)
          ) {
            return {
              data: null,
              error: null,
              notFound: true,
              expired: Boolean(json.expired),
            };
          }
        }
        // If /api/resolve-tenant is not mounted (HTML 404 on static SPA host) or returned 5xx,
        // fall through to the audited SECURITY DEFINER RPC below.
      } catch {
        // Fall back to audited SECURITY DEFINER RPC below
      }
    }

    // 2. Call the audited SECURITY DEFINER stored procedure (never direct table SELECT for anon)
    const { data: rpcData, error: rpcError } = await supabase.rpc('get_published_website_by_subdomain', {
      p_subdomain: cleanSubdomain,
    });

    if (rpcError) {
      return { data: null, error: new Error(rpcError.message || 'Failed to resolve subdomain') };
    }

    if (rpcData) {
      const res = rpcData as { found: boolean; site?: any; message?: string };
      if (res.found && res.site) {
        const check = isPublicSitePayloadActiveAndUnexpired(res.site);
        if (!check.allowed) {
          return { data: null, error: null, notFound: true, expired: check.expired };
        }
        const normalized = normalizeResolvedPublicSitePayload(res.site);
        if (normalized.id && UUID_REGEX.test(String(normalized.id))) {
          try {
            const { data: pubBlogRows, error: pubBlogErr } = await supabase
              .from('website_blog_posts')
              .select('id,website_id,title,slug,excerpt,content,cover_image_url,category,status,published_at,author_name,created_at,updated_at')
              .eq('website_id', normalized.id)
              .eq('status', 'published')
              .order('created_at', { ascending: false });
            if (pubBlogErr) {
              console.warn('[GoAMAAS] Failed to query published blog posts:', pubBlogErr.message);
            } else if (Array.isArray(pubBlogRows)) {
              normalized.blogPosts = pubBlogRows
                .map(mapDatabaseRowToWebsiteBlogPost)
                .filter((p) => String(p.status || '').trim().toLowerCase() === 'published');
              normalized.blogConfig = resolveEffectiveStorefrontBlogConfig(
                [normalized.blogConfig],
                normalized.blogPosts.length
              );
            }
          } catch (blogQueryErr) {
            console.warn('[GoAMAAS] Unexpected error querying published blog posts:', blogQueryErr);
          }
        }
        return { data: normalized, error: null };
      }
    }

    return { data: null, error: null, notFound: true };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to resolve website subdomain from database'),
    };
  }
}

export async function fetchPublishedWebsiteByDomain(
  domain: string
): Promise<{ data: any | null; error: Error | null; notFound?: boolean; expired?: boolean }> {
  const cleanDomain = normalizeCustomDomainHost(domain);
  if (!isCustomDomainHost(cleanDomain)) {
    return { data: null, error: null, notFound: true };
  }
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    if (typeof window !== 'undefined') {
      const res = await fetch(
        `/api/resolve-tenant?domain=${encodeURIComponent(cleanDomain)}`,
        { cache: 'no-store' }
      );
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const json = await res.json();
        if (res.ok && json && json.found === true && json.site) {
          const check = isPublicSitePayloadActiveAndUnexpired(json.site);
          if (!check.allowed) {
            return { data: null, error: null, notFound: true, expired: check.expired };
          }
          return { data: normalizeResolvedPublicSitePayload(json.site), error: null };
        }
        if ((res.status === 404 || res.status === 400) && json && json.found === false) {
          return {
            data: null,
            error: null,
            notFound: true,
            expired: Boolean(json.expired),
          };
        }
      }
    }
    return { data: null, error: null, notFound: true };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to resolve website custom domain'),
    };
  }
}

export async function fetchSubscribedWebsiteByIdFromDb(
  websiteId: string
): Promise<{ data: SubscribedWebsite | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: new Error('Supabase is not configured') };
  }
  const cleanId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    return { data: null, error: new Error('Invalid website ID format') };
  }
  try {
    const { data, error } = await supabase
      .from('subscribed_websites')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle();

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to load website record') };
    }
    if (!data) {
      return { data: null, error: null };
    }
    return { data: mapDatabaseRowToSubscribedWebsite(data), error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to load website record'),
    };
  }
}

export async function publishClientWebsiteInDb(
  websiteId: string
): Promise<{ success: boolean; message: string; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, message: 'Website published locally.', error: null };
  }
  const cleanId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    const err = new Error('Invalid website ID format');
    return { success: false, message: err.message, error: err };
  }
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('publish_client_website', {
      p_website_id: cleanId,
    });

    if (!rpcError && rpcData) {
      const res = rpcData as { success: boolean; message: string; code?: string };
      if (!res.success) {
        return { success: false, message: res.message, error: new Error(res.message) };
      }
      return { success: true, message: res.message, error: null };
    }

    if (rpcError) {
      return {
        success: false,
        message: rpcError.message || 'Publish procedure failed',
        error: new Error(rpcError.message),
      };
    }

    return {
      success: false,
      message: 'Unknown response from publish procedure',
      error: new Error('Publish procedure returned empty response'),
    };
  } catch (err: unknown) {
    return {
      success: false,
      message: 'Failed to publish website',
      error: err instanceof Error ? err : new Error('Publish operation failed'),
    };
  }
}

export async function updateClientWebsiteInDb(
  websiteId: string,
  updates: Record<string, any>,
  options?: { saveAsDraftOnly?: boolean; clearDraft?: boolean }
): Promise<{ success: boolean; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, error: null };
  }
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(websiteId)) {
      return { success: false, error: new Error('Invalid website ID format: expected UUID') };
    }

    const { data: current, error: fetchErr } = await supabase
      .from('subscribed_websites')
      .select('id, user_id, store_id, config, business_name, status, payment_status, deployment_status, current_period_end')
      .eq('id', websiteId)
      .maybeSingle();

    if (fetchErr) {
      return { success: false, error: fetchErr };
    }
    if (!current) {
      return { success: false, error: new Error('Website not found in database') };
    }

    if (updates.blogConfig !== undefined || updates.blogPosts !== undefined) {
      const blogGate = evaluateWebsiteBlogSubscriptionAccess({
        id: (current as any).id || websiteId,
        subscriptionStatus: (current as any).status,
        paymentStatus: (current as any).payment_status,
        deploymentStatus: (current as any).deployment_status,
        currentPeriodEnd: (current as any).current_period_end,
        nextBillingDate: (current as any).current_period_end
          ? new Date((current as any).current_period_end).toISOString().split('T')[0]
          : '',
      });
      if (!blogGate.allowed) {
        return { success: false, error: new Error(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE) };
      }
    }

    const sanitizedCheckoutSettings =
      updates.checkoutSettings !== undefined && updates.checkoutSettings !== null
        ? sanitizeCheckoutSettingsForPublic(updates.checkoutSettings)
        : undefined;

    const sanitizedBusinessWorkspacePatch =
      updates.businessWorkspace !== undefined && updates.businessWorkspace !== null
        ? sanitizePublicBusinessWorkspace(updates.businessWorkspace)
        : undefined;

    const currentConfig = (current?.config as Record<string, any>) || {};
    const configPatch: Record<string, any> = {
      ...(updates.businessName !== undefined && { businessName: updates.businessName }),
      ...(updates.headline !== undefined && { headline: updates.headline }),
      ...(updates.subheadline !== undefined && { subheadline: updates.subheadline }),
      ...(updates.heroCtaText !== undefined && { heroCtaText: updates.heroCtaText }),
      ...(updates.heroCtaLink !== undefined && { heroCtaLink: updates.heroCtaLink }),
      ...(updates.secondaryCtaText !== undefined && { secondaryCtaText: updates.secondaryCtaText }),
      ...(updates.secondaryCtaLink !== undefined && { secondaryCtaLink: updates.secondaryCtaLink }),
      ...(updates.heroImageUrl !== undefined && { heroImageUrl: updates.heroImageUrl }),
      ...(updates.bannerImageUrl !== undefined && { bannerImageUrl: updates.bannerImageUrl }),
      ...(updates.bannerTitle !== undefined && { bannerTitle: updates.bannerTitle }),
      ...(updates.bannerSubtitle !== undefined && { bannerSubtitle: updates.bannerSubtitle }),
      ...(updates.bannerCtaText !== undefined && { bannerCtaText: updates.bannerCtaText }),
      ...(updates.bannerCtaLink !== undefined && { bannerCtaLink: updates.bannerCtaLink }),
      ...(updates.phone !== undefined && { phone: updates.phone }),
      ...(updates.whatsappNumber !== undefined && { whatsappNumber: updates.whatsappNumber }),
      ...(updates.address !== undefined && { address: updates.address }),
      ...(updates.aboutText !== undefined && { aboutText: updates.aboutText }),
      ...(updates.brandColor !== undefined && { brandColor: updates.brandColor }),
      ...(updates.servicesOrProducts !== undefined && { servicesOrProducts: updates.servicesOrProducts }),
      ...(updates.productCatalogMeta !== undefined && { productCatalogMeta: updates.productCatalogMeta }),
      ...(updates.productCategories !== undefined && { productCategories: updates.productCategories }),
      ...(updates.socialLinks !== undefined && { socialLinks: updates.socialLinks }),
      ...(updates.customLinks !== undefined && { customLinks: updates.customLinks }),
      ...(updates.sections !== undefined && { sections: updates.sections }),
      ...(updates.themeSettings !== undefined && { themeSettings: updates.themeSettings }),
      ...(updates.customDomain !== undefined && { customDomain: updates.customDomain }),
      ...(updates.nicheLabel !== undefined && { nicheLabel: updates.nicheLabel }),
      ...(updates.ownerName !== undefined && { ownerName: updates.ownerName }),
      ...(updates.email !== undefined && { email: updates.email }),
      ...(updates.logoUrl !== undefined && { logoUrl: updates.logoUrl }),
      ...(updates.templateId !== undefined && { templateId: updates.templateId }),
      ...(updates.templateName !== undefined && { templateName: updates.templateName }),
      ...(updates.blogConfig !== undefined && { blogConfig: updates.blogConfig }),
      ...(updates.blogPosts !== undefined && { blogPosts: updates.blogPosts }),
      ...(sanitizedCheckoutSettings !== undefined && { checkoutSettings: sanitizedCheckoutSettings }),
      ...(sanitizedBusinessWorkspacePatch !== undefined && {
        businessWorkspace: sanitizedBusinessWorkspacePatch,
      }),
    };

    const isCurrentlyLive = current.deployment_status === 'live';
    const stageInDraftOnly = Boolean(options?.saveAsDraftOnly && isCurrentlyLive);

    let mergedConfig: Record<string, any>;
    const payload: Record<string, any> = {};

    if (stageInDraftOnly) {
      const existingDraft =
        currentConfig.draft && typeof currentConfig.draft === 'object' ? currentConfig.draft : {};
      mergedConfig = {
        ...currentConfig,
        hasUnpublishedDraft: true,
        draft: {
          ...existingDraft,
          ...configPatch,
        },
      };
      payload.config = mergedConfig;
    } else {
      const baseWithoutDraft = { ...currentConfig };
      if (options?.clearDraft !== false) {
        delete baseWithoutDraft.draft;
        delete baseWithoutDraft.hasUnpublishedDraft;
      } else if (
        baseWithoutDraft.draft &&
        typeof baseWithoutDraft.draft === 'object' &&
        (configPatch.blogConfig !== undefined || configPatch.blogPosts !== undefined)
      ) {
        baseWithoutDraft.draft = {
          ...baseWithoutDraft.draft,
          ...(configPatch.blogConfig !== undefined ? { blogConfig: configPatch.blogConfig } : {}),
          ...(configPatch.blogPosts !== undefined ? { blogPosts: configPatch.blogPosts } : {}),
        };
      }
      mergedConfig = embedPublicStorefrontMetaInConfig({
        ...baseWithoutDraft,
        ...configPatch,
      });
      payload.config = mergedConfig;
      if (updates.businessName) {
        payload.business_name = updates.businessName;
      }
      if (updates.niche) {
        payload.niche = updates.niche;
      }
      if (updates.templateId) {
        payload.template_id = updates.templateId;
      }
      if (updates.templateName) {
        payload.template_name = updates.templateName;
      }
    }

    const { data: updatedData, error } = await supabase
      .from('subscribed_websites')
      .update(payload)
      .eq('id', websiteId)
      .select('id')
      .single();

    if (error) {
      return { success: false, error };
    }
    if (!updatedData) {
      return { success: false, error: new Error('Website update affected 0 rows') };
    }
    return { success: true, error: null };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err : new Error('Failed to update website content in database'),
    };
  }
}


export async function unpublishClientWebsiteInDb(
  websiteId: string
): Promise<{ success: boolean; message: string; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, message: 'Website unpublished locally.', error: null };
  }
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('unpublish_client_website', {
      p_website_id: websiteId,
    });

    if (!rpcError && rpcData) {
      const res = rpcData as { success: boolean; message: string };
      if (!res.success) {
        return { success: false, message: res.message, error: new Error(res.message) };
      }
      return { success: true, message: res.message, error: null };
    }

    if (rpcError) {
      return {
        success: false,
        message: rpcError.message || 'Unpublish procedure failed',
        error: new Error(rpcError.message),
      };
    }

    return {
      success: false,
      message: 'Unknown response from unpublish procedure',
      error: new Error('Unpublish procedure returned empty response'),
    };
  } catch (err: unknown) {
    return {
      success: false,
      message: 'Failed to unpublish website',
      error: err instanceof Error ? err : new Error('Unpublish operation failed'),
    };
  }
}

export async function cancelClientWebsiteSubscriptionInDb(
  websiteId: string
): Promise<{ success: boolean; message: string; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, message: 'Website subscription cancelled locally.', error: null };
  }
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('cancel_client_website_subscription', {
      p_website_id: websiteId,
    });

    if (!rpcError && rpcData) {
      const res = rpcData as { success: boolean; message: string };
      if (!res.success) {
        return { success: false, message: res.message, error: new Error(res.message) };
      }
      return { success: true, message: res.message, error: null };
    }

    if (rpcError) {
      return {
        success: false,
        message: rpcError.message || 'Cancellation procedure failed',
        error: new Error(rpcError.message),
      };
    }

    return {
      success: false,
      message: 'Unknown response from cancellation procedure',
      error: new Error('Cancellation procedure returned empty response'),
    };
  } catch (err: unknown) {
    return {
      success: false,
      message: 'Failed to cancel website subscription',
      error: err instanceof Error ? err : new Error('Cancellation operation failed'),
    };
  }
}

// ==============================================================================
// Website Blog Posts API (Database-First Multi-Tenant Integration)
// ==============================================================================

export function mapDatabaseRowToWebsiteBlogPost(row: any): WebsiteBlogPost {
  return {
    id: row.id,
    websiteId: row.website_id,
    storeId: row.store_id || undefined,
    title: row.title || '',
    slug: row.slug || '',
    excerpt: row.excerpt || undefined,
    content: row.content || '',
    coverImageUrl: row.cover_image_url || undefined,
    category: row.category || undefined,
    status: (row.status as WebsiteBlogPost['status']) || 'draft',
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : undefined,
    authorName: row.author_name || undefined,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function fetchWebsiteBlogPostsFromDb(
  websiteId: string
): Promise<{ data: WebsiteBlogPost[] | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('website_blog_posts')
      .select('*')
      .eq('website_id', websiteId)
      .order('created_at', { ascending: false });

    if (error) {
      return { data: null, error };
    }
    return { data: (data || []).map(mapDatabaseRowToWebsiteBlogPost), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to fetch blog posts') };
  }
}

async function authorizeWebsiteBlogWrite(
  websiteId: string
): Promise<{
  authorized: boolean;
  ownerUserId?: string;
  authUserId?: string;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { authorized: true, error: null };
  }

  const sessionRes = await ensureActiveSupabaseSession();
  if (sessionRes.error || !sessionRes.user) {
    return {
      authorized: false,
      error: new Error(sessionRes.error?.message || 'Authentication required to create or publish blog posts.'),
    };
  }
  const authUser = sessionRes.user;
  const cleanWebsiteId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanWebsiteId)) {
    return { authorized: false, error: new Error('Invalid website ID format: expected UUID') };
  }

  const { data: siteRow, error: siteErr } = await supabase
    .from('subscribed_websites')
    .select('id, user_id, store_id, status, payment_status, deployment_status, current_period_end')
    .eq('id', cleanWebsiteId)
    .maybeSingle();

  if (siteErr || !siteRow) {
    const diagReason = siteErr ? 'OWNERSHIP_QUERY_ERROR' : 'WEBSITE_NOT_FOUND';
    console.warn('[GoAMAAS Blog Authorization Diagnostic]', {
      reasonCode: diagReason,
      websiteFound: false,
      userIdMatch: false,
      storeIdPresent: false,
      storeOwnerMatch: false,
      membershipMatch: false,
      queryErrorCode: siteErr?.code || siteErr?.message || null,
    });
    return {
      authorized: false,
      error: new Error(siteErr?.message || 'Website not found or you do not have permission to post on this website.'),
    };
  }

  const rawSiteUserId = siteRow.user_id ? String(siteRow.user_id).trim() : '';
  const userIdMatch = Boolean(rawSiteUserId && rawSiteUserId === authUser.id);
  const siteStoreId = (siteRow as any).store_id;
  const storeIdPresent = Boolean(siteStoreId && UUID_REGEX.test(String(siteStoreId)));

  let isAuthorized = false;
  let ownerUserId = rawSiteUserId || authUser.id;
  let storeOwnerMatch = false;
  let membershipMatch = false;
  let queryErrorCode: string | null = null;
  let reasonCode = 'OWNER_MISMATCH';

  if (userIdMatch) {
    isAuthorized = true;
  } else if (!storeIdPresent) {
    reasonCode = rawSiteUserId ? 'OWNER_MISMATCH' : 'STORE_NOT_FOUND';
  } else {
    const { data: storeRow, error: storeErr } = await supabase
      .from('stores')
      .select('id, owner_id')
      .eq('id', siteStoreId)
      .maybeSingle();

    if (storeErr) {
      queryErrorCode = storeErr.code || storeErr.message || 'STORES_QUERY_ERROR';
      reasonCode = 'OWNERSHIP_QUERY_ERROR';
    } else if (!storeRow) {
      reasonCode = 'STORE_NOT_FOUND';
    } else if (storeRow.owner_id && String(storeRow.owner_id).trim() === authUser.id) {
      storeOwnerMatch = true;
      isAuthorized = true;
      ownerUserId = rawSiteUserId || String(storeRow.owner_id).trim();
    } else {
      storeOwnerMatch = false;
      reasonCode = 'STORE_OWNER_MISMATCH';
    }

    if (!isAuthorized) {
      const { data: memRow, error: memErr } = await supabase
        .from('store_members')
        .select('id')
        .eq('store_id', siteStoreId)
        .eq('user_id', authUser.id)
        .eq('status', 'active')
        .maybeSingle();

      if (memErr) {
        queryErrorCode = queryErrorCode || memErr.code || memErr.message || 'MEMBERS_QUERY_ERROR';
        reasonCode = 'OWNERSHIP_QUERY_ERROR';
      } else if (memRow) {
        membershipMatch = true;
        isAuthorized = true;
      } else {
        membershipMatch = false;
        if (reasonCode !== 'OWNERSHIP_QUERY_ERROR' && reasonCode !== 'STORE_NOT_FOUND') {
          reasonCode = 'MEMBERSHIP_NOT_FOUND';
        }
      }
    }
  }

  if (!isAuthorized) {
    console.warn('[GoAMAAS Blog Authorization Diagnostic]', {
      reasonCode,
      websiteFound: true,
      userIdMatch,
      storeIdPresent,
      storeOwnerMatch,
      membershipMatch,
      queryErrorCode,
    });

    return {
      authorized: false,
      error: new Error(
        `Unauthorized: You do not have permission to create blog posts for this website. [${reasonCode}]`
      ),
    };
  }

  const subscriptionAccess = evaluateWebsiteBlogSubscriptionAccess({
    id: (siteRow as any).id || cleanWebsiteId,
    subscriptionStatus: (siteRow as any).status,
    paymentStatus: (siteRow as any).payment_status,
    deploymentStatus: (siteRow as any).deployment_status,
    currentPeriodEnd: (siteRow as any).current_period_end,
    nextBillingDate: (siteRow as any).current_period_end
      ? new Date((siteRow as any).current_period_end).toISOString().split('T')[0]
      : '',
  });

  if (!subscriptionAccess.allowed) {
    return {
      authorized: false,
      error: new Error(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE),
    };
  }

  return {
    authorized: true,
    ownerUserId,
    authUserId: authUser.id,
    error: null,
  };
}

export async function createWebsiteBlogPostInDb(
  input: WebsiteBlogPostDraftInput
): Promise<{ data: WebsiteBlogPost | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    const now = new Date().toISOString();
    const localPost: WebsiteBlogPost = {
      id: `local-post-${Date.now()}`,
      ...input,
      createdAt: now,
      updatedAt: now,
    };
    return { data: localPost, error: null };
  }
  try {
    const cleanWebsiteId = (input.websiteId || '').trim();
    const authGate = await authorizeWebsiteBlogWrite(cleanWebsiteId);
    if (!authGate.authorized || !authGate.ownerUserId) {
      return {
        data: null,
        error: authGate.error || new Error('Unauthorized: You do not have permission to create blog posts for this website.'),
      };
    }

    const payload: Record<string, any> = {
      website_id: cleanWebsiteId,
      user_id: authGate.ownerUserId,
      title: input.title,
      slug: input.slug,
      content: input.content,
      status: input.status || 'draft',
    };
    if (input.storeId) payload.store_id = input.storeId;
    if (input.excerpt !== undefined) payload.excerpt = input.excerpt;
    if (input.coverImageUrl !== undefined) payload.cover_image_url = input.coverImageUrl;
    if (input.category !== undefined) payload.category = input.category;
    if (input.authorName !== undefined) payload.author_name = input.authorName;
    if (input.publishedAt !== undefined) payload.published_at = input.publishedAt;
    else if (input.status === 'published') payload.published_at = new Date().toISOString();

    const { data, error } = await supabase
      .from('website_blog_posts')
      .insert(payload)
      .select('*')
      .single();

    if (error) {
      return { data: null, error };
    }
    return { data: mapDatabaseRowToWebsiteBlogPost(data), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to create blog post') };
  }
}

export async function updateWebsiteBlogPostInDb(
  postId: string,
  updates: Partial<WebsiteBlogPostDraftInput>
): Promise<{ data: WebsiteBlogPost | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    const { data: existingPostRow, error: lookupErr } = await supabase
      .from('website_blog_posts')
      .select('id, website_id')
      .eq('id', postId)
      .maybeSingle();

    if (lookupErr) {
      return { data: null, error: new Error(lookupErr.message || 'Failed to verify blog post ownership') };
    }
    const targetWebsiteId = String(existingPostRow?.website_id || updates.websiteId || '').trim();
    if (!targetWebsiteId) {
      return { data: null, error: new Error('Blog post not found') };
    }

    const authGate = await authorizeWebsiteBlogWrite(targetWebsiteId);
    if (!authGate.authorized) {
      return {
        data: null,
        error: authGate.error || new Error(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE),
      };
    }

    const payload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    if (updates.title !== undefined) payload.title = updates.title;
    if (updates.slug !== undefined) payload.slug = updates.slug;
    if (updates.excerpt !== undefined) payload.excerpt = updates.excerpt;
    if (updates.content !== undefined) payload.content = updates.content;
    if (updates.coverImageUrl !== undefined) payload.cover_image_url = updates.coverImageUrl;
    if (updates.category !== undefined) payload.category = updates.category;
    if (updates.status !== undefined) {
      payload.status = updates.status;
      if (updates.status === 'published' && !updates.publishedAt) {
        payload.published_at = new Date().toISOString();
      }
    }
    if (updates.publishedAt !== undefined) payload.published_at = updates.publishedAt;
    if (updates.authorName !== undefined) payload.author_name = updates.authorName;

    const { data, error } = await supabase
      .from('website_blog_posts')
      .update(payload)
      .eq('id', postId)
      .select('*')
      .single();

    if (error) {
      return { data: null, error };
    }
    return { data: mapDatabaseRowToWebsiteBlogPost(data), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to update blog post') };
  }
}

export async function deleteWebsiteBlogPostInDb(
  postId: string
): Promise<{ success: boolean; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, error: null };
  }
  try {
    const { data: existingPostRow, error: lookupErr } = await supabase
      .from('website_blog_posts')
      .select('id, website_id')
      .eq('id', postId)
      .maybeSingle();

    if (lookupErr) {
      return { success: false, error: new Error(lookupErr.message || 'Failed to verify blog post ownership') };
    }
    if (!existingPostRow?.website_id) {
      return { success: false, error: new Error('Blog post not found') };
    }

    const authGate = await authorizeWebsiteBlogWrite(String(existingPostRow.website_id));
    if (!authGate.authorized) {
      return {
        success: false,
        error: authGate.error || new Error(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE),
      };
    }

    const { error } = await supabase
      .from('website_blog_posts')
      .delete()
      .eq('id', postId);

    if (error) {
      return { success: false, error };
    }
    return { success: true, error: null };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err : new Error('Failed to delete blog post') };
  }
}

export async function updateWebsiteBlogConfigInDb(
  websiteId: string,
  config: WebsiteBlogConfig
): Promise<{ success: boolean; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, error: null };
  }
  const authGate = await authorizeWebsiteBlogWrite(websiteId);
  if (!authGate.authorized) {
    return {
      success: false,
      error: authGate.error || new Error(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE),
    };
  }
  return updateClientWebsiteInDb(
    websiteId,
    { blogConfig: config },
    { saveAsDraftOnly: false, clearDraft: false }
  );
}

interface AdminWebsiteActionApiResult {
  handled: boolean;
  success: boolean;
  statusCode?: number;
  retryAfterSec?: number;
  code?: string;
  idempotent?: boolean;
  message: string;
  auditLogId?: string;
  websiteId?: string;
  requestId?: string;
  autoPublished?: boolean;
  deploymentStatus?: string;
  currentPeriodEnd?: string;
  gracePeriodEnd?: string;
  deletedWebsiteId?: string;
  deletedStoreId?: string | null;
  preservedStoreId?: string | null;
  isSharedStore?: boolean;
  storePreserved?: boolean;
  storePreservationReasons?: string[];
  deletedProductIds?: string[];
  preservedSharedProductIds?: string[];
  deletedCounts?: AdminWebsiteDeleteResult['deletedCounts'];
  deletedStorageObjects?: number;
  storageCleanupStatus?: string;
  cleanupStatus?: string;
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
  erasureReport?: import('./websiteErasure').WebsiteErasureReport;
  finalVerification?: import('./websiteErasure').FinalErasureVerificationGate;
  finalErasureOutcome?: 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED';
  schemaAudit?: ErasureSchemaAudit;
  storageBuckets?: import('./websiteErasure').WebsiteErasureReport['storageBuckets'];
  job?: unknown;
  auditOnlyRecord?: unknown;
  objects?: unknown[];
  blockingReferences?: unknown[];
  reverifiedPaths?: string[];
  stillBlocked?: unknown[];
  jobs?: unknown[];
}

function resolveAdminClientRateBucket(action: string): string {
  switch (action) {
    case 'list_erasure_jobs':
    case 'list_storage_cleanups':
      return 'api:admin-action:read';
    case 'get_erasure_diagnostics':
      return 'api:admin-action:diagnostics';
    case 'reverify_erasure_job':
    case 'retry_storage_cleanup':
      return 'api:admin-action:reverify';
    case 'approve_payment':
    case 'reject_payment':
    case 'update_payment_gateway_config':
      return 'api:admin-action:payment';
    default:
      return 'api:admin-action:lifecycle';
  }
}

export async function callServerAdminWebsiteActionApi(
  payload: {
    action:
      | 'suspend'
      | 'reactivate'
      | 'renew'
      | 'delete'
      | 'retry_storage_cleanup'
      | 'list_storage_cleanups'
      | 'list_erasure_jobs'
      | 'get_erasure_diagnostics'
      | 'reverify_erasure_job'
      | 'approve_payment'
      | 'reject_payment'
      | 'update_payment_gateway_config';
    websiteId?: string;
    requestId?: string;
    limit?: number;
    statusFilter?: string;
    objectPaths?: string[];
    autoRetryCleanup?: boolean;
    reason?: string;
    notes?: string;
    gatewayId?: PaymentGatewayConfig['id'];
    updates?: Partial<PaymentGatewayConfig>;
    confirmSubdomain?: string;
    explicitConfirmed?: boolean;
  },
  options?: { forceRefresh?: boolean; accessTokenOverride?: string }
): Promise<AdminWebsiteActionApiResult> {
  if (!options?.accessTokenOverride && (typeof window === 'undefined' || typeof fetch !== 'function' || !supabase)) {
    return { handled: false, success: false, message: '' };
  }

  const rateBucket = resolveAdminClientRateBucket(payload.action);
  const activeCooldown = getCooldownRemainingSec(rateBucket);
  if (activeCooldown > 0) {
    return {
      handled: true,
      success: false,
      statusCode: 429,
      retryAfterSec: activeCooldown,
      code: 'RATE_LIMITED',
      message: formatRateLimitWaitMessage(activeCooldown, 'admin API requests'),
    };
  }

  const isReadOnly =
    payload.action === 'list_erasure_jobs' ||
    payload.action === 'list_storage_cleanups' ||
    payload.action === 'get_erasure_diagnostics';

  let cacheKey: string | null = null;
  let cacheTtlMs = 0;
  if (payload.action === 'list_erasure_jobs') {
    cacheKey = `admin-action:list_erasure_jobs:${payload.statusFilter || 'all'}:${payload.limit || 100}`;
    cacheTtlMs = 8_000;
  } else if (payload.action === 'list_storage_cleanups') {
    cacheKey = `admin-action:list_storage_cleanups:${payload.limit || 50}`;
    cacheTtlMs = 8_000;
  } else if (payload.action === 'get_erasure_diagnostics') {
    cacheKey = `admin-action:get_erasure_diagnostics:${payload.websiteId || ''}`;
    cacheTtlMs = 15_000;
  }

  if (isReadOnly && cacheKey && !options?.forceRefresh) {
    const cached = getCachedValue<AdminWebsiteActionApiResult>(cacheKey);
    if (cached && cached.handled && cached.success) {
      return cached;
    }
  }

  const inflightKey =
    cacheKey ||
    (payload.action === 'reverify_erasure_job' || payload.action === 'retry_storage_cleanup'
      ? `admin-action:${payload.action}:${payload.websiteId || ''}`
      : null);

  const execute = async (): Promise<AdminWebsiteActionApiResult> => {
    try {
      let accessToken = options?.accessTokenOverride || '';
      if (!accessToken && supabase) {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        accessToken = session?.access_token || '';
      }
      if (!accessToken) {
        return {
          handled: true,
          success: false,
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Administrator session has expired. Please sign in again.',
        };
      }

      const performFetch = async (): Promise<AdminWebsiteActionApiResult> => {
        const resp = await fetch('/api/admin-website-action', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify(payload),
        });

        const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
        if (!contentType.includes('application/json')) {
          if (isReadOnly && (resp.status === 502 || resp.status === 503 || resp.status === 504)) {
            throw new HttpStatusError(
              'Temporary server error reaching administrative endpoint.',
              resp.status
            );
          }
          return {
            handled: false,
            success: false,
            statusCode: resp.status,
            code: 'ADMIN_API_UNREACHABLE',
            message:
              'Server-side administrative action endpoint returned a non-JSON response or is unreachable.',
          };
        }

        const body = (await resp.json()) as RawAdminWebsiteActionApiBody;

        if (resp.status === 503 && body?.code === 'ADMIN_API_NOT_CONFIGURED') {
          return {
            handled: false,
            success: false,
            statusCode: 503,
            code: body.code,
            message: body.error || '',
          };
        }

        if (resp.status === 429) {
          const retryAfterSec = parseRetryAfterSeconds(
            resp.headers.get('retry-after') ?? body?.retryAfterSec,
            5
          );
          setCooldown(rateBucket, retryAfterSec);
          return {
            handled: true,
            success: false,
            statusCode: 429,
            retryAfterSec,
            code: body?.code || 'RATE_LIMITED',
            message:
              body?.message ||
              body?.error ||
              formatRateLimitWaitMessage(retryAfterSec, 'admin API requests'),
          };
        }

        if (isReadOnly && (resp.status === 502 || resp.status === 503 || resp.status === 504)) {
          throw new HttpStatusError(
            body?.message || body?.error || 'Temporary backend failure.',
            resp.status,
            { code: body?.code }
          );
        }

        return mapAdminWebsiteActionApiBody(resp.ok, body, resp.status);
      };

      const result = isReadOnly
        ? await retryWithBackoff(() => performFetch(), {
            maxRetries: 1,
            baseDelayMs: 400,
            maxDelayMs: 1800,
            bucket: rateBucket,
            retryOn429: false,
          })
        : await performFetch();

      if (result.handled && result.success) {
        clearCooldown(rateBucket);
        if (isReadOnly && cacheKey && cacheTtlMs > 0) {
          setCachedValue(cacheKey, result, cacheTtlMs);
        } else if (!isReadOnly) {
          invalidateCacheByPrefix('admin-action:');
          invalidateCacheByPrefix('supabase:read:');
        }
      }

      return result;
    } catch (err: unknown) {
      if (err instanceof HttpStatusError && err.statusCode === 429) {
        const retryAfterSec = err.retryAfterSec ?? 5;
        return {
          handled: true,
          success: false,
          statusCode: 429,
          retryAfterSec,
          code: err.code || 'RATE_LIMITED',
          message: err.message,
        };
      }
      if (err instanceof HttpStatusError) {
        return {
          handled: true,
          success: false,
          statusCode: err.statusCode,
          code: err.code || 'API_HTTP_ERROR',
          message: err.message,
        };
      }
      const diag =
        err instanceof Error && err.message
          ? err.message
          : 'Network error calling server-side administrative action endpoint.';
      return {
        handled: false,
        success: false,
        code: 'API_NETWORK_ERROR',
        message: diag,
      };
    }
  };

  if (inflightKey) {
    return coalesceInFlight(inflightKey, execute);
  }
  return execute();
}

export async function adminDeleteSubscribedWebsiteInDb(
  websiteId: string,
  confirm?: { confirmSubdomain?: string; explicitConfirmed?: boolean; reason?: string }
): Promise<AdminWebsiteDeleteResult & { error: Error | null }> {
  const cleanId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    const err = new Error('Invalid website ID format');
    return { success: false, message: err.message, error: err };
  }

  if (!isSupabaseConfigured || !supabase) {
    const msg =
      'Supabase is not configured. Permanent website deletion cannot proceed without a live database connection.';
    return {
      success: false,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: msg,
      error: new Error(msg),
    };
  }

  try {
    const cleanSubdomain = (confirm?.confirmSubdomain || '').trim().toLowerCase();
    const explicitConfirmed = confirm?.explicitConfirmed === true;
    const cleanReason = (confirm?.reason || '').trim();

    if (!explicitConfirmed || !cleanSubdomain) {
      const msg =
        'Permanent deletion requires exact subdomain entry and explicit final confirmation.';
      return { success: false, code: 'DELETE_CONFIRMATION_REQUIRED', message: msg, error: new Error(msg) };
    }

    const apiRes = await callServerAdminWebsiteActionApi({
      action: 'delete',
      websiteId: cleanId,
      confirmSubdomain: cleanSubdomain,
      explicitConfirmed: true,
      ...(cleanReason ? { reason: cleanReason } : {}),
    });

    if (apiRes.handled) {
      const initialResult: AdminWebsiteDeleteResult = {
        success: apiRes.success,
        code: apiRes.code,
        message: apiRes.message,
        auditLogId: apiRes.auditLogId,
        deletedWebsiteId: apiRes.deletedWebsiteId,
        deletedStoreId: apiRes.deletedStoreId ?? null,
        preservedStoreId: apiRes.preservedStoreId ?? null,
        isSharedStore: apiRes.isSharedStore,
        storePreserved: apiRes.storePreserved,
        storePreservationReasons: apiRes.storePreservationReasons,
        deletedProductIds: apiRes.deletedProductIds,
        preservedSharedProductIds: apiRes.preservedSharedProductIds,
        deletedCounts: apiRes.deletedCounts,
        deletedStorageObjects: apiRes.deletedStorageObjects,
        storageCleanupStatus: apiRes.storageCleanupStatus,
        manualReviewRequired: apiRes.manualReviewRequired,
        manualReviewAssetPaths: apiRes.manualReviewAssetPaths,
        preservedReferencedAssetPaths: apiRes.preservedReferencedAssetPaths,
        failedStoragePaths: apiRes.failedStoragePaths,
        concurrentReferenceConflicts: apiRes.concurrentReferenceConflicts,
        storageCleanupSkipped: apiRes.storageCleanupSkipped,
        storageCleanupWarning: apiRes.storageCleanupWarning,
        storageCleanupRecordingFailed: apiRes.storageCleanupRecordingFailed,
        storageCleanupRecordingErrorCode: apiRes.storageCleanupRecordingErrorCode,
        staleLeaseRejected: apiRes.staleLeaseRejected,
        rejectedReservationPaths: apiRes.rejectedReservationPaths,
        schemaAudit: apiRes.schemaAudit,
        erasureReport: apiRes.erasureReport,
        finalVerification: apiRes.finalVerification,
        finalErasureOutcome: apiRes.finalErasureOutcome,
      };

      if (!apiRes.success) {
        return {
          ...initialResult,
          error: new Error(apiRes.message),
        };
      }

      const finalResult = await completeOneClickDeleteFollowUp({
        websiteId: cleanId,
        initial: initialResult,
        retryCleanup: (wid) => adminRetryWebsiteStorageCleanupInDb(wid),
      });

      return {
        ...finalResult,
        error: null,
      };
    }

    // Fail closed: NEVER silently fall back to incomplete website-only deletion when server atomic endpoint is unavailable.
    const failClosedMsg =
      apiRes.message ||
      'Server-side atomic deletion endpoint (/api/admin-website-action) is unavailable or missing server credentials. Aborted without deleting any records.';
    return {
      success: false,
      code: apiRes.code || 'ATOMIC_DELETE_UNAVAILABLE',
      message: failClosedMsg,
      error: new Error(failClosedMsg),
    };
  } catch (err: unknown) {
    return {
      success: false,
      message: 'Failed to permanently delete website',
      error: err instanceof Error ? err : new Error('Admin delete operation failed'),
    };
  }
}

export async function adminUpdateWebsiteLifecycleInDb(
  websiteId: string,
  action: 'suspend' | 'reactivate' | 'renew',
  reason: string
): Promise<{ success: boolean; message: string; auditLogId?: string; error: Error | null }> {
  const cleanReason = (reason || '').trim();
  if (!cleanReason) {
    const err = new Error('An explicit administrative reason is required for website lifecycle audit logging.');
    return { success: false, message: err.message, error: err };
  }
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, message: `Website ${action} applied locally.`, error: null };
  }
  const cleanId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    return { success: false, message: 'Invalid website ID format', error: new Error('Invalid website ID format') };
  }
  try {
    const { revalidateAdminBeforeAction } = await import('./adminSecurity');
    const precheck = await revalidateAdminBeforeAction({
      action: `admin_lifecycle_${action}`,
      targetType: 'website',
      targetId: cleanId,
      requireAal2: true,
    });
    if (!precheck.allowed) {
      const msg =
        precheck.errorMessage ||
        'Verified TOTP multi-factor authenticator verification (AAL2) is required.';
      return { success: false, message: msg, error: new Error(msg) };
    }

    const apiRes = await callServerAdminWebsiteActionApi({
      action,
      websiteId: cleanId,
      reason: cleanReason,
    });
    if (apiRes.handled) {
      return {
        success: apiRes.success,
        message: apiRes.message,
        auditLogId: apiRes.auditLogId,
        error: apiRes.success ? null : new Error(apiRes.message),
      };
    }

    const failClosedMsg =
      apiRes.message ||
      'Server-side administrative action endpoint (/api/admin-website-action) is unavailable. Lifecycle update aborted fail-closed.';
    return {
      success: false,
      message: failClosedMsg,
      error: new Error(failClosedMsg),
    };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error(`Failed to ${action} website`);
    return { success: false, message: error.message, error };
  }
}

export async function adminRetryWebsiteStorageCleanupInDb(
  websiteId: string
): Promise<AdminStorageCleanupRetryResult & { error: Error | null }> {
  const cleanId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    const err = new Error('Invalid website ID format');
    return { success: false, message: err.message, error: err };
  }
  if (!isSupabaseConfigured || !supabase) {
    const msg =
      'Supabase is not configured. Storage cleanup retry requires a live server connection.';
    return {
      success: false,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: msg,
      error: new Error(msg),
    };
  }
  try {
    const apiRes = await callServerAdminWebsiteActionApi({
      action: 'retry_storage_cleanup',
      websiteId: cleanId,
    });
    if (apiRes.handled) {
      return {
        success: apiRes.success,
        code: apiRes.code,
        idempotent: apiRes.idempotent,
        websiteId: apiRes.websiteId || cleanId,
        cleanupStatus: apiRes.cleanupStatus || apiRes.storageCleanupStatus,
        deletedStorageObjects: apiRes.deletedStorageObjects,
        failedStoragePaths: apiRes.failedStoragePaths,
        manualReviewRequired: apiRes.manualReviewRequired,
        manualReviewAssetPaths: apiRes.manualReviewAssetPaths,
        preservedReferencedAssetPaths: apiRes.preservedReferencedAssetPaths,
        concurrentReferenceConflicts: apiRes.concurrentReferenceConflicts,
        storageCleanupWarning: apiRes.storageCleanupWarning,
        storageCleanupRecordingFailed: apiRes.storageCleanupRecordingFailed,
        storageCleanupRecordingErrorCode: apiRes.storageCleanupRecordingErrorCode,
        staleLeaseRejected: apiRes.staleLeaseRejected,
        rejectedReservationPaths: apiRes.rejectedReservationPaths,
        erasureReport: apiRes.erasureReport,
        finalVerification: apiRes.finalVerification,
        finalErasureOutcome:
          apiRes.finalErasureOutcome ??
          resolveFinalErasureOutcome({
            storageCleanupStatus: apiRes.cleanupStatus || apiRes.storageCleanupStatus,
            manualReviewRequired: apiRes.manualReviewRequired,
            manualReviewAssetPaths: apiRes.manualReviewAssetPaths,
            failedStoragePaths: apiRes.failedStoragePaths,
            concurrentReferenceConflicts: apiRes.concurrentReferenceConflicts,
            storageCleanupRecordingFailed: apiRes.storageCleanupRecordingFailed,
            storageCleanupRecordingErrorCode: apiRes.storageCleanupRecordingErrorCode,
            staleLeaseRejected: apiRes.staleLeaseRejected,
            rejectedReservationPaths: apiRes.rejectedReservationPaths,
            storageCleanupWarning: apiRes.storageCleanupWarning,
            erasureReport: apiRes.erasureReport,
            finalVerification: apiRes.finalVerification,
          }),
        statusCode: apiRes.statusCode,
        retryAfterSec: apiRes.retryAfterSec,
        message: apiRes.message,
        error: apiRes.success ? null : new Error(apiRes.message),
      };
    }
    const msg =
      apiRes.message ||
      'Server-side storage cleanup endpoint (/api/admin-website-action) is unavailable.';
    return {
      success: false,
      code: apiRes.code || 'STORAGE_CLEANUP_RETRY_UNAVAILABLE',
      statusCode: apiRes.statusCode,
      retryAfterSec: apiRes.retryAfterSec,
      message: msg,
      error: new Error(msg),
    };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error('Failed to retry storage cleanup');
    return { success: false, message: error.message, error };
  }
}

export async function fetchPendingWebsiteStorageCleanupsFromDb(options?: {
  forceRefresh?: boolean;
}): Promise<{
  data: WebsiteStorageCleanupJob[];
  error: Error | null;
  statusCode?: number;
  retryAfterSec?: number;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: [], error: null };
  }
  try {
    // Primary path: server-side service_role RPC exposes reservation-derived
    // abortedReferencePaths and postDeleteReferencedPaths (client roles have
    // zero privileges on public.storage_deletion_reservations).
    const apiRes = await callServerAdminWebsiteActionApi(
      {
        action: 'list_storage_cleanups',
        limit: 50,
      },
      { forceRefresh: options?.forceRefresh }
    );
    if (apiRes.handled) {
      if (!apiRes.success) {
        return {
          data: [],
          statusCode: apiRes.statusCode,
          retryAfterSec: apiRes.retryAfterSec,
          error: new Error(apiRes.message || 'Failed to load storage cleanup jobs.'),
        };
      }
      const jobs: WebsiteStorageCleanupJob[] = (Array.isArray(apiRes.jobs) ? apiRes.jobs : []).map(
        (row: any) => ({
          id: String(row?.id || ''),
          websiteId: String(row?.websiteId || row?.website_id || ''),
          ownerUserId: row?.ownerUserId ? String(row.ownerUserId) : '',
          deletedStoreId: row?.deletedStoreId || null,
          preservedStoreId: row?.preservedStoreId || null,
          isSharedStore: Boolean(row?.isSharedStore),
          storePreserved: Boolean(row?.storePreserved),
          subdomain: String(row?.subdomain || ''),
          businessName: row?.businessName || null,
          cleanupStatus: row?.cleanupStatus || 'pending',
          deletedObjectsCount: Number(row?.deletedObjectsCount || 0),
          attemptCount: Number(row?.attemptCount || 0),
          failedObjectPaths: Array.isArray(row?.failedObjectPaths) ? row.failedObjectPaths : [],
          manualReviewPaths: Array.isArray(row?.manualReviewPaths) ? row.manualReviewPaths : [],
          manualReviewRequired: Boolean(row?.manualReviewRequired),
          preservedReferencePaths: Array.isArray(row?.preservedReferencePaths)
            ? row.preservedReferencePaths
            : [],
          abortedReferencePaths: Array.isArray(row?.abortedReferencePaths)
            ? row.abortedReferencePaths
            : [],
          postDeleteReferencedPaths: Array.isArray(row?.postDeleteReferencedPaths)
            ? row.postDeleteReferencedPaths
            : [],
          hasPostDeleteDanglingReferences: Boolean(row?.hasPostDeleteDanglingReferences),
          lastError: row?.lastError || null,
          lastAttemptAt: row?.lastAttemptAt || null,
          createdAt: String(row?.createdAt || ''),
        })
      );
      return { data: jobs, error: null, statusCode: apiRes.statusCode };
    }

    // Fallback when serverless API route is unavailable in static preview environments
    const { data, error } = await supabase
      .from('website_deletion_storage_cleanups')
      .select(
        'id, website_id, owner_user_id, deleted_store_id, preserved_store_id, is_shared_store, store_preserved, subdomain, business_name, cleanup_status, deleted_objects_count, attempt_count, failed_object_paths, preserved_reference_paths, manual_review_paths, manual_review_required, last_error, last_attempt_at, created_at'
      )
      .in('cleanup_status', ['pending', 'partial_failed', 'manual_review_required', 'skipped'])
      .order('created_at', { ascending: false })
      .limit(25);

    if (error) {
      return { data: [], error: new Error(error.message) };
    }

    const mapped: WebsiteStorageCleanupJob[] = (Array.isArray(data) ? data : []).map((row: any) => ({
      id: String(row.id),
      websiteId: String(row.website_id),
      ownerUserId: row.owner_user_id ? String(row.owner_user_id) : '',
      deletedStoreId: row.deleted_store_id || null,
      preservedStoreId: row.preserved_store_id || null,
      isSharedStore: Boolean(row.is_shared_store),
      storePreserved: Boolean(row.store_preserved),
      subdomain: String(row.subdomain || ''),
      businessName: row.business_name || null,
      cleanupStatus: row.cleanup_status,
      deletedObjectsCount: Number(row.deleted_objects_count || 0),
      attemptCount: Number(row.attempt_count || 0),
      failedObjectPaths: Array.isArray(row.failed_object_paths) ? row.failed_object_paths : [],
      manualReviewPaths: Array.isArray(row.manual_review_paths) ? row.manual_review_paths : [],
      manualReviewRequired: Boolean(row.manual_review_required),
      preservedReferencePaths: Array.isArray(row.preserved_reference_paths)
        ? row.preserved_reference_paths
        : [],
      abortedReferencePaths: [],
      postDeleteReferencedPaths: [],
      hasPostDeleteDanglingReferences: false,
      lastError: row.last_error || null,
      lastAttemptAt: row.last_attempt_at || null,
      createdAt: String(row.created_at || ''),
    }));

    return { data: mapped, error: null };
  } catch (err: unknown) {
    return {
      data: [],
      error: err instanceof Error ? err : new Error('Failed to load pending storage cleanups'),
    };
  }
}

export async function fetchAllWebsiteErasureJobsFromDb(
  statusFilter: string = 'all',
  limit: number = 100,
  options?: { forceRefresh?: boolean }
): Promise<{
  jobs: ErasureJobSummary[];
  schemaAudit: ErasureSchemaAudit;
  storageBuckets?: import('./websiteErasure').WebsiteErasureReport['storageBuckets'];
  statusCode?: number;
  retryAfterSec?: number;
  error: Error | null;
}> {
  const emptyAudit: ErasureSchemaAudit = { uninventoriedTables: [], uninventoriedCount: 0 };
  if (!isSupabaseConfigured || !supabase) {
    return { jobs: [], schemaAudit: emptyAudit, error: null };
  }
  try {
    const apiRes = await callServerAdminWebsiteActionApi(
      {
        action: 'list_erasure_jobs',
        statusFilter,
        limit,
      },
      { forceRefresh: options?.forceRefresh }
    );
    if (!apiRes.handled) {
      return {
        jobs: [],
        schemaAudit: emptyAudit,
        statusCode: apiRes.statusCode,
        retryAfterSec: apiRes.retryAfterSec,
        error: new Error(
          apiRes.message ||
            'Website Erasure Center API (/api/admin-website-action) is unavailable.'
        ),
      };
    }
    if (!apiRes.success) {
      return {
        jobs: [],
        schemaAudit: emptyAudit,
        statusCode: apiRes.statusCode,
        retryAfterSec: apiRes.retryAfterSec,
        error: new Error(apiRes.message || 'Failed to load website erasure jobs.'),
      };
    }
    const jobs: ErasureJobSummary[] = (Array.isArray(apiRes.jobs) ? apiRes.jobs : []).map(
      (row: any) => ({
        id: String(row?.id || ''),
        websiteId: String(row?.websiteId || row?.website_id || ''),
        auditLogId: row?.auditLogId ? String(row.auditLogId) : null,
        ownerUserId: row?.ownerUserId ? String(row.ownerUserId) : '',
        deletedStoreId: row?.deletedStoreId || null,
        preservedStoreId: row?.preservedStoreId || null,
        isSharedStore: Boolean(row?.isSharedStore),
        storePreserved: Boolean(row?.storePreserved),
        subdomain: String(row?.subdomain || ''),
        businessName: row?.businessName || null,
        cleanupStatus: row?.cleanupStatus || 'pending',
        deletedObjectsCount: Number(row?.deletedObjectsCount || 0),
        attemptCount: Number(row?.attemptCount || 0),
        cleanupObjectPaths: Array.isArray(row?.cleanupObjectPaths) ? row.cleanupObjectPaths : [],
        deletedObjectPaths: Array.isArray(row?.deletedObjectPaths) ? row.deletedObjectPaths : [],
        failedObjectPaths: Array.isArray(row?.failedObjectPaths) ? row.failedObjectPaths : [],
        manualReviewPaths: Array.isArray(row?.manualReviewPaths) ? row.manualReviewPaths : [],
        manualReviewRequired: Boolean(row?.manualReviewRequired),
        preservedReferencePaths: Array.isArray(row?.preservedReferencePaths)
          ? row.preservedReferencePaths
          : [],
        abortedReferencePaths: Array.isArray(row?.abortedReferencePaths)
          ? row.abortedReferencePaths
          : [],
        postDeleteReferencedPaths: Array.isArray(row?.postDeleteReferencedPaths)
          ? row.postDeleteReferencedPaths
          : [],
        hasPostDeleteDanglingReferences: Boolean(row?.hasPostDeleteDanglingReferences),
        lastError: row?.lastError || null,
        lastAttemptAt: row?.lastAttemptAt || null,
        createdAt: String(row?.createdAt || ''),
        source: row?.source === 'audit_log_only' ? 'audit_log_only' : 'cleanup_job',
        fileStats: {
          totalFiles: Number(row?.fileStats?.totalFiles || 0),
          deletedFiles: Number(row?.fileStats?.deletedFiles || 0),
          retainedFiles: Number(row?.fileStats?.retainedFiles || 0),
          unresolvedFiles: Number(row?.fileStats?.unresolvedFiles || 0),
          failedFiles: Number(row?.fileStats?.failedFiles || 0),
          manualReviewFiles: Number(row?.fileStats?.manualReviewFiles || 0),
          queuedFiles: Number(row?.fileStats?.queuedFiles || 0),
        },
        reservationCounts: row?.reservationCounts || undefined,
        fullyErasedVerified: Boolean(row?.fullyErasedVerified),
        erasureMetadata: row?.erasureMetadata || {},
      })
    );
    return {
      jobs,
      schemaAudit: apiRes.schemaAudit || emptyAudit,
      storageBuckets: apiRes.storageBuckets,
      error: null,
    };
  } catch (err: unknown) {
    return {
      jobs: [],
      schemaAudit: emptyAudit,
      error: err instanceof Error ? err : new Error('Failed to load website erasure jobs'),
    };
  }
}

export async function fetchWebsiteErasureDiagnosticsFromDb(
  websiteId: string,
  options?: { forceRefresh?: boolean }
): Promise<ErasureJobDiagnosticsResult & { error: Error | null }> {
  const cleanId = (websiteId || '').trim();
  const emptyAudit: ErasureSchemaAudit = { uninventoriedTables: [], uninventoriedCount: 0 };
  if (!UUID_REGEX.test(cleanId)) {
    const err = new Error('Invalid website ID format');
    return {
      success: false,
      message: err.message,
      websiteId: cleanId,
      job: null,
      objects: [],
      blockingReferences: [],
      schemaAudit: emptyAudit,
      error: err,
    };
  }
  if (!isSupabaseConfigured || !supabase) {
    const err = new Error('Live Supabase connection is required for erasure diagnostics.');
    return {
      success: false,
      message: err.message,
      websiteId: cleanId,
      job: null,
      objects: [],
      blockingReferences: [],
      schemaAudit: emptyAudit,
      error: err,
    };
  }
  try {
    const apiRes = await callServerAdminWebsiteActionApi(
      {
        action: 'get_erasure_diagnostics',
        websiteId: cleanId,
      },
      { forceRefresh: options?.forceRefresh }
    );
    if (!apiRes.handled || !apiRes.success) {
      const msg = apiRes.message || 'Unable to load website erasure diagnostics.';
      return {
        success: false,
        code: apiRes.code,
        statusCode: apiRes.statusCode,
        retryAfterSec: apiRes.retryAfterSec,
        message: msg,
        websiteId: cleanId,
        job: null,
        objects: [],
        blockingReferences: [],
        schemaAudit: emptyAudit,
        error: new Error(msg),
      };
    }
    return {
      success: true,
      code: apiRes.code,
      statusCode: apiRes.statusCode,
      message: apiRes.message,
      websiteId: cleanId,
      job: (apiRes.job as ErasureJobSummary) || null,
      auditOnlyRecord: (apiRes.auditOnlyRecord as ErasureJobDiagnosticsResult['auditOnlyRecord']) || null,
      objects: Array.isArray(apiRes.objects)
        ? (apiRes.objects as ErasureJobDiagnosticsResult['objects'])
        : [],
      blockingReferences: Array.isArray(apiRes.blockingReferences)
        ? (apiRes.blockingReferences as ErasureJobDiagnosticsResult['blockingReferences'])
        : [],
      schemaAudit: apiRes.schemaAudit || emptyAudit,
      storageBuckets: apiRes.storageBuckets,
      erasureReport: apiRes.erasureReport,
      finalVerification: apiRes.finalVerification,
      error: null,
    };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error('Failed to load erasure diagnostics');
    return {
      success: false,
      message: error.message,
      websiteId: cleanId,
      job: null,
      objects: [],
      blockingReferences: [],
      schemaAudit: emptyAudit,
      error,
    };
  }
}

export async function adminReverifyWebsiteErasureJobInDb(
  websiteId: string,
  options?: { objectPaths?: string[]; reason?: string; autoRetryCleanup?: boolean }
): Promise<AdminErasureReverifyResult & { error: Error | null }> {
  const cleanId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    const err = new Error('Invalid website ID format');
    return {
      success: false,
      message: err.message,
      reverifiedPaths: [],
      stillBlocked: [],
      error: err,
    };
  }
  if (!isSupabaseConfigured || !supabase) {
    const err = new Error('Supabase is not configured. Re-verification requires a live connection.');
    return {
      success: false,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: err.message,
      reverifiedPaths: [],
      stillBlocked: [],
      error: err,
    };
  }
  try {
    const apiRes = await callServerAdminWebsiteActionApi({
      action: 'reverify_erasure_job',
      websiteId: cleanId,
      ...(options?.objectPaths && options.objectPaths.length > 0
        ? { objectPaths: options.objectPaths }
        : {}),
      ...(options?.reason ? { reason: options.reason } : {}),
      ...(options?.autoRetryCleanup !== undefined
        ? { autoRetryCleanup: options.autoRetryCleanup }
        : {}),
    });
    if (!apiRes.handled) {
      const msg = apiRes.message || 'Server-side erasure re-verification endpoint is unavailable.';
      return {
        success: false,
        code: apiRes.code || 'REVERIFY_UNAVAILABLE',
        message: msg,
        reverifiedPaths: [],
        stillBlocked: [],
        error: new Error(msg),
      };
    }
    return {
      success: apiRes.success,
      code: apiRes.code,
      message: apiRes.message,
      websiteId: apiRes.websiteId || cleanId,
      cleanupStatus: apiRes.cleanupStatus || apiRes.storageCleanupStatus,
      deletedStorageObjects: apiRes.deletedStorageObjects,
      failedStoragePaths: apiRes.failedStoragePaths,
      manualReviewRequired: apiRes.manualReviewRequired,
      manualReviewAssetPaths: apiRes.manualReviewAssetPaths,
      preservedReferencedAssetPaths: apiRes.preservedReferencedAssetPaths,
      concurrentReferenceConflicts: apiRes.concurrentReferenceConflicts,
      storageCleanupWarning: apiRes.storageCleanupWarning,
      storageCleanupRecordingFailed: apiRes.storageCleanupRecordingFailed,
      storageCleanupRecordingErrorCode: apiRes.storageCleanupRecordingErrorCode,
      staleLeaseRejected: apiRes.staleLeaseRejected,
      rejectedReservationPaths: apiRes.rejectedReservationPaths,
      erasureReport: apiRes.erasureReport,
      finalVerification: apiRes.finalVerification,
      finalErasureOutcome: apiRes.finalErasureOutcome,
      reverifiedPaths: Array.isArray(apiRes.reverifiedPaths) ? apiRes.reverifiedPaths : [],
      stillBlocked: Array.isArray(apiRes.stillBlocked)
        ? (apiRes.stillBlocked as AdminErasureReverifyResult['stillBlocked'])
        : [],
      schemaAudit: apiRes.schemaAudit,
      job: (apiRes.job as ErasureJobSummary) || null,
      objects: Array.isArray(apiRes.objects)
        ? (apiRes.objects as AdminErasureReverifyResult['objects'])
        : undefined,
      blockingReferences: Array.isArray(apiRes.blockingReferences)
        ? (apiRes.blockingReferences as AdminErasureReverifyResult['blockingReferences'])
        : undefined,
      statusCode: apiRes.statusCode,
      retryAfterSec: apiRes.retryAfterSec,
      error: apiRes.success ? null : new Error(apiRes.message),
    };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error('Failed to re-verify website erasure job');
    return {
      success: false,
      message: error.message,
      reverifiedPaths: [],
      stillBlocked: [],
      error,
    };
  }
}

// ==============================================================================
// Multi-Tenant Stores Database API (public.stores)
// ==============================================================================
export interface RawStoreRow {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  category?: string | null;
  currency?: string | null;
  phone?: string | null;
  address?: string | null;
  created_at?: string;
}

export function mapDatabaseRowToStore(row: RawStoreRow): Store {
  return {
    id: row.id,
    name: row.name || 'My Store',
    slug: row.slug || 'my-store',
    category: row.category || 'General E-Commerce',
    currency: row.currency || '৳',
    phone: row.phone || '',
    address: row.address || '',
    createdAt: row.created_at
      ? new Date(row.created_at).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0],
  };
}

export async function fetchUserStoresFromDb(): Promise<{ data: Store[] | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    const authState = await ensureActiveSupabaseSession();
    if (authState.error || !authState.user) {
      return {
        data: null,
        error:
          authState.error ||
          new Error('Unable to verify your login session while loading stores. Please sign in and retry.'),
      };
    }
    const user = authState.user;

    const { data, error } = await supabase
      .from('stores')
      .select('*')
      .order('created_at', { ascending: true });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch stores') };
    }

    const rows = ((data as RawStoreRow[]) || []).slice().sort((a, b) => {
      const aOwned = a.owner_id === user.id ? 0 : 1;
      const bOwned = b.owner_id === user.id ? 0 : 1;
      if (aOwned !== bOwned) return aOwned - bOwned;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });

    return { data: rows.map(mapDatabaseRowToStore), error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to load stores from database'),
    };
  }
}

export function isRlsPolicyError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  return err.code === '42501' || msg.includes('row-level security');
}

export async function createStoreInDb(params: {
  name: string;
  slug?: string;
  category?: string;
  currency?: string;
  phone?: string;
  address?: string;
}): Promise<{ data: Store | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: new Error('Supabase is not configured') };
  }
  try {
    const authState = await ensureActiveSupabaseSession();
    if (authState.error || !authState.user || !authState.session?.access_token) {
      return {
        data: null,
        error: authState.error || new Error('Authentication required to create a store'),
      };
    }
    const user = authState.user;

    // Prevent duplicate stores if this user already owns a store in public.stores
    const { data: existingOwnedRows, error: precheckError } = await supabase
      .from('stores')
      .select('*')
      .eq('owner_id', user.id)
      .order('created_at', { ascending: true })
      .limit(1);

    if (precheckError) {
      return {
        data: null,
        error: new Error(
          isRlsPolicyError(precheckError)
            ? `Store workspace access was rejected by database row-level security (42501): ${precheckError.message}. Please sign in again and retry.`
            : precheckError.message || 'Failed to verify existing store workspace'
        ),
      };
    }

    if (Array.isArray(existingOwnedRows) && existingOwnedRows.length > 0) {
      return { data: mapDatabaseRowToStore(existingOwnedRows[0] as RawStoreRow), error: null };
    }

    const cleanName = (params.name || '').trim() || 'My Store';
    let targetSlug = sanitizeStoreSlug(params.slug || cleanName, user.id.slice(0, 6));

    const basePayload = {
      owner_id: user.id,
      name: cleanName,
      category: (params.category || 'General E-Commerce').trim(),
      currency: (params.currency || '৳').trim(),
      phone: (params.phone || '').trim(),
      address: (params.address || '').trim(),
    };

    // CRITICAL: Do NOT chain .select('*') on stores INSERT.
    // Production RLS evaluates SELECT USING (can_access_store(id)) in the pre-insert snapshot
    // when RETURNING * is requested, causing 42501 ("new row violates row-level security policy").
    const { error: insertError } = await supabase
      .from('stores')
      .insert({ ...basePayload, slug: targetSlug });

    if (insertError) {
      if (isRlsPolicyError(insertError)) {
        return {
          data: null,
          error: new Error(
            `Store creation was rejected by database row-level security (42501): ${insertError.message}. Please verify your active login session and retry.`
          ),
        };
      }

      if (insertError.code === '23505') {
        const retrySuffix = `${user.id.slice(0, 4)}${Math.random().toString(36).slice(2, 6)}`;
        targetSlug = sanitizeStoreSlug(cleanName, retrySuffix);
        const { error: retryErr } = await supabase
          .from('stores')
          .insert({ ...basePayload, slug: targetSlug });

        if (retryErr) {
          return {
            data: null,
            error: new Error(
              isRlsPolicyError(retryErr)
                ? `Store creation was rejected by database row-level security (42501): ${retryErr.message}. Please verify your active login session and retry.`
                : retryErr.message || 'Failed to create store with unique slug'
            ),
          };
        }
      } else {
        return { data: null, error: new Error(insertError.message || 'Failed to create store in database') };
      }
    }

    // Read the newly committed store in a separate SELECT statement so can_access_store(id) passes cleanly
    const { data: createdRow, error: selectError } = await supabase
      .from('stores')
      .select('*')
      .eq('owner_id', user.id)
      .eq('slug', targetSlug)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (selectError) {
      return {
        data: null,
        error: new Error(
          isRlsPolicyError(selectError)
            ? `Store was created but could not be read due to row-level security (42501): ${selectError.message}`
            : selectError.message || 'Failed to load newly created store'
        ),
      };
    }

    if (createdRow) {
      return { data: mapDatabaseRowToStore(createdRow as RawStoreRow), error: null };
    }

    // Fallback read by owner_id in case a server-side trigger normalized the slug
    const { data: fallbackRow, error: fallbackError } = await supabase
      .from('stores')
      .select('*')
      .eq('owner_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fallbackError || !fallbackRow) {
      return {
        data: null,
        error: new Error(fallbackError?.message || 'Failed to verify newly created store in database'),
      };
    }

    return { data: mapDatabaseRowToStore(fallbackRow as RawStoreRow), error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Unexpected error creating store'),
    };
  }
}

export async function updateStoreInDb(
  storeId: string,
  updates: Partial<Store>
): Promise<{ data: Store | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  const cleanId = (storeId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    return { data: null, error: new Error('Invalid store ID format') };
  }
  try {
    const payload: Record<string, any> = {};
    if (updates.name !== undefined && updates.name.trim()) payload.name = updates.name.trim();
    if (updates.category !== undefined) payload.category = updates.category;
    if (updates.currency !== undefined) payload.currency = updates.currency;
    if (updates.phone !== undefined) payload.phone = updates.phone;
    if (updates.address !== undefined) payload.address = updates.address;
    if (updates.slug !== undefined && updates.slug.trim()) {
      const normalizedSlug = updates.slug
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (normalizedSlug.length >= 3) {
        payload.slug = normalizedSlug;
      }
    }

    const { data, error } = await supabase
      .from('stores')
      .update(payload)
      .eq('id', cleanId)
      .select('*')
      .single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to update store in database') };
    }

    return { data: mapDatabaseRowToStore(data as RawStoreRow), error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to update store'),
    };
  }
}

// ==============================================================================
// Payment Gateway Configurations API (public.payment_gateway_configs)
// ==============================================================================
export interface RawPaymentGatewayConfigRow {
  id: string;
  display_name: string;
  is_enabled: boolean;
  account_number?: string | null;
  account_name?: string | null;
  bank_name?: string | null;
  branch_name?: string | null;
  routing_number?: string | null;
  instructions?: string | null;
}

export async function fetchPaymentGatewayConfigsFromDb(): Promise<{
  data: PaymentGatewayConfig[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('payment_gateway_configs')
      .select('*')
      .order('id', { ascending: true });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch payment gateway configs') };
    }

    const rows = (data as RawPaymentGatewayConfigRow[]) || [];
    if (rows.length === 0) {
      return { data: null, error: null };
    }

    const orderRank: Record<string, number> = {
      bkash: 1,
      nagad: 2,
      bank_transfer: 3,
      whatsapp_support: 4,
    };

    const isKnownGatewayId = (
      val: string
    ): val is PaymentGatewayConfig['id'] =>
      val === 'bkash' ||
      val === 'nagad' ||
      val === 'bank_transfer' ||
      val === 'whatsapp_support';

    const mapped: PaymentGatewayConfig[] = rows
      .filter((r) => isKnownGatewayId(r.id))
      .sort((a, b) => (orderRank[a.id] || 99) - (orderRank[b.id] || 99))
      .map((r) => ({
        id: r.id as PaymentGatewayConfig['id'],
        displayName: r.display_name,
        isEnabled: Boolean(r.is_enabled),
        accountNumber: r.account_number ?? '',
        ...(r.account_name !== null && r.account_name !== undefined ? { accountName: r.account_name } : {}),
        ...(r.bank_name !== null && r.bank_name !== undefined ? { bankName: r.bank_name } : {}),
        ...(r.branch_name !== null && r.branch_name !== undefined ? { branchName: r.branch_name } : {}),
        ...(r.routing_number !== null && r.routing_number !== undefined ? { routingNumber: r.routing_number } : {}),
        instructions: r.instructions || '',
      }));

    return { data: mapped, error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to load payment gateway configurations'),
    };
  }
}

export async function adminUpdatePaymentGatewayConfigInDb(
  gatewayId: PaymentGatewayConfig['id'],
  updates: Partial<PaymentGatewayConfig>
): Promise<{ success: boolean; message: string; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { success: true, message: 'Saved locally', error: null };
  }
  try {
    const { revalidateAdminBeforeAction } = await import('./adminSecurity');
    const precheck = await revalidateAdminBeforeAction({
      action: 'admin_update_payment_gateway_config',
      targetType: 'gateway',
      targetId: gatewayId,
      requireAal2: true,
    });
    if (!precheck.allowed) {
      const msg =
        precheck.errorMessage ||
        'Verified TOTP multi-factor authenticator verification (AAL2) is required.';
      return { success: false, message: msg, error: new Error(msg) };
    }

    const apiRes = await callServerAdminWebsiteActionApi({
      action: 'update_payment_gateway_config',
      gatewayId,
      updates,
    });
    if (apiRes.handled) {
      return {
        success: apiRes.success,
        message: apiRes.message,
        error: apiRes.success ? null : new Error(apiRes.message),
      };
    }

    const failClosedMsg =
      apiRes.message ||
      'Server-side administrative action endpoint (/api/admin-website-action) is unavailable. Gateway update aborted fail-closed.';
    return { success: false, message: failClosedMsg, error: new Error(failClosedMsg) };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error('Failed to update payment gateway configuration');
    return { success: false, message: error.message, error };
  }
}

// ==============================================================================
// Service Pricing Catalog & Admin Website Lifecycle Audit Logs
// ==============================================================================
export interface RawServicePricingCatalogRow {
  service_type: ServicePricingCatalogEntry['serviceType'];
  service_code: string;
  plan_tier_label: string;
  price_bdt: number | string;
  setup_fee_bdt: number | string;
  is_active: boolean;
  updated_at?: string;
}

export function buildCanonicalServicePricingCatalog(): ServicePricingCatalogEntry[] {
  return [
    {
      serviceType: 'website_subscription',
      serviceCode: 'website_lite',
      planTierLabel: DEFAULT_WEBSITE_SUBSCRIPTION_PLAN.name,
      priceBdt: DEFAULT_WEBSITE_SUBSCRIPTION_PLAN.priceMonthly,
      setupFeeBdt: 0,
      isActive: true,
    },
    ...WEBSITE_DEVELOPMENT_PACKAGES.map((pkg) => ({
      serviceType: 'website_package' as const,
      serviceCode: pkg.id,
      planTierLabel: pkg.name,
      priceBdt: pkg.priceOneTime,
      setupFeeBdt: 0,
      isActive: true,
    })),
    {
      serviceType: 'website_package',
      serviceCode: 'custom_setup',
      planTierLabel: 'Custom Setup',
      priceBdt: 3500,
      setupFeeBdt: 0,
      isActive: true,
    },
    ...DASHBOARD_SUBSCRIPTION_PLANS.map((plan) => ({
      serviceType: 'dashboard_plan' as const,
      serviceCode: plan.id,
      planTierLabel: plan.name,
      priceBdt: plan.priceMonthly,
      setupFeeBdt: 0,
      isActive: true,
    })),
    ...AI_AUTOMATION_PACKAGES.map((auto) => ({
      serviceType: 'ai_automation' as const,
      serviceCode: auto.id,
      planTierLabel: auto.name,
      priceBdt: auto.priceMonthly,
      setupFeeBdt: typeof auto.setupFee === 'number' ? auto.setupFee : 0,
      isActive: true,
    })),
  ];
}

export function isMissingServicePricingTableError(err: {
  code?: string;
  message?: string;
  details?: string;
} | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = `${err.message || ''} ${err.details || ''}`;
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    /could not find the table.*service_pricing_catalog/i.test(msg) ||
    /relation.*service_pricing_catalog.*does not exist/i.test(msg) ||
    /schema cache.*service_pricing_catalog/i.test(msg)
  );
}

export async function ensureActiveSupabaseSession(): Promise<{
  session: Session | null;
  user: SupabaseUser | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { session: null, user: null, error: new Error('Supabase client is not configured.') };
  }
  try {
    let {
      data: { session },
    } = await supabase.auth.getSession();

    const nowSec = Math.floor(Date.now() / 1000);
    const isExpiringSoon =
      !session?.access_token ||
      (typeof session.expires_at === 'number' && session.expires_at <= nowSec + 60);

    if (isExpiringSoon) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.data?.session) {
        session = refreshed.data.session;
      }
    }

    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();

    if (userErr || !user || !session?.access_token) {
      // One more refresh attempt if getUser rejected a stale cached token or access_token was missing
      const retryRefresh = await supabase.auth.refreshSession();
      if (retryRefresh.data?.session?.user && retryRefresh.data.session.access_token) {
        return {
          session: retryRefresh.data.session,
          user: retryRefresh.data.session.user,
          error: null,
        };
      }
      return {
        session: null,
        user: null,
        error: new Error(
          'Your login session has expired. Please sign in again to continue.'
        ),
      };
    }

    return { session, user, error: null };
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const isNetwork = /failed to fetch|networkerror|load failed|fetch failed/i.test(rawMsg);
    return {
      session: null,
      user: null,
      error: new Error(
        isNetwork
          ? 'Network error while verifying your login session. Please check your internet connection and retry.'
          : 'Unable to verify your login session. Please refresh or sign in again.'
      ),
    };
  }
}

export async function verifyServicePricingViaServer(params?: {
  serviceType?: string;
  serviceId?: string;
  serviceName?: string;
  planTier?: string;
  includeSetupFee?: boolean;
}): Promise<{
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  catalog?: ServicePricingCatalogEntry[];
  catalogSource?: string;
  resolvedPrice?: {
    serviceType: string;
    serviceId: string;
    subdomain?: string;
    businessName?: string;
    planTierLabel: string;
    amount: number;
    monthlyAmount?: number;
    setupAmount?: number;
    currency: string;
  };
} | null> {
  if (typeof window === 'undefined' || !isSupabaseConfigured || !supabase) {
    return null;
  }

  const authState = await ensureActiveSupabaseSession();
  if (!authState.session?.access_token) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_EXPIRED',
      error:
        authState.error?.message ||
        'Your login session has expired. Please sign in again to submit payment.',
    };
  }

  try {
    const isSpecific = Boolean(params?.serviceType);
    const res = await fetch('/api/verify-pricing', {
      method: isSpecific ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${authState.session.access_token}`,
        Accept: 'application/json',
        ...(isSpecific ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(isSpecific ? { body: JSON.stringify(params) } : {}),
      cache: 'no-store',
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      // Static Vite SPA dev server without serverless /api mounted — return null to fall back cleanly
      return null;
    }

    const json = (await res.json()) as Record<string, any>;
    return {
      ok: Boolean(res.ok && json?.ok),
      status: res.status,
      code: typeof json?.code === 'string' ? json.code : undefined,
      error: typeof json?.error === 'string' ? json.error : undefined,
      catalog: Array.isArray(json?.catalog) ? json.catalog : undefined,
      catalogSource: typeof json?.catalogSource === 'string' ? json.catalogSource : undefined,
      resolvedPrice:
        json?.resolvedPrice && typeof json.resolvedPrice === 'object'
          ? json.resolvedPrice
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function fetchServicePricingCatalogFromDb(): Promise<{
  data: ServicePricingCatalogEntry[] | null;
  error: Error | null;
  code?: string;
  source?: 'database' | 'server_api' | 'canonical_fallback';
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    // 1. Ensure authenticated user session token is fresh before querying authenticated-only catalog
    const authState = await ensureActiveSupabaseSession();
    if (!authState.user) {
      return {
        data: null,
        code: 'AUTH_EXPIRED',
        error:
          authState.error ||
          new Error('Please sign in again to verify active service pricing.'),
      };
    }

    // 2. Try serverless /api/verify-pricing endpoint first when mounted on Vercel
    const serverCheck = await verifyServicePricingViaServer();
    if (serverCheck) {
      if (serverCheck.ok && Array.isArray(serverCheck.catalog) && serverCheck.catalog.length > 0) {
        return {
          data: serverCheck.catalog,
          error: null,
          source: 'server_api',
        };
      }
      if (serverCheck.code === 'AUTH_EXPIRED' || serverCheck.code === 'AUTH_REQUIRED') {
        return {
          data: null,
          code: 'AUTH_EXPIRED',
          error: new Error(
            serverCheck.error || 'Your login session has expired. Please sign in again.'
          ),
        };
      }
    }

    // 3. Direct PostgREST query with refreshed user JWT
    const { data, error } = await supabase
      .from('service_pricing_catalog')
      .select('*')
      .order('service_type', { ascending: true })
      .order('service_code', { ascending: true });

    if (error) {
      if (isMissingServicePricingTableError(error)) {
        return {
          data: buildCanonicalServicePricingCatalog(),
          error: null,
          source: 'canonical_fallback',
        };
      }
      const errCode = String(error.code || '');
      const errMsg = error.message || 'Failed to fetch service pricing catalog';
      if (
        errCode === 'PGRST301' ||
        errCode === '42501' ||
        /jwt|unauthorized|permission denied/i.test(errMsg)
      ) {
        return {
          data: null,
          code: 'AUTH_EXPIRED',
          error: new Error(
            'Your session lacks permission or has expired. Please sign out and sign in again to submit payment.'
          ),
        };
      }
      if (/failed to fetch|networkerror|load failed|fetch failed/i.test(errMsg)) {
        return {
          data: null,
          code: 'NETWORK_ERROR',
          error: new Error(
            'Network connection error while verifying service pricing. Please check your internet connection and retry.'
          ),
        };
      }
      return { data: null, code: 'QUERY_ERROR', error: new Error(errMsg) };
    }

    const rawRows = (data as RawServicePricingCatalogRow[]) || [];
    if (rawRows.length === 0) {
      return {
        data: buildCanonicalServicePricingCatalog(),
        error: null,
        source: 'canonical_fallback',
      };
    }

    const mapped: ServicePricingCatalogEntry[] = rawRows.map((row) => ({
      serviceType: row.service_type,
      serviceCode: row.service_code,
      planTierLabel: row.plan_tier_label,
      priceBdt: Number(row.price_bdt) || 0,
      setupFeeBdt: Number(row.setup_fee_bdt) || 0,
      isActive: Boolean(row.is_active),
      updatedAt: row.updated_at,
    }));

    return { data: mapped, error: null, source: 'database' };
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const isNetwork = /failed to fetch|networkerror|load failed|fetch failed/i.test(rawMsg);
    return {
      data: null,
      code: isNetwork ? 'NETWORK_ERROR' : 'UNKNOWN_ERROR',
      error: new Error(
        isNetwork
          ? 'Network connection error while verifying service pricing. Please check your internet connection and retry.'
          : rawMsg || 'Failed to load service pricing catalog'
      ),
    };
  }
}

export interface RawWebsiteLifecycleAuditLogRow {
  id: string;
  website_id: string;
  admin_id: string;
  action: 'suspend' | 'reactivate' | 'renew' | 'delete';
  reason: string;
  verified_payment_request_id?: string | null;
  previous_status?: string | null;
  new_status?: string | null;
  previous_deployment_status?: string | null;
  new_deployment_status?: string | null;
  payment_status_snapshot?: string | null;
  previous_period_end?: string | null;
  new_period_end?: string | null;
  created_at: string;
}

export async function fetchWebsiteLifecycleAuditLogsFromDb(limit = 50): Promise<{
  data: WebsiteLifecycleAuditLog[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  const client = supabase;
  const clampedLimit = Math.max(1, Math.min(limit, 200));
  const cooldownRemaining = getCooldownRemainingSec('supabase:rest:audit_logs');
  if (cooldownRemaining > 0) {
    return {
      data: null,
      error: new Error(formatRateLimitWaitMessage(cooldownRemaining, 'audit log requests')),
    };
  }
  return coalesceInFlight(`supabase:read:audit_logs:${clampedLimit}`, async () => {
    try {
      const { data, error, status } = await client
        .from('website_lifecycle_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(clampedLimit);

      if (error) {
        if (status === 429) {
          setCooldown('supabase:rest:audit_logs', 10);
        }
        return { data: null, error: new Error(error.message || 'Failed to fetch lifecycle audit logs') };
      }

      clearCooldown('supabase:rest:audit_logs');
      const mapped: WebsiteLifecycleAuditLog[] = ((data as RawWebsiteLifecycleAuditLogRow[]) || []).map((row) => ({
        id: row.id,
        websiteId: row.website_id,
        adminId: row.admin_id,
        action: row.action,
        reason: row.reason,
        verifiedPaymentRequestId: row.verified_payment_request_id ?? null,
        previousStatus: row.previous_status ?? null,
        newStatus: row.new_status ?? null,
        previousDeploymentStatus: row.previous_deployment_status ?? null,
        newDeploymentStatus: row.new_deployment_status ?? null,
        paymentStatusSnapshot: row.payment_status_snapshot ?? null,
        previousPeriodEnd: row.previous_period_end ?? null,
        newPeriodEnd: row.new_period_end ?? null,
        createdAt: row.created_at,
      }));

      return { data: mapped, error: null };
    } catch (err: unknown) {
      return {
        data: null,
        error: err instanceof Error ? err : new Error('Failed to load lifecycle audit logs'),
      };
    }
  });
}

// ==============================================================================
// Multi-Tenant Store Catalog, Orders, Customers, Inventory, Team & Support CRUD
// ==============================================================================
interface RawProductRow {
  id: string;
  store_id: string;
  website_id?: string | null;
  category_id?: string | null;
  name: string;
  sku: string;
  category?: string | null;
  price: number | string;
  cost_price?: number | string | null;
  stock: number;
  low_stock_threshold?: number | null;
  status?: 'active' | 'draft' | 'archived' | null;
  description?: string | null;
  image_url?: string | null;
  is_visible?: boolean | null;
  sort_order?: number | null;
  sales_count?: number | null;
  rating?: number | string | null;
  created_at?: string;
}

const OPTIONAL_PRODUCT_COLUMNS = ['image_url', 'is_visible', 'sort_order'] as const;
type OptionalProductColumn = (typeof OPTIONAL_PRODUCT_COLUMNS)[number];

function isMissingAssignmentsTableError(error: any): boolean {
  const code = String(error?.code || '').trim();
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('product_category_assignments') &&
      (msg.includes('does not exist') ||
        msg.includes('schema cache') ||
        msg.includes('not found') ||
        msg.includes('could not find')))
  );
}

function isMissingSchemaColumnError(error: any): boolean {
  const code = String(error?.code || '').trim();
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === 'PGRST204' ||
    code === '42703' ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
}

function findMissingOptionalProductColumn(
  error: any,
  payload: Record<string, unknown>
): OptionalProductColumn | null {
  const combined = `${String(error?.message || '')} ${String(error?.details || '')} ${String(error?.hint || '')}`.toLowerCase();
  for (const col of OPTIONAL_PRODUCT_COLUMNS) {
    if (col in payload && combined.includes(col)) {
      return col;
    }
  }
  return null;
}

async function hydrateProductCategoryAssignments(
  productIds: string[],
  storeId?: string
): Promise<{
  assignmentsMap: Map<string, string[]>;
  tableUnavailable?: boolean;
  error: Error | null;
}> {
  const assignmentsMap = new Map<string, string[]>();
  const cleanIds = Array.from(new Set(productIds.filter((id) => UUID_REGEX.test(id))));
  if (!isSupabaseConfigured || !supabase || cleanIds.length === 0) {
    return { assignmentsMap, error: null };
  }
  try {
    let query = supabase
      .from('product_category_assignments')
      .select('product_id, category_id')
      .in('product_id', cleanIds);
    if (storeId && UUID_REGEX.test(storeId)) {
      query = query.eq('store_id', storeId);
    }

    let { data: assignments, error: assignErr } = await query;

    if (
      assignErr &&
      storeId &&
      isMissingSchemaColumnError(assignErr) &&
      String(assignErr.message || '').toLowerCase().includes('store_id')
    ) {
      const retry = await supabase
        .from('product_category_assignments')
        .select('product_id, category_id')
        .in('product_id', cleanIds);
      assignments = retry.data;
      assignErr = retry.error;
    }

    if (assignErr) {
      if (isMissingAssignmentsTableError(assignErr)) {
        return { assignmentsMap, tableUnavailable: true, error: null };
      }
      return {
        assignmentsMap,
        error: new Error(assignErr.message || 'Failed to load product category assignments'),
      };
    }

    if (Array.isArray(assignments)) {
      for (const item of assignments) {
        if (item?.product_id && item?.category_id) {
          const pId = String(item.product_id);
          const cId = String(item.category_id);
          if (!assignmentsMap.has(pId)) assignmentsMap.set(pId, []);
          const list = assignmentsMap.get(pId)!;
          if (!list.includes(cId)) list.push(cId);
        }
      }
    }
    return { assignmentsMap, error: null };
  } catch (err: unknown) {
    return {
      assignmentsMap,
      error: err instanceof Error ? err : new Error('Failed to hydrate category assignments'),
    };
  }
}

function mapRowToProduct(row: RawProductRow, assignedCategoryIds?: string[]): Product {
  const catIds =
    assignedCategoryIds && assignedCategoryIds.length > 0
      ? assignedCategoryIds
      : row.category_id
      ? [row.category_id]
      : undefined;
  return {
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    sku: row.sku,
    category: row.category || 'Uncategorized',
    categoryId: row.category_id || (catIds && catIds[0]) || undefined,
    categoryIds: catIds,
    price: Number(row.price) || 0,
    costPrice: Number(row.cost_price) || 0,
    stock: Number(row.stock) || 0,
    lowStockThreshold: row.low_stock_threshold ?? 10,
    status: row.status === 'draft' || row.status === 'archived' ? row.status : 'active',
    description: row.description || '',
    rating: Number(row.rating) || 5.0,
    salesCount: Number(row.sales_count) || 0,
    image: row.image_url || undefined,
    websiteId: row.website_id || undefined,
    isVisible: row.is_visible ?? true,
    sortOrder: typeof row.sort_order === 'number' ? row.sort_order : 0,
  };
}

export async function fetchProductsByIdsFromDb(productIds: string[]): Promise<{
  data: Product[] | null;
  error: Error | null;
}> {
  const cleanIds = Array.from(new Set(productIds.filter((id) => UUID_REGEX.test(id))));
  if (!isSupabaseConfigured || !supabase || cleanIds.length === 0) {
    return { data: [], error: null };
  }
  try {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .in('id', cleanIds);
    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch products by ID') };
    }
    const rawRows = (data as RawProductRow[]) || [];
    const { assignmentsMap, error: assignErr } = await hydrateProductCategoryAssignments(
      rawRows.map((r) => r.id)
    );
    if (assignErr) {
      return { data: null, error: assignErr };
    }
    return {
      data: rawRows.map((r) => mapRowToProduct(r, assignmentsMap.get(r.id))),
      error: null,
    };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load products by ID') };
  }
}

export async function fetchStoreProductsFromDb(storeId: string): Promise<{
  data: Product[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: null };
  }
  try {
    let { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('store_id', storeId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (
      error &&
      (error.code === 'PGRST204' ||
        (error.message || '').includes('sort_order') ||
        (error.message || '').includes('column'))
    ) {
      const retry = await supabase
        .from('products')
        .select('*')
        .eq('store_id', storeId)
        .order('created_at', { ascending: false });
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch products') };
    }

    const rawRows = (data as RawProductRow[]) || [];
    if (rawRows.length === 0) {
      return { data: [], error: null };
    }

    const { assignmentsMap, error: assignErr } = await hydrateProductCategoryAssignments(
      rawRows.map((r) => r.id),
      storeId
    );
    if (assignErr) {
      return { data: null, error: assignErr };
    }

    return {
      data: rawRows.map((row) => mapRowToProduct(row, assignmentsMap.get(row.id))),
      error: null,
    };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load products') };
  }
}

export async function createProductInDb(
  storeId: string,
  prod: Omit<Product, 'id' | 'salesCount' | 'rating'>
): Promise<{ data: Product | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: new Error('Valid store is required to create a product') };
  }
  try {
    const cleanWebsiteId =
      prod.websiteId && UUID_REGEX.test(prod.websiteId.trim()) ? prod.websiteId.trim() : null;

    // Never send category_id to public.products until the DB migration exists.
    // website_id exists on production public.products and is preserved alongside core columns.
    const insertPayload: Record<string, unknown> = {
      store_id: storeId,
      name: prod.name.trim(),
      sku: prod.sku.trim(),
      category: (prod.category || 'Uncategorized').trim(),
      price: Number(prod.price) || 0,
      cost_price: Number(prod.costPrice) || 0,
      stock: Math.max(0, Math.trunc(Number(prod.stock) || 0)),
      low_stock_threshold: Math.max(0, Math.trunc(Number(prod.lowStockThreshold) || 10)),
      status: prod.status || 'active',
      description: prod.description || '',
      sales_count: 0,
      rating: 5.0,
    };

    if (prod.websiteId !== undefined) {
      insertPayload.website_id = cleanWebsiteId;
    }
    if (prod.image !== undefined) {
      insertPayload.image_url = prod.image.trim() || null;
    }
    if (prod.isVisible !== undefined) {
      insertPayload.is_visible = Boolean(prod.isVisible);
    }
    if (prod.sortOrder !== undefined) {
      insertPayload.sort_order = Math.trunc(Number(prod.sortOrder) || 0);
    }

    const activePayload: Record<string, unknown> = { ...insertPayload };
    const strippedOptionalCols = new Set<OptionalProductColumn>();

    let { data, error } = await supabase
      .from('products')
      .insert(activePayload)
      .select('*')
      .single();

    // Strip only the specific missing optional schema column individually without dropping website_id
    while (error && isMissingSchemaColumnError(error)) {
      const missingCol = findMissingOptionalProductColumn(error, activePayload);
      if (missingCol) {
        delete activePayload[missingCol];
        strippedOptionalCols.add(missingCol);
      } else {
        const remainingOptional = OPTIONAL_PRODUCT_COLUMNS.find((col) => col in activePayload);
        if (!remainingOptional) break;
        delete activePayload[remainingOptional];
        strippedOptionalCols.add(remainingOptional);
      }
      const retry = await supabase.from('products').insert(activePayload).select('*').single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to create product') };
    }

    const createdRow = data as RawProductRow;
    const createdProductId = createdRow.id;
    const requestedCategoryIds = Array.isArray(prod.categoryIds)
      ? Array.from(new Set(prod.categoryIds.filter((id) => UUID_REGEX.test(id))))
      : [];

    if (requestedCategoryIds.length > 0) {
      const assignRes = await syncProductCategoryAssignmentsInDb(
        createdProductId,
        requestedCategoryIds,
        {
          storeId,
          websiteId: createdRow.website_id ? String(createdRow.website_id) : cleanWebsiteId,
        }
      );
      if (!assignRes.success) {
        await supabase.from('products').delete().eq('id', createdProductId).eq('store_id', storeId);
        return {
          data: null,
          error: assignRes.error || new Error('Failed to save product category assignments'),
        };
      }
    }

    const effectiveCategoryId =
      requestedCategoryIds.length > 0 ? requestedCategoryIds[0] : prod.categoryId;
    const mapped = mapRowToProduct(createdRow, requestedCategoryIds);

    return {
      data: {
        ...mapped,
        ...(strippedOptionalCols.has('image_url') && prod.image !== undefined
          ? { image: prod.image }
          : {}),
        ...(strippedOptionalCols.has('is_visible') && prod.isVisible !== undefined
          ? { isVisible: prod.isVisible }
          : {}),
        ...(strippedOptionalCols.has('sort_order') && prod.sortOrder !== undefined
          ? { sortOrder: prod.sortOrder }
          : {}),
        websiteId: mapped.websiteId ?? (prod.websiteId !== undefined ? prod.websiteId : undefined),
        categoryId: effectiveCategoryId ?? mapped.categoryId,
        categoryIds: prod.categoryIds ?? mapped.categoryIds,
        discountPrice: prod.discountPrice,
      },
      error: null,
    };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to create product') };
  }
}

export async function updateProductInDb(
  productId: string,
  updates: Partial<Product>,
  storeId?: string
): Promise<{ data: Product | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(productId)) {
    return { data: null, error: new Error('Invalid product ID') };
  }
  const hasExplicitStoreId = storeId !== undefined && storeId !== '';
  if (hasExplicitStoreId && !UUID_REGEX.test(storeId.trim())) {
    return { data: null, error: new Error('Invalid store ID') };
  }
  const scopedStoreId = hasExplicitStoreId ? storeId.trim() : undefined;
  try {
    // Never send category_id to public.products until the DB migration exists.
    const updatePayload: Record<string, unknown> = {};
    if (updates.name !== undefined) updatePayload.name = updates.name.trim();
    if (updates.sku !== undefined) updatePayload.sku = updates.sku.trim();
    if (updates.category !== undefined) updatePayload.category = updates.category;
    if (updates.price !== undefined) updatePayload.price = Number(updates.price) || 0;
    if (updates.costPrice !== undefined) updatePayload.cost_price = Number(updates.costPrice) || 0;
    if (updates.stock !== undefined) {
      updatePayload.stock = Math.max(0, Math.trunc(Number(updates.stock) || 0));
    }
    if (updates.lowStockThreshold !== undefined) {
      updatePayload.low_stock_threshold = Math.max(
        0,
        Math.trunc(Number(updates.lowStockThreshold) || 0)
      );
    }
    if (updates.status !== undefined) updatePayload.status = updates.status;
    if (updates.description !== undefined) updatePayload.description = updates.description;
    if (updates.salesCount !== undefined) {
      updatePayload.sales_count = Math.max(0, Math.trunc(Number(updates.salesCount) || 0));
    }
    if (updates.rating !== undefined) updatePayload.rating = Number(updates.rating) || 5.0;
    if (updates.websiteId !== undefined) {
      updatePayload.website_id =
        updates.websiteId && UUID_REGEX.test(updates.websiteId.trim())
          ? updates.websiteId.trim()
          : null;
    }
    if (updates.image !== undefined) {
      updatePayload.image_url = updates.image.trim() || null;
    }
    if (updates.isVisible !== undefined) {
      updatePayload.is_visible = Boolean(updates.isVisible);
    }
    if (updates.sortOrder !== undefined) {
      updatePayload.sort_order = Math.trunc(Number(updates.sortOrder) || 0);
    }

    // Pre-check website scope transitions BEFORE updating public.products so
    // existing website-specific assignments are never silently hidden or orphaned.
    let prevWebsiteIdForScopeSync: string | null | undefined;
    let websiteIdChanged = false;
    let hasExistingAssignmentsOnWebsiteChange = false;
    let assignmentsSupportsStoreIdOnWebsiteChange = true;
    if (updates.websiteId !== undefined) {
      const targetNextWebsiteId = (updatePayload.website_id as string | null) ?? null;
      let preQuery = supabase
        .from('products')
        .select('id, store_id, website_id')
        .eq('id', productId);
      if (scopedStoreId) preQuery = preQuery.eq('store_id', scopedStoreId);
      const preRes = await preQuery.maybeSingle();
      if (preRes.error) {
        return { data: null, error: new Error(preRes.error.message || 'Failed to verify product') };
      }
      if (!preRes.data) {
        return { data: null, error: new Error('Product not found or access denied') };
      }
      const preStoreId = String(preRes.data.store_id || scopedStoreId || '');
      prevWebsiteIdForScopeSync =
        preRes.data.website_id && UUID_REGEX.test(String(preRes.data.website_id))
          ? String(preRes.data.website_id)
          : null;
      websiteIdChanged = prevWebsiteIdForScopeSync !== targetNextWebsiteId;

      if (websiteIdChanged && UUID_REGEX.test(preStoreId)) {
        let existingAssignRes = await supabase
          .from('product_category_assignments')
          .select('category_id')
          .eq('product_id', productId)
          .eq('store_id', preStoreId);

        if (
          existingAssignRes.error &&
          isMissingSchemaColumnError(existingAssignRes.error) &&
          String(existingAssignRes.error.message || '').toLowerCase().includes('store_id')
        ) {
          assignmentsSupportsStoreIdOnWebsiteChange = false;
          existingAssignRes = await supabase
            .from('product_category_assignments')
            .select('category_id')
            .eq('product_id', productId);
        }

        if (existingAssignRes.error && !isMissingAssignmentsTableError(existingAssignRes.error)) {
          return {
            data: null,
            error: new Error(
              existingAssignRes.error.message || 'Failed to verify product category assignments'
            ),
          };
        }

        if (!existingAssignRes.error) {
          const existingAssignedIds = Array.from(
            new Set(
              (existingAssignRes.data || [])
                .map((r: any) => String(r?.category_id || '').trim())
                .filter((id) => UUID_REGEX.test(id))
            )
          );
          hasExistingAssignmentsOnWebsiteChange = existingAssignedIds.length > 0;

          const effectiveTargetCatIds =
            'categoryIds' in updates && Array.isArray(updates.categoryIds)
              ? Array.from(new Set(updates.categoryIds.filter((id) => UUID_REGEX.test(id))))
              : existingAssignedIds;

          if (effectiveTargetCatIds.length > 0) {
            const { data: targetCats, error: targetCatsErr } = await supabase
              .from('product_categories')
              .select('id, name, store_id, website_id')
              .eq('store_id', preStoreId)
              .in('id', effectiveTargetCatIds);

            if (targetCatsErr && !isMissingProductCategoriesTableError(targetCatsErr)) {
              return {
                data: null,
                error: new Error(targetCatsErr.message || 'Failed to validate category scopes'),
              };
            }

            if (!targetCatsErr && Array.isArray(targetCats)) {
              const incompatible = targetCats.filter((c: any) => {
                const catSiteId =
                  c?.website_id && UUID_REGEX.test(String(c.website_id))
                    ? String(c.website_id)
                    : null;
                return catSiteId !== null && catSiteId !== targetNextWebsiteId;
              });
              if (incompatible.length > 0) {
                const names = incompatible.map((c: any) => c.name || c.id).join(', ');
                return {
                  data: null,
                  error: new Error(
                    `Cannot change product storefront: assigned website-specific category (${names}) belongs to another website. Remove or replace it first.`
                  ),
                };
              }
            }
          }
        }
      }
    }

    const activePayload: Record<string, unknown> = { ...updatePayload };
    const strippedOptionalCols = new Set<OptionalProductColumn>();
    let updatedRow: RawProductRow | null = null;

    if (Object.keys(activePayload).length > 0) {
      let updateQuery = supabase
        .from('products')
        .update(activePayload)
        .eq('id', productId);
      if (scopedStoreId) updateQuery = updateQuery.eq('store_id', scopedStoreId);
      let { data, error } = await updateQuery.select('*').single();

      // Handle missing optional schema columns individually without dropping website_id
      while (error && isMissingSchemaColumnError(error)) {
        const missingCol = findMissingOptionalProductColumn(error, activePayload);
        if (missingCol) {
          delete activePayload[missingCol];
          strippedOptionalCols.add(missingCol);
        } else {
          const remainingOptional = OPTIONAL_PRODUCT_COLUMNS.find((col) => col in activePayload);
          if (!remainingOptional) break;
          delete activePayload[remainingOptional];
          strippedOptionalCols.add(remainingOptional);
        }

        if (Object.keys(activePayload).length === 0) {
          error = null;
          data = null;
          break;
        }

        let retryQuery = supabase
          .from('products')
          .update(activePayload)
          .eq('id', productId);
        if (scopedStoreId) retryQuery = retryQuery.eq('store_id', scopedStoreId);
        const retry = await retryQuery.select('*').single();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        return { data: null, error: new Error(error.message || 'Failed to update product') };
      }
      if (data) {
        updatedRow = data as RawProductRow;
      }
    }

    // Verify ownership & fetch latest row if payload was empty or stripped down to metadata-only fields
    if (!updatedRow) {
      let verifyQuery = supabase.from('products').select('*').eq('id', productId);
      if (scopedStoreId) verifyQuery = verifyQuery.eq('store_id', scopedStoreId);
      const existing = await verifyQuery.single();
      if (existing.error || !existing.data) {
        return {
          data: null,
          error: new Error(existing.error?.message || 'Product not found or access denied'),
        };
      }
      updatedRow = existing.data as RawProductRow;
    }

    // Sync junction assignments AFTER product ownership & core update have succeeded
    const effectivePostWebsiteId =
      updatedRow.website_id && UUID_REGEX.test(String(updatedRow.website_id))
        ? String(updatedRow.website_id)
        : null;
    const effectivePostStoreId = scopedStoreId || updatedRow.store_id;

    if ('categoryIds' in updates && Array.isArray(updates.categoryIds)) {
      const cleanCatIds = Array.from(
        new Set(updates.categoryIds.filter((id) => UUID_REGEX.test(id)))
      );
      const assignRes = await syncProductCategoryAssignmentsInDb(productId, cleanCatIds, {
        storeId: effectivePostStoreId,
        websiteId: effectivePostWebsiteId,
      });
      if (!assignRes.success) {
        if (websiteIdChanged && prevWebsiteIdForScopeSync !== undefined) {
          let revertQuery = supabase
            .from('products')
            .update({ website_id: prevWebsiteIdForScopeSync })
            .eq('id', productId);
          if (effectivePostStoreId && UUID_REGEX.test(effectivePostStoreId)) {
            revertQuery = revertQuery.eq('store_id', effectivePostStoreId);
          }
          await revertQuery;
        }
        return {
          data: null,
          error: assignRes.error || new Error('Failed to sync product category assignments'),
        };
      }
    } else if (websiteIdChanged && hasExistingAssignmentsOnWebsiteChange) {
      // Keep surviving store-level / compatible assignment rows aligned with the product's new website_id
      let syncSiteQuery = supabase
        .from('product_category_assignments')
        .update({ website_id: effectivePostWebsiteId })
        .eq('product_id', productId);
      if (
        assignmentsSupportsStoreIdOnWebsiteChange &&
        effectivePostStoreId &&
        UUID_REGEX.test(effectivePostStoreId)
      ) {
        syncSiteQuery = syncSiteQuery.eq('store_id', effectivePostStoreId);
      }
      const { error: syncSiteErr } = await syncSiteQuery;
      if (syncSiteErr && !isMissingAssignmentsTableError(syncSiteErr)) {
        if (prevWebsiteIdForScopeSync !== undefined) {
          let revertQuery = supabase
            .from('products')
            .update({ website_id: prevWebsiteIdForScopeSync })
            .eq('id', productId);
          if (effectivePostStoreId && UUID_REGEX.test(effectivePostStoreId)) {
            revertQuery = revertQuery.eq('store_id', effectivePostStoreId);
          }
          await revertQuery;
        }
        return {
          data: null,
          error: new Error(
            syncSiteErr.message || 'Failed to update category assignment website scope'
          ),
        };
      }
    }

    const mapped = mapRowToProduct(
      updatedRow,
      'categoryIds' in updates ? updates.categoryIds : undefined
    );
    return {
      data: {
        ...mapped,
        ...(strippedOptionalCols.has('image_url') && updates.image !== undefined
          ? { image: updates.image }
          : {}),
        ...(strippedOptionalCols.has('is_visible') && updates.isVisible !== undefined
          ? { isVisible: updates.isVisible }
          : {}),
        ...(strippedOptionalCols.has('sort_order') && updates.sortOrder !== undefined
          ? { sortOrder: updates.sortOrder }
          : {}),
        ...(updates.websiteId !== undefined && mapped.websiteId === undefined
          ? { websiteId: updates.websiteId }
          : {}),
        ...('categoryId' in updates ? { categoryId: updates.categoryId } : {}),
        ...('categoryIds' in updates ? { categoryIds: updates.categoryIds } : {}),
        ...(updates.discountPrice !== undefined ? { discountPrice: updates.discountPrice } : {}),
      },
      error: null,
    };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to update product') };
  }
}

export async function deleteProductInDb(productId: string, storeId?: string): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(productId)) {
    return { error: new Error('Invalid product ID') };
  }
  const hasExplicitStoreId = storeId !== undefined && storeId !== '';
  if (hasExplicitStoreId && !UUID_REGEX.test(storeId.trim())) {
    return { error: new Error('Invalid store ID') };
  }
  const scopedStoreId = hasExplicitStoreId ? storeId.trim() : undefined;
  try {
    // Delete the owned product first so tenant isolation is enforced before touching assignments
    let query = supabase.from('products').delete().eq('id', productId);
    if (scopedStoreId) {
      query = query.eq('store_id', scopedStoreId);
    }
    const { data: deletedRows, error } = await query.select('id');
    if (error) {
      return { error: new Error(error.message || 'Failed to delete product') };
    }
    if (!deletedRows || deletedRows.length === 0) {
      return { error: new Error('Product not found or access denied') };
    }

    const { error: assignErr } = await supabase
      .from('product_category_assignments')
      .delete()
      .eq('product_id', productId);
    if (assignErr && !isMissingAssignmentsTableError(assignErr)) {
      return { error: new Error(assignErr.message || 'Failed to clean up product category assignments') };
    }

    return { error: null };
  } catch (err: unknown) {
    return { error: err instanceof Error ? err : new Error('Failed to delete product') };
  }
}

interface RawProductCategoryRow {
  id: string;
  store_id: string;
  website_id?: string | null;
  name: string;
  slug: string;
  description?: string | null;
  image_url?: string | null;
  sort_order?: number | null;
  is_active?: boolean | null;
  created_at?: string;
  updated_at?: string;
}

function isMissingProductCategoriesTableError(error: any): boolean {
  const code = String(error?.code || '').trim();
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('product_categories') &&
      (msg.includes('does not exist') ||
        msg.includes('schema cache') ||
        msg.includes('not found') ||
        msg.includes('could not find')))
  );
}

function mapRowToProductCategory(row: RawProductCategoryRow): ProductCategory {
  const nowIso = new Date().toISOString();
  return {
    id: row.id,
    storeId: row.store_id,
    ...(row.website_id ? { websiteId: row.website_id } : {}),
    name: row.name,
    slug: row.slug,
    description: row.description || '',
    ...(row.image_url ? { imageUrl: row.image_url } : {}),
    sortOrder: typeof row.sort_order === 'number' ? row.sort_order : 0,
    isActive: row.is_active !== false,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : nowIso,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : nowIso,
  };
}

export async function fetchStoreProductCategoriesFromDb(storeId: string): Promise<{
  data: ProductCategory[] | null;
  tableUnavailable?: boolean;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('product_categories')
      .select('*')
      .eq('store_id', storeId)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      if (isMissingProductCategoriesTableError(error)) {
        return { data: null, tableUnavailable: true, error: null };
      }
      return { data: null, error: new Error(error.message || 'Failed to load product categories') };
    }
    return { data: ((data as RawProductCategoryRow[]) || []).map(mapRowToProductCategory), error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to load product categories'),
    };
  }
}

export async function createProductCategoryInDb(
  storeId: string,
  input: {
    websiteId?: string;
    name: string;
    slug: string;
    description?: string;
    imageUrl?: string;
    sortOrder?: number;
    isActive?: boolean;
  }
): Promise<{
  data: ProductCategory | null;
  tableUnavailable?: boolean;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: new Error('Valid store is required to create a category') };
  }
  try {
    const payload: Record<string, unknown> = {
      store_id: storeId,
      website_id:
        input.websiteId && UUID_REGEX.test(input.websiteId.trim()) ? input.websiteId.trim() : null,
      name: input.name.trim(),
      slug: input.slug.trim().toLowerCase(),
      description: (input.description || '').trim(),
      image_url: input.imageUrl?.trim() || null,
      sort_order: Math.max(0, Math.trunc(Number(input.sortOrder) || 0)),
      is_active: input.isActive !== false,
    };

    const { data, error } = await supabase
      .from('product_categories')
      .insert(payload)
      .select('*')
      .single();

    if (error) {
      if (isMissingProductCategoriesTableError(error)) {
        return { data: null, tableUnavailable: true, error: null };
      }
      return { data: null, error: new Error(error.message || 'Failed to create product category') };
    }

    return { data: mapRowToProductCategory(data as RawProductCategoryRow), error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to create product category'),
    };
  }
}

export async function updateProductCategoryInDb(
  categoryId: string,
  storeId: string,
  updates: Partial<{
    websiteId?: string;
    name: string;
    slug: string;
    description: string;
    imageUrl?: string;
    sortOrder: number;
    isActive: boolean;
  }>
): Promise<{
  data: ProductCategory | null;
  tableUnavailable?: boolean;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(categoryId) || !UUID_REGEX.test(storeId)) {
    return { data: null, tableUnavailable: true, error: null };
  }
  try {
    const payload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (updates.name !== undefined) payload.name = updates.name.trim();
    if (updates.slug !== undefined) payload.slug = updates.slug.trim().toLowerCase();
    if (updates.description !== undefined) payload.description = updates.description.trim();
    if ('imageUrl' in updates) payload.image_url = updates.imageUrl?.trim() || null;
    if (updates.sortOrder !== undefined) {
      payload.sort_order = Math.max(0, Math.trunc(Number(updates.sortOrder) || 0));
    }
    if (updates.isActive !== undefined) payload.is_active = Boolean(updates.isActive);
    if ('websiteId' in updates) {
      const nextWebsiteId =
        updates.websiteId && UUID_REGEX.test(updates.websiteId.trim()) ? updates.websiteId.trim() : null;
      payload.website_id = nextWebsiteId;

      // Prevent narrowing a category to a specific website while incompatible products remain assigned
      if (nextWebsiteId !== null) {
        let assignCheck = await supabase
          .from('product_category_assignments')
          .select('product_id, website_id')
          .eq('category_id', categoryId)
          .eq('store_id', storeId);

        if (
          assignCheck.error &&
          isMissingSchemaColumnError(assignCheck.error) &&
          String(assignCheck.error.message || '').toLowerCase().includes('store_id')
        ) {
          assignCheck = await supabase
            .from('product_category_assignments')
            .select('product_id, website_id')
            .eq('category_id', categoryId);
        }

        if (assignCheck.error && !isMissingAssignmentsTableError(assignCheck.error)) {
          return {
            data: null,
            error: new Error(assignCheck.error.message || 'Failed to verify assigned products'),
          };
        }

        if (!assignCheck.error && Array.isArray(assignCheck.data)) {
          const conflicting = assignCheck.data.filter((row: any) => {
            const rowSiteId =
              row?.website_id && UUID_REGEX.test(String(row.website_id))
                ? String(row.website_id)
                : null;
            return rowSiteId !== nextWebsiteId;
          });
          if (conflicting.length > 0) {
            return {
              data: null,
              error: new Error(
                `Cannot restrict this category to the selected website: ${conflicting.length} assigned product(s) belong to another website or have no website assigned. Remove or reassign them first.`
              ),
            };
          }
        }
      }
    }

    const { data, error } = await supabase
      .from('product_categories')
      .update(payload)
      .eq('id', categoryId)
      .eq('store_id', storeId)
      .select('*')
      .single();

    if (error) {
      if (isMissingProductCategoriesTableError(error)) {
        return { data: null, tableUnavailable: true, error: null };
      }
      return { data: null, error: new Error(error.message || 'Failed to update product category') };
    }

    return { data: mapRowToProductCategory(data as RawProductCategoryRow), error: null };
  } catch (err: unknown) {
    return {
      data: null,
      error: err instanceof Error ? err : new Error('Failed to update product category'),
    };
  }
}

export async function deleteProductCategoryInDb(
  categoryId: string,
  storeId: string
): Promise<{ tableUnavailable?: boolean; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(categoryId) || !UUID_REGEX.test(storeId)) {
    return { tableUnavailable: true, error: null };
  }
  try {
    // 1. Verify category ownership before modifying assignments
    const { data: existingCat, error: catLookupErr } = await supabase
      .from('product_categories')
      .select('id, store_id')
      .eq('id', categoryId)
      .eq('store_id', storeId)
      .maybeSingle();

    if (catLookupErr) {
      if (isMissingProductCategoriesTableError(catLookupErr)) {
        return { tableUnavailable: true, error: null };
      }
      return { error: new Error(catLookupErr.message || 'Failed to verify product category') };
    }

    if (!existingCat) {
      return { error: new Error('Product category not found or access denied') };
    }

    // 2. Clean up junction table assignments scoped to this category & store if junction table exists
    let { error: assignDelErr } = await supabase
      .from('product_category_assignments')
      .delete()
      .eq('category_id', categoryId)
      .eq('store_id', storeId);

    if (
      assignDelErr &&
      isMissingSchemaColumnError(assignDelErr) &&
      String(assignDelErr.message || '').toLowerCase().includes('store_id')
    ) {
      const retryDel = await supabase
        .from('product_category_assignments')
        .delete()
        .eq('category_id', categoryId);
      assignDelErr = retryDel.error;
    }

    if (assignDelErr && !isMissingAssignmentsTableError(assignDelErr)) {
      return {
        error: new Error(assignDelErr.message || 'Failed to remove category assignments'),
      };
    }

    // 3. Delete the category itself (never send category_id or overwrite multi-category products to Uncategorized here)
    const { error } = await supabase
      .from('product_categories')
      .delete()
      .eq('id', categoryId)
      .eq('store_id', storeId);

    if (error) {
      if (isMissingProductCategoriesTableError(error)) {
        return { tableUnavailable: true, error: null };
      }
      return { error: new Error(error.message || 'Failed to delete product category') };
    }
    return { error: null };
  } catch (err: unknown) {
    return {
      error: err instanceof Error ? err : new Error('Failed to delete product category'),
    };
  }
}

export async function syncProductCategoryAssignmentsInDb(
  productId: string,
  categoryIds: string[],
  websiteIdOrOptions?: string | null | { storeId?: string; websiteId?: string | null }
): Promise<{ success: boolean; tableUnavailable?: boolean; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(productId)) {
    return { success: false, error: new Error('Valid product ID is required to sync category assignments') };
  }

  const opts =
    typeof websiteIdOrOptions === 'object' && websiteIdOrOptions !== null
      ? websiteIdOrOptions
      : { websiteId: websiteIdOrOptions };
  const explicitStoreId =
    opts.storeId && UUID_REGEX.test(opts.storeId.trim()) ? opts.storeId.trim() : undefined;
  const explicitWebsiteId =
    opts.websiteId === undefined
      ? undefined
      : opts.websiteId && UUID_REGEX.test(opts.websiteId.trim())
      ? opts.websiteId.trim()
      : null;

  try {
    // 1. Resolve & validate product store ownership from public.products first
    let prodQuery = supabase
      .from('products')
      .select('id, store_id, website_id')
      .eq('id', productId);
    if (explicitStoreId) {
      prodQuery = prodQuery.eq('store_id', explicitStoreId);
    }
    const { data: prodRow, error: prodErr } = await prodQuery.maybeSingle();

    if (prodErr) {
      return {
        success: false,
        error: new Error(prodErr.message || 'Failed to verify product ownership'),
      };
    }
    if (!prodRow || !UUID_REGEX.test(String(prodRow.store_id || ''))) {
      return {
        success: false,
        error: new Error('Product not found or does not belong to the active store'),
      };
    }

    const effectiveStoreId = String(prodRow.store_id);
    const prodWebsiteId =
      prodRow.website_id && UUID_REGEX.test(String(prodRow.website_id))
        ? String(prodRow.website_id)
        : null;
    if (explicitWebsiteId !== undefined && explicitWebsiteId !== prodWebsiteId) {
      return {
        success: false,
        error: new Error('Assignment website scope must match the target product storefront.'),
      };
    }
    const effectiveWebsiteId = prodWebsiteId;

    // 2. Check existing assignments & detect missing junction table BEFORE making any mutation
    let supportsStoreIdColumn = true;
    let { data: existingRows, error: selErr } = await supabase
      .from('product_category_assignments')
      .select('category_id, store_id, website_id')
      .eq('product_id', productId)
      .eq('store_id', effectiveStoreId);

    if (
      selErr &&
      isMissingSchemaColumnError(selErr) &&
      String(selErr.message || '').toLowerCase().includes('store_id')
    ) {
      supportsStoreIdColumn = false;
      const retrySel = await supabase
        .from('product_category_assignments')
        .select('category_id, website_id')
        .eq('product_id', productId);
      existingRows = retrySel.data as typeof existingRows;
      selErr = retrySel.error;
    }

    if (selErr) {
      if (isMissingAssignmentsTableError(selErr)) {
        return { success: true, tableUnavailable: true, error: null };
      }
      return {
        success: false,
        error: new Error(selErr.message || 'Failed to read existing category assignments'),
      };
    }

    // 3. Validate all replacement categoryIds belong to the same store AND compatible website scope
    const validCatIds = Array.from(
      new Set(categoryIds.map((id) => String(id || '').trim()).filter((id) => UUID_REGEX.test(id)))
    );

    if (validCatIds.length > 0) {
      const { data: ownedCategories, error: catCheckErr } = await supabase
        .from('product_categories')
        .select('id, store_id, website_id, name')
        .eq('store_id', effectiveStoreId)
        .in('id', validCatIds);

      if (catCheckErr) {
        if (isMissingProductCategoriesTableError(catCheckErr)) {
          return { success: true, tableUnavailable: true, error: null };
        }
        return {
          success: false,
          error: new Error(catCheckErr.message || 'Failed to validate target categories'),
        };
      }

      const ownedCatIdSet = new Set((ownedCategories || []).map((c: any) => String(c.id)));
      const missingOrCrossTenant = validCatIds.filter((cid) => !ownedCatIdSet.has(cid));
      if (missingOrCrossTenant.length > 0) {
        return {
          success: false,
          error: new Error('One or more selected categories do not exist in this store'),
        };
      }

      const incompatibleCategories = (ownedCategories || []).filter((c: any) => {
        const catSiteId =
          c?.website_id && UUID_REGEX.test(String(c.website_id)) ? String(c.website_id) : null;
        return catSiteId !== null && catSiteId !== effectiveWebsiteId;
      });
      if (incompatibleCategories.length > 0) {
        const names = incompatibleCategories.map((c: any) => c.name || c.id).join(', ');
        return {
          success: false,
          error: new Error(
            effectiveWebsiteId
              ? `Cannot assign website-specific category (${names}) from another storefront to this product.`
              : `Cannot assign website-specific category (${names}) to a product with no storefront. Assign the product to the matching storefront or use a store-level category.`
          ),
        };
      }
    }

    // 4. Non-destructive replacement: sync website_id on kept rows, insert new assignments, then delete removed ones
    const existingWebsiteByCatId = new Map<string, string | null>();
    for (const r of existingRows || []) {
      const cid = String((r as any)?.category_id || '');
      if (!cid) continue;
      const rowSite =
        (r as any)?.website_id && UUID_REGEX.test(String((r as any).website_id))
          ? String((r as any).website_id)
          : null;
      existingWebsiteByCatId.set(cid, rowSite);
    }
    const existingCatIds = Array.from(existingWebsiteByCatId.keys());
    const existingSet = new Set(existingCatIds);
    const targetSet = new Set(validCatIds);

    const toUpdateWebsite = validCatIds.filter(
      (cid) => existingSet.has(cid) && existingWebsiteByCatId.get(cid) !== effectiveWebsiteId
    );
    const toInsert = validCatIds.filter((cid) => !existingSet.has(cid));
    const toDelete = existingCatIds.filter((cid) => !targetSet.has(cid));

    if (toUpdateWebsite.length > 0) {
      let updQuery = supabase
        .from('product_category_assignments')
        .update({ website_id: effectiveWebsiteId })
        .eq('product_id', productId)
        .in('category_id', toUpdateWebsite);
      if (supportsStoreIdColumn) {
        updQuery = updQuery.eq('store_id', effectiveStoreId);
      }
      const { error: updErr } = await updQuery;
      if (updErr && !isMissingAssignmentsTableError(updErr)) {
        return {
          success: false,
          error: new Error(updErr.message || 'Failed to update existing assignment website scope'),
        };
      }
    }

    if (toInsert.length > 0) {
      const insertRows = toInsert.map((catId) => ({
        ...(supportsStoreIdColumn ? { store_id: effectiveStoreId } : {}),
        website_id: effectiveWebsiteId,
        product_id: productId,
        category_id: catId,
      }));

      let { error: insErr } = await supabase
        .from('product_category_assignments')
        .insert(insertRows);

      if (
        insErr &&
        supportsStoreIdColumn &&
        isMissingSchemaColumnError(insErr) &&
        String(insErr.message || '').toLowerCase().includes('store_id')
      ) {
        supportsStoreIdColumn = false;
        const fallbackRows = toInsert.map((catId) => ({
          website_id: effectiveWebsiteId,
          product_id: productId,
          category_id: catId,
        }));
        const retryIns = await supabase
          .from('product_category_assignments')
          .insert(fallbackRows);
        insErr = retryIns.error;
      }

      if (insErr) {
        if (isMissingAssignmentsTableError(insErr)) {
          return { success: true, tableUnavailable: true, error: null };
        }
        return {
          success: false,
          error: new Error(insErr.message || 'Failed to insert product category assignments'),
        };
      }
    }

    if (toDelete.length > 0) {
      let delQuery = supabase
        .from('product_category_assignments')
        .delete()
        .eq('product_id', productId)
        .in('category_id', toDelete);
      if (supportsStoreIdColumn) {
        delQuery = delQuery.eq('store_id', effectiveStoreId);
      }
      const { error: delErr } = await delQuery;
      if (delErr) {
        if (isMissingAssignmentsTableError(delErr)) {
          return { success: true, tableUnavailable: true, error: null };
        }
        return {
          success: false,
          error: new Error(delErr.message || 'Failed to remove old category assignments'),
        };
      }
    }

    return { success: true, error: null };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err : new Error('Failed to sync category assignments'),
    };
  }
}

interface RawOrderRow {
  id: string;
  store_id: string;
  order_number: string;
  customer_name: string;
  customer_phone: string;
  customer_email?: string | null;
  address: string;
  city: string;
  total: number | string;
  subtotal: number | string;
  delivery_charge?: number | string | null;
  status?: OrderStatus | null;
  payment_status?: 'paid' | 'pending' | 'failed' | null;
  payment_method?: string | null;
  payment_mode?: 'manual' | 'api' | null;
  payment_reference?: string | null;
  payment_sender_number?: string | null;
  payment_verification_status?: 'pending' | 'verified' | 'rejected' | 'not_required' | null;
  courier_name?: string | null;
  tracking_code?: string | null;
  source?: string | null;
  items?: OrderItem[] | null;
  created_at?: string;
}

function normalizeMappedOrderPaymentMethod(raw?: string | null): Order['paymentMethod'] {
  if (
    raw === 'bKash' ||
    raw === 'Nagad' ||
    raw === 'Rocket' ||
    raw === 'Bank Transfer' ||
    raw === 'Card' ||
    raw === 'SSLCommerz' ||
    raw === 'Cash on Delivery (COD)'
  ) {
    return raw;
  }
  return 'Cash on Delivery (COD)';
}

function mapRowToOrder(row: RawOrderRow): Order {
  const total = Number(row.total) || 0;
  const subtotal = Number(row.subtotal) || 0;
  const deliveryFee = Number(row.delivery_charge) || 0;
  const derivedDiscount = Math.max(0, subtotal + deliveryFee - total);
  const allowedMethod = normalizeMappedOrderPaymentMethod(row.payment_method);

  const rawItems = Array.isArray(row.items) ? row.items : [];
  const extractedMeta = extractOrderMetadataFromItems(rawItems);

  const discountFromMeta = Number(extractedMeta?.discountTotal) || 0;

  return {
    id: row.id,
    storeId: row.store_id,
    orderNumber: row.order_number,
    customerName: row.customer_name,
    customerEmail: row.customer_email || '',
    customerPhone: row.customer_phone,
    customerAuthUserId: extractedMeta?.customerAuthUserId || undefined,
    items: rawItems,
    subtotal: subtotal || Math.max(0, total - deliveryFee + derivedDiscount),
    total,
    deliveryFee,
    discount: discountFromMeta || derivedDiscount,
    status: row.status || 'pending',
    statusHistory: Array.isArray(extractedMeta?.statusHistory)
      ? extractedMeta.statusHistory
      : undefined,
    paymentStatus: row.payment_status || 'pending',
    paymentMethod: allowedMethod,
    paymentMode: row.payment_mode || extractedMeta?.paymentMode || undefined,
    paymentReference: row.payment_reference || extractedMeta?.paymentReference || undefined,
    paymentSenderNumber: row.payment_sender_number || extractedMeta?.paymentSenderNumber || undefined,
    paymentVerificationStatus:
      row.payment_verification_status || extractedMeta?.paymentVerificationStatus || undefined,
    shippingAddress: row.address || '',
    city: row.city || '',
    deliveryArea: extractedMeta?.deliveryArea || undefined,
    deliveryMethod: extractedMeta?.deliveryMethod || undefined,
    deliveryInstructions: extractedMeta?.deliveryInstructions || undefined,
    notes: extractedMeta?.orderNotes || undefined,
    websiteId: extractedMeta?.websiteId || undefined,
    websiteSubdomain: extractedMeta?.websiteSubdomain || extractedMeta?.subdomain || undefined,
    merchantBrandingSnapshot: extractedMeta?.merchantBrandingSnapshot || undefined,
    courierName: row.courier_name || undefined,
    trackingCode: row.tracking_code || undefined,
    source: row.source || undefined,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export async function submitPublicWebsiteOrderInDb(
  input: PublicCustomerOrderInput
): Promise<{
  data: Order | null;
  error: Error | null;
  code?: string;
  availableStock?: number;
}> {
  try {
    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (isSupabaseConfigured && supabase) {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) {
          requestHeaders.Authorization = `Bearer ${session.access_token}`;
        }
      } catch {
        // Proceed as guest if session lookup fails
      }
    }

    const response = await fetch('/api/public-order', {
      method: 'POST',
      headers: requestHeaders,
      cache: 'no-store',
      body: JSON.stringify(input),
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        data: null,
        code: 'ORDER_ENDPOINT_UNAVAILABLE',
        error: new Error(
          'Public order processing endpoint is currently unreachable. Please try again in a moment.'
        ),
      };
    }

    const body = (await response.json()) as {
      ok?: boolean;
      success?: boolean;
      code?: string;
      error?: string;
      message?: string;
      availableStock?: number;
      order?: RawOrderRow & {
        orderNumber?: string;
        customerName?: string;
        customerEmail?: string;
        customerPhone?: string;
        shippingAddress?: string;
        deliveryFee?: number;
        deliveryArea?: string;
        deliveryMethod?: Order['deliveryMethod'];
        deliveryInstructions?: string;
        notes?: string;
        paymentStatus?: PaymentStatus;
        paymentMethod?: Order['paymentMethod'];
        websiteId?: string;
        websiteSubdomain?: string;
        createdAt?: string;
      };
    };

    const isSuccess = body?.success === true || body?.ok === true;
    if (!response.ok || !isSuccess || !body?.order) {
      return {
        data: null,
        code: body?.code || 'ORDER_SUBMISSION_FAILED',
        availableStock: body?.availableStock,
        error: new Error(
          body?.message ||
            body?.error ||
            'Unable to confirm your order right now. Please check your details and try again.'
        ),
      };
    }

    const srv = body.order;
    const srvMeta = Array.isArray(srv.items) ? extractOrderMetadataFromItems(srv.items) : undefined;
    const mappedOrder: Order = {
      id: srv.id,
      orderNumber: srv.orderNumber || srv.order_number,
      customerName: srv.customerName || srv.customer_name,
      customerEmail: srv.customerEmail || srv.customer_email || '',
      customerPhone: srv.customerPhone || srv.customer_phone,
      customerAuthUserId: (srv as any).customerAuthUserId || srvMeta?.customerAuthUserId || undefined,
      items: Array.isArray(srv.items) ? srv.items : [],
      subtotal: Number(srv.subtotal) || 0,
      total: Number(srv.total) || 0,
      deliveryFee:
        srv.deliveryFee !== undefined ? Number(srv.deliveryFee) : Number(srv.delivery_charge) || 0,
      discount: Number((srv as any).discount ?? srvMeta?.discountTotal) || 0,
      status: (srv.status as OrderStatus) || 'pending',
      statusHistory: Array.isArray((srv as any).statusHistory)
        ? (srv as any).statusHistory
        : srvMeta?.statusHistory,
      paymentStatus: (srv.paymentStatus as PaymentStatus) || srv.payment_status || 'pending',
      paymentMethod: normalizeMappedOrderPaymentMethod(
        srv.paymentMethod || srv.payment_method
      ),
      paymentMode:
        (srv as any).paymentMode || srv.payment_mode || srvMeta?.paymentMode || undefined,
      paymentReference:
        (srv as any).paymentReference || srv.payment_reference || srvMeta?.paymentReference || undefined,
      paymentSenderNumber:
        (srv as any).paymentSenderNumber || srv.payment_sender_number || srvMeta?.paymentSenderNumber || undefined,
      paymentVerificationStatus:
        (srv as any).paymentVerificationStatus ||
        srv.payment_verification_status ||
        srvMeta?.paymentVerificationStatus ||
        undefined,
      shippingAddress: srv.shippingAddress || srv.address || '',
      city: srv.city || '',
      deliveryArea: srv.deliveryArea || undefined,
      deliveryMethod: srv.deliveryMethod || undefined,
      deliveryInstructions: srv.deliveryInstructions || undefined,
      notes: srv.notes || undefined,
      websiteId: srv.websiteId || undefined,
      websiteSubdomain: srv.websiteSubdomain || undefined,
      merchantBrandingSnapshot:
        (srv as any).merchantBrandingSnapshot || srvMeta?.merchantBrandingSnapshot || undefined,
      source: srv.source || undefined,
      createdAt: srv.createdAt || srv.created_at || new Date().toISOString(),
    };

    return {
      data: mappedOrder,
      error: null,
      code: body.code || 'ORDER_CONFIRMED',
    };
  } catch (err: unknown) {
    return {
      data: null,
      code: 'NETWORK_ERROR',
      error:
        err instanceof Error
          ? err
          : new Error('Network error while submitting your order. Please check your connection and try again.'),
    };
  }
}

export async function submitPublicWebsiteInquiryInDb(
  input: PublicCustomerInquiryInput
): Promise<{
  data: { id: string; ticketNumber: string; subject: string; status: string; createdAt: string } | null;
  error: Error | null;
  code?: string;
}> {
  try {
    const response = await fetch('/api/public-inquiry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify(input),
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        data: null,
        code: 'INQUIRY_ENDPOINT_UNAVAILABLE',
        error: new Error(
          'Customer inquiry endpoint is currently unreachable. Please try again in a moment.'
        ),
      };
    }

    const body = (await response.json()) as {
      ok?: boolean;
      success?: boolean;
      code?: string;
      error?: string;
      message?: string;
      inquiry?: {
        id: string;
        ticketNumber: string;
        subject: string;
        status: string;
        createdAt: string;
      };
    };

    const isSuccess = body?.success === true || body?.ok === true;
    if (!response.ok || !isSuccess || !body?.inquiry) {
      return {
        data: null,
        code: body?.code || 'INQUIRY_SUBMISSION_FAILED',
        error: new Error(
          body?.message ||
            body?.error ||
            'Unable to send your message right now. Please check your details and try again.'
        ),
      };
    }

    return {
      data: body.inquiry,
      error: null,
      code: body.code || 'INQUIRY_CONFIRMED',
    };
  } catch (err: unknown) {
    return {
      data: null,
      code: 'NETWORK_ERROR',
      error:
        err instanceof Error
          ? err
          : new Error('Network error while sending your message. Please check your connection and try again.'),
    };
  }
}

export async function fetchStoreOrdersFromDb(storeId: string): Promise<{
  data: Order[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('*')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch orders') };
    }
    return { data: ((data as RawOrderRow[]) || []).map(mapRowToOrder), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load orders') };
  }
}

export async function fetchOrdersForStoresFromDb(storeIds: string[]): Promise<{
  data: Order[] | null;
  error: Error | null;
}> {
  const cleanIds = Array.from(new Set(storeIds.filter((id) => UUID_REGEX.test(id)))).sort();
  if (!isSupabaseConfigured || !supabase || cleanIds.length === 0) {
    return { data: [], error: null };
  }
  const client = supabase;
  return coalesceInFlight(`supabase:read:orders:${cleanIds.join(',')}`, async () => {
    if (cleanIds.length === 1) {
      return fetchStoreOrdersFromDb(cleanIds[0]);
    }
    try {
      const { data, error, status } = await client
        .from('orders')
        .select('*')
        .in('store_id', cleanIds)
        .order('created_at', { ascending: false });

      if (error) {
        if (status === 429) {
          setCooldown('supabase:rest:orders', 10);
        }
        return { data: null, error: new Error(error.message || 'Failed to fetch orders') };
      }
      clearCooldown('supabase:rest:orders');
      return { data: ((data as RawOrderRow[]) || []).map(mapRowToOrder), error: null };
    } catch (err: unknown) {
      return { data: null, error: err instanceof Error ? err : new Error('Failed to load orders') };
    }
  });
}

export async function createOrderInDb(
  storeId: string,
  orderNumber: string,
  order: Omit<Order, 'id' | 'orderNumber' | 'createdAt'>
): Promise<{ data: Order | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: new Error('Valid store is required to create an order') };
  }
  try {
    const total = Number(order.total) || 0;
    const deliveryCharge = Number(order.deliveryFee) || 0;
    const discount = Number(order.discount) || 0;
    const subtotal = Math.max(0, total - deliveryCharge + discount);
    const dbPaymentStatus: 'paid' | 'pending' | 'failed' =
      order.paymentStatus === 'paid'
        ? 'paid'
        : order.paymentStatus === 'failed' || order.paymentStatus === 'refunded'
        ? 'failed'
        : 'pending';

    const { data, error } = await supabase
      .from('orders')
      .insert({
        store_id: storeId,
        order_number: orderNumber,
        customer_name: order.customerName.trim(),
        customer_phone: order.customerPhone.trim(),
        customer_email: (order.customerEmail || '').trim() || null,
        address: (order.shippingAddress || 'N/A').trim(),
        city: (order.city || 'Dhaka').trim(),
        total,
        subtotal,
        delivery_charge: deliveryCharge,
        status: order.status || 'pending',
        payment_status: dbPaymentStatus,
        payment_method: order.paymentMethod || 'Cash on Delivery (COD)',
        courier_name: order.courierName || null,
        tracking_code: order.trackingCode || null,
        source: order.source || 'Dashboard',
        items: order.items || [],
      })
      .select('*')
      .single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to create order') };
    }
    return { data: mapRowToOrder(data as RawOrderRow), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to create order') };
  }
}

export async function updateOrderInDb(
  orderId: string,
  updates: Partial<{
    status: OrderStatus;
    paymentStatus: PaymentStatus;
    courierName: string;
    trackingCode: string;
    items: OrderItem[];
  }>,
  storeId?: string
): Promise<{ data: Order | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(orderId)) {
    return { data: null, error: new Error('Invalid order ID') };
  }
  try {
    const payload: Record<string, unknown> = {};
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.paymentStatus !== undefined) {
      payload.payment_status =
        updates.paymentStatus === 'paid'
          ? 'paid'
          : updates.paymentStatus === 'failed' || updates.paymentStatus === 'refunded'
          ? 'failed'
          : 'pending';
    }
    if (updates.courierName !== undefined) payload.courier_name = updates.courierName;
    if (updates.trackingCode !== undefined) payload.tracking_code = updates.trackingCode;
    if (updates.items !== undefined) payload.items = updates.items;

    let query = supabase
      .from('orders')
      .update(payload)
      .eq('id', orderId);
    if (storeId && UUID_REGEX.test(storeId.trim())) {
      query = query.eq('store_id', storeId.trim());
    }
    const { data, error } = await query.select('*').single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to update order') };
    }
    return { data: mapRowToOrder(data as RawOrderRow), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to update order') };
  }
}

interface RawCustomerRow {
  id: string;
  store_id: string;
  name: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  orders_count?: number | null;
  total_spent?: number | string | null;
  notes?: string | null;
  created_at?: string;
}

function mapRowToCustomer(row: RawCustomerRow): Customer {
  const totalSpent = Number(row.total_spent) || 0;
  const ordersCount = Number(row.orders_count) || 0;
  const createdDate = row.created_at
    ? new Date(row.created_at).toISOString().split('T')[0]
    : new Date().toISOString().split('T')[0];

  return {
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    email: row.email || '',
    phone: row.phone,
    city: row.city || '',
    totalSpent,
    ordersCount,
    lastOrderDate: createdDate,
    notes: row.notes || '',
    status: totalSpent >= 10000 || ordersCount >= 5 ? 'vip' : 'active',
    tags: totalSpent >= 10000 ? ['VIP'] : [],
    createdAt: createdDate,
  };
}

export async function fetchStoreCustomersFromDb(storeId: string): Promise<{
  data: Customer[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch customers') };
    }
    return { data: ((data as RawCustomerRow[]) || []).map(mapRowToCustomer), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load customers') };
  }
}

export async function fetchCustomersForStoresFromDb(storeIds: string[]): Promise<{
  data: Customer[] | null;
  error: Error | null;
}> {
  const cleanIds = Array.from(new Set(storeIds.filter((id) => UUID_REGEX.test(id)))).sort();
  if (!isSupabaseConfigured || !supabase || cleanIds.length === 0) {
    return { data: [], error: null };
  }
  const client = supabase;
  return coalesceInFlight(`supabase:read:customers:${cleanIds.join(',')}`, async () => {
    if (cleanIds.length === 1) {
      return fetchStoreCustomersFromDb(cleanIds[0]);
    }
    try {
      const { data, error, status } = await client
        .from('customers')
        .select('*')
        .in('store_id', cleanIds)
        .order('created_at', { ascending: false });

      if (error) {
        if (status === 429) {
          setCooldown('supabase:rest:customers', 10);
        }
        return { data: null, error: new Error(error.message || 'Failed to fetch customers') };
      }
      clearCooldown('supabase:rest:customers');
      return { data: ((data as RawCustomerRow[]) || []).map(mapRowToCustomer), error: null };
    } catch (err: unknown) {
      return { data: null, error: err instanceof Error ? err : new Error('Failed to load customers') };
    }
  });
}

export async function createCustomerInDb(
  storeId: string,
  cust: {
    name: string;
    phone: string;
    email?: string;
    city?: string;
    notes?: string;
    ordersCount?: number;
    totalSpent?: number;
  }
): Promise<{ data: Customer | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: new Error('Valid store is required to create a customer') };
  }
  try {
    const { data, error } = await supabase
      .from('customers')
      .insert({
        store_id: storeId,
        name: cust.name.trim(),
        phone: cust.phone.trim(),
        email: (cust.email || '').trim() || null,
        city: (cust.city || '').trim() || null,
        notes: cust.notes || '',
        orders_count: cust.ordersCount ?? 0,
        total_spent: cust.totalSpent ?? 0,
      })
      .select('*')
      .single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to create customer') };
    }
    return { data: mapRowToCustomer(data as RawCustomerRow), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to create customer') };
  }
}

export async function updateCustomerInDb(
  customerId: string,
  updates: Partial<Customer>,
  storeId?: string
): Promise<{ data: Customer | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(customerId)) {
    return { data: null, error: new Error('Invalid customer ID') };
  }
  try {
    const payload: Record<string, unknown> = {};
    if (updates.name !== undefined) payload.name = updates.name.trim();
    if (updates.phone !== undefined) payload.phone = updates.phone.trim();
    if (updates.email !== undefined) payload.email = updates.email.trim() || null;
    if (updates.city !== undefined) payload.city = updates.city.trim() || null;
    if (updates.notes !== undefined) payload.notes = updates.notes;
    if (updates.ordersCount !== undefined) payload.orders_count = Math.max(0, Math.trunc(updates.ordersCount));
    if (updates.totalSpent !== undefined) payload.total_spent = Number(updates.totalSpent) || 0;

    let query = supabase
      .from('customers')
      .update(payload)
      .eq('id', customerId);
    if (storeId && UUID_REGEX.test(storeId.trim())) {
      query = query.eq('store_id', storeId.trim());
    }
    const { data, error } = await query.select('*').single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to update customer') };
    }
    return { data: mapRowToCustomer(data as RawCustomerRow), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to update customer') };
  }
}

export async function deleteCustomerInDb(customerId: string, storeId?: string): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(customerId)) {
    return { error: new Error('Invalid customer ID') };
  }
  try {
    let query = supabase.from('customers').delete().eq('id', customerId);
    if (storeId && UUID_REGEX.test(storeId.trim())) {
      query = query.eq('store_id', storeId.trim());
    }
    const { error } = await query;
    return { error: error ? new Error(error.message || 'Failed to delete customer') : null };
  } catch (err: unknown) {
    return { error: err instanceof Error ? err : new Error('Failed to delete customer') };
  }
}

interface RawInventoryMovementRow {
  id: string;
  store_id: string;
  product_id: string;
  product_name: string;
  type: 'restock' | 'sale' | 'adjustment' | 'damaged';
  quantity_change: number;
  new_stock: number;
  reason: string;
  created_at?: string;
}

export async function fetchStoreInventoryMovementsFromDb(storeId: string): Promise<{
  data: InventoryMovement[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('inventory_movements')
      .select('*')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch inventory movements') };
    }

    const mapped: InventoryMovement[] = ((data as RawInventoryMovementRow[]) || []).map((row) => {
      const qtyDelta = Number(row.quantity_change) || 0;
      const newStock = Number(row.new_stock) || 0;
      return {
        id: row.id,
        storeId: row.store_id,
        productId: row.product_id,
        productName: row.product_name,
        sku: '',
        type: row.type === 'damaged' ? 'adjustment' : row.type,
        quantityDelta: qtyDelta,
        previousStock: Math.max(0, newStock - qtyDelta),
        newStock,
        reason: row.reason || '',
        operator: 'Store Staff',
        date: row.created_at
          ? new Date(row.created_at).toISOString().split('T')[0]
          : new Date().toISOString().split('T')[0],
      };
    });

    return { data: mapped, error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load inventory movements') };
  }
}

export async function fetchInventoryMovementsForStoresFromDb(storeIds: string[]): Promise<{
  data: InventoryMovement[] | null;
  error: Error | null;
}> {
  const cleanIds = Array.from(new Set(storeIds.filter((id) => UUID_REGEX.test(id))));
  if (!isSupabaseConfigured || !supabase || cleanIds.length === 0) {
    return { data: [], error: null };
  }
  if (cleanIds.length === 1) {
    return fetchStoreInventoryMovementsFromDb(cleanIds[0]);
  }
  try {
    const { data, error } = await supabase
      .from('inventory_movements')
      .select('*')
      .in('store_id', cleanIds)
      .order('created_at', { ascending: false });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch inventory movements') };
    }

    const mapped: InventoryMovement[] = ((data as RawInventoryMovementRow[]) || []).map((row) => {
      const qtyDelta = Number(row.quantity_change) || 0;
      const newStock = Number(row.new_stock) || 0;
      return {
        id: row.id,
        storeId: row.store_id,
        productId: row.product_id,
        productName: row.product_name,
        sku: '',
        type: row.type === 'damaged' ? 'adjustment' : row.type,
        quantityDelta: qtyDelta,
        previousStock: Math.max(0, newStock - qtyDelta),
        newStock,
        reason: row.reason || '',
        operator: 'Store Staff',
        date: row.created_at
          ? new Date(row.created_at).toISOString().split('T')[0]
          : new Date().toISOString().split('T')[0],
      };
    });

    return { data: mapped, error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load inventory movements') };
  }
}

export async function createInventoryMovementInDb(params: {
  storeId: string;
  productId: string;
  productName: string;
  type: 'restock' | 'sale' | 'adjustment' | 'return';
  quantityDelta: number;
  newStock: number;
  reason: string;
}): Promise<{ data: InventoryMovement | null; error: Error | null }> {
  if (
    !isSupabaseConfigured ||
    !supabase ||
    !UUID_REGEX.test(params.storeId) ||
    !UUID_REGEX.test(params.productId)
  ) {
    return { data: null, error: new Error('Valid store and product IDs are required') };
  }
  try {
    const dbType: 'restock' | 'sale' | 'adjustment' =
      params.type === 'return' ? 'restock' : params.type;
    const { data, error } = await supabase
      .from('inventory_movements')
      .insert({
        store_id: params.storeId,
        product_id: params.productId,
        product_name: params.productName,
        type: dbType,
        quantity_change: Math.trunc(params.quantityDelta),
        new_stock: Math.max(0, Math.trunc(params.newStock)),
        reason: (params.reason || 'Stock adjustment').trim(),
      })
      .select('*')
      .single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to record inventory movement') };
    }
    const row = data as RawInventoryMovementRow;
    return {
      data: {
        id: row.id,
        productId: row.product_id,
        productName: row.product_name,
        sku: '',
        type: params.type,
        quantityDelta: Number(row.quantity_change) || 0,
        previousStock: Math.max(0, (Number(row.new_stock) || 0) - (Number(row.quantity_change) || 0)),
        newStock: Number(row.new_stock) || 0,
        reason: row.reason,
        operator: 'Store Staff',
        date: row.created_at
          ? new Date(row.created_at).toISOString().split('T')[0]
          : new Date().toISOString().split('T')[0],
      },
      error: null,
    };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to record inventory movement') };
  }
}

interface RawStoreMemberRow {
  id: string;
  store_id: string;
  user_id?: string | null;
  name: string;
  email: string;
  role: TeamMember['role'];
  status: TeamMember['status'];
  created_at?: string;
}

export async function fetchStoreMembersFromDb(storeId: string): Promise<{
  data: TeamMember[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('store_members')
      .select('*')
      .eq('store_id', storeId)
      .order('created_at', { ascending: true });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch team members') };
    }
    const mapped: TeamMember[] = ((data as RawStoreMemberRow[]) || []).map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role || 'staff',
      status: row.status === 'active' ? 'active' : 'invited',
      joinedAt: row.created_at
        ? new Date(row.created_at).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0],
    }));
    return { data: mapped, error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load team members') };
  }
}

export async function inviteStoreMemberInDb(
  storeId: string,
  member: { name: string; email: string; role: TeamMember['role'] }
): Promise<{ data: TeamMember | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(storeId)) {
    return { data: null, error: new Error('Valid store is required to invite a team member') };
  }
  try {
    const safeRole: TeamMember['role'] =
      member.role === 'owner' ? 'admin' : member.role;
    const { data, error } = await supabase
      .from('store_members')
      .insert({
        store_id: storeId,
        user_id: null,
        name: member.name.trim(),
        email: member.email.trim().toLowerCase(),
        role: safeRole,
        status: 'invited',
      })
      .select('*')
      .single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to invite team member') };
    }
    const row = data as RawStoreMemberRow;
    return {
      data: {
        id: row.id,
        name: row.name,
        email: row.email,
        role: row.role,
        status: row.status,
        joinedAt: row.created_at
          ? new Date(row.created_at).toISOString().split('T')[0]
          : new Date().toISOString().split('T')[0],
      },
      error: null,
    };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to invite team member') };
  }
}

export async function removeStoreMemberInDb(memberId: string, storeId?: string): Promise<{ error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(memberId)) {
    return { error: new Error('Invalid team member ID') };
  }
  try {
    let query = supabase.from('store_members').delete().eq('id', memberId);
    if (storeId && UUID_REGEX.test(storeId.trim())) {
      query = query.eq('store_id', storeId.trim());
    }
    const { error } = await query;
    return { error: error ? new Error(error.message || 'Failed to remove team member') : null };
  } catch (err: unknown) {
    return { error: err instanceof Error ? err : new Error('Failed to remove team member') };
  }
}

interface RawSupportTicketRow {
  id: string;
  user_id: string;
  ticket_number: string;
  subject: string;
  category: string;
  priority: string;
  status: SupportTicket['status'];
  messages?: SupportTicketMessage[] | null;
  created_at?: string;
  updated_at?: string;
}

function mapRowToSupportTicket(row: RawSupportTicketRow): SupportTicket {
  const validCategories: SupportTicket['category'][] = [
    'Billing',
    'Technical',
    'Integration',
    'Website Service',
    'General',
  ];
  const category = validCategories.includes(row.category as SupportTicket['category'])
    ? (row.category as SupportTicket['category'])
    : 'General';
  const priority: SupportTicket['priority'] =
    row.priority === 'high' || row.priority === 'low' ? row.priority : 'medium';

  return {
    id: row.id,
    ticketNumber: row.ticket_number,
    subject: row.subject,
    category,
    priority,
    status: row.status || 'open',
    messages: Array.isArray(row.messages) ? row.messages : [],
    createdAt: row.created_at
      ? new Date(row.created_at).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0],
    updatedAt: row.updated_at
      ? new Date(row.updated_at).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0],
  };
}

export async function fetchSupportTicketsFromDb(): Promise<{
  data: SupportTicket[] | null;
  error: Error | null;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: null };
  }
  try {
    const { data, error } = await supabase
      .from('support_tickets')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return { data: null, error: new Error(error.message || 'Failed to fetch support tickets') };
    }
    return { data: ((data as RawSupportTicketRow[]) || []).map(mapRowToSupportTicket), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to load support tickets') };
  }
}

export async function createSupportTicketInDb(params: {
  userId: string;
  ticketNumber: string;
  subject: string;
  category: SupportTicket['category'];
  priority: SupportTicket['priority'];
  messages: SupportTicketMessage[];
}): Promise<{ data: SupportTicket | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(params.userId)) {
    return { data: null, error: new Error('Authentication required to create a support ticket') };
  }
  try {
    const { data, error } = await supabase
      .from('support_tickets')
      .insert({
        user_id: params.userId,
        ticket_number: params.ticketNumber,
        subject: params.subject.trim(),
        category: params.category,
        priority: params.priority,
        status: 'open',
        messages: params.messages,
      })
      .select('*')
      .single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to create support ticket') };
    }
    return { data: mapRowToSupportTicket(data as RawSupportTicketRow), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to create support ticket') };
  }
}

export async function updateSupportTicketInDb(
  ticketId: string,
  updates: { messages?: SupportTicketMessage[]; status?: SupportTicket['status'] }
): Promise<{ data: SupportTicket | null; error: Error | null }> {
  if (!isSupabaseConfigured || !supabase || !UUID_REGEX.test(ticketId)) {
    return { data: null, error: new Error('Invalid ticket ID') };
  }
  try {
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (updates.messages !== undefined) payload.messages = updates.messages;
    if (updates.status !== undefined) payload.status = updates.status;

    const { data, error } = await supabase
      .from('support_tickets')
      .update(payload)
      .eq('id', ticketId)
      .select('*')
      .single();

    if (error || !data) {
      return { data: null, error: new Error(error?.message || 'Failed to update support ticket') };
    }
    return { data: mapRowToSupportTicket(data as RawSupportTicketRow), error: null };
  } catch (err: unknown) {
    return { data: null, error: err instanceof Error ? err : new Error('Failed to update support ticket') };
  }
}

// ==============================================================================
// Merchant Payment & Delivery Checkout Settings API Helpers
// ==============================================================================

export async function fetchMerchantCheckoutSettingsFromApi(websiteId: string): Promise<{
  checkoutSettings: MerchantCheckoutSettings | null;
  apiSecretStatuses: Record<string, MerchantGatewaySecretStatus>;
  error: Error | null;
}> {
  const cleanId = (websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    return {
      checkoutSettings: null,
      apiSecretStatuses: {},
      error: new Error('Invalid website ID format'),
    };
  }
  if (!isSupabaseConfigured || !supabase || typeof fetch !== 'function') {
    return { checkoutSettings: null, apiSecretStatuses: {}, error: null };
  }

  try {
    const sessionRes = await ensureActiveSupabaseSession();
    const token = sessionRes.session?.access_token;
    if (!token) {
      return {
        checkoutSettings: null,
        apiSecretStatuses: {},
        error: new Error('Authentication required to load merchant payment settings.'),
      };
    }

    const res = await fetch(
      `/api/merchant-payment-settings?websiteId=${encodeURIComponent(cleanId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      }
    );

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        checkoutSettings: null,
        apiSecretStatuses: {},
        error: new Error('Payment settings endpoint is unavailable.'),
      };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      error?: string;
      checkoutSettings?: MerchantCheckoutSettings;
      apiSecretStatuses?: Record<string, MerchantGatewaySecretStatus>;
    };

    if (!res.ok || json.ok === false) {
      return {
        checkoutSettings: null,
        apiSecretStatuses: {},
        error: new Error(json.error || 'Failed to load merchant payment settings'),
      };
    }

    return {
      checkoutSettings: json.checkoutSettings
        ? sanitizeCheckoutSettingsForPublic(json.checkoutSettings) ?? null
        : null,
      apiSecretStatuses: json.apiSecretStatuses || {},
      error: null,
    };
  } catch (err: unknown) {
    return {
      checkoutSettings: null,
      apiSecretStatuses: {},
      error: err instanceof Error ? err : new Error('Failed to load merchant payment settings'),
    };
  }
}

export async function saveMerchantCheckoutSettingsToApi(params: {
  websiteId: string;
  checkoutSettings: MerchantCheckoutSettings;
  gatewaySecrets?: Record<string, MerchantGatewaySecretInput>;
}): Promise<{
  checkoutSettings: MerchantCheckoutSettings | null;
  apiSecretStatuses: Record<string, MerchantGatewaySecretStatus>;
  error: Error | null;
}> {
  const cleanId = (params.websiteId || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    return {
      checkoutSettings: null,
      apiSecretStatuses: {},
      error: new Error('Invalid website ID format'),
    };
  }
  const sanitizedSettings =
    sanitizeCheckoutSettingsForPublic(params.checkoutSettings) ?? {
      configured: true,
      paymentMethods: [],
      deliverySettings: { ...DEFAULT_MERCHANT_DELIVERY_SETTINGS },
    };

  if (!isSupabaseConfigured || !supabase || typeof fetch !== 'function') {
    return {
      checkoutSettings: sanitizedSettings,
      apiSecretStatuses: {},
      error: null,
    };
  }

  try {
    const sessionRes = await ensureActiveSupabaseSession();
    const token = sessionRes.session?.access_token;
    if (!token) {
      return {
        checkoutSettings: null,
        apiSecretStatuses: {},
        error: new Error('Authentication required to save merchant payment settings.'),
      };
    }

    const res = await fetch('/api/merchant-payment-settings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify({
        websiteId: cleanId,
        checkoutSettings: sanitizedSettings,
        ...(params.gatewaySecrets && Object.keys(params.gatewaySecrets).length > 0
          ? { gatewaySecrets: params.gatewaySecrets }
          : {}),
      }),
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        checkoutSettings: null,
        apiSecretStatuses: {},
        error: new Error('Payment settings endpoint is unavailable.'),
      };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      error?: string;
      checkoutSettings?: MerchantCheckoutSettings;
      apiSecretStatuses?: Record<string, MerchantGatewaySecretStatus>;
    };

    if (!res.ok || json.ok === false) {
      return {
        checkoutSettings: null,
        apiSecretStatuses: {},
        error: new Error(json.error || 'Failed to save merchant payment settings'),
      };
    }

    return {
      checkoutSettings: json.checkoutSettings
        ? sanitizeCheckoutSettingsForPublic(json.checkoutSettings) ?? sanitizedSettings
        : sanitizedSettings,
      apiSecretStatuses: json.apiSecretStatuses || {},
      error: null,
    };
  } catch (err: unknown) {
    return {
      checkoutSettings: null,
      apiSecretStatuses: {},
      error: err instanceof Error ? err : new Error('Failed to save merchant payment settings'),
    };
  }
}
