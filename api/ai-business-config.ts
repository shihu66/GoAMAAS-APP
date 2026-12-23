import type { IncomingMessage, ServerResponse } from 'http';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

type WebsiteSectionType =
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

interface RequestWithBody extends IncomingMessage {
  body?: unknown;
  url?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGE_ROLES = new Set(['owner', 'admin', 'manager']);
const RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();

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

function getClientIp(req: IncomingMessage): string {
  const rawVercel = String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim();
  if (rawVercel) return rawVercel.slice(0, 64);
  const rawReal = String(req.headers['x-real-ip'] || '').trim();
  if (rawReal) return rawReal.slice(0, 64);
  const rawFwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  if (rawFwd) return rawFwd.slice(0, 64);
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

async function checkRateLimit(
  identityKey: string
): Promise<{ allowed: boolean; retryAfterSec: number; unavailable?: boolean }> {
  const bucketKey = `rl:ai-biz-config:${identityKey}`;
  const windowSec = 60;
  const maxReq = 12;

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
      // Fallback to local bucket on transient Upstash error
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const now = Date.now();
  const windowMs = windowSec * 1000;
  if (RATE_BUCKETS.size >= 5000) {
    for (const [k, v] of RATE_BUCKETS.entries()) {
      if (v.resetAt <= now) RATE_BUCKETS.delete(k);
    }
    if (RATE_BUCKETS.size >= 5000) {
      const oldestKey = RATE_BUCKETS.keys().next().value;
      if (oldestKey) RATE_BUCKETS.delete(oldestKey);
    }
  }
  const entry = RATE_BUCKETS.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    RATE_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: windowSec };
  }
  entry.count += 1;
  return {
    allowed: entry.count <= maxReq,
    retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
  };
}

async function verifyUserCanManageStore(params: {
  supabaseUrl: string;
  dbHeaders: Record<string, string>;
  storeId: string;
  authUserId: string;
}): Promise<{ allowed: boolean; statusCode: number; error?: string }> {
  const { supabaseUrl, dbHeaders, storeId, authUserId } = params;
  const storeResp = await fetch(
    `${supabaseUrl}/rest/v1/stores?id=eq.${encodeURIComponent(storeId)}&select=id,owner_id&limit=1`,
    { method: 'GET', headers: dbHeaders }
  );
  if (!storeResp.ok) {
    return { allowed: false, statusCode: 502, error: 'Failed to verify store ownership.' };
  }
  const storeRows = (await storeResp.json().catch(() => [])) as any[];
  const storeRow = Array.isArray(storeRows) ? storeRows[0] : null;
  if (!storeRow || !storeRow.id) {
    return { allowed: false, statusCode: 404, error: 'Store not found.' };
  }
  if (String(storeRow.owner_id || '').trim() === authUserId) {
    return { allowed: true, statusCode: 200 };
  }

  const memberResp = await fetch(
    `${supabaseUrl}/rest/v1/store_members?store_id=eq.${encodeURIComponent(storeId)}&user_id=eq.${encodeURIComponent(authUserId)}&status=eq.active&select=id,role,status&limit=1`,
    { method: 'GET', headers: dbHeaders }
  );
  if (!memberResp.ok) {
    return { allowed: false, statusCode: 502, error: 'Failed to verify store member permissions.' };
  }
  const memRows = (await memberResp.json().catch(() => [])) as any[];
  const memRow = Array.isArray(memRows) ? memRows[0] : null;
  if (memRow) {
    const hasExplicitStatus = Object.prototype.hasOwnProperty.call(memRow, 'status');
    const memberStatus = String(memRow.status || '').trim().toLowerCase();
    const memberRole = String(memRow.role || '').trim().toLowerCase();
    if ((!hasExplicitStatus || memberStatus === 'active') && MANAGE_ROLES.has(memberRole)) {
      return { allowed: true, statusCode: 200 };
    }
  }
  return {
    allowed: false,
    statusCode: 403,
    error: 'Forbidden: Only store owners and managers can configure AI business settings for this store.',
  };
}

async function authorizeTenantConfigContext(params: {
  supabaseUrl: string;
  dbHeaders: Record<string, string>;
  authUserId: string;
  websiteId?: string;
  storeId?: string;
}): Promise<{ allowed: boolean; statusCode: number; error?: string }> {
  const { supabaseUrl, dbHeaders, authUserId, websiteId, storeId } = params;

  if (websiteId) {
    const siteResp = await fetch(
      `${supabaseUrl}/rest/v1/subscribed_websites?id=eq.${encodeURIComponent(websiteId)}&select=id,user_id,store_id&limit=1`,
      { method: 'GET', headers: dbHeaders }
    );
    if (!siteResp.ok) {
      return { allowed: false, statusCode: 502, error: 'Failed to verify website authorization.' };
    }
    const siteRows = (await siteResp.json().catch(() => [])) as any[];
    const siteRow = Array.isArray(siteRows) ? siteRows[0] : null;
    if (!siteRow || !siteRow.id) {
      return { allowed: false, statusCode: 404, error: 'Website not found.' };
    }

    const siteStoreId = String(siteRow.store_id || '').trim();
    if (storeId && siteStoreId !== storeId) {
      return {
        allowed: false,
        statusCode: 403,
        error: 'Forbidden: storeId does not match the specified website.',
      };
    }

    if (String(siteRow.user_id || '').trim() === authUserId) {
      return { allowed: true, statusCode: 200 };
    }
    if (UUID_REGEX.test(siteStoreId)) {
      return verifyUserCanManageStore({
        supabaseUrl,
        dbHeaders,
        storeId: siteStoreId,
        authUserId,
      });
    }
    return {
      allowed: false,
      statusCode: 403,
      error: 'Forbidden: You do not have permission to configure this website.',
    };
  }

  if (storeId) {
    return verifyUserCanManageStore({
      supabaseUrl,
      dbHeaders,
      storeId,
      authUserId,
    });
  }

  return { allowed: true, statusCode: 200 };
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
      if (total > 32768) {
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

const VALID_NICHES = new Set([
  'fashion', 'restaurant', 'cafe', 'grocery', 'electronics', 'salon', 'gym',
  'education', 'real_estate', 'hotel', 'clinic', 'architecture', 'agency',
  'portfolio', 'automotive', 'ecommerce', 'other',
]);

const VALID_MODULES = new Set([
  'commerce', 'restaurant', 'booking', 'education', 'real_estate',
  'hospitality', 'healthcare', 'services', 'automotive', 'general',
]);

const VALID_ADDONS = new Set(['blog', 'online_store', 'appointments', 'custom_builder']);

const VALID_SECTIONS = new Set([
  'hero', 'banner', 'about', 'highlights', 'products', 'menu', 'reservations',
  'services', 'staff', 'courses', 'batches', 'properties', 'agents', 'rooms',
  'doctors', 'projects', 'vehicles', 'booking_form', 'custom_section',
  'testimonials', 'faq', 'contact', 'location', 'blog',
]);

export default async function handler(req: RequestWithBody, res: ServerResponse) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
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
  const authUser = (await userResp.json().catch(() => null)) as { id?: string } | null;
  const authUserId = String(authUser?.id || '').trim();
  if (!UUID_REGEX.test(authUserId)) {
    sendJson(res, 401, { ok: false, error: 'Invalid authenticated session.' });
    return;
  }

  const rl = await checkRateLimit(`${authUserId}:${getClientIp(req)}`);
  if (rl.unavailable) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    sendJson(res, 503, { ok: false, error: 'Rate limiting service temporarily unavailable.' });
    return;
  }
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    sendJson(res, 429, {
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterSec: rl.retryAfterSec,
      error: `Too many requests. Please wait ${rl.retryAfterSec}s.`,
    });
    return;
  }

  try {
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { ok: false, error: 'Invalid request body.' });
      return;
    }

    const websiteId =
      body.websiteId !== undefined && body.websiteId !== null && String(body.websiteId).trim() !== ''
        ? String(body.websiteId).trim()
        : undefined;
    const storeId =
      body.storeId !== undefined && body.storeId !== null && String(body.storeId).trim() !== ''
        ? String(body.storeId).trim()
        : undefined;

    if (websiteId && !UUID_REGEX.test(websiteId)) {
      sendJson(res, 400, { ok: false, error: 'Invalid websiteId format.' });
      return;
    }
    if (storeId && !UUID_REGEX.test(storeId)) {
      sendJson(res, 400, { ok: false, error: 'Invalid storeId format.' });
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

    if (websiteId || storeId) {
      const authz = await authorizeTenantConfigContext({
        supabaseUrl,
        dbHeaders,
        authUserId,
        websiteId,
        storeId,
      });
      if (!authz.allowed) {
        sendJson(res, authz.statusCode, { ok: false, error: authz.error || 'Forbidden.' });
        return;
      }
    }

    const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      sendJson(res, 503, {
        ok: false,
        code: 'AI_CONFIG_KEY_MISSING',
        error: 'AI Business Setup is not configured yet. Configure GEMINI_API_KEY in Settings > Secrets, or choose your category manually below.',
      });
      return;
    }

    const description = String(body.description || '').trim().slice(0, 1200);
    const businessName = String(body.businessName || '').trim().slice(0, 120);
    if (description.length < 10) {
      sendJson(res, 400, {
        ok: false,
        error: 'Please enter at least 10 characters describing your business and workflow.',
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction =
      'You are an experienced small-business systems architect for GoAMAAS. ' +
      'Given a natural-language description of a merchant business, classify it into the most accurate business category, ' +
      'primary operational module, compatible add-on modules (blog, online_store, appointments, custom_builder), ' +
      'storefront sections, dashboard tools, custom fields, and 2-4 realistic starter offerings with prices in BDT numeric integers. ' +
      'CRITICAL SAFETY RULE: For healthcare/clinic businesses, ONLY recommend appointment scheduling, department info, doctor visiting hours, and non-clinical contact intake. NEVER suggest medical diagnosis, prescriptions, or clinical treatment systems.';

    const promptText =
      `Business Name: ${businessName || 'New Business'}\n` +
      `Business Description: ${description}\n\n` +
      'Choose detectedCategory from: fashion, restaurant, cafe, grocery, electronics, salon, gym, education, real_estate, hotel, clinic, architecture, agency, portfolio, automotive, ecommerce, other.\n' +
      'Choose primaryModule from: commerce, restaurant, booking, education, real_estate, hospitality, healthcare, services, automotive, general.\n' +
      'Choose recommendedAddons from: blog, online_store, appointments, custom_builder.\n' +
      'Choose suggestedSections[].type from: hero, banner, about, highlights, products, menu, reservations, services, staff, courses, batches, properties, agents, rooms, doctors, projects, vehicles, booking_form, custom_section, testimonials, faq, contact, location, blog.';

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: promptText,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedCategory: { type: Type.STRING },
            primaryModule: { type: Type.STRING },
            recommendedModules: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendedAddons: { type: Type.ARRAY, items: { type: Type.STRING } },
            suggestedSections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  title: { type: Type.STRING },
                  subtitle: { type: Type.STRING },
                  enabled: { type: Type.BOOLEAN },
                },
                required: ['type', 'title', 'enabled'],
              },
            },
            suggestedDashboardTools: { type: Type.ARRAY, items: { type: Type.STRING } },
            suggestedCustomFields: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  key: { type: Type.STRING },
                  label: { type: Type.STRING },
                  type: { type: Type.STRING },
                  required: { type: Type.BOOLEAN },
                  placeholder: { type: Type.STRING },
                },
                required: ['key', 'label', 'type'],
              },
            },
            suggestedWorkflows: { type: Type.ARRAY, items: { type: Type.STRING } },
            starterHeadline: { type: Type.STRING },
            starterSubheadline: { type: Type.STRING },
            starterCtaText: { type: Type.STRING },
            starterItems: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  price: { type: Type.NUMBER },
                  description: { type: Type.STRING },
                  category: { type: Type.STRING },
                  durationMinutes: { type: Type.NUMBER },
                },
                required: ['name', 'price', 'description'],
              },
            },
            rationale: { type: Type.STRING },
          },
          required: [
            'detectedCategory',
            'primaryModule',
            'recommendedModules',
            'recommendedAddons',
            'suggestedSections',
            'suggestedDashboardTools',
            'starterHeadline',
            'starterSubheadline',
            'starterCtaText',
            'starterItems',
            'rationale',
          ],
        },
      },
    });

    const rawJson = (response.text || '{}').trim();
    const parsed = JSON.parse(rawJson) as Record<string, any>;

    const detectedCategory = VALID_NICHES.has(String(parsed.detectedCategory || '').toLowerCase())
      ? String(parsed.detectedCategory).toLowerCase()
      : 'other';
    const primaryModule = VALID_MODULES.has(String(parsed.primaryModule || '').toLowerCase())
      ? String(parsed.primaryModule).toLowerCase()
      : 'general';
    const recommendedModules = Array.from(
      new Set(
        [primaryModule, ...(Array.isArray(parsed.recommendedModules) ? parsed.recommendedModules : [])]
          .map((m) => String(m || '').toLowerCase())
          .filter((m) => VALID_MODULES.has(m))
      )
    );
    const recommendedAddons = Array.from(
      new Set(
        (Array.isArray(parsed.recommendedAddons) ? parsed.recommendedAddons : [])
          .map((a) => String(a || '').toLowerCase())
          .filter((a) => VALID_ADDONS.has(a))
      )
    );
    const suggestedSections = (Array.isArray(parsed.suggestedSections) ? parsed.suggestedSections : [])
      .filter((s: any) => s && VALID_SECTIONS.has(String(s.type || '').toLowerCase()))
      .slice(0, 10)
      .map((s: any) => ({
        type: String(s.type).toLowerCase(),
        title: String(s.title || s.type).slice(0, 80),
        subtitle: typeof s.subtitle === 'string' ? s.subtitle.slice(0, 140) : undefined,
        enabled: s.enabled !== false,
      }));

    const normalizedRecommendation = {
      detectedCategory,
      recommendedNiche: detectedCategory,
      primaryModule,
      recommendedModules,
      recommendedAddons,
      headline: String(parsed.headline || parsed.starterHeadline || `${businessName || 'Your Business'} — Built to Serve You Better`).slice(0, 140),
      subheadline: String(parsed.subheadline || parsed.starterSubheadline || 'Explore our offerings and connect directly online.').slice(0, 220),
      reasoning: String(parsed.reasoning || parsed.rationale || 'Configured based on your business description.').slice(0, 320),
      recommendedSections: suggestedSections.map((s) => s.type as WebsiteSectionType),
      suggestedSections,
      suggestedDashboardTools: Array.isArray(parsed.suggestedDashboardTools)
        ? parsed.suggestedDashboardTools.map((t: any) => String(t)).slice(0, 8)
        : [],
      suggestedCustomFields: Array.isArray(parsed.suggestedCustomFields)
        ? parsed.suggestedCustomFields.slice(0, 8).map((cf: any, idx: number) => ({
            id: `cf-ai-${idx + 1}`,
            key: String(cf.key || `field_${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '_'),
            label: String(cf.label || `Field ${idx + 1}`).slice(0, 80),
            type: ['text', 'number', 'select', 'date', 'boolean', 'textarea'].includes(String(cf.type))
              ? String(cf.type)
              : 'text',
            required: Boolean(cf.required),
            appliesTo: 'booking_form',
            placeholder: typeof cf.placeholder === 'string' ? cf.placeholder.slice(0, 100) : undefined,
          }))
        : [],
      suggestedWorkflows: Array.isArray(parsed.suggestedWorkflows)
        ? parsed.suggestedWorkflows.map((w: any) => String(w)).slice(0, 6)
        : [],
      categorySettings: {},
      starterHeadline: String(parsed.starterHeadline || `${businessName || 'Your Business'} — Built to Serve You Better`).slice(0, 140),
      starterSubheadline: String(parsed.starterSubheadline || 'Explore our offerings and connect directly online.').slice(0, 220),
      starterCtaText: String(parsed.starterCtaText || 'Get Started').slice(0, 40),
      starterItems: Array.isArray(parsed.starterItems)
        ? parsed.starterItems.slice(0, 6).map((it: any) => ({
            name: String(it.name || 'Offering').slice(0, 100),
            price: Math.max(0, Number(it.price) || 0),
            description: String(it.description || '').slice(0, 220),
            category: typeof it.category === 'string' ? it.category.slice(0, 60) : undefined,
            durationMinutes: typeof it.durationMinutes === 'number' ? Math.max(5, Math.min(480, it.durationMinutes)) : undefined,
          }))
        : [],
      rationale: String(parsed.rationale || 'Configured based on your business description.').slice(0, 320),
    };

    sendJson(res, 200, {
      ok: true,
      recommendation: normalizedRecommendation,
    });
  } catch (err: any) {
    const errMsg = String(err?.message || '');
    if (errMsg.includes('PERMISSION_DENIED') || errMsg.includes('API_KEY_INVALID')) {
      sendJson(res, 503, {
        ok: false,
        code: 'AI_KEY_INVALID',
        error: 'Unable to authenticate with Gemini API. Please check GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }
    if (errMsg.includes('RESOURCE_EXHAUSTED')) {
      sendJson(res, 429, {
        ok: false,
        code: 'AI_QUOTA_EXCEEDED',
        error: 'AI quota temporarily reached. Please wait a moment or select your business category manually.',
      });
      return;
    }
    sendJson(res, 500, {
      ok: false,
      error: 'Unable to analyze business description right now. Please try again or pick a category manually.',
    });
  }
}
