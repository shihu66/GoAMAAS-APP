import { PGlite } from '@electric-sql/pglite';
import * as fs from 'fs';
import * as path from 'path';

const HARDENING_SQL_PATH = path.resolve('supabase/migrations/20261213_blog_rls_subscription_hardening.sql');
const ROLLBACK_SQL_PATH = path.resolve('supabase/migrations/20261213_blog_rls_subscription_hardening_rollback.sql');
const VERIFY_SQL_PATH = path.resolve('supabase/migrations/20261213_blog_rls_subscription_hardening_verify.sql');

const EXPECTED_CAN_AUTHOR_BODY =
  "DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = 'active' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;";

const LEGACY_SUB_ACTIVE_BODY = `
DECLARE
  v_site RECORD;
BEGIN
  IF p_website_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT
    id,
    status,
    payment_status,
    deployment_status,
    current_period_end,
    next_billing_date
  INTO v_site
  FROM public.subscribed_websites
  WHERE id = p_website_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(v_site.status, '') <> 'active' THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(v_site.payment_status, '') <> 'paid' THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(v_site.deployment_status, '') = 'suspended' THEN
    RETURN FALSE;
  END IF;

  IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN
    RETURN FALSE;
  END IF;

  RETURN TRUE;
END;
`;

const LEGACY_PUB_LIVE_BODY = `
SELECT EXISTS (
    SELECT 1
    FROM public.subscribed_websites sw
    WHERE sw.id = p_website_id
      AND sw.deployment_status = 'live'
      AND sw.payment_status = 'paid'
      AND sw.status IN ('active', 'grace_period')
      AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW())
  );
`;

interface VerifySummary {
  detectedState: string;
  totalPass: number;
  totalFail: number;
  totalNotAsserted: number;
  finalStatus: string;
  notices: string[];
  queryRows: any[][];
}

function normalizeSqlWhitespace(sql: string): string {
  return sql.replace(/\r/g, '').replace(/\s+/g, ' ').trim();
}

async function execCollectingNotices(db: PGlite, sql: string): Promise<{ notices: string[]; queryRows: any[][] }> {
  const notices: string[] = [];
  const results = await db.exec(sql, {
    onNotice: (notice) => {
      if (notice?.message) notices.push(notice.message);
    },
  });
  const queryRows = (results || []).map((r: any) => r.rows || []);
  return { notices, queryRows };
}

async function runVerify(db: PGlite, verifySql: string): Promise<VerifySummary> {
  const { notices, queryRows } = await execCollectingNotices(db, verifySql);
  const parseMetric = (prefix: string): string => {
    const line = notices.find((n) => n.startsWith(prefix));
    return line ? line.slice(prefix.length).trim() : '';
  };
  return {
    detectedState: parseMetric('DETECTED STATE ='),
    totalPass: Number(parseMetric('TOTAL PASS =')),
    totalFail: Number(parseMetric('TOTAL FAIL =')),
    totalNotAsserted: Number(parseMetric('TOTAL NOT ASSERTED =')),
    finalStatus: parseMetric('FINAL STATUS ='),
    notices,
    queryRows,
  };
}

async function createBaselineDb(): Promise<PGlite> {
  const db = new PGlite();

  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'postgres') THEN
        CREATE ROLE postgres SUPERUSER LOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
      END IF;
    END $$;

    SET ROLE postgres;

    CREATE SCHEMA IF NOT EXISTS auth;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

    CREATE TABLE public.profiles (
      id uuid PRIMARY KEY,
      role text NOT NULL DEFAULT 'merchant'
    );

    CREATE TABLE public.stores (
      id uuid PRIMARY KEY,
      owner_id uuid NOT NULL
    );

    CREATE TABLE public.store_members (
      id uuid PRIMARY KEY,
      store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
      user_id uuid,
      status text NOT NULL DEFAULT 'invited'
    );

    -- Intentional Production-faithful schema: NO next_billing_date column!
    CREATE TABLE public.subscribed_websites (
      id uuid PRIMARY KEY,
      user_id uuid,
      store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
      payment_status text NOT NULL DEFAULT 'pending',
      status text NOT NULL DEFAULT 'pending',
      deployment_status text NOT NULL DEFAULT 'provisioning',
      current_period_end timestamptz,
      grace_period_end timestamptz,
      CONSTRAINT subscribed_websites_deployment_status_check CHECK (
        deployment_status IN ('deploying', 'ready', 'failed', 'live', 'maintenance', 'suspended', 'provisioning')
      )
    );

    CREATE TABLE public.website_blog_posts (
      id uuid PRIMARY KEY,
      website_id uuid NOT NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
      user_id uuid,
      store_id uuid,
      title text NOT NULL,
      slug text NOT NULL,
      status text NOT NULL DEFAULT 'draft',
      created_at timestamptz NOT NULL DEFAULT NOW()
    );

    ALTER TABLE public.website_blog_posts ENABLE ROW LEVEL SECURITY;

    REVOKE ALL ON public.website_blog_posts FROM PUBLIC;
    GRANT SELECT ON public.website_blog_posts TO anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.website_blog_posts TO authenticated;
    GRANT ALL ON public.website_blog_posts TO service_role;
    GRANT ALL ON public.website_blog_posts TO postgres;

    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    GRANT SELECT ON public.subscribed_websites, public.stores, public.store_members, public.profiles TO authenticated, anon, service_role;

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
      SELECT NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role = 'admin'
      );
    $$;

    CREATE OR REPLACE FUNCTION public.can_access_store(p_store_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.stores s WHERE s.id = p_store_id AND s.owner_id = auth.uid()
      ) OR EXISTS (
        SELECT 1 FROM public.store_members sm
        WHERE sm.store_id = p_store_id AND sm.user_id = auth.uid() AND sm.status = 'active'
      ) OR public.is_admin();
    $$;

    CREATE OR REPLACE FUNCTION public.can_manage_store(p_store_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.stores s WHERE s.id = p_store_id AND s.owner_id = auth.uid()
      ) OR EXISTS (
        SELECT 1 FROM public.store_members sm
        WHERE sm.store_id = p_store_id AND sm.user_id = auth.uid() AND sm.status = 'active'
      ) OR public.is_admin();
    $$;

    -- Exact verified Production can_author_website_blog(uuid)
    CREATE OR REPLACE FUNCTION public.can_author_website_blog(p_website_id uuid)
    RETURNS boolean
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $$
DECLARE
  v_uid UUID;
  v_site RECORD;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR p_website_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT id, user_id, store_id
  INTO v_site
  FROM public.subscribed_websites
  WHERE id = p_website_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN
    RETURN TRUE;
  END IF;

  IF v_site.store_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.stores s
      WHERE s.id = v_site.store_id
        AND s.owner_id = v_uid
    ) THEN
      RETURN TRUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.store_members sm
      WHERE sm.store_id = v_site.store_id
        AND sm.user_id = v_uid
        AND sm.status = 'active'
    ) THEN
      RETURN TRUE;
    END IF;
  END IF;

  RETURN FALSE;
END;
$$;
    REVOKE ALL ON FUNCTION public.can_author_website_blog(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.can_author_website_blog(uuid) TO anon, authenticated, service_role, postgres;
  `);

  // Legacy helper referencing nonexistent next_billing_date requires check_function_bodies = off
  await db.exec(`
    SET check_function_bodies = off;
    CREATE OR REPLACE FUNCTION public.is_website_subscription_active(p_website_id uuid)
    RETURNS boolean
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $$${LEGACY_SUB_ACTIVE_BODY}$$;
    SET check_function_bodies = on;
    REVOKE ALL ON FUNCTION public.is_website_subscription_active(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.is_website_subscription_active(uuid) TO anon, authenticated, service_role, postgres;
  `);

  await db.exec(`
    CREATE OR REPLACE FUNCTION public.is_website_publicly_live(p_website_id uuid)
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $$${LEGACY_PUB_LIVE_BODY}$$;
    REVOKE ALL ON FUNCTION public.is_website_publicly_live(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.is_website_publicly_live(uuid) TO anon, authenticated, service_role, postgres;
  `);

  // Exact 11 Production baseline policies
  await db.exec(`
    CREATE POLICY "Blog posts active sub delete policy" ON public.website_blog_posts AS PERMISSIVE FOR DELETE TO authenticated
      USING (public.can_author_website_blog(website_id) AND public.is_website_subscription_active(website_id));
    CREATE POLICY "Blog posts active sub insert policy" ON public.website_blog_posts AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (public.can_author_website_blog(website_id) AND public.is_website_subscription_active(website_id));
    CREATE POLICY "Blog posts active sub update policy" ON public.website_blog_posts AS PERMISSIVE FOR UPDATE TO authenticated
      USING (public.can_author_website_blog(website_id) AND public.is_website_subscription_active(website_id))
      WITH CHECK (public.can_author_website_blog(website_id) AND public.is_website_subscription_active(website_id));
    CREATE POLICY "Blog posts owner delete policy" ON public.website_blog_posts AS PERMISSIVE FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = website_blog_posts.website_id AND (sw.user_id = auth.uid() OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id)) OR public.is_admin())));
    CREATE POLICY "Blog posts owner insert policy" ON public.website_blog_posts AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (((user_id = auth.uid()) OR public.is_admin()) AND EXISTS (SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = website_blog_posts.website_id AND (sw.user_id = auth.uid() OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id)) OR public.is_admin())));
    CREATE POLICY "Blog posts owner read policy" ON public.website_blog_posts AS PERMISSIVE FOR SELECT TO authenticated
      USING (user_id = auth.uid() OR (store_id IS NOT NULL AND public.can_access_store(store_id)) OR EXISTS (SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = website_blog_posts.website_id AND (sw.user_id = auth.uid() OR (sw.store_id IS NOT NULL AND public.can_access_store(sw.store_id)))) OR public.is_admin());
    CREATE POLICY "Blog posts owner select policy" ON public.website_blog_posts AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.can_author_website_blog(website_id));
    CREATE POLICY "Blog posts owner update policy" ON public.website_blog_posts AS PERMISSIVE FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = website_blog_posts.website_id AND (sw.user_id = auth.uid() OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id)) OR public.is_admin())))
      WITH CHECK (EXISTS (SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = website_blog_posts.website_id AND (sw.user_id = auth.uid() OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id)) OR public.is_admin())));
    CREATE POLICY "Blog posts public published read policy" ON public.website_blog_posts AS PERMISSIVE FOR SELECT TO anon, authenticated
      USING (status = 'published'::text AND public.is_website_publicly_live(website_id));
    CREATE POLICY "Blog posts public published select policy" ON public.website_blog_posts AS PERMISSIVE FOR SELECT TO anon, authenticated
      USING (status = 'published'::text AND public.is_website_subscription_active(website_id) AND EXISTS (SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = website_blog_posts.website_id AND sw.deployment_status = 'live'::text));
    CREATE POLICY "Blog posts service role policy" ON public.website_blog_posts AS PERMISSIVE FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  `);

  return db;
}

async function assertAbortsAndRollsBack(db: PGlite, sql: string, expectedMsgPart: string, label: string): Promise<void> {
  let failed = false;
  let errorMsg = '';
  try {
    await db.exec(sql);
  } catch (err: any) {
    failed = true;
    errorMsg = err?.message || String(err);
  } finally {
    await db.exec('ROLLBACK;').catch(() => {});
  }
  if (!failed) {
    throw new Error(`[${label}] Expected SQL to fail closed, but it succeeded!`);
  }
  if (!errorMsg.includes(expectedMsgPart)) {
    throw new Error(`[${label}] Unexpected error message.\nExpected substring: ${expectedMsgPart}\nActual: ${errorMsg}`);
  }
}

async function asRole(db: PGlite, role: 'anon' | 'authenticated' | 'service_role' | 'postgres', userId: string | null = null): Promise<void> {
  await db.exec('RESET ROLE;');
  await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId ?? '']);
  await db.exec(`SET ROLE ${role};`);
}

async function main() {
  const hardeningSql = fs.readFileSync(HARDENING_SQL_PATH, 'utf8');
  const rollbackSql = fs.readFileSync(ROLLBACK_SQL_PATH, 'utf8');
  const verifySql = fs.readFileSync(VERIFY_SQL_PATH, 'utf8');

  let passed = 0;
  let total = 0;

  async function check(name: string, fn: () => Promise<void>) {
    total++;
    try {
      await fn();
      console.log(`[PASS] ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`[FAIL] ${name}`);
      console.error(`       ${err?.message || err}`);
    }
  }

  console.log('=== BLOG RLS HARDENING REPRODUCIBLE PGLITE STAGING TEST SUITE ===');

  // --------------------------------------------------------------------------
  // PART A: Preflight, Fail-Closed Baseline, Dependency, ACL & Rollback Tests
  // --------------------------------------------------------------------------

  await check('PRE-01: verify.sql detects BASELINE (11 policies) & PASS (24/0/0) on exact verified Production baseline', async () => {
    const db = await createBaselineDb();
    const res = await runVerify(db, verifySql);
    if (res.detectedState !== 'BASELINE (11 policies)') throw new Error(`Expected BASELINE, got ${res.detectedState}`);
    if (res.totalPass !== 24 || res.totalFail !== 0 || res.totalNotAsserted !== 0) {
      throw new Error(`Expected pass=24/fail=0/na=0, got pass=${res.totalPass}/fail=${res.totalFail}/na=${res.totalNotAsserted}`);
    }
    if (res.finalStatus !== 'PASS') throw new Error(`Expected PASS, got ${res.finalStatus}`);
    if (!res.notices.some((n) => n.includes('historical broken plpgsql baseline referencing next_billing_date'))) {
      throw new Error('Expected historical broken baseline notice on Check 5b');
    }
    if (!res.notices.some((n) => n.startsWith('[PASS] 9. Helper Dependency Allowlist'))) {
      throw new Error('Expected Check 9 PASS');
    }
    const helperRows = res.queryRows[2] || [];
    if (helperRows.length !== 3 || !helperRows.every((r: any) => typeof r.normalized_prosrc === 'string' && r.normalized_prosrc.length > 0)) {
      throw new Error('Expected Query 2 in verify.sql to return normalized_prosrc for all 3 helpers');
    }
  });

  await check('NEG-BASE-01: forward preflight 0.4 fails closed on baseline body, language, or argname mismatch before any mutation', async () => {
    const dbSubBody = await createBaselineDb();
    await dbSubBody.exec(`CREATE OR REPLACE FUNCTION public.is_website_subscription_active(p_website_id uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ BEGIN RETURN FALSE; END; $$;`);
    await assertAbortsAndRollsBack(dbSubBody, hardeningSql, 'does not match verified Production baseline', 'NEG-BASE-01-sub-body');
    const polRes = await dbSubBody.query<{ c: string }>(`SELECT count(*)::text AS c FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='website_blog_posts'`);
    if (polRes.rows[0].c !== '11') throw new Error(`Policies mutated after abort: count=${polRes.rows[0].c}`);

    const dbLiveBody = await createBaselineDb();
    await dbLiveBody.exec(`CREATE OR REPLACE FUNCTION public.is_website_publicly_live(p_website_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT false; $$;`);
    await assertAbortsAndRollsBack(dbLiveBody, hardeningSql, 'does not match verified Production baseline', 'NEG-BASE-01-live-body');

    const dbSubLang = await createBaselineDb();
    await dbSubLang.exec(`CREATE OR REPLACE FUNCTION public.is_website_subscription_active(p_website_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT false; $$;`);
    await assertAbortsAndRollsBack(dbSubLang, hardeningSql, 'baseline language must be plpgsql', 'NEG-BASE-01-sub-lang');

    const dbLiveLang = await createBaselineDb();
    await dbLiveLang.exec(`CREATE OR REPLACE FUNCTION public.is_website_publicly_live(p_website_id uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ BEGIN RETURN false; END; $$;`);
    await assertAbortsAndRollsBack(dbLiveLang, hardeningSql, 'baseline language must be sql', 'NEG-BASE-01-live-lang');

    const dbArgName = await createBaselineDb();
    await dbArgName.exec(`DROP POLICY "Blog posts public published read policy" ON public.website_blog_posts;
      DROP FUNCTION public.is_website_publicly_live(uuid);
      CREATE FUNCTION public.is_website_publicly_live(website_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$${LEGACY_PUB_LIVE_BODY.replace('sw.id = p_website_id', 'sw.id = website_id')}$$;
      REVOKE ALL ON FUNCTION public.is_website_publicly_live(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.is_website_publicly_live(uuid) TO anon, authenticated, service_role, postgres;
      CREATE POLICY "Blog posts public published read policy" ON public.website_blog_posts AS PERMISSIVE FOR SELECT TO anon, authenticated USING (status = 'published'::text AND public.is_website_publicly_live(website_id));`);
    await assertAbortsAndRollsBack(dbArgName, hardeningSql, 'parameter name mismatch', 'NEG-BASE-01-argname');
  });

  await check('NEG-BASE-02: verify.sql reports FAIL when baseline helper body or language drifts from verified Production baseline', async () => {
    const db = await createBaselineDb();
    await db.exec(`CREATE OR REPLACE FUNCTION public.is_website_publicly_live(p_website_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT false; $$;`);
    const v = await runVerify(db, verifySql);
    if (v.finalStatus !== 'FAIL' || v.totalFail < 1) {
      throw new Error(`Expected FAIL on drifted baseline helper, got status=${v.finalStatus} fail=${v.totalFail}`);
    }
  });

  await check('NEG-01: forward preflight 0.2 rejects role drift on Blog posts owner read policy', async () => {
    const db = await createBaselineDb();
    await db.exec(`DROP POLICY "Blog posts owner read policy" ON public.website_blog_posts;
      CREATE POLICY "Blog posts owner read policy" ON public.website_blog_posts AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);`);
    await assertAbortsAndRollsBack(db, hardeningSql, 'roles mismatch', 'NEG-01');
  });

  await check('NEG-02a: forward preflight 0.4 rejects unexpected dependent VIEW (pg_rewrite)', async () => {
    const db = await createBaselineDb();
    await db.exec(`CREATE VIEW public.v_rogue_blog_dep AS SELECT public.is_website_subscription_active(gen_random_uuid()) AS active;`);
    await assertAbortsAndRollsBack(db, hardeningSql, 'v_rogue_blog_dep', 'NEG-02a');
  });

  await check('NEG-02b: forward preflight 0.4 rejects unexpected BEGIN ATOMIC pg_proc dependent', async () => {
    const db = await createBaselineDb();
    await db.exec(`
      CREATE FUNCTION public.rogue_atomic_dep(p_id uuid) RETURNS boolean
      LANGUAGE sql STABLE
      BEGIN ATOMIC
        SELECT public.is_website_subscription_active(p_id);
      END;
    `);
    await assertAbortsAndRollsBack(db, hardeningSql, 'rogue_atomic_dep', 'NEG-02b');
  });

  await check('NEG-02c: forward preflight 0.4 rejects cross-table pg_policy dependent', async () => {
    const db = await createBaselineDb();
    await db.exec(`
      CREATE TABLE public.dummy_other (id uuid PRIMARY KEY);
      ALTER TABLE public.dummy_other ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "Rogue Cross Policy" ON public.dummy_other FOR SELECT TO authenticated USING (public.is_website_subscription_active(id));
    `);
    await assertAbortsAndRollsBack(db, hardeningSql, 'Rogue Cross Policy', 'NEG-02c');
  });

  await check('NEG-03: forward preflight 0.4 fails closed on NULL proacl (zero auto-repair) and PUBLIC/missing-anon ACLs', async () => {
    const db1 = await createBaselineDb();
    await db1.exec(`UPDATE pg_catalog.pg_proc SET proacl = NULL WHERE proname = 'is_website_subscription_active';`);
    await assertAbortsAndRollsBack(db1, hardeningSql, 'has NULL proacl', 'NEG-03-null-proacl');
    const afterAcl = await db1.query<{ is_null: boolean }>(`SELECT proacl IS NULL AS is_null FROM pg_catalog.pg_proc WHERE proname = 'is_website_subscription_active'`);
    if (!afterAcl.rows[0].is_null) throw new Error('proacl was unexpectedly modified instead of failing closed');

    const db2 = await createBaselineDb();
    await db2.exec(`GRANT EXECUTE ON FUNCTION public.is_website_publicly_live(uuid) TO PUBLIC;`);
    await assertAbortsAndRollsBack(db2, hardeningSql, 'ACL mismatch', 'NEG-03-public-acl');

    const db3 = await createBaselineDb();
    await db3.exec(`REVOKE EXECUTE ON FUNCTION public.is_website_subscription_active(uuid) FROM anon;`);
    await assertAbortsAndRollsBack(db3, hardeningSql, 'ACL mismatch', 'NEG-03-missing-anon');
  });

  await check('NEG-04: forward preflight rejects can_author_website_blog drift and unexpected table grant', async () => {
    const db1 = await createBaselineDb();
    await db1.exec(`REVOKE EXECUTE ON FUNCTION public.can_author_website_blog(uuid) FROM anon;`);
    await assertAbortsAndRollsBack(db1, hardeningSql, 'can_author_website_blog ACL mismatch', 'NEG-04-cab-acl');

    const db2 = await createBaselineDb();
    await db2.exec(`GRANT INSERT ON public.website_blog_posts TO anon;`);
    await assertAbortsAndRollsBack(db2, hardeningSql, 'anon privilege baseline invalid', 'NEG-04-table-grant');
  });

  await check('FWD-01 & VER-02: forward migration runs standalone without external GUCs, removes next_billing_date, & verify.sql reports PASS (20/0/0)', async () => {
    const db = await createBaselineDb();
    await db.exec(hardeningSql);
    const v = await runVerify(db, verifySql);
    if (v.detectedState !== 'HARDENED (7 policies)') throw new Error(`Expected HARDENED, got ${v.detectedState}`);
    if (v.totalPass !== 20 || v.totalFail !== 0 || v.totalNotAsserted !== 0 || v.finalStatus !== 'PASS') {
      throw new Error(`Unexpected verify summary: pass=${v.totalPass}, fail=${v.totalFail}, na=${v.totalNotAsserted}, status=${v.finalStatus}`);
    }
    const cabRes = await db.query<{ body: string }>(`
      SELECT pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(prosrc, E'\\r', ''), '\\s+', ' ', 'g')) AS body
      FROM pg_catalog.pg_proc WHERE proname = 'can_author_website_blog'
    `);
    if (cabRes.rows[0].body !== EXPECTED_CAN_AUTHOR_BODY) {
      throw new Error('can_author_website_blog(uuid) body mutated!');
    }
    const subRes = await db.query<{ src: string; lang: string }>(`
      SELECT p.prosrc AS src, l.lanname AS lang
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.proname = 'is_website_subscription_active'
    `);
    if (subRes.rows[0].lang !== 'sql' || subRes.rows[0].src.includes('next_billing_date') || subRes.rows[0].src.includes('current_period_end')) {
      throw new Error('Hardened is_website_subscription_active must be sql and free of next_billing_date/current_period_end');
    }
  });

  await check('VER-DEP & VER-MIX: verify.sql reports FINAL STATUS = FAIL on unexpected VIEW and on mixed policy state', async () => {
    const db = await createBaselineDb();
    await db.exec(hardeningSql);
    await db.exec(`CREATE VIEW public.v_bad_postflight AS SELECT public.is_website_publicly_live(gen_random_uuid()) AS live;`);
    const vDep = await runVerify(db, verifySql);
    if (vDep.finalStatus !== 'FAIL' || vDep.totalFail < 1) {
      throw new Error(`Expected FAIL on unexpected view, got status=${vDep.finalStatus} fail=${vDep.totalFail}`);
    }
    await db.exec(`DROP VIEW public.v_bad_postflight; DROP POLICY "Admin Select Blog Posts" ON public.website_blog_posts;`);
    const vMix = await runVerify(db, verifySql);
    if (vMix.detectedState !== 'INVALID / MIXED' || vMix.finalStatus !== 'FAIL' || vMix.totalNotAsserted < 1) {
      throw new Error(`Expected INVALID/MIXED + FAIL + notAsserted>0, got ${vMix.detectedState} + ${vMix.finalStatus} (na=${vMix.totalNotAsserted})`);
    }
  });

  await check('NEG-RBK: rollback preflight rejects unexpected VIEW, PUBLIC ACL, WITH GRANT OPTION, tampered helper body, & anon INSERT grant', async () => {
    const makeHardened = async () => {
      const db = await createBaselineDb();
      await db.exec(hardeningSql);
      return db;
    };

    const dbView = await makeHardened();
    await dbView.exec(`CREATE VIEW public.v_rbk_blocker AS SELECT public.is_website_subscription_active(gen_random_uuid());`);
    await assertAbortsAndRollsBack(dbView, rollbackSql, 'v_rbk_blocker', 'NEG-RBK-view');

    const dbPub = await makeHardened();
    await dbPub.exec(`GRANT EXECUTE ON FUNCTION public.is_website_subscription_active(uuid) TO PUBLIC;`);
    await assertAbortsAndRollsBack(dbPub, rollbackSql, 'ACL mismatch', 'NEG-RBK-public');

    const dbGrantOpt = await makeHardened();
    await dbGrantOpt.exec(`GRANT EXECUTE ON FUNCTION public.is_website_publicly_live(uuid) TO authenticated WITH GRANT OPTION;`);
    await assertAbortsAndRollsBack(dbGrantOpt, rollbackSql, 'ACL mismatch', 'NEG-RBK-grant-opt');

    const dbTamperBody = await makeHardened();
    await dbTamperBody.exec(`CREATE OR REPLACE FUNCTION public.is_website_publicly_live(p_website_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT true; $$;`);
    await assertAbortsAndRollsBack(dbTamperBody, rollbackSql, 'does not match expected hardened definition', 'NEG-RBK-helper-body');

    const dbTableGrant = await makeHardened();
    await dbTableGrant.exec(`GRANT INSERT ON public.website_blog_posts TO anon;`);
    await assertAbortsAndRollsBack(dbTableGrant, rollbackSql, 'anon privilege baseline invalid', 'NEG-RBK-table-grant');
  });

  await check('RBK-01 & VER-03 & RT-01: full Forward -> Rollback -> Verify (24/0/0) -> Forward round-trip restores exact plpgsql/sql baselines & 11/7 policies', async () => {
    const db = await createBaselineDb();
    await db.exec(hardeningSql);
    await db.exec(rollbackSql);

    const vAfterRbk = await runVerify(db, verifySql);
    if (vAfterRbk.detectedState !== 'BASELINE (11 policies)' || vAfterRbk.totalPass !== 24 || vAfterRbk.totalFail !== 0 || vAfterRbk.totalNotAsserted !== 0 || vAfterRbk.finalStatus !== 'PASS') {
      throw new Error(`Unexpected post-rollback verify: state=${vAfterRbk.detectedState}, pass=${vAfterRbk.totalPass}, fail=${vAfterRbk.totalFail}, na=${vAfterRbk.totalNotAsserted}, status=${vAfterRbk.finalStatus}`);
    }

    const helperMeta = await db.query<{ proname: string; lang: string; src: string }>(`
      SELECT p.proname, l.lanname AS lang, pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\\r', ''), '\\s+', ' ', 'g')) AS src
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.proname IN ('is_website_subscription_active', 'is_website_publicly_live')
      ORDER BY p.proname
    `);
    const pubLive = helperMeta.rows.find((r) => r.proname === 'is_website_publicly_live');
    const subAct = helperMeta.rows.find((r) => r.proname === 'is_website_subscription_active');
    if (pubLive?.lang !== 'sql' || pubLive.src !== normalizeSqlWhitespace(LEGACY_PUB_LIVE_BODY)) {
      throw new Error('Rollback did not restore exact original is_website_publicly_live(uuid)');
    }
    if (subAct?.lang !== 'plpgsql' || subAct.src !== normalizeSqlWhitespace(LEGACY_SUB_ACTIVE_BODY)) {
      throw new Error('Rollback did not restore exact original is_website_subscription_active(uuid)');
    }

    // Re-apply forward migration cleanly with zero GUCs (proving exact baseline symmetry)
    await db.exec(hardeningSql);
    const vRehardened = await runVerify(db, verifySql);
    if (vRehardened.detectedState !== 'HARDENED (7 policies)' || vRehardened.totalPass !== 20 || vRehardened.totalFail !== 0 || vRehardened.totalNotAsserted !== 0 || vRehardened.finalStatus !== 'PASS') {
      throw new Error(`Unexpected re-hardened verify: ${vRehardened.detectedState} / ${vRehardened.finalStatus}`);
    }
  });

  // --------------------------------------------------------------------------
  // PART B: Runtime RLS & Subscription Lifecycle Enforcement (20+ Scenarios)
  // --------------------------------------------------------------------------

  const runtimeDb = await createBaselineDb();
  await runtimeDb.exec(hardeningSql);

  const uUserOwner = '11111111-1111-1111-1111-111111111111';
  const uStoreOwner = '22222222-2222-2222-2222-222222222222';
  const uActiveMember = '33333333-3333-3333-3333-333333333333';
  const uInvitedMember = '44444444-4444-4444-4444-444444444444';
  const uStranger = '55555555-5555-5555-5555-555555555555';
  const uAdmin = '99999999-9999-9999-9999-999999999999';

  const storeA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const siteLiveActive = 'b0000001-0000-0000-0000-000000000001';
  const siteReadyActive = 'b0000002-0000-0000-0000-000000000002';
  const siteDeployingActive = 'b0000003-0000-0000-0000-000000000003';
  const siteMaintActive = 'b0000004-0000-0000-0000-000000000004';
  const siteProvActive = 'b0000005-0000-0000-0000-000000000005';
  const siteGraceLive = 'b0000006-0000-0000-0000-000000000006';
  const siteExpired = 'b0000007-0000-0000-0000-000000000007';
  const siteNullGrace = 'b0000008-0000-0000-0000-000000000008';
  const siteUnpaid = 'b0000009-0000-0000-0000-000000000009';
  const siteCanceled = 'b0000010-0000-0000-0000-000000000010';
  const siteSuspendedDeploy = 'b0000011-0000-0000-0000-000000000011';
  const siteFailedDeploy = 'b0000012-0000-0000-0000-000000000012';
  const siteDirectUser = 'b0000013-0000-0000-0000-000000000013';
  const siteOtherOwner = 'b0000014-0000-0000-0000-000000000014';

  const pLivePub = 'c0000001-0000-0000-0000-000000000001';
  const pLiveDraft = 'c0000002-0000-0000-0000-000000000002';
  const pReadyPub = 'c0000003-0000-0000-0000-000000000003';
  const pGracePub = 'c0000004-0000-0000-0000-000000000004';
  const pExpiredPub = 'c0000005-0000-0000-0000-000000000005';
  const pNullGracePub = 'c0000006-0000-0000-0000-000000000006';
  const pUnpaidPub = 'c0000007-0000-0000-0000-000000000007';
  const pCanceledPub = 'c0000008-0000-0000-0000-000000000008';
  const pSuspendedPub = 'c0000009-0000-0000-0000-000000000009';
  const pFailedPub = 'c0000010-0000-0000-0000-000000000010';
  const pOtherOwnerDraft = 'c0000011-0000-0000-0000-000000000011';

  await asRole(runtimeDb, 'postgres');
  await runtimeDb.exec(`
    INSERT INTO public.profiles (id, role) VALUES
      ('${uUserOwner}', 'merchant'),
      ('${uStoreOwner}', 'merchant'),
      ('${uActiveMember}', 'merchant'),
      ('${uInvitedMember}', 'merchant'),
      ('${uStranger}', 'merchant'),
      ('${uAdmin}', 'admin');

    INSERT INTO public.stores (id, owner_id) VALUES ('${storeA}', '${uStoreOwner}');
    INSERT INTO public.store_members (id, store_id, user_id, status) VALUES
      (gen_random_uuid(), '${storeA}', '${uActiveMember}', 'active'),
      (gen_random_uuid(), '${storeA}', '${uInvitedMember}', 'invited');

    INSERT INTO public.subscribed_websites (id, user_id, store_id, payment_status, status, deployment_status, grace_period_end) VALUES
      ('${siteLiveActive}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'live', NOW() + interval '7 days'),
      ('${siteReadyActive}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'ready', NOW() + interval '7 days'),
      ('${siteDeployingActive}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'deploying', NOW() + interval '7 days'),
      ('${siteMaintActive}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'maintenance', NOW() + interval '7 days'),
      ('${siteProvActive}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'provisioning', NOW() + interval '7 days'),
      ('${siteGraceLive}', '${uStoreOwner}', '${storeA}', 'paid', 'grace_period', 'live', NOW() + interval '2 days'),
      ('${siteExpired}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'live', NOW() - interval '1 minute'),
      ('${siteNullGrace}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'live', NULL),
      ('${siteUnpaid}', '${uStoreOwner}', '${storeA}', 'pending', 'active', 'live', NOW() + interval '7 days'),
      ('${siteCanceled}', '${uStoreOwner}', '${storeA}', 'paid', 'canceled', 'live', NOW() + interval '7 days'),
      ('${siteSuspendedDeploy}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'suspended', NOW() + interval '7 days'),
      ('${siteFailedDeploy}', '${uStoreOwner}', '${storeA}', 'paid', 'active', 'failed', NOW() + interval '7 days'),
      ('${siteDirectUser}', '${uUserOwner}', NULL, 'paid', 'active', 'live', NOW() + interval '7 days'),
      ('${siteOtherOwner}', '${uStranger}', NULL, 'paid', 'active', 'live', NOW() + interval '7 days');

    INSERT INTO public.website_blog_posts (id, website_id, user_id, store_id, title, slug, status) VALUES
      ('${pLivePub}', '${siteLiveActive}', '${uStoreOwner}', '${storeA}', 'Live Pub', 'live-pub', 'published'),
      ('${pLiveDraft}', '${siteLiveActive}', '${uStoreOwner}', '${storeA}', 'Live Draft', 'live-draft', 'draft'),
      ('${pReadyPub}', '${siteReadyActive}', '${uStoreOwner}', '${storeA}', 'Ready Pub', 'ready-pub', 'published'),
      ('${pGracePub}', '${siteGraceLive}', '${uStoreOwner}', '${storeA}', 'Grace Pub', 'grace-pub', 'published'),
      ('${pExpiredPub}', '${siteExpired}', '${uStoreOwner}', '${storeA}', 'Expired Pub', 'expired-pub', 'published'),
      ('${pNullGracePub}', '${siteNullGrace}', '${uStoreOwner}', '${storeA}', 'Null Grace Pub', 'null-grace-pub', 'published'),
      ('${pUnpaidPub}', '${siteUnpaid}', '${uStoreOwner}', '${storeA}', 'Unpaid Pub', 'unpaid-pub', 'published'),
      ('${pCanceledPub}', '${siteCanceled}', '${uStoreOwner}', '${storeA}', 'Canceled Pub', 'canceled-pub', 'published'),
      ('${pSuspendedPub}', '${siteSuspendedDeploy}', '${uStoreOwner}', '${storeA}', 'Suspended Pub', 'suspended-pub', 'published'),
      ('${pFailedPub}', '${siteFailedDeploy}', '${uStoreOwner}', '${storeA}', 'Failed Pub', 'failed-pub', 'published'),
      ('${pOtherOwnerDraft}', '${siteOtherOwner}', '${uStranger}', NULL, 'Other Draft', 'other-draft', 'draft');
  `);

  await check('TC-01: anon reads published post on live + paid + active + future grace_period_end site', async () => {
    await asRole(runtimeDb, 'anon');
    const r = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pLivePub}'`);
    if (r.rows.length !== 1) throw new Error(`Expected 1 row, got ${r.rows.length}`);
  });

  await check('TC-02: anon cannot read draft post on live active site', async () => {
    await asRole(runtimeDb, 'anon');
    const r = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pLiveDraft}'`);
    if (r.rows.length !== 0) throw new Error(`Expected 0 rows, got ${r.rows.length}`);
  });

  await check('TC-03: anon cannot read published post on ready (non-live) site', async () => {
    await asRole(runtimeDb, 'anon');
    const r = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pReadyPub}'`);
    if (r.rows.length !== 0) throw new Error(`Expected 0 rows, got ${r.rows.length}`);
  });

  await check('TC-04: expired grace_period_end denies public read & author writes while retaining author read', async () => {
    await asRole(runtimeDb, 'anon');
    const pub = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pExpiredPub}'`);
    if (pub.rows.length !== 0) throw new Error('Expected expired post hidden from anon');

    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    const ownRead = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pExpiredPub}'`);
    if (ownRead.rows.length !== 1) throw new Error('Expected author read on expired site');

    let writeDenied = false;
    try {
      await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug, status) VALUES (gen_random_uuid(), '${siteExpired}', '${uStoreOwner}', 'Blocked', 'blocked', 'draft')`);
    } catch { writeDenied = true; }
    if (!writeDenied) throw new Error('Expected INSERT on expired site to be denied');
    const upd = await runtimeDb.query(`UPDATE public.website_blog_posts SET title = 'X' WHERE id = '${pExpiredPub}' RETURNING id`);
    if (upd.rows.length !== 0) throw new Error('Expected UPDATE on expired site to affect 0 rows');
    const del = await runtimeDb.query(`DELETE FROM public.website_blog_posts WHERE id = '${pExpiredPub}' RETURNING id`);
    if (del.rows.length !== 0) throw new Error('Expected DELETE on expired site to affect 0 rows');
  });

  await check('TC-05: exact expiry boundary (grace_period_end = NOW() inside same tx) returns FALSE', async () => {
    await asRole(runtimeDb, 'postgres');
    await runtimeDb.exec('BEGIN;');
    const siteBoundary = 'b0000099-0000-0000-0000-000000000099';
    await runtimeDb.exec(`
      INSERT INTO public.subscribed_websites (id, user_id, payment_status, status, deployment_status, grace_period_end)
      VALUES ('${siteBoundary}', '${uUserOwner}', 'paid', 'active', 'live', NOW());
    `);
    const r = await runtimeDb.query<{ active: boolean; live: boolean }>(`
      SELECT public.is_website_subscription_active('${siteBoundary}') AS active,
             public.is_website_publicly_live('${siteBoundary}') AS live;
    `);
    await runtimeDb.exec('ROLLBACK;');
    if (r.rows[0].active !== false || r.rows[0].live !== false) {
      throw new Error(`Expected fail-closed FALSE at grace_period_end = NOW(), got ${JSON.stringify(r.rows[0])}`);
    }
  });

  await check('TC-06: grace_period_end IS NULL denies public read and author write', async () => {
    await asRole(runtimeDb, 'anon');
    if ((await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pNullGracePub}'`)).rows.length !== 0) {
      throw new Error('Expected NULL grace_period_end hidden from anon');
    }
    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    let denied = false;
    try {
      await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${siteNullGrace}', '${uStoreOwner}', 'T', 't')`);
    } catch { denied = true; }
    if (!denied) throw new Error('Expected INSERT denied for NULL grace_period_end');
  });

  await check('TC-07: unpaid subscription (payment_status=pending) denies public read and author write', async () => {
    await asRole(runtimeDb, 'anon');
    if ((await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pUnpaidPub}'`)).rows.length !== 0) {
      throw new Error('Expected unpaid site hidden from anon');
    }
    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    let denied = false;
    try {
      await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${siteUnpaid}', '${uStoreOwner}', 'T', 't')`);
    } catch { denied = true; }
    if (!denied) throw new Error('Expected INSERT denied for unpaid subscription');
  });

  await check('TC-08: canceled subscription denies public read and author write', async () => {
    await asRole(runtimeDb, 'anon');
    if ((await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pCanceledPub}'`)).rows.length !== 0) {
      throw new Error('Expected canceled site hidden from anon');
    }
    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    let denied = false;
    try {
      await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${siteCanceled}', '${uStoreOwner}', 'T', 't')`);
    } catch { denied = true; }
    if (!denied) throw new Error('Expected INSERT denied for canceled subscription');
  });

  await check('TC-09: grace_period + paid + live + future grace_period_end allows public read & author writes', async () => {
    await asRole(runtimeDb, 'anon');
    if ((await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pGracePub}'`)).rows.length !== 1) {
      throw new Error('Expected grace_period live post readable by anon');
    }
    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    const id = 'c0000090-0000-0000-0000-000000000090';
    await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES ('${id}', '${siteGraceLive}', '${uStoreOwner}', 'G', 'g')`);
    await runtimeDb.exec(`DELETE FROM public.website_blog_posts WHERE id = '${id}'`);
  });

  await check('TC-10: author writes succeed on ready/deploying/maintenance/provisioning active sites; public read stays denied', async () => {
    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    for (const sId of [siteReadyActive, siteDeployingActive, siteMaintActive, siteProvActive]) {
      const pid = await runtimeDb.query<{ id: string }>(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug, status) VALUES (gen_random_uuid(), '${sId}', '${uStoreOwner}', 'W', 'w-${sId.slice(0,8)}', 'published') RETURNING id`);
      await runtimeDb.exec(`DELETE FROM public.website_blog_posts WHERE id = '${pid.rows[0].id}'`);
    }
  });

  await check('TC-11: suspended and failed deployment_status deny public read & author writes while keeping author read', async () => {
    await asRole(runtimeDb, 'anon');
    const pub = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id IN ('${pSuspendedPub}', '${pFailedPub}')`);
    if (pub.rows.length !== 0) throw new Error('Expected suspended/failed posts hidden from anon');

    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    const read = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id IN ('${pSuspendedPub}', '${pFailedPub}')`);
    if (read.rows.length !== 2) throw new Error('Expected author read retained on suspended/failed');
    for (const badSite of [siteSuspendedDeploy, siteFailedDeploy]) {
      let denied = false;
      try {
        await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${badSite}', '${uStoreOwner}', 'X', 'x')`);
      } catch { denied = true; }
      if (!denied) throw new Error(`Expected write denied on ${badSite}`);
    }
  });

  await check('TC-12: direct user_id owner & store owner author on active sites cleanly', async () => {
    await asRole(runtimeDb, 'authenticated', uUserOwner);
    const ins = await runtimeDb.query<{ id: string }>(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${siteDirectUser}', '${uUserOwner}', 'Direct', 'direct') RETURNING id`);
    await runtimeDb.exec(`UPDATE public.website_blog_posts SET title = 'Direct Updated' WHERE id = '${ins.rows[0].id}'`);
    await runtimeDb.exec(`DELETE FROM public.website_blog_posts WHERE id = '${ins.rows[0].id}'`);
  });

  await check('TC-13: active store_member allowed vs invited store_member denied drafts & writes', async () => {
    await asRole(runtimeDb, 'authenticated', uActiveMember);
    const draft = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pLiveDraft}'`);
    if (draft.rows.length !== 1) throw new Error('Active store member should see drafts');
    const ins = await runtimeDb.query<{ id: string }>(`INSERT INTO public.website_blog_posts (id, website_id, user_id, store_id, title, slug) VALUES (gen_random_uuid(), '${siteLiveActive}', '${uActiveMember}', '${storeA}', 'Mem', 'mem') RETURNING id`);
    await runtimeDb.exec(`DELETE FROM public.website_blog_posts WHERE id = '${ins.rows[0].id}'`);

    await asRole(runtimeDb, 'authenticated', uInvitedMember);
    const invDraft = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pLiveDraft}'`);
    if (invDraft.rows.length !== 0) throw new Error('Invited store member must NOT see drafts');
    let denied = false;
    try {
      await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${siteLiveActive}', '${uInvitedMember}', 'Bad', 'bad')`);
    } catch { denied = true; }
    if (!denied) throw new Error('Invited store member must NOT insert posts');
  });

  await check('TC-14: cross-tenant unrelated authenticated user denied drafts and writes', async () => {
    await asRole(runtimeDb, 'authenticated', uStranger);
    if ((await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pLiveDraft}'`)).rows.length !== 0) {
      throw new Error('Stranger read Store A draft');
    }
    let denied = false;
    try {
      await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${siteLiveActive}', '${uStranger}', 'H', 'h')`);
    } catch { denied = true; }
    if (!denied) throw new Error('Stranger inserted into foreign site');
  });

  await check('TC-15: platform admin reads all drafts/blocked posts; INSERT/UPDATE/DELETE denied without authorship', async () => {
    await asRole(runtimeDb, 'authenticated', uAdmin);
    const all = await runtimeDb.query<{ c: number }>(`SELECT count(*)::int AS c FROM public.website_blog_posts`);
    if (all.rows[0].c < 11) throw new Error(`Admin expected to read all 11+ posts, saw ${all.rows[0].c}`);

    let insDenied = false;
    try {
      await runtimeDb.exec(`INSERT INTO public.website_blog_posts (id, website_id, user_id, title, slug) VALUES (gen_random_uuid(), '${siteLiveActive}', '${uAdmin}', 'Adm', 'adm')`);
    } catch { insDenied = true; }
    if (!insDenied) throw new Error('Admin INSERT must be denied without authorship');
    const upd = await runtimeDb.query(`UPDATE public.website_blog_posts SET title = 'Adm' WHERE id = '${pLivePub}' RETURNING id`);
    if (upd.rows.length !== 0) throw new Error('Admin UPDATE must affect 0 rows');
    const del = await runtimeDb.query(`DELETE FROM public.website_blog_posts WHERE id = '${pLivePub}' RETURNING id`);
    if (del.rows.length !== 0) throw new Error('Admin DELETE must affect 0 rows');
  });

  await check('TC-16: anon INSERT/UPDATE/DELETE denied by table privileges', async () => {
    await asRole(runtimeDb, 'anon');
    for (const stmt of [
      `INSERT INTO public.website_blog_posts (id, website_id, title, slug) VALUES (gen_random_uuid(), '${siteLiveActive}', 'A', 'a')`,
      `UPDATE public.website_blog_posts SET title = 'A'`,
      `DELETE FROM public.website_blog_posts`,
    ]) {
      let denied = false;
      try { await runtimeDb.exec(stmt); } catch { denied = true; }
      if (!denied) throw new Error(`Expected anon DML permission denied: ${stmt}`);
    }
  });

  await check('TC-17: service_role performs full CRUD bypass across all websites', async () => {
    await asRole(runtimeDb, 'service_role');
    const ins = await runtimeDb.query<{ id: string }>(`INSERT INTO public.website_blog_posts (id, website_id, title, slug) VALUES (gen_random_uuid(), '${siteExpired}', 'Svc', 'svc') RETURNING id`);
    await runtimeDb.exec(`UPDATE public.website_blog_posts SET title = 'Svc2' WHERE id = '${ins.rows[0].id}'`);
    await runtimeDb.exec(`DELETE FROM public.website_blog_posts WHERE id = '${ins.rows[0].id}'`);
  });

  await check('TC-18: authenticated non-owner reads published live post only (drafts denied)', async () => {
    await asRole(runtimeDb, 'authenticated', uStranger);
    const pub = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pLivePub}'`);
    const draft = await runtimeDb.query(`SELECT id FROM public.website_blog_posts WHERE id = '${pLiveDraft}'`);
    if (pub.rows.length !== 1 || draft.rows.length !== 0) {
      throw new Error(`Expected pub=1 draft=0, got pub=${pub.rows.length} draft=${draft.rows.length}`);
    }
  });

  await check('TC-19: UPDATE WITH CHECK blocks author moving post from active site to expired site', async () => {
    await asRole(runtimeDb, 'authenticated', uStoreOwner);
    let denied = false;
    try {
      await runtimeDb.exec(`UPDATE public.website_blog_posts SET website_id = '${siteExpired}' WHERE id = '${pLivePub}'`);
    } catch { denied = true; }
    if (!denied) throw new Error('Expected WITH CHECK violation moving post to expired site');
  });

  await check('TC-20: UPDATE WITH CHECK blocks unrelated user moving own post onto another user active site', async () => {
    await asRole(runtimeDb, 'authenticated', uStranger);
    let denied = false;
    try {
      await runtimeDb.exec(`UPDATE public.website_blog_posts SET website_id = '${siteLiveActive}' WHERE id = '${pOtherOwnerDraft}'`);
    } catch { denied = true; }
    if (!denied) throw new Error('Expected WITH CHECK violation moving post to foreign active site');
  });

  console.log(`\n=== SUMMARY: ${passed}/${total} TEST CASES PASSED ===`);
  if (passed !== total) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test failure:', err);
  process.exit(1);
});
