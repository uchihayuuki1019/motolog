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
 * 車両ごとの 16 色テーマカラーパレット（実車バイクの定番色を網羅・シンプル＆高視認性設計）
 */
export const BIKE_THEME_COLORS = [
  {
    id: 'pearl_white',
    name: 'パールホワイト',
    swatch: '#f8fafc',
    swatchBorder: '#cbd5e1',
    accent: '#475569',
    accentDark: '#334155',
    accentSoft: '#f1f5f9',
    accentBorder: '#cbd5e1',
    heroStart: '#f8fafc',
    heroEnd: '#e2e8f0',
    heroMid: '#cbd5e1',
    isLightHero: true,
    fabShadow: 'rgba(71, 85, 105, 0.32)',
    focusRing: 'rgba(71, 85, 105, 0.18)',
  },
  {
    id: 'matte_black',
    name: 'マットブラック',
    swatch: '#383c44',
    accent: '#424750',
    accentDark: '#2c3037',
    accentSoft: '#f3f4f6',
    accentBorder: '#d1d5db',
    heroStart: '#282c32',
    heroEnd: '#373c44',
    heroMid: '#484e58',
    fabShadow: 'rgba(55, 60, 68, 0.34)',
    focusRing: 'rgba(66, 71, 80, 0.18)',
  },
  {
    id: 'silver',
    name: 'メタリックシルバー',
    swatch: '#94a3b8',
    accent: '#64748b',
    accentDark: '#475569',
    accentSoft: '#f1f5f9',
    accentBorder: '#cbd5e1',
    heroStart: '#1e293b',
    heroEnd: '#334155',
    heroMid: '#475569',
    fabShadow: 'rgba(100, 116, 139, 0.36)',
    focusRing: 'rgba(100, 116, 139, 0.18)',
  },
  {
    id: 'gunmetal',
    name: 'ガンメタリック',
    swatch: '#4b5563',
    accent: '#374151',
    accentDark: '#1f2937',
    accentSoft: '#f3f4f6',
    accentBorder: '#d1d5db',
    heroStart: '#111827',
    heroEnd: '#1f2937',
    heroMid: '#374151',
    fabShadow: 'rgba(55, 65, 81, 0.36)',
    focusRing: 'rgba(55, 65, 81, 0.18)',
  },
  {
    id: 'yamaha_blue',
    name: 'レーシングブルー',
    swatch: '#2563eb',
    accent: '#2563eb',
    accentDark: '#1d4ed8',
    accentSoft: '#eff6ff',
    accentBorder: '#bfdbfe',
    heroStart: '#0b1736',
    heroEnd: '#172554',
    heroMid: '#1e3a8a',
    fabShadow: 'rgba(37, 99, 235, 0.38)',
    focusRing: 'rgba(37, 99, 235, 0.16)',
  },
  {
    id: 'navy_blue',
    name: 'ディープネイビー',
    swatch: '#1e3a8a',
    accent: '#1e40af',
    accentDark: '#1e3a8a',
    accentSoft: '#eff6ff',
    accentBorder: '#bfdbfe',
    heroStart: '#0a1229',
    heroEnd: '#142042',
    heroMid: '#1e305e',
    fabShadow: 'rgba(30, 64, 175, 0.36)',
    focusRing: 'rgba(30, 64, 175, 0.16)',
  },
  {
    id: 'sky_blue',
    name: 'スカイブルー',
    swatch: '#0284c7',
    accent: '#0284c7',
    accentDark: '#0369a1',
    accentSoft: '#f0f9ff',
    accentBorder: '#bae6fd',
    heroStart: '#0a1e2e',
    heroEnd: '#0f2f47',
    heroMid: '#154363',
    fabShadow: 'rgba(2, 132, 199, 0.36)',
    focusRing: 'rgba(2, 132, 199, 0.16)',
  },
  {
    id: 'honda_red',
    name: 'レーシングレッド',
    swatch: '#dc2626',
    accent: '#dc2626',
    accentDark: '#b91c1c',
    accentSoft: '#fef2f2',
    accentBorder: '#fecaca',
    heroStart: '#230c10',
    heroEnd: '#3b1116',
    heroMid: '#5c1922',
    fabShadow: 'rgba(220, 38, 38, 0.36)',
    focusRing: 'rgba(220, 38, 38, 0.16)',
  },
  {
    id: 'crimson',
    name: 'ワインレッド',
    swatch: '#9f1239',
    accent: '#9f1239',
    accentDark: '#881337',
    accentSoft: '#fff1f2',
    accentBorder: '#fecdd3',
    heroStart: '#210a11',
    heroEnd: '#36101c',
    heroMid: '#52182b',
    fabShadow: 'rgba(159, 18, 57, 0.36)',
    focusRing: 'rgba(159, 18, 57, 0.16)',
  },
  {
    id: 'orange',
    name: 'レーシングオレンジ',
    swatch: '#f97316',
    accent: '#f97316',
    accentDark: '#ea580c',
    accentSoft: '#fff7ed',
    accentBorder: '#fed7aa',
    heroStart: '#0f172a',
    heroEnd: '#1e293b',
    heroMid: '#334155',
    fabShadow: 'rgba(249, 115, 22, 0.38)',
    focusRing: 'rgba(249, 115, 22, 0.16)',
  },
  {
    id: 'yellow',
    name: 'ストロボイエロー',
    swatch: '#eab308',
    accent: '#ca8a04',
    accentDark: '#a16207',
    accentSoft: '#fefce8',
    accentBorder: '#fef08a',
    heroStart: '#1f1909',
    heroEnd: '#33280d',
    heroMid: '#4a3a14',
    fabShadow: 'rgba(202, 138, 4, 0.36)',
    focusRing: 'rgba(202, 138, 4, 0.18)',
  },
  {
    id: 'gold',
    name: 'シャンパンゴールド',
    swatch: '#d97706',
    accent: '#b45309',
    accentDark: '#92400e',
    accentSoft: '#fffbeb',
    accentBorder: '#fde68a',
    heroStart: '#21180b',
    heroEnd: '#362712',
    heroMid: '#4f3a1a',
    fabShadow: 'rgba(180, 83, 9, 0.34)',
    focusRing: 'rgba(180, 83, 9, 0.16)',
  },
  {
    id: 'kawasaki_green',
    name: 'ライムグリーン',
    swatch: '#16a34a',
    accent: '#16a34a',
    accentDark: '#15803d',
    accentSoft: '#f0fdf4',
    accentBorder: '#bbf7d0',
    heroStart: '#0b2014',
    heroEnd: '#123320',
    heroMid: '#1a472d',
    fabShadow: 'rgba(22, 163, 74, 0.36)',
    focusRing: 'rgba(22, 163, 74, 0.16)',
  },
  {
    id: 'emerald',
    name: 'ダークグリーン',
    swatch: '#047857',
    accent: '#059669',
    accentDark: '#047857',
    accentSoft: '#ecfdf5',
    accentBorder: '#a7f3d0',
    heroStart: '#081f1a',
    heroEnd: '#0f332a',
    heroMid: '#164a3d',
    fabShadow: 'rgba(5, 150, 105, 0.36)',
    focusRing: 'rgba(5, 150, 105, 0.16)',
  },
  {
    id: 'brown',
    name: 'クラシックブラウン',
    swatch: '#78350f',
    accent: '#78350f',
    accentDark: '#5c280b',
    accentSoft: '#fef7ed',
    accentBorder: '#fed7aa',
    heroStart: '#1f120a',
    heroEnd: '#331d10',
    heroMid: '#4a2a17',
    fabShadow: 'rgba(120, 53, 15, 0.34)',
    focusRing: 'rgba(120, 53, 15, 0.16)',
  },
  {
    id: 'purple',
    name: 'ディープパープル',
    swatch: '#7c3aed',
    accent: '#7c3aed',
    accentDark: '#6d28d9',
    accentSoft: '#f5f3ff',
    accentBorder: '#ddd6fe',
    heroStart: '#1b1130',
    heroEnd: '#2c1b4d',
    heroMid: '#3e256e',
    fabShadow: 'rgba(124, 58, 237, 0.36)',
    focusRing: 'rgba(124, 58, 237, 0.16)',
  },
  {
    id: 'r25_white_blue',
    name: 'ホワイト×ブルー',
    swatch: '#ffffff',
    swatchEnd: '#2563eb',
    swatchBorder: '#cbd5e1',
    accent: '#2563eb',
    accentDark: '#1d4ed8',
    accentSoft: '#eff6ff',
    accentBorder: '#bfdbfe',
    heroStart: '#ffffff',
    heroEnd: '#eff6ff',
    heroMid: '#dbeafe',
    isLightHero: true,
    fabShadow: 'rgba(37, 99, 235, 0.34)',
    focusRing: 'rgba(37, 99, 235, 0.18)',
  },
  {
    id: 'r15_matte_pink',
    name: 'マットブラック×ピンク',
    swatch: '#30343c',
    swatchEnd: '#b83b6e',
    accent: '#b83b6e',
    accentDark: '#912a55',
    accentSoft: '#faf0f4',
    accentBorder: '#e8c4d3',
    heroStart: '#262930',
    heroEnd: '#343842',
    heroMid: '#434854',
    fabShadow: 'rgba(184, 59, 110, 0.34)',
    focusRing: 'rgba(184, 59, 110, 0.18)',
  },
  {
    id: 'h2_mirror_green',
    name: 'H2 ミラーブラック×ディープグリーン',
    swatch: '#11161b',
    swatchEnd: '#006b38',
    swatchBorder: '#1b222a',
    accent: '#006b38',
    accentBright: '#008f4c',
    accentDark: '#00522b',
    accentSoft: '#edf7f2',
    accentBorder: '#86cbb0',
    summaryColor: '#006b38',
    heroStart: '#11161b',
    heroEnd: '#161c22',
    heroMid: '#1b222a',
    fabShadow: 'rgba(0, 107, 56, 0.38)',
    focusRing: 'rgba(0, 143, 76, 0.24)',
  },
  {
    id: 'white_racing_blue',
    name: 'パールホワイト×レーシングブルー',
    swatch: '#ffffff',
    swatchEnd: '#0057d9',
    swatchBorder: '#cbd5e1',
    accent: '#0057d9',
    accentDark: '#0042a8',
    accentSoft: '#eaf2ff',
    accentBorder: '#93c5fd',
    summaryColor: '#0057d9',
    heroStart: '#ffffff',
    heroEnd: '#eaf2ff',
    heroMid: '#dbeafe',
    isLightHero: true,
    fabShadow: 'rgba(0, 87, 217, 0.34)',
    focusRing: 'rgba(0, 87, 217, 0.2)',
  },
];

// 旧カラーIDとの後方互換マッピング
const LEGACY_THEME_MAP = {
  suzuki_cyan: 'sky_blue',
  teal: 'sky_blue',
  indigo: 'navy_blue',
  magenta: 'crimson',
  bronze: 'gold',
  olive: 'emerald',
  slate: 'matte_black',
};

export function getThemeColorMeta(colorId) {
  const mappedId = LEGACY_THEME_MAP[colorId] || colorId;
  return (
    BIKE_THEME_COLORS.find((c) => c.id === mappedId) ||
    BIKE_THEME_COLORS.find((c) => c.id === 'orange') ||
    BIKE_THEME_COLORS[0]
  );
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
