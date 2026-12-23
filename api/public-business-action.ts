import type { IncomingMessage, ServerResponse } from 'http';
import { createHash } from 'crypto';

interface RequestWithBody extends IncomingMessage {
  body?: unknown;
  url?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE_REGEX = /^(?:\+?8801[3-9]\d{8}|01[3-9]\d{8}|\+?[1-9]\d{7,14})$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DNS_LABEL_REGEX = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const IDEMPOTENCY_REGEX = /^[A-Za-z0-9][A-Za-z0-9_:-]{15,127}$/;

const RESERVED_SUBDOMAINS = new Set([
  'admin', 'amaas', 'api', 'app', 'assets', 'auth', 'billing', 'blog', 'bot', 'bots',
  'cdn', 'dashboard', 'demo', 'dev', 'development', 'dns', 'docs', 'email', 'files', 'ftp',
  'goamaas', 'help', 'imap', 'login', 'mail', 'media', 'ns1', 'ns2', 'oauth', 'official',
  'pay', 'payment', 'payments', 'pop', 'portal', 'preview', 'prod', 'production', 'register', 'root',
  'shop', 'smtp', 'ssh', 'stage', 'staging', 'static', 'status', 'store', 'support', 'test',
  'testing', 'webhook', 'webhooks', 'www',
]);

const ALLOWED_PUBLIC_ACTIONS = new Set([
  'table_reservation',
  'kitchen_order',
  'appointment',
  'student_enrollment',
  'site_visit',
  'hotel_reservation',
  'repair_job',
  'custom_submission',
]);

const FORBIDDEN_CUSTOM_FIELD_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'amount',
  'price',
  'unitprice',
  'totalamount',
  'feetotal',
  'feepaid',
  'paymentstatus',
  'password',
  'secret',
  'token',
  'apikey',
]);

const ACTION_RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();

export function resetPublicBusinessActionRateLimitsForTests(): void {
  ACTION_RATE_BUCKETS.clear();
}

function sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>) {
  const isOk = payload.ok === true || payload.success === true;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(
    JSON.stringify({
      ...payload,
      ok: isOk,
      success: isOk,
      ...(!isOk && payload.error && !payload.message ? { message: payload.error } : {}),
    })
  );
}

function isAllowedStorefrontOrigin(originRaw: string): boolean {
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
        sub.length <= 63 &&
        !sub.includes('.') &&
        !sub.startsWith('xn--') &&
        !RESERVED_SUBDOMAINS.has(sub) &&
        DNS_LABEL_REGEX.test(sub)
      ) {
        return true;
      }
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

async function consumePublicActionBucket(
  bucketKey: string,
  maxReq: number,
  windowSec = 60
): Promise<{ allowed: boolean; retryAfterSec: number; unavailable?: boolean }> {
  const upstashUrl = String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const upstashToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (upstashUrl || upstashToken) {
    if (!upstashUrl.startsWith('https://') || !upstashToken) {
      return { allowed: false, retryAfterSec: 15, unavailable: true };
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;
    try {
      const resp = await fetch(`${upstashUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstashToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', bucketKey],
          ['EXPIRE', bucketKey, String(windowSec), 'NX'],
          ['TTL', bucketKey],
        ]),
        signal: controller?.signal,
      });
      if (resp.ok) {
        const resArr = (await resp.json()) as Array<{ result?: number }>;
        const count = Number(resArr?.[0]?.result || 0);
        const ttl = Math.max(1, Number(resArr?.[2]?.result || windowSec));
        if (Number.isFinite(count) && count > 0) {
          return { allowed: count <= maxReq, retryAfterSec: ttl };
        }
      }
    } catch {
      // Fallback to bounded local sliding bucket on transient Upstash timeout/network issue
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (ACTION_RATE_BUCKETS.size >= 5000) {
    for (const [k, v] of ACTION_RATE_BUCKETS.entries()) {
      if (v.resetAt <= now) ACTION_RATE_BUCKETS.delete(k);
    }
    if (ACTION_RATE_BUCKETS.size >= 5000) {
      const oldestKey = ACTION_RATE_BUCKETS.keys().next().value;
      if (oldestKey) ACTION_RATE_BUCKETS.delete(oldestKey);
    }
  }
  const entry = ACTION_RATE_BUCKETS.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    ACTION_RATE_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: windowSec };
  }
  entry.count += 1;
  return {
    allowed: entry.count <= maxReq,
    retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
  };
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

function buildRefCode(prefix: string, subdomain: string, attemptId: string): string {
  const digest = createHash('sha256')
    .update(`${prefix}:${subdomain}:${attemptId}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `${prefix}-${digest}`;
}

function isValidNonNegativeNumericInput(val: unknown): boolean {
  if (val === undefined) return true;
  if (val === null || typeof val === 'boolean') return false;
  if (typeof val === 'string' && !val.trim()) return false;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0;
}

function isStrongIdempotencyKey(token: string): boolean {
  if (!IDEMPOTENCY_REGEX.test(token)) return false;
  const compact = token.replace(/[-_:]/g, '');
  return compact.length >= 12 && new Set(compact).size >= 6;
}

function parseScheduledTimestamp(raw: string): string | null {
  const trimmed = raw.trim().slice(0, 64);
  if (!trimmed) return null;
  if (!Number.isFinite(Date.parse(trimmed))) return null;
  return trimmed;
}

export default async function handler(req: RequestWithBody, res: ServerResponse) {
  const originHeader = String(req.headers.origin || '').trim();
  const originAllowed = originHeader ? isAllowedStorefrontOrigin(originHeader) : false;
  if (originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin, Host, X-Forwarded-Host');

  if (req.method === 'OPTIONS') {
    if (originHeader && !originAllowed) {
      sendJson(res, 403, { ok: false, error: 'Origin not allowed.' });
      return;
    }
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }

  const clientIp = getClientIp(req);
  const ipRl = await consumePublicActionBucket(`rl:pub-action:ip:${clientIp}`, 60, 60);
  if (ipRl.unavailable) {
    res.setHeader('Retry-After', String(ipRl.retryAfterSec));
    sendJson(res, 503, {
      ok: false,
      code: 'RATE_LIMITER_UNAVAILABLE',
      error: 'Storefront request throttling is temporarily unavailable. Please try again shortly.',
    });
    return;
  }
  if (!ipRl.allowed) {
    res.setHeader('Retry-After', String(ipRl.retryAfterSec));
    sendJson(res, 429, {
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterSec: ipRl.retryAfterSec,
      error: `Too many requests. Please wait ${ipRl.retryAfterSec}s.`,
    });
    return;
  }

  try {
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON request body.' });
      return;
    }

    const subdomain = String(body.subdomain || '').trim().toLowerCase();
    if (
      subdomain.length < 3 ||
      subdomain.length > 63 ||
      subdomain.startsWith('xn--') ||
      !DNS_LABEL_REGEX.test(subdomain) ||
      RESERVED_SUBDOMAINS.has(subdomain)
    ) {
      sendJson(res, 400, { ok: false, error: 'Invalid storefront identifier.' });
      return;
    }

    const recordType = String(body.recordType || '').trim();
    if (!ALLOWED_PUBLIC_ACTIONS.has(recordType)) {
      sendJson(res, 400, { ok: false, error: 'Unsupported submission type.' });
      return;
    }

    const scopedRl = await consumePublicActionBucket(
      `rl:pub-action:${clientIp}:${subdomain}:${recordType}`,
      20,
      60
    );
    if (scopedRl.unavailable) {
      res.setHeader('Retry-After', String(scopedRl.retryAfterSec));
      sendJson(res, 503, {
        ok: false,
        code: 'RATE_LIMITER_UNAVAILABLE',
        error: 'Storefront request throttling is temporarily unavailable. Please try again shortly.',
      });
      return;
    }
    if (!scopedRl.allowed) {
      res.setHeader('Retry-After', String(scopedRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: scopedRl.retryAfterSec,
        error: `Too many requests. Please wait ${scopedRl.retryAfterSec}s.`,
      });
      return;
    }

    const attemptId = String(body.attemptId || '').trim();
    if (!isStrongIdempotencyKey(attemptId)) {
      sendJson(res, 400, {
        ok: false,
        error: 'A valid unpredictable idempotency reference token (at least 16 characters) is required.',
      });
      return;
    }

    if (!isValidNonNegativeNumericInput(body.amount)) {
      sendJson(res, 400, { ok: false, error: 'Invalid amount value.' });
      return;
    }
    if (body.paymentStatus !== undefined && body.paymentStatus !== null) {
      const reqPayStatus = String(body.paymentStatus).trim();
      if (reqPayStatus !== 'pending' && reqPayStatus !== 'not_required') {
        sendJson(res, 400, { ok: false, error: 'Invalid payment status for public submission.' });
        return;
      }
    }

    const customerName = String(body.customerName || '').trim().slice(0, 120);
    const customerPhone = String(body.customerPhone || '').replace(/[\s()-]+/g, '').trim();
    const customerEmail = String(body.customerEmail || '').trim().slice(0, 160);

    if (customerName.length < 2) {
      sendJson(res, 400, { ok: false, error: 'Please enter your full name.' });
      return;
    }
    if (!PHONE_REGEX.test(customerPhone)) {
      sendJson(res, 400, {
        ok: false,
        error: 'Please enter a valid mobile number (e.g., 017XXXXXXXX or +88017XXXXXXXX).',
      });
      return;
    }
    if (customerEmail && !EMAIL_REGEX.test(customerEmail)) {
      sendJson(res, 400, { ok: false, error: 'Please enter a valid email address.' });
      return;
    }

    if (body.payload !== undefined && body.payload !== null && (typeof body.payload !== 'object' || Array.isArray(body.payload))) {
      sendJson(res, 400, { ok: false, error: 'Invalid payload object.' });
      return;
    }
    const rawPayload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? body.payload
        : {};

    for (const numericField of ['unitPrice', 'estimatedAmount', 'totalAmount', 'feeTotal', 'feePaid', 'nightlyRate']) {
      if (!isValidNonNegativeNumericInput(rawPayload[numericField])) {
        sendJson(res, 400, { ok: false, error: `Invalid numeric value for ${numericField}.` });
        return;
      }
    }

    const supabaseUrl = (
      process.env.VITE_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!supabaseUrl.startsWith('https://') || !serviceRoleKey) {
      sendJson(res, 503, { ok: false, error: 'Storefront backend is temporarily unavailable.' });
      return;
    }

    const adminHeaders = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    };

    const siteResp = await fetch(
      `${supabaseUrl}/rest/v1/subscribed_websites?subdomain=eq.${encodeURIComponent(subdomain)}&select=id,store_id,user_id,status,payment_status,deployment_status,current_period_end,config&limit=1`,
      { method: 'GET', headers: adminHeaders }
    );
    if (!siteResp.ok) {
      sendJson(res, 502, { ok: false, error: 'Unable to verify storefront status right now.' });
      return;
    }
    const siteRows = (await siteResp.json()) as any[];
    const siteRow = Array.isArray(siteRows) ? siteRows[0] : null;
    if (!siteRow || !UUID_REGEX.test(String(siteRow.id || ''))) {
      sendJson(res, 404, { ok: false, error: 'This website is not currently active or published.' });
      return;
    }

    const websiteId = String(siteRow.id).trim();
    if (body.websiteId !== undefined && body.websiteId !== null && String(body.websiteId).trim() !== '') {
      const requestedWebsiteId = String(body.websiteId).trim();
      if (!UUID_REGEX.test(requestedWebsiteId) || requestedWebsiteId !== websiteId) {
        sendJson(res, 400, { ok: false, error: 'Storefront website identifier mismatch.' });
        return;
      }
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
      sendJson(res, 403, {
        ok: false,
        error: 'Bookings and requests are unavailable while the website subscription is inactive.',
      });
      return;
    }

    const storeId = String(siteRow.store_id || '').trim();
    if (!UUID_REGEX.test(storeId)) {
      sendJson(res, 409, {
        ok: false,
        code: 'WEBSITE_STORE_NOT_LINKED',
        error: 'Storefront operational bookings are unavailable until linked to a valid store.',
      });
      return;
    }

    const cfg = siteRow.config && typeof siteRow.config === 'object' ? siteRow.config : {};
    const bw =
      cfg.businessWorkspace && typeof cfg.businessWorkspace === 'object'
        ? cfg.businessWorkspace
        : {};

    let computedAmount = 0;
    let initialStatus = 'pending';
    let paymentStatus: 'pending' | 'paid' | 'partial' | 'not_required' = 'pending';
    let scheduledAt: string | null = null;
    if (typeof body.scheduledAt === 'string' && body.scheduledAt.trim()) {
      scheduledAt = parseScheduledTimestamp(body.scheduledAt);
      if (!scheduledAt) {
        sendJson(res, 400, { ok: false, error: 'Invalid scheduled date or time format.' });
        return;
      }
    }

    let title = String(body.title || '').trim().slice(0, 160);
    let refCode = buildRefCode('REQ', subdomain, attemptId);
    let cleanPayload: Record<string, any> = { referenceCode: refCode };

    const cleanOptionalNotes =
      typeof rawPayload.notes === 'string' && rawPayload.notes.trim()
        ? rawPayload.notes.trim().slice(0, 500)
        : undefined;

    if (recordType === 'kitchen_order') {
      refCode = buildRefCode('KOT', subdomain, attemptId);
      initialStatus = 'received';
      const menuList = Array.isArray(bw.menuItems) ? bw.menuItems : [];
      const reqItems = Array.isArray(rawPayload.items) ? rawPayload.items : [];
      if (reqItems.length === 0 || reqItems.length > 50) {
        sendJson(res, 400, { ok: false, error: 'Please select between 1 and 50 available menu items.' });
        return;
      }

      const verifiedItems: any[] = [];
      let sum = 0;
      for (const reqIt of reqItems) {
        if (!reqIt || typeof reqIt !== 'object') {
          sendJson(res, 400, { ok: false, error: 'Invalid menu item entry.' });
          return;
        }
        const itemId = String(reqIt.menuItemId || '').trim();
        const match = menuList.find((m: any) => m && String(m.id || '') === itemId);
        if (!match || match.available === false) {
          sendJson(res, 400, { ok: false, error: 'One or more selected menu items are invalid or unavailable.' });
          return;
        }
        if (
          reqIt.quantity === undefined ||
          reqIt.quantity === null ||
          typeof reqIt.quantity === 'boolean'
        ) {
          sendJson(res, 400, { ok: false, error: 'Invalid menu item quantity.' });
          return;
        }
        const qty = Number(reqIt.quantity);
        if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
          sendJson(res, 400, { ok: false, error: 'Menu item quantity must be an integer between 1 and 50.' });
          return;
        }

        const basePrice = Number(match.price);
        if (!Number.isFinite(basePrice) || basePrice < 0) {
          sendJson(res, 400, { ok: false, error: 'Invalid catalog price configuration.' });
          return;
        }
        let unitPrice = basePrice;
        let verifiedVariantName: string | undefined;
        if (reqIt.variantName !== undefined && reqIt.variantName !== null && String(reqIt.variantName).trim() !== '') {
          const reqVariant = String(reqIt.variantName).trim().slice(0, 60);
          const variants = Array.isArray(match.variants) ? match.variants : [];
          const vMatch = variants.find((v: any) => v && String(v.name || '') === reqVariant);
          if (!vMatch) {
            sendJson(res, 400, { ok: false, error: 'Selected item variant is invalid.' });
            return;
          }
          const delta = Number(vMatch.priceDelta || 0);
          unitPrice = Math.max(0, basePrice + (Number.isFinite(delta) ? delta : 0));
          verifiedVariantName = reqVariant;
        }

        sum += unitPrice * qty;
        verifiedItems.push({
          menuItemId: String(match.id),
          name: String(match.name || 'Item').slice(0, 100),
          quantity: qty,
          unitPrice,
          ...(verifiedVariantName ? { variantName: verifiedVariantName } : {}),
        });
      }

      const orderModeRaw = String(rawPayload.orderMode || 'pickup').trim();
      const orderMode = new Set(['dine_in', 'pickup', 'delivery', 'takeaway']).has(orderModeRaw)
        ? orderModeRaw
        : 'pickup';
      const deliveryAddress =
        typeof rawPayload.deliveryAddress === 'string' && rawPayload.deliveryAddress.trim()
          ? rawPayload.deliveryAddress.trim().slice(0, 240)
          : undefined;
      if (orderMode === 'delivery' && !deliveryAddress) {
        sendJson(res, 400, { ok: false, error: 'Delivery address is required for delivery orders.' });
        return;
      }

      computedAmount = sum;
      paymentStatus = computedAmount === 0 ? 'not_required' : 'pending';
      title = `${refCode} · ${verifiedItems.map((i) => `${i.quantity}x ${i.name}`).join(', ').slice(0, 100)}`;
      cleanPayload = {
        referenceCode: refCode,
        orderNumber: refCode,
        items: verifiedItems,
        orderMode,
        ...(deliveryAddress ? { deliveryAddress } : {}),
        ...(cleanOptionalNotes ? { notes: cleanOptionalNotes } : {}),
      };
    } else if (recordType === 'table_reservation') {
      refCode = buildRefCode('TBL', subdomain, attemptId);
      paymentStatus = 'not_required';
      const rawPartySize = rawPayload.partySize;
      const partySize = Number(rawPartySize);
      if (
        rawPartySize === undefined ||
        rawPartySize === null ||
        typeof rawPartySize === 'boolean' ||
        !Number.isInteger(partySize) ||
        partySize < 1 ||
        partySize > 40
      ) {
        sendJson(res, 400, { ok: false, error: 'Party size must be an integer between 1 and 40.' });
        return;
      }
      const reservationDate = String(rawPayload.reservationDate || '').trim().slice(0, 32);
      const reservationTime = String(rawPayload.reservationTime || '').trim().slice(0, 16);
      const combined = `${reservationDate} ${reservationTime}`.trim();
      if (combined) {
        const parsedTs = parseScheduledTimestamp(combined);
        if (!parsedTs) {
          sendJson(res, 400, { ok: false, error: 'Invalid reservation date or time.' });
          return;
        }
        scheduledAt = parsedTs;
      }
      const tablePreference =
        typeof rawPayload.tablePreference === 'string' && rawPayload.tablePreference.trim()
          ? rawPayload.tablePreference.trim().slice(0, 80)
          : undefined;

      title = title || `Table for ${partySize} · ${customerName}`;
      cleanPayload = {
        referenceCode: refCode,
        partySize,
        ...(reservationDate ? { reservationDate } : {}),
        ...(reservationTime ? { reservationTime } : {}),
        ...(tablePreference ? { tablePreference } : {}),
        ...(cleanOptionalNotes ? { notes: cleanOptionalNotes } : {}),
      };
    } else if (recordType === 'appointment') {
      refCode = buildRefCode('APT', subdomain, attemptId);
      const services = Array.isArray(bw.serviceOfferings) ? bw.serviceOfferings : [];
      const reqServiceId = String(rawPayload.serviceId || '').trim();
      const reqServiceName = String(rawPayload.serviceName || '').trim();

      let matchedService: any = null;
      if (services.length > 0 || reqServiceId) {
        matchedService = reqServiceId
          ? services.find((s: any) => s && String(s.id || '') === reqServiceId)
          : services.find((s: any) => s && String(s.name || '') === reqServiceName);
        if (!matchedService || matchedService.available === false) {
          sendJson(res, 400, { ok: false, error: 'Selected service does not match an available catalog offering.' });
          return;
        }
      }

      const catalogPrice = matchedService ? Number(matchedService.price) : 0;
      if (!Number.isFinite(catalogPrice) || catalogPrice < 0) {
        sendJson(res, 400, { ok: false, error: 'Invalid service pricing in storefront catalog.' });
        return;
      }
      computedAmount = catalogPrice;
      paymentStatus = computedAmount === 0 ? 'not_required' : 'pending';

      const appointmentDate = String(rawPayload.appointmentDate || '').trim().slice(0, 32);
      const appointmentTime = String(rawPayload.appointmentTime || '').trim().slice(0, 16);
      const combined = `${appointmentDate} ${appointmentTime}`.trim();
      if (combined) {
        const parsedTs = parseScheduledTimestamp(combined);
        if (!parsedTs) {
          sendJson(res, 400, { ok: false, error: 'Invalid appointment date or time.' });
          return;
        }
        scheduledAt = parsedTs;
      }
      const staffName =
        typeof rawPayload.staffName === 'string' && rawPayload.staffName.trim()
          ? rawPayload.staffName.trim().slice(0, 100)
          : undefined;

      const resolvedServiceName = String(matchedService?.name || reqServiceName || 'Consultation').slice(0, 100);
      title = title || `${resolvedServiceName} · ${customerName}`;
      cleanPayload = {
        referenceCode: refCode,
        ...(matchedService?.id ? { serviceId: String(matchedService.id) } : {}),
        serviceName: resolvedServiceName,
        ...(matchedService?.durationMinutes !== undefined
          ? { durationMinutes: Number(matchedService.durationMinutes) || undefined }
          : {}),
        ...(staffName ? { staffName } : {}),
        ...(appointmentDate ? { appointmentDate } : {}),
        ...(appointmentTime ? { appointmentTime } : {}),
        ...(cleanOptionalNotes ? { notes: cleanOptionalNotes } : {}),
      };
    } else if (recordType === 'student_enrollment') {
      refCode = buildRefCode('STU', subdomain, attemptId);
      const courses = Array.isArray(bw.courses) ? bw.courses : [];
      const reqCourseId = String(rawPayload.courseId || '').trim();
      const reqCourseTitle = String(rawPayload.courseTitle || '').trim();

      let matchedCourse: any = null;
      if (courses.length > 0 || reqCourseId) {
        matchedCourse = reqCourseId
          ? courses.find((c: any) => c && String(c.id || '') === reqCourseId)
          : courses.find((c: any) => c && String(c.title || '') === reqCourseTitle);
        if (!matchedCourse || matchedCourse.available === false) {
          sendJson(res, 400, { ok: false, error: 'Selected course does not match an active catalog course.' });
          return;
        }
      }

      const reqBatchId = String(rawPayload.batchId || '').trim();
      const batches = Array.isArray(bw.batches) ? bw.batches : [];
      let matchedBatch: any = null;
      if (reqBatchId && batches.length > 0) {
        matchedBatch = batches.find((b: any) => b && String(b.id || '') === reqBatchId);
        if (!matchedBatch) {
          sendJson(res, 400, { ok: false, error: 'Selected batch does not exist.' });
          return;
        }
      }

      const courseFee = matchedCourse ? Number(matchedCourse.feeAmount) : 0;
      if (!Number.isFinite(courseFee) || courseFee < 0) {
        sendJson(res, 400, { ok: false, error: 'Invalid course fee in storefront catalog.' });
        return;
      }
      computedAmount = courseFee;
      paymentStatus = computedAmount === 0 ? 'not_required' : 'pending';

      const guardianPhone =
        typeof rawPayload.guardianPhone === 'string' && rawPayload.guardianPhone.trim()
          ? rawPayload.guardianPhone.trim().slice(0, 40)
          : undefined;
      const resolvedCourseTitle = String(matchedCourse?.title || reqCourseTitle || 'Course Enrollment').slice(0, 120);
      title = title || `${customerName} · ${resolvedCourseTitle}`;
      cleanPayload = {
        referenceCode: refCode,
        studentCode: refCode,
        ...(matchedCourse?.id ? { courseId: String(matchedCourse.id) } : {}),
        courseTitle: resolvedCourseTitle,
        ...(matchedBatch?.id ? { batchId: String(matchedBatch.id) } : {}),
        ...(matchedBatch?.batchName
          ? { batchName: String(matchedBatch.batchName).slice(0, 100) }
          : typeof rawPayload.batchName === 'string' && rawPayload.batchName.trim()
            ? { batchName: rawPayload.batchName.trim().slice(0, 100) }
            : {}),
        ...(guardianPhone ? { guardianPhone } : {}),
        feeTotal: computedAmount,
        feePaid: 0,
        feeStatus: computedAmount > 0 ? 'unpaid' : 'paid',
        ...(cleanOptionalNotes ? { notes: cleanOptionalNotes } : {}),
      };
    } else if (recordType === 'site_visit') {
      refCode = buildRefCode('VIS', subdomain, attemptId);
      initialStatus = 'requested';
      paymentStatus = 'not_required';
      const properties = Array.isArray(bw.properties) ? bw.properties : [];
      const reqPropertyId = String(rawPayload.propertyId || '').trim();
      const reqPropertyTitle = String(rawPayload.propertyTitle || '').trim();
      let matchedProperty: any = null;
      if (properties.length > 0 || reqPropertyId) {
        matchedProperty = reqPropertyId
          ? properties.find((p: any) => p && String(p.id || '') === reqPropertyId)
          : properties.find((p: any) => p && String(p.title || '') === reqPropertyTitle);
        if (!matchedProperty) {
          sendJson(res, 400, { ok: false, error: 'Selected property listing does not exist.' });
          return;
        }
      }

      const preferredDate = String(rawPayload.preferredDate || '').trim().slice(0, 32);
      const preferredTime = String(rawPayload.preferredTime || '').trim().slice(0, 16);
      const combined = `${preferredDate} ${preferredTime}`.trim();
      if (combined) {
        const parsedTs = parseScheduledTimestamp(combined);
        if (!parsedTs) {
          sendJson(res, 400, { ok: false, error: 'Invalid preferred date or time.' });
          return;
        }
        scheduledAt = parsedTs;
      }
      const agentName =
        typeof rawPayload.agentName === 'string' && rawPayload.agentName.trim()
          ? rawPayload.agentName.trim().slice(0, 100)
          : undefined;
      const resolvedPropertyTitle = String(matchedProperty?.title || reqPropertyTitle || 'Property').slice(0, 100);
      title = title || `Site Visit · ${resolvedPropertyTitle}`;
      cleanPayload = {
        referenceCode: refCode,
        ...(matchedProperty?.id ? { propertyId: String(matchedProperty.id) } : {}),
        propertyTitle: resolvedPropertyTitle,
        ...(agentName ? { agentName } : {}),
        ...(preferredDate ? { preferredDate } : {}),
        ...(preferredTime ? { preferredTime } : {}),
        ...(cleanOptionalNotes ? { notes: cleanOptionalNotes } : {}),
      };
    } else if (recordType === 'hotel_reservation') {
      refCode = buildRefCode('HTL', subdomain, attemptId);
      const rooms = Array.isArray(bw.hotelRooms) ? bw.hotelRooms : [];
      const reqRoomId = String(rawPayload.roomId || '').trim();
      const reqRoomName = String(rawPayload.roomName || '').trim();
      let matchedRoom: any = null;
      if (rooms.length > 0 || reqRoomId) {
        matchedRoom = reqRoomId
          ? rooms.find((r: any) => r && String(r.id || '') === reqRoomId)
          : rooms.find((r: any) => r && String(r.name || '') === reqRoomName);
        if (!matchedRoom || matchedRoom.available === false) {
          sendJson(res, 400, { ok: false, error: 'Selected room does not match an available catalog room.' });
          return;
        }
      }

      const checkInDate = String(rawPayload.checkInDate || '').trim().slice(0, 32);
      const checkOutDate = String(rawPayload.checkOutDate || '').trim().slice(0, 32);
      const inMs = Date.parse(checkInDate);
      const outMs = Date.parse(checkOutDate);
      if (!Number.isFinite(inMs) || !Number.isFinite(outMs) || outMs <= inMs) {
        sendJson(res, 400, { ok: false, error: 'Check-out date must be after check-in date.' });
        return;
      }
      const nights = Math.round((outMs - inMs) / 86400000);
      if (!Number.isInteger(nights) || nights < 1 || nights > 60) {
        sendJson(res, 400, { ok: false, error: 'Stay duration must be between 1 and 60 nights.' });
        return;
      }

      let guestsCount = 1;
      if (rawPayload.guestsCount !== undefined && rawPayload.guestsCount !== null) {
        const parsedGuests = Number(rawPayload.guestsCount);
        if (
          typeof rawPayload.guestsCount === 'boolean' ||
          !Number.isInteger(parsedGuests) ||
          parsedGuests < 1 ||
          parsedGuests > 20
        ) {
          sendJson(res, 400, { ok: false, error: 'Guests count must be an integer between 1 and 20.' });
          return;
        }
        guestsCount = parsedGuests;
      }

      const nightlyRate = matchedRoom ? Number(matchedRoom.nightlyRate) : 0;
      if (!Number.isFinite(nightlyRate) || nightlyRate < 0) {
        sendJson(res, 400, { ok: false, error: 'Invalid room pricing in storefront catalog.' });
        return;
      }
      computedAmount = nightlyRate * nights;
      paymentStatus = computedAmount === 0 ? 'not_required' : 'pending';
      scheduledAt = checkInDate;

      const resolvedRoomName = String(matchedRoom?.name || reqRoomName || 'Room Stay').slice(0, 100);
      const specialRequests =
        typeof rawPayload.specialRequests === 'string' && rawPayload.specialRequests.trim()
          ? rawPayload.specialRequests.trim().slice(0, 500)
          : undefined;
      title = title || `${resolvedRoomName} (${nights} nights) · ${customerName}`;
      cleanPayload = {
        referenceCode: refCode,
        bookingCode: refCode,
        ...(matchedRoom?.id ? { roomId: String(matchedRoom.id) } : {}),
        roomName: resolvedRoomName,
        checkInDate,
        checkOutDate,
        nights,
        guestsCount,
        ...(specialRequests ? { specialRequests } : {}),
      };
    } else if (recordType === 'repair_job') {
      refCode = buildRefCode('JOB', subdomain, attemptId);
      initialStatus = 'checked_in';
      const services = Array.isArray(bw.serviceOfferings) ? bw.serviceOfferings : [];
      const reqServiceId = String(rawPayload.serviceId || '').trim();
      const reqServiceRequested = String(rawPayload.serviceRequested || '').trim();

      let matchedService: any = null;
      if (services.length > 0 || reqServiceId) {
        matchedService = reqServiceId
          ? services.find((s: any) => s && String(s.id || '') === reqServiceId)
          : services.find((s: any) => s && String(s.name || '') === reqServiceRequested);
        if (!matchedService || matchedService.available === false) {
          sendJson(res, 400, { ok: false, error: 'Selected repair service does not match an available catalog offering.' });
          return;
        }
      }

      const servicePrice = matchedService ? Number(matchedService.price) : 0;
      if (!Number.isFinite(servicePrice) || servicePrice < 0) {
        sendJson(res, 400, { ok: false, error: 'Invalid repair service pricing in storefront catalog.' });
        return;
      }
      computedAmount = servicePrice;
      paymentStatus = computedAmount === 0 ? 'not_required' : 'pending';

      const scheduledDateRaw = String(rawPayload.scheduledDate || '').trim().slice(0, 32);
      if (scheduledDateRaw) {
        const parsedTs = parseScheduledTimestamp(scheduledDateRaw);
        if (!parsedTs) {
          sendJson(res, 400, { ok: false, error: 'Invalid scheduled service date.' });
          return;
        }
        scheduledAt = parsedTs;
      }

      const vehicleMakeModel = String(rawPayload.vehicleMakeModel || 'Vehicle').trim().slice(0, 80) || 'Vehicle';
      const plateNumber =
        typeof rawPayload.plateNumber === 'string' && rawPayload.plateNumber.trim()
          ? rawPayload.plateNumber.trim().slice(0, 32)
          : undefined;
      title = title || `${refCode} · ${vehicleMakeModel.slice(0, 60)}`;
      cleanPayload = {
        referenceCode: refCode,
        jobNumber: refCode,
        vehicleMakeModel,
        ...(plateNumber ? { plateNumber } : {}),
        ...(matchedService?.id ? { serviceId: String(matchedService.id) } : {}),
        serviceRequested: String(matchedService?.name || reqServiceRequested || 'Inspection').slice(0, 120),
        ...(scheduledDateRaw ? { scheduledDate: scheduledDateRaw } : {}),
        ...(cleanOptionalNotes ? { notes: cleanOptionalNotes } : {}),
      };
    } else {
      refCode = buildRefCode('SUB', subdomain, attemptId);
      initialStatus = 'new';
      paymentStatus = 'not_required';
      const submissionType = String(rawPayload.submissionType || 'Custom Request').trim().slice(0, 100);
      const rawFields =
        rawPayload.fields && typeof rawPayload.fields === 'object' && !Array.isArray(rawPayload.fields)
          ? (rawPayload.fields as Record<string, unknown>)
          : {};
      const safeFields: Record<string, string | number | boolean> = {};
      for (const [k, v] of Object.entries(rawFields).slice(0, 30)) {
        const cleanKey = String(k || '').trim().slice(0, 64);
        if (!cleanKey || FORBIDDEN_CUSTOM_FIELD_KEYS.has(cleanKey.toLowerCase())) continue;
        if (typeof v === 'string') {
          safeFields[cleanKey] = v.trim().slice(0, 500);
        } else if (typeof v === 'number' && Number.isFinite(v)) {
          safeFields[cleanKey] = v;
        } else if (typeof v === 'boolean') {
          safeFields[cleanKey] = v;
        }
      }
      title = title || `${submissionType} · ${customerName}`;
      cleanPayload = {
        referenceCode: refCode,
        submissionType,
        fields: safeFields,
      };
    }

    // Check existing record by idempotency key (return minimal non-PII duplicate acknowledgement only)
    const existingResp = await fetch(
      `${supabaseUrl}/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&idempotency_key=eq.${encodeURIComponent(attemptId)}&select=id,payload&limit=1`,
      { method: 'GET', headers: adminHeaders }
    );
    if (!existingResp.ok) {
      sendJson(res, 502, { ok: false, error: 'Unable to verify submission uniqueness right now.' });
      return;
    }
    const existingRows = (await existingResp.json().catch(() => [])) as any[];
    if (Array.isArray(existingRows) && existingRows[0]?.id) {
      const existingRefCode =
        existingRows[0]?.payload && typeof existingRows[0].payload.referenceCode === 'string'
          ? String(existingRows[0].payload.referenceCode)
          : refCode;
      sendJson(res, 200, {
        ok: true,
        duplicatePrevented: true,
        referenceCode: existingRefCode,
      });
      return;
    }

    const insertResp = await fetch(`${supabaseUrl}/rest/v1/business_module_records`, {
      method: 'POST',
      headers: { ...adminHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({
        website_id: websiteId,
        store_id: storeId,
        record_type: recordType,
        status: initialStatus,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail || null,
        title,
        scheduled_at: scheduledAt,
        amount: computedAmount,
        payment_status: paymentStatus,
        idempotency_key: attemptId,
        payload: cleanPayload,
      }),
    });

    if (!insertResp.ok) {
      let dbCode = '';
      try {
        const errBody = await insertResp.text();
        const parsed = errBody ? (JSON.parse(errBody) as { code?: unknown }) : null;
        if (parsed && typeof parsed.code === 'string') dbCode = parsed.code.trim();
      } catch {
        // Ignore parse error
      }

      if (dbCode === '23505' || (insertResp.status === 409 && !dbCode)) {
        const raceResp = await fetch(
          `${supabaseUrl}/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&idempotency_key=eq.${encodeURIComponent(attemptId)}&select=id,payload&limit=1`,
          { method: 'GET', headers: adminHeaders }
        );
        if (raceResp.ok) {
          const raceRows = (await raceResp.json().catch(() => [])) as any[];
          if (Array.isArray(raceRows) && raceRows[0]?.id) {
            const raceRefCode =
              raceRows[0]?.payload && typeof raceRows[0].payload.referenceCode === 'string'
                ? String(raceRows[0].payload.referenceCode)
                : refCode;
            sendJson(res, 200, {
              ok: true,
              duplicatePrevented: true,
              referenceCode: raceRefCode,
            });
            return;
          }
        }
        sendJson(res, 409, { ok: false, error: 'Duplicate submission conflict.' });
        return;
      }

      if (
        dbCode === '23503' ||
        dbCode === '23514' ||
        dbCode === '22P02' ||
        dbCode === '22007' ||
        dbCode === '23502' ||
        (insertResp.status >= 400 && insertResp.status < 500)
      ) {
        sendJson(res, 400, { ok: false, error: 'Submitted operational request failed validation.' });
        return;
      }

      sendJson(res, 502, { ok: false, error: 'Unable to persist operational request.' });
      return;
    }

    const insertedRows = (await insertResp.json().catch(() => [])) as any[];
    const savedRecord = Array.isArray(insertedRows) ? insertedRows[0] : null;
    if (!savedRecord || !savedRecord.id) {
      sendJson(res, 502, { ok: false, error: 'Unable to confirm saved operational request.' });
      return;
    }

    // Non-fatal CRM lead sync in public.customers after verified operational record persistence
    if (customerPhone) {
      try {
        const custResp = await fetch(
          `${supabaseUrl}/rest/v1/customers?store_id=eq.${encodeURIComponent(storeId)}&phone=eq.${encodeURIComponent(customerPhone)}&limit=1&select=id`,
          { method: 'GET', headers: adminHeaders }
        );
        const existingCust = custResp.ok ? ((await custResp.json()) as any[]) : [];
        if (!Array.isArray(existingCust) || existingCust.length === 0) {
          await fetch(`${supabaseUrl}/rest/v1/customers`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
              store_id: storeId,
              name: customerName,
              phone: customerPhone,
              email: customerEmail || null,
              address: String(cleanPayload.deliveryAddress || ''),
              city: '',
              orders_count: recordType === 'kitchen_order' ? 1 : 0,
              total_spent: computedAmount,
              notes: `Website ${recordType.replace(/_/g, ' ')}: ${title}`,
            }),
          });
        }
      } catch {
        // Non-fatal CRM lead sync
      }
    }

    sendJson(res, 201, {
      ok: true,
      referenceCode: refCode,
      record: savedRecord,
    });
  } catch {
    sendJson(res, 500, { ok: false, error: 'An error occurred processing your request.' });
  }
}
