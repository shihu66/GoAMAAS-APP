# Staging Security & Regression Source Review Report

**Reviewed Files (Read-Only Review; No Files Modified During Review):**
1. `scripts/verify_staging_business_modules_live.ts` (2,108 lines)
2. `scripts/test_multi_business_platform.ts` (2,394 lines)

---

## 1. Complete Environment Validation Logic

### Target Constants (`scripts/verify_staging_business_modules_live.ts`, lines 12–22)
```ts
const AUTHORIZED_STAGING_REF = 'umiheyukaddfaupsyooh';
const FORBIDDEN_PRODUCTION_REF = 'rqmgnewipgqgmvzpbrfn';
const AUTHORIZED_STAGING_HOST = `${AUTHORIZED_STAGING_REF}.supabase.co`;
const APPROVED_STAGING_APP_HOSTS = new Set<string>(['staging.amaas.xyz']);
const DEFAULT_FETCH_TIMEOUT_MS = 15000;
const FORBIDDEN_PRODUCTION_HOSTS = new Set([
  'amaas.xyz',
  'www.amaas.xyz',
  'app.amaas.xyz',
  `${FORBIDDEN_PRODUCTION_REF}.supabase.co`,
]);
```

### Pre-Network Guardrail Entrypoint: `assertStagingTargetBeforeNetwork()` (`scripts/verify_staging_business_modules_live.ts`, lines 716–941)
Called as the very first statement of `runLiveStagingSuite()` at **line 947** (`const target = assertStagingTargetBeforeNetwork();`), before any HTTP request, Supabase Auth call, or local API handler invocation.

#### Environment Marker Checks (lines 724–745)
- `VITE_SUPABASE_ENV` (lines 724, 731–735): Must strictly equal `'staging'` (missing, empty, whitespace, `'STAGING'`, `'development'`, `'production'`, etc. all throw `SAFETY HALT`).
- `SUPABASE_ENV` (lines 725, 736–740): Optional; if non-empty after `.trim()`, must strictly equal `'staging'`.
- `VERCEL_ENV` (lines 726, 741–745): Lowercased; if `'production'`, immediately throws `SAFETY HALT`.

```ts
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
```

#### Test Account & Feature Env Helper: `getRequiredEnv(name)` (`scripts/verify_staging_business_modules_live.ts`, lines 52–58)
Used in Check 1 (**lines 1009–1018**) for isolated tenant/account prerequisites (`STAGING_TEST_WEBSITE_ID`, `STAGING_TEST_STORE_ID`, `STAGING_TEST_OTHER_WEBSITE_ID`, `STAGING_TEST_OTHER_STORE_ID`, and the 5 account email/password pairs). Missing variables throw `PrerequisiteError` (exit code `2`, distinct from assertion failure exit code `1`).

#### Distributed Rate-Limit Env Check (`scripts/verify_staging_business_modules_live.ts`, lines 1997–2009)
- `upstashConfigured` requires both `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to be non-empty.
- When unconfigured, Check 11 records `UNCONFIGURED_OPTIONAL` rather than falsely reporting `PASS`.

---

## 2. All Supabase URL and API Key Validation Functions

### `validateStagingSupabaseUrlVar(rawVal, varName)` (`scripts/verify_staging_business_modules_live.ts`, lines 657–680)
Validates strict exact origin equality against `https://umiheyukaddfaupsyooh.supabase.co`:
```ts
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
```
**Invocations inside `assertStagingTargetBeforeNetwork()` (lines 747–757):**
- `VITE_SUPABASE_URL` (**required**, trailing slashes trimmed; lines 722, 747–750).
- `SUPABASE_URL` (optional; validated if non-empty; lines 752–757).
- `NEXT_PUBLIC_SUPABASE_URL` (optional; validated if non-empty; lines 752–757).

This covers every Supabase URL resolution path in `src/lib/supabase.ts` and the API handlers (`api/business-workspace.ts`, `api/merchant-payment-settings.ts`, `api/public-business-action.ts`, `api/ai-business-config.ts`, `api/resolve-tenant.ts`), preventing a local handler from silently routing to a different `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`.

### `validateStagingAnonKeyVar(rawKey, varName)` (`scripts/verify_staging_business_modules_live.ts`, lines 682–714)
```ts
function validateStagingAnonKeyVar(rawKey: string, varName: string): void {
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
  } else if (!rawKey.startsWith('sb_publishable_') || rawKey.length < 20) {
    throw new Error(`SAFETY HALT: ${varName} is not a valid anon JWT or sb_publishable_ key.`);
  }
}
```
**Invocations inside `assertStagingTargetBeforeNetwork()` (lines 759–775):**
- `VITE_SUPABASE_ANON_KEY` (**required**; lines 759–762).
- Optional secondary public/anon key env vars validated whenever non-empty (lines 764–775):
  - `VITE_SUPABASE_PUBLISHABLE_KEY`
  - `SUPABASE_ANON_KEY`
  - `SUPABASE_PUBLISHABLE_KEY`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

---

## 3. Service-Role Key Validation and Execution-Mode Separation

Handled inside `assertStagingTargetBeforeNetwork()` (`scripts/verify_staging_business_modules_live.ts`, lines 852–940) and enforced by `callApiRoute()` (**lines 128–180**).

### Execution-Mode Routing: `callApiRoute(...)` (`scripts/verify_staging_business_modules_live.ts`, lines 128–180)
- **Local handler mode (`!params.appBaseUrl`, lines 137–145):** Executes imported Vercel TS handlers directly via `invokeLocalHandler()` (**lines 60–112**), which read `process.env` (`SUPABASE_URL` / `VITE_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`).
- **Remote app mode (`params.appBaseUrl` set, lines 147–179):** Sends HTTP `fetchWithTimeout` to `${params.appBaseUrl}${params.path}` and never invokes local handlers.

### Privileged Credential Validation (`scripts/verify_staging_business_modules_live.ts`, lines 852–933)
1. **Remote App Mode (`if (appBaseUrl)`, lines 853–878):**
   - Local privileged credentials are **never returned or used** (`validatedServiceRoleKey = undefined` at line 878).
   - Guards against accidental Production ref contamination if `SUPABASE_SERVICE_ROLE_KEY` happens to exist in shell env (`rawServiceRoleKey.includes(FORBIDDEN_PRODUCTION_REF)` or 3-segment JWT `claims.ref !== AUTHORIZED_STAGING_REF`).
   - Permits non-JWT opaque placeholders in `SUPABASE_SERVICE_ROLE_KEY` without failing remote mode, because local handlers are not executed.
2. **Local Handler Mode (`else if (rawServiceRoleKey)`, lines 879–933):**
   - Rejects `sb_publishable_*` keys (lines 880–884).
   - Rejects explicit `FORBIDDEN_PRODUCTION_REF` substring (lines 885–889).
   - **Fails closed on opaque privileged keys without attempting JWT decoding:**
     - `sb_secret_*` prefix rejected with explicit guidance to use `STAGING_APP_BASE_URL` or a legacy Staging `service_role` JWT (lines 890–894).
     - Non-3-segment tokens rejected before `base64url` decoding (lines 895–900).
   - For 3-segment JWTs:
     - Validates base64url alphabet on all 3 segments (`/^[A-Za-z0-9_-]+$/`, lines 901–906).
     - Parses JSON object payload (lines 907–919).
     - Enforces `role === 'service_role'` (lines 921–926) and `ref === 'umiheyukaddfaupsyooh'` (lines 920, 927–931).
   - Never prints key material or decoded secrets in errors or logs.
3. **Check 8 & Check 9 Prerequisite Gate (`scripts/verify_staging_business_modules_live.ts`, lines 1604–1608, 1817–1821):**
   `if (!target.appBaseUrl && !target.serviceRoleKey)` throws `PrerequisiteError`, preventing `/api/public-business-action` local runs without a verified Staging `service_role` JWT or remote `STAGING_APP_BASE_URL`.

---

## 4. Staging Hostname Validation

Implemented via `isIpLiteralOrLoopbackHost()` (**lines 249–264**) and `assertStagingTargetBeforeNetwork()` (**lines 777–850**).

### `isIpLiteralOrLoopbackHost(host)` (`scripts/verify_staging_business_modules_live.ts`, lines 249–264)
Rejects empty strings, `localhost`, `*.localhost`, `127.0.0.1`, `0.0.0.0`, `::1`, any host containing `:` (IPv6 / port syntax), and IPv4 dotted quads (`/^\d{1,3}(\.\d{1,3}){3}$/`).

### `STAGING_APP_BASE_URL` & `STAGING_ALLOWED_APP_HOSTS` Rules (lines 777–850)
When `STAGING_APP_BASE_URL` is provided:
1. Must parse cleanly as `new URL(appBaseUrlRaw)`.
2. Must be strict origin-only HTTPS:
   - `appUrl.protocol === 'https:'`
   - `username === ''`, `password === ''`, `port === ''`, `search === ''`, `hash === ''`, `pathname === '/'` (lines 787–799).
3. Must pass `!isIpLiteralOrLoopbackHost(appHost)` (lines 801–805).
4. Must **not** be in `FORBIDDEN_PRODUCTION_HOSTS`, must **not** end with `.supabase.co`, and **must** belong to `APPROVED_STAGING_APP_HOSTS` (`Set(['staging.amaas.xyz'])`) (lines 807–815).
5. `STAGING_ALLOWED_APP_HOSTS` is **mandatory** when `STAGING_APP_BASE_URL` is set (lines 817–821).
6. Every comma-separated entry in `STAGING_ALLOWED_APP_HOSTS` is validated (lines 823–842):
   - Rejects `*`, `/`, `:`, whitespace (`/\s/`), IP/loopback hosts, `FORBIDDEN_PRODUCTION_HOSTS`, `.supabase.co`, and **any host not in `APPROVED_STAGING_APP_HOSTS`**.
   - Requires `allowlist.size > 0 && allowlist.has(appHost)` (lines 844–848).
7. Sets `appBaseUrl = appUrl.origin` (line 849).

---

## 5. Complete BMR and Customer Cleanup Functions

### Pre-POST & Inline Tracking (`scripts/verify_staging_business_modules_live.ts`)
- Run identifiers initialized at **lines 949–958**:
  - `runStartMs = Date.now()`
  - `runId = \`audit_${Date.now()}_${randomUUID().slice(0, 8)}\``
  - `auditPrefix = \`[GOAMAAS_AUDIT:${runId}]\``
  - `createdBmrIds`, `createdIdempotencyKeys`, `createdAuditTitles`, `createdCustomerAuditTokens = new Set([auditPrefix])`
- **Pre-POST tracking** before mutations that create `business_module_records`:
  - Check 4 Owner RLS INSERT: adds `ownerRlsIdemKey` to `createdIdempotencyKeys` (**line 1142**), then `ownerRecId` to `createdBmrIds` (**line 1164**).
  - Check 4 Manager RLS INSERT: adds `mgrRlsIdemKey` (**line 1233**) and `mgrRecId` (**line 1252**); removes both on inline verified delete (**lines 1276–1277**).
  - Check 5 Owner deletes `ownerRecId` (`createdBmrIds.delete(targetRecId)` at **line 1415**; `ownerRlsIdemKey` stays in `createdIdempotencyKeys`, returning 0 rows if deleted).
  - Check 6 API POST: adds `ownerApiTitle` (with `payload: { auditRunId: runId }`) to `createdAuditTitles` (**line 1433**) and `ownerApiRecId` to `createdBmrIds` (**line 1454**); deletes both after Manager DELETE (**lines 1564–1565**).
  - Check 8 & Check 9 Public Actions: pre-adds `idemKey` / `seqIdem` / `raceIdem` to `createdIdempotencyKeys` (**lines 1693, 1734, 1758, 1782, 1843, 1881**), plus returned `record.id` and `referenceCode` (lines **1712–1713, 1753–1754, 1777–1778, 1807–1808, 1862–1863, 1910–1913, 1932**).

### Token Validator: `isStrongCustomerAuditToken(token)` (`scripts/verify_staging_business_modules_live.ts`, lines 291–300)
```ts
const CUSTOMER_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FULL_RUN_AUDIT_TOKEN_RE = /^(?:\[GOAMAAS_AUDIT:audit_\d{10,}_[0-9a-f]{8,}\]|audit_\d{10,}_[0-9a-f]{8,})$/i;
const VERIFIED_ACTION_REFCODE_RE = /^[A-Z]{2,6}-[0-9A-F]{6,}$/;

export function isStrongCustomerAuditToken(token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (!trimmed) return false;
  return FULL_RUN_AUDIT_TOKEN_RE.test(trimmed) || VERIFIED_ACTION_REFCODE_RE.test(trimmed);
}
```
Explicitly rejects short 8-char suffixes (`a1b2c3d4`) and requires either the full run-scoped audit token or a verified `referenceCode` (`XX-HEX...`).

### Customer Cleanup: `cleanupVerifiedAuditCustomer(...)` (`scripts/verify_staging_business_modules_live.ts`, lines 302–424)
1. Requires non-empty `expectedStoreId`, `auditCustomerPhone`, finite `runStartMs`, and >= 1 token passing `isStrongCustomerAuditToken()` (**lines 311–327**).
2. Fetches matching row via `GET /rest/v1/customers?store_id=eq.${expectedStoreId}&phone=eq.${phone}&select=id,store_id,name,notes,created_at` (**lines 329–334**).
3. Fails closed (`cleanupFailed: true`, 0 DELETEs) on HTTP error (**lines 336–340**), `> 1` rows (**lines 347–351**), non-UUID `id` (**lines 361–365**), `store_id !== expectedStoreId` (**lines 367–371**), missing run-scoped audit token in `name` or `notes` (**lines 373–378**), missing/empty `created_at` (**lines 380–384**), non-finite `Date.parse(created_at)` (**lines 386–390**), or `custCreatedMs < runStartMs` (**lines 392–396**).
4. Returns `deletedCount: 0, cleanupFailed: false` when `0` rows match (**lines 342–345**).

### Orchestrator: `cleanupAuditRunArtifacts(...)` (`scripts/verify_staging_business_modules_live.ts`, lines 426–655)
Executed in `runLiveStagingSuite()` `finally` block (**lines 2049–2072**).
1. Validates `bearerToken`, `expectedWebsiteId` (UUID), `expectedStoreId` (UUID), and `expectedRunId` (**lines 453–456**).
2. Validates `createdBmrIds` entries against `CUSTOMER_UUID_RE`; non-UUIDs set `cleanupFailed = true` without stopping other cleanup (**lines 458–467**).
3. **Independent Idempotency Key Recovery** (**lines 469–521**):
   - Requires `idemKey.includes(expectedRunId)`.
   - Wraps each `GET /rest/v1/business_module_records?website_id=eq...&store_id=eq...&idempotency_key=eq...&select=id,website_id,store_id,idempotency_key,title,created_at` in its own `try/catch`.
   - Rejects ambiguous (`length > 1`), wrong `website_id`/`store_id`/`idempotency_key`, non-UUID `id`, or missing/invalid/`< runStartMs` `created_at`.
4. **Independent Title + Payload Audit Run ID Recovery** (**lines 523–577**):
   - Requires `exactTitle.includes(expectedRunId)`.
   - Wraps each `GET /rest/v1/business_module_records?website_id=eq...&store_id=eq...&title=eq...&select=id,website_id,store_id,title,payload,created_at` in its own `try/catch`.
   - Enforces `row.title === exactTitle`, `row.payload?.auditRunId === expectedRunId`, matching `website_id`/`store_id`, UUID `id`, and valid `created_at >= runStartMs`.
5. **Independent Per-Row BMR Deletion** (**lines 579–603**): Every `id` in `verifiedBmrIdsToDelete` runs in its own `try/catch`; a network throw or HTTP failure marks `cleanupFailed = true` and continues deleting remaining rows.
6. **Independent Residual Verification** (**lines 605–624**): Wraps `GET ...&id=in.(...)&select=id` in `try/catch`; marks `cleanupFailed = true` if any row remains or query fails.
7. **Independent Customer Cleanup** (**lines 628–647**): Wraps `cleanupVerifiedAuditCustomer(...)` in `try/catch`, setting `cleanupFailed = true` on error or failure.
8. Process exits `1` in `runLiveStagingSuite()` whenever `cleanupFailed` is true (**line 2085**).

---

## 6. All `DELETE` Filters and Response Verification

### 1) `cleanupVerifiedAuditCustomer` (`scripts/verify_staging_business_modules_live.ts`, lines 398–419)
- **Filter:** `/rest/v1/customers?id=eq.${encodeURIComponent(custId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}` (never deletes by `phone`, `name`, or `notes`).
- **Headers:** `method: 'DELETE'`, `Prefer: 'return=representation'`.
- **Response verification:**
```ts
const deletedRow = Array.isArray(custDel.json) && custDel.json.length === 1 ? custDel.json[0] : null;
const deletedId = typeof deletedRow?.id === 'string' ? deletedRow.id.trim() : '';
const deletedStoreId = typeof deletedRow?.store_id === 'string' ? deletedRow.store_id.trim() : '';

if (
  custDel.status === 200 &&
  deletedRow !== null &&
  deletedId === custId &&
  deletedStoreId === expectedStoreId
) { ... }
```

### 2) `cleanupAuditRunArtifacts` BMR Delete (`scripts/verify_staging_business_modules_live.ts`, lines 581–598)
- **Filter:** `/rest/v1/business_module_records?id=eq.${encodeURIComponent(id)}&website_id=eq.${encodeURIComponent(expectedWebsiteId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}`
- **Headers:** `method: 'DELETE'`, `Prefer: 'return=representation'`.
- **Response verification:**
```ts
const delRow = Array.isArray(del.json) && del.json.length === 1 ? del.json[0] : null;
const delId = typeof delRow?.id === 'string' ? delRow.id.trim() : '';
const delWebsiteId = typeof delRow?.website_id === 'string' ? delRow.website_id.trim() : '';
const delStoreId = typeof delRow?.store_id === 'string' ? delRow.store_id.trim() : '';
if (del.status === 200 && delRow !== null && delId === id && delWebsiteId === expectedWebsiteId && delStoreId === expectedStoreId) {
  deletedBmrCount += 1;
} else {
  cleanupFailed = true; ...
}
```
- **Follow-up residual verification (lines 607–619):** `GET /rest/v1/business_module_records?website_id=eq.${expectedWebsiteId}&store_id=eq.${expectedStoreId}&id=in.(${idList})&select=id` — requires `status === 200` and `residualCheck.json.length === 0`.

### 3) Inline Test `DELETE` Operations Inside Checks 4, 5, 6 (`scripts/verify_staging_business_modules_live.ts`)
- **Line 1213 (Check 4 Staff RLS negative test):** `DELETE /rest/v1/business_module_records?id=eq.${ownerRecId}` (`Prefer: return=representation`) — asserts `403` or `0` rows returned, followed by `GET` verification (**lines 1221–1229**).
- **Line 1272 (Check 4 Manager RLS DELETE):** `DELETE /rest/v1/business_module_records?id=eq.${mgrRecId}` (`Prefer: return=representation`) — asserts `status === 200` and `mgrDel.json?.[0]?.id === mgrRecId`.
- **Line 1333 (Check 5 Cross-tenant negative test):** `DELETE /rest/v1/business_module_records?id=eq.${targetRecId}` (`Prefer: return=representation`) — asserts `403` or `0` rows returned, followed by Owner `GET` confirmation (**lines 1341–1348**).
- **Line 1411 (Check 5 Owner RLS DELETE):** `DELETE /rest/v1/business_module_records?id=eq.${targetRecId}` (`Prefer: return=representation`) — asserts `status === 200` and `ownerDel.json?.[0]?.id === targetRecId`.
- **Lines 1469, 1559, 1572 (Check 6 API DELETE):** `DELETE /api/business-workspace` with JSON body `{ websiteId, id: ownerApiRecId }` — asserts Staff returns `403`, Manager returns `200`, and immediate replay returns `404`.

---

## 7. Dynamic Hotel Date Generation

### `buildDynamicHotelStayDates(baseDateMs = Date.now(), offsetDays = 7, nights = 2)` (`scripts/verify_staging_business_modules_live.ts`, lines 266–289)
```ts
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
```
**Usage in `runLiveStagingSuite()`:**
- Initialized once per run at **line 952** (`const hotelDates = buildDynamicHotelStayDates(runStartMs, 7, 2);`).
- Check 8 negative range test (**lines 1659–1660**): sends `scheduledAt: hotelDates.invalidRangeScheduledAt` and asserts `400`.
- Check 8 positive `hotel_reservation` pricing test (**lines 1795–1806**): sends `scheduledAt: hotelDates.checkInDate`, `checkInDate`, `checkOutDate`, and asserts `amount === nightlyRate * hotelDates.nights`.

---

## 8. All Category 9 Security Regression Tests (`scripts/test_multi_business_platform.ts`, lines 1727–2377)

Category 9 executes 100% offline (mocking `globalThis.fetch` and restoring all 15 tracked environment variables in `savedGuardEnv` via `finally` at **lines 2372–2377**):

1. **Rejected Environment & Target Guardrail Matrix (`rejectedGuardCases`, lines 1785–1856):**
   Verifies both `assertStagingTargetBeforeNetwork()` and `runLiveStagingSuite()` throw `/SAFETY HALT/` with `networkCallCount === 0` across **46 negative configurations**:
   - Supabase URL checks: missing `VITE_SUPABASE_URL`, HTTP scheme, Production URL (`rqmgnewipgqgmvzpbrfn`), conflicting `SUPABASE_URL` (Production & third-party), conflicting `NEXT_PUBLIC_SUPABASE_URL`, custom port (`:8443`), non-root path (`/rest/v1`), query string (`?foo=1`).
   - Environment flags: missing/empty/whitespace/`production`/`development`/`STAGING` `VITE_SUPABASE_ENV`; `SUPABASE_ENV=production`; `VERCEL_ENV=production`.
   - Anon/publishable keys: `sb_secret_` in `VITE_SUPABASE_ANON_KEY` or `SUPABASE_PUBLISHABLE_KEY`, `service_role` JWT in `VITE_SUPABASE_ANON_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY`, Production-ref JWT in `VITE_SUPABASE_ANON_KEY` or `SUPABASE_ANON_KEY`, malformed JWT, too-short opaque `sb_publishable_ab`.
   - `SUPABASE_SERVICE_ROLE_KEY`: Production-ref JWT, `anon` role JWT, `authenticated` role JWT, missing `role` JWT, opaque `sb_secret_*` in local mode, arbitrary non-JWT opaque string in local mode, `sb_publishable_*` supplied as service key.
   - Staging app hostnames: missing `STAGING_ALLOWED_APP_HOSTS`, HTTP scheme, IP literal (`127.0.0.1`), URL with credentials, path, port, query, fragment, wildcard allowlist (`*.amaas.xyz`), Production hosts (`app.amaas.xyz`, `amaas.xyz`, `www.amaas.xyz`), `.supabase.co` host, arbitrary domains (`evil.example.com`, `goamaas-staging.vercel.app`) even when explicitly listed in `STAGING_ALLOWED_APP_HOSTS`, and unallowlisted host mismatch.
2. **Accepted Execution Modes (`lines 1858–1879`):**
   - Local handler mode: verifies Staging `VITE_SUPABASE_URL`, `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` + Staging `service_role` JWT preserves `appBaseUrl === undefined` and `serviceRoleKey === stagingServiceJwt`.
   - Remote app mode: verifies `STAGING_APP_BASE_URL='https://staging.amaas.xyz'` + `STAGING_ALLOWED_APP_HOSTS='staging.amaas.xyz'` with opaque `SUPABASE_SERVICE_ROLE_KEY` returns `appBaseUrl === 'https://staging.amaas.xyz'` and **`serviceRoleKey === undefined`**.
3. **Dynamic Hotel Stay-Date Unit Assertions (`lines 1881–1898`):** Validates ISO `YYYY-MM-DD` formatting, strictly future `checkInDate > todayIso`, `checkOutDate > checkInDate`, exact `nights` delta, and `invalidRangeScheduledAt`.
4. **Customer Audit Token & Strict Cleanup Scenarios (`lines 1900–2168`):**
   - `isStrongCustomerAuditToken`: rejects 8-char suffix (`a1b2c3d4`), accepts full `[GOAMAAS_AUDIT:audit_...]` and `KOT-9F8E7D`.
   - `cleanupVerifiedAuditCustomer`: validates 1) exact `(id, store_id)` DELETE for valid row (`0` phone/name/notes query params), 2) refusal when row or caller only holds short suffix, 3) refusal for `undefined`/`null`/`''` `created_at`, 4) refusal for unparseable `created_at`, 5) refusal for pre-run `created_at`, 6) refusal on `> 1` rows, 7) refusal on wrong `store_id` in lookup or empty/missing-`store_id`/wrong-`store_id` DELETE response, and 8) refusal on non-UUID `id`.
5. **Independent BMR Cleanup Resilience & Missing-ID Recovery (`lines 2170–2369`):**
   - **8a:** Simulates `throw` on `bmrUuid1` `DELETE`; verifies `bmrUuid2` `DELETE`, `id=in.` residual check, and customer cleanup still execute while returning `cleanupFailed === true`, `attemptedBmrCount === 2`, `deletedBmrCount === 1`, `deletedCustomerCount === 1`.
   - **8b:** With `createdBmrIds = Set()` (missing response IDs), verifies recovery & deletion of `bmrUuid1` via `createdIdempotencyKeys` and `bmrUuid2` via `createdAuditTitles` + `payload.auditRunId`.
   - **8c:** Verifies ambiguous (`2`-row) BMR recovery lookup issues `0` DELETE requests and sets `cleanupFailed === true`.

*(Note outside Category 9: `test_multi_business_platform.ts` Category 7 line 1142 & 1357–1358 uses `'2026-12-20'` / `'2026-12-23'` in its mocked-handler unit tests, whereas Staging harness Check 8 uses `buildDynamicHotelStayDates()`.)*

---

## 9. Any Remaining Security Gaps or Bypass Possibilities

1. **Offline JWT Claims Trust Boundary (`validateStagingAnonKeyVar` & `assertStagingTargetBeforeNetwork`):**
   - `scripts/verify_staging_business_modules_live.ts` (lines 697–710, 909–931) decodes the JWT payload without verifying its cryptographic signature (which cannot be verified client-side without the project JWT secret). A handcrafted unsigned/mismatched-signature JWT containing `{"ref":"umiheyukaddfaupsyooh","role":"service_role"}` passes the pre-network check and would only fail when Staging Supabase validates the signature.
2. **Opaque Publishable Anon Keys Cannot Prove Project Binding Offline (`validateStagingAnonKeyVar`, lines 711–713):**
   - Because Supabase `sb_publishable_*` keys contain no embedded `ref` claim, a Production `sb_publishable_*` key supplied alongside the Staging URL passes the pre-network check and is only rejected at HTTP auth/REST time by `umiheyukaddfaupsyooh.supabase.co` (fails at Staging HTTP boundary; cannot access Production because URL host is locked).
3. **`UPSTASH_REDIS_REST_URL` Is Not Target-Validated Before Local Check 11 (`lines 1997–2036`):**
   - When `STAGING_APP_BASE_URL` is unset and both `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are present in the shell, `assertStagingTargetBeforeNetwork()` does **not** verify that `UPSTASH_REDIS_REST_URL` is HTTPS or non-Production. Running Check 11 locally against a shell that accidentally contains Production Upstash credentials would send 25 rate-limit probe requests (`IP 198.51.100.250`) to that Upstash database. (Similarly, `NODE_ENV` and `APP_URL` from `api/resolve-tenant.ts` are not checked in `assertStagingTargetBeforeNetwork()`, though `APP_URL` is unused by the 5 harness endpoints' core DB calls.)
4. **Duplicate Secondary Env Consistency Not Cross-Checked (`lines 752–775`):**
   - If both `VITE_SUPABASE_ANON_KEY` and `SUPABASE_ANON_KEY` are set to two *different* valid `sb_publishable_*` keys, both pass `validateStagingAnonKeyVar` individually; the local TS handlers (`getSupabaseServerEnv`) prioritize `VITE_SUPABASE_ANON_KEY` -> `VITE_SUPABASE_PUBLISHABLE_KEY` -> `SUPABASE_ANON_KEY`, whereas `assertStagingTargetBeforeNetwork()` sends `VITE_SUPABASE_ANON_KEY`. Equality between primary and secondary Staging keys is not explicitly asserted.
5. **Inline Mid-Run Deletes Rely on Single-Key Filters (`lines 1272, 1411`) & Function-Property State (`line 1280`):**
   - Mid-run inline cleanup deletes in Checks 4 and 5 (`DELETE /rest/v1/business_module_records?id=eq.${id}`) omit `&website_id=eq...&store_id=eq...` (unlike `cleanupAuditRunArtifacts` at line 587), relying on RLS and UUID uniqueness; Check 4 stores `ownerRecId` on `(runLiveStagingSuite as any)._rlsCheckRecId` instead of a local closure variable.
6. **Unexpected-Persistence Blindspot on Negative Tests & Multi-Row Customer Edge Case:**
   - Negative public-action probes in Check 8/9 that expect `400` (`paid01`, `negamt`, `baddate`, `badmenu`, `badsvc`, `short-1`) do not register their `attemptId` in `createdIdempotencyKeys`; if a future regression caused one of those rejected probes to insert a row (and fail the assertion), `createdIdempotencyKeys` would not recover that rogue row during `finally`.
   - If the `customers` table allows multiple rows for the same `(store_id, phone)` and both Check 8 and Check 9 ever created separate `customers` rows (rather than upserting one row for `auditCustomerPhone`), `cleanupVerifiedAuditCustomer` (`custLookup.json.length > 1`, lines 347–351) would safely refuse deletion and exit `1` (`cleanupFailed = true`), requiring manual cleanup on Staging.
7. **Category 9 Offline Coverage Boundaries (`scripts/test_multi_business_platform.ts`):**
   - Category 9 tests `cleanupAuditRunArtifacts` branches **8a** (BMR delete exception + customer recovery), **8b** (missing-ID recovery via idempotency key + title), and **8c** (ambiguous BMR lookup refusal), plus `assertStagingTargetBeforeNetwork()` remote mode (`appBaseUrl` + stripped `serviceRoleKey`).
   - Category 9 does **not** explicitly unit-test: (a) residual `id=in.` check returning non-empty rows setting `cleanupFailed = true`, (b) BMR `DELETE` response `website_id`/`store_id` mismatch during `cleanupAuditRunArtifacts`, (c) `created_at < runStartMs` or missing `payload.auditRunId` during BMR recovery in `cleanupAuditRunArtifacts`, (d) remote HTTP transport inside `callApiRoute` (`appBaseUrl` branch) with mocked `fetch`, or (e) `VITE_SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` directly inside `rejectedGuardCases` (covered indirectly via shared `validateStagingAnonKeyVar`).
