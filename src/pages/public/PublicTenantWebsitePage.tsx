import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useSearchParams, useLocation, Link, useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { SubscribedWebsite } from '../../types';
import {
  supabase,
  isSupabaseConfigured,
  validateSubdomainFormat,
  isTenantSubdomainHost,
  isCustomDomainHost,
  normalizeCustomDomainHost,
  getMainAppOrigin,
} from '../../lib/supabase';
import {
  isWebsiteSubscriptionExpired,
  isWebsiteTrulyLive,
} from '../../lib/paymentWorkflow';
import { WebsitePreviewRenderer } from '../../components/website/WebsitePreviewRenderer';
import { CustomerPortalTab } from '../../components/website/CustomerPortalModal';
import { ToastContainer } from '../../components/ui/Toast';
import { getTenantCanonicalUrl } from '../../seo/seoConfig';
import { Globe, ArrowLeft, Loader2, Sparkles } from 'lucide-react';

export const PublicTenantWebsitePage: React.FC = () => {
  const { subdomain: paramSubdomain, slug: paramBlogSlug } = useParams<{
    subdomain?: string;
    slug?: string;
  }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    user,
    subscribedWebsites,
    resolvePublicWebsite,
    submitPublicCustomerOrder,
    submitPublicCustomerInquiry,
    loginAsCustomerWithGoogle,
    transitionCustomerToMerchantOnboarding,
    logout,
  } = useApp();
  const [loading, setLoading] = useState(true);
  const [site, setSite] = useState<SubscribedWebsite | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);

  const initialPortalParam = searchParams.get('portal');
  const initialOrderParam = searchParams.get('order');

  // Determine subdomain from URL param or actual window hostname (e.g. businessname.amaas.xyz or businessname.localhost)
  const resolvedSubdomain = (() => {
    if (paramSubdomain) return paramSubdomain.trim().toLowerCase();
    if (typeof window !== 'undefined') {
      const host = window.location.hostname.toLowerCase();
      let candidate = '';
      if (host.endsWith('.amaas.xyz') && host !== 'amaas.xyz') {
        candidate = host.slice(0, -'.amaas.xyz'.length);
      } else if (host.endsWith('.localhost') && host !== 'localhost') {
        candidate = host.slice(0, -'.localhost'.length);
      }
      if (candidate && !candidate.includes('.') && validateSubdomainFormat(candidate).valid) {
        return candidate;
      }
    }
    return null;
  })();

  const customDomainHost = (() => {
    if (resolvedSubdomain || paramSubdomain) return null;
    if (typeof window === 'undefined') return null;
    const host = normalizeCustomDomainHost(window.location.hostname);
    return isCustomDomainHost(host) ? host : null;
  })();

  // Determine base path prefix, Blog subroute mode (/blog or /blog/:slug), and Category subroute mode (/category/:slug)
  const { basePath, blogViewMode, blogPostSlug, categorySlug } = useMemo(() => {
    const path = location.pathname;
    const tenantHost = isTenantSubdomainHost() || Boolean(customDomainHost);

    let resolvedBase = '';
    let remainder = path;

    if (!tenantHost && resolvedSubdomain) {
      const prefixes = [
        `/s/${paramSubdomain || resolvedSubdomain}`,
        `/sites/${paramSubdomain || resolvedSubdomain}`,
        `/site/${paramSubdomain || resolvedSubdomain}`,
      ];
      const matched = prefixes.find(
        (pref) => path === pref || path.startsWith(`${pref}/`)
      );
      resolvedBase = matched || `/s/${resolvedSubdomain}`;
      remainder = path.slice(resolvedBase.length) || '/';
    }

    const cleanRemainder = remainder.replace(/\/+$/, '') || '/';
    if (cleanRemainder === '/blog') {
      return {
        basePath: resolvedBase,
        blogViewMode: 'listing' as const,
        blogPostSlug: null,
        categorySlug: null,
      };
    }
    if (cleanRemainder.startsWith('/blog/')) {
      const slugVal = paramBlogSlug || cleanRemainder.slice('/blog/'.length);
      let decodedSlug = slugVal;
      try {
        decodedSlug = decodeURIComponent(slugVal);
      } catch {
        decodedSlug = slugVal;
      }
      return {
        basePath: resolvedBase,
        blogViewMode: 'post' as const,
        blogPostSlug: decodedSlug,
        categorySlug: null,
      };
    }

    if (cleanRemainder.startsWith('/category/')) {
      const rawCatSlug = cleanRemainder.slice('/category/'.length);
      let decodedCatSlug = rawCatSlug;
      try {
        decodedCatSlug = decodeURIComponent(rawCatSlug);
      } catch {
        decodedCatSlug = rawCatSlug;
      }
      return {
        basePath: resolvedBase,
        blogViewMode: 'home' as const,
        blogPostSlug: null,
        categorySlug: decodedCatSlug.trim().toLowerCase(),
      };
    }

    return {
      basePath: resolvedBase,
      blogViewMode: 'home' as const,
      blogPostSlug: null,
      categorySlug: null,
    };
  }, [location.pathname, paramSubdomain, paramBlogSlug, resolvedSubdomain, customDomainHost]);

  // Track current Supabase JWT access token for authenticated customer portal API calls
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !user?.id) {
      setAccessToken(null);
      return;
    }
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) {
        setAccessToken(data.session?.access_token || null);
      }
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_evt, session) => {
      if (!cancelled) {
        setAccessToken(session?.access_token || null);
      }
    });
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [user?.id]);

  const resolvePublicWebsiteRef = React.useRef(resolvePublicWebsite);
  resolvePublicWebsiteRef.current = resolvePublicWebsite;

  const refreshResolvedSite = React.useCallback(async () => {
    if (!resolvedSubdomain && !customDomainHost) return;
    const res = resolvedSubdomain
      ? await resolvePublicWebsiteRef.current(resolvedSubdomain)
      : await resolvePublicWebsiteRef.current('', { customDomain: customDomainHost || undefined });
    const validLiveSite = res.site && isWebsiteTrulyLive(res.site) ? res.site : null;
    if (validLiveSite) {
      setSite(validLiveSite);
    }
  }, [resolvedSubdomain, customDomainHost]);

  useEffect(() => {
    let cancelled = false;
    setLoading((prev) =>
      !site ||
      (resolvedSubdomain && site.subdomain !== resolvedSubdomain) ||
      (customDomainHost && normalizeCustomDomainHost(site.customDomain) !== customDomainHost)
        ? true
        : prev
    );
    if (!resolvedSubdomain && !customDomainHost) {
      setSite(null);
      setLoading(false);
      return;
    }

    const loadSite = async () => {
      const res = resolvedSubdomain
        ? await resolvePublicWebsiteRef.current(resolvedSubdomain)
        : await resolvePublicWebsiteRef.current('', { customDomain: customDomainHost || undefined });
      if (cancelled) return;
      const validLiveSite =
        res.site && isWebsiteTrulyLive(res.site) ? res.site : null;
      setSite(validLiveSite);
      setLoading(false);
    };
    void loadSite();

    return () => {
      cancelled = true;
    };
  }, [resolvedSubdomain, customDomainHost, subscribedWebsites]);

  useEffect(() => {
    if (typeof document === 'undefined' || loading) return;

    const setMeta = (selector: string, attrs: Record<string, string>, content: string) => {
      let el = document.querySelector(selector);
      if (!el) {
        el = document.createElement('meta');
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };

    const setCanonical = (href: string) => {
      let link = document.querySelector('link[rel="canonical"]:not([hreflang])');
      if (!link) {
        link = document.createElement('link');
        link.setAttribute('rel', 'canonical');
        document.head.appendChild(link);
      }
      link.setAttribute('href', href);
    };

    // Strip GoAMAAS marketing hreflang and platform JSON-LD on merchant tenant storefronts
    document.querySelectorAll('link[rel="alternate"][hreflang]').forEach((n) => n.remove());
    const platformJsonLd = document.getElementById('goamaas-jsonld');
    if (platformJsonLd && platformJsonLd.parentNode) platformJsonLd.parentNode.removeChild(platformJsonLd);

    if (!site?.businessName) {
      document.title = 'Storefront Unavailable — GoAMAAS';
      setMeta('meta[name="robots"]', { name: 'robots' }, 'noindex, nofollow, noarchive');
      setMeta('meta[name="description"]', { name: 'description' }, 'This storefront is currently unavailable.');
      return;
    }

    let pageTitle = `${site.businessName} — Official Storefront`;
    let subPath = '/';
    let pageDesc =
      site.bannerSubtitle?.trim() ||
      `Explore products and place orders directly with ${site.businessName}.`;

    if (categorySlug && site.productCategories) {
      const matchedCat = (site.productCategories || []).find(
        (c) => c && c.slug.toLowerCase() === categorySlug
      );
      pageTitle = matchedCat
        ? `${matchedCat.name} — ${site.businessName}`
        : `Category — ${site.businessName}`;
      subPath = `/category/${encodeURIComponent(categorySlug)}`;
    } else if (blogViewMode === 'listing') {
      pageTitle = `${site.blogConfig?.title || 'Blog'} — ${site.businessName}`;
      pageDesc = site.blogConfig?.description?.trim() || pageDesc;
      subPath = '/blog';
    } else if (blogViewMode === 'post' && blogPostSlug) {
      const matchedPub = (site.blogPosts || []).find(
        (p) => p.status === 'published' && p.slug.toLowerCase() === blogPostSlug.toLowerCase()
      );
      if (!matchedPub) {
        document.title = `Article Not Found — ${site.businessName}`;
        setMeta('meta[name="robots"]', { name: 'robots' }, 'noindex, nofollow');
        return;
      }
      pageTitle = `${matchedPub.title} — ${site.businessName}`;
      pageDesc = matchedPub.excerpt?.trim() || pageDesc;
      subPath = `/blog/${encodeURIComponent(matchedPub.slug)}`;
    }

    const canonicalUrl = getTenantCanonicalUrl({
      subdomain: site.subdomain,
      customDomain: site.customDomain,
      subPath,
    });

    document.title = pageTitle;
    setMeta('meta[name="robots"]', { name: 'robots' }, 'index, follow');
    setMeta('meta[name="description"]', { name: 'description' }, pageDesc);
    setMeta('meta[property="og:title"]', { property: 'og:title' }, pageTitle);
    setMeta('meta[property="og:description"]', { property: 'og:description' }, pageDesc);
    setMeta('meta[property="og:url"]', { property: 'og:url' }, canonicalUrl);
    setMeta('meta[property="og:type"]', { property: 'og:type' }, blogViewMode === 'post' ? 'article' : 'website');
    setMeta('meta[name="twitter:title"]', { name: 'twitter:title' }, pageTitle);
    setMeta('meta[name="twitter:description"]', { name: 'twitter:description' }, pageDesc);
    setCanonical(canonicalUrl);
  }, [loading, site, blogViewMode, blogPostSlug, categorySlug]);

  const handleCustomerGoogleSignIn = async (tab?: CustomerPortalTab | 'cart') => {
    const sub = site?.subdomain || resolvedSubdomain || '';
    const targetTab = tab || 'account';
    const isTenantHost = isTenantSubdomainHost() || Boolean(customDomainHost);
    const returnPath = isTenantHost
      ? `/?portal=${encodeURIComponent(targetTab)}`
      : `/s/${encodeURIComponent(sub)}?portal=${encodeURIComponent(targetTab)}`;
    const result = await loginAsCustomerWithGoogle(sub, returnPath);
    if (result.error) {
      throw result.error;
    }
  };

  const handleStartBusinessFromCustomerPortal = async () => {
    if (!user || !accessToken) {
      if (isTenantSubdomainHost()) {
        window.location.assign(`${getMainAppOrigin()}/login?redirect=%2Fonboarding`);
      } else {
        navigate('/login?redirect=%2Fonboarding');
      }
      return;
    }

    const result = await transitionCustomerToMerchantOnboarding();
    if (result.status === 'cross_origin' && result.redirectUrl) {
      window.location.assign(result.redirectUrl);
      return;
    }
    navigate(result.targetPath);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-center">
        <Loader2 className="w-10 h-10 text-blue-600 animate-spin mb-4" />
        <h2 className="text-base font-bold text-slate-800 dark:text-slate-200">
          Loading Storefront...
        </h2>
        {resolvedSubdomain && (
          <p className="text-xs text-slate-500 font-mono mt-1">
            https://{resolvedSubdomain}.amaas.xyz
          </p>
        )}
      </div>
    );
  }

  // Enforce strict public access control (Issues 6 & 9):
  // Never render pending, rejected, unpaid, expired, grace_period, suspended, cancelled, or draft sites,
  // and never leak private customer/business PII on unavailable pages.
  if (!site || !isWebsiteTrulyLive(site) || isWebsiteSubscriptionExpired(site)) {
    const safeSubdomainLabel = resolvedSubdomain
      ? `https://${resolvedSubdomain}.amaas.xyz`
      : 'https://amaas.xyz';

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 shadow-xl space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center mx-auto">
            <Globe className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Website Currently Unavailable
            </h1>
            <p className="text-xs text-slate-500 font-mono">{safeSubdomainLabel}</p>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            This GoAMAAS storefront is not currently published, is awaiting subscription verification, or its 30-day subscription period has expired.
          </p>
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <Link
              to="/login"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Owner Sign In</span>
            </Link>
            <Link
              to="/create-website"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition-colors shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Create a Website</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white dark:bg-slate-950">
      <WebsitePreviewRenderer
        site={site}
        viewMode="desktop"
        isPublicView={true}
        showGraceBanner={false}
        customerUser={user}
        customerAccessToken={accessToken}
        initialPortalParam={initialPortalParam}
        initialOrderParam={initialOrderParam}
        activeCategorySlug={categorySlug}
        blogViewMode={blogViewMode}
        blogPostSlug={blogPostSlug}
        blogListingHref={`${basePath}/blog`}
        storeHomeHref={basePath || '/'}
        onNavigateCategory={(slug) => {
          const target = slug
            ? `${basePath}/category/${encodeURIComponent(slug)}`
            : `${basePath || '/'}`;
          navigate(target);
          if (typeof window !== 'undefined') {
            const el = document.getElementById('services');
            if (el) {
              el.scrollIntoView({ behavior: 'smooth' });
            } else {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }
        }}
        onNavigateBlog={(slug) => {
          const target = slug
            ? `${basePath}/blog/${encodeURIComponent(slug)}`
            : `${basePath}/blog`;
          navigate(target);
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
        onNavigateStoreHome={(anchor) => {
          const homeUrl = `${basePath || '/'}${anchor || ''}`;
          navigate(homeUrl);
          if (!anchor && typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else if (anchor && typeof document !== 'undefined') {
            setTimeout(() => {
              const id = anchor.replace(/^#/, '');
              document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
            }, 60);
          }
        }}
        onCustomerGoogleSignIn={handleCustomerGoogleSignIn}
        onCustomerSignOut={async () => {
          await logout();
          if (searchParams.has('portal') || searchParams.has('order')) {
            const nextParams = new URLSearchParams(searchParams);
            nextParams.delete('portal');
            nextParams.delete('order');
            setSearchParams(nextParams, { replace: true });
          }
        }}
        onStartCustomerBusiness={handleStartBusinessFromCustomerPortal}
        onSubmitOrder={submitPublicCustomerOrder}
        onSubmitInquiry={submitPublicCustomerInquiry}
        onOrderPlaced={() => void refreshResolvedSite()}
      />
      <ToastContainer />
    </div>
  );
};
