import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { ProductCategory } from '../../types';
import {
  countProductsPerCategory,
  ensureUniqueCategorySlug,
  normalizeManualCategorySlug,
  slugifyCategoryName,
  sortProductCategories,
  validateProductCategoryInput,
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
    uploadWebsiteAsset,
    showToast,
  } = useApp();
  const { lang } = useLanguage();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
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

  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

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
    () => countProductsPerCategory(storeCategories, storeProducts),
    [storeCategories, storeProducts]
  );

  const categorizedTotalCount = useMemo(() => {
    let sum = 0;
    categoryProductCounts.forEach((cnt) => {
      sum += cnt;
    });
    return sum;
  }, [categoryProductCounts]);

  const uncategorizedCount = Math.max(0, storeProducts.length - categorizedTotalCount);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return storeCategories.filter((cat) => {
      if (statusFilter === 'active' && !cat.isActive) return false;
      if (statusFilter === 'disabled' && cat.isActive) return false;
      if (!q) return true;
      return (
        cat.name.toLowerCase().includes(q) ||
        cat.slug.toLowerCase().includes(q) ||
        (cat.description || '').toLowerCase().includes(q)
      );
    });
  }, [storeCategories, search, statusFilter]);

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
    setImageUploadError(null);
    setFormError(null);
    setIsModalOpen(true);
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
        websiteId: primaryWebsite?.id,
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

    setIsSaving(true);
    setFormError(null);
    try {
      if (editingCategory) {
        const res = await updateProductCategory(editingCategory.id, {
          name: validation.normalized.name,
          slug: validation.normalized.slug,
          description: validation.normalized.description,
          imageUrl: validation.normalized.imageUrl,
          sortOrder: validation.normalized.sortOrder,
          isActive,
          websiteId: editingCategory.websiteId || primaryWebsite?.id,
        });
        if (res.error) {
          setFormError(res.error);
          return;
        }
      } else {
        const res = await addProductCategory({
          storeId,
          websiteId: primaryWebsite?.id,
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
                  const storefrontUrl = primaryWebsite
                    ? `/s/${primaryWebsite.subdomain}/category/${encodeURIComponent(cat.slug)}`
                    : null;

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
                        <Link
                          to={`/dashboard/products`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:text-blue-600"
                          title="Products in this category"
                        >
                          <Package className="w-3 h-3" />
                          <span>{count}</span>
                        </Link>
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
            return `${linkedCount} product(s) are currently assigned to "${deleteTarget.name}". Deleting this category will NOT delete any products — they will safely become Uncategorized.`;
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
