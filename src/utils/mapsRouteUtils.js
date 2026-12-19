/**
 * 旅ルート第2弾ユーティリティ:
 * - Google マップ共有 URL 抽出・ホワイトリスト検証・パース（ルート / スポット / 非対応案内）
 * - Valhalla Polyline6 デコーダ
 * - Supabase Edge Function（resolve-maps-url / compute-route）安全呼び出し（未デプロイ・429・オフライン耐性）
 */

export const ALLOWED_GOOGLE_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'google.co.jp',
  'www.google.co.jp',
]);

function isValidCoordPair(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function safeDecodeLabel(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  try {
    return decodeURIComponent(cleaned.replace(/\+/g, ' ')).trim().slice(0, 80);
  } catch {
    return cleaned.replace(/\+/g, ' ').trim().slice(0, 80);
  }
}

/**
 * 共有テキスト（前後説明文・改行・?g_st= 等混在可）から最初の https:// URL を抽出する
 */
export function extractFirstHttpsUrl(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return '';
  const match = text.match(/https:\/\/[^\s<>"'\]）)」』]+/i);
  if (!match) return '';
  return match[0].replace(/[.,;!?。、]+$/, '');
}

export function isDisallowedMapsAssetPath(urlObj) {
  const p = String(urlObj?.pathname || '').toLowerCase();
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

/**
 * SSRF 対策と同一基準の Google Maps ホストホワイトリスト検証
 */
export function validateGoogleMapsUrl(rawInput) {
  const extracted = extractFirstHttpsUrl(rawInput);
  if (!extracted) {
    return {
      ok: false,
      code: 'URL_NOT_FOUND',
      message: 'https:// から始まる Google マップの共有 URL を入力してください。',
    };
  }
  let parsed;
  try {
    parsed = new URL(extracted);
  } catch {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: 'URL の形式が正しくありません。',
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
  if (!ALLOWED_GOOGLE_MAPS_HOSTS.has(host)) {
    return {
      ok: false,
      code: 'DISALLOWED_HOST',
      message: `Google マップ以外のドメイン（${host}）は取り込めません。`,
    };
  }
  if (isDisallowedMapsAssetPath(parsed)) {
    return {
      ok: false,
      code: 'DISALLOWED_ASSET_URL',
      message: '地図画像・APIアセットの URL からは位置を取り込めません。Google マップの共有リンクを指定してください。',
    };
  }
  const isShortLink = host === 'maps.app.goo.gl' || host === 'goo.gl';
  return {
    ok: true,
    url: parsed.toString(),
    parsed,
    host,
    needsExpand: isShortLink,
  };
}

function parseCoordString(str) {
  const m = String(str || '')
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!isValidCoordPair(lat, lng)) return null;
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

/**
 * 展開済みの Google マップ URL をパースし、ルート地点またはスポット地点を抽出する
 * - ルート共有:
 *   1) data= 内 !1d<経度>!2d<緯度>（経度→緯度の順に注意して入れ替え）
 *   2) /maps/dir/<seg1>/<seg2>/... の座標および地名ラベル
 *   3) ?api=1&origin=...&destination=...&waypoints=...
 * - スポット共有:
 *   - !3d<緯度>!4d<経度>（ピン実座標優先）または /@<緯度>,<経度> / ?q=<緯度>,<経度> と /place/<名称>/
 * - 非対応（cid のみ / place_id のみ等）:
 *   - 明確な案内メッセージを返す
 */
export function parseGoogleMapsUrl(rawUrl, resolvedPlace = null) {
  const check = validateGoogleMapsUrl(rawUrl);
  if (!check.ok) {
    return {
      ok: false,
      code: check.code,
      message: check.message,
      kind: 'unsupported',
      waypoints: [],
      unplacedLabels: [],
    };
  }

  const fullUrl = check.url;
  const parsed = check.parsed;
  const pathname = parsed.pathname || '';
  const searchParams = parsed.searchParams;

  // 1. ルート共有（/maps/dir/ または ?api=1&origin=...）
  const isDirPath = /\/maps\/dir\//i.test(pathname);
  const hasDirQuery =
    Boolean(searchParams.get('origin') || searchParams.get('destination')) &&
    (searchParams.get('api') === '1' || /\/maps\/dir/i.test(pathname));

  if (isDirPath || hasDirQuery) {
    const waypoints = [];
    const unplacedLabels = [];

    // 1-a. パス /maps/dir/seg1/seg2/... から地名・数値座標を抽出
    const pathSegments = [];
    if (isDirPath) {
      const afterDir = pathname.split(/\/maps\/dir\//i)[1] || '';
      const rawSegs = afterDir.split('/');
      for (const seg of rawSegs) {
        if (!seg) continue;
        if (seg.startsWith('@') || seg.startsWith('data=') || seg.startsWith('am=')) break;
        const decoded = safeDecodeLabel(seg);
        if (decoded) pathSegments.push(decoded);
      }
    }

    // 1-b. data= 内の !1d<経度>!2d<緯度>（Google Maps ルート形式は 1d=lng, 2d=lat）
    const dataSource = fullUrl;
    const dirCoordRegex = /!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)/g;
    const dataCoords = [];
    let dm;
    while ((dm = dirCoordRegex.exec(dataSource)) !== null) {
      const lng = Number(dm[1]);
      const lat = Number(dm[2]);
      if (isValidCoordPair(lat, lng)) {
        dataCoords.push({
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
        });
      }
    }

    if (dataCoords.length > 0) {
      for (let i = 0; i < dataCoords.length; i += 1) {
        const segLabel = pathSegments[i] && !parseCoordString(pathSegments[i]) ? pathSegments[i] : '';
        waypoints.push({
          lat: dataCoords[i].lat,
          lng: dataCoords[i].lng,
          label: segLabel || `ルート地点 ${i + 1}`,
          kind: 'spot',
          source: 'gmaps_dir',
        });
      }
      // pathSegments の方が多い場合、座標のない地名だけの区間を未配置案内へ残す
      if (pathSegments.length > dataCoords.length) {
        for (let j = dataCoords.length; j < pathSegments.length; j += 1) {
          if (!parseCoordString(pathSegments[j])) {
            unplacedLabels.push(pathSegments[j]);
          }
        }
      }
    } else if (pathSegments.length > 0) {
      // data= に !1d!2d が無い場合はパスセグメント内の数値座標／地名を処理
      for (const seg of pathSegments) {
        const coord = parseCoordString(seg);
        if (coord) {
          waypoints.push({
            lat: coord.lat,
            lng: coord.lng,
            label: `ルート地点 ${waypoints.length + 1}`,
            kind: 'spot',
            source: 'gmaps_dir',
          });
        } else {
          unplacedLabels.push(seg);
        }
      }
    }

    // 1-c. ?api=1&origin=...&destination=...&waypoints=...
    if (waypoints.length === 0 && hasDirQuery) {
      const rawPoints = [];
      if (searchParams.get('origin')) rawPoints.push(searchParams.get('origin'));
      const wpParam = searchParams.get('waypoints');
      if (wpParam) {
        for (const piece of wpParam.split('|')) {
          if (piece.trim()) rawPoints.push(piece.trim());
        }
      }
      if (searchParams.get('destination')) rawPoints.push(searchParams.get('destination'));

      for (const rawPt of rawPoints) {
        const decoded = safeDecodeLabel(rawPt);
        const coord = parseCoordString(decoded);
        if (coord) {
          waypoints.push({
            lat: coord.lat,
            lng: coord.lng,
            label: `ルート地点 ${waypoints.length + 1}`,
            kind: 'spot',
            source: 'gmaps_dir',
          });
        } else if (decoded) {
          unplacedLabels.push(decoded);
        }
      }
    }

    if (waypoints.length > 0) {
      return {
        ok: true,
        kind: 'dir',
        waypoints,
        unplacedLabels,
        resolvedUrl: fullUrl,
      };
    }

    return {
      ok: false,
      code: 'DIR_NO_COORDS',
      kind: 'dir',
      message:
        unplacedLabels.length > 0
          ? `地名（${unplacedLabels.slice(0, 3).join(' → ')} 等）は検出されましたが座標が含まれていませんでした。地図をタップして位置を指定してください。`
          : 'このリンク形式からは座標を取得できませんでした。地図をタップして位置を指定してください。',
      waypoints: [],
      unplacedLabels,
      resolvedUrl: fullUrl,
    };
  }

  // 2. スポット共有（/maps/place/ / maps.google.com?q=... / /@lat,lng / ?q=lat,lng）
  let placeLabel = '';
  const placeMatch = pathname.match(/\/maps\/place\/([^/]+)/i);
  if (placeMatch && placeMatch[1]) {
    const candidate = safeDecodeLabel(placeMatch[1]);
    if (candidate && !parseCoordString(candidate)) {
      placeLabel = candidate;
    }
  }
  if (!placeLabel) {
    const rawQ = searchParams.get('q') || searchParams.get('query') || '';
    const decodedQ = safeDecodeLabel(rawQ);
    if (decodedQ && !parseCoordString(decodedQ)) {
      placeLabel = decodedQ;
    }
  }

  // !3d<lat>!4d<lng> が実際のピン座標（/@ はカメラ中心のため、ピン実座標・?q=lat,lng・検証済み resolvedPlace を優先）
  let spotCoord = null;
  const pin3d4d = fullUrl.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pin3d4d) {
    const lat = Number(pin3d4d[1]);
    const lng = Number(pin3d4d[2]);
    if (isValidCoordPair(lat, lng)) {
      spotCoord = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }
  if (!spotCoord) {
    const qParam = searchParams.get('q') || searchParams.get('query') || searchParams.get('ll') || '';
    const qCoord = parseCoordString(qParam);
    if (qCoord) {
      spotCoord = qCoord;
    }
  }

  // ピン実座標が無い場合、resolve-maps-url が整合検証済みで補完した resolvedPlace をカメラ中心 @ より優先
  if (!spotCoord && resolvedPlace && typeof resolvedPlace === 'object') {
    const pLat = Number(resolvedPlace.lat);
    const pLng = Number(resolvedPlace.lng);
    if (isValidCoordPair(pLat, pLng)) {
      const pLabel = String(resolvedPlace.label || '').trim().slice(0, 80);
      return {
        ok: true,
        kind: 'place',
        waypoints: [
          {
            lat: Number(pLat.toFixed(6)),
            lng: Number(pLng.toFixed(6)),
            label: pLabel || placeLabel || 'Googleマップ地点',
            kind: 'spot',
            source: 'gmaps_place',
          },
        ],
        unplacedLabels: [],
        resolvedUrl: fullUrl,
      };
    }
  }

  // @lat,lng はカメラ中心のため、ズーム指定が極端に広域（10z以下）な場合は誤座標リスクを避けて採用しない
  if (!spotCoord) {
    const atMatch = fullUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/);
    if (atMatch) {
      const lat = Number(atMatch[1]);
      const lng = Number(atMatch[2]);
      const zoomVal = atMatch[3] != null ? Number(atMatch[3]) : null;
      const isTooBroadZoom = zoomVal != null && Number.isFinite(zoomVal) && zoomVal <= 10;
      if (isValidCoordPair(lat, lng) && !isTooBroadZoom) {
        spotCoord = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
      }
    }
  }

  if (spotCoord) {
    return {
      ok: true,
      kind: 'place',
      waypoints: [
        {
          lat: spotCoord.lat,
          lng: spotCoord.lng,
          label: placeLabel || 'Googleマップ地点',
          kind: 'spot',
          source: 'gmaps_place',
        },
      ],
      unplacedLabels: [],
      resolvedUrl: fullUrl,
    };
  }

  // 3. 非対応形式（cid のみ / place_id のみ等）
  const hasCidOrPlaceId =
    Boolean(searchParams.get('cid') || searchParams.get('ftid') || searchParams.get('query_place_id'));
  return {
    ok: false,
    code: hasCidOrPlaceId ? 'UNSUPPORTED_CID_ONLY' : 'UNSUPPORTED_FORMAT',
    kind: 'unsupported',
    message:
      'このリンク形式からは座標を取得できませんでした。地図をタップして位置を指定してください。',
    waypoints: [],
    unplacedLabels: placeLabel ? [placeLabel] : [],
    resolvedUrl: fullUrl,
  };
}

/**
 * Valhalla Polyline6（精度 1e6）を GeoJSON [lng, lat] 座標配列へデコード
 */
export function decodePolyline6(encoded) {
  const str = String(encoded || '');
  const coords = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const len = str.length;

  while (index < len) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      if (index >= len) return coords;
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= len) return coords;
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coords.push([Number((lng / 1e6).toFixed(6)), Number((lat / 1e6).toFixed(6))]);
  }
  return coords;
}

/**
 * resolve-maps-url の失敗応答を「リンク形式非対応」と混同しない明確な日本語エラーに整形する
 */
export function formatResolveErrorMessage(resolved) {
  const code = String(resolved?.code || 'RESOLVE_ERROR').trim();
  switch (code) {
    case 'UNAUTHORIZED':
    case 'INVALID_JWT':
      return `短縮URLを展開できませんでした（認証エラー: ${code}）。再ログインしてからお試しください。`;
    case 'FORBIDDEN_ORIGIN':
      return `短縮URLを展開できませんでした（CORS許可外オリジン: ${code}）。`;
    case 'DISALLOWED_HOST':
    case 'DISALLOWED_PROTOCOL':
    case 'DISALLOWED_URL_FORMAT':
      return `短縮URLを展開できませんでした（許可外URL: ${code}）。Google マップの共有リンクを指定してください。`;
    case 'UPSTREAM_TIMEOUT':
    case 'TIMEOUT':
      return `短縮URLを展開できませんでした（タイムアウト: ${code}）。時間をおいて再試行してください。`;
    case 'OFFLINE':
      return `短縮URLを展開できませんでした（オフライン: ${code}）。オンライン復帰後にお試しください。`;
    case 'DEMO_OR_UNAUTHENTICATED':
      return `短縮URLを展開できませんでした（未ログイン/デモモード: ${code}）。クラウドにログインしてご利用ください。`;
    case 'FUNCTION_NOT_DEPLOYED':
    case 'NETWORK_OR_NOT_DEPLOYED':
      return `短縮URLを展開できませんでした（サーバー通信/未デプロイ: ${code}）。ブラウザで開いた長いURLを貼り付けるか地図をタップしてください。`;
    default: {
      const detail = String(resolved?.message || '').trim();
      return detail
        ? `短縮URLを展開できませんでした（${code}）: ${detail}`
        : `短縮URLを展開できませんでした（${code}）。`;
    }
  }
}

/**
 * Supabase Edge Function を安全に呼び出す（認証 JWT 必須・未デプロイ／429／オフライン時は例外で落とさず構造化結果を返す）
 */
export async function invokeTripEdgeFunction(fnName, payload, { supabaseUrl, anonKey, getClient }) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      code: 'OFFLINE',
      message: 'オフラインのためサーバー処理を実行できません。直線ルートのまま編集・再生できます。',
    };
  }
  const baseUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl || !anonKey) {
    return {
      ok: false,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: 'クラウド接続（Supabase）が未設定のため利用できません。直線ルートのまま利用できます。',
    };
  }

  let accessToken = '';
  try {
    const client = typeof getClient === 'function' ? await getClient() : null;
    if (!client) {
      return {
        ok: false,
        code: 'DEMO_OR_UNAUTHENTICATED',
        message: 'この機能はログイン中（クラウド同期モード）のみ利用できます。デモモードでは地図タップ・直線ルートをご利用ください。',
      };
    }
    const { data } = await client.auth.getSession();
    accessToken = data?.session?.access_token || '';
  } catch {
    accessToken = '';
  }

  if (!accessToken) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'ログインセッションが必要です。ログイン後に再度お試しください。',
    };
  }

  const endpoint = `${baseUrl}/functions/v1/${fnName}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload || {}),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);

    if (res.status === 404) {
      return {
        ok: false,
        code: 'FUNCTION_NOT_DEPLOYED',
        message: `Edge Function（${fnName}）が未デプロイです。デプロイ完了までは直線ルートのままご利用いただけます。`,
      };
    }
    if (res.status === 429) {
      return {
        ok: false,
        code: 'RATE_LIMITED',
        message:
          data?.message ||
          'API の利用上限（レート制限）に達しました。時間をおいて再試行してください（直線ルートはそのまま使えます）。',
      };
    }
    if (res.status === 503 && data?.code === 'API_KEY_NOT_CONFIGURED') {
      return {
        ok: false,
        code: 'API_KEY_NOT_CONFIGURED',
        message:
          'Stadia Maps API キー（STADIA_MAPS_API_KEY）が未設定です。設定完了までは直線ルートのままご利用いただけます。',
      };
    }
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        code: data?.code || `HTTP_${res.status}`,
        message:
          data?.message ||
          `サーバー処理（${fnName}）に失敗しました（HTTP ${res.status}）。直線ルートのまま編集・再生できます。`,
      };
    }
    return data;
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      code: isAbort ? 'TIMEOUT' : 'NETWORK_OR_NOT_DEPLOYED',
      message: isAbort
        ? 'サーバー応答がタイムアウトしました。時間をおいて再試行してください。'
        : 'Edge Function へ接続できませんでした（未デプロイまたは通信エラー）。直線ルートのままご利用いただけます。',
    };
  } finally {
    clearTimeout(timer);
  }
}
