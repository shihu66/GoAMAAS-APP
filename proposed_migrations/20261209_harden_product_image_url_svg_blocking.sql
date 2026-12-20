-- ==============================================================================
-- ADDITIVE SECURITY MIGRATION DRAFT: Harden Product image_url Validation
-- Blocks data:image/svg+xml, non-raster data: URIs, .svg/.svgz URLs, and
-- control-character / whitespace obfuscated executable URI schemes inside
-- public.validate_product_website_scope().
--
-- IMPORTANT SAFETY NOTICE:
-- - Review pre-existing rows before applying in Staging/Production (see Section 0
--   audit comment below).
-- - This file is an unapplied migration draft. Database protection is NOT active
--   on Staging or Production until manually applied and verified.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- Optional Pre-Apply Read-Only Audit Query (run separately if inspecting data):
-- SELECT id, store_id, image_url
-- FROM public.products
-- WHERE image_url IS NOT NULL
--   AND pg_catalog.btrim(image_url) <> ''
--   AND (
--     pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(image_url), '[[:cntrl:][:space:]]+', '', 'g')) LIKE 'data:image/svg%'
--     OR pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(image_url), '[[:cntrl:][:space:]]+', '', 'g')) ~ '\.svgz?([?#]|$)'
--     OR (
--       pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(image_url), '[[:cntrl:][:space:]]+', '', 'g')) LIKE 'data:%'
--       AND pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(image_url), '[[:cntrl:][:space:]]+', '', 'g')) !~ '^data:image/(png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=]+$'
--     )
--   );
-- ------------------------------------------------------------------------------

DO $_preflight_$
BEGIN
  IF pg_catalog.to_regclass('public.products') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.products table does not exist.';
  END IF;
  IF pg_catalog.to_regclass('public.subscribed_websites') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.subscribed_websites table does not exist.';
  END IF;
  IF pg_catalog.to_regclass('public.stores') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.stores table does not exist.';
  END IF;
END $_preflight_$;

CREATE OR REPLACE FUNCTION public.validate_product_website_scope()
RETURNS trigger AS $$
DECLARE
  v_site_store_id UUID;
  v_site_user_id UUID;
  v_store_owner_id UUID;
  v_clean_img TEXT;
  v_norm_img TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.store_id IS DISTINCT FROM OLD.store_id THEN
    RAISE EXCEPTION 'Access denied: Cannot reassign store_id or transfer records between stores.';
  END IF;

  IF NEW.image_url IS NOT NULL THEN
    v_clean_img := pg_catalog.btrim(NEW.image_url);
    IF v_clean_img <> '' THEN
      v_norm_img := pg_catalog.lower(
        pg_catalog.regexp_replace(v_clean_img, '[[:cntrl:][:space:]]+', '', 'g')
      );

      IF pg_catalog.left(v_norm_img, 2) = '//'
         OR pg_catalog.left(v_norm_img, 2) = '/\'
         OR pg_catalog.left(v_norm_img, 1) = '\'
         OR v_norm_img LIKE 'javascript:%'
         OR v_norm_img LIKE 'vbscript:%'
         OR v_norm_img LIKE 'file:%'
         OR v_norm_img LIKE 'blob:%'
         OR v_norm_img LIKE 'data:image/svg%'
         OR v_norm_img LIKE 'data:text/%'
         OR v_norm_img ~ '\.svgz?([?#]|$)' THEN
        RAISE EXCEPTION 'Invalid image_url: Unsafe URI scheme or SVG image content is not permitted.';
      END IF;

      IF v_norm_img LIKE 'data:%'
         AND v_norm_img !~ '^data:image/(png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=]+$' THEN
        RAISE EXCEPTION 'Invalid image_url: Only raster PNG, JPEG, WebP, GIF, or AVIF base64 data URIs are permitted.';
      END IF;

      IF v_norm_img ~ '^[a-z][a-z0-9+.-]*:'
         AND v_norm_img !~ '^(https?://|data:image/(png|jpeg|jpg|webp|gif|avif);base64,)' THEN
        RAISE EXCEPTION 'Invalid image_url: Unsafe URI scheme is not permitted.';
      END IF;
    END IF;
  END IF;

  IF NEW.website_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT sw.store_id, sw.user_id
  INTO v_site_store_id, v_site_user_id
  FROM public.subscribed_websites sw
  WHERE sw.id = NEW.website_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid website_id: Subscribed website record does not exist.';
  END IF;

  IF v_site_user_id IS NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied: Cannot link product to an unowned website record.';
  END IF;

  IF v_site_store_id IS NOT NULL AND v_site_store_id = NEW.store_id THEN
    RETURN NEW;
  END IF;

  SELECT s.owner_id
  INTO v_store_owner_id
  FROM public.stores s
  WHERE s.id = NEW.store_id;

  IF v_site_store_id IS NULL AND v_store_owner_id IS NOT NULL AND v_store_owner_id = v_site_user_id THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Access denied: Cannot link product to a website belonging to a different tenant or store.';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

REVOKE ALL ON FUNCTION public.validate_product_website_scope() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_product_website_scope() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_product_website_scope() TO service_role;

DROP TRIGGER IF EXISTS trg_validate_product_website_scope ON public.products;
CREATE TRIGGER trg_validate_product_website_scope
  BEFORE INSERT OR UPDATE OF store_id, website_id, image_url ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_website_scope();

-- Post-update security invariant verification
DO $_verify_$
DECLARE
  v_has_secure_search_path BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'validate_product_website_scope'
      AND p.prosecdef = true
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) cfg
        WHERE cfg LIKE 'search_path=pg_catalog%'
      )
  ) INTO v_has_secure_search_path;

  IF NOT v_has_secure_search_path THEN
    RAISE EXCEPTION 'Security invariant check failed: validate_product_website_scope() lacks SECURITY DEFINER with pg_catalog-first search_path.';
  END IF;

  IF has_function_privilege('anon', 'public.validate_product_website_scope()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.validate_product_website_scope()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Security invariant check failed: anon/authenticated must not hold EXECUTE on validate_product_website_scope().';
  END IF;
END $_verify_$;

COMMIT;

-- ==============================================================================
-- SAFE ROLLBACK GUIDANCE (manual execution only if an urgent rollback is required)
-- ==============================================================================
-- To revert strictly to the previous 20261029 trigger behavior without dropping
-- tenant/store isolation or store_id protection:
--
-- BEGIN;
-- CREATE OR REPLACE FUNCTION public.validate_product_website_scope()
-- RETURNS trigger AS $$
-- DECLARE
--   v_site_store_id UUID;
--   v_site_user_id UUID;
--   v_store_owner_id UUID;
--   v_clean_img TEXT;
-- BEGIN
--   IF TG_OP = 'UPDATE' AND NEW.store_id IS DISTINCT FROM OLD.store_id THEN
--     RAISE EXCEPTION 'Access denied: Cannot reassign store_id or transfer records between stores.';
--   END IF;
--   IF NEW.image_url IS NOT NULL THEN
--     v_clean_img := pg_catalog.lower(pg_catalog.btrim(NEW.image_url));
--     IF v_clean_img LIKE 'javascript:%'
--        OR v_clean_img LIKE 'vbscript:%'
--        OR v_clean_img LIKE 'data:text/%' THEN
--       RAISE EXCEPTION 'Invalid image_url: Unsafe URI scheme is not permitted.';
--     END IF;
--   END IF;
--   IF NEW.website_id IS NULL THEN
--     RETURN NEW;
--   END IF;
--   SELECT sw.store_id, sw.user_id INTO v_site_store_id, v_site_user_id
--   FROM public.subscribed_websites sw WHERE sw.id = NEW.website_id;
--   IF NOT FOUND THEN
--     RAISE EXCEPTION 'Invalid website_id: Subscribed website record does not exist.';
--   END IF;
--   IF v_site_user_id IS NULL AND NOT public.is_admin() THEN
--     RAISE EXCEPTION 'Access denied: Cannot link product to an unowned website record.';
--   END IF;
--   IF v_site_store_id IS NOT NULL AND v_site_store_id = NEW.store_id THEN
--     RETURN NEW;
--   END IF;
--   SELECT s.owner_id INTO v_store_owner_id FROM public.stores s WHERE s.id = NEW.store_id;
--   IF v_site_store_id IS NULL AND v_store_owner_id IS NOT NULL AND v_store_owner_id = v_site_user_id THEN
--     RETURN NEW;
--   END IF;
--   RAISE EXCEPTION 'Access denied: Cannot link product to a website belonging to a different tenant or store.';
-- END;
-- $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;
-- REVOKE ALL ON FUNCTION public.validate_product_website_scope() FROM PUBLIC;
-- REVOKE ALL ON FUNCTION public.validate_product_website_scope() FROM anon, authenticated;
-- GRANT EXECUTE ON FUNCTION public.validate_product_website_scope() TO service_role;
-- COMMIT;
