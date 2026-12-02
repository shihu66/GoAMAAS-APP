-- ==============================================================================
-- ADDITIVE MIGRATION: Add remaining missing columns to website_blog_posts
-- Safe, forward-only, non-destructive migration for production Supabase
-- Note: author_name was already applied previously.
-- ==============================================================================

ALTER TABLE IF EXISTS public.website_blog_posts
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES public.stores(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS excerpt TEXT,
  ADD COLUMN IF NOT EXISTS cover_image_url TEXT,
  ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS author_name TEXT;

-- Notify PostgREST schema cache reload
NOTIFY pgrst, 'reload schema';
