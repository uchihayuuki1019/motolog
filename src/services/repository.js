import { APP_CONFIG } from '../../config.js?v=123';
import {
  getThemeColorMeta,
  normalizeShowcaseProfile,
  normalizeThemeFinish,
  normalizeThemeHex,
  resolveBikeTheme,
} from '../utils/bikeKnowledge.js?v=123';
import {
  dateInputToIso,
  normalizeCurrencyCode,
  normalizeExchangeRates,
  normalizeHomeCurrencies,
} from '../utils/currency.js';
import { normalizeTripRouteData } from '../utils/fuelCalculator.js?v=123';
import { getSupabaseClient, invokeDeleteAccount } from './supabaseClient.js?v=123';
import {
  countOfflineOps,
  enqueueOfflineOp,
  isLikelyNetworkError,
  listOfflineOps,
  loadOfflineSnapshot,
  removeOfflineOp,
  saveOfflineSnapshot,
  serializePhotoForOutbox,
  updateOfflineOpError,
} from './offlineStore.js';

const DEMO_STORAGE_KEY = 'motolog_demo_db_v1';
const SETTINGS_CACHE_KEY = 'motolog_settings_cache_v1';

// Signed URL メモリキャッシュ（path -> { url, expiresAt }）＋ localStorage 永続化
const signedUrlCache = new Map();
const feedbackAttachmentUrlCache = new Map();
let signedUrlCacheUserId = null;
let signedUrlCacheHydrated = false;

function getSignedUrlCacheKey() {
  return String(APP_CONFIG.SIGNED_URL_CACHE_KEY || 'motolog_signed_url_cache_v1');
}

function getSignedUrlExpiresInSec() {
  const sec = Number(APP_CONFIG.SIGNED_URL_EXPIRES_IN_SECONDS);
  return Number.isFinite(sec) && sec >= 60 ? Math.floor(sec) : 86400;
}

function getSignedUrlRefreshBufferMs() {
  const sec = Number(APP_CONFIG.SIGNED_URL_REFRESH_BUFFER_SECONDS);
  const safeSec = Number.isFinite(sec) && sec >= 0 ? sec : 1800;
  return safeSec * 1000;
}

function getSignedUrlCacheMaxEntries() {
  const n = Number(APP_CONFIG.SIGNED_URL_CACHE_MAX_ENTRIES);
  return Number.isFinite(n) && n >= 50 ? Math.floor(n) : 600;
}

function purgeExpiredSignedUrlEntries(now = Date.now()) {
  let removed = false;
  for (const [k, v] of signedUrlCache.entries()) {
    if (!v || typeof v.url !== 'string' || !Number.isFinite(v.expiresAt) || v.expiresAt <= now) {
      signedUrlCache.delete(k);
      removed = true;
    }
  }
  return removed;
}

function trimSignedUrlCacheToLimit(maxEntries) {
  if (signedUrlCache.size <= maxEntries) return;
  const sorted = Array.from(signedUrlCache.entries()).sort(
    (a, b) => (a[1]?.expiresAt || 0) - (b[1]?.expiresAt || 0)
  );
  const removeCount = signedUrlCache.size - maxEntries;
  for (let i = 0; i < removeCount; i += 1) {
    signedUrlCache.delete(sorted[i][0]);
  }
}

function persistSignedUrlCache() {
  if (!signedUrlCacheUserId) return;
  purgeExpiredSignedUrlEntries();
  trimSignedUrlCacheToLimit(getSignedUrlCacheMaxEntries());
  const key = getSignedUrlCacheKey();
  const buildPayload = () => {
    const entries = {};
    for (const [p, v] of signedUrlCache.entries()) {
      entries[p] = { url: v.url, expiresAt: v.expiresAt };
    }
    return JSON.stringify({ userId: signedUrlCacheUserId, entries });
  };
  try {
    localStorage.setItem(key, buildPayload());
  } catch {
    // QuotaExceededError 等では古いエントリを半分間引いて 1 回だけ再試行、失敗時はメモリキャッシュのみで継続
    try {
      trimSignedUrlCacheToLimit(Math.max(30, Math.floor(signedUrlCache.size / 2)));
      localStorage.setItem(key, buildPayload());
    } catch {
      // ignore storage write errors
    }
  }
}

function hydrateSignedUrlCacheForUser(userId) {
  const targetUid = userId ? String(userId) : null;
  if (!targetUid) {
    signedUrlCache.clear();
    signedUrlCacheUserId = null;
    signedUrlCacheHydrated = false;
    return;
  }
  if (signedUrlCacheHydrated && signedUrlCacheUserId === targetUid) {
    return;
  }
  signedUrlCache.clear();
  signedUrlCacheUserId = targetUid;
  signedUrlCacheHydrated = true;

  const key = getSignedUrlCacheKey();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || String(parsed.userId || '') !== targetUid) {
      // 別ユーザーのキャッシュが残っていた場合は混入防止のため破棄
      localStorage.removeItem(key);
      return;
    }
    const entries = parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
    const now = Date.now();
    let hadInvalidOrExpired = false;
    for (const [p, v] of Object.entries(entries)) {
      if (
        p &&
        v &&
        typeof v.url === 'string' &&
        v.url.length > 0 &&
        Number.isFinite(Number(v.expiresAt)) &&
        Number(v.expiresAt) > now
      ) {
        signedUrlCache.set(p, { url: v.url, expiresAt: Number(v.expiresAt) });
      } else {
        hadInvalidOrExpired = true;
      }
    }
    if (hadInvalidOrExpired) {
      persistSignedUrlCache();
    }
  } catch {
    // JSON 破損時は安全に破棄してメモリキャッシュのみで継続
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

const KEY_IMAGE_CACHE_NAME = 'motolog-key-images-v1';
const KEY_IMAGE_ROUTE_MARKER = '/__motolog_img_cache__/';

function clearKeyImageCacheStorage() {
  try {
    if (typeof caches !== 'undefined' && typeof caches.delete === 'function') {
      caches.delete(KEY_IMAGE_CACHE_NAME).catch(() => {});
    }
  } catch {
    // ignore
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_KEY_IMAGE_CACHE' });
    }
  } catch {
    // ignore
  }
}

function evictKeyImageCachePaths(paths = []) {
  const cleanPaths = (paths || []).map((p) => String(p || '').trim()).filter(Boolean);
  if (cleanPaths.length === 0) return;
  try {
    if (typeof caches !== 'undefined' && typeof caches.open === 'function' && typeof window !== 'undefined') {
      const origin = window.location.origin;
      caches
        .open(KEY_IMAGE_CACHE_NAME)
        .then((cache) =>
          Promise.all(
            cleanPaths.map((p) =>
              cache
                .delete(new Request(`${origin}${KEY_IMAGE_ROUTE_MARKER}${encodeURIComponent(p)}`, { method: 'GET' }))
                .catch(() => {})
            )
          )
        )
        .catch(() => {});
    }
  } catch {
    // ignore
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: 'EVICT_KEY_IMAGE_PATHS',
        paths: cleanPaths,
      });
    }
  } catch {
    // ignore
  }
}

export function clearSignedUrlCache() {
  signedUrlCache.clear();
  feedbackAttachmentUrlCache.clear();
  signedUrlCacheUserId = null;
  signedUrlCacheHydrated = false;
  try {
    localStorage.removeItem(getSignedUrlCacheKey());
  } catch {
    // ignore
  }
  clearKeyImageCacheStorage();
}

export function invalidateSignedUrlCache(paths = []) {
  const expanded = expandPathsWithThumbnails(paths);
  if (expanded.length === 0) return;
  let changed = false;
  for (const p of expanded) {
    if (signedUrlCache.delete(p)) {
      changed = true;
    }
  }
  // 既に localStorage にのみ残っている場合も同期するため、ユーザー確定済みなら永続側も掃除
  if (changed && signedUrlCacheUserId) {
    persistSignedUrlCache();
  }
  // 端末の主要画像キャッシュ（motolog-key-images-v1）からも該当パス（メイン＋サムネイル）を削除
  evictKeyImageCachePaths(expanded);
}

export function findCachedPathBySignedUrl(targetUrl) {
  const needle = String(targetUrl || '').trim();
  if (!needle) return '';
  for (const [p, v] of signedUrlCache.entries()) {
    if (v?.url === needle) return p;
  }
  return '';
}

// デモモード用サムネイル対応マップ（mainDataUrl -> thumbDataUrl）
const demoThumbnailDataUrlMap = new Map();

/**
 * 新規サムネイル分離形式（*_v2.jpg）のメインパスからサムネイルパス（*_v2_thumb.jpg）を導出する。
 * 既存写真（_v2.jpg 以外）・DataURL・外部URL に対しては必ず null を返し、404 リクエストを発生させない。
 */
export function deriveThumbnailPath(mainPath) {
  const s = String(mainPath || '').trim();
  if (!s || s.startsWith('data:') || s.startsWith('http://') || s.startsWith('https://')) {
    return null;
  }
  if (!/_v2\.jpg$/i.test(s)) return null;
  return s.replace(/_v2\.jpg$/i, '_v2_thumb.jpg');
}

export function expandPathsWithThumbnails(paths = []) {
  const set = new Set();
  for (const raw of paths || []) {
    const p = String(raw || '').trim();
    if (!p || p.startsWith('data:') || /^https?:\/\//i.test(p)) continue;
    set.add(p);
    const thumb = deriveThumbnailPath(p);
    if (thumb) set.add(thumb);
  }
  return Array.from(set);
}

export function getDemoThumbnailDataUrl(mainDataUrl) {
  const key = String(mainDataUrl || '');
  if (!key) return '';
  return demoThumbnailDataUrlMap.get(key) || '';
}

function registerDemoThumbnailDataUrl(mainDataUrl, thumbDataUrl) {
  if (!mainDataUrl || !thumbDataUrl) return;
  demoThumbnailDataUrlMap.set(mainDataUrl, thumbDataUrl);
}

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function normalizeSettingsObject(raw = {}, fallback = null) {
  const fbRates = fallback?.exchange_rates || APP_CONFIG.DEFAULT_EXCHANGE_RATES_TO_JPY;
  const rawRates = raw?.exchange_rates
    ? { ...fbRates, ...raw.exchange_rates }
    : { ...fbRates };
  const ntdCandidate =
    raw?.exchange_rates?.NTD ??
    raw?.ntd_to_jpy_rate ??
    fallback?.exchange_rates?.NTD ??
    fallback?.ntd_to_jpy_rate ??
    APP_CONFIG.DEFAULT_NTD_TO_JPY_RATE;
  const exchange_rates = normalizeExchangeRates(rawRates, ntdCandidate);
  const home_currencies = normalizeHomeCurrencies(
    raw?.home_currencies,
    fallback?.home_currencies || APP_CONFIG.DEFAULT_HOME_CURRENCIES || ['JPY']
  );
  const summary_currency = normalizeCurrencyCode(
    raw?.summary_currency ?? fallback?.summary_currency,
    home_currencies[0] || 'JPY'
  );
  const normalizeGroupOrder = (val, fb) => {
    if (val === 'car_first' || val === 'bike_first') return val;
    if (fb === 'car_first' || fb === 'bike_first') return fb;
    return 'bike_first';
  };
  return {
    ntd_to_jpy_rate: exchange_rates.NTD,
    exchange_rates,
    home_currencies,
    rate_updated_at: raw?.rate_updated_at ?? fallback?.rate_updated_at ?? null,
    rate_source: (raw?.rate_source || fallback?.rate_source) === 'api' ? 'api' : 'manual',
    summary_currency,
    owned_vehicle_group_order: normalizeGroupOrder(
      raw?.owned_vehicle_group_order,
      fallback?.owned_vehicle_group_order
    ),
    rental_vehicle_group_order: normalizeGroupOrder(
      raw?.rental_vehicle_group_order,
      fallback?.rental_vehicle_group_order
    ),
  };
}

/**
 * オフラインフォールバック用に設定をローカルキャッシュへ保存・読込
 */
export function loadCachedSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_CACHE_KEY);
    if (raw) {
      return normalizeSettingsObject(JSON.parse(raw));
    }
  } catch {
    // ignore
  }
  return normalizeSettingsObject({});
}

export function saveCachedSettings(settings) {
  try {
    const normalized = normalizeSettingsObject(settings);
    localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore
  }
}

/**
 * ローカルデモ用の初期サンプルデータ（台湾 NTD 車両 + 日本 JPY 車両）
 */
function createInitialDemoData() {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const bikeTwId = 'demo-bike-sym-drgbt';
  const bikeJpId = 'demo-bike-honda-cb400';
  const carJpId = 'demo-car-honda-fit';
  const rentalBikeId = 'demo-rental-mt07';

  const toFutureDate = (offsetDays) => {
    const d = new Date(now + offsetDays * day);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  return {
    settings: {
      user_id: 'demo-user',
      ntd_to_jpy_rate: APP_CONFIG.DEFAULT_NTD_TO_JPY_RATE,
      exchange_rates: { ...(APP_CONFIG.DEFAULT_EXCHANGE_RATES_TO_JPY || {}) },
      home_currencies: ['JPY'],
      rate_updated_at: new Date(now - 2 * day).toISOString(),
      rate_source: 'manual',
      summary_currency: 'JPY',
      owned_vehicle_group_order: 'bike_first',
      rental_vehicle_group_order: 'bike_first',
    },
    bikes: [
      {
        id: bikeTwId,
        user_id: 'demo-user',
        name: 'SYM DRGBT 158',
        manufacturer: 'SYM',
        model_year_code: '2023年式 / R-Edition',
        theme_color: 'orange',
        vehicle_type: 'bike',
        ownership_type: 'owned',
        license_plate: 'NMB-1580',
        show_license_plate: true,
        owned_start_date: '2024-06-15',
        rental_info: {},
        showcase_profile: {
          specs: {
            engine_type: '単気筒',
            drivetrain: 'CVT / AT',
            max_power_ps: 15.6,
            max_power_rpm: 8000,
            max_torque_nm: 15.0,
            max_torque_rpm: 6000,
            weight_kg: 135,
            features: ['ABS', 'トラコン', 'フルLED', '倒立フォーク'],
          },
          delivery_date: '2024-06-15',
          custom_parts: [
            { id: 'demo-part-1', category: 'electric', name: '前後ドラレコ（GPS付き）', installed_date: '2024-07-02', memo: '夜間もナンバーくっきり' },
            { id: 'demo-part-2', category: 'exterior', name: 'スマホマウント（振動ダンパー付）', installed_date: '2024-06-20', memo: 'ナビ視認性アップ' },
            { id: 'demo-part-3', category: 'chassis', name: 'Michelin City Grip 2 前後', installed_date: '2025-01-12', memo: '雨天グリップ安心感抜群' },
          ],
          showcase_photo_ids: [],
          notes: '街乗りの軽快さと峠での安定したコーナリングを両立する相棒。水冷158ccのトルク感が心地よい。',
        },
        displacement_cc: 158,
        initial_odometer: 10900,
        currency: 'NTD',
        memo: '台北通勤・ツーリング用',
        photo_url: '',
        photo_pos_x: 50,
        photo_pos_y: 50,
        photo_scale: 1,
        oil_change_interval_km: 1000,
        default_fuel_type: '95無鉛',
        cooling_type: 'liquid',
        bike_category: 'scooter',
        front_tire_pressure: '29 psi',
        rear_tire_pressure: '32 psi',
        oil_capacity: '0.8L',
        tires_info: {
          front: { brand: 'Michelin City Grip 2', size: '120/70-13', installed_odo: 12000, interval_km: 10000 },
          rear: { brand: 'Michelin City Grip 2', size: '130/70-13', installed_odo: 12000, interval_km: 8000 },
        },
        custom_trackers: [
          { id: 'demo-trk-tw-1', name: 'ギアオイル交換', last_odo: 12250, interval_km: 2000 },
          { id: 'demo-trk-tw-2', name: 'Vベルト・ウェイトローラー交換', last_odo: 12000, interval_km: 15000 },
          { id: 'demo-trk-tw-3', name: 'ブレーキフルード交換', last_odo: 11500, interval_km: 15000 },
          { id: 'demo-trk-tw-4', name: 'エアフィルター点検・交換', last_odo: 11500, interval_km: 5000 },
        ],
        deadlines: [
          {
            id: 'demo-dl-tw-1',
            name: '強制險（強制汽車責任保險）',
            start_date: toFutureDate(-347),
            due_date: toFutureDate(18),
            company: '富邦產險',
            memo: 'オンライン更新で割引あり',
          },
          {
            id: 'demo-dl-tw-2',
            name: '排氣檢驗（排ガス点検）',
            start_date: '',
            due_date: toFutureDate(145),
            company: '',
            memo: '毎年誕生月前後1ヶ月以内',
          },
        ],
        created_at: new Date(now - 60 * day).toISOString(),
      },
      {
        id: bikeJpId,
        user_id: 'demo-user',
        name: 'Honda CB400SF',
        manufacturer: 'Honda',
        model_year_code: '2019年式 / 2BL-NC42',
        theme_color: 'honda_red',
        vehicle_type: 'bike',
        ownership_type: 'owned',
        license_plate: '品川 せ 40-00',
        show_license_plate: true,
        rental_info: {},
        displacement_cc: 399,
        initial_odometer: 24500,
        currency: 'JPY',
        memo: '帰国時ツーリング用',
        photo_url: '',
        photo_pos_x: 50,
        photo_pos_y: 50,
        photo_scale: 1,
        oil_change_interval_km: 3000,
        default_fuel_type: 'レギュラー',
        cooling_type: 'liquid',
        bike_category: 'sport_naked',
        front_tire_pressure: '250 kPa',
        rear_tire_pressure: '290 kPa',
        oil_capacity: '2.9L（F時3.1L）',
        tires_info: {
          front: { brand: 'Bridgestone S22', size: '120/60ZR17', installed_odo: 24500, interval_km: 10000 },
          rear: { brand: 'Bridgestone S22', size: '160/60ZR17', installed_odo: 24500, interval_km: null },
        },
        custom_trackers: [
          { id: 'demo-trk-jp-1', name: 'チェーン清掃・注油・調整', last_odo: 24910, interval_km: 1000 },
        ],
        deadlines: [
          {
            id: 'demo-dl-jp-1',
            name: '車検',
            start_date: '',
            due_date: toFutureDate(210),
            company: 'Honda Dream',
            memo: '次回24ヶ月点検と同時実施予定',
          },
          {
            id: 'demo-dl-jp-2',
            name: '任意保険',
            start_date: toFutureDate(-275),
            due_date: toFutureDate(90),
            company: 'チューリッヒ',
            memo: 'ロードサービス無料100km付帯',
          },
        ],
        created_at: new Date(now - 55 * day).toISOString(),
      },
      {
        id: carJpId,
        user_id: 'demo-user',
        name: 'Fit e:HEV',
        manufacturer: 'Honda',
        model_year_code: '2022年式 / 6AA-GR3',
        theme_color: 'pearl_white',
        vehicle_type: 'car',
        ownership_type: 'owned',
        license_plate: '横浜 530 あ 12-34',
        show_license_plate: true,
        rental_info: {},
        displacement_cc: 1496,
        initial_odometer: 18000,
        currency: 'JPY',
        memo: '普段使い・買い出し＆長距離ドライブ用',
        photo_url: '',
        photo_pos_x: 50,
        photo_pos_y: 50,
        photo_scale: 1,
        oil_change_interval_km: 5000,
        default_fuel_type: 'レギュラー',
        cooling_type: '',
        bike_category: 'car_hybrid_ev',
        front_tire_pressure: '230 kPa',
        rear_tire_pressure: '220 kPa',
        oil_capacity: '3.4L',
        oil_viscosity: '0W-20',
        oil_filter_code: 'HONDA 15400-RTA-003',
        wiper_size: '運650mm / 助380mm',
        tires_info: {
          all: { brand: 'Yokohama BluEarth-GT', size: '185/60R15', installed_odo: 18000, interval_km: 30000 },
          note: '',
        },
        custom_trackers: [
          { id: 'demo-trk-car-1', name: 'エアコンフィルター交換', last_odo: 18000, interval_km: 15000 },
        ],
        deadlines: [
          {
            id: 'demo-dl-car-1',
            name: '車検',
            start_date: '',
            due_date: toFutureDate(300),
            company: 'Honda Cars',
            memo: '',
          },
        ],
        created_at: new Date(now - 50 * day).toISOString(),
      },
      {
        id: rentalBikeId,
        user_id: 'demo-user',
        name: 'MT-07（伊豆ツーリング）',
        manufacturer: 'Yamaha',
        model_year_code: '2024年式 / RM33J',
        theme_color: 'yamaha_blue',
        vehicle_type: 'bike',
        ownership_type: 'rental',
        license_plate: '伊豆 わ 77-07',
        show_license_plate: true,
        rental_info: {
          start_date: toFutureDate(-14),
          end_date: toFutureDate(-12),
          shop_name: 'レンタル819 お台場店',
          base_fee: 18500,
          start_odo: 6200,
          return_odo: 6635,
          memo: '西伊豆スカイライン〜修善寺の2泊3日ツーリング！軽くてトルク最高',
        },
        displacement_cc: 688,
        initial_odometer: 6200,
        currency: 'JPY',
        memo: '',
        photo_url: '',
        photo_pos_x: 50,
        photo_pos_y: 50,
        photo_scale: 1,
        oil_change_interval_km: 3000,
        default_fuel_type: 'レギュラー',
        cooling_type: 'liquid',
        bike_category: 'sport_naked',
        front_tire_pressure: '',
        rear_tire_pressure: '',
        oil_capacity: '',
        tires_info: { front: {}, rear: {} },
        custom_trackers: [],
        deadlines: [],
        created_at: new Date(now - 14 * day).toISOString(),
      },
    ],
    fuel_logs: [
      // SYM DRGBT 158 (NTD) - 過去4ヶ月分（月別折りたたみ＆横スクロールグラフ検証用）
      {
        id: 'demo-fuel-tw-0a',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 95 * day).toISOString(),
        odometer: 10900,
        liters: 5.7,
        amount: 175,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '初回満タン（基準点）',
        created_at: new Date(now - 95 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-0b',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 82 * day).toISOString(),
        odometer: 11112,
        liters: 5.5,
        amount: 170,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '淡水海沿いツーリング',
        created_at: new Date(now - 82 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-0c',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 69 * day).toISOString(),
        odometer: 11330,
        liters: 5.4,
        amount: 166,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '九份ドライブ',
        created_at: new Date(now - 69 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-0d',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 56 * day).toISOString(),
        odometer: 11548,
        liters: 5.6,
        amount: 173,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '市街地通勤メイン',
        created_at: new Date(now - 56 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-0e',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 46 * day).toISOString(),
        odometer: 11780,
        liters: 5.55,
        amount: 172,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '郊外巡航で燃費アップ',
        created_at: new Date(now - 46 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-1',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 38 * day).toISOString(),
        odometer: 12000,
        liters: 5.8,
        amount: 180,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '中油セルフ',
        created_at: new Date(now - 38 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-2',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 29 * day).toISOString(),
        odometer: 12218,
        liters: 5.6,
        amount: 174,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '中油セルフ',
        created_at: new Date(now - 29 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-3',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 20 * day).toISOString(),
        odometer: 12445,
        liters: 5.4,
        amount: 168,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '陽明山ツーリング後',
        created_at: new Date(now - 20 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-4',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 11 * day).toISOString(),
        odometer: 12650,
        liters: 5.5,
        amount: 171,
        is_full_tank: true,
        fuel_type: '95無鉛',
        memo: '市街地メイン',
        created_at: new Date(now - 11 * day).toISOString(),
      },
      {
        id: 'demo-fuel-tw-5',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 3 * day).toISOString(),
        odometer: 12884,
        liters: 5.65,
        amount: 176,
        is_full_tank: true,
        fuel_type: '98無鉛',
        memo: '北宜公路ツーリング 燃費良好',
        created_at: new Date(now - 3 * day).toISOString(),
      },
      // Honda CB400SF (JPY)
      {
        id: 'demo-fuel-jp-1',
        user_id: 'demo-user',
        bike_id: bikeJpId,
        recorded_at: new Date(now - 35 * day).toISOString(),
        odometer: 24500,
        liters: 12.0,
        amount: 2100,
        is_full_tank: true,
        fuel_type: 'レギュラー',
        memo: '初回満タン',
        created_at: new Date(now - 35 * day).toISOString(),
      },
      {
        id: 'demo-fuel-jp-2',
        user_id: 'demo-user',
        bike_id: bikeJpId,
        recorded_at: new Date(now - 22 * day).toISOString(),
        odometer: 24785,
        liters: 12.6,
        amount: 2218,
        is_full_tank: true,
        fuel_type: 'レギュラー',
        memo: '箱根ターンパイク',
        created_at: new Date(now - 22 * day).toISOString(),
      },
      {
        id: 'demo-fuel-jp-3',
        user_id: 'demo-user',
        bike_id: bikeJpId,
        recorded_at: new Date(now - 9 * day).toISOString(),
        odometer: 25102,
        liters: 13.1,
        amount: 2306,
        is_full_tank: true,
        fuel_type: 'レギュラー',
        memo: '高速巡航メイン',
        created_at: new Date(now - 9 * day).toISOString(),
      },
    ],
    maintenance_logs: [
      {
        id: 'demo-maint-tw-0',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 68 * day).toISOString(),
        category: 'tire',
        odometer: 11330,
        details: '前後タイヤを Michelin City Grip 2 に交換',
        amount: 4200,
        synced_trackers: { engine_oil: false, front_tire: true, rear_tire: true, car_tire: false, tracker_ids: [] },
        photo_paths: [],
        created_at: new Date(now - 68 * day).toISOString(),
      },
      {
        id: 'demo-maint-tw-1',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 25 * day).toISOString(),
        category: 'oil',
        odometer: 12250,
        details: 'エンジンオイル交換（10W-40 全合成油 0.8L）＋ギアオイル同時交換',
        amount: 550,
        synced_trackers: { engine_oil: true, front_tire: false, rear_tire: false, car_tire: false, tracker_ids: ['demo-trk-tw-1'] },
        photo_paths: [],
        created_at: new Date(now - 25 * day).toISOString(),
      },
      {
        id: 'demo-maint-tw-2',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 8 * day).toISOString(),
        category: 'brake',
        odometer: 12700,
        details: 'フロントブレーキパッド交換・キャリパー清掃',
        amount: 1200,
        synced_trackers: {},
        photo_paths: [],
        created_at: new Date(now - 8 * day).toISOString(),
      },
      {
        id: 'demo-maint-tw-3',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 4 * day).toISOString(),
        category: 'custom',
        odometer: 12820,
        details: 'スマホホルダー・マウント取付（振動吸収ダンパー付き・工賃込）',
        amount: 1850,
        synced_trackers: {},
        photo_paths: [],
        created_at: new Date(now - 4 * day).toISOString(),
      },
      {
        id: 'demo-maint-tw-4',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        recorded_at: new Date(now - 2 * day).toISOString(),
        category: 'wash_condition',
        odometer: 12884,
        details: '洗車・コーティング施工、カウル小傷チェック問題なし',
        amount: 300,
        synced_trackers: {},
        photo_paths: [],
        created_at: new Date(now - 2 * day).toISOString(),
      },
      {
        id: 'demo-maint-jp-1',
        user_id: 'demo-user',
        bike_id: bikeJpId,
        recorded_at: new Date(now - 30 * day).toISOString(),
        category: 'oil',
        odometer: 24520,
        details: 'Honda G2 10W-40 オイル＆フィルター交換（3.0L）',
        amount: 6800,
        synced_trackers: { engine_oil: true, front_tire: false, rear_tire: false, car_tire: false, tracker_ids: [] },
        photo_paths: [],
        created_at: new Date(now - 30 * day).toISOString(),
      },
      {
        id: 'demo-maint-jp-2',
        user_id: 'demo-user',
        bike_id: bikeJpId,
        recorded_at: new Date(now - 14 * day).toISOString(),
        category: 'chain_drive',
        odometer: 24910,
        details: 'ドライブチェーン洗浄・注油・たるみ調整（30mm）',
        amount: 1500,
        oil_filter_changed: false,
        photo_paths: [],
        created_at: new Date(now - 14 * day).toISOString(),
      },
      {
        id: 'demo-maint-car-1',
        user_id: 'demo-user',
        bike_id: carJpId,
        recorded_at: new Date(now - 20 * day).toISOString(),
        category: 'oil',
        odometer: 18200,
        details: '0W-20 エンジンオイルのみ交換',
        amount: 4800,
        oil_filter_changed: false,
        synced_trackers: { engine_oil: true, front_tire: false, rear_tire: false, car_tire: false, tracker_ids: [] },
        photo_paths: [],
        created_at: new Date(now - 20 * day).toISOString(),
      },
    ],
    trip_logs: [
      {
        id: 'demo-trip-tw-1',
        user_id: 'demo-user',
        bike_id: bikeTwId,
        title: '北宜公路〜宜蘭 週末ロングツーリング',
        start_date: toFutureDate(-11),
        end_date: toFutureDate(-3),
        start_odo: 12620,
        end_odo: 12910,
        route_url: 'https://maps.google.com/?q=北宜公路+宜蘭',
        toll_cost: 0,
        parking_cost: 120,
        memo: '坪林でお茶休憩してから宜蘭の海沿いを快走！98無鉛を入れたら吹け上がりも燃費も好調でした。',
        spots: [
          {
            id: 'demo-spot-tw-1',
            place_name: '坪林茶業博物館 休憩スポット',
            memo: '朝霧が晴れてワインディング最高。冷たい包種茶で一息。',
            photo_path: '',
          },
          {
            id: 'demo-spot-tw-2',
            place_name: '頭城 外澳ビーチ沿いカフェ',
            memo: '亀山島を眺めながらランチ。バイク駐車スペースも広くて安心。',
            photo_path: '',
          },
        ],
        created_at: new Date(now - 3 * day).toISOString(),
      },
      {
        id: 'demo-trip-jp-1',
        user_id: 'demo-user',
        bike_id: bikeJpId,
        title: '箱根ターンパイク＆芦ノ湖 日帰りツーリング',
        start_date: toFutureDate(-22),
        end_date: toFutureDate(-22),
        start_odo: 24520,
        end_odo: 24795,
        route_url: 'https://maps.google.com/?q=箱根ターンパイク+大観山',
        toll_cost: 2450,
        parking_cost: 500,
        memo: '快晴で富士山がくっきり！西湘バイパス〜ターンパイクの定番ルート。',
        spots: [
          {
            id: 'demo-spot-jp-1',
            place_name: 'アネスト岩田 スカイラウンジ（大観山）',
            memo: '朝のコーヒーと富士山ビューが最高。CB400SF の VTEC サウンドが響いた！',
            photo_path: '',
          },
        ],
        created_at: new Date(now - 22 * day).toISOString(),
      },
    ],
  };
}

function readDemoDb() {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  const seeded = createInitialDemoData();
  writeDemoDb(seeded);
  return seeded;
}

function writeDemoDb(db) {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    console.warn('[MotoLog] localStorage quota exceeded in demo mode:', err);
    throw new Error('ローカル保存容量の上限に達しました。古い写真付き記録を削除するか、Supabase モードをご利用ください。');
  }
}

function normalizeTiresInfo(raw) {
  const cleanSide = (side) => {
    const brand = String(side?.brand || '').trim();
    const size = String(side?.size || '').trim();
    const installed_odo =
      side?.installed_odo !== '' && side?.installed_odo != null && Number.isFinite(Number(side.installed_odo))
        ? Number(side.installed_odo)
        : null;
    const interval_km =
      side?.interval_km !== '' && side?.interval_km != null && Number(side.interval_km) > 0
        ? Math.round(Number(side.interval_km))
        : null;
    return { brand, size, installed_odo, interval_km };
  };
  return {
    front: cleanSide(raw?.front),
    rear: cleanSide(raw?.rear),
    all: cleanSide(raw?.all),
    note: String(raw?.note || '').trim(),
  };
}

function normalizeCustomTrackers(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => ({
      id: String(item?.id || generateId()),
      name: String(item?.name || '').trim(),
      last_odo: Number.isFinite(Number(item?.last_odo)) ? Number(item.last_odo) : 0,
      interval_km: Math.max(100, Math.round(Number(item?.interval_km) || 1000)),
    }))
    .filter((item) => item.name.length > 0);
}

function normalizeDeadlines(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      const startRaw = String(item?.start_date || '').trim();
      return {
        id: String(item?.id || generateId()),
        name: String(item?.name || '').trim(),
        due_date: String(item?.due_date || '').trim(),
        start_date: /^\d{4}-\d{2}-\d{2}$/.test(startRaw) ? startRaw : '',
        company: String(item?.company || '').trim(),
        memo: String(item?.memo || '').trim(),
      };
    })
    .filter((item) => item.name.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(item.due_date));
}

function normalizeSyncedTrackers(raw) {
  let src = raw;
  if (typeof src === 'string') {
    try {
      src = JSON.parse(src);
    } catch {
      src = {};
    }
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) src = {};
  const ids = Array.isArray(src.tracker_ids)
    ? [...new Set(src.tracker_ids.map((v) => String(v || '').trim()).filter(Boolean))]
    : [];
  return {
    engine_oil: Boolean(src.engine_oil),
    front_tire: Boolean(src.front_tire),
    rear_tire: Boolean(src.rear_tire),
    car_tire: Boolean(src.car_tire),
    tracker_ids: ids,
  };
}

const VALID_TRIP_EXPENSE_TYPES = new Set([
  'toll',
  'parking',
  'ferry',
  'lodging',
  'food',
  'sightseeing',
  'other',
]);

function normalizeTripSpots(list) {
  let src = list;
  if (typeof src === 'string') {
    try {
      src = JSON.parse(src);
    } catch {
      src = [];
    }
  }
  if (!Array.isArray(src)) return [];
  const result = [];
  const seenLinkedFuelIds = new Set();
  const costOverrideByType = new Map();
  let distanceMeta = null;
  let coverMeta = null;
  let splitConfig = null;
  let routeMeta = null;
  for (const item of src) {
    if (!item || typeof item !== 'object') continue;
    if (item.entry_type === 'route_meta') {
      routeMeta = normalizeTripRouteData(item);
    } else if (item.entry_type === 'split_config') {
      const seenIds = new Set();
      const members = [];
      if (Array.isArray(item.members)) {
        for (const m of item.members) {
          if (!m || typeof m !== 'object') continue;
          const mid = String(m.id || '').trim();
          const mname = String(m.name || '').trim();
          if (!mid || !mname || seenIds.has(mid)) continue;
          seenIds.add(mid);
          members.push({
            id: mid,
            name: mname.slice(0, 24),
            ...(m.is_self ? { is_self: true } : {}),
          });
        }
      }
      const cleanIds = (arr) =>
        Array.isArray(arr)
          ? [...new Set(arr.map((v) => String(v || '').trim()).filter(Boolean))]
          : [];
      splitConfig = {
        id: String(item.id || 'trip-split-config'),
        entry_type: 'split_config',
        members,
        include_fuel: item.include_fuel !== false,
        fuel_paid_by: String(item.fuel_paid_by || members[0]?.id || 'me').trim(),
        fuel_split_between: cleanIds(item.fuel_split_between),
        include_rental: item.include_rental !== false,
        rental_paid_by: String(item.rental_paid_by || members[0]?.id || 'me').trim(),
        rental_split_between: cleanIds(item.rental_split_between),
        settled_keys: cleanIds(item.settled_keys),
      };
    } else if (item.entry_type === 'cover_meta') {
      const photoPath = String(item.photo_path || '').trim();
      if (photoPath) {
        coverMeta = {
          id: String(item.id || 'trip-cover-meta'),
          entry_type: 'cover_meta',
          photo_path: photoPath,
          pos_x: Math.max(0, Math.min(100, Math.round(Number(item.pos_x ?? 50)))),
          pos_y: Math.max(0, Math.min(100, Math.round(Number(item.pos_y ?? 50)))),
          scale: Math.max(1, Math.min(2.5, Number(item.scale ?? 1) || 1)),
        };
      }
    } else if (item.entry_type === 'distance_meta') {
      const distRaw = item.distance_km;
      if (distRaw !== '' && distRaw != null && Number.isFinite(Number(distRaw))) {
        distanceMeta = {
          id: String(item.id || 'trip-distance-meta'),
          entry_type: 'distance_meta',
          distance_km: Math.max(0, Number(distRaw)),
        };
      }
    } else if (item.entry_type === 'cost_override') {
      const cType =
        item.cost_type === 'fuel' ||
        item.cost_type === 'parking' ||
        item.cost_type === 'toll' ||
        item.cost_type === 'rental'
          ? item.cost_type
          : '';
      if (cType && item.amount !== '' && item.amount != null && Number.isFinite(Number(item.amount))) {
        costOverrideByType.set(cType, {
          id: String(item.id || `cost-override-${cType}`),
          entry_type: 'cost_override',
          cost_type: cType,
          amount: Math.max(0, Number(item.amount)),
        });
      }
    } else if (item.entry_type === 'expense') {
      const amount = Math.max(0, Number(item.amount) || 0);
      const rawType = String(item.expense_type || '').trim();
      const expense_type = VALID_TRIP_EXPENSE_TYPES.has(rawType) ? rawType : 'toll';
      const dateRaw = String(item.date || '').trim();
      const entry = {
        id: String(item.id || generateId()),
        entry_type: 'expense',
        expense_type,
        date: /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : '',
        label: String(item.label || '').trim(),
        amount,
      };
      const currencyRaw = String(item.currency || '').trim().toUpperCase();
      const paidBy = String(item.paid_by || '').trim();
      const splitBetween = Array.isArray(item.split_between)
        ? [...new Set(item.split_between.map((v) => String(v || '').trim()).filter(Boolean))]
        : [];
      if (currencyRaw) entry.currency = currencyRaw;
      if (paidBy) entry.paid_by = paidBy;
      if (splitBetween.length > 0) entry.split_between = splitBetween;
      const authorId = String(item.author_id || '').trim();
      const authorName = String(item.author_name || '').trim();
      const createdAt = String(item.created_at || '').trim();
      if (authorId) entry.author_id = authorId;
      if (authorName) entry.author_name = authorName;
      if (createdAt) entry.created_at = createdAt;
      result.push(entry);
    } else if (item.entry_type === 'linked_fuel') {
      const fid = String(item.fuel_log_id || '').trim();
      if (fid && !seenLinkedFuelIds.has(fid)) {
        seenLinkedFuelIds.add(fid);
        result.push({
          id: String(item.id || `link-fuel-${fid}`),
          entry_type: 'linked_fuel',
          fuel_log_id: fid,
        });
      }
    } else if (item.entry_type === 'trip_fuel') {
      const dateRaw = String(item.recorded_at || '').trim();
      const odoRaw = item.odometer;
      const odo =
        odoRaw !== '' && odoRaw != null && Number.isFinite(Number(odoRaw))
          ? Math.max(0, Number(odoRaw))
          : null;
      const entry = {
        id: String(item.id || generateId()),
        entry_type: 'trip_fuel',
        recorded_at: /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : dateRaw.slice(0, 10),
        odometer: odo,
        liters: Math.max(0, Number(item.liters) || 0),
        amount: Math.max(0, Number(item.amount) || 0),
        is_full_tank: item.is_full_tank !== false,
        fuel_type: String(item.fuel_type || '').trim(),
        memo: String(item.memo || '').trim(),
      };
      const authorId = String(item.author_id || '').trim();
      const authorName = String(item.author_name || '').trim();
      if (authorId) entry.author_id = authorId;
      if (authorName) entry.author_name = authorName;
      result.push(entry);
    } else {
      const place_name = String(item.place_name || '').trim();
      const memo = String(item.memo || '').trim();
      const photo_paths = [];
      const seenPaths = new Set();
      if (Array.isArray(item.photo_paths)) {
        for (const p of item.photo_paths) {
          const clean = String(p || '').trim();
          if (clean && !seenPaths.has(clean)) {
            seenPaths.add(clean);
            photo_paths.push(clean);
          }
        }
      }
      const singlePath = String(item.photo_path || '').trim();
      if (singlePath && !seenPaths.has(singlePath)) {
        photo_paths.unshift(singlePath);
      }
      const photo_path = photo_paths[0] || '';
      if (place_name.length > 0 || memo.length > 0 || photo_paths.length > 0) {
        const entry = {
          id: String(item.id || generateId()),
          place_name,
          memo,
          photo_path,
          ...(photo_paths.length > 0 ? { photo_paths } : {}),
        };
        const authorId = String(item.author_id || '').trim();
        const authorName = String(item.author_name || '').trim();
        const createdAt = String(item.created_at || '').trim();
        if (authorId) entry.author_id = authorId;
        if (authorName) entry.author_name = authorName;
        if (createdAt) entry.created_at = createdAt;
        result.push(entry);
      }
    }
  }
  for (const ov of costOverrideByType.values()) {
    result.push(ov);
  }
  if (distanceMeta) {
    result.push(distanceMeta);
  }
  if (coverMeta) {
    result.push(coverMeta);
  }
  if (splitConfig) {
    result.push(splitConfig);
  }
  if (routeMeta) {
    result.push(routeMeta);
  }
  return result;
}

function isMissingTripRouteColumnsError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /(waypoints|route_geojson|route_profile|avoid_highways|route_distance_km|route_duration_min|map_style)/i.test(msg) &&
    (code === '42703' || code === 'PGRST204' || /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function buildTripPayload(input) {
  const cleanDate = (v) => {
    const s = String(v || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const cleanNum = (v) =>
    v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : null;
  const startDate = cleanDate(input.start_date) || new Date().toISOString().slice(0, 10);
  const rawEnd = cleanDate(input.end_date) || startDate;
  const endDate = rawEnd < startDate ? startDate : rawEnd;

  return {
    bike_id: String(input.bike_id || ''),
    title: String(input.title || '').trim(),
    start_date: startDate,
    end_date: endDate,
    start_odo: cleanNum(input.start_odo),
    end_odo: cleanNum(input.end_odo),
    route_url: String(input.route_url || '').trim(),
    toll_cost: Math.max(0, Number(input.toll_cost) || 0),
    parking_cost: Math.max(0, Number(input.parking_cost) || 0),
    memo: String(input.memo || '').trim(),
    spots: normalizeTripSpots(input.spots),
  };
}

function normalizeRentalInfo(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cleanDate = (v) => {
    const s = String(v || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const cleanNum = (v) =>
    v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : null;
  const cleanSession = (item, fallbackId) => {
    const s = item && typeof item === 'object' ? item : {};
    return {
      id: String(s.id || fallbackId).trim() || fallbackId,
      start_date: cleanDate(s.start_date),
      end_date: cleanDate(s.end_date),
      shop_name: String(s.shop_name || '').trim(),
      base_fee: cleanNum(s.base_fee),
      start_odo: cleanNum(s.start_odo),
      return_odo: cleanNum(s.return_odo),
      distance_mode: s.distance_mode === 'manual' ? 'manual' : 'odo',
      manual_distance: cleanNum(s.manual_distance),
      memo: String(s.memo || '').trim(),
    };
  };

  let out;
  if (Array.isArray(src.sessions)) {
    const normalizedSessions = src.sessions
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => cleanSession(item, `rs-${idx + 1}`))
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const aStart = a.item.start_date || '';
        const bStart = b.item.start_date || '';
        if (aStart !== bStart) {
          if (!aStart) return 1;
          if (!bStart) return -1;
          return bStart.localeCompare(aStart);
        }
        const aEnd = a.item.end_date || '';
        const bEnd = b.item.end_date || '';
        if (aEnd !== bEnd) {
          if (!aEnd) return 1;
          if (!bEnd) return -1;
          return bEnd.localeCompare(aEnd);
        }
        return a.idx - b.idx;
      })
      .map((entry) => entry.item);

    const latest = normalizedSessions[0] || cleanSession({}, 'rs-empty');
    out = {
      start_date: latest.start_date,
      end_date: latest.end_date,
      shop_name: latest.shop_name,
      base_fee: latest.base_fee,
      start_odo: latest.start_odo,
      return_odo: latest.return_odo,
      distance_mode: latest.distance_mode,
      manual_distance: latest.manual_distance,
      memo: latest.memo,
      sessions: normalizedSessions,
    };
  } else {
    out = {
      start_date: cleanDate(src.start_date),
      end_date: cleanDate(src.end_date),
      shop_name: String(src.shop_name || '').trim(),
      base_fee: cleanNum(src.base_fee),
      start_odo: cleanNum(src.start_odo),
      return_odo: cleanNum(src.return_odo),
      distance_mode: src.distance_mode === 'manual' ? 'manual' : 'odo',
      manual_distance: cleanNum(src.manual_distance),
      memo: String(src.memo || '').trim(),
    };
  }
  // SQL未実行環境向けフォールバック値があれば保持
  const fallbackOwnedStart = cleanDate(src.owned_start_date);
  const fallbackOwnedEnd = cleanDate(src.owned_end_date);
  if (fallbackOwnedStart) out.owned_start_date = fallbackOwnedStart;
  if (fallbackOwnedEnd) out.owned_end_date = fallbackOwnedEnd;
  if (src.__theme_v2 && typeof src.__theme_v2 === 'object') {
    out.__theme_v2 = {
      theme_preset: src.__theme_v2.theme_preset ?? null,
      theme_primary: normalizeThemeHex(src.__theme_v2.theme_primary, '#1e293b'),
      theme_accent: normalizeThemeHex(src.__theme_v2.theme_accent, '#3b82f6'),
      theme_finish: normalizeThemeFinish(src.__theme_v2.theme_finish, 'gloss'),
    };
  }
  if (src.__showcase && typeof src.__showcase === 'object') {
    out.__showcase = normalizeShowcaseProfile(src.__showcase);
  }
  if (src.__wishlist === true) {
    out.__wishlist = true;
  }
  return out;
}

function hydrateBikeOwnershipDates(bike) {
  if (!bike || typeof bike !== 'object') return bike;
  const cleanDate = (v) => {
    const s = String(v || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const r = bike.rental_info && typeof bike.rental_info === 'object' ? bike.rental_info : {};
  const fallbackTheme = r.__theme_v2 && typeof r.__theme_v2 === 'object' ? r.__theme_v2 : null;
  const hasNativeThemeCols =
    bike.theme_preset !== undefined ||
    (bike.theme_primary &&
      !(
        bike.theme_preset == null &&
        bike.theme_color &&
        bike.theme_color !== 'custom' &&
        normalizeThemeHex(bike.theme_primary, '') === '#1e293b' &&
        normalizeThemeHex(bike.theme_accent, '') === '#3b82f6' &&
        normalizeThemeFinish(bike.theme_finish, 'gloss') === 'gloss'
      ));
  const hydratedTheme =
    !hasNativeThemeCols && fallbackTheme
      ? {
          theme_preset: fallbackTheme.theme_preset ?? null,
          theme_primary: normalizeThemeHex(fallbackTheme.theme_primary, '#1e293b'),
          theme_accent: normalizeThemeHex(fallbackTheme.theme_accent, '#3b82f6'),
          theme_finish: normalizeThemeFinish(fallbackTheme.theme_finish, 'gloss'),
        }
      : {};
  const nativeShowcase =
    bike.showcase_profile && typeof bike.showcase_profile === 'object'
      ? bike.showcase_profile
      : null;
  const fallbackShowcase =
    r.__showcase && typeof r.__showcase === 'object' ? r.__showcase : null;
  const mergedShowcase = normalizeShowcaseProfile(
    nativeShowcase && Object.keys(nativeShowcase).length > 0
      ? nativeShowcase
      : fallbackShowcase || {}
  );
  const effectiveOwnershipType =
    bike.ownership_type === 'rental'
      ? 'rental'
      : bike.ownership_type === 'wishlist' || r.__wishlist === true
        ? 'wishlist'
        : 'owned';
  const hydratedOwnedStart = cleanDate(bike.owned_start_date) || cleanDate(r.owned_start_date) || mergedShowcase.delivery_date;
  if (!mergedShowcase.delivery_date && hydratedOwnedStart && effectiveOwnershipType === 'owned') {
    mergedShowcase.delivery_date = hydratedOwnedStart;
  }

  return {
    ...bike,
    ...hydratedTheme,
    ownership_type: effectiveOwnershipType,
    showcase_profile: mergedShowcase,
    owned_start_date: hydratedOwnedStart,
    owned_end_date: cleanDate(bike.owned_end_date) || cleanDate(r.owned_end_date),
  };
}

function isMissingShowcaseColumnError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /showcase_profile/i.test(msg) &&
    (code === '42703' || code === 'PGRST204' || /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingThemeColumnsError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /theme_preset|theme_primary|theme_accent|theme_finish/i.test(msg) &&
    (code === '42703' || code === 'PGRST204' || /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingOwnedDateColumnError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /owned_start_date|owned_end_date/i.test(msg) &&
    (code === '42703' || code === 'PGRST204' || /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingSortOrderColumnError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /sort_order/i.test(msg) &&
    (code === '42703' || code === 'PGRST204' || /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingSharingTableError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /bike_members|bike_invites|create_bike_invite|join_bike_by_invite_code/i.test(msg) &&
    (code === '42P01' ||
      code === '42883' ||
      code === 'PGRST202' ||
      code === 'PGRST205' ||
      /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingProfilesTableError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /profiles/i.test(msg) &&
    (code === '42P01' ||
      code === '42883' ||
      code === 'PGRST202' ||
      code === 'PGRST205' ||
      /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingTripSharingTableError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /trip_members|trip_invites|create_trip_invite|join_trip_by_invite_code/i.test(msg) &&
    (code === '42P01' ||
      code === '42883' ||
      code === 'PGRST202' ||
      code === 'PGRST205' ||
      /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingTripDirectInviteError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /invite_user_to_trip|respond_trip_invitation|trip_members.*status|column .*status/i.test(msg) &&
    (code === '42P01' ||
      code === '42703' ||
      code === '42883' ||
      code === 'PGRST202' ||
      code === 'PGRST204' ||
      code === 'PGRST205' ||
      /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function isMissingAvatarCropColumnError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    /avatar_pos_x|avatar_pos_y|avatar_scale/i.test(msg) &&
    (code === '42703' ||
      code === 'PGRST204' ||
      /does not exist|schema cache|Could not find/i.test(msg))
  );
}

function generateInviteCode6() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

const ALLOWED_VEHICLE_CATEGORIES = new Set([
  'scooter',
  'sport_naked',
  'tourer_adv',
  'cruiser',
  'offroad_motard',
  'cub_business',
  'mini_other',
  'car_kei',
  'car_sedan_hatch',
  'car_suv',
  'car_minivan',
  'car_sport',
  'car_hybrid_ev',
  'car_commercial',
]);

function isWishlistOwnershipConstraintError(error) {
  const msg = String(error?.message || error?.details || '');
  const code = String(error?.code || '');
  return (
    code === '23514' ||
    /ownership_type/i.test(msg)
  ) && /check constraint|ownership_type/i.test(msg);
}

function buildBikePayload(input, extra = {}) {
  const vehicleType = input.vehicle_type === 'car' ? 'car' : 'bike';
  const ownershipType =
    input.ownership_type === 'rental'
      ? 'rental'
      : input.ownership_type === 'wishlist'
        ? 'wishlist'
        : 'owned';
  const cleanDate = (v) => {
    const s = String(v || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const ownedStartDate = ownershipType === 'owned' ? cleanDate(input.owned_start_date) : '';
  const ownedEndDate = ownershipType === 'owned' ? cleanDate(input.owned_end_date) : '';
  const normalizedRental = normalizeRentalInfo(input.rental_info);
  delete normalizedRental.owned_start_date;
  delete normalizedRental.owned_end_date;
  delete normalizedRental.__theme_v2;
  delete normalizedRental.__wishlist;

  const resolvedTheme = resolveBikeTheme(input);
  const themePreset = resolvedTheme.isCustom ? null : resolvedTheme.preset;
  const themePrimary = normalizeThemeHex(resolvedTheme.primary, '#1e293b');
  const themeAccent = normalizeThemeHex(resolvedTheme.accent, '#3b82f6');
  const themeFinish = normalizeThemeFinish(resolvedTheme.finish, 'gloss');
  const legacyThemeColor = themePreset || (input.theme_color === 'custom' ? 'custom' : getThemeColorMeta(resolvedTheme).id);

  return {
    name: input.name.trim(),
    manufacturer: (input.manufacturer || '').trim(),
    model_year_code: (input.model_year_code || '').trim(),
    theme_color: legacyThemeColor,
    theme_preset: themePreset,
    theme_primary: themePrimary,
    theme_accent: themeAccent,
    theme_finish: themeFinish,
    vehicle_type: vehicleType,
    ownership_type: ownershipType,
    license_plate: (input.license_plate || '').trim(),
    show_license_plate: input.show_license_plate !== false,
    owned_start_date: ownedStartDate,
    owned_end_date: ownedEndDate,
    rental_info: normalizedRental,
    displacement_cc:
      input.displacement_cc !== '' && input.displacement_cc != null
        ? Number(input.displacement_cc)
        : null,
    initial_odometer: Number(input.initial_odometer) || 0,
    currency: normalizeCurrencyCode(input.currency, 'JPY'),
    memo: (input.memo || '').trim(),
    photo_pos_x: Math.max(0, Math.min(100, Math.round(Number(input.photo_pos_x ?? 50)))),
    photo_pos_y: Math.max(0, Math.min(100, Math.round(Number(input.photo_pos_y ?? 50)))),
    photo_scale: Math.max(1, Math.min(2.5, Number(input.photo_scale ?? 1) || 1)),
    oil_change_interval_km: Math.max(
      100,
      Math.round(
        Number(input.oil_change_interval_km) ||
          (vehicleType === 'car' ? 5000 : APP_CONFIG.OIL_CHANGE_INTERVAL_KM || 3000)
      )
    ),
    default_fuel_type: (input.default_fuel_type || '').trim(),
    cooling_type:
      vehicleType === 'bike' && ['liquid', 'air'].includes(input.cooling_type)
        ? input.cooling_type
        : '',
    bike_category: ALLOWED_VEHICLE_CATEGORIES.has(input.bike_category)
      ? input.bike_category
      : '',
    front_tire_pressure: (input.front_tire_pressure || '').trim(),
    rear_tire_pressure: (input.rear_tire_pressure || '').trim(),
    oil_capacity: (input.oil_capacity || '').trim(),
    oil_viscosity: (input.oil_viscosity || '').trim(),
    oil_filter_code: (input.oil_filter_code || '').trim(),
    wiper_size: (input.wiper_size || '').trim(),
    tires_info: normalizeTiresInfo(input.tires_info),
    ...(input.sort_order !== undefined && Number.isFinite(Number(input.sort_order))
      ? { sort_order: Math.round(Number(input.sort_order)) }
      : {}),
    ...extra,
  };
}

/**
 * データリポジトリ（Supabase モード / ローカルデモモードを同一インターフェースで提供）
 */
export class MotoRepository {
  constructor() {
    this.mode = 'demo'; // 'supabase' | 'demo'
    this.user = null;
    this.realtimeChannel = null;
    this.demoBroadcast = null;
    this.onQueueChange = null;
    this._isFlushingQueue = false;
  }

  configure({ mode, user, onQueueChange, onUserChanged }) {
    const prevUid = this.user?.id ? String(this.user.id) : null;
    this.mode = mode;
    this.user = user || null;
    const nextUid = this.isSupabase() ? String(this.user.id) : null;
    if (typeof onUserChanged === 'function') {
      this.onUserChanged = onUserChanged;
    }
    if (prevUid && prevUid !== nextUid) {
      clearSignedUrlCache();
      try {
        this.onUserChanged?.({ prevUid, nextUid });
      } catch {
        // ignore
      }
    }
    if (nextUid) {
      hydrateSignedUrlCacheForUser(nextUid);
    }
    if (typeof onQueueChange === 'function') {
      this.onQueueChange = onQueueChange;
    }
  }

  isSupabase() {
    return this.mode === 'supabase' && Boolean(this.user?.id);
  }

  isOnline() {
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  }

  async getPendingOpCount() {
    if (!this.isSupabase()) return 0;
    return countOfflineOps(this.user.id);
  }

  async _notifyQueueChanged() {
    if (!this.isSupabase()) return 0;
    const count = await countOfflineOps(this.user.id);
    this.onQueueChange?.(count);
    return count;
  }

  async _queueOfflineOp(type, { entityId = '', payload = null, options = null } = {}) {
    if (!this.isSupabase()) return null;
    const saved = await enqueueOfflineOp(this.user.id, { type, entityId, payload, options });
    await this._notifyQueueChanged();
    return saved;
  }

  async loadLocalSnapshot() {
    if (!this.isSupabase()) return null;
    const snap = await loadOfflineSnapshot(this.user.id);
    if (!snap) return null;
    const cachedSettings = loadCachedSettings();
    return {
      settings: snap.settings
        ? { ...snap.settings, ...normalizeSettingsObject(snap.settings, cachedSettings) }
        : { user_id: this.user.id, ...cachedSettings },
      bikes: (snap.bikes || []).map(hydrateBikeOwnershipDates),
      fuelLogs: snap.fuelLogs || [],
      maintenanceLogs: snap.maintenanceLogs || [],
      tripLogs: snap.tripLogs || [],
      bikeMembers: snap.bikeMembers || [],
      profiles: snap.profiles || [],
      tripMembers: snap.tripMembers || [],
      tripTableMissing: Boolean(snap.tripTableMissing),
      sharingTableMissing: Boolean(snap.sharingTableMissing),
      profilesTableMissing: Boolean(snap.profilesTableMissing),
      tripSharingTableMissing: Boolean(snap.tripSharingTableMissing),
      updatedAt: snap.updatedAt || null,
    };
  }

  async persistLocalSnapshot(snapshot) {
    if (!this.isSupabase() || !snapshot) return false;
    return saveOfflineSnapshot(this.user.id, snapshot);
  }

  async _getOnlineClientOrNull() {
    if (!this.isOnline()) return null;
    const client = await getSupabaseClient();
    return client || null;
  }

  /**
   * INSERT/UPSERT + RETURNING(*) が RLS の STABLE 関数スナップショット問題 (42501) で弾かれる場合、
   * RETURNING なしで INSERT をコミットしてから別クエリで SELECT する安全フォールバック
   */
  async _insertRowSafe(client, table, row, { fromQueue = false } = {}) {
    const primaryQuery = fromQueue
      ? client.from(table).upsert(row, { onConflict: 'id' }).select().single()
      : client.from(table).insert(row).select().single();
    const res = await primaryQuery;
    if (!res.error) return res;

    const isRlsViolation =
      String(res.error?.code || '') === '42501' ||
      /row-level security policy/i.test(String(res.error?.message || ''));
    if (!isRlsViolation) return res;

    const bareWrite = fromQueue
      ? await client.from(table).upsert(row, { onConflict: 'id' })
      : await client.from(table).insert(row);
    if (bareWrite.error) return bareWrite;

    if (row?.id) {
      const fetched = await client.from(table).select('*').eq('id', row.id).maybeSingle();
      if (!fetched.error && fetched.data) {
        return { data: fetched.data, error: null };
      }
    }
    const nowIso = new Date().toISOString();
    return {
      data: { ...row, created_at: row.created_at || nowIso, updated_at: nowIso },
      error: null,
    };
  }

  async loadAllData() {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      const normalizedSettings = normalizeSettingsObject(db.settings || loadCachedSettings());
      return {
        settings: normalizedSettings,
        bikes: (db.bikes || []).map(hydrateBikeOwnershipDates),
        fuelLogs: db.fuel_logs || [],
        maintenanceLogs: db.maintenance_logs || [],
        tripLogs: db.trip_logs || [],
        bikeMembers: db.bike_members || [],
        profiles: db.profiles || [],
        tripMembers: db.trip_members || [],
        tripTableMissing: false,
        sharingTableMissing: false,
        profilesTableMissing: false,
        tripSharingTableMissing: false,
      };
    }

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      throw new Error('オフラインのため Supabase へ接続できません');
    }
    const userId = this.user.id;

    const [
      settingsRes,
      bikesResInitial,
      fuelRes,
      maintRes,
      tripRes,
      membersRes,
      profilesRes,
      tripMembersRes,
    ] = await Promise.all([
      client.from('user_settings').select('*').eq('user_id', userId).maybeSingle(),
      client
        .from('bikes')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      client.from('fuel_logs').select('*').order('recorded_at', { ascending: false }),
      client.from('maintenance_logs').select('*').order('recorded_at', { ascending: false }),
      client.from('trip_logs').select('*').order('start_date', { ascending: false }),
      client.from('bike_members').select('*').order('created_at', { ascending: true }),
      client.from('profiles').select('*'),
      client.from('trip_members').select('*').order('created_at', { ascending: true }),
    ]);

    let bikesRes = bikesResInitial;
    if (bikesRes.error && isMissingSortOrderColumnError(bikesRes.error)) {
      bikesRes = await client.from('bikes').select('*').order('created_at', { ascending: true });
    }

    if (bikesRes.error) throw bikesRes.error;
    if (fuelRes.error) throw fuelRes.error;
    if (maintRes.error) throw maintRes.error;
    if (settingsRes.error) throw settingsRes.error;

    // trip_logs テーブル作成 SQL 未実行時でも既存画面を止めない安全なフォールバック
    let tripLogs = [];
    let tripTableMissing = false;
    if (tripRes.error) {
      const msg = String(tripRes.error.message || '');
      if (tripRes.error.code === '42P01' || /trip_logs|schema cache|does not exist/i.test(msg)) {
        tripTableMissing = true;
      } else {
        throw tripRes.error;
      }
    } else {
      tripLogs = tripRes.data || [];
    }

    // bike_members テーブル作成 SQL 未実行時でも既存画面を止めない安全なフォールバック
    let bikeMembers = [];
    let sharingTableMissing = false;
    if (membersRes.error) {
      if (isMissingSharingTableError(membersRes.error)) {
        sharingTableMissing = true;
      } else {
        throw membersRes.error;
      }
    } else {
      bikeMembers = membersRes.data || [];
    }

    // profiles テーブル作成 SQL 未実行時の安全フォールバック
    let profiles = [];
    let profilesTableMissing = false;
    if (profilesRes.error) {
      if (isMissingProfilesTableError(profilesRes.error)) {
        profilesTableMissing = true;
      } else {
        throw profilesRes.error;
      }
    } else {
      profiles = profilesRes.data || [];
    }

    // trip_members テーブル作成 SQL 未実行時の安全フォールバック
    let tripMembers = [];
    let tripSharingTableMissing = false;
    if (tripMembersRes.error) {
      if (isMissingTripSharingTableError(tripMembersRes.error)) {
        tripSharingTableMissing = true;
      } else {
        throw tripMembersRes.error;
      }
    } else {
      tripMembers = tripMembersRes.data || [];
    }

    const cached = loadCachedSettings();
    const settings = settingsRes.data
      ? {
          ...settingsRes.data,
          ...normalizeSettingsObject(settingsRes.data, cached),
        }
      : {
          user_id: userId,
          ...cached,
        };
    saveCachedSettings(settings);

    return {
      settings,
      bikes: (bikesRes.data || []).map(hydrateBikeOwnershipDates),
      fuelLogs: fuelRes.data || [],
      maintenanceLogs: maintRes.data || [],
      tripLogs,
      bikeMembers,
      profiles,
      tripMembers,
      tripTableMissing,
      sharingTableMissing,
      profilesTableMissing,
      tripSharingTableMissing,
    };
  }

  async saveSettings(partial, { fromQueue = false } = {}) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      const base = normalizeSettingsObject(db.settings || {});
      const mergedRates = partial?.exchange_rates
        ? { ...base.exchange_rates, ...partial.exchange_rates }
        : partial?.ntd_to_jpy_rate != null
          ? { ...base.exchange_rates, NTD: Number(partial.ntd_to_jpy_rate) }
          : base.exchange_rates;
      const merged = normalizeSettingsObject(
        {
          ...base,
          ...partial,
          exchange_rates: mergedRates,
        },
        base
      );
      db.settings = { ...(db.settings || {}), ...merged, user_id: 'demo-user' };
      writeDemoDb(db);
      this._notifyDemoBroadcast('settings');
      return db.settings;
    }

    const cached = loadCachedSettings();
    const mergedRates = partial?.exchange_rates
      ? { ...cached.exchange_rates, ...partial.exchange_rates }
      : partial?.ntd_to_jpy_rate != null
        ? { ...cached.exchange_rates, NTD: Number(partial.ntd_to_jpy_rate) }
        : cached.exchange_rates;

    const merged = normalizeSettingsObject(
      {
        ...cached,
        ...partial,
        exchange_rates: mergedRates,
      },
      cached
    );
    saveCachedSettings(merged);

    const payload = {
      user_id: this.user.id,
      ntd_to_jpy_rate: Number(merged.exchange_rates.NTD),
      exchange_rates: merged.exchange_rates,
      home_currencies: merged.home_currencies,
      rate_updated_at: merged.rate_updated_at || new Date().toISOString(),
      rate_source: merged.rate_source || 'manual',
      summary_currency: merged.summary_currency,
      owned_vehicle_group_order: merged.owned_vehicle_group_order,
      rental_vehicle_group_order: merged.rental_vehicle_group_order,
    };

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('saveSettings', { payload: partial });
      }
      return { ...payload, ...merged, _offlineQueued: true };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let data = null;
    let error = null;
    try {
      const res = await client
        .from('user_settings')
        .upsert(payload, { onConflict: 'user_id' })
        .select()
        .single();
      data = res.data;
      error = res.error;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) {
        return queueFallback();
      }
      throw err;
    }

    if (error && !fromQueue && isLikelyNetworkError(error)) {
      return queueFallback();
    }

    // 追加カラムSQL未実行環境でもエラーで落とさない安全フォールバック
    if (error) {
      const msg = String(error?.message || error?.details || '');
      const code = String(error?.code || '');
      const isGroupOrderMissing =
        /owned_vehicle_group_order|rental_vehicle_group_order/i.test(msg) &&
        (code === '42703' || code === 'PGRST204');
      if (isGroupOrderMissing) {
        const {
          owned_vehicle_group_order: _o,
          rental_vehicle_group_order: _r,
          ...withoutGroupOrder
        } = payload;
        const retryGroup = await client
          .from('user_settings')
          .upsert(withoutGroupOrder, { onConflict: 'user_id' })
          .select()
          .single();
        if (!retryGroup.error) {
          const combined = { ...retryGroup.data, ...merged };
          saveCachedSettings(combined);
          return combined;
        }
        error = retryGroup.error;
      }

      const isSchemaMismatch =
        /exchange_rates|home_currencies|summary_currency|owned_vehicle_group_order|rental_vehicle_group_order/i.test(msg) ||
        code === '42703' ||
        code === 'PGRST204' ||
        code === '23514';
      if (isSchemaMismatch) {
        const legacyPayload = {
          user_id: this.user.id,
          ntd_to_jpy_rate: Number(merged.exchange_rates.NTD),
          rate_updated_at: merged.rate_updated_at || new Date().toISOString(),
          rate_source: merged.rate_source || 'manual',
          summary_currency: merged.summary_currency === 'NTD' ? 'NTD' : 'JPY',
        };
        const retry = await client
          .from('user_settings')
          .upsert(legacyPayload, { onConflict: 'user_id' })
          .select()
          .single();
        if (retry.error) throw retry.error;
        const combined = { ...retry.data, ...merged };
        saveCachedSettings(combined);
        return combined;
      }
      throw error;
    }

    const result = { ...data, ...normalizeSettingsObject(data, merged) };
    saveCachedSettings(result);
    return result;
  }

  // --- Bikes ---
  async createBike(input, photoOptions = {}, { fromQueue = false, forcedId = null } = {}) {
    const bikeId = forcedId || input?.id || generateId();

    if (!this.isSupabase()) {
      const uploadedPhotoUrl = photoOptions.newCompressedPhoto
        ? await this._uploadBikeCoverPhoto(bikeId, photoOptions.newCompressedPhoto)
        : '';
      const payload = {
        id: bikeId,
        ...buildBikePayload(input, {
          photo_url: uploadedPhotoUrl,
          custom_trackers: normalizeCustomTrackers(input.custom_trackers || []),
          deadlines: normalizeDeadlines(input.deadlines || []),
        }),
      };
      const db = readDemoDb();
      const record = hydrateBikeOwnershipDates({
        user_id: 'demo-user',
        ...payload,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      db.bikes.push(record);
      writeDemoDb(db);
      this._notifyDemoBroadcast('bikes');
      return record;
    }

    const queueFallback = async () => {
      const nowIso = new Date().toISOString();
      const localPhotoUrl = photoOptions.newCompressedPhoto?.dataUrl || '';
      const localPayload = {
        id: bikeId,
        ...buildBikePayload(input, {
          photo_url: localPhotoUrl,
          custom_trackers: normalizeCustomTrackers(input.custom_trackers || []),
          deadlines: normalizeDeadlines(input.deadlines || []),
        }),
      };
      if (!fromQueue) {
        await this._queueOfflineOp('createBike', {
          entityId: bikeId,
          payload: { ...input, id: bikeId },
          options: {
            newCompressedPhoto: serializePhotoForOutbox(photoOptions.newCompressedPhoto),
          },
        });
      }
      return hydrateBikeOwnershipDates({
        ...localPayload,
        user_id: this.user.id,
        created_at: nowIso,
        updated_at: nowIso,
        _offlineQueued: true,
      });
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let uploadedPhotoUrl = '';
    try {
      uploadedPhotoUrl = photoOptions.newCompressedPhoto
        ? await this._uploadBikeCoverPhoto(bikeId, photoOptions.newCompressedPhoto)
        : '';
      const payload = {
        id: bikeId,
        ...buildBikePayload(input, {
          photo_url: uploadedPhotoUrl,
          custom_trackers: normalizeCustomTrackers(input.custom_trackers || []),
          deadlines: normalizeDeadlines(input.deadlines || []),
        }),
      };

      const writeQuery = (obj) =>
        this._insertRowSafe(client, 'bikes', { ...obj, user_id: this.user.id }, { fromQueue });

      let { data, error } = await writeQuery(payload);

      if (
        error &&
        (isMissingOwnedDateColumnError(error) ||
          isMissingSortOrderColumnError(error) ||
          isMissingThemeColumnsError(error) ||
          isWishlistOwnershipConstraintError(error))
      ) {
        const rest = { ...payload };
        if (isWishlistOwnershipConstraintError(error) && rest.ownership_type === 'wishlist') {
          rest.ownership_type = 'owned';
          rest.rental_info = { ...(rest.rental_info || {}), __wishlist: true };
        }
        if (isMissingSortOrderColumnError(error)) {
          delete rest.sort_order;
        }
        if (isMissingOwnedDateColumnError(error)) {
          const { owned_start_date, owned_end_date } = rest;
          delete rest.owned_start_date;
          delete rest.owned_end_date;
          const fallbackRental = { ...(rest.rental_info || {}) };
          if (owned_start_date) fallbackRental.owned_start_date = owned_start_date;
          if (owned_end_date) fallbackRental.owned_end_date = owned_end_date;
          rest.rental_info = fallbackRental;
        }
        if (isMissingThemeColumnsError(error)) {
          const { theme_preset, theme_primary, theme_accent, theme_finish } = rest;
          delete rest.theme_preset;
          delete rest.theme_primary;
          delete rest.theme_accent;
          delete rest.theme_finish;
          const fallbackRental = { ...(rest.rental_info || {}) };
          fallbackRental.__theme_v2 = {
            theme_preset: theme_preset ?? null,
            theme_primary,
            theme_accent,
            theme_finish,
          };
          rest.rental_info = fallbackRental;
        }
        const retry = await writeQuery(rest);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) {
          return queueFallback();
        }
        if (uploadedPhotoUrl && !uploadedPhotoUrl.startsWith('data:')) {
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedPhotoUrl]).catch(() => {});
        }
        throw error;
      }
      return hydrateBikeOwnershipDates(data);
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) {
        return queueFallback();
      }
      if (uploadedPhotoUrl && !uploadedPhotoUrl.startsWith('data:')) {
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedPhotoUrl]).catch(() => {});
      }
      throw err;
    }
  }

  async updateBike(id, input, photoOptions = {}, { fromQueue = false } = {}) {
    const {
      newCompressedPhoto = null,
      removeExistingPhoto = false,
      existingPhotoUrl = '',
    } = photoOptions;

    if (!this.isSupabase()) {
      let nextPhotoUrl = existingPhotoUrl || '';
      if (newCompressedPhoto) {
        nextPhotoUrl = await this._uploadBikeCoverPhoto(id, newCompressedPhoto);
      } else if (removeExistingPhoto) {
        nextPhotoUrl = '';
      }
      const payload = buildBikePayload(input, { photo_url: nextPhotoUrl });
      const db = readDemoDb();
      const idx = db.bikes.findIndex((b) => b.id === id);
      if (idx === -1) throw new Error('車両が見つかりません');
      db.bikes[idx] = hydrateBikeOwnershipDates({
        ...db.bikes[idx],
        ...payload,
        updated_at: new Date().toISOString(),
      });
      writeDemoDb(db);
      this._notifyDemoBroadcast('bikes');
      return db.bikes[idx];
    }

    const queueFallback = async () => {
      const localPhotoUrl = newCompressedPhoto
        ? newCompressedPhoto.dataUrl || existingPhotoUrl || ''
        : removeExistingPhoto
          ? ''
          : existingPhotoUrl || '';
      const localPayload = buildBikePayload(input, { photo_url: localPhotoUrl });
      if (!fromQueue) {
        await this._queueOfflineOp('updateBike', {
          entityId: id,
          payload: input,
          options: {
            newCompressedPhoto: serializePhotoForOutbox(newCompressedPhoto),
            removeExistingPhoto: Boolean(removeExistingPhoto),
            existingPhotoUrl: String(existingPhotoUrl || '').startsWith('data:') ? '' : existingPhotoUrl || '',
          },
        });
      }
      return hydrateBikeOwnershipDates({
        id,
        ...localPayload,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      });
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let uploadedPhotoUrl = '';
    let shouldDeleteOldPhoto = false;
    try {
      let nextPhotoUrl = existingPhotoUrl || '';
      if (newCompressedPhoto) {
        uploadedPhotoUrl = await this._uploadBikeCoverPhoto(id, newCompressedPhoto);
        nextPhotoUrl = uploadedPhotoUrl;
        if (existingPhotoUrl) shouldDeleteOldPhoto = true;
      } else if (removeExistingPhoto) {
        nextPhotoUrl = '';
        if (existingPhotoUrl) shouldDeleteOldPhoto = true;
      }

      const payload = buildBikePayload(input, {
        ...(nextPhotoUrl.startsWith('data:') ? {} : { photo_url: nextPhotoUrl }),
      });

      let { data, error } = await client
        .from('bikes')
        .update(payload)
        .eq('id', id)
        .select()
        .single();

      if (
        error &&
        (isMissingOwnedDateColumnError(error) ||
          isMissingSortOrderColumnError(error) ||
          isMissingThemeColumnsError(error) ||
          isWishlistOwnershipConstraintError(error))
      ) {
        const rest = { ...payload };
        if (isWishlistOwnershipConstraintError(error) && rest.ownership_type === 'wishlist') {
          rest.ownership_type = 'owned';
          rest.rental_info = { ...(rest.rental_info || {}), __wishlist: true };
        }
        if (isMissingSortOrderColumnError(error)) {
          delete rest.sort_order;
        }
        if (isMissingOwnedDateColumnError(error)) {
          const { owned_start_date, owned_end_date } = rest;
          delete rest.owned_start_date;
          delete rest.owned_end_date;
          const fallbackRental = { ...(rest.rental_info || {}) };
          if (owned_start_date) fallbackRental.owned_start_date = owned_start_date;
          if (owned_end_date) fallbackRental.owned_end_date = owned_end_date;
          rest.rental_info = fallbackRental;
        }
        if (isMissingThemeColumnsError(error)) {
          const { theme_preset, theme_primary, theme_accent, theme_finish } = rest;
          delete rest.theme_preset;
          delete rest.theme_primary;
          delete rest.theme_accent;
          delete rest.theme_finish;
          const fallbackRental = { ...(rest.rental_info || {}) };
          fallbackRental.__theme_v2 = {
            theme_preset: theme_preset ?? null,
            theme_primary,
            theme_accent,
            theme_finish,
          };
          rest.rental_info = fallbackRental;
        }
        const retry = await client
          .from('bikes')
          .update(rest)
          .eq('id', id)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) {
          return queueFallback();
        }
        if (uploadedPhotoUrl && !uploadedPhotoUrl.startsWith('data:')) {
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedPhotoUrl]).catch(() => {});
        }
        throw error;
      }

      if (shouldDeleteOldPhoto && existingPhotoUrl && !existingPhotoUrl.startsWith('data:') && !existingPhotoUrl.startsWith('http')) {
        const oldPaths = expandPathsWithThumbnails([existingPhotoUrl]);
        invalidateSignedUrlCache(oldPaths);
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(oldPaths).catch(() => {});
      }
      return hydrateBikeOwnershipDates(data);
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) {
        return queueFallback();
      }
      if (uploadedPhotoUrl && !uploadedPhotoUrl.startsWith('data:')) {
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedPhotoUrl]).catch(() => {});
      }
      throw err;
    }
  }

  /**
   * 複数車両の sort_order を一括保存する（並び替えモーダル用）
   * @param {Array<{ id: string, sort_order: number }>} orderEntries
   */
  async saveBikesSortOrder(orderEntries = [], { fromQueue = false } = {}) {
    const cleanEntries = (orderEntries || [])
      .filter((entry) => entry && entry.id)
      .map((entry) => ({
        id: String(entry.id),
        sort_order: Math.max(0, Math.round(Number(entry.sort_order) || 0)),
      }));
    if (cleanEntries.length === 0) return { updated: [], missingColumn: false, offlineQueued: false };

    if (!this.isSupabase()) {
      const db = readDemoDb();
      const orderMap = new Map(cleanEntries.map((e) => [e.id, e.sort_order]));
      const nowIso = new Date().toISOString();
      const updated = [];
      db.bikes = (db.bikes || []).map((b) => {
        if (!orderMap.has(String(b.id))) return b;
        const next = { ...b, sort_order: orderMap.get(String(b.id)), updated_at: nowIso };
        updated.push(next);
        return next;
      });
      writeDemoDb(db);
      this._notifyDemoBroadcast('bikes');
      return { updated, missingColumn: false, offlineQueued: false };
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('saveBikesSortOrder', { payload: cleanEntries });
      }
      return { updated: [], missingColumn: false, offlineQueued: true };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const results = await Promise.all(
        cleanEntries.map((entry) =>
          client
            .from('bikes')
            .update({ sort_order: entry.sort_order })
            .eq('id', entry.id)
            .select()
            .single()
        )
      );

      const firstError = results.find((r) => r.error)?.error;
      if (firstError) {
        if (!fromQueue && isLikelyNetworkError(firstError)) {
          return queueFallback();
        }
        if (isMissingSortOrderColumnError(firstError)) {
          return { updated: [], missingColumn: true, offlineQueued: false };
        }
        throw firstError;
      }

      return {
        updated: results.map((r) => hydrateBikeOwnershipDates(r.data)).filter(Boolean),
        missingColumn: false,
        offlineQueued: false,
      };
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) {
        return queueFallback();
      }
      throw err;
    }
  }

  /**
   * タイヤ・自由トラッカー・期限メモなどの車両ケア項目だけを安全に部分更新する
   */
  async patchBikeCare(id, partial, { fromQueue = false } = {}) {
    const patch = {};
    if ('tires_info' in partial) patch.tires_info = normalizeTiresInfo(partial.tires_info);
    if ('custom_trackers' in partial) patch.custom_trackers = normalizeCustomTrackers(partial.custom_trackers);
    if ('deadlines' in partial) patch.deadlines = normalizeDeadlines(partial.deadlines);
    if ('rental_info' in partial) patch.rental_info = normalizeRentalInfo(partial.rental_info);
    if ('ownership_type' in partial) {
      patch.ownership_type =
        partial.ownership_type === 'rental'
          ? 'rental'
          : partial.ownership_type === 'wishlist'
            ? 'wishlist'
            : 'owned';
    }
    if ('cooling_type' in partial) patch.cooling_type = partial.cooling_type || '';
    if ('bike_category' in partial) patch.bike_category = partial.bike_category || '';
    if ('oil_capacity' in partial) patch.oil_capacity = String(partial.oil_capacity || '').trim();
    if ('oil_viscosity' in partial) patch.oil_viscosity = String(partial.oil_viscosity || '').trim();
    if ('oil_filter_code' in partial) patch.oil_filter_code = String(partial.oil_filter_code || '').trim();
    if ('wiper_size' in partial) patch.wiper_size = String(partial.wiper_size || '').trim();
    if ('displacement_cc' in partial) {
      patch.displacement_cc =
        partial.displacement_cc !== '' && partial.displacement_cc != null && Number.isFinite(Number(partial.displacement_cc))
          ? Number(partial.displacement_cc)
          : null;
    }
    if ('owned_start_date' in partial) {
      const sd = String(partial.owned_start_date || '').trim();
      patch.owned_start_date = /^\d{4}-\d{2}-\d{2}$/.test(sd) ? sd : '';
    }
    if ('showcase_profile' in partial) {
      patch.showcase_profile = normalizeShowcaseProfile(partial.showcase_profile);
    }

    if (!this.isSupabase()) {
      const db = readDemoDb();
      const idx = db.bikes.findIndex((b) => b.id === id);
      if (idx === -1) throw new Error('車両が見つかりません');
      db.bikes[idx] = hydrateBikeOwnershipDates({
        ...db.bikes[idx],
        ...patch,
        updated_at: new Date().toISOString(),
      });
      writeDemoDb(db);
      this._notifyDemoBroadcast('bikes');
      return db.bikes[idx];
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('patchBikeCare', { entityId: id, payload: partial });
      }
      return { id, ...patch, updated_at: new Date().toISOString(), _offlineQueued: true };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    const attemptUpdate = async (writePatch) =>
      client.from('bikes').update(writePatch).eq('id', id).select().single();

    try {
      let { data, error } = await attemptUpdate(patch);
      // showcase_profile / owned_start_date カラム未実行環境でも既存 rental_info JSONB へ安全フォールバック
      if (
        error &&
        (isMissingShowcaseColumnError(error) || isMissingOwnedDateColumnError(error))
      ) {
        const curRes = await client.from('bikes').select('rental_info').eq('id', id).maybeSingle();
        const mergedRental = normalizeRentalInfo(curRes?.data?.rental_info || {});
        const fallbackPatch = { ...patch };
        if ('showcase_profile' in fallbackPatch) {
          mergedRental.__showcase = fallbackPatch.showcase_profile;
          delete fallbackPatch.showcase_profile;
        }
        if (isMissingOwnedDateColumnError(error) && 'owned_start_date' in fallbackPatch) {
          if (fallbackPatch.owned_start_date) mergedRental.owned_start_date = fallbackPatch.owned_start_date;
          else delete mergedRental.owned_start_date;
          delete fallbackPatch.owned_start_date;
        }
        fallbackPatch.rental_info = mergedRental;
        const retryRes = await attemptUpdate(fallbackPatch);
        data = retryRes.data;
        error = retryRes.error;
      }
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) {
          return queueFallback();
        }
        throw error;
      }
      return hydrateBikeOwnershipDates(data);
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) {
        return queueFallback();
      }
      throw err;
    }
  }

  async deleteBike(id, { fromQueue = false } = {}) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.bikes = db.bikes.filter((b) => b.id !== id);
      db.fuel_logs = db.fuel_logs.filter((f) => f.bike_id !== id);
      db.maintenance_logs = db.maintenance_logs.filter((m) => m.bike_id !== id);
      db.trip_logs = (db.trip_logs || []).filter((t) => t.bike_id !== id);
      writeDemoDb(db);
      this._notifyDemoBroadcast('bikes');
      return { _offlineQueued: false };
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('deleteBike', { entityId: id });
      }
      return { _offlineQueued: true };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const [{ data: bikeRow }, { data: logs }, tripRes] = await Promise.all([
        client.from('bikes').select('photo_url').eq('id', id).maybeSingle(),
        client.from('maintenance_logs').select('photo_paths').eq('bike_id', id),
        client.from('trip_logs').select('spots').eq('bike_id', id),
      ]);

      const pathsToDelete = (logs || []).flatMap((l) =>
        Array.isArray(l.photo_paths) ? l.photo_paths : []
      );
      if (!tripRes.error && Array.isArray(tripRes.data)) {
        for (const t of tripRes.data) {
          for (const s of normalizeTripSpots(t.spots)) {
            if (s.photo_path && !s.photo_path.startsWith('data:') && !s.photo_path.startsWith('http')) {
              pathsToDelete.push(s.photo_path);
            }
          }
        }
      }
      if (bikeRow?.photo_url && !bikeRow.photo_url.startsWith('data:') && !bikeRow.photo_url.startsWith('http')) {
        pathsToDelete.push(bikeRow.photo_url);
      }
      if (pathsToDelete.length > 0) {
        const expanded = expandPathsWithThumbnails(pathsToDelete);
        invalidateSignedUrlCache(expanded);
        await client.storage
          .from(APP_CONFIG.STORAGE_BUCKET)
          .remove(expanded)
          .catch(() => {});
      }

      const { error } = await client.from('bikes').delete().eq('id', id);
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) {
          return queueFallback();
        }
        throw error;
      }
      return { _offlineQueued: false };
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) {
        return queueFallback();
      }
      throw err;
    }
  }

  async _uploadJpegWithOptionalThumb(client, basePathWithoutExt, compressedPhoto, cacheControl) {
    const cc = String(cacheControl || APP_CONFIG.IMAGE_STORAGE_CACHE_CONTROL_IMMUTABLE || '31536000');
    const thumbBlob = compressedPhoto?.thumbnail?.blob || null;

    if (thumbBlob) {
      const mainPath = `${basePathWithoutExt}_v2.jpg`;
      const thumbPath = `${basePathWithoutExt}_v2_thumb.jpg`;

      const { error: mainErr } = await client.storage
        .from(APP_CONFIG.STORAGE_BUCKET)
        .upload(mainPath, compressedPhoto.blob, {
          contentType: 'image/jpeg',
          cacheControl: cc,
          upsert: false,
        });
      if (mainErr) throw mainErr;

      const { error: thumbErr } = await client.storage
        .from(APP_CONFIG.STORAGE_BUCKET)
        .upload(thumbPath, thumbBlob, {
          contentType: 'image/jpeg',
          cacheControl: cc,
          upsert: false,
        });
      if (thumbErr) {
        // サムネイル保存失敗時は _v2.jpg を残さず、従来パスへフォールバックして 404 不整合を防ぐ
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([mainPath]).catch(() => {});
        const fallbackPath = `${basePathWithoutExt}.jpg`;
        const { error: fbErr } = await client.storage
          .from(APP_CONFIG.STORAGE_BUCKET)
          .upload(fallbackPath, compressedPhoto.blob, {
            contentType: 'image/jpeg',
            cacheControl: cc,
            upsert: false,
          });
        if (fbErr) throw fbErr;
        return fallbackPath;
      }
      return mainPath;
    }

    const legacyPath = `${basePathWithoutExt}.jpg`;
    const { error } = await client.storage
      .from(APP_CONFIG.STORAGE_BUCKET)
      .upload(legacyPath, compressedPhoto.blob, {
        contentType: 'image/jpeg',
        cacheControl: cc,
        upsert: false,
      });
    if (error) throw error;
    return legacyPath;
  }

  async _uploadBikeCoverPhoto(bikeId, compressedPhoto) {
    if (!compressedPhoto) return '';
    if (!this.isSupabase()) {
      if (compressedPhoto.thumbnail?.dataUrl) {
        registerDemoThumbnailDataUrl(compressedPhoto.dataUrl, compressedPhoto.thumbnail.dataUrl);
      }
      return compressedPhoto.dataUrl;
    }
    const client = await getSupabaseClient();
    const base = `${this.user.id}/${bikeId}/cover/${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    try {
      return await this._uploadJpegWithOptionalThumb(
        client,
        base,
        compressedPhoto,
        APP_CONFIG.IMAGE_STORAGE_CACHE_CONTROL_IMMUTABLE
      );
    } catch (error) {
      throw new Error(`愛車写真のアップロードに失敗しました: ${error.message}`);
    }
  }

  // --- Fuel Logs ---
  async createFuelLog(input, { fromQueue = false, forcedId = null } = {}) {
    const logId = forcedId || input?.id || generateId();
    const normalizedOdo =
      input.odometer !== '' && input.odometer != null && Number.isFinite(Number(input.odometer))
        ? Number(input.odometer)
        : null;
    const payload = {
      id: logId,
      bike_id: input.bike_id,
      recorded_at: dateInputToIso(input.recorded_at),
      odometer: normalizedOdo,
      liters: Number(input.liters),
      amount: Number(input.amount) || 0,
      is_full_tank: Boolean(input.is_full_tank),
      fuel_type: (input.fuel_type || '').trim(),
      memo: (input.memo || '').trim(),
    };

    if (!this.isSupabase()) {
      const db = readDemoDb();
      const record = {
        user_id: 'demo-user',
        ...payload,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.fuel_logs.push(record);
      writeDemoDb(db);
      this._notifyDemoBroadcast('fuel_logs');
      return record;
    }

    const queueFallback = async () => {
      const nowIso = new Date().toISOString();
      if (!fromQueue) {
        await this._queueOfflineOp('createFuelLog', {
          entityId: logId,
          payload: { ...input, id: logId },
        });
      }
      return {
        ...payload,
        user_id: this.user.id,
        created_at: nowIso,
        updated_at: nowIso,
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const query = fromQueue
        ? client.from('fuel_logs').upsert({ ...payload, user_id: this.user.id }, { onConflict: 'id' }).select().single()
        : client.from('fuel_logs').insert({ ...payload, user_id: this.user.id }).select().single();
      const { data, error } = await query;
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        if (
          normalizedOdo === null &&
          (String(error.code || '') === '23502' || /odometer.*not-null/i.test(String(error.message || '')))
        ) {
          throw new Error(
            'ODO未入力で保存するには、Supabase の SQL Editor で supabase/allow_nullable_fuel_odometer.sql を1回実行してください。'
          );
        }
        throw error;
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  async updateFuelLog(id, input, { fromQueue = false } = {}) {
    const normalizedOdo =
      input.odometer !== '' && input.odometer != null && Number.isFinite(Number(input.odometer))
        ? Number(input.odometer)
        : null;
    const payload = {
      bike_id: input.bike_id,
      recorded_at: dateInputToIso(input.recorded_at),
      odometer: normalizedOdo,
      liters: Number(input.liters),
      amount: Number(input.amount) || 0,
      is_full_tank: Boolean(input.is_full_tank),
      fuel_type: (input.fuel_type || '').trim(),
      memo: (input.memo || '').trim(),
    };

    if (!this.isSupabase()) {
      const db = readDemoDb();
      const idx = db.fuel_logs.findIndex((l) => l.id === id);
      if (idx === -1) throw new Error('給油記録が見つかりません');
      db.fuel_logs[idx] = { ...db.fuel_logs[idx], ...payload, updated_at: new Date().toISOString() };
      writeDemoDb(db);
      this._notifyDemoBroadcast('fuel_logs');
      return db.fuel_logs[idx];
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('updateFuelLog', { entityId: id, payload: input });
      }
      return {
        id,
        user_id: this.user.id,
        ...payload,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const { data, error } = await client
        .from('fuel_logs')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        if (
          normalizedOdo === null &&
          (String(error.code || '') === '23502' || /odometer.*not-null/i.test(String(error.message || '')))
        ) {
          throw new Error(
            'ODO未入力で保存するには、Supabase の SQL Editor で supabase/allow_nullable_fuel_odometer.sql を1回実行してください。'
          );
        }
        throw error;
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  async deleteFuelLog(id, { fromQueue = false } = {}) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.fuel_logs = db.fuel_logs.filter((l) => l.id !== id);
      writeDemoDb(db);
      this._notifyDemoBroadcast('fuel_logs');
      return { _offlineQueued: false };
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('deleteFuelLog', { entityId: id });
      }
      return { _offlineQueued: true };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const { error } = await client.from('fuel_logs').delete().eq('id', id);
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }
      return { _offlineQueued: false };
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  // --- Maintenance Logs & Photos ---
  /**
   * @param {object} input
   * @param {Array<{blob: Blob, dataUrl: string}>} newCompressedPhotos
   */
  async createMaintenanceLog(input, newCompressedPhotos = [], { fromQueue = false, forcedId = null } = {}) {
    const logId = forcedId || input?.id || generateId();

    const basePayload = {
      id: logId,
      bike_id: input.bike_id,
      recorded_at: dateInputToIso(input.recorded_at),
      category: input.category || 'other',
      odometer: Number(input.odometer),
      details: (input.details || '').trim(),
      amount: Number(input.amount) || 0,
      oil_filter_changed: Boolean(input.oil_filter_changed),
      synced_trackers: normalizeSyncedTrackers(input.synced_trackers),
    };

    if (!this.isSupabase()) {
      const uploadedPaths = await this._uploadPhotos(input.bike_id, logId, newCompressedPhotos);
      const db = readDemoDb();
      const record = {
        user_id: 'demo-user',
        ...basePayload,
        photo_paths: uploadedPaths,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.maintenance_logs.push(record);
      writeDemoDb(db);
      this._notifyDemoBroadcast('maintenance_logs');
      return record;
    }

    const queueFallback = async () => {
      const nowIso = new Date().toISOString();
      const localPhotos = (newCompressedPhotos || []).map((p) => p?.dataUrl).filter(Boolean);
      if (!fromQueue) {
        await this._queueOfflineOp('createMaintenanceLog', {
          entityId: logId,
          payload: { ...input, id: logId },
          options: {
            newCompressedPhotos: (newCompressedPhotos || [])
              .map(serializePhotoForOutbox)
              .filter(Boolean),
          },
        });
      }
      return {
        ...basePayload,
        user_id: this.user.id,
        photo_paths: localPhotos,
        created_at: nowIso,
        updated_at: nowIso,
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let uploadedPaths = [];
    try {
      uploadedPaths = await this._uploadPhotos(input.bike_id, logId, newCompressedPhotos);
      const payload = { ...basePayload, photo_paths: uploadedPaths };

      const writeQuery = (obj) =>
        fromQueue
          ? client.from('maintenance_logs').upsert({ ...obj, user_id: this.user.id }, { onConflict: 'id' }).select().single()
          : client.from('maintenance_logs').insert({ ...obj, user_id: this.user.id }).select().single();

      let { data, error } = await writeQuery(payload);

      if (error && /synced_trackers/i.test(String(error.message || ''))) {
        const { synced_trackers: _ignored, ...fallbackPayload } = payload;
        const retry = await writeQuery(fallbackPayload);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        if (uploadedPaths.length > 0) {
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(uploadedPaths).catch(() => {});
        }
        throw error;
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      if (uploadedPaths.length > 0) {
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(uploadedPaths).catch(() => {});
      }
      throw err;
    }
  }

  async updateMaintenanceLog(
    id,
    input,
    newCompressedPhotos = [],
    keptPhotoPaths = [],
    removedPhotoPaths = [],
    { fromQueue = false } = {}
  ) {
    const basePayload = {
      bike_id: input.bike_id,
      recorded_at: dateInputToIso(input.recorded_at),
      category: input.category || 'other',
      odometer: Number(input.odometer),
      details: (input.details || '').trim(),
      amount: Number(input.amount) || 0,
      oil_filter_changed: Boolean(input.oil_filter_changed),
      synced_trackers: normalizeSyncedTrackers(input.synced_trackers),
    };

    if (!this.isSupabase()) {
      const uploadedPaths = await this._uploadPhotos(input.bike_id, id, newCompressedPhotos);
      const nextPhotoPaths = [...keptPhotoPaths, ...uploadedPaths];
      const db = readDemoDb();
      const idx = db.maintenance_logs.findIndex((l) => l.id === id);
      if (idx === -1) throw new Error('メンテナンス記録が見つかりません');
      db.maintenance_logs[idx] = {
        ...db.maintenance_logs[idx],
        ...basePayload,
        photo_paths: nextPhotoPaths,
        updated_at: new Date().toISOString(),
      };
      writeDemoDb(db);
      this._notifyDemoBroadcast('maintenance_logs');
      return db.maintenance_logs[idx];
    }

    const queueFallback = async () => {
      const localNew = (newCompressedPhotos || []).map((p) => p?.dataUrl).filter(Boolean);
      const nextLocalPhotos = [...(keptPhotoPaths || []), ...localNew];
      if (!fromQueue) {
        await this._queueOfflineOp('updateMaintenanceLog', {
          entityId: id,
          payload: input,
          options: {
            newCompressedPhotos: (newCompressedPhotos || [])
              .map(serializePhotoForOutbox)
              .filter(Boolean),
            keptPhotoPaths: (keptPhotoPaths || []).filter((p) => typeof p === 'string' && !p.startsWith('data:')),
            removedPhotoPaths: (removedPhotoPaths || []).filter(
              (p) => typeof p === 'string' && !p.startsWith('data:')
            ),
          },
        });
      }
      return {
        id,
        user_id: this.user.id,
        ...basePayload,
        photo_paths: nextLocalPhotos,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let uploadedPaths = [];
    try {
      uploadedPaths = await this._uploadPhotos(input.bike_id, id, newCompressedPhotos);
      const cleanKept = (keptPhotoPaths || []).filter((p) => typeof p === 'string' && !p.startsWith('data:'));
      const nextPhotoPaths = [...cleanKept, ...uploadedPaths];
      const payload = { ...basePayload, photo_paths: nextPhotoPaths };

      let { data, error } = await client
        .from('maintenance_logs')
        .update(payload)
        .eq('id', id)
        .select()
        .single();

      if (error && /synced_trackers/i.test(String(error.message || ''))) {
        const { synced_trackers: _ignored, ...fallbackPayload } = payload;
        const retry = await client
          .from('maintenance_logs')
          .update(fallbackPayload)
          .eq('id', id)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        if (uploadedPaths.length > 0) {
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(uploadedPaths).catch(() => {});
        }
        throw error;
      }

      if (removedPhotoPaths.length > 0) {
        const storagePaths = expandPathsWithThumbnails(removedPhotoPaths);
        if (storagePaths.length > 0) {
          invalidateSignedUrlCache(storagePaths);
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(storagePaths).catch(() => {});
        }
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      if (uploadedPaths.length > 0) {
        const expanded = expandPathsWithThumbnails(uploadedPaths);
        invalidateSignedUrlCache(expanded);
        await client.storage
          .from(APP_CONFIG.STORAGE_BUCKET)
          .remove(expanded)
          .catch(() => {});
      }
      throw err;
    }
  }

  async deleteMaintenanceLog(log, { fromQueue = false } = {}) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.maintenance_logs = db.maintenance_logs.filter((l) => l.id !== log.id);
      writeDemoDb(db);
      this._notifyDemoBroadcast('maintenance_logs');
      return { _offlineQueued: false };
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('deleteMaintenanceLog', {
          entityId: log.id,
          payload: { id: log.id, photo_paths: Array.isArray(log.photo_paths) ? log.photo_paths : [] },
        });
      }
      return { _offlineQueued: true };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const paths = Array.isArray(log.photo_paths)
        ? log.photo_paths.filter((p) => typeof p === 'string' && !p.startsWith('data:'))
        : [];

      const { error } = await client.from('maintenance_logs').delete().eq('id', log.id);
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }

      if (paths.length > 0) {
        const expanded = expandPathsWithThumbnails(paths);
        invalidateSignedUrlCache(expanded);
        await client.storage
          .from(APP_CONFIG.STORAGE_BUCKET)
          .remove(expanded)
          .catch(() => {});
      }
      return { _offlineQueued: false };
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  // --- Trip Logs（旅・ツーリングログ） ---
  async uploadTripCoverPhoto(bikeId, tripId, compressedPhoto) {
    if (!compressedPhoto) return '';
    if (!this.isSupabase()) {
      if (compressedPhoto.thumbnail?.dataUrl) {
        registerDemoThumbnailDataUrl(compressedPhoto.dataUrl, compressedPhoto.thumbnail.dataUrl);
      }
      return compressedPhoto.dataUrl;
    }
    const client = await this._getOnlineClientOrNull();
    if (!client) {
      throw new Error('オフラインのためカバー写真をアップロードできません');
    }
    const base = `${this.user.id}/${bikeId || 'trip'}/trips/${tripId}/cover_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    try {
      return await this._uploadJpegWithOptionalThumb(
        client,
        base,
        compressedPhoto,
        APP_CONFIG.IMAGE_STORAGE_CACHE_CONTROL_IMMUTABLE
      );
    } catch (error) {
      throw new Error(`旅のカバー写真のアップロードに失敗しました: ${error.message}`);
    }
  }

  _replaceTripCoverPath(spots, nextPhotoPath) {
    const normalized = normalizeTripSpots(spots);
    let replaced = false;
    const mapped = normalized.map((item) => {
      if (item.entry_type === 'cover_meta') {
        replaced = true;
        return { ...item, photo_path: nextPhotoPath };
      }
      return item;
    });
    if (!replaced && nextPhotoPath) {
      mapped.push({
        id: 'trip-cover-meta',
        entry_type: 'cover_meta',
        photo_path: nextPhotoPath,
        pos_x: 50,
        pos_y: 50,
        scale: 1,
      });
    }
    return mapped;
  }

  async createTripLog(
    input,
    { fromQueue = false, forcedId = null, deferredCoverPhoto = null } = {}
  ) {
    const tripId = forcedId || input?.id || generateId();
    const payload = {
      id: tripId,
      ...buildTripPayload(input),
    };

    if (!this.isSupabase()) {
      if (deferredCoverPhoto) {
        const dataUrl = await this.uploadTripCoverPhoto(
          payload.bike_id || 'trip',
          tripId,
          deferredCoverPhoto
        );
        payload.spots = this._replaceTripCoverPath(payload.spots, dataUrl);
      }
      const db = readDemoDb();
      if (!Array.isArray(db.trip_logs)) db.trip_logs = [];
      const record = {
        user_id: 'demo-user',
        ...payload,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.trip_logs.push(record);
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_logs');
      return record;
    }

    const queueFallback = async () => {
      const nowIso = new Date().toISOString();
      const localSpots = deferredCoverPhoto?.dataUrl
        ? this._replaceTripCoverPath(payload.spots, deferredCoverPhoto.dataUrl)
        : payload.spots;
      if (!fromQueue) {
        await this._queueOfflineOp('createTripLog', {
          entityId: tripId,
          payload: { ...input, id: tripId },
          options: {
            deferredCoverPhoto: serializePhotoForOutbox(deferredCoverPhoto),
          },
        });
      }
      return {
        ...payload,
        spots: localSpots,
        user_id: this.user.id,
        created_at: nowIso,
        updated_at: nowIso,
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let uploadedCoverPath = '';
    try {
      let spotsToSave = payload.spots;
      if (deferredCoverPhoto?.blob) {
        uploadedCoverPath = await this.uploadTripCoverPhoto(
          payload.bike_id || 'trip',
          tripId,
          deferredCoverPhoto
        );
        spotsToSave = this._replaceTripCoverPath(spotsToSave, uploadedCoverPath);
      }
      const writePayload = { ...payload, spots: spotsToSave, user_id: this.user.id };
      const { data, error } = await this._insertRowSafe(client, 'trip_logs', writePayload, {
        fromQueue,
      });
      if (error) {
        if (uploadedCoverPath && !uploadedCoverPath.startsWith('data:')) {
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedCoverPath]).catch(() => {});
        }
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }
      return data;
    } catch (err) {
      if (uploadedCoverPath && !uploadedCoverPath.startsWith('data:')) {
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedCoverPath]).catch(() => {});
      }
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  async updateTripLog(
    id,
    input,
    { fromQueue = false, deferredCoverPhoto = null, removedCoverPath = '' } = {}
  ) {
    const payload = buildTripPayload(input);

    if (!this.isSupabase()) {
      if (deferredCoverPhoto) {
        const dataUrl = await this.uploadTripCoverPhoto(
          payload.bike_id || 'trip',
          id,
          deferredCoverPhoto
        );
        payload.spots = this._replaceTripCoverPath(payload.spots, dataUrl);
      }
      const db = readDemoDb();
      if (!Array.isArray(db.trip_logs)) db.trip_logs = [];
      const idx = db.trip_logs.findIndex((t) => t.id === id);
      if (idx === -1) throw new Error('旅の記録が見つかりません');
      db.trip_logs[idx] = {
        ...db.trip_logs[idx],
        ...payload,
        updated_at: new Date().toISOString(),
      };
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_logs');
      return db.trip_logs[idx];
    }

    const queueFallback = async () => {
      const localSpots = deferredCoverPhoto?.dataUrl
        ? this._replaceTripCoverPath(payload.spots, deferredCoverPhoto.dataUrl)
        : payload.spots;
      if (!fromQueue) {
        await this._queueOfflineOp('updateTripLog', {
          entityId: id,
          payload: input,
          options: {
            deferredCoverPhoto: serializePhotoForOutbox(deferredCoverPhoto),
            removedCoverPath:
              typeof removedCoverPath === 'string' && !removedCoverPath.startsWith('data:')
                ? removedCoverPath
                : '',
          },
        });
      }
      return {
        id,
        ...payload,
        spots: localSpots,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let uploadedCoverPath = '';
    try {
      let spotsToSave = payload.spots;
      if (deferredCoverPhoto?.blob) {
        uploadedCoverPath = await this.uploadTripCoverPhoto(
          payload.bike_id || 'trip',
          id,
          deferredCoverPhoto
        );
        spotsToSave = this._replaceTripCoverPath(spotsToSave, uploadedCoverPath);
      }
      const writePayload = { ...payload, spots: spotsToSave };
      const { data, error } = await client
        .from('trip_logs')
        .update(writePayload)
        .eq('id', id)
        .select()
        .single();
      if (error) {
        if (uploadedCoverPath && !uploadedCoverPath.startsWith('data:')) {
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedCoverPath]).catch(() => {});
        }
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }

      if (
        removedCoverPath &&
        typeof removedCoverPath === 'string' &&
        !removedCoverPath.startsWith('data:') &&
        !removedCoverPath.startsWith('http')
      ) {
        const stillReferenced = spotsToSave.some((item) => item?.photo_path === removedCoverPath);
        if (!stillReferenced) {
          const oldPaths = expandPathsWithThumbnails([removedCoverPath]);
          invalidateSignedUrlCache(oldPaths);
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(oldPaths).catch(() => {});
        }
      }
      return data;
    } catch (err) {
      if (uploadedCoverPath && !uploadedCoverPath.startsWith('data:')) {
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedCoverPath]).catch(() => {});
      }
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  async uploadTripSpotPhoto(bikeId, tripId, compressedPhoto) {
    if (!compressedPhoto) return '';
    if (!this.isSupabase()) {
      if (compressedPhoto.thumbnail?.dataUrl) {
        registerDemoThumbnailDataUrl(compressedPhoto.dataUrl, compressedPhoto.thumbnail.dataUrl);
      }
      return compressedPhoto.dataUrl;
    }
    const client = await this._getOnlineClientOrNull();
    if (!client) {
      throw new Error('オフラインのため写真をアップロードできません');
    }
    const base = `${this.user.id}/${bikeId}/trips/${tripId}/${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    try {
      return await this._uploadJpegWithOptionalThumb(
        client,
        base,
        compressedPhoto,
        APP_CONFIG.IMAGE_STORAGE_CACHE_CONTROL_IMMUTABLE
      );
    } catch (error) {
      throw new Error(`スポット写真のアップロードに失敗しました: ${error.message}`);
    }
  }

  async updateTripSpots(
    tripId,
    spots,
    removedPhotoPaths = [],
    { fromQueue = false, bikeId = '', deferredSpotPhotos = null } = {}
  ) {
    const normalized = normalizeTripSpots(spots);

    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.trip_logs)) db.trip_logs = [];
      const idx = db.trip_logs.findIndex((t) => t.id === tripId);
      if (idx === -1) throw new Error('旅の記録が見つかりません');
      db.trip_logs[idx] = {
        ...db.trip_logs[idx],
        spots: normalized,
        updated_at: new Date().toISOString(),
      };
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_logs');
      return db.trip_logs[idx];
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        const serializedDeferred = deferredSpotPhotos
          ? Object.fromEntries(
              Object.entries(deferredSpotPhotos)
                .map(([sid, ph]) => [sid, serializePhotoForOutbox(ph)])
                .filter(([, ph]) => Boolean(ph))
            )
          : null;
        await this._queueOfflineOp('updateTripSpots', {
          entityId: tripId,
          payload: normalized,
          options: {
            bikeId,
            removedPhotoPaths: (removedPhotoPaths || []).filter(
              (p) => typeof p === 'string' && !p.startsWith('data:')
            ),
            deferredSpotPhotos: serializedDeferred,
          },
        });
      }
      return {
        id: tripId,
        spots: normalized,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      let resolvedSpots = normalized;
      if (deferredSpotPhotos && typeof deferredSpotPhotos === 'object') {
        const entries = Object.entries(deferredSpotPhotos);
        if (entries.length > 0) {
          const uploadedSingleBySpotId = new Map();
          const uploadedMultiBySpotId = new Map();
          for (const [key, photoObj] of entries) {
            if (!photoObj?.blob) continue;
            const path = await this.uploadTripSpotPhoto(bikeId || 'trip', tripId, photoObj);
            const sepIdx = String(key).lastIndexOf('::');
            if (sepIdx > 0) {
              const sid = String(key).slice(0, sepIdx);
              const pIdx = Number(String(key).slice(sepIdx + 2));
              if (!uploadedMultiBySpotId.has(sid)) uploadedMultiBySpotId.set(sid, new Map());
              uploadedMultiBySpotId.get(sid).set(pIdx, path);
            } else {
              uploadedSingleBySpotId.set(String(key), path);
            }
          }
          resolvedSpots = normalized.map((item) => {
            if (!item) return item;
            const sid = String(item.id);
            if (uploadedMultiBySpotId.has(sid)) {
              const map = uploadedMultiBySpotId.get(sid);
              const basePaths = Array.isArray(item.photo_paths) && item.photo_paths.length > 0
                ? [...item.photo_paths]
                : item.photo_path
                  ? [item.photo_path]
                  : [];
              for (const [idx, path] of map.entries()) {
                if (Number.isInteger(idx) && idx >= 0) {
                  basePaths[idx] = path;
                }
              }
              const cleaned = basePaths.filter(Boolean);
              return {
                ...item,
                photo_path: cleaned[0] || '',
                photo_paths: cleaned,
              };
            }
            if (uploadedSingleBySpotId.has(sid)) {
              const p = uploadedSingleBySpotId.get(sid);
              return { ...item, photo_path: p, photo_paths: p ? [p] : [] };
            }
            return item;
          });
        }
      }

      const { data, error } = await client
        .from('trip_logs')
        .update({ spots: resolvedSpots })
        .eq('id', tripId)
        .select()
        .single();
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }

      const storagePaths = expandPathsWithThumbnails(removedPhotoPaths);
      if (storagePaths.length > 0) {
        invalidateSignedUrlCache(storagePaths);
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(storagePaths).catch(() => {});
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  /**
   * 旅ルート（waypoints / route_geojson / route_profile / avoid_highways / map_style 等）を更新する
   * - 新規カラム未適用（SQL 未実行）時は自動的に trip_logs.spots JSONB 内の route_meta へフォールバック保存
   */
  async updateTripRoute(tripId, routeData, combinedSpotsWithRouteMeta, { fromQueue = false } = {}) {
    const normRoute = normalizeTripRouteData(routeData);
    const normalizedSpots = normalizeTripSpots(combinedSpotsWithRouteMeta);
    const legacySafeMapStyle = ['positron', 'liberty', 'fiord'].includes(normRoute.map_style)
      ? normRoute.map_style
      : 'positron';
    const nativePatch = {
      spots: normalizedSpots,
      waypoints: normRoute.waypoints,
      route_geojson: normRoute.route_geojson,
      route_profile: normRoute.route_profile,
      avoid_highways: normRoute.avoid_highways,
      route_distance_km: normRoute.route_distance_km,
      route_duration_min: normRoute.route_duration_min,
      map_style: legacySafeMapStyle,
    };

    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.trip_logs)) db.trip_logs = [];
      const idx = db.trip_logs.findIndex((t) => t.id === tripId);
      if (idx === -1) throw new Error('旅ログが見つかりません');
      db.trip_logs[idx] = {
        ...db.trip_logs[idx],
        ...nativePatch,
        updated_at: new Date().toISOString(),
      };
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_logs');
      return db.trip_logs[idx];
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('updateTripRoute', {
          entityId: tripId,
          payload: normRoute,
          options: { combinedSpots: normalizedSpots },
        });
      }
      return {
        id: tripId,
        ...nativePatch,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      let { data, error } = await client
        .from('trip_logs')
        .update(nativePatch)
        .eq('id', tripId)
        .select()
        .single();

      if (error && isMissingTripRouteColumnsError(error)) {
        const fallbackRes = await client
          .from('trip_logs')
          .update({ spots: normalizedSpots })
          .eq('id', tripId)
          .select()
          .single();
        data = fallbackRes.data;
        error = fallbackRes.error;
      }

      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  /**
   * 旅の逐一追加コスト（高速・有料／駐車場代）明細または合計金額を一括安全更新する
   */
  async updateTripExpenses(tripId, combinedSpotsAndMeta, costOverrides = {}, { fromQueue = false } = {}) {
    const normalized = normalizeTripSpots(combinedSpotsAndMeta);
    const tollItems = normalized.filter(
      (item) => item.entry_type === 'expense' && item.expense_type === 'toll'
    );
    const parkingItems = normalized.filter(
      (item) => item.entry_type === 'expense' && item.expense_type === 'parking'
    );
    const tollOverride = normalized.find(
      (item) => item.entry_type === 'cost_override' && item.cost_type === 'toll'
    );
    const parkingOverride = normalized.find(
      (item) => item.entry_type === 'cost_override' && item.cost_type === 'parking'
    );

    const patch = { spots: normalized };
    if ('toll_cost' in costOverrides && costOverrides.toll_cost != null) {
      patch.toll_cost = Math.max(0, Number(costOverrides.toll_cost) || 0);
    } else if (tollOverride) {
      patch.toll_cost = Math.max(0, Number(tollOverride.amount) || 0);
    } else if (tollItems.length > 0) {
      patch.toll_cost = tollItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    }

    if ('parking_cost' in costOverrides && costOverrides.parking_cost != null) {
      patch.parking_cost = Math.max(0, Number(costOverrides.parking_cost) || 0);
    } else if (parkingOverride) {
      patch.parking_cost = Math.max(0, Number(parkingOverride.amount) || 0);
    } else if (parkingItems.length > 0) {
      patch.parking_cost = parkingItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    }

    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.trip_logs)) db.trip_logs = [];
      const idx = db.trip_logs.findIndex((t) => t.id === tripId);
      if (idx === -1) throw new Error('旅の記録が見つかりません');
      db.trip_logs[idx] = {
        ...db.trip_logs[idx],
        ...patch,
        updated_at: new Date().toISOString(),
      };
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_logs');
      return db.trip_logs[idx];
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('updateTripExpenses', {
          entityId: tripId,
          payload: normalized,
          options: { costOverrides },
        });
      }
      return {
        id: tripId,
        ...patch,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const { data, error } = await client
        .from('trip_logs')
        .update(patch)
        .eq('id', tripId)
        .select()
        .single();
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  /**
   * レンタル情報や給油記録と旅ログの ODO・日程を部分同期する
   */
  async patchTripSync(tripId, partial, { fromQueue = false } = {}) {
    const patch = {};
    if ('start_date' in partial && /^\d{4}-\d{2}-\d{2}$/.test(String(partial.start_date || ''))) {
      patch.start_date = partial.start_date;
    }
    if ('end_date' in partial && /^\d{4}-\d{2}-\d{2}$/.test(String(partial.end_date || ''))) {
      patch.end_date = partial.end_date;
    }
    if ('start_odo' in partial) {
      patch.start_odo =
        partial.start_odo !== '' && partial.start_odo != null && Number.isFinite(Number(partial.start_odo))
          ? Number(partial.start_odo)
          : null;
    }
    if ('end_odo' in partial) {
      patch.end_odo =
        partial.end_odo !== '' && partial.end_odo != null && Number.isFinite(Number(partial.end_odo))
          ? Number(partial.end_odo)
          : null;
    }
    if (Object.keys(patch).length === 0) return null;

    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.trip_logs)) db.trip_logs = [];
      const idx = db.trip_logs.findIndex((t) => t.id === tripId);
      if (idx === -1) return null;
      db.trip_logs[idx] = {
        ...db.trip_logs[idx],
        ...patch,
        updated_at: new Date().toISOString(),
      };
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_logs');
      return db.trip_logs[idx];
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('patchTripSync', { entityId: tripId, payload: partial });
      }
      return {
        id: tripId,
        ...patch,
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const { data, error } = await client
        .from('trip_logs')
        .update(patch)
        .eq('id', tripId)
        .select()
        .single();
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }
      return data;
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  async deleteTripLog(trip, { fromQueue = false } = {}) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.trip_logs = (db.trip_logs || []).filter((t) => t.id !== trip.id);
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_logs');
      return { _offlineQueued: false };
    }

    const queueFallback = async () => {
      if (!fromQueue) {
        await this._queueOfflineOp('deleteTripLog', {
          entityId: trip.id,
          payload: { id: trip.id, spots: trip.spots || [] },
        });
      }
      return { _offlineQueued: true };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    try {
      const paths = [
        ...new Set(
          normalizeTripSpots(trip.spots)
            .flatMap((s) => [
              s.photo_path,
              ...(Array.isArray(s.photo_paths) ? s.photo_paths : []),
            ])
            .filter(
              (p) =>
                typeof p === 'string' && p.length > 0 && !p.startsWith('data:') && !p.startsWith('http')
            )
        ),
      ];

      const { error } = await client.from('trip_logs').delete().eq('id', trip.id);
      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        throw error;
      }

      if (paths.length > 0) {
        const expanded = expandPathsWithThumbnails(paths);
        invalidateSignedUrlCache(expanded);
        await client.storage
          .from(APP_CONFIG.STORAGE_BUCKET)
          .remove(expanded)
          .catch(() => {});
      }
      return { _offlineQueued: false };
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      throw err;
    }
  }

  async uploadShowcasePhotos(bikeId, compressedPhotos) {
    if (!compressedPhotos || compressedPhotos.length === 0) return [];
    return this._uploadPhotos(bikeId, 'showcase', compressedPhotos);
  }

  async deleteShowcaseStoragePaths(paths = []) {
    const cleanPaths = expandPathsWithThumbnails(paths);
    if (!cleanPaths.length) return;
    invalidateSignedUrlCache(cleanPaths);
    if (!this.isSupabase()) return;
    try {
      const client = await this._getOnlineClientOrNull();
      if (!client) return;
      await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(cleanPaths).catch(() => {});
    } catch {
      // ignore storage cleanup errors
    }
  }

  async _uploadPhotos(bikeId, logId, compressedPhotos) {
    if (!compressedPhotos || compressedPhotos.length === 0) return [];

    // デモモード時は圧縮済みの JPEG DataURL をそのまま保存（サムネがあれば対応マップへ登録）
    if (!this.isSupabase()) {
      return compressedPhotos.map((p) => {
        if (p?.thumbnail?.dataUrl) {
          registerDemoThumbnailDataUrl(p.dataUrl, p.thumbnail.dataUrl);
        }
        return p.dataUrl;
      });
    }

    const client = await getSupabaseClient();
    const uploadedPaths = [];
    const ts = Date.now();

    for (let i = 0; i < compressedPhotos.length; i++) {
      const item = compressedPhotos[i];
      const base = `${this.user.id}/${bikeId}/${logId}/${ts}_${i}_${Math.random()
        .toString(36)
        .slice(2, 7)}`;

      try {
        const uploadedPath = await this._uploadJpegWithOptionalThumb(
          client,
          base,
          item,
          APP_CONFIG.IMAGE_STORAGE_CACHE_CONTROL_IMMUTABLE
        );
        uploadedPaths.push(uploadedPath);
      } catch (error) {
        if (uploadedPaths.length > 0) {
          await client.storage
            .from(APP_CONFIG.STORAGE_BUCKET)
            .remove(expandPathsWithThumbnails(uploadedPaths))
            .catch(() => {});
        }
        throw new Error(`写真のアップロードに失敗しました: ${error.message}`);
      }
    }

    return uploadedPaths;
  }

  /**
   * Storageパス配列またはDataURL配列を表示用URLマップに変換
   * - 新規サムネイル分離形式（*_v2.jpg）は対応サムネイルパス（*_v2_thumb.jpg）も別エントリで管理・解決する
   * - メモリ Map + localStorage 永続キャッシュにより、期限に余裕のあるパスは API 通信なしで即返却する
   */
  async resolvePhotoUrls(paths = [], { forceRefresh = false } = {}) {
    const result = new Map();
    const missingStoragePathsSet = new Set();
    const now = Date.now();
    const refreshBufferMs = getSignedUrlRefreshBufferMs();
    const expiresInSec = getSignedUrlExpiresInSec();

    if (this.isSupabase() && this.user?.id) {
      hydrateSignedUrlCacheForUser(this.user.id);
    }

    const enqueuePath = (p) => {
      if (!p) return;
      if (p.startsWith('data:') || p.startsWith('http://') || p.startsWith('https://')) {
        result.set(p, p);
        return;
      }
      if (!forceRefresh) {
        const cached = signedUrlCache.get(p);
        if (cached && typeof cached.url === 'string' && cached.expiresAt > now + refreshBufferMs) {
          result.set(p, cached.url);
          return;
        }
      }
      missingStoragePathsSet.add(p);
    };

    for (const p of paths) {
      if (!p) continue;
      enqueuePath(p);
      // forceRefresh 単発リトライ時（既に _v2_thumb.jpg 指定の場合を含む）以外は _v2.jpg のサムネも同一バッチ解決
      const thumbPath = deriveThumbnailPath(p);
      if (thumbPath) enqueuePath(thumbPath);
    }

    const missingStoragePaths = Array.from(missingStoragePathsSet);
    if (missingStoragePaths.length > 0 && this.isSupabase() && this.isOnline()) {
      try {
        const client = await this._getOnlineClientOrNull();
        if (client) {
          const { data, error } = await client.storage
            .from(APP_CONFIG.STORAGE_BUCKET)
            .createSignedUrls(missingStoragePaths, expiresInSec);

          if (!error && Array.isArray(data)) {
            const expiresAt = now + expiresInSec * 1000;
            let updatedCache = false;
            for (const item of data) {
              if (item.path && item.signedUrl) {
                signedUrlCache.set(item.path, { url: item.signedUrl, expiresAt });
                result.set(item.path, item.signedUrl);
                updatedCache = true;
              }
            }
            if (updatedCache) {
              persistSignedUrlCache();
            }
          }
        }
      } catch (err) {
        console.warn('[MotoLog] resolvePhotoUrls skipped while offline:', err?.message || err);
      }
    }

    return result;
  }

  // --- Bike Sharing (招待コード＆共有メンバー管理) ---
  async getBikeSharingInfo(bikeId, isOwner = true) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      const members = (db.bike_members || []).filter((m) => String(m.bike_id) === String(bikeId));
      const invite = isOwner
        ? (db.bike_invites || []).find((inv) => String(inv.bike_id) === String(bikeId)) || null
        : null;
      return { members, invite, missingTable: false };
    }

    const client = await getSupabaseClient();
    const [membersRes, inviteRes] = await Promise.all([
      client
        .from('bike_members')
        .select('*')
        .eq('bike_id', bikeId)
        .order('created_at', { ascending: true }),
      isOwner
        ? client.from('bike_invites').select('*').eq('bike_id', bikeId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (
      (membersRes.error && isMissingSharingTableError(membersRes.error)) ||
      (inviteRes.error && isMissingSharingTableError(inviteRes.error))
    ) {
      return { members: [], invite: null, missingTable: true };
    }
    if (membersRes.error) throw membersRes.error;
    if (inviteRes.error) throw inviteRes.error;

    return {
      members: membersRes.data || [],
      invite: inviteRes.data || null,
      missingTable: false,
    };
  }

  async createBikeInvite(bikeId, expiresHours = 168) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.bike_invites)) db.bike_invites = [];
      const code = generateInviteCode6();
      const expiresAt = new Date(Date.now() + expiresHours * 3600 * 1000).toISOString();
      const next = {
        id: generateId(),
        bike_id: bikeId,
        created_by: 'demo-user',
        code,
        expires_at: expiresAt,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.bike_invites = [
        ...db.bike_invites.filter((inv) => String(inv.bike_id) !== String(bikeId)),
        next,
      ];
      writeDemoDb(db);
      return next;
    }

    const client = await getSupabaseClient();
    const { data, error } = await client.rpc('create_bike_invite', {
      p_bike_id: bikeId,
      p_expires_hours: expiresHours,
    });
    if (error) {
      if (isMissingSharingTableError(error)) {
        throw new Error(
          '共有機能のデータベース設定が未適用です。Supabase の SQL Editor で add_bike_sharing.sql を実行してください。'
        );
      }
      throw error;
    }
    return data;
  }

  async revokeBikeInvite(bikeId) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.bike_invites = (db.bike_invites || []).filter((inv) => String(inv.bike_id) !== String(bikeId));
      writeDemoDb(db);
      return;
    }

    const client = await getSupabaseClient();
    const { error } = await client.from('bike_invites').delete().eq('bike_id', bikeId);
    if (error) throw error;
  }

  async removeBikeMember(memberRowId) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.bike_members = (db.bike_members || []).filter((m) => String(m.id) !== String(memberRowId));
      writeDemoDb(db);
      this._notifyDemoBroadcast('bike_members');
      return;
    }

    const client = await getSupabaseClient();
    const { error } = await client.from('bike_members').delete().eq('id', memberRowId);
    if (error) throw error;
  }

  async joinBikeByInviteCode(rawCode) {
    const normalized = String(rawCode || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (normalized.length !== 6) {
      throw new Error('6桁の英数字招待コードを入力してください');
    }

    if (!this.isSupabase()) {
      const db = readDemoDb();
      const inv = (db.bike_invites || []).find((i) => i.code === normalized);
      if (!inv) {
        throw new Error(
          'ローカルデモでは他ユーザーとのクラウド共有はできません。Supabase ログイン後に招待コードを入力してください。'
        );
      }
      const bike = (db.bikes || []).find((b) => b.id === inv.bike_id);
      return { status: 'already_owner', bike_id: inv.bike_id, bike_name: bike?.name || '車両' };
    }

    const client = await getSupabaseClient();
    const { data, error } = await client.rpc('join_bike_by_invite_code', {
      p_code: normalized,
    });
    if (error) {
      if (isMissingSharingTableError(error)) {
        throw new Error(
          '共有機能のデータベース設定が未適用です。Supabase の SQL Editor で add_bike_sharing.sql を実行してください。'
        );
      }
      throw error;
    }
    return data;
  }

  // --- User Profiles (ニックネーム＆プロフィール写真) ---
  async uploadUserAvatar(compressedPhoto) {
    if (!compressedPhoto) return '';
    if (!this.isSupabase()) {
      return compressedPhoto.dataUrl;
    }
    const client = await getSupabaseClient();
    const path = `avatars/${this.user.id}/${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 7)}.jpg`;

    const { error } = await client.storage
      .from(APP_CONFIG.STORAGE_BUCKET)
      .upload(path, compressedPhoto.blob, {
        contentType: 'image/jpeg',
        cacheControl: String(APP_CONFIG.IMAGE_STORAGE_CACHE_CONTROL_MUTABLE || '3600'),
        upsert: false,
      });

    if (error) {
      throw new Error(`プロフィール写真のアップロードに失敗しました: ${error.message}`);
    }
    return path;
  }

  async saveUserProfile(
    {
      nickname = '',
      newCompressedAvatar = null,
      removeAvatar = false,
      existingAvatarUrl = '',
      avatar_pos_x = 50,
      avatar_pos_y = 50,
      avatar_scale = 1,
    } = {},
    { fromQueue = false } = {}
  ) {
    const cleanNickname = String(nickname || '').trim().slice(0, 40);
    const posX = Math.max(0, Math.min(100, Math.round(Number(avatar_pos_x ?? 50))));
    const posY = Math.max(0, Math.min(100, Math.round(Number(avatar_pos_y ?? 50))));
    const scale = Math.max(1, Math.min(2.5, Number(avatar_scale ?? 1) || 1));

    if (!this.isSupabase()) {
      let nextAvatarUrl = String(existingAvatarUrl || '').trim();
      if (newCompressedAvatar) {
        nextAvatarUrl = await this.uploadUserAvatar(newCompressedAvatar);
      } else if (removeAvatar) {
        nextAvatarUrl = '';
      }
      const db = readDemoDb();
      if (!Array.isArray(db.profiles)) db.profiles = [];
      const userId = 'demo-user';
      const nowIso = new Date().toISOString();
      const idx = db.profiles.findIndex((p) => String(p.id) === userId);
      const record = {
        id: userId,
        nickname: cleanNickname,
        avatar_url: nextAvatarUrl,
        avatar_pos_x: posX,
        avatar_pos_y: posY,
        avatar_scale: scale,
        email: 'demo@motolog.local',
        created_at: idx >= 0 ? db.profiles[idx].created_at : nowIso,
        updated_at: nowIso,
      };
      if (idx >= 0) db.profiles[idx] = record;
      else db.profiles.push(record);
      writeDemoDb(db);
      this._notifyDemoBroadcast('profiles');
      return record;
    }

    const queueFallback = async () => {
      const localAvatar = newCompressedAvatar
        ? newCompressedAvatar.dataUrl || existingAvatarUrl || ''
        : removeAvatar
          ? ''
          : String(existingAvatarUrl || '').trim();
      if (!fromQueue) {
        await this._queueOfflineOp('saveUserProfile', {
          entityId: this.user.id,
          payload: {
            nickname: cleanNickname,
            removeAvatar: Boolean(removeAvatar),
            existingAvatarUrl: String(existingAvatarUrl || '').startsWith('data:')
              ? ''
              : String(existingAvatarUrl || '').trim(),
            avatar_pos_x: posX,
            avatar_pos_y: posY,
            avatar_scale: scale,
          },
          options: {
            newCompressedAvatar: serializePhotoForOutbox(newCompressedAvatar),
          },
        });
      }
      return {
        id: this.user.id,
        nickname: cleanNickname,
        avatar_url: localAvatar,
        avatar_pos_x: posX,
        avatar_pos_y: posY,
        avatar_scale: scale,
        email: String(this.user.email || '').trim(),
        updated_at: new Date().toISOString(),
        _offlineQueued: true,
      };
    };

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      if (fromQueue) throw new Error('オフラインのため同期を保留しました');
      return queueFallback();
    }

    let uploadedAvatarPath = '';
    let shouldDeleteOldAvatar = false;
    try {
      let nextAvatarUrl = String(existingAvatarUrl || '').trim();
      if (newCompressedAvatar) {
        uploadedAvatarPath = await this.uploadUserAvatar(newCompressedAvatar);
        nextAvatarUrl = uploadedAvatarPath;
        if (existingAvatarUrl) shouldDeleteOldAvatar = true;
      } else if (removeAvatar) {
        nextAvatarUrl = '';
        if (existingAvatarUrl) shouldDeleteOldAvatar = true;
      }

      const payload = {
        id: this.user.id,
        nickname: cleanNickname,
        avatar_url: nextAvatarUrl.startsWith('data:') ? '' : nextAvatarUrl,
        avatar_pos_x: posX,
        avatar_pos_y: posY,
        avatar_scale: scale,
        email: String(this.user.email || '').trim(),
      };

      let { data, error } = await client
        .from('profiles')
        .upsert(payload, { onConflict: 'id' })
        .select()
        .single();

      if (error && isMissingAvatarCropColumnError(error)) {
        const { avatar_pos_x: _x, avatar_pos_y: _y, avatar_scale: _s, ...legacyPayload } = payload;
        const retry = await client
          .from('profiles')
          .upsert(legacyPayload, { onConflict: 'id' })
          .select()
          .single();
        data = retry.data
          ? { ...retry.data, avatar_pos_x: posX, avatar_pos_y: posY, avatar_scale: scale }
          : null;
        error = retry.error;
      }

      if (error) {
        if (!fromQueue && isLikelyNetworkError(error)) return queueFallback();
        if (uploadedAvatarPath && !uploadedAvatarPath.startsWith('data:')) {
          await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedAvatarPath]).catch(() => {});
        }
        if (isMissingProfilesTableError(error)) {
          throw new Error(
            'プロフィール機能のデータベース設定が未適用です。Supabase の SQL Editor で add_profiles_and_trip_sharing.sql を実行してください。'
          );
        }
        throw error;
      }

      if (
        shouldDeleteOldAvatar &&
        existingAvatarUrl &&
        !existingAvatarUrl.startsWith('data:') &&
        !existingAvatarUrl.startsWith('http')
      ) {
        const oldPaths = expandPathsWithThumbnails([existingAvatarUrl]);
        invalidateSignedUrlCache(oldPaths);
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove(oldPaths).catch(() => {});
      }
      return {
        ...data,
        avatar_pos_x: data?.avatar_pos_x ?? posX,
        avatar_pos_y: data?.avatar_pos_y ?? posY,
        avatar_scale: data?.avatar_scale ?? scale,
      };
    } catch (err) {
      if (!fromQueue && isLikelyNetworkError(err)) return queueFallback();
      if (uploadedAvatarPath && !uploadedAvatarPath.startsWith('data:')) {
        await client.storage.from(APP_CONFIG.STORAGE_BUCKET).remove([uploadedAvatarPath]).catch(() => {});
      }
      throw err;
    }
  }

  // --- Trip Sharing (旅・ツーリング招待コード＆共同編集メンバー管理) ---
  async getTripSharingInfo(tripId, isOwner = true) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      const members = (db.trip_members || []).filter((m) => String(m.trip_id) === String(tripId));
      const invite = isOwner
        ? (db.trip_invites || []).find((inv) => String(inv.trip_id) === String(tripId)) || null
        : null;
      return { members, invite, missingTable: false };
    }

    const client = await getSupabaseClient();
    const [membersRes, inviteRes] = await Promise.all([
      client
        .from('trip_members')
        .select('*')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: true }),
      isOwner
        ? client.from('trip_invites').select('*').eq('trip_id', tripId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (
      (membersRes.error && isMissingTripSharingTableError(membersRes.error)) ||
      (inviteRes.error && isMissingTripSharingTableError(inviteRes.error))
    ) {
      return { members: [], invite: null, missingTable: true };
    }
    if (membersRes.error) throw membersRes.error;
    if (inviteRes.error) throw inviteRes.error;

    return {
      members: membersRes.data || [],
      invite: inviteRes.data || null,
      missingTable: false,
    };
  }

  async createTripInvite(tripId, expiresHours = 168) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.trip_invites)) db.trip_invites = [];
      const code = generateInviteCode6();
      const expiresAt = new Date(Date.now() + expiresHours * 3600 * 1000).toISOString();
      const next = {
        id: generateId(),
        trip_id: tripId,
        created_by: 'demo-user',
        code,
        expires_at: expiresAt,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.trip_invites = [
        ...db.trip_invites.filter((inv) => String(inv.trip_id) !== String(tripId)),
        next,
      ];
      writeDemoDb(db);
      return next;
    }

    const client = await getSupabaseClient();
    const { data, error } = await client.rpc('create_trip_invite', {
      p_trip_id: tripId,
      p_expires_hours: expiresHours,
    });
    if (error) {
      if (isMissingTripSharingTableError(error)) {
        throw new Error(
          '旅の共有機能のデータベース設定が未適用です。Supabase の SQL Editor で add_profiles_and_trip_sharing.sql を実行してください。'
        );
      }
      throw error;
    }
    return data;
  }

  async revokeTripInvite(tripId) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.trip_invites = (db.trip_invites || []).filter((inv) => String(inv.trip_id) !== String(tripId));
      writeDemoDb(db);
      return;
    }

    const client = await getSupabaseClient();
    const { error } = await client.from('trip_invites').delete().eq('trip_id', tripId);
    if (error) throw error;
  }

  async removeTripMember(memberRowId) {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      db.trip_members = (db.trip_members || []).filter((m) => String(m.id) !== String(memberRowId));
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_members');
      return;
    }

    const client = await getSupabaseClient();
    const { error } = await client.from('trip_members').delete().eq('id', memberRowId);
    if (error) throw error;
  }

  async joinTripByInviteCode(rawCode) {
    const normalized = String(rawCode || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (normalized.length !== 6) {
      throw new Error('6桁の英数字招待コードを入力してください');
    }

    if (!this.isSupabase()) {
      const db = readDemoDb();
      const inv = (db.trip_invites || []).find((i) => i.code === normalized);
      if (!inv) {
        throw new Error(
          'ローカルデモでは他ユーザーとの旅の共有はできません。Supabase ログイン後に招待コードを入力してください。'
        );
      }
      const trip = (db.trip_logs || []).find((t) => t.id === inv.trip_id);
      return { status: 'already_owner', trip_id: inv.trip_id, trip_title: trip?.title || '旅の記録' };
    }

    const client = await getSupabaseClient();
    const { data, error } = await client.rpc('join_trip_by_invite_code', {
      p_code: normalized,
    });
    if (error) {
      if (isMissingTripSharingTableError(error)) {
        throw new Error(
          '旅の共有機能のデータベース設定が未適用です。Supabase の SQL Editor で add_profiles_and_trip_sharing.sql を実行してください。'
        );
      }
      throw error;
    }
    return data;
  }

  async inviteUserToTrip(tripId, targetUserId) {
    if (!tripId || !targetUserId) {
      throw new Error('招待先のユーザー情報が不正です');
    }
    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.trip_members)) db.trip_members = [];
      const existing = db.trip_members.find(
        (m) => String(m.trip_id) === String(tripId) && String(m.user_id) === String(targetUserId)
      );
      if (existing) {
        return {
          status: existing.status === 'pending' ? 'already_invited' : 'already_member',
          trip_id: tripId,
        };
      }
      const next = {
        id: generateId(),
        trip_id: tripId,
        user_id: targetUserId,
        user_email: '',
        role: 'editor',
        status: 'pending',
        invited_by: 'demo-user',
        created_at: new Date().toISOString(),
      };
      db.trip_members.push(next);
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_members');
      return { status: 'invited', trip_id: tripId, member_id: next.id };
    }

    const client = await getSupabaseClient();
    const { data, error } = await client.rpc('invite_user_to_trip', {
      p_trip_id: tripId,
      p_target_user_id: targetUserId,
    });
    if (error) {
      if (isMissingTripDirectInviteError(error) || isMissingTripSharingTableError(error)) {
        throw new Error(
          'ダイレクト招待機能のデータベース設定が未適用です。Supabase の SQL Editor で add_trip_direct_invites_and_avatar_crop.sql を実行してください。'
        );
      }
      throw error;
    }
    return data;
  }

  async respondTripInvitation(tripId, accept = true) {
    if (!tripId) throw new Error('対象の旅が見つかりません');
    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.trip_members)) db.trip_members = [];
      if (accept) {
        db.trip_members = db.trip_members.map((m) =>
          String(m.trip_id) === String(tripId) && String(m.user_id) === 'demo-user'
            ? { ...m, status: 'accepted' }
            : m
        );
      } else {
        db.trip_members = db.trip_members.filter(
          (m) => !(String(m.trip_id) === String(tripId) && String(m.user_id) === 'demo-user')
        );
      }
      writeDemoDb(db);
      this._notifyDemoBroadcast('trip_members');
      return { status: accept ? 'accepted' : 'declined', trip_id: tripId };
    }

    const client = await getSupabaseClient();
    const { data, error } = await client.rpc('respond_trip_invitation', {
      p_trip_id: tripId,
      p_accept: Boolean(accept),
    });
    if (error) {
      if (isMissingTripDirectInviteError(error) || isMissingTripSharingTableError(error)) {
        throw new Error(
          '旅招待への返答機能のデータベース設定が未適用です。Supabase の SQL Editor で add_trip_direct_invites_and_avatar_crop.sql を実行してください。'
        );
      }
      throw error;
    }
    return data;
  }
  async flushOfflineQueue() {
    if (!this.isSupabase()) {
      return { synced: 0, remaining: 0, failed: 0, skipped: true };
    }
    if (this._isFlushingQueue) {
      return { synced: 0, remaining: await this.getPendingOpCount(), failed: 0, skipped: true };
    }
    const client = await this._getOnlineClientOrNull();
    if (!client) {
      return { synced: 0, remaining: await this.getPendingOpCount(), failed: 0, skipped: true };
    }

    this._isFlushingQueue = true;
    let synced = 0;
    let failed = 0;

    try {
      const ops = await listOfflineOps(this.user.id);
      for (const op of ops) {
        if (!this.isOnline()) break;
        try {
          await this._replayQueuedOp(op);
          await removeOfflineOp(op.opId);
          synced += 1;
          await this._notifyQueueChanged();
        } catch (err) {
          if (isLikelyNetworkError(err)) {
            await updateOfflineOpError(op.opId, err?.message || 'ネットワークエラー');
            break;
          }
          // 既に削除済み（0行ヒット）の更新・削除は同期済み扱いでクリーンアップ
          if (String(err?.code || '') === 'PGRST116' && /^(update|delete|patch)/i.test(op.type)) {
            await removeOfflineOp(op.opId);
            synced += 1;
            await this._notifyQueueChanged();
            continue;
          }
          // 論理エラーが3回続いた場合は他キューの詰まりを防ぐため破棄して記録
          if ((Number(op.retryCount) || 0) >= 2) {
            console.warn('[MotoLog] Dropping unrecoverable offline op:', op.type, err);
            await removeOfflineOp(op.opId);
            failed += 1;
            await this._notifyQueueChanged();
          } else {
            await updateOfflineOpError(op.opId, err?.message || String(err));
            failed += 1;
          }
        }
      }
      const remaining = await this._notifyQueueChanged();
      return { synced, remaining, failed, skipped: false };
    } finally {
      this._isFlushingQueue = false;
    }
  }

  async _replayQueuedOp(op) {
    const { type, entityId, payload, options } = op;
    switch (type) {
      case 'saveSettings':
        return this.saveSettings(payload || {}, { fromQueue: true });
      case 'createBike':
        return this.createBike(payload || {}, options || {}, {
          fromQueue: true,
          forcedId: entityId || payload?.id,
        });
      case 'updateBike':
        return this.updateBike(entityId, payload || {}, options || {}, { fromQueue: true });
      case 'saveBikesSortOrder':
        return this.saveBikesSortOrder(payload || [], { fromQueue: true });
      case 'patchBikeCare':
        return this.patchBikeCare(entityId, payload || {}, { fromQueue: true });
      case 'deleteBike':
        return this.deleteBike(entityId, { fromQueue: true });
      case 'createFuelLog':
        return this.createFuelLog(payload || {}, {
          fromQueue: true,
          forcedId: entityId || payload?.id,
        });
      case 'updateFuelLog':
        return this.updateFuelLog(entityId, payload || {}, { fromQueue: true });
      case 'deleteFuelLog':
        return this.deleteFuelLog(entityId, { fromQueue: true });
      case 'createMaintenanceLog':
        return this.createMaintenanceLog(
          payload || {},
          options?.newCompressedPhotos || [],
          { fromQueue: true, forcedId: entityId || payload?.id }
        );
      case 'updateMaintenanceLog':
        return this.updateMaintenanceLog(
          entityId,
          payload || {},
          options?.newCompressedPhotos || [],
          options?.keptPhotoPaths || [],
          options?.removedPhotoPaths || [],
          { fromQueue: true }
        );
      case 'deleteMaintenanceLog':
        return this.deleteMaintenanceLog(payload || { id: entityId }, { fromQueue: true });
      case 'createTripLog':
        return this.createTripLog(payload || {}, {
          fromQueue: true,
          forcedId: entityId || payload?.id,
          deferredCoverPhoto: options?.deferredCoverPhoto || null,
        });
      case 'updateTripLog':
        return this.updateTripLog(entityId, payload || {}, {
          fromQueue: true,
          deferredCoverPhoto: options?.deferredCoverPhoto || null,
          removedCoverPath: options?.removedCoverPath || '',
        });
      case 'updateTripSpots':
        return this.updateTripSpots(
          entityId,
          payload || [],
          options?.removedPhotoPaths || [],
          {
            fromQueue: true,
            bikeId: options?.bikeId || '',
            deferredSpotPhotos: options?.deferredSpotPhotos || null,
          }
        );
      case 'updateTripExpenses':
        return this.updateTripExpenses(
          entityId,
          payload || [],
          options?.costOverrides || {},
          { fromQueue: true }
        );
      case 'updateTripRoute':
        return this.updateTripRoute(
          entityId,
          payload || {},
          options?.combinedSpots || [],
          { fromQueue: true }
        );
      case 'patchTripSync':
        return this.patchTripSync(entityId, payload || {}, { fromQueue: true });
      case 'deleteTripLog':
        return this.deleteTripLog(payload || { id: entityId }, { fromQueue: true });
      case 'saveUserProfile':
        return this.saveUserProfile(
          {
            ...(payload || {}),
            newCompressedAvatar: options?.newCompressedAvatar || null,
          },
          { fromQueue: true }
        );
      default:
        return null;
    }
  }

  /**
   * リアルタイム購読（Supabase Realtime または デモ用 BroadcastChannel）
   */
  async subscribeRealtime({ onChange, onStatus }) {
    await this.unsubscribeRealtime();

    if (!this.isSupabase()) {
      onStatus?.('demo');
      if (typeof BroadcastChannel !== 'undefined') {
        this.demoBroadcast = new BroadcastChannel('motolog-demo-sync');
        this.demoBroadcast.onmessage = () => {
          onChange?.({ table: '*', eventType: 'DEMO_SYNC' });
        };
      }
      return;
    }

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      onStatus?.('offline');
      return;
    }
    const userId = this.user.id;
    onStatus?.('connecting');

    const channel = client.channel(`motolog-sync-${userId}`);
    // ユーザー専用設定のみ user_id フィルタを付与
    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'user_settings',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        onChange?.({
          table: 'user_settings',
          eventType: payload.eventType,
          newRecord: payload.new,
          oldRecord: payload.old,
        });
      }
    );

    // 車両・給油・整備・旅・共有メンバー・プロフィール・フレンド・招待は RLS により安全に配信される
    const sharedTables = [
      'bikes',
      'fuel_logs',
      'maintenance_logs',
      'trip_logs',
      'bike_members',
      'trip_members',
      'profiles',
      'friendships',
      'invitations',
    ];
    for (const table of sharedTables) {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table,
        },
        (payload) => {
          onChange?.({
            table,
            eventType: payload.eventType, // INSERT | UPDATE | DELETE
            newRecord: payload.new,
            oldRecord: payload.old,
          });
        }
      );
    }

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        onStatus?.('synced');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onStatus?.('error');
      } else if (status === 'CLOSED') {
        onStatus?.('offline');
      }
    });

    this.realtimeChannel = channel;
  }

  async unsubscribeRealtime() {
    if (this.realtimeChannel) {
      const client = await getSupabaseClient();
      if (client) {
        await client.removeChannel(this.realtimeChannel);
      }
      this.realtimeChannel = null;
    }
    if (this.demoBroadcast) {
      this.demoBroadcast.close();
      this.demoBroadcast = null;
    }
  }

  _notifyDemoBroadcast(table) {
    if (this.demoBroadcast) {
      this.demoBroadcast.postMessage({ table, ts: Date.now() });
    }
  }

  resetDemoData() {
    const fresh = createInitialDemoData();
    writeDemoDb(fresh);
    try {
      localStorage.removeItem(DEMO_FRIENDS_STORE_KEY);
    } catch {
      // ignore
    }
    this._notifyDemoBroadcast('*');
    return fresh;
  }

  // ===== ユーザーID（username）・フレンド・直接招待 RPC =====

  _isMissingFriendRpcError(err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || err?.details || '');
    return (
      code === '42883' ||
      code === 'PGRST202' ||
      code === '42P01' ||
      /Could not find the function|does not exist|schema cache/i.test(msg)
    );
  }

  async listFriendsOverview() {
    if (this.mode !== 'supabase') {
      if (typeof window !== 'undefined' && window.__MOTOLOG_FORCE_FRIENDS_MIGRATION_MISSING__) {
        return createEmptyFriendsOverview(true);
      }
      return buildDemoFriendsOverview(readDemoFriendsStore(), readDemoDb());
    }
    const client = await getSupabaseClient();
    if (!client) return createEmptyFriendsOverview(false);
    const { data, error } = await client.rpc('list_friends_overview');
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return createEmptyFriendsOverview(true);
      }
      throw error;
    }
    return normalizeFriendsOverviewResponse(data);
  }

  async checkUsernameAvailable(username) {
    const localVal = normalizeAndValidateUsername(username);
    if (!localVal.ok) {
      return { available: false, normalized: localVal.normalized, reason: localVal.reason };
    }
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      if (store.my_username && store.my_username.toLowerCase() === localVal.normalized) {
        return { available: true, normalized: localVal.normalized, reason: 'CURRENT_OWN' };
      }
      const taken = store.directory.some(
        (u) => u.username && u.username.toLowerCase() === localVal.normalized
      );
      return {
        available: !taken,
        normalized: localVal.normalized,
        reason: taken ? 'USERNAME_TAKEN' : 'AVAILABLE',
      };
    }
    const client = await getSupabaseClient();
    if (!client) {
      return { available: false, normalized: localVal.normalized, reason: 'OFFLINE' };
    }
    const { data, error } = await client.rpc('check_username_available', {
      p_username: localVal.normalized,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { available: false, normalized: localVal.normalized, reason: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { available: false, normalized: localVal.normalized, reason: 'UNKNOWN' };
  }

  async setMyUsername(username) {
    const localVal = normalizeAndValidateUsername(username);
    if (!localVal.ok) {
      return { ok: false, code: localVal.reason, normalized: localVal.normalized };
    }
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      if (store.my_username && store.my_username.toLowerCase() === localVal.normalized) {
        return { ok: true, username: localVal.normalized, unchanged: true };
      }
      const taken = store.directory.some(
        (u) => u.username && u.username.toLowerCase() === localVal.normalized
      );
      if (taken) {
        return { ok: false, code: 'USERNAME_TAKEN', normalized: localVal.normalized };
      }
      store.my_username = localVal.normalized;
      writeDemoFriendsStore(store);
      this._notifyDemoBroadcast('profiles');
      return { ok: true, username: localVal.normalized, unchanged: false };
    }
    const client = await getSupabaseClient();
    if (!client) return { ok: false, code: 'OFFLINE' };
    const { data, error } = await client.rpc('set_my_username', {
      p_username: localVal.normalized,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { ok: false, code: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { ok: false, code: 'UNKNOWN' };
  }

  async lookupFriendByUsername(username) {
    const localVal = normalizeAndValidateUsername(username, { allowReserved: true });
    if (!localVal.ok) {
      return { found: false, reason: 'INVALID_FORMAT' };
    }
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      if (store.my_username && store.my_username.toLowerCase() === localVal.normalized) {
        return { found: false, reason: 'SELF' };
      }
      const target = store.directory.find(
        (u) => u.username && u.username.toLowerCase() === localVal.normalized
      );
      if (!target) return { found: false, reason: 'NOT_FOUND' };
      const fs = store.friendships.find((f) => f.other_id === target.id && (f.status === 'accepted' || f.status === 'pending'));
      let rel = 'none';
      if (fs?.status === 'accepted') rel = 'accepted';
      else if (fs?.status === 'pending') rel = fs.direction === 'outgoing' ? 'pending_outgoing' : 'pending_incoming';
      return {
        found: true,
        user: {
          id: target.id,
          display_name: target.display_name,
          avatar_url: target.avatar_url || '',
          username: target.username,
        },
        relation_status: rel,
        friendship_id: fs ? fs.id : null,
      };
    }
    const client = await getSupabaseClient();
    if (!client) return { found: false, reason: 'OFFLINE' };
    const { data, error } = await client.rpc('lookup_friend_by_username', {
      p_username: localVal.normalized,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { found: false, reason: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { found: false, reason: 'NOT_FOUND' };
  }

  async sendFriendRequest(username) {
    const localVal = normalizeAndValidateUsername(username, { allowReserved: true });
    if (!localVal.ok) {
      return { ok: false, code: 'INVALID_FORMAT' };
    }
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      if (store.my_username && store.my_username.toLowerCase() === localVal.normalized) {
        return { ok: false, code: 'SELF' };
      }
      const target = store.directory.find(
        (u) => u.username && u.username.toLowerCase() === localVal.normalized
      );
      if (!target) return { ok: false, code: 'NOT_FOUND' };
      const existing = store.friendships.find((f) => f.other_id === target.id);
      if (existing) {
        if (existing.status === 'accepted') {
          return { ok: true, status: 'already_friends', friendship_id: existing.id };
        }
        if (existing.status === 'pending') {
          return {
            ok: true,
            status: existing.direction === 'outgoing' ? 'already_sent' : 'incoming_pending',
            friendship_id: existing.id,
          };
        }
        existing.status = 'pending';
        existing.direction = 'outgoing';
        existing.created_at = new Date().toISOString();
        existing.responded_at = null;
        writeDemoFriendsStore(store);
        return { ok: true, status: 'requested', friendship_id: existing.id };
      }
      const id = `demo-fs-${Date.now()}`;
      store.friendships.push({
        id,
        other_id: target.id,
        status: 'pending',
        direction: 'outgoing',
        created_at: new Date().toISOString(),
        responded_at: null,
      });
      writeDemoFriendsStore(store);
      return { ok: true, status: 'requested', friendship_id: id };
    }
    const client = await getSupabaseClient();
    if (!client) return { ok: false, code: 'OFFLINE' };
    const { data, error } = await client.rpc('send_friend_request', {
      p_username: localVal.normalized,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { ok: false, code: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { ok: false, code: 'UNKNOWN' };
  }

  async respondFriendRequest(friendshipId, action) {
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      const fs = store.friendships.find((f) => f.id === friendshipId);
      if (!fs || fs.status !== 'pending') return { ok: false, code: 'NOT_FOUND' };
      if (action === 'cancel' && fs.direction !== 'outgoing') return { ok: false, code: 'FORBIDDEN' };
      if ((action === 'accept' || action === 'decline') && fs.direction !== 'incoming') {
        return { ok: false, code: 'FORBIDDEN' };
      }
      fs.status = action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : 'cancelled';
      fs.responded_at = new Date().toISOString();
      writeDemoFriendsStore(store);
      return { ok: true, status: fs.status, friendship_id: fs.id };
    }
    const client = await getSupabaseClient();
    if (!client) return { ok: false, code: 'OFFLINE' };
    const { data, error } = await client.rpc('respond_friend_request', {
      p_friendship_id: friendshipId,
      p_action: action,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { ok: false, code: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { ok: false, code: 'UNKNOWN' };
  }

  async removeFriend(friendId) {
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      const fs = store.friendships.find((f) => f.other_id === friendId && f.status === 'accepted');
      if (!fs) return { ok: false, code: 'NOT_FRIENDS' };
      fs.status = 'cancelled';
      fs.responded_at = new Date().toISOString();
      writeDemoFriendsStore(store);
      return { ok: true, status: 'removed', friendship_id: fs.id };
    }
    const client = await getSupabaseClient();
    if (!client) return { ok: false, code: 'OFFLINE' };
    const { data, error } = await client.rpc('remove_friend', {
      p_friend_id: friendId,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { ok: false, code: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { ok: false, code: 'UNKNOWN' };
  }

  async sendDirectInvitation(kind, targetId, inviteeId, role = 'editor') {
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      const db = readDemoDb();
      const isFriend = store.friendships.some((f) => f.other_id === inviteeId && f.status === 'accepted');
      if (!isFriend) return { ok: false, code: 'NOT_FRIENDS' };
      const existing = store.invitations.find(
        (inv) =>
          inv.kind === kind &&
          String(inv.target_id) === String(targetId) &&
          String(inv.invitee_id) === String(inviteeId) &&
          inv.status === 'pending'
      );
      if (existing) {
        return { ok: true, status: 'already_invited', invitation_id: existing.id };
      }
      const targetLabel =
        kind === 'bike'
          ? db.bikes.find((b) => String(b.id) === String(targetId))?.name || '車両'
          : (db.trip_logs || []).find((t) => String(t.id) === String(targetId))?.title || '旅の記録';
      const id = `demo-inv-${Date.now()}`;
      store.invitations.push({
        id,
        kind,
        target_id: targetId,
        target_label: targetLabel,
        role,
        direction: 'outgoing',
        inviter_id: 'demo-user',
        invitee_id: inviteeId,
        status: 'pending',
        created_at: new Date().toISOString(),
      });
      writeDemoFriendsStore(store);
      return { ok: true, status: 'invited', invitation_id: id, target_label: targetLabel };
    }
    const client = await getSupabaseClient();
    if (!client) return { ok: false, code: 'OFFLINE' };
    const { data, error } = await client.rpc('send_direct_invitation', {
      p_kind: kind,
      p_target_id: targetId,
      p_invitee_id: inviteeId,
      p_role: role,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { ok: false, code: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { ok: false, code: 'UNKNOWN' };
  }

  async respondDirectInvitation(invitationId, action) {
    if (this.mode !== 'supabase') {
      const store = readDemoFriendsStore();
      const inv = store.invitations.find((x) => x.id === invitationId);
      if (!inv || inv.status !== 'pending') return { ok: false, code: 'NOT_FOUND' };
      if (action === 'cancel' && inv.direction !== 'outgoing') return { ok: false, code: 'FORBIDDEN' };
      if ((action === 'accept' || action === 'decline') && inv.direction !== 'incoming') {
        return { ok: false, code: 'FORBIDDEN' };
      }
      inv.status = action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : 'cancelled';
      inv.responded_at = new Date().toISOString();
      writeDemoFriendsStore(store);
      return {
        ok: true,
        status: inv.status,
        kind: inv.kind,
        target_id: inv.target_id,
        target_label: inv.target_label,
        invitation_id: inv.id,
      };
    }
    const client = await getSupabaseClient();
    if (!client) return { ok: false, code: 'OFFLINE' };
    const { data, error } = await client.rpc('respond_direct_invitation', {
      p_invitation_id: invitationId,
      p_action: action,
    });
    if (error) {
      if (this._isMissingFriendRpcError(error)) {
        return { ok: false, code: 'MIGRATION_MISSING' };
      }
      throw error;
    }
    return data || { ok: false, code: 'UNKNOWN' };
  }

  // --- クローズドβ運営機能：オーナー権限・利用規約同意・フィードバック・退会 ---

  _isMissingGovernanceTableError(error) {
    const code = String(error?.code || '');
    const msg = String(error?.message || '').toLowerCase();
    return (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === '42703' ||
      code === 'PGRST204' ||
      msg.includes('owner_admins') ||
      msg.includes('feedback_reports') ||
      msg.includes('agreed_policy_')
    );
  }

  /**
   * オーナー管理権限（public.owner_admins）を DB（RLS: 自ユーザー行のみ参照可）から確認する
   * ※メール文字列や localStorage での判定は禁止
   */
  async checkIsOwnerAdmin() {
    if (!this.isSupabase()) return false;
    if (!this.isOnline()) return false;
    try {
      const client = await this._getOnlineClientOrNull();
      if (!client) return false;
      const { data, error } = await client
        .from('owner_admins')
        .select('user_id')
        .eq('user_id', this.user.id)
        .maybeSingle();
      if (error) {
        return false;
      }
      return Boolean(data?.user_id && String(data.user_id) === String(this.user.id));
    } catch {
      return false;
    }
  }

  /**
   * プライバシーポリシー・利用規約の同意バージョンと日時を profiles に記録する
   */
  async savePolicyAgreement(policyVersion = APP_CONFIG.POLICY_VERSION, agreedAtIso = null) {
    const version = String(policyVersion || APP_CONFIG.POLICY_VERSION || 'v1.0').trim();
    const agreedAt = agreedAtIso || new Date().toISOString();

    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.profiles)) db.profiles = [];
      const uid = this.user?.id || 'demo-user';
      const idx = db.profiles.findIndex((p) => String(p.id) === String(uid));
      if (idx >= 0) {
        db.profiles[idx] = {
          ...db.profiles[idx],
          agreed_policy_version: version,
          agreed_policy_at: agreedAt,
        };
      } else {
        db.profiles.push({
          id: uid,
          nickname: 'デモユーザー',
          avatar_url: '',
          agreed_policy_version: version,
          agreed_policy_at: agreedAt,
          updated_at: agreedAt,
        });
      }
      writeDemoDb(db);
      return { ok: true, agreed_policy_version: version, agreed_policy_at: agreedAt };
    }

    const client = await this._getOnlineClientOrNull();
    if (!client) return { ok: false, offline: true };

    try {
      const { error } = await client
        .from('profiles')
        .upsert(
          {
            id: this.user.id,
            agreed_policy_version: version,
            agreed_policy_at: agreedAt,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'id' }
        );
      if (error) {
        if (this._isMissingGovernanceTableError(error)) {
          return { ok: false, missingColumn: true };
        }
        throw error;
      }
      return { ok: true, agreed_policy_version: version, agreed_policy_at: agreedAt };
    } catch (err) {
      if (this._isMissingGovernanceTableError(err)) {
        return { ok: false, missingColumn: true };
      }
      throw err;
    }
  }

  async uploadFeedbackAttachment(compressedPhoto) {
    if (!compressedPhoto) return '';
    if (!this.isSupabase()) {
      return compressedPhoto.dataUrl || '';
    }
    const client = await this._getOnlineClientOrNull();
    if (!client) {
      throw new Error('オフラインのため添付画像をアップロードできません');
    }
    const bucket = APP_CONFIG.FEEDBACK_STORAGE_BUCKET || 'feedback-attachments';
    const path = `${this.user.id}/${generateId()}.jpg`;
    const { error } = await client.storage.from(bucket).upload(path, compressedPhoto.blob, {
      contentType: 'image/jpeg',
      cacheControl: String(APP_CONFIG.IMAGE_STORAGE_CACHE_CONTROL_IMMUTABLE || '31536000'),
      upsert: false,
    });
    if (error) {
      throw new Error(`添付画像のアップロードに失敗しました: ${error.message}`);
    }
    return path;
  }

  async resolveFeedbackAttachmentUrls(paths = []) {
    const result = new Map();
    const missing = [];
    const now = Date.now();
    for (const raw of paths || []) {
      const p = String(raw || '').trim();
      if (!p) continue;
      if (p.startsWith('data:') || p.startsWith('http://') || p.startsWith('https://')) {
        result.set(p, p);
        continue;
      }
      const cached = feedbackAttachmentUrlCache.get(p);
      if (cached && cached.expiresAt > now + 60 * 1000) {
        result.set(p, cached.url);
      } else {
        missing.push(p);
      }
    }
    if (missing.length > 0 && this.isSupabase() && this.isOnline()) {
      try {
        const client = await this._getOnlineClientOrNull();
        if (client) {
          const bucket = APP_CONFIG.FEEDBACK_STORAGE_BUCKET || 'feedback-attachments';
          const { data, error } = await client.storage.from(bucket).createSignedUrls(missing, 3600);
          if (!error && Array.isArray(data)) {
            const expiresAt = now + 45 * 60 * 1000;
            for (const item of data) {
              if (item.path && item.signedUrl) {
                feedbackAttachmentUrlCache.set(item.path, { url: item.signedUrl, expiresAt });
                result.set(item.path, item.signedUrl);
              }
            }
          }
        }
      } catch {
        // ignore attachment resolve error
      }
    }
    return result;
  }

  async submitFeedbackReport({
    category = 'other',
    message = '',
    compressedAttachment = null,
    appVersion = APP_CONFIG.APP_VERSION || 'v123',
    clientInfo = {},
  }) {
    const cleanCat = ['bug', 'feature', 'ux', 'other'].includes(category) ? category : 'other';
    const cleanMsg = String(message || '').trim();
    if (!cleanMsg || cleanMsg.length > 2000) {
      throw new Error('本文は 1〜2000 文字で入力してください');
    }

    const safeClientInfo = {
      viewport: String(clientInfo?.viewport || '').slice(0, 40),
      userAgent: String(clientInfo?.userAgent || '').slice(0, 240),
      activeTab: String(clientInfo?.activeTab || '').slice(0, 40),
    };

    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.feedback_reports)) db.feedback_reports = [];
      const nowIso = new Date().toISOString();
      const row = {
        id: generateId(),
        user_id: this.user?.id || 'demo-user',
        category: cleanCat,
        message: cleanMsg,
        attachment_path: compressedAttachment?.dataUrl || null,
        app_version: String(appVersion || ''),
        client_info: safeClientInfo,
        status: 'received',
        owner_reply: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.feedback_reports.unshift(row);
      writeDemoDb(db);
      return row;
    }

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      throw new Error('オフラインのため送信できません。オンライン時に再度お試しください');
    }

    let attachmentPath = null;
    if (compressedAttachment) {
      attachmentPath = await this.uploadFeedbackAttachment(compressedAttachment);
    }

    const { data, error } = await client
      .from('feedback_reports')
      .insert({
        user_id: this.user.id,
        category: cleanCat,
        message: cleanMsg,
        attachment_path: attachmentPath,
        app_version: String(appVersion || ''),
        client_info: safeClientInfo,
        status: 'received',
        owner_reply: null,
      })
      .select()
      .single();

    if (error) {
      if (attachmentPath) {
        const bucket = APP_CONFIG.FEEDBACK_STORAGE_BUCKET || 'feedback-attachments';
        await client.storage.from(bucket).remove([attachmentPath]).catch(() => {});
      }
      if (this._isMissingGovernanceTableError(error)) {
        throw new Error('フィードバック機能のマイグレーション SQL がまだ適用されていません');
      }
      throw error;
    }
    return data;
  }

  async listMyFeedbackReports() {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      return {
        missingMigration: false,
        reports: Array.isArray(db.feedback_reports) ? db.feedback_reports : [],
      };
    }
    if (!this.isOnline()) return { missingMigration: false, reports: [] };
    try {
      const client = await this._getOnlineClientOrNull();
      if (!client) return { missingMigration: false, reports: [] };
      const { data, error } = await client
        .from('feedback_reports')
        .select('*')
        .eq('user_id', this.user.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) {
        if (this._isMissingGovernanceTableError(error)) {
          return { missingMigration: true, reports: [] };
        }
        throw error;
      }
      return { missingMigration: false, reports: Array.isArray(data) ? data : [] };
    } catch (err) {
      if (this._isMissingGovernanceTableError(err)) {
        return { missingMigration: true, reports: [] };
      }
      throw err;
    }
  }

  async countReceivedFeedbackForOwner() {
    if (!this.isSupabase() || !this.isOnline()) return 0;
    try {
      const client = await this._getOnlineClientOrNull();
      if (!client) return 0;
      const { count, error } = await client
        .from('feedback_reports')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'received');
      if (error) return 0;
      return Number(count || 0);
    } catch {
      return 0;
    }
  }

  async listAllFeedbackReportsForOwner() {
    if (!this.isSupabase()) {
      const db = readDemoDb();
      return {
        missingMigration: false,
        reports: Array.isArray(db.feedback_reports) ? db.feedback_reports : [],
      };
    }
    const client = await this._getOnlineClientOrNull();
    if (!client) {
      throw new Error('オフラインのためフィードバック一覧を取得できません');
    }
    const { data, error } = await client
      .from('feedback_reports')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      if (this._isMissingGovernanceTableError(error)) {
        return { missingMigration: true, reports: [] };
      }
      throw error;
    }
    return { missingMigration: false, reports: Array.isArray(data) ? data : [] };
  }

  async updateFeedbackReportByOwner(reportId, { status, ownerReply }) {
    const cleanStatus = ['received', 'reviewing', 'planned', 'done', 'wontfix'].includes(status)
      ? status
      : 'received';
    const trimmedReply = ownerReply == null ? '' : String(ownerReply).trim();
    if (trimmedReply.length > 1000) {
      throw new Error('返信コメントは 1000 文字以内で入力してください');
    }
    const replyVal = trimmedReply.length > 0 ? trimmedReply : null;

    if (!this.isSupabase()) {
      const db = readDemoDb();
      if (!Array.isArray(db.feedback_reports)) db.feedback_reports = [];
      const idx = db.feedback_reports.findIndex((r) => String(r.id) === String(reportId));
      if (idx === -1) throw new Error('対象の報告が見つかりません');
      db.feedback_reports[idx] = {
        ...db.feedback_reports[idx],
        status: cleanStatus,
        owner_reply: replyVal,
        updated_at: new Date().toISOString(),
      };
      writeDemoDb(db);
      return db.feedback_reports[idx];
    }

    const client = await this._getOnlineClientOrNull();
    if (!client) {
      throw new Error('オフラインのため更新できません');
    }
    const { data, error } = await client
      .from('feedback_reports')
      .update({
        status: cleanStatus,
        owner_reply: replyVal,
      })
      .eq('id', reportId)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async deleteMyAccount() {
    if (!this.isSupabase()) {
      clearSignedUrlCache();
      this.resetDemoData();
      return { ok: true, demo: true };
    }
    const res = await invokeDeleteAccount();
    clearSignedUrlCache();
    return res;
  }
}

export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'motolog',
  'official',
  'support',
  'system',
  'root',
  'help',
  'null',
  'undefined',
  'me',
  'api',
  'settings',
  'friends',
]);

export function normalizeAndValidateUsername(raw, { allowReserved = false } = {}) {
  const normalized = String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  if (!normalized) return { ok: false, normalized: '', reason: 'EMPTY' };
  if (normalized.length < 3 || normalized.length > 20) {
    return { ok: false, normalized, reason: 'INVALID_LENGTH' };
  }
  if (!/^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(normalized)) {
    return { ok: false, normalized, reason: 'INVALID_FORMAT' };
  }
  if (!allowReserved && RESERVED_USERNAMES.has(normalized)) {
    return { ok: false, normalized, reason: 'RESERVED' };
  }
  return { ok: true, normalized, reason: 'OK' };
}

function createEmptyFriendsOverview(missingMigration = false) {
  return {
    missingMigration: Boolean(missingMigration),
    my_username: null,
    friends: [],
    incoming_requests: [],
    outgoing_requests: [],
    incoming_invites: [],
    outgoing_invites: [],
    pending_count: 0,
  };
}

function normalizeFriendsOverviewResponse(data) {
  const src = data && typeof data === 'object' ? data : {};
  const incomingRequests = Array.isArray(src.incoming_requests) ? src.incoming_requests : [];
  const incomingInvites = Array.isArray(src.incoming_invites) ? src.incoming_invites : [];
  return {
    missingMigration: false,
    my_username: src.my_username || null,
    friends: Array.isArray(src.friends) ? src.friends : [],
    incoming_requests: incomingRequests,
    outgoing_requests: Array.isArray(src.outgoing_requests) ? src.outgoing_requests : [],
    incoming_invites: incomingInvites,
    outgoing_invites: Array.isArray(src.outgoing_invites) ? src.outgoing_invites : [],
    pending_count: Number.isFinite(Number(src.pending_count))
      ? Number(src.pending_count)
      : incomingRequests.length + incomingInvites.length,
  };
}

const DEMO_FRIENDS_STORE_KEY = 'motolog_demo_friends_store_v1';

function createInitialDemoFriendsStore() {
  return {
    my_username: null,
    directory: [
      {
        id: 'demo-friend-auto-1',
        display_name: '相棒ライダー（車両共有）',
        avatar_url: '',
        username: null, // 自動フレンド化（ID未設定）の模擬ユーザー
        shared_bike_count: 1,
        shared_trip_count: 1,
      },
      {
        id: 'demo-friend-kenji',
        display_name: 'ケンジ',
        avatar_url: '',
        username: 'kenji_r1',
        shared_bike_count: 0,
        shared_trip_count: 0,
      },
      {
        id: 'demo-friend-hana',
        display_name: 'ハナ',
        avatar_url: '',
        username: 'hana_cb400',
        shared_bike_count: 0,
        shared_trip_count: 0,
      },
    ],
    friendships: [
      {
        id: 'demo-fs-auto-1',
        other_id: 'demo-friend-auto-1',
        status: 'accepted',
        direction: 'auto',
        created_at: '2026-12-01T00:00:00Z',
        responded_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'demo-fs-in-1',
        other_id: 'demo-friend-hana',
        status: 'pending',
        direction: 'incoming',
        created_at: '2026-12-19T08:00:00Z',
        responded_at: null,
      },
    ],
    invitations: [
      {
        id: 'demo-inv-in-1',
        kind: 'trip',
        target_id: 'demo-trip-external-1',
        target_label: '箱根ターンパイク早朝ツーリング',
        role: 'editor',
        direction: 'incoming',
        inviter_id: 'demo-friend-auto-1',
        invitee_id: 'demo-user',
        status: 'pending',
        created_at: '2026-12-19T10:00:00Z',
      },
    ],
  };
}

function readDemoFriendsStore() {
  try {
    const raw = localStorage.getItem(DEMO_FRIENDS_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.directory) && Array.isArray(parsed.friendships)) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  const init = createInitialDemoFriendsStore();
  writeDemoFriendsStore(init);
  return init;
}

function writeDemoFriendsStore(store) {
  try {
    localStorage.setItem(DEMO_FRIENDS_STORE_KEY, JSON.stringify(store));
  } catch {
    // ignore
  }
}

function buildDemoFriendsOverview(store) {
  const byId = new Map((store.directory || []).map((u) => [u.id, u]));
  const toUser = (uid) => {
    const u = byId.get(uid);
    return {
      id: uid,
      display_name: u?.display_name || 'ユーザー',
      avatar_url: u?.avatar_url || '',
      username: u?.username ?? null,
    };
  };
  const friends = (store.friendships || [])
    .filter((f) => f.status === 'accepted')
    .map((f) => {
      const u = byId.get(f.other_id);
      return {
        friendship_id: f.id,
        id: f.other_id,
        display_name: u?.display_name || 'ユーザー',
        avatar_url: u?.avatar_url || '',
        username: u?.username ?? null,
        since: f.responded_at,
        shared_bike_count: Number(u?.shared_bike_count || 0),
        shared_trip_count: Number(u?.shared_trip_count || 0),
      };
    });
  const incoming_requests = (store.friendships || [])
    .filter((f) => f.status === 'pending' && f.direction === 'incoming')
    .map((f) => ({ friendship_id: f.id, created_at: f.created_at, user: toUser(f.other_id) }));
  const outgoing_requests = (store.friendships || [])
    .filter((f) => f.status === 'pending' && f.direction === 'outgoing')
    .map((f) => ({ friendship_id: f.id, created_at: f.created_at, user: toUser(f.other_id) }));
  const incoming_invites = (store.invitations || [])
    .filter((inv) => inv.status === 'pending' && inv.direction === 'incoming')
    .map((inv) => ({ ...inv, inviter: toUser(inv.inviter_id) }));
  const outgoing_invites = (store.invitations || [])
    .filter((inv) => inv.status === 'pending' && inv.direction === 'outgoing')
    .map((inv) => ({ ...inv, invitee: toUser(inv.invitee_id) }));

  return {
    missingMigration: false,
    my_username: store.my_username || null,
    friends,
    incoming_requests,
    outgoing_requests,
    incoming_invites,
    outgoing_invites,
    pending_count: incoming_requests.length + incoming_invites.length,
  };
}
