import React, { useState, useMemo, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { Product } from '../../types';
import {
  computeProductWebsiteSyncState,
  getEffectiveProductUnitPrice,
  ProductWebsiteSyncState,
} from '../../lib/storefrontSync';
import { resolveBusinessCapabilities } from '../../data/businessCapabilities';
import {
  Package,
  Plus,
  Search,
  Grid,
  List,
  Edit,
  Trash2,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Upload,
  Globe,
  Loader2,
  X,
  ExternalLink,
  RefreshCw,
  Star,
  Copy,
  ArrowUp,
  ArrowDown,
  Camera,
  AlertTriangle,
  Tags,
  ChevronDown,
  Check,
} from 'lucide-react';
import {
  UNCATEGORIZED_LABEL,
  doesProductBelongToCategory,
  ensureUniqueCategorySlug,
  getCategoryScopeLabel,
  getProductCategoryDisplayLabel,
  isProductCompatibleWithCategory,
  partitionCategoriesByProductCompatibility,
  resolveAllProductCategoryMatches,
  resolveProductCategoryMatch,
  sortProductCategories,
} from '../../lib/productCategories';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';

export const ProductsPage: React.FC = () => {
  const {
    products,
    productCategories,
    productSyncStatusMap,
    retryProductWebsiteSync,
    subscribedWebsites,
    activeStore,
    isStoreInitializing,
    storeInitStatus,
    storeInitError,
    retryStoreInitialization,
    addProduct,
    updateProduct,
    deleteProduct,
    adjustProductStock,
    publishProductToWebsite,
    unpublishProductFromWebsite,
    addProductCategory,
    uploadWebsiteAsset,
    showToast,
  } = useApp();
  const { lang, t } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();

  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedStockStatus, setSelectedStockStatus] = useState<string>('all');
  const [selectedWebsiteSyncFilter, setSelectedWebsiteSyncFilter] = useState<
    'all' | ProductWebsiteSyncState
  >('all');
  const [sortField, setSortField] = useState<'name' | 'price' | 'stock' | 'salesCount' | 'sortOrder'>('sortOrder');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 8;

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isStockAdjustModalOpen, setIsStockAdjustModalOpen] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [publishingProductId, setPublishingProductId] = useState<string | null>(null);

  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const liveDetailProduct = useMemo(
    () =>
      activeProduct
        ? products.find((p) => p.id === activeProduct.id) || activeProduct
        : null,
    [products, activeProduct]
  );

  const myWebsites = useMemo(() => {
    if (!activeStore) return subscribedWebsites;
    const storeMatched = subscribedWebsites.filter(
      (s) => !s.storeId || s.storeId === activeStore.id
    );
    return storeMatched.length > 0 ? storeMatched : subscribedWebsites;
  }, [subscribedWebsites, activeStore]);

  const primaryWebsite = myWebsites[0] || null;
  const businessCapabilities = useMemo(
    () => resolveBusinessCapabilities(primaryWebsite, activeStore),
    [primaryWebsite, activeStore]
  );
  const commerceSpecialization = businessCapabilities.commerceSpecialization;

  const [isCategoryPickerOpen, setIsCategoryPickerOpen] = useState(false);
  const [categoryPickerQuery, setCategoryPickerQuery] = useState('');
  const [categoriesDirty, setCategoriesDirty] = useState(false);
  const [isInlineCategoryOpen, setIsInlineCategoryOpen] = useState(false);
  const [inlineCategoryName, setInlineCategoryName] = useState('');
  const [inlineCategorySlug, setInlineCategorySlug] = useState('');
  const [inlineCategoryDesc, setInlineCategoryDesc] = useState('');
  const [inlineCategoryWebsiteId, setInlineCategoryWebsiteId] = useState('');
  const [inlineCategoryError, setInlineCategoryError] = useState<string | null>(null);
  const [isSavingInlineCategory, setIsSavingInlineCategory] = useState(false);

  const storeCategories = useMemo(() => {
    const storeId = activeStore?.id || '';
    const scoped = productCategories.filter(
      (c) => !storeId || !c.storeId || c.storeId === storeId
    );
    return sortProductCategories(scoped);
  }, [productCategories, activeStore?.id]);

  // Form states
  const [formData, setFormData] = useState({
    name: '',
    sku: '',
    categoryIds: [] as string[],
    categoryId: '',
    category: UNCATEGORIZED_LABEL,
    price: 1500,
    discountPrice: '' as string | number,
    costPrice: 800,
    stock: 25,
    lowStockThreshold: 10,
    status: 'active' as Product['status'],
    description: '',
    imageUrl: '',
    websiteId: '',
    isVisible: true,
    sortOrder: 0,
    isFeatured: false,
  });

  const [stockAdjustDelta, setStockAdjustDelta] = useState(10);
  const [stockAdjustReason, setStockAdjustReason] = useState('New shipment restock');

  const resetCategoryPickerUi = () => {
    setIsCategoryPickerOpen(false);
    setCategoryPickerQuery('');
    setCategoriesDirty(false);
    setIsInlineCategoryOpen(false);
    setInlineCategoryName('');
    setInlineCategorySlug('');
    setInlineCategoryDesc('');
    setInlineCategoryWebsiteId('');
    setInlineCategoryError(null);
  };

  const handleOpenAdd = () => {
    setImageUploadError(null);
    resetCategoryPickerUi();
    setFormData({
      name: '',
      sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      categoryIds: [],
      categoryId: '',
      category: UNCATEGORIZED_LABEL,
      price: 1500,
      discountPrice: '',
      costPrice: 800,
      stock: 25,
      lowStockThreshold: 10,
      status: 'active',
      description: '',
      imageUrl: '',
      websiteId: primaryWebsite?.id || '',
      isVisible: Boolean(primaryWebsite),
      sortOrder: products.length,
      isFeatured: false,
    });
    setIsAddModalOpen(true);
  };

  // Support `?action=add` shortcut from Dashboard Overview
  useEffect(() => {
    if (searchParams.get('action') === 'add') {
      handleOpenAdd();
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Category filter options combining store-managed categories + legacy product categories + Uncategorized
  const categoryFilterOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = [
      { value: 'all', label: 'All Categories' },
      { value: 'uncategorized', label: UNCATEGORIZED_LABEL },
    ];
    for (const cat of storeCategories) {
      options.push({
        value: `cat:${cat.id}`,
        label: cat.isActive ? cat.name : `${cat.name} (Disabled)`,
      });
    }
    const legacySeen = new Set<string>();
    for (const p of products) {
      const matched = resolveProductCategoryMatch(p, storeCategories);
      if (matched) continue;
      const raw = (p.category || '').trim();
      if (
        raw &&
        raw.toLowerCase() !== UNCATEGORIZED_LABEL.toLowerCase() &&
        raw.toLowerCase() !== 'general' &&
        !legacySeen.has(raw.toLowerCase())
      ) {
        legacySeen.add(raw.toLowerCase());
        options.push({ value: `legacy:${raw}`, label: raw });
      }
    }
    return options;
  }, [storeCategories, products]);

  const productSyncMap = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof computeProductWebsiteSyncState>
    >();
    for (const p of products) {
      map.set(p.id, computeProductWebsiteSyncState(p, myWebsites));
    }
    return map;
  }, [products, myWebsites]);

  const syncSummaryCounts = useMemo(() => {
    let published = 0;
    let update_pending = 0;
    let draft = 0;
    let unavailable = 0;
    for (const p of products) {
      const info = productSyncMap.get(p.id);
      if (!info) continue;
      if (info.state === 'published') published += 1;
      else if (info.state === 'update_pending') update_pending += 1;
      else if (info.state === 'unavailable') unavailable += 1;
      else draft += 1;
    }
    return { all: products.length, published, update_pending, draft, unavailable };
  }, [products, productSyncMap]);

  // Filtering & Sorting
  const filteredProducts = useMemo(() => {
    return products
      .filter((p) => {
        const q = search.trim().toLowerCase();
        const catDisplay = getProductCategoryDisplayLabel(p, storeCategories, {
          includeInactive: true,
          fallbackLabel: UNCATEGORIZED_LABEL,
        });
        const matchesSearch =
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          catDisplay.toLowerCase().includes(q);
        let matchesCategory = true;
        if (selectedCategory === 'uncategorized') {
          const matched = resolveProductCategoryMatch(p, storeCategories);
          const raw = (p.category || '').trim().toLowerCase();
          matchesCategory =
            !matched &&
            (!raw || raw === UNCATEGORIZED_LABEL.toLowerCase() || raw === 'general');
        } else if (selectedCategory.startsWith('cat:')) {
          const catId = selectedCategory.slice(4);
          const targetCat = storeCategories.find((c) => c.id === catId);
          matchesCategory = targetCat ? doesProductBelongToCategory(p, targetCat) : false;
        } else if (selectedCategory.startsWith('legacy:')) {
          const legacyName = selectedCategory.slice(7).toLowerCase();
          matchesCategory = (p.category || '').trim().toLowerCase() === legacyName;
        } else if (selectedCategory !== 'all') {
          matchesCategory = p.category === selectedCategory;
        }
        const matchesStock =
          selectedStockStatus === 'all' ||
          (selectedStockStatus === 'low' && p.stock <= p.lowStockThreshold && p.stock > 0) ||
          (selectedStockStatus === 'out' && p.stock === 0) ||
          (selectedStockStatus === 'in' && p.stock > p.lowStockThreshold);
        const syncState = productSyncMap.get(p.id)?.state || 'draft';
        const matchesWebsiteSync =
          selectedWebsiteSyncFilter === 'all' || syncState === selectedWebsiteSyncFilter;
        return matchesSearch && matchesCategory && matchesStock && matchesWebsiteSync;
      })
      .sort((a, b) => {
        const valA = sortField === 'sortOrder' ? (a.sortOrder ?? 0) : a[sortField];
        const valB = sortField === 'sortOrder' ? (b.sortOrder ?? 0) : b[sortField];
        if (typeof valA === 'string' && typeof valB === 'string') {
          return sortOrder === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
        }
        return sortOrder === 'asc'
          ? (valA as number) - (valB as number)
          : (valB as number) - (valA as number);
      });
  }, [
    products,
    storeCategories,
    search,
    selectedCategory,
    selectedStockStatus,
    selectedWebsiteSyncFilter,
    sortField,
    sortOrder,
    productSyncMap,
  ]);

  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage) || 1;
  const paginatedProducts = filteredProducts.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const handleOpenEdit = (p: Product) => {
    setActiveProduct(p);
    setImageUploadError(null);
    resetCategoryPickerUi();
    const matchedAll = resolveAllProductCategoryMatches(p, storeCategories, {
      enforceLegacyScope: true,
    });
    const existingCategoryIds =
      Array.isArray(p.categoryIds) && p.categoryIds.length > 0
        ? p.categoryIds
        : p.categoryId
        ? [p.categoryId]
        : matchedAll.length > 0
        ? matchedAll.map((c) => c.id)
        : [];
    setFormData({
      name: p.name,
      sku: p.sku,
      categoryIds: existingCategoryIds,
      categoryId: existingCategoryIds[0] || p.categoryId || matchedAll[0]?.id || '',
      category:
        matchedAll.length > 0
          ? matchedAll.map((c) => c.name).join(', ')
          : p.category && p.category !== 'General'
          ? p.category
          : UNCATEGORIZED_LABEL,
      price: p.price,
      discountPrice:
        typeof p.discountPrice === 'number' && p.discountPrice > 0 ? p.discountPrice : '',
      costPrice: p.costPrice,
      stock: p.stock,
      lowStockThreshold: p.lowStockThreshold,
      status: p.status,
      description: p.description,
      imageUrl: p.image || '',
      websiteId: p.websiteId || '',
      isVisible: p.isVisible !== false,
      sortOrder: p.sortOrder ?? 0,
      isFeatured: Boolean(p.isFeatured),
    });
    setIsEditModalOpen(true);
  };

  const handleDuplicateProduct = (p: Product) => {
    setImageUploadError(null);
    resetCategoryPickerUi();
    const matchedAll = resolveAllProductCategoryMatches(p, storeCategories, {
      enforceLegacyScope: true,
    });
    const existingCategoryIds =
      Array.isArray(p.categoryIds) && p.categoryIds.length > 0
        ? p.categoryIds
        : p.categoryId
        ? [p.categoryId]
        : matchedAll.length > 0
        ? matchedAll.map((c) => c.id)
        : [];
    setFormData({
      name: `${p.name} (Copy)`,
      sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      categoryIds: existingCategoryIds,
      categoryId: existingCategoryIds[0] || p.categoryId || matchedAll[0]?.id || '',
      category:
        matchedAll.length > 0
          ? matchedAll.map((c) => c.name).join(', ')
          : p.category && p.category !== 'General'
          ? p.category
          : UNCATEGORIZED_LABEL,
      price: p.price,
      discountPrice:
        typeof p.discountPrice === 'number' && p.discountPrice > 0 ? p.discountPrice : '',
      costPrice: p.costPrice,
      stock: p.stock,
      lowStockThreshold: p.lowStockThreshold,
      status: p.status,
      description: p.description,
      imageUrl: p.image || '',
      websiteId: p.websiteId || '',
      isVisible: p.isVisible !== false,
      sortOrder: products.length,
      isFeatured: false,
    });
    setIsAddModalOpen(true);
  };

  const filteredPickerCategories = useMemo(() => {
    const q = categoryPickerQuery.trim().toLowerCase();
    if (!q) return storeCategories;
    return storeCategories.filter(
      (cat) =>
        cat.name.toLowerCase().includes(q) ||
        cat.slug.toLowerCase().includes(q)
    );
  }, [storeCategories, categoryPickerQuery]);

  const selectedCategoryScopePartition = useMemo(
    () =>
      partitionCategoriesByProductCompatibility(
        formData.categoryIds,
        storeCategories,
        formData.websiteId || null,
        activeStore?.id || null
      ),
    [formData.categoryIds, storeCategories, formData.websiteId, activeStore?.id]
  );

  const handleRemoveIncompatibleCategories = () => {
    const nextIds = selectedCategoryScopePartition.compatibleIds;
    const remaining = storeCategories.filter((sc) => nextIds.includes(sc.id));
    setCategoriesDirty(true);
    setFormData((prev) => ({
      ...prev,
      categoryIds: nextIds,
      categoryId: nextIds[0] || '',
      category: remaining.map((sc) => sc.name).join(', ') || UNCATEGORIZED_LABEL,
    }));
  };

  const handleCreateInlineCategory = async () => {
    const trimmedName = inlineCategoryName.trim();
    if (!trimmedName) {
      setInlineCategoryError('Category name is required.');
      return;
    }
    setIsSavingInlineCategory(true);
    setInlineCategoryError(null);
    try {
      const storeId = activeStore?.id || '';
      const desiredSlug =
        inlineCategorySlug.trim() ||
        ensureUniqueCategorySlug(trimmedName, storeCategories, { storeId });
      const effectiveInlineWebsiteId =
        inlineCategoryWebsiteId && inlineCategoryWebsiteId === formData.websiteId
          ? inlineCategoryWebsiteId
          : undefined;
      const res = await addProductCategory({
        storeId,
        websiteId: effectiveInlineWebsiteId,
        name: trimmedName,
        slug: desiredSlug,
        description: inlineCategoryDesc.trim(),
        isActive: true,
      });
      if (res.error || !res.category) {
        setInlineCategoryError(res.error || 'Could not create category.');
        return;
      }
      // Preserve every single field already typed in the product form and auto-select the new category!
      setCategoriesDirty(true);
      setFormData((prev) => {
        const prevIds = Array.isArray(prev.categoryIds) ? prev.categoryIds : [];
        const nextIds = Array.from(new Set([...prevIds, res.category!.id]));
        const selectedNames = [
          ...storeCategories.filter((c) => nextIds.includes(c.id)).map((c) => c.name),
          ...(storeCategories.some((c) => c.id === res.category!.id) ? [] : [res.category!.name]),
        ];
        return {
          ...prev,
          categoryIds: nextIds,
          categoryId: nextIds[0] || res.category!.id,
          category: selectedNames.join(', ') || res.category!.name,
        };
      });
      setIsInlineCategoryOpen(false);
      setIsCategoryPickerOpen(false);
      setInlineCategoryName('');
      setInlineCategorySlug('');
      setInlineCategoryDesc('');
      setInlineCategoryWebsiteId('');
      setCategoryPickerQuery('');
    } finally {
      setIsSavingInlineCategory(false);
    }
  };

  const handleMoveProductOrder = async (p: Product, direction: 'up' | 'down') => {
    const ordered = [...filteredProducts];
    const idx = ordered.findIndex((item) => item.id === p.id);
    if (idx < 0) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= ordered.length) return;
    const neighbor = ordered[targetIdx];
    const currentOrder = p.sortOrder ?? idx;
    const neighborOrder = neighbor.sortOrder ?? targetIdx;
    const nextCurrentOrder = currentOrder === neighborOrder ? targetIdx : neighborOrder;
    const nextNeighborOrder = currentOrder === neighborOrder ? idx : currentOrder;
    await updateProduct(p.id, { sortOrder: nextCurrentOrder }, { silentToast: true });
    await updateProduct(neighbor.id, { sortOrder: nextNeighborOrder }, { silentToast: true });
    showToast(
      lang === 'bn' ? 'প্রোডাক্টের ক্রম আপডেট হয়েছে।' : 'Display order updated.',
      'success'
    );
  };

  const handleToggleFeatured = async (p: Product) => {
    const nextFeatured = !p.isFeatured;
    await updateProduct(p.id, { isFeatured: nextFeatured });
    showToast(
      nextFeatured
        ? `"${p.name}" marked as Featured on website.`
        : `"${p.name}" removed from Featured.`,
      'info'
    );
  };

  const handleImageFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImageUploadError(null);
    setIsUploadingImage(true);
    try {
      const res = await uploadWebsiteAsset({
        file,
        folder: 'products',
        websiteId: formData.websiteId || primaryWebsite?.id || undefined,
      });
      if (res.publicUrl && !res.error) {
        setFormData((prev) => ({ ...prev, imageUrl: res.publicUrl! }));
        showToast('Product image uploaded.', 'success');
      } else {
        const msg = res.error?.message || 'Image upload failed.';
        setImageUploadError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setIsUploadingImage(false);
    }
  };

  const parseDiscountValue = (raw: string | number, basePrice: number): number | undefined => {
    if (raw === '' || raw === null || raw === undefined) return undefined;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
    if (parsed >= basePrice) return undefined;
    return parsed;
  };

  const handleSaveAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const basePrice = Math.max(0, Number(formData.price) || 0);
    if (
      formData.discountPrice !== '' &&
      Number(formData.discountPrice) > 0 &&
      Number(formData.discountPrice) >= basePrice
    ) {
      showToast('Discount price must be lower than the regular selling price.', 'warning');
      return;
    }

    if (selectedCategoryScopePartition.incompatibleCategories.length > 0) {
      const names = selectedCategoryScopePartition.incompatibleCategories.map((c) => c.name).join(', ');
      showToast(
        `Remove incompatible website-specific category (${names}) before saving for this storefront.`,
        'warning'
      );
      return;
    }

    setIsSavingProduct(true);
    try {
      const selectedCategoryIds = Array.isArray(formData.categoryIds) ? formData.categoryIds : [];
      const selectedCats = storeCategories.filter((c) => selectedCategoryIds.includes(c.id));
      const primaryCat = selectedCats[0] || (formData.categoryId ? storeCategories.find((c) => c.id === formData.categoryId) : undefined);
      const categoryLabel = selectedCats.length > 0
        ? selectedCats.map((c) => c.name).join(', ')
        : primaryCat?.name || formData.category.trim() || UNCATEGORIZED_LABEL;

      const created = await addProduct({
        name: formData.name.trim(),
        sku: formData.sku.trim(),
        categoryIds: selectedCategoryIds,
        categoryId: primaryCat?.id || undefined,
        category: categoryLabel,
        price: basePrice,
        discountPrice: parseDiscountValue(formData.discountPrice, basePrice),
        costPrice: Math.max(0, Number(formData.costPrice) || 0),
        stock: Math.max(0, Math.trunc(Number(formData.stock) || 0)),
        lowStockThreshold: Math.max(1, Math.trunc(Number(formData.lowStockThreshold) || 5)),
        status: formData.status,
        description: formData.description.trim(),
        image: formData.imageUrl.trim() || undefined,
        websiteId: formData.websiteId || undefined,
        isVisible: Boolean(formData.websiteId) && formData.isVisible,
        sortOrder: Number(formData.sortOrder) || 0,
        isFeatured: Boolean(formData.isFeatured),
      });
      if (created) {
        setIsAddModalOpen(false);
      }
    } finally {
      setIsSavingProduct(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProduct) return;
    const basePrice = Math.max(0, Number(formData.price) || 0);
    if (
      formData.discountPrice !== '' &&
      Number(formData.discountPrice) > 0 &&
      Number(formData.discountPrice) >= basePrice
    ) {
      showToast('Discount price must be lower than the regular selling price.', 'warning');
      return;
    }

    if (selectedCategoryScopePartition.incompatibleCategories.length > 0) {
      const names = selectedCategoryScopePartition.incompatibleCategories.map((c) => c.name).join(', ');
      showToast(
        `Remove incompatible website-specific category (${names}) before saving for this storefront.`,
        'warning'
      );
      return;
    }

    setIsSavingProduct(true);
    try {
      const selectedCategoryIds = Array.isArray(formData.categoryIds) ? formData.categoryIds : [];
      const selectedCats = storeCategories.filter((c) => selectedCategoryIds.includes(c.id));
      const primaryCat = selectedCats[0] || (formData.categoryId ? storeCategories.find((c) => c.id === formData.categoryId) : undefined);
      const categoryLabel = selectedCats.length > 0
        ? selectedCats.map((c) => c.name).join(', ')
        : primaryCat?.name || formData.category.trim() || UNCATEGORIZED_LABEL;
      const prevWebsiteId = activeProduct.websiteId || '';
      const websiteChanged = formData.websiteId !== prevWebsiteId;

      const updated = await updateProduct(activeProduct.id, {
        name: formData.name.trim(),
        sku: formData.sku.trim(),
        ...(categoriesDirty
          ? {
              categoryIds: selectedCategoryIds,
              categoryId: primaryCat?.id || undefined,
              category: categoryLabel,
            }
          : {}),
        price: basePrice,
        discountPrice: parseDiscountValue(formData.discountPrice, basePrice),
        costPrice: Math.max(0, Number(formData.costPrice) || 0),
        stock: Math.max(0, Math.trunc(Number(formData.stock) || 0)),
        lowStockThreshold: Math.max(1, Math.trunc(Number(formData.lowStockThreshold) || 5)),
        status: formData.status,
        description: formData.description.trim(),
        image: formData.imageUrl.trim(),
        ...(websiteChanged ? { websiteId: formData.websiteId } : {}),
        isVisible: websiteChanged ? Boolean(formData.websiteId) && formData.isVisible : formData.isVisible,
        sortOrder: Number(formData.sortOrder) || 0,
        isFeatured: Boolean(formData.isFeatured),
      });
      if (updated) {
        setIsEditModalOpen(false);
      }
    } finally {
      setIsSavingProduct(false);
    }
  };

  const handlePublishAction = async (p: Product) => {
    const targetSiteId = p.websiteId || primaryWebsite?.id;
    if (!targetSiteId) {
      showToast('Create your GoAMAAS Website first before publishing products.', 'warning');
      return;
    }
    setPublishingProductId(p.id);
    try {
      await publishProductToWebsite(p.id, targetSiteId);
    } finally {
      setPublishingProductId(null);
    }
  };

  const handleUnpublishAction = async (p: Product) => {
    const syncInfo = productSyncMap.get(p.id);
    const targetSiteId = p.websiteId || syncInfo?.website?.id || primaryWebsite?.id;
    setPublishingProductId(p.id);
    try {
      await unpublishProductFromWebsite(p.id, targetSiteId);
    } finally {
      setPublishingProductId(null);
    }
  };

  const handleSaveStockAdjust = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeProduct) {
      adjustProductStock(activeProduct.id, stockAdjustDelta, stockAdjustReason);
    }
    setIsStockAdjustModalOpen(false);
  };

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  const renderWebsiteSyncStatus = (state: ProductWebsiteSyncState, productId?: string) => {
    const liveStatus = productId ? productSyncStatusMap[productId] : undefined;

    if (liveStatus === 'saving') {
      return <StatusBadge tone="pending" label={lang === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'} />;
    }
    if (liveStatus === 'syncing') {
      return (
        <StatusBadge
          tone="info"
          label={lang === 'bn' ? 'ওয়েবসাইটে সিঙ্ক হচ্ছে...' : 'Syncing with website...'}
        />
      );
    }
    if (liveStatus === 'error' && productId) {
      return (
        <div className="flex items-center gap-1.5 flex-wrap">
          <StatusBadge
            tone="rejected"
            label={lang === 'bn' ? 'সিঙ্ক ব্যর্থ' : 'Sync failed'}
          />
          <button
            type="button"
            onClick={() => void retryProductWebsiteSync(productId)}
            className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            {lang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
          </button>
        </div>
      );
    }

    if (state === 'published') {
      return (
        <StatusBadge
          tone="live"
          label={lang === 'bn' ? 'ওয়েবসাইটে লাইভ' : 'Live on website'}
        />
      );
    }
    if (state === 'update_pending') {
      return <StatusBadge tone="pending" label={lang === 'bn' ? 'আপডেট বাকি' : 'Update Pending'} />;
    }
    if (state === 'unavailable') {
      return <StatusBadge tone="rejected" label={lang === 'bn' ? 'স্টক শেষ' : 'Out of Stock'} />;
    }
    return <StatusBadge tone="draft" label={lang === 'bn' ? 'খসড়া' : 'Draft'} />;
  };

  return (
    <div className="space-y-6">
      {/* Title & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {lang === 'bn'
              ? 'পণ্য ও ওয়েবসাইট ক্যাটালগ'
              : commerceSpecialization === 'fashion'
              ? 'Apparel & Collections Catalog'
              : commerceSpecialization === 'grocery'
              ? 'Grocery & Fresh Pantry Catalog'
              : commerceSpecialization === 'electronics'
              ? 'Devices & Electronics Catalog'
              : 'Products & Website Catalog'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'bn'
              ? 'পণ্যের মূল্য, স্টক পরিচালনা করুন এবং সরাসরি আপনার পাবলিক ওয়েবসাইটে প্রকাশ করুন।'
              : commerceSpecialization === 'fashion'
              ? 'Manage apparel SKUs, sizes/fabric notes, seasonal pricing, and storefront lookbooks.'
              : commerceSpecialization === 'grocery'
              ? 'Manage daily essentials, unit weights, stock thresholds, and local zone delivery items.'
              : commerceSpecialization === 'electronics'
              ? 'Manage devices, specs, warranty terms, stock alerts, and storefront availability.'
              : 'Manage inventory, pricing, discounts, and publish products directly to your live storefront.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link
            to="/dashboard/categories"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Tags className="w-3.5 h-3.5 text-slate-500" />
            <span>{lang === 'bn' ? 'ক্যাটাগরি' : 'Manage Categories'}</span>
          </Link>
          {primaryWebsite && (
            <a
              href={`/s/${primaryWebsite.subdomain}#services`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{lang === 'bn' ? 'ওয়েবসাইট দেখুন' : 'Preview Storefront'}</span>
              <ExternalLink className="w-3 h-3 text-slate-400" />
            </a>
          )}

          {/* View Mode Toggle */}
          <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-md ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Table View"
            >
              <List className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded-md ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Card Grid View"
            >
              <Grid className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'bn' ? 'নতুন পণ্য যোগ করুন' : 'Add Product'}</span>
          </button>
        </div>
      </div>

      {isStoreInitializing && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/50 text-xs text-blue-700 dark:text-blue-300">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>
            {lang === 'bn'
              ? 'আপনার স্টোর ওয়ার্কস্পেস প্রস্তুত হচ্ছে...'
              : 'Preparing your store workspace...'}
          </span>
        </div>
      )}

      {commerceSpecialization !== 'standard' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
          <span>
            {commerceSpecialization === 'fashion' &&
              'Fashion tips: include available sizes (S–XL), colors, and fabric care inside each item description.'}
            {commerceSpecialization === 'grocery' &&
              'Grocery tips: specify pack weight/unit (e.g. 1 kg, 500 ml) and shelf-life or storage guidance.'}
            {commerceSpecialization === 'electronics' &&
              'Electronics tips: list key specs (RAM, storage, model) and official warranty coverage in the description.'}
          </span>
          {businessCapabilities.showPaymentDeliveryNav && (
            <Link
              to="/dashboard/payment-delivery"
              className="text-blue-600 dark:text-blue-400 font-semibold hover:underline whitespace-nowrap shrink-0"
            >
              {commerceSpecialization === 'grocery' ? 'Configure Delivery Zones →' : 'Delivery & Policies →'}
            </Link>
          )}
        </div>
      )}

      {!isStoreInitializing && (storeInitStatus === 'error' || storeInitStatus === 'missing') && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <p className="font-semibold">
                {storeInitStatus === 'missing'
                  ? lang === 'bn'
                    ? 'স্টোর ওয়ার্কস্পেস পাওয়া যায়নি'
                    : 'Store Workspace Not Created Yet'
                  : lang === 'bn'
                  ? 'স্টোর ওয়ার্কস্পেস লোড করতে সমস্যা হয়েছে'
                  : 'Store Workspace Needs Attention'}
              </p>
              <p className="text-[11px] opacity-90 mt-0.5">
                {storeInitError ||
                  (lang === 'bn'
                    ? 'পণ্য যোগ করার আগে আপনার স্টোর সেটআপ পুনরায় চেষ্টা করুন।'
                    : 'Unable to load your active store right now. Click Retry Workspace Setup to recover.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void retryStoreInitialization()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry Workspace Setup'}</span>
          </button>
        </div>
      )}

      {/* Website Publishing State Segmented Filter */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 text-xs">
        {[
          { key: 'all', label: 'All Products', count: syncSummaryCounts.all },
          { key: 'published', label: 'Published on Website', count: syncSummaryCounts.published },
          { key: 'update_pending', label: 'Update Pending', count: syncSummaryCounts.update_pending },
          { key: 'draft', label: 'Draft / Not Published', count: syncSummaryCounts.draft },
          { key: 'unavailable', label: 'Unavailable / Out of Stock', count: syncSummaryCounts.unavailable },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => {
              setSelectedWebsiteSyncFilter(tab.key as any);
              setCurrentPage(1);
            }}
            className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 cursor-pointer ${
              selectedWebsiteSyncFilter === tab.key
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800'
            }`}
          >
            <span>{tab.label}</span>
            <span className="font-mono text-[10px] tabular-nums opacity-80">({tab.count})</span>
          </button>
        ))}
      </div>

      {/* Filter and Search Bar */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 text-xs">
        {/* Search */}
        <div className="relative w-full md:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search by product name, SKU, or category..."
            className="w-full min-h-[38px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-blue-500"
          />
        </div>

        {/* Category, Stock Status & Sort Dropdowns */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Category:</span>
            <select
              value={selectedCategory}
              onChange={(e) => {
                setSelectedCategory(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden"
            >
              {categoryFilterOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Stock:</span>
            <select
              value={selectedStockStatus}
              onChange={(e) => {
                setSelectedStockStatus(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden"
            >
              <option value="all">All Stock Levels</option>
              <option value="in">In Stock</option>
              <option value="low">Low Stock Alerts</option>
              <option value="out">Out of Stock</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Sort:</span>
            <select
              value={sortField}
              onChange={(e) => {
                const next = e.target.value as typeof sortField;
                setSortField(next);
                setSortOrder(next === 'sortOrder' || next === 'name' ? 'asc' : 'desc');
              }}
              className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden"
            >
              <option value="sortOrder">Storefront Order</option>
              <option value="salesCount">Best Selling</option>
              <option value="name">Name (A–Z)</option>
              <option value="price">Price</option>
              <option value="stock">Stock Level</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Content: Table or Grid */}
      {products.length === 0 ? (
        <EmptyState
          icon={Package}
          title={t.workspace.products.emptyTitle}
          description={t.workspace.products.emptyDesc}
          primaryAction={{
            label: t.workspace.products.emptyCta,
            onClick: handleOpenAdd,
            icon: Plus,
          }}
        />
      ) : paginatedProducts.length === 0 ? (
        <EmptyState
          icon={Search}
          title={lang === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি' : 'No products match these filters'}
          description={
            lang === 'bn'
              ? 'অনুসন্ধান শব্দ বা ফিল্টার পরিবর্তন করে আবার চেষ্টা করুন।'
              : 'Try clearing your search box or switching the category/stock filter.'
          }
          primaryAction={{
            label: lang === 'bn' ? 'সব পণ্য দেখুন' : 'Reset Filters',
            onClick: () => {
              setSearch('');
              setSelectedCategory('all');
              setSelectedStockStatus('all');
              setSelectedWebsiteSyncFilter('all');
            },
          }}
        />
      ) : viewMode === 'table' ? (
        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
          {/* Mobile Product Cards */}
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {paginatedProducts.map((p, idx) => {
              const isLow = p.stock <= p.lowStockThreshold && p.stock > 0;
              const isOut = p.stock <= 0;
              const syncInfo =
                productSyncMap.get(p.id) || computeProductWebsiteSyncState(p, myWebsites);
              const targetWebsite = syncInfo.website || primaryWebsite;
              const { unitPrice } = getEffectiveProductUnitPrice(p);
              const isBusy = publishingProductId === p.id;
              const hasPublishedEntry = Boolean(syncInfo.publishedItem);
              const globalIdx = (currentPage - 1) * itemsPerPage + idx;

              return (
                <div key={`mob-${p.id}`} className="p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    {p.image ? (
                      <img
                        src={p.image}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="w-14 h-14 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center shrink-0">
                        <Package className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {p.name}
                        </h3>
                        <span className="font-mono font-bold text-sm tabular-nums text-slate-900 dark:text-white shrink-0">
                          ৳{unitPrice.toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {p.sku} ·{' '}
                        {getProductCategoryDisplayLabel(p, storeCategories, {
                          includeInactive: true,
                          fallbackLabel: UNCATEGORIZED_LABEL,
                        })}{' '}
                        ·{' '}
                        <span
                          className={
                            isOut
                              ? 'text-rose-600 font-semibold'
                              : isLow
                              ? 'text-amber-600 font-semibold'
                              : 'text-emerald-600 font-semibold'
                          }
                        >
                          {p.stock} in stock
                        </span>
                      </p>
                      <div className="mt-2">{renderWebsiteSyncStatus(syncInfo.state, p.id)}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      {targetWebsite && syncInfo.state !== 'published' && p.stock > 0 && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePublishAction(p)}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          {syncInfo.state === 'update_pending' ? 'Update Site' : 'Publish'}
                        </button>
                      )}
                      {hasPublishedEntry && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUnpublishAction(p)}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          Unpublish
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleMoveProductOrder(p, 'up')}
                        disabled={globalIdx === 0}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 disabled:opacity-30 cursor-pointer"
                        title={t.workspace.products.moveUpLabel}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMoveProductOrder(p, 'down')}
                        disabled={globalIdx === filteredProducts.length - 1}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 disabled:opacity-30 cursor-pointer"
                        title={t.workspace.products.moveDownLabel}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateProduct(p)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 cursor-pointer"
                        title={t.workspace.products.duplicateBtn}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(p)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                        title="Edit"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveProduct(p);
                          setIsDeleteDialogOpen(true);
                        }}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-500 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-semibold">
                <tr>
                  <th className="py-3 px-4">
                    <button
                      onClick={() => toggleSort('name')}
                      className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Product</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">SKU · Category</th>
                  <th className="py-3 px-4">Website Publishing</th>
                  <th className="py-3 px-4 text-right">
                    <button
                      onClick={() => toggleSort('price')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Price</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      onClick={() => toggleSort('stock')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Stock</span>
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">Website &amp; Catalog Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedProducts.map((p) => {
                  const isLow = p.stock <= p.lowStockThreshold && p.stock > 0;
                  const isOut = p.stock <= 0;
                  const syncInfo =
                    productSyncMap.get(p.id) || computeProductWebsiteSyncState(p, myWebsites);
                  const targetWebsite = syncInfo.website || primaryWebsite;
                  const { unitPrice, hasDiscount, originalPrice } = getEffectiveProductUnitPrice(p);
                  const isBusy = publishingProductId === p.id;
                  const hasPublishedEntry = Boolean(syncInfo.publishedItem);

                  return (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          {p.image ? (
                            <img
                              src={p.image}
                              alt={p.name}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center shrink-0">
                              <Package className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white max-w-xs truncate">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-slate-400 line-clamp-1">
                              {p.description || 'No description provided'}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400 block">
                          {p.sku}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {getProductCategoryDisplayLabel(p, storeCategories, {
                            includeInactive: true,
                            fallbackLabel: UNCATEGORIZED_LABEL,
                          })}{' '}
                          · <span className="capitalize">{p.status}</span>
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="space-y-0.5">
                          {renderWebsiteSyncStatus(syncInfo.state, p.id)}
                          {targetWebsite ? (
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-mono">
                              <span className="truncate max-w-[150px]">
                                {targetWebsite.fullDomainUrl}
                              </span>
                              <span aria-hidden="true">·</span>
                              <a
                                href={`/s/${targetWebsite.subdomain}#services`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 dark:text-blue-400 hover:underline font-sans whitespace-nowrap"
                              >
                                Preview
                              </a>
                            </div>
                          ) : (
                            <Link
                              to="/create-website"
                              className="block text-[10px] text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              Connect a website →
                            </Link>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        <span className="font-bold text-slate-900 dark:text-white">
                          ৳{unitPrice.toLocaleString()}
                        </span>
                        {hasDiscount && originalPrice ? (
                          <span className="block text-[10px] text-slate-400 line-through">
                            ৳{originalPrice.toLocaleString()}
                          </span>
                        ) : (
                          <span className="block text-[10px] text-slate-400">
                            Cost ৳{p.costPrice.toLocaleString()}
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        <span
                          className={`font-bold ${
                            isOut
                              ? 'text-rose-600 dark:text-rose-400'
                              : isLow
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {p.stock} units
                        </span>
                        {isLow && (
                          <span className="block text-[10px] text-amber-600 dark:text-amber-400 font-sans">
                            Low (&le;{p.lowStockThreshold})
                          </span>
                        )}
                        {isOut && (
                          <span className="block text-[10px] text-rose-600 dark:text-rose-400 font-sans">
                            Out of stock
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {targetWebsite && syncInfo.state === 'draft' && p.stock > 0 && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handlePublishAction(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Globe className="w-3 h-3" />
                              )}
                              <span>Publish to Website</span>
                            </button>
                          )}

                          {targetWebsite && syncInfo.state === 'update_pending' && p.stock > 0 && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handlePublishAction(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>Update on Website</span>
                            </button>
                          )}

                          {hasPublishedEntry && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUnpublishAction(p)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-600 dark:text-slate-300 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              title="Remove from public website storefront"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <EyeOff className="w-3 h-3" />
                              )}
                              <span>Unpublish</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleMoveProductOrder(p, 'up')}
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            title={t.workspace.products.moveUpLabel}
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMoveProductOrder(p, 'down')}
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            title={t.workspace.products.moveDownLabel}
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateProduct(p)}
                            className="p-1.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                            title={t.workspace.products.duplicateBtn}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleFeatured(p)}
                            className={`p-1.5 cursor-pointer transition-colors ${
                              p.isFeatured
                                ? 'text-amber-500 hover:text-amber-600'
                                : 'text-slate-300 dark:text-slate-600 hover:text-amber-400'
                            }`}
                            title={
                              p.isFeatured
                                ? 'Featured on storefront (click to remove)'
                                : 'Mark as Featured on storefront'
                            }
                          >
                            <Star className={`w-3.5 h-3.5 ${p.isFeatured ? 'fill-amber-400' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProduct(p);
                              setIsDetailModalOpen(true);
                            }}
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            title="View Product Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProduct(p);
                              setStockAdjustDelta(10);
                              setIsStockAdjustModalOpen(true);
                            }}
                            className="p-1.5 text-blue-500 hover:text-blue-700 cursor-pointer"
                            title="Adjust Stock"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(p)}
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            title="Edit Product"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProduct(p);
                              setIsDeleteDialogOpen(true);
                            }}
                            className="p-1.5 text-rose-400 hover:text-rose-600 cursor-pointer"
                            title="Delete Product"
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
      ) : (
        /* Card Grid View */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {paginatedProducts.map((p) => {
            const isLow = p.stock <= p.lowStockThreshold && p.stock > 0;
            const isOut = p.stock <= 0;
            const syncInfo =
              productSyncMap.get(p.id) || computeProductWebsiteSyncState(p, myWebsites);
            const targetWebsite = syncInfo.website || primaryWebsite;
            const { unitPrice, hasDiscount, originalPrice } = getEffectiveProductUnitPrice(p);
            const isBusy = publishingProductId === p.id;
            const hasPublishedEntry = Boolean(syncInfo.publishedItem);

            return (
              <div
                key={p.id}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between overflow-hidden hover:border-blue-500/50 transition-colors"
              >
                {p.image ? (
                  <div className="aspect-[16/10] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <img
                      src={p.image}
                      alt={p.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="aspect-[16/10] w-full bg-slate-50 dark:bg-slate-800/50 flex items-center justify-center text-slate-300 dark:text-slate-600">
                    <Package className="w-8 h-8" />
                  </div>
                )}

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="font-mono text-blue-600 dark:text-blue-400 truncate">
                        {p.sku} ·{' '}
                        {getProductCategoryDisplayLabel(p, storeCategories, {
                          includeInactive: true,
                          fallbackLabel: UNCATEGORIZED_LABEL,
                        })}
                      </span>
                      {renderWebsiteSyncStatus(syncInfo.state, p.id)}
                    </div>

                    <h3 className="font-bold text-sm text-slate-900 dark:text-white line-clamp-1">
                      {p.name}
                    </h3>
                    <p className="text-xs text-slate-500 line-clamp-2">
                      {p.description || 'No detailed specifications recorded.'}
                    </p>

                    <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100 dark:border-slate-800 font-mono tabular-nums">
                      <div>
                        <span className="text-slate-400 text-[10px] font-sans block">Price</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          ৳{unitPrice.toLocaleString()}
                        </span>
                        {hasDiscount && originalPrice && (
                          <span className="ml-1.5 text-[10px] text-slate-400 line-through">
                            ৳{originalPrice.toLocaleString()}
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 text-[10px] font-sans block">Stock</span>
                        <span
                          className={`font-bold ${
                            isOut
                              ? 'text-rose-600 dark:text-rose-400'
                              : isLow
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {p.stock} units
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      {targetWebsite && syncInfo.state !== 'published' && p.stock > 0 && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePublishAction(p)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap"
                        >
                          {syncInfo.state === 'update_pending' ? 'Update Site' : 'Publish'}
                        </button>
                      )}
                      {hasPublishedEntry && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUnpublishAction(p)}
                          className="px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                        >
                          Unpublish
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleFeatured(p)}
                        className={`p-1 cursor-pointer transition-colors ${
                          p.isFeatured
                            ? 'text-amber-500 hover:text-amber-600'
                            : 'text-slate-300 dark:text-slate-600 hover:text-amber-400'
                        }`}
                        title={
                          p.isFeatured
                            ? 'Featured on storefront (click to remove)'
                            : 'Mark as Featured on storefront'
                        }
                      >
                        <Star className={`w-3.5 h-3.5 ${p.isFeatured ? 'fill-amber-400' : ''}`} />
                      </button>
                      {targetWebsite && (
                        <a
                          href={`/s/${targetWebsite.subdomain}#services`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1 text-slate-400 hover:text-blue-600"
                          title="Preview on Website"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveProduct(p);
                          setIsStockAdjustModalOpen(true);
                        }}
                        className="p-1 text-blue-500 hover:text-blue-700 cursor-pointer"
                        title="Adjust Stock"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateProduct(p)}
                        className="p-1 text-slate-400 hover:text-blue-600 cursor-pointer"
                        title={t.workspace.products.duplicateBtn}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(p)}
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        title="Edit Product"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveProduct(p);
                          setIsDeleteDialogOpen(true);
                        }}
                        className="p-1 text-rose-400 hover:text-rose-600 cursor-pointer"
                        title="Delete Product"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
          <div className="font-mono tabular-nums">
            Showing {(currentPage - 1) * itemsPerPage + 1} to{' '}
            {Math.min(currentPage * itemsPerPage, filteredProducts.length)} of{' '}
            {filteredProducts.length} items
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 font-semibold text-slate-900 dark:text-white font-mono tabular-nums">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal (Beginner-First Essential Fields + Progressive Disclosure) */}
      <Modal
        isOpen={isAddModalOpen || isEditModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setIsEditModalOpen(false);
        }}
        title={
          isAddModalOpen
            ? t.workspace.products.addProductBtn
            : `${lang === 'bn' ? 'পণ্য সম্পাদনা' : 'Edit Product'} — ${activeProduct?.name || ''}`
        }
        maxWidth="lg"
      >
        <form onSubmit={isAddModalOpen ? handleSaveAdd : handleSaveEdit} className="space-y-4">
          {/* Step 1: Product Photo Upload (Gallery + Mobile Camera) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-200 block">
                  {lang === 'bn' ? 'পণ্যের ছবি' : 'Product Photo'}
                </label>
                <p className="text-[11px] text-slate-500">
                  {t.workspace.products.galleryCameraHint}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {formData.imageUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setFormData((prev) => ({ ...prev, imageUrl: '' }));
                      setImageUploadError(null);
                    }}
                    className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-medium cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
                <label className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shadow-xs">
                  {isUploadingImage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                  <span>{formData.imageUrl ? 'Replace Photo' : 'Upload / Take Photo'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                    onChange={handleImageFileUpload}
                    disabled={isUploadingImage}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {imageUploadError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{imageUploadError}</p>
            )}

            {formData.imageUrl && (
              <div className="flex items-center gap-3 pt-1">
                <div className="relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 bg-white dark:bg-slate-900">
                  <img
                    src={formData.imageUrl}
                    alt="Product preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <p className="text-[11px] text-slate-500 truncate flex-1">
                  Photo ready — shoppers will see this on your storefront.
                </p>
              </div>
            )}
          </div>

          {/* Essential Fields: Name, Selling Price, Stock */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Product Name *
            </label>
            <input
              type="text"
              required
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="e.g. Handwoven Jamdani Saree"
              className="w-full min-h-[40px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Selling Price (৳) *
              </label>
              <input
                type="number"
                required
                min={0}
                value={formData.price}
                onChange={(e) => setFormData({ ...formData, price: Number(e.target.value) })}
                className="w-full min-h-[40px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Stock Quantity *
              </label>
              <input
                type="number"
                required
                min={0}
                value={formData.stock}
                onChange={(e) =>
                  setFormData({ ...formData, stock: Math.max(0, Number(e.target.value)) })
                }
                className="w-full min-h-[40px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums"
              />
            </div>
          </div>

          {/* Product Category (Multi-Select Searchable Selector + Inline Creation) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Product Categories (Select Multiple)
              </label>
              <button
                type="button"
                onClick={() => {
                  setIsInlineCategoryOpen((prev) => !prev);
                  setIsCategoryPickerOpen(false);
                  setInlineCategoryError(null);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>{isInlineCategoryOpen ? 'Close New Category' : 'Create Category'}</span>
              </button>
            </div>

            {/* Selected category badges / pills */}
            {(() => {
              const selectedCats = storeCategories.filter(
                (c) => formData.categoryIds && formData.categoryIds.includes(c.id)
              );
              return selectedCats.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                    {selectedCats.map((cat) => {
                      const isIncompatible = selectedCategoryScopePartition.incompatibleIds.includes(cat.id);
                      const scopeLabel = getCategoryScopeLabel(cat, myWebsites);
                      return (
                        <span
                          key={cat.id}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                            isIncompatible
                              ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                              : 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                          }`}
                          title={isIncompatible ? `Website-only category (${scopeLabel}) does not match selected storefront` : scopeLabel}
                        >
                          <Tags className={`w-3 h-3 ${isIncompatible ? 'text-amber-600' : 'text-blue-500'}`} />
                          <span>{cat.name}</span>
                          {cat.websiteId && (
                            <span className="text-[10px] opacity-80 font-medium">({scopeLabel})</span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setCategoriesDirty(true);
                              setFormData((prev) => {
                                const nextIds = prev.categoryIds.filter((id) => id !== cat.id);
                                const remaining = storeCategories.filter((sc) => nextIds.includes(sc.id));
                                return {
                                  ...prev,
                                  categoryIds: nextIds,
                                  categoryId: nextIds[0] || '',
                                  category: remaining.map((sc) => sc.name).join(', ') || UNCATEGORIZED_LABEL,
                                };
                              });
                            }}
                            className="hover:text-blue-900 dark:hover:text-white cursor-pointer ml-0.5"
                            title={`Remove ${cat.name}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setCategoriesDirty(true);
                        setFormData((prev) => ({
                          ...prev,
                          categoryIds: [],
                          categoryId: '',
                          category: UNCATEGORIZED_LABEL,
                        }));
                      }}
                      className="text-[11px] text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 font-medium px-1 cursor-pointer self-center"
                    >
                      Clear All
                    </button>
                  </div>
                  {selectedCategoryScopePartition.incompatibleCategories.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-300">
                      <span>
                        <strong>{selectedCategoryScopePartition.incompatibleCategories.map((c) => c.name).join(', ')}</strong>{' '}
                        belongs to a different website than the selected storefront. Remove it or switch the product storefront before saving.
                      </span>
                      <button
                        type="button"
                        onClick={handleRemoveIncompatibleCategories}
                        className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[10px] cursor-pointer whitespace-nowrap"
                      >
                        Remove Incompatible
                      </button>
                    </div>
                  )}
                </div>
              ) : null;
            })()}

            <div className="relative">
              <button
                type="button"
                onClick={() => setIsCategoryPickerOpen((prev) => !prev)}
                className="w-full min-h-[40px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2 truncate">
                  <Tags className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="truncate">
                    {formData.categoryIds && formData.categoryIds.length > 0
                      ? `${formData.categoryIds.length} categories selected: ${storeCategories
                          .filter((c) => formData.categoryIds.includes(c.id))
                          .map((c) => c.name)
                          .join(', ')}`
                      : 'Select product categories...'}
                  </span>
                </span>
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              {isCategoryPickerOpen && (
                <div className="mt-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden z-20">
                  <div className="p-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={categoryPickerQuery}
                        onChange={(e) => setCategoryPickerQuery(e.target.value)}
                        placeholder="Search categories to assign..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                    <button
                      type="button"
                      onClick={() => {
                        setCategoriesDirty(true);
                        setFormData((prev) => ({
                          ...prev,
                          categoryIds: [],
                          categoryId: '',
                          category: UNCATEGORIZED_LABEL,
                        }));
                      }}
                      className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-slate-600 dark:text-slate-300 font-medium">
                        {UNCATEGORIZED_LABEL} (No Categories)
                      </span>
                      {(!formData.categoryIds || formData.categoryIds.length === 0) && (
                        <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      )}
                    </button>

                    {filteredPickerCategories.length === 0 ? (
                      <div className="px-3 py-3 text-[11px] text-slate-500 text-center">
                        No matching categories found.
                      </div>
                    ) : (
                      filteredPickerCategories.map((cat) => {
                        const isSelected =
                          Array.isArray(formData.categoryIds) && formData.categoryIds.includes(cat.id);
                        const isCompatible = isProductCompatibleWithCategory(
                          { storeId: activeStore?.id, websiteId: formData.websiteId || null },
                          cat
                        );
                        const scopeLabel = getCategoryScopeLabel(cat, myWebsites);
                        const isDisabled = !isCompatible && !isSelected;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            disabled={isDisabled}
                            onClick={() => {
                              if (isDisabled) return;
                              setCategoriesDirty(true);
                              setFormData((prev) => {
                                const prevIds = Array.isArray(prev.categoryIds) ? prev.categoryIds : [];
                                const nextIds = isSelected
                                  ? prevIds.filter((id) => id !== cat.id)
                                  : [...prevIds, cat.id];
                                const remaining = storeCategories.filter((sc) => nextIds.includes(sc.id));
                                return {
                                  ...prev,
                                  categoryIds: nextIds,
                                  categoryId: nextIds[0] || '',
                                  category: remaining.map((sc) => sc.name).join(', ') || UNCATEGORIZED_LABEL,
                                };
                              });
                            }}
                            title={
                              isDisabled
                                ? `Restricted to ${scopeLabel}. Change Target Storefront under More Options to assign.`
                                : undefined
                            }
                            className={`w-full px-3 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                              isDisabled
                                ? 'opacity-50 cursor-not-allowed bg-slate-50/60 dark:bg-slate-900/40'
                                : isSelected
                                ? 'bg-blue-50/60 dark:bg-blue-950/30 cursor-pointer'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              {cat.imageUrl ? (
                                <img
                                  src={cat.imageUrl}
                                  alt={cat.name}
                                  className="w-6 h-6 rounded object-cover shrink-0"
                                />
                              ) : (
                                <div className="w-6 h-6 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                                  <Tags className="w-3 h-3 text-slate-400" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <span className="font-medium text-slate-900 dark:text-white truncate block">
                                  {cat.name}
                                </span>
                                <span className="text-[10px] font-mono text-slate-400 truncate block">
                                  /category/{cat.slug}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-medium max-w-[110px] truncate ${
                                  cat.websiteId
                                    ? isCompatible
                                      ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                                      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {scopeLabel}
                              </span>
                              {!cat.isActive && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-500">
                                  Disabled
                                </span>
                              )}
                              <div
                                className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                                  isSelected
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                                }`}
                              >
                                {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                              </div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="p-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsCategoryPickerOpen(false);
                        setIsInlineCategoryOpen(true);
                        setInlineCategoryName(categoryPickerQuery.trim());
                        setInlineCategoryError(null);
                      }}
                      className="py-1.5 px-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create New Category</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCategoryPickerOpen(false)}
                      className="py-1.5 px-3 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300 text-xs font-semibold cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>

            {isInlineCategoryOpen && (
              <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    New Store Category
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsInlineCategoryOpen(false)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {inlineCategoryError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    {inlineCategoryError}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={inlineCategoryName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setInlineCategoryName(val);
                      setInlineCategoryError(null);
                      if (!inlineCategorySlug) {
                        // preview stays auto unless typed
                      }
                    }}
                    placeholder="Category name (e.g. Footwear)"
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={inlineCategorySlug}
                    onChange={(e) =>
                      setInlineCategorySlug(
                        e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
                      )
                    }
                    placeholder="Optional slug (auto if blank)"
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <input
                  type="text"
                  value={inlineCategoryDesc}
                  onChange={(e) => setInlineCategoryDesc(e.target.value)}
                  placeholder="Optional short description"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
                {formData.websiteId ? (
                  <select
                    value={inlineCategoryWebsiteId === formData.websiteId ? inlineCategoryWebsiteId : ''}
                    onChange={(e) => setInlineCategoryWebsiteId(e.target.value)}
                    aria-label="New category scope"
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="">Scope: Store-level (All websites &amp; legacy products)</option>
                    <option value={formData.websiteId}>
                      Scope: Only {myWebsites.find((s) => s.id === formData.websiteId)?.businessName || 'selected website'}
                    </option>
                  </select>
                ) : (
                  <p className="text-[10px] text-slate-500">
                    Scope: Store-level (usable across all websites &amp; legacy products in this store).
                  </p>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsInlineCategoryOpen(false)}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSavingInlineCategory}
                    onClick={() => void handleCreateInlineCategory()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    {isSavingInlineCategory && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>Save & Select Category</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Short Description
            </label>
            <textarea
              rows={2}
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder={
                commerceSpecialization === 'fashion'
                  ? 'e.g. Sizes S–XXL · Colors: Navy, Olive · 100% combed cotton, hand wash...'
                  : commerceSpecialization === 'grocery'
                  ? 'e.g. 1 kg sealed pack · Farm fresh harvest · Store in a cool, dry place...'
                  : commerceSpecialization === 'electronics'
                  ? 'e.g. Model X2 · 16GB RAM / 512GB SSD · 12-month official brand warranty...'
                  : 'Write 1–2 friendly sentences about specifications, size, or what makes this special...'
              }
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          {myWebsites.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/70 dark:border-blue-900/40">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formData.isVisible && Boolean(formData.websiteId)}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      websiteId: e.target.checked ? formData.websiteId || primaryWebsite?.id || '' : formData.websiteId,
                      isVisible: e.target.checked,
                    })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Show this product on my website</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formData.isFeatured}
                  onChange={(e) => setFormData({ ...formData, isFeatured: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                <span>{t.workspace.products.featuredLabel}</span>
              </label>
            </div>
          )}

          {/* Progressive Disclosure: More Product Options */}
          <details className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-300 select-none">
              {t.workspace.products.moreOptionsLabel}
            </summary>

            <div className="pt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  SKU / Product Code
                </label>
                <input
                  type="text"
                  required
                  value={formData.sku}
                  onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Discount Price (৳)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={formData.discountPrice}
                    onChange={(e) => setFormData({ ...formData, discountPrice: e.target.value })}
                    placeholder="Optional sale price"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Cost Price (৳)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={formData.costPrice}
                    onChange={(e) => setFormData({ ...formData, costPrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Low Stock Alert Threshold
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={formData.lowStockThreshold}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        lowStockThreshold: Math.max(1, Number(e.target.value)),
                      })
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {myWebsites.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Target Storefront
                    </label>
                    <select
                      value={formData.websiteId}
                      onChange={(e) => setFormData({ ...formData, websiteId: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value="">Dashboard only (No website)</option>
                      {myWebsites.map((site) => (
                        <option key={site.id} value={site.id}>
                          {site.businessName} ({site.fullDomainUrl})
                        </option>
                      ))}
                    </select>
                    {selectedCategoryScopePartition.incompatibleCategories.length > 0 && (
                      <p className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">
                        {selectedCategoryScopePartition.incompatibleCategories.length} selected category(ies) belong to another website — remove them above before saving.
                      </p>
                    )}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Display Order
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={formData.sortOrder}
                    onChange={(e) => setFormData({ ...formData, sortOrder: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Availability Status
                  </label>
                  <select
                    value={formData.status}
                    onChange={(e) =>
                      setFormData({ ...formData, status: e.target.value as Product['status'] })
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="active">Active (Available)</option>
                    <option value="draft">Draft (Internal Only)</option>
                    <option value="archived">Archived (Hidden)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Or Paste Public Image URL
                </label>
                <input
                  type="url"
                  value={formData.imageUrl}
                  onChange={(e) => setFormData({ ...formData, imageUrl: e.target.value })}
                  placeholder="https://..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </details>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setIsAddModalOpen(false);
                setIsEditModalOpen(false);
              }}
              className="min-h-[40px] px-4 py-2 text-xs font-medium rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingProduct || isUploadingImage}
              className="min-h-[40px] px-5 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white cursor-pointer"
            >
              {isSavingProduct
                ? 'Saving...'
                : isAddModalOpen
                ? formData.websiteId && formData.isVisible
                  ? 'Save & Publish Product'
                  : 'Create Product'
                : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Stock Adjustment Modal */}
      <Modal
        isOpen={isStockAdjustModalOpen}
        onClose={() => setIsStockAdjustModalOpen(false)}
        title={`Adjust Stock — ${activeProduct?.name}`}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveStockAdjust} className="space-y-4">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 text-xs">
            <span className="text-slate-400 block">Current Stock:</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {activeProduct?.stock} units
            </span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Stock Quantity Delta (+/-)
            </label>
            <input
              type="number"
              required
              value={stockAdjustDelta}
              onChange={(e) => setStockAdjustDelta(Number(e.target.value))}
              placeholder="e.g. +20 to restock, or -5 for damage"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Resulting Stock (never negative):{' '}
              <strong className="font-mono tabular-nums text-blue-600">
                {Math.max(0, (activeProduct?.stock || 0) + stockAdjustDelta)}
              </strong>
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Reason / Reference
            </label>
            <input
              type="text"
              required
              value={stockAdjustReason}
              onChange={(e) => setStockAdjustReason(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsStockAdjustModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
            >
              Apply Adjustment
            </button>
          </div>
        </form>
      </Modal>

      {/* Product Details Modal */}
      {liveDetailProduct && (
        <Modal
          isOpen={isDetailModalOpen}
          onClose={() => setIsDetailModalOpen(false)}
          title={liveDetailProduct.name}
          description={`SKU: ${liveDetailProduct.sku} · Category: ${getProductCategoryDisplayLabel(
            liveDetailProduct,
            storeCategories,
            {
              includeInactive: true,
              fallbackLabel: UNCATEGORIZED_LABEL,
            }
          )}`}
          maxWidth="md"
        >
          <div className="space-y-4 text-xs">
            {liveDetailProduct.image && (
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 max-h-56 bg-slate-50 dark:bg-slate-900 flex items-center justify-center">
                <img
                  src={liveDetailProduct.image}
                  alt={liveDetailProduct.name}
                  referrerPolicy="no-referrer"
                  className="max-h-56 w-auto object-contain"
                />
              </div>
            )}

            <div className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500">Website Publishing Status:</span>
              {renderWebsiteSyncStatus(
                productSyncMap.get(liveDetailProduct.id)?.state ||
                  computeProductWebsiteSyncState(liveDetailProduct, myWebsites).state,
                liveDetailProduct.id
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
              <div>
                <span className="text-slate-400 block text-[10px]">Effective Selling Price:</span>
                <span className="font-bold text-sm font-mono tabular-nums text-slate-900 dark:text-white">
                  ৳{getEffectiveProductUnitPrice(liveDetailProduct).unitPrice.toLocaleString()}
                </span>
                {liveDetailProduct.discountPrice && liveDetailProduct.discountPrice < liveDetailProduct.price && (
                  <span className="ml-1.5 text-[10px] font-mono text-slate-400 line-through">
                    ৳{liveDetailProduct.price.toLocaleString()}
                  </span>
                )}
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Estimated Unit Margin:</span>
                {(() => {
                  const eff = getEffectiveProductUnitPrice(liveDetailProduct).unitPrice;
                  const margin = eff - liveDetailProduct.costPrice;
                  return (
                    <span className="font-bold text-sm font-mono tabular-nums text-emerald-600">
                      ৳{margin.toLocaleString()} (
                      {eff > 0 ? Math.round((margin / eff) * 100) : 0}%)
                    </span>
                  );
                })()}
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Current Stock:</span>
                <span className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {liveDetailProduct.stock} units
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Total Sold:</span>
                <span className="font-bold font-mono tabular-nums text-blue-600">
                  {liveDetailProduct.salesCount} units
                </span>
              </div>
            </div>

            <div>
              <span className="text-slate-400 block font-semibold mb-1">Description:</span>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                {liveDetailProduct.description || 'No detailed description available.'}
              </p>
            </div>

            <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                {primaryWebsite && liveDetailProduct.stock > 0 && (
                  <button
                    type="button"
                    disabled={publishingProductId === liveDetailProduct.id}
                    onClick={() => void handlePublishAction(liveDetailProduct)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    {productSyncMap.get(liveDetailProduct.id)?.state === 'published'
                      ? 'Sync Again'
                      : 'Publish to Website'}
                  </button>
                )}
                {primaryWebsite && (
                  <a
                    href={`/s/${primaryWebsite.subdomain}#services`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span>Preview on Website</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => setIsDetailModalOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={isDeleteDialogOpen}
        onClose={() => setIsDeleteDialogOpen(false)}
        onConfirm={() => {
          if (activeProduct) {
            void deleteProduct(activeProduct.id);
          }
        }}
        title="Delete Product?"
        message={`Are you sure you want to permanently remove "${activeProduct?.name}" (${activeProduct?.sku})? Existing historical orders will retain their saved product snapshot, while the item will be removed from your active catalog and public website.`}
        confirmLabel="Delete Product"
        cancelLabel="Keep Product"
        isDestructive
      />
    </div>
  );
};
