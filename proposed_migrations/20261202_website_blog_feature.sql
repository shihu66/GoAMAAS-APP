-- ==============================================================================
-- GoAMAAS Forward-Only Migration: Optional Website Blog Section & Blog Posts
-- Target File: proposed_migrations/20261202_website_blog_feature.sql
--
-- Purpose:
--   1. Creates public.website_blog_posts to store per-website blog articles
--      (title, slug, category, content, cover_image_url, status, published_at).
--   2. Enforces strict multi-tenant RLS & ownership validation triggers so only
--      authorized website owners/store managers/admins can write, while public
--      visitors can only read published posts of live paid websites.
--   3. Updates public.get_published_website_by_subdomain(TEXT) to include
--      'blogConfig' and published 'blogPosts' on public storefront resolution.
--   4. Extends Storage asset reference scanning and deletion-reservation guards
--      so blog cover images are safely protected from premature deletion.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Create public.website_blog_posts table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.website_blog_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  store_id UUID REFERENCES public.stores(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  content TEXT NOT NULL DEFAULT '',
  cover_image_url TEXT,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT website_blog_posts_title_nonempty CHECK (pg_catalog.btrim(title) <> ''),
  CONSTRAINT website_blog_posts_slug_nonempty CHECK (pg_catalog.btrim(slug) <> ''),
  CONSTRAINT website_blog_posts_unique_website_slug UNIQUE (website_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_website_blog_posts_website_status
  ON public.website_blog_posts (website_id, status, published_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_website_blog_posts_user_id
  ON public.website_blog_posts (user_id);

-- ------------------------------------------------------------------------------
-- 2. Integrity & Tenant-Scope Validation Trigger
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_website_blog_post_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_site RECORD;
  v_clean_img TEXT;
  v_active_role TEXT;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');

  IF TG_OP = 'UPDATE' THEN
    IF NEW.website_id IS DISTINCT FROM OLD.website_id THEN
      RAISE EXCEPTION 'Access denied: Cannot transfer a blog post to another website.';
    END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Access denied: Cannot alter blog post ownership.';
    END IF;
  END IF;

  NEW.title := pg_catalog.btrim(COALESCE(NEW.title, ''));
  IF NEW.title = '' THEN
    RAISE EXCEPTION 'Blog post title is required.';
  END IF;

  NEW.slug := pg_catalog.lower(pg_catalog.btrim(COALESCE(NEW.slug, '')));
  IF NEW.slug = '' THEN
    NEW.slug := pg_catalog.regexp_replace(pg_catalog.lower(NEW.title), '[^a-z0-9]+', '-', 'g');
    NEW.slug := pg_catalog.btrim(NEW.slug, '-');
    IF NEW.slug = '' THEN
      NEW.slug := 'post-' || pg_catalog.substr(COALESCE(NEW.id::TEXT, pg_catalog.gen_random_uuid()::TEXT), 1, 8);
    END IF;
  END IF;

  NEW.category := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(NEW.category, '')), ''), 'General');
  NEW.content := COALESCE(NEW.content, '');

  IF NEW.cover_image_url IS NOT NULL THEN
    NEW.cover_image_url := NULLIF(pg_catalog.btrim(NEW.cover_image_url), '');
    IF NEW.cover_image_url IS NOT NULL THEN
      v_clean_img := pg_catalog.lower(NEW.cover_image_url);
      IF v_clean_img LIKE 'javascript:%'
         OR v_clean_img LIKE 'vbscript:%'
         OR v_clean_img LIKE 'blob:%'
         OR v_clean_img LIKE 'file:%'
         OR v_clean_img LIKE 'data:text/%'
         OR v_clean_img LIKE 'data:image/svg%' THEN
        RAISE EXCEPTION 'Invalid cover_image_url: Unsafe URI scheme is not permitted.';
      END IF;
    END IF;
  END IF;

  SELECT sw.id, sw.user_id, sw.store_id
  INTO v_site
  FROM public.subscribed_websites sw
  WHERE sw.id = NEW.website_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid website_id: Target website does not exist.';
  END IF;

  IF NEW.store_id IS NULL AND v_site.store_id IS NOT NULL THEN
    NEW.store_id := v_site.store_id;
  END IF;

  IF TG_OP = 'INSERT'
     AND v_active_role <> 'service_role'
     AND current_user <> 'service_role'
     AND NOT public.is_admin() THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required to create blog posts.';
    END IF;
    IF v_site.user_id IS DISTINCT FROM auth.uid()
       AND (v_site.store_id IS NULL OR NOT public.can_manage_store(v_site.store_id)) THEN
      RAISE EXCEPTION 'Access denied: You do not have permission to add blog posts to this website.';
    END IF;
    NEW.user_id := COALESCE(v_site.user_id, auth.uid());
  END IF;

  IF NEW.status = 'published' THEN
    NEW.published_at := COALESCE(NEW.published_at, NOW());
  ELSE
    NEW.published_at := NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.created_at := COALESCE(NEW.created_at, NOW());
  ELSE
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.updated_at := NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_website_blog_post_scope ON public.website_blog_posts;
CREATE TRIGGER trg_validate_website_blog_post_scope
  BEFORE INSERT OR UPDATE ON public.website_blog_posts
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_website_blog_post_scope();

-- ------------------------------------------------------------------------------
-- 3. Row-Level Security Policies
-- ------------------------------------------------------------------------------
ALTER TABLE public.website_blog_posts ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'website_blog_posts'
  ) LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.website_blog_posts', r.policyname);
  END LOOP;
END $$;

-- Owners, store team members, and admins can view all draft & published posts for their websites
CREATE POLICY "Blog posts owner read policy"
  ON public.website_blog_posts FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR (store_id IS NOT NULL AND public.can_access_store(store_id))
    OR EXISTS (
      SELECT 1
      FROM public.subscribed_websites sw
      WHERE sw.id = website_id
        AND (
          sw.user_id = auth.uid()
          OR (sw.store_id IS NOT NULL AND public.can_access_store(sw.store_id))
        )
    )
    OR public.is_admin()
  );

-- Helper checks only whether a website is publicly live & paid without exposing subscribed_websites rows
CREATE OR REPLACE FUNCTION public.is_website_publicly_live(p_website_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.subscribed_websites sw
    WHERE sw.id = p_website_id
      AND sw.deployment_status = 'live'
      AND sw.payment_status = 'paid'
      AND sw.status IN ('active', 'grace_period')
      AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW())
  );
$$;

REVOKE ALL ON FUNCTION public.is_website_publicly_live(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_website_publicly_live(UUID) TO anon, authenticated, service_role;

-- Public visitors and logged-in shoppers can ONLY read published posts of live, paid websites
CREATE POLICY "Blog posts public published read policy"
  ON public.website_blog_posts FOR SELECT
  TO anon, authenticated
  USING (
    status = 'published'
    AND public.is_website_publicly_live(website_id)
  );

CREATE POLICY "Blog posts owner insert policy"
  ON public.website_blog_posts FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      user_id = auth.uid()
      OR public.is_admin()
    )
    AND EXISTS (
      SELECT 1
      FROM public.subscribed_websites sw
      WHERE sw.id = website_id
        AND (
          sw.user_id = auth.uid()
          OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id))
          OR public.is_admin()
        )
    )
  );

CREATE POLICY "Blog posts owner update policy"
  ON public.website_blog_posts FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.subscribed_websites sw
      WHERE sw.id = website_id
        AND (
          sw.user_id = auth.uid()
          OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id))
          OR public.is_admin()
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.subscribed_websites sw
      WHERE sw.id = website_id
        AND (
          sw.user_id = auth.uid()
          OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id))
          OR public.is_admin()
        )
    )
  );

CREATE POLICY "Blog posts owner delete policy"
  ON public.website_blog_posts FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.subscribed_websites sw
      WHERE sw.id = website_id
        AND (
          sw.user_id = auth.uid()
          OR (sw.store_id IS NOT NULL AND public.can_manage_store(sw.store_id))
          OR public.is_admin()
        )
    )
  );

CREATE POLICY "Blog posts service role policy"
  ON public.website_blog_posts FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.website_blog_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.website_blog_posts TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.website_blog_posts TO authenticated;
GRANT ALL ON TABLE public.website_blog_posts TO service_role;

-- ------------------------------------------------------------------------------
-- 4. Update get_published_website_by_subdomain(TEXT) to project blogConfig & blogPosts
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_published_website_by_subdomain(p_subdomain TEXT)
RETURNS JSONB AS $$
DECLARE
  v_clean_subdomain TEXT;
  v_site public.subscribed_websites%ROWTYPE;
  v_effective_status TEXT;
  v_visible_products JSONB := '[]'::jsonb;
  v_published_blog_posts JSONB := '[]'::jsonb;
  v_has_db_products BOOLEAN := false;
  v_config_items JSONB;
BEGIN
  v_clean_subdomain := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_subdomain, '')));

  IF v_clean_subdomain = '' OR v_clean_subdomain !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$' OR pg_catalog.length(v_clean_subdomain) < 3 THEN
    RETURN jsonb_build_object(
      'found', false,
      'message', 'Invalid subdomain parameter.'
    );
  END IF;

  SELECT *
  INTO v_site
  FROM public.subscribed_websites
  WHERE pg_catalog.lower(pg_catalog.btrim(subdomain)) = v_clean_subdomain
    AND deployment_status = 'live'
    AND payment_status = 'paid'
    AND status IN ('active', 'grace_period')
    AND (grace_period_end IS NULL OR grace_period_end >= NOW())
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'subdomain', v_clean_subdomain,
      'message', 'Website not found or is currently not published.'
    );
  END IF;

  v_effective_status := CASE
    WHEN v_site.status = 'grace_period' THEN 'grace_period'
    WHEN v_site.current_period_end IS NOT NULL AND v_site.current_period_end < NOW() THEN 'grace_period'
    ELSE v_site.status
  END;

  -- Check whether merchant has linked products in public.products for this website
  SELECT EXISTS (
    SELECT 1
    FROM public.products p
    WHERE p.website_id = v_site.id
  ) INTO v_has_db_products;

  IF v_has_db_products THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id::text,
          'productId', p.id::text,
          'name', p.name,
          'price', '৳' || pg_catalog.btrim(pg_catalog.to_char(COALESCE(p.price, 0), 'FM999,999,990.##')),
          'priceNumeric', COALESCE(p.price, 0),
          'description', COALESCE(p.description, ''),
          'imageUrl', NULLIF(pg_catalog.btrim(COALESCE(p.image_url, '')), ''),
          'category', COALESCE(p.category, 'General'),
          'isVisible', true
        )
        ORDER BY COALESCE(p.sort_order, 0) ASC, p.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_visible_products
    FROM public.products p
    WHERE p.website_id = v_site.id
      AND COALESCE(p.status, 'active') = 'active'
      AND COALESCE(p.is_visible, true) = true;
  ELSE
    v_config_items := COALESCE(v_site.config->'servicesOrProducts', v_site.config->'items', '[]'::jsonb);
    IF jsonb_typeof(v_config_items) = 'array' THEN
      SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
      INTO v_visible_products
      FROM jsonb_array_elements(v_config_items) AS elem
      WHERE CASE
        WHEN jsonb_typeof(elem->'isVisible') = 'boolean' THEN (elem->>'isVisible')::boolean
        ELSE true
      END;
    END IF;
  END IF;

  -- Collect published blog posts for this website (empty array when none exist)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', bp.id::text,
        'websiteId', bp.website_id::text,
        'title', bp.title,
        'slug', bp.slug,
        'category', bp.category,
        'content', bp.content,
        'coverImageUrl', NULLIF(pg_catalog.btrim(COALESCE(bp.cover_image_url, '')), ''),
        'status', bp.status,
        'publishedAt', bp.published_at,
        'createdAt', bp.created_at
      )
      ORDER BY COALESCE(bp.published_at, bp.created_at) DESC, bp.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_published_blog_posts
  FROM public.website_blog_posts bp
  WHERE bp.website_id = v_site.id
    AND bp.status = 'published';

  RETURN jsonb_build_object(
    'found', true,
    'site', jsonb_build_object(
      'id', v_site.id::text,
      'subdomain', v_site.subdomain,
      'fullDomainUrl', v_site.subdomain || '.amaas.xyz',
      'businessName', v_site.business_name,
      'niche', v_site.niche,
      'nicheLabel', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_site.config->>'nicheLabel', '')), ''), v_site.template_name, 'Business Storefront'),
      'templateId', COALESCE(v_site.template_id, v_site.config->>'templateId', 'tpl-modern-business'),
      'templateName', COALESCE(v_site.template_name, 'Modern Executive'),
      'brandColor', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_site.config->>'brandColor', v_site.config->>'primaryColor', '')), ''), '#2563EB'),
      'logoUrl', NULLIF(pg_catalog.btrim(COALESCE(v_site.config->>'logoUrl', '')), ''),
      'heroImageUrl', NULLIF(pg_catalog.btrim(COALESCE(v_site.config->>'heroImageUrl', '')), ''),
      'headline', COALESCE(v_site.config->>'headline', 'Welcome to our official website'),
      'subheadline', COALESCE(v_site.config->>'subheadline', ''),
      'heroCtaText', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_site.config->>'heroCtaText', v_site.config->>'ctaText', '')), ''), 'Contact Us'),
      'heroCtaLink', COALESCE(v_site.config->>'heroCtaLink', v_site.config->>'ctaLink', ''),
      'secondaryCtaText', COALESCE(v_site.config->>'secondaryCtaText', ''),
      'secondaryCtaLink', COALESCE(v_site.config->>'secondaryCtaLink', ''),
      'bannerImageUrl', NULLIF(pg_catalog.btrim(COALESCE(v_site.config->>'bannerImageUrl', '')), ''),
      'bannerTitle', COALESCE(v_site.config->>'bannerTitle', ''),
      'bannerSubtitle', COALESCE(v_site.config->>'bannerSubtitle', ''),
      'bannerCtaText', COALESCE(v_site.config->>'bannerCtaText', ''),
      'bannerCtaLink', COALESCE(v_site.config->>'bannerCtaLink', ''),
      'aboutText', COALESCE(v_site.config->>'aboutText', ''),
      'phone', COALESCE(v_site.config->>'phone', ''),
      'email', COALESCE(v_site.config->>'email', ''),
      'address', COALESCE(v_site.config->>'address', ''),
      'whatsappNumber', COALESCE(v_site.config->>'whatsappNumber', v_site.config->>'whatsapp', v_site.config->>'phone', ''),
      'servicesOrProducts', v_visible_products,
      'blogConfig', CASE
        WHEN jsonb_typeof(v_site.config->'blogConfig') = 'object' THEN v_site.config->'blogConfig'
        ELSE NULL
      END,
      'blogPosts', v_published_blog_posts,
      'socialLinks', COALESCE(v_site.config->'socialLinks', '{}'::jsonb),
      'customLinks', CASE
        WHEN jsonb_typeof(v_site.config->'customLinks') = 'array' THEN v_site.config->'customLinks'
        ELSE '[]'::jsonb
      END,
      'sections', CASE
        WHEN jsonb_typeof(v_site.config->'sections') = 'array' THEN v_site.config->'sections'
        ELSE '[]'::jsonb
      END,
      'themeSettings', CASE
        WHEN jsonb_typeof(v_site.config->'themeSettings') = 'object' THEN v_site.config->'themeSettings'
        ELSE '{}'::jsonb
      END,
      'customDomain', NULLIF(pg_catalog.btrim(COALESCE(v_site.config->>'customDomain', '')), ''),
      'deploymentStatus', v_site.deployment_status,
      'subscriptionStatus', v_effective_status,
      'status', v_effective_status,
      'sslStatus', 'active'
    )
  );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

REVOKE ALL ON FUNCTION public.get_published_website_by_subdomain(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_published_website_by_subdomain(TEXT) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Keep Permanent Delete Storage Asset Scanning & Reservation Guards in Sync
--    (Only updates when permanent-deletion helper functions are present)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF pg_catalog.to_regprocedure('public.find_surviving_website_asset_references(text[],uuid,uuid[],uuid)') IS NOT NULL
     AND pg_catalog.to_regprocedure('public.extract_website_asset_path(text)') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.find_surviving_website_asset_references(
        p_candidate_paths TEXT[],
        p_exclude_website_id UUID DEFAULT NULL,
        p_exclude_product_ids UUID[] DEFAULT ARRAY[]::UUID[],
        p_exclude_store_id UUID DEFAULT NULL
      )
      RETURNS TEXT[]
      LANGUAGE plpgsql
      STABLE
      SECURITY INVOKER
      SET search_path = pg_catalog, public, pg_temp
      AS $inner$
      DECLARE
        v_norm_candidates TEXT[];
        v_excl_prod_ids UUID[] := COALESCE(p_exclude_product_ids, ARRAY[]::UUID[]);
        v_ref_paths_lower TEXT[] := ARRAY[]::TEXT[];
        v_matched TEXT[] := ARRAY[]::TEXT[];
        v_ticket_matches TEXT[];
        v_blog_matches TEXT[];
      BEGIN
        SELECT COALESCE(
          pg_catalog.array_agg(DISTINCT pg_catalog.lower(pg_catalog.btrim(c))),
          ARRAY[]::TEXT[]
        )
        INTO v_norm_candidates
        FROM pg_catalog.unnest(COALESCE(p_candidate_paths, ARRAY[]::TEXT[])) AS c
        WHERE NULLIF(pg_catalog.btrim(COALESCE(c, '')), '') IS NOT NULL;

        IF COALESCE(pg_catalog.array_length(v_norm_candidates, 1), 0) = 0 THEN
          RETURN ARRAY[]::TEXT[];
        END IF;

        -- 1. Surviving public.products across ALL stores/merchants
        SELECT COALESCE(
          pg_catalog.array_cat(
            v_ref_paths_lower,
            COALESCE(
              (
                SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(p.image_url)))
                FROM public.products p
                WHERE NOT (p.id = ANY(v_excl_prod_ids))
                  AND (p_exclude_store_id IS NULL OR p.store_id IS DISTINCT FROM p_exclude_store_id)
                  AND public.extract_website_asset_path(p.image_url) IS NOT NULL
                  AND pg_catalog.lower(public.extract_website_asset_path(p.image_url)) = ANY(v_norm_candidates)
              ),
              ARRAY[]::TEXT[]
            )
          ),
          ARRAY[]::TEXT[]
        ) INTO v_ref_paths_lower;

        -- 2. Surviving public.subscribed_websites across ALL merchants/stores
        SELECT COALESCE(
          pg_catalog.array_cat(
            v_ref_paths_lower,
            COALESCE(
              (
                SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(rp))
                FROM public.subscribed_websites sw
                CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(sw.config)) AS rp
                WHERE (p_exclude_website_id IS NULL OR sw.id IS DISTINCT FROM p_exclude_website_id)
                  AND sw.config IS NOT NULL
                  AND pg_catalog.lower(rp) = ANY(v_norm_candidates)
              ),
              ARRAY[]::TEXT[]
            )
          ),
          ARRAY[]::TEXT[]
        ) INTO v_ref_paths_lower;

        -- 3. Surviving public.orders across ALL surviving stores
        SELECT COALESCE(
          pg_catalog.array_cat(
            v_ref_paths_lower,
            COALESCE(
              (
                SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(op))
                FROM public.orders o
                CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(o.items)) AS op
                WHERE (p_exclude_store_id IS NULL OR o.store_id IS DISTINCT FROM p_exclude_store_id)
                  AND o.items IS NOT NULL
                  AND pg_catalog.lower(op) = ANY(v_norm_candidates)
              ),
              ARRAY[]::TEXT[]
            )
          ),
          ARRAY[]::TEXT[]
        ) INTO v_ref_paths_lower;

        -- 4. Surviving public.stores
        SELECT COALESCE(
          pg_catalog.array_cat(
            v_ref_paths_lower,
            COALESCE(
              (
                SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(u)))
                FROM public.stores s
                CROSS JOIN LATERAL pg_catalog.unnest(ARRAY[
                  pg_catalog.to_jsonb(s)->>'logo_url',
                  pg_catalog.to_jsonb(s)->>'banner_url'
                ]) AS u
                WHERE (p_exclude_store_id IS NULL OR s.id IS DISTINCT FROM p_exclude_store_id)
                  AND public.extract_website_asset_path(u) IS NOT NULL
                  AND pg_catalog.lower(public.extract_website_asset_path(u)) = ANY(v_norm_candidates)
              ),
              ARRAY[]::TEXT[]
            )
          ),
          ARRAY[]::TEXT[]
        ) INTO v_ref_paths_lower;

        -- 5. Surviving public.profiles
        SELECT COALESCE(
          pg_catalog.array_cat(
            v_ref_paths_lower,
            COALESCE(
              (
                SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url')))
                FROM public.profiles pr
                WHERE public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url') IS NOT NULL
                  AND pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url')) = ANY(v_norm_candidates)
              ),
              ARRAY[]::TEXT[]
            )
          ),
          ARRAY[]::TEXT[]
        ) INTO v_ref_paths_lower;

        -- 6. Surviving public.support_tickets
        IF pg_catalog.to_regclass('public.support_tickets') IS NOT NULL THEN
          EXECUTE $sql$
            SELECT COALESCE(
              pg_catalog.array_agg(DISTINCT pg_catalog.lower(tp)),
              ARRAY[]::TEXT[]
            )
            FROM public.support_tickets st
            CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(st.messages)) AS tp
            WHERE st.messages IS NOT NULL
              AND pg_catalog.lower(tp) = ANY($1)
          $sql$
          INTO v_ticket_matches
          USING v_norm_candidates;

          v_ref_paths_lower := pg_catalog.array_cat(v_ref_paths_lower, COALESCE(v_ticket_matches, ARRAY[]::TEXT[]));
        END IF;

        -- 7. Surviving public.website_blog_posts
        IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
          EXECUTE $sql$
            SELECT COALESCE(
              pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(wbp.cover_image_url))),
              ARRAY[]::TEXT[]
            )
            FROM public.website_blog_posts wbp
            WHERE ($1 IS NULL OR wbp.website_id IS DISTINCT FROM $1)
              AND public.extract_website_asset_path(wbp.cover_image_url) IS NOT NULL
              AND pg_catalog.lower(public.extract_website_asset_path(wbp.cover_image_url)) = ANY($2)
          $sql$
          INTO v_blog_matches
          USING p_exclude_website_id, v_norm_candidates;

          v_ref_paths_lower := pg_catalog.array_cat(v_ref_paths_lower, COALESCE(v_blog_matches, ARRAY[]::TEXT[]));
        END IF;

        SELECT COALESCE(
          pg_catalog.array_agg(DISTINCT c ORDER BY c),
          ARRAY[]::TEXT[]
        )
        INTO v_matched
        FROM pg_catalog.unnest(COALESCE(p_candidate_paths, ARRAY[]::TEXT[])) AS c
        WHERE pg_catalog.lower(pg_catalog.btrim(COALESCE(c, ''))) = ANY(COALESCE(v_ref_paths_lower, ARRAY[]::TEXT[]));

        RETURN v_matched;
      END;
      $inner$;
    $fn$;

    REVOKE ALL ON FUNCTION public.find_surviving_website_asset_references(TEXT[], UUID, UUID[], UUID) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.find_surviving_website_asset_references(TEXT[], UUID, UUID[], UUID) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.find_surviving_website_asset_references(TEXT[], UUID, UUID[], UUID) TO service_role;
  END IF;
END $$;

COMMIT;
