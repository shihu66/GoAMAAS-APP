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

export interface CategoryScopeMatchOptions {
  /**
   * When true (dashboard / store-wide product catalog), legacy `product.category`
   * text fallback only matches categories whose store & website scope are
   * compatible with the product (so a legacy NULL-website product or Website B
   * product will not match a Website A-only category by name). Explicit
   * `categoryIds` / `categoryId` / `categorySlug` matches are always preserved
   * so existing assignments are never silently hidden.
   */
  enforceLegacyScope?: boolean;
}

export function isProductCompatibleWithCategory(
  product: { storeId?: string | null; websiteId?: string | null } | null | undefined,
  category: Pick<ProductCategory, 'storeId' | 'websiteId'> | null | undefined
): boolean {
  if (!product || !category) return false;
  const prodStoreId = String(product.storeId || '').trim();
  const catStoreId = String(category.storeId || '').trim();
  if (prodStoreId && catStoreId && prodStoreId !== catStoreId) {
    return false;
  }
  const catWebsiteId = String(category.websiteId || '').trim();
  if (!catWebsiteId) {
    return true;
  }
  const prodWebsiteId = String(product.websiteId || '').trim();
  return Boolean(prodWebsiteId) && prodWebsiteId === catWebsiteId;
}

function isLegacyTextCompatibleWithCategory(
  product: { storeId?: string | null; websiteId?: string | null },
  category: Pick<ProductCategory, 'storeId' | 'websiteId'>,
  enforceLegacyScope = false
): boolean {
  if (enforceLegacyScope) {
    return isProductCompatibleWithCategory(product, category);
  }
  const prodStoreId = String(product.storeId || '').trim();
  const catStoreId = String(category.storeId || '').trim();
  if (prodStoreId && catStoreId && prodStoreId !== catStoreId) {
    return false;
  }
  const prodWebsiteId = String(product.websiteId || '').trim();
  const catWebsiteId = String(category.websiteId || '').trim();
  if (prodWebsiteId && catWebsiteId && prodWebsiteId !== catWebsiteId) {
    return false;
  }
  return true;
}

export function getCategoryScopeLabel(
  category: Pick<ProductCategory, 'websiteId'> | null | undefined,
  websites: Array<{
    id: string;
    businessName?: string;
    subdomain?: string;
    fullDomainUrl?: string;
  }> = []
): string {
  const siteId = String(category?.websiteId || '').trim();
  if (!siteId) return 'Store-level';
  const site = (websites || []).find((w) => w.id === siteId);
  if (!site) return 'Website-only';
  return site.businessName || site.subdomain || site.fullDomainUrl || 'Website-only';
}

export function partitionCategoriesByProductCompatibility(
  categoryIds: string[] | null | undefined,
  categories: ProductCategory[],
  productWebsiteId?: string | null,
  productStoreId?: string | null
): {
  compatibleIds: string[];
  incompatibleIds: string[];
  compatibleCategories: ProductCategory[];
  incompatibleCategories: ProductCategory[];
} {
  const cleanIds = Array.from(
    new Set((categoryIds || []).map((id) => String(id || '').trim()).filter(Boolean))
  );
  const catById = new Map((categories || []).map((c) => [c.id, c]));
  const compatibleIds: string[] = [];
  const incompatibleIds: string[] = [];
  const compatibleCategories: ProductCategory[] = [];
  const incompatibleCategories: ProductCategory[] = [];

  for (const cid of cleanIds) {
    const cat = catById.get(cid);
    if (!cat) {
      compatibleIds.push(cid);
      continue;
    }
    if (
      isProductCompatibleWithCategory(
        { storeId: productStoreId, websiteId: productWebsiteId },
        cat
      )
    ) {
      compatibleIds.push(cid);
      compatibleCategories.push(cat);
    } else {
      incompatibleIds.push(cid);
      incompatibleCategories.push(cat);
    }
  }

  return {
    compatibleIds,
    incompatibleIds,
    compatibleCategories,
    incompatibleCategories,
  };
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

function splitLegacyCategoryNames(rawCategory?: string | null): string[] {
  return String(rawCategory || '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      const lower = part.toLowerCase();
      return (
        part.length > 0 &&
        lower !== UNCATEGORIZED_LABEL.toLowerCase() &&
        lower !== 'general'
      );
    });
}

export function resolveAllProductCategoryMatches(
  product: {
    storeId?: string | null;
    websiteId?: string | null;
    categoryId?: string | null;
    categoryIds?: string[] | null;
    category?: string | null;
    categorySlug?: string | null;
    categorySlugs?: string[] | null;
  },
  categories: ProductCategory[],
  options?: CategoryScopeMatchOptions
): ProductCategory[] {
  if (!product || !Array.isArray(categories) || categories.length === 0) return [];

  const matched: ProductCategory[] = [];
  const seenIds = new Set<string>();
  const addCat = (cat?: ProductCategory) => {
    if (cat && !seenIds.has(cat.id)) {
      seenIds.add(cat.id);
      matched.push(cat);
    }
  };

  const prodCatIds = Array.isArray(product.categoryIds)
    ? product.categoryIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  for (const cid of prodCatIds) {
    addCat(categories.find((c) => c.id === cid));
  }

  const prodCatId = String(product.categoryId || '').trim();
  if (prodCatId) {
    addCat(categories.find((c) => c.id === prodCatId));
  }

  const prodSlugs = Array.isArray(product.categorySlugs)
    ? product.categorySlugs.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)
    : [];
  for (const slug of prodSlugs) {
    addCat(categories.find((c) => c.slug.toLowerCase() === slug));
  }

  const prodSlug = String(product.categorySlug || '').trim().toLowerCase();
  if (prodSlug) {
    addCat(categories.find((c) => c.slug.toLowerCase() === prodSlug));
  }

  if (matched.length === 0 && prodCatIds.length === 0 && !prodCatId) {
    const enforceScope = Boolean(options?.enforceLegacyScope);
    const prodWebsiteId = String(product.websiteId || '').trim();
    for (const token of splitLegacyCategoryNames(product.category)) {
      const tokenLower = token.toLowerCase();
      const candidates = categories.filter(
        (c) =>
          c.name.trim().toLowerCase() === tokenLower &&
          isLegacyTextCompatibleWithCategory(product, c, enforceScope)
      );
      if (candidates.length === 0) continue;
      // Prefer exact website-scoped match before store-level fallback
      const preferred =
        (prodWebsiteId ? candidates.find((c) => c.websiteId === prodWebsiteId) : undefined) ||
        candidates.find((c) => !c.websiteId) ||
        candidates[0];
      addCat(preferred);
    }
  }

  return matched;
}

export function resolveProductCategoryMatch(
  product: {
    storeId?: string | null;
    websiteId?: string | null;
    categoryId?: string | null;
    categoryIds?: string[] | null;
    category?: string | null;
    categorySlug?: string | null;
    categorySlugs?: string[] | null;
  },
  categories: ProductCategory[],
  options?: CategoryScopeMatchOptions
): ProductCategory | null {
  const all = resolveAllProductCategoryMatches(product, categories, options);
  return all[0] || null;
}

export function doesProductBelongToCategory(
  product: {
    storeId?: string | null;
    websiteId?: string | null;
    categoryId?: string | null;
    categoryIds?: string[] | null;
    category?: string | null;
    categorySlug?: string | null;
    categorySlugs?: string[] | null;
  },
  targetCategory: ProductCategory,
  options?: CategoryScopeMatchOptions
): boolean {
  if (!product || !targetCategory) return false;
  const prodCatIds = Array.isArray(product.categoryIds)
    ? product.categoryIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  if (prodCatIds.includes(targetCategory.id)) {
    return true;
  }
  const prodCatId = String(product.categoryId || '').trim();
  if (prodCatId && prodCatId === targetCategory.id) {
    return true;
  }
  const prodSlugs = Array.isArray(product.categorySlugs)
    ? product.categorySlugs.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)
    : [];
  if (prodSlugs.includes(targetCategory.slug.toLowerCase())) {
    return true;
  }
  const prodSlug = String(product.categorySlug || '').trim().toLowerCase();
  if (prodSlug && prodSlug === targetCategory.slug.toLowerCase()) {
    return true;
  }
  if (Array.isArray(product.categoryIds) && product.categoryIds.length === 0 && !prodCatId) {
    return false;
  }
  if (!isLegacyTextCompatibleWithCategory(product, targetCategory, Boolean(options?.enforceLegacyScope))) {
    return false;
  }
  const targetNameLower = targetCategory.name.trim().toLowerCase();
  return splitLegacyCategoryNames(product.category).some(
    (token) => token.toLowerCase() === targetNameLower
  );
}

export function countProductsPerCategory(
  categories: ProductCategory[],
  products: Array<{
    storeId?: string | null;
    websiteId?: string | null;
    categoryId?: string | null;
    categoryIds?: string[] | null;
    category?: string | null;
    categorySlug?: string | null;
    isVisible?: boolean;
  }>,
  options?: { visibleOnly?: boolean; enforceLegacyScope?: boolean }
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const cat of categories || []) {
    counts.set(cat.id, 0);
  }
  for (const prod of products || []) {
    if (!prod) continue;
    if (options?.visibleOnly && prod.isVisible === false) continue;
    for (const cat of categories || []) {
      if (doesProductBelongToCategory(prod, cat, { enforceLegacyScope: options?.enforceLegacyScope })) {
        counts.set(cat.id, (counts.get(cat.id) || 0) + 1);
      }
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
    id?: string | null;
    productId?: string | null;
    categoryId?: string | null;
    categoryIds?: string[] | null;
    category?: string | null;
    categorySlug?: string | null;
    categorySlugs?: string[] | null;
    isVisible?: boolean;
  }
>(
  products: T[],
  activeCategory: ProductCategory | null
): T[] {
  const source = !activeCategory
    ? products || []
    : !activeCategory.isActive
    ? []
    : (products || []).filter((prod) => doesProductBelongToCategory(prod, activeCategory));

  const seenIds = new Set<string>();
  const deduped: T[] = [];
  for (const item of source) {
    if (!item) continue;
    const key = String(item.productId || item.id || '').trim();
    if (key) {
      if (seenIds.has(key)) continue;
      seenIds.add(key);
    }
    deduped.push(item);
  }
  return deduped;
}

export function getProductCategoryDisplayLabel(
  product: {
    categoryId?: string | null;
    categoryIds?: string[] | null;
    category?: string | null;
    categorySlug?: string | null;
    categorySlugs?: string[] | null;
  },
  categories: ProductCategory[],
  options?: { includeInactive?: boolean; fallbackLabel?: string }
): string {
  const allMatches = resolveAllProductCategoryMatches(product, categories);
  if (allMatches.length > 0) {
    const visibleMatches = options?.includeInactive
      ? allMatches
      : allMatches.filter((c) => c.isActive);
    if (visibleMatches.length === 0) {
      return options?.fallbackLabel ?? '';
    }
    return visibleMatches.map((c) => c.name).join(', ');
  }
  const prodCatIds = Array.isArray(product.categoryIds) ? product.categoryIds.filter(Boolean) : [];
  if (prodCatIds.length > 0 || String(product.categoryId || '').trim()) {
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
  deletedCategory: Pick<ProductCategory, 'id' | 'name' | 'slug'> &
    Partial<Pick<ProductCategory, 'storeId' | 'websiteId'>>,
  fallbackCategory = UNCATEGORIZED_LABEL,
  remainingCategories?: ProductCategory[],
  options?: CategoryScopeMatchOptions
): {
  updatedProducts: any[];
  affectedProductIds: string[];
} {
  const affectedProductIds: string[] = [];
  const targetNameLower = String(deletedCategory.name || '').trim().toLowerCase();
  const targetStoreId = String(deletedCategory.storeId || '').trim();
  const remainingById = new Map((remainingCategories || []).map((c) => [c.id, c]));

  const updatedProducts = (products || []).map((prod) => {
    const prodStoreId = String(prod?.storeId || '').trim();
    if (targetStoreId && prodStoreId && prodStoreId !== targetStoreId) {
      return prod;
    }

    const existingIds: string[] = Array.isArray(prod.categoryIds)
      ? prod.categoryIds.map((id: unknown) => String(id || '')).filter(Boolean)
      : prod.categoryId
      ? [String(prod.categoryId)]
      : [];
    const filteredIds = existingIds.filter((id: string) => id !== deletedCategory.id);
    const matchesById = Boolean(
      prod.categoryId === deletedCategory.id ||
        existingIds.includes(deletedCategory.id)
    );
    const legacyTokens = splitLegacyCategoryNames(prod.category);
    const matchesByLegacyName =
      existingIds.length === 0 &&
      targetNameLower.length > 0 &&
      isLegacyTextCompatibleWithCategory(
        prod,
        { storeId: targetStoreId, websiteId: deletedCategory.websiteId },
        Boolean(options?.enforceLegacyScope)
      ) &&
      legacyTokens.some((token) => token.toLowerCase() === targetNameLower);

    if (!matchesById && !matchesByLegacyName) {
      return prod;
    }

    affectedProductIds.push(prod.id);
    const newCategoryIds: string[] = filteredIds;
    const newCategoryId = newCategoryIds[0] || undefined;

    let newCategory = fallbackCategory;
    if (newCategoryIds.length > 0) {
      const resolvedNames = newCategoryIds
        .map((cid: string) => remainingById.get(cid)?.name)
        .filter((name: string | undefined): name is string => Boolean(name && name.trim()));
      if (resolvedNames.length > 0) {
        newCategory = resolvedNames.join(', ');
      } else {
        const remainingTokens = legacyTokens.filter(
          (token) => token.toLowerCase() !== targetNameLower
        );
        newCategory = remainingTokens.length > 0 ? remainingTokens.join(', ') : fallbackCategory;
      }
    } else if (matchesByLegacyName) {
      const remainingTokens = legacyTokens.filter(
        (token) => token.toLowerCase() !== targetNameLower
      );
      newCategory = remainingTokens.length > 0 ? remainingTokens.join(', ') : fallbackCategory;
    }

    return {
      ...prod,
      categoryId: newCategoryId,
      categoryIds: newCategoryIds,
      category: newCategory,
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
