import { COMPANY_INFO, OG_IMAGE_URL, SITE_ORIGIN, type SeoLanguage } from './seoConfig';

export type JsonLdNode = Record<string, unknown>;

export interface BreadcrumbItem {
  name: string;
  url: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface ServiceOfferInput {
  id: string;
  name: string;
  description: string;
  url: string;
  serviceType: string;
  offers?: Array<{
    name: string;
    price: string;
    priceCurrency?: string;
    description?: string;
    billingPeriod?: string;
  }>;
}

export interface ArticleSchemaInput {
  url: string;
  headline: string;
  description: string;
  datePublished: string;
  dateModified: string;
  authorName: string;
  imageUrl?: string;
  inLanguage: 'en' | 'bn';
  keywords?: string[];
}

export function buildOrganizationSchema(): JsonLdNode {
  const node: JsonLdNode = {
    '@type': 'Organization',
    '@id': `${SITE_ORIGIN}/#organization`,
    name: COMPANY_INFO.legalName,
    url: SITE_ORIGIN,
    logo: {
      '@type': 'ImageObject',
      url: COMPANY_INFO.logoUrl,
    },
    telephone: COMPANY_INFO.telephone,
    contactPoint: [
      {
        '@type': 'ContactPoint',
        telephone: COMPANY_INFO.telephone,
        contactType: 'customer support',
        areaServed: ['BD', 'Worldwide'],
        availableLanguage: ['English', 'Bengali'],
      },
    ],
    address: {
      '@type': 'PostalAddress',
      streetAddress: COMPANY_INFO.address.streetAddress,
      addressLocality: COMPANY_INFO.address.addressLocality,
      postalCode: COMPANY_INFO.address.postalCode,
      addressCountry: COMPANY_INFO.address.addressCountry,
    },
  };
  if (COMPANY_INFO.sameAs.length > 0) {
    node.sameAs = [...COMPANY_INFO.sameAs];
  }
  return node;
}

export function buildWebSiteSchema(): JsonLdNode {
  return {
    '@type': 'WebSite',
    '@id': `${SITE_ORIGIN}/#website`,
    url: SITE_ORIGIN,
    name: COMPANY_INFO.brandName,
    publisher: {
      '@id': `${SITE_ORIGIN}/#organization`,
    },
    inLanguage: ['en', 'bn'],
  };
}

const SOFTWARE_APP_COPY: Record<SeoLanguage, { description: string; featureList: string[] }> = {
  en: {
    description:
      '100% free Merchant Dashboard for products, inventory, orders, customer directory CRM, COD landing pages, and sales analytics, plus optional ৳600/month website hosting with a free .amaas.xyz subdomain by AMAAS Technologies.',
    featureList: [
      'Visual business website builder with free .amaas.xyz subdomain',
      'Free Merchant Dashboard for commerce operations (৳0/month)',
      'Product catalog, categories, and cost-of-goods (COGS) tracking',
      'Multi-channel order management, printable invoices, and CSV export',
      'Warehouse inventory management, low-stock alerts, and audit logs',
      'Customer directory CRM and storefront customer portal',
      'Cash-on-Delivery (COD) landing page builder',
      'Sales analytics and month-over-month revenue comparison',
      'Storefront blog publishing',
      'Payment and delivery settings (COD, bKash, Nagad, Rocket, SSLCommerz — merchant credentials required)',
      'Courier integration settings (Steadfast, Pathao, RedX — merchant credentials required)',
      'Industry-specific business workspaces',
      'AI business automation configuration',
      'Team settings and merchant support ticketing',
    ],
  },
  bn: {
    description:
      'AMAAS Technologies-এর ১০০% ফ্রি মার্চেন্ট ড্যাশবোর্ডে পণ্য, ইনভেন্টরি, অর্ডার, কাস্টমার ডিরেক্টরি CRM, COD ল্যান্ডিং পেজ ও সেলস অ্যানালিটিক্স পরিচালনা করুন; সাথে ঐচ্ছিক ৳৬০০/মাস ওয়েবসাইট হোস্টিং ও ফ্রি .amaas.xyz সাবডোমেইন।'.normalize(
        'NFC'
      ),
    featureList: [
      'ফ্রি .amaas.xyz সাবডোমেইনসহ ভিজ্যুয়াল ব্যবসার ওয়েবসাইট বিল্ডার',
      'কমার্স ও ব্যবসা পরিচালনার জন্য ফ্রি মার্চেন্ট ড্যাশবোর্ড (৳০/মাস)',
      'পণ্য ক্যাটালগ, ক্যাটাগরি এবং ক্রয়মূল্য (COGS) ট্র্যাকিং',
      'মাল্টি-চ্যানেল অর্ডার ম্যানেজমেন্ট, প্রিন্টেবল ইনভয়েস এবং CSV এক্সপোর্ট',
      'ওয়্যারহাউস ইনভেন্টরি ম্যানেজমেন্ট, লো-স্টক অ্যালার্ট এবং অডিট লগ',
      'কাস্টমার ডিরেক্টরি CRM এবং স্টোরফ্রন্ট কাস্টমার পোর্টাল',
      'ক্যাশ অন ডেলিভারি (COD) ল্যান্ডিং পেজ বিল্ডার',
      'সেলস অ্যানালিটিক্স এবং মাসিক আয়ের তুলনামূলক বিশ্লেষণ',
      'স্টোরফ্রন্ট ব্লগ প্রকাশের সুবিধা',
      'পেমেন্ট ও ডেলিভারি সেটিংস (COD, বিকাশ, নগদ, রকেট, SSLCommerz — মার্চেন্ট ক্রেডেনশিয়াল প্রয়োজন)',
      'কুরিয়ার ইন্টিগ্রেশন সেটিংস (Steadfast, Pathao, RedX — মার্চেন্ট ক্রেডেনশিয়াল প্রয়োজন)',
      'ব্যবসার ধরন অনুযায়ী আলাদা ওয়ার্কস্পেস',
      'AI বিজনেস অটোমেশন কনফিগারেশন',
      'টিম সেটিংস এবং মার্চেন্ট সাপোর্ট টিকেটিং',
    ].map((item) => item.normalize('NFC')),
  },
};

export function buildSoftwareApplicationSchema(lang: SeoLanguage = 'en'): JsonLdNode {
  const copy = SOFTWARE_APP_COPY[lang] || SOFTWARE_APP_COPY.en;
  return {
    '@type': 'SoftwareApplication',
    '@id': `${SITE_ORIGIN}/#software`,
    name: COMPANY_INFO.brandName,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    url: SITE_ORIGIN,
    image: OG_IMAGE_URL,
    inLanguage: lang,
    areaServed: ['BD', 'Worldwide'],
    description: copy.description,
    featureList: [...copy.featureList],
    provider: {
      '@id': `${SITE_ORIGIN}/#organization`,
    },
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'BDT',
      lowPrice: '0',
      highPrice: '25000',
      offerCount: '8',
    },
  };
}

export function buildBreadcrumbSchema(items: BreadcrumbItem[]): JsonLdNode {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function buildFaqPageSchema(items: FaqItem[]): JsonLdNode {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.a,
      },
    })),
  };
}

export function buildServiceOfferSchema(input: ServiceOfferInput): JsonLdNode {
  const node: JsonLdNode = {
    '@type': 'Service',
    '@id': `${input.url}#${input.id}`,
    name: input.name,
    description: input.description,
    url: input.url,
    serviceType: input.serviceType,
    provider: {
      '@id': `${SITE_ORIGIN}/#organization`,
    },
    areaServed: [
      { '@type': 'Country', name: 'Bangladesh' },
      { '@type': 'Place', name: 'International' },
    ],
  };

  if (input.offers && input.offers.length > 0) {
    node.offers = input.offers.map((offer) => ({
      '@type': 'Offer',
      name: offer.name,
      price: offer.price,
      priceCurrency: offer.priceCurrency || 'BDT',
      description: offer.description,
      url: input.url,
      availability: 'https://schema.org/InStock',
    }));
  }

  return node;
}

export function buildArticleSchema(input: ArticleSchemaInput): JsonLdNode {
  return {
    '@type': 'Article',
    '@id': `${input.url}#article`,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': input.url,
    },
    headline: input.headline,
    description: input.description,
    image: [input.imageUrl || OG_IMAGE_URL],
    datePublished: input.datePublished,
    dateModified: input.dateModified,
    inLanguage: input.inLanguage,
    author: {
      '@type': 'Organization',
      name: input.authorName,
      url: SITE_ORIGIN,
    },
    publisher: {
      '@id': `${SITE_ORIGIN}/#organization`,
    },
    ...(input.keywords && input.keywords.length > 0
      ? { keywords: input.keywords.join(', ') }
      : {}),
  };
}

export function buildPageJsonLdGraph(
  extraNodes: JsonLdNode[] = [],
  lang: SeoLanguage = 'en'
): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      buildOrganizationSchema(),
      buildWebSiteSchema(),
      buildSoftwareApplicationSchema(lang),
      ...extraNodes,
    ],
  };
}
