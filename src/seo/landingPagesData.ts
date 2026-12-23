import type { SeoLanguage } from './seoConfig';
import type { FaqItem } from './schemaBuilders';

export interface LandingFeatureCard {
  title: string;
  description: string;
}

export interface LandingPricingSnapshot {
  label: string;
  price: string;
  priceNumeric: string;
  period: string;
  summary: string;
}

export interface LandingInternalLink {
  label: string;
  path: string;
  description: string;
}

export interface LocalizedLandingContent {
  seoTitle: string;
  seoDescription: string;
  eyebrow: string;
  h1: string;
  subtitle: string;
  primaryCtaLabel: string;
  primaryCtaPath: string;
  secondaryCtaLabel: string;
  secondaryCtaPath: string;
  overviewHeading: string;
  overviewParagraphs: string[];
  featuresHeading: string;
  features: LandingFeatureCard[];
  pricingHeading: string;
  pricingNote: string;
  pricingItems: LandingPricingSnapshot[];
  faqHeading: string;
  faqs: FaqItem[];
  relatedHeading: string;
  relatedLinks: LandingInternalLink[];
}

export interface SaasLandingPageConfig {
  slug:
    | '/website-builder'
    | '/ecommerce-website-builder'
    | '/ai-automation'
    | '/business-management-platform'
    | '/landing-page-builder'
    | '/custom-website-development';
  id: string;
  serviceType: string;
  lastmod: string;
  en: LocalizedLandingContent;
  bn: LocalizedLandingContent;
}

export const SAAS_LANDING_PAGES: readonly SaasLandingPageConfig[] = [
  {
    slug: '/website-builder',
    id: 'website-builder',
    serviceType: 'Visual Website Builder SaaS',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'Visual Website Builder for Small Business — GoAMAAS',
      seoDescription:
        'Create a fast, responsive business website with zero coding. Includes free cloud hosting, custom colors, WhatsApp ordering, and a free subdomain.',
      eyebrow: 'GoAMAAS Website Builder',
      h1: 'Build Your Business Website Without Technical Complexity',
      subtitle:
        'Launch a mobile-ready website with a guided visual builder, free GoAMAAS cloud hosting, and a free businessname.amaas.xyz subdomain — for ৳600 per 30 days.',
      primaryCtaLabel: 'Start Building Your Website',
      primaryCtaPath: '/create-website',
      secondaryCtaLabel: 'Compare All Plans',
      secondaryCtaPath: '/pricing',
      overviewHeading: 'Everything Small Businesses Need to Go Live Fast',
      overviewParagraphs: [
        'GoAMAAS replaces complex hosting setups and upfront agency fees with one all-inclusive ৳600/month website plan. Configure your brand logo, hero banner, product catalog, theme colors, typography, and contact links in a visual preview that updates across desktop and mobile.',
        'Whether you run a fashion boutique, electronics shop, restaurant, clinic, salon, or agency, your site publishes with SSL/HTTPS support on GoAMAAS cloud infrastructure. Save drafts safely and publish updates whenever your business changes.',
      ],
      featuresHeading: 'Included in the GoAMAAS Website Builder',
      features: [
        {
          title: 'Guided Visual Customization',
          description:
            'Edit logo, hero banners, brand colors, typography presets, page sections, and custom footer links with instant desktop and mobile previews.',
        },
        {
          title: 'Free .amaas.xyz Subdomain & Hosting',
          description:
            'Launch immediately on businessname.amaas.xyz with GoAMAAS cloud hosting included. Connect your own custom domain anytime (registrar fee billed separately).',
        },
        {
          title: 'Built-In Product & Blog Sections',
          description:
            'Publish products with image uploads and visibility controls, plus optional storefront blog articles managed directly from your Merchant Dashboard.',
        },
        {
          title: 'WhatsApp Ordering & Contact Links',
          description:
            'Help customers reach your business quickly with built-in WhatsApp ordering buttons, inquiry forms, and social media profile links.',
        },
        {
          title: 'Draft & Publish Workflow',
          description:
            'Keep changes private using Save Draft while preparing seasonal campaigns, then push updates live in one click.',
        },
        {
          title: 'Manual bKash, Nagad & Bank Renewal',
          description:
            'Straightforward 30-day billing cycle in BDT with verified manual payment approval and a 7-day grace period that preserves your website configuration.',
        },
      ],
      pricingHeading: 'One Transparent Website Plan',
      pricingNote:
        'Single all-inclusive plan with zero hidden website-builder tiers. Optional custom domain registration is paid separately to your registrar.',
      pricingItems: [
        {
          label: 'GoAMAAS Website',
          price: '৳600',
          priceNumeric: '600',
          period: 'per 30 days',
          summary:
            'Up to 10 pages/sections, 1 GB media storage, 25 GB monthly bandwidth, free cloud hosting, and free businessname.amaas.xyz subdomain.',
        },
        {
          label: 'Merchant Dashboard',
          price: '৳0',
          priceNumeric: '0',
          period: 'forever',
          summary:
            'Product management, orders, warehouse inventory, customer directory, analytics, and COD landing pages are permanently free for every registered merchant.',
        },
      ],
      faqHeading: 'Website Builder FAQs',
      faqs: [
        {
          q: 'Do I need coding knowledge to use the GoAMAAS Website Builder?',
          a: 'No. The visual builder walks you through business details, brand assets, theme colors, and products with live desktop and mobile previews.',
        },
        {
          q: 'Is hosting included in the ৳600 per 30 days subscription?',
          a: 'Yes. Free cloud hosting on GoAMAAS infrastructure, SSL/HTTPS on supported domains, and a free businessname.amaas.xyz subdomain are included.',
        },
        {
          q: 'Can I connect my own custom domain?',
          a: 'Yes. Custom domain connection is supported. Domain registration and annual renewal fees are paid separately to your domain registrar.',
        },
        {
          q: 'What happens when a 30-day subscription expires?',
          a: 'Your website enters a 7-day grace period before going offline. Your website configuration and business data remain preserved.',
        },
      ],
      relatedHeading: 'Explore Related Capabilities',
      relatedLinks: [
        {
          label: 'Ecommerce Website Builder',
          path: '/ecommerce-website-builder',
          description: 'Manage catalogs, COD checkout, bKash/Nagad settings, and courier workflows.',
        },
        {
          label: 'Free Business Management Platform',
          path: '/business-management-platform',
          description: 'Run orders, stock, invoices, and customer records at ৳0/month.',
        },
        {
          label: 'Custom Website Development',
          path: '/custom-website-development',
          description: 'Hire AMAAS Technologies for bespoke one-time web engineering projects.',
        },
      ],
    },
    bn: {
      seoTitle: 'ছোট ব্যবসার ভিজ্যুয়াল ওয়েবসাইট বিল্ডার — GoAMAAS',
      seoDescription:
        'কোডিং ছাড়াই দ্রুত ও মোবাইল-রেডি ব্যবসার ওয়েবসাইট তৈরি করুন। ফ্রি ক্লাউড হোস্টিং, কাস্টম থিম, হোয়াটসঅ্যাপ অর্ডার ও ফ্রি সাবডোমেইনসহ।',
      eyebrow: 'GoAMAAS ওয়েবসাইট বিল্ডার',
      h1: 'টেকনিক্যাল ঝামেলা ছাড়াই তৈরি করুন আপনার ব্যবসার ওয়েবসাইট',
      subtitle:
        'মাসে ৳৬০০ টাকায় ভিজ্যুয়াল বিল্ডার, ফ্রি GoAMAAS ক্লাউড হোস্টিং ও ফ্রি businessname.amaas.xyz সাবডোমেইনসহ মোবাইল-রেডি ওয়েবসাইট চালু করুন।',
      primaryCtaLabel: 'ওয়েবসাইট তৈরি শুরু করুন',
      primaryCtaPath: '/create-website',
      secondaryCtaLabel: 'সব প্ল্যান দেখুন',
      secondaryCtaPath: '/pricing',
      overviewHeading: 'দ্রুত অনলাইনে আসার জন্য যা যা প্রয়োজন',
      overviewParagraphs: [
        'জটিল হোস্টিং সেটআপ এবং বড় ডেভেলপমেন্ট খরচের পরিবর্তে GoAMAAS নিয়ে এসেছে একটি সহজ ৳৬০০/৩০ দিনের ওয়েবসাইট প্ল্যান। লোগো, হিরো ব্যানার, পণ্য, রঙ ও ফন্ট পরিবর্তন করে ডেস্কটপ ও মোবাইলে সাথে সাথেই প্রিভিউ দেখুন।',
        'ফ্যাশন বুটিক, ইলেকট্রনিক্স শপ, রেস্টুরেন্ট, ক্লিনিক, স্যালন বা এজেন্সি—যেকোনো ব্যবসার জন্য SSL/HTTPS সমর্থিত ক্লাউড হোস্টিংসহ দ্রুত পাবলিশ করুন।',
      ],
      featuresHeading: 'GoAMAAS ওয়েবসাইট বিল্ডারে যা থাকছে',
      features: [
        {
          title: 'সহজ ভিজ্যুয়াল কাস্টমাইজেশন',
          description: 'লোগো, ব্যানার, ব্র্যান্ড কালার, ফন্ট ও ফুটার লিংক পরিবর্তন করুন এবং সাথে সাথে ডেস্কটপ ও মোবাইল প্রিভিউ দেখুন।',
        },
        {
          title: 'ফ্রি .amaas.xyz সাবডোমেইন ও হোস্টিং',
          description: 'কোনো অতিরিক্ত হোস্টিং চার্জ ছাড়াই businessname.amaas.xyz-এ শুরু করুন। চাইলে আলাদাভাবে কাস্টম ডোমেইন যুক্ত করতে পারবেন।',
        },
        {
          title: 'পণ্য ক্যাটালগ ও ব্লগ সেকশন',
          description: 'ড্যাশবোর্ড থেকেই ছবি ও ভিজিবিলিটি কন্ট্রোলসহ পণ্য এবং স্টোরফ্রন্ট ব্লগ পোস্ট প্রকাশ করুন।',
        },
        {
          title: 'হোয়াটসঅ্যাপ অর্ডার ও যোগাযোগ',
          description: 'গ্রাহকদের দ্রুত অর্ডার ও প্রশ্নের জন্য বিল্ট-ইন হোয়াটসঅ্যাপ বাটন, কন্টাক্ট ফর্ম ও সোশ্যাল লিংক যুক্ত করুন।',
        },
        {
          title: 'সেভ ড্রাফট ও পাবলিশ কন্ট্রোল',
          description: 'ক্যাম্পেইনের পরিবর্তনগুলো ড্রাফট হিসেবে সংরক্ষণ করুন এবং প্রস্তুত হলে এক ক্লিকে লাইভ করুন।',
        },
        {
          title: 'বিকাশ, নগদ ও ব্যাংক রিনিউয়াল',
          description: 'প্রতি ৩০ দিনে বাংলাদেশি টাকায় ভেরিফায়েড ম্যানুয়াল পেমেন্ট এবং ৭ দিনের গ্রেস পিরিয়ডসহ নিরাপদ ডেটা সংরক্ষণ।',
        },
      ],
      pricingHeading: 'একটি স্বচ্ছ ওয়েবসাইট প্ল্যান',
      pricingNote: 'কোনো লুকানো বিল্ডার টিয়ার নেই। কাস্টম ডোমেইন রেজিস্ট্রেশন ফি আলাদাভাবে ডোমেইন রেজিস্ট্রারকে পরিশোধ করতে হয়।',
      pricingItems: [
        {
          label: 'GoAMAAS Website',
          price: '৳৬০০',
          priceNumeric: '600',
          period: 'প্রতি ৩০ দিন',
          summary: 'সর্বোচ্চ ১০টি পেজ/সেকশন, ১ জিবি স্টোরেজ, ২৫ জিবি ব্যান্ডউইথ, ফ্রি হোস্টিং ও ফ্রি .amaas.xyz সাবডোমেইন।',
        },
        {
          label: 'মার্চেন্ট ড্যাশবোর্ড',
          price: '৳০',
          priceNumeric: '0',
          period: 'আজীবন ফ্রি',
          summary: 'পণ্য, অর্ডার, স্টক, কাস্টমার ডিরেক্টরি, অ্যানালিটিক্স ও ল্যান্ডিং পেজ বিল্ডার সম্পূর্ণ বিনামূল্যে।',
        },
      ],
      faqHeading: 'ওয়েবসাইট বিল্ডার সম্পর্কিত প্রশ্ন',
      faqs: [
        {
          q: 'GoAMAAS ওয়েবসাইট বিল্ডার ব্যবহার করতে কি কোডিং জানা লাগবে?',
          a: 'না। ধাপে ধাপে ব্যবসার তথ্য, লোগো, থিম ও পণ্য দিয়ে লাইভ প্রিভিউ দেখে ওয়েবসাইট তৈরি করা যায়।',
        },
        {
          q: '৳৬০০/৩০ দিনের সাবস্ক্রিপশনে কি হোস্টিং অন্তর্ভুক্ত?',
          a: 'হ্যাঁ। GoAMAAS ক্লাউড হোস্টিং ও ফ্রি businessname.amaas.xyz সাবডোমেইন অন্তর্ভুক্ত।',
        },
        {
          q: 'আমি কি নিজস্ব কাস্টম ডোমেইন যুক্ত করতে পারব?',
          a: 'হ্যাঁ, কাস্টম ডোমেইন সংযোগ সমর্থিত। ডোমেইন রেজিস্ট্রেশন ও রিনিউয়াল ফি আলাদাভাবে রেজিস্ট্রারকে দিতে হয়।',
        },
        {
          q: 'সাবস্ক্রিপশনের মেয়াদ শেষ হলে কী হবে?',
          a: '৭ দিনের গ্রেস পিরিয়ড থাকবে এবং আপনার ওয়েবসাইটের ডেটা ও কনফিগারেশন সংরক্ষিত থাকবে।',
        },
      ],
      relatedHeading: 'আরও ফিচার দেখুন',
      relatedLinks: [
        {
          label: 'ই-কমার্স ওয়েবসাইট বিল্ডার',
          path: '/ecommerce-website-builder',
          description: 'পণ্য ক্যাটালগ, COD চেকআউট, বিকাশ/নগদ ও কুরিয়ার সেটিংস পরিচালনা করুন।',
        },
        {
          label: 'ফ্রি বিজনেস ম্যানেজমেন্ট প্ল্যাটফর্ম',
          path: '/business-management-platform',
          description: 'অর্ডার, স্টক, ইনভয়েস ও কাস্টমার তালিকা বিনামূল্যে পরিচালনা করুন।',
        },
        {
          label: 'কাস্টম ওয়েবসাইট ডেভেলপমেন্ট',
          path: '/custom-website-development',
          description: 'বিশেষ প্রয়োজনের জন্য AMAAS Technologies-এর এককালীন ওয়েব ডেভেলপমেন্ট প্যাকেজ।',
        },
      ],
    },
  },
  {
    slug: '/ecommerce-website-builder',
    id: 'ecommerce-website-builder',
    serviceType: 'Ecommerce Website Builder',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'Ecommerce Website Builder with COD & bKash — GoAMAAS',
      seoDescription:
        'Launch an online store built for Bangladesh & D2C brands. Manage products, COD/bKash/Nagad settings, Steadfast/Pathao/RedX shipping, and orders.',
      eyebrow: 'GoAMAAS Ecommerce',
      h1: 'Ecommerce Storefront Builder Built for COD & Local Commerce',
      subtitle:
        'Combine a fast online storefront with multi-channel order tracking, warehouse stock control, Cash-on-Delivery checkout, and merchant-configured bKash, Nagad, and courier integrations.',
      primaryCtaLabel: 'Launch Your Online Store',
      primaryCtaPath: '/create-website',
      secondaryCtaLabel: 'Explore Free Dashboard',
      secondaryCtaPath: '/business-management-platform',
      overviewHeading: 'From Product Upload to Delivered Parcel — Connected in One Workspace',
      overviewParagraphs: [
        'Small ecommerce sellers often juggle Facebook messages, spreadsheets, and separate storefront tools. GoAMAAS links your public online catalog directly to the free Merchant Dashboard so products, categories, pricing, orders, and inventory stay synchronized.',
        'Configure Cash on Delivery alongside your own bKash, Nagad, or bank transfer account details and connect Steadfast, Pathao, or RedX courier settings using your merchant credentials. Courier shipping fees and payment processing fees are billed directly by those third-party providers.',
      ],
      featuresHeading: 'Core Ecommerce Capabilities',
      features: [
        {
          title: 'Product Catalog & Category Sync',
          description:
            'Add unlimited products with images, COGS tracking, categories, and visibility toggles that sync directly to your connected GoAMAAS storefront.',
        },
        {
          title: 'COD, bKash, Nagad & Bank Settings',
          description:
            'Configure Cash-on-Delivery and your own merchant payment gateway credentials (bKash, Nagad, SSLCommerz, or bank transfer) from one settings page.',
        },
        {
          title: 'Courier Integration Settings',
          description:
            'Prepare your store for Steadfast, Pathao, and RedX dispatch workflows using your own active merchant API/account credentials.',
        },
        {
          title: 'Customer Directory & Purchase History',
          description:
            'Keep organized customer contact records, view order history per customer, and segment repeat or VIP buyers inside the free CRM directory.',
        },
        {
          title: 'Direct COD Landing Pages',
          description:
            'Spin up focused product landing pages with Cash-on-Delivery checkout forms to convert ad clicks without forcing shoppers through long menus.',
        },
        {
          title: 'Printable Invoices & CSV Export',
          description:
            'Generate clean printable invoices for parcel packing and export order records to CSV for bookkeeping and courier reconciliation.',
        },
      ],
      pricingHeading: 'Straightforward Ecommerce Pricing',
      pricingNote:
        'Third-party courier rates and payment gateway processing fees are charged directly by your selected courier and payment providers.',
      pricingItems: [
        {
          label: 'Merchant Dashboard & Order Hub',
          price: '৳0',
          priceNumeric: '0',
          period: 'forever',
          summary:
            'Products, categories, inventory, orders, invoices, customer directory CRM, analytics, and COD landing pages included free forever.',
        },
        {
          label: 'GoAMAAS Storefront Website',
          price: '৳600',
          priceNumeric: '600',
          period: 'per 30 days',
          summary:
            'Live storefront, cloud hosting, SSL support, .amaas.xyz subdomain, WhatsApp ordering, and connected catalog synchronization.',
        },
      ],
      faqHeading: 'Ecommerce Website Builder FAQs',
      faqs: [
        {
          q: 'Does GoAMAAS support bKash, Nagad, and Cash on Delivery?',
          a: 'Yes. Merchants can configure Cash on Delivery plus their own bKash, Nagad, or bank transfer credentials. Provider processing fees are billed directly by each payment provider.',
        },
        {
          q: 'Which Bangladesh courier services are supported in settings?',
          a: 'GoAMAAS includes merchant integration settings for Steadfast, Pathao, and RedX. Active merchant credentials are required, and parcel fees are billed directly by the courier.',
        },
        {
          q: 'Is there a transaction commission on my store orders?',
          a: 'No GoAMAAS dashboard fee is charged — the Merchant Dashboard is free forever, and the optional storefront hosting plan is a flat ৳600 per 30 days.',
        },
      ],
      relatedHeading: 'Related GoAMAAS Solutions',
      relatedLinks: [
        {
          label: 'COD Landing Page Builder',
          path: '/landing-page-builder',
          description: 'Build focused single-product pages for faster Cash-on-Delivery conversions.',
        },
        {
          label: 'AI Business Automation',
          path: '/ai-automation',
          description: 'Automate order alerts and Messenger or WhatsApp customer inquiries.',
        },
        {
          label: 'GoAMAAS Pricing',
          path: '/pricing',
          description: 'Compare free tools, website hosting, automation, and custom packages.',
        },
      ],
    },
    bn: {
      seoTitle: 'COD ও বিকাশসহ ই-কমার্স ওয়েবসাইট বিল্ডার — GoAMAAS',
      seoDescription:
        'বাংলাদেশি ও D2C ব্র্যান্ডের জন্য অনলাইন শপ চালু করুন। পণ্য, COD/বিকাশ/নগদ সেটিংস, Steadfast/Pathao/RedX কুরিয়ার ও অর্ডার একসাথে পরিচালনা করুন।',
      eyebrow: 'GoAMAAS ই-কমার্স',
      h1: 'COD ও লোকাল কমার্সের জন্য তৈরি ই-কমার্স ওয়েবসাইট বিল্ডার',
      subtitle:
        'অনলাইন স্টোরফ্রন্টের সাথে মাল্টি-চ্যানেল অর্ডার ট্র্যাকিং, স্টক ম্যানেজমেন্ট, ক্যাশ অন ডেলিভারি ও মার্চেন্ট-কনফিগারকৃত বিকাশ/নগদ এবং কুরিয়ার সেটিংস যুক্ত করুন।',
      primaryCtaLabel: 'অনলাইন শপ চালু করুন',
      primaryCtaPath: '/create-website',
      secondaryCtaLabel: 'ফ্রি ড্যাশবোর্ড দেখুন',
      secondaryCtaPath: '/business-management-platform',
      overviewHeading: 'পণ্য আপলোড থেকে অর্ডার ডেলিভারি — সব এক ড্যাশবোর্ডে',
      overviewParagraphs: [
        'ফেসবুক মেসেজ, এক্সেল শিট ও আলাদা ওয়েবসাইট সামলানোর ঝামেলা কমাতে GoAMAAS আপনার অনলাইন স্টোরফ্রন্টকে সরাসরি ফ্রি মার্চেন্ট ড্যাশবোর্ডের সাথে যুক্ত করে।',
        'নিজস্ব ক্রেডেনশিয়াল ব্যবহার করে বিকাশ, নগদ, ব্যাংক ট্রান্সফার ও Steadfast, Pathao, RedX কুরিয়ার সেটিংস কনফিগার করুন। কুরিয়ার ও পেমেন্ট প্রোভাইডারের চার্জ সরাসরি সংশ্লিষ্ট প্রোভাইডার ধার্য করে।',
      ],
      featuresHeading: 'প্রধান ই-কমার্স সুবিধাসমূহ',
      features: [
        {
          title: 'পণ্য ক্যাটালগ ও ক্যাটাগরি সিঙ্ক',
          description: 'আনলিমিটেড পণ্য, ছবি, খরচ (COGS) ও ক্যাটাগরি যোগ করুন যা সরাসরি ওয়েবসাইটের সাথে সিঙ্ক থাকে।',
        },
        {
          title: 'COD, বিকাশ, নগদ ও ব্যাংক সেটিংস',
          description: 'ক্যাশ অন ডেলিভারির পাশাপাশি আপনার নিজস্ব বিকাশ, নগদ বা ব্যাংক অ্যাকাউন্ট সেটিংস যুক্ত করুন।',
        },
        {
          title: 'কুরিয়ার ইন্টিগ্রেশন সেটিংস',
          description: 'আপনার সক্রিয় মার্চেন্ট ক্রেডেনশিয়ালসহ Steadfast, Pathao ও RedX ডেলিভারি ওয়ার্কফ্লো সেটআপ করুন।',
        },
        {
          title: 'কাস্টমার ডিরেক্টরি ও অর্ডার হিস্ট্রি',
          description: 'গ্রাহকের যোগাযোগ তথ্য, পূর্বের অর্ডার হিস্ট্রি ও VIP সেগমেন্টেশন বিনামূল্যে সংরক্ষণ করুন।',
        },
        {
          title: 'ডাইরেক্ট COD ল্যান্ডিং পেজ',
          description: 'অ্যাড ক্যাম্পেইনের জন্য একক পণ্যের ক্যাশ অন ডেলিভারি ল্যান্ডিং পেজ তৈরি করুন।',
        },
        {
          title: 'প্রিন্টেবল ইনভয়েস ও CSV এক্সপোর্ট',
          description: 'পার্সেল প্যাকিংয়ের জন্য ইনভয়েস প্রিন্ট করুন এবং হিসাবের জন্য CSV এক্সপোর্ট করুন।',
        },
      ],
      pricingHeading: 'স্বচ্ছ ই-কমার্স প্রাইসিং',
      pricingNote: 'কুরিয়ার চার্জ ও পেমেন্ট গেটওয়ে প্রসেসিং ফি সরাসরি সংশ্লিষ্ট প্রোভাইডারের চুক্তি অনুযায়ী প্রযোজ্য।',
      pricingItems: [
        {
          label: 'মার্চেন্ট ড্যাশবোর্ড ও অর্ডার হাব',
          price: '৳০',
          priceNumeric: '0',
          period: 'আজীবন ফ্রি',
          summary: 'পণ্য, স্টক, অর্ডার, ইনভয়েস, কাস্টমার ডিরেক্টরি ও ল্যান্ডিং পেজ সম্পূর্ণ ফ্রি।',
        },
        {
          label: 'GoAMAAS স্টোরফ্রন্ট ওয়েবসাইট',
          price: '৳৬০০',
          priceNumeric: '600',
          period: 'প্রতি ৩০ দিন',
          summary: 'লাইভ স্টোরফ্রন্ট, হোস্টিং, SSL ও ফ্রি .amaas.xyz সাবডোমেইনসহ।',
        },
      ],
      faqHeading: 'ই-কমার্স সম্পর্কিত প্রশ্ন',
      faqs: [
        {
          q: 'GoAMAAS-এ কি বিকাশ, নগদ ও ক্যাশ অন ডেলিভারি সাপোর্ট করে?',
          a: 'হ্যাঁ। ক্যাশ অন ডেলিভারির পাশাপাশি আপনার নিজস্ব বিকাশ, নগদ বা ব্যাংক অ্যাকাউন্ট তথ্য সেটিংসে যুক্ত করা যায়।',
        },
        {
          q: 'কোন কোন কুরিয়ার সার্ভিসের সেটিংস পাওয়া যাবে?',
          a: 'Steadfast, Pathao এবং RedX কুরিয়ার ইন্টিগ্রেশন সেটিংস রয়েছে (মার্চেন্ট API ক্রেডেনশিয়াল প্রয়োজন)।',
        },
        {
          q: 'অর্ডারের ওপর কি GoAMAAS কোনো কমিশন নেয়?',
          a: 'না। মার্চেন্ট ড্যাশবোর্ড আজীবন ফ্রি এবং স্টোরফ্রন্ট হোস্টিং প্ল্যান ফ্ল্যাট ৳৬০০/৩০ দিন।',
        },
      ],
      relatedHeading: 'আরও দেখুন',
      relatedLinks: [
        {
          label: 'COD ল্যান্ডিং পেজ বিল্ডার',
          path: '/landing-page-builder',
          description: 'দ্রুত অর্ডার কনভার্সনের জন্য ফোকাসড প্রোডাক্ট ল্যান্ডিং পেজ তৈরি করুন।',
        },
        {
          label: 'AI বিজনেস অটোমেশন',
          path: '/ai-automation',
          description: 'অর্ডার নোটিফিকেশন ও মেসেঞ্জার/হোয়াটসঅ্যাপ উত্তর অটোমেট করুন।',
        },
        {
          label: 'GoAMAAS প্রাইসিং',
          path: '/pricing',
          description: 'সব প্ল্যান ও প্যাকেজের তুলনা দেখুন।',
        },
      ],
    },
  },
  {
    slug: '/ai-automation',
    id: 'ai-automation',
    serviceType: 'AI Business Automation & Chatbot Setup',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'AI Business Automation & Chatbot Setup — GoAMAAS',
      seoDescription:
        'Automate lead capture, customer follow-ups, order alerts, and 24/7 Messenger or WhatsApp AI chatbot replies with GoAMAAS managed packages.',
      eyebrow: 'Managed AI Automation',
      h1: 'Automate Customer Inquiries, Lead Capture & Order Notifications',
      subtitle:
        'Stop losing buyers to slow replies. Deploy managed workflows and an AI chatbot for Facebook Messenger or WhatsApp with transparent monthly pricing in BDT.',
      primaryCtaLabel: 'Request Automation Setup',
      primaryCtaPath: '/pricing',
      secondaryCtaLabel: 'Talk to Our Team',
      secondaryCtaPath: '/contact',
      overviewHeading: 'Practical Automation Packages Engineered for Growing Teams',
      overviewParagraphs: [
        'Every GoAMAAS automation package is scoped transparently: from a single lead-capture workflow up to 5 cross-channel workflows paired with one AI chatbot for either Facebook Messenger or WhatsApp.',
        'Third-party platform fees — such as official Meta WhatsApp Business API conversation charges, SMS gateway units, and external AI model usage quotas — are billed directly by their respective providers and are not included in GoAMAAS service fees.',
      ],
      featuresHeading: 'What GoAMAAS Automation Covers',
      features: [
        {
          title: 'Lead Capture & Follow-Up Workflows',
          description:
            'Automatically record inbound prospect inquiries and trigger timely follow-up steps so potential customers never slip through the cracks.',
        },
        {
          title: 'Order Notification Workflows',
          description:
            'Send structured order status alerts to reduce repetitive "where is my order?" chats during peak sales campaigns.',
        },
        {
          title: 'Messenger or WhatsApp AI Chatbot',
          description:
            'Answer common business FAQs, capture customer details, and handle everyday product inquiries 24/7 on one selected channel (Messenger or WhatsApp).',
        },
        {
          title: 'Customer Directory Workflow Sync',
          description:
            'Connect inquiry and follow-up flows with your customer directory records inside GoAMAAS Business Automation Pro.',
        },
        {
          title: 'Monthly Performance Summaries',
          description:
            'Review workflow activity and basic conversation insights with regular monthly reporting.',
        },
        {
          title: 'Transparent Third-Party Disclosures',
          description:
            'Clear rate limits and usage quotas — GoAMAAS never hides Meta conversation fees or promises unrealistic unlimited AI consumption.',
        },
      ],
      pricingHeading: 'Managed AI Automation Packages',
      pricingNote:
        'External Meta WhatsApp/Messenger fees, SMS gateway units, and AI provider usage quotas are billed directly by their respective providers.',
      pricingItems: [
        {
          label: 'Basic Automation',
          price: '৳999',
          priceNumeric: '999',
          period: 'per month (+ ৳1,000 setup)',
          summary: '1 workflow, lead capture automation, basic follow-up, monthly summary, basic support.',
        },
        {
          label: 'Growth Automation',
          price: '৳2,499',
          priceNumeric: '2499',
          period: 'per month (+ ৳1,500 setup)',
          summary: 'Up to 3 workflows, customer follow-up, lead management, order notification workflow, monthly report.',
        },
        {
          label: 'AI Chatbot',
          price: '৳3,999',
          priceNumeric: '3999',
          period: 'per month (setup included)',
          summary: 'One AI chatbot for either Facebook Messenger OR WhatsApp, FAQ responses, lead collection, conversation insights.',
        },
        {
          label: 'Business Automation Pro',
          price: '৳7,999',
          priceNumeric: '7999',
          period: 'per month (priority onboarding)',
          summary: 'Up to 5 workflows, one AI chatbot (Messenger OR WhatsApp), CRM workflow integration, priority support.',
        },
      ],
      faqHeading: 'AI Automation FAQs',
      faqs: [
        {
          q: 'Does the AI Chatbot package cover both Messenger and WhatsApp simultaneously?',
          a: 'Each AI Chatbot or Business Automation Pro package includes one AI chatbot configured for either Facebook Messenger OR WhatsApp.',
        },
        {
          q: 'Are Meta WhatsApp API or AI model usage fees included?',
          a: 'No. Official WhatsApp Business API conversation fees, external SMS units, and AI model consumption charges are billed directly by their providers.',
        },
        {
          q: 'Do I need a paid GoAMAAS dashboard plan to order automation?',
          a: 'No. The core GoAMAAS Merchant Dashboard is 100% free forever for every registered merchant.',
        },
      ],
      relatedHeading: 'Related GoAMAAS Capabilities',
      relatedLinks: [
        {
          label: 'Ecommerce Website Builder',
          path: '/ecommerce-website-builder',
          description: 'Pair automated inquiries with a connected online storefront.',
        },
        {
          label: 'Free Business Management Platform',
          path: '/business-management-platform',
          description: 'Manage captured leads, orders, and repeat buyers in one free dashboard.',
        },
        {
          label: 'Contact Sales & Support',
          path: '/contact',
          description: 'Discuss your Messenger, WhatsApp, or workflow automation requirements.',
        },
      ],
    },
    bn: {
      seoTitle: 'AI বিজনেস অটোমেশন ও চ্যাটবট সেটআপ — GoAMAAS',
      seoDescription:
        'লিড ক্যাপচার, ফলো-আপ, অর্ডার নোটিফিকেশন এবং মেসেঞ্জার বা হোয়াটসঅ্যাপ AI চ্যাটবট সেটআপ করুন GoAMAAS-এর ম্যানেজড প্যাকেজে।',
      eyebrow: 'ম্যানেজড AI অটোমেশন',
      h1: 'কাস্টমার প্রশ্ন, লিড ক্যাপচার ও অর্ডার নোটিফিকেশন অটোমেট করুন',
      subtitle:
        'দেরিতে রিপ্লাই দেওয়ার কারণে ক্রেতা হারাবেন না। ফেসবুক মেসেঞ্জার বা হোয়াটসঅ্যাপের জন্য AI চ্যাটবট ও ওয়ার্কফ্লো অটোমেশন চালু করুন।',
      primaryCtaLabel: 'অটোমেশন প্যাকেজ দেখুন',
      primaryCtaPath: '/pricing',
      secondaryCtaLabel: 'টিমের সাথে কথা বলুন',
      secondaryCtaPath: '/contact',
      overviewHeading: 'ব্যবসার উপযোগী স্বচ্ছ অটোমেশন প্যাকেজ',
      overviewParagraphs: [
        '১টি লিড ক্যাপচার ওয়ার্কফ্লো থেকে শুরু করে সর্বোচ্চ ৫টি ওয়ার্কফ্লো ও একটি AI চ্যাটবট (ফেসবুক মেসেঞ্জার অথবা হোয়াটসঅ্যাপ) পর্যন্ত প্রতিটি প্যাকেজ পরিষ্কারভাবে নির্ধারিত।',
        'Meta WhatsApp Business API চার্জ, SMS ইউনিট এবং বাহ্যিক AI মডেল ব্যবহারের খরচ সংশ্লিষ্ট প্রোভাইডার সরাসরি বিল করে; এটি GoAMAAS সার্ভিস ফির অন্তর্ভুক্ত নয়।',
      ],
      featuresHeading: 'অটোমেশন সুবিধাসমূহ',
      features: [
        {
          title: 'লিড ক্যাপচার ও ফলো-আপ',
          description: 'গ্রাহকের ইনকোয়ারি স্বয়ংক্রিয়ভাবে সংগ্রহ ও সময়মতো ফলো-আপ ওয়ার্কফ্লো পরিচালনা করুন।',
        },
        {
          title: 'অর্ডার নোটিফিকেশন ওয়ার্কফ্লো',
          description: 'অর্ডার স্ট্যাটাস আপডেট পাঠিয়ে বারবার একই প্রশ্নের চাপ কমান।',
        },
        {
          title: 'মেসেঞ্জার বা হোয়াটসঅ্যাপ AI চ্যাটবট',
          description: 'যেকোনো একটি চ্যানেলে ২৪/৭ সাধারণ প্রশ্নোত্তর, লিড সংগ্রহ ও কাস্টমার সহায়তা দিন।',
        },
        {
          title: 'কাস্টমার ডিরেক্টরি সিঙ্ক',
          description: 'Business Automation Pro প্যাকেজে CRM ওয়ার্কফ্লো ইন্টিগ্রেশন যুক্ত থাকে।',
        },
        {
          title: 'মাসিক পারফরম্যান্স রিপোর্ট',
          description: 'প্রতি মাসে ওয়ার্কফ্লো কার্যক্রম ও কনভার্সেশন ইনসাইটস রিপোর্ট পান।',
        },
        {
          title: 'স্বচ্ছ ব্যবহারের নীতিমালা',
          description: 'আনলিমিটেড AI-এর অবাস্তব প্রতিশ্রুতি নয়; পরিষ্কার কোটা ও প্রোভাইডার চার্জের তথ্য।',
        },
      ],
      pricingHeading: 'AI অটোমেশন প্যাকেজ মূল্য',
      pricingNote: 'Meta API চার্জ, SMS ও AI মডেল ব্যবহারের খরচ সংশ্লিষ্ট প্রোভাইডারকে আলাদাভাবে পরিশোধ করতে হবে।',
      pricingItems: [
        {
          label: 'Basic Automation',
          price: '৳৯৯৯',
          priceNumeric: '999',
          period: 'মাসিক (+ ৳১,০০০ সেটআপ)',
          summary: '১টি ওয়ার্কফ্লো, লিড ক্যাপচার, বেসিক ফলো-আপ ও মাসিক সামারি।',
        },
        {
          label: 'Growth Automation',
          price: '৳২,৪৯৯',
          priceNumeric: '2499',
          period: 'মাসিক (+ ৳১,৫০০ সেটআপ)',
          summary: 'সর্বোচ্চ ৩টি ওয়ার্কফ্লো, ফলো-আপ, লিড ম্যানেজমেন্ট ও অর্ডার নোটিফিকেশন।',
        },
        {
          label: 'AI Chatbot',
          price: '৳৩,৯৯৯',
          priceNumeric: '3999',
          period: 'মাসিক (সেটআপ অন্তর্ভুক্ত)',
          summary: 'মেসেঞ্জার অথবা হোয়াটসঅ্যাপের জন্য ১টি AI চ্যাটবট ও FAQ উত্তর।',
        },
        {
          label: 'Business Automation Pro',
          price: '৳৭,৯৯৯',
          priceNumeric: '7999',
          period: 'মাসিক (প্রায়োরিটি অনবোর্ডিং)',
          summary: 'সর্বোচ্চ ৫টি ওয়ার্কফ্লো, ১টি AI চ্যাটবট, CRM ইন্টিগ্রেশন ও প্রায়োরিটি সাপোর্ট।',
        },
      ],
      faqHeading: 'AI অটোমেশন সম্পর্কিত প্রশ্ন',
      faqs: [
        {
          q: 'একটি চ্যাটবট প্যাকেজে কি মেসেঞ্জার ও হোয়াটসঅ্যাপ দুটিই পাওয়া যায়?',
          a: 'না, প্রতিটি প্যাকেজে ফেসবুক মেসেঞ্জার অথবা হোয়াটসঅ্যাপের মধ্যে যেকোনো একটি চ্যানেলের জন্য ১টি AI চ্যাটবট অন্তর্ভুক্ত।',
        },
        {
          q: 'Meta API বা AI মডেল ফি কি প্যাকেজে অন্তর্ভুক্ত?',
          a: 'না, বাহ্যিক Meta/WhatsApp ফি, SMS ও AI ব্যবহারের খরচ সংশ্লিষ্ট প্রোভাইডার সরাসরি চার্জ করে।',
        },
      ],
      relatedHeading: 'আরও দেখুন',
      relatedLinks: [
        {
          label: 'ই-কমার্স ওয়েবসাইট বিল্ডার',
          path: '/ecommerce-website-builder',
          description: 'অটোমেশনের সাথে একটি লাইভ অনলাইন স্টোরফ্রন্ট যুক্ত করুন।',
        },
        {
          label: 'ফ্রি বিজনেস ম্যানেজমেন্ট প্ল্যাটফর্ম',
          path: '/business-management-platform',
          description: 'সংগৃহীত লিড ও অর্ডার বিনামূল্যে এক ড্যাশবোর্ডে রাখুন।',
        },
        {
          label: 'যোগাযোগ করুন',
          path: '/contact',
          description: 'আপনার অটোমেশন চাহিদা নিয়ে আমাদের সাথে আলোচনা করুন।',
        },
      ],
    },
  },
  {
    slug: '/business-management-platform',
    id: 'business-management-platform',
    serviceType: 'Free Business Management Dashboard',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'Free Business Management Dashboard (৳0) — GoAMAAS',
      seoDescription:
        'Track sales analytics, warehouse stock, multi-channel orders, printable invoices, and customer history in one 100% free GoAMAAS Merchant Dashboard.',
      eyebrow: '100% Free Forever',
      h1: 'Free Business Management Platform for Everyday Operations',
      subtitle:
        'Run products, warehouse inventory, orders, invoices, revenue analytics, team roles, and your customer directory CRM at ৳0/month — permanently free for every registered merchant.',
      primaryCtaLabel: 'Create Free Account',
      primaryCtaPath: '/register',
      secondaryCtaLabel: 'View All Features',
      secondaryCtaPath: '/features',
      overviewHeading: 'Core Operations Tools With Zero Subscription Gate',
      overviewParagraphs: [
        'Unlike SaaS dashboards that lock essential reporting or stock tracking behind expensive upgrades, the GoAMAAS Merchant Dashboard is free forever. Register once to organize your products, track real-time revenue comparisons, fulfill orders, and review low-stock alerts.',
        'Customer management covers a searchable customer directory, purchase history lookup, and VIP segmentation — giving small businesses clear visibility into repeat buyers without unnecessary pipeline complexity.',
      ],
      featuresHeading: 'Included Free in Every Merchant Workspace',
      features: [
        {
          title: 'Revenue KPIs & Monthly Comparisons',
          description:
            'Monitor sales overview metrics alongside previous-month versus current-month comparison graphs driven by your real order records.',
        },
        {
          title: 'Warehouse Inventory & Low-Stock Alerts',
          description:
            'Track stock quantities, receive low-stock warnings before bestsellers run out, and keep inventory audit logs organized.',
        },
        {
          title: 'Multi-Channel Orders & Printable Invoices',
          description:
            'Manage storefront, landing page, and manual orders in one queue with printable invoices and CSV exports for accounting.',
        },
        {
          title: 'Customer Directory & VIP Segmentation',
          description:
            'Search customers by name, phone, email, or city; review linked purchase history; and identify VIP or repeat shoppers.',
        },
        {
          title: 'Unlimited Products & COGS Tracking',
          description:
            'Store product details, cost-of-goods-sold figures, categories, and website sync visibility settings without artificial product caps.',
        },
        {
          title: 'Team Roles & Integration Settings',
          description:
            'Invite team members with role settings and configure courier and payment gateway credentials when you are ready to connect external services.',
        },
      ],
      pricingHeading: 'Why Is the Dashboard Free Forever?',
      pricingNote:
        'Optional standalone services — GoAMAAS Website hosting (৳600/30 days), bespoke Website Development (৳8,000–৳25,000), and managed AI Automation (৳999–৳7,999/mo) — never restrict access to the free Merchant Dashboard.',
      pricingItems: [
        {
          label: 'GoAMAAS Merchant Dashboard',
          price: '৳0',
          priceNumeric: '0',
          period: '100% Free Forever',
          summary:
            'Unlimited products, warehouse inventory, orders, invoices, customer directory CRM, analytics, COD landing pages, and team roles.',
        },
      ],
      faqHeading: 'Business Management Platform FAQs',
      faqs: [
        {
          q: 'Is the GoAMAAS Merchant Dashboard really free with no trial expiry?',
          a: 'Yes. Every registered GoAMAAS merchant receives permanent ৳0/month access to core dashboard, product, inventory, order, customer directory, analytics, and landing page tools.',
        },
        {
          q: 'What CRM features are included in the dashboard?',
          a: 'The Customers module provides a searchable customer directory, linked order and purchase history, and VIP/repeat buyer segmentation. It does not claim deal-pipeline Kanban boards.',
        },
        {
          q: 'Do I have to buy the ৳600/month website to use the dashboard?',
          a: 'No. The ৳600/month website hosting plan is completely optional and separate from the free Merchant Dashboard.',
        },
      ],
      relatedHeading: 'Connect More Tools When You Grow',
      relatedLinks: [
        {
          label: 'GoAMAAS Website Builder',
          path: '/website-builder',
          description: 'Add a hosted storefront on businessname.amaas.xyz for ৳600/30 days.',
        },
        {
          label: 'COD Landing Page Builder',
          path: '/landing-page-builder',
          description: 'Build single-product checkout pages included free in your dashboard.',
        },
        {
          label: 'Industry Solutions',
          path: '/solutions',
          description: 'See how different small business categories use GoAMAAS.',
        },
      ],
    },
    bn: {
      seoTitle: 'ফ্রি বিজনেস ম্যানেজমেন্ট ড্যাশবোর্ড (৳০) — GoAMAAS',
      seoDescription:
        'বিক্রয় অ্যানালিটিক্স, স্টক, অর্ডার, প্রিন্টেবল ইনভয়েস ও কাস্টমার ডিরেক্টরি পরিচালনা করুন আজীবন ১০০% ফ্রি GoAMAAS মার্চেন্ট ড্যাশবোর্ডে।',
      eyebrow: 'আজীবন ১০০% ফ্রি',
      h1: 'প্রতিদিনের ব্যবসা পরিচালনার জন্য ফ্রি ম্যানেজমেন্ট প্ল্যাটফর্ম',
      subtitle:
        'পণ্য, স্টক, অর্ডার, ইনভয়েস, সেলস অ্যানালিটিক্স, টিম রোল ও কাস্টমার ডিরেক্টরি CRM ব্যবহার করুন মাসে ৳০ টাকায় — প্রতিটি নিবন্ধিত মার্চেন্টের জন্য আজীবন ফ্রি।',
      primaryCtaLabel: 'ফ্রি অ্যাকাউন্ট খুলুন',
      primaryCtaPath: '/register',
      secondaryCtaLabel: 'সব ফিচার দেখুন',
      secondaryCtaPath: '/features',
      overviewHeading: 'সাবস্ক্রিপশন বাধা ছাড়াই মূল বিজনেস টুলস',
      overviewParagraphs: [
        'মূল রিপোর্ট বা স্টক ট্র্যাকিং পেইড প্ল্যানে আটকে না রেখে GoAMAAS প্রতিটি নিবন্ধিত মার্চেন্টকে আজীবন ফ্রি ড্যাশবোর্ড দেয়।',
        'কাস্টমার মডিউলে রয়েছে সার্চেবল কাস্টমার ডিরেক্টরি, পূর্বের অর্ডার হিস্ট্রি এবং VIP সেগমেন্টেশন।',
      ],
      featuresHeading: 'ফ্রি মার্চেন্ট ওয়ার্কস্পেসে যা থাকছে',
      features: [
        {
          title: 'রিয়েল-টাইম KPI ও সেলস গ্রাফ',
          description: 'আসল অর্ডার ডেটা থেকে চলতি ও পূর্ববর্তী মাসের বিক্রির তুলনামূলক গ্রাফ দেখুন।',
        },
        {
          title: 'ওয়্যারহাউস স্টক ও লো-স্টক অ্যালার্ট',
          description: 'স্টক শেষ হওয়ার আগেই অ্যালার্ট পান এবং অডিট লগ সংরক্ষণ করুন।',
        },
        {
          title: 'অর্ডার ম্যানেজমেন্ট ও ইনভয়েস',
          description: 'প্রিন্টেবল ইনভয়েস ও CSV এক্সপোর্টসহ সব চ্যানেলের অর্ডার একসাথে পরিচালনা করুন।',
        },
        {
          title: 'কাস্টমার ডিরেক্টরি ও VIP সেগমেন্টেশন',
          description: 'নাম, ফোন, ইমেইল বা শহর দিয়ে কাস্টমার খুঁজুন ও ক্রয় ইতিহাস দেখুন।',
        },
        {
          title: 'আনলিমিটেড পণ্য ও COGS ট্র্যাকিং',
          description: 'পণ্যের খরচ, ক্যাটাগরি ও ওয়েবসাইট সিঙ্ক স্ট্যাটাস সহজে পরিচালনা করুন।',
        },
        {
          title: 'টিম রোল ও ইন্টিগ্রেশন সেটিংস',
          description: 'একাধিক টিম মেম্বার রোল এবং কুরিয়ার/পেমেন্ট সেটিংস কনফিগার করুন।',
        },
      ],
      pricingHeading: 'ড্যাশবোর্ড সত্যিই আজীবন ফ্রি',
      pricingNote: 'ওয়েবসাইট হোস্টিং (৳৬০০/মাস), কাস্টম ওয়েবসাইট বা AI অটোমেশন সম্পূর্ণ ঐচ্ছিক সেবা।',
      pricingItems: [
        {
          label: 'GoAMAAS মার্চেন্ট ড্যাশবোর্ড',
          price: '৳০',
          priceNumeric: '0',
          period: 'আজীবন ১০০% ফ্রি',
          summary: 'পণ্য, স্টক, অর্ডার, ইনভয়েস, কাস্টমার ডিরেক্টরি, অ্যানালিটিক্স ও ল্যান্ডিং পেজ বিল্ডার।',
        },
      ],
      faqHeading: 'ড্যাশবোর্ড সম্পর্কিত প্রশ্ন',
      faqs: [
        {
          q: 'ড্যাশবোর্ড ব্যবহারের কোনো ট্রায়াল সময়সীমা আছে কি?',
          a: 'না। প্রতিটি নিবন্ধিত মার্চেন্ট আজীবন ৳০ টাকায় মূল ড্যাশবোর্ড ফিচারগুলো ব্যবহার করতে পারবেন।',
        },
        {
          q: 'CRM হিসেবে কী কী সুবিধা আছে?',
          a: 'কাস্টমার ডিরেক্টরি, ক্রয়ের ইতিহাস এবং VIP/রিপিট কাস্টমার সেগমেন্টেশন।',
        },
      ],
      relatedHeading: 'আরও দেখুন',
      relatedLinks: [
        {
          label: 'GoAMAAS ওয়েবসাইট বিল্ডার',
          path: '/website-builder',
          description: 'মাসে ৳৬০০ টাকায় লাইভ স্টোরফ্রন্ট যুক্ত করুন।',
        },
        {
          label: 'COD ল্যান্ডিং পেজ বিল্ডার',
          path: '/landing-page-builder',
          description: 'ড্যাশবোর্ডে বিনামূল্যে সিঙ্গেল-প্রোডাক্ট ল্যান্ডিং পেজ বানান।',
        },
      ],
    },
  },
  {
    slug: '/landing-page-builder',
    id: 'landing-page-builder',
    serviceType: 'COD Landing Page Builder',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'COD Landing Page Builder for Quick Sales — GoAMAAS',
      seoDescription:
        'Build high-converting single-product landing pages with direct Cash-on-Delivery checkout, included 100% free inside your GoAMAAS dashboard.',
      eyebrow: 'Included Free in Dashboard',
      h1: 'Build Focused COD Landing Pages That Turn Ad Clicks Into Orders',
      subtitle:
        'Create clean, mobile-first product landing pages with direct Cash-on-Delivery checkout right inside your free GoAMAAS Merchant Dashboard — orders flow straight into your order queue.',
      primaryCtaLabel: 'Open Free Landing Page Builder',
      primaryCtaPath: '/register',
      secondaryCtaLabel: 'See Ecommerce Features',
      secondaryCtaPath: '/ecommerce-website-builder',
      overviewHeading: 'Purpose-Built for Fast Social-Commerce Campaigns',
      overviewParagraphs: [
        'Sending paid social traffic to a cluttered multi-menu homepage slows buyers down. The GoAMAAS Landing Page Visual Builder helps sellers present one hero offer clearly with a direct Cash-on-Delivery checkout form.',
        'Every submitted order lands directly inside your unified GoAMAAS Orders workspace alongside your customer directory and inventory records.',
      ],
      featuresHeading: 'Landing Page Builder Highlights',
      features: [
        {
          title: 'Visual Single-Product Sections',
          description:
            'Structure headline, hero imagery, key benefits, pricing, and clear call-to-action blocks without writing HTML or CSS.',
        },
        {
          title: 'Direct Cash-on-Delivery Checkout',
          description:
            'Let shoppers place an order in seconds right on the landing page without extra cart redirects.',
        },
        {
          title: 'Mobile-First Speed & Layout',
          description:
            'Designed cleanly for smartphone shoppers arriving from Facebook, Instagram, or WhatsApp campaigns.',
        },
        {
          title: 'Unified Order & Inventory Sync',
          description:
            'Orders placed through landing pages appear inside your main Orders queue with printable invoices and CSV export.',
        },
      ],
      pricingHeading: 'Free With Every Merchant Account',
      pricingNote: 'The Landing Page Visual Builder is included permanently in the ৳0 GoAMAAS Merchant Dashboard.',
      pricingItems: [
        {
          label: 'Landing Page Visual Builder',
          price: '৳0',
          priceNumeric: '0',
          period: 'included free forever',
          summary: 'Build direct COD checkout landing pages connected to your free GoAMAAS Orders dashboard.',
        },
      ],
      faqHeading: 'Landing Page Builder FAQs',
      faqs: [
        {
          q: 'Is the Landing Page Builder really free?',
          a: 'Yes. The Landing Page Visual Builder with direct COD checkout is permanently included in the free GoAMAAS Merchant Dashboard.',
        },
        {
          q: 'Where do landing page orders appear?',
          a: 'Submitted orders sync directly into your GoAMAAS Orders dashboard, where you can print invoices, track status, and export CSV reports.',
        },
      ],
      relatedHeading: 'Pair With More GoAMAAS Tools',
      relatedLinks: [
        {
          label: 'Ecommerce Website Builder',
          path: '/ecommerce-website-builder',
          description: 'Run a full online catalog alongside your campaign landing pages.',
        },
        {
          label: 'AI Business Automation',
          path: '/ai-automation',
          description: 'Automate follow-ups and order notification messages.',
        },
      ],
    },
    bn: {
      seoTitle: 'দ্রুত বিক্রির COD ল্যান্ডিং পেজ বিল্ডার — GoAMAAS',
      seoDescription:
        'ডাইরেক্ট ক্যাশ অন ডেলিভারি চেকআউটসহ প্রোডাক্ট ল্যান্ডিং পেজ তৈরি করুন — GoAMAAS মার্চেন্ট ড্যাশবোর্ডে আজীবন ১০০% ফ্রি।',
      eyebrow: 'ড্যাশবোর্ডে বিনামূল্যে অন্তর্ভুক্ত',
      h1: 'অ্যাড ক্লিক থেকে সরাসরি অর্ডার পেতে COD ল্যান্ডিং পেজ বানান',
      subtitle:
        'GoAMAAS ফ্রি ড্যাশবোর্ডেই তৈরি করুন মোবাইল-ফার্স্ট সিঙ্গেল-প্রোডাক্ট ল্যান্ডিং পেজ — সরাসরি ক্যাশ অন ডেলিভারি অর্ডার চলে আসবে আপনার অর্ডার ড্যাশবোর্ডে।',
      primaryCtaLabel: 'ফ্রি ল্যান্ডিং পেজ তৈরি করুন',
      primaryCtaPath: '/register',
      secondaryCtaLabel: 'ই-কমার্স ফিচার দেখুন',
      secondaryCtaPath: '/ecommerce-website-builder',
      overviewHeading: 'সোশ্যাল কমার্স ক্যাম্পেইনের জন্য দ্রুত কনভার্সন',
      overviewParagraphs: [
        'ফেসবুক বা ইনস্টাগ্রাম অ্যাড থেকে আসা ক্রেতাদের জন্য আলাদা ল্যান্ডিং পেজ দ্রুত অর্ডার নিশ্চিত করতে সাহায্য করে।',
        'ল্যান্ডিং পেজের প্রতিটি অর্ডার সরাসরি আপনার মূল অর্ডার হাব ও কাস্টমার ডিরেক্টরিতে যুক্ত হয়।',
      ],
      featuresHeading: 'ল্যান্ডিং পেজ বিল্ডারের সুবিধা',
      features: [
        {
          title: 'কোডিং ছাড়া ভিজ্যুয়াল সেকশন',
          description: 'ছবি, হেডলাইন, পণ্যের সুবিধা ও মূল্য সাজিয়ে সহজেই ল্যান্ডিং পেজ বানান।',
        },
        {
          title: 'ডাইরেক্ট ক্যাশ অন ডেলিভারি চেকআউট',
          description: 'বাড়তি রিডাইরেক্ট ছাড়াই পেজ থেকেই সরাসরি অর্ডার সাবমিট করার সুবিধা।',
        },
        {
          title: 'মোবাইল-ফার্স্ট ডিজাইন',
          description: 'মোবাইল ব্যবহারকারীদের দ্রুত ব্রাউজিং ও অর্ডারের জন্য পরিচ্ছন্ন লেআউট।',
        },
        {
          title: 'ইউনিফায়েড অর্ডার সিঙ্ক',
          description: 'সব অর্ডার মূল ড্যাশবোর্ডে ইনভয়েস ও CSV এক্সপোর্টসহ পাওয়া যায়।',
        },
      ],
      pricingHeading: 'প্রতিটি মার্চেন্ট অ্যাকাউন্টে সম্পূর্ণ ফ্রি',
      pricingNote: 'ল্যান্ডিং পেজ ভিজ্যুয়াল বিল্ডার আজীবন ৳০ মার্চেন্ট ড্যাশবোর্ডে অন্তর্ভুক্ত।',
      pricingItems: [
        {
          label: 'ল্যান্ডিং পেজ বিল্ডার',
          price: '৳০',
          priceNumeric: '0',
          period: 'আজীবন ফ্রি',
          summary: 'সরাসরি COD চেকআউট ও অর্ডার হাব সিঙ্কসহ।',
        },
      ],
      faqHeading: 'ল্যান্ডিং পেজ বিল্ডার প্রশ্নোত্তর',
      faqs: [
        {
          q: 'ল্যান্ডিং পেজ বিল্ডার ব্যবহারে কি কোনো মাসিক চার্জ আছে?',
          a: 'না, এটি ফ্রি GoAMAAS মার্চেন্ট ড্যাশবোর্ডের সাথে আজীবন বিনামূল্যে অন্তর্ভুক্ত।',
        },
      ],
      relatedHeading: 'আরও দেখুন',
      relatedLinks: [
        {
          label: 'ই-কমার্স ওয়েবসাইট বিল্ডার',
          path: '/ecommerce-website-builder',
          description: 'ল্যান্ডিং পেজের সাথে পূর্ণাঙ্গ অনলাইন স্টোর চালান।',
        },
        {
          label: 'AI বিজনেস অটোমেশন',
          path: '/ai-automation',
          description: 'অর্ডার নোটিফিকেশন ও কাস্টমার উত্তর অটোমেট করুন।',
        },
      ],
    },
  },
  {
    slug: '/custom-website-development',
    id: 'custom-website-development',
    serviceType: 'Custom Website Development',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'Custom Website Development Packages — GoAMAAS',
      seoDescription:
        'Need bespoke engineering? Hire AMAAS Technologies for custom business websites starting at ৳8,000 one-time with CMS, forms, and technical SEO.',
      eyebrow: 'Bespoke Engineering by AMAAS Technologies',
      h1: 'Custom Business Website Development With Clear One-Time Pricing',
      subtitle:
        'When your brand needs custom architecture beyond a self-service builder, AMAAS Technologies engineers responsive websites from Fulbarigate, Khulna for businesses across Bangladesh and worldwide.',
      primaryCtaLabel: 'Request a Custom Website',
      primaryCtaPath: '/contact',
      secondaryCtaLabel: 'Compare With ৳600/mo Plan',
      secondaryCtaPath: '/pricing',
      overviewHeading: 'Three Scoped Packages With Realistic Delivery Estimates',
      overviewParagraphs: [
        'Each one-time package clearly lists page counts, estimated business-day timelines, cloud deployment setup, and included on-page or technical SEO setup as part of the website build.',
        'Custom e-commerce carts with bespoke databases, complex API middleware, custom domain registration, and recurring third-party hosting renewals outside the stated package scope are quoted transparently in advance.',
      ],
      featuresHeading: 'What Is Engineered Across Our Packages',
      features: [
        {
          title: 'Responsive Custom Design',
          description:
            'Tailored desktop, tablet, and mobile layouts built around your brand identity rather than rigid generic templates.',
        },
        {
          title: 'CMS & Lead Capture Forms',
          description:
            'Business and Advanced packages add editable CMS content, advanced inquiry forms, WhatsApp integration, and Google Maps embeds.',
        },
        {
          title: 'Built-In On-Page & Technical SEO Setup',
          description:
            'Starter and Business packages include basic on-page SEO; Advanced includes technical SEO setup, analytics integration, and performance optimization.',
        },
        {
          title: 'Cloud Deployment Setup Included',
          description:
            'Initial cloud deployment setup is included in every engagement; custom domain registration and renewals are billed separately by your registrar.',
        },
      ],
      pricingHeading: 'One-Time Website Development Packages',
      pricingNote:
        'Custom e-commerce, complex integrations, custom domain registration, and recurring third-party costs outside the listed scope are quoted separately.',
      pricingItems: [
        {
          label: 'Starter Website',
          price: '৳8,000',
          priceNumeric: '8000',
          period: 'one-time · est. 4–6 business days',
          summary: 'Up to 5 pages, responsive design, contact form, WhatsApp button, basic on-page SEO, cloud deployment setup.',
        },
        {
          label: 'Business Website',
          price: '৳15,000',
          priceNumeric: '15000',
          period: 'one-time · est. 7–10 business days',
          summary: 'Up to 10 pages, custom design, CMS, inquiry forms, WhatsApp & Google Maps integration, basic on-page SEO.',
        },
        {
          label: 'Advanced Website',
          price: '৳25,000',
          priceNumeric: '25000',
          period: 'one-time · est. 12–16 business days',
          summary: 'Up to 15 pages, CMS, advanced lead capture, analytics, technical SEO setup, performance optimization.',
        },
      ],
      faqHeading: 'Custom Website Development FAQs',
      faqs: [
        {
          q: 'Should I choose the ৳600/month Website Builder or a one-time custom package?',
          a: 'Choose GoAMAAS Website (৳600/30 days) for fast self-service setup with hosting included. Choose a one-time package (৳8,000–৳25,000) when you want bespoke engineering delivered by AMAAS Technologies.',
        },
        {
          q: 'Are custom domain registration and recurring hosting included forever?',
          a: 'Initial cloud deployment setup is included. Custom domain registration and recurring third-party hosting renewals are billed separately.',
        },
        {
          q: 'Do you sell standalone SEO agency retainers?',
          a: 'No. On-page SEO and technical SEO setup are included deliverables inside our website development packages, not a standalone SEO retainer product.',
        },
      ],
      relatedHeading: 'Compare Alternatives',
      relatedLinks: [
        {
          label: 'Self-Service Website Builder (৳600/mo)',
          path: '/website-builder',
          description: 'Launch yourself with zero upfront engineering fee and free cloud hosting.',
        },
        {
          label: 'About AMAAS Technologies',
          path: '/about',
          description: 'Learn about our engineering studio based in Fulbarigate, KUET-9203, Khulna.',
        },
      ],
    },
    bn: {
      seoTitle: 'কাস্টম ওয়েবসাইট ডেভেলপমেন্ট প্যাকেজ — GoAMAAS',
      seoDescription:
        'কাস্টম ওয়েবসাইট প্রয়োজন? CMS, কন্টাক্ট ফর্ম ও টেকনিক্যাল SEO সেটআপসহ ৳৮,০০০ এককালীন মূল্য থেকে AMAAS Technologies-এর সেবা নিন।',
      eyebrow: 'AMAAS Technologies ইঞ্জিনিয়ারিং',
      h1: 'স্বচ্ছ এককালীন মূল্যে কাস্টম বিজনেস ওয়েবসাইট ডেভেলপমেন্ট',
      subtitle:
        'সেলফ-সার্ভিস বিল্ডারের বাইরে কাস্টম আর্কিটেকচার প্রয়োজন হলে খুলনার ফুলবাড়িগেট থেকে AMAAS Technologies আপনার ব্যবসার জন্য আধুনিক ওয়েবসাইট তৈরি করে।',
      primaryCtaLabel: 'কাস্টম ওয়েবসাইট রিকোয়েস্ট করুন',
      primaryCtaPath: '/contact',
      secondaryCtaLabel: '৳৬০০/মাস প্ল্যানের সাথে তুলনা করুন',
      secondaryCtaPath: '/pricing',
      overviewHeading: 'বাস্তবসম্মত ডেলিভারি সময়সহ ৩টি প্যাকেজ',
      overviewParagraphs: [
        'প্রতিটি প্যাকেজে পেজ সংখ্যা, আনুমানিক কার্যদিবস, ক্লাউড ডিপ্লয়মেন্ট সেটআপ এবং অন-পেজ বা টেকনিক্যাল SEO সেটআপ স্পষ্টভাবে উল্লেখ আছে।',
        'প্যাকেজের বাইরে কাস্টম ই-কমার্স, জটিল API ইন্টিগ্রেশন বা কাস্টম ডোমেইন রেজিস্ট্রেশন আলাদাভাবে কোটেশন করা হয়।',
      ],
      featuresHeading: 'প্যাকেজগুলোতে যা অন্তর্ভুক্ত',
      features: [
        {
          title: 'রেসপনসিভ কাস্টম ডিজাইন',
          description: 'ডেস্কটপ, ট্যাবলেট ও মোবাইলের জন্য ব্র্যান্ডভিত্তিক আধুনিক ডিজাইন।',
        },
        {
          title: 'CMS ও লিড ক্যাপচার ফর্ম',
          description: 'Business ও Advanced প্যাকেজে CMS, ফর্ম, হোয়াটসঅ্যাপ ও Google Maps যুক্ত থাকে।',
        },
        {
          title: 'অন-পেজ ও টেকনিক্যাল SEO সেটআপ',
          description: 'Starter ও Business প্যাকেজে বেসিক অন-পেজ SEO এবং Advanced প্যাকেজে টেকনিক্যাল SEO ও অ্যানালিটিক্স।',
        },
        {
          title: 'ক্লাউড ডিপ্লয়মেন্ট সেটআপ',
          description: 'প্রাথমিক ক্লাউড ডিপ্লয়মেন্ট অন্তর্ভুক্ত; কাস্টম ডোমেইন রেজিস্ট্রেশন আলাদাভাবে প্রযোজ্য।',
        },
      ],
      pricingHeading: 'এককালীন ওয়েবসাইট ডেভেলপমেন্ট প্যাকেজ',
      pricingNote: 'প্যাকেজের বাইরের কাস্টম ই-কমার্স বা থার্ড-পার্টি চার্জ আলাদাভাবে কোটেশন করা হয়।',
      pricingItems: [
        {
          label: 'Starter Website',
          price: '৳৮,০০০',
          priceNumeric: '8000',
          period: 'এককালীন · আনুমানিক ৪–৬ কার্যদিবস',
          summary: 'সর্বোচ্চ ৫ পেজ, রেসপনসিভ ডিজাইন, কন্টাক্ট ফর্ম, হোয়াটসঅ্যাপ ও বেসিক SEO।',
        },
        {
          label: 'Business Website',
          price: '৳১৫,০০০',
          priceNumeric: '15000',
          period: 'এককালীন · আনুমানিক ৭–১০ কার্যদিবস',
          summary: 'সর্বোচ্চ ১০ পেজ, CMS, ফর্ম, হোয়াটসঅ্যাপ, Google Maps ও বেসিক SEO।',
        },
        {
          label: 'Advanced Website',
          price: '৳২৫,০০০',
          priceNumeric: '25000',
          period: 'এককালীন · আনুমানিক ১২–১৬ কার্যদিবস',
          summary: 'সর্বোচ্চ ১৫ পেজ, CMS, অ্যাডভান্সড লিড ফর্ম, অ্যানালিটিক্স ও টেকনিক্যাল SEO।',
        },
      ],
      faqHeading: 'কাস্টম ওয়েবসাইট প্রশ্নোত্তর',
      faqs: [
        {
          q: 'আমি কি ৳৬০০/মাস প্ল্যান নেব নাকি কাস্টম প্যাকেজ?',
          a: 'দ্রুত সেলফ-সার্ভিস ওয়েবসাইটের জন্য ৳৬০০/৩০ দিন প্ল্যান নিন। কাস্টম ডিজাইন ও ইঞ্জিনিয়ারিং চাইলে এককালীন প্যাকেজ নির্বাচন করুন।',
        },
        {
          q: 'আপনারা কি আলাদাভাবে SEO এজেন্সি সার্ভিস বিক্রি করেন?',
          a: 'না। অন-পেজ ও টেকনিক্যাল SEO শুধুমাত্র ওয়েবসাইট ডেভেলপমেন্ট প্যাকেজের অংশ হিসেবে দেওয়া হয়।',
        },
      ],
      relatedHeading: 'আরও দেখুন',
      relatedLinks: [
        {
          label: 'সেলফ-সার্ভিস ওয়েবসাইট বিল্ডার (৳৬০০/মাস)',
          path: '/website-builder',
          description: 'কোনো আপফ্রন্ট ডেভেলপমেন্ট ফি ছাড়াই নিজেই চালু করুন।',
        },
        {
          label: 'AMAAS Technologies সম্পর্কে',
          path: '/about',
          description: 'খুলনার ফুলবাড়িগেট, কুয়েট-৯২০৩ ভিত্তিক আমাদের টিম সম্পর্কে জানুন।',
        },
      ],
    },
  },
];

export function getSaasLandingPage(slug: string): SaasLandingPageConfig | undefined {
  return SAAS_LANDING_PAGES.find((p) => p.slug === slug);
}

export function getLocalizedLanding(
  config: SaasLandingPageConfig,
  lang: SeoLanguage
): LocalizedLandingContent {
  return lang === 'bn' ? config.bn : config.en;
}
