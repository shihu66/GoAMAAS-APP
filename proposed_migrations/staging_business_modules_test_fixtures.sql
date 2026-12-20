/*******************************************************************************
 * GOAMAAS STAGING BUSINESS MODULES TEST FIXTURES (IQ200 PERSISTENT PROVENANCE SEEDER)
 * Target Supabase Project: umiheyukaddfaupsyooh (Staging Only)
 * Purpose: Seed dedicated staging test fixtures for verification harness with 
 *          transaction-scoped advisory locks, strict conflict detection, UUID-based
 *          run IDs, exhaustive schema drift validation, and persistent provenance recording.
 * Safety Rules:
 *   - Never modifies existing Stores, Websites, or store_members.
 *   - Records exact creation provenance in staging-only table _staging_fixture_provenance.
 *   - Performs exact schema, type, nullability, constraint, RLS, and grant verification.
 *   - Verifies store_members uniqueness constraints and eliminates UUID max() aggregation.
 *   - Fails closed on concurrent conflicts, schema drift, or unverified records.
 *   - Newly created websites use status='active' (see Sections 4 & 5 for staging
 *     implications: active subscription state in Staging owner/store workflows,
 *     default payment_status='pending' / deployment_status='deploying' so excluded
 *     from live paid storefront lookups, isolated to .staging.amaas.xyz).
 *******************************************************************************/

BEGIN;

-- Acquire a transaction-scoped advisory lock for GoAMAAS staging fixture seeding.
-- Note: An advisory lock serializes only cooperating fixture scripts that acquire this exact
-- lock key; it does NOT serialize uncooperative application writes or arbitrary concurrent transactions.
SELECT pg_advisory_xact_lock(bigint '73892140928374');

-- Ensure staging-only provenance tracking table exists with strict constraints and RLS
CREATE TABLE IF NOT EXISTS public._staging_fixture_provenance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fixture_run_id TEXT NOT NULL,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('store', 'website', 'store_member')),
    entity_id UUID NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('CREATED', 'REUSED')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_run_entity UNIQUE (fixture_run_id, entity_id)
);

-- Enable RLS and lock down access from anon and authenticated roles
ALTER TABLE public._staging_fixture_provenance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._staging_fixture_provenance FROM PUBLIC, anon, authenticated;
GRANT ALL ON public._staging_fixture_provenance TO postgres, service_role;

DO $$
DECLARE
    v_owner_a_id    CONSTANT UUID := '02c209e0-0b3c-427e-bfa9-59f588eed055';
    v_manager_a_id  CONSTANT UUID := '0a7bf18e-c5d6-4c0f-b030-5af3387c382d';
    v_staff_a_id    CONSTANT UUID := '2d81fabf-7cfc-4109-9413-cac24c5dda0c';
    v_inactive_a_id CONSTANT UUID := '0beb3a70-50b7-4cc9-9073-58092bc33cd2';
    v_owner_b_id    CONSTANT UUID := '4ea8e031-6875-4590-b02f-61dac07aee94';

    -- Collision-resistant UUID-based run ID
    v_fixture_run_id   TEXT := 'stg-run-' || gen_random_uuid()::TEXT;
    v_store_a_id       UUID;
    v_store_b_id       UUID;
    v_store_a_owner    UUID;
    v_store_b_owner    UUID;
    v_site_a_id        UUID;
    v_site_b_id        UUID;
    v_site_a_user      UUID;
    v_site_b_user      UUID;
    v_member_id        UUID;
    v_cnt              INTEGER;
    v_total_con_cnt    INTEGER;
    v_chk_cnt          INTEGER;
    v_pk_valid         BOOLEAN;
    v_uq_valid         BOOLEAN;
    v_slug_unique_exists BOOLEAN;
    v_subdomain_unique_exists BOOLEAN;
    v_sm_unique_exists BOOLEAN;
    v_expr             TEXT;
    v_prior_role       TEXT;
BEGIN
    RAISE NOTICE 'Starting GoAMAAS Staging Fixture Seeding with Collision-Resistant Run ID: %', v_fixture_run_id;

    -- =========================================================================
    -- 0. EXHAUSTIVE SCHEMA DRIFT & SECURITY VALIDATION OF PROVENANCE TABLE
    -- =========================================================================
    -- 0.1 Verify table existence and base table type
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' AND table_type = 'BASE TABLE'
    ) THEN
        RAISE EXCEPTION 'Schema drift error: public._staging_fixture_provenance table is missing.';
    END IF;

    -- 0.2 Verify EXACT column count (must be exactly 6 columns, no unexpected columns)
    SELECT COUNT(*) INTO v_cnt 
    FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance';

    IF v_cnt <> 6 THEN
        RAISE EXCEPTION 'Schema drift error: public._staging_fixture_provenance contains % columns (expected exactly 6).', v_cnt;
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
        RAISE EXCEPTION 'Schema drift error: public._staging_fixture_provenance columns, types, nullabilities, or exact defaults do not match expected specification.';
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
        RAISE EXCEPTION 'Schema drift error: Validated single-column PRIMARY KEY on public._staging_fixture_provenance(id) is missing.';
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
        RAISE EXCEPTION 'Schema drift error: Validated UNIQUE constraint on public._staging_fixture_provenance(fixture_run_id, entity_id) is missing.';
    END IF;

    -- 0.6 Verify total constraint count on table (must be exactly 4: 1 PK, 1 UQ, 2 CHECK)
    SELECT COUNT(*) INTO v_total_con_cnt
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_total_con_cnt <> 4 THEN
        RAISE EXCEPTION 'Schema drift error: Expected exactly 4 total constraints on public._staging_fixture_provenance (1 PK, 1 UQ, 2 CHECK), found %.', v_total_con_cnt;
    END IF;

    -- 0.7 Verify EXACT number of CHECK constraints (must be exactly 2, reject unexpected additional constraints)
    SELECT COUNT(*) INTO v_chk_cnt 
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
      AND con.contype = 'c';

    IF v_chk_cnt <> 2 THEN
        RAISE EXCEPTION 'Schema drift error: Expected exactly 2 CHECK constraints on public._staging_fixture_provenance, found %.', v_chk_cnt;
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
        RAISE EXCEPTION 'Schema drift error: Exact CHECK constraint definition for entity_type does not match expected specification. Found: %', v_expr;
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
        RAISE EXCEPTION 'Schema drift error: Exact CHECK constraint definition for status does not match expected specification. Found: %', v_expr;
    END IF;

    -- 0.10 Verify RLS enabled on table
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace 
        WHERE n.nspname = 'public' AND c.relname = '_staging_fixture_provenance' AND c.relrowsecurity = TRUE
    ) THEN
        RAISE EXCEPTION 'Security drift error: RLS is not enabled on public._staging_fixture_provenance.';
    END IF;

    -- 0.11 Verify no leaky grants to untrusted roles (PUBLIC, anon, authenticated)
    IF EXISTS (
        SELECT 1 FROM information_schema.role_table_grants 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND grantee IN ('anon', 'authenticated', 'PUBLIC')
    ) THEN
        RAISE EXCEPTION 'Security drift error: Unintended grants exist for anon/authenticated/PUBLIC on public._staging_fixture_provenance.';
    END IF;

    -- 0.12 Verify table owner is an authorized administrative role
    IF NOT EXISTS (
        SELECT 1 FROM pg_tables 
        WHERE schemaname = 'public' AND tablename = '_staging_fixture_provenance'
          AND tableowner IN ('postgres', current_user, 'supabase_admin')
    ) THEN
        RAISE EXCEPTION 'Security drift error: Unauthorized table owner detected for public._staging_fixture_provenance.';
    END IF;

    -- =========================================================================
    -- 0.13 STORES SLUG UNIQUE INDEX / CONSTRAINT SAFETY VERIFICATION
    -- =========================================================================
    -- Verify public.stores.slug has an applicable, valid, immediate, non-deferrable,
    -- non-partial, non-expression unique constraint or btree unique index on exact ARRAY['slug']
    IF EXISTS (
        SELECT 1 FROM pg_index ind
        JOIN pg_class cls ON cls.oid = ind.indrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        WHERE nsp.nspname = 'public' AND cls.relname = 'stores'
          AND ind.indisunique = TRUE
          AND (NOT ind.indisvalid OR NOT ind.indisready OR NOT ind.indislive OR NOT ind.indimmediate)
    ) THEN
        RAISE EXCEPTION 'Uniqueness safety error: Invalid, unready, dead, or non-immediate unique index detected on public.stores. Failing closed.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        JOIN pg_index ind ON ind.indexrelid = con.conindid
        WHERE nsp.nspname = 'public' AND cls.relname = 'stores'
          AND con.contype = 'u' AND con.convalidated = TRUE
          AND con.condeferrable = FALSE AND con.condeferred = FALSE
          AND ind.indimmediate = TRUE AND ind.indisvalid = TRUE AND ind.indisready = TRUE AND ind.indislive = TRUE
          AND ind.indpred IS NULL AND ind.indexprs IS NULL
          AND ind.indnkeyatts = 1 AND ind.indnatts = 1
          AND (
              SELECT array_agg(att.attname ORDER BY array_position(con.conkey, att.attnum))
              FROM pg_attribute att
              WHERE att.attrelid = cls.oid AND att.attnum = ANY(con.conkey)
          ) = ARRAY['slug']::name[]
    ) INTO v_slug_unique_exists;

    IF NOT v_slug_unique_exists THEN
        SELECT EXISTS (
            SELECT 1 FROM pg_index ind
            JOIN pg_class cls ON cls.oid = ind.indrelid
            JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
            JOIN pg_class icls ON icls.oid = ind.indexrelid
            JOIN pg_am am ON am.oid = icls.relam
            WHERE nsp.nspname = 'public' AND cls.relname = 'stores'
              AND am.amname = 'btree'
              AND ind.indisunique = TRUE
              AND ind.indimmediate = TRUE
              AND ind.indisvalid = TRUE
              AND ind.indisready = TRUE
              AND ind.indislive = TRUE
              AND ind.indpred IS NULL
              AND ind.indexprs IS NULL
              AND ind.indnkeyatts = 1
              AND ind.indnatts = 1
              AND (
                  SELECT array_agg(att.attname ORDER BY k.ord)
                  FROM unnest(string_to_array(ind.indkey::text, ' ')::int2[]) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute att ON att.attrelid = cls.oid AND att.attnum = k.attnum
              ) = ARRAY['slug']::name[]
        ) INTO v_slug_unique_exists;
    END IF;

    IF NOT v_slug_unique_exists THEN
        RAISE EXCEPTION 'Uniqueness safety error: Valid, immediate, non-partial, non-expression unique constraint or index on public.stores(slug) is missing. Concurrent store creation safety cannot be guaranteed; failing closed.';
    END IF;

    -- =========================================================================
    -- 0.14 SUBSCRIBED WEBSITES SUBDOMAIN UNIQUE INDEX / CONSTRAINT SAFETY VERIFICATION
    -- =========================================================================
    -- Verify public.subscribed_websites.subdomain has an applicable, valid, immediate,
    -- non-deferrable, non-partial, non-expression unique constraint or btree unique index on exact ARRAY['subdomain']
    IF EXISTS (
        SELECT 1 FROM pg_index ind
        JOIN pg_class cls ON cls.oid = ind.indrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        WHERE nsp.nspname = 'public' AND cls.relname = 'subscribed_websites'
          AND ind.indisunique = TRUE
          AND (NOT ind.indisvalid OR NOT ind.indisready OR NOT ind.indislive OR NOT ind.indimmediate)
    ) THEN
        RAISE EXCEPTION 'Uniqueness safety error: Invalid, unready, dead, or non-immediate unique index detected on public.subscribed_websites. Failing closed.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        JOIN pg_index ind ON ind.indexrelid = con.conindid
        WHERE nsp.nspname = 'public' AND cls.relname = 'subscribed_websites'
          AND con.contype = 'u' AND con.convalidated = TRUE
          AND con.condeferrable = FALSE AND con.condeferred = FALSE
          AND ind.indimmediate = TRUE AND ind.indisvalid = TRUE AND ind.indisready = TRUE AND ind.indislive = TRUE
          AND ind.indpred IS NULL AND ind.indexprs IS NULL
          AND ind.indnkeyatts = 1 AND ind.indnatts = 1
          AND (
              SELECT array_agg(att.attname ORDER BY array_position(con.conkey, att.attnum))
              FROM pg_attribute att
              WHERE att.attrelid = cls.oid AND att.attnum = ANY(con.conkey)
          ) = ARRAY['subdomain']::name[]
    ) INTO v_subdomain_unique_exists;

    IF NOT v_subdomain_unique_exists THEN
        SELECT EXISTS (
            SELECT 1 FROM pg_index ind
            JOIN pg_class cls ON cls.oid = ind.indrelid
            JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
            JOIN pg_class icls ON icls.oid = ind.indexrelid
            JOIN pg_am am ON am.oid = icls.relam
            WHERE nsp.nspname = 'public' AND cls.relname = 'subscribed_websites'
              AND am.amname = 'btree'
              AND ind.indisunique = TRUE
              AND ind.indimmediate = TRUE
              AND ind.indisvalid = TRUE
              AND ind.indisready = TRUE
              AND ind.indislive = TRUE
              AND ind.indpred IS NULL
              AND ind.indexprs IS NULL
              AND ind.indnkeyatts = 1
              AND ind.indnatts = 1
              AND (
                  SELECT array_agg(att.attname ORDER BY k.ord)
                  FROM unnest(string_to_array(ind.indkey::text, ' ')::int2[]) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute att ON att.attrelid = cls.oid AND att.attnum = k.attnum
              ) = ARRAY['subdomain']::name[]
        ) INTO v_subdomain_unique_exists;
    END IF;

    IF NOT v_subdomain_unique_exists THEN
        RAISE EXCEPTION 'Uniqueness safety error: Valid, immediate, non-partial, non-expression unique constraint or index on public.subscribed_websites(subdomain) is missing. Concurrent website creation safety cannot be guaranteed; failing closed.';
    END IF;

    -- =========================================================================
    -- 0.15 STORE MEMBERS UNIQUE INDEX / CONSTRAINT SAFETY VERIFICATION
    -- =========================================================================
    -- Verify public.store_members has an applicable, valid, immediate, non-deferrable,
    -- non-partial, non-expression unique constraint or btree unique index on exact ARRAY['store_id', 'email']
    IF EXISTS (
        SELECT 1 FROM pg_index ind
        JOIN pg_class cls ON cls.oid = ind.indrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        WHERE nsp.nspname = 'public' AND cls.relname = 'store_members'
          AND ind.indisunique = TRUE
          AND (NOT ind.indisvalid OR NOT ind.indisready OR NOT ind.indislive OR NOT ind.indimmediate)
    ) THEN
        RAISE EXCEPTION 'Membership safety error: Invalid, unready, dead, or non-immediate unique index detected on public.store_members. Failing closed.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
        JOIN pg_index ind ON ind.indexrelid = con.conindid
        WHERE nsp.nspname = 'public' AND cls.relname = 'store_members'
          AND con.contype = 'u' AND con.convalidated = TRUE
          AND con.condeferrable = FALSE AND con.condeferred = FALSE
          AND ind.indimmediate = TRUE AND ind.indisvalid = TRUE AND ind.indisready = TRUE AND ind.indislive = TRUE
          AND ind.indpred IS NULL AND ind.indexprs IS NULL
          AND ind.indnkeyatts = 2 AND ind.indnatts = 2
          AND (
              SELECT array_agg(att.attname ORDER BY array_position(con.conkey, att.attnum))
              FROM pg_attribute att
              WHERE att.attrelid = cls.oid AND att.attnum = ANY(con.conkey)
          ) = ARRAY['store_id', 'email']::name[]
    ) INTO v_sm_unique_exists;

    IF NOT v_sm_unique_exists THEN
        SELECT EXISTS (
            SELECT 1 FROM pg_index ind
            JOIN pg_class cls ON cls.oid = ind.indrelid
            JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
            JOIN pg_class icls ON icls.oid = ind.indexrelid
            JOIN pg_am am ON am.oid = icls.relam
            WHERE nsp.nspname = 'public' AND cls.relname = 'store_members'
              AND am.amname = 'btree'
              AND ind.indisunique = TRUE
              AND ind.indimmediate = TRUE
              AND ind.indisvalid = TRUE
              AND ind.indisready = TRUE
              AND ind.indislive = TRUE
              AND ind.indpred IS NULL
              AND ind.indexprs IS NULL
              AND ind.indnkeyatts = 2
              AND ind.indnatts = 2
              AND (
                  SELECT array_agg(att.attname ORDER BY k.ord)
                  FROM unnest(string_to_array(ind.indkey::text, ' ')::int2[]) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute att ON att.attrelid = cls.oid AND att.attnum = k.attnum
              ) = ARRAY['store_id', 'email']::name[]
        ) INTO v_sm_unique_exists;
    END IF;

    IF NOT v_sm_unique_exists THEN
        RAISE EXCEPTION 'Membership safety error: Valid, immediate, non-partial, non-expression unique constraint or index on public.store_members(store_id, email) is missing. Concurrent membership creation safety cannot be guaranteed; failing closed.';
    END IF;

    -- =========================================================================
    -- 1. AUTH USER EXISTENCE & EXACT MAPPING VERIFICATION
    -- =========================================================================
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_owner_a_id AND email = 'stg.owner.a@goamaas.test') THEN
        RAISE EXCEPTION 'Fixture setup aborted: Owner A Auth user (stg.owner.a@goamaas.test) not found or UUID mismatch.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_manager_a_id AND email = 'stg.manager.a@goamaas.test') THEN
        RAISE EXCEPTION 'Fixture setup aborted: Manager A Auth user not found or UUID mismatch.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_staff_a_id AND email = 'stg.staff.a@goamaas.test') THEN
        RAISE EXCEPTION 'Fixture setup aborted: Staff A Auth user not found or UUID mismatch.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_inactive_a_id AND email = 'stg.inactive.a@goamaas.test') THEN
        RAISE EXCEPTION 'Fixture setup aborted: Inactive A Auth user not found or UUID mismatch.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_owner_b_id AND email = 'stg.owner.b@goamaas.test') THEN
        RAISE EXCEPTION 'Fixture setup aborted: Owner B Auth user not found or UUID mismatch.';
    END IF;

    SELECT COUNT(*) INTO v_cnt FROM auth.users WHERE email IN (
        'stg.owner.a@goamaas.test',
        'stg.manager.a@goamaas.test',
        'stg.staff.a@goamaas.test',
        'stg.inactive.a@goamaas.test',
        'stg.owner.b@goamaas.test'
    );
    IF v_cnt <> 5 THEN
        RAISE EXCEPTION 'Fixture setup aborted: Expected exactly 5 staging test auth accounts, found %.', v_cnt;
    END IF;

    -- =========================================================================
    -- 2. SAFE STORE A SETUP (audit-cafe-stg)
    -- =========================================================================
    SELECT COUNT(*) INTO v_cnt FROM public.stores WHERE slug = 'audit-cafe-stg';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Fixture corruption error: Multiple stores found for slug audit-cafe-stg.';
    END IF;

    SELECT id, owner_id INTO v_store_a_id, v_store_a_owner 
    FROM public.stores WHERE slug = 'audit-cafe-stg' FOR UPDATE;

    IF v_store_a_id IS NOT NULL THEN
        IF v_store_a_owner IS DISTINCT FROM v_owner_a_id THEN
            RAISE EXCEPTION 'Fixture conflict: Store A (audit-cafe-stg) already exists but belongs to user % instead of Owner A (%).', v_store_a_owner, v_owner_a_id;
        END IF;

        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store', v_store_a_id, 'REUSED');
        
        RAISE NOTICE 'Reusing verified Store A ID: % (Recorded as REUSED)', v_store_a_id;
    ELSE
        INSERT INTO public.stores (owner_id, name, slug, category, currency, phone, address)
        VALUES (v_owner_a_id, 'Audit Café Staging', 'audit-cafe-stg', 'Restaurant', '৳', '+8801700000001', 'Staging Gulshan Dhaka')
        RETURNING id INTO v_store_a_id;
        
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store', v_store_a_id, 'CREATED');
        
        RAISE NOTICE 'Created new Store A ID: % (Recorded as CREATED)', v_store_a_id;
    END IF;

    -- =========================================================================
    -- 3. SAFE STORE B SETUP (audit-store-stg-b)
    -- =========================================================================
    SELECT COUNT(*) INTO v_cnt FROM public.stores WHERE slug = 'audit-store-stg-b';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Fixture corruption error: Multiple stores found for slug audit-store-stg-b.';
    END IF;

    SELECT id, owner_id INTO v_store_b_id, v_store_b_owner 
    FROM public.stores WHERE slug = 'audit-store-stg-b' FOR UPDATE;

    IF v_store_b_id IS NOT NULL THEN
        IF v_store_b_owner IS DISTINCT FROM v_owner_b_id THEN
            RAISE EXCEPTION 'Fixture conflict: Store B (audit-store-stg-b) already exists but belongs to user % instead of Owner B (%).', v_store_b_owner, v_owner_b_id;
        END IF;

        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store', v_store_b_id, 'REUSED');
        
        RAISE NOTICE 'Reusing verified Store B ID: % (Recorded as REUSED)', v_store_b_id;
    ELSE
        INSERT INTO public.stores (owner_id, name, slug, category, currency, phone, address)
        VALUES (v_owner_b_id, 'Audit Store Staging B', 'audit-store-stg-b', 'General', '৳', '+8801700000005', 'Staging Banani Dhaka')
        RETURNING id INTO v_store_b_id;

        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store', v_store_b_id, 'CREATED');
        
        RAISE NOTICE 'Created new Store B ID: % (Recorded as CREATED)', v_store_b_id;
    END IF;

    -- =========================================================================
    -- 4. SAFE WEBSITE A SETUP (subdomain: audit-cafe)
    -- =========================================================================
    SELECT COUNT(*) INTO v_cnt FROM public.subscribed_websites WHERE subdomain = 'audit-cafe';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Fixture corruption error: Multiple subscribed_websites found for subdomain audit-cafe.';
    END IF;

    SELECT id, user_id INTO v_site_a_id, v_site_a_user 
    FROM public.subscribed_websites WHERE subdomain = 'audit-cafe' FOR UPDATE;

    IF v_site_a_id IS NOT NULL THEN
        IF v_site_a_user IS DISTINCT FROM v_owner_a_id THEN
            RAISE EXCEPTION 'Fixture conflict: Website A (audit-cafe) already exists but belongs to user % instead of Owner A (%).', v_site_a_user, v_owner_a_id;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.subscribed_websites WHERE id = v_site_a_id AND store_id = v_store_a_id) THEN
            RAISE EXCEPTION 'Fixture conflict: Website A (audit-cafe) exists but is linked to a different store.';
        END IF;

        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'website', v_site_a_id, 'REUSED');
        
        RAISE NOTICE 'Reusing verified Website A ID: % (Recorded as REUSED)', v_site_a_id;
    ELSE
        INSERT INTO public.subscribed_websites (
            user_id, store_id, business_name, niche, subdomain, full_domain, template_id, template_name, status, plan_tier, monthly_fee, currency, config
        ) VALUES (
            -- Newly created websites explicitly use status = 'active' (allowed by chk_subscribed_websites_status)
            -- Staging implications: marks the fixture subscription active for owner/store module tests while
            -- payment_status ('pending') and deployment_status ('deploying') retain safe defaults, keeping it
            -- out of idx_subscribed_websites_lookup_live (which requires deployment_status='live' AND payment_status='paid').
            -- Strictly isolated to umiheyukaddfaupsyooh (.staging.amaas.xyz); never seed into Production.
            v_owner_a_id, v_store_a_id, 'Audit Café Staging', 'restaurant', 'audit-cafe', 'audit-cafe.staging.amaas.xyz', 'restaurant_classic', 'Restaurant Classic', 'active', 'AMAAS Website Lite', 600, '৳', '{"primaryColor":"#3b82f6"}'::jsonb
        )
        RETURNING id INTO v_site_a_id;

        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'website', v_site_a_id, 'CREATED');
        
        RAISE NOTICE 'Created new Website A ID: % (Recorded as CREATED)', v_site_a_id;
    END IF;

    -- =========================================================================
    -- 5. SAFE WEBSITE B SETUP (subdomain: audit-store-b)
    -- =========================================================================
    SELECT COUNT(*) INTO v_cnt FROM public.subscribed_websites WHERE subdomain = 'audit-store-b';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Fixture corruption error: Multiple subscribed_websites found for subdomain audit-store-b.';
    END IF;

    SELECT id, user_id INTO v_site_b_id, v_site_b_user 
    FROM public.subscribed_websites WHERE subdomain = 'audit-store-b' FOR UPDATE;

    IF v_site_b_id IS NOT NULL THEN
        IF v_site_b_user IS DISTINCT FROM v_owner_b_id THEN
            RAISE EXCEPTION 'Fixture conflict: Website B (audit-store-b) already exists but belongs to user % instead of Owner B (%).', v_site_b_user, v_owner_b_id;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.subscribed_websites WHERE id = v_site_b_id AND store_id = v_store_b_id) THEN
            RAISE EXCEPTION 'Fixture conflict: Website B (audit-store-b) exists but is linked to a different store.';
        END IF;

        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'website', v_site_b_id, 'REUSED');
        
        RAISE NOTICE 'Reusing verified Website B ID: % (Recorded as REUSED)', v_site_b_id;
    ELSE
        INSERT INTO public.subscribed_websites (
            user_id, store_id, business_name, niche, subdomain, full_domain, template_id, template_name, status, plan_tier, monthly_fee, currency, config
        ) VALUES (
            -- Newly created websites explicitly use status = 'active' (see Website A note for staging implications).
            v_owner_b_id, v_store_b_id, 'Audit Store Staging B', 'ecommerce', 'audit-store-b', 'audit-store-b.staging.amaas.xyz', 'ecommerce_modern', 'E-Commerce Modern', 'active', 'AMAAS Website Lite', 600, '৳', '{"primaryColor":"#10b981"}'::jsonb
        )
        RETURNING id INTO v_site_b_id;

        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'website', v_site_b_id, 'CREATED');
        
        RAISE NOTICE 'Created new Website B ID: % (Recorded as CREATED)', v_site_b_id;
    END IF;

    -- =========================================================================
    -- 6. STRICT MEMBERSHIP CONFLICT VALIDATION & SEEDING (AVOIDING MAX(UUID))
    -- =========================================================================
    -- protect_store_membership() permits backend maintenance INSERTs ONLY when
    -- v_active_role = 'service_role' OR session_user = 'service_role' (or public.is_admin()).
    -- Unlike protect_store_ownership() and protect_subscribed_website_security(),
    -- protect_store_membership() restricts direct table-owner/postgres auth.uid() IS NULL
    -- maintenance to TG_OP = 'DELETE'. Therefore, each store_members INSERT below runs
    -- under a legitimate, narrowly scoped `SET LOCAL ROLE service_role` (which PostgreSQL
    -- enforces via role membership and rejects for unprivileged sessions) and restores
    -- the prior role immediately afterward before recording provenance.
    IF auth.uid() IS NOT NULL THEN
        RAISE EXCEPTION 'Security safety error: Staging fixture seeding must execute in an administrative session with auth.uid() IS NULL.';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
        RAISE EXCEPTION 'Environment safety error: Required role service_role does not exist.';
    END IF;

    v_prior_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');

    -- Member A1: Owner A
    SELECT COUNT(*) INTO v_cnt FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.owner.a@goamaas.test';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Membership corruption error: Multiple store_members found for Store A and stg.owner.a@goamaas.test.';
    END IF;

    IF v_cnt = 1 THEN
        SELECT id INTO STRICT v_member_id FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.owner.a@goamaas.test' FOR UPDATE;
        IF NOT EXISTS (SELECT 1 FROM public.store_members WHERE id = v_member_id AND user_id = v_owner_a_id AND role = 'owner' AND status = 'active') THEN
            RAISE EXCEPTION 'Membership conflict: Store A owner membership for stg.owner.a@goamaas.test has mismatched attributes.';
        END IF;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'REUSED');
    ELSE
        BEGIN
            IF v_prior_role IS DISTINCT FROM 'service_role' THEN
                SET LOCAL ROLE service_role;
            END IF;

            INSERT INTO public.store_members (store_id, user_id, name, email, role, status)
            VALUES (v_store_a_id, v_owner_a_id, 'Owner A', 'stg.owner.a@goamaas.test', 'owner', 'active')
            RETURNING id INTO v_member_id;

            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
        EXCEPTION WHEN OTHERS THEN
            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
            RAISE;
        END;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'CREATED');
    END IF;

    -- Member A2: Manager A
    SELECT COUNT(*) INTO v_cnt FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.manager.a@goamaas.test';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Membership corruption error: Multiple store_members found for Store A and stg.manager.a@goamaas.test.';
    END IF;

    IF v_cnt = 1 THEN
        SELECT id INTO STRICT v_member_id FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.manager.a@goamaas.test' FOR UPDATE;
        IF NOT EXISTS (SELECT 1 FROM public.store_members WHERE id = v_member_id AND user_id = v_manager_a_id AND role = 'manager' AND status = 'active') THEN
            RAISE EXCEPTION 'Membership conflict: Store A manager membership has mismatched attributes.';
        END IF;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'REUSED');
    ELSE
        BEGIN
            IF v_prior_role IS DISTINCT FROM 'service_role' THEN
                SET LOCAL ROLE service_role;
            END IF;

            INSERT INTO public.store_members (store_id, user_id, name, email, role, status)
            VALUES (v_store_a_id, v_manager_a_id, 'Manager A', 'stg.manager.a@goamaas.test', 'manager', 'active')
            RETURNING id INTO v_member_id;

            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
        EXCEPTION WHEN OTHERS THEN
            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
            RAISE;
        END;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'CREATED');
    END IF;

    -- Member A3: Staff A
    SELECT COUNT(*) INTO v_cnt FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.staff.a@goamaas.test';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Membership corruption error: Multiple store_members found for Store A and stg.staff.a@goamaas.test.';
    END IF;

    IF v_cnt = 1 THEN
        SELECT id INTO STRICT v_member_id FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.staff.a@goamaas.test' FOR UPDATE;
        IF NOT EXISTS (SELECT 1 FROM public.store_members WHERE id = v_member_id AND user_id = v_staff_a_id AND role = 'staff' AND status = 'active') THEN
            RAISE EXCEPTION 'Membership conflict: Store A staff membership has mismatched attributes.';
        END IF;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'REUSED');
    ELSE
        BEGIN
            IF v_prior_role IS DISTINCT FROM 'service_role' THEN
                SET LOCAL ROLE service_role;
            END IF;

            INSERT INTO public.store_members (store_id, user_id, name, email, role, status)
            VALUES (v_store_a_id, v_staff_a_id, 'Staff A', 'stg.staff.a@goamaas.test', 'staff', 'active')
            RETURNING id INTO v_member_id;

            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
        EXCEPTION WHEN OTHERS THEN
            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
            RAISE;
        END;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'CREATED');
    END IF;

    -- Member A4: Inactive A
    SELECT COUNT(*) INTO v_cnt FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.inactive.a@goamaas.test';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Membership corruption error: Multiple store_members found for Store A and stg.inactive.a@goamaas.test.';
    END IF;

    IF v_cnt = 1 THEN
        SELECT id INTO STRICT v_member_id FROM public.store_members WHERE store_id = v_store_a_id AND email = 'stg.inactive.a@goamaas.test' FOR UPDATE;
        IF NOT EXISTS (SELECT 1 FROM public.store_members WHERE id = v_member_id AND user_id = v_inactive_a_id AND role = 'staff' AND status = 'invited') THEN
            RAISE EXCEPTION 'Membership conflict: Store A inactive membership has mismatched attributes.';
        END IF;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'REUSED');
    ELSE
        BEGIN
            IF v_prior_role IS DISTINCT FROM 'service_role' THEN
                SET LOCAL ROLE service_role;
            END IF;

            INSERT INTO public.store_members (store_id, user_id, name, email, role, status)
            VALUES (v_store_a_id, v_inactive_a_id, 'Inactive Member A', 'stg.inactive.a@goamaas.test', 'staff', 'invited')
            RETURNING id INTO v_member_id;

            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
        EXCEPTION WHEN OTHERS THEN
            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
            RAISE;
        END;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'CREATED');
    END IF;

    -- Member B1: Owner B
    SELECT COUNT(*) INTO v_cnt FROM public.store_members WHERE store_id = v_store_b_id AND email = 'stg.owner.b@goamaas.test';
    IF v_cnt > 1 THEN
        RAISE EXCEPTION 'Membership corruption error: Multiple store_members found for Store B and stg.owner.b@goamaas.test.';
    END IF;

    IF v_cnt = 1 THEN
        SELECT id INTO STRICT v_member_id FROM public.store_members WHERE store_id = v_store_b_id AND email = 'stg.owner.b@goamaas.test' FOR UPDATE;
        IF NOT EXISTS (SELECT 1 FROM public.store_members WHERE id = v_member_id AND user_id = v_owner_b_id AND role = 'owner' AND status = 'active') THEN
            RAISE EXCEPTION 'Membership conflict: Store B owner membership has mismatched attributes.';
        END IF;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'REUSED');
    ELSE
        BEGIN
            IF v_prior_role IS DISTINCT FROM 'service_role' THEN
                SET LOCAL ROLE service_role;
            END IF;

            INSERT INTO public.store_members (store_id, user_id, name, email, role, status)
            VALUES (v_store_b_id, v_owner_b_id, 'Owner B', 'stg.owner.b@goamaas.test', 'owner', 'active')
            RETURNING id INTO v_member_id;

            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
        EXCEPTION WHEN OTHERS THEN
            IF v_prior_role = 'none' THEN
                RESET ROLE;
            ELSIF v_prior_role IS DISTINCT FROM 'service_role' THEN
                EXECUTE pg_catalog.format('SET LOCAL ROLE %I', v_prior_role);
            END IF;
            RAISE;
        END;
        INSERT INTO public._staging_fixture_provenance (fixture_run_id, entity_type, entity_id, status)
        VALUES (v_fixture_run_id, 'store_member', v_member_id, 'CREATED');
    END IF;

    RAISE NOTICE 'Staging test fixtures verified successfully. Fixture Run ID: %. Store A: %, Website A: %, Store B: %, Website B: %', 
        v_fixture_run_id, v_store_a_id, v_site_a_id, v_store_b_id, v_site_b_id;
    RAISE NOTICE 'IMPORTANT: Save your fixture_run_id (%) to execute rollback or cleanup safely.', v_fixture_run_id;
END $$;

COMMIT;
