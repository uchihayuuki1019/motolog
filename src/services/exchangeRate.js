/**
 * 無料公開為替レート API 取得サービス（全対応外貨 -> JPY 一括取得）
 * - https://open.er-api.com/v6/latest/JPY をプライマリに使用し、TWD/USD/EUR/KRW/THB を一括更新
 * - オフライン時・APIエラー時は既存の手動設定レートへ安全にフォールバックする
 */

import {
  CURRENCIES,
  FOREIGN_CURRENCIES,
  formatRateToJpy,
  normalizeExchangeRates,
} from '../utils/currency.js';

const PROVIDERS = [
  {
    name: 'ExchangeRate-API (open.er-api.com)',
    url: 'https://open.er-api.com/v6/latest/JPY',
    extractRatesToJpy: (data) => {
      const ratesFromJpy = data?.rates;
      if (!ratesFromJpy || typeof ratesFromJpy !== 'object') return null;
      const out = {};
      for (const code of FOREIGN_CURRENCIES) {
        const apiCode = CURRENCIES[code].apiCode; // NTD -> TWD
        const perJpy = Number(ratesFromJpy[apiCode]);
        if (Number.isFinite(perJpy) && perJpy > 0) {
          out[code] = 1 / perJpy;
        }
      }
      return out;
    },
  },
  {
    name: 'FawazAhmed Currency API',
    url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/jpy.json',
    extractRatesToJpy: (data) => {
      const ratesFromJpy = data?.jpy;
      if (!ratesFromJpy || typeof ratesFromJpy !== 'object') return null;
      const out = {};
      for (const code of FOREIGN_CURRENCIES) {
        const apiKey = CURRENCIES[code].apiCode.toLowerCase(); // NTD -> twd
        const perJpy = Number(ratesFromJpy[apiKey]);
        if (Number.isFinite(perJpy) && perJpy > 0) {
          out[code] = 1 / perJpy;
        }
      }
      return out;
    },
  },
];

async function fetchWithTimeout(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function roundRate(val, code) {
  const factor = code === 'KRW' ? 100000 : 10000;
  return Math.round(val * factor) / factor;
}

/**
 * 全対応外貨（NTD / USD / EUR / KRW / THB）の対 JPY 最新レートを一括取得する
 * @param {Record<string, number>} fallbackRates 既存の保存レート
 */
export async function fetchLatestExchangeRatesToJpy(fallbackRates = {}) {
  const safeFallback = normalizeExchangeRates(fallbackRates);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      rates: safeFallback,
      source: 'manual',
      usedFallback: true,
      message: 'オフラインのため保存済みの為替レートを使用します',
    };
  }

  let lastError = null;
  for (const provider of PROVIDERS) {
    try {
      const data = await fetchWithTimeout(provider.url);
      const rawMap = provider.extractRatesToJpy(data);
      if (!rawMap) throw new Error('無効な為替レート形式');

      const nextRates = { ...safeFallback };
      let updatedCount = 0;
      for (const code of FOREIGN_CURRENCIES) {
        const val = Number(rawMap[code]);
        if (Number.isFinite(val) && val > 0.001 && val < 10000) {
          nextRates[code] = roundRate(val, code);
          updatedCount += 1;
        }
      }

      if (updatedCount >= 3) {
        const summaryText = `1 NTD=${formatRateToJpy(nextRates.NTD, 'NTD')}円 / 1 USD=${formatRateToJpy(nextRates.USD, 'USD')}円`;
        return {
          ok: true,
          rates: nextRates,
          rate: nextRates.NTD,
          source: 'api',
          provider: provider.name,
          updatedAt: new Date().toISOString(),
          usedFallback: false,
          message: `全${updatedCount}通貨の最新レートを更新しました（${summaryText} など）`,
        };
      }
      throw new Error('有効なレート件数が不足しています');
    } catch (err) {
      lastError = err;
    }
  }

  return {
    ok: false,
    rates: safeFallback,
    rate: safeFallback.NTD,
    source: 'manual',
    usedFallback: true,
    error: lastError?.message || 'API通信エラー',
    message: '為替APIに接続できなかったため、保存済みの手動設定レートを使用します',
  };
}

/**
 * 後方互換ラッパー（既存呼び出し向け）
 */
export async function fetchLatestNtdToJpyRate(fallbackRate) {
  return fetchLatestExchangeRatesToJpy({ NTD: fallbackRate });
}
