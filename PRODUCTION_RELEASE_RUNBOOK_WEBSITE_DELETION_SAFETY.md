# GoAMAAS Production Release Runbook — Website Deletion Safety & Findings 1–3

- **Repository:** `shihu66/GoAMAAS-APP`
- **Production Supabase Project Ref:** `rqmgnewipgqgmvzpbrfn` (`https://rqmgnewipgqgmvzpbrfn.supabase.co`)
- **Staging Supabase Project Ref:** `umiheyukaddfaupsyooh` (`https://umiheyukaddfaupsyooh.supabase.co`) — **DO NOT MIX**
- **Production App:** `https://app.amaas.xyz`
- **Staging App:** `https://staging.amaas.xyz`
- **Current Release Verdict:** **BLOCKED** pending: (1) manual read-only production baseline preflight on `rqmgnewipgqgmvzpbrfn`, (2) manual staging verification of the `20261221` `42703` patch, and (3) manual two-session PostgreSQL concurrency tests (`20261220_finding1_postgres_concurrency_tests.sql`) on staging.

> **Environment Isolation Warning:** On Supabase, `current_database()` is always `postgres` on every project and cannot distinguish production from staging. Confirm the project reference ID in the Supabase Dashboard URL/header (`rqmgnewipgqgmvzpbrfn` vs `umiheyukaddfaupsyooh`) before **every** SQL execution. Never run staging scripts against production or vice versa.

---

## 0. Change Inventory & Exclusions

### Production Application Files (Included)
- `api/admin-website-action.ts` — fail-closed `computeEffectiveDeleteTimeoutMs()` (30s min lease, 10s safety margin, 20s max timeout; rejects missing/null/NaN/Infinity), fail-closed `verifyStoragePathsGloballyViaRpc()` (requires finite `serverNow` and `leaseExpiresAt > serverNow` for non-empty `safeToDeletePaths`), `removeStorageObjectsBatch()`, `buildStorageCleanupRetryResponse()`, `buildDeleteRecordingOutcome()`, `40P01`/`55P03` → HTTP `409 CONCURRENT_MODIFICATION_RETRY`, Finding 2 ownerless zero-path recording skip, Finding 3 cleanup-recording failure handling.
- `src/lib/supabase.ts` — forwards `staleLeaseRejected` and `rejectedReservationPaths` in both `adminDeleteSubscribedWebsiteInDb` and `adminRetryWebsiteStorageCleanupInDb`; parses `abortedReferencePaths`, `postDeleteReferencedPaths`, and `hasPostDeleteDanglingReferences`.
- `src/lib/storageCleanupFeedback.ts` — ensures `staleLeaseRejected`, `rejectedReservationPaths`, `failedStoragePaths`, `manualReviewAssetPaths`, `concurrentReferenceConflicts`, non-empty `storageCleanupWarning`, and recording failures never render `tone: 'success'`; hides Retry when no retryable/manual-review work remains (and on `CLEANUP_JOB_NOT_FOUND`).
- `src/pages/admin/AdminDashboardPage.tsx` — distinguishes pre-delete aborted reservations (`Deletion Aborted — Object Preserved`, amber) from post-delete dangling references (`Dangling Post-Delete Reference`, rose) and hides Retry when `showRetryButton === false`.
- `src/types/index.ts` — types for fencing fields and dangling-reference alerts.

### Environment / Build Config Note (Action Required on `main`)
- `.env.staging` (explicitly un-ignored in `.gitignore`) and `staging.config.json` contain the staging Supabase URL (`umiheyukaddfaupsyooh`) and public `sb_publishable_*` key (no secret keys).
- On `main` with `VERCEL_ENV=production` or `VERCEL_GIT_COMMIT_REF=main`, `scripts/vercel-build.mjs` and `vite.config.ts` set `isProductionBranch = true` / `isMainOrProduction = true` and **do not** load `.env.staging` or `staging.config.json`.
- **Risk:** Any non-`main` preview build or local `vite build` without `VERCEL_ENV=production` will automatically select staging mode. Before releasing to `app.amaas.xyz`, confirm Vercel Production env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_ENV=production`, `SUPABASE_SERVICE_ROLE_KEY`) all belong exclusively to `rqmgnewipgqgmvzpbrfn`, and confirm the build log prints `supabaseProjectRef=rqmgnewipgqgmvzpbrfn, isStaging=false`.
- Note: `api/admin-website-action.ts` allows CORS origin `https://staging.amaas.xyz` alongside `https://app.amaas.xyz`, `https://amaas.xyz`, and `https://www.amaas.xyz`. Confirm whether you want `staging.amaas.xyz` retained in production CORS or restricted per environment before release (left unchanged to avoid altering existing shared API behavior without approval).

### Obsolete / Staging-Only / Audit Files (DO NOT Execute on Production)
- `proposed_migrations/staging_business_modules_test_fixtures*.sql` — staging test fixtures only.
- `proposed_migrations/20261220_finding1_postgres_concurrency_tests.sql` — staging two-session concurrency runbook only (creates/deletes synthetic rows).
- `proposed_migrations/20261217_*`, `20261218_*verify.sql`, `20261218_*audit*.sql`, `20261219_*audit*.sql`, `20261219_*preflight.sql`, `20261219_*post_verify.sql`, `20261220_*preflight.sql`, `20261220_*post_verify.sql`, `20261220_*audit*.sql`, `20261221_fix_finding1_storage_lock_order_alias_preflight.sql`, `20261221_fix_finding1_storage_lock_order_alias_post_verify.sql` — historical/staging-labeled scripts.
- `proposed_migrations/20261122_admin_permanent_website_deletion.sql` & `20261123_admin_permanent_website_deletion.sql` — superseded historical baselines (never re-run blindly over newer state).
- `supabase/migrations/20261213_blog_rls_subscription_hardening*.sql` — separate Blog RLS package (`NOT RUN` on production; track independently).

---

## 1. Required Production Preflight (Strictly Read-Only)

Open the Supabase SQL Editor for **`rqmgnewipgqgmvzpbrfn`** (confirm ref in URL!).
1. Execute `proposed_migrations/20261221_prod_website_deletion_safety_preflight.sql`.
2. Archive the complete output of `PR0`–`PR6` **plus** capture a backup of all currently installed function definitions:
   ```sql
   SELECT
     p.oid::regprocedure AS sig,
     pg_catalog.pg_get_functiondef(p.oid) AS def
   FROM pg_catalog.pg_proc p
   JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
       'guard_reserved_storage_paths',
       'admin_verify_storage_paths_for_deletion',
       'admin_record_website_storage_cleanup_result',
       'admin_permanently_delete_website',
       'admin_delete_subscribed_website',
       'admin_get_pending_website_storage_cleanups',
       'admin_get_website_storage_cleanup_job'
     )
   ORDER BY 1;
   ```
3. Check `PR5_overall_production_preflight_verdict.verdict`:
   - If **`BLOCKED`**: **STOP IMMEDIATELY.** Do not execute any migration. Reconcile the exact drifted function/schema/ACL against the archived backup first.
   - If **`ALREADY_FULLY_PATCHED_20261221`**: Skip database migrations and verify `20261221_prod_website_deletion_safety_post_verify.sql` returns `PV5 = PASS`.
   - Otherwise, follow **only** the exact matching migration sequence in Section 2.

---

## 2. Exact Database Migration Execution Order (Production `rqmgnewipgqgmvzpbrfn`)

> **CRITICAL:** Pause or avoid admin website deletions during the migration window. **Never** leave the database resting on `20261220` alone — `20261220` contains two PostgreSQL `42703` runtime bugs in `admin_verify_storage_paths_for_deletion` and `admin_record_website_storage_cleanup_result` until `20261221` runs immediately after it.
>
> All historical migration files (`20261218`–`20261221`) are preserved verbatim. They contain fail-closed `$preflight$` / `$post_assert$` guards inside `BEGIN; ... COMMIT;` and have **no** runtime dependency on `umiheyukaddfaupsyooh` (staging project refs appear only in header comments / display text).

Execute **in exact order**, starting from the state reported by `PR5`:

1. *(Only if `PR5 = READY_FOR_20261218_THEN_20261219_THEN_20261220_THEN_20261221`)*
   `proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql`
   - Baseline required: `admin_permanently_delete_website` = `d130afb3...`
   - Produces: `2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220`
   - *(Note: Run Block 2 only after Block 1 passes.)*

2. *(If `legacy_delete_rpc_status = LEGACY_STUB_PENDING` and approved for production)*
   `proposed_migrations/20261218_staging_disable_legacy_admin_delete_website_rpc.sql`
   - Replaces legacy `public.admin_delete_subscribed_website(uuid)` with the `20261123` fail-closed `SECURITY INVOKER` stub (`b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99`) and revokes `PUBLIC`/`anon`/`authenticated` `EXECUTE`.

3. *(If `PR5` requires `20261219` — Finding 2 ownerless cleanup persistence)*
   `proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence.sql`
   - Baselines required: `delete` = `2ca3ddf1...`, `record` = `5f13165e...`
   - Schema change: `ALTER TABLE public.website_deletion_storage_cleanups ALTER COLUMN owner_user_id DROP NOT NULL;`
   - Produces: `delete` = `622dc127...`, `record` = `2823d7c8...`

4. *(If `PR5` requires `20261220` — Finding 1 reservation expiry & token fencing)*
   `proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing.sql`
   - Baselines required: all 6 post-`20261219` digests + nullable `owner_user_id` + 3-state status CHECK + 0 user triggers on `website_deletion_storage_cleanups`.
   - Creates partial index `idx_storage_deletion_reservations_watched_lower`.
   - **IMMEDIATELY proceed to Step 5 before resuming traffic.**

5. *(REQUIRED whenever `20261220` is applied — fixes both `42703` runtime bugs)*
   `proposed_migrations/20261221_fix_finding1_storage_lock_order_alias.sql`
   - Baselines required: `verify` = `3670d90c...`, `record` = `c11a738f...`
   - Produces: `verify` = `2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e`, `record` = `39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e`.
   - Re-aligns owner, enforces `service_role`-only ACLs, asserts `\s*` pinned `search_path`, and executes `NOTIFY pgrst, 'reload schema';`.

---

## 3. Exact Production Post-Verification

Immediately after Step 5 on **`rqmgnewipgqgmvzpbrfn`**:
1. Run `proposed_migrations/20261221_prod_website_deletion_safety_post_verify.sql` (strictly read-only).
2. Confirm **every** check passes:
   - `PV1_all_7_functions_and_security`: all 7 rows `status = 'PASS'` (explicitly includes `search_path_ok = true`, `acl_ok = true`, `owner_ok = true`, `secdef_ok = true`, `volatility_ok = true`, `order_by_fix_ok = true`).
   - `PV2_finding1_and_finding2_markers`: `status = 'PASS'`.
   - `PV3_schema_index_rls_acls`: `status = 'PASS'`.
   - `PV4_overload_check`: `unexpected_overload_count = 0`, `status = 'PASS'`.
   - `PV5_overall_production_post_verify_verdict`: `passed_functions = 7`, `expected_functions = 7`, **`verdict = 'PASS'`**.
   - Archive `PV6_reservation_health_summary` for post-release monitoring.
3. If **any** row returns `BLOCKED`: **DO NOT deploy the application**; stop and follow Section 6.

---

## 4. Application Deployment Order

Deploy the application **only after** `PV5_overall_production_post_verify_verdict = 'PASS'`.
1. Verify Vercel Production environment variables (Project Settings → Environment Variables → **Production** scope only):
   - `VITE_SUPABASE_URL` = `https://rqmgnewipgqgmvzpbrfn.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = production publishable/anon key from `rqmgnewipgqgmvzpbrfn` (never `service_role` or `sb_secret_*`)
   - `VITE_SUPABASE_ENV` = `production`
   - `SUPABASE_SERVICE_ROLE_KEY` = production server-only secret key from `rqmgnewipgqgmvzpbrfn`
2. Merge/release to `main` (manual operator action — do not push from automation).
3. Inspect Vercel build logs to confirm:
   `[vite-config] ... isStaging=false, gitBranch=main, vercelEnv=production, supabaseProjectRef=rqmgnewipgqgmvzpbrfn`
4. Confirm `https://app.amaas.xyz` renders **without** the amber `StagingBanner`.

---

## 5. Post-Deployment Smoke Tests (Production `https://app.amaas.xyz`)

1. Public storefront loads with HTTP 200 and zero console/network errors referencing `umiheyukaddfaupsyooh`.
2. Admin Dashboard (`/admin`) loads with AAL2 MFA enforcement intact and `Storage Cleanup & Reference Alerts` renders cleanly (no `42703` or `500` errors from `list_storage_cleanups`).
3. Do **not** delete real merchant sites for testing. If a synthetic internal test website exists in production, verify deletion and retry with ≥1 exclusive Storage object, then re-run `PV6_reservation_health_summary` to verify clean `deleted` counts and `0` unexpected `expired_reserved` / `post_delete_dangling`.
4. Confirm no HTTP 500s or `42703` errors appear in Vercel / Supabase Postgres logs for `admin_verify_storage_paths_for_deletion` or `admin_record_website_storage_cleanup_result`.

---

## 6. Rollback & Stop Conditions

### Immediate Stop Conditions (Do Not Proceed)
- `PR5` returns `BLOCKED` or any function shows `UNEXPECTED_DRIFT`.
- Any migration throws inside `BEGIN; ... COMMIT;` (transaction auto-rolls back; do not retry blindly).
- `PV5` returns `BLOCKED` or any `PV1`–`PV4` check fails.
- Vercel build log shows `isStaging=true` or `supabaseProjectRef=umiheyukaddfaupsyooh` on a production build.
- Any `42703`, `403`, or `500` spike appears on `/api/admin-website-action` after deployment.

### Rollback Strategy
- **Never** run `ALTER TABLE public.website_deletion_storage_cleanups ALTER COLUMN owner_user_id SET NOT NULL;` (breaks Finding 2 and fails if ownerless rows exist).
- **Never** drop `public.storage_deletion_reservations` or delete `referenced_aborted` / `deleted` audit rows.
- If a regression occurs in `20261221` after commit, prefer fixing forward; if emergency rollback is required, restore **both** the matching application deployment **and** the exact archived pre-change function definitions from Section 1 Step 2 inside a single transaction (`BEGIN; ... COMMIT;`), re-align ownership to `public.payment_requests` owner, re-apply `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;`, and send `NOTIFY pgrst, 'reload schema';`.
- See `proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_rollback_note.md` and `proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing_rollback_note.md` for full per-step rollback details.
