import {
  escapeHtml,
  formatCurrency,
  formatDate,
  formatNumber,
  formatShortDate,
} from '../utils/currency.js';

/**
 * 燃費推移の左右スクロール対応 SVG 折れ線グラフを描画する
 * - 左側に Y 軸を固定し、プロット領域を横スクロールして過去の全記録を遡れる
 * - 初期表示は右端（最新データ）に自動スクロール
 * @param {HTMLElement} container
 * @param {{ points: Array, avgKmPerLiter: number|null, currency: 'NTD'|'JPY' }} options
 */
export function renderFuelChart(container, { points = [], avgKmPerLiter = null, currency = 'JPY' }) {
  if (!container) return;

  // 前回描画時のグローバルドラッグリスナーを確実にクリーンアップ
  if (container._chartAbortController) {
    container._chartAbortController.abort();
    container._chartAbortController = null;
  }

  if (!points || points.length === 0) {
    container.innerHTML = `
      <div class="chart-empty">
        <div class="chart-empty-icon">📈</div>
        <p class="chart-empty-title">燃費グラフはまだデータがありません</p>
        <p class="chart-empty-sub">満タン給油を2回以上記録すると、燃費（km/L）の推移グラフが自動表示されます。</p>
      </div>
    `;
    return;
  }

  // 全期間の燃費ポイントを描画（左＝過去、右＝最新）
  const allPoints = points;
  let selectedIndex = allPoints.length - 1;

  const yAxisWidth = 40;
  const containerInnerW = container.clientWidth > 60 ? container.clientWidth - 28 : 334;
  const viewportW = Math.max(220, Math.round(containerInnerW - yAxisWidth));

  const height = 188;
  const padTop = 20;
  const padBottom = 30;
  const plotH = height - padTop - padBottom;

  const padLeft = 24;
  const padRight = 24;
  const pointSpacing = 54;

  const neededWidth =
    allPoints.length <= 1
      ? viewportW
      : padLeft + (allPoints.length - 1) * pointSpacing + padRight;
  const plotTotalWidth = Math.max(viewportW, Math.round(neededWidth));
  const isScrollable = plotTotalWidth > viewportW + 4;

  const values = allPoints.map((p) => p.kmPerLiter);
  if (avgKmPerLiter != null && Number.isFinite(avgKmPerLiter)) {
    values.push(avgKmPerLiter);
  }
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const spread = Math.max(2, rawMax - rawMin);
  const minY = Math.max(0, Math.floor((rawMin - spread * 0.2) * 2) / 2);
  const maxY = Math.ceil((rawMax + spread * 0.2) * 2) / 2;
  const rangeY = Math.max(1, maxY - minY);

  const getX = (idx) => {
    if (allPoints.length === 1) return plotTotalWidth / 2;
    if (isScrollable) return padLeft + idx * pointSpacing;
    return padLeft + (idx / (allPoints.length - 1)) * (plotTotalWidth - padLeft - padRight);
  };
  const getY = (val) => padTop + plotH - ((val - minY) / rangeY) * plotH;

  const coords = allPoints.map((pt, idx) => {
    const d = new Date(pt.recorded_at);
    return {
      ...pt,
      year: Number.isNaN(d.getTime()) ? null : d.getFullYear(),
      x: getX(idx),
      y: getY(pt.kmPerLiter),
      idx,
    };
  });

  const hasMultipleYears =
    new Set(coords.map((c) => c.year).filter((y) => y != null)).size > 1;

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  // 固定 Y 軸（左端）＋ 横グリッド線
  const yTicks = [minY, minY + rangeY / 2, maxY];
  const yAxisLabelsSvg = yTicks
    .map((val) => {
      const y = getY(val);
      return `<text x="${yAxisWidth - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="chart-axis-text">${val.toFixed(1)}</text>`;
    })
    .join('');

  const plotGridSvg = yTicks
    .map((val) => {
      const y = getY(val);
      return `<line x1="0" y1="${y.toFixed(1)}" x2="${plotTotalWidth}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />`;
    })
    .join('');

  // 平均燃費ライン（横全幅）
  let avgLineSvg = '';
  if (avgKmPerLiter != null && Number.isFinite(avgKmPerLiter)) {
    const avgY = getY(avgKmPerLiter);
    avgLineSvg = `
      <line x1="0" y1="${avgY.toFixed(1)}" x2="${plotTotalWidth}" y2="${avgY.toFixed(1)}"
            stroke="#10b981" stroke-width="1.25" stroke-dasharray="4 3" />
    `;
  }

  // X 軸ラベル（各点の間隔が十分なためすべて描画、年跨ぎ時は年ラベルも表示）
  const xLabelsSvg = coords
    .map((c, idx) => {
      const showYear =
        hasMultipleYears && c.year != null && (idx === 0 || coords[idx - 1].year !== c.year);
      const yearTag = showYear
        ? `<text x="${c.x.toFixed(1)}" y="${height - 18}" text-anchor="middle" class="chart-axis-text" style="font-size:8.5px;font-weight:700;">${c.year}</text>`
        : '';
      return `
        ${yearTag}
        <text x="${c.x.toFixed(1)}" y="${height - 7}" text-anchor="middle" class="chart-axis-text">${escapeHtml(
          formatShortDate(c.recorded_at)
        )}</text>
      `;
    })
    .join('');

  const pointsSvg = coords
    .map(
      (c) => `
      <g class="chart-point-group" data-idx="${c.idx}" role="button" tabindex="0" aria-label="${formatDate(c.recorded_at)} ${c.kmPerLiter.toFixed(1)} km/L">
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="14" fill="transparent" />
        <circle class="chart-dot ${c.idx === selectedIndex ? 'is-selected' : ''}" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${c.idx === selectedIndex ? '5.2' : '3.8'}" />
      </g>
    `
    )
    .join('');

  const renderDetailHtml = (pt) => `
    <div class="chart-detail-bar">
      <div class="chart-detail-main">
        <span class="chart-detail-date">${escapeHtml(formatDate(pt.recorded_at))}</span>
        <strong class="chart-detail-val">${formatNumber(pt.kmPerLiter, 1)} <small>km/L</small></strong>
      </div>
      <div class="chart-detail-meta">
        <span>${formatNumber(pt.distance, 1)} km</span>
        <span>•</span>
        <span>${formatCurrency(pt.costPerKm, currency, 2)}/km</span>
      </div>
    </div>
  `;

  const avgBadgeHtml =
    avgKmPerLiter != null && Number.isFinite(avgKmPerLiter)
      ? `<span class="chart-avg-pill">平均 ${avgKmPerLiter.toFixed(1)}</span>`
      : '';

  const hintText = isScrollable ? '← 横スクロールで過去を表示' : '点をタップで詳細';

  const scrollFooterHtml = isScrollable
    ? `
      <div class="chart-scroll-footer">
        <span>← 昔 (${escapeHtml(formatDate(allPoints[0].recorded_at))})</span>
        <span>全 ${allPoints.length} 回</span>
        <span>最新 (${escapeHtml(formatDate(allPoints[allPoints.length - 1].recorded_at))}) →</span>
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="chart-header-row">
      <div class="chart-header-left">
        <span class="chart-title">燃費推移 (km/L)</span>
        ${avgBadgeHtml}
      </div>
      <span class="chart-hint">${escapeHtml(hintText)}</span>
    </div>
    <div class="chart-detail-slot">${renderDetailHtml(allPoints[selectedIndex])}</div>
    <div class="chart-scroll-shell">
      <svg class="fuel-chart-yaxis" width="${yAxisWidth}" height="${height}" viewBox="0 0 ${yAxisWidth} ${height}" aria-hidden="true">
        ${yAxisLabelsSvg}
        <line x1="${yAxisWidth - 0.5}" y1="${padTop}" x2="${yAxisWidth - 0.5}" y2="${padTop + plotH}" stroke="#e2e8f0" stroke-width="1" />
      </svg>
      <div class="chart-scroll-viewport" id="fuel-chart-scroll" aria-label="燃費推移グラフ（横スクロール可能）">
        <svg class="fuel-chart-plot" width="${plotTotalWidth}" height="${height}" viewBox="0 0 ${plotTotalWidth} ${height}" role="img" aria-label="燃費推移折れ線グラフ">
          <defs>
            <linearGradient id="fuelAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style="stop-color:var(--v-graph-fill, var(--theme-ui-accent, var(--accent)));stop-opacity:0.30" />
              <stop offset="100%" style="stop-color:var(--v-graph-fill, var(--theme-ui-accent, var(--accent)));stop-opacity:0.02" />
            </linearGradient>
          </defs>
          ${plotGridSvg}
          ${areaPath ? `<path d="${areaPath}" fill="url(#fuelAreaGrad)" />` : ''}
          ${avgLineSvg}
          ${coords.length > 1 ? `<path d="${linePath}" fill="none" stroke="var(--v-graph-stroke, var(--theme-ui-accent, var(--accent)))" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />` : ''}
          ${xLabelsSvg}
          ${pointsSvg}
        </svg>
      </div>
    </div>
    ${scrollFooterHtml}
  `;

  const detailSlot = container.querySelector('.chart-detail-slot');
  const dotGroups = container.querySelectorAll('.chart-point-group');
  const scrollViewport = container.querySelector('#fuel-chart-scroll');

  // 初期位置を一番右（最新データ）にスクロール
  if (scrollViewport && isScrollable) {
    const snapToLatest = () => {
      scrollViewport.scrollLeft = Math.max(0, scrollViewport.scrollWidth - scrollViewport.clientWidth);
    };
    snapToLatest();
    requestAnimationFrame(snapToLatest);
  }

  // デスクトップ（マウス）向けのドラッグ横スクロール補助（タッチ/トラックパッドはネイティブ慣性スクロール）
  let suppressNextClick = false;
  if (scrollViewport && isScrollable) {
    const abortController = new AbortController();
    container._chartAbortController = abortController;
    const { signal } = abortController;

    let mouseDragging = false;
    let startX = 0;
    let startScrollLeft = 0;
    let movedPx = 0;

    scrollViewport.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        mouseDragging = true;
        startX = e.clientX;
        startScrollLeft = scrollViewport.scrollLeft;
        movedPx = 0;
        scrollViewport.classList.add('is-dragging');
      },
      { signal }
    );

    window.addEventListener(
      'pointermove',
      (e) => {
        if (!mouseDragging) return;
        const dx = e.clientX - startX;
        movedPx = Math.max(movedPx, Math.abs(dx));
        scrollViewport.scrollLeft = startScrollLeft - dx;
      },
      { signal }
    );

    const endDrag = () => {
      if (!mouseDragging) return;
      mouseDragging = false;
      scrollViewport.classList.remove('is-dragging');
      if (movedPx >= 6) {
        suppressNextClick = true;
        setTimeout(() => {
          suppressNextClick = false;
        }, 60);
      }
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });
  }

  const selectPoint = (idx) => {
    selectedIndex = idx;
    if (detailSlot && allPoints[idx]) {
      detailSlot.innerHTML = renderDetailHtml(allPoints[idx]);
    }
    container.querySelectorAll('.chart-dot').forEach((dot, i) => {
      const active = i === idx;
      dot.classList.toggle('is-selected', active);
      dot.setAttribute('r', active ? '5.2' : '3.8');
    });
  };

  dotGroups.forEach((g) => {
    const idx = Number(g.getAttribute('data-idx'));
    g.addEventListener('click', () => {
      if (suppressNextClick) return;
      selectPoint(idx);
    });
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectPoint(idx);
      }
    });
  });
}

/**
 * サマリー画面（車両別表示）の月別コスト推移グラフ（棒グラフ＋エリアグラデーション＋折れ線）
 * - 選択中車両のテーマカラー＆塗装質感（白・パール系は #64748b）で描画
 * - タップした月の詳細内訳（燃料代・整備費・カスタム費）を表示
 */
export function renderSummaryMonthlyChart(
  container,
  { months = [], currency = 'JPY', chartColor = '#3b82f6', finish = 'gloss' }
) {
  if (!container) return;

  if (!months || months.length === 0) {
    container.innerHTML = `
      <div class="chart-empty">
        <div class="chart-empty-icon">📊</div>
        <p class="chart-empty-title">選択期間内のコスト記録はまだありません</p>
        <p class="chart-empty-sub">給油やメンテナンスを記録すると、月別の費用推移グラフが自動表示されます。</p>
      </div>
    `;
    return;
  }

  const safeColor = chartColor || '#64748b';
  let selectedIndex = months.length - 1;

  const yAxisWidth = 48;
  const containerInnerW = container.clientWidth > 60 ? container.clientWidth - 28 : 334;
  const viewportW = Math.max(210, Math.round(containerInnerW - yAxisWidth));

  const height = 186;
  const padTop = 20;
  const padBottom = 30;
  const plotH = height - padTop - padBottom;

  const padLeft = 24;
  const padRight = 24;
  const slotSpacing = 54;
  const neededWidth =
    months.length <= 1
      ? viewportW
      : padLeft + (months.length - 1) * slotSpacing + padRight;
  const plotTotalWidth = Math.max(viewportW, Math.round(neededWidth));
  const isScrollable = plotTotalWidth > viewportW + 4;

  const maxVal = Math.max(1, ...months.map((m) => Number(m.total) || 0));
  const niceMax = (() => {
    const raw = maxVal * 1.16;
    const exp = Math.pow(10, Math.floor(Math.log10(raw)));
    const frac = raw / exp;
    const step = frac <= 1.2 ? 1.2 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
    return Math.max(10, Math.ceil(step * exp));
  })();

  const getX = (idx) => {
    if (months.length === 1) return plotTotalWidth / 2;
    if (isScrollable) return padLeft + idx * slotSpacing;
    return padLeft + (idx / (months.length - 1)) * (plotTotalWidth - padLeft - padRight);
  };
  const getY = (val) => padTop + plotH - (Math.max(0, val) / niceMax) * plotH;

  const coords = months.map((m, idx) => ({
    ...m,
    x: getX(idx),
    y: getY(m.total),
    idx,
  }));

  const formatAxisVal = (v) => {
    if (v >= 100000) return `${Math.round(v / 1000)}k`;
    if (v >= 10000) return `${(v / 1000).toFixed(0)}k`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
    return String(Math.round(v));
  };

  const yTicks = [0, niceMax / 2, niceMax];
  const yAxisLabelsSvg = yTicks
    .map((val) => {
      const y = getY(val);
      return `<text x="${yAxisWidth - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="chart-axis-text">${escapeHtml(formatAxisVal(val))}</text>`;
    })
    .join('');

  const plotGridSvg = yTicks
    .map((val) => {
      const y = getY(val);
      return `<line x1="0" y1="${y.toFixed(1)}" x2="${plotTotalWidth}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />`;
    })
    .join('');

  const barW = Math.min(26, Math.max(14, Math.round(slotSpacing * 0.44)));
  const baselineY = padTop + plotH;

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : '';

  const barsSvg = coords
    .map((c) => {
      const barH = Math.max(c.total > 0 ? 3 : 0, baselineY - c.y);
      const bx = (c.x - barW / 2).toFixed(1);
      const by = (baselineY - barH).toFixed(1);
      return `
        <g class="summary-chart-bar-group" data-idx="${c.idx}" role="button" tabindex="0" aria-label="${escapeHtml(c.label)} ${formatCurrency(Math.round(c.total), currency)}">
          <rect x="${(c.x - slotSpacing / 2 + 4).toFixed(1)}" y="${padTop}" width="${Math.max(24, slotSpacing - 8)}" height="${plotH + 14}" fill="transparent" />
          <rect class="summary-chart-bar ${c.idx === selectedIndex ? 'is-selected' : ''}" x="${bx}" y="${by}" width="${barW}" height="${barH.toFixed(1)}" rx="5" fill="url(#summaryBarGrad)" opacity="${c.idx === selectedIndex ? '0.92' : '0.45'}" />
        </g>
      `;
    })
    .join('');

  const dotsSvg = coords
    .map(
      (c) => `
      <circle class="summary-chart-dot ${c.idx === selectedIndex ? 'is-selected' : ''}"
        cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}"
        r="${c.idx === selectedIndex ? '4.8' : '3.2'}"
        fill="#ffffff" stroke="${escapeHtml(safeColor)}" stroke-width="2.2" style="pointer-events:none;" />
    `
    )
    .join('');

  const years = new Set(coords.map((c) => c.year));
  const multiYear = years.size > 1;
  const xLabelsSvg = coords
    .map((c, idx) => {
      const showYear = multiYear && (idx === 0 || coords[idx - 1].year !== c.year);
      const yearTag = showYear
        ? `<text x="${c.x.toFixed(1)}" y="${height - 18}" text-anchor="middle" class="chart-axis-text" style="font-size:8.5px;font-weight:700;">${c.year}</text>`
        : '';
      return `
        ${yearTag}
        <text x="${c.x.toFixed(1)}" y="${height - 7}" text-anchor="middle" class="chart-axis-text">${escapeHtml(c.shortLabel)}</text>
      `;
    })
    .join('');

  const renderDetailHtml = (m) => `
    <div class="chart-detail-bar">
      <div class="chart-detail-main">
        <span class="chart-detail-date">${escapeHtml(m.label)}</span>
        <strong class="chart-detail-val" style="color:${escapeHtml(safeColor)};">${formatCurrency(Math.round(m.total), currency)}</strong>
      </div>
      <div class="chart-detail-meta">
        <span>燃料 ${formatCurrency(Math.round(m.fuel), currency)}</span>
        <span>•</span>
        <span>整備 ${formatCurrency(Math.round(m.maint), currency)}</span>
        ${m.custom > 0 ? `<span>•</span><span>カスタム ${formatCurrency(Math.round(m.custom), currency)}</span>` : ''}
      </div>
    </div>
  `;

  const gradTopOpacity = finish === 'matte' ? '0.88' : '0.96';
  const gradBotOpacity = finish === 'matte' ? '0.68' : '0.32';

  container.innerHTML = `
    <div class="chart-header-row">
      <div class="chart-header-left">
        <span class="chart-title">月別コスト推移</span>
      </div>
      <span class="chart-hint">${isScrollable ? '← 横スクロール可' : '棒をタップで内訳'}</span>
    </div>
    <div class="chart-detail-slot">${renderDetailHtml(months[selectedIndex])}</div>
    <div class="chart-scroll-shell">
      <svg class="fuel-chart-yaxis" width="${yAxisWidth}" height="${height}" viewBox="0 0 ${yAxisWidth} ${height}" aria-hidden="true">
        ${yAxisLabelsSvg}
        <line x1="${yAxisWidth - 0.5}" y1="${padTop}" x2="${yAxisWidth - 0.5}" y2="${baselineY}" stroke="#e2e8f0" stroke-width="1" />
      </svg>
      <div class="chart-scroll-viewport" id="summary-chart-scroll" aria-label="月別コスト推移グラフ">
        <svg class="fuel-chart-plot" width="${plotTotalWidth}" height="${height}" viewBox="0 0 ${plotTotalWidth} ${height}" role="img" aria-label="月別コスト推移チャート">
          <defs>
            <linearGradient id="summaryAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${escapeHtml(safeColor)}" stop-opacity="0.22" />
              <stop offset="100%" stop-color="${escapeHtml(safeColor)}" stop-opacity="0.02" />
            </linearGradient>
            <linearGradient id="summaryBarGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${escapeHtml(safeColor)}" stop-opacity="${gradTopOpacity}" />
              <stop offset="100%" stop-color="${escapeHtml(safeColor)}" stop-opacity="${gradBotOpacity}" />
            </linearGradient>
          </defs>
          ${plotGridSvg}
          ${areaPath ? `<path d="${areaPath}" fill="url(#summaryAreaGrad)" />` : ''}
          ${barsSvg}
          ${coords.length > 1 ? `<path d="${linePath}" fill="none" stroke="${escapeHtml(safeColor)}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="pointer-events:none;" />` : ''}
          ${dotsSvg}
          ${xLabelsSvg}
        </svg>
      </div>
    </div>
  `;

  const detailSlot = container.querySelector('.chart-detail-slot');
  const scrollViewport = container.querySelector('#summary-chart-scroll');
  if (scrollViewport && isScrollable) {
    const snap = () => {
      scrollViewport.scrollLeft = Math.max(0, scrollViewport.scrollWidth - scrollViewport.clientWidth);
    };
    snap();
    requestAnimationFrame(snap);
  }

  const selectMonth = (idx) => {
    selectedIndex = idx;
    if (detailSlot && months[idx]) {
      detailSlot.innerHTML = renderDetailHtml(months[idx]);
    }
    container.querySelectorAll('.summary-chart-bar').forEach((bar, i) => {
      const active = i === idx;
      bar.classList.toggle('is-selected', active);
      bar.setAttribute('opacity', active ? '0.92' : '0.45');
    });
    container.querySelectorAll('.summary-chart-dot').forEach((dot, i) => {
      const active = i === idx;
      dot.classList.toggle('is-selected', active);
      dot.setAttribute('r', active ? '4.8' : '3.2');
    });
  };

  container.querySelectorAll('.summary-chart-bar-group').forEach((g) => {
    const idx = Number(g.getAttribute('data-idx'));
    g.addEventListener('click', () => selectMonth(idx));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectMonth(idx);
      }
    });
  });
}
