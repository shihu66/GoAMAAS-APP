# GoAMAAS Final Pre-Check Read-Only Source Audit

**Audit Scope (Read-Only):**
1. `scripts/verify_staging_business_modules_live.ts`
2. `api/public-business-action.ts`
3. `api/ai-business-config.ts`
4. `api/business-workspace.ts`
5. `api/merchant-payment-settings.ts`
6. `api/resolve-tenant.ts`

No existing source, test, config, or migration files were modified, and no network, database, SQL, or Redis operations were executed.

---

## Summary Verdicts

| Concern | Check | Verdict |
|---|---|---|
| **A. Upstash Identity & Env Scrubbing** | A1. Is `STAGING_UPSTASH_REDIS_ALLOWED_HOST` independently pinned or merely operator-supplied? | **FAIL** *(Blocker)* |
| **A. Upstash Identity & Env Scrubbing** | A2. Can a configuration mistake resolve Staging Redis checks to Production Redis? | **FAIL** *(Blocker)* / **NEEDS MANUAL VERIFICATION** |
| **A. Upstash Identity & Env Scrubbing** | A3. Module-level `process.env` reads or cached Upstash credentials in imported handlers | **PASS** |
| **A. Upstash Identity & Env Scrubbing** | A4. Deleting `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` before Checks 7–10 blocks local Redis use | **PASS** |
| **A. Upstash Identity & Env Scrubbing** | A5. Additional bypasses or edge paths | **NEEDS MANUAL VERIFICATION** |
| **B. Negative Request Cleanup** | B1. `payload.fields.auditRunId` actually persisted by `api/public-business-action.ts` | **PASS** |
| **B. Negative Request Cleanup** | B2. Recovery query finds records using `payload.fields.auditRunId` | **PASS** |
| **B. Negative Request Cleanup** | B3. Exact `website_id`, `store_id`, `title`, `auditRunId`, and `created_at` checks before deletion | **PASS** |
| **B. Negative Request Cleanup** | B4. No unrelated record can be deleted | **PASS** |

---

## Concern A — Upstash Identity and Environment Scrubbing

### A1. `STAGING_UPSTASH_REDIS_ALLOWED_HOST` Is Operator-Supplied, Not Independently Pinned — **FAIL (Blocker)**

- **Verified Evidence:**
  - `scripts/verify_staging_business_modules_live.ts:12–22` pins exact constants for Supabase Staging (`AUTHORIZED_STAGING_REF = 'umiheyukaddfaupsyooh'`, `AUTHORIZED_STAGING_HOST = 'umiheyukaddfaupsyooh.supabase.co'`), Production forbid constants (`FORBIDDEN_PRODUCTION_REF = 'rqmgnewipgqgmvzpbrfn'`, `FORBIDDEN_PRODUCTION_HOSTS`), and the Staging app host (`APPROVED_STAGING_APP_HOSTS = new Set(['staging.amaas.xyz'])`).
  - There is **no** repository-pinned Staging Upstash Redis hostname constant (`APPROVED_STAGING_UPSTASH_HOSTS`) anywhere in `scripts/verify_staging_business_modules_live.ts` or `.env.example` (`.env.example:23–24` has empty placeholders `UPSTASH_REDIS_REST_URL=""` and `UPSTASH_REDIS_REST_TOKEN=""`).
  - `validateStagingUpstashTarget()` (`scripts/verify_staging_business_modules_live.ts:756–840`) reads `STAGING_UPSTASH_REDIS_ENV` (`line 765`) and `STAGING_UPSTASH_REDIS_ALLOWED_HOST` (`line 766`) purely from operator environment variables, validating only syntax (`*.upstash.io`, `>= 3` labels, no wildcard/port/path/IP/localhost at `lines 787–800`) and equality against `UPSTASH_REDIS_REST_URL`'s hostname (`lines 801–805`, `825`).

### A2. Accidental Production Redis Resolution via Configuration Mistake — **FAIL (Blocker) / NEEDS MANUAL VERIFICATION**

- **Why Configuration Mistakes Are Not Blocked:**
  - `validateUpstashUrlVar()` (`scripts/verify_staging_business_modules_live.ts:723–754`) checks `rawVal.includes(FORBIDDEN_PRODUCTION_REF)` (`line 724`), HTTPS scheme, clean origin, non-IP/non-loopback, and `*.upstash.io`.
  - However, Upstash REST database hostnames (e.g., `<db-name>-<id>.upstash.io`) are independent of Supabase project refs and do **not** contain `rqmgnewipgqgmvzpbrfn`.
  - **Bypass / Failure Scenario:** If an operator runs with Production `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in their environment, sets `STAGING_UPSTASH_REDIS_ENV=staging`, and copies that same Production Upstash host into `STAGING_UPSTASH_REDIS_ALLOWED_HOST`, all checks in `validateStagingUpstashTarget()` pass (`verifiedStaging: true` at `lines 834–839`). Env scrubbing at `lines 1103–1107` does **not** trigger, and Check 11 (`lines 2195–2219`) executes up to 25 `INCR rl:pub-action:198.51.100.250` requests against Production Upstash Redis.
  - Because `STAGING_UPSTASH_REDIS_ALLOWED_HOST` is unpinned in the repo, preventing Production Redis during Check 11 currently depends on operator discipline (**NEEDS MANUAL VERIFICATION** of the exact Staging Redis endpoint before setting `STAGING_UPSTASH_REDIS_ENV=staging` + `STAGING_UPSTASH_REDIS_ALLOWED_HOST`, or leaving Upstash env vars unset so Check 11 is skipped as `UNCONFIGURED_OPTIONAL`).

### A3. Module-Level Environment Reads & Cached Upstash Credentials Across All 5 Imported Handlers — **PASS**

Every `process.env` access across the 5 imported API handlers was audited. None read or cache Upstash credentials (or Supabase credentials) at module load time:

1. **`api/public-business-action.ts`**
   - Module scope (`lines 1–53`): Only constants and `ACTION_RATE_BUCKETS = new Map(...)` (`line 52`).
   - `checkRateLimit()` (`lines 114–153`): Reads `process.env.UPSTASH_REDIS_REST_URL` (`line 121`) and `process.env.UPSTASH_REDIS_REST_TOKEN` (`line 122`) dynamically per request.
   - Other `process.env` reads: `isProd` (`line 92`) and `supabaseUrl`/`serviceRoleKey` (`lines 384–391`), all per-request inside handler calls.

2. **`api/ai-business-config.ts`**
   - Module scope (`lines 1–38`): Only constants and `RATE_BUCKETS = new Map(...)` (`line 37`).
   - `checkRateLimit()` (`lines 85–125`): Reads `process.env.UPSTASH_REDIS_REST_URL` (`line 92`) and `process.env.UPSTASH_REDIS_REST_TOKEN` (`line 93`) dynamically per request.
   - Other `process.env` reads: `getSupabaseServerEnv()` (`lines 54–73`) and `GEMINI_API_KEY` (`line 439`), all per-request.

3. **`api/resolve-tenant.ts`**
   - Module scope (`lines 1–62`): Only constants and `RATE_LIMIT_BUCKETS = new Map(...)` (`line 61`).
   - `checkRateLimit()` (`lines 75–93`): Reads `process.env.UPSTASH_REDIS_REST_URL` (`line 77`) and `process.env.UPSTASH_REDIS_REST_TOKEN` (`line 78`) dynamically per request.
   - Other `process.env` reads: `APP_URL` (`lines 43, 398`), `VERCEL_ENV`/`NODE_ENV` (`line 49`), Supabase URL/keys (`lines 459–470, 511, 699`), all per-request.

4. **`api/business-workspace.ts`**
   - Uses **zero** Upstash environment variables.
   - Reads Supabase env dynamically per request via `getSupabaseServerEnv()` (`lines 42–61`).

5. **`api/merchant-payment-settings.ts`**
   - Uses **zero** Upstash environment variables.
   - Reads Supabase env dynamically per request via `getSupabaseServerEnv()` (`lines 45–64`).

### A4. Proof That Env Scrubbing Before Checks 7–10 Prevents Local Handler Redis Access — **PASS**

- **Scrubbing Sequence (`scripts/verify_staging_business_modules_live.ts:1098–1107` & `2233–2236`):**
  1. `assertStagingTargetBeforeNetwork()` runs at `line 1098` before any network request or handler invocation.
  2. `savedUpstashEnv` snapshots `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (`lines 1099–1102`).
  3. Whenever `!target.upstash.verifiedStaging`, `lines 1105–1106` execute `delete process.env.UPSTASH_REDIS_REST_URL;` and `delete process.env.UPSTASH_REDIS_REST_TOKEN;`.
  4. Checks 7–10 run afterward (`lines 1759–2182`), and `finally` (`lines 2233–2236`) restores the original values only after Checks 7–11 finish.
- **Handler Execution Proof When Scrubbed (`undefined` / empty):**
  - `api/resolve-tenant.ts:79` (Check 7): `if (upstashUrl.startsWith('https://') && upstashToken)` evaluates `'' .startsWith('https://') && ''` → `false`; falls through to in-memory `RATE_LIMIT_BUCKETS` (`lines 95–110`) with zero `fetch` calls.
  - `api/public-business-action.ts:123` (Checks 8–9): `if (upstashUrl || upstashToken)` evaluates `'' || ''` → `false`; skips the `fetch` block and falls through to in-memory `ACTION_RATE_BUCKETS` (`lines 155+`).
  - `api/ai-business-config.ts:94` (Check 10): `if (upstashUrl || upstashToken)` evaluates `'' || ''` → `false`; skips the `fetch` block and falls through to in-memory `RATE_BUCKETS` (`lines 126+`).
  - `api/business-workspace.ts` and `api/merchant-payment-settings.ts` (Check 6): Do not reference Upstash at all.

### A5. Remaining Upstash Scrubbing / Target Notes — **NEEDS MANUAL VERIFICATION**

1. **Direct helper import bypass:** `assertStagingTargetBeforeNetwork()` (`lines 842–1092`) does not itself mutate `process.env`; scrubbing happens in `runLiveStagingSuite()` (`lines 1103–1107`). If an external caller imported `assertStagingTargetBeforeNetwork()` alone and called a local handler directly without `runLiveStagingSuite()`, unverified Upstash env vars would still sit in `process.env`. Under CLI/harness execution (`isMainModule()` → `runLiveStagingSuite()`, `lines 2291–2295`), scrubbing is always active.
2. **Remote App Mode (`STAGING_APP_BASE_URL`):** When `target.appBaseUrl` is set (`https://staging.amaas.xyz`), local env scrubbing cannot affect the remote Vercel deployment's Redis; Check 11 still gates on local `target.upstash.verifiedStaging` (`line 2187`), which is fail-closed/conservative rather than a safety leak.

---

## Concern B — Negative Request Cleanup

### B1. `payload.fields.auditRunId` Is Persisted by `api/public-business-action.ts` — **PASS**

- **Negative Probe Payload (`scripts/verify_staging_business_modules_live.ts:2011–2029`):**
  - The weak `attemptId` probe (`weakRes` in Check 9) sends:
    - `recordType: 'custom_submission'`
    - `attemptId: 'short-1'` (expected to fail `IDEMPOTENCY_REGEX` with `400`)
    - `title: weakAuditTitle` (`${auditPrefix} Weak AttemptId Probe`, ~58 chars, pre-added to `createdAuditTitles` at `line 2012`)
    - `payload: { submissionType: 'Inquiry', fields: { note: auditPrefix, auditRunId: runId } }` (`line 2026`).
- **Persistence Path in `api/public-business-action.ts` (if validation were hypothetically bypassed):**
  - `line 474`: `let title = String(body.title || '').trim().slice(0, 160);` retains `weakAuditTitle` intact, and `line 917` (`title = title || ...`) preserves caller-supplied `title` when non-empty.
  - `lines 900–922` (`custom_submission` branch): Iterates `Object.entries(rawFields).slice(0, 30)` (`line 906`), rejects only keys in `FORBIDDEN_CUSTOM_FIELD_KEYS` (`lines 35–50`, which does **not** forbid `auditrunid` or `note`), trims string values (`line 910`: `safeFields[cleanKey] = v.trim().slice(0, 500)`), and assigns `cleanPayload = { referenceCode: refCode, submissionType, fields: safeFields }` (`lines 918–922`).
  - `lines 959, 964`: Inserts `title` and `payload: cleanPayload` into `business_module_records`, so `payload.fields.auditRunId === runId` is genuinely persisted.
- **Other Check 8 Negative Probes:** `paidTamper` (`lines 1788–1806`), `negAmtRes` (`lines 1808–1826`), `badRangeRes` (`lines 1828–1846`), `badMenu` (`lines 1855–1872`), and `badSvc` (`lines 1900–1917`) all pre-register strong run-scoped keys (`audit_${runId}_...`) in `createdIdempotencyKeys`, which `api/public-business-action.ts:963` persists as `idempotency_key: attemptId`.
- *(Minor non-Check-8/9 note: Check 6's `POST /api/business-workspace` negative calls `staffDeny` at `line 1644` and `mismatchRes` at `line 1716` are RBAC-denied at `lines 387–423` of `api/business-workspace.ts` before insert parsing and do not pre-register in `createdAuditTitles` or include `payload.auditRunId`.)*

### B2. Recovery Query Finds Records Using `payload.fields.auditRunId` — **PASS**

- In `cleanupAuditRunArtifacts()` (`scripts/verify_staging_business_modules_live.ts:523–579`):
  - For each `exactTitle` in `createdAuditTitles`, `lines 531–536` query:
    ```text
    /rest/v1/business_module_records?website_id=eq.${encodeURIComponent(expectedWebsiteId)}&store_id=eq.${encodeURIComponent(expectedStoreId)}&title=eq.${encodeURIComponent(exactTitle)}&select=id,website_id,store_id,title,payload,created_at
    ```
  - `lines 555–557` extract `rowPayloadRunId` from either `row?.payload?.auditRunId` (e.g., Check 6 `/api/business-workspace` records) or `row?.payload?.fields?.auditRunId` (Check 9 `/api/public-business-action` `custom_submission` records), and `line 565` verifies `rowPayloadRunId !== expectedRunId`.
  - Thus a `weakRes` row persisted with `title = weakAuditTitle` and `payload.fields.auditRunId = runId` is directly discovered and matched by the recovery query.

### B3. Pre-Delete Verification (`website_id`, `store_id`, `title`, `auditRunId`, `created_at`) — **PASS**

Before any row resolved by title or idempotency key is added to `verifiedBmrIdsToDelete`:

- **Title Recovery (`lines 525–574`):**
  1. Pre-check (`line 525`): `exactTitle` must be non-empty and contain `expectedRunId`.
  2. HTTP & ambiguity check (`lines 537–549`): Requires `lookup.status === 200`, array response, and `lookup.json.length <= 1` (`> 1` sets `cleanupFailed = true` and refuses deletion).
  3. Row field & timestamp validation (`lines 560–573`): Requires ALL of:
     - `CUSTOMER_UUID_RE.test(rowId)`
     - `rowWebsiteId === expectedWebsiteId`
     - `rowStoreId === expectedStoreId`
     - `rowTitle === exactTitle`
     - `rowPayloadRunId === expectedRunId`
     - `rawCreatedAt` non-empty, valid finite timestamp (`Number.isFinite(rowCreatedMs)`), and `rowCreatedMs >= params.runStartMs`.
- **Idempotency Recovery (`lines 471–516`):**
  - Requires `idemKey.includes(expectedRunId)`, `lookup.json.length <= 1`, valid UUID `rowId`, `rowWebsiteId === expectedWebsiteId`, `rowStoreId === expectedStoreId`, `rowIdemKey === idemKey`, and non-empty finite `created_at >= params.runStartMs`.
- **Verified `DELETE` & Residual Check (`lines 581–626`):**
  - Deletes one UUID at a time via `?id=eq.${id}&website_id=eq.${expectedWebsiteId}&store_id=eq.${expectedStoreId}` with `Prefer: return=representation` (`lines 583–590`), requires `status === 200`, `del.json.length === 1`, exact matching `id`, `website_id`, `store_id` (`lines 591–600`), and runs a post-delete `id=in.(...)` check (`lines 607–626`).
  - *(Note: If local test runner clock runs ahead of Supabase DB clock, `rowCreatedMs < params.runStartMs` intentionally refuses deletion and sets `cleanupFailed = true` rather than risking deletion of an older row.)*

### B4. No Unrelated Record Can Be Deleted — **PASS**

- Direct IDs (`lines 459–467`) are only added from authenticated test creations within the run and validated as UUIDs; idempotency keys (`line 471`) and titles (`line 525`) must embed the cryptographic per-run `runId` (`audit_${Date.now()}_${randomUUID().slice(0, 8)}`); ambiguous matches (`length > 1`) fail closed (`lines 491, 545`); `created_at` must be non-empty, finite, and `>= runStartMs`; and every `DELETE` is constrained by `id`, `website_id`, and `store_id` with `Prefer: return=representation` confirmation.
- Independent CRM customer cleanup (`cleanupVerifiedAuditCustomer`, `lines 302–424`) similarly requires an exact `(store_id, phone)` match with `length <= 1`, a full `runId`-scoped token or `VERIFIED_ACTION_REFCODE_RE` token (`lines 292–300, 319–327, 373–378`), non-empty finite `created_at >= runStartMs` (`lines 380–396`), and exact UUID + `store_id` `DELETE` confirmation (`lines 398–423`). No unrelated tenant or historical record can be deleted.

---

## Remaining Blocker Before Live Staging Execution

1. **Unpinned `STAGING_UPSTASH_REDIS_ALLOWED_HOST` (Concern A1 / A2):**
   - `STAGING_UPSTASH_REDIS_ALLOWED_HOST` is only operator-supplied (`scripts/verify_staging_business_modules_live.ts:766`). Because Upstash hostnames do not embed the Supabase project ref `rqmgnewipgqgmvzpbrfn`, an operator accidentally exporting Production Upstash credentials alongside `STAGING_UPSTASH_REDIS_ENV=staging` and the Production hostname in `STAGING_UPSTASH_REDIS_ALLOWED_HOST` would pass `validateStagingUpstashTarget()` and send Check 11 requests to Production Upstash Redis.
   - **Required Mitigation / Pre-Flight Condition:** Either pin the known Staging Upstash Redis hostname(s) in repository code (analogous to `AUTHORIZED_STAGING_HOST` and `APPROVED_STAGING_APP_HOSTS`), or ensure Staging verification is executed without `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (or after independent manual verification of the Staging Upstash endpoint before supplying `STAGING_UPSTASH_REDIS_ALLOWED_HOST`).
