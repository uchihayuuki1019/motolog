/**
 * MotoLog 設定ファイル
 *
 * Supabase のプロジェクトを作成し、supabase/schema.sql を実行したあと、
 * 以下の SUPABASE_URL と SUPABASE_ANON_KEY をご自身の値に差し替えてください。
 *
 * ※ 初期状態（プレースホルダーのまま）でも「ローカルデモモード」として
 *    全機能の動作確認ができます。
 */
export const APP_CONFIG = {
  // Supabase プロジェクト URL
  SUPABASE_URL: 'https://okauftpnnkfagyuttbpq.supabase.co',

  // Supabase の Publishable key (sb_publishable_...) または anon public key (JWT)
  SUPABASE_ANON_KEY: 'sb_publishable_CDOKDGZXAlc4iUJEDyjXDg_Rboqa5IN',

  // メンテナンス写真の保存先バケット名（supabase/schema.sql と一致させること）
  STORAGE_BUCKET: 'maintenance-photos',

  // 為替レートの初期値（1 [外貨] = ○○ JPY）
  DEFAULT_NTD_TO_JPY_RATE: 4.70,
  DEFAULT_EXCHANGE_RATES_TO_JPY: {
    NTD: 4.70,
    USD: 152.00,
    EUR: 165.00,
    KRW: 0.1100,
    THB: 4.50,
  },
  DEFAULT_HOME_CURRENCIES: ['JPY'],

  // オイル交換の目安距離（km）※ゲージ表示に使用
  OIL_CHANGE_INTERVAL_KM: 3000,

  // 写真圧縮設定（将来の高画質プラン・原本保存へ拡張しやすいよう定数で一元管理）
  IMAGE_MAX_DIMENSION: 2048,       // 表示用メイン画像の長辺最大ピクセル数
  IMAGE_JPEG_QUALITY: 0.86,        // 表示用メイン画像の JPEG 品質 (0.0〜1.0)
  IMAGE_THUMB_MAX_DIMENSION: 480,  // 一覧・マップピン用サムネイルの長辺最大ピクセル数
  IMAGE_THUMB_JPEG_QUALITY: 0.80,  // サムネイルの JPEG 品質 (0.0〜1.0)
  IMAGE_AVATAR_MAX_DIMENSION: 512, // プロフィールアバターの長辺最大ピクセル数
  IMAGE_AVATAR_JPEG_QUALITY: 0.82, // プロフィールアバターの JPEG 品質 (0.0〜1.0)
  IMAGE_STORAGE_CACHE_CONTROL_IMMUTABLE: '31536000', // ユニーク名イミュータブル画像（1年）
  IMAGE_STORAGE_CACHE_CONTROL_MUTABLE: '3600',       // アバター等（安全側：1時間）

  // アプリ・規約バージョン（クローズドβ版）
  APP_VERSION: 'v127',
  POLICY_VERSION: 'v1.0',
  POLICY_UPDATED_AT: '2026-12-20',

  // フィードバック添付バケット・圧縮設定
  FEEDBACK_STORAGE_BUCKET: 'feedback-attachments',
  FEEDBACK_IMAGE_MAX_DIMENSION: 1440,
  FEEDBACK_IMAGE_JPEG_QUALITY: 0.82,

  // 署名付き URL キャッシュ設定（ブラウザキャッシュ再利用による Storage Egress 削減）
  SIGNED_URL_EXPIRES_IN_SECONDS: 86400,      // 署名付き URL 有効期限（24時間）
  SIGNED_URL_REFRESH_BUFFER_SECONDS: 1800,   // 再発行マージン（残り30分未満で再発行）
  SIGNED_URL_CACHE_KEY: 'motolog_signed_url_cache_v1',
  SIGNED_URL_CACHE_MAX_ENTRIES: 600,         // localStorage 容量肥大防止の上限件数
};

/**
 * Supabase の API キー（sb_publishable_... または従来の anon JWT）が有効か判定
 */
export function isValidSupabaseKey(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key || key.includes('YOUR_SUPABASE_ANON_KEY') || key.includes('YOUR_SUPABASE')) {
    return false;
  }
  // 新形式 Publishable Key（sb_publishable_...）または旧形式 JWT（eyJ...）や十分な長さのキーを許可
  return /^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key) || /^eyJ[A-Za-z0-9_-]+\./.test(key) || key.length >= 20;
}

/**
 * Supabase の接続情報が設定済みかどうかを判定
 */
export function isSupabaseConfigured() {
  const url = String(APP_CONFIG.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const hasValidUrl =
    Boolean(url) &&
    !url.includes('YOUR_SUPABASE_URL') &&
    /^https?:\/\/[^/\s]+/.test(url);

  return hasValidUrl && isValidSupabaseKey(APP_CONFIG.SUPABASE_ANON_KEY);
}
