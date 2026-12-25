import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { WebsiteBlogPost, WebsiteBlogConfig, WebsiteBlogPostDraftInput } from '../../types';
import { slugifyBlogTitle } from '../../lib/storefrontSync';
import { sanitizeImageUrl, validateImageFileBinaryAndExtension } from '../../lib/security';
import {
  BLOG_SUBSCRIPTION_REQUIRED_MESSAGE,
  evaluateWebsiteBlogSubscriptionAccess,
  isPlatformAdminAccountEmail,
} from '../../lib/paymentWorkflow';
import {
  BookOpen,
  Plus,
  Search,
  Edit3,
  Trash2,
  Eye,
  CheckCircle,
  Clock,
  Image as ImageIcon,
  Upload,
  Globe2,
  Settings,
  X,
  FileText,
  AlertCircle,
  Lock,
} from 'lucide-react';

export const BlogPage: React.FC = () => {
  const {
    user,
    subscribedWebsites,
    blogPosts,
    isBlogLoading,
    createBlogPost,
    updateBlogPost,
    deleteBlogPost,
    updateBlogConfig,
    refreshBlogPosts,
    uploadWebsiteAsset,
    showToast,
  } = useApp();
  const { lang } = useLanguage();

  // Active website context
  const [selectedWebsiteId, setSelectedWebsiteId] = useState<string>('');

  useEffect(() => {
    if (subscribedWebsites.length > 0 && !selectedWebsiteId) {
      setSelectedWebsiteId(subscribedWebsites[0].id);
    }
  }, [subscribedWebsites, selectedWebsiteId]);

  const activeWebsite = useMemo(() => {
    return subscribedWebsites.find((w) => w.id === selectedWebsiteId) || subscribedWebsites[0] || null;
  }, [subscribedWebsites, selectedWebsiteId]);

  const isAdminSession = Boolean(user && isPlatformAdminAccountEmail(user.email));
  const isOwnerMismatch = Boolean(
    activeWebsite &&
      user?.id &&
      activeWebsite.userId &&
      user.id.trim().toLowerCase() !== activeWebsite.userId.trim().toLowerCase()
  );
  const hasSessionMismatch = Boolean(isAdminSession || isOwnerMismatch);
  const blogAccess = useMemo(
    () => evaluateWebsiteBlogSubscriptionAccess(activeWebsite),
    [activeWebsite]
  );
  const canAuthorBlog = Boolean(blogAccess.allowed && !isAdminSession);

  useEffect(() => {
    if (activeWebsite?.id) {
      void refreshBlogPosts(activeWebsite.id);
    }
  }, [activeWebsite?.id, refreshBlogPosts]);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'published' | 'draft'>('all');

  // Modals
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [postToDelete, setPostToDelete] = useState<WebsiteBlogPost | null>(null);
  const [previewPost, setPreviewPost] = useState<WebsiteBlogPost | null>(null);

  // Form State for Create/Edit
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [formData, setFormData] = useState<{
    title: string;
    slug: string;
    excerpt: string;
    content: string;
    coverImageUrl: string;
    category: string;
    status: 'draft' | 'published';
    authorName: string;
  }>({
    title: '',
    slug: '',
    excerpt: '',
    content: '',
    coverImageUrl: '',
    category: 'General',
    status: 'draft',
    authorName: '',
  });

  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editorTab, setEditorTab] = useState<'edit' | 'preview'>('edit');
  const [formError, setFormError] = useState<string | null>(null);

  // Blog Settings Form State
  const [settingsData, setSettingsData] = useState<WebsiteBlogConfig>({
    enabled: true,
    title: '',
    description: '',
    coverImageUrl: '',
  });
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  useEffect(() => {
    if (activeWebsite) {
      setSettingsData({
        enabled: activeWebsite.blogConfig?.enabled ?? true,
        title: activeWebsite.blogConfig?.title || `${activeWebsite.businessName} Blog`,
        description: activeWebsite.blogConfig?.description || 'Stories, guides, and updates.',
        coverImageUrl: activeWebsite.blogConfig?.coverImageUrl || '',
      });
    }
  }, [activeWebsite]);

  // Filtered posts for active website
  const websitePosts = useMemo(() => {
    if (!activeWebsite) return [];
    const contextPosts = blogPosts.filter((p) => p.websiteId === activeWebsite.id);
    if (contextPosts.length > 0) return contextPosts;
    return (activeWebsite.blogPosts || []).filter(
      (p) => !p.websiteId || p.websiteId === activeWebsite.id
    );
  }, [blogPosts, activeWebsite]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    websitePosts.forEach((p) => {
      if (p.category && p.category.trim()) {
        set.add(p.category.trim());
      }
    });
    return Array.from(set);
  }, [websitePosts]);

  const filteredPosts = useMemo(() => {
    return websitePosts.filter((post) => {
      const matchSearch =
        !searchQuery.trim() ||
        post.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (post.excerpt && post.excerpt.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (post.content && post.content.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchCategory =
        selectedCategory === 'all' || post.category?.toLowerCase() === selectedCategory.toLowerCase();

      const matchStatus = selectedStatus === 'all' || post.status === selectedStatus;

      return matchSearch && matchCategory && matchStatus;
    });
  }, [websitePosts, searchQuery, selectedCategory, selectedStatus]);

  const stats = useMemo(() => {
    const total = websitePosts.length;
    const published = websitePosts.filter((p) => p.status === 'published').length;
    const drafts = total - published;
    return { total, published, drafts };
  }, [websitePosts]);

  const handleOpenCreateModal = () => {
    if (!blogAccess.allowed) {
      showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
      return;
    }
    if (isAdminSession) {
      showToast(
        'Platform administrators cannot author or publish blog posts on merchant websites.',
        'error'
      );
      return;
    }
    setEditingPostId(null);
    setSlugManuallyEdited(false);
    setFormError(null);
    setFormData({
      title: '',
      slug: '',
      excerpt: '',
      content: '',
      coverImageUrl: '',
      category: 'Announcements',
      status: 'draft',
      authorName: activeWebsite?.ownerName || 'Editor',
    });
    setEditorTab('edit');
    setIsEditorOpen(true);
  };

  const handleOpenEditModal = (post: WebsiteBlogPost) => {
    if (!blogAccess.allowed) {
      showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
      return;
    }
    if (isAdminSession) {
      showToast(
        'Platform administrators cannot edit or publish blog posts on merchant websites.',
        'error'
      );
      return;
    }
    setEditingPostId(post.id);
    setSlugManuallyEdited(true);
    setFormError(null);
    setFormData({
      title: post.title,
      slug: post.slug,
      excerpt: post.excerpt || '',
      content: post.content,
      coverImageUrl: post.coverImageUrl || '',
      category: post.category || 'General',
      status: post.status,
      authorName: post.authorName || activeWebsite?.ownerName || 'Editor',
    });
    setEditorTab('edit');
    setIsEditorOpen(true);
  };

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTitle = e.target.value;
    setFormData((prev) => ({
      ...prev,
      title: newTitle,
      slug: slugManuallyEdited ? prev.slug : slugifyBlogTitle(newTitle),
    }));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, target: 'post' | 'settings') => {
    const file = e.target.files?.[0];
    if (!file || !activeWebsite) return;

    const binaryCheck = await validateImageFileBinaryAndExtension(file);
    if (!binaryCheck.ok) {
      showToast(binaryCheck.error, 'error');
      return;
    }

    setIsUploadingImage(true);
    try {
      const res = await uploadWebsiteAsset({
        file,
        folder: 'blog',
        websiteId: activeWebsite.id,
      });
      if (res.publicUrl && !res.error) {
        const safeUrl = sanitizeImageUrl(res.publicUrl);
        if (!safeUrl) {
          showToast('Blocked unsafe image URL.', 'error');
          return;
        }
        if (target === 'post') {
          setFormData((prev) => ({ ...prev, coverImageUrl: safeUrl }));
        } else {
          setSettingsData((prev) => ({ ...prev, coverImageUrl: safeUrl }));
        }
      } else if (res.error) {
        showToast(res.error.message || 'Could not upload cover image.', 'error');
      }
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleSavePost = async (forceStatus?: 'draft' | 'published') => {
    if (!activeWebsite) return;
    if (!blogAccess.allowed) {
      setFormError(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);
      showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
      return;
    }
    if (!formData.title.trim()) {
      const msg = lang === 'bn' ? 'অনুগ্রহ করে আর্টিকেলের শিরোনাম লিখুন।' : 'Please enter a post title.';
      setFormError(msg);
      showToast(msg, 'warning');
      return;
    }
    if (!formData.content.trim()) {
      const msg = lang === 'bn' ? 'অনুগ্রহ করে আর্টিকেলের বিস্তারিত লিখুন।' : 'Please enter post content.';
      setFormError(msg);
      showToast(msg, 'warning');
      return;
    }
    setFormError(null);

    const effectiveSlug = formData.slug.trim() || slugifyBlogTitle(formData.title);
    const effectiveStatus = forceStatus || formData.status;

    setIsSaving(true);
    try {
      const payload: WebsiteBlogPostDraftInput = {
        websiteId: activeWebsite.id,
        storeId: activeWebsite.storeId,
        title: formData.title.trim(),
        slug: effectiveSlug,
        excerpt: formData.excerpt.trim() || undefined,
        content: formData.content,
        coverImageUrl: sanitizeImageUrl(formData.coverImageUrl.trim()) || undefined,
        category: formData.category.trim() || undefined,
        status: effectiveStatus,
        authorName: formData.authorName.trim() || activeWebsite.ownerName || 'Editor',
        publishedAt: effectiveStatus === 'published' ? new Date().toISOString() : undefined,
      };

      if (editingPostId) {
        await updateBlogPost(editingPostId, payload);
      } else {
        await createBlogPost(payload);
      }
      setIsEditorOpen(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save blog post.';
      setFormError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeletePost = async () => {
    if (!postToDelete) return;
    if (!blogAccess.allowed) {
      showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
      return;
    }
    try {
      await deleteBlogPost(postToDelete.id);
      setIsDeleteModalOpen(false);
      setPostToDelete(null);
    } catch {
      // handled in context
    }
  };

  const handleSaveSettings = async () => {
    if (!activeWebsite) return;
    if (!blogAccess.allowed) {
      showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
      return;
    }
    setIsSavingSettings(true);
    try {
      await updateBlogConfig(activeWebsite.id, {
        ...settingsData,
        coverImageUrl: sanitizeImageUrl(settingsData.coverImageUrl) || undefined,
        explicitlyDisabled: !settingsData.enabled,
      });
      setIsSettingsOpen(false);
    } finally {
      setIsSavingSettings(false);
    }
  };

  if (subscribedWebsites.length === 0) {
    return (
      <div className="max-w-4xl mx-auto py-12 px-4 sm:px-6">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 border border-slate-200 dark:border-slate-800 text-center shadow-sm">
          <div className="w-16 h-16 rounded-2xl bg-blue-50 dark:bg-blue-900/30 flex items-center justify-center text-blue-600 dark:text-blue-400 mx-auto mb-4">
            <BookOpen className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">
            No Website Found
          </h2>
          <p className="text-slate-600 dark:text-slate-400 max-w-md mx-auto mb-6">
            To publish blog posts and articles, you need an active GoAMAAS website. Create one now with built-in blogging capabilities!
          </p>
          <a
            href="/create-website"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium shadow-sm transition-all"
          >
            <Globe2 className="w-5 h-5" />
            Build Your Website
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
              <BookOpen className="w-7 h-7 text-blue-600 dark:text-blue-400" />
              Blog & Content Management
            </h1>
            <span className="text-xs px-2.5 py-1 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 font-medium">
              Optional Feature
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Write news, stories, product guides, and updates for your storefront visitors.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {subscribedWebsites.length > 1 && (
            <select
              value={selectedWebsiteId}
              onChange={(e) => setSelectedWebsiteId(e.target.value)}
              className="text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {subscribedWebsites.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.businessName} ({w.subdomain})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={!canAuthorBlog}
            onClick={() => {
              if (!blogAccess.allowed) {
                showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
                return;
              }
              setIsSettingsOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Settings className="w-4 h-4 text-slate-500" />
            Blog Settings
          </button>

          <button
            type="button"
            disabled={!canAuthorBlog}
            onClick={handleOpenCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {blogAccess.allowed ? <Plus className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            New Post
          </button>
        </div>
      </div>

      {!blogAccess.allowed && activeWebsite && (
        <div
          data-testid="blog-subscription-gate-banner"
          className="p-4 sm:p-5 rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-300 dark:border-rose-800 text-rose-950 dark:text-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-semibold">
                {BLOG_SUBSCRIPTION_REQUIRED_MESSAGE}
              </div>
              <p className="text-xs text-rose-800 dark:text-rose-200/90 leading-relaxed">
                {websitePosts.length > 0
                  ? 'Your existing blog posts remain safely preserved in read-only mode. Creating, editing, deleting, and publishing are locked until your website subscription is active.'
                  : 'Activate or renew your monthly website subscription to unlock blog writing and storefront publishing.'}
              </p>
            </div>
          </div>
          <Link
            to="/dashboard/subscribed-website"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0 transition-colors"
          >
            Activate Subscription
          </Link>
        </div>
      )}

      {hasSessionMismatch && activeWebsite && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-200 text-xs flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <span className="font-bold text-sm block">
              {isAdminSession
                ? 'Platform Administrator Session Detected'
                : 'Active Account Session Mismatch'}
            </span>
            <p className="leading-relaxed text-amber-900 dark:text-amber-200/90">
              You are signed in as <strong>{user?.email || 'an administrator'}</strong>, but <strong>{activeWebsite.businessName}</strong> ({activeWebsite.subdomain}.amaas.xyz) belongs to merchant account <strong>{activeWebsite.ownerName || 'the store owner'}</strong>.
            </p>
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              To create, edit, or publish blog posts for this website, please sign in with the merchant owner&apos;s Google account in an Incognito/Private window or a separate browser profile.
            </p>
          </div>
        </div>
      )}

      {/* Website Context Banner & Metric Badges */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Target Website
            </div>
            <div className="text-base font-semibold text-slate-900 dark:text-white truncate mt-1">
              {activeWebsite?.businessName}
            </div>
            <div className="text-xs text-blue-600 dark:text-blue-400 flex items-center gap-1 mt-0.5">
              <span>{activeWebsite?.subdomain}.amaas.xyz</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-900/30 flex items-center justify-center text-blue-600">
            <Globe2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Total Articles
            </div>
            <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
              {stats.total}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Across all categories</div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300">
            <FileText className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Published Live
            </div>
            <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              {stats.published}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Visible on storefront</div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-900/30 flex items-center justify-center text-emerald-600">
            <CheckCircle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Private Drafts
            </div>
            <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">
              {stats.drafts}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Hidden from visitors</div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-900/30 flex items-center justify-center text-amber-600">
            <Clock className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Storefront Blog Visibility Notice */}
      {activeWebsite && activeWebsite.blogConfig?.enabled === false ? (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Storefront Blog is currently hidden.</span>{' '}
              Enable it in Blog Settings to display published articles and the Blog navigation link on your public website.
            </div>
          </div>
          <button
            type="button"
            disabled={!canAuthorBlog}
            onClick={() => void updateBlogConfig(activeWebsite.id, { ...settingsData, enabled: true })}
            className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Enable on Storefront
          </button>
        </div>
      ) : activeWebsite && stats.published === 0 ? (
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
          <AlertCircle className="w-4 h-4 text-blue-500 shrink-0" />
          <span>
            The public Blog navigation link stays hidden on <strong className="text-slate-800 dark:text-slate-200">{activeWebsite.subdomain}.amaas.xyz</strong> until at least one article is published. Draft posts remain strictly private.
          </span>
        </div>
      ) : null}

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search by title, excerpt or content..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* Status filter */}
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800 text-xs">
            <button
              onClick={() => setSelectedStatus('all')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                selectedStatus === 'all'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              All
            </button>
            <button
              onClick={() => setSelectedStatus('published')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                selectedStatus === 'published'
                  ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Published
            </button>
            <button
              onClick={() => setSelectedStatus('draft')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                selectedStatus === 'draft'
                  ? 'bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Drafts
            </button>
          </div>

          {/* Category filter */}
          {categories.length > 0 && (
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Post Grid / List */}
      {isBlogLoading && websitePosts.length === 0 ? (
        <div className="py-16 text-center text-slate-500 dark:text-slate-400">
          <div className="inline-block animate-spin w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full mb-3" />
          <p className="text-sm">Loading articles...</p>
        </div>
      ) : filteredPosts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-12 text-center">
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 mx-auto mb-3">
            <BookOpen className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white mb-1">
            {searchQuery || selectedCategory !== 'all' || selectedStatus !== 'all'
              ? 'No matching blog posts'
              : 'No articles published yet'}
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto mb-4">
            {searchQuery || selectedCategory !== 'all' || selectedStatus !== 'all'
              ? 'Try modifying your search or filters to see more articles.'
              : 'Share company news, product styling guides, or customer stories to engage your storefront shoppers.'}
          </p>
          <button
            type="button"
            disabled={!canAuthorBlog}
            onClick={handleOpenCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {blogAccess.allowed ? <Plus className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            Write First Article
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredPosts.map((post) => {
            const isPub = post.status === 'published';
            return (
              <div
                key={post.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between"
              >
                <div>
                  {/* Cover image or fallback */}
                  <div className="relative h-44 bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    {post.coverImageUrl ? (
                      <img
                        src={post.coverImageUrl}
                        alt={post.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 dark:text-slate-600">
                        <ImageIcon className="w-8 h-8 mb-1" />
                        <span className="text-xs">No Cover Image</span>
                      </div>
                    )}

                    {/* Status badge on top right */}
                    <div className="absolute top-3 right-3">
                      <span
                        className={`text-xs px-2.5 py-1 rounded-full font-medium shadow-xs ${
                          isPub
                            ? 'bg-emerald-500 text-white'
                            : 'bg-amber-500 text-white'
                        }`}
                      >
                        {isPub ? 'Published' : 'Draft'}
                      </span>
                    </div>

                    {/* Category on top left */}
                    {post.category && (
                      <div className="absolute top-3 left-3">
                        <span className="text-xs px-2.5 py-1 rounded-md bg-slate-900/80 backdrop-blur-xs text-white font-medium">
                          {post.category}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Body */}
                  <div className="p-4">
                    <h3
                      className={`text-base font-bold text-slate-900 dark:text-white line-clamp-2 ${canAuthorBlog ? 'hover:text-blue-600 cursor-pointer' : 'cursor-default'}`}
                      onClick={() => {
                        if (canAuthorBlog) {
                          handleOpenEditModal(post);
                        } else {
                          setPreviewPost(post);
                        }
                      }}
                    >
                      {post.title}
                    </h3>
                    <div className="text-xs text-slate-400 mt-1 flex items-center gap-2">
                      <span>/{post.slug}</span>
                      {post.authorName && <span>• By {post.authorName}</span>}
                    </div>

                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-2.5 line-clamp-3">
                      {post.excerpt || post.content.replace(/[#*`_]/g, '').slice(0, 140)}...
                    </p>
                  </div>
                </div>

                {/* Footer Controls */}
                <div className="p-4 pt-0 border-t border-slate-100 dark:border-slate-800/60 mt-2 flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {post.publishedAt
                      ? new Date(post.publishedAt).toLocaleDateString()
                      : `Created ${new Date(post.createdAt).toLocaleDateString()}`}
                  </span>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setPreviewPost(post)}
                      title="Preview Article"
                      className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!canAuthorBlog}
                      onClick={() => handleOpenEditModal(post)}
                      title={blogAccess.allowed ? 'Edit Article' : BLOG_SUBSCRIPTION_REQUIRED_MESSAGE}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!canAuthorBlog}
                      onClick={() => {
                        if (!blogAccess.allowed) {
                          showToast(BLOG_SUBSCRIPTION_REQUIRED_MESSAGE, 'warning');
                          return;
                        }
                        setPostToDelete(post);
                        setIsDeleteModalOpen(true);
                      }}
                      title={blogAccess.allowed ? 'Delete Article' : BLOG_SUBSCRIPTION_REQUIRED_MESSAGE}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Post Editor Modal (Create / Edit) */}
      {isEditorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {editingPostId ? 'Edit Article' : 'Write New Article'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Publishing to {activeWebsite?.businessName} ({activeWebsite?.subdomain}.amaas.xyz)
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() => setEditorTab('edit')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors ${
                      editorTab === 'edit'
                        ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorTab('preview')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors ${
                      editorTab === 'preview'
                        ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Preview
                  </button>
                </div>

                <button
                  onClick={() => setIsEditorOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}
              {hasSessionMismatch && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/80 text-amber-950 dark:text-amber-200 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-semibold block">Account Ownership Notice</span>
                    <p className="text-[11px] leading-relaxed">
                      Your active session (<strong>{user?.email || 'admin'}</strong>) does not match the website owner ({activeWebsite?.ownerName || 'Merchant'}). Post publishing will be rejected by database security policies unless signed into the merchant owner&apos;s account.
                    </p>
                  </div>
                </div>
              )}
              {editorTab === 'preview' ? (
                <div className="space-y-4">
                  <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
                    <span className="text-xs font-semibold text-blue-600 uppercase tracking-wider">
                      {formData.category || 'General'}
                    </span>
                    <h1 className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                      {formData.title || 'Untitled Post'}
                    </h1>
                    <div className="text-xs text-slate-400 mt-1">
                      By {formData.authorName || 'Editor'} • Slug: /{formData.slug || 'untitled'}
                    </div>
                  </div>

                  {formData.coverImageUrl && (
                    <div className="h-64 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
                      <img
                        src={formData.coverImageUrl}
                        alt="Preview"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  {formData.excerpt && (
                    <p className="text-sm sm:text-base font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 rounded-xl px-4 py-3 leading-relaxed">
                      {formData.excerpt}
                    </p>
                  )}

                  <div className="prose dark:prose-invert max-w-none text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed text-sm">
                    {formData.content || 'No content written yet.'}
                  </div>
                </div>
              ) : (
                <>
                  {/* Title & Slug */}
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                        Post Title *
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 5 Summer Styling Trends for 2026"
                        value={formData.title}
                        onChange={handleTitleChange}
                        className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                        URL Slug
                      </label>
                      <div className="flex items-center">
                        <span className="text-xs text-slate-400 bg-slate-100 dark:bg-slate-800/80 px-3 py-2.5 border border-r-0 border-slate-300 dark:border-slate-700 rounded-l-xl">
                          /blog/
                        </span>
                        <input
                          type="text"
                          value={formData.slug}
                          onChange={(e) => {
                            setSlugManuallyEdited(true);
                            setFormData((prev) => ({ ...prev, slug: e.target.value.toLowerCase().replace(/\s+/g, '-') }));
                          }}
                          placeholder="summer-styling-trends"
                          className="flex-1 px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-r-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Category & Author & Status */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                        Category
                      </label>
                      <input
                        type="text"
                        value={formData.category}
                        onChange={(e) => setFormData((prev) => ({ ...prev, category: e.target.value }))}
                        placeholder="e.g. Trends, News, Guide"
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                        Author Name
                      </label>
                      <input
                        type="text"
                        value={formData.authorName}
                        onChange={(e) => setFormData((prev) => ({ ...prev, authorName: e.target.value }))}
                        placeholder="Author"
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                        Publication Status
                      </label>
                      <select
                        value={formData.status}
                        onChange={(e) => setFormData((prev) => ({ ...prev, status: e.target.value as 'draft' | 'published' }))}
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="draft">Draft (Private)</option>
                        <option value="published">Published (Storefront Live)</option>
                      </select>
                    </div>
                  </div>

                  {/* Cover Image */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                      Cover Image (Optional)
                    </label>
                    <div className="flex flex-col sm:flex-row gap-3 items-center">
                      <input
                        type="text"
                        placeholder="https://example.com/cover-image.jpg (or click Upload Image)"
                        value={formData.coverImageUrl}
                        onChange={(e) => setFormData((prev) => ({ ...prev, coverImageUrl: e.target.value }))}
                        className="flex-1 px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />

                      <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl text-slate-700 dark:text-slate-300 text-xs font-medium border border-slate-300 dark:border-slate-700 transition-colors">
                        <Upload className="w-4 h-4" />
                        <span>{isUploadingImage ? 'Uploading...' : 'Upload Image'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                          onChange={(e) => handleImageUpload(e, 'post')}
                          className="hidden"
                          disabled={isUploadingImage}
                        />
                      </label>
                    </div>

                    {sanitizeImageUrl(formData.coverImageUrl) && (
                      <div className="mt-2.5 relative h-28 w-48 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                        <img src={sanitizeImageUrl(formData.coverImageUrl)} alt="Cover" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setFormData((prev) => ({ ...prev, coverImageUrl: '' }))}
                          className="absolute top-1 right-1 p-1 bg-black/60 text-white rounded-full hover:bg-black"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Excerpt */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                      Short Excerpt / Summary
                    </label>
                    <textarea
                      rows={2}
                      value={formData.excerpt}
                      onChange={(e) => setFormData((prev) => ({ ...prev, excerpt: e.target.value }))}
                      placeholder="A short 1-2 sentence teaser shown on your blog cards..."
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                    />
                  </div>

                  {/* Full Content */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                        Full Article Content *
                      </label>
                      <span className="text-xs text-slate-400">
                        {formData.content.length} characters
                      </span>
                    </div>
                    <textarea
                      rows={10}
                      value={formData.content}
                      onChange={(e) => setFormData((prev) => ({ ...prev, content: e.target.value }))}
                      placeholder="Write your article here. Supports paragraphs and standard markdown..."
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-xs leading-relaxed"
                    />
                  </div>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setIsEditorOpen(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSavePost('draft')}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                >
                  Save as Draft
                </button>

                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSavePost('published')}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-sm font-medium text-white shadow-xs transition-colors disabled:opacity-50 flex items-center gap-2"
                >
                  {isSaving ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4" />
                      Publish Article
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Blog Settings Modal */}
      {isSettingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Settings className="w-5 h-5 text-blue-600" />
                Blog Display Settings
              </h3>
              <button
                onClick={() => setIsSettingsOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Show Blog Section on Storefront
                  </div>
                  <div className="text-xs text-slate-500">
                    Displays #blog navigation and articles when published
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settingsData.enabled}
                  onChange={(e) => setSettingsData((prev) => ({ ...prev, enabled: e.target.checked }))}
                  className="w-5 h-5 accent-blue-600 rounded cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Blog Section Header Title
                </label>
                <input
                  type="text"
                  value={settingsData.title || ''}
                  onChange={(e) => setSettingsData((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g. Stories & Updates"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Blog Description / Subtitle
                </label>
                <textarea
                  rows={2}
                  value={settingsData.description || ''}
                  onChange={(e) => setSettingsData((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Explore our latest style guides and company announcements."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
                  Default Blog Cover Image (Optional)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={settingsData.coverImageUrl || ''}
                    onChange={(e) => setSettingsData((prev) => ({ ...prev, coverImageUrl: e.target.value }))}
                    placeholder="https://..."
                    className="flex-1 px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl text-slate-700 dark:text-slate-300 text-xs font-medium border border-slate-300 dark:border-slate-700">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      onChange={(e) => handleImageUpload(e, 'settings')}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsSettingsOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingSettings}
                onClick={handleSaveSettings}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors"
              >
                {isSavingSettings ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {isDeleteModalOpen && postToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <div className="w-12 h-12 rounded-xl bg-red-50 dark:bg-red-900/30 flex items-center justify-center text-red-600 mx-auto mb-4">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-center text-slate-900 dark:text-white">
              Delete Article?
            </h3>
            <p className="text-sm text-center text-slate-600 dark:text-slate-400 mt-2">
              Are you sure you want to delete <span className="font-semibold text-slate-800 dark:text-slate-200">"{postToDelete.title}"</span>? This action cannot be undone.
            </p>
            <div className="flex items-center justify-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => {
                  setIsDeleteModalOpen(false);
                  setPostToDelete(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeletePost}
                className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium shadow-xs"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Article Reader Modal */}
      {previewPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 font-semibold uppercase">
                {previewPost.category || 'Article Preview'}
              </span>
              <button
                onClick={() => setPreviewPost(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                {previewPost.title}
              </h2>
              <div className="text-xs text-slate-400">
                {previewPost.publishedAt ? new Date(previewPost.publishedAt).toLocaleDateString() : 'Draft'} • By {previewPost.authorName || 'Store Editor'}
              </div>

              {previewPost.coverImageUrl && (
                <div className="h-64 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
                  <img src={previewPost.coverImageUrl} alt={previewPost.title} className="w-full h-full object-cover" />
                </div>
              )}

              {previewPost.excerpt && (
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 rounded-xl px-4 py-3 leading-relaxed">
                  {previewPost.excerpt}
                </p>
              )}

              <div className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {previewPost.content}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                onClick={() => setPreviewPost(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-medium hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
