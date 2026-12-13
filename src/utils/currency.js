/**
 * 多通貨（JPY / NTD / USD / EUR / KRW / THB）フォーマット・換算・日付フォーマットユーティリティ
 */

export const CURRENCY_ORDER = ['JPY', 'NTD', 'USD', 'EUR', 'KRW', 'THB'];
export const FOREIGN_CURRENCIES = ['NTD', 'USD', 'EUR', 'KRW', 'THB'];

export const DEFAULT_EXCHANGE_RATES_TO_JPY = {
  NTD: 4.7,
  USD: 152.0,
  EUR: 165.0,
  KRW: 0.11,
  THB: 4.5,
};

export const CURRENCIES = {
  JPY: {
    code: 'JPY',
    apiCode: 'JPY',
    symbol: '¥',
    name: '日本円',
    flag: '🇯🇵',
    label: 'JPY (日本円)',
    shortLabel: '¥ (JPY)',
    spaceAfterSymbol: false,
    decimals: 0,
    rateDecimals: 2,
    sampleFuel: '2200',
    sampleMaint: '5500',
    sampleRental: '18500',
    sampleToll: '2450',
    sampleParking: '500',
  },
  NTD: {
    code: 'NTD',
    apiCode: 'TWD',
    symbol: 'NT$',
    name: '台湾ドル',
    flag: '🇹🇼',
    label: 'NTD (台湾ドル)',
    shortLabel: 'NT$ (NTD)',
    spaceAfterSymbol: true,
    decimals: 0,
    rateDecimals: 2,
    sampleFuel: '175',
    sampleMaint: '600',
    sampleRental: '1200',
    sampleToll: '200',
    sampleParking: '60',
  },
  USD: {
    code: 'USD',
    apiCode: 'USD',
    symbol: '$',
    name: '米ドル',
    flag: '🇺🇸',
    label: 'USD (米ドル)',
    shortLabel: '$ (USD)',
    spaceAfterSymbol: false,
    decimals: 2,
    rateDecimals: 2,
    sampleFuel: '18',
    sampleMaint: '45',
    sampleRental: '120',
    sampleToll: '15',
    sampleParking: '8',
  },
  EUR: {
    code: 'EUR',
    apiCode: 'EUR',
    symbol: '€',
    name: 'ユーロ',
    flag: '🇪🇺',
    label: 'EUR (ユーロ)',
    shortLabel: '€ (EUR)',
    spaceAfterSymbol: false,
    decimals: 2,
    rateDecimals: 2,
    sampleFuel: '20',
    sampleMaint: '50',
    sampleRental: '110',
    sampleToll: '14',
    sampleParking: '6',
  },
  KRW: {
    code: 'KRW',
    apiCode: 'KRW',
    symbol: '₩',
    name: '韓国ウォン',
    flag: '🇰🇷',
    label: 'KRW (韓国ウォン)',
    shortLabel: '₩ (KRW)',
    spaceAfterSymbol: false,
    decimals: 0,
    rateDecimals: 4,
    sampleFuel: '20000',
    sampleMaint: '50000',
    sampleRental: '150000',
    sampleToll: '15000',
    sampleParking: '4000',
  },
  THB: {
    code: 'THB',
    apiCode: 'THB',
    symbol: '฿',
    name: 'タイバーツ',
    flag: '🇹🇭',
    label: 'THB (タイバーツ)',
    shortLabel: '฿ (THB)',
    spaceAfterSymbol: false,
    decimals: 0,
    rateDecimals: 2,
    sampleFuel: '200',
    sampleMaint: '500',
    sampleRental: '1000',
    sampleToll: '100',
    sampleParking: '40',
  },
};

export function normalizeCurrencyCode(code, fallback = 'JPY') {
  const upper = String(code || '').trim().toUpperCase();
  if (upper === 'TWD') return 'NTD';
  if (Object.prototype.hasOwnProperty.call(CURRENCIES, upper)) {
    return upper;
  }
  return Object.prototype.hasOwnProperty.call(CURRENCIES, fallback) ? fallback : 'JPY';
}

export function getCurrencyMeta(code = 'JPY') {
  return CURRENCIES[normalizeCurrencyCode(code)] || CURRENCIES.JPY;
}

export function normalizeExchangeRates(rawRates, fallbackNtdRate = null) {
  let src = rawRates;
  if (typeof src === 'string') {
    try {
      src = JSON.parse(src);
    } catch {
      src = {};
    }
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) src = {};
  const result = {};
  for (const code of FOREIGN_CURRENCIES) {
    const rawVal =
      src[code] ?? (code === 'NTD' ? src.TWD ?? fallbackNtdRate : undefined);
    const num = Number(rawVal);
    result[code] =
      Number.isFinite(num) && num > 0 ? num : DEFAULT_EXCHANGE_RATES_TO_JPY[code];
  }
  return result;
}

export function normalizeHomeCurrencies(rawList, fallback = ['JPY']) {
  let src = rawList;
  if (typeof src === 'string') {
    try {
      src = JSON.parse(src);
    } catch {
      src = [];
    }
  }
  const arr = Array.isArray(src) ? src : [];
  const unique = [];
  for (const item of arr) {
    const upper = String(item || '').trim().toUpperCase();
    const code = upper === 'TWD' ? 'NTD' : upper;
    if (Object.prototype.hasOwnProperty.call(CURRENCIES, code) && !unique.includes(code)) {
      unique.push(code);
    }
  }
  if (unique.length > 0) return unique;
  return Array.isArray(fallback) && fallback.length > 0 ? [...fallback] : ['JPY'];
}

export function formatRateToJpy(rate, currencyCode = 'NTD') {
  const meta = getCurrencyMeta(currencyCode);
  const num = Number(rate);
  if (!Number.isFinite(num) || num <= 0) return '-';
  const dec = meta.rateDecimals ?? 2;
  return num.toFixed(dec);
}

export const FUEL_TYPE_PRESETS_BY_CURRENCY = {
  JPY: ['レギュラー', 'ハイオク', '軽油'],
  NTD: ['92無鉛', '95無鉛', '98無鉛', '柴油'],
  OTHER: ['Regular', 'Premium', 'Diesel'],
};

export function getFuelTypePresetsByCurrency(currency = 'JPY') {
  const code = normalizeCurrencyCode(currency);
  if (code === 'JPY') return FUEL_TYPE_PRESETS_BY_CURRENCY.JPY;
  if (code === 'NTD') return FUEL_TYPE_PRESETS_BY_CURRENCY.NTD;
  return FUEL_TYPE_PRESETS_BY_CURRENCY.OTHER;
}

export function getFuelTypePlaceholderByCurrency(currency = 'JPY') {
  const code = normalizeCurrencyCode(currency);
  if (code === 'JPY') return '例: レギュラー / ハイオク / 軽油';
  if (code === 'NTD') return '例: 92無鉛 / 95無鉛 / 98無鉛 / 柴油';
  return '例: Regular / Premium / Diesel';
}

export const FUEL_TYPE_PRESETS = [
  'レギュラー',
  'ハイオク',
  '軽油',
  '92無鉛',
  '95無鉛',
  '98無鉛',
  '柴油',
  'Regular',
  'Premium',
  'Diesel',
];

export const OIL_INTERVAL_PRESETS = [1000, 2000, 3000, 5000];
export const CAR_OIL_INTERVAL_PRESETS = [3000, 5000, 7500, 10000];

export const MAINTENANCE_CATEGORIES = [
  { id: 'oil', label: 'オイル交換', color: '#d97706', bg: '#fef3c7' },
  { id: 'tire', label: 'タイヤ', color: '#334155', bg: '#e2e8f0' },
  { id: 'brake', label: 'ブレーキ', color: '#dc2626', bg: '#fee2e2' },
  { id: 'chain_drive', label: 'チェーン・駆動系', color: '#4f46e5', bg: '#e0e7ff' },
  { id: 'repair', label: '修理', color: '#be123c', bg: '#ffe4e6' },
  { id: 'wash_condition', label: '洗車・外装・状態記録', color: '#0284c7', bg: '#e0f2fe' },
  { id: 'custom', label: 'カスタム・パーツ取付', color: '#059669', bg: '#d1fae5' },
  { id: 'other', label: 'その他', color: '#64748b', bg: '#f1f5f9' },
];

export const MAINTENANCE_QUICK_DETAILS_BY_CATEGORY = {
  wash_condition: {
    hint: 'ワンタップで状態・外装メモを入力（写真添付とあわせて傷・状態を残せます）',
    placeholder: '例: 洗車・コーティング施工、右カウルの小傷を写真で記録',
    chips: [
      '洗車・コーティング',
      '駐輪場・接触傷の記録',
      '立ちゴケ・転倒ダメージ確認',
      '長期保管前の状態記録',
    ],
  },
  custom: {
    hint: 'ワンタップでパーツ種別を入力（パーツ名・品番・工賃もあわせて記録できます）',
    placeholder: '例: 前後ドラレコ取付（パーツ名・品番・工賃など）',
    chips: [
      'ドラレコ・電装パーツ',
      'スマホホルダー・マウント',
      'マフラー・吸排気',
      '灯火類・外装カスタム',
    ],
  },
};

export function getCategoryMeta(categoryId) {
  return (
    MAINTENANCE_CATEGORIES.find((c) => c.id === categoryId) ||
    MAINTENANCE_CATEGORIES[MAINTENANCE_CATEGORIES.length - 1]
  );
}

/**
 * 数値フォーマット
 */
export function formatNumber(value, decimals = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  return num.toLocaleString('ja-JP', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * 多通貨フォーマット（¥5,800 / NT$ 1,250 / $18.50 / €14 / ₩20,000 / ฿150）
 */
export function formatCurrency(amount, currency = 'JPY', decimals = null) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '-';
  const meta = getCurrencyMeta(currency);
  let minDec = 0;
  let maxDec = 0;
  if (decimals != null) {
    minDec = decimals;
    maxDec = decimals;
  } else if (meta.decimals > 0) {
    const hasFraction = Math.abs(num - Math.round(num)) > 0.001;
    minDec = hasFraction ? meta.decimals : 0;
    maxDec = meta.decimals;
  }
  const formatted = num.toLocaleString('ja-JP', {
    minimumFractionDigits: minDec,
    maximumFractionDigits: maxDec,
  });
  return meta.spaceAfterSymbol ? `${meta.symbol} ${formatted}` : `${meta.symbol}${formatted}`;
}

/**
 * 6通貨対応 クロス通貨換算（JPY 経由で任意の通貨間を換算）
 * @param {number} amount 元の金額
 * @param {string} fromCurrency 元の通貨コード
 * @param {string} toCurrency 変換先通貨コード
 * @param {Record<string, number>|number} ratesToJpy 各外貨の対JPYレートマップ（または後方互換の NTD->JPY 数値）
 */
export function convertCurrency(amount, fromCurrency, toCurrency, ratesToJpy) {
  const num = Number(amount) || 0;
  const from = normalizeCurrencyCode(fromCurrency);
  const to = normalizeCurrencyCode(toCurrency);
  if (from === to) return num;

  const rates =
    typeof ratesToJpy === 'number'
      ? normalizeExchangeRates({ NTD: ratesToJpy })
      : normalizeExchangeRates(ratesToJpy);

  const fromToJpy = from === 'JPY' ? 1 : Number(rates[from]) || DEFAULT_EXCHANGE_RATES_TO_JPY[from];
  const toToJpy = to === 'JPY' ? 1 : Number(rates[to]) || DEFAULT_EXCHANGE_RATES_TO_JPY[to];
  if (!Number.isFinite(fromToJpy) || fromToJpy <= 0 || !Number.isFinite(toToJpy) || toToJpy <= 0) {
    return num;
  }

  return (num * fromToJpy) / toToJpy;
}

/**
 * 日付のみをローカル表示用文字列へ整形（例: 2026/12/11）
 */
export function formatDate(isoString) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '-';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd}`;
}

/**
 * 日時をローカル表示用文字列へ整形（例: 2026/12/11 19:20）※為替更新時刻等
 */
export function formatDateTime(isoString) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '-';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
}

/**
 * 短い日付表示（グラフX軸等: 12/11）
 */
export function formatShortDate(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * <input type="date"> 用のローカル日付文字列（YYYY-MM-DD）
 */
export function toDateInputValue(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * <input type="date"> の値（YYYY-MM-DD）をタイムゾーンズレしない ISO 文字列へ変換
 * ローカル正午（12:00:00）として保存することで UTC 変換時の日付ズレを防止する
 */
export function dateInputToIso(value) {
  const raw = String(value || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (m) {
    const localNoon = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
    return localNoon.toISOString();
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

/**
 * 画像の表示位置・拡大率を安全な値に正規化し CSS スタイル文字列を生成（車両カバー・旅カバー・プロフィールアイコン共通）
 */
export function getImageCropStyle(posX = 50, posY = 50, rawScale = 1) {
  const x = Math.max(0, Math.min(100, Number(posX ?? 50)));
  const y = Math.max(0, Math.min(100, Number(posY ?? 50)));
  const numScale = Number(rawScale ?? 1);
  const scale = Number.isFinite(numScale) ? Math.max(1, Math.min(2.5, numScale)) : 1;
  return `object-position:${x}% ${y}%;transform:scale(${scale});transform-origin:${x}% ${y}%;`;
}

/**
 * カバー写真の表示位置・拡大率を安全な値に正規化し CSS スタイル文字列を生成
 */
export function getCoverImageStyle(bike) {
  return getImageCropStyle(bike?.photo_pos_x ?? 50, bike?.photo_pos_y ?? 50, bike?.photo_scale ?? 1);
}

/**
 * プロフィールアイコンの表示位置・拡大率の CSS スタイル文字列を生成
 */
export function getAvatarImageStyle(profile) {
  return getImageCropStyle(
    profile?.avatar_pos_x ?? profile?.pos_x ?? 50,
    profile?.avatar_pos_y ?? profile?.pos_y ?? 50,
    profile?.avatar_scale ?? profile?.scale ?? 1
  );
}

/**
 * HTMLエスケープ
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
