import { ProductCategory, WebsiteProductItem } from '../types';
import { sanitizeImageUrl } from './security';

export const UNCATEGORIZED_LABEL = 'Uncategorized';
export const CATEGORY_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_CATEGORY_NAME_LENGTH = 120;
export const MAX_CATEGORY_SLUG_LENGTH = 80;
export const MAX_CATEGORY_DESCRIPTION_LENGTH = 500;

export type CategoryScopedProductLike = Pick<
  any,
  'id' | 'category' | 'categoryId' | 'status' | 'isVisible'
> & {
  categorySlug?: string;
};

export interface StorefrontCategorySummary {
  category: ProductCategory;
  productCount: number;
}

export function slugifyCategoryName(input: string): string {
  const normalized = String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_CATEGORY_SLUG_LENGTH)
    .replace(/-+$/g, '');

  return normalized || 'category';
}

export function isValidCategorySlug(slug: string): boolean {
  const clean = String(slug || '').trim().toLowerCase();
  return (
    clean.length >= 1 &&
    clean.length <= MAX_CATEGORY_SLUG_LENGTH &&
    CATEGORY_SLUG_REGEX.test(clean)
  );
}

export function normalizeManualCategorySlug(input: string): string {
  return String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_CATEGORY_SLUG_LENGTH)
    .replace(/-+$/g, '');
}

export function ensureUniqueCategorySlug(
  desiredNameOrSlug: string,
  existingCategories: ProductCategory[],
  options?: {
    storeId?: string;
    excludeCategoryId?: string;
    treatAsRawSlug?: boolean;
  }
): string {
  const baseSlug = options?.treatAsRawSlug
    ? normalizeManualCategorySlug(desiredNameOrSlug) || slugifyCategoryName(desiredNameOrSlug)
    : slugifyCategoryName(desiredNameOrSlug);

  const takenSlugs = new Set(
    (existingCategories || [])
      .filter((cat) => {
        if (!cat) return false;
        if (options?.excludeCategoryId && cat.id === options.excludeCategoryId) return false;
        if (options?.storeId && cat.storeId && cat.storeId !== options.storeId) return false;
        return true;
      })
      .map((cat) => String(cat.slug || '').trim().toLowerCase())
      .filter(Boolean)
  );

  if (!takenSlugs.has(baseSlug)) {
    return baseSlug;
  }

  let suffix = 2;
  while (suffix < 1000) {
    const suffixStr = `-${suffix}`;
    const trimmedBase = baseSlug.slice(0, Math.max(1, MAX_CATEGORY_SLUG_LENGTH - suffixStr.length)).replace(/-+$/g, '');
    const candidate = `${trimmedBase}${suffixStr}`;
    if (!takenSlugs.has(candidate)) {
      return candidate;
    }
    suffix += 1;
  }

  return `${baseSlug.slice(0, 64)}-${Date.now().toString(36)}`;
}

export function sanitizeCategoryImageUrl(rawUrl?: string | null): string | undefined {
  const safe = sanitizeImageUrl(rawUrl);
  return safe || undefined;
}

export function validateProductCategoryInput(
  input: {
    name?: string;
    slug?: string;
    description?: string;
    imageUrl?: string | null;
    sortOrder?: number;
  },
  existingCategories: ProductCategory[],
  options?: {
    storeId?: string;
    excludeCategoryId?: string;
  }
): {
  valid: boolean;
  error?: string;
  normalized: {
    name: string;
    slug: string;
    description: string;
    imageUrl?: string;
    sortOrder: number;
  };
} {
  const name = String(input.name || '').trim().slice(0, MAX_CATEGORY_NAME_LENGTH);
  if (!name) {
    return {
      valid: false,
      error: 'Category name is required.',
      normalized: { name: '', slug: '', description: '', sortOrder: 0 },
    };
  }

  const rawSlugInput = typeof input.slug === 'string' && input.slug.trim() ? input.slug.trim() : '';
  const candidateSlug = rawSlugInput
    ? normalizeManualCategorySlug(rawSlugInput)
    : slugifyCategoryName(name);

  if (!isValidCategorySlug(candidateSlug)) {
    return {
      valid: false,
      error: 'Category slug must use lowercase letters, numbers, and hyphens only.',
      normalized: { name, slug: candidateSlug, description: '', sortOrder: 0 },
    };
  }

  const duplicateSlug = (existingCategories || []).some((cat) => {
    if (!cat) return false;
    if (options?.excludeCategoryId && cat.id === options.excludeCategoryId) return false;
    if (options?.storeId && cat.storeId && cat.storeId !== options.storeId) return false;
    return String(cat.slug || '').trim().toLowerCase() === candidateSlug;
  });

  if (duplicateSlug) {
    return {
      valid: false,
      error: `The slug "/category/${candidateSlug}" is already used by another category in this store.`,
      normalized: { name, slug: candidateSlug, description: '', sortOrder: 0 },
    };
  }

  const rawImg = typeof input.imageUrl === 'string' ? input.imageUrl.trim() : '';
  const sanitizedImg = rawImg ? sanitizeCategoryImageUrl(rawImg) : undefined;
  if (rawImg && !sanitizedImg) {
    return {
      valid: false,
      error: 'Invalid category image URL. Please upload PNG, JPG, WebP, GIF, or AVIF or provide a valid https:// URL.',
      normalized: { name, slug: candidateSlug, description: '', sortOrder: 0 },
    };
  }

  const description = String(input.description || '').trim().slice(0, MAX_CATEGORY_DESCRIPTION_LENGTH);
  const sortOrder =
    typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
      ? Math.max(0, Math.trunc(input.sortOrder))
      : 0;

  return {
    valid: true,
    normalized: {
      name,
      slug: candidateSlug,
      description,
      imageUrl: sanitizedImg,
      sortOrder,
    },
  };
}

export function normalizeProductCategory(
  raw: any,
  fallbackStoreId = ''
): ProductCategory | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  const name = String(raw.name || '').trim();
  const storeId = String(raw.storeId ?? raw.store_id ?? fallbackStoreId ?? '').trim();
  if (!id || !name) return null;

  const rawSlug = String(raw.slug || '').trim().toLowerCase();
  const slug = isValidCategorySlug(rawSlug) ? rawSlug : slugifyCategoryName(name);
  const websiteRaw = raw.websiteId ?? raw.website_id;
  const websiteId =
    typeof websiteRaw === 'string' && websiteRaw.trim().length > 0 ? websiteRaw.trim() : undefined;
  const imageUrl = sanitizeCategoryImageUrl(raw.imageUrl ?? raw.image_url);
  const rawOrder = raw.sortOrder ?? raw.sort_order;
  const sortOrder =
    typeof rawOrder === 'number' && Number.isFinite(rawOrder) ? Math.max(0, Math.trunc(rawOrder)) : 0;
  const isActive =
    raw.isActive !== undefined
      ? Boolean(raw.isActive)
      : raw.is_active !== undefined
      ? Boolean(raw.is_active)
      : true;
  const nowIso = new Date().toISOString();

  return {
    id,
    storeId,
    ...(websiteId ? { websiteId } : {}),
    name: name.slice(0, MAX_CATEGORY_NAME_LENGTH),
    slug,
    description:
      typeof raw.description === 'string'
        ? raw.description.trim().slice(0, MAX_CATEGORY_DESCRIPTION_LENGTH)
        : '',
    ...(imageUrl ? { imageUrl } : {}),
    sortOrder,
    isActive,
    createdAt: String(raw.createdAt ?? raw.created_at ?? nowIso),
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? nowIso),
  };
}

export function sortProductCategories(categories: ProductCategory[]): ProductCategory[] {
  return [...(categories || [])].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return (a.name || '').localeCompare(b.name || '');
  });
}

export function sanitizeCategoriesForTenant(
  rawCategories: unknown,
  options?: {
    storeId?: string;
    websiteId?: string;
    activeOnly?: boolean;
  }
): ProductCategory[] {
  if (!Array.isArray(rawCategories)) return [];
  const cleanStoreId = (options?.storeId || '').trim();
  const cleanWebsiteId = (options?.websiteId || '').trim();
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  const result: ProductCategory[] = [];

  for (const raw of rawCategories) {
    const cat = normalizeProductCategory(raw, cleanStoreId);
    if (!cat) continue;
    if (options?.activeOnly && !cat.isActive) continue;
    if (cleanStoreId && cat.storeId && cat.storeId !== cleanStoreId) continue;
    if (cleanWebsiteId && cat.websiteId && cat.websiteId !== cleanWebsiteId) continue;
    if (seenIds.has(cat.id)) continue;
    const slugKey = `${cat.storeId || cleanStoreId}:${cat.slug}`;
    if (seenSlugs.has(slugKey)) continue;
    seenIds.add(cat.id);
    seenSlugs.add(slugKey);
    result.push(cat);
  }

  return sortProductCategories(result);
}

export function resolveProductCategoryMatch(
  product: {
    categoryId?: string | null;
    category?: string | null;
    categorySlug?: string | null;
  },
  categories: ProductCategory[]
): ProductCategory | null {
  if (!product || !Array.isArray(categories) || categories.length === 0) return null;

  const prodCatId = String(product.categoryId || '').trim();
  if (prodCatId) {
    const byId = categories.find((c) => c.id === prodCatId);
    if (byId) return byId;
    return null;
  }

  const prodSlug = String(product.categorySlug || '').trim().toLowerCase();
  if (prodSlug) {
    const bySlug = categories.find((c) => c.slug.toLowerCase() === prodSlug);
    if (bySlug) return bySlug;
  }

  const prodName = String(product.category || '').trim().toLowerCase();
  if (prodName && prodName !== UNCATEGORIZED_LABEL.toLowerCase() && prodName !== 'general') {
    const byName = categories.find((c) => c.name.trim().toLowerCase() === prodName);
    if (byName) return byName;
  }

  return null;
}

export function doesProductBelongToCategory(
  product: {
    categoryId?: string | null;
    category?: string | null;
    categorySlug?: string | null;
  },
  targetCategory: ProductCategory
): boolean {
  if (!product || !targetCategory) return false;
  const prodCatId = String(product.categoryId || '').trim();
  if (prodCatId) {
    return prodCatId === targetCategory.id;
  }
  const prodSlug = String(product.categorySlug || '').trim().toLowerCase();
  if (prodSlug && prodSlug === targetCategory.slug.toLowerCase()) {
    return true;
  }
  const prodName = String(product.category || '').trim().toLowerCase();
  return Boolean(prodName && prodName === targetCategory.name.trim().toLowerCase());
}

export function countProductsPerCategory(
  categories: ProductCategory[],
  products: Array<{
    categoryId?: string | null;
    category?: string | null;
    categorySlug?: string | null;
    isVisible?: boolean;
  }>,
  options?: { visibleOnly?: boolean }
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const cat of categories || []) {
    counts.set(cat.id, 0);
  }
  for (const prod of products || []) {
    if (!prod) continue;
    if (options?.visibleOnly && prod.isVisible === false) continue;
    const matched = resolveProductCategoryMatch(prod, categories);
    if (matched) {
      counts.set(matched.id, (counts.get(matched.id) || 0) + 1);
    }
  }
  return counts;
}

export function buildStorefrontCategorySummaries(params: {
  categories?: ProductCategory[];
  products: WebsiteProductItem[];
  storeId?: string;
  websiteId?: string;
}): StorefrontCategorySummary[] {
  const scopedActive = sanitizeCategoriesForTenant(params.categories || [], {
    storeId: params.storeId,
    websiteId: params.websiteId,
    activeOnly: true,
  });

  if (scopedActive.length === 0) return [];

  const visibleProducts = (params.products || []).filter(
    (p) => p && p.isVisible !== false && String(p.name || '').trim().length > 0
  );

  const counts = countProductsPerCategory(scopedActive, visibleProducts, { visibleOnly: true });

  return scopedActive
    .map((category) => ({
      category,
      productCount: counts.get(category.id) || 0,
    }))
    .filter((entry) => entry.productCount > 0);
}

export function filterProductsByStorefrontCategory<
  T extends {
    categoryId?: string | null;
    category?: string | null;
    categorySlug?: string | null;
    isVisible?: boolean;
  }
>(
  products: T[],
  activeCategory: ProductCategory | null
): T[] {
  if (!activeCategory) return products;
  if (!activeCategory.isActive) return [];
  return (products || []).filter((prod) => doesProductBelongToCategory(prod, activeCategory));
}

export function getProductCategoryDisplayLabel(
  product: {
    categoryId?: string | null;
    category?: string | null;
    categorySlug?: string | null;
  },
  categories: ProductCategory[],
  options?: { includeInactive?: boolean; fallbackLabel?: string }
): string {
  const matched = resolveProductCategoryMatch(product, categories);
  if (matched) {
    if (!options?.includeInactive && !matched.isActive) {
      return options?.fallbackLabel ?? '';
    }
    return matched.name;
  }
  if (String(product.categoryId || '').trim()) {
    return options?.fallbackLabel ?? UNCATEGORIZED_LABEL;
  }
  const rawCat = String(product.category || '').trim();
  if (!rawCat || rawCat.toLowerCase() === 'uncategorized' || rawCat.toLowerCase() === 'general') {
    return options?.fallbackLabel ?? UNCATEGORIZED_LABEL;
  }
  return rawCat;
}

export function detachDeletedCategoryFromProducts(
  products: any[],
  deletedCategory: Pick<ProductCategory, 'id' | 'name' | 'slug'>,
  fallbackCategory = UNCATEGORIZED_LABEL
): {
  updatedProducts: any[];
  affectedProductIds: string[];
} {
  const affectedProductIds: string[] = [];
  const targetNameLower = String(deletedCategory.name || '').trim().toLowerCase();

  const updatedProducts = (products || []).map((prod) => {
    const matchesById = Boolean(prod.categoryId && prod.categoryId === deletedCategory.id);
    const matchesByLegacyName =
      !prod.categoryId &&
      targetNameLower.length > 0 &&
      String(prod.category || '').trim().toLowerCase() === targetNameLower;

    if (!matchesById && !matchesByLegacyName) {
      return prod;
    }

    affectedProductIds.push(prod.id);
    return {
      ...prod,
      categoryId: undefined,
      category: fallbackCategory,
    };
  });

  return { updatedProducts, affectedProductIds };
}

export function buildStorefrontCategoryPath(params: {
  basePath?: string;
  slug?: string | null;
}): string {
  const cleanBase = (params.basePath || '').replace(/\/+$/, '');
  const cleanSlug = (params.slug || '').trim().toLowerCase();
  if (!cleanSlug) {
    return `${cleanBase || ''}/#services`.replace(/^\/+#/, '/#') || '#services';
  }
  return `${cleanBase}/category/${encodeURIComponent(cleanSlug)}`;
}
