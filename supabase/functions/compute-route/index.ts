// Supabase Edge Function: compute-route
// Stadia Maps Valhalla ルーティング（https://api.stadiamaps.com/route/v1）経由で道路沿いルートを計算する
import {
  buildCorsHeaders,
  fetchWithTimeout,
  jsonResponse,
  requireAuthenticatedUser,
} from '../_shared/corsAndAuth.ts';

const STADIA_ROUTE_ENDPOINT = 'https://api.stadiamaps.com/route/v1';
const ALLOWED_COSTINGS = new Set(['motorcycle', 'motor_scooter', 'auto']);
const MAX_LOCATIONS = 50;
const ROUTE_TIMEOUT_MS = 15000;

interface InputLocation {
  lat: number;
  lng?: number;
  lon?: number;
  kind?: string;
}

/**
 * Valhalla Polyline6（精度 1e6）を GeoJSON [lng, lat] 配列へデコード
 */
function decodePolyline6(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const len = encoded.length;

  while (index < len) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      if (index >= len) return coords;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= len) return coords;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coords.push([Number((lng / 1e6).toFixed(6)), Number((lat / 1e6).toFixed(6))]);
  }
  return coords;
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

  const apiKey = (Deno.env.get('STADIA_MAPS_API_KEY') || '').trim();
  if (!apiKey) {
    return jsonResponse(req, 503, {
      ok: false,
      code: 'API_KEY_NOT_CONFIGURED',
      message: 'Stadia Maps API キー（STADIA_MAPS_API_KEY）がサーバーに設定されていません。',
    });
  }

  let body: {
    locations?: InputLocation[];
    costing?: string;
    avoid_highways?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'INVALID_JSON',
      message: 'リクエスト本文の JSON が不正です。',
    });
  }

  const rawLocations = Array.isArray(body?.locations) ? body.locations : [];
  if (rawLocations.length < 2) {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'TOO_FEW_LOCATIONS',
      message: 'ルート計算には 2 地点以上のピンが必要です。',
    });
  }
  if (rawLocations.length > MAX_LOCATIONS) {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'TOO_MANY_LOCATIONS',
      message: `1 回のルート計算は最大 ${MAX_LOCATIONS} 地点までです（現在 ${rawLocations.length} 地点）。不要な通過点を減らして再試行してください。`,
    });
  }

  const valhallaLocations: { lat: number; lon: number; type: 'break' | 'through' }[] = [];
  for (let i = 0; i < rawLocations.length; i += 1) {
    const item = rawLocations[i];
    const lat = Number(item?.lat);
    const lon = Number(item?.lng ?? item?.lon);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180 ||
      (lat === 0 && lon === 0)
    ) {
      return jsonResponse(req, 400, {
        ok: false,
        code: 'INVALID_COORDINATES',
        message: `${i + 1} 番目の地点の座標が不正です。`,
      });
    }
    const isEndpoint = i === 0 || i === rawLocations.length - 1;
    valhallaLocations.push({
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      type: !isEndpoint && item?.kind === 'via' ? 'through' : 'break',
    });
  }

  const costing = ALLOWED_COSTINGS.has(String(body?.costing || ''))
    ? String(body.costing)
    : 'motorcycle';
  const avoidHighways = Boolean(body?.avoid_highways);

  const costingOptions: Record<string, Record<string, number>> = {
    [costing]: {
      use_highways: avoidHighways ? 0.05 : costing === 'motor_scooter' ? 0.2 : 0.75,
    },
  };

  const stadiaPayload = {
    locations: valhallaLocations,
    costing,
    costing_options: costingOptions,
    units: 'kilometers',
    directions_type: 'none',
    shape_format: 'polyline6',
  };

  try {
    const upstreamRes = await fetchWithTimeout(
      `${STADIA_ROUTE_ENDPOINT}?api_key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stadiaPayload),
      },
      ROUTE_TIMEOUT_MS
    );

    if (upstreamRes.status === 429) {
      return jsonResponse(req, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        message: 'ルート計算の利用上限（レート制限）に達しました。時間をおいて再試行してください。',
      });
    }

    const upstreamJson = await upstreamRes.json().catch(() => null);
    if (!upstreamRes.ok || !upstreamJson?.trip?.legs) {
      const errMsg = String(upstreamJson?.error || upstreamJson?.status || '');
      const isCostingError = /costing|profile/i.test(errMsg);
      return jsonResponse(req, upstreamRes.status === 400 ? 400 : 502, {
        ok: false,
        code: isCostingError ? 'UNSUPPORTED_COSTING' : 'ROUTING_FAILED',
        message: isCostingError
          ? `選択した車両タイプ（${costing}）でのルート計算に対応できませんでした。`
          : errMsg
            ? `道路沿いルートを計算できませんでした: ${errMsg}`
            : '道路沿いルートを計算できませんでした。地点の間隔や位置を確認してください。',
      });
    }

    const legs = Array.isArray(upstreamJson.trip.legs) ? upstreamJson.trip.legs : [];
    const mergedCoords: [number, number][] = [];
    for (const leg of legs) {
      if (typeof leg?.shape !== 'string' || !leg.shape) continue;
      const decoded = decodePolyline6(leg.shape);
      for (let i = 0; i < decoded.length; i += 1) {
        const pt = decoded[i];
        const prev = mergedCoords[mergedCoords.length - 1];
        if (prev && prev[0] === pt[0] && prev[1] === pt[1]) continue;
        mergedCoords.push(pt);
      }
    }

    if (mergedCoords.length < 2) {
      return jsonResponse(req, 502, {
        ok: false,
        code: 'EMPTY_ROUTE_GEOMETRY',
        message: 'ルート形状を取得できませんでした。',
      });
    }

    const summaryLenKm = Number(upstreamJson.trip?.summary?.length);
    const summaryTimeSec = Number(upstreamJson.trip?.summary?.time);

    const routeGeoJson = {
      type: 'Feature',
      properties: {
        costing,
        avoid_highways: avoidHighways,
      },
      geometry: {
        type: 'LineString',
        coordinates: mergedCoords,
      },
    };

    return jsonResponse(req, 200, {
      ok: true,
      route_geojson: routeGeoJson,
      route_distance_km: Number.isFinite(summaryLenKm) ? Number(summaryLenKm.toFixed(2)) : null,
      route_duration_min: Number.isFinite(summaryTimeSec)
        ? Number((summaryTimeSec / 60).toFixed(1))
        : null,
      route_profile: costing,
      avoid_highways: avoidHighways,
    });
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return jsonResponse(req, isAbort ? 504 : 502, {
      ok: false,
      code: isAbort ? 'UPSTREAM_TIMEOUT' : 'ROUTING_NETWORK_ERROR',
      message: isAbort
        ? 'ルート計算がタイムアウトしました。時間をおいて再試行してください。'
        : 'ルート計算サーバーへの接続に失敗しました。',
    });
  }
});
