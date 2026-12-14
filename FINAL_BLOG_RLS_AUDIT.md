# Final Blog RLS Hardening Audit Report

**Repository:** `shihu66/GoAMAAS-APP`  
**Target Production Project:** Supabase Ref `rqmgnewipgqgmvzpbrfn`  
**Target Table:** `public.website_blog_posts`  
**Subscription Table:** `public.subscribed_websites`  
**Final Readiness Verdict:** `PRODUCTION REVIEW READY` (see `BLOG_RLS_FINAL_PRODUCTION_READINESS_REPORT.md` for full table, executed local tests, and live NOT RUN scope)

---

## 1. Summary of Verified Engineering Controls

| Audit Area | Root Cause / Requirement | Implementation in Target SQL | Verification Scope |
| :--- | :--- | :--- | :--- |
| **Immutable Function Protection (`can_author_website_blog`)** | Any DDL or grant/revoke risks breaking dependencies or changing owner/ACL. | Zero statements modify `can_author_website_blog(uuid)`. Forward preflight (`0.3`), rollback preflight (`0.3`), `verify.sql` (`Check 4`), and postflight GUC snapshots assert exact owner (`postgres`), language (`plpgsql`), `SECURITY DEFINER`, `STABLE`, `search_path` (`pg_catalog, public, pg_temp`), 4-role `proacl`, and exact normalized Production `prosrc`. | Verified in `scripts/test_blog_rls_hardening.ts` |
| **Verified Pre-Migration Helper `prosrc` Baselines** | Preflight must match exact live Production helper definitions (`is_website_subscription_active` & `is_website_publicly_live`) before mutation. | Verified Production baselines from user-provided Supabase evidence embedded identically in `hardening.sql` (`0.4`), `rollback.sql` (`1`, `3.2`), and `verify.sql` (`5b`, `5d`). Enforces `plpgsql`/`sql` languages, `p_website_id` argument name, and fail-closed body comparison before any DDL/policy change. | Verified fail-closed in `NEG-BASE-01` & `NEG-BASE-02` |
| **Schema-Safe Hardened Helpers & Expiry Boundary** | Original `is_website_subscription_active` is a historical broken `plpgsql` baseline referencing `next_billing_date` / `current_period_end`; original `is_website_publicly_live` allowed `NULL` or `grace_period_end = NOW()`. | Hardened `is_website_subscription_active(uuid)` (`sql`) enforces `payment_status = 'paid'`, `status IN ('active', 'grace_period')`, allowlisted `deployment_status`, and `grace_period_end IS NOT NULL AND grace_period_end > NOW()`, with zero `next_billing_date`/`current_period_end` references. Hardened `is_website_publicly_live(uuid)` requires `deployment_status = 'live'` plus active subscription. | Verified in `FWD-01` & `TC-01`..`TC-20` (`grace_period_end = NOW()` fail-closed) |
| **Policy Exactness (`11` Baseline / `7` Hardened)** | Policy checks must validate exact names, `PERMISSIVE`, `cmd`, exact `roles`, and normalized `qual`/`with_check`. | Exact checks across forward (`0.2`/`3.1`), rollback (`0.2`/`3.1`), and `verify.sql` (`Check 2` & `Check 3`). Rollback restores all 11 original Production policies without simplification. | Verified in `NEG-01`, `FWD-01`, `RBK-01`, `RT-01` |
| **Exact Rollback Verification & Historical Baseline Warning** | Rollback must verify hardened state before dropping anything and restore verified original baselines accurately. | Rollback `0.4` verifies exact hardened `prosrc` bodies (`language = sql`), ACLs, and dependencies before dropping anything. Section `1` restores both exact original Production helpers (`is_website_subscription_active` `plpgsql` historical `next_billing_date` baseline + `is_website_publicly_live` `sql`) and `3.2` asserts exact restored baselines, preserved ACLs, and strict `pg_depend` allowlists. | Verified in `NEG-RBK`, `RBK-01`, `VER-03`, `RT-01` |
| **Strict Helper `pg_depend` Allowlist** | Broad `pg_proc` bypass could miss unexpected functions, views, triggers, or cross-table policies. | Uniform strict `pg_depend` allowlist (`hardening.sql` `0.4`/`3.2`, `rollback.sql` `0.4`/`3.2`, `verify.sql` `Check 9`) with `pg_policy`, `pg_proc`, `pg_rewrite`, `pg_trigger`, `pg_constraint`, and `pg_attrdef` joins. | Verified in `NEG-02a/b/c`, `VER-DEP` |
| **Fail-Closed Helper ACL Enforcement** | Silent `REVOKE`/`GRANT` auto-repair masks drift or `NULL` `proacl` defaults. | Zero `REVOKE`/`GRANT` statements in migrations. Fails closed on `NULL proacl`, `PUBLIC`, `WITH GRANT OPTION`, or role/grantor drift, using `COLLATE "C"` ordering and GUC `proacl` drift assertions. | Verified in `NEG-03`, `NEG-RBK` |
| **Read-Only 3-State Verification** | `[NOT ASSERTED]` or mixed states must never report `PASS`. | Single `DO $$ ... END $$;` + 4 read-only queries (`Query 2` includes `normalized_prosrc`). Reports `FAIL` (`v_fail > 0`), `INCOMPLETE` (`v_fail = 0 AND v_not_asserted > 0`), or `PASS` (`v_fail = 0 AND v_not_asserted = 0`). | Verified in `PRE-01`, `VER-02`, `VER-03`, `VER-DEP`, `VER-MIX` |

---

## 2. Production Execution & Safety Status

- **Production read-only helper baseline `SELECT`:** `USER EXECUTED` (operator verified baseline definitions supplied).
- **Production migration execution:** `NOT RUN`
- **Production write/mutation SQL:** `NOT RUN`
- **Staging SQL execution:** `NOT RUN`
- **Production migration applied:** `NO`
- **Git push/deployment:** `NOT RUN`
