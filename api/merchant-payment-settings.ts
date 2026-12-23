import type { IncomingMessage, ServerResponse } from 'http';

interface RequestWithQuery extends IncomingMessage {
  query?: Record<string, string>;
  body?: unknown;
  url?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_PROVIDERS = new Set(['bkash', 'nagad', 'rocket', 'bank_transfer', 'cod', 'sslcommerz']);
const FORBIDDEN_SECRET_KEY_SET = new Set([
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
const MERCHANT_PAYMENT_RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();

export function resetMerchantPaymentRateLimitsForTests(): void {
  MERCHANT_PAYMENT_RATE_BUCKETS.clear();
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

async function consumeMerchantPaymentRateBucket(
  bucketKey: string,
  maxReq: number,
  windowSec = 60
): Promise<{ allowed: boolean; retryAfterSec: number }> {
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
    } catch {
      // Fallback to bounded per-instance bucket
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (MERCHANT_PAYMENT_RATE_BUCKETS.size >= 5000) {
    for (const [k, v] of MERCHANT_PAYMENT_RATE_BUCKETS.entries()) {
      if (v.resetAt <= now) MERCHANT_PAYMENT_RATE_BUCKETS.delete(k);
    }
    if (MERCHANT_PAYMENT_RATE_BUCKETS.size >= 5000) {
      const oldestKey = MERCHANT_PAYMENT_RATE_BUCKETS.keys().next().value;
      if (oldestKey) MERCHANT_PAYMENT_RATE_BUCKETS.delete(oldestKey);
    }
  }
  const existing = MERCHANT_PAYMENT_RATE_BUCKETS.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    MERCHANT_PAYMENT_RATE_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: windowSec };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= maxReq,
    retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

function sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>) {
  const isOk = payload.ok === true;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(
    JSON.stringify({
      ...payload,
      ok: isOk,
      success: isOk,
    })
  );
}

function getSupabaseServerEnv() {
  const supabaseUrl = (
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const supabaseAnonKey = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { supabaseUrl, supabaseAnonKey, serviceRoleKey };
}

async function readJsonBody(req: RequestWithBody): Promise<Record<string, any> | null> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Array.isArray(req.body) ? null : (req.body as Record<string, any>);
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    req.on('data', (chunk: Buffer | string) => {
      if (done) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > 65536) {
        done = true;
        resolve(null);
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) {
          resolve({});
          return;
        }
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null);
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => {
      if (!done) {
        done = true;
        resolve(null);
      }
    });
  });
}

type RequestWithBody = RequestWithQuery;

function sanitizePaymentMethodPublic(raw: any, index: number): Record<string, any> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const provider = String(raw.provider || '').trim().toLowerCase();
  if (!ALLOWED_PROVIDERS.has(provider)) return null;

  const cleaned: Record<string, any> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (FORBIDDEN_SECRET_KEY_SET.has(key.toLowerCase())) continue;
    cleaned[key] = val;
  }

  const mode =
    provider === 'cod' || provider === 'bank_transfer'
      ? 'manual'
      : provider === 'sslcommerz'
      ? 'api'
      : raw.mode === 'api'
      ? 'api'
      : 'manual';

  const defaultLabelMap: Record<string, string> = {
    bkash: 'bKash',
    nagad: 'Nagad',
    rocket: 'Rocket',
    bank_transfer: 'Bank Transfer',
    cod: 'Cash on Delivery (COD)',
    sslcommerz: 'SSLCommerz',
  };

  const receivingNum = String(cleaned.receivingNumber || cleaned.accountNumber || '')
    .trim()
    .slice(0, 80);
  const wType = String(cleaned.walletType || cleaned.accountType || '').trim().toLowerCase();
  const normalizedWalletType =
    wType === 'agent' || wType === 'merchant' || wType === 'personal' ? wType : 'personal';
  const requiresTransactionId =
    provider === 'cod'
      ? false
      : mode === 'manual'
      ? cleaned.requiresTransactionId !== false
      : false;

  return {
    id: String(raw.id || `pm-${provider}-${index + 1}`).trim().slice(0, 80),
    provider,
    label: String(raw.label || defaultLabelMap[provider] || provider).trim().slice(0, 80),
    mode,
    enabled: mode === 'api' ? false : raw.enabled === true,
    ...(receivingNum ? { receivingNumber: receivingNum } : {}),
    ...(mode === 'manual' && (provider === 'bkash' || provider === 'nagad' || provider === 'rocket')
      ? { walletType: normalizedWalletType }
      : {}),
    ...(typeof cleaned.accountName === 'string' && cleaned.accountName.trim()
      ? { accountName: cleaned.accountName.trim().slice(0, 100) }
      : {}),
    ...(typeof cleaned.bankName === 'string' && cleaned.bankName.trim()
      ? { bankName: cleaned.bankName.trim().slice(0, 100) }
      : {}),
    ...(typeof cleaned.branchName === 'string' && cleaned.branchName.trim()
      ? { branchName: cleaned.branchName.trim().slice(0, 100) }
      : {}),
    ...(typeof cleaned.routingNumber === 'string' && cleaned.routingNumber.trim()
      ? { routingNumber: cleaned.routingNumber.trim().slice(0, 60) }
      : {}),
    ...(typeof cleaned.instructions === 'string' && cleaned.instructions.trim()
      ? { instructions: cleaned.instructions.trim().slice(0, 500) }
      : {}),
    requiresTransactionId,
    ...(mode === 'api'
      ? {
          apiConfigured: false,
          apiProviderVerified: false,
          ...(typeof cleaned.apiMerchantAccount === 'string' && cleaned.apiMerchantAccount.trim()
            ? { apiMerchantAccount: cleaned.apiMerchantAccount.trim().slice(0, 64) }
            : {}),
          ...(cleaned.apiEnvironment === 'live' ? { apiEnvironment: 'live' } : { apiEnvironment: 'sandbox' }),
        }
      : {}),
    ...(typeof cleaned.sortOrder === 'number' && Number.isFinite(cleaned.sortOrder)
      ? { sortOrder: cleaned.sortOrder }
      : { sortOrder: index }),
    apiIntegrationLive: false,
  };
}

function sanitizeDeliverySettings(raw: any): Record<string, any> {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const toNonNegNumber = (v: unknown, fallback: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.round(n * 100) / 100;
  };
  const extraZones = Array.isArray(src.extraZones)
    ? src.extraZones
        .filter((z: any) => z && typeof z === 'object' && String(z.label || '').trim())
        .slice(0, 20)
        .map((z: any, i: number) => {
          const label = String(z.label).trim().slice(0, 80);
          const rawKey = String(z.key || label)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '');
          const feeVal = toNonNegNumber(z.fee ?? z.charge, 0);
          const matchCities = Array.isArray(z.matchCities)
            ? z.matchCities.map((c: unknown) => String(c || '').trim().toLowerCase()).filter(Boolean)
            : [];
          return {
            id: String(z.id || `zone-${i + 1}`).trim().slice(0, 64),
            key: rawKey || `zone_${i + 1}`,
            label,
            fee: feeVal,
            charge: feeVal,
            enabled: z.enabled !== false,
            ...(matchCities.length > 0 ? { matchCities } : {}),
          };
        })
    : [];

  return {
    enabled: src.enabled !== false,
    insideCityLabel: String(src.insideCityLabel || 'Inside Dhaka').trim().slice(0, 60) || 'Inside Dhaka',
    insideCityCharge: toNonNegNumber(src.insideCityCharge, 60),
    outsideCityLabel: String(src.outsideCityLabel || 'Outside Dhaka').trim().slice(0, 60) || 'Outside Dhaka',
    outsideCityCharge: toNonNegNumber(src.outsideCityCharge, 120),
    storePickupEnabled: src.storePickupEnabled === true,
    storePickupLabel: String(src.storePickupLabel || 'Store Pickup').trim().slice(0, 60) || 'Store Pickup',
    freeDeliveryThreshold: toNonNegNumber(src.freeDeliveryThreshold, 0),
    ...(typeof src.deliveryInstructions === 'string' && src.deliveryInstructions.trim()
      ? { deliveryInstructions: src.deliveryInstructions.trim().slice(0, 400) }
      : {}),
    ...(extraZones.length > 0 ? { extraZones } : {}),
  };
}

function sanitizeCheckoutSettingsForStorage(raw: any): Record<string, any> {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const seenIds = new Set<string>();
  const methods: Record<string, any>[] = [];
  if (Array.isArray(src.paymentMethods)) {
    for (let i = 0; i < src.paymentMethods.length; i += 1) {
      const m = sanitizePaymentMethodPublic(src.paymentMethods[i], i);
      if (m && !seenIds.has(m.id)) {
        seenIds.add(m.id);
        methods.push(m);
      }
    }
  }
  return {
    configured: src.configured !== false,
    paymentMethods: methods,
    deliverySettings: sanitizeDeliverySettings(src.deliverySettings),
    updatedAt: new Date().toISOString(),
  };
}

function pickPreferNewerCheckoutSettings(
  tableSettings?: Record<string, any>,
  configSettings?: Record<string, any>
): Record<string, any> {
  if (tableSettings && !configSettings) return tableSettings;
  if (!tableSettings && configSettings) return configSettings;
  if (!tableSettings && !configSettings) {
    return sanitizeCheckoutSettingsForStorage({ paymentMethods: [], deliverySettings: {} });
  }
  const tableTs = Date.parse(String(tableSettings!.updatedAt || ''));
  const configTs = Date.parse(String(configSettings!.updatedAt || ''));
  if (Number.isFinite(configTs) && Number.isFinite(tableTs)) {
    return configTs > tableTs ? configSettings! : tableSettings!;
  }
  const tableCount = Array.isArray(tableSettings!.paymentMethods) ? tableSettings!.paymentMethods.length : 0;
  const configCount = Array.isArray(configSettings!.paymentMethods) ? configSettings!.paymentMethods.length : 0;
  if (tableCount === 0 && configCount > 0) {
    return configSettings!;
  }
  return tableSettings!;
}

function hasRequestedActiveApiGateway(rawCheckoutSettings: any): boolean {
  if (!rawCheckoutSettings || typeof rawCheckoutSettings !== 'object') return false;
  const rawMethods = Array.isArray(rawCheckoutSettings.paymentMethods)
    ? rawCheckoutSettings.paymentMethods
    : [];
  return rawMethods.some((m: any) => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
    const provider = String(m.provider || '').trim().toLowerCase();
    const mode =
      provider === 'sslcommerz'
        ? 'api'
        : provider === 'cod' || provider === 'bank_transfer'
        ? 'manual'
        : m.mode === 'api'
        ? 'api'
        : 'manual';
    if (mode !== 'api') return false;
    return m.enabled === true || m.apiConfigured === true;
  });
}

const PAYMENT_READ_ROLES = new Set(['owner', 'admin', 'manager', 'staff']);
const PAYMENT_MANAGE_ROLES = new Set(['owner', 'admin', 'manager']);

async function authorizeMerchantWebsiteAccess(params: {
  supabaseUrl: string;
  dbHeaders: Record<string, string>;
  websiteId: string;
  authUserId: string;
  requiredAccess: 'read' | 'write';
}): Promise<{
  allowed: boolean;
  statusCode: number;
  error?: string;
  siteRow?: Record<string, any>;
}> {
  const { supabaseUrl, dbHeaders, websiteId, authUserId, requiredAccess } = params;
  const siteResp = await fetch(
    `${supabaseUrl}/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(websiteId)}&select=id,user_id,store_id,config&limit=1`,
    { method: 'GET', headers: dbHeaders }
  );
  if (!siteResp.ok) {
    return { allowed: false, statusCode: 502, error: 'Failed to load website ownership record.' };
  }
  const siteRows = (await siteResp.json()) as any[];
  const siteRow = Array.isArray(siteRows) ? siteRows[0] : null;
  if (!siteRow || !siteRow.id) {
    return { allowed: false, statusCode: 404, error: 'Website not found.' };
  }

  const siteUserId = String(siteRow.user_id || '').trim();
  if (siteUserId && siteUserId === authUserId) {
    return { allowed: true, statusCode: 200, siteRow };
  }

  const siteStoreId = String(siteRow.store_id || '').trim();
  if (UUID_REGEX.test(siteStoreId)) {
    const storeResp = await fetch(
      `${supabaseUrl}/rest/v1/stores?id=eq.${encodeURIComponent(siteStoreId)}&select=id,owner_id&limit=1`,
      { method: 'GET', headers: dbHeaders }
    );
    if (!storeResp.ok) {
      return { allowed: false, statusCode: 502, error: 'Failed to verify store ownership.' };
    }
    const storeRows = (await storeResp.json()) as any[];
    if (
      Array.isArray(storeRows) &&
      storeRows[0] &&
      String(storeRows[0].owner_id || '').trim() === authUserId
    ) {
      return { allowed: true, statusCode: 200, siteRow };
    }

    const memberResp = await fetch(
      `${supabaseUrl}/rest/v1/store_members?store_id=eq.${encodeURIComponent(siteStoreId)}&user_id=eq.${encodeURIComponent(authUserId)}&status=eq.active&select=id,role,status&limit=1`,
      { method: 'GET', headers: dbHeaders }
    );
    if (!memberResp.ok) {
      return { allowed: false, statusCode: 502, error: 'Failed to verify store member permissions.' };
    }
    const memRows = (await memberResp.json()) as any[];
    const memRow = Array.isArray(memRows) && memRows.length > 0 ? memRows[0] : null;
    if (memRow) {
      const hasExplicitStatus = Object.prototype.hasOwnProperty.call(memRow, 'status');
      const memberStatus = String(memRow.status || '').trim().toLowerCase();
      if (hasExplicitStatus && memberStatus !== 'active') {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Unauthorized: Inactive store members cannot access payment settings.',
        };
      }
      const memberRole = String(memRow.role || '').trim().toLowerCase();
      if (requiredAccess === 'read' && PAYMENT_READ_ROLES.has(memberRole)) {
        return { allowed: true, statusCode: 200, siteRow };
      }
      if (requiredAccess === 'write' && PAYMENT_MANAGE_ROLES.has(memberRole)) {
        return { allowed: true, statusCode: 200, siteRow };
      }
      if (PAYMENT_READ_ROLES.has(memberRole)) {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Forbidden: Only store owners and managers can modify payment or delivery settings.',
        };
      }
    }
  }

  return {
    allowed: false,
    statusCode: 403,
    error: 'Unauthorized: You do not have permission to manage payment or delivery settings for this website.',
  };
}

export default async function handler(req: RequestWithQuery, res: ServerResponse) {
  try {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (method !== 'GET' && method !== 'POST' && method !== 'PUT') {
      res.setHeader('Allow', 'GET, POST, PUT, OPTIONS');
      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
      return;
    }

    const clientIp = getClientIp(req);
    const preAuthHeader = String(req.headers.authorization || '').trim();
    const hasBearerShape =
      preAuthHeader.toLowerCase().startsWith('bearer ') && preAuthHeader.slice(7).trim().length >= 20;
    const preAuthRl = await consumeMerchantPaymentRateBucket(
      hasBearerShape ? `rl:merchant-payment:ip:${clientIp}` : `rl:merchant-payment:unauth:${clientIp}`,
      hasBearerShape ? 120 : 25,
      60
    );
    if (!preAuthRl.allowed) {
      res.setHeader('Retry-After', String(preAuthRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: preAuthRl.retryAfterSec,
        error: `Too many payment settings requests. Please wait ${preAuthRl.retryAfterSec}s.`,
      });
      return;
    }

    const { supabaseUrl, supabaseAnonKey, serviceRoleKey } = getSupabaseServerEnv();
    if (!supabaseUrl.startsWith('https://') || !supabaseAnonKey) {
      sendJson(res, 503, { ok: false, error: 'Backend configuration is incomplete.' });
      return;
    }

    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      sendJson(res, 401, { ok: false, error: 'Authentication required.' });
      return;
    }
    const bearerToken = authHeader.slice(7).trim();
    const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${bearerToken}`,
      },
    });
    if (!userResp.ok) {
      sendJson(res, 401, { ok: false, error: 'Your session has expired. Please sign in again.' });
      return;
    }
    const authUser = (await userResp.json()) as { id?: string; email?: string };
    const authUserId = String(authUser?.id || '').trim();
    if (!UUID_REGEX.test(authUserId)) {
      sendJson(res, 401, { ok: false, error: 'Invalid authenticated session.' });
      return;
    }

    const opBucket = method === 'GET' ? 'read' : 'write';
    const userRl = await consumeMerchantPaymentRateBucket(
      `rl:merchant-payment:user:${authUserId}:${opBucket}`,
      opBucket === 'read' ? 60 : 25,
      60
    );
    if (!userRl.allowed) {
      res.setHeader('Retry-After', String(userRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: userRl.retryAfterSec,
        error: `Too many payment settings ${opBucket} requests. Please wait ${userRl.retryAfterSec}s.`,
      });
      return;
    }

    const dbHeaders: Record<string, string> = serviceRoleKey
      ? {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          'Content-Type': 'application/json',
        }
      : {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': 'application/json',
        };

    if (method === 'GET') {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const websiteId = String(parsedUrl.searchParams.get('websiteId') || '').trim();
      if (!UUID_REGEX.test(websiteId)) {
        sendJson(res, 400, { ok: false, error: 'Valid websiteId query parameter is required.' });
        return;
      }

      const authCheck = await authorizeMerchantWebsiteAccess({
        supabaseUrl,
        dbHeaders,
        websiteId,
        authUserId,
        requiredAccess: 'read',
      });
      if (!authCheck.allowed || !authCheck.siteRow) {
        sendJson(res, authCheck.statusCode, { ok: false, error: authCheck.error || 'Unauthorized' });
        return;
      }

      const siteCfg =
        authCheck.siteRow.config && typeof authCheck.siteRow.config === 'object'
          ? (authCheck.siteRow.config as Record<string, any>)
          : {};
      const rawConfigCheckout =
        siteCfg.checkoutSettings || siteCfg.socialLinks?.__storefrontMeta?.checkoutSettings;
      const configCheckoutSettings = rawConfigCheckout
        ? sanitizeCheckoutSettingsForStorage(rawConfigCheckout)
        : undefined;
      if (configCheckoutSettings && rawConfigCheckout?.updatedAt) {
        configCheckoutSettings.updatedAt = String(rawConfigCheckout.updatedAt);
      }
      let tableCheckoutSettings: Record<string, any> | undefined;

      try {
        const tableResp = await fetch(
          `${supabaseUrl}/rest/v1/merchant_checkout_settings?website_id=eq.${encodeURIComponent(websiteId)}&select=website_id,payment_methods,delivery_settings,updated_at&limit=1`,
          { method: 'GET', headers: dbHeaders }
        );
        if (tableResp.ok) {
          const rows = (await tableResp.json()) as any[];
          if (Array.isArray(rows) && rows[0]) {
            tableCheckoutSettings = sanitizeCheckoutSettingsForStorage({
              paymentMethods: rows[0].payment_methods,
              deliverySettings: rows[0].delivery_settings,
            });
            if (rows[0].updated_at) {
              tableCheckoutSettings.updatedAt = String(rows[0].updated_at);
            }
          }
        }
      } catch {
        // Optional additive table fallback to config.checkoutSettings
      }
      const resolvedSettings = pickPreferNewerCheckoutSettings(
        tableCheckoutSettings,
        configCheckoutSettings
      );

      const apiSecretStatuses: Record<string, any> = {};

      sendJson(res, 200, {
        ok: true,
        apiIntegrationLive: false,
        apiGatewaySavingEnabled: false,
        checkoutSettings: resolvedSettings,
        apiSecretStatuses,
      });
      return;
    }

    // POST / PUT
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON request body.' });
      return;
    }

    const websiteId = String(body.websiteId || '').trim();
    if (!UUID_REGEX.test(websiteId)) {
      sendJson(res, 400, { ok: false, error: 'Valid websiteId is required.' });
      return;
    }

    const authCheck = await authorizeMerchantWebsiteAccess({
      supabaseUrl,
      dbHeaders,
      websiteId,
      authUserId,
      requiredAccess: 'write',
    });
    if (!authCheck.allowed || !authCheck.siteRow) {
      sendJson(res, authCheck.statusCode, { ok: false, error: authCheck.error || 'Unauthorized' });
      return;
    }

    // Fail closed: Do NOT persist gateway secrets in plaintext into *_encrypted columns.
    const apiSecretStatuses: Record<string, any> = {};
    const gatewaySecretsRaw: Record<string, any> = {};
    if (Array.isArray(body.gatewaySecrets)) {
      for (const item of body.gatewaySecrets) {
        if (item && typeof item === 'object' && item.provider) {
          gatewaySecretsRaw[String(item.provider).trim().toLowerCase()] = item;
        }
      }
    } else if (body.gatewaySecrets && typeof body.gatewaySecrets === 'object') {
      Object.assign(gatewaySecretsRaw, body.gatewaySecrets);
    }
    const secretProviderKeys = Object.keys(gatewaySecretsRaw).filter((p) => {
      const entry = gatewaySecretsRaw[p];
      if (!entry || typeof entry !== 'object') return false;
      return Boolean(
        String(entry.appKey || '').trim() ||
          String(entry.appSecret || '').trim() ||
          String(entry.username || '').trim() ||
          String(entry.password || '').trim() ||
          String(entry.storeId || '').trim() ||
          String(entry.storePassword || '').trim() ||
          String(entry.merchantAccount || '').trim()
      );
    });

    if (secretProviderKeys.length > 0) {
      sendJson(res, 501, {
        ok: false,
        code: 'GATEWAY_CREDENTIAL_STORAGE_DISABLED',
        error:
          'Automated payment gateway credential storage is currently disabled until encrypted server-side key management and live webhook verification are enabled. Please configure Personal / Manual payment methods or Cash on Delivery.',
        apiIntegrationLive: false,
        apiGatewaySavingEnabled: false,
      });
      return;
    }

    if (hasRequestedActiveApiGateway(body.checkoutSettings)) {
      sendJson(res, 422, {
        ok: false,
        code: 'API_GATEWAY_CHECKOUT_DISABLED',
        error:
          'Automated payment gateways (bKash/Nagad/Rocket Merchant API and SSLCommerz) cannot be enabled yet. Please use Personal / Manual payment methods or Cash on Delivery.',
        apiIntegrationLive: false,
        apiGatewaySavingEnabled: false,
      });
      return;
    }

    const sanitizedSettings = sanitizeCheckoutSettingsForStorage(body.checkoutSettings);

    // Persist public-safe settings in merchant_checkout_settings if table exists
    try {
      const storeIdValue = UUID_REGEX.test(String(authCheck.siteRow.store_id || '').trim())
        ? String(authCheck.siteRow.store_id).trim()
        : null;
      const csUpsertResp = await fetch(
        `${supabaseUrl}/rest/v1/merchant_checkout_settings?on_conflict=website_id`,
        {
          method: 'POST',
          headers: {
            ...dbHeaders,
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify({
            website_id: websiteId,
            store_id: storeIdValue,
            payment_methods: sanitizedSettings.paymentMethods,
            delivery_settings: sanitizedSettings.deliverySettings,
            updated_by: authUserId,
            updated_at: sanitizedSettings.updatedAt,
          }),
        }
      );
      if (!csUpsertResp.ok) {
        console.warn(
          '[merchant-payment-settings] merchant_checkout_settings upsert returned HTTP',
          csUpsertResp.status
        );
      }
    } catch {
      // Optional table fallback below updates subscribed_websites.config
    }

    // Always sync public-safe checkoutSettings into subscribed_websites.config + __storefrontMeta
    const existingConfig =
      authCheck.siteRow.config && typeof authCheck.siteRow.config === 'object'
        ? { ...(authCheck.siteRow.config as Record<string, any>) }
        : {};
    const existingSocials =
      existingConfig.socialLinks &&
      typeof existingConfig.socialLinks === 'object' &&
      !Array.isArray(existingConfig.socialLinks)
        ? { ...(existingConfig.socialLinks as Record<string, any>) }
        : {};
    const existingMeta =
      existingSocials.__storefrontMeta &&
      typeof existingSocials.__storefrontMeta === 'object' &&
      !Array.isArray(existingSocials.__storefrontMeta)
        ? { ...(existingSocials.__storefrontMeta as Record<string, any>) }
        : {};

    const nextConfig: Record<string, any> = {
      ...existingConfig,
      checkoutSettings: sanitizedSettings,
      socialLinks: {
        ...existingSocials,
        __storefrontMeta: {
          ...existingMeta,
          checkoutSettings: sanitizedSettings,
        },
      },
    };

    const patchResp = await fetch(
      `${supabaseUrl}/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(websiteId)}`,
      {
        method: 'PATCH',
        headers: {
          ...dbHeaders,
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ config: nextConfig }),
      }
    );

    if (!patchResp.ok) {
      const errText = await patchResp.text().catch(() => '');
      console.error('[merchant-payment-settings] Failed to persist checkout settings:', patchResp.status, errText.slice(0, 300));
      sendJson(res, 502, {
        ok: false,
        error: 'Failed to persist checkout settings to website configuration.',
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      apiIntegrationLive: false,
      apiGatewaySavingEnabled: false,
      checkoutSettings: sanitizedSettings,
      apiSecretStatuses,
    });
  } catch (err: unknown) {
    console.error('[merchant-payment-settings] Unexpected error:', err instanceof Error ? err.message : String(err));
    sendJson(res, 500, {
      ok: false,
      error: 'Unexpected server error managing payment settings.',
    });
  }
}
