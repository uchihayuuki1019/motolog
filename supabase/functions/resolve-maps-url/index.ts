// Supabase Edge Function: resolve-maps-url
// Google マップ共有URL（maps.app.goo.gl 等）を厳格な SSRF 対策のもとで展開して最終 URL を返す
// - 許可ホストホワイトリスト（7ドメインのみ）・https限定・IP/localhost拒否・手動リダイレクト最大5ホップ
// - /maps/api/（staticmap, streetview 等）・画像パス・og:image / twitter:image を徹底除外
// - 本物の場所ページ URL（/maps/place/・/maps/dir/・?q= 等）到達後は HTML 本文スクレイピングで上書きしない
// - 座標なし ?q= 形式（iOS 共有リンク等）は国土地理院API → Stadia Maps Geocoding で補完し、診断フィールドを返す
import {
  buildCorsHeaders,
  fetchWithTimeout,
  jsonResponse,
  requireAuthenticatedUser,
} from '../_shared/corsAndAuth.ts';

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'google.co.jp',
  'www.google.co.jp',
]);

const MAX_HOPS = 5;
const HOP_TIMEOUT_MS = 6000;
const GEOCODE_TIMEOUT_MS = 5000;
const MAX_HTML_BYTES = 262144; // 256KB

const SHORT_LINK_UA = 'MotoLogRouteResolver/1.0';
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function extractFirstHttpsUrl(rawInput: string): string | null {
  const text = String(rawInput || '').trim();
  if (!text) return null;
  const match = text.match(/https:\/\/[^\s<>"'\]）)」』]+/i);
  if (!match) return null;
  return match[0].replace(/[.,;!?。、]+$/, '');
}

/**
 * /maps/api/（staticmap, streetview 等）やタイル・画像アセット URL を徹底除外する
 */
function isDisallowedMapsAssetPath(urlObj: URL): boolean {
  const p = (urlObj.pathname || '').toLowerCase();
  if (
    p.includes('/maps/api/') ||
    p.includes('/maps/vt/') ||
    p.includes('/maps/preview/') ||
    p.includes('/_/') ||
    p.includes('/images/') ||
    p.includes('/favicon') ||
    p.includes('/staticmap') ||
    p.includes('/streetview')
  ) {
    return true;
  }
  if (/\.(?:png|jpe?g|webp|gif|svg|ico|css|js)$/i.test(p)) {
    return true;
  }
  return false;
}

function validateAllowedMapsUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; code: string; message: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: '有効な URL 形式ではありません。',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'DISALLOWED_PROTOCOL',
      message: 'https:// の Google マップ URL のみ対応しています。',
    };
  }

  if (parsed.username || parsed.password || parsed.port) {
    return {
      ok: false,
      code: 'DISALLOWED_URL_FORMAT',
      message: '許可されていない URL 形式です。',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_MAPS_HOSTS.has(host)) {
    return {
      ok: false,
      code: 'DISALLOWED_HOST',
      message: `許可されていないドメインです（${host}）。Google マップの共有リンクを指定してください。`,
    };
  }

  if (isDisallowedMapsAssetPath(parsed)) {
    return {
      ok: false,
      code: 'DISALLOWED_ASSET_URL',
      message: '地図画像・APIアセット URL は対象外です。',
    };
  }

  return { ok: true, url: parsed };
}

function isShortMapsHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'maps.app.goo.gl' || h === 'goo.gl';
}

function isSubstantiveMapsPageUrl(urlObj: URL): boolean {
  if (isShortMapsHost(urlObj.hostname) || isDisallowedMapsAssetPath(urlObj)) {
    return false;
  }
  const p = urlObj.pathname || '';
  if (/\/maps\/(place|dir)\//i.test(p)) return true;
  if (
    urlObj.searchParams.has('q') ||
    urlObj.searchParams.has('query') ||
    urlObj.searchParams.has('ftid') ||
    urlObj.searchParams.has('cid') ||
    urlObj.searchParams.has('origin') ||
    urlObj.searchParams.has('destination')
  ) {
    return true;
  }
  return false;
}

function urlHasDirectCoordinates(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    if (isDisallowedMapsAssetPath(u)) return false;
  } catch {
    return false;
  }
  return (
    /!1d-?\d+(?:\.\d+)?!2d-?\d+(?:\.\d+)?/.test(urlStr) ||
    /!3d-?\d+(?:\.\d+)?!4d-?\d+(?:\.\d+)?/.test(urlStr) ||
    /@-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?/.test(urlStr) ||
    /[?&](?:q|query|ll)=-?\d+(?:\.\d+)?(?:%2C|,)-?\d+(?:\.\d+)?/i.test(urlStr)
  );
}

async function readTextLimited(res: Response, maxBytes = MAX_HTML_BYTES): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remain = maxBytes - total;
      chunks.push(value.byteLength > remain ? value.slice(0, remain) : value);
      total += Math.min(value.byteLength, remain);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#47;/gi, '/')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&');
}

/**
 * HTTP 200 HTML から次の Google マップページ候補 URL を安全に抽出する
 * - 優先順: 1) meta refresh → 2) link rel="canonical" / meta property="og:url" → 3) 厳格フィルタ済み /maps/place/・/maps/dir/・/maps?q=
 * - og:image / twitter:image や /maps/api/（staticmap 等）は徹底除外
 */
export function extractCandidateMapsUrlFromHtml(html: string, baseUrl: string): string | null {
  if (!html) return null;

  // og:image / twitter:image の meta タグを事前に除去して絶対に拾わないようにする
  const sanitizedHtml = html.replace(
    /<meta[^>]+(?:property|name)=["']?(?:og:image|twitter:image)[^"']*["']?[^>]*>/gi,
    ''
  );

  const candidates: string[] = [];

  // 1. <meta http-equiv="refresh" content="0;url=...">
  const refreshMatch = sanitizedHtml.match(
    /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"';\s>]+)/i
  );
  if (refreshMatch?.[1]) candidates.push(decodeHtmlEntities(refreshMatch[1]));

  // 2. <link rel="canonical" href="..."> / <meta property="og:url" content="...">
  const canonMatch = sanitizedHtml.match(
    /<link[^>]+rel=["']?canonical["']?[^>]+href=["']([^"']+)["']/i
  );
  if (canonMatch?.[1]) candidates.push(decodeHtmlEntities(canonMatch[1]));

  const ogUrlMatch = sanitizedHtml.match(
    /<meta[^>]+property=["']?og:url["']?[^>]+content=["']([^"']+)["']/i
  );
  if (ogUrlMatch?.[1]) candidates.push(decodeHtmlEntities(ogUrlMatch[1]));

  // 3. 厳格フィルタ済みページ URL のみ（/maps/place/・/maps/dir/・/maps?q=）
  const strictInlineMatches = sanitizedHtml.match(
    /https:\/\/(?:www\.google\.(?:com|co\.jp)|google\.(?:com|co\.jp)|maps\.google\.com)\/(?:maps\/(?:place|dir)\/[^\s"'<>\\]+|maps\?[^\s"'<>\\]*\bq=[^\s"'<>\\]+)/gi
  );
  if (strictInlineMatches) {
    for (const m of strictInlineMatches.slice(0, 6)) {
      candidates.push(decodeHtmlEntities(m));
    }
  }

  for (const raw of candidates) {
    let resolved: string;
    try {
      resolved = new URL(raw, baseUrl).toString();
    } catch {
      continue;
    }
    if (resolved === baseUrl) continue;
    const check = validateAllowedMapsUrl(resolved);
    if (!check.ok) continue;
    if (isShortMapsHost(check.url.hostname)) continue;
    if (!isSubstantiveMapsPageUrl(check.url) && !urlHasDirectCoordinates(check.url.toString())) {
      continue;
    }
    return check.url.toString();
  }
  return null;
}

function stripIosShareParams(urlObj: URL): string | null {
  const copy = new URL(urlObj.toString());
  let removed = false;
  for (const key of ['g_st', 'skid', 'g_ep', 'lucs', 'shh']) {
    if (copy.searchParams.has(key)) {
      copy.searchParams.delete(key);
      removed = true;
    }
  }
  return removed ? copy.toString() : null;
}

function toHalfWidthDigitsAndHyphen(s: string): string {
  return s
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[−ー―‐]/g, '-');
}

export function parseAddressAndPlaceLabel(rawQuery: string): {
  addressCandidates: string[];
  placeLabel: string;
  fullClean: string;
  isJapaneseAddress: boolean;
} {
  const fullClean = String(rawQuery || '')
    .replace(/〒\s*\d{3}[-−ー―]?\d{4}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!fullClean) {
    return { addressCandidates: [], placeLabel: '', fullClean: '', isJapaneseAddress: false };
  }

  const normalizedFull = toHalfWidthDigitsAndHyphen(fullClean);
  const tokens = fullClean.split(' ').filter(Boolean);
  const firstHalf = toHalfWidthDigitsAndHyphen(tokens[0] || '');
  const isJapaneseAddress = /(?:北海道|東京都|(?:京都|大阪)府|.{2,3}県)/.test(normalizedFull);

  const candidates: string[] = [];
  let placeLabel = fullClean.slice(0, 80);

  if (isJapaneseAddress && tokens.length >= 2 && /^(?:北海道|東京都|(?:京都|大阪)府|.{2,3}県)/.test(firstHalf)) {
    // 1) 郵便番号・施設名を除いた住所（例: 神奈川県横浜市港南区芹が谷5丁目54-8）
    candidates.push(firstHalf);
    // 2) 「丁目」をハイフン化した表記ゆれ（例: 神奈川県横浜市港南区芹が谷5-54-8）
    const hyphenated = firstHalf.replace(/(\d+)丁目/g, '$1-');
    if (hyphenated !== firstHalf) candidates.push(hyphenated);
    placeLabel = tokens.slice(1).join(' ').slice(0, 80);
  }
  if (!candidates.includes(normalizedFull)) {
    candidates.push(normalizedFull);
  }

  return {
    addressCandidates: candidates,
    placeLabel,
    fullClean,
    isJapaneseAddress,
  };
}

interface GeocodeOutcome {
  place: { lat: number; lng: number; label: string; provider: string } | null;
  geocodeStatus: string;
  geocodeError?: string;
}

/**
 * 展開後 URL が ?q=住所+施設名&ftid=... で座標を含まない場合のサーバー側ジオコーディング補完
 * 1) 日本住所は国土地理院住所検索 API（無料・キー不要・段階的正規化リトライ）
 * 2) 日本以外（台湾等）や空応答時は Stadia Maps Geocoding API（STADIA_MAPS_API_KEY 設定時）
 */
async function geocodeFallbackFromQuery(rawQuery: string): Promise<GeocodeOutcome> {
  const { addressCandidates, placeLabel, fullClean, isJapaneseAddress } =
    parseAddressAndPlaceLabel(rawQuery);
  if (addressCandidates.length === 0) {
    return { place: null, geocodeStatus: 'no_query' };
  }

  let lastError = '';

  // 1. 日本の住所なら国土地理院住所検索 API を段階的に試行
  if (isJapaneseAddress) {
    for (const candidate of addressCandidates) {
      try {
        const gsiUrl = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(candidate)}`;
        const res = await fetchWithTimeout(gsiUrl, { method: 'GET' }, GEOCODE_TIMEOUT_MS);
        if (!res.ok) {
          lastError = `GSI_HTTP_${res.status}`;
          continue;
        }
        const list = await res.json().catch(() => null);
        const first = Array.isArray(list) ? list[0] : null;
        const coords = first?.geometry?.coordinates;
        if (Array.isArray(coords) && coords.length >= 2) {
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            lat >= -90 &&
            lat <= 90 &&
            lng >= -180 &&
            lng <= 180 &&
            !(lat === 0 && lng === 0)
          ) {
            return {
              place: {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                label: placeLabel || String(first?.properties?.title || fullClean).slice(0, 80),
                provider: 'gsi',
              },
              geocodeStatus: 'ok_gsi',
            };
          }
        }
      } catch (err) {
        lastError =
          err instanceof DOMException && err.name === 'AbortError'
            ? 'GSI_TIMEOUT'
            : 'GSI_NETWORK_ERROR';
      }
    }
  }

  // 2. Stadia Maps Geocoding API（日本以外・台湾等、または国土地理院が空だった場合のフォールバック）
  const stadiaKey = (Deno.env.get('STADIA_MAPS_API_KEY') || '').trim();
  if (!stadiaKey) {
    return {
      place: null,
      geocodeStatus: isJapaneseAddress ? 'no_match' : 'api_key_missing',
      geocodeError: lastError || (isJapaneseAddress ? 'GSI_EMPTY_AND_NO_STADIA_KEY' : 'STADIA_KEY_MISSING'),
    };
  }

  for (const candidate of [fullClean, ...addressCandidates]) {
    if (!candidate) continue;
    try {
      const stadiaUrl = `https://api.stadiamaps.com/geocoding/v1/search?text=${encodeURIComponent(candidate)}&size=1&api_key=${encodeURIComponent(stadiaKey)}`;
      const res = await fetchWithTimeout(stadiaUrl, { method: 'GET' }, GEOCODE_TIMEOUT_MS);
      if (res.status === 429) {
        return { place: null, geocodeStatus: 'rate_limited', geocodeError: 'STADIA_HTTP_429' };
      }
      if (!res.ok) {
        lastError = `STADIA_HTTP_${res.status}`;
        continue;
      }
      const json = await res.json().catch(() => null);
      const feat = Array.isArray(json?.features) ? json.features[0] : null;
      const coords = feat?.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        if (
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          lat >= -90 &&
          lat <= 90 &&
          lng >= -180 &&
          lng <= 180 &&
          !(lat === 0 && lng === 0)
        ) {
          return {
            place: {
              lat: Number(lat.toFixed(6)),
              lng: Number(lng.toFixed(6)),
              label: placeLabel || String(feat?.properties?.name || fullClean).slice(0, 80),
              provider: 'stadia',
            },
            geocodeStatus: 'ok_stadia',
          };
        }
      }
    } catch (err) {
      lastError =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'STADIA_TIMEOUT'
          : 'STADIA_NETWORK_ERROR';
    }
  }

  return {
    place: null,
    geocodeStatus: 'no_match',
    geocodeError: lastError || 'NO_GEOCODE_RESULT',
  };
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
    }
    if (req.method !== 'POST') {
      return jsonResponse(req, 405, {
        ok: false,
        code: 'METHOD_NOT_ALLOWED',
        message: 'POST リクエストのみ対応しています。',
      });
    }

    const auth = await requireAuthenticatedUser(req);
    if (!auth.ok) return auth.response;

    let body: { text?: string; url?: string };
    try {
      body = await req.json();
    } catch {
      return jsonResponse(req, 400, {
        ok: false,
        code: 'INVALID_JSON',
        message: 'リクエスト本文の JSON が不正です。',
      });
    }

    const rawText = String(body?.url || body?.text || '').trim();
    if (rawText.length > 4000) {
      return jsonResponse(req, 400, {
        ok: false,
        code: 'INPUT_TOO_LONG',
        message: '入力テキストが長すぎます。',
      });
    }

    const extracted = extractFirstHttpsUrl(rawText);
    if (!extracted) {
      return jsonResponse(req, 400, {
        ok: false,
        code: 'URL_NOT_FOUND',
        message: '入力から https:// の URL を見つけられませんでした。',
      });
    }

    const initialCheck = validateAllowedMapsUrl(extracted);
    if (!initialCheck.ok) {
      return jsonResponse(req, 400, {
        ok: false,
        code: initialCheck.code,
        message: initialCheck.message,
      });
    }

    let currentUrl = initialCheck.url.toString();
    let hops = 0;
    let retriedWithoutShareParams = false;
    let capturedQuery = '';

    const captureQueryFromUrl = (u: URL) => {
      const q = (u.searchParams.get('q') || u.searchParams.get('query') || '').trim();
      if (q && !capturedQuery) capturedQuery = q;
    };
    captureQueryFromUrl(initialCheck.url);

    try {
      for (let i = 0; i < MAX_HOPS; i += 1) {
        const check = validateAllowedMapsUrl(currentUrl);
        if (!check.ok) {
          return jsonResponse(req, 400, {
            ok: false,
            code: check.code,
            message: check.message,
          });
        }
        captureQueryFromUrl(check.url);

        const isShortHost = isShortMapsHost(check.url.hostname);

        // フル Google マップ URL に既に直接座標があれば即確定
        if (!isShortHost && urlHasDirectCoordinates(currentUrl)) {
          break;
        }

        const res = await fetchWithTimeout(
          currentUrl,
          {
            method: 'GET',
            redirect: 'manual',
            headers: {
              'User-Agent': isShortHost ? SHORT_LINK_UA : BROWSER_UA,
              'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
          },
          HOP_TIMEOUT_MS
        );

        if (res.status >= 300 && res.status < 400) {
          try {
            await res.body?.cancel();
          } catch {
            // ignore
          }
          const location = res.headers.get('location');
          if (!location) break;
          let nextUrlStr: string;
          try {
            nextUrlStr = new URL(location, currentUrl).toString();
          } catch {
            return jsonResponse(req, 400, {
              ok: false,
              code: 'INVALID_REDIRECT',
              message: 'リダイレクト先 URL が不正です。',
            });
          }
          const nextCheck = validateAllowedMapsUrl(nextUrlStr);
          if (!nextCheck.ok) {
            return jsonResponse(req, 400, {
              ok: false,
              code: nextCheck.code,
              message: 'リダイレクト先が許可されていないドメインまたはアセット URL でした。',
            });
          }
          currentUrl = nextCheck.url.toString();
          captureQueryFromUrl(nextCheck.url);
          hops += 1;
          continue;
        }

        // HTTP 200 の場合：
        // すでに有効な場所ページ URL（/maps/place/・/maps/dir/・?q= 等）に到達していれば、
        // HTML 本文のスクレイピングで別 URL（staticmap 等）へ上書きせず即確定する
        if (res.status >= 200 && res.status < 300) {
          if (isSubstantiveMapsPageUrl(check.url)) {
            try {
              await res.body?.cancel();
            } catch {
              // ignore
            }
            break;
          }

          const html = await readTextLimited(res, MAX_HTML_BYTES);
          const extractedFromHtml = extractCandidateMapsUrlFromHtml(html, currentUrl);
          if (extractedFromHtml) {
            currentUrl = extractedFromHtml;
            try {
              captureQueryFromUrl(new URL(currentUrl));
            } catch {
              // ignore
            }
            hops += 1;
            continue;
          }
          // 短縮リンクに ?g_st=ic 等が付いていて 200 HTML になった場合はパラメータ除去版で 1 回だけ再試行
          if (isShortHost && !retriedWithoutShareParams) {
            const stripped = stripIosShareParams(check.url);
            if (stripped && stripped !== currentUrl) {
              retriedWithoutShareParams = true;
              currentUrl = stripped;
              continue;
            }
          }
          break;
        }

        try {
          await res.body?.cancel();
        } catch {
          // ignore
        }
        break;
      }

      // 展開後の最終 URL に直接座標が無い場合、保持した ?q= からジオコーディング補完
      let resolvedPlace: { lat: number; lng: number; label: string; provider: string } | null = null;
      let geocodeStatus = 'skipped_has_coords';
      let geocodeError: string | undefined;

      if (!urlHasDirectCoordinates(currentUrl)) {
        let queryForGeocode = capturedQuery;
        try {
          const finalParsed = new URL(currentUrl);
          const finalQ = (
            finalParsed.searchParams.get('q') ||
            finalParsed.searchParams.get('query') ||
            ''
          ).trim();
          if (finalQ) queryForGeocode = finalQ;
        } catch {
          // ignore
        }

        if (queryForGeocode) {
          const geo = await geocodeFallbackFromQuery(queryForGeocode);
          resolvedPlace = geo.place;
          geocodeStatus = geo.geocodeStatus;
          geocodeError = geo.geocodeError;
        } else {
          geocodeStatus = 'no_query';
        }
      }

      return jsonResponse(req, 200, {
        ok: true,
        resolvedUrl: currentUrl,
        hops,
        resolvedPlace,
        geocodeStatus,
        ...(geocodeError ? { geocodeError } : {}),
      });
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      return jsonResponse(req, isAbort ? 504 : 502, {
        ok: false,
        code: isAbort ? 'UPSTREAM_TIMEOUT' : 'RESOLVE_FAILED',
        message: isAbort
          ? 'Google マップ URL の展開がタイムアウトしました。少し待ってから再試行してください。'
          : 'Google マップ URL の展開に失敗しました。',
      });
    }
  });
}
