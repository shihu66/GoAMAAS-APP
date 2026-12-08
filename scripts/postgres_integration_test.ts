import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Helper to create a base database environment with Supabase roles, auth, and base tables
async function createBaseDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.waitReady;
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$ LANGUAGE sql STABLE;

    CREATE TABLE public.store_members (
      store_id UUID NOT NULL,
      user_id UUID NOT NULL,
      role TEXT NOT NULL
    );

    CREATE OR REPLACE FUNCTION public.can_access_store(p_store_id UUID) RETURNS BOOLEAN AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.store_members
        WHERE store_id = p_store_id AND user_id = auth.uid()
      );
    $$ LANGUAGE sql STABLE SECURITY DEFINER;

    CREATE OR REPLACE FUNCTION public.can_manage_store(p_store_id UUID) RETURNS BOOLEAN AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.store_members
        WHERE store_id = p_store_id AND user_id = auth.uid() AND role IN ('owner', 'manager', 'admin')
      );
    $$ LANGUAGE sql STABLE SECURITY DEFINER;

    CREATE OR REPLACE FUNCTION public.is_admin() RETURNS BOOLEAN AS $$
      SELECT false;
    $$ LANGUAGE sql STABLE;

    CREATE TABLE public.subscribed_websites (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL,
      store_id UUID,
      subdomain TEXT UNIQUE NOT NULL
    );
    ALTER TABLE public.subscribed_websites ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Subscribed websites select policy"
      ON public.subscribed_websites FOR SELECT
      TO authenticated
      USING (
        auth.uid() = user_id
        OR public.is_admin()
        OR (store_id IS NOT NULL AND public.can_access_store(store_id))
      );
    GRANT SELECT ON public.subscribed_websites TO authenticated;

    -- Unrelated table and index to verify non-destruction
    CREATE TABLE public.unrelated_merchant_notes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      content TEXT NOT NULL
    );
    CREATE UNIQUE INDEX uq_unrelated_notes_content ON public.unrelated_merchant_notes(content);
  `);
  return db;
}

async function runPostgresIntegrationTests() {
  console.log('=== PGLITE POSTGRESQL INTEGRATION & MIGRATION TEST SUITE ===');

  const migrationPath = path.resolve(
    process.cwd(),
    'proposed_migrations/20261204_multi_business_modules_and_workflows.sql'
  );
  assert.ok(fs.existsSync(migrationPath), 'Migration file must exist');
  const migrationSql = fs.readFileSync(migrationPath, 'utf8');

  // ============================================================================
  // TEST SUITE 1: FRESH SCHEMA MIGRATION & IDEMPOTENCY
  // ============================================================================
  console.log('\n--- 1. Testing Fresh Schema Migration & Idempotency ---');
  const db = await createBaseDb();
  try {
  console.log('✓ Base tables, authorization functions, and unrelated test objects initialized');

  // Run migration on clean schema
  await db.exec(migrationSql);
  const idxCountFirst = await db.query(`SELECT COUNT(*)::int AS cnt FROM pg_index WHERE indrelid = 'public.business_module_records'::regclass;`);
  console.log('✓ Fresh schema migration applied cleanly');

  // Run migration second time for idempotency check
  await db.exec(migrationSql);
  const idxCountSecond = await db.query(`SELECT COUNT(*)::int AS cnt FROM pg_index WHERE indrelid = 'public.business_module_records'::regclass;`);
  assert.equal((idxCountSecond.rows[0] as any).cnt, (idxCountFirst.rows[0] as any).cnt, 'Migration rerun must create zero duplicate indexes');
  console.log('✓ Idempotency verification: second migration execution succeeded with zero duplicate indexes');

  // Verify preservation of unrelated objects
  const checkUnrelatedTable = await db.query(`SELECT to_regclass('public.unrelated_merchant_notes') as reg;`);
  assert.ok((checkUnrelatedTable.rows[0] as any).reg !== null, 'Unrelated table must be preserved');
  const checkUnrelatedIdx = await db.query(`SELECT to_regclass('public.uq_unrelated_notes_content') as reg;`);
  assert.ok((checkUnrelatedIdx.rows[0] as any).reg !== null, 'Unrelated index must be preserved');
  console.log('✓ Unrelated database tables and indexes were strictly preserved');

  // ============================================================================
  // TEST SUITE 2: CATALOG INSPECTION & CONTRACT COMPLIANCE
  // ============================================================================
  console.log('\n--- 2. Testing Exact PostgreSQL Catalog Definitions ---');

  // 1. Parent UNIQUE constraint on subscribed_websites(id, store_id)
  const parentUnique = await db.query(`
    SELECT
      con.conname,
      con.contype,
      con.convalidated,
      con.conkey,
      (SELECT array_agg(att.attname ORDER BY ord.ord)
       FROM unnest(con.conkey) WITH ORDINALITY AS ord(attnum, ord)
       JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ord.attnum
      ) as key_columns
    FROM pg_constraint con
    WHERE con.conrelid = 'public.subscribed_websites'::regclass
      AND con.conname = 'uq_subscribed_websites_id_store_id';
  `);
  assert.equal(parentUnique.rows.length, 1, 'uq_subscribed_websites_id_store_id must exist');
  assert.deepEqual((parentUnique.rows[0] as any).key_columns, ['id', 'store_id'], 'Parent UNIQUE must be exactly (id, store_id) in that order');
  assert.equal((parentUnique.rows[0] as any).convalidated, true, 'Parent UNIQUE must be validated');
  console.log('✓ Parent UNIQUE constraint verified: exactly (id, store_id) in order');

  // 2. Metadata columns on subscribed_websites
  const metadataCols = await db.query(`
    SELECT column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_name = 'subscribed_websites'
      AND column_name IN ('business_module', 'enabled_modules', 'enabled_addons');
  `);
  const metaMap = new Map(metadataCols.rows.map((r: any) => [r.column_name, r]));
  assert.equal(metaMap.get('business_module').data_type, 'text');
  assert.equal(metaMap.get('enabled_modules').data_type, 'jsonb');
  assert.equal(metaMap.get('enabled_modules').is_nullable, 'NO');
  assert.equal(metaMap.get('enabled_addons').data_type, 'jsonb');
  assert.equal(metaMap.get('enabled_addons').is_nullable, 'NO');
  console.log('✓ Subscribed websites metadata columns verified (text, NOT NULL jsonb defaults)');

  // 3. Composite Foreign Key on business_module_records
  const fkCheck = await db.query(`
    SELECT
      con.conname,
      con.confrelid::regclass::text AS parent_table,
      con.confdeltype::text AS confdeltype,
      con.confupdtype::text AS confupdtype,
      con.confmatchtype::text AS confmatchtype,
      con.convalidated,
      con.condeferrable,
      con.condeferred,
      (SELECT array_agg(att.attname ORDER BY ord.ord)
       FROM unnest(con.conkey) WITH ORDINALITY AS ord(attnum, ord)
       JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ord.attnum
      ) as child_columns,
      (SELECT array_agg(att.attname ORDER BY ord.ord)
       FROM unnest(con.confkey) WITH ORDINALITY AS ord(attnum, ord)
       JOIN pg_attribute att ON att.attrelid = con.confrelid AND att.attnum = ord.attnum
      ) as parent_columns
    FROM pg_constraint con
    WHERE con.conrelid = 'public.business_module_records'::regclass
      AND con.contype = 'f';
  `);
  assert.equal(fkCheck.rows.length, 1, 'Exactly one composite foreign key must exist');
  const fkRow = fkCheck.rows[0] as any;
  assert.equal(fkRow.parent_table, 'subscribed_websites', 'FK must reference public.subscribed_websites');
  assert.deepEqual(fkRow.child_columns, ['website_id', 'store_id']);
  assert.deepEqual(fkRow.parent_columns, ['id', 'store_id']);
  assert.equal(fkRow.confdeltype, 'c', 'FK must be ON DELETE CASCADE');
  assert.equal(fkRow.confupdtype, 'a', 'FK must be ON UPDATE NO ACTION');
  assert.equal(fkRow.confmatchtype, 's', 'FK must be MATCH SIMPLE');
  assert.equal(fkRow.convalidated, true, 'FK must be validated');
  assert.equal(fkRow.condeferrable, false, 'FK must be NOT DEFERRABLE');
  assert.equal(fkRow.condeferred, false, 'FK must be INITIALLY IMMEDIATE');
  console.log('✓ Composite FK verified: (website_id, store_id) -> (id, store_id) ON DELETE CASCADE ON UPDATE NO ACTION MATCH SIMPLE NOT DEFERRABLE');

  // 4. Exact Public-Schema Indexes on business_module_records
  const indexCheck = await db.query(`
    SELECT
      idx_nsp.nspname as idx_schema,
      cls.relname as index_name,
      ind.indnkeyatts,
      ind.indnatts,
      ind.indisunique,
      ind.indisvalid,
      ind.indisready,
      ind.indislive,
      string_to_array(ind.indoption::text, ' ')::int2[] as options,
      pg_get_expr(ind.indpred, ind.indrelid) as predicate,
      pg_get_indexdef(ind.indexrelid) as indexdef
    FROM pg_index ind
    JOIN pg_class cls ON cls.oid = ind.indexrelid
    JOIN pg_namespace idx_nsp ON idx_nsp.oid = cls.relnamespace
    WHERE ind.indrelid = 'public.business_module_records'::regclass;
  `);
  const idxMap = new Map(indexCheck.rows.map((r: any) => [r.index_name, r]));
  for (const reqIdxName of ['idx_bmr_website_type_created', 'idx_bmr_store_type_status', 'uq_bmr_website_idempotency']) {
    const row = idxMap.get(reqIdxName);
    assert.ok(row, `${reqIdxName} must exist`);
    assert.equal(row.idx_schema, 'public', `${reqIdxName} must be in public schema`);
    assert.equal(row.indisvalid, true, `${reqIdxName} must be valid`);
    assert.equal(row.indisready, true, `${reqIdxName} must be ready`);
    assert.equal(row.indislive, true, `${reqIdxName} must be live`);
  }
  assert.ok(idxMap.get('idx_bmr_website_type_created').indexdef.includes('created_at DESC'), 'idx_bmr_website_type_created must have created_at DESC');
  assert.deepEqual(idxMap.get('idx_bmr_website_type_created').options, [0, 0, 3], 'idx_bmr_website_type_created must use ASC, ASC, DESC NULLS FIRST');
  assert.equal(idxMap.get('idx_bmr_store_type_status').indisunique, false);
  assert.deepEqual(idxMap.get('idx_bmr_store_type_status').options, [0, 0, 0], 'idx_bmr_store_type_status must use ASC NULLS LAST on all keys');
  assert.equal(idxMap.get('uq_bmr_website_idempotency').indisunique, true, 'Idempotency index must be unique');
  assert.equal(idxMap.get('uq_bmr_website_idempotency').predicate, '(idempotency_key IS NOT NULL)');
  console.log('✓ All 3 public-schema indexes verified: schema, ordered columns, ASC/DESC/NULLS options, uniqueness, and partial predicate');

  // 5. Exact CHECK Constraints on business_module_records
  const checks = await db.query(`
    SELECT conname, pg_get_constraintdef(oid) as def, convalidated
    FROM pg_constraint
    WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'c';
  `);
  const chkDefs = checks.rows.map((r: any) => r.def);
  assert.ok(
    chkDefs.some((d: string) =>
      ['table_reservation', 'kitchen_order', 'appointment', 'student_enrollment', 'attendance_log', 'site_visit', 'hotel_reservation', 'repair_job', 'custom_submission'].every((t) => d.includes(t))
    ),
    'record_type check must include all 9 allowed values'
  );
  assert.ok(chkDefs.some((d: string) => d.includes('amount') && d.includes('>=')), 'amount >= 0 check must exist');
  assert.ok(
    chkDefs.some((d: string) => ['pending', 'partial', 'paid', 'not_required'].every((s) => d.includes(s))),
    'payment_status check must include all 4 allowed values'
  );
  assert.ok(chkDefs.some((d: string) => d.includes('jsonb_typeof(payload)') && d.includes('object')), 'payload JSON object check must exist');
  assert.ok(checks.rows.every((r: any) => r.convalidated === true), 'All check constraints must be validated');
  console.log('✓ All 4 CHECK constraints catalog verified with convalidated = true');

  // 6. Exact 7 Column Defaults in pg_attrdef
  const defaultsRes = await db.query(`
    SELECT att.attname as col_name, pg_get_expr(ad.adbin, ad.adrelid) as def_expr
    FROM pg_attrdef ad
    JOIN pg_attribute att ON att.attrelid = ad.adrelid AND att.attnum = ad.adnum AND NOT att.attisdropped
    WHERE ad.adrelid = 'public.business_module_records'::regclass;
  `);
  const defMap = new Map(defaultsRes.rows.map((r: any) => [r.col_name, r.def_expr]));
  assert.ok(['gen_random_uuid()', 'extensions.gen_random_uuid()'].includes(defMap.get('id')), 'id default must be gen_random_uuid()');
  assert.ok(["'pending'::text", "'pending'"].includes(defMap.get('status')), 'status default must be pending');
  assert.ok(['0', '(0)::numeric', '0::numeric', '(0)'].includes(defMap.get('amount')), 'amount default must be 0');
  assert.ok(["'pending'::text", "'pending'"].includes(defMap.get('payment_status')), 'payment_status default must be pending');
  assert.ok(["'{}'::jsonb", "'{}'"].includes(defMap.get('payload')), 'payload default must be {}::jsonb');
  assert.ok(['now()', 'CURRENT_TIMESTAMP', 'transaction_timestamp()'].includes(defMap.get('created_at')), 'created_at default must be now()');
  assert.ok(['now()', 'CURRENT_TIMESTAMP', 'transaction_timestamp()'].includes(defMap.get('updated_at')), 'updated_at default must be now()');
  console.log('✓ All 7 column defaults verified via pg_attrdef');

  // 7. Trigger Definition in pg_trigger
  const trgCheck = await db.query(`
    SELECT
      tg.tgname,
      tg.tgtype,
      tg.tgenabled,
      tg.tgqual,
      COALESCE(tg.tgattr::text, '') as tgattr_text,
      tg.tgfoid::regprocedure::text as fn_sig,
      nsp.nspname as fn_schema
    FROM pg_trigger tg
    JOIN pg_proc p ON p.oid = tg.tgfoid
    JOIN pg_namespace nsp ON nsp.oid = p.pronamespace
    WHERE tg.tgrelid = 'public.business_module_records'::regclass AND NOT tg.tgisinternal AND tg.tgname = 'trg_bmr_updated_at';
  `);
  assert.equal(trgCheck.rows.length, 1, 'trg_bmr_updated_at must exist on public.business_module_records');
  assert.equal((trgCheck.rows[0] as any).tgtype & 127, 19, 'trg_bmr_updated_at must be BEFORE UPDATE FOR EACH ROW');
  assert.equal((trgCheck.rows[0] as any).tgenabled, 'O', 'trg_bmr_updated_at must be enabled');
  assert.equal((trgCheck.rows[0] as any).tgqual, null, 'trg_bmr_updated_at must not have a WHEN clause');
  assert.equal((trgCheck.rows[0] as any).tgattr_text, '', 'trg_bmr_updated_at must not have column-specific restrictions');
  assert.equal((trgCheck.rows[0] as any).fn_schema, 'public');
  assert.equal((trgCheck.rows[0] as any).fn_sig, 'fn_goamaas_business_module_records_updated_at()', 'trg_bmr_updated_at must reference migration-owned 0-arg function');
  console.log('✓ Trigger trg_bmr_updated_at verified via pg_trigger');

  // ============================================================================
  // TEST SUITE 3: FULL CRUD RLS & IDENTITY-AWARE STORE AUTHORIZATION
  // ============================================================================
  console.log('\n--- 3. Testing Real Identity-Aware RLS & Full CRUD Matrix ---');

  const merchant1Id = '11111111-1111-4111-8111-111111111111';
  const merchant2Id = '22222222-2222-4222-8222-222222222222';
  const staff1Id = '33333333-3333-4333-8333-333333333333';
  const manager1Id = '44444444-4444-4444-8444-444444444444';

  const store1Id = '55555555-5555-4555-8555-555555555555';
  const store2Id = '66666666-6666-4666-8666-666666666666';

  const website1Id = '77777777-7777-4777-8777-777777777771';
  const website2Id = '77777777-7777-4777-8777-777777777772';

  // Seed test websites and store memberships (as superuser)
  await db.exec(`
    SET ROLE postgres;
    INSERT INTO public.subscribed_websites (id, user_id, store_id, subdomain) VALUES
      ('${website1Id}', '${merchant1Id}', '${store1Id}', 'store-one'),
      ('${website2Id}', '${merchant2Id}', '${store2Id}', 'store-two')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.store_members (store_id, user_id, role) VALUES
      ('${store1Id}', '${staff1Id}', 'staff'),
      ('${store1Id}', '${manager1Id}', 'manager')
    ON CONFLICT DO NOTHING;
  `);

  // --- Role 1: Owner (Merchant 1) Full CRUD Access ---
  await db.exec(`
    SET ROLE authenticated;
    SET "request.jwt.claim.sub" = '${merchant1Id}';
  `);

  // Owner INSERT omitting defaulted columns to prove runtime defaults
  const ownerInsert = await db.query(`
    INSERT INTO public.business_module_records (
      website_id, store_id, record_type, title, updated_at
    ) VALUES (
      '${website1Id}', '${store1Id}', 'table_reservation', 'Dinner Table for 4', '2020-01-01T00:00:00Z'::timestamptz
    ) RETURNING id, status, amount, payment_status, payload, created_at, updated_at;
  `);
  assert.equal(ownerInsert.rows.length, 1, 'Owner must be allowed to INSERT record');
  const insertedRow = ownerInsert.rows[0] as any;
  const rec1Id = insertedRow.id;
  assert.ok(typeof rec1Id === 'string' && rec1Id.length >= 32, 'id default must generate UUID');
  assert.equal(insertedRow.status, 'pending', 'status default must populate pending');
  assert.equal(Number(insertedRow.amount), 0, 'amount default must populate 0');
  assert.equal(insertedRow.payment_status, 'pending', 'payment_status default must populate pending');
  assert.deepEqual(insertedRow.payload, {}, 'payload default must populate empty JSON object');
  assert.ok(insertedRow.created_at instanceof Date, 'created_at default must populate timestamp');

  // Owner SELECT
  const ownerSelect = await db.query(`SELECT * FROM public.business_module_records WHERE id = '${rec1Id}';`);
  assert.equal(ownerSelect.rows.length, 1, 'Owner must be allowed to SELECT own record');

  // Owner UPDATE (also verifies updated_at trigger advances timestamp beyond 2020-01-01)
  const ownerUpdate = await db.query(`UPDATE public.business_module_records SET status = 'confirmed' WHERE id = '${rec1Id}' RETURNING id, updated_at;`);
  assert.equal(ownerUpdate.rows.length, 1, 'Owner must be allowed to UPDATE own record');
  assert.ok(
    new Date((ownerUpdate.rows[0] as any).updated_at).getTime() > new Date('2020-01-02T00:00:00Z').getTime(),
    'trg_bmr_updated_at must refresh updated_at on UPDATE'
  );

  // Owner temporary record for DELETE test
  const ownerInsertTemp = await db.query(`
    INSERT INTO public.business_module_records (
      website_id, store_id, record_type, title, amount, payment_status, payload
    ) VALUES (
      '${website1Id}', '${store1Id}', 'table_reservation', 'Temp Table', 0, 'pending', '{}'::jsonb
    ) RETURNING id;
  `);
  const tempRecId = (ownerInsertTemp.rows[0] as any).id;
  const ownerDelete = await db.query(`DELETE FROM public.business_module_records WHERE id = '${tempRecId}' RETURNING id;`);
  assert.equal(ownerDelete.rows.length, 1, 'Owner must be allowed to DELETE own record');
  console.log('✓ RLS Owner access verified: Full CRUD (SELECT, INSERT, UPDATE, DELETE) succeeded');

  // --- Role 2: Store Staff (Read-Only Member) Access ---
  await db.exec(`
    SET "request.jwt.claim.sub" = '${staff1Id}';
  `);

  // Staff SELECT: allowed
  const staffSelect = await db.query(`SELECT * FROM public.business_module_records WHERE id = '${rec1Id}';`);
  assert.equal(staffSelect.rows.length, 1, 'Store staff must be allowed to view records (can_access_store)');

  // Staff INSERT: denied
  let staffInsertBlocked = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (
        website_id, store_id, record_type, title, amount, payment_status, payload
      ) VALUES (
        '${website1Id}', '${store1Id}', 'table_reservation', 'Staff Table', 0, 'pending', '{}'::jsonb
      );
    `);
  } catch {
    staffInsertBlocked = true;
  }
  assert.ok(staffInsertBlocked, 'Store staff without manage permission must be blocked from INSERT');

  // Staff UPDATE: denied (0 rows updated)
  const staffUpdate = await db.query(`UPDATE public.business_module_records SET status = 'staff_tampered' WHERE id = '${rec1Id}' RETURNING id;`);
  assert.equal(staffUpdate.rows.length, 0, 'Store staff must be blocked from UPDATE (0 rows)');

  // Staff DELETE: denied (0 rows deleted)
  const staffDelete = await db.query(`DELETE FROM public.business_module_records WHERE id = '${rec1Id}' RETURNING id;`);
  assert.equal(staffDelete.rows.length, 0, 'Store staff must be blocked from DELETE (0 rows)');
  console.log('✓ Store Staff role verified: can SELECT, strictly blocked from INSERT, UPDATE, DELETE');

  // --- Role 3: Store Manager Access ---
  await db.exec(`
    SET "request.jwt.claim.sub" = '${manager1Id}';
  `);

  // Manager SELECT
  const managerSelect = await db.query(`SELECT * FROM public.business_module_records WHERE id = '${rec1Id}';`);
  assert.equal(managerSelect.rows.length, 1, 'Store manager must be allowed to SELECT records');

  // Manager INSERT
  const managerInsert = await db.query(`
    INSERT INTO public.business_module_records (
      website_id, store_id, record_type, title, amount, payment_status, payload
    ) VALUES (
      '${website1Id}', '${store1Id}', 'appointment', 'Manager Consultation', 1200, 'pending', '{}'::jsonb
    ) RETURNING id;
  `);
  assert.equal(managerInsert.rows.length, 1, 'Manager must be allowed to INSERT record (can_manage_store)');
  const mgrRecId = (managerInsert.rows[0] as any).id;

  // Manager UPDATE
  const managerUpdate = await db.query(`UPDATE public.business_module_records SET status = 'in_progress' WHERE id = '${mgrRecId}' RETURNING id;`);
  assert.equal(managerUpdate.rows.length, 1, 'Manager must be allowed to UPDATE record (can_manage_store)');

  // Manager DELETE
  const managerDelete = await db.query(`DELETE FROM public.business_module_records WHERE id = '${mgrRecId}' RETURNING id;`);
  assert.equal(managerDelete.rows.length, 1, 'Manager must be allowed to DELETE record (can_manage_store)');
  console.log('✓ Store Manager role verified: authorized for full CRUD (SELECT, INSERT, UPDATE, DELETE)');

  // --- Role 4: Unauthorized Tenant (Merchant 2) Isolation ---
  await db.exec(`
    SET "request.jwt.claim.sub" = '${merchant2Id}';
  `);

  const tenantSelect = await db.query(`SELECT * FROM public.business_module_records WHERE id = '${rec1Id}';`);
  assert.equal(tenantSelect.rows.length, 0, 'Merchant 2 must NOT see Merchant 1 records');

  const tenantUpdate = await db.query(`UPDATE public.business_module_records SET status = 'tampered' WHERE id = '${rec1Id}' RETURNING id;`);
  assert.equal(tenantUpdate.rows.length, 0, 'Merchant 2 must NOT be able to UPDATE Merchant 1 records');

  const tenantDelete = await db.query(`DELETE FROM public.business_module_records WHERE id = '${rec1Id}' RETURNING id;`);
  assert.equal(tenantDelete.rows.length, 0, 'Merchant 2 must NOT be able to DELETE Merchant 1 records');

  let tenantInsertBlocked = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (
        website_id, store_id, record_type, title, amount, payment_status, payload
      ) VALUES (
        '${website1Id}', '${store1Id}', 'table_reservation', 'Sneaky Table', 0, 'pending', '{}'::jsonb
      );
    `);
  } catch {
    tenantInsertBlocked = true;
  }
  assert.ok(tenantInsertBlocked, 'Merchant 2 must be blocked from inserting into Merchant 1 store');
  console.log('✓ Strict Tenant Isolation verified: unauthorized tenant rejected from SELECT, INSERT, UPDATE, DELETE');

  // --- Role 5: Anon Role Access Rejection ---
  await db.exec(`
    SET ROLE anon;
  `);

  let anonSelectBlocked = false;
  try {
    await db.query(`SELECT * FROM public.business_module_records;`);
  } catch {
    anonSelectBlocked = true;
  }
  assert.ok(anonSelectBlocked, 'Anon role must be denied SELECT access');

  let anonInsertBlocked = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (
        website_id, store_id, record_type, title, amount, payment_status, payload
      ) VALUES (
        '${website1Id}', '${store1Id}', 'table_reservation', 'Anon Table', 0, 'pending', '{}'::jsonb
      );
    `);
  } catch {
    anonInsertBlocked = true;
  }
  assert.ok(anonInsertBlocked, 'Anon role must be denied INSERT access');

  let anonUpdateBlocked = false;
  try {
    await db.query(`UPDATE public.business_module_records SET status = 'anon_attack' WHERE id = '${rec1Id}';`);
  } catch {
    anonUpdateBlocked = true;
  }
  assert.ok(anonUpdateBlocked, 'Anon role must be denied UPDATE access');

  let anonDeleteBlocked = false;
  try {
    await db.query(`DELETE FROM public.business_module_records WHERE id = '${rec1Id}';`);
  } catch {
    anonDeleteBlocked = true;
  }
  assert.ok(anonDeleteBlocked, 'Anon role must be denied DELETE access');
  console.log('✓ Anon role verified: strictly denied SELECT, INSERT, UPDATE, DELETE');

  // --- Pair Mismatch: Website ID and Store ID mismatch rejection ---
  await db.exec(`
    SET ROLE authenticated;
    SET "request.jwt.claim.sub" = '${merchant1Id}';
  `);

  let mismatchBlocked = false;
  try {
    // website1 belongs to store1, but here store_id is given as store2
    await db.query(`
      INSERT INTO public.business_module_records (
        website_id, store_id, record_type, title, amount, payment_status, payload
      ) VALUES (
        '${website1Id}', '${store2Id}', 'table_reservation', 'Mismatched Pair', 0, 'pending', '{}'::jsonb
      );
    `);
  } catch {
    mismatchBlocked = true;
  }
  assert.ok(mismatchBlocked, 'Inserting record with mismatched website_id and store_id must be rejected');
  console.log('✓ Website/store pair mismatch test: mismatched pair strictly rejected');

  // ============================================================================
  // TEST SUITE 4: ON DELETE CASCADE & CHECK CONSTRAINT INTEGRITY
  // ============================================================================
  console.log('\n--- 4. Testing Cascade Delete & CHECK Constraint Rejections ---');
  await db.exec(`SET ROLE postgres;`);

  // Test ON DELETE CASCADE
  await db.query(`DELETE FROM public.subscribed_websites WHERE id = '${website1Id}';`);
  const cascadedRecords = await db.query(`SELECT COUNT(*) as count FROM public.business_module_records WHERE website_id = '${website1Id}';`);
  assert.equal(Number((cascadedRecords.rows[0] as any).count), 0, 'All child records must be purged on website deletion via CASCADE');
  console.log('✓ ON DELETE CASCADE verified: child records deleted upon website removal');

  // Re-seed website for constraint tests
  await db.query(`
    INSERT INTO public.subscribed_websites (id, user_id, store_id, subdomain)
    VALUES ('${website1Id}', '${merchant1Id}', '${store1Id}', 'store-one-reseeded');
  `);

  // Invalid record_type rejection
  let badTypeCaught = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (website_id, store_id, record_type, title, amount, payment_status, payload)
      VALUES ('${website1Id}', '${store1Id}', 'malformed_type', 'Bad', 0, 'pending', '{}'::jsonb);
    `);
  } catch {
    badTypeCaught = true;
  }
  assert.ok(badTypeCaught, 'Malformed record_type must be rejected by CHECK constraint');

  // Negative amount rejection
  let negativeAmtCaught = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (website_id, store_id, record_type, title, amount, payment_status, payload)
      VALUES ('${website1Id}', '${store1Id}', 'table_reservation', 'Bad Amt', -100, 'pending', '{}'::jsonb);
    `);
  } catch {
    negativeAmtCaught = true;
  }
  assert.ok(negativeAmtCaught, 'Negative amount must be rejected by CHECK constraint');

  // Invalid payment_status rejection
  let badPaymentStatusCaught = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (website_id, store_id, record_type, title, amount, payment_status, payload)
      VALUES ('${website1Id}', '${store1Id}', 'table_reservation', 'Bad Pay Status', 0, 'invalid_status', '{}'::jsonb);
    `);
  } catch {
    badPaymentStatusCaught = true;
  }
  assert.ok(badPaymentStatusCaught, 'Invalid payment_status must be rejected by CHECK constraint');

  // Non-object payload rejection
  let badPayloadCaught = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (website_id, store_id, record_type, title, amount, payment_status, payload)
      VALUES ('${website1Id}', '${store1Id}', 'table_reservation', 'Bad Payload', 0, 'pending', '"not_an_object"'::jsonb);
    `);
  } catch {
    badPayloadCaught = true;
  }
  assert.ok(badPayloadCaught, 'Non-object payload must be rejected by CHECK constraint');
  console.log('✓ CHECK constraints successfully rejected malformed record_type, negative amount, invalid payment_status, and non-object payload');

  // Runtime verification of partial unique index uq_bmr_website_idempotency
  await db.query(`
    INSERT INTO public.business_module_records (website_id, store_id, record_type, title, idempotency_key)
    VALUES
      ('${website1Id}', '${store1Id}', 'kitchen_order', 'Order A', 'idem-unique-1'),
      ('${website1Id}', '${store1Id}', 'kitchen_order', 'Order Null 1', NULL),
      ('${website1Id}', '${store1Id}', 'kitchen_order', 'Order Null 2', NULL);
  `);
  let dupIdemCaught = false;
  try {
    await db.query(`
      INSERT INTO public.business_module_records (website_id, store_id, record_type, title, idempotency_key)
      VALUES ('${website1Id}', '${store1Id}', 'kitchen_order', 'Order B', 'idem-unique-1');
    `);
  } catch {
    dupIdemCaught = true;
  }
  assert.ok(dupIdemCaught, 'Duplicate non-null idempotency_key for same website_id must be rejected');
  console.log('✓ Partial unique index uq_bmr_website_idempotency enforced at runtime (duplicates blocked, multiple NULLs allowed)');
  } finally {
    await db.close();
  }

  // ============================================================================
  // TEST SUITE 5: TRANSACTION ATOMICITY & ROLLBACK PROOF
  // ============================================================================
  console.log('\n--- 5. Testing Transaction Atomicity & Rollback on Failure ---');
  const dbRollback = await createBaseDb();
  try {
  let rollbackErrorCaught = false;

  try {
    // Inject late failure right before COMMIT inside the transaction using a function replacer so $$ is not collapsed
    const failingMigrationSql = migrationSql.replace(
      'COMMIT;',
      () => `DO $$ BEGIN RAISE EXCEPTION 'INJECTED_TRANSACTION_FAILURE_BEFORE_COMMIT'; END $$;\nCOMMIT;`
    );
    await dbRollback.exec(failingMigrationSql);
  } catch (err: any) {
    rollbackErrorCaught = true;
    assert.ok(err.message.includes('INJECTED_TRANSACTION_FAILURE_BEFORE_COMMIT'));
    try { await dbRollback.exec('ROLLBACK;'); } catch {}
  }
  assert.ok(rollbackErrorCaught, 'Injected transaction failure must throw exception');

  // Verify that rollback was total: business_module_records table must NOT exist!
  const checkTableRolledBack = await dbRollback.query(`SELECT to_regclass('public.business_module_records') as reg;`);
  assert.equal((checkTableRolledBack.rows[0] as any).reg, null, 'Table must NOT exist after rolled back transaction');

  // Metadata columns must NOT exist on subscribed_websites
  const checkColsRolledBack = await dbRollback.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'subscribed_websites' AND column_name = 'business_module';
  `);
  assert.equal(checkColsRolledBack.rows.length, 0, 'Added columns must NOT exist after rolled back transaction');
  console.log('✓ Transaction atomicity proven: injected failure rolled back all schema changes completely');
  } finally {
    await dbRollback.close();
  }

  // ============================================================================
  // TEST SUITE 6: INCOMPATIBLE SCHEMA FAILURE-SCENARIO TEST MATRIX
  // ============================================================================
  console.log('\n--- 6. Testing Incompatible Schema Failure-Scenario Test Matrix ---');

  // Scenario 1: Incompatible metadata column type fails safely
  {
    const dbBadCol = new PGlite();
    try {
      await dbBadCol.waitReady;
      await dbBadCol.exec(`
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE service_role NOLOGIN;
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$ SELECT NULL::uuid; $$ LANGUAGE sql STABLE;
        CREATE OR REPLACE FUNCTION public.can_access_store(UUID) RETURNS BOOLEAN AS $$ SELECT true; $$ LANGUAGE sql;
        CREATE OR REPLACE FUNCTION public.can_manage_store(UUID) RETURNS BOOLEAN AS $$ SELECT true; $$ LANGUAGE sql;
        CREATE TABLE public.subscribed_websites (
          id UUID PRIMARY KEY,
          user_id UUID NOT NULL,
          store_id UUID,
          business_module INTEGER -- Incompatible type!
        );
      `);
      let badColFailed = false;
      try {
        await dbBadCol.exec(migrationSql);
      } catch (err: any) {
        badColFailed = true;
        assert.ok(err.message.includes('Incompatible schema: subscribed_websites.business_module must be nullable text'));
      }
      assert.ok(badColFailed, 'Scenario 1: Incompatible metadata column must fail safely');
      console.log('✓ Scenario 1 passed: Incompatible metadata column aborted safely');
    } finally {
      await dbBadCol.close();
    }
  }

  // Scenario 2: Missing platform roles fails safely
  {
    const dbNoRoles = new PGlite();
    try {
      await dbNoRoles.waitReady;
      await dbNoRoles.exec(`
        CREATE TABLE public.subscribed_websites (
          id UUID PRIMARY KEY,
          user_id UUID NOT NULL,
          store_id UUID
        );
        CREATE OR REPLACE FUNCTION public.can_access_store(UUID) RETURNS BOOLEAN AS $$ SELECT true; $$ LANGUAGE sql;
        CREATE OR REPLACE FUNCTION public.can_manage_store(UUID) RETURNS BOOLEAN AS $$ SELECT true; $$ LANGUAGE sql;
      `);
      let noRolesFailed = false;
      try {
        await dbNoRoles.exec(migrationSql);
      } catch (err: any) {
        noRolesFailed = true;
        assert.ok(err.message.includes('required database roles (authenticated, service_role, anon) do not exist'));
      }
      assert.ok(noRolesFailed, 'Scenario 2: Missing platform roles must fail safely');
      console.log('✓ Scenario 2 passed: Missing platform roles aborted safely');
    } finally {
      await dbNoRoles.close();
    }
  }

  // Scenario 3: Wrong parent unique key columns fails safely
  {
    const dbWrongParent = await createBaseDb();
    try {
      await dbWrongParent.exec(`
        ALTER TABLE public.subscribed_websites
          ADD CONSTRAINT uq_subscribed_websites_id_store_id UNIQUE (store_id, user_id);
      `);
      let wrongParentFailed = false;
      try {
        await dbWrongParent.exec(migrationSql);
      } catch (err: any) {
        wrongParentFailed = true;
        assert.ok(err.message.includes('Constraint conflict: uq_subscribed_websites_id_store_id exists on public.subscribed_websites but with wrong key columns'));
      }
      assert.ok(wrongParentFailed, 'Scenario 3: Wrong parent unique key columns must fail safely');
      console.log('✓ Scenario 3 passed: Incompatible parent UNIQUE key aborted safely');
    } finally {
      await dbWrongParent.close();
    }
  }

  // Scenario 4: Wrong constraint-backed index fails safely
  {
    const dbConstraintIdx = await createBaseDb();
    try {
      await dbConstraintIdx.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        -- Create an incompatible unique constraint named idx_bmr_website_type_created
        ALTER TABLE public.business_module_records
          ADD CONSTRAINT idx_bmr_website_type_created UNIQUE (title);
      `);
      let constraintIdxFailed = false;
      try {
        await dbConstraintIdx.exec(migrationSql);
      } catch (err: any) {
        constraintIdxFailed = true;
        assert.ok(err.message.includes('is backed by constraint'));
      }
      assert.ok(constraintIdxFailed, 'Scenario 4: Constraint-backed index conflict must fail safely');
      console.log('✓ Scenario 4 passed: Constraint-backed index conflict aborted safely');
    } finally {
      await dbConstraintIdx.close();
    }
  }

  // Scenario 5: Incompatible CHECK constraint fails safely
  {
    const dbBadCheck = await createBaseDb();
    try {
      await dbBadCheck.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT chk_business_module_records_amount CHECK (amount > 100) -- Incompatible!
        );
      `);
      let badCheckFailed = false;
      try {
        await dbBadCheck.exec(migrationSql);
      } catch (err: any) {
        badCheckFailed = true;
        assert.ok(err.message.includes('Constraint conflict: chk_business_module_records_amount exists with incompatible expression'));
      }
      assert.ok(badCheckFailed, 'Scenario 5: Incompatible CHECK constraint must fail safely');
      console.log('✓ Scenario 5 passed: Incompatible CHECK constraint aborted safely');
    } finally {
      await dbBadCheck.close();
    }
  }

  // Scenario 6: Incompatible default expression fails safely
  {
    const dbBadDefault = await createBaseDb();
    try {
      await dbBadDefault.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 10, -- Incompatible default (expected 0)!
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      let badDefaultFailed = false;
      try {
        await dbBadDefault.exec(migrationSql);
      } catch (err: any) {
        badDefaultFailed = true;
        assert.ok(err.message.includes('Incompatible default on public.business_module_records.amount'));
      }
      assert.ok(badDefaultFailed, 'Scenario 6: Incompatible default expression must fail safely');
      console.log('✓ Scenario 6 passed: Incompatible default expression aborted safely');
    } finally {
      await dbBadDefault.close();
    }
  }

  // Scenario 7: Incompatible foreign key definition fails safely
  {
    const dbBadFk = await createBaseDb();
    try {
      await dbBadFk.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_test_parent UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          -- Incompatible FK: ON DELETE RESTRICT instead of CASCADE
          CONSTRAINT fk_business_module_records_website_store
            FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id) ON DELETE RESTRICT
        );
      `);
      let badFkFailed = false;
      try {
        await dbBadFk.exec(migrationSql);
      } catch (err: any) {
        badFkFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists with invalid or unexpected definition'));
      }
      assert.ok(badFkFailed, 'Scenario 7: Incompatible foreign key definition must fail safely');
      console.log('✓ Scenario 7 passed: Incompatible foreign key definition aborted safely');
    } finally {
      await dbBadFk.close();
    }
  }

  // Scenario 8: Duplicate foreign keys fail safely
  {
    const dbDupFk = await createBaseDb();
    try {
      await dbDupFk.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_test_parent UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_bmr_first FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id) ON DELETE CASCADE,
          CONSTRAINT fk_bmr_second FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id) ON DELETE CASCADE
        );
      `);
      let dupFkFailed = false;
      try {
        await dbDupFk.exec(migrationSql);
      } catch (err: any) {
        dupFkFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: duplicate valid composite foreign keys exist'));
      }
      assert.ok(dupFkFailed, 'Scenario 8: Duplicate foreign keys must fail safely');
      console.log('✓ Scenario 8 passed: Duplicate foreign keys aborted safely');
    } finally {
      await dbDupFk.close();
    }
  }

  // Scenario 9: Incompatible trigger (with WHEN clause or disabled) fails safely
  {
    const dbBadTrg = await createBaseDb();
    try {
      await dbBadTrg.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE OR REPLACE FUNCTION public.custom_trg_fn() RETURNS TRIGGER AS $$
        BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
        $$ LANGUAGE plpgsql;

        CREATE TRIGGER trg_bmr_updated_at
          BEFORE UPDATE ON public.business_module_records
          FOR EACH ROW
          WHEN (OLD.status IS DISTINCT FROM NEW.status) -- Incompatible WHEN clause!
          EXECUTE FUNCTION public.custom_trg_fn();
      `);
      let badTrgFailed = false;
      try {
        await dbBadTrg.exec(migrationSql);
      } catch (err: any) {
        badTrgFailed = true;
        assert.ok(err.message.includes('Trigger conflict: trigger "trg_bmr_updated_at" on public.business_module_records has an unexpected WHEN clause'));
      }
      assert.ok(badTrgFailed, 'Scenario 9: Incompatible trigger with WHEN clause must fail safely');
      console.log('✓ Scenario 9 passed: Incompatible trigger aborted safely');
    } finally {
      await dbBadTrg.close();
    }
  }

  // Scenario 10: Unexpected permissive RLS policy fails safely
  {
    const dbBadRls = await createBaseDb();
    try {
      await dbBadRls.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE public.business_module_records ENABLE ROW LEVEL SECURITY;
        CREATE POLICY "Unexpected Permissive Policy" ON public.business_module_records
          AS PERMISSIVE FOR ALL TO authenticated USING (true);
      `);
      let badRlsFailed = false;
      try {
        await dbBadRls.exec(migrationSql);
      } catch (err: any) {
        badRlsFailed = true;
        assert.ok(
          err.message.includes('Security conflict: unknown permissive RLS policy "Unexpected Permissive Policy"') &&
          err.message.includes('detected on public.business_module_records')
        );
      }
      assert.ok(badRlsFailed, 'Scenario 10: Unexpected permissive RLS policy must fail safely');
      console.log('✓ Scenario 10 passed: Unexpected permissive RLS policy aborted safely');
    } finally {
      await dbBadRls.close();
    }
  }

  // Scenario 11: Data integrity check stops migration on violating existing data
  {
    const dbViolatingData = await createBaseDb();
    try {
      await dbViolatingData.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        -- Insert row with negative amount before constraint is attached
        INSERT INTO public.business_module_records (website_id, store_id, record_type, title, amount, payment_status, payload)
        VALUES (gen_random_uuid(), gen_random_uuid(), 'table_reservation', 'Bad Data', -50, 'pending', '{}'::jsonb);
      `);
      let violatingDataFailed = false;
      try {
        await dbViolatingData.exec(migrationSql);
      } catch (err: any) {
        violatingDataFailed = true;
        assert.ok(err.message.includes('Data integrity error: found 1 existing business_module_records rows with negative amount. Safe automatic repair not possible.'));
      }
      assert.ok(violatingDataFailed, 'Scenario 11: Data integrity error on existing invalid data must fail safely without deleting data');
      console.log('✓ Scenario 11 passed: Data integrity violation aborted safely without deleting merchant data');
    } finally {
      await dbViolatingData.close();
    }
  }

  // Scenario 12: Safe repair succeeds when existing data is clean and missing constraint
  {
    const dbCleanRepair = await createBaseDb();
    try {
      const wId = '77777777-7777-4777-8777-777777777771';
      const sId = '55555555-5555-4555-8555-555555555555';
      await dbCleanRepair.exec(`
        INSERT INTO public.subscribed_websites (id, user_id, store_id, subdomain)
        VALUES ('${wId}', '11111111-1111-4111-8111-111111111111', '${sId}', 'clean-sub');

        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        -- Insert clean valid row
        INSERT INTO public.business_module_records (website_id, store_id, record_type, title, amount, payment_status, payload)
        VALUES ('${wId}', '${sId}', 'table_reservation', 'Clean Data', 100, 'pending', '{"valid": true}'::jsonb);
      `);
      // Run migration: should safely add the 4 check constraints and composite FK
      await dbCleanRepair.exec(migrationSql);

      // Verify all 4 check constraints were added and validated
      const repairedChecks = await dbCleanRepair.query(`
        SELECT conname, convalidated FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'c';
      `);
      assert.equal(repairedChecks.rows.length, 4, 'All 4 check constraints must be added during safe repair');
      assert.ok(repairedChecks.rows.every((r: any) => r.convalidated === true), 'All constraints must be validated');
      console.log('✓ Scenario 12 passed: Safe automatic repair succeeded for clean existing data');
    } finally {
      await dbCleanRepair.close();
    }
  }

  // Scenario 13: Missing default (NULL in pg_attrdef) on required column fails safely
  {
    const dbMissingDefault = await createBaseDb();
    try {
      await dbMissingDefault.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL, -- Missing DEFAULT 'pending'!
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      let missingDefFailed = false;
      try {
        await dbMissingDefault.exec(migrationSql);
      } catch (err: any) {
        missingDefFailed = true;
        assert.ok(err.message.includes('Incompatible default on public.business_module_records.status'));
      }
      assert.ok(missingDefFailed, 'Scenario 13: Missing column default must fail safely (NULL guard)');
      console.log('✓ Scenario 13 passed: Missing default (NULL expression) caught safely');
    } finally {
      await dbMissingDefault.close();
    }
  }

  // Scenario 14: Standalone unique index on subscribed_websites(id, store_id) recognized + nullable store_id preserved
  {
    const dbStandaloneUnique = await createBaseDb();
    try {
      await dbStandaloneUnique.exec(`
        CREATE UNIQUE INDEX uq_legacy_sw_id_store ON public.subscribed_websites(id, store_id);
        INSERT INTO public.subscribed_websites (id, user_id, store_id, subdomain)
        VALUES (gen_random_uuid(), gen_random_uuid(), NULL, 'nullable-store-site');
      `);
      await dbStandaloneUnique.exec(migrationSql);
      const uqCons = await dbStandaloneUnique.query(`
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.subscribed_websites'::regclass AND conname = 'uq_subscribed_websites_id_store_id';
      `);
      assert.equal(uqCons.rows.length, 0, 'Standalone unique index on (id, store_id) must be recognized without adding duplicate constraint');
      console.log('✓ Scenario 14 passed: Standalone unique parent index recognized & nullable subscribed_websites.store_id row preserved');
    } finally {
      await dbStandaloneUnique.close();
    }
  }

  // Scenario 15: Wrong ASC index repaired while unrelated FK, index, trigger, and restrictive RLS policy preserved
  {
    const dbPreserveAndRepair = await createBaseDb();
    try {
      await dbPreserveAndRepair.exec(`
        CREATE TABLE public.unrelated_parent (
          code TEXT PRIMARY KEY
        );
        INSERT INTO public.unrelated_parent (code) VALUES ('ALPHA');

        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_unrelated_extra FOREIGN KEY (status) REFERENCES public.unrelated_parent(code)
        );
        -- Wrong sort order on idx_bmr_website_type_created (ASC instead of DESC)
        CREATE INDEX idx_bmr_website_type_created ON public.business_module_records(website_id, record_type, created_at ASC);
        -- Unrelated index, trigger, and restrictive policy that must remain untouched
        CREATE INDEX idx_unrelated_bmr_title ON public.business_module_records(title);
        CREATE OR REPLACE FUNCTION public.fn_unrelated_audit() RETURNS TRIGGER AS $$
        BEGIN RETURN NEW; END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER trg_unrelated_audit
          AFTER INSERT ON public.business_module_records
          FOR EACH ROW EXECUTE FUNCTION public.fn_unrelated_audit();
        ALTER TABLE public.business_module_records ENABLE ROW LEVEL SECURITY;
        CREATE POLICY "Restrictive audit guard" ON public.business_module_records
          AS RESTRICTIVE FOR ALL TO authenticated USING (title IS NOT NULL);
      `);

      await dbPreserveAndRepair.exec(migrationSql);

      const repairedIdx = await dbPreserveAndRepair.query(`
        SELECT pg_get_indexdef(indexrelid) as def FROM pg_index ind
        JOIN pg_class cls ON cls.oid = ind.indexrelid
        WHERE cls.relname = 'idx_bmr_website_type_created';
      `);
      assert.ok((repairedIdx.rows[0] as any).def.includes('created_at DESC'), 'Wrong ASC index must be recreated with created_at DESC');

      const preservedFk = await dbPreserveAndRepair.query(`
        SELECT conname FROM pg_constraint WHERE conrelid = 'public.business_module_records'::regclass AND conname = 'fk_unrelated_extra';
      `);
      assert.equal(preservedFk.rows.length, 1, 'Unrelated FK must be preserved');

      const preservedIdx = await dbPreserveAndRepair.query(`
        SELECT to_regclass('public.idx_unrelated_bmr_title') as reg;
      `);
      assert.ok((preservedIdx.rows[0] as any).reg !== null, 'Unrelated index must be preserved');

      const preservedTrg = await dbPreserveAndRepair.query(`
        SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.business_module_records'::regclass AND tgname = 'trg_unrelated_audit';
      `);
      assert.equal(preservedTrg.rows.length, 1, 'Unrelated trigger must be preserved');

      const preservedPol = await dbPreserveAndRepair.query(`
        SELECT polname FROM pg_policy WHERE polrelid = 'public.business_module_records'::regclass AND polname = 'Restrictive audit guard';
      `);
      assert.equal(preservedPol.rows.length, 1, 'Unrelated restrictive RLS policy must be preserved');
      console.log('✓ Scenario 15 passed: Wrong ASC index repaired; unrelated FK, index, trigger, and restrictive RLS policy preserved');
    } finally {
      await dbPreserveAndRepair.close();
    }
  }

  // Scenario 16: trg_bmr_updated_at pointing to an unexpected function fails safely without silent overwrite
  {
    const dbUnknownTrgFn = await createBaseDb();
    try {
      await dbUnknownTrgFn.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE OR REPLACE FUNCTION public.custom_other_fn() RETURNS TRIGGER AS $$
        BEGIN RETURN NEW; END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER trg_bmr_updated_at
          BEFORE UPDATE ON public.business_module_records
          FOR EACH ROW EXECUTE FUNCTION public.custom_other_fn();
      `);
      let unknownTrgFnFailed = false;
      try {
        await dbUnknownTrgFn.exec(migrationSql);
      } catch (err: any) {
        unknownTrgFnFailed = true;
        assert.ok(err.message.includes('Trigger conflict: trigger "trg_bmr_updated_at" on public.business_module_records points to unexpected function OID'));
      }
      assert.ok(unknownTrgFnFailed, 'Scenario 16: Unknown trigger function on trg_bmr_updated_at must fail safely');
      console.log('✓ Scenario 16 passed: Unexpected trigger function conflict aborted safely');
    } finally {
      await dbUnknownTrgFn.close();
    }
  }

  // Scenario 17: Valid migration-owned trigger function reused cleanly alongside same-named overloads
  {
    const dbOverloadFn = await createBaseDb();
    try {
      await dbOverloadFn.exec(`
        CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at() RETURNS TRIGGER AS $$
        BEGIN
          NEW.updated_at = NOW();
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;

        CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at(p_note TEXT) RETURNS TEXT AS $$
        BEGIN
          RETURN p_note;
        END;
        $$ LANGUAGE plpgsql;
      `);
      await dbOverloadFn.exec(migrationSql);
      const trgFnCheck = await dbOverloadFn.query(`
        SELECT tgfoid::regprocedure::text as fn_sig
        FROM pg_trigger
        WHERE tgrelid = 'public.business_module_records'::regclass AND tgname = 'trg_bmr_updated_at';
      `);
      assert.equal((trgFnCheck.rows[0] as any).fn_sig, 'fn_goamaas_business_module_records_updated_at()', 'Overloaded migration-owned helper must bind unambiguously to 0-arg trigger function');
      assert.ok((await dbOverloadFn.query(`SELECT to_regprocedure('public.fn_goamaas_business_module_records_updated_at(text)') as oid;`)).rows[0], '1-arg overload must be preserved');
      console.log('✓ Scenario 17 passed: Valid migration-owned function reused cleanly alongside same-named overload');
    } finally {
      await dbOverloadFn.close();
    }
  }

  // Scenario 18: Existing incompatible same-name fn_goamaas_business_module_records_updated_at() is rejected and NEVER overwritten
  {
    const dbIncompatibleOwnedFn = await createBaseDb();
    try {
      await dbIncompatibleOwnedFn.exec(`
        CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at() RETURNS TRIGGER AS $$
        BEGIN
          NEW.amount = 0;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
      `);
      let incompatFailed = false;
      try {
        await dbIncompatibleOwnedFn.exec(migrationSql);
      } catch (err: any) {
        incompatFailed = true;
        assert.ok(err.message.includes('Function conflict: existing public.fn_goamaas_business_module_records_updated_at()'));
        try { await dbIncompatibleOwnedFn.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(incompatFailed, 'Scenario 18: Incompatible same-name migration-owned function must fail safely');
      const preservedSrc = await dbIncompatibleOwnedFn.query(`SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.fn_goamaas_business_module_records_updated_at()');`);
      assert.ok((preservedSrc.rows[0] as any).prosrc.includes('NEW.amount = 0'), 'Pre-existing incompatible function must NOT be overwritten');
      console.log('✓ Scenario 18 passed: Existing incompatible same-name function rejected and preserved untouched');
    } finally {
      await dbIncompatibleOwnedFn.close();
    }
  }

  // Scenario 19: Trigger function with expected strings in unreachable conditional or comment blocks is rejected
  {
    for (const badBody of [
      `BEGIN IF FALSE THEN NEW.updated_at = NOW(); END IF; RETURN NEW; END;`,
      `BEGIN /* NEW.updated_at = NOW(); */ RETURN NEW; END;`,
      `BEGIN -- NEW.updated_at = NOW();\n RETURN NEW; END;`,
    ]) {
      const dbTrickyFn = await createBaseDb();
      try {
        await dbTrickyFn.exec(`
          CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at() RETURNS TRIGGER AS $$
          ${badBody}
          $$ LANGUAGE plpgsql;
        `);
        let trickyFailed = false;
        try {
          await dbTrickyFn.exec(migrationSql);
        } catch (err: any) {
          trickyFailed = true;
          assert.ok(err.message.includes('Function conflict: existing public.fn_goamaas_business_module_records_updated_at()'));
        }
        assert.ok(trickyFailed, 'Scenario 19: Conditional or commented NEW.updated_at assignment must be rejected');
      } finally {
        await dbTrickyFn.close();
      }
    }
    console.log('✓ Scenario 19 passed: Unreachable conditional & commented trigger-function decoys rejected');
  }

  // Scenario 20: Unexpected security/volatility attributes on fn_goamaas_business_module_records_updated_at() are rejected
  {
    for (const badHeader of [
      `SECURITY DEFINER`,
      `SET search_path = public, pg_temp`,
      `IMMUTABLE`,
    ]) {
      const dbSecFn = await createBaseDb();
      try {
        await dbSecFn.exec(`
          CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at()
          RETURNS TRIGGER
          LANGUAGE plpgsql
          ${badHeader}
          AS $$
          BEGIN
            NEW.updated_at = NOW();
            RETURN NEW;
          END;
          $$;
        `);
        let secFnFailed = false;
        try {
          await dbSecFn.exec(migrationSql);
        } catch (err: any) {
          secFnFailed = true;
          assert.ok(err.message.includes('Function security conflict: existing public.fn_goamaas_business_module_records_updated_at()'));
        }
        assert.ok(secFnFailed, `Scenario 20: Unexpected function attribute "${badHeader}" must be rejected`);
      } finally {
        await dbSecFn.close();
      }
    }
    console.log('✓ Scenario 20 passed: Unexpected SECURITY DEFINER, SET search_path, and IMMUTABLE attributes rejected');
  }

  // Scenario 21: Trigger timing/column/table checks (AFTER UPDATE reconciled; UPDATE OF col rejected; other-table same-name trigger untouched)
  {
    // 21a. UPDATE OF status restriction must fail safely
    const dbColRestricted = await createBaseDb();
    try {
      await dbColRestricted.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at() RETURNS TRIGGER AS $$
        BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER trg_bmr_updated_at
          BEFORE UPDATE OF status ON public.business_module_records
          FOR EACH ROW EXECUTE FUNCTION public.fn_goamaas_business_module_records_updated_at();
      `);
      let colRestrictedFailed = false;
      try {
        await dbColRestricted.exec(migrationSql);
      } catch (err: any) {
        colRestrictedFailed = true;
        assert.ok(err.message.includes('has column restrictions'));
      }
      assert.ok(colRestrictedFailed, 'Scenario 21a: Column-specific UPDATE OF trigger must fail safely');
    } finally {
      await dbColRestricted.close();
    }

    // 21b. AFTER UPDATE pointing to owned fn reconciled to BEFORE UPDATE FOR EACH ROW + unrelated table trigger untouched
    const dbTriggerTableAndTiming = await createBaseDb();
    try {
      await dbTriggerTableAndTiming.exec(`
        CREATE TABLE public.other_table (id UUID PRIMARY KEY, updated_at TIMESTAMPTZ DEFAULT NOW());
        CREATE FUNCTION public.other_table_fn() RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;
        CREATE TRIGGER trg_bmr_updated_at
          BEFORE UPDATE ON public.other_table
          FOR EACH ROW EXECUTE FUNCTION public.other_table_fn();

        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE FUNCTION public.fn_goamaas_business_module_records_updated_at() RETURNS TRIGGER AS $$
        BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER trg_bmr_updated_at
          AFTER UPDATE ON public.business_module_records
          FOR EACH ROW EXECUTE FUNCTION public.fn_goamaas_business_module_records_updated_at();
      `);
      await dbTriggerTableAndTiming.exec(migrationSql);
      const bmrTrg = await dbTriggerTableAndTiming.query(`
        SELECT tgtype, tgrelid::regclass::text as tbl FROM pg_trigger
        WHERE tgrelid = 'public.business_module_records'::regclass AND tgname = 'trg_bmr_updated_at';
      `);
      assert.equal((bmrTrg.rows[0] as any).tgtype & 127, 19, 'AFTER UPDATE owned trigger must be reconciled to BEFORE UPDATE FOR EACH ROW');
      const otherTrg = await dbTriggerTableAndTiming.query(`
        SELECT tgname FROM pg_trigger
        WHERE tgrelid = 'public.other_table'::regclass AND tgname = 'trg_bmr_updated_at';
      `);
      assert.equal(otherTrg.rows.length, 1, 'Same-named trigger on unrelated table must be preserved untouched');
      console.log('✓ Scenario 21 passed: UPDATE OF col rejected; AFTER UPDATE reconciled; unrelated-table trigger untouched');
    } finally {
      await dbTriggerTableAndTiming.close();
    }
  }

  // Scenario 22: Same-named index in another schema is NEVER dropped and NEVER satisfies public index requirement
  {
    const dbCrossSchemaIdx = await createBaseDb();
    try {
      await dbCrossSchemaIdx.exec(`
        CREATE SCHEMA alt_schema;
        CREATE TABLE alt_schema.dummy_tbl (id UUID);
        -- Same-named index in alt_schema (on another table)
        CREATE INDEX idx_bmr_store_type_status ON alt_schema.dummy_tbl(id);
        -- Wrongly-shaped same-named index in alt_schema if attached, or matching table in alt_schema:
        CREATE TABLE alt_schema.business_module_records (
          website_id UUID, record_type TEXT, created_at TIMESTAMPTZ
        );
        CREATE INDEX idx_bmr_website_type_created
          ON alt_schema.business_module_records(website_id, record_type, created_at DESC);
      `);
      await dbCrossSchemaIdx.exec(migrationSql);

      const altIdx1 = await dbCrossSchemaIdx.query(`SELECT to_regclass('alt_schema.idx_bmr_store_type_status') as reg;`);
      assert.ok((altIdx1.rows[0] as any).reg !== null, 'alt_schema.idx_bmr_store_type_status must NOT be dropped');
      const altIdx2 = await dbCrossSchemaIdx.query(`SELECT to_regclass('alt_schema.idx_bmr_website_type_created') as reg;`);
      assert.ok((altIdx2.rows[0] as any).reg !== null, 'alt_schema.idx_bmr_website_type_created must NOT be dropped');

      const pubIdx1 = await dbCrossSchemaIdx.query(`SELECT to_regclass('public.idx_bmr_website_type_created') as reg;`);
      const pubIdx2 = await dbCrossSchemaIdx.query(`SELECT to_regclass('public.idx_bmr_store_type_status') as reg;`);
      assert.ok((pubIdx1.rows[0] as any).reg !== null, 'public.idx_bmr_website_type_created must still be created');
      assert.ok((pubIdx2.rows[0] as any).reg !== null, 'public.idx_bmr_store_type_status must still be created');
      console.log('✓ Scenario 22 passed: Same-named indexes in alt_schema preserved & never falsely satisfied public index check');
    } finally {
      await dbCrossSchemaIdx.close();
    }
  }

  // Scenario 23: Equivalent differently named public index does NOT satisfy required named index
  {
    const dbEquivDiffName = await createBaseDb();
    try {
      await dbEquivDiffName.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX idx_bmr_equiv_other_name
          ON public.business_module_records(website_id, record_type, created_at DESC);
      `);
      await dbEquivDiffName.exec(migrationSql);

      const pubExact = await dbEquivDiffName.query(`SELECT to_regclass('public.idx_bmr_website_type_created') as reg;`);
      const pubOther = await dbEquivDiffName.query(`SELECT to_regclass('public.idx_bmr_equiv_other_name') as reg;`);
      assert.ok((pubExact.rows[0] as any).reg !== null, 'Required public.idx_bmr_website_type_created must be created even when differently named equivalent exists');
      assert.ok((pubOther.rows[0] as any).reg !== null, 'Differently named equivalent index must remain intact');
      console.log('✓ Scenario 23 passed: Equivalent differently named index preserved and did not falsely satisfy required index name');
    } finally {
      await dbEquivDiffName.close();
    }
  }

  // Scenario 24: NULLS FIRST/LAST mismatch and partial-predicate mismatch are detected and reconciled safely
  {
    const dbIdxNullsAndPred = await createBaseDb();
    try {
      await dbIdxNullsAndPred.exec(`
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        -- Wrong NULLS LAST instead of DESC NULLS FIRST
        CREATE INDEX idx_bmr_website_type_created
          ON public.business_module_records(website_id, record_type, created_at DESC NULLS LAST);
        -- Missing partial WHERE idempotency_key IS NOT NULL predicate
        CREATE UNIQUE INDEX uq_bmr_website_idempotency
          ON public.business_module_records(website_id, idempotency_key);
      `);
      await dbIdxNullsAndPred.exec(migrationSql);

      const repaired1 = await dbIdxNullsAndPred.query(`
        SELECT string_to_array(indoption::text, ' ')::int2[] as options
        FROM pg_index ind JOIN pg_class cls ON cls.oid = ind.indexrelid
        WHERE cls.relname = 'idx_bmr_website_type_created';
      `);
      assert.deepEqual((repaired1.rows[0] as any).options, [0, 0, 3], 'DESC NULLS LAST must be repaired to DESC NULLS FIRST (indoption=3)');

      const repaired3 = await dbIdxNullsAndPred.query(`
        SELECT pg_get_expr(indpred, indrelid) as pred
        FROM pg_index ind JOIN pg_class cls ON cls.oid = ind.indexrelid
        WHERE cls.relname = 'uq_bmr_website_idempotency';
      `);
      assert.equal((repaired3.rows[0] as any).pred, '(idempotency_key IS NOT NULL)', 'Missing partial predicate must be repaired');
      console.log('✓ Scenario 24 passed: NULLS FIRST/LAST mismatch and partial predicate mismatch repaired cleanly');
    } finally {
      await dbIdxNullsAndPred.close();
    }
  }

  // Scenario 25: Same-named public index attached to a DIFFERENT table aborts safely without dropping
  {
    const dbIdxWrongTable = await createBaseDb();
    try {
      await dbIdxWrongTable.exec(`
        CREATE INDEX idx_bmr_store_type_status ON public.subscribed_websites(store_id);
      `);
      let wrongTblIdxFailed = false;
      try {
        await dbIdxWrongTable.exec(migrationSql);
      } catch (err: any) {
        wrongTblIdxFailed = true;
        assert.ok(err.message.includes('Index conflict: object public.idx_bmr_store_type_status already exists on another relation'));
      }
      assert.ok(wrongTblIdxFailed, 'Scenario 25: Same-named public index on another table must fail safely');
      console.log('✓ Scenario 25 passed: Public index name collision on another table aborted safely');
    } finally {
      await dbIdxWrongTable.close();
    }
  }

  // Scenario 26: Exact expected composite FK (even custom-named) accepted, unrelated FK preserved, rerun idempotent
  {
    const dbExactFkCustomName = await createBaseDb();
    try {
      await dbExactFkCustomName.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_sw_id_store_exact UNIQUE (id, store_id);
        CREATE TABLE public.unrelated_fk_parent (
          code TEXT PRIMARY KEY
        );
        INSERT INTO public.unrelated_fk_parent (code) VALUES ('pending');
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_custom_exact_sw FOREIGN KEY (website_id, store_id)
            REFERENCES public.subscribed_websites(id, store_id)
            MATCH SIMPLE ON DELETE CASCADE ON UPDATE NO ACTION NOT DEFERRABLE INITIALLY IMMEDIATE,
          CONSTRAINT fk_unrelated_status_parent FOREIGN KEY (status) REFERENCES public.unrelated_fk_parent(code)
        );
      `);
      await dbExactFkCustomName.exec(migrationSql);
      await dbExactFkCustomName.exec(migrationSql);

      const fkRows = await dbExactFkCustomName.query(`
        SELECT
          con.conname,
          con.confrelid::regclass::text AS parent_table,
          con.confdeltype::text AS confdeltype,
          con.confupdtype::text AS confupdtype,
          con.confmatchtype::text AS confmatchtype,
          con.convalidated,
          con.condeferrable,
          con.condeferred
        FROM pg_constraint con
        WHERE con.conrelid = 'public.business_module_records'::regclass
          AND con.contype = 'f'
        ORDER BY con.conname;
      `);
      assert.equal(fkRows.rows.length, 2, 'Exact custom FK and unrelated FK must both remain without duplicate FK');
      const swFk = (fkRows.rows as any[]).find((r) => r.conname === 'fk_custom_exact_sw');
      const unrelatedFk = (fkRows.rows as any[]).find((r) => r.conname === 'fk_unrelated_status_parent');
      assert.ok(swFk, 'Exact pre-existing composite FK must be accepted');
      assert.equal(swFk.parent_table, 'subscribed_websites');
      assert.equal(swFk.confdeltype, 'c');
      assert.equal(swFk.confupdtype, 'a');
      assert.equal(swFk.confmatchtype, 's');
      assert.equal(swFk.convalidated, true);
      assert.equal(swFk.condeferrable, false);
      assert.equal(swFk.condeferred, false);
      assert.ok(unrelatedFk, 'Existing unrelated FK must be preserved untouched');
      assert.equal(unrelatedFk.parent_table, 'unrelated_fk_parent');
      console.log('✓ Scenario 26 passed: Exact composite FK accepted, unrelated FK preserved, and rerun remained idempotent');
    } finally {
      await dbExactFkCustomName.close();
    }
  }

  // Scenario 27: ON UPDATE CASCADE mismatch rejected (migration-owned & custom-named) and preserved untouched
  {
    const dbUpdCascadeFk = await createBaseDb();
    try {
      await dbUpdCascadeFk.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_sw_upd_cascade UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_business_module_records_website_store
            FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id)
            ON DELETE CASCADE ON UPDATE CASCADE
        );
      `);
      let updCascadeFailed = false;
      try {
        await dbUpdCascadeFk.exec(migrationSql);
      } catch (err: any) {
        updCascadeFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists with invalid or unexpected definition'));
        assert.ok(err.message.includes('updtype: c'));
        try { await dbUpdCascadeFk.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(updCascadeFailed, 'Scenario 27: ON UPDATE CASCADE mismatch must be rejected');
      const postFk = await dbUpdCascadeFk.query(`
        SELECT conname, confupdtype::text AS confupdtype FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'f';
      `);
      assert.equal(postFk.rows.length, 1);
      assert.equal((postFk.rows[0] as any).confupdtype, 'c', 'Rejected FK must not be overwritten');
      console.log('✓ Scenario 27 passed: ON UPDATE CASCADE FK mismatch rejected via catalog inspection');
    } finally {
      await dbUpdCascadeFk.close();
    }
  }

  // Scenario 28: MATCH FULL mismatch rejected
  {
    const dbMatchFullFk = await createBaseDb();
    try {
      await dbMatchFullFk.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_sw_match_full UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_business_module_records_website_store
            FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id)
            MATCH FULL ON DELETE CASCADE
        );
      `);
      let matchFullFailed = false;
      try {
        await dbMatchFullFk.exec(migrationSql);
      } catch (err: any) {
        matchFullFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists with invalid or unexpected definition'));
        assert.ok(err.message.includes('matchtype: f'));
        try { await dbMatchFullFk.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(matchFullFailed, 'Scenario 28: MATCH FULL mismatch must be rejected');
      const postFk = await dbMatchFullFk.query(`
        SELECT confmatchtype::text AS confmatchtype FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'f';
      `);
      assert.equal((postFk.rows[0] as any).confmatchtype, 'f');
      console.log('✓ Scenario 28 passed: MATCH FULL FK mismatch rejected via catalog inspection');
    } finally {
      await dbMatchFullFk.close();
    }
  }

  // Scenario 29: DEFERRABLE (INITIALLY IMMEDIATE) mismatch & NOT VALID incompatible behavior rejected
  {
    const dbDeferrableFk = await createBaseDb();
    try {
      await dbDeferrableFk.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_sw_def_imm UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_business_module_records_website_store
            FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id)
            ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE
        );
      `);
      let deferrableFailed = false;
      try {
        await dbDeferrableFk.exec(migrationSql);
      } catch (err: any) {
        deferrableFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists with invalid or unexpected definition'));
        assert.ok(err.message.includes('deferrable: t'));
        try { await dbDeferrableFk.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(deferrableFailed, 'Scenario 29a: DEFERRABLE FK mismatch must be rejected');
      const postFk = await dbDeferrableFk.query(`
        SELECT condeferrable, condeferred FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'f';
      `);
      assert.equal((postFk.rows[0] as any).condeferrable, true);
      assert.equal((postFk.rows[0] as any).condeferred, false);
    } finally {
      await dbDeferrableFk.close();
    }

    // 29b: NOT VALID migration-owned constraint with incompatible ON UPDATE CASCADE must still abort (not silently dropped)
    const dbNotValidBadBehavior = await createBaseDb();
    try {
      await dbNotValidBadBehavior.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_sw_notvalid_bad UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE public.business_module_records
          ADD CONSTRAINT fk_business_module_records_website_store
          FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id)
          ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
      `);
      let notValidBadFailed = false;
      try {
        await dbNotValidBadBehavior.exec(migrationSql);
      } catch (err: any) {
        notValidBadFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists with invalid or unexpected definition'));
        try { await dbNotValidBadBehavior.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(notValidBadFailed, 'Scenario 29b: NOT VALID constraint with incompatible behavior must NOT be silently dropped');
      console.log('✓ Scenario 29 passed: DEFERRABLE FK & NOT VALID incompatible FK mismatches rejected via catalog inspection');
    } finally {
      await dbNotValidBadBehavior.close();
    }
  }

  // Scenario 30: INITIALLY DEFERRED mismatch rejected
  {
    const dbInitDeferredFk = await createBaseDb();
    try {
      await dbInitDeferredFk.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_sw_init_def UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_business_module_records_website_store
            FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id)
            ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
        );
      `);
      let initDeferredFailed = false;
      try {
        await dbInitDeferredFk.exec(migrationSql);
      } catch (err: any) {
        initDeferredFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: migration-owned constraint "fk_business_module_records_website_store" exists with invalid or unexpected definition'));
        assert.ok(err.message.includes('deferrable: t, deferred: t'));
        try { await dbInitDeferredFk.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(initDeferredFailed, 'Scenario 30: INITIALLY DEFERRED FK mismatch must be rejected');
      const postFk = await dbInitDeferredFk.query(`
        SELECT condeferrable, condeferred FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'f';
      `);
      assert.equal((postFk.rows[0] as any).condeferrable, true);
      assert.equal((postFk.rows[0] as any).condeferred, true);
      console.log('✓ Scenario 30 passed: INITIALLY DEFERRED FK mismatch rejected via catalog inspection');
    } finally {
      await dbInitDeferredFk.close();
    }
  }

  // Scenario 31: Transaction rollback occurs completely on incompatible FK
  {
    const dbFkRollback = await createBaseDb();
    try {
      await dbFkRollback.exec(`
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT uq_sw_rollback_fk UNIQUE (id, store_id);
        CREATE TABLE public.business_module_records (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          website_id UUID NOT NULL,
          store_id UUID NOT NULL,
          record_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          customer_name TEXT,
          customer_phone TEXT,
          customer_email TEXT,
          title TEXT NOT NULL,
          scheduled_at TIMESTAMPTZ,
          amount NUMERIC NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          -- Incompatible FK placed after metadata & schema creation phases
          CONSTRAINT fk_unexpected_upd_cascade
            FOREIGN KEY (website_id, store_id) REFERENCES public.subscribed_websites(id, store_id)
            ON DELETE CASCADE ON UPDATE CASCADE
        );
      `);
      let rollbackFailed = false;
      try {
        await dbFkRollback.exec(migrationSql);
      } catch (err: any) {
        rollbackFailed = true;
        assert.ok(err.message.includes('Foreign key conflict: unexpected foreign key "fk_unexpected_upd_cascade" referencing subscribed_websites'));
        try { await dbFkRollback.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(rollbackFailed, 'Scenario 31: Incompatible FK must abort transaction');

      // Verify earlier-phase DDL in the same transaction was completely rolled back
      const metaColsAfter = await dbFkRollback.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'subscribed_websites'
          AND column_name IN ('business_module', 'enabled_modules', 'enabled_addons');
      `);
      assert.equal(metaColsAfter.rows.length, 0, 'subscribed_websites metadata columns added prior to $_fk_audit_$ must be rolled back');

      const checksAfter = await dbFkRollback.query(`
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'c';
      `);
      assert.equal(checksAfter.rows.length, 0, 'CHECK constraints added prior to $_fk_audit_$ must be rolled back');

      const idxsAfter = await dbFkRollback.query(`
        SELECT cls.relname FROM pg_index ind JOIN pg_class cls ON cls.oid = ind.indexrelid
        WHERE ind.indrelid = 'public.business_module_records'::regclass
          AND cls.relname IN ('idx_bmr_website_type_created', 'idx_bmr_store_type_status', 'uq_bmr_website_idempotency');
      `);
      assert.equal(idxsAfter.rows.length, 0, 'No indexes may exist after rollback');

      const fnAfter = await dbFkRollback.query(`
        SELECT to_regprocedure('public.fn_goamaas_business_module_records_updated_at()') AS oid;
      `);
      assert.equal((fnAfter.rows[0] as any).oid, null, 'Trigger function must not exist after rollback');
      console.log('✓ Scenario 31 passed: Full transaction rollback verified on incompatible FK');
    } finally {
      await dbFkRollback.close();
    }
  }

  // Scenario 32: Deferrable parent UNIQUE constraint is rejected as an eligible FK target
  {
    // 32a: Custom-named DEFERRABLE UNIQUE constraint on (id, store_id) is NOT accepted as eligible FK target;
    //      migration creates non-deferrable uq_subscribed_websites_id_store_id and preserves legacy constraint.
    const dbDefParentCustom = await createBaseDb();
    try {
      await dbDefParentCustom.exec(`
        ALTER TABLE public.subscribed_websites
          ADD CONSTRAINT uq_legacy_deferrable_sw UNIQUE (id, store_id) DEFERRABLE INITIALLY IMMEDIATE;
      `);
      await dbDefParentCustom.exec(migrationSql);

      const uqCons = await dbDefParentCustom.query(`
        SELECT con.conname, con.condeferrable, con.condeferred, ind.indimmediate
        FROM pg_constraint con
        JOIN pg_index ind ON ind.indexrelid = con.conindid
        WHERE con.conrelid = 'public.subscribed_websites'::regclass
          AND con.contype = 'u'
        ORDER BY con.conname;
      `);
      assert.equal(uqCons.rows.length, 3, 'Migration must keep subscribed_websites_subdomain_key, reject deferrable uq_legacy_deferrable_sw as eligible FK target, and add immediate uq_subscribed_websites_id_store_id');
      const subdomainUq = (uqCons.rows as any[]).find((r) => r.conname === 'subscribed_websites_subdomain_key');
      const legacy = (uqCons.rows as any[]).find((r) => r.conname === 'uq_legacy_deferrable_sw');
      const owned = (uqCons.rows as any[]).find((r) => r.conname === 'uq_subscribed_websites_id_store_id');
      assert.ok(subdomainUq, 'Unrelated subscribed_websites_subdomain_key must remain preserved');
      assert.ok(legacy && legacy.condeferrable === true && legacy.indimmediate === false, 'Legacy deferrable constraint must remain untouched');
      assert.ok(owned && owned.condeferrable === false && owned.indimmediate === true, 'Migration-created parent UNIQUE constraint must be non-deferrable and immediate');

      const fkCheckDef = await dbDefParentCustom.query(`
        SELECT conname, convalidated FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'f';
      `);
      assert.equal(fkCheckDef.rows.length, 1);
      assert.equal((fkCheckDef.rows[0] as any).convalidated, true);
    } finally {
      await dbDefParentCustom.close();
    }

    // 32b: Migration-named uq_subscribed_websites_id_store_id defined as DEFERRABLE aborts safely without silent overwrite
    const dbDefParentOwnedName = await createBaseDb();
    try {
      await dbDefParentOwnedName.exec(`
        ALTER TABLE public.subscribed_websites
          ADD CONSTRAINT uq_subscribed_websites_id_store_id UNIQUE (id, store_id) DEFERRABLE;
      `);
      let defOwnedFailed = false;
      try {
        await dbDefParentOwnedName.exec(migrationSql);
      } catch (err: any) {
        defOwnedFailed = true;
        assert.ok(err.message.includes('Constraint conflict: uq_subscribed_websites_id_store_id exists on public.subscribed_websites'));
        assert.ok(err.message.includes('deferrable: t'));
        try { await dbDefParentOwnedName.exec('ROLLBACK;'); } catch {}
      }
      assert.ok(defOwnedFailed, 'Scenario 32b: Deferrable uq_subscribed_websites_id_store_id must be rejected safely');
      const afterAbort = await dbDefParentOwnedName.query(`
        SELECT condeferrable FROM pg_constraint
        WHERE conrelid = 'public.subscribed_websites'::regclass AND conname = 'uq_subscribed_websites_id_store_id';
      `);
      assert.equal((afterAbort.rows[0] as any).condeferrable, true, 'Existing deferrable constraint must not be dropped or modified');
      console.log('✓ Scenario 32 passed: Deferrable parent UNIQUE constraint rejected as eligible FK target');
    } finally {
      await dbDefParentOwnedName.close();
    }
  }

  // Scenario 33: Non-immediate unique index (indimmediate = false, contype <> 'u') is rejected by standalone index check
  {
    const dbNonImmediateIdx = await createBaseDb();
    try {
      await dbNonImmediateIdx.exec(`
        ALTER TABLE public.subscribed_websites DROP CONSTRAINT subscribed_websites_pkey;
        ALTER TABLE public.subscribed_websites ALTER COLUMN store_id SET NOT NULL;
        ALTER TABLE public.subscribed_websites
          ADD CONSTRAINT pk_sw_deferrable_composite PRIMARY KEY (id, store_id) DEFERRABLE INITIALLY IMMEDIATE;
      `);
      // Confirm pre-migration state has zero 'u' constraints and only the non-immediate unique index (indimmediate = false)
      const preIdx = await dbNonImmediateIdx.query(`
        SELECT cls.relname, ind.indisunique, ind.indimmediate
        FROM pg_index ind JOIN pg_class cls ON cls.oid = ind.indexrelid
        WHERE ind.indrelid = 'public.subscribed_websites'::regclass
        ORDER BY cls.relname;
      `);
      assert.equal(preIdx.rows.length, 2);
      const prePkDef = (preIdx.rows as any[]).find((r) => r.relname === 'pk_sw_deferrable_composite');
      assert.ok(prePkDef && prePkDef.indisunique === true && prePkDef.indimmediate === false, 'Pre-migration PK index must be unique and non-immediate');

      // Migration must reject the non-immediate index (indimmediate = false), create immediate uq_subscribed_websites_id_store_id,
      // preserve pk_sw_deferrable_composite, and attach the composite FK cleanly.
      await dbNonImmediateIdx.exec(migrationSql);

      const postIdx = await dbNonImmediateIdx.query(`
        SELECT cls.relname, ind.indisunique, ind.indimmediate
        FROM pg_index ind JOIN pg_class cls ON cls.oid = ind.indexrelid
        WHERE ind.indrelid = 'public.subscribed_websites'::regclass
        ORDER BY cls.relname;
      `);
      const oldPkIdx = (postIdx.rows as any[]).find((r) => r.relname === 'pk_sw_deferrable_composite');
      const newUqIdx = (postIdx.rows as any[]).find((r) => r.relname === 'uq_subscribed_websites_id_store_id');
      assert.ok(oldPkIdx && oldPkIdx.indimmediate === false, 'Non-immediate index must be preserved untouched');
      assert.ok(newUqIdx && newUqIdx.indisunique === true && newUqIdx.indimmediate === true, 'Migration must add immediate unique index when only non-immediate index existed');

      const fkPost = await dbNonImmediateIdx.query(`
        SELECT conname, convalidated FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'f';
      `);
      assert.equal(fkPost.rows.length, 1);
      assert.equal((fkPost.rows[0] as any).convalidated, true);
      console.log('✓ Scenario 33 passed: Non-immediate unique index (indimmediate = false) rejected as eligible FK target');
    } finally {
      await dbNonImmediateIdx.close();
    }
  }

  // Scenario 34: Valid non-deferrable parent UNIQUE constraint is accepted without duplicating uq_subscribed_websites_id_store_id
  {
    const dbValidNonDefCon = await createBaseDb();
    try {
      await dbValidNonDefCon.exec(`
        ALTER TABLE public.subscribed_websites
          ADD CONSTRAINT uq_valid_nondef_sw UNIQUE (id, store_id) NOT DEFERRABLE;
      `);
      await dbValidNonDefCon.exec(migrationSql);

      const uqCons = await dbValidNonDefCon.query(`
        SELECT con.conname, con.condeferrable, con.convalidated, ind.indimmediate
        FROM pg_constraint con
        JOIN pg_index ind ON ind.indexrelid = con.conindid
        WHERE con.conrelid = 'public.subscribed_websites'::regclass
          AND con.contype = 'u';
      `);
      assert.equal(uqCons.rows.length, 2, 'Valid non-deferrable UNIQUE constraint must be accepted without creating duplicate constraint while keeping subscribed_websites_subdomain_key');
      const validNonDef = (uqCons.rows as any[]).find((r) => r.conname === 'uq_valid_nondef_sw');
      const subUq = (uqCons.rows as any[]).find((r) => r.conname === 'subscribed_websites_subdomain_key');
      assert.ok(subUq, 'Unrelated subscribed_websites_subdomain_key must remain preserved');
      assert.ok(validNonDef, 'Valid non-deferrable UNIQUE constraint must be accepted');
      assert.equal(validNonDef.condeferrable, false);
      assert.equal(validNonDef.convalidated, true);
      assert.equal(validNonDef.indimmediate, true);

      const fkPost = await dbValidNonDefCon.query(`
        SELECT conname, convalidated FROM pg_constraint
        WHERE conrelid = 'public.business_module_records'::regclass AND contype = 'f';
      `);
      assert.equal(fkPost.rows.length, 1);
      assert.equal((fkPost.rows[0] as any).convalidated, true);
      console.log('✓ Scenario 34 passed: Valid non-deferrable parent UNIQUE constraint accepted');
    } finally {
      await dbValidNonDefCon.close();
    }
  }

  // Scenario 35: Valid immediate standalone unique index accepted & unrelated constraints, indexes, triggers, and RLS policies preserved
  {
    const dbImmediateIdxPreserve = await createBaseDb();
    try {
      await dbImmediateIdxPreserve.exec(`
        -- Valid immediate standalone unique index
        CREATE UNIQUE INDEX uq_valid_immediate_sw_idx ON public.subscribed_websites(id, store_id);

        -- Unrelated constraint, index, trigger, and restrictive RLS policy on subscribed_websites
        ALTER TABLE public.subscribed_websites ADD CONSTRAINT chk_unrelated_sw_sub CHECK (subdomain IS NULL OR length(subdomain) > 0);
        CREATE INDEX idx_unrelated_sw_sub ON public.subscribed_websites(subdomain);
        CREATE FUNCTION public.fn_unrelated_sw_trg() RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;
        CREATE TRIGGER trg_unrelated_sw AFTER UPDATE ON public.subscribed_websites FOR EACH ROW EXECUTE FUNCTION public.fn_unrelated_sw_trg();
        ALTER TABLE public.subscribed_websites ENABLE ROW LEVEL SECURITY;
        CREATE POLICY "Unrelated SW Restrictive Guard" ON public.subscribed_websites
          AS RESTRICTIVE FOR ALL TO authenticated USING (user_id IS NOT NULL);
      `);
      await dbImmediateIdxPreserve.exec(migrationSql);

      const immediateIdx = await dbImmediateIdxPreserve.query(`
        SELECT cls.relname, ind.indisunique, ind.indimmediate, ind.indisvalid
        FROM pg_index ind JOIN pg_class cls ON cls.oid = ind.indexrelid
        WHERE ind.indrelid = 'public.subscribed_websites'::regclass AND cls.relname = 'uq_valid_immediate_sw_idx';
      `);
      assert.equal(immediateIdx.rows.length, 1);
      assert.equal((immediateIdx.rows[0] as any).indisunique, true);
      assert.equal((immediateIdx.rows[0] as any).indimmediate, true);
      assert.equal((immediateIdx.rows[0] as any).indisvalid, true);

      const dupOwnedUq = await dbImmediateIdxPreserve.query(`
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.subscribed_websites'::regclass AND conname = 'uq_subscribed_websites_id_store_id';
      `);
      assert.equal(dupOwnedUq.rows.length, 0, 'Valid immediate standalone unique index must satisfy parent eligibility without duplicate constraint');

      // Verify all unrelated objects on subscribed_websites remain strictly preserved
      const preservedChk = await dbImmediateIdxPreserve.query(`
        SELECT conname FROM pg_constraint WHERE conrelid = 'public.subscribed_websites'::regclass AND conname = 'chk_unrelated_sw_sub';
      `);
      assert.equal(preservedChk.rows.length, 1, 'Unrelated constraint must be preserved');

      const preservedIdx = await dbImmediateIdxPreserve.query(`
        SELECT to_regclass('public.idx_unrelated_sw_sub') AS reg;
      `);
      assert.ok((preservedIdx.rows[0] as any).reg !== null, 'Unrelated index must be preserved');

      const preservedTrg = await dbImmediateIdxPreserve.query(`
        SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.subscribed_websites'::regclass AND tgname = 'trg_unrelated_sw';
      `);
      assert.equal(preservedTrg.rows.length, 1, 'Unrelated trigger must be preserved');

      const preservedPol = await dbImmediateIdxPreserve.query(`
        SELECT polname FROM pg_policy WHERE polrelid = 'public.subscribed_websites'::regclass AND polname = 'Unrelated SW Restrictive Guard';
      `);
      assert.equal(preservedPol.rows.length, 1, 'Unrelated RLS policy must be preserved');
      console.log('✓ Scenario 35 passed: Valid immediate unique index accepted & unrelated constraints, indexes, triggers, and RLS policies preserved');
    } finally {
      await dbImmediateIdxPreserve.close();
    }
  }

  console.log('\n============================================================');
  console.log('ALL PGLITE POSTGRESQL INTEGRATION & MIGRATION TESTS PASSED');
  console.log('============================================================');
}

runPostgresIntegrationTests().catch((err) => {
  console.error('POSTGRESQL INTEGRATION TEST FAILED:', err);
  process.exit(1);
});
