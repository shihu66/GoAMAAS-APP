# GoAMAAS Blog RLS Hardening — Final Production Readiness Report

**Repository:** `shihu66/GoAMAAS-APP`  
**Target Production Supabase Ref:** `rqmgnewipgqgmvzpbrfn`  
**Target Table:** `public.website_blog_posts`  
**Subscription Table:** `public.subscribed_websites`  
**Baseline Evidence Provenance:** All pre-migration helper baselines (`public.can_author_website_blog(uuid)`, `public.is_website_publicly_live(uuid)`, and `public.is_website_subscription_active(uuid)`) come directly from **user-provided verified Production Supabase evidence**.  
**Primary SQL Files:**
1. `supabase/migrations/20261213_blog_rls_subscription_hardening.sql`
2. `supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql`
3. `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql`

---

## 1. Readiness Assessment Table

| Area | Status | Verified Scope & Exact Findings |
| :--- | :--- | :--- |
| **Forward migration** | `PASS` | `20261213_blog_rls_subscription_hardening.sql` executes atomically (`BEGIN; ... COMMIT;`), validates schema/types/`deployment_status` constraint/grants (`0.1`), all 11 original policies (`0.2`), immutable `can_author_website_blog(uuid)` (`0.3`), exact verified pre-hardening helper `prosrc` + metadata + ACLs + dependencies (`0.4`), replaces only the 2 subscription/live helpers (`1`) + 7 hardened policies (`2`), and asserts exact postflight parity (`3.1`, `3.2`). |
| **Rollback migration** | `PASS` | `20261213_blog_rls_subscription_hardening_rollback.sql` executes atomically (`BEGIN; ... COMMIT;`), verifies exact hardened helper `prosrc` bodies (`0.4`), `sql` languages, ACLs, dependencies, and 7 hardened policies (`0.2`) before dropping anything, restores both verified original Production helpers (`is_website_subscription_active` as `plpgsql` historical broken baseline referencing `next_billing_date`; `is_website_publicly_live` as `sql`) + all 11 original policies (`1`, `2`), and verifies exact original state in postflight (`3.1`, `3.2`). |
| **Helper baseline verification** | `PASS` | Resolved with user-provided verified Production evidence and embedded verbatim across all three SQL scripts (zero external GUC workaround required):<br>• `can_author_website_blog(uuid)` (`plpgsql`, `postgres`, `SECURITY DEFINER`, `STABLE`, `search_path=pg_catalog, public, pg_temp`, 4-role ACL) — immutable.<br>• `is_website_publicly_live(uuid)` (`sql`, `p_website_id`, `postgres`, `SECURITY DEFINER`, `STABLE`, `search_path`, 4-role ACL, exact pre-hardening `prosrc`).<br>• `is_website_subscription_active(uuid)` (`plpgsql`, `p_website_id`, `postgres`, `SECURITY DEFINER`, `STABLE`, `search_path`, 4-role ACL, exact **historical broken baseline** `prosrc` referencing `next_billing_date`). Hardened function removes `next_billing_date` and `current_period_end`. |
| **Dependency allowlist** | `PASS` | Strict `pg_depend` allowlists enforced identically across `hardening.sql` (`0.4`/`3.2`), `rollback.sql` (`0.4`/`3.2`), and `verify.sql` (`Check 9`) with `pg_identify_object`, `pg_policy`, `pg_proc`, `pg_rewrite`, `pg_trigger`, `pg_constraint`, and `pg_attrdef` joins. Permits only exact state-specific `website_blog_posts` policies (and `is_website_publicly_live -> is_website_subscription_active` in `HARDENED` state); aborts on rogue views, functions, or cross-table policies. |
| **ACL safety** | `PASS` | Zero automatic `REVOKE`/`GRANT` or ACL repair statements in `hardening.sql` or `rollback.sql`. Preflight and postflight fail closed on `NULL proacl`, `PUBLIC` execute, `WITH GRANT OPTION`, role/grantor mismatch, or `proacl` GUC snapshot drift using `COLLATE "C"` ordering; `can_author_website_blog(uuid)` is untouched. |
| **RLS policies** | `PASS` | Exact equality assertions (`policyname`, `permissive`, `cmd`, exact `roles`, normalized `qual`/`with_check`) enforced across all 11 original baseline policies and all 7 hardened policies, plus 20 runtime PGlite lifecycle tests (`TC-01`..`TC-20`). |
| **Read-only verification** | `PASS` | `20261213_blog_rls_subscription_hardening_verify.sql` executes zero DDL, DML, `GRANT`, `REVOKE`, `pg_authid`, or nested `PROCEDURE` statements; asserts both verified baseline (`24/0/0 PASS`) and hardened (`20/0/0 PASS`) states; preserves 3-state `FINAL STATUS` (`FAIL` / `INCOMPLETE` / `PASS`); keeps `[INVENTORY ONLY - NOT AN ASSERTION]` outside counters. |
| **Staging tests** | `PASS` | Executed all 3 suites locally against `@electric-sql/pglite` / Vitest-free `tsx` runner and saved verbatim logs in `supabase/tests/`:<br>• `scripts/test_blog_rls_hardening.ts` -> **33/33 PASS** (`supabase/tests/blog_rls_hardening_pglite_test.log`)<br>• `scripts/test_postgres_engine.ts` -> **10/10 PASS** (`supabase/tests/postgres_engine_pglite_test.log`)<br>• `scripts/test_blog_post_authorization_diagnostics.ts` -> **9/9 PASS** (`supabase/tests/blog_post_authorization_diagnostics_test.log`)<br>Live Staging & Production migration execution: **NOT RUN**. |
| **SQL static validation** | `PASS` | Verified read-only safety of `verify.sql`, zero `REVOKE`/`GRANT` in migrations, zero DDL/ACL targeting `can_author_website_blog(uuid)`, `BEGIN; ... COMMIT;` transaction framing, exact baseline & hardened constant parity across all 3 SQL scripts, zero `next_billing_date`/`current_period_end` in hardened helpers, plus `tsc --noEmit` and `vite build`. |
| **Documentation** | `PASS` | Synchronized `README.md`, `FINAL_BLOG_RLS_AUDIT.md`, `BLOG_RLS_PRODUCTION_EXECUTION_GUIDE.md`, `BLOG_RLS_STAGING_TEST_PLAN.md`, `SUPABASE_PRODUCTION_BLOG_RLS_AUDIT_AND_EXECUTION_GUIDE.md`, and `PRODUCTION_LIVE_SECURITY_VERIFICATION.md`. |

---

## 2. Where Exact Body Comparison & Preflight/Postflight Checks Are Implemented

Whitespace-normalized (`\r` stripped, `\s+` collapsed to single space, `btrim` applied — zero SQL logic changes) + `pg_get_functiondef` fallback for `BEGIN ATOMIC` functions is enforced across all three SQL scripts:

1. **Forward Migration (`supabase/migrations/20261213_blog_rls_subscription_hardening.sql`)**
   - **Preflight (`0.2`, `0.3`, `0.4`):**
     - `0.2`: Verifies all 11 original Production policies exactly before touching anything.
     - `0.3`: Verifies immutable `can_author_website_blog(uuid)` exact `prosrc`, owner, `plpgsql`, `SECURITY DEFINER`, `STABLE`, `search_path`, and 4-role `proacl`; snapshots GUC state.
     - `0.4`: Verifies `is_website_subscription_active(uuid)` (`plpgsql`, `p_website_id`, exact historical `next_billing_date` baseline `prosrc`) and `is_website_publicly_live(uuid)` (`sql`, `p_website_id`, exact pre-hardening `prosrc`), fail-closed 4-role ACLs, and strict `pg_depend` allowlist before any mutation.
   - **Postflight (`3.1`, `3.2`):**
     - `3.1`: Verifies exact 7 hardened policies (`names`, `PERMISSIVE`, `cmd`, `roles`, `qual`, `with_check`).
     - `3.2`: Verifies hardened `sql` helpers (`v_expected_sub_body` with zero `next_billing_date`/`current_period_end`, `v_expected_live_body`), preserved `proacl` GUC snapshots, strict hardened `pg_depend` allowlist, unchanged `can_author_website_blog(uuid)`, table RLS/grants, and `deployment_status` constraint.

2. **Rollback Migration (`supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql`)**
   - **Preflight (`0.1`–`0.4`):** Verifies table grants/RLS (`0.1`), all 7 hardened policies (`0.2`), untouched `can_author_website_blog(uuid)` (`0.3`), and exact hardened helper `prosrc` (`sql`, `p_website_id`, zero `next_billing_date`/`current_period_end`), ACLs, and hardened dependencies (`0.4`) before dropping anything.
   - **Restoration (`1`, `2`):** Restores exact verified original `is_website_subscription_active(uuid)` (`plpgsql`, historical broken baseline referencing `next_billing_date`) and `is_website_publicly_live(uuid)` (`sql`) preserving verified ACLs, drops the 7 hardened policies, and restores all 11 exact original Production policies.
   - **Postflight (`3.1`, `3.2`):** Verifies all 11 restored policies (`3.1`) and restored original helper metadata (`plpgsql`/`sql`, `p_website_id`), exact original `prosrc` bodies (`v_expected_baseline_sub_body` and `v_expected_baseline_live_body`), preserved `proacl` snapshots, strict baseline `pg_depend` allowlist, and untouched `can_author_website_blog(uuid)` (`3.2`).

3. **Read-Only Verification (`supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql`)**
   - **`Check 5a`–`5d`:** Asserts exact hardened definitions (`sql`, zero `next_billing_date`/`current_period_end`) when in `HARDENED (7 policies)` state, exact verified Production baselines (`plpgsql` historical `next_billing_date` baseline + `sql` live baseline) when in `BASELINE (11 policies)` state, and emits `[NOT ASSERTED]` in `INVALID / MIXED` state while reporting `FINAL STATUS = FAIL` (`v_fail > 0`).
   - **`Check 9`:** Enforces state-specific strict `pg_depend` allowlist separately from `[INVENTORY ONLY - NOT AN ASSERTION]`.

---

## 3. Executed Tests, Captured Logs & Production Status

### A. Locally Executed Tests (Actual Captured Outputs Saved)
1. **`npx tsx scripts/test_blog_rls_hardening.ts` (Isolated `@electric-sql/pglite`) — `33/33 PASS`**
   - Saved log: `supabase/tests/blog_rls_hardening_pglite_test.log`
   - Covers: `PRE-01` (`BASELINE (11 policies)`, `24/0/0 PASS`), `NEG-BASE-01` & `NEG-BASE-02`, `NEG-01`..`NEG-04`, `FWD-01` & `VER-02` (`HARDENED (7 policies)`, `20/0/0 PASS`), `VER-DEP` & `VER-MIX` (`FAIL`), `NEG-RBK`, `RBK-01` & `VER-03` & `RT-01` (exact `plpgsql`/`sql` baseline restoration + full round-trip), and `TC-01`..`TC-20` runtime RLS/subscription scenarios.
2. **`npx tsx scripts/test_postgres_engine.ts` (`@electric-sql/pglite`) — `10/10 PASS`**
   - Saved log: `supabase/tests/postgres_engine_pglite_test.log`
3. **`npx tsx scripts/test_blog_post_authorization_diagnostics.ts` — `9/9 PASS`**
   - Saved log: `supabase/tests/blog_post_authorization_diagnostics_test.log`
4. **Static SQL Validation (`10/10 PASS`), TypeScript (`npx tsc --noEmit` — `PASS`), and Production Build (`npm run build` — `PASS`)**.

### B. Production, Staging & Tooling Execution Status
- **Production read-only helper baseline `SELECT`:** `USER EXECUTED` (operator executed read-only inspection on Production `rqmgnewipgqgmvzpbrfn` and provided the verified helper baselines).
- **Production migration execution:** `NOT RUN`
- **Production write/mutation SQL:** `NOT RUN`
- **Staging SQL execution:** `NOT RUN`
- **Production migration applied:** `NO`
- **Git push/deployment:** `NOT RUN`
- **`psql`, `pg_format`, and `sqlfluff` CLI Linting:** `NOT RUN` (native CLI binaries are not installed in this container; SQL syntax and execution behavior were verified in PostgreSQL WASM via `@electric-sql/pglite`).

---

## 4. Final Verdict

**PRODUCTION REVIEW READY**
