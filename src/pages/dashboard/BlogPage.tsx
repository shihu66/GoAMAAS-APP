import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { sanitizeImageUrl } from '../../lib/security';
import { normalizeWebsiteBlogConfig } from '../../lib/storefrontSync';
import { isWebsiteTrulyLive } from '../../lib/paymentWorkflow';
import {
  ALLOWED_WEBSITE_ASSET_MIMES,
  MAX_WEBSITE_ASSET_BYTES,
  compressImageFileToCompactDataUrl,
  isSupabaseConfigured,
} from '../../lib/supabase';
import {
  SubscribedWebsite,
  WebsiteBlogConfig,
  WebsiteBlogPost,
  WebsiteBlogPostStatus,
} from '../../types';
import {
  BookOpen,
  Plus,
  Search,
  Edit3,
  Trash2,
  Upload,
  Loader2,
  ExternalLink,
  Globe,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  Sparkles,
} from 'lucide-react';

export const BlogPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    activeStore,
    subscribedWebsites,
    isWebsitesLoading,
    websiteBlogPosts,
    isBlogPostsLoading,
    refreshWebsiteBlogPosts,
    updateSubscribedWebsite,
    createWebsiteBlogPost,
    updateWebsiteBlogPost,
    deleteWebsiteBlogPost,
    uploadWebsiteAsset,
    removeWebsiteAsset,
    showToast,
  } = useApp();
  const { lang } = useLanguage();

  const [selectedWebsiteId, setSelectedWebsiteId] = useState<string>('');

  const activeWebsite: SubscribedWebsite | undefined =
    subscribedWebsites.find((s) => s.id === selectedWebsiteId) ||
    subscribedWebsites.find((s) => s.storeId === activeStore?.id) ||
    subscribedWebsites[0];

  // Blog header settings state (per selected website)
  const [blogEnabled, setBlogEnabled] = useState(false);
  const [blogTitle, setBlogTitle] = useState('');
  const [blogDescription, setBlogDescription] = useState('');
  const [blogCoverUrl, setBlogCoverUrl] = useState('');
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [isUploadingBlogCover, setIsUploadingBlogCover] = useState(false);

  // Filter & Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | WebsiteBlogPostStatus>('all');
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  // Post Composer / Editor Modal state
  const [isPostModalOpen, setIsPostModalOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<WebsiteBlogPost | null>(null);
  const [postTitle, setPostTitle] = useState('');
  const [postCategory, setPostCategory] = useState('');
  const [postContent, setPostContent] = useState('');
  const [postCoverUrl, setPostCoverUrl] = useState('');
  const [postStatus, setPostStatus] = useState<WebsiteBlogPostStatus>('published');
  const [isUploadingPostCover, setIsUploadingPostCover] = useState(false);
  const [isSavingPost, setIsSavingPost] = useState(false);

  // Delete confirmation dialog state
  const [deleteTargetPost, setDeleteTargetPost] = useState<WebsiteBlogPost | null>(null);

  useEffect(() => {
    if (!activeWebsite) return;
    const normalized = normalizeWebsiteBlogConfig(activeWebsite.blogConfig);
    setBlogEnabled(Boolean(normalized?.enabled));
    setBlogTitle(normalized?.title || '');
    setBlogDescription(normalized?.description || '');
    setBlogCoverUrl(normalized?.coverImageUrl || '');
  }, [activeWebsite?.id, activeWebsite?.blogConfig]);

  useEffect(() => {
    if (activeWebsite?.id && isSupabaseConfigured) {
      void refreshWebsiteBlogPosts(activeWebsite.id);
    }
  }, [activeWebsite?.id, refreshWebsiteBlogPosts]);

  const sitePosts = useMemo(() => {
    if (!activeWebsite) return [];
    return websiteBlogPosts
      .filter((p) => p.websiteId === activeWebsite.id)
      .slice()
      .sort(
        (a, b) =>
          new Date(b.publishedAt || b.createdAt).getTime() -
          new Date(a.publishedAt || a.createdAt).getTime()
      );
  }, [websiteBlogPosts, activeWebsite?.id]);

  const publishedCount = useMemo(
    () => sitePosts.filter((p) => p.status === 'published').length,
    [sitePosts]
  );

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sitePosts.filter((post) => {
      if (statusFilter !== 'all' && post.status !== statusFilter) return false;
      if (!q) return true;
      return (
        post.title.toLowerCase().includes(q) ||
        post.category.toLowerCase().includes(q) ||
        post.content.toLowerCase().includes(q)
      );
    });
  }, [sitePosts, searchQuery, statusFilter]);

  const validateAndUploadBlogImage = async (
    file: File | undefined,
    onDone: (url: string) => void,
    setBusy: (busy: boolean) => void
  ) => {
    if (!file || !activeWebsite) return;
    if (file.size <= 0) {
      showToast('Please choose a valid non-empty image file.', 'error');
      return;
    }
    if (file.size > MAX_WEBSITE_ASSET_BYTES) {
      showToast('Image exceeds the 5 MB upload limit.', 'error');
      return;
    }
    const mime = (file.type || '').toLowerCase().trim();
    if (!ALLOWED_WEBSITE_ASSET_MIMES.has(mime)) {
      showToast('Unsupported format. Upload PNG, JPG, WEBP, GIF, or AVIF.', 'error');
      return;
    }

    setBusy(true);
    try {
      if (!isSupabaseConfigured) {
        const compact = await compressImageFileToCompactDataUrl(file);
        onDone(compact);
        showToast('Cover image ready.', 'success');
        return;
      }
      const { publicUrl, error } = await uploadWebsiteAsset({
        file,
        folder: 'blog',
        websiteId: activeWebsite.id,
      });
      if (error || !publicUrl) {
        showToast(error?.message || 'Could not upload cover image.', 'error');
        return;
      }
      onDone(publicUrl);
      showToast('Cover image uploaded.', 'success');
    } catch {
      showToast('Failed to process cover image.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBlogSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWebsite || isSavingSettings) return;
    setIsSavingSettings(true);
    try {
      const nextConfig: WebsiteBlogConfig = {
        enabled: blogEnabled,
        title: blogTitle.trim() || `${activeWebsite.businessName} Blog`,
        description: blogDescription.trim(),
        coverImageUrl: blogCoverUrl.trim() || undefined,
      };
      const res = await updateSubscribedWebsite(
        activeWebsite.id,
        { blogConfig: nextConfig },
        { saveAsDraftOnly: false, silentToast: true }
      );
      if (res.success) {
        showToast(
          lang === 'bn' ? 'ব্লগ সেটিংস সংরক্ষিত হয়েছে।' : 'Blog settings saved.',
          'success'
        );
      } else {
        showToast(res.error?.message || 'Could not save blog settings.', 'error');
      }
    } finally {
      setIsSavingSettings(false);
    }
  };

  const openCreateModal = () => {
    setEditingPost(null);
    setPostTitle('');
    setPostCategory('Updates');
    setPostContent('');
    setPostCoverUrl('');
    setPostStatus('published');
    setIsPostModalOpen(true);
  };

  const openEditModal = (post: WebsiteBlogPost) => {
    setEditingPost(post);
    setPostTitle(post.title);
    setPostCategory(post.category || 'Updates');
    setPostContent(post.content || '');
    setPostCoverUrl(post.coverImageUrl || '');
    setPostStatus(post.status);
    setIsPostModalOpen(true);
  };

  const handleSavePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWebsite || isSavingPost) return;
    const cleanTitle = postTitle.trim();
    if (!cleanTitle) {
      showToast('Please enter a blog post title.', 'warning');
      return;
    }

    setIsSavingPost(true);
    try {
      if (editingPost) {
        const res = await updateWebsiteBlogPost(editingPost.id, {
          title: cleanTitle,
          category: postCategory.trim() || 'Updates',
          content: postContent.trim(),
          coverImageUrl: postCoverUrl.trim(),
          status: postStatus,
        });
        if (!res.error && res.data) {
          showToast(
            lang === 'bn' ? 'ব্লগ পোস্ট আপডেট হয়েছে।' : 'Blog post updated.',
            'success'
          );
          setIsPostModalOpen(false);
        }
      } else {
        // Ensure blog header config is enabled when merchant intentionally publishes their first post
        if (!activeWebsite.blogConfig?.enabled) {
          await updateSubscribedWebsite(
            activeWebsite.id,
            {
              blogConfig: {
                enabled: true,
                title: blogTitle.trim() || `${activeWebsite.businessName} Blog`,
                description: blogDescription.trim(),
                coverImageUrl: blogCoverUrl.trim() || undefined,
              },
            },
            { saveAsDraftOnly: false, silentToast: true }
          );
          setBlogEnabled(true);
        }

        const res = await createWebsiteBlogPost({
          websiteId: activeWebsite.id,
          title: cleanTitle,
          category: postCategory.trim() || 'Updates',
          content: postContent.trim(),
          coverImageUrl: postCoverUrl.trim() || undefined,
          status: postStatus,
        });
        if (!res.error && res.data) {
          showToast(
            postStatus === 'published'
              ? lang === 'bn'
                ? 'ব্লগ পোস্ট পাবলিশ হয়েছে।'
                : 'Blog post published!'
              : lang === 'bn'
              ? 'ড্রাফট হিসেবে সংরক্ষিত হয়েছে।'
              : 'Blog post saved as draft.',
            'success'
          );
          setIsPostModalOpen(false);
        }
      }
    } finally {
      setIsSavingPost(false);
    }
  };

  const handleTogglePostStatus = async (post: WebsiteBlogPost) => {
    const nextStatus: WebsiteBlogPostStatus = post.status === 'published' ? 'draft' : 'published';
    const res = await updateWebsiteBlogPost(post.id, { status: nextStatus });
    if (!res.error && res.data) {
      showToast(
        nextStatus === 'published' ? 'Post published to website.' : 'Post moved to drafts.',
        'success'
      );
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!deleteTargetPost) return;
    const coverToClean = deleteTargetPost.coverImageUrl;
    const res = await deleteWebsiteBlogPost(deleteTargetPost.id);
    if (res.success) {
      if (coverToClean && coverToClean.startsWith('http')) {
        void removeWebsiteAsset(coverToClean);
      }
      showToast('Blog post deleted.', 'success');
    }
    setDeleteTargetPost(null);
  };

  if (isWebsitesLoading && subscribedWebsites.length === 0) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        <span>Loading websites...</span>
      </div>
    );
  }

  if (!activeWebsite) {
    return (
      <div className="max-w-xl mx-auto my-8 p-8 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
          <BookOpen className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            {lang === 'bn' ? 'প্রথমে একটি ওয়েবসাইট তৈরি করুন' : 'Create a Website First'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {lang === 'bn'
              ? 'ব্লগ ও আর্টিকেল প্রকাশ করতে আপনার অন্তত একটি GoAMAAS ওয়েবসাইট থাকতে হবে।'
              : 'Launch a GoAMAAS website (with Products, Blog, or both) to start publishing articles.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/create-website')}
          className="min-h-[42px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>{lang === 'bn' ? 'ওয়েবসাইট তৈরি করুন' : 'Create Website'}</span>
        </button>
      </div>
    );
  }

  const isLive = isWebsiteTrulyLive(activeWebsite);
  const publicBlogPreviewHref = `/sites/${encodeURIComponent(activeWebsite.subdomain)}#blog`;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Page Header & Website Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              {lang === 'bn' ? 'ব্লগ ম্যানেজমেন্ট' : 'Website Blog'}
            </h1>
            <span className="text-xs text-slate-400">·</span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {publishedCount} published
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'পাবলিশ করা ব্লগ পোস্টগুলো স্বয়ংক্রিয়ভাবে আপনার পাবলিক ওয়েবসাইটের Blog লিংকে যুক্ত হবে।'
              : 'Published posts automatically appear under the Blog link on your public website. If zero posts are published, the public Blog section stays hidden.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subscribedWebsites.length > 1 && (
            <select
              value={activeWebsite.id}
              onChange={(e) => setSelectedWebsiteId(e.target.value)}
              aria-label="Select website"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              {subscribedWebsites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.businessName} ({site.subdomain}.amaas.xyz)
                </option>
              ))}
            </select>
          )}

          {isLive && publishedCount > 0 && (
            <a
              href={publicBlogPreviewHref}
              target="_blank"
              rel="noreferrer"
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 text-emerald-600" />
              <span>View Public Blog</span>
              <ExternalLink className="w-3 h-3 text-slate-400" />
            </a>
          )}

          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'bn' ? 'নতুন ব্লগ পোস্ট' : 'New Blog Post'}</span>
          </button>
        </div>
      </div>

      {/* Blog Section Header & Cover Settings */}
      <form
        onSubmit={handleSaveBlogSettings}
        className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {lang === 'bn' ? 'ব্লগ হেডার ও বিবরণ' : 'Blog Header & Cover Settings'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Customize your blog title, introduction, and banner shown above published posts.
            </p>
          </div>

          <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={blogEnabled}
              onChange={(e) => setBlogEnabled(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>Show Blog when posts are published</span>
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Blog Title
              </label>
              <input
                type="text"
                value={blogTitle}
                onChange={(e) => setBlogTitle(e.target.value)}
                placeholder={`${activeWebsite.businessName} Blog`}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Short Description
              </label>
              <textarea
                rows={2}
                value={blogDescription}
                onChange={(e) => setBlogDescription(e.target.value)}
                placeholder="Stories, product guides, announcements, and insights for our visitors."
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm leading-relaxed"
              />
            </div>
          </div>

          <div className="lg:col-span-5 space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Blog Cover Image (Optional)
            </label>
            {sanitizeImageUrl(blogCoverUrl) ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden">
                <div className="aspect-[16/7] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <img
                    src={sanitizeImageUrl(blogCoverUrl)}
                    alt="Blog cover"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-2.5 flex items-center justify-between gap-2 text-xs">
                  <label className="text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer inline-flex items-center gap-1">
                    {isUploadingBlogCover && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Replace Cover</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        void validateAndUploadBlogImage(
                          f,
                          setBlogCoverUrl,
                          setIsUploadingBlogCover
                        );
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (blogCoverUrl.startsWith('http')) {
                        void removeWebsiteAsset(blogCoverUrl);
                      }
                      setBlogCoverUrl('');
                    }}
                    className="text-rose-600 font-semibold hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <label className="min-h-[108px] flex flex-col items-center justify-center gap-1.5 px-4 py-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 hover:border-blue-500 cursor-pointer text-xs font-semibold text-slate-600 dark:text-slate-300">
                {isUploadingBlogCover ? (
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                ) : (
                  <Upload className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                )}
                <span>
                  {isUploadingBlogCover ? 'Uploading...' : 'Upload Blog Cover Image'}
                </span>
                <span className="text-[11px] font-normal text-slate-400">
                  PNG, JPG, WEBP · Max 5 MB
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    void validateAndUploadBlogImage(f, setBlogCoverUrl, setIsUploadingBlogCover);
                  }}
                />
              </label>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Products catalog remains independent and unaffected by Blog settings.
          </span>
          <button
            type="submit"
            disabled={isSavingSettings}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {isSavingSettings && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{isSavingSettings ? 'Saving...' : 'Save Blog Settings'}</span>
          </button>
        </div>
      </form>

      {/* Blog Posts List */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 self-start text-xs">
            {(['all', 'published', 'draft'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 rounded-lg font-semibold capitalize transition-colors cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search blog posts..."
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
          </div>
        </div>

        {isBlogPostsLoading && sitePosts.length === 0 ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>Loading blog posts...</span>
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="py-12 px-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl space-y-3">
            <BookOpen className="w-8 h-8 text-slate-400 mx-auto stroke-[1.5]" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {sitePosts.length === 0
                  ? 'No blog posts yet'
                  : 'No blog posts match your filter'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {sitePosts.length === 0
                  ? 'Create your first post to display a Blog section and navigation link on your public website.'
                  : 'Try switching status tabs or clearing the search filter.'}
              </p>
            </div>
            {sitePosts.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Write First Blog Post</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredPosts.map((post) => {
              const safeCover = sanitizeImageUrl(post.coverImageUrl);
              const showThumb = Boolean(safeCover && !brokenThumbs[post.id]);
              const dateLabel = new Date(
                post.publishedAt || post.createdAt
              ).toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              });

              return (
                <article
                  key={post.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="aspect-[16/9] w-full bg-slate-100 dark:bg-slate-800 border-b border-slate-200/70 dark:border-slate-800 overflow-hidden flex items-center justify-center">
                      {showThumb ? (
                        <img
                          src={safeCover}
                          alt={post.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenThumbs((prev) => ({ ...prev, [post.id]: true }))
                          }
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <BookOpen className="w-7 h-7 text-slate-400 stroke-[1.5]" />
                      )}
                    </div>

                    <div className="p-4 space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-blue-600 dark:text-blue-400">
                          {post.category || 'Updates'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{dateLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            post.status === 'published'
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-amber-600 dark:text-amber-400 font-semibold'
                          }
                        >
                          {post.status === 'published' ? 'Published' : 'Draft'}
                        </span>
                      </div>

                      <h3 className="font-bold text-sm text-slate-900 dark:text-white leading-snug line-clamp-2">
                        {post.title}
                      </h3>

                      {post.content && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-3">
                          {post.content}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="px-4 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900 flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => void handleTogglePostStatus(post)}
                      className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 font-semibold cursor-pointer"
                    >
                      {post.status === 'published' ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Unpublish</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Publish</span>
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(post)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                        title="Edit post"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTargetPost(post)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        title="Delete post"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Blog Post Modal */}
      <Modal
        isOpen={isPostModalOpen}
        onClose={() => !isSavingPost && setIsPostModalOpen(false)}
        title={editingPost ? 'Edit Blog Post' : 'Create Blog Post'}
        maxWidth="lg"
      >
        <form onSubmit={handleSavePost} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Post Title *
              </label>
              <input
                type="text"
                required
                value={postTitle}
                onChange={(e) => setPostTitle(e.target.value)}
                placeholder="e.g. Behind the Scenes of Our New Collection"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <input
                type="text"
                value={postCategory}
                onChange={(e) => setPostCategory(e.target.value)}
                placeholder="e.g. Guides, News"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Cover Image (Optional)
            </label>
            {sanitizeImageUrl(postCoverUrl) ? (
              <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={sanitizeImageUrl(postCoverUrl)}
                    alt={postTitle || 'Cover'}
                    referrerPolicy="no-referrer"
                    className="w-16 h-11 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-300 truncate flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Cover image attached</span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPostCoverUrl('')}
                  className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="Remove cover image"
                >
                  <XCircle className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <label className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                {isUploadingPostCover ? (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                ) : (
                  <Upload className="w-4 h-4 text-blue-600" />
                )}
                <span>{isUploadingPostCover ? 'Uploading...' : 'Upload Post Cover Image'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    void validateAndUploadBlogImage(
                      f,
                      setPostCoverUrl,
                      setIsUploadingPostCover
                    );
                  }}
                />
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Content
            </label>
            <textarea
              rows={7}
              value={postContent}
              onChange={(e) => setPostContent(e.target.value)}
              placeholder="Write your full article content here..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm leading-relaxed"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-400">Status:</span>
              <select
                value={postStatus}
                onChange={(e) => setPostStatus(e.target.value as WebsiteBlogPostStatus)}
                className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
              >
                <option value="published">Published (Visible on Website)</option>
                <option value="draft">Draft (Hidden from Public)</option>
              </select>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isSavingPost}
                onClick={() => setIsPostModalOpen(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingPost || isUploadingPostCover}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {isSavingPost && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isSavingPost
                    ? 'Saving...'
                    : editingPost
                    ? 'Save Changes'
                    : postStatus === 'published'
                    ? 'Publish Post'
                    : 'Save Draft'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleteTargetPost)}
        onClose={() => setDeleteTargetPost(null)}
        onConfirm={() => void handleConfirmDeletePost()}
        title="Delete Blog Post"
        message={`Are you sure you want to delete "${deleteTargetPost?.title || ''}"? This cannot be undone.`}
        confirmLabel="Delete Post"
        isDestructive
      />
    </div>
  );
};
