import type { SeoLanguage } from './seoConfig';

export interface LegalSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface LocalizedLegalContent {
  seoTitle: string;
  seoDescription: string;
  eyebrow: string;
  h1: string;
  subtitle: string;
  reviewNoticeTitle: string;
  reviewNoticeBody: string;
  reviewItems: string[];
  sections: LegalSection[];
}

export interface LegalPageConfig {
  slug: '/privacy' | '/terms' | '/refund-policy';
  lastmod: string;
  en: LocalizedLegalContent;
  bn: LocalizedLegalContent;
}

export const LEGAL_PAGES: readonly LegalPageConfig[] = [
  {
    slug: '/privacy',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'Privacy Policy — GoAMAAS by AMAAS Technologies',
      seoDescription:
        'Read how GoAMAAS and AMAAS Technologies collect, store, protect, and delete merchant, customer, and website data across our SaaS platform.',
      eyebrow: 'Trust & Legal · Draft for Owner Review',
      h1: 'Privacy Policy',
      subtitle:
        'Operational summary of how GoAMAAS by AMAAS Technologies handles account, storefront, payment-verification, and customer data.',
      reviewNoticeTitle: 'Owner & Legal Counsel Review Required',
      reviewNoticeBody:
        'This policy accurately summarizes current GoAMAAS technical workflows, but must be reviewed and formally approved by AMAAS Technologies legal counsel prior to relying on it as a binding legal document.',
      reviewItems: [
        'Confirm exact governing jurisdiction, data-controller entity registration details, and official privacy contact email.',
        'Specify exact backup retention durations, breach notification timelines, and any applicable Bangladesh or international data-protection obligations.',
      ],
      sections: [
        {
          heading: '1. Who We Are',
          paragraphs: [
            'GoAMAAS is engineered and operated by AMAAS Technologies, located at Fulbarigate, KUET-9203, Khulna, Bangladesh (+8801605012812). This policy applies to www.amaas.xyz, app.amaas.xyz, and merchant storefronts hosted on GoAMAAS infrastructure.',
          ],
        },
        {
          heading: '2. Information We Process',
          paragraphs: [
            'When merchants create accounts or publish websites, and when shoppers submit orders or inquiries on a merchant storefront, the platform processes only the records required to operate those features:',
          ],
          bullets: [
            'Account & authentication information (such as name, email address, and session credentials managed via Supabase Auth / Google OAuth).',
            'Business & storefront data (brand name, subdomain, custom domain settings, product catalogs, blog posts, logos, hero banners, and uploaded media).',
            'Commerce & customer directory records (orders, delivery addresses, phone numbers, invoices, and customer inquiry submissions entered for merchant fulfillment).',
            'Manual payment verification records submitted for GoAMAAS subscriptions or packages (sender/reference metadata used to verify bKash, Nagad, or bank transfers).',
          ],
        },
        {
          heading: '3. How Data Is Used & Isolated',
          paragraphs: [
            'Merchant workspaces and tenant storefronts are logically isolated so each business accesses its own records. GoAMAAS does not sell merchant or customer lists to third-party advertisers.',
            'Third-party integrations configured by a merchant (such as Steadfast, Pathao, RedX, bKash, Nagad, WhatsApp Business, or Facebook Messenger) operate under those providers’ own privacy terms and require active merchant credentials.',
          ],
        },
        {
          heading: '4. Data Retention & Permanent Deletion',
          paragraphs: [
            'Active website configurations are preserved during active subscriptions and the 7-day grace period following expiry. When permanent website deletion is performed by an authorized platform administrator, exclusively owned database records and provably exclusive storage assets are removed through GoAMAAS’s fenced erasure workflow, while shared assets, required legal-retention records, and immutable backups are protected.',
          ],
        },
        {
          heading: '5. Contact for Privacy Questions',
          paragraphs: [
            'For data access, correction, or deletion inquiries, contact AMAAS Technologies at Fulbarigate, KUET-9203, Khulna, Bangladesh or call +8801605012812.',
          ],
        },
      ],
    },
    bn: {
      seoTitle: 'প্রাইভেসি পলিসি — GoAMAAS by AMAAS Technologies',
      seoDescription:
        'GoAMAAS প্ল্যাটফর্মে মার্চেন্ট, কাস্টমার ও ওয়েবসাইটের ডেটা কীভাবে সংগ্রহ, সংরক্ষণ ও মুছে ফেলা হয় তা জানুন।',
      eyebrow: 'ট্রাস্ট ও লিগ্যাল · মালিকের অনুমোদনের জন্য খসড়া',
      h1: 'প্রাইভেসি পলিসি',
      subtitle:
        'GoAMAAS by AMAAS Technologies কীভাবে অ্যাকাউন্ট, স্টোরফ্রন্ট, পেমেন্ট ভেরিফিকেশন ও কাস্টমার ডেটা পরিচালনা করে তার বাস্তবসম্মত সারসংক্ষেপ।',
      reviewNoticeTitle: 'মালিক ও আইনি পরামর্শকের অনুমোদন প্রয়োজন',
      reviewNoticeBody:
        'এই নীতিমালাটি বর্তমান প্রযুক্তিগত ব্যবস্থার ওপর ভিত্তি করে তৈরি। চূড়ান্ত আইনি দলিল হিসেবে প্রকাশের আগে AMAAS Technologies-এর আইনি পরামর্শকের অনুমোদন প্রয়োজন।',
      reviewItems: [
        'প্রতিষ্ঠানের নিবন্ধন তথ্য, প্রযোজ্য আইনগত এখতিয়ার ও অফিশিয়াল প্রাইভেসি ইমেইল নিশ্চিত করুন।',
        'ব্যাকআপ সংরক্ষণের সময়সীমা এবং ডেটা সুরক্ষা নোটিফিকেশন সময়কাল চূড়ান্ত করুন।',
      ],
      sections: [
        {
          heading: '১. আমাদের পরিচয়',
          paragraphs: [
            'GoAMAAS পরিচালনা করে AMAAS Technologies (ফুলবাড়িগেট, কুয়েট-৯২০৩, খুলনা, বাংলাদেশ; +8801605012812)।',
          ],
        },
        {
          heading: '২. যেসব তথ্য প্রক্রিয়া করা হয়',
          paragraphs: ['প্ল্যাটফর্মের সেবা প্রদানের জন্য প্রয়োজনীয় তথ্যসমূহ:'],
          bullets: [
            'অ্যাকাউন্ট ও অথেনটিকেশন তথ্য (নাম, ইমেইল ও Supabase Auth / Google OAuth সেশন)।',
            'ব্যবসা ও স্টোরফ্রন্ট তথ্য (ব্র্যান্ডের নাম, সাবডোমেইন, পণ্য, ব্লগ পোস্ট ও আপলোডকৃত ছবি)।',
            'অর্ডার ও কাস্টমার ডিরেক্টরি তথ্য (অর্ডার, ফোন নম্বর, ঠিকানা ও ইনভয়েস)।',
            'বিকাশ, নগদ বা ব্যাংক ট্রান্সফার যাচাইয়ের জন্য প্রদত্ত ম্যানুয়াল পেমেন্ট রেফারেন্স।',
          ],
        },
        {
          heading: '৩. ডেটা নিরাপত্তা ও মুছে ফেলা',
          paragraphs: [
            'প্রতিটি মার্চেন্ট ওয়ার্কস্পেস আলাদাভাবে সুরক্ষিত। GoAMAAS কোনো মার্চেন্ট বা কাস্টমারের ডেটা বিজ্ঞাপনদাতাদের কাছে বিক্রি করে না। স্থায়ী ওয়েবসাইট ডিলিশন অনুমোদিত অ্যাডমিন কর্তৃক নিরাপদ ইরেজার ওয়ার্কফ্লোর মাধ্যমে সম্পন্ন হয়।',
          ],
        },
        {
          heading: '৪. যোগাযোগ',
          paragraphs: [
            'ডেটা বা প্রাইভেসি সংক্রান্ত প্রশ্নের জন্য AMAAS Technologies-এ যোগাযোগ করুন: ফুলবাড়িগেট, কুয়েট-৯২০৩, খুলনা, বাংলাদেশ (+8801605012812)।',
          ],
        },
      ],
    },
  },
  {
    slug: '/terms',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'Terms of Service — GoAMAAS by AMAAS Technologies',
      seoDescription:
        'Review operational terms for the free GoAMAAS Merchant Dashboard, ৳600/30-day website hosting, AI automation packages, and custom web builds.',
      eyebrow: 'Trust & Legal · Draft for Owner Review',
      h1: 'Terms of Service',
      subtitle:
        'Key service terms describing how GoAMAAS accounts, websites, third-party integrations, and optional paid packages operate.',
      reviewNoticeTitle: 'Owner & Legal Counsel Review Required',
      reviewNoticeBody:
        'These operational terms reflect actual product rules in the GoAMAAS codebase. Final legal clauses (governing law, liability caps, indemnity, dispute resolution, and official notice addresses) require owner and legal counsel approval before publication as binding terms.',
      reviewItems: [
        'Approve governing law, court jurisdiction, limitation of liability, and acceptable-use enforcement rules.',
        'Confirm custom-website IP ownership transfer milestone and final payment schedule wording.',
      ],
      sections: [
        {
          heading: '1. Platform Services & Account Access',
          paragraphs: [
            'The core GoAMAAS Merchant Dashboard (products, inventory, orders, customer directory CRM, analytics, and COD landing pages) is provided free of monthly charge for registered merchants. Optional paid services include GoAMAAS Website hosting (৳600 per 30 days), managed AI Automation packages, and one-time Custom Website Development engagements.',
          ],
        },
        {
          heading: '2. Subdomains, Custom Domains & Billing Cycle',
          paragraphs: [
            'GoAMAAS Website subscriptions run on a 30-day billing period activated upon verified manual payment (bKash, Nagad, or bank transfer). A free businessname.amaas.xyz subdomain and GoAMAAS cloud hosting are included; optional custom domain registration and renewals are billed separately by the customer’s registrar.',
            'If a subscription reaches its end date without renewal, the website enters a 7-day grace period before going offline while website configuration and business data are preserved.',
          ],
        },
        {
          heading: '3. Third-Party Fees & Integrations',
          paragraphs: [
            'Courier parcel charges (Steadfast, Pathao, RedX), payment processing fees (bKash, Nagad, SSLCommerz, bank), Meta WhatsApp Business API / Messenger fees, external SMS gateway units, and external AI model consumption fees are billed directly by their respective providers and are not included in GoAMAAS fees.',
          ],
        },
        {
          heading: '4. AI Usage & Acceptable Use',
          paragraphs: [
            'GoAMAAS does not promise unlimited AI usage; automation and conversational workloads adhere to monthly rate limits and provider usage quotas. Merchants are responsible for the legality, accuracy, and intellectual property rights of all products, images, blog posts, and content published on their storefronts.',
          ],
        },
        {
          heading: '5. Custom Website Development Scope',
          paragraphs: [
            'One-time website development packages cover the stated page limits and listed deliverables. Custom e-commerce engines, complex API middleware, paid extensions, custom domain registration, and recurring third-party hosting costs outside the package scope are quoted separately.',
          ],
        },
      ],
    },
    bn: {
      seoTitle: 'ব্যবহারের শর্তাবলি — GoAMAAS by AMAAS Technologies',
      seoDescription:
        'ফ্রি মার্চেন্ট ড্যাশবোর্ড, ৳৬০০/৩০ দিনের ওয়েবসাইট হোস্টিং, AI অটোমেশন ও কাস্টম ওয়েবসাইট সেবার মূল শর্তাবলি।',
      eyebrow: 'ট্রাস্ট ও লিগ্যাল · মালিকের অনুমোদনের জন্য খসড়া',
      h1: 'ব্যবহারের শর্তাবলি (Terms of Service)',
      subtitle: 'GoAMAAS অ্যাকাউন্ট, ওয়েবসাইট, থার্ড-পার্টি ইন্টিগ্রেশন ও পেইড প্যাকেজ ব্যবহারের মূল নিয়মাবলি।',
      reviewNoticeTitle: 'মালিক ও আইনি পরামর্শকের অনুমোদন প্রয়োজন',
      reviewNoticeBody:
        'প্রযোজ্য আইন, দায়বদ্ধতার সীমা, বিরোধ নিষ্পত্তি ও কাস্টম ওয়েবসাইট মালিকানা হস্তান্তরের চূড়ান্ত আইনি ভাষা প্রকাশের আগে অনুমোদন করা প্রয়োজন।',
      reviewItems: [
        'প্রযোজ্য আইন, এখতিয়ার ও দায়সীমার ধারা চূড়ান্ত করুন।',
        'কাস্টম ওয়েবসাইটের সোর্স কোড হস্তান্তর ও পেমেন্ট মাইলস্টোন নিশ্চিত করুন।',
      ],
      sections: [
        {
          heading: '১. প্ল্যাটফর্ম সেবা',
          paragraphs: [
            'মূল মার্চেন্ট ড্যাশবোর্ড আজীবন ফ্রি। GoAMAAS Website (৳৬০০/৩০ দিন), AI অটোমেশন এবং কাস্টম ওয়েবসাইট ডেভেলপমেন্ট সম্পূর্ণ ঐচ্ছিক সেবা।',
          ],
        },
        {
          heading: '২. বিলিং চক্র ও গ্রেস পিরিয়ড',
          paragraphs: [
            'ওয়েবসাইট সাবস্ক্রিপশন ৩০ দিনের বিলিং চক্রে পরিচালিত হয় এবং মেয়াদ শেষে ৭ দিনের গ্রেস পিরিয়ড থাকে। কাস্টম ডোমেইন রেজিস্ট্রেশন ও রিনিউয়াল ফি আলাদাভাবে প্রযোজ্য।',
          ],
        },
        {
          heading: '৩. থার্ড-পার্টি চার্জ',
          paragraphs: [
            'কুরিয়ার চার্জ, পেমেন্ট গেটওয়ে ফি, Meta WhatsApp/Messenger চার্জ, SMS ও AI মডেল খরচ সংশ্লিষ্ট প্রোভাইডার সরাসরি বিল করে।',
          ],
        },
      ],
    },
  },
  {
    slug: '/refund-policy',
    lastmod: '2026-12-23',
    en: {
      seoTitle: 'Refund & Cancellation Policy — GoAMAAS',
      seoDescription:
        'Learn how cancellation, 7-day grace periods, and billing support work for GoAMAAS Website subscriptions, AI automation, and custom web builds.',
      eyebrow: 'Trust & Legal · Draft for Owner Review',
      h1: 'Refund & Cancellation Policy',
      subtitle:
        'Clear overview of current subscription cancellation, grace-period preservation, and billing review procedures — pending final refund eligibility terms from management.',
      reviewNoticeTitle: 'Owner Approval Required Before Finalizing Refund Terms',
      reviewNoticeBody:
        'GoAMAAS does not invent refund guarantees. The specific refund window, prorated refund eligibility, and setup-fee refund rules below must be explicitly decided and approved by AMAAS Technologies management before publication.',
      reviewItems: [
        'Define whether ৳600/30-day website subscriptions are refundable or non-refundable after activation.',
        'Specify cancellation/refund policy for one-time setup fees (AI automation) and milestone-based Custom Website Development projects.',
      ],
      sections: [
        {
          heading: '1. Free Merchant Dashboard',
          paragraphs: [
            'The core GoAMAAS Merchant Dashboard is ৳0/month forever, so no subscription fee or cancellation charge applies to core dashboard usage.',
          ],
        },
        {
          heading: '2. GoAMAAS Website Subscription (৳600 / 30 Days)',
          paragraphs: [
            'Subscriptions are billed on a 30-day manual renewal basis via verified bKash, Nagad, or bank transfer. You may choose not to renew at any time without penalty.',
            'If a subscription is not renewed, your website enters a 7-day grace period before going offline. Your website configuration and business data are preserved rather than immediately erased.',
          ],
        },
        {
          heading: '3. AI Automation & Custom Website Projects',
          paragraphs: [
            'Because managed AI automation setups and custom website development engagements involve scoped engineering labor, please confirm project deliverables, timelines, and refund/cancellation conditions in writing with AMAAS Technologies before submitting payment.',
          ],
        },
        {
          heading: '4. Billing Support & Payment Disputes',
          paragraphs: [
            'If you submitted a duplicate transfer or experienced a payment-verification issue, contact AMAAS Technologies directly at +8801605012812 or visit Fulbarigate, KUET-9203, Khulna, Bangladesh with your payment reference so our team can investigate.',
          ],
        },
      ],
    },
    bn: {
      seoTitle: 'রিফান্ড ও ক্যানসেলেশন পলিসি — GoAMAAS',
      seoDescription:
        'GoAMAAS ওয়েবসাইট সাবস্ক্রিপশন, AI অটোমেশন ও কাস্টম ওয়েবসাইট সেবার ক্যানসেলেশন ও গ্রেস পিরিয়ড সম্পর্কিত তথ্য।',
      eyebrow: 'ট্রাস্ট ও লিগ্যাল · মালিকের অনুমোদন প্রয়োজন',
      h1: 'রিফান্ড ও ক্যানসেলেশন পলিসি',
      subtitle:
        'সাবস্ক্রিপশন বন্ধ করা, ৭ দিনের গ্রেস পিরিয়ড এবং বিলিং সাপোর্ট সম্পর্কিত তথ্য।',
      reviewNoticeTitle: 'রিফান্ড নীতিমালা চূড়ান্ত করতে মালিকের অনুমোদন প্রয়োজন',
      reviewNoticeBody:
        'অ্যাক্টিভেশনের পর রিফান্ডের সময়সীমা ও শর্তাবলি AMAAS Technologies কর্তৃপক্ষের চূড়ান্ত অনুমোদনের পর যুক্ত করতে হবে।',
      reviewItems: [
        '৳৬০০/৩০ দিনের ওয়েবসাইট প্ল্যানের রিফান্ডযোগ্যতা নির্ধারণ করুন।',
        'অটোমেশন সেটআপ ফি ও কাস্টম ওয়েবসাইট মাইলস্টোন রিফান্ড শর্তাবলি চূড়ান্ত করুন।',
      ],
      sections: [
        {
          heading: '১. ফ্রি মার্চেন্ট ড্যাশবোর্ড',
          paragraphs: ['মূল মার্চেন্ট ড্যাশবোর্ড আজীবন ৳০, তাই কোনো চার্জ বা ক্যানসেলেশন ফি নেই।'],
        },
        {
          heading: '২. ওয়েবসাইট সাবস্ক্রিপশন (৳৬০০/৩০ দিন)',
          paragraphs: [
            'যেকোনো সময় রিনিউয়াল বন্ধ করা যাবে। মেয়াদ শেষে ৭ দিনের গ্রেস পিরিয়ড থাকবে এবং ডেটা সংরক্ষিত থাকবে।',
          ],
        },
        {
          heading: '৩. বিলিং সহায়তা',
          paragraphs: [
            'ডুপ্লিকেট পেমেন্ট বা ভেরিফিকেশন সংক্রান্ত সমস্যার জন্য পেমেন্ট রেফারেন্সসহ +8801605012812 নম্বরে যোগাযোগ করুন।',
          ],
        },
      ],
    },
  },
];

export function getLegalPage(slug: string): LegalPageConfig | undefined {
  return LEGAL_PAGES.find((p) => p.slug === slug);
}

export function getLocalizedLegal(
  config: LegalPageConfig,
  lang: SeoLanguage
): LocalizedLegalContent {
  return lang === 'bn' ? config.bn : config.en;
}
