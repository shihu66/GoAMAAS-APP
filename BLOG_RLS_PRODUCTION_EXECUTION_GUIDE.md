# Blog RLS Production Execution Guide

**Target Production Project:** `rqmgnewipgqgmvzpbrfn`  
**Repository:** `shihu66/GoAMAAS-APP`  
**Target Table:** `public.website_blog_posts`  
**Subscription Table:** `public.subscribed_websites`  
**Current Release Verdict:** `PRODUCTION REVIEW READY`

---

## 1. Pre-Execution Steps (Read-Only)
1. **Review Audit Documentation:** Review `BLOG_RLS_FINAL_PRODUCTION_READINESS_REPORT.md`, `FINAL_BLOG_RLS_AUDIT.md`, and `SUPABASE_PRODUCTION_BLOG_RLS_AUDIT_AND_EXECUTION_GUIDE.md`.
2. **Confirm File Integrity:** Inspect the three SQL files in `supabase/migrations/`:
   - `20261213_blog_rls_subscription_hardening.sql`
   - `20261213_blog_rls_subscription_hardening_rollback.sql`
   - `20261213_blog_rls_subscription_hardening_verify.sql`
3. **Run Read-Only Baseline Verification Before Change:** Execute `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql` in the Supabase Production SQL Editor (`rqmgnewipgqgmvzpbrfn`).
   - Confirm `DETECTED STATE = BASELINE (11 policies)`, `TOTAL PASS = 24`, `TOTAL FAIL = 0`, `TOTAL NOT ASSERTED = 0`, and `FINAL STATUS = PASS`.
   - Confirm Check `5b` notes the verified **historical broken `plpgsql` baseline** (referencing `next_billing_date`) and Check `9` reports `[PASS]`.

---

## 2. Forward Migration Execution
1. **Execute Forward Migration:** Run `supabase/migrations/20261213_blog_rls_subscription_hardening.sql` directly in the Supabase Production SQL Editor (zero external GUCs required; verified Production helper baselines are embedded and fail-closed in Section `0.4`).
   - Runs atomically inside `BEGIN; ... COMMIT;`.
   - Section `0` validates schema, table grants, exact 11 original policies, immutable `can_author_website_blog(uuid)` (never modified), exact verified pre-hardening `prosrc` + languages (`plpgsql`/`sql`) + metadata + non-`NULL`/non-`PUBLIC`/non-grantable ACLs + strict `pg_depend` allowlists before changing anything.
   - Section `1` updates `is_website_subscription_active(uuid)` (removing `next_billing_date` and `current_period_end`, enforcing `grace_period_end > NOW()`) and `is_website_publicly_live(uuid)` (`CREATE OR REPLACE FUNCTION`, preserving verified owner & `proacl` with zero `REVOKE`/`GRANT` auto-repair).
   - Section `2` drops the 11 named baseline policies and creates the 7 hardened `PERMISSIVE` policies.
   - Section `3` asserts exact equality across all 7 hardened policies, hardened helper bodies (`sql`), unchanged `can_author_website_blog(uuid)`, unchanged helper `proacl` snapshots, strict post-migration `pg_depend` allowlists, unchanged table grants, and intact `deployment_status` constraint.
2. **Run Post-Migration Verification:** Re-execute `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql`.
   - Confirm `DETECTED STATE = HARDENED (7 policies)`, `TOTAL PASS = 20`, `TOTAL FAIL = 0`, `TOTAL NOT ASSERTED = 0`, and `FINAL STATUS = PASS`.

---

## 3. Emergency Rollback Procedure (Exact Verified Baseline Restoration)
1. **Execute Rollback:** Run `supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql` in the Supabase Production SQL Editor.
2. **What Rollback Verifies & Does:**
   - Preflight verifies table grants, RLS state, all 7 hardened policies, immutable `can_author_website_blog(uuid)`, exact hardened helper `prosrc` bodies (`0.4`), `sql` languages, fail-closed helper ACLs (zero `REVOKE`/`GRANT` auto-repair), and strict hardened `pg_depend` allowlists before dropping anything.
   - Restores the verified original Production definitions of `is_website_subscription_active(uuid)` (`plpgsql`, including the historical broken `next_billing_date` reference) and `is_website_publicly_live(uuid)` (`sql`), drops the 7 hardened policies, and restores **all 11 exact original Production policies** without simplification. `can_author_website_blog(uuid)` remains untouched.
   - Postflight verifies all 11 restored policies, exact restored original helper bodies & languages (`plpgsql`/`sql`), unchanged helper `proacl` snapshots, strict baseline `pg_depend` allowlists, and unchanged table grants.
   - **Historical Baseline Warning:** Rolling back reintroduces the pre-migration `is_website_subscription_active(uuid)` `next_billing_date` reference; use rollback strictly for emergency state restoration.
3. **Verify Post-Rollback State:** Re-execute `supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql` to confirm `DETECTED STATE = BASELINE (11 policies)`, `TOTAL PASS = 24`, `TOTAL FAIL = 0`, `TOTAL NOT ASSERTED = 0`, and `FINAL STATUS = PASS`.
