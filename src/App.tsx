import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AppProvider } from './context/AppContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import {
  validateSubdomainFormat,
  consumeRootOAuthBridgeRedirect,
  isCustomDomainHost,
} from './lib/supabase';
import { StagingBanner } from './components/common/StagingBanner';
import { isPrivatePath, isTenantPath, stripLanguagePrefix } from './seo/seoConfig';

// Layouts
import { PublicLayout } from './components/layout/PublicLayout';
import { DashboardLayout } from './components/layout/DashboardLayout';
import { AdminLayout } from './components/layout/AdminLayout';

// Auth Protection & Callback
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { AdminProtectedRoute } from './components/auth/AdminProtectedRoute';
import { AuthCallbackPage } from './pages/auth/AuthCallbackPage';

// Public Pages (HomePage kept eager for instant initial landing render; subpages lazy-loaded)
import { HomePage } from './pages/public/HomePage';
const FeaturesPage = lazy(() => import('./pages/public/FeaturesPage').then((m) => ({ default: m.FeaturesPage })));
const SolutionsPage = lazy(() => import('./pages/public/SolutionsPage').then((m) => ({ default: m.SolutionsPage })));
const PricingPage = lazy(() => import('./pages/public/PricingPage').then((m) => ({ default: m.PricingPage })));
const AboutPage = lazy(() => import('./pages/public/AboutPage').then((m) => ({ default: m.AboutPage })));
const ContactPage = lazy(() => import('./pages/public/ContactPage').then((m) => ({ default: m.ContactPage })));
const CreateWebsitePage = lazy(() => import('./pages/public/CreateWebsitePage').then((m) => ({ default: m.CreateWebsitePage })));
const PublicTenantWebsitePage = lazy(() => import('./pages/public/PublicTenantWebsitePage').then((m) => ({ default: m.PublicTenantWebsitePage })));

// SEO SaaS Landing Pages, Legal Pages, Marketing Blog & 404
const SaasLandingPage = lazy(() => import('./pages/public/SaasLandingPage').then((m) => ({ default: m.SaasLandingPage })));
const LegalPage = lazy(() => import('./pages/public/LegalPage').then((m) => ({ default: m.LegalPage })));
const MarketingBlogIndexPage = lazy(() => import('./pages/public/MarketingBlogIndexPage').then((m) => ({ default: m.MarketingBlogIndexPage })));
const MarketingBlogArticlePage = lazy(() => import('./pages/public/MarketingBlogArticlePage').then((m) => ({ default: m.MarketingBlogArticlePage })));
const NotFoundPage = lazy(() => import('./pages/public/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));

// Auth Pages
const LoginPage = lazy(() => import('./pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })));

// Onboarding
const OnboardingFlow = lazy(() => import('./pages/onboarding/OnboardingFlow').then((m) => ({ default: m.OnboardingFlow })));

// Dashboard Pages
const DashboardOverviewPage = lazy(() => import('./pages/dashboard/DashboardOverviewPage').then((m) => ({ default: m.DashboardOverviewPage })));
const ProductsPage = lazy(() => import('./pages/dashboard/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const ProductCategoriesPage = lazy(() => import('./pages/dashboard/ProductCategoriesPage').then((m) => ({ default: m.ProductCategoriesPage })));
const OrdersPage = lazy(() => import('./pages/dashboard/OrdersPage').then((m) => ({ default: m.OrdersPage })));
const CustomersPage = lazy(() => import('./pages/dashboard/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const InventoryPage = lazy(() => import('./pages/dashboard/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const LandingPageBuilderPage = lazy(() => import('./pages/dashboard/LandingPageBuilderPage').then((m) => ({ default: m.LandingPageBuilderPage })));
const AutomationsPage = lazy(() => import('./pages/dashboard/AutomationsPage').then((m) => ({ default: m.AutomationsPage })));
const AnalyticsPage = lazy(() => import('./pages/dashboard/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const BillingPage = lazy(() => import('./pages/dashboard/BillingPage').then((m) => ({ default: m.BillingPage })));
const WebsiteRequestPage = lazy(() => import('./pages/dashboard/WebsiteRequestPage').then((m) => ({ default: m.WebsiteRequestPage })));
const SubscribedWebsitePage = lazy(() => import('./pages/dashboard/SubscribedWebsitePage').then((m) => ({ default: m.SubscribedWebsitePage })));
const TeamSettingsPage = lazy(() => import('./pages/dashboard/TeamSettingsPage').then((m) => ({ default: m.TeamSettingsPage })));
const SupportPage = lazy(() => import('./pages/dashboard/SupportPage').then((m) => ({ default: m.SupportPage })));
const BlogPage = lazy(() => import('./pages/dashboard/BlogPage').then((m) => ({ default: m.BlogPage })));
const PaymentDeliverySettingsPage = lazy(() => import('./pages/dashboard/PaymentDeliverySettingsPage').then((m) => ({ default: m.PaymentDeliverySettingsPage })));
const BusinessWorkspacePage = lazy(() => import('./pages/dashboard/BusinessWorkspacePage').then((m) => ({ default: m.BusinessWorkspacePage })));

// Admin Pages (Isolated /admin Portal)
const AdminLoginPage = lazy(() => import('./pages/admin/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage })));
const AdminDashboardPage = lazy(() => import('./pages/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })));

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-[60vh] flex items-center justify-center p-6"
    >
      <div className="flex flex-col items-center gap-3 text-slate-500 dark:text-slate-400">
        <div className="w-6 h-6 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-blue-600 animate-spin" />
        <span className="text-xs font-medium tracking-wide">Loading workspace…</span>
      </div>
    </div>
  );
}

/**
 * Synchronizes URL language prefix (/bn vs /) on public marketing routes
 * so direct navigation and browser history stay aligned with document.lang.
 */
function LanguageRouteSync() {
  const location = useLocation();
  const { lang, setLang } = useLanguage();

  useEffect(() => {
    const p = location.pathname;
    if (isPrivatePath(p) || isTenantPath(p)) return;
    const { lang: pathLang } = stripLanguagePrefix(p);
    if (p === '/bn' || p.startsWith('/bn/')) {
      if (lang !== 'bn') setLang('bn');
    } else if (pathLang === 'en' && lang === 'bn' && typeof window !== 'undefined') {
      // Keep explicit EN URLs displaying English content so EN and /bn/ stay canonical
      setLang('en');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  return null;
}

function LegacyTenantRedirect({ mode }: { mode: 'root' | 'category' | 'blog' | 'blogPost' }) {
  const { subdomain, categorySlug, slug } = useParams();
  const location = useLocation();
  const cleanSub = encodeURIComponent(subdomain || '');
  let target = `/s/${cleanSub}`;
  if (mode === 'category' && categorySlug) target = `/s/${cleanSub}/category/${encodeURIComponent(categorySlug)}`;
  if (mode === 'blog') target = `/s/${cleanSub}/blog`;
  if (mode === 'blogPost' && slug) target = `/s/${cleanSub}/blog/${encodeURIComponent(slug)}`;
  return <Navigate to={`${target}${location.search}${location.hash}`} replace />;
}

/**
 * Bridges OAuth redirects that land on the root Site URL (e.g. /?code=... or /#access_token=... or /#error=...)
 * when Supabase GoTrue falls back to Site URL, ensuring callback parameters are processed by /auth/callback.
 */
function OAuthCallbackRedirectBridge({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  if (
    location.pathname !== '/auth/callback' &&
    location.pathname !== '/reset-password' &&
    !location.pathname.startsWith('/admin')
  ) {
    const preInitBridgeTarget = consumeRootOAuthBridgeRedirect();
    if (preInitBridgeTarget) {
      return <Navigate to={preInitBridgeTarget} replace />;
    }

    const searchParams = new URLSearchParams(location.search);
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    const hasOAuthCallbackPayload =
      Boolean(searchParams.get('code')) ||
      Boolean(searchParams.get('error')) ||
      Boolean(hashParams.get('access_token')) ||
      Boolean(hashParams.get('error'));
    if (hasOAuthCallbackPayload) {
      return <Navigate to={`/auth/callback${location.search}${location.hash}`} replace />;
    }
  }
  return <>{children}</>;
}

const PUBLIC_ROUTE_ELEMENTS = (
  <>
    <Route index element={<HomePage />} />
    <Route path="features" element={<FeaturesPage />} />
    <Route path="solutions" element={<SolutionsPage />} />
    <Route path="pricing" element={<PricingPage />} />
    <Route path="about" element={<AboutPage />} />
    <Route path="contact" element={<ContactPage />} />
    <Route path="create-website" element={<CreateWebsitePage />} />

    {/* Dedicated SaaS SEO Landing Pages */}
    <Route path="website-builder" element={<SaasLandingPage slug="/website-builder" />} />
    <Route path="ecommerce-website-builder" element={<SaasLandingPage slug="/ecommerce-website-builder" />} />
    <Route path="ai-automation" element={<SaasLandingPage slug="/ai-automation" />} />
    <Route path="business-management-platform" element={<SaasLandingPage slug="/business-management-platform" />} />
    <Route path="landing-page-builder" element={<SaasLandingPage slug="/landing-page-builder" />} />
    <Route path="custom-website-development" element={<SaasLandingPage slug="/custom-website-development" />} />

    {/* GoAMAAS Editorial Marketing Blog (distinct from merchant storefront blogs) */}
    <Route path="blog" element={<MarketingBlogIndexPage />} />
    <Route path="blog/:slug" element={<MarketingBlogArticlePage />} />

    {/* Trust & Legal Pages */}
    <Route path="privacy" element={<LegalPage slug="/privacy" />} />
    <Route path="terms" element={<LegalPage slug="/terms" />} />
    <Route path="refund-policy" element={<LegalPage slug="/refund-policy" />} />
  </>
);

export default function App() {
  // Check if current request is dispatched to a tenant subdomain or verified custom domain
  const isTenantSubdomain = (() => {
    if (typeof window === 'undefined') return false;
    const host = window.location.hostname.toLowerCase();
    let candidate = '';
    if (host.endsWith('.amaas.xyz') && host !== 'amaas.xyz') {
      candidate = host.slice(0, -'.amaas.xyz'.length);
    } else if (host.endsWith('.localhost') && host !== 'localhost') {
      candidate = host.slice(0, -'.localhost'.length);
    }
    if (candidate && !candidate.includes('.') && validateSubdomainFormat(candidate).valid) {
      return true;
    }
    return isCustomDomainHost(host);
  })();

  return (
    <MotionConfig reducedMotion="user">
    <LanguageProvider>
      <AppProvider>
        <BrowserRouter>
          <LanguageRouteSync />
          <StagingBanner />
          <Suspense fallback={<RouteLoadingFallback />}>
          {isTenantSubdomain && (
          <OAuthCallbackRedirectBridge>
          <Routes>
            <Route path="/auth/callback" element={<AuthCallbackPage />} />
            <Route path="*" element={<PublicTenantWebsitePage />} />
          </Routes>
          </OAuthCallbackRedirectBridge>
        )}
        {!isTenantSubdomain && (
        <OAuthCallbackRedirectBridge>
        <Routes>
          {/* Public English Marketing Routes */}
          <Route path="/" element={<PublicLayout />}>
            {PUBLIC_ROUTE_ELEMENTS}
          </Route>

          {/* Public Bangla (/bn/) Marketing Routes */}
          <Route path="/bn" element={<PublicLayout />}>
            {PUBLIC_ROUTE_ELEMENTS}
          </Route>

          {/* Multi-Tenant Public Website Routes (Canonical /s/:subdomain; legacy /sites/ & /site/ redirect) */}
          <Route path="/s/:subdomain" element={<PublicTenantWebsitePage />} />
          <Route path="/s/:subdomain/category/:categorySlug" element={<PublicTenantWebsitePage />} />
          <Route path="/s/:subdomain/blog" element={<PublicTenantWebsitePage />} />
          <Route path="/s/:subdomain/blog/:slug" element={<PublicTenantWebsitePage />} />
          <Route path="/sites/:subdomain" element={<LegacyTenantRedirect mode="root" />} />
          <Route path="/sites/:subdomain/category/:categorySlug" element={<LegacyTenantRedirect mode="category" />} />
          <Route path="/sites/:subdomain/blog" element={<LegacyTenantRedirect mode="blog" />} />
          <Route path="/sites/:subdomain/blog/:slug" element={<LegacyTenantRedirect mode="blogPost" />} />
          <Route path="/site/:subdomain" element={<LegacyTenantRedirect mode="root" />} />
          <Route path="/site/:subdomain/category/:categorySlug" element={<LegacyTenantRedirect mode="category" />} />
          <Route path="/site/:subdomain/blog" element={<LegacyTenantRedirect mode="blog" />} />
          <Route path="/site/:subdomain/blog/:slug" element={<LegacyTenantRedirect mode="blogPost" />} />

          {/* Authentication & OAuth Callback Routes */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />

          {/* Multi-step Onboarding Wizard (Authenticated) */}
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute>
                <OnboardingFlow />
              </ProtectedRoute>
            }
          />

          {/* SaaS Merchant Dashboard Routes (Authenticated Protected) */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardOverviewPage />} />
            <Route path="products" element={<ProductsPage />} />
            <Route path="categories" element={<ProductCategoriesPage />} />
            <Route path="product-categories" element={<ProductCategoriesPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="customers" element={<CustomersPage />} />
            <Route path="inventory" element={<InventoryPage />} />
            <Route path="landing-pages" element={<LandingPageBuilderPage />} />
            <Route path="automations" element={<AutomationsPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="subscribed-website" element={<SubscribedWebsitePage />} />
            <Route path="website" element={<SubscribedWebsitePage />} />
            <Route path="blog" element={<BlogPage />} />
            <Route path="payment-delivery" element={<PaymentDeliverySettingsPage />} />
            <Route path="workspace" element={<BusinessWorkspacePage />} />
            <Route path="workspace/:section" element={<BusinessWorkspacePage />} />
            <Route path="billing" element={<BillingPage />} />
            <Route path="website-requests" element={<WebsiteRequestPage />} />
            <Route path="settings" element={<TeamSettingsPage />} />
            <Route path="support" element={<SupportPage />} />
            <Route path="inbox" element={<SupportPage />} />
            <Route path="messages" element={<SupportPage />} />
          </Route>

          {/* Isolated GoAMAAS Admin Panel (/admin & /admin/*) */}
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route
            path="/admin"
            element={
              <AdminProtectedRoute>
                <AdminLayout />
              </AdminProtectedRoute>
            }
          >
            <Route index element={<AdminDashboardPage />} />
            <Route path="payments" element={<AdminDashboardPage />} />
            <Route path="websites" element={<AdminDashboardPage />} />
            <Route path="erasure" element={<AdminDashboardPage />} />
            <Route path="customers" element={<AdminDashboardPage />} />
            <Route path="requests" element={<AdminDashboardPage />} />
            <Route path="gateways" element={<AdminDashboardPage />} />
            <Route path="settings" element={<AdminDashboardPage />} />
            <Route path="audit" element={<AdminDashboardPage />} />
            <Route path="security" element={<AdminDashboardPage />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Route>

          {/* Proper 404 Page (noindex, follow) instead of soft-404 redirect to homepage */}
          <Route element={<PublicLayout />}>
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
        </OAuthCallbackRedirectBridge>
        )}
          </Suspense>
      </BrowserRouter>
      </AppProvider>
    </LanguageProvider>
    </MotionConfig>
  );
}
