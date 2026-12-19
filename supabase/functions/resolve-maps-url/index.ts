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
  const p = urlObj.pathname || '/';
  if (/\/maps\/(place|dir)\//i.test(p)) return true;
  const isMapsRootOrPath = p === '/' || p === '' || /^\/maps(?:\/|$)/i.test(p);
  if (
    isMapsRootOrPath &&
    (urlObj.searchParams.has('q') ||
      urlObj.searchParams.has('query') ||
      urlObj.searchParams.has('ftid') ||
      urlObj.searchParams.has('cid') ||
      urlObj.searchParams.has('origin') ||
      urlObj.searchParams.has('destination'))
  ) {
    return true;
  }
  return false;
}

function urlHasDirectPinCoordinates(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    if (isDisallowedMapsAssetPath(u)) return false;
  } catch {
    return false;
  }
  return (
    /!1d-?\d+(?:\.\d+)?!2d-?\d+(?:\.\d+)?/.test(urlStr) ||
    /!3d-?\d+(?:\.\d+)?!4d-?\d+(?:\.\d+)?/.test(urlStr) ||
    /[?&](?:q|query|ll)=-?\d+(?:\.\d+)?(?:%2C|,)-?\d+(?:\.\d+)?/i.test(urlStr)
  );
}

function urlHasDirectCoordinates(urlStr: string): boolean {
  if (urlHasDirectPinCoordinates(urlStr)) return true;
  try {
    const u = new URL(urlStr);
    if (isDisallowedMapsAssetPath(u)) return false;
    // @lat,lng はカメラ中心のため、/maps/place/<名称> や ?q=<文字列> がある場合はピン座標扱いしない
    const hasPlaceName = /\/maps\/place\/[^/@]+/i.test(u.pathname || '');
    const hasTextQuery = Boolean((u.searchParams.get('q') || u.searchParams.get('query') || '').trim());
    if (hasPlaceName || hasTextQuery) return false;
  } catch {
    return false;
  }
  return /@-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?/.test(urlStr);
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

  // 3. 厳格フィルタ済みページ URL のみ（/maps/place/・/maps/dir/・/maps?q=・maps.google.com?q=）
  const strictInlineMatches = sanitizedHtml.match(
    /https:\/\/(?:www\.google\.(?:com|co\.jp)|google\.(?:com|co\.jp)|maps\.google\.com)(?:\/maps\/(?:place|dir)\/[^\s"'<>\\]+|\/maps\?[^\s"'<>\\]*\bq=[^\s"'<>\\]+|\/?\?[^\s"'<>\\]*\bq=[^\s"'<>\\]+)/gi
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

const JP_PREF_RE = /(北海道|東京都|(?:京都|大阪)府|[^\s、,]{2,3}県)/;
const JP_CITY_RE =
  /([^\s、,都道府県]{1,8}(?:市|特別区|区|郡[^\s、,]{1,6}(?:町|村)|町|村))/;
const JP_PREF_TO_JIS_CODE: Record<string, string> = {
  北海道: '01', 青森県: '02', 岩手県: '03', 宮城県: '04', 秋田県: '05',
  山形県: '06', 福島県: '07', 茨城県: '08', 栃木県: '09', 群馬県: '10',
  埼玉県: '11', 千葉県: '12', 東京都: '13', 神奈川県: '14', 新潟県: '15',
  富山県: '16', 石川県: '17', 福井県: '18', 山梨県: '19', 長野県: '20',
  岐阜県: '21', 静岡県: '22', 愛知県: '23', 三重県: '24', 滋賀県: '25',
  京都府: '26', 大阪府: '27', 兵庫県: '28', 奈良県: '29', 和歌山県: '30',
  鳥取県: '31', 島根県: '32', 岡山県: '33', 広島県: '34', 山口県: '35',
  徳島県: '36', 香川県: '37', 愛媛県: '38', 高知県: '39', 福岡県: '40',
  佐賀県: '41', 長崎県: '42', 熊本県: '43', 大分県: '44', 宮崎県: '45',
  鹿児島県: '46', 沖縄県: '47',
};

export function extractJapaneseAdminParts(text: string): {
  prefecture: string;
  municipality: string;
  subWard: string;
  stationName: string;
  withoutPrefecture: string;
} {
  const cleaned = toHalfWidthDigitsAndHyphen(String(text || ''))
    .replace(/〒\s*\d{3}-?\d{4}/g, ' ')
    .replace(/日本[、,\s]*/g, ' ')
    .trim();
  const prefMatch = cleaned.match(JP_PREF_RE);
  const prefecture = prefMatch ? prefMatch[1] : '';
  let municipality = '';
  let subWard = '';
  let afterPref = cleaned;
  let afterAdmin = cleaned;

  if (prefMatch && prefMatch.index != null) {
    afterPref = cleaned.slice(prefMatch.index + prefecture.length).trim();
    afterAdmin = afterPref;
    const cityMatch = afterPref.match(
      /^([^\s、,0-9]{1,8}(?:市|区|郡[^\s、,0-9]{1,6}(?:町|村)|町|村))/
    );
    if (cityMatch) {
      municipality = cityMatch[1];
      const afterCity = afterPref.slice(municipality.length);
      afterAdmin = afterCity.trim();
      const wardMatch = afterCity.match(/^([^\s、,0-9]{1,6}区)/);
      if (municipality.endsWith('市') && wardMatch) {
        subWard = wardMatch[1];
        afterAdmin = afterCity.slice(subWard.length).trim();
      }
    }
  } else {
    const cityMatch = cleaned.match(JP_CITY_RE);
    if (cityMatch) {
      municipality = cityMatch[1];
      if (cityMatch.index != null) {
        afterAdmin = cleaned.slice(cityMatch.index + municipality.length).trim();
      }
    }
  }

  // 都道府県・市区町村を除いた文字列から駅名を抽出する（「神奈川県片瀬江ノ島駅」→「片瀬江ノ島駅」）
  const stationSource = (prefMatch && prefMatch.index === 0 ? afterAdmin : cleaned)
    .replace(JP_PREF_RE, ' ')
    .trim();
  const stationMatch = stationSource.match(/([^\s、,「」()（）]{2,20}駅)/);
  const stationName = stationMatch ? stationMatch[1] : '';
  const withoutPrefecture =
    prefMatch && prefMatch.index === 0 ? afterPref : cleaned;

  return { prefecture, municipality, subWard, stationName, withoutPrefecture };
}

export function parseAddressAndPlaceLabel(rawQuery: string): {
  addressCandidates: string[];
  placeLabel: string;
  fullClean: string;
  isJapaneseAddress: boolean;
  expectedPref: string;
  expectedCity: string;
  expectedSubWard: string;
  stationName: string;
} {
  const fullClean = String(rawQuery || '')
    .replace(/〒\s*\d{3}[-−ー―]?\d{4}/g, ' ')
    .replace(/^日本[、,\s]+/g, '')
    .replace(/[、,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!fullClean) {
    return {
      addressCandidates: [],
      placeLabel: '',
      fullClean: '',
      isJapaneseAddress: false,
      expectedPref: '',
      expectedCity: '',
      expectedSubWard: '',
      stationName: '',
    };
  }

  const normalizedFull = toHalfWidthDigitsAndHyphen(fullClean);
  const admin = extractJapaneseAdminParts(normalizedFull);
  const isJapaneseAddress = Boolean(admin.prefecture || admin.stationName);

  const candidates: string[] = [];
  const pushUnique = (val: string) => {
    const v = String(val || '').trim();
    if (!v) return;
    // 都道府県名だけの広域クエリは絶対に検索候補へ入れない
    if (admin.prefecture && v === admin.prefecture) return;
    if (!candidates.includes(v)) candidates.push(v);
  };

  let placeLabel = fullClean.slice(0, 80);

  // 1) 都道府県＋市区町村を含む住所がある場合、郵便番号・駅名を除いた「都道府県〜番地」を最優先
  const prefMatch = normalizedFull.match(JP_PREF_RE);
  if (prefMatch && prefMatch.index != null) {
    const beforePref = normalizedFull.slice(0, prefMatch.index).trim();
    const fromPref = normalizedFull.slice(prefMatch.index).trim();
    const fromPrefTokens = fromPref.split(' ').filter(Boolean);
    const addrHead = fromPrefTokens[0] || '';
    const trailingLabel = fromPrefTokens.slice(1).join(' ').trim();

    if (admin.municipality && addrHead && addrHead.includes(admin.municipality)) {
      pushUnique(addrHead);
      const hyphenated = addrHead.replace(/(\d+)丁目/g, '$1-');
      if (hyphenated !== addrHead) pushUnique(hyphenated);
      // 番地末尾の枝番を削った町丁目レベルまで（市区町村は絶対に削らない）
      const chomeOnly = addrHead.replace(/(\d+丁目).*$/, '$1');
      if (chomeOnly !== addrHead && chomeOnly.includes(admin.municipality)) {
        pushUnique(chomeOnly);
      }
    } else if (!admin.municipality && admin.withoutPrefecture && admin.withoutPrefecture !== normalizedFull) {
      // 「神奈川県片瀬江ノ島駅」のように先頭に都道府県＋直結で施設名／駅名が続くケース
      // expectedPref を保持したまま、都道府県を除いた名称を最優先候補として生成する
      pushUnique(admin.withoutPrefecture);
      pushUnique(`${admin.prefecture} ${admin.withoutPrefecture}`);
      if (!beforePref) {
        placeLabel = admin.withoutPrefecture.slice(0, 80);
      }
    }

    if (beforePref) {
      placeLabel = beforePref.slice(0, 80);
    } else if (trailingLabel) {
      placeLabel = trailingLabel.slice(0, 80);
    }
  }

  // 2) 駅名が含まれる場合は駅名候補を追加
  if (admin.stationName) {
    pushUnique(admin.stationName);
    if (admin.prefecture && admin.municipality) {
      pushUnique(`${admin.prefecture}${admin.municipality}${admin.stationName}`);
    } else if (admin.prefecture) {
      pushUnique(`${admin.prefecture} ${admin.stationName}`);
    }
    if (!admin.municipality && !prefMatch) {
      placeLabel = admin.stationName.slice(0, 80);
    }
  }

  pushUnique(normalizedFull);

  return {
    addressCandidates: candidates,
    placeLabel,
    fullClean,
    isJapaneseAddress,
    expectedPref: admin.prefecture,
    expectedCity: admin.municipality,
    expectedSubWard: admin.subWard,
    stationName: admin.stationName,
  };
}

/**
 * ジオコーディング候補がクエリの都道府県・市区町村・駅名と矛盾しないか厳格チェックする
 * - 例: 「神奈川県藤沢市...」を検索して「横浜市」や「神奈川県」だけの代表点が返った場合は必ず拒否する
 * - 例: 「神奈川県片瀬江ノ島駅」では addressCode 先頭2桁（14=神奈川県）＋駅名一致を正確に採用する
 */
export function isGeocodeCandidateConsistent(
  candidateLabel: string,
  expected: {
    expectedPref?: string;
    expectedCity?: string;
    expectedSubWard?: string;
    stationName?: string;
  },
  extraFields: {
    region?: string;
    county?: string;
    locality?: string;
    name?: string;
    addressCode?: string;
  } = {}
): { ok: boolean; score: number; reason?: string } {
  const label = String(candidateLabel || '').trim();
  const combined = [
    label,
    extraFields.region || '',
    extraFields.county || '',
    extraFields.locality || '',
    extraFields.name || '',
  ]
    .filter(Boolean)
    .join(' ');
  if (!combined) return { ok: false, score: 0, reason: 'EMPTY_LABEL' };

  const expPref = String(expected.expectedPref || '').trim();
  const expCity = String(expected.expectedCity || '').trim();
  const expSubWard = String(expected.expectedSubWard || '').trim();
  const expStation = String(expected.stationName || '').trim();
  const addressCode = String(extraFields.addressCode || '').trim();

  // 候補側が県名だけ（例: "神奈川県" のみ）の広域代表点は拒否
  if (expPref && (label === expPref || label === `${expPref} `)) {
    return { ok: false, score: 0, reason: 'PREFECTURE_ONLY_CENTROID' };
  }

  const candAdmin = extractJapaneseAdminParts(combined);
  const expPrefJis = expPref ? JP_PREF_TO_JIS_CODE[expPref] || '' : '';
  const candPrefJis = /^\d{2}/.test(addressCode) ? addressCode.slice(0, 2) : '';

  // 都道府県の矛盾チェック（テキストまたは JIS addressCode で別都道府県なら即拒否）
  if (expPref && candAdmin.prefecture && candAdmin.prefecture !== expPref) {
    return { ok: false, score: 0, reason: `PREF_MISMATCH:${candAdmin.prefecture}` };
  }
  if (expPrefJis && candPrefJis && candPrefJis !== expPrefJis) {
    return { ok: false, score: 0, reason: `PREF_CODE_MISMATCH:${candPrefJis}` };
  }

  // 市区町村の厳格チェック（最重要: 藤沢市検索で横浜市が返る等の誤マッチを完全阻止）
  if (expCity) {
    const cityCore = expCity.replace(/(?:市|区|町|村)$/, '');
    const hasExactCity = combined.includes(expCity);
    if (candAdmin.municipality && candAdmin.municipality !== expCity) {
      return { ok: false, score: 0, reason: `CITY_MISMATCH:${candAdmin.municipality}` };
    }
    if (!hasExactCity) {
      const hasJapaneseChars = /[\u3040-\u30ff\u4e00-\u9faf]/.test(combined);
      if (hasJapaneseChars && !(expStation && combined.includes(expStation))) {
        return { ok: false, score: 0, reason: `CITY_MISSING:${expCity}` };
      }
      if (!hasJapaneseChars && cityCore.length >= 2) {
        if (!extraFields.locality && !extraFields.county) {
          return { ok: false, score: 0, reason: 'BROAD_REGION_ONLY' };
        }
      }
    }
  }

  // 政令市の区が指定されている場合は区の矛盾も弾く
  if (expSubWard && candAdmin.subWard && candAdmin.subWard !== expSubWard) {
    return { ok: false, score: 0, reason: `WARD_MISMATCH:${candAdmin.subWard}` };
  }

  let score = 10;
  if (expPref && combined.includes(expPref)) score += 10;
  if (expPrefJis && candPrefJis && candPrefJis === expPrefJis) score += 15;
  if (expCity && combined.includes(expCity)) score += 25;
  if (expSubWard && combined.includes(expSubWard)) score += 15;
  if (expStation && combined.includes(expStation)) score += 45;
  if (expStation && label === expStation) score += 25;
  // 番地・丁目レベルまで一致していればさらに加点
  if (/[0-9０-９一二三四五六七八九十]+(?:丁目|番)/.test(label)) score += 10;

  return { ok: true, score };
}

export function selectBestGsiCandidate(
  list: unknown[],
  expected: {
    expectedPref?: string;
    expectedCity?: string;
    expectedSubWard?: string;
    stationName?: string;
  }
): { lat: number; lng: number; matchedLabel: string } | null {
  if (!Array.isArray(list) || list.length === 0) return null;
  let best: { lat: number; lng: number; matchedLabel: string; score: number } | null = null;
  for (const item of list.slice(0, 15)) {
    const rec = item as {
      geometry?: { coordinates?: unknown[] };
      properties?: { title?: string; addressCode?: string };
    };
    const coords = rec?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      continue;
    }
    const title = String(rec?.properties?.title || '').trim();
    const addressCode = String(rec?.properties?.addressCode || '').trim();
    const verdict = isGeocodeCandidateConsistent(title, expected, { addressCode });
    if (!verdict.ok) continue;
    if (!best || verdict.score > best.score) {
      best = {
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        matchedLabel: title,
        score: verdict.score,
      };
    }
  }
  return best ? { lat: best.lat, lng: best.lng, matchedLabel: best.matchedLabel } : null;
}

export function selectBestStadiaCandidate(
  features: unknown[],
  expected: {
    expectedPref?: string;
    expectedCity?: string;
    expectedSubWard?: string;
    stationName?: string;
  }
): { lat: number; lng: number; matchedLabel: string } | null {
  if (!Array.isArray(features) || features.length === 0) return null;
  let best: { lat: number; lng: number; matchedLabel: string; score: number } | null = null;
  for (const item of features.slice(0, 8)) {
    const feat = item as {
      geometry?: { coordinates?: unknown[] };
      properties?: { label?: string; name?: string; region?: string; county?: string; locality?: string };
    };
    const coords = feat?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      continue;
    }
    const props = feat?.properties || {};
    const label = String(props.label || props.name || '').trim();
    const verdict = isGeocodeCandidateConsistent(label, expected, {
      region: props.region,
      county: props.county,
      locality: props.locality,
      name: props.name,
    });
    if (!verdict.ok) continue;
    if (!best || verdict.score > best.score) {
      best = {
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        matchedLabel: label,
        score: verdict.score,
      };
    }
  }
  return best ? { lat: best.lat, lng: best.lng, matchedLabel: best.matchedLabel } : null;
}

interface GeocodeOutcome {
  place: { lat: number; lng: number; label: string; provider: string } | null;
  geocodeStatus: string;
  geocodeProvider: string | null;
  geocodeMatchedLabel: string | null;
  geocodeQueryUsed: string | null;
  geocodeError?: string;
}

/**
 * 展開後 URL が ?q=住所+施設名&ftid=... 等でピン実座標を含まない場合のサーバー側ジオコーディング補完
 * 1) 日本住所・駅名は国土地理院住所検索 API（無料・キー不要・複数候補の整合チェック付き）
 * 2) 日本以外（台湾等）や空応答時は Stadia Maps Geocoding API（STADIA_MAPS_API_KEY 設定時・整合チェック付き）
 */
async function geocodeFallbackFromQuery(rawQuery: string): Promise<GeocodeOutcome> {
  const parsed = parseAddressAndPlaceLabel(rawQuery);
  const { addressCandidates, placeLabel, fullClean, isJapaneseAddress } = parsed;
  if (addressCandidates.length === 0) {
    return {
      place: null,
      geocodeStatus: 'no_query',
      geocodeProvider: null,
      geocodeMatchedLabel: null,
      geocodeQueryUsed: null,
    };
  }

  const expected = {
    expectedPref: parsed.expectedPref,
    expectedCity: parsed.expectedCity,
    expectedSubWard: parsed.expectedSubWard,
    stationName: parsed.stationName,
  };

  let lastError = '';
  let lastQueryAttempted: string | null = null;
  let sawRejectedMismatch = false;

  // 1. 日本の住所・駅名なら国土地理院住所検索 API を段階的に試行（全候補から整合チェック付き最適選択）
  if (isJapaneseAddress) {
    for (const candidate of addressCandidates) {
      lastQueryAttempted = candidate.slice(0, 120);
      try {
        const gsiUrl = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(candidate)}`;
        const res = await fetchWithTimeout(gsiUrl, { method: 'GET' }, GEOCODE_TIMEOUT_MS);
        if (!res.ok) {
          lastError = `GSI_HTTP_${res.status}`;
          continue;
        }
        const list = await res.json().catch(() => null);
        if (Array.isArray(list) && list.length > 0) {
          const best = selectBestGsiCandidate(list, expected);
          if (best) {
            return {
              place: {
                lat: best.lat,
                lng: best.lng,
                label: placeLabel || String(best.matchedLabel || fullClean).slice(0, 80),
                provider: 'gsi',
              },
              geocodeStatus: 'ok_gsi',
              geocodeProvider: 'gsi',
              geocodeMatchedLabel: best.matchedLabel.slice(0, 120),
              geocodeQueryUsed: candidate.slice(0, 120),
            };
          }
          sawRejectedMismatch = true;
        }
      } catch (err) {
        lastError =
          err instanceof DOMException && err.name === 'AbortError'
            ? 'GSI_TIMEOUT'
            : 'GSI_NETWORK_ERROR';
      }
    }
  }

  // 2. Stadia Maps Geocoding API（日本以外・台湾等、または国土地理院で一致しなかった場合のフォールバック）
  const stadiaKey = (Deno.env.get('STADIA_MAPS_API_KEY') || '').trim();
  if (!stadiaKey) {
    return {
      place: null,
      geocodeStatus: sawRejectedMismatch
        ? 'rejected_mismatch'
        : isJapaneseAddress
          ? 'no_match'
          : 'api_key_missing',
      geocodeProvider: null,
      geocodeMatchedLabel: null,
      geocodeQueryUsed: lastQueryAttempted,
      geocodeError:
        lastError ||
        (sawRejectedMismatch
          ? 'GSI_CANDIDATE_MISMATCH'
          : isJapaneseAddress
            ? 'GSI_EMPTY_AND_NO_STADIA_KEY'
            : 'STADIA_KEY_MISSING'),
    };
  }

  const stadiaCandidates = [...new Set([...addressCandidates, fullClean].filter(Boolean))];
  for (const candidate of stadiaCandidates) {
    lastQueryAttempted = candidate.slice(0, 120);
    try {
      const stadiaUrl = `https://api.stadiamaps.com/geocoding/v1/search?text=${encodeURIComponent(candidate)}&size=5&api_key=${encodeURIComponent(stadiaKey)}`;
      const res = await fetchWithTimeout(stadiaUrl, { method: 'GET' }, GEOCODE_TIMEOUT_MS);
      if (res.status === 429) {
        return {
          place: null,
          geocodeStatus: 'rate_limited',
          geocodeProvider: null,
          geocodeMatchedLabel: null,
          geocodeQueryUsed: null,
          geocodeError: 'STADIA_HTTP_429',
        };
      }
      if (!res.ok) {
        lastError = `STADIA_HTTP_${res.status}`;
        continue;
      }
      const json = await res.json().catch(() => null);
      if (Array.isArray(json?.features) && json.features.length > 0) {
        const best = selectBestStadiaCandidate(json.features, expected);
        if (best) {
          return {
            place: {
              lat: best.lat,
              lng: best.lng,
              label: placeLabel || String(best.matchedLabel || fullClean).slice(0, 80),
              provider: 'stadia',
            },
            geocodeStatus: 'ok_stadia',
            geocodeProvider: 'stadia',
            geocodeMatchedLabel: best.matchedLabel.slice(0, 120),
            geocodeQueryUsed: candidate.slice(0, 120),
          };
        }
        sawRejectedMismatch = true;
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
    geocodeStatus: sawRejectedMismatch ? 'rejected_mismatch' : 'no_match',
    geocodeProvider: null,
    geocodeMatchedLabel: null,
    geocodeQueryUsed: lastQueryAttempted,
    geocodeError: lastError || (sawRejectedMismatch ? 'CANDIDATE_MISMATCH' : 'NO_GEOCODE_RESULT'),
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
            // すでに有効な場所ページ URL（maps.google.com?q=... 等）または ?q= を確保済みなら
            // consent 画面やアセット URL へのリダイレクトで失敗させず、そのまま確定してジオコード補完へ進む
            if (!isShortHost && (isSubstantiveMapsPageUrl(check.url) || Boolean(capturedQuery))) {
              break;
            }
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

      // 展開後の最終 URL にピン実座標が無い場合、保持した ?q= や /maps/place/<名称> からジオコーディング補完
      let resolvedPlace: { lat: number; lng: number; label: string; provider: string } | null = null;
      let geocodeStatus = 'skipped_has_coords';
      let geocodeProvider: string | null = null;
      let geocodeMatchedLabel: string | null = null;
      let geocodeQueryUsed: string | null = null;
      let geocodeError: string | undefined;

      if (!urlHasDirectPinCoordinates(currentUrl)) {
        let queryForGeocode = capturedQuery;
        try {
          const finalParsed = new URL(currentUrl);
          const finalQ = (
            finalParsed.searchParams.get('q') ||
            finalParsed.searchParams.get('query') ||
            ''
          ).trim();
          if (finalQ) {
            queryForGeocode = finalQ;
          } else {
            const placeSegMatch = (finalParsed.pathname || '').match(/\/maps\/place\/([^/@]+)/i);
            if (placeSegMatch?.[1]) {
              try {
                const decodedPlace = decodeURIComponent(placeSegMatch[1].replace(/\+/g, ' ')).trim();
                if (decodedPlace && !/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(decodedPlace)) {
                  queryForGeocode = decodedPlace;
                }
              } catch {
                // ignore
              }
            }
          }
        } catch {
          // ignore
        }

        if (queryForGeocode) {
          const geo = await geocodeFallbackFromQuery(queryForGeocode);
          resolvedPlace = geo.place;
          geocodeStatus = geo.geocodeStatus;
          geocodeProvider = geo.geocodeProvider;
          geocodeMatchedLabel = geo.geocodeMatchedLabel;
          geocodeQueryUsed = geo.geocodeQueryUsed;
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
        geocodeProvider,
        geocodeMatchedLabel,
        geocodeQueryUsed,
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
