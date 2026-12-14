# Blog RLS Staging & Local PGlite Test Plan

**Target Table:** `public.website_blog_posts`  
**Subscription Table:** `public.subscribed_websites`  
**Automated Test Script:** `scripts/test_blog_rls_hardening.ts`  
**Exact Run Command:** `npx tsx scripts/test_blog_rls_hardening.ts`  
**Saved Test Log:** `supabase/tests/blog_rls_hardening_pglite_test.log`  
**Environments:**
- **Local `@electric-sql/pglite` Engine:** Executed and verified cleanly (**33/33 PASS**, log saved in `supabase/tests/blog_rls_hardening_pglite_test.log`).
- **Production Read-Only Helper Baseline `SELECT`:** **USER EXECUTED** (verified helper definitions supplied).
- **Live Staging & Production Migration / Write SQL Execution:** **NOT RUN**.

---

## 1. Migration Lifecycle, Verified Baseline & Negative Preflight Matrix (13 Checks)

| Check ID | Description | Expected Outcome | Local PGlite Status |
| :--- | :--- | :--- | :--- |
| **PRE-01** | Run `verify.sql` on exact verified 11-policy Production baseline (`plpgsql` historical `next_billing_date` helper + `sql` live helper) | `BASELINE (11 policies)`, `pass=24`, `fail=0`, `not_asserted=0`, `FINAL STATUS = PASS`, Check `5b` notes historical broken baseline, Query 2 returns `normalized_prosrc` | **PASS** |
| **NEG-BASE-01** | Run `hardening.sql` against drifted `is_website_subscription_active` body, drifted `is_website_publicly_live` body, wrong language (`sql`/`plpgsql`), and wrong argname | Fails closed in `0.4` before any mutation; 11 policies untouched | **PASS** |
| **NEG-BASE-02** | Run `verify.sql` when baseline helper `prosrc` differs from verified Production baseline | `Check 5d = FAIL`, `FINAL STATUS = FAIL` | **PASS** |
| **NEG-01** | Forward preflight `0.2` rejects role drift (`Blog posts owner read policy` given `anon, authenticated`) | Raises exception & rolls back cleanly | **PASS** |
| **NEG-02a/b/c** | Forward preflight `0.4` rejects unexpected dependent `VIEW` (`pg_rewrite`), `BEGIN ATOMIC` `pg_proc`, and cross-table `pg_policy` | Raises exception identifying class, schema, and object identity | **PASS** |
| **NEG-03** | Forward preflight `0.4` fails closed on `NULL proacl`, `PUBLIC` grant, and missing `anon` grant (zero auto-repair) | Raises exception; `NULL proacl` remains unmodified | **PASS** |
| **NEG-04** | Forward preflight rejects `can_author_website_blog(uuid)` ACL drift and unexpected `anon INSERT` table grant | Raises exception & rolls back cleanly | **PASS** |
| **FWD-01 & VER-02** | Forward migration runs standalone without external GUCs, removes `next_billing_date`/`current_period_end`, keeps `can_author_website_blog` untouched, & `verify.sql` reports `PASS` (`20/0/0`) | Commits cleanly and `FINAL STATUS = PASS` | **PASS** |
| **VER-DEP & VER-MIX** | `verify.sql` on unexpected `VIEW` (`Check 9 = FAIL`) and mixed policy set (`Check 2 = FAIL`, `not_asserted > 0`) | `FINAL STATUS = FAIL` (never `INCOMPLETE`) | **PASS** |
| **NEG-RBK** | Rollback preflight rejects unexpected `VIEW`, `PUBLIC` ACL, `WITH GRANT OPTION`, tampered hardened `prosrc`, and `anon INSERT` table grant | Raises exception before dropping any policy | **PASS** |
| **RBK-01 & VER-03 & RT-01** | Full round-trip `Forward -> Rollback -> verify.sql (24/0/0 PASS) -> Forward -> verify.sql (20/0/0 PASS)` | Exact `plpgsql`/`sql` baseline helper restoration, 11/7 policy parity, & immutable `can_author_website_blog` preserved | **PASS** |

---

## 2. RLS & Subscription Lifecycle Enforcement Scenarios (20 Scenarios)

| Scenario ID | Test Case Description | Expected Result | Local PGlite Status |
| :--- | :--- | :--- | :--- |
| **TC-01** | Anonymous visitor reads published post on `live` + `paid` + `active` + future `grace_period_end` site | Allowed (1 row) | **PASS** |
| **TC-02** | Anonymous visitor reads draft post on `live` site | Denied (0 rows) | **PASS** |
| **TC-03** | Anonymous visitor reads published post on `ready` (non-`live`) site | Denied (0 rows) | **PASS** |
| **TC-04** | Expired site (`grace_period_end < NOW()`): public read & author writes vs author read | Public read denied; author read allowed; author writes denied | **PASS** |
| **TC-05** | Exact expiry boundary (`grace_period_end = NOW()`) inside same transaction timestamp | Returns `FALSE` (fail closed) | **PASS** |
| **TC-06** | `grace_period_end IS NULL` | Public read denied; author INSERT denied | **PASS** |
| **TC-07** | Unpaid subscription (`payment_status = 'pending'`) | Public read denied; author INSERT denied | **PASS** |
| **TC-08** | Canceled subscription (`status = 'canceled'`) | Public read denied; author INSERT denied | **PASS** |
| **TC-09** | Active `grace_period` status with `payment_status = 'paid'`, `deployment_status = 'live'`, future `grace_period_end` | Public read allowed; author writes allowed | **PASS** |
| **TC-10** | Author writes on `ready`, `deploying`, `maintenance`, `provisioning` active paid sites | Allowed (public read stays denied) | **PASS** |
| **TC-11** | `deployment_status IN ('suspended', 'failed')` | Public read denied; author writes denied; author read allowed | **PASS** |
| **TC-12** | Website direct `user_id` owner authoring on active site | Allowed | **PASS** |
| **TC-13** | Active `store_members` (`status = 'active'`) vs inactive `store_members` (`status = 'invited'`) | Active member allowed; invited member denied drafts & writes | **PASS** |
| **TC-14** | Cross-tenant unrelated authenticated user reading drafts or writing to another website | Denied | **PASS** |
| **TC-15** | Platform admin (`is_admin() = true`) reading all posts vs attempting INSERT/UPDATE/DELETE without authorship | Read allowed; INSERT/UPDATE/DELETE denied | **PASS** |
| **TC-16** | `anon` role attempting INSERT/UPDATE/DELETE on `website_blog_posts` | Denied (`permission denied`) | **PASS** |
| **TC-17** | `service_role` performing full CRUD bypass | Allowed | **PASS** |
| **TC-18** | Authenticated non-owner reading published post on `live` active site vs draft | Published allowed; draft denied | **PASS** |
| **TC-19** | `UPDATE WITH CHECK`: author moving post from active site to expired site | Denied (RLS violation) | **PASS** |
| **TC-20** | `UPDATE WITH CHECK`: unrelated user moving own post onto another user's active site | Denied (RLS violation) | **PASS** |

---

## 3. Production & Staging Execution Status
- **Local PGlite Automated Suite (`npx tsx scripts/test_blog_rls_hardening.ts`):** **33/33 PASS** (saved in `supabase/tests/blog_rls_hardening_pglite_test.log`).
- **Existing Repository Suites:**
  - `scripts/test_postgres_engine.ts` (**10/10 PASS**, saved in `supabase/tests/postgres_engine_pglite_test.log`)
  - `scripts/test_blog_post_authorization_diagnostics.ts` (**9/9 PASS**, saved in `supabase/tests/blog_post_authorization_diagnostics_test.log`)
- **Production Read-Only Helper Baseline `SELECT`:** **USER EXECUTED**
- **Production Migration Execution / Write SQL / Staging SQL Execution / Git Push & Deploy:** **NOT RUN** (`Production migration applied: NO`)
