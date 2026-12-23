import type { SeoLanguage } from './seoConfig';

export interface BlogSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface LocalizedBlogArticle {
  title: string;
  seoTitle: string;
  seoDescription: string;
  excerpt: string;
  readingTime: string;
  category: string;
  sections: BlogSection[];
  relatedLinks: Array<{ label: string; path: string }>;
}

export interface GoamaasBlogPost {
  slug: string;
  datePublished: string;
  dateModified: string;
  authorName: string;
  keywords: string[];
  en: LocalizedBlogArticle;
  bn: LocalizedBlogArticle;
}

/**
 * Public GoAMAAS editorial marketing blog (distinct from merchant storefront blogs at /s/:subdomain/blog).
 * Attributed strictly to "AMAAS Technologies Team" — zero fabricated individual authors or case studies.
 */
export const GOAMAAS_BLOG_POSTS: readonly GoamaasBlogPost[] = [
  {
    slug: 'launch-business-website-bangladesh-low-cost',
    datePublished: '2026-12-10',
    dateModified: '2026-12-23',
    authorName: 'AMAAS Technologies Team',
    keywords: [
      'business website Bangladesh',
      'website builder 600 taka',
      'small business website',
      'GoAMAAS website builder',
    ],
    en: {
      title: 'How to Launch a Small Business Website in Bangladesh Without High Upfront Cost',
      seoTitle: 'Launch a Business Website in BD Without High Cost — GoAMAAS',
      seoDescription:
        'A practical step-by-step guide to launching a mobile-ready business website in Bangladesh using a visual builder, free subdomain, and low monthly hosting.',
      excerpt:
        'Compare upfront custom development against flat ৳600/month website hosting and learn what essentials you actually need on day one.',
      readingTime: '5 min read',
      category: 'Website Guides',
      sections: [
        {
          heading: 'Why Many Small Businesses Delay Launching a Website',
          paragraphs: [
            'Most growing businesses in Bangladesh rely on Facebook pages and chat threads because traditional web agencies often require substantial upfront development fees, separate hosting renewals, and ongoing maintenance costs.',
            'Starting with a flat-fee visual website builder lets you validate demand, display a clean product catalog, and receive structured orders immediately — without waiting weeks or locking up capital.',
          ],
        },
        {
          heading: 'Checklist Before Publishing Your First Storefront',
          paragraphs: [
            'Keep day-one scope focused on what helps buyers trust your business and place an order quickly:',
          ],
          bullets: [
            'Clear business name, logo, and one-sentence value proposition above the fold.',
            'Mobile-friendly product photos with accurate prices and visibility controls.',
            'Direct WhatsApp contact link, phone number, and clear Cash-on-Delivery or payment instructions.',
            'A simple, memorable domain — start free on businessname.amaas.xyz and connect a custom domain when ready.',
          ],
        },
        {
          heading: 'When to Stay on a Builder vs. Upgrade to Custom Development',
          paragraphs: [
            'The GoAMAAS Website plan (৳600 per 30 days) covers self-service visual editing, cloud hosting, SSL support, and up to 10 pages/sections. If you later require bespoke architecture, custom CMS workflows, or up to 15 custom-engineered pages, one-time packages from AMAAS Technologies start at ৳8,000.',
          ],
        },
      ],
      relatedLinks: [
        { label: 'Explore GoAMAAS Website Builder', path: '/website-builder' },
        { label: 'Create Your Website Now', path: '/create-website' },
        { label: 'Compare All Pricing Plans', path: '/pricing' },
      ],
    },
    bn: {
      title: 'কম খরচে বাংলাদেশে ব্যবসার ওয়েবসাইট চালু করার সহজ গাইড',
      seoTitle: 'কম খরচে ব্যবসার ওয়েবসাইট চালু করার গাইড — GoAMAAS',
      seoDescription:
        'ভিজ্যুয়াল বিল্ডার, ফ্রি সাবডোমেইন ও স্বল্প মাসিক হোস্টিংয়ে কীভাবে বড় খরচ ছাড়াই বাংলাদেশে ব্যবসার ওয়েবসাইট চালু করবেন তা জানুন।',
      excerpt:
        'এককালীন কাস্টম ডেভেলপমেন্ট ও ৳৬০০/মাস ওয়েবসাইট প্ল্যানের তুলনা এবং শুরুতেই যে বিষয়গুলো প্রস্তুত রাখা জরুরি।',
      readingTime: '৫ মিনিট পাঠ',
      category: 'ওয়েবসাইট গাইড',
      sections: [
        {
          heading: 'অনেক ছোট ব্যবসা কেন ওয়েবসাইট শুরু করতে দেরি করে',
          paragraphs: [
            'বড় আপফ্রন্ট ডেভেলপমেন্ট ফি, আলাদা হোস্টিং রিনিউয়াল ও মেইনটেন্যান্স ঝামেলার কারণে অনেক উদ্যোক্তা শুধু ফেসবুক পেজের ওপর নির্ভর করেন।',
            'মাসিক স্বল্পমূল্যের ভিজ্যুয়াল বিল্ডার ব্যবহার করে সহজেই ক্যাটালগ সাজিয়ে প্রথম দিন থেকেই প্রফেশনাল উপস্থিতি তৈরি করা যায়।',
          ],
        },
        {
          heading: 'পাবলিশ করার আগে জরুরি চেকলিস্ট',
          paragraphs: ['ক্রেতাদের আস্থা ও দ্রুত অর্ডারের জন্য এই ৪টি বিষয় নিশ্চিত করুন:'],
          bullets: [
            'পরিষ্কার ব্যবসার নাম, লোগো ও সংক্ষিপ্ত পরিচিতি।',
            'মোবাইল-ফ্রেন্ডলি পণ্যের ছবি ও সঠিক মূল্য।',
            'হোয়াটসঅ্যাপ লিংক, ফোন নম্বর এবং COD বা পেমেন্ট নির্দেশনা।',
            'সহজ সাবডোমেইন (যেমন businessname.amaas.xyz) — পরে চাইলে কাস্টম ডোমেইন যুক্ত করতে পারবেন।',
          ],
        },
      ],
      relatedLinks: [
        { label: 'GoAMAAS ওয়েবসাইট বিল্ডার দেখুন', path: '/website-builder' },
        { label: 'ওয়েবসাইট তৈরি শুরু করুন', path: '/create-website' },
        { label: 'প্রাইসিং তুলনা করুন', path: '/pricing' },
      ],
    },
  },
  {
    slug: 'cod-landing-page-vs-full-ecommerce-store',
    datePublished: '2026-12-14',
    dateModified: '2026-12-23',
    authorName: 'AMAAS Technologies Team',
    keywords: [
      'COD landing page Bangladesh',
      'ecommerce store vs landing page',
      'direct COD checkout',
      'social commerce conversion',
    ],
    en: {
      title: 'COD Landing Pages vs. Full Ecommerce Stores: Which Should You Use?',
      seoTitle: 'COD Landing Page vs Ecommerce Store — GoAMAAS Guide',
      seoDescription:
        'Learn when to send buyers to a focused Cash-on-Delivery landing page and when a full multi-category ecommerce storefront performs better.',
      excerpt:
        'Both tools play distinct roles in social commerce. Here is how small sellers combine them inside GoAMAAS without paying twice.',
      readingTime: '4 min read',
      category: 'Ecommerce Strategy',
      sections: [
        {
          heading: 'When a Direct COD Landing Page Works Best',
          paragraphs: [
            'Single-product campaigns from Facebook, Instagram, or WhatsApp perform best when visitors do not have to search through categories or manage a multi-step cart. A focused landing page puts benefits, price, and the Cash-on-Delivery order form in one straight path.',
            'Inside GoAMAAS, the Landing Page Visual Builder with direct COD checkout is permanently included in the free ৳0 Merchant Dashboard.',
          ],
        },
        {
          heading: 'When You Need a Full Online Storefront',
          paragraphs: [
            'Brands with diverse product catalogs, repeat shoppers, and category browsing need a permanent storefront URL on a clean subdomain or custom domain. Storefronts also allow customers to explore related items and read merchant blog updates.',
          ],
        },
        {
          heading: 'Using Both Together in One Order Queue',
          paragraphs: [
            'Because GoAMAAS connects landing pages and storefronts to the same free Orders, Inventory, and Customer Directory dashboard, sellers can run fast single-item ad campaigns while steadily building a searchable brand website.',
          ],
        },
      ],
      relatedLinks: [
        { label: 'Explore COD Landing Page Builder', path: '/landing-page-builder' },
        { label: 'Explore Ecommerce Website Builder', path: '/ecommerce-website-builder' },
      ],
    },
    bn: {
      title: 'COD ল্যান্ডিং পেজ নাকি পূর্ণাঙ্গ ই-কমার্স স্টোর — কোনটি ব্যবহার করবেন?',
      seoTitle: 'COD ল্যান্ডিং পেজ বনাম ই-কমার্স স্টোর — GoAMAAS',
      seoDescription:
        'কখন একক পণ্যের ক্যাশ অন ডেলিভারি ল্যান্ডিং পেজ এবং কখন পূর্ণাঙ্গ অনলাইন স্টোরফ্রন্ট বেশি কার্যকর তা সহজভাবে জানুন।',
      excerpt:
        'সোশ্যাল কমার্সে দ্রুত অর্ডার ও ব্র্যান্ড বিল্ডিং—উভয় প্রয়োজনেই দুটি টুল কীভাবে একসাথে কাজ করে।',
      readingTime: '৪ মিনিট পাঠ',
      category: 'ই-কমার্স কৌশল',
      sections: [
        {
          heading: 'কখন COD ল্যান্ডিং পেজ বেশি কার্যকর',
          paragraphs: [
            'ফেসবুক বা ইনস্টাগ্রামে একটি নির্দিষ্ট পণ্যের বিজ্ঞাপন চালানোর সময় ডাইরেক্ট ক্যাশ অন ডেলিভারি ল্যান্ডিং পেজ ক্রেতাদের দ্রুত অর্ডার করতে সাহায্য করে। GoAMAAS ড্যাশবোর্ডে এটি আজীবন ফ্রি।',
          ],
        },
        {
          heading: 'কখন পূর্ণাঙ্গ ই-কমার্স ওয়েবসাইট প্রয়োজন',
          paragraphs: [
            'একাধিক ক্যাটাগরি, নিয়মিত ক্রেতা ও ব্র্যান্ডের স্থায়ী ঠিকানা তৈরির জন্য একটি পূর্ণাঙ্গ স্টোরফ্রন্ট অপরিহার্য।',
          ],
        },
      ],
      relatedLinks: [
        { label: 'COD ল্যান্ডিং পেজ বিল্ডার', path: '/landing-page-builder' },
        { label: 'ই-কমার্স ওয়েবসাইট বিল্ডার', path: '/ecommerce-website-builder' },
      ],
    },
  },
  {
    slug: 'organize-orders-inventory-small-business',
    datePublished: '2026-12-18',
    dateModified: '2026-12-23',
    authorName: 'AMAAS Technologies Team',
    keywords: [
      'inventory management Bangladesh',
      'free order management software',
      'Steadfast Pathao RedX workflow',
      'small business operations',
    ],
    en: {
      title: 'Replacing Spreadsheets: How to Organize Multi-Channel Orders & Inventory',
      seoTitle: 'Organize Orders & Inventory Free — GoAMAAS Guide',
      seoDescription:
        'Move past manual spreadsheets with unified order queues, low-stock alerts, printable invoices, CSV exports, and customer history tracking.',
      excerpt:
        'A simple daily workflow to prevent overselling, speed up parcel packing, and keep clean customer records without extra monthly software fees.',
      readingTime: '4 min read',
      category: 'Operations',
      sections: [
        {
          heading: 'The Hidden Cost of Manual Order Tracking',
          paragraphs: [
            'When orders sit across Messenger chats, notebooks, and separate Excel sheets, small errors compound fast: duplicate shipments, forgotten follow-ups, oversold sizes, and slow end-of-month profit checks.',
          ],
        },
        {
          heading: 'A Clean 4-Step Daily Fulfillment Workflow',
          paragraphs: ['Standardize daily operations inside a single workspace:'],
          bullets: [
            'Log every website, landing page, and manual order inside the central Orders queue.',
            'Review low-stock alerts before running paid promotions on bestselling items.',
            'Print clean invoices for packing and prepare courier handoffs (Steadfast, Pathao, or RedX settings with your merchant credentials).',
            'Export CSV summaries weekly for bookkeeping and review repeat/VIP buyers in the Customer Directory.',
          ],
        },
      ],
      relatedLinks: [
        { label: 'Explore Free Business Management Dashboard', path: '/business-management-platform' },
        { label: 'Register Free Account', path: '/register' },
      ],
    },
    bn: {
      title: 'এক্সেল শিটের বদলে সহজে অর্ডার ও স্টক ম্যানেজমেন্টের কার্যকর নিয়ম',
      seoTitle: 'ফ্রি অর্ডার ও স্টক ম্যানেজমেন্ট গাইড — GoAMAAS',
      seoDescription:
        'লো-স্টক অ্যালার্ট, প্রিন্টেবল ইনভয়েস, CSV এক্সপোর্ট ও কাস্টমার হিস্ট্রি দিয়ে কীভাবে দৈনন্দিন অর্ডার সহজ করবেন।',
      excerpt:
        'ওভারসেলিং কমাতে ও পার্সেল প্যাকিং দ্রুত করতে বিনামূল্যে গোছানো অপারেশনাল ওয়ার্কফ্লো।',
      readingTime: '৪ মিনিট পাঠ',
      category: 'অপারেশনস',
      sections: [
        {
          heading: 'ম্যানুয়াল অর্ডার হিসাবের ঝুঁকি',
          paragraphs: [
            'মেসেজ, খাতা ও এক্সেল শিটে ছড়িয়ে থাকা অর্ডারে ডুপ্লিকেট শিপমেন্ট, ভুল স্টক ও লাভ-ক্ষতির হিসাবে সমস্যা দেখা দেয়।',
          ],
        },
        {
          heading: 'দৈনন্দিন ৪টি সহজ ধাপ',
          paragraphs: ['সব কাজ এক ড্যাশবোর্ডে রাখলে সময় ও ভুল দুটোই কমে:'],
          bullets: [
            'ওয়েবসাইট, ল্যান্ডিং পেজ ও ম্যানুয়াল অর্ডার এক অর্ডার কিউতে রাখুন।',
            'অ্যাড চালানোর আগে লো-স্টক অ্যালার্ট যাচাই করুন।',
            'প্যাকিংয়ের জন্য প্রিন্টেবল ইনভয়েস তৈরি করুন ও কুরিয়ার সেটিংস ব্যবহার করুন।',
            'সপ্তাহ শেষে CSV এক্সপোর্ট করে হিসাব মিলিয়ে নিন।',
          ],
        },
      ],
      relatedLinks: [
        { label: 'ফ্রি বিজনেস ম্যানেজমেন্ট প্ল্যাটফর্ম', path: '/business-management-platform' },
        { label: 'ফ্রি অ্যাকাউন্ট তৈরি করুন', path: '/register' },
      ],
    },
  },
  {
    slug: 'ai-chatbot-guide-messenger-whatsapp-smes',
    datePublished: '2026-12-21',
    dateModified: '2026-12-23',
    authorName: 'AMAAS Technologies Team',
    keywords: [
      'AI chatbot Messenger WhatsApp Bangladesh',
      'business automation SMEs',
      'lead capture automation',
      'GoAMAAS AI automation',
    ],
    en: {
      title: 'Planning Your First AI Chatbot for Facebook Messenger or WhatsApp',
      seoTitle: 'AI Chatbot Guide for Messenger & WhatsApp — GoAMAAS',
      seoDescription:
        'Prepare business FAQs, lead-capture prompts, and transparent budget expectations before launching a Messenger or WhatsApp AI chatbot.',
      excerpt:
        'What to automate first, what third-party fees to plan for, and how managed GoAMAAS automation packages are structured.',
      readingTime: '5 min read',
      category: 'AI Automation',
      sections: [
        {
          heading: 'Start With Repetitive Questions, Not Complex Edge Cases',
          paragraphs: [
            'The highest-value use cases for small-business chatbots are answering everyday FAQs (pricing, delivery areas, store hours, COD policies), capturing contact details, and routing interested leads cleanly.',
          ],
        },
        {
          heading: 'Budget Transparently for Third-Party Provider Costs',
          paragraphs: [
            'When evaluating any AI chatbot service, separate platform setup/management fees from external provider costs. Official Meta WhatsApp Business API conversation fees, external SMS units, and AI model consumption quotas are billed directly by their respective providers.',
          ],
        },
        {
          heading: 'Choosing the Right GoAMAAS Automation Tier',
          paragraphs: [
            'Startups testing workflows often begin with Basic Automation (৳999/month + ৳1,000 setup). Teams ready for a 24/7 conversational assistant choose AI Chatbot (৳3,999/month, one channel: Messenger OR WhatsApp) or Business Automation Pro (৳7,999/month with up to 5 workflows).',
          ],
        },
      ],
      relatedLinks: [
        { label: 'Explore AI Automation Packages', path: '/ai-automation' },
        { label: 'Contact Our Team', path: '/contact' },
      ],
    },
    bn: {
      title: 'ফেসবুক মেসেঞ্জার বা হোয়াটসঅ্যাপের জন্য AI চ্যাটবট চালুর প্রস্তুতি',
      seoTitle: 'মেসেঞ্জার ও হোয়াটসঅ্যাপ AI চ্যাটবট গাইড — GoAMAAS',
      seoDescription:
        'AI চ্যাটবট চালুর আগে কীভাবে FAQ তৈরি করবেন, বাজেট সাজাবেন ও সঠিক অটোমেশন প্যাকেজ নির্বাচন করবেন তা জানুন।',
      excerpt:
        'কোন প্রশ্নগুলো আগে অটোমেট করবেন এবং কোন থার্ড-পার্টি চার্জ আলাদাভাবে হিসাব করা উচিত।',
      readingTime: '৫ মিনিট পাঠ',
      category: 'AI অটোমেশন',
      sections: [
        {
          heading: 'সাধারণ প্রশ্নোত্তর দিয়ে শুরু করুন',
          paragraphs: [
            'দাম, ডেলিভারি এলাকা, স্টোর সময়, COD নিয়ম এবং লিড সংগ্রহের মতো পুনরাবৃত্ত কাজগুলো আগে অটোমেট করলে সবচেয়ে দ্রুত ফল পাওয়া যায়।',
          ],
        },
        {
          heading: 'থার্ড-পার্টি খরচ আলাদাভাবে বুঝে নিন',
          paragraphs: [
            'Meta WhatsApp Business API ফি, SMS ইউনিট এবং বাহ্যিক AI মডেল ব্যবহারের খরচ সংশ্লিষ্ট প্রোভাইডার সরাসরি বিল করে।',
          ],
        },
      ],
      relatedLinks: [
        { label: 'AI অটোমেশন প্যাকেজ দেখুন', path: '/ai-automation' },
        { label: 'যোগাযোগ করুন', path: '/contact' },
      ],
    },
  },
];

export function getBlogPostBySlug(slug: string): GoamaasBlogPost | undefined {
  return GOAMAAS_BLOG_POSTS.find((p) => p.slug === slug);
}

export function getLocalizedBlogPost(
  post: GoamaasBlogPost,
  lang: SeoLanguage
): LocalizedBlogArticle {
  return lang === 'bn' ? post.bn : post.en;
}
