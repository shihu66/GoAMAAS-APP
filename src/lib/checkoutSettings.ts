import {
  MerchantCheckoutSettings,
  MerchantDeliverySettings,
  MerchantDeliveryZone,
  MerchantPaymentMethodConfig,
  MerchantPaymentMode,
  MerchantPaymentProvider,
  Order,
  SubscribedWebsite,
} from '../types';

export interface SupportedPaymentProviderDescriptor {
  provider: MerchantPaymentProvider;
  label: string;
  orderPaymentMethod: Order['paymentMethod'];
  supportedModes: MerchantPaymentMode[];
  defaultMode: MerchantPaymentMode;
  description: string;
  supportsApiCredentials: boolean;
  apiIntegrationLive: boolean;
  apiIntegrationStatusNote: string;
}

export const SUPPORTED_PAYMENT_PROVIDERS: SupportedPaymentProviderDescriptor[] = [
  {
    provider: 'bkash',
    label: 'bKash',
    orderPaymentMethod: 'bKash',
    supportedModes: ['manual', 'api'],
    defaultMode: 'manual',
    description: 'Accept bKash Send Money / Payment manually with TrxID verification or connect merchant API credentials.',
    supportsApiCredentials: false,
    apiIntegrationLive: false,
    apiIntegrationStatusNote:
      'Automated bKash Tokenized Checkout & API credential storage are currently disabled until encrypted key management and live webhook verification are active. Personal / Manual Payment is ready immediately.',
  },
  {
    provider: 'nagad',
    label: 'Nagad',
    orderPaymentMethod: 'Nagad',
    supportedModes: ['manual', 'api'],
    defaultMode: 'manual',
    description: 'Accept Nagad wallet transfers manually with TrxID verification.',
    supportsApiCredentials: false,
    apiIntegrationLive: false,
    apiIntegrationStatusNote:
      'Automated Nagad PGW & API credential storage are currently disabled until encrypted key management and callback verification are active. Personal / Manual Payment is ready immediately.',
  },
  {
    provider: 'rocket',
    label: 'Rocket',
    orderPaymentMethod: 'Rocket',
    supportedModes: ['manual', 'api'],
    defaultMode: 'manual',
    description: 'Accept Dutch-Bangla Rocket transfers manually with TrxID verification.',
    supportsApiCredentials: false,
    apiIntegrationLive: false,
    apiIntegrationStatusNote:
      'Automated Rocket Gateway & API credential storage are currently disabled until encrypted key management and server callback verification are active. Personal / Manual Payment is ready immediately.',
  },
  {
    provider: 'bank_transfer',
    label: 'Bank Transfer',
    orderPaymentMethod: 'Bank Transfer',
    supportedModes: ['manual'],
    defaultMode: 'manual',
    description: 'Display your bank account name, number, branch, and routing details for direct transfer.',
    supportsApiCredentials: false,
    apiIntegrationLive: false,
    apiIntegrationStatusNote: 'Direct bank transfers are verified manually by reference/slip number.',
  },
  {
    provider: 'cod',
    label: 'Cash on Delivery (COD)',
    orderPaymentMethod: 'Cash on Delivery (COD)',
    supportedModes: ['manual'],
    defaultMode: 'manual',
    description: 'Allow customers to pay cash upon parcel delivery.',
    supportsApiCredentials: false,
    apiIntegrationLive: false,
    apiIntegrationStatusNote: 'Offline cash settlement collected at delivery.',
  },
  {
    provider: 'sslcommerz',
    label: 'SSLCommerz',
    orderPaymentMethod: 'SSLCommerz',
    supportedModes: ['api'],
    defaultMode: 'api',
    description: 'Card, MFS, and netbanking gateway via SSLCommerz (currently disabled).',
    supportsApiCredentials: false,
    apiIntegrationLive: false,
    apiIntegrationStatusNote:
      'Automated SSLCommerz checkout and API credential storage are currently disabled until encrypted key management and live IPN validation are active.',
  },
];

export const PAYMENT_PROVIDER_MAP = new Map<MerchantPaymentProvider, SupportedPaymentProviderDescriptor>(
  SUPPORTED_PAYMENT_PROVIDERS.map((p) => [p.provider, p])
);

export const DEFAULT_MERCHANT_DELIVERY_SETTINGS: MerchantDeliverySettings = {
  enabled: true,
  insideCityLabel: 'Inside Dhaka',
  insideCityCharge: 60,
  outsideCityLabel: 'Outside Dhaka',
  outsideCityCharge: 120,
  storePickupEnabled: true,
  storePickupLabel: 'Store Pickup',
  freeDeliveryThreshold: null,
  extraZones: [],
  deliveryInstructions: '',
};

const FORBIDDEN_SECRET_KEYS = new Set([
  'appkey',
  'app_key',
  'appsecret',
  'app_secret',
  'secretkey',
  'secret_key',
  'apikey',
  'api_key',
  'apisecret',
  'api_secret',
  'storepassword',
  'store_password',
  'password',
  'clientsecret',
  'client_secret',
  'webhooksecret',
  'webhook_secret',
  'accesstoken',
  'access_token',
  'privatekey',
  'private_key',
  'app_key_encrypted',
  'app_secret_encrypted',
  'password_encrypted',
  'store_password_encrypted',
  'username_encrypted',
]);

export function mapProviderToOrderPaymentMethod(
  provider: MerchantPaymentProvider
): 'Cash on Delivery (COD)' | 'bKash' | 'Nagad' | 'Rocket' | 'Bank Transfer' | 'SSLCommerz' {
  return (PAYMENT_PROVIDER_MAP.get(provider)?.orderPaymentMethod || 'Cash on Delivery (COD)') as
    | 'Cash on Delivery (COD)'
    | 'bKash'
    | 'Nagad'
    | 'Rocket'
    | 'Bank Transfer'
    | 'SSLCommerz';
}

export function normalizePaymentMethodName(raw?: string | null): MerchantPaymentProvider | null {
  const val = String(raw || '').trim().toLowerCase();
  if (!val) return null;
  if (val === 'cod' || val === 'cash on delivery (cod)' || val === 'cash on delivery') return 'cod';
  if (val === 'bkash') return 'bkash';
  if (val === 'nagad') return 'nagad';
  if (val === 'rocket' || val === 'dbbl rocket') return 'rocket';
  if (val === 'bank_transfer' || val === 'bank transfer') return 'bank_transfer';
  if (val === 'sslcommerz') return 'sslcommerz';
  return null;
}

function sanitizeMoneyAmount(raw: unknown, fallback = 0): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 100) / 100;
}

export function sanitizeDeliveryZone(raw: any, index = 0): MerchantDeliveryZone | null {
  if (!raw || typeof raw !== 'object') return null;
  const label = String(raw.label || '').trim().slice(0, 80);
  if (!label) return null;
  const rawKey = String(raw.key || label)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const key = rawKey || `zone_${index + 1}`;
  const matchCities = Array.isArray(raw.matchCities)
    ? raw.matchCities
        .map((c: unknown) => String(c || '').trim().toLowerCase())
        .filter(Boolean)
    : undefined;

  return {
    id: String(raw.id || `zone-${key}`).trim().slice(0, 64),
    key,
    label,
    fee: sanitizeMoneyAmount(raw.fee, 0),
    enabled: raw.enabled !== false,
    ...(matchCities && matchCities.length > 0 ? { matchCities } : {}),
  };
}

export function sanitizeDeliverySettings(raw: any): MerchantDeliverySettings {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const insideCityLabel =
    String(src.insideCityLabel || '').trim().slice(0, 60) || DEFAULT_MERCHANT_DELIVERY_SETTINGS.insideCityLabel;
  const outsideCityLabel =
    String(src.outsideCityLabel || '').trim().slice(0, 60) || DEFAULT_MERCHANT_DELIVERY_SETTINGS.outsideCityLabel;
  const storePickupLabel =
    String(src.storePickupLabel || '').trim().slice(0, 60) || DEFAULT_MERCHANT_DELIVERY_SETTINGS.storePickupLabel;

  const rawFreeThreshold = src.freeDeliveryThreshold;
  const parsedFreeThreshold =
    rawFreeThreshold === null || rawFreeThreshold === undefined || rawFreeThreshold === ''
      ? null
      : Number(rawFreeThreshold);
  const freeDeliveryThreshold =
    parsedFreeThreshold !== null && Number.isFinite(parsedFreeThreshold) && parsedFreeThreshold > 0
      ? Math.round(parsedFreeThreshold * 100) / 100
      : null;

  const extraZones = Array.isArray(src.extraZones)
    ? src.extraZones
        .map((z: any, i: number) => sanitizeDeliveryZone(z, i))
        .filter((z: MerchantDeliveryZone | null): z is MerchantDeliveryZone => Boolean(z))
        .slice(0, 10)
    : [];

  return {
    enabled: src.enabled !== false,
    insideCityLabel,
    insideCityCharge: sanitizeMoneyAmount(
      src.insideCityCharge,
      DEFAULT_MERCHANT_DELIVERY_SETTINGS.insideCityCharge
    ),
    outsideCityLabel,
    outsideCityCharge: sanitizeMoneyAmount(
      src.outsideCityCharge,
      DEFAULT_MERCHANT_DELIVERY_SETTINGS.outsideCityCharge
    ),
    storePickupEnabled: src.storePickupEnabled !== false,
    storePickupLabel,
    freeDeliveryThreshold,
    extraZones,
    deliveryInstructions: String(src.deliveryInstructions || '').trim().slice(0, 500),
    ...(typeof src.updatedAt === 'string' && src.updatedAt ? { updatedAt: src.updatedAt } : {}),
  };
}

export function sanitizePaymentMethodForPublic(raw: any, index = 0): MerchantPaymentMethodConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const provider = normalizePaymentMethodName(raw.provider || raw.label);
  if (!provider) return null;
  const descriptor = PAYMENT_PROVIDER_MAP.get(provider);
  if (!descriptor) return null;

  const requestedMode: MerchantPaymentMode = raw.mode === 'api' ? 'api' : 'manual';
  const mode: MerchantPaymentMode = descriptor.supportedModes.includes(requestedMode)
    ? requestedMode
    : descriptor.defaultMode;

  const rawWalletType = String(raw.walletType || raw.accountType || '').trim().toLowerCase();
  const walletType =
    rawWalletType === 'agent' || rawWalletType === 'merchant' || rawWalletType === 'personal'
      ? rawWalletType
      : 'personal';

  const requiresTransactionId =
    provider === 'cod'
      ? false
      : mode === 'manual'
      ? raw.requiresTransactionId !== false
      : false;

  // Never trust client-claimed verified=true when official provider API is not live on the platform
  const apiProviderVerified = Boolean(descriptor.apiIntegrationLive && raw.apiProviderVerified === true);

  const sanitized: MerchantPaymentMethodConfig = {
    id: String(raw.id || `pm-${provider}-${index}`).trim().slice(0, 64),
    provider,
    mode,
    label: String(raw.label || descriptor.label).trim().slice(0, 64) || descriptor.label,
    enabled: mode === 'api' ? Boolean(descriptor.apiIntegrationLive && raw.enabled === true) : raw.enabled === true,
    receivingNumber: String(raw.receivingNumber || raw.accountNumber || '').trim().slice(0, 64) || undefined,
    walletType: provider === 'bkash' || provider === 'nagad' || provider === 'rocket' ? walletType : undefined,
    accountName: String(raw.accountName || '').trim().slice(0, 120) || undefined,
    bankName: provider === 'bank_transfer' ? String(raw.bankName || '').trim().slice(0, 120) || undefined : undefined,
    branchName: provider === 'bank_transfer' ? String(raw.branchName || '').trim().slice(0, 120) || undefined : undefined,
    routingNumber:
      provider === 'bank_transfer' ? String(raw.routingNumber || '').trim().slice(0, 40) || undefined : undefined,
    instructions: String(raw.instructions || '').trim().slice(0, 500) || undefined,
    requiresTransactionId,
    ...(mode === 'api'
      ? {
          apiConfigured: false,
          apiProviderVerified,
          apiMerchantAccount: String(raw.apiMerchantAccount || '').trim().slice(0, 64) || undefined,
          apiNotice: descriptor.apiIntegrationStatusNote,
        }
      : {}),
    sortOrder: typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder) ? raw.sortOrder : index,
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };

  // Extra defense-in-depth strip of any secret keys accidentally passed in raw object
  const sanitizedRecord = sanitized as unknown as Record<string, unknown>;
  for (const key of Object.keys(sanitizedRecord)) {
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) {
      delete sanitizedRecord[key];
    }
  }

  return sanitized;
}

export function sanitizeCheckoutSettingsForPublic(raw: any): MerchantCheckoutSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }

  const rawMethods = Array.isArray(raw.paymentMethods) ? raw.paymentMethods : [];
  const cleanMethods = rawMethods
    .map((m: any, idx: number) => sanitizePaymentMethodForPublic(m, idx))
    .filter((m: MerchantPaymentMethodConfig | null): m is MerchantPaymentMethodConfig => Boolean(m))
    .sort((a: MerchantPaymentMethodConfig, b: MerchantPaymentMethodConfig) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  return {
    configured: raw.configured !== false,
    paymentMethods: cleanMethods,
    deliverySettings: sanitizeDeliverySettings(raw.deliverySettings),
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function resolveWebsiteCheckoutSettings(
  site?: Partial<SubscribedWebsite> | null
): MerchantCheckoutSettings {
  const sanitized = sanitizeCheckoutSettingsForPublic(site?.checkoutSettings);
  if (sanitized) {
    return sanitized;
  }
  return {
    configured: false,
    paymentMethods: [],
    deliverySettings: { ...DEFAULT_MERCHANT_DELIVERY_SETTINGS },
  };
}

export function resolveEnabledPaymentMethods(
  site?: Partial<SubscribedWebsite> | null
): MerchantPaymentMethodConfig[] {
  const settings = resolveWebsiteCheckoutSettings(site);
  return (settings.paymentMethods || []).filter((m) => m.enabled === true);
}

export function resolveDeliverySettings(
  site?: Partial<SubscribedWebsite> | null
): MerchantDeliverySettings {
  return resolveWebsiteCheckoutSettings(site).deliverySettings;
}

export interface DeliveryCalculationInput {
  deliverySettings?: MerchantDeliverySettings | null;
  deliveryMethod?: string | null;
  city?: string | null;
  subtotal: number;
}

export interface DeliveryCalculationResult {
  valid: boolean;
  error?: string;
  deliveryMethodKey: string;
  deliveryMethodLabel: string;
  baseFee: number;
  deliveryCharge: number;
  freeDeliveryApplied: boolean;
}

export function getDeliveryOptionsForCheckout(
  settingsInput?: MerchantDeliverySettings | null
): Array<{ key: string; label: string; fee: number; isPickup?: boolean }> {
  const settings = sanitizeDeliverySettings(settingsInput);
  if (!settings.enabled) {
    const options: Array<{ key: string; label: string; fee: number; isPickup?: boolean }> = [
      { key: 'standard', label: 'Standard Delivery', fee: 0 },
    ];
    if (settings.storePickupEnabled) {
      options.push({
        key: 'store_pickup',
        label: settings.storePickupLabel || 'Store Pickup',
        fee: 0,
        isPickup: true,
      });
    }
    return options;
  }

  const options: Array<{ key: string; label: string; fee: number; isPickup?: boolean }> = [
    {
      key: 'inside_dhaka',
      label: settings.insideCityLabel || 'Inside Dhaka',
      fee: settings.insideCityCharge,
    },
    {
      key: 'outside_dhaka',
      label: settings.outsideCityLabel || 'Outside Dhaka',
      fee: settings.outsideCityCharge,
    },
  ];

  for (const zone of settings.extraZones || []) {
    if (zone.enabled) {
      options.push({
        key: zone.key,
        label: zone.label,
        fee: zone.fee,
      });
    }
  }

  if (settings.storePickupEnabled) {
    options.push({
      key: 'store_pickup',
      label: settings.storePickupLabel || 'Store Pickup',
      fee: 0,
      isPickup: true,
    });
  }

  return options;
}

export function calculateCheckoutDeliveryFee(
  input: DeliveryCalculationInput
): DeliveryCalculationResult {
  const settings = sanitizeDeliverySettings(input.deliverySettings);
  const rawMethod = String(input.deliveryMethod || '').trim();
  const normalizedMethod = rawMethod.toLowerCase();
  const normalizedCity = String(input.city || '').trim().toLowerCase();
  const subtotal = Math.max(0, Number(input.subtotal) || 0);

  const isStorePickup =
    normalizedMethod === 'store_pickup' ||
    normalizedMethod === 'store pickup' ||
    normalizedMethod === settings.storePickupLabel.toLowerCase();

  if (isStorePickup) {
    if (!settings.storePickupEnabled) {
      return {
        valid: false,
        error: 'Store Pickup is not enabled by this merchant.',
        deliveryMethodKey: 'store_pickup',
        deliveryMethodLabel: settings.storePickupLabel,
        baseFee: 0,
        deliveryCharge: 0,
        freeDeliveryApplied: false,
      };
    }
    return {
      valid: true,
      deliveryMethodKey: 'store_pickup',
      deliveryMethodLabel: settings.storePickupLabel,
      baseFee: 0,
      deliveryCharge: 0,
      freeDeliveryApplied: false,
    };
  }

  if (!settings.enabled) {
    return {
      valid: true,
      deliveryMethodKey: normalizedMethod || 'standard',
      deliveryMethodLabel: rawMethod || 'Standard Delivery',
      baseFee: 0,
      deliveryCharge: 0,
      freeDeliveryApplied: true,
    };
  }

  let matchedKey = 'inside_dhaka';
  let matchedLabel = settings.insideCityLabel;
  let baseFee = settings.insideCityCharge;

  const extraMatched = (settings.extraZones || []).find(
    (z) =>
      z.enabled &&
      (z.key.toLowerCase() === normalizedMethod ||
        z.label.toLowerCase() === normalizedMethod ||
        (Array.isArray(z.matchCities) &&
          normalizedCity &&
          z.matchCities.includes(normalizedCity)))
  );

  if (extraMatched) {
    matchedKey = extraMatched.key;
    matchedLabel = extraMatched.label;
    baseFee = extraMatched.fee;
  } else if (
    normalizedMethod === 'outside_dhaka' ||
    normalizedMethod === 'outside dhaka' ||
    normalizedMethod === settings.outsideCityLabel.toLowerCase()
  ) {
    matchedKey = 'outside_dhaka';
    matchedLabel = settings.outsideCityLabel;
    baseFee = settings.outsideCityCharge;
  } else if (
    normalizedMethod === 'inside_dhaka' ||
    normalizedMethod === 'inside dhaka' ||
    normalizedMethod === settings.insideCityLabel.toLowerCase()
  ) {
    matchedKey = 'inside_dhaka';
    matchedLabel = settings.insideCityLabel;
    baseFee = settings.insideCityCharge;
  } else if (normalizedCity && normalizedCity !== 'dhaka') {
    matchedKey = 'outside_dhaka';
    matchedLabel = settings.outsideCityLabel;
    baseFee = settings.outsideCityCharge;
  }

  const threshold = settings.freeDeliveryThreshold;
  const freeDeliveryApplied =
    typeof threshold === 'number' && Number.isFinite(threshold) && threshold > 0 && subtotal >= threshold;

  return {
    valid: true,
    deliveryMethodKey: matchedKey,
    deliveryMethodLabel: matchedLabel,
    baseFee,
    deliveryCharge: freeDeliveryApplied ? 0 : baseFee,
    freeDeliveryApplied,
  };
}

export function calculateAuthoritativeOrderTotals(input: {
  lines: Array<{ unitPrice: number; originalPrice?: number; quantity: number }>;
  deliverySettings?: MerchantDeliverySettings | null;
  deliveryMethod?: string | null;
  city?: string | null;
  validCartDiscount?: number;
}): {
  subtotal: number;
  productSavings: number;
  validCartDiscount: number;
  deliveryCharge: number;
  freeDeliveryApplied: boolean;
  deliveryMethodLabel: string;
  grandTotal: number;
} {
  let subtotal = 0;
  let productSavings = 0;

  for (const line of input.lines) {
    const qty = Math.max(0, Math.trunc(Number(line.quantity) || 0));
    const unit = Math.max(0, Number(line.unitPrice) || 0);
    const orig =
      line.originalPrice !== undefined && Number(line.originalPrice) > unit
        ? Number(line.originalPrice)
        : unit;
    subtotal += unit * qty;
    productSavings += Math.max(0, orig - unit) * qty;
  }

  subtotal = Math.round(subtotal * 100) / 100;
  productSavings = Math.round(productSavings * 100) / 100;

  const validCartDiscount = Math.min(
    subtotal,
    Math.max(0, Math.round((Number(input.validCartDiscount) || 0) * 100) / 100)
  );

  const deliveryCalc = calculateCheckoutDeliveryFee({
    deliverySettings: input.deliverySettings,
    deliveryMethod: input.deliveryMethod,
    city: input.city,
    subtotal: Math.max(0, subtotal - validCartDiscount),
  });

  const grandTotal = Math.max(
    0,
    Math.round((subtotal + deliveryCalc.deliveryCharge - validCartDiscount) * 100) / 100
  );

  return {
    subtotal,
    productSavings,
    validCartDiscount,
    deliveryCharge: deliveryCalc.deliveryCharge,
    freeDeliveryApplied: deliveryCalc.freeDeliveryApplied,
    deliveryMethodLabel: deliveryCalc.deliveryMethodLabel,
    grandTotal,
  };
}

export function isValidCustomerPaymentReference(raw?: string | null): boolean {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 4 || clean.length > 64) return false;
  return /^[A-Za-z0-9][A-Za-z0-9\-_/.# ]*[A-Za-z0-9]$/.test(clean);
}

export function validateCheckoutPaymentSelection(input: {
  methodConfig: MerchantPaymentMethodConfig | null | undefined;
  paymentReference?: string | null;
  paymentSenderNumber?: string | null;
}): {
  valid: boolean;
  error?: string;
  code?: string;
  requiresVerificationPending: boolean;
} {
  const method = input.methodConfig;
  if (!method || !method.enabled) {
    return {
      valid: false,
      code: 'PAYMENT_METHOD_NOT_ENABLED',
      error: 'Selected payment method is not enabled by this store.',
      requiresVerificationPending: true,
    };
  }

  if (method.provider === 'cod') {
    return { valid: true, requiresVerificationPending: true };
  }

  if (method.mode === 'api') {
    const descriptor = PAYMENT_PROVIDER_MAP.get(method.provider);
    if (!descriptor?.apiIntegrationLive || !method.apiProviderVerified) {
      return {
        valid: false,
        code: 'GATEWAY_VERIFICATION_UNAVAILABLE',
        error: `${method.label} automated gateway verification is not live yet because official provider onboarding and server webhook verification are not connected. Please choose an available manual payment or Cash on Delivery option.`,
        requiresVerificationPending: true,
      };
    }
    return { valid: true, requiresVerificationPending: true };
  }

  // Personal / Manual payment (bKash, Nagad, Rocket, Bank Transfer)
  if (method.requiresTransactionId !== false) {
    const ref = String(input.paymentReference || '').trim();
    if (!isValidCustomerPaymentReference(ref)) {
      return {
        valid: false,
        code: 'INVALID_PAYMENT_REFERENCE',
        error: `Please enter a valid ${method.label} Transaction ID / Reference (4–64 characters) after completing the payment to the merchant's account.`,
        requiresVerificationPending: true,
      };
    }
  }

  return { valid: true, requiresVerificationPending: true };
}
