import type { WebsiteBranchLocation, WebsiteLocationSettings } from '../types';

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f]/g;
const DANGEROUS_PROTOCOL_OR_HTML_RE =
  /(?:^\s*(?:javascript|vbscript|data|file|blob|filesystem|about|chrome|ms-its):|[<>'"`\\])/i;

const OFFICIAL_GOOGLE_MAPS_HOST_RE =
  /^(?:(?:maps|www)\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i;

export interface GoogleMapsUrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  latitude?: number;
  longitude?: number;
  placeName?: string;
  extractedQuery?: string;
  embedSrc?: string;
  isShortLink?: boolean;
  isEmbedUrl?: boolean;
  error?: string;
}

export interface GoogleMapsLocationInput {
  address?: string;
  mapsShareUrl?: string;
  resolvedMapUrl?: string;
  latitude?: number;
  longitude?: number;
  businessName?: string;
  placeName?: string;
  zoomLevel?: number;
  apiKey?: string;
}

export type GoogleMapsEmbedStatus =
  | 'ready_embed_api'
  | 'ready_standard_embed'
  | 'ready_direct_embed_url'
  | 'unresolved_short_link'
  | 'invalid_url'
  | 'empty';

export interface GoogleMapsEmbedState {
  embedUrl: string | null;
  directionsUrl: string | undefined;
  openMapsUrl: string | undefined;
  status: GoogleMapsEmbedStatus;
  latitude?: number;
  longitude?: number;
  resolvedQuery?: string;
  usingOfficialApiKey: boolean;
  isShortLink: boolean;
  error?: string;
}

export interface ResolvedGoogleMapsShortUrlResult {
  ok: boolean;
  resolvedUrl?: string;
  latitude?: number;
  longitude?: number;
  placeName?: string;
  query?: string;
  error?: string;
}

export function clampMapZoom(zoom?: number | null, fallback = 15): number {
  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) return fallback;
  return Math.max(1, Math.min(20, Math.round(zoom)));
}

export function clampMapHeight(height?: number | null, fallback = 350): number {
  if (typeof height !== 'number' || !Number.isFinite(height)) return fallback;
  return Math.max(160, Math.min(700, Math.round(height)));
}

export function isValidLatitudeLongitude(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function parseCoordinatePair(
  raw?: string | null
): { latitude: number; longitude: number } | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim();
  if (!cleaned || DANGEROUS_PROTOCOL_OR_HTML_RE.test(cleaned)) return null;

  const match = cleaned.match(
    /^\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/
  );
  if (!match) return null;

  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!isValidLatitudeLongitude(lat, lng)) return null;
  return { latitude: lat, longitude: lng };
}

export function isAllowedGoogleMapsHostname(rawHost?: string | null): boolean {
  const host = String(rawHost || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  if (host === 'maps.app.goo.gl' || host === 'goo.gl') return true;
  if (host === 'maps.google.com') return true;
  return OFFICIAL_GOOGLE_MAPS_HOST_RE.test(host);
}

export function isShortGoogleMapsUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.replace(CONTROL_CHARS_RE, '').trim();
  if (!trimmed || DANGEROUS_PROTOCOL_OR_HTML_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
    const host = parsed.hostname.toLowerCase();
    if (host === 'maps.app.goo.gl') return parsed.pathname.length > 1;
    if (host === 'goo.gl') return /^\/maps(?:\/|$)/i.test(parsed.pathname);
    return false;
  } catch {
    return false;
  }
}

export function getConfiguredGoogleMapsApiKey(explicitKey?: string): string {
  const candidates = [
    explicitKey,
    typeof import.meta !== 'undefined' && (import.meta as any).env
      ? (import.meta as any).env.VITE_GOOGLE_MAPS_API_KEY
      : undefined,
    typeof process !== 'undefined' && process.env
      ? process.env.VITE_GOOGLE_MAPS_API_KEY
      : undefined,
  ];

  for (const cand of candidates) {
    const val = String(cand || '').trim();
    if (
      val &&
      !val.startsWith('YOUR_') &&
      !val.startsWith('MY_') &&
      val !== 'undefined' &&
      val !== 'null'
    ) {
      return val;
    }
  }
  return '';
}

function sanitizeExtractedText(raw: string): string {
  const cleaned = String(raw || '')
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 220);
}

function extractCoordsAndQueryFromUrl(parsed: URL): {
  latitude?: number;
  longitude?: number;
  placeName?: string;
  extractedQuery?: string;
} {
  const fullTarget = `${parsed.pathname}${parsed.search}${parsed.hash}`;

  let lat: number | undefined;
  let lng: number | undefined;

  // 1. Highest precision: actual place pin coordinates (!3dLAT!4dLNG) in Google Maps data blobs
  const dataPinMatches = Array.from(
    fullTarget.matchAll(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/g)
  );
  if (dataPinMatches.length > 0) {
    const lastPin = dataPinMatches[dataPinMatches.length - 1];
    const pLat = Number(lastPin[1]);
    const pLng = Number(lastPin[2]);
    if (isValidLatitudeLongitude(pLat, pLng)) {
      lat = pLat;
      lng = pLng;
    }
  }

  // 2. Explicit query parameters (?q=lat,lng, ?ll=lat,lng, ?query=lat,lng, ?center=lat,lng, ?destination=lat,lng)
  const qParamRaw =
    parsed.searchParams.get('q') ||
    parsed.searchParams.get('query') ||
    parsed.searchParams.get('ll') ||
    parsed.searchParams.get('center') ||
    parsed.searchParams.get('destination') ||
    parsed.searchParams.get('sll') ||
    '';

  if (lat === undefined && qParamRaw) {
    const coordMatch = qParamRaw
      .trim()
      .match(/^(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    if (coordMatch) {
      const pLat = Number(coordMatch[1]);
      const pLng = Number(coordMatch[2]);
      if (isValidLatitudeLongitude(pLat, pLng)) {
        lat = pLat;
        lng = pLng;
      }
    }
  }

  // 3. Path / hash viewport center (@lat,lng,zoom)
  if (lat === undefined) {
    const atMatch = fullTarget.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
    if (atMatch) {
      const pLat = Number(atMatch[1]);
      const pLng = Number(atMatch[2]);
      if (isValidLatitudeLongitude(pLat, pLng)) {
        lat = pLat;
        lng = pLng;
      }
    }
  }

  // Extract place name from /maps/place/<name>
  let placeName: string | undefined;
  const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/i);
  if (placeMatch && placeMatch[1]) {
    try {
      const decoded = decodeURIComponent(placeMatch[1].replace(/\+/g, ' '));
      const cleanPlace = sanitizeExtractedText(decoded);
      if (cleanPlace && !parseCoordinatePair(cleanPlace)) {
        placeName = cleanPlace;
      }
    } catch {
      // Ignore malformed URI sequence
    }
  }

  // Extract search query from /maps/search/<query> or ?q=/?query=/?destination=
  let extractedQuery: string | undefined = placeName;
  if (!extractedQuery) {
    const searchPathMatch = parsed.pathname.match(/\/maps\/search\/([^/]+)/i);
    if (searchPathMatch && searchPathMatch[1]) {
      try {
        const decoded = decodeURIComponent(searchPathMatch[1].replace(/\+/g, ' '));
        const cleanSearch = sanitizeExtractedText(decoded);
        if (cleanSearch && !parseCoordinatePair(cleanSearch)) {
          extractedQuery = cleanSearch;
        }
      } catch {
        // Ignore
      }
    }
  }

  if (!extractedQuery && qParamRaw) {
    const cleanQ = sanitizeExtractedText(qParamRaw);
    if (cleanQ && !/^https?:\/\//i.test(cleanQ) && !parseCoordinatePair(cleanQ)) {
      extractedQuery = cleanQ;
    }
  }

  return {
    latitude: lat,
    longitude: lng,
    placeName,
    extractedQuery,
  };
}

/**
 * Validates and normalizes Google Maps URLs and share links securely.
 * Supports:
 * - https://maps.app.goo.gl/... & https://goo.gl/maps/...
 * - https://www.google.com/maps/... & https://maps.google.com/... (plus official country domains)
 * - /maps/place/..., /maps/search/?api=1&query=..., /maps/dir/..., /maps/embed?pb=..., /maps/embed/v1/...
 * Rejects non-Google domains, dangerous schemes, XSS / control chars, and protocol-relative URLs.
 */
export function validateAndNormalizeGoogleMapsUrl(
  rawUrl?: string
): GoogleMapsUrlValidationResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false };
  }
  const trimmed = rawUrl.replace(CONTROL_CHARS_RE, '').trim();
  if (!trimmed) {
    return { valid: false };
  }

  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    DANGEROUS_PROTOCOL_OR_HTML_RE.test(trimmed)
  ) {
    return {
      valid: false,
      error: 'Invalid or unsafe URL characters detected. Please use an official https:// Google Maps link.',
    };
  }

  const hasExplicitHttpScheme = /^https?:\/\//i.test(trimmed);
  if (!hasExplicitHttpScheme) {
    // Reject unknown schemes (ftp:, intent:, etc.)
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
      return {
        valid: false,
        error: 'Only https:// official Google Maps links are supported.',
      };
    }
    // Only auto-prefix https:// if it clearly starts with an official Google Maps host
    const candidateHost = trimmed.split('/')[0].toLowerCase();
    if (!isAllowedGoogleMapsHostname(candidateHost)) {
      return {
        valid: false,
        error: 'Please enter a valid Google Maps link (e.g. https://maps.app.goo.gl/... or https://www.google.com/maps/...).',
      };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(hasExplicitHttpScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return {
      valid: false,
      error: 'Please enter a valid Google Maps link (e.g. https://maps.app.goo.gl/... or https://maps.google.com/...).',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: 'Only http:// and https:// Google Maps links are supported.',
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!isAllowedGoogleMapsHostname(hostname)) {
    return {
      valid: false,
      error: 'Only official Google Maps links (maps.google.com, www.google.com/maps, maps.app.goo.gl, goo.gl/maps) are supported.',
    };
  }

  // Always normalize protocol to https
  parsed.protocol = 'https:';

  if (hostname === 'goo.gl') {
    if (!/^\/maps(?:\/|$)/i.test(parsed.pathname)) {
      return {
        valid: false,
        error: 'Only goo.gl/maps/... links are permitted for shortened goo.gl URLs.',
      };
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      isShortLink: true,
    };
  }

  if (hostname === 'maps.app.goo.gl') {
    if (!parsed.pathname || parsed.pathname === '/') {
      return {
        valid: false,
        error: 'Please paste the complete maps.app.goo.gl share link.',
      };
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      isShortLink: true,
    };
  }

  // On www.google.* or google.*, enforce Maps-related path or query parameters
  if (!hostname.startsWith('maps.google.')) {
    const pathLower = parsed.pathname.toLowerCase();
    const isMapsPath =
      pathLower === '/maps' ||
      pathLower.startsWith('/maps/') ||
      parsed.searchParams.has('q') ||
      parsed.searchParams.has('ll');
    if (!isMapsPath) {
      return {
        valid: false,
        error: 'Please paste a Google Maps URL (path starting with /maps).',
      };
    }
  }

  const extracted = extractCoordsAndQueryFromUrl(parsed);
  const pathLower = parsed.pathname.toLowerCase();
  const isEmbedV1 = /^\/maps\/embed\/v1\/(?:place|view|search|directions)\/?$/i.test(
    pathLower
  );
  const isClassicEmbed =
    /^\/maps\/embed\/?$/i.test(pathLower) && parsed.searchParams.has('pb');
  const isOutputEmbed = parsed.searchParams.get('output') === 'embed';

  let embedSrc: string | undefined;
  if (isClassicEmbed) {
    embedSrc = parsed.toString();
  } else if (isEmbedV1 && parsed.searchParams.get('key')) {
    embedSrc = parsed.toString();
  } else if (isOutputEmbed) {
    embedSrc = parsed.toString();
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    latitude: extracted.latitude,
    longitude: extracted.longitude,
    placeName: extracted.placeName,
    extractedQuery: extracted.extractedQuery,
    embedSrc,
    isShortLink: false,
    isEmbedUrl: Boolean(embedSrc || isEmbedV1 || isClassicEmbed),
  };
}

export function buildGoogleMapsDirectionsUrl(
  options: GoogleMapsLocationInput
): string | undefined {
  const { address, mapsShareUrl, resolvedMapUrl, businessName, placeName, latitude, longitude } =
    options;

  if (isValidLatitudeLongitude(latitude, longitude)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;
  }

  // Check coordinates in address if merchant entered raw "lat, lng"
  const addrCoords = parseCoordinatePair(address);
  if (addrCoords) {
    return `https://www.google.com/maps/dir/?api=1&destination=${addrCoords.latitude},${addrCoords.longitude}`;
  }

  // Check resolvedMapUrl or mapsShareUrl
  for (const candidateUrl of [resolvedMapUrl, mapsShareUrl]) {
    if (!candidateUrl || !candidateUrl.trim()) continue;
    const urlCoords = parseCoordinatePair(candidateUrl);
    if (urlCoords) {
      return `https://www.google.com/maps/dir/?api=1&destination=${urlCoords.latitude},${urlCoords.longitude}`;
    }
    const validated = validateAndNormalizeGoogleMapsUrl(candidateUrl);
    if (validated.valid && validated.normalizedUrl) {
      if (isValidLatitudeLongitude(validated.latitude, validated.longitude)) {
        return `https://www.google.com/maps/dir/?api=1&destination=${validated.latitude},${validated.longitude}`;
      }
      // Do not send visitors directly to raw /maps/embed?pb=... as a "Get Directions" tab link
      if (!validated.isEmbedUrl) {
        return validated.normalizedUrl;
      }
      if (validated.extractedQuery) {
        return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          validated.extractedQuery
        )}`;
      }
    }
  }

  const cleanAddr = sanitizeExtractedText(address || '');
  const cleanPlace = sanitizeExtractedText(placeName || '');
  const cleanBiz = sanitizeExtractedText(businessName || '');

  if (cleanAddr) {
    const query =
      cleanPlace && !cleanAddr.toLowerCase().includes(cleanPlace.toLowerCase())
        ? `${cleanPlace}, ${cleanAddr}`
        : cleanAddr;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  return undefined;
}

/**
 * Resolves full embed state (official Embed API v1 when VITE_GOOGLE_MAPS_API_KEY is present,
 * standard embed fallback otherwise) for ANY merchant input format.
 */
export function buildGoogleMapsEmbedState(
  options: GoogleMapsLocationInput
): GoogleMapsEmbedState {
  const {
    address,
    mapsShareUrl,
    resolvedMapUrl,
    latitude,
    longitude,
    businessName,
    placeName,
    zoomLevel,
    apiKey: explicitApiKey,
  } = options;

  const apiKey = getConfiguredGoogleMapsApiKey(explicitApiKey);
  const usingOfficialApiKey = Boolean(apiKey);
  const zoom = clampMapZoom(zoomLevel, 15);

  const addrTrimmed = sanitizeExtractedText(address || '');
  const placeTrimmed = sanitizeExtractedText(placeName || '');
  const bizTrimmed = sanitizeExtractedText(businessName || '');

  const directionsUrl = buildGoogleMapsDirectionsUrl(options);

  const buildFromCoords = (
    lat: number,
    lng: number,
    labelQuery?: string
  ): string => {
    if (apiKey) {
      if (labelQuery) {
        return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(
          apiKey
        )}&q=${encodeURIComponent(`${lat},${lng}`)}&zoom=${zoom}`;
      }
      return `https://www.google.com/maps/embed/v1/view?key=${encodeURIComponent(
        apiKey
      )}&center=${lat},${lng}&zoom=${zoom}`;
    }
    return `https://maps.google.com/maps?q=${lat},${lng}&z=${zoom}&output=embed`;
  };

  const buildFromQuery = (query: string): string => {
    const cleanQ = sanitizeExtractedText(query);
    if (apiKey) {
      return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(
        apiKey
      )}&q=${encodeURIComponent(cleanQ)}&zoom=${zoom}`;
    }
    return `https://maps.google.com/maps?q=${encodeURIComponent(cleanQ)}&z=${zoom}&output=embed`;
  };

  // Evaluate resolvedMapUrl & mapsShareUrl
  const resolvedCheck =
    resolvedMapUrl && resolvedMapUrl.trim()
      ? validateAndNormalizeGoogleMapsUrl(resolvedMapUrl)
      : null;
  const shareCoordsDirect = parseCoordinatePair(mapsShareUrl);
  const shareCheck =
    mapsShareUrl && mapsShareUrl.trim() && !shareCoordsDirect
      ? validateAndNormalizeGoogleMapsUrl(mapsShareUrl)
      : null;

  const isShortLink = Boolean(shareCheck?.isShortLink);
  const openMapsUrl =
    (shareCheck?.valid ? shareCheck.normalizedUrl : undefined) ||
    (resolvedCheck?.valid ? resolvedCheck.normalizedUrl : undefined) ||
    directionsUrl;

  // 1. Explicit valid latitude & longitude
  if (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    isValidLatitudeLongitude(latitude, longitude)
  ) {
    return {
      embedUrl: buildFromCoords(latitude, longitude, addrTrimmed || placeTrimmed),
      directionsUrl,
      openMapsUrl,
      status: usingOfficialApiKey ? 'ready_embed_api' : 'ready_standard_embed',
      latitude,
      longitude,
      resolvedQuery: addrTrimmed || placeTrimmed || `${latitude},${longitude}`,
      usingOfficialApiKey,
      isShortLink,
    };
  }

  // 2. Coordinate pair entered directly into mapsShareUrl or address field
  const addrCoords = parseCoordinatePair(addrTrimmed);
  const directCoords = shareCoordsDirect || addrCoords;
  if (directCoords) {
    return {
      embedUrl: buildFromCoords(directCoords.latitude, directCoords.longitude),
      directionsUrl,
      openMapsUrl,
      status: usingOfficialApiKey ? 'ready_embed_api' : 'ready_standard_embed',
      latitude: directCoords.latitude,
      longitude: directCoords.longitude,
      resolvedQuery: `${directCoords.latitude},${directCoords.longitude}`,
      usingOfficialApiKey,
      isShortLink: false,
    };
  }

  // 3. Coordinates / verified embed / query from resolvedMapUrl or mapsShareUrl
  for (const check of [resolvedCheck, shareCheck]) {
    if (!check || !check.valid) continue;

    if (
      typeof check.latitude === 'number' &&
      typeof check.longitude === 'number' &&
      isValidLatitudeLongitude(check.latitude, check.longitude)
    ) {
      return {
        embedUrl: buildFromCoords(
          check.latitude,
          check.longitude,
          check.placeName || addrTrimmed
        ),
        directionsUrl,
        openMapsUrl,
        status: usingOfficialApiKey ? 'ready_embed_api' : 'ready_standard_embed',
        latitude: check.latitude,
        longitude: check.longitude,
        resolvedQuery:
          check.placeName || addrTrimmed || `${check.latitude},${check.longitude}`,
        usingOfficialApiKey,
        isShortLink,
      };
    }

    if (check.embedSrc) {
      return {
        embedUrl: check.embedSrc,
        directionsUrl,
        openMapsUrl,
        status: 'ready_direct_embed_url',
        resolvedQuery: check.extractedQuery || addrTrimmed,
        usingOfficialApiKey,
        isShortLink: false,
      };
    }

    if (check.extractedQuery) {
      const combinedQuery =
        addrTrimmed &&
        !addrTrimmed.toLowerCase().includes(check.extractedQuery.toLowerCase()) &&
        !check.extractedQuery.toLowerCase().includes(addrTrimmed.toLowerCase())
          ? `${check.extractedQuery}, ${addrTrimmed}`
          : check.extractedQuery;
      return {
        embedUrl: buildFromQuery(combinedQuery),
        directionsUrl,
        openMapsUrl,
        status: usingOfficialApiKey ? 'ready_embed_api' : 'ready_standard_embed',
        resolvedQuery: combinedQuery,
        usingOfficialApiKey,
        isShortLink,
      };
    }
  }

  // 4. Saved physical address
  if (addrTrimmed) {
    return {
      embedUrl: buildFromQuery(addrTrimmed),
      directionsUrl,
      openMapsUrl,
      status: usingOfficialApiKey ? 'ready_embed_api' : 'ready_standard_embed',
      resolvedQuery: addrTrimmed,
      usingOfficialApiKey,
      isShortLink,
    };
  }

  // 5. Explicit place name ONLY when accompanied by a full (non-short) Google Maps URL
  if (placeTrimmed && shareCheck?.valid && !shareCheck.isShortLink && shareCheck.normalizedUrl) {
    return {
      embedUrl: buildFromQuery(placeTrimmed),
      directionsUrl,
      openMapsUrl,
      status: usingOfficialApiKey ? 'ready_embed_api' : 'ready_standard_embed',
      resolvedQuery: placeTrimmed,
      usingOfficialApiKey,
      isShortLink,
    };
  }

  // 6. Unresolved short link (maps.app.goo.gl / goo.gl/maps) without address or coordinates
  // CRITICAL: Do NOT embed maps.app.goo.gl inside ?q= — return null so component resolves async or renders fallback card!
  if (shareCheck?.valid && shareCheck.isShortLink) {
    return {
      embedUrl: null,
      directionsUrl,
      openMapsUrl: shareCheck.normalizedUrl,
      status: 'unresolved_short_link',
      usingOfficialApiKey,
      isShortLink: true,
    };
  }

  // 7. Full Google Maps URL without extracted query/coords -> attempt resolution only if invalid/unsupported
  if (mapsShareUrl && mapsShareUrl.trim() && shareCheck && !shareCheck.valid) {
    return {
      embedUrl: null,
      directionsUrl: undefined,
      openMapsUrl: undefined,
      status: 'invalid_url',
      usingOfficialApiKey,
      isShortLink: false,
      error: shareCheck.error,
    };
  }

  // 8. Fallback: only if businessName was explicitly passed alone
  if (bizTrimmed && shareCheck?.valid && shareCheck.normalizedUrl) {
    return {
      embedUrl: buildFromQuery(bizTrimmed),
      directionsUrl,
      openMapsUrl,
      status: usingOfficialApiKey ? 'ready_embed_api' : 'ready_standard_embed',
      resolvedQuery: bizTrimmed,
      usingOfficialApiKey,
      isShortLink,
    };
  }

  return {
    embedUrl: null,
    directionsUrl,
    openMapsUrl,
    status: 'empty',
    usingOfficialApiKey,
    isShortLink: false,
  };
}

/**
 * Convenience wrapper returning the safe Google Maps iframe embed URL string (or '' if not embeddable).
 */
export function buildGoogleMapsEmbedUrl(options: GoogleMapsLocationInput): string {
  return buildGoogleMapsEmbedState(options).embedUrl || '';
}

/**
 * Validates that a generated iframe embed URL is strictly an official HTTPS Google Maps embed URL
 * safe to assign to <iframe src={...} />.
 */
export function isSafeGoogleMapsEmbedIframeSrc(rawSrc?: string | null): boolean {
  if (!rawSrc || typeof rawSrc !== 'string') return false;
  const trimmed = rawSrc.replace(CONTROL_CHARS_RE, '').trim();
  if (!trimmed || DANGEROUS_PROTOCOL_OR_HTML_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const isGoogleHost =
      host === 'www.google.com' ||
      host === 'maps.google.com' ||
      OFFICIAL_GOOGLE_MAPS_HOST_RE.test(host);
    if (!isGoogleHost) return false;
    const pathLower = parsed.pathname.toLowerCase();
    return (
      pathLower === '/maps' ||
      pathLower.startsWith('/maps/embed')
    );
  } catch {
    return false;
  }
}

/**
 * Resolves shortened Google Maps links (maps.app.goo.gl / goo.gl/maps) through the same-origin
 * server endpoint (/api/resolve-tenant?resolveMapUrl=...) so coordinates & place info persist cleanly.
 */
export async function resolveGoogleMapsShortUrl(
  rawUrl: string,
  fetcher: typeof fetch = fetch
): Promise<ResolvedGoogleMapsShortUrlResult> {
  const check = validateAndNormalizeGoogleMapsUrl(rawUrl);
  if (!check.valid || !check.normalizedUrl) {
    return {
      ok: false,
      error: check.error || 'Please provide a valid Google Maps URL.',
    };
  }

  if (!check.isShortLink) {
    return {
      ok: true,
      resolvedUrl: check.normalizedUrl,
      latitude: check.latitude,
      longitude: check.longitude,
      placeName: check.placeName,
      query: check.extractedQuery,
    };
  }

  try {
    const endpoint = `/api/resolve-tenant?resolveMapUrl=${encodeURIComponent(
      check.normalizedUrl
    )}`;
    const resp = await fetcher(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const data = (await resp.json().catch(() => null)) as any;
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || 'Could not resolve shortened Google Maps link automatically.',
      };
    }
    return {
      ok: true,
      resolvedUrl: typeof data.resolvedUrl === 'string' ? data.resolvedUrl : check.normalizedUrl,
      latitude: isValidLatitudeLongitude(data.latitude, data.longitude)
        ? data.latitude
        : undefined,
      longitude: isValidLatitudeLongitude(data.latitude, data.longitude)
        ? data.longitude
        : undefined,
      placeName: typeof data.placeName === 'string' ? sanitizeExtractedText(data.placeName) : undefined,
      query: typeof data.query === 'string' ? sanitizeExtractedText(data.query) : undefined,
    };
  } catch {
    return {
      ok: false,
      error: 'Network error resolving Google Maps link. You can still enter your street address or coordinates.',
    };
  }
}

function sanitizeBranchEntry(raw: any, index: number): WebsiteBranchLocation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const name = sanitizeExtractedText(raw.name || '');
  const address = sanitizeExtractedText(raw.address || '');
  const shareCheck =
    typeof raw.mapsShareUrl === 'string' && raw.mapsShareUrl.trim()
      ? validateAndNormalizeGoogleMapsUrl(raw.mapsShareUrl)
      : null;
  const resolvedCheck =
    typeof raw.resolvedMapUrl === 'string' && raw.resolvedMapUrl.trim()
      ? validateAndNormalizeGoogleMapsUrl(raw.resolvedMapUrl)
      : null;

  const mapsShareUrl = shareCheck?.valid ? shareCheck.normalizedUrl : undefined;
  const resolvedMapUrl = resolvedCheck?.valid ? resolvedCheck.normalizedUrl : undefined;

  const hasValidCoords = isValidLatitudeLongitude(raw.latitude, raw.longitude);
  const latitude = hasValidCoords
    ? raw.latitude
    : resolvedCheck?.latitude ?? shareCheck?.latitude;
  const longitude = hasValidCoords
    ? raw.longitude
    : resolvedCheck?.longitude ?? shareCheck?.longitude;

  if (!name && !address && !mapsShareUrl && !isValidLatitudeLongitude(latitude, longitude)) {
    return null;
  }

  return {
    id: sanitizeExtractedText(raw.id || `branch-${index + 1}`) || `branch-${index + 1}`,
    name: name || `Branch ${index + 1}`,
    ...(address ? { address } : {}),
    ...(mapsShareUrl ? { mapsShareUrl } : {}),
    ...(resolvedMapUrl ? { resolvedMapUrl } : {}),
    ...(isValidLatitudeLongitude(latitude, longitude) ? { latitude, longitude } : {}),
    ...(typeof raw.phone === 'string' && raw.phone.trim()
      ? { phone: sanitizeExtractedText(raw.phone) }
      : {}),
    ...(typeof raw.hours === 'string' && raw.hours.trim()
      ? { hours: sanitizeExtractedText(raw.hours) }
      : {}),
    ...(typeof raw.zoomLevel === 'number' ? { zoomLevel: clampMapZoom(raw.zoomLevel) } : {}),
    showMap: raw.showMap !== false,
  };
}

export function sanitizeWebsiteLocationSettings(
  raw: any
): WebsiteLocationSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;

  const address = typeof raw.address === 'string' ? sanitizeExtractedText(raw.address) : '';
  const placeName = typeof raw.placeName === 'string' ? sanitizeExtractedText(raw.placeName) : '';

  const shareCheck =
    typeof raw.mapsShareUrl === 'string' && raw.mapsShareUrl.trim()
      ? validateAndNormalizeGoogleMapsUrl(raw.mapsShareUrl)
      : null;
  const resolvedCheck =
    typeof raw.resolvedMapUrl === 'string' && raw.resolvedMapUrl.trim()
      ? validateAndNormalizeGoogleMapsUrl(raw.resolvedMapUrl)
      : null;

  const mapsShareUrl = shareCheck?.valid ? shareCheck.normalizedUrl : undefined;
  const resolvedMapUrl = resolvedCheck?.valid ? resolvedCheck.normalizedUrl : undefined;

  const explicitCoordsValid = isValidLatitudeLongitude(raw.latitude, raw.longitude);
  const latitude = explicitCoordsValid
    ? raw.latitude
    : resolvedCheck?.latitude ?? shareCheck?.latitude;
  const longitude = explicitCoordsValid
    ? raw.longitude
    : resolvedCheck?.longitude ?? shareCheck?.longitude;

  const branches = Array.isArray(raw.branches)
    ? raw.branches
        .slice(0, 25)
        .map((b: any, i: number) => sanitizeBranchEntry(b, i))
        .filter((b: WebsiteBranchLocation | null): b is WebsiteBranchLocation => Boolean(b))
    : undefined;

  return {
    ...(address ? { address } : {}),
    ...(mapsShareUrl ? { mapsShareUrl } : {}),
    ...(resolvedMapUrl ? { resolvedMapUrl } : {}),
    ...(isValidLatitudeLongitude(latitude, longitude) ? { latitude, longitude } : {}),
    ...(placeName ? { placeName } : {}),
    ...(typeof raw.zoomLevel === 'number' ? { zoomLevel: clampMapZoom(raw.zoomLevel) } : {}),
    ...(typeof raw.mapHeight === 'number' ? { mapHeight: clampMapHeight(raw.mapHeight) } : {}),
    showMap: raw.showMap !== false,
    ...(branches && branches.length > 0 ? { branches } : {}),
  };
}
