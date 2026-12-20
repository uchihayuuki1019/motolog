/**
 * MotoLog 旅ルートマップ専用コントローラ（第1弾）
 * - MapLibre GL JS v6.22.0（CVE-2026-85061 対策済み・6.4.1以降）を旅マップ表示時のみ遅延ロード
 * - OpenFreeMap（positron / liberty / fiord）タイルを使用（APIキー不要・帰属表記維持）
 * - 第1弾は waypoints 順の2層破線ポリライン描画（route_geojson がある場合は優先描画して第2弾と互換）
 * - マーカードラッグ移動・マップタップでのピン追加＆未配置写真割当・トレース再生（1x/2x/4x・シーク・スポット一時停止・録画向けノイズレス表示）
 */

const MAPLIBRE_VERSION = '6.22.0';
const MAPLIBRE_CSS_URLS = [
  `https://cdn.jsdelivr.net/npm/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.css`,
  `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.css`,
];
const MAPLIBRE_ESM_URLS = [
  `https://cdn.jsdelivr.net/npm/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.mjs`,
  `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.mjs`,
];

export const OPENFREEMAP_STYLES = {
  positron: {
    id: 'positron',
    label: 'ライト',
    url: 'https://tiles.openfreemap.org/styles/positron',
  },
  liberty: {
    id: 'liberty',
    label: '標準',
    url: 'https://tiles.openfreemap.org/styles/liberty',
  },
  bright: {
    id: 'bright',
    label: 'ブライト',
    url: 'https://tiles.openfreemap.org/styles/bright',
  },
  fiord: {
    id: 'fiord',
    label: 'ダーク',
    url: 'https://tiles.openfreemap.org/styles/fiord',
  },
  dark: {
    id: 'dark',
    label: 'ナイト',
    url: 'https://tiles.openfreemap.org/styles/dark',
  },
  sepia: {
    id: 'sepia',
    label: 'セピア',
    baseUrl: 'https://tiles.openfreemap.org/styles/positron',
    customTheme: 'sepia',
  },
  monochrome: {
    id: 'monochrome',
    label: 'モノクロ',
    baseUrl: 'https://tiles.openfreemap.org/styles/positron',
    customTheme: 'monochrome',
  },
  satellite: {
    id: 'satellite',
    label: '航空写真',
    url: 'https://tiles.stadiamaps.com/styles/alidade_satellite.json',
    customTheme: 'satellite',
  },
};

// Stadia Maps Alidade Satellite（ドメイン認証前提・APIキー埋め込みなし・日本国内外両対応）
export const SATELLITE_STYLE_CONFIG = {
  provider: 'stadia_alidade_satellite',
  styleUrl: 'https://tiles.stadiamaps.com/styles/alidade_satellite.json',
  seaFallbackBgColor: '#14263b',
};

// 3D立体地形用 DEM 設定（無料 Terrarium 形式標高タイル・APIキー不要・海上欠損抑止のため maxzoom: 14）
export const TERRAIN_DEM_CONFIG = {
  sourceId: 'motolog-terrain-dem',
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium',
  tileSize: 256,
  maxzoom: 14,
  exaggeration: 1.5,
  attribution: 'Mapzen / AWS Open Data Terrain',
};

/**
 * 3D地形 + 航空写真で海上タイルが黒抜け・固着する現象を防ぐスタイル補正
 * - 全 raster レイヤーに raster-fade-duration: 0 を適用（ドレープ中の黒フェード抑止）
 * - 最背面 background を黒(#000)ではなく海になじむダークネイビー(#14263b)に設定
 * - 過大な maxzoom による高ズーム欠損リクエストを抑止
 */
function patchSatelliteStyleFor3dTerrain(styleJson) {
  if (!styleJson || typeof styleJson !== 'object') return styleJson;
  const cloned = JSON.parse(JSON.stringify(styleJson));

  if (cloned.sources && typeof cloned.sources === 'object') {
    for (const src of Object.values(cloned.sources)) {
      if (src && src.type === 'raster') {
        if (!Number.isFinite(Number(src.maxzoom)) || Number(src.maxzoom) > 18) {
          src.maxzoom = 18;
        }
      }
    }
  }

  const layers = Array.isArray(cloned.layers) ? cloned.layers : [];
  let hasBackground = false;
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue;
    if (layer.type === 'background') {
      hasBackground = true;
      layer.paint = layer.paint || {};
      layer.paint['background-color'] = SATELLITE_STYLE_CONFIG.seaFallbackBgColor;
    } else if (layer.type === 'raster') {
      layer.paint = layer.paint || {};
      layer.paint['raster-fade-duration'] = 0;
    }
  }

  if (!hasBackground) {
    layers.unshift({
      id: 'motolog-sea-background',
      type: 'background',
      paint: { 'background-color': SATELLITE_STYLE_CONFIG.seaFallbackBgColor },
    });
  }
  cloned.layers = layers;
  return cloned;
}

const customStyleJsonCache = new Map();
let basePositronJsonPromise = null;

function clampByte(n) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hslToRgb(h, s, l) {
  const hh = (((h % 360) + 360) % 360) / 360;
  const ss = Math.max(0, Math.min(1, s));
  const ll = Math.max(0, Math.min(1, l));
  if (ss === 0) {
    const v = clampByte(ll * 255);
    return [v, v, v];
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const hue2rgb = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    clampByte(hue2rgb(hh + 1 / 3) * 255),
    clampByte(hue2rgb(hh) * 255),
    clampByte(hue2rgb(hh - 1 / 3) * 255),
  ];
}

function parseCssColor(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const hex3 = s.match(/^#([0-9a-f]{3})$/i);
  if (hex3) {
    const h = hex3[1];
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
      a: 1,
    };
  }
  const hex6 = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex6) {
    return {
      r: parseInt(hex6[1].slice(0, 2), 16),
      g: parseInt(hex6[1].slice(2, 4), 16),
      b: parseInt(hex6[1].slice(4, 6), 16),
      a: hex6[2] ? parseInt(hex6[2], 16) / 255 : 1,
    };
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb) {
    return {
      r: clampByte(Number(rgb[1])),
      g: clampByte(Number(rgb[2])),
      b: clampByte(Number(rgb[3])),
      a: rgb[4] != null ? Math.max(0, Math.min(1, Number(rgb[4]))) : 1,
    };
  }
  const hsl = s.match(/^hsla?\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (hsl) {
    const [r, g, b] = hslToRgb(Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100);
    return {
      r,
      g,
      b,
      a: hsl[4] != null ? Math.max(0, Math.min(1, Number(hsl[4]))) : 1,
    };
  }
  return null;
}

function formatRgba(r, g, b, a = 1) {
  if (a >= 0.995) {
    return `rgb(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)})`;
  }
  return `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${Number(a.toFixed(3))})`;
}

function transformColorForTheme(colorStr, theme, layerRole) {
  const c = parseCssColor(colorStr);
  if (!c) return colorStr;
  const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

  if (theme === 'monochrome') {
    if (layerRole === 'water') {
      return formatRgba(203, 209, 216, c.a);
    }
    if (layerRole === 'text') {
      const g = Math.min(82, lum * 0.72);
      return formatRgba(g, g + 2, g + 5, c.a);
    }
    if (layerRole === 'halo') {
      return formatRgba(248, 249, 250, c.a);
    }
    if (layerRole === 'road') {
      const g = lum > 220 ? 250 : lum > 170 ? 214 : Math.max(125, lum * 0.88);
      return formatRgba(g, g, g, c.a);
    }
    return formatRgba(lum, lum, lum, c.a);
  }

  if (theme === 'sepia') {
    if (layerRole === 'background') {
      return formatRgba(244, 236, 220, c.a);
    }
    if (layerRole === 'water') {
      return formatRgba(156, 180, 191, c.a);
    }
    if (layerRole === 'park') {
      return formatRgba(214, 212, 182, c.a);
    }
    if (layerRole === 'building') {
      return formatRgba(228, 215, 192, c.a);
    }
    if (layerRole === 'road') {
      if (lum > 235) return formatRgba(250, 242, 227, c.a);
      if (lum > 195) return formatRgba(216, 186, 144, c.a);
      return formatRgba(192, 134, 74, c.a);
    }
    if (layerRole === 'text') {
      return formatRgba(78, 58, 42, c.a);
    }
    if (layerRole === 'halo') {
      return formatRgba(247, 240, 226, c.a);
    }
    const sr = Math.min(255, c.r * 0.42 + c.g * 0.68 + c.b * 0.16 + 18);
    const sg = Math.min(255, c.r * 0.36 + c.g * 0.6 + c.b * 0.14 + 12);
    const sb = Math.min(255, c.r * 0.27 + c.g * 0.48 + c.b * 0.12 + 4);
    return formatRgba(sr, sg, sb, c.a);
  }

  return colorStr;
}

function inferLayerRole(layer, propKey) {
  const id = String(layer?.id || '').toLowerCase();
  const srcLayer = String(layer?.['source-layer'] || '').toLowerCase();
  const type = String(layer?.type || '').toLowerCase();
  if (propKey.includes('halo')) return 'halo';
  if (propKey.includes('text-color')) return 'text';
  if (type === 'background') return 'background';
  if (srcLayer.includes('water') || id.includes('water') || id.includes('river') || id.includes('ocean')) {
    return 'water';
  }
  if (
    srcLayer.includes('park') ||
    srcLayer.includes('landcover') ||
    id.includes('park') ||
    id.includes('wood') ||
    id.includes('grass') ||
    id.includes('forest')
  ) {
    return 'park';
  }
  if (srcLayer.includes('building') || id.includes('building')) {
    return 'building';
  }
  if (
    srcLayer.includes('transportation') ||
    id.includes('road') ||
    id.includes('highway') ||
    id.includes('motorway') ||
    id.includes('trunk') ||
    id.includes('street') ||
    id.includes('bridge') ||
    id.includes('tunnel')
  ) {
    return 'road';
  }
  return 'other';
}

function transformPaintValueDeep(val, theme, layerRole) {
  if (typeof val === 'string') {
    return transformColorForTheme(val, theme, layerRole);
  }
  if (Array.isArray(val)) {
    return val.map((item) => transformPaintValueDeep(item, theme, layerRole));
  }
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = transformPaintValueDeep(v, theme, layerRole);
    }
    return out;
  }
  return val;
}

async function resolveStyleSpec(styleId, { onWarning = null } = {}) {
  const meta = OPENFREEMAP_STYLES[styleId] || OPENFREEMAP_STYLES.positron;
  if (!meta.customTheme) {
    return meta.url;
  }
  if (customStyleJsonCache.has(meta.id)) {
    return JSON.parse(JSON.stringify(customStyleJsonCache.get(meta.id)));
  }

  // 航空写真（Stadia Maps Alidade Satellite：ドメイン認証前提・APIキー埋め込みなし）
  if (meta.customTheme === 'satellite') {
    try {
      const res = await fetch(SATELLITE_STYLE_CONFIG.styleUrl, {
        method: 'GET',
        referrerPolicy: 'strict-origin-when-cross-origin',
      });
      if (!res.ok) {
        const status = res.status;
        if (status === 401 || status === 403) {
          onWarning?.('航空写真（Stadia Maps）のドメイン認証が未許可のため標準地図へ切り替えました');
        } else if (status === 429) {
          onWarning?.('航空写真の利用上限（429）に達したため標準地図へ切り替えました');
        } else {
          onWarning?.(`航空写真を読み込めませんでした（HTTP ${status}）。標準地図を表示します`);
        }
        return OPENFREEMAP_STYLES.liberty.url;
      }
      const rawJson = await res.json();
      const patched = patchSatelliteStyleFor3dTerrain(rawJson);
      customStyleJsonCache.set(meta.id, patched);
      return JSON.parse(JSON.stringify(patched));
    } catch {
      onWarning?.('航空写真を読み込めなかったため標準地図へ切り替えました');
      return OPENFREEMAP_STYLES.liberty.url;
    }
  }

  try {
    if (!basePositronJsonPromise) {
      basePositronJsonPromise = fetch(meta.baseUrl).then((res) => {
        if (!res.ok) throw new Error(`Style fetch failed: ${res.status}`);
        return res.json();
      });
    }
    const baseJson = await basePositronJsonPromise;
    const cloned = JSON.parse(JSON.stringify(baseJson));
    if (Array.isArray(cloned.layers)) {
      for (const layer of cloned.layers) {
        if (!layer?.paint || typeof layer.paint !== 'object') continue;
        for (const [propKey, propVal] of Object.entries(layer.paint)) {
          if (!/color/i.test(propKey)) continue;
          const role = inferLayerRole(layer, propKey);
          layer.paint[propKey] = transformPaintValueDeep(propVal, meta.customTheme, role);
        }
      }
    }
    customStyleJsonCache.set(meta.id, cloned);
    return JSON.parse(JSON.stringify(cloned));
  } catch (err) {
    console.warn('[MotoLog TripMap] custom style fallback to positron:', err);
    basePositronJsonPromise = null;
    return OPENFREEMAP_STYLES.positron.url;
  }
}

const DEFAULT_CENTER_JP = [138.7274, 35.3606]; // 富士山周辺（初期ピン0件時）
const DEFAULT_ZOOM_EMPTY = 5.4;

let maplibreModulePromise = null;
let maplibreCssLoaded = false;

function ensureMapLibreCss() {
  if (maplibreCssLoaded || document.querySelector('link[data-motolog-maplibre-css]')) {
    maplibreCssLoaded = true;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const tryLoad = (idx) => {
      if (idx >= MAPLIBRE_CSS_URLS.length) {
        resolve();
        return;
      }
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = MAPLIBRE_CSS_URLS[idx];
      link.setAttribute('data-motolog-maplibre-css', '1');
      link.onload = () => {
        maplibreCssLoaded = true;
        resolve();
      };
      link.onerror = () => {
        link.remove();
        tryLoad(idx + 1);
      };
      document.head.appendChild(link);
    };
    tryLoad(0);
  });
}

export async function loadMapLibreGl() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('オフラインのため地図タイルを読み込めません。オンライン復帰後に再読み込みしてください。');
  }
  if (!maplibreModulePromise) {
    maplibreModulePromise = (async () => {
      await ensureMapLibreCss();
      let lastErr = null;
      for (const url of MAPLIBRE_ESM_URLS) {
        try {
          const mod = await import(/* @vite-ignore */ url);
          const resolved = mod?.Map ? mod : mod?.default?.Map ? mod.default : null;
          if (resolved) return resolved;
        } catch (err) {
          lastErr = err;
        }
      }
      maplibreModulePromise = null;
      throw lastErr || new Error('地図ライブラリ（MapLibre GL）の読み込みに失敗しました。');
    })();
  }
  return maplibreModulePromise;
}

function extractLineCoordinatesFromGeoJson(geojson) {
  if (!geojson || typeof geojson !== 'object') return [];
  if (geojson.type === 'LineString' && Array.isArray(geojson.coordinates)) {
    return geojson.coordinates.filter((c) => Array.isArray(c) && c.length >= 2);
  }
  if (geojson.type === 'MultiLineString' && Array.isArray(geojson.coordinates)) {
    return geojson.coordinates.flat().filter((c) => Array.isArray(c) && c.length >= 2);
  }
  if (geojson.type === 'Feature' && geojson.geometry) {
    return extractLineCoordinatesFromGeoJson(geojson.geometry);
  }
  if (geojson.type === 'FeatureCollection' && Array.isArray(geojson.features)) {
    const out = [];
    for (const f of geojson.features) {
      out.push(...extractLineCoordinatesFromGeoJson(f));
    }
    return out;
  }
  return [];
}

function segmentDistanceDeg(a, b) {
  const dx = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  const dy = b[1] - a[1];
  return Math.hypot(dx, dy);
}

function buildTracePathMetrics(coords) {
  if (!Array.isArray(coords) || coords.length < 2) {
    return { coords: [], cumDist: [], totalDist: 0 };
  }
  const cumDist = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    total += segmentDistanceDeg(coords[i - 1], coords[i]);
    cumDist.push(total);
  }
  return { coords, cumDist, totalDist: total };
}

function sampleTraceAtProgress(metrics, progress) {
  const { coords, cumDist, totalDist } = metrics;
  if (coords.length < 2 || totalDist <= 0) {
    const pt = coords[0] || DEFAULT_CENTER_JP;
    return { point: pt, partialCoords: coords.slice(0, 1) };
  }
  const clamped = Math.max(0, Math.min(1, progress));
  const target = clamped * totalDist;
  const partial = [coords[0]];
  for (let i = 1; i < coords.length; i += 1) {
    if (cumDist[i] < target) {
      partial.push(coords[i]);
    } else {
      const segLen = cumDist[i] - cumDist[i - 1];
      const t = segLen > 0 ? (target - cumDist[i - 1]) / segLen : 0;
      const lng = coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t;
      const lat = coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t;
      const pt = [lng, lat];
      partial.push(pt);
      return { point: pt, partialCoords: partial };
    }
  }
  return { point: coords[coords.length - 1], partialCoords: [...coords] };
}

function findClosestProgressOnPath(metrics, lng, lat) {
  const { coords, cumDist, totalDist } = metrics;
  if (coords.length < 2 || totalDist <= 0) return 0;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < coords.length; i += 1) {
    const d = segmentDistanceDeg(coords[i], [lng, lat]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return cumDist[bestIdx] / totalDist;
}

/**
 * 端末間でブレないカスタム SVG 赤い押しピン（📍風：光沢赤ヘッド＋細い銀針＋接地影）
 */
function buildRedPushpinSvgNode(uniqueKey) {
  const safeKey = String(uniqueKey || '0').replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `ml-pin-head-${safeKey}`;
  const needleId = `ml-pin-needle-${safeKey}`;
  const wrap = document.createElement('span');
  wrap.className = 'trip-map-pushpin-svg-wrap';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = `
    <svg class="trip-map-pushpin-svg" viewBox="0 0 24 30" width="22" height="28" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="${gradId}" cx="34%" cy="28%" r="68%">
          <stop offset="0%" stop-color="#ff8a8a" />
          <stop offset="32%" stop-color="#ef4444" />
          <stop offset="78%" stop-color="#dc2626" />
          <stop offset="100%" stop-color="#991b1b" />
        </radialGradient>
        <linearGradient id="${needleId}" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#64748b" />
          <stop offset="45%" stop-color="#f1f5f9" />
          <stop offset="100%" stop-color="#475569" />
        </linearGradient>
      </defs>
      <ellipse cx="12" cy="28.3" rx="4.2" ry="1.5" fill="rgba(15, 23, 42, 0.36)" />
      <path d="M10.7 13.8 L13.3 13.8 L12.45 27.6 Q12 28.4 11.55 27.6 Z" fill="url(#${needleId})" stroke="rgba(255,255,255,0.65)" stroke-width="0.55" />
      <circle cx="12" cy="9" r="7.2" fill="url(#${gradId})" stroke="#ffffff" stroke-width="1.3" />
      <ellipse cx="9.6" cy="6.4" rx="2.3" ry="1.45" transform="rotate(-24 9.6 6.4)" fill="rgba(255, 255, 255, 0.72)" />
    </svg>
  `;
  return wrap;
}

export class TripRouteMapController {
  constructor() {
    this.map = null;
    this.maplibregl = null;
    this.container = null;
    this.currentStyleId = 'positron';
    this.currentTripId = null;
    this.markers = [];
    this.vehicleMarker = null;
    this.activePopup = null;
    this.activePopupWaypointId = null;
    this._suppressPopupCloseCallback = false;
    this.routeData = null;
    this.themeColor = '#2563eb';
    this.vehicleType = 'motorcycle';
    this.resolvePhotoUrl = () => '';
    this.callbacks = {};
    this.tapMode = null; // null | 'spot' | 'via' | 'insert-via' | 'assign-photo'
    this.interactive = true;
    this.focusPoints = null;
    this.markerDisplayMode = 'photo'; // 'photo' | 'pin'
    this.terrainEnabled = false;
    this.drone = {
      isActive: false,
      rafId: null,
      lastTs: 0,
      easeTimer: null,
      cleanupInputListeners: null,
    };
    this.styleLoaded = false;
    this.pendingDataRender = false;
    this.pendingTerrainApply = false;
    this.pendingTerrainPitch = false;
    this.lastFittedSignature = '';

    // トレース再生状態
    this.trace = {
      isPlaying: false,
      isPaused: false,
      progress: 0,
      speed: 1,
      pauseAtSpots: true,
      rafId: null,
      lastFrameTs: 0,
      holdUntilTs: 0,
      triggeredSpotIds: new Set(),
      metrics: { coords: [], cumDist: [], totalDist: 0 },
      spotMilestones: [],
    };
  }

  async mount({
    container,
    tripId,
    routeData,
    themeColor = '#2563eb',
    vehicleType = 'motorcycle',
    resolvePhotoUrl = () => '',
    tapMode = null,
    interactive = true,
    focusPoints = null,
    markerDisplayMode = 'photo',
    terrainEnabled = false,
    callbacks = {},
  }) {
    if (!container) return { ok: false, error: 'Map container missing' };
    this.callbacks = callbacks || {};
    this.themeColor = themeColor || '#2563eb';
    this.vehicleType = vehicleType || 'motorcycle';
    this.resolvePhotoUrl = resolvePhotoUrl;
    this.tapMode = tapMode;
    this.routeData = routeData;
    this.focusPoints = Array.isArray(focusPoints) && focusPoints.length >= 2 ? focusPoints : null;
    this.markerDisplayMode = markerDisplayMode === 'pin' ? 'pin' : 'photo';
    const nextInteractive = Boolean(interactive);
    const nextTerrainEnabled = Boolean(nextInteractive && terrainEnabled);
    const styleId = OPENFREEMAP_STYLES[routeData?.map_style] ? routeData.map_style : 'positron';

    // 同一コンテナ・同一マップ・同一インタラクティブ設定が生きていれば再利用
    if (
      this.map &&
      this.container === container &&
      this.currentTripId === tripId &&
      this.interactive === nextInteractive
    ) {
      this.terrainEnabled = nextTerrainEnabled;
      if (this.currentStyleId !== styleId) {
        this.setMapStyle(styleId);
      } else {
        this.updateRouteData(routeData, { fitBounds: !nextInteractive });
        if (nextInteractive) this._applyTerrainState({ animatePitch: false });
      }
      this.setTapMode(tapMode);
      return { ok: true };
    }

    this.destroy();
    this.container = container;
    this.currentTripId = tripId;
    this.currentStyleId = styleId;
    this.interactive = nextInteractive;
    this.terrainEnabled = nextTerrainEnabled;
    this.pendingTerrainApply = false;
    this.pendingTerrainPitch = false;

    try {
      this.maplibregl = await loadMapLibreGl();
    } catch (err) {
      return { ok: false, error: err?.message || '地図を読み込めませんでした' };
    }

    if (!container.isConnected) {
      return { ok: false, error: 'cancelled' };
    }

    const waypoints = Array.isArray(routeData?.waypoints) ? routeData.waypoints : [];
    const initialCenter =
      waypoints.length > 0 ? [waypoints[0].lng, waypoints[0].lat] : DEFAULT_CENTER_JP;
    const initialZoom = waypoints.length > 0 ? 11 : DEFAULT_ZOOM_EMPTY;

    const styleSpec = await resolveStyleSpec(styleId, {
      onWarning: (msg) => this.callbacks.onStyleWarning?.(msg),
    });
    if (!container.isConnected) {
      return { ok: false, error: 'cancelled' };
    }
    try {
      this.map = new this.maplibregl.Map({
        container,
        style: styleSpec,
        center: initialCenter,
        zoom: initialZoom,
        pitch: 0,
        bearing: 0,
        maxPitch: nextInteractive ? 75 : 0,
        maxTileCacheSize: 64,
        attributionControl: false,
        interactive: nextInteractive,
        dragPan: nextInteractive,
        scrollZoom: nextInteractive,
        boxZoom: nextInteractive,
        dragRotate: nextInteractive,
        touchZoomRotate: nextInteractive,
        touchPitch: nextInteractive,
        doubleClickZoom: nextInteractive,
        keyboard: nextInteractive,
        pitchWithRotate: nextInteractive,
      });
    } catch (err) {
      return { ok: false, error: err?.message || 'WebGL 地図の初期化に失敗しました' };
    }

    if (!nextInteractive) {
      this._applyStaticPanYTouchAction();
    }

    try {
      this.map.addControl(
        new this.maplibregl.AttributionControl({ compact: true }),
        'bottom-right'
      );
      if (nextInteractive) {
        this.map.addControl(
          new this.maplibregl.NavigationControl({ showCompass: false }),
          'bottom-right'
        );
      }
    } catch {
      // ignore
    }

    this._collapseAttributionControl();

    this.styleLoaded = false;
    this.map.on('load', () => {
      this.styleLoaded = true;
      if (!this.interactive) this._applyStaticPanYTouchAction();
      this._collapseAttributionControl();
      this._renderRouteAndMarkers({ fitBounds: true });
      if (this.interactive) {
        const shouldAnimatePitch = Boolean(this.pendingTerrainPitch);
        this.pendingTerrainApply = false;
        this.pendingTerrainPitch = false;
        this._applyTerrainState({ animatePitch: shouldAnimatePitch });
      }
      if (this.focusPoints) {
        this.fitToPoints(this.focusPoints);
      }
    });

    this.map.on('style.load', () => {
      this.styleLoaded = true;
      if (!this.interactive) this._applyStaticPanYTouchAction();
      this._collapseAttributionControl();
      if (this.pendingDataRender) {
        this.pendingDataRender = false;
        this._renderRouteAndMarkers({ fitBounds: !this.interactive });
      }
      if (this.interactive && (this.terrainEnabled || this.pendingTerrainApply)) {
        const shouldAnimatePitch = Boolean(this.pendingTerrainPitch);
        this.pendingTerrainApply = false;
        this.pendingTerrainPitch = false;
        this._applyTerrainState({ animatePitch: shouldAnimatePitch });
      }
    });

    // ユーザーが手動で地図を操作したらドローン自動旋回を即停止（DOM入力＋MapLibreイベント両方）
    if (nextInteractive) {
      const stopOnUserInput = () => {
        if (this.drone.isActive) {
          this.stopDroneOrbit({ resetPitch: false, silent: false });
        }
      };
      this.map.on('dragstart', stopOnUserInput);
      this.map.on('rotatestart', stopOnUserInput);
      this.map.on('pitchstart', stopOnUserInput);
      this.map.on('wheel', stopOnUserInput);
      this.map.on('touchstart', stopOnUserInput);
      const domEvents = ['pointerdown', 'mousedown', 'touchstart', 'wheel'];
      for (const evName of domEvents) {
        container.addEventListener(evName, stopOnUserInput, { passive: true, capture: true });
      }
      this.drone.cleanupInputListeners = () => {
        for (const evName of domEvents) {
          try {
            container.removeEventListener(evName, stopOnUserInput, { capture: true });
          } catch {
            // ignore
          }
        }
      };
    }

    this.map.on('click', (ev) => {
      if (!this.tapMode || this.trace.isPlaying) return;
      const lngLat = ev?.lngLat;
      if (!lngLat) return;
      this.callbacks.onMapTap?.({
        lat: Number(lngLat.lat.toFixed(6)),
        lng: Number(lngLat.lng.toFixed(6)),
        mode: this.tapMode,
      });
    });

    this.map.on('error', (ev) => {
      // タイル一時失敗や認証エラーでは落とさず静かに処理（401/403/429は一度だけ案内）
      const status = Number(ev?.error?.status || ev?.status || 0);
      if (this.currentStyleId === 'satellite' && (status === 401 || status === 403 || status === 429)) {
        if (!this._satelliteAuthWarned) {
          this._satelliteAuthWarned = true;
          this.callbacks.onStyleWarning?.(
            status === 429
              ? '航空写真タイルの利用上限に達しました。他の地図スタイルへ切り替えてご利用ください'
              : '航空写真タイルの読み込みが制限されました。他の地図スタイルへ切り替えてご利用ください'
          );
        }
      }
    });

    this.setTapMode(tapMode);
    return { ok: true };
  }

  setTapMode(mode) {
    this.tapMode = mode || null;
    if (this.map && this.map.getCanvas) {
      const canvas = this.map.getCanvas();
      if (canvas) {
        canvas.style.cursor = this.tapMode && !this.trace.isPlaying ? 'crosshair' : '';
      }
    }
  }

  _applyStaticPanYTouchAction() {
    if (!this.container) return;
    this.container.style.touchAction = 'pan-y';
    const canvasWrap = this.container.querySelector('.maplibregl-canvas-container');
    if (canvasWrap) canvasWrap.style.touchAction = 'pan-y';
    const canvas = this.container.querySelector('.maplibregl-canvas');
    if (canvas) canvas.style.touchAction = 'pan-y';
  }

  _collapseAttributionControl() {
    if (!this.container) return;
    const collapseNow = () => {
      const attrib = this.container?.querySelector('.maplibregl-ctrl-attrib');
      if (!attrib) return;
      attrib.classList.add('maplibregl-compact');
      attrib.classList.remove('maplibregl-compact-show');
      if (attrib.hasAttribute('open')) {
        attrib.removeAttribute('open');
      }
    };
    collapseNow();
    requestAnimationFrame(collapseNow);
    setTimeout(collapseNow, 120);
  }

  async setMapStyle(styleId) {
    const nextId = OPENFREEMAP_STYLES[styleId] ? styleId : 'positron';
    this.currentStyleId = nextId;
    this._satelliteAuthWarned = false;
    if (!this.map) return;
    this.styleLoaded = false;
    this.pendingDataRender = true;
    const styleSpec = await resolveStyleSpec(nextId, {
      onWarning: (msg) => this.callbacks.onStyleWarning?.(msg),
    });
    if (!this.map || this.currentStyleId !== nextId) return;
    this.map.setStyle(styleSpec);
    this._collapseAttributionControl();
  }

  setMarkerDisplayMode(mode) {
    const next = mode === 'pin' ? 'pin' : 'photo';
    if (this.markerDisplayMode === next) return;
    this.markerDisplayMode = next;
    if (this.map && this.styleLoaded) {
      this._renderRouteAndMarkers({ fitBounds: false });
    }
  }

  _applyTerrainState({ animatePitch = false } = {}) {
    if (!this.map || !this.interactive) return false;
    const ready = Boolean(this.styleLoaded || this.map.isStyleLoaded?.());
    if (!ready) {
      this.pendingTerrainApply = true;
      if (animatePitch) this.pendingTerrainPitch = true;
      return Boolean(this.terrainEnabled);
    }
    this.styleLoaded = true;
    try {
      if (this.terrainEnabled) {
        if (typeof this.map.setTerrain !== 'function') {
          this.terrainEnabled = false;
          this.pendingTerrainApply = false;
          this.pendingTerrainPitch = false;
          this.callbacks.onTerrainStateChange?.(false, 'この環境では 3D 地形を表示できません');
          return false;
        }
        if (!this.map.getSource(TERRAIN_DEM_CONFIG.sourceId)) {
          this.map.addSource(TERRAIN_DEM_CONFIG.sourceId, {
            type: 'raster-dem',
            tiles: [...TERRAIN_DEM_CONFIG.tiles],
            encoding: TERRAIN_DEM_CONFIG.encoding,
            tileSize: TERRAIN_DEM_CONFIG.tileSize,
            maxzoom: TERRAIN_DEM_CONFIG.maxzoom,
            attribution: TERRAIN_DEM_CONFIG.attribution,
          });
        }
        this.map.setTerrain({
          source: TERRAIN_DEM_CONFIG.sourceId,
          exaggeration: TERRAIN_DEM_CONFIG.exaggeration,
        });
        if (typeof this.map.triggerRepaint === 'function') {
          this.map.triggerRepaint();
        }
        if (animatePitch && !this.drone.isActive && this.map.getPitch() < 20) {
          this.map.easeTo({ pitch: 52, duration: 500 });
        }
        return true;
      }
      if (typeof this.map.setTerrain === 'function') {
        this.map.setTerrain(null);
      }
      if (typeof this.map.triggerRepaint === 'function') {
        this.map.triggerRepaint();
      }
      if (animatePitch && !this.drone.isActive) {
        this.map.easeTo({ pitch: 0, bearing: 0, duration: 420 });
      }
      return false;
    } catch {
      // 標高タイル非対応や読み込み失敗時はボタン状態も 3D OFF へ同期して 2D に戻す
      const wasEnabled = this.terrainEnabled;
      this.terrainEnabled = false;
      this.pendingTerrainApply = false;
      this.pendingTerrainPitch = false;
      try {
        if (typeof this.map?.setTerrain === 'function') this.map.setTerrain(null);
      } catch {
        // ignore
      }
      if (wasEnabled) {
        this.callbacks.onTerrainStateChange?.(false, '3D 地形の適用に失敗したため 2D に戻しました');
      }
      return false;
    }
  }

  setTerrainEnabled(enabled) {
    const want = Boolean(this.interactive && enabled);
    if (!this.map || !this.interactive) {
      this.terrainEnabled = false;
      this.pendingTerrainApply = false;
      this.pendingTerrainPitch = false;
      return false;
    }
    this.terrainEnabled = want;
    if (!want) {
      this.pendingTerrainPitch = false;
    }
    const result = this._applyTerrainState({ animatePitch: true });
    return want ? Boolean(result) : false;
  }

  _getDroneTargetLngLat() {
    const waypoints = Array.isArray(this.routeData?.waypoints) ? this.routeData.waypoints : [];
    if (this.activePopupWaypointId) {
      const focused = waypoints.find((w) => w.id === this.activePopupWaypointId);
      if (focused) return { center: [focused.lng, focused.lat], isSingleSpot: true };
    }
    const { lineCoords } = this._getRouteGeometryAndStyle();
    const pts = lineCoords.length >= 2 ? lineCoords : waypoints.map((w) => [w.lng, w.lat]);
    if (pts.length === 0) {
      const c = this.map?.getCenter?.();
      return c ? { center: [c.lng, c.lat], isSingleSpot: false } : null;
    }
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [lng, lat] of pts) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return {
      center: [(minLng + maxLng) / 2, (minLat + maxLat) / 2],
      isSingleSpot: pts.length === 1,
    };
  }

  startDroneOrbit() {
    if (!this.map || !this.interactive) return false;
    this.stopDroneOrbit({ resetPitch: false, silent: true });
    if (this.trace.isPlaying) {
      this.stopTrace({ silent: true });
    }
    const target = this._getDroneTargetLngLat();
    if (!target) return false;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const degPerSec = reducedMotion ? 360 / 90 : 360 / 38; // 通常1周約38秒

    this.drone.isActive = true;
    this.callbacks.onDroneStateChange?.(true);

    try {
      this.map.easeTo({
        center: target.center,
        pitch: 58,
        zoom: Math.max(this.map.getZoom(), target.isSingleSpot ? 14.2 : 12.2),
        duration: reducedMotion ? 250 : 750,
      });
    } catch {
      // ignore
    }

    const startLoop = () => {
      if (!this.drone.isActive || !this.map) return;
      this.drone.lastTs = performance.now();
      const step = (now) => {
        if (!this.drone.isActive || !this.map) return;
        const dtSec = Math.min(0.1, Math.max(0, (now - this.drone.lastTs) / 1000));
        this.drone.lastTs = now;
        try {
          const nextBearing = (this.map.getBearing() + degPerSec * dtSec) % 360;
          this.map.setBearing(nextBearing);
        } catch {
          this.stopDroneOrbit({ resetPitch: false, silent: false });
          return;
        }
        this.drone.rafId = requestAnimationFrame(step);
      };
      this.drone.rafId = requestAnimationFrame(step);
    };

    this.drone.easeTimer = setTimeout(startLoop, reducedMotion ? 260 : 760);
    return true;
  }

  stopDroneOrbit({ resetPitch = false, silent = false } = {}) {
    const wasActive = this.drone.isActive;
    this.drone.isActive = false;
    if (this.drone.easeTimer) {
      clearTimeout(this.drone.easeTimer);
      this.drone.easeTimer = null;
    }
    if (this.drone.rafId) {
      cancelAnimationFrame(this.drone.rafId);
      this.drone.rafId = null;
    }
    if (resetPitch && this.map && this.interactive) {
      try {
        this.map.easeTo({
          pitch: this.terrainEnabled ? 52 : 0,
          bearing: 0,
          duration: 450,
        });
      } catch {
        // ignore
      }
    }
    if (!silent && wasActive) {
      this.callbacks.onDroneStateChange?.(false);
    }
  }

  updateRouteData(routeData, { fitBounds = false } = {}) {
    this.routeData = routeData;
    if (!this.map) return;
    if (!this.styleLoaded) {
      this.pendingDataRender = true;
      return;
    }
    this._renderRouteAndMarkers({ fitBounds });
  }

  _getRouteGeometryAndStyle() {
    const waypoints = Array.isArray(this.routeData?.waypoints) ? this.routeData.waypoints : [];
    const geoCoords = extractLineCoordinatesFromGeoJson(this.routeData?.route_geojson);
    const hasRoadGeo = geoCoords.length >= 2;
    const lineCoords = hasRoadGeo
      ? geoCoords
      : waypoints.map((w) => [w.lng, w.lat]);
    return { lineCoords, isDashed: !hasRoadGeo };
  }

  _ensureRouteLayers(lineCoords, isDashed) {
    if (!this.map || !this.styleLoaded) return;
    const baseFeature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: lineCoords.length >= 2 ? lineCoords : [],
      },
    };
    const traceFeature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: [],
      },
    };

    const existingBase = this.map.getSource('motolog-route-base');
    if (existingBase) {
      existingBase.setData(baseFeature);
    } else {
      this.map.addSource('motolog-route-base', {
        type: 'geojson',
        data: baseFeature,
      });
    }

    if (!this.map.getLayer('motolog-route-casing')) {
      this.map.addLayer({
        id: 'motolog-route-casing',
        type: 'line',
        source: 'motolog-route-base',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': 7.5,
          'line-opacity': 0.92,
        },
      });
    }
    if (!this.map.getLayer('motolog-route-solid')) {
      this.map.addLayer({
        id: 'motolog-route-solid',
        type: 'line',
        source: 'motolog-route-base',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          visibility: isDashed ? 'none' : 'visible',
        },
        paint: {
          'line-color': this.themeColor,
          'line-width': 4.4,
          'line-opacity': 0.96,
        },
      });
    } else {
      this.map.setPaintProperty('motolog-route-solid', 'line-color', this.themeColor);
      this.map.setLayoutProperty(
        'motolog-route-solid',
        'visibility',
        isDashed ? 'none' : 'visible'
      );
    }
    if (!this.map.getLayer('motolog-route-dashed')) {
      this.map.addLayer({
        id: 'motolog-route-dashed',
        type: 'line',
        source: 'motolog-route-base',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          visibility: isDashed ? 'visible' : 'none',
        },
        paint: {
          'line-color': this.themeColor,
          'line-width': 4.2,
          'line-opacity': 0.94,
          'line-dasharray': [2.2, 1.5],
        },
      });
    } else {
      this.map.setPaintProperty('motolog-route-dashed', 'line-color', this.themeColor);
      this.map.setLayoutProperty(
        'motolog-route-dashed',
        'visibility',
        isDashed ? 'visible' : 'none'
      );
    }

    // トレース再生用の伸びる線レイヤー
    const existingTrace = this.map.getSource('motolog-route-trace');
    if (!existingTrace) {
      this.map.addSource('motolog-route-trace', {
        type: 'geojson',
        data: traceFeature,
      });
    }
    if (!this.map.getLayer('motolog-route-trace-casing')) {
      this.map.addLayer({
        id: 'motolog-route-trace-casing',
        type: 'line',
        source: 'motolog-route-trace',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': 8.5,
          'line-opacity': 0.96,
        },
      });
    }
    if (!this.map.getLayer('motolog-route-trace-main')) {
      this.map.addLayer({
        id: 'motolog-route-trace-main',
        type: 'line',
        source: 'motolog-route-trace',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': this.themeColor,
          'line-width': 5,
          'line-opacity': 1,
        },
      });
    } else {
      this.map.setPaintProperty('motolog-route-trace-main', 'line-color', this.themeColor);
    }
  }

  _clearMarkers() {
    for (const m of this.markers) {
      try {
        m.remove();
      } catch {
        // ignore
      }
    }
    this.markers = [];
    if (this.activePopup) {
      try {
        this.activePopup.remove();
      } catch {
        // ignore
      }
      this.activePopup = null;
    }
  }

  _getWaypointPhotoUrls(wp) {
    if (!wp || typeof wp !== 'object') return [];
    const ids = Array.isArray(wp.photo_ids) && wp.photo_ids.length > 0
      ? wp.photo_ids
      : wp.photo_id
        ? [wp.photo_id]
        : [];
    const out = [];
    for (const id of ids) {
      const url = id ? this.resolvePhotoUrl(id) : '';
      if (url) out.push({ id, url });
    }
    return out;
  }

  _buildSafePopupDom(wp, spotNumber) {
    const wrap = document.createElement('div');
    wrap.className = 'trip-map-popup';

    const photos = this._getWaypointPhotoUrls(wp);
    const buildPhotoCard = (ph, photoIdx, isSingle) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isSingle
        ? 'trip-map-popup-photo-btn is-single'
        : 'trip-map-popup-photo-btn';
      btn.setAttribute('aria-label', `${wp.label || 'スポット'}の写真を拡大表示`);
      const img = document.createElement('img');
      img.className = isSingle ? 'trip-map-popup-img' : 'trip-map-popup-thumb';
      img.src = ph.url;
      img.alt = wp.label || 'スポット写真';
      img.draggable = false;
      btn.appendChild(img);
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.callbacks.onOpenPhoto?.(wp, photoIdx);
      });
      return btn;
    };

    if (photos.length === 1) {
      wrap.appendChild(buildPhotoCard(photos[0], 0, true));
    } else if (photos.length > 1) {
      const strip = document.createElement('div');
      strip.className = 'trip-map-popup-strip';
      for (let i = 0; i < Math.min(photos.length, 6); i += 1) {
        strip.appendChild(buildPhotoCard(photos[i], i, false));
      }
      wrap.appendChild(strip);
    }

    const head = document.createElement('div');
    head.className = 'trip-map-popup-title';
    head.textContent = wp.label || (wp.kind === 'via' ? '通過点' : `スポット ${spotNumber}`);
    wrap.appendChild(head);

    if (photos.length > 1) {
      const countEl = document.createElement('div');
      countEl.className = 'trip-map-popup-sub';
      countEl.textContent = `写真 ${photos.length} 枚`;
      wrap.appendChild(countEl);
    }

    if (wp.taken_at) {
      const timeEl = document.createElement('div');
      timeEl.className = 'trip-map-popup-sub';
      timeEl.textContent = wp.taken_at.replace('T', ' ').slice(0, 16).replace(/-/g, '/');
      wrap.appendChild(timeEl);
    }

    if (wp.memo) {
      const memoEl = document.createElement('p');
      memoEl.className = 'trip-map-popup-memo';
      memoEl.textContent = wp.memo;
      wrap.appendChild(memoEl);
    }

    return wrap;
  }

  _renderRouteAndMarkers({ fitBounds = false } = {}) {
    if (!this.map || !this.maplibregl) return;
    const waypoints = Array.isArray(this.routeData?.waypoints) ? this.routeData.waypoints : [];
    const { lineCoords, isDashed } = this._getRouteGeometryAndStyle();
    this._ensureRouteLayers(lineCoords, isDashed);
    this._clearMarkers();

    let spotSeq = 0;
    for (let i = 0; i < waypoints.length; i += 1) {
      const wp = waypoints[i];
      const isVia = wp.kind === 'via';
      if (!isVia) spotSeq += 1;
      const numLabel = spotSeq;
      const photos = !isVia ? this._getWaypointPhotoUrls(wp) : [];
      const photoUrl = photos[0]?.url || '';

      const el = document.createElement('div');
      const usePhotoMarker = !isVia && this.markerDisplayMode === 'photo' && Boolean(photoUrl);
      const usePushpin = !isVia && !usePhotoMarker;
      el.className = isVia
        ? 'trip-map-marker is-via'
        : usePhotoMarker
          ? 'trip-map-marker is-photo'
          : 'trip-map-marker is-pushpin';
      el.style.setProperty('--map-pin-color', this.themeColor);
      el.setAttribute('role', 'button');
      el.setAttribute('data-map-marker-wp-id', wp.id);
      el.setAttribute(
        'aria-label',
        wp.label || (isVia ? '通過点' : `スポット ${numLabel}`)
      );

      if (usePhotoMarker) {
        const img = document.createElement('img');
        img.src = photoUrl;
        img.alt = wp.label || `スポット ${numLabel}`;
        img.draggable = false;
        el.appendChild(img);
        const badge = document.createElement('span');
        badge.className = 'trip-map-marker-badge';
        badge.textContent = String(numLabel);
        el.appendChild(badge);
        if (photos.length > 1) {
          const countPill = document.createElement('span');
          countPill.className = 'trip-map-marker-count';
          countPill.textContent = `+${photos.length - 1}`;
          el.appendChild(countPill);
        }
      } else if (usePushpin) {
        el.appendChild(buildRedPushpinSvgNode(`${this.interactive ? 'fs' : 'in'}-${i}-${wp.id}`));
        const badge = document.createElement('span');
        badge.className = 'trip-map-marker-badge is-pushpin-badge';
        badge.textContent = String(numLabel);
        el.appendChild(badge);
      }

      // 地図上でのスポット誤移動を完全防止するため全マーカーを draggable: false 固定
      // 赤ピンは anchor: 'bottom' で針先をルート線・正確な座標に接地させ、3D俯瞰時も画面に対し直立
      const marker = new this.maplibregl.Marker({
        element: el,
        draggable: false,
        anchor: usePushpin ? 'bottom' : 'center',
        pitchAlignment: 'viewport',
        rotationAlignment: 'viewport',
      })
        .setLngLat([wp.lng, wp.lat])
        .addTo(this.map);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.trace.isPlaying) return;
        // 写真配置モード中に既存ピンをタップした場合は新規ピンを作らず既存スポットへ紐付け
        if (this.tapMode === 'assign-photo' && typeof this.callbacks.onAssignPhotoToMarker === 'function') {
          this.callbacks.onAssignPhotoToMarker(wp);
          return;
        }
        this._openWaypointPopup(wp, numLabel);
        this.callbacks.onWaypointSelect?.(wp.id);
      });

      this.markers.push(marker);
    }

    // 初期表示または固定モード（interactive: false）時は全体表示へ自動フィット
    const sig = waypoints.map((w) => `${w.lat},${w.lng}`).join('|');
    if ((fitBounds || !this.interactive) && waypoints.length > 0 && (!this.interactive || sig !== this.lastFittedSignature)) {
      this.lastFittedSignature = sig;
      this.fitToRoute({ instant: !this.interactive });
    }
  }

  fitToRoute({ instant = false } = {}) {
    if (!this.map || !this.maplibregl) return;
    const waypoints = Array.isArray(this.routeData?.waypoints) ? this.routeData.waypoints : [];
    const { lineCoords } = this._getRouteGeometryAndStyle();
    const allPts = lineCoords.length >= 2 ? lineCoords : waypoints.map((w) => [w.lng, w.lat]);
    if (allPts.length === 0) return;
    if (allPts.length === 1) {
      this.map.jumpTo({ center: allPts[0], zoom: 13 });
      return;
    }
    const bounds = new this.maplibregl.LngLatBounds();
    for (const pt of allPts) {
      bounds.extend(pt);
    }
    this.map.fitBounds(bounds, {
      padding: this.interactive ? 48 : 36,
      maxZoom: 14,
      duration: instant ? 0 : 400,
    });
  }

  fitToPoints(points = []) {
    if (!this.map || !this.maplibregl || !Array.isArray(points) || points.length === 0) return;
    if (points.length === 1) {
      this.map.flyTo({ center: [points[0].lng, points[0].lat], zoom: 13, duration: 350 });
      return;
    }
    const bounds = new this.maplibregl.LngLatBounds();
    for (const pt of points) {
      if (Number.isFinite(Number(pt?.lng)) && Number.isFinite(Number(pt?.lat))) {
        bounds.extend([Number(pt.lng), Number(pt.lat)]);
      }
    }
    this.map.fitBounds(bounds, { padding: 72, maxZoom: 14, duration: 380 });
  }

  _getSpotSeqForWaypoint(wpId) {
    const waypoints = Array.isArray(this.routeData?.waypoints) ? this.routeData.waypoints : [];
    let spotSeq = 0;
    for (const w of waypoints) {
      if (w.kind !== 'via') spotSeq += 1;
      if (w.id === wpId) return w.kind === 'via' ? 0 : spotSeq;
    }
    return 0;
  }

  closePopup({ silent = false } = {}) {
    if (!this.activePopup) {
      this.activePopupWaypointId = null;
      return;
    }
    const prevSilent = this._suppressPopupCloseCallback;
    if (silent) this._suppressPopupCloseCallback = true;
    try {
      this.activePopup.remove();
    } catch {
      // ignore
    }
    this.activePopup = null;
    this.activePopupWaypointId = null;
    this._suppressPopupCloseCallback = prevSilent;
  }

  _openWaypointPopup(wp, explicitSpotSeq = null) {
    if (!this.map || !this.maplibregl || !wp) return;
    this.closePopup({ silent: true });
    const isVia = wp.kind === 'via';
    const numLabel = explicitSpotSeq != null ? explicitSpotSeq : this._getSpotSeqForWaypoint(wp.id);
    const photos = !isVia ? this._getWaypointPhotoUrls(wp) : [];
    const hasPhoto = this.markerDisplayMode === 'photo' && Boolean(photos[0]?.url);
    const popupNode = this._buildSafePopupDom(wp, numLabel);
    const popup = new this.maplibregl.Popup({
      offset: hasPhoto ? 24 : 30,
      closeButton: true,
      maxWidth: '240px',
    })
      .setLngLat([wp.lng, wp.lat])
      .setDOMContent(popupNode)
      .addTo(this.map);

    this.activePopup = popup;
    this.activePopupWaypointId = wp.id;

    popup.on('close', () => {
      if (this.activePopup === popup) {
        this.activePopup = null;
        this.activePopupWaypointId = null;
      }
      if (this._suppressPopupCloseCallback) return;
      this.callbacks.onPopupClose?.(wp.id);
    });
  }

  focusWaypoint(wp, { openPopup = true } = {}) {
    if (!this.map || !wp) return;
    this.map.flyTo({ center: [wp.lng, wp.lat], zoom: Math.max(this.map.getZoom(), 14), duration: 380 });
    if (openPopup) {
      this._openWaypointPopup(wp);
    }
  }

  clearFocus({ fitBounds = true } = {}) {
    this.closePopup({ silent: true });
    if (fitBounds) {
      this.fitToRoute({ instant: false });
    }
  }

  // ===== トレース再生アニメーション =====

  setTraceSpeed(speed) {
    const s = Number(speed);
    this.trace.speed = [1, 2, 4].includes(s) ? s : 1;
  }

  setPauseAtSpots(enabled) {
    this.trace.pauseAtSpots = Boolean(enabled);
  }

  startTrace({ speed = 1, pauseAtSpots = true } = {}) {
    if (!this.map || !this.maplibregl) return false;
    const { lineCoords } = this._getRouteGeometryAndStyle();
    if (lineCoords.length < 2) return false;

    this.stopDroneOrbit({ resetPitch: false, silent: false });
    this.stopTrace({ silent: true });
    const metrics = buildTracePathMetrics(lineCoords);
    if (metrics.totalDist <= 0) return false;

    const waypoints = Array.isArray(this.routeData?.waypoints) ? this.routeData.waypoints : [];
    const spotMilestones = waypoints
      .filter((w) => w.kind !== 'via')
      .map((w) => ({
        wp: w,
        progress: findClosestProgressOnPath(metrics, w.lng, w.lat),
      }))
      .sort((a, b) => a.progress - b.progress);

    this.trace.isPlaying = true;
    this.trace.isPaused = false;
    this.trace.progress = 0;
    this.trace.speed = [1, 2, 4].includes(Number(speed)) ? Number(speed) : 1;
    this.trace.pauseAtSpots = Boolean(pauseAtSpots);
    this.trace.lastFrameTs = performance.now();
    this.trace.holdUntilTs = 0;
    this.trace.triggeredSpotIds = new Set();
    this.trace.metrics = metrics;
    this.trace.spotMilestones = spotMilestones;

    // 再生中は元のベース線を薄くする
    if (this.map.getLayer('motolog-route-solid')) {
      this.map.setPaintProperty('motolog-route-solid', 'line-opacity', 0.25);
    }
    if (this.map.getLayer('motolog-route-dashed')) {
      this.map.setPaintProperty('motolog-route-dashed', 'line-opacity', 0.25);
    }
    if (this.map.getLayer('motolog-route-casing')) {
      this.map.setPaintProperty('motolog-route-casing', 'line-opacity', 0.35);
    }
    for (const m of this.markers) {
      try {
        m.setDraggable(false);
      } catch {
        // ignore
      }
    }
    if (this.activePopup) {
      this.activePopup.remove();
      this.activePopup = null;
    }

    // バイク / 車マーカーを作成
    const vEl = document.createElement('div');
    vEl.className = 'trip-map-vehicle-marker';
    vEl.style.setProperty('--map-pin-color', this.themeColor);
    vEl.textContent = this.vehicleType === 'car' ? '🚗' : '🏍️';
    this.vehicleMarker = new this.maplibregl.Marker({ element: vEl, anchor: 'center' })
      .setLngLat(metrics.coords[0])
      .addTo(this.map);

    this.fitToRoute();
    this.callbacks.onPlaybackStateChange?.({
      isPlaying: true,
      isPaused: false,
      progress: 0,
    });
    this._applyTraceFrame(0);
    this._scheduleNextFrame();
    return true;
  }

  togglePauseTrace() {
    if (!this.trace.isPlaying) return;
    this.trace.isPaused = !this.trace.isPaused;
    this.trace.lastFrameTs = performance.now();
    this.trace.holdUntilTs = 0;
    this.callbacks.onPlaybackStateChange?.({
      isPlaying: true,
      isPaused: this.trace.isPaused,
      progress: this.trace.progress,
    });
    if (!this.trace.isPaused) {
      this._scheduleNextFrame();
    }
  }

  seekTrace(progress01) {
    if (!this.trace.isPlaying) return;
    const p = Math.max(0, Math.min(1, Number(progress01) || 0));
    this.trace.progress = p;
    this.trace.holdUntilTs = 0;
    this.trace.triggeredSpotIds = new Set(
      this.trace.spotMilestones.filter((m) => m.progress < p).map((m) => m.wp.id)
    );
    this._applyTraceFrame(p);
    this.callbacks.onTraceProgress?.(p);
  }

  stopTrace({ silent = false } = {}) {
    if (this.trace.rafId != null) {
      cancelAnimationFrame(this.trace.rafId);
      this.trace.rafId = null;
    }
    const wasPlaying = this.trace.isPlaying;
    this.trace.isPlaying = false;
    this.trace.isPaused = false;
    this.trace.progress = 0;
    this.trace.holdUntilTs = 0;
    this.trace.triggeredSpotIds.clear();

    if (this.vehicleMarker) {
      try {
        this.vehicleMarker.remove();
      } catch {
        // ignore
      }
      this.vehicleMarker = null;
    }

    if (this.map && this.styleLoaded) {
      const traceSrc = this.map.getSource('motolog-route-trace');
      if (traceSrc) {
        traceSrc.setData({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: [] },
        });
      }
      if (this.map.getLayer('motolog-route-solid')) {
        this.map.setPaintProperty('motolog-route-solid', 'line-opacity', 0.96);
      }
      if (this.map.getLayer('motolog-route-dashed')) {
        this.map.setPaintProperty('motolog-route-dashed', 'line-opacity', 0.94);
      }
      if (this.map.getLayer('motolog-route-casing')) {
        this.map.setPaintProperty('motolog-route-casing', 'line-opacity', 0.92);
      }
    }

    if (!silent && wasPlaying) {
      this.callbacks.onSpotPopup?.(null);
      this.callbacks.onPlaybackStateChange?.({
        isPlaying: false,
        isPaused: false,
        progress: 0,
      });
    }
  }

  _applyTraceFrame(progress) {
    const sampled = sampleTraceAtProgress(this.trace.metrics, progress);
    if (this.vehicleMarker && sampled.point) {
      this.vehicleMarker.setLngLat(sampled.point);
    }
    if (this.map && this.styleLoaded) {
      const traceSrc = this.map.getSource('motolog-route-trace');
      if (traceSrc) {
        traceSrc.setData({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: sampled.partialCoords.length >= 2 ? sampled.partialCoords : [],
          },
        });
      }
    }
  }

  _scheduleNextFrame() {
    if (!this.trace.isPlaying || this.trace.isPaused) return;
    this.trace.rafId = requestAnimationFrame((now) => {
      if (!this.trace.isPlaying || this.trace.isPaused) return;
      const dtSec = Math.min(0.1, Math.max(0, (now - this.trace.lastFrameTs) / 1000));
      this.trace.lastFrameTs = now;

      if (this.trace.holdUntilTs > 0) {
        if (now < this.trace.holdUntilTs) {
          this._scheduleNextFrame();
          return;
        }
        this.trace.holdUntilTs = 0;
        this.callbacks.onSpotPopup?.(null);
      }

      // 1x で約 10 秒かけて全ルートをトレース
      const baseDurationSec = 10;
      const nextProgress = Math.min(1, this.trace.progress + (dtSec * this.trace.speed) / baseDurationSec);
      this.trace.progress = nextProgress;
      this._applyTraceFrame(nextProgress);
      this.callbacks.onTraceProgress?.(nextProgress);

      // スポット通過チェック
      for (const ms of this.trace.spotMilestones) {
        if (this.trace.triggeredSpotIds.has(ms.wp.id)) continue;
        if (nextProgress >= ms.progress) {
          this.trace.triggeredSpotIds.add(ms.wp.id);
          if (ms.wp.photo_id || ms.wp.label) {
            this.callbacks.onSpotPopup?.(ms.wp);
            if (this.trace.pauseAtSpots && ms.wp.photo_id) {
              this.trace.holdUntilTs = now + 1350;
              break;
            }
          }
        }
      }

      if (nextProgress >= 1) {
        this.trace.isPaused = true;
        this.callbacks.onPlaybackStateChange?.({
          isPlaying: true,
          isPaused: true,
          progress: 1,
        });
        return;
      }

      this._scheduleNextFrame();
    });
  }

  destroy() {
    this.stopDroneOrbit({ resetPitch: false, silent: true });
    if (typeof this.drone.cleanupInputListeners === 'function') {
      this.drone.cleanupInputListeners();
      this.drone.cleanupInputListeners = null;
    }
    this.stopTrace({ silent: true });
    this.closePopup({ silent: true });
    this._clearMarkers();
    if (this.map) {
      try {
        this.map.remove();
      } catch {
        // ignore
      }
      this.map = null;
    }
    this.container = null;
    this.currentTripId = null;
    this.terrainEnabled = false;
    this.pendingTerrainApply = false;
    this.pendingTerrainPitch = false;
    this.styleLoaded = false;
    this.pendingDataRender = false;
    this.lastFittedSignature = '';
  }
}
