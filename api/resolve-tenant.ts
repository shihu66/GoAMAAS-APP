import type { IncomingMessage, ServerResponse } from 'http';

interface RequestWithQuery extends IncomingMessage {
  query?: Record<string, string>;
  url?: string;
}

const ALLOWED_EXACT_ORIGINS = new Set([
  'https://amaas.xyz',
  'https://www.amaas.xyz',
  'https://app.amaas.xyz',
]);

const CORS_RESERVED_SUBDOMAINS = new Set([
  'admin', 'amaas', 'api', 'app', 'assets', 'auth', 'billing', 'blog', 'bot', 'bots',
  'cdn', 'dashboard', 'demo', 'dev', 'development', 'dns', 'docs', 'email', 'files', 'ftp',
  'goamaas', 'help', 'imap', 'login', 'mail', 'media', 'ns1', 'ns2', 'oauth', 'official',
  'pay', 'payment', 'payments', 'pop', 'portal', 'preview', 'prod', 'production', 'register', 'root',
  'shop', 'smtp', 'ssh', 'stage', 'staging', 'static', 'status', 'store', 'support', 'test',
  'testing', 'webhook', 'webhooks', 'www',
]);

function isAllowedCorsOrigin(originRaw: string): boolean {
  const origin = String(originRaw || '').trim();
  if (!origin) return false;
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:' && host.endsWith('.amaas.xyz')) {
      const sub = host.slice(0, -'.amaas.xyz'.length);
      if (
        sub.length >= 3 &&
        sub.length <= 30 &&
        !sub.includes('.') &&
        !sub.startsWith('xn--') &&
        !CORS_RESERVED_SUBDOMAINS.has(sub) &&
        /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(sub)
      ) {
        return true;
      }
    }
    const envAppUrl = String(process.env.APP_URL || '').trim();
    if (envAppUrl) {
      try {
        if (new URL(envAppUrl).origin === parsed.origin) return true;
      } catch {}
    }
    const isProd = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
    if (!isProd && parsed.protocol === 'http:') {
      if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost')) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

const RATE_LIMIT_BUCKETS = new Map<string, { count: number; resetAt: number }>();

export function resetResolveTenantRateLimitsForTests(): void {
  RATE_LIMIT_BUCKETS.clear();
}

function getClientIp(req: IncomingMessage): string {
  const rawVercel = String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim();
  if (rawVercel) return rawVercel.slice(0, 64);
  const rawCf = String(req.headers['cf-connecting-ip'] || '').trim();
  if (rawCf) return rawCf.slice(0, 64);
  const rawReal = String(req.headers['x-real-ip'] || '').trim();
  if (rawReal) return rawReal.slice(0, 64);
  const rawFwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  if (rawFwd) return rawFwd.slice(0, 64);
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

async function checkRateLimit(scope: string, ip: string, maxReq: number, windowSec: number): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const bucketKey = `rl:${scope}:${ip}`;
  const upstashUrl = String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const upstashToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (upstashUrl.startsWith('https://') && upstashToken) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;
    try {
      const resp = await fetch(`${upstashUrl}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${upstashToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['INCR', bucketKey], ['EXPIRE', bucketKey, String(windowSec), 'NX'], ['TTL', bucketKey]]),
        signal: controller?.signal,
      });
      if (resp.ok) {
        const resArr = (await resp.json()) as Array<{ result?: number }>;
        const count = Number(resArr?.[0]?.result || 0);
        const ttl = Math.max(1, Number(resArr?.[2]?.result || windowSec));
        if (count > 0) return { allowed: count <= maxReq, retryAfterSec: ttl };
      }
    } catch {} finally {
      if (timer) clearTimeout(timer);
    }
  }

  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (RATE_LIMIT_BUCKETS.size >= 5000) {
    for (const [k, v] of RATE_LIMIT_BUCKETS.entries()) {
      if (v.resetAt <= now) RATE_LIMIT_BUCKETS.delete(k);
    }
    if (RATE_LIMIT_BUCKETS.size >= 5000) {
      const oldestKey = RATE_LIMIT_BUCKETS.keys().next().value;
      if (oldestKey) RATE_LIMIT_BUCKETS.delete(oldestKey);
    }
  }
  const existing = RATE_LIMIT_BUCKETS.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    RATE_LIMIT_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: windowSec };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= maxReq,
    retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

function isPublishedStatus(status: unknown): boolean {
  return String(status || '').trim().toLowerCase() === 'published';
}

function isUntouchedDisabledBlogConfigApi(raw: any): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (raw.enabled !== false) return false;
  if (raw.explicitlyDisabled === true || raw.explicitly_disabled === true) return false;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const desc = typeof raw.description === 'string' ? raw.description.trim() : '';
  const cover =
    typeof raw.coverImageUrl === 'string'
      ? raw.coverImageUrl.trim()
      : typeof raw.cover_image_url === 'string'
      ? raw.cover_image_url.trim()
      : '';
  return (!title || title === 'Our Blog') && !desc && !cover;
}

function resolveEffectiveBlogConfigApi(
  candidates: any[],
  publishedPostsCount: number,
  fallbackTitle = 'Our Blog'
): Record<string, any> {
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    if (publishedPostsCount > 0 && isUntouchedDisabledBlogConfigApi(candidate)) {
      continue;
    }
    return candidate;
  }
  return {
    enabled: publishedPostsCount > 0,
    title: fallbackTitle,
    description: 'Latest news, updates and articles.',
  };
}

const TENANT_FORBIDDEN_SECRET_KEYS = new Set([
  'appsecret',
  'apisecret',
  'secretkey',
  'secret',
  'password',
  'storepassword',
  'merchantsecret',
  'privatekey',
  'webhooksecret',
  'apikey',
  'appkey',
  'token',
  'accesstoken',
  'refreshtoken',
  'gatewaysecrets',
  'credentials',
]);

function sanitizeCheckoutSettingsPublicApi(raw: any): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rawMethods = Array.isArray(raw.paymentMethods)
    ? raw.paymentMethods
    : Array.isArray(raw.payment_methods)
    ? raw.payment_methods
    : [];
  const paymentMethods = rawMethods
    .filter((m: any) => m && typeof m === 'object' && !Array.isArray(m) && m.provider)
    .map((m: any, idx: number) => {
      const cleaned: Record<string, any> = {};
      for (const [k, v] of Object.entries(m)) {
        if (TENANT_FORBIDDEN_SECRET_KEYS.has(k.toLowerCase())) continue;
        cleaned[k] = v;
      }
      const provider = String(cleaned.provider).trim().toLowerCase();
      const mode = cleaned.mode === 'api' ? 'api' : 'manual';
      const receivingNum = String(cleaned.receivingNumber || cleaned.accountNumber || '').trim();
      const wType = String(cleaned.walletType || cleaned.accountType || '').trim();
      return {
        id: String(cleaned.id || `pm-${provider}-${idx + 1}`),
        provider,
        label: String(cleaned.label || cleaned.provider),
        mode,
        enabled: mode === 'api' ? false : cleaned.enabled === true,
        ...(receivingNum ? { receivingNumber: receivingNum } : {}),
        ...(wType ? { walletType: wType } : {}),
        ...(cleaned.accountName ? { accountName: String(cleaned.accountName) } : {}),
        ...(cleaned.bankName ? { bankName: String(cleaned.bankName) } : {}),
        ...(cleaned.branchName ? { branchName: String(cleaned.branchName) } : {}),
        ...(cleaned.routingNumber ? { routingNumber: String(cleaned.routingNumber) } : {}),
        ...(cleaned.instructions ? { instructions: String(cleaned.instructions) } : {}),
        requiresTransactionId:
          provider === 'cod' ? false : mode === 'manual' ? cleaned.requiresTransactionId !== false : false,
        ...(mode === 'api'
          ? {
              apiConfigured: false,
              apiProviderVerified: false,
              ...(cleaned.apiMerchantAccount ? { apiMerchantAccount: String(cleaned.apiMerchantAccount) } : {}),
              ...(cleaned.apiEnvironment ? { apiEnvironment: cleaned.apiEnvironment } : {}),
            }
          : {}),
        ...(typeof cleaned.sortOrder === 'number' ? { sortOrder: cleaned.sortOrder } : {}),
        apiIntegrationLive: false,
      };
    });

  const rawDelivery =
    raw.deliverySettings && typeof raw.deliverySettings === 'object'
      ? raw.deliverySettings
      : raw.delivery_settings && typeof raw.delivery_settings === 'object'
      ? raw.delivery_settings
      : {};
  const extraZones = Array.isArray(rawDelivery.extraZones)
    ? rawDelivery.extraZones
        .filter((z: any) => z && typeof z === 'object' && String(z.label || '').trim())
        .map((z: any, i: number) => {
          const feeVal = Math.max(0, Number(z.fee ?? z.charge) || 0);
          return {
            id: String(z.id || `zone-${i + 1}`),
            key: String(z.key || z.label || `zone_${i + 1}`)
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_'),
            label: String(z.label).trim(),
            fee: feeVal,
            charge: feeVal,
            enabled: z.enabled !== false,
            ...(Array.isArray(z.matchCities) ? { matchCities: z.matchCities } : {}),
          };
        })
    : [];

  return {
    configured: raw.configured !== false,
    paymentMethods,
    deliverySettings: {
      enabled: rawDelivery.enabled !== false,
      insideCityLabel: String(rawDelivery.insideCityLabel || 'Inside Dhaka'),
      insideCityCharge: Math.max(0, Number(rawDelivery.insideCityCharge ?? 60) || 0),
      outsideCityLabel: String(rawDelivery.outsideCityLabel || 'Outside Dhaka'),
      outsideCityCharge: Math.max(0, Number(rawDelivery.outsideCityCharge ?? 120) || 0),
      storePickupEnabled: rawDelivery.storePickupEnabled === true,
      storePickupLabel: String(rawDelivery.storePickupLabel || 'Store Pickup'),
      freeDeliveryThreshold: Math.max(0, Number(rawDelivery.freeDeliveryThreshold ?? 0) || 0),
      ...(rawDelivery.deliveryInstructions
        ? { deliveryInstructions: String(rawDelivery.deliveryInstructions) }
        : {}),
      ...(extraZones.length > 0 ? { extraZones } : {}),
    },
    ...(raw.updatedAt ? { updatedAt: String(raw.updatedAt) } : {}),
  };
}

function sanitizeBusinessWorkspacePublicApi(raw: any): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  return {
    primaryModule: typeof raw.primaryModule === 'string' ? raw.primaryModule : 'commerce',
    enabledModules: Array.isArray(raw.enabledModules) ? raw.enabledModules.slice(0, 12) : ['commerce'],
    enabledAddons: Array.isArray(raw.enabledAddons) ? raw.enabledAddons.slice(0, 8) : [],
    categorySettings:
      raw.categorySettings && typeof raw.categorySettings === 'object' && !Array.isArray(raw.categorySettings)
        ? raw.categorySettings
        : {},
    customFields: Array.isArray(raw.customFields) ? raw.customFields.slice(0, 30) : [],
    ...(typeof raw.customBookingTitle === 'string' ? { customBookingTitle: raw.customBookingTitle } : {}),
    ...(typeof raw.customBookingSubmitLabel === 'string'
      ? { customBookingSubmitLabel: raw.customBookingSubmitLabel }
      : {}),
    ...(Array.isArray(raw.reviews) ? { reviews: raw.reviews.slice(0, 24) } : {}),
    ...(Array.isArray(raw.menuItems) ? { menuItems: raw.menuItems.slice(0, 120) } : {}),
    ...(Array.isArray(raw.serviceOfferings) ? { serviceOfferings: raw.serviceOfferings.slice(0, 100) } : {}),
    ...(Array.isArray(raw.staffProfiles) ? { staffProfiles: raw.staffProfiles.slice(0, 60) } : {}),
    ...(Array.isArray(raw.courses) ? { courses: raw.courses.slice(0, 80) } : {}),
    ...(Array.isArray(raw.batches) ? { batches: raw.batches.slice(0, 80) } : {}),
    ...(Array.isArray(raw.properties) ? { properties: raw.properties.slice(0, 100) } : {}),
    ...(Array.isArray(raw.agents) ? { agents: raw.agents.slice(0, 40) } : {}),
    ...(Array.isArray(raw.hotelRooms) ? { hotelRooms: raw.hotelRooms.slice(0, 50) } : {}),
    ...(Array.isArray(raw.agencyProjects) ? { agencyProjects: raw.agencyProjects.slice(0, 60) } : {}),
    ...(Array.isArray(raw.vehicleTypesSupported)
      ? { vehicleTypesSupported: raw.vehicleTypesSupported.slice(0, 30) }
      : {}),
    ...(Array.isArray(raw.customSections) ? { customSections: raw.customSections.slice(0, 20) } : {}),
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
  };
}

const TENANT_INTERNAL_OR_PRIVATE_SITE_KEYS = new Set([
  '__privateworkspace',
  'privaterecords',
  'operationalqueues',
  'billingkeys',
  'authtokens',
  'gatewaysecrets',
  'credentials',
  'user_id',
  'userid',
  'store_id',
  'storeid',
  'business_workspace',
  'checkout_settings',
  'config',
]);

function stripPrivatePublicSiteFieldsApi(rawSite: Record<string, any>): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [key, val] of Object.entries(rawSite || {})) {
    const lower = key.toLowerCase();
    if (TENANT_INTERNAL_OR_PRIVATE_SITE_KEYS.has(lower) || TENANT_FORBIDDEN_SECRET_KEYS.has(lower)) {
      continue;
    }
    clean[key] = val;
  }
  return clean;
}

export default async function handler(req: RequestWithQuery, res: ServerResponse) {
  const originHeader = String(req.headers.origin || '').trim();
  const originAllowed = originHeader ? isAllowedCorsOrigin(originHeader) : false;
  if (originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Vary', 'Origin, Host, X-Forwarded-Host');

  if (req.method === 'OPTIONS') {
    if (originHeader && !originAllowed) {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ found: false, code: 'CORS_ORIGIN_FORBIDDEN', error: 'Origin not allowed.' }));
      return;
    }
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method && req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, OPTIONS');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ found: false, error: 'Method not allowed.' }));
    return;
  }

  const isMapResolveReq = String(req.url || '').includes('resolveMapUrl=');
  const rl = await checkRateLimit(
    isMapResolveReq ? 'map-resolve' : 'resolve-tenant',
    getClientIp(req),
    isMapResolveReq ? 30 : 120,
    60
  );
  if (!rl.allowed) {
    res.statusCode = 429;
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
    res.end(
      JSON.stringify({
        found: false,
        code: 'RATE_LIMITED',
        retryAfterSec: rl.retryAfterSec,
        error: `Too many requests. Please wait ${rl.retryAfterSec}s.`,
      })
    );
    return;
  }

  try {
    const isKnownPlatformHost = (host: string): boolean => {
      if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
        return true;
      }
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
      if (host === 'amaas.xyz' || host.endsWith('.amaas.xyz') || host.endsWith('.localhost')) return true;
      if (
        host.endsWith('.vercel.app') ||
        host.endsWith('.run.app') ||
        host.endsWith('.web.app') ||
        host.endsWith('.firebaseapp.com') ||
        host.endsWith('.googleusercontent.com') ||
        host.endsWith('.aistudio.google.com')
      ) {
        return true;
      }
      const envAppUrl = String(process.env.APP_URL || '').trim();
      if (envAppUrl) {
        try {
          if (new URL(envAppUrl).hostname.toLowerCase() === host) return true;
        } catch {}
      }
      return false;
    };

    const validateSingleHostValue = (
      rawHeader: string | string[] | undefined,
      label: 'Host' | 'X-Forwarded-Host'
    ):
      | { ok: true; provided: boolean; host: string }
      | { ok: false; status: number; code: string; error: string } => {
      if (rawHeader === undefined) {
        return { ok: true, provided: false, host: 'localhost' };
      }
      if (Array.isArray(rawHeader)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_HOST_HEADER',
          error: `Multiple ${label} headers are not permitted.`,
        };
      }
      const trimmed = String(rawHeader).trim();
      if (!trimmed) {
        return {
          ok: false,
          status: 400,
          code: 'EMPTY_HOST_HEADER',
          error: `${label} header cannot be empty.`,
        };
      }
      if (trimmed.includes(',')) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_HOST_HEADER',
          error: `Comma-separated ${label} values are not permitted.`,
        };
      }
      if (trimmed.length > 255) {
        return {
          ok: false,
          status: 400,
          code: 'OVERSIZED_HOST_HEADER',
          error: `${label} header exceeds maximum allowed length.`,
        };
      }
      if (/[\u0000-\u0020\u007f@\/\\?#]/.test(trimmed)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_HOST_HEADER',
          error: `Malformed ${label} header.`,
        };
      }

      if (trimmed.startsWith('[')) {
        const ipv6Match = trimmed.match(/^\[([0-9a-f:]+)\](?::(\d{1,5}))?$/i);
        if (!ipv6Match) {
          return { ok: false, status: 400, code: 'INVALID_HOST_HEADER', error: `Malformed ${label} header.` };
        }
        if (ipv6Match[2]) {
          const port = Number(ipv6Match[2]);
          if (port < 1 || port > 65535) {
            return { ok: false, status: 400, code: 'INVALID_HOST_HEADER', error: `Invalid ${label} port.` };
          }
        }
        return { ok: true, provided: true, host: `[${ipv6Match[1].toLowerCase()}]` };
      }

      const colonIdx = trimmed.indexOf(':');
      let hostOnly = trimmed;
      if (colonIdx !== -1) {
        if (trimmed.indexOf(':', colonIdx + 1) !== -1) {
          return { ok: false, status: 400, code: 'INVALID_HOST_HEADER', error: `Malformed ${label} header.` };
        }
        const portStr = trimmed.slice(colonIdx + 1);
        if (!/^\d{1,5}$/.test(portStr) || Number(portStr) < 1 || Number(portStr) > 65535) {
          return { ok: false, status: 400, code: 'INVALID_HOST_HEADER', error: `Invalid ${label} port.` };
        }
        hostOnly = trimmed.slice(0, colonIdx);
      }

      hostOnly = hostOnly.replace(/\.$/, '').toLowerCase();
      if (!hostOnly || hostOnly.length > 253 || hostOnly.includes('..')) {
        return { ok: false, status: 400, code: 'INVALID_HOST_HEADER', error: `Malformed ${label} hostname.` };
      }

      const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostOnly);
      if (isIpv4) {
        const validOctets = hostOnly.split('.').every((oct) => Number(oct) <= 255);
        if (!validOctets) {
          return { ok: false, status: 400, code: 'INVALID_HOST_HEADER', error: `Invalid IPv4 ${label} address.` };
        }
        return { ok: true, provided: true, host: hostOnly };
      }

      const isHostname =
        hostOnly === 'localhost' ||
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(hostOnly);
      if (!isHostname) {
        return { ok: false, status: 400, code: 'INVALID_HOST_HEADER', error: `Invalid ${label} hostname.` };
      }

      return { ok: true, provided: true, host: hostOnly };
    };

    const hostCheck = validateSingleHostValue(req.headers.host, 'Host');
    if (!hostCheck.ok) {
      res.statusCode = hostCheck.status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.end(JSON.stringify({ found: false, code: hostCheck.code, error: hostCheck.error }));
      return;
    }

    const fwdCheck = validateSingleHostValue(req.headers['x-forwarded-host'], 'X-Forwarded-Host');
    if (!fwdCheck.ok) {
      res.statusCode = fwdCheck.status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.end(JSON.stringify({ found: false, code: fwdCheck.code, error: fwdCheck.error }));
      return;
    }

    const hasTrustedVercelProxy =
      Boolean(String(req.headers['x-vercel-id'] || '').trim()) || process.env.VERCEL === '1';

    if (fwdCheck.provided) {
      const fwdIsPlatform = isKnownPlatformHost(fwdCheck.host);
      if (hostCheck.provided && hostCheck.host !== fwdCheck.host) {
        if (!hasTrustedVercelProxy && !isKnownPlatformHost(hostCheck.host)) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
          res.end(JSON.stringify({ found: false, code: 'UNTRUSTED_FORWARDED_HOST', error: 'Untrusted forwarded host header.' }));
          return;
        }
      } else if (!hostCheck.provided && !hasTrustedVercelProxy && !fwdIsPlatform) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
        res.end(JSON.stringify({ found: false, code: 'UNTRUSTED_FORWARDED_HOST', error: 'Untrusted forwarded host header.' }));
        return;
      }
    }

    const cleanHost = fwdCheck.provided ? fwdCheck.host : hostCheck.host;

    // Parse URL search params using fixed static origin (never interpolate untrusted Host headers)
    const requestUrl = String(req.url || '/');
    if (requestUrl.startsWith('//') || requestUrl.startsWith('/\\')) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.end(JSON.stringify({ found: false, code: 'INVALID_REQUEST_URL', error: 'Malformed request path.' }));
      return;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(requestUrl.startsWith('/') ? requestUrl : `/${requestUrl}`, 'http://localhost');
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.end(JSON.stringify({ found: false, code: 'INVALID_REQUEST_URL', error: 'Malformed request URL.' }));
      return;
    }

    const rawResolveMapUrl = parsedUrl.searchParams.get('resolveMapUrl');
    if (rawResolveMapUrl !== null) {
      const cleanedTarget = String(rawResolveMapUrl || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
      const sendMapResolveJson = (status: number, body: Record<string, any>) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
        res.end(JSON.stringify(body));
      };

      let initialParsed: URL;
      try {
        initialParsed = new URL(cleanedTarget);
      } catch {
        sendMapResolveJson(400, { ok: false, error: 'Malformed Google Maps URL.' });
        return;
      }

      const initHost = initialParsed.hostname.toLowerCase().replace(/\.+$/, '');
      const isAllowedShortInput =
        (initialParsed.protocol === 'https:' || initialParsed.protocol === 'http:') &&
        ((initHost === 'maps.app.goo.gl' && initialParsed.pathname.length > 1) ||
          (initHost === 'goo.gl' && /^\/maps(?:\/|$)/i.test(initialParsed.pathname)));

      if (!isAllowedShortInput) {
        sendMapResolveJson(400, {
          ok: false,
          error: 'Only official maps.app.goo.gl or goo.gl/maps short links can be resolved.',
        });
        return;
      }

      const isAllowedGoogleRedirectHost = (hostRaw: string): boolean => {
        const h = hostRaw.toLowerCase().replace(/\.+$/, '');
        if (!h || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':')) return false;
        if (h === 'maps.app.goo.gl' || h === 'goo.gl' || h === 'consent.google.com') return true;
        return /^(?:(?:maps|www)\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i.test(h);
      };

      const isValidCoord = (la: number, ln: number) =>
        Number.isFinite(la) && Number.isFinite(ln) && la >= -90 && la <= 90 && ln >= -180 && ln <= 180;

      const parseGoogleMapsMeta = (urlObj: URL, bodySnippet = '') => {
        const full = `${urlObj.pathname}${urlObj.search}${urlObj.hash}`;
        let latitude: number | undefined;
        let longitude: number | undefined;

        const pinMatches = Array.from(full.matchAll(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/g));
        if (pinMatches.length > 0) {
          const last = pinMatches[pinMatches.length - 1];
          const pLat = Number(last[1]);
          const pLng = Number(last[2]);
          if (isValidCoord(pLat, pLng)) {
            latitude = pLat;
            longitude = pLng;
          }
        }
        if (latitude === undefined) {
          const qp = urlObj.searchParams.get('q') || urlObj.searchParams.get('ll') || urlObj.searchParams.get('center') || '';
          const cm = qp.trim().match(/^(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
          if (cm) {
            const pLat = Number(cm[1]);
            const pLng = Number(cm[2]);
            if (isValidCoord(pLat, pLng)) {
              latitude = pLat;
              longitude = pLng;
            }
          }
        }
        if (latitude === undefined) {
          const am = full.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
          if (am) {
            const pLat = Number(am[1]);
            const pLng = Number(am[2]);
            if (isValidCoord(pLat, pLng)) {
              latitude = pLat;
              longitude = pLng;
            }
          }
        }
        if (latitude === undefined && bodySnippet) {
          const metaPin = bodySnippet.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/);
          const metaCenter = bodySnippet.match(/center=(-?\d{1,3}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i);
          const metaAt = bodySnippet.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
          const candidate = metaPin || metaCenter || metaAt;
          if (candidate) {
            const pLat = Number(candidate[1]);
            const pLng = Number(candidate[2]);
            if (isValidCoord(pLat, pLng)) {
              latitude = pLat;
              longitude = pLng;
            }
          }
        }

        let placeName: string | undefined;
        const pm = urlObj.pathname.match(/\/maps\/place\/([^/]+)/i);
        if (pm?.[1]) {
          try {
            placeName = decodeURIComponent(pm[1].replace(/\+/g, ' ')).replace(/[<>]/g, '').trim().slice(0, 200) || undefined;
          } catch {}
        }
        const qText =
          placeName ||
          (urlObj.searchParams.get('query') || urlObj.searchParams.get('q') || '')
            .replace(/[<>]/g, '')
            .trim()
            .slice(0, 200) ||
          undefined;

        return {
          latitude,
          longitude,
          placeName,
          query: qText && !/^https?:\/\//i.test(qText) ? qText : placeName,
        };
      };

      try {
        initialParsed.protocol = 'https:';
        let currentUrl = initialParsed.toString();
        let finalResp: Response | null = null;

        for (let hop = 0; hop < 5; hop++) {
          const hopParsed = new URL(currentUrl);
          if (hopParsed.protocol !== 'https:' || !isAllowedGoogleRedirectHost(hopParsed.hostname)) {
            sendMapResolveJson(400, { ok: false, error: 'Redirect target rejected: outside Google Maps domain.' });
            return;
          }
          if (hopParsed.hostname.toLowerCase() === 'consent.google.com') {
            const cont = hopParsed.searchParams.get('continue');
            if (cont) {
              const contUrl = new URL(cont);
              if (contUrl.protocol === 'https:' && isAllowedGoogleRedirectHost(contUrl.hostname)) {
                currentUrl = contUrl.toString();
                continue;
              }
            }
          }
          const resp = await fetch(currentUrl, {
            method: 'GET',
            redirect: 'manual',
            signal: AbortSignal.timeout(4500),
            headers: { 'User-Agent': 'GoAMAAS-MapResolver/1.0' },
          });
          finalResp = resp;
          const loc = resp.headers.get('location');
          if (resp.status >= 300 && resp.status < 400 && loc) {
            const nextUrl = new URL(loc, currentUrl);
            nextUrl.protocol = 'https:';
            if (!isAllowedGoogleRedirectHost(nextUrl.hostname)) {
              sendMapResolveJson(400, { ok: false, error: 'Unsafe redirect blocked.' });
              return;
            }
            currentUrl = nextUrl.toString();
            continue;
          }
          break;
        }

        const finalUrlObj = new URL(currentUrl);
        let bodySnippet = '';
        if (finalResp && finalResp.ok) {
          const ct = String(finalResp.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('text/html')) {
            try {
              const fullText = await finalResp.text();
              bodySnippet = fullText.slice(0, 65536);
            } catch {}
          }
        }
        const extracted = parseGoogleMapsMeta(finalUrlObj, bodySnippet);
        sendMapResolveJson(200, {
          ok: true,
          resolvedUrl: finalUrlObj.toString(),
          ...(extracted.latitude !== undefined && extracted.longitude !== undefined
            ? { latitude: extracted.latitude, longitude: extracted.longitude }
            : {}),
          ...(extracted.placeName ? { placeName: extracted.placeName } : {}),
          ...(extracted.query ? { query: extracted.query } : {}),
        });
        return;
      } catch {
        sendMapResolveJson(502, {
          ok: false,
          error: 'Could not resolve Google Maps short link right now. Please enter your address or coordinates.',
        });
        return;
      }
    }

    let subdomain = parsedUrl.searchParams.get('subdomain') || '';
    const explicitDomain = (parsedUrl.searchParams.get('domain') || '').trim().toLowerCase().replace(/\.+$/, '');

    // If subdomain not explicitly in query, infer from hostname
    if (!subdomain && !explicitDomain) {
      if (cleanHost.endsWith('.amaas.xyz') && cleanHost !== 'amaas.xyz') {
        subdomain = cleanHost.slice(0, -'.amaas.xyz'.length);
      } else if (cleanHost.endsWith('.localhost') && cleanHost !== 'localhost') {
        subdomain = cleanHost.slice(0, -'.localhost'.length);
      }
    }

    subdomain = subdomain.trim().toLowerCase();
    const customDomainCandidate = !subdomain
      ? explicitDomain || (!isKnownPlatformHost(cleanHost) ? cleanHost : '')
      : '';

    const RESERVED_SUBDOMAINS = new Set([
      'admin', 'amaas', 'api', 'app', 'assets', 'auth', 'billing', 'blog', 'bot', 'bots',
      'cdn', 'dashboard', 'demo', 'dev', 'development', 'dns', 'docs', 'email', 'files', 'ftp',
      'goamaas', 'help', 'imap', 'login', 'mail', 'media', 'ns1', 'ns2', 'oauth', 'official',
      'pay', 'payment', 'payments', 'pop', 'portal', 'preview', 'prod', 'production', 'register', 'root',
      'shop', 'smtp', 'ssh', 'stage', 'staging', 'static', 'status', 'store', 'support', 'test',
      'testing', 'webhook', 'webhooks', 'www',
    ]);

    const isValidCustomDomainCandidate =
      Boolean(customDomainCandidate) &&
      customDomainCandidate.length <= 253 &&
      !customDomainCandidate.startsWith('xn--') &&
      !isKnownPlatformHost(customDomainCandidate) &&
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(customDomainCandidate);

    // Strict single-label DNS validation unless resolving a valid custom domain
    if (
      !isValidCustomDomainCandidate &&
      (
        !subdomain ||
        subdomain.length < 3 ||
        subdomain.length > 30 ||
        subdomain.includes('.') ||
        subdomain.startsWith('xn--') ||
        RESERVED_SUBDOMAINS.has(subdomain) ||
        !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(subdomain)
      )
    ) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.end(JSON.stringify({ found: false, error: 'Subdomain is invalid or reserved.' }));
      return;
    }

    // Resolve Supabase credentials strictly from environment variables (no hardcoded project URL fallback)
    const supabaseUrl = (
      process.env.VITE_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      ''
    ).trim();
    const supabaseAnonKey = (
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      ''
    ).trim();

    let credentialsValid =
      Boolean(supabaseUrl) &&
      supabaseUrl.startsWith('https://') &&
      supabaseUrl !== 'https://your-project.supabase.co' &&
      Boolean(supabaseAnonKey) &&
      supabaseAnonKey !== 'your-anon-key-here' &&
      supabaseAnonKey !== 'your-anon-key' &&
      !supabaseAnonKey.startsWith('sb_secret_');

    if (credentialsValid) {
      try {
        const parsedHost = new URL(supabaseUrl).hostname;
        const hostMatch = parsedHost.match(/^([a-z0-9-]+)\.supabase\.co$/i);
        const urlRef = hostMatch ? hostMatch[1].toLowerCase() : '';
        const parts = supabaseAnonKey.split('.');
        if (parts.length === 3) {
          const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
          if (claims?.role === 'service_role') {
            credentialsValid = false;
          } else if (typeof claims?.ref === 'string' && urlRef && claims.ref.trim().toLowerCase() !== urlRef) {
            credentialsValid = false;
          }
        }
      } catch {
        credentialsValid = false;
      }
    }

    if (!credentialsValid) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.end(JSON.stringify({ found: false, error: 'Service temporarily unavailable.' }));
      return;
    }

    // If resolving via custom domain, look up the matching published website's subdomain
    const serviceRoleKeyEarly = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!subdomain && isValidCustomDomainCandidate) {
      if (!serviceRoleKeyEarly) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
        res.end(JSON.stringify({ found: false, domain: customDomainCandidate, message: 'Website not found or is currently not published.' }));
        return;
      }
      const domainVariants = customDomainCandidate.startsWith('www.')
        ? [customDomainCandidate, customDomainCandidate.slice(4)]
        : [customDomainCandidate, `www.${customDomainCandidate}`];
      const orFilter = domainVariants
        .map((d) => `config->>customDomain.ilike.${d}`)
        .join(',');
      const domainLookupResp = await fetch(
        `${supabaseUrl}/rest/v1/subscribed_websites?status=eq.active&payment_status=eq.paid&deployment_status=eq.live&or=(${encodeURIComponent(orFilter)})&select=subdomain&limit=1`,
        {
          method: 'GET',
          headers: {
            apikey: serviceRoleKeyEarly,
            Authorization: `Bearer ${serviceRoleKeyEarly}`,
            'Content-Type': 'application/json',
          },
        }
      );
      if (domainLookupResp.ok) {
        const domainRows = (await domainLookupResp.json()) as Array<{ subdomain?: string }>;
        const matchedSub = String(domainRows?.[0]?.subdomain || '').trim().toLowerCase();
        if (matchedSub && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(matchedSub)) {
          subdomain = matchedSub;
        }
      }
      if (!subdomain) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
        res.end(JSON.stringify({ found: false, domain: customDomainCandidate, message: 'Website not found or is currently not published.' }));
        return;
      }
    }

    // Call the hardened SECURITY DEFINER stored procedure (never query subscribed_websites directly as anon)
    const rpcUrl = `${supabaseUrl}/rest/v1/rpc/get_published_website_by_subdomain`;
    const rpcHeaders: Record<string, string> = {
      'apikey': supabaseAnonKey,
      'Content-Type': 'application/json',
    };
    if (!supabaseAnonKey.startsWith('sb_publishable_')) {
      rpcHeaders['Authorization'] = `Bearer ${supabaseAnonKey}`;
    }

    const rpcResp = await fetch(rpcUrl, {
      method: 'POST',
      headers: rpcHeaders,
      body: JSON.stringify({ p_subdomain: subdomain }),
    });

    if (rpcResp.ok) {
      const rpcJson = (await rpcResp.json()) as any;
      if (rpcJson && rpcJson.found && rpcJson.site) {
        const site = rpcJson.site;
        const subStatus = String(site.subscriptionStatus || site.status || '');
        const payStatus = String(site.paymentStatus || site.payment_status || '');
        const depStatus = String(site.deploymentStatus || site.deployment_status || '');
        const periodEndRaw = site.currentPeriodEnd || site.current_period_end || '';
        const periodEndMs = periodEndRaw ? Date.parse(String(periodEndRaw)) : NaN;
        const nowMs = Date.now();

        // Enforce strict 30-day active subscription cutoff:
        // Reject grace_period, past_due, suspended, cancelled, draft, unpaid, non-live, or timestamp-expired sites.
        const isExpiredOrGrace =
          subStatus === 'grace_period' ||
          subStatus === 'past_due' ||
          (Number.isFinite(periodEndMs) && periodEndMs <= nowMs);

        if (
          isExpiredOrGrace ||
          subStatus !== 'active' ||
          (payStatus !== '' && payStatus !== 'paid') ||
          depStatus !== 'live'
        ) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
          res.end(
            JSON.stringify({
              found: false,
              expired: isExpiredOrGrace,
              subdomain,
              message: isExpiredOrGrace
                ? 'This website is currently unavailable because its 30-day subscription has expired.'
                : 'Website not found or is currently not published.',
            })
          );
          return;
        }

        // Hydrate public visual builder fields from top-level RPC payload or __storefrontMeta fallback
        const rawSocials =
          site.socialLinks && typeof site.socialLinks === 'object' && !Array.isArray(site.socialLinks)
            ? (site.socialLinks as Record<string, any>)
            : {};
        const meta =
          rawSocials.__storefrontMeta &&
          typeof rawSocials.__storefrontMeta === 'object' &&
          !Array.isArray(rawSocials.__storefrontMeta)
            ? (rawSocials.__storefrontMeta as Record<string, any>)
            : {};

        const cleanSocialLinks: Record<string, string> = {};
        for (const k of ['facebook', 'instagram', 'twitter', 'linkedin', 'youtube']) {
          if (typeof rawSocials[k] === 'string' && rawSocials[k].trim()) {
            cleanSocialLinks[k] = rawSocials[k].trim();
          }
        }

        const pickText = (field: string): string | undefined => {
          if (typeof site[field] === 'string' && site[field].trim()) return site[field].trim();
          if (site[field] === '') return undefined;
          if (typeof meta[field] === 'string' && meta[field].trim()) return meta[field].trim();
          return undefined;
        };

        const initialBlogPosts = Array.isArray(site.blogPosts)
          ? site.blogPosts.filter((p: any) => p && isPublishedStatus(p.status))
          : Array.isArray(meta.blogPosts)
          ? meta.blogPosts.filter((p: any) => p && isPublishedStatus(p.status))
          : [];
        const rawInitialBlogConfig =
          site.blogConfig && typeof site.blogConfig === 'object'
            ? site.blogConfig
            : meta.blogConfig && typeof meta.blogConfig === 'object'
            ? meta.blogConfig
            : undefined;
        const initialBlogConfig = resolveEffectiveBlogConfigApi(
          [rawInitialBlogConfig],
          initialBlogPosts.length
        );

        const initialCheckoutSettings = sanitizeCheckoutSettingsPublicApi(
          site.checkoutSettings || site.checkout_settings || meta.checkoutSettings
        );
        const initialBusinessWorkspace = sanitizeBusinessWorkspacePublicApi(
          site.businessWorkspace || site.business_workspace || meta.businessWorkspace
        );

        let hydratedSite: Record<string, any> = {
          ...stripPrivatePublicSiteFieldsApi(site),
          heroImageUrl: pickText('heroImageUrl'),
          heroCtaText: pickText('heroCtaText'),
          heroCtaLink: pickText('heroCtaLink'),
          secondaryCtaText: pickText('secondaryCtaText'),
          secondaryCtaLink: pickText('secondaryCtaLink'),
          bannerImageUrl: pickText('bannerImageUrl'),
          bannerTitle: pickText('bannerTitle'),
          bannerSubtitle: pickText('bannerSubtitle'),
          bannerCtaText: pickText('bannerCtaText'),
          bannerCtaLink: pickText('bannerCtaLink'),
          customDomain: pickText('customDomain'),
          nicheLabel: pickText('nicheLabel') || site.templateName || 'Business Storefront',
          customLinks: Array.isArray(site.customLinks)
            ? site.customLinks
            : Array.isArray(meta.customLinks)
            ? meta.customLinks
            : [],
          sections: Array.isArray(site.sections)
            ? site.sections
            : Array.isArray(meta.sections)
            ? meta.sections
            : undefined,
          themeSettings:
            site.themeSettings && typeof site.themeSettings === 'object'
              ? site.themeSettings
              : meta.themeSettings && typeof meta.themeSettings === 'object'
              ? meta.themeSettings
              : undefined,
          servicesOrProducts: Array.isArray(site.servicesOrProducts)
            ? site.servicesOrProducts.filter((item: any) => item && item.isVisible !== false)
            : [],
          productCategories: (Array.isArray(site.productCategories)
            ? site.productCategories
            : Array.isArray(meta.productCategories)
            ? meta.productCategories
            : []
          ).filter((cat: any) => {
            if (!cat || typeof cat !== 'object') return false;
            const active =
              cat.isActive !== undefined ? cat.isActive !== false : cat.is_active !== false;
            if (!active) return false;
            const catSiteId = String(cat.websiteId ?? cat.website_id ?? '').trim();
            const currentSiteId = String(site.id || '').trim();
            if (currentSiteId && catSiteId && catSiteId !== currentSiteId) return false;
            return true;
          }),
          socialLinks: cleanSocialLinks,
          blogConfig: initialBlogConfig,
          blogPosts: initialBlogPosts,
          ...(initialCheckoutSettings ? { checkoutSettings: initialCheckoutSettings } : {}),
          ...(initialBusinessWorkspace ? { businessWorkspace: initialBusinessWorkspace } : {}),
        };

        // Optional read-only server enrichment using SUPABASE_SERVICE_ROLE_KEY (for 20261029 slim RPC + live stock)
        let blogWarning: string | undefined;
        const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        let serviceKeyValid = Boolean(serviceRoleKey);
        if (serviceKeyValid && !serviceRoleKey.startsWith('sb_secret_')) {
          try {
            const urlRefMatch = new URL(supabaseUrl).hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
            const expectedRef = urlRefMatch ? urlRefMatch[1].toLowerCase() : '';
            const jwtParts = serviceRoleKey.split('.');
            if (jwtParts.length === 3) {
              const claims = JSON.parse(Buffer.from(jwtParts[1], 'base64url').toString('utf8'));
              if (claims?.role && claims.role !== 'service_role') serviceKeyValid = false;
              if (claims?.ref && expectedRef && String(claims.ref).toLowerCase() !== expectedRef) {
                serviceKeyValid = false;
              }
            }
          } catch {
            serviceKeyValid = false;
          }
        }

        if (serviceKeyValid) {
          try {
            const adminHeaders: Record<string, string> = {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
              'Content-Type': 'application/json',
            };
            const selectCols = 'id,store_id,user_id,status,payment_status,deployment_status,current_period_end,config';
            let rowResp = await fetch(
              `${supabaseUrl}/rest/v1/subscribed_websites?subdomain=eq.${encodeURIComponent(subdomain)}&select=${selectCols}&limit=1`,
              { method: 'GET', headers: adminHeaders }
            );
            let rows = rowResp.ok ? ((await rowResp.json()) as any[]) : null;
            if (rowResp.ok && Array.isArray(rows) && rows.length === 0) {
              rowResp = await fetch(
                `${supabaseUrl}/rest/v1/subscribed_websites?subdomain=ilike.${encodeURIComponent(subdomain)}&select=${selectCols}&limit=1`,
                { method: 'GET', headers: adminHeaders }
              );
              rows = rowResp.ok ? ((await rowResp.json()) as any[]) : null;
            }
            if (rowResp.ok && Array.isArray(rows)) {
              const siteRow = rows[0] || null;
              if (siteRow) {
                const rowPeriodEnd = siteRow.current_period_end
                  ? Date.parse(String(siteRow.current_period_end))
                  : NaN;
                const rowExpired =
                  siteRow.status === 'grace_period' ||
                  siteRow.status === 'past_due' ||
                  (Number.isFinite(rowPeriodEnd) && rowPeriodEnd <= Date.now());
                if (
                  rowExpired ||
                  siteRow.status !== 'active' ||
                  siteRow.payment_status !== 'paid' ||
                  siteRow.deployment_status !== 'live'
                ) {
                  res.statusCode = 404;
                  res.setHeader('Content-Type', 'application/json');
                  res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
                  res.end(
                    JSON.stringify({
                      found: false,
                      expired: rowExpired,
                      subdomain,
                      message: rowExpired
                        ? 'This website is currently unavailable because its 30-day subscription has expired.'
                        : 'Website not found or is currently not published.',
                    })
                  );
                  return;
                }

                const resolvedWebsiteId = uuidRe.test(String(siteRow.id || '').trim())
                  ? String(siteRow.id).trim()
                  : hydratedSite.id;
                const siteOwnerUserId = String(siteRow.user_id || '').trim();
                const candidateStoreId = uuidRe.test(String(siteRow.store_id || '').trim())
                  ? String(siteRow.store_id).trim()
                  : String(hydratedSite.storeId || hydratedSite.store_id || '').trim();

                let resolvedStoreId = '';
                if (uuidRe.test(siteOwnerUserId)) {
                  if (uuidRe.test(candidateStoreId)) {
                    const verifyStoreResp = await fetch(
                      `${supabaseUrl}/rest/v1/stores?id=eq.${encodeURIComponent(candidateStoreId)}&select=id,owner_id&limit=1`,
                      { method: 'GET', headers: adminHeaders }
                    );
                    if (verifyStoreResp.ok) {
                      const matchedStores = (await verifyStoreResp.json()) as any[];
                      const matched = Array.isArray(matchedStores) ? matchedStores[0] : null;
                      if (matched && uuidRe.test(String(matched.id || '').trim())) {
                        const matchedOwner = String(matched.owner_id || '').trim();
                        if (!uuidRe.test(matchedOwner) || matchedOwner === siteOwnerUserId) {
                          resolvedStoreId = String(matched.id).trim();
                        } else {
                          const memberResp = await fetch(
                            `${supabaseUrl}/rest/v1/store_members?store_id=eq.${encodeURIComponent(candidateStoreId)}&user_id=eq.${encodeURIComponent(siteOwnerUserId)}&status=eq.active&select=id&limit=1`,
                            { method: 'GET', headers: adminHeaders }
                          );
                          if (memberResp.ok) {
                            const members = (await memberResp.json()) as any[];
                            if (Array.isArray(members) && members.length > 0) {
                              resolvedStoreId = String(matched.id).trim();
                            }
                          }
                        }
                      }
                    }
                  } else {
                    const storeResp = await fetch(
                      `${supabaseUrl}/rest/v1/stores?owner_id=eq.${encodeURIComponent(siteOwnerUserId)}&order=created_at.asc&limit=2&select=id,owner_id`,
                      { method: 'GET', headers: adminHeaders }
                    );
                    if (storeResp.ok) {
                      const rawStores = (await storeResp.json()) as any[];
                      const eligibleStores = (Array.isArray(rawStores) ? rawStores : []).filter((s) => {
                        const sid = String(s?.id || '').trim();
                        const oid = String(s?.owner_id || '').trim();
                        return uuidRe.test(sid) && (!uuidRe.test(oid) || oid === siteOwnerUserId);
                      });
                      if (eligibleStores.length === 1) {
                        resolvedStoreId = String(eligibleStores[0].id).trim();
                      } else if (eligibleStores.length === 0) {
                        const memberStoresResp = await fetch(
                          `${supabaseUrl}/rest/v1/store_members?user_id=eq.${encodeURIComponent(siteOwnerUserId)}&status=eq.active&select=store_id&limit=2`,
                          { method: 'GET', headers: adminHeaders }
                        );
                        if (memberStoresResp.ok) {
                          const memberships = (await memberStoresResp.json()) as any[];
                          const uniqueMemberStores = Array.from(
                            new Set(
                              (Array.isArray(memberships) ? memberships : [])
                                .map((m) => String(m?.store_id || '').trim())
                                .filter((id) => uuidRe.test(id))
                            )
                          );
                          if (uniqueMemberStores.length === 1) {
                            resolvedStoreId = uniqueMemberStores[0];
                          }
                        }
                      }
                    }
                  }
                } else if (uuidRe.test(candidateStoreId)) {
                  resolvedStoreId = candidateStoreId;
                }

                const rowConfig =
                  siteRow.config && typeof siteRow.config === 'object'
                    ? (siteRow.config as Record<string, any>)
                    : {};
                const catalogMeta =
                  rowConfig.productCatalogMeta && typeof rowConfig.productCatalogMeta === 'object'
                    ? (rowConfig.productCatalogMeta as Record<string, any>)
                    : {};
                const configCatalog: any[] = Array.isArray(rowConfig.servicesOrProducts)
                  ? rowConfig.servicesOrProducts
                  : hydratedSite.servicesOrProducts;

                // Fetch strictly active public-safe columns from products table (never cost_price or drafts)
                let dbProdById = new Map<string, any>();
                let dbCategories: any[] = [];
                const dbCategoryAssignments = new Map<string, string[]>();
                if (uuidRe.test(resolvedStoreId)) {
                  let prodResp = await fetch(
                    `${supabaseUrl}/rest/v1/products?store_id=eq.${encodeURIComponent(resolvedStoreId)}&status=eq.active&select=id,name,sku,category,price,stock,status,description,image_url,is_visible,sort_order`,
                    { method: 'GET', headers: adminHeaders }
                  );
                  if (!prodResp.ok) {
                    prodResp = await fetch(
                      `${supabaseUrl}/rest/v1/products?store_id=eq.${encodeURIComponent(resolvedStoreId)}&status=eq.active&select=id,name,sku,category,price,stock,status,description`,
                      { method: 'GET', headers: adminHeaders }
                    );
                  }
                  if (prodResp.ok) {
                    const dbProds = (await prodResp.json()) as any[];
                    for (const p of dbProds || []) {
                      if (p?.id) dbProdById.set(String(p.id), p);
                    }
                  }

                  try {
                    const catResp = await fetch(
                      `${supabaseUrl}/rest/v1/product_categories?store_id=eq.${encodeURIComponent(resolvedStoreId)}&is_active=eq.true&order=sort_order.asc,name.asc&select=id,store_id,website_id,name,slug,description,image_url,sort_order,is_active,created_at,updated_at`,
                      { method: 'GET', headers: adminHeaders }
                    );
                    if (catResp.ok) {
                      const rawDbCats = await catResp.json();
                      if (Array.isArray(rawDbCats)) {
                        dbCategories = rawDbCats;
                      }
                    }
                  } catch {
                    // Optional additive table prior to SQL migration
                  }

                  try {
                    // Restrict service-role assignment lookup strictly to products already verified under resolvedStoreId
                    const catalogProductIds = Array.from(dbProdById.keys()).filter((id) =>
                      uuidRe.test(id)
                    );
                    const assignUrl =
                      catalogProductIds.length > 0
                        ? `${supabaseUrl}/rest/v1/product_category_assignments?product_id=in.(${catalogProductIds.map((id) => encodeURIComponent(id)).join(',')})&select=product_id,category_id`
                        : uuidRe.test(resolvedWebsiteId)
                        ? `${supabaseUrl}/rest/v1/product_category_assignments?website_id=eq.${encodeURIComponent(resolvedWebsiteId)}&select=product_id,category_id`
                        : '';
                    const assignResp = assignUrl
                      ? await fetch(assignUrl, {
                          method: 'GET',
                          headers: adminHeaders,
                        })
                      : null;
                    if (assignResp && assignResp.ok) {
                      const rawAssignments = await assignResp.json();
                      if (Array.isArray(rawAssignments)) {
                        for (const a of rawAssignments) {
                          if (a?.product_id && a?.category_id) {
                            const pid = String(a.product_id);
                            const cid = String(a.category_id);
                            if (!dbCategoryAssignments.has(pid)) dbCategoryAssignments.set(pid, []);
                            const list = dbCategoryAssignments.get(pid)!;
                            if (!list.includes(cid)) list.push(cid);
                          }
                        }
                      }
                    }
                  } catch {
                    // Optional additive junction table prior to SQL migration
                  }
                }

                const configCategoriesRaw = Array.isArray(rowConfig.productCategories)
                  ? rowConfig.productCategories
                  : Array.isArray(rowConfig.socialLinks?.__storefrontMeta?.productCategories)
                  ? rowConfig.socialLinks.__storefrontMeta.productCategories
                  : Array.isArray(hydratedSite.productCategories)
                  ? hydratedSite.productCategories
                  : [];

                const normalizedActiveCategories: any[] = [];
                const seenCatIds = new Set<string>();
                const seenCatSlugs = new Set<string>();
                for (const rawCat of [...dbCategories, ...configCategoriesRaw]) {
                  if (!rawCat || typeof rawCat !== 'object') continue;
                  const catId = String(rawCat.id || '').trim();
                  const catName = String(rawCat.name || '').trim();
                  const catSlug = String(rawCat.slug || '').trim().toLowerCase();
                  if (!catId || !catName || !catSlug) continue;
                  const isActive =
                    rawCat.isActive !== undefined
                      ? rawCat.isActive !== false
                      : rawCat.is_active !== false;
                  if (!isActive) continue;
                  const catStoreId = String(rawCat.storeId ?? rawCat.store_id ?? '').trim();
                  if (uuidRe.test(resolvedStoreId) && catStoreId && catStoreId !== resolvedStoreId) {
                    continue;
                  }
                  const catWebsiteId = String(rawCat.websiteId ?? rawCat.website_id ?? '').trim();
                  if (uuidRe.test(resolvedWebsiteId) && catWebsiteId && catWebsiteId !== resolvedWebsiteId) {
                    continue;
                  }
                  if (seenCatIds.has(catId) || seenCatSlugs.has(catSlug)) continue;
                  seenCatIds.add(catId);
                  seenCatSlugs.add(catSlug);
                  const rawImg = String(rawCat.imageUrl ?? rawCat.image_url ?? '').trim();
                  const safeImg =
                    rawImg &&
                    /^(?:https?:\/\/|\/(?!\/)|data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,)/i.test(rawImg) &&
                    !/\.svgz?(?:[?#]|$)/i.test(rawImg)
                      ? rawImg
                      : undefined;
                  normalizedActiveCategories.push({
                    id: catId,
                    storeId: catStoreId || resolvedStoreId || '',
                    ...(catWebsiteId ? { websiteId: catWebsiteId } : {}),
                    name: catName,
                    slug: catSlug,
                    description: typeof rawCat.description === 'string' ? rawCat.description : '',
                    ...(safeImg ? { imageUrl: safeImg } : {}),
                    sortOrder:
                      typeof rawCat.sortOrder === 'number'
                        ? rawCat.sortOrder
                        : typeof rawCat.sort_order === 'number'
                        ? rawCat.sort_order
                        : 0,
                    isActive: true,
                    createdAt: String(rawCat.createdAt ?? rawCat.created_at ?? new Date().toISOString()),
                    updatedAt: String(rawCat.updatedAt ?? rawCat.updated_at ?? new Date().toISOString()),
                  });
                }
                normalizedActiveCategories.sort(
                  (a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name)
                );
                const categoryById = new Map<string, any>(
                  normalizedActiveCategories.map((c) => [c.id, c])
                );
                const categoryByName = new Map<string, any>(
                  normalizedActiveCategories.map((c) => [c.name.toLowerCase(), c])
                );

                const seenEnrichedProductIds = new Set<string>();
                const enrichedItems = (configCatalog || [])
                  .filter((item: any) => {
                    if (!item || item.isVisible === false) return false;
                    const pid = String(item.productId || item.id || '').trim();
                    if (pid) {
                      if (seenEnrichedProductIds.has(pid)) return false;
                      seenEnrichedProductIds.add(pid);
                    }
                    if (pid && catalogMeta[pid]?.isVisible === false) return false;
                    if (pid && dbProdById.size > 0 && uuidRe.test(pid)) {
                      const liveProd = dbProdById.get(pid);
                      if (!liveProd || liveProd.is_visible === false) return false;
                    }
                    return true;
                  })
                  .map((item: any) => {
                    const pid = String(item.productId || item.id || '').trim();
                    const liveProd = pid ? dbProdById.get(pid) : undefined;
                    const metaEntry = pid ? catalogMeta[pid] || {} : {};
                    const liveStock =
                      liveProd !== undefined
                        ? Math.max(0, Math.trunc(Number(liveProd.stock) || 0))
                        : typeof item.stock === 'number'
                        ? Math.max(0, Math.trunc(item.stock))
                        : undefined;
                    const basePrice =
                      liveProd !== undefined
                        ? Number(liveProd.price) || 0
                        : typeof item.priceNumeric === 'number'
                        ? item.priceNumeric
                        : undefined;
                    const discountPrice =
                      typeof item.discountPrice === 'number'
                        ? item.discountPrice
                        : typeof metaEntry.discountPrice === 'number'
                        ? metaEntry.discountPrice
                        : undefined;
                    const validDiscount =
                      typeof discountPrice === 'number' &&
                      basePrice !== undefined &&
                      discountPrice >= 0 &&
                      discountPrice < basePrice
                        ? discountPrice
                        : undefined;
                    const effectivePrice = validDiscount !== undefined ? validDiscount : basePrice;

                    const dbAssignIds = dbCategoryAssignments.get(pid) || [];
                    const hasExplicitMetaCatIds = Array.isArray(metaEntry.categoryIds);
                    const hasExplicitItemCatIds = Array.isArray(item.categoryIds);
                    const explicitlyClearedCats =
                      dbAssignIds.length === 0 &&
                      ((hasExplicitMetaCatIds && metaEntry.categoryIds.length === 0) ||
                        (!hasExplicitMetaCatIds && hasExplicitItemCatIds && item.categoryIds.length === 0)) &&
                      !metaEntry.categoryId &&
                      !item.categoryId;

                    const rawCategoryId = explicitlyClearedCats
                      ? ''
                      : String(metaEntry.categoryId ?? item.categoryId ?? '').trim();
                    const rawCategoryName = explicitlyClearedCats
                      ? ''
                      : String(liveProd?.category ?? metaEntry.category ?? item.category ?? '').trim();
                    const matchedCategory =
                      explicitlyClearedCats
                        ? undefined
                        : (rawCategoryId ? categoryById.get(rawCategoryId) : undefined) ||
                          (!rawCategoryId && rawCategoryName
                            ? categoryByName.get(rawCategoryName.toLowerCase())
                            : undefined);

                    const multiCategoryIds: string[] = explicitlyClearedCats
                      ? []
                      : Array.from(
                          new Set(
                            (dbAssignIds.length > 0
                              ? dbAssignIds
                              : hasExplicitMetaCatIds
                              ? metaEntry.categoryIds
                              : hasExplicitItemCatIds
                              ? item.categoryIds
                              : matchedCategory
                              ? [matchedCategory.id]
                              : rawCategoryId
                              ? [rawCategoryId]
                              : []
                            ).filter((id: string) => Boolean(id) && categoryById.has(id))
                          )
                        );
                    const matchedMultiCategories = multiCategoryIds
                      .map((cid) => categoryById.get(cid))
                      .filter(Boolean);
                    const primaryResolvedCategory = matchedMultiCategories[0] || matchedCategory;
                    const resolvedMultiName =
                      matchedMultiCategories.length > 0
                        ? matchedMultiCategories.map((c: any) => c.name).join(', ')
                        : primaryResolvedCategory
                        ? primaryResolvedCategory.name
                        : rawCategoryName || undefined;
                    const resolvedMultiSlugs = matchedMultiCategories.map((c: any) => c.slug).filter(Boolean);

                    return {
                      id: item.id,
                      productId: item.productId || liveProd?.id || item.id,
                      sku: item.sku || liveProd?.sku || undefined,
                      name: liveProd?.name || item.name,
                      price:
                        effectivePrice !== undefined
                          ? `৳${effectivePrice.toLocaleString()}`
                          : item.price,
                      priceNumeric: basePrice,
                      ...(validDiscount !== undefined
                        ? {
                            discountPrice: validDiscount,
                            originalPrice: `৳${basePrice!.toLocaleString()}`,
                          }
                        : {}),
                      description: liveProd?.description ?? item.description ?? '',
                      imageUrl: item.imageUrl || metaEntry.imageUrl || liveProd?.image_url || undefined,
                      ...(primaryResolvedCategory
                        ? {
                            categoryId: primaryResolvedCategory.id,
                            category: resolvedMultiName,
                            categorySlug: primaryResolvedCategory.slug,
                            ...(resolvedMultiSlugs.length > 0 ? { categorySlugs: resolvedMultiSlugs } : {}),
                          }
                        : {
                            ...(rawCategoryId ? { categoryId: rawCategoryId } : {}),
                            category: rawCategoryName || undefined,
                          }),
                      ...(multiCategoryIds.length > 0 || explicitlyClearedCats
                        ? { categoryIds: multiCategoryIds }
                        : {}),
                      stock: liveStock,
                      inStock: liveStock !== undefined ? liveStock > 0 : item.inStock ?? true,
                      isVisible: true,
                      sortOrder:
                        typeof liveProd?.sort_order === 'number'
                          ? liveProd.sort_order
                          : (item.sortOrder ?? metaEntry.sortOrder),
                      isFeatured: Boolean(item.isFeatured ?? metaEntry.isFeatured),
                    };
                  })
                  .sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

                // Strictly return ONLY active, non-empty categories belonging to this website/store
                const nonEmptyCategoryIds = new Set<string>();
                for (const prod of enrichedItems) {
                  if (Array.isArray(prod.categoryIds) && prod.categoryIds.length > 0) {
                    for (const cid of prod.categoryIds) {
                      if (categoryById.has(cid)) nonEmptyCategoryIds.add(cid);
                    }
                  }
                  if (prod.categoryId && categoryById.has(prod.categoryId)) {
                    nonEmptyCategoryIds.add(prod.categoryId);
                  } else if (prod.category) {
                    const matched = categoryByName.get(String(prod.category).toLowerCase());
                    if (matched) nonEmptyCategoryIds.add(matched.id);
                  }
                }
                const publicProductCategories = normalizedActiveCategories.filter((c) =>
                  nonEmptyCategoryIds.has(c.id)
                );

                let liveBlogPosts: any[] = Array.isArray(rowConfig.blogPosts)
                  ? rowConfig.blogPosts.filter((p: any) => p && isPublishedStatus(p.status))
                  : Array.isArray(hydratedSite.blogPosts)
                  ? hydratedSite.blogPosts.filter((p: any) => p && isPublishedStatus(p.status))
                  : [];

                if (uuidRe.test(resolvedWebsiteId)) {
                  let blogResp: Response | null = null;
                  let blogQueryFailed = false;
                  try {
                    blogResp = await fetch(
                      `${supabaseUrl}/rest/v1/website_blog_posts?website_id=eq.${encodeURIComponent(resolvedWebsiteId)}&status=eq.published&order=created_at.desc&select=id,website_id,title,slug,excerpt,content,cover_image_url,category,status,published_at,author_name,created_at,updated_at`,
                      { method: 'GET', headers: adminHeaders }
                    );
                  } catch {
                    blogQueryFailed = true;
                  }

                  if (blogQueryFailed || !blogResp || !blogResp.ok) {
                    console.warn(
                      '[resolve-tenant] website_blog_posts query unavailable; returning safe blog fallback',
                      blogResp ? `status=${blogResp.status}` : 'network_error'
                    );
                    liveBlogPosts = [];
                    blogWarning = 'BLOG_POSTS_UNAVAILABLE';
                  } else {
                    let dbPosts: unknown = null;
                    try {
                      dbPosts = await blogResp.json();
                    } catch {
                      dbPosts = null;
                    }
                    if (!Array.isArray(dbPosts)) {
                      console.warn('[resolve-tenant] Invalid website_blog_posts response shape; returning empty blog list');
                      liveBlogPosts = [];
                      blogWarning = 'BLOG_POSTS_UNAVAILABLE';
                    } else {
                      liveBlogPosts = dbPosts
                        .filter((p) => p && isPublishedStatus(p.status))
                        .map((p) => ({
                          id: p.id,
                          websiteId: p.website_id,
                          title: p.title,
                          slug: p.slug,
                          excerpt: p.excerpt,
                          content: p.content,
                          coverImageUrl: p.cover_image_url,
                          category: p.category,
                          status: p.status,
                          publishedAt: p.published_at,
                          authorName: p.author_name,
                          createdAt: p.created_at,
                          updatedAt: p.updated_at,
                        }));
                    }
                  }
                }

                const explicitTopBlogConfig =
                  rowConfig.blogConfig && typeof rowConfig.blogConfig === 'object'
                    ? rowConfig.blogConfig
                    : undefined;
                const rowMetaBlogConfig =
                  rowConfig.socialLinks &&
                  typeof rowConfig.socialLinks === 'object' &&
                  rowConfig.socialLinks.__storefrontMeta &&
                  typeof rowConfig.socialLinks.__storefrontMeta === 'object' &&
                  rowConfig.socialLinks.__storefrontMeta.blogConfig &&
                  typeof rowConfig.socialLinks.__storefrontMeta.blogConfig === 'object'
                    ? rowConfig.socialLinks.__storefrontMeta.blogConfig
                    : undefined;
                const effectiveBlogConfig = resolveEffectiveBlogConfigApi(
                  [explicitTopBlogConfig, rowMetaBlogConfig, rawInitialBlogConfig],
                  liveBlogPosts.length
                );

                let tableCheckoutSettings: Record<string, any> | undefined;
                if (uuidRe.test(resolvedWebsiteId)) {
                  try {
                    const csResp = await fetch(
                      `${supabaseUrl}/rest/v1/merchant_checkout_settings?website_id=eq.${encodeURIComponent(resolvedWebsiteId)}&select=payment_methods,delivery_settings,updated_at&limit=1`,
                      { method: 'GET', headers: adminHeaders }
                    );
                    if (csResp.ok) {
                      const csRows = (await csResp.json()) as any[];
                      if (Array.isArray(csRows) && csRows[0]) {
                        tableCheckoutSettings = sanitizeCheckoutSettingsPublicApi({
                          paymentMethods: csRows[0].payment_methods,
                          deliverySettings: csRows[0].delivery_settings,
                          updatedAt: csRows[0].updated_at,
                        });
                      }
                    }
                  } catch {
                    // Optional additive table; fall back cleanly to rowConfig
                  }
                }

                const configCheckoutSettings = sanitizeCheckoutSettingsPublicApi(
                  rowConfig.checkoutSettings ||
                    rowConfig.socialLinks?.__storefrontMeta?.checkoutSettings ||
                    initialCheckoutSettings
                );
                const resolvedCheckoutSettings = (() => {
                  if (tableCheckoutSettings && configCheckoutSettings) {
                    const tableTs = Date.parse(String(tableCheckoutSettings.updatedAt || ''));
                    const configTs = Date.parse(String(configCheckoutSettings.updatedAt || ''));
                    if (Number.isFinite(configTs) && Number.isFinite(tableTs)) {
                      return configTs > tableTs ? configCheckoutSettings : tableCheckoutSettings;
                    }
                    const tableCount = Array.isArray(tableCheckoutSettings.paymentMethods)
                      ? tableCheckoutSettings.paymentMethods.length
                      : 0;
                    const configCount = Array.isArray(configCheckoutSettings.paymentMethods)
                      ? configCheckoutSettings.paymentMethods.length
                      : 0;
                    if (tableCount === 0 && configCount > 0) {
                      return configCheckoutSettings;
                    }
                    return tableCheckoutSettings;
                  }
                  return tableCheckoutSettings || configCheckoutSettings;
                })();

                const resolvedBusinessWorkspace = sanitizeBusinessWorkspacePublicApi(
                  rowConfig.businessWorkspace ||
                    rowConfig.socialLinks?.__storefrontMeta?.businessWorkspace ||
                    initialBusinessWorkspace
                );

                const resolvedThemeSettings =
                  rowConfig.themeSettings &&
                  typeof rowConfig.themeSettings === 'object' &&
                  !Array.isArray(rowConfig.themeSettings)
                    ? rowConfig.themeSettings
                    : rowConfig.socialLinks?.__storefrontMeta?.themeSettings &&
                      typeof rowConfig.socialLinks.__storefrontMeta.themeSettings === 'object' &&
                      !Array.isArray(rowConfig.socialLinks.__storefrontMeta.themeSettings)
                    ? rowConfig.socialLinks.__storefrontMeta.themeSettings
                    : hydratedSite.themeSettings;

                const cleanHydrated = stripPrivatePublicSiteFieldsApi(hydratedSite);
                hydratedSite = {
                  ...cleanHydrated,
                  ...(uuidRe.test(resolvedWebsiteId) ? { id: resolvedWebsiteId } : {}),
                  ...(uuidRe.test(resolvedStoreId) ? { storeId: resolvedStoreId } : {}),
                  ...(typeof rowConfig.address === 'string' && rowConfig.address.trim()
                    ? { address: rowConfig.address.trim() }
                    : {}),
                  ...(Array.isArray(rowConfig.sections) ? { sections: rowConfig.sections } : {}),
                  ...(resolvedThemeSettings ? { themeSettings: resolvedThemeSettings } : {}),
                  servicesOrProducts: enrichedItems,
                  productCategories: publicProductCategories,
                  blogConfig: effectiveBlogConfig,
                  blogPosts: liveBlogPosts,
                  ...(resolvedCheckoutSettings ? { checkoutSettings: resolvedCheckoutSettings } : {}),
                  ...(resolvedBusinessWorkspace ? { businessWorkspace: resolvedBusinessWorkspace } : {}),
                };
              }
            }
          } catch {
            // Fall back gracefully to RPC-hydrated response
          }
        } else if (uuidRe.test(String(hydratedSite.id || '').trim())) {
          // Non-service-role fallback when RPC includes website UUID: verify live published blog posts via anon headers
          const rpcWebsiteId = String(hydratedSite.id).trim();
          let blogResp: Response | null = null;
          let blogQueryFailed = false;
          try {
            blogResp = await fetch(
              `${supabaseUrl}/rest/v1/website_blog_posts?website_id=eq.${encodeURIComponent(rpcWebsiteId)}&status=eq.published&order=created_at.desc&select=id,website_id,title,slug,excerpt,content,cover_image_url,category,status,published_at,author_name,created_at,updated_at`,
              { method: 'GET', headers: rpcHeaders }
            );
          } catch {
            blogQueryFailed = true;
          }

          let liveBlogPosts: any[] = [];
          if (blogQueryFailed || !blogResp || !blogResp.ok) {
            console.warn(
              '[resolve-tenant] website_blog_posts anon query unavailable; returning empty blog list',
              blogResp ? `status=${blogResp.status}` : 'network_error'
            );
            blogWarning = 'BLOG_POSTS_UNAVAILABLE';
          } else {
            let dbPosts: unknown = null;
            try {
              dbPosts = await blogResp.json();
            } catch {
              dbPosts = null;
            }
            if (!Array.isArray(dbPosts)) {
              console.warn('[resolve-tenant] Invalid website_blog_posts anon response shape; returning empty blog list');
              blogWarning = 'BLOG_POSTS_UNAVAILABLE';
            } else {
              liveBlogPosts = dbPosts
                .filter((p) => p && isPublishedStatus(p.status))
                .map((p) => ({
                  id: p.id,
                  websiteId: p.website_id,
                  title: p.title,
                  slug: p.slug,
                  excerpt: p.excerpt,
                  content: p.content,
                  coverImageUrl: p.cover_image_url,
                  category: p.category,
                  status: p.status,
                  publishedAt: p.published_at,
                  authorName: p.author_name,
                  createdAt: p.created_at,
                  updatedAt: p.updated_at,
                }));
            }
          }

          const matchesCategoryItem = (it: any, c: any) =>
            (Array.isArray(it.categoryIds) && it.categoryIds.includes(c.id)) ||
            (it.categoryId && it.categoryId === c.id) ||
            (Array.isArray(it.categorySlugs) && it.categorySlugs.includes(c.slug)) ||
            (it.categorySlug && String(it.categorySlug).toLowerCase() === String(c.slug || '').toLowerCase()) ||
            (!(Array.isArray(it.categoryIds) && it.categoryIds.length === 0 && !it.categoryId) &&
              it.category &&
              String(it.category)
                .split(',')
                .some((t: string) => t.trim().toLowerCase() === String(c.name || '').trim().toLowerCase()));

          const rpcItems = Array.isArray(hydratedSite.servicesOrProducts)
            ? hydratedSite.servicesOrProducts.filter((it: any) => it && it.isVisible !== false)
            : [];
          const rpcCats = Array.isArray(hydratedSite.productCategories)
            ? hydratedSite.productCategories.filter((c: any) => {
                if (!c || c.isActive === false) return false;
                return rpcItems.some((it: any) => matchesCategoryItem(it, c));
              })
            : [];
          hydratedSite = {
            ...hydratedSite,
            productCategories: rpcCats,
            blogPosts: liveBlogPosts,
            blogConfig: resolveEffectiveBlogConfigApi(
              [rawInitialBlogConfig],
              liveBlogPosts.length
            ),
          };
        } else {
          const safeInitialPosts = Array.isArray(hydratedSite.blogPosts)
            ? hydratedSite.blogPosts.filter((p: any) => p && isPublishedStatus(p.status))
            : [];
          const rpcItems = Array.isArray(hydratedSite.servicesOrProducts)
            ? hydratedSite.servicesOrProducts.filter((it: any) => it && it.isVisible !== false)
            : [];
          const rpcCats = Array.isArray(hydratedSite.productCategories)
            ? hydratedSite.productCategories.filter((c: any) => {
                if (!c || c.isActive === false) return false;
                return rpcItems.some(
                  (it: any) =>
                    (Array.isArray(it.categoryIds) && it.categoryIds.includes(c.id)) ||
                    (it.categoryId && it.categoryId === c.id) ||
                    (Array.isArray(it.categorySlugs) && it.categorySlugs.includes(c.slug)) ||
                    (it.categorySlug && String(it.categorySlug).toLowerCase() === String(c.slug || '').toLowerCase()) ||
                    (!(Array.isArray(it.categoryIds) && it.categoryIds.length === 0 && !it.categoryId) &&
                      it.category &&
                      String(it.category)
                        .split(',')
                        .some((t: string) => t.trim().toLowerCase() === String(c.name || '').trim().toLowerCase()))
                );
              })
            : [];
          hydratedSite = {
            ...hydratedSite,
            productCategories: rpcCats,
            blogPosts: safeInitialPosts,
          };
        }

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store, no-cache, max-age=0, must-revalidate');
        res.end(
          JSON.stringify({
            found: true,
            subdomain,
            site: hydratedSite,
            ...(blogWarning ? { warning: blogWarning } : {}),
          })
        );
        return;
      }
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.end(JSON.stringify({ found: false, subdomain, message: 'Website not found or is currently not published.' }));
      return;
    }

    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
    res.end(JSON.stringify({ found: false, error: 'Unable to resolve storefront at this time.' }));
  } catch (err: any) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
    res.end(JSON.stringify({ found: false, error: 'Server error resolving tenant storefront.' }));
  }
}
