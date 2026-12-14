/*******************************************************************************
 * GOAMAAS STAGING BUSINESS MODULES TEST FIXTURES ROLLBACK (IQ200 PERSISTENT PROVENANCE ROLLBACK)
 * Target Supabase Project: umiheyukaddfaupsyooh (Staging Only)
 * Purpose: Safe, atomic, provenance-driven removal of staging test fixtures with
 *          strict run ID validation, Seeder-equivalent provenance schema drift
 *          validation, FOR UPDATE locking of provenance rows prior to inventory
 *          checks, explicit NULL/status rejection, deterministic dependency-ordered
 *          row locking (FOR UPDATE on CREATED, FOR SHARE on REUSED), full post-lock
 *          revalidation of identity/ownership/linkage, cross-run protection, and
 *          dynamic schema-wide FK catalog auditing.
 * Note: Disabled by default via block comment wrapper.
 * Operator Instructions:
 *   1. Set v_target_run_id to the collision-resistant UUID fixture_run_id returned during seeding.
 *   2. Run script in Supabase SQL Editor for umiheyukaddfaupsyooh.
 *   3. Rollback deletes ONLY records marked CREATED for that exact run_id.
 *   4. Reused records and Auth users are NEVER deleted.
 *******************************************************************************/

/*
BEGIN;

-- Acquire transaction-scoped advisory lock for rollback execution serialization.
-- Note: An advisory lock serializes only cooperating fixture scripts that acquire this exact
-- lock key; it does NOT serialize uncooperative application writes or arbitrary concurrent transactions.
SELECT pg_advisory_xact_lock(bigint '73892140928374');

DO $$
DECLARE
    -- =========================================================================
    -- OPERATOR INPUT: Specify the exact collision-resistant fixture_run_id to roll back
    -- Must match format: stg-run-<UUID> (e.g. stg-run-e7b3014a-5799-4d64-850f-21d7b1b4f0b2)
    -- =========================================================================
    v_target_run_id    TEXT := 'stg-run-REPLACE_WITH_ACTUAL_RUN_ID';

    v_owner_a_id    CONSTANT UUID := '02c209e0-0b3c-427e-bfa9-59f588eed055';
    v_manager_a_id  CONSTANT UUID := '0a7bf18e-c5d6-4c0f-b030-5af3387c382d';
    v_staff_a_id    CONSTANT UUID := '2d81fabf-7cfc-4109-9413-cac24c5dda0c';
    v_inactive_a_id CONSTANT UUID := '0beb3a70-50b7-4cc9-9073-58092bc33cd2';
    v_owner_b_id    CONSTANT UUID := '4ea8e031-6875-4590-b02f-61dac07aee94';

    -- Target CREATED arrays (only these IDs are ever locked FOR UPDATE for deletion)
    v_target_store_ids   UUID[];
    v_target_site_ids    UUID[];
    v_target_member_ids  UUID[];

    -- REUSED arrays (locked FOR SHARE during revalidation, strictly preserved)
    v_reused_store_ids   UUID[];
    v_reused_site_ids    UUID[];
    v_reused_member_ids  UUID[];

    -- Complete per-type arrays (all 9 provenance entities for 1-to-1 bijection checks)
    v_all_store_ids      UUID[];
    v_all_site_ids       UUID[];
    v_all_member_ids     UUID[];

    -- Provenance schema & index validation variables (Seeder & Teardown parity)
    v_cnt                INTEGER;
    v_total_con_cnt      INTEGER;
    v_chk_cnt            INTEGER;
    v_idx_cnt            INTEGER;
    v_pol_cnt            INTEGER;
    v_pk_valid           BOOLEAN;
    v_uq_valid           BOOLEAN;
    v_pk_idx_valid       BOOLEAN;
    v_uq_idx_valid       BOOLEAN;
    v_expr               TEXT;

    -- Inventory & NULL/status validation variables
    v_provenance_cnt     INTEGER;
    v_distinct_entity_cnt INTEGER;
    v_cnt_stores         INTEGER;
    v_cnt_websites       INTEGER;
    v_cnt_members        INTEGER;
    v_cnt_null_type      INTEGER;
    v_cnt_null_status    INTEGER;
    v_cnt_null_entity_id INTEGER;
    v_cnt_unexpected     INTEGER;
    v_cnt_invalid_status INTEGER;
    v_conflicting_run    TEXT;

    -- Lock & deletion counts
    v_locked_cnt         INTEGER;
    v_del_cnt            INTEGER;
    v_expected_created_stores   INTEGER;
    v_expected_created_websites INTEGER;
    v_expected_created_members  INTEGER;

    -- Resolved live entity IDs (populated strictly after acquiring row locks)
    v_expected_store_a_id UUID;
    v_expected_store_b_id UUID;
    v_expected_site_a_id  UUID;
    v_expected_site_b_id  UUID;
    v_member_a1_id        UUID;
    v_member_a2_id        UUID;
    v_member_a3_id        UUID;
    v_member_a4_id        UUID;
    v_member_b1_id        UUID;
    v_distinct_resolved_members INTEGER;

    -- Dynamic FK catalog audit variables
    v_expected_confdeltype   "char";
    v_expected_confmatchtype "char";
    v_fk_rec                 RECORD;
    v_dynamic_query          TEXT;
    v_dep_found              BOOLEAN;
BEGIN
    -- =========================================================================
    -- 0. RUN ID FORMAT & EXHAUSTIVE PROVENANCE SCHEMA DRIFT / SECURITY VALIDATION
    -- Applies the exact same provenance schema, constraint, RLS, grant, and
    -- ownership verification enforced by the Seeder, plus FK isolation checks.
    -- =========================================================================
    IF v_target_run_id IS NULL OR v_target_run_id !~* '^stg-run-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Rollback aborted: Invalid fixture_run_id format (%). Must match exact pattern stg-run-<UUID>.', v_target_run_id;
    END IF;

    IF v_target_run_id = 'stg-run-00000000-0000-0000-0000-000000000000' OR v_target_run_id ILIKE '%REPLACE%' THEN
        RAISE EXCEPTION 'Rollback aborted: Placeholder or dummy fixture_run_id provided (%).', v_target_run_id;
    END IF;

    -- 0.1 Verify provenance table existence and BASE TABLE type
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' AND table_type = 'BASE TABLE'
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: public._staging_fixture_provenance base table not found. No automated provenance rollback possible.';
    END IF;

    -- 0.2 Verify EXACT column count (must be exactly 6 columns, no unexpected columns)
    SELECT COUNT(*) INTO v_cnt 
    FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance';

    IF v_cnt <> 6 THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — public._staging_fixture_provenance contains % columns (expected exactly 6).', v_cnt;
    END IF;

    -- 0.3 Verify all six columns, exact PostgreSQL data types, nullabilities, and exact defaults (no ILIKE)
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND column_name = 'id' AND udt_name = 'uuid' AND is_nullable = 'NO'
          AND column_default IN ('gen_random_uuid()', 'extensions.gen_random_uuid()')
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND column_name = 'fixture_run_id' AND udt_name = 'text' AND is_nullable = 'NO'
          AND column_default IS NULL
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND column_name = 'entity_type' AND udt_name = 'text' AND is_nullable = 'NO'
          AND column_default IS NULL
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND column_name = 'entity_id' AND udt_name = 'uuid' AND is_nullable = 'NO'
          AND column_default IS NULL
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND column_name = 'status' AND udt_name = 'text' AND is_nullable = 'NO'
          AND column_default IS NULL
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND column_name = 'created_at' AND udt_name = 'timestamptz' AND is_nullable = 'YES'
          AND column_default IN ('now()', 'CURRENT_TIMESTAMP', 'transaction_timestamp()')
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — public._staging_fixture_provenance columns, types, nullabilities, or exact defaults do not match expected specification.';
    END IF;

    -- 0.4 Verify single-column validated Primary Key on id
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        JOIN pg_attribute att ON att.attrelid = cls.oid AND att.attnum = ANY(con.conkey)
        WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
          AND con.contype = 'p' AND con.convalidated = TRUE
          AND array_length(con.conkey, 1) = 1 AND att.attname = 'id'
    ) INTO v_pk_valid;

    IF NOT v_pk_valid THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Validated single-column PRIMARY KEY on public._staging_fixture_provenance(id) is missing.';
    END IF;

    -- 0.5 Verify Unique constraint on ordered (fixture_run_id, entity_id)
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
          AND con.contype = 'u' AND con.convalidated = TRUE
          AND (
              SELECT array_agg(att.attname ORDER BY array_position(con.conkey, att.attnum))
              FROM pg_attribute att
              WHERE att.attrelid = cls.oid AND att.attnum = ANY(con.conkey)
          ) = ARRAY['fixture_run_id', 'entity_id']::name[]
    ) INTO v_uq_valid;

    IF NOT v_uq_valid THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Validated UNIQUE constraint on public._staging_fixture_provenance(fixture_run_id, entity_id) is missing.';
    END IF;

    -- 0.6 Verify total constraint count on table (must be exactly 4: 1 PK, 1 UQ, 2 CHECK)
    SELECT COUNT(*) INTO v_total_con_cnt
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_total_con_cnt <> 4 THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Expected exactly 4 total constraints on public._staging_fixture_provenance (1 PK, 1 UQ, 2 CHECK), found %.', v_total_con_cnt;
    END IF;

    -- 0.7 Verify EXACT number of CHECK constraints (must be exactly 2, reject unexpected additional constraints)
    SELECT COUNT(*) INTO v_chk_cnt 
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
      AND con.contype = 'c';

    IF v_chk_cnt <> 2 THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Expected exactly 2 CHECK constraints on public._staging_fixture_provenance, found %.', v_chk_cnt;
    END IF;

    -- 0.8 Verify exact normalized CHECK constraint for entity_type (no approximate ILIKE matching)
    SELECT pg_get_expr(con.conbin, con.conrelid) INTO v_expr
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
      AND con.contype = 'c' AND con.convalidated = TRUE
      AND (
          SELECT array_agg(att.attname)
          FROM pg_attribute att
          WHERE att.attrelid = cls.oid AND att.attnum = ANY(con.conkey)
      ) = ARRAY['entity_type']::name[];

    IF v_expr IS NULL OR NOT (
        v_expr IN (
            '((entity_type = ANY (ARRAY[''store''::text, ''website''::text, ''store_member''::text])))',
            '(entity_type = ANY (ARRAY[''store''::text, ''website''::text, ''store_member''::text]))',
            'entity_type = ANY (ARRAY[''store''::text, ''website''::text, ''store_member''::text])'
        ) OR (
            v_expr ~ '^\(?\(?entity_type = ANY \(ARRAY\[.*\]\)\)\)?$'
            AND (
                SELECT array_agg(trim(elem) ORDER BY trim(elem))
                FROM unnest(string_to_array(regexp_replace(v_expr, '^.*ARRAY\[(.*)\].*$', '\1'), ',')) AS elem
            ) = ARRAY['''store''::text', '''store_member''::text', '''website''::text']
        )
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Exact CHECK constraint definition for entity_type does not match expected specification. Found: %', v_expr;
    END IF;

    -- 0.9 Verify exact normalized CHECK constraint for status (no approximate ILIKE matching)
    SELECT pg_get_expr(con.conbin, con.conrelid) INTO v_expr
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
      AND con.contype = 'c' AND con.convalidated = TRUE
      AND (
          SELECT array_agg(att.attname)
          FROM pg_attribute att
          WHERE att.attrelid = cls.oid AND att.attnum = ANY(con.conkey)
      ) = ARRAY['status']::name[];

    IF v_expr IS NULL OR NOT (
        v_expr IN (
            '((status = ANY (ARRAY[''CREATED''::text, ''REUSED''::text])))',
            '(status = ANY (ARRAY[''CREATED''::text, ''REUSED''::text]))',
            'status = ANY (ARRAY[''CREATED''::text, ''REUSED''::text])'
        ) OR (
            v_expr ~ '^\(?\(?status = ANY \(ARRAY\[.*\]\)\)\)?$'
            AND (
                SELECT array_agg(trim(elem) ORDER BY trim(elem))
                FROM unnest(string_to_array(regexp_replace(v_expr, '^.*ARRAY\[(.*)\].*$', '\1'), ',')) AS elem
            ) = ARRAY['''CREATED''::text', '''REUSED''::text']
        )
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Exact CHECK constraint definition for status does not match expected specification. Found: %', v_expr;
    END IF;

    -- 0.10 Verify EXACT index inventory on table (must be exactly 2 valid, immediate, non-partial, non-expression btree indexes: PK and UQ)
    SELECT COUNT(*) INTO v_idx_cnt
    FROM pg_index ind
    JOIN pg_class cls ON cls.oid = ind.indrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_idx_cnt <> 2 THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Expected exactly 2 indexes on public._staging_fixture_provenance (PK and UQ), found %.', v_idx_cnt;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_index ind
        JOIN pg_class cls ON cls.oid = ind.indrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        JOIN pg_class icls ON icls.oid = ind.indexrelid
        JOIN pg_am am ON am.oid = icls.relam
        WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
          AND am.amname = 'btree'
          AND ind.indisprimary = TRUE
          AND ind.indisunique = TRUE AND ind.indisvalid = TRUE
          AND ind.indisready = TRUE AND ind.indislive = TRUE AND ind.indimmediate = TRUE
          AND ind.indpred IS NULL AND ind.indexprs IS NULL
          AND ind.indnkeyatts = 1 AND ind.indnatts = 1
          AND (
              SELECT array_agg(att.attname ORDER BY k.ord)
              FROM unnest(string_to_array(ind.indkey::text, ' ')::int2[]) WITH ORDINALITY AS k(attnum, ord)
              JOIN pg_attribute att ON att.attrelid = cls.oid AND att.attnum = k.attnum
          ) = ARRAY['id']::name[]
    ) INTO v_pk_idx_valid;

    IF NOT v_pk_idx_valid THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Validated, immediate, non-partial single-column btree index for PRIMARY KEY on public._staging_fixture_provenance(id) is missing.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_index ind
        JOIN pg_class cls ON cls.oid = ind.indrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        JOIN pg_class icls ON icls.oid = ind.indexrelid
        JOIN pg_am am ON am.oid = icls.relam
        WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
          AND am.amname = 'btree'
          AND ind.indisprimary = FALSE
          AND ind.indisunique = TRUE AND ind.indisvalid = TRUE
          AND ind.indisready = TRUE AND ind.indislive = TRUE AND ind.indimmediate = TRUE
          AND ind.indpred IS NULL AND ind.indexprs IS NULL
          AND ind.indnkeyatts = 2 AND ind.indnatts = 2
          AND (
              SELECT array_agg(att.attname ORDER BY k.ord)
              FROM unnest(string_to_array(ind.indkey::text, ' ')::int2[]) WITH ORDINALITY AS k(attnum, ord)
              JOIN pg_attribute att ON att.attrelid = cls.oid AND att.attnum = k.attnum
          ) = ARRAY['fixture_run_id', 'entity_id']::name[]
    ) INTO v_uq_idx_valid;

    IF NOT v_uq_idx_valid THEN
        RAISE EXCEPTION 'Rollback aborted: Schema drift error — Validated, immediate, non-partial btree index for UNIQUE(fixture_run_id, entity_id) on public._staging_fixture_provenance is missing.';
    END IF;

    -- 0.11 Verify RLS enabled on table and zero permissive/unexpected RLS policies
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace 
        WHERE n.nspname = 'public' AND c.relname = '_staging_fixture_provenance' AND c.relrowsecurity = TRUE
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: Security drift error — RLS is not enabled on public._staging_fixture_provenance.';
    END IF;

    SELECT COUNT(*) INTO v_pol_cnt
    FROM pg_policy pol
    JOIN pg_class cls ON cls.oid = pol.polrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_pol_cnt <> 0 THEN
        RAISE EXCEPTION 'Rollback aborted: Security drift error — Found % unexpected RLS policy/policies on public._staging_fixture_provenance (expected 0).', v_pol_cnt;
    END IF;

    -- 0.12 Verify no leaky grants to untrusted roles (PUBLIC, anon, authenticated)
    IF EXISTS (
        SELECT 1 FROM information_schema.role_table_grants 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND grantee IN ('anon', 'authenticated', 'PUBLIC')
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: Security drift error — Unintended grants exist for anon/authenticated/PUBLIC on public._staging_fixture_provenance.';
    END IF;

    -- 0.13 Verify table owner is an authorized administrative role
    IF NOT EXISTS (
        SELECT 1 FROM pg_tables 
        WHERE schemaname = 'public' AND tablename = '_staging_fixture_provenance'
          AND tableowner IN ('postgres', current_user, 'supabase_admin')
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: Security drift error — Unauthorized table owner detected for public._staging_fixture_provenance.';
    END IF;

    -- 0.14 Audit outgoing FKs on _staging_fixture_provenance across ALL target schemas/tables
    IF EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
          AND con.contype = 'f'
    ) THEN
        RAISE EXCEPTION 'Rollback safety aborted: Unexpected outgoing foreign key(s) detected on public._staging_fixture_provenance. Expected zero outgoing foreign keys.';
    END IF;

    -- 0.15 Audit incoming FKs referencing _staging_fixture_provenance across ALL target schemas/tables
    IF EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class fcls ON fcls.oid = con.confrelid
        JOIN pg_namespace fnsp ON fnsp.oid = fcls.relnamespace
        WHERE fnsp.nspname = 'public' AND fcls.relname = '_staging_fixture_provenance'
          AND con.contype = 'f'
    ) THEN
        RAISE EXCEPTION 'Rollback safety aborted: Unexpected incoming foreign key(s) reference public._staging_fixture_provenance. Expected zero incoming foreign keys.';
    END IF;

    -- =========================================================================
    -- 1. LOCK PROVENANCE ROWS & VALIDATE NULLS / INVENTORY / CROSS-RUN SAFETY
    -- Must lock all provenance rows belonging to v_target_run_id with FOR UPDATE
    -- BEFORE relying on the inventory or extracting target IDs.
    -- =========================================================================
    PERFORM p.id
    FROM public._staging_fixture_provenance p
    WHERE p.fixture_run_id = v_target_run_id
    ORDER BY p.id
    FOR UPDATE;

    -- 1.1 Total provenance row count for this run (must be exactly 9)
    SELECT COUNT(*) INTO v_provenance_cnt 
    FROM public._staging_fixture_provenance 
    WHERE fixture_run_id = v_target_run_id;

    IF v_provenance_cnt <> 9 THEN
        RAISE EXCEPTION 'Rollback aborted: Expected exactly 9 provenance entries for fixture_run_id = %, found %.', 
            v_target_run_id, v_provenance_cnt;
    END IF;

    -- 1.2 Explicitly reject NULL entity_id, NULL entity_type, and NULL status
    SELECT COUNT(*) INTO v_cnt_null_entity_id
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_id IS NULL;

    SELECT COUNT(*) INTO v_cnt_null_type
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type IS NULL;

    SELECT COUNT(*) INTO v_cnt_null_status
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND status IS NULL;

    IF v_cnt_null_entity_id > 0 OR v_cnt_null_type > 0 OR v_cnt_null_status > 0 THEN
        RAISE EXCEPTION 'Rollback aborted: NULL provenance field(s) detected for run % (null_entity_id: %, null_entity_type: %, null_status: %).',
            v_target_run_id, v_cnt_null_entity_id, v_cnt_null_type, v_cnt_null_status;
    END IF;

    -- 1.3 Verify no duplicate entity IDs within this run
    SELECT COUNT(DISTINCT entity_id) INTO v_distinct_entity_cnt
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_id IS NOT NULL;

    IF v_distinct_entity_cnt <> 9 THEN
        RAISE EXCEPTION 'Rollback aborted: Duplicate entity IDs detected in provenance for run % (expected 9 distinct, found %).',
            v_target_run_id, v_distinct_entity_cnt;
    END IF;

    -- 1.4 Verify exact counts per entity_type (2 stores, 2 websites, 5 store_members) and reject any status other than CREATED or REUSED
    SELECT COUNT(*) INTO v_cnt_stores FROM public._staging_fixture_provenance WHERE fixture_run_id = v_target_run_id AND entity_type = 'store';
    SELECT COUNT(*) INTO v_cnt_websites FROM public._staging_fixture_provenance WHERE fixture_run_id = v_target_run_id AND entity_type = 'website';
    SELECT COUNT(*) INTO v_cnt_members FROM public._staging_fixture_provenance WHERE fixture_run_id = v_target_run_id AND entity_type = 'store_member';
    SELECT COUNT(*) INTO v_cnt_unexpected FROM public._staging_fixture_provenance WHERE fixture_run_id = v_target_run_id AND (entity_type IS NULL OR entity_type NOT IN ('store', 'website', 'store_member'));
    SELECT COUNT(*) INTO v_cnt_invalid_status FROM public._staging_fixture_provenance WHERE fixture_run_id = v_target_run_id AND (status IS NULL OR status NOT IN ('CREATED', 'REUSED'));

    IF v_cnt_stores <> 2 OR v_cnt_websites <> 2 OR v_cnt_members <> 5 OR v_cnt_unexpected > 0 OR v_cnt_invalid_status > 0 THEN
        RAISE EXCEPTION 'Rollback aborted: Inconsistent provenance inventory for run % (stores: %, websites: %, members: %, unexpected_type: %, invalid_status: %).',
            v_target_run_id, v_cnt_stores, v_cnt_websites, v_cnt_members, v_cnt_unexpected, v_cnt_invalid_status;
    END IF;

    -- 1.5 Cross-run protection (pre-target-lock check): ensure no CREATED entity is referenced by any other fixture run
    SELECT p2.fixture_run_id INTO v_conflicting_run
    FROM public._staging_fixture_provenance p1
    JOIN public._staging_fixture_provenance p2 ON p1.entity_id = p2.entity_id
    WHERE p1.fixture_run_id = v_target_run_id
      AND p1.status = 'CREATED'
      AND p2.fixture_run_id <> v_target_run_id
    ORDER BY p2.fixture_run_id
    LIMIT 1;

    IF v_conflicting_run IS NOT NULL THEN
        RAISE EXCEPTION 'Rollback aborted: Cross-run conflict detected. A CREATED entity is also referenced by active fixture run: %.', v_conflicting_run;
    END IF;

    -- Extract IDs from the FOR UPDATE-locked provenance rows
    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_all_store_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_all_site_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'website';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_all_member_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store_member';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_target_store_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store' AND status = 'CREATED';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_reused_store_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store' AND status = 'REUSED';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_target_site_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'website' AND status = 'CREATED';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_reused_site_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'website' AND status = 'REUSED';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_target_member_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store_member' AND status = 'CREATED';

    SELECT array_agg(entity_id ORDER BY entity_id) INTO v_reused_member_ids
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store_member' AND status = 'REUSED';

    v_all_store_ids     := COALESCE(v_all_store_ids, ARRAY[]::UUID[]);
    v_all_site_ids      := COALESCE(v_all_site_ids, ARRAY[]::UUID[]);
    v_all_member_ids    := COALESCE(v_all_member_ids, ARRAY[]::UUID[]);
    v_target_store_ids  := COALESCE(v_target_store_ids, ARRAY[]::UUID[]);
    v_reused_store_ids  := COALESCE(v_reused_store_ids, ARRAY[]::UUID[]);
    v_target_site_ids   := COALESCE(v_target_site_ids, ARRAY[]::UUID[]);
    v_reused_site_ids   := COALESCE(v_reused_site_ids, ARRAY[]::UUID[]);
    v_target_member_ids := COALESCE(v_target_member_ids, ARRAY[]::UUID[]);
    v_reused_member_ids := COALESCE(v_reused_member_ids, ARRAY[]::UUID[]);

    -- =========================================================================
    -- 2. CANONICAL DEPENDENCY-ORDERED CONCURRENCY LOCKING
    -- Locks CREATED target records with FOR UPDATE (and REUSED target records
    -- with FOR SHARE) in strict deterministic dependency order:
    --   stores (ORDER BY id) -> subscribed_websites (ORDER BY id) -> store_members (ORDER BY id)
    --
    -- All row locks remain held until transaction completion (COMMIT/ROLLBACK).
    -- No identity, ownership, linkage, or deletion decision relies on pre-lock reads.
    --
    -- Concurrent FK Operations Blocked:
    -- Holding row-level FOR UPDATE locks on CREATED parent records blocks any concurrent
    -- transaction attempting to INSERT into or UPDATE foreign keys on child tables
    -- (e.g. products, orders, subscribed_websites, business_module_records, store_members)
    -- because PostgreSQL's foreign key check triggers (ri_triggers.c) require acquiring
    -- a FOR KEY SHARE lock on referenced parent rows. Because FOR UPDATE conflicts
    -- directly with FOR KEY SHARE, concurrent dependent child insertions are serialized.
    -- Additionally, concurrent updates and deletions on CREATED rows are blocked by FOR UPDATE,
    -- and concurrent updates/deletions on REUSED rows are blocked by FOR SHARE.
    --
    -- Deadlock Analysis:
    -- Mathematical deadlock freedom cannot be guaranteed against arbitrary concurrent
    -- transactions (e.g. application transactions locking child tables then parent tables
    -- in reverse order). In the event of a lock wait cycle, PostgreSQL's internal
    -- deadlock detector (configured via deadlock_timeout) will automatically identify the
    -- cycle, abort the conflicting transaction with SQLSTATE 40P01 (deadlock_detected),
    -- and trigger a safe, clean transaction rollback, maintaining database integrity.
    -- =========================================================================
    -- 2.1 Lock target stores (CREATED FOR UPDATE, REUSED FOR SHARE)
    IF COALESCE(array_length(v_target_store_ids, 1), 0) > 0 THEN
        PERFORM s.id FROM public.stores s
        WHERE s.id = ANY(v_target_store_ids)
        ORDER BY s.id
        FOR UPDATE;
        GET DIAGNOSTICS v_locked_cnt = ROW_COUNT;
        IF v_locked_cnt <> array_length(v_target_store_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: Expected to lock % CREATED store row(s) FOR UPDATE, locked % (record missing or concurrently deleted).',
                array_length(v_target_store_ids, 1), v_locked_cnt;
        END IF;
    END IF;

    IF COALESCE(array_length(v_reused_store_ids, 1), 0) > 0 THEN
        PERFORM s.id FROM public.stores s
        WHERE s.id = ANY(v_reused_store_ids)
        ORDER BY s.id
        FOR SHARE;
        GET DIAGNOSTICS v_locked_cnt = ROW_COUNT;
        IF v_locked_cnt <> array_length(v_reused_store_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: Expected to lock % REUSED store row(s) FOR SHARE, locked % (record missing or concurrently deleted).',
                array_length(v_reused_store_ids, 1), v_locked_cnt;
        END IF;
    END IF;

    -- 2.2 Lock target websites (CREATED FOR UPDATE, REUSED FOR SHARE)
    IF COALESCE(array_length(v_target_site_ids, 1), 0) > 0 THEN
        PERFORM sw.id FROM public.subscribed_websites sw
        WHERE sw.id = ANY(v_target_site_ids)
        ORDER BY sw.id
        FOR UPDATE;
        GET DIAGNOSTICS v_locked_cnt = ROW_COUNT;
        IF v_locked_cnt <> array_length(v_target_site_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: Expected to lock % CREATED website row(s) FOR UPDATE, locked % (record missing or concurrently deleted).',
                array_length(v_target_site_ids, 1), v_locked_cnt;
        END IF;
    END IF;

    IF COALESCE(array_length(v_reused_site_ids, 1), 0) > 0 THEN
        PERFORM sw.id FROM public.subscribed_websites sw
        WHERE sw.id = ANY(v_reused_site_ids)
        ORDER BY sw.id
        FOR SHARE;
        GET DIAGNOSTICS v_locked_cnt = ROW_COUNT;
        IF v_locked_cnt <> array_length(v_reused_site_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: Expected to lock % REUSED website row(s) FOR SHARE, locked % (record missing or concurrently deleted).',
                array_length(v_reused_site_ids, 1), v_locked_cnt;
        END IF;
    END IF;

    -- 2.3 Lock target store_members (CREATED FOR UPDATE, REUSED FOR SHARE)
    IF COALESCE(array_length(v_target_member_ids, 1), 0) > 0 THEN
        PERFORM sm.id FROM public.store_members sm
        WHERE sm.id = ANY(v_target_member_ids)
        ORDER BY sm.id
        FOR UPDATE;
        GET DIAGNOSTICS v_locked_cnt = ROW_COUNT;
        IF v_locked_cnt <> array_length(v_target_member_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: Expected to lock % CREATED store_member row(s) FOR UPDATE, locked % (record missing or concurrently deleted).',
                array_length(v_target_member_ids, 1), v_locked_cnt;
        END IF;
    END IF;

    IF COALESCE(array_length(v_reused_member_ids, 1), 0) > 0 THEN
        PERFORM sm.id FROM public.store_members sm
        WHERE sm.id = ANY(v_reused_member_ids)
        ORDER BY sm.id
        FOR SHARE;
        GET DIAGNOSTICS v_locked_cnt = ROW_COUNT;
        IF v_locked_cnt <> array_length(v_reused_member_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: Expected to lock % REUSED store_member row(s) FOR SHARE, locked % (record missing or concurrently deleted).',
                array_length(v_reused_member_ids, 1), v_locked_cnt;
        END IF;
    END IF;

    -- =========================================================================
    -- 3. POST-LOCK REVALIDATION OF ALL 9 TARGET RECORDS & CROSS-RUN PROTECTION
    -- Performed strictly AFTER acquiring FOR UPDATE / FOR SHARE locks so that
    -- concurrent modifications before lock acquisition cannot invalidate deletion.
    -- Validates all 9 entities (CREATED and REUSED) for exact 1-to-1 bijection.
    -- =========================================================================
    -- 3.0 Re-verify provenance count = 9 and cross-run protection under locks
    SELECT COUNT(*) INTO v_provenance_cnt
    FROM public._staging_fixture_provenance
    WHERE fixture_run_id = v_target_run_id;

    IF v_provenance_cnt <> 9 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Provenance row count changed for run % (found %).', v_target_run_id, v_provenance_cnt;
    END IF;

    SELECT p2.fixture_run_id INTO v_conflicting_run
    FROM public._staging_fixture_provenance p1
    JOIN public._staging_fixture_provenance p2 ON p1.entity_id = p2.entity_id
    WHERE p1.fixture_run_id = v_target_run_id
      AND p1.status = 'CREATED'
      AND p2.fixture_run_id <> v_target_run_id
    ORDER BY p2.fixture_run_id
    LIMIT 1;

    IF v_conflicting_run IS NOT NULL THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Cross-run conflict detected with fixture run: %.', v_conflicting_run;
    END IF;

    -- 3.1 Post-lock Stores revalidation (Store A: audit-cafe-stg, Store B: audit-store-stg-b)
    IF (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.stores s ON s.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store'
          AND p.status IN ('CREATED', 'REUSED')
          AND s.slug = 'audit-cafe-stg' AND s.owner_id = v_owner_a_id
    ) <> 1 OR (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.stores s ON s.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store'
          AND p.status IN ('CREATED', 'REUSED')
          AND s.slug = 'audit-store-stg-b' AND s.owner_id = v_owner_b_id
    ) <> 1 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Expected stores (audit-cafe-stg, audit-store-stg-b) failed 1-to-1 identity or ownership validation under lock.';
    END IF;

    SELECT s.id INTO STRICT v_expected_store_a_id
    FROM public._staging_fixture_provenance p
    JOIN public.stores s ON s.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store'
      AND s.slug = 'audit-cafe-stg' AND s.owner_id = v_owner_a_id;

    SELECT s.id INTO STRICT v_expected_store_b_id
    FROM public._staging_fixture_provenance p
    JOIN public.stores s ON s.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store'
      AND s.slug = 'audit-store-stg-b' AND s.owner_id = v_owner_b_id;

    IF v_expected_store_a_id = v_expected_store_b_id
       OR NOT (v_expected_store_a_id = ANY(v_all_store_ids))
       OR NOT (v_expected_store_b_id = ANY(v_all_store_ids)) THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Store provenance ID bijection check failed.';
    END IF;

    -- 3.2 Post-lock Websites revalidation (Website A: audit-cafe, Website B: audit-store-b)
    IF (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.subscribed_websites sw ON sw.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'website'
          AND p.status IN ('CREATED', 'REUSED')
          AND sw.subdomain = 'audit-cafe' AND sw.user_id = v_owner_a_id AND sw.store_id = v_expected_store_a_id
    ) <> 1 OR (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.subscribed_websites sw ON sw.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'website'
          AND p.status IN ('CREATED', 'REUSED')
          AND sw.subdomain = 'audit-store-b' AND sw.user_id = v_owner_b_id AND sw.store_id = v_expected_store_b_id
    ) <> 1 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Expected websites (audit-cafe, audit-store-b) failed 1-to-1 subdomain, ownership, or store linkage validation under lock.';
    END IF;

    SELECT sw.id INTO STRICT v_expected_site_a_id
    FROM public._staging_fixture_provenance p
    JOIN public.subscribed_websites sw ON sw.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'website'
      AND sw.subdomain = 'audit-cafe' AND sw.user_id = v_owner_a_id AND sw.store_id = v_expected_store_a_id;

    SELECT sw.id INTO STRICT v_expected_site_b_id
    FROM public._staging_fixture_provenance p
    JOIN public.subscribed_websites sw ON sw.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'website'
      AND sw.subdomain = 'audit-store-b' AND sw.user_id = v_owner_b_id AND sw.store_id = v_expected_store_b_id;

    IF v_expected_site_a_id = v_expected_site_b_id
       OR NOT (v_expected_site_a_id = ANY(v_all_site_ids))
       OR NOT (v_expected_site_b_id = ANY(v_all_site_ids)) THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Website provenance ID bijection check failed.';
    END IF;

    -- 3.3 Post-lock Store Memberships revalidation (exact 1-to-1 match for A1, A2, A3, A4, B1)
    IF (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.store_members sm ON sm.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
          AND p.status IN ('CREATED', 'REUSED')
          AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.owner.a@goamaas.test'
          AND sm.user_id = v_owner_a_id AND sm.role = 'owner' AND sm.status = 'active'
    ) <> 1 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Store Member A1 (Owner A) provenance record failed exact 1-to-1 validation under lock.';
    END IF;
    SELECT sm.id INTO STRICT v_member_a1_id
    FROM public._staging_fixture_provenance p
    JOIN public.store_members sm ON sm.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
      AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.owner.a@goamaas.test'
      AND sm.user_id = v_owner_a_id AND sm.role = 'owner' AND sm.status = 'active';

    IF (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.store_members sm ON sm.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
          AND p.status IN ('CREATED', 'REUSED')
          AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.manager.a@goamaas.test'
          AND sm.user_id = v_manager_a_id AND sm.role = 'manager' AND sm.status = 'active'
    ) <> 1 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Store Member A2 (Manager A) provenance record failed exact 1-to-1 validation under lock.';
    END IF;
    SELECT sm.id INTO STRICT v_member_a2_id
    FROM public._staging_fixture_provenance p
    JOIN public.store_members sm ON sm.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
      AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.manager.a@goamaas.test'
      AND sm.user_id = v_manager_a_id AND sm.role = 'manager' AND sm.status = 'active';

    IF (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.store_members sm ON sm.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
          AND p.status IN ('CREATED', 'REUSED')
          AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.staff.a@goamaas.test'
          AND sm.user_id = v_staff_a_id AND sm.role = 'staff' AND sm.status = 'active'
    ) <> 1 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Store Member A3 (Staff A) provenance record failed exact 1-to-1 validation under lock.';
    END IF;
    SELECT sm.id INTO STRICT v_member_a3_id
    FROM public._staging_fixture_provenance p
    JOIN public.store_members sm ON sm.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
      AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.staff.a@goamaas.test'
      AND sm.user_id = v_staff_a_id AND sm.role = 'staff' AND sm.status = 'active';

    IF (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.store_members sm ON sm.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
          AND p.status IN ('CREATED', 'REUSED')
          AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.inactive.a@goamaas.test'
          AND sm.user_id = v_inactive_a_id AND sm.role = 'staff' AND sm.status = 'invited'
    ) <> 1 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Store Member A4 (Inactive A) provenance record failed exact 1-to-1 validation under lock.';
    END IF;
    SELECT sm.id INTO STRICT v_member_a4_id
    FROM public._staging_fixture_provenance p
    JOIN public.store_members sm ON sm.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
      AND sm.store_id = v_expected_store_a_id AND sm.email = 'stg.inactive.a@goamaas.test'
      AND sm.user_id = v_inactive_a_id AND sm.role = 'staff' AND sm.status = 'invited';

    IF (
        SELECT COUNT(*) FROM public._staging_fixture_provenance p
        JOIN public.store_members sm ON sm.id = p.entity_id
        WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
          AND p.status IN ('CREATED', 'REUSED')
          AND sm.store_id = v_expected_store_b_id AND sm.email = 'stg.owner.b@goamaas.test'
          AND sm.user_id = v_owner_b_id AND sm.role = 'owner' AND sm.status = 'active'
    ) <> 1 THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Store Member B1 (Owner B) provenance record failed exact 1-to-1 validation under lock.';
    END IF;
    SELECT sm.id INTO STRICT v_member_b1_id
    FROM public._staging_fixture_provenance p
    JOIN public.store_members sm ON sm.id = p.entity_id
    WHERE p.fixture_run_id = v_target_run_id AND p.entity_type = 'store_member'
      AND sm.store_id = v_expected_store_b_id AND sm.email = 'stg.owner.b@goamaas.test'
      AND sm.user_id = v_owner_b_id AND sm.role = 'owner' AND sm.status = 'active';

    SELECT COUNT(DISTINCT u.member_id) INTO v_distinct_resolved_members
    FROM unnest(ARRAY[v_member_a1_id, v_member_a2_id, v_member_a3_id, v_member_a4_id, v_member_b1_id]) AS u(member_id);

    IF v_distinct_resolved_members <> 5
       OR NOT (ARRAY[v_member_a1_id, v_member_a2_id, v_member_a3_id, v_member_a4_id, v_member_b1_id] <@ v_all_member_ids) THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Store member provenance ID bijection check failed.';
    END IF;

    -- 3.4 Post-lock CREATED vs REUSED isolation & parent-child consistency checks
    IF (v_target_store_ids && v_reused_store_ids)
       OR (v_target_site_ids && v_reused_site_ids)
       OR (v_target_member_ids && v_reused_member_ids) THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): Overlap detected between CREATED and REUSED target arrays.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.subscribed_websites sw
        WHERE sw.id = ANY(v_reused_site_ids) AND sw.store_id = ANY(v_target_store_ids)
    ) THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): A REUSED website belongs to a store marked CREATED; aborting to protect reused record.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.store_members sm
        WHERE sm.id = ANY(v_reused_member_ids) AND sm.store_id = ANY(v_target_store_ids)
    ) THEN
        RAISE EXCEPTION 'Rollback aborted (post-lock): A REUSED store_member belongs to a store marked CREATED; aborting to protect reused record.';
    END IF;

    -- =========================================================================
    -- 4. EXHAUSTIVE DYNAMIC RUNTIME FK CATALOG AUDIT (ZERO WHITELIST ASSUMPTION)
    -- Queries pg_constraint at runtime for ALL foreign keys referencing
    -- public.stores, public.subscribed_websites, and public.store_members.
    -- Validates confdeltype, parent_cols, child_cols, convalidated, and rejects
    -- unvalidated, unsupported, or ambiguous foreign keys.
    -- =========================================================================
    FOR v_fk_rec IN
        SELECT 
            c.conname,
            c.convalidated,
            c.confmatchtype,
            c.confdeltype,
            cls.relname AS child_relname,
            nsp.nspname AS child_schema,
            fcls.relname AS parent_relname,
            (
                SELECT array_agg(att.attname ORDER BY k.ord)
                FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = k.attnum
            ) AS child_cols,
            (
                SELECT array_agg(fatt.attname ORDER BY k.ord)
                FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute fatt ON fatt.attrelid = c.confrelid AND fatt.attnum = k.attnum
            ) AS parent_cols
        FROM pg_constraint c
        JOIN pg_class cls ON cls.oid = c.conrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        JOIN pg_class fcls ON fcls.oid = c.confrelid
        JOIN pg_namespace fnsp ON fnsp.oid = fcls.relnamespace
        WHERE c.contype = 'f'
          AND fnsp.nspname = 'public'
          AND fcls.relname IN ('stores', 'subscribed_websites', 'store_members')
        ORDER BY c.conrelid, c.conname
    LOOP
        -- 4.0 Audit outgoing foreign keys from _staging_fixture_provenance
        IF v_fk_rec.child_relname = '_staging_fixture_provenance' THEN
            RAISE EXCEPTION 'Rollback safety aborted: Unexpected outgoing foreign key % discovered on public._staging_fixture_provenance referencing %. Expected zero outgoing foreign keys.',
                v_fk_rec.conname, v_fk_rec.parent_relname;
        END IF;

        -- 4.1 Enforce that discovered FK constraint is fully validated
        IF NOT v_fk_rec.convalidated THEN
            RAISE EXCEPTION 'Rollback safety aborted: Foreign key % on %.% is not validated (convalidated is FALSE).',
                v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname;
        END IF;

        -- 4.2 Validate confmatchtype catalog value (reject NULL or unsupported match types such as PARTIAL 'p')
        -- Exact per-FK expected match type is enforced below in Section 4.4.
        IF v_fk_rec.confmatchtype IS NULL OR v_fk_rec.confmatchtype NOT IN ('s'::"char", 'f'::"char") THEN
            RAISE EXCEPTION 'Rollback safety aborted: Foreign key % on %.% has unsupported match type (confmatchtype: %).',
                v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.confmatchtype;
        END IF;

        -- 4.3 Validate column count, child columns, parent columns, and ordering
        IF array_length(v_fk_rec.child_cols, 1) IS NULL 
           OR array_length(v_fk_rec.parent_cols, 1) IS NULL 
           OR array_length(v_fk_rec.child_cols, 1) <> array_length(v_fk_rec.parent_cols, 1) THEN
            RAISE EXCEPTION 'Rollback safety aborted: Foreign key % column length mismatch between child (%) and parent (%).',
                v_fk_rec.conname, v_fk_rec.child_cols, v_fk_rec.parent_cols;
        END IF;

        -- 4.4 Validate confdeltype and confmatchtype against explicit repository schema evidence matrix
        -- Note: Only foreign keys verified in repository schema/migration DDL are admitted.
        -- Unestablished FKs (for example, website_blog_posts.website_id whose table DDL does not
        -- exist in supabase/ or proposed_migrations/) leave v_expected_confdeltype / v_expected_confmatchtype
        -- NULL and fail closed.
        -- For PostgreSQL REFERENCES clauses that omit MATCH, PostgreSQL records confmatchtype = 's' (MATCH SIMPLE);
        -- business_module_records explicitly declares MATCH SIMPLE (confmatchtype = 's').
        v_expected_confdeltype   := NULL;
        v_expected_confmatchtype := NULL;

        IF v_fk_rec.child_schema = 'public' AND v_fk_rec.parent_relname = 'stores' AND v_fk_rec.parent_cols = ARRAY['id']::name[] THEN
            IF v_fk_rec.child_relname = 'store_members' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (supabase/schema.sql:276)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:276)
            ELSIF v_fk_rec.child_relname = 'products' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (supabase/schema.sql:664)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:664)
            ELSIF v_fk_rec.child_relname = 'orders' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (supabase/schema.sql:719)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:719)
            ELSIF v_fk_rec.child_relname = 'customers' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (supabase/schema.sql:779)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:779)
            ELSIF v_fk_rec.child_relname = 'subscribed_websites' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'n'::"char"; -- SET NULL (supabase/schema.sql:832)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:832)
            ELSIF v_fk_rec.child_relname = 'inventory_movements' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (supabase/schema.sql:915)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:915)
            ELSIF v_fk_rec.child_relname = 'service_trials' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'n'::"char"; -- SET NULL (supabase/schema.sql:1041)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:1041)
            ELSIF v_fk_rec.child_relname = 'payment_requests' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'n'::"char"; -- SET NULL (supabase/schema.sql:1189)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:1189)
            ELSIF v_fk_rec.child_relname = 'merchant_checkout_settings' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (20261203:202)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; 20261203:202)
            ELSIF v_fk_rec.child_relname = 'merchant_payment_gateway_secrets' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (20261203:265)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; 20261203:265)
            ELSIF v_fk_rec.child_relname = 'website_blog_posts' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                v_expected_confdeltype   := 'n'::"char"; -- SET NULL (20261202:8)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; 20261202:8)
            END IF;

        ELSIF v_fk_rec.child_schema = 'public' AND v_fk_rec.parent_relname = 'subscribed_websites' THEN
            IF v_fk_rec.child_relname = 'products' AND v_fk_rec.child_cols = ARRAY['website_id']::name[] AND v_fk_rec.parent_cols = ARRAY['id']::name[] THEN
                v_expected_confdeltype   := 'n'::"char"; -- SET NULL (supabase/schema.sql:6548)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; schema.sql:6548)
            ELSIF v_fk_rec.child_relname = 'orders' AND v_fk_rec.child_cols = ARRAY['website_id']::name[] AND v_fk_rec.parent_cols = ARRAY['id']::name[] THEN
                v_expected_confdeltype   := 'n'::"char"; -- SET NULL (20261203:295)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; 20261203:295)
            ELSIF v_fk_rec.child_relname = 'merchant_checkout_settings' AND v_fk_rec.child_cols = ARRAY['website_id']::name[] AND v_fk_rec.parent_cols = ARRAY['id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (20261203:201)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; 20261203:201)
            ELSIF v_fk_rec.child_relname = 'merchant_payment_gateway_secrets' AND v_fk_rec.child_cols = ARRAY['website_id']::name[] AND v_fk_rec.parent_cols = ARRAY['id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (20261203:264)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (PostgreSQL default on REFERENCES; 20261203:264)
            ELSIF v_fk_rec.child_relname = 'business_module_records' AND v_fk_rec.child_cols = ARRAY['website_id', 'store_id']::name[] AND v_fk_rec.parent_cols = ARRAY['id', 'store_id']::name[] THEN
                v_expected_confdeltype   := 'c'::"char"; -- CASCADE (20261204:632)
                v_expected_confmatchtype := 's'::"char"; -- MATCH SIMPLE (explicit MATCH SIMPLE at 20261204:631, verified at 20261204:648)
            END IF;

        ELSIF v_fk_rec.parent_relname = 'store_members' THEN
            -- Zero child foreign keys exist referencing store_members in repository schema
            NULL;
        END IF;

        IF v_expected_confdeltype IS NULL OR v_expected_confmatchtype IS NULL THEN
            RAISE EXCEPTION 'Rollback safety aborted: Foreign key % on %.% referencing % (%) is not established in repository schema evidence (unverified action: %, match type: %). Failing closed.',
                v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.parent_relname, v_fk_rec.parent_cols, v_fk_rec.confdeltype, v_fk_rec.confmatchtype;
        END IF;

        IF v_fk_rec.confdeltype IS DISTINCT FROM v_expected_confdeltype THEN
            RAISE EXCEPTION 'Rollback safety aborted: Foreign key % on %.% has ON DELETE action % (expected % from repository schema specification).',
                v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.confdeltype, v_expected_confdeltype;
        END IF;

        IF v_fk_rec.confmatchtype IS DISTINCT FROM v_expected_confmatchtype THEN
            RAISE EXCEPTION 'Rollback safety aborted: Foreign key % on %.% has unexpected match type % (expected % from repository schema specification).',
                v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.confmatchtype, v_expected_confmatchtype;
        END IF;

        -- 4.5 Check FKs referencing stores
        IF v_fk_rec.parent_relname = 'stores' THEN
            IF v_fk_rec.parent_cols <> ARRAY['id']::name[] THEN
                RAISE EXCEPTION 'Rollback safety aborted: Foreign key % references unexpected columns % on stores (expected ARRAY[''id'']).',
                    v_fk_rec.conname, v_fk_rec.parent_cols;
            END IF;

            IF COALESCE(array_length(v_target_store_ids, 1), 0) > 0 THEN
                -- If child is subscribed_websites, verify that ONLY expected target websites reference target stores
                IF v_fk_rec.child_relname = 'subscribed_websites' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                    SELECT EXISTS (
                        SELECT 1 FROM public.subscribed_websites sw
                        WHERE sw.store_id = ANY(v_target_store_ids)
                          AND NOT (sw.id = ANY(v_target_site_ids))
                    ) INTO v_dep_found;

                    IF v_dep_found THEN
                        RAISE EXCEPTION 'Rollback safety aborted: Unexpected subscribed_websites record references target store outside this fixture run.';
                    END IF;

                -- If child is store_members, verify that ONLY expected target store members reference target stores
                ELSIF v_fk_rec.child_relname = 'store_members' AND v_fk_rec.child_cols = ARRAY['store_id']::name[] THEN
                    SELECT EXISTS (
                        SELECT 1 FROM public.store_members sm
                        WHERE sm.store_id = ANY(v_target_store_ids)
                          AND NOT (sm.id = ANY(v_target_member_ids))
                    ) INTO v_dep_found;

                    IF v_dep_found THEN
                        RAISE EXCEPTION 'Rollback safety aborted: Unexpected store_members record references target store outside this fixture run.';
                    END IF;

                -- For ALL other child tables referencing stores, any referencing row must abort rollback
                ELSIF array_length(v_fk_rec.child_cols, 1) = 1 THEN
                    v_dynamic_query := format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I = ANY($1))', 
                        v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.child_cols[1]);
                    EXECUTE v_dynamic_query INTO v_dep_found USING v_target_store_ids;

                    IF v_dep_found THEN
                        RAISE EXCEPTION 'Rollback safety aborted: Dependent data detected in table %.% (FK: %, column: %, confdeltype: %) referencing target store. Aborting to prevent cascading data loss.',
                            v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.conname, v_fk_rec.child_cols[1], v_fk_rec.confdeltype;
                    END IF;
                ELSE
                    RAISE EXCEPTION 'Rollback safety aborted: Unhandled composite foreign key % on table %.% referencing stores.',
                        v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname;
                END IF;
            END IF;
        END IF;

        -- 4.6 Check FKs referencing subscribed_websites
        IF v_fk_rec.parent_relname = 'subscribed_websites' THEN
            IF v_fk_rec.parent_cols NOT IN (ARRAY['id']::name[], ARRAY['id', 'store_id']::name[]) THEN
                RAISE EXCEPTION 'Rollback safety aborted: Foreign key % references unexpected columns % on subscribed_websites.',
                    v_fk_rec.conname, v_fk_rec.parent_cols;
            END IF;

            IF COALESCE(array_length(v_target_site_ids, 1), 0) > 0 THEN
                -- Composite FK: business_module_records(website_id, store_id)
                IF v_fk_rec.child_relname = 'business_module_records' 
                   AND v_fk_rec.child_cols = ARRAY['website_id', 'store_id']::name[] 
                   AND v_fk_rec.parent_cols = ARRAY['id', 'store_id']::name[] THEN
                    SELECT EXISTS (
                        SELECT 1 FROM public.business_module_records bmr
                        WHERE bmr.website_id = ANY(v_target_site_ids)
                    ) INTO v_dep_found;

                    IF v_dep_found THEN
                        RAISE EXCEPTION 'Rollback safety aborted: Dependent business_module_records detected referencing target website. Aborting.';
                    END IF;

                -- Single-column FK referencing subscribed_websites
                ELSIF array_length(v_fk_rec.child_cols, 1) = 1 AND v_fk_rec.parent_cols = ARRAY['id']::name[] THEN
                    v_dynamic_query := format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I = ANY($1))', 
                        v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.child_cols[1]);
                    EXECUTE v_dynamic_query INTO v_dep_found USING v_target_site_ids;

                    IF v_dep_found THEN
                        RAISE EXCEPTION 'Rollback safety aborted: Dependent data detected in table %.% (FK: %, column: %, confdeltype: %) referencing target website. Aborting to prevent cascading data loss.',
                            v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.conname, v_fk_rec.child_cols[1], v_fk_rec.confdeltype;
                    END IF;
                ELSE
                    RAISE EXCEPTION 'Rollback safety aborted: Unhandled foreign key % on table %.% referencing subscribed_websites.',
                        v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname;
                END IF;
            END IF;
        END IF;

        -- 4.7 Check FKs referencing store_members
        IF v_fk_rec.parent_relname = 'store_members' THEN
            IF v_fk_rec.parent_cols <> ARRAY['id']::name[] THEN
                RAISE EXCEPTION 'Rollback safety aborted: Foreign key % references unexpected columns % on store_members.',
                    v_fk_rec.conname, v_fk_rec.parent_cols;
            END IF;

            IF COALESCE(array_length(v_target_member_ids, 1), 0) > 0 THEN
                IF array_length(v_fk_rec.child_cols, 1) = 1 AND v_fk_rec.parent_cols = ARRAY['id']::name[] THEN
                    v_dynamic_query := format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I = ANY($1))', 
                        v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.child_cols[1]);
                    EXECUTE v_dynamic_query INTO v_dep_found USING v_target_member_ids;

                    IF v_dep_found THEN
                        RAISE EXCEPTION 'Rollback safety aborted: Dependent data detected in table %.% (FK: %, column: %, confdeltype: %) referencing target store member. Aborting.',
                            v_fk_rec.child_schema, v_fk_rec.child_relname, v_fk_rec.conname, v_fk_rec.child_cols[1], v_fk_rec.confdeltype;
                    END IF;
                ELSE
                    RAISE EXCEPTION 'Rollback safety aborted: Unhandled foreign key % on table %.% referencing store_members.',
                        v_fk_rec.conname, v_fk_rec.child_schema, v_fk_rec.child_relname;
                END IF;
            END IF;
        END IF;
    END LOOP;

    -- =========================================================================
    -- 5. TARGETED DELETION IN STRICT REVERSE-DEPENDENCY ORDER & EXACT ROW COUNTS
    -- Order: store_members -> subscribed_websites -> stores
    -- Deletes ONLY records marked status = 'CREATED' for v_target_run_id.
    -- =========================================================================
    SELECT COUNT(*) INTO v_expected_created_members 
    FROM public._staging_fixture_provenance 
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store_member' AND status = 'CREATED';

    IF v_expected_created_members <> COALESCE(array_length(v_target_member_ids, 1), 0) THEN
        RAISE EXCEPTION 'Rollback aborted: Internal CREATED store_member count mismatch.';
    END IF;

    IF v_expected_created_members > 0 THEN
        DELETE FROM public.store_members sm
        WHERE sm.id = ANY(v_target_member_ids);
        GET DIAGNOSTICS v_del_cnt = ROW_COUNT;
        IF v_del_cnt <> v_expected_created_members THEN
            RAISE EXCEPTION 'Rollback count mismatch: Expected to delete % CREATED store members, deleted %.', v_expected_created_members, v_del_cnt;
        END IF;
        RAISE NOTICE 'Deleted % CREATED store member records.', v_del_cnt;
    END IF;

    SELECT COUNT(*) INTO v_expected_created_websites 
    FROM public._staging_fixture_provenance 
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'website' AND status = 'CREATED';

    IF v_expected_created_websites <> COALESCE(array_length(v_target_site_ids, 1), 0) THEN
        RAISE EXCEPTION 'Rollback aborted: Internal CREATED website count mismatch.';
    END IF;

    IF v_expected_created_websites > 0 THEN
        DELETE FROM public.subscribed_websites sw
        WHERE sw.id = ANY(v_target_site_ids);
        GET DIAGNOSTICS v_del_cnt = ROW_COUNT;
        IF v_del_cnt <> v_expected_created_websites THEN
            RAISE EXCEPTION 'Rollback count mismatch: Expected to delete % CREATED websites, deleted %.', v_expected_created_websites, v_del_cnt;
        END IF;
        RAISE NOTICE 'Deleted % CREATED website records.', v_del_cnt;
    END IF;

    SELECT COUNT(*) INTO v_expected_created_stores 
    FROM public._staging_fixture_provenance 
    WHERE fixture_run_id = v_target_run_id AND entity_type = 'store' AND status = 'CREATED';

    IF v_expected_created_stores <> COALESCE(array_length(v_target_store_ids, 1), 0) THEN
        RAISE EXCEPTION 'Rollback aborted: Internal CREATED store count mismatch.';
    END IF;

    IF v_expected_created_stores > 0 THEN
        DELETE FROM public.stores s
        WHERE s.id = ANY(v_target_store_ids);
        GET DIAGNOSTICS v_del_cnt = ROW_COUNT;
        IF v_del_cnt <> v_expected_created_stores THEN
            RAISE EXCEPTION 'Rollback count mismatch: Expected to delete % CREATED stores, deleted %.', v_expected_created_stores, v_del_cnt;
        END IF;
        RAISE NOTICE 'Deleted % CREATED store records.', v_del_cnt;
    END IF;

    -- Verify all REUSED records remain intact post-deletion
    IF COALESCE(array_length(v_reused_store_ids, 1), 0) > 0 THEN
        SELECT COUNT(*) INTO v_cnt FROM public.stores WHERE id = ANY(v_reused_store_ids);
        IF v_cnt <> array_length(v_reused_store_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: REUSED store count changed after deletion (expected %, found %).',
                array_length(v_reused_store_ids, 1), v_cnt;
        END IF;
    END IF;

    IF COALESCE(array_length(v_reused_site_ids, 1), 0) > 0 THEN
        SELECT COUNT(*) INTO v_cnt FROM public.subscribed_websites WHERE id = ANY(v_reused_site_ids);
        IF v_cnt <> array_length(v_reused_site_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: REUSED website count changed after deletion (expected %, found %).',
                array_length(v_reused_site_ids, 1), v_cnt;
        END IF;
    END IF;

    IF COALESCE(array_length(v_reused_member_ids, 1), 0) > 0 THEN
        SELECT COUNT(*) INTO v_cnt FROM public.store_members WHERE id = ANY(v_reused_member_ids);
        IF v_cnt <> array_length(v_reused_member_ids, 1) THEN
            RAISE EXCEPTION 'Rollback aborted: REUSED store_member count changed after deletion (expected %, found %).',
                array_length(v_reused_member_ids, 1), v_cnt;
        END IF;
    END IF;

    -- =========================================================================
    -- 6. CLEANUP PROVENANCE RECORDS FOR THIS RUN (NO AUTO DROP TABLE)
    -- =========================================================================
    DELETE FROM public._staging_fixture_provenance WHERE fixture_run_id = v_target_run_id;
    GET DIAGNOSTICS v_del_cnt = ROW_COUNT;
    IF v_del_cnt <> 9 THEN
        RAISE EXCEPTION 'Rollback count mismatch: Expected to delete 9 provenance records for run %, deleted %.', v_target_run_id, v_del_cnt;
    END IF;

    RAISE NOTICE 'GoAMAAS Staging Fixture Rollback executed successfully for run %. REUSED records, Auth users, and unrelated app data were strictly preserved.', v_target_run_id;
END $$;

COMMIT;
*/
