/**
 * 車両タイプ・冷却方式・排気量別の「整備Tips」と「おすすめ消耗品トラッカー」プリセット知識ベース
 */

export const COOLING_TYPES = [
  { id: '', label: '未設定' },
  { id: 'liquid', label: '水冷', icon: '💧' },
  { id: 'air', label: '空冷', icon: '🌬️' },
];

export const BIKE_CATEGORIES = [
  { id: '', label: '未設定' },
  { id: 'scooter', label: 'スクーター', icon: '🛵' },
  { id: 'sport_naked', label: 'スポーツ / ネイキッド', icon: '🏍️' },
  { id: 'tourer_adv', label: 'ツアラー / アドベンチャー', icon: '🧭' },
  { id: 'cruiser', label: 'アメリカン / クルーザー', icon: '🛣️' },
  { id: 'offroad_motard', label: 'オフロード / モタード', icon: '⛰️' },
  { id: 'cub_business', label: 'カブ / ビジネス', icon: '📦' },
  { id: 'mini_other', label: 'ミニバイク / その他', icon: '⚙️' },
];

export const CAR_CATEGORIES = [
  { id: '', label: '未設定' },
  { id: 'car_kei', label: '軽自動車', icon: '🚙' },
  { id: 'car_sedan_hatch', label: '乗用車 / コンパクト', icon: '🚗' },
  { id: 'car_suv', label: 'SUV / クロカン', icon: '🛻' },
  { id: 'car_minivan', label: 'ミニバン / ワゴン', icon: '🚐' },
  { id: 'car_sport', label: 'スポーツ / クーペ', icon: '🏎️' },
  { id: 'car_hybrid_ev', label: 'ハイブリッド / EV', icon: '⚡' },
  { id: 'car_commercial', label: '商用・軽バン / 軽トラ', icon: '📦' },
];

export const MANUFACTURER_PRESETS = [
  'Honda',
  'Yamaha',
  'Suzuki',
  'Kawasaki',
  'SYM',
  'KYMCO',
  'PGO',
  'Gogoro',
  'Vespa',
];

export const CAR_MANUFACTURER_PRESETS = [
  'Toyota',
  'Honda',
  'Nissan',
  'Mazda',
  'Subaru',
  'Suzuki',
  'Daihatsu',
  'Mitsubishi',
  'Lexus',
  'Mercedes-Benz',
  'BMW',
  'VW',
  'Tesla',
];

export function getManufacturerPresets(vehicleType = 'bike') {
  return vehicleType === 'car' ? CAR_MANUFACTURER_PRESETS : MANUFACTURER_PRESETS;
}

export function getCategoriesByVehicleType(vehicleType = 'bike') {
  return vehicleType === 'car' ? CAR_CATEGORIES : BIKE_CATEGORIES;
}

/**
 * 車両テーマカラー＆塗装質感（4タイプ塗装エンジン：mirror / twotone / metallic / matte）
 * ※既存保存データ互換のため pearl / gloss も内部正規化対象として保持
 */
export const THEME_FINISH_META = {
  mirror: { id: 'mirror', label: '銀鏡', desc: '鋭い鏡面ハイライト・クリア反射と引き締まった縁取り' },
  twotone: { id: 'twotone', label: 'ツートン', desc: '明確な2色分離・光反射パネルと右下1本スリット' },
  metallic: { id: 'metallic', label: 'メタリック', desc: '多層グロス塗装とエッジの微細な金属光沢ライン' },
  matte: { id: 'matte', label: 'マット', desc: 'ギラつかない重厚なサテン陰影と締まるアクセントリム' },
  pearl: { id: 'pearl', label: 'パール', desc: '真珠光沢とメタリックシルバーの立体感' },
  gloss: { id: 'gloss', label: 'グロス', desc: '鮮やかなソリッド発色とクリア感' },
};

export const VALID_THEME_FINISHES = new Set(Object.keys(THEME_FINISH_META));

// カスタムカラー作成時の質感セレクター（4タイプ統一）
export const CUSTOM_THEME_FINISH_OPTIONS = [
  THEME_FINISH_META.mirror,
  THEME_FINISH_META.twotone,
  THEME_FINISH_META.metallic,
  THEME_FINISH_META.matte,
];

export const THEME_PRESET_CATEGORIES = [
  { id: 'monotone', label: 'パール・モノトーン' },
  { id: 'maker', label: '定番メーカーカラー' },
  { id: 'special', label: 'ツートン・スペシャル' },
  { id: 'metallic_unique', label: '個性派・クラシック' },
];

/**
 * カテゴリ別 21 種類の車両テーマカラープリセット
 * - 既存 16 ID をすべて維持しつつ 4 タイプ質感・黄金比ペアへ刷新＋定番 5 色を追加
 * - H2 / G6 / ヤマハブルー / ビビッドマゼンタ / マットイエローイッシュホワイトパールは完成済みビジュアルを完全保護
 */
export const BIKE_THEME_COLORS = [
  // パール・モノトーン（6色）
  {
    id: 'pearl_white',
    category: 'monotone',
    name: 'パールホワイト×プラチナ',
    primary: '#f8fafc',
    accent: '#64748b',
    finish: 'twotone',
    swatch: '#ffffff',
    swatchEnd: '#cbd5e1',
    swatchBorder: '#94a3b8',
    summaryColor: '#64748b',
    isLightHero: true,
  },
  {
    id: 'jet_black',
    category: 'monotone',
    name: 'ジェットブラック×クローム',
    primary: '#0f141c',
    accent: '#94a3b8',
    accentHighlight: '#cbd5e1',
    darkEnd: '#1e2633',
    finish: 'mirror',
    swatch: '#0f141c',
    swatchEnd: '#64748b',
    swatchBorder: '#475569',
    summaryColor: '#1f2937',
  },
  {
    id: 'matte_black',
    category: 'monotone',
    name: 'マットブラック×ゴールド',
    primary: '#23272f',
    accent: '#c8a24b',
    finish: 'matte',
    swatch: '#23272f',
    swatchEnd: '#c8a24b',
    swatchBorder: '#c8a24b',
    summaryColor: '#374151',
  },
  {
    id: 'gunmetal_silver',
    category: 'monotone',
    name: 'マットガンメタ×シルバー',
    primary: '#3d4552',
    accent: '#cbd5e1',
    finish: 'matte',
    swatch: '#3d4552',
    swatchEnd: '#94a3b8',
    swatchBorder: '#94a3b8',
    summaryColor: '#475569',
  },
  {
    id: 'champagne_silver',
    category: 'monotone',
    name: 'シャンパンシルバー',
    primary: '#9c9488',
    accent: '#d6cfc4',
    finish: 'metallic',
    swatch: '#d6cfc4',
    swatchEnd: '#78716c',
    swatchBorder: '#a8a29e',
    summaryColor: '#78716c',
  },
  {
    id: 'titanium_silver',
    category: 'monotone',
    name: 'チタンシルバー',
    primary: '#3c4757',
    accent: '#94a3b8',
    finish: 'metallic',
    swatch: '#cbd5e1',
    swatchEnd: '#334155',
    swatchBorder: '#64748b',
    summaryColor: '#475569',
  },

  // 定番メーカーカラー（6色）
  {
    id: 'yamaha_blue',
    category: 'maker',
    name: 'ヤマハブルー',
    primary: '#0b2c7a',
    accent: '#1e56d9',
    finish: 'metallic',
    swatch: '#1e56d9',
    swatchEnd: '#09205e',
    summaryColor: '#0b2c7a',
  },
  {
    id: 'kawasaki_lime',
    category: 'maker',
    name: 'ライムグリーン×エボニー',
    primary: '#1e6b18',
    accent: '#56bd22',
    accentHighlight: '#66cc2a',
    darkEnd: '#121a14',
    finish: 'twotone',
    swatch: '#1e6b18',
    swatchEnd: '#121a14',
    swatchBorder: '#56bd22',
    summaryColor: '#2a821e',
  },
  {
    id: 'honda_red',
    category: 'maker',
    name: 'グランプリレッド×ホワイト',
    primary: '#c8102e',
    accent: '#f8fafc',
    finish: 'twotone',
    swatch: '#c8102e',
    swatchEnd: '#f8fafc',
    swatchBorder: '#991b1b',
    summaryColor: '#c8102e',
  },
  {
    id: 'suzuki_triton_blue',
    category: 'maker',
    name: 'トリトンブルー×シルバー',
    primary: '#0052b4',
    accent: '#cbd5e1',
    finish: 'metallic',
    swatch: '#0066db',
    swatchEnd: '#003b82',
    summaryColor: '#0052b4',
  },
  {
    id: 'champion_yellow',
    category: 'maker',
    name: 'チャンピオンイエロー×カーボン',
    primary: '#eab308',
    accent: '#1f2937',
    finish: 'twotone',
    swatch: '#facc15',
    swatchEnd: '#1f2937',
    swatchBorder: '#a16207',
    summaryColor: '#b45309',
  },
  {
    id: 'orange',
    category: 'maker',
    name: 'レーシングオレンジ',
    primary: '#ea580c',
    accent: '#fb923c',
    finish: 'metallic',
    swatch: '#fb923c',
    swatchEnd: '#9a3412',
    summaryColor: '#ea580c',
  },

  // ツートン・スペシャル（4色）
  {
    id: 'h2_mirror_green',
    category: 'special',
    name: 'H2 ミラーブラック×ディープグリーン',
    primary: '#11161b',
    accent: '#006b38',
    accentHighlight: '#008f4c',
    darkEnd: '#1b222a',
    finish: 'mirror',
    swatch: '#11161b',
    swatchEnd: '#006b38',
    swatchBorder: '#1b222a',
    summaryColor: '#006b38',
  },
  {
    id: 'white_racing_blue',
    category: 'special',
    name: 'パールホワイト×レーシングブルー',
    primary: '#ffffff',
    accent: '#0057d9',
    finish: 'twotone',
    swatch: '#ffffff',
    swatchEnd: '#0057d9',
    swatchBorder: '#cbd5e1',
    summaryColor: '#0057d9',
    isLightHero: true,
  },
  {
    id: 'matte_yellowish_white_pearl',
    category: 'special',
    name: 'マットイエローイッシュホワイトパール',
    primary: '#f8f7f2',
    accent: '#1aa3ee',
    accentHighlight: '#24bcd0',
    finish: 'twotone',
    swatch: '#f8f7f2',
    swatchEnd: '#1aa3ee',
    swatchBg: 'linear-gradient(135deg, #f7f6f0 0%, #edece3 26%, #7367f0 50%, #26aef5 76%, #30c4d6 100%)',
    swatchBorder: '#7dd3fc',
    summaryColor: '#0ea5e9',
    isLightHero: true,
  },
  {
    id: 'pearl_white_red',
    category: 'special',
    name: 'パールホワイト×レーシングレッド',
    primary: '#ffffff',
    accent: '#c8102e',
    finish: 'twotone',
    swatch: '#ffffff',
    swatchEnd: '#c8102e',
    swatchBorder: '#cbd5e1',
    summaryColor: '#c8102e',
    isLightHero: true,
  },

  // 個性派・クラシック（6色）
  {
    id: 'vivid_magenta',
    category: 'metallic_unique',
    name: 'ビビッドマゼンタメタリック',
    primary: '#272b33',
    accent: '#e11d7c',
    accentHighlight: '#f43f97',
    darkEnd: '#343944',
    finish: 'metallic',
    swatch: '#272b33',
    swatchEnd: '#e11d7c',
    swatchBg: 'linear-gradient(135deg, #1e2128 0%, #2d323e 40%, #9d1757 74%, #e11d7c 100%)',
    swatchBorder: '#343944',
    summaryColor: '#d61b74',
  },
  {
    id: 'british_green',
    category: 'metallic_unique',
    name: 'ブリティッシュグリーン',
    primary: '#0f4c3a',
    accent: '#c8a24b',
    finish: 'metallic',
    swatch: '#166b52',
    swatchEnd: '#082c21',
    summaryColor: '#0f4c3a',
  },
  {
    id: 'wine_red_candy',
    category: 'metallic_unique',
    name: 'キャンディワインレッド',
    primary: '#7f1d2e',
    accent: '#d4a373',
    finish: 'metallic',
    swatch: '#a6263d',
    swatchEnd: '#4c0d19',
    summaryColor: '#881337',
  },
  {
    id: 'midnight_purple',
    category: 'metallic_unique',
    name: 'ミッドナイトパープル',
    primary: '#4c1d95',
    accent: '#a855f7',
    finish: 'metallic',
    swatch: '#7c3aed',
    swatchEnd: '#2e1065',
    summaryColor: '#6b21a8',
  },
  {
    id: 'turquoise_metallic',
    category: 'metallic_unique',
    name: 'ターコイズメタリック',
    primary: '#0e7490',
    accent: '#67e8f9',
    finish: 'metallic',
    swatch: '#06b6d4',
    swatchEnd: '#155e75',
    summaryColor: '#0891b2',
  },
  {
    id: 'olive_khaki',
    category: 'metallic_unique',
    name: 'マットカーキ×サンド',
    primary: '#3f4d2c',
    accent: '#c2a878',
    finish: 'matte',
    swatch: '#3f4d2c',
    swatchEnd: '#c2a878',
    swatchBorder: '#c2a878',
    summaryColor: '#3f6212',
  },
];

// 旧 theme_color ID からの互換フォールバック定義（既存車両の色味を壊さず移行）
const LEGACY_THEME_FALLBACKS = {
  silver: { preset: 'gunmetal_silver' },
  gunmetal: { preset: 'gunmetal_silver' },
  slate: { preset: 'matte_black' },
  navy_blue: {
    preset: null,
    name: 'ディープネイビー',
    primary: '#1e3a8a',
    accent: '#2563eb',
    finish: 'gloss',
  },
  sky_blue: { preset: 'turquoise_metallic' },
  suzuki_cyan: { preset: 'turquoise_metallic' },
  teal: { preset: 'turquoise_metallic' },
  indigo: {
    preset: null,
    name: 'ディープネイビー',
    primary: '#1e3a8a',
    accent: '#2563eb',
    finish: 'gloss',
  },
  crimson: {
    preset: null,
    name: 'ワインレッド',
    primary: '#9f1239',
    accent: '#be123c',
    finish: 'metallic',
  },
  magenta: { preset: 'vivid_magenta' },
  yellow: { preset: 'champion_yellow' },
  gold: {
    preset: null,
    name: 'シャンパンゴールド',
    primary: '#d97706',
    accent: '#f59e0b',
    finish: 'metallic',
  },
  bronze: {
    preset: null,
    name: 'シャンパンゴールド',
    primary: '#b45309',
    accent: '#d97706',
    finish: 'metallic',
  },
  kawasaki_green: { preset: 'kawasaki_lime' },
  emerald: {
    preset: null,
    name: 'ダークグリーン',
    primary: '#047857',
    accent: '#059669',
    finish: 'metallic',
  },
  olive: { preset: 'olive_khaki' },
  brown: {
    preset: null,
    name: 'クラシックブラウン',
    primary: '#78350f',
    accent: '#92400e',
    finish: 'gloss',
  },
  purple: { preset: 'midnight_purple' },
  r25_white_blue: { preset: 'white_racing_blue' },
  r15_matte_pink: {
    preset: null,
    name: 'マットブラック×ピンク',
    primary: '#30343c',
    accent: '#b83b6e',
    finish: 'twotone',
  },
};

export function normalizeThemeHex(hex, fallback = '#1e293b') {
  const s = String(hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return fallback;
}

export function normalizeThemeFinish(finish, fallback = 'gloss') {
  const f = String(finish || '').trim().toLowerCase();
  return VALID_THEME_FINISHES.has(f) ? f : fallback;
}

function parseHexToRgb(hex) {
  const h = normalizeThemeHex(hex, '#1e293b').slice(1);
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function mixHex(hexA, hexB, ratioB = 0.5) {
  const a = parseHexToRgb(hexA);
  const b = parseHexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

function hexAlpha(hex, alpha) {
  const { r, g, b } = parseHexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getYiq(hex) {
  const { r, g, b } = parseHexToRgb(hex);
  return (r * 299 + g * 587 + b * 114) / 1000;
}

function getChroma(hex) {
  const { r, g, b } = parseHexToRgb(hex);
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function getRelativeLuminance(hex) {
  const { r, g, b } = parseHexToRgb(hex);
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function getContrastOnWhite(hex) {
  return 1.05 / (getRelativeLuminance(hex) + 0.05);
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return { h, s, l };
}

function hslToHex(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return rgbToHex(v, v, v);
  }
  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return rgbToHex(
    hue2rgb(p, q, h + 1 / 3) * 255,
    hue2rgb(p, q, h) * 255,
    hue2rgb(p, q, h - 1 / 3) * 255
  );
}

/**
 * 白〜淡い背景上で使用する専用テキスト／細線色（--theme-ink-on-light）を算出
 * - 色相(H)を保ったまま WCAG コントラスト比 4.8:1 以上（4.5:1 基準＋余裕）になるまで明度を引き締める
 * - パールホワイト・シルバー等の無彩色明色はスレートグレー(#475569)へ自動補正
 */
export function computeInkOnLight(hex) {
  const norm = normalizeThemeHex(hex, '#334155');
  if (getChroma(norm) < 20 && getYiq(norm) >= 135) {
    return '#475569';
  }
  if (getContrastOnWhite(norm) >= 4.8) {
    return norm;
  }
  const { r, g, b } = parseHexToRgb(norm);
  const { h, s, l } = rgbToHsl(r, g, b);
  let curL = l;
  let curS = Math.min(0.88, Math.max(s, 0.35));
  let candidate = norm;
  for (let i = 0; i < 36; i += 1) {
    curL = Math.max(0.12, curL - 0.02);
    candidate = hslToHex(h, curS, curL);
    if (getContrastOnWhite(candidate) >= 4.8) {
      return candidate;
    }
  }
  return '#1e293b';
}

// 車両未設定の旅ログ等に適用するデフォルトのスレートブルーテーマ
export const SLATE_BLUE_DEFAULT_THEME = {
  theme_preset: null,
  theme_primary: '#334155',
  theme_accent: '#3b82f6',
  theme_finish: 'gloss',
  theme_color: 'custom',
};

export function getPresetById(presetId) {
  if (!presetId) return null;
  return BIKE_THEME_COLORS.find((c) => c.id === presetId) || null;
}

/**
 * 車両オブジェクトまたはプリセットIDから、統一されたテーマ設定を解決する
 * - 新 4 カラム（theme_preset / theme_primary / theme_accent / theme_finish）を優先
 * - 未設定の既存車両は旧 theme_color から安全にフォールバック
 */
export function resolveBikeTheme(bikeOrInput) {
  const defaultPreset = getPresetById('orange') || BIKE_THEME_COLORS[0];

  if (!bikeOrInput) {
    return {
      preset: defaultPreset.id,
      primary: defaultPreset.primary,
      accent: defaultPreset.accent,
      accentHighlight: defaultPreset.accentHighlight || defaultPreset.accent,
      darkEnd: defaultPreset.darkEnd || null,
      finish: defaultPreset.finish,
      name: defaultPreset.name,
      isCustom: false,
      legacyId: defaultPreset.id,
      summaryColor: defaultPreset.summaryColor || defaultPreset.primary,
      isLightHero: Boolean(defaultPreset.isLightHero),
    };
  }

  // 文字列（プリセットID or 旧 theme_color）で渡された場合
  if (typeof bikeOrInput === 'string') {
    const direct = getPresetById(bikeOrInput);
    if (direct) {
      return {
        preset: direct.id,
        primary: direct.primary,
        accent: direct.accent,
        accentHighlight: direct.accentHighlight || direct.accent,
        darkEnd: direct.darkEnd || null,
        finish: direct.finish,
        name: direct.name,
        isCustom: false,
        legacyId: direct.id,
        summaryColor: direct.summaryColor || direct.primary,
        isLightHero: Boolean(direct.isLightHero),
      };
    }
    const leg = LEGACY_THEME_FALLBACKS[bikeOrInput];
    if (leg) {
      if (leg.preset) return resolveBikeTheme(leg.preset);
      return {
        preset: null,
        primary: normalizeThemeHex(leg.primary),
        accent: normalizeThemeHex(leg.accent),
        accentHighlight: normalizeThemeHex(leg.accent),
        darkEnd: null,
        finish: normalizeThemeFinish(leg.finish),
        name: leg.name || 'カスタム',
        isCustom: true,
        legacyId: bikeOrInput,
        summaryColor: leg.finish === 'twotone' || leg.finish === 'mirror' ? leg.accent : leg.primary,
        isLightHero: getYiq(leg.primary) >= 210,
      };
    }
    return resolveBikeTheme(defaultPreset.id);
  }

  // オブジェクト（bike レコードまたはカスタム設定オブジェクト）
  const presetObj = getPresetById(bikeOrInput.theme_preset || bikeOrInput.preset);
  const rawPrimary = bikeOrInput.theme_primary ?? bikeOrInput.primary;
  const rawAccent = bikeOrInput.theme_accent ?? bikeOrInput.accent;
  const rawFinish = bikeOrInput.theme_finish ?? bikeOrInput.finish;
  const hasExplicitHex = Boolean(rawPrimary && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(rawPrimary).trim()));

  if (presetObj) {
    return {
      preset: presetObj.id,
      primary: presetObj.primary,
      accent: presetObj.accent,
      accentHighlight: presetObj.accentHighlight || presetObj.accent,
      darkEnd: presetObj.darkEnd || null,
      finish: presetObj.finish,
      name: presetObj.name,
      isCustom: false,
      legacyId: presetObj.id,
      summaryColor: presetObj.summaryColor || presetObj.primary,
      isLightHero: Boolean(presetObj.isLightHero),
    };
  }

  // theme_preset === null かつ明示的なカスタムカラーがある場合（カスタム扱い）
  // ※既存DBでカラム追加直後は default ('#1e293b' / '#3b82f6' / 'gloss') が自動で入るため、
  //   theme_preset が null かつ theme_color に既存IDがある場合は旧 theme_color 互換を優先する！
  const isDbDefaultPlaceholder =
    (bikeOrInput.theme_preset === null || bikeOrInput.theme_preset === undefined || bikeOrInput.theme_preset === '') &&
    bikeOrInput.theme_color &&
    bikeOrInput.theme_color !== 'custom' &&
    normalizeThemeHex(rawPrimary, '') === '#1e293b' &&
    normalizeThemeHex(rawAccent, '') === '#3b82f6' &&
    normalizeThemeFinish(rawFinish, 'gloss') === 'gloss';

  if (hasExplicitHex && !isDbDefaultPlaceholder) {
    const primary = normalizeThemeHex(rawPrimary);
    const accent = normalizeThemeHex(rawAccent, primary);
    const finish = normalizeThemeFinish(rawFinish, 'gloss');
    const finishLabel = THEME_FINISH_META[finish]?.label || 'グロス';
    const isLight = finish === 'pearl' || (finish === 'twotone' && getYiq(primary) >= 210);
    return {
      preset: null,
      primary,
      accent,
      accentHighlight: mixHex(accent, '#ffffff', 0.16),
      darkEnd: null,
      finish,
      name: `カスタム（${finishLabel}）`,
      isCustom: true,
      legacyId: 'custom',
      summaryColor: finish === 'twotone' || finish === 'mirror' ? accent : primary,
      isLightHero: isLight,
    };
  }

  // 旧 theme_color カラムからの互換フォールバック
  if (bikeOrInput.theme_color) {
    return resolveBikeTheme(String(bikeOrInput.theme_color));
  }

  return resolveBikeTheme(defaultPreset.id);
}

/**
 * 選択中車両のテーマ設定から、アプリ全体＆ピル＆ボタンで使う CSS カスタムプロパティ群を動的算出する
 */
export function computeVehicleThemeTokens(bikeOrInput) {
  const resolved = resolveBikeTheme(bikeOrInput);
  const { primary, accent, finish } = resolved;
  const accentHighlight = resolved.accentHighlight || mixHex(accent, '#ffffff', 0.16);
  const primaryYiq = getYiq(primary);
  const accentYiq = getYiq(accent);
  const primaryChroma = getChroma(primary);
  const accentChroma = getChroma(accent);

  // ダーク背景上でくっきり光らせる明るい色（カード左ライン・メーカー名・km単位用）
  const brightenForDark = (hex) => {
    const y = getYiq(hex);
    if (y >= 135) return hex;
    if (y >= 95) return mixHex(hex, '#ffffff', 0.24);
    return mixHex(hex, '#ffffff', 0.44);
  };

  // 白背景のグラフ線・サブタブアイコン上で薄すぎる色を視認性確保のために引き締める
  const readableOnWhite = (hex) => {
    const y = getYiq(hex);
    if (y <= 155) return hex;
    if (y <= 195) return mixHex(hex, '#111827', 0.28);
    return mixHex(hex, '#1e293b', 0.48);
  };

  // 車両管理カードの白背景上で「メーカー名 • 年式」をくっきり読める色へ自動補正
  const readableMakerOnWhite = (hex) => {
    const chroma = getChroma(hex);
    const y = getYiq(hex);
    if (chroma < 20 && y >= 170) return '#475569';
    if (y > 185) return mixHex(hex, '#3b2004', 0.48);
    if (y > 140) return mixHex(hex, '#0f172a', 0.34);
    return hex;
  };

  const isLightHero =
    finish === 'pearl'
      ? primaryYiq >= 180
      : finish === 'twotone'
        ? primaryYiq >= 210
        : Boolean(resolved.isLightHero);

  // ---- 質感別の各種トークン計算 ----
  let btnBg = '';
  let btnText = '#ffffff';
  let btnBorder = '1px solid transparent';
  let btnShadow = '';
  let btnTextShadow = 'none';
  let pillTextShadow = 'none';
  let glintBg = 'none';
  let glintShadow = 'none';

  let barBg = '';
  let barBgActive = '';
  let barGlow = '';
  let subtabBar = '';

  let pillBorderIdle = '';
  let pillBgIdle = '';
  let pillTextIdle = '#1e293b';
  let pillBorder = '';
  let pillBg = '';
  let pillText = '#0f172a';
  let pillShadow = '';

  let pillUBg = '';
  let pillUBorder = '#0f172a';
  let pillUText = '#0f172a';
  let pillUShadow = '';

  let cardAccent = '';
  let cardAccentBright = '';
  let graphStroke = '';
  let graphFill = '';
  let uiAccent = '';
  let uiAccentDark = '';
  let uiAccentSoft = '';
  let uiAccentBorder = '';
  let accentBg = '';
  let headerLine = '';
  let cardMakerColor = '';
  let cardDividerLine = '';
  let heroStart = '';
  let heroEnd = '';
  let heroMid = '';
  let cardStart = '';
  let cardEnd = '';
  let summaryColor = resolved.summaryColor || primary;

  if (finish === 'pearl') {
    // パール質感：黒系への変換を完全廃止し、真珠光沢の白グラデーション＋メタリックシルバー枠＋立体シャドウ
    const isWhitePearl = primaryYiq >= 200;
    const pearlTop = isWhitePearl ? '#ffffff' : mixHex(primary, '#ffffff', 0.52);
    const pearlMid = isWhitePearl ? '#f1f5f9' : primary;
    const pearlBottom = isWhitePearl ? '#e2e8f0' : mixHex(primary, '#94a3b8', 0.24);
    const silverBorder = accentChroma >= 35 ? accent : '#cbd5e1';
    const strongSilverBorder = accentChroma >= 35 ? accent : '#94a3b8';

    btnBg = `linear-gradient(145deg, ${pearlTop} 0%, ${pearlMid} 58%, ${pearlBottom} 100%)`;
    btnText = primaryYiq >= 145 ? '#0f172a' : '#ffffff';
    btnBorder = `1.5px solid ${silverBorder}`;
    btnShadow =
      '0 8px 22px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.95)';

    // アンダーバー：プラチナシルバー〜白の艶グラデーション
    const barEnd = accentChroma >= 35 ? accent : '#94a3b8';
    barBg = `linear-gradient(90deg, ${barEnd} 0%, #cbd5e1 44%, #f8fafc 76%, ${barEnd} 100%)`;
    barBgActive = `linear-gradient(90deg, ${strongSilverBorder} 0%, #e2e8f0 48%, #ffffff 78%, ${strongSilverBorder} 100%)`;
    barGlow = hexAlpha(strongSilverBorder, 0.65);

    pillBorderIdle = silverBorder;
    pillBgIdle = `linear-gradient(180deg, ${pearlTop} 0%, ${pearlMid} 100%)`;
    pillTextIdle = '#334155';
    pillBorder = strongSilverBorder;
    pillBg = `linear-gradient(145deg, ${pearlTop} 0%, ${pearlMid} 62%, ${pearlBottom} 100%)`;
    pillText = '#0f172a';
    pillShadow = `0 0 0 3px ${hexAlpha(strongSilverBorder, 0.24)}, 0 4px 12px rgba(15, 23, 42, 0.16), inset 0 1px 0 #ffffff`;

    pillUBg = `linear-gradient(180deg, ${pearlTop} 0%, ${pearlMid} 100%)`;
    pillUBorder = strongSilverBorder;
    pillUText = '#0f172a';
    pillUShadow = `0 3px 10px rgba(15, 23, 42, 0.14), 0 0 0 2px ${hexAlpha(strongSilverBorder, 0.18)}, inset 0 1px 0 #ffffff`;

    const effectiveAccent = accentChroma >= 35 ? accent : '#475569';
    cardAccent = accentChroma >= 35 ? accent : '#cbd5e1';
    cardAccentBright = accentChroma >= 35 ? brightenForDark(accent) : '#e2e8f0';
    graphStroke = accentChroma >= 35 ? readableOnWhite(accent) : '#64748b';
    graphFill = accentChroma >= 35 ? accent : '#64748b';
    uiAccent = readableOnWhite(effectiveAccent);
    uiAccentDark = mixHex(uiAccent, '#0f172a', 0.22);
    uiAccentSoft = accentChroma >= 35 ? mixHex(accent, '#ffffff', 0.9) : '#f1f5f9';
    uiAccentBorder = silverBorder;
    subtabBar = accentChroma >= 35 ? readableOnWhite(accent) : '#64748b';
    headerLine =
      accentChroma >= 35
        ? `linear-gradient(90deg, #e2e8f0 0%, ${accent} 55%, #f8fafc 100%)`
        : 'linear-gradient(90deg, #94a3b8 0%, #e2e8f0 48%, #ffffff 76%, #94a3b8 100%)';
    cardMakerColor = accentChroma >= 35 ? readableMakerOnWhite(accent) : '#475569';
    cardDividerLine =
      accentChroma >= 35
        ? `linear-gradient(90deg, #cbd5e1 0%, ${accent} 58%, #e2e8f0 100%)`
        : 'linear-gradient(90deg, #94a3b8 0%, #cbd5e1 38%, #f8fafc 70%, #94a3b8 100%)';
    heroStart = isLightHero ? '#ffffff' : mixHex(primary, '#0f172a', 0.7);
    heroEnd = isLightHero ? '#f1f5f9' : mixHex(primary, '#0f172a', 0.55);
    heroMid = isLightHero ? '#e2e8f0' : mixHex(primary, '#0f172a', 0.42);
    cardStart = '#111827';
    cardEnd = '#1e293b';
    summaryColor = accentChroma >= 35 ? accent : '#94a3b8';
  } else if (finish === 'metallic') {
    // メタリック質感：斜め方向の深いメタリックハイライトグラデーション
    const isYamahaBlue = resolved.preset === 'yamaha_blue';
    const isVividMagenta = resolved.preset === 'vivid_magenta';
    const darkTone = isYamahaBlue ? '#09205e' : mixHex(primary, '#0b0f17', 0.34);
    const sheenTone = isYamahaBlue ? '#1e56d9' : mixHex(primary, '#ffffff', 0.3);
    const deepTone = isYamahaBlue ? '#07194a' : mixHex(primary, '#0b0f17', 0.2);

    if (isYamahaBlue) {
      // ディープパープリッシュブルーメタリック専用チューニング
      btnBg = 'linear-gradient(135deg, #09205e 0%, #0f399b 52%, #1d56d8 100%)';
      btnText = '#ffffff';
      btnBorder = '1px solid #07194a';
      btnShadow = '0 6px 16px rgba(11, 44, 122, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.28)';

      barBg = 'linear-gradient(135deg, #09205e 0%, #0f399b 44%, #3b76f6 74%, #1e56d9 100%)';
      barBgActive = 'linear-gradient(135deg, #09205e 0%, #1e56d9 48%, #6ea0ff 76%, #0f399b 100%)';
      barGlow = 'rgba(30, 86, 217, 0.62)';

      pillBorderIdle = 'rgba(15, 57, 155, 0.56)';
      pillBgIdle = 'linear-gradient(135deg, rgba(9, 32, 94, 0.06) 0%, rgba(30, 86, 217, 0.12) 100%)';
      pillTextIdle = '#1e293b';
      pillBorder = '#0b2c7a';
      pillBg =
        'linear-gradient(135deg, rgba(9, 32, 94, 0.12) 0%, rgba(30, 86, 217, 0.24) 55%, rgba(15, 57, 155, 0.16) 100%)';
      pillText = '#09205e';
      pillShadow =
        '0 0 0 3px rgba(30, 86, 217, 0.2), 0 4px 12px rgba(11, 44, 122, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.5)';

      pillUBg = 'linear-gradient(135deg, #ffffff 0%, rgba(30, 86, 217, 0.1) 100%)';
      pillUBorder = '#0b2c7a';
      pillUText = '#0f172a';
      pillUShadow = '0 3px 10px rgba(11, 44, 122, 0.2), 0 0 0 2px rgba(30, 86, 217, 0.14)';

      cardAccent = '#1e56d9';
      cardAccentBright = '#3b78f6';
      graphStroke = '#0f399b';
      graphFill = '#1e56d9';
      uiAccent = '#0f399b';
      uiAccentDark = '#09205e';
      uiAccentSoft = '#edf3ff';
      uiAccentBorder = '#b7cdfa';
      headerLine = 'linear-gradient(90deg, #09205e 0%, #1e56d9 52%, #60a5fa 80%, #0f399b 100%)';
      cardMakerColor = '#0f399b';
      cardDividerLine = 'linear-gradient(90deg, #09205e 0%, #0f399b 46%, #3b76f6 78%, #1d56d8 100%)';
      heroStart = '#091533';
      heroEnd = '#0d2254';
      heroMid = '#102d73';
      cardStart = '#091533';
      cardEnd = '#0f2863';
      summaryColor = '#0b2c7a';
    } else if (isVividMagenta) {
      // マットブラック／チャコール主体 × 鮮やかなビビッドマゼンタメタリックのグラデーションチューニング
      btnBg = 'linear-gradient(135deg, #1e2128 0%, #2d323e 38%, #7d1750 74%, #d61b74 100%)';
      btnText = '#ffffff';
      btnBorder = '1.5px solid #e11d7c';
      btnShadow =
        '0 6px 16px rgba(24, 27, 34, 0.3), 0 2px 10px rgba(225, 29, 124, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.16)';

      barBg = 'linear-gradient(90deg, #272b33 0%, #272b33 46%, #e11d7c 46%, #e11d7c 100%)';
      barBgActive = 'linear-gradient(90deg, #23272f 0%, #343944 42%, #e11d7c 52%, #f43f97 100%)';
      barGlow = 'rgba(225, 29, 124, 0.54)';

      pillBorderIdle = 'rgba(39, 43, 51, 0.54)';
      pillBgIdle = 'linear-gradient(135deg, rgba(39, 43, 51, 0.08) 0%, rgba(225, 29, 124, 0.11) 100%)';
      pillTextIdle = '#1e293b';
      pillBorder = '#e11d7c';
      pillBg = 'linear-gradient(135deg, #1f232a 0%, #2f3440 48%, #7c1851 100%)';
      pillText = '#ffffff';
      pillShadow =
        '0 0 0 3px rgba(225, 29, 124, 0.24), 0 4px 12px rgba(24, 27, 34, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)';

      pillUBg = 'linear-gradient(135deg, #1f232a 0%, #2f3440 54%, #6a1747 100%)';
      pillUBorder = '#e11d7c';
      pillUText = '#ffffff';
      pillUShadow =
        '0 4px 12px rgba(24, 27, 34, 0.34), 0 0 0 2px rgba(225, 29, 124, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.12)';

      cardAccent = '#e11d7c';
      cardAccentBright = '#f972b6';
      graphStroke = '#c8176a';
      graphFill = '#e11d7c';
      uiAccent = '#c8176a';
      uiAccentDark = '#272b33';
      uiAccentSoft = '#fdf0f6';
      uiAccentBorder = '#f1b3d2';
      headerLine = 'linear-gradient(90deg, #343944 0%, #c8176a 46%, #f43f97 80%, #be185d 100%)';
      cardMakerColor = '#c8176a';
      cardDividerLine = 'linear-gradient(90deg, #1e2128 0%, #2e333f 44%, #c2156a 74%, #f02d8c 100%)';
      heroStart = '#181b21';
      heroEnd = '#232730';
      heroMid = '#2c313d';
      cardStart = '#181b21';
      cardEnd = '#262b35';
      summaryColor = '#d61b74';
    } else {
      // 多層グロス・メタリック塗装エンジン（5層深み＋金属エッジハイライト）
      const isBrightMetallic = primaryYiq >= 158;
      const deepBase = mixHex(primary, '#090d16', 0.36);
      const midBright = mixHex(primary, '#ffffff', isBrightMetallic ? 0.24 : 0.34);
      const crispEdge = accentChroma >= 22 && accent !== primary ? accent : mixHex(primary, '#ffffff', 0.44);
      const darkRim = mixHex(primary, '#090d16', 0.48);

      btnBg = `linear-gradient(135deg, ${deepBase} 0%, ${primary} 30%, ${midBright} 48%, ${primary} 68%, ${deepTone} 100%)`;
      btnText = isBrightMetallic ? '#0f172a' : '#ffffff';
      btnBorder = isBrightMetallic
        ? `1.5px solid ${mixHex(primary, '#0f172a', 0.42)}`
        : `1px solid ${darkRim}`;
      btnShadow = `0 6px 18px ${hexAlpha(deepBase, 0.34)}, inset 0 1px 0 rgba(255, 255, 255, ${isBrightMetallic ? 0.65 : 0.34}), inset 0 -1px 0 ${hexAlpha(darkRim, 0.38)}`;
      btnTextShadow = isBrightMetallic ? 'none' : '0 1px 2px rgba(0, 0, 0, 0.45)';

      barBg = `linear-gradient(135deg, ${deepBase} 0%, ${primary} 42%, ${midBright} 72%, ${crispEdge} 100%)`;
      barBgActive = `linear-gradient(135deg, ${deepBase} 0%, ${midBright} 48%, ${crispEdge} 78%, ${primary} 100%)`;
      barGlow = hexAlpha(primary, 0.56);

      pillBorderIdle = hexAlpha(readableOnWhite(primary), 0.58);
      pillBgIdle = `linear-gradient(135deg, ${hexAlpha(deepBase, 0.06)} 0%, ${hexAlpha(primary, 0.13)} 100%)`;
      pillTextIdle = '#1e293b';
      pillBorder = readableOnWhite(primary);
      pillBg = `linear-gradient(135deg, ${hexAlpha(primary, 0.13)} 0%, ${hexAlpha(midBright, 0.26)} 52%, ${hexAlpha(primary, 0.18)} 100%)`;
      pillText = readableOnWhite(mixHex(primary, '#0f172a', 0.24));
      pillShadow = `0 0 0 3px ${hexAlpha(primary, 0.22)}, 0 4px 12px ${hexAlpha(deepBase, 0.22)}, inset 0 1px 0 rgba(255, 255, 255, 0.52)`;

      pillUBg = `linear-gradient(135deg, #ffffff 0%, ${hexAlpha(primary, 0.1)} 100%)`;
      pillUBorder = readableOnWhite(deepBase);
      pillUText = '#0f172a';
      pillUShadow = `0 3px 10px ${hexAlpha(deepBase, 0.18)}, 0 0 0 2px ${hexAlpha(primary, 0.14)}`;

      cardAccent = readableOnWhite(primary);
      cardAccentBright = brightenForDark(accentChroma >= 24 ? accent : primary);
      graphStroke = readableOnWhite(primary);
      graphFill = readableOnWhite(primary);
      uiAccent = readableOnWhite(primary);
      uiAccentDark = mixHex(uiAccent, '#0f172a', 0.24);
      uiAccentSoft = mixHex(primary, '#ffffff', 0.9);
      uiAccentBorder = mixHex(readableOnWhite(primary), '#ffffff', 0.62);
      headerLine = `linear-gradient(90deg, ${deepBase} 0%, ${primary} 36%, ${midBright} 68%, ${crispEdge} 100%)`;
      cardMakerColor = readableMakerOnWhite(primary);
      cardDividerLine = `linear-gradient(90deg, ${deepBase} 0%, ${primary} 40%, ${midBright} 72%, ${crispEdge} 100%)`;
      heroStart = mixHex(primary, '#0b0f17', 0.72);
      heroEnd = mixHex(primary, '#0b0f17', 0.58);
      heroMid = mixHex(primary, '#0b0f17', 0.46);
      cardStart = heroStart;
      cardEnd = heroMid;
      summaryColor = resolved.summaryColor || readableOnWhite(primary);
    }
  } else if (finish === 'twotone' || finish === 'mirror') {
    // 2色テーマ（twotone / mirror・カスタム2色含む）共通の光反射ボタン自動生成ヘルパー
    const buildReflectiveTwoToneButton = ({
      basePrimary,
      baseAccent,
      baseFinish,
      presetId,
    }) => {
      const pYiq = getYiq(basePrimary);
      const pChroma = getChroma(basePrimary);
      const isLight = pYiq >= 200;
      const isH2 = presetId === 'h2_mirror_green';
      const isWhiteBlue = presetId === 'white_racing_blue';
      const isAurora = presetId === 'matte_yellowish_white_pearl';
      const isKawasakiLime = presetId === 'kawasaki_lime';

      if (isKawasakiLime) {
        // カワサキ ライムグリーン×エボニー：深みのあるレーシンググリーン地×エボニー暗部×鮮やかライム細部ハイライト
        return {
          bg: 'linear-gradient(135deg, #121a14 0%, #1e6b18 28%, #2e8a20 42%, #174913 64%, #24781a 86%, #121a14 100%)',
          text: '#ffffff',
          border: '1.5px solid #56bd22',
          shadow:
            '0 5px 16px rgba(18, 26, 20, 0.38), 0 2px 10px rgba(86, 189, 34, 0.24), inset 0 1px 0 rgba(102, 204, 42, 0.42)',
          textShadow: '0 1px 2px rgba(0, 0, 0, 0.65)',
          glintBg:
            'linear-gradient(90deg, transparent 0%, rgba(18, 26, 20, 0.65) 20%, rgba(255, 255, 255, 0.96) 50%, rgba(102, 204, 42, 0.72) 78%, transparent 100%)',
          glintShadow: '0 0 6px rgba(102, 204, 42, 0.48)',
        };
      }

      if (isAurora) {
        // マットイエローイッシュホワイトパール：シルク白パール光反射パネル × 左紫→右スカイブルーのオーロラ偏光枠
        return {
          bg: 'linear-gradient(135deg, #e7e5f2 0%, #faf9f5 24%, #ffffff 34%, #d3e5f3 56%, #ecf7fc 82%, #e1edf6 100%) padding-box, linear-gradient(135deg, #7367f0 0%, #26aef5 54%, #2cc2d8 100%) border-box',
          text: '#0c4a6e',
          border: '2px solid transparent',
          shadow:
            '0 6px 16px rgba(14, 165, 233, 0.22), 0 2px 8px rgba(115, 103, 240, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 -1px 0 rgba(148, 163, 184, 0.35)',
          textShadow: 'none',
          glintBg:
            'linear-gradient(90deg, transparent 0%, rgba(115, 103, 240, 0.5) 24%, rgba(255, 255, 255, 0.98) 50%, rgba(38, 174, 245, 0.6) 76%, transparent 100%)',
          glintShadow: '0 0 6px rgba(38, 174, 245, 0.48)',
        };
      }

      if (isLight) {
        // ライトベース（白・明色系）：グレー感を抑え、純白のクリア塗装に淡いアクセント色の陰影＋純白鏡面反射帯
        const lightBg = isWhiteBlue
          ? 'linear-gradient(135deg, #f3f7fe 0%, #fbfdff 22%, #ffffff 34%, #e5effd 56%, #f7faff 82%, #eef4fd 100%)'
          : `linear-gradient(135deg, ${mixHex(basePrimary, baseAccent, 0.06)} 0%, ${mixHex(basePrimary, '#ffffff', 0.88)} 22%, #ffffff 34%, ${mixHex(basePrimary, baseAccent, 0.12)} 56%, ${mixHex(basePrimary, '#ffffff', 0.85)} 82%, ${mixHex(basePrimary, baseAccent, 0.07)} 100%)`;
        const accDeep = mixHex(baseAccent, '#0b0f17', 0.22);
        const accSoft = mixHex(baseAccent, '#ffffff', 0.22);
        return {
          bg: lightBg,
          text: '#0f172a',
          border: `1.5px solid ${baseAccent}`,
          shadow: `0 4px 14px ${hexAlpha(baseAccent, 0.22)}, inset 0 1px 0 rgba(255, 255, 255, 0.98), inset 0 -1px 0 ${hexAlpha(baseAccent, 0.16)}`,
          textShadow: 'none',
          glintBg: isWhiteBlue
            ? 'linear-gradient(90deg, transparent 0%, rgba(29, 78, 216, 0.45) 24%, rgba(255, 255, 255, 0.98) 50%, rgba(14, 165, 233, 0.55) 76%, transparent 100%)'
            : `linear-gradient(90deg, transparent 0%, ${hexAlpha(accDeep, 0.48)} 24%, rgba(255, 255, 255, 0.98) 50%, ${hexAlpha(accSoft, 0.58)} 76%, transparent 100%)`,
          glintShadow: isWhiteBlue
            ? '0 0 6px rgba(30, 86, 217, 0.45)'
            : `0 0 6px ${hexAlpha(baseAccent, 0.45)}`,
        };
      }

      // ダーク・中間色ベース（H2 ミラーブラックおよびカスタム2色全般）：金属反射帯（26%〜35%・84%ハイライト／56%陰影）を自動生成
      const isH2Style = isH2 || baseFinish === 'mirror';
      const borderColor = isH2 ? '#00a859' : baseAccent;
      let darkBg = '';
      if (isH2) {
        // ボタンはピルの銀鏡シルバーより黒要素を強め、重厚感のある深い黒銀鏡に
        darkBg =
          'linear-gradient(135deg, #0b0f14 0%, #2d3542 26%, #4b5668 35%, #11161e 56%, #262f3c 84%, #0b0f14 100%)';
      } else {
        const edgeDark = mixHex(basePrimary, '#090d12', 0.28);
        const sheenLow = mixHex(basePrimary, '#ffffff', pYiq < 70 ? 0.26 : 0.2);
        const sheenPeak = mixHex(basePrimary, '#ffffff', pYiq < 70 ? 0.42 : 0.36);
        const midDeep = mixHex(basePrimary, '#090d12', 0.16);
        const tailSheen = mixHex(basePrimary, '#ffffff', pYiq < 70 ? 0.2 : 0.14);
        darkBg = `linear-gradient(135deg, ${edgeDark} 0%, ${sheenLow} 26%, ${sheenPeak} 35%, ${midDeep} 56%, ${tailSheen} 84%, ${edgeDark} 100%)`;
      }
      const needsDarkText = !isH2Style && pYiq >= 168;
      return {
        bg: darkBg,
        text: needsDarkText ? '#0f172a' : '#ffffff',
        border: `1.5px solid ${borderColor}`,
        shadow: isH2
          ? '0 4px 16px rgba(0, 168, 89, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.36)'
          : `0 4px 16px ${hexAlpha(borderColor, 0.34)}, inset 0 1px 0 rgba(255, 255, 255, 0.45)`,
        textShadow: needsDarkText ? 'none' : '0 1px 3px rgba(0, 0, 0, 0.75)',
        glintBg: isH2
          ? 'linear-gradient(90deg, transparent 0%, rgba(0, 168, 89, 0.5) 24%, rgba(255, 255, 255, 0.98) 50%, rgba(203, 213, 225, 0.7) 76%, transparent 100%)'
          : `linear-gradient(90deg, transparent 0%, ${hexAlpha(borderColor, 0.52)} 24%, rgba(255, 255, 255, 0.98) 50%, rgba(203, 213, 225, 0.68) 76%, transparent 100%)`,
        glintShadow: isH2
          ? '0 0 6px rgba(255, 255, 255, 0.4)'
          : `0 0 6px ${hexAlpha(borderColor, 0.42)}`,
      };
    };

    const isMirror = finish === 'mirror';
    const isMatteWhiteAurora = resolved.preset === 'matte_yellowish_white_pearl';
    const isLightBase = primaryYiq >= 200;
    const baseDarkEnd = resolved.darkEnd || mixHex(primary, '#1e293b', 0.28);
    const activeAccent = isMirror ? accentHighlight : accent;

    const reflectiveBtn = buildReflectiveTwoToneButton({
      basePrimary: primary,
      baseAccent: isMirror ? activeAccent : accent,
      baseFinish: finish,
      presetId: resolved.preset,
    });
    btnBg = reflectiveBtn.bg;
    btnText = reflectiveBtn.text;
    btnBorder = reflectiveBtn.border;
    btnShadow = reflectiveBtn.shadow;
    btnTextShadow = reflectiveBtn.textShadow;
    glintBg = reflectiveBtn.glintBg;
    glintShadow = reflectiveBtn.glintShadow;

    if (isMatteWhiteAurora) {
      // マットイエローイッシュホワイトパール専用：シルク白パール × 左:紫寄り→右:明るいスカイブルー〜アクアシアン
      barBg = 'linear-gradient(90deg, #7367f0 0%, #29a9f5 58%, #30c5d8 100%)';
      barBgActive = 'linear-gradient(90deg, #7c6ef2 0%, #26aef5 54%, #36cde0 100%)';
      barGlow = 'rgba(38, 174, 245, 0.56)';
      subtabBar = barBgActive;

      pillBorderIdle = 'rgba(14, 165, 233, 0.52)';
      pillBgIdle = 'linear-gradient(135deg, #f7f5fc 0%, #faf9f5 40%, #e7f6ff 100%)';
      pillTextIdle = '#0c4a6e';

      pillBorder = '#0ea5e9';
      pillBg = 'linear-gradient(135deg, #f4f1fc 0%, #faf9f5 36%, #dff4ff 100%)';
      pillText = '#0c4a6e';
      pillShadow =
        '0 0 0 3px rgba(14, 165, 233, 0.2), 0 4px 12px rgba(38, 174, 245, 0.22), inset 0 1px 0 #ffffff';

      pillUBg = 'linear-gradient(135deg, #f6f4fc 0%, #faf9f5 38%, #e4f6ff 100%)';
      pillUBorder = '#0ea5e9';
      pillUText = '#0c4a6e';
      pillUShadow =
        '0 3px 10px rgba(14, 165, 233, 0.2), 0 0 0 2px rgba(115, 103, 240, 0.14), inset 0 1px 0 #ffffff';

      cardAccent = '#26aef5';
      cardAccentBright = '#38d0e0';
      graphStroke = '#0288d1';
      graphFill = '#38bdf8';
      uiAccent = '#0288d1';
      uiAccentDark = '#0369a1';
      uiAccentSoft = '#ebf7ff';
      uiAccentBorder = '#7dd3fc';
      accentBg = 'linear-gradient(135deg, #685be0 0%, #1aa3ee 54%, #20b8cc 100%)';
      headerLine = 'linear-gradient(90deg, #7c6ef2 0%, #2aa7f5 52%, #34c7d8 86%, #dff7fc 100%)';
      cardMakerColor = '#0288d1';
      cardDividerLine = 'linear-gradient(90deg, #7367f0 0%, #4b83f2 28%, #26aef5 68%, #34c7d8 100%)';

      heroStart = '#fbfaf6';
      heroEnd = '#edf7ff';
      heroMid = '#e1f4fc';
      cardStart = '#111827';
      cardEnd = '#1e293b';
      summaryColor = '#0ea5e9';
    } else {
      // 2色ツートン／ミラー アンダーバー（斜め115deg 2色メタリック・レーシングストライプ）
      if (isMirror) {
        const isH2Mirror = resolved.preset === 'h2_mirror_green';
        const deepAccent = isH2Mirror ? '#007a40' : accent;
        const brightAccent = isH2Mirror ? '#10b981' : activeAccent;
        // 銀鏡シルバーピル上でくっきり際立つ「深いミラーブラック × 鮮やかなディープグリーン」
        barBg = `linear-gradient(115deg, #090d12 0%, #1f2937 37.5%, ${deepAccent} 38.5%, ${brightAccent} 100%)`;
        barBgActive = `linear-gradient(115deg, #090d12 0%, #1f2937 37.5%, ${deepAccent} 38.5%, ${brightAccent} 100%)`;
        barGlow = isH2Mirror ? 'rgba(16, 185, 129, 0.36)' : hexAlpha(brightAccent, 0.36);
      } else if (isLightBase) {
        const isWhiteRacingBlue = resolved.preset === 'white_racing_blue';
        const deepAccent = isWhiteRacingBlue ? '#0b2c7a' : mixHex(accent, '#091533', 0.38);
        const brightAccent = isWhiteRacingBlue ? '#1e56d9' : accent;
        const topSheenAccent = isWhiteRacingBlue ? '#3b82f6' : mixHex(accent, '#ffffff', 0.18);
        barBg = `linear-gradient(115deg, #94a3b8 0%, #cbd5e1 37.5%, ${deepAccent} 38.5%, ${brightAccent} 100%)`;
        barBgActive = `linear-gradient(115deg, #94a3b8 0%, #e2e8f0 37.5%, ${deepAccent} 38.5%, ${brightAccent} 74%, ${topSheenAccent} 100%)`;
        barGlow = hexAlpha(brightAccent, 0.58);
      } else if (resolved.preset === 'kawasaki_lime') {
        barBg = 'linear-gradient(115deg, #121a14 0%, #1e2a20 35.5%, #1e6b18 36.5%, #3d9916 100%)';
        barBgActive = 'linear-gradient(115deg, #121a14 0%, #1e2a20 35.5%, #1e6b18 36.5%, #3d9916 100%)';
        barGlow = 'rgba(86, 189, 34, 0.42)';
      } else {
        const leftMid = mixHex(primary, '#64748b', 0.28);
        barBg = `linear-gradient(115deg, ${primary} 0%, ${leftMid} 34.5%, ${accent} 35.5%, ${activeAccent} 100%)`;
        barBgActive = `linear-gradient(115deg, ${primary} 0%, ${mixHex(primary, '#64748b', 0.32)} 34.5%, ${accent} 35.5%, ${activeAccent} 100%)`;
        barGlow = hexAlpha(activeAccent, 0.68);
      }
      subtabBar = barBgActive;

      const lightIce = mixHex(accent, '#ffffff', 0.91);
      const isH2Mirror = isMirror && resolved.preset === 'h2_mirror_green';
      const mirrorBorderColor = isH2Mirror ? '#00a859' : activeAccent;
      // H2 選択ピルの銀鏡シルバー背景は完璧な現仕様をそのまま維持
      const mirrorBg = isH2Mirror
        ? 'linear-gradient(135deg, #161b22 0%, #4b5563 26%, #6e7b8f 35%, #1e2530 56%, #3d4859 84%, #161b22 100%)'
        : reflectiveBtn.bg;
      const mirrorShadow = isH2Mirror
        ? '0 4px 16px rgba(0, 168, 89, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.48)'
        : reflectiveBtn.shadow;

      pillBorderIdle = isMirror ? hexAlpha(mirrorBorderColor, 0.68) : hexAlpha(accent, 0.66);
      pillBgIdle = isLightBase
        ? `linear-gradient(180deg, #ffffff 0%, ${lightIce} 100%)`
        : `linear-gradient(135deg, ${hexAlpha(primary, 0.09)} 0%, ${hexAlpha(accent, 0.12)} 100%)`;
      pillTextIdle = isLightBase ? mixHex(accent, '#0f172a', 0.22) : '#11161b';

      pillBorder = isMirror ? mirrorBorderColor : accent;
      pillBg = isLightBase
        ? `linear-gradient(180deg, #ffffff 0%, ${lightIce} 100%)`
        : isMirror
          ? mirrorBg
          : `linear-gradient(135deg, ${primary} 0%, ${baseDarkEnd} 100%)`;
      pillText = isLightBase ? mixHex(accent, '#0f172a', 0.26) : primaryYiq >= 152 ? '#111827' : '#ffffff';
      pillTextShadow = isMirror ? '0 1px 3px rgba(0, 0, 0, 0.75)' : 'none';
      pillShadow = isLightBase
        ? `0 0 0 3px ${hexAlpha(accent, 0.2)}, 0 4px 12px ${hexAlpha(accent, 0.24)}, inset 0 1px 0 #ffffff`
        : isMirror
          ? mirrorShadow
          : `0 0 0 3px ${hexAlpha(activeAccent, 0.28)}, 0 4px 12px ${hexAlpha(primary, 0.42)}, inset 0 1px 0 rgba(255, 255, 255, 0.14)`;

      pillUBg = pillBg;
      pillUBorder = pillBorder;
      pillUText = pillText;
      pillUShadow = isLightBase
        ? `0 3px 10px ${hexAlpha(accent, 0.22)}, 0 0 0 2px ${hexAlpha(accent, 0.16)}, inset 0 1px 0 #ffffff`
        : isMirror
          ? mirrorShadow
          : `0 4px 12px ${hexAlpha(primary, 0.42)}, 0 0 0 2px ${hexAlpha(activeAccent, 0.28)}, inset 0 1px 0 rgba(255, 255, 255, 0.12)`;

      // 白・極明色アクセント（例: グランプリレッド×ホワイト）の場合は白背景上で溶けないよう primary を可読アクセントに採用
      const isAccentNearWhite = accentYiq >= 195 && primaryYiq < 190;
      const readableKeyColor = isAccentNearWhite ? primary : accent;

      cardAccent = readableKeyColor;
      cardAccentBright = isMirror ? accentHighlight : brightenForDark(readableKeyColor);
      graphStroke = readableOnWhite(readableKeyColor);
      graphFill = readableOnWhite(readableKeyColor);
      uiAccent = readableOnWhite(readableKeyColor);
      uiAccentDark = mixHex(uiAccent, '#0f172a', 0.22);
      uiAccentSoft = mixHex(readableKeyColor, '#ffffff', 0.91);
      uiAccentBorder = mixHex(readableOnWhite(readableKeyColor), '#ffffff', 0.6);
      headerLine = isMirror
        ? `linear-gradient(90deg, ${mixHex(baseDarkEnd, '#475569', 0.35)} 0%, ${accent} 32%, ${activeAccent} 78%, ${accent} 100%)`
        : `linear-gradient(90deg, ${isLightBase ? '#f8fafc' : primary} 0%, ${isLightBase ? '#e2e8f0' : primary} 35%, ${accent} 35%, ${accent} 100%)`;
      cardMakerColor = readableMakerOnWhite(readableKeyColor);
      cardDividerLine = isMirror
        ? `linear-gradient(90deg, ${primary} 0%, ${baseDarkEnd} 34%, ${accent} 62%, ${activeAccent} 100%)`
        : isLightBase
          ? `linear-gradient(90deg, #e2e8f0 0%, #cbd5e1 26%, ${accent} 56%, ${mixHex(accent, '#0f172a', 0.16)} 100%)`
          : `linear-gradient(90deg, ${primary} 0%, ${primary} 36%, ${isAccentNearWhite ? '#cbd5e1' : accent} 64%, ${isAccentNearWhite ? '#94a3b8' : accent} 100%)`;

      if (isLightBase) {
        heroStart = '#ffffff';
        heroEnd = lightIce;
        heroMid = mixHex(accent, '#ffffff', 0.84);
        cardStart = '#111827';
        cardEnd = '#1e293b';
      } else {
        // 非ライトツートン（ライムグリーン・イエロー等）でも大面積背景が原色ベタ塗りにならないようダークチャコール基調へ安全化
        heroStart = mixHex(primary, '#111820', 0.72);
        heroEnd = mixHex(baseDarkEnd, '#18212b', 0.62);
        heroMid = mixHex(primary, '#141c24', 0.66);
        cardStart = heroStart;
        cardEnd = heroEnd;
      }
      summaryColor = resolved.summaryColor || accent;
    }
  } else if (finish === 'matte') {
    // マット塗装エンジン：光を吸収する深いチャコール／フラットトーン＋サテン枠線＋乾いた影（光沢ハイライト完全除去）
    const hasDistinctAccent = accent !== primary && (accentChroma >= 12 || Math.abs(accentYiq - primaryYiq) >= 24);
    const rimColor = hasDistinctAccent ? accent : mixHex(primary, '#cbd5e1', 0.34);
    const isLightMatte = primaryYiq >= 158;
    const isDarkMatte = primaryYiq < 65;
    const matteBase = isDarkMatte ? '#1d2024' : primary;
    const satinTop = isDarkMatte ? '#25282d' : mixHex(primary, '#ffffff', isLightMatte ? 0.08 : 0.04);
    const satinBottom = isDarkMatte ? '#1b1d20' : mixHex(primary, '#07090d', isLightMatte ? 0.08 : 0.14);
    const readableRim = readableOnWhite(rimColor);

    btnBg = `linear-gradient(180deg, ${satinTop} 0%, ${matteBase} 55%, ${satinBottom} 100%)`;
    btnText = isLightMatte ? '#0f172a' : '#f8fafc';
    btnBorder = isLightMatte
      ? `1px solid ${mixHex(primary, '#0f172a', 0.45)}`
      : hasDistinctAccent
        ? `1px solid ${hexAlpha(rimColor, 0.72)}`
        : '1px solid rgba(255, 255, 255, 0.14)';
    btnShadow = '0 3px 8px rgba(0, 0, 0, 0.32)';
    btnTextShadow = 'none';

    barBg = hasDistinctAccent
      ? `linear-gradient(90deg, ${matteBase} 0%, ${matteBase} 66%, ${rimColor} 66%, ${rimColor} 100%)`
      : matteBase;
    barBgActive = hasDistinctAccent
      ? `linear-gradient(90deg, ${satinBottom} 0%, ${matteBase} 60%, ${rimColor} 100%)`
      : matteBase;
    barGlow = hexAlpha(hasDistinctAccent ? rimColor : matteBase, 0.24);
    subtabBar = barBgActive;

    pillBorderIdle = hexAlpha(hasDistinctAccent ? readableRim : primary, 0.52);
    pillBgIdle = `linear-gradient(180deg, ${hexAlpha(primary, 0.05)} 0%, ${hexAlpha(primary, 0.09)} 100%)`;
    pillTextIdle = '#1e293b';
    pillBorder = hasDistinctAccent ? hexAlpha(rimColor, 0.76) : 'rgba(255, 255, 255, 0.16)';
    pillBg = `linear-gradient(180deg, ${satinTop} 0%, ${matteBase} 58%, ${satinBottom} 100%)`;
    pillText = isLightMatte ? '#0f172a' : '#f8fafc';
    pillShadow = '0 2px 6px rgba(0, 0, 0, 0.26)';

    pillUBg = `linear-gradient(180deg, #ffffff 0%, ${hexAlpha(primary, 0.06)} 100%)`;
    pillUBorder = primary;
    pillUText = '#0f172a';
    pillUShadow = '0 2px 6px rgba(15, 23, 42, 0.12)';

    cardAccent = hasDistinctAccent ? rimColor : primary;
    cardAccentBright = brightenForDark(hasDistinctAccent ? rimColor : primary);
    graphStroke = readableOnWhite(primary);
    graphFill = readableOnWhite(primary);
    uiAccent = readableOnWhite(hasDistinctAccent && accentChroma >= 28 ? rimColor : primary);
    uiAccentDark = mixHex(uiAccent, '#0f172a', 0.22);
    uiAccentSoft = mixHex(primary, '#ffffff', 0.92);
    uiAccentBorder = hasDistinctAccent ? mixHex(readableRim, '#ffffff', 0.52) : mixHex(primary, '#ffffff', 0.62);
    headerLine = hasDistinctAccent
      ? `linear-gradient(90deg, ${satinBottom} 0%, ${primary} 48%, ${rimColor} 100%)`
      : primaryYiq < 70
        ? mixHex(primary, '#94a3b8', 0.36)
        : primary;
    cardMakerColor = readableMakerOnWhite(hasDistinctAccent && accentChroma >= 28 ? rimColor : primary);
    cardDividerLine = hasDistinctAccent
      ? `linear-gradient(90deg, ${satinBottom} 0%, ${primary} 52%, ${rimColor} 100%)`
      : primary;
    heroStart = mixHex(primary, '#0f172a', 0.36);
    heroEnd = mixHex(primary, '#0f172a', 0.24);
    heroMid = mixHex(primary, '#0f172a', 0.16);
    cardStart = heroStart;
    cardEnd = heroEnd;
    summaryColor = resolved.summaryColor || readableOnWhite(primary);
  } else {
    // グロス質感（デフォルト）：鮮やかなソリッド発色＋YIQ輝度による自動濃黒文字＆引き締め枠線
    const isBrightGloss = primaryYiq >= 150;
    const glossTop = mixHex(primary, '#ffffff', 0.08);
    const glossBottom = mixHex(primary, '#0f172a', 0.1);

    btnBg = `linear-gradient(180deg, ${glossTop} 0%, ${primary} 55%, ${glossBottom} 100%)`;
    btnText = isBrightGloss ? '#111827' : '#ffffff';
    btnBorder = isBrightGloss
      ? '1.5px solid #111827'
      : `1px solid ${hexAlpha('#ffffff', 0.18)}`;
    btnShadow = isBrightGloss
      ? `0 6px 18px ${hexAlpha(primary, 0.36)}, inset 0 1px 0 rgba(255, 255, 255, 0.42)`
      : `0 8px 22px ${hexAlpha(primary, 0.38)}, inset 0 1px 0 rgba(255, 255, 255, 0.2)`;

    barBg = primary;
    barBgActive = primary;
    barGlow = hexAlpha(primary, 0.62);

    pillBorderIdle = isBrightGloss ? hexAlpha(mixHex(primary, '#111827', 0.28), 0.72) : hexAlpha(primary, 0.58);
    pillBgIdle = hexAlpha(primary, isBrightGloss ? 0.14 : 0.1);
    pillTextIdle = '#111827';
    pillBorder = isBrightGloss ? '#111827' : primary;
    pillBg = isBrightGloss ? hexAlpha(primary, 0.28) : hexAlpha(primary, 0.19);
    pillText = isBrightGloss ? '#111827' : readableOnWhite(mixHex(primary, '#0f172a', 0.18));
    pillShadow = `0 0 0 3px ${hexAlpha(primary, isBrightGloss ? 0.3 : 0.22)}, 0 4px 12px ${hexAlpha(primary, 0.24)}`;

    pillUBg = hexAlpha(primary, isBrightGloss ? 0.14 : 0.08);
    pillUBorder = isBrightGloss ? '#111827' : '#0f172a';
    pillUText = '#111827';
    pillUShadow = `0 3px 10px ${hexAlpha(primary, 0.18)}, 0 0 0 2px ${hexAlpha(primary, 0.14)}`;

    cardAccent = primary;
    cardAccentBright = brightenForDark(primary);
    graphStroke = readableOnWhite(primary);
    graphFill = primary;
    uiAccent = readableOnWhite(primary);
    uiAccentDark = mixHex(uiAccent, '#0f172a', 0.2);
    uiAccentSoft = mixHex(primary, '#ffffff', 0.9);
    uiAccentBorder = mixHex(primary, '#ffffff', 0.62);
    headerLine = primaryYiq < 55 ? mixHex(primary, '#94a3b8', 0.32) : primary;
    cardMakerColor = readableMakerOnWhite(primary);
    cardDividerLine = `linear-gradient(90deg, ${primary} 0%, ${mixHex(primary, accent, 0.35)} 100%)`;

    heroStart = mixHex(primary, '#0b0f17', 0.78);
    heroEnd = mixHex(primary, '#0b0f17', 0.66);
    heroMid = mixHex(primary, '#0b0f17', 0.54);
    cardStart = heroStart;
    cardEnd = heroMid;
    summaryColor = resolved.summaryColor || primary;
  }

  // 全色共通「サマリー累計コストカード」用ダークベース安全トークン（白・黄・ライム等でも必ず高コントラスト）
  const summaryTintSource =
    primaryYiq >= 195 && accentChroma >= 24 ? accent : primary;
  const summaryHeroStart = mixHex('#171e26', summaryTintSource, 0.16);
  const summaryHeroEnd = mixHex('#232c37', summaryTintSource, 0.11);
  const summaryHeroLine = headerLine || `linear-gradient(90deg, ${cardAccent} 0%, ${cardAccentBright} 100%)`;
  const summaryHeroGlow = hexAlpha(
    getYiq(cardAccentBright) >= 100 ? cardAccentBright : cardAccent,
    0.22
  );
  const summaryHeroIcon = brightenForDark(
    accentChroma >= 24 && accentYiq >= 85 ? accent : cardAccentBright || cardAccent
  );
  const summaryTabBg =
    getYiq(uiAccent) >= 165 ? mixHex(uiAccent, '#0f172a', 0.34) : uiAccent;
  const summaryTabText = getYiq(summaryTabBg) >= 165 ? '#0f172a' : '#ffffff';

  // 白〜淡い背景上で使う専用高コントラスト色（WCAG 4.5:1 以上保証）
  const inkOnLightBase =
    resolved.preset === 'kawasaki_lime'
      ? '#1e6b18'
      : computeInkOnLight(uiAccent || cardAccent || primary);
  const inkOnLight = computeInkOnLight(inkOnLightBase);
  const inkOnLightSoft = hexAlpha(inkOnLight, 0.09);
  const inkOnLightBorder = hexAlpha(inkOnLight, 0.28);

  // 愛車ショーケース「スペック & 機構」黒帯＆シグネチャーバッジ用の塗装タイプ別トークン
  // （白文字との高いコントラストを常に維持しつつ、暗いベース層の奥から色と質感をさりげなく連動）
  const isAuroraGrad = resolved.preset === 'matte_yellowish_white_pearl';
  const isMagentaGrad = resolved.preset === 'r15_matte_pink';
  const isLightPlatinum =
    resolved.preset === 'pearl_white' ||
    (primaryYiq >= 220 && accentChroma < 22 && finish !== 'matte');
  let showcaseBandBg = `linear-gradient(145deg, ${summaryHeroStart} 0%, ${summaryHeroEnd} 100%)`;
  let showcaseBandShadow = 'inset 0 1px 0 rgba(255, 255, 255, 0.14)';
  let showcaseSigBg = `linear-gradient(135deg, ${summaryHeroStart} 0%, ${summaryHeroEnd} 100%)`;
  let showcaseSigBorder = 'rgba(255, 255, 255, 0.14)';
  let finalSummaryHeroBg = `linear-gradient(145deg, ${summaryHeroStart} 0%, ${summaryHeroEnd} 100%)`;
  let finalSummaryHeroLine = summaryHeroLine;
  let finalSummaryHeroAccent = cardAccentBright || cardAccent;
  let finalSummaryHeroGlow = summaryHeroGlow;
  let finalSummaryHeroIcon = summaryHeroIcon;

  if (isLightPlatinum) {
    // パールホワイト／プラチナ系：明るい真珠・白金プレート＋濃色文字のライト反転デザイン
    showcaseBandBg = 'linear-gradient(132deg, #ffffff 0%, #f5f7fa 44%, #e4eaf1 78%, #eef2f7 100%)';
    showcaseBandShadow = 'inset 0 1px 0 rgba(255, 255, 255, 0.95)';
    showcaseSigBg = 'linear-gradient(135deg, #f3f6fa 0%, #e4e9f0 56%, #dbe2eb 100%)';
    showcaseSigBorder = '#cbd5e1';
    finalSummaryHeroBg = 'linear-gradient(145deg, #ffffff 0%, #f4f7fb 48%, #e4eaf2 100%)';
    finalSummaryHeroLine = 'linear-gradient(90deg, #94a3b8 0%, #64748b 50%, #cbd5e1 100%)';
    finalSummaryHeroAccent = '#64748b';
    finalSummaryHeroGlow = 'rgba(100, 116, 139, 0.12)';
    finalSummaryHeroIcon = '#475569';
  } else if (resolved.preset === 'titanium_silver') {
    // チタンシルバー：クールなダークスチール／ガンメタリック調＋繊細なシルバー金属光沢＋白文字
    showcaseBandBg =
      'linear-gradient(128deg, transparent 0%, transparent 52%, rgba(226, 232, 240, 0.1) 58%, rgba(241, 245, 249, 0.16) 62%, rgba(226, 232, 240, 0.05) 68%, transparent 74%), linear-gradient(142deg, #27303d 0%, #374354 54%, #2c3542 100%)';
    showcaseBandShadow = 'inset 0 1px 0 rgba(255, 255, 255, 0.22)';
    showcaseSigBg = 'linear-gradient(138deg, #2b3442 0%, #3d4a5d 56%, #2f3947 100%)';
    showcaseSigBorder = 'rgba(203, 213, 225, 0.34)';
    finalSummaryHeroBg = 'linear-gradient(145deg, #252e3a 0%, #364253 56%, #2a3340 100%)';
    finalSummaryHeroLine = 'linear-gradient(90deg, #64748b 0%, #cbd5e1 52%, #94a3b8 100%)';
    finalSummaryHeroAccent = '#cbd5e1';
    finalSummaryHeroGlow = 'rgba(148, 163, 184, 0.22)';
    finalSummaryHeroIcon = '#cbd5e1';
  } else if (finish === 'mirror') {
    // 鏡面クリアコート黒＋下縁エメラルド照り返し（選択チップ・+給油ボタンと世界観を統一、斜めストライプ撤去）
    const isH2Mirror = resolved.preset === 'h2_mirror_green';
    const edgeHex = isH2Mirror ? '#00a859' : accentHighlight || accent || '#94a3b8';
    showcaseBandBg = `linear-gradient(to top, ${hexAlpha(edgeHex, 0.28)} 0%, ${hexAlpha(edgeHex, 0.11)} 18%, transparent 42%), linear-gradient(180deg, #1d2322 0%, #101414 48%, #070909 100%)`;
    showcaseBandShadow = 'inset 0 1px 0 rgba(255, 255, 255, 0.36), inset 0 -1px 0 rgba(0, 0, 0, 0.45)';
    showcaseSigBg =
      'linear-gradient(124deg, transparent 0%, transparent 35%, rgba(226, 232, 240, 0.14) 42%, rgba(248, 250, 252, 0.5) 47%, rgba(226, 232, 240, 0.12) 52.5%, transparent 59%), linear-gradient(140deg, #090b0e 0%, #13161b 100%)';
    showcaseSigBorder = hexAlpha(brightenForDark(accent || '#94a3b8'), 0.36);
  } else if (isAuroraGrad || isMagentaGrad) {
    const gStart = isAuroraGrad ? '#5b3fe0' : '#1f222a';
    const gEnd = isAuroraGrad ? '#0ea5e9' : '#c81d77';
    showcaseBandBg = `linear-gradient(132deg, ${hexAlpha(gStart, 0.3)} 0%, ${hexAlpha(gEnd, 0.24)} 100%), linear-gradient(145deg, #131822 0%, #1c2432 100%)`;
    showcaseBandShadow = 'inset 0 1px 0 rgba(255, 255, 255, 0.14)';
    showcaseSigBg = `linear-gradient(132deg, ${hexAlpha(gStart, 0.24)} 0%, ${hexAlpha(gEnd, 0.2)} 100%), linear-gradient(145deg, #141923 0%, #1d2534 100%)`;
    showcaseSigBorder = hexAlpha(gEnd, 0.3);
  } else if (finish === 'twotone') {
    const isLightBase = primaryYiq >= 165;
    const darkMain = isLightBase ? mixHex(accent, '#0f172a', 0.72) : mixHex(primary, '#0f172a', 0.74);
    const darkEnd = isLightBase ? mixHex(accent, '#162033', 0.62) : mixHex(accent || primary, '#141c24', 0.72);
    const subEdge = isLightBase ? 'rgba(255, 255, 255, 0.26)' : hexAlpha(brightenForDark(accent), 0.26);
    const subFill = isLightBase ? 'rgba(241, 245, 249, 0.14)' : hexAlpha(brightenForDark(accent), 0.15);
    showcaseBandBg = `linear-gradient(118deg, transparent 0%, transparent 66%, ${subEdge} 66.5%, ${subFill} 68%, rgba(255, 255, 255, 0.04) 100%), linear-gradient(145deg, ${darkMain} 0%, ${darkEnd} 100%)`;
    showcaseBandShadow = 'inset 0 1px 0 rgba(255, 255, 255, 0.14)';
    showcaseSigBg = `linear-gradient(118deg, transparent 0%, transparent 72%, ${subFill} 73%, transparent 100%), linear-gradient(145deg, ${darkMain} 0%, ${darkEnd} 100%)`;
    showcaseSigBorder = isLightBase ? 'rgba(226, 232, 240, 0.24)' : hexAlpha(brightenForDark(accent), 0.26);
  } else if (finish === 'matte') {
    const isDarkMatte = primaryYiq < 65;
    const mTop = isDarkMatte ? '#25282d' : mixHex(primary, '#1b1d20', 0.68);
    const mBot = isDarkMatte ? '#1b1d20' : mixHex(primary, '#15171a', 0.74);
    showcaseBandBg = `linear-gradient(180deg, ${mTop} 0%, ${mBot} 100%)`;
    showcaseBandShadow = 'none';
    showcaseSigBg = `linear-gradient(180deg, ${mTop} 0%, ${mBot} 100%)`;
    showcaseSigBorder = 'rgba(255, 255, 255, 0.14)';
  } else {
    // metallic / gloss / pearl（艶あり単色・メタリック）
    const mDark1 = mixHex(primary, '#0c1220', 0.68);
    const mDark2 = mixHex(accent || primary, '#111a2e', 0.62);
    const mGlow = hexAlpha(brightenForDark(primary), 0.2);
    showcaseBandBg = `radial-gradient(circle at 82% 18%, ${mGlow} 0%, transparent 58%), linear-gradient(140deg, ${mDark1} 0%, ${mDark2} 100%)`;
    showcaseBandShadow = 'inset 0 1px 0 rgba(255, 255, 255, 0.18)';
    showcaseSigBg = `linear-gradient(140deg, ${mDark1} 0%, ${mDark2} 100%)`;
    showcaseSigBorder = hexAlpha(brightenForDark(primary), 0.24);
  }

  return {
    resolved,
    isLightHero,
    isLightPlatinum,
    finish,
    summaryColor,
    cssVars: {
      // 白背景専用高コントラスト保護トークン（全プリセット・カスタム色共通）
      '--theme-ink-on-light': inkOnLight,
      '--theme-ink-on-light-soft': inkOnLightSoft,
      '--theme-ink-on-light-border': inkOnLightBorder,
      // 愛車ショーケース黒帯・シグネチャーバッジ専用（塗装タイプ別）
      '--showcase-band-bg': showcaseBandBg,
      '--showcase-band-shadow': showcaseBandShadow,
      '--showcase-sig-bg': showcaseSigBg,
      '--showcase-sig-border': showcaseSigBorder,
      // サマリー累計コストカード専用（通常はダーク構造／パールホワイトは白金ライト反転）
      '--summary-hero-bg': finalSummaryHeroBg,
      '--summary-hero-line': finalSummaryHeroLine,
      '--summary-hero-accent': finalSummaryHeroAccent,
      '--summary-hero-glow': finalSummaryHeroGlow,
      '--summary-hero-icon': finalSummaryHeroIcon,
      '--summary-hero-tab-bg': summaryTabBg,
      '--summary-hero-tab-text': summaryTabText,
      // 新規仕様の動的テーマトークン（:root & コンポーネント共通）
      '--v-btn-bg': btnBg,
      '--v-btn-text': btnText,
      '--v-btn-border': btnBorder,
      '--v-btn-shadow': btnShadow,
      '--v-btn-text-shadow': btnTextShadow,
      '--v-pill-text-shadow': pillTextShadow,
      '--v-glint-bg': glintBg,
      '--v-glint-shadow': glintShadow,
      '--v-bar-bg': barBg,
      '--v-bar-bg-active': barBgActive,
      '--v-bar-glow': barGlow,
      '--v-subtab-bar': subtabBar || inkOnLight,
      '--v-pill-border': pillBorder,
      '--v-pill-border-idle': pillBorderIdle,
      '--v-pill-bg': pillBg,
      '--v-pill-bg-idle': pillBgIdle,
      '--v-pill-text': pillText,
      '--v-pill-text-idle': pillTextIdle,
      '--v-pill-shadow': pillShadow,
      '--v-pill-u-bg': pillUBg,
      '--v-pill-u-border': pillUBorder,
      '--v-pill-u-text': pillUText,
      '--v-pill-u-shadow': pillUShadow,
      '--v-card-accent': cardAccent,
      '--v-card-accent-bright': cardAccentBright,
      '--v-graph-stroke': graphStroke,
      '--v-graph-fill': graphFill,
      '--v-ui-accent': uiAccent,
      '--v-ui-accent-soft': uiAccentSoft,
      '--v-ui-accent-border': uiAccentBorder,
      '--v-accent-bg': accentBg || uiAccent,
      '--v-header-line': headerLine,
      '--card-maker-color': cardMakerColor,
      '--card-divider-line': cardDividerLine,
      // 明暗差の自動コントラスト保護トークン（全プリセット・カスタム色共通）
      '--theme-ink': btnText,
      '--theme-chart-stroke': readableOnWhite(graphStroke || uiAccent),
      '--theme-border-soft':
        primaryYiq < 60
          ? hexAlpha(brightenForDark(accent || primary), 0.32)
          : uiAccentBorder || hexAlpha(readableOnWhite(primary), 0.26),
      // 既存 CSS とのシームレス互換変数
      '--accent': uiAccent,
      '--accent-dark': uiAccentDark,
      '--accent-soft': uiAccentSoft,
      '--accent-border': uiAccentBorder,
      '--theme-ui-accent': uiAccent,
      '--theme-ui-accent-bright': cardAccentBright,
      '--theme-ui-accent-soft': uiAccentSoft,
      '--theme-ui-card-start': cardStart,
      '--theme-ui-card-end': cardEnd,
      '--bg-hero-start': heroStart,
      '--bg-hero-end': heroEnd,
      '--bg-hero-mid': heroMid,
      '--shadow-fab': btnShadow,
      '--focus-ring': hexAlpha(uiAccent, 0.2),
    },
  };
}

/**
 * 車両切り替えピル単体へ適用するインライン CSS 変数文字列を生成
 */
export function buildInlinePillStyleAttr(bikeOrInput) {
  const { cssVars } = computeVehicleThemeTokens(bikeOrInput);
  const keys = [
    '--v-pill-border',
    '--v-pill-border-idle',
    '--v-pill-bg',
    '--v-pill-bg-idle',
    '--v-pill-text',
    '--v-pill-text-idle',
    '--v-pill-shadow',
    '--v-pill-u-bg',
    '--v-pill-u-border',
    '--v-pill-u-text',
    '--v-pill-u-shadow',
    '--v-pill-text-shadow',
    '--v-bar-bg',
    '--v-bar-bg-active',
    '--v-bar-glow',
  ];
  return keys.map((k) => `${k}:${cssVars[k]}`).join(';');
}

/**
 * 車両管理ページの車両カード単体へ適用する個別カラー＆質感 CSS 変数文字列を生成
 */
export function buildManageCardStyleAttr(bikeOrInput) {
  const { cssVars } = computeVehicleThemeTokens(bikeOrInput);
  const keys = [
    '--card-maker-color',
    '--card-divider-line',
    '--v-btn-bg',
    '--v-btn-text',
    '--v-btn-border',
    '--v-btn-shadow',
    '--v-btn-text-shadow',
    '--v-glint-bg',
    '--v-glint-shadow',
    '--v-ui-accent',
    '--v-ui-accent-soft',
    '--v-ui-accent-border',
  ];
  return keys.map((k) => `${k}:${cssVars[k]}`).join(';');
}

/**
 * サマリー画面の比較チャート・凡例・車両別推移グラフで使う車両固有の描画色
 * - 白・銀・黄など明るいカラーは白背景でもくっきり視認できるトーンへ自動補正
 * - 車両管理タブ・ピルの象徴色と一致させる
 */
export function getVehicleSummaryChartColor(bikeOrInput) {
  const resolved = resolveBikeTheme(bikeOrInput);
  const pYiq = getYiq(resolved.primary);
  const pChroma = getChroma(resolved.primary);

  if (resolved.preset === 'pearl_white' || (resolved.finish === 'pearl' && pChroma < 24 && pYiq >= 195)) {
    return '#64748b';
  }
  if (resolved.preset === 'yamaha_blue') return '#1e56d9';
  if (resolved.preset === 'vivid_magenta') return '#d61b74';
  if (resolved.preset === 'h2_mirror_green') return '#008f4c';
  if (resolved.preset === 'white_racing_blue') return '#0057d9';
  if (resolved.preset === 'matte_yellowish_white_pearl') return '#0ea5e9';
  if (resolved.summaryColor && getYiq(resolved.summaryColor) < 190) {
    return resolved.summaryColor;
  }

  let candidate = resolved.primary;
  if (resolved.finish === 'twotone' || resolved.finish === 'mirror') {
    candidate = pYiq >= 195 ? resolved.accent : resolved.primary;
  }
  const cYiq = getYiq(candidate);
  const cChroma = getChroma(candidate);
  if (cChroma < 22 && cYiq >= 185) return '#64748b';
  if (cYiq >= 185) return mixHex(candidate, '#3b2004', 0.44);
  return candidate;
}

/**
 * サマリー画面「累計コスト・比較カード」用インラインスタイル
 * - 個別車両選択時は、対象車両のテーマ色を控えめに混ぜたダークグラデ＋上端/左端ラインを適用
 */
export function buildSummaryHeroStyleAttr(bike) {
  if (!bike) return '';
  const { cssVars } = computeVehicleThemeTokens(bike);
  const keys = [
    '--summary-hero-bg',
    '--summary-hero-line',
    '--summary-hero-accent',
    '--summary-hero-glow',
    '--summary-hero-icon',
    '--summary-hero-tab-bg',
    '--summary-hero-tab-text',
  ];
  return keys.map((k) => `${k}:${cssVars[k]}`).join(';') + ';';
}

/**
 * 旅詳細・旅一覧カードの紐づき車両テーマ用インラインスタイル（車両未設定時はスレートブルー）
 */
export function buildTripAccentStyleAttr(bike) {
  if (!bike) {
    return '--trip-accent-line:linear-gradient(90deg, #334155 0%, #3b82f6 100%);--v-subtab-bar:#3b82f6;--card-maker-color:#334155;--v-card-accent:#3b82f6;';
  }
  const { cssVars } = computeVehicleThemeTokens(bike);
  const keys = [
    '--v-subtab-bar',
    '--card-maker-color',
    '--v-card-accent',
    '--v-btn-bg',
    '--v-btn-text',
    '--v-btn-border',
    '--v-btn-shadow',
    '--v-btn-text-shadow',
    '--v-glint-bg',
    '--v-glint-shadow',
    '--v-ui-accent',
    '--v-ui-accent-soft',
    '--v-ui-accent-border',
    '--theme-ink',
    '--theme-chart-stroke',
    '--theme-border-soft',
  ];
  return `--trip-accent-line:${cssVars['--card-divider-line']};${keys.map((k) => `${k}:${cssVars[k]}`).join(';')};`;
}

/**
 * 後方互換ヘルパー：ID または bike オブジェクトからテーマメタを返す
 */
export function getThemeColorMeta(colorOrBike) {
  const resolved = resolveBikeTheme(colorOrBike);
  const tokens = computeVehicleThemeTokens(resolved);
  const presetObj = getPresetById(resolved.preset);
  return {
    id: resolved.preset || resolved.legacyId || 'custom',
    preset: resolved.preset,
    name: resolved.name,
    primary: resolved.primary,
    accent: tokens.cssVars['--accent'],
    accentDark: tokens.cssVars['--accent-dark'],
    accentSoft: tokens.cssVars['--accent-soft'],
    accentBorder: tokens.cssVars['--accent-border'],
    accentBright: tokens.cssVars['--v-card-accent-bright'],
    finish: resolved.finish,
    swatch: presetObj?.swatch || resolved.primary,
    swatchEnd:
      presetObj?.swatchEnd ||
      (resolved.finish === 'twotone' || resolved.finish === 'mirror'
        ? resolved.accent
        : resolved.finish === 'matte'
          ? resolved.primary
          : undefined),
    swatchBorder: presetObj?.swatchBorder || (resolved.finish === 'pearl' ? '#cbd5e1' : undefined),
    summaryColor: tokens.summaryColor,
    heroStart: tokens.cssVars['--bg-hero-start'],
    heroEnd: tokens.cssVars['--bg-hero-end'],
    heroMid: tokens.cssVars['--bg-hero-mid'],
    isLightHero: tokens.isLightHero,
    fabShadow: tokens.cssVars['--shadow-fab'],
    focusRing: tokens.cssVars['--focus-ring'],
  };
}

export const DEADLINE_PRESETS_BY_CURRENCY = {
  NTD: [
    '強制險（強制汽車責任保險）',
    '第三人責任險（任意險）',
    '超額責任險',
    '駕駛人傷害險',
    '排氣檢驗（排ガス点検）',
    '燃料費',
    '牌照稅',
    '定期保養・點檢',
  ],
  JPY: [
    '自賠責保険',
    '任意保険',
    '軽自動車税',
    '車検',
    '12ヶ月定期点検',
    'ロードサービス',
  ],
  OTHER: [
    'Insurance（保険）',
    'Road Tax / Registration（税金・登録）',
    'Inspection（定期点検・車検）',
    'Roadside Assistance',
  ],
};

export const CAR_DEADLINE_PRESETS_BY_CURRENCY = {
  JPY: [
    '車検・定期点検',
    '自動車税',
    '任意保険',
    '自賠責保険',
    'ロードサービス',
  ],
  NTD: [
    '強制險（強制汽車責任保險）',
    '第三人責任險（任意險）',
    '汽車定期檢驗（車検）',
    '牌照稅',
    '燃料費',
    '定期保養・點檢',
  ],
  OTHER: [
    'Insurance（保険）',
    'Vehicle Registration / Tax（登録・税金）',
    'Inspection（車検・点検）',
    'Roadside Assistance',
  ],
};

export function getDeadlinePresetsByCurrency(currency = 'JPY', vehicleType = 'bike') {
  const table =
    vehicleType === 'car' ? CAR_DEADLINE_PRESETS_BY_CURRENCY : DEADLINE_PRESETS_BY_CURRENCY;
  if (currency === 'NTD') return table.NTD;
  if (currency === 'JPY') return table.JPY;
  return table.OTHER;
}

export function getCoolingMeta(id) {
  return COOLING_TYPES.find((c) => c.id === id) || COOLING_TYPES[0];
}

export function getBikeCategoryMeta(id) {
  return (
    BIKE_CATEGORIES.find((c) => c.id === id) ||
    CAR_CATEGORIES.find((c) => c.id === id) ||
    BIKE_CATEGORIES[0]
  );
}

const COOLING_KNOWLEDGE = {
  liquid: {
    tips: [
      {
        title: '冷却水（クーラント）管理',
        detail: '2年または20,000kmを目安に交換。リザーバータンクの液量（LOWER〜UPPER）を月1回チェックしましょう。',
      },
      {
        title: 'ラジエーター＆水回り点検',
        detail: 'ラジエーターフィンの泥詰まり・潰れや、ホースバンド・ウォーターポンプ付近からの冷却水滲みを確認。',
      },
    ],
    recommended: [
      { name: '冷却水（クーラント）交換', interval_km: 20000 },
    ],
  },
  air: {
    tips: [
      {
        title: '空冷エンジンのオイル熱対策',
        detail: '油温が上がりやすくオイル劣化が早めです。1,000〜2,000kmの早めの交換と、窓／レベルゲージでの油量チェックが重要。',
      },
      {
        title: '冷却フィン・タペット点検',
        detail: 'シリンダーフィンの泥汚れ・オイル滲みを拭き取り放熱性を維持。エンジン異音が増えたらタペットクリアランスを点検。',
      },
    ],
    recommended: [
      { name: 'タペット点検・調整', interval_km: 10000 },
    ],
  },
};

const CATEGORY_KNOWLEDGE = {
  scooter: {
    tips: [
      {
        title: 'CVT駆動系（Vベルト・WR）',
        detail: 'Vベルト・ウェイトローラー・スライドピースは15,000〜20,000kmが交換目安。加速の谷や最高速低下が摩耗サインです。',
      },
      {
        title: 'ギアオイル（ファイナルギア）',
        detail: 'エンジンオイル交換2回に1回（約2,000〜3,000km）の同時交換が安心。容量が少なく劣化しやすい部位です。',
      },
      {
        title: 'エアフィルター＆駆動系フィルター',
        detail: '5,000kmごとに目詰まりをチェック。吸気抵抗が増えると燃費悪化や吹け上がり低下に直結します。',
      },
      {
        title: 'リアタイヤ＆ブレーキ摩耗',
        detail: 'エンジンが後輪側にあるためリア荷重が大きく、フロントよりリアタイヤ・リアブレーキの減りが早くなります。',
      },
    ],
    recommended: [
      { name: 'ギアオイル交換', interval_km: 2000 },
      { name: 'エアフィルター点検・交換', interval_km: 5000 },
      { name: 'スパークプラグ交換', interval_km: 10000 },
      { name: 'Vベルト・ウェイトローラー交換', interval_km: 15000 },
      { name: 'ブレーキフルード交換', interval_km: 15000 },
    ],
  },
  sport_naked: {
    tips: [
      {
        title: 'ドライブチェーン清掃・注油',
        detail: '500〜1,000kmごと（および雨天走行後）の清掃・注油・たるみ調整（25〜35mm目安）で駆動ロスと燃費が大幅に改善します。',
      },
      {
        title: 'スプロケット＆チェーン3点交換',
        detail: '15,000〜20,000kmで歯先の尖りや片伸びをチェック。交換時は前後スプロケ＋チェーンの同時交換が長持ちします。',
      },
      {
        title: 'ブレーキ＆フロントフォーク',
        detail: 'パッド残量（2mm以下で交換）とフルードの変色（2年毎交換）、フォークインナーチューブのオイル滲みを定期確認。',
      },
      {
        title: 'オイルフィルター同時交換',
        detail: 'オイル交換2回に1回（約6,000km）でフィルターも同時交換するとエンジン保護性能が安定します。',
      },
    ],
    recommended: [
      { name: 'チェーン清掃・注油・調整', interval_km: 1000 },
      { name: 'オイルフィルター交換', interval_km: 6000 },
      { name: 'スパークプラグ交換', interval_km: 10000 },
      { name: 'エアクリーナー点検・交換', interval_km: 15000 },
      { name: 'チェーン・スプロケット交換', interval_km: 20000 },
      { name: 'ブレーキフルード交換', interval_km: 15000 },
      { name: 'フロントフォークオイル交換', interval_km: 20000 },
    ],
  },
  tourer_adv: {
    tips: [
      {
        title: '積載時の空気圧＆プリロード',
        detail: 'パニアケースやキャンプ道具積載時は、指定空気圧の維持とリアプリロード調整で偏摩耗と直進安定性を確保。',
      },
      {
        title: '駆動系（チェーン／シャフト）',
        detail: 'チェーン車は1,000kmごとの注油（長距離旅は携帯ルブ推奨）、シャフト車は20,000kmごとにファイナルギアオイル交換。',
      },
      {
        title: 'バッテリー＆電装品管理',
        detail: 'グリップヒーターやフォグ・USB給電で負荷が高いため、バッテリー電圧低下や端子緩みを定期チェック。',
      },
      {
        title: 'ブレーキパッド＆フルード',
        detail: '車重と積載重量が大きいため、峠道の下り多用時はブレーキパッド残量とフルードの劣化を早めに確認しましょう。',
      },
    ],
    recommended: [
      { name: 'チェーン清掃・注油（または駆動点検）', interval_km: 1000 },
      { name: 'オイルフィルター交換', interval_km: 6000 },
      { name: 'エアフィルター点検・交換', interval_km: 12000 },
      { name: 'ブレーキフルード交換', interval_km: 15000 },
      { name: 'スパークプラグ交換', interval_km: 15000 },
      { name: 'チェーン・スプロケット交換', interval_km: 20000 },
    ],
  },
  cruiser: {
    tips: [
      {
        title: 'ベルト／シャフト駆動＆増し締め',
        detail: 'ベルト駆動は張り具合と石噛み・ひび割れ点検、シャフト車はデフオイル交換（20,000km目安）。振動で緩みやすいマフラー・ステップ周りも定期増し締め。',
      },
      {
        title: 'バッテリー電圧管理',
        detail: '大排気量ツイン等は始動時のクランキング負荷が大きいため、乗らない期間が続く場合は補充電が有効です。',
      },
      {
        title: 'リアタイヤ＆リアブレーキ',
        detail: 'リアブレーキ使用比率が高く車重もあるため、リアパッド残量とタイヤ中央のフラット摩耗に注意しましょう。',
      },
    ],
    recommended: [
      { name: '駆動系点検・各部増し締め', interval_km: 5000 },
      { name: 'オイルフィルター交換', interval_km: 6000 },
      { name: 'スパークプラグ交換', interval_km: 10000 },
      { name: 'エアフィルター点検・交換', interval_km: 15000 },
      { name: 'ブレーキフルード交換', interval_km: 15000 },
    ],
  },
  offroad_motard: {
    tips: [
      {
        title: 'エアフィルター洗浄・オイル塗布',
        detail: 'ダート・林道走行後は砂埃が詰まりやすいため、1,000〜2,000km（オフ走行毎）にスポンジ洗浄＆専用オイル塗布を推奨。',
      },
      {
        title: 'チェーン＆チェーンスライダー',
        detail: '泥噛みによる急激な摩耗を防ぐため500kmごとに洗浄・注油。スイングアーム保護のチェーンスライダー残量も要チェック。',
      },
      {
        title: 'スポーク張り＆リンクグリスアップ',
        detail: '衝撃でスポークが緩みやすいため打音チェックを実施。リアサスリンク周りのベアリングは定期的なグリスアップで固着防止。',
      },
    ],
    recommended: [
      { name: 'チェーン清掃・注油・張り調整', interval_km: 500 },
      { name: 'エアフィルター清掃・オイル塗布', interval_km: 2000 },
      { name: 'スポーク点検・各部増し締め', interval_km: 3000 },
      { name: 'スパークプラグ交換', interval_km: 8000 },
      { name: 'フォーク・リンクグリスアップ', interval_km: 10000 },
    ],
  },
  cub_business: {
    tips: [
      {
        title: 'チェーンケース内のたるみ点検',
        detail: 'フルカバーチェーンでも伸びや油切れは起きます。1,000〜2,000kmごとに点検窓から張り具合と注油を確認しましょう。',
      },
      {
        title: '遠心クラッチ＆オイル管理',
        detail: 'シフト操作の滑らかさはオイル鮮度に直結します。1,000〜2,000km目安のこまめなオイル交換が長寿命の秘訣です。',
      },
      {
        title: 'ドラムブレーキ＆タイヤ空気圧',
        detail: '前後ブレーキの遊び・ウェアインジケーター確認と、細いタイヤのパンク防止のため月1〜2回の空気圧チェックを推奨。',
      },
    ],
    recommended: [
      { name: 'チェーン注油・たるみ調整', interval_km: 1500 },
      { name: 'スパークプラグ交換', interval_km: 5000 },
      { name: 'エアフィルター交換', interval_km: 8000 },
      { name: 'ブレーキシュー点検・交換', interval_km: 15000 },
    ],
  },
  mini_other: {
    tips: [
      {
        title: '高回転常用によるオイル劣化対策',
        detail: '小排気量車は巡航回転数が高くオイルへの負担が大きいため、1,000〜2,000kmでの早めの交換がエンジン保護に効果的です。',
      },
      {
        title: '小径タイヤ空気圧＆チェーン管理',
        detail: 'タイヤのエア容量が小さく少し抜けるだけでハンドリングが悪化します。こまめな空気圧チェックとチェーン注油を心がけましょう。',
      },
    ],
    recommended: [
      { name: 'チェーン清掃・注油', interval_km: 1000 },
      { name: 'スパークプラグ交換', interval_km: 5000 },
      { name: 'エアフィルター点検・交換', interval_km: 8000 },
    ],
  },
};

const CAR_COMMON_KNOWLEDGE = {
  tips: [
    {
      title: 'エンジンオイル＆エレメント交換',
      detail: '街乗り・短距離走行が多い場合は5,000kmまたは6ヶ月ごとのオイル交換が安心。オイルエレメント（フィルター）はオイル交換2回に1回（約10,000km）が目安です。',
    },
    {
      title: 'タイヤローテーション＆空気圧',
      detail: '前輪と後輪で減り方が異なるため、5,000〜10,000kmごとに前後ローテーションするとタイヤ寿命と静粛性が大きく伸びます。空気圧は月1回チェック。',
    },
    {
      title: 'ワイパーゴム＆エアコンフィルター',
      detail: 'ワイパーゴムは拭きムラが出始めたら（目安1年／10,000km）、エアコンフィルターは1年／10,000〜15,000kmごとに交換すると視界と車内環境が快適です。',
    },
    {
      title: 'バッテリー＆ブレーキフルード（車検時）',
      detail: 'バッテリーは2〜3年（約30,000km）で電圧低下に注意。ブレーキフルードと冷却水（LLC）は車検（2年ごと）のタイミングで状態確認・交換しましょう。',
    },
  ],
  recommended: [
    { name: 'オイルエレメント（フィルター）交換', interval_km: 10000 },
    { name: 'タイヤローテーション', label: 'タイヤローテーション (5,000km)', interval_km: 5000 },
    { name: 'タイヤローテーション', label: 'タイヤローテーション (10,000km)', interval_km: 10000 },
    { name: 'ワイパーゴム交換', interval_km: 10000 },
    { name: 'エアコンフィルター交換', interval_km: 15000 },
    { name: 'エアクリーナー点検・交換', interval_km: 20000 },
    { name: 'バッテリー点検・交換', interval_km: 30000 },
    { name: 'ブレーキフルード交換', interval_km: 20000 },
  ],
};

const CAR_CATEGORY_KNOWLEDGE = {
  car_kei: {
    tips: [
      {
        title: '軽自動車の高回転＆ターボケア',
        detail: '排気量が小さく高回転を多用するため、オイル劣化が早めです。ターボ車は3,000〜5,000km、NA車でも5,000km以内の早めのオイル交換が長持ちの秘訣。',
      },
      {
        title: 'CVTフルード・補機ベルト点検',
        detail: '30,000〜40,000km目安でCVTフルード交換やファンベルトの鳴き・ひび割れを確認しておくと安心です。',
      },
    ],
    recommended: [
      { name: 'スパークプラグ点検・交換', interval_km: 30000 },
      { name: 'CVTフルード交換', interval_km: 40000 },
    ],
  },
  car_sedan_hatch: {
    tips: [
      {
        title: 'FF車特有のフロントタイヤ偏摩耗',
        detail: '駆動・操舵・制動が前輪に集中するためフロントタイヤが減りやすいです。5,000〜8,000kmごとのローテーションが効果的。',
      },
    ],
    recommended: [
      { name: 'AT / CVTフルード交換', interval_km: 40000 },
    ],
  },
  car_suv: {
    tips: [
      {
        title: '4WD・デフオイル＆大径タイヤ管理',
        detail: '車重が大きくタイヤ・ブレーキへの負荷が高めです。4WD車は30,000〜40,000kmごとにデフ・トランスファーオイルの点検交換を推奨。',
      },
    ],
    recommended: [
      { name: 'デフ・トランスファーオイル交換', interval_km: 40000 },
      { name: 'ブレーキパッド残量点検', interval_km: 15000 },
    ],
  },
  car_minivan: {
    tips: [
      {
        title: '車重によるタイヤ片減り＆スライドドア整備',
        detail: '多人数乗車・荷物積載が多くタイヤのショルダー偏摩耗やリアブレーキ負担が増えやすいです。定期的なローテーションとスライドドアレールの清掃・注油も有効。',
      },
    ],
    recommended: [
      { name: 'ブレーキパッド残量点検', interval_km: 15000 },
      { name: 'AT / CVTフルード交換', interval_km: 40000 },
    ],
  },
  car_sport: {
    tips: [
      {
        title: 'ミッション・デフオイル＆ブレーキ管理',
        detail: 'スポーツ走行や高負荷運転時は、エンジンオイル（3,000〜5,000km）に加えてミッション／デフオイル（20,000km）やブレーキフルードの熱劣化管理が重要です。',
      },
    ],
    recommended: [
      { name: 'ミッション・デフオイル交換', interval_km: 20000 },
      { name: 'ブレーキパッド・ローター点検', interval_km: 10000 },
      { name: 'スパークプラグ交換', interval_km: 30000 },
    ],
  },
  car_hybrid_ev: {
    tips: [
      {
        title: '12V補機バッテリー＆電池冷却フィルター',
        detail: 'ハイブリッド車は12V補機バッテリーが突然上がりやすいため3〜4年での予防交換が安心。駆動用バッテリー冷却吸気口のフィルター清掃も定期的に行いましょう。',
      },
      {
        title: '回生ブレーキ特有のディスク錆チェック',
        detail: '回生ブレーキ主体でパッドが減りにくい反面、ローター表面が錆びやすいため定期点検時に引きずりや固着を確認。',
      },
    ],
    recommended: [
      { name: '電池冷却フィルター清掃', interval_km: 15000 },
      { name: '12V補機バッテリー点検・交換', interval_km: 30000 },
    ],
  },
  car_commercial: {
    tips: [
      {
        title: '積載走行によるシビアコンディション対策',
        detail: '商用利用・荷物積載が多い場合は、エンジンオイル（3,000〜5,000km）とリアブレーキ・タイヤ空気圧（規定荷重値）のこまめなチェックが重要です。',
      },
    ],
    recommended: [
      { name: 'デフ・ミッションオイル交換', interval_km: 30000 },
      { name: 'ブレーキパッド・シュー点検', interval_km: 15000 },
    ],
  },
};

/**
 * 車両（バイク／車）の冷却方式・カテゴリ・排気量に応じた「整備Tips」と「おすすめ消耗品リスト」を生成する
 */
export function getBikeCareRecommendations(bike) {
  const isCar = bike?.vehicle_type === 'car';
  const cooling = bike?.cooling_type || '';
  const category = bike?.bike_category || '';
  const cc = Number(bike?.displacement_cc) || 0;

  const tips = [];
  const recommendedMap = new Map();

  if (isCar) {
    // 車の場合は共通メンテTips＋車種カテゴリ別Tipsを常に提案可能
    const catKnowledge = category && CAR_CATEGORY_KNOWLEDGE[category] ? CAR_CATEGORY_KNOWLEDGE[category] : null;
    if (catKnowledge) {
      tips.push(...catKnowledge.tips);
    }
    tips.push(...CAR_COMMON_KNOWLEDGE.tips);

    for (const item of CAR_COMMON_KNOWLEDGE.recommended) {
      recommendedMap.set(`${item.name}::${item.interval_km}`, item);
    }
    if (catKnowledge) {
      for (const item of catKnowledge.recommended) {
        recommendedMap.set(`${item.name}::${item.interval_km}`, item);
      }
    }

    return {
      isCar: true,
      hasSelection: true, // 車は基本の車向け整備Tipsを標準表示（カテゴリ選択でさらに特化）
      coolingMeta: getCoolingMeta(''),
      categoryMeta: getBikeCategoryMeta(category),
      tips,
      recommendedTrackers: Array.from(recommendedMap.values()),
    };
  }

  if (cooling && COOLING_KNOWLEDGE[cooling]) {
    tips.push(...COOLING_KNOWLEDGE[cooling].tips);
    for (const item of COOLING_KNOWLEDGE[cooling].recommended) {
      recommendedMap.set(item.name, item);
    }
  }

  if (category && CATEGORY_KNOWLEDGE[category]) {
    tips.push(...CATEGORY_KNOWLEDGE[category].tips);
    for (const item of CATEGORY_KNOWLEDGE[category].recommended) {
      recommendedMap.set(item.name, item);
    }
  }

  if ((cooling || category) && cc > 0) {
    if (cc <= 125) {
      tips.push({
        title: `${cc}cc クラスのポイント`,
        detail: 'オイル規定量が少なく熱負荷が高いため、距離だけでなく3〜6ヶ月ごとの交換と、月1回のタイヤ空気圧チェックが燃費維持に効きます。',
      });
    } else if (cc <= 250) {
      tips.push({
        title: `${cc}cc クラスのポイント`,
        detail: '車検がない排気量帯のため、ブレーキフルード（2年毎）やタイヤのひび割れ・硬化は期限メモに登録して忘れず管理しましょう。',
      });
    } else {
      tips.push({
        title: `${cc}cc 中・大型クラスのポイント`,
        detail: '車重と出力に伴うブレーキ・タイヤ負担が大きくなります。車検・12ヶ月点検の期限管理と、パッド残量・タイヤ溝の定期点検が重要です。',
      });
    }
  }

  return {
    isCar: false,
    hasSelection: Boolean(cooling || category),
    coolingMeta: getCoolingMeta(cooling),
    categoryMeta: getBikeCategoryMeta(category),
    tips,
    recommendedTrackers: Array.from(recommendedMap.values()),
  };
}

/**
 * 消耗品トラッカー項目名から、対応するメンテナンスカテゴリ配列を自動判定する
 * （メンテナンス記録の「トラッカー自動連動」でカテゴリに応じた項目だけを表示するために使用）
 * @param {string} name
 * @returns {string[]}
 */
export function getTrackerMatchingCategories(name = '') {
  const n = String(name || '').toLowerCase();
  const cats = new Set();

  // タイヤ・足回り系
  if (/(タイヤ|ローテーション|スポーク|ホイール|空気圧|バルブ)/.test(n)) {
    cats.add('tire');
  }
  // ブレーキ系
  if (/(ブレーキ|パッド|シュー|ローター|キャリパー)/.test(n)) {
    cats.add('brake');
  }
  // オイルフィルター・エレメント系
  if (/(オイルエレメント|オイルフィルター|エレメント)/.test(n)) {
    cats.add('oil');
  }
  // ギア・デフ・ミッション・CVT/ATフルード系（オイル交換・駆動系どちらで記録しても表示）
  if (/(ギアオイル|デフ|ミッション|cvt|atフルード|at\s*\/\s*cvt)/.test(n)) {
    cats.add('oil');
    cats.add('chain_drive');
  }
  // フォークオイル系
  if (/(フォークオイル)/.test(n)) {
    cats.add('oil');
    cats.add('repair');
    cats.add('other');
  }
  // その他オイル系（エアフィルターオイル塗布等は除く）
  if (
    /(オイル)/.test(n) &&
    !/(エアフィルター|エアクリーナー|ギアオイル|フォークオイル|オイルフィルター|オイルエレメント)/.test(n)
  ) {
    cats.add('oil');
  }
  // チェーン・ベルト・駆動系
  if (/(チェーン|スプロケ|vベルト|ベルト|ウェイトローラー|駆動|クラッチ|シャフト|プーリー|スライドピース)/.test(n)) {
    cats.add('chain_drive');
  }
  // 洗車・外装・コーティング系
  if (/(洗車|コーティング|ワックス|外装|ボディ)/.test(n)) {
    cats.add('wash_condition');
  }
  // 冷却・吸気・点火・電装・ワイパー・車内フィルター等（その他・修理）
  if (/(プラグ|バッテリー|冷却水|クーラント|エアフィルター|エアクリーナー|エアコン|ワイパー|タペット|リンク|グリス|増し締め|電池冷却)/.test(n)) {
    cats.add('other');
    cats.add('repair');
  }

  // ユーザー独自の自由名称トラッカーは その他・修理・カスタム で表示
  if (cats.size === 0) {
    cats.add('other');
    cats.add('repair');
    cats.add('custom');
  }

  return Array.from(cats);
}

/**
 * 愛車ショーケース用：エンジン形式・駆動方式・特殊機構プリセットおよびカスタムパーツカテゴリ定義
 */
export const SHOWCASE_ENGINE_PRESETS = [
  '単気筒',
  '並列2気筒',
  'V型2気筒',
  '並列3気筒',
  '並列4気筒',
  'V型4気筒',
  '水平対向',
  '直列6気筒',
  'V型6気筒',
  'V型8気筒',
  'ロータリー',
  'EV・モーター',
];

export const SHOWCASE_TRANSMISSION_PRESETS = [
  '6速MT',
  '5速MT',
  'CVT / AT',
  'DCT / 自動MT',
];

export const SHOWCASE_DRIVE_TYPE_PRESETS = [
  'チェーン駆動',
  'シャフト駆動',
  'ベルト駆動',
  'FR',
  'MR / RR',
  'FF',
  '4WD / AWD',
];

export const SHOWCASE_DRIVETRAIN_PRESETS = [
  ...SHOWCASE_TRANSMISSION_PRESETS,
  ...SHOWCASE_DRIVE_TYPE_PRESETS,
];

export const SHOWCASE_SIGNATURE_KEYWORDS = [
  'スーパーチャージャー',
  'ターボ',
  'ツインターボ',
  'VVA',
  'VTEC',
  'クロスプレーン',
  'デスモドロミック',
  'ロータリー',
  'ハイブリッド',
];

export function isSignatureFeatureTag(tag = '') {
  const normalized = String(tag || '').trim().toLowerCase();
  if (!normalized) return false;
  return SHOWCASE_SIGNATURE_KEYWORDS.some((kw) => normalized.includes(kw.toLowerCase()));
}

export const SHOWCASE_SIGNATURE_PRESETS = [
  'スーパーチャージャー',
  'ターボ',
  'VVA',
  'VTEC',
  'クロスプレーン',
  'デスモドロミック',
  'ハイブリッド',
];

export const SHOWCASE_STANDARD_PRESETS = [
  '倒立フォーク',
  'クイックシフター',
  'ABS',
  'トラコン',
  'スリッパークラッチ',
  '電制スロットル',
  'フルLED',
  'スマートキー',
  'クルーズコントロール',
];

export const SHOWCASE_FEATURE_PRESETS = [
  ...SHOWCASE_SIGNATURE_PRESETS,
  ...SHOWCASE_STANDARD_PRESETS,
];

export const SHOWCASE_PART_CATEGORIES = [
  { id: 'exhaust', label: '吸排気' },
  { id: 'chassis', label: '足回り・タイヤ' },
  { id: 'electric', label: '電装・カメラ' },
  { id: 'exterior', label: '外装・快適装備' },
  { id: 'other', label: 'その他' },
];

export const SHOWCASE_PART_CATEGORY_MAP = Object.fromEntries(
  SHOWCASE_PART_CATEGORIES.map((c) => [c.id, c])
);

export function normalizeShowcaseProfile(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const specsSrc = src.specs && typeof src.specs === 'object' ? src.specs : {};
  const cleanNum = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const cleanDate = (v) => {
    const s = String(v || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };

  const cleanTagList = (arr, limit = 16) =>
    Array.isArray(arr)
      ? [...new Set(arr.map((t) => String(t || '').trim().slice(0, 24)).filter(Boolean))].slice(0, limit)
      : [];

  // 新形式（signature_tags / feature_tags）があればユーザー振り分けを優先
  // 旧形式（features 単一配列のみ）の場合は従来のキーワード判定で自動振り分けマイグレーション
  const hasExplicitSplit =
    Array.isArray(specsSrc.signature_tags) || Array.isArray(specsSrc.feature_tags);
  let signatureTags = [];
  let featureTags = [];

  if (hasExplicitSplit) {
    signatureTags = cleanTagList(specsSrc.signature_tags, 12);
    const sigSet = new Set(signatureTags);
    featureTags = cleanTagList(specsSrc.feature_tags, 16).filter((t) => !sigSet.has(t));
  } else {
    const legacyFeatures = cleanTagList(specsSrc.features, 20);
    for (const tag of legacyFeatures) {
      if (isSignatureFeatureTag(tag)) signatureTags.push(tag);
      else featureTags.push(tag);
    }
  }

  const combinedFeatures = [...new Set([...signatureTags, ...featureTags])];

  const customParts = [];
  if (Array.isArray(src.custom_parts)) {
    for (const p of src.custom_parts) {
      if (!p || typeof p !== 'object') continue;
      const name = String(p.name || '').trim().slice(0, 60);
      if (!name) continue;
      const cat = SHOWCASE_PART_CATEGORY_MAP[p.category] ? p.category : 'other';
      customParts.push({
        id: String(p.id || `part-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
        category: cat,
        name,
        installed_date: cleanDate(p.installed_date),
        memo: String(p.memo || '').trim().slice(0, 120),
      });
    }
  }

  const photoIds = Array.isArray(src.showcase_photo_ids)
    ? [...new Set(src.showcase_photo_ids.map((id) => String(id || '').trim()).filter(Boolean))].slice(0, 60)
    : [];
  const photoIdSet = new Set(photoIds);
  const pinnedPhotoIds = Array.isArray(src.pinned_photo_ids)
    ? [
        ...new Set(
          src.pinned_photo_ids
            .map((id) => String(id || '').trim())
            .filter((id) => Boolean(id) && photoIdSet.has(id))
        ),
      ].slice(0, 3)
    : [];

  const uploadedPhotos = [];
  const seenUp = new Set();
  if (Array.isArray(src.uploaded_photos)) {
    for (const item of src.uploaded_photos) {
      if (!item || typeof item !== 'object') continue;
      const path = String(item.path || '').trim();
      const uid = String(item.id || path).trim();
      if (!path || !uid || seenUp.has(uid)) continue;
      seenUp.add(uid);
      uploadedPhotos.push({
        id: uid,
        path,
        date: cleanDate(item.date),
        caption: String(item.caption || '').trim().slice(0, 60),
      });
    }
  }

  const photoPositions = {};
  if (src.photo_positions && typeof src.photo_positions === 'object' && !Array.isArray(src.photo_positions)) {
    for (const [rawKey, val] of Object.entries(src.photo_positions)) {
      const k = String(rawKey || '').trim();
      if (!k || !val || typeof val !== 'object') continue;
      const x = Number(val.x);
      const y = Number(val.y);
      const s = Number(val.scale);
      photoPositions[k] = {
        x: Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x))) : 50,
        y: Number.isFinite(y) ? Math.max(0, Math.min(100, Math.round(y))) : 50,
        scale: Number.isFinite(s) ? Math.max(1, Math.min(2.5, Number(s.toFixed(2)))) : 1,
      };
    }
  }

  const photoDates = {};
  if (src.photo_dates && typeof src.photo_dates === 'object' && !Array.isArray(src.photo_dates)) {
    for (const [rawKey, val] of Object.entries(src.photo_dates)) {
      const k = String(rawKey || '').trim();
      const d = cleanDate(val);
      if (k && d) photoDates[k] = d;
    }
  }

  // 旧 drivetrain 単一フィールドからの自動振り分け互換
  let transmission = String(specsSrc.transmission || '').trim().slice(0, 30);
  let driveType = String(specsSrc.drive_type || '').trim().slice(0, 30);
  const legacyDrivetrain = String(specsSrc.drivetrain || '').trim().slice(0, 60);
  if (!transmission && !driveType && legacyDrivetrain) {
    const parts = legacyDrivetrain.split(/\s*[·・,]\s*/).filter(Boolean);
    for (const part of parts) {
      if (/(mt|cvt|at|dct|速|オートマ|セミオート)/i.test(part) && !transmission) {
        transmission = part.slice(0, 30);
      } else if (/(チェーン|シャフト|ベルト|fr|mr|rr|ff|4wd|awd|2wd|駆動)/i.test(part) && !driveType) {
        driveType = part.slice(0, 30);
      } else if (!driveType) {
        driveType = part.slice(0, 30);
      }
    }
  }

  return {
    specs: {
      engine_type: String(specsSrc.engine_type || '').trim().slice(0, 30),
      transmission,
      drive_type: driveType,
      drivetrain: [transmission, driveType].filter(Boolean).join(' · ') || legacyDrivetrain,
      displacement_cc: cleanNum(specsSrc.displacement_cc),
      max_power_ps: cleanNum(specsSrc.max_power_ps),
      max_power_rpm: cleanNum(specsSrc.max_power_rpm),
      max_torque_nm: cleanNum(specsSrc.max_torque_nm),
      max_torque_rpm: cleanNum(specsSrc.max_torque_rpm),
      weight_kg: cleanNum(specsSrc.weight_kg),
      signature_tags: signatureTags,
      feature_tags: featureTags,
      features: combinedFeatures,
    },
    delivery_date: cleanDate(src.delivery_date),
    custom_parts: customParts,
    showcase_photo_ids: photoIds,
    pinned_photo_ids: pinnedPhotoIds,
    uploaded_photos: uploadedPhotos.slice(0, 300),
    photo_positions: photoPositions,
    photo_dates: photoDates,
    notes: String(src.notes || '').trim().slice(0, 600),
  };
}

export function hasShowcaseProfileData(profile) {
  const p = normalizeShowcaseProfile(profile);
  const s = p.specs;
  return Boolean(
    s.engine_type ||
      s.transmission ||
      s.drive_type ||
      s.drivetrain ||
      s.max_power_ps != null ||
      s.max_torque_nm != null ||
      s.weight_kg != null ||
      s.signature_tags.length > 0 ||
      s.feature_tags.length > 0 ||
      s.features.length > 0 ||
      p.delivery_date ||
      p.custom_parts.length > 0 ||
      p.showcase_photo_ids.length > 0 ||
      p.uploaded_photos.length > 0 ||
      p.notes
  );
}
