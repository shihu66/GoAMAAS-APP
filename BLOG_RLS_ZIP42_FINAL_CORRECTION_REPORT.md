# GoAMAAS Blog RLS Hardening — ZIP 42 Final Correction Report

**Repository:** `shihu66/GoAMAAS-APP`  
**Target Production Supabase Ref:** `rqmgnewipgqgmvzpbrfn`  
**Target Table:** `public.website_blog_posts`  
**Subscription Table:** `public.subscribed_websites`  
**Primary SQL Files Audited & Corrected:**
1. `supabase/migrations/20261213_blog_rls_subscription_hardening.sql`
2. `supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql`
3. `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql`

---

## 1. Defects Corrected in ZIP 42

| Issue | Defect in ZIP 42 Input | Exact Correction Applied | Target Files & Sections |
| :--- | :--- | :--- | :--- |
| **Issue 1 — Dependency Preflight Allowlist** | Forward preflight `0.4` included a broad `OR (d.classid = 'pg_proc'::regclass)` branch, allowing any arbitrary function referencing the helper functions to bypass preflight; `verify.sql` only inventoried dependencies as `[NOT ASSERTED]`. | Replaced broad `pg_proc` bypass with a strict `pg_depend` allowlist (`refclassid = 'pg_proc'::regclass AND refobjid = helper_oid`) verifying exact schema and object identity (`pg_identify_object`, `pg_policy`, `pg_proc`, `pg_rewrite`, `pg_trigger`, `pg_constraint`, `pg_attrdef`). Only verified `public.website_blog_posts` policies and `public.is_website_publicly_live(uuid) -> public.is_website_subscription_active(uuid)` are permitted; any unexpected function, view/rule, policy, trigger, constraint, or unclassified object aborts migrations and fails `verify.sql` Check 9. | `hardening.sql` (`0.4`, `3.2`); `rollback.sql` (`0.4`, `3.2`); `verify.sql` (`Check 9` separated from `[INVENTORY ONLY - NOT AN ASSERTION]`) |
| **Issue 2 — Remove Unsafe Helper ACL Auto-Repair** | Both `hardening.sql` (`1.3`) and `rollback.sql` (`1`) conditionally executed `REVOKE ALL` / `GRANT EXECUTE` to auto-repair helper ACLs instead of failing closed. | Deleted all helper `REVOKE` and `GRANT` statements from both migration scripts. Added fail-closed preflight (`0.4`) and postflight (`3.2`) checks inspecting `proowner`, `proacl` (`NULL` fails closed with effective `acldefault('f', proowner)` details), `grantee = 0` (`PUBLIC`), `is_grantable`, exact grantors, and `COLLATE "C"` sorted ACLs. `CREATE OR REPLACE FUNCTION` preserves verified ACLs, proved via GUC `proacl` snapshots. `can_author_website_blog(uuid)` remains completely untouched. | `hardening.sql` (`0.4`, `1`, `3.2`); `rollback.sql` (`0.4`, `1`, `3.2`); `verify.sql` (`4b`, `5a`, `5c`) |
| **Issue 3 — Honest 3-State `FINAL STATUS` in `verify.sql`** | Previous `verify.sql` computed `CASE WHEN v_fail = 0 THEN 'PASS' ELSE 'FAIL' END`, falsely reporting `PASS` when `[NOT ASSERTED]` checks were present, and treated dependency checks as `[NOT ASSERTED]`. | Implemented strict 3-state `FINAL STATUS`: `FAIL` when `v_fail > 0`, `INCOMPLETE` when `v_fail = 0 AND v_not_asserted > 0`, and `PASS` only when `v_fail = 0 AND v_not_asserted = 0`. Added `TOTAL PASS`, `TOTAL FAIL`, `TOTAL NOT ASSERTED`, `FINAL STATUS`, converted Check 9 to a strict dependency allowlist assertion, and kept `[INVENTORY ONLY - NOT AN ASSERTION]` and Query 4 strictly out of assertion counters. | `verify.sql` (`Check 5b`, `Check 5d`, `Check 7`, `Check 9`, Summary block, Query 4) |
| **Issue 4 — Cross-File Metadata & Baseline Symmetry** | Minor asymmetry across scripts on `search_path`, language checks, helper return type checks, and rollback table privilege checks. | Aligned all three SQL files to assert exact helper `ret_type = 'boolean'`, `owner = 'postgres'`, `lang_name = 'sql'` (postflight / hardened state), `SECURITY DEFINER`, `STABLE`, `search_path = pg_catalog, public, pg_temp`, exact 4-role `proacl`, immutable `can_author_website_blog(uuid)` body/metadata/ACL, exact 11/7 policies, table `relacl` (`PUBLIC=none`, `anon=SELECT`, `authenticated=CRUD`, `service_role/postgres=ALL`, zero unexpected grantees), `relrowsecurity = true`, and `relforcerowsecurity = false`. | `hardening.sql` (`0.1`–`3.2`); `rollback.sql` (`0.1`–`3.2`); `verify.sql` (`Checks 1`–`9`) |

---

## 2. Local Verification Summary (`@electric-sql/pglite` & Static Audit)

All executable tests ran exclusively against an isolated local in-process `@electric-sql/pglite` PostgreSQL instance:
- **`verify.sql` 3-State Matrix:**
  - Pre-hardening legacy baseline (`next_billing_date` helper): `TOTAL PASS = 23`, `TOTAL FAIL = 0`, `TOTAL NOT ASSERTED = 1`, `FINAL STATUS = INCOMPLETE` (`Check 9 = PASS`).
  - Hardened state (after `hardening.sql`): `TOTAL PASS = 20`, `TOTAL FAIL = 0`, `TOTAL NOT ASSERTED = 0`, `FINAL STATUS = PASS`.
  - Post-rollback baseline (after `rollback.sql`): `TOTAL PASS = 24`, `TOTAL FAIL = 0`, `TOTAL NOT ASSERTED = 0`, `FINAL STATUS = PASS`.
  - Unexpected dependent view (`CREATE VIEW ...`) on hardened state: `TOTAL PASS = 19`, `TOTAL FAIL = 1`, `TOTAL NOT ASSERTED = 0`, `FINAL STATUS = FAIL` (`Check 9 = FAIL`).
  - Corrupted/mixed policy set: `TOTAL PASS = 9`, `TOTAL FAIL = 7`, `TOTAL NOT ASSERTED = 3`, `FINAL STATUS = FAIL` (correctly `FAIL`, never `INCOMPLETE`).
- **Issue 1 Dependency Allowlist Negative & Positive Tests:**
  - Positive `BEGIN ATOMIC` `public.is_website_publicly_live(uuid) -> public.is_website_subscription_active(uuid)` `pg_proc` edge: permitted and migrated cleanly to `FINAL STATUS = PASS`.
  - Negative forward preflight tests: rejected unexpected `VIEW` (`pg_rewrite`) on either helper, unexpected `BEGIN ATOMIC` `pg_proc` function (`rogue_helper_dep`), and cross-table `pg_policy` cleanly.
  - Negative rollback preflight test: rejected unexpected `VIEW` (`pg_rewrite`) before dropping any policy.
- **Issue 2 Fail-Closed ACL Tests (Forward & Rollback):**
  - Forward preflight rejected `NULL proacl` cleanly (with `proacl` verified unmodified after abort), missing `anon` execute, and `PUBLIC` execute.
  - Rollback preflight rejected `PUBLIC` execute, `WITH GRANT OPTION`, and unexpected `GRANT INSERT ... TO anon` on `public.website_blog_posts`.
- **Runtime RLS & Boundary Tests:**
  - Verified exact expiry boundary `grace_period_end = NOW()` returns `FALSE`, `anon`/`stranger`/`inactive_member`/`active_member`/`admin`/`service_role` access matrix, and clean `Forward -> Rollback -> Forward` round-trip.

---

## 3. Limitations & Live Safety Boundaries

1. **Zero Live Database Execution:** No SQL was executed against Supabase Production (`rqmgnewipgqgmvzpbrfn`) or Staging; no network connections, Supabase deployments, or Git operations were performed.
2. **Engine Scope Distinction:** Verification ran in `@electric-sql/pglite` (WASM PostgreSQL) plus static grep/repo checks (`psql`, `pg_format`, and `sqlfluff` binaries are not installed in this container). Real Production catalog state can only be confirmed when an authorized engineer executes `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql` manually in the Supabase Production SQL Editor.
3. **Intentional Partial Rollback:** Restoring the broken legacy `next_billing_date` reference in `is_website_subscription_active(uuid)` is intentionally omitted in rollback so the restored 11 original Production policies do not fail with column-not-found runtime errors.

---

## 4. Final Production Readiness Superseding Update

This ZIP 42 report is superseded by `BLOG_RLS_FINAL_PRODUCTION_READINESS_REPORT.md`:
- User-provided verified Production baselines (`is_website_publicly_live(uuid)` and historical `next_billing_date` `plpgsql` `is_website_subscription_active(uuid)`) are now embedded across `hardening.sql` (`0.4`), `rollback.sql` (`1`/`3.2`), and `verify.sql` (`5b`/`5d`).
- Automated PGlite tests (`scripts/test_blog_rls_hardening.ts`) pass **33/33** (standalone forward, exact baseline rollback, round-trip, negative fail-closed checks, and 20 RLS scenarios).
- **Current Verdict:** **`PRODUCTION REVIEW READY`** (live remote Supabase SQL execution remains pending manual Production operator run).

