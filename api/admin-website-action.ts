import type { IncomingMessage, ServerResponse } from 'http';
import { createClient } from '@supabase/supabase-js';

interface RequestWithBody extends IncomingMessage {
  body?: unknown;
  url?: string;
}

type AdminWebsiteAction =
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

export const STORAGE_LEASE_TTL_MS = 120_000;
export const STORAGE_VERIFY_RPC_TIMEOUT_MS = 15_000;
export const STORAGE_LIST_TIMEOUT_MS = 15_000;
export const STORAGE_DELETE_TIMEOUT_MS = 20_000;
export const STORAGE_DELETE_SAFETY_MARGIN_MS = 10_000;
export const STORAGE_MIN_LEASE_FOR_DELETE_MS = 30_000;
export const STORAGE_RECORD_RPC_TIMEOUT_MS = 12_000;

export function computeEffectiveDeleteTimeoutMs(
  localLeaseDeadlineMs: number | null | undefined,
  nowMs = Date.now()
): { allowed: boolean; timeoutMs: number; remainingLeaseMs: number | null } {
  if (
    typeof localLeaseDeadlineMs !== 'number' ||
    !Number.isFinite(localLeaseDeadlineMs) ||
    typeof nowMs !== 'number' ||
    !Number.isFinite(nowMs)
  ) {
    return { allowed: false, timeoutMs: 0, remainingLeaseMs: null };
  }
  const remainingLeaseMs = localLeaseDeadlineMs - nowMs;
  if (remainingLeaseMs < STORAGE_MIN_LEASE_FOR_DELETE_MS) {
    return { allowed: false, timeoutMs: 0, remainingLeaseMs };
  }
  const timeoutMs = Math.min(
    STORAGE_DELETE_TIMEOUT_MS,
    Math.max(1_000, remainingLeaseMs - STORAGE_DELETE_SAFETY_MARGIN_MS)
  );
  return { allowed: true, timeoutMs, remainingLeaseMs };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTHORIZED_ADMIN_EMAIL = 'official.amaas.dev@gmail.com';
const ALLOWED_ADMIN_EXACT_ORIGINS = new Set([
  'https://amaas.xyz',
  'https://app.amaas.xyz',
  'https://www.amaas.xyz',
  'https://staging.amaas.xyz',
]);
const SINGLE_LABEL_SUBDOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const ADMIN_ACTION_RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();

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

export function isAllowedAdminOrigin(originRaw: string): boolean {
  const origin = String(originRaw || '').trim();
  if (!origin || origin === '*') return false;
  if (ALLOWED_ADMIN_EXACT_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.username || parsed.password || parsed.origin !== origin) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:' && parsed.port === '' && host.endsWith('.amaas.xyz')) {
      const sub = host.slice(0, -'.amaas.xyz'.length);
      if (['app', 'admin', 'staging', 'www'].includes(sub)) {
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
    if (!isProd && parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')) {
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

export function resetAdminActionRateLimitsForTests(): void {
  ADMIN_ACTION_RATE_BUCKETS.clear();
}

export function resolveAdminActionRateScope(action: string): {
  bucket: 'read' | 'diagnostics' | 'reverify' | 'payment' | 'lifecycle';
  maxReq: number;
} {
  switch (action) {
    case 'list_erasure_jobs':
    case 'list_storage_cleanups':
      return { bucket: 'read', maxReq: 90 };
    case 'get_erasure_diagnostics':
      return { bucket: 'diagnostics', maxReq: 60 };
    case 'reverify_erasure_job':
    case 'retry_storage_cleanup':
      return { bucket: 'reverify', maxReq: 25 };
    case 'approve_payment':
    case 'reject_payment':
    case 'update_payment_gateway_config':
      return { bucket: 'payment', maxReq: 45 };
    case 'suspend':
    case 'reactivate':
    case 'renew':
    case 'delete':
    default:
      return { bucket: 'lifecycle', maxReq: 25 };
  }
}

async function consumeAdminActionRateBucket(
  bucketKey: string,
  maxReq: number,
  windowSec = 60
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const upstashUrl = String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const upstashToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();

  if (upstashUrl.startsWith('https://') && upstashToken) {
    try {
      const resp = await fetchWithTimeout(
        `${upstashUrl}/pipeline`,
        {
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
        },
        3_000
      );
      if (resp.ok) {
        const resArr = (await resp.json()) as Array<{ result?: number }>;
        const count = Number(resArr?.[0]?.result || 0);
        const ttl = Math.max(1, Number(resArr?.[2]?.result || windowSec));
        if (count > 0) return { allowed: count <= maxReq, retryAfterSec: ttl };
      }
    } catch {}
  }

  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (ADMIN_ACTION_RATE_BUCKETS.size >= 5000) {
    for (const [k, v] of ADMIN_ACTION_RATE_BUCKETS.entries()) {
      if (v.resetAt <= now) ADMIN_ACTION_RATE_BUCKETS.delete(k);
    }
    if (ADMIN_ACTION_RATE_BUCKETS.size >= 5000) {
      const oldestKey = ADMIN_ACTION_RATE_BUCKETS.keys().next().value;
      if (oldestKey) ADMIN_ACTION_RATE_BUCKETS.delete(oldestKey);
    }
  }
  const existing = ADMIN_ACTION_RATE_BUCKETS.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    ADMIN_ACTION_RATE_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: windowSec };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= maxReq,
    retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

type ReadBodyResult =
  | { kind: 'ok'; body: Record<string, unknown> }
  | { kind: 'unsupported_media_type' }
  | { kind: 'too_large' }
  | { kind: 'invalid_json' };

async function readJsonBody(req: RequestWithBody): Promise<ReadBodyResult> {
  const rawCt = String(req.headers['content-type'] || '').trim().toLowerCase();
  if (rawCt && !rawCt.includes('application/json') && !rawCt.includes('+json')) {
    return { kind: 'unsupported_media_type' };
  }
  const rawContentLen = Number(req.headers['content-length']);
  if (Number.isFinite(rawContentLen) && rawContentLen > 32768) {
    return { kind: 'too_large' };
  }

  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (Array.isArray(req.body)) return { kind: 'invalid_json' };
    return { kind: 'ok', body: req.body as Record<string, unknown> };
  }
  if (typeof req.body === 'string') {
    if (req.body.length > 32768) return { kind: 'too_large' };
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? { kind: 'ok', body: parsed as Record<string, unknown> }
        : { kind: 'invalid_json' };
    } catch {
      return { kind: 'invalid_json' };
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > 32768) {
      return { kind: 'too_large' };
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return { kind: 'invalid_json' };
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { kind: 'ok', body: parsed as Record<string, unknown> }
      : { kind: 'invalid_json' };
  } catch {
    return { kind: 'invalid_json' };
  }
}

function decodeJwtClaims(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const raw = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractSupabaseProjectRef(url: string): string {
  try {
    const parsed = new URL(String(url || '').trim());
    const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1].toLowerCase() : parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

type ResolvedSupabaseServerEnv =
  | {
      ok: true;
      supabaseUrl: string;
      serviceRoleKey: string;
      anonKey: string;
      projectRef: string;
    }
  | {
      ok: false;
      code: 'ADMIN_API_NOT_CONFIGURED' | 'SUPABASE_PROJECT_MISMATCH';
      error: string;
      details?: Record<string, string>;
    };

function resolveSupabaseServerEnv(): ResolvedSupabaseServerEnv {
  const candidates = [
    { name: 'SUPABASE_URL', val: String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '') },
    { name: 'VITE_SUPABASE_URL', val: String(process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '') },
    { name: 'NEXT_PUBLIC_SUPABASE_URL', val: String(process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '') },
  ].filter(
    (entry) =>
      entry.val.startsWith('https://') && entry.val !== 'https://your-project.supabase.co'
  );

  const uniqueRefs = new Set(candidates.map((c) => extractSupabaseProjectRef(c.val)).filter(Boolean));
  if (uniqueRefs.size > 1) {
    return {
      ok: false,
      code: 'SUPABASE_PROJECT_MISMATCH',
      error:
        'Server Supabase URL environment variables point to conflicting projects. Align SUPABASE_URL and VITE_SUPABASE_URL to the same project.',
      details: {
        configuredProjects: Array.from(uniqueRefs).join(','),
      },
    };
  }

  const supabaseUrl =
    (
      process.env.VITE_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (
    !supabaseUrl.startsWith('https://') ||
    supabaseUrl === 'https://your-project.supabase.co' ||
    !serviceRoleKey ||
    serviceRoleKey.includes('your-')
  ) {
    return {
      ok: false,
      code: 'ADMIN_API_NOT_CONFIGURED',
      error: 'Server-side administrative service credentials are not configured.',
    };
  }

  if (serviceRoleKey.startsWith('sb_publishable_')) {
    return {
      ok: false,
      code: 'ADMIN_API_NOT_CONFIGURED',
      error: 'Server-side SUPABASE_SERVICE_ROLE_KEY must not be a publishable or anon key.',
    };
  }

  const urlProjectRef = extractSupabaseProjectRef(supabaseUrl);
  const serviceKeyClaims = decodeJwtClaims(serviceRoleKey);
  if (serviceKeyClaims) {
    const keyRole = typeof serviceKeyClaims.role === 'string' ? serviceKeyClaims.role.trim() : '';
    if (keyRole && keyRole !== 'service_role') {
      return {
        ok: false,
        code: 'ADMIN_API_NOT_CONFIGURED',
        error: 'Server-side SUPABASE_SERVICE_ROLE_KEY must have the service_role claim.',
      };
    }
    const keyRef =
      typeof serviceKeyClaims.ref === 'string' ? serviceKeyClaims.ref.trim().toLowerCase() : '';
    if (keyRef && urlProjectRef && keyRef !== urlProjectRef) {
      return {
        ok: false,
        code: 'SUPABASE_PROJECT_MISMATCH',
        error:
          'Server SUPABASE_SERVICE_ROLE_KEY belongs to a different Supabase project than the configured Supabase URL.',
        details: { urlProjectRef, keyProjectRef: keyRef },
      };
    }
  }

  const anonKeyClaims = anonKey ? decodeJwtClaims(anonKey) : null;
  if (anonKeyClaims) {
    const anonRef =
      typeof anonKeyClaims.ref === 'string' ? anonKeyClaims.ref.trim().toLowerCase() : '';
    if (anonRef && urlProjectRef && anonRef !== urlProjectRef) {
      return {
        ok: false,
        code: 'SUPABASE_PROJECT_MISMATCH',
        error:
          'Configured Supabase anon key belongs to a different Supabase project than the configured Supabase URL.',
        details: { urlProjectRef, anonProjectRef: anonRef },
      };
    }
  }

  return {
    ok: true,
    supabaseUrl,
    serviceRoleKey,
    anonKey,
    projectRef: urlProjectRef,
  };
}

export function buildServiceRoleHeaders(serviceRoleKey: string): Record<string, string> {
  const cleanKey = String(serviceRoleKey || '').trim();
  const headers: Record<string, string> = {
    apikey: cleanKey,
    'Content-Type': 'application/json',
    'Content-Profile': 'public',
    'Accept-Profile': 'public',
  };
  // New-format Supabase secret keys (`sb_secret_...`) are not JWTs and must be passed in `apikey`
  // rather than as a Bearer token; legacy service_role JWTs require `Authorization: Bearer`.
  if (!cleanKey.startsWith('sb_secret_') && !cleanKey.startsWith('sb_publishable_')) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

function createServiceRoleSupabaseClient(
  supabaseUrl: string,
  serviceRoleKey: string,
  options?: {
    timeoutMs?: number;
    onThrownError?: (err: unknown) => void;
  }
) {
  const cleanKey = String(serviceRoleKey || '').trim();
  const isNewSecretKey = cleanKey.startsWith('sb_secret_');
  const timeoutMs = options?.timeoutMs ?? 25_000;
  return createClient(supabaseUrl, cleanKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    db: {
      schema: 'public',
    },
    global: {
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set('apikey', cleanKey);
        if (isNewSecretKey) {
          headers.delete('Authorization');
          headers.delete('authorization');
        } else if (!headers.has('Authorization')) {
          headers.set('Authorization', `Bearer ${cleanKey}`);
        }
        const controller =
          !init?.signal && typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
        try {
          return await fetch(input, {
            ...init,
            headers,
            ...(controller ? { signal: controller.signal } : {}),
          });
        } catch (err: unknown) {
          options?.onThrownError?.(err);
          throw err;
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
        }
      },
    },
  });
}

function sanitizeDiagnosticText(raw: unknown, maxLen = 280): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  return str
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '[JWT_REDACTED]')
    .replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+\b/gi, '[SUPABASE_KEY_REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]')
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

interface DeleteRpcErrorClassification {
  httpStatus: number;
  code: string;
  error: string;
}

export function classifyDeleteRpcFailure(params: {
  httpStatus?: number;
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
  thrownError?: unknown;
}): DeleteRpcErrorClassification {
  const httpStatus = Number(params.httpStatus || 0);
  const pgCode = String(params.code || '').trim();
  const pgCodeUpper = pgCode.toUpperCase();
  const msgLower = String(params.message || '').trim().toLowerCase();
  const detailsLower = String(params.details || '').trim().toLowerCase();
  const hintLower = String(params.hint || '').trim().toLowerCase();

  const thrown = params.thrownError as
    | { name?: string; code?: string; message?: string; cause?: { code?: string; name?: string } }
    | undefined;
  const thrownName = String(thrown?.name || thrown?.cause?.name || '').toLowerCase();
  const thrownCode = String(thrown?.code || thrown?.cause?.code || '').toUpperCase();
  const thrownMsg = String(thrown?.message || '').toLowerCase();

  // 1. Database / Gateway / Fetch Timeout
  if (
    thrownName === 'aborterror' ||
    thrownName === 'timeouterror' ||
    ['ETIMEDOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ECONNABORTED'].includes(
      thrownCode
    ) ||
    thrownMsg.includes('timed out') ||
    thrownMsg.includes('timeout') ||
    [408, 504, 522, 524].includes(httpStatus) ||
    ['57014', '57P01', '57P02', '57P03', '08001', '08006'].includes(pgCodeUpper) ||
    msgLower.includes('statement timeout') ||
    msgLower.includes('canceling statement due to statement timeout') ||
    msgLower.includes('lock timeout') ||
    msgLower.includes('timed out')
  ) {
    return {
      httpStatus: 504,
      code: 'DATABASE_TIMEOUT',
      error:
        'Permanent website deletion timed out in the database and was safely rolled back. No records were deleted. Please retry.',
    };
  }

  // 2. Database Permission Denied / PostgREST Auth & Role Failures (42501, PGRST301-303, 401/403)
  if (
    pgCodeUpper === '42501' ||
    pgCodeUpper === 'PGRST301' ||
    pgCodeUpper === 'PGRST302' ||
    pgCodeUpper === 'PGRST303' ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    msgLower.includes('permission denied') ||
    msgLower.includes('insufficient privilege') ||
    msgLower.includes('must be owner of') ||
    msgLower.includes('cannot execute under client roles') ||
    msgLower.includes('requires verified service_role execution') ||
    msgLower.includes('invalid api key') ||
    msgLower.includes('no api key found') ||
    msgLower.includes('jwserror') ||
    msgLower.includes('jwt expired') ||
    msgLower.includes('no suitable key') ||
    msgLower.includes('anonymous access')
  ) {
    return {
      httpStatus: 403,
      code: 'RPC_PERMISSION_DENIED',
      error:
        'Database permission or service-role authentication was denied while executing public.admin_permanently_delete_website. Verify SUPABASE_SERVICE_ROLE_KEY and service_role EXECUTE privileges in Supabase. No records were deleted.',
    };
  }

  // 3. Database-Level Admin Authorization Failure
  if (
    msgLower.includes('only verified primary platform administrators') ||
    msgLower.includes('verified platform administrator') ||
    msgLower.includes('is_verified_platform_admin') ||
    msgLower.includes('payment_review_authorizations') ||
    msgLower.includes('not authorized') ||
    (pgCodeUpper === 'P0001' && msgLower.includes('access denied'))
  ) {
    return {
      httpStatus: 403,
      code: 'FORBIDDEN_ADMIN_REQUIRED',
      error:
        'Database rejected administrator authorization for permanent deletion. Verify admin role and platform admin verification in Supabase. No records were deleted.',
    };
  }

  // 4. Schema-Cache Mismatch / Unexposed Schema (PostgREST PGRST002 / PGRST106 / PGRST204 / PGRST205 / explicit stale-cache diagnostics)
  if (
    pgCodeUpper === 'PGRST002' ||
    pgCodeUpper === 'PGRST106' ||
    pgCodeUpper === 'PGRST204' ||
    pgCodeUpper === 'PGRST205' ||
    pgCodeUpper === '42703' ||
    pgCodeUpper === '42P01' ||
    (pgCodeUpper === 'PGRST202' &&
      (hintLower.includes('reload schema') ||
        detailsLower.includes('stale') ||
        detailsLower.includes('reload') ||
        msgLower.includes('schema cache mismatch') ||
        msgLower.includes('schema cache is out of')))
  ) {
    return {
      httpStatus: 503,
      code: 'SCHEMA_CACHE_MISMATCH',
      error:
        "Supabase PostgREST schema cache is out of sync with the database. Run NOTIFY pgrst, 'reload schema'; in Supabase SQL Editor and retry. No records were deleted.",
    };
  }

  // 5. Wrong RPC Arguments / Parameter or Signature Mismatch (function exists, signature disagrees)
  if (
    pgCodeUpper === 'PGRST203' ||
    pgCodeUpper === 'PGRST102' ||
    pgCodeUpper === '22P02' ||
    pgCodeUpper === '22023' ||
    pgCodeUpper === '42804' ||
    (pgCodeUpper === 'PGRST202' && hintLower.includes('perhaps you meant to call')) ||
    (pgCodeUpper === 'P0001' &&
      (msgLower.includes('target website id is required') ||
        msgLower.includes('invalid parameter')))
  ) {
    return {
      httpStatus: 400,
      code: 'INVALID_RPC_ARGUMENTS',
      error:
        "Database rejected the permanent deletion RPC arguments or signature mismatch. Verify deployed function parameters match (p_website_id, p_admin_id, p_confirm_subdomain, p_reason) and reload PostgREST schema cache (NOTIFY pgrst, 'reload schema';). No records were deleted.",
    };
  }

  // 6. Explicitly Confirmed Missing Function (PG 42883 for target RPC or PostgREST PGRST202 missing-function)
  const isConfirmedPgMissingFn =
    pgCodeUpper === '42883' &&
    msgLower.includes('admin_permanently_delete_website') &&
    msgLower.includes('does not exist');
  const isConfirmedPostgrestMissingFn =
    pgCodeUpper === 'PGRST202' &&
    msgLower.includes('could not find the function') &&
    msgLower.includes('admin_permanently_delete_website');

  if (isConfirmedPgMissingFn || isConfirmedPostgrestMissingFn) {
    return {
      httpStatus: 501,
      code: 'ATOMIC_DELETE_RPC_REQUIRED',
      error: msgLower.includes('schema cache')
        ? "Transactional permanent deletion RPC (public.admin_permanently_delete_website) was not found in Supabase PostgREST's schema cache. Ensure the migration is installed on this project and run NOTIFY pgrst, 'reload schema';. No records were deleted."
        : 'Transactional permanent deletion RPC (public.admin_permanently_delete_website) is not yet installed in Supabase. No records were deleted.',
    };
  }

  // 7. Concurrent Lock / Deadlock or Integrity Constraint Errors
  if (pgCodeUpper === '40P01' || pgCodeUpper === '55P03') {
    return {
      httpStatus: 409,
      code: 'CONCURRENT_MODIFICATION_RETRY',
      error:
        'Website deletion conflicted with a concurrent database operation and was safely rolled back. Please retry.',
    };
  }

  if (pgCodeUpper === '23503' || pgCodeUpper === '23505' || pgCodeUpper === '23514') {
    return {
      httpStatus: 409,
      code: 'DATABASE_CONSTRAINT_VIOLATION',
      error:
        'A database integrity constraint blocked permanent deletion and was safely rolled back. No records were deleted.',
    };
  }

  // 8. Generic Database / Upstream Error (never falsely claim missing RPC)
  return {
    httpStatus: 502,
    code: 'ATOMIC_DELETE_FAILED',
    error: 'Atomic database deletion failed and was completely rolled back. No records were deleted.',
  };
}

function logSafeAdminDeleteRpcError(params: {
  websiteId: string;
  projectRef: string;
  httpStatus?: number;
  pgCode?: string | null;
  classifiedCode: string;
  rawMessage?: unknown;
  rawHint?: unknown;
  rawDetails?: unknown;
}) {
  try {
    console.error('[GoAMAAS Admin Website Action] Permanent delete RPC error', {
      action: 'delete',
      websiteId: params.websiteId,
      projectRef: params.projectRef || 'unknown',
      httpStatus: params.httpStatus ?? null,
      pgCode: params.pgCode ? sanitizeDiagnosticText(params.pgCode, 64) : null,
      classifiedCode: params.classifiedCode,
      message: sanitizeDiagnosticText(params.rawMessage),
      hint: sanitizeDiagnosticText(params.rawHint),
      details: sanitizeDiagnosticText(params.rawDetails),
    });
  } catch {
    // Ignore logging errors
  }
}

interface SupabaseAuthUserPayload {
  id?: string;
  email?: string;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  user_metadata?: Record<string, unknown>;
  factors?: Array<{ factor_type?: string; status?: string }>;
}

interface SubscribedWebsiteRow {
  id: string;
  user_id?: string | null;
  store_id?: string | null;
  business_name?: string | null;
  subdomain?: string | null;
  full_domain?: string | null;
  status?: string | null;
  deployment_status?: string | null;
  payment_status?: string | null;
  current_period_end?: string | null;
  grace_period_end?: string | null;
  config?: Record<string, unknown> | null;
}

const WEBSITE_ASSETS_BUCKET = 'website-assets';

function extractWebsiteAssetPath(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:') || lower.startsWith('blob:')) return null;

  const normalizeRel = (relRaw: string): string | null => {
    let decoded = relRaw;
    try {
      decoded = decodeURIComponent(relRaw);
    } catch {
      decoded = relRaw.replace(/%20/g, ' ').replace(/%2[fF]/g, '/');
    }
    const clean = decoded.replace(/^\/+/, '').trim();
    if (!clean || clean.includes('..') || clean.includes('\\') || clean.includes('\0')) return null;
    return clean;
  };

  if (lower.startsWith(`${WEBSITE_ASSETS_BUCKET}/`)) {
    return normalizeRel(trimmed.slice(WEBSITE_ASSETS_BUCKET.length + 1).replace(/[?#].*$/, ''));
  }

  try {
    const parsed = new URL(trimmed);
    const markers = [
      `/storage/v1/object/public/${WEBSITE_ASSETS_BUCKET}/`,
      `/storage/v1/object/sign/${WEBSITE_ASSETS_BUCKET}/`,
      `/storage/v1/object/authenticated/${WEBSITE_ASSETS_BUCKET}/`,
      `/storage/v1/object/${WEBSITE_ASSETS_BUCKET}/`,
    ];
    for (const marker of markers) {
      const idx = parsed.pathname.toLowerCase().indexOf(marker);
      if (idx !== -1) {
        return normalizeRel(parsed.pathname.slice(idx + marker.length));
      }
    }
    return null;
  } catch {
    const match = trimmed.match(
      /\/storage\/v1\/object\/(?:public\/|sign\/|authenticated\/)?website-assets\/([^?#]+)/i
    );
    if (match?.[1]) {
      return normalizeRel(match[1]);
    }
    return null;
  }
}

function isSupabaseStorageUrlOrPath(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const lower = rawUrl.trim().toLowerCase();
  if (!lower || lower.startsWith('data:') || lower.startsWith('blob:')) return false;
  return lower.includes('/storage/v1/object/') || lower.startsWith(`${WEBSITE_ASSETS_BUCKET}/`);
}

export function collectJsonbAssetPaths(
  node: unknown,
  targetSet: Set<string>,
  uncertainSet?: Set<string>,
  depth = 0,
  budget = { visited: 0 }
) {
  if (node === null || node === undefined || depth > 12 || budget.visited > 10000) return;
  budget.visited += 1;

  if (typeof node === 'string') {
    const trimmed = node.trim();
    if (!trimmed) return;
    const looksLikeEmbeddedText = /[\s"'<>]/.test(trimmed);
    if (looksLikeEmbeddedText) {
      collectTextEmbeddedAssetPaths(trimmed, targetSet, uncertainSet);
      return;
    }
    const p = extractWebsiteAssetPath(trimmed);
    if (p) {
      targetSet.add(p);
    } else if (uncertainSet && isSupabaseStorageUrlOrPath(trimmed)) {
      uncertainSet.add(trimmed);
    }
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonbAssetPaths(item, targetSet, uncertainSet, depth + 1, budget);
      if (budget.visited > 10000) break;
    }
    return;
  }

  if (typeof node === 'object') {
    for (const val of Object.values(node as Record<string, unknown>)) {
      collectJsonbAssetPaths(val, targetSet, uncertainSet, depth + 1, budget);
      if (budget.visited > 10000) break;
    }
  }
}

function buildSurvivingBlogPostsQueryUrl(
  supabaseUrl: string,
  survivingWebsiteIds: string[]
): string {
  const selectFields = 'select=id,website_id,cover_image_url,content,excerpt';
  if (survivingWebsiteIds.length > 0) {
    return `${supabaseUrl}/rest/v1/website_blog_posts?or=(website_id.in.(${survivingWebsiteIds.join(
      ','
    )}),website_id.is.null)&${selectFields}`;
  }
  return `${supabaseUrl}/rest/v1/website_blog_posts?website_id=is.null&${selectFields}`;
}

export function collectTextEmbeddedAssetPaths(
  rawText: unknown,
  targetSet: Set<string>,
  uncertainSet?: Set<string>
): void {
  if (typeof rawText !== 'string' || !rawText.trim()) return;
  const storageUrlMatches = rawText.match(
    /(?:https?:\/\/[^\s"'<>)\]]+)?\/storage\/v1\/object\/[^\s"'<>)\]]+/gi
  );
  if (storageUrlMatches) {
    for (const raw of storageUrlMatches) {
      const cleaned = raw.replace(/[.,;:'")\]>]+$/, '');
      const p = extractWebsiteAssetPath(cleaned);
      if (p) {
        targetSet.add(p);
      } else if (uncertainSet && isSupabaseStorageUrlOrPath(cleaned)) {
        uncertainSet.add(cleaned.trim());
      }
    }
  }
  const directMatches = rawText.match(/\bwebsite-assets\/[^\s"'<>)\]]+/gi);
  if (directMatches) {
    for (const raw of directMatches) {
      const cleaned = raw.replace(/[.,;:'")\]>]+$/, '');
      const p = extractWebsiteAssetPath(cleaned);
      if (p) {
        targetSet.add(p);
      }
    }
  }
}

async function fetchJsonAllowingMissingTable(
  url: string,
  serviceHeaders: Record<string, string>,
  timeoutMs = 12_000
): Promise<{ ok: boolean; missingTable: boolean; rows: Array<Record<string, unknown>> }> {
  try {
    const resp = await fetchWithTimeout(url, { method: 'GET', headers: serviceHeaders }, timeoutMs);
    if (resp.ok) {
      const data = await resp.json().catch(() => null);
      return {
        ok: true,
        missingTable: false,
        rows: Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [],
      };
    }
    const errBody = (await resp.json().catch(() => null)) as
      | { code?: string; message?: string }
      | null;
    const errCode = String(errBody?.code || '');
    const errMsg = String(errBody?.message || '').toLowerCase();
    if (
      (resp.status === 404 || resp.status === 400) &&
      (errCode === 'PGRST205' ||
        errCode === '42P01' ||
        errCode === '42703' ||
        errMsg.includes('could not find the table') ||
        errMsg.includes('does not exist'))
    ) {
      return { ok: true, missingTable: true, rows: [] };
    }
    return { ok: false, missingTable: false, rows: [] };
  } catch {
    return { ok: false, missingTable: false, rows: [] };
  }
}

export interface StorageBucketDiscoveryResult {
  scannedBuckets: string[];
  unexpectedBuckets: string[];
  discoveryOk: boolean;
  discoveryWarning?: string;
}

const INFLIGHT_BUCKET_DISCOVERY = new Map<string, Promise<StorageBucketDiscoveryResult>>();

export async function discoverStorageBuckets(
  supabaseUrl: string,
  serviceHeaders: Record<string, string>
): Promise<StorageBucketDiscoveryResult> {
  const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
  const existing = INFLIGHT_BUCKET_DISCOVERY.get(cleanUrl);
  if (existing) {
    return existing;
  }

  const runPromise = (async (): Promise<StorageBucketDiscoveryResult> => {
    try {
      const resp = await fetchWithTimeout(
        `${cleanUrl}/storage/v1/bucket`,
        { method: 'GET', headers: serviceHeaders },
        STORAGE_LIST_TIMEOUT_MS
      );
      if (!resp.ok) {
        return {
          scannedBuckets: [WEBSITE_ASSETS_BUCKET],
          unexpectedBuckets: [],
          discoveryOk: false,
          discoveryWarning:
            'Unable to verify complete Supabase Storage bucket list; only canonical website-assets bucket was processed. Manual verification of any additional buckets is recommended.',
        };
      }
      const rawBuckets = (await resp.json().catch(() => null)) as
        | Array<{ id?: unknown; name?: unknown }>
        | null;
      if (!Array.isArray(rawBuckets)) {
        return {
          scannedBuckets: [WEBSITE_ASSETS_BUCKET],
          unexpectedBuckets: [],
          discoveryOk: false,
          discoveryWarning:
            'Supabase Storage bucket list returned an unexpected format; only canonical website-assets bucket was processed.',
        };
      }
      const unexpectedBuckets = Array.from(
        new Set(
          rawBuckets
            .map((b) => String(b?.id || b?.name || '').trim())
            .filter((name) => name.length > 0 && name.toLowerCase() !== WEBSITE_ASSETS_BUCKET)
        )
      ).sort();
      return {
        scannedBuckets: [WEBSITE_ASSETS_BUCKET],
        unexpectedBuckets,
        discoveryOk: true,
        ...(unexpectedBuckets.length > 0
          ? {
              discoveryWarning: `Additional Storage bucket(s) detected (${unexpectedBuckets.join(', ')}) outside canonical website-assets. Objects in unexpected buckets were preserved untouched and flagged for manual review.`,
            }
          : {}),
      };
    } catch {
      return {
        scannedBuckets: [WEBSITE_ASSETS_BUCKET],
        unexpectedBuckets: [],
        discoveryOk: false,
        discoveryWarning:
          'Timed out or failed while listing Supabase Storage buckets; only canonical website-assets bucket was processed.',
      };
    }
  })().finally(() => {
    if (INFLIGHT_BUCKET_DISCOVERY.get(cleanUrl) === runPromise) {
      INFLIGHT_BUCKET_DISCOVERY.delete(cleanUrl);
    }
  });

  INFLIGHT_BUCKET_DISCOVERY.set(cleanUrl, runPromise);
  return runPromise;
}

export interface FinalErasureVerificationGateResult {
  fullyErased: boolean;
  missingGates: string[];
  gates: {
    exclusiveDbRecordsDeleted: boolean;
    exclusiveStorageObjectsDeleted: boolean;
    zeroUnresolvedEligibleRefs: boolean;
    retainedRecordsDocumented: boolean;
    cleanupResultsRecorded: boolean;
  };
}

export function evaluateFinalErasureVerification(params: {
  dbDeletionCommitted: boolean;
  storageCleanupStatus: string;
  failedPathsCount: number;
  manualReviewPathsCount: number;
  unexpectedBucketsCount: number;
  bucketDiscoveryOk: boolean;
  recordingFailed: boolean;
  staleLeaseRejected: boolean;
  uninventoriedTableCount?: number;
}): FinalErasureVerificationGateResult {
  const uninventoriedCount = Number(params.uninventoriedTableCount || 0);
  const exclusiveDbRecordsDeleted = params.dbDeletionCommitted && uninventoriedCount === 0;
  const exclusiveStorageObjectsDeleted =
    params.failedPathsCount === 0 &&
    params.storageCleanupStatus !== 'partial_failed' &&
    params.storageCleanupStatus !== 'pending';
  const zeroUnresolvedEligibleRefs =
    !params.staleLeaseRejected &&
    params.manualReviewPathsCount === 0 &&
    params.unexpectedBucketsCount === 0 &&
    params.bucketDiscoveryOk &&
    params.storageCleanupStatus !== 'manual_review_required';
  const retainedRecordsDocumented = true;
  const cleanupResultsRecorded = !params.recordingFailed;

  const missingGates: string[] = [];
  if (!exclusiveDbRecordsDeleted) {
    missingGates.push(
      uninventoriedCount > 0
        ? `${uninventoriedCount} uninventoried schema table(s) detected`
        : 'Exclusive database deletion incomplete'
    );
  }
  if (!exclusiveStorageObjectsDeleted) {
    missingGates.push('One or more Storage objects remain pending or failed');
  }
  if (!zeroUnresolvedEligibleRefs) {
    missingGates.push('Unresolved Storage references, unexpected buckets, or manual-review items remain');
  }
  if (!cleanupResultsRecorded) {
    missingGates.push('Cleanup completion result has not been recorded durably');
  }

  return {
    fullyErased:
      exclusiveDbRecordsDeleted &&
      exclusiveStorageObjectsDeleted &&
      zeroUnresolvedEligibleRefs &&
      retainedRecordsDocumented &&
      cleanupResultsRecorded,
    missingGates,
    gates: {
      exclusiveDbRecordsDeleted,
      exclusiveStorageObjectsDeleted,
      zeroUnresolvedEligibleRefs,
      retainedRecordsDocumented,
      cleanupResultsRecorded,
    },
  };
}

export function normalizeSchemaAuditPayload(
  rawSchemaAudit: unknown,
  rawUninventoriedFallback?: unknown
): {
  uninventoriedTables: Array<{ table: string; reason: string }>;
  uninventoriedCount: number;
} {
  const rawList =
    rawSchemaAudit &&
    typeof rawSchemaAudit === 'object' &&
    !Array.isArray(rawSchemaAudit) &&
    Array.isArray((rawSchemaAudit as { uninventoriedTables?: unknown }).uninventoriedTables)
      ? ((rawSchemaAudit as { uninventoriedTables: unknown[] }).uninventoriedTables)
      : Array.isArray(rawUninventoriedFallback)
      ? rawUninventoriedFallback
      : [];

  const uninventoriedTables: Array<{ table: string; reason: string }> = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as {
      table?: unknown;
      tableName?: unknown;
      reason?: unknown;
      columns?: unknown;
    };
    const tableName = String(obj.table || obj.tableName || '').trim();
    if (!tableName) continue;
    const cols = Array.isArray(obj.columns)
      ? obj.columns.map((c) => String(c || '').trim()).filter(Boolean)
      : [];
    const reason =
      typeof obj.reason === 'string' && obj.reason.trim().length > 0
        ? obj.reason.trim()
        : cols.length > 0
        ? `Uninventoried public table holds columns: ${cols.join(', ')}`
        : 'Uninventoried table discovered outside erasure inventory.';
    uninventoriedTables.push({ table: tableName, reason });
  }
  return {
    uninventoriedTables,
    uninventoriedCount: uninventoriedTables.length,
  };
}

export function normalizeErasureObjectDiagnostic(raw: unknown) {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const rawState = String(obj.state || '').trim();
  const mappedState:
    | 'deleted'
    | 'preserved_shared_reference'
    | 'failed_retryable'
    | 'queued_cleanup'
    | 'manual_review_blocked' =
    rawState === 'deleted' || rawState === 'post_delete_dangling'
      ? 'deleted'
      : rawState === 'preserved_shared_reference' ||
        rawState === 'aborted_conflict' ||
        rawState === 'retained_reference'
      ? 'preserved_shared_reference'
      : rawState === 'failed_retryable' || rawState === 'failed'
      ? 'failed_retryable'
      : rawState === 'queued_cleanup' || rawState === 'pending_retry'
      ? 'queued_cleanup'
      : 'manual_review_blocked';

  const leaseExpiresAt =
    typeof obj.leaseExpiresAt === 'string' && obj.leaseExpiresAt.trim().length > 0
      ? obj.leaseExpiresAt.trim()
      : null;
  const leaseExpired = leaseExpiresAt
    ? Number.isFinite(Date.parse(leaseExpiresAt))
      ? Date.parse(leaseExpiresAt) <= Date.now()
      : null
    : null;
  const blockingRefs = Array.isArray(obj.blockingReferences) ? obj.blockingReferences : [];

  return {
    objectPath: String(obj.objectPath || ''),
    bucket: String(obj.bucket || 'website-assets'),
    state: mappedState,
    ownershipProven: Boolean(obj.ownershipProven),
    canRequestReverify: Boolean(obj.canRequestReverify ?? obj.eligibleForFreshVerification),
    reservationStatus:
      typeof obj.reservationStatus === 'string' ? obj.reservationStatus : null,
    reservationReason:
      typeof obj.reservationReason === 'string' ? obj.reservationReason : null,
    leaseExpired,
    leaseExpiresAt,
    referencedByTable:
      typeof obj.referencedByTable === 'string'
        ? obj.referencedByTable
        : rawState === 'post_delete_dangling'
        ? 'post_delete_dangling'
        : null,
    reason: String(obj.reason || ''),
    remediation: String(obj.remediation || ''),
    blockingReferences: blockingRefs,
    ...(typeof obj.hasReservation === 'boolean' ? { hasReservation: obj.hasReservation } : {}),
    ...(typeof obj.legacyUnreserved === 'boolean' ? { legacyUnreserved: obj.legacyUnreserved } : {}),
    pathOwnerId: typeof obj.pathOwnerId === 'string' && obj.pathOwnerId.trim().length > 0 ? obj.pathOwnerId.trim() : null,
    pathScopeId: typeof obj.pathScopeId === 'string' && obj.pathScopeId.trim().length > 0 ? obj.pathScopeId.trim() : null,
    ownerMismatch: Boolean(obj.ownerMismatch),
    provenanceStatus:
      typeof obj.provenanceStatus === 'string' && obj.provenanceStatus.trim().length > 0
        ? obj.provenanceStatus.trim()
        : null,
  };
}

export function normalizeErasureJobSummary(
  raw: unknown,
  params: {
    schemaAudit: { uninventoriedTables: Array<{ table: string; reason: string }>; uninventoriedCount: number };
    bucketDiscovery: StorageBucketDiscoveryResult;
    objects?: Array<Record<string, unknown>>;
  }
) {
  const row =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const strArr = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];

  const cleanupStatusRaw = String(row.cleanupStatus || 'pending').trim().toLowerCase();
  const cleanupStatus =
    cleanupStatusRaw === 'completed' ||
    cleanupStatusRaw === 'partial_failed' ||
    cleanupStatusRaw === 'manual_review_required' ||
    cleanupStatusRaw === 'skipped'
      ? cleanupStatusRaw
      : 'pending';

  const deletedObjectPaths = strArr(row.deletedObjectPaths);
  const failedObjectPaths = strArr(row.failedObjectPaths);
  const manualReviewPaths = strArr(row.manualReviewPaths);
  const preservedReferencePaths = strArr(row.preservedReferencePaths);
  const abortedReferencePaths = strArr(row.abortedReferencePaths);
  const cleanupObjectPaths = strArr(row.cleanupObjectPaths);

  const rawStats =
    row.fileStats && typeof row.fileStats === 'object' && !Array.isArray(row.fileStats)
      ? (row.fileStats as Record<string, unknown>)
      : null;

  const retainedCount =
    rawStats?.retainedFiles !== undefined
      ? Number(rawStats.retainedFiles)
      : new Set([...preservedReferencePaths, ...abortedReferencePaths]).size;
  const failedCount =
    rawStats?.failedFiles !== undefined
      ? Number(rawStats.failedFiles)
      : failedObjectPaths.length;
  const manualCount =
    rawStats?.manualReviewFiles !== undefined
      ? Number(rawStats.manualReviewFiles)
      : manualReviewPaths.length;
  const unresolvedCount =
    rawStats?.unresolvedFiles !== undefined
      ? Number(rawStats.unresolvedFiles)
      : new Set([...failedObjectPaths, ...manualReviewPaths]).size;
  const deletedCount =
    rawStats?.deletedFiles !== undefined
      ? Number(rawStats.deletedFiles)
      : deletedObjectPaths.length;
  const totalCount =
    rawStats?.totalFiles !== undefined
      ? Number(rawStats.totalFiles)
      : new Set([
          ...deletedObjectPaths,
          ...preservedReferencePaths,
          ...abortedReferencePaths,
          ...failedObjectPaths,
          ...manualReviewPaths,
          ...cleanupObjectPaths,
        ]).size;

  const gate = evaluateFinalErasureVerification({
    dbDeletionCommitted: true,
    storageCleanupStatus: cleanupStatus,
    failedPathsCount: failedObjectPaths.length,
    manualReviewPathsCount: manualReviewPaths.length,
    unexpectedBucketsCount: params.bucketDiscovery.unexpectedBuckets.length,
    bucketDiscoveryOk: params.bucketDiscovery.discoveryOk,
    recordingFailed: false,
    staleLeaseRejected: false,
    uninventoriedTableCount: params.schemaAudit.uninventoriedCount,
  });

  const source =
    row.source === 'audit_log_only' || row.auditOnlyRecord === true
      ? ('audit_log_only' as const)
      : ('cleanup_job' as const);

  return {
    id: String(row.id || ''),
    websiteId: String(row.websiteId || row.website_id || ''),
    auditLogId: typeof row.auditLogId === 'string' ? row.auditLogId : null,
    ownerUserId: typeof row.ownerUserId === 'string' ? row.ownerUserId : '',
    deletedStoreId: typeof row.deletedStoreId === 'string' ? row.deletedStoreId : null,
    preservedStoreId: typeof row.preservedStoreId === 'string' ? row.preservedStoreId : null,
    isSharedStore: Boolean(row.isSharedStore),
    storePreserved: Boolean(row.storePreserved),
    subdomain: String(row.subdomain || ''),
    businessName: typeof row.businessName === 'string' ? row.businessName : null,
    cleanupStatus,
    deletedObjectsCount: Number(row.deletedObjectsCount ?? deletedObjectPaths.length),
    attemptCount: Number(row.attemptCount || 0),
    cleanupObjectPaths,
    deletedObjectPaths,
    failedObjectPaths,
    manualReviewPaths,
    manualReviewRequired: Boolean(row.manualReviewRequired) || manualReviewPaths.length > 0,
    preservedReferencePaths,
    abortedReferencePaths,
    postDeleteReferencedPaths: Array.isArray(row.postDeleteReferencedPaths)
      ? row.postDeleteReferencedPaths
      : [],
    hasPostDeleteDanglingReferences: Boolean(row.hasPostDeleteDanglingReferences),
    lastError: typeof row.lastError === 'string' ? row.lastError : null,
    lastAttemptAt: typeof row.lastAttemptAt === 'string' ? row.lastAttemptAt : null,
    createdAt: String(row.createdAt || ''),
    source,
    fileStats: {
      totalFiles: totalCount,
      deletedFiles: deletedCount,
      retainedFiles: retainedCount,
      unresolvedFiles: unresolvedCount,
      failedFiles: failedCount,
      manualReviewFiles: manualCount,
      queuedFiles: Math.max(0, totalCount - deletedCount - retainedCount - unresolvedCount),
    },
    reservationCounts:
      row.reservationCounts && typeof row.reservationCounts === 'object'
        ? row.reservationCounts
        : undefined,
    fullyErasedVerified:
      source === 'audit_log_only'
        ? gate.gates.exclusiveDbRecordsDeleted
        : gate.fullyErased && cleanupStatus === 'completed',
    erasureMetadata:
      row.erasureMetadata && typeof row.erasureMetadata === 'object'
        ? row.erasureMetadata
        : {},
  };
}

export function buildWebsiteErasureReport(params: {
  websiteId: string;
  subdomain?: string;
  mode: 'delete' | 'retry_storage_cleanup' | 'diagnostics' | 'reverify_erasure_job';
  storageCleanupStatus: string;
  deletedStorageObjects: number;
  failedPathsCount: number;
  manualReviewPathsCount: number;
  preservedReferencedCount: number;
  concurrentConflictsCount: number;
  recordingFailed: boolean;
  staleLeaseRejected: boolean;
  storePreserved: boolean;
  isSharedStore: boolean;
  bucketDiscovery: StorageBucketDiscoveryResult;
  deletedStoreId?: string | null;
  uninventoriedTables?: Array<{ table?: string; reason?: string }>;
}) {
  const cleanSiteId = (params.websiteId || '').trim();
  const cleanStoreId = (params.deletedStoreId || '').trim();
  const uninventoriedTables = Array.isArray(params.uninventoriedTables)
    ? params.uninventoriedTables
    : [];
  const clientLocalStoragePurgeKeys = Array.from(
    new Set([
      ...(cleanSiteId
        ? [
            `goamaas_local_business_records_v1:${cleanSiteId}`,
            `goamaas_storefront_guest_cart_v1:${cleanSiteId}`,
            `goamaas_storefront_customer_cart_v1:${cleanSiteId}:`,
          ]
        : []),
      ...(cleanStoreId
        ? [
            `goamaas_storefront_guest_cart_v1:${cleanStoreId}`,
            `goamaas_storefront_customer_cart_v1:${cleanStoreId}:`,
          ]
        : []),
    ])
  );

  const hasUnexpectedBuckets = params.bucketDiscovery.unexpectedBuckets.length > 0;
  const hasBucketIssue = hasUnexpectedBuckets || !params.bucketDiscovery.discoveryOk;
  const hasUninventoriedTables = uninventoriedTables.length > 0;
  const hasPartialFailure =
    params.failedPathsCount > 0 ||
    params.storageCleanupStatus === 'partial_failed' ||
    params.storageCleanupStatus === 'pending';
  const hasManualReview =
    params.staleLeaseRejected ||
    params.manualReviewPathsCount > 0 ||
    hasBucketIssue ||
    hasUninventoriedTables ||
    params.storageCleanupStatus === 'manual_review_required';
  const hasRetainedStoreOrLegalRecords = true;

  const overallStatus = params.recordingFailed
    ? 'recording_failed'
    : hasPartialFailure
    ? 'partial_failed'
    : hasManualReview
    ? 'manual_review_required'
    : hasRetainedStoreOrLegalRecords
    ? 'completed_with_retention_notes'
    : 'completed';

  const finalVerification = evaluateFinalErasureVerification({
    dbDeletionCommitted: true,
    storageCleanupStatus: params.storageCleanupStatus,
    failedPathsCount: params.failedPathsCount,
    manualReviewPathsCount: params.manualReviewPathsCount,
    unexpectedBucketsCount: params.bucketDiscovery.unexpectedBuckets.length,
    bucketDiscoveryOk: params.bucketDiscovery.discoveryOk,
    recordingFailed: params.recordingFailed,
    staleLeaseRejected: params.staleLeaseRejected,
    uninventoriedTableCount: uninventoriedTables.length,
  });

  return {
    engineVersion: '2026.12.24-erasure-v2',
    websiteId: cleanSiteId,
    ...(params.subdomain ? { subdomain: params.subdomain } : {}),
    overallStatus,
    generatedAt: new Date().toISOString(),
    finalVerification,
    workflowSteps: [
      {
        step: 1,
        key: 'inventory_website_data',
        label: 'Inventory website data & references',
        status: params.bucketDiscovery.discoveryOk ? 'completed' : 'completed_with_warnings',
        detail: params.bucketDiscovery.discoveryOk
          ? `Inventoried DB modules and Storage bucket(s): ${params.bucketDiscovery.scannedBuckets.join(', ')}.`
          : params.bucketDiscovery.discoveryWarning || 'Bucket discovery incomplete.',
      },
      {
        step: 2,
        key: 'identify_shared_and_legal_retention',
        label: 'Identify shared resources & legal retention',
        status: 'retained',
        detail:
          params.storePreserved || params.isSharedStore
            ? `Shared/preserved store data, ${params.preservedReferencedCount} surviving Storage reference(s), legal retention records (payment_requests, service_trials, support_tickets, website_lifecycle_audit_logs), and global auth.users accounts preserved intact.`
            : `Legally retained records (payment_requests, service_trials, support_tickets, website_lifecycle_audit_logs) and global auth.users accounts preserved intact; ${params.preservedReferencedCount} surviving Storage reference(s) preserved.`,
      },
      {
        step: 3,
        key: 'reserve_and_verify_storage',
        label: 'Reserve & verify Storage ownership',
        status: params.staleLeaseRejected
          ? 'manual_review_required'
          : params.concurrentConflictsCount > 0
          ? 'completed_with_warnings'
          : 'completed',
        detail:
          params.concurrentConflictsCount > 0
            ? `${params.concurrentConflictsCount} concurrent reference conflict(s) aborted deletion and preserved objects.`
            : '6-state reservation, canonical lock ordering, and lease/token fencing enforced.',
      },
      {
        step: 4,
        key: 'delete_exclusive_storage_objects',
        label: 'Delete exclusively owned Storage objects',
        status: hasPartialFailure
          ? 'partial_failed'
          : hasManualReview
          ? 'manual_review_required'
          : params.storageCleanupStatus === 'skipped'
          ? 'skipped'
          : 'completed',
        detail: `Deleted ${params.deletedStorageObjects} object(s); failed=${params.failedPathsCount}; manual_review=${params.manualReviewPathsCount}.`,
      },
      {
        step: 5,
        key: 'delete_database_records',
        label: 'Delete database records in dependency order',
        status: params.mode === 'delete' ? 'completed' : 'not_applicable',
        detail:
          params.mode === 'delete'
            ? 'Committed atomically via public.admin_permanently_delete_website.'
            : 'Skipped on storage cleanup retry (DB deletion already committed).',
      },
      {
        step: 6,
        key: 'purge_caches_and_indexes',
        label: 'Purge caches & search indexes',
        status: 'completed',
        detail:
          'No external search index or server data cache exists. HTTP APIs use no-store; Upstash Redis stores ephemeral rate limits only; browser localStorage purge keys returned to client.',
      },
      {
        step: 7,
        key: 'verify_deletions',
        label: 'Verify deletion recording & integrity',
        status: params.recordingFailed
          ? 'partial_failed'
          : hasPartialFailure
          ? 'partial_failed'
          : hasManualReview
          ? 'manual_review_required'
          : 'completed',
        detail: params.recordingFailed
          ? 'Cleanup result could not be recorded in the database; manual inspection required.'
          : hasBucketIssue
          ? params.bucketDiscovery.discoveryWarning || 'Bucket discovery requires review.'
          : 'Database deletion and cleanup job recording verified.',
      },
      {
        step: 8,
        key: 'record_unresolved_for_review',
        label: 'Record unresolved items for operator review',
        status:
          hasManualReview || hasPartialFailure || params.recordingFailed
            ? 'manual_review_required'
            : 'completed',
        detail:
          params.manualReviewPathsCount > 0 || hasPartialFailure || hasUnexpectedBuckets
            ? 'Unresolved objects/buckets remain visible in pending Storage cleanup alerts and are never silently marked completed.'
            : 'No unresolved objects pending manual review.',
      },
      {
        step: 9,
        key: 'generate_final_erasure_report',
        label: 'Generate final erasure report',
        status:
          overallStatus === 'recording_failed' || overallStatus === 'partial_failed'
            ? 'partial_failed'
            : overallStatus === 'manual_review_required'
            ? 'manual_review_required'
            : 'completed',
        detail: `Final status: ${overallStatus}. Immutable backups expire per configured retention window.`,
      },
    ],
    storageBuckets: params.bucketDiscovery,
    cacheAndIndexPurge: {
      externalSearchIndexes: 'none' as const,
      serverDataCaches: 'none' as const,
      rateLimitKeys: 'ephemeral_ttl_only' as const,
      serviceWorkerCache: 'static_shell_only' as const,
      clientLocalStoragePurgeKeys,
    },
    retainedRecords: {
      paymentRequests: true,
      lifecycleAuditLogs: true,
      erasureCleanupJob: true,
      reservationAuditRegistry: true,
      serviceTrials: true,
      supportTickets: true,
      globalAuthUsersProtected: true,
      preservedStoreData: params.storePreserved || params.isSharedStore,
    },
    backupPolicy: {
      immutableBackupsImmediateErasure: false as const,
      note: 'Database backups and point-in-time recovery (PITR) snapshots are immutable and cannot be selectively purged immediately upon website deletion. Erased records remain excluded from active production and naturally expire when backups age out under the configured Supabase retention window.',
    },
  };
}

function isSafeOwnedScopePath(candidate: string, ownerUserId: string, scopeId: string): boolean {
  if (!candidate || !UUID_REGEX.test(ownerUserId)) return false;
  if (
    candidate.includes('..') ||
    candidate.includes('\\') ||
    candidate.includes('\0') ||
    candidate.startsWith('/')
  ) {
    return false;
  }
  const lowerCand = candidate.toLowerCase();
  const lowerOwner = ownerUserId.toLowerCase();
  if (scopeId && UUID_REGEX.test(scopeId)) {
    const expectedPrefix = `${lowerOwner}/${scopeId.toLowerCase()}/`;
    if (lowerCand.startsWith(expectedPrefix)) return true;
  }
  const generalPrefix = `${lowerOwner}/general/`;
  if (lowerCand.startsWith(generalPrefix)) return true;
  return false;
}

const CANONICAL_WEBSITE_ASSET_FOLDERS = new Set([
  'logos',
  'heroes',
  'banners',
  'products',
  'categories',
  'sections',
  'blog',
]);

function isSafeStrictStoreFolderPath(
  candidate: string,
  ownerUserId: string,
  storeId: string,
  allowedFolders: ReadonlySet<string> = CANONICAL_WEBSITE_ASSET_FOLDERS
): boolean {
  if (!candidate || !UUID_REGEX.test(ownerUserId) || !UUID_REGEX.test(storeId)) return false;
  const clean = candidate.trim();
  if (
    !clean ||
    clean.includes('..') ||
    clean.includes('\\') ||
    clean.includes('\0') ||
    clean.startsWith('/')
  ) {
    return false;
  }
  const lowerPrefix = `${ownerUserId.toLowerCase()}/${storeId.toLowerCase()}/`;
  const lowerCand = clean.toLowerCase();
  if (!lowerCand.startsWith(lowerPrefix)) return false;
  const remainder = lowerCand.slice(lowerPrefix.length);
  const slashIdx = remainder.indexOf('/');
  if (slashIdx <= 0) return false;
  const folder = remainder.slice(0, slashIdx);
  return allowedFolders.has(folder);
}

function collectProvenStoreAssetPathsLower(sources: Array<unknown>): Set<string> {
  const out = new Set<string>();
  for (const src of sources) {
    if (!Array.isArray(src)) continue;
    for (const item of src) {
      if (typeof item !== 'string') continue;
      const extracted = extractWebsiteAssetPath(item) ?? item.trim();
      const lower = extracted.trim().toLowerCase();
      if (lower) out.add(lower);
    }
  }
  return out;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...init,
      ...(controller && !init.signal ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function fetchJsonAllowingMissingColumn(
  url: string,
  headers: Record<string, string>
): Promise<{ ok: boolean; missingColumn: boolean; rows: Array<Record<string, unknown>> }> {
  try {
    const resp = await fetchWithTimeout(url, { method: 'GET', headers }, 12_000);
    if (resp.ok) {
      const data = await resp.json().catch(() => null);
      return {
        ok: true,
        missingColumn: false,
        rows: Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [],
      };
    }
    const errBody = (await resp.json().catch(() => null)) as
      | { code?: string; message?: string }
      | null;
    const errCode = String(errBody?.code || '');
    const errMsg = String(errBody?.message || '').toLowerCase();
    if (resp.status === 400 && (errCode === '42703' || errMsg.includes('does not exist'))) {
      return { ok: true, missingColumn: true, rows: [] };
    }
    return { ok: false, missingColumn: false, rows: [] };
  } catch {
    return { ok: false, missingColumn: false, rows: [] };
  }
}

async function listStorageObjectsRecursively(
  supabaseUrl: string,
  serviceHeaders: Record<string, string>,
  prefix: string,
  outPaths: Set<string>,
  depth = 0
): Promise<{ hadError: boolean }> {
  if (depth > 4 || outPaths.size >= 5000) return { hadError: false };
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
  if (!cleanPrefix || cleanPrefix.includes('..') || cleanPrefix.includes('\0')) {
    return { hadError: false };
  }

  let hadError = false;
  let offset = 0;
  const pageLimit = 1000;
  try {
    while (outPaths.size < 5000) {
      const resp = await fetchWithTimeout(
        `${supabaseUrl}/storage/v1/object/list/${WEBSITE_ASSETS_BUCKET}`,
        {
          method: 'POST',
          headers: serviceHeaders,
          body: JSON.stringify({
            prefix: cleanPrefix,
            limit: pageLimit,
            offset,
            sortBy: { column: 'name', order: 'asc' },
          }),
        },
        STORAGE_LIST_TIMEOUT_MS
      );
      if (!resp.ok) return { hadError: true };
      const entries = (await resp.json()) as Array<{ id?: string | null; name?: string | null }>;
      if (!Array.isArray(entries) || entries.length === 0) break;
      for (const entry of entries) {
        const name = String(entry?.name || '').trim();
        if (!name || name === '.' || name === '..' || name.includes('..') || name.includes('\0')) {
          continue;
        }
        const fullPath = `${cleanPrefix}/${name}`;
        if (entry.id === null || entry.id === undefined) {
          const subRes = await listStorageObjectsRecursively(
            supabaseUrl,
            serviceHeaders,
            fullPath,
            outPaths,
            depth + 1
          );
          if (subRes.hadError) hadError = true;
        } else {
          outPaths.add(fullPath);
        }
      }
      if (entries.length < pageLimit) break;
      offset += entries.length;
    }
  } catch {
    hadError = true;
  }
  return { hadError };
}

export interface VerifyStoragePathsResult {
  verified: boolean;
  verificationToken: string | null;
  serverNow: string | null;
  leaseExpiresAt: string | null;
  localLeaseDeadlineMs: number | null;
  safeToDeletePaths: string[];
  referencedPaths: string[];
  abortedPaths: string[];
  manualReviewPaths: string[];
  staleRejectedPaths: string[];
  alreadyDeletedPaths: string[];
}

export async function verifyStoragePathsGloballyViaRpc(
  supabaseUrl: string,
  serviceHeaders: Record<string, string>,
  params: {
    adminId: string;
    candidatePaths: string[];
    excludeWebsiteId: string;
    verificationToken?: string | null;
  }
): Promise<VerifyStoragePathsResult> {
  const fallbackToken =
    typeof params.verificationToken === 'string' && UUID_REGEX.test(params.verificationToken.trim())
      ? params.verificationToken.trim()
      : null;

  if (params.candidatePaths.length === 0) {
    return {
      verified: true,
      verificationToken: fallbackToken,
      serverNow: null,
      leaseExpiresAt: null,
      localLeaseDeadlineMs: null,
      safeToDeletePaths: [],
      referencedPaths: [],
      abortedPaths: [],
      manualReviewPaths: [],
      staleRejectedPaths: [],
      alreadyDeletedPaths: [],
    };
  }
  const verifyStartedLocalMs = Date.now();
  try {
    const resp = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/rpc/admin_verify_storage_paths_for_deletion`,
      {
        method: 'POST',
        headers: serviceHeaders,
        body: JSON.stringify({
          p_admin_id: params.adminId,
          p_candidate_paths: params.candidatePaths,
          p_exclude_website_id: params.excludeWebsiteId,
          ...(fallbackToken ? { p_verification_token: fallbackToken } : {}),
        }),
      },
      STORAGE_VERIFY_RPC_TIMEOUT_MS
    );
    if (!resp.ok) {
      return {
        verified: false,
        verificationToken: fallbackToken,
        serverNow: null,
        leaseExpiresAt: null,
        localLeaseDeadlineMs: null,
        safeToDeletePaths: [],
        referencedPaths: [],
        abortedPaths: [],
        manualReviewPaths: [],
        staleRejectedPaths: [],
        alreadyDeletedPaths: [],
      };
    }
    const payload = (await resp.json().catch(() => null)) as {
      success?: boolean;
      verificationToken?: unknown;
      serverNow?: unknown;
      leaseExpiresAt?: unknown;
      safeToDeletePaths?: unknown;
      referencedPaths?: unknown;
      abortedPaths?: unknown;
      manualReviewPaths?: unknown;
      staleRejectedPaths?: unknown;
      alreadyDeletedPaths?: unknown;
    } | null;
    if (!payload || payload.success !== true) {
      return {
        verified: false,
        verificationToken: fallbackToken,
        serverNow: null,
        leaseExpiresAt: null,
        localLeaseDeadlineMs: null,
        safeToDeletePaths: [],
        referencedPaths: [],
        abortedPaths: [],
        manualReviewPaths: [],
        staleRejectedPaths: [],
        alreadyDeletedPaths: [],
      };
    }
    const nextToken =
      typeof payload.verificationToken === 'string' &&
      UUID_REGEX.test(payload.verificationToken.trim())
        ? payload.verificationToken.trim()
        : fallbackToken;
    const serverNow =
      typeof payload.serverNow === 'string' && payload.serverNow.trim().length > 0
        ? payload.serverNow.trim()
        : null;
    const leaseExpiresAt =
      typeof payload.leaseExpiresAt === 'string' && payload.leaseExpiresAt.trim().length > 0
        ? payload.leaseExpiresAt.trim()
        : null;
    const serverNowMs = serverNow ? Date.parse(serverNow) : NaN;
    const leaseExpiresAtMs = leaseExpiresAt ? Date.parse(leaseExpiresAt) : NaN;
    const hasValidLeaseWindow =
      serverNow !== null &&
      leaseExpiresAt !== null &&
      Number.isFinite(serverNowMs) &&
      Number.isFinite(leaseExpiresAtMs) &&
      leaseExpiresAtMs > serverNowMs;
    const localLeaseDeadlineMs = hasValidLeaseWindow
      ? verifyStartedLocalMs + (leaseExpiresAtMs - serverNowMs)
      : null;
    const referenced = Array.isArray(payload.referencedPaths)
      ? payload.referencedPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    const aborted = Array.isArray(payload.abortedPaths)
      ? payload.abortedPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    const manualReviewPaths = Array.isArray(payload.manualReviewPaths)
      ? payload.manualReviewPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    const staleRejectedPaths = Array.isArray(payload.staleRejectedPaths)
      ? payload.staleRejectedPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    const alreadyDeletedPaths = Array.isArray(payload.alreadyDeletedPaths)
      ? payload.alreadyDeletedPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    const blockedLower = new Set<string>();
    for (const p of referenced) blockedLower.add(p.trim().toLowerCase());
    for (const p of aborted) blockedLower.add(p.trim().toLowerCase());
    for (const p of manualReviewPaths) blockedLower.add(p.trim().toLowerCase());
    for (const p of staleRejectedPaths) blockedLower.add(p.trim().toLowerCase());
    for (const p of alreadyDeletedPaths) blockedLower.add(p.trim().toLowerCase());

    const safeList = Array.isArray(payload.safeToDeletePaths)
      ? payload.safeToDeletePaths.filter(
          (p): p is string =>
            typeof p === 'string' && p.length > 0 && !blockedLower.has(p.trim().toLowerCase())
        )
      : [];

    // Fail closed: non-empty safeToDeletePaths requires a valid, strictly positive lease window
    if (safeList.length > 0 && !hasValidLeaseWindow) {
      return {
        verified: false,
        verificationToken: fallbackToken,
        serverNow: null,
        leaseExpiresAt: null,
        localLeaseDeadlineMs: null,
        safeToDeletePaths: [],
        referencedPaths: referenced,
        abortedPaths: aborted,
        manualReviewPaths,
        staleRejectedPaths,
        alreadyDeletedPaths,
      };
    }

    return {
      verified: true,
      verificationToken: nextToken,
      serverNow: hasValidLeaseWindow ? serverNow : null,
      leaseExpiresAt: hasValidLeaseWindow ? leaseExpiresAt : null,
      localLeaseDeadlineMs,
      safeToDeletePaths: safeList,
      referencedPaths: referenced,
      abortedPaths: aborted,
      manualReviewPaths,
      staleRejectedPaths,
      alreadyDeletedPaths,
    };
  } catch {
    return {
      verified: false,
      verificationToken: fallbackToken,
      serverNow: null,
      leaseExpiresAt: null,
      localLeaseDeadlineMs: null,
      safeToDeletePaths: [],
      referencedPaths: [],
      abortedPaths: [],
      manualReviewPaths: [],
      staleRejectedPaths: [],
      alreadyDeletedPaths: [],
    };
  }
}

export async function checkStorageObjectAbsent(
  supabaseUrl: string,
  serviceHeaders: Record<string, string>,
  objectPath: string,
  timeoutMs = 8_000
): Promise<{ confirmedAbsent: boolean }> {
  const clean = String(objectPath || '').trim().replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\') || clean.includes('\0')) {
    return { confirmedAbsent: false };
  }
  const encodedPath = clean
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const targetUrl = `${supabaseUrl}/storage/v1/object/authenticated/${WEBSITE_ASSETS_BUCKET}/${encodedPath}`;
  const isNotFoundBody = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return false;
    return /"statusCode"\s*:\s*"?404\b|"error"\s*:\s*"?not_found|NoSuchKey|Object not found/i.test(
      trimmed
    );
  };
  try {
    const headResp = await fetchWithTimeout(
      targetUrl,
      { method: 'HEAD', headers: serviceHeaders },
      Math.min(timeoutMs, 8_000)
    );
    if (headResp.status === 404) {
      return { confirmedAbsent: true };
    }
    if (headResp.status === 400) {
      const headText = await headResp.text().catch(() => '');
      if (isNotFoundBody(headText)) {
        return { confirmedAbsent: true };
      }
      const getResp = await fetchWithTimeout(
        targetUrl,
        { method: 'GET', headers: serviceHeaders },
        Math.min(timeoutMs, 8_000)
      );
      if (getResp.status === 404) {
        return { confirmedAbsent: true };
      }
      if (getResp.status === 400) {
        const getText = await getResp.text().catch(() => '');
        return { confirmedAbsent: isNotFoundBody(getText) };
      }
    }
    return { confirmedAbsent: false };
  } catch {
    return { confirmedAbsent: false };
  }
}

export async function removeStorageObjectsBatch(
  supabaseUrl: string,
  serviceHeaders: Record<string, string>,
  paths: string[],
  opts?: {
    excludePathsLower?: Set<string>;
    initialLeaseDeadlineMs?: number | null;
    preDeleteVerify?: (batchPaths: string[]) => Promise<{
      verified: boolean;
      localLeaseDeadlineMs?: number | null;
      safeToDeletePaths: string[];
      referencedPaths: string[];
      abortedPaths: string[];
      manualReviewPaths?: string[];
      staleRejectedPaths?: string[];
      alreadyDeletedPaths?: string[];
    }>;
  }
): Promise<{
  deletedCount: number;
  deletedPaths: string[];
  failedPaths: string[];
  abortedPaths: string[];
  unverifiedPaths: string[];
  skippedAlreadyDeletedCount: number;
  warning?: string;
}> {
  const dedupedPaths: string[] = [];
  const seenCandidateLower = new Set<string>();
  let skippedAlreadyDeletedCount = 0;

  for (const rawPath of paths) {
    const clean = String(rawPath || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (opts?.excludePathsLower?.has(lower)) {
      skippedAlreadyDeletedCount += 1;
      continue;
    }
    if (seenCandidateLower.has(lower)) continue;
    seenCandidateLower.add(lower);
    dedupedPaths.push(clean);
  }

  if (dedupedPaths.length === 0) {
    return {
      deletedCount: 0,
      deletedPaths: [],
      failedPaths: [],
      abortedPaths: [],
      unverifiedPaths: [],
      skippedAlreadyDeletedCount,
    };
  }

  let deletedCount = 0;
  const deletedPaths: string[] = [];
  const seenDeletedLower = new Set<string>();
  const failedPaths: string[] = [];
  const abortedPaths: string[] = [];
  const abortedLower = new Set<string>();
  const unverifiedPaths: string[] = [];
  let warning: string | undefined;

  const recordAborted = (p: string) => {
    const clean = p.trim();
    const lower = clean.toLowerCase();
    if (!clean || abortedLower.has(lower)) return;
    abortedLower.add(lower);
    abortedPaths.push(clean);
  };

  for (let i = 0; i < dedupedPaths.length; i += 100) {
    const chunk = dedupedPaths.slice(i, i + 100);
    let safeChunk = chunk;
    let chunkLeaseDeadlineMs: number | null | undefined = opts?.initialLeaseDeadlineMs ?? null;

    if (opts?.preDeleteVerify) {
      const confirmRes = await opts.preDeleteVerify(chunk);
      if (!confirmRes.verified) {
        unverifiedPaths.push(...chunk);
        warning =
          'Pre-deletion global Storage reference confirmation failed; unverified objects were preserved for manual review.';
        continue;
      }
      chunkLeaseDeadlineMs = confirmRes.localLeaseDeadlineMs ?? null;
      for (const rp of confirmRes.referencedPaths) recordAborted(rp);
      for (const ap of confirmRes.abortedPaths) recordAborted(ap);
      if (Array.isArray(confirmRes.alreadyDeletedPaths) && confirmRes.alreadyDeletedPaths.length > 0) {
        skippedAlreadyDeletedCount += confirmRes.alreadyDeletedPaths.length;
      }
      if (Array.isArray(confirmRes.manualReviewPaths) && confirmRes.manualReviewPaths.length > 0) {
        unverifiedPaths.push(...confirmRes.manualReviewPaths);
      }
      if (Array.isArray(confirmRes.staleRejectedPaths) && confirmRes.staleRejectedPaths.length > 0) {
        unverifiedPaths.push(...confirmRes.staleRejectedPaths);
        warning =
          warning ||
          'Cleanup worker lease expired or was superseded; unconfirmed objects were flagged for manual review. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.';
      }

      const safeLowerSet = new Set(
        confirmRes.safeToDeletePaths.map((p) => p.trim().toLowerCase())
      );
      safeChunk = chunk.filter((p) => {
        const lower = p.trim().toLowerCase();
        return safeLowerSet.has(lower) && !abortedLower.has(lower) && !seenDeletedLower.has(lower);
      });
    }

    if (safeChunk.length === 0) continue;

    // Enforce remaining lease budget before sending any external Storage DELETE request
    const budget = computeEffectiveDeleteTimeoutMs(chunkLeaseDeadlineMs);
    if (!budget.allowed) {
      unverifiedPaths.push(...safeChunk);
      warning =
        warning ||
        (budget.remainingLeaseMs === null
          ? 'Missing or invalid cleanup lease deadline; affected objects were preserved and flagged for manual review without issuing Storage DELETE.'
          : 'Remaining cleanup lease budget is below the minimum safe DELETE window (30s); affected objects were preserved and flagged for manual review.');
      continue;
    }

    try {
      const resp = await fetchWithTimeout(
        `${supabaseUrl}/storage/v1/object/${WEBSITE_ASSETS_BUCKET}`,
        {
          method: 'DELETE',
          headers: serviceHeaders,
          body: JSON.stringify({ prefixes: safeChunk }),
        },
        budget.timeoutMs
      );
      if (resp.ok) {
        const respJson = await resp.json().catch(() => null);
        let batchDeleted: string[] = [];
        if (Array.isArray(respJson)) {
          const safeMap = new Map<string, string>();
          for (const sp of safeChunk) safeMap.set(sp.trim().toLowerCase(), sp);
          for (const item of respJson) {
            let rawName =
              item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string'
                ? String((item as { name: string }).name).trim()
                : typeof item === 'string'
                ? item.trim()
                : '';
            rawName = rawName.replace(/^\/+/, '');
            if (rawName.toLowerCase().startsWith(`${WEBSITE_ASSETS_BUCKET}/`)) {
              rawName = rawName.slice(WEBSITE_ASSETS_BUCKET.length + 1);
            }
            if (!rawName) continue;
            const matched = safeMap.get(rawName.toLowerCase());
            if (matched) batchDeleted.push(matched);
          }
          const confirmedLower = new Set(batchDeleted.map((p) => p.trim().toLowerCase()));
          const unconfirmed = safeChunk.filter(
            (sp) => !confirmedLower.has(sp.trim().toLowerCase())
          );
          if (unconfirmed.length > 0) {
            const stillUnconfirmed: string[] = [];
            for (const candidatePath of unconfirmed) {
              const absenceCheck = await checkStorageObjectAbsent(
                supabaseUrl,
                serviceHeaders,
                candidatePath,
                budget.timeoutMs
              );
              if (absenceCheck.confirmedAbsent) {
                batchDeleted.push(candidatePath);
              } else {
                stillUnconfirmed.push(candidatePath);
              }
            }
            if (stillUnconfirmed.length > 0) {
              failedPaths.push(...stillUnconfirmed);
              warning =
                'Some storage files could not be confirmed deleted after database deletion and remain queued for retry.';
            }
          }
        } else {
          unverifiedPaths.push(...safeChunk);
          warning =
            'Storage service returned an unexpected response format; affected objects were flagged for manual review. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.';
        }

        for (const dp of batchDeleted) {
          const lower = dp.trim().toLowerCase();
          if (seenDeletedLower.has(lower)) continue;
          seenDeletedLower.add(lower);
          deletedPaths.push(dp);
          deletedCount += 1;
        }
      } else if (resp.status >= 500) {
        failedPaths.push(...safeChunk);
        unverifiedPaths.push(...safeChunk);
        warning = `Storage service returned HTTP ${resp.status}; because the external DELETE request cannot be proven terminated, affected objects were flagged for manual review. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.`;
      } else {
        failedPaths.push(...safeChunk);
        warning = 'Some storage files could not be removed automatically after database deletion.';
      }
    } catch {
      unverifiedPaths.push(...safeChunk);
      warning =
        'Storage service cleanup encountered a timeout, abort, or network error; because the external DELETE request may still complete, affected objects were flagged for manual review. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.';
    }
  }

  return {
    deletedCount,
    deletedPaths,
    failedPaths,
    abortedPaths,
    unverifiedPaths,
    skippedAlreadyDeletedCount,
    ...(warning ? { warning } : {}),
  };
}

async function collectProtectedAssetPathsForOwner(
  supabaseUrl: string,
  serviceHeaders: Record<string, string>,
  ownerUserId: string,
  excludeWebsiteId: string,
  excludedProductIds: Set<string>,
  excludeStoreId: string,
  preservedStoreId = ''
): Promise<{ protectedPaths: Set<string>; hadError: boolean }> {
  const protectedPaths = new Set<string>();
  let hadError = false;
  if (!UUID_REGEX.test(ownerUserId)) {
    return { protectedPaths, hadError: true };
  }

  try {
    const ownerSiblingsResp = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/subscribed_websites?user_id=eq.${encodeURIComponent(
        ownerUserId
      )}&select=id,user_id,store_id,config`,
      { method: 'GET', headers: serviceHeaders },
      12_000
    );
    if (!ownerSiblingsResp.ok) {
      return { protectedPaths, hadError: true };
    }
    const rows = (await ownerSiblingsResp.json()) as Array<{
      id: string;
      user_id?: string | null;
      store_id?: string | null;
      config?: unknown;
    }>;
    const siblingMap = new Map<
      string,
      { id: string; user_id?: string | null; store_id?: string | null; config?: unknown }
    >();
    for (const r of Array.isArray(rows) ? rows : []) {
      if (r?.id && r.id.toLowerCase() !== excludeWebsiteId.toLowerCase()) {
        siblingMap.set(r.id.toLowerCase(), r);
      }
    }

    if (UUID_REGEX.test(preservedStoreId)) {
      const storeSiblingsResp = await fetchWithTimeout(
        `${supabaseUrl}/rest/v1/subscribed_websites?store_id=eq.${encodeURIComponent(
          preservedStoreId
        )}&select=id,user_id,store_id,config`,
        { method: 'GET', headers: serviceHeaders },
        12_000
      );
      if (!storeSiblingsResp.ok) {
        hadError = true;
      } else {
        const sRows = (await storeSiblingsResp.json()) as Array<{
          id: string;
          user_id?: string | null;
          store_id?: string | null;
          config?: unknown;
        }>;
        for (const r of Array.isArray(sRows) ? sRows : []) {
          if (r?.id && r.id.toLowerCase() !== excludeWebsiteId.toLowerCase()) {
            siblingMap.set(r.id.toLowerCase(), r);
          }
        }
      }
    }

    const otherSites = Array.from(siblingMap.values());
    for (const other of otherSites) {
      collectJsonbAssetPaths(other.config, protectedPaths);
    }

    const survivingStoreIds = new Set<string>();
    for (const s of otherSites) {
      const sid = String(s.store_id || '').trim();
      if (
        UUID_REGEX.test(sid) &&
        (!excludeStoreId || sid.toLowerCase() !== excludeStoreId.toLowerCase())
      ) {
        survivingStoreIds.add(sid);
      }
    }
    if (
      UUID_REGEX.test(preservedStoreId) &&
      (!excludeStoreId || preservedStoreId.toLowerCase() !== excludeStoreId.toLowerCase())
    ) {
      survivingStoreIds.add(preservedStoreId);
    }

    const storeIdList = Array.from(survivingStoreIds);
    if (storeIdList.length > 0) {
      const inClause = storeIdList.join(',');
      const [otherProdsResp, otherOrdersResp, storesLogoRes, storesBannerRes] = await Promise.all([
        fetchWithTimeout(
          `${supabaseUrl}/rest/v1/products?store_id=in.(${inClause})&select=id,image_url`,
          { method: 'GET', headers: serviceHeaders },
          12_000
        ),
        fetchWithTimeout(
          `${supabaseUrl}/rest/v1/orders?store_id=in.(${inClause})&select=id,items`,
          { method: 'GET', headers: serviceHeaders },
          12_000
        ),
        fetchJsonAllowingMissingColumn(
          `${supabaseUrl}/rest/v1/stores?id=in.(${inClause})&select=id,logo_url`,
          serviceHeaders
        ),
        fetchJsonAllowingMissingColumn(
          `${supabaseUrl}/rest/v1/stores?id=in.(${inClause})&select=id,banner_url`,
          serviceHeaders
        ),
      ]);

      if (!otherProdsResp.ok) {
        hadError = true;
      } else {
        const otherProds = (await otherProdsResp.json()) as Array<{
          id: string;
          image_url?: string | null;
        }>;
        for (const op of Array.isArray(otherProds) ? otherProds : []) {
          if (!excludedProductIds.has(op.id.toLowerCase())) {
            const p = extractWebsiteAssetPath(op.image_url);
            if (p) protectedPaths.add(p);
          }
        }
      }

      if (!otherOrdersResp.ok) {
        hadError = true;
      } else {
        const otherOrders = (await otherOrdersResp.json()) as Array<{
          id?: string;
          items?: unknown;
        }>;
        for (const ord of Array.isArray(otherOrders) ? otherOrders : []) {
          collectJsonbAssetPaths(ord?.items, protectedPaths);
        }
      }

      if (!storesLogoRes.ok) {
        hadError = true;
      } else {
        for (const st of storesLogoRes.rows) {
          const p = extractWebsiteAssetPath(st?.logo_url);
          if (p) protectedPaths.add(p);
        }
      }

      if (!storesBannerRes.ok) {
        hadError = true;
      } else {
        for (const st of storesBannerRes.rows) {
          const p = extractWebsiteAssetPath(st?.banner_url);
          if (p) protectedPaths.add(p);
        }
      }
    }

    const ownerProfileRes = await fetchJsonAllowingMissingColumn(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(
        ownerUserId
      )}&select=id,avatar_url&limit=1`,
      serviceHeaders
    );
    if (!ownerProfileRes.ok) {
      hadError = true;
    } else if (ownerProfileRes.rows[0]) {
      const p = extractWebsiteAssetPath(ownerProfileRes.rows[0].avatar_url);
      if (p) protectedPaths.add(p);
    }

    // Also protect surviving sibling blog posts, product categories, and business module records
    const survivingWebsiteIds = otherSites
      .map((s) => String(s.id || '').trim())
      .filter((id) => UUID_REGEX.test(id));
    const [blogRefsRes, catRefsRes, bmrRefsRes] = await Promise.all([
      fetchJsonAllowingMissingTable(
        buildSurvivingBlogPostsQueryUrl(supabaseUrl, survivingWebsiteIds),
        serviceHeaders
      ),
      storeIdList.length > 0
        ? fetchJsonAllowingMissingTable(
            `${supabaseUrl}/rest/v1/product_categories?store_id=in.(${storeIdList.join(
              ','
            )})&select=id,website_id,image_url`,
            serviceHeaders
          )
        : Promise.resolve({ ok: true, missingTable: false, rows: [] }),
      survivingWebsiteIds.length > 0
        ? fetchJsonAllowingMissingTable(
            `${supabaseUrl}/rest/v1/business_module_records?website_id=in.(${survivingWebsiteIds.join(
              ','
            )})&select=id,payload`,
            serviceHeaders
          )
        : Promise.resolve({ ok: true, missingTable: false, rows: [] }),
    ]);

    if (!blogRefsRes.ok) {
      hadError = true;
    } else {
      for (const bp of blogRefsRes.rows) {
        if (String(bp?.website_id || '').toLowerCase() === excludeWebsiteId.toLowerCase()) {
          continue;
        }
        const cp = extractWebsiteAssetPath(bp?.cover_image_url);
        if (cp) protectedPaths.add(cp);
        collectTextEmbeddedAssetPaths(bp?.content, protectedPaths);
        collectTextEmbeddedAssetPaths(bp?.excerpt, protectedPaths);
      }
    }

    if (!catRefsRes.ok) {
      hadError = true;
    } else {
      for (const cat of catRefsRes.rows) {
        if (String(cat?.website_id || '').toLowerCase() === excludeWebsiteId.toLowerCase()) {
          continue;
        }
        const cp = extractWebsiteAssetPath(cat?.image_url);
        if (cp) protectedPaths.add(cp);
      }
    }

    if (!bmrRefsRes.ok) {
      hadError = true;
    } else {
      for (const rec of bmrRefsRes.rows) {
        collectJsonbAssetPaths(rec?.payload, protectedPaths);
      }
    }
  } catch {
    hadError = true;
  }

  return { protectedPaths, hadError };
}

export interface StorageCleanupRecordResult {
  recorded: boolean;
  failureCode?: string;
  failureMessage?: string;
  lateConcurrentReferencePaths: string[];
  rejectedReservationPaths?: string[];
  staleLeaseRejected?: boolean;
  deletedObjectsCount?: number;
  cleanupStatus?: 'pending' | 'partial_failed' | 'manual_review_required' | 'completed' | 'skipped';
  manualReviewRequired?: boolean;
  manualReviewPaths?: string[];
}

export interface StorageCleanupRetryResponseInput {
  websiteId: string;
  finalStatus: 'completed' | 'partial_failed' | 'manual_review_required';
  recordRes: StorageCleanupRecordResult;
  deletedCount: number;
  failedPaths: string[];
  finalManualArr: string[];
  finalManualRequired: boolean;
  finalWarning?: string;
  finalPreservedArr: string[];
  concurrentConflicts: string[];
}

export interface StorageCleanupRetryResponsePayload {
  ok: true;
  success: true;
  idempotent: false;
  code: string;
  message: string;
  websiteId: string;
  cleanupStatus: 'pending' | 'partial_failed' | 'manual_review_required' | 'completed' | 'skipped';
  deletedStorageObjects: number;
  failedStoragePaths: string[];
  manualReviewRequired: boolean;
  manualReviewAssetPaths: string[];
  preservedReferencedAssetPaths: string[];
  storageCleanupRecordingFailed?: boolean;
  storageCleanupRecordingErrorCode?: string;
  staleLeaseRejected?: boolean;
  rejectedReservationPaths?: string[];
  concurrentReferenceConflicts?: string[];
  storageCleanupWarning?: string;
}

export function buildStorageCleanupRetryResponse(
  input: StorageCleanupRetryResponseInput
): StorageCleanupRetryResponsePayload {
  const {
    websiteId,
    finalStatus,
    recordRes,
    deletedCount,
    failedPaths,
    finalManualArr,
    finalManualRequired,
    finalWarning,
    finalPreservedArr,
    concurrentConflicts,
  } = input;

  const rejectedPaths = Array.isArray(recordRes.rejectedReservationPaths)
    ? recordRes.rejectedReservationPaths
    : [];
  const staleRejected = recordRes.staleLeaseRejected === true || rejectedPaths.length > 0;
  const hasLateConflicts = recordRes.lateConcurrentReferencePaths.length > 0;

  let rawEffectiveStatus =
    recordRes.recorded && recordRes.cleanupStatus ? recordRes.cleanupStatus : finalStatus;
  if (
    recordRes.recorded &&
    (staleRejected || hasLateConflicts || recordRes.manualReviewRequired === true) &&
    rawEffectiveStatus === 'completed'
  ) {
    rawEffectiveStatus = 'manual_review_required';
  }
  const effectiveManualArr =
    recordRes.recorded && Array.isArray(recordRes.manualReviewPaths)
      ? recordRes.manualReviewPaths
      : finalManualArr;
  const effectiveManualRequired =
    recordRes.recorded && typeof recordRes.manualReviewRequired === 'boolean'
      ? recordRes.manualReviewRequired || staleRejected || hasLateConflicts
      : finalManualRequired || effectiveManualArr.length > 0 || staleRejected || hasLateConflicts;

  if (!recordRes.recorded) {
    const isMissingJob = recordRes.failureCode === 'CLEANUP_JOB_NOT_FOUND';
    const codeSuffix = recordRes.failureCode ? ` (${recordRes.failureCode})` : '';
    const detailSuffix = recordRes.failureMessage ? ` Details: ${recordRes.failureMessage}` : '';
    const unrecordedCleanupStatus:
      | 'pending'
      | 'partial_failed'
      | 'manual_review_required'
      | 'skipped' =
      rawEffectiveStatus === 'completed'
        ? isMissingJob
          ? 'manual_review_required'
          : 'partial_failed'
        : rawEffectiveStatus;

    const warning = isMissingJob
      ? `Storage cleanup executed (${deletedCount} object(s) deleted), but recording the result failed because no cleanup job record exists (CLEANUP_JOB_NOT_FOUND). Storage deletions may already have occurred; manual database and Storage inspection is required. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.${detailSuffix}`
      : `Storage cleanup executed (${deletedCount} object(s) deleted), but persisting the cleanup result failed${codeSuffix}. Storage deletions may already have occurred; retry recording or inspect the cleanup job manually. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.${detailSuffix}`;

    const message = isMissingJob
      ? `Cleanup executed, but no cleanup job record exists (CLEANUP_JOB_NOT_FOUND). Storage deletions may already have occurred; manual inspection is required.`
      : `Cleanup executed, but recording the cleanup result failed${codeSuffix}. Storage deletions may already have occurred; please retry or inspect manually.`;

    return {
      ok: true,
      success: true,
      idempotent: false,
      code: 'STORAGE_CLEANUP_RECORDING_FAILED',
      message,
      websiteId,
      cleanupStatus: unrecordedCleanupStatus,
      deletedStorageObjects: deletedCount,
      failedStoragePaths: failedPaths,
      manualReviewRequired: isMissingJob ? true : effectiveManualRequired,
      manualReviewAssetPaths: effectiveManualArr,
      preservedReferencedAssetPaths: finalPreservedArr,
      storageCleanupRecordingFailed: true,
      ...(recordRes.failureCode ? { storageCleanupRecordingErrorCode: recordRes.failureCode } : {}),
      ...(concurrentConflicts.length > 0 ? { concurrentReferenceConflicts: concurrentConflicts } : {}),
      storageCleanupWarning: warning,
    };
  }

  const responseCode =
    rawEffectiveStatus === 'completed'
      ? 'STORAGE_CLEANUP_COMPLETED'
      : rawEffectiveStatus === 'manual_review_required'
      ? 'STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED'
      : 'STORAGE_CLEANUP_PARTIAL';

  const effectiveWarning =
    finalWarning ||
    (staleRejected
      ? 'One or more deleted paths were rejected because the worker reservation token expired or did not match; affected objects were flagged for manual review.'
      : hasLateConflicts
      ? 'A late concurrent reference was detected for one or more reserved storage paths; manual review is required.'
      : effectiveManualRequired
      ? 'One or more storage objects could not be proven exclusive and were preserved for manual review.'
      : undefined);

  return {
    ok: true,
    success: true,
    idempotent: false,
    code: responseCode,
    message:
      rawEffectiveStatus === 'completed'
        ? 'Pending storage cleanup completed successfully.'
        : rawEffectiveStatus === 'manual_review_required'
        ? 'Unconfirmed or ambiguous storage objects were flagged for manual review. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.'
        : 'Storage cleanup retried, though some objects remain pending retry.',
    websiteId,
    cleanupStatus: rawEffectiveStatus,
    deletedStorageObjects: deletedCount,
    failedStoragePaths: failedPaths,
    manualReviewRequired: effectiveManualRequired,
    manualReviewAssetPaths: effectiveManualArr,
    preservedReferencedAssetPaths: finalPreservedArr,
    ...(staleRejected ? { staleLeaseRejected: true } : {}),
    ...(rejectedPaths.length > 0 ? { rejectedReservationPaths: rejectedPaths } : {}),
    ...(concurrentConflicts.length > 0 ? { concurrentReferenceConflicts: concurrentConflicts } : {}),
    ...(effectiveWarning ? { storageCleanupWarning: effectiveWarning } : {}),
  };
}

export function buildDeleteRecordingOutcome(params: {
  cleanupRecordedStatus: 'pending' | 'partial_failed' | 'manual_review_required' | 'completed' | 'skipped';
  deletedCount: number;
  manualReviewRequired: boolean;
  existingWarning?: string;
  recordRes: StorageCleanupRecordResult;
}): {
  storageCleanupStatus: 'pending' | 'partial_failed' | 'manual_review_required' | 'completed' | 'skipped';
  manualReviewRequired: boolean;
  storageCleanupWarning?: string;
  storageCleanupRecordingFailed?: true;
  storageCleanupRecordingErrorCode?: string;
  staleLeaseRejected?: true;
  rejectedReservationPaths?: string[];
} {
  const { cleanupRecordedStatus, deletedCount, manualReviewRequired, existingWarning, recordRes } =
    params;
  if (recordRes.recorded) {
    const rejectedPaths = Array.isArray(recordRes.rejectedReservationPaths)
      ? recordRes.rejectedReservationPaths
      : [];
    const staleRejected = recordRes.staleLeaseRejected === true || rejectedPaths.length > 0;
    const hasLateConflicts = recordRes.lateConcurrentReferencePaths.length > 0;
    const dbRequiresManualReview =
      recordRes.manualReviewRequired === true ||
      recordRes.cleanupStatus === 'manual_review_required';
    const resolvedStatus =
      (staleRejected || hasLateConflicts || dbRequiresManualReview) &&
      cleanupRecordedStatus === 'completed'
        ? 'manual_review_required'
        : recordRes.cleanupStatus
        ? recordRes.cleanupStatus
        : cleanupRecordedStatus;
    const resolvedManualRequired =
      manualReviewRequired || staleRejected || hasLateConflicts || dbRequiresManualReview;
    const resolvedWarning =
      existingWarning ||
      (staleRejected
        ? 'Database deletion committed, but one or more storage paths failed reservation token or lease-expiry fencing and were flagged for manual review.'
        : hasLateConflicts
        ? 'Database deletion committed, but a late concurrent reference was detected for one or more reserved paths; manual review is required.'
        : dbRequiresManualReview
        ? 'Database deletion committed, but one or more storage paths remain held in manual_review_required status until reviewed by an operator.'
        : undefined);
    return {
      storageCleanupStatus: resolvedStatus,
      manualReviewRequired: resolvedManualRequired,
      ...(resolvedWarning ? { storageCleanupWarning: resolvedWarning } : {}),
      ...(staleRejected ? { staleLeaseRejected: true as const } : {}),
      ...(rejectedPaths.length > 0 ? { rejectedReservationPaths: rejectedPaths } : {}),
    };
  }

  const isMissingJob = recordRes.failureCode === 'CLEANUP_JOB_NOT_FOUND';
  const codeSuffix = recordRes.failureCode ? ` (${recordRes.failureCode})` : '';
  const detailSuffix = recordRes.failureMessage ? ` Details: ${recordRes.failureMessage}` : '';
  const unrecordedStatus =
    cleanupRecordedStatus === 'completed'
      ? isMissingJob
        ? 'manual_review_required'
        : 'partial_failed'
      : cleanupRecordedStatus;

  const warning = isMissingJob
    ? `Database deletion committed and Storage cleanup may already have run (${deletedCount} object(s) deleted), but recording the cleanup result failed because no cleanup job record exists (CLEANUP_JOB_NOT_FOUND). Manual database and Storage inspection is required. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.${detailSuffix}`
    : `Database deletion committed and Storage cleanup may already have run (${deletedCount} object(s) deleted), but recording the cleanup result failed${codeSuffix}. Retry storage cleanup recording or inspect the cleanup job manually. Under the 6-state reservation model, affected paths in reserved, failed, or manual_review status remain blocked until confirmed deleted or resolved by operator review.${detailSuffix}`;

  return {
    storageCleanupStatus: unrecordedStatus,
    manualReviewRequired: isMissingJob ? true : manualReviewRequired,
    storageCleanupWarning: warning,
    storageCleanupRecordingFailed: true,
    ...(recordRes.failureCode ? { storageCleanupRecordingErrorCode: recordRes.failureCode } : {}),
  };
}

export function shouldSkipZeroPathCleanupRecording(params: {
  storageCleanupJobId: unknown;
  rpcOwnerUserId: unknown;
  hasValidOwnerUid: boolean;
  hasValidWebsiteMatch: boolean;
  hasValidIsSharedFlag: boolean;
  hasValidDeletedStoreId: boolean;
  hasInconsistentSharedState: boolean;
  hasMismatchedDeletedStoreId: boolean;
  siblingLookupFailed: boolean;
  rpcManualReviewRequired: boolean;
  manualReviewRequired: boolean;
  rpcCleanupObjectPathsRaw: unknown;
  rpcManualReviewPathsRaw: unknown;
  manualReviewAssetPaths: string[];
  preRpcWebsiteScopedPathCount: number;
  preRpcWebsiteUncertainPathCount: number;
  deletedCount: number;
  failedPathCount: number;
  abortedPathCount: number;
  unverifiedPathCount: number;
}): boolean {
  const isStrictlyEmptyArray = (val: unknown): boolean => Array.isArray(val) && val.length === 0;

  return (
    params.storageCleanupJobId === null &&
    params.rpcOwnerUserId === null &&
    params.hasValidOwnerUid === false &&
    params.hasValidWebsiteMatch === true &&
    params.hasValidIsSharedFlag === true &&
    params.hasValidDeletedStoreId === true &&
    params.hasInconsistentSharedState === false &&
    params.hasMismatchedDeletedStoreId === false &&
    params.siblingLookupFailed === false &&
    params.rpcManualReviewRequired === false &&
    params.manualReviewRequired === false &&
    isStrictlyEmptyArray(params.rpcCleanupObjectPathsRaw) &&
    isStrictlyEmptyArray(params.rpcManualReviewPathsRaw) &&
    params.manualReviewAssetPaths.length === 0 &&
    params.preRpcWebsiteScopedPathCount === 0 &&
    params.preRpcWebsiteUncertainPathCount === 0 &&
    params.deletedCount === 0 &&
    params.failedPathCount === 0 &&
    params.abortedPathCount === 0 &&
    params.unverifiedPathCount === 0
  );
}

export async function recordStorageCleanupResultBestEffort(
  supabaseUrl: string,
  serviceHeaders: Record<string, string>,
  params: {
    websiteId: string;
    adminId: string;
    status: 'pending' | 'partial_failed' | 'manual_review_required' | 'completed' | 'skipped';
    deletedCount: number;
    deletedPaths?: string[];
    verificationToken?: string | null;
    failedPaths: string[];
    manualReviewPaths?: string[];
    error?: string | null;
  }
): Promise<StorageCleanupRecordResult> {
  try {
    const resp = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/rpc/admin_record_website_storage_cleanup_result`,
      {
        method: 'POST',
        headers: serviceHeaders,
        body: JSON.stringify({
          p_website_id: params.websiteId,
          p_admin_id: params.adminId,
          p_status: params.status,
          p_deleted_count: params.deletedCount,
          p_failed_paths: params.failedPaths.slice(0, 500),
          p_error: params.error || null,
          p_manual_review_paths: params.manualReviewPaths
            ? params.manualReviewPaths.slice(0, 500)
            : null,
          p_deleted_paths: Array.isArray(params.deletedPaths)
            ? params.deletedPaths.slice(0, 1000)
            : [],
          p_verification_token:
            typeof params.verificationToken === 'string' &&
            UUID_REGEX.test(params.verificationToken.trim())
              ? params.verificationToken.trim()
              : null,
        }),
      },
      STORAGE_RECORD_RPC_TIMEOUT_MS
    );

    const rawText = await resp.text().catch(() => '');
    let parsed: unknown = null;
    let jsonValid = false;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
        jsonValid = true;
      } catch {
        jsonValid = false;
      }
    }

    const payload =
      jsonValid && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as {
            success?: unknown;
            code?: unknown;
            message?: unknown;
            error?: unknown;
            lateConcurrentReferencePaths?: unknown;
            rejectedReservationPaths?: unknown;
            staleLeaseRejected?: unknown;
            deletedObjectsCount?: unknown;
            cleanupStatus?: unknown;
            manualReviewRequired?: unknown;
            manualReviewPaths?: unknown;
          })
        : null;

    const rpcCode =
      typeof payload?.code === 'string' && payload.code.trim().length > 0
        ? payload.code.trim()
        : undefined;
    const rpcMessage =
      typeof payload?.message === 'string' && payload.message.trim().length > 0
        ? payload.message.trim()
        : typeof payload?.error === 'string' && payload.error.trim().length > 0
        ? payload.error.trim()
        : undefined;

    if (!resp.ok) {
      return {
        recorded: false,
        failureCode: rpcCode || `HTTP_${resp.status}`,
        failureMessage: rpcMessage || `Storage cleanup recording RPC failed with HTTP ${resp.status}.`,
        lateConcurrentReferencePaths: [],
      };
    }

    if (!payload) {
      return {
        recorded: false,
        failureCode: 'MALFORMED_RECORDING_RESPONSE',
        failureMessage: 'Storage cleanup recording RPC returned an empty or malformed JSON response.',
        lateConcurrentReferencePaths: [],
      };
    }

    if (payload.success !== true) {
      return {
        recorded: false,
        failureCode: rpcCode || 'RECORDING_RPC_REJECTED',
        failureMessage: rpcMessage || 'Storage cleanup recording RPC did not confirm success.',
        lateConcurrentReferencePaths: [],
      };
    }

    const lateConcurrentReferencePaths = Array.isArray(payload.lateConcurrentReferencePaths)
      ? payload.lateConcurrentReferencePaths.filter(
          (p): p is string => typeof p === 'string' && p.length > 0
        )
      : [];
    const rejectedReservationPaths = Array.isArray(payload.rejectedReservationPaths)
      ? payload.rejectedReservationPaths.filter(
          (p): p is string => typeof p === 'string' && p.length > 0
        )
      : [];
    const staleLeaseRejected = payload.staleLeaseRejected === true;
    const deletedObjectsCount =
      typeof payload.deletedObjectsCount === 'number'
        ? payload.deletedObjectsCount
        : undefined;
    const rawStatus =
      typeof payload.cleanupStatus === 'string' ? payload.cleanupStatus.trim().toLowerCase() : '';
    const cleanupStatus =
      rawStatus === 'pending' ||
      rawStatus === 'partial_failed' ||
      rawStatus === 'manual_review_required' ||
      rawStatus === 'completed' ||
      rawStatus === 'skipped'
        ? rawStatus
        : undefined;
    const manualReviewRequired =
      typeof payload.manualReviewRequired === 'boolean'
        ? payload.manualReviewRequired
        : undefined;
    const manualReviewPaths = Array.isArray(payload.manualReviewPaths)
      ? payload.manualReviewPaths.filter(
          (p): p is string => typeof p === 'string' && p.trim().length > 0
        )
      : undefined;

    return {
      recorded: true,
      lateConcurrentReferencePaths,
      ...(rejectedReservationPaths.length > 0 ? { rejectedReservationPaths } : {}),
      ...(staleLeaseRejected ? { staleLeaseRejected } : {}),
      ...(deletedObjectsCount !== undefined ? { deletedObjectsCount } : {}),
      ...(cleanupStatus !== undefined ? { cleanupStatus } : {}),
      ...(manualReviewRequired !== undefined ? { manualReviewRequired } : {}),
      ...(manualReviewPaths !== undefined ? { manualReviewPaths } : {}),
    };
  } catch (err: unknown) {
    const rawMessage = err instanceof Error ? err.message : String(err || '');
    const isTimeout =
      (err instanceof Error && err.name === 'AbortError') ||
      /timeout|timed out|aborted/i.test(rawMessage);
    return {
      recorded: false,
      failureCode: isTimeout ? 'RECORDING_RPC_TIMEOUT' : 'RECORDING_RPC_NETWORK_ERROR',
      failureMessage:
        rawMessage ||
        (isTimeout
          ? 'Storage cleanup recording RPC timed out.'
          : 'Network error calling storage cleanup recording RPC.'),
      lateConcurrentReferencePaths: [],
    };
  }
}

export default async function handler(req: RequestWithBody, res: ServerResponse) {
  const originHeader = String(req.headers.origin || '').trim();
  const originAllowed = originHeader ? isAllowedAdminOrigin(originHeader) : false;
  if (originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Vary', 'Origin');

  if (req.method === 'OPTIONS') {
    if (originHeader && !originAllowed) {
      sendJson(res, 403, { code: 'CORS_ORIGIN_FORBIDDEN', error: 'Origin not allowed.' });
      return;
    }
    res.statusCode = 204;
    res.end();
    return;
  }

  if (originHeader && !originAllowed) {
    sendJson(res, 403, { code: 'CORS_ORIGIN_FORBIDDEN', error: 'Origin not allowed.' });
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed.' });
    return;
  }

  const clientIp = getClientIp(req);
  const preAuthHeader = String(req.headers.authorization || '').trim();
  const hasBearerShape =
    preAuthHeader.toLowerCase().startsWith('bearer ') && preAuthHeader.slice(7).trim().length >= 20;

  if (!hasBearerShape) {
    const unauthRl = await consumeAdminActionRateBucket(
      `rl:admin-website-action:unauth:${clientIp}`,
      25,
      60
    );
    if (!unauthRl.allowed) {
      res.setHeader('Retry-After', String(unauthRl.retryAfterSec));
      sendJson(res, 429, {
        code: 'RATE_LIMITED',
        retryAfterSec: unauthRl.retryAfterSec,
        error: `Too many unauthenticated requests. Please wait ${unauthRl.retryAfterSec}s and try again.`,
      });
      return;
    }
  } else {
    const ipRl = await consumeAdminActionRateBucket(`rl:admin-website-action:ip:${clientIp}`, 180, 60);
    if (!ipRl.allowed) {
      res.setHeader('Retry-After', String(ipRl.retryAfterSec));
      sendJson(res, 429, {
        code: 'RATE_LIMITED',
        retryAfterSec: ipRl.retryAfterSec,
        error: `Too many administrative requests from this network. Please wait ${ipRl.retryAfterSec}s and try again.`,
      });
      return;
    }
  }

  const envRes = resolveSupabaseServerEnv();
  if (!envRes.ok) {
    if (envRes.code === 'SUPABASE_PROJECT_MISMATCH') {
      try {
        console.error('[GoAMAAS Admin Website Action] Supabase project mismatch', envRes.details || {});
      } catch {}
    }
    sendJson(res, 503, {
      code: envRes.code,
      error: envRes.error,
    });
    return;
  }
  const env = envRes;

  const authHeader = String(req.headers.authorization || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    sendJson(res, 401, {
      code: 'UNAUTHORIZED',
      error: 'Authentication token is required.',
    });
    return;
  }
  const accessToken = authHeader.slice(7).trim();
  if (!accessToken || accessToken.length > 8192) {
    sendJson(res, 401, {
      code: 'UNAUTHORIZED',
      error: 'Invalid authentication token.',
    });
    return;
  }

  const bodyRes = await readJsonBody(req);
  if (bodyRes.kind === 'unsupported_media_type') {
    sendJson(res, 415, { code: 'UNSUPPORTED_MEDIA_TYPE', error: 'Content-Type must be application/json.' });
    return;
  }
  if (bodyRes.kind === 'too_large') {
    sendJson(res, 413, { code: 'PAYLOAD_TOO_LARGE', error: 'Request payload is too large.' });
    return;
  }
  if (bodyRes.kind === 'invalid_json') {
    sendJson(res, 400, { code: 'INVALID_JSON', error: 'Invalid JSON request payload.' });
    return;
  }

  const rawBody = bodyRes.body;
  const action = String(rawBody.action || '').trim().toLowerCase() as AdminWebsiteAction;
  const websiteId = String(rawBody.websiteId || '').trim();
  const requestId = String(rawBody.requestId || '').trim();
  const reason = String(rawBody.reason || '').trim().slice(0, 600);
  const notes = typeof rawBody.notes === 'string' ? rawBody.notes.trim().slice(0, 1000) : '';
  const gatewayId = String(rawBody.gatewayId || '').trim().toLowerCase();
  const gatewayUpdates =
    rawBody.updates && typeof rawBody.updates === 'object' && !Array.isArray(rawBody.updates)
      ? (rawBody.updates as Record<string, unknown>)
      : null;
  const confirmSubdomain = String(rawBody.confirmSubdomain || '').trim().toLowerCase();
  const explicitConfirmed = rawBody.explicitConfirmed === true;

  const isWebsiteTargetedAction =
    action === 'suspend' ||
    action === 'reactivate' ||
    action === 'renew' ||
    action === 'delete' ||
    action === 'retry_storage_cleanup' ||
    action === 'get_erasure_diagnostics' ||
    action === 'reverify_erasure_job';
  const isListCleanupsAction = action === 'list_storage_cleanups' || action === 'list_erasure_jobs';
  const isPaymentAction = action === 'approve_payment' || action === 'reject_payment';
  const isGatewayConfigAction = action === 'update_payment_gateway_config';

  if (
    !isWebsiteTargetedAction &&
    !isListCleanupsAction &&
    !isPaymentAction &&
    !isGatewayConfigAction
  ) {
    sendJson(res, 400, {
      code: 'INVALID_ACTION',
      error:
        'Unsupported action. Expected suspend, reactivate, renew, delete, retry_storage_cleanup, list_storage_cleanups, list_erasure_jobs, get_erasure_diagnostics, reverify_erasure_job, approve_payment, reject_payment, or update_payment_gateway_config.',
    });
    return;
  }

  if (isWebsiteTargetedAction && !UUID_REGEX.test(websiteId)) {
    sendJson(res, 400, {
      code: 'INVALID_WEBSITE_ID',
      error: 'A valid website UUID is required.',
    });
    return;
  }

  if (isPaymentAction && !UUID_REGEX.test(requestId)) {
    sendJson(res, 400, {
      code: 'INVALID_REQUEST_ID',
      error: 'A valid payment request UUID is required.',
    });
    return;
  }

  if (
    isGatewayConfigAction &&
    (!['bkash', 'nagad', 'bank_transfer', 'whatsapp_support'].includes(gatewayId) || !gatewayUpdates)
  ) {
    sendJson(res, 400, {
      code: 'INVALID_GATEWAY_CONFIG',
      error: 'A valid gatewayId and updates object are required.',
    });
    return;
  }

  if ((action === 'suspend' || action === 'reactivate' || action === 'renew') && !reason) {
    sendJson(res, 400, {
      code: 'REASON_REQUIRED',
      error: 'An explicit administrative reason is required for this lifecycle action.',
    });
    return;
  }

  if (action === 'reject_payment' && !reason) {
    sendJson(res, 400, {
      code: 'REASON_REQUIRED',
      error: 'Please provide a reason for rejecting this payment request.',
    });
    return;
  }

  if (action === 'delete' && (!explicitConfirmed || !confirmSubdomain)) {
    sendJson(res, 400, {
      code: 'DELETE_CONFIRMATION_REQUIRED',
      error: 'Permanent deletion requires subdomain verification and explicit final confirmation.',
    });
    return;
  }

  try {
    // 1. Validate caller JWT directly with Supabase Auth
    const authResp = await fetchWithTimeout(
      `${env.supabaseUrl}/auth/v1/user`,
      {
        method: 'GET',
        headers: {
          apikey: env.anonKey || env.serviceRoleKey,
          Authorization: `Bearer ${accessToken}`,
        },
      },
      12_000
    );

    if (!authResp.ok) {
      sendJson(res, 401, {
        code: 'INVALID_SESSION',
        error: 'Administrator session is invalid or expired. Please sign in again.',
      });
      return;
    }

    const authUser = (await authResp.json()) as SupabaseAuthUserPayload;
    const callerId = String(authUser?.id || '').trim();
    const callerEmail = String(authUser?.email || '').trim().toLowerCase();
    const isEmailVerified = Boolean(
      authUser?.email_confirmed_at ||
        authUser?.confirmed_at ||
        authUser?.user_metadata?.email_verified === true
    );
    const jwtClaims = decodeJwtClaims(accessToken);
    const jwtSub = typeof jwtClaims?.sub === 'string' ? jwtClaims.sub.trim() : '';

    if (jwtSub && callerId && jwtSub.toLowerCase() !== callerId.toLowerCase()) {
      sendJson(res, 401, {
        code: 'INVALID_SESSION',
        error: 'Administrator token subject mismatch. Please sign in again.',
      });
      return;
    }

    if (!UUID_REGEX.test(callerId) || !callerEmail || !isEmailVerified) {
      sendJson(res, 403, {
        code: 'FORBIDDEN_ADMIN_REQUIRED',
        error: 'Access denied. Verified administrator privileges are required.',
      });
      return;
    }

    if (callerEmail !== AUTHORIZED_ADMIN_EMAIL) {
      sendJson(res, 403, {
        code: 'FORBIDDEN_ADMIN_REQUIRED',
        error: 'Access denied. Only authorized platform administrators may perform this action.',
      });
      return;
    }

    // 2. Enforce AAL2 TOTP MFA unconditionally for ALL administrative actions.
    const hasVerifiedTotp = Array.isArray(authUser?.factors)
      ? authUser.factors.some((f) => f?.factor_type === 'totp' && f?.status === 'verified')
      : false;
    const isAal2 = jwtClaims?.aal === 'aal2';
    if (!hasVerifiedTotp || !isAal2) {
      sendJson(res, 403, {
        code: 'MFA_REQUIRED',
        error:
          'Verified TOTP multi-factor authenticator verification (AAL2) is required for all administrative actions.',
      });
      return;
    }

    const serviceHeaders = buildServiceRoleHeaders(env.serviceRoleKey);

    // 3. Authoritative server-side profile role check
    const profileResp = await fetchWithTimeout(
      `${env.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(callerId)}&select=id,email,role&limit=1`,
      { method: 'GET', headers: serviceHeaders },
      12_000
    );
    if (!profileResp.ok) {
      sendJson(res, 502, {
        code: 'ADMIN_ROLE_CHECK_FAILED',
        error: 'Unable to verify administrator role against database.',
      });
      return;
    }
    const profileRows = (await profileResp.json()) as Array<{
      id?: string;
      email?: string | null;
      role?: string | null;
    }>;
    const callerProfile = profileRows?.[0];
    const profileEmail = String(callerProfile?.email || '').trim().toLowerCase();
    if (
      !callerProfile ||
      callerProfile.role !== 'admin' ||
      (profileEmail && profileEmail !== AUTHORIZED_ADMIN_EMAIL)
    ) {
      sendJson(res, 403, {
        code: 'FORBIDDEN_ADMIN_REQUIRED',
        error: 'Access denied. Administrator role is required.',
      });
      return;
    }

    const callerRpcHeaders: Record<string, string> = {
      apikey: env.anonKey || env.serviceRoleKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };

    const actionRateScope = resolveAdminActionRateScope(action);
    const userOpRl = await consumeAdminActionRateBucket(
      `rl:admin-website-action:user:${callerId}:${actionRateScope.bucket}`,
      actionRateScope.maxReq,
      60
    );
    if (!userOpRl.allowed) {
      res.setHeader('Retry-After', String(userOpRl.retryAfterSec));
      sendJson(res, 429, {
        code: 'RATE_LIMITED',
        retryAfterSec: userOpRl.retryAfterSec,
        error: `Too many ${actionRateScope.bucket} administrative requests. Please wait ${userOpRl.retryAfterSec}s and try again.`,
      });
      return;
    }

    if (action === 'approve_payment') {
      const rpcResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/rpc/admin_approve_payment_request`,
        {
          method: 'POST',
          headers: callerRpcHeaders,
          body: JSON.stringify({
            p_request_id: requestId,
            p_admin_notes: notes || null,
          }),
        },
        15_000
      );

      if (!rpcResp.ok) {
        const errBody = (await rpcResp.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        const statusOut = rpcResp.status === 401 || rpcResp.status === 403 ? 403 : 502;
        sendJson(res, statusOut, {
          code: statusOut === 403 ? 'FORBIDDEN_ADMIN_REQUIRED' : 'RPC_ERROR',
          error:
            errBody?.message ||
            errBody?.error ||
            'RPC admin_approve_payment_request failed.',
        });
        return;
      }

      const rpcPayload = (await rpcResp.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        message?: string;
        requestId?: string;
        request_id?: string;
        website_id?: string;
        auto_published?: boolean;
        deployment_status?: string;
        current_period_end?: string;
        grace_period_end?: string;
      } | null;

      if (!rpcPayload || typeof rpcPayload !== 'object' || rpcPayload.success !== true) {
        const failCode = String(rpcPayload?.code || 'APPROVE_FAILED');
        const statusOut = failCode === 'ALREADY_SETTLED' || failCode === 'SUBSCRIPTION_CANCELLED' ? 409 : 400;
        sendJson(res, statusOut, {
          code: failCode,
          error: rpcPayload?.message || 'Payment approval failed.',
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        success: true,
        code: rpcPayload.code || 'APPROVED',
        message: rpcPayload.message || 'Payment approved successfully.',
        requestId: rpcPayload.request_id || rpcPayload.requestId || requestId,
        websiteId: rpcPayload.website_id,
        autoPublished: rpcPayload.auto_published,
        deploymentStatus: rpcPayload.deployment_status,
        currentPeriodEnd: rpcPayload.current_period_end,
        gracePeriodEnd: rpcPayload.grace_period_end,
      });
      return;
    }

    if (action === 'reject_payment') {
      const rpcResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/rpc/admin_reject_payment_request`,
        {
          method: 'POST',
          headers: callerRpcHeaders,
          body: JSON.stringify({
            p_request_id: requestId,
            p_reason: reason,
          }),
        },
        15_000
      );

      if (!rpcResp.ok) {
        const errBody = (await rpcResp.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        const statusOut = rpcResp.status === 401 || rpcResp.status === 403 ? 403 : 502;
        sendJson(res, statusOut, {
          code: statusOut === 403 ? 'FORBIDDEN_ADMIN_REQUIRED' : 'RPC_ERROR',
          error:
            errBody?.message ||
            errBody?.error ||
            'RPC admin_reject_payment_request failed.',
        });
        return;
      }

      const rpcPayload = (await rpcResp.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        message?: string;
        requestId?: string;
      } | null;

      if (!rpcPayload || typeof rpcPayload !== 'object' || rpcPayload.success !== true) {
        const failCode = String(rpcPayload?.code || 'REJECT_FAILED');
        const statusOut = failCode === 'ALREADY_SETTLED' ? 409 : 400;
        sendJson(res, statusOut, {
          code: failCode,
          error: rpcPayload?.message || 'Payment rejection failed.',
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        success: true,
        code: rpcPayload.code || 'REJECTED',
        message: rpcPayload.message || 'Payment request rejected.',
        requestId: rpcPayload.requestId || requestId,
      });
      return;
    }

    if (action === 'update_payment_gateway_config') {
      const rpcResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/rpc/admin_update_payment_gateway_config`,
        {
          method: 'POST',
          headers: callerRpcHeaders,
          body: JSON.stringify({
            p_gateway_id: gatewayId,
            p_is_enabled:
              gatewayUpdates?.isEnabled !== undefined ? Boolean(gatewayUpdates.isEnabled) : null,
            p_account_number:
              gatewayUpdates?.accountNumber !== undefined ? gatewayUpdates.accountNumber : null,
            p_account_name:
              gatewayUpdates?.accountName !== undefined ? gatewayUpdates.accountName : null,
            p_bank_name: gatewayUpdates?.bankName !== undefined ? gatewayUpdates.bankName : null,
            p_branch_name:
              gatewayUpdates?.branchName !== undefined ? gatewayUpdates.branchName : null,
            p_routing_number:
              gatewayUpdates?.routingNumber !== undefined ? gatewayUpdates.routingNumber : null,
            p_instructions:
              gatewayUpdates?.instructions !== undefined ? gatewayUpdates.instructions : null,
          }),
        },
        15_000
      );

      if (!rpcResp.ok) {
        const errBody = (await rpcResp.json().catch(() => null)) as {
          message?: string;
          error?: string;
        } | null;
        const statusOut = rpcResp.status === 401 || rpcResp.status === 403 ? 403 : 502;
        sendJson(res, statusOut, {
          code: statusOut === 403 ? 'FORBIDDEN_ADMIN_REQUIRED' : 'RPC_ERROR',
          error:
            errBody?.message ||
            errBody?.error ||
            'Failed to update payment gateway configuration.',
        });
        return;
      }

      const rpcPayload = (await rpcResp.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        message?: string;
        config?: Record<string, unknown>;
      } | null;

      if (!rpcPayload || typeof rpcPayload !== 'object' || rpcPayload.success !== true) {
        sendJson(res, 400, {
          code: String(rpcPayload?.code || 'GATEWAY_UPDATE_FAILED'),
          error: rpcPayload?.message || 'Failed to update payment gateway configuration.',
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        success: true,
        code: rpcPayload.code || 'UPDATED',
        message: rpcPayload.message || 'Payment gateway configuration updated.',
        config: rpcPayload.config,
      });
      return;
    }

    if (action === 'list_storage_cleanups') {
      const requestedLimit = Number(rawBody.limit);
      const safeLimit = Number.isFinite(requestedLimit)
        ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 200)
        : 50;

      const listResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/rpc/admin_get_pending_website_storage_cleanups`,
        {
          method: 'POST',
          headers: serviceHeaders,
          body: JSON.stringify({ p_admin_id: callerId, p_limit: safeLimit }),
        },
        STORAGE_RECORD_RPC_TIMEOUT_MS
      );
      if (!listResp.ok) {
        sendJson(res, 502, {
          code: 'STORAGE_CLEANUP_LIST_FAILED',
          error: 'Unable to load storage cleanup jobs from the server.',
        });
        return;
      }
      const listPayload = (await listResp.json().catch(() => null)) as {
        success?: boolean;
        jobs?: unknown[];
      } | null;
      if (!listPayload || listPayload.success !== true || !Array.isArray(listPayload.jobs)) {
        sendJson(res, 502, {
          code: 'STORAGE_CLEANUP_LIST_MALFORMED',
          error: 'Storage cleanup listing returned an invalid response.',
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        success: true,
        code: 'OK',
        jobs: listPayload.jobs,
      });
      return;
    }

    if (action === 'list_erasure_jobs') {
      const requestedLimit = Number(rawBody.limit);
      const safeLimit = Number.isFinite(requestedLimit)
        ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 250)
        : 100;
      const rawStatusFilter = String(rawBody.statusFilter || 'all').trim().toLowerCase();
      const allowedStatusFilters = new Set([
        'all',
        'manual_review',
        'manual_review_required',
        'failed',
        'partial_failed',
        'in_progress',
        'pending',
        'completed',
      ]);
      const safeStatusFilter = allowedStatusFilters.has(rawStatusFilter) ? rawStatusFilter : 'all';

      const [rpcResp, bucketDiscovery] = await Promise.all([
        fetchWithTimeout(
          `${env.supabaseUrl}/rest/v1/rpc/admin_list_website_erasure_jobs`,
          {
            method: 'POST',
            headers: serviceHeaders,
            body: JSON.stringify({
              p_admin_id: callerId,
              p_status_filter: safeStatusFilter,
              p_limit: safeLimit,
            }),
          },
          STORAGE_RECORD_RPC_TIMEOUT_MS
        ),
        discoverStorageBuckets(env.supabaseUrl, serviceHeaders),
      ]);

      if (!rpcResp.ok) {
        sendJson(res, 502, {
          code: 'ERASURE_JOBS_LIST_FAILED',
          error: 'Unable to load website erasure jobs from the server.',
        });
        return;
      }

      const rpcPayload = (await rpcResp.json().catch(() => null)) as {
        success?: boolean;
        jobs?: unknown[];
        schemaAudit?: { uninventoriedTables?: Array<{ table?: string; reason?: string }>; uninventoriedCount?: number };
      } | null;
      if (!rpcPayload || rpcPayload.success !== true || !Array.isArray(rpcPayload.jobs)) {
        sendJson(res, 502, {
          code: 'ERASURE_JOBS_LIST_MALFORMED',
          error: 'Website erasure job listing returned an invalid response.',
        });
        return;
      }

      const normalizedSchemaAudit = normalizeSchemaAuditPayload(rpcPayload.schemaAudit);
      const normalizedJobs = rpcPayload.jobs.map((rawJob) =>
        normalizeErasureJobSummary(rawJob, {
          schemaAudit: normalizedSchemaAudit,
          bucketDiscovery,
        })
      );

      sendJson(res, 200, {
        ok: true,
        success: true,
        code: 'OK',
        jobs: normalizedJobs,
        schemaAudit: normalizedSchemaAudit,
        storageBuckets: bucketDiscovery,
      });
      return;
    }

    const loadWebsiteErasureDiagnostics = async (targetWebsiteId: string) => {
      const [diagResp, bucketDiscovery] = await Promise.all([
        fetchWithTimeout(
          `${env.supabaseUrl}/rest/v1/rpc/admin_get_website_erasure_diagnostics`,
          {
            method: 'POST',
            headers: serviceHeaders,
            body: JSON.stringify({ p_admin_id: callerId, p_website_id: targetWebsiteId }),
          },
          STORAGE_RECORD_RPC_TIMEOUT_MS
        ),
        discoverStorageBuckets(env.supabaseUrl, serviceHeaders),
      ]);

      if (!diagResp.ok) {
        return {
          ok: false as const,
          statusCode: 502,
          code: 'ERASURE_DIAGNOSTICS_LOOKUP_FAILED',
          error: 'Unable to load website erasure diagnostics from the database.',
        };
      }
      const diagPayload = (await diagResp.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        message?: string;
        auditOnlyRecord?: boolean | Record<string, unknown> | null;
        job?: Record<string, unknown> | null;
        objects?: Array<Record<string, unknown>>;
        blockingReferences?: Array<Record<string, unknown>>;
        schemaAudit?: unknown;
      } | null;

      if (!diagPayload || diagPayload.success !== true) {
        const failCode = String(diagPayload?.code || 'CLEANUP_JOB_NOT_FOUND');
        return {
          ok: false as const,
          statusCode: failCode === 'CLEANUP_JOB_NOT_FOUND' || failCode === 'ERASE_JOB_NOT_FOUND' ? 404 : 400,
          code: failCode,
          error: diagPayload?.message || 'No website erasure record was found for this website ID.',
        };
      }

      const rawJob = diagPayload.job || null;
      const schemaAudit = normalizeSchemaAuditPayload(diagPayload.schemaAudit);
      const normalizedObjects = Array.isArray(diagPayload.objects)
        ? diagPayload.objects.map((o) => normalizeErasureObjectDiagnostic(o))
        : [];
      const normalizedJob = rawJob
        ? normalizeErasureJobSummary(
            {
              ...rawJob,
              ...(diagPayload.auditOnlyRecord === true ? { source: 'audit_log_only', auditOnlyRecord: true } : {}),
            },
            { schemaAudit, bucketDiscovery }
          )
        : null;

      const auditOnlyInfo =
        diagPayload.auditOnlyRecord === true && rawJob
          ? {
              auditLogId: String(rawJob.auditLogId || rawJob.id || ''),
              websiteId: String(rawJob.websiteId || targetWebsiteId),
              adminId: String(rawJob.adminId || callerId),
              reason: typeof rawJob.businessName === 'string' ? rawJob.businessName : null,
              createdAt: String(rawJob.createdAt || ''),
              noCleanupJobReason:
                'Deleted website had zero tracked Storage object paths and zero missing-owner anomalies; lifecycle erasure is recorded solely in website_lifecycle_audit_logs.',
            }
          : diagPayload.auditOnlyRecord && typeof diagPayload.auditOnlyRecord === 'object'
          ? diagPayload.auditOnlyRecord
          : null;

      const erasureReport = buildWebsiteErasureReport({
        websiteId: targetWebsiteId,
        subdomain: normalizedJob?.subdomain || undefined,
        mode: 'diagnostics',
        storageCleanupStatus: normalizedJob?.cleanupStatus || 'skipped',
        deletedStorageObjects: normalizedJob?.deletedObjectsCount || 0,
        failedPathsCount: normalizedJob?.failedObjectPaths.length || 0,
        manualReviewPathsCount: normalizedJob?.manualReviewPaths.length || 0,
        preservedReferencedCount: normalizedJob?.preservedReferencePaths?.length || 0,
        concurrentConflictsCount: normalizedJob?.abortedReferencePaths?.length || 0,
        recordingFailed: false,
        staleLeaseRejected: false,
        storePreserved: normalizedJob ? normalizedJob.storePreserved || normalizedJob.deletedStoreId === null : true,
        isSharedStore: Boolean(normalizedJob?.isSharedStore),
        bucketDiscovery,
        deletedStoreId: normalizedJob?.deletedStoreId || null,
        uninventoriedTables: schemaAudit.uninventoriedTables,
      });

      return {
        ok: true as const,
        payload: {
          job: normalizedJob,
          auditOnlyRecord: auditOnlyInfo,
          objects: normalizedObjects,
          blockingReferences: Array.isArray(diagPayload.blockingReferences)
            ? diagPayload.blockingReferences
            : [],
          schemaAudit,
          storageBuckets: bucketDiscovery,
          erasureReport,
          finalVerification: erasureReport.finalVerification,
        },
      };
    };

    if (action === 'get_erasure_diagnostics') {
      const diagRes = await loadWebsiteErasureDiagnostics(websiteId);
      if (!diagRes.ok) {
        sendJson(res, diagRes.statusCode, {
          code: diagRes.code,
          error: diagRes.error,
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        success: true,
        code: 'OK',
        websiteId,
        ...diagRes.payload,
      });
      return;
    }

    const executeVerifiedStorageCleanupRetry = async (
      targetWebsiteId: string
    ): Promise<
      | { ok: false; statusCode: number; payload: Record<string, unknown> }
      | { ok: true; statusCode: 200; payload: Record<string, unknown> }
    > => {
      interface StorageCleanupJobRow {
        websiteId?: string;
        subdomain?: string | null;
        ownerUserId?: string;
        deletedStoreId?: string | null;
        preservedStoreId?: string | null;
        isSharedStore?: boolean;
        storePreserved?: boolean;
        cleanupStatus?: string;
        cleanupObjectPaths?: string[];
        preservedReferencePaths?: string[];
        manualReviewPaths?: string[];
        manualReviewRequired?: boolean;
        deletedProductIds?: string[];
        deletedObjectPaths?: string[];
        failedObjectPaths?: string[];
        erasureMetadata?: Record<string, unknown> | null;
      }

      let targetJob: StorageCleanupJobRow | undefined;
      let jobLookupOk = false;

      const singleJobResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/rpc/admin_get_website_storage_cleanup_job`,
        {
          method: 'POST',
          headers: serviceHeaders,
          body: JSON.stringify({ p_admin_id: callerId, p_website_id: targetWebsiteId }),
        },
        STORAGE_RECORD_RPC_TIMEOUT_MS
      );

      if (singleJobResp.ok) {
        const singlePayload = (await singleJobResp.json().catch(() => null)) as {
          success?: boolean;
          code?: string;
          job?: StorageCleanupJobRow;
        } | null;
        if (singlePayload?.success === true && singlePayload.job) {
          targetJob = singlePayload.job;
          jobLookupOk = true;
        } else if (singlePayload?.code === 'CLEANUP_JOB_NOT_FOUND') {
          jobLookupOk = true;
        }
      }

      if (!jobLookupOk) {
        const pendingResp = await fetchWithTimeout(
          `${env.supabaseUrl}/rest/v1/rpc/admin_get_pending_website_storage_cleanups`,
          {
            method: 'POST',
            headers: serviceHeaders,
            body: JSON.stringify({ p_admin_id: callerId, p_limit: 50 }),
          },
          STORAGE_RECORD_RPC_TIMEOUT_MS
        );
        if (!pendingResp.ok) {
          return {
            ok: false,
            statusCode: 502,
            payload: {
              code: 'STORAGE_CLEANUP_RETRY_LOOKUP_FAILED',
              error: 'Unable to look up storage cleanup job status.',
            },
          };
        }
        const pendingPayload = (await pendingResp.json().catch(() => null)) as {
          success?: boolean;
          jobs?: StorageCleanupJobRow[];
        } | null;
        targetJob = Array.isArray(pendingPayload?.jobs)
          ? pendingPayload.jobs.find(
              (j) => String(j?.websiteId || '').trim().toLowerCase() === targetWebsiteId.toLowerCase()
            )
          : undefined;
      }

      if (!targetJob) {
        return {
          ok: false,
          statusCode: 404,
          payload: {
            code: 'CLEANUP_JOB_NOT_FOUND',
            error: 'No storage cleanup job was found for this website ID.',
          },
        };
      }

      const existingManualPaths = Array.isArray(targetJob.manualReviewPaths)
        ? targetJob.manualReviewPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
        : [];
      const existingPreservedRefPaths = Array.isArray(targetJob.preservedReferencePaths)
        ? targetJob.preservedReferencePaths.filter(
            (p): p is string => typeof p === 'string' && p.length > 0
          )
        : [];

      // Idempotent duplicate cleanup guard: once cleanly completed with zero unresolved manual-review paths,
      // repeated retry calls perform zero Storage DELETEs and keep counts unchanged.
      if (
        targetJob.cleanupStatus === 'completed' &&
        targetJob.manualReviewRequired !== true &&
        existingManualPaths.length === 0
      ) {
        return {
          ok: true,
          statusCode: 200,
          payload: {
            ok: true,
            success: true,
            idempotent: true,
            code: 'STORAGE_CLEANUP_ALREADY_COMPLETED',
            message: 'Storage cleanup was already completed; no duplicate deletions performed.',
            websiteId: targetWebsiteId,
            cleanupStatus: 'completed',
            deletedStorageObjects: 0,
            failedStoragePaths: [],
            manualReviewRequired: false,
            manualReviewAssetPaths: [],
            preservedReferencedAssetPaths: existingPreservedRefPaths,
          },
        };
      }

      const jobOwnerId = String(targetJob.ownerUserId || '').trim();
      const jobDeletedStoreId =
        typeof targetJob.deletedStoreId === 'string' &&
        UUID_REGEX.test(targetJob.deletedStoreId.trim())
          ? targetJob.deletedStoreId.trim()
          : null;
      const jobPreservedStoreId =
        typeof targetJob.preservedStoreId === 'string' &&
        UUID_REGEX.test(targetJob.preservedStoreId.trim())
          ? targetJob.preservedStoreId.trim()
          : '';
      const jobIsSharedStore = targetJob.isSharedStore === true;
      const jobStorePreserved = targetJob.storePreserved === true || jobDeletedStoreId === null;

      if (!jobOwnerId) {
        const hasPendingObjects =
          (Array.isArray(targetJob.cleanupObjectPaths) && targetJob.cleanupObjectPaths.length > 0) ||
          (Array.isArray(targetJob.failedObjectPaths) && targetJob.failedObjectPaths.length > 0);
        if (!hasPendingObjects && existingManualPaths.length > 0) {
          return {
            ok: true,
            statusCode: 200,
            payload: {
              ok: true,
              success: true,
              idempotent: false,
              code: 'STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED',
              message:
                'Deleted website had no registered owner; unverified storage assets were preserved for manual review.',
              websiteId: targetWebsiteId,
              cleanupStatus: 'manual_review_required',
              deletedStorageObjects: 0,
              failedStoragePaths: [],
              manualReviewRequired: true,
              manualReviewAssetPaths: existingManualPaths,
              preservedReferencedAssetPaths: existingPreservedRefPaths,
              storageCleanupWarning:
                'Owner ID is absent for this legacy record; referenced storage paths require manual inspection before any removal.',
            },
          };
        }
        return {
          ok: false,
          statusCode: 409,
          payload: {
            code: 'AMBIGUOUS_CLEANUP_SCOPE',
            error: 'Storage cleanup job owner metadata is missing or ambiguous; refusing to delete objects.',
          },
        };
      }

      if (
        !UUID_REGEX.test(jobOwnerId) ||
        (jobIsSharedStore && jobDeletedStoreId !== null) ||
        (targetJob.storePreserved === true && jobDeletedStoreId !== null)
      ) {
        return {
          ok: false,
          statusCode: 409,
          payload: {
            code: 'AMBIGUOUS_CLEANUP_SCOPE',
            error: 'Storage cleanup job metadata is invalid or ambiguous; refusing to delete objects.',
          },
        };
      }

      const jobDeletedProdSet = new Set<string>(
        Array.isArray(targetJob.deletedProductIds)
          ? targetJob.deletedProductIds
              .filter((id): id is string => typeof id === 'string' && UUID_REGEX.test(id.trim()))
              .map((id) => id.trim().toLowerCase())
          : []
      );

      const protectionRes = await collectProtectedAssetPathsForOwner(
        env.supabaseUrl,
        serviceHeaders,
        jobOwnerId,
        targetWebsiteId,
        jobDeletedProdSet,
        jobDeletedStoreId || '',
        jobPreservedStoreId
      );

      const preservedRefSet = new Set<string>(existingPreservedRefPaths);
      for (const p of protectionRes.protectedPaths) {
        preservedRefSet.add(p);
      }
      const protectedLowerSet = new Set<string>(
        Array.from(preservedRefSet).map((p) => p.trim().toLowerCase())
      );

      const manualReviewSet = new Set<string>();
      const manualLowerSet = new Set<string>();
      const alreadyDeletedLower = new Set<string>(
        (Array.isArray(targetJob.deletedObjectPaths) ? targetJob.deletedObjectPaths : [])
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => p.trim().toLowerCase())
      );
      const retryPaths = new Set<string>();
      const candidateProductStorePaths = new Set<string>();
      const targetErasureMeta =
        targetJob.erasureMetadata &&
        typeof targetJob.erasureMetadata === 'object' &&
        !Array.isArray(targetJob.erasureMetadata)
          ? targetJob.erasureMetadata
          : null;
      const provenStoreAssetsLower = collectProvenStoreAssetPathsLower([
        targetErasureMeta?.deletedWebsiteProvenStoreAssetPaths,
        targetErasureMeta?.deletedWebsiteProvenBlogPaths,
      ]);

      const addCandidateOrManual = (p: string, allowPreservedStoreProdPrefix: boolean) => {
        const clean = p.trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        if (
          alreadyDeletedLower.has(lower) ||
          protectedLowerSet.has(lower) ||
          manualLowerSet.has(lower)
        ) {
          return;
        }
        const inSite = isSafeOwnedScopePath(clean, jobOwnerId, targetWebsiteId);
        const inDeletedStore =
          !jobIsSharedStore &&
          !jobStorePreserved &&
          jobDeletedStoreId !== null &&
          isSafeOwnedScopePath(clean, jobOwnerId, jobDeletedStoreId);
        const inPreservedStoreProducts =
          allowPreservedStoreProdPrefix &&
          jobPreservedStoreId !== '' &&
          isSafeStrictStoreFolderPath(clean, jobOwnerId, jobPreservedStoreId, new Set(['products']));
        const inPreservedStoreProvenAsset =
          jobPreservedStoreId !== '' &&
          isSafeStrictStoreFolderPath(clean, jobOwnerId, jobPreservedStoreId) &&
          provenStoreAssetsLower.has(lower);
        if (inSite || inDeletedStore || inPreservedStoreProducts || inPreservedStoreProvenAsset) {
          retryPaths.add(clean);
          if (inPreservedStoreProducts || inPreservedStoreProvenAsset) {
            candidateProductStorePaths.add(clean);
          }
        } else {
          manualReviewSet.add(clean);
          manualLowerSet.add(lower);
        }
      };

      const explicitProductPaths = Array.isArray(targetJob.cleanupObjectPaths)
        ? targetJob.cleanupObjectPaths
        : [];
      for (const p of explicitProductPaths) {
        if (typeof p === 'string') {
          addCandidateOrManual(p, true);
        }
      }

      const explicitProductPathSet = new Set<string>(retryPaths);
      const failedHintPaths = Array.isArray(targetJob.failedObjectPaths)
        ? targetJob.failedObjectPaths
        : [];
      for (const p of failedHintPaths) {
        if (typeof p === 'string') {
          addCandidateOrManual(p, explicitProductPathSet.has(p));
        }
      }

      for (const p of existingManualPaths) {
        if (typeof p === 'string') {
          const normalized = extractWebsiteAssetPath(p) ?? p;
          addCandidateOrManual(normalized, false);
        }
      }

      let listHadError = false;
      const listedSitePaths = new Set<string>();
      const siteListRes = await listStorageObjectsRecursively(
        env.supabaseUrl,
        serviceHeaders,
        `${jobOwnerId}/${targetWebsiteId}`,
        listedSitePaths
      );
      if (siteListRes.hadError) listHadError = true;
      for (const p of listedSitePaths) {
        addCandidateOrManual(p, false);
      }

      if (!jobIsSharedStore && !jobStorePreserved && jobDeletedStoreId !== null) {
        const listedStorePaths = new Set<string>();
        const storeListRes = await listStorageObjectsRecursively(
          env.supabaseUrl,
          serviceHeaders,
          `${jobOwnerId}/${jobDeletedStoreId}`,
          listedStorePaths
        );
        if (storeListRes.hadError) listHadError = true;
        for (const p of listedStorePaths) {
          addCandidateOrManual(p, false);
        }
      }

      if (protectionRes.hadError) {
        for (const p of retryPaths) {
          manualReviewSet.add(p);
        }
        const manualArr = Array.from(manualReviewSet);
        const abortRecordRes = await recordStorageCleanupResultBestEffort(
          env.supabaseUrl,
          serviceHeaders,
          {
            websiteId: targetWebsiteId,
            adminId: callerId,
            status: 'manual_review_required',
            deletedCount: 0,
            deletedPaths: [],
            failedPaths: [],
            manualReviewPaths: manualArr,
            error:
              'Failed to verify surviving sibling website/store/order references during cleanup retry; assets preserved for manual review.',
          }
        );
        return {
          ok: false,
          statusCode: 502,
          payload: {
            code: 'STORAGE_PROTECTION_CHECK_FAILED',
            error:
              'Unable to verify surviving merchant and order assets before retrying storage cleanup; assets preserved for manual review.',
            manualReviewRequired: manualArr.length > 0,
            manualReviewAssetPaths: manualArr,
            ...(abortRecordRes.recorded
              ? {}
              : {
                  storageCleanupRecordingFailed: true,
                  ...(abortRecordRes.failureCode
                    ? { storageCleanupRecordingErrorCode: abortRecordRes.failureCode }
                    : {}),
                  storageCleanupWarning: `Surviving reference verification failed and persisting manual_review_required status also failed${
                    abortRecordRes.failureCode ? ` (${abortRecordRes.failureCode})` : ''
                  }. Manual database and Storage inspection is required.`,
                }),
          },
        };
      }

      const preVerifyCandidates = Array.from(retryPaths).filter(
        (p) =>
          !alreadyDeletedLower.has(p.trim().toLowerCase()) &&
          !protectedLowerSet.has(p.trim().toLowerCase()) &&
          !manualLowerSet.has(p.trim().toLowerCase())
      );

      let finalRetryPaths: string[] = [];
      let verificationFailed = false;
      let verificationToken: string | null = null;
      let initialLeaseDeadlineMs: number | null = null;
      const concurrentConflicts: string[] = [];
      const addConcurrentConflict = (p: string) => {
        const clean = p.trim();
        if (!clean) return;
        preservedRefSet.add(clean);
        protectedLowerSet.add(clean.toLowerCase());
        if (!concurrentConflicts.some((x) => x.toLowerCase() === clean.toLowerCase())) {
          concurrentConflicts.push(clean);
        }
      };

      if (preVerifyCandidates.length > 0) {
        const globalVerifyRes = await verifyStoragePathsGloballyViaRpc(
          env.supabaseUrl,
          serviceHeaders,
          {
            adminId: callerId,
            candidatePaths: preVerifyCandidates,
            excludeWebsiteId: targetWebsiteId,
          }
        );
        if (!globalVerifyRes.verified) {
          verificationFailed = true;
          for (const p of preVerifyCandidates) {
            manualReviewSet.add(p);
          }
        } else {
          verificationToken = globalVerifyRes.verificationToken;
          initialLeaseDeadlineMs = globalVerifyRes.localLeaseDeadlineMs;
          for (const rp of globalVerifyRes.referencedPaths) {
            preservedRefSet.add(rp);
            protectedLowerSet.add(rp.trim().toLowerCase());
          }
          for (const ap of globalVerifyRes.abortedPaths) {
            addConcurrentConflict(ap);
          }
          for (const adp of globalVerifyRes.alreadyDeletedPaths) {
            alreadyDeletedLower.add(adp.trim().toLowerCase());
          }
          for (const mp of globalVerifyRes.manualReviewPaths) {
            manualReviewSet.add(mp);
          }
          for (const sp of globalVerifyRes.staleRejectedPaths) {
            manualReviewSet.add(sp);
          }
          finalRetryPaths = globalVerifyRes.safeToDeletePaths;
        }
      }

      const retryResult = verificationFailed
        ? {
            deletedCount: 0,
            deletedPaths: [] as string[],
            failedPaths: [] as string[],
            abortedPaths: [] as string[],
            unverifiedPaths: [] as string[],
            skippedAlreadyDeletedCount: 0,
            warning:
              'Global Storage reference verification failed; unverified objects were preserved and flagged for manual review.',
          }
        : await removeStorageObjectsBatch(env.supabaseUrl, serviceHeaders, finalRetryPaths, {
            excludePathsLower: alreadyDeletedLower,
            initialLeaseDeadlineMs,
            preDeleteVerify: (batchPaths) =>
              verifyStoragePathsGloballyViaRpc(env.supabaseUrl, serviceHeaders, {
                adminId: callerId,
                candidatePaths: batchPaths,
                excludeWebsiteId: targetWebsiteId,
                verificationToken,
              }),
          });

      for (const ap of retryResult.abortedPaths) {
        addConcurrentConflict(ap);
      }
      for (const up of retryResult.unverifiedPaths) {
        manualReviewSet.add(up);
      }

      const bucketDiscovery = await discoverStorageBuckets(env.supabaseUrl, serviceHeaders);
      const finalManualArr = Array.from(manualReviewSet);
      const finalManualRequired =
        finalManualArr.length > 0 ||
        bucketDiscovery.unexpectedBuckets.length > 0 ||
        !bucketDiscovery.discoveryOk;

      const finalStatus: 'completed' | 'partial_failed' | 'manual_review_required' =
        retryResult.failedPaths.length > 0 || listHadError
          ? 'partial_failed'
          : finalManualRequired || verificationFailed || retryResult.unverifiedPaths.length > 0
          ? 'manual_review_required'
          : 'completed';
      const finalWarning =
        retryResult.warning ||
        bucketDiscovery.discoveryWarning ||
        (listHadError
          ? 'Some storage folders could not be listed cleanly during cleanup retry.'
          : finalManualRequired
          ? 'One or more storage objects could not be proven exclusive and were preserved for manual review.'
          : undefined);

      const recordRes = await recordStorageCleanupResultBestEffort(env.supabaseUrl, serviceHeaders, {
        websiteId: targetWebsiteId,
        adminId: callerId,
        status: finalStatus,
        deletedCount: retryResult.deletedCount,
        deletedPaths: retryResult.deletedPaths,
        verificationToken,
        failedPaths: retryResult.failedPaths,
        manualReviewPaths: finalManualArr,
        error: finalWarning || null,
      });

      for (const lateRef of recordRes.lateConcurrentReferencePaths) {
        addConcurrentConflict(lateRef);
      }
      const finalPreservedArr = Array.from(preservedRefSet);

      const retryPayload = buildStorageCleanupRetryResponse({
        websiteId: targetWebsiteId,
        finalStatus,
        recordRes,
        deletedCount: retryResult.deletedCount,
        failedPaths: retryResult.failedPaths,
        finalManualArr,
        finalManualRequired,
        finalWarning,
        finalPreservedArr,
        concurrentConflicts,
      });

      const erasureReport = buildWebsiteErasureReport({
        websiteId: targetWebsiteId,
        subdomain: targetJob.subdomain || undefined,
        mode: 'retry_storage_cleanup',
        storageCleanupStatus: retryPayload.cleanupStatus,
        deletedStorageObjects: retryResult.deletedCount,
        failedPathsCount: retryResult.failedPaths.length,
        manualReviewPathsCount: retryPayload.manualReviewAssetPaths.length,
        preservedReferencedCount: finalPreservedArr.length,
        concurrentConflictsCount: concurrentConflicts.length,
        recordingFailed: retryPayload.storageCleanupRecordingFailed === true,
        staleLeaseRejected: retryPayload.staleLeaseRejected === true,
        storePreserved: jobStorePreserved,
        isSharedStore: jobIsSharedStore,
        bucketDiscovery,
        deletedStoreId: jobDeletedStoreId,
      });

      const finalErasureOutcome: 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED' =
        erasureReport.finalVerification.fullyErased &&
        retryPayload.storageCleanupRecordingFailed !== true &&
        retryPayload.manualReviewRequired !== true
          ? 'COMPLETED'
          : 'MANUAL_REVIEW_REQUIRED';

      return {
        ok: true,
        statusCode: 200,
        payload: {
          ...retryPayload,
          erasureReport,
          finalVerification: erasureReport.finalVerification,
          finalErasureOutcome,
        },
      };
    };

    if (action === 'retry_storage_cleanup') {
      const retryOut = await executeVerifiedStorageCleanupRetry(websiteId);
      sendJson(res, retryOut.statusCode, retryOut.payload);
      return;
    }

    const executeReverifyErasureJob = async (
      targetWebsiteId: string,
      opts?: {
        objectPaths?: string[] | null;
        reverifyReason?: string;
        autoRetryCleanup?: boolean;
      }
    ): Promise<
      | { ok: false; statusCode: number; payload: Record<string, unknown> }
      | { ok: true; statusCode: 200; payload: Record<string, unknown> }
    > => {
      const requestedPaths = Array.isArray(opts?.objectPaths) ? opts.objectPaths : null;
      const reverifyReason =
        opts?.reverifyReason ||
        'Admin requested fresh ownership & reference verification from Website Erasure Center.';
      const autoRetryCleanup = opts?.autoRetryCleanup !== false;

      const reverifyResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/rpc/admin_reverify_website_erasure_paths`,
        {
          method: 'POST',
          headers: serviceHeaders,
          body: JSON.stringify({
            p_admin_id: callerId,
            p_website_id: targetWebsiteId,
            p_object_paths: requestedPaths && requestedPaths.length > 0 ? requestedPaths : null,
            p_reason: reverifyReason,
          }),
        },
        STORAGE_VERIFY_RPC_TIMEOUT_MS
      );

      if (!reverifyResp.ok) {
        return {
          ok: false,
          statusCode: 502,
          payload: {
            code: 'REVERIFY_RPC_FAILED',
            error: 'Unable to re-verify website erasure objects against the database.',
          },
        };
      }

      const reverifyPayload = (await reverifyResp.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        message?: string;
        reverifiedPaths?: unknown[];
        stillBlocked?: unknown[];
        schemaAudit?: { uninventoriedTables?: Array<{ table?: string; reason?: string }>; uninventoriedCount?: number };
      } | null;

      if (!reverifyPayload || reverifyPayload.success !== true) {
        const failCode = String(reverifyPayload?.code || 'REVERIFY_REJECTED');
        const statusOut =
          failCode === 'ERASE_JOB_NOT_FOUND' || failCode === 'CLEANUP_JOB_NOT_FOUND'
            ? 404
            : failCode === 'ACTIVE_CLEANUP_LEASE_IN_PROGRESS'
            ? 409
            : failCode === 'FORBIDDEN_ADMIN_REQUIRED'
            ? 403
            : 400;
        return {
          ok: false,
          statusCode: statusOut,
          payload: {
            code: failCode,
            error: reverifyPayload?.message || 'Fresh verification could not proceed for this erasure job.',
          },
        };
      }

      const reverifiedPaths = Array.isArray(reverifyPayload.reverifiedPaths)
        ? reverifyPayload.reverifiedPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
        : [];
      const stillBlocked = Array.isArray(reverifyPayload.stillBlocked)
        ? reverifyPayload.stillBlocked
        : [];

      let cleanupOutcome: Record<string, unknown> | null = null;
      if (autoRetryCleanup && reverifiedPaths.length > 0) {
        const retryOut = await executeVerifiedStorageCleanupRetry(targetWebsiteId);
        if (!retryOut.ok) {
          return {
            ok: false,
            statusCode: retryOut.statusCode,
            payload: {
              ...retryOut.payload,
              reverifiedPaths,
              stillBlocked,
              schemaAudit: reverifyPayload.schemaAudit || { uninventoriedTables: [], uninventoriedCount: 0 },
            },
          };
        }
        cleanupOutcome = retryOut.payload;
      }

      const diagAfter = await loadWebsiteErasureDiagnostics(targetWebsiteId);
      const basePayload = cleanupOutcome ? cleanupOutcome : {};
      const diagData = diagAfter.ok ? diagAfter.payload : null;
      const resolvedFinalVer =
        diagData?.finalVerification ||
        (cleanupOutcome?.finalVerification as FinalErasureVerificationGateResult | undefined);
      const finalErasureOutcome: 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED' =
        resolvedFinalVer?.fullyErased === true &&
        (cleanupOutcome?.storageCleanupRecordingFailed !== true)
          ? 'COMPLETED'
          : 'MANUAL_REVIEW_REQUIRED';

      return {
        ok: true,
        statusCode: 200,
        payload: {
          ...basePayload,
          ok: true,
          success: true,
          code:
            (cleanupOutcome && typeof cleanupOutcome.code === 'string' ? cleanupOutcome.code : undefined) ||
            reverifyPayload.code ||
            'REVERIFIED',
          message:
            (cleanupOutcome && typeof cleanupOutcome.message === 'string' ? cleanupOutcome.message : undefined) ||
            reverifyPayload.message ||
            'Fresh verification completed.',
          websiteId: targetWebsiteId,
          reverifiedPaths,
          stillBlocked,
          schemaAudit:
            diagData?.schemaAudit ||
            normalizeSchemaAuditPayload(reverifyPayload.schemaAudit),
          finalErasureOutcome,
          ...(diagData
            ? {
                job: diagData.job,
                objects: diagData.objects,
                blockingReferences: diagData.blockingReferences,
                storageBuckets: diagData.storageBuckets,
                erasureReport: diagData.erasureReport,
                finalVerification: diagData.finalVerification,
              }
            : {}),
        },
      };
    };

    if (action === 'reverify_erasure_job') {
      const requestedPaths = Array.isArray(rawBody.objectPaths)
        ? rawBody.objectPaths
            .filter((p): p is string => typeof p === 'string')
            .map((p) => p.trim())
            .filter((p) => p.length > 0 && p.length <= 500)
            .slice(0, 500)
        : null;
      const reverifyReason =
        reason || 'Admin requested fresh ownership & reference verification from Website Erasure Center.';
      const autoRetryCleanup = rawBody.autoRetryCleanup !== false;
      const reverifyOut = await executeReverifyErasureJob(websiteId, {
        objectPaths: requestedPaths,
        reverifyReason,
        autoRetryCleanup,
      });
      sendJson(res, reverifyOut.statusCode, reverifyOut.payload);
      return;
    }

    // 4. Fetch exact target subscribed_websites record
    const siteResp = await fetchWithTimeout(
      `${env.supabaseUrl}/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(
        websiteId
      )}&select=id,user_id,store_id,business_name,subdomain,full_domain,status,deployment_status,payment_status,current_period_end,grace_period_end,config&limit=1`,
      { method: 'GET', headers: serviceHeaders },
      12_000
    );
    if (!siteResp.ok) {
      sendJson(res, 502, {
        code: 'WEBSITE_LOOKUP_FAILED',
        error: 'Unable to look up target website record.',
      });
      return;
    }
    const siteRows = (await siteResp.json()) as SubscribedWebsiteRow[];
    const site = siteRows?.[0];
    if (!site) {
      sendJson(res, 404, {
        code: 'NOT_FOUND',
        error: 'Website record not found or already deleted.',
      });
      return;
    }

    const nowIso = new Date().toISOString();

    if (action === 'suspend') {
      const patchResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(websiteId)}`,
        {
          method: 'PATCH',
          headers: { ...serviceHeaders, Prefer: 'return=representation' },
          body: JSON.stringify({
            status: 'suspended',
            deployment_status: 'suspended',
            updated_at: nowIso,
          }),
        },
        12_000
      );

      if (!patchResp.ok) {
        sendJson(res, 502, {
          code: 'SUSPEND_FAILED',
          error: 'Database failed to suspend website.',
        });
        return;
      }

      const patchedRows = (await patchResp.json().catch(() => null)) as unknown[] | null;
      if (!Array.isArray(patchedRows) || patchedRows.length !== 1) {
        sendJson(res, 409, {
          code: 'NOT_FOUND',
          error: 'Target website was not found or was modified concurrently.',
        });
        return;
      }

      const auditResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/website_lifecycle_audit_logs`,
        {
          method: 'POST',
          headers: { ...serviceHeaders, Prefer: 'return=representation' },
          body: JSON.stringify({
            website_id: websiteId,
            admin_id: callerId,
            action: 'suspend',
            reason,
            verified_payment_request_id: null,
            previous_status: site.status || null,
            new_status: 'suspended',
            previous_deployment_status: site.deployment_status || null,
            new_deployment_status: 'suspended',
            payment_status_snapshot: site.payment_status || null,
            previous_period_end: site.current_period_end || null,
            new_period_end: site.current_period_end || null,
          }),
        },
        12_000
      );
      if (!auditResp.ok) {
        sendJson(res, 502, {
          code: 'LIFECYCLE_AUDIT_LOG_FAILED',
          error: 'Website was suspended, but the lifecycle audit log could not be recorded.',
        });
        return;
      }
      const auditRows = (await auditResp.json().catch(() => [])) as Array<{ id?: string }>;
      const auditLogId = auditRows?.[0]?.id;

      sendJson(res, 200, {
        ok: true,
        success: true,
        code: 'SUSPENDED',
        message: 'Website suspended and taken offline.',
        websiteId,
        status: 'suspended',
        deploymentStatus: 'suspended',
        auditLogId,
      });
      return;
    }

    if (action === 'reactivate' || action === 'renew') {
      if (site.status === 'cancelled') {
        sendJson(res, 409, {
          code: 'SUBSCRIPTION_CANCELLED',
          error: 'Cannot reactivate or renew a cancelled website subscription.',
        });
        return;
      }

      const siteOwnerId = String(site.user_id || '').trim();
      if (!UUID_REGEX.test(siteOwnerId)) {
        sendJson(res, 400, {
          code: 'PAYMENT_REQUIRED',
          error:
            'Cannot activate or renew a website without a verified owner and approved payment request.',
        });
        return;
      }

      // Verify approved payment exists for this website
      const paymentCheckResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/payment_requests?status=eq.approved&user_id=eq.${encodeURIComponent(
          siteOwnerId
        )}&service_type=in.(website_subscription,website_package)&select=id,service_id,reviewed_at,updated_at,created_at&order=created_at.desc`,
        { method: 'GET', headers: serviceHeaders },
        12_000
      );
      if (!paymentCheckResp.ok) {
        sendJson(res, 502, {
          code: 'PAYMENT_VERIFICATION_LOOKUP_FAILED',
          error: 'Unable to verify approved subscription payment.',
        });
        return;
      }
      const paymentRows = (await paymentCheckResp.json()) as Array<{
        id: string;
        service_id?: string | null;
      }>;
      const verifiedPayment = paymentRows.find(
        (pr) => (pr.service_id || '').trim().toLowerCase() === websiteId.toLowerCase()
      );
      if (site.payment_status !== 'paid' || !verifiedPayment) {
        sendJson(res, 400, {
          code: 'PAYMENT_REQUIRED',
          error:
            'Cannot activate or renew website without a verified approved payment request. Approve a payment submission first.',
        });
        return;
      }

      const nowMs = Date.now();
      const currentPeriodMs = site.current_period_end ? Date.parse(site.current_period_end) : NaN;
      const currentGraceMs = site.grace_period_end ? Date.parse(site.grace_period_end) : NaN;

      let nextPeriodEndIso: string;
      let nextGraceEndIso: string;
      let nextDeploymentStatus = site.deployment_status || 'live';

      if (action === 'reactivate') {
        nextPeriodEndIso =
          Number.isFinite(currentPeriodMs) && currentPeriodMs >= nowMs
            ? site.current_period_end!
            : new Date(nowMs + 30 * 86400 * 1000).toISOString();
        nextGraceEndIso =
          Number.isFinite(currentGraceMs) && currentGraceMs >= nowMs
            ? site.grace_period_end!
            : new Date(nowMs + 35 * 86400 * 1000).toISOString();
        nextDeploymentStatus = 'live';
      } else {
        const baseMs =
          Number.isFinite(currentPeriodMs) && currentPeriodMs > nowMs ? currentPeriodMs : nowMs;
        nextPeriodEndIso = new Date(baseMs + 30 * 86400 * 1000).toISOString();
        nextGraceEndIso = new Date(baseMs + 35 * 86400 * 1000).toISOString();
      }

      const patchPayload: Record<string, unknown> = {
        status: 'active',
        current_period_end: nextPeriodEndIso,
        grace_period_end: nextGraceEndIso,
        updated_at: nowIso,
      };
      if (action === 'reactivate') {
        patchPayload.deployment_status = 'live';
      }

      const patchResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(
          websiteId
        )}&payment_status=eq.paid`,
        {
          method: 'PATCH',
          headers: { ...serviceHeaders, Prefer: 'return=representation' },
          body: JSON.stringify(patchPayload),
        },
        12_000
      );

      if (!patchResp.ok) {
        sendJson(res, 502, {
          code: 'LIFECYCLE_UPDATE_FAILED',
          error: `Database failed to ${action} website.`,
        });
        return;
      }

      const patchedRows = (await patchResp.json().catch(() => null)) as unknown[] | null;
      if (!Array.isArray(patchedRows) || patchedRows.length !== 1) {
        sendJson(res, 409, {
          code: 'PAYMENT_STATUS_CHANGED',
          error:
            'Website payment status changed concurrently and is no longer marked paid. Please refresh and verify payment.',
        });
        return;
      }

      const auditResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/website_lifecycle_audit_logs`,
        {
          method: 'POST',
          headers: { ...serviceHeaders, Prefer: 'return=representation' },
          body: JSON.stringify({
            website_id: websiteId,
            admin_id: callerId,
            action,
            reason,
            verified_payment_request_id: verifiedPayment.id,
            previous_status: site.status || null,
            new_status: 'active',
            previous_deployment_status: site.deployment_status || null,
            new_deployment_status: nextDeploymentStatus,
            payment_status_snapshot: site.payment_status || null,
            previous_period_end: site.current_period_end || null,
            new_period_end: nextPeriodEndIso,
          }),
        },
        12_000
      );
      if (!auditResp.ok) {
        sendJson(res, 502, {
          code: 'LIFECYCLE_AUDIT_LOG_FAILED',
          error: `Website ${action} succeeded, but the lifecycle audit log could not be recorded.`,
        });
        return;
      }
      const auditRows = (await auditResp.json().catch(() => [])) as Array<{ id?: string }>;
      const auditLogId = auditRows?.[0]?.id;

      sendJson(res, 200, {
        ok: true,
        success: true,
        code: action === 'reactivate' ? 'REACTIVATED' : 'RENEWED',
        message:
          action === 'reactivate'
            ? 'Website reactivated and live.'
            : 'Website subscription renewed for 30 days.',
        websiteId,
        status: 'active',
        deploymentStatus: nextDeploymentStatus,
        currentPeriodEnd: nextPeriodEndIso,
        gracePeriodEnd: nextGraceEndIso,
        auditLogId,
      });
      return;
    }

    // action === 'delete'
    const actualSubdomain = String(site.subdomain || '').trim().toLowerCase();
    const actualFullDomain = String(site.full_domain || `${actualSubdomain}.amaas.xyz`)
      .trim()
      .toLowerCase();

    if (
      !actualSubdomain ||
      (confirmSubdomain !== actualSubdomain && confirmSubdomain !== actualFullDomain)
    ) {
      sendJson(res, 409, {
        code: 'SUBDOMAIN_CONFIRMATION_MISMATCH',
        error: 'Confirmation subdomain does not match the selected website.',
      });
      return;
    }

    // Pre-RPC metadata read (strictly non-destructive, zero store guessing):
    // Recursively walks live config, draft, sections, nested section items, and productCatalogMeta,
    // plus cross-table references (sibling websites, products, orders, store logos, user avatars).
    const rawSiteConfigAssetPaths = new Set<string>();
    const rawSiteUncertainRefs = new Set<string>();
    const preRpcWebsiteScopedPaths = new Set<string>();
    const preRpcWebsiteUncertainPaths = new Set<string>();
    const protectedAssetPaths = new Set<string>();
    const ownerUserId = String(site.user_id || '').trim();
    const targetStoreId = String(site.store_id || '').trim();

    collectJsonbAssetPaths(site.config, rawSiteConfigAssetPaths, rawSiteUncertainRefs);
    for (const rawRef of rawSiteUncertainRefs) {
      preRpcWebsiteUncertainPaths.add(rawRef);
    }
    for (const p of rawSiteConfigAssetPaths) {
      if (isSafeOwnedScopePath(p, ownerUserId, websiteId)) {
        preRpcWebsiteScopedPaths.add(p);
      } else {
        // Store, general, foreign, or unowned paths referenced inside config are NOT blindly deleted;
        // they stay protected if referenced elsewhere or go to manual review if unreferenced & unowned.
        preRpcWebsiteUncertainPaths.add(p);
      }
    }

    let siblingLookupFailed = false;

    // Also scan target website's blog posts, product categories, and business module records
    // for candidate website-owned and uncertain Storage references before atomic DB deletion.
    const [targetBlogRes, targetCatRes, targetBmrRes] = await Promise.all([
      fetchJsonAllowingMissingTable(
        `${env.supabaseUrl}/rest/v1/website_blog_posts?website_id=eq.${encodeURIComponent(
          websiteId
        )}&select=id,cover_image_url,content,excerpt`,
        serviceHeaders
      ),
      fetchJsonAllowingMissingTable(
        `${env.supabaseUrl}/rest/v1/product_categories?website_id=eq.${encodeURIComponent(
          websiteId
        )}&select=id,image_url`,
        serviceHeaders
      ),
      fetchJsonAllowingMissingTable(
        `${env.supabaseUrl}/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(
          websiteId
        )}&select=id,payload`,
        serviceHeaders
      ),
    ]);

    const recordModuleAsset = (p: string) => {
      if (isSafeOwnedScopePath(p, ownerUserId, websiteId)) {
        preRpcWebsiteScopedPaths.add(p);
      } else {
        preRpcWebsiteUncertainPaths.add(p);
      }
    };

    if (!targetBlogRes.ok) {
      siblingLookupFailed = true;
    } else {
      for (const bp of targetBlogRes.rows) {
        const bpPaths = new Set<string>();
        const bpUncertain = new Set<string>();
        const coverPath = extractWebsiteAssetPath(bp?.cover_image_url);
        if (coverPath) bpPaths.add(coverPath);
        else if (isSupabaseStorageUrlOrPath(bp?.cover_image_url)) {
          bpUncertain.add(String(bp.cover_image_url).trim());
        }
        collectTextEmbeddedAssetPaths(bp?.content, bpPaths, bpUncertain);
        collectTextEmbeddedAssetPaths(bp?.excerpt, bpPaths, bpUncertain);
        for (const p of bpPaths) recordModuleAsset(p);
        for (const u of bpUncertain) preRpcWebsiteUncertainPaths.add(u);
      }
    }

    if (!targetCatRes.ok) {
      siblingLookupFailed = true;
    } else {
      for (const cat of targetCatRes.rows) {
        const catPath = extractWebsiteAssetPath(cat?.image_url);
        if (catPath) recordModuleAsset(catPath);
        else if (isSupabaseStorageUrlOrPath(cat?.image_url)) {
          preRpcWebsiteUncertainPaths.add(String(cat.image_url).trim());
        }
      }
    }

    if (!targetBmrRes.ok) {
      siblingLookupFailed = true;
    } else {
      for (const rec of targetBmrRes.rows) {
        const recPaths = new Set<string>();
        const recUncertain = new Set<string>();
        collectJsonbAssetPaths(rec?.payload, recPaths, recUncertain);
        for (const p of recPaths) recordModuleAsset(p);
        for (const u of recUncertain) preRpcWebsiteUncertainPaths.add(u);
      }
    }

    // Collect protected asset references from ANY surviving sibling websites (both same-owner AND cross-user shared store_id)
    const siblingMap = new Map<
      string,
      { id: string; user_id?: string | null; store_id?: string | null; config?: unknown }
    >();

    if (UUID_REGEX.test(ownerUserId)) {
      const ownerSiblingsResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/subscribed_websites?user_id=eq.${encodeURIComponent(
          ownerUserId
        )}&select=id,user_id,store_id,config`,
        { method: 'GET', headers: serviceHeaders },
        12_000
      );
      if (ownerSiblingsResp.ok) {
        const rows = (await ownerSiblingsResp.json()) as Array<{
          id: string;
          user_id?: string | null;
          store_id?: string | null;
          config?: unknown;
        }>;
        for (const r of Array.isArray(rows) ? rows : []) {
          if (r?.id && r.id !== websiteId) siblingMap.set(r.id, r);
        }
      } else {
        siblingLookupFailed = true;
      }

      const ownerProfileRes = await fetchJsonAllowingMissingColumn(
        `${env.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(
          ownerUserId
        )}&select=id,avatar_url&limit=1`,
        serviceHeaders
      );
      if (!ownerProfileRes.ok) {
        siblingLookupFailed = true;
      } else if (ownerProfileRes.rows[0]) {
        const p = extractWebsiteAssetPath(ownerProfileRes.rows[0].avatar_url);
        if (p) protectedAssetPaths.add(p);
      }
    }

    if (UUID_REGEX.test(targetStoreId)) {
      const storeSiblingsResp = await fetchWithTimeout(
        `${env.supabaseUrl}/rest/v1/subscribed_websites?store_id=eq.${encodeURIComponent(
          targetStoreId
        )}&select=id,user_id,store_id,config`,
        { method: 'GET', headers: serviceHeaders },
        12_000
      );
      if (storeSiblingsResp.ok) {
        const rows = (await storeSiblingsResp.json()) as Array<{
          id: string;
          user_id?: string | null;
          store_id?: string | null;
          config?: unknown;
        }>;
        for (const r of Array.isArray(rows) ? rows : []) {
          if (r?.id && r.id !== websiteId) siblingMap.set(r.id, r);
        }
      } else {
        siblingLookupFailed = true;
      }
    }

    const otherSites = Array.from(siblingMap.values());
    for (const other of otherSites) {
      collectJsonbAssetPaths(other.config, protectedAssetPaths);
    }

    const targetStoreProducts: Array<{
      id: string;
      website_id?: string | null;
      image_url?: string | null;
    }> = [];
    const targetStoreProductIds = new Set<string>();
    const targetStoreOrders: Array<{ id?: string; items?: unknown }> = [];
    const targetStoreLogos: string[] = [];

    if (UUID_REGEX.test(targetStoreId) && UUID_REGEX.test(ownerUserId)) {
      const [targetProdsResp, targetOrdersResp, targetStoreRes, targetStoreBannerRes] = await Promise.all([
        fetchWithTimeout(
          `${env.supabaseUrl}/rest/v1/products?store_id=eq.${encodeURIComponent(
            targetStoreId
          )}&select=id,website_id,image_url`,
          { method: 'GET', headers: serviceHeaders },
          12_000
        ),
        fetchWithTimeout(
          `${env.supabaseUrl}/rest/v1/orders?store_id=eq.${encodeURIComponent(
            targetStoreId
          )}&select=id,items`,
          { method: 'GET', headers: serviceHeaders },
          12_000
        ),
        fetchJsonAllowingMissingColumn(
          `${env.supabaseUrl}/rest/v1/stores?id=eq.${encodeURIComponent(
            targetStoreId
          )}&select=id,logo_url&limit=1`,
          serviceHeaders
        ),
        fetchJsonAllowingMissingColumn(
          `${env.supabaseUrl}/rest/v1/stores?id=eq.${encodeURIComponent(
            targetStoreId
          )}&select=id,banner_url&limit=1`,
          serviceHeaders
        ),
      ]);

      if (targetProdsResp.ok) {
        const targetProds = (await targetProdsResp.json()) as Array<{
          id: string;
          website_id?: string | null;
          image_url?: string | null;
        }>;
        for (const prod of Array.isArray(targetProds) ? targetProds : []) {
          if (prod?.id) {
            targetStoreProducts.push(prod);
            targetStoreProductIds.add(prod.id.toLowerCase());
          }
        }
      } else {
        siblingLookupFailed = true;
      }

      if (targetOrdersResp.ok) {
        const tOrders = (await targetOrdersResp.json()) as Array<{ id?: string; items?: unknown }>;
        if (Array.isArray(tOrders)) {
          targetStoreOrders.push(...tOrders);
        }
      } else {
        siblingLookupFailed = true;
      }

      if (!targetStoreRes.ok) {
        siblingLookupFailed = true;
      } else if (targetStoreRes.rows[0]) {
        const lp = extractWebsiteAssetPath(targetStoreRes.rows[0].logo_url);
        if (lp) targetStoreLogos.push(lp);
      }

      if (!targetStoreBannerRes.ok) {
        siblingLookupFailed = true;
      } else if (targetStoreBannerRes.rows[0]) {
        const bp = extractWebsiteAssetPath(targetStoreBannerRes.rows[0].banner_url);
        if (bp) targetStoreLogos.push(bp);
      }
    }

    // Protect any asset paths still referenced by products, order snapshots, or store logos/banners in other surviving stores
    const otherStoreIds = Array.from(
      new Set(
        otherSites
          .map((s) => String(s.store_id || '').trim())
          .filter((sid) => UUID_REGEX.test(sid) && sid.toLowerCase() !== targetStoreId.toLowerCase())
      )
    );
    if (otherStoreIds.length > 0) {
      const otherIn = otherStoreIds.join(',');
      const [otherProdsResp, otherOrdersResp, otherStoresLogoRes, otherStoresBannerRes] = await Promise.all([
        fetchWithTimeout(
          `${env.supabaseUrl}/rest/v1/products?store_id=in.(${otherIn})&select=id,image_url`,
          { method: 'GET', headers: serviceHeaders },
          12_000
        ),
        fetchWithTimeout(
          `${env.supabaseUrl}/rest/v1/orders?store_id=in.(${otherIn})&select=id,items`,
          { method: 'GET', headers: serviceHeaders },
          12_000
        ),
        fetchJsonAllowingMissingColumn(
          `${env.supabaseUrl}/rest/v1/stores?id=in.(${otherIn})&select=id,logo_url`,
          serviceHeaders
        ),
        fetchJsonAllowingMissingColumn(
          `${env.supabaseUrl}/rest/v1/stores?id=in.(${otherIn})&select=id,banner_url`,
          serviceHeaders
        ),
      ]);

      if (otherProdsResp.ok) {
        const otherProds = (await otherProdsResp.json()) as Array<{
          id: string;
          image_url?: string | null;
        }>;
        for (const op of Array.isArray(otherProds) ? otherProds : []) {
          if (!targetStoreProductIds.has(op.id.toLowerCase())) {
            const p = extractWebsiteAssetPath(op.image_url);
            if (p) protectedAssetPaths.add(p);
          }
        }
      } else {
        siblingLookupFailed = true;
      }

      if (otherOrdersResp.ok) {
        const otherOrders = (await otherOrdersResp.json()) as Array<{ id?: string; items?: unknown }>;
        for (const ord of Array.isArray(otherOrders) ? otherOrders : []) {
          collectJsonbAssetPaths(ord?.items, protectedAssetPaths);
        }
      } else {
        siblingLookupFailed = true;
      }

      if (!otherStoresLogoRes.ok) {
        siblingLookupFailed = true;
      } else {
        for (const st of otherStoresLogoRes.rows) {
          const p = extractWebsiteAssetPath(st?.logo_url);
          if (p) protectedAssetPaths.add(p);
        }
      }

      if (!otherStoresBannerRes.ok) {
        siblingLookupFailed = true;
      } else {
        for (const st of otherStoresBannerRes.rows) {
          const p = extractWebsiteAssetPath(st?.banner_url);
          if (p) protectedAssetPaths.add(p);
        }
      }
    }

    // Protect surviving sibling websites' blog posts, product categories, and business module records
    const survivingSiteIds = otherSites
      .map((s) => String(s.id || '').trim())
      .filter((id) => UUID_REGEX.test(id));
    const allSurvivingStoreIds = Array.from(
      new Set([
        ...otherStoreIds,
        ...(UUID_REGEX.test(targetStoreId) ? [targetStoreId] : []),
      ])
    );
    const [survivingBlogsRes, survivingCatsRes, survivingBmrRes] = await Promise.all([
      fetchJsonAllowingMissingTable(
        buildSurvivingBlogPostsQueryUrl(env.supabaseUrl, survivingSiteIds),
        serviceHeaders
      ),
      allSurvivingStoreIds.length > 0
        ? fetchJsonAllowingMissingTable(
            `${env.supabaseUrl}/rest/v1/product_categories?store_id=in.(${allSurvivingStoreIds.join(
              ','
            )})&select=id,website_id,image_url`,
            serviceHeaders
          )
        : Promise.resolve({ ok: true, missingTable: false, rows: [] }),
      survivingSiteIds.length > 0
        ? fetchJsonAllowingMissingTable(
            `${env.supabaseUrl}/rest/v1/business_module_records?website_id=in.(${survivingSiteIds.join(
              ','
            )})&select=id,payload`,
            serviceHeaders
          )
        : Promise.resolve({ ok: true, missingTable: false, rows: [] }),
    ]);

    if (!survivingBlogsRes.ok) {
      siblingLookupFailed = true;
    } else {
      for (const bp of survivingBlogsRes.rows) {
        if (String(bp?.website_id || '').toLowerCase() === websiteId.toLowerCase()) {
          continue;
        }
        const cp = extractWebsiteAssetPath(bp?.cover_image_url);
        if (cp) protectedAssetPaths.add(cp);
        collectTextEmbeddedAssetPaths(bp?.content, protectedAssetPaths);
        collectTextEmbeddedAssetPaths(bp?.excerpt, protectedAssetPaths);
      }
    }

    if (!survivingCatsRes.ok) {
      siblingLookupFailed = true;
    } else {
      for (const cat of survivingCatsRes.rows) {
        if (String(cat?.website_id || '').toLowerCase() === websiteId.toLowerCase()) {
          continue;
        }
        const cp = extractWebsiteAssetPath(cat?.image_url);
        if (cp) protectedAssetPaths.add(cp);
      }
    }

    if (!survivingBmrRes.ok) {
      siblingLookupFailed = true;
    } else {
      for (const rec of survivingBmrRes.rows) {
        collectJsonbAssetPaths(rec?.payload, protectedAssetPaths);
      }
    }

    const deleteReason =
      reason || 'Permanent admin deletion of website and exclusively associated store data';

    // Execute SINGLE ATOMIC PostgreSQL transaction via dedicated server-side service-role Supabase client.
    // Never uses the caller's user JWT for RPC execution and never falls back to non-atomic partial deletes.
    let capturedRpcThrownError: unknown = null;
    const supabaseAdmin = createServiceRoleSupabaseClient(env.supabaseUrl, env.serviceRoleKey, {
      timeoutMs: 25_000,
      onThrownError: (err) => {
        capturedRpcThrownError = err;
      },
    });

    const rpcCallRes = await supabaseAdmin.schema('public').rpc('admin_permanently_delete_website', {
      p_website_id: websiteId,
      p_admin_id: callerId,
      p_confirm_subdomain: confirmSubdomain,
      p_reason: deleteReason,
    });

    if (rpcCallRes.error) {
      const pgCode = rpcCallRes.error.code ? String(rpcCallRes.error.code) : '';
      const rawMessage = rpcCallRes.error.message ? String(rpcCallRes.error.message) : '';
      const rawDetails = rpcCallRes.error.details ? String(rpcCallRes.error.details) : '';
      const rawHint = rpcCallRes.error.hint ? String(rpcCallRes.error.hint) : '';

      const classified = classifyDeleteRpcFailure({
        httpStatus: rpcCallRes.status,
        code: pgCode,
        message: rawMessage,
        details: rawDetails,
        hint: rawHint,
        ...(capturedRpcThrownError ? { thrownError: capturedRpcThrownError } : {}),
      });

      logSafeAdminDeleteRpcError({
        websiteId,
        projectRef: env.projectRef,
        httpStatus: rpcCallRes.status,
        pgCode: pgCode || null,
        classifiedCode: classified.code,
        rawMessage,
        rawHint,
        rawDetails,
      });

      sendJson(res, classified.httpStatus, {
        code: classified.code,
        error: classified.error,
      });
      return;
    }

    const rpcResult = (rpcCallRes.data ?? null) as {
      success?: unknown;
      code?: unknown;
      message?: unknown;
      deletedWebsiteId?: unknown;
      deletedStoreId?: unknown;
      preservedStoreId?: unknown;
      isSharedStore?: unknown;
      storePreserved?: unknown;
      storePreservationReasons?: unknown;
      deletedProductIds?: unknown;
      preservedSharedProductIds?: unknown;
      deletedProductImageUrls?: unknown;
      cleanupObjectPaths?: unknown;
      deletedWebsiteProvenStoreAssetPaths?: unknown;
      deletedWebsiteProvenBlogPaths?: unknown;
      preservedReferencedObjectPaths?: unknown;
      manualReviewObjectPaths?: unknown;
      manualReviewRequired?: unknown;
      ownerUserId?: unknown;
      storageCleanupJobId?: unknown;
      deletedCounts?: Record<string, number>;
      auditLogId?: unknown;
      uninventoriedTables?: Array<{ table?: string; tableName?: string; columns?: string[]; reason?: string }>;
      schemaAudit?: {
        uninventoriedTables?: Array<{ table?: string; tableName?: string; columns?: string[]; reason?: string }>;
        uninventoriedCount?: number;
      };
    } | null;

    if (
      !rpcResult ||
      typeof rpcResult !== 'object' ||
      Array.isArray(rpcResult) ||
      rpcResult.success !== true
    ) {
      const code =
        rpcResult && typeof rpcResult === 'object' && !Array.isArray(rpcResult) && typeof rpcResult.code === 'string'
          ? rpcResult.code
          : 'ATOMIC_DELETE_REJECTED';
      const status =
        code === 'NOT_FOUND'
          ? 404
          : code === 'SUBDOMAIN_CONFIRMATION_MISMATCH' ||
            code === 'CONCURRENT_MODIFICATION_RETRY' ||
            code === 'AMBIGUOUS_NULL_STORE_PRODUCTS'
          ? 409
          : code === 'FORBIDDEN_ADMIN_REQUIRED'
          ? 403
          : 400;
      const errMsg =
        rpcResult && typeof rpcResult === 'object' && !Array.isArray(rpcResult) && typeof rpcResult.message === 'string'
          ? rpcResult.message
          : 'Permanent deletion rejected by transactional database policy.';
      sendJson(res, status, {
        code,
        error: errMsg,
      });
      return;
    }

    // Post-commit authoritative RPC response validation before touching ANY Storage object:
    // Reject malformed, missing, or contradictory store-deletion metadata.
    const rpcDeletedWebsiteId =
      typeof rpcResult.deletedWebsiteId === 'string' ? rpcResult.deletedWebsiteId.trim() : '';
    const hasValidWebsiteMatch =
      UUID_REGEX.test(rpcDeletedWebsiteId) &&
      rpcDeletedWebsiteId.toLowerCase() === websiteId.toLowerCase();
    const hasValidIsSharedFlag = typeof rpcResult.isSharedStore === 'boolean';
    const rawDeletedStoreId = rpcResult.deletedStoreId;
    const hasValidDeletedStoreId =
      rawDeletedStoreId === null ||
      (typeof rawDeletedStoreId === 'string' && UUID_REGEX.test(rawDeletedStoreId.trim()));
    const normalizedDeletedStoreId =
      typeof rawDeletedStoreId === 'string' ? rawDeletedStoreId.trim() : null;
    const normalizedPreservedStoreId =
      typeof rpcResult.preservedStoreId === 'string' && UUID_REGEX.test(rpcResult.preservedStoreId.trim())
        ? rpcResult.preservedStoreId.trim()
        : null;
    const rpcStorePreserved =
      typeof rpcResult.storePreserved === 'boolean'
        ? rpcResult.storePreserved
        : normalizedDeletedStoreId === null;
    const hasInconsistentSharedState =
      (rpcResult.isSharedStore === true || rpcStorePreserved) && normalizedDeletedStoreId !== null;
    const hasMismatchedDeletedStoreId =
      normalizedDeletedStoreId !== null &&
      (!UUID_REGEX.test(targetStoreId) ||
        normalizedDeletedStoreId.toLowerCase() !== targetStoreId.toLowerCase());
    const hasValidOwnerUid = UUID_REGEX.test(ownerUserId);

    const rpcDeletedProductIds = Array.isArray(rpcResult.deletedProductIds)
      ? rpcResult.deletedProductIds.filter(
          (id): id is string => typeof id === 'string' && UUID_REGEX.test(id.trim())
        )
      : [];
    const deletedProductIdSetLower = new Set(rpcDeletedProductIds.map((id) => id.trim().toLowerCase()));
    const rpcPreservedSharedProductIds = Array.isArray(rpcResult.preservedSharedProductIds)
      ? rpcResult.preservedSharedProductIds.filter(
          (id): id is string => typeof id === 'string' && UUID_REGEX.test(id.trim())
        )
      : [];
    const storePreservationReasons = Array.isArray(rpcResult.storePreservationReasons)
      ? rpcResult.storePreservationReasons.filter((r): r is string => typeof r === 'string' && r.length > 0)
      : [];
    const hasOwnershipMismatch = storePreservationReasons.includes('ownership_mismatch');

    const rpcPreservedRefPaths = Array.isArray(rpcResult.preservedReferencedObjectPaths)
      ? rpcResult.preservedReferencedObjectPaths.filter(
          (p): p is string => typeof p === 'string' && p.length > 0
        )
      : [];
    const rpcManualReviewPaths = Array.isArray(rpcResult.manualReviewObjectPaths)
      ? rpcResult.manualReviewObjectPaths.filter(
          (p): p is string => typeof p === 'string' && p.length > 0
        )
      : [];

    for (const rp of rpcPreservedRefPaths) {
      protectedAssetPaths.add(rp);
    }

    // When target store is preserved, protect every surviving product's image_url,
    // ALL surviving order item/branding snapshots, AND the preserved store's logo_url!
    if (normalizedDeletedStoreId === null) {
      for (const prod of targetStoreProducts) {
        if (!deletedProductIdSetLower.has(prod.id.toLowerCase())) {
          const p = extractWebsiteAssetPath(prod.image_url);
          if (p) protectedAssetPaths.add(p);
        }
      }
      for (const ord of targetStoreOrders) {
        collectJsonbAssetPaths(ord?.items, protectedAssetPaths);
      }
      for (const lp of targetStoreLogos) {
        protectedAssetPaths.add(lp);
      }
    }

    const protectedAssetPathsLower = new Set(
      Array.from(protectedAssetPaths).map((p) => p.trim().toLowerCase())
    );
    const manualReviewPaths = new Set<string>(rpcManualReviewPaths);
    const manualReviewPathsLower = new Set<string>(
      rpcManualReviewPaths.map((p) => p.trim().toLowerCase())
    );

    const recordManualReviewIfNotProtected = (rawOrPath: string) => {
      const clean = rawOrPath.trim();
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (protectedAssetPathsLower.has(lower) || manualReviewPathsLower.has(lower)) return;
      manualReviewPaths.add(clean);
      manualReviewPathsLower.add(lower);
    };

    let storageCleanup: {
      deletedCount: number;
      deletedPaths: string[];
      failedPaths: string[];
      abortedPaths: string[];
      unverifiedPaths: string[];
      warning?: string;
    } = {
      deletedCount: 0,
      deletedPaths: [],
      failedPaths: [],
      abortedPaths: [],
      unverifiedPaths: [],
    };
    let storageCleanupSkipped = false;
    let verificationToken: string | null = null;
    const concurrentReferenceConflicts: string[] = [];
    const addConcurrentConflict = (p: string) => {
      const clean = p.trim();
      if (!clean) return;
      protectedAssetPaths.add(clean);
      protectedAssetPathsLower.add(clean.toLowerCase());
      if (!concurrentReferenceConflicts.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        concurrentReferenceConflicts.push(clean);
      }
    };
    let cleanupRecordedStatus:
      | 'completed'
      | 'partial_failed'
      | 'manual_review_required'
      | 'skipped' = 'completed';

    if (
      siblingLookupFailed ||
      !hasValidWebsiteMatch ||
      !hasValidIsSharedFlag ||
      !hasValidDeletedStoreId ||
      hasInconsistentSharedState ||
      hasMismatchedDeletedStoreId ||
      !hasValidOwnerUid
    ) {
      storageCleanupSkipped = true;
      for (const p of preRpcWebsiteScopedPaths) {
        recordManualReviewIfNotProtected(p);
      }
      for (const p of preRpcWebsiteUncertainPaths) {
        recordManualReviewIfNotProtected(p);
      }
      cleanupRecordedStatus = manualReviewPaths.size > 0 ? 'manual_review_required' : 'skipped';
      storageCleanup = {
        deletedCount: 0,
        deletedPaths: [],
        failedPaths: [],
        abortedPaths: [],
        unverifiedPaths: [],
        warning: siblingLookupFailed
          ? 'Database deletion committed, but Storage cleanup was skipped because surviving website, product, or order references could not be verified. Any unverified paths were preserved for manual review.'
          : 'Database deletion committed, but Storage cleanup was skipped because the deletion response metadata was malformed or ambiguous.',
      };
    } else {
      const cleanupPaths = new Set<string>();
      const cleanupPathsLower = new Set<string>();
      let listHadError = false;

      const deletedStoreExclusive =
        rpcResult.isSharedStore === false &&
        !rpcStorePreserved &&
        !hasOwnershipMismatch &&
        normalizedDeletedStoreId !== null;

      const addCandidatePath = (p: string) => {
        const clean = p.trim();
        const lower = clean.toLowerCase();
        if (
          !clean ||
          protectedAssetPathsLower.has(lower) ||
          manualReviewPathsLower.has(lower) ||
          cleanupPathsLower.has(lower)
        ) {
          return;
        }
        cleanupPaths.add(clean);
        cleanupPathsLower.add(lower);
      };

      // Website-scoped assets: ALWAYS strictly scoped to <ownerUserId>/<websiteId>/*
      for (const p of preRpcWebsiteScopedPaths) {
        if (isSafeOwnedScopePath(p, ownerUserId, websiteId)) {
          addCandidatePath(p);
        }
      }
      const listedSitePaths = new Set<string>();
      const siteListRes = await listStorageObjectsRecursively(
        env.supabaseUrl,
        serviceHeaders,
        `${ownerUserId}/${websiteId}`,
        listedSitePaths
      );
      if (siteListRes.hadError) listHadError = true;
      for (const p of listedSitePaths) {
        if (isSafeOwnedScopePath(p, ownerUserId, websiteId)) {
          addCandidatePath(p);
        }
      }

      // Deleted exclusive product image assets (applies both when whole store is deleted AND when
      // individual website-exclusive products are deleted inside a shared or preserved store).
      const considerProductImageRaw = (rawUrl: unknown) => {
        if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;
        const imgPath = extractWebsiteAssetPath(rawUrl);
        if (!imgPath) {
          if (isSupabaseStorageUrlOrPath(rawUrl)) {
            recordManualReviewIfNotProtected(rawUrl);
          }
          return;
        }
        const inSite = isSafeOwnedScopePath(imgPath, ownerUserId, websiteId);
        const inOwnedStoreProducts =
          !hasOwnershipMismatch &&
          UUID_REGEX.test(targetStoreId) &&
          isSafeOwnedScopePath(imgPath, ownerUserId, targetStoreId) &&
          (normalizedDeletedStoreId !== null ||
            imgPath.toLowerCase().startsWith(`${ownerUserId.toLowerCase()}/${targetStoreId.toLowerCase()}/products/`));

        if (inSite || inOwnedStoreProducts) {
          addCandidatePath(imgPath);
        } else {
          recordManualReviewIfNotProtected(imgPath);
        }
      };

      for (const prod of targetStoreProducts) {
        if (
          normalizedDeletedStoreId !== null ||
          deletedProductIdSetLower.has(prod.id.toLowerCase())
        ) {
          considerProductImageRaw(prod.image_url);
        }
      }
      if (Array.isArray(rpcResult.deletedProductImageUrls)) {
        for (const rawUrl of rpcResult.deletedProductImageUrls) {
          considerProductImageRaw(rawUrl);
        }
      }
      const provenStoreAssetsLower = collectProvenStoreAssetPathsLower([
        rpcResult.deletedWebsiteProvenStoreAssetPaths,
        rpcResult.deletedWebsiteProvenBlogPaths,
      ]);
      if (Array.isArray(rpcResult.cleanupObjectPaths)) {
        for (const p of rpcResult.cleanupObjectPaths) {
          if (typeof p === 'string') {
            const clean = p.trim();
            const lower = clean.toLowerCase();
            const inSiteOrGeneral = isSafeOwnedScopePath(clean, ownerUserId, websiteId);
            const inDeletedStoreScope =
              deletedStoreExclusive &&
              isSafeOwnedScopePath(clean, ownerUserId, normalizedDeletedStoreId!);
            const inPreservedStoreProducts =
              !hasOwnershipMismatch &&
              UUID_REGEX.test(targetStoreId) &&
              isSafeStrictStoreFolderPath(clean, ownerUserId, targetStoreId, new Set(['products']));
            const inPreservedStoreProvenAsset =
              !hasOwnershipMismatch &&
              UUID_REGEX.test(targetStoreId) &&
              isSafeStrictStoreFolderPath(clean, ownerUserId, targetStoreId) &&
              provenStoreAssetsLower.has(lower);
            if (
              inSiteOrGeneral ||
              inDeletedStoreScope ||
              inPreservedStoreProducts ||
              inPreservedStoreProvenAsset
            ) {
              addCandidatePath(clean);
            } else {
              recordManualReviewIfNotProtected(clean);
            }
          }
        }
      }

      // Whole-store Storage directory sweep: ONLY when rpcResult confirms the entire store was exclusively deleted
      // (isSharedStore === false AND storePreserved === false AND deletedStoreId is valid UUID AND no ownership mismatch).
      if (deletedStoreExclusive) {
        const listedStorePaths = new Set<string>();
        const storeListRes = await listStorageObjectsRecursively(
          env.supabaseUrl,
          serviceHeaders,
          `${ownerUserId}/${normalizedDeletedStoreId}`,
          listedStorePaths
        );
        if (storeListRes.hadError) listHadError = true;
        for (const p of listedStorePaths) {
          if (isSafeOwnedScopePath(p, ownerUserId, normalizedDeletedStoreId)) {
            addCandidatePath(p);
          }
        }
      }

      // Re-evaluate pre-RPC non-site paths now that exclusive store deletion & exclusive deleted product paths
      // are known cleanly. Exclusive store paths are promoted into cleanupPaths; truly uncertain paths remain queued
      // for manual review unless protected as shared references.
      for (const rawOrPath of preRpcWebsiteUncertainPaths) {
        const extracted = extractWebsiteAssetPath(rawOrPath);
        if (
          extracted &&
          deletedStoreExclusive &&
          isSafeOwnedScopePath(extracted, ownerUserId, normalizedDeletedStoreId!)
        ) {
          addCandidatePath(extracted);
          continue;
        }
        const normLower = (extracted || rawOrPath.trim()).toLowerCase();
        if (cleanupPathsLower.has(normLower)) {
          continue;
        }
        recordManualReviewIfNotProtected(rawOrPath);
      }

      const preVerifyCandidates = Array.from(cleanupPaths);
      let finalExclusiveAssetPaths: string[] = [];
      let globalVerifyFailed = false;
      let initialLeaseDeadlineMs: number | null = null;
      const alreadyDeletedLower = new Set<string>();

      if (preVerifyCandidates.length > 0) {
        const verifyRes = await verifyStoragePathsGloballyViaRpc(
          env.supabaseUrl,
          serviceHeaders,
          {
            adminId: callerId,
            candidatePaths: preVerifyCandidates,
            excludeWebsiteId: websiteId,
          }
        );

        if (!verifyRes.verified) {
          globalVerifyFailed = true;
          for (const p of preVerifyCandidates) {
            recordManualReviewIfNotProtected(p);
          }
        } else {
          verificationToken = verifyRes.verificationToken;
          initialLeaseDeadlineMs = verifyRes.localLeaseDeadlineMs;
          for (const rp of verifyRes.referencedPaths) {
            protectedAssetPaths.add(rp);
            protectedAssetPathsLower.add(rp.trim().toLowerCase());
          }
          for (const ap of verifyRes.abortedPaths) {
            addConcurrentConflict(ap);
          }
          for (const adp of verifyRes.alreadyDeletedPaths) {
            alreadyDeletedLower.add(adp.trim().toLowerCase());
          }
          for (const mp of verifyRes.manualReviewPaths) {
            recordManualReviewIfNotProtected(mp);
          }
          for (const sp of verifyRes.staleRejectedPaths) {
            recordManualReviewIfNotProtected(sp);
          }
          finalExclusiveAssetPaths = verifyRes.safeToDeletePaths;
        }
      }

      if (globalVerifyFailed) {
        storageCleanupSkipped = true;
        storageCleanup = {
          deletedCount: 0,
          deletedPaths: [],
          failedPaths: [],
          abortedPaths: [],
          unverifiedPaths: [],
          warning:
            'Database deletion committed, but global Storage reference verification failed; objects were preserved and flagged for manual review.',
        };
      } else {
        const initialBatchRes = await removeStorageObjectsBatch(
          env.supabaseUrl,
          serviceHeaders,
          finalExclusiveAssetPaths,
          {
            excludePathsLower: alreadyDeletedLower,
            initialLeaseDeadlineMs,
            preDeleteVerify: (batchPaths) =>
              verifyStoragePathsGloballyViaRpc(env.supabaseUrl, serviceHeaders, {
                adminId: callerId,
                candidatePaths: batchPaths,
                excludeWebsiteId: websiteId,
                verificationToken,
              }),
          }
        );

        const cumDeletedSet = new Set<string>(initialBatchRes.deletedPaths);
        for (const dp of initialBatchRes.deletedPaths) {
          alreadyDeletedLower.add(dp.trim().toLowerCase());
        }
        const cumUnverifiedSet = new Set<string>(initialBatchRes.unverifiedPaths);
        const cumAbortedSet = new Set<string>(initialBatchRes.abortedPaths);
        let latestFailedPaths = initialBatchRes.failedPaths;
        let latestWarning = initialBatchRes.warning;

        // Bounded automatic retry within the active verification lease when transient (non-5xx/non-timeout) failures occur
        const MAX_AUTO_RETRY_PASSES = 2;
        for (
          let retryPass = 1;
          retryPass <= MAX_AUTO_RETRY_PASSES &&
          latestFailedPaths.length > 0 &&
          cumUnverifiedSet.size === 0 &&
          verificationToken !== null;
          retryPass++
        ) {
          const leaseCheck = computeEffectiveDeleteTimeoutMs(initialLeaseDeadlineMs);
          if (!leaseCheck.allowed) break;
          await new Promise((resolve) => setTimeout(resolve, 150 * retryPass));

          const retryBatchRes = await removeStorageObjectsBatch(
            env.supabaseUrl,
            serviceHeaders,
            latestFailedPaths,
            {
              excludePathsLower: alreadyDeletedLower,
              initialLeaseDeadlineMs,
              preDeleteVerify: (batchPaths) =>
                verifyStoragePathsGloballyViaRpc(env.supabaseUrl, serviceHeaders, {
                  adminId: callerId,
                  candidatePaths: batchPaths,
                  excludeWebsiteId: websiteId,
                  verificationToken,
                }),
            }
          );

          for (const dp of retryBatchRes.deletedPaths) {
            cumDeletedSet.add(dp);
            alreadyDeletedLower.add(dp.trim().toLowerCase());
          }
          for (const ap of retryBatchRes.abortedPaths) {
            cumAbortedSet.add(ap);
          }
          for (const up of retryBatchRes.unverifiedPaths) {
            cumUnverifiedSet.add(up);
          }
          latestFailedPaths = retryBatchRes.failedPaths;
          if (latestFailedPaths.length === 0 && cumUnverifiedSet.size === 0) {
            latestWarning = undefined;
          } else if (retryBatchRes.warning) {
            latestWarning = retryBatchRes.warning;
          }
          if (
            retryBatchRes.deletedCount === 0 &&
            retryBatchRes.skippedAlreadyDeletedCount === 0 &&
            retryBatchRes.abortedPaths.length === 0
          ) {
            break;
          }
        }

        const mergedDeletedPaths = Array.from(cumDeletedSet);
        storageCleanup = {
          deletedCount: mergedDeletedPaths.length,
          deletedPaths: mergedDeletedPaths,
          failedPaths: latestFailedPaths,
          abortedPaths: Array.from(cumAbortedSet),
          unverifiedPaths: Array.from(cumUnverifiedSet),
          ...(latestWarning ? { warning: latestWarning } : {}),
        };
        for (const ap of storageCleanup.abortedPaths) {
          addConcurrentConflict(ap);
        }
        for (const up of storageCleanup.unverifiedPaths) {
          recordManualReviewIfNotProtected(up);
        }
      }

      if (listHadError && !storageCleanup.warning) {
        storageCleanup.warning =
          'Some storage folders could not be listed cleanly during post-deletion cleanup.';
      } else if (manualReviewPaths.size > 0 && !storageCleanup.warning) {
        storageCleanup.warning =
          'Database deletion committed cleanly; one or more storage references could not be proven exclusive and were preserved for manual review.';
      }

      if (storageCleanup.failedPaths.length > 0 || listHadError) {
        cleanupRecordedStatus = 'partial_failed';
      } else if (
        manualReviewPaths.size > 0 ||
        globalVerifyFailed ||
        storageCleanup.unverifiedPaths.length > 0
      ) {
        cleanupRecordedStatus = 'manual_review_required';
      } else {
        cleanupRecordedStatus = 'completed';
      }
    }

    const bucketDiscovery = await discoverStorageBuckets(env.supabaseUrl, serviceHeaders);
    const hasBucketIssue =
      bucketDiscovery.unexpectedBuckets.length > 0 || !bucketDiscovery.discoveryOk;
    if (hasBucketIssue) {
      if (!storageCleanup.warning && bucketDiscovery.discoveryWarning) {
        storageCleanup.warning = bucketDiscovery.discoveryWarning;
      }
      if (cleanupRecordedStatus === 'completed' || cleanupRecordedStatus === 'skipped') {
        cleanupRecordedStatus = 'manual_review_required';
      }
    }

    let manualReviewAssetPaths = Array.from(manualReviewPaths);
    let manualReviewRequired = manualReviewAssetPaths.length > 0 || hasBucketIssue;

    const skipZeroPathRecording = shouldSkipZeroPathCleanupRecording({
      storageCleanupJobId: rpcResult.storageCleanupJobId,
      rpcOwnerUserId: rpcResult.ownerUserId,
      hasValidOwnerUid,
      hasValidWebsiteMatch,
      hasValidIsSharedFlag,
      hasValidDeletedStoreId,
      hasInconsistentSharedState,
      hasMismatchedDeletedStoreId,
      siblingLookupFailed,
      rpcManualReviewRequired: rpcResult.manualReviewRequired !== false,
      manualReviewRequired,
      rpcCleanupObjectPathsRaw: rpcResult.cleanupObjectPaths,
      rpcManualReviewPathsRaw: rpcResult.manualReviewObjectPaths,
      manualReviewAssetPaths,
      preRpcWebsiteScopedPathCount: preRpcWebsiteScopedPaths.size,
      preRpcWebsiteUncertainPathCount: preRpcWebsiteUncertainPaths.size,
      deletedCount: storageCleanup.deletedCount,
      failedPathCount: storageCleanup.failedPaths.length,
      abortedPathCount: storageCleanup.abortedPaths.length,
      unverifiedPathCount: storageCleanup.unverifiedPaths.length,
    });

    const TRANSIENT_RECORD_FAILURE_CODES = new Set([
      'RECORDING_RPC_TIMEOUT',
      'RECORDING_RPC_NETWORK_ERROR',
      'HTTP_502',
      'HTTP_503',
      'HTTP_504',
    ]);

    let deleteRecordingOutcome: ReturnType<typeof buildDeleteRecordingOutcome>;
    if (skipZeroPathRecording) {
      deleteRecordingOutcome = {
        storageCleanupStatus: 'skipped',
        manualReviewRequired: false,
      };
    } else {
      let recordRes = await recordStorageCleanupResultBestEffort(env.supabaseUrl, serviceHeaders, {
        websiteId,
        adminId: callerId,
        status: cleanupRecordedStatus,
        deletedCount: storageCleanup.deletedCount,
        deletedPaths: storageCleanup.deletedPaths,
        verificationToken,
        failedPaths: storageCleanup.failedPaths,
        manualReviewPaths: manualReviewAssetPaths,
        error: storageCleanup.warning || null,
      });

      if (
        !recordRes.recorded &&
        recordRes.failureCode &&
        TRANSIENT_RECORD_FAILURE_CODES.has(recordRes.failureCode)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        recordRes = await recordStorageCleanupResultBestEffort(env.supabaseUrl, serviceHeaders, {
          websiteId,
          adminId: callerId,
          status: cleanupRecordedStatus,
          deletedCount: storageCleanup.deletedCount,
          deletedPaths: storageCleanup.deletedPaths,
          verificationToken,
          failedPaths: storageCleanup.failedPaths,
          manualReviewPaths: manualReviewAssetPaths,
          error: storageCleanup.warning || null,
        });
      }

      for (const lateRef of recordRes.lateConcurrentReferencePaths) {
        addConcurrentConflict(lateRef);
      }

      if (Array.isArray(recordRes.manualReviewPaths)) {
        for (const mp of recordRes.manualReviewPaths) {
          recordManualReviewIfNotProtected(mp);
        }
      }

      deleteRecordingOutcome = buildDeleteRecordingOutcome({
        cleanupRecordedStatus,
        deletedCount: storageCleanup.deletedCount,
        manualReviewRequired,
        existingWarning: storageCleanup.warning,
        recordRes,
      });
    }

    const schemaAudit = normalizeSchemaAuditPayload(
      rpcResult.schemaAudit,
      rpcResult.uninventoriedTables
    );
    const uninventoriedTables = schemaAudit.uninventoriedTables;
    let manualReviewDiagnostics: Array<{ objectPath: string; code: string; reason: string }> = [];

    // One-click auto-reverify & reconcile pass:
    // If initial recording succeeded cleanly for an owner-verified site, no bucket/schema/lease/concurrent-conflict
    // blockers exist, no active lease failures remain open, and paths are held in manual_review_required/pending
    // (for instance stale prior-run reservations now safe or already deleted), run bounded automatic reverification
    // & cleanup once within the same delete request so resolvable holds finish COMPLETED automatically.
    if (
      !skipZeroPathRecording &&
      !deleteRecordingOutcome.storageCleanupRecordingFailed &&
      !deleteRecordingOutcome.staleLeaseRejected &&
      hasValidOwnerUid &&
      !hasBucketIssue &&
      uninventoriedTables.length === 0 &&
      concurrentReferenceConflicts.length === 0 &&
      storageCleanup.failedPaths.length === 0 &&
      storageCleanup.unverifiedPaths.length === 0 &&
      (deleteRecordingOutcome.storageCleanupStatus === 'manual_review_required' ||
        deleteRecordingOutcome.storageCleanupStatus === 'pending') &&
      manualReviewPaths.size > 0
    ) {
      const autoReverify = await executeReverifyErasureJob(websiteId, {
        reverifyReason:
          'Automated post-deletion ownership & reservation reconciliation during one-click delete.',
        autoRetryCleanup: true,
      });
      if (autoReverify.ok) {
        const rv = autoReverify.payload as {
          cleanupStatus?: unknown;
          deletedStorageObjects?: unknown;
          manualReviewRequired?: unknown;
          manualReviewAssetPaths?: unknown;
          failedStoragePaths?: unknown;
          preservedReferencedAssetPaths?: unknown;
          storageCleanupWarning?: unknown;
          stillBlocked?: unknown[];
          job?: { cleanupStatus?: string; deletedObjectsCount?: number; manualReviewPaths?: string[] } | null;
        };
        if (Array.isArray(rv.stillBlocked)) {
          manualReviewDiagnostics = rv.stillBlocked
            .filter(
              (item): item is { objectPath?: unknown; code?: unknown; reason?: unknown } =>
                Boolean(item) && typeof item === 'object'
            )
            .map((item) => ({
              objectPath: typeof item.objectPath === 'string' ? item.objectPath : '',
              code: typeof item.code === 'string' ? item.code : 'MANUAL_REVIEW_REQUIRED',
              reason:
                typeof item.reason === 'string' && item.reason.trim()
                  ? item.reason.trim()
                  : 'Ownership could not be conclusively proven exclusive to this deleted website.',
            }))
            .filter((item) => item.objectPath.length > 0);
        }
        const resolvedStatusRaw = String(
          rv.cleanupStatus || rv.job?.cleanupStatus || deleteRecordingOutcome.storageCleanupStatus
        )
          .trim()
          .toLowerCase();
        if (
          resolvedStatusRaw === 'completed' ||
          resolvedStatusRaw === 'partial_failed' ||
          resolvedStatusRaw === 'manual_review_required' ||
          resolvedStatusRaw === 'pending' ||
          resolvedStatusRaw === 'skipped'
        ) {
          deleteRecordingOutcome.storageCleanupStatus = resolvedStatusRaw;
        }
        const extraDeleted = Number(rv.deletedStorageObjects || 0);
        const jobDeletedTotal = Number(rv.job?.deletedObjectsCount || 0);
        storageCleanup.deletedCount = Math.max(
          storageCleanup.deletedCount + (Number.isFinite(extraDeleted) && extraDeleted > 0 ? extraDeleted : 0),
          Number.isFinite(jobDeletedTotal) && jobDeletedTotal > 0 ? jobDeletedTotal : 0
        );
        if (Array.isArray(rv.failedStoragePaths)) {
          storageCleanup.failedPaths = rv.failedStoragePaths.filter(
            (p): p is string => typeof p === 'string' && p.length > 0
          );
        }
        const updatedManual = Array.isArray(rv.manualReviewAssetPaths)
          ? rv.manualReviewAssetPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
          : Array.isArray(rv.job?.manualReviewPaths)
          ? rv.job.manualReviewPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
          : null;
        if (updatedManual) {
          manualReviewPaths.clear();
          manualReviewPathsLower.clear();
          for (const mp of updatedManual) {
            manualReviewPaths.add(mp);
            manualReviewPathsLower.add(mp.trim().toLowerCase());
          }
        }
        if (Array.isArray(rv.preservedReferencedAssetPaths)) {
          for (const pp of rv.preservedReferencedAssetPaths) {
            if (typeof pp === 'string' && pp.length > 0) {
              protectedAssetPaths.add(pp);
            }
          }
        }
        deleteRecordingOutcome.manualReviewRequired =
          rv.manualReviewRequired === true ||
          manualReviewPaths.size > 0 ||
          deleteRecordingOutcome.storageCleanupStatus === 'manual_review_required';
        if (
          deleteRecordingOutcome.storageCleanupStatus === 'completed' &&
          !deleteRecordingOutcome.manualReviewRequired &&
          storageCleanup.failedPaths.length === 0
        ) {
          deleteRecordingOutcome.storageCleanupWarning = undefined;
          storageCleanup.warning = undefined;
        } else if (typeof rv.storageCleanupWarning === 'string' && rv.storageCleanupWarning) {
          deleteRecordingOutcome.storageCleanupWarning = rv.storageCleanupWarning;
        } else if (manualReviewDiagnostics.length > 0) {
          const primaryDiag = manualReviewDiagnostics[0];
          deleteRecordingOutcome.storageCleanupWarning = `${primaryDiag.reason} (${primaryDiag.code})`;
        }
      }
    }

    manualReviewAssetPaths = Array.from(manualReviewPaths);
    manualReviewRequired = manualReviewAssetPaths.length > 0 || hasBucketIssue;
    const preservedReferencedAssetPaths = Array.from(protectedAssetPaths);
    const effectiveManualPaths = manualReviewAssetPaths;
    const erasureReport = buildWebsiteErasureReport({
      websiteId,
      subdomain: actualSubdomain,
      mode: 'delete',
      storageCleanupStatus: deleteRecordingOutcome.storageCleanupStatus,
      deletedStorageObjects: storageCleanup.deletedCount,
      failedPathsCount: storageCleanup.failedPaths.length,
      manualReviewPathsCount: effectiveManualPaths.length,
      preservedReferencedCount: preservedReferencedAssetPaths.length,
      concurrentConflictsCount: concurrentReferenceConflicts.length,
      recordingFailed: deleteRecordingOutcome.storageCleanupRecordingFailed === true,
      staleLeaseRejected: deleteRecordingOutcome.staleLeaseRejected === true,
      storePreserved: rpcStorePreserved,
      isSharedStore: typeof rpcResult.isSharedStore === 'boolean' ? rpcResult.isSharedStore : false,
      bucketDiscovery,
      deletedStoreId: hasValidDeletedStoreId ? normalizedDeletedStoreId : null,
      uninventoriedTables,
    });
    const finalErasureOutcome: 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED' =
      erasureReport.finalVerification.fullyErased &&
      deleteRecordingOutcome.storageCleanupRecordingFailed !== true &&
      deleteRecordingOutcome.manualReviewRequired !== true &&
      !hasBucketIssue &&
      uninventoriedTables.length === 0
        ? 'COMPLETED'
        : 'MANUAL_REVIEW_REQUIRED';

    sendJson(res, 200, {
      ok: true,
      success: true,
      code: 'DELETED',
      message:
        typeof rpcResult.message === 'string' && rpcResult.message
          ? rpcResult.message
          : 'Website and all exclusively associated store, product, inventory, customer, order, blog, and module records were permanently deleted.',
      websiteId,
      deletedWebsiteId: hasValidWebsiteMatch ? rpcDeletedWebsiteId : websiteId,
      deletedStoreId: hasValidDeletedStoreId ? normalizedDeletedStoreId : null,
      preservedStoreId: normalizedPreservedStoreId,
      isSharedStore: typeof rpcResult.isSharedStore === 'boolean' ? rpcResult.isSharedStore : false,
      storePreserved: rpcStorePreserved,
      storePreservationReasons,
      deletedProductIds: rpcDeletedProductIds,
      preservedSharedProductIds: rpcPreservedSharedProductIds,
      deletedCounts: rpcResult.deletedCounts || {},
      deletedStorageObjects: storageCleanup.deletedCount,
      storageCleanupStatus: deleteRecordingOutcome.storageCleanupStatus,
      manualReviewRequired:
        deleteRecordingOutcome.manualReviewRequired || hasBucketIssue || uninventoriedTables.length > 0,
      manualReviewAssetPaths: effectiveManualPaths,
      ...(manualReviewDiagnostics.length > 0 ? { manualReviewDiagnostics } : {}),
      preservedReferencedAssetPaths,
      ...(deleteRecordingOutcome.storageCleanupRecordingFailed
        ? { storageCleanupRecordingFailed: true }
        : {}),
      ...(deleteRecordingOutcome.storageCleanupRecordingErrorCode
        ? { storageCleanupRecordingErrorCode: deleteRecordingOutcome.storageCleanupRecordingErrorCode }
        : {}),
      ...(deleteRecordingOutcome.staleLeaseRejected
        ? { staleLeaseRejected: true }
        : {}),
      ...(deleteRecordingOutcome.rejectedReservationPaths
        ? { rejectedReservationPaths: deleteRecordingOutcome.rejectedReservationPaths }
        : {}),
      ...(concurrentReferenceConflicts.length > 0
        ? { concurrentReferenceConflicts }
        : {}),
      ...(storageCleanup.failedPaths.length > 0 ? { failedStoragePaths: storageCleanup.failedPaths } : {}),
      ...(storageCleanupSkipped ? { storageCleanupSkipped: true } : {}),
      ...(deleteRecordingOutcome.storageCleanupWarning
        ? { storageCleanupWarning: deleteRecordingOutcome.storageCleanupWarning }
        : {}),
      auditLogId: typeof rpcResult.auditLogId === 'string' ? rpcResult.auditLogId : undefined,
      subdomain: actualSubdomain,
      businessName: site.business_name || actualSubdomain,
      retainedRecords: erasureReport.retainedRecords,
      schemaAudit,
      erasureReport,
      finalVerification: erasureReport.finalVerification,
      finalErasureOutcome,
    });
  } catch (err: unknown) {
    const classified = classifyDeleteRpcFailure({
      thrownError: err,
      message: err instanceof Error ? err.message : String(err || ''),
    });
    if (classified.code === 'DATABASE_TIMEOUT') {
      sendJson(res, 504, {
        code: 'SUPABASE_CONNECTION_TIMEOUT',
        error: 'Timed out while communicating with Supabase. No database changes were confirmed.',
      });
      return;
    }
    const errMsgLower = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
    if (
      err instanceof TypeError ||
      errMsgLower.includes('fetch') ||
      errMsgLower.includes('network') ||
      errMsgLower.includes('econn') ||
      errMsgLower.includes('enotfound') ||
      errMsgLower.includes('socket')
    ) {
      sendJson(res, 502, {
        code: 'SUPABASE_CONNECTION_FAILED',
        error: 'Unable to reach Supabase services. Operation aborted without partial changes.',
      });
      return;
    }
    sendJson(res, 500, {
      code: 'INTERNAL_ADMIN_ACTION_ERROR',
      error: 'Unexpected server error while processing administrative website action.',
    });
  }
}
