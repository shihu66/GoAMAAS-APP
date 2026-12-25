import { COMPANY_INFO, OG_IMAGE_URL, SITE_ORIGIN } from './seoConfig';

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

export function buildSoftwareApplicationSchema(): JsonLdNode {
  return {
    '@type': 'SoftwareApplication',
    '@id': `${SITE_ORIGIN}/#software`,
    name: COMPANY_INFO.brandName,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    url: SITE_ORIGIN,
    image: OG_IMAGE_URL,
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

export function buildPageJsonLdGraph(extraNodes: JsonLdNode[] = []): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      buildOrganizationSchema(),
      buildWebSiteSchema(),
      buildSoftwareApplicationSchema(),
      ...extraNodes,
    ],
  };
}
