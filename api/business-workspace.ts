import type { IncomingMessage, ServerResponse } from 'http';

interface RequestWithQuery extends IncomingMessage {
  query?: Record<string, string>;
  body?: unknown;
  url?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_RECORD_TYPES = new Set([
  'table_reservation',
  'kitchen_order',
  'appointment',
  'student_enrollment',
  'attendance_log',
  'site_visit',
  'hotel_reservation',
  'repair_job',
  'custom_submission',
]);

const ALLOWED_PAYMENT_STATUS = new Set(['pending', 'partial', 'paid', 'not_required']);
const READ_ACCESS_ROLES = new Set(['owner', 'admin', 'manager', 'staff']);
const MANAGE_ACCESS_ROLES = new Set(['owner', 'admin', 'manager']);
const WORKSPACE_RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();

export function resetBusinessWorkspaceRateLimitsForTests(): void {
  WORKSPACE_RATE_BUCKETS.clear();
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

async function consumeWorkspaceRateBucket(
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
      // Fallback to bounded per-instance sliding bucket on transient Upstash errors
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (WORKSPACE_RATE_BUCKETS.size >= 5000) {
    for (const [k, v] of WORKSPACE_RATE_BUCKETS.entries()) {
      if (v.resetAt <= now) WORKSPACE_RATE_BUCKETS.delete(k);
    }
    if (WORKSPACE_RATE_BUCKETS.size >= 5000) {
      const oldestKey = WORKSPACE_RATE_BUCKETS.keys().next().value;
      if (oldestKey) WORKSPACE_RATE_BUCKETS.delete(oldestKey);
    }
  }
  const existing = WORKSPACE_RATE_BUCKETS.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    WORKSPACE_RATE_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: windowSec };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= maxReq,
    retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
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

async function readJsonBody(req: RequestWithQuery): Promise<Record<string, any> | null> {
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
      if (total > 131072) {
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

async function mapPostgrestError(
  resp: Response,
  fallbackError: string
): Promise<{ statusCode: number; error: string }> {
  let code = '';
  try {
    const raw = await resp.text();
    if (raw) {
      const parsed = JSON.parse(raw) as { code?: unknown };
      if (parsed && typeof parsed === 'object' && typeof parsed.code === 'string') {
        code = parsed.code.trim();
      }
    }
  } catch {
    // Ignore parse failure
  }

  if (code === '23505') {
    return { statusCode: 409, error: 'Duplicate operational record conflict.' };
  }
  if (code === '23503' || code === '23514' || code === '22P02' || code === '22007' || code === '23502') {
    return { statusCode: 400, error: fallbackError };
  }
  if (code === '42501' || resp.status === 401 || resp.status === 403) {
    return { statusCode: 403, error: 'Forbidden: You do not have permission for this database operation.' };
  }
  if (resp.status >= 400 && resp.status < 500) {
    return { statusCode: resp.status, error: fallbackError };
  }
  return { statusCode: 502, error: fallbackError };
}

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
    `${supabaseUrl}/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(websiteId)}&select=id,user_id,store_id&limit=1`,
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
          error: 'Unauthorized: Inactive or pending store members cannot access workspace records.',
        };
      }
      const memberRole = String(memRow.role || '').trim().toLowerCase();
      if (requiredAccess === 'read' && READ_ACCESS_ROLES.has(memberRole)) {
        return { allowed: true, statusCode: 200, siteRow };
      }
      if (requiredAccess === 'write' && MANAGE_ACCESS_ROLES.has(memberRole)) {
        return { allowed: true, statusCode: 200, siteRow };
      }
      if (READ_ACCESS_ROLES.has(memberRole)) {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Forbidden: Only store owners and managers can create, update, or delete workspace records.',
        };
      }
    }
  }

  return {
    allowed: false,
    statusCode: 403,
    error: 'Unauthorized: You do not have permission to access workspace records for this website.',
  };
}

function mapDbRecord(row: any) {
  return {
    id: String(row.id),
    websiteId: String(row.website_id || row.websiteId || ''),
    storeId: String(row.store_id || row.storeId || ''),
    recordType: String(row.record_type || row.recordType || 'custom_submission'),
    status: String(row.status || 'pending'),
    customerName: row.customer_name ?? row.customerName ?? undefined,
    customerPhone: row.customer_phone ?? row.customerPhone ?? undefined,
    customerEmail: row.customer_email ?? row.customerEmail ?? undefined,
    title: String(row.title || ''),
    scheduledAt: row.scheduled_at ?? row.scheduledAt ?? undefined,
    amount: Number(row.amount || 0),
    paymentStatus: String(row.payment_status || row.paymentStatus || 'pending'),
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
    createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
    updatedAt: row.updated_at || row.updatedAt || undefined,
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
    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) {
      res.setHeader('Allow', 'GET, POST, PATCH, DELETE, OPTIONS');
      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
      return;
    }

    const clientIp = getClientIp(req);
    const preAuthHeader = String(req.headers.authorization || '').trim();
    const hasBearerShape =
      preAuthHeader.toLowerCase().startsWith('bearer ') && preAuthHeader.slice(7).trim().length >= 20;
    const preAuthRl = await consumeWorkspaceRateBucket(
      hasBearerShape ? `rl:business-workspace:ip:${clientIp}` : `rl:business-workspace:unauth:${clientIp}`,
      hasBearerShape ? 180 : 30,
      60
    );
    if (!preAuthRl.allowed) {
      res.setHeader('Retry-After', String(preAuthRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: preAuthRl.retryAfterSec,
        error: `Too many workspace requests. Please wait ${preAuthRl.retryAfterSec}s.`,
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
    if (!bearerToken) {
      sendJson(res, 401, { ok: false, error: 'Authentication required.' });
      return;
    }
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
    const userRl = await consumeWorkspaceRateBucket(
      `rl:business-workspace:user:${authUserId}:${opBucket}`,
      opBucket === 'read' ? 90 : 45,
      60
    );
    if (!userRl.allowed) {
      res.setHeader('Retry-After', String(userRl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: userRl.retryAfterSec,
        error: `Too many workspace ${opBucket} requests. Please wait ${userRl.retryAfterSec}s.`,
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

    const parsedUrl = new URL(req.url || '/', 'http://localhost');

    if (method === 'GET') {
      const websiteId = String(parsedUrl.searchParams.get('websiteId') || '').trim();
      const recordType = String(parsedUrl.searchParams.get('recordType') || '').trim();
      if (!UUID_REGEX.test(websiteId)) {
        sendJson(res, 400, { ok: false, error: 'Valid websiteId query parameter is required.' });
        return;
      }
      if (recordType && !ALLOWED_RECORD_TYPES.has(recordType)) {
        sendJson(res, 400, { ok: false, error: 'Invalid recordType filter.' });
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

      const authoritativeStoreId = String(authCheck.siteRow.store_id || '').trim();
      if (!UUID_REGEX.test(authoritativeStoreId)) {
        sendJson(res, 409, {
          ok: false,
          code: 'WEBSITE_STORE_NOT_LINKED',
          error: 'Website is not linked to an active store.',
        });
        return;
      }

      const filterType = recordType ? `&record_type=eq.${encodeURIComponent(recordType)}` : '';
      const tableResp = await fetch(
        `${supabaseUrl}/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&store_id=eq.${encodeURIComponent(authoritativeStoreId)}${filterType}&order=created_at.desc&limit=250`,
        { method: 'GET', headers: dbHeaders }
      );

      if (!tableResp.ok) {
        const mapped = await mapPostgrestError(tableResp, 'Failed to fetch operational workspace records.');
        sendJson(res, mapped.statusCode, { ok: false, error: mapped.error });
        return;
      }

      const rows = (await tableResp.json()) as any[];
      sendJson(res, 200, {
        ok: true,
        source: 'table',
        records: (Array.isArray(rows) ? rows : []).map(mapDbRecord),
      });
      return;
    }

    const body = await readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON request body.' });
      return;
    }

    const websiteId = String(body.websiteId || parsedUrl.searchParams.get('websiteId') || '').trim();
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

    const authoritativeStoreId = String(authCheck.siteRow.store_id || '').trim();
    if (!UUID_REGEX.test(authoritativeStoreId)) {
      sendJson(res, 409, {
        ok: false,
        code: 'WEBSITE_STORE_NOT_LINKED',
        error: 'Website is not linked to a valid store.',
      });
      return;
    }

    if (body.storeId !== undefined && body.storeId !== null && String(body.storeId).trim() !== '') {
      const requestedStoreId = String(body.storeId).trim();
      if (!UUID_REGEX.test(requestedStoreId)) {
        sendJson(res, 400, { ok: false, error: 'Invalid storeId format.' });
        return;
      }
      if (requestedStoreId !== authoritativeStoreId) {
        sendJson(res, 403, {
          ok: false,
          code: 'STORE_WEBSITE_MISMATCH',
          error: 'Provided storeId does not match the authorized website store.',
        });
        return;
      }
    }

    if (method === 'POST') {
      const recordType = String(body.recordType || '').trim();
      if (!ALLOWED_RECORD_TYPES.has(recordType)) {
        sendJson(res, 400, { ok: false, error: 'Invalid recordType.' });
        return;
      }
      const title = String(body.title || '').trim().slice(0, 160);
      if (!title) {
        sendJson(res, 400, { ok: false, error: 'Title is required.' });
        return;
      }

      if (body.status !== undefined && (typeof body.status !== 'string' || !body.status.trim())) {
        sendJson(res, 400, { ok: false, error: 'Invalid status value.' });
        return;
      }
      const status = body.status !== undefined ? body.status.trim().slice(0, 40) : 'pending';

      let paymentStatus = 'pending';
      if (body.paymentStatus !== undefined && body.paymentStatus !== null) {
        if (!ALLOWED_PAYMENT_STATUS.has(String(body.paymentStatus))) {
          sendJson(res, 400, { ok: false, error: 'Invalid paymentStatus value.' });
          return;
        }
        paymentStatus = String(body.paymentStatus);
      }

      let amount = 0;
      if (body.amount !== undefined && body.amount !== null) {
        if (typeof body.amount === 'boolean' || (typeof body.amount === 'string' && !body.amount.trim())) {
          sendJson(res, 400, { ok: false, error: 'Amount must be a finite non-negative number.' });
          return;
        }
        const parsedAmount = Number(body.amount);
        if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
          sendJson(res, 400, { ok: false, error: 'Amount must be a finite non-negative number.' });
          return;
        }
        amount = parsedAmount;
      }

      const customerName = body.customerName ? String(body.customerName).trim().slice(0, 120) : null;
      const customerPhone = body.customerPhone ? String(body.customerPhone).trim().slice(0, 40) : null;
      const customerEmail = body.customerEmail ? String(body.customerEmail).trim().slice(0, 160) : null;

      let scheduledAt: string | null = null;
      if (body.scheduledAt !== undefined && body.scheduledAt !== null) {
        if (typeof body.scheduledAt !== 'string') {
          sendJson(res, 400, { ok: false, error: 'Invalid scheduledAt value.' });
          return;
        }
        const trimmedScheduled = body.scheduledAt.trim().slice(0, 64);
        if (trimmedScheduled) {
          if (!Number.isFinite(Date.parse(trimmedScheduled))) {
            sendJson(res, 400, { ok: false, error: 'scheduledAt must be a valid timestamp.' });
            return;
          }
          scheduledAt = trimmedScheduled;
        }
      }

      if (
        body.payload !== undefined &&
        body.payload !== null &&
        (typeof body.payload !== 'object' || Array.isArray(body.payload))
      ) {
        sendJson(res, 400, { ok: false, error: 'payload must be a JSON object.' });
        return;
      }
      const payloadObj = body.payload && typeof body.payload === 'object' ? body.payload : {};

      const insertResp = await fetch(`${supabaseUrl}/rest/v1/business_module_records`, {
        method: 'POST',
        headers: { ...dbHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({
          website_id: websiteId,
          store_id: authoritativeStoreId,
          record_type: recordType,
          status,
          customer_name: customerName,
          customer_phone: customerPhone,
          customer_email: customerEmail,
          title,
          scheduled_at: scheduledAt,
          amount,
          payment_status: paymentStatus,
          payload: payloadObj,
        }),
      });

      if (!insertResp.ok) {
        const mapped = await mapPostgrestError(insertResp, 'Failed to create operational workspace record.');
        sendJson(res, mapped.statusCode, { ok: false, error: mapped.error });
        return;
      }

      const rows = (await insertResp.json().catch(() => [])) as any[];
      if (!Array.isArray(rows) || !rows[0]?.id) {
        sendJson(res, 502, { ok: false, error: 'Failed to confirm persisted workspace record.' });
        return;
      }

      sendJson(res, 201, {
        ok: true,
        source: 'table',
        record: mapDbRecord(rows[0]),
      });
      return;
    }

    const recordId = String(body.id || parsedUrl.searchParams.get('id') || '').trim();
    if (!UUID_REGEX.test(recordId)) {
      sendJson(res, 400, { ok: false, error: 'Valid record id is required.' });
      return;
    }

    const existingResp = await fetch(
      `${supabaseUrl}/rest/v1/business_module_records?id=eq.${encodeURIComponent(recordId)}&select=id,website_id,store_id,record_type&limit=1`,
      { method: 'GET', headers: dbHeaders }
    );
    if (!existingResp.ok) {
      const mapped = await mapPostgrestError(existingResp, 'Failed to verify existing workspace record.');
      sendJson(res, mapped.statusCode, { ok: false, error: mapped.error });
      return;
    }
    const existingRows = (await existingResp.json().catch(() => [])) as any[];
    const existingRow = Array.isArray(existingRows) ? existingRows[0] : null;
    if (!existingRow || !existingRow.id) {
      sendJson(res, 404, { ok: false, error: 'Record not found.' });
      return;
    }
    if (
      String(existingRow.website_id || '').trim() !== websiteId ||
      String(existingRow.store_id || '').trim() !== authoritativeStoreId
    ) {
      sendJson(res, 403, {
        ok: false,
        error: 'Forbidden: Record does not belong to the authorized website and store.',
      });
      return;
    }

    if (method === 'PATCH') {
      const patchBody: Record<string, any> = {};

      if (body.recordType !== undefined && String(body.recordType).trim() !== String(existingRow.record_type || '')) {
        sendJson(res, 400, { ok: false, error: 'recordType cannot be altered.' });
        return;
      }
      if (body.status !== undefined) {
        if (typeof body.status !== 'string' || !body.status.trim()) {
          sendJson(res, 400, { ok: false, error: 'Invalid status value.' });
          return;
        }
        patchBody.status = body.status.trim().slice(0, 40);
      }
      if (body.paymentStatus !== undefined) {
        if (!ALLOWED_PAYMENT_STATUS.has(String(body.paymentStatus))) {
          sendJson(res, 400, { ok: false, error: 'Invalid paymentStatus value.' });
          return;
        }
        patchBody.payment_status = String(body.paymentStatus);
      }
      if (body.scheduledAt !== undefined) {
        if (body.scheduledAt === null || (typeof body.scheduledAt === 'string' && !body.scheduledAt.trim())) {
          patchBody.scheduled_at = null;
        } else if (typeof body.scheduledAt === 'string') {
          const trimmedScheduled = body.scheduledAt.trim().slice(0, 64);
          if (!Number.isFinite(Date.parse(trimmedScheduled))) {
            sendJson(res, 400, { ok: false, error: 'scheduledAt must be a valid timestamp.' });
            return;
          }
          patchBody.scheduled_at = trimmedScheduled;
        } else {
          sendJson(res, 400, { ok: false, error: 'Invalid scheduledAt value.' });
          return;
        }
      }
      if (body.amount !== undefined) {
        if (
          body.amount === null ||
          typeof body.amount === 'boolean' ||
          (typeof body.amount === 'string' && !body.amount.trim())
        ) {
          sendJson(res, 400, { ok: false, error: 'Amount must be a finite non-negative number.' });
          return;
        }
        const parsedAmount = Number(body.amount);
        if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
          sendJson(res, 400, { ok: false, error: 'Amount must be a finite non-negative number.' });
          return;
        }
        patchBody.amount = parsedAmount;
      }
      if (body.payload !== undefined) {
        if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
          sendJson(res, 400, { ok: false, error: 'payload must be a JSON object.' });
          return;
        }
        patchBody.payload = body.payload;
      }

      if (Object.keys(patchBody).length === 0) {
        sendJson(res, 400, { ok: false, error: 'No valid update fields provided.' });
        return;
      }

      const tablePatchResp = await fetch(
        `${supabaseUrl}/rest/v1/business_module_records?id=eq.${encodeURIComponent(recordId)}&website_id=eq.${encodeURIComponent(websiteId)}&store_id=eq.${encodeURIComponent(authoritativeStoreId)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=representation' },
          body: JSON.stringify(patchBody),
        }
      );

      if (!tablePatchResp.ok) {
        const mapped = await mapPostgrestError(tablePatchResp, 'Failed to update operational workspace record.');
        sendJson(res, mapped.statusCode, { ok: false, error: mapped.error });
        return;
      }

      const updatedRows = (await tablePatchResp.json().catch(() => [])) as any[];
      if (!Array.isArray(updatedRows) || !updatedRows[0]?.id) {
        sendJson(res, 404, { ok: false, error: 'Record not found.' });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        source: 'table',
        record: mapDbRecord(updatedRows[0]),
      });
      return;
    }

    if (method === 'DELETE') {
      const delResp = await fetch(
        `${supabaseUrl}/rest/v1/business_module_records?id=eq.${encodeURIComponent(recordId)}&website_id=eq.${encodeURIComponent(websiteId)}&store_id=eq.${encodeURIComponent(authoritativeStoreId)}`,
        {
          method: 'DELETE',
          headers: { ...dbHeaders, Prefer: 'return=representation' },
        }
      );

      if (!delResp.ok) {
        const mapped = await mapPostgrestError(delResp, 'Failed to delete operational workspace record.');
        sendJson(res, mapped.statusCode, { ok: false, error: mapped.error });
        return;
      }

      const deletedRows = (await delResp.json().catch(() => [])) as any[];
      const verifiedDeleted =
        Array.isArray(deletedRows) &&
        deletedRows.some((row) => String(row?.id || '').trim() === recordId);
      if (!verifiedDeleted) {
        sendJson(res, 404, { ok: false, error: 'Record not found or not deleted.' });
        return;
      }

      sendJson(res, 200, { ok: true, deletedId: recordId });
    }
  } catch {
    sendJson(res, 500, { ok: false, error: 'Unexpected error handling workspace request.' });
  }
}
