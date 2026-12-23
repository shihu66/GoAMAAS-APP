import type { IncomingMessage, ServerResponse } from 'http';

interface RequestWithBody extends IncomingMessage {
  body?: unknown;
  url?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RESERVED_SUBDOMAINS = new Set([
  'admin', 'amaas', 'api', 'app', 'assets', 'auth', 'billing', 'blog', 'bot', 'bots',
  'cdn', 'dashboard', 'demo', 'dev', 'development', 'dns', 'docs', 'email', 'files', 'ftp',
  'goamaas', 'help', 'imap', 'login', 'mail', 'media', 'ns1', 'ns2', 'oauth', 'official',
  'pay', 'payment', 'payments', 'pop', 'portal', 'preview', 'prod', 'production', 'register', 'root',
  'shop', 'smtp', 'ssh', 'stage', 'staging', 'static', 'status', 'store', 'support', 'test',
  'testing', 'webhook', 'webhooks', 'www',
]);

function sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>) {
  const isOk = payload.ok === true || payload.success === true;
  const normalized: Record<string, unknown> = {
    ...payload,
    ok: isOk,
    success: isOk,
  };
  if (!isOk && normalized.error && !normalized.message) {
    normalized.message = normalized.error;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
  res.end(JSON.stringify(normalized));
}

async function extractSafeDbDiag(resp: Response): Promise<{
  httpStatus: number;
  dbErrorCode: string | null;
  dbMessage: string | null;
}> {
  let dbErrorCode: string | null = null;
  let dbMessage: string | null = null;
  try {
    const raw = await resp.text();
    if (raw) {
      const parsed = JSON.parse(raw) as { code?: unknown; message?: unknown };
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.code === 'string' && parsed.code.trim()) {
          dbErrorCode = parsed.code.trim().slice(0, 64);
        }
        if (typeof parsed.message === 'string' && parsed.message.trim()) {
          dbMessage = parsed.message.trim().slice(0, 180);
        }
      }
    }
  } catch {
    // Ignore non-JSON payloads
  }
  return {
    httpStatus: resp.status,
    dbErrorCode,
    dbMessage,
  };
}

function isAllowedPortalOrigin(originRaw: string): boolean {
  const origin = String(originRaw || '').trim();
  if (!origin) return false;
  if (origin === 'https://amaas.xyz' || origin === 'https://www.amaas.xyz' || origin === 'https://app.amaas.xyz') {
    return true;
  }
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
        !RESERVED_SUBDOMAINS.has(sub) &&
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
    if (!isProd && parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost'))) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

const PORTAL_RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();

export function resetCustomerPortalRateLimitsForTests(): void {
  PORTAL_RATE_BUCKETS.clear();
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

async function consumePortalRateBucket(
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
    } catch {} finally {
      if (timer) clearTimeout(timer);
    }
  }

  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (PORTAL_RATE_BUCKETS.size >= 5000) {
    for (const [k, v] of PORTAL_RATE_BUCKETS.entries()) {
      if (v.resetAt <= now) PORTAL_RATE_BUCKETS.delete(k);
    }
    if (PORTAL_RATE_BUCKETS.size >= 5000) {
      const oldestKey = PORTAL_RATE_BUCKETS.keys().next().value;
      if (oldestKey) PORTAL_RATE_BUCKETS.delete(oldestKey);
    }
  }
  const existing = PORTAL_RATE_BUCKETS.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    PORTAL_RATE_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: windowSec };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= maxReq,
    retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

function getActionRateLimitConfig(action: string): { bucket: string; maxReq: number } {
  switch (action) {
    case 'orders':
      return { bucket: 'orders', maxReq: 30 };
    case 'order':
      return { bucket: 'order', maxReq: 40 };
    case 'profile':
      return { bucket: 'profile', maxReq: 30 };
    case 'cart':
      return { bucket: 'cart', maxReq: 45 };
    default:
      return { bucket: 'other', maxReq: 20 };
  }
}

type ReadBodyResult =
  | { kind: 'ok'; body: Record<string, any> }
  | { kind: 'unsupported_media_type' }
  | { kind: 'too_large' }
  | { kind: 'invalid_json' };

async function readJsonBody(req: RequestWithBody): Promise<ReadBodyResult> {
  const rawCt = String(req.headers['content-type'] || '').trim().toLowerCase();
  if (rawCt && !rawCt.includes('application/json') && !rawCt.includes('+json')) {
    return { kind: 'unsupported_media_type' };
  }
  const rawContentLen = Number(req.headers['content-length']);
  if (Number.isFinite(rawContentLen) && rawContentLen > 65536) {
    return { kind: 'too_large' };
  }

  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (Array.isArray(req.body)) return { kind: 'invalid_json' };
    return { kind: 'ok', body: req.body as Record<string, any> };
  }
  if (typeof req.body === 'string') {
    if (req.body.length > 65536) return { kind: 'too_large' };
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? { kind: 'ok', body: parsed }
        : { kind: 'invalid_json' };
    } catch {
      return { kind: 'invalid_json' };
    }
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > 65536) {
        settled = true;
        try {
          req.destroy();
        } catch {}
        resolve({ kind: 'too_large' });
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!rawCt) {
        resolve({ kind: 'unsupported_media_type' });
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) {
          resolve({ kind: 'ok', body: {} });
          return;
        }
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { kind: 'ok', body: parsed } : { kind: 'invalid_json' });
      } catch {
        resolve({ kind: 'invalid_json' });
      }
    });
    req.on('error', () => {
      if (settled) return;
      settled = true;
      resolve({ kind: 'invalid_json' });
    });
  });
}

function isValidSubdomain(subdomain: string): boolean {
  return (
    Boolean(subdomain) &&
    subdomain.length >= 3 &&
    subdomain.length <= 30 &&
    !subdomain.includes('.') &&
    !subdomain.startsWith('xn--') &&
    !RESERVED_SUBDOMAINS.has(subdomain) &&
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(subdomain)
  );
}

function parseNumPrice(item: any): number {
  if (typeof item?.discountPrice === 'number' && Number.isFinite(item.discountPrice) && item.discountPrice >= 0) {
    return item.discountPrice;
  }
  if (typeof item?.priceNumeric === 'number' && Number.isFinite(item.priceNumeric) && item.priceNumeric >= 0) {
    return item.priceNumeric;
  }
  const cleaned = Number(String(item?.price || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(cleaned) && cleaned >= 0 ? cleaned : 0;
}

function buildPhoneVariants(rawPhone: string): string[] {
  const cleaned = String(rawPhone || '').replace(/[^+0-9]/g, '').trim();
  if (!cleaned) return [];
  const digitsOnly = cleaned.replace(/^\+/, '');
  if (digitsOnly.length < 6) return [];
  const variants = new Set<string>([cleaned]);
  if (/^8801[3-9]\d{8}$/.test(digitsOnly)) {
    variants.add(`0${digitsOnly.slice(3)}`);
    variants.add(digitsOnly);
    variants.add(`+${digitsOnly}`);
  } else if (/^01[3-9]\d{8}$/.test(digitsOnly)) {
    variants.add(digitsOnly);
    variants.add(`88${digitsOnly}`);
    variants.add(`+88${digitsOnly}`);
  }
  return Array.from(variants);
}

/**
 * Connects a verified Google-authenticated customer to the current merchant's public.customers
 * CRM directory strictly scoped by store_id, preventing duplicate customer rows and never
 * overwriting valid order phone numbers or historical totals.
 */
async function syncAuthenticatedCustomerToStoreDirectory(params: {
  supabaseUrl: string;
  adminHeaders: Record<string, string>;
  storeId: string;
  subdomain: string;
  verifiedEmail: string;
  fullName: string;
  phone?: string;
  shippingAddress?: string;
  city?: string;
  preferProfileOverwrite?: boolean;
}): Promise<void> {
  try {
    const cleanEmail = String(params.verifiedEmail || '').trim().toLowerCase();
    const rawPhone = String(params.phone || '').replace(/[\s()-]+/g, '').trim().slice(0, 30);
    const cleanPhone =
      rawPhone && rawPhone.toLowerCase() !== 'not provided' ? rawPhone : '';
    if (!cleanEmail && !cleanPhone) return;

    const cleanName =
      String(params.fullName || '').trim().slice(0, 120) ||
      (cleanEmail ? cleanEmail.split('@')[0] : 'Customer');
    const cleanAddress = String(params.shippingAddress || '').trim().slice(0, 400);
    const cleanCity = String(params.city || '').trim().slice(0, 80);

    let existingCust: any = null;
    if (cleanEmail) {
      const emailLookupResp = await fetch(
        `${params.supabaseUrl}/rest/v1/customers?store_id=eq.${encodeURIComponent(params.storeId)}&email=ilike.${encodeURIComponent(cleanEmail)}&order=created_at.asc&limit=1&select=*`,
        { method: 'GET', headers: params.adminHeaders }
      );
      if (emailLookupResp.ok) {
        const rows = (await emailLookupResp.json()) as any[];
        if (Array.isArray(rows) && rows.length > 0) {
          existingCust = rows[0];
        }
      }
    }

    if (!existingCust && cleanPhone) {
      const variants = buildPhoneVariants(cleanPhone);
      if (variants.length > 0) {
        const phoneOrClause = variants.map((p) => `phone.eq.${encodeURIComponent(p)}`).join(',');
        const phoneLookupResp = await fetch(
          `${params.supabaseUrl}/rest/v1/customers?store_id=eq.${encodeURIComponent(params.storeId)}&or=(${phoneOrClause})&order=created_at.asc&limit=1&select=*`,
          { method: 'GET', headers: params.adminHeaders }
        );
        if (phoneLookupResp.ok) {
          const rows = (await phoneLookupResp.json()) as any[];
          if (Array.isArray(rows) && rows.length > 0) {
            existingCust = rows[0];
          }
        }
      }
    }

    if (existingCust && existingCust.id) {
      const patchBody: Record<string, unknown> = {};
      const existingEmail = String(existingCust.email || '').trim().toLowerCase();
      if (cleanEmail && existingEmail !== cleanEmail) {
        patchBody.email = cleanEmail;
      }

      const existingName = String(existingCust.name || '').trim();
      if (
        cleanName &&
        (params.preferProfileOverwrite || !existingName || existingName === 'Customer') &&
        existingName !== cleanName
      ) {
        patchBody.name = cleanName;
      }

      const existingPhone = String(existingCust.phone || '').trim();
      const existingPhoneMissing =
        !existingPhone || existingPhone.toLowerCase() === 'not provided';
      if (
        cleanPhone &&
        (existingPhoneMissing || params.preferProfileOverwrite) &&
        existingPhone !== cleanPhone
      ) {
        patchBody.phone = cleanPhone;
      }

      const existingAddress = String(existingCust.address || '').trim();
      if (
        cleanAddress &&
        (params.preferProfileOverwrite || !existingAddress) &&
        existingAddress !== cleanAddress
      ) {
        patchBody.address = cleanAddress;
      }

      const existingCity = String(existingCust.city || '').trim();
      if (
        cleanCity &&
        (params.preferProfileOverwrite || !existingCity) &&
        existingCity !== cleanCity
      ) {
        patchBody.city = cleanCity;
      }

      if (Object.keys(patchBody).length > 0) {
        await fetch(
          `${params.supabaseUrl}/rest/v1/customers?id=eq.${encodeURIComponent(existingCust.id)}&store_id=eq.${encodeURIComponent(params.storeId)}`,
          {
            method: 'PATCH',
            headers: params.adminHeaders,
            body: JSON.stringify(patchBody),
          }
        );
      }
      return;
    }

    await fetch(`${params.supabaseUrl}/rest/v1/customers`, {
      method: 'POST',
      headers: params.adminHeaders,
      body: JSON.stringify({
        store_id: params.storeId,
        name: cleanName,
        phone: cleanPhone || 'Not provided',
        email: cleanEmail || null,
        address: cleanAddress,
        city: cleanCity,
        orders_count: 0,
        total_spent: 0,
        notes: `Signed in with Google via ${params.subdomain}.amaas.xyz`,
      }),
    });
  } catch {
    // Non-fatal store directory sync; never break customer portal operations
  }
}

function mapDbOrderToCustomerDto(
  row: any,
  fallbackBranding: Record<string, any>
): Record<string, any> {
  const items = Array.isArray(row.items) ? row.items : [];
  const firstMeta =
    items[0]?.orderMeta && typeof items[0].orderMeta === 'object' ? items[0].orderMeta : {};
  const subtotal = Number(row.subtotal) || 0;
  const deliveryFee = Number(row.delivery_charge) || 0;
  const total = Number(row.total) || 0;
  const discount =
    Number(firstMeta.discountTotal) ||
    Math.max(0, subtotal + deliveryFee - total);

  return {
    id: row.id,
    storeId: row.store_id,
    orderNumber: row.order_number,
    customerName: row.customer_name,
    customerEmail: row.customer_email || '',
    customerPhone: row.customer_phone,
    customerAuthUserId: firstMeta.customerAuthUserId || undefined,
    items,
    subtotal,
    total,
    deliveryFee,
    discount,
    status: row.status || 'pending',
    statusHistory: Array.isArray(firstMeta.statusHistory)
      ? firstMeta.statusHistory
      : [{ status: 'pending', at: row.created_at }],
    paymentStatus: row.payment_status || 'pending',
    paymentMethod: row.payment_method || 'Cash on Delivery (COD)',
    ...(row.payment_mode || firstMeta.paymentMode
      ? { paymentMode: row.payment_mode || firstMeta.paymentMode }
      : {}),
    ...(row.payment_reference || firstMeta.paymentReference
      ? { paymentReference: row.payment_reference || firstMeta.paymentReference }
      : {}),
    ...(row.payment_verification_status || firstMeta.paymentVerificationStatus
      ? { paymentVerificationStatus: row.payment_verification_status || firstMeta.paymentVerificationStatus }
      : {}),
    shippingAddress: row.address || '',
    city: row.city || '',
    deliveryArea: firstMeta.deliveryArea || undefined,
    deliveryMethod: firstMeta.deliveryMethod || undefined,
    deliveryInstructions: firstMeta.deliveryInstructions || undefined,
    notes: firstMeta.orderNotes || undefined,
    courierName: row.courier_name || undefined,
    trackingCode: row.tracking_code || undefined,
    source: row.source || undefined,
    websiteId: row.website_id || firstMeta.websiteId || undefined,
    websiteSubdomain: firstMeta.websiteSubdomain || firstMeta.subdomain || undefined,
    merchantBrandingSnapshot: firstMeta.merchantBrandingSnapshot || fallbackBranding,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export default async function handler(req: RequestWithBody, res: ServerResponse) {
  const originHeader = String(req.headers.origin || '').trim();
  const originAllowed = originHeader ? isAllowedPortalOrigin(originHeader) : false;
  if (originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Vary', 'Origin, Host, X-Forwarded-Host');

  if (req.method === 'OPTIONS') {
    if (originHeader && !originAllowed) {
      sendJson(res, 403, { ok: false, code: 'CORS_ORIGIN_FORBIDDEN', error: 'Origin not allowed.' });
      return;
    }
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'PATCH' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PATCH, PUT, OPTIONS');
    sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed.' });
    return;
  }

  const clientIp = getClientIp(req);
  const preAuthHeader = String(req.headers.authorization || '').trim();
  const hasBearerShape =
    preAuthHeader.toLowerCase().startsWith('bearer ') && preAuthHeader.slice(7).trim().length >= 20;

  if (!hasBearerShape) {
    const unauthRl = await consumePortalRateBucket(`rl:customer-portal:unauth:${clientIp}`, 30, 60);
    if (!unauthRl.allowed) {
      res.setHeader('Retry-After', String(unauthRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: unauthRl.retryAfterSec,
        error: 'Too many portal requests. Please wait a moment.',
      });
      return;
    }
  } else {
    // Broad pre-auth IP DoS shield protecting Supabase Auth verification without blocking NAT groups
    const ipRl = await consumePortalRateBucket(`rl:customer-portal:ip:${clientIp}`, 120, 60);
    if (!ipRl.allowed) {
      res.setHeader('Retry-After', String(ipRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRl.retryAfterSec,
        error: 'Too many portal requests. Please wait a moment.',
      });
      return;
    }
  }

  try {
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

    if (!supabaseUrl.startsWith('https://') || !supabaseAnonKey || !serviceRoleKey) {
      sendJson(res, 503, {
        ok: false,
        code: 'PORTAL_BACKEND_UNCONFIGURED',
        error: 'Customer portal backend requires Supabase server credentials.',
      });
      return;
    }

    // 1. Strict server-side JWT verification
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      sendJson(res, 401, {
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'Sign in with Google to access your customer portal.',
      });
      return;
    }
    const accessToken = authHeader.slice(7).trim();
    if (accessToken.length < 20) {
      sendJson(res, 401, { ok: false, code: 'INVALID_TOKEN', error: 'Invalid session token.' });
      return;
    }

    const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!userResp.ok) {
      sendJson(res, 401, {
        ok: false,
        code: 'SESSION_EXPIRED',
        error: 'Your sign-in session has expired. Please sign in again.',
      });
      return;
    }
    const verifiedAuthUser = (await userResp.json()) as {
      id?: string;
      email?: string;
      user_metadata?: Record<string, any>;
    };
    const verifiedUserId = String(verifiedAuthUser?.id || '').trim();
    if (!UUID_REGEX.test(verifiedUserId)) {
      sendJson(res, 401, { ok: false, code: 'INVALID_USER', error: 'Unable to verify customer identity.' });
      return;
    }

    // 2. Parse action & enforce per-customer, per-action rate limit
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const action = (parsedUrl.searchParams.get('action') || '').trim().toLowerCase();
    const actionLimit = getActionRateLimitConfig(action);
    const userRl = await consumePortalRateBucket(
      `rl:customer-portal:user:${verifiedUserId}:${actionLimit.bucket}`,
      actionLimit.maxReq,
      60
    );
    if (!userRl.allowed) {
      res.setHeader('Retry-After', String(userRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: userRl.retryAfterSec,
        error: 'Too many portal requests. Please wait a moment.',
      });
      return;
    }
    let body: Record<string, any> | null = null;
    if (req.method === 'PATCH' || req.method === 'PUT') {
      const bodyResult = await readJsonBody(req);
      if (bodyResult.kind === 'unsupported_media_type') {
        sendJson(res, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'Content-Type must be application/json.' });
        return;
      }
      if (bodyResult.kind === 'too_large') {
        sendJson(res, 413, { ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request payload too large.' });
        return;
      }
      if (bodyResult.kind === 'invalid_json') {
        sendJson(res, 400, { ok: false, code: 'INVALID_JSON', error: 'Invalid request body.' });
        return;
      }
      body = bodyResult.body;
    }

    const subdomain = String(parsedUrl.searchParams.get('subdomain') || body?.subdomain || '')
      .trim()
      .toLowerCase();
    if (!isValidSubdomain(subdomain)) {
      sendJson(res, 400, { ok: false, code: 'INVALID_SUBDOMAIN', error: 'Invalid storefront subdomain.' });
      return;
    }

    const adminHeaders: Record<string, string> = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    };

    // 3. Resolve live published storefront -> authoritative storeId
    const siteLookupResp = await fetch(
      `${supabaseUrl}/rest/v1/subscribed_websites?subdomain=ilike.${encodeURIComponent(subdomain)}&select=id,store_id,user_id,business_name,subdomain,full_domain,status,payment_status,deployment_status,current_period_end,config&limit=1`,
      { method: 'GET', headers: adminHeaders }
    );
    if (!siteLookupResp.ok) {
      const diag = await extractSafeDbDiag(siteLookupResp);
      console.error('[customer-portal] Storefront lookup failed:', {
        code: 'STOREFRONT_LOOKUP_FAILED',
        operation: 'subscribed_websites_lookup',
        websiteFound: false,
        storeFound: false,
        ...diag,
      });
      sendJson(res, 502, { ok: false, code: 'STOREFRONT_LOOKUP_FAILED', error: 'Unable to resolve storefront.' });
      return;
    }
    const siteRows = (await siteLookupResp.json()) as any[];
    const siteRow = Array.isArray(siteRows) ? siteRows[0] : null;
    if (!siteRow) {
      sendJson(res, 404, { ok: false, code: 'STOREFRONT_NOT_FOUND', error: 'Storefront not found.' });
      return;
    }

    const periodEndMs = siteRow.current_period_end ? Date.parse(String(siteRow.current_period_end)) : NaN;
    const isExpired =
      siteRow.status === 'grace_period' ||
      siteRow.status === 'past_due' ||
      (Number.isFinite(periodEndMs) && periodEndMs <= Date.now());
    if (
      isExpired ||
      siteRow.status !== 'active' ||
      siteRow.payment_status !== 'paid' ||
      siteRow.deployment_status !== 'live'
    ) {
      sendJson(res, 403, { ok: false, code: 'STOREFRONT_INACTIVE', error: 'This storefront is currently offline.' });
      return;
    }

    const websiteId = String(siteRow.id || '').trim();
    let storeId = String(siteRow.store_id || '').trim();
    const siteOwnerUserId = String(siteRow.user_id || '').trim();
    let storeRow: any = null;
    if (UUID_REGEX.test(storeId)) {
      const storeResp = await fetch(
        `${supabaseUrl}/rest/v1/stores?id=eq.${encodeURIComponent(storeId)}&select=id,owner_id,name,phone,address&limit=1`,
        { method: 'GET', headers: adminHeaders }
      );
      if (!storeResp.ok) {
        const diag = await extractSafeDbDiag(storeResp);
        console.error('[customer-portal] Store verification lookup failed:', {
          code: 'STORE_LOOKUP_FAILED',
          operation: 'stores_lookup_by_id',
          websiteFound: true,
          storeFound: false,
          websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
          candidateStoreId: storeId,
          ...diag,
        });
        sendJson(res, 502, { ok: false, code: 'STORE_LOOKUP_FAILED', error: 'Unable to verify merchant store linkage.' });
        return;
      }
      const sRows = (await storeResp.json()) as any[];
      storeRow = Array.isArray(sRows) ? sRows[0] : null;
      if (!storeRow) {
        console.warn('[customer-portal] Linked store record missing:', {
          code: 'STORE_NOT_LINKED',
          operation: 'stores_lookup_by_id',
          websiteFound: true,
          storeFound: false,
          websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
          candidateStoreId: storeId,
        });
        sendJson(res, 422, { ok: false, code: 'STORE_NOT_LINKED', error: 'Storefront inventory store not linked.' });
        return;
      }
      const matchedOwnerId = String(storeRow.owner_id || '').trim();
      if (UUID_REGEX.test(siteOwnerUserId) && UUID_REGEX.test(matchedOwnerId) && matchedOwnerId !== siteOwnerUserId) {
        const memberResp = await fetch(
          `${supabaseUrl}/rest/v1/store_members?store_id=eq.${encodeURIComponent(storeId)}&user_id=eq.${encodeURIComponent(siteOwnerUserId)}&status=eq.active&select=id&limit=1`,
          { method: 'GET', headers: adminHeaders }
        );
        if (!memberResp.ok) {
          const diag = await extractSafeDbDiag(memberResp);
          console.error('[customer-portal] Store membership verification failed:', {
            code: 'STORE_LOOKUP_FAILED',
            operation: 'store_members_verify_link',
            websiteFound: true,
            storeFound: true,
            websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
            candidateStoreId: storeId,
            ...diag,
          });
          sendJson(res, 502, { ok: false, code: 'STORE_LOOKUP_FAILED', error: 'Unable to verify merchant store linkage.' });
          return;
        }
        const members = (await memberResp.json()) as any[];
        if (!Array.isArray(members) || members.length === 0) {
          console.warn('[customer-portal] Store ownership mismatch rejected:', {
            code: 'STORE_OWNERSHIP_MISMATCH',
            operation: 'store_ownership_check',
            websiteFound: true,
            storeFound: true,
            websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
            candidateStoreId: storeId,
          });
          sendJson(res, 403, {
            ok: false,
            code: 'STORE_OWNERSHIP_MISMATCH',
            error: 'Store linkage does not belong to this website merchant account.',
          });
          return;
        }
      }
    } else if (UUID_REGEX.test(siteOwnerUserId)) {
      const ownerStoresResp = await fetch(
        `${supabaseUrl}/rest/v1/stores?owner_id=eq.${encodeURIComponent(siteOwnerUserId)}&order=created_at.asc&limit=2&select=id,owner_id,name,phone,address`,
        { method: 'GET', headers: adminHeaders }
      );
      if (!ownerStoresResp.ok) {
        const diag = await extractSafeDbDiag(ownerStoresResp);
        console.error('[customer-portal] Owner store fallback lookup failed:', {
          code: 'STORE_LOOKUP_FAILED',
          operation: 'stores_lookup_by_owner',
          websiteFound: true,
          storeFound: false,
          websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
          ...diag,
        });
        sendJson(res, 502, { ok: false, code: 'STORE_LOOKUP_FAILED', error: 'Unable to verify merchant store linkage.' });
        return;
      }
      const rawStores = (await ownerStoresResp.json()) as any[];
      const eligibleStores = (Array.isArray(rawStores) ? rawStores : []).filter((s) => {
        const sid = String(s?.id || '').trim();
        const oid = String(s?.owner_id || '').trim();
        return UUID_REGEX.test(sid) && (!UUID_REGEX.test(oid) || oid === siteOwnerUserId);
      });
      if (eligibleStores.length === 1) {
        storeRow = eligibleStores[0];
        storeId = String(storeRow.id || '').trim();
      } else if (eligibleStores.length === 0) {
        const memberStoresResp = await fetch(
          `${supabaseUrl}/rest/v1/store_members?user_id=eq.${encodeURIComponent(siteOwnerUserId)}&status=eq.active&select=store_id&limit=2`,
          { method: 'GET', headers: adminHeaders }
        );
        if (!memberStoresResp.ok) {
          const diag = await extractSafeDbDiag(memberStoresResp);
          console.error('[customer-portal] Member store fallback lookup failed:', {
            code: 'STORE_LOOKUP_FAILED',
            operation: 'store_members_lookup_by_user',
            websiteFound: true,
            storeFound: false,
            websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
            ...diag,
          });
          sendJson(res, 502, { ok: false, code: 'STORE_LOOKUP_FAILED', error: 'Unable to verify merchant store linkage.' });
          return;
        }
        const memberships = (await memberStoresResp.json()) as any[];
        const uniqueMemberStores = Array.from(
          new Set(
            (Array.isArray(memberships) ? memberships : [])
              .map((m) => String(m?.store_id || '').trim())
              .filter((id) => UUID_REGEX.test(id))
          )
        );
        if (uniqueMemberStores.length === 1) {
          storeId = uniqueMemberStores[0];
          const memberStoreResp = await fetch(
            `${supabaseUrl}/rest/v1/stores?id=eq.${encodeURIComponent(storeId)}&select=id,owner_id,name,phone,address&limit=1`,
            { method: 'GET', headers: adminHeaders }
          );
          if (memberStoreResp.ok) {
            const msRows = (await memberStoreResp.json()) as any[];
            if (Array.isArray(msRows) && msRows[0]) storeRow = msRows[0];
          }
        }
      }
    }

    if (!UUID_REGEX.test(storeId)) {
      console.warn('[customer-portal] Storefront missing verified store linkage:', {
        code: 'STORE_NOT_LINKED',
        operation: 'store_linkage_validation',
        websiteFound: true,
        storeFound: false,
        websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
      });
      sendJson(res, 422, { ok: false, code: 'STORE_NOT_LINKED', error: 'Storefront inventory store not linked.' });
      return;
    }

    const cfg = siteRow.config && typeof siteRow.config === 'object' ? siteRow.config : {};
    const cfgTheme = cfg.themeSettings && typeof cfg.themeSettings === 'object' ? cfg.themeSettings : {};
    const cfgLoc = cfgTheme.location && typeof cfgTheme.location === 'object' ? cfgTheme.location : {};
    const customDomain = String(cfg.customDomain || '').trim().toLowerCase();
    const fallbackBranding = {
      businessName:
        String(cfg.businessName || siteRow.business_name || storeRow?.name || '').trim() ||
        `${subdomain.toUpperCase()} Store`,
      logoUrl: String(cfg.logoUrl || '').trim() || undefined,
      brandColor: String(cfgTheme.primaryColor || cfg.brandColor || '#2563EB').trim() || '#2563EB',
      phone: String(cfg.phone || storeRow?.phone || '').trim() || undefined,
      email: String(cfg.email || '').trim() || undefined,
      address: String(cfgLoc.address || cfg.address || storeRow?.address || '').trim() || undefined,
      websiteUrl: customDomain ? `https://${customDomain}` : `https://${subdomain}.amaas.xyz`,
      subdomain,
    };

    // =========================================================================
    // ACTION: orders (list authenticated customer's orders strictly in this store)
    // =========================================================================
    if (req.method === 'GET' && action === 'orders') {
      const jsonbAuthFilter = encodeURIComponent(verifiedUserId);
      const ordersResp = await fetch(
        `${supabaseUrl}/rest/v1/orders?store_id=eq.${encodeURIComponent(storeId)}&items->0->orderMeta->>customerAuthUserId=eq.${jsonbAuthFilter}&order=created_at.desc&limit=200&select=*`,
        { method: 'GET', headers: adminHeaders }
      );
      if (!ordersResp.ok) {
        const diag = await extractSafeDbDiag(ordersResp);
        console.error('[customer-portal] Customer orders query failed:', {
          code: 'ORDERS_FETCH_FAILED',
          operation: 'orders_list_by_customer',
          websiteFound: true,
          storeFound: true,
          websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
          ...diag,
        });
        sendJson(res, 502, { ok: false, code: 'ORDERS_FETCH_FAILED', error: 'Unable to load customer orders.' });
        return;
      }
      const allStoreOrders = (await ordersResp.json()) as any[];
      const customerOrders = (Array.isArray(allStoreOrders) ? allStoreOrders : [])
        .filter((row) => {
          const rowStoreId = String(row?.store_id || '').trim();
          if (rowStoreId && rowStoreId !== storeId) return false;
          const items = Array.isArray(row?.items) ? row.items : [];
          const metaUid = String(items[0]?.orderMeta?.customerAuthUserId || '').trim();
          return metaUid === verifiedUserId;
        })
        .map((row) => mapDbOrderToCustomerDto(row, fallbackBranding));

      sendJson(res, 200, { ok: true, orders: customerOrders });
      return;
    }

    // =========================================================================
    // ACTION: order (single order tracking & invoice detail with strict IDOR check)
    // =========================================================================
    if (req.method === 'GET' && action === 'order') {
      const orderIdParam = String(parsedUrl.searchParams.get('orderId') || '').trim();
      if (!orderIdParam) {
        sendJson(res, 400, { ok: false, code: 'MISSING_ORDER_ID', error: 'Order reference is required.' });
        return;
      }
      const filterCol = UUID_REGEX.test(orderIdParam) ? 'id' : 'order_number';
      const orderResp = await fetch(
        `${supabaseUrl}/rest/v1/orders?store_id=eq.${encodeURIComponent(storeId)}&${filterCol}=eq.${encodeURIComponent(orderIdParam)}&limit=1&select=*`,
        { method: 'GET', headers: adminHeaders }
      );
      if (!orderResp.ok) {
        const diag = await extractSafeDbDiag(orderResp);
        console.error('[customer-portal] Customer order detail query failed:', {
          code: 'ORDER_FETCH_FAILED',
          operation: 'order_detail_lookup',
          websiteFound: true,
          storeFound: true,
          websiteId: UUID_REGEX.test(websiteId) ? websiteId : null,
          ...diag,
        });
        sendJson(res, 502, { ok: false, code: 'ORDER_FETCH_FAILED', error: 'Unable to load order details.' });
        return;
      }
      const rows = (await orderResp.json()) as any[];
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row || (String(row.store_id || '').trim() && String(row.store_id || '').trim() !== storeId)) {
        sendJson(res, 404, { ok: false, code: 'ORDER_NOT_FOUND', error: 'Order not found in this store.' });
        return;
      }
      const items = Array.isArray(row.items) ? row.items : [];
      const ownerAuthUid = String(items[0]?.orderMeta?.customerAuthUserId || '').trim();
      if (!ownerAuthUid || ownerAuthUid !== verifiedUserId) {
        sendJson(res, 403, {
          ok: false,
          code: 'FORBIDDEN_ORDER_ACCESS',
          error: 'You are not authorized to view this order.',
        });
        return;
      }

      sendJson(res, 200, { ok: true, order: mapDbOrderToCustomerDto(row, fallbackBranding) });
      return;
    }

    // Fetch authoritative auth user metadata via service_role admin endpoint
    const adminUserResp = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(verifiedUserId)}`, {
      method: 'GET',
      headers: adminHeaders,
    });
    if (!adminUserResp.ok) {
      sendJson(res, 502, { ok: false, code: 'USER_METADATA_UNAVAILABLE', error: 'Unable to load account details.' });
      return;
    }
    const adminUserJson = (await adminUserResp.json()) as {
      id: string;
      email?: string;
      user_metadata?: Record<string, any>;
    };
    const existingUserMeta =
      adminUserJson?.user_metadata && typeof adminUserJson.user_metadata === 'object'
        ? adminUserJson.user_metadata
        : {};

    // =========================================================================
    // ACTION: profile (GET & PATCH authenticated customer profile + saved addresses)
    // =========================================================================
    if (action === 'profile') {
      const portalProfile =
        existingUserMeta.customer_portal_profile &&
        typeof existingUserMeta.customer_portal_profile === 'object'
          ? existingUserMeta.customer_portal_profile
          : {};

      if (req.method === 'GET') {
        const resolvedEmail = String(adminUserJson.email || verifiedAuthUser.email || '').trim().toLowerCase();
        const resolvedFullName =
          String(portalProfile.fullName || existingUserMeta.full_name || existingUserMeta.name || '').trim() ||
          String(resolvedEmail || '').split('@')[0] ||
          'Customer';
        const savedAddresses = Array.isArray(portalProfile.savedAddresses)
          ? portalProfile.savedAddresses
          : [];
        const defaultSavedAddress =
          savedAddresses.find((a: any) => a && a.isDefault) || savedAddresses[0] || null;
        const resolvedPhone = String(
          portalProfile.phone || defaultSavedAddress?.phone || ''
        ).trim();

        await syncAuthenticatedCustomerToStoreDirectory({
          supabaseUrl,
          adminHeaders,
          storeId,
          subdomain,
          verifiedEmail: resolvedEmail,
          fullName: resolvedFullName,
          phone: resolvedPhone,
          shippingAddress: defaultSavedAddress?.shippingAddress || '',
          city: defaultSavedAddress?.city || '',
          preferProfileOverwrite: false,
        });

        sendJson(res, 200, {
          ok: true,
          profile: {
            authUserId: verifiedUserId,
            fullName: resolvedFullName,
            email: String(adminUserJson.email || verifiedAuthUser.email || '').trim(),
            avatarUrl:
              String(existingUserMeta.avatar_url || existingUserMeta.picture || '').trim() || undefined,
            phone: String(portalProfile.phone || '').trim(),
            savedAddresses,
          },
        });
        return;
      }

      if (req.method === 'PATCH' && body) {
        const nextFullName =
          typeof body.fullName === 'string'
            ? body.fullName.trim().slice(0, 120)
            : String(portalProfile.fullName || existingUserMeta.full_name || existingUserMeta.name || '').trim();
        const nextPhone =
          typeof body.phone === 'string'
            ? body.phone.replace(/[\s()-]+/g, '').trim().slice(0, 30)
            : String(portalProfile.phone || '').trim();

        const rawAddresses = Array.isArray(body.savedAddresses)
          ? body.savedAddresses
          : Array.isArray(portalProfile.savedAddresses)
          ? portalProfile.savedAddresses
          : [];

        const cleanAddresses: Array<{
          id: string;
          label: string;
          recipientName: string;
          phone: string;
          shippingAddress: string;
          city: string;
          deliveryArea?: string;
          isDefault: boolean;
        }> = rawAddresses
          .filter((a: any) => a && typeof a === 'object' && String(a.shippingAddress || '').trim().length >= 3)
          .slice(0, 8)
          .map((a: any, idx: number) => ({
            id: String(a.id || `addr-${Date.now()}-${idx}`).replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 64),
            label: String(a.label || 'Delivery Address').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 40) || 'Address',
            recipientName: String(a.recipientName || nextFullName || 'Recipient').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 120),
            phone: String(a.phone || nextPhone || '').replace(/[\s()-]+/g, '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 30),
            shippingAddress: String(a.shippingAddress || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 350),
            city: String(a.city || 'Dhaka').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 80) || 'Dhaka',
            deliveryArea: String(a.deliveryArea || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 100) || undefined,
            isDefault: Boolean(a.isDefault),
          }));

        if (cleanAddresses.length > 0) {
          let chosenDefaultIdx = -1;
          for (let i = cleanAddresses.length - 1; i >= 0; i--) {
            if (cleanAddresses[i].isDefault) {
              chosenDefaultIdx = i;
              break;
            }
          }
          if (chosenDefaultIdx < 0) chosenDefaultIdx = 0;
          cleanAddresses.forEach((addr, idx) => {
            addr.isDefault = idx === chosenDefaultIdx;
          });
        }

        const updatedMeta = {
          ...existingUserMeta,
          ...(nextFullName ? { full_name: nextFullName } : {}),
          customer_portal_profile: {
            fullName: nextFullName,
            phone: nextPhone,
            savedAddresses: cleanAddresses,
            updatedAt: new Date().toISOString(),
          },
        };

        const updateAuthResp = await fetch(
          `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(verifiedUserId)}`,
          {
            method: 'PUT',
            headers: adminHeaders,
            body: JSON.stringify({ user_metadata: updatedMeta }),
          }
        );
        if (!updateAuthResp.ok) {
          sendJson(res, 502, { ok: false, code: 'PROFILE_UPDATE_FAILED', error: 'Failed to save customer profile.' });
          return;
        }

        // Safely update full_name in profiles without EVER touching role
        if (nextFullName) {
          await fetch(
            `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(verifiedUserId)}`,
            {
              method: 'PATCH',
              headers: adminHeaders,
              body: JSON.stringify({ full_name: nextFullName }),
            }
          ).catch(() => {});
        }

        const verifiedEmail = String(adminUserJson.email || verifiedAuthUser.email || '')
          .trim()
          .toLowerCase();
        const defaultSavedAddress =
          cleanAddresses.find((a) => a.isDefault) || cleanAddresses[0] || null;
        await syncAuthenticatedCustomerToStoreDirectory({
          supabaseUrl,
          adminHeaders,
          storeId,
          subdomain,
          verifiedEmail,
          fullName: nextFullName || 'Customer',
          phone: nextPhone || defaultSavedAddress?.phone || '',
          shippingAddress: defaultSavedAddress?.shippingAddress || '',
          city: defaultSavedAddress?.city || '',
          preferProfileOverwrite: true,
        });

        sendJson(res, 200, {
          ok: true,
          profile: {
            authUserId: verifiedUserId,
            fullName: nextFullName || 'Customer',
            email: String(adminUserJson.email || verifiedAuthUser.email || '').trim(),
            avatarUrl:
              String(existingUserMeta.avatar_url || existingUserMeta.picture || '').trim() || undefined,
            phone: nextPhone,
            savedAddresses: cleanAddresses,
          },
        });
        return;
      }
    }

    // =========================================================================
    // ACTION: cart (GET & PUT authenticated customer cart scoped to storeId)
    // =========================================================================
    if (action === 'cart') {
      const configCatalog = Array.isArray(cfg.servicesOrProducts) ? cfg.servicesOrProducts : [];
      const catalogMeta =
        cfg.productCatalogMeta && typeof cfg.productCatalogMeta === 'object'
          ? (cfg.productCatalogMeta as Record<string, any>)
          : {};

      const prodResp = await fetch(
        `${supabaseUrl}/rest/v1/products?store_id=eq.${encodeURIComponent(storeId)}&status=eq.active&select=id,name,sku,category,price,stock,status,image_url,is_visible`,
        { method: 'GET', headers: adminHeaders }
      );
      const dbProducts = prodResp.ok ? ((await prodResp.json()) as any[]) : [];
      const dbProdById = new Map<string, any>();
      for (const p of Array.isArray(dbProducts) ? dbProducts : []) {
        if (p?.id) dbProdById.set(String(p.id), p);
      }

      const publishedById = new Map<string, any>();
      for (const pub of configCatalog) {
        if (!pub || pub.isVisible === false) continue;
        const pid = String(pub.productId || pub.id || '').trim();
        if (!UUID_REGEX.test(pid)) continue;
        if (catalogMeta[pid]?.isVisible === false) continue;
        const dbProd = dbProdById.get(pid);
        if (!dbProd || dbProd.is_visible === false) continue;
        const stock = Math.max(0, Math.trunc(Number(dbProd.stock) || 0));
        if (stock <= 0) continue;

        const basePrice = Math.max(0, Number(dbProd.price) || 0);
        const metaDisc =
          typeof catalogMeta[pid]?.discountPrice === 'number'
            ? catalogMeta[pid].discountPrice
            : typeof pub.discountPrice === 'number'
            ? pub.discountPrice
            : undefined;
        const effectivePrice =
          metaDisc !== undefined && metaDisc > 0 && metaDisc < basePrice ? metaDisc : basePrice;

        publishedById.set(pid, {
          productId: pid,
          name: String(dbProd.name || pub.name || 'Product'),
          sku: String(dbProd.sku || pub.sku || ''),
          unitPrice: effectivePrice,
          originalPrice: effectivePrice < basePrice ? basePrice : undefined,
          maxStock: stock,
          imageUrl: String(pub.imageUrl || catalogMeta[pid]?.imageUrl || dbProd.image_url || '').trim() || undefined,
          category: String(dbProd.category || pub.category || '').trim() || undefined,
        });
      }

      const existingStoreCarts =
        existingUserMeta.customer_store_carts &&
        typeof existingUserMeta.customer_store_carts === 'object'
          ? { ...(existingUserMeta.customer_store_carts as Record<string, any>) }
          : {};

      const normalizeCartRecord = (
        rawEntry: any
      ): { items: Array<{ productId: string; quantity: number }>; version: number; updatedAt: string } => {
        if (Array.isArray(rawEntry)) {
          return { items: rawEntry, version: rawEntry.length > 0 ? 1 : 0, updatedAt: '' };
        }
        if (rawEntry && typeof rawEntry === 'object') {
          return {
            items: Array.isArray(rawEntry.items) ? rawEntry.items : [],
            version:
              typeof rawEntry.version === 'number' && Number.isFinite(rawEntry.version)
                ? Math.max(0, Math.trunc(rawEntry.version))
                : 0,
            updatedAt: typeof rawEntry.updatedAt === 'string' ? rawEntry.updatedAt : '',
          };
        }
        return { items: [], version: 0, updatedAt: '' };
      };

      const currentRecord = normalizeCartRecord(existingStoreCarts[storeId]);

      const hydrateValidatedList = (rawList: Array<{ productId: string; quantity: number }>) => {
        const dedupedQty = new Map<string, number>();
        for (const entry of rawList.slice(0, 100)) {
          const pid = String(entry?.productId || '').trim();
          const qty = Math.max(0, Math.trunc(Number(entry?.quantity) || 0));
          if (!UUID_REGEX.test(pid) || qty <= 0) continue;
          const liveInfo = publishedById.get(pid);
          if (!liveInfo) continue;
          const combined = (dedupedQty.get(pid) || 0) + qty;
          dedupedQty.set(pid, Math.min(combined, liveInfo.maxStock, 500));
        }

        const compact = Array.from(dedupedQty.entries())
          .slice(0, 25)
          .map(([productId, quantity]) => ({ productId, quantity }));

        const hydrated = compact
          .map((c) => {
            const info = publishedById.get(c.productId);
            if (!info) return null;
            return {
              ...info,
              quantity: c.quantity,
            };
          })
          .filter(Boolean);

        return { compact, hydrated };
      };

      if (req.method === 'PUT' && body && Array.isArray(body.items)) {
        const expectedVersion =
          typeof body.expectedVersion === 'number' && Number.isFinite(body.expectedVersion)
            ? Math.max(0, Math.trunc(body.expectedVersion))
            : undefined;

        if (expectedVersion !== undefined && currentRecord.version > expectedVersion) {
          const { hydrated: currentHydrated } = hydrateValidatedList(currentRecord.items);
          sendJson(res, 409, {
            ok: false,
            code: 'CART_CONFLICT',
            error: 'Your shopping bag was updated on another device.',
            serverCart: {
              items: currentHydrated,
              version: currentRecord.version,
              updatedAt: currentRecord.updatedAt || undefined,
            },
          });
          return;
        }

        const { compact: validatedCompact, hydrated: hydratedCart } = hydrateValidatedList(body.items);
        const nextVersion = currentRecord.version + 1;
        const nextUpdatedAt = new Date().toISOString();

        if (validatedCompact.length === 0) {
          delete existingStoreCarts[storeId];
        } else {
          existingStoreCarts[storeId] = {
            items: validatedCompact,
            version: nextVersion,
            updatedAt: nextUpdatedAt,
          };
          // Bound metadata size to at most 5 recently active stores (evict oldest updatedAt)
          const storeKeys = Object.keys(existingStoreCarts);
          if (storeKeys.length > 5) {
            const sortedOtherKeys = storeKeys
              .filter((k) => k !== storeId)
              .sort((a, b) => {
                const ta = Date.parse(normalizeCartRecord(existingStoreCarts[a]).updatedAt || '') || 0;
                const tb = Date.parse(normalizeCartRecord(existingStoreCarts[b]).updatedAt || '') || 0;
                return ta - tb;
              });
            while (Object.keys(existingStoreCarts).length > 5 && sortedOtherKeys.length > 0) {
              const evictKey = sortedOtherKeys.shift()!;
              delete existingStoreCarts[evictKey];
            }
          }
        }

        const saveCartResp = await fetch(
          `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(verifiedUserId)}`,
          {
            method: 'PUT',
            headers: adminHeaders,
            body: JSON.stringify({
              user_metadata: {
                ...existingUserMeta,
                customer_store_carts: existingStoreCarts,
              },
            }),
          }
        );
        if (!saveCartResp.ok) {
          sendJson(res, 502, { ok: false, code: 'CART_SYNC_FAILED', error: 'Unable to sync shopping bag.' });
          return;
        }

        if (validatedCompact.length > 0) {
          const portalProfile =
            existingUserMeta.customer_portal_profile &&
            typeof existingUserMeta.customer_portal_profile === 'object'
              ? existingUserMeta.customer_portal_profile
              : {};
          const verifiedEmail = String(adminUserJson.email || verifiedAuthUser.email || '')
            .trim()
            .toLowerCase();
          const savedAddresses = Array.isArray(portalProfile.savedAddresses)
            ? portalProfile.savedAddresses
            : [];
          const defaultSavedAddress =
            savedAddresses.find((a: any) => a && a.isDefault) || savedAddresses[0] || null;
          await syncAuthenticatedCustomerToStoreDirectory({
            supabaseUrl,
            adminHeaders,
            storeId,
            subdomain,
            verifiedEmail,
            fullName:
              String(portalProfile.fullName || existingUserMeta.full_name || existingUserMeta.name || '').trim() ||
              String(verifiedEmail || '').split('@')[0] ||
              'Customer',
            phone: String(portalProfile.phone || defaultSavedAddress?.phone || '').trim(),
            shippingAddress: defaultSavedAddress?.shippingAddress || '',
            city: defaultSavedAddress?.city || '',
            preferProfileOverwrite: false,
          });
        }

        sendJson(res, 200, {
          ok: true,
          storeId,
          items: hydratedCart,
          version: validatedCompact.length === 0 ? 0 : nextVersion,
          updatedAt: nextUpdatedAt,
        });
        return;
      }

      const { hydrated: hydratedCart } = hydrateValidatedList(currentRecord.items);
      sendJson(res, 200, {
        ok: true,
        storeId,
        items: hydratedCart,
        version: currentRecord.version,
        updatedAt: currentRecord.updatedAt || undefined,
      });
      return;
    }

    sendJson(res, 400, { ok: false, code: 'UNSUPPORTED_ACTION', error: 'Unsupported customer portal action.' });
  } catch {
    sendJson(res, 500, { ok: false, code: 'INTERNAL_PORTAL_ERROR', error: 'Unexpected customer portal server error.' });
  }
}
