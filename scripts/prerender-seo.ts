import fs from 'node:fs';
import path from 'node:path';
import {
  CORE_MARKETING_SEO,
  OG_IMAGE_ALT_BY_LANG,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_URL,
  OG_IMAGE_WIDTH,
  SITE_LASTMOD_DEFAULT,
  SITE_ORIGIN,
  getHreflangLinks,
  localizedPath,
  type SeoLanguage,
} from '../src/seo/seoConfig.ts';
import { SAAS_LANDING_PAGES, getLocalizedLanding } from '../src/seo/landingPagesData.ts';
import { LEGAL_PAGES, getLocalizedLegal } from '../src/seo/legalPagesData.ts';
import { GOAMAAS_BLOG_POSTS, getLocalizedBlogPost } from '../src/seo/blogPosts.ts';
import {
  buildArticleSchema,
  buildBreadcrumbSchema,
  buildFaqPageSchema,
  buildPageJsonLdGraph,
  buildServiceOfferSchema,
  type JsonLdNode,
} from '../src/seo/schemaBuilders.ts';
import { TRANSLATIONS } from '../src/data/translations.ts';

interface PrerenderPageEntry {
  basePath: string;
  lang: SeoLanguage;
  outputPath: string; // relative to dist/
  canonicalUrl: string;
  title: string;
  description: string;
  ogType: 'website' | 'article';
  lastmod: string;
  jsonLd: JsonLdNode;
  bodyHtml: string;
}

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const PUBLIC_SITEMAP_PATH = path.resolve(process.cwd(), 'public/sitemap.xml');

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(value: string): string {
  return escapeHtml(value);
}

function buildNavFooterHtml(lang: SeoLanguage): { header: string; footer: string } {
  const nav = [
    { href: localizedPath('/', lang), label: lang === 'bn' ? 'হোম' : 'Home' },
    { href: localizedPath('/website-builder', lang), label: lang === 'bn' ? 'ওয়েবসাইট বিল্ডার' : 'Website Builder' },
    { href: localizedPath('/ecommerce-website-builder', lang), label: lang === 'bn' ? 'ই-কমার্স বিল্ডার' : 'Ecommerce Builder' },
    { href: localizedPath('/business-management-platform', lang), label: lang === 'bn' ? 'ফ্রি ড্যাশবোর্ড' : 'Free Dashboard' },
    { href: localizedPath('/ai-automation', lang), label: lang === 'bn' ? 'AI অটোমেশন' : 'AI Automation' },
    { href: localizedPath('/landing-page-builder', lang), label: lang === 'bn' ? 'COD ল্যান্ডিং পেজ' : 'COD Landing Pages' },
    { href: localizedPath('/custom-website-development', lang), label: lang === 'bn' ? 'কাস্টম ওয়েবসাইট' : 'Custom Websites' },
    { href: localizedPath('/pricing', lang), label: lang === 'bn' ? 'প্রাইসিং' : 'Pricing' },
    { href: localizedPath('/blog', lang), label: lang === 'bn' ? 'ব্লগ' : 'Blog' },
    { href: localizedPath('/about', lang), label: lang === 'bn' ? 'আমাদের সম্পর্কে' : 'About' },
    { href: localizedPath('/contact', lang), label: lang === 'bn' ? 'যোগাযোগ' : 'Contact' },
  ];
  const linksHtml = nav
    .map((item) => `<a href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a>`)
    .join(' · ');
  const legalHtml = [
    `<a href="${escapeHtml(localizedPath('/privacy', lang))}">${lang === 'bn' ? 'প্রাইভেসি পলিসি' : 'Privacy Policy'}</a>`,
    `<a href="${escapeHtml(localizedPath('/terms', lang))}">${lang === 'bn' ? 'ব্যবহারের শর্তাবলি' : 'Terms of Service'}</a>`,
    `<a href="${escapeHtml(localizedPath('/refund-policy', lang))}">${lang === 'bn' ? 'রিফান্ড পলিসি' : 'Refund Policy'}</a>`,
  ].join(' · ');

  return {
    header: `<header><nav aria-label="Primary Navigation"><strong>GoAMAAS</strong> — ${linksHtml}</nav></header>`,
    footer: `<footer><p>AMAAS Technologies · Fulbarigate, KUET-9203, Khulna, Bangladesh · +8801605012812 · ${legalHtml}</p></footer>`,
  };
}

function wrapSemanticShell(lang: SeoLanguage, mainInnerHtml: string): string {
  const { header, footer } = buildNavFooterHtml(lang);
  return `${header}<main>${mainInnerHtml}</main>${footer}`;
}

function collectAllPages(): PrerenderPageEntry[] {
  const pages: PrerenderPageEntry[] = [];
  const langs: SeoLanguage[] = ['en', 'bn'];

  // 1. Core 7 marketing pages (EN + BN)
  for (const basePath of Object.keys(CORE_MARKETING_SEO)) {
    const entry = CORE_MARKETING_SEO[basePath];
    for (const lang of langs) {
      const meta = entry[lang];
      const locPath = localizedPath(basePath, lang);
      const canonicalUrl = `${SITE_ORIGIN}${locPath}`;
      const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
      const tDict = TRANSLATIONS[lang];

      const extraNodes: JsonLdNode[] = [];
      let mainHtml = `<h1>${escapeHtml(meta.title)}</h1><p>${escapeHtml(meta.description)}</p>`;

      if (basePath === '/') {
        const h = tDict.home;
        const faqs = h.faq.items;
        if (faqs.length > 0) extraNodes.push(buildFaqPageSchema(faqs));

        const solutionLinksHtml = h.featureShowcase.solutionLinks
          .map(
            (item) =>
              `<li><a href="${escapeHtml(localizedPath(item.path, lang))}">${escapeHtml(
                item.label
              )}</a> — ${escapeHtml(item.description)}</li>`
          )
          .join('');

        mainHtml = [
          `<section>`,
          `<h1>${escapeHtml(h.hero.headline)} ${escapeHtml(h.hero.headlineAccent)}</h1>`,
          `<p><strong>${escapeHtml(h.hero.leadBold)}</strong> ${escapeHtml(h.hero.subheadline)}</p>`,
          `<p>${escapeHtml(h.hero.pricingTeaserPrefix)}: ${escapeHtml(
            h.hero.pricingTeaserHighlight
          )} · ${escapeHtml(h.hero.pricingTeaserSubdomain)}</p>`,
          `<p><a href="${escapeHtml(localizedPath('/create-website', lang))}">${escapeHtml(
            h.hero.primaryCta
          )}</a> · <a href="${escapeHtml(localizedPath('/features', lang))}">${escapeHtml(
            h.hero.secondaryCta
          )}</a></p>`,
          `</section>`,
          `<section><h2>${escapeHtml(h.valueProp.title)}</h2><p>${escapeHtml(
            h.valueProp.subtitle
          )}</p>${h.valueProp.pillars
            .map((p) => `<h3>${escapeHtml(p.title)}</h3><p>${escapeHtml(p.desc)}</p>`)
            .join('')}</section>`,
          `<section><h2>${escapeHtml(h.howItWorks.title)}</h2><p>${escapeHtml(
            h.howItWorks.subtitle
          )}</p>${h.howItWorks.steps
            .map((s) => `<h3>${escapeHtml(s.step)} — ${escapeHtml(s.title)}</h3><p>${escapeHtml(s.desc)}</p>`)
            .join('')}</section>`,
          `<section><h2>${escapeHtml(h.featureShowcase.title)}</h2><p>${escapeHtml(
            h.featureShowcase.subtitle
          )}</p><h3>${escapeHtml(h.featureShowcase.exploreHeading)}</h3><ul>${solutionLinksHtml}</ul></section>`,
          `<section><h2>${escapeHtml(h.management.title)}</h2><p>${escapeHtml(
            h.management.subtitle
          )}</p>${h.management.cards
            .map((c) => `<h3>${escapeHtml(c.title)}</h3><p>${escapeHtml(c.desc)}</p>`)
            .join('')}</section>`,
          `<section><h2>${escapeHtml(h.pricing.title)}</h2><p>${escapeHtml(
            h.pricing.subtitle
          )}</p><h3>${escapeHtml(h.pricing.websiteCard.name)} — ${escapeHtml(
            h.hero.pricingTeaserHighlight
          )}</h3><p>${escapeHtml(h.pricing.websiteCard.description)}</p><h3>${escapeHtml(
            h.pricing.dashboardSection.label
          )} — ${escapeHtml(h.pricing.dashboardSection.trialBadge)}</h3><p><a href="${escapeHtml(
            localizedPath('/pricing', lang)
          )}">${escapeHtml(h.pricing.dashboardSection.compareAllCta)}</a></p></section>`,
          `<section><h2>${escapeHtml(h.faq.title)}</h2>${faqs
            .map((f) => `<h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p>`)
            .join('')}</section>`,
          `<section><h2>${escapeHtml(h.finalCta.title)}</h2><p>${escapeHtml(
            h.finalCta.subtitle
          )}</p><p><a href="${escapeHtml(localizedPath('/create-website', lang))}">${escapeHtml(
            h.finalCta.primaryCta
          )}</a> · <a href="${escapeHtml(localizedPath('/contact', lang))}">${escapeHtml(
            h.finalCta.secondaryCta
          )}</a></p></section>`,
        ].join('');
      } else if (basePath === '/pricing') {
        const faqs = tDict.pricingPage.faqs;
        extraNodes.push(
          buildBreadcrumbSchema([
            { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
            { name: lang === 'bn' ? 'প্রাইসিং' : 'Pricing', url: canonicalUrl },
          ]),
          buildServiceOfferSchema({
            id: 'pricing-catalog',
            name: 'GoAMAAS Plans & Packages',
            description: meta.description,
            url: canonicalUrl,
            serviceType: 'SaaS Platform & Website Builder',
            offers: [
              { name: 'Free Merchant Dashboard', price: '0', priceCurrency: 'BDT' },
              { name: 'GoAMAAS Website Subscription', price: '600', priceCurrency: 'BDT' },
            ],
          })
        );
        if (faqs.length > 0) extraNodes.push(buildFaqPageSchema(faqs));
        mainHtml = `<h1>${escapeHtml(tDict.pricingPage.title)}</h1><p>${escapeHtml(
          meta.description
        )}</p><section><h2>${escapeHtml(tDict.pricingPage.faqTitle)}</h2>${faqs
          .map((f) => `<h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p>`)
          .join('')}</section>`;
      } else if (basePath === '/features') {
        extraNodes.push(
          buildBreadcrumbSchema([
            { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
            { name: lang === 'bn' ? 'ফিচারসমূহ' : 'Features', url: canonicalUrl },
          ])
        );
        mainHtml = `<h1>${escapeHtml(tDict.featuresPage.title)}</h1><p>${escapeHtml(
          tDict.featuresPage.subtitle
        )}</p>`;
      } else if (basePath === '/solutions') {
        extraNodes.push(
          buildBreadcrumbSchema([
            { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
            { name: lang === 'bn' ? 'সলিউশন' : 'Solutions', url: canonicalUrl },
          ])
        );
        mainHtml = `<h1>${escapeHtml(tDict.solutionsPage.title)}</h1><p>${escapeHtml(
          tDict.solutionsPage.subtitle
        )}</p>`;
      } else if (basePath === '/about') {
        extraNodes.push(
          buildBreadcrumbSchema([
            { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
            { name: lang === 'bn' ? 'আমাদের সম্পর্কে' : 'About', url: canonicalUrl },
          ])
        );
        mainHtml = `<h1>${escapeHtml(tDict.aboutPage.title)}</h1><p>${escapeHtml(
          tDict.aboutPage.subtitle
        )}</p>`;
      } else if (basePath === '/contact') {
        extraNodes.push(
          buildBreadcrumbSchema([
            { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
            { name: lang === 'bn' ? 'যোগাযোগ' : 'Contact', url: canonicalUrl },
          ])
        );
        mainHtml = `<h1>${escapeHtml(tDict.contactPage.title)}</h1><p>${escapeHtml(
          tDict.contactPage.subtitle
        )}</p>`;
      } else if (basePath === '/create-website') {
        extraNodes.push(
          buildBreadcrumbSchema([
            { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
            { name: lang === 'bn' ? 'ওয়েবসাইট তৈরি' : 'Create Website', url: canonicalUrl },
          ])
        );
        mainHtml = `<h1>${escapeHtml(meta.title)}</h1><p>${escapeHtml(
          meta.description
        )}</p>`;
      }

      const outputPath =
        locPath === '/' ? 'index.html' : `${locPath.replace(/^\/+/, '').replace(/\/+$/, '')}/index.html`;

      pages.push({
        basePath,
        lang,
        outputPath,
        canonicalUrl,
        title: meta.title,
        description: meta.description,
        ogType: entry.ogType,
        lastmod: entry.lastmod,
        jsonLd: buildPageJsonLdGraph(extraNodes, lang),
        bodyHtml: wrapSemanticShell(lang, mainHtml),
      });
    }
  }

  // 2. 6 Dedicated SaaS SEO Landing Pages (EN + BN)
  for (const cfg of SAAS_LANDING_PAGES) {
    for (const lang of langs) {
      const content = getLocalizedLanding(cfg, lang);
      const locPath = localizedPath(cfg.slug, lang);
      const canonicalUrl = `${SITE_ORIGIN}${locPath}`;
      const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
      const extraNodes: JsonLdNode[] = [
        buildBreadcrumbSchema([
          { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
          { name: content.eyebrow, url: canonicalUrl },
        ]),
        buildServiceOfferSchema({
          id: cfg.id,
          name: content.h1,
          description: content.seoDescription,
          url: canonicalUrl,
          serviceType: cfg.serviceType,
          offers: content.pricingItems.map((item) => ({
            name: item.label,
            price: item.priceNumeric,
            priceCurrency: 'BDT',
            description: item.summary,
          })),
        }),
      ];
      if (content.faqs.length > 0) extraNodes.push(buildFaqPageSchema(content.faqs));

      const mainHtml = [
        `<h1>${escapeHtml(content.h1)}</h1>`,
        `<p>${escapeHtml(content.subtitle)}</p>`,
        `<section><h2>${escapeHtml(content.overviewHeading)}</h2>${content.overviewParagraphs
          .map((p) => `<p>${escapeHtml(p)}</p>`)
          .join('')}</section>`,
        `<section><h2>${escapeHtml(content.featuresHeading)}</h2>${content.features
          .map((f) => `<h3>${escapeHtml(f.title)}</h3><p>${escapeHtml(f.description)}</p>`)
          .join('')}</section>`,
        `<section><h2>${escapeHtml(content.pricingHeading)}</h2>${content.pricingItems
          .map(
            (p) =>
              `<h3>${escapeHtml(p.label)} — ${escapeHtml(p.price)} (${escapeHtml(p.period)})</h3><p>${escapeHtml(p.summary)}</p>`
          )
          .join('')}</section>`,
        content.faqs.length > 0
          ? `<section><h2>${escapeHtml(content.faqHeading)}</h2>${content.faqs
              .map((f) => `<h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p>`)
              .join('')}</section>`
          : '',
      ].join('');

      pages.push({
        basePath: cfg.slug,
        lang,
        outputPath: `${locPath.replace(/^\/+/, '').replace(/\/+$/, '')}/index.html`,
        canonicalUrl,
        title: content.seoTitle,
        description: content.seoDescription,
        ogType: 'website',
        lastmod: cfg.lastmod,
        jsonLd: buildPageJsonLdGraph(extraNodes, lang),
        bodyHtml: wrapSemanticShell(lang, mainHtml),
      });
    }
  }

  // 3. GoAMAAS Marketing Blog Index & Articles (EN + BN)
  for (const lang of langs) {
    const locPath = localizedPath('/blog', lang);
    const canonicalUrl = `${SITE_ORIGIN}${locPath}`;
    const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
    const title =
      lang === 'bn'
        ? 'GoAMAAS ব্লগ — ছোট ব্যবসার প্রবৃদ্ধির গাইড'
        : 'GoAMAAS Blog — Guides for Growing Small Businesses';
    const description =
      lang === 'bn'
        ? 'ব্যবসার ওয়েবসাইট চালু, COD ই-কমার্স অর্ডার পরিচালনা, ইনভেন্টরি ও AI চ্যাটবট অটোমেশনের ওপর বাস্তবসম্মত টিউটোরিয়াল পড়ুন।'
        : 'Practical tutorials on launching business websites, managing COD ecommerce orders, automating customer chat, and scaling small business operations.';
    const listHtml = GOAMAAS_BLOG_POSTS.map((post) => {
      const a = getLocalizedBlogPost(post, lang);
      return `<article><h2><a href="${escapeHtml(localizedPath(`/blog/${post.slug}`, lang))}">${escapeHtml(a.title)}</a></h2><p>${escapeHtml(a.excerpt)}</p></article>`;
    }).join('');
    pages.push({
      basePath: '/blog',
      lang,
      outputPath: `${locPath.replace(/^\/+/, '').replace(/\/+$/, '')}/index.html`,
      canonicalUrl,
      title,
      description,
      ogType: 'website',
      lastmod: SITE_LASTMOD_DEFAULT,
      jsonLd: buildPageJsonLdGraph(
        [
          buildBreadcrumbSchema([
            { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
            { name: lang === 'bn' ? 'ব্লগ' : 'Blog', url: canonicalUrl },
          ]),
        ],
        lang
      ),
      bodyHtml: wrapSemanticShell(lang, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p>${listHtml}`),
    });
  }

  for (const post of GOAMAAS_BLOG_POSTS) {
    for (const lang of langs) {
      const article = getLocalizedBlogPost(post, lang);
      const basePath = `/blog/${post.slug}`;
      const locPath = localizedPath(basePath, lang);
      const canonicalUrl = `${SITE_ORIGIN}${locPath}`;
      const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
      const blogUrl = `${SITE_ORIGIN}${localizedPath('/blog', lang)}`;
      const mainHtml = [
        `<article><h1>${escapeHtml(article.title)}</h1>`,
        `<p>${escapeHtml(article.excerpt)}</p>`,
        `<p>${escapeHtml(post.authorName)} · ${escapeHtml(post.datePublished)}</p>`,
        ...article.sections.map(
          (s) =>
            `<section><h2>${escapeHtml(s.heading)}</h2>${s.paragraphs
              .map((p) => `<p>${escapeHtml(p)}</p>`)
              .join('')}${
              s.bullets
                ? `<ul>${s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`
                : ''
            }</section>`
        ),
        article.relatedLinks.length > 0
          ? `<section><h2>${
              lang === 'bn' ? 'পরবর্তী ধাপ' : 'Next Steps on GoAMAAS'
            }</h2><ul>${article.relatedLinks
              .map((link) => {
                const href = /^https?:\/\//i.test(link.path)
                  ? link.path
                  : link.path.startsWith('/register')
                  ? link.path
                  : localizedPath(link.path, lang);
                return `<li><a href="${escapeHtml(href)}">${escapeHtml(link.label)}</a></li>`;
              })
              .join('')}</ul></section>`
          : '',
        `</article>`,
      ].join('');

      pages.push({
        basePath,
        lang,
        outputPath: `${locPath.replace(/^\/+/, '').replace(/\/+$/, '')}/index.html`,
        canonicalUrl,
        title: article.seoTitle,
        description: article.seoDescription,
        ogType: 'article',
        lastmod: post.dateModified,
        jsonLd: buildPageJsonLdGraph(
          [
            buildBreadcrumbSchema([
              { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
              { name: lang === 'bn' ? 'ব্লগ' : 'Blog', url: blogUrl },
              { name: article.title, url: canonicalUrl },
            ]),
            buildArticleSchema({
              url: canonicalUrl,
              headline: article.title,
              description: article.seoDescription,
              datePublished: post.datePublished,
              dateModified: post.dateModified,
              authorName: post.authorName,
              inLanguage: lang,
              keywords: post.keywords,
            }),
          ],
          lang
        ),
        bodyHtml: wrapSemanticShell(lang, mainHtml),
      });
    }
  }

  // 4. Legal & Trust Pages (EN + BN)
  for (const cfg of LEGAL_PAGES) {
    for (const lang of langs) {
      const content = getLocalizedLegal(cfg, lang);
      const locPath = localizedPath(cfg.slug, lang);
      const canonicalUrl = `${SITE_ORIGIN}${locPath}`;
      const homeUrl = `${SITE_ORIGIN}${localizedPath('/', lang)}`;
      const mainHtml = [
        `<article><p>${escapeHtml(content.eyebrow)}</p>`,
        `<h1>${escapeHtml(content.h1)}</h1><p>${escapeHtml(content.subtitle)}</p>`,
        `<aside role="note"><strong>${escapeHtml(content.reviewNoticeTitle)}</strong><p>${escapeHtml(content.reviewNoticeBody)}</p><ul>${content.reviewItems
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join('')}</ul></aside>`,
        ...content.sections.map(
          (s) =>
            `<section><h2>${escapeHtml(s.heading)}</h2>${s.paragraphs
              .map((p) => `<p>${escapeHtml(p)}</p>`)
              .join('')}${
              s.bullets
                ? `<ul>${s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`
                : ''
            }</section>`
        ),
        `</article>`,
      ].join('');

      pages.push({
        basePath: cfg.slug,
        lang,
        outputPath: `${locPath.replace(/^\/+/, '').replace(/\/+$/, '')}/index.html`,
        canonicalUrl,
        title: content.seoTitle,
        description: content.seoDescription,
        ogType: 'website',
        lastmod: cfg.lastmod,
        jsonLd: buildPageJsonLdGraph(
          [
            buildBreadcrumbSchema([
              { name: lang === 'bn' ? 'হোম' : 'Home', url: homeUrl },
              { name: content.h1, url: canonicalUrl },
            ]),
          ],
          lang
        ),
        bodyHtml: wrapSemanticShell(lang, mainHtml),
      });
    }
  }

  return pages;
}

function renderHtmlFromTemplate(template: string, page: PrerenderPageEntry): string {
  const hreflangTags = getHreflangLinks(page.basePath)
    .map(
      (item) =>
        `    <link rel="alternate" hreflang="${item.hreflang}" href="${escapeHtml(item.href)}" />`
    )
    .join('\n');

  let html = template;
  html = html.replace(/<html lang="[^"]*">/, `<html lang="${page.lang}">`);
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(page.title)}</title>`);
  html = html.replace(
    /<meta name="description" content="[^"]*"\s*\/>/,
    `<meta name="description" content="${escapeHtml(page.description)}" />`
  );
  html = html.replace(
    /<meta name="robots" content="[^"]*"\s*\/>/,
    `<meta name="robots" content="index, follow" />`
  );
  html = html.replace(
    /<link rel="canonical" href="[^"]*"\s*\/>/,
    `<link rel="canonical" href="${escapeHtml(page.canonicalUrl)}" />`
  );
  html = html.replace(
    /\s*<link rel="alternate" hreflang="[^"]*" href="[^"]*"\s*\/>\n?/g,
    '\n'
  );
  html = html.replace(
    /(<link rel="canonical"[^>]*\/>)/,
    `$1\n${hreflangTags}`
  );
  html = html.replace(
    /<meta property="og:type" content="[^"]*"\s*\/>/,
    `<meta property="og:type" content="${page.ogType}" />`
  );
  html = html.replace(
    /<meta property="og:title" content="[^"]*"\s*\/>/,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`
  );
  html = html.replace(
    /<meta property="og:description" content="[^"]*"\s*\/>/,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`
  );
  html = html.replace(
    /<meta property="og:url" content="[^"]*"\s*\/>/,
    `<meta property="og:url" content="${escapeHtml(page.canonicalUrl)}" />`
  );
  html = html.replace(
    /<meta property="og:locale" content="[^"]*"\s*\/>/,
    `<meta property="og:locale" content="${page.lang === 'bn' ? 'bn_BD' : 'en_BD'}" />`
  );
  html = html.replace(
    /<meta property="og:locale:alternate" content="[^"]*"\s*\/>/,
    `<meta property="og:locale:alternate" content="${page.lang === 'bn' ? 'en_BD' : 'bn_BD'}" />`
  );
  html = html.replace(
    /<meta property="og:image" content="[^"]*"\s*\/>/,
    `<meta property="og:image" content="${OG_IMAGE_URL}" />`
  );
  html = html.replace(
    /<meta property="og:image:width" content="[^"]*"\s*\/>/,
    `<meta property="og:image:width" content="${OG_IMAGE_WIDTH}" />`
  );
  html = html.replace(
    /<meta property="og:image:height" content="[^"]*"\s*\/>/,
    `<meta property="og:image:height" content="${OG_IMAGE_HEIGHT}" />`
  );
  const ogImageAlt = OG_IMAGE_ALT_BY_LANG[page.lang];
  html = html.replace(
    /<meta property="og:image:alt" content="[^"]*"\s*\/>/,
    `<meta property="og:image:alt" content="${escapeHtml(ogImageAlt)}" />`
  );
  html = html.replace(
    /<meta name="twitter:title" content="[^"]*"\s*\/>/,
    `<meta name="twitter:title" content="${escapeHtml(page.title)}" />`
  );
  html = html.replace(
    /<meta name="twitter:description" content="[^"]*"\s*\/>/,
    `<meta name="twitter:description" content="${escapeHtml(page.description)}" />`
  );
  html = html.replace(
    /<meta name="twitter:image" content="[^"]*"\s*\/>/,
    `<meta name="twitter:image" content="${OG_IMAGE_URL}" />`
  );
  html = html.replace(
    /<meta name="twitter:image:alt" content="[^"]*"\s*\/>/,
    `<meta name="twitter:image:alt" content="${escapeHtml(ogImageAlt)}" />`
  );

  const safeJsonLd = JSON.stringify(page.jsonLd, null, 2).replace(/<\//g, '<\\/');
  html = html.replace(
    /<script id="goamaas-jsonld" type="application\/ld\+json">[\s\S]*?<\/script>/,
    `<script id="goamaas-jsonld" type="application/ld+json">\n${safeJsonLd}\n    </script>`
  );

  html = html.replace(
    /<div id="root"><\/div>/,
    `<div id="root">${page.bodyHtml}</div>`
  );
  return html;
}

function renderNotFoundHtml(template: string): string {
  const title = 'Page Not Found (404) — GoAMAAS';
  const description = 'The requested page could not be found on GoAMAAS.';
  let html = template;
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
  html = html.replace(
    /<meta name="description" content="[^"]*"\s*\/>/,
    `<meta name="description" content="${description}" />`
  );
  html = html.replace(
    /<meta name="robots" content="[^"]*"\s*\/>/,
    '<meta name="robots" content="noindex, follow" />'
  );
  html = html.replace(/[ \t]*<link rel="canonical"[^>]*\/>\r?\n?/g, '');
  html = html.replace(/[ \t]*<link rel="alternate" hreflang="[^"]*"[^>]*\/>\r?\n?/g, '');
  html = html.replace(
    /<meta property="og:title" content="[^"]*"\s*\/>/,
    `<meta property="og:title" content="${title}" />`
  );
  html = html.replace(
    /<meta property="og:description" content="[^"]*"\s*\/>/,
    `<meta property="og:description" content="${description}" />`
  );
  html = html.replace(/[ \t]*<meta property="og:url"[^>]*\/>\r?\n?/g, '');
  html = html.replace(
    /<meta name="twitter:title" content="[^"]*"\s*\/>/,
    `<meta name="twitter:title" content="${title}" />`
  );
  html = html.replace(
    /<meta name="twitter:description" content="[^"]*"\s*\/>/,
    `<meta name="twitter:description" content="${description}" />`
  );
  html = html.replace(
    /<script id="goamaas-jsonld" type="application\/ld\+json">[\s\S]*?<\/script>/,
    ''
  );
  html = html.replace(
    /<div id="root"><\/div>/,
    `<div id="root">${wrapSemanticShell('en', '<h1>404 — Page Not Found</h1><p>The page you requested does not exist on GoAMAAS.</p>')}</div>`
  );
  return html;
}

function buildSitemapXml(pages: PrerenderPageEntry[]): string {
  const urls = pages.map((page) => {
    const alternates = getHreflangLinks(page.basePath)
      .map(
        (item) =>
          `    <xhtml:link rel="alternate" hreflang="${item.hreflang}" href="${escapeXml(item.href)}" />`
      )
      .join('\n');
    return [
      '  <url>',
      `    <loc>${escapeXml(page.canonicalUrl)}</loc>`,
      `    <lastmod>${escapeXml(page.lastmod)}</lastmod>`,
      alternates,
      '  </url>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

function scanDistForSensitiveFiles(dir: string): string[] {
  const offenders: string[] = [];
  const forbiddenExt = /\.(sql|csv|pem|key|p12|pfx|bak)$/i;
  const forbiddenName = /(^\.env|supabase_snippet|aistudio)/i;

  function walk(current: string) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      const rel = path.relative(DIST_DIR, fullPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'aistudio') {
          offenders.push(rel);
        }
        walk(fullPath);
      } else {
        if (forbiddenExt.test(entry.name) || forbiddenName.test(entry.name)) {
          offenders.push(rel);
        }
      }
    }
  }

  walk(dir);
  return offenders;
}

function main() {
  const indexHtmlPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    console.error('[prerender-seo] Missing dist/index.html. Run vite build first.');
    process.exit(1);
  }

  // 1. Security scan before finalizing
  const sensitiveFiles = scanDistForSensitiveFiles(DIST_DIR);
  if (sensitiveFiles.length > 0) {
    console.error(
      `[prerender-seo] SECURITY FAILURE: Forbidden internal files found in dist/: ${sensitiveFiles.join(', ')}`
    );
    process.exit(1);
  }

  // 2. Read pristine Vite-built SPA template
  const template = fs.readFileSync(indexHtmlPath, 'utf8');
  const pages = collectAllPages();

  // 3. Emit unique prerendered HTML per canonical EN + BN marketing route
  for (const page of pages) {
    const outPath = path.join(DIST_DIR, page.outputPath);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, renderHtmlFromTemplate(template, page), 'utf8');
  }

  // 4. Emit noindex 404.html
  fs.writeFileSync(path.join(DIST_DIR, '404.html'), renderNotFoundHtml(template), 'utf8');

  // 5. Generate sitemap.xml into dist/ and keep public/sitemap.xml synced
  const sitemapXml = buildSitemapXml(pages);
  fs.writeFileSync(path.join(DIST_DIR, 'sitemap.xml'), sitemapXml, 'utf8');
  fs.writeFileSync(PUBLIC_SITEMAP_PATH, sitemapXml, 'utf8');

  console.log(
    `[prerender-seo] OK: Prerendered ${pages.length} canonical EN/BN pages, generated 404.html & sitemap.xml, and verified 0 sensitive files in dist/.`
  );
}

main();
