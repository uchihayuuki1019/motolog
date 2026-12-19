// Supabase Edge Function: resolve-maps-url
// Google マップ共有URL（maps.app.goo.gl 等）を厳格な SSRF 対策のもとで展開して最終 URL を返す
// - 許可ホストホワイトリスト（7ドメインのみ）・https限定・IP/localhost拒否・手動リダイレクト最大5ホップ
// - HTTP 200 HTML 応答時の meta refresh / canonical / og:url / maps URL 抽出（最大256KB・ホワイトリスト再検証）
// - iOS 共有リンク（?q=住所+施設名&ftid=... のように座標を含まない展開先）の座標補完（国土地理院API / Stadia Maps Geocoding）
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

  return { ok: true, url: parsed };
}

function urlHasDirectCoordinates(urlStr: string): boolean {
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
    .replace(/&#47;/g, '/')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&');
}

/**
 * HTTP 200 HTML から次の Google マップ候補 URL を安全に抽出する（必ずホワイトリスト検証を通す）
 */
function extractCandidateMapsUrlFromHtml(html: string, baseUrl: string): string | null {
  if (!html) return null;
  const candidates: string[] = [];

  // 1. <meta http-equiv="refresh" content="0;url=...">
  const refreshMatch = html.match(
    /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"';\s>]+)/i
  );
  if (refreshMatch?.[1]) candidates.push(decodeHtmlEntities(refreshMatch[1]));

  // 2. <link rel="canonical" href="...">
  const canonMatch = html.match(/<link[^>]+rel=["']?canonical["']?[^>]+href=["']([^"']+)["']/i);
  if (canonMatch?.[1]) candidates.push(decodeHtmlEntities(canonMatch[1]));

  // 3. <meta property="og:url" content="...">
  const ogMatch = html.match(/<meta[^>]+property=["']?og:url["']?[^>]+content=["']([^"']+)["']/i);
  if (ogMatch?.[1]) candidates.push(decodeHtmlEntities(ogMatch[1]));

  // 4. ページ内の https://www.google.com/maps/... または https://maps.google.com/...
  const inlineMatches = html.match(
    /https:\/\/(?:www\.google\.(?:com|co\.jp)|maps\.google\.com)\/maps[^\s"'<>\\]+/gi
  );
  if (inlineMatches) {
    for (const m of inlineMatches.slice(0, 6)) {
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
    // 同じ短縮ドメインへの自己参照はスキップ
    const h = check.url.hostname.toLowerCase();
    if (h === 'maps.app.goo.gl' || h === 'goo.gl') continue;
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

function parseAddressAndPlaceLabel(rawQuery: string): {
  addressQuery: string;
  placeLabel: string;
  fullClean: string;
} {
  const fullClean = String(rawQuery || '')
    .replace(/〒\s*\d{3}[-−ー]?\d{4}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!fullClean) return { addressQuery: '', placeLabel: '', fullClean: '' };

  const tokens = fullClean.split(' ').filter(Boolean);
  // 日本の住所トークン（都道府県を含む先頭部分）と後ろの施設名を分離
  const hasJpPref = /^(?:北海道|東京都|(?:京都|大阪)府|.{2,3}県)/.test(tokens[0] || '');
  if (hasJpPref && tokens.length >= 2) {
    const addressQuery = toHalfWidthDigitsAndHyphen(tokens[0]);
    const placeLabel = tokens.slice(1).join(' ').slice(0, 80);
    return { addressQuery, placeLabel, fullClean };
  }
  return {
    addressQuery: toHalfWidthDigitsAndHyphen(fullClean),
    placeLabel: fullClean.slice(0, 80),
    fullClean,
  };
}

/**
 * 展開後 URL が ?q=住所+施設名&ftid=... で座標を含まない場合のサーバー側ジオコーディング補完
 * 1) 日本住所は国土地理院住所検索 API（無料・キー不要・高精度）
 * 2) フォールバックで Stadia Maps Geocoding API（STADIA_MAPS_API_KEY 設定時）
 */
async function geocodeFallbackFromQuery(
  rawQuery: string
): Promise<{ lat: number; lng: number; label: string; provider: string } | null> {
  const { addressQuery, placeLabel, fullClean } = parseAddressAndPlaceLabel(rawQuery);
  if (!addressQuery) return null;

  // 1. 日本の住所なら国土地理院住所検索 API を最優先
  if (/(?:北海道|東京都|(?:京都|大阪)府|.{2,3}県)/.test(addressQuery)) {
    try {
      const gsiUrl = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(addressQuery)}`;
      const res = await fetchWithTimeout(gsiUrl, { method: 'GET' }, GEOCODE_TIMEOUT_MS);
      if (res.ok) {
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
              lat: Number(lat.toFixed(6)),
              lng: Number(lng.toFixed(6)),
              label: placeLabel || String(first?.properties?.title || fullClean).slice(0, 80),
              provider: 'gsi',
            };
          }
        }
      }
    } catch {
      // フォールバックへ
    }
  }

  // 2. Stadia Maps Geocoding API（STADIA_MAPS_API_KEY がある場合）
  const stadiaKey = (Deno.env.get('STADIA_MAPS_API_KEY') || '').trim();
  if (stadiaKey) {
    try {
      const stadiaUrl = `https://api.stadiamaps.com/geocoding/v1/search?text=${encodeURIComponent(fullClean)}&size=1&api_key=${encodeURIComponent(stadiaKey)}`;
      const res = await fetchWithTimeout(stadiaUrl, { method: 'GET' }, GEOCODE_TIMEOUT_MS);
      if (res.ok) {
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
              lat: Number(lat.toFixed(6)),
              lng: Number(lng.toFixed(6)),
              label: placeLabel || String(feat?.properties?.name || fullClean).slice(0, 80),
              provider: 'stadia',
            };
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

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

      const host = check.url.hostname.toLowerCase();
      const isShortHost = host === 'maps.app.goo.gl' || host === 'goo.gl';

      // フル Google マップ URL に既に座標情報があれば終了
      if (!isShortHost && urlHasDirectCoordinates(currentUrl)) {
        break;
      }

      const res = await fetchWithTimeout(
        currentUrl,
        {
          method: 'GET',
          redirect: 'manual',
          headers: {
            // maps.app.goo.gl はブラウザUAだとJSリダイレクトHTML(200)を返すことがあるため短縮ドメインは専用UA、それ以外はブラウザUA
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
            message: 'リダイレクト先が許可されていないドメインでした。',
          });
        }
        currentUrl = nextCheck.url.toString();
        hops += 1;
        continue;
      }

      // HTTP 200 の場合：HTML 内から meta refresh / canonical / og:url / maps URL を安全に抽出
      if (res.status >= 200 && res.status < 300) {
        const html = await readTextLimited(res, MAX_HTML_BYTES);
        const extractedFromHtml = extractCandidateMapsUrlFromHtml(html, currentUrl);
        if (extractedFromHtml) {
          currentUrl = extractedFromHtml;
          hops += 1;
          continue;
        }
        // 短縮リンクに ?g_st=ic 等が付いていて 200 HTML になってしまった場合はパラメータ除去版で 1 回だけ再試行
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

    // 展開後の最終 URL に座標が無いが ?q=<住所・施設名> がある場合、ジオコーディングで座標を補完
    let resolvedPlace: { lat: number; lng: number; label: string; provider: string } | null = null;
    if (!urlHasDirectCoordinates(currentUrl)) {
      try {
        const finalParsed = new URL(currentUrl);
        const qVal = finalParsed.searchParams.get('q') || finalParsed.searchParams.get('query') || '';
        if (qVal.trim()) {
          resolvedPlace = await geocodeFallbackFromQuery(qVal);
        }
      } catch {
        // ignore
      }
    }

    return jsonResponse(req, 200, {
      ok: true,
      resolvedUrl: currentUrl,
      hops,
      ...(resolvedPlace ? { resolvedPlace } : {}),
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
