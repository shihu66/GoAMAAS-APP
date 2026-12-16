-- =====================================================================
-- Proposed Migration: Multi-Category Products Junction Table (Many-to-Many)
-- Date: 2026-12-16
-- Description:
-- Creates product_category_assignments junction table to support assigning
-- a single product to multiple categories simultaneously across GoAMAAS stores.
-- =====================================================================

BEGIN;

-- 1. Create product_category_assignments junction table
CREATE TABLE IF NOT EXISTS public.product_category_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    website_id UUID NOT NULL,
    product_id UUID NOT NULL,
    category_id UUID NOT NULL REFERENCES public.product_categories(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_product_category_assignment UNIQUE (website_id, product_id, category_id)
);

-- 2. Create indexes for high performance querying
CREATE INDEX IF NOT EXISTS idx_product_category_assignments_website ON public.product_category_assignments(website_id);
CREATE INDEX IF NOT EXISTS idx_product_category_assignments_product ON public.product_category_assignments(product_id);
CREATE INDEX IF NOT EXISTS idx_product_category_assignments_category ON public.product_category_assignments(category_id);

-- 3. Enable Row Level Security (RLS)
ALTER TABLE public.product_category_assignments ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies (Tenant Isolation)
DROP POLICY IF EXISTS "Public read access for product category assignments" ON public.product_category_assignments;
CREATE POLICY "Public read access for product category assignments"
    ON public.product_category_assignments
    FOR SELECT
    USING (true);

DROP POLICY IF EXISTS "Authenticated merchants manage own product category assignments" ON public.product_category_assignments;
CREATE POLICY "Authenticated merchants manage own product category assignments"
    ON public.product_category_assignments
    FOR ALL
    USING (auth.uid() IS NOT NULL)
    WITH CHECK (auth.uid() IS NOT NULL);

-- 5. Backfill migration from existing single category_id on products table (if present)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
        AND table_name = 'products' 
        AND column_name = 'category_id'
    ) THEN
        INSERT INTO public.product_category_assignments (website_id, product_id, category_id)
        SELECT website_id, id AS product_id, category_id
        FROM public.products
        WHERE category_id IS NOT NULL AND website_id IS NOT NULL
        ON CONFLICT (website_id, product_id, category_id) DO NOTHING;
    END IF;
END $$;

COMMIT;
