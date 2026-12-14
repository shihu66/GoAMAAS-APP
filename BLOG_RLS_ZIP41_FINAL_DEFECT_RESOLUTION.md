# Blog RLS Hardening — Final Engineering Defect Resolution Ledger

**Project:** GoAMAAS (`shihu66/GoAMAAS-APP`)  
**Target Production Supabase Ref:** `rqmgnewipgqgmvzpbrfn`  
**Target SQL Files:**
1. `supabase/migrations/20261213_blog_rls_subscription_hardening.sql`
2. `supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql`
3. `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql`

---

## 1. Confirmed Defects Addressed in This Pass

1. **Exact 11 Original Policy Preflight & Rollback Restoration**
   - Forward preflight (`0.2`), Rollback restoration (`2`), and Rollback postflight (`3.1`) compare and restore all 11 exact original Production policies (`policyname`, `permissive = 'PERMISSIVE'`, `cmd`, exact `roles` equality, normalized `qual`, and normalized `with_check`).
   - Specifically restored without simplification or `can_author_website_blog()` shortcuts:
     - `Blog posts owner delete policy`
     - `Blog posts owner insert policy`
     - `Blog posts owner read policy` (`TO authenticated` only)
     - `Blog posts owner update policy`
     - `Blog posts public published select policy`
2. **Exact Verification & Non-Modification of `public.can_author_website_blog(uuid)`**
   - Zero executable statements modify, alter, drop, replace, revoke, or grant on `can_author_website_blog(uuid)`.
   - Verified in forward preflight (`0.3`), rollback preflight (`0.3`), `verify.sql` (`Check 4`), and postflight GUC snapshots: owner `postgres`, language `plpgsql`, `SECURITY DEFINER = true`, volatility `STABLE`, `search_path = pg_catalog, public, pg_temp`, exact 4-grantee `proacl`, and normalized full `prosrc` body.
3. **Exact Hardened Policy Postflight & Rollback Preflight (`7` Policies)**
   - Both Forward postflight (`3.1`) and Rollback preflight (`0.2`) assert exact names, `PERMISSIVE`, `cmd`, exact `roles`, and normalized `qual` / `with_check` (including `'true'` / `'true'` on `Service Role Full Access Blog Posts`).
4. **Deterministic ACL Comparison Sorting (`COLLATE "C"`)**
   - Fixed `array_agg(pg_catalog.format(...) ORDER BY 1)` where PostgreSQL sorted by constant `1` rather than alphabetical grantee name. Replaced with explicit `COLLATE "C"` ordering across grantee, privilege type, and grantor in all three SQL files.
5. **Read-Only Verification Script Compliance**
   - Rewrote `20261213_blog_rls_subscription_hardening_verify.sql` as a single standard `DO $$ ... END $$;` block + 4 trailing read-only `SELECT`s with zero DDL, DML, `GRANT`, `REVOKE`, nested `PROCEDURE`, `pg_authid`, or tautological `>= 0` assertions.
6. **PL/pgSQL Exception Formatting Safety**
   - Aligned `RAISE EXCEPTION` placeholder counts with argument counts across forward and rollback policy mismatch error branches.
7. **Intentional Partial Rollback Documentation**
   - Clearly documented in both `rollback.sql` and execution guides that helper functions retain schema-safe SQL bodies rather than restoring broken references to nonexistent `subscribed_websites.next_billing_date`.

---

## 2. Independent Local Verification Results (`@electric-sql/pglite`)

- **Live Database Execution:** **NONE** (no remote connections to Production or Staging were made).
- **Local PGlite Test Runs:**
  - `verify.sql` on Baseline (default & restricted `pg_catalog` `search_path`): `state=BASELINE (11 policies) pass=22 fail=0 na=2` (`FINAL STATUS = PASS`)
  - Negative Forward Preflight Checks (`5/5` rejected cleanly: role drift, expression drift, `can_author_website_blog` ACL drift, unexpected policy, unexpected table grant)
  - Forward Migration Execution + `verify.sql`: `state=HARDENED (7 policies) pass=19 fail=0 na=1` (`FINAL STATUS = PASS`)
  - 20 End-to-End RLS & Lifecycle Scenarios (owner/store-owner/active-member/invited-member/stranger/admin/anon/`service_role`, `grace_period_end = NOW()` exact fail-closed boundary, `NULL` & invalid deployment states, and negative `UPDATE ... WITH CHECK` checks): `20/20 PASS`
  - Negative Rollback Preflight Check + Clean Rollback + `verify.sql`: `state=BASELINE (11 policies) pass=23 fail=0 na=1` (`FINAL STATUS = PASS`)
  - Round-Trip (`Forward -> Rollback -> Forward`): `PASS`
  - Existing Repo PostgreSQL Security Engine Suite (`scripts/test_postgres_engine.ts`): `10/10 PASS`

---

## 3. ZIP 42 Superseding Final Corrections (Current Release)

Superseded by `BLOG_RLS_ZIP42_FINAL_CORRECTION_REPORT.md` with four additional hardening fixes verified in `@electric-sql/pglite`:
1. **Strict `pg_depend` Allowlists:** Removed broad `pg_proc` bypass in `hardening.sql` (`0.4`/`3.2`), `rollback.sql` (`0.4`/`3.2`), and `verify.sql` (`Check 9`); rejects unexpected views (`pg_rewrite`), functions (`pg_proc`), policies (`pg_policy`), triggers, constraints, and unclassified objects while preserving verified `is_website_publicly_live(uuid) -> is_website_subscription_active(uuid)` edges.
2. **Fail-Closed Helper ACL Enforcement:** Removed silent `REVOKE ALL` / `GRANT EXECUTE` repair from `hardening.sql` and `rollback.sql`; aborts cleanly on `NULL` `proacl`, `PUBLIC` execute, `WITH GRANT OPTION`, or role/grantor mismatch, and asserts zero `proacl` drift via GUC snapshots.
3. **Exact 3-State `verify.sql` Verdict:** Enforces `FINAL STATUS = FAIL` (`v_fail > 0`), `INCOMPLETE` (`v_fail = 0 AND v_not_asserted > 0`), or `PASS` (`v_fail = 0 AND v_not_asserted = 0`), with `[INVENTORY ONLY - NOT AN ASSERTION]` kept strictly outside assertion counters.
4. **Updated Local PGlite Counts:** Legacy Baseline `pass=23, fail=0, not_asserted=1 (INCOMPLETE)` | Hardened `pass=20, fail=0, not_asserted=0 (PASS)` | Post-Rollback `pass=24, fail=0, not_asserted=0 (PASS)` | Unexpected Dependent View `pass=19, fail=1, not_asserted=0 (FAIL)` | Mixed State `pass=9, fail=7, not_asserted=3 (FAIL)`.
