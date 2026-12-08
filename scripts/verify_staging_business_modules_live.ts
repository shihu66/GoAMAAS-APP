import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import businessWorkspaceHandler from '../api/business-workspace';
import merchantPaymentSettingsHandler from '../api/merchant-payment-settings';
import publicBusinessActionHandler from '../api/public-business-action';
import aiBusinessConfigHandler from '../api/ai-business-config';
import resolveTenantHandler from '../api/resolve-tenant';

const AUTHORIZED_STAGING_REF = 'umiheyukaddfaupsyooh';
const FORBIDDEN_PRODUCTION_REF = 'rqmgnewipgqgmvzpbrfn';
const AUTHORIZED_STAGING_HOST = `${AUTHORIZED_STAGING_REF}.supabase.co`;
const APPROVED_STAGING_APP_HOSTS = new Set<string>(['staging.amaas.xyz']);
// Source-controlled allowlist of exact Staging Upstash REST hostnames.
// Keep empty until a verified Staging Upstash endpoint hostname is explicitly committed.
// Operator-supplied env vars (STAGING_UPSTASH_REDIS_ALLOWED_HOST / STAGING_UPSTASH_REDIS_ENV) never authorize a hostname.
export const AUTHORIZED_STAGING_UPSTASH_HOSTS: ReadonlySet<string> = new Set<string>([]);
const DEFAULT_FETCH_TIMEOUT_MS = 15000;
const FORBIDDEN_PRODUCTION_HOSTS = new Set([
  'amaas.xyz',
  'www.amaas.xyz',
  'app.amaas.xyz',
  `${FORBIDDEN_PRODUCTION_REF}.supabase.co`,
]);

type CheckStatus = 'PASS' | 'FAIL' | 'PREREQ_MISSING' | 'UNCONFIGURED_OPTIONAL';

interface CheckResult {
  name: string;
  status: CheckStatus;
  detail?: string;
}

class PrerequisiteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrerequisiteError';
  }
}

interface HttpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: any;
  rawText: string;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${(local || '').slice(0, 2)}***@${domain}`;
}

function getRequiredEnv(name: string): string {
  const val = String(process.env[name] || '').trim();
  if (!val) {
    throw new PrerequisiteError(`Missing required environment variable: ${name}`);
  }
  return val;
}

function invokeLocalHandler(
  fn: (req: any, res: any) => Promise<void> | void,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
    ip?: string;
  }
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const resHeaders: Record<string, string> = {};
    let bodyStr = '';
    const req = {
      method: opts.method,
      url: opts.url,
      headers: opts.headers || {},
      body: opts.body,
      socket: { remoteAddress: opts.ip || '198.51.100.10' },
    } as unknown as IncomingMessage;

    const res = {
      statusCode: 200,
      setHeader(k: string, v: string | string[]) {
        resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
        return res;
      },
      getHeader(k: string) {
        return resHeaders[k.toLowerCase()];
      },
      end(chunk?: unknown) {
        if (chunk !== undefined) {
          bodyStr += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
        }
        let parsed: any = bodyStr;
        try {
          parsed = bodyStr ? JSON.parse(bodyStr) : null;
        } catch {
          // Keep raw string when response is non-JSON
        }
        resolve({
          statusCode: (res as unknown as ServerResponse).statusCode,
          headers: resHeaders,
          body: parsed,
          rawText: bodyStr,
        });
        return res;
      },
    } as unknown as ServerResponse;

    Promise.resolve(fn(req, res)).catch(reject);
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function callApiRoute(params: {
  appBaseUrl?: string;
  localHandler: (req: any, res: any) => Promise<void> | void;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  ip?: string;
}): Promise<HttpResult> {
  if (!params.appBaseUrl) {
    return invokeLocalHandler(params.localHandler, {
      method: params.method,
      url: params.path,
      headers: params.headers,
      body: params.body,
      ip: params.ip,
    });
  }

  const targetUrl = `${params.appBaseUrl}${params.path}`;
  const reqHeaders: Record<string, string> = {
    ...(params.headers || {}),
  };
  if (params.body !== undefined && !reqHeaders['content-type'] && !reqHeaders['Content-Type']) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  if (params.ip) {
    reqHeaders['X-Forwarded-For'] = params.ip;
  }

  const resp = await fetchWithTimeout(targetUrl, {
    method: params.method,
    headers: reqHeaders,
    body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
  });
  const rawText = await resp.text();
  let parsed: any = rawText;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    // Keep raw text
  }
  const headers: Record<string, string> = {};
  resp.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });
  return {
    statusCode: resp.status,
    headers,
    body: parsed,
    rawText,
  };
}

async function signInStagingUser(params: {
  supabaseUrl: string;
  anonKey: string;
  email: string;
  password: string;
  roleLabel: string;
}): Promise<{ accessToken: string; userId: string }> {
  const resp = await fetchWithTimeout(`${params.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: params.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email,
      password: params.password,
    }),
  });
  const payload = (await resp.json().catch(() => null)) as any;
  if (!resp.ok || !payload?.access_token || !payload?.user?.id) {
    throw new PrerequisiteError(
      `Failed to authenticate Staging ${params.roleLabel} (${maskEmail(params.email)}): HTTP ${resp.status} ${payload?.error_description || payload?.msg || ''}`.trim()
    );
  }
  return {
    accessToken: String(payload.access_token),
    userId: String(payload.user.id),
  };
}

async function restFetch(params: {
  supabaseUrl: string;
  anonKey: string;
  bearerToken: string;
  path: string;
  method?: string;
  body?: unknown;
  prefer?: string;
}): Promise<{ status: number; json: any; raw: string }> {
  const headers: Record<string, string> = {
    apikey: params.anonKey,
    Authorization: `Bearer ${params.bearerToken}`,
    'Content-Type': 'application/json',
  };
  if (params.prefer) {
    headers.Prefer = params.prefer;
  }
  const resp = await fetchWithTimeout(`${params.supabaseUrl}${params.path}`, {
    method: params.method || 'GET',
    headers,
    body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
  });
  const raw = await resp.text();
  let json: any = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    json = raw;
  }
  return { status: resp.status, json, raw };
}

function generateSafeSyntheticPhone(): string {
  const suffix = String(Math.floor(100000 + Math.random() * 899999));
  return `01700${suffix}`;
}

function isIpLiteralOrLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !normalized ||
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '127.0.0.1' ||
    normalized === '0.0.0.0' ||
    normalized === '::1' ||
    normalized.includes(':') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(normalized)
  ) {
    return true;
  }
  return false;
}

export function buildDynamicHotelStayDates(
  baseDateMs = Date.now(),
  offsetDays = 7,
  nights = 2
): {
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  invalidRangeScheduledAt: string;
} {
  const safeOffset = Number.isInteger(offsetDays) && offsetDays >= 1 ? offsetDays : 7;
  const safeNights = Number.isInteger(nights) && nights >= 1 && nights <= 60 ? nights : 2;
  const dayMs = 86400000;
  const inDate = new Date(baseDateMs + safeOffset * dayMs);
  const outDate = new Date(baseDateMs + (safeOffset + safeNights) * dayMs);
  const checkInDate = inDate.toISOString().slice(0, 10);
  const checkOutDate = outDate.toISOString().slice(0, 10);
  return {
    checkInDate,
    checkOutDate,
    nights: safeNights,
    invalidRangeScheduledAt: `${checkInDate} -> ${checkOutDate}`,
  };
}

const CUSTOMER_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FULL_RUN_AUDIT_TOKEN_RE = /^(?:\[GOAMAAS_AUDIT:audit_\d{10,}_[0-9a-f]{8,}\]|audit_\d{10,}_[0-9a-f]{8,})$/i;
const VERIFIED_ACTION_REFCODE_RE = /^[A-Z]{2,6}-[0-9A-F]{6,}$/;

export function isStrongCustomerAuditToken(token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (!trimmed) return false;
  return FULL_RUN_AUDIT_TOKEN_RE.test(trimmed) || VERIFIED_ACTION_REFCODE_RE.test(trimmed);
}

export async function cleanupVerifiedAuditCustomer(params: {
  supabaseUrl: string;
  anonKey: string;
  bearerToken: string;
  storeId: string;
  auditCustomerPhone: string;
  createdCustomerAuditTokens: ReadonlySet<string>;
  runStartMs: number;
}): Promise<{ deletedCount: number; cleanupFailed: boolean; reason?: string }> {
  const expectedStoreId = String(params.storeId || '').trim();
  const phone = String(params.auditCustomerPhone || '').trim();
  if (!expectedStoreId || !phone || !Number.isFinite(params.runStartMs)) {
    const reason = 'Customer cleanup refused due to missing storeId, auditCustomerPhone, or invalid runStartMs.';
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  const verifiedTokens = Array.from(params.createdCustomerAuditTokens)
    .map((tok) => (typeof tok === 'string' ? tok.trim() : ''))
    .filter((tok) => isStrongCustomerAuditToken(tok));

  if (verifiedTokens.length === 0) {
    const reason = 'Customer cleanup refused: no valid full run-scoped audit token or verified referenceCode available.';
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  const custLookup = await restFetch({
    supabaseUrl: params.supabaseUrl,
    anonKey: params.anonKey,
    bearerToken: params.bearerToken,
    path: `/rest/v1/customers?store_id=eq.${encodeURIComponent(expectedStoreId)}&phone=eq.${encodeURIComponent(phone)}&select=id,store_id,name,notes,created_at`,
  });

  if (custLookup.status !== 200 || !Array.isArray(custLookup.json)) {
    const reason = `Failed customer audit lookup: HTTP ${custLookup.status}`;
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  if (custLookup.json.length === 0) {
    console.log('Deleted 0 synthetic CRM customer leads (none created during run).');
    return { deletedCount: 0, cleanupFailed: false };
  }

  if (custLookup.json.length > 1) {
    const reason = `Ambiguous customer rows (${custLookup.json.length}) found for synthetic phone; refusing unsafe delete.`;
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  const custRow = custLookup.json[0];
  const custId = typeof custRow?.id === 'string' ? custRow.id.trim() : '';
  const custStoreId = typeof custRow?.store_id === 'string' ? custRow.store_id.trim() : '';
  const custName = typeof custRow?.name === 'string' ? custRow.name : '';
  const custNotes = typeof custRow?.notes === 'string' ? custRow.notes : '';
  const rawCreatedAt = typeof custRow?.created_at === 'string' ? custRow.created_at.trim() : '';
  const custCreatedMs = rawCreatedAt ? Date.parse(rawCreatedAt) : NaN;

  if (!CUSTOMER_UUID_RE.test(custId)) {
    const reason = 'Customer row lacks a valid UUID id; refusing unsafe delete.';
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  if (!custStoreId || custStoreId !== expectedStoreId) {
    const reason = `Customer row store_id mismatch (expected=${expectedStoreId}, actual=${custStoreId || 'missing'}); refusing unsafe delete.`;
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  const matchesToken = verifiedTokens.some((tok) => custNotes.includes(tok) || custName.includes(tok));
  if (!matchesToken) {
    const reason = 'Customer row lacks verified run-scoped audit identity token; refusing unsafe delete.';
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  if (!rawCreatedAt) {
    const reason = 'Customer row is missing created_at timestamp; refusing unsafe delete.';
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  if (!Number.isFinite(custCreatedMs)) {
    const reason = `Customer row has invalid created_at timestamp ("${rawCreatedAt}"); refusing unsafe delete.`;
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  if (custCreatedMs < params.runStartMs) {
    const reason = `Customer row created_at (${rawCreatedAt}) predates current audit run (${new Date(params.runStartMs).toISOString()}); refusing unsafe delete.`;
    console.error(`[CLEANUP_ERROR] ${reason}`);
    return { deletedCount: 0, cleanupFailed: true, reason };
  }

  const custDel = await restFetch({
    supabaseUrl: params.supabaseUrl,
    anonKey: params.anonKey,
    bearerToken: params.bearerToken,
    method: 'DELETE',
    prefer: 'return=representation',
    path: `/rest/v1/customers?id=eq.${encodeURIComponent(custId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}`,
  });

  const deletedRow = Array.isArray(custDel.json) && custDel.json.length === 1 ? custDel.json[0] : null;
  const deletedId = typeof deletedRow?.id === 'string' ? deletedRow.id.trim() : '';
  const deletedStoreId = typeof deletedRow?.store_id === 'string' ? deletedRow.store_id.trim() : '';

  if (
    custDel.status === 200 &&
    deletedRow !== null &&
    deletedId === custId &&
    deletedStoreId === expectedStoreId
  ) {
    console.log('Deleted 1 verified synthetic CRM customer lead by exact UUID.');
    return { deletedCount: 1, cleanupFailed: false };
  }

  const reason = `Failed deleting synthetic CRM customer lead ${custId} (HTTP ${custDel.status}, deletedId=${deletedId || 'missing'}, deletedStoreId=${deletedStoreId || 'missing'})`;
  console.error(`[CLEANUP_ERROR] ${reason}`);
  return { deletedCount: 0, cleanupFailed: true, reason };
}

export async function cleanupAuditRunArtifacts(params: {
  supabaseUrl: string;
  anonKey: string;
  bearerToken: string;
  websiteId: string;
  storeId: string;
  runId: string;
  runStartMs: number;
  createdBmrIds: ReadonlySet<string>;
  createdIdempotencyKeys: ReadonlySet<string>;
  createdAuditTitles?: ReadonlySet<string>;
  auditCustomerPhone: string | null;
  createdCustomerAuditTokens: ReadonlySet<string>;
}): Promise<{
  deletedBmrCount: number;
  attemptedBmrCount: number;
  deletedCustomerCount: number;
  cleanupFailed: boolean;
}> {
  const expectedWebsiteId = String(params.websiteId || '').trim();
  const expectedStoreId = String(params.storeId || '').trim();
  const expectedRunId = String(params.runId || '').trim();
  const bearerToken = String(params.bearerToken || '').trim();
  let cleanupFailed = false;
  let deletedBmrCount = 0;
  let deletedCustomerCount = 0;

  if (!bearerToken || !CUSTOMER_UUID_RE.test(expectedWebsiteId) || !CUSTOMER_UUID_RE.test(expectedStoreId) || !expectedRunId) {
    console.error('[CLEANUP_ERROR] Audit cleanup aborted due to invalid websiteId, storeId, runId, or auth token.');
    return { deletedBmrCount: 0, attemptedBmrCount: 0, deletedCustomerCount: 0, cleanupFailed: true };
  }

  const verifiedBmrIdsToDelete = new Set<string>();
  for (const rawId of params.createdBmrIds) {
    const cleanId = String(rawId || '').trim();
    if (!CUSTOMER_UUID_RE.test(cleanId)) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] Refusing non-UUID BMR id during cleanup: "${cleanId || '(empty)'}"`);
      continue;
    }
    verifiedBmrIdsToDelete.add(cleanId);
  }

  for (const rawIdemKey of params.createdIdempotencyKeys) {
    const idemKey = String(rawIdemKey || '').trim();
    if (!idemKey || !idemKey.includes(expectedRunId)) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] Refusing non-run-scoped idempotency key in BMR cleanup: "${idemKey || '(empty)'}"`);
      continue;
    }
    try {
      const lookup = await restFetch({
        supabaseUrl: params.supabaseUrl,
        anonKey: params.anonKey,
        bearerToken,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(expectedWebsiteId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}&idempotency_key=eq.${encodeURIComponent(idemKey)}&select=id,website_id,store_id,idempotency_key,title,created_at`,
      });
      if (lookup.status !== 200 || !Array.isArray(lookup.json)) {
        cleanupFailed = true;
        console.error(`[CLEANUP_ERROR] BMR idempotency lookup failed for ${idemKey}: HTTP ${lookup.status}`);
        continue;
      }
      if (lookup.json.length === 0) {
        continue;
      }
      if (lookup.json.length > 1) {
        cleanupFailed = true;
        console.error(`[CLEANUP_ERROR] Ambiguous BMR rows (${lookup.json.length}) for idempotency key ${idemKey}; refusing unsafe delete.`);
        continue;
      }
      const row = lookup.json[0];
      const rowId = typeof row?.id === 'string' ? row.id.trim() : '';
      const rowWebsiteId = typeof row?.website_id === 'string' ? row.website_id.trim() : '';
      const rowStoreId = typeof row?.store_id === 'string' ? row.store_id.trim() : '';
      const rowIdemKey = typeof row?.idempotency_key === 'string' ? row.idempotency_key.trim() : '';
      const rawCreatedAt = typeof row?.created_at === 'string' ? row.created_at.trim() : '';
      const rowCreatedMs = rawCreatedAt ? Date.parse(rawCreatedAt) : NaN;
      if (
        !CUSTOMER_UUID_RE.test(rowId) ||
        rowWebsiteId !== expectedWebsiteId ||
        rowStoreId !== expectedStoreId ||
        rowIdemKey !== idemKey ||
        !rawCreatedAt ||
        !Number.isFinite(rowCreatedMs) ||
        rowCreatedMs < params.runStartMs
      ) {
        cleanupFailed = true;
        console.error(`[CLEANUP_ERROR] BMR row resolved by ${idemKey} failed strict ownership/timestamp verification; refusing unsafe delete.`);
        continue;
      }
      verifiedBmrIdsToDelete.add(rowId);
    } catch (err: any) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] BMR idempotency lookup threw for ${idemKey}: ${err?.message || String(err)}`);
    }
  }

  for (const rawTitle of params.createdAuditTitles || []) {
    const exactTitle = String(rawTitle || '').trim();
    if (!exactTitle || !exactTitle.includes(expectedRunId)) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] Refusing non-run-scoped title in BMR cleanup: "${exactTitle || '(empty)'}"`);
      continue;
    }
    try {
      const lookup = await restFetch({
        supabaseUrl: params.supabaseUrl,
        anonKey: params.anonKey,
        bearerToken,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(expectedWebsiteId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}&title=eq.${encodeURIComponent(exactTitle)}&select=id,website_id,store_id,title,payload,created_at`,
      });
      if (lookup.status !== 200 || !Array.isArray(lookup.json)) {
        cleanupFailed = true;
        console.error(`[CLEANUP_ERROR] BMR title lookup failed for ${exactTitle}: HTTP ${lookup.status}`);
        continue;
      }
      if (lookup.json.length === 0) {
        continue;
      }
      if (lookup.json.length > 1) {
        cleanupFailed = true;
        console.error(`[CLEANUP_ERROR] Ambiguous BMR rows (${lookup.json.length}) for title ${exactTitle}; refusing unsafe delete.`);
        continue;
      }
      const row = lookup.json[0];
      const rowId = typeof row?.id === 'string' ? row.id.trim() : '';
      const rowWebsiteId = typeof row?.website_id === 'string' ? row.website_id.trim() : '';
      const rowStoreId = typeof row?.store_id === 'string' ? row.store_id.trim() : '';
      const rowTitle = typeof row?.title === 'string' ? row.title.trim() : '';
      const topAuditRunId = typeof row?.payload?.auditRunId === 'string' ? row.payload.auditRunId.trim() : '';
      const fieldsAuditRunId = typeof row?.payload?.fields?.auditRunId === 'string' ? row.payload.fields.auditRunId.trim() : '';
      const rowPayloadRunId = topAuditRunId || fieldsAuditRunId;
      const rawCreatedAt = typeof row?.created_at === 'string' ? row.created_at.trim() : '';
      const rowCreatedMs = rawCreatedAt ? Date.parse(rawCreatedAt) : NaN;
      if (
        !CUSTOMER_UUID_RE.test(rowId) ||
        rowWebsiteId !== expectedWebsiteId ||
        rowStoreId !== expectedStoreId ||
        rowTitle !== exactTitle ||
        rowPayloadRunId !== expectedRunId ||
        !rawCreatedAt ||
        !Number.isFinite(rowCreatedMs) ||
        rowCreatedMs < params.runStartMs
      ) {
        cleanupFailed = true;
        console.error(`[CLEANUP_ERROR] BMR row resolved by title ${exactTitle} failed strict ownership/timestamp verification; refusing unsafe delete.`);
        continue;
      }
      verifiedBmrIdsToDelete.add(rowId);
    } catch (err: any) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] BMR title lookup threw for ${exactTitle}: ${err?.message || String(err)}`);
    }
  }

  for (const id of verifiedBmrIdsToDelete) {
    try {
      const del = await restFetch({
        supabaseUrl: params.supabaseUrl,
        anonKey: params.anonKey,
        bearerToken,
        method: 'DELETE',
        prefer: 'return=representation',
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(id)}&website_id=eq.${encodeURIComponent(expectedWebsiteId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}`,
      });
      const delRow = Array.isArray(del.json) && del.json.length === 1 ? del.json[0] : null;
      const delId = typeof delRow?.id === 'string' ? delRow.id.trim() : '';
      const delWebsiteId = typeof delRow?.website_id === 'string' ? delRow.website_id.trim() : '';
      const delStoreId = typeof delRow?.store_id === 'string' ? delRow.store_id.trim() : '';
      if (del.status === 200 && delRow !== null && delId === id && delWebsiteId === expectedWebsiteId && delStoreId === expectedStoreId) {
        deletedBmrCount += 1;
      } else {
        cleanupFailed = true;
        console.error(`[CLEANUP_ERROR] Failed verified DELETE for BMR row ${id} (HTTP ${del.status})`);
      }
    } catch (err: any) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] Verified DELETE threw for BMR row ${id}: ${err?.message || String(err)}`);
    }
  }

  if (verifiedBmrIdsToDelete.size > 0) {
    try {
      const idList = Array.from(verifiedBmrIdsToDelete).map((v) => encodeURIComponent(v)).join(',');
      const residualCheck = await restFetch({
        supabaseUrl: params.supabaseUrl,
        anonKey: params.anonKey,
        bearerToken,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(expectedWebsiteId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}&id=in.(${idList})&select=id`,
      });
      if (residualCheck.status !== 200 || !Array.isArray(residualCheck.json) || residualCheck.json.length > 0) {
        cleanupFailed = true;
        console.error(
          `[CLEANUP_ERROR] Residual audit BMR rows remain after cleanup (count=${Array.isArray(residualCheck.json) ? residualCheck.json.length : 'unknown'})`
        );
      }
    } catch (err: any) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] Residual BMR check threw: ${err?.message || String(err)}`);
    }
  }
  console.log(`Deleted ${deletedBmrCount}/${verifiedBmrIdsToDelete.size} audit-created business_module_records rows.`);

  // Independent Customer Cleanup: lookup row, prove exact audit run identity, delete strictly by exact UUID (id) and store_id
  if (params.auditCustomerPhone) {
    try {
      const custCleanup = await cleanupVerifiedAuditCustomer({
        supabaseUrl: params.supabaseUrl,
        anonKey: params.anonKey,
        bearerToken,
        storeId: expectedStoreId,
        auditCustomerPhone: params.auditCustomerPhone,
        createdCustomerAuditTokens: params.createdCustomerAuditTokens,
        runStartMs: params.runStartMs,
      });
      deletedCustomerCount = custCleanup.deletedCount;
      if (custCleanup.cleanupFailed) {
        cleanupFailed = true;
      }
    } catch (err: any) {
      cleanupFailed = true;
      console.error(`[CLEANUP_ERROR] Customer cleanup threw: ${err?.message || String(err)}`);
    }
  }

  return {
    deletedBmrCount,
    attemptedBmrCount: verifiedBmrIdsToDelete.size,
    deletedCustomerCount,
    cleanupFailed,
  };
}

function validateStagingSupabaseUrlVar(rawVal: string, varName: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawVal);
  } catch {
    throw new Error(`SAFETY HALT: ${varName} is not a valid URL. Aborting before any network request.`);
  }
  const parsedHost = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== 'https:' ||
    parsedHost !== AUTHORIZED_STAGING_HOST ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.pathname !== '/'
  ) {
    throw new Error(
      `SAFETY HALT: Refusing to execute. ${varName} host "${parsed.hostname}" does not match exact Staging URL "https://${AUTHORIZED_STAGING_HOST}".`
    );
  }
  return parsed;
}

function validateStagingAnonKeyVar(rawKey: string, varName: string): 'jwt_claims' | 'opaque_publishable' {
  if (rawKey.startsWith('sb_secret_')) {
    throw new Error(`SAFETY HALT: Privileged secret key detected in ${varName}.`);
  }
  if (rawKey.includes(FORBIDDEN_PRODUCTION_REF)) {
    throw new Error(`SAFETY HALT: Production project reference detected in ${varName}.`);
  }
  const jwtParts = rawKey.split('.');
  if (jwtParts.length === 3) {
    const b64Re = /^[A-Za-z0-9_-]+$/;
    if (!jwtParts.every((p) => b64Re.test(p))) {
      throw new Error(`SAFETY HALT: ${varName} JWT payload could not be decoded.`);
    }
    let claims: Record<string, any>;
    try {
      claims = JSON.parse(Buffer.from(jwtParts[1], 'base64url').toString('utf8'));
    } catch {
      throw new Error(`SAFETY HALT: ${varName} JWT payload could not be decoded.`);
    }
    if (!claims || typeof claims !== 'object' || Array.isArray(claims)) {
      throw new Error(`SAFETY HALT: ${varName} JWT payload could not be decoded.`);
    }
    const ref = typeof claims.ref === 'string' ? claims.ref.trim().toLowerCase() : '';
    const role = typeof claims.role === 'string' ? claims.role.trim() : '';
    if (ref !== AUTHORIZED_STAGING_REF || role !== 'anon') {
      throw new Error(
        `SAFETY HALT: ${varName} JWT claims (ref=${ref || 'missing'}, role=${role || 'missing'}) do not match Staging anon target.`
      );
    }
    return 'jwt_claims';
  }
  if (!rawKey.startsWith('sb_publishable_') || rawKey.length < 20) {
    throw new Error(`SAFETY HALT: ${varName} is not a valid anon JWT or sb_publishable_ key.`);
  }
  // LIMITATION: Opaque sb_publishable_* tokens carry no project ref claim and cannot be bound to
  // umiheyukaddfaupsyooh offline; actual project validation occurs at the Staging HTTPS boundary.
  return 'opaque_publishable';
}

function normalizeAndValidateUpstashHostname(rawHost: string, label: string): string {
  const host = String(rawHost || '').trim().toLowerCase();
  if (!host) {
    throw new Error(`SAFETY HALT: ${label} hostname cannot be empty.`);
  }
  if (isIpLiteralOrLoopbackHost(host)) {
    throw new Error(`SAFETY HALT: ${label} cannot target localhost or an IP literal.`);
  }
  if (
    host.includes('*') ||
    host.includes('/') ||
    host.includes(':') ||
    /\s/.test(host) ||
    host.startsWith('.') ||
    host.endsWith('.') ||
    host.startsWith('xn--') ||
    host.includes('.xn--') ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host) ||
    !host.endsWith('.upstash.io') ||
    host.split('.').length < 3
  ) {
    throw new Error(`SAFETY HALT: ${label} hostname "${host}" is not a valid exact *.upstash.io hostname.`);
  }
  return host;
}

function validateUpstashUrlVar(rawVal: string, varName: string): URL {
  if (rawVal.includes(FORBIDDEN_PRODUCTION_REF)) {
    throw new Error(`SAFETY HALT: Production project reference detected in ${varName}. Aborting before any network request.`);
  }
  if (/\s/.test(rawVal) || rawVal.includes('?') || rawVal.includes('#')) {
    throw new Error(
      `SAFETY HALT: ${varName} must be a clean HTTPS origin without whitespace, query, or fragment.`
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(rawVal);
  } catch {
    throw new Error(`SAFETY HALT: ${varName} is not a valid URL. Aborting before any network request.`);
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.pathname !== '/'
  ) {
    throw new Error(
      `SAFETY HALT: ${varName} must be a clean HTTPS origin without credentials, port, path, query, or fragment.`
    );
  }
  normalizeAndValidateUpstashHostname(parsed.hostname, varName);
  return parsed;
}

export function validateStagingUpstashTarget(
  authorizedHosts: ReadonlySet<string> = AUTHORIZED_STAGING_UPSTASH_HOSTS
): {
  configured: boolean;
  verifiedStaging: boolean;
  upstashUrl?: string;
  reason: string;
} {
  const upstashUrlRaw = String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const stagingUpstashUrlRaw = String(process.env.STAGING_UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const upstashToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  const upstashEnv = String(process.env.STAGING_UPSTASH_REDIS_ENV || '').trim();
  const allowedHostRaw = String(process.env.STAGING_UPSTASH_REDIS_ALLOWED_HOST || '').trim().toLowerCase();

  if (upstashEnv && upstashEnv !== 'staging') {
    throw new Error(
      `SAFETY HALT: STAGING_UPSTASH_REDIS_ENV="${upstashEnv}" must equal "staging" when configured. Aborting before any network request.`
    );
  }

  let parsedPrimary: URL | null = null;
  if (upstashUrlRaw) {
    parsedPrimary = validateUpstashUrlVar(upstashUrlRaw, 'UPSTASH_REDIS_REST_URL');
  }
  if (stagingUpstashUrlRaw) {
    const parsedStaging = validateUpstashUrlVar(stagingUpstashUrlRaw, 'STAGING_UPSTASH_REDIS_REST_URL');
    if (parsedPrimary && parsedStaging.origin !== parsedPrimary.origin) {
      throw new Error(
        'SAFETY HALT: STAGING_UPSTASH_REDIS_REST_URL conflicts with UPSTASH_REDIS_REST_URL. Aborting before any network request.'
      );
    }
  }

  if (allowedHostRaw) {
    const validatedOperatorHost = normalizeAndValidateUpstashHostname(
      allowedHostRaw,
      'STAGING_UPSTASH_REDIS_ALLOWED_HOST'
    );
    if (parsedPrimary && parsedPrimary.hostname.toLowerCase() !== validatedOperatorHost) {
      throw new Error(
        `SAFETY HALT: UPSTASH_REDIS_REST_URL host "${parsedPrimary.hostname}" does not match STAGING_UPSTASH_REDIS_ALLOWED_HOST "${validatedOperatorHost}".`
      );
    }
  }

  const normalizedAuthorizedHosts = new Set<string>();
  for (const rawAuthorizedHost of authorizedHosts) {
    normalizedAuthorizedHosts.add(
      normalizeAndValidateUpstashHostname(rawAuthorizedHost, 'AUTHORIZED_STAGING_UPSTASH_HOSTS')
    );
  }

  if (!upstashUrlRaw && !upstashToken && !stagingUpstashUrlRaw) {
    return {
      configured: false,
      verifiedStaging: false,
      reason: 'Distributed Upstash Redis env vars are not configured.',
    };
  }

  if (!parsedPrimary || !upstashToken) {
    return {
      configured: true,
      verifiedStaging: false,
      reason: 'Both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required for Check 11.',
    };
  }

  // Operator-supplied env vars never authorize a Redis hostname: require exact repository allowlist membership.
  if (normalizedAuthorizedHosts.size === 0) {
    return {
      configured: true,
      verifiedStaging: false,
      reason:
        'Repository AUTHORIZED_STAGING_UPSTASH_HOSTS allowlist is empty; refusing unverified Redis requests.',
    };
  }

  const primaryHost = parsedPrimary.hostname.toLowerCase();
  if (!normalizedAuthorizedHosts.has(primaryHost)) {
    return {
      configured: true,
      verifiedStaging: false,
      reason: `Upstash Redis host "${primaryHost}" is not in repository AUTHORIZED_STAGING_UPSTASH_HOSTS allowlist; refusing unverified Redis requests.`,
    };
  }

  return {
    configured: true,
    verifiedStaging: true,
    upstashUrl: parsedPrimary.origin,
    reason: `Verified repository-authorized Staging Upstash Redis host (${primaryHost}).`,
  };
}

export function assertStagingTargetBeforeNetwork(): {
  supabaseUrl: string;
  anonKey: string;
  anonKeyProjectVerifiedOffline: boolean;
  appBaseUrl?: string;
  serviceRoleKey?: string;
  upstash: {
    configured: boolean;
    verifiedStaging: boolean;
    upstashUrl?: string;
    reason: string;
  };
} {
  const supabaseUrlRaw = String(process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = String(process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const supabaseEnv = String(process.env.VITE_SUPABASE_ENV || '').trim();
  const serverSupabaseEnv = String(process.env.SUPABASE_ENV || '').trim();
  const vercelEnv = String(process.env.VERCEL_ENV || '').trim().toLowerCase();
  const appBaseUrlRaw = String(process.env.STAGING_APP_BASE_URL || '').trim().replace(/\/+$/, '');
  const allowedAppHostsRaw = String(process.env.STAGING_ALLOWED_APP_HOSTS || '').trim();
  const rawServiceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (supabaseEnv !== 'staging') {
    throw new Error(
      `SAFETY HALT: VITE_SUPABASE_ENV="${supabaseEnv || '(missing)'}" must explicitly equal "staging" when running Staging verification. Aborting before any network request.`
    );
  }
  if (serverSupabaseEnv && serverSupabaseEnv !== 'staging') {
    throw new Error(
      `SAFETY HALT: SUPABASE_ENV="${serverSupabaseEnv}" must equal "staging" when configured. Aborting before any network request.`
    );
  }
  if (vercelEnv === 'production') {
    throw new Error(
      'SAFETY HALT: VERCEL_ENV="production" is forbidden during Staging verification. Aborting before any network request.'
    );
  }

  // Handler URL precedence: VITE_SUPABASE_URL || SUPABASE_URL || NEXT_PUBLIC_SUPABASE_URL.
  // Require every configured URL env var to resolve to the exact Staging Supabase origin.
  if (!supabaseUrlRaw) {
    throw new Error('SAFETY HALT: VITE_SUPABASE_URL is missing. Aborting before any network request.');
  }
  const parsed = validateStagingSupabaseUrlVar(supabaseUrlRaw, 'VITE_SUPABASE_URL');

  for (const extraUrlVar of ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'] as const) {
    const val = String(process.env[extraUrlVar] || '').trim().replace(/\/+$/, '');
    if (val) {
      validateStagingSupabaseUrlVar(val, extraUrlVar);
    }
  }

  // Handler public key precedence across imported routes:
  // - api/business-workspace.ts, api/merchant-payment-settings.ts, api/ai-business-config.ts:
  //     VITE_SUPABASE_ANON_KEY || VITE_SUPABASE_PUBLISHABLE_KEY || SUPABASE_ANON_KEY || SUPABASE_PUBLISHABLE_KEY || NEXT_PUBLIC_SUPABASE_ANON_KEY
  // - api/resolve-tenant.ts: also checks NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  // - api/public-business-action.ts: uses SUPABASE_SERVICE_ROLE_KEY only
  // Enforce valid Staging constraints AND identical key value across all configured public key variables.
  if (!anonKey) {
    throw new Error('SAFETY HALT: VITE_SUPABASE_ANON_KEY is missing. Aborting before any network request.');
  }
  const primaryKeyKind = validateStagingAnonKeyVar(anonKey, 'VITE_SUPABASE_ANON_KEY');
  const anonKeyProjectVerifiedOffline = primaryKeyKind === 'jwt_claims';

  for (const extraAnonVar of [
    'VITE_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_ANON_KEY',
    'SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  ] as const) {
    const val = String(process.env[extraAnonVar] || '').trim();
    if (val) {
      validateStagingAnonKeyVar(val, extraAnonVar);
      if (val !== anonKey) {
        throw new Error(
          `SAFETY HALT: ${extraAnonVar} conflicts with VITE_SUPABASE_ANON_KEY. All configured Supabase public keys must match identically.`
        );
      }
    }
  }

  const upstash = validateStagingUpstashTarget();

  let appBaseUrl: string | undefined;
  if (appBaseUrlRaw) {
    let appUrl: URL;
    try {
      appUrl = new URL(appBaseUrlRaw);
    } catch {
      throw new Error('SAFETY HALT: STAGING_APP_BASE_URL is not a valid URL. Aborting before any network request.');
    }

    const appHost = appUrl.hostname.toLowerCase();
    if (
      appUrl.protocol !== 'https:' ||
      appUrl.username !== '' ||
      appUrl.password !== '' ||
      appUrl.port !== '' ||
      appUrl.search !== '' ||
      appUrl.hash !== '' ||
      appUrl.pathname !== '/'
    ) {
      throw new Error(
        'SAFETY HALT: STAGING_APP_BASE_URL must be an HTTPS origin without credentials, port, path, query, or fragment.'
      );
    }

    if (isIpLiteralOrLoopbackHost(appHost)) {
      throw new Error(
        `SAFETY HALT: STAGING_APP_BASE_URL host "${appHost}" cannot be localhost or an IP literal.`
      );
    }

    if (
      FORBIDDEN_PRODUCTION_HOSTS.has(appHost) ||
      appHost.endsWith('.supabase.co') ||
      !APPROVED_STAGING_APP_HOSTS.has(appHost)
    ) {
      throw new Error(
        `SAFETY HALT: STAGING_APP_BASE_URL "${appHost}" is not in the approved Staging app hostname policy. Aborting before any network request.`
      );
    }

    if (!allowedAppHostsRaw) {
      throw new Error(
        'SAFETY HALT: STAGING_ALLOWED_APP_HOSTS is required when STAGING_APP_BASE_URL is set. Aborting before any network request.'
      );
    }

    const allowlist = new Set<string>();
    for (const rawEntry of allowedAppHostsRaw.split(',')) {
      const entry = rawEntry.trim().toLowerCase();
      if (!entry) continue;
      if (
        entry.includes('*') ||
        entry.includes('/') ||
        entry.includes(':') ||
        /\s/.test(entry) ||
        isIpLiteralOrLoopbackHost(entry) ||
        FORBIDDEN_PRODUCTION_HOSTS.has(entry) ||
        entry.endsWith('.supabase.co') ||
        !APPROVED_STAGING_APP_HOSTS.has(entry)
      ) {
        throw new Error(
          `SAFETY HALT: Invalid or unapproved hostname in STAGING_ALLOWED_APP_HOSTS: "${entry}".`
        );
      }
      allowlist.add(entry);
    }

    if (allowlist.size === 0 || !allowlist.has(appHost)) {
      throw new Error(
        `SAFETY HALT: STAGING_APP_BASE_URL host "${appHost}" is not in STAGING_ALLOWED_APP_HOSTS allowlist. Aborting before any network request.`
      );
    }
    appBaseUrl = appUrl.origin;
  }

  let validatedServiceRoleKey: string | undefined;
  if (appBaseUrl) {
    // Remote app mode must never use local privileged credentials; only guard against explicit Production ref contamination in local env.
    if (rawServiceRoleKey.includes(FORBIDDEN_PRODUCTION_REF)) {
      throw new Error(
        'SAFETY HALT: Production project reference detected in SUPABASE_SERVICE_ROLE_KEY during Staging verification.'
      );
    }
    const remoteJwtParts = !rawServiceRoleKey.startsWith('sb_secret_') && !rawServiceRoleKey.startsWith('sb_publishable_')
      ? rawServiceRoleKey.split('.')
      : [];
    if (remoteJwtParts.length === 3 && /^[A-Za-z0-9_-]+$/.test(remoteJwtParts[1])) {
      try {
        const claims = JSON.parse(Buffer.from(remoteJwtParts[1], 'base64url').toString('utf8'));
        const ref = typeof claims?.ref === 'string' ? claims.ref.trim().toLowerCase() : '';
        if (ref && ref !== AUTHORIZED_STAGING_REF) {
          throw new Error(
            `SAFETY HALT: SUPABASE_SERVICE_ROLE_KEY JWT ref="${ref}" does not match Staging target.`
          );
        }
      } catch (err: any) {
        if (err instanceof Error && err.message.startsWith('SAFETY HALT:')) {
          throw err;
        }
      }
    }
    validatedServiceRoleKey = undefined;
  } else if (rawServiceRoleKey) {
    if (rawServiceRoleKey.startsWith('sb_publishable_')) {
      throw new Error(
        'SAFETY HALT: Publishable/anon key cannot be supplied as SUPABASE_SERVICE_ROLE_KEY. Aborting before any network request.'
      );
    }
    if (rawServiceRoleKey.includes(FORBIDDEN_PRODUCTION_REF)) {
      throw new Error(
        'SAFETY HALT: Production project reference detected in SUPABASE_SERVICE_ROLE_KEY. Aborting before any network request.'
      );
    }
    if (rawServiceRoleKey.startsWith('sb_secret_')) {
      throw new Error(
        'SAFETY HALT: Opaque privileged key in SUPABASE_SERVICE_ROLE_KEY cannot be independently verified against Staging project umiheyukaddfaupsyooh in local handler mode. Use an explicitly verified Staging remote application via STAGING_APP_BASE_URL or a legacy Staging service_role JWT.'
      );
    }
    const serviceJwtParts = rawServiceRoleKey.split('.');
    if (serviceJwtParts.length !== 3) {
      throw new Error(
        'SAFETY HALT: Non-JWT opaque key in SUPABASE_SERVICE_ROLE_KEY cannot be independently verified against Staging project umiheyukaddfaupsyooh in local handler mode. Use an explicitly verified Staging remote application via STAGING_APP_BASE_URL.'
      );
    }
    const b64Re = /^[A-Za-z0-9_-]+$/;
    if (!serviceJwtParts.every((p) => b64Re.test(p))) {
      throw new Error(
        'SAFETY HALT: SUPABASE_SERVICE_ROLE_KEY JWT format is malformed. Aborting before any network request.'
      );
    }
    let claims: Record<string, any>;
    try {
      claims = JSON.parse(Buffer.from(serviceJwtParts[1], 'base64url').toString('utf8'));
    } catch {
      throw new Error(
        'SAFETY HALT: SUPABASE_SERVICE_ROLE_KEY JWT payload could not be decoded. Aborting before any network request.'
      );
    }
    if (!claims || typeof claims !== 'object' || Array.isArray(claims)) {
      throw new Error(
        'SAFETY HALT: SUPABASE_SERVICE_ROLE_KEY JWT payload could not be decoded. Aborting before any network request.'
      );
    }
    const ref = typeof claims.ref === 'string' ? claims.ref.trim().toLowerCase() : '';
    const role = typeof claims.role === 'string' ? claims.role.trim() : '';
    if (role !== 'service_role') {
      throw new Error(
        `SAFETY HALT: SUPABASE_SERVICE_ROLE_KEY JWT role "${role || 'missing'}" is not "service_role". Aborting before any network request.`
      );
    }
    if (ref !== AUTHORIZED_STAGING_REF) {
      throw new Error(
        `SAFETY HALT: SUPABASE_SERVICE_ROLE_KEY JWT ref "${ref || 'missing'}" does not match Staging project ${AUTHORIZED_STAGING_REF}. Aborting before any network request.`
      );
    }
    validatedServiceRoleKey = rawServiceRoleKey;
  }

  return {
    supabaseUrl: parsed.origin,
    anonKey,
    anonKeyProjectVerifiedOffline,
    appBaseUrl,
    serviceRoleKey: validatedServiceRoleKey,
    upstash,
  };
}

export function applyUpstashEnvIsolation(upstashVerifiedStaging: boolean): { restore: () => void } {
  const savedUpstashEnv = {
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  };
  if (!upstashVerifiedStaging) {
    // Strip unverified Upstash credentials before any local handler runs (Checks 7-10) so no handler can hit unverified Redis.
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
  let restored = false;
  return {
    restore: () => {
      if (restored) return;
      restored = true;
      if (savedUpstashEnv.UPSTASH_REDIS_REST_URL === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = savedUpstashEnv.UPSTASH_REDIS_REST_URL;
      if (savedUpstashEnv.UPSTASH_REDIS_REST_TOKEN === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = savedUpstashEnv.UPSTASH_REDIS_REST_TOKEN;
    },
  };
}

export async function executeCheck11UpstashProbe(params: {
  upstash: { verifiedStaging: boolean; reason: string };
  appBaseUrl?: string;
  siteSubdomain: string;
  results: CheckResult[];
  recordCheck: (name: string, fn: () => Promise<void>) => Promise<void>;
}): Promise<void> {
  if (!params.upstash.verifiedStaging) {
    params.results.push({
      name: '11. Distributed Upstash Redis rate limiting on /api/public-business-action',
      status: 'UNCONFIGURED_OPTIONAL',
      detail: `${params.upstash.reason} Check 11 skipped safely without issuing unverified Redis requests.`,
    });
    console.log(`[UNCONFIGURED_OPTIONAL] 11. ${params.upstash.reason}`);
    return;
  }

  await params.recordCheck('11. Distributed Upstash Redis rate limiting returns 429 on burst from isolated test IP', async () => {
    // Uses invalid recordType after checkRateLimit so rate limit triggers 429 without touching DB rows
    let saw429 = false;
    for (let i = 1; i <= 25; i += 1) {
      const burstRes = await callApiRoute({
        appBaseUrl: params.appBaseUrl,
        localHandler: publicBusinessActionHandler,
        method: 'POST',
        path: '/api/public-business-action',
        ip: '198.51.100.250',
        body: { subdomain: params.siteSubdomain, recordType: 'rate_limit_probe' },
      });
      if (burstRes.statusCode === 503) {
        throw new Error(`Distributed rate limiter returned 503 RATE_LIMITER_UNAVAILABLE: ${burstRes.rawText}`);
      }
      if (burstRes.statusCode === 429) {
        const retryAfter = Number(burstRes.headers['retry-after'] || 0);
        assert.ok(Number.isInteger(retryAfter) && retryAfter > 0, '429 response must include positive integer Retry-After header');
        assert.equal(burstRes.body?.code, 'RATE_LIMITED', '429 response must return code=RATE_LIMITED');
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, 'Expected HTTP 429 RATE_LIMITED within 25 requests from 198.51.100.250');
  });
}

export async function runLiveStagingSuite(): Promise<void> {
  // ---------------------------------------------------------------------------
  // STRICT HOST GUARD BEFORE ANY NETWORK REQUEST
  // ---------------------------------------------------------------------------
  const target = assertStagingTargetBeforeNetwork();
  const upstashEnvIsolation = applyUpstashEnvIsolation(target.upstash.verifiedStaging);

  const runStartMs = Date.now();
  const runId = `audit_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const auditPrefix = `[GOAMAAS_AUDIT:${runId}]`;
  const hotelDates = buildDynamicHotelStayDates(runStartMs, 7, 2);
  const results: CheckResult[] = [];
  const createdBmrIds = new Set<string>();
  const createdIdempotencyKeys = new Set<string>();
  const createdAuditTitles = new Set<string>();
  const createdCustomerAuditTokens = new Set<string>([auditPrefix]);
  let auditCustomerPhone: string | null = null;
  let fatalPrerequisiteError = false;
  let fatalRuntimeError = false;
  let cleanupFailed = false;
  const sessions: {
    owner: { accessToken: string; userId: string } | null;
    manager: { accessToken: string; userId: string } | null;
    staff: { accessToken: string; userId: string } | null;
    inactive: { accessToken: string; userId: string } | null;
    otherOwner: { accessToken: string; userId: string } | null;
  } = {
    owner: null,
    manager: null,
    staff: null,
    inactive: null,
    otherOwner: null,
  };
  let websiteId = '';
  let storeId = '';
  let rlsCheckRecId = '';
  let rlsCheckIdemKey = '';

  async function recordCheck(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      results.push({ name, status: 'PASS' });
      console.log(`[PASS] ${name}`);
    } catch (err: any) {
      if (err instanceof PrerequisiteError) {
        results.push({ name, status: 'PREREQ_MISSING', detail: err.message });
        console.error(`[PREREQ_MISSING] ${name}\n       ${err.message}`);
      } else {
        results.push({ name, status: 'FAIL', detail: err?.message || String(err) });
        console.error(`[FAIL] ${name}\n       ${err?.message || String(err)}`);
      }
    }
  }

  console.log('=== GOAMAAS LIVE STAGING MULTI-BUSINESS SECURITY & INTEGRATION HARNESS ===');
  console.log(`Target Host : ${AUTHORIZED_STAGING_HOST}`);
  console.log(
    `Anon Key    : ${
      target.anonKeyProjectVerifiedOffline
        ? 'Staging JWT claims verified offline'
        : 'Opaque sb_publishable_ format (project identity verified only at Staging HTTPS boundary)'
    }`
  );
  console.log(`API Mode    : ${target.appBaseUrl ? `Remote HTTP (${target.appBaseUrl})` : 'Local TS API handlers -> Live Staging Supabase'}`);
  console.log(`Run ID      : ${runId}\n`);

  try {
    // -------------------------------------------------------------------------
    // 1. PREREQUISITE CREDENTIALS & AUTHENTICATION (Real Supabase Auth JWTs)
    // -------------------------------------------------------------------------
    let otherWebsiteId = '';
    let otherStoreId = '';
    let siteSubdomain = '';
    let siteBw: Record<string, any> = {};

    await recordCheck('1. Authenticate 5 dedicated isolated Staging test accounts via Supabase Auth', async () => {
      websiteId = getRequiredEnv('STAGING_TEST_WEBSITE_ID');
      storeId = getRequiredEnv('STAGING_TEST_STORE_ID');
      otherWebsiteId = getRequiredEnv('STAGING_TEST_OTHER_WEBSITE_ID');
      otherStoreId = getRequiredEnv('STAGING_TEST_OTHER_STORE_ID');

      const ownerCreds = { email: getRequiredEnv('STAGING_TEST_OWNER_EMAIL'), password: getRequiredEnv('STAGING_TEST_OWNER_PASSWORD') };
      const mgrCreds = { email: getRequiredEnv('STAGING_TEST_MANAGER_EMAIL'), password: getRequiredEnv('STAGING_TEST_MANAGER_PASSWORD') };
      const staffCreds = { email: getRequiredEnv('STAGING_TEST_STAFF_EMAIL'), password: getRequiredEnv('STAGING_TEST_STAFF_PASSWORD') };
      const inactCreds = { email: getRequiredEnv('STAGING_TEST_INACTIVE_EMAIL'), password: getRequiredEnv('STAGING_TEST_INACTIVE_PASSWORD') };
      const otherCreds = { email: getRequiredEnv('STAGING_TEST_OTHER_OWNER_EMAIL'), password: getRequiredEnv('STAGING_TEST_OTHER_OWNER_PASSWORD') };

      assert.notEqual(websiteId, otherWebsiteId, 'Primary and cross-tenant Staging website IDs must be distinct');
      assert.notEqual(storeId, otherStoreId, 'Primary and cross-tenant Staging store IDs must be distinct');

      sessions.owner = await signInStagingUser({ supabaseUrl: target.supabaseUrl, anonKey: target.anonKey, ...ownerCreds, roleLabel: 'Owner A' });
      sessions.manager = await signInStagingUser({ supabaseUrl: target.supabaseUrl, anonKey: target.anonKey, ...mgrCreds, roleLabel: 'Manager A' });
      sessions.staff = await signInStagingUser({ supabaseUrl: target.supabaseUrl, anonKey: target.anonKey, ...staffCreds, roleLabel: 'Staff A' });
      sessions.inactive = await signInStagingUser({ supabaseUrl: target.supabaseUrl, anonKey: target.anonKey, ...inactCreds, roleLabel: 'Inactive Member A' });
      sessions.otherOwner = await signInStagingUser({ supabaseUrl: target.supabaseUrl, anonKey: target.anonKey, ...otherCreds, roleLabel: 'Cross-Tenant Owner B' });

      const uniqueIds = new Set([
        sessions.owner.userId,
        sessions.manager.userId,
        sessions.staff.userId,
        sessions.inactive.userId,
        sessions.otherOwner.userId,
      ]);
      assert.equal(uniqueIds.size, 5, 'All 5 Staging test accounts must have distinct auth user IDs');
    });

    if (!sessions.owner || !sessions.manager || !sessions.staff || !sessions.inactive || !sessions.otherOwner) {
      throw new PrerequisiteError('Cannot proceed without authenticating all 5 isolated Staging test accounts.');
    }
    const ownerSession = sessions.owner;
    const managerSession = sessions.manager;
    const staffSession = sessions.staff;
    const inactiveSession = sessions.inactive;
    const otherOwnerSession = sessions.otherOwner;

    await recordCheck('2. Verify isolated Staging website/store linkage, live storefront status, and unused audit phone', async () => {
      const siteLookup = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        path: `/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(websiteId)}&select=id,user_id,store_id,subdomain,status,payment_status,deployment_status,current_period_end,config&limit=1`,
      });
      if (siteLookup.status !== 200 || !Array.isArray(siteLookup.json) || !siteLookup.json[0]) {
        throw new PrerequisiteError(`Owner A cannot read STAGING_TEST_WEBSITE_ID=${websiteId} (HTTP ${siteLookup.status}).`);
      }
      const siteRow = siteLookup.json[0];
      assert.equal(String(siteRow.store_id), storeId, 'STAGING_TEST_STORE_ID must match subscribed_websites.store_id');
      if (siteRow.status !== 'active' || siteRow.payment_status !== 'paid' || siteRow.deployment_status !== 'live') {
        throw new PrerequisiteError(
          `Staging test website must be active/paid/live for storefront tests (found status=${siteRow.status}, payment=${siteRow.payment_status}, deployment=${siteRow.deployment_status}).`
        );
      }
      siteSubdomain = String(siteRow.subdomain || '').trim().toLowerCase();
      const expectedSubdomain = String(process.env.STAGING_TEST_SUBDOMAIN || '').trim().toLowerCase();
      if (expectedSubdomain && expectedSubdomain !== siteSubdomain) {
        throw new PrerequisiteError(`STAGING_TEST_SUBDOMAIN="${expectedSubdomain}" does not match DB subdomain="${siteSubdomain}".`);
      }
      siteBw = siteRow.config?.businessWorkspace && typeof siteRow.config.businessWorkspace === 'object'
        ? siteRow.config.businessWorkspace
        : {};

      // Verify Owner B's website also belongs to Owner B and NOT Store A
      const otherLookup = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: otherOwnerSession!.accessToken,
        path: `/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(otherWebsiteId)}&select=id,store_id&limit=1`,
      });
      if (otherLookup.status !== 200 || !Array.isArray(otherLookup.json) || !otherLookup.json[0]) {
        throw new PrerequisiteError(`Cross-tenant Owner B cannot read STAGING_TEST_OTHER_WEBSITE_ID=${otherWebsiteId}.`);
      }
      assert.equal(String(otherLookup.json[0].store_id), otherStoreId, 'STAGING_TEST_OTHER_STORE_ID mismatch on Owner B site');

      // Reserve an unused synthetic test phone so CRM lead cleanup never touches any existing customer
      for (let i = 0; i < 5; i += 1) {
        const candidate = generateSafeSyntheticPhone();
        const custCheck = await restFetch({
          supabaseUrl: target.supabaseUrl,
          anonKey: target.anonKey,
          bearerToken: ownerSession!.accessToken,
          path: `/rest/v1/customers?store_id=eq.${encodeURIComponent(storeId)}&phone=eq.${encodeURIComponent(candidate)}&select=id&limit=1`,
        });
        if (custCheck.status === 200 && Array.isArray(custCheck.json) && custCheck.json.length === 0) {
          auditCustomerPhone = candidate;
          break;
        }
      }
      if (!auditCustomerPhone) {
        throw new PrerequisiteError('Unable to allocate an unused synthetic test phone for isolated Staging CRM cleanup.');
      }
    });

    // -------------------------------------------------------------------------
    // 2. DIRECT POSTGREST RLS VERIFICATION
    // -------------------------------------------------------------------------
    await recordCheck('3. Direct PostgREST RLS: anonymous client blocked from SELECT and writes on business_module_records', async () => {
      const anonRead = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: target.anonKey,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&select=id&limit=1`,
      });
      assert.ok(
        anonRead.status === 401 || anonRead.status === 403,
        `Expected 401/403 for anon SELECT on business_module_records, got ${anonRead.status}`
      );

      const anonInsert = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: target.anonKey,
        method: 'POST',
        path: '/rest/v1/business_module_records',
        body: {
          website_id: websiteId,
          store_id: storeId,
          record_type: 'custom_submission',
          title: `${auditPrefix} anon probe`,
        },
      });
      assert.ok(
        anonInsert.status === 401 || anonInsert.status === 403,
        `Expected 401/403 for anon INSERT, got ${anonInsert.status}`
      );
    });

    await recordCheck('4. Direct PostgREST RLS: Owner A & Manager A full CRUD; Staff A SELECT-only', async () => {
      // Owner POST -> GET -> PATCH -> DELETE
      const ownerRlsIdemKey = `audit_${runId}_rls_owner`;
      createdIdempotencyKeys.add(ownerRlsIdemKey);
      const ownerIns = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        method: 'POST',
        prefer: 'return=representation',
        path: '/rest/v1/business_module_records',
        body: {
          website_id: websiteId,
          store_id: storeId,
          record_type: 'appointment',
          title: `${auditPrefix} RLS Owner Record`,
          amount: 500,
          payment_status: 'pending',
          idempotency_key: ownerRlsIdemKey,
          payload: { auditRunId: runId },
        },
      });
      assert.equal(ownerIns.status, 201, `Owner direct RLS INSERT failed: ${ownerIns.status} ${ownerIns.raw}`);
      const ownerRecId = String(ownerIns.json?.[0]?.id || '');
      assert.ok(ownerRecId, 'Owner RLS INSERT must return created id');
      createdBmrIds.add(ownerRecId);

      // Staff SELECT allowed (sees created row)
      const staffSel = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: staffSession!.accessToken,
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(ownerRecId)}&select=id,title`,
      });
      assert.equal(staffSel.status, 200);
      assert.equal(staffSel.json?.length, 1, 'Active staff must be allowed direct RLS SELECT');

      // Staff INSERT / UPDATE / DELETE denied by RLS
      const staffIns = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: staffSession!.accessToken,
        method: 'POST',
        prefer: 'return=representation',
        path: '/rest/v1/business_module_records',
        body: {
          website_id: websiteId,
          store_id: storeId,
          record_type: 'appointment',
          title: `${auditPrefix} Staff RLS Escalation`,
        },
      });
      assert.equal(staffIns.status, 403, `Expected 403 for staff RLS INSERT, got ${staffIns.status}`);

      const staffPatch = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: staffSession!.accessToken,
        method: 'PATCH',
        prefer: 'return=representation',
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(ownerRecId)}`,
        body: { status: 'completed' },
      });
      assert.ok(
        staffPatch.status === 403 || (staffPatch.status === 200 && Array.isArray(staffPatch.json) && staffPatch.json.length === 0),
        `Staff RLS UPDATE must be denied or affect 0 rows (got ${staffPatch.status})`
      );

      const staffDel = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: staffSession!.accessToken,
        method: 'DELETE',
        prefer: 'return=representation',
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(ownerRecId)}&website_id=eq.${encodeURIComponent(websiteId)}&store_id=eq.${encodeURIComponent(storeId)}`,
      });
      assert.ok(
        staffDel.status === 403 || (staffDel.status === 200 && Array.isArray(staffDel.json) && staffDel.json.length === 0),
        `Staff RLS DELETE must be denied or affect 0 rows (got ${staffDel.status})`
      );

      // Re-verify existing record was NOT modified or deleted by Staff attempts
      const verifyAfterStaff = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(ownerRecId)}&select=id,status,title`,
      });
      assert.equal(verifyAfterStaff.status, 200);
      assert.equal(verifyAfterStaff.json?.length, 1, 'Existing row must still exist after Staff DELETE attempt');
      assert.equal(verifyAfterStaff.json?.[0]?.status, 'pending', 'Existing row status must remain unmodified after Staff PATCH attempt');

      // Manager CRUD allowed
      const mgrRlsIdemKey = `audit_${runId}_rls_mgr`;
      createdIdempotencyKeys.add(mgrRlsIdemKey);
      const mgrIns = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: managerSession!.accessToken,
        method: 'POST',
        prefer: 'return=representation',
        path: '/rest/v1/business_module_records',
        body: {
          website_id: websiteId,
          store_id: storeId,
          record_type: 'table_reservation',
          title: `${auditPrefix} RLS Manager Record`,
          idempotency_key: mgrRlsIdemKey,
          payload: { auditRunId: runId },
        },
      });
      assert.equal(mgrIns.status, 201, `Manager direct RLS INSERT failed: ${mgrIns.status} ${mgrIns.raw}`);
      const mgrRecId = String(mgrIns.json?.[0]?.id || '');
      createdBmrIds.add(mgrRecId);

      const mgrPatch = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: managerSession!.accessToken,
        method: 'PATCH',
        prefer: 'return=representation',
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(mgrRecId)}`,
        body: { status: 'confirmed' },
      });
      assert.equal(mgrPatch.status, 200);
      assert.equal(mgrPatch.json?.[0]?.status, 'confirmed');

      const mgrDel = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: managerSession!.accessToken,
        method: 'DELETE',
        prefer: 'return=representation',
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(mgrRecId)}&website_id=eq.${encodeURIComponent(websiteId)}&store_id=eq.${encodeURIComponent(storeId)}`,
      });
      assert.equal(mgrDel.status, 200);
      assert.ok(Array.isArray(mgrDel.json) && mgrDel.json.length === 1, 'Manager RLS DELETE must return exactly 1 row');
      assert.equal(mgrDel.json[0]?.id, mgrRecId);
      assert.equal(mgrDel.json[0]?.website_id, websiteId);
      assert.equal(mgrDel.json[0]?.store_id, storeId);
      createdBmrIds.delete(mgrRecId);
      createdIdempotencyKeys.delete(mgrRlsIdemKey);

      // Owner cleans up ownerRecId after testing cross-tenant & inactive below; keep track for finally if aborted early.
      rlsCheckRecId = ownerRecId;
      rlsCheckIdemKey = ownerRlsIdemKey;
    });

    await recordCheck('5. Direct PostgREST RLS: Inactive member & Cross-Tenant Owner B strictly isolated; FK/CHECK constraints enforced', async () => {
      const targetRecId = rlsCheckRecId;
      assert.ok(targetRecId, 'Requires ownerRecId from Check 4');

      // Inactive member sees 0 rows & cannot write
      const inactSel = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: inactiveSession!.accessToken,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&select=id`,
      });
      assert.equal(inactSel.status, 200);
      assert.equal(inactSel.json?.length, 0, 'Inactive member must see 0 rows via RLS');

      const inactIns = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: inactiveSession!.accessToken,
        method: 'POST',
        path: '/rest/v1/business_module_records',
        body: { website_id: websiteId, store_id: storeId, record_type: 'appointment', title: `${auditPrefix} inactive` },
      });
      assert.equal(inactIns.status, 403, `Inactive member RLS INSERT must fail with 403, got ${inactIns.status}`);

      // Cross-tenant Owner B sees 0 rows & cannot write or mutate Owner A record
      const crossSel = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: otherOwnerSession!.accessToken,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&select=id`,
      });
      assert.equal(crossSel.status, 200);
      assert.equal(crossSel.json?.length, 0, 'Cross-tenant owner must see 0 rows via RLS');

      const crossIns = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: otherOwnerSession!.accessToken,
        method: 'POST',
        path: '/rest/v1/business_module_records',
        body: { website_id: websiteId, store_id: storeId, record_type: 'appointment', title: `${auditPrefix} cross` },
      });
      assert.equal(crossIns.status, 403, `Cross-tenant owner RLS INSERT must fail with 403, got ${crossIns.status}`);

      const crossDel = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: otherOwnerSession!.accessToken,
        method: 'DELETE',
        prefer: 'return=representation',
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(targetRecId)}&website_id=eq.${encodeURIComponent(websiteId)}&store_id=eq.${encodeURIComponent(storeId)}`,
      });
      assert.ok(
        crossDel.status === 403 || (crossDel.status === 200 && Array.isArray(crossDel.json) && crossDel.json.length === 0),
        'Cross-tenant DELETE must affect 0 rows'
      );

      // Re-read targetRecId to confirm Cross-Tenant DELETE did not remove or alter Owner A's row
      const verifyAfterCross = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(targetRecId)}&select=id,status`,
      });
      assert.equal(verifyAfterCross.status, 200);
      assert.equal(verifyAfterCross.json?.length, 1, 'Cross-tenant DELETE attempt must leave Owner A row intact');

      // Website/store mismatch via direct PostgREST (Website A + Store B) -> 403 / 409 / 400
      const mismatchIns = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        method: 'POST',
        path: '/rest/v1/business_module_records',
        body: {
          website_id: websiteId,
          store_id: otherStoreId,
          record_type: 'appointment',
          title: `${auditPrefix} mismatch`,
        },
      });
      assert.ok(
        mismatchIns.status === 400 || mismatchIns.status === 403 || mismatchIns.status === 409,
        `Mismatched website_id/store_id must be rejected, got ${mismatchIns.status}`
      );

      // Direct CHECK constraints: invalid record_type & negative amount
      const badCheckType = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        method: 'POST',
        path: '/rest/v1/business_module_records',
        body: { website_id: websiteId, store_id: storeId, record_type: 'not_allowed', title: `${auditPrefix} bad type` },
      });
      assert.equal(badCheckType.status, 400, `CHECK constraint on record_type must return 400, got ${badCheckType.status}`);

      const badCheckAmt = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        method: 'POST',
        path: '/rest/v1/business_module_records',
        body: { website_id: websiteId, store_id: storeId, record_type: 'appointment', title: `${auditPrefix} neg`, amount: -10 },
      });
      assert.equal(badCheckAmt.status, 400, `CHECK constraint on amount >= 0 must return 400, got ${badCheckAmt.status}`);

      // Verify zero invalid/rejected audit rows persisted in DB
      const verifyRejectedZero = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&title=like.${encodeURIComponent(auditPrefix + '%')}&select=id`,
      });
      assert.equal(verifyRejectedZero.status, 200);
      assert.deepEqual(
        (verifyRejectedZero.json || []).map((r: any) => String(r.id)),
        [targetRecId],
        'Only targetRecId should exist; rejected inserts must leave zero persisted rows'
      );

      // Owner verifies DELETE on targetRecId
      const ownerDel = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        method: 'DELETE',
        prefer: 'return=representation',
        path: `/rest/v1/business_module_records?id=eq.${encodeURIComponent(targetRecId)}&website_id=eq.${encodeURIComponent(websiteId)}&store_id=eq.${encodeURIComponent(storeId)}`,
      });
      assert.equal(ownerDel.status, 200);
      assert.ok(Array.isArray(ownerDel.json) && ownerDel.json.length === 1, 'Owner RLS DELETE must return exactly 1 row');
      assert.equal(ownerDel.json[0]?.id, targetRecId);
      assert.equal(ownerDel.json[0]?.website_id, websiteId);
      assert.equal(ownerDel.json[0]?.store_id, storeId);
      createdBmrIds.delete(targetRecId);
      if (rlsCheckIdemKey) createdIdempotencyKeys.delete(rlsCheckIdemKey);
    });

    // -------------------------------------------------------------------------
    // 3. API ROUTES VERIFICATION (RBAC, Tenant Isolation, Payment Settings, Mismatch)
    // -------------------------------------------------------------------------
    await recordCheck('6. API /api/business-workspace & /api/merchant-payment-settings: Owner/Manager CRUD, Staff read-only, Inactive/Cross-Tenant denied', async () => {
      // Unauthenticated -> 401
      const unauthRes = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'GET',
        path: `/api/business-workspace?websiteId=${encodeURIComponent(websiteId)}`,
      });
      assert.equal(unauthRes.statusCode, 401);

      // Owner POST -> GET -> PATCH -> DELETE
      const ownerApiTitle = `${auditPrefix} API Owner Booking`;
      createdAuditTitles.add(ownerApiTitle);
      const ownerPost = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'POST',
        path: '/api/business-workspace',
        headers: { Authorization: `Bearer ${ownerSession!.accessToken}` },
        body: {
          websiteId,
          recordType: 'appointment',
          title: ownerApiTitle,
          customerName: `AuditOwner ${auditPrefix}`,
          amount: 100,
          paymentStatus: 'pending',
          payload: { auditRunId: runId },
        },
      });
      assert.equal(ownerPost.statusCode, 201, `API Owner POST failed: ${ownerPost.statusCode} ${ownerPost.rawText}`);
      assert.equal(ownerPost.body?.source, 'table');
      const ownerApiRecId = String(ownerPost.body?.record?.id || '');
      assert.ok(ownerApiRecId);
      createdBmrIds.add(ownerApiRecId);

      // Staff GET allowed (200), Staff POST/PATCH/DELETE denied (403)
      const staffGet = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'GET',
        path: `/api/business-workspace?websiteId=${encodeURIComponent(websiteId)}`,
        headers: { Authorization: `Bearer ${staffSession!.accessToken}` },
      });
      assert.equal(staffGet.statusCode, 200);

      for (const [m, body] of [
        ['POST', { websiteId, recordType: 'appointment', title: `${auditPrefix} Staff Post` }],
        ['PATCH', { websiteId, id: ownerApiRecId, status: 'completed' }],
        ['DELETE', { websiteId, id: ownerApiRecId }],
      ] as const) {
        const staffDeny = await callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: businessWorkspaceHandler,
          method: m,
          path: '/api/business-workspace',
          headers: { Authorization: `Bearer ${staffSession!.accessToken}` },
          body,
        });
        assert.equal(staffDeny.statusCode, 403, `Expected 403 for Staff ${m} /api/business-workspace, got ${staffDeny.statusCode}`);
      }

      // Staff payment settings: GET allowed (200), PUT denied (403) — non-mutating write denial test
      const staffPayGet = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: merchantPaymentSettingsHandler,
        method: 'GET',
        path: `/api/merchant-payment-settings?websiteId=${encodeURIComponent(websiteId)}`,
        headers: { Authorization: `Bearer ${staffSession!.accessToken}` },
      });
      assert.equal(staffPayGet.statusCode, 200);

      const staffPayPut = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: merchantPaymentSettingsHandler,
        method: 'PUT',
        path: '/api/merchant-payment-settings',
        headers: { Authorization: `Bearer ${staffSession!.accessToken}` },
        body: { websiteId, checkoutSettings: { paymentMethods: [] } },
      });
      assert.equal(staffPayPut.statusCode, 403, `Expected 403 for Staff PUT /api/merchant-payment-settings, got ${staffPayPut.statusCode}`);

      // Inactive member GET & POST denied (403)
      const inactiveGet = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'GET',
        path: `/api/business-workspace?websiteId=${encodeURIComponent(websiteId)}`,
        headers: { Authorization: `Bearer ${inactiveSession!.accessToken}` },
      });
      assert.equal(inactiveGet.statusCode, 403);

      // Cross-tenant GET & cross-record PATCH denied (403)
      const crossGet = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'GET',
        path: `/api/business-workspace?websiteId=${encodeURIComponent(websiteId)}`,
        headers: { Authorization: `Bearer ${otherOwnerSession!.accessToken}` },
      });
      assert.equal(crossGet.statusCode, 403);

      const crossPatch = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'PATCH',
        path: '/api/business-workspace',
        headers: { Authorization: `Bearer ${otherOwnerSession!.accessToken}` },
        body: { websiteId: otherWebsiteId, id: ownerApiRecId, status: 'cancelled' },
      });
      assert.equal(crossPatch.statusCode, 403);

      // Client spoofed storeId mismatch rejected (403)
      const mismatchRes = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'POST',
        path: '/api/business-workspace',
        headers: { Authorization: `Bearer ${ownerSession!.accessToken}` },
        body: { websiteId, storeId: otherStoreId, recordType: 'appointment', title: `${auditPrefix} mismatch` },
      });
      assert.equal(mismatchRes.statusCode, 403);

      // Manager PATCH & DELETE succeed
      const mgrPatch = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'PATCH',
        path: '/api/business-workspace',
        headers: { Authorization: `Bearer ${managerSession!.accessToken}` },
        body: { websiteId, id: ownerApiRecId, status: 'confirmed' },
      });
      assert.equal(mgrPatch.statusCode, 200);
      assert.equal(mgrPatch.body?.record?.status, 'confirmed');

      const mgrDel = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'DELETE',
        path: '/api/business-workspace',
        headers: { Authorization: `Bearer ${managerSession!.accessToken}` },
        body: { websiteId, id: ownerApiRecId },
      });
      assert.equal(mgrDel.statusCode, 200);
      createdBmrIds.delete(ownerApiRecId);
      createdAuditTitles.delete(ownerApiTitle);

      // Second DELETE on same id returns 404 (never silent 200)
      const secondDel = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: businessWorkspaceHandler,
        method: 'DELETE',
        path: '/api/business-workspace',
        headers: { Authorization: `Bearer ${ownerSession!.accessToken}` },
        body: { websiteId, id: ownerApiRecId },
      });
      assert.equal(secondDel.statusCode, 404);
    });

    // -------------------------------------------------------------------------
    // 4. PUBLIC STOREFRONT ACTIONS: SERVER PRICING, SEQUENTIAL & CONCURRENT IDEMPOTENCY, NO-PII REPLAY
    // -------------------------------------------------------------------------
    await recordCheck('7. API /api/resolve-tenant strips private queues & secrets for live Staging subdomain', async () => {
      const tenantRes = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: resolveTenantHandler,
        method: 'GET',
        path: `/api/resolve-tenant?subdomain=${encodeURIComponent(siteSubdomain)}`,
        ip: '198.51.100.20',
      });
      assert.equal(tenantRes.statusCode, 200, `Expected 200 from resolve-tenant, got ${tenantRes.statusCode}`);
      assert.equal(tenantRes.body?.found, true);
      const bwPub = tenantRes.body?.site?.businessWorkspace || {};
      assert.equal('__privateWorkspace' in bwPub, false);
      assert.equal('appointments' in bwPub, false);
      assert.equal('kitchenOrders' in bwPub, false);
      assert.equal('tableReservations' in bwPub, false);
      assert.equal('studentRegistrations' in bwPub, false);
      assert.ok(!tenantRes.rawText.includes('__privateWorkspace'), 'resolve-tenant must strip __privateWorkspace globally');
      assert.ok(!tenantRes.rawText.includes('sb_secret_'), 'resolve-tenant must never return secret keys');
      assert.ok(!tenantRes.rawText.includes('service_role'), 'resolve-tenant must never expose service_role strings');
    });

    await recordCheck('8. API /api/public-business-action enforces server-side pricing, validates payloads & rejects invalid inputs', async () => {
      if (!target.appBaseUrl && !target.serviceRoleKey) {
        throw new PrerequisiteError(
          'Local invocation of /api/public-business-action requires SUPABASE_SERVICE_ROLE_KEY (or set STAGING_APP_BASE_URL).'
        );
      }

      // Client tampering with paymentStatus='paid', negative amount, or invalid date range must fail with 400
      const paidTamperIdemKey = `audit_${runId}_paid01`;
      createdIdempotencyKeys.add(paidTamperIdemKey);
      const paidTamper = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: publicBusinessActionHandler,
        method: 'POST',
        path: '/api/public-business-action',
        ip: '198.51.100.18',
        body: {
          subdomain: siteSubdomain,
          recordType: 'custom_submission',
          attemptId: paidTamperIdemKey,
          customerName: `AuditPaid ${auditPrefix}`,
          customerPhone: auditCustomerPhone,
          paymentStatus: 'paid',
          payload: { submissionType: 'Probe' },
        },
      });
      assert.equal(paidTamper.statusCode, 400, 'Public client paymentStatus=paid must fail with 400');

      const negAmtIdemKey = `audit_${runId}_negamt`;
      createdIdempotencyKeys.add(negAmtIdemKey);
      const negAmtRes = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: publicBusinessActionHandler,
        method: 'POST',
        path: '/api/public-business-action',
        ip: '198.51.100.19',
        body: {
          subdomain: siteSubdomain,
          recordType: 'custom_submission',
          attemptId: negAmtIdemKey,
          customerName: `AuditNeg ${auditPrefix}`,
          customerPhone: auditCustomerPhone,
          amount: -25,
          payload: { submissionType: 'Probe' },
        },
      });
      assert.equal(negAmtRes.statusCode, 400, 'Negative amount must fail with 400');

      const badRangeIdemKey = `audit_${runId}_baddate`;
      createdIdempotencyKeys.add(badRangeIdemKey);
      const badRangeRes = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: publicBusinessActionHandler,
        method: 'POST',
        path: '/api/public-business-action',
        ip: '198.51.100.20',
        body: {
          subdomain: siteSubdomain,
          recordType: 'hotel_reservation',
          attemptId: badRangeIdemKey,
          customerName: `AuditDate ${auditPrefix}`,
          customerPhone: auditCustomerPhone,
          scheduledAt: hotelDates.invalidRangeScheduledAt,
          payload: { checkInDate: hotelDates.checkInDate, checkOutDate: hotelDates.checkOutDate },
        },
      });
      assert.equal(badRangeRes.statusCode, 400, 'Malformed scheduledAt date range must fail with 400');

      const menuItems = Array.isArray(siteBw.menuItems) ? siteBw.menuItems.filter((m: any) => m && m.available !== false && Number(m.price) > 0) : [];
      const services = Array.isArray(siteBw.serviceOfferings) ? siteBw.serviceOfferings.filter((s: any) => s && s.available !== false && Number(s.price) > 0) : [];
      const courses = Array.isArray(siteBw.courses) ? siteBw.courses.filter((c: any) => c && c.available !== false && Number(c.feeAmount) > 0) : [];
      const rooms = Array.isArray(siteBw.hotelRooms) ? siteBw.hotelRooms.filter((r: any) => r && r.available !== false && Number(r.nightlyRate) > 0) : [];

      // Unmatched catalog item rejected with 400 when catalog exists
      if (menuItems.length > 0) {
        const badMenuIdemKey = `audit_${runId}_badmenu`;
        createdIdempotencyKeys.add(badMenuIdemKey);
        const badMenu = await callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.21',
          body: {
            subdomain: siteSubdomain,
            recordType: 'kitchen_order',
            attemptId: badMenuIdemKey,
            customerName: `AuditCatalog ${auditPrefix}`,
            customerPhone: auditCustomerPhone,
            payload: { items: [{ menuItemId: 'nonexistent-audit-item', quantity: 1 }] },
          },
        });
        assert.equal(badMenu.statusCode, 400, 'Unmatched menuItemId must fail with 400');

        const chosen = menuItems[0];
        const qty = 2;
        const expectedTotal = Number(chosen.price) * qty;
        const idemKey = `audit_${runId}_price01`;
        createdIdempotencyKeys.add(idemKey);
        const priceRes = await callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.22',
          body: {
            subdomain: siteSubdomain,
            recordType: 'kitchen_order',
            attemptId: idemKey,
            customerName: `AuditPrice ${auditPrefix}`,
            customerPhone: auditCustomerPhone,
            amount: 1,
            payload: { items: [{ menuItemId: String(chosen.id), quantity: qty, unitPrice: 1 }] },
          },
        });
        assert.equal(priceRes.statusCode, 201, `Expected 201 for valid kitchen_order, got ${priceRes.statusCode} ${priceRes.rawText}`);
        assert.equal(Number(priceRes.body?.record?.amount), expectedTotal, 'Server must override tampered amount using catalog price');
        if (priceRes.body?.record?.id) createdBmrIds.add(String(priceRes.body.record.id));
        if (priceRes.body?.referenceCode) createdCustomerAuditTokens.add(String(priceRes.body.referenceCode));
      } else if (services.length > 0) {
        const badSvcIdemKey = `audit_${runId}_badsvc`;
        createdIdempotencyKeys.add(badSvcIdemKey);
        const badSvc = await callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.21',
          body: {
            subdomain: siteSubdomain,
            recordType: 'appointment',
            attemptId: badSvcIdemKey,
            customerName: `AuditCatalog ${auditPrefix}`,
            customerPhone: auditCustomerPhone,
            payload: { serviceId: 'nonexistent-audit-service' },
          },
        });
        assert.equal(badSvc.statusCode, 400, 'Unmatched serviceId must fail with 400');

        const chosen = services[0];
        const idemKey = `audit_${runId}_price01`;
        createdIdempotencyKeys.add(idemKey);
        const priceRes = await callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.22',
          body: {
            subdomain: siteSubdomain,
            recordType: 'appointment',
            attemptId: idemKey,
            customerName: `AuditPrice ${auditPrefix}`,
            customerPhone: auditCustomerPhone,
            amount: 1,
            payload: { serviceId: String(chosen.id) },
          },
        });
        assert.equal(priceRes.statusCode, 201, `Expected 201 for valid appointment, got ${priceRes.statusCode} ${priceRes.rawText}`);
        assert.equal(Number(priceRes.body?.record?.amount), Number(chosen.price), 'Server must override tampered appointment amount');
        if (priceRes.body?.record?.id) createdBmrIds.add(String(priceRes.body.record.id));
        if (priceRes.body?.referenceCode) createdCustomerAuditTokens.add(String(priceRes.body.referenceCode));
      } else if (courses.length > 0) {
        const chosen = courses[0];
        const idemKey = `audit_${runId}_price01`;
        createdIdempotencyKeys.add(idemKey);
        const priceRes = await callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.22',
          body: {
            subdomain: siteSubdomain,
            recordType: 'student_enrollment',
            attemptId: idemKey,
            customerName: `AuditPrice ${auditPrefix}`,
            customerPhone: auditCustomerPhone,
            amount: 1,
            payload: { courseId: String(chosen.id) },
          },
        });
        assert.equal(priceRes.statusCode, 201);
        assert.equal(Number(priceRes.body?.record?.amount), Number(chosen.feeAmount));
        if (priceRes.body?.record?.id) createdBmrIds.add(String(priceRes.body.record.id));
        if (priceRes.body?.referenceCode) createdCustomerAuditTokens.add(String(priceRes.body.referenceCode));
      } else if (rooms.length > 0) {
        const chosen = rooms[0];
        const idemKey = `audit_${runId}_price01`;
        createdIdempotencyKeys.add(idemKey);
        const priceRes = await callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.22',
          body: {
            subdomain: siteSubdomain,
            recordType: 'hotel_reservation',
            attemptId: idemKey,
            customerName: `AuditPrice ${auditPrefix}`,
            customerPhone: auditCustomerPhone,
            scheduledAt: hotelDates.checkInDate,
            amount: 1,
            payload: {
              roomId: String(chosen.id),
              checkInDate: hotelDates.checkInDate,
              checkOutDate: hotelDates.checkOutDate,
              guestsCount: 1,
            },
          },
        });
        assert.equal(priceRes.statusCode, 201);
        assert.equal(Number(priceRes.body?.record?.amount), Number(chosen.nightlyRate) * hotelDates.nights);
        if (priceRes.body?.record?.id) createdBmrIds.add(String(priceRes.body.record.id));
        if (priceRes.body?.referenceCode) createdCustomerAuditTokens.add(String(priceRes.body.referenceCode));
      } else {
        throw new PrerequisiteError(
          `Staging test website ${websiteId} has no priced menuItems, serviceOfferings, courses, or hotelRooms to verify server-side pricing.`
        );
      }
    });

    await recordCheck('9. API /api/public-business-action enforces strong idempotency, concurrent deduplication, and zero PII replay', async () => {
      if (!target.appBaseUrl && !target.serviceRoleKey) {
        throw new PrerequisiteError(
          'Local invocation of /api/public-business-action requires SUPABASE_SERVICE_ROLE_KEY (or set STAGING_APP_BASE_URL).'
        );
      }

      // Weak attemptId rejected; pre-track run-scoped title + payload.fields.auditRunId so accidental persistence is still recoverable
      const weakAuditTitle = `${auditPrefix} Weak AttemptId Probe`;
      createdAuditTitles.add(weakAuditTitle);
      const weakRes = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: publicBusinessActionHandler,
        method: 'POST',
        path: '/api/public-business-action',
        ip: '198.51.100.30',
        body: {
          subdomain: siteSubdomain,
          recordType: 'custom_submission',
          attemptId: 'short-1',
          title: weakAuditTitle,
          customerName: `AuditWeak ${auditPrefix}`,
          customerPhone: auditCustomerPhone,
          payload: { submissionType: 'Inquiry', fields: { note: auditPrefix, auditRunId: runId } },
        },
      });
      assert.equal(weakRes.statusCode, 400);

      // Sequential submission + replay
      const seqIdem = `audit_${runId}_seq001`;
      createdIdempotencyKeys.add(seqIdem);
      const seqBody = {
        subdomain: siteSubdomain,
        recordType: 'custom_submission',
        attemptId: seqIdem,
        customerName: `AuditSeq ${auditPrefix}`,
        customerPhone: auditCustomerPhone,
        payload: { submissionType: 'Audit Seq Inquiry', fields: { runId } },
      };

      const seqFirst = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: publicBusinessActionHandler,
        method: 'POST',
        path: '/api/public-business-action',
        ip: '198.51.100.31',
        body: seqBody,
      });
      assert.equal(seqFirst.statusCode, 201, `Sequential first submit failed: ${seqFirst.statusCode} ${seqFirst.rawText}`);
      if (seqFirst.body?.record?.id) createdBmrIds.add(String(seqFirst.body.record.id));
      if (seqFirst.body?.referenceCode) createdCustomerAuditTokens.add(String(seqFirst.body.referenceCode));

      const seqReplay = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: publicBusinessActionHandler,
        method: 'POST',
        path: '/api/public-business-action',
        ip: '198.51.100.32',
        body: seqBody,
      });
      assert.equal(seqReplay.statusCode, 200);
      assert.equal(seqReplay.body?.duplicatePrevented, true);
      assert.equal('record' in (seqReplay.body || {}), false, 'Duplicate replay must not return record');
      assert.equal('payload' in (seqReplay.body || {}), false, 'Duplicate replay must not return payload');
      assert.ok(!seqReplay.rawText.includes(auditCustomerPhone!), 'Duplicate replay must not leak customer phone');

      // Concurrent duplicate race against live PostgreSQL unique index
      const raceIdem = `audit_${runId}_race01`;
      createdIdempotencyKeys.add(raceIdem);
      const raceBody = {
        subdomain: siteSubdomain,
        recordType: 'custom_submission',
        attemptId: raceIdem,
        customerName: `AuditRace ${auditPrefix}`,
        customerPhone: auditCustomerPhone,
        payload: { submissionType: 'Audit Race Inquiry', fields: { runId } },
      };

      const [r1, r2] = await Promise.all([
        callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.33',
          body: raceBody,
        }),
        callApiRoute({
          appBaseUrl: target.appBaseUrl,
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.34',
          body: raceBody,
        }),
      ]);

      if (r1.body?.record?.id) createdBmrIds.add(String(r1.body.record.id));
      if (r2.body?.record?.id) createdBmrIds.add(String(r2.body.record.id));
      if (r1.body?.referenceCode) createdCustomerAuditTokens.add(String(r1.body.referenceCode));
      if (r2.body?.referenceCode) createdCustomerAuditTokens.add(String(r2.body.referenceCode));

      const sortedStatuses = [r1.statusCode, r2.statusCode].sort();
      assert.deepEqual(sortedStatuses, [200, 201], `Concurrent race must produce 201 + 200, got ${sortedStatuses.join(',')}`);

      const dupResp = r1.statusCode === 200 ? r1 : r2;
      assert.equal(dupResp.body?.duplicatePrevented, true);
      assert.equal('record' in (dupResp.body || {}), false);
      assert.ok(!dupResp.rawText.includes(auditCustomerPhone!), 'Concurrent duplicate ack must not leak customer phone');

      // Verify exactly 1 row persisted in Staging for raceIdem
      const verifyRace = await restFetch({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: ownerSession!.accessToken,
        path: `/rest/v1/business_module_records?website_id=eq.${encodeURIComponent(websiteId)}&idempotency_key=eq.${encodeURIComponent(raceIdem)}&select=id`,
      });
      assert.equal(verifyRace.status, 200);
      assert.equal(verifyRace.json?.length, 1, 'Exactly 1 database record must exist after concurrent submission race');
      if (verifyRace.json?.[0]?.id) createdBmrIds.add(String(verifyRace.json[0].id));
    });

    // -------------------------------------------------------------------------
    // 5. AI CONFIGURATION ENDPOINT AUTH & TENANT RBAC
    // -------------------------------------------------------------------------
    await recordCheck('10. API /api/ai-business-config rejects unauthenticated (401), Staff/Inactive (403), and Cross-Tenant/Mismatch (403)', async () => {
      const unauthAi = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: aiBusinessConfigHandler,
        method: 'POST',
        path: '/api/ai-business-config',
        ip: '198.51.100.40',
        body: { description: 'Modern neighborhood cafe and artisan bakery with pickup ordering.' },
      });
      assert.equal(unauthAi.statusCode, 401);

      const staffAi = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: aiBusinessConfigHandler,
        method: 'POST',
        path: '/api/ai-business-config',
        ip: '198.51.100.41',
        headers: { Authorization: `Bearer ${staffSession!.accessToken}` },
        body: { websiteId, description: 'Modern neighborhood cafe and artisan bakery with pickup ordering.' },
      });
      assert.equal(staffAi.statusCode, 403);

      const inactiveAi = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: aiBusinessConfigHandler,
        method: 'POST',
        path: '/api/ai-business-config',
        ip: '198.51.100.42',
        headers: { Authorization: `Bearer ${inactiveSession!.accessToken}` },
        body: { websiteId, description: 'Modern neighborhood cafe and artisan bakery with pickup ordering.' },
      });
      assert.equal(inactiveAi.statusCode, 403);

      const crossAi = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: aiBusinessConfigHandler,
        method: 'POST',
        path: '/api/ai-business-config',
        ip: '198.51.100.43',
        headers: { Authorization: `Bearer ${otherOwnerSession!.accessToken}` },
        body: { storeId, description: 'Modern neighborhood cafe and artisan bakery with pickup ordering.' },
      });
      assert.equal(crossAi.statusCode, 403);

      const mismatchAi = await callApiRoute({
        appBaseUrl: target.appBaseUrl,
        localHandler: aiBusinessConfigHandler,
        method: 'POST',
        path: '/api/ai-business-config',
        ip: '198.51.100.44',
        headers: { Authorization: `Bearer ${ownerSession!.accessToken}` },
        body: { websiteId, storeId: otherStoreId, description: 'Modern neighborhood cafe and artisan bakery with pickup ordering.' },
      });
      assert.equal(mismatchAi.statusCode, 403);
    });

    // -------------------------------------------------------------------------
    // 6. UPSTASH DISTRIBUTED RATE LIMITING (ONLY WHEN REPOSITORY ALLOWLIST VERIFIED)
    // -------------------------------------------------------------------------
    await executeCheck11UpstashProbe({
      upstash: target.upstash,
      appBaseUrl: target.appBaseUrl,
      siteSubdomain,
      results,
      recordCheck,
    });
  } catch (err: any) {
    if (err instanceof PrerequisiteError) {
      fatalPrerequisiteError = true;
      console.error(`\n[HALTED_PREREQUISITE] ${err.message}`);
    } else {
      fatalRuntimeError = true;
      console.error(`\n[FATAL] ${err?.message || String(err)}`);
    }
  } finally {
    // -------------------------------------------------------------------------
    // SAFE VERIFIED CLEANUP: independent BMR + customer cleanup, fail loudly on errors
    // -------------------------------------------------------------------------
    upstashEnvIsolation.restore();

    console.log('\n--- Safe Audit Cleanup ---');
    const authHeaderForCleanup = sessions.owner?.accessToken || '';
    if (authHeaderForCleanup && websiteId && storeId) {
      const cleanupResult = await cleanupAuditRunArtifacts({
        supabaseUrl: target.supabaseUrl,
        anonKey: target.anonKey,
        bearerToken: authHeaderForCleanup,
        websiteId,
        storeId,
        runId,
        runStartMs,
        createdBmrIds,
        createdIdempotencyKeys,
        createdAuditTitles,
        auditCustomerPhone,
        createdCustomerAuditTokens,
      });
      if (cleanupResult.cleanupFailed) {
        cleanupFailed = true;
      }
    } else {
      console.log('No authenticated cleanup required (no Staging records were created).');
    }
  }

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const prereqMissing = results.filter((r) => r.status === 'PREREQ_MISSING').length;
  const optionalSkipped = results.filter((r) => r.status === 'UNCONFIGURED_OPTIONAL').length;

  console.log('\n============================================================');
  console.log(
    `STAGING SUMMARY: PASS=${passed} | FAIL=${failed} | PREREQ_MISSING=${prereqMissing} | UNCONFIGURED_OPTIONAL=${optionalSkipped} | CLEANUP_OK=${!cleanupFailed}`
  );
  console.log('============================================================');

  if (failed > 0 || fatalRuntimeError || cleanupFailed) {
    process.exit(1);
  }
  if (prereqMissing > 0 || fatalPrerequisiteError) {
    process.exit(2);
  }
}

function isMainModule(): boolean {
  try {
    const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
    return Boolean(entry) && import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  runLiveStagingSuite().catch((err) => {
    console.error('STAGING HARNESS ABORTED:', err?.message || err);
    process.exit(1);
  });
}
