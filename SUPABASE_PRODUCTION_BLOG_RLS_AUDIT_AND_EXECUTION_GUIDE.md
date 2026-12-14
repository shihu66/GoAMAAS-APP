# GoAMAAS Production Blog RLS Hardening — Audit & Execution Guide

**Target Production Project:** `rqmgnewipgqgmvzpbrfn`  
**Repository:** `shihu66/GoAMAAS-APP`  
**Target Table:** `public.website_blog_posts`  
**Subscription Table:** `public.subscribed_websites`  
**Immutable Function:** `public.can_author_website_blog(uuid)` (never altered, dropped, replaced, granted, or revoked)

---

## 1. Executive Summary & Audit Verdict
- **Verdict:** **`PRODUCTION REVIEW READY`** *(Verified Production helper baselines for `public.is_website_publicly_live(uuid)` and `public.is_website_subscription_active(uuid)` supplied from Production Supabase evidence are embedded across forward, rollback, and verification SQL. All 33/33 PGlite tests, 10/10 engine tests, 9/9 diagnostics tests, 10/10 static SQL invariants, TypeScript check, and Vite build pass locally.)*
- **Safety & Execution Posture:** Production read-only helper baseline `SELECT` was `USER EXECUTED` (supplying the exact verified baseline definitions); Production migration execution, Production write/mutation SQL, Staging SQL execution, and Git push/deployment are all `NOT RUN` (`Production migration applied: NO`), with zero unrelated application code changes.
- **Hardening Scope:** Tightens `public.website_blog_posts` RLS policies so merchant writes (`INSERT`, `UPDATE`, `DELETE`) require an active, paid, non-expired subscription on an approved deployment status (`deploying`, `ready`, `live`, `maintenance`, `provisioning`), public reads require `status = 'published'` and `deployment_status = 'live'` with an active paid subscription, and admin/owner oversight retains read-only visibility (`SELECT`) when subscriptions are inactive or suspended.

---

## 2. Hardening & Verification Guarantees
1. **Verified Helper Baselines & Immutable Guard:** `can_author_website_blog(uuid)` is verified verbatim against Production evidence and never modified. Forward preflight `0.4` verifies exact user-provided Production baselines for `is_website_subscription_active(uuid)` (`plpgsql`, `p_website_id`, historical broken baseline referencing `next_billing_date`) and `is_website_publicly_live(uuid)` (`sql`, `p_website_id`), snapshots original metadata/`proacl`/`pg_depend` into transaction-local GUCs, and aborts cleanly on any discrepancy before any mutation.
2. **Schema-Safe Hardened Helpers & Fail-Closed ACLs:** Hardened `is_website_subscription_active(uuid)` (`sql`) and `is_website_publicly_live(uuid)` (`sql`) enforce `payment_status = 'paid'`, `status IN ('active', 'grace_period')`, allowlisted `deployment_status` values, and `grace_period_end IS NOT NULL AND grace_period_end > NOW()`, with zero references to `next_billing_date` or `current_period_end`. Forward and rollback migrations perform **zero `REVOKE`/`GRANT` auto-repair**; preflight and postflight fail closed on `NULL` `proacl`, `PUBLIC` execute, `WITH GRANT OPTION`, or role/grantor mismatch, and assert zero `proacl` drift.
3. **Strict `pg_depend` Allowlist:** Forward (`0.4`/`3.2`), rollback (`0.4`/`3.2`), and `verify.sql` (`Check 9`) enforce strict state-specific `pg_depend` allowlists (`refclassid = 'pg_proc'::regclass`), permitting only verified `public.website_blog_posts` policies (and `is_website_publicly_live -> is_website_subscription_active` in `HARDENED` state). Any unexpected dependent view (`pg_rewrite`), function (`pg_proc`), policy, trigger, constraint, attrdef, or unclassified object aborts migrations and fails verification.
4. **Exact Policy & Exact Baseline Rollback Assertions:** Forward preflight (`11` original policies), forward postflight (`7` hardened policies), rollback preflight (`7` hardened policies + exact hardened `sql` helper `prosrc`), and rollback postflight (`11` restored original policies + restored verified `plpgsql`/`sql` helper baselines) assert exact attribute and expression equality.
5. **Read-Only Audit Diagnostics & 3-State Verdict:** `20261213_blog_rls_subscription_hardening_verify.sql` performs zero DDL/DML/`GRANT`/`REVOKE` operations, exposes `normalized_prosrc` in Query 2, keeps `[INVENTORY ONLY - NOT AN ASSERTION]` separate from counters, and emits `FINAL STATUS = FAIL | INCOMPLETE | PASS`.

---

## 3. Reproducible Local PGlite Verification Summary
Executed locally via `npx tsx scripts/test_blog_rls_hardening.ts` (**33/33 PASS**, log saved in `supabase/tests/blog_rls_hardening_pglite_test.log`), alongside `scripts/test_postgres_engine.ts` (**10/10 PASS**, `supabase/tests/postgres_engine_pglite_test.log`) and `scripts/test_blog_post_authorization_diagnostics.ts` (**9/9 PASS**, `supabase/tests/blog_post_authorization_diagnostics_test.log`):
- `PRE-01` (verified Production baseline): `BASELINE (11 policies)`, `TOTAL PASS = 24 | TOTAL FAIL = 0 | TOTAL NOT ASSERTED = 0 | FINAL STATUS = PASS` (with Check `5b` identifying the historical broken `next_billing_date` baseline).
- `NEG-BASE-01` / `NEG-BASE-02`: `hardening.sql` fails closed on helper body, language, or `p_website_id` parameter mismatch, and `verify.sql` reports `FAIL` on drifted baseline helpers.
- `NEG-01`..`NEG-04` + `FWD-01` + `VER-02`: negative policy/dependency/ACL/grant rejections, standalone forward commit (zero GUCs needed), `next_billing_date` removed, `verify.sql` `PASS (20/0/0)`.
- `VER-DEP` / `VER-MIX`: `verify.sql` emits `FINAL STATUS = FAIL` cleanly.
- `NEG-RBK` + `RBK-01` + `VER-03` + `RT-01`: negative rollback rejections (including tampered hardened `prosrc`), exact restoration of both `plpgsql`/`sql` original helpers + 11 policies (`verify.sql` `24/0/0 PASS`), and full round-trip back to `HARDENED` (`20/0/0 PASS`).
- `TC-01`..`TC-20`: all 20 RLS/subscription/role boundary tests pass cleanly.

---

## 4. Production Execution Sequence
1. Run `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql` (read-only baseline precheck on `rqmgnewipgqgmvzpbrfn`) and confirm `DETECTED STATE = BASELINE (11 policies) | TOTAL PASS = 24 | TOTAL FAIL = 0 | TOTAL NOT ASSERTED = 0 | FINAL STATUS = PASS`.
2. Execute `supabase/migrations/20261213_blog_rls_subscription_hardening.sql` (standalone atomic `BEGIN; ... COMMIT;`).
3. Re-execute `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql` and confirm `DETECTED STATE = HARDENED (7 policies) | TOTAL PASS = 20 | TOTAL FAIL = 0 | TOTAL NOT ASSERTED = 0 | FINAL STATUS = PASS`.
4. Keep `supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql` on standby for emergency full baseline restoration (note: restores original `plpgsql` `is_website_subscription_active` containing the historical `next_billing_date` defect).
