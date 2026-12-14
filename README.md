# GoAMAAS Platform & Production Blog RLS Hardening

GoAMAAS SaaS platform repository (`shihu66/GoAMAAS-APP`), including the Blog RLS hardening migration package for `public.website_blog_posts` (Target Supabase Ref: `rqmgnewipgqgmvzpbrfn`).

---

## Blog RLS Hardening Package (`supabase/migrations/`)

1. **`supabase/migrations/20261213_blog_rls_subscription_hardening.sql`**
   - Atomic `BEGIN; ... COMMIT;` forward migration.
   - Verifies schema, column types, 7-status `deployment_status` constraint, RLS state, table grants, exact attributes/expressions of all 11 original policies, exact definition/metadata/ACL of immutable `public.can_author_website_blog(uuid)` (never modified), fail-closed helper ACLs (zero `REVOKE`/`GRANT` auto-repair), strict `pg_depend` allowlists, and exact verified pre-hardening helper baselines for `is_website_subscription_active(uuid)` (`plpgsql`, `p_website_id`, historical broken baseline referencing `next_billing_date`) and `is_website_publicly_live(uuid)` (`sql`, `p_website_id`) (`0.4`).
   - Updates `is_website_subscription_active(uuid)` and `is_website_publicly_live(uuid)` (`sql`, zero `next_billing_date`/`current_period_end`) while preserving verified `proacl`, replaces the 11 baseline policies with 7 hardened `PERMISSIVE` policies, and runs exact postflight checks.
2. **`supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql`**
   - Strictly verifies table grants, all 7 hardened policies, immutable `can_author_website_blog(uuid)`, exact hardened helper `prosrc` bodies (`sql`), fail-closed helper ACLs (zero `REVOKE`/`GRANT` auto-repair), and strict hardened `pg_depend` allowlists before dropping anything.
   - Restores exact verified original Production helpers (`is_website_subscription_active(uuid)` `plpgsql` historical `next_billing_date` baseline + `is_website_publicly_live(uuid)` `sql`) and all 11 exact original Production policies without simplification while keeping `can_author_website_blog(uuid)` untouched.
   - Runs exact postflight assertions over all 11 restored policies, restored original helper bodies & languages, unchanged `proacl` snapshots, and strict post-rollback dependency allowlists.
3. **`supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql`**
   - Strictly read-only diagnostic script (`DO $$ ... END $$;` + 4 catalog `SELECT` queries, with Query 2 exposing `normalized_prosrc`) detecting `BASELINE (11 policies)` vs `HARDENED (7 policies)` vs `INVALID / MIXED` states, enforcing strict `pg_depend` allowlist assertions (`Check 9`) separately from `[INVENTORY ONLY - NOT AN ASSERTION]` outputs, and reporting exact `FAIL` / `INCOMPLETE` / `PASS` 3-state status.

---

## Automated Tests & Documentation

- `scripts/test_blog_rls_hardening.ts` — Reproducible PGlite test suite (`npx tsx scripts/test_blog_rls_hardening.ts`, **33/33 PASS**, log: `supabase/tests/blog_rls_hardening_pglite_test.log`).
- `scripts/test_postgres_engine.ts` — Core PGlite engine verification (`npx tsx scripts/test_postgres_engine.ts`, **10/10 PASS**, log: `supabase/tests/postgres_engine_pglite_test.log`).
- `scripts/test_blog_post_authorization_diagnostics.ts` — Blog authorization diagnostics suite (`npx tsx scripts/test_blog_post_authorization_diagnostics.ts`, **9/9 PASS**, log: `supabase/tests/blog_post_authorization_diagnostics_test.log`).
- `BLOG_RLS_FINAL_PRODUCTION_READINESS_REPORT.md` — Final 10-area readiness matrix and current verdict (`PRODUCTION REVIEW READY`).
- `FINAL_BLOG_RLS_AUDIT.md` — Defect resolution ledger.
- `BLOG_RLS_STAGING_TEST_PLAN.md` — Preflight, verified baseline, dependency, ACL, rollback, and 20-scenario RLS matrix.
- `BLOG_RLS_PRODUCTION_EXECUTION_GUIDE.md` — Step-by-step Production precheck, execution, and rollback runbook.
- `SUPABASE_PRODUCTION_BLOG_RLS_AUDIT_AND_EXECUTION_GUIDE.md` — Combined executive audit and execution guide.

> **Verification & Execution Scope Note:** All automated suites ran locally against isolated `@electric-sql/pglite` / Vitest-free `tsx` runners (no automated remote SQL execution). **Production read-only helper baseline `SELECT`:** `USER EXECUTED` (operator provided verified `is_website_publicly_live(uuid)` and `is_website_subscription_active(uuid)` metadata/`prosrc` from `rqmgnewipgqgmvzpbrfn`). **Production migration execution, Production write/mutation SQL, Staging SQL execution, and Git push/deployment:** `NOT RUN` (`Production migration applied: NO`).
