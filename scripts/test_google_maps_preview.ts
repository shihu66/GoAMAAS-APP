import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsEmbedState,
  buildGoogleMapsEmbedUrl,
  isSafeGoogleMapsEmbedIframeSrc,
  parseCoordinatePair,
  sanitizeWebsiteLocationSettings,
  validateAndNormalizeGoogleMapsUrl,
} from '../src/lib/googleMapsEmbed';
import {
  embedPublicStorefrontMetaInConfig,
  mapResolvedPublicWebsitePayload,
} from '../src/lib/storefrontSync';
import { mapDatabaseRowToSubscribedWebsite } from '../src/lib/supabase';
import { GoogleMapsPreview } from '../src/components/website/GoogleMapsPreview';
import { WebsitePreviewRenderer } from '../src/components/website/WebsitePreviewRenderer';
import resolveTenantHandler from '../api/resolve-tenant';
import type { SubscribedWebsite } from '../src/types';

function invokeApiHandler(
  fn: (req: any, res: any) => Promise<void> | void,
  opts: {
    method?: string;
    url?: string;
    headers?: Record<string, string>;
  }
): Promise<{ statusCode: number; headers: Record<string, string>; body: any }> {
  return new Promise((resolve, reject) => {
    const resHeaders: Record<string, string> = {};
    let rawBody = '';
    const req: any = {
      method: opts.method || 'GET',
      url: opts.url || '/',
      headers: opts.headers || {},
    };
    const res: any = {
      statusCode: 200,
      setHeader(name: string, val: string) {
        resHeaders[name.toLowerCase()] = String(val);
      },
      end(chunk?: any) {
        if (chunk !== undefined && chunk !== null) {
          rawBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
        }
        let parsed: any = rawBody;
        try {
          parsed = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          // keep text
        }
        resolve({ statusCode: res.statusCode, headers: resHeaders, body: parsed });
      },
    };
    Promise.resolve(fn(req, res)).catch(reject);
  });
}

function makeMerchantWebsite(overrides: Partial<SubscribedWebsite>): SubscribedWebsite {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
    storeId: '33333333-3333-4333-8333-333333333333',
    businessName: 'Tenant Store',
    ownerName: 'Merchant Owner',
    email: 'merchant@example.com',
    phone: '+8801700000001',
    whatsappNumber: '+8801700000001',
    niche: 'ecommerce',
    nicheLabel: 'Retail',
    templateId: 'modern-minimal',
    templateName: 'Modern Minimal',
    subdomain: 'tenant-a',
    fullDomainUrl: 'tenant-a.amaas.xyz',
    brandColor: '#2563EB',
    address: '',
    headline: 'Official Storefront',
    subheadline: 'Quality products',
    aboutText: 'About our multi-tenant business.',
    servicesOrProducts: [],
    socialLinks: {},
    customLinks: [],
    planName: 'GoAMAAS Website',
    monthlyFee: 600,
    subscriptionStatus: 'active',
    paymentStatus: 'paid',
    deploymentStatus: 'live',
    sslStatus: 'active',
    nextBillingDate: '2027-01-01',
    createdAt: '2026-01-01',
    lastUpdatedAt: '2026-01-01',
    resourceUsage: {
      pagesCount: 1,
      pagesLimit: 10,
      storageUsedMb: 10,
      storageLimitMb: 1024,
      bandwidthUsedGb: 1,
      bandwidthLimitGb: 25,
      monthlyUpdatesUsed: 0,
      monthlyUpdatesLimit: 10,
    },
    ...overrides,
  };
}

function extractIframeSrcs(html: string): string[] {
  return Array.from(html.matchAll(/<iframe[^>]+src="([^"]+)"/gi)).map((m) =>
    m[1].replace(/&amp;/g, '&')
  );
}

async function runTests() {
  console.log('=== Global Google Maps Preview System Verification ===');

  // ------------------------------------------------------------------
  // A. URL PARSING TESTS (All supported Google Maps input formats)
  // ------------------------------------------------------------------
  console.log('1. Testing URL parsing across all Google Maps input formats...');

  // 1) maps.app.goo.gl short share link
  const shortRes = validateAndNormalizeGoogleMapsUrl('https://maps.app.goo.gl/SamplePin123');
  assert.equal(shortRes.valid, true);
  assert.equal(shortRes.isShortLink, true);
  assert.equal(shortRes.normalizedUrl, 'https://maps.app.goo.gl/SamplePin123');

  // Short link alone WITHOUT address/coords must NOT inject maps.app.goo.gl into ?q=
  const unresolvedState = buildGoogleMapsEmbedState({
    mapsShareUrl: 'https://maps.app.goo.gl/SamplePin123',
  });
  assert.equal(unresolvedState.status, 'unresolved_short_link');
  assert.equal(unresolvedState.embedUrl, null);
  assert.equal(unresolvedState.openMapsUrl, 'https://maps.app.goo.gl/SamplePin123');

  // Short link WITH address falls back cleanly to address embed
  const shortWithAddr = buildGoogleMapsEmbedUrl({
    mapsShareUrl: 'https://maps.app.goo.gl/SamplePin123',
    address: 'Road 11, Banani, Dhaka',
  });
  assert.match(shortWithAddr, /^https:\/\/maps\.google\.com\/maps\?q=Road%2011%2C%20Banani%2C%20Dhaka/);

  // 2) Legacy goo.gl/maps short link
  const legacyShort = validateAndNormalizeGoogleMapsUrl('https://goo.gl/maps/LegacyCode99');
  assert.equal(legacyShort.valid, true);
  assert.equal(legacyShort.isShortLink, true);
  assert.equal(validateAndNormalizeGoogleMapsUrl('https://goo.gl/notmaps').valid, false);

  // 3) Standard Google Maps URL (?q=lat,lng)
  const stdUrl = validateAndNormalizeGoogleMapsUrl('https://www.google.com/maps?q=23.8103,90.4125');
  assert.equal(stdUrl.valid, true);
  assert.equal(stdUrl.latitude, 23.8103);
  assert.equal(stdUrl.longitude, 90.4125);

  // 4) Place URL prioritizing !3d!4d pin over viewport @lat,lng and extracting place name
  const placeUrl = validateAndNormalizeGoogleMapsUrl(
    'https://www.google.com/maps/place/Emerald+Coffee+Roasters/@23.7901,90.4001,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d23.7937!4d90.4066'
  );
  assert.equal(placeUrl.valid, true);
  assert.equal(placeUrl.latitude, 23.7937);
  assert.equal(placeUrl.longitude, 90.4066);
  assert.equal(placeUrl.placeName, 'Emerald Coffee Roasters');

  // 5) Search URL
  const searchEmbed = buildGoogleMapsEmbedUrl({
    mapsShareUrl: 'https://www.google.com/maps/search/?api=1&query=Gulshan+Circle+2+Dhaka',
  });
  assert.match(searchEmbed, /q=Gulshan%20Circle%202%20Dhaka.*output=embed/);

  // 6) Embed URL (/maps/embed?pb=...)
  const pbEmbedUrl = 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3650.0!2d90.4!3d23.79';
  const directEmbed = buildGoogleMapsEmbedUrl({ mapsShareUrl: pbEmbedUrl });
  assert.equal(directEmbed, pbEmbedUrl);
  assert.equal(isSafeGoogleMapsEmbedIframeSrc(directEmbed), true);

  // 7) Plain-text address
  const addrEmbed = buildGoogleMapsEmbedUrl({
    address: 'House 24, Sector 7, Uttara, Dhaka',
    zoomLevel: 16,
  });
  assert.equal(
    addrEmbed,
    'https://maps.google.com/maps?q=House%2024%2C%20Sector%207%2C%20Uttara%2C%20Dhaka&z=16&output=embed'
  );

  // 8) Coordinates pair + Official Embed API v1 key mode
  const parsedPair = parseCoordinatePair('22.8998, 89.5023');
  assert.deepEqual(parsedPair, { latitude: 22.8998, longitude: 89.5023 });
  assert.equal(parseCoordinatePair('House 12, Road 5'), null);

  const officialEmbed = buildGoogleMapsEmbedUrl({
    latitude: 22.8998,
    longitude: 89.5023,
    address: 'University Campus Road',
    zoomLevel: 15,
    apiKey: 'test-public-embed-key-value',
  });
  assert.equal(
    officialEmbed,
    'https://www.google.com/maps/embed/v1/place?key=test-public-embed-key-value&q=22.8998%2C89.5023&zoom=15'
  );
  const officialViewEmbed = buildGoogleMapsEmbedUrl({
    latitude: 22.8998,
    longitude: 89.5023,
    zoomLevel: 14,
    apiKey: 'test-public-embed-key-value',
  });
  assert.equal(
    officialViewEmbed,
    'https://www.google.com/maps/embed/v1/view?key=test-public-embed-key-value&center=22.8998,89.5023&zoom=14'
  );

  // ------------------------------------------------------------------
  // B. REAL COMPONENT RENDERING TESTS (React SSR DOM verification)
  // ------------------------------------------------------------------
  console.log('2. Testing real React component HTML rendering across templates & modules...');

  // 1) Shared GoogleMapsPreview component directly
  const previewHtml = renderToStaticMarkup(
    React.createElement(GoogleMapsPreview, {
      address: 'Road 7, Dhanmondi, Dhaka',
      businessName: 'Dhanmondi Studio',
      zoomLevel: 15,
      height: 360,
      variant: 'section',
    })
  );
  const previewSrcs = extractIframeSrcs(previewHtml);
  assert.equal(previewSrcs.length, 1);
  assert.match(previewSrcs[0], /^https:\/\/maps\.google\.com\/maps\?q=Road%207%2C%20Dhanmondi%2C%20Dhaka/);
  assert.match(previewHtml, /Get Directions/);
  assert.equal(previewHtml.includes('View Map'), false);
  assert.match(previewHtml, /loading="lazy"/);
  assert.match(previewHtml, /referrerPolicy="no-referrer-when-downgrade"|referrerpolicy="no-referrer-when-downgrade"/);

  // 2) WebsitePreviewRenderer: Contact, Location, Branches, Footer, About
  const multiBranchSite = makeMerchantWebsite({
    businessName: 'Horizon Retailers',
    subdomain: 'horizon',
    fullDomainUrl: 'horizon.amaas.xyz',
    address: 'Plot 10, Kemal Ataturk Ave, Dhaka',
    sections: [
      { id: 's-about', type: 'about', title: 'About', content: 'Multi-branch business', enabled: true, order: 0 },
      { id: 's-loc', type: 'location', title: 'Visit Us', enabled: true, order: 1 },
      { id: 's-contact', type: 'contact', title: 'Contact Us', enabled: true, order: 2 },
    ],
    themeSettings: {
      location: {
        placeName: 'Horizon HQ',
        address: 'Plot 10, Kemal Ataturk Ave, Dhaka',
        mapsShareUrl: 'https://maps.app.goo.gl/HorizonHQ',
        resolvedMapUrl: 'https://www.google.com/maps/place/Horizon/@23.794,90.404,17z',
        latitude: 23.794,
        longitude: 90.404,
        zoomLevel: 15,
        mapHeight: 350,
        showMap: true,
        branches: [
          {
            id: 'br-1',
            name: 'Chattogram Showroom',
            address: 'GEC Circle, Chattogram',
            latitude: 22.359,
            longitude: 91.821,
            phone: '+8801800000011',
            showMap: true,
          },
          {
            id: 'br-2',
            name: 'Sylhet Hub',
            address: 'Zindabazar, Sylhet',
            showMap: true,
          },
        ],
      },
    },
  });

  const fullStorefrontHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: multiBranchSite,
      isPublicView: true,
    })
  );
  const fullSrcs = extractIframeSrcs(fullStorefrontHtml);
  // Expect: 1 primary in Location section + 2 branches in Location section + 1 primary in Contact + 1 compact in Footer = 5 iframes
  assert.equal(fullSrcs.length, 5, `Expected 5 iframes (location + 2 branches + contact + footer), got ${fullSrcs.length}`);
  assert.ok(fullSrcs.some((s) => s.includes('23.794,90.404')));
  assert.ok(fullSrcs.some((s) => s.includes('22.359,91.821')));
  assert.ok(fullSrcs.some((s) => s.includes('Zindabazar%2C%20Sylhet')));

  // Minimal template (About + Footer only, no location/contact sections) still renders About compact map + Footer map
  const aboutOnlySite = makeMerchantWebsite({
    businessName: 'Compact Studio',
    address: 'Agrabad Commercial Area, Chattogram',
    sections: [
      { id: 's-about', type: 'about', title: 'Our Studio', content: 'Craft studio', enabled: true, order: 0 },
    ],
    themeSettings: {
      location: {
        address: 'Agrabad Commercial Area, Chattogram',
        showMap: true,
      },
    },
  });
  const aboutOnlyHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: aboutOnlySite,
      isPublicView: true,
    })
  );
  const aboutOnlySrcs = extractIframeSrcs(aboutOnlyHtml);
  assert.equal(aboutOnlySrcs.length, 2); // About Business Details map + Footer compact map
  assert.ok(aboutOnlySrcs.every((s) => s.includes('Agrabad%20Commercial%20Area')));

  // Real Estate module (properties) + Clinic module (doctors)
  const realEstateSite = makeMerchantWebsite({
    niche: 'real_estate',
    businessName: 'Metro Estates',
    address: 'Baridhara J Block, Dhaka',
    sections: [{ id: 's-props', type: 'properties', title: 'Properties', enabled: true, order: 0 }],
    businessWorkspace: {
      primaryModule: 'real_estate',
      enabledModules: ['real_estate'],
      enabledAddons: ['appointments'],
      categorySettings: {},
      customFields: [],
      properties: [
        {
          id: 'prop-1',
          title: 'Skyline Residence',
          propertyType: 'apartment',
          listingType: 'sale',
          location: 'Bashundhara Block D, Dhaka',
          price: 12000000,
          status: 'available',
        },
      ],
    },
  });
  const realEstateHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, { site: realEstateSite, isPublicView: true })
  );
  const realEstateSrcs = extractIframeSrcs(realEstateHtml);
  assert.ok(realEstateSrcs.some((s) => s.includes('Bashundhara%20Block%20D')));
  assert.ok(realEstateSrcs.some((s) => s.includes('Baridhara%20J%20Block')));

  // ------------------------------------------------------------------
  // C. DATA PERSISTENCE, SYNC & SERVER SHORT-LINK RESOLVER TESTS
  // ------------------------------------------------------------------
  console.log('3. Testing storefrontSync, DB hydration, resolve-tenant & vercel.json CSP...');

  const savedConfig = embedPublicStorefrontMetaInConfig({
    address: 'Plot 10, Kemal Ataturk Ave, Dhaka',
    sections: multiBranchSite.sections,
    themeSettings: multiBranchSite.themeSettings,
    socialLinks: { facebook: 'https://facebook.com/horizon' },
  });

  // Simulate DB row readback (refresh dashboard)
  const dbHydrated = mapDatabaseRowToSubscribedWebsite({
    id: multiBranchSite.id,
    user_id: multiBranchSite.userId,
    store_id: multiBranchSite.storeId,
    business_name: multiBranchSite.businessName,
    niche: multiBranchSite.niche,
    subdomain: multiBranchSite.subdomain,
    status: 'active',
    payment_status: 'paid',
    deployment_status: 'live',
    config: savedConfig,
  });
  assert.equal(dbHydrated.themeSettings?.location?.latitude, 23.794);
  assert.equal(dbHydrated.themeSettings?.location?.branches?.length, 2);
  assert.equal(dbHydrated.themeSettings?.location?.mapHeight, 350);

  // Simulate published public RPC hydration without top-level themeSettings (relying on __storefrontMeta)
  const slimRpcSite = mapResolvedPublicWebsitePayload({
    id: multiBranchSite.id,
    subdomain: multiBranchSite.subdomain,
    businessName: multiBranchSite.businessName,
    address: savedConfig.address,
    socialLinks: savedConfig.socialLinks,
  });
  assert.equal(slimRpcSite.themeSettings?.location?.longitude, 90.404);
  assert.equal(slimRpcSite.themeSettings?.location?.branches?.[0]?.name, 'Chattogram Showroom');

  // Verify vercel.json CSP includes official Google Maps iframe origins
  const vercelRaw = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8'));
  const rootHeaderBlock = vercelRaw.headers.find((h: any) => h.source === '/(.*)');
  const rootCsp = rootHeaderBlock.headers.find((h: any) => h.key === 'Content-Security-Policy')?.value || '';
  assert.match(rootCsp, /frame-src[^;]*https:\/\/www\.google\.com/);
  assert.match(rootCsp, /frame-src[^;]*https:\/\/maps\.google\.com/);

  // Test /api/resolve-tenant?resolveMapUrl=... handler with mocked Google redirect chain
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.startsWith('https://maps.app.goo.gl/MockShortPin')) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: 'https://www.google.com/maps/place/Central+Square/@23.7501,90.3911,17z/data=!3d23.7508!4d90.3925',
          },
        });
      }
      return new Response('<html><title>Maps</title></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }) as typeof fetch;

    const okResolve = await invokeApiHandler(resolveTenantHandler, {
      method: 'GET',
      url: '/api/resolve-tenant?resolveMapUrl=' + encodeURIComponent('https://maps.app.goo.gl/MockShortPin'),
    });
    assert.equal(okResolve.statusCode, 200);
    assert.equal(okResolve.body.ok, true);
    assert.equal(okResolve.body.latitude, 23.7508);
    assert.equal(okResolve.body.longitude, 90.3925);
    assert.equal(okResolve.body.placeName, 'Central Square');

    // SSRF / non-Google host rejection
    const ssrfReject = await invokeApiHandler(resolveTenantHandler, {
      method: 'GET',
      url: '/api/resolve-tenant?resolveMapUrl=' + encodeURIComponent('http://127.0.0.1:8080/internal'),
    });
    assert.equal(ssrfReject.statusCode, 400);
    assert.equal(ssrfReject.body.ok, false);

    // Malicious redirect hop blocking
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { Location: 'https://evil-attacker.example/steal' },
      })) as typeof fetch;
    const badHop = await invokeApiHandler(resolveTenantHandler, {
      method: 'GET',
      url: '/api/resolve-tenant?resolveMapUrl=' + encodeURIComponent('https://maps.app.goo.gl/EvilHop'),
    });
    assert.equal(badHop.statusCode, 400);
    assert.equal(badHop.body.ok, false);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // ------------------------------------------------------------------
  // D. SECURITY & MULTI-TENANT ISOLATION TESTS
  // ------------------------------------------------------------------
  console.log('4. Testing XSS rejection, malicious URL blocking, and tenant isolation...');

  const maliciousUrls = [
    'javascript:alert(document.domain)',
    'data:text/html,<script>alert(1)</script>',
    'https://evil.com/maps?q=Dhaka',
    'https://google.com.attacker.com/maps?q=Dhaka',
    '//evil.com/maps',
    'https://www.google.com/maps?q=<script>alert(1)</script>',
  ];
  for (const bad of maliciousUrls) {
    assert.equal(validateAndNormalizeGoogleMapsUrl(bad).valid, false, `Must reject: ${bad}`);
    assert.equal(isSafeGoogleMapsEmbedIframeSrc(bad), false, `Iframe must block: ${bad}`);
  }

  const sanitizedLoc = sanitizeWebsiteLocationSettings({
    address: 'Safe Street 10 <script>alert(1)</script>',
    mapsShareUrl: 'javascript:alert(1)',
    branches: [
      { id: 'b1', name: 'Bad Branch', mapsShareUrl: 'https://evil.com/phish', address: 'Valid Road 2' },
    ],
  });
  assert.equal(sanitizedLoc?.mapsShareUrl, undefined);
  assert.equal(sanitizedLoc?.address?.includes('<script>'), false);
  assert.equal(sanitizedLoc?.branches?.[0]?.mapsShareUrl, undefined);

  // Tenant A vs Tenant B isolation
  const siteA = makeMerchantWebsite({
    id: 'aaaa1111-1111-4111-8111-111111111111',
    subdomain: 'alpha',
    businessName: 'Alpha Bakery',
    address: 'Alpha Lane 1, Rajshahi',
    sections: [{ id: 'loc', type: 'location', title: 'Location', enabled: true, order: 0 }],
    themeSettings: { location: { address: 'Alpha Lane 1, Rajshahi', showMap: true } },
  });
  const siteB = makeMerchantWebsite({
    id: 'bbbb2222-2222-4222-8222-222222222222',
    subdomain: 'beta',
    businessName: 'Beta Clinic',
    address: 'Beta Avenue 9, Khulna',
    sections: [{ id: 'loc', type: 'location', title: 'Location', enabled: true, order: 0 }],
    themeSettings: { location: { address: 'Beta Avenue 9, Khulna', showMap: true } },
  });
  const htmlA = renderToStaticMarkup(React.createElement(WebsitePreviewRenderer, { site: siteA, isPublicView: true }));
  const htmlB = renderToStaticMarkup(React.createElement(WebsitePreviewRenderer, { site: siteB, isPublicView: true }));
  assert.ok(htmlA.includes('Alpha%20Lane%201') && !htmlA.includes('Beta'));
  assert.ok(htmlB.includes('Beta%20Avenue%209') && !htmlB.includes('Alpha'));

  // ------------------------------------------------------------------
  // E. LEGACY COMPATIBILITY & SHOWMAP=FALSE TOGGLE TESTS
  // ------------------------------------------------------------------
  console.log('5. Testing legacy sites without location and showMap=false toggle...');

  const legacyNoLocation = makeMerchantWebsite({
    address: '',
    sections: [
      { id: 's-about', type: 'about', title: 'About', content: 'Online-only shop', enabled: true, order: 0 },
      { id: 's-contact', type: 'contact', title: 'Contact', enabled: true, order: 1 },
    ],
    themeSettings: undefined,
  });
  const legacyHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, { site: legacyNoLocation, isPublicView: true })
  );
  assert.equal(extractIframeSrcs(legacyHtml).length, 0);

  const hiddenMapSite = makeMerchantWebsite({
    address: 'Motijheel C/A, Dhaka',
    sections: [
      { id: 's-loc', type: 'location', title: 'Location', enabled: true, order: 0 },
      { id: 's-contact', type: 'contact', title: 'Contact', enabled: true, order: 1 },
    ],
    themeSettings: {
      location: {
        address: 'Motijheel C/A, Dhaka',
        showMap: false,
      },
    },
  });
  const hiddenMapHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, { site: hiddenMapSite, isPublicView: true })
  );
  assert.equal(extractIframeSrcs(hiddenMapHtml).length, 0);
  assert.match(hiddenMapHtml, /Motijheel C\/A, Dhaka/);
  assert.match(hiddenMapHtml, /Get Directions/);

  console.log('ALL GLOBAL GOOGLE MAPS PREVIEW TESTS PASSED.');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
