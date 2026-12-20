import {
  convertCurrency,
  normalizeCurrencyCode,
  normalizeExchangeRates,
} from './currency.js';

/**
 * レンタル情報の単一／複数セッションを統一的に抽出し、新しい順（利用開始日降順）で返す
 * - 旧データ（sessions 配列未保持）でもトップレベル値から1件として自動復元する
 */
export function extractRentalSessions(rawRental) {
  const src = rawRental && typeof rawRental === 'object' ? rawRental : {};
  const cleanDate = (v) => {
    const s = String(v || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const cleanNum = (v) =>
    v !== '' && v != null && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : null;

  const normalizeOne = (item, fallbackId) => {
    const s = item && typeof item === 'object' ? item : {};
    const start_date = cleanDate(s.start_date);
    const end_date = cleanDate(s.end_date);
    let days = null;
    if (start_date && end_date) {
      const [sy, sm, sd] = start_date.split('-').map(Number);
      const [ey, em, ed] = end_date.split('-').map(Number);
      const diff = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000);
      if (diff >= 0) days = diff + 1;
    }
    const distance_mode = s.distance_mode === 'manual' ? 'manual' : 'odo';
    const start_odo = cleanNum(s.start_odo);
    const return_odo = cleanNum(s.return_odo);
    const manual_distance = cleanNum(s.manual_distance);
    const base_fee = cleanNum(s.base_fee) ?? 0;
    const shop_name = String(s.shop_name || '').trim();
    const memo = String(s.memo || '').trim();
    const distance =
      distance_mode === 'manual' && manual_distance != null
        ? manual_distance
        : start_odo != null && return_odo != null && return_odo >= start_odo
          ? return_odo - start_odo
          : 0;
    return {
      id: String(s.id || fallbackId).trim() || fallbackId,
      start_date,
      end_date,
      days,
      shop_name,
      base_fee,
      start_odo,
      return_odo,
      distance_mode,
      manual_distance,
      memo,
      distance,
    };
  };

  let list = [];
  if (Array.isArray(src.sessions)) {
    list = src.sessions
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => normalizeOne(item, `rs-${idx + 1}`));
  } else {
    const hasLegacy = Boolean(
      cleanDate(src.start_date) ||
        cleanDate(src.end_date) ||
        String(src.shop_name || '').trim() ||
        (cleanNum(src.base_fee) ?? 0) > 0 ||
        cleanNum(src.start_odo) != null ||
        cleanNum(src.return_odo) != null ||
        cleanNum(src.manual_distance) != null ||
        String(src.memo || '').trim()
    );
    if (hasLegacy) {
      list = [normalizeOne(src, 'rs-primary')];
    }
  }

  return list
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
}

/**
 * メンテナンス記録が「エンジンオイル交換トラッカー」の連動対象かを判定する。
 * - synced_trackers.engine_oil が boolean で明示されている場合（新形式）はその値を最優先する。
 * - 旧記録（engine_oil キー未保存）は後方互換として category === 'oil' を対象にするが、
 *   フロントフォークオイル・ギアオイル等の別オイル連動のみと判別できる記録は除外する。
 * @param {object} log
 * @returns {boolean}
 */
export function isEngineOilMaintenanceLog(log) {
  if (!log || typeof log !== 'object') return false;
  let raw = log.synced_trackers;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  if (raw && typeof raw === 'object' && typeof raw.engine_oil === 'boolean') {
    return raw.engine_oil;
  }

  // レガシー記録（engine_oil キー未保存）の後方互換判定
  if (log.category !== 'oil') return false;

  const details = String(log.details || '');
  if (/(エンジンオイル|エンジン\s*oil)/i.test(details)) {
    return true;
  }

  const trackerIds = Array.isArray(raw?.tracker_ids) ? raw.tracker_ids.filter(Boolean) : [];
  if (trackerIds.length > 0) {
    // 他の消耗品トラッカー（フロントフォークオイル交換・ギアオイル交換等）のみ連動していた旧記録
    return false;
  }

  if (/(フォークオイル|ギアオイル|デフオイル|ミッションオイル|cvt|atフルード|トランスファー)/i.test(details)) {
    return false;
  }

  return true;
}

/**
 * 任意の走行距離トラッカー（タイヤ・自由追加消耗品）の残り距離と進捗率を計算
 */
export function evaluateDistanceTracker(lastOdo, intervalKm, latestOdometer) {
  const hasLastOdo = lastOdo !== '' && lastOdo != null && Number.isFinite(Number(lastOdo));
  const hasInterval = intervalKm !== '' && intervalKm != null && Number(intervalKm) > 0;
  const current = Number(latestOdometer) || 0;

  if (!hasLastOdo) {
    return {
      hasLastOdo: false,
      hasInterval,
      traveled: null,
      remaining: null,
      progressPct: 0,
      status: 'none',
    };
  }

  const traveled = Math.max(0, current - Number(lastOdo));
  if (!hasInterval) {
    return {
      hasLastOdo: true,
      hasInterval: false,
      traveled,
      remaining: null,
      progressPct: 0,
      status: 'none',
    };
  }

  const interval = Number(intervalKm);
  const remaining = interval - traveled;
  const progressPct = Math.min(100, Math.round((traveled / interval) * 100));
  let status = 'ok';
  if (remaining <= 0) {
    status = 'due';
  } else if (traveled >= interval * 0.8) {
    status = 'warn';
  }

  return {
    hasLastOdo: true,
    hasInterval: true,
    traveled,
    remaining,
    interval,
    progressPct,
    status,
  };
}

/**
 * 期限日（YYYY-MM-DD）から今日までの残り日数を厳密に計算
 */
export function evaluateDeadlineCountdown(dueDateStr, now = new Date()) {
  const raw = String(dueDateStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) {
    return { valid: false, daysLeft: null, status: 'ok', label: '日付未設定' };
  }
  const dueUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const daysLeft = Math.round((dueUtc - todayUtc) / 86400000);

  let status = 'ok';
  let label = `あと ${daysLeft} 日`;
  if (daysLeft < 0) {
    status = 'expired';
    label = `期限切れ（${Math.abs(daysLeft)}日超過）`;
  } else if (daysLeft === 0) {
    status = 'expired';
    label = '本日期限';
  } else if (daysLeft <= 30) {
    status = 'soon';
    label = `あと ${daysLeft} 日`;
  }

  return { valid: true, daysLeft, status, label };
}

/**
 * 満タン法による燃費・統計・メンテナンス指標計算
 *
 * 仕様:
 * - 給油記録を odometer ASC, recorded_at ASC で並べて走査。
 * - 前回の満タン給油からの走行距離をもとに燃費 (km/L) と 1km あたりの燃料代を算出。
 * - 途中に非満タン給油（部分給油）がある場合は給油量・金額を合算し、次の満タン給油時にまとめて計算。
 * - 初回満タン給油は基準点（baseline）として扱い、2回目以降の満タン給油から正確に算出。
 */
export function calculateBikeStats(
  bike,
  allFuelLogs = [],
  allMaintenanceLogs = [],
  allTripLogs = []
) {
  const bikeFuel = allFuelLogs.filter((l) => l.bike_id === bike.id);
  const bikeMaint = allMaintenanceLogs.filter((l) => l.bike_id === bike.id);
  const bikeTrips = Array.isArray(allTripLogs)
    ? allTripLogs.filter((t) => t.bike_id === bike.id)
    : [];

  const hasValidOdo = (l) =>
    l && l.odometer !== '' && l.odometer != null && Number.isFinite(Number(l.odometer));

  // オドメーター昇順（ODO未入力は末尾、同値時は日時昇順、さらに作成日時昇順）
  const sortedFuel = [...bikeFuel].sort((a, b) => {
    const aHas = hasValidOdo(a);
    const bHas = hasValidOdo(b);
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aHas && bHas) {
      const odoDiff = Number(a.odometer) - Number(b.odometer);
      if (odoDiff !== 0) return odoDiff;
    }
    const timeDiff = new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime();
    if (timeDiff !== 0) return timeDiff;
    return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
  });

  let lastFullOdometer = null;
  let pendingLiters = 0;
  let pendingAmount = 0;
  let pendingCount = 0;

  let validDistanceTotal = 0;
  let validLitersTotal = 0;
  let validAmountTotal = 0;

  const calculatedFuelLogs = [];
  const chartPoints = [];

  for (const log of sortedFuel) {
    const hasOdo = hasValidOdo(log);
    const odo = hasOdo ? Number(log.odometer) : null;
    const liters = Number(log.liters);
    const amount = Number(log.amount);
    const isFull = Boolean(log.is_full_tank);

    const enriched = {
      ...log,
      odometer: odo,
      distance: null,
      effectiveLiters: liters,
      effectiveAmount: amount,
      kmPerLiter: null,
      costPerKm: null,
      unitPricePerLiter: liters > 0 ? amount / liters : null,
      calcStatus: hasOdo ? 'partial' : 'no_odo', // 'baseline' | 'calculated' | 'partial' | 'invalid' | 'no_odo'
      includesPartialCount: 0,
    };

    // ODO 未入力の給油記録（レンタル車等）は燃費計算・満タン連鎖・グラフには含めず、給油代・給油量のみ計上
    if (!hasOdo) {
      calculatedFuelLogs.push(enriched);
      continue;
    }

    if (isFull) {
      if (lastFullOdometer === null || (liters === 0 && pendingCount === 0)) {
        // 初回満タン、または 0L 満タン（満タン出発・計測再開の基準点）
        enriched.calcStatus = 'baseline';
        enriched.isZeroBaseline = liters === 0;
        lastFullOdometer = odo;
        pendingLiters = 0;
        pendingAmount = 0;
        pendingCount = 0;
      } else {
        const distance = odo - lastFullOdometer;
        const totalLiters = pendingLiters + liters;
        const totalAmount = pendingAmount + amount;

        if (distance > 0 && totalLiters > 0) {
          const kmPerLiter = distance / totalLiters;
          const costPerKm = totalAmount / distance;

          enriched.calcStatus = 'calculated';
          enriched.distance = distance;
          enriched.effectiveLiters = totalLiters;
          enriched.effectiveAmount = totalAmount;
          enriched.kmPerLiter = kmPerLiter;
          enriched.costPerKm = costPerKm;
          enriched.includesPartialCount = pendingCount;

          validDistanceTotal += distance;
          validLitersTotal += totalLiters;
          validAmountTotal += totalAmount;

          chartPoints.push({
            id: log.id,
            recorded_at: log.recorded_at,
            odometer: odo,
            kmPerLiter,
            costPerKm,
            distance,
            liters: totalLiters,
            amount: totalAmount,
          });
        } else {
          enriched.calcStatus = 'invalid';
        }

        lastFullOdometer = odo;
        pendingLiters = 0;
        pendingAmount = 0;
        pendingCount = 0;
      }
    } else {
      // 非満タン給油：基準点が既にあれば次回満タン時に合算する
      enriched.calcStatus = 'partial';
      if (lastFullOdometer !== null) {
        pendingLiters += liters;
        pendingAmount += amount;
        pendingCount += 1;
      }
    }

    calculatedFuelLogs.push(enriched);
  }

  // ローカル日付キー（YYYY-MM-DD）で同日判定し、同日内はオドメーター降順→作成日時降順にする
  const toLocalDayKey = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  // 一覧表示用（新しい順：日付降順→オドメーター降順→作成日時降順）
  const fuelLogsDesc = [...calculatedFuelLogs].sort((a, b) => {
    const dayCmp = toLocalDayKey(b.recorded_at).localeCompare(toLocalDayKey(a.recorded_at));
    if (dayCmp !== 0) return dayCmp;
    const odoA = hasValidOdo(a) ? Number(a.odometer) : -1;
    const odoB = hasValidOdo(b) ? Number(b.odometer) : -1;
    const odoDiff = odoB - odoA;
    if (odoDiff !== 0) return odoDiff;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  const maintLogsDesc = [...bikeMaint].sort((a, b) => {
    const dayCmp = toLocalDayKey(b.recorded_at).localeCompare(toLocalDayKey(a.recorded_at));
    if (dayCmp !== 0) return dayCmp;
    const odoDiff = Number(b.odometer) - Number(a.odometer);
    if (odoDiff !== 0) return odoDiff;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  // レンタル/代車情報
  const isRental = bike.ownership_type === 'rental';
  const rawRental = bike.rental_info && typeof bike.rental_info === 'object' ? bike.rental_info : {};
  const rentalSessions = extractRentalSessions(rawRental);
  const latestRental = rentalSessions[0] || null;
  const rentalStartOdo = latestRental ? latestRental.start_odo : null;
  const rentalReturnOdo = latestRental ? latestRental.return_odo : null;
  const rentalDistanceMode = latestRental ? latestRental.distance_mode : 'odo';
  const rentalManualDistance = latestRental ? latestRental.manual_distance : null;
  const rentalBaseFee = rentalSessions.reduce((sum, s) => sum + (Number(s.base_fee) || 0), 0);

  // 最新オドメーター（初期値、全給油、全メンテ、全レンタルODO、旅ログODOの最大値）
  const initialOdo = Number(bike.initial_odometer) || 0;
  let latestOdometer = initialOdo;
  for (const rs of rentalSessions) {
    if (rs.start_odo != null && rs.start_odo > latestOdometer) latestOdometer = rs.start_odo;
    if (rs.return_odo != null && rs.return_odo > latestOdometer) latestOdometer = rs.return_odo;
  }
  for (const f of bikeFuel) {
    if (hasValidOdo(f) && Number(f.odometer) > latestOdometer) latestOdometer = Number(f.odometer);
  }
  for (const m of bikeMaint) {
    if (Number(m.odometer) > latestOdometer) latestOdometer = Number(m.odometer);
  }
  for (const t of bikeTrips) {
    if (t.start_odo != null && Number(t.start_odo) > latestOdometer) {
      latestOdometer = Number(t.start_odo);
    }
    if (t.end_odo != null && Number(t.end_odo) > latestOdometer) {
      latestOdometer = Number(t.end_odo);
    }
  }

  const baseOdoForDistance = isRental && rentalStartOdo != null ? rentalStartOdo : initialOdo;
  const rentalDistance =
    rentalSessions.length > 1
      ? rentalSessions.reduce((sum, s) => sum + (Number(s.distance) || 0), 0)
      : rentalDistanceMode === 'manual' && rentalManualDistance != null
        ? rentalManualDistance
        : rentalStartOdo != null && rentalReturnOdo != null && rentalReturnOdo >= rentalStartOdo
          ? rentalReturnOdo - rentalStartOdo
          : Math.max(0, latestOdometer - baseOdoForDistance);
  const totalDistance = isRental ? rentalDistance : Math.max(0, latestOdometer - initialOdo);

  const rentalSummary = {
    start_date: latestRental ? latestRental.start_date : '',
    end_date: latestRental ? latestRental.end_date : '',
    days: latestRental ? latestRental.days : null,
    shop_name: latestRental ? latestRental.shop_name : '',
    base_fee: rentalBaseFee,
    start_odo: rentalStartOdo,
    return_odo: rentalReturnOdo,
    distance_mode: rentalDistanceMode,
    manual_distance: rentalManualDistance,
    memo: latestRental ? latestRental.memo : '',
    distance: rentalDistance,
    sessions: rentalSessions,
    count: rentalSessions.length,
  };
  const totalFuelCost = bikeFuel.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
  const totalFuelLiters = bikeFuel.reduce((sum, l) => sum + (Number(l.liters) || 0), 0);
  const customMaintLogs = bikeMaint.filter((l) => l.category === 'custom');
  const pureMaintLogs = bikeMaint.filter((l) => l.category !== 'custom');
  const totalCustomCost = customMaintLogs.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
  const totalPureMaintenanceCost = pureMaintLogs.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
  const totalMaintenanceCost = totalPureMaintenanceCost + totalCustomCost;

  const avgKmPerLiter = validLitersTotal > 0 ? validDistanceTotal / validLitersTotal : null;
  const avgCostPerKm = validDistanceTotal > 0 ? validAmountTotal / validDistanceTotal : null;
  const latestKmPerLiter = chartPoints.length > 0 ? chartPoints[chartPoints.length - 1].kmPerLiter : null;

  // 前回のエンジンオイル交換からの走行距離（トラッカー自動連動の選択を反映）
  const oilLogs = bikeMaint
    .filter((m) => isEngineOilMaintenanceLog(m))
    .sort((a, b) => {
      const odoDiff = Number(b.odometer) - Number(a.odometer);
      if (odoDiff !== 0) return odoDiff;
      return new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime();
    });

  const lastOilLog = oilLogs[0] || null;
  const distanceSinceLastOil = lastOilLog
    ? Math.max(0, latestOdometer - Number(lastOilLog.odometer))
    : null;
  const isCar = bike.vehicle_type === 'car';
  const lastOilFilterChanged = Boolean(lastOilLog?.oil_filter_changed);
  const recommendOilFilterNext = isCar && Boolean(lastOilLog) && !lastOilFilterChanged;

  // タイヤ管理評価（バイク: front/rear、車: all 4本共通 + note 補足）
  const rawTires = bike.tires_info && typeof bike.tires_info === 'object' ? bike.tires_info : {};
  const normalizeTire = (t) => {
    const brand = String(t?.brand || '').trim();
    const size = String(t?.size || '').trim();
    const installed_odo =
      t?.installed_odo !== '' && t?.installed_odo != null && Number.isFinite(Number(t.installed_odo))
        ? Number(t.installed_odo)
        : null;
    const interval_km =
      t?.interval_km !== '' && t?.interval_km != null && Number(t.interval_km) > 0
        ? Number(t.interval_km)
        : null;
    const hasAny = Boolean(brand) || Boolean(size) || installed_odo != null || interval_km != null;
    return {
      brand,
      size,
      installed_odo,
      interval_km,
      hasAny,
      tracker: evaluateDistanceTracker(installed_odo, interval_km, latestOdometer),
    };
  };
  const allSrc =
    rawTires.all &&
    (rawTires.all.brand || rawTires.all.size || rawTires.all.installed_odo != null || rawTires.all.interval_km != null)
      ? rawTires.all
      : isCar
        ? rawTires.front
        : null;
  const tires = {
    front: normalizeTire(rawTires.front),
    rear: normalizeTire(rawTires.rear),
    all: normalizeTire(allSrc),
    note: String(rawTires.note || '').trim(),
  };

  // 自由追加消耗品トラッカー評価
  const rawTrackers = Array.isArray(bike.custom_trackers) ? bike.custom_trackers : [];
  const customTrackers = rawTrackers
    .filter((item) => item && typeof item === 'object' && String(item.name || '').trim())
    .map((item) => ({
      id: String(item.id || ''),
      name: String(item.name || '').trim(),
      last_odo: Number(item.last_odo) || 0,
      interval_km: Number(item.interval_km) || 0,
      tracker: evaluateDistanceTracker(item.last_odo, item.interval_km, latestOdometer),
    }));

  // 保険・税金・点検 期限メモ（期限が近い順にソート）
  const rawDeadlines = Array.isArray(bike.deadlines) ? bike.deadlines : [];
  const deadlines = rawDeadlines
    .filter((item) => item && typeof item === 'object' && String(item.name || '').trim())
    .map((item) => ({
      id: String(item.id || ''),
      name: String(item.name || '').trim(),
      due_date: String(item.due_date || '').trim(),
      start_date: String(item.start_date || '').trim(),
      company: String(item.company || '').trim(),
      memo: String(item.memo || '').trim(),
      countdown: evaluateDeadlineCountdown(item.due_date),
    }))
    .sort((a, b) => {
      const da = a.countdown.daysLeft ?? 999999;
      const db = b.countdown.daysLeft ?? 999999;
      return da - db;
    });

  const urgentDeadlines = isRental
    ? []
    : deadlines.filter(
        (d) => d.countdown.status === 'expired' || d.countdown.status === 'soon'
      );

  return {
    bike,
    isRental,
    rentalSummary,
    fuelLogsDesc,
    maintLogsDesc,
    chartPoints,
    latestOdometer,
    totalDistance,
    totalFuelCost,
    totalFuelLiters,
    totalMaintenanceCost,
    totalPureMaintenanceCost,
    totalCustomCost,
    pureMaintCount: pureMaintLogs.length,
    customCount: customMaintLogs.length,
    totalRentalCost: rentalBaseFee,
    totalCombinedCost: isRental
      ? totalFuelCost + rentalBaseFee
      : totalFuelCost + totalMaintenanceCost,
    avgKmPerLiter,
    avgCostPerKm,
    latestKmPerLiter,
    lastOilLog,
    distanceSinceLastOil,
    lastOilFilterChanged,
    recommendOilFilterNext,
    tires,
    customTrackers,
    deadlines,
    urgentDeadlines,
  };
}

/**
 * 全体サマリー（指定した通貨フィルタの車両を抽出し、targetCurrency へ換算して合算）
 * - currencyFilter: null/'ALL'（全通貨） | 通貨コード文字列（単一通貨のみ） | 通貨コード配列（他通貨グループ）
 */
export function calculateOverallSummary(
  bikes = [],
  allFuelLogs = [],
  allMaintenanceLogs = [],
  targetCurrency = 'JPY',
  exchangeRatesToJpy = 4.7,
  ownershipFilter = 'owned',
  allTripLogs = [],
  currencyFilter = null
) {
  const isRentalMode = ownershipFilter === 'rental';
  const targetCode = normalizeCurrencyCode(targetCurrency, 'JPY');
  const ratesMap =
    typeof exchangeRatesToJpy === 'number'
      ? normalizeExchangeRates({ NTD: exchangeRatesToJpy })
      : normalizeExchangeRates(exchangeRatesToJpy);

  const allowedCurrencies =
    currencyFilter == null || currencyFilter === 'ALL'
      ? null
      : Array.isArray(currencyFilter)
        ? new Set(currencyFilter.map((c) => normalizeCurrencyCode(c)))
        : new Set([normalizeCurrencyCode(currencyFilter)]);

  const filteredBikes = bikes.filter((b) => {
    const matchOwnership = isRentalMode
      ? b.ownership_type === 'rental'
      : b.ownership_type !== 'rental';
    if (!matchOwnership) return false;
    if (!allowedCurrencies) return true;
    return allowedCurrencies.has(normalizeCurrencyCode(b.currency, 'JPY'));
  });

  let totalFuelConverted = 0;
  let totalSecondaryConverted = 0; // owned: メンテナンス代（維持費+カスタム費） / rental: レンタル基本料金
  let totalPureMaintConverted = 0;
  let totalCustomConverted = 0;
  let totalDistanceAll = 0;
  const includedCurrenciesSet = new Set();

  const perBike = filteredBikes.map((bike) => {
    const bikeCurr = normalizeCurrencyCode(bike.currency, 'JPY');
    includedCurrenciesSet.add(bikeCurr);
    const stats = calculateBikeStats(bike, allFuelLogs, allMaintenanceLogs, allTripLogs);
    const secondaryOriginal = isRentalMode
      ? stats.totalRentalCost
      : stats.totalMaintenanceCost;

    const fuelConverted = convertCurrency(
      stats.totalFuelCost,
      bikeCurr,
      targetCode,
      ratesMap
    );
    const pureMaintConverted = isRentalMode
      ? 0
      : convertCurrency(
          stats.totalPureMaintenanceCost,
          bikeCurr,
          targetCode,
          ratesMap
        );
    const customConverted = isRentalMode
      ? 0
      : convertCurrency(
          stats.totalCustomCost,
          bikeCurr,
          targetCode,
          ratesMap
        );
    const secondaryConverted = isRentalMode
      ? convertCurrency(secondaryOriginal, bikeCurr, targetCode, ratesMap)
      : pureMaintConverted + customConverted;
    const combinedConverted = fuelConverted + secondaryConverted;

    totalFuelConverted += fuelConverted;
    totalPureMaintConverted += pureMaintConverted;
    totalCustomConverted += customConverted;
    totalSecondaryConverted += secondaryConverted;
    totalDistanceAll += stats.totalDistance;

    return {
      bike,
      isRental: stats.isRental,
      rentalSummary: stats.rentalSummary,
      originalCurrency: bikeCurr,
      fuelOriginal: stats.totalFuelCost,
      maintOriginal: stats.totalMaintenanceCost,
      pureMaintOriginal: stats.totalPureMaintenanceCost,
      customOriginal: stats.totalCustomCost,
      rentalFeeOriginal: stats.totalRentalCost,
      secondaryOriginal,
      combinedOriginal: stats.totalFuelCost + secondaryOriginal,
      fuelConverted,
      maintConverted: isRentalMode ? 0 : secondaryConverted,
      pureMaintConverted,
      customConverted,
      rentalFeeConverted: isRentalMode ? secondaryConverted : 0,
      secondaryConverted,
      combinedConverted,
      totalDistance: stats.totalDistance,
      avgKmPerLiter: stats.avgKmPerLiter,
      fuelCount: stats.fuelLogsDesc.length,
      maintCount: stats.maintLogsDesc.length,
      pureMaintCount: stats.pureMaintCount,
      customCount: stats.customCount,
    };
  });

  return {
    ownershipFilter: isRentalMode ? 'rental' : 'owned',
    targetCurrency: targetCode,
    exchangeRates: ratesMap,
    ntdToJpyRate: ratesMap.NTD,
    includedCurrencies: Array.from(includedCurrenciesSet),
    totalFuelConverted,
    totalMaintenanceConverted: isRentalMode ? 0 : totalSecondaryConverted,
    totalPureMaintConverted: isRentalMode ? 0 : totalPureMaintConverted,
    totalCustomConverted: isRentalMode ? 0 : totalCustomConverted,
    totalRunningConverted: isRentalMode ? 0 : totalFuelConverted + totalPureMaintConverted,
    totalRentalFeeConverted: isRentalMode ? totalSecondaryConverted : 0,
    totalSecondaryConverted,
    totalCombinedConverted: totalFuelConverted + totalSecondaryConverted,
    totalDistanceAll,
    perBike,
  };
}

export function getSpotPhotoPaths(spot) {
  if (!spot || typeof spot !== 'object') return [];
  const list = [];
  const seen = new Set();
  if (Array.isArray(spot.photo_paths)) {
    for (const p of spot.photo_paths) {
      const clean = String(p || '').trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    }
  }
  const single = String(spot.photo_path || '').trim();
  if (single && !seen.has(single)) {
    list.unshift(single);
  }
  return list;
}

/**
 * 旅の諸経費カテゴリ定義（7カテゴリ・2グループ）
 * - 既存の 'toll' / 'parking' と完全互換を維持
 */
export const TRIP_EXPENSE_CATEGORIES = [
  {
    id: 'toll',
    label: '高速',
    fullLabel: '高速・有料道路',
    icon: '🛣️',
    group: 'transport',
    presets: ['高速道路（ETC）', '有料道路・スカイライン', '有料橋'],
    quickAmounts: {
      JPY: [300, 500, 1000, 1500, 3000],
      NTD: [50, 100, 200, 500],
      OTHER: [5, 10, 20, 50],
    },
  },
  {
    id: 'parking',
    label: '駐車',
    fullLabel: '駐車場代',
    icon: '🅿️',
    group: 'transport',
    presets: ['コインパーキング', '観光地・道の駅駐車場', '宿泊先駐車場'],
    quickAmounts: {
      JPY: [200, 300, 500, 800, 1000],
      NTD: [30, 50, 100, 200],
      OTHER: [2, 5, 10, 20],
    },
  },
  {
    id: 'ferry',
    label: 'フェリー',
    fullLabel: 'フェリー・航送',
    icon: '⛴️',
    group: 'transport',
    presets: ['フェリー乗船料', 'バイク・車航送料', '連絡船'],
    quickAmounts: {
      JPY: [1000, 2000, 3000, 5000, 10000],
      NTD: [100, 300, 500, 1000],
      OTHER: [10, 20, 50, 100],
    },
  },
  {
    id: 'lodging',
    label: '宿泊',
    fullLabel: '宿泊費',
    icon: '🏨',
    group: 'stay',
    presets: ['ホテル・旅館', 'キャンプ場利用料', 'ライダーハウス・民宿'],
    quickAmounts: {
      JPY: [5000, 8000, 10000, 15000, 20000],
      NTD: [1000, 2000, 3000, 5000],
      OTHER: [50, 100, 150, 250],
    },
  },
  {
    id: 'food',
    label: '食事',
    fullLabel: '食事・カフェ',
    icon: '🍽️',
    group: 'stay',
    presets: ['ランチ・ご当地グルメ', '夕食・居酒屋', 'カフェ・休憩・コンビニ'],
    quickAmounts: {
      JPY: [500, 1000, 1500, 2000, 3000],
      NTD: [100, 200, 300, 500],
      OTHER: [10, 20, 30, 50],
    },
  },
  {
    id: 'sightseeing',
    label: '観光',
    fullLabel: '観光・入場・温泉',
    icon: '🎟️',
    group: 'stay',
    presets: ['日帰り温泉・入浴料', '入場料・拝観料', 'ロープウェイ・アクティビティ'],
    quickAmounts: {
      JPY: [500, 1000, 1500, 2000, 3000],
      NTD: [100, 200, 300, 500],
      OTHER: [5, 10, 20, 30],
    },
  },
  {
    id: 'other',
    label: 'その他',
    fullLabel: 'その他・お土産',
    icon: '🛍️',
    group: 'stay',
    presets: ['お土産', 'コインロッカー・洗車', '備品・その他'],
    quickAmounts: {
      JPY: [500, 1000, 2000, 3000, 5000],
      NTD: [100, 200, 500, 1000],
      OTHER: [5, 10, 20, 50],
    },
  },
];

export const TRIP_EXPENSE_CATEGORY_MAP = Object.fromEntries(
  TRIP_EXPENSE_CATEGORIES.map((c) => [c.id, c])
);

export function normalizeTripExpenseType(raw) {
  const key = String(raw || '').trim();
  return TRIP_EXPENSE_CATEGORY_MAP[key] ? key : 'toll';
}

export function getTripExpenseQuickAmounts(categoryId, currency = 'JPY') {
  const meta = TRIP_EXPENSE_CATEGORY_MAP[normalizeTripExpenseType(categoryId)] || TRIP_EXPENSE_CATEGORIES[0];
  const code = normalizeCurrencyCode(currency);
  if (code === 'JPY') return meta.quickAmounts.JPY;
  if (code === 'NTD') return meta.quickAmounts.NTD;
  return meta.quickAmounts.OTHER;
}

export function normalizeSplitConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      id: 'trip-split-config',
      entry_type: 'split_config',
      members: [],
      include_fuel: true,
      fuel_paid_by: 'me',
      fuel_split_between: [],
      include_rental: true,
      rental_paid_by: 'me',
      rental_split_between: [],
      settled_keys: [],
    };
  }
  const seenIds = new Set();
  const members = [];
  if (Array.isArray(raw.members)) {
    for (const m of raw.members) {
      if (!m || typeof m !== 'object') continue;
      const id = String(m.id || '').trim();
      const name = String(m.name || '').trim();
      if (!id || !name || seenIds.has(id)) continue;
      seenIds.add(id);
      members.push({
        id,
        name: name.slice(0, 24),
        ...(m.is_self ? { is_self: true } : {}),
      });
    }
  }
  const cleanIdList = (arr) =>
    Array.isArray(arr)
      ? [...new Set(arr.map((v) => String(v || '').trim()).filter(Boolean))]
      : [];

  return {
    id: String(raw.id || 'trip-split-config'),
    entry_type: 'split_config',
    members,
    include_fuel: raw.include_fuel !== false,
    fuel_paid_by: String(raw.fuel_paid_by || members[0]?.id || 'me').trim(),
    fuel_split_between: cleanIdList(raw.fuel_split_between),
    include_rental: raw.include_rental !== false,
    rental_paid_by: String(raw.rental_paid_by || members[0]?.id || 'me').trim(),
    rental_split_between: cleanIdList(raw.rental_split_between),
    settled_keys: cleanIdList(raw.settled_keys),
  };
}

export const TRIP_MAP_STYLES = [
  'positron',
  'liberty',
  'bright',
  'fiord',
  'dark',
  'sepia',
  'monochrome',
  'satellite',
];
export const TRIP_ROUTE_PROFILES = ['motorcycle', 'motor_scooter', 'auto'];
const TRIP_WAYPOINT_SOURCES = ['exif', 'gmaps_dir', 'gmaps_place', 'manual'];

export function getDefaultRouteProfileForBike(bike) {
  if (!bike || typeof bike !== 'object') return 'motorcycle';
  if (bike.vehicle_type === 'car') return 'auto';
  const cc = Number(bike.displacement_cc);
  if (bike.bike_category === 'scooter' || (Number.isFinite(cc) && cc > 0 && cc <= 125)) {
    return 'motor_scooter';
  }
  return 'motorcycle';
}

export function computeHaversineKm(lat1, lng1, lat2, lng2) {
  const a1 = Number(lat1);
  const o1 = Number(lng1);
  const a2 = Number(lat2);
  const o2 = Number(lng2);
  if (![a1, o1, a2, o2].every(Number.isFinite)) return 0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371.0088;
  const dLat = toRad(a2 - a1);
  const dLng = toRad(o2 - o1);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(a1)) * Math.cos(toRad(a2)) * s2 * s2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
}

export function computeStraightRouteDistanceKm(waypoints = []) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) return null;
  let total = 0;
  for (let i = 1; i < waypoints.length; i += 1) {
    total += computeHaversineKm(
      waypoints[i - 1].lat,
      waypoints[i - 1].lng,
      waypoints[i].lat,
      waypoints[i].lng
    );
  }
  return Number(total.toFixed(2));
}

export function getWaypointPhotoIds(wp) {
  if (!wp || typeof wp !== 'object') return [];
  const list = [];
  const seen = new Set();
  if (Array.isArray(wp.photo_ids)) {
    for (const rawId of wp.photo_ids) {
      const id = String(rawId || '').trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        list.push(id);
      }
    }
  }
  const single = String(wp.photo_id || '').trim();
  if (single && !seen.has(single)) {
    seen.add(single);
    list.unshift(single);
  }
  return list.slice(0, 24);
}

export function normalizeTripWaypoint(raw, fallbackOrder = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;

  const kind = raw.kind === 'via' ? 'via' : 'spot';
  const source = TRIP_WAYPOINT_SOURCES.includes(raw.source) ? raw.source : 'manual';
  const orderNum = Number(raw.order);
  const id =
    String(raw.id || '').trim() ||
    `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${fallbackOrder}`;
  const photoIds = getWaypointPhotoIds(raw);

  const googleMapsUrl = String(raw.google_maps_url || '').trim().slice(0, 1000);

  return {
    id,
    order: Number.isFinite(orderNum) && orderNum >= 0 ? Math.floor(orderNum) : fallbackOrder,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    label: String(raw.label || '').trim().slice(0, 80),
    kind,
    photo_id: photoIds[0] || '',
    photo_ids: photoIds,
    taken_at: String(raw.taken_at || '').trim(),
    source,
    memo: String(raw.memo || '').trim().slice(0, 300),
    ...(googleMapsUrl ? { google_maps_url: googleMapsUrl } : {}),
  };
}

export function computeWaypointsSignature(waypoints = []) {
  if (!Array.isArray(waypoints) || waypoints.length === 0) return '';
  return waypoints
    .map((w) => `${Number(w.lat).toFixed(6)},${Number(w.lng).toFixed(6)},${w.kind === 'via' ? 'via' : 'spot'}`)
    .join('|');
}

export function isTripRouteDirty(routeData) {
  if (!routeData || typeof routeData !== 'object') return false;
  const wps = Array.isArray(routeData.waypoints) ? routeData.waypoints : [];
  if (wps.length < 2) return false;
  if (!routeData.route_geojson) return true;
  if (routeData.computed_waypoints_sig) {
    const curSig = computeWaypointsSignature(wps);
    if (curSig !== routeData.computed_waypoints_sig) return true;
    if (routeData.computed_profile && routeData.computed_profile !== routeData.route_profile) {
      return true;
    }
    if (
      typeof routeData.computed_avoid_highways === 'boolean' &&
      routeData.computed_avoid_highways !== Boolean(routeData.avoid_highways)
    ) {
      return true;
    }
    return false;
  }
  return Boolean(routeData.route_dirty);
}

export function normalizeTripRouteData(raw, bike = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawWaypoints = Array.isArray(src.waypoints) ? src.waypoints : [];
  const waypoints = rawWaypoints
    .map((wp, idx) => normalizeTripWaypoint(wp, idx))
    .filter(Boolean)
    .sort((a, b) => a.order - b.order)
    .map((wp, idx) => ({ ...wp, order: idx }));

  const rawGeo = src.route_geojson && typeof src.route_geojson === 'object' ? src.route_geojson : null;
  const route_geojson =
    rawGeo && (rawGeo.type === 'Feature' || rawGeo.type === 'FeatureCollection' || rawGeo.type === 'LineString' || rawGeo.type === 'MultiLineString')
      ? rawGeo
      : null;

  const defaultProfile = getDefaultRouteProfileForBike(bike);
  const route_profile = TRIP_ROUTE_PROFILES.includes(src.route_profile)
    ? src.route_profile
    : defaultProfile;
  const avoid_highways = Boolean(src.avoid_highways);

  const distRaw = src.route_distance_km;
  const route_distance_km =
    distRaw !== '' && distRaw != null && Number.isFinite(Number(distRaw))
      ? Math.max(0, Number(Number(distRaw).toFixed(2)))
      : null;

  const durRaw = src.route_duration_min;
  const route_duration_min =
    durRaw !== '' && durRaw != null && Number.isFinite(Number(durRaw))
      ? Math.max(0, Number(Number(durRaw).toFixed(1)))
      : null;

  const map_style = TRIP_MAP_STYLES.includes(src.map_style) ? src.map_style : 'positron';
  const keepGeo = waypoints.length >= 2 && Boolean(route_geojson);
  const computed_profile =
    keepGeo && TRIP_ROUTE_PROFILES.includes(src.computed_profile)
      ? src.computed_profile
      : null;
  const computed_avoid_highways =
    keepGeo && typeof src.computed_avoid_highways === 'boolean'
      ? src.computed_avoid_highways
      : null;
  const computed_waypoints_sig =
    keepGeo && typeof src.computed_waypoints_sig === 'string'
      ? src.computed_waypoints_sig.trim()
      : '';

  const normalized = {
    id: String(src.id || 'trip-route-meta'),
    entry_type: 'route_meta',
    waypoints,
    route_geojson: keepGeo ? route_geojson : null,
    route_profile,
    avoid_highways,
    route_distance_km: keepGeo ? route_distance_km : null,
    route_duration_min: keepGeo ? route_duration_min : null,
    map_style,
    computed_profile,
    computed_avoid_highways,
    computed_waypoints_sig,
    route_dirty: false,
  };
  normalized.route_dirty =
    waypoints.length >= 2
      ? computed_waypoints_sig
        ? isTripRouteDirty(normalized)
        : Boolean(src.route_dirty)
      : false;
  return normalized;
}

/**
 * ルート編集時に既存の道路沿いルート線（route_geojson）と前回計算条件を保持したまま
 * 編集中フィールド（waypoints / route_profile / avoid_highways）だけを更新する
 * - 元の計算済み条件へ戻した場合は isTripRouteDirty により未計算バッジが自動解消される
 * - 地点数が 2 地点未満になった場合のみ route_geojson をクリア
 */
export function markRouteDirtyKeepingGeoJson(currentRoute, patch = {}, { bike = null } = {}) {
  const base = normalizeTripRouteData(currentRoute, bike);
  const merged = { ...base, ...patch };
  const nextWps = Array.isArray(merged.waypoints) ? merged.waypoints : base.waypoints;
  if (nextWps.length < 2) {
    return normalizeTripRouteData(
      {
        ...merged,
        route_geojson: null,
        route_distance_km: null,
        route_duration_min: null,
        computed_profile: null,
        computed_avoid_highways: null,
        computed_waypoints_sig: '',
        route_dirty: false,
      },
      bike
    );
  }
  const hasSnapshot = Boolean(base.computed_waypoints_sig);
  return normalizeTripRouteData(
    {
      ...merged,
      // 旧データ（スナップショット未保存）で初回変更が加わった場合は変更前の条件をスナップショットとして凍結
      computed_profile: hasSnapshot ? base.computed_profile : base.route_geojson ? base.route_profile : null,
      computed_avoid_highways: hasSnapshot
        ? base.computed_avoid_highways
        : base.route_geojson
          ? Boolean(base.avoid_highways)
          : null,
      computed_waypoints_sig: hasSnapshot
        ? base.computed_waypoints_sig
        : base.route_geojson
          ? computeWaypointsSignature(base.waypoints)
          : '',
      route_dirty: true,
    },
    bike
  );
}

/**
 * 旅ルートへのピン追加の単一入口（第1弾：EXIF自動抽出・手動追加・未配置写真割当・通過点差し込み / 第2弾：URL展開取込をそのまま接続可能）
 */
export function addWaypointsToRoute(
  currentRoute,
  incomingWaypoints = [],
  { insertAt = null, sortByTakenAt = false, bike = null, clearRouteGeojson = false } = {}
) {
  const base = normalizeTripRouteData(currentRoute, bike);
  const list = Array.isArray(incomingWaypoints) ? incomingWaypoints : [incomingWaypoints];
  const existingPhotoIds = new Set(base.waypoints.flatMap((w) => getWaypointPhotoIds(w)));

  const validIncoming = [];
  for (let i = 0; i < list.length; i += 1) {
    const norm = normalizeTripWaypoint(list[i], base.waypoints.length + i);
    if (!norm) continue;
    const normPhotoIds = getWaypointPhotoIds(norm);
    if (normPhotoIds.length > 0 && normPhotoIds.every((pid) => existingPhotoIds.has(pid))) continue;
    for (const pid of normPhotoIds) existingPhotoIds.add(pid);
    validIncoming.push(norm);
  }

  if (validIncoming.length === 0) return base;

  let merged;
  if (typeof insertAt === 'number' && Number.isFinite(insertAt)) {
    const pos = Math.max(0, Math.min(base.waypoints.length, Math.floor(insertAt)));
    merged = [...base.waypoints.slice(0, pos), ...validIncoming, ...base.waypoints.slice(pos)];
  } else {
    merged = [...base.waypoints, ...validIncoming];
  }

  if (sortByTakenAt) {
    merged = merged
      .map((wp, idx) => ({ wp, idx }))
      .sort((a, b) => {
        const ta = a.wp.taken_at || '';
        const tb = b.wp.taken_at || '';
        if (ta && tb && ta !== tb) return ta.localeCompare(tb);
        if (ta && !tb) return -1;
        if (!ta && tb) return 1;
        return a.idx - b.idx;
      })
      .map((x) => x.wp);
  }

  const reindexed = merged.map((wp, idx) => ({ ...wp, order: idx }));
  const keepPrevGeo = !clearRouteGeojson && reindexed.length >= 2 && Boolean(base.route_geojson);
  const hasSnapshot = Boolean(base.computed_waypoints_sig);
  return normalizeTripRouteData(
    {
      ...base,
      waypoints: reindexed,
      route_geojson: keepPrevGeo ? base.route_geojson : null,
      route_distance_km: keepPrevGeo ? base.route_distance_km : null,
      route_duration_min: keepPrevGeo ? base.route_duration_min : null,
      computed_profile: keepPrevGeo
        ? hasSnapshot
          ? base.computed_profile
          : base.route_profile
        : null,
      computed_avoid_highways: keepPrevGeo
        ? hasSnapshot
          ? base.computed_avoid_highways
          : Boolean(base.avoid_highways)
        : null,
      computed_waypoints_sig: keepPrevGeo
        ? hasSnapshot
          ? base.computed_waypoints_sig
          : computeWaypointsSignature(base.waypoints)
        : '',
      route_dirty: reindexed.length >= 2,
    },
    bike
  );
}

/**
 * 既存の地点（スポット／通過点）を複製して末尾に追加する
 * - 緯度・経度・名前（同名）・種別・source・memo・google_maps_url を引き継ぎ、新しいユニーク ID を採番
 * - 紐付け写真（photo_id / photo_ids）と taken_at は複製しない（元スポットと元写真に一切影響しない）
 * - 既存の道路沿いルート線（route_geojson）は消さずに維持し、未計算フラグのみ立てる
 */
export function duplicateWaypointInRoute(currentRoute, wpId, { bike = null } = {}) {
  const base = normalizeTripRouteData(currentRoute, bike);
  const srcWp = base.waypoints.find((w) => w.id === wpId);
  if (!srcWp) return base;

  const existingIds = new Set(base.waypoints.map((w) => w.id));
  let nextId = `wp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  while (existingIds.has(nextId)) {
    nextId = `wp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  const duplicated = normalizeTripWaypoint(
    {
      id: nextId,
      order: base.waypoints.length,
      lat: srcWp.lat,
      lng: srcWp.lng,
      label: srcWp.label,
      kind: srcWp.kind,
      photo_id: '',
      photo_ids: [],
      taken_at: '',
      source: srcWp.source,
      memo: srcWp.memo,
      ...(srcWp.google_maps_url ? { google_maps_url: srcWp.google_maps_url } : {}),
    },
    base.waypoints.length
  );
  if (!duplicated) return base;

  const nextWaypoints = [...base.waypoints, duplicated].map((w, idx) => ({
    ...w,
    order: idx,
  }));
  return markRouteDirtyKeepingGeoJson(
    base,
    { waypoints: nextWaypoints },
    { bike }
  );
}

/**
 * 既存スポット（waypoint）に写真を複数枚紐付ける（1枚目を上書きせず追加・座標不変のため route_geojson キャッシュ維持）
 */
export function attachPhotoToWaypoint(currentRoute, waypointId, photoId, { bike = null } = {}) {
  const pid = String(photoId || '').trim();
  const base = normalizeTripRouteData(currentRoute, bike);
  if (!pid || !waypointId) return base;
  const nextWaypoints = base.waypoints.map((wp) => {
    const curIds = getWaypointPhotoIds(wp);
    if (wp.id === waypointId) {
      const merged = curIds.includes(pid) ? curIds : [...curIds, pid];
      return {
        ...wp,
        kind: 'spot',
        photo_id: merged[0] || '',
        photo_ids: merged,
      };
    }
    // 他スポットに既に紐付いていた場合は重複しないよう解除して移動
    if (curIds.includes(pid)) {
      const filtered = curIds.filter((x) => x !== pid);
      return {
        ...wp,
        photo_id: filtered[0] || '',
        photo_ids: filtered,
      };
    }
    return wp;
  });
  return normalizeTripRouteData({ ...base, waypoints: nextWaypoints }, bike);
}

/**
 * 既存スポット（waypoint）から指定の写真紐付けだけを解除して「未配置」に戻す（元写真データは削除しない）
 */
export function detachPhotoFromWaypoint(currentRoute, waypointId, photoId, { bike = null } = {}) {
  const pid = String(photoId || '').trim();
  const base = normalizeTripRouteData(currentRoute, bike);
  if (!pid || !waypointId) return base;
  const nextWaypoints = base.waypoints.map((wp) => {
    if (wp.id !== waypointId) return wp;
    const filtered = getWaypointPhotoIds(wp).filter((x) => x !== pid);
    return {
      ...wp,
      photo_id: filtered[0] || '',
      photo_ids: filtered,
    };
  });
  return normalizeTripRouteData({ ...base, waypoints: nextWaypoints }, bike);
}

/**
 * trip_logs.spots JSONB 配列から以下を綺麗に分離する
 * - spots: 立ち寄りスポット・写真投稿（スポット名なしの写真のみ投稿も許可）
 * - expenses: 逐一記録された旅の諸経費明細 (entry_type === 'expense')
 * - linkedFuels: 旅期間外の既存給油ログ連携 (entry_type === 'linked_fuel')
 * - tripOnlyFuels: 給油履歴に反映しない旅専用給油ログ (entry_type === 'trip_fuel')
 * - costOverrides: 上部タップで直接入力された合計金額の優先上書き (entry_type === 'cost_override')
 * - distanceMeta: ODO未記録時に直接入力された総走行距離 (entry_type === 'distance_meta')
 * - splitConfig: ワリカ風割り勘メンバー・対象・精算済み設定 (entry_type === 'split_config')
 */
export function splitTripSpotsAndExpenses(trip) {
  let raw = trip?.spots;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [];
    }
  }
  const items = Array.isArray(raw) ? raw : [];
  const spots = [];
  const expenses = [];
  const linkedFuels = [];
  const seenLinkedIds = new Set();
  const tripOnlyFuels = [];
  const overrideByType = new Map();
  let distanceMeta = null;
  let coverMeta = null;
  let splitConfig = null;
  let routeMeta = null;

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (item.entry_type === 'route_meta') {
      routeMeta = normalizeTripRouteData(item);
    } else if (item.entry_type === 'split_config') {
      splitConfig = normalizeSplitConfig(item);
    } else if (item.entry_type === 'cover_meta') {
      const p = String(item.photo_path || '').trim();
      if (p) {
        const rawScale = Number(item.scale ?? 1);
        coverMeta = {
          id: String(item.id || 'trip-cover-meta'),
          entry_type: 'cover_meta',
          photo_path: p,
          pos_x: Math.max(0, Math.min(100, Math.round(Number(item.pos_x ?? 50)))),
          pos_y: Math.max(0, Math.min(100, Math.round(Number(item.pos_y ?? 50)))),
          scale: Number.isFinite(rawScale) ? Math.max(1, Math.min(2.5, rawScale)) : 1,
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
        overrideByType.set(cType, {
          id: String(item.id || `cost-override-${cType}`),
          entry_type: 'cost_override',
          cost_type: cType,
          amount: Math.max(0, Number(item.amount)),
        });
      }
    } else if (item.entry_type === 'expense') {
      const expType = normalizeTripExpenseType(item.expense_type);
      const amount = Math.max(0, Number(item.amount) || 0);
      const currencyRaw = String(item.currency || '').trim();
      const paidBy = String(item.paid_by || '').trim();
      const splitBetween = Array.isArray(item.split_between)
        ? [...new Set(item.split_between.map((v) => String(v || '').trim()).filter(Boolean))]
        : [];
      expenses.push({
        id: String(item.id || ''),
        entry_type: 'expense',
        expense_type: expType,
        date: String(item.date || trip?.start_date || '').trim(),
        label: String(item.label || '').trim(),
        amount,
        currency: currencyRaw ? normalizeCurrencyCode(currencyRaw) : '',
        paid_by: paidBy,
        split_between: splitBetween,
        author_id: String(item.author_id || '').trim(),
        author_name: String(item.author_name || '').trim(),
        created_at: String(item.created_at || '').trim(),
      });
    } else if (item.entry_type === 'linked_fuel') {
      const fid = String(item.fuel_log_id || '').trim();
      if (fid && !seenLinkedIds.has(fid)) {
        seenLinkedIds.add(fid);
        linkedFuels.push({
          id: String(item.id || `link-fuel-${fid}`),
          entry_type: 'linked_fuel',
          fuel_log_id: fid,
        });
      }
    } else if (item.entry_type === 'trip_fuel') {
      const odoRaw = item.odometer;
      const odo =
        odoRaw !== '' && odoRaw != null && Number.isFinite(Number(odoRaw))
          ? Number(odoRaw)
          : null;
      tripOnlyFuels.push({
        id: String(item.id || ''),
        entry_type: 'trip_fuel',
        recorded_at: String(item.recorded_at || trip?.start_date || '').trim(),
        odometer: odo,
        liters: Math.max(0, Number(item.liters) || 0),
        amount: Math.max(0, Number(item.amount) || 0),
        is_full_tank: item.is_full_tank !== false,
        fuel_type: String(item.fuel_type || '').trim(),
        memo: String(item.memo || '').trim(),
        author_id: String(item.author_id || '').trim(),
        author_name: String(item.author_name || '').trim(),
      });
    } else {
      const place_name = String(item.place_name || '').trim();
      const memo = String(item.memo || '').trim();
      const photo_paths = getSpotPhotoPaths(item);
      const photo_path = photo_paths[0] || '';
      if (place_name || memo || photo_paths.length > 0) {
        spots.push({
          id: String(item.id || ''),
          place_name,
          memo,
          photo_path,
          photo_paths,
          author_id: String(item.author_id || '').trim(),
          author_name: String(item.author_name || '').trim(),
          created_at: String(item.created_at || '').trim(),
        });
      }
    }
  }

  // trip.split_config カラム側に値があり spots に無い場合のフォールバック
  if (!splitConfig && trip?.split_config && typeof trip.split_config === 'object') {
    const fromCol = normalizeSplitConfig(trip.split_config);
    if (fromCol.members.length > 0 || fromCol.settled_keys.length > 0) {
      splitConfig = fromCol;
    }
  }

  // trip_logs ネイティブのルートカラム（マイグレーション適用済み）と spots 内 route_meta を統合
  const hasNativeRouteCols =
    Array.isArray(trip?.waypoints) ||
    trip?.route_geojson != null ||
    typeof trip?.route_profile === 'string' ||
    typeof trip?.map_style === 'string';
  if (hasNativeRouteCols) {
    const nativeWaypoints = Array.isArray(trip?.waypoints) ? trip.waypoints : null;
    const mergedRouteSrc = {
      ...(routeMeta || {}),
      ...(nativeWaypoints && (nativeWaypoints.length > 0 || !(routeMeta?.waypoints?.length > 0))
        ? { waypoints: nativeWaypoints }
        : {}),
      ...(trip?.route_geojson != null ? { route_geojson: trip.route_geojson } : {}),
      ...(trip?.route_profile ? { route_profile: trip.route_profile } : {}),
      ...(typeof trip?.avoid_highways === 'boolean' ? { avoid_highways: trip.avoid_highways } : {}),
      ...(trip?.route_distance_km != null ? { route_distance_km: trip.route_distance_km } : {}),
      ...(trip?.route_duration_min != null ? { route_duration_min: trip.route_duration_min } : {}),
      ...(routeMeta?.map_style && ['dark', 'bright', 'sepia', 'monochrome', 'satellite'].includes(routeMeta.map_style)
        ? { map_style: routeMeta.map_style }
        : trip?.map_style
          ? { map_style: trip.map_style }
          : {}),
    };
    routeMeta = normalizeTripRouteData(mergedRouteSrc);
  }

  const costOverrides = Array.from(overrideByType.values());
  const costOverrideMap = {
    fuel: overrideByType.has('fuel') ? overrideByType.get('fuel').amount : null,
    toll: overrideByType.has('toll') ? overrideByType.get('toll').amount : null,
    parking: overrideByType.has('parking') ? overrideByType.get('parking').amount : null,
    rental: overrideByType.has('rental') ? overrideByType.get('rental').amount : null,
  };

  return {
    spots,
    expenses,
    linkedFuels,
    linkedFuelIds: linkedFuels.map((lf) => lf.fuel_log_id),
    tripOnlyFuels,
    costOverrides,
    costOverrideMap,
    distanceMeta,
    manualDistance: distanceMeta ? distanceMeta.distance_km : null,
    coverMeta,
    splitConfig,
    routeMeta,
  };
}

/**
 * 旅・ツーリングログの統計（総走行距離・期間中＋期間外連携＋旅専用給油・旅の平均燃費・7カテゴリ総走行コスト・異通貨換算）を算出
 */
export function calculateTripStats(
  trip,
  bike,
  allFuelLogs = [],
  allMaintenanceLogs = [],
  options = {}
) {
  const startDate = String(trip?.start_date || '').trim();
  const endDate = String(trip?.end_date || startDate).trim();
  const baseCurrency = normalizeCurrencyCode(bike?.currency || 'JPY');
  const rates = normalizeExchangeRates(options?.exchangeRates || {});

  // 日数算出
  let days = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    const [sy, sm, sd] = startDate.split('-').map(Number);
    const [ey, em, ed] = endDate.split('-').map(Number);
    const diff = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000);
    if (diff >= 0) days = diff + 1;
  }

  const {
    spots,
    expenses,
    linkedFuels,
    linkedFuelIds,
    tripOnlyFuels,
    costOverrides,
    costOverrideMap,
    distanceMeta,
    manualDistance,
    coverMeta,
    splitConfig,
  } = splitTripSpotsAndExpenses(trip);

  // 出発・帰宅 ODO からの総走行距離（ODO未入力時は直接入力の走行距離を採用）
  const startOdo =
    trip?.start_odo !== '' && trip?.start_odo != null && Number.isFinite(Number(trip.start_odo))
      ? Number(trip.start_odo)
      : null;
  const endOdo =
    trip?.end_odo !== '' && trip?.end_odo != null && Number.isFinite(Number(trip.end_odo))
      ? Number(trip.end_odo)
      : null;
  const odoDistance =
    startOdo != null && endOdo != null && endOdo >= startOdo ? endOdo - startOdo : null;
  let tripDistance = null;
  let distanceMode = 'none';
  if (odoDistance != null) {
    tripDistance = odoDistance;
    distanceMode = 'odo';
  } else if (manualDistance != null && manualDistance >= 0) {
    tripDistance = manualDistance;
    distanceMode = 'manual';
  }

  const linkedFuelIdSet = new Set(linkedFuelIds);

  // 期間中の給油ログ自動抽出 ＋ 期間外の手動連携給油ログ統合
  const toLocalDayKey = (iso) => {
    const raw = String(iso || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const autoMatchedFuelIds = [];
  let tripFuelLogs = [];
  if (bike && startDate && endDate) {
    const bikeStats = calculateBikeStats(bike, allFuelLogs, allMaintenanceLogs);
    const mergedFromHistory = [];
    for (const log of bikeStats.fuelLogsDesc) {
      const dayKey = toLocalDayKey(log.recorded_at);
      const inRange = Boolean(dayKey && dayKey >= startDate && dayKey <= endDate);
      if (inRange) {
        autoMatchedFuelIds.push(log.id);
        mergedFromHistory.push({
          ...log,
          tripFuelSource: 'auto',
          isLinkedOutOfRange: false,
          isTripOnly: false,
        });
      } else if (linkedFuelIdSet.has(log.id)) {
        mergedFromHistory.push({
          ...log,
          tripFuelSource: 'linked',
          isLinkedOutOfRange: true,
          isTripOnly: false,
        });
      }
    }

    const mappedTripOnly = tripOnlyFuels.map((tf) => ({
      ...tf,
      tripFuelSource: 'trip_only',
      isLinkedOutOfRange: false,
      isTripOnly: true,
      calcStatus: 'trip_only',
    }));

    tripFuelLogs = [...mergedFromHistory, ...mappedTripOnly].sort((a, b) => {
      const dayCmp = toLocalDayKey(a.recorded_at).localeCompare(toLocalDayKey(b.recorded_at));
      if (dayCmp !== 0) return dayCmp;
      return (Number(a.odometer) || 0) - (Number(b.odometer) || 0);
    });
  } else if (tripOnlyFuels.length > 0) {
    tripFuelLogs = tripOnlyFuels.map((tf) => ({
      ...tf,
      tripFuelSource: 'trip_only',
      isLinkedOutOfRange: false,
      isTripOnly: true,
      calcStatus: 'trip_only',
    }));
  }

  const tripFuelCount = tripFuelLogs.filter(
    (l) => (Number(l.liters) || 0) > 0 || (Number(l.amount) || 0) > 0
  ).length;
  const tripFuelLiters = tripFuelLogs.reduce((sum, l) => sum + (Number(l.liters) || 0), 0);
  const fuelCostFromLogs = tripFuelLogs.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
  const hasFuelOverride = costOverrideMap.fuel != null;
  const fuelOverrideAmount = hasFuelOverride ? costOverrideMap.fuel : null;
  const tripFuelCost = hasFuelOverride ? fuelOverrideAmount : fuelCostFromLogs;

  // 旅の平均燃費（優先1: 満タン法成立区間の加重平均、優先2: 旅ODO距離÷合計給油量）
  let calcDistSum = 0;
  let calcLitersSum = 0;
  for (const log of tripFuelLogs) {
    if (log.calcStatus === 'calculated' && log.distance > 0 && log.effectiveLiters > 0) {
      calcDistSum += log.distance;
      calcLitersSum += log.effectiveLiters;
    }
  }

  let tripAvgKmPerLiter = null;
  let avgKmPerLiterSource = 'none';
  if (calcLitersSum > 0 && calcDistSum > 0) {
    tripAvgKmPerLiter = calcDistSum / calcLitersSum;
    avgKmPerLiterSource = 'full_tank';
  } else if (tripDistance != null && tripDistance > 0 && tripFuelLiters > 0) {
    tripAvgKmPerLiter = tripDistance / tripFuelLiters;
    avgKmPerLiterSource = 'odo_estimate';
  }

  // 異通貨混在時は既存 exchangeRates で車両の基準通貨へ換算
  let hasMixedCurrencies = false;
  const enrichedExpenses = expenses.map((exp) => {
    const expCurrency = exp.currency ? normalizeCurrencyCode(exp.currency) : baseCurrency;
    const isForeign = expCurrency !== baseCurrency;
    if (isForeign) hasMixedCurrencies = true;
    const convertedAmount = isForeign
      ? convertCurrency(exp.amount, expCurrency, baseCurrency, rates)
      : exp.amount;
    return {
      ...exp,
      effectiveCurrency: expCurrency,
      isForeignCurrency: isForeign,
      convertedAmount,
    };
  });

  // 高速・駐車は種別ごとに独立判定（手入力の合計金額があれば下の個別明細を保留のまま優先）
  const tollExpenses = enrichedExpenses.filter((e) => e.expense_type === 'toll');
  const parkingExpenses = enrichedExpenses.filter((e) => e.expense_type === 'parking');
  const tollFromItems = tollExpenses.reduce((sum, e) => sum + e.convertedAmount, 0);
  const parkingFromItems = parkingExpenses.reduce((sum, e) => sum + e.convertedAmount, 0);
  const hasTollOverride = costOverrideMap.toll != null;
  const hasParkingOverride = costOverrideMap.parking != null;
  const tollOverrideAmount = hasTollOverride ? costOverrideMap.toll : null;
  const parkingOverrideAmount = hasParkingOverride ? costOverrideMap.parking : null;

  const tollCost = hasTollOverride
    ? tollOverrideAmount
    : tollExpenses.length > 0
      ? tollFromItems
      : Math.max(0, Number(trip?.toll_cost) || 0);
  const parkingCost = hasParkingOverride
    ? parkingOverrideAmount
    : parkingExpenses.length > 0
      ? parkingFromItems
      : Math.max(0, Number(trip?.parking_cost) || 0);

  // 追加5カテゴリ（フェリー・宿泊・食事・観光・その他）の集計
  const sumByType = (typeId) =>
    enrichedExpenses
      .filter((e) => e.expense_type === typeId)
      .reduce((sum, e) => sum + e.convertedAmount, 0);

  const ferryCost = sumByType('ferry');
  const lodgingCost = sumByType('lodging');
  const foodCost = sumByType('food');
  const sightseeingCost = sumByType('sightseeing');
  const otherCost = sumByType('other');

  // レンタル車両の場合はレンタル基本料金も旅の総費用に含める（上書き可）
  const isRentalBike = bike?.ownership_type === 'rental';
  const rawBaseRental = bike?.rental_info?.base_fee;
  const baseRentalFee =
    isRentalBike && rawBaseRental !== '' && rawBaseRental != null && Number.isFinite(Number(rawBaseRental))
      ? Math.max(0, Number(rawBaseRental))
      : 0;
  const hasRentalOverride = costOverrideMap.rental != null;
  const rentalOverrideAmount = hasRentalOverride ? costOverrideMap.rental : null;
  const rentalFee = isRentalBike
    ? hasRentalOverride
      ? rentalOverrideAmount
      : baseRentalFee
    : 0;

  const categoryTotals = {
    toll: tollCost,
    parking: parkingCost,
    ferry: ferryCost,
    lodging: lodgingCost,
    food: foodCost,
    sightseeing: sightseeingCost,
    other: otherCost,
  };

  // 3グループ集計：燃料 / 移動・交通（高速・フェリー・駐車・レンタル）/ 滞在・その他（宿泊・食事・観光・その他）
  const fuelGroupTotal = tripFuelCost;
  const transportGroupTotal = tollCost + parkingCost + ferryCost + rentalFee;
  const stayGroupTotal = lodgingCost + foodCost + sightseeingCost + otherCost;

  const tripTotalCost = fuelGroupTotal + transportGroupTotal + stayGroupTotal;
  const costPerKm =
    tripDistance != null && tripDistance > 0 && tripTotalCost > 0
      ? tripTotalCost / tripDistance
      : null;

  return {
    startDate,
    endDate,
    days,
    baseCurrency,
    hasMixedCurrencies,
    startOdo,
    endOdo,
    tripDistance,
    distanceMode,
    distanceMeta,
    manualDistance,
    coverMeta,
    splitConfig,
    tripFuelLogs,
    tripFuelCount,
    tripFuelLiters,
    fuelCostFromLogs,
    hasFuelOverride,
    fuelOverrideAmount,
    tripFuelCost,
    tripAvgKmPerLiter,
    avgKmPerLiterSource,
    autoMatchedFuelIds,
    linkedFuels,
    linkedFuelIds,
    tripOnlyFuels,
    tollCost,
    parkingCost,
    ferryCost,
    lodgingCost,
    foodCost,
    sightseeingCost,
    otherCost,
    categoryTotals,
    fuelGroupTotal,
    transportGroupTotal,
    stayGroupTotal,
    tollFromItems,
    parkingFromItems,
    hasTollOverride,
    hasParkingOverride,
    tollOverrideAmount,
    parkingOverrideAmount,
    isRentalBike,
    baseRentalFee,
    hasRentalOverride,
    rentalOverrideAmount,
    rentalFee,
    costOverrides,
    costOverrideMap,
    tollItemCount: tollExpenses.length,
    parkingItemCount: parkingExpenses.length,
    tripTotalCost,
    costPerKm,
    spots,
    expenses: enrichedExpenses,
  };
}

/**
 * ワリカ風「最小回数精算」アルゴリズム
 * - 各メンバーの支払総額と負担総額から貸し借り（net = paid - owed）を計算
 * - 最大の債務者と最大の債権者をマッチングして最小の送金回数で精算リストを生成
 */
export function calculateTripSettlement(stats) {
  const cfg = normalizeSplitConfig(stats?.splitConfig);
  const members = cfg.members;
  if (members.length < 2) {
    return {
      isSolo: true,
      members,
      config: cfg,
      totalSplitAmount: 0,
      perPersonAverage: 0,
      balances: [],
      transfers: [],
      unsettledCount: 0,
    };
  }

  const memberIds = members.map((m) => m.id);
  const memberIdSet = new Set(memberIds);
  const fallbackPayerId = memberIds[0];

  const paidMap = new Map(memberIds.map((id) => [id, 0]));
  const owedMap = new Map(memberIds.map((id) => [id, 0]));
  let totalSplitAmount = 0;

  const applyItem = (amount, rawPayerId, rawTargets) => {
    const val = Math.max(0, Number(amount) || 0);
    if (val <= 0) return;
    const payerId = memberIdSet.has(rawPayerId) ? rawPayerId : fallbackPayerId;
    const validTargets = Array.isArray(rawTargets)
      ? rawTargets.filter((id) => memberIdSet.has(id))
      : [];
    const targets = validTargets.length > 0 ? validTargets : memberIds;
    const share = val / targets.length;
    paidMap.set(payerId, (paidMap.get(payerId) || 0) + val);
    for (const tid of targets) {
      owedMap.set(tid, (owedMap.get(tid) || 0) + share);
    }
    totalSplitAmount += val;
  };

  // 1. 諸経費（高速・駐車が上書き優先中の場合は保留明細ではなく上書き額を採用）
  for (const exp of stats?.expenses || []) {
    if (exp.expense_type === 'toll' && stats.hasTollOverride) continue;
    if (exp.expense_type === 'parking' && stats.hasParkingOverride) continue;
    applyItem(exp.convertedAmount ?? exp.amount, exp.paid_by, exp.split_between);
  }
  if (stats?.hasTollOverride && stats.tollCost > 0) {
    applyItem(stats.tollCost, fallbackPayerId, memberIds);
  } else if (!stats?.hasTollOverride && (stats?.tollItemCount || 0) === 0 && (stats?.tollCost || 0) > 0) {
    applyItem(stats.tollCost, fallbackPayerId, memberIds);
  }
  if (stats?.hasParkingOverride && stats.parkingCost > 0) {
    applyItem(stats.parkingCost, fallbackPayerId, memberIds);
  } else if (!stats?.hasParkingOverride && (stats?.parkingItemCount || 0) === 0 && (stats?.parkingCost || 0) > 0) {
    applyItem(stats.parkingCost, fallbackPayerId, memberIds);
  }

  // 2. 給油代（「給油代を割り勘に含める」ON の場合）
  if (cfg.include_fuel && (stats?.tripFuelCost || 0) > 0) {
    applyItem(stats.tripFuelCost, cfg.fuel_paid_by, cfg.fuel_split_between);
  }

  // 3. レンタル料金（レンタル車かつ ON の場合）
  if (stats?.isRentalBike && cfg.include_rental && (stats?.rentalFee || 0) > 0) {
    applyItem(stats.rentalFee, cfg.rental_paid_by, cfg.rental_split_between);
  }

  const nameById = new Map(members.map((m) => [m.id, m.name]));
  const balances = members.map((m) => {
    const paid = paidMap.get(m.id) || 0;
    const owed = owedMap.get(m.id) || 0;
    return {
      id: m.id,
      name: m.name,
      isSelf: Boolean(m.is_self),
      paid,
      owed,
      net: paid - owed,
    };
  });

  // 最小回数マッチング（債権者・債務者を降順ソートして最大額同士を相殺）
  const creditors = balances
    .filter((b) => b.net > 0.5)
    .map((b) => ({ id: b.id, remaining: b.net }))
    .sort((a, b) => b.remaining - a.remaining);
  const debtors = balances
    .filter((b) => b.net < -0.5)
    .map((b) => ({ id: b.id, remaining: -b.net }))
    .sort((a, b) => b.remaining - a.remaining);

  const settledSet = new Set(cfg.settled_keys || []);
  const transfers = [];
  let ci = 0;
  let di = 0;
  while (ci < creditors.length && di < debtors.length) {
    const c = creditors[ci];
    const d = debtors[di];
    const rawPay = Math.min(c.remaining, d.remaining);
    const roundedPay = Math.round(rawPay);
    if (roundedPay > 0) {
      const key = `${d.id}->${c.id}:${roundedPay}`;
      transfers.push({
        key,
        fromId: d.id,
        fromName: nameById.get(d.id) || 'メンバー',
        toId: c.id,
        toName: nameById.get(c.id) || 'メンバー',
        amount: roundedPay,
        settled: settledSet.has(key),
      });
    }
    c.remaining -= rawPay;
    d.remaining -= rawPay;
    if (c.remaining <= 0.5) ci += 1;
    if (d.remaining <= 0.5) di += 1;
  }

  const unsettledCount = transfers.filter((t) => !t.settled).length;

  return {
    isSolo: false,
    members,
    config: cfg,
    totalSplitAmount,
    perPersonAverage: members.length > 0 ? totalSplitAmount / members.length : 0,
    balances,
    transfers,
    unsettledCount,
  };
}

/**
 * 指定車両・日付に対して、最も近い ODO 自動プリセット値とワンタップ候補チップを生成する
 * - レンタル開始ODO・返却ODO・旅ODO・給油ODO・車両現在ODO を横断参照
 * - 旅しながらのリアルタイム入力・帰宅後の後追い入力のどちらにも自然にフィットする
 */
export function buildOdoCandidatesForBike({
  bike,
  fuelLogs = [],
  maintenanceLogs = [],
  tripLogs = [],
  targetDate = '',
  mode = 'fuel', // 'fuel' | 'trip_start' | 'trip_end'
}) {
  if (!bike) {
    return { suggestedOdo: null, suggestedReason: '', chips: [], hasExactDateMatch: false };
  }

  const parseDayUtc = (ymd) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  const isoToYmd = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const targetUtc = parseDayUtc(targetDate);
  const bikeStats = calculateBikeStats(bike, fuelLogs, maintenanceLogs, tripLogs);
  const rawRental = bike.rental_info && typeof bike.rental_info === 'object' ? bike.rental_info : {};

  // 日付付きの履歴エントリを収集
  const datedRecords = [];
  const pushDated = (odo, dateStr, label, kind, priority = 2) => {
    if (odo === '' || odo == null || !Number.isFinite(Number(odo))) return;
    const val = Number(odo);
    if (val < 0) return;
    datedRecords.push({
      odo: val,
      date: String(dateStr || '').trim(),
      utc: parseDayUtc(dateStr),
      label,
      kind,
      priority,
    });
  };

  if (bike.ownership_type === 'rental') {
    const sessions = extractRentalSessions(rawRental);
    for (const rs of sessions) {
      pushDated(rs.start_odo, rs.start_date, '開始ODO', 'rental_start', mode === 'trip_start' ? 0 : 1);
      pushDated(rs.return_odo, rs.end_date, '返却ODO', 'rental_return', mode === 'trip_end' ? 0 : 1);
    }
  }

  const bikeTrips = (tripLogs || []).filter((t) => t.bike_id === bike.id);
  for (const t of bikeTrips) {
    pushDated(t.start_odo, t.start_date, '旅出発ODO', 'trip_start', 2);
    pushDated(t.end_odo, t.end_date, '旅帰宅ODO', 'trip_end', 2);
  }

  const bikeFuel = (fuelLogs || []).filter((f) => f.bike_id === bike.id);
  for (const f of bikeFuel) {
    const ymd = isoToYmd(f.recorded_at);
    pushDated(f.odometer, ymd, '給油ODO', 'fuel', 2);
  }

  // targetDate との距離で最適なプリセットを決定
  let suggestedOdo = null;
  let suggestedReason = '';
  let hasExactDateMatch = false;

  if (targetUtc != null) {
    const sameDay = datedRecords.filter((r) => r.utc === targetUtc);
    if (sameDay.length > 0) {
      hasExactDateMatch = true;
      sameDay.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        // 帰宅・給油は大きい方、出発は小さい方を優先
        return mode === 'trip_start' ? a.odo - b.odo : b.odo - a.odo;
      });
      suggestedOdo = sameDay[0].odo;
      suggestedReason = `同日の${sameDay[0].label}`;
    } else {
      // 同日が無ければ targetDate 以前で最も近い記録
      const before = datedRecords
        .filter((r) => r.utc != null && r.utc < targetUtc)
        .sort((a, b) => {
          const dDiff = b.utc - a.utc;
          if (dDiff !== 0) return dDiff;
          return b.odo - a.odo;
        });
      const after = datedRecords
        .filter((r) => r.utc != null && r.utc > targetUtc)
        .sort((a, b) => {
          const dDiff = a.utc - b.utc;
          if (dDiff !== 0) return dDiff;
          return a.odo - b.odo;
        });

      if (before.length > 0) {
        suggestedOdo = before[0].odo;
        suggestedReason = `直近の${before[0].label}`;
      } else if (after.length > 0) {
        suggestedOdo = after[0].odo;
        suggestedReason = `最寄りの${after[0].label}`;
      }
    }
  }

  // 日付付き記録から決まらなければ車両の現在ODO（または初期ODO）
  if (suggestedOdo == null && bikeStats.latestOdometer > 0) {
    suggestedOdo = bikeStats.latestOdometer;
    suggestedReason = '現在ODO';
  }

  // ワンタップ候補チップを構築（意味のあるラベル順・重複数値排除）
  const chips = [];
  const seenOdos = new Set();
  const addChip = (label, odo, kind) => {
    if (odo === '' || odo == null || !Number.isFinite(Number(odo))) return;
    const val = Number(odo);
    if (val <= 0) return;
    const key = val.toFixed(1);
    if (seenOdos.has(key)) return;
    seenOdos.add(key);
    chips.push({ label, odo: val, kind });
  };

  // 1. レンタル開始・返却ODO
  if (bike.ownership_type === 'rental') {
    addChip('開始ODO', rawRental.start_odo, 'rental_start');
    addChip('返却ODO', rawRental.return_odo, 'rental_return');
  }

  // 2. 選択日に同日一致する給油・旅ODO
  if (targetUtc != null) {
    const exactFuel = datedRecords
      .filter((r) => r.kind === 'fuel' && r.utc === targetUtc)
      .sort((a, b) => b.odo - a.odo)[0];
    if (exactFuel) addChip('同日給油', exactFuel.odo, 'fuel');

    const prevFuel = datedRecords
      .filter((r) => r.kind === 'fuel' && r.utc != null && r.utc < targetUtc)
      .sort((a, b) => b.utc - a.utc || b.odo - a.odo)[0];
    if (prevFuel) addChip('前回給油', prevFuel.odo, 'fuel');

    const nextFuel = datedRecords
      .filter((r) => r.kind === 'fuel' && r.utc != null && r.utc > targetUtc)
      .sort((a, b) => a.utc - b.utc || a.odo - b.odo)[0];
    if (nextFuel) addChip('直後給油', nextFuel.odo, 'fuel');
  }

  // 3. 最新の給油ODO（前回ODO）
  const latestFuelWithOdo = bikeStats.fuelLogsDesc.find(
    (f) => f.odometer !== '' && f.odometer != null && Number.isFinite(Number(f.odometer))
  );
  if (latestFuelWithOdo) {
    addChip('前回ODO', latestFuelWithOdo.odometer, 'fuel');
  }

  // 4. 車両の現在ODO
  if (bikeStats.latestOdometer > 0) {
    addChip('現在ODO', bikeStats.latestOdometer, 'latest');
  }

  // 5. 初期ODO（他に候補が少ない場合）
  if (chips.length < 2 && Number(bike.initial_odometer) > 0) {
    addChip('初期ODO', Number(bike.initial_odometer), 'initial');
  }

  return {
    suggestedOdo,
    suggestedReason,
    chips: chips.slice(0, 5),
    hasExactDateMatch,
  };
}
