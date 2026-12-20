/*******************************************************************************
 * GOAMAAS STAGING FIXTURE PROVENANCE TABLE TEARDOWN
 * Target Supabase Project: umiheyukaddfaupsyooh (Staging Only)
 * Purpose: Safely drop the staging-only provenance table _staging_fixture_provenance
 *          ONLY when zero provenance records remain, verifying exact table structure,
 *          types, nullabilities, defaults, total constraint count, exact CHECK constraints,
 *          exact index inventory, attached triggers, RLS policies, outgoing/incoming FKs,
 *          dependent views, and table ownership, without using CASCADE.
 * Safety Rules:
 *   - Refuses to drop if any provenance records exist across all runs (fail-closed).
 *   - Validates all 6 expected column definitions, exact types, nullabilities, and defaults.
 *   - Validates total constraint count (exactly 4: 1 PK, 1 UQ, 2 CHECK).
 *   - Validates exact index inventory (exactly 2 unique indexes: PK on id and UQ on (fixture_run_id, entity_id)).
 *   - Validates zero non-internal triggers, zero RLS policies, zero outgoing FKs, zero dependent views.
 *   - Validates RLS state, grants, and table ownership.
 *   - Aborts if any foreign key references the provenance table.
 *   - Never uses CASCADE.
 *   - Disabled by default via block comment wrapper.
 *******************************************************************************/

/*
BEGIN;

-- Acquire a transaction-scoped advisory lock for GoAMAAS staging fixture provenance teardown.
-- Note: An advisory lock serializes only cooperating fixture scripts that acquire this exact
-- lock key; it does NOT serialize uncooperative application writes or arbitrary concurrent transactions.
SELECT pg_advisory_xact_lock(bigint '73892140928374');

DO $$
DECLARE
    v_remaining_cnt    INTEGER;
    v_col_cnt          INTEGER;
    v_total_con_cnt    INTEGER;
    v_chk_cnt          INTEGER;
    v_idx_cnt          INTEGER;
    v_trig_cnt         INTEGER;
    v_pol_cnt          INTEGER;
    v_out_fk_cnt       INTEGER;
    v_dep_view_cnt     INTEGER;
    v_rule_cnt         INTEGER;
    v_inh_cnt          INTEGER;
    v_pk_valid         BOOLEAN;
    v_uq_valid         BOOLEAN;
    v_pk_idx_valid     BOOLEAN;
    v_uq_idx_valid     BOOLEAN;
    v_expr             TEXT;
    v_dep_conname      TEXT;
    v_dep_relname      TEXT;
BEGIN
    -- 1a. Table existence check
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' AND table_type = 'BASE TABLE'
    ) THEN
        RAISE NOTICE 'Teardown notice: Table public._staging_fixture_provenance does not exist. Nothing to teardown.';
        RETURN;
    END IF;

    -- 1b. Acquire ACCESS EXCLUSIVE table lock BEFORE checking row count or performing structural validation.
    -- Kept for the remainder of the transaction until DROP TABLE and COMMIT complete.
    LOCK TABLE public._staging_fixture_provenance IN ACCESS EXCLUSIVE MODE;

    -- 2. Verify zero provenance records remain across all runs (never drop a non-empty provenance table)
    SELECT COUNT(*) INTO v_remaining_cnt FROM public._staging_fixture_provenance;
    IF v_remaining_cnt > 0 THEN
        RAISE EXCEPTION 'Teardown aborted: public._staging_fixture_provenance still contains % active provenance record(s). Complete all rollbacks before dropping this table.', v_remaining_cnt;
    END IF;

    -- 3. Verify EXACT column count (must be exactly 6 columns, no unexpected columns)
    SELECT COUNT(*) INTO v_col_cnt 
    FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance';

    IF v_col_cnt <> 6 THEN
        RAISE EXCEPTION 'Teardown aborted: public._staging_fixture_provenance contains % columns (expected exactly 6).', v_col_cnt;
    END IF;

    -- 4. Verify all 6 expected column definitions, exact types, nullabilities, and exact defaults (no ILIKE)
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
        RAISE EXCEPTION 'Teardown aborted: public._staging_fixture_provenance column definitions, types, nullabilities, or exact defaults do not match expected specification.';
    END IF;

    -- 5. Verify total constraint count (must be exactly 4: 1 PK, 1 UQ, 2 CHECK)
    SELECT COUNT(*) INTO v_total_con_cnt
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_total_con_cnt <> 4 THEN
        RAISE EXCEPTION 'Teardown aborted: Expected exactly 4 total constraints on public._staging_fixture_provenance (1 PK, 1 UQ, 2 CHECK), found %.', v_total_con_cnt;
    END IF;

    -- 6. Verify single-column validated Primary Key on id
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
        RAISE EXCEPTION 'Teardown aborted: Validated PRIMARY KEY on public._staging_fixture_provenance(id) is missing.';
    END IF;

    -- 7. Verify Unique constraint on ordered (fixture_run_id, entity_id)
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
        RAISE EXCEPTION 'Teardown aborted: Validated UNIQUE constraint on public._staging_fixture_provenance(fixture_run_id, entity_id) is missing.';
    END IF;

    -- 8. Verify EXACT number of CHECK constraints (must be exactly 2, reject unexpected additional constraints)
    SELECT COUNT(*) INTO v_chk_cnt 
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
      AND con.contype = 'c';

    IF v_chk_cnt <> 2 THEN
        RAISE EXCEPTION 'Teardown aborted: Expected exactly 2 CHECK constraints on public._staging_fixture_provenance, found %.', v_chk_cnt;
    END IF;

    -- 9. Verify exact normalized CHECK constraint for entity_type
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
        RAISE EXCEPTION 'Teardown aborted: Validated CHECK constraint for entity_type is missing or invalid. Found: %', v_expr;
    END IF;

    -- 10. Verify exact normalized CHECK constraint for status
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
        RAISE EXCEPTION 'Teardown aborted: Validated CHECK constraint for status is missing or invalid. Found: %', v_expr;
    END IF;

    -- 11. Verify EXACT index inventory on table (must be exactly 2 valid, non-partial, non-expression indexes: PK and UQ)
    SELECT COUNT(*) INTO v_idx_cnt
    FROM pg_index ind
    JOIN pg_class cls ON cls.oid = ind.indrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_idx_cnt <> 2 THEN
        RAISE EXCEPTION 'Teardown aborted: Expected exactly 2 indexes on public._staging_fixture_provenance (PK and UQ), found %.', v_idx_cnt;
    END IF;

    -- 11.1 Verify valid, immediate, non-partial, non-expression btree PK unique index on id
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
        RAISE EXCEPTION 'Teardown aborted: Validated, immediate, non-partial single-column unique index for PRIMARY KEY on public._staging_fixture_provenance(id) is missing.';
    END IF;

    -- 11.2 Verify valid, immediate, non-partial, non-expression btree UQ unique index on ordered (fixture_run_id, entity_id)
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
        RAISE EXCEPTION 'Teardown aborted: Validated, immediate, non-partial unique index for UNIQUE(fixture_run_id, entity_id) on public._staging_fixture_provenance is missing.';
    END IF;

    -- 12. Attached and dependent objects verification
    -- 12.1 Verify zero non-internal triggers attached to table
    SELECT COUNT(*) INTO v_trig_cnt
    FROM pg_trigger trg
    JOIN pg_class cls ON cls.oid = trg.tgrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
      AND NOT trg.tgisinternal;

    IF v_trig_cnt <> 0 THEN
        RAISE EXCEPTION 'Teardown aborted: Found % non-internal trigger(s) attached to public._staging_fixture_provenance. Expected 0.', v_trig_cnt;
    END IF;

    -- 12.2 Verify zero RLS policies attached to table (strict deny by default)
    SELECT COUNT(*) INTO v_pol_cnt
    FROM pg_policy pol
    JOIN pg_class cls ON cls.oid = pol.polrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_pol_cnt <> 0 THEN
        RAISE EXCEPTION 'Teardown aborted: Found % RLS policy/policies attached to public._staging_fixture_provenance. Expected 0.', v_pol_cnt;
    END IF;

    -- 12.3 Verify zero outgoing foreign keys from table
    SELECT COUNT(*) INTO v_out_fk_cnt
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance'
      AND con.contype = 'f';

    IF v_out_fk_cnt <> 0 THEN
        RAISE EXCEPTION 'Teardown aborted: Found % outgoing foreign key(s) on public._staging_fixture_provenance. Expected 0.', v_out_fk_cnt;
    END IF;

    -- 12.4 Verify zero dependent views or materialized views
    SELECT COUNT(*) INTO v_dep_view_cnt
    FROM pg_depend dep
    JOIN pg_rewrite rwt ON rwt.oid = dep.objid
    JOIN pg_class view_cls ON view_cls.oid = rwt.ev_class
    JOIN pg_namespace view_nsp ON view_nsp.oid = view_cls.relnamespace
    JOIN pg_class tbl_cls ON tbl_cls.oid = dep.refobjid
    JOIN pg_namespace tbl_nsp ON tbl_nsp.oid = tbl_cls.relnamespace
    WHERE tbl_nsp.nspname = 'public' AND tbl_cls.relname = '_staging_fixture_provenance'
      AND view_cls.relkind IN ('v', 'm')
      AND dep.deptype = 'n';

    IF v_dep_view_cnt <> 0 THEN
        RAISE EXCEPTION 'Teardown aborted: Found % dependent view(s) or materialized view(s) referencing public._staging_fixture_provenance. Expected 0.', v_dep_view_cnt;
    END IF;

    -- 12.5 Verify zero rewrite rules attached to table
    SELECT COUNT(*) INTO v_rule_cnt
    FROM pg_rewrite rwt
    JOIN pg_class cls ON cls.oid = rwt.ev_class
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_rule_cnt <> 0 THEN
        RAISE EXCEPTION 'Teardown aborted: Found % rewrite rule(s) attached to public._staging_fixture_provenance. Expected 0.', v_rule_cnt;
    END IF;

    -- 12.6 Verify zero inheritance or partition dependencies
    SELECT COUNT(*) INTO v_inh_cnt
    FROM pg_inherits inh
    JOIN pg_class cls ON (cls.oid = inh.inhrelid OR cls.oid = inh.inhparent)
    JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
    WHERE nsp.nspname = 'public' AND cls.relname = '_staging_fixture_provenance';

    IF v_inh_cnt <> 0 THEN
        RAISE EXCEPTION 'Teardown aborted: Found % table inheritance or partition relationship(s) involving public._staging_fixture_provenance. Expected 0.', v_inh_cnt;
    END IF;

    -- 13. Verify RLS is enabled
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace 
        WHERE n.nspname = 'public' AND c.relname = '_staging_fixture_provenance' AND c.relrowsecurity = TRUE
    ) THEN
        RAISE EXCEPTION 'Teardown aborted: RLS is not enabled on public._staging_fixture_provenance.';
    END IF;

    -- 14. Verify no grants to PUBLIC, anon, authenticated
    IF EXISTS (
        SELECT 1 FROM information_schema.role_table_grants 
        WHERE table_schema = 'public' AND table_name = '_staging_fixture_provenance' 
          AND grantee IN ('anon', 'authenticated', 'PUBLIC')
    ) THEN
        RAISE EXCEPTION 'Teardown aborted: Unintended grants exist for anon/authenticated/PUBLIC on public._staging_fixture_provenance.';
    END IF;

    -- 15. Verify Table Ownership
    IF NOT EXISTS (
        SELECT 1 FROM pg_tables 
        WHERE schemaname = 'public' AND tablename = '_staging_fixture_provenance'
          AND tableowner IN ('postgres', current_user, 'supabase_admin')
    ) THEN
        RAISE EXCEPTION 'Teardown aborted: Table owner is not an authorized administrator role.';
    END IF;

    -- 16. Verify no foreign keys point to _staging_fixture_provenance
    SELECT c.conname, rel.relname INTO v_dep_conname, v_dep_relname
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_class frel ON frel.oid = c.confrelid
    JOIN pg_namespace fnsp ON fnsp.oid = frel.relnamespace
    WHERE c.contype = 'f'
      AND fnsp.nspname = 'public'
      AND frel.relname = '_staging_fixture_provenance'
    LIMIT 1;

    IF v_dep_conname IS NOT NULL THEN
        RAISE EXCEPTION 'Teardown aborted: Table % has an active foreign key (%) referencing public._staging_fixture_provenance.', v_dep_relname, v_dep_conname;
    END IF;

    -- 17. Drop table explicitly without CASCADE
    DROP TABLE public._staging_fixture_provenance;
    RAISE NOTICE 'Successfully dropped staging provenance tracking table public._staging_fixture_provenance.';
END $$;

COMMIT;
*/
