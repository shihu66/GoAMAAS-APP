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
    enabled: raw.enabled === true,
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
          apiConfigured: Boolean(cleaned.apiConfigured),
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

function maskSecretRowToStatus(row: any): Record<string, any> {
  const provider = String(row?.provider || '').trim().toLowerCase();
  const hasAppKey = Boolean(String(row?.app_key_encrypted ?? row?.app_key ?? '').trim());
  const hasAppSecret = Boolean(String(row?.app_secret_encrypted ?? row?.app_secret ?? '').trim());
  const hasUsername = Boolean(String(row?.username_encrypted ?? row?.username ?? '').trim());
  const hasPassword = Boolean(String(row?.password_encrypted ?? row?.password ?? '').trim());
  const hasStoreId = Boolean(String(row?.merchant_id ?? row?.store_id_gateway ?? '').trim());
  const hasStorePassword = Boolean(
    String(row?.store_password_encrypted ?? row?.store_password ?? '').trim()
  );
  return {
    provider,
    configured: Boolean(
      hasAppKey || hasAppSecret || hasUsername || hasPassword || hasStoreId || hasStorePassword
    ),
    providerVerified: false,
    environment: row?.environment === 'live' ? 'live' : 'sandbox',
    ...(row?.merchant_account ? { merchantAccount: String(row.merchant_account) } : {}),
    hasAppKey,
    hasAppSecret,
    hasUsername,
    hasPassword,
    hasStoreId,
    hasStorePassword,
    updatedAt: row?.updated_at || undefined,
  };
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
      if (serviceRoleKey) {
        try {
          const secretResp = await fetch(
            `${supabaseUrl}/rest/v1/merchant_payment_gateway_secrets?website_id=eq.${encodeURIComponent(websiteId)}&select=provider,merchant_account,merchant_id,app_key_encrypted,app_secret_encrypted,username_encrypted,password_encrypted,store_password_encrypted,provider_verified,updated_at`,
            {
              method: 'GET',
              headers: {
                apikey: serviceRoleKey,
                Authorization: `Bearer ${serviceRoleKey}`,
                'Content-Type': 'application/json',
              },
            }
          );
          if (secretResp.ok) {
            const secretRows = (await secretResp.json()) as any[];
            for (const row of secretRows || []) {
              const masked = maskSecretRowToStatus(row);
              if (masked.provider) {
                apiSecretStatuses[masked.provider] = masked;
              }
            }
          }
        } catch {
          // Optional additive table may not exist before SQL migration
        }
      }

      sendJson(res, 200, {
        ok: true,
        apiIntegrationLive: false,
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

    const sanitizedSettings = sanitizeCheckoutSettingsForStorage(body.checkoutSettings);

    // Handle optional gateway API secrets STRICTLY server-side (never written into config JSON or returned)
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
          String(entry.storePassword || '').trim()
      );
    });

    if (secretProviderKeys.length > 0) {
      if (!serviceRoleKey) {
        sendJson(res, 503, {
          ok: false,
          code: 'SECRETS_VAULT_UNAVAILABLE',
          error:
            'Server-side payment gateway credentials storage requires SUPABASE_SERVICE_ROLE_KEY to isolate secrets securely. Please configure the environment key or use Personal / Manual payment mode.',
        });
        return;
      }

      const secretAdminHeaders = {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=representation',
      };

      for (const providerKey of secretProviderKeys) {
        const cleanProvider = providerKey.trim().toLowerCase();
        if (!['bkash', 'nagad', 'rocket', 'sslcommerz'].includes(cleanProvider)) continue;
        const entry = gatewaySecretsRaw[providerKey] || {};
        const storeIdValue = UUID_REGEX.test(String(authCheck.siteRow.store_id || '').trim())
          ? String(authCheck.siteRow.store_id).trim()
          : null;

        const secretPayload: Record<string, any> = {
          website_id: websiteId,
          store_id: storeIdValue,
          provider: cleanProvider,
          provider_verified: false,
          updated_by: authUserId,
          updated_at: sanitizedSettings.updatedAt,
        };
        if (String(entry.merchantAccount || '').trim()) {
          secretPayload.merchant_account = String(entry.merchantAccount).trim();
        }
        if (String(entry.appKey || '').trim()) {
          secretPayload.app_key_encrypted = String(entry.appKey).trim();
        }
        if (String(entry.appSecret || '').trim()) {
          secretPayload.app_secret_encrypted = String(entry.appSecret).trim();
        }
        if (String(entry.username || '').trim()) {
          secretPayload.username_encrypted = String(entry.username).trim();
        }
        if (String(entry.password || '').trim()) {
          secretPayload.password_encrypted = String(entry.password).trim();
        }
        if (String(entry.storeId || '').trim()) {
          secretPayload.merchant_id = String(entry.storeId).trim();
        }
        if (String(entry.storePassword || '').trim()) {
          secretPayload.store_password_encrypted = String(entry.storePassword).trim();
        }

        const upsertSecretResp = await fetch(
          `${supabaseUrl}/rest/v1/merchant_payment_gateway_secrets?on_conflict=website_id,provider`,
          {
            method: 'POST',
            headers: secretAdminHeaders,
            body: JSON.stringify(secretPayload),
          }
        );

        if (!upsertSecretResp.ok) {
          sendJson(res, 503, {
            ok: false,
            code: 'SECRETS_TABLE_UNAVAILABLE',
            error:
              'Server-side gateway credentials table (merchant_payment_gateway_secrets) is not yet applied on the database. Run the proposed additive SQL migration before saving API credentials.',
          });
          return;
        }

        const savedRows = (await upsertSecretResp.json().catch(() => [])) as any[];
        const savedRow = Array.isArray(savedRows) ? savedRows[0] : secretPayload;
        apiSecretStatuses[cleanProvider] = maskSecretRowToStatus(savedRow);
      }
    }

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
      sendJson(res, 502, {
        ok: false,
        error: errText || 'Failed to persist checkout settings to website configuration.',
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      apiIntegrationLive: false,
      checkoutSettings: sanitizedSettings,
      apiSecretStatuses,
    });
  } catch (err: unknown) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Unexpected server error managing payment settings.',
    });
  }
}
