-- ==============================================================================
-- FINAL COMPREHENSIVE HARDENED MIGRATION: Multi-Business Operational Records
-- Safe, forward-only, idempotent PostgreSQL migration for GoAMAAS Production Supabase
-- Exact catalog validation for Preflight, PK, UNIQUE, FK, CHECK constraints,
-- defaults, exact indexes, triggers, and selective RLS merchant policy management.
--
-- TRANSACTION ATOMICITY NOTICE:
-- This migration is enclosed within a single explicit transaction (BEGIN ... COMMIT).
-- When executing via Supabase Dashboard SQL Editor, psql, or automated CI/CD runners,
-- ensure the entire file is executed in a single transaction block so that any preflight
-- or validation failure triggers an automatic full rollback without leaving partial schema changes.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. DEPENDENCY PREFLIGHT & EXACT CATALOG CHECKS
-- ------------------------------------------------------------------------------
DO $_preflight_$
DECLARE
  v_uid_type TEXT;
BEGIN
  -- Verify base table exists in public schema
  IF TO_REGCLASS('public.subscribed_websites') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.subscribed_websites table does not exist. Ensure base tables are migrated first.';
  END IF;

  -- Verify user_id column type
  SELECT data_type INTO v_uid_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'subscribed_websites' AND column_name = 'user_id';

  IF v_uid_type IS NULL OR v_uid_type <> 'uuid' THEN
    RAISE EXCEPTION 'Preflight error: public.subscribed_websites.user_id must be of type uuid (found: %). Verify schema state.', v_uid_type;
  END IF;

  -- Verify id is NOT NULL uuid and store_id is uuid (nullable on subscribed_websites per base schema)
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'subscribed_websites' AND column_name = 'id' AND data_type = 'uuid' AND is_nullable = 'NO'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'subscribed_websites' AND column_name = 'store_id' AND data_type = 'uuid'
  ) THEN
    RAISE EXCEPTION 'Preflight error: public.subscribed_websites must have NOT NULL uuid id and uuid store_id columns.';
  END IF;

  -- Verify required store authorization helper functions exist
  IF to_regprocedure('public.can_access_store(uuid)') IS NULL OR to_regprocedure('public.can_manage_store(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.can_access_store(uuid) and public.can_manage_store(uuid) database functions must exist.';
  END IF;

  -- Verify required Supabase platform roles exist (fail safely if missing)
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    RAISE EXCEPTION 'Preflight error: required database roles (authenticated, service_role, anon) do not exist in this environment. Ensure this migration is run against Supabase or an environment with Supabase platform roles configured.';
  END IF;

  -- Verify auth.uid() exists
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: auth.uid() function must exist for RLS policy enforcement.';
  END IF;
END $_preflight_$;

-- ------------------------------------------------------------------------------
-- 1. METADATA VALIDATION & ADDITION (business_module, enabled_modules, enabled_addons)
-- ------------------------------------------------------------------------------
DO $_metadata_$
DECLARE
  v_col RECORD;
  v_checked_count INT := 0;
BEGIN
  ALTER TABLE public.subscribed_websites
    ADD COLUMN IF NOT EXISTS business_module TEXT,
    ADD COLUMN IF NOT EXISTS enabled_modules JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS enabled_addons JSONB NOT NULL DEFAULT '[]'::jsonb;

  -- Validate each metadata column's data type, nullability, and default expression (schema-qualified join)
  FOR v_col IN
    SELECT
      col.column_name,
      col.data_type,
      col.is_nullable,
      pg_get_expr(ad.adbin, ad.adrelid) as def_expr
    FROM information_schema.columns col
    JOIN pg_namespace nsp ON nsp.nspname = col.table_schema
    JOIN pg_class cls ON cls.relnamespace = nsp.oid AND cls.relname = col.table_name
    JOIN pg_attribute att ON att.attrelid = cls.oid AND att.attname = col.column_name AND NOT att.attisdropped
    LEFT JOIN pg_attrdef ad ON ad.adrelid = cls.oid AND ad.adnum = att.attnum
    WHERE col.table_schema = 'public'
      AND col.table_name = 'subscribed_websites'
      AND col.column_name IN ('business_module', 'enabled_modules', 'enabled_addons')
  LOOP
    v_checked_count := v_checked_count + 1;
    IF v_col.column_name = 'business_module' THEN
      IF v_col.data_type <> 'text' OR v_col.is_nullable <> 'YES' THEN
        RAISE EXCEPTION 'Incompatible schema: subscribed_websites.business_module must be nullable text (found type: %, nullable: %).', v_col.data_type, v_col.is_nullable;
      END IF;
    ELSIF v_col.column_name = 'enabled_modules' THEN
      IF v_col.data_type <> 'jsonb' OR v_col.is_nullable <> 'NO' OR v_col.def_expr IS NULL OR v_col.def_expr NOT IN ('''[]''::jsonb', '''[]''') THEN
        RAISE EXCEPTION 'Incompatible schema: subscribed_websites.enabled_modules must be NOT NULL jsonb DEFAULT ''[]''::jsonb (found type: %, nullable: %, default: %).', v_col.data_type, v_col.is_nullable, v_col.def_expr;
      END IF;
    ELSIF v_col.column_name = 'enabled_addons' THEN
      IF v_col.data_type <> 'jsonb' OR v_col.is_nullable <> 'NO' OR v_col.def_expr IS NULL OR v_col.def_expr NOT IN ('''[]''::jsonb', '''[]''') THEN
        RAISE EXCEPTION 'Incompatible schema: subscribed_websites.enabled_addons must be NOT NULL jsonb DEFAULT ''[]''::jsonb (found type: %, nullable: %, default: %).', v_col.data_type, v_col.is_nullable, v_col.def_expr;
      END IF;
    END IF;
  END LOOP;

  IF v_checked_count <> 3 THEN
    RAISE EXCEPTION 'Incompatible schema: expected 3 metadata columns on public.subscribed_websites, verified %.', v_checked_count;
  END IF;
END $_metadata_$;

-- ------------------------------------------------------------------------------
-- 2. PARENT UNIQUE KEY VALIDATION & CREATION ON subscribed_websites(id, store_id)
-- Recognizes any valid unique constraint or eligible unique index on exact ordered (id, store_id).
-- Preserves unrelated unique constraints and indexes.
-- ------------------------------------------------------------------------------
DO $_unique_parent_$
DECLARE
  v_unique_valid BOOLEAN := FALSE;
  v_id_attnum INT2;
  v_store_attnum INT2;
  v_conflicting_con RECORD;
BEGIN
  SELECT att.attnum INTO v_id_attnum
  FROM pg_attribute att
  JOIN pg_class cls ON cls.oid = att.attrelid
  JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
  WHERE nsp.nspname = 'public' AND cls.relname = 'subscribed_websites' AND att.attname = 'id' AND NOT att.attisdropped;

  SELECT att.attnum INTO v_store_attnum
  FROM pg_attribute att
  JOIN pg_class cls ON cls.oid = att.attrelid
  JOIN pg_namespace nsp ON nsp.oid = cls.relnamespace
  WHERE nsp.nspname = 'public' AND cls.relname = 'subscribed_websites' AND att.attname = 'store_id' AND NOT att.attisdropped;

  IF v_id_attnum IS NULL OR v_store_attnum IS NULL THEN
    RAISE EXCEPTION 'Preflight error: id and store_id columns not found on public.subscribed_websites.';
  END IF;

  -- 1) Check if a valid non-deferrable, immediate UNIQUE constraint exists with EXACT ordered columns (id, store_id)
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_index ind ON ind.indexrelid = con.conindid
    WHERE con.conrelid = 'public.subscribed_websites'::regclass
      AND con.contype = 'u'
      AND con.convalidated = TRUE
      AND con.condeferrable = FALSE
      AND con.condeferred = FALSE
      AND con.conkey = ARRAY[v_id_attnum, v_store_attnum]
      AND ind.indimmediate = TRUE
      AND ind.indisvalid = TRUE
      AND ind.indisready = TRUE
      AND ind.indislive = TRUE
  ) INTO v_unique_valid;

  -- 2) Or an eligible immediate btree unique index exists with exact ordered ASC keys (id, store_id)
  IF NOT v_unique_valid THEN
    SELECT EXISTS (
      SELECT 1
      FROM pg_index ind
      JOIN pg_class cls ON cls.oid = ind.indexrelid
      JOIN pg_am am ON am.oid = cls.relam
      WHERE ind.indrelid = 'public.subscribed_websites'::regclass
        AND am.amname = 'btree'
        AND ind.indisunique = TRUE
        AND ind.indimmediate = TRUE
        AND ind.indisvalid = TRUE
        AND ind.indisready = TRUE
        AND ind.indislive = TRUE
        AND ind.indnkeyatts = 2
        AND ind.indnatts = 2
        AND ind.indpred IS NULL
        AND ind.indexprs IS NULL
        AND string_to_array(ind.indkey::text, ' ')::int2[] = ARRAY[v_id_attnum, v_store_attnum]
        AND string_to_array(ind.indoption::text, ' ')::int2[] = ARRAY[0::int2, 0::int2]
    ) INTO v_unique_valid;
  END IF;

  -- 3) Check if a constraint named 'uq_subscribed_websites_id_store_id' already exists with wrong type/columns/validation/deferrability
  FOR v_conflicting_con IN
    SELECT con.conname, con.contype, con.conkey, con.convalidated, con.condeferrable, con.condeferred
    FROM pg_constraint con
    WHERE con.conrelid = 'public.subscribed_websites'::regclass
      AND con.conname = 'uq_subscribed_websites_id_store_id'
  LOOP
    IF v_conflicting_con.contype IS DISTINCT FROM 'u'
       OR v_conflicting_con.conkey IS DISTINCT FROM ARRAY[v_id_attnum, v_store_attnum]
       OR v_conflicting_con.convalidated IS DISTINCT FROM TRUE
       OR v_conflicting_con.condeferrable IS DISTINCT FROM FALSE
       OR v_conflicting_con.condeferred IS DISTINCT FROM FALSE THEN
      RAISE EXCEPTION 'Constraint conflict: uq_subscribed_websites_id_store_id exists on public.subscribed_websites but with wrong key columns, deferrability, or invalid state (contype: %, conkey: %, validated: %, deferrable: %, deferred: %). Manual review required.', v_conflicting_con.contype, v_conflicting_con.conkey, v_conflicting_con.convalidated, v_conflicting_con.condeferrable, v_conflicting_con.condeferred;
    END IF;
  END LOOP;

  -- If not already satisfied by an exact valid constraint or index, ensure name is unclaimed and create constraint
  IF NOT v_unique_valid THEN
    IF to_regclass('public.uq_subscribed_websites_id_store_id') IS NOT NULL THEN
      RAISE EXCEPTION 'Constraint conflict: relation public.uq_subscribed_websites_id_store_id already exists and cannot be overwritten safely. Manual review required.';
    END IF;
    ALTER TABLE public.subscribed_websites
      ADD CONSTRAINT uq_subscribed_websites_id_store_id UNIQUE (id, store_id);
  END IF;
END $_unique_parent_$;

-- ------------------------------------------------------------------------------
-- 3. SCHEMA, PK, EXACT CHECK CONSTRAINTS & DEFAULTS FOR business_module_records
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_module_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL,
  store_id UUID NOT NULL,
  record_type TEXT NOT NULL CHECK (
    record_type IN (
      'table_reservation',
      'kitchen_order',
      'appointment',
      'student_enrollment',
      'attendance_log',
      'site_visit',
      'hotel_reservation',
      'repair_job',
      'custom_submission'
    )
  ),
  status TEXT NOT NULL DEFAULT 'pending',
  customer_name TEXT,
  customer_phone TEXT,
  customer_email TEXT,
  title TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ,
  amount NUMERIC NOT NULL DEFAULT 0 CHECK (amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    payment_status IN ('pending', 'partial', 'paid', 'not_required')
  ),
  idempotency_key TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_business_module_records_payload_obj CHECK (jsonb_typeof(payload) = 'object')
);

DO $_schema_audit_$
DECLARE
  v_pk_valid BOOLEAN := FALSE;
  v_col_name TEXT;
  v_type TEXT;
  v_nullable TEXT;
  v_exists BOOLEAN;
  v_required_cols CONSTANT TEXT[] := ARRAY[
    'id', 'uuid', 'NO',
    'website_id', 'uuid', 'NO',
    'store_id', 'uuid', 'NO',
    'record_type', 'text', 'NO',
    'status', 'text', 'NO',
    'customer_name', 'text', 'YES',
    'customer_phone', 'text', 'YES',
    'customer_email', 'text', 'YES',
    'title', 'text', 'NO',
    'scheduled_at', 'timestamp with time zone', 'YES',
    'amount', 'numeric', 'NO',
    'payment_status', 'text', 'NO',
    'idempotency_key', 'text', 'YES',
    'payload', 'jsonb', 'NO',
    'created_at', 'timestamp with time zone', 'NO',
    'updated_at', 'timestamp with time zone', 'NO'
  ];
  idx INT := 1;
  v_def_expr TEXT;
  v_chk RECORD;
  v_violating_count INT;
  v_has_chk_record_type BOOLEAN := FALSE;
  v_has_chk_amount BOOLEAN := FALSE;
  v_has_chk_payment_status BOOLEAN := FALSE;
  v_has_chk_payload BOOLEAN := FALSE;
  v_expected_rt_expr CONSTANT TEXT := '(record_type = ANY (ARRAY[''table_reservation''::text, ''kitchen_order''::text, ''appointment''::text, ''student_enrollment''::text, ''attendance_log''::text, ''site_visit''::text, ''hotel_reservation''::text, ''repair_job''::text, ''custom_submission''::text]))';
  v_expected_ps_expr CONSTANT TEXT := '(payment_status = ANY (ARRAY[''pending''::text, ''partial''::text, ''paid''::text, ''not_required''::text]))';
  v_sorted_expected_rt CONSTANT TEXT[] := ARRAY[
    '''appointment''::text', '''attendance_log''::text', '''custom_submission''::text',
    '''hotel_reservation''::text', '''kitchen_order''::text', '''repair_job''::text',
    '''site_visit''::text', '''student_enrollment''::text', '''table_reservation''::text'
  ];
  v_sorted_expected_ps CONSTANT TEXT[] := ARRAY[
    '''not_required''::text', '''paid''::text', '''partial''::text', '''pending''::text'
  ];
  v_inner_items TEXT[];
  v_is_exact_rt BOOLEAN := FALSE;
  v_is_exact_ps BOOLEAN := FALSE;
BEGIN
  -- Verify exact single-column PRIMARY KEY on id
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey) AND NOT att.attisdropped
    WHERE con.conrelid = 'public.business_module_records'::regclass
      AND con.contype = 'p'
      AND con.convalidated = TRUE
      AND array_length(con.conkey, 1) = 1
      AND att.attname = 'id'
  ) INTO v_pk_valid;

  IF NOT v_pk_valid THEN
    RAISE EXCEPTION 'Incompatible schema: public.business_module_records must have a validated single-column PRIMARY KEY on id.';
  END IF;

  -- Validate all 16 columns exist with correct types and nullabilities
  WHILE idx <= array_length(v_required_cols, 1) LOOP
    v_col_name := v_required_cols[idx];
    v_type := v_required_cols[idx+1];
    v_nullable := v_required_cols[idx+2];

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'business_module_records'
        AND column_name = v_col_name
        AND data_type = v_type
        AND is_nullable = v_nullable
    ) INTO v_exists;

    IF NOT v_exists THEN
      RAISE EXCEPTION 'Incompatible schema: public.business_module_records column % (type: %, nullable: %) is missing or has incorrect type/nullability.', v_col_name, v_type, v_nullable;
    END IF;

    idx := idx + 3;
  END LOOP;

  -- Validate 7 exact default expressions via pg_attrdef & pg_get_expr() (explicit NULL guards)
  FOR v_col_name IN SELECT unnest(ARRAY['id', 'status', 'amount', 'payment_status', 'payload', 'created_at', 'updated_at']) LOOP
    SELECT pg_get_expr(ad.adbin, ad.adrelid) INTO v_def_expr
    FROM pg_attrdef ad
    JOIN pg_attribute att ON att.attrelid = ad.adrelid AND att.attnum = ad.adnum AND NOT att.attisdropped
    WHERE ad.adrelid = 'public.business_module_records'::regclass AND att.attname = v_col_name;

    IF v_col_name = 'id' AND (v_def_expr IS NULL OR v_def_expr NOT IN ('gen_random_uuid()', 'extensions.gen_random_uuid()')) THEN
      RAISE EXCEPTION 'Incompatible default on public.business_module_records.id: expected gen_random_uuid(), found %.', v_def_expr;
    ELSIF v_col_name = 'status' AND (v_def_expr IS NULL OR v_def_expr NOT IN ('''pending''::text', '''pending''')) THEN
      RAISE EXCEPTION 'Incompatible default on public.business_module_records.status: expected ''pending'', found %.', v_def_expr;
    ELSIF v_col_name = 'amount' AND (v_def_expr IS NULL OR v_def_expr NOT IN ('0', '(0)::numeric', '0::numeric', '(0)')) THEN
      RAISE EXCEPTION 'Incompatible default on public.business_module_records.amount: expected 0, found %.', v_def_expr;
    ELSIF v_col_name = 'payment_status' AND (v_def_expr IS NULL OR v_def_expr NOT IN ('''pending''::text', '''pending''')) THEN
      RAISE EXCEPTION 'Incompatible default on public.business_module_records.payment_status: expected ''pending'', found %.', v_def_expr;
    ELSIF v_col_name = 'payload' AND (v_def_expr IS NULL OR v_def_expr NOT IN ('''{}''::jsonb', '''{}''')) THEN
      RAISE EXCEPTION 'Incompatible default on public.business_module_records.payload: expected ''{}''::jsonb, found %.', v_def_expr;
    ELSIF v_col_name = 'created_at' AND (v_def_expr IS NULL OR v_def_expr NOT IN ('now()', 'CURRENT_TIMESTAMP', 'transaction_timestamp()')) THEN
      RAISE EXCEPTION 'Incompatible default on public.business_module_records.created_at: expected now(), found %.', v_def_expr;
    ELSIF v_col_name = 'updated_at' AND (v_def_expr IS NULL OR v_def_expr NOT IN ('now()', 'CURRENT_TIMESTAMP', 'transaction_timestamp()')) THEN
      RAISE EXCEPTION 'Incompatible default on public.business_module_records.updated_at: expected now(), found %.', v_def_expr;
    END IF;
  END LOOP;

  -- Exact semantic validation of all four CHECK constraints
  FOR v_chk IN
    SELECT
      con.conname,
      pg_get_expr(con.conbin, con.conrelid) as expr,
      con.convalidated
    FROM pg_constraint con
    WHERE con.conrelid = 'public.business_module_records'::regclass
      AND con.contype = 'c'
  LOOP
    -- Conflict check 1: Reject any weakened checks (e.g. OR TRUE / OR 1=1)
    IF v_chk.expr ~* '\mOR\s+TRUE\M' OR v_chk.expr ~* '\mOR\s+1\s*=\s*1\M' THEN
      RAISE EXCEPTION 'Constraint conflict: constraint "%" on public.business_module_records contains weakened expression "%". Manual review required.', v_chk.conname, v_chk.expr;
    END IF;

    -- Exact set normalization for record_type = ANY(ARRAY[...]) regardless of item order
    v_is_exact_rt := (v_chk.expr = v_expected_rt_expr);
    IF NOT v_is_exact_rt AND v_chk.expr ~ '^\(record_type = ANY \(ARRAY\[[^\]]+\]\)\)$' THEN
      SELECT array_agg(trim(elem) ORDER BY trim(elem)) INTO v_inner_items
      FROM unnest(string_to_array(regexp_replace(v_chk.expr, '^\(record_type = ANY \(ARRAY\[(.*)\]\)\)$', '\1'), ',')) AS elem;
      IF v_inner_items = v_sorted_expected_rt THEN
        v_is_exact_rt := TRUE;
      END IF;
    END IF;

    -- Exact set normalization for payment_status = ANY(ARRAY[...]) regardless of item order
    v_is_exact_ps := (v_chk.expr = v_expected_ps_expr);
    IF NOT v_is_exact_ps AND v_chk.expr ~ '^\(payment_status = ANY \(ARRAY\[[^\]]+\]\)\)$' THEN
      SELECT array_agg(trim(elem) ORDER BY trim(elem)) INTO v_inner_items
      FROM unnest(string_to_array(regexp_replace(v_chk.expr, '^\(payment_status = ANY \(ARRAY\[(.*)\]\)\)$', '\1'), ',')) AS elem;
      IF v_inner_items = v_sorted_expected_ps THEN
        v_is_exact_ps := TRUE;
      END IF;
    END IF;

    -- Conflict check 2: Reject migration-owned or standard column-check constraint names with incompatible expressions
    IF v_chk.conname IN ('chk_business_module_records_payload_obj', 'business_module_records_payload_check')
       AND v_chk.expr NOT IN ('(jsonb_typeof(payload) = ''object''::text)', '(jsonb_typeof(payload) = ''object'')') THEN
      RAISE EXCEPTION 'Constraint conflict: % exists with incompatible expression: %', v_chk.conname, v_chk.expr;
    ELSIF v_chk.conname IN ('chk_business_module_records_amount', 'business_module_records_amount_check')
       AND v_chk.expr NOT IN ('(amount >= (0)::numeric)', '(amount >= 0::numeric)') THEN
      RAISE EXCEPTION 'Constraint conflict: % exists with incompatible expression: %', v_chk.conname, v_chk.expr;
    ELSIF v_chk.conname IN ('chk_business_module_records_record_type', 'business_module_records_record_type_check')
       AND NOT v_is_exact_rt THEN
      RAISE EXCEPTION 'Constraint conflict: % exists with incompatible expression: %', v_chk.conname, v_chk.expr;
    ELSIF v_chk.conname IN ('chk_business_module_records_payment_status', 'business_module_records_payment_status_check')
       AND NOT v_is_exact_ps THEN
      RAISE EXCEPTION 'Constraint conflict: % exists with incompatible expression: %', v_chk.conname, v_chk.expr;
    END IF;

    -- Check if exact valid constraint already exists (and validate if NOT VALID after checking existing rows)
    IF v_is_exact_rt THEN
      IF v_chk.convalidated THEN
        v_has_chk_record_type := TRUE;
      ELSE
        SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records
        WHERE record_type IS NULL OR record_type NOT IN ('table_reservation', 'kitchen_order', 'appointment', 'student_enrollment', 'attendance_log', 'site_visit', 'hotel_reservation', 'repair_job', 'custom_submission');
        IF v_violating_count > 0 THEN
          RAISE EXCEPTION 'Data integrity error: % existing records violate record_type check constraint. Safe repair not possible.', v_violating_count;
        END IF;
        EXECUTE format('ALTER TABLE public.business_module_records VALIDATE CONSTRAINT %I;', v_chk.conname);
        v_has_chk_record_type := TRUE;
      END IF;
    END IF;

    IF v_chk.expr IN ('(amount >= (0)::numeric)', '(amount >= 0::numeric)') THEN
      IF v_chk.convalidated THEN
        v_has_chk_amount := TRUE;
      ELSE
        SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records WHERE amount IS NULL OR amount < 0;
        IF v_violating_count > 0 THEN
          RAISE EXCEPTION 'Data integrity error: % existing records have negative amount. Safe repair not possible.', v_violating_count;
        END IF;
        EXECUTE format('ALTER TABLE public.business_module_records VALIDATE CONSTRAINT %I;', v_chk.conname);
        v_has_chk_amount := TRUE;
      END IF;
    END IF;

    IF v_is_exact_ps THEN
      IF v_chk.convalidated THEN
        v_has_chk_payment_status := TRUE;
      ELSE
        SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records
        WHERE payment_status IS NULL OR payment_status NOT IN ('pending', 'partial', 'paid', 'not_required');
        IF v_violating_count > 0 THEN
          RAISE EXCEPTION 'Data integrity error: % existing records violate payment_status check constraint. Safe repair not possible.', v_violating_count;
        END IF;
        EXECUTE format('ALTER TABLE public.business_module_records VALIDATE CONSTRAINT %I;', v_chk.conname);
        v_has_chk_payment_status := TRUE;
      END IF;
    END IF;

    IF v_chk.expr IN ('(jsonb_typeof(payload) = ''object''::text)', '(jsonb_typeof(payload) = ''object'')') THEN
      IF v_chk.convalidated THEN
        v_has_chk_payload := TRUE;
      ELSE
        SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records WHERE payload IS NULL OR jsonb_typeof(payload) <> 'object';
        IF v_violating_count > 0 THEN
          RAISE EXCEPTION 'Data integrity error: % existing records have non-object payload. Safe repair not possible.', v_violating_count;
        END IF;
        EXECUTE format('ALTER TABLE public.business_module_records VALIDATE CONSTRAINT %I;', v_chk.conname);
        v_has_chk_payload := TRUE;
      END IF;
    END IF;
  END LOOP;

  -- Safely add missing constraints after checking existing data
  IF NOT v_has_chk_record_type THEN
    SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records
    WHERE record_type IS NULL OR record_type NOT IN ('table_reservation', 'kitchen_order', 'appointment', 'student_enrollment', 'attendance_log', 'site_visit', 'hotel_reservation', 'repair_job', 'custom_submission');
    IF v_violating_count > 0 THEN
      RAISE EXCEPTION 'Data integrity error: found % existing business_module_records rows with invalid record_type. Safe automatic repair not possible.', v_violating_count;
    END IF;
    ALTER TABLE public.business_module_records
      ADD CONSTRAINT chk_business_module_records_record_type
      CHECK (record_type IN (
        'table_reservation', 'kitchen_order', 'appointment', 'student_enrollment',
        'attendance_log', 'site_visit', 'hotel_reservation', 'repair_job', 'custom_submission'
      ));
    v_has_chk_record_type := TRUE;
  END IF;

  IF NOT v_has_chk_amount THEN
    SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records WHERE amount IS NULL OR amount < 0;
    IF v_violating_count > 0 THEN
      RAISE EXCEPTION 'Data integrity error: found % existing business_module_records rows with negative amount. Safe automatic repair not possible.', v_violating_count;
    END IF;
    ALTER TABLE public.business_module_records
      ADD CONSTRAINT chk_business_module_records_amount
      CHECK (amount >= 0);
    v_has_chk_amount := TRUE;
  END IF;

  IF NOT v_has_chk_payment_status THEN
    SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records
    WHERE payment_status IS NULL OR payment_status NOT IN ('pending', 'partial', 'paid', 'not_required');
    IF v_violating_count > 0 THEN
      RAISE EXCEPTION 'Data integrity error: found % existing business_module_records rows with invalid payment_status. Safe automatic repair not possible.', v_violating_count;
    END IF;
    ALTER TABLE public.business_module_records
      ADD CONSTRAINT chk_business_module_records_payment_status
      CHECK (payment_status IN ('pending', 'partial', 'paid', 'not_required'));
    v_has_chk_payment_status := TRUE;
  END IF;

  IF NOT v_has_chk_payload THEN
    SELECT COUNT(*) INTO v_violating_count FROM public.business_module_records WHERE payload IS NULL OR jsonb_typeof(payload) <> 'object';
    IF v_violating_count > 0 THEN
      RAISE EXCEPTION 'Data integrity error: found % existing business_module_records rows with non-object payload. Safe automatic repair not possible.', v_violating_count;
    END IF;
    ALTER TABLE public.business_module_records
      ADD CONSTRAINT chk_business_module_records_payload_obj
      CHECK (jsonb_typeof(payload) = 'object');
    v_has_chk_payload := TRUE;
  END IF;

  IF NOT (v_has_chk_record_type AND v_has_chk_amount AND v_has_chk_payment_status AND v_has_chk_payload) THEN
    RAISE EXCEPTION 'Incompatible schema: public.business_module_records is missing one or more required validated CHECK constraints with exact semantics (record_type all 9 types, amount >= 0, payment_status 4 types, payload jsonb object).';
  END IF;
END $_schema_audit_$;

-- ------------------------------------------------------------------------------
-- 4. EXISTING DATA VALIDATION & EXACT FOREIGN KEY VALIDATION & RECONCILIATION
-- Inspects EVERY foreign key on business_module_records.
-- Never drops unrelated foreign keys referencing other tables.
-- ------------------------------------------------------------------------------
DO $_data_validation_$
DECLARE
  mismatch_count INT;
BEGIN
  SELECT COUNT(*) INTO mismatch_count
  FROM public.business_module_records bmr
  WHERE NOT EXISTS (
    SELECT 1 FROM public.subscribed_websites sw
    WHERE sw.id = bmr.website_id AND sw.store_id = bmr.store_id
  );

  IF mismatch_count > 0 THEN
    RAISE EXCEPTION 'Data integrity error: found % business_module_records rows with mismatched website_id and store_id relative to subscribed_websites. Manual review required.', mismatch_count;
  END IF;
END $_data_validation_$;

DO $_fk_audit_$
DECLARE
  v_child_relid OID := 'public.business_module_records'::regclass;
  v_parent_relid OID := 'public.subscribed_websites'::regclass;
  v_web_attnum INT2;
  v_store_attnum INT2;
  v_ref_id_attnum INT2;
  v_ref_store_attnum INT2;
  v_exact_valid_fk_found BOOLEAN := FALSE;
  v_exact_valid_fk_name TEXT := NULL;
  v_fk RECORD;
  v_is_behavior_match BOOLEAN;
  v_verified_fk_count INT := 0;
BEGIN
  SELECT att.attnum INTO v_web_attnum FROM pg_attribute att WHERE att.attrelid = v_child_relid AND att.attname = 'website_id' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_store_attnum FROM pg_attribute att WHERE att.attrelid = v_child_relid AND att.attname = 'store_id' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_ref_id_attnum FROM pg_attribute att WHERE att.attrelid = v_parent_relid AND att.attname = 'id' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_ref_store_attnum FROM pg_attribute att WHERE att.attrelid = v_parent_relid AND att.attname = 'store_id' AND NOT att.attisdropped;

  IF v_web_attnum IS NULL OR v_store_attnum IS NULL OR v_ref_id_attnum IS NULL OR v_ref_store_attnum IS NULL THEN
    RAISE EXCEPTION 'Preflight error: required column attributes for foreign key validation were not found in catalog.';
  END IF;

  -- Inspect EVERY FK on public.business_module_records using exact relation OIDs
  FOR v_fk IN
    SELECT
      con.conname,
      con.confrelid,
      con.confrelid::regclass::text AS parent_table,
      con.conkey,
      con.confkey,
      con.confdeltype,
      con.confupdtype,
      con.confmatchtype,
      con.convalidated,
      con.condeferrable,
      con.condeferred
    FROM pg_constraint con
    WHERE con.conrelid = v_child_relid
      AND con.contype = 'f'
  LOOP
    -- Check if constraint has the migration-owned name but references the WRONG parent table
    IF v_fk.conname = 'fk_business_module_records_website_store'
       AND v_fk.confrelid IS DISTINCT FROM v_parent_relid THEN
      RAISE EXCEPTION 'Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists but references parent relation "%" instead of "public.subscribed_websites". Manual review required.', v_fk.parent_table;
    ELSIF v_fk.confrelid IS NOT DISTINCT FROM v_parent_relid THEN
      v_is_behavior_match := COALESCE(
        v_fk.conkey IS NOT DISTINCT FROM ARRAY[v_web_attnum, v_store_attnum]
        AND v_fk.confkey IS NOT DISTINCT FROM ARRAY[v_ref_id_attnum, v_ref_store_attnum]
        AND v_fk.confrelid IS NOT DISTINCT FROM v_parent_relid
        AND v_fk.confdeltype IS NOT DISTINCT FROM 'c'::"char"
        AND v_fk.confupdtype IS NOT DISTINCT FROM 'a'::"char"
        AND v_fk.confmatchtype IS NOT DISTINCT FROM 's'::"char"
        AND v_fk.condeferrable IS FALSE
        AND v_fk.condeferred IS FALSE,
        FALSE
      );

      -- Exact valid composite FK check across all 9 required catalog properties
      IF v_is_behavior_match AND (v_fk.convalidated IS TRUE) THEN
        IF v_exact_valid_fk_found THEN
          RAISE EXCEPTION 'Foreign key conflict: duplicate valid composite foreign keys exist on business_module_records: "%" and "%". Manual review required.', v_exact_valid_fk_name, v_fk.conname;
        END IF;
        v_exact_valid_fk_found := TRUE;
        v_exact_valid_fk_name := v_fk.conname;
      ELSIF v_fk.conname = 'fk_business_module_records_website_store' THEN
        -- Only reconcile if behavior/columns match exactly and constraint was merely left NOT VALID
        IF v_is_behavior_match AND (v_fk.convalidated IS NOT TRUE) THEN
          ALTER TABLE public.business_module_records
            VALIDATE CONSTRAINT fk_business_module_records_website_store;
          IF v_exact_valid_fk_found THEN
            RAISE EXCEPTION 'Foreign key conflict: duplicate valid composite foreign keys exist on business_module_records: "%" and "%". Manual review required.', v_exact_valid_fk_name, v_fk.conname;
          END IF;
          v_exact_valid_fk_found := TRUE;
          v_exact_valid_fk_name := v_fk.conname;
        ELSE
          RAISE EXCEPTION 'Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists with invalid or unexpected definition (conkey: %, confkey: %, parent: %, deltype: %, updtype: %, matchtype: %, deferrable: %, deferred: %, validated: %). Manual review required.', v_fk.conkey, v_fk.confkey, v_fk.parent_table, v_fk.confdeltype, v_fk.confupdtype, v_fk.confmatchtype, v_fk.condeferrable, v_fk.condeferred, v_fk.convalidated;
        END IF;
      ELSE
        RAISE EXCEPTION 'Foreign key conflict: unexpected foreign key "%" referencing subscribed_websites on business_module_records with definition (child: %, parent_cols: %, rel: %, deltype: %, updtype: %, matchtype: %, deferrable: %, deferred: %, validated: %). Manual review required.', v_fk.conname, v_fk.conkey, v_fk.confkey, v_fk.parent_table, v_fk.confdeltype, v_fk.confupdtype, v_fk.confmatchtype, v_fk.condeferrable, v_fk.condeferred, v_fk.convalidated;
      END IF;
    ELSE
      -- Unrelated foreign key referencing another table (preserve it untouched)
      NULL;
    END IF;
  END LOOP;

  -- Create exact composite FK if not already existing
  IF NOT v_exact_valid_fk_found THEN
    ALTER TABLE public.business_module_records
      ADD CONSTRAINT fk_business_module_records_website_store
      FOREIGN KEY (website_id, store_id)
      REFERENCES public.subscribed_websites(id, store_id)
      MATCH SIMPLE
      ON DELETE CASCADE
      ON UPDATE NO ACTION
      NOT DEFERRABLE
      INITIALLY IMMEDIATE;
  END IF;

  -- Post-reconciliation FK verification across all 9 required catalog properties
  SELECT COUNT(*) INTO v_verified_fk_count
  FROM pg_constraint con
  WHERE con.conrelid = v_child_relid
    AND con.contype = 'f'
    AND con.confrelid IS NOT DISTINCT FROM v_parent_relid
    AND con.conkey IS NOT DISTINCT FROM ARRAY[v_web_attnum, v_store_attnum]
    AND con.confkey IS NOT DISTINCT FROM ARRAY[v_ref_id_attnum, v_ref_store_attnum]
    AND con.confdeltype IS NOT DISTINCT FROM 'c'::"char"
    AND con.confupdtype IS NOT DISTINCT FROM 'a'::"char"
    AND con.confmatchtype IS NOT DISTINCT FROM 's'::"char"
    AND con.convalidated IS TRUE
    AND con.condeferrable IS FALSE
    AND con.condeferred IS FALSE;

  IF v_verified_fk_count <> 1 THEN
    RAISE EXCEPTION 'Foreign key verification failed: expected 1 exact validated composite FK referencing public.subscribed_websites(id, store_id), verified %.', v_verified_fk_count;
  END IF;
END $_fk_audit_$;

-- ------------------------------------------------------------------------------
-- 5. STRICT SCHEMA-QUALIFIED & NAMED VALIDATION OF ALL THREE INDEXES
-- Resolves each required index exclusively by (schema = 'public', name, table OID).
-- Never accepts another schema's index or a differently named equivalent index.
-- Never drops unrelated indexes or indexes in other schemas.
-- ------------------------------------------------------------------------------
DO $_index_audit_$
DECLARE
  v_public_nsp_oid OID;
  v_tbl_relid OID := 'public.business_module_records'::regclass;
  v_web_attnum INT2;
  v_store_attnum INT2;
  v_type_attnum INT2;
  v_created_attnum INT2;
  v_status_attnum INT2;
  v_idem_attnum INT2;
  v_target_name TEXT;
  v_idx RECORD;
  v_is_valid_def BOOLEAN;
  v_constraint_name TEXT;
  v_dup_idem_count INT;
  v_verified_count INT := 0;
BEGIN
  SELECT oid INTO v_public_nsp_oid FROM pg_namespace WHERE nspname = 'public';
  IF v_public_nsp_oid IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public schema namespace OID not found.';
  END IF;

  -- Obtain column attribute numbers strictly from public.business_module_records OID
  SELECT att.attnum INTO v_web_attnum FROM pg_attribute att WHERE att.attrelid = v_tbl_relid AND att.attname = 'website_id' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_store_attnum FROM pg_attribute att WHERE att.attrelid = v_tbl_relid AND att.attname = 'store_id' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_type_attnum FROM pg_attribute att WHERE att.attrelid = v_tbl_relid AND att.attname = 'record_type' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_created_attnum FROM pg_attribute att WHERE att.attrelid = v_tbl_relid AND att.attname = 'created_at' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_status_attnum FROM pg_attribute att WHERE att.attrelid = v_tbl_relid AND att.attname = 'status' AND NOT att.attisdropped;
  SELECT att.attnum INTO v_idem_attnum FROM pg_attribute att WHERE att.attrelid = v_tbl_relid AND att.attname = 'idempotency_key' AND NOT att.attisdropped;

  IF v_web_attnum IS NULL OR v_store_attnum IS NULL OR v_type_attnum IS NULL OR
     v_created_attnum IS NULL OR v_status_attnum IS NULL OR v_idem_attnum IS NULL THEN
    RAISE EXCEPTION 'Preflight error: required column attributes for index validation were not found on public.business_module_records.';
  END IF;

  -- Reconcile each required index explicitly by exact public schema + exact name
  FOREACH v_target_name IN ARRAY ARRAY[
    'idx_bmr_website_type_created',
    'idx_bmr_store_type_status',
    'uq_bmr_website_idempotency'
  ] LOOP
    v_is_valid_def := FALSE;

    SELECT
      cls.oid AS obj_oid,
      cls.relkind,
      ind.indrelid,
      am.amname AS access_method,
      ind.indnatts,
      ind.indnkeyatts,
      ind.indisunique,
      ind.indisvalid,
      ind.indisready,
      ind.indislive,
      ind.indexprs,
      string_to_array(ind.indkey::text, ' ')::int2[] AS keys,
      string_to_array(ind.indoption::text, ' ')::int2[] AS options,
      pg_get_expr(ind.indpred, ind.indrelid) AS predicate
    INTO v_idx
    FROM pg_class cls
    LEFT JOIN pg_index ind ON ind.indexrelid = cls.oid
    LEFT JOIN pg_am am ON am.oid = cls.relam
    WHERE cls.relnamespace = v_public_nsp_oid
      AND cls.relname = v_target_name;

    IF v_idx.obj_oid IS NOT NULL THEN
      -- Reject if the name in public belongs to a non-index relation or a different table
      IF v_idx.relkind <> 'i' OR v_idx.indrelid IS DISTINCT FROM v_tbl_relid THEN
        RAISE EXCEPTION 'Index conflict: object public.% already exists on another relation or with incompatible relkind (%). Manual review required.', v_target_name, v_idx.relkind;
      END IF;

      -- Exact definition check including ASC/DESC and NULLS FIRST/LAST (indoption & 3: 0 = ASC NULLS LAST, 3 = DESC NULLS FIRST)
      IF v_target_name = 'idx_bmr_website_type_created' THEN
        v_is_valid_def := COALESCE(
          v_idx.access_method = 'btree'
          AND v_idx.keys = ARRAY[v_web_attnum, v_type_attnum, v_created_attnum]
          AND v_idx.indnkeyatts = 3
          AND v_idx.indnatts = 3
          AND v_idx.indisunique IS FALSE
          AND v_idx.predicate IS NULL
          AND v_idx.indexprs IS NULL
          AND v_idx.options = ARRAY[0::int2, 0::int2, 3::int2]
          AND v_idx.indisvalid IS TRUE AND v_idx.indisready IS TRUE AND v_idx.indislive IS TRUE,
          FALSE
        );
      ELSIF v_target_name = 'idx_bmr_store_type_status' THEN
        v_is_valid_def := COALESCE(
          v_idx.access_method = 'btree'
          AND v_idx.keys = ARRAY[v_store_attnum, v_type_attnum, v_status_attnum]
          AND v_idx.indnkeyatts = 3
          AND v_idx.indnatts = 3
          AND v_idx.indisunique IS FALSE
          AND v_idx.predicate IS NULL
          AND v_idx.indexprs IS NULL
          AND v_idx.options = ARRAY[0::int2, 0::int2, 0::int2]
          AND v_idx.indisvalid IS TRUE AND v_idx.indisready IS TRUE AND v_idx.indislive IS TRUE,
          FALSE
        );
      ELSIF v_target_name = 'uq_bmr_website_idempotency' THEN
        v_is_valid_def := COALESCE(
          v_idx.access_method = 'btree'
          AND v_idx.keys = ARRAY[v_web_attnum, v_idem_attnum]
          AND v_idx.indnkeyatts = 2
          AND v_idx.indnatts = 2
          AND v_idx.indisunique IS TRUE
          AND v_idx.predicate IS NOT DISTINCT FROM '(idempotency_key IS NOT NULL)'
          AND v_idx.indexprs IS NULL
          AND v_idx.options = ARRAY[0::int2, 0::int2]
          AND v_idx.indisvalid IS TRUE AND v_idx.indisready IS TRUE AND v_idx.indislive IS TRUE,
          FALSE
        );
      END IF;

      IF NOT v_is_valid_def THEN
        -- Abort safely if index backs a constraint in pg_constraint
        v_constraint_name := NULL;
        SELECT con.conname INTO v_constraint_name
        FROM pg_constraint con
        WHERE con.conindid = v_idx.obj_oid;

        IF v_constraint_name IS NOT NULL THEN
          RAISE EXCEPTION 'Index conflict: public.% is backed by constraint "%" and cannot be dropped safely.', v_target_name, v_constraint_name;
        END IF;

        -- Drop strictly from public schema (never another schema)
        EXECUTE format('DROP INDEX public.%I;', v_target_name);
      END IF;
    END IF;

    IF NOT v_is_valid_def THEN
      IF v_target_name = 'idx_bmr_website_type_created' THEN
        CREATE INDEX idx_bmr_website_type_created
          ON public.business_module_records(website_id, record_type, created_at DESC);
      ELSIF v_target_name = 'idx_bmr_store_type_status' THEN
        CREATE INDEX idx_bmr_store_type_status
          ON public.business_module_records(store_id, record_type, status);
      ELSIF v_target_name = 'uq_bmr_website_idempotency' THEN
        SELECT COUNT(*) INTO v_dup_idem_count
        FROM (
          SELECT website_id, idempotency_key
          FROM public.business_module_records
          WHERE idempotency_key IS NOT NULL
          GROUP BY website_id, idempotency_key
          HAVING COUNT(*) > 1
        ) dups;
        IF v_dup_idem_count > 0 THEN
          RAISE EXCEPTION 'Data integrity error: found % duplicate (website_id, idempotency_key) groups in public.business_module_records. Cannot create unique index public.uq_bmr_website_idempotency safely.', v_dup_idem_count;
        END IF;
        CREATE UNIQUE INDEX uq_bmr_website_idempotency
          ON public.business_module_records(website_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
      END IF;
    END IF;
  END LOOP;

  -- Post-reconciliation verification: all 3 exact public-schema indexes exist on v_tbl_relid and are valid/ready/live
  SELECT COUNT(*) INTO v_verified_count
  FROM pg_class cls
  JOIN pg_index ind ON ind.indexrelid = cls.oid
  WHERE cls.relnamespace = v_public_nsp_oid
    AND cls.relkind = 'i'
    AND ind.indrelid = v_tbl_relid
    AND cls.relname IN ('idx_bmr_website_type_created', 'idx_bmr_store_type_status', 'uq_bmr_website_idempotency')
    AND ind.indisvalid AND ind.indisready AND ind.indislive;

  IF v_verified_count <> 3 THEN
    RAISE EXCEPTION 'Index verification failed: expected 3 live valid public indexes on public.business_module_records, verified %.', v_verified_count;
  END IF;
END $_index_audit_$;

-- ------------------------------------------------------------------------------
-- 6. RLS POLICY CONFLICT VALIDATION & SELECTIVE REPLACEMENT
-- ------------------------------------------------------------------------------
ALTER TABLE public.business_module_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.business_module_records FROM PUBLIC;
REVOKE ALL ON public.business_module_records FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_module_records TO authenticated, service_role;

DO $_rls_audit_$
DECLARE
  v_tbl_relid OID := 'public.business_module_records'::regclass;
  conflict_pol RECORD;
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: auth.uid() function must exist for RLS policy enforcement.';
  END IF;

  FOR conflict_pol IN
    SELECT
      pol.polname,
      pol.polcmd,
      pol.polpermissive,
      pol.polroles,
      pg_get_expr(pol.polqual, pol.polrelid) AS qual_expr,
      pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
    FROM pg_policy pol
    WHERE pol.polrelid = v_tbl_relid
      AND pol.polname NOT IN (
        'Merchants view own business records',
        'Merchants insert own business records',
        'Merchants update own business records',
        'Merchants delete own business records'
      )
  LOOP
    IF conflict_pol.polpermissive IS TRUE THEN
      RAISE EXCEPTION 'Security conflict: unknown permissive RLS policy "%" (cmd: %, roles: %, using: %, with_check: %) detected on public.business_module_records. Manual review required.', conflict_pol.polname, conflict_pol.polcmd, conflict_pol.polroles, conflict_pol.qual_expr, conflict_pol.check_expr;
    END IF;
  END LOOP;
END $_rls_audit_$;

DROP POLICY IF EXISTS "Merchants view own business records" ON public.business_module_records;
DROP POLICY IF EXISTS "Merchants insert own business records" ON public.business_module_records;
DROP POLICY IF EXISTS "Merchants update own business records" ON public.business_module_records;
DROP POLICY IF EXISTS "Merchants delete own business records" ON public.business_module_records;

CREATE POLICY "Merchants view own business records"
  ON public.business_module_records FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.subscribed_websites sw
      WHERE sw.id = public.business_module_records.website_id
        AND sw.store_id = public.business_module_records.store_id
        AND (
          sw.user_id = auth.uid()
          OR public.can_access_store(public.business_module_records.store_id)
        )
    )
  );

CREATE POLICY "Merchants insert own business records"
  ON public.business_module_records FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.subscribed_websites sw
      WHERE sw.id = public.business_module_records.website_id
        AND sw.store_id = public.business_module_records.store_id
        AND (
          sw.user_id = auth.uid()
          OR public.can_manage_store(public.business_module_records.store_id)
        )
    )
  );

CREATE POLICY "Merchants update own business records"
  ON public.business_module_records FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.subscribed_websites sw
      WHERE sw.id = public.business_module_records.website_id
        AND sw.store_id = public.business_module_records.store_id
        AND (
          sw.user_id = auth.uid()
          OR public.can_manage_store(public.business_module_records.store_id)
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.subscribed_websites sw
      WHERE sw.id = public.business_module_records.website_id
        AND sw.store_id = public.business_module_records.store_id
        AND (
          sw.user_id = auth.uid()
          OR public.can_manage_store(public.business_module_records.store_id)
        )
    )
  );

CREATE POLICY "Merchants delete own business records"
  ON public.business_module_records FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.subscribed_websites sw
      WHERE sw.id = public.business_module_records.website_id
        AND sw.store_id = public.business_module_records.store_id
        AND (
          sw.user_id = auth.uid()
          OR public.can_manage_store(public.business_module_records.store_id)
        )
    )
  );

DO $_rls_verify_$
DECLARE
  v_tbl_relid OID := 'public.business_module_records'::regclass;
  v_auth_role_oid OID;
  v_rls_enabled BOOLEAN := FALSE;
  v_pol RECORD;
  v_pol_count INT := 0;
BEGIN
  SELECT relrowsecurity INTO v_rls_enabled FROM pg_class WHERE oid = v_tbl_relid;
  IF NOT v_rls_enabled THEN
    RAISE EXCEPTION 'Security verification failed: ROW LEVEL SECURITY is not enabled on public.business_module_records.';
  END IF;

  SELECT oid INTO v_auth_role_oid FROM pg_roles WHERE rolname = 'authenticated';

  FOR v_pol IN
    SELECT
      pol.polname,
      pol.polcmd,
      pol.polpermissive,
      pol.polroles,
      pg_get_expr(pol.polqual, pol.polrelid) AS qual_expr,
      pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
    FROM pg_policy pol
    WHERE pol.polrelid = v_tbl_relid
      AND pol.polname IN (
        'Merchants view own business records',
        'Merchants insert own business records',
        'Merchants update own business records',
        'Merchants delete own business records'
      )
  LOOP
    v_pol_count := v_pol_count + 1;
    IF v_pol.polpermissive IS DISTINCT FROM TRUE OR v_pol.polroles IS DISTINCT FROM ARRAY[v_auth_role_oid] THEN
      RAISE EXCEPTION 'Security verification failed: policy "%" has invalid permissiveness or role scope (%).', v_pol.polname, v_pol.polroles;
    END IF;

    IF v_pol.polname = 'Merchants view own business records' AND (
         v_pol.polcmd <> 'r' OR v_pol.qual_expr IS NULL OR v_pol.qual_expr NOT LIKE '%can_access_store%'
       ) THEN
      RAISE EXCEPTION 'Security verification failed: SELECT policy definition mismatch.';
    ELSIF v_pol.polname = 'Merchants insert own business records' AND (
         v_pol.polcmd <> 'a' OR v_pol.check_expr IS NULL OR v_pol.check_expr NOT LIKE '%can_manage_store%'
       ) THEN
      RAISE EXCEPTION 'Security verification failed: INSERT policy definition mismatch.';
    ELSIF v_pol.polname = 'Merchants update own business records' AND (
         v_pol.polcmd <> 'w' OR v_pol.qual_expr IS NULL OR v_pol.qual_expr NOT LIKE '%can_manage_store%'
         OR v_pol.check_expr IS NULL OR v_pol.check_expr NOT LIKE '%can_manage_store%'
       ) THEN
      RAISE EXCEPTION 'Security verification failed: UPDATE policy definition mismatch.';
    ELSIF v_pol.polname = 'Merchants delete own business records' AND (
         v_pol.polcmd <> 'd' OR v_pol.qual_expr IS NULL OR v_pol.qual_expr NOT LIKE '%can_manage_store%'
       ) THEN
      RAISE EXCEPTION 'Security verification failed: DELETE policy definition mismatch.';
    END IF;
  END LOOP;

  IF v_pol_count <> 4 THEN
    RAISE EXCEPTION 'Security verification failed: expected 4 merchant RLS policies on public.business_module_records, found %.', v_pol_count;
  END IF;
END $_rls_verify_$;

-- ------------------------------------------------------------------------------
-- 7. TRIGGER FUNCTION & TRIGGER VALIDATION AND SAFE ATTACHMENT
-- ------------------------------------------------------------------------------
DO $_trigger_fn_setup_$
DECLARE
  v_tbl_relid OID := 'public.business_module_records'::regclass;
  v_owned_fn_oid OID := to_regprocedure('public.fn_goamaas_business_module_records_updated_at()');
  v_proc_rec RECORD;
  v_norm_src TEXT;
  v_existing_trg RECORD;
  v_trg_valid BOOLEAN := FALSE;
  v_verified_trg RECORD;
BEGIN
  -- 1. Strict migration-owned function strategy: inspect existing 0-arg public.fn_goamaas_business_module_records_updated_at()
  IF v_owned_fn_oid IS NOT NULL THEN
    SELECT
      p.oid,
      nsp.nspname AS fn_schema,
      p.proname AS fn_name,
      p.prokind,
      p.pronargs,
      pg_get_function_identity_arguments(p.oid) AS fn_identity_args,
      p.prorettype,
      p.proretset,
      l.lanname,
      p.provolatile,
      p.prosecdef,
      p.proleakproof,
      p.proisstrict,
      p.proconfig,
      p.prosrc
    INTO v_proc_rec
    FROM pg_proc p
    JOIN pg_namespace nsp ON nsp.oid = p.pronamespace
    JOIN pg_language l ON l.oid = p.prolang
    WHERE p.oid = v_owned_fn_oid;

    -- Verify exact schema, name, 0-arg signature, return type, language, volatility, and security attributes
    IF v_proc_rec.oid IS NULL
       OR v_proc_rec.fn_schema IS DISTINCT FROM 'public'
       OR v_proc_rec.fn_name IS DISTINCT FROM 'fn_goamaas_business_module_records_updated_at'
       OR v_proc_rec.prokind IS DISTINCT FROM 'f'
       OR v_proc_rec.pronargs IS DISTINCT FROM 0
       OR v_proc_rec.fn_identity_args IS DISTINCT FROM ''
       OR v_proc_rec.prorettype IS DISTINCT FROM 'trigger'::regtype
       OR v_proc_rec.proretset IS DISTINCT FROM FALSE
       OR v_proc_rec.lanname IS DISTINCT FROM 'plpgsql' THEN
      RAISE EXCEPTION 'Function conflict: existing public.fn_goamaas_business_module_records_updated_at() has incompatible signature, language, or return type (schema: %, kind: %, args: %, lang: %, rettype: %). Will not overwrite.', v_proc_rec.fn_schema, v_proc_rec.prokind, v_proc_rec.fn_identity_args, v_proc_rec.lanname, v_proc_rec.prorettype::regtype;
    END IF;

    IF v_proc_rec.prosecdef IS DISTINCT FROM FALSE
       OR v_proc_rec.proleakproof IS DISTINCT FROM FALSE
       OR v_proc_rec.proisstrict IS DISTINCT FROM FALSE
       OR v_proc_rec.provolatile IS DISTINCT FROM 'v'
       OR v_proc_rec.proconfig IS NOT NULL THEN
      RAISE EXCEPTION 'Function security conflict: existing public.fn_goamaas_business_module_records_updated_at() has unexpected attributes (secdef: %, leakproof: %, strict: %, volatile: %, config: %). Will not overwrite.', v_proc_rec.prosecdef, v_proc_rec.proleakproof, v_proc_rec.proisstrict, v_proc_rec.provolatile, v_proc_rec.proconfig;
    END IF;

    -- Canonical body verification: strip SQL line & block comments, normalize whitespace & punctuation,
    -- and require EXACT match to unconditional updated_at = NOW(); RETURN NEW; END.
    v_norm_src := regexp_replace(COALESCE(v_proc_rec.prosrc, ''), '--[^\r\n]*', '', 'g');
    v_norm_src := regexp_replace(v_norm_src, '/\*.*?\*/', '', 'gs');
    v_norm_src := lower(v_norm_src);
    v_norm_src := replace(v_norm_src, ':=', '=');
    v_norm_src := regexp_replace(v_norm_src, '[[:space:]]+', ' ', 'g');
    v_norm_src := regexp_replace(v_norm_src, '[[:space:]]*([=();.])[[:space:]]*', '\1', 'g');
    v_norm_src := rtrim(btrim(v_norm_src), '; ');

    IF v_norm_src IS NULL OR v_norm_src NOT IN (
      'begin new.updated_at=now();return new;end',
      'begin new.updated_at=pg_catalog.now();return new;end',
      'begin new.updated_at=current_timestamp;return new;end',
      'begin new.updated_at=pg_catalog.current_timestamp;return new;end',
      'begin new.updated_at=clock_timestamp();return new;end',
      'begin new.updated_at=transaction_timestamp();return new;end'
    ) THEN
      RAISE EXCEPTION 'Function conflict: existing public.fn_goamaas_business_module_records_updated_at() body does not match unconditional updated_at assignment (normalized: %). Will not overwrite.', v_norm_src;
    END IF;
  ELSE
    -- 2. Create migration-owned function only when absent (never CREATE OR REPLACE over unknown function)
    CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at()
    RETURNS TRIGGER AS $_body_$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $_body_$ LANGUAGE plpgsql;

    v_owned_fn_oid := to_regprocedure('public.fn_goamaas_business_module_records_updated_at()');
    IF v_owned_fn_oid IS NULL THEN
      RAISE EXCEPTION 'Trigger setup error: failed to resolve newly created public.fn_goamaas_business_module_records_updated_at().';
    END IF;
  END IF;

  -- 3. Inspect existing triggers on public.business_module_records strictly by table OID
  FOR v_existing_trg IN
    SELECT
      tg.tgname,
      tg.tgtype,
      tg.tgenabled,
      tg.tgqual,
      tg.tgattr,
      tg.tgfoid
    FROM pg_trigger tg
    WHERE tg.tgrelid = v_tbl_relid
      AND NOT tg.tgisinternal
  LOOP
    IF v_existing_trg.tgname = 'trg_bmr_updated_at' THEN
      IF v_existing_trg.tgenabled NOT IN ('O', 'A') THEN
        RAISE EXCEPTION 'Trigger conflict: trigger "trg_bmr_updated_at" on public.business_module_records is disabled (status: %). Manual review required.', v_existing_trg.tgenabled;
      ELSIF v_existing_trg.tgqual IS NOT NULL THEN
        RAISE EXCEPTION 'Trigger conflict: trigger "trg_bmr_updated_at" on public.business_module_records has an unexpected WHEN clause. Manual review required.';
      ELSIF COALESCE(v_existing_trg.tgattr::text, '') <> '' THEN
        RAISE EXCEPTION 'Trigger conflict: trigger "trg_bmr_updated_at" on public.business_module_records has column restrictions (tgattr: %). Manual review required.', v_existing_trg.tgattr;
      ELSIF v_existing_trg.tgfoid IS DISTINCT FROM v_owned_fn_oid THEN
        RAISE EXCEPTION 'Trigger conflict: trigger "trg_bmr_updated_at" on public.business_module_records points to unexpected function OID % (%). Manual review required.', v_existing_trg.tgfoid, v_existing_trg.tgfoid::regprocedure;
      ELSIF (v_existing_trg.tgtype & 127) = 19 THEN
        v_trg_valid := TRUE;
      ELSE
        -- Same migration-owned function OID but wrong timing/event: safely replace trigger only
        DROP TRIGGER trg_bmr_updated_at ON public.business_module_records;
      END IF;
    ELSE
      -- Unrelated trigger on business_module_records: preserve untouched!
      NULL;
    END IF;
  END LOOP;

  IF NOT v_trg_valid THEN
    CREATE TRIGGER trg_bmr_updated_at
      BEFORE UPDATE ON public.business_module_records
      FOR EACH ROW EXECUTE FUNCTION public.fn_goamaas_business_module_records_updated_at();
  END IF;

  -- 4. Post-attachment trigger verification strictly on public.business_module_records OID
  SELECT
    tg.tgrelid,
    tg.tgtype,
    tg.tgenabled,
    tg.tgqual,
    tg.tgattr,
    tg.tgfoid
  INTO v_verified_trg
  FROM pg_trigger tg
  WHERE tg.tgrelid = v_tbl_relid
    AND NOT tg.tgisinternal
    AND tg.tgname = 'trg_bmr_updated_at';

  IF v_verified_trg.tgrelid IS DISTINCT FROM v_tbl_relid
     OR v_verified_trg.tgfoid IS DISTINCT FROM v_owned_fn_oid
     OR (v_verified_trg.tgtype & 127) <> 19
     OR v_verified_trg.tgenabled NOT IN ('O', 'A')
     OR v_verified_trg.tgqual IS NOT NULL
     OR COALESCE(v_verified_trg.tgattr::text, '') <> '' THEN
    RAISE EXCEPTION 'Trigger verification failed: trg_bmr_updated_at on public.business_module_records did not pass post-attachment catalog validation.';
  END IF;
END $_trigger_fn_setup_$;

NOTIFY pgrst, 'reload schema';

COMMIT;
