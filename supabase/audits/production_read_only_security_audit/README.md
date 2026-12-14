# GoAMAAS Production Read-Only Security Audit Suite

Expected Target Production Supabase Project Ref: `rqmgnewipgqgmvzpbrfn`  
Source Baseline Monolith (preserved unchanged): `supabase/audits/production_read_only_security_audit.sql`

## Safety Guarantees

- Every file in this folder contains **exactly one** independently executable, strictly read-only SQL statement (`SELECT` or `WITH ... SELECT`).
- Contains **zero** `BEGIN`/`COMMIT`, `DO` blocks, `SET` commands, DDL, DML, `GRANT`/`REVOKE`, temporary tables, or mutating RPC calls.
- Queries only PostgreSQL system catalogs (`pg_catalog.*`) and metadata (`pg_policies`). Never reads merchant, customer, order, payment, or secret row data.
- Safe to run individually in the Supabase SQL Editor or via a read-only `psql` session.

## Recommended Execution Order & What To Save

Run files sequentially from `01` through `11` against the target database, exporting/saving results at each step (e.g., CSV or JSON from Supabase SQL Editor or `psql`):

1. **`01_project_and_environment_identity.sql`**
   - Records executing database name, role, server port/address, PostgreSQL version, and timestamp.
   - **Save**: Always capture with your audit log. Verify externally (via Supabase Dashboard / CLI project ref `rqmgnewipgqgmvzpbrfn`) because PostgreSQL catalogs cannot prove the hosted Supabase project ref (`project_identity_status` and `runtime_verification_status` intentionally remain `INCOMPLETE`).
2. **`02_rls_and_policy_inventory.sql`**
   - Checks RLS enabled / `FORCE ROW LEVEL SECURITY` state, expected policy counts/names, exact normalized `USING`/`WITH CHECK`/role expressions, duplicate policies, `PUBLIC`/`anon`/unconditional-`true` exposure, and policy role/command summaries across all core, storage, internal, and optional tables.
   - **Save**: Save all returned rows (especially any rows where `audit_status IN ('FAIL', 'INCOMPLETE')`).
3. **`03a_blog_policy_verification.sql`**
   - High-level summary for `public.website_blog_posts` verifying RLS flags, unmodified `can_author_website_blog(uuid)`, and whether policies match the exact **7 hardened** state (`PASS`) or exact **11 historical baseline** state (`INCOMPLETE`). Any mixed, duplicate, missing, or unknown policy fails.
   - **Save**: Save the summary row (`detected_blog_rls_state`, `audit_status`).
4. **`03b_blog_policy_baseline_verification.sql`**
   - Row-by-row diagnostic matrix showing exact expected vs. actual roles, commands, permissive mode, normalized `USING`, and normalized `WITH CHECK` for every policy on `public.website_blog_posts`.
   - **Save**: Save full matrix (mandatory if `03a` reports `FAIL` or `INCOMPLETE`).
5. **`04_table_and_column_acl.sql`**
   - Expands `relacl` (via `acldefault()`) and `attacl` across all schemas/tables, checking `PUBLIC`, `anon`, `WITH GRANT OPTION`, unexpected grantors/grantees, `subscribed_websites` column-level `INSERT`/`UPDATE` whitelist, `service_trials` (`INSERT,SELECT,UPDATE`), `payment_requests`, internal tables, and `storage.*` protections.
   - **Save**: Save `TABLE_AND_COLUMN_SUMMARY` and `COLUMN_GRANT_DETAIL` output.
6. **`05_function_security_and_acl.sql`**
   - Audits all 39 expected security functions plus any unexpected `SECURITY DEFINER` or `amaas_internal` functions for existence, `postgres` ownership, `SECURITY DEFINER`, pinned `search_path=pg_catalog, public, pg_temp`, volatility, `proacl` grants, and blog helper definitions.
   - **Save**: Save all rows (highlight any `FAIL` or `INCOMPLETE`, including `ADDITIONAL_CATALOG_FUNCTION` or `INVOKER_TRIGGER` NULL ACLs).
7. **`06_helper_function_definition_verification.sql`**
   - Deep verification of blog & core security helpers (`can_author_website_blog(uuid)`, `is_website_subscription_active(uuid)`, `is_website_publicly_live(uuid)`, `is_admin()`, `is_verified_platform_admin(uuid)`, `can_access_store(uuid)`, `can_manage_store(uuid)`, and optional MFA/allowlist helpers), reporting `matched_baseline_state` (`HARDENED_EXACT`, `BASELINE_EXACT`, `IMMUTABLE_BASELINE_EXACT`, etc.).
   - **Save**: Save all rows to document exact deployed helper versions.
8. **`07_function_dependency_audit.sql`**
   - Audits `pg_depend` reverse dependencies on blog helpers (`BLOG_HELPER`) and core auth/store helpers (`CORE_SECURITY_HELPER`). Unexpected dependents on blog helpers or cross-schema dependents return `FAIL`.
   - **Save**: Save all rows.
9. **`08_trigger_security_audit.sql`**
   - Verifies all 17 required and 2 optional security triggers for target table existence, trigger existence, enabled state (`tgenabled IN ('O', 'A')`), and exact bound guard function.
   - **Save**: Save all rows.
10. **`09_security_dependency_consistency.sql`**
    - Cross-layer invariant audit verifying lock-step alignment across tables, RLS, policies, helpers, `pg_depend` links, ACLs, and triggers for all 8 defense-in-depth chains (detects split-brain states that single-layer checks miss).
    - **Save**: Save all 8 chain rows.
11. **`10_required_security_objects.sql`**
    - Unified catalog presence & baseline ownership/security summary for every expected schema, table, function, and trigger (`REQUIRED` vs `OPTIONAL_IF_DEPLOYED`).
    - **Save**: Save complete inventory output.
12. **`11_final_security_audit_summary.sql`**
    - Authoritative catalog rollup reporting all 13 failure/incomplete counters, `blog_rls_state`, `catalog_checks_status`, `project_identity_status = 'INCOMPLETE'`, `runtime_verification_status = 'INCOMPLETE'`, and `overall_audit_status` (`FAIL` or `INCOMPLETE` — never `PASS` from SQL alone).
    - **Save**: Always capture this final rollup alongside step `01` output, external project-ref confirmation for `rqmgnewipgqgmvzpbrfn`, and separate live JWT/API runtime test results.

## Result Interpretation Rules

- **`PASS`** (catalog query row / `catalog_checks_status`): Control matches exact hardened GoAMAAS baseline.
- **`INCOMPLETE`**: Legitimate non-failure gap—such as pre-hardening exact baseline (e.g., 11-policy blog baseline prior to `20261213_blog_rls_subscription_hardening.sql`), optional module not yet deployed (`OPTIONAL_IF_DEPLOYED`), unclassified non-critical table, `SECURITY INVOKER` trigger with default NULL ACL, or unverified hosted project identity / live JWT runtime checks.
- **`FAIL`**: Missing required object, disabled RLS, unexpected `FORCE ROW LEVEL SECURITY`, weak/drifted/duplicate/mixed policy, unsafe `PUBLIC`/`anon`/`auth` grant, non-`postgres` owner, missing `search_path=pg_catalog, public, pg_temp`, unexpected blog helper dependent, disabled/missing trigger, or split-brain chain mismatch.
