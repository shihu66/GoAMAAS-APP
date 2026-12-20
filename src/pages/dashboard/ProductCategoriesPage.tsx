import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { Product, ProductCategory } from '../../types';
import {
  countProductsPerCategory,
  doesProductBelongToCategory,
  ensureUniqueCategorySlug,
  getCategoryScopeLabel,
  isProductCompatibleWithCategory,
  normalizeManualCategorySlug,
  resolveAllProductCategoryMatches,
  slugifyCategoryName,
  sortProductCategories,
  validateProductCategoryInput,
  UNCATEGORIZED_LABEL,
} from '../../lib/productCategories';
import {
  Tags,
  Plus,
  Search,
  Edit,
  Trash2,
  ArrowUp,
  ArrowDown,
  Camera,
  X,
  Loader2,
  Eye,
  EyeOff,
  Package,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Check,
  FolderPlus,
  MinusCircle,
  Globe,
  Store,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';

export const ProductCategoriesPage: React.FC = () => {
  const {
    products,
    productCategories,
    isCategoriesLoading,
    subscribedWebsites,
    activeStore,
    addProductCategory,
    updateProductCategory,
    deleteProductCategory,
    updateProduct,
    batchUpdateProductCategoryAssignments,
    uploadWebsiteAsset,
    showToast,
  } = useApp();
  const { lang } = useLanguage();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [scopeFilter, setScopeFilter] = useState<string>('all');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<ProductCategory | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProductCategory | null>(null);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [sortOrder, setSortOrder] = useState<number>(0);
  const [isActive, setIsActive] = useState<boolean>(true);
  const [scopeWebsiteId, setScopeWebsiteId] = useState<string>('');

  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Category Assigned Products Modal State
  const [selectedCategoryForProducts, setSelectedCategoryForProducts] = useState<ProductCategory | null>(null);
  const [productsModalTab, setProductsModalTab] = useState<'all' | 'assigned' | 'available'>('all');
  const [productsModalSearch, setProductsModalSearch] = useState('');
  const [selectedProductIdsForBulk, setSelectedProductIdsForBulk] = useState<string[]>([]);
  const [isBulkOperating, setIsBulkOperating] = useState(false);

  const storeId = activeStore?.id || '';
  const storeWebsites = useMemo(() => {
    if (!storeId) return subscribedWebsites;
    const matched = subscribedWebsites.filter((w) => !w.storeId || w.storeId === storeId);
    return matched.length > 0 ? matched : subscribedWebsites;
  }, [subscribedWebsites, storeId]);
  const primaryWebsite = storeWebsites[0] || null;

  const storeCategories = useMemo(() => {
    const scoped = productCategories.filter(
      (cat) => !storeId || !cat.storeId || cat.storeId === storeId
    );
    return sortProductCategories(scoped);
  }, [productCategories, storeId]);

  const storeProducts = useMemo(() => {
    if (!storeId) return products;
    return products.filter((p) => !p.storeId || p.storeId === storeId);
  }, [products, storeId]);

  const categoryProductCounts = useMemo(
    () => countProductsPerCategory(storeCategories, storeProducts, { enforceLegacyScope: true }),
    [storeCategories, storeProducts]
  );

  const { categorizedTotalCount, uncategorizedCount } = useMemo(() => {
    const categorizedIds = new Set<string>();
    for (const prod of storeProducts) {
      if (storeCategories.some((cat) => doesProductBelongToCategory(prod, cat, { enforceLegacyScope: true }))) {
        categorizedIds.add(prod.id);
      }
    }
    const categorized = categorizedIds.size;
    return {
      categorizedTotalCount: categorized,
      uncategorizedCount: Math.max(0, storeProducts.length - categorized),
    };
  }, [storeCategories, storeProducts]);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return storeCategories.filter((cat) => {
      if (statusFilter === 'active' && !cat.isActive) return false;
      if (statusFilter === 'disabled' && cat.isActive) return false;
      if (scopeFilter === 'store' && cat.websiteId) return false;
      if (scopeFilter !== 'all' && scopeFilter !== 'store' && cat.websiteId !== scopeFilter) return false;
      if (!q) return true;
      return (
        cat.name.toLowerCase().includes(q) ||
        cat.slug.toLowerCase().includes(q) ||
        (cat.description || '').toLowerCase().includes(q)
      );
    });
  }, [storeCategories, search, statusFilter, scopeFilter]);

  const openCreateModal = () => {
    const nextOrder =
      storeCategories.reduce((max, c) => Math.max(max, c.sortOrder || 0), -1) + 1;
    setEditingCategory(null);
    setName('');
    setSlug('');
    setSlugManuallyEdited(false);
    setDescription('');
    setImageUrl('');
    setSortOrder(nextOrder);
    setIsActive(true);
    setScopeWebsiteId('');
    setImageUploadError(null);
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (cat: ProductCategory) => {
    setEditingCategory(cat);
    setName(cat.name);
    setSlug(cat.slug);
    setSlugManuallyEdited(true);
    setDescription(cat.description || '');
    setImageUrl(cat.imageUrl || '');
    setSortOrder(cat.sortOrder ?? 0);
    setIsActive(cat.isActive);
    setScopeWebsiteId(cat.websiteId || '');
    setImageUploadError(null);
    setFormError(null);
    setIsModalOpen(true);
  };

  const openAssignedProductsModal = (cat: ProductCategory) => {
    setSelectedCategoryForProducts(cat);
    setProductsModalTab('all');
    setProductsModalSearch('');
    setSelectedProductIdsForBulk([]);
  };

  const closeAssignedProductsModal = () => {
    setSelectedCategoryForProducts(null);
    setSelectedProductIdsForBulk([]);
    setProductsModalSearch('');
  };

  const activeCategoryForProducts = useMemo(() => {
    if (!selectedCategoryForProducts) return null;
    return (
      storeCategories.find((c) => c.id === selectedCategoryForProducts.id) ||
      selectedCategoryForProducts
    );
  }, [storeCategories, selectedCategoryForProducts]);

  const modalAssignedProducts = useMemo(() => {
    if (!activeCategoryForProducts) return [];
    return storeProducts.filter((p) =>
      doesProductBelongToCategory(p, activeCategoryForProducts, { enforceLegacyScope: true })
    );
  }, [storeProducts, activeCategoryForProducts]);

  const modalAvailableProducts = useMemo(() => {
    if (!activeCategoryForProducts) return [];
    return storeProducts.filter(
      (p) =>
        !doesProductBelongToCategory(p, activeCategoryForProducts, { enforceLegacyScope: true }) &&
        isProductCompatibleWithCategory(p, activeCategoryForProducts)
    );
  }, [storeProducts, activeCategoryForProducts]);

  const modalIncompatibleCount = useMemo(() => {
    if (!activeCategoryForProducts || !activeCategoryForProducts.websiteId) return 0;
    return storeProducts.filter(
      (p) =>
        !doesProductBelongToCategory(p, activeCategoryForProducts, { enforceLegacyScope: true }) &&
        !isProductCompatibleWithCategory(p, activeCategoryForProducts)
    ).length;
  }, [storeProducts, activeCategoryForProducts]);

  const activeModalList =
    productsModalTab === 'all'
      ? storeProducts
      : productsModalTab === 'assigned'
      ? modalAssignedProducts
      : modalAvailableProducts;

  const filteredModalProducts = useMemo(() => {
    const q = productsModalSearch.trim().toLowerCase();
    if (!q) return activeModalList;
    return activeModalList.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.category && p.category.toLowerCase().includes(q))
    );
  }, [activeModalList, productsModalSearch]);

  const getProductAssignedCategoryIds = (prod: Product): string[] => {
    if (Array.isArray(prod.categoryIds) && prod.categoryIds.length === 0 && !prod.categoryId) {
      return [];
    }
    const validStoreCatIdSet = new Set(storeCategories.map((c) => c.id));
    const rawIds =
      Array.isArray(prod.categoryIds) && prod.categoryIds.length > 0
        ? prod.categoryIds.filter((id) => Boolean(id) && (validStoreCatIdSet.size === 0 || validStoreCatIdSet.has(id)))
        : prod.categoryId && (validStoreCatIdSet.size === 0 || validStoreCatIdSet.has(prod.categoryId))
        ? [prod.categoryId]
        : [];
    const matchedIds = resolveAllProductCategoryMatches(prod, storeCategories, {
      enforceLegacyScope: true,
    }).map((c) => c.id);
    return Array.from(new Set([...rawIds, ...matchedIds]));
  };

  const buildUpdatedCategoryFields = (nextCategoryIds: string[]) => {
    const cleanIds = Array.from(new Set(nextCategoryIds.filter(Boolean)));
    const matchedCats = storeCategories.filter((c) => cleanIds.includes(c.id));
    const categoryLabel =
      matchedCats.length > 0
        ? matchedCats.map((c) => c.name).join(', ')
        : UNCATEGORIZED_LABEL;
    return {
      categoryIds: cleanIds,
      categoryId: cleanIds[0] || undefined,
      category: categoryLabel,
    };
  };

  const handleAssignProductToCategory = async (prod: Product, cat: ProductCategory) => {
    if (!isProductCompatibleWithCategory(prod, cat)) {
      const catScope = getCategoryScopeLabel(cat, storeWebsites);
      showToast(
        `"${prod.name}" cannot be added to website-only category "${cat.name}" (${catScope}). Link the product to ${catScope} or use a store-level category.`,
        'warning'
      );
      return;
    }
    const existingIds = getProductAssignedCategoryIds(prod);
    if (existingIds.includes(cat.id)) return;
    const patch = buildUpdatedCategoryFields([...existingIds, cat.id]);
    const updated = await updateProduct(prod.id, patch, { silentToast: true });
    if (updated) {
      showToast(`Added "${prod.name}" to ${cat.name}.`, 'success');
    }
  };

  const handleRemoveProductFromCategory = async (prod: Product, cat: ProductCategory) => {
    const existingIds = getProductAssignedCategoryIds(prod);
    const nextCategoryIds = existingIds.filter((cid) => cid !== cat.id);
    const patch = buildUpdatedCategoryFields(nextCategoryIds);
    const updated = await updateProduct(prod.id, patch, { silentToast: true });
    if (updated) {
      showToast(`Removed "${prod.name}" from ${cat.name}. Product was not deleted.`, 'success');
    }
  };

  const handleBulkAssignToCategory = async () => {
    if (!activeCategoryForProducts || selectedProductIdsForBulk.length === 0) return;
    setIsBulkOperating(true);
    try {
      const patches: Array<{
        productId: string;
        categoryIds: string[];
        categoryId?: string;
        category: string;
      }> = [];
      let skippedIncompatible = 0;
      for (const prodId of selectedProductIdsForBulk) {
        const prod = storeProducts.find((p) => p.id === prodId);
        if (!prod) continue;
        const existingIds = getProductAssignedCategoryIds(prod);
        if (existingIds.includes(activeCategoryForProducts.id)) continue;
        if (!isProductCompatibleWithCategory(prod, activeCategoryForProducts)) {
          skippedIncompatible += 1;
          continue;
        }
        const patch = buildUpdatedCategoryFields([...existingIds, activeCategoryForProducts.id]);
        patches.push({ productId: prod.id, ...patch });
      }
      if (patches.length > 0) {
        const { updatedCount, failedCount, errors } = await batchUpdateProductCategoryAssignments(patches);
        if (updatedCount > 0) {
          const skipSuffix =
            skippedIncompatible > 0 ? ` (${skippedIncompatible} incompatible storefront skipped)` : '';
          showToast(
            `Added ${updatedCount} product(s) to ${activeCategoryForProducts.name}${skipSuffix}.`,
            failedCount > 0 || skippedIncompatible > 0 ? 'warning' : 'success'
          );
        } else if (failedCount > 0) {
          showToast(errors?.[0] || 'Failed to assign selected products to category.', 'error');
        }
      } else if (skippedIncompatible > 0) {
        showToast(
          `Skipped ${skippedIncompatible} product(s) because they do not belong to this category's website.`,
          'warning'
        );
      }
      setSelectedProductIdsForBulk([]);
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkRemoveFromCategory = async () => {
    if (!activeCategoryForProducts || selectedProductIdsForBulk.length === 0) return;
    setIsBulkOperating(true);
    try {
      const patches: Array<{
        productId: string;
        categoryIds: string[];
        categoryId?: string;
        category: string;
      }> = [];
      for (const prodId of selectedProductIdsForBulk) {
        const prod = storeProducts.find((p) => p.id === prodId);
        if (!prod) continue;
        const existingIds = getProductAssignedCategoryIds(prod);
        if (existingIds.includes(activeCategoryForProducts.id)) {
          const nextCategoryIds = existingIds.filter((cid) => cid !== activeCategoryForProducts.id);
          const patch = buildUpdatedCategoryFields(nextCategoryIds);
          patches.push({ productId: prod.id, ...patch });
        }
      }
      if (patches.length > 0) {
        const { updatedCount, failedCount } = await batchUpdateProductCategoryAssignments(patches);
        if (updatedCount > 0) {
          showToast(
            `Removed ${updatedCount} product(s) from ${activeCategoryForProducts.name}. Products were not deleted.`,
            failedCount > 0 ? 'warning' : 'success'
          );
        } else if (failedCount > 0) {
          showToast('Failed to remove selected products from category.', 'error');
        }
      }
      setSelectedProductIdsForBulk([]);
    } finally {
      setIsBulkOperating(false);
    }
  };

  const selectableModalProducts = useMemo(() => {
    if (!activeCategoryForProducts) return filteredModalProducts;
    return filteredModalProducts.filter(
      (p) =>
        doesProductBelongToCategory(p, activeCategoryForProducts, { enforceLegacyScope: true }) ||
        isProductCompatibleWithCategory(p, activeCategoryForProducts)
    );
  }, [filteredModalProducts, activeCategoryForProducts]);

  const toggleSelectAllModal = () => {
    if (
      selectableModalProducts.length > 0 &&
      selectedProductIdsForBulk.length === selectableModalProducts.length
    ) {
      setSelectedProductIdsForBulk([]);
    } else {
      setSelectedProductIdsForBulk(selectableModalProducts.map((p) => p.id));
    }
  };

  const toggleSelectProduct = (id: string) => {
    setSelectedProductIdsForBulk((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const handleNameChange = (value: string) => {
    setName(value);
    setFormError(null);
    if (!slugManuallyEdited) {
      const nextSlug = value.trim()
        ? ensureUniqueCategorySlug(value, storeCategories, {
            storeId,
            excludeCategoryId: editingCategory?.id,
          })
        : '';
      setSlug(nextSlug);
    }
  };

  const handleSlugChange = (value: string) => {
    setSlugManuallyEdited(true);
    setFormError(null);
    // Allow hyphen typing cleanly while normalizing invalid characters
    const cleaned = value
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-{2,}/g, '-');
    setSlug(cleaned);
  };

  const handleResetAutoSlug = () => {
    setSlugManuallyEdited(false);
    setFormError(null);
    if (name.trim()) {
      setSlug(
        ensureUniqueCategorySlug(name, storeCategories, {
          storeId,
          excludeCategoryId: editingCategory?.id,
        })
      );
    } else {
      setSlug('');
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImageUploadError(null);
    setIsUploadingImage(true);
    try {
      const res = await uploadWebsiteAsset({
        file,
        folder: 'categories',
        websiteId: scopeWebsiteId || primaryWebsite?.id,
      });
      if (res.publicUrl && !res.error) {
        setImageUrl(res.publicUrl);
        showToast('Category image uploaded.', 'success');
      } else {
        const msg = res.error?.message || 'Category image upload failed.';
        setImageUploadError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setIsUploadingImage(false);
    }
  };

  const liveSlugPreview = normalizeManualCategorySlug(slug) || slugifyCategoryName(name);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedSlug = normalizeManualCategorySlug(slug);
    const effectiveSlug =
      cleanedSlug ||
      ensureUniqueCategorySlug(name, storeCategories, {
        storeId,
        excludeCategoryId: editingCategory?.id,
      });

    const validation = validateProductCategoryInput(
      {
        name,
        slug: effectiveSlug,
        description,
        imageUrl: imageUrl.trim() || undefined,
        sortOrder,
      },
      storeCategories,
      { storeId, excludeCategoryId: editingCategory?.id }
    );

    if (!validation.valid) {
      setFormError(validation.error || 'Please check the category fields.');
      return;
    }

    if (editingCategory) {
      const prevWebsiteId = editingCategory.websiteId || '';
      const scopeChanged = scopeWebsiteId !== prevWebsiteId;
      if (scopeChanged && scopeWebsiteId) {
        const conflictingAssigned = storeProducts.filter(
          (p) =>
            doesProductBelongToCategory(p, editingCategory, { enforceLegacyScope: true }) &&
            !isProductCompatibleWithCategory(p, { storeId, websiteId: scopeWebsiteId })
        );
        if (conflictingAssigned.length > 0) {
          const targetLabel = getCategoryScopeLabel({ websiteId: scopeWebsiteId }, storeWebsites);
          setFormError(
            `Cannot restrict this category to "${targetLabel}": ${conflictingAssigned.length} assigned product(s) belong to another website or have no website assigned. Remove or reassign them first.`
          );
          return;
        }
      }
    }

    setIsSaving(true);
    setFormError(null);
    try {
      if (editingCategory) {
        const prevWebsiteId = editingCategory.websiteId || '';
        const scopeChanged = scopeWebsiteId !== prevWebsiteId;
        const res = await updateProductCategory(editingCategory.id, {
          name: validation.normalized.name,
          slug: validation.normalized.slug,
          description: validation.normalized.description,
          imageUrl: validation.normalized.imageUrl,
          sortOrder: validation.normalized.sortOrder,
          isActive,
          ...(scopeChanged ? { websiteId: scopeWebsiteId || undefined } : {}),
        });
        if (res.error) {
          setFormError(res.error);
          return;
        }
      } else {
        const res = await addProductCategory({
          storeId,
          websiteId: scopeWebsiteId || undefined,
          name: validation.normalized.name,
          slug: validation.normalized.slug,
          description: validation.normalized.description,
          imageUrl: validation.normalized.imageUrl,
          sortOrder: validation.normalized.sortOrder,
          isActive,
        });
        if (res.error) {
          setFormError(res.error);
          return;
        }
      }
      setIsModalOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (cat: ProductCategory) => {
    await updateProductCategory(cat.id, { isActive: !cat.isActive });
  };

  const handleMoveOrder = async (cat: ProductCategory, direction: 'up' | 'down') => {
    const idx = storeCategories.findIndex((c) => c.id === cat.id);
    if (idx < 0) return;
    const neighborIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (neighborIdx < 0 || neighborIdx >= storeCategories.length) return;
    const neighbor = storeCategories[neighborIdx];
    const currentOrder = cat.sortOrder ?? idx;
    const neighborOrder = neighbor.sortOrder ?? neighborIdx;
    const nextCatOrder = currentOrder === neighborOrder ? neighborIdx : neighborOrder;
    const nextNeighborOrder = currentOrder === neighborOrder ? idx : currentOrder;
    await Promise.all([
      updateProductCategory(cat.id, { sortOrder: nextCatOrder }),
      updateProductCategory(neighbor.id, { sortOrder: nextNeighborOrder }),
    ]);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
            <Link to="/dashboard/products" className="hover:text-blue-600 dark:hover:text-blue-400">
              {lang === 'bn' ? 'পণ্য ক্যাটালগ' : 'Products'}
            </Link>
            <span>/</span>
            <span className="text-slate-700 dark:text-slate-300 font-medium">
              {lang === 'bn' ? 'ক্যাটাগরি ম্যানেজমেন্ট' : 'Product Categories'}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {lang === 'bn' ? 'পণ্যের ক্যাটাগরি পরিচালনা' : 'Product Categories'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'bn'
              ? 'আপনার অনলাইন স্টোরের পণ্যগুলোকে পরিপাটি ক্যাটাগরিতে সাজান এবং এসইও-বান্ধব ইউআরএল তৈরি করুন।'
              : 'Organize products in your store, customize URL slugs and category photos, and control storefront visibility.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {primaryWebsite && (
            <a
              href={`/s/${primaryWebsite.subdomain}#services`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <span>{lang === 'bn' ? 'স্টোরফ্রন্ট দেখুন' : 'View Storefront'}</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
            </a>
          )}
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'bn' ? 'নতুন ক্যাটাগরি' : 'Add Category'}</span>
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-[11px] font-medium text-slate-500">Total Categories</span>
          <p className="text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {storeCategories.length}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-[11px] font-medium text-slate-500">Active on Storefront</span>
          <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {storeCategories.filter((c) => c.isActive).length}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-[11px] font-medium text-slate-500">Categorized Products</span>
          <p className="text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {categorizedTotalCount}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-[11px] font-medium text-slate-500">Uncategorized Products</span>
          <p className="text-xl font-bold text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
            {uncategorizedCount}
          </p>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 text-xs">
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search categories by name, slug, or description..."
            className="w-full min-h-[38px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {storeWebsites.length > 0 && (
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
              aria-label="Filter by category scope"
              className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium text-xs"
            >
              <option value="all">All Scopes</option>
              <option value="store">Store-level Only</option>
              {storeWebsites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.businessName || site.subdomain}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-1.5">
            {[
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active' },
              { id: 'disabled', label: 'Disabled' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id as any)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Category List */}
      {isCategoriesLoading && storeCategories.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading product categories...</span>
        </div>
      ) : storeCategories.length === 0 ? (
        <EmptyState
          icon={Tags}
          title={lang === 'bn' ? 'এখনও কোনো ক্যাটাগরি তৈরি হয়নি' : 'No product categories yet'}
          description={
            lang === 'bn'
              ? 'ইলেকট্রনিক্স, ফ্যাশন, খাবার বা আপনার ব্যবসার উপযোগী ক্যাটাগরি তৈরি করুন যাতে ক্রেতারা সহজে পণ্য খুঁজে পায়।'
              : 'Create store categories such as Electronics, Clothing, Accessories, or Home & Living so shoppers can browse your catalog easily.'
          }
          primaryAction={{
            label: lang === 'bn' ? 'প্রথম ক্যাটাগরি তৈরি করুন' : 'Create First Category',
            onClick: openCreateModal,
          }}
        />
      ) : filteredCategories.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No categories match your filter"
          description="Clear your search text or switch back to All categories."
          primaryAction={{
            label: 'Show All Categories',
            onClick: () => {
              setSearch('');
              setStatusFilter('all');
              setScopeFilter('all');
            },
          }}
        />
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-semibold">
                <tr>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Scope</th>
                  <th className="py-3 px-4">Slug & URL</th>
                  <th className="py-3 px-4 text-center">Products</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredCategories.map((cat) => {
                  const fullIdx = storeCategories.findIndex((c) => c.id === cat.id);
                  const count = categoryProductCounts.get(cat.id) || 0;
                  const targetSiteForUrl = cat.websiteId
                    ? storeWebsites.find((w) => w.id === cat.websiteId) || null
                    : primaryWebsite;
                  const storefrontUrl = targetSiteForUrl
                    ? `/s/${targetSiteForUrl.subdomain}/category/${encodeURIComponent(cat.slug)}`
                    : null;
                  const scopeLabel = getCategoryScopeLabel(cat, storeWebsites);

                  return (
                    <tr
                      key={cat.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <span className="font-mono font-semibold text-slate-600 dark:text-slate-300 w-6 text-center">
                            {cat.sortOrder}
                          </span>
                          <button
                            type="button"
                            disabled={fullIdx <= 0}
                            onClick={() => void handleMoveOrder(cat, 'up')}
                            className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 disabled:opacity-30 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            title="Move earlier"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={fullIdx === storeCategories.length - 1}
                            onClick={() => void handleMoveOrder(cat, 'down')}
                            className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 disabled:opacity-30 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            title="Move later"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          {cat.imageUrl ? (
                            <img
                              src={cat.imageUrl}
                              alt={cat.name}
                              referrerPolicy="no-referrer"
                              className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-white dark:bg-slate-900"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center shrink-0">
                              <Tags className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate max-w-[220px]">
                              {cat.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 max-w-[280px]">
                              {cat.description || 'No description provided'}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {cat.websiteId ? (
                          <span
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-900/60 text-[11px] font-medium max-w-[180px]"
                            title={`Website-only category: ${scopeLabel}`}
                          >
                            <Globe className="w-3 h-3 shrink-0" />
                            <span className="truncate">{scopeLabel}</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-900/60 text-[11px] font-medium"
                            title="Store-level category usable across all websites and legacy products in this store"
                          >
                            <Store className="w-3 h-3 shrink-0" />
                            <span>Store-level</span>
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <code className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                            /category/{cat.slug}
                          </code>
                          {storefrontUrl && cat.isActive && count > 0 && (
                            <a
                              href={storefrontUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-0.5 text-[11px]"
                              title="Open public category URL"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => openAssignedProductsModal(cat)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-mono font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors cursor-pointer"
                          title="View and manage assigned products"
                        >
                          <Package className="w-3 h-3" />
                          <span>{count}</span>
                        </button>
                      </td>

                      <td className="py-3.5 px-4">
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(cat)}
                          className="inline-flex items-center gap-1.5 cursor-pointer"
                          title={cat.isActive ? 'Click to disable on storefront' : 'Click to enable'}
                        >
                          <StatusBadge
                            tone={cat.isActive ? 'live' : 'draft'}
                            label={cat.isActive ? 'Enabled' : 'Disabled'}
                          />
                        </button>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAssignedProductsModal(cat)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/60 text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors"
                            title="Add or remove products in this category"
                          >
                            <Package className="w-3.5 h-3.5" />
                            <span>Manage Products</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(cat)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            title={cat.isActive ? 'Disable category' : 'Enable category'}
                          >
                            {cat.isActive ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(cat)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Edit category"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(cat)}
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                            title="Delete category"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Category Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={
          editingCategory
            ? `Edit Category — ${editingCategory.name}`
            : 'Create Product Category'
        }
        description="Configure how this category appears on your dashboard and online storefront."
        maxWidth="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* Category Image Upload */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-200 block">
                  Category Image
                </label>
                <p className="text-[11px] text-slate-500">
                  Displayed on storefront category cards (PNG, JPG, WebP, GIF, or AVIF up to 5MB).
                </p>
              </div>
              <div className="flex items-center gap-2">
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setImageUrl('');
                      setImageUploadError(null);
                    }}
                    className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-medium cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
                <label className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shadow-xs">
                  {isUploadingImage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                  <span>{imageUrl ? 'Replace Image' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                    onChange={handleImageUpload}
                    disabled={isUploadingImage}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {imageUploadError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{imageUploadError}</p>
            )}

            {imageUrl && (
              <div className="flex items-center gap-3 pt-1">
                <img
                  src={imageUrl}
                  alt="Category preview"
                  referrerPolicy="no-referrer"
                  className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0"
                />
                <div className="min-w-0 flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Category image ready for your storefront</span>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Category Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. Electronics, Clothing, Shoes"
                className="w-full min-h-[40px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  URL Slug *
                </label>
                {slugManuallyEdited && (
                  <button
                    type="button"
                    onClick={handleResetAutoSlug}
                    className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Auto-generate
                  </button>
                )}
              </div>
              <input
                type="text"
                required
                maxLength={80}
                value={slug}
                onChange={(e) => handleSlugChange(e.target.value)}
                placeholder="electronics"
                className="w-full min-h-[40px] px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
              <p className="text-[11px] text-slate-400 mt-1 font-mono truncate">
                URL preview: /category/{liveSlugPreview || 'category'}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Category Scope
            </label>
            {storeWebsites.length > 0 ? (
              <select
                value={scopeWebsiteId}
                onChange={(e) => {
                  setScopeWebsiteId(e.target.value);
                  setFormError(null);
                }}
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              >
                <option value="">Store-level — All websites &amp; legacy products</option>
                {storeWebsites.map((site) => (
                  <option key={site.id} value={site.id}>
                    Website-only — {site.businessName || site.subdomain} ({site.subdomain})
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-emerald-600" />
                <span>Store-level — All websites &amp; legacy products</span>
              </div>
            )}
            <p className="text-[11px] text-slate-500 mt-1">
              Store-level categories work across every website in this store (including legacy products with no website). Website-only categories can only hold products linked to that exact website.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <textarea
              rows={3}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Briefly describe what shoppers will find in this category..."
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Display Order
              </label>
              <input
                type="number"
                min={0}
                value={sortOrder}
                onChange={(e) => setSortOrder(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
                className="w-full min-h-[40px] px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer select-none mt-4 sm:mt-0">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <div>
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 block">
                  Category Enabled
                </span>
                <span className="text-[11px] text-slate-500 block">
                  Visible on storefront when active products are assigned
                </span>
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || isUploadingImage}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-xl transition-colors shadow-xs cursor-pointer"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingCategory ? 'Save Changes' : 'Create Category'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Category Assigned Products Management Modal */}
      <Modal
        isOpen={Boolean(activeCategoryForProducts)}
        onClose={closeAssignedProductsModal}
        title={
          activeCategoryForProducts
            ? `Manage Products — ${activeCategoryForProducts.name}`
            : 'Category Products'
        }
        description={
          activeCategoryForProducts
            ? `View, assign, or remove products for this category. Products can be assigned to multiple categories at the same time.`
            : ''
        }
        maxWidth="4xl"
      >
        {activeCategoryForProducts && (
          <div className="space-y-4">
            {/* Scope Notice Banner */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2">
                {activeCategoryForProducts.websiteId ? (
                  <>
                    <Globe className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>
                      <strong className="text-slate-900 dark:text-white">
                        Website-only ({getCategoryScopeLabel(activeCategoryForProducts, storeWebsites)}):
                      </strong>{' '}
                      Only products linked to this website can be added.
                    </span>
                  </>
                ) : (
                  <>
                    <Store className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>
                      <strong className="text-slate-900 dark:text-white">Store-level:</strong>{' '}
                      Compatible with all products in this store, including legacy products without a website.
                    </span>
                  </>
                )}
              </div>
              {modalIncompatibleCount > 0 && (
                <span className="text-amber-700 dark:text-amber-300 font-medium">
                  {modalIncompatibleCount} product(s) belong to another storefront or have no storefront
                </span>
              )}
            </div>
            {/* Modal Tabs and Search */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setProductsModalTab('all');
                    setSelectedProductIdsForBulk([]);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                    productsModalTab === 'all'
                      ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>All Products</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-[10px] tabular-nums">
                    {storeProducts.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProductsModalTab('assigned');
                    setSelectedProductIdsForBulk([]);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                    productsModalTab === 'assigned'
                      ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Assigned</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-[10px] tabular-nums">
                    {modalAssignedProducts.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProductsModalTab('available');
                    setSelectedProductIdsForBulk([]);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                    productsModalTab === 'available'
                      ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Available</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-[10px] tabular-nums">
                    {modalAvailableProducts.length}
                  </span>
                </button>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  type="text"
                  value={productsModalSearch}
                  onChange={(e) => setProductsModalSearch(e.target.value)}
                  placeholder="Search products by name or SKU..."
                  className="w-full min-h-[36px] pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Bulk Actions Bar */}
            {selectedProductIdsForBulk.length > 0 && (() => {
              const selectedAssignedCount = selectedProductIdsForBulk.filter((pid) => {
                const p = storeProducts.find((item) => item.id === pid);
                return p
                  ? doesProductBelongToCategory(p, activeCategoryForProducts, { enforceLegacyScope: true })
                  : false;
              }).length;
              const selectedUnassignedCount = selectedProductIdsForBulk.length - selectedAssignedCount;
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 text-xs">
                  <span className="font-medium text-blue-900 dark:text-blue-200">
                    {selectedProductIdsForBulk.length} product(s) selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedProductIdsForBulk([])}
                      className="px-2.5 py-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer"
                    >
                      Clear selection
                    </button>
                    {selectedUnassignedCount > 0 && (
                      <button
                        type="button"
                        disabled={isBulkOperating}
                        onClick={() => void handleBulkAssignToCategory()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs shadow-xs cursor-pointer"
                      >
                        {isBulkOperating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        <span>
                          Add {selectedUnassignedCount === selectedProductIdsForBulk.length ? 'Selected' : `(${selectedUnassignedCount})`} to Category
                        </span>
                      </button>
                    )}
                    {selectedAssignedCount > 0 && (
                      <button
                        type="button"
                        disabled={isBulkOperating}
                        onClick={() => void handleBulkRemoveFromCategory()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold text-xs shadow-xs cursor-pointer"
                      >
                        {isBulkOperating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <MinusCircle className="w-3.5 h-3.5" />
                        )}
                        <span>
                          Remove {selectedAssignedCount === selectedProductIdsForBulk.length ? 'Selected' : `(${selectedAssignedCount})`} from Category
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Products List */}
            {filteredModalProducts.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                {storeProducts.length === 0 ? (
                  <div className="space-y-2">
                    <p className="font-semibold text-slate-700 dark:text-slate-300">
                      No products in your store yet.
                    </p>
                    <p className="text-slate-400 max-w-sm mx-auto">
                      Create products in your Products catalog first, then assign them to categories here.
                    </p>
                  </div>
                ) : productsModalTab === 'assigned' ? (
                  <div className="space-y-2">
                    <p className="font-semibold text-slate-700 dark:text-slate-300">
                      No products assigned to "{activeCategoryForProducts.name}" yet.
                    </p>
                    <p className="text-slate-400 max-w-sm mx-auto">
                      Switch to "All Products" or "Available" above to select and assign existing products to this category.
                    </p>
                  </div>
                ) : productsModalTab === 'available' ? (
                  <div className="space-y-2">
                    <p className="font-semibold text-slate-700 dark:text-slate-300">
                      No additional compatible products available to assign.
                    </p>
                    <p className="text-slate-400 max-w-sm mx-auto">
                      All compatible products are already assigned, or switch to a store-level category to include products from other websites.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="font-semibold text-slate-700 dark:text-slate-300">
                      No products match "{productsModalSearch}".
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="max-h-[50vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-[11px] font-semibold text-slate-500 sticky top-0 z-10 backdrop-blur-xs">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={selectableModalProducts.length === 0}
                      checked={
                        selectableModalProducts.length > 0 &&
                        selectedProductIdsForBulk.length === selectableModalProducts.length
                      }
                      onChange={toggleSelectAllModal}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer disabled:opacity-40"
                    />
                    <span>Select All ({selectableModalProducts.length})</span>
                  </div>
                  <span>Category Membership</span>
                </div>

                {filteredModalProducts.map((prod) => {
                  const isChecked = selectedProductIdsForBulk.includes(prod.id);
                  const isAlreadyAssigned = doesProductBelongToCategory(
                    prod,
                    activeCategoryForProducts,
                    { enforceLegacyScope: true }
                  );
                  const isCompatible = isProductCompatibleWithCategory(
                    prod,
                    activeCategoryForProducts
                  );
                  const prodSiteLabel = prod.websiteId
                    ? storeWebsites.find((w) => w.id === prod.websiteId)?.businessName ||
                      storeWebsites.find((w) => w.id === prod.websiteId)?.subdomain ||
                      'Linked website'
                    : 'No storefront (legacy)';
                  const prodCategoryIds = getProductAssignedCategoryIds(prod);
                  const assignedCatNames = prodCategoryIds
                    .map((cid) => storeCategories.find((c) => c.id === cid)?.name)
                    .filter(Boolean) as string[];

                  return (
                    <div
                      key={prod.id}
                      className={`p-3 flex items-center justify-between gap-3 transition-colors ${
                        isAlreadyAssigned
                          ? 'bg-emerald-50/35 dark:bg-emerald-950/15 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/25'
                          : !isCompatible
                          ? 'bg-slate-50/70 dark:bg-slate-900/40 opacity-75'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          disabled={!isAlreadyAssigned && !isCompatible}
                          checked={isChecked}
                          onChange={() => toggleSelectProduct(prod.id)}
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                        />
                        {prod.image ? (
                          <img
                            src={prod.image}
                            alt={prod.name}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-white dark:bg-slate-900"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 text-slate-400">
                            <Package className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-semibold text-xs text-slate-900 dark:text-white truncate">
                              {prod.name}
                            </p>
                            {isAlreadyAssigned && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold shrink-0">
                                <Check className="w-2.5 h-2.5" />
                                <span>Assigned</span>
                              </span>
                            )}
                            {isAlreadyAssigned && !isCompatible && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                                Scope mismatch
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500 flex-wrap mt-0.5">
                            {prod.sku && <span>SKU: {prod.sku}</span>}
                            <span>•</span>
                            <span className="tabular-nums font-medium text-slate-700 dark:text-slate-300">
                              ৳{prod.price.toLocaleString()}
                            </span>
                            <span>•</span>
                            <span className="tabular-nums">Stock: {prod.stock}</span>
                            <span>•</span>
                            <span className="text-slate-600 dark:text-slate-400">{prodSiteLabel}</span>
                          </div>
                          {assignedCatNames.length > 0 && (
                            <div className="flex items-center gap-1 flex-wrap mt-1">
                              {assignedCatNames.map((cName) => (
                                <span
                                  key={cName}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                    cName === activeCategoryForProducts.name
                                      ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  {cName}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isAlreadyAssigned ? (
                          <button
                            type="button"
                            onClick={() => void handleRemoveProductFromCategory(prod, activeCategoryForProducts)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-medium cursor-pointer transition-colors"
                            title="Remove from this category (does NOT delete product)"
                          >
                            <MinusCircle className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        ) : !isCompatible ? (
                          <span
                            className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11px] font-medium"
                            title="This category is restricted to a different website"
                          >
                            {prod.websiteId ? 'Other website' : 'No website'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleAssignProductToCategory(prod, activeCategoryForProducts)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shadow-xs transition-colors"
                            title="Add to this category"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
              <span className="text-[11px]">
                Removing a product from a category only updates its category assignments. Products remain safely in your catalog.
              </span>
              <button
                type="button"
                onClick={closeAssignedProductsModal}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Safe Deletion Confirm Dialog */}
      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            void deleteProductCategory(deleteTarget.id);
          }
        }}
        title={deleteTarget ? `Delete "${deleteTarget.name}"?` : 'Delete Category?'}
        message={(() => {
          if (!deleteTarget) return '';
          const linkedCount = categoryProductCounts.get(deleteTarget.id) || 0;
          if (linkedCount > 0) {
            return `${linkedCount} product(s) are currently assigned to "${deleteTarget.name}". Deleting this category will NOT delete any products — it will only be detached from them (products with no remaining categories become Uncategorized).`;
          }
          return `Are you sure you want to delete "${deleteTarget.name}"? No products are currently assigned to it.`;
        })()}
        confirmLabel="Delete Category"
        cancelLabel="Keep Category"
        isDestructive
      />
    </div>
  );
};
