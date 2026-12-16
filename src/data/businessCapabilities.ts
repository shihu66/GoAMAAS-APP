import {
  AIRecommendedBusinessConfig,
  BusinessAddonId,
  BusinessModuleId,
  BusinessNiche,
  CustomFieldDefinition,
  PublicBusinessWorkspaceConfig,
  Store,
  SubscribedWebsite,
  WebsiteSectionConfig,
  WebsiteSectionType,
} from '../types';

export type CommerceSpecialization = 'standard' | 'fashion' | 'grocery' | 'electronics';

export interface CapabilityNavItem {
  id: string;
  label: string;
  to: string;
  iconName:
    | 'LayoutDashboard'
    | 'Globe'
    | 'Package'
    | 'Tags'
    | 'ShoppingCart'
    | 'Boxes'
    | 'UtensilsCrossed'
    | 'CalendarCheck'
    | 'GraduationCap'
    | 'Building2'
    | 'BedDouble'
    | 'Wrench'
    | 'Briefcase'
    | 'Users'
    | 'BarChart3'
    | 'Newspaper'
    | 'SlidersHorizontal'
    | 'Wallet';
  badgeKey?: string;
}

export interface BusinessCapabilityDefinition {
  niche: BusinessNiche;
  label: string;
  group:
    | 'Commerce'
    | 'Food & Hospitality'
    | 'Services & Booking'
    | 'Education'
    | 'Property & Living'
    | 'Automotive'
    | 'Flexible';
  primaryModule: BusinessModuleId;
  commerceSpecialization?: CommerceSpecialization;
  defaultEnabledModules: BusinessModuleId[];
  defaultAddons: BusinessAddonId[];
  compatibleAddons: BusinessAddonId[];
  usesEcommerceProductsPrimary: boolean;
  supportsOnlineCart: boolean;
  supportsPaymentSettings: boolean;
  publicWorkflowKind:
    | 'cart_checkout'
    | 'restaurant_menu_reservation'
    | 'appointment_booking'
    | 'course_enrollment'
    | 'property_site_visit'
    | 'hotel_booking'
    | 'repair_booking'
    | 'custom_intake';
  itemSingularLabel: string;
  itemPluralLabel: string;
  primaryCtaDefault: string;
  defaultHeadlineTemplate: (name: string) => string;
  defaultSubheadline: string;
  defaultAboutTemplate: (name: string) => string;
  defaultSectionTypes: WebsiteSectionType[];
  overviewTitle: string;
  overviewSubtitle: string;
  setupChecklist: Array<{ id: string; label: string; to: string }>;
  workspaceTabs: Array<{ id: string; label: string; description: string }>;
}

const DEFAULT_SECTION_TITLES: Record<WebsiteSectionType, { title: string; subtitle: string }> = {
  hero: { title: 'Hero Banner', subtitle: 'Main first-impression banner & call to action' },
  banner: { title: 'Featured Highlight', subtitle: 'Seasonal announcement or offer banner' },
  about: { title: 'About Our Business', subtitle: 'Our story, mission & quality promise' },
  highlights: { title: 'Why Choose Us', subtitle: 'Key strengths & customer trust' },
  products: { title: 'Featured Catalog', subtitle: 'Browse items & place an order' },
  menu: { title: 'Our Menu', subtitle: 'Freshly prepared dishes & beverages' },
  reservations: { title: 'Reserve a Table', subtitle: 'Book dining seats in advance' },
  services: { title: 'Services & Packages', subtitle: 'Transparent pricing & durations' },
  staff: { title: 'Meet Our Team', subtitle: 'Experienced specialists ready to help' },
  courses: { title: 'Courses & Programs', subtitle: 'Structured learning & training tracks' },
  batches: { title: 'Upcoming Batches', subtitle: 'Schedules, seats & enrollment openings' },
  properties: { title: 'Property Listings', subtitle: 'Curated residential & commercial spaces' },
  agents: { title: 'Property Advisors', subtitle: 'Dedicated advisors for site visits' },
  rooms: { title: 'Rooms & Suites', subtitle: 'Comfortable stays with transparent rates' },
  doctors: { title: 'Doctors & Departments', subtitle: 'Consultation hours & booking support' },
  projects: { title: 'Featured Portfolio', subtitle: 'Recent client work & case studies' },
  vehicles: { title: 'Supported Vehicles & Services', subtitle: 'Diagnostics, servicing & repair care' },
  booking_form: { title: 'Book or Inquire Online', subtitle: 'Submit your request directly' },
  custom_section: { title: 'Featured Offerings', subtitle: 'Tailored modules & custom fields' },
  testimonials: { title: 'Client Reviews', subtitle: 'Verified feedback from customers' },
  faq: { title: 'Frequently Asked Questions', subtitle: 'Quick answers before you book' },
  contact: { title: 'Contact Details', subtitle: 'Reach out by phone, WhatsApp, or email' },
  location: { title: 'Find Us', subtitle: 'Address & visiting directions' },
  blog: { title: 'Journal & Updates', subtitle: 'Latest guides, stories & announcements' },
};

export const BUSINESS_CAPABILITY_REGISTRY: Record<BusinessNiche, BusinessCapabilityDefinition> = {
  ecommerce: {
    niche: 'ecommerce',
    label: 'Online Store & E-commerce',
    group: 'Commerce',
    primaryModule: 'commerce',
    commerceSpecialization: 'standard',
    defaultEnabledModules: ['commerce'],
    defaultAddons: ['online_store'],
    compatibleAddons: ['blog', 'custom_builder'],
    usesEcommerceProductsPrimary: true,
    supportsOnlineCart: true,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'cart_checkout',
    itemSingularLabel: 'Product',
    itemPluralLabel: 'Products',
    primaryCtaDefault: 'Shop Now',
    defaultHeadlineTemplate: (name) => `${name} — Quality Products Delivered Fast`,
    defaultSubheadline: 'Browse our curated catalog with nationwide delivery and easy checkout.',
    defaultAboutTemplate: (name) =>
      `${name} delivers trusted, quality-checked products directly to your doorstep with transparent pricing and responsive customer care.`,
    defaultSectionTypes: ['hero', 'highlights', 'products', 'about', 'testimonials', 'contact', 'location'],
    overviewTitle: 'Commerce Store Overview',
    overviewSubtitle: 'Track sales revenue, orders, catalog inventory, and online storefront traffic.',
    setupChecklist: [
      { id: 'products', label: 'Add your first products & stock levels', to: '/dashboard/products' },
      { id: 'payments', label: 'Configure delivery fees & payment methods', to: '/dashboard/payment-delivery' },
      { id: 'website', label: 'Customize storefront theme & publish', to: '/dashboard/website' },
    ],
    workspaceTabs: [
      { id: 'overview', label: 'Store Catalog', description: 'Manage product SKUs, pricing, and variants.' },
    ],
  },
  fashion: {
    niche: 'fashion',
    label: 'Clothing & Fashion',
    group: 'Commerce',
    primaryModule: 'commerce',
    commerceSpecialization: 'fashion',
    defaultEnabledModules: ['commerce'],
    defaultAddons: ['online_store'],
    compatibleAddons: ['blog', 'appointments', 'custom_builder'],
    usesEcommerceProductsPrimary: true,
    supportsOnlineCart: true,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'cart_checkout',
    itemSingularLabel: 'Apparel Item',
    itemPluralLabel: 'Collections & Apparel',
    primaryCtaDefault: 'Explore Collection',
    defaultHeadlineTemplate: (name) => `${name} — Crafted Apparel & Seasonal Collections`,
    defaultSubheadline: 'Tailored silhouettes, breathable fabrics, and curated seasonal drops with size guidance.',
    defaultAboutTemplate: (name) =>
      `${name} brings thoughtfully designed garments crafted with fine fabrics, balanced tailoring, and hassle-free exchanges.`,
    defaultSectionTypes: ['hero', 'banner', 'products', 'highlights', 'about', 'testimonials', 'contact'],
    overviewTitle: 'Fashion & Boutique Overview',
    overviewSubtitle: 'Manage seasonal collections, size availability, apparel orders, and lookbooks.',
    setupChecklist: [
      { id: 'apparel', label: 'Add apparel items with sizes & fabric notes', to: '/dashboard/products' },
      { id: 'payments', label: 'Set exchange policy & delivery zones', to: '/dashboard/payment-delivery' },
      { id: 'lookbook', label: 'Update lookbook hero & collections', to: '/dashboard/website' },
    ],
    workspaceTabs: [
      { id: 'catalog', label: 'Collections & Sizes', description: 'Size guides, seasonal drops, and return notes.' },
    ],
  },
  grocery: {
    niche: 'grocery',
    label: 'Grocery & Supermarket',
    group: 'Commerce',
    primaryModule: 'commerce',
    commerceSpecialization: 'grocery',
    defaultEnabledModules: ['commerce'],
    defaultAddons: ['online_store'],
    compatibleAddons: ['blog', 'custom_builder'],
    usesEcommerceProductsPrimary: true,
    supportsOnlineCart: true,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'cart_checkout',
    itemSingularLabel: 'Grocery Item',
    itemPluralLabel: 'Fresh & Pantry Items',
    primaryCtaDefault: 'Order Groceries',
    defaultHeadlineTemplate: (name) => `${name} — Fresh Groceries Delivered to Your Door`,
    defaultSubheadline: 'Daily farm-fresh produce, pantry staples, and household essentials with same-day zone delivery.',
    defaultAboutTemplate: (name) =>
      `${name} sources fresh daily produce, sealed pantry goods, and household staples inspected for freshness and accurate weights.`,
    defaultSectionTypes: ['hero', 'products', 'highlights', 'about', 'contact', 'location'],
    overviewTitle: 'Grocery & Supermarket Overview',
    overviewSubtitle: 'Monitor fast-moving daily essentials, weight/unit stock, expiry batches, and local deliveries.',
    setupChecklist: [
      { id: 'items', label: 'Add grocery essentials with weight & expiry details', to: '/dashboard/products' },
      { id: 'zones', label: 'Configure local delivery zones & minimum order', to: '/dashboard/payment-delivery' },
      { id: 'stock', label: 'Review low-stock daily replenish alerts', to: '/dashboard/inventory' },
    ],
    workspaceTabs: [
      { id: 'catalog', label: 'Freshness & Delivery Zones', description: 'Unit weights, expiry watch, and zone fees.' },
    ],
  },
  electronics: {
    niche: 'electronics',
    label: 'Electronics & Gadgets',
    group: 'Commerce',
    primaryModule: 'commerce',
    commerceSpecialization: 'electronics',
    defaultEnabledModules: ['commerce'],
    defaultAddons: ['online_store', 'appointments'],
    compatibleAddons: ['blog', 'appointments', 'custom_builder'],
    usesEcommerceProductsPrimary: true,
    supportsOnlineCart: true,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'cart_checkout',
    itemSingularLabel: 'Device / Gadget',
    itemPluralLabel: 'Devices & Specs',
    primaryCtaDefault: 'Browse Devices',
    defaultHeadlineTemplate: (name) => `${name} — Official Tech, Gadgets & Warranty Support`,
    defaultSubheadline: 'Verified hardware specifications, official warranty coverage, and dedicated post-purchase support.',
    defaultAboutTemplate: (name) =>
      `${name} supplies genuine electronics and accessories backed by transparent warranty terms and serial verification.`,
    defaultSectionTypes: ['hero', 'products', 'highlights', 'faq', 'about', 'contact', 'location'],
    overviewTitle: 'Electronics & Gadgets Overview',
    overviewSubtitle: 'Track hardware stock, warranty registrations, orders, and device repair inquiries.',
    setupChecklist: [
      { id: 'devices', label: 'List devices with specs & warranty terms', to: '/dashboard/products' },
      { id: 'payments', label: 'Enable verified checkout & courier terms', to: '/dashboard/payment-delivery' },
      { id: 'warranty', label: 'Configure warranty & repair request fields', to: '/dashboard/workspace' },
    ],
    workspaceTabs: [
      { id: 'warranty', label: 'Specs & Warranty Desk', description: 'Track warranty durations & repair requests.' },
    ],
  },
  restaurant: {
    niche: 'restaurant',
    label: 'Restaurant & Food Business',
    group: 'Food & Hospitality',
    primaryModule: 'restaurant',
    defaultEnabledModules: ['restaurant'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['blog', 'online_store', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: true,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'restaurant_menu_reservation',
    itemSingularLabel: 'Dish',
    itemPluralLabel: 'Menu Items',
    primaryCtaDefault: 'Explore Menu',
    defaultHeadlineTemplate: (name) => `${name} — Signature Flavors & Freshly Prepared Dining`,
    defaultSubheadline: 'Order freshly cooked dishes for delivery or pickup, or reserve a table for dine-in.',
    defaultAboutTemplate: (name) =>
      `${name} crafts signature dishes daily using fresh local ingredients, warm hospitality, and reliable kitchen timing.`,
    defaultSectionTypes: ['hero', 'menu', 'reservations', 'highlights', 'about', 'testimonials', 'contact', 'location'],
    overviewTitle: 'Restaurant & Kitchen Overview',
    overviewSubtitle: 'Manage your live menu, active kitchen ticket queue, table reservations, and pickup/delivery orders.',
    setupChecklist: [
      { id: 'menu', label: 'Publish dishes, dietary tags & add-ons', to: '/dashboard/workspace/menu' },
      { id: 'kitchen', label: 'Review active kitchen orders queue', to: '/dashboard/workspace/kitchen' },
      { id: 'tables', label: 'Manage upcoming table reservations', to: '/dashboard/workspace/reservations' },
    ],
    workspaceTabs: [
      { id: 'menu', label: 'Menu & Categories', description: 'Dishes, variants, dietary tags & live availability.' },
      { id: 'kitchen', label: 'Live Kitchen Queue', description: 'Received -> Preparing -> Ready -> Served/Dispatched.' },
      { id: 'reservations', label: 'Table Reservations', description: 'Dining slot bookings, party sizes & table status.' },
    ],
  },
  cafe: {
    niche: 'cafe',
    label: 'Café & Bakery',
    group: 'Food & Hospitality',
    primaryModule: 'restaurant',
    defaultEnabledModules: ['restaurant'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['blog', 'online_store', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: true,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'restaurant_menu_reservation',
    itemSingularLabel: 'Drink / Pastry',
    itemPluralLabel: 'Café Menu',
    primaryCtaDefault: 'View Café Menu',
    defaultHeadlineTemplate: (name) => `${name} — Specialty Coffee & Artisanal Bakes`,
    defaultSubheadline: 'Small-batch roasts, warm pastries, and table reservations ready when you arrive.',
    defaultAboutTemplate: (name) =>
      `${name} pairs freshly roasted coffee beans with daily baked pastries in a welcoming neighborhood space.`,
    defaultSectionTypes: ['hero', 'menu', 'reservations', 'about', 'contact', 'location'],
    overviewTitle: 'Café & Bakery Overview',
    overviewSubtitle: 'Run daily beverage & pastry availability, pickup queue tickets, and seating bookings.',
    setupChecklist: [
      { id: 'menu', label: 'Add coffee & pastry menu items', to: '/dashboard/workspace/menu' },
      { id: 'kitchen', label: 'Track pickup & prep queue tickets', to: '/dashboard/workspace/kitchen' },
      { id: 'reservations', label: 'Accept table & group seating bookings', to: '/dashboard/workspace/reservations' },
    ],
    workspaceTabs: [
      { id: 'menu', label: 'Menu & Bakes', description: 'Beverages, bakery stock toggle & add-ons.' },
      { id: 'kitchen', label: 'Order Prep Queue', description: 'Pickup and table service queue.' },
      { id: 'reservations', label: 'Seating Bookings', description: 'Table reservations & group slots.' },
    ],
  },
  salon: {
    niche: 'salon',
    label: 'Salon & Beauty',
    group: 'Services & Booking',
    primaryModule: 'booking',
    defaultEnabledModules: ['booking'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['online_store', 'blog', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'appointment_booking',
    itemSingularLabel: 'Treatment',
    itemPluralLabel: 'Services & Packages',
    primaryCtaDefault: 'Book Appointment',
    defaultHeadlineTemplate: (name) => `${name} — Hair, Skin & Bridal Care Studio`,
    defaultSubheadline: 'Choose your treatment, pick your preferred stylist, and book a convenient time slot.',
    defaultAboutTemplate: (name) =>
      `${name} offers personalized beauty, hair, and wellness sessions led by experienced stylists in a calm studio setting.`,
    defaultSectionTypes: ['hero', 'services', 'staff', 'booking_form', 'testimonials', 'about', 'contact', 'location'],
    overviewTitle: 'Salon & Appointments Overview',
    overviewSubtitle: 'Manage treatment duration & pricing, stylist schedules, and upcoming client appointments.',
    setupChecklist: [
      { id: 'services', label: 'Configure treatments, durations & prices', to: '/dashboard/workspace/services' },
      { id: 'staff', label: 'Add stylists & working hours', to: '/dashboard/workspace/staff' },
      { id: 'bookings', label: 'Confirm upcoming client appointments', to: '/dashboard/workspace/appointments' },
    ],
    workspaceTabs: [
      { id: 'appointments', label: 'Appointment Calendar', description: 'Pending, confirmed, in-service & completed bookings.' },
      { id: 'services', label: 'Services & Durations', description: 'Manage service catalog, pricing & duration.' },
      { id: 'staff', label: 'Stylists & Hours', description: 'Staff profiles, specialties & availability.' },
    ],
  },
  gym: {
    niche: 'gym',
    label: 'Gym & Fitness Studio',
    group: 'Services & Booking',
    primaryModule: 'booking',
    defaultEnabledModules: ['booking'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['online_store', 'blog', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'appointment_booking',
    itemSingularLabel: 'Plan / Session',
    itemPluralLabel: 'Memberships & Classes',
    primaryCtaDefault: 'Book Trial Session',
    defaultHeadlineTemplate: (name) => `${name} — Strength, Conditioning & Coaching`,
    defaultSubheadline: 'Flexible memberships, certified coaches, and scheduled personal training sessions.',
    defaultAboutTemplate: (name) =>
      `${name} helps members build lasting strength and consistency with dedicated trainers and structured programs.`,
    defaultSectionTypes: ['hero', 'services', 'staff', 'booking_form', 'about', 'contact', 'location'],
    overviewTitle: 'Fitness & Coaching Overview',
    overviewSubtitle: 'Coordinate membership packages, trainer rosters, and trial/coaching bookings.',
    setupChecklist: [
      { id: 'services', label: 'Set membership plans & PT rates', to: '/dashboard/workspace/services' },
      { id: 'staff', label: 'Publish coaches & studio hours', to: '/dashboard/workspace/staff' },
      { id: 'bookings', label: 'Review trial & training session bookings', to: '/dashboard/workspace/appointments' },
    ],
    workspaceTabs: [
      { id: 'appointments', label: 'Session Bookings', description: 'Trial passes & personal training bookings.' },
      { id: 'services', label: 'Plans & Training', description: 'Memberships and coaching sessions.' },
      { id: 'staff', label: 'Coaches & Hours', description: 'Trainer specialties and studio timings.' },
    ],
  },
  education: {
    niche: 'education',
    label: 'Education & Coaching',
    group: 'Education',
    primaryModule: 'education',
    defaultEnabledModules: ['education'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['blog', 'online_store', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'course_enrollment',
    itemSingularLabel: 'Course',
    itemPluralLabel: 'Courses & Batches',
    primaryCtaDefault: 'Enroll in a Course',
    defaultHeadlineTemplate: (name) => `${name} — Practical Courses & Guided Cohorts`,
    defaultSubheadline: 'Explore structured syllabi, live batch schedules, and reserve your seat online.',
    defaultAboutTemplate: (name) =>
      `${name} equips students with practical skills through small-cohort instruction, mentor feedback, and clear milestones.`,
    defaultSectionTypes: ['hero', 'courses', 'batches', 'staff', 'booking_form', 'about', 'faq', 'contact'],
    overviewTitle: 'Academy & Batches Overview',
    overviewSubtitle: 'Manage courses, active batches, student registrations, daily attendance, and tuition fees.',
    setupChecklist: [
      { id: 'courses', label: 'Publish courses & syllabus summaries', to: '/dashboard/workspace/courses' },
      { id: 'batches', label: 'Open cohort batches & seat limits', to: '/dashboard/workspace/batches' },
      { id: 'students', label: 'Track enrollments, attendance & fees', to: '/dashboard/workspace/students' },
    ],
    workspaceTabs: [
      { id: 'courses', label: 'Courses & Syllabus', description: 'Curriculum offerings, instructors & tuition fees.' },
      { id: 'batches', label: 'Batch Schedules', description: 'Live class timetables & seat capacity.' },
      { id: 'students', label: 'Students & Fees', description: 'Registrations, attendance logs & fee payment status.' },
    ],
  },
  real_estate: {
    niche: 'real_estate',
    label: 'Real Estate',
    group: 'Property & Living',
    primaryModule: 'real_estate',
    defaultEnabledModules: ['real_estate'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['blog', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: false,
    publicWorkflowKind: 'property_site_visit',
    itemSingularLabel: 'Property',
    itemPluralLabel: 'Properties & Units',
    primaryCtaDefault: 'Schedule a Site Visit',
    defaultHeadlineTemplate: (name) => `${name} — Verified Residential & Commercial Properties`,
    defaultSubheadline: 'Filter verified listings for sale or rent and schedule guided site visits with our advisors.',
    defaultAboutTemplate: (name) =>
      `${name} connects buyers, tenants, and investors with verified residential apartments, commercial floors, and land plots.`,
    defaultSectionTypes: ['hero', 'properties', 'agents', 'booking_form', 'about', 'testimonials', 'contact', 'location'],
    overviewTitle: 'Real Estate & Listings Overview',
    overviewSubtitle: 'Track available sale/rent listings, advisor assignments, site visit schedules, and buyer inquiries.',
    setupChecklist: [
      { id: 'properties', label: 'Add properties with specs, location & pricing', to: '/dashboard/workspace/properties' },
      { id: 'agents', label: 'Assign property advisors & specialties', to: '/dashboard/workspace/agents' },
      { id: 'visits', label: 'Confirm upcoming client site visits', to: '/dashboard/workspace/visits' },
    ],
    workspaceTabs: [
      { id: 'properties', label: 'Property Listings', description: 'Sale/rent units, bedrooms, area & status.' },
      { id: 'visits', label: 'Site Visits & Inquiries', description: 'Scheduled property tours & buyer leads.' },
      { id: 'agents', label: 'Agents Roster', description: 'Advisor profiles & contact routing.' },
    ],
  },
  hotel: {
    niche: 'hotel',
    label: 'Hotel & Accommodation',
    group: 'Property & Living',
    primaryModule: 'hospitality',
    defaultEnabledModules: ['hospitality'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['blog', 'online_store', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'hotel_booking',
    itemSingularLabel: 'Room / Suite',
    itemPluralLabel: 'Rooms & Suites',
    primaryCtaDefault: 'Book Your Stay',
    defaultHeadlineTemplate: (name) => `${name} — Restful Stays & Modern Hospitality`,
    defaultSubheadline: 'Check nightly room rates, explore amenities, and reserve your check-in dates directly.',
    defaultAboutTemplate: (name) =>
      `${name} offers thoughtfully appointed rooms, attentive front-desk service, and transparent direct reservation rates.`,
    defaultSectionTypes: ['hero', 'rooms', 'booking_form', 'highlights', 'about', 'testimonials', 'contact', 'location'],
    overviewTitle: 'Hotel & Reservations Overview',
    overviewSubtitle: 'Manage room inventory, check-in/check-out bookings, guest records, and stay payments.',
    setupChecklist: [
      { id: 'rooms', label: 'Configure room categories, units & nightly rates', to: '/dashboard/workspace/rooms' },
      { id: 'reservations', label: 'Track upcoming check-ins & active guests', to: '/dashboard/workspace/bookings' },
      { id: 'payments', label: 'Set deposit & payment instructions', to: '/dashboard/payment-delivery' },
    ],
    workspaceTabs: [
      { id: 'bookings', label: 'Reservations & Check-ins', description: 'Guest dates, check-in/out workflow & billing.' },
      { id: 'rooms', label: 'Room Inventory & Rates', description: 'Categories, amenities, nightly pricing & units.' },
    ],
  },
  clinic: {
    niche: 'clinic',
    label: 'Healthcare & Clinics',
    group: 'Services & Booking',
    primaryModule: 'healthcare',
    defaultEnabledModules: ['healthcare', 'booking'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['blog', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'appointment_booking',
    itemSingularLabel: 'Consultation / Visit',
    itemPluralLabel: 'Departments & Visits',
    primaryCtaDefault: 'Book Clinic Visit',
    defaultHeadlineTemplate: (name) => `${name} — Accessible Outpatient & Specialist Scheduling`,
    defaultSubheadline: 'View doctor visiting hours, department services, and request an in-clinic appointment slot.',
    defaultAboutTemplate: (name) =>
      `${name} provides organized outpatient scheduling, welcoming patient reception, and transparent consultation hours.`,
    defaultSectionTypes: ['hero', 'services', 'doctors', 'booking_form', 'about', 'faq', 'contact', 'location'],
    overviewTitle: 'Clinic Scheduling Overview',
    overviewSubtitle: 'Coordinate outpatient consultation types, doctor chamber hours, and reception appointment bookings.',
    setupChecklist: [
      { id: 'doctors', label: 'List doctor profiles, departments & chamber hours', to: '/dashboard/workspace/staff' },
      { id: 'services', label: 'Set consultation & visit fee schedule', to: '/dashboard/workspace/services' },
      { id: 'appointments', label: 'Manage patient appointment requests', to: '/dashboard/workspace/appointments' },
    ],
    workspaceTabs: [
      { id: 'appointments', label: 'Visit Schedule', description: 'Reception slots, check-ins & fee tracking (non-clinical).' },
      { id: 'services', label: 'Consultation Types', description: 'Departments, durations & visiting fees.' },
      { id: 'staff', label: 'Doctors & Chamber Hours', description: 'Practitioner specialties & weekly hours.' },
    ],
  },
  agency: {
    niche: 'agency',
    label: 'Professional Services & Agencies',
    group: 'Services & Booking',
    primaryModule: 'services',
    defaultEnabledModules: ['services'],
    defaultAddons: ['appointments', 'blog'],
    compatibleAddons: ['blog', 'online_store', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'appointment_booking',
    itemSingularLabel: 'Service Package',
    itemPluralLabel: 'Packages & Case Studies',
    primaryCtaDefault: 'Book Discovery Call',
    defaultHeadlineTemplate: (name) => `${name} — Strategy, Execution & Client Results`,
    defaultSubheadline: 'Explore service retainers, completed client case studies, and schedule a discovery call.',
    defaultAboutTemplate: (name) =>
      `${name} partners with growing organizations to deliver measurable outcomes across strategy, design, and operations.`,
    defaultSectionTypes: ['hero', 'services', 'projects', 'staff', 'booking_form', 'testimonials', 'contact'],
    overviewTitle: 'Agency & Client Operations Overview',
    overviewSubtitle: 'Manage service packages, active client projects, team capacity, and consultation bookings.',
    setupChecklist: [
      { id: 'services', label: 'Define service tiers & retainer pricing', to: '/dashboard/workspace/services' },
      { id: 'projects', label: 'Add portfolio case studies & milestones', to: '/dashboard/workspace/projects' },
      { id: 'appointments', label: 'Review discovery calls & client bookings', to: '/dashboard/workspace/appointments' },
    ],
    workspaceTabs: [
      { id: 'appointments', label: 'Consultations & Leads', description: 'Discovery calls & service requests.' },
      { id: 'projects', label: 'Projects & Portfolio', description: 'Active client work & showcase deliverables.' },
      { id: 'services', label: 'Service Packages', description: 'Retainers, scopes & pricing tiers.' },
      { id: 'staff', label: 'Team Profiles', description: 'Principals, specialists & advisory availability.' },
    ],
  },
  architecture: {
    niche: 'architecture',
    label: 'Architecture & Interior Studio',
    group: 'Services & Booking',
    primaryModule: 'services',
    defaultEnabledModules: ['services'],
    defaultAddons: ['appointments', 'blog'],
    compatibleAddons: ['blog', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: false,
    publicWorkflowKind: 'appointment_booking',
    itemSingularLabel: 'Design Package',
    itemPluralLabel: 'Projects & Packages',
    primaryCtaDefault: 'Book Design Consultation',
    defaultHeadlineTemplate: (name) => `${name} — Spatial Architecture & Interior Craft`,
    defaultSubheadline: 'Residential transformations, commercial interiors, and turnkey architectural planning.',
    defaultAboutTemplate: (name) =>
      `${name} delivers functional architectural concepts, interior detailing, and disciplined project supervision.`,
    defaultSectionTypes: ['hero', 'projects', 'services', 'staff', 'booking_form', 'contact'],
    overviewTitle: 'Architecture & Studio Overview',
    overviewSubtitle: 'Manage design packages, ongoing project phases, and client consultations.',
    setupChecklist: [
      { id: 'projects', label: 'Showcase completed residential & commercial spaces', to: '/dashboard/workspace/projects' },
      { id: 'services', label: 'Set consultation & turnkey design tiers', to: '/dashboard/workspace/services' },
      { id: 'appointments', label: 'Schedule discovery consultations', to: '/dashboard/workspace/appointments' },
    ],
    workspaceTabs: [
      { id: 'projects', label: 'Portfolio & Phases', description: 'Featured projects & delivery stages.' },
      { id: 'appointments', label: 'Consultations', description: 'Site & studio consultation bookings.' },
      { id: 'services', label: 'Design Packages', description: 'Architectural & interior service scopes.' },
    ],
  },
  portfolio: {
    niche: 'portfolio',
    label: 'Consultant & Executive Portfolio',
    group: 'Services & Booking',
    primaryModule: 'services',
    defaultEnabledModules: ['services'],
    defaultAddons: ['appointments', 'blog'],
    compatibleAddons: ['blog', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: false,
    publicWorkflowKind: 'appointment_booking',
    itemSingularLabel: 'Advisory Session',
    itemPluralLabel: 'Services & Work',
    primaryCtaDefault: 'Book Advisory Call',
    defaultHeadlineTemplate: (name) => `${name} — Independent Advisory & Selected Work`,
    defaultSubheadline: 'Review featured engagements, advisory packages, and reserve a direct 1-on-1 session.',
    defaultAboutTemplate: (name) =>
      `${name} brings hands-on execution, clear technical guidance, and dependable advisory support to every client engagement.`,
    defaultSectionTypes: ['hero', 'projects', 'services', 'booking_form', 'testimonials', 'contact'],
    overviewTitle: 'Advisory & Portfolio Overview',
    overviewSubtitle: 'Manage featured work, advisory rates, and upcoming consultation calls.',
    setupChecklist: [
      { id: 'projects', label: 'Curate featured case studies', to: '/dashboard/workspace/projects' },
      { id: 'services', label: 'Publish advisory session rates', to: '/dashboard/workspace/services' },
      { id: 'appointments', label: 'Track incoming booking slots', to: '/dashboard/workspace/appointments' },
    ],
    workspaceTabs: [
      { id: 'appointments', label: 'Bookings', description: '1-on-1 consultation calendar.' },
      { id: 'projects', label: 'Selected Work', description: 'Case studies & outcomes.' },
      { id: 'services', label: 'Advisory Offers', description: 'Session pricing & retainers.' },
    ],
  },
  automotive: {
    niche: 'automotive',
    label: 'Automotive & Repair',
    group: 'Automotive',
    primaryModule: 'automotive',
    defaultEnabledModules: ['automotive', 'booking'],
    defaultAddons: ['appointments'],
    compatibleAddons: ['online_store', 'blog', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'repair_booking',
    itemSingularLabel: 'Repair Service',
    itemPluralLabel: 'Garage Services & Jobs',
    primaryCtaDefault: 'Book Service Bay',
    defaultHeadlineTemplate: (name) => `${name} — Certified Auto Diagnostics & Repair`,
    defaultSubheadline: 'Scheduled vehicle maintenance, engine diagnostics, bodywork, and transparent service job tracking.',
    defaultAboutTemplate: (name) =>
      `${name} keeps vehicles reliable with skilled technicians, clear repair estimates, and scheduled service bays.`,
    defaultSectionTypes: ['hero', 'services', 'vehicles', 'staff', 'booking_form', 'about', 'contact', 'location'],
    overviewTitle: 'Garage & Service Bay Overview',
    overviewSubtitle: 'Track active vehicle repair jobs, bay appointments, technician assignments, and service rates.',
    setupChecklist: [
      { id: 'services', label: 'List vehicle repair & maintenance packages', to: '/dashboard/workspace/services' },
      { id: 'jobs', label: 'Manage active vehicle repair job cards', to: '/dashboard/workspace/jobs' },
      { id: 'staff', label: 'Publish technician team & garage hours', to: '/dashboard/workspace/staff' },
    ],
    workspaceTabs: [
      { id: 'jobs', label: 'Vehicle Repair Jobs', description: 'Checked-in -> Inspecting -> In Repair -> Ready.' },
      { id: 'appointments', label: 'Service Appointments', description: 'Upcoming customer bay reservations.' },
      { id: 'services', label: 'Repair Services', description: 'Diagnostics, AC, oil, detailing & rates.' },
      { id: 'staff', label: 'Technicians', description: 'Mechanics, specialists & bay hours.' },
    ],
  },
  other: {
    niche: 'other',
    label: 'General Business & Custom Builder',
    group: 'Flexible',
    primaryModule: 'general',
    defaultEnabledModules: ['general'],
    defaultAddons: ['custom_builder'],
    compatibleAddons: ['blog', 'online_store', 'appointments', 'custom_builder'],
    usesEcommerceProductsPrimary: false,
    supportsOnlineCart: false,
    supportsPaymentSettings: true,
    publicWorkflowKind: 'custom_intake',
    itemSingularLabel: 'Offering',
    itemPluralLabel: 'Custom Offerings & Forms',
    primaryCtaDefault: 'Submit Request',
    defaultHeadlineTemplate: (name) => `${name} — Tailored Solutions Built Around Your Needs`,
    defaultSubheadline: 'Configure custom sections, flexible intake forms, and workflows designed for your business model.',
    defaultAboutTemplate: (name) =>
      `${name} serves customers with structured offerings, responsive communication, and tailored service workflows.`,
    defaultSectionTypes: ['hero', 'custom_section', 'services', 'booking_form', 'about', 'faq', 'contact', 'location'],
    overviewTitle: 'Custom Business Overview',
    overviewSubtitle: 'Customize flexible offerings, dynamic intake fields, custom storefront sections, and submissions.',
    setupChecklist: [
      { id: 'builder', label: 'Design custom sections & intake form fields', to: '/dashboard/workspace/builder' },
      { id: 'submissions', label: 'Review incoming customer requests', to: '/dashboard/workspace/submissions' },
      { id: 'addons', label: 'Enable optional Blog or Store modules if needed', to: '/dashboard/website' },
    ],
    workspaceTabs: [
      { id: 'submissions', label: 'Customer Submissions', description: 'Requests & inquiries from custom storefront forms.' },
      { id: 'builder', label: 'Custom Sections & Fields', description: 'Configure dynamic sections, fields & workflow.' },
      { id: 'services', label: 'Offerings Catalog', description: 'Flexible services or packages.' },
    ],
  },
};

export const PRIMARY_12_BUSINESS_CATEGORIES: BusinessNiche[] = [
  'fashion',
  'restaurant',
  'grocery',
  'electronics',
  'salon',
  'education',
  'real_estate',
  'hotel',
  'clinic',
  'agency',
  'automotive',
  'other',
];

export function normalizeBusinessNiche(raw?: string | null): BusinessNiche {
  const value = (raw || '').trim().toLowerCase();
  if (value in BUSINESS_CAPABILITY_REGISTRY) {
    return value as BusinessNiche;
  }
  if (value.includes('restaurant') || value.includes('food') || value.includes('dining') || value.includes('catering')) {
    return 'restaurant';
  }
  if (value.includes('cafe') || value.includes('bakery') || value.includes('coffee')) {
    return 'cafe';
  }
  if (value.includes('fashion') || value.includes('cloth') || value.includes('apparel') || value.includes('boutique')) {
    return 'fashion';
  }
  if (value.includes('grocery') || value.includes('supermarket') || value.includes('mart') || value.includes('fresh')) {
    return 'grocery';
  }
  if (value.includes('electronic') || value.includes('gadget') || value.includes('mobile') || value.includes('laptop')) {
    return 'electronics';
  }
  if (value.includes('salon') || value.includes('beauty') || value.includes('spa') || value.includes('parlour')) {
    return 'salon';
  }
  if (value.includes('educat') || value.includes('coach') || value.includes('school') || value.includes('academy') || value.includes('course')) {
    return 'education';
  }
  if (value.includes('real estate') || value.includes('real_estate') || value.includes('property') || value.includes('apartment')) {
    return 'real_estate';
  }
  if (value.includes('hotel') || value.includes('resort') || value.includes('hostel') || value.includes('accommodation')) {
    return 'hotel';
  }
  if (value.includes('clinic') || value.includes('medical') || value.includes('dental') || value.includes('health')) {
    return 'clinic';
  }
  if (value.includes('auto') || value.includes('car') || value.includes('garage') || value.includes('mechanic') || value.includes('repair')) {
    return 'automotive';
  }
  if (value.includes('agency') || value.includes('consult') || value.includes('legal') || value.includes('accounting')) {
    return 'agency';
  }
  if (value.includes('architect') || value.includes('interior')) {
    return 'architecture';
  }
  if (value.includes('gym') || value.includes('fitness')) {
    return 'gym';
  }
  if (value.includes('portfolio') || value.includes('freelance')) {
    return 'portfolio';
  }
  if (value.includes('ecommerce') || value.includes('store') || value.includes('shop') || value.includes('retail')) {
    return 'ecommerce';
  }
  return 'other';
}

export function buildRecommendedSectionsForNiche(
  niche: BusinessNiche,
  customSections?: Array<{ type: WebsiteSectionType; title: string; subtitle?: string; enabled: boolean }>
): WebsiteSectionConfig[] {
  const def = BUSINESS_CAPABILITY_REGISTRY[niche] || BUSINESS_CAPABILITY_REGISTRY.other;
  if (customSections && customSections.length > 0) {
    return customSections.map((sec, idx) => ({
      id: `sec-${sec.type}-${idx + 1}`,
      type: sec.type,
      title: sec.title,
      subtitle: sec.subtitle || DEFAULT_SECTION_TITLES[sec.type]?.subtitle || '',
      enabled: sec.enabled,
      order: idx + 1,
    }));
  }
  return def.defaultSectionTypes.map((type, idx) => ({
    id: `sec-${type}-${idx + 1}`,
    type,
    title: DEFAULT_SECTION_TITLES[type]?.title || type,
    subtitle: DEFAULT_SECTION_TITLES[type]?.subtitle || '',
    enabled: true,
    order: idx + 1,
  }));
}

export function createDefaultBusinessWorkspace(
  niche: BusinessNiche,
  aiConfig?: AIRecommendedBusinessConfig | null,
  overrides?: Partial<PublicBusinessWorkspaceConfig>
): PublicBusinessWorkspaceConfig {
  const def = BUSINESS_CAPABILITY_REGISTRY[niche] || BUSINESS_CAPABILITY_REGISTRY.other;
  const baseModules = aiConfig?.recommendedModules?.length
    ? aiConfig.recommendedModules
    : def.defaultEnabledModules;
  const baseAddons = aiConfig?.recommendedAddons?.length
    ? aiConfig.recommendedAddons
    : def.defaultAddons;

  const base: PublicBusinessWorkspaceConfig = {
    primaryModule: aiConfig?.primaryModule || def.primaryModule,
    enabledModules: Array.from(new Set([def.primaryModule, ...baseModules])),
    enabledAddons: Array.from(new Set(baseAddons)),
    categorySettings: {
      ...(aiConfig?.categorySettings || {}),
    },
    customFields: aiConfig?.suggestedCustomFields || [],
    customBookingTitle:
      niche === 'restaurant' || niche === 'cafe'
        ? 'Reserve a Table'
        : niche === 'education'
          ? 'Enroll in a Batch'
          : niche === 'real_estate'
            ? 'Book a Property Site Visit'
            : niche === 'hotel'
              ? 'Reserve a Room'
              : niche === 'automotive'
                ? 'Schedule Vehicle Service'
                : niche === 'other'
                  ? 'Submit Your Request'
                  : 'Book an Appointment',
    customBookingSubmitLabel: def.primaryCtaDefault,
    aiSummary: aiConfig?.rationale,
    updatedAt: new Date().toISOString(),
  };

  // Seed authentic domain-specific starter entities cleanly per module
  if (base.primaryModule === 'restaurant') {
    const starterDishes =
      aiConfig?.starterItems?.length
        ? aiConfig.starterItems.map((it, idx) => ({
            id: `menu-${idx + 1}`,
            name: it.name,
            category: it.category || 'Chef Specials',
            price: it.price || 450,
            description: it.description,
            dietaryTags: ['halal'] as const,
            prepTimeMinutes: 20,
            available: true,
            variants: [
              { id: 'v-reg', name: 'Regular', priceDelta: 0 },
              { id: 'v-lg', name: 'Family Portion', priceDelta: 220 },
            ],
            addons: [{ id: 'a-drink', name: 'Chilled Mint Lemonade', priceDelta: 120 }],
          }))
        : [
            {
              id: 'menu-1',
              name: niche === 'cafe' ? 'Single Origin Pour-Over' : 'Signature Charcoal Chicken Platter',
              category: niche === 'cafe' ? 'Coffee & Drinks' : 'Main Course',
              price: niche === 'cafe' ? 320 : 680,
              description:
                niche === 'cafe'
                  ? 'Freshly ground medium-roast Arabica brewed to order.'
                  : 'Herb-marinated quarter chicken served with garlic naan and house dip.',
              dietaryTags: ['halal', 'chef_special'] as Array<'halal' | 'chef_special'>,
              prepTimeMinutes: niche === 'cafe' ? 8 : 22,
              available: true,
              variants: [
                { id: 'v-reg', name: 'Regular', priceDelta: 0 },
                { id: 'v-lg', name: 'Large', priceDelta: 180 },
              ],
              addons: [{ id: 'a-extra', name: 'Extra House Sauce', priceDelta: 60 }],
            },
            {
              id: 'menu-2',
              name: niche === 'cafe' ? 'Butter Almond Croissant' : 'Smoked Beef Tehari Bowl',
              category: niche === 'cafe' ? 'Fresh Bakery' : 'Rice & Biryani',
              price: niche === 'cafe' ? 280 : 540,
              description:
                niche === 'cafe'
                  ? 'Flaky laminated French pastry baked fresh every morning.'
                  : 'Fragrant chinigura rice simmered with tender spiced beef.',
              dietaryTags: ['halal'] as Array<'halal'>,
              prepTimeMinutes: niche === 'cafe' ? 5 : 18,
              available: true,
            },
          ];
    base.menuItems = starterDishes as PublicBusinessWorkspaceConfig['menuItems'];
    base.categorySettings = {
      cuisineType: niche === 'cafe' ? 'Specialty Coffee & Bakery' : 'Grill, Mughlai & Contemporary Dining',
      openingHours: '11:00 AM – 11:00 PM Daily',
      tableCount: '14 Tables',
      deliveryAvailable: 'Direct Delivery & Pickup Ready',
      ...base.categorySettings,
    };
  }

  if (
    base.primaryModule === 'booking' ||
    base.primaryModule === 'healthcare' ||
    base.primaryModule === 'automotive' ||
    base.primaryModule === 'services' ||
    base.primaryModule === 'general'
  ) {
    base.serviceOfferings = aiConfig?.starterItems?.length
      ? aiConfig.starterItems.map((it, idx) => ({
          id: `srv-${idx + 1}`,
          name: it.name,
          category: it.category || 'Core Services',
          durationMinutes: it.durationMinutes || 45,
          price: it.price || 1200,
          description: it.description,
          available: true,
        }))
      : niche === 'salon'
        ? [
            {
              id: 'srv-1',
              name: 'Signature Haircut & Blow-Dry Styling',
              category: 'Hair Care',
              durationMinutes: 45,
              price: 1200,
              description: 'Consultation, precision wash & cut, and finishing blow-dry.',
              available: true,
            },
            {
              id: 'srv-2',
              name: 'Hydrating Botanical Facial',
              category: 'Skin Wellness',
              durationMinutes: 60,
              price: 2500,
              description: 'Gentle exfoliation, botanical mask, and relaxing facial massage.',
              available: true,
            },
          ]
        : niche === 'clinic'
          ? [
              {
                id: 'srv-1',
                name: 'General Outpatient Consultation',
                category: 'Consultation',
                durationMinutes: 20,
                price: 1000,
                description: 'Scheduled in-clinic chamber visit with a senior specialist.',
                available: true,
              },
              {
                id: 'srv-2',
                name: 'Routine Dental Checkup & Scaling',
                category: 'Dental Care',
                durationMinutes: 40,
                price: 1800,
                description: 'Scheduled chair appointment and routine oral hygiene cleaning.',
                available: true,
              },
            ]
          : niche === 'automotive'
            ? [
                {
                  id: 'srv-1',
                  name: 'Full Synthetic Oil & Filter Service',
                  category: 'Routine Maintenance',
                  durationMinutes: 60,
                  price: 3800,
                  description: 'Engine oil flush, OEM filter replacement, and 24-point safety check.',
                  available: true,
                },
                {
                  id: 'srv-2',
                  name: 'OBD-II Computer Diagnostics & AC Service',
                  category: 'Diagnostics',
                  durationMinutes: 90,
                  price: 2400,
                  description: 'Full sensor scan, cooling pressure check, and cabin filter inspection.',
                  available: true,
                },
              ]
            : [
                {
                  id: 'srv-1',
                  name: niche === 'gym' ? '1-on-1 Personal Coaching Session' : 'Strategy & Project Discovery Call',
                  category: 'Core Offering',
                  durationMinutes: 45,
                  price: 2000,
                  description: 'Dedicated session tailored to your goals with actionable deliverables.',
                  available: true,
                },
              ];

    base.staffProfiles =
      niche === 'clinic'
        ? [
            {
              id: 'staff-1',
              name: 'Dr. Farhana Rahman',
              roleTitle: 'Senior Dental Specialist',
              specialty: 'Restorative & Preventive Care',
              workingDays: ['Sat', 'Sun', 'Tue', 'Thu'],
              workingHours: '4:00 PM – 9:00 PM',
              available: true,
            },
          ]
        : niche === 'automotive'
          ? [
              {
                id: 'staff-1',
                name: 'Kamrul Hasan',
                roleTitle: 'Lead Diagnostic Technician',
                specialty: 'Japanese & Hybrid Sedans/SUVs',
                workingDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'],
                workingHours: '9:30 AM – 8:00 PM',
                available: true,
              },
            ]
          : [
              {
                id: 'staff-1',
                name: niche === 'salon' ? 'Nadia Karim' : 'Tariq Mahmud',
                roleTitle: niche === 'salon' ? 'Creative Director & Stylist' : 'Principal Specialist',
                specialty: niche === 'salon' ? 'Hair Styling & Bridal Care' : 'Client Advisory & Delivery',
                workingDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'],
                workingHours: '10:30 AM – 8:30 PM',
                available: true,
              },
            ];
  }

  if (base.primaryModule === 'automotive') {
    base.vehicleTypesSupported = ['Sedan', 'SUV / Crossover', 'Hybrid', 'Pickup & Van', 'Motorcycle'];
  }

  if (base.primaryModule === 'services') {
    base.agencyProjects = [
      {
        id: 'proj-1',
        title: niche === 'architecture' ? 'Modern Courtyard Residence — Uttara' : 'Multi-Channel Brand & Growth Launch',
        clientCategory: niche === 'architecture' ? 'Residential Interior' : 'Growth & Digital',
        summary:
          niche === 'architecture'
            ? '3,200 sqft interior architecture featuring natural oak joinery and daylight courtyards.'
            : 'Complete identity redesign, conversion storefront, and retention campaign rollout.',
        deliverables:
          niche === 'architecture' ? ['3D Renders', 'Material Board', 'Site Supervision'] : ['Brand Kit', 'Web Platform', 'Ad Funnel'],
        status: 'completed',
      },
    ];
  }

  if (base.primaryModule === 'education') {
    base.courses = aiConfig?.starterItems?.length
      ? aiConfig.starterItems.map((it, idx) => ({
          id: `course-${idx + 1}`,
          title: it.name,
          category: it.category || 'Core Cohort',
          durationLabel: '8 Weeks',
          feeAmount: it.price || 6500,
          syllabusSummary: it.description,
          instructorName: 'Lead Instructor',
          mode: 'hybrid' as const,
          available: true,
        }))
      : [
          {
            id: 'course-1',
            title: 'Applied English & IELTS Intensive',
            category: 'Language & Test Prep',
            durationLabel: '10 Weeks',
            feeAmount: 7500,
            syllabusSummary: 'Reading, listening, speaking mock labs, and weekly writing evaluations.',
            instructorName: 'Sadia Afrin',
            mode: 'hybrid',
            available: true,
          },
          {
            id: 'course-2',
            title: 'Full-Stack Web Engineering Cohort',
            category: 'Tech & Career',
            durationLabel: '12 Weeks',
            feeAmount: 12000,
            syllabusSummary: 'TypeScript, React, SQL databases, and 3 real portfolio deployments.',
            instructorName: 'Rafiqul Islam',
            mode: 'online',
            available: true,
          },
        ];
    base.batches = [
      {
        id: 'batch-1',
        courseId: base.courses[0].id,
        courseTitle: base.courses[0].title,
        batchName: 'Evening Cohort — Batch 14',
        scheduleLabel: 'Sun, Tue & Thu · 7:00 PM – 8:30 PM',
        startDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        seatsTotal: 25,
        seatsEnrolled: 14,
        instructorName: base.courses[0].instructorName,
        status: 'open',
      },
    ];
  }

  if (base.primaryModule === 'real_estate') {
    base.properties = [
      {
        id: 'prop-1',
        title: 'Sunlit 3-Bedroom Lakeview Residence',
        listingType: 'sale',
        propertyType: 'apartment',
        price: 28500000,
        priceLabel: '৳2.85 Cr',
        location: 'Banani, Dhaka',
        areaSqft: 2250,
        bedrooms: 3,
        bathrooms: 3,
        description: 'South-facing corner apartment with dedicated parking and 24/7 security.',
        agentId: 'agent-1',
        agentName: 'Arif Chowdhury',
        status: 'available',
        featured: true,
      },
      {
        id: 'prop-2',
        title: 'Plug & Play Corporate Office Floor',
        listingType: 'rent',
        propertyType: 'commercial',
        price: 165000,
        priceLabel: '৳1.65L / month',
        location: 'Gulshan Avenue, Dhaka',
        areaSqft: 1900,
        bedrooms: 0,
        bathrooms: 2,
        description: 'Glass-partitioned boardroom, fiber backbone, and reception lobby ready for move-in.',
        agentId: 'agent-1',
        agentName: 'Arif Chowdhury',
        status: 'available',
        featured: false,
      },
    ];
    base.agents = [
      {
        id: 'agent-1',
        name: 'Arif Chowdhury',
        title: 'Senior Property Advisor',
        specialty: 'Gulshan, Banani & Baridhara Residential',
        publicContactLabel: 'Site Visits Sat–Thu',
        activeListingsCount: 8,
      },
    ];
  }

  if (base.primaryModule === 'hospitality') {
    base.hotelRooms = [
      {
        id: 'room-1',
        name: 'Deluxe King Suite',
        roomType: 'Deluxe Suite',
        nightlyRate: 6800,
        maxGuests: 2,
        bedConfig: '1 King Bed · City Balcony',
        amenities: ['Breakfast Included', 'High-Speed Wi-Fi', 'Airport Pickup Option', 'Climate Control'],
        description: 'Quiet upper-floor suite with workspace, espresso bar, and rain shower.',
        totalUnits: 6,
        available: true,
      },
      {
        id: 'room-2',
        name: 'Family Executive Two-Room Suite',
        roomType: 'Family Suite',
        nightlyRate: 10500,
        maxGuests: 4,
        bedConfig: '1 King + 2 Twin Beds',
        amenities: ['Breakfast Included', 'Living Lounge', 'Wi-Fi', '24h Room Service'],
        description: 'Connected family accommodation ideal for longer stays and leisure guests.',
        totalUnits: 4,
        available: true,
      },
    ];
  }

  if (base.primaryModule === 'general' || baseAddons.includes('custom_builder')) {
    base.customFields = base.customFields.length
      ? base.customFields
      : ([
          {
            id: 'cf-1',
            key: 'preferredDate',
            label: 'Preferred Date',
            type: 'date',
            required: false,
            appliesTo: 'booking_form',
          },
          {
            id: 'cf-2',
            key: 'serviceRequirement',
            label: 'Requirement Summary',
            type: 'textarea',
            required: true,
            appliesTo: 'booking_form',
            placeholder: 'Tell us what you need help with...',
          },
        ] as CustomFieldDefinition[]);
    base.customSections = [
      {
        id: 'csec-1',
        title: 'Featured Capabilities & Offerings',
        subtitle: 'Tailor these blocks in your Custom Business Builder anytime.',
        layout: 'grid',
        items: [
          {
            id: 'csi-1',
            title: 'Core Service Package',
            subtitle: 'Custom Scope',
            meta: 'Starting ৳2,500',
            description: 'Adaptable offering configured with your own fields and intake form.',
          },
          {
            id: 'csi-2',
            title: 'Dedicated Consultation',
            subtitle: '1-on-1 Assessment',
            meta: 'By Request',
            description: 'Direct scheduling and tailored quotation workflow.',
          },
        ],
      },
    ];
  }

  if (overrides) {
    return {
      ...base,
      ...overrides,
      categorySettings: {
        ...base.categorySettings,
        ...(overrides.categorySettings || {}),
      },
    };
  }
  return base;
}

export interface ResolvedBusinessCapabilities {
  niche: BusinessNiche;
  definition: BusinessCapabilityDefinition;
  workspace: PublicBusinessWorkspaceConfig;
  primaryModule: BusinessModuleId;
  enabledModules: Set<BusinessModuleId>;
  enabledAddons: Set<BusinessAddonId>;
  commerceSpecialization: CommerceSpecialization;
  showEcommerceNav: boolean;
  showInventoryNav: boolean;
  showBlogNav: boolean;
  showPaymentDeliveryNav: boolean;
  showWorkspaceModuleNav: boolean;
  primaryWorkspacePath: string;
  navItems: CapabilityNavItem[];
  mobilePrimaryTabs: CapabilityNavItem[];
  allWorkspacesTabs: Array<{ id: string; label: string; description: string }>;
}

export function resolveBusinessCapabilities(
  website?: SubscribedWebsite | null,
  activeStore?: Store | null
): ResolvedBusinessCapabilities {
  const niche = normalizeBusinessNiche(website?.niche || activeStore?.category || 'ecommerce');
  const definition = BUSINESS_CAPABILITY_REGISTRY[niche] || BUSINESS_CAPABILITY_REGISTRY.other;

  const existingWorkspace = website?.businessWorkspace;
  const workspace = existingWorkspace
    ? {
        ...createDefaultBusinessWorkspace(niche),
        ...existingWorkspace,
        primaryModule: existingWorkspace.primaryModule || definition.primaryModule,
        enabledModules: existingWorkspace.enabledModules?.length
          ? existingWorkspace.enabledModules
          : definition.defaultEnabledModules,
        enabledAddons: existingWorkspace.enabledAddons ?? definition.defaultAddons,
      }
    : createDefaultBusinessWorkspace(niche);

  // Sync explicit blog setting if website.blogConfig toggles blog on/off
  const enabledAddons = new Set<BusinessAddonId>(workspace.enabledAddons || []);
  if (website?.blogConfig?.enabled && !website?.blogConfig?.explicitlyDisabled) {
    enabledAddons.add('blog');
  } else if (website?.blogConfig?.explicitlyDisabled) {
    enabledAddons.delete('blog');
  }

  const enabledModules = new Set<BusinessModuleId>([
    workspace.primaryModule,
    ...(workspace.enabledModules || []),
  ]);

  const commerceSpecialization: CommerceSpecialization = definition.commerceSpecialization || 'standard';
  const showEcommerceNav =
    definition.usesEcommerceProductsPrimary ||
    enabledModules.has('commerce') ||
    enabledAddons.has('online_store');
  const showInventoryNav = showEcommerceNav;
  const showBlogNav = enabledAddons.has('blog') || Boolean(website?.blogConfig?.enabled);
  const showPaymentDeliveryNav =
    definition.supportsPaymentSettings ||
    showEcommerceNav ||
    enabledModules.has('restaurant') ||
    enabledModules.has('booking') ||
    enabledModules.has('education') ||
    enabledModules.has('hospitality');

  const showWorkspaceModuleNav = !definition.usesEcommerceProductsPrimary || enabledAddons.has('custom_builder');

  const navItems: CapabilityNavItem[] = [
    { id: 'overview', label: 'Overview', to: '/dashboard', iconName: 'LayoutDashboard' },
    { id: 'website', label: 'My Website', to: '/dashboard/website', iconName: 'Globe' },
  ];

  // Primary Business-Type Workspace Routes
  if (workspace.primaryModule === 'restaurant' || enabledModules.has('restaurant')) {
    navItems.push(
      { id: 'rest-menu', label: 'Menu & Kitchen', to: '/dashboard/workspace/menu', iconName: 'UtensilsCrossed' },
      { id: 'rest-reservations', label: 'Reservations', to: '/dashboard/workspace/reservations', iconName: 'CalendarCheck' }
    );
  }
  if (
    workspace.primaryModule === 'booking' ||
    workspace.primaryModule === 'healthcare' ||
    (enabledModules.has('booking') && workspace.primaryModule !== 'automotive')
  ) {
    navItems.push(
      {
        id: 'booking-appointments',
        label: niche === 'clinic' ? 'Visit Schedule' : 'Appointments',
        to: '/dashboard/workspace/appointments',
        iconName: 'CalendarCheck',
      },
      {
        id: 'booking-services',
        label: niche === 'clinic' ? 'Doctors & Visits' : 'Services & Staff',
        to: '/dashboard/workspace/services',
        iconName: 'Briefcase',
      }
    );
  }
  if (workspace.primaryModule === 'education' || enabledModules.has('education')) {
    navItems.push(
      { id: 'edu-courses', label: 'Courses & Batches', to: '/dashboard/workspace/courses', iconName: 'GraduationCap' },
      { id: 'edu-students', label: 'Students & Fees', to: '/dashboard/workspace/students', iconName: 'Users' }
    );
  }
  if (workspace.primaryModule === 'real_estate' || enabledModules.has('real_estate')) {
    navItems.push(
      { id: 're-properties', label: 'Properties', to: '/dashboard/workspace/properties', iconName: 'Building2' },
      { id: 're-visits', label: 'Site Visits', to: '/dashboard/workspace/visits', iconName: 'CalendarCheck' }
    );
  }
  if (workspace.primaryModule === 'hospitality' || enabledModules.has('hospitality')) {
    navItems.push(
      { id: 'hotel-bookings', label: 'Room Bookings', to: '/dashboard/workspace/bookings', iconName: 'CalendarCheck' },
      { id: 'hotel-rooms', label: 'Rooms & Rates', to: '/dashboard/workspace/rooms', iconName: 'BedDouble' }
    );
  }
  if (workspace.primaryModule === 'automotive' || enabledModules.has('automotive')) {
    navItems.push(
      { id: 'auto-jobs', label: 'Repair Jobs', to: '/dashboard/workspace/jobs', iconName: 'Wrench' },
      { id: 'auto-appointments', label: 'Bay Bookings', to: '/dashboard/workspace/appointments', iconName: 'CalendarCheck' }
    );
  }
  if (workspace.primaryModule === 'services' || enabledModules.has('services')) {
    navItems.push(
      { id: 'srv-appointments', label: 'Consultations', to: '/dashboard/workspace/appointments', iconName: 'CalendarCheck' },
      { id: 'srv-projects', label: 'Projects & Packages', to: '/dashboard/workspace/projects', iconName: 'Briefcase' }
    );
  }
  if (
    workspace.primaryModule === 'general' ||
    enabledAddons.has('custom_builder') ||
    (workspace.primaryModule === 'commerce' && commerceSpecialization === 'electronics')
  ) {
    navItems.push({
      id: 'custom-builder',
      label:
        workspace.primaryModule === 'commerce' && commerceSpecialization === 'electronics'
          ? 'Warranty & Requests'
          : 'Custom Builder',
      to: '/dashboard/workspace/builder',
      iconName: 'SlidersHorizontal',
    });
  }

  // Optional / Primary E-Commerce Routes (Only shown for commerce or when online_store add-on is enabled!)
  if (showEcommerceNav) {
    navItems.push(
      {
        id: 'products',
        label:
          commerceSpecialization === 'fashion'
            ? 'Apparel'
            : commerceSpecialization === 'grocery'
              ? 'Grocery Items'
              : commerceSpecialization === 'electronics'
                ? 'Devices'
                : 'Products',
        to: '/dashboard/products',
        iconName: 'Package',
      },
      {
        id: 'product-categories',
        label: 'Product Categories',
        to: '/dashboard/categories',
        iconName: 'Tags',
      },
      { id: 'orders', label: 'Orders', to: '/dashboard/orders', iconName: 'ShoppingCart' },
      { id: 'inventory', label: 'Stock', to: '/dashboard/inventory', iconName: 'Boxes' }
    );
  }

  // Universal Shared Core CRM & Analytics & Conditional Blog / Payment
  navItems.push({
    id: 'customers',
    label:
      workspace.primaryModule === 'education'
        ? 'Contacts'
        : workspace.primaryModule === 'hospitality'
          ? 'Guests'
          : niche === 'clinic' || workspace.primaryModule === 'healthcare'
            ? 'Patients'
            : 'Customers',
    to: '/dashboard/customers',
    iconName: 'Users',
  });

  if (showBlogNav) {
    navItems.push({ id: 'blog', label: 'Blog & Articles', to: '/dashboard/blog', iconName: 'Newspaper' });
  }

  navItems.push({ id: 'analytics', label: 'Analytics', to: '/dashboard/analytics', iconName: 'BarChart3' });

  if (showPaymentDeliveryNav) {
    navItems.push({
      id: 'payment-delivery',
      label: showEcommerceNav || workspace.primaryModule === 'restaurant' ? 'Payment & Delivery' : 'Payments',
      to: '/dashboard/payment-delivery',
      iconName: 'Wallet',
    });
  }

  const firstWorkspaceNav = navItems.find((item) => item.to.startsWith('/dashboard/workspace'));
  const primaryWorkspacePath = firstWorkspaceNav ? firstWorkspaceNav.to : '/dashboard/products';

  // Mobile quick bottom tabs (Overview + Website + 2 highest-priority domain items)
  const domainQuickTabs = navItems
    .filter((item) => item.id !== 'overview' && item.id !== 'website' && item.id !== 'product-categories')
    .slice(0, 2);
  const mobilePrimaryTabs = [navItems[0], navItems[1], ...domainQuickTabs];

  return {
    niche,
    definition,
    workspace,
    primaryModule: workspace.primaryModule,
    enabledModules,
    enabledAddons,
    commerceSpecialization,
    showEcommerceNav,
    showInventoryNav,
    showBlogNav,
    showPaymentDeliveryNav,
    showWorkspaceModuleNav,
    primaryWorkspacePath,
    navItems,
    mobilePrimaryTabs,
    allWorkspacesTabs: definition.workspaceTabs,
  };
}

export function isStorefrontOrderable(website?: SubscribedWebsite | null): boolean {
  if (!website) return true;
  const caps = resolveBusinessCapabilities(website, null);
  return caps.definition.supportsOnlineCart || caps.enabledAddons.has('online_store');
}

export function sanitizePublicBusinessWorkspace(
  raw: unknown
): PublicBusinessWorkspaceConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, any>;
  // Explicitly construct only public-safe catalog, staff, rooms, properties, courses, and custom section keys.
  // Never copy private operational record arrays or PII queues into public storefront payloads.
  const sanitized: PublicBusinessWorkspaceConfig = {
    primaryModule: (typeof obj.primaryModule === 'string' ? obj.primaryModule : 'commerce') as BusinessModuleId,
    enabledModules: Array.isArray(obj.enabledModules) ? obj.enabledModules.slice(0, 12) : ['commerce'],
    enabledAddons: Array.isArray(obj.enabledAddons) ? obj.enabledAddons.slice(0, 8) : [],
    categorySettings:
      obj.categorySettings && typeof obj.categorySettings === 'object' && !Array.isArray(obj.categorySettings)
        ? obj.categorySettings
        : {},
    customFields: Array.isArray(obj.customFields) ? obj.customFields.slice(0, 30) : [],
    customBookingTitle: typeof obj.customBookingTitle === 'string' ? obj.customBookingTitle : undefined,
    customBookingSubmitLabel:
      typeof obj.customBookingSubmitLabel === 'string' ? obj.customBookingSubmitLabel : undefined,
    reviews: Array.isArray(obj.reviews) ? obj.reviews.slice(0, 24) : undefined,
    menuItems: Array.isArray(obj.menuItems) ? obj.menuItems.slice(0, 120) : undefined,
    serviceOfferings: Array.isArray(obj.serviceOfferings) ? obj.serviceOfferings.slice(0, 100) : undefined,
    staffProfiles: Array.isArray(obj.staffProfiles) ? obj.staffProfiles.slice(0, 60) : undefined,
    courses: Array.isArray(obj.courses) ? obj.courses.slice(0, 80) : undefined,
    batches: Array.isArray(obj.batches) ? obj.batches.slice(0, 80) : undefined,
    properties: Array.isArray(obj.properties) ? obj.properties.slice(0, 100) : undefined,
    agents: Array.isArray(obj.agents) ? obj.agents.slice(0, 40) : undefined,
    hotelRooms: Array.isArray(obj.hotelRooms) ? obj.hotelRooms.slice(0, 50) : undefined,
    agencyProjects: Array.isArray(obj.agencyProjects) ? obj.agencyProjects.slice(0, 60) : undefined,
    vehicleTypesSupported: Array.isArray(obj.vehicleTypesSupported)
      ? obj.vehicleTypesSupported.slice(0, 30)
      : undefined,
    customSections: Array.isArray(obj.customSections) ? obj.customSections.slice(0, 20) : undefined,
    aiSummary: typeof obj.aiSummary === 'string' ? obj.aiSummary : undefined,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
  return sanitized;
}
