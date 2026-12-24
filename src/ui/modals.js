import { APP_CONFIG } from '../../config.js';
import {
  BIKE_THEME_COLORS,
  COOLING_TYPES,
  CUSTOM_THEME_FINISH_OPTIONS,
  SHOWCASE_DRIVE_TYPE_PRESETS,
  SHOWCASE_ENGINE_PRESETS,
  SHOWCASE_PART_CATEGORIES,
  SHOWCASE_PART_CATEGORY_MAP,
  SHOWCASE_SIGNATURE_PRESETS,
  SHOWCASE_STANDARD_PRESETS,
  SHOWCASE_TRANSMISSION_PRESETS,
  THEME_FINISH_META,
  THEME_PRESET_CATEGORIES,
  buildInlinePillStyleAttr,
  computeVehicleThemeTokens,
  getCategoriesByVehicleType,
  getDeadlinePresetsByCurrency,
  getManufacturerPresets,
  getPresetById,
  getThemeColorMeta,
  getTrackerMatchingCategories,
  normalizeShowcaseProfile,
  normalizeThemeFinish,
  normalizeThemeHex,
  resolveBikeTheme,
} from '../utils/bikeKnowledge.js?v=128';
import {
  CAR_OIL_INTERVAL_PRESETS,
  CURRENCIES,
  CURRENCY_ORDER,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_QUICK_DETAILS_BY_CATEGORY,
  OIL_INTERVAL_PRESETS,
  escapeHtml,
  formatCurrency,
  formatNumber,
  getAvatarImageStyle,
  getCurrencyMeta,
  getFuelTypePlaceholderByCurrency,
  getFuelTypePresetsByCurrency,
  getImageCropStyle,
  normalizeCurrencyCode,
  toDateInputValue,
} from '../utils/currency.js';
import {
  TRIP_EXPENSE_CATEGORIES,
  TRIP_EXPENSE_CATEGORY_MAP,
  isEngineOilMaintenanceLog,
  normalizeTripExpenseType,
  splitTripSpotsAndExpenses,
} from '../utils/fuelCalculator.js?v=128';
import { compressImageFile, extractPhotoExifFromFile, formatBytes } from '../utils/imageCompressor.js?v=128';
import { filterDuplicatePhotoFiles, rememberPhotoFingerprint } from '../utils/photoDedupeUtils.js?v=128';
import {
  formatResolveErrorMessage,
  parseGoogleMapsUrl,
  validateGoogleMapsUrl,
} from '../utils/mapsRouteUtils.js?v=128';

function renderModalAvatarHtml(profile, sizeClass = 'is-sm') {
  const name = String(profile?.displayName || 'ユーザー').trim() || 'ユーザー';
  const avatarUrl = String(profile?.avatarUrl || '').trim();
  const initial = String(profile?.initial || name.slice(0, 1) || '?').toUpperCase();
  if (avatarUrl) {
    return `<span class="user-avatar ${sizeClass}"><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" style="${getAvatarImageStyle(profile)}" /></span>`;
  }
  return `<span class="user-avatar ${sizeClass} is-placeholder" aria-hidden="true">${escapeHtml(initial)}</span>`;
}

function fallbackDisplayFromEmail(email, userId = '') {
  const cleanEmail = String(email || '').trim();
  if (cleanEmail.includes('@')) {
    const local = cleanEmail.split('@')[0].trim();
    if (local) return local;
  }
  if (cleanEmail) return cleanEmail;
  return userId ? `ユーザー (${String(userId).slice(0, 6)})` : 'メンバー';
}

/**
 * ボトムシート型モーダルマネージャー
 * - 車両登録・編集（バイク/車・所有/レンタル・カバー画像トリミング・ナンバー表示ON/OFF・通貨連動油種・16色テーマ）
 * - 給油記録（日付のみ・通貨別油種プリセット＆デフォルト自動入力）
 * - メンテナンス記録（日付のみ・写真圧縮・作業メモ任意・前後タイヤ＆カスタムトラッカー自動連動）
 * - 前後タイヤ / 自由消耗品トラッカー / 期限メモの個別クイック編集モーダル
 */
export class ModalManager {
  constructor() {
    this.root = document.getElementById('modal-root');
    this.onCloseCallback = null;
    this._cleanupShell = null;
    this._cleanupCoverCrop = null;
  }

  _syncBodyScrollLock() {
    const anyOpen = Boolean(
      document.querySelector('.modal-root.is-open, .lightbox-overlay.is-open, .cover-crop-overlay')
    );
    document.body.classList.toggle('modal-open', anyOpen);
    document.documentElement.classList.toggle('modal-open', anyOpen);
  }

  close() {
    if (!this.root) return;
    const cleanupCrop = this._cleanupCoverCrop;
    this._cleanupCoverCrop = null;
    cleanupCrop?.();

    const cleanup = this._cleanupShell;
    this._cleanupShell = null;
    cleanup?.();

    const cb = this.onCloseCallback;
    this.onCloseCallback = null;
    this.root.innerHTML = '';
    this.root.classList.remove('is-open');
    this._syncBodyScrollLock();
    cb?.();
  }

  _openShell({ title, subtitle = '', bodyHtml, sheetClass = '', onMount }) {
    const prevCleanup = this._cleanupShell;
    this._cleanupShell = null;
    prevCleanup?.();

    this.root.innerHTML = `
      <div class="modal-backdrop" data-modal-close></div>
      <div class="modal-sheet ${sheetClass}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-handle-zone" aria-hidden="true">
          <div class="modal-handle"></div>
        </div>
        <div class="modal-header">
          <div>
            <h2 class="modal-title">${escapeHtml(title)}</h2>
            ${subtitle ? `<p class="modal-subtitle">${escapeHtml(subtitle)}</p>` : ''}
          </div>
          <button type="button" class="icon-btn" data-modal-close aria-label="閉じる">✕</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    `;
    this.root.classList.add('is-open');
    this._syncBodyScrollLock();

    this.root.querySelectorAll('[data-modal-close]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });

    const sheet = this.root.querySelector('.modal-sheet');
    const backdrop = this.root.querySelector('.modal-backdrop');
    const handleZone = this.root.querySelector('.modal-handle-zone');
    const headerEl = this.root.querySelector('.modal-header');
    const bodyEl = this.root.querySelector('.modal-body');

    this._cleanupShell = this._attachSwipeToDismiss({
      sheet,
      backdrop,
      handleZone,
      headerEl,
      bodyEl,
    });

    onMount?.(this.root);
  }

  /**
   * すべてのボトムシート共通の下スワイプ（ドラッグ）終了＆ブラウザ誤作動防止
   * - ハンドル・ヘッダー領域からは常に下ドラッグで追従
   * - ボディ領域からは scrollTop === 0 の状態で下方向へ引いた場合のみ追従
   * - 一定距離（80〜100px）または素早いフリックで閉じる／足りない場合は滑らかに復帰
   * - Pull-to-refresh や背面スクロールの誤作動を防止
   */
  _attachSwipeToDismiss({ sheet, backdrop, handleZone, headerEl, bodyEl }) {
    if (!sheet || !backdrop) return () => {};

    let mode = 'idle'; // 'idle' | 'pending' | 'drag' | 'scroll'
    let startedInHandle = false;
    let isClosing = false;
    let pointerKind = null; // 'touch' | 'mouse'
    let startX = 0;
    let startY = 0;
    let dragOriginY = 0;
    let currentOffset = 0;
    let sheetHeight = 0;
    let samples = [];
    let snapTimer = null;
    let dismissTimer = null;
    let blurredInput = false;

    const onEnterAnimEnd = () => {
      sheet.classList.add('has-entered');
    };
    sheet.addEventListener('animationend', onEnterAnimEnd, { once: true });

    const isExcludedTarget = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(
        target.closest(
          '[data-no-sheet-drag], #bike-cover-stage, .cover-preview-box.is-interactive, input[type="range"], select'
        )
      );
    };

    const hasScrolledInnerAncestor = (target) => {
      let node = target;
      while (node && node !== bodyEl && node !== sheet) {
        if (node.scrollHeight > node.clientHeight + 1 && node.scrollTop > 0) {
          return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const isHandleOrHeaderTarget = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      if (target.closest('[data-modal-close]')) return false;
      return Boolean(
        (handleZone && handleZone.contains(target)) || (headerEl && headerEl.contains(target))
      );
    };

    const recordSample = (y) => {
      const now = performance.now();
      samples.push({ y, t: now });
      const cutoff = now - 130;
      while (samples.length > 2 && samples[0].t < cutoff) {
        samples.shift();
      }
    };

    const getReleaseVelocity = () => {
      if (samples.length < 2) return 0;
      const latest = samples[samples.length - 1];
      let ref = samples[0];
      for (let i = samples.length - 2; i >= 0; i -= 1) {
        ref = samples[i];
        if (latest.t - ref.t >= 40) break;
      }
      const dt = latest.t - ref.t;
      if (dt <= 0) return 0;
      return (latest.y - ref.y) / dt; // px / ms（下方向が正）
    };

    const clearTimers = () => {
      if (snapTimer) {
        clearTimeout(snapTimer);
        snapTimer = null;
      }
      if (dismissTimer) {
        clearTimeout(dismissTimer);
        dismissTimer = null;
      }
    };

    const enterDragMode = (clientY) => {
      clearTimers();
      mode = 'drag';
      dragOriginY = clientY;
      currentOffset = 0;
      sheetHeight = sheet.getBoundingClientRect().height || 420;
      blurredInput = false;
      samples = [];
      recordSample(clientY);
      sheet.classList.add('has-entered', 'is-dragging');
      sheet.classList.remove('is-snapping-back', 'is-dismissing');
      backdrop.classList.add('is-dragging');
    };

    const updateDrag = (clientY) => {
      const dy = Math.max(0, clientY - dragOriginY);
      currentOffset = dy;
      recordSample(clientY);
      sheet.style.transform = `translate3d(0, ${dy}px, 0)`;
      const fadeRatio = Math.max(0.12, 1 - dy / Math.max(260, sheetHeight * 1.05));
      backdrop.style.opacity = String(fadeRatio);

      if (!blurredInput && dy >= 28) {
        const active = document.activeElement;
        if (active && sheet.contains(active) && typeof active.blur === 'function') {
          active.blur();
        }
        blurredInput = true;
      }
    };

    const snapBack = () => {
      clearTimers();
      sheet.classList.remove('is-dragging', 'is-dismissing');
      sheet.classList.add('is-snapping-back');
      backdrop.classList.remove('is-dragging');
      sheet.style.transform = 'translate3d(0, 0, 0)';
      backdrop.style.opacity = '';
      snapTimer = setTimeout(() => {
        snapTimer = null;
        sheet.classList.remove('is-snapping-back');
        sheet.style.transform = '';
      }, 250);
    };

    const dismissWithAnimation = () => {
      if (isClosing) return;
      isClosing = true;
      clearTimers();
      const exitY = Math.max(sheetHeight + 32, Math.round(window.innerHeight * 0.65));
      sheet.classList.remove('is-dragging', 'is-snapping-back');
      sheet.classList.add('is-dismissing');
      backdrop.classList.remove('is-dragging');
      sheet.style.transform = `translate3d(0, ${exitY}px, 0)`;
      backdrop.style.opacity = '0';

      let finished = false;
      const finalize = () => {
        if (finished) return;
        finished = true;
        clearTimers();
        this.close();
      };
      sheet.addEventListener('transitionend', finalize, { once: true });
      dismissTimer = setTimeout(finalize, 240);
    };

    const finishInteraction = (cancelled = false) => {
      const wasDragging = mode === 'drag';
      const offset = currentOffset;
      const velocity = getReleaseVelocity();
      mode = 'idle';
      pointerKind = null;
      currentOffset = 0;
      samples = [];

      if (!wasDragging || isClosing) return;

      const distanceThreshold = Math.min(100, Math.max(80, Math.round(sheetHeight * 0.22)));
      const shouldDismiss = !cancelled && (offset >= distanceThreshold || (offset >= 36 && velocity >= 0.45));

      if (shouldDismiss) {
        dismissWithAnimation();
      } else {
        snapBack();
      }
    };

    // バックドロップ上のスワイプで Pull-to-refresh や背面スクロールを発火させない
    const onBackdropTouchMove = (e) => {
      if (e.cancelable) e.preventDefault();
    };
    backdrop.addEventListener('touchmove', onBackdropTouchMove, { passive: false });

    // タッチ操作（スマホ実機：ハンドル・ヘッダー・スクロール最上部ボディすべて対応）
    const onTouchStart = (e) => {
      if (isClosing) return;
      if (e.touches.length !== 1) {
        if (mode === 'drag') finishInteraction(true);
        mode = 'idle';
        return;
      }

      const touch = e.touches[0];
      const target = e.target;
      startX = touch.clientX;
      startY = touch.clientY;
      pointerKind = 'touch';
      startedInHandle = false;

      if (isHandleOrHeaderTarget(target)) {
        startedInHandle = true;
        mode = 'pending';
        return;
      }

      if (isExcludedTarget(target)) {
        mode = 'scroll';
        return;
      }

      const bodyScrollTop = bodyEl ? bodyEl.scrollTop : 0;
      if (bodyScrollTop <= 0 && !hasScrolledInnerAncestor(target)) {
        mode = 'pending';
      } else {
        mode = 'scroll';
      }
    };

    const onTouchMove = (e) => {
      if (isClosing || pointerKind !== 'touch') return;
      if (e.touches.length !== 1) {
        if (mode === 'drag') finishInteraction(true);
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (mode === 'pending') {
        if (startedInHandle) {
          if (e.cancelable) e.preventDefault();
          if (dy >= 3) {
            enterDragMode(startY);
            updateDrag(touch.clientY);
          }
          return;
        }

        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
        const bodyScrollTop = bodyEl ? bodyEl.scrollTop : 0;
        if (dy > 0 && Math.abs(dy) >= Math.abs(dx) * 1.1 && bodyScrollTop <= 0) {
          if (e.cancelable) e.preventDefault();
          enterDragMode(touch.clientY);
          updateDrag(touch.clientY);
        } else if (dy < -2 || Math.abs(dx) > Math.abs(dy) * 1.15 || bodyScrollTop > 0) {
          mode = 'scroll';
        }
        return;
      }

      if (mode === 'drag') {
        if (e.cancelable) e.preventDefault();
        updateDrag(touch.clientY);
      }
    };

    const onTouchEnd = () => {
      if (pointerKind !== 'touch') return;
      startedInHandle = false;
      finishInteraction(false);
    };

    const onTouchCancel = () => {
      if (pointerKind !== 'touch') return;
      startedInHandle = false;
      finishInteraction(true);
    };

    sheet.addEventListener('touchstart', onTouchStart, { passive: true });
    sheet.addEventListener('touchmove', onTouchMove, { passive: false });
    sheet.addEventListener('touchend', onTouchEnd, { passive: true });
    sheet.addEventListener('touchcancel', onTouchCancel, { passive: true });

    // マウス操作（PC / DevTools 用：ハンドル・ヘッダーを下にドラッグして閉じる）
    const onMouseDown = (e) => {
      if (isClosing || e.button !== 0) return;
      if (!isHandleOrHeaderTarget(e.target)) return;
      pointerKind = 'mouse';
      startedInHandle = true;
      startX = e.clientX;
      startY = e.clientY;
      mode = 'pending';
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    };

    const onMouseMove = (e) => {
      if (pointerKind !== 'mouse') return;
      if (mode === 'pending') {
        const dy = e.clientY - startY;
        if (dy >= 3) {
          e.preventDefault();
          enterDragMode(startY);
          updateDrag(e.clientY);
        }
        return;
      }
      if (mode !== 'drag') return;
      e.preventDefault();
      updateDrag(e.clientY);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      if (pointerKind !== 'mouse') return;
      startedInHandle = false;
      finishInteraction(false);
    };

    sheet.addEventListener('mousedown', onMouseDown);

    // Escape キーでも安全に閉じられるようにする
    const onKeyDown = (e) => {
      if (
        e.key === 'Escape' &&
        !document.querySelector('.lightbox-overlay.is-open, .cover-crop-overlay')
      ) {
        this.close();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      clearTimers();
      sheet.removeEventListener('animationend', onEnterAnimEnd);
      backdrop.removeEventListener('touchmove', onBackdropTouchMove);
      sheet.removeEventListener('touchstart', onTouchStart);
      sheet.removeEventListener('touchmove', onTouchMove);
      sheet.removeEventListener('touchend', onTouchEnd);
      sheet.removeEventListener('touchcancel', onTouchCancel);
      sheet.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keydown', onKeyDown);
    };
  }

  /**
   * カバー写真・プロフィールアイコンの表示範囲・拡大縮小を専用ポップアップウィンドウで調整する
   * - 背面モーダルのスワイプダウン終了とは完全に分離し誤操作を防止
   * - iPhone / Android 共通の2本指ピンチ拡大縮小＋1本指ドラッグ＋下部ズームバー＋PCマウス/ホイール対応
   * - shape: 'rect'（カバー画像） | 'circle'（プロフィールアイコン丸型）
   */
  _openCoverCropDialog(options) {
    return this.openImageCropDialog(options);
  }

  openImageCropDialog({
    imageUrl,
    initialPosX = 50,
    initialPosY = 50,
    initialScale = 1,
    shape = 'rect',
    aspectRatio = '',
    title = '',
    subtitle = '',
    guideLabel = '表示される範囲',
    onApply,
  }) {
    if (!imageUrl) return;
    this._cleanupCoverCrop?.();
    this._cleanupCoverCrop = null;

    const isCircle = shape === 'circle';
    const effectiveAspect = aspectRatio || (isCircle ? '1 / 1' : '390 / 292');
    const dialogTitle =
      title || (isCircle ? 'プロフィール写真の表示範囲を調整' : 'カバー写真の表示範囲を調整');
    const dialogSub =
      subtitle || '1本指で位置移動・2本指ピンチまたは下のバーで拡大縮小';
    const effectiveGuideLabel = guideLabel || '表示される範囲';

    const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
    let draftPosX = clamp(Number(initialPosX ?? 50), 0, 100);
    let draftPosY = clamp(Number(initialPosY ?? 50), 0, 100);
    let draftScale = clamp(Number(initialScale ?? 1) || 1, 1, 2.5);

    const overlay = document.createElement('div');
    overlay.className = 'cover-crop-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', dialogTitle);
    overlay.innerHTML = `
      <div class="cover-crop-backdrop" data-crop-cancel></div>
      <div class="cover-crop-dialog">
        <div class="cover-crop-header">
          <div>
            <h3 class="cover-crop-title">${escapeHtml(dialogTitle)}</h3>
            <p class="cover-crop-sub">${escapeHtml(dialogSub)}</p>
          </div>
          <button type="button" class="icon-btn" data-crop-cancel aria-label="閉じる">✕</button>
        </div>
        <div class="cover-crop-body">
          <div class="cover-crop-stage ${isCircle ? 'is-circle' : ''}" id="cover-crop-stage">
            <div class="cover-crop-frame ${isCircle ? 'is-circle' : ''}" id="cover-crop-frame" style="--crop-aspect: ${escapeHtml(effectiveAspect)};">
              <img class="cover-crop-img" id="cover-crop-img" src="${escapeHtml(imageUrl)}" alt="画像調整プレビュー" draggable="false" />
              <div class="cover-crop-guide-mask ${isCircle ? 'is-circle' : ''}" aria-hidden="true">
                <div class="cover-crop-grid" aria-hidden="true"></div>
              </div>
              <span class="cover-crop-guide-label" aria-hidden="true">${escapeHtml(effectiveGuideLabel)}</span>
            </div>
            <span class="cover-crop-stage-badge" id="cover-crop-scale-badge">1.00×</span>
          </div>
          <div class="cover-crop-controls">
            <button type="button" class="cover-crop-zoom-btn" id="cover-crop-zoom-out" aria-label="縮小">−</button>
            <input type="range" class="cover-crop-slider" id="cover-crop-slider" min="100" max="250" step="1" value="${Math.round(draftScale * 100)}" aria-label="拡大率" />
            <button type="button" class="cover-crop-zoom-btn" id="cover-crop-zoom-in" aria-label="拡大">＋</button>
            <button type="button" class="cover-crop-reset-btn" id="cover-crop-reset">リセット</button>
          </div>
        </div>
        <div class="cover-crop-footer">
          <button type="button" class="btn btn-secondary" data-crop-cancel>キャンセル</button>
          <button type="button" class="btn btn-primary btn-grow" id="cover-crop-apply">この範囲で決定</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    this._syncBodyScrollLock();

    const stage = overlay.querySelector('#cover-crop-stage');
    const frame = overlay.querySelector('#cover-crop-frame');
    const img = overlay.querySelector('#cover-crop-img');
    const scaleBadge = overlay.querySelector('#cover-crop-scale-badge');
    const slider = overlay.querySelector('#cover-crop-slider');
    const zoomOutBtn = overlay.querySelector('#cover-crop-zoom-out');
    const zoomInBtn = overlay.querySelector('#cover-crop-zoom-in');
    const resetBtn = overlay.querySelector('#cover-crop-reset');
    const applyBtn = overlay.querySelector('#cover-crop-apply');

    const syncVisuals = () => {
      if (img) {
        const px = Math.round(draftPosX);
        const py = Math.round(draftPosY);
        img.style.objectPosition = `${px}% ${py}%`;
        img.style.transform = `scale(${draftScale.toFixed(2)})`;
        img.style.transformOrigin = `${px}% ${py}%`;
      }
      if (scaleBadge) {
        scaleBadge.textContent = `${draftScale.toFixed(2)}×`;
      }
      if (slider) {
        slider.value = String(Math.round(draftScale * 100));
      }
      if (zoomOutBtn) zoomOutBtn.disabled = draftScale <= 1.001;
      if (zoomInBtn) zoomInBtn.disabled = draftScale >= 2.499;
    };
    syncVisuals();

    // タッチ操作（1本指パン＆2本指ピンチイン/アウト：iOS Safari / Android Chrome 両対応）
    let touchMode = 'idle'; // 'idle' | 'pan' | 'pinch'
    let panStartX = 0;
    let panStartY = 0;
    let panStartPosX = draftPosX;
    let panStartPosY = draftPosY;
    let pinchStartDist = 1;
    let pinchStartScale = draftScale;
    let pinchStartMidX = 0;
    let pinchStartMidY = 0;
    let pinchStartPosX = draftPosX;
    let pinchStartPosY = draftPosY;

    const getTouchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onStageTouchStart = (e) => {
      if (e.touches.length === 1) {
        const t = e.touches[0];
        touchMode = 'pan';
        panStartX = t.clientX;
        panStartY = t.clientY;
        panStartPosX = draftPosX;
        panStartPosY = draftPosY;
        stage.classList.add('is-dragging');
        if (e.cancelable) e.preventDefault();
      } else if (e.touches.length >= 2) {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        touchMode = 'pinch';
        pinchStartDist = Math.max(10, getTouchDist(t1, t2));
        pinchStartScale = draftScale;
        pinchStartMidX = (t1.clientX + t2.clientX) / 2;
        pinchStartMidY = (t1.clientY + t2.clientY) / 2;
        pinchStartPosX = draftPosX;
        pinchStartPosY = draftPosY;
        stage.classList.add('is-dragging');
        if (e.cancelable) e.preventDefault();
      }
    };

    const onStageTouchMove = (e) => {
      if (e.cancelable) e.preventDefault();
      const rect = (frame || stage).getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);

      if (touchMode === 'pinch' && e.touches.length >= 2) {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = getTouchDist(t1, t2);
        const midX = (t1.clientX + t2.clientX) / 2;
        const midY = (t1.clientY + t2.clientY) / 2;
        const nextScale = clamp(pinchStartScale * (dist / pinchStartDist), 1, 2.5);
        draftScale = nextScale;
        const sensitivity = 110 / Math.sqrt(nextScale);
        draftPosX = clamp(pinchStartPosX - ((midX - pinchStartMidX) / w) * sensitivity, 0, 100);
        draftPosY = clamp(pinchStartPosY - ((midY - pinchStartMidY) / h) * sensitivity, 0, 100);
        syncVisuals();
      } else if (touchMode === 'pan' && e.touches.length === 1) {
        const t = e.touches[0];
        const sensitivity = 120 / Math.sqrt(draftScale);
        draftPosX = clamp(panStartPosX - ((t.clientX - panStartX) / w) * sensitivity, 0, 100);
        draftPosY = clamp(panStartPosY - ((t.clientY - panStartY) / h) * sensitivity, 0, 100);
        syncVisuals();
      }
    };

    const onStageTouchEnd = (e) => {
      if (e.touches.length === 1) {
        // 2本指から1本指に戻ったときは残った指を基準に滑らかに引き継ぐ
        const t = e.touches[0];
        touchMode = 'pan';
        panStartX = t.clientX;
        panStartY = t.clientY;
        panStartPosX = draftPosX;
        panStartPosY = draftPosY;
      } else if (e.touches.length === 0) {
        touchMode = 'idle';
        stage.classList.remove('is-dragging');
      }
    };

    // iOS Safari 固有のページピンチズーム誤作動を完全に防止
    const preventSafariGesture = (e) => {
      if (e.cancelable) e.preventDefault();
    };

    // ステージ外の背景スワイプによる背面スクロール・更新を防止
    const onOverlayTouchMove = (e) => {
      if (e.target === slider) return;
      if (!stage.contains(e.target) && e.cancelable) {
        e.preventDefault();
      }
    };

    // PC マウスドラッグ＆ホイール拡大縮小
    let mouseDragging = false;
    let mouseStartX = 0;
    let mouseStartY = 0;
    let mouseStartPosX = draftPosX;
    let mouseStartPosY = draftPosY;

    const onMouseDown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      mouseDragging = true;
      mouseStartX = e.clientX;
      mouseStartY = e.clientY;
      mouseStartPosX = draftPosX;
      mouseStartPosY = draftPosY;
      stage.classList.add('is-dragging');
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    };

    const onMouseMove = (e) => {
      if (!mouseDragging) return;
      e.preventDefault();
      const rect = (frame || stage).getBoundingClientRect();
      const sensitivity = 120 / Math.sqrt(draftScale);
      draftPosX = clamp(mouseStartPosX - ((e.clientX - mouseStartX) / Math.max(1, rect.width)) * sensitivity, 0, 100);
      draftPosY = clamp(mouseStartPosY - ((e.clientY - mouseStartY) / Math.max(1, rect.height)) * sensitivity, 0, 100);
      syncVisuals();
    };

    const onMouseUp = () => {
      mouseDragging = false;
      stage.classList.remove('is-dragging');
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    const onStageWheel = (e) => {
      e.preventDefault();
      draftScale = clamp(draftScale - e.deltaY * 0.0015, 1, 2.5);
      syncVisuals();
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeDialog();
      }
    };

    const closeDialog = () => {
      const fn = this._cleanupCoverCrop;
      this._cleanupCoverCrop = null;
      fn?.();
    };

    stage.addEventListener('touchstart', onStageTouchStart, { passive: false });
    stage.addEventListener('touchmove', onStageTouchMove, { passive: false });
    stage.addEventListener('touchend', onStageTouchEnd, { passive: false });
    stage.addEventListener('touchcancel', onStageTouchEnd, { passive: false });
    stage.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    stage.addEventListener('gesturechange', preventSafariGesture, { passive: false });
    stage.addEventListener('gestureend', preventSafariGesture, { passive: false });
    stage.addEventListener('mousedown', onMouseDown);
    stage.addEventListener('wheel', onStageWheel, { passive: false });
    overlay.addEventListener('touchmove', onOverlayTouchMove, { passive: false });
    document.addEventListener('keydown', onKeyDown, true);

    slider?.addEventListener('input', () => {
      draftScale = clamp(Number(slider.value) / 100, 1, 2.5);
      syncVisuals();
    });
    zoomOutBtn?.addEventListener('click', () => {
      draftScale = clamp(draftScale - 0.15, 1, 2.5);
      syncVisuals();
    });
    zoomInBtn?.addEventListener('click', () => {
      draftScale = clamp(draftScale + 0.15, 1, 2.5);
      syncVisuals();
    });
    resetBtn?.addEventListener('click', () => {
      draftPosX = 50;
      draftPosY = 50;
      draftScale = 1;
      syncVisuals();
    });

    overlay.querySelectorAll('[data-crop-cancel]').forEach((btn) => {
      btn.addEventListener('click', closeDialog);
    });
    applyBtn?.addEventListener('click', () => {
      const result = {
        posX: Math.round(draftPosX),
        posY: Math.round(draftPosY),
        scale: Number(draftScale.toFixed(2)),
      };
      closeDialog();
      onApply?.(result);
    });

    this._cleanupCoverCrop = () => {
      stage.removeEventListener('touchstart', onStageTouchStart);
      stage.removeEventListener('touchmove', onStageTouchMove);
      stage.removeEventListener('touchend', onStageTouchEnd);
      stage.removeEventListener('touchcancel', onStageTouchEnd);
      stage.removeEventListener('gesturestart', preventSafariGesture);
      stage.removeEventListener('gesturechange', preventSafariGesture);
      stage.removeEventListener('gestureend', preventSafariGesture);
      stage.removeEventListener('mousedown', onMouseDown);
      stage.removeEventListener('wheel', onStageWheel);
      overlay.removeEventListener('touchmove', onOverlayTouchMove);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      this._syncBodyScrollLock();
    };
  }

  /**
   * 車両登録・編集モーダル
   */
  openBikeModal({
    bike = null,
    defaultVehicleType = 'bike',
    defaultOwnershipType = 'owned',
    existingPhotoResolvedUrl = '',
    isOwner = true,
    isShared = false,
    sharedMemberCount = 0,
    onOpenShare = null,
    onPreviewTheme,
    onCancelTheme,
    onSave,
    onDelete,
  }) {
    const isEdit = Boolean(bike);
    let selectedVehicleType = bike?.vehicle_type === 'car' ? 'car' : defaultVehicleType === 'car' ? 'car' : 'bike';
    let selectedOwnershipType =
      bike?.ownership_type === 'rental' || bike?.ownership_type === 'wishlist'
        ? bike.ownership_type
        : defaultOwnershipType === 'rental' || defaultOwnershipType === 'wishlist'
          ? defaultOwnershipType
          : 'owned';
    let selectedCurrency = normalizeCurrencyCode(bike?.currency, 'JPY');

    const initialPhotoPath = bike?.photo_url || '';
    const defaultOilInterval =
      Number(bike?.oil_change_interval_km) ||
      (selectedVehicleType === 'car' ? 5000 : APP_CONFIG.OIL_CHANGE_INTERVAL_KM || 3000);
    const defaultFuelType = bike?.default_fuel_type || '';
    const selectedCooling = bike?.cooling_type || '';
    let selectedCategory = bike?.bike_category || '';
    const initialTheme = resolveBikeTheme(bike || 'yamaha_blue');
    let selectedThemePreset = initialTheme.preset; // string | null (null = custom)
    let selectedThemePrimary = initialTheme.primary;
    let selectedThemeAccent = initialTheme.accent;
    let selectedThemeFinish = initialTheme.finish;
    const isInitiallyCustomTheme = initialTheme.isCustom;
    let isSubmitting = false;

    const showPlateChecked = bike ? bike.show_license_plate !== false : true;
    const rental = bike?.rental_info && typeof bike.rental_info === 'object' ? bike.rental_info : {};
    const initialOwnedStartDate = String(bike?.owned_start_date || rental.owned_start_date || '').trim();
    const initialOwnedEndDate = String(bike?.owned_end_date || rental.owned_end_date || '').trim();
    const hasOwnershipPeriod = Boolean(initialOwnedStartDate || initialOwnedEndDate);
    const frontTire = bike?.tires_info?.front || {};
    const rearTire = bike?.tires_info?.rear || {};
    const carTireAll =
      bike?.tires_info?.all &&
      (bike.tires_info.all.brand ||
        bike.tires_info.all.size ||
        bike.tires_info.all.installed_odo != null ||
        bike.tires_info.all.interval_km != null)
        ? bike.tires_info.all
        : selectedVehicleType === 'car'
          ? frontTire
          : {};
    const carTireNote = bike?.tires_info?.note || '';

    const hasTireData = Boolean(
      frontTire.brand ||
        frontTire.size ||
        frontTire.installed_odo != null ||
        frontTire.interval_km != null ||
        rearTire.brand ||
        rearTire.size ||
        rearTire.installed_odo != null ||
        rearTire.interval_km != null ||
        carTireAll.brand ||
        carTireAll.size ||
        carTireAll.installed_odo != null ||
        carTireAll.interval_km != null ||
        carTireNote
    );
    const hasQuickSpecs = Boolean(
      (bike?.front_tire_pressure || '').trim() ||
        (bike?.rear_tire_pressure || '').trim() ||
        (bike?.oil_capacity || '').trim()
    );
    const hasBikeType = Boolean(selectedCooling || selectedCategory);

    let hasExistingPhoto = Boolean(initialPhotoPath);
    let removeExistingPhoto = false;
    let newCompressedPhoto = null;
    let isCompressing = false;

    let posX = Math.max(0, Math.min(100, Number(bike?.photo_pos_x ?? 50)));
    let posY = Math.max(0, Math.min(100, Number(bike?.photo_pos_y ?? 50)));
    let photoScale = Math.max(1, Math.min(2.5, Number(bike?.photo_scale ?? 1) || 1));

    const themeCategoriesHtml = THEME_PRESET_CATEGORIES.map((cat) => {
      const items = BIKE_THEME_COLORS.filter((c) => c.category === cat.id);
      if (items.length === 0) return '';
      return `
        <div class="theme-category-block">
          <div class="theme-category-label">${escapeHtml(cat.label)}</div>
          <div class="color-swatch-grid is-miniature" role="radiogroup" aria-label="${escapeHtml(cat.label)}">
            ${items
              .map((c) => {
                const { cssVars } = computeVehicleThemeTokens(c.id);
                const finishLabel = THEME_FINISH_META[c.finish]?.label || c.finish;
                const chipStyle = [
                  `background:${cssVars['--v-btn-bg']}`,
                  `border:${cssVars['--v-btn-border']}`,
                  `--v-glint-bg:${cssVars['--v-glint-bg']}`,
                  `--v-glint-shadow:${cssVars['--v-glint-shadow']}`,
                  `--v-bar-bg-active:${cssVars['--v-bar-bg-active']}`,
                ].join(';');
                return `
                  <button type="button" class="color-swatch-btn is-miniature is-finish-${c.finish} ${c.id === selectedThemePreset ? 'is-active' : ''}"
                    data-theme-preset="${c.id}"
                    aria-label="${escapeHtml(c.name)}（${escapeHtml(finishLabel)}）"
                    title="${escapeHtml(c.name)}（${escapeHtml(finishLabel)}）">
                    <span class="color-swatch-chip" data-theme-finish="${escapeHtml(c.finish)}" style="${chipStyle}">
                      <span class="color-swatch-finish-pill">${escapeHtml(finishLabel)}</span>
                      <span class="color-swatch-chip-bar" style="background:${cssVars['--v-bar-bg-active']};"></span>
                    </span>
                    <span class="color-swatch-caption">${escapeHtml(c.name)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }).join('');

    const customFinishOptionsHtml = CUSTOM_THEME_FINISH_OPTIONS.map((f) => {
      const isSelected = selectedThemeFinish === f.id;
      return `
        <button type="button" class="custom-finish-chip ${isSelected ? 'is-active' : ''}" data-custom-finish="${f.id}">
          ${escapeHtml(f.label)}
        </button>
      `;
    }).join('');

    const coolingOptionsHtml = COOLING_TYPES.map(
      (c) => `
      <label class="segment-option">
        <input type="radio" name="cooling_type" value="${c.id}" ${selectedCooling === c.id ? 'checked' : ''} />
        <span>${c.icon ? `${c.icon} ` : ''}${escapeHtml(c.label)}</span>
      </label>
    `
    ).join('');

    this.onCloseCallback = () => onCancelTheme?.();

    this._openShell({
      title: isEdit ? '車両情報を編集' : '新しい車両を登録',
      subtitle: 'バイク・車、所有車両・レンタル/代車のどちらにも対応しています',
      bodyHtml: `
        <form id="bike-form" class="form-stack">
          ${
            isEdit && typeof onOpenShare === 'function'
              ? `
            <button type="button" class="bike-share-entry-btn ${isShared ? 'is-shared' : ''}" id="bike-open-share-btn">
              <div class="bike-share-entry-left">
                <span class="bike-share-entry-title">👥 ${
                  isOwner
                    ? isShared
                      ? `この車両を共有中（メンバー ${sharedMemberCount}人）`
                      : 'この車両を共有'
                    : '共有車両として参加中'
                }</span>
                <span class="bike-share-entry-sub">${
                  isOwner
                    ? '招待コードの発行・共有メンバーの管理'
                    : '共有情報の確認・共有からの退出（車両削除はオーナーのみ）'
                }</span>
              </div>
              <span class="bike-share-entry-arrow">›</span>
            </button>
          `
              : ''
          }
          <!-- カバー画像（任意・一番上） -->
          <div class="field" id="bike-cover-field">
            <label>カバー画像（任意）</label>
            <div class="cover-preview-slot" id="bike-cover-preview"></div>
            <div class="photo-picker-row">
              <label class="photo-picker-btn" for="bike-photo-library">
                <span>🖼️ 写真を選択</span>
                <input id="bike-photo-library" type="file" accept="image/*" hidden />
              </label>
              <label class="photo-picker-btn" for="bike-photo-camera">
                <span>📷 カメラで撮影</span>
                <input id="bike-photo-camera" type="file" accept="image/*" capture="environment" hidden />
              </label>
            </div>
            <div class="compression-status" id="bike-compress-status" hidden></div>
          </div>

          <div class="field">
            <label for="bike-name">車両名 <span class="req">*</span></label>
            <input id="bike-name" name="name" type="text" required maxlength="60"
              placeholder="例: YZF-R15 / G6 125 / Fit e:HEV"
              value="${escapeHtml(bike?.name || '')}" />
          </div>

          <div class="field">
            <label for="bike-manufacturer">
              メーカー（任意）
              <span class="field-hint">プリセットまたは自由入力</span>
            </label>
            <input id="bike-manufacturer" name="manufacturer" type="text" maxlength="40"
              placeholder="例: Yamaha / Honda / Toyota / Vespa"
              value="${escapeHtml(bike?.manufacturer || '')}" />
            <div class="quick-chip-row is-compact" id="bike-maker-chips"></div>
          </div>

          <div class="field-row">
            <div class="field">
              <label>車両種別</label>
              <div class="segment-group" role="radiogroup" aria-label="車両種別">
                <label class="segment-option">
                  <input type="radio" name="vehicle_type" value="bike" ${selectedVehicleType === 'bike' ? 'checked' : ''} />
                  <span>🏍️ バイク</span>
                </label>
                <label class="segment-option">
                  <input type="radio" name="vehicle_type" value="car" ${selectedVehicleType === 'car' ? 'checked' : ''} />
                  <span>🚗 車</span>
                </label>
              </div>
            </div>
            <div class="field">
              <label>所有区分</label>
              <div class="segment-group is-3col" role="radiogroup" aria-label="所有区分">
                <label class="segment-option">
                  <input type="radio" name="ownership_type" value="owned" ${selectedOwnershipType === 'owned' ? 'checked' : ''} />
                  <span>所有</span>
                </label>
                <label class="segment-option">
                  <input type="radio" name="ownership_type" value="rental" ${selectedOwnershipType === 'rental' ? 'checked' : ''} />
                  <span>レンタル</span>
                </label>
                <label class="segment-option">
                  <input type="radio" name="ownership_type" value="wishlist" ${selectedOwnershipType === 'wishlist' ? 'checked' : ''} />
                  <span>気になる</span>
                </label>
              </div>
            </div>
          </div>

          <div class="field">
            <label for="bike-model-year">年式 / 型式（任意）</label>
            <input id="bike-model-year" name="model_year_code" type="text" maxlength="50"
              placeholder="例: 2023年式 / 8BK-RG74J"
              value="${escapeHtml(bike?.model_year_code || '')}" />
          </div>

          <div class="field-row" id="bike-cc-odo-row">
            <div class="field">
              <label for="bike-cc">排気量 (cc)</label>
              <input id="bike-cc" name="displacement_cc" type="number" inputmode="numeric" min="0" max="10000" step="1"
                placeholder="例: 155 / 1500"
                value="${bike?.displacement_cc ?? ''}" />
            </div>
            <div class="field" id="bike-odo-field">
              <label for="bike-odo">初期オドメーター (km) <span class="req">*</span></label>
              <input id="bike-odo" name="initial_odometer" type="number" inputmode="decimal" required min="0" step="0.1"
                placeholder="例: 12000"
                value="${bike?.initial_odometer ?? 0}" />
            </div>
          </div>

          <!-- ナンバー（任意）＋ ヒーロー表示 ON/OFF -->
          <div class="plate-field-box" id="bike-plate-box" ${selectedOwnershipType === 'wishlist' ? 'hidden' : ''}>
            <div class="field">
              <label for="bike-license-plate">ナンバー（任意）</label>
              <input id="bike-license-plate" name="license_plate" type="text" maxlength="30"
                placeholder="例: 品川 500 あ 12-34 / ABC-1234"
                value="${escapeHtml(bike?.license_plate || '')}" />
            </div>
            <label class="toggle-row is-compact" for="bike-show-plate">
              <div>
                <strong>ヘッダーに表示する</strong>
                <p class="toggle-desc">ONにすると車両ヘッダーの下部に表示されます</p>
              </div>
              <input id="bike-show-plate" name="show_license_plate" type="checkbox" class="toggle-switch" ${showPlateChecked ? 'checked' : ''} />
            </label>
          </div>

          <div class="field" id="bike-currency-field" ${selectedOwnershipType === 'wishlist' ? 'hidden' : ''}>
            <label>基準通貨 <span class="req">*</span></label>
            <div class="currency-select-grid" role="radiogroup" aria-label="基準通貨">
              ${CURRENCY_ORDER.map((code) => {
                const cm = CURRENCIES[code];
                return `
                  <label class="segment-option currency-option">
                    <input type="radio" name="currency" value="${code}" ${selectedCurrency === code ? 'checked' : ''} />
                    <span><strong>${cm.symbol} ${code}</strong><small>${cm.name}</small></span>
                  </label>
                `;
              }).join('')}
            </div>
          </div>

          <!-- デフォルト油種（基準通貨で瞬時切替） -->
          <div class="field">
            <label for="bike-fuel-type">
              ガソリンの種類（デフォルト油種）
              <span class="field-hint">給油時に自動入力</span>
            </label>
            <input id="bike-fuel-type" name="default_fuel_type" type="text" maxlength="30"
              placeholder="${escapeHtml(getFuelTypePlaceholderByCurrency(selectedCurrency))}"
              value="${escapeHtml(defaultFuelType)}" />
            <div class="quick-chip-row" id="bike-fuel-chips"></div>
          </div>

          <!-- 所有車両専用ブロック（レンタル・気になる時は自動非表示） -->
          <div id="bike-owned-only-section" class="form-stack" ${selectedOwnershipType !== 'owned' ? 'hidden' : ''}>
            <div class="field">
              <label for="bike-oil-interval">
                オイル交換の目安 (km) <span class="req">*</span>
                <span class="field-hint">トラッカーに反映</span>
              </label>
              <input id="bike-oil-interval" name="oil_change_interval_km" type="number" inputmode="numeric" required min="100" max="50000" step="100"
                placeholder="例: 3000"
                value="${defaultOilInterval}" />
              <div class="quick-chip-row" id="bike-oil-chips"></div>
            </div>

            <!-- 車両タイプ（デフォルト収納・整備Tips連動） -->
            <details class="form-details-box" id="bike-type-details">
              <summary class="details-summary-row">
                <span>🏷️ 車両タイプ（整備Tips連動）</span>
                ${hasBikeType ? '<span class="details-set-badge">設定済</span>' : ''}
              </summary>
              <div class="form-details-body">
                <div class="field" id="bike-cooling-field" ${selectedVehicleType === 'car' ? 'hidden' : ''}>
                  <label>冷却方式</label>
                  <div class="segment-group is-3col" role="radiogroup" aria-label="冷却方式">
                    ${coolingOptionsHtml}
                  </div>
                </div>
                <div class="field">
                  <label>車種カテゴリ</label>
                  <div class="category-grid" id="bike-category-grid"></div>
                </div>
              </div>
            </details>

            <!-- クイック整備スペック（デフォルト収納） -->
            <details class="form-details-box" id="bike-quick-specs-details">
              <summary class="details-summary-row">
                <span id="bike-quick-specs-title">📋 クイック整備スペック</span>
                ${hasQuickSpecs ? '<span class="details-set-badge">設定済</span>' : ''}
              </summary>
              <div class="form-details-body">
                <div class="field-row">
                  <div class="field">
                    <label for="bike-front-psi">指定空気圧 (フロント)</label>
                    <input id="bike-front-psi" name="front_tire_pressure" type="text" maxlength="30"
                      placeholder="例: 230kPa / 29psi"
                      value="${escapeHtml(bike?.front_tire_pressure || '')}" />
                  </div>
                  <div class="field">
                    <label for="bike-rear-psi">指定空気圧 (リア)</label>
                    <input id="bike-rear-psi" name="rear_tire_pressure" type="text" maxlength="30"
                      placeholder="例: 220kPa / 32psi"
                      value="${escapeHtml(bike?.rear_tire_pressure || '')}" />
                  </div>
                </div>
                <div class="field">
                  <label for="bike-oil-cap">オイル規定量</label>
                  <input id="bike-oil-cap" name="oil_capacity" type="text" maxlength="40"
                    placeholder="例: 0.8L / 3.4L"
                    value="${escapeHtml(bike?.oil_capacity || '')}" />
                </div>
              </div>
            </details>

            <!-- タイヤ管理（バイク: 前後別 / 車: 4本共通・デフォルト収納） -->
            <details class="form-details-box" id="bike-tires-details">
              <summary class="details-summary-row">
                <span id="bike-tires-summary-title">${selectedVehicleType === 'car' ? '🛞 タイヤ情報（4本共通）' : '🛞 前後タイヤ情報（銘柄／サイズ／距離／目安）'}</span>
                ${hasTireData ? '<span class="details-set-badge">設定済</span>' : ''}
              </summary>
              <div class="form-details-body">
                <!-- バイク用: フロント・リア別 -->
                <div id="bike-tires-moto-wrap" class="form-stack" ${selectedVehicleType === 'car' ? 'hidden' : ''}>
                  <div class="tire-sub-title">フロントタイヤ</div>
                  <div class="field-row">
                    <div class="field">
                      <label for="bike-ft-brand">タイヤ銘柄</label>
                      <input id="bike-ft-brand" name="front_tire_brand" type="text" maxlength="50"
                        placeholder="例: Michelin City Grip 2"
                        value="${escapeHtml(frontTire.brand || '')}" />
                    </div>
                    <div class="field">
                      <label for="bike-ft-size">タイヤサイズ</label>
                      <input id="bike-ft-size" name="front_tire_size" type="text" maxlength="30"
                        placeholder="例: 120/70-13"
                        value="${escapeHtml(frontTire.size || '')}" />
                    </div>
                  </div>
                  <div class="field-row">
                    <div class="field">
                      <label for="bike-ft-odo">交換時 ODO (km)</label>
                      <input id="bike-ft-odo" name="front_tire_odo" type="number" inputmode="decimal" min="0" step="0.1"
                        placeholder="例: 12000"
                        value="${frontTire.installed_odo ?? ''}" />
                    </div>
                    <div class="field">
                      <label for="bike-ft-int">交換目安 (km・任意)</label>
                      <input id="bike-ft-int" name="front_tire_interval" type="number" inputmode="numeric" min="100" step="100"
                        placeholder="例: 10000"
                        value="${frontTire.interval_km ?? ''}" />
                    </div>
                  </div>

                  <div class="tire-sub-title" style="margin-top:6px;">リアタイヤ</div>
                  <div class="field-row">
                    <div class="field">
                      <label for="bike-rt-brand">タイヤ銘柄</label>
                      <input id="bike-rt-brand" name="rear_tire_brand" type="text" maxlength="50"
                        placeholder="例: Michelin City Grip 2"
                        value="${escapeHtml(rearTire.brand || '')}" />
                    </div>
                    <div class="field">
                      <label for="bike-rt-size">タイヤサイズ</label>
                      <input id="bike-rt-size" name="rear_tire_size" type="text" maxlength="30"
                        placeholder="例: 130/70-13"
                        value="${escapeHtml(rearTire.size || '')}" />
                    </div>
                  </div>
                  <div class="field-row">
                    <div class="field">
                      <label for="bike-rt-odo">交換時 ODO (km)</label>
                      <input id="bike-rt-odo" name="rear_tire_odo" type="number" inputmode="decimal" min="0" step="0.1"
                        placeholder="例: 12000"
                        value="${rearTire.installed_odo ?? ''}" />
                    </div>
                    <div class="field">
                      <label for="bike-rt-int">交換目安 (km・任意)</label>
                      <input id="bike-rt-int" name="rear_tire_interval" type="number" inputmode="numeric" min="100" step="100"
                        placeholder="例: 8000"
                        value="${rearTire.interval_km ?? ''}" />
                    </div>
                  </div>
                </div>

                <!-- 車用: 4本共通（1セット）＋ 異径車向け補足メモ -->
                <div id="bike-tires-car-wrap" class="form-stack" ${selectedVehicleType === 'car' ? '' : 'hidden'}>
                  <div class="tire-sub-title">4本共通（1セット）</div>
                  <div class="field-row">
                    <div class="field">
                      <label for="bike-ct-brand">タイヤ銘柄</label>
                      <input id="bike-ct-brand" name="car_tire_brand" type="text" maxlength="50"
                        placeholder="例: Yokohama BluEarth-GT"
                        value="${escapeHtml(carTireAll.brand || '')}" />
                    </div>
                    <div class="field">
                      <label for="bike-ct-size">タイヤサイズ</label>
                      <input id="bike-ct-size" name="car_tire_size" type="text" maxlength="30"
                        placeholder="例: 185/60R15"
                        value="${escapeHtml(carTireAll.size || '')}" />
                    </div>
                  </div>
                  <div class="field-row">
                    <div class="field">
                      <label for="bike-ct-odo">交換時 ODO (km)</label>
                      <input id="bike-ct-odo" name="car_tire_odo" type="number" inputmode="decimal" min="0" step="0.1"
                        placeholder="例: 18000"
                        value="${carTireAll.installed_odo ?? ''}" />
                    </div>
                    <div class="field">
                      <label for="bike-ct-int">交換目安 (km・任意)</label>
                      <input id="bike-ct-int" name="car_tire_interval" type="number" inputmode="numeric" min="100" step="100"
                        placeholder="例: 30000"
                        value="${carTireAll.interval_km ?? ''}" />
                    </div>
                  </div>
                  <div class="field">
                    <label for="bike-ct-note">補足メモ（前後異径サイズ等・任意）</label>
                    <input id="bike-ct-note" name="car_tire_note" type="text" maxlength="100"
                      placeholder="例: F 225/40R18 / R 255/35R18、スタッドレス併用など"
                      value="${escapeHtml(carTireNote)}" />
                  </div>
                </div>
              </div>
            </details>

            <!-- 所有期間（納車日・手放した日・デフォルト折りたたみ・メモの上） -->
            <details class="form-details-box" id="bike-ownership-period-details">
              <summary class="details-summary-row">
                <span>📅 所有期間（納車日・手放した日）</span>
                ${hasOwnershipPeriod ? '<span class="details-set-badge">設定済</span>' : ''}
              </summary>
              <div class="form-details-body">
                <div class="field-row">
                  <div class="field">
                    <label for="bike-owned-start-date">納車日</label>
                    <input id="bike-owned-start-date" name="owned_start_date" type="date"
                      value="${escapeHtml(initialOwnedStartDate)}" />
                  </div>
                  <div class="field">
                    <label for="bike-owned-end-date">手放した日</label>
                    <input id="bike-owned-end-date" name="owned_end_date" type="date"
                      value="${escapeHtml(initialOwnedEndDate)}" />
                  </div>
                </div>
                <span class="field-hint">記入するとヘッダーの ODO の下に「2026/9/17~」のように表示されます（未記入なら非表示）</span>
              </div>
            </details>
          </div>

          <div class="field">
            <label for="bike-memo">メモ</label>
            <textarea id="bike-memo" name="memo" rows="2" placeholder="特徴・ショップ連絡先・思い出メモなど">${escapeHtml(bike?.memo || '')}</textarea>
          </div>

          <!-- 車両ごとのテーマカラー＆塗装質感選択（編集モード時はデフォルト折りたたみ） -->
          <details class="form-section-box theme-picker-section theme-picker-details" id="bike-theme-section" ${isEdit ? '' : 'open'}>
            <summary class="theme-picker-summary">
              <span class="theme-picker-summary-left">
                <span class="theme-picker-caret" aria-hidden="true">▸</span>
                <span class="form-section-title">テーマカラー・塗装質感</span>
              </span>
              <span class="theme-picker-summary-right">
                <span class="theme-summary-mini-chip" id="bike-theme-summary-chip" aria-hidden="true"></span>
                <span class="theme-selected-name" id="bike-theme-name">${escapeHtml(initialTheme.name)}</span>
              </span>
            </summary>

            <div class="theme-picker-details-body">
              <div class="theme-live-preview-box" id="bike-theme-live-preview" aria-label="テーマカラーのリアルタイムプレビュー"></div>

              <div class="theme-categories-stack">
                ${themeCategoriesHtml}
              </div>

              <details class="custom-theme-details" id="bike-custom-theme-details" ${isInitiallyCustomTheme ? 'open' : ''}>
                <summary class="details-summary-row">
                  <span>カスタムカラーを作成</span>
                  <span class="details-set-badge ${isInitiallyCustomTheme ? '' : 'is-subtle'}" id="bike-custom-theme-badge">${isInitiallyCustomTheme ? 'カスタム中' : '自由配色'}</span>
                </summary>
                <div class="custom-theme-body">
                  <div class="custom-color-pickers-row">
                    <label class="custom-color-picker-card" for="bike-custom-primary">
                      <span class="custom-color-picker-title">メインカラー</span>
                      <span class="custom-color-picker-input-row">
                        <input type="color" id="bike-custom-primary" value="${escapeHtml(selectedThemePrimary)}" />
                        <code id="bike-custom-primary-hex">${escapeHtml(selectedThemePrimary.toUpperCase())}</code>
                      </span>
                    </label>
                    <label class="custom-color-picker-card" for="bike-custom-accent">
                      <span class="custom-color-picker-title">アクセントカラー</span>
                      <span class="custom-color-picker-input-row">
                        <input type="color" id="bike-custom-accent" value="${escapeHtml(selectedThemeAccent)}" />
                        <code id="bike-custom-accent-hex">${escapeHtml(selectedThemeAccent.toUpperCase())}</code>
                      </span>
                    </label>
                  </div>

                  <div class="field">
                    <label>塗装質感</label>
                    <div class="custom-finish-chip-row" id="bike-custom-finish-row" role="radiogroup" aria-label="塗装質感">
                      ${customFinishOptionsHtml}
                    </div>
                    <span class="field-hint" id="bike-custom-finish-desc">${escapeHtml(THEME_FINISH_META[selectedThemeFinish]?.desc || '')}</span>
                  </div>
                </div>
              </details>
            </div>
          </details>

          <div class="form-error" id="bike-form-error" hidden></div>

          <div class="form-actions">
            ${isEdit && isOwner ? `<button type="button" class="btn btn-danger-ghost" id="bike-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="bike-submit-btn">
              ${isEdit ? '変更を保存' : '車両を登録'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#bike-form');
        const openShareBtn = root.querySelector('#bike-open-share-btn');
        if (openShareBtn && typeof onOpenShare === 'function') {
          openShareBtn.addEventListener('click', () => {
            this.onCloseCallback = null;
            onCancelTheme?.();
            onOpenShare(bike);
          });
        }
        const errEl = root.querySelector('#bike-form-error');
        const submitBtn = root.querySelector('#bike-submit-btn');
        const previewSlot = root.querySelector('#bike-cover-preview');
        const statusEl = root.querySelector('#bike-compress-status');
        const libraryInput = root.querySelector('#bike-photo-library');
        const cameraInput = root.querySelector('#bike-photo-camera');
        const oilInput = root.querySelector('#bike-oil-interval');
        const fuelTypeInput = root.querySelector('#bike-fuel-type');
        const makerInput = root.querySelector('#bike-manufacturer');
        const themeNameEl = root.querySelector('#bike-theme-name');

        const makerChipsBox = root.querySelector('#bike-maker-chips');
        const fuelChipsBox = root.querySelector('#bike-fuel-chips');
        const oilChipsBox = root.querySelector('#bike-oil-chips');
        const categoryGrid = root.querySelector('#bike-category-grid');
        const coolingField = root.querySelector('#bike-cooling-field');
        const ownedOnlySection = root.querySelector('#bike-owned-only-section');
        const motoTiresWrap = root.querySelector('#bike-tires-moto-wrap');
        const carTiresWrap = root.querySelector('#bike-tires-car-wrap');
        const tiresSummaryTitle = root.querySelector('#bike-tires-summary-title');

        const renderMakerChips = () => {
          const makers = getManufacturerPresets(selectedVehicleType);
          makerChipsBox.innerHTML = makers
            .map(
              (m) =>
                `<button type="button" class="quick-chip ${m.toLowerCase() === makerInput.value.trim().toLowerCase() ? 'is-active' : ''}" data-maker-preset="${escapeHtml(m)}">${escapeHtml(m)}</button>`
            )
            .join('');
          makerChipsBox.querySelectorAll('[data-maker-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
              makerInput.value = btn.getAttribute('data-maker-preset');
              renderMakerChips();
            });
          });
        };

        const renderFuelChips = () => {
          const presets = getFuelTypePresetsByCurrency(selectedCurrency);
          fuelTypeInput.placeholder = getFuelTypePlaceholderByCurrency(selectedCurrency);
          fuelChipsBox.innerHTML = presets
            .map(
              (label) =>
                `<button type="button" class="quick-chip ${label === fuelTypeInput.value.trim() ? 'is-active' : ''}" data-bike-fuel-preset="${escapeHtml(label)}">${escapeHtml(label)}</button>`
            )
            .join('');
          fuelChipsBox.querySelectorAll('[data-bike-fuel-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
              fuelTypeInput.value = btn.getAttribute('data-bike-fuel-preset');
              renderFuelChips();
            });
          });
        };

        const renderOilChips = () => {
          const presets = selectedVehicleType === 'car' ? CAR_OIL_INTERVAL_PRESETS : OIL_INTERVAL_PRESETS;
          oilChipsBox.innerHTML = presets
            .map(
              (km) =>
                `<button type="button" class="quick-chip ${km === Number(oilInput.value) ? 'is-active' : ''}" data-oil-preset="${km}">${formatNumber(km)} km</button>`
            )
            .join('');
          oilChipsBox.querySelectorAll('[data-oil-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
              oilInput.value = btn.getAttribute('data-oil-preset');
              renderOilChips();
            });
          });
        };

        const renderCategoryChips = () => {
          const categories = getCategoriesByVehicleType(selectedVehicleType);
          if (!categories.some((c) => c.id === selectedCategory)) {
            selectedCategory = '';
          }
          categoryGrid.innerHTML = categories
            .map(
              (cat) => `
              <label class="category-chip">
                <input type="radio" name="bike_category" value="${cat.id}" ${selectedCategory === cat.id ? 'checked' : ''} />
                <span>${cat.icon ? `${cat.icon} ` : ''}${escapeHtml(cat.label)}</span>
              </label>
            `
            )
            .join('');
          categoryGrid.querySelectorAll('input[name="bike_category"]').forEach((r) => {
            r.addEventListener('change', () => {
              selectedCategory = r.value;
            });
          });
        };

        const syncVehicleTypeUi = () => {
          const isCar = selectedVehicleType === 'car';
          coolingField.hidden = isCar;
          if (motoTiresWrap) motoTiresWrap.hidden = isCar;
          if (carTiresWrap) carTiresWrap.hidden = !isCar;
          if (tiresSummaryTitle) {
            tiresSummaryTitle.textContent = isCar
              ? '🛞 タイヤ情報（4本共通）'
              : '🛞 前後タイヤ情報（銘柄／サイズ／距離／目安）';
          }
          renderMakerChips();
          renderOilChips();
          renderCategoryChips();
        };

        const ccOdoRow = root.querySelector('#bike-cc-odo-row');
        const odoField = root.querySelector('#bike-odo-field');
        const odoInput = root.querySelector('#bike-odo');
        const plateBox = root.querySelector('#bike-plate-box');
        const currencyField = root.querySelector('#bike-currency-field');

        const syncOwnershipUi = () => {
          const isRental = selectedOwnershipType === 'rental';
          const isWishlist = selectedOwnershipType === 'wishlist';
          const isNonOwned = isRental || isWishlist;
          ownedOnlySection.hidden = isNonOwned;
          oilInput.required = !isNonOwned;
          if (odoField) odoField.hidden = isNonOwned;
          if (odoInput) odoInput.required = !isNonOwned;
          if (ccOdoRow) ccOdoRow.classList.toggle('is-single-col', isNonOwned);
          if (plateBox) plateBox.hidden = isWishlist;
          if (currencyField) currencyField.hidden = isWishlist;
        };

        const syncCurrencyUi = () => {
          renderFuelChips();
        };

        form.querySelectorAll('input[name="vehicle_type"]').forEach((r) => {
          r.addEventListener('change', () => {
            const prevType = selectedVehicleType;
            selectedVehicleType = r.value === 'car' ? 'car' : 'bike';
            if (!isEdit && prevType !== selectedVehicleType) {
              if (selectedVehicleType === 'car' && Number(oilInput.value) === 3000) {
                oilInput.value = '5000';
              } else if (selectedVehicleType === 'bike' && Number(oilInput.value) === 5000) {
                oilInput.value = '3000';
              }
            }
            syncVehicleTypeUi();
          });
        });

        form.querySelectorAll('input[name="ownership_type"]').forEach((r) => {
          r.addEventListener('change', () => {
            selectedOwnershipType =
              r.value === 'rental' || r.value === 'wishlist' ? r.value : 'owned';
            syncOwnershipUi();
          });
        });

        form.querySelectorAll('input[name="currency"]').forEach((r) => {
          r.addEventListener('change', () => {
            selectedCurrency = normalizeCurrencyCode(r.value, 'JPY');
            syncCurrencyUi();
          });
        });

        const themeLivePreviewEl = root.querySelector('#bike-theme-live-preview');
        const themeSummaryChipEl = root.querySelector('#bike-theme-summary-chip');
        const customPrimaryInput = root.querySelector('#bike-custom-primary');
        const customAccentInput = root.querySelector('#bike-custom-accent');
        const customPrimaryHexEl = root.querySelector('#bike-custom-primary-hex');
        const customAccentHexEl = root.querySelector('#bike-custom-accent-hex');
        const customThemeBadgeEl = root.querySelector('#bike-custom-theme-badge');
        const customFinishDescEl = root.querySelector('#bike-custom-finish-desc');

        const getCurrentThemeDraft = () => ({
          theme_preset: selectedThemePreset,
          theme_primary: selectedThemePrimary,
          theme_accent: selectedThemeAccent,
          theme_finish: selectedThemeFinish,
          theme_color: selectedThemePreset || 'custom',
        });

        const renderThemeLivePreview = () => {
          const draft = getCurrentThemeDraft();
          const tokens = computeVehicleThemeTokens(draft);
          const { resolved, cssVars } = tokens;
          const finishLabel = THEME_FINISH_META[resolved.finish]?.label || resolved.finish;
          const pillStyleAttr = buildInlinePillStyleAttr(draft);
          const previewTitle = String(root.querySelector('#bike-name')?.value || '').trim() || 'マイ愛車';

          if (themeNameEl) {
            themeNameEl.textContent = resolved.isCustom
              ? resolved.name
              : `${resolved.name}・${finishLabel}`;
          }
          if (themeSummaryChipEl) {
            themeSummaryChipEl.style.background = cssVars['--v-btn-bg'];
            themeSummaryChipEl.style.border = cssVars['--v-btn-border'];
          }
          if (customThemeBadgeEl) {
            customThemeBadgeEl.textContent = resolved.isCustom ? 'カスタム中' : '自由配色';
            customThemeBadgeEl.classList.toggle('is-subtle', !resolved.isCustom);
          }
          if (customFinishDescEl) {
            customFinishDescEl.textContent = THEME_FINISH_META[resolved.finish]?.desc || '';
          }
          if (customPrimaryInput) customPrimaryInput.value = resolved.primary;
          if (customAccentInput) customAccentInput.value = resolved.accent;
          if (customPrimaryHexEl) customPrimaryHexEl.textContent = resolved.primary.toUpperCase();
          if (customAccentHexEl) customAccentHexEl.textContent = resolved.accent.toUpperCase();

          root.querySelectorAll('[data-theme-preset]').forEach((b) => {
            b.classList.toggle('is-active', Boolean(selectedThemePreset) && b.getAttribute('data-theme-preset') === selectedThemePreset);
          });
          root.querySelectorAll('[data-custom-finish]').forEach((b) => {
            const f = b.getAttribute('data-custom-finish');
            b.classList.toggle('is-active', f === selectedThemeFinish);
          });

          if (themeLivePreviewEl) {
            themeLivePreviewEl.innerHTML = `
              <div class="theme-preview-row">
                <div class="theme-preview-card-mini" style="--v-card-accent:${cssVars['--v-card-accent']};--v-card-accent-bright:${cssVars['--v-card-accent-bright']};background:linear-gradient(145deg, ${cssVars['--theme-ui-card-start']} 0%, ${cssVars['--theme-ui-card-end']} 100%);">
                  <span class="theme-preview-card-maker">${escapeHtml(finishLabel)}</span>
                  <strong class="theme-preview-card-name">${escapeHtml(previewTitle)}</strong>
                </div>
                <span class="theme-preview-action-btn" data-theme-finish="${escapeHtml(resolved.finish)}" style="--v-glint-bg:${cssVars['--v-glint-bg']};--v-glint-shadow:${cssVars['--v-glint-shadow']};--v-btn-text-shadow:${cssVars['--v-btn-text-shadow']};background:${cssVars['--v-btn-bg']};color:${cssVars['--v-btn-text']};border:${cssVars['--v-btn-border']};box-shadow:${cssVars['--v-btn-shadow']};">
                  ＋ 給油を記録
                </span>
              </div>
              <div class="theme-preview-pills-row">
                <span class="theme-preview-pill-a" style="${pillStyleAttr}">
                  ${escapeHtml(previewTitle)}
                </span>
                <span class="theme-preview-pill-b" style="${pillStyleAttr}">
                  <span class="theme-preview-pill-b-inner">
                    <span>${escapeHtml(previewTitle)}</span>
                    <span class="theme-preview-pill-b-bar"></span>
                  </span>
                </span>
              </div>
            `;
          }
        };

        const applyThemeDraftUpdate = (triggerAppPreview = true) => {
          renderThemeLivePreview();
          if (triggerAppPreview) {
            onPreviewTheme?.(getCurrentThemeDraft());
          }
        };

        root.querySelectorAll('[data-theme-preset]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const presetId = btn.getAttribute('data-theme-preset');
            const preset = getPresetById(presetId);
            if (!preset) return;
            selectedThemePreset = preset.id;
            selectedThemePrimary = preset.primary;
            selectedThemeAccent = preset.accent;
            selectedThemeFinish = preset.finish;
            applyThemeDraftUpdate(true);
          });
        });

        const handleCustomColorChange = () => {
          selectedThemePreset = null;
          selectedThemePrimary = normalizeThemeHex(customPrimaryInput?.value, selectedThemePrimary);
          selectedThemeAccent = normalizeThemeHex(customAccentInput?.value, selectedThemeAccent);
          if (selectedThemeFinish === 'mirror') selectedThemeFinish = 'twotone';
          applyThemeDraftUpdate(true);
        };

        customPrimaryInput?.addEventListener('input', handleCustomColorChange);
        customAccentInput?.addEventListener('input', handleCustomColorChange);

        root.querySelectorAll('[data-custom-finish]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const nextFinish = normalizeThemeFinish(btn.getAttribute('data-custom-finish'), 'gloss');
            selectedThemePreset = null;
            selectedThemeFinish = nextFinish;
            applyThemeDraftUpdate(true);
          });
        });

        root.querySelector('#bike-name')?.addEventListener('input', () => renderThemeLivePreview());
        renderThemeLivePreview();

        makerInput.addEventListener('input', renderMakerChips);
        oilInput.addEventListener('input', renderOilChips);
        fuelTypeInput.addEventListener('input', renderFuelChips);

        syncVehicleTypeUi();
        syncOwnershipUi();
        syncCurrencyUi();

        const getImgTransformStyle = () =>
          `object-position:${Math.round(posX)}% ${Math.round(posY)}%;transform:scale(${photoScale.toFixed(2)});transform-origin:${Math.round(posX)}% ${Math.round(posY)}%;`;

        const renderCoverPreview = () => {
          const activeUrl = newCompressedPhoto
            ? newCompressedPhoto.dataUrl
            : hasExistingPhoto && !removeExistingPhoto
              ? existingPhotoResolvedUrl || (initialPhotoPath.startsWith('data:') ? initialPhotoPath : '')
              : '';

          if (!activeUrl && !(hasExistingPhoto && !removeExistingPhoto)) {
            previewSlot.innerHTML = `
              <div class="cover-preview-empty">
                <span>🖼️ カバー画像未設定（長辺${APP_CONFIG.IMAGE_MAX_DIMENSION}px以下・JPEG ${Math.round(APP_CONFIG.IMAGE_JPEG_QUALITY * 100)}%に自動圧縮）</span>
              </div>
            `;
            return;
          }

          const badgeHtml = newCompressedPhoto
            ? `<span class="photo-badge is-compressed">${newCompressedPhoto.width}×${newCompressedPhoto.height}</span><span class="cover-preview-size">${formatBytes(newCompressedPhoto.originalSize)} → ${formatBytes(newCompressedPhoto.compressedSize)}</span>`
            : `<span class="photo-badge">登録済みカバー画像</span>`;
          const scaleLabel = photoScale > 1.01 ? ` (${photoScale.toFixed(2)}×)` : '';

          previewSlot.innerHTML = `
            <div class="cover-editor-wrap">
              <div class="cover-preview-box is-tappable" id="bike-cover-preview-trigger" role="button" tabindex="0" aria-label="カバー写真の表示範囲と拡大率を調整">
                ${
                  activeUrl
                    ? `<img class="cover-preview-img" src="${escapeHtml(activeUrl)}" alt="カバー画像プレビュー" style="${getImgTransformStyle()}" draggable="false" />`
                    : '<div class="cover-preview-empty">保存済み画像を読み込み中...</div>'
                }
                <div class="cover-preview-scrim"></div>
                <span class="cover-drag-hint">✂️ タップして位置・拡大を調整${scaleLabel}</span>
                <div class="cover-preview-overlay">${badgeHtml}</div>
                <button type="button" class="photo-remove-btn" id="bike-remove-cover-btn" aria-label="写真を外す">✕</button>
              </div>
            </div>
          `;

          previewSlot.querySelector('#bike-remove-cover-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (newCompressedPhoto) {
              newCompressedPhoto = null;
              statusEl.hidden = true;
            } else if (hasExistingPhoto) {
              removeExistingPhoto = true;
              hasExistingPhoto = false;
            }
            posX = 50;
            posY = 50;
            photoScale = 1;
            renderCoverPreview();
          });

          const trigger = previewSlot.querySelector('#bike-cover-preview-trigger');
          if (trigger && activeUrl) {
            const openAdjustWindow = () => {
              this._openCoverCropDialog({
                imageUrl: activeUrl,
                initialPosX: posX,
                initialPosY: posY,
                initialScale: photoScale,
                aspectRatio: '390 / 292',
                guideLabel: '表示される範囲',
                onApply: ({ posX: nextX, posY: nextY, scale: nextScale }) => {
                  posX = nextX;
                  posY = nextY;
                  photoScale = nextScale;
                  renderCoverPreview();
                },
              });
            };
            trigger.addEventListener('click', (e) => {
              if (e.target.closest('button')) return;
              openAdjustWindow();
            });
            trigger.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openAdjustWindow();
              }
            });
          }
        };

        const handleCoverSelect = async (fileList) => {
          const file = fileList && fileList[0];
          if (!file) return;

          isCompressing = true;
          submitBtn.disabled = true;
          errEl.hidden = true;
          statusEl.hidden = false;
          statusEl.className = 'compression-status is-working';
          statusEl.textContent = '重複チェックとカバー画像の圧縮を行っています...';

          try {
            const bikeScopeKey = bike?.id ? `bike_cover:${bike.id}` : 'bike_cover:new';
            const existingCoverList =
              !removeExistingPhoto && bike?.photo_url
                ? [{ path: bike.photo_url, url: existingPhotoUrl || '' }]
                : [];
            const inFormHashes = newCompressedPhoto?.dedupeHash ? [newCompressedPhoto.dedupeHash] : [];
            const dedupe = await filterDuplicatePhotoFiles([file], {
              scopeKey: bikeScopeKey,
              existingPhotos: existingCoverList,
              inFormHashes,
            });
            if (dedupe.accepted.length === 0) {
              statusEl.className = 'compression-status is-done';
              statusEl.textContent = dedupe.notificationMessage || '同じ写真がすでに設定されています';
              return;
            }
            const item = dedupe.accepted[0];
            const compressed = await compressImageFile(item.file, {
              maxDimension: APP_CONFIG.IMAGE_MAX_DIMENSION,
              quality: APP_CONFIG.IMAGE_JPEG_QUALITY,
              generateThumbnail: true,
              thumbMaxDimension: APP_CONFIG.IMAGE_THUMB_MAX_DIMENSION,
              thumbQuality: APP_CONFIG.IMAGE_THUMB_JPEG_QUALITY,
            });
            compressed.dedupeHash = { sha256: item.sha256, dhash: item.dhash, fileSize: item.fileSize };
            newCompressedPhoto = compressed;
            removeExistingPhoto = false;
            posX = 50;
            posY = 50;
            photoScale = 1;
            await rememberPhotoFingerprint({
              scopeKey: bikeScopeKey,
              sha256: item.sha256,
              dhash: item.dhash,
              fileSize: item.fileSize,
            });
            statusEl.className = 'compression-status is-done';
            statusEl.innerHTML = `<strong>圧縮完了（JPEG ${Math.round(APP_CONFIG.IMAGE_JPEG_QUALITY * 100)}%）:</strong> ${compressed.originalWidth}×${compressed.originalHeight} (${formatBytes(compressed.originalSize)}) → ${compressed.width}×${compressed.height} (${formatBytes(compressed.compressedSize)}, -${compressed.reductionPercent}%)`;
          } catch (err) {
            statusEl.hidden = true;
            errEl.textContent = err.message || 'カバー画像の圧縮に失敗しました。';
            errEl.hidden = false;
          } finally {
            isCompressing = false;
            submitBtn.disabled = false;
            libraryInput.value = '';
            cameraInput.value = '';
            renderCoverPreview();
          }
        };

        libraryInput.addEventListener('change', (e) => handleCoverSelect(e.target.files));
        cameraInput.addEventListener('change', (e) => handleCoverSelect(e.target.files));
        renderCoverPreview();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isCompressing || isSubmitting) return;
          errEl.hidden = true;
          const fd = new FormData(form);
          const oilInterval = Math.round(Number(fd.get('oil_change_interval_km')));

          const payload = {
            name: String(fd.get('name') || '').trim(),
            manufacturer: String(fd.get('manufacturer') || '').trim(),
            model_year_code: String(fd.get('model_year_code') || '').trim(),
            vehicle_type: selectedVehicleType,
            ownership_type: selectedOwnershipType,
            license_plate: String(fd.get('license_plate') || '').trim(),
            show_license_plate: Boolean(root.querySelector('#bike-show-plate')?.checked),
            theme_color: selectedThemePreset || 'custom',
            theme_preset: selectedThemePreset,
            theme_primary: selectedThemePrimary,
            theme_accent: selectedThemeAccent,
            theme_finish: selectedThemeFinish,
            displacement_cc: fd.get('displacement_cc'),
            initial_odometer:
              selectedOwnershipType === 'rental'
                ? Number(bike?.initial_odometer) || 0
                : Number(fd.get('initial_odometer')) || 0,
            currency: selectedCurrency,
            oil_change_interval_km:
              Number.isFinite(oilInterval) && oilInterval >= 100
                ? oilInterval
                : selectedVehicleType === 'car'
                  ? 5000
                  : 3000,
            default_fuel_type: String(fd.get('default_fuel_type') || '').trim(),
            cooling_type: selectedVehicleType === 'bike' ? String(fd.get('cooling_type') || '') : '',
            bike_category: selectedCategory,
            front_tire_pressure: String(fd.get('front_tire_pressure') || '').trim(),
            rear_tire_pressure: String(fd.get('rear_tire_pressure') || '').trim(),
            oil_capacity: String(fd.get('oil_capacity') || '').trim(),
            // メンテナンスタブ側で登録する任意スペックは車両編集で消さないよう既存値を維持
            oil_viscosity: bike?.oil_viscosity || '',
            oil_filter_code: bike?.oil_filter_code || '',
            wiper_size: bike?.wiper_size || '',
            tires_info: {
              front: {
                brand: String(fd.get('front_tire_brand') || '').trim(),
                size: String(fd.get('front_tire_size') || '').trim(),
                installed_odo: fd.get('front_tire_odo'),
                interval_km: fd.get('front_tire_interval'),
              },
              rear: {
                brand: String(fd.get('rear_tire_brand') || '').trim(),
                size: String(fd.get('rear_tire_size') || '').trim(),
                installed_odo: fd.get('rear_tire_odo'),
                interval_km: fd.get('rear_tire_interval'),
              },
              all: {
                brand: String(fd.get('car_tire_brand') || '').trim(),
                size: String(fd.get('car_tire_size') || '').trim(),
                installed_odo: fd.get('car_tire_odo'),
                interval_km: fd.get('car_tire_interval'),
              },
              note: String(fd.get('car_tire_note') || '').trim(),
            },
            // 既存レンタル情報はレンタル情報タブで管理するためそのまま保持
            rental_info: rental,
            owned_start_date:
              selectedOwnershipType === 'owned' ? String(fd.get('owned_start_date') || '').trim() : '',
            owned_end_date:
              selectedOwnershipType === 'owned' ? String(fd.get('owned_end_date') || '').trim() : '',
            memo: String(fd.get('memo') || ''),
            photo_pos_x: Math.round(posX),
            photo_pos_y: Math.round(posY),
            photo_scale: Number(photoScale.toFixed(2)),
          };

          if (!payload.name) {
            errEl.textContent = '車両名を入力してください。';
            errEl.hidden = false;
            return;
          }
          if (
            payload.owned_start_date &&
            payload.owned_end_date &&
            payload.owned_end_date < payload.owned_start_date
          ) {
            errEl.textContent = '手放した日は納車日以降の日付を指定してください。';
            errEl.hidden = false;
            return;
          }

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = newCompressedPhoto ? '写真アップロード＆保存中...' : '保存中...';
          try {
            await onSave(payload, {
              newCompressedPhoto,
              removeExistingPhoto,
              existingPhotoUrl: initialPhotoPath,
            });
            this.onCloseCallback = null;
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : '車両を登録';
          }
        });

        const delBtn = root.querySelector('#bike-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            if (!confirm(`「${bike.name}」と紐づくすべての記録を削除しますか？`)) {
              return;
            }
            delBtn.disabled = true;
            try {
              await onDelete(bike);
              this.onCloseCallback = null;
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * 給油記録 登録・編集モーダル（日付のみ・通貨別油種プリセット・0L基準点入力・レンタル1回給油自動算出対応）
   */
  openFuelModal({
    bike,
    log = null,
    defaultDate: overrideDefaultDate = '',
    latestOdometer = 0,
    lastFullOdometer = null,
    hasAnyFuelLog = false,
    rentalStartOdo = null,
    rentalStartDate = '',
    getOdoCandidates = null,
    tripContext = null,
    onSave,
    onDelete,
  }) {
    const isEdit = Boolean(log);
    const isRentalBike = bike?.ownership_type === 'rental';
    const isFromTrip = Boolean(tripContext?.trip);
    const isTripOnlyEdit = Boolean(tripContext?.isTripOnlyEdit);
    const isOdoInitiallyRequired = !isRentalBike && !isTripOnlyEdit;
    const showOdoCandidates = Boolean(getOdoCandidates);
    const initialSyncHistory = isTripOnlyEdit ? false : true;
    const curr = CURRENCIES[bike.currency] || CURRENCIES.JPY;
    const defaultDate = log
      ? toDateInputValue(log.recorded_at)
      : overrideDefaultDate && /^\d{4}-\d{2}-\d{2}$/.test(overrideDefaultDate)
        ? overrideDefaultDate
        : toDateInputValue(new Date());
    const defaultOdo = log && log.odometer != null ? log.odometer : '';
    const isFullChecked = log ? Boolean(log.is_full_tank) : true;
    const initialFuelType = isEdit ? (log.fuel_type || '') : (bike.default_fuel_type || '');
    const fuelPresets = getFuelTypePresetsByCurrency(bike.currency);
    const canOfferRentalAutoBase =
      !isEdit &&
      bike?.ownership_type === 'rental' &&
      !hasAnyFuelLog &&
      rentalStartOdo != null &&
      Number.isFinite(Number(rentalStartOdo)) &&
      Number(rentalStartOdo) >= 0;
    let isSubmitting = false;

    const fuelPresetChipsHtml = fuelPresets
      .map(
        (label) =>
          `<button type="button" class="quick-chip" data-fuel-preset="${escapeHtml(label)}">${escapeHtml(label)}</button>`
      )
      .join('');

    this._openShell({
      title: isTripOnlyEdit
        ? '旅専用の給油記録を編集'
        : isEdit
          ? '給油記録を編集'
          : isFromTrip
            ? 'この旅の給油を記録'
            : '給油を記録',
      subtitle: isFromTrip
        ? `${tripContext.trip.title} / ${bike.name}（${curr.shortLabel}）`
        : `${bike.name}（${curr.shortLabel}）`,
      bodyHtml: `
        <form id="fuel-form" class="form-stack">
          ${
            !isEdit
              ? `
            <button type="button" class="fuel-baseline-helper-btn" id="fuel-zero-baseline-btn">
              <span>🏁 満タン出発の基準点（0L / 0${curr.symbol === '¥' ? '円' : ''}）をセット</span>
              <span class="fuel-baseline-helper-sub">レンタカー・納車直後の開始ODO記録用</span>
            </button>
          `
              : ''
          }

          <div class="field">
            <label for="fuel-date">給油日 <span class="req">*</span></label>
            <input id="fuel-date" name="recorded_at" type="date" required value="${escapeHtml(defaultDate)}" />
          </div>

          ${isFromTrip && !isEdit ? `<div id="fuel-trip-match-box" class="trip-fuel-match-box" hidden></div>` : ''}

          <div class="field">
            <label for="fuel-type">
              油種
              ${bike.default_fuel_type ? `<span class="field-hint">既定: ${escapeHtml(bike.default_fuel_type)}</span>` : ''}
            </label>
            <input id="fuel-type" name="fuel_type" type="text" maxlength="30"
              placeholder="${escapeHtml(getFuelTypePlaceholderByCurrency(bike.currency))}"
              value="${escapeHtml(initialFuelType)}" />
            <div class="quick-chip-row">${fuelPresetChipsHtml}</div>
          </div>

          <div class="field">
            <label for="fuel-odo">
              給油時オドメーター (km) <span class="req" id="fuel-odo-req" ${isOdoInitiallyRequired ? '' : 'hidden'}>*</span>
              <span class="field-hint" id="fuel-odo-hint">${isRentalBike ? '未入力でも保存可（燃費は算出しません）' : `現在目安: ${formatNumber(latestOdometer, 1)} km`}</span>
            </label>
            <input id="fuel-odo" name="odometer" type="number" inputmode="decimal" ${isOdoInitiallyRequired ? 'required' : ''} min="0" step="0.1"
              placeholder="${isRentalBike ? '未入力OK' : latestOdometer > 0 ? `例: ${Math.round(latestOdometer + 180)}` : '例: 12500'}"
              value="${defaultOdo}" />
            ${showOdoCandidates ? '<div class="quick-chip-row is-compact" id="fuel-odo-chips"></div>' : ''}
          </div>

          <div class="field-row">
            <div class="field">
              <label for="fuel-liters">
                給油量 (L) <span class="req">*</span>
                <span class="field-hint">0可</span>
              </label>
              <input id="fuel-liters" name="liters" type="number" inputmode="decimal" required min="0" step="0.01"
                placeholder="例: 5.50 / 基準点は0"
                value="${log?.liters ?? ''}" />
            </div>
            <div class="field">
              <label for="fuel-amount">
                金額 (${curr.symbol})
                <span class="field-hint">0可</span>
              </label>
              <div class="input-prefix-wrap">
                <span class="input-prefix">${curr.symbol}</span>
                <input id="fuel-amount" name="amount" type="number" inputmode="decimal" min="0" step="${curr.decimals > 0 ? '0.01' : '1'}"
                  placeholder="例: ${curr.sampleFuel} / 0"
                  value="${log?.amount ?? ''}" />
              </div>
            </div>
          </div>

          <label class="toggle-row" for="fuel-full-tank">
            <div>
              <strong>満タン給油</strong>
              <p class="toggle-desc">OFFにすると部分給油として次回満タン時に合算計算します（0L＋満タンONは基準点として登録）</p>
            </div>
            <input id="fuel-full-tank" name="is_full_tank" type="checkbox" class="toggle-switch" ${isFullChecked ? 'checked' : ''} />
          </label>

          ${
            isFromTrip
              ? `
            <label class="toggle-row trip-sync-history-row" for="fuel-sync-history">
              <div>
                <strong>⛽ 車両の給油履歴にも反映する</strong>
                <p class="toggle-desc" id="fuel-sync-history-desc">
                  ${
                    initialSyncHistory
                      ? 'ON：車両の給油履歴・燃費グラフにも反映します（旅期間外の日付でもこの旅に自動連携）'
                      : 'OFF：給油履歴には反映せず、この旅ページ専用のガソリン代・燃費にのみ計上します'
                  }
                </p>
              </div>
              <input id="fuel-sync-history" name="sync_to_history" type="checkbox" class="toggle-switch" ${initialSyncHistory ? 'checked' : ''} />
            </label>
          `
              : ''
          }

          ${
            canOfferRentalAutoBase
              ? `
            <label class="toggle-row rental-auto-base-row" id="fuel-rental-auto-base-wrap" for="fuel-rental-auto-base">
              <div>
                <strong>🔑 満タン貸出（ODO ${formatNumber(rentalStartOdo, 1)} km）を基準に1回で燃費計算</strong>
                <p class="toggle-desc">ONのまま返却時給油を保存すると、貸出時（0L・0）の基準点も自動作成して燃費を算出します</p>
              </div>
              <input id="fuel-rental-auto-base" name="rental_auto_base" type="checkbox" class="toggle-switch" checked />
            </label>
          `
              : ''
          }

          <div class="live-preview-box" id="fuel-live-preview" hidden></div>

          <div class="field">
            <label for="fuel-memo">メモ</label>
            <input id="fuel-memo" name="memo" type="text" maxlength="120"
              placeholder="例: ツーリング後 / 満タン出発（基準点）"
              value="${escapeHtml(log?.memo || '')}" />
          </div>

          <div class="form-error" id="fuel-form-error" hidden></div>

          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn-danger-ghost" id="fuel-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="fuel-submit-btn">
              ${isEdit ? '変更を保存' : '給油を保存'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#fuel-form');
        const dateEl = root.querySelector('#fuel-date');
        const fuelTypeEl = root.querySelector('#fuel-type');
        const odoEl = root.querySelector('#fuel-odo');
        const odoReqEl = root.querySelector('#fuel-odo-req');
        const odoHintEl = root.querySelector('#fuel-odo-hint');
        const odoChipsBox = root.querySelector('#fuel-odo-chips');
        const litersEl = root.querySelector('#fuel-liters');
        const amountEl = root.querySelector('#fuel-amount');
        const fullEl = root.querySelector('#fuel-full-tank');
        const syncHistoryEl = root.querySelector('#fuel-sync-history');
        const syncHistoryDescEl = root.querySelector('#fuel-sync-history-desc');
        const tripMatchBox = root.querySelector('#fuel-trip-match-box');
        const memoEl = root.querySelector('#fuel-memo');
        const zeroBaseBtn = root.querySelector('#fuel-zero-baseline-btn');
        const rentalAutoBaseWrap = root.querySelector('#fuel-rental-auto-base-wrap');
        const rentalAutoBaseEl = root.querySelector('#fuel-rental-auto-base');
        const previewEl = root.querySelector('#fuel-live-preview');
        const errEl = root.querySelector('#fuel-form-error');
        const submitBtn = root.querySelector('#fuel-submit-btn');
        let userEditedOdo = isEdit;

        const syncFuelChips = () => {
          root.querySelectorAll('[data-fuel-preset]').forEach((btn) => {
            btn.classList.toggle('is-active', btn.getAttribute('data-fuel-preset') === fuelTypeEl.value.trim());
          });
        };
        root.querySelectorAll('[data-fuel-preset]').forEach((btn) => {
          btn.addEventListener('click', () => {
            fuelTypeEl.value = btn.getAttribute('data-fuel-preset');
            syncFuelChips();
          });
        });
        fuelTypeEl.addEventListener('input', syncFuelChips);
        syncFuelChips();

        // 旅ページから開いた場合：選択日（特に期間外の日付）に既存の記録済み給油ログがあればワンタップ連携を提案
        const refreshTripExistingFuelMatches = () => {
          if (!tripMatchBox || !isFromTrip || isEdit) return;
          const pickedDate = String(dateEl.value || '').trim();
          const trip = tripContext.trip;
          const allBikeLogs = Array.isArray(tripContext.existingBikeFuelLogs)
            ? tripContext.existingBikeFuelLogs
            : [];
          const autoSet = new Set(tripContext.autoMatchedFuelIds || []);
          const linkedSet = new Set(tripContext.linkedFuelIds || []);

          const tStart = String(trip?.start_date || '');
          const tEnd = String(trip?.end_date || tStart);
          const isOutOfRange = Boolean(pickedDate && tStart && (pickedDate < tStart || pickedDate > tEnd));

          const exactMatches = allBikeLogs.filter(
            (item) => toDateInputValue(item.recorded_at) === pickedDate && !autoSet.has(item.id)
          );

          if (exactMatches.length === 0) {
            tripMatchBox.hidden = true;
            tripMatchBox.innerHTML = '';
            return;
          }

          tripMatchBox.innerHTML = `
            <div class="trip-fuel-match-head">
              <strong>🔗 ${escapeHtml(pickedDate.replace(/-/g, '/'))} の既存給油ログが見つかりました${isOutOfRange ? '（旅の期間外）' : ''}</strong>
              <span>再入力せず、記録済みの給油ログをこの旅へそのまま連携できます</span>
            </div>
            <div class="trip-fuel-match-list">
              ${exactMatches
                .map((m) => {
                  const alreadyLinked = linkedSet.has(m.id);
                  return `
                    <div class="trip-fuel-match-row">
                      <div class="trip-fuel-match-info">
                        <strong>${formatCurrency(m.amount, bike.currency)}</strong>
                        <span>${formatNumber(m.liters, 2)} L ・ ${m.odometer != null ? `ODO ${formatNumber(m.odometer, 1)} km` : 'ODO未入力'}</span>
                        ${m.memo ? `<small>${escapeHtml(m.memo)}</small>` : ''}
                      </div>
                      ${
                        alreadyLinked
                          ? `<span class="log-tag is-full">連携済み</span>`
                          : `<button type="button" class="btn btn-primary btn-sm" data-quick-link-fuel="${escapeHtml(m.id)}">この記録を連携</button>`
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>
          `;
          tripMatchBox.hidden = false;

          tripMatchBox.querySelectorAll('[data-quick-link-fuel]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const targetId = btn.getAttribute('data-quick-link-fuel');
              const found = exactMatches.find((x) => String(x.id) === String(targetId));
              if (!found || !tripContext.onLinkExistingFuel) return;
              btn.disabled = true;
              btn.textContent = '連携中...';
              try {
                await tripContext.onLinkExistingFuel(found);
                this.close();
              } catch (err) {
                errEl.textContent = err.message || '連携に失敗しました。';
                errEl.hidden = false;
                btn.disabled = false;
                btn.textContent = 'この記録を連携';
              }
            });
          });
        };

        const updateSyncHistoryUi = () => {
          if (!isFromTrip || !syncHistoryEl) return;
          const syncOn = Boolean(syncHistoryEl.checked);
          if (syncHistoryDescEl) {
            syncHistoryDescEl.textContent = syncOn
              ? 'ON：車両の給油履歴・燃費グラフにも反映します（旅期間外の日付でもこの旅に自動連携）'
              : 'OFF：給油履歴には反映せず、この旅ページ専用のガソリン代・燃費にのみ計上します';
          }
          // レンタル車または旅専用（履歴未反映）時は ODO 未入力でも保存できるように任意化
          const needOdo = syncOn && !isRentalBike;
          odoEl.required = needOdo;
          if (odoReqEl) odoReqEl.hidden = !needOdo;
          if (rentalAutoBaseWrap && !syncOn) {
            rentalAutoBaseWrap.hidden = true;
            if (rentalAutoBaseEl) rentalAutoBaseEl.checked = false;
          }
        };

        const refreshOdoCandidates = ({ allowAutoPreset = false } = {}) => {
          if (!getOdoCandidates || !odoChipsBox) return;
          const res = getOdoCandidates(dateEl.value) || {
            suggestedOdo: null,
            suggestedReason: '',
            chips: [],
          };

          if (allowAutoPreset && !isEdit && !userEditedOdo && res.suggestedOdo != null) {
            odoEl.value = String(res.suggestedOdo);
            if (odoHintEl && res.suggestedReason) {
              odoHintEl.textContent = `自動プリセット: ${res.suggestedReason}`;
            }
          } else if (odoHintEl) {
            odoHintEl.textContent = isRentalBike
              ? '未入力でも保存可（燃費は算出しません）'
              : `現在目安: ${formatNumber(latestOdometer, 1)} km`;
          }

          const currentNum = odoEl.value !== '' ? Number(odoEl.value) : null;
          odoChipsBox.innerHTML = (res.chips || [])
            .map((c) => {
              const isActive = currentNum != null && Math.abs(currentNum - c.odo) < 0.05;
              return `<button type="button" class="quick-chip ${isActive ? 'is-active' : ''}" data-fuel-odo-chip="${c.odo}">${escapeHtml(c.label)}: ${formatNumber(c.odo, 1)}km</button>`;
            })
            .join('');

          odoChipsBox.querySelectorAll('[data-fuel-odo-chip]').forEach((btn) => {
            btn.addEventListener('click', () => {
              odoEl.value = btn.getAttribute('data-fuel-odo-chip');
              userEditedOdo = true;
              refreshOdoCandidates({ allowAutoPreset: false });
              updateLivePreview();
            });
          });
        };

        const updateLivePreview = () => {
          const rawOdoStr = odoEl.value.trim();
          const hasOdoInput = rawOdoStr !== '';
          const odo = hasOdoInput ? Number(rawOdoStr) : NaN;
          const hasLiters = litersEl.value !== '';
          const liters = hasLiters ? Number(litersEl.value) : NaN;
          const amount = amountEl.value !== '' ? Number(amountEl.value) : 0;
          const isFull = fullEl.checked;
          const syncToHistory = !isFromTrip || !syncHistoryEl || Boolean(syncHistoryEl.checked);

          // 0L入力時・ODO未入力時・旅専用（履歴反映OFF）時はレンタル自動基準点トグルを非表示
          if (rentalAutoBaseWrap && rentalAutoBaseEl) {
            const hideAutoBase = !hasOdoInput || (hasLiters && liters === 0) || !syncToHistory;
            rentalAutoBaseWrap.hidden = hideAutoBase;
            if (hideAutoBase) rentalAutoBaseEl.checked = false;
          }

          if (!syncToHistory || !hasOdoInput) {
            previewEl.hidden = true;
            return;
          }

          if (!isEdit && isFull && hasLiters && liters === 0 && Number.isFinite(odo) && odo >= 0 && odoEl.value !== '') {
            previewEl.innerHTML = `
              <span class="live-preview-badge">基準点登録</span>
              <span>ODO <strong>${formatNumber(odo, 1)} km</strong> を満タン開始点（0L）として記録します</span>
            `;
            previewEl.hidden = false;
            return;
          }

          const useRentalBase = Boolean(
            canOfferRentalAutoBase && rentalAutoBaseEl && !rentalAutoBaseWrap?.hidden && rentalAutoBaseEl.checked
          );
          const effectivePrevFullOdo = useRentalBase ? Number(rentalStartOdo) : lastFullOdometer;

          if (!isEdit && isFull && effectivePrevFullOdo != null && odo > effectivePrevFullOdo && liters > 0) {
            const dist = odo - effectivePrevFullOdo;
            const kml = dist / liters;
            const cpk = amount >= 0 ? amount / dist : null;
            previewEl.innerHTML = `
              <span class="live-preview-badge">${useRentalBase ? '貸出基準で試算' : '満タン試算'}</span>
              <span>区間 <strong>${formatNumber(dist, 1)} km</strong></span>
              <span>•</span>
              <span><strong>${formatNumber(kml, 1)} km/L</strong></span>
              ${cpk != null ? `<span>•</span><span><strong>${formatCurrency(cpk, bike.currency, 2)}/km</strong></span>` : ''}
            `;
            previewEl.hidden = false;
          } else {
            previewEl.hidden = true;
          }
        };

        zeroBaseBtn?.addEventListener('click', () => {
          litersEl.value = '0';
          amountEl.value = '0';
          fullEl.checked = true;
          if (
            bike?.ownership_type === 'rental' &&
            (!odoEl.value || !userEditedOdo) &&
            rentalStartOdo != null &&
            Number.isFinite(Number(rentalStartOdo))
          ) {
            odoEl.value = String(Number(rentalStartOdo));
            userEditedOdo = true;
          } else if (!odoEl.value) {
            odoEl.focus();
          }
          if (!memoEl.value.trim()) {
            memoEl.value = '満タン出発（基準点）';
          }
          if (rentalAutoBaseEl) rentalAutoBaseEl.checked = false;
          refreshOdoCandidates({ allowAutoPreset: false });
          updateLivePreview();
        });

        dateEl.addEventListener('change', () => {
          refreshTripExistingFuelMatches();
          refreshOdoCandidates({ allowAutoPreset: true });
          updateLivePreview();
        });
        odoEl.addEventListener('input', () => {
          userEditedOdo = true;
          refreshOdoCandidates({ allowAutoPreset: false });
          updateLivePreview();
        });
        [litersEl, amountEl, fullEl].forEach((el) =>
          el.addEventListener('input', updateLivePreview)
        );
        fullEl.addEventListener('change', updateLivePreview);
        rentalAutoBaseEl?.addEventListener('change', updateLivePreview);
        syncHistoryEl?.addEventListener('change', () => {
          updateSyncHistoryUi();
          updateLivePreview();
        });
        updateSyncHistoryUi();
        refreshTripExistingFuelMatches();
        refreshOdoCandidates({ allowAutoPreset: !isEdit });
        updateLivePreview();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          errEl.hidden = true;
          const syncToFuelHistory = !isFromTrip || !syncHistoryEl || Boolean(syncHistoryEl.checked);
          const rawOdo = odoEl.value.trim();
          const parsedOdo = rawOdo === '' ? null : Number(rawOdo);
          const payload = {
            bike_id: bike.id,
            recorded_at: form.recorded_at.value,
            fuel_type: fuelTypeEl.value.trim(),
            odometer: parsedOdo,
            liters: litersEl.value === '' ? NaN : Number(litersEl.value),
            amount: amountEl.value === '' ? 0 : Number(amountEl.value),
            is_full_tank: fullEl.checked,
            memo: form.memo.value,
          };

          const mustRequireOdo = syncToFuelHistory && !isRentalBike;
          if (mustRequireOdo) {
            if (payload.odometer == null || !Number.isFinite(payload.odometer) || payload.odometer < 0) {
              errEl.textContent = '有効なオドメーター値を入力してください。';
              errEl.hidden = false;
              return;
            }
          } else if (payload.odometer != null && (!Number.isFinite(payload.odometer) || payload.odometer < 0)) {
            errEl.textContent = 'オドメーターは 0 以上の数値を入力してください。';
            errEl.hidden = false;
            return;
          }
          if (!Number.isFinite(payload.liters) || payload.liters < 0) {
            errEl.textContent = '給油量（L）は 0 以上の値を入力してください。';
            errEl.hidden = false;
            return;
          }
          if (!Number.isFinite(payload.amount) || payload.amount < 0) {
            errEl.textContent = '金額は 0 以上の値を入力してください。';
            errEl.hidden = false;
            return;
          }

          const useRentalBase = Boolean(
            syncToFuelHistory &&
              canOfferRentalAutoBase &&
              rentalAutoBaseEl &&
              !rentalAutoBaseWrap?.hidden &&
              rentalAutoBaseEl.checked &&
              payload.is_full_tank &&
              payload.liters > 0 &&
              payload.odometer != null &&
              payload.odometer > Number(rentalStartOdo)
          );
          const saveOptions = {
            syncToFuelHistory,
            ...(useRentalBase
              ? {
                  autoBaseline: {
                    recorded_at:
                      rentalStartDate && rentalStartDate <= payload.recorded_at
                        ? rentalStartDate
                        : payload.recorded_at,
                    odometer: Number(rentalStartOdo),
                    fuel_type: payload.fuel_type,
                  },
                }
              : {}),
          };

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(payload, saveOptions);
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : '給油を保存';
          }
        });

        const delBtn = root.querySelector('#fuel-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            if (!confirm('この給油記録を削除しますか？')) return;
            delBtn.disabled = true;
            try {
              await onDelete(log);
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * 写真付きメンテナンス・修理記録 登録・編集モーダル
   */
  openMaintenanceModal({
    bike,
    log = null,
    latestOdometer = 0,
    existingPhotoUrls = new Map(),
    onSave,
    onDelete,
  }) {
    const isEdit = Boolean(log);
    const isCar = bike?.vehicle_type === 'car';
    const curr = CURRENCIES[bike.currency] || CURRENCIES.JPY;
    const defaultDate = log ? toDateInputValue(log.recorded_at) : toDateInputValue(new Date());
    const selectedCategory = log?.category || 'oil';
    const initialOilFilterChanged = Boolean(log?.oil_filter_changed);
    let rawPrevSynced = log?.synced_trackers;
    if (typeof rawPrevSynced === 'string') {
      try {
        rawPrevSynced = JSON.parse(rawPrevSynced);
      } catch {
        rawPrevSynced = {};
      }
    }
    const prevSynced = {
      engine_oil: isEdit ? isEngineOilMaintenanceLog(log) : false,
      front_tire: Boolean(rawPrevSynced?.front_tire),
      rear_tire: Boolean(rawPrevSynced?.rear_tire),
      car_tire: Boolean(rawPrevSynced?.car_tire),
      tracker_ids: Array.isArray(rawPrevSynced?.tracker_ids)
        ? rawPrevSynced.tracker_ids.map((v) => String(v))
        : [],
    };
    const prevSyncedIdSet = new Set(prevSynced.tracker_ids);
    const hasPrevTireSync = isCar
      ? prevSynced.car_tire
      : prevSynced.front_tire || prevSynced.rear_tire;
    const prevSyncedCount =
      (prevSynced.engine_oil ? 1 : 0) +
      (isCar ? (prevSynced.car_tire ? 1 : 0) : (prevSynced.front_tire ? 1 : 0) + (prevSynced.rear_tire ? 1 : 0)) +
      prevSynced.tracker_ids.length;

    let rawTrackers = bike?.custom_trackers;
    if (typeof rawTrackers === 'string') {
      try {
        rawTrackers = JSON.parse(rawTrackers);
      } catch {
        rawTrackers = [];
      }
    }
    const customTrackers = Array.isArray(rawTrackers)
      ? rawTrackers.filter((t) => t && String(t.name || '').trim().length > 0)
      : [];
    const currentFrontBrand = bike?.tires_info?.front?.brand || '';
    const currentFrontSize = bike?.tires_info?.front?.size || '';
    const currentRearBrand = bike?.tires_info?.rear?.brand || '';
    const currentRearSize = bike?.tires_info?.rear?.size || '';
    const currentCarTireBrand = bike?.tires_info?.all?.brand || currentFrontBrand || '';
    const currentCarTireSize = bike?.tires_info?.all?.size || currentFrontSize || '';

    const existingPaths = Array.isArray(log?.photo_paths) ? [...log.photo_paths] : [];
    const removedPaths = [];
    const newlyCompressed = [];
    let isCompressing = false;
    let isSubmitting = false;
    let showAllSyncTrackers = false;

    const categoryChipsHtml = MAINTENANCE_CATEGORIES.map(
      (cat) => `
      <label class="category-chip">
        <input type="radio" name="category" value="${cat.id}" ${selectedCategory === cat.id ? 'checked' : ''} />
        <span>${escapeHtml(cat.label)}</span>
      </label>
    `
    ).join('');

    const wasEngineOilSynced = isEdit && prevSynced.engine_oil;
    const engineOilChipHtml = `
              <label class="sync-check-chip ${wasEngineOilSynced ? 'is-previously-synced' : ''}"
                id="maint-engine-oil-sync-chip"
                data-tracker-item
                data-engine-oil-tracker="1"
                data-tracker-cats="oil"
                data-prev-synced="${wasEngineOilSynced ? '1' : '0'}">
                <input type="checkbox" id="sync-engine-oil" name="sync_engine_oil" value="1" ${wasEngineOilSynced ? 'checked' : ''} />
                <span>🛢️ エンジンオイル交換${wasEngineOilSynced ? '<em class="sync-done-pill">連動済</em>' : ''}</span>
              </label>
            `;

    const customTrackerCheckboxesHtml = `
        <div class="sync-sub-group" id="maint-custom-sync-group">
          <div class="sync-sub-label">前回実施距離を施工時ODOに更新・リセットするトラッカー</div>
          <div class="sync-chip-grid" id="maint-custom-sync-grid">
            ${engineOilChipHtml}
            ${customTrackers
              .map((t) => {
                const tid = String(t.id);
                const matchCats = getTrackerMatchingCategories(t.name);
                const wasSynced = isEdit && prevSyncedIdSet.has(tid);
                return `
              <label class="sync-check-chip ${wasSynced ? 'is-previously-synced' : ''}"
                data-tracker-item
                data-tracker-cats="${escapeHtml(matchCats.join(','))}"
                data-prev-synced="${wasSynced ? '1' : '0'}">
                <input type="checkbox" name="reset_tracker_id" value="${escapeHtml(tid)}" ${wasSynced ? 'checked' : ''} />
                <span>🔄 ${escapeHtml(t.name)}${wasSynced ? '<em class="sync-done-pill">連動済</em>' : ''}</span>
              </label>
            `;
              })
              .join('')}
          </div>
        </div>
      `;

    this._openShell({
      title: isEdit ? 'メンテナンス記録を編集' : 'メンテナンス・修理を記録',
      subtitle: `${bike.name}（${curr.shortLabel}）`,
      bodyHtml: `
        <form id="maint-form" class="form-stack">
          <div class="field">
            <label for="maint-date">施工日 <span class="req">*</span></label>
            <input id="maint-date" name="recorded_at" type="date" required value="${escapeHtml(defaultDate)}" />
          </div>

          <div class="field">
            <label>カテゴリ <span class="req">*</span></label>
            <div class="category-grid">${categoryChipsHtml}</div>
          </div>

          <div class="field-row">
            <div class="field">
              <label for="maint-odo">施工時オドメーター (km) <span class="req">*</span></label>
              <input id="maint-odo" name="odometer" type="number" inputmode="decimal" required min="0" step="0.1"
                placeholder="${formatNumber(latestOdometer, 0)}"
                value="${log ? log.odometer : latestOdometer > 0 ? latestOdometer : ''}" />
            </div>
            <div class="field">
              <label for="maint-amount">金額 (${curr.symbol})</label>
              <div class="input-prefix-wrap">
                <span class="input-prefix">${curr.symbol}</span>
                <input id="maint-amount" name="amount" type="number" inputmode="decimal" min="0" step="${curr.decimals > 0 ? '0.01' : '1'}"
                  placeholder="例: ${curr.sampleMaint}"
                  value="${log?.amount ?? 0}" />
              </div>
            </div>
          </div>

          ${
            isCar
              ? `
          <label class="toggle-row oil-filter-toggle-row" id="maint-oil-filter-wrap" for="maint-oil-filter-changed" ${selectedCategory === 'oil' ? '' : 'hidden'}>
            <div>
              <strong>🔧 オイルエレメント（フィルター）も同時交換</strong>
              <p class="toggle-desc">未交換で記録すると、次回オイル交換時にエレメント交換推奨バッジを表示します</p>
            </div>
            <input id="maint-oil-filter-changed" name="oil_filter_changed" type="checkbox" class="toggle-switch" ${initialOilFilterChanged ? 'checked' : ''} />
          </label>
          `
              : ''
          }

          <details class="form-details-box tracker-sync-details ${isEdit && prevSyncedCount > 0 ? 'has-synced' : ''}" id="maint-tracker-sync-details" ${isEdit && prevSyncedCount > 0 ? 'open' : ''}>
            <summary class="details-summary-row">
              <span>🔗 トラッカー自動連動（任意）</span>
              <span class="details-set-badge ${isEdit && prevSyncedCount > 0 ? 'is-synced' : 'is-subtle'}" id="maint-sync-summary-badge"></span>
            </summary>
            <div class="form-details-body" id="maint-tracker-sync-box">
              ${
                isEdit && prevSyncedCount > 0
                  ? `<div class="sync-prev-banner">✓ 登録時に選択された連動トラッカーをハイライト表示しています</div>`
                  : ''
              }
              ${
                isCar
                  ? `
              <div class="sync-sub-group" id="maint-tire-sync-group">
                <div class="sync-sub-label">タイヤ交換を記録する場合、4本共通の装着距離を施工時ODOへ自動更新できます</div>
                <div class="sync-chip-grid">
                  <label class="sync-check-chip ${isEdit && prevSynced.car_tire ? 'is-previously-synced' : ''}">
                    <input type="checkbox" id="sync-car-tire" name="sync_car_tire" value="1" ${isEdit && prevSynced.car_tire ? 'checked' : ''} />
                    <span>🛞 タイヤ4本交換${isEdit && prevSynced.car_tire ? '<em class="sync-done-pill">連動済</em>' : ''}</span>
                  </label>
                </div>
                <div class="field-row" id="sync-car-brand-wrap" hidden style="margin-top:6px;">
                  <div class="field">
                    <label for="sync-car-brand">新しいタイヤ銘柄（変更時）</label>
                    <input id="sync-car-brand" name="sync_car_brand" type="text" maxlength="50"
                      placeholder="${currentCarTireBrand ? `現在: ${escapeHtml(currentCarTireBrand)}` : '例: Yokohama BluEarth-GT'}"
                      value="" />
                  </div>
                  <div class="field">
                    <label for="sync-car-size">新しいサイズ（変更時）</label>
                    <input id="sync-car-size" name="sync_car_size" type="text" maxlength="30"
                      placeholder="${currentCarTireSize ? `現在: ${escapeHtml(currentCarTireSize)}` : '例: 185/60R15'}"
                      value="" />
                  </div>
                </div>
              </div>
              `
                  : `
              <div class="sync-sub-group" id="maint-tire-sync-group">
                <div class="sync-sub-label">タイヤ交換を記録する場合、装着距離を施工時ODOへ自動更新できます</div>
                <div class="sync-chip-grid">
                  <label class="sync-check-chip ${isEdit && prevSynced.front_tire ? 'is-previously-synced' : ''}">
                    <input type="checkbox" id="sync-front-tire" name="sync_front_tire" value="1" ${isEdit && prevSynced.front_tire ? 'checked' : ''} />
                    <span>🛞 フロントタイヤ交換${isEdit && prevSynced.front_tire ? '<em class="sync-done-pill">連動済</em>' : ''}</span>
                  </label>
                  <label class="sync-check-chip ${isEdit && prevSynced.rear_tire ? 'is-previously-synced' : ''}">
                    <input type="checkbox" id="sync-rear-tire" name="sync_rear_tire" value="1" ${isEdit && prevSynced.rear_tire ? 'checked' : ''} />
                    <span>🛞 リアタイヤ交換${isEdit && prevSynced.rear_tire ? '<em class="sync-done-pill">連動済</em>' : ''}</span>
                  </label>
                </div>
                <div class="field-row" id="sync-front-brand-wrap" hidden style="margin-top:6px;">
                  <div class="field">
                    <label for="sync-front-brand">新しいFタイヤ銘柄（変更時）</label>
                    <input id="sync-front-brand" name="sync_front_brand" type="text" maxlength="50"
                      placeholder="${currentFrontBrand ? `現在: ${escapeHtml(currentFrontBrand)}` : '例: Michelin City Grip 2'}"
                      value="" />
                  </div>
                  <div class="field">
                    <label for="sync-front-size">新しいFサイズ（変更時）</label>
                    <input id="sync-front-size" name="sync_front_size" type="text" maxlength="30"
                      placeholder="${currentFrontSize ? `現在: ${escapeHtml(currentFrontSize)}` : '例: 120/70-13'}"
                      value="" />
                  </div>
                </div>
                <div class="field-row" id="sync-rear-brand-wrap" hidden style="margin-top:6px;">
                  <div class="field">
                    <label for="sync-rear-brand">新しいRタイヤ銘柄（変更時）</label>
                    <input id="sync-rear-brand" name="sync_rear_brand" type="text" maxlength="50"
                      placeholder="${currentRearBrand ? `現在: ${escapeHtml(currentRearBrand)}` : '例: Michelin City Grip 2'}"
                      value="" />
                  </div>
                  <div class="field">
                    <label for="sync-rear-size">新しいRサイズ（変更時）</label>
                    <input id="sync-rear-size" name="sync_rear_size" type="text" maxlength="30"
                      placeholder="${currentRearSize ? `現在: ${escapeHtml(currentRearSize)}` : '例: 130/70-13'}"
                      value="" />
                  </div>
                </div>
              </div>
              `
              }
              ${customTrackerCheckboxesHtml}
              <div class="sync-empty-note" id="maint-sync-empty-note" hidden></div>
              <button type="button" class="sync-toggle-all-btn" id="maint-sync-show-all-btn" hidden></button>
            </div>
          </details>

          <div class="field">
            <label for="maint-details">作業内容・詳細メモ（任意）</label>
            <div class="maint-quick-details-box" id="maint-quick-details-wrap" hidden>
              <div class="sync-sub-label" id="maint-quick-details-hint"></div>
              <div class="quick-chip-row" id="maint-quick-details-chips"></div>
            </div>
            <textarea id="maint-details" name="details" rows="3"
              placeholder="例: エンジンオイル交換、フィルター同時交換">${escapeHtml(log?.details || '')}</textarea>
          </div>

          <div class="field">
            <label>写真添付（自動圧縮：長辺${APP_CONFIG.IMAGE_MAX_DIMENSION}px以下 / JPEG ${Math.round(APP_CONFIG.IMAGE_JPEG_QUALITY * 100)}%）</label>
            <div class="photo-picker-row">
              <label class="photo-picker-btn" for="maint-photo-library">
                <span>🖼️ ライブラリから選択</span>
                <input id="maint-photo-library" type="file" accept="image/*" multiple hidden />
              </label>
              <label class="photo-picker-btn" for="maint-photo-camera">
                <span>📷 カメラで撮影</span>
                <input id="maint-photo-camera" type="file" accept="image/*" capture="environment" hidden />
              </label>
            </div>
            <div class="compression-status" id="maint-compress-status" hidden></div>
            <div class="photo-preview-list" id="maint-photo-previews"></div>
          </div>

          <div class="form-error" id="maint-form-error" hidden></div>

          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn-danger-ghost" id="maint-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="maint-submit-btn">
              ${isEdit ? '変更を保存' : '記録を保存'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#maint-form');
        const libraryInput = root.querySelector('#maint-photo-library');
        const cameraInput = root.querySelector('#maint-photo-camera');
        const statusEl = root.querySelector('#maint-compress-status');
        const previewsEl = root.querySelector('#maint-photo-previews');
        const errEl = root.querySelector('#maint-form-error');
        const submitBtn = root.querySelector('#maint-submit-btn');

        const frontTireCb = root.querySelector('#sync-front-tire');
        const rearTireCb = root.querySelector('#sync-rear-tire');
        const carTireCb = root.querySelector('#sync-car-tire');
        const frontBrandWrap = root.querySelector('#sync-front-brand-wrap');
        const rearBrandWrap = root.querySelector('#sync-rear-brand-wrap');
        const carBrandWrap = root.querySelector('#sync-car-brand-wrap');
        const oilFilterWrap = root.querySelector('#maint-oil-filter-wrap');
        const oilFilterCb = root.querySelector('#maint-oil-filter-changed');
        const syncDetails = root.querySelector('#maint-tracker-sync-details');
        const syncSummaryBadge = root.querySelector('#maint-sync-summary-badge');
        const engineOilChip = root.querySelector('#maint-engine-oil-sync-chip');
        const engineOilCb = root.querySelector('#sync-engine-oil');
        const tireSyncGroup = root.querySelector('#maint-tire-sync-group');
        const customSyncGroup = root.querySelector('#maint-custom-sync-group');
        const customTrackerLabels = Array.from(root.querySelectorAll('[data-tracker-item]'));
        const syncEmptyNote = root.querySelector('#maint-sync-empty-note');
        const showAllSyncBtn = root.querySelector('#maint-sync-show-all-btn');
        const detailsInput = root.querySelector('#maint-details');
        const quickDetailsWrap = root.querySelector('#maint-quick-details-wrap');
        const quickDetailsHint = root.querySelector('#maint-quick-details-hint');
        const quickDetailsChips = root.querySelector('#maint-quick-details-chips');

        const syncQuickDetailChipStates = () => {
          if (!quickDetailsChips || !detailsInput) return;
          const val = detailsInput.value;
          quickDetailsChips.querySelectorAll('[data-quick-detail]').forEach((btn) => {
            const phrase = btn.getAttribute('data-quick-detail') || '';
            btn.classList.toggle('is-active', Boolean(phrase && val.includes(phrase)));
          });
        };

        const renderQuickDetailsForCategory = (cat) => {
          const preset = MAINTENANCE_QUICK_DETAILS_BY_CATEGORY[cat];
          if (!quickDetailsWrap || !quickDetailsChips || !detailsInput) return;
          if (!preset) {
            quickDetailsWrap.hidden = true;
            detailsInput.placeholder = '例: エンジンオイル交換、フィルター同時交換';
            return;
          }
          quickDetailsWrap.hidden = false;
          if (quickDetailsHint) quickDetailsHint.textContent = preset.hint;
          detailsInput.placeholder = preset.placeholder;
          quickDetailsChips.innerHTML = preset.chips
            .map(
              (label) =>
                `<button type="button" class="quick-chip" data-quick-detail="${escapeHtml(label)}">${escapeHtml(label)}</button>`
            )
            .join('');
          quickDetailsChips.querySelectorAll('[data-quick-detail]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const phrase = btn.getAttribute('data-quick-detail') || '';
              if (!phrase) return;
              const current = detailsInput.value.trim();
              if (!current) {
                detailsInput.value = phrase;
              } else if (!current.includes(phrase)) {
                detailsInput.value = `${current}\n${phrase}`;
              }
              syncQuickDetailChipStates();
            });
          });
          syncQuickDetailChipStates();
        };

        detailsInput?.addEventListener('input', syncQuickDetailChipStates);

        const updateSyncBadge = () => {
          if (!syncSummaryBadge) return;
          const cat = form.querySelector('input[name="category"]:checked')?.value || 'other';
          let checkedCount = 0;
          if (tireSyncGroup && !tireSyncGroup.hidden) {
            if (frontTireCb?.checked) checkedCount += 1;
            if (rearTireCb?.checked) checkedCount += 1;
            if (carTireCb?.checked) checkedCount += 1;
          }
          for (const lbl of customTrackerLabels) {
            if (!lbl.hidden && lbl.querySelector('input')?.checked) {
              checkedCount += 1;
            }
          }
          if (syncDetails) {
            syncDetails.classList.toggle('has-synced', checkedCount > 0);
          }
          if (checkedCount > 0) {
            syncSummaryBadge.textContent = isEdit && prevSyncedCount > 0
              ? `✓ 連動中 ${checkedCount}件`
              : `✓ ${checkedCount}件選択中`;
            syncSummaryBadge.classList.remove('is-subtle');
            syncSummaryBadge.classList.add('is-synced');
            syncSummaryBadge.hidden = false;
            return;
          }
          syncSummaryBadge.classList.remove('is-synced');
          const visibleCustomCount = customTrackerLabels.filter((lbl) => !lbl.hidden).length;
          const tireOptionCount = tireSyncGroup && !tireSyncGroup.hidden ? (isCar ? 1 : 2) : 0;
          const totalAvailable = visibleCustomCount + tireOptionCount;
          syncSummaryBadge.classList.add('is-subtle');
          if (totalAvailable > 0) {
            syncSummaryBadge.textContent = cat === 'tire' ? 'タイヤ連動可' : `候補 ${totalAvailable}件`;
            syncSummaryBadge.hidden = false;
          } else {
            syncSummaryBadge.textContent = '該当なし';
            syncSummaryBadge.hidden = false;
          }
        };

        const updateSyncHighlights = () => {
          const cat = form.querySelector('input[name="category"]:checked')?.value || 'other';
          const catMeta = MAINTENANCE_CATEGORIES.find((c) => c.id === cat);
          if (syncDetails) syncDetails.classList.toggle('is-tire-focus', cat === 'tire');
          if (oilFilterWrap) oilFilterWrap.hidden = !(cat === 'oil' || Boolean(engineOilCb?.checked));
          renderQuickDetailsForCategory(cat);

          // タイヤ交換連動は「タイヤ」カテゴリ（または全表示トグルON、または編集時に以前連動済み）のみ表示
          const keepPrevTireVisible = isEdit && hasPrevTireSync && cat === selectedCategory;
          const showTireGroup = cat === 'tire' || showAllSyncTrackers || keepPrevTireVisible;
          if (tireSyncGroup) {
            tireSyncGroup.hidden = !showTireGroup;
            if (!showTireGroup) {
              if (frontTireCb) frontTireCb.checked = false;
              if (rearTireCb) rearTireCb.checked = false;
              if (carTireCb) carTireCb.checked = false;
            }
          }

          // 消耗品トラッカーは選択カテゴリに該当する項目（または編集時に連動済みだった項目）を表示
          let visibleCustomCount = 0;
          let hiddenOtherCount = showTireGroup ? 0 : isCar ? 1 : 2;
          for (const lbl of customTrackerLabels) {
            const cats = (lbl.getAttribute('data-tracker-cats') || '').split(',').filter(Boolean);
            const isPrevSyncedItem =
              isEdit && lbl.getAttribute('data-prev-synced') === '1' && cat === selectedCategory;
            const matches = showAllSyncTrackers || cats.includes(cat) || isPrevSyncedItem;
            lbl.hidden = !matches;
            if (matches) {
              visibleCustomCount += 1;
            } else {
              hiddenOtherCount += 1;
              const cb = lbl.querySelector('input[type="checkbox"]');
              if (cb) cb.checked = false;
            }
          }
          if (customSyncGroup) {
            customSyncGroup.hidden = visibleCustomCount === 0;
          }

          if (syncEmptyNote) {
            const hasAnyVisible = showTireGroup || visibleCustomCount > 0;
            if (!hasAnyVisible) {
              const catName = catMeta?.label || 'このカテゴリ';
              syncEmptyNote.textContent =
                customTrackerLabels.length === 0 && cat !== 'tire'
                  ? `「${catName}」に該当する消耗品トラッカーはまだ登録されていません（メンテナンスタブから追加できます）。`
                  : `「${catName}」に該当する連動トラッカーはありません。`;
              syncEmptyNote.hidden = false;
            } else {
              syncEmptyNote.hidden = true;
            }
          }

          if (showAllSyncBtn) {
            if (showAllSyncTrackers) {
              showAllSyncBtn.textContent = '▲ 選択カテゴリの項目のみに戻す';
              showAllSyncBtn.hidden = false;
            } else if (hiddenOtherCount > 0) {
              showAllSyncBtn.textContent = `＋ 他カテゴリの連動項目も表示 (${hiddenOtherCount}件)`;
              showAllSyncBtn.hidden = false;
            } else {
              showAllSyncBtn.hidden = true;
            }
          }

          if (frontBrandWrap) frontBrandWrap.hidden = !(showTireGroup && frontTireCb?.checked);
          if (rearBrandWrap) rearBrandWrap.hidden = !(showTireGroup && rearTireCb?.checked);
          if (carBrandWrap) carBrandWrap.hidden = !(showTireGroup && carTireCb?.checked);
          updateSyncBadge();
        };

        form.querySelectorAll('input[name="category"]').forEach((r) =>
          r.addEventListener('change', () => {
            showAllSyncTrackers = false;
            updateSyncHighlights();
          })
        );
        frontTireCb?.addEventListener('change', updateSyncHighlights);
        rearTireCb?.addEventListener('change', updateSyncHighlights);
        carTireCb?.addEventListener('change', updateSyncHighlights);
        customTrackerLabels.forEach((lbl) => {
          lbl.querySelector('input[type="checkbox"]')?.addEventListener('change', () => {
            if (oilFilterWrap) {
              const cat = form.querySelector('input[name="category"]:checked')?.value || 'other';
              oilFilterWrap.hidden = !(cat === 'oil' || Boolean(engineOilCb?.checked));
            }
            updateSyncBadge();
          });
        });
        showAllSyncBtn?.addEventListener('click', () => {
          showAllSyncTrackers = !showAllSyncTrackers;
          updateSyncHighlights();
        });
        updateSyncHighlights();

        const renderPreviews = () => {
          const items = [];
          existingPaths.forEach((path, idx) => {
            const url = existingPhotoUrls.get(path) || (path.startsWith('data:') ? path : '');
            items.push(`
              <div class="photo-preview-card">
                <img src="${escapeHtml(url)}" alt="保存済み写真" />
                <div class="photo-preview-meta">
                  <span class="photo-badge">保存済み</span>
                </div>
                <button type="button" class="photo-remove-btn" data-remove-existing="${idx}" aria-label="写真を削除">✕</button>
              </div>
            `);
          });

          newlyCompressed.forEach((item, idx) => {
            items.push(`
              <div class="photo-preview-card">
                <img src="${item.dataUrl}" alt="${escapeHtml(item.originalName)}" />
                <div class="photo-preview-meta">
                  <span class="photo-badge is-compressed">${item.width}×${item.height}</span>
                  <span class="photo-size-info">${formatBytes(item.originalSize)} → <strong>${formatBytes(item.compressedSize)}</strong></span>
                </div>
                <button type="button" class="photo-remove-btn" data-remove-new="${idx}" aria-label="写真を削除">✕</button>
              </div>
            `);
          });

          previewsEl.innerHTML = items.join('');

          previewsEl.querySelectorAll('[data-remove-existing]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.getAttribute('data-remove-existing'));
              const [removed] = existingPaths.splice(idx, 1);
              if (removed) removedPaths.push(removed);
              renderPreviews();
            });
          });

          previewsEl.querySelectorAll('[data-remove-new]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.getAttribute('data-remove-new'));
              newlyCompressed.splice(idx, 1);
              renderPreviews();
            });
          });
        };

        const handleFileSelection = async (fileList) => {
          const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/') || !f.type);
          if (files.length === 0) return;

          isCompressing = true;
          submitBtn.disabled = true;
          errEl.hidden = true;
          statusEl.hidden = false;
          statusEl.className = 'compression-status is-working';
          statusEl.textContent = `${files.length}枚の写真を重複チェック・圧縮しています...`;

          const summaries = [];
          try {
            const maintScopeKey = `maint:${bike?.id || 'bike'}:${log?.id || 'new'}`;
            const existingMaintPhotos = existingPaths.map((p) => ({
              path: p,
              url:
                (existingPhotoUrls instanceof Map ? existingPhotoUrls.get(p) : existingPhotoUrls?.[p]) ||
                (typeof p === 'string' && p.startsWith('data:') ? p : ''),
            }));
            const inFormHashes = newlyCompressed.map((c) => c.dedupeHash).filter(Boolean);
            const dedupe = await filterDuplicatePhotoFiles(files, {
              scopeKey: maintScopeKey,
              existingPhotos: existingMaintPhotos,
              inFormHashes,
            });
            if (dedupe.accepted.length === 0) {
              statusEl.className = 'compression-status is-done';
              statusEl.textContent = dedupe.notificationMessage || '同じ写真がすでに追加されています';
              return;
            }
            for (const item of dedupe.accepted) {
              const compressed = await compressImageFile(item.file, {
                maxDimension: APP_CONFIG.IMAGE_MAX_DIMENSION,
                quality: APP_CONFIG.IMAGE_JPEG_QUALITY,
                generateThumbnail: true,
                thumbMaxDimension: APP_CONFIG.IMAGE_THUMB_MAX_DIMENSION,
                thumbQuality: APP_CONFIG.IMAGE_THUMB_JPEG_QUALITY,
              });
              compressed.dedupeHash = { sha256: item.sha256, dhash: item.dhash, fileSize: item.fileSize };
              newlyCompressed.push(compressed);
              await rememberPhotoFingerprint({
                scopeKey: maintScopeKey,
                sha256: item.sha256,
                dhash: item.dhash,
                fileSize: item.fileSize,
              });
              summaries.push(
                `${compressed.originalWidth}×${compressed.originalHeight} (${formatBytes(compressed.originalSize)}) → ${compressed.width}×${compressed.height} (${formatBytes(compressed.compressedSize)}, -${compressed.reductionPercent}%)`
              );
            }
            const skipHint = dedupe.notificationMessage ? `（※${dedupe.notificationMessage}）` : '';
            statusEl.className = 'compression-status is-done';
            statusEl.innerHTML = `<strong>圧縮完了（JPEG ${Math.round(APP_CONFIG.IMAGE_JPEG_QUALITY * 100)}%）:</strong> ${escapeHtml(summaries.join(' / '))}${escapeHtml(skipHint)}`;
          } catch (err) {
            statusEl.hidden = true;
            errEl.textContent = err.message || '写真の圧縮に失敗しました。';
            errEl.hidden = false;
          } finally {
            isCompressing = false;
            submitBtn.disabled = false;
            libraryInput.value = '';
            cameraInput.value = '';
            renderPreviews();
          }
        };

        libraryInput.addEventListener('change', (e) => handleFileSelection(e.target.files));
        cameraInput.addEventListener('change', (e) => handleFileSelection(e.target.files));
        renderPreviews();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isCompressing || isSubmitting) return;
          errEl.hidden = true;

          const fd = new FormData(form);
          const cat = String(fd.get('category') || 'other');
          const tireGroupActive = Boolean(tireSyncGroup && !tireSyncGroup.hidden);
          const updateEngineOil = Boolean(engineOilChip && !engineOilChip.hidden && engineOilCb?.checked);
          const activeResetIds = customTrackerLabels
            .filter((lbl) => !lbl.hidden && lbl.getAttribute('data-engine-oil-tracker') !== '1')
            .map((lbl) => lbl.querySelector('input[type="checkbox"]'))
            .filter((cb) => cb && cb.checked)
            .map((cb) => String(cb.value));

          const updateFrontTire = tireGroupActive && Boolean(frontTireCb?.checked);
          const updateRearTire = tireGroupActive && Boolean(rearTireCb?.checked);
          const updateCarTire = tireGroupActive && Boolean(carTireCb?.checked);

          const payload = {
            bike_id: bike.id,
            recorded_at: String(fd.get('recorded_at') || ''),
            category: cat,
            odometer: Number(fd.get('odometer')),
            amount: Number(fd.get('amount')) || 0,
            details: String(fd.get('details') || '').trim(),
            oil_filter_changed: isCar && (updateEngineOil || cat === 'oil') ? Boolean(oilFilterCb?.checked) : false,
            synced_trackers: {
              engine_oil: updateEngineOil,
              front_tire: updateFrontTire,
              rear_tire: updateRearTire,
              car_tire: updateCarTire,
              tracker_ids: activeResetIds,
            },
          };

          const trackerSync = {
            updateEngineOil,
            updateFrontTire,
            frontTireBrand: String(fd.get('sync_front_brand') || '').trim(),
            frontTireSize: String(fd.get('sync_front_size') || '').trim(),
            updateRearTire,
            rearTireBrand: String(fd.get('sync_rear_brand') || '').trim(),
            rearTireSize: String(fd.get('sync_rear_size') || '').trim(),
            updateCarTire,
            carTireBrand: String(fd.get('sync_car_brand') || '').trim(),
            carTireSize: String(fd.get('sync_car_size') || '').trim(),
            resetTrackerIds: activeResetIds,
          };

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent =
            newlyCompressed.length > 0 ? '写真アップロード＆保存中...' : '保存中...';

          try {
            await onSave(
              payload,
              {
                newCompressedPhotos: newlyCompressed,
                keptPhotoPaths: existingPaths,
                removedPhotoPaths: removedPaths,
              },
              trackerSync
            );
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : '記録を保存';
          }
        });

        const delBtn = root.querySelector('#maint-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            if (!confirm('このメンテナンス記録と添付写真を削除しますか？')) return;
            delBtn.disabled = true;
            try {
              await onDelete(log);
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * タイヤ管理 クイック編集モーダル（バイク: 前後別 / 車: 4本共通＋補足メモ）
   */
  openTiresModal({ bike, latestOdometer = 0, onSave }) {
    const isCar = bike?.vehicle_type === 'car';
    const front = bike?.tires_info?.front || {};
    const rear = bike?.tires_info?.rear || {};
    const carAll =
      bike?.tires_info?.all &&
      (bike.tires_info.all.brand ||
        bike.tires_info.all.size ||
        bike.tires_info.all.installed_odo != null ||
        bike.tires_info.all.interval_km != null)
        ? bike.tires_info.all
        : isCar
          ? front
          : {};
    const note = bike?.tires_info?.note || '';

    const fieldsHtml = isCar
      ? `
        <div class="form-section-box">
          <div class="form-section-title">🛞 タイヤ（4本共通・1セット）</div>
          <div class="field-row">
            <div class="field">
              <label for="tire-c-brand">タイヤ銘柄</label>
              <input id="tire-c-brand" name="car_brand" type="text" maxlength="50"
                placeholder="例: Yokohama BluEarth-GT"
                value="${escapeHtml(carAll.brand || '')}" />
            </div>
            <div class="field">
              <label for="tire-c-size">タイヤサイズ</label>
              <input id="tire-c-size" name="car_size" type="text" maxlength="30"
                placeholder="例: 185/60R15"
                value="${escapeHtml(carAll.size || '')}" />
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="tire-c-odo">交換時の走行距離 (km)</label>
              <input id="tire-c-odo" name="car_odo" type="number" inputmode="decimal" min="0" step="0.1"
                placeholder="例: ${Math.round(latestOdometer)}"
                value="${carAll.installed_odo ?? ''}" />
            </div>
            <div class="field">
              <label for="tire-c-int">交換目安 (km・任意)</label>
              <input id="tire-c-int" name="car_int" type="number" inputmode="numeric" min="100" step="100"
                placeholder="未入力なら銘柄のみ"
                value="${carAll.interval_km ?? ''}" />
            </div>
          </div>
          <div class="field">
            <label for="tire-c-note">補足メモ（前後異径サイズ等・任意）</label>
            <input id="tire-c-note" name="car_note" type="text" maxlength="100"
              placeholder="例: F 225/40R18 / R 255/35R18、スタッドレス併用など"
              value="${escapeHtml(note)}" />
          </div>
        </div>
      `
      : `
        <div class="form-section-box">
          <div class="form-section-title">🛞 フロントタイヤ</div>
          <div class="field-row">
            <div class="field">
              <label for="tire-f-brand">タイヤ銘柄</label>
              <input id="tire-f-brand" name="front_brand" type="text" maxlength="50"
                placeholder="例: Michelin City Grip 2"
                value="${escapeHtml(front.brand || '')}" />
            </div>
            <div class="field">
              <label for="tire-f-size">タイヤサイズ</label>
              <input id="tire-f-size" name="front_size" type="text" maxlength="30"
                placeholder="例: 120/70-13"
                value="${escapeHtml(front.size || '')}" />
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="tire-f-odo">交換時の走行距離 (km)</label>
              <input id="tire-f-odo" name="front_odo" type="number" inputmode="decimal" min="0" step="0.1"
                placeholder="例: ${Math.round(latestOdometer)}"
                value="${front.installed_odo ?? ''}" />
            </div>
            <div class="field">
              <label for="tire-f-int">交換目安 (km・任意)</label>
              <input id="tire-f-int" name="front_int" type="number" inputmode="numeric" min="100" step="100"
                placeholder="未入力なら銘柄のみ"
                value="${front.interval_km ?? ''}" />
            </div>
          </div>
        </div>

        <div class="form-section-box">
          <div class="form-section-title">🛞 リアタイヤ</div>
          <div class="field-row">
            <div class="field">
              <label for="tire-r-brand">タイヤ銘柄</label>
              <input id="tire-r-brand" name="rear_brand" type="text" maxlength="50"
                placeholder="例: Michelin City Grip 2"
                value="${escapeHtml(rear.brand || '')}" />
            </div>
            <div class="field">
              <label for="tire-r-size">タイヤサイズ</label>
              <input id="tire-r-size" name="rear_size" type="text" maxlength="30"
                placeholder="例: 130/70-13"
                value="${escapeHtml(rear.size || '')}" />
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="tire-r-odo">交換時の走行距離 (km)</label>
              <input id="tire-r-odo" name="rear_odo" type="number" inputmode="decimal" min="0" step="0.1"
                placeholder="例: ${Math.round(latestOdometer)}"
                value="${rear.installed_odo ?? ''}" />
            </div>
            <div class="field">
              <label for="tire-r-int">交換目安 (km・任意)</label>
              <input id="tire-r-int" name="rear_int" type="number" inputmode="numeric" min="100" step="100"
                placeholder="未入力なら銘柄のみ"
                value="${rear.interval_km ?? ''}" />
            </div>
          </div>
        </div>
      `;

    this._openShell({
      title: isCar ? 'タイヤ管理を編集（4本共通）' : '前後タイヤ管理を編集',
      subtitle: `${bike.name}（現在 ODO: ${formatNumber(latestOdometer, 1)} km）`,
      bodyHtml: `
        <form id="tires-form" class="form-stack">
          ${fieldsHtml}
          <div class="form-error" id="tires-form-error" hidden></div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-grow" id="tires-submit-btn">タイヤ情報を保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#tires-form');
        const errEl = root.querySelector('#tires-form-error');
        const submitBtn = root.querySelector('#tires-submit-btn');

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errEl.hidden = true;
          const fd = new FormData(form);
          const tires_info = isCar
            ? {
                front,
                rear,
                all: {
                  brand: String(fd.get('car_brand') || '').trim(),
                  size: String(fd.get('car_size') || '').trim(),
                  installed_odo: fd.get('car_odo'),
                  interval_km: fd.get('car_int'),
                },
                note: String(fd.get('car_note') || '').trim(),
              }
            : {
                front: {
                  brand: String(fd.get('front_brand') || '').trim(),
                  size: String(fd.get('front_size') || '').trim(),
                  installed_odo: fd.get('front_odo'),
                  interval_km: fd.get('front_int'),
                },
                rear: {
                  brand: String(fd.get('rear_brand') || '').trim(),
                  size: String(fd.get('rear_size') || '').trim(),
                  installed_odo: fd.get('rear_odo'),
                  interval_km: fd.get('rear_int'),
                },
                all: bike?.tires_info?.all || {},
                note,
              };

          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(tires_info);
            this.close();
          } catch (err) {
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = 'タイヤ情報を保存';
          }
        });
      },
    });
  }

  /**
   * 自由追加消耗品トラッカー 追加・編集モーダル
   */
  openCustomTrackerModal({ bike, tracker = null, latestOdometer = 0, onSave, onDelete }) {
    const isEdit = Boolean(tracker);
    const intervalPresets = [500, 1000, 2000, 5000, 10000, 15000, 20000];

    this._openShell({
      title: isEdit ? '消耗品トラッカーを編集' : '消耗品トラッカーを追加',
      subtitle: `${bike.name}（現在 ODO: ${formatNumber(latestOdometer, 1)} km）`,
      bodyHtml: `
        <form id="tracker-form" class="form-stack">
          <div class="field">
            <label for="trk-name">項目名 <span class="req">*</span></label>
            <input id="trk-name" name="name" type="text" required maxlength="50"
              placeholder="例: ギアオイル交換 / エアコンフィルター / チェーン清掃"
              value="${escapeHtml(tracker?.name || '')}" />
          </div>

          <div class="field-row">
            <div class="field">
              <label for="trk-last-odo">前回実施時 ODO (km) <span class="req">*</span></label>
              <input id="trk-last-odo" name="last_odo" type="number" inputmode="decimal" required min="0" step="0.1"
                value="${tracker ? tracker.last_odo : latestOdometer}" />
            </div>
            <div class="field">
              <label for="trk-interval">交換・整備目安 (km) <span class="req">*</span></label>
              <input id="trk-interval" name="interval_km" type="number" inputmode="numeric" required min="100" step="100"
                placeholder="例: 5000"
                value="${tracker?.interval_km ?? 5000}" />
            </div>
          </div>

          <div class="quick-chip-row">
            ${intervalPresets
              .map(
                (km) =>
                  `<button type="button" class="quick-chip" data-trk-preset="${km}">${formatNumber(km)} km</button>`
              )
              .join('')}
          </div>

          <div class="form-error" id="trk-form-error" hidden></div>

          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn-danger-ghost" id="trk-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="trk-submit-btn">
              ${isEdit ? '変更を保存' : 'トラッカーを追加'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#tracker-form');
        const intervalInput = root.querySelector('#trk-interval');
        const errEl = root.querySelector('#trk-form-error');
        const submitBtn = root.querySelector('#trk-submit-btn');

        const syncChips = () => {
          root.querySelectorAll('[data-trk-preset]').forEach((btn) => {
            btn.classList.toggle('is-active', Number(btn.getAttribute('data-trk-preset')) === Number(intervalInput.value));
          });
        };
        root.querySelectorAll('[data-trk-preset]').forEach((btn) => {
          btn.addEventListener('click', () => {
            intervalInput.value = btn.getAttribute('data-trk-preset');
            syncChips();
          });
        });
        intervalInput.addEventListener('input', syncChips);
        syncChips();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errEl.hidden = true;
          const fd = new FormData(form);
          const item = {
            id: tracker?.id || '',
            name: String(fd.get('name') || '').trim(),
            last_odo: Number(fd.get('last_odo')),
            interval_km: Math.round(Number(fd.get('interval_km'))),
          };
          if (!item.name || item.interval_km < 100) {
            errEl.textContent = '項目名と有効な目安距離（100km以上）を入力してください。';
            errEl.hidden = false;
            return;
          }

          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(item);
            this.close();
          } catch (err) {
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : 'トラッカーを追加';
          }
        });

        const delBtn = root.querySelector('#trk-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            if (!confirm(`「${tracker.name}」トラッカーを削除しますか？`)) return;
            delBtn.disabled = true;
            try {
              await onDelete(tracker);
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * 保険・税金・点検 期限メモ 追加・編集モーダル（通貨別プリセット＆加入日・会社・メモ任意）
   */
  openDeadlineModal({ bike, deadline = null, onSave, onDelete }) {
    const isEdit = Boolean(deadline);
    const isCar = bike?.vehicle_type === 'car';
    const defaultDue = deadline?.due_date || toDateInputValue(new Date());
    const defaultStart = deadline?.start_date || '';
    const curr = getCurrencyMeta(bike?.currency);
    const isTaiwan = curr.code === 'NTD';
    const isJapan = curr.code === 'JPY';
    const presets = getDeadlinePresetsByCurrency(curr.code, bike?.vehicle_type || 'bike');
    const regionLabel = isCar
      ? isTaiwan
        ? '車・台湾（NTD）向けプリセット'
        : isJapan
          ? '車・日本（JPY）向けプリセット'
          : `車・${curr.label} 向けプリセット`
      : isTaiwan
        ? '台湾（NTD）向けプリセット'
        : isJapan
          ? '日本（JPY）向けプリセット'
          : `${curr.label} 向けプリセット`;

    this._openShell({
      title: isEdit ? '期限メモを編集' : '保険・税金・点検の期限を追加',
      subtitle: `${bike.name}（${regionLabel}）`,
      bodyHtml: `
        <form id="deadline-form" class="form-stack">
          <div class="field">
            <label for="dl-name">
              項目名 <span class="req">*</span>
              <span class="field-hint">${escapeHtml(curr.symbol)} 車両</span>
            </label>
            <input id="dl-name" name="name" type="text" required maxlength="60"
              placeholder="${isTaiwan ? '例: 強制險 / 第三人責任險 / 排氣檢驗' : isJapan ? '例: 自賠責保険 / 任意保険 / 軽自動車税 / 車検' : '例: Insurance / Road Tax / Inspection'}"
              value="${escapeHtml(deadline?.name || '')}" />
            <div class="quick-chip-row">
              ${presets
                .map(
                  (label) =>
                    `<button type="button" class="quick-chip" data-dl-preset="${escapeHtml(label)}">${escapeHtml(label)}</button>`
                )
                .join('')}
            </div>
          </div>

          <div class="field-row">
            <div class="field">
              <label for="dl-start-date">加入日・開始日（任意）</label>
              <input id="dl-start-date" name="start_date" type="date" value="${escapeHtml(defaultStart)}" />
            </div>
            <div class="field">
              <label for="dl-date">期限日（満期日） <span class="req">*</span></label>
              <input id="dl-date" name="due_date" type="date" required value="${escapeHtml(defaultDue)}" />
            </div>
          </div>

          <div class="field">
            <label for="dl-company">保険会社・取扱先（任意）</label>
            <input id="dl-company" name="company" type="text" maxlength="60"
              placeholder="${isTaiwan ? '例: 富邦產險 / 國泰產險 / 新光產險' : '例: 東京海上日動 / チューリッヒ / アクサ'}"
              value="${escapeHtml(deadline?.company || '')}" />
          </div>

          <div class="field">
            <label for="dl-memo">メモ（任意）</label>
            <textarea id="dl-memo" name="memo" rows="2" maxlength="200"
              placeholder="証券番号・補償内容・ロードサービス連絡先など">${escapeHtml(deadline?.memo || '')}</textarea>
          </div>

          <div class="form-error" id="dl-form-error" hidden></div>

          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn-danger-ghost" id="dl-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="dl-submit-btn">
              ${isEdit ? '変更を保存' : '期限を登録'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#deadline-form');
        const nameInput = root.querySelector('#dl-name');
        const errEl = root.querySelector('#dl-form-error');
        const submitBtn = root.querySelector('#dl-submit-btn');

        const syncChips = () => {
          root.querySelectorAll('[data-dl-preset]').forEach((btn) => {
            btn.classList.toggle('is-active', btn.getAttribute('data-dl-preset') === nameInput.value.trim());
          });
        };
        root.querySelectorAll('[data-dl-preset]').forEach((btn) => {
          btn.addEventListener('click', () => {
            nameInput.value = btn.getAttribute('data-dl-preset');
            syncChips();
          });
        });
        nameInput.addEventListener('input', syncChips);
        syncChips();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errEl.hidden = true;
          const fd = new FormData(form);
          const item = {
            id: deadline?.id || '',
            name: String(fd.get('name') || '').trim(),
            start_date: String(fd.get('start_date') || '').trim(),
            due_date: String(fd.get('due_date') || '').trim(),
            company: String(fd.get('company') || '').trim(),
            memo: String(fd.get('memo') || '').trim(),
          };
          if (!item.name || !/^\d{4}-\d{2}-\d{2}$/.test(item.due_date)) {
            errEl.textContent = '項目名と期限日を入力してください。';
            errEl.hidden = false;
            return;
          }

          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(item);
            this.close();
          } catch (err) {
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : '期限を登録';
          }
        });

        const delBtn = root.querySelector('#dl-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            if (!confirm(`期限メモ「${deadline.name}」を削除しますか？`)) return;
            delBtn.disabled = true;
            try {
              await onDelete(deadline);
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * オイル仕様メモ（指定オイル粘度・エレメント/フィルター型番・規定量）任意登録モーダル
   */
  openOilSpecModal({ bike, onSave }) {
    const isCar = bike?.vehicle_type === 'car';

    this._openShell({
      title: 'オイル仕様メモを登録・編集',
      subtitle: `${bike.name}（記入した項目のみ表示されます）`,
      bodyHtml: `
        <form id="oil-spec-form" class="form-stack">
          <div class="field">
            <label for="spec-oil-viscosity">指定オイル粘度（任意）</label>
            <input id="spec-oil-viscosity" name="oil_viscosity" type="text" maxlength="30"
              placeholder="${isCar ? '例: 0W-20 / 5W-30' : '例: 10W-40 / 10W-30 (MA2)'}"
              value="${escapeHtml(bike?.oil_viscosity || '')}" />
          </div>

          <div class="field">
            <label for="spec-oil-filter-code">${isCar ? 'エレメント型番（任意）' : 'オイルフィルター型番（任意）'}</label>
            <input id="spec-oil-filter-code" name="oil_filter_code" type="text" maxlength="40"
              placeholder="${isCar ? '例: PIAA Z8 / 15400-RTA-003' : '例: デイトナ 67923 / 純正品番'}"
              value="${escapeHtml(bike?.oil_filter_code || '')}" />
          </div>

          <div class="field">
            <label for="spec-oil-capacity">オイル規定量（任意）</label>
            <input id="spec-oil-capacity" name="oil_capacity" type="text" maxlength="40"
              placeholder="${isCar ? '例: 3.4L（F時3.6L）' : '例: 0.8L / 2.9L（F時3.1L）'}"
              value="${escapeHtml(bike?.oil_capacity || '')}" />
          </div>

          <p class="care-empty-desc">※ 空欄にして保存した項目はトラッカー上から非表示になります。</p>
          <div class="form-error" id="oil-spec-error" hidden></div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-grow" id="oil-spec-submit-btn">オイル仕様を保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#oil-spec-form');
        const errEl = root.querySelector('#oil-spec-error');
        const submitBtn = root.querySelector('#oil-spec-submit-btn');

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errEl.hidden = true;
          const fd = new FormData(form);
          const payload = {
            oil_viscosity: String(fd.get('oil_viscosity') || '').trim(),
            oil_filter_code: String(fd.get('oil_filter_code') || '').trim(),
            oil_capacity: String(fd.get('oil_capacity') || '').trim(),
          };
          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(payload);
            this.close();
          } catch (err) {
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = 'オイル仕様を保存';
          }
        });
      },
    });
  }

  /**
   * ワイパーサイズ（消耗品メモ）任意登録モーダル
   */
  openWiperSpecModal({ bike, onSave }) {
    this._openShell({
      title: 'ワイパーサイズを登録・編集',
      subtitle: `${bike.name}（未入力にすると非表示になります）`,
      bodyHtml: `
        <form id="wiper-spec-form" class="form-stack">
          <div class="field">
            <label for="spec-wiper-size">ワイパーサイズ（任意）</label>
            <input id="spec-wiper-size" name="wiper_size" type="text" maxlength="50"
              placeholder="例: 運650mm / 助380mm / リ300mm"
              value="${escapeHtml(bike?.wiper_size || '')}" />
          </div>

          <p class="care-empty-desc">※ 記入がある場合のみ消耗品トラッカー欄にチップ表示されます。</p>
          <div class="form-error" id="wiper-spec-error" hidden></div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-grow" id="wiper-spec-submit-btn">ワイパーサイズを保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#wiper-spec-form');
        const errEl = root.querySelector('#wiper-spec-error');
        const submitBtn = root.querySelector('#wiper-spec-submit-btn');

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          errEl.hidden = true;
          const fd = new FormData(form);
          const wiper_size = String(fd.get('wiper_size') || '').trim();
          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(wiper_size);
            this.close();
          } catch (err) {
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = 'ワイパーサイズを保存';
          }
        });
      },
    });
  }

  /**
   * 旅・ツーリングログ 作成・編集モーダル
   * - 旅しながら入力にも対応（開始日・出発時ODOのみ必須、終了日・帰宅時ODOは任意）
   * - 日付連動 ODO 自動プリセット＆ワンタップ候補チップ付き
   * - 高速・駐車場代は詳細ページで逐一記録（ここでは既存コストを保持）
   */
  openTripModal({
    bikes = [],
    defaultBikeId = '',
    trip = null,
    isOwner = true,
    existingCoverUrl = '',
    timelinePhotos = [],
    openCropImmediately = false,
    getOdoCandidates = null,
    onSave,
    onDelete,
  }) {
    const isEdit = Boolean(trip);
    const todayStr = toDateInputValue(new Date());
    const initialBikeId =
      trip?.bike_id ||
      (bikes.some((b) => b.id === defaultBikeId) ? defaultBikeId : bikes[0]?.id || '');
    const initialBike = bikes.find((b) => b.id === initialBikeId) || bikes[0] || null;
    const initialRental =
      !isEdit && initialBike?.ownership_type === 'rental' && initialBike.rental_info
        ? initialBike.rental_info
        : null;
    const initialStartDate = trip?.start_date || initialRental?.start_date || todayStr;
    const initialEndDate = isEdit
      ? trip?.end_date || ''
      : initialRental?.end_date || '';
    const existingTripMeta = trip ? splitTripSpotsAndExpenses(trip) : null;
    const existingManualDistance = existingTripMeta?.manualDistance ?? null;
    const existingCoverMeta = existingTripMeta?.coverMeta || null;
    const initialCoverPath = existingCoverMeta?.photo_path || '';
    let selectedExistingPath = initialCoverPath;
    let selectedExistingUrl =
      existingCoverUrl || (initialCoverPath.startsWith('data:') ? initialCoverPath : '');
    let newCompressedCover = null;
    let removeCover = false;
    let coverPosX = Number(existingCoverMeta?.pos_x ?? 50);
    let coverPosY = Number(existingCoverMeta?.pos_y ?? 50);
    let coverScale = Math.max(1, Math.min(2.5, Number(existingCoverMeta?.scale ?? 1) || 1));
    let isCoverCompressing = false;
    let distanceMode =
      isEdit &&
      existingManualDistance != null &&
      trip?.start_odo == null &&
      trip?.end_odo == null
        ? 'manual'
        : 'odo';
    const initialManualDistance =
      existingManualDistance != null
        ? existingManualDistance
        : trip?.start_odo != null &&
            trip?.end_odo != null &&
            Number(trip.end_odo) >= Number(trip.start_odo)
          ? Number((Number(trip.end_odo) - Number(trip.start_odo)).toFixed(1))
          : '';
    let isSubmitting = false;

    const vehicleOptionsHtml = bikes
      .map(
        (b) =>
          `<option value="${escapeHtml(b.id)}" ${b.id === initialBikeId ? 'selected' : ''}>${escapeHtml(b.name)}</option>`
      )
      .join('');

    this._openShell({
      title: isEdit ? '旅・お出かけ記録を編集' : '新しい旅・お出かけを記録',
      subtitle: 'カバー画像・距離・ルート・総括メモを編集できます',
      bodyHtml: `
        <form id="trip-form" class="form-stack">
          <!-- 旅のカバー画像（任意・一番上） -->
          <div class="field" id="trip-cover-field">
            <label>カバー画像（任意）</label>
            <div class="cover-preview-slot" id="trip-cover-preview"></div>
            <div class="photo-picker-row">
              <label class="photo-picker-btn" for="trip-cover-library">
                <span>🖼️ 写真を選択</span>
                <input id="trip-cover-library" type="file" accept="image/*" hidden />
              </label>
              <label class="photo-picker-btn" for="trip-cover-camera">
                <span>📷 カメラで撮影</span>
                <input id="trip-cover-camera" type="file" accept="image/*" capture="environment" hidden />
              </label>
            </div>
            ${
              Array.isArray(timelinePhotos) && timelinePhotos.length > 0
                ? `
              <div class="trip-cover-timeline-picker">
                <span class="trip-cover-timeline-label">タイムラインの写真からカバーに選ぶ</span>
                <div class="trip-cover-timeline-strip" id="trip-cover-timeline-strip">
                  ${timelinePhotos
                    .map(
                      (p, idx) => `
                    <button type="button" class="trip-cover-timeline-thumb" data-pick-timeline-cover="${idx}" title="${escapeHtml(p.label || '写真を選択')}">
                      <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.label || 'タイムライン写真')}" loading="lazy" />
                    </button>
                  `
                    )
                    .join('')}
                </div>
              </div>
            `
                : ''
            }
            <div class="compression-status" id="trip-cover-compress-status" hidden></div>
          </div>

          <div class="field">
            <label for="trip-title">タイトル <span class="req">*</span></label>
            <input id="trip-title" name="title" type="text" required maxlength="80"
              placeholder="例: 週末ロングツーリング / 伊豆1泊2日ドライブ"
              value="${escapeHtml(trip?.title || '')}" />
          </div>

          <div class="field">
            <label for="trip-bike-id">使用車両 <span class="req">*</span></label>
            <select id="trip-bike-id" name="bike_id" required>
              ${vehicleOptionsHtml}
            </select>
          </div>

          <div class="field-row">
            <div class="field">
              <label for="trip-start-date">開始日 <span class="req">*</span></label>
              <input id="trip-start-date" name="start_date" type="date" required
                value="${escapeHtml(initialStartDate)}" />
            </div>
            <div class="field">
              <label for="trip-end-date">終了日</label>
              <input id="trip-end-date" name="end_date" type="date"
                value="${escapeHtml(initialEndDate)}" />
            </div>
          </div>

          <div class="form-section-box">
            <div class="form-section-title">🛣️ 走行距離</div>

            <div class="segment-group" role="radiogroup" aria-label="走行距離の入力方式" style="margin-bottom:10px;">
              <label class="segment-option">
                <input type="radio" name="distance_mode" value="odo" ${distanceMode === 'odo' ? 'checked' : ''} />
                <span>ODOで入力</span>
              </label>
              <label class="segment-option">
                <input type="radio" name="distance_mode" value="manual" ${distanceMode === 'manual' ? 'checked' : ''} />
                <span>走行距離で入力</span>
              </label>
            </div>

            <div id="trip-distance-odo-panel" class="form-stack" ${distanceMode === 'odo' ? '' : 'hidden'}>
              <div class="field">
                <label for="trip-start-odo">
                  出発時 ODO (km)
                  <span class="field-hint" id="trip-start-odo-hint"></span>
                </label>
                <input id="trip-start-odo" name="start_odo" type="number" inputmode="decimal" min="0" step="0.1"
                  placeholder="例: 12450"
                  value="${trip?.start_odo ?? ''}" />
                <div class="quick-chip-row is-compact" id="trip-start-odo-chips"></div>
              </div>

              <div class="field">
                <label for="trip-end-odo">
                  帰宅時 ODO (km)
                  <span class="field-hint" id="trip-end-odo-hint"></span>
                </label>
                <input id="trip-end-odo" name="end_odo" type="number" inputmode="decimal" min="0" step="0.1"
                  placeholder="例: 12680"
                  value="${trip?.end_odo ?? ''}" />
                <div class="quick-chip-row is-compact" id="trip-end-odo-chips"></div>
              </div>

              <div class="live-preview-box" id="trip-distance-preview" hidden></div>
            </div>

            <div id="trip-distance-manual-panel" class="form-stack" ${distanceMode === 'manual' ? '' : 'hidden'}>
              <div class="field">
                <label for="trip-manual-distance">総走行距離 (km)</label>
                <input id="trip-manual-distance" name="manual_distance" type="number" inputmode="decimal" min="0" step="0.1"
                  placeholder="例: 230.5"
                  value="${initialManualDistance}" />
              </div>
            </div>
          </div>

          <div class="field">
            <label for="trip-route-url">Google マップ等のルート URL</label>
            <input id="trip-route-url" name="route_url" type="url" maxlength="500"
              placeholder="https://maps.app.goo.gl/..."
              value="${escapeHtml(trip?.route_url || '')}" />
          </div>

          <div class="field">
            <label for="trip-memo">旅の総括メモ</label>
            <textarea id="trip-memo" name="memo" rows="3" maxlength="500"
              placeholder="走ったルート・天候・路面状況・おいしかったお店など">${escapeHtml(trip?.memo || '')}</textarea>
          </div>

          <div class="form-error" id="trip-form-error" hidden></div>

          <div class="form-actions">
            ${isEdit && isOwner ? `<button type="button" class="btn btn-danger-ghost" id="trip-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="trip-submit-btn">
              ${isEdit ? '変更を保存' : '旅を記録する'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#trip-form');
        const coverPreviewSlot = root.querySelector('#trip-cover-preview');
        const coverLibraryInput = root.querySelector('#trip-cover-library');
        const coverCameraInput = root.querySelector('#trip-cover-camera');
        const coverStatusEl = root.querySelector('#trip-cover-compress-status');
        const bikeSelect = root.querySelector('#trip-bike-id');
        const startDateEl = root.querySelector('#trip-start-date');
        const endDateEl = root.querySelector('#trip-end-date');
        const startOdoEl = root.querySelector('#trip-start-odo');
        const endOdoEl = root.querySelector('#trip-end-odo');
        const manualDistEl = root.querySelector('#trip-manual-distance');
        const odoPanelEl = root.querySelector('#trip-distance-odo-panel');
        const manualPanelEl = root.querySelector('#trip-distance-manual-panel');
        const startHintEl = root.querySelector('#trip-start-odo-hint');
        const endHintEl = root.querySelector('#trip-end-odo-hint');
        const startChipsBox = root.querySelector('#trip-start-odo-chips');
        const endChipsBox = root.querySelector('#trip-end-odo-chips');
        const distPreviewEl = root.querySelector('#trip-distance-preview');
        const errEl = root.querySelector('#trip-form-error');
        const submitBtn = root.querySelector('#trip-submit-btn');

        const openTripCoverAdjust = (activeUrl) => {
          if (!activeUrl) return;
          this.openImageCropDialog({
            imageUrl: activeUrl,
            initialPosX: coverPosX,
            initialPosY: coverPosY,
            initialScale: coverScale,
            shape: 'rect',
            aspectRatio: '390 / 276',
            title: '旅カバー写真の表示範囲を調整',
            guideLabel: '表示される範囲',
            onApply: ({ posX: nextX, posY: nextY, scale: nextScale }) => {
              coverPosX = nextX;
              coverPosY = nextY;
              coverScale = nextScale;
              renderTripCoverPreview();
            },
          });
        };

        const syncTimelineThumbSelection = () => {
          root.querySelectorAll('[data-pick-timeline-cover]').forEach((btn) => {
            const idx = Number(btn.getAttribute('data-pick-timeline-cover'));
            const item = timelinePhotos[idx];
            const isActive =
              !newCompressedCover &&
              !removeCover &&
              Boolean(item?.photo_path && item.photo_path === selectedExistingPath);
            btn.classList.toggle('is-active', isActive);
          });
        };

        const renderTripCoverPreview = () => {
          const activeUrl = newCompressedCover
            ? newCompressedCover.dataUrl
            : !removeCover && selectedExistingPath
              ? selectedExistingUrl ||
                (selectedExistingPath.startsWith('data:') ? selectedExistingPath : '')
              : '';
          const hasCover = Boolean(newCompressedCover || (!removeCover && selectedExistingPath));

          if (!hasCover) {
            coverPreviewSlot.innerHTML = `
              <div class="cover-preview-empty">
                <span>🖼️ 旅のカバー画像未設定（設定すると詳細ヘッダー＆一覧カードに表示）</span>
              </div>
            `;
            syncTimelineThumbSelection();
            return;
          }

          const badgeHtml = newCompressedCover
            ? `<span class="photo-badge is-compressed">${newCompressedCover.width}×${newCompressedCover.height}</span><span class="cover-preview-size">${formatBytes(newCompressedCover.originalSize)} → ${formatBytes(newCompressedCover.compressedSize)}</span>`
            : `<span class="photo-badge">設定中のカバー画像</span>`;
          const scaleLabel = coverScale > 1.01 ? ` (${coverScale.toFixed(2)}×)` : '';

          coverPreviewSlot.innerHTML = `
            <div class="cover-editor-wrap">
              <div class="cover-preview-box is-tappable" id="trip-cover-preview-trigger" role="button" tabindex="0" aria-label="旅カバー写真の表示範囲と拡大率を調整">
                ${
                  activeUrl
                    ? `<img class="cover-preview-img" src="${escapeHtml(activeUrl)}" alt="旅カバー画像プレビュー" style="${getImageCropStyle(coverPosX, coverPosY, coverScale)}" draggable="false" />`
                    : '<div class="cover-preview-empty">保存済み画像を読み込み中...</div>'
                }
                <div class="cover-preview-scrim"></div>
                <span class="cover-drag-hint">✂️ タップして位置・拡大を調整${scaleLabel}</span>
                <div class="cover-preview-overlay">${badgeHtml}</div>
                <button type="button" class="photo-remove-btn" id="trip-remove-cover-btn" aria-label="カバー写真を外す">✕</button>
              </div>
            </div>
          `;

          coverPreviewSlot
            .querySelector('#trip-remove-cover-btn')
            ?.addEventListener('click', (e) => {
              e.stopPropagation();
              if (newCompressedCover) {
                newCompressedCover = null;
                if (coverStatusEl) coverStatusEl.hidden = true;
              } else if (selectedExistingPath) {
                removeCover = true;
                selectedExistingPath = '';
                selectedExistingUrl = '';
              }
              coverPosX = 50;
              coverPosY = 50;
              coverScale = 1;
              renderTripCoverPreview();
            });

          const trigger = coverPreviewSlot.querySelector('#trip-cover-preview-trigger');
          if (trigger && activeUrl) {
            trigger.addEventListener('click', (e) => {
              if (e.target.closest('button')) return;
              openTripCoverAdjust(activeUrl);
            });
            trigger.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openTripCoverAdjust(activeUrl);
              }
            });
          }
          syncTimelineThumbSelection();
        };

        const handleTripCoverSelect = async (fileList) => {
          const file = fileList && fileList[0];
          if (!file) return;

          isCoverCompressing = true;
          submitBtn.disabled = true;
          errEl.hidden = true;
          coverStatusEl.hidden = false;
          coverStatusEl.className = 'compression-status is-working';
          coverStatusEl.textContent = '重複チェックとカバー画像の圧縮を行っています...';

          try {
            const tripCoverScope = trip?.id ? `trip_cover:${trip.id}` : 'trip_cover:new';
            const existingList = [];
            if (!removeCover && selectedExistingPath) {
              const activeUrl =
                selectedExistingUrl ||
                (selectedExistingPath === initialCoverPath
                  ? existingCoverUrl
                  : timelinePhotos.find((p) => p.photo_path === selectedExistingPath)?.url || '') ||
                (selectedExistingPath.startsWith('data:') ? selectedExistingPath : '');
              existingList.push({ path: selectedExistingPath, url: activeUrl });
            }
            const inFormHashes = newCompressedCover?.dedupeHash ? [newCompressedCover.dedupeHash] : [];
            const dedupe = await filterDuplicatePhotoFiles([file], {
              scopeKey: tripCoverScope,
              existingPhotos: existingList,
              inFormHashes,
            });
            if (dedupe.accepted.length === 0) {
              coverStatusEl.className = 'compression-status is-done';
              coverStatusEl.textContent = dedupe.notificationMessage || '同じ写真がすでに設定されています';
              return;
            }
            const item = dedupe.accepted[0];
            const compressed = await compressImageFile(item.file, {
              maxDimension: APP_CONFIG.IMAGE_MAX_DIMENSION,
              quality: APP_CONFIG.IMAGE_JPEG_QUALITY,
              generateThumbnail: true,
              thumbMaxDimension: APP_CONFIG.IMAGE_THUMB_MAX_DIMENSION,
              thumbQuality: APP_CONFIG.IMAGE_THUMB_JPEG_QUALITY,
            });
            compressed.dedupeHash = { sha256: item.sha256, dhash: item.dhash, fileSize: item.fileSize };
            newCompressedCover = compressed;
            removeCover = false;
            coverPosX = 50;
            coverPosY = 50;
            coverScale = 1;
            await rememberPhotoFingerprint({
              scopeKey: tripCoverScope,
              sha256: item.sha256,
              dhash: item.dhash,
              fileSize: item.fileSize,
            });
            coverStatusEl.className = 'compression-status is-done';
            coverStatusEl.innerHTML = `<strong>圧縮完了（JPEG ${Math.round(APP_CONFIG.IMAGE_JPEG_QUALITY * 100)}%）:</strong> ${compressed.originalWidth}×${compressed.originalHeight} (${formatBytes(compressed.originalSize)}) → ${compressed.width}×${compressed.height} (${formatBytes(compressed.compressedSize)}, -${compressed.reductionPercent}%)`;
          } catch (err) {
            coverStatusEl.hidden = true;
            errEl.textContent = err.message || 'カバー画像の圧縮に失敗しました。';
            errEl.hidden = false;
          } finally {
            isCoverCompressing = false;
            submitBtn.disabled = false;
            if (coverLibraryInput) coverLibraryInput.value = '';
            if (coverCameraInput) coverCameraInput.value = '';
            renderTripCoverPreview();
          }
        };

        coverLibraryInput?.addEventListener('change', (e) => handleTripCoverSelect(e.target.files));
        coverCameraInput?.addEventListener('change', (e) => handleTripCoverSelect(e.target.files));

        root.querySelectorAll('[data-pick-timeline-cover]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.getAttribute('data-pick-timeline-cover'));
            const picked = timelinePhotos[idx];
            if (!picked?.photo_path) return;
            newCompressedCover = null;
            removeCover = false;
            selectedExistingPath = picked.photo_path;
            selectedExistingUrl = picked.url || '';
            coverPosX = 50;
            coverPosY = 50;
            coverScale = 1;
            if (coverStatusEl) coverStatusEl.hidden = true;
            renderTripCoverPreview();
          });
        });

        renderTripCoverPreview();
        if (openCropImmediately) {
          const initUrl = !removeCover && selectedExistingPath
            ? selectedExistingUrl ||
              (selectedExistingPath.startsWith('data:') ? selectedExistingPath : '')
            : '';
          if (initUrl) {
            setTimeout(() => openTripCoverAdjust(initUrl), 60);
          }
        }

        let userEditedStartOdo = isEdit && trip?.start_odo != null;
        let userEditedEndOdo = isEdit && trip?.end_odo != null;
        let userEditedDates = isEdit;

        const syncDistanceModePanels = () => {
          if (odoPanelEl) odoPanelEl.hidden = distanceMode !== 'odo';
          if (manualPanelEl) manualPanelEl.hidden = distanceMode !== 'manual';
          if (distanceMode === 'manual' && manualDistEl && !manualDistEl.value) {
            const s = startOdoEl.value !== '' ? Number(startOdoEl.value) : null;
            const e = endOdoEl.value !== '' ? Number(endOdoEl.value) : null;
            if (s != null && e != null && Number.isFinite(s) && Number.isFinite(e) && e >= s) {
              manualDistEl.value = String(Number((e - s).toFixed(1)));
            }
          }
        };

        form.querySelectorAll('input[name="distance_mode"]').forEach((radio) => {
          radio.addEventListener('change', () => {
            distanceMode = radio.value === 'manual' ? 'manual' : 'odo';
            syncDistanceModePanels();
          });
        });

        const updateDistancePreview = () => {
          const s = startOdoEl.value !== '' ? Number(startOdoEl.value) : null;
          const e = endOdoEl.value !== '' ? Number(endOdoEl.value) : null;
          if (s != null && e != null && Number.isFinite(s) && Number.isFinite(e) && e >= s) {
            const dist = e - s;
            distPreviewEl.innerHTML = `
              <span class="live-preview-badge">自動計算</span>
              <span>この旅の総走行距離: <strong>${formatNumber(dist, 1)} km</strong></span>
            `;
            distPreviewEl.hidden = false;
          } else {
            distPreviewEl.hidden = true;
          }
        };

        const renderOdoChipRow = (box, chips, currentValStr, onPick) => {
          if (!box) return;
          const currentNum = currentValStr !== '' ? Number(currentValStr) : null;
          box.innerHTML = (chips || [])
            .map((c) => {
              const active = currentNum != null && Math.abs(currentNum - c.odo) < 0.05;
              return `<button type="button" class="quick-chip ${active ? 'is-active' : ''}" data-trip-odo-chip="${c.odo}">${escapeHtml(c.label)}: ${formatNumber(c.odo, 1)}km</button>`;
            })
            .join('');
          box.querySelectorAll('[data-trip-odo-chip]').forEach((btn) => {
            btn.addEventListener('click', () => {
              onPick(btn.getAttribute('data-trip-odo-chip'));
            });
          });
        };

        const refreshTripOdoCandidates = ({ allowAutoStart = false, allowAutoEnd = false } = {}) => {
          if (!getOdoCandidates) return;
          const bikeId = bikeSelect.value;

          const startRes = getOdoCandidates(bikeId, startDateEl.value, 'trip_start') || {
            suggestedOdo: null,
            suggestedReason: '',
            chips: [],
          };
          if (allowAutoStart && !userEditedStartOdo && startRes.suggestedOdo != null) {
            startOdoEl.value = String(startRes.suggestedOdo);
            if (startHintEl && startRes.suggestedReason) {
              startHintEl.textContent = `自動: ${startRes.suggestedReason}`;
            }
          } else if (startHintEl && !startOdoEl.value) {
            startHintEl.textContent = '';
          }

          const endQueryDate = endDateEl.value || startDateEl.value;
          const endRes = getOdoCandidates(bikeId, endQueryDate, 'trip_end') || {
            suggestedOdo: null,
            suggestedReason: '',
            chips: [],
            hasExactDateMatch: false,
          };

          const startNum = startOdoEl.value !== '' ? Number(startOdoEl.value) : null;
          const canAutoFillEnd =
            allowAutoEnd &&
            !userEditedEndOdo &&
            Boolean(endDateEl.value) &&
            endRes.suggestedOdo != null &&
            (endRes.hasExactDateMatch ||
              (startNum != null && endRes.suggestedOdo > startNum));

          if (canAutoFillEnd) {
            endOdoEl.value = String(endRes.suggestedOdo);
            if (endHintEl && endRes.suggestedReason) {
              endHintEl.textContent = `自動: ${endRes.suggestedReason}`;
            }
          } else if (endHintEl && !endOdoEl.value) {
            endHintEl.textContent = '';
          }

          renderOdoChipRow(startChipsBox, startRes.chips, startOdoEl.value, (val) => {
            startOdoEl.value = val;
            userEditedStartOdo = true;
            refreshTripOdoCandidates();
            updateDistancePreview();
          });
          renderOdoChipRow(endChipsBox, endRes.chips, endOdoEl.value, (val) => {
            endOdoEl.value = val;
            userEditedEndOdo = true;
            refreshTripOdoCandidates();
            updateDistancePreview();
          });
          updateDistancePreview();
        };

        bikeSelect.addEventListener('change', () => {
          const picked = bikes.find((b) => b.id === bikeSelect.value);
          if (!isEdit && !userEditedDates && picked?.ownership_type === 'rental' && picked.rental_info) {
            if (picked.rental_info.start_date) startDateEl.value = picked.rental_info.start_date;
            endDateEl.value = picked.rental_info.end_date || '';
          }
          userEditedStartOdo = false;
          userEditedEndOdo = false;
          endOdoEl.value = '';
          refreshTripOdoCandidates({ allowAutoStart: true, allowAutoEnd: true });
        });

        startDateEl.addEventListener('change', () => {
          userEditedDates = true;
          if (endDateEl.value && startDateEl.value && endDateEl.value < startDateEl.value) {
            endDateEl.value = startDateEl.value;
          }
          refreshTripOdoCandidates({ allowAutoStart: true, allowAutoEnd: false });
        });

        endDateEl.addEventListener('change', () => {
          userEditedDates = true;
          refreshTripOdoCandidates({ allowAutoStart: false, allowAutoEnd: true });
        });

        startOdoEl.addEventListener('input', () => {
          userEditedStartOdo = true;
          if (startHintEl) startHintEl.textContent = '';
          refreshTripOdoCandidates();
        });
        endOdoEl.addEventListener('input', () => {
          userEditedEndOdo = true;
          if (endHintEl) endHintEl.textContent = '';
          refreshTripOdoCandidates();
        });

        syncDistanceModePanels();
        refreshTripOdoCandidates({ allowAutoStart: !isEdit && distanceMode === 'odo', allowAutoEnd: !isEdit && distanceMode === 'odo' });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting || isCoverCompressing) return;
          errEl.hidden = true;
          const fd = new FormData(form);
          const startDate = String(fd.get('start_date') || '').trim();
          const endDate = String(fd.get('end_date') || '').trim();
          const routeUrl = String(fd.get('route_url') || '').trim();

          if (!String(fd.get('title') || '').trim()) {
            errEl.textContent = 'タイトルを入力してください。';
            errEl.hidden = false;
            return;
          }
          if (!startDate) {
            errEl.textContent = '開始日を入力してください。';
            errEl.hidden = false;
            return;
          }
          if (startDate && endDate && endDate < startDate) {
            errEl.textContent = '終了日は開始日以降の日付を指定してください。';
            errEl.hidden = false;
            return;
          }
          if (routeUrl && !/^https?:\/\//i.test(routeUrl)) {
            errEl.textContent = 'ルート URL は http:// または https:// で始まるURLを入力してください。';
            errEl.hidden = false;
            return;
          }

          let startOdo = null;
          let endOdo = null;
          const existingNonMetaSpots = (Array.isArray(trip?.spots) ? trip.spots : []).filter(
            (item) => item?.entry_type !== 'distance_meta' && item?.entry_type !== 'cover_meta'
          );
          let nextSpots = [...existingNonMetaSpots];

          let removedCoverPath = '';
          if (newCompressedCover) {
            nextSpots.push({
              id: 'trip-cover-meta',
              entry_type: 'cover_meta',
              photo_path: newCompressedCover.dataUrl || '__pending_trip_cover__',
              pos_x: Math.round(coverPosX),
              pos_y: Math.round(coverPosY),
              scale: Number(coverScale.toFixed(2)),
            });
            if (initialCoverPath) removedCoverPath = initialCoverPath;
          } else if (!removeCover && selectedExistingPath) {
            nextSpots.push({
              id: 'trip-cover-meta',
              entry_type: 'cover_meta',
              photo_path: selectedExistingPath,
              pos_x: Math.round(coverPosX),
              pos_y: Math.round(coverPosY),
              scale: Number(coverScale.toFixed(2)),
            });
            if (initialCoverPath && initialCoverPath !== selectedExistingPath) {
              removedCoverPath = initialCoverPath;
            }
          } else if (initialCoverPath) {
            removedCoverPath = initialCoverPath;
          }

          if (distanceMode === 'manual') {
            const manualRaw = String(fd.get('manual_distance') || '').trim();
            if (manualRaw !== '') {
              const manualVal = Number(manualRaw);
              if (!Number.isFinite(manualVal) || manualVal < 0) {
                errEl.textContent = '総走行距離は 0 以上の数値を入力してください。';
                errEl.hidden = false;
                return;
              }
              nextSpots.push({
                id: 'trip-distance-meta',
                entry_type: 'distance_meta',
                distance_km: manualVal,
              });
            }
          } else {
            const startOdoRaw = fd.get('start_odo');
            const endOdoRaw = fd.get('end_odo');
            startOdo = startOdoRaw !== '' && startOdoRaw != null ? Number(startOdoRaw) : null;
            endOdo = endOdoRaw !== '' && endOdoRaw != null ? Number(endOdoRaw) : null;

            if (startOdo != null && (!Number.isFinite(startOdo) || startOdo < 0)) {
              errEl.textContent = '出発時 ODO は 0 以上の数値を入力してください。';
              errEl.hidden = false;
              return;
            }
            if (
              endOdo != null &&
              (!Number.isFinite(endOdo) || endOdo < 0 || (startOdo != null && endOdo < startOdo))
            ) {
              errEl.textContent =
                startOdo != null
                  ? '帰宅時 ODO は出発時 ODO 以上の値を入力してください。'
                  : '帰宅時 ODO は 0 以上の数値を入力してください。';
              errEl.hidden = false;
              return;
            }
          }

          const payload = {
            bike_id: String(fd.get('bike_id') || ''),
            title: String(fd.get('title') || '').trim(),
            start_date: startDate,
            end_date: endDate || startDate,
            start_odo: startOdo,
            end_odo: endOdo,
            route_url: routeUrl,
            toll_cost: Number(trip?.toll_cost) || 0,
            parking_cost: Number(trip?.parking_cost) || 0,
            memo: String(fd.get('memo') || '').trim(),
            spots: nextSpots,
          };

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = newCompressedCover ? 'カバー写真アップロード＆保存中...' : '保存中...';
          try {
            await onSave(payload, {
              deferredCoverPhoto: newCompressedCover,
              removedCoverPath,
            });
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : '旅を記録する';
          }
        });

        const delBtn = root.querySelector('#trip-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            if (!confirm(`旅の記録「${trip.title}」とスポット写真を削除しますか？`)) return;
            delBtn.disabled = true;
            try {
              await onDelete(trip);
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * 旅の「ガソリン代」「高速・有料」「駐車場代」「レンタル料金」合計金額を直接入力・編集するモーダル
   */
  openTripCostTotalModal({
    trip,
    bike,
    expenseType = 'toll',
    currentTotal = 0,
    autoTotal = 0,
    itemCount = 0,
    isOverridden = false,
    onSave,
    onClearOverride,
  }) {
    const isFuel = expenseType === 'fuel';
    const isParking = expenseType === 'parking';
    const isRental = expenseType === 'rental';
    const curr = CURRENCIES[bike?.currency] || CURRENCIES.JPY;
    const icon = isFuel ? '⛽' : isRental ? '🔑' : isParking ? '🅿️' : '🛣️';
    const label = isFuel ? 'ガソリン代' : isRental ? 'レンタル料金' : isParking ? '駐車場代' : '高速・有料道路';
    const sampleVal = isFuel
      ? curr.sampleFuel
      : isRental
        ? curr.sampleMaint || curr.sampleFuel
        : isParking
          ? curr.sampleParking
          : curr.sampleToll;
    let isSubmitting = false;

    let hintBoxHtml = '';
    if (isRental) {
      hintBoxHtml =
        autoTotal > 0
          ? `
            <div class="auth-hint-box" style="margin:0;">
              車両のレンタル基本料金は <strong>${formatCurrency(Math.round(autoTotal), curr.code)}</strong> です。ここで金額を入力すると、この旅の集計だけ上書きできます。
            </div>
          `
          : `
            <div class="auth-hint-box" style="margin:0;">
              この旅にかかったレンタル料金を入力すると、総費用と1人あたり目安へ自動合算されます。
            </div>
          `;
    } else if (isFuel) {
      hintBoxHtml =
        itemCount > 0 || autoTotal > 0
          ? `
            <div class="auth-hint-box" style="margin:0;">
              給油ログの自動集計は <strong>${formatCurrency(Math.round(autoTotal), curr.code)}</strong>（${itemCount}回）です。ここで金額を入力すると、給油ログは残したままこの金額を優先して総走行コストに反映します。
            </div>
          `
          : `
            <div class="auth-hint-box" style="margin:0;">
              ODOや給油量を忘れてしまった場合でも、ガソリン代の金額だけでこの旅の総走行コストに反映できます。
            </div>
          `;
    } else if (itemCount > 0) {
      hintBoxHtml = `
        <div class="auth-hint-box" style="margin:0;">
          下の個別入力（${itemCount}件・計 <strong>${formatCurrency(Math.round(autoTotal), curr.code)}</strong>）は<strong>消さずに保留のまま残し</strong>、ここで入力した合計金額を優先して反映します。
        </div>
      `;
    }

    const inputInitialVal = isOverridden
      ? currentTotal
      : !isFuel && !isRental && itemCount === 0 && currentTotal > 0
        ? currentTotal
        : '';

    this._openShell({
      title: `${icon} ${label}の合計金額を${isFuel || isRental ? '入力' : '編集'}`,
      subtitle: isRental
        ? `${trip.title}（この旅のレンタル料金を総費用へ反映）`
        : isFuel
          ? `${trip.title}（ODO不要・金額だけで記録できます）`
          : `${trip.title}（下の個別記録を残したまま合計金額を優先設定）`,
      bodyHtml: `
        <form id="trip-cost-total-form" class="form-stack">
          ${hintBoxHtml}
          <div class="field">
            <label for="trip-total-amount">${escapeHtml(label)} 合計金額 (${curr.symbol})</label>
            <div class="input-prefix-wrap">
              <span class="input-prefix">${curr.symbol}</span>
              <input id="trip-total-amount" name="total_amount" type="number" inputmode="decimal" min="0" step="${curr.decimals > 0 ? '0.01' : '1'}"
                placeholder="例: ${sampleVal}"
                value="${inputInitialVal}" />
            </div>
            <span class="field-hint">
              ${
                isRental
                  ? '空欄で保存すると上書きを解除し、車両のレンタル基本料金に戻します'
                  : isFuel
                    ? '空欄で保存すると手入力を解除し、給油ログの自動集計に戻します'
                    : itemCount > 0
                      ? '空欄で保存すると手入力を解除し、下の個別入力の合算に戻します'
                      : `0 または空欄で保存すると ${escapeHtml(label)} 合計を 0 にリセットします`
              }
            </span>
          </div>

          <div class="form-error" id="trip-cost-total-error" hidden></div>

          <div class="form-actions">
            ${
              isOverridden && typeof onClearOverride === 'function'
                ? `<button type="button" class="btn btn-secondary" id="trip-cost-clear-override">${isRental ? '基本料金に戻す' : isFuel ? '自動集計に戻す' : '個別合算に戻す'}</button>`
                : ''
            }
            <button type="submit" class="btn btn-primary btn-grow" id="trip-cost-total-submit">合計金額を保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#trip-cost-total-form');
        const amountInput = root.querySelector('#trip-total-amount');
        const errEl = root.querySelector('#trip-cost-total-error');
        const submitBtn = root.querySelector('#trip-cost-total-submit');
        const clearBtn = root.querySelector('#trip-cost-clear-override');

        clearBtn?.addEventListener('click', async () => {
          if (isSubmitting) return;
          isSubmitting = true;
          clearBtn.disabled = true;
          submitBtn.disabled = true;
          try {
            await onClearOverride();
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '解除に失敗しました。';
            errEl.hidden = false;
            clearBtn.disabled = false;
            submitBtn.disabled = false;
          }
        });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          errEl.hidden = true;
          const raw = amountInput.value.trim();
          const val = raw === '' ? null : Number(raw);
          if (val !== null && (!Number.isFinite(val) || val < 0)) {
            errEl.textContent = '0 以上の金額を入力してください。';
            errEl.hidden = false;
            return;
          }

          isSubmitting = true;
          submitBtn.disabled = true;
          if (clearBtn) clearBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(val);
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            if (clearBtn) clearBtn.disabled = false;
            submitBtn.textContent = '合計金額を保存';
          }
        });
      },
    });
  }

  /**
   * 旅の期間外の日付で記録された既存給油ログを旅へ連携するモーダル
   */
  openTripFuelLinkModal({
    trip,
    bike,
    candidateFuelLogs = [],
    autoMatchedFuelIds = [],
    linkedFuelIds = [],
    onSave,
  }) {
    const autoSet = new Set(autoMatchedFuelIds || []);
    const selectedSet = new Set(linkedFuelIds || []);
    const outOfRangeLogs = (candidateFuelLogs || []).filter((log) => !autoSet.has(log.id));
    let filterDate = '';
    let isSubmitting = false;

    const parseDayUtc = (ymd) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
      if (!m) return null;
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    };

    this._openShell({
      title: '🔗 期間外の給油ログを連携',
      subtitle: `${trip.title}（${(trip.start_date || '').replace(/-/g, '/')}〜${(trip.end_date || trip.start_date || '').replace(/-/g, '/')}）`,
      bodyHtml: `
        <form id="trip-fuel-link-form" class="form-stack">
          <div class="field">
            <label for="trip-link-fuel-date">
              給油日で探す（期間外の日付もOK）
              <span class="field-hint">日付を入力すると一致する給油ログを最上部に表示</span>
            </label>
            <div class="trip-link-date-row">
              <input id="trip-link-fuel-date" type="date" value="" />
              <button type="button" class="btn btn-secondary btn-sm" id="trip-link-date-clear">全期間表示</button>
            </div>
          </div>

          <div id="trip-link-fuel-status" class="trip-link-fuel-status" hidden></div>

          <div id="trip-link-fuel-list" class="trip-link-fuel-list"></div>

          <div class="form-error" id="trip-link-fuel-error" hidden></div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-grow" id="trip-link-fuel-submit">連携を保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#trip-fuel-link-form');
        const dateInput = root.querySelector('#trip-link-fuel-date');
        const clearDateBtn = root.querySelector('#trip-link-date-clear');
        const statusEl = root.querySelector('#trip-link-fuel-status');
        const listEl = root.querySelector('#trip-link-fuel-list');
        const errEl = root.querySelector('#trip-link-fuel-error');
        const submitBtn = root.querySelector('#trip-link-fuel-submit');

        const renderList = () => {
          if (outOfRangeLogs.length === 0) {
            statusEl.hidden = true;
            listEl.innerHTML = `
              <div class="fuel-month-empty-card">
                この車両の期間外に記録済みの給油ログはまだありません。<br />
                旅ページの「＋ 給油追加」から新しく記録することもできます。
              </div>
            `;
            return;
          }

          const targetUtc = parseDayUtc(filterDate);
          const tripEndUtc = parseDayUtc(trip.end_date || trip.start_date);
          const sorted = [...outOfRangeLogs].sort((a, b) => {
            const aDay = toDateInputValue(a.recorded_at);
            const bDay = toDateInputValue(b.recorded_at);
            if (targetUtc != null) {
              const aExact = aDay === filterDate ? 0 : 1;
              const bExact = bDay === filterDate ? 0 : 1;
              if (aExact !== bExact) return aExact - bExact;
              const aDiff = Math.abs((parseDayUtc(aDay) ?? 0) - targetUtc);
              const bDiff = Math.abs((parseDayUtc(bDay) ?? 0) - targetUtc);
              if (aDiff !== bDiff) return aDiff - bDiff;
            } else {
              const aSel = selectedSet.has(a.id) ? 0 : 1;
              const bSel = selectedSet.has(b.id) ? 0 : 1;
              if (aSel !== bSel) return aSel - bSel;
              if (tripEndUtc != null) {
                const aDiff = Math.abs((parseDayUtc(aDay) ?? 0) - tripEndUtc);
                const bDiff = Math.abs((parseDayUtc(bDay) ?? 0) - tripEndUtc);
                if (aDiff !== bDiff) return aDiff - bDiff;
              }
            }
            return bDay.localeCompare(aDay);
          });

          if (filterDate) {
            const matchCount = sorted.filter((l) => toDateInputValue(l.recorded_at) === filterDate).length;
            statusEl.hidden = false;
            statusEl.className = `trip-link-fuel-status ${matchCount > 0 ? 'is-found' : 'is-empty'}`;
            statusEl.textContent =
              matchCount > 0
                ? `✓ ${filterDate.replace(/-/g, '/')} の給油ログが ${matchCount} 件見つかりました（チェックして連携）`
                : `${filterDate.replace(/-/g, '/')} の既存給油ログはありません（近い日付の記録を下に表示しています）`;
          } else {
            statusEl.hidden = false;
            statusEl.className = 'trip-link-fuel-status';
            statusEl.textContent = `期間外の既存給油ログ（${sorted.length}件・旅に近い順）— チェックで連携（現在 ${selectedSet.size}件選択中）`;
          }

          listEl.innerHTML = sorted
            .map((log) => {
              const dayKey = toDateInputValue(log.recorded_at);
              const isExact = Boolean(filterDate && dayKey === filterDate);
              const checked = selectedSet.has(log.id);
              return `
                <label class="trip-link-fuel-item ${checked ? 'is-checked' : ''} ${isExact ? 'is-exact-match' : ''}">
                  <input type="checkbox" data-link-fuel-cb="${escapeHtml(log.id)}" ${checked ? 'checked' : ''} />
                  <div class="trip-link-fuel-body">
                    <div class="trip-link-fuel-top">
                      <span class="log-date">${escapeHtml(dayKey.replace(/-/g, '/'))}</span>
                      ${isExact ? '<span class="log-tag is-full">日付一致</span>' : ''}
                      ${log.calcStatus === 'calculated' ? `<span class="log-tag is-baseline">${formatNumber(log.kmPerLiter, 1)} km/L</span>` : ''}
                      <strong class="trip-link-fuel-amount">${formatCurrency(log.amount, bike.currency)}</strong>
                    </div>
                    <div class="trip-link-fuel-sub">
                      <span>ODO ${formatNumber(log.odometer, 1)} km</span>
                      <span>${formatNumber(log.liters, 2)} L</span>
                      ${log.memo ? `<span>・${escapeHtml(log.memo)}</span>` : ''}
                    </div>
                  </div>
                </label>
              `;
            })
            .join('');

          listEl.querySelectorAll('[data-link-fuel-cb]').forEach((cb) => {
            cb.addEventListener('change', () => {
              const id = cb.getAttribute('data-link-fuel-cb');
              if (cb.checked) selectedSet.add(id);
              else selectedSet.delete(id);
              renderList();
            });
          });
        };

        dateInput.addEventListener('change', () => {
          filterDate = dateInput.value.trim();
          renderList();
        });
        clearDateBtn.addEventListener('click', () => {
          filterDate = '';
          dateInput.value = '';
          renderList();
        });

        renderList();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          errEl.hidden = true;
          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(Array.from(selectedSet));
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = '連携を保存';
          }
        });
      },
    });
  }

  /**
   * 旅の諸経費（7カテゴリ・異通貨・割り勘対応）登録・編集モーダル
   */
  openTripExpenseModal({
    trip,
    bike,
    expense = null,
    defaultType = 'toll',
    splitMembers = [],
    onSave,
    onDelete,
  }) {
    const isEdit = Boolean(expense);
    const baseCurrency = normalizeCurrencyCode(bike?.currency || 'JPY');
    let selectedCurrency = normalizeCurrencyCode(expense?.currency || baseCurrency);
    let selectedType = normalizeTripExpenseType(expense?.expense_type || defaultType);
    const todayStr = toDateInputValue(new Date());
    const defaultDate =
      expense?.date ||
      (todayStr >= (trip?.start_date || '') && todayStr <= (trip?.end_date || todayStr)
        ? todayStr
        : trip?.end_date || trip?.start_date || todayStr);
    const members = Array.isArray(splitMembers) ? splitMembers : [];
    const hasSplitMembers = members.length >= 2;
    const defaultPayerId =
      hasSplitMembers && members.some((m) => m.id === expense?.paid_by)
        ? expense.paid_by
        : members[0]?.id || 'me';
    const initialTargets =
      hasSplitMembers && Array.isArray(expense?.split_between) && expense.split_between.length > 0
        ? new Set(expense.split_between.filter((id) => members.some((m) => m.id === id)))
        : new Set(members.map((m) => m.id));
    if (hasSplitMembers && initialTargets.size === 0) {
      members.forEach((m) => initialTargets.add(m.id));
    }

    let isSubmitting = false;
    const curr = CURRENCIES[selectedCurrency] || CURRENCIES.JPY;

    const categoryChipsHtml = TRIP_EXPENSE_CATEGORIES.map(
      (cat) => `
        <button type="button" class="trip-cat-chip ${selectedType === cat.id ? 'is-active' : ''}" data-modal-exp-cat="${cat.id}">
          <span>${cat.icon}</span>
          <span>${escapeHtml(cat.label)}</span>
        </button>
      `
    ).join('');

    const currencyOptionsHtml = CURRENCY_ORDER.map((code) => {
      const c = CURRENCIES[code];
      return `<option value="${code}" ${code === selectedCurrency ? 'selected' : ''}>${c.flag} ${code} (${c.symbol})</option>`;
    }).join('');

    const splitFieldsHtml = hasSplitMembers
      ? `
        <div class="trip-exp-split-box">
          <div class="field">
            <label for="trip-exp-payer">支払った人</label>
            <select id="trip-exp-payer" name="paid_by">
              ${members
                .map(
                  (m) =>
                    `<option value="${escapeHtml(m.id)}" ${m.id === defaultPayerId ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label>割り勘対象</label>
            <div class="trip-split-target-chips" id="trip-exp-targets">
              ${members
                .map(
                  (m) => `
                    <label class="trip-split-target-chip ${initialTargets.has(m.id) ? 'is-checked' : ''}">
                      <input type="checkbox" name="split_between" value="${escapeHtml(m.id)}" ${initialTargets.has(m.id) ? 'checked' : ''} />
                      <span>${escapeHtml(m.name)}</span>
                    </label>
                  `
                )
                .join('')}
            </div>
          </div>
        </div>
      `
      : '';

    this._openShell({
      title: isEdit ? '旅の費用を編集' : '旅の費用を記録',
      subtitle: `${trip.title}（旅の総コストに即時反映されます）`,
      bodyHtml: `
        <form id="trip-expense-form" class="form-stack">
          <div class="field">
            <label>カテゴリ <span class="req">*</span></label>
            <div class="trip-cat-chip-strip" id="trip-exp-cat-strip" role="radiogroup" aria-label="費用カテゴリ">
              ${categoryChipsHtml}
            </div>
          </div>

          <div class="field-row">
            <div class="field">
              <label for="trip-exp-date">日付</label>
              <input id="trip-exp-date" name="date" type="date" value="${escapeHtml(defaultDate)}" />
            </div>
            <div class="field">
              <label for="trip-exp-currency">通貨</label>
              <select id="trip-exp-currency" name="currency">
                ${currencyOptionsHtml}
              </select>
            </div>
          </div>

          <div class="field">
            <label for="trip-exp-amount">金額 (<span id="trip-exp-curr-sym">${curr.symbol}</span>) <span class="req">*</span></label>
            <div class="input-prefix-wrap">
              <span class="input-prefix" id="trip-exp-prefix">${curr.symbol}</span>
              <input id="trip-exp-amount" name="amount" type="number" inputmode="decimal" required min="0" step="${curr.decimals > 0 ? '0.01' : '1'}"
                placeholder="金額を入力"
                value="${expense?.amount ?? ''}" />
            </div>
          </div>

          <div class="field">
            <label for="trip-exp-label">内容・メモ</label>
            <input id="trip-exp-label" name="label" type="text" maxlength="60"
              placeholder="例: 東名高速 / ホテル / ご当地ランチ"
              value="${escapeHtml(expense?.label || '')}" />
            <div class="quick-chip-row is-compact" id="trip-exp-presets"></div>
          </div>

          ${splitFieldsHtml}

          <div class="form-error" id="trip-exp-error" hidden></div>

          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn-danger-ghost" id="trip-exp-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="trip-exp-submit-btn">
              ${isEdit ? '変更を保存' : '費用を記録する'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#trip-expense-form');
        const labelInput = root.querySelector('#trip-exp-label');
        const amountInput = root.querySelector('#trip-exp-amount');
        const currencySelect = root.querySelector('#trip-exp-currency');
        const currSymEl = root.querySelector('#trip-exp-curr-sym');
        const prefixEl = root.querySelector('#trip-exp-prefix');
        const presetsBox = root.querySelector('#trip-exp-presets');
        const catStrip = root.querySelector('#trip-exp-cat-strip');
        const errEl = root.querySelector('#trip-exp-error');
        const submitBtn = root.querySelector('#trip-exp-submit-btn');

        const renderPresets = () => {
          const catMeta = TRIP_EXPENSE_CATEGORY_MAP[selectedType] || TRIP_EXPENSE_CATEGORIES[0];
          labelInput.placeholder = `例: ${catMeta.presets.slice(0, 2).join(' / ')}`;
          presetsBox.innerHTML = catMeta.presets
            .map(
              (txt) =>
                `<button type="button" class="quick-chip ${labelInput.value.trim() === txt ? 'is-active' : ''}" data-exp-preset="${escapeHtml(txt)}">${escapeHtml(txt)}</button>`
            )
            .join('');
          presetsBox.querySelectorAll('[data-exp-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
              labelInput.value = btn.getAttribute('data-exp-preset');
              renderPresets();
            });
          });
        };

        catStrip?.querySelectorAll('[data-modal-exp-cat]').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedType = normalizeTripExpenseType(btn.getAttribute('data-modal-exp-cat'));
            catStrip.querySelectorAll('[data-modal-exp-cat]').forEach((b) => {
              b.classList.toggle('is-active', b.getAttribute('data-modal-exp-cat') === selectedType);
            });
            renderPresets();
          });
        });

        currencySelect?.addEventListener('change', () => {
          selectedCurrency = normalizeCurrencyCode(currencySelect.value);
          const nextCurr = CURRENCIES[selectedCurrency] || CURRENCIES.JPY;
          if (currSymEl) currSymEl.textContent = nextCurr.symbol;
          if (prefixEl) prefixEl.textContent = nextCurr.symbol;
          amountInput.step = nextCurr.decimals > 0 ? '0.01' : '1';
        });

        root.querySelectorAll('#trip-exp-targets input[type="checkbox"]').forEach((cb) => {
          cb.addEventListener('change', () => {
            cb.closest('.trip-split-target-chip')?.classList.toggle('is-checked', cb.checked);
          });
        });

        labelInput.addEventListener('input', renderPresets);
        renderPresets();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          errEl.hidden = true;
          const fd = new FormData(form);
          const amount = Number(amountInput.value);
          if (!Number.isFinite(amount) || amount < 0) {
            errEl.textContent = '0 以上の金額を入力してください。';
            errEl.hidden = false;
            return;
          }
          const catMeta = TRIP_EXPENSE_CATEGORY_MAP[selectedType] || TRIP_EXPENSE_CATEGORIES[0];
          const splitBetween = hasSplitMembers
            ? fd
                .getAll('split_between')
                .map((v) => String(v || '').trim())
                .filter(Boolean)
            : [];
          if (hasSplitMembers && splitBetween.length === 0) {
            errEl.textContent = '割り勘対象のメンバーを1人以上選択してください。';
            errEl.hidden = false;
            return;
          }
          const item = {
            id: expense?.id || '',
            entry_type: 'expense',
            expense_type: selectedType,
            date: String(fd.get('date') || '').trim(),
            label: String(fd.get('label') || '').trim() || catMeta.fullLabel,
            amount,
            currency: selectedCurrency !== baseCurrency ? selectedCurrency : '',
            ...(hasSplitMembers
              ? {
                  paid_by: String(fd.get('paid_by') || defaultPayerId).trim(),
                  split_between: splitBetween,
                }
              : {}),
          };

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave(item);
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : '費用を記録する';
          }
        });

        const delBtn = root.querySelector('#trip-exp-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            if (!confirm(`「${expense.label || 'この費用'}」を削除しますか？`)) return;
            delBtn.disabled = true;
            try {
              await onDelete(expense);
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * 旅のタイムライン（写真・立ち寄りスポット）投稿・編集モーダル
   * - スポット名・メモは完全任意（写真だけの投稿にも対応）
   * - 複数写真を選んでも1つの投稿枠にまとめて保存・表示（編集時の追加・個別削除にも対応）
   */
  openTripSpotModal({
    trip,
    spot = null,
    existingPhotos = [],
    existingTripPhotos = [],
    existingPhotoUrl = '',
    onNotify = null,
    onSave,
    onDelete,
  }) {
    const isEdit = Boolean(spot);
    const MAX_PHOTOS = 12;
    let keptPhotos =
      Array.isArray(existingPhotos) && existingPhotos.length > 0
        ? existingPhotos
            .filter((p) => p && String(p.path || '').trim())
            .map((p) => ({
              path: String(p.path).trim(),
              url: String(p.url || '').trim(),
            }))
        : spot?.photo_path
          ? [
              {
                path: String(spot.photo_path).trim(),
                url:
                  existingPhotoUrl ||
                  (String(spot.photo_path).startsWith('data:') ? String(spot.photo_path) : ''),
              },
            ]
          : [];
    const removedPhotoPaths = [];
    let newCompressedPhotos = [];
    let isCompressing = false;
    let isSubmitting = false;

    this._openShell({
      title: isEdit ? 'タイムライン投稿を編集' : '写真・スポットを投稿',
      subtitle: isEdit
        ? `${trip.title}（写真の追加・個別削除もできます）`
        : `${trip.title}（複数枚選んでも1つの投稿にまとまります）`,
      bodyHtml: `
        <form id="trip-spot-form" class="form-stack">
          <div class="field">
            <label>写真（複数枚まとめて1つの投稿に追加OK）</label>
            <div id="spot-photo-preview"></div>
            <div class="photo-picker-row">
              <label class="photo-picker-btn" for="spot-photo-library">
                <span>写真を選択（複数可）</span>
                <input id="spot-photo-library" type="file" accept="image/*" multiple hidden />
              </label>
              <label class="photo-picker-btn" for="spot-photo-camera">
                <span>カメラで撮影</span>
                <input id="spot-photo-camera" type="file" accept="image/*" capture="environment" hidden />
              </label>
            </div>
            <div class="compression-status" id="spot-compress-status" hidden></div>
          </div>

          <div class="field">
            <label for="spot-place-name">場所名・スポット名（任意）</label>
            <input id="spot-place-name" name="place_name" type="text" maxlength="80"
              placeholder="例: 大観山スカイラウンジ（空欄でも投稿できます）"
              value="${escapeHtml(spot?.place_name || '')}" />
          </div>

          <div class="field">
            <label for="spot-memo">メモ・コメント（任意）</label>
            <textarea id="spot-memo" name="memo" rows="3" maxlength="300"
              placeholder="景色・グルメ・思い出など（空欄でもOK）">${escapeHtml(spot?.memo || '')}</textarea>
          </div>

          <div class="form-error" id="spot-form-error" hidden></div>

          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn-danger-ghost" id="spot-delete-btn">削除</button>` : ''}
            <button type="submit" class="btn btn-primary btn-grow" id="spot-submit-btn">
              ${isEdit ? '変更を保存' : 'タイムラインに投稿'}
            </button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#trip-spot-form');
        const previewSlot = root.querySelector('#spot-photo-preview');
        const libraryInput = root.querySelector('#spot-photo-library');
        const cameraInput = root.querySelector('#spot-photo-camera');
        const statusEl = root.querySelector('#spot-compress-status');
        const errEl = root.querySelector('#spot-form-error');
        const submitBtn = root.querySelector('#spot-submit-btn');

        const renderPreview = () => {
          const totalCount = keptPhotos.length + newCompressedPhotos.length;
          if (totalCount === 0) {
            previewSlot.innerHTML = '';
            return;
          }

          if (totalCount === 1) {
            if (keptPhotos.length === 1) {
              const k = keptPhotos[0];
              previewSlot.innerHTML = `
                <div class="spot-photo-preview-card">
                  ${k.url ? `<img src="${escapeHtml(k.url)}" alt="写真プレビュー" />` : '<div class="cover-preview-empty">読み込み中...</div>'}
                  <div class="photo-preview-meta">
                    <span class="photo-badge">保存済み写真</span>
                  </div>
                  <button type="button" class="photo-remove-btn" data-remove-kept-photo="0" aria-label="写真を外す">✕</button>
                </div>
              `;
            } else {
              const p = newCompressedPhotos[0];
              previewSlot.innerHTML = `
                <div class="spot-photo-preview-card">
                  <img src="${escapeHtml(p.dataUrl)}" alt="写真プレビュー" />
                  <div class="photo-preview-meta">
                    <span class="photo-badge is-compressed">${p.width}×${p.height}</span>
                    <span class="photo-size-info">${formatBytes(p.originalSize)} → <strong>${formatBytes(p.compressedSize)}</strong></span>
                  </div>
                  <button type="button" class="photo-remove-btn" data-remove-new-photo="0" aria-label="写真を外す">✕</button>
                </div>
              `;
            }
          } else {
            const keptTiles = keptPhotos
              .map(
                (k, idx) => `
              <div class="spot-multi-preview-item">
                ${k.url ? `<img src="${escapeHtml(k.url)}" alt="保存済み写真 ${idx + 1}" />` : '<div class="cover-preview-empty">...</div>'}
                <button type="button" class="photo-remove-btn is-mini" data-remove-kept-photo="${idx}" aria-label="この写真を外す">✕</button>
              </div>
            `
              )
              .join('');
            const newTiles = newCompressedPhotos
              .map(
                (p, idx) => `
              <div class="spot-multi-preview-item">
                <img src="${escapeHtml(p.dataUrl)}" alt="追加写真 ${idx + 1}" />
                <button type="button" class="photo-remove-btn is-mini" data-remove-new-photo="${idx}" aria-label="この写真を外す">✕</button>
              </div>
            `
              )
              .join('');
            previewSlot.innerHTML = `
              <div class="spot-multi-preview-grid">
                ${keptTiles}${newTiles}
              </div>
              <div class="spot-multi-preview-hint">${totalCount}枚の写真を1つの投稿枠にまとめて表示します</div>
            `;
          }

          previewSlot.querySelectorAll('[data-remove-kept-photo]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.getAttribute('data-remove-kept-photo'));
              if (Number.isInteger(idx) && idx >= 0 && idx < keptPhotos.length) {
                const [removed] = keptPhotos.splice(idx, 1);
                if (removed?.path) removedPhotoPaths.push(removed.path);
                renderPreview();
              }
            });
          });

          previewSlot.querySelectorAll('[data-remove-new-photo]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.getAttribute('data-remove-new-photo'));
              if (Number.isInteger(idx) && idx >= 0 && idx < newCompressedPhotos.length) {
                newCompressedPhotos.splice(idx, 1);
                if (newCompressedPhotos.length === 0) statusEl.hidden = true;
                renderPreview();
              }
            });
          });
        };

        const handleSelect = async (fileList) => {
          const files = Array.from(fileList || []).filter((f) => f && f.type.startsWith('image/'));
          if (files.length === 0) return;

          const remainingSlots = Math.max(0, MAX_PHOTOS - keptPhotos.length - newCompressedPhotos.length);
          if (remainingSlots === 0) {
            errEl.textContent = `1つの投稿に添付できる写真は最大 ${MAX_PHOTOS} 枚までです。`;
            errEl.hidden = false;
            libraryInput.value = '';
            cameraInput.value = '';
            return;
          }

          const targetFiles = files.slice(0, remainingSlots);
          isCompressing = true;
          submitBtn.disabled = true;
          errEl.hidden = true;
          statusEl.hidden = false;
          statusEl.className = 'compression-status is-working';
          statusEl.textContent = '写真の重複をチェックしています...';

          try {
            const tripScopeKey = `trip:${trip?.id || 'trip'}`;
            const scopeExisting = [
              ...(Array.isArray(existingTripPhotos) ? existingTripPhotos : []),
              ...keptPhotos,
            ];
            const inFormHashes = newCompressedPhotos.map((p) => p.dedupeHash).filter(Boolean);
            const dedupe = await filterDuplicatePhotoFiles(targetFiles, {
              scopeKey: tripScopeKey,
              existingPhotos: scopeExisting,
              inFormHashes,
            });
            if (dedupe.notificationMessage && typeof onNotify === 'function') {
              onNotify(dedupe.notificationMessage, 'warn');
            }
            if (dedupe.accepted.length === 0) {
              statusEl.className = 'compression-status is-done';
              statusEl.textContent = dedupe.notificationMessage || '同じ写真がすでに追加されています';
              return;
            }

            const compressedList = [];
            for (let i = 0; i < dedupe.accepted.length; i += 1) {
              const item = dedupe.accepted[i];
              statusEl.textContent =
                dedupe.accepted.length > 1
                  ? `写真を圧縮しています... (${i + 1}/${dedupe.accepted.length}枚)`
                  : '写真を圧縮しています...';
              const exifMeta = await extractPhotoExifFromFile(item.file).catch(() => ({
                date: '',
                takenAt: '',
                gps: null,
              }));
              const compressed = await compressImageFile(item.file, {
                maxDimension: APP_CONFIG.IMAGE_MAX_DIMENSION,
                quality: APP_CONFIG.IMAGE_JPEG_QUALITY,
                generateThumbnail: true,
                thumbMaxDimension: APP_CONFIG.IMAGE_THUMB_MAX_DIMENSION,
                thumbQuality: APP_CONFIG.IMAGE_THUMB_JPEG_QUALITY,
              });
              const dedupeHash = { sha256: item.sha256, dhash: item.dhash, fileSize: item.fileSize };
              compressedList.push({
                ...compressed,
                dedupeHash,
                exifGps: exifMeta?.gps || null,
                takenAt: exifMeta?.takenAt || '',
                exifDate: exifMeta?.date || '',
              });
              await rememberPhotoFingerprint({
                scopeKey: tripScopeKey,
                sha256: item.sha256,
                dhash: item.dhash,
                fileSize: item.fileSize,
              });
            }

            newCompressedPhotos = [...newCompressedPhotos, ...compressedList].slice(
              0,
              Math.max(0, MAX_PHOTOS - keptPhotos.length)
            );

            const gpsDetectedCount = newCompressedPhotos.filter((p) => Boolean(p.exifGps)).length;
            const gpsHint =
              gpsDetectedCount > 0 ? ` ・ 📍位置情報 ${gpsDetectedCount}枚検出` : '';
            const skipHint = dedupe.notificationMessage ? `（※${dedupe.notificationMessage}）` : '';
            const totalOrig = newCompressedPhotos.reduce((s, p) => s + (p.originalSize || 0), 0);
            const totalComp = newCompressedPhotos.reduce((s, p) => s + (p.compressedSize || 0), 0);
            const pct = totalOrig > 0 ? Math.max(0, Math.round((1 - totalComp / totalOrig) * 100)) : 0;
            statusEl.className = 'compression-status is-done';
            statusEl.innerHTML =
              newCompressedPhotos.length > 1
                ? `<strong>${newCompressedPhotos.length}枚の圧縮完了:</strong> ${formatBytes(totalOrig)} → <strong>${formatBytes(totalComp)}</strong> (-${pct}%)${gpsHint}${escapeHtml(skipHint)}`
                : `<strong>圧縮完了（JPEG ${Math.round(APP_CONFIG.IMAGE_JPEG_QUALITY * 100)}%）:</strong> ${newCompressedPhotos[0].originalWidth}×${newCompressedPhotos[0].originalHeight} (${formatBytes(newCompressedPhotos[0].originalSize)}) → ${newCompressedPhotos[0].width}×${newCompressedPhotos[0].height} (${formatBytes(newCompressedPhotos[0].compressedSize)}, -${newCompressedPhotos[0].reductionPercent}%)${gpsHint}${escapeHtml(skipHint)}`;
          } catch (err) {
            statusEl.hidden = true;
            errEl.textContent = err.message || '写真の圧縮に失敗しました。';
            errEl.hidden = false;
          } finally {
            isCompressing = false;
            submitBtn.disabled = false;
            libraryInput.value = '';
            cameraInput.value = '';
            renderPreview();
          }
        };

        libraryInput.addEventListener('change', (e) => handleSelect(e.target.files));
        cameraInput.addEventListener('change', (e) => handleSelect(e.target.files));
        renderPreview();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isCompressing || isSubmitting) return;
          errEl.hidden = true;
          const fd = new FormData(form);
          const place_name = String(fd.get('place_name') || '').trim();
          const memo = String(fd.get('memo') || '').trim();
          const hasAnyPhoto = keptPhotos.length > 0 || newCompressedPhotos.length > 0;

          if (!place_name && !memo && !hasAnyPhoto) {
            errEl.textContent = '写真・スポット名・メモのいずれかを1つ以上入力してください。';
            errEl.hidden = false;
            return;
          }

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent =
            newCompressedPhotos.length > 1
              ? `${newCompressedPhotos.length}枚をアップロード＆投稿中...`
              : newCompressedPhotos.length === 1
                ? '写真アップロード＆保存中...'
                : '保存中...';
          try {
            await onSave(
              { id: spot?.id || '', place_name, memo },
              {
                newCompressedPhotos,
                keptPhotoPaths: keptPhotos.map((p) => p.path),
                removedPhotoPaths: [...removedPhotoPaths],
              }
            );
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = isEdit ? '変更を保存' : 'タイムラインに投稿';
          }
        });

        const delBtn = root.querySelector('#spot-delete-btn');
        if (delBtn && onDelete) {
          delBtn.addEventListener('click', async () => {
            const label = spot.place_name ? `スポット「${spot.place_name}」` : 'この写真・投稿';
            if (!confirm(`${label}を削除しますか？`)) return;
            delBtn.disabled = true;
            try {
              await onDelete(spot);
              this.close();
            } catch (err) {
              errEl.textContent = err.message || '削除に失敗しました。';
              errEl.hidden = false;
              delBtn.disabled = false;
            }
          });
        }
      },
    });
  }

  /**
   * 車両並び替えモーダル（所有車両 / レンタル・代車 共通）
   * - 上部セグメントで「バイク先頭 / 車先頭」を切り替え
   * - 各行の3本線ドラッグハンドル（≡）でグループ内の表示順をドラッグ＆ドロップで並び替え
   */
  openVehicleSortModal({
    ownershipType = 'owned',
    initialGroupOrder = 'bike_first',
    motos = [],
    cars = [],
    onSave,
  }) {
    const isRental = ownershipType === 'rental';
    const isWishlist = ownershipType === 'wishlist';
    const scopeLabel = isRental
      ? 'レンタル / 代車'
      : isWishlist
        ? '気になっている車両'
        : '所有車両';
    let selectedGroupOrder = initialGroupOrder === 'car_first' ? 'car_first' : 'bike_first';
    let isSubmitting = false;

    const getDotBg = (theme) => {
      const start = theme?.swatch || theme?.accent || '#f97316';
      const end = theme?.swatchEnd || (theme?.isLightHero ? '#cbd5e1' : theme?.heroStart || '#0f172a');
      return `linear-gradient(135deg, ${start} 0%, ${end} 100%)`;
    };

    const buildGroupItemsHtml = (list, groupKey) => {
      if (!list.length) {
        const prefix = isRental ? 'レンタル / 代車の' : isWishlist ? '気になっている' : '';
        return `<div class="sort-group-empty">${prefix}${groupKey === 'car' ? '車' : 'バイク'}はまだ登録されていません</div>`;
      }
      const canDrag = list.length > 1;
      return `
        <div class="sort-vehicle-list" data-sort-list="${groupKey}">
          ${list
            .map((b, idx) => {
              const theme = getThemeColorMeta(b);
              const subParts = [];
              if ((b.manufacturer || '').trim()) subParts.push(b.manufacturer.trim());
              if (b.displacement_cc) subParts.push(`${formatNumber(b.displacement_cc)}cc`);
              return `
                <div class="sort-vehicle-item" data-bike-id="${escapeHtml(b.id)}">
                  <span class="sort-rank-badge" data-sort-rank>${idx + 1}</span>
                  <span class="bike-pill-dot" style="background:${getDotBg(theme)}"></span>
                  <div class="sort-vehicle-info">
                    <span class="sort-vehicle-name">${escapeHtml(b.name)}</span>
                    ${subParts.length > 0 ? `<span class="sort-vehicle-sub">${escapeHtml(subParts.join(' • '))}</span>` : ''}
                  </div>
                  <div class="sort-drag-handle ${canDrag ? '' : 'is-disabled'}"
                    data-sort-handle
                    data-no-sheet-drag
                    role="button"
                    tabindex="${canDrag ? '0' : '-1'}"
                    aria-label="${escapeHtml(b.name)}を上下にドラッグして並び替え">
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <path d="M3.5 5.5H16.5M3.5 10H16.5M3.5 14.5H16.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                    </svg>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    };

    const bikeGroupHtml = `
      <section class="sort-group-section" id="sort-group-bike" data-group-key="bike">
        <div class="sort-group-header">
          <span class="sort-group-title">🏍️ バイク（${motos.length}台）</span>
          ${motos.length > 1 ? '<span class="sort-group-hint">≡ を上下にドラッグ</span>' : ''}
        </div>
        ${buildGroupItemsHtml(motos, 'bike')}
      </section>
    `;

    const carGroupHtml = `
      <section class="sort-group-section" id="sort-group-car" data-group-key="car">
        <div class="sort-group-header">
          <span class="sort-group-title">🚗 車（${cars.length}台）</span>
          ${cars.length > 1 ? '<span class="sort-group-hint">≡ を上下にドラッグ</span>' : ''}
        </div>
        ${buildGroupItemsHtml(cars, 'car')}
      </section>
    `;

    this._openShell({
      title: `⇅ ${scopeLabel}の並び替え`,
      subtitle: 'グループ順の切り替えと、右端の ≡ ハンドルをドラッグして順番を変更できます',
      bodyHtml: `
        <form id="vehicle-sort-form" class="form-stack">
          <div class="field">
            <label>グループの表示順（${escapeHtml(scopeLabel)}）</label>
            <div class="segment-group" role="radiogroup" aria-label="グループ表示順">
              <label class="segment-option">
                <input type="radio" name="group_order" value="bike_first" ${selectedGroupOrder === 'bike_first' ? 'checked' : ''} />
                <span>🏍️ バイク先頭</span>
              </label>
              <label class="segment-option">
                <input type="radio" name="group_order" value="car_first" ${selectedGroupOrder === 'car_first' ? 'checked' : ''} />
                <span>🚗 車先頭</span>
              </label>
            </div>
          </div>

          <div class="sort-groups-container" id="sort-groups-container">
            ${selectedGroupOrder === 'car_first' ? `${carGroupHtml}${bikeGroupHtml}` : `${bikeGroupHtml}${carGroupHtml}`}
          </div>

          <div class="form-error" id="vehicle-sort-error" hidden></div>

          <div class="form-actions">
            <button type="button" class="btn btn-secondary" data-modal-close>キャンセル</button>
            <button type="submit" class="btn btn-primary btn-grow" id="vehicle-sort-submit">この並び順を保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#vehicle-sort-form');
        const container = root.querySelector('#sort-groups-container');
        const bikeSection = root.querySelector('#sort-group-bike');
        const carSection = root.querySelector('#sort-group-car');
        const bodyEl = root.querySelector('.modal-body');
        const errEl = root.querySelector('#vehicle-sort-error');
        const submitBtn = root.querySelector('#vehicle-sort-submit');

        root.querySelectorAll('#vehicle-sort-form [data-modal-close]').forEach((btn) => {
          btn.addEventListener('click', () => this.close());
        });

        const syncGroupOrderDom = () => {
          if (!container || !bikeSection || !carSection) return;
          if (selectedGroupOrder === 'car_first') {
            container.appendChild(carSection);
            container.appendChild(bikeSection);
          } else {
            container.appendChild(bikeSection);
            container.appendChild(carSection);
          }
        };

        form.querySelectorAll('input[name="group_order"]').forEach((radio) => {
          radio.addEventListener('change', () => {
            selectedGroupOrder = radio.value === 'car_first' ? 'car_first' : 'bike_first';
            syncGroupOrderDom();
          });
        });

        // グループ内の順序番号（1, 2, 3...）をリアルタイム更新
        const renumberList = (listEl, draggingRow = null, placeholder = null) => {
          if (!listEl) return;
          let num = 1;
          for (const child of Array.from(listEl.children)) {
            if (child === placeholder) {
              if (draggingRow) {
                const badge = draggingRow.querySelector('[data-sort-rank]');
                if (badge) badge.textContent = String(num);
              }
              num += 1;
            } else if (child.classList.contains('sort-vehicle-item') && child !== draggingRow) {
              const badge = child.querySelector('[data-sort-rank]');
              if (badge) badge.textContent = String(num);
              num += 1;
            }
          }
        };

        // 3本線ドラッグハンドルによるタッチ＆マウス対応ドラッグ＆ドロップ
        // （listEl 内の相対 offsetTop 基準で 1:1 追従し、背面行は 150ms FLIP アニメーションで入替）
        let activeDragCleanup = null;

        const attachDragToList = (listEl) => {
          const items = Array.from(listEl.querySelectorAll('.sort-vehicle-item'));
          if (items.length <= 1) return;

          const startDrag = (row, clientY, pointerType) => {
            activeDragCleanup?.(true);

            const originOffsetTop = row.offsetTop;
            const rowHeight = row.getBoundingClientRect().height;
            const startY = clientY;
            let lastDy = 0;
            let settleTimer = null;

            const placeholder = document.createElement('div');
            placeholder.className = 'sort-placeholder';
            placeholder.style.height = `${rowHeight}px`;
            listEl.insertBefore(placeholder, row.nextSibling);

            row.classList.add('is-dragging');
            row.classList.remove('is-settling');
            row.style.position = 'absolute';
            row.style.left = '0';
            row.style.right = '0';
            row.style.top = `${originOffsetTop}px`;
            row.style.height = `${rowHeight}px`;
            row.style.margin = '0';
            row.style.zIndex = '25';
            row.style.transition = 'none';
            row.style.transform = 'translate3d(0, 0, 0) scale(1.02)';

            if (bodyEl) bodyEl.classList.add('is-sort-dragging');
            renumberList(listEl, row, placeholder);

            const moveAt = (nextClientY) => {
              const dy = nextClientY - startY;
              lastDy = dy;
              row.style.transform = `translate3d(0, ${dy}px, 0) scale(1.02)`;

              const draggedRect = row.getBoundingClientRect();
              const draggedMidY = draggedRect.top + draggedRect.height / 2;
              const siblings = Array.from(listEl.children).filter(
                (el) => el !== row && el !== placeholder && el.classList.contains('sort-vehicle-item')
              );

              let insertTarget = null;
              let insertMode = '';
              for (const sib of siblings) {
                const sibRect = sib.getBoundingClientRect();
                const sibMidY = sibRect.top + sibRect.height / 2;
                const phIndex = Array.prototype.indexOf.call(listEl.children, placeholder);
                const sibIndex = Array.prototype.indexOf.call(listEl.children, sib);
                if (phIndex > sibIndex && draggedMidY < sibMidY) {
                  insertTarget = sib;
                  insertMode = 'before';
                  break;
                }
                if (phIndex < sibIndex && draggedMidY > sibMidY) {
                  insertTarget = sib;
                  insertMode = 'after';
                  break;
                }
              }

              if (insertTarget) {
                // FLIP Step 1 (First): 移動前の各行の位置を記録
                const beforeTops = new Map();
                for (const sib of siblings) {
                  beforeTops.set(sib, sib.getBoundingClientRect().top);
                }

                // FLIP Step 2 (Last): プレースホルダーを新位置へ移動
                if (insertMode === 'before') {
                  listEl.insertBefore(placeholder, insertTarget);
                } else {
                  listEl.insertBefore(placeholder, insertTarget.nextSibling);
                }

                // FLIP Step 3 & 4 (Invert -> Play): 動いた行だけ 150ms ease で滑らかにスライド
                const movedSibs = [];
                for (const sib of siblings) {
                  const afterTop = sib.getBoundingClientRect().top;
                  const deltaY = beforeTops.get(sib) - afterTop;
                  if (Math.abs(deltaY) > 0.5) {
                    sib.style.transition = 'none';
                    sib.style.transform = `translate3d(0, ${deltaY}px, 0)`;
                    movedSibs.push(sib);
                  }
                }
                if (movedSibs.length > 0) {
                  void listEl.offsetHeight;
                  for (const sib of movedSibs) {
                    sib.style.transition = 'transform 150ms ease';
                    sib.style.transform = 'translate3d(0, 0, 0)';
                  }
                }

                renumberList(listEl, row, placeholder);
              }
            };

            const onTouchMove = (ev) => {
              if (ev.touches.length !== 1) return;
              if (ev.cancelable) ev.preventDefault();
              ev.stopPropagation();
              moveAt(ev.touches[0].clientY);
            };

            const onMouseMove = (ev) => {
              ev.preventDefault();
              moveAt(ev.clientY);
            };

            const detachWindowListeners = () => {
              window.removeEventListener('touchmove', onTouchMove);
              window.removeEventListener('touchend', endDrag);
              window.removeEventListener('touchcancel', endDrag);
              window.removeEventListener('mousemove', onMouseMove);
              window.removeEventListener('mouseup', endDrag);
            };

            const finalizeDom = () => {
              if (settleTimer) {
                clearTimeout(settleTimer);
                settleTimer = null;
              }
              if (activeDragCleanup === cleanup) activeDragCleanup = null;
              detachWindowListeners();

              row.classList.remove('is-dragging', 'is-settling');
              row.style.position = '';
              row.style.left = '';
              row.style.right = '';
              row.style.top = '';
              row.style.height = '';
              row.style.margin = '';
              row.style.zIndex = '';
              row.style.transition = '';
              row.style.transform = '';

              listEl.querySelectorAll('.sort-vehicle-item').forEach((el) => {
                el.style.transition = '';
                el.style.transform = '';
              });

              if (placeholder.parentNode === listEl) {
                listEl.insertBefore(row, placeholder);
                placeholder.remove();
              }
              if (bodyEl) bodyEl.classList.remove('is-sort-dragging');
              renumberList(listEl);
            };

            const endDrag = () => {
              detachWindowListeners();
              const targetDy = placeholder.offsetTop - originOffsetTop;
              if (Math.abs(targetDy - lastDy) > 1) {
                row.classList.remove('is-dragging');
                row.classList.add('is-settling');
                row.style.transition = 'transform 150ms ease, box-shadow 150ms ease';
                row.style.transform = `translate3d(0, ${targetDy}px, 0) scale(1)`;
                settleTimer = setTimeout(finalizeDom, 155);
              } else {
                finalizeDom();
              }
            };

            const cleanup = (immediate = true) => {
              if (immediate) {
                finalizeDom();
              } else {
                endDrag();
              }
            };

            activeDragCleanup = cleanup;

            if (pointerType === 'touch') {
              window.addEventListener('touchmove', onTouchMove, { passive: false });
              window.addEventListener('touchend', endDrag, { passive: true });
              window.addEventListener('touchcancel', endDrag, { passive: true });
            } else {
              window.addEventListener('mousemove', onMouseMove);
              window.addEventListener('mouseup', endDrag);
            }
          };

          items.forEach((row) => {
            const handle = row.querySelector('[data-sort-handle]');
            if (!handle) return;

            handle.addEventListener(
              'touchstart',
              (e) => {
                if (e.touches.length !== 1) return;
                if (e.cancelable) e.preventDefault();
                e.stopPropagation();
                startDrag(row, e.touches[0].clientY, 'touch');
              },
              { passive: false }
            );

            handle.addEventListener('mousedown', (e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              startDrag(row, e.clientY, 'mouse');
            });
          });
        };

        root.querySelectorAll('[data-sort-list]').forEach(attachDragToList);

        const prevShellCleanup = this._cleanupShell;
        this._cleanupShell = () => {
          activeDragCleanup?.();
          prevShellCleanup?.();
        };

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          activeDragCleanup?.();
          errEl.hidden = true;

          const readIds = (groupKey) => {
            const listEl = root.querySelector(`[data-sort-list="${groupKey}"]`);
            if (!listEl) return [];
            return Array.from(listEl.querySelectorAll('.sort-vehicle-item'))
              .map((el) => String(el.getAttribute('data-bike-id') || '').trim())
              .filter(Boolean);
          };

          const bikeIds = readIds('bike');
          const carIds = readIds('car');

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';

          try {
            await onSave({
              ownershipType,
              groupOrder: selectedGroupOrder,
              bikeIds,
              carIds,
            });
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '並び順の保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = 'この並び順を保存';
          }
        });
      },
    });
  }

  /**
   * 車両共有・招待コード発行＆メンバー管理モーダル
   */
  openBikeShareModal({
    bike,
    isOwner = true,
    currentUserId = '',
    initialMembers = [],
    initialInvite = null,
    friendCandidates = [],
    pendingFriendInviteUserIds = [],
    friendsMigrationMissing = false,
    sharingTableMissing = false,
    isDemoMode = false,
    resolveMemberProfile = null,
    onInviteFriend = null,
    onCreateInvite,
    onRevokeInvite,
    onRemoveMember,
    onLeaveShare,
  }) {
    let members = Array.isArray(initialMembers) ? [...initialMembers] : [];
    let invite = initialInvite || null;
    const friendsList = Array.isArray(friendCandidates) ? friendCandidates.map((f) => ({ ...f })) : [];
    const pendingFriendIds = new Set((pendingFriendInviteUserIds || []).map((id) => String(id)));
    let isBusy = false;

    const formatExpiry = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const isInviteExpired = (inv) => {
      if (!inv?.expires_at) return true;
      return new Date(inv.expires_at).getTime() <= Date.now();
    };

    this._openShell({
      title: isOwner ? `👥 「${bike.name}」を共有` : `👥 「${bike.name}」の共有情報`,
      subtitle: isOwner
        ? '招待コードを使って家族やパートナーと給油・整備・写真をリアルタイム共有'
        : 'オーナーから共有されている車両です（記録の追加・編集が可能）',
      bodyHtml: `<div id="bike-share-root" class="form-stack"></div>`,
      onMount: (root) => {
        const container = root.querySelector('#bike-share-root');

        const renderContent = (statusMsg = '', statusType = 'info') => {
          const validInvite = invite && !isInviteExpired(invite) ? invite : null;
          const selfMemberRow = !isOwner
            ? members.find((m) => String(m.user_id) === String(currentUserId))
            : null;

          const noticeHtml = sharingTableMissing
            ? `
              <div class="auth-notice" style="margin:0;">
                <strong>共有機能のデータベース設定が未適用です</strong>
                <span>Supabase の SQL Editor で <code>supabase/add_bike_sharing.sql</code> を実行すると、招待コードの発行とリアルタイム共有が有効になります。</span>
              </div>
            `
            : isDemoMode
              ? `
              <div class="auth-hint-box" style="margin:0;">
                現在はローカルデモモードです。他ユーザーとのリアルタイム共有を行うには Supabase アカウントでログインしてご利用ください（コード発行UIはお試しいただけます）。
              </div>
            `
              : '';

          const inviteSectionHtml = isOwner
            ? `
              <div class="form-section-box">
                <div class="form-section-title">🔑 招待コード（6桁英数字・7日間有効）</div>
                <p class="settings-desc" style="margin-top:4px;">
                  発行したコードを共有したい相手に伝え、相手のアプリで「招待コードで車両を追加」から入力してもらってください。
                </p>
                ${
                  validInvite
                    ? `
                  <div class="share-code-box">
                    <div class="share-code-value" id="share-code-text">${escapeHtml(validInvite.code)}</div>
                    <div class="share-code-expiry">有効期限：${escapeHtml(formatExpiry(validInvite.expires_at))} まで</div>
                    <div class="share-code-actions">
                      <button type="button" class="btn btn-primary btn-sm" id="share-copy-code-btn">📋 コードをコピー</button>
                      <button type="button" class="btn btn-secondary btn-sm" id="share-regen-code-btn">🔄 再発行</button>
                      <button type="button" class="btn btn-danger-ghost btn-sm" id="share-revoke-code-btn">無効化</button>
                    </div>
                  </div>
                `
                    : `
                  <button type="button" class="btn btn-primary btn-block" id="share-create-code-btn" style="margin-top:8px;" ${sharingTableMissing ? 'disabled' : ''}>
                    ＋ 6桁の招待コードを発行する
                  </button>
                `
                }
              </div>
            `
            : `
              <div class="auth-hint-box" style="margin:0;">
                <strong>共有メンバーとして参加中（編集権限あり）</strong><br />
                給油・メンテナンス・消耗品トラッカー・写真・オドメーターの記録と編集がオーナーとリアルタイム同期されます。車両の削除や他メンバーの共有解除はオーナーのみ行えます。
              </div>
            `;

          const membersListHtml =
            members.length === 0
              ? `<p class="trip-expense-empty">現在この車両を共有しているメンバーはまだいません。</p>`
              : `
                <div class="share-members-list">
                  ${members
                    .map((m) => {
                      const isSelf = String(m.user_id) === String(currentUserId);
                      const profile = resolveMemberProfile
                        ? resolveMemberProfile(m.user_id, m.member_email)
                        : {
                            displayName: fallbackDisplayFromEmail(m.member_email, m.user_id),
                            avatarUrl: '',
                            initial: fallbackDisplayFromEmail(m.member_email, m.user_id).slice(0, 1),
                          };
                      const label = profile.displayName;
                      const joinedDate = m.created_at ? toDateInputValue(m.created_at).replace(/-/g, '/') : '';
                      return `
                        <div class="share-member-row">
                          <div class="share-member-identity">
                            ${renderModalAvatarHtml(profile, 'is-sm')}
                            <div class="share-member-info">
                              <span class="share-member-name">${escapeHtml(label)}${isSelf ? ' <span class="log-tag is-baseline">あなた</span>' : ''}</span>
                              <span class="share-member-meta">編集可${joinedDate ? ` ・ ${escapeHtml(joinedDate)} 参加` : ''}</span>
                            </div>
                          </div>
                          ${
                            isOwner
                              ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-remove-member="${escapeHtml(m.id)}" data-member-label="${escapeHtml(label)}">共有解除</button>`
                              : ''
                          }
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              `;

          const friendInviteSectionHtml =
            isOwner && typeof onInviteFriend === 'function'
              ? `
              <div class="form-section-box">
                <div class="form-section-title">🤝 フレンドから直接招待</div>
                ${
                  friendsMigrationMissing
                    ? `<p class="settings-desc" style="margin-top:4px;">フレンド機能の DB マイグレーション適用後に利用できます。</p>`
                    : friendsList.length === 0
                      ? `<p class="settings-desc" style="margin-top:4px;">まだフレンドがいません。「設定 → フレンド」からユーザーIDで追加できます。</p>`
                      : `
                    <div class="trip-direct-invite-list">
                      ${friendsList
                        .map((fr) => {
                          const uid = String(fr.id || '');
                          const isShared = members.some((m) => String(m.user_id) === uid);
                          const isPending = pendingFriendIds.has(uid);
                          const displayName = fr.display_name || (fr.username ? `@${fr.username}` : 'ユーザー');
                          const subLabel = fr.username ? `@${fr.username}` : 'ID未設定';
                          const resolvedProfile = resolveMemberProfile ? resolveMemberProfile(uid, '') : null;
                          const safeAvatarUrl =
                            fr.resolved_avatar_url ||
                            resolvedProfile?.avatarUrl ||
                            (/^(?:https?:|data:|blob:)/i.test(String(fr.avatar_url || '')) ? fr.avatar_url : '');
                          const profileObj = {
                            displayName,
                            avatarUrl: safeAvatarUrl,
                            avatar_pos_x: resolvedProfile?.avatar_pos_x ?? 50,
                            avatar_pos_y: resolvedProfile?.avatar_pos_y ?? 50,
                            avatar_scale: resolvedProfile?.avatar_scale ?? 1,
                            initial: (displayName.slice(0, 1) || '?').toUpperCase(),
                          };
                          const actionHtml = isShared
                            ? '<span class="trip-direct-status is-accepted">共有済み</span>'
                            : isPending
                              ? '<span class="trip-direct-status is-pending">招待中</span>'
                              : `<button type="button" class="btn btn-primary btn-sm" data-bike-invite-friend="${escapeHtml(uid)}" data-friend-label="${escapeHtml(displayName)}">招待</button>`;
                          return `
                            <div class="trip-direct-invite-row">
                              <div class="share-member-identity">
                                ${renderModalAvatarHtml(profileObj, 'is-sm')}
                                <div class="share-member-info">
                                  <span class="share-member-name">${escapeHtml(displayName)}</span>
                                  <span class="share-member-meta">${escapeHtml(subLabel)}</span>
                                </div>
                              </div>
                              ${actionHtml}
                            </div>
                          `;
                        })
                        .join('')}
                    </div>
                  `
                }
              </div>
            `
              : '';

          container.innerHTML = `
            ${noticeHtml}
            ${friendInviteSectionHtml}
            ${inviteSectionHtml}
            <div class="form-section-box">
              <div class="form-section-title" style="margin-bottom:8px;">👥 共有中のメンバー (${members.length}人)</div>
              ${membersListHtml}
            </div>
            ${statusMsg ? `<div class="${statusType === 'error' ? 'form-error' : 'auth-hint-box'}" style="margin:0;">${escapeHtml(statusMsg)}</div>` : ''}
            <div class="form-actions">
              ${
                !isOwner && selfMemberRow && typeof onLeaveShare === 'function'
                  ? `<button type="button" class="btn btn-danger-ghost" id="share-leave-btn">共有から抜ける</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-grow" id="share-close-btn">閉じる</button>
            </div>
          `;

          container.querySelector('#share-close-btn')?.addEventListener('click', () => this.close());

          container.querySelectorAll('[data-bike-invite-friend]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (isBusy || typeof onInviteFriend !== 'function') return;
              const targetUid = btn.getAttribute('data-bike-invite-friend');
              const label = btn.getAttribute('data-friend-label') || 'フレンド';
              if (!targetUid) return;
              isBusy = true;
              btn.disabled = true;
              btn.textContent = '送信中...';
              try {
                const res = await onInviteFriend(targetUid);
                isBusy = false;
                if (res?.ok) {
                  if (res.status === 'already_member') {
                    renderContent(`${label} はすでにこの車両を共有済みです。`, 'info');
                  } else {
                    pendingFriendIds.add(String(targetUid));
                    renderContent(`${label} に車両共有の招待を送りました！`, 'info');
                  }
                } else {
                  renderContent(res?.message || '招待の送信に失敗しました。', 'error');
                }
              } catch (err) {
                isBusy = false;
                renderContent(err?.message || '招待の送信に失敗しました。', 'error');
              }
            });
          });

          const runInviteCreate = async (isRegen = false) => {
            if (isBusy || !onCreateInvite) return;
            isBusy = true;
            try {
              invite = await onCreateInvite(bike.id);
              isBusy = false;
              renderContent(
                isRegen ? '新しい招待コードを再発行しました（旧コードは無効になりました）。' : '招待コードを発行しました！コピーして相手に送ってください。',
                'info'
              );
            } catch (err) {
              isBusy = false;
              renderContent(err.message || '招待コードの発行に失敗しました。', 'error');
            }
          };

          container.querySelector('#share-create-code-btn')?.addEventListener('click', () => runInviteCreate(false));
          container.querySelector('#share-regen-code-btn')?.addEventListener('click', () => runInviteCreate(true));

          container.querySelector('#share-copy-code-btn')?.addEventListener('click', async () => {
            if (!validInvite?.code) return;
            try {
              await navigator.clipboard.writeText(validInvite.code);
              renderContent(`招待コード「${validInvite.code}」をクリップボードにコピーしました！`, 'info');
            } catch {
              renderContent(`招待コード：${validInvite.code}（長押し等でコピーしてください）`, 'info');
            }
          });

          container.querySelector('#share-revoke-code-btn')?.addEventListener('click', async () => {
            if (isBusy || !onRevokeInvite) return;
            if (!confirm('現在の招待コードを無効化しますか？（すでに共有済みのメンバーは継続して利用できます）')) return;
            isBusy = true;
            try {
              await onRevokeInvite(bike.id);
              invite = null;
              isBusy = false;
              renderContent('招待コードを無効化しました。', 'info');
            } catch (err) {
              isBusy = false;
              renderContent(err.message || '無効化に失敗しました。', 'error');
            }
          });

          container.querySelectorAll('[data-remove-member]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (isBusy || !onRemoveMember) return;
              const rowId = btn.getAttribute('data-remove-member');
              const label = btn.getAttribute('data-member-label') || 'このメンバー';
              if (!confirm(`${label} の共有を解除しますか？解除後は相手の画面からこの車両が非表示になります。`)) return;
              isBusy = true;
              try {
                await onRemoveMember(rowId);
                members = members.filter((m) => String(m.id) !== String(rowId));
                isBusy = false;
                renderContent(`${label} の共有を解除しました。`, 'info');
              } catch (err) {
                isBusy = false;
                renderContent(err.message || '共有解除に失敗しました。', 'error');
              }
            });
          });

          container.querySelector('#share-leave-btn')?.addEventListener('click', async () => {
            if (isBusy || !selfMemberRow || !onLeaveShare) return;
            if (!confirm(`「${bike.name}」の共有から抜けますか？抜けるとあなたの車両一覧から非表示になります。`)) return;
            isBusy = true;
            try {
              await onLeaveShare(selfMemberRow.id);
              this.close();
            } catch (err) {
              isBusy = false;
              renderContent(err.message || '共有からの退出に失敗しました。', 'error');
            }
          });
        };

        renderContent();
      },
    });
  }

  /**
   * 招待コードで共有車両を追加するモーダル
   */
  openJoinSharedBikeModal({ sharingTableMissing = false, isDemoMode = false, onJoin }) {
    let isSubmitting = false;

    this._openShell({
      title: '👥 招待コードで車両を追加',
      subtitle: 'オーナーから受け取った6桁の英数字コードを入力してください',
      bodyHtml: `
        <form id="join-shared-bike-form" class="form-stack">
          ${
            sharingTableMissing
              ? `
            <div class="auth-notice" style="margin:0;">
              <strong>共有機能のデータベース設定が未適用です</strong>
              <span>Supabase の SQL Editor で <code>supabase/add_bike_sharing.sql</code> を実行してください。</span>
            </div>
          `
              : isDemoMode
                ? `
            <div class="auth-hint-box" style="margin:0;">
              他ユーザーとの車両共有を利用するには、設定画面から Supabase アカウントでログインしてください。
            </div>
          `
                : `
            <div class="auth-hint-box" style="margin:0;">
              追加された車両はあなたの車両一覧に表示され、給油・整備・消耗品トラッカー・写真がオーナーとリアルタイム同期されます。
            </div>
          `
          }

          <div class="field">
            <label for="join-invite-code">6桁の招待コード <span class="req">*</span></label>
            <input id="join-invite-code" name="invite_code" type="text" required
              class="share-code-input"
              maxlength="10"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              placeholder="例: A7K9M2" />
            <span class="field-hint">大文字・小文字は自動で統一されます</span>
          </div>

          <div class="form-error" id="join-shared-error" hidden></div>

          <div class="form-actions">
            <button type="button" class="btn btn-secondary" data-modal-close>キャンセル</button>
            <button type="submit" class="btn btn-primary btn-grow" id="join-shared-submit" ${sharingTableMissing ? 'disabled' : ''}>車両を追加する</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#join-shared-bike-form');
        const input = root.querySelector('#join-invite-code');
        const errEl = root.querySelector('#join-shared-error');
        const submitBtn = root.querySelector('#join-shared-submit');

        root.querySelectorAll('#join-shared-bike-form [data-modal-close]').forEach((btn) => {
          btn.addEventListener('click', () => this.close());
        });

        input?.addEventListener('input', () => {
          const cleaned = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
          if (input.value !== cleaned) {
            input.value = cleaned;
          }
        });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          errEl.hidden = true;

          const code = String(input?.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (code.length !== 6) {
            errEl.textContent = '6桁の英数字コードを入力してください。';
            errEl.hidden = false;
            return;
          }

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = '参加処理中...';

          try {
            await onJoin(code);
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '車両の追加に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = '車両を追加する';
          }
        });
      },
    });
  }

  /**
   * 旅・ツーリング共有（車両共有メンバー直接招待・招待コード発行＆参加メンバー管理）モーダル
   */
  openTripShareModal({
    trip,
    bikeName = '',
    isOwner = true,
    currentUserId = '',
    initialMembers = [],
    initialInvite = null,
    directInviteCandidates = [],
    friendCandidates = [],
    pendingFriendInviteUserIds = [],
    friendsMigrationMissing = false,
    tripSharingTableMissing = false,
    isDemoMode = false,
    resolveMemberProfile = null,
    onDirectInvite = null,
    onInviteFriend = null,
    onCreateInvite,
    onRevokeInvite,
    onRemoveMember,
    onLeaveShare,
  }) {
    let members = Array.isArray(initialMembers) ? [...initialMembers] : [];
    let invite = initialInvite || null;
    const candidates = Array.isArray(directInviteCandidates)
      ? directInviteCandidates.map((c) => ({ ...c }))
      : [];
    const friendsList = Array.isArray(friendCandidates) ? friendCandidates.map((f) => ({ ...f })) : [];
    const pendingFriendIds = new Set((pendingFriendInviteUserIds || []).map((id) => String(id)));
    let isBusy = false;

    const formatExpiry = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const isInviteExpired = (inv) => {
      if (!inv?.expires_at) return true;
      return new Date(inv.expires_at).getTime() <= Date.now();
    };

    const getProfile = (uid, email = '') =>
      resolveMemberProfile
        ? resolveMemberProfile(uid, email)
        : {
            displayName: fallbackDisplayFromEmail(email, uid),
            avatarUrl: '',
            initial: fallbackDisplayFromEmail(email, uid).slice(0, 1),
          };

    const getMemberStatusForUser = (uid) => {
      const m = members.find((row) => String(row.user_id) === String(uid));
      if (!m) return 'none';
      return m.status === 'pending' ? 'pending' : 'accepted';
    };

    this._openShell({
      title: isOwner ? `👥 「${trip.title}」にメンバーを招待` : `👥 「${trip.title}」の参加メンバー`,
      subtitle: isOwner
        ? '仲間と旅の写真・タイムライン・高速/駐車代を共同編集'
        : '招待されて参加中の旅ログです（写真投稿・費用の追加と編集が可能）',
      bodyHtml: `<div id="trip-share-root" class="form-stack"></div>`,
      onMount: (root) => {
        const container = root.querySelector('#trip-share-root');

        const renderContent = (statusMsg = '', statusType = 'info') => {
          const validInvite = invite && !isInviteExpired(invite) ? invite : null;
          const selfMemberRow = !isOwner
            ? members.find((m) => String(m.user_id) === String(currentUserId))
            : null;
          const ownerProfile = getProfile(trip.user_id, '');
          const isOwnerSelf = String(trip.user_id) === String(currentUserId);
          const acceptedMembers = members.filter((m) => (m.status || 'accepted') === 'accepted');
          const pendingMembers = members.filter((m) => m.status === 'pending');

          const noticeHtml = tripSharingTableMissing
            ? `
              <div class="auth-notice" style="margin:0;">
                <strong>旅の共有機能のデータベース設定が未適用です</strong>
                <span>Supabase の SQL Editor で <code>supabase/add_profiles_and_trip_sharing.sql</code> を実行すると、旅への招待と共同編集が有効になります。</span>
              </div>
            `
            : isDemoMode
              ? `
              <div class="auth-hint-box" style="margin:0;">
                現在はローカルデモモードです。他ユーザーとのリアルタイム共同編集には Supabase アカウントでログインしてください（招待UIはお試しいただけます）。
              </div>
            `
              : '';

          const directInviteSectionHtml =
            isOwner && candidates.length > 0 && typeof onDirectInvite === 'function'
              ? `
              <div class="form-section-box">
                <div class="form-section-title">🤝 車両の共有メンバーを直接招待（コード不要）</div>
                <p class="settings-desc" style="margin-top:4px;">
                  ${
                    bikeName
                      ? `「${escapeHtml(bikeName)}」を共有中のアカウントへ、招待コードなしでそのまま招待通知を送れます。`
                      : 'この車両を共有中のアカウントへ、招待コードなしでそのまま招待通知を送れます。'
                  }
                </p>
                <div class="trip-direct-invite-list">
                  ${candidates
                    .map((cand) => {
                      const st = getMemberStatusForUser(cand.userId);
                      const profile = cand.profile || getProfile(cand.userId, cand.email);
                      const label = profile.displayName;
                      const actionHtml =
                        st === 'accepted'
                          ? '<span class="trip-direct-status is-accepted">参加済み</span>'
                          : st === 'pending'
                            ? '<span class="trip-direct-status is-pending">招待中</span>'
                            : `<button type="button" class="btn btn-primary btn-sm" data-direct-invite-uid="${escapeHtml(cand.userId)}" data-direct-invite-label="${escapeHtml(label)}" ${tripSharingTableMissing ? 'disabled' : ''}>招待を送る</button>`;
                      return `
                        <div class="trip-direct-invite-row">
                          <div class="share-member-identity">
                            ${renderModalAvatarHtml(profile, 'is-sm')}
                            <div class="share-member-info">
                              <span class="share-member-name">${escapeHtml(label)}</span>
                              <span class="share-member-meta">${cand.isBikeOwner ? '車両オーナー' : '車両共有メンバー'}</span>
                            </div>
                          </div>
                          ${actionHtml}
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              </div>
            `
              : '';

          const inviteSectionHtml = isOwner
            ? `
              <div class="form-section-box">
                <div class="form-section-title">🔑 旅の招待コード（6桁英数字・7日間有効）</div>
                <p class="settings-desc" style="margin-top:4px;">
                  コードを仲間に送り、相手の「旅・お出かけ」タブの「招待コードで参加」から入力してもらうと、この旅の写真投稿や費用記録を一緒に編集できます。
                </p>
                ${
                  validInvite
                    ? `
                  <div class="share-code-box">
                    <div class="share-code-value">${escapeHtml(validInvite.code)}</div>
                    <div class="share-code-expiry">有効期限：${escapeHtml(formatExpiry(validInvite.expires_at))} まで</div>
                    <div class="share-code-actions">
                      <button type="button" class="btn btn-primary btn-sm" id="trip-share-copy-btn">📋 コピー</button>
                      <button type="button" class="btn btn-secondary btn-sm" id="trip-share-regen-btn">🔄 再発行</button>
                      <button type="button" class="btn btn-danger-ghost btn-sm" id="trip-share-revoke-btn">無効化</button>
                    </div>
                  </div>
                `
                    : `
                  <button type="button" class="btn btn-primary btn-block" id="trip-share-create-btn" style="margin-top:8px;" ${tripSharingTableMissing ? 'disabled' : ''}>
                    ＋ 6桁の旅招待コードを発行する
                  </button>
                `
                }
              </div>
            `
            : `
              <div class="auth-hint-box" style="margin:0;">
                <strong>旅の共同編集メンバーとして参加中</strong><br />
                タイムラインへの写真投稿・アルバム閲覧・高速代や駐車場代の記録と編集が全員にリアルタイム同期されます（旅自体の削除は作成者のみ可能）。
              </div>
            `;

          const totalAcceptedCount = 1 + acceptedMembers.length;
          const orderedMembers = [...acceptedMembers, ...pendingMembers];
          const membersListHtml = `
            <div class="share-members-list">
              <div class="share-member-row">
                <div class="share-member-identity">
                  ${renderModalAvatarHtml(ownerProfile, 'is-sm')}
                  <div class="share-member-info">
                    <span class="share-member-name">${escapeHtml(ownerProfile.displayName)} <span class="log-tag is-full">作成者</span>${isOwnerSelf ? ' <span class="log-tag is-baseline">あなた</span>' : ''}</span>
                    <span class="share-member-meta">オーナー・全権限</span>
                  </div>
                </div>
              </div>
              ${orderedMembers
                .map((m) => {
                  const isSelf = String(m.user_id) === String(currentUserId);
                  const isPending = m.status === 'pending';
                  const profile = getProfile(m.user_id, m.member_email || m.user_email);
                  const label = profile.displayName;
                  const joinedDate = m.created_at ? toDateInputValue(m.created_at).replace(/-/g, '/') : '';
                  return `
                    <div class="share-member-row ${isPending ? 'is-pending-row' : ''}">
                      <div class="share-member-identity">
                        ${renderModalAvatarHtml(profile, 'is-sm')}
                        <div class="share-member-info">
                          <span class="share-member-name">
                            ${escapeHtml(label)}
                            ${isPending ? ' <span class="log-tag is-pending-invite">招待中</span>' : ''}
                            ${isSelf ? ' <span class="log-tag is-baseline">あなた</span>' : ''}
                          </span>
                          <span class="share-member-meta">${
                            isPending
                              ? '相手の承諾待ち（相手の旅タブに通知中）'
                              : `共同編集可${joinedDate ? ` ・ ${escapeHtml(joinedDate)} 参加` : ''}`
                          }</span>
                        </div>
                      </div>
                      ${
                        isOwner
                          ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-remove-trip-member="${escapeHtml(m.id)}" data-member-label="${escapeHtml(label)}" data-is-pending="${isPending ? '1' : '0'}">${isPending ? '招待取消' : '外す'}</button>`
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>
          `;

          const friendInviteSectionHtml =
            isOwner && typeof onInviteFriend === 'function'
              ? `
              <div class="form-section-box">
                <div class="form-section-title">🤝 フレンドから直接招待</div>
                ${
                  friendsMigrationMissing
                    ? `<p class="settings-desc" style="margin-top:4px;">フレンド機能の DB マイグレーション適用後に利用できます。</p>`
                    : friendsList.length === 0
                      ? `<p class="settings-desc" style="margin-top:4px;">まだフレンドがいません。「設定 → フレンド」からユーザーIDで追加できます。</p>`
                      : `
                    <div class="trip-direct-invite-list">
                      ${friendsList
                        .map((fr) => {
                          const uid = String(fr.id || '');
                          const memberSt = getMemberStatusForUser(uid);
                          const isShared = memberSt === 'accepted';
                          const isPending = memberSt === 'pending' || pendingFriendIds.has(uid);
                          const displayName = fr.display_name || (fr.username ? `@${fr.username}` : 'ユーザー');
                          const subLabel = fr.username ? `@${fr.username}` : 'ID未設定';
                          const resolvedProfile = resolveMemberProfile ? resolveMemberProfile(uid, '') : null;
                          const safeAvatarUrl =
                            fr.resolved_avatar_url ||
                            resolvedProfile?.avatarUrl ||
                            (/^(?:https?:|data:|blob:)/i.test(String(fr.avatar_url || '')) ? fr.avatar_url : '');
                          const profileObj = {
                            displayName,
                            avatarUrl: safeAvatarUrl,
                            avatar_pos_x: resolvedProfile?.avatar_pos_x ?? 50,
                            avatar_pos_y: resolvedProfile?.avatar_pos_y ?? 50,
                            avatar_scale: resolvedProfile?.avatar_scale ?? 1,
                            initial: (displayName.slice(0, 1) || '?').toUpperCase(),
                          };
                          const actionHtml = isShared
                            ? '<span class="trip-direct-status is-accepted">共有済み</span>'
                            : isPending
                              ? '<span class="trip-direct-status is-pending">招待中</span>'
                              : `<button type="button" class="btn btn-primary btn-sm" data-trip-invite-friend="${escapeHtml(uid)}" data-friend-label="${escapeHtml(displayName)}">招待</button>`;
                          return `
                            <div class="trip-direct-invite-row">
                              <div class="share-member-identity">
                                ${renderModalAvatarHtml(profileObj, 'is-sm')}
                                <div class="share-member-info">
                                  <span class="share-member-name">${escapeHtml(displayName)}</span>
                                  <span class="share-member-meta">${escapeHtml(subLabel)}</span>
                                </div>
                              </div>
                              ${actionHtml}
                            </div>
                          `;
                        })
                        .join('')}
                    </div>
                  `
                }
              </div>
            `
              : '';

          container.innerHTML = `
            ${noticeHtml}
            ${friendInviteSectionHtml}
            ${directInviteSectionHtml}
            ${inviteSectionHtml}
            <div class="form-section-box">
              <div class="form-section-title" style="margin-bottom:8px;">👥 参加メンバー (${totalAcceptedCount}人${pendingMembers.length > 0 ? ` ・ 招待中 ${pendingMembers.length}人` : ''})</div>
              ${membersListHtml}
            </div>
            ${statusMsg ? `<div class="${statusType === 'error' ? 'form-error' : 'auth-hint-box'}" style="margin:0;">${escapeHtml(statusMsg)}</div>` : ''}
            <div class="form-actions">
              ${
                !isOwner && selfMemberRow && typeof onLeaveShare === 'function'
                  ? `<button type="button" class="btn btn-danger-ghost" id="trip-share-leave-btn">この旅から抜ける</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-grow" id="trip-share-close-btn">閉じる</button>
            </div>
          `;

          container.querySelectorAll('[data-trip-invite-friend]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (isBusy || typeof onInviteFriend !== 'function') return;
              const targetUid = btn.getAttribute('data-trip-invite-friend');
              const label = btn.getAttribute('data-friend-label') || 'フレンド';
              if (!targetUid) return;
              isBusy = true;
              btn.disabled = true;
              btn.textContent = '送信中...';
              try {
                const res = await onInviteFriend(targetUid);
                isBusy = false;
                if (res?.ok) {
                  if (res.status === 'already_member') {
                    renderContent(`${label} はすでにこの旅に参加済みです。`, 'info');
                  } else {
                    pendingFriendIds.add(String(targetUid));
                    renderContent(`${label} に旅の招待を送りました！`, 'info');
                  }
                } else {
                  renderContent(res?.message || '招待の送信に失敗しました。', 'error');
                }
              } catch (err) {
                isBusy = false;
                renderContent(err?.message || '招待の送信に失敗しました。', 'error');
              }
            });
          });

          container.querySelector('#trip-share-close-btn')?.addEventListener('click', () => this.close());

          container.querySelectorAll('[data-direct-invite-uid]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (isBusy || !onDirectInvite) return;
              const targetUid = btn.getAttribute('data-direct-invite-uid');
              const label = btn.getAttribute('data-direct-invite-label') || 'メンバー';
              isBusy = true;
              btn.disabled = true;
              btn.textContent = '送信中...';
              try {
                const res = await onDirectInvite(targetUid);
                if (Array.isArray(res?.members)) {
                  members = res.members;
                } else if (res?.member) {
                  members = [
                    ...members.filter((m) => String(m.user_id) !== String(targetUid)),
                    res.member,
                  ];
                } else {
                  members = [
                    ...members.filter((m) => String(m.user_id) !== String(targetUid)),
                    {
                      id: res?.member_id || `pending-${targetUid}`,
                      trip_id: trip.id,
                      user_id: targetUid,
                      role: 'editor',
                      status: res?.status === 'already_member' ? 'accepted' : 'pending',
                      created_at: new Date().toISOString(),
                    },
                  ];
                }
                isBusy = false;
                if (res?.status === 'already_member') {
                  renderContent(`${label} はすでにこの旅に参加しています。`, 'info');
                } else if (res?.status === 'already_invited') {
                  renderContent(`${label} にはすでに招待を送信済みです。`, 'info');
                } else {
                  renderContent(`${label} に旅の招待を送りました！相手の「旅・お出かけ」タブに通知が表示されます。`, 'info');
                }
              } catch (err) {
                isBusy = false;
                renderContent(err.message || '直接招待の送信に失敗しました。', 'error');
              }
            });
          });

          const runInviteCreate = async (isRegen = false) => {
            if (isBusy || !onCreateInvite) return;
            isBusy = true;
            try {
              invite = await onCreateInvite(trip.id);
              isBusy = false;
              renderContent(
                isRegen ? '新しい旅の招待コードを再発行しました。' : '旅の招待コードを発行しました！仲間にシェアしてください。',
                'info'
              );
            } catch (err) {
              isBusy = false;
              renderContent(err.message || '招待コードの発行に失敗しました。', 'error');
            }
          };

          container.querySelector('#trip-share-create-btn')?.addEventListener('click', () => runInviteCreate(false));
          container.querySelector('#trip-share-regen-btn')?.addEventListener('click', () => runInviteCreate(true));

          container.querySelector('#trip-share-copy-btn')?.addEventListener('click', async () => {
            if (!validInvite?.code) return;
            try {
              await navigator.clipboard.writeText(validInvite.code);
              renderContent(`旅の招待コード「${validInvite.code}」をコピーしました！`, 'info');
            } catch {
              renderContent(`旅の招待コード：${validInvite.code}`, 'info');
            }
          });

          container.querySelector('#trip-share-revoke-btn')?.addEventListener('click', async () => {
            if (isBusy || !onRevokeInvite) return;
            if (!confirm('現在の招待コードを無効化しますか？（すでに参加済みのメンバーは継続して編集できます）')) return;
            isBusy = true;
            try {
              await onRevokeInvite(trip.id);
              invite = null;
              isBusy = false;
              renderContent('招待コードを無効化しました。', 'info');
            } catch (err) {
              isBusy = false;
              renderContent(err.message || '無効化に失敗しました。', 'error');
            }
          });

          container.querySelectorAll('[data-remove-trip-member]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (isBusy || !onRemoveMember) return;
              const rowId = btn.getAttribute('data-remove-trip-member');
              const label = btn.getAttribute('data-member-label') || 'このメンバー';
              const isPending = btn.getAttribute('data-is-pending') === '1';
              const confirmMsg = isPending
                ? `${label} への招待を取り消しますか？`
                : `${label} をこの旅の参加メンバーから外しますか？`;
              if (!confirm(confirmMsg)) return;
              isBusy = true;
              try {
                await onRemoveMember(rowId);
                members = members.filter((m) => String(m.id) !== String(rowId));
                isBusy = false;
                renderContent(
                  isPending ? `${label} への招待を取り消しました。` : `${label} を参加メンバーから外しました。`,
                  'info'
                );
              } catch (err) {
                isBusy = false;
                renderContent(err.message || '削除に失敗しました。', 'error');
              }
            });
          });

          container.querySelector('#trip-share-leave-btn')?.addEventListener('click', async () => {
            if (isBusy || !selfMemberRow || !onLeaveShare) return;
            if (!confirm(`「${trip.title}」の共有から抜けますか？`)) return;
            isBusy = true;
            try {
              await onLeaveShare(selfMemberRow.id);
              this.close();
            } catch (err) {
              isBusy = false;
              renderContent(err.message || '退出に失敗しました。', 'error');
            }
          });
        };

        renderContent();
      },
    });
  }

  /**
   * 招待コードで旅・ツーリングへ参加するモーダル
   */
  openJoinSharedTripModal({ tripSharingTableMissing = false, isDemoMode = false, onJoin }) {
    let isSubmitting = false;

    this._openShell({
      title: '👥 招待コードで旅に参加',
      subtitle: '作成者から受け取った6桁の英数字コードを入力してください',
      bodyHtml: `
        <form id="join-shared-trip-form" class="form-stack">
          ${
            tripSharingTableMissing
              ? `
            <div class="auth-notice" style="margin:0;">
              <strong>旅の共有機能のデータベース設定が未適用です</strong>
              <span>Supabase の SQL Editor で <code>supabase/add_profiles_and_trip_sharing.sql</code> を実行してください。</span>
            </div>
          `
              : isDemoMode
                ? `
            <div class="auth-hint-box" style="margin:0;">
              他ユーザーとの旅の共有を利用するには、設定画面から Supabase アカウントでログインしてください。
            </div>
          `
                : `
            <div class="auth-hint-box" style="margin:0;">
              参加すると、この旅のタイムラインへの写真投稿や高速代・駐車代の追加・編集をメンバー全員とリアルタイム同期できます。
            </div>
          `
          }

          <div class="field">
            <label for="join-trip-invite-code">6桁の招待コード <span class="req">*</span></label>
            <input id="join-trip-invite-code" name="invite_code" type="text" required
              class="share-code-input"
              maxlength="10"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              placeholder="例: T8K4P9" />
            <span class="field-hint">大文字・小文字は自動で統一されます</span>
          </div>

          <div class="form-error" id="join-shared-trip-error" hidden></div>

          <div class="form-actions">
            <button type="button" class="btn btn-secondary" data-modal-close>キャンセル</button>
            <button type="submit" class="btn btn-primary btn-grow" id="join-shared-trip-submit" ${tripSharingTableMissing ? 'disabled' : ''}>この旅に参加する</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#join-shared-trip-form');
        const input = root.querySelector('#join-trip-invite-code');
        const errEl = root.querySelector('#join-shared-trip-error');
        const submitBtn = root.querySelector('#join-shared-trip-submit');

        root.querySelectorAll('#join-shared-trip-form [data-modal-close]').forEach((btn) => {
          btn.addEventListener('click', () => this.close());
        });

        input?.addEventListener('input', () => {
          const cleaned = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
          if (input.value !== cleaned) {
            input.value = cleaned;
          }
        });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          errEl.hidden = true;

          const code = String(input?.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (code.length !== 6) {
            errEl.textContent = '6桁の英数字コードを入力してください。';
            errEl.hidden = false;
            return;
          }

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = '参加処理中...';

          try {
            await onJoin(code);
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '旅への参加に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = 'この旅に参加する';
          }
        });
      },
    });
  }

  /**
   * 「愛車」ショーケース編集モーダル
   * - スペック・特殊機構タグ・納車日・カスタムパーツ・ピン留め写真（最大6枚）・こだわりメモを一括編集
   * - 写真選択グリッドは長押し（450ms）拡大プレビューに対応
   */
  openBikeShowcaseModal({ bike, onSave }) {
    const profile = normalizeShowcaseProfile(bike?.showcase_profile || {});
    const isRental = bike?.ownership_type === 'rental';
    const isWishlist = bike?.ownership_type === 'wishlist';
    const selectedSignatures = new Set(profile.specs.signature_tags || []);
    const selectedFeatures = new Set(profile.specs.feature_tags || []);
    let parts = (profile.custom_parts || []).map((p) => ({ ...p }));
    const existingShowcasePhotoIds = [...(profile.showcase_photo_ids || [])];
    const existingPinnedPhotoIds = [...(profile.pinned_photo_ids || [])];
    const existingUploadedPhotos = (profile.uploaded_photos || []).map((p) => ({ ...p }));
    const initialDisp = profile.specs.displacement_cc ?? bike?.displacement_cc ?? '';
    const initialDelivery = profile.delivery_date || (!isRental ? bike?.owned_start_date || '' : '');
    let isSubmitting = false;

    const partCategoryOptionsHtml = SHOWCASE_PART_CATEGORIES.map(
      (cat) => `<option value="${cat.id}">${escapeHtml(cat.label)}</option>`
    ).join('');

    this._openShell({
      title: 'ショーケースを編集',
      subtitle: `${bike?.name || '車両'}（未入力の項目は表示されません）`,
      bodyHtml: `
        <form id="showcase-edit-form" class="form-stack">
          <div class="form-section-box">
            <div class="form-section-title">スペック & 特殊機構</div>
            <div class="field">
              <label for="sc-engine-type">気筒数・エンジン形式</label>
              <input id="sc-engine-type" name="engine_type" type="text" maxlength="30" placeholder="例: 並列4気筒 / 単気筒 / V型2気筒" value="${escapeHtml(profile.specs.engine_type || '')}" />
              <div class="quick-chip-row is-compact" id="sc-engine-chips"></div>
            </div>
            <div class="field">
              <label for="sc-transmission">ミッション（変速・任意）</label>
              <input id="sc-transmission" name="transmission" type="text" maxlength="30" placeholder="例: 6速MT / CVT / DCT" value="${escapeHtml(profile.specs.transmission || '')}" />
              <div class="quick-chip-row is-compact" id="sc-transmission-chips"></div>
            </div>
            <div class="field">
              <label for="sc-drive-type">駆動方式（任意）</label>
              <input id="sc-drive-type" name="drive_type" type="text" maxlength="30" placeholder="例: チェーン駆動 / FR / 4WD" value="${escapeHtml(profile.specs.drive_type || '')}" />
              <div class="quick-chip-row is-compact" id="sc-drive-type-chips"></div>
            </div>
            <div class="field-row">
              <div class="field">
                <label for="sc-disp">排気量 (cc)</label>
                <input id="sc-disp" name="displacement_cc" type="number" inputmode="decimal" min="0" step="1" placeholder="例: 399" value="${escapeHtml(String(initialDisp))}" />
              </div>
              <div class="field">
                <label for="sc-weight">車両重量 (kg)</label>
                <input id="sc-weight" name="weight_kg" type="number" inputmode="decimal" min="0" step="0.1" placeholder="例: 167" value="${escapeHtml(String(profile.specs.weight_kg ?? ''))}" />
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label for="sc-power-ps">最高出力 (PS)</label>
                <input id="sc-power-ps" name="max_power_ps" type="number" inputmode="decimal" min="0" step="0.1" placeholder="例: 48" value="${escapeHtml(String(profile.specs.max_power_ps ?? ''))}" />
              </div>
              <div class="field">
                <label for="sc-power-rpm">発生回転数 (rpm)</label>
                <input id="sc-power-rpm" name="max_power_rpm" type="number" inputmode="numeric" min="0" step="1" placeholder="例: 10000" value="${escapeHtml(String(profile.specs.max_power_rpm ?? ''))}" />
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label for="sc-torque-nm">最大トルク (N・m)</label>
                <input id="sc-torque-nm" name="max_torque_nm" type="number" inputmode="decimal" min="0" step="0.1" placeholder="例: 37" value="${escapeHtml(String(profile.specs.max_torque_nm ?? ''))}" />
              </div>
              <div class="field">
                <label for="sc-torque-rpm">発生回転数 (rpm)</label>
                <input id="sc-torque-rpm" name="max_torque_rpm" type="number" inputmode="numeric" min="0" step="1" placeholder="例: 8000" value="${escapeHtml(String(profile.specs.max_torque_rpm ?? ''))}" />
              </div>
            </div>
            <div class="showcase-pwr-preview" id="sc-pwr-preview" hidden></div>

            <div class="field showcase-tag-section is-signature">
              <label>看板機構・エンジン特性 <small class="showcase-tag-sec-note">（大きく強調表示）</small></label>
              <div class="quick-chip-row is-compact" id="sc-signature-chips"></div>
              <div class="showcase-inline-add-row">
                <input type="text" id="sc-signature-custom-input" maxlength="24" placeholder="看板機構を追加（例: V.A.C.S / eSP+ / ShiftCam）" />
                <button type="button" class="btn btn-outline btn-sm" id="sc-signature-add-btn">＋ 追加</button>
              </div>
            </div>

            <div class="field showcase-tag-section is-standard">
              <label>装備・足回り・特徴 <small class="showcase-tag-sec-note">（通常表示）</small></label>
              <div class="quick-chip-row is-compact" id="sc-feature-chips"></div>
              <div class="showcase-inline-add-row">
                <input type="text" id="sc-feature-custom-input" maxlength="24" placeholder="装備・特徴を追加（例: カーボンカウル / ドラレコ）" />
                <button type="button" class="btn btn-outline btn-sm" id="sc-feature-add-btn">＋ 追加</button>
              </div>
            </div>
          </div>

          ${
            !isRental && !isWishlist
              ? `
            <div class="form-section-box">
              <div class="form-section-title">納車日（相棒ヒストリー用）</div>
              <div class="field">
                <label for="sc-delivery-date">納車日</label>
                <input id="sc-delivery-date" name="delivery_date" type="date" value="${escapeHtml(initialDelivery)}" />
              </div>
            </div>
          `
              : ''
          }

          <div class="form-section-box">
            <div class="form-section-title">${isWishlist ? 'したいカスタム' : 'カスタム・装着パーツ'}</div>
            <div class="showcase-parts-edit-list" id="sc-parts-list"></div>
            <div class="showcase-part-add-box">
              <div class="field-row">
                <div class="field">
                  <label for="sc-part-cat">カテゴリ</label>
                  <select id="sc-part-cat">${partCategoryOptionsHtml}</select>
                </div>
                <div class="field">
                  <label for="sc-part-date">装着日</label>
                  <input id="sc-part-date" type="date" />
                </div>
              </div>
              <div class="field">
                <label for="sc-part-name">パーツ名</label>
                <input id="sc-part-name" type="text" maxlength="60" placeholder="例: ヨシムラ R-11 スリップオン" />
              </div>
              <div class="showcase-inline-add-row">
                <input id="sc-part-memo" type="text" maxlength="120" placeholder="ひとことメモ（任意）" />
                <button type="button" class="btn btn-outline btn-sm" id="sc-part-add-btn">＋ パーツ追加</button>
              </div>
            </div>
          </div>

          <div class="form-section-box">
            <div class="form-section-title">こだわりメモ</div>
            <div class="field">
              <textarea id="sc-notes" name="notes" rows="3" maxlength="600" placeholder="この車両を選んだ理由や、お気に入りポイントなど">${escapeHtml(profile.notes || '')}</textarea>
            </div>
          </div>

          <div class="form-error" id="sc-form-error" hidden></div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-grow" id="sc-submit-btn">ショーケースを保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#showcase-edit-form');
        const engineInput = root.querySelector('#sc-engine-type');
        const engineChipsEl = root.querySelector('#sc-engine-chips');
        const transmissionInput = root.querySelector('#sc-transmission');
        const transmissionChipsEl = root.querySelector('#sc-transmission-chips');
        const driveTypeInput = root.querySelector('#sc-drive-type');
        const driveTypeChipsEl = root.querySelector('#sc-drive-type-chips');
        const weightInput = root.querySelector('#sc-weight');
        const powerInput = root.querySelector('#sc-power-ps');
        const pwrEl = root.querySelector('#sc-pwr-preview');
        const signatureChipsEl = root.querySelector('#sc-signature-chips');
        const customSignatureInput = root.querySelector('#sc-signature-custom-input');
        const customSignatureBtn = root.querySelector('#sc-signature-add-btn');
        const featureChipsEl = root.querySelector('#sc-feature-chips');
        const customFeatureInput = root.querySelector('#sc-feature-custom-input');
        const customFeatureBtn = root.querySelector('#sc-feature-add-btn');
        const partsListEl = root.querySelector('#sc-parts-list');
        const partCatSel = root.querySelector('#sc-part-cat');
        const partDateInput = root.querySelector('#sc-part-date');
        const partNameInput = root.querySelector('#sc-part-name');
        const partMemoInput = root.querySelector('#sc-part-memo');
        const partAddBtn = root.querySelector('#sc-part-add-btn');
        const errEl = root.querySelector('#sc-form-error');
        const submitBtn = root.querySelector('#sc-submit-btn');

        const updatePwrPreview = () => {
          const w = Number(weightInput?.value);
          const p = Number(powerInput?.value);
          if (Number.isFinite(w) && w > 0 && Number.isFinite(p) && p > 0) {
            const pwr = (w / p).toFixed(2);
            pwrEl.innerHTML = `パワーウェイトレシオ自動算出：<strong>${pwr} kg/PS</strong>`;
            pwrEl.hidden = false;
          } else {
            pwrEl.hidden = true;
          }
        };

        const renderSignatures = () => {
          if (!signatureChipsEl) return;
          const merged = [...new Set([...SHOWCASE_SIGNATURE_PRESETS, ...selectedSignatures])];
          signatureChipsEl.innerHTML = merged
            .map((tag) => {
              const isOn = selectedSignatures.has(tag);
              return `<button type="button" class="quick-chip showcase-sig-edit-chip ${isOn ? 'is-active' : ''}" data-sc-sig="${escapeHtml(tag)}">${isOn ? '<span class="showcase-feat-check" aria-hidden="true">✓</span>' : ''}${escapeHtml(tag)}</button>`;
            })
            .join('');
          signatureChipsEl.querySelectorAll('[data-sc-sig]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const tag = btn.getAttribute('data-sc-sig');
              if (selectedSignatures.has(tag)) {
                selectedSignatures.delete(tag);
              } else if (selectedSignatures.size < 12) {
                // 重複登録防止：通常装備側に同じタグがあれば外して看板機構へ昇格
                selectedFeatures.delete(tag);
                selectedSignatures.add(tag);
              }
              renderSignatures();
              renderFeatures();
            });
          });
        };

        const renderFeatures = () => {
          if (!featureChipsEl) return;
          const merged = [...new Set([...SHOWCASE_STANDARD_PRESETS, ...selectedFeatures])];
          featureChipsEl.innerHTML = merged
            .map((tag) => {
              const isOn = selectedFeatures.has(tag);
              return `<button type="button" class="quick-chip showcase-std-edit-chip ${isOn ? 'is-active' : ''}" data-sc-feat="${escapeHtml(tag)}">${isOn ? '<span class="showcase-feat-check" aria-hidden="true">✓</span>' : ''}${escapeHtml(tag)}</button>`;
            })
            .join('');
          featureChipsEl.querySelectorAll('[data-sc-feat]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const tag = btn.getAttribute('data-sc-feat');
              if (selectedFeatures.has(tag)) {
                selectedFeatures.delete(tag);
              } else if (selectedFeatures.size < 16) {
                // 重複登録防止：看板機構側に同じタグがあれば外して通常装備へ移動
                selectedSignatures.delete(tag);
                selectedFeatures.add(tag);
              }
              renderSignatures();
              renderFeatures();
            });
          });
        };

        const renderParts = () => {
          if (parts.length === 0) {
            partsListEl.innerHTML = `<p class="field-hint" style="margin:0;">まだパーツは登録されていません。</p>`;
            return;
          }
          partsListEl.innerHTML = parts
            .map((p) => {
              const catLabel = SHOWCASE_PART_CATEGORY_MAP[p.category]?.label || 'その他';
              return `
                <div class="showcase-part-edit-row">
                  <div class="showcase-part-edit-main">
                    <span class="showcase-part-cat-badge">${escapeHtml(catLabel)}</span>
                    <strong>${escapeHtml(p.name)}</strong>
                    ${p.installed_date ? `<small>${escapeHtml(p.installed_date.replace(/-/g, '/'))}</small>` : ''}
                    ${p.memo ? `<p>${escapeHtml(p.memo)}</p>` : ''}
                  </div>
                  <button type="button" class="trip-split-member-del" data-sc-del-part="${escapeHtml(p.id)}" aria-label="パーツを削除">×</button>
                </div>
              `;
            })
            .join('');
          partsListEl.querySelectorAll('[data-sc-del-part]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const pid = btn.getAttribute('data-sc-del-part');
              parts = parts.filter((item) => String(item.id) !== String(pid));
              renderParts();
            });
          });
        };

        customSignatureBtn?.addEventListener('click', () => {
          const val = String(customSignatureInput?.value || '').trim().slice(0, 24);
          if (!val) return;
          if (selectedSignatures.size < 12) {
            selectedFeatures.delete(val);
            selectedSignatures.add(val);
          }
          customSignatureInput.value = '';
          renderSignatures();
          renderFeatures();
        });

        customFeatureBtn?.addEventListener('click', () => {
          const val = String(customFeatureInput?.value || '').trim().slice(0, 24);
          if (!val) return;
          if (selectedFeatures.size < 16) {
            selectedSignatures.delete(val);
            selectedFeatures.add(val);
          }
          customFeatureInput.value = '';
          renderSignatures();
          renderFeatures();
        });

        partAddBtn?.addEventListener('click', () => {
          const name = String(partNameInput?.value || '').trim().slice(0, 60);
          if (!name) return;
          parts.push({
            id: `part-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            category: partCatSel?.value || 'other',
            name,
            installed_date: String(partDateInput?.value || '').trim(),
            memo: String(partMemoInput?.value || '').trim().slice(0, 120),
          });
          partNameInput.value = '';
          partMemoInput.value = '';
          partDateInput.value = '';
          renderParts();
        });

        const renderPresetPicker = (inputEl, boxEl, presets) => {
          if (!inputEl || !boxEl) return;
          const cur = inputEl.value.trim();
          boxEl.innerHTML = presets
            .map(
              (val) =>
                `<button type="button" class="quick-chip showcase-feat-chip ${cur === val ? 'is-active' : ''}" data-sc-preset-val="${escapeHtml(val)}">${cur === val ? '<span class="showcase-feat-check" aria-hidden="true">✓</span>' : ''}${escapeHtml(val)}</button>`
            )
            .join('');
          boxEl.querySelectorAll('[data-sc-preset-val]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const v = btn.getAttribute('data-sc-preset-val');
              inputEl.value = inputEl.value.trim() === v ? '' : v;
              renderPresetPicker(inputEl, boxEl, presets);
            });
          });
        };

        engineInput?.addEventListener('input', () =>
          renderPresetPicker(engineInput, engineChipsEl, SHOWCASE_ENGINE_PRESETS)
        );
        transmissionInput?.addEventListener('input', () =>
          renderPresetPicker(transmissionInput, transmissionChipsEl, SHOWCASE_TRANSMISSION_PRESETS)
        );
        driveTypeInput?.addEventListener('input', () =>
          renderPresetPicker(driveTypeInput, driveTypeChipsEl, SHOWCASE_DRIVE_TYPE_PRESETS)
        );
        renderPresetPicker(engineInput, engineChipsEl, SHOWCASE_ENGINE_PRESETS);
        renderPresetPicker(transmissionInput, transmissionChipsEl, SHOWCASE_TRANSMISSION_PRESETS);
        renderPresetPicker(driveTypeInput, driveTypeChipsEl, SHOWCASE_DRIVE_TYPE_PRESETS);

        weightInput?.addEventListener('input', updatePwrPreview);
        powerInput?.addEventListener('input', updatePwrPreview);
        updatePwrPreview();
        renderSignatures();
        renderFeatures();
        renderParts();

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          errEl.hidden = true;
          const fd = new FormData(form);
          const toNumOrNull = (raw) => {
            const s = String(raw ?? '').trim();
            if (!s) return null;
            const n = Number(s);
            return Number.isFinite(n) && n > 0 ? n : null;
          };
          const dispVal = toNumOrNull(fd.get('displacement_cc'));
          const deliveryVal = !isRental && !isWishlist
            ? String(fd.get('delivery_date') || '').trim()
            : profile.delivery_date || '';
          const transmissionVal = String(fd.get('transmission') || '').trim();
          const driveTypeVal = String(fd.get('drive_type') || '').trim();
          const nextProfile = normalizeShowcaseProfile({
            specs: {
              engine_type: String(fd.get('engine_type') || '').trim(),
              transmission: transmissionVal,
              drive_type: driveTypeVal,
              drivetrain: [transmissionVal, driveTypeVal].filter(Boolean).join(' · '),
              displacement_cc: dispVal,
              max_power_ps: toNumOrNull(fd.get('max_power_ps')),
              max_power_rpm: toNumOrNull(fd.get('max_power_rpm')),
              max_torque_nm: toNumOrNull(fd.get('max_torque_nm')),
              max_torque_rpm: toNumOrNull(fd.get('max_torque_rpm')),
              weight_kg: toNumOrNull(fd.get('weight_kg')),
              signature_tags: Array.from(selectedSignatures),
              feature_tags: Array.from(selectedFeatures),
              features: [...selectedSignatures, ...selectedFeatures],
            },
            delivery_date: deliveryVal,
            custom_parts: parts,
            showcase_photo_ids: existingShowcasePhotoIds,
            pinned_photo_ids: existingPinnedPhotoIds,
            uploaded_photos: existingUploadedPhotos,
            photo_positions: profile.photo_positions || {},
            photo_dates: profile.photo_dates || {},
            notes: String(fd.get('notes') || '').trim(),
          });

          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = '保存中...';
          try {
            await onSave({
              showcase_profile: nextProfile,
              displacement_cc: dispVal,
              ...(!isRental && !isWishlist ? { owned_start_date: deliveryVal } : {}),
            });
            this.close();
          } catch (err) {
            isSubmitting = false;
            errEl.textContent = err.message || '保存に失敗しました。';
            errEl.hidden = false;
            submitBtn.disabled = false;
            submitBtn.textContent = 'ショーケースを保存';
          }
        });
      },
    });
  }

  /**
   * Photo Log 一括選択時の「日付変更」軽量モーダル
   * - ネイティブ <input type="date">（16px以上・iOSズーム防止）
   */
  openBulkPhotoDateModal({ count = 0, initialDate = '', onSave }) {
    const safeInitial = /^\d{4}-\d{2}-\d{2}$/.test(String(initialDate || ''))
      ? String(initialDate)
      : '';
    this._openShell({
      title: `選択中の ${count} 枚の日付を変更`,
      subtitle: '撮影日のみ一括更新します（固定・位置調整は維持されます）',
      bodyHtml: `
        <form class="form-stack" id="bulk-photo-date-form">
          <div class="field">
            <label for="bulk-photo-date-input">新しい撮影日</label>
            <input
              type="date"
              id="bulk-photo-date-input"
              style="font-size: 16px;"
              value="${escapeHtml(safeInitial)}"
              required
            />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" data-close>キャンセル</button>
            <button type="submit" class="btn btn-primary btn-grow" id="bulk-photo-date-save" ${safeInitial ? '' : 'disabled'}>保存</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#bulk-photo-date-form');
        const input = root.querySelector('#bulk-photo-date-input');
        const saveBtn = root.querySelector('#bulk-photo-date-save');
        let submitting = false;

        const syncSaveDisabled = () => {
          const valid = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.value || '').trim());
          if (saveBtn) saveBtn.disabled = submitting || !valid;
        };
        syncSaveDisabled();

        input?.addEventListener('input', syncSaveDisabled);
        input?.addEventListener('change', syncSaveDisabled);

        form?.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (submitting) return;
          const nextDate = String(input?.value || '').trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
          submitting = true;
          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = '保存中...';
          }
          try {
            const ok = await onSave?.(nextDate);
            if (ok !== false) {
              this.close();
            }
          } finally {
            submitting = false;
            if (saveBtn) {
              saveBtn.textContent = '保存';
              syncSaveDisabled();
            }
          }
        });
      },
    });
  }

  /**
   * Google マップ共有 URL 取込・プレビューモーダル（ルート一括／スポット単体／未配置写真への紐づけ共用）
   */
  openGoogleMapsImportModal({
    tripTitle = '',
    existingCount = 0,
    forPhotoLabel = '',
    onResolveUrl,
    onConfirm,
  }) {
    const isPhotoAssign = Boolean(forPhotoLabel);
    let parsedResult = null;
    let isWorking = false;

    this._openShell({
      title: isPhotoAssign ? 'GoogleマップURLで場所を設定' : 'GoogleマップURLを取込',
      subtitle: isPhotoAssign
        ? `写真「${forPhotoLabel}」の位置を Google マップ共有リンクから取得します`
        : `${tripTitle || '旅ルート'}（ルート共有・スポット共有どちらも対応）`,
      bodyHtml: `
        <div class="form-stack" id="gmaps-import-root">
          <div class="field">
            <div class="gmaps-import-label-row">
              <label for="gmaps-url-input">Googleマップの共有テキスト / URL</label>
              <button type="button" class="btn btn-secondary btn-xs" id="gmaps-paste-btn">📋 貼付</button>
            </div>
            <textarea id="gmaps-url-input" rows="3" maxlength="4000"
              placeholder="例: https://maps.app.goo.gl/... や https://www.google.com/maps/dir/... （説明文が混ざっていてもOK）"></textarea>
          </div>

          <button type="button" class="btn btn-primary btn-block btn-sm" id="gmaps-parse-btn">URLを解析してプレビュー</button>

          <div class="form-error" id="gmaps-import-error" hidden></div>

          <div class="gmaps-preview-box" id="gmaps-preview-box" hidden>
            <div class="gmaps-preview-head">
              <strong id="gmaps-preview-title"></strong>
              <span class="field-hint" id="gmaps-preview-sub"></span>
            </div>
            <div class="gmaps-preview-list" id="gmaps-preview-list"></div>
            <div class="gmaps-unplaced-note" id="gmaps-unplaced-note" hidden></div>
            <div class="form-actions" id="gmaps-confirm-actions" style="margin-top:10px;"></div>
          </div>
        </div>
      `,
      onMount: (root) => {
        const inputEl = root.querySelector('#gmaps-url-input');
        const pasteBtn = root.querySelector('#gmaps-paste-btn');
        const parseBtn = root.querySelector('#gmaps-parse-btn');
        const errEl = root.querySelector('#gmaps-import-error');
        const previewBox = root.querySelector('#gmaps-preview-box');
        const previewTitle = root.querySelector('#gmaps-preview-title');
        const previewSub = root.querySelector('#gmaps-preview-sub');
        const previewList = root.querySelector('#gmaps-preview-list');
        const unplacedNote = root.querySelector('#gmaps-unplaced-note');
        const confirmActions = root.querySelector('#gmaps-confirm-actions');

        const showError = (msg) => {
          errEl.textContent = msg;
          errEl.hidden = false;
        };

        pasteBtn?.addEventListener('click', async () => {
          errEl.hidden = true;
          if (!navigator.clipboard?.readText) {
            showError('クリップボード自動貼付に対応していません。入力欄を長押ししてペーストしてください。');
            inputEl?.focus();
            return;
          }
          try {
            const text = await navigator.clipboard.readText();
            if (text && inputEl) {
              inputEl.value = text.trim();
            } else {
              showError('クリップボードが空でした。');
            }
          } catch {
            showError('クリップボードへのアクセスが許可されませんでした。入力欄を長押ししてペーストしてください。');
            inputEl?.focus();
          }
        });

        const renderPreview = (res) => {
          parsedResult = res;
          previewList.textContent = '';
          confirmActions.textContent = '';
          unplacedNote.hidden = true;
          unplacedNote.textContent = '';

          const wps = isPhotoAssign ? (res.waypoints || []).slice(0, 1) : res.waypoints || [];
          previewTitle.textContent = isPhotoAssign
            ? '検出されたスポット'
            : `抽出された地点（${wps.length}件）`;
          previewSub.textContent =
            res.kind === 'dir' ? 'ルート共有' : res.kind === 'place' ? 'スポット共有' : '';

          wps.forEach((wp, idx) => {
            const row = document.createElement('div');
            row.className = 'gmaps-preview-row';
            const num = document.createElement('span');
            num.className = 'gmaps-preview-num';
            num.textContent = String(idx + 1);
            const body = document.createElement('div');
            body.className = 'gmaps-preview-body';
            const lbl = document.createElement('strong');
            lbl.textContent = wp.label || `地点 ${idx + 1}`;
            const coords = document.createElement('span');
            coords.textContent = `${wp.lat.toFixed(5)}, ${wp.lng.toFixed(5)}`;
            body.appendChild(lbl);
            body.appendChild(coords);
            row.appendChild(num);
            row.appendChild(body);
            previewList.appendChild(row);
          });

          if (!isPhotoAssign && Array.isArray(res.unplacedLabels) && res.unplacedLabels.length > 0) {
            unplacedNote.textContent = `※座標のない地名区間（未配置・要地図指定）: ${res.unplacedLabels.join(' / ')}`;
            unplacedNote.hidden = false;
          }

          if (isPhotoAssign) {
            const applyBtn = document.createElement('button');
            applyBtn.type = 'button';
            applyBtn.className = 'btn btn-primary btn-grow btn-sm';
            applyBtn.textContent = 'この位置を写真に設定';
            applyBtn.addEventListener('click', async () => {
              if (isWorking || !wps[0]) return;
              isWorking = true;
              applyBtn.disabled = true;
              applyBtn.textContent = '設定中...';
              try {
                await onConfirm?.({ mode: 'assign-photo', waypoints: [wps[0]] });
                this.close();
              } catch (err) {
                isWorking = false;
                applyBtn.disabled = false;
                applyBtn.textContent = 'この位置を写真に設定';
                showError(err?.message || '設定に失敗しました。');
              }
            });
            confirmActions.appendChild(applyBtn);
          } else {
            const appendBtn = document.createElement('button');
            appendBtn.type = 'button';
            appendBtn.className = 'btn btn-primary btn-grow btn-sm';
            appendBtn.textContent = existingCount > 0 ? '既存ピンに末尾追加' : 'ルートに追加';
            appendBtn.addEventListener('click', async () => {
              if (isWorking) return;
              isWorking = true;
              appendBtn.disabled = true;
              appendBtn.textContent = '追加中...';
              try {
                await onConfirm?.({ mode: 'append', waypoints: wps });
                this.close();
              } catch (err) {
                isWorking = false;
                appendBtn.disabled = false;
                appendBtn.textContent = existingCount > 0 ? '既存ピンに末尾追加' : 'ルートに追加';
                showError(err?.message || '取り込みに失敗しました。');
              }
            });
            confirmActions.appendChild(appendBtn);

            if (existingCount > 0) {
              const replaceBtn = document.createElement('button');
              replaceBtn.type = 'button';
              replaceBtn.className = 'btn btn-danger-outline btn-sm';
              replaceBtn.textContent = '既存ピンを上書き';
              replaceBtn.addEventListener('click', async () => {
                if (isWorking) return;
                if (!window.confirm(`現在の ${existingCount} 件のピンを置き換えますか？（写真データ自体は消えません）`)) {
                  return;
                }
                isWorking = true;
                replaceBtn.disabled = true;
                replaceBtn.textContent = '上書き中...';
                try {
                  await onConfirm?.({ mode: 'replace', waypoints: wps });
                  this.close();
                } catch (err) {
                  isWorking = false;
                  replaceBtn.disabled = false;
                  replaceBtn.textContent = '既存ピンを上書き';
                  showError(err?.message || '上書きに失敗しました。');
                }
              });
              confirmActions.appendChild(replaceBtn);
            }
          }

          previewBox.hidden = false;
        };

        parseBtn?.addEventListener('click', async () => {
          if (isWorking) return;
          errEl.hidden = true;
          previewBox.hidden = true;
          const raw = String(inputEl?.value || '').trim();
          const check = validateGoogleMapsUrl(raw);
          if (!check.ok) {
            showError(check.message);
            return;
          }

          let targetUrl = check.url;
          let resolvedPlace = null;
          let resolvedMeta = null;
          if (check.needsExpand) {
            isWorking = true;
            parseBtn.disabled = true;
            parseBtn.textContent = '短縮URLを展開中...';
            try {
              const resolved = await onResolveUrl?.(check.url);
              if (!resolved?.ok || !resolved?.resolvedUrl) {
                showError(formatResolveErrorMessage(resolved));
                return;
              }
              targetUrl = resolved.resolvedUrl;
              resolvedPlace = resolved.resolvedPlace || null;
              resolvedMeta = {
                geocodeStatus: resolved.geocodeStatus || '',
                geocodeQueryUsed: resolved.geocodeQueryUsed || '',
                geocodeError: resolved.geocodeError || '',
              };
            } finally {
              isWorking = false;
              parseBtn.disabled = false;
              parseBtn.textContent = 'URLを解析してプレビュー';
            }
          }

          const parsed = parseGoogleMapsUrl(targetUrl, resolvedPlace);
          if (!parsed.ok) {
            let errMsg = parsed.message;
            if (resolvedMeta && !resolvedPlace) {
              const diagParts = [];
              if (resolvedMeta.geocodeStatus) diagParts.push(`status: ${resolvedMeta.geocodeStatus}`);
              if (resolvedMeta.geocodeQueryUsed) {
                diagParts.push(`query: ${String(resolvedMeta.geocodeQueryUsed).slice(0, 40)}`);
              } else if (resolvedMeta.geocodeError) {
                diagParts.push(`detail: ${String(resolvedMeta.geocodeError).slice(0, 40)}`);
              }
              if (diagParts.length > 0) {
                errMsg = `${parsed.message}（${diagParts.join(' / ')}）`;
              }
            }
            showError(errMsg);
            return;
          }
          renderPreview(parsed);
        });
      },
    });
  }

  /**
   * 未配置の写真の配置先を選択するボトムシート
   * - 登録済みスポットへの1タップ紐付け / 地図タップ配置 / GoogleマップURL指定
   */
  openUnplacedPhotoAssignModal({
    photo,
    waypoints = [],
    onAttachToWaypoint,
    onPickOnMap,
    onImportUrl,
  }) {
    const safeLabel = String(photo?.label || '写真').trim() || '写真';
    let spotSeq = 0;
    const spotRows = (Array.isArray(waypoints) ? waypoints : []).map((wp) => {
      const isVia = wp.kind === 'via';
      if (!isVia) spotSeq += 1;
      const numLabel = isVia ? '通過' : String(spotSeq);
      const photoCount = Array.isArray(wp.photo_ids)
        ? wp.photo_ids.length
        : wp.photo_id
          ? 1
          : 0;
      const title = wp.label || (isVia ? '通過点' : `スポット ${spotSeq}`);
      return { id: wp.id, isVia, numLabel, photoCount, title };
    });

    const existingSectionHtml =
      spotRows.length > 0
        ? `
        <div class="form-section-box">
          <div class="form-section-title">既存スポットに紐付ける（1タップ）</div>
          <div class="photo-assign-spot-list">
            ${spotRows
              .map(
                (s) => `
              <button type="button" class="photo-assign-spot-btn" data-assign-existing-wp="${escapeHtml(s.id)}">
                <span class="photo-assign-spot-num ${s.isVia ? 'is-via' : ''}">${escapeHtml(s.numLabel)}</span>
                <span class="photo-assign-spot-name">${escapeHtml(s.title)}</span>
                <span class="photo-assign-spot-count">${s.photoCount > 0 ? `📷 ${s.photoCount}枚` : '写真なし'}</span>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `
        : '';

    this._openShell({
      title: '写真の配置先を選択',
      subtitle: '既存スポットに紐付けるか、新しい場所を指定できます',
      bodyHtml: `
        <div class="form-stack">
          <div class="photo-assign-head-preview">
            ${photo?.url ? `<img src="${escapeHtml(photo.url)}" alt="${escapeHtml(safeLabel)}" />` : ''}
            <div class="photo-assign-head-meta">
              <strong>${escapeHtml(safeLabel)}</strong>
              <span>思い出タブの元写真データはそのまま保持されます</span>
            </div>
          </div>

          ${existingSectionHtml}

          <div class="form-section-box">
            <div class="form-section-title">別の方法で場所を指定</div>
            <div class="form-stack" style="gap:8px;">
              <button type="button" class="btn btn-secondary btn-block btn-sm" id="photo-assign-map-tap-btn">
                📍 地図をタップして配置（既存ピンタップも可）
              </button>
              <button type="button" class="btn btn-outline btn-block btn-sm" id="photo-assign-gmaps-url-btn">
                🔗 GoogleマップURLで場所を設定
              </button>
            </div>
          </div>
        </div>
      `,
      onMount: (root) => {
        let busy = false;
        root.querySelectorAll('[data-assign-existing-wp]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            if (busy) return;
            const wpId = btn.getAttribute('data-assign-existing-wp');
            if (!wpId) return;
            busy = true;
            btn.disabled = true;
            try {
              await onAttachToWaypoint?.(wpId);
              this.close();
            } finally {
              busy = false;
            }
          });
        });

        root.querySelector('#photo-assign-map-tap-btn')?.addEventListener('click', () => {
          this.close();
          onPickOnMap?.();
        });

        root.querySelector('#photo-assign-gmaps-url-btn')?.addEventListener('click', () => {
          this.close();
          onImportUrl?.();
        });
      },
    });
  }

  /**
   * MotoLog プライバシーポリシー・利用規約（クローズドβ版 v1.0）全文モーダル
   */
  openPolicyModal({
    policyVersion = APP_CONFIG.POLICY_VERSION || 'v1.0',
    updatedAt = APP_CONFIG.POLICY_UPDATED_AT || '2026-12-20',
  } = {}) {
    this._openShell({
      title: 'プライバシーポリシー・利用規約',
      subtitle: `MotoLog クローズドβ版（${policyVersion}・最終更新 ${updatedAt}）`,
      sheetClass: 'modal-sheet-policy',
      bodyHtml: `
        <div class="policy-doc-body">
          <section class="policy-section">
            <h3>1. 本サービスについて（クローズドβ版）</h3>
            <p>MotoLog（以下「本アプリ」）は、バイク・車の燃費記録、整備・メンテナンス管理、旅・ツーリングの思い出およびルート記録を行う個人開発のクローズドβ版テストサービスです。βテスト期間中は、予告なく機能の変更・仕様調整・一時停止を行う場合があります。</p>
          </section>

          <section class="policy-section">
            <h3>2. 取得する情報と利用目的</h3>
            <ul>
              <li><strong>アカウント情報：</strong>メールアドレス、プロフィール名、ユーザーID、プロフィール画像（認証・クラウド同期・フレンド検索／共有のため）</li>
              <li><strong>車両・記録データ：</strong>車両情報、給油・燃費記録、整備記録、旅の記録、ルート地点、メモ、アップロード写真（アプリ機能提供およびユーザー自身の閲覧・バックアップのため）</li>
              <li><strong>ご意見・不具合報告：</strong>送信されたカテゴリ、本文、任意の添付スクリーンショット、アプリバージョン、簡易環境情報（画面幅・ブラウザ種別・利用タブ名）。※GPS座標やメールアドレスは自動添付しません。</li>
              <li><strong>同意記録：</strong>本規約への同意バージョンおよび同意日時。</li>
            </ul>
          </section>

          <section class="policy-section">
            <h3>3. 写真データおよび位置情報（EXIF）の扱い</h3>
            <ul>
              <li>アップロードされた写真は端末内でリサイズ・JPEG再圧縮して保存します。再圧縮後の画像バイナリからは撮影日時・カメラ情報・GPSなどのEXIFメタデータは自動的に除去されます。</li>
              <li>「旅・お出かけ」機能において写真からGPS座標を読み取る場合や、GoogleマップURL等からスポット座標を登録した場合、その座標は当該旅のルート表示目的でのみデータベースに保存されます。</li>
              <li>共有設定を行っていない非公開の車両・ツーリング・写真・GPS座標を、運営者がアプリ画面から無断で閲覧・利用することはありません。</li>
            </ul>
          </section>

          <section class="policy-section">
            <h3>4. 外部サービスの利用</h3>
            <p>本アプリは以下の外部サービスを利用しています。各サービスのプライバシーポリシーは各提供元をご確認ください。</p>
            <ul>
              <li><strong>Supabase：</strong>ユーザー認証、データベース（RLSによるアクセス制御）、非公開ストレージ、サーバー処理（Edge Functions）</li>
              <li><strong>OpenFreeMap / Stadia Maps / OpenStreetMap：</strong>地図タイル・航空写真・ルート計算の表示</li>
            </ul>
          </section>

          <section class="policy-section">
            <h3>5. 共有機能・禁止事項</h3>
            <ul>
              <li>フレンド機能・招待コードにより車両や旅を共有した場合、共有先メンバーと該当データが共有されます。共有先の管理はご自身の責任で行ってください。</li>
              <li>法令または公序良俗に反する行為、他者の権利を侵害するコンテンツの投稿、本アプリや外部APIへの過度な負荷・不正アクセスを禁止します。</li>
            </ul>
          </section>

          <section class="policy-section">
            <h3>6. 退会（アカウントとデータの完全削除）</h3>
            <p>設定画面の「アカウントを削除（退会）」からいつでも退会できます。退会を実行すると、本人のアカウント情報・登録車両・各種記録・アップロード済み写真・フィードバック履歴・端末内キャッシュは完全に削除され、復元できません。</p>
          </section>

          <section class="policy-section">
            <h3>7. 免責事項・規約の変更</h3>
            <p>本アプリは現状有姿で提供されます。βテスト版につきデータの完全性や継続性を保証するものではありません。重要な記録は設定画面の「JSONバックアップ出力」をご活用ください。本規約は必要に応じて改定することがあり、重要な変更時はアプリ内で通知します。</p>
          </section>

          <section class="policy-section">
            <h3>8. お問い合わせ</h3>
            <p>本アプリに関するご質問・ご要望・不具合のご報告は、設定画面の<strong>「ご意見・不具合報告」</strong>フォーム、またはクローズドβテスト招待時の連絡先までご連絡ください。</p>
          </section>

          <div style="padding-top:8px;">
            <button type="button" class="btn btn-primary btn-block" data-modal-close>閉じる</button>
          </div>
        </div>
      `,
    });
  }

  /**
   * 退会（アカウント完全削除）確認モーダル
   */
  openDeleteAccountModal({ isOwner = false, onConfirmDelete }) {
    this._openShell({
      title: 'アカウントを削除（退会）',
      subtitle: 'この操作は取り消すことができません',
      bodyHtml: isOwner
        ? `
          <div class="owner-protect-box">
            <strong>運営オーナーアカウントは保護されています</strong>
            <p>誤削除による運営不能を防ぐため、オーナー権限（<code>owner_admins</code>）が付与されたアカウントはアプリ画面から退会できません。</p>
          </div>
          <div style="padding-top:14px;">
            <button type="button" class="btn btn-secondary btn-block" data-modal-close>閉じる</button>
          </div>
        `
        : `
          <div class="danger-warning-box">
            <strong>削除されるデータ（復元不可）</strong>
            <ul>
              <li>登録したすべての車両（所有・レンタル・気になる）</li>
              <li>すべての給油・燃費記録・メンテナンス記録・旅ログ</li>
              <li>アップロード済みの全写真・アバター・添付画像</li>
              <li>プロフィール・フレンド関係・ご意見履歴・ログインアカウント</li>
            </ul>
            <p>必要なデータは退会前に設定画面の「JSONバックアップ出力」で保存してください。</p>
          </div>
          <div class="field" style="margin-top:12px;">
            <label for="delete-account-confirm-input">確認のため <strong>削除</strong> または <strong>DELETE</strong> と入力してください</label>
            <input id="delete-account-confirm-input" type="text" autocomplete="off" placeholder="削除 または DELETE" />
          </div>
          <div class="form-error" id="delete-account-error" hidden></div>
          <div style="padding-top:14px; display:flex; gap:8px;">
            <button type="button" class="btn btn-secondary" data-modal-close style="flex:1;">キャンセル</button>
            <button type="button" class="btn btn-danger" id="delete-account-exec-btn" disabled style="flex:1.4;">完全に削除して退会</button>
          </div>
        `,
      onMount: (root) => {
        if (isOwner) return;
        const inputEl = root.querySelector('#delete-account-confirm-input');
        const execBtn = root.querySelector('#delete-account-exec-btn');
        const errEl = root.querySelector('#delete-account-error');
        let busy = false;

        const isConfirmed = () => {
          const val = String(inputEl?.value || '').trim();
          return val === '削除' || val.toUpperCase() === 'DELETE';
        };

        inputEl?.addEventListener('input', () => {
          if (execBtn) execBtn.disabled = busy || !isConfirmed();
          if (errEl) errEl.hidden = true;
        });

        execBtn?.addEventListener('click', async () => {
          if (busy || !isConfirmed()) return;
          busy = true;
          execBtn.disabled = true;
          execBtn.textContent = '削除処理中...';
          if (errEl) errEl.hidden = true;
          try {
            await onConfirmDelete?.();
            this.close();
          } catch (err) {
            busy = false;
            execBtn.disabled = !isConfirmed();
            execBtn.textContent = '完全に削除して退会';
            if (errEl) {
              errEl.textContent = err?.message || '退会処理に失敗しました。時間をおいて再度お試しください。';
              errEl.hidden = false;
            }
          }
        });
      },
    });
  }

  /**
   * オーナー専用：フィードバック運営管理モーダル（全画面／PC大きめパネル）
   */
  openOwnerFeedbackAdminModal({
    reports = [],
    attachmentUrlMap = new Map(),
    onUpdateReport,
    onOpenLightbox,
    onRefresh,
  }) {
    const STATUS_META = {
      received: { label: '受付済み', cls: 'is-received' },
      reviewing: { label: '確認中', cls: 'is-reviewing' },
      planned: { label: '対応予定', cls: 'is-planned' },
      done: { label: '完了', cls: 'is-done' },
      wontfix: { label: '見送り', cls: 'is-wontfix' },
    };
    const CAT_LABELS = {
      bug: '不具合',
      feature: '機能要望',
      ux: '使いやすさ',
      other: 'その他',
    };

    let currentReports = Array.isArray(reports) ? [...reports] : [];
    let currentUrls = attachmentUrlMap instanceof Map ? new Map(attachmentUrlMap) : new Map();
    let activeFilter = 'all';

    const formatDt = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${y}/${m}/${day} ${hh}:${mm}`;
    };

    this._openShell({
      title: '運営管理（ご意見・不具合）',
      subtitle: `全 ${currentReports.length} 件`,
      sheetClass: 'modal-sheet-admin-wide',
      bodyHtml: `
        <div class="owner-fb-toolbar">
          <span class="owner-fb-summary-text" id="owner-fb-summary-sub">全 ${currentReports.length} 件</span>
          <button type="button" class="btn btn-secondary btn-xs" id="owner-fb-refresh-btn">最新を取得</button>
        </div>
        <div class="owner-fb-filter-bar" id="owner-fb-filter-bar" role="tablist" aria-label="ステータス絞り込み"></div>
        <div class="owner-fb-list-body" id="owner-fb-list-body"></div>
      `,
      onMount: (root) => {
        const subEl = root.querySelector('#owner-fb-summary-sub');
        const filterBarEl = root.querySelector('#owner-fb-filter-bar');
        const listBodyEl = root.querySelector('#owner-fb-list-body');
        const refreshBtn = root.querySelector('#owner-fb-refresh-btn');

        const renderBody = () => {
          const counts = {
            all: currentReports.length,
            received: 0,
            reviewing: 0,
            planned: 0,
            done: 0,
            wontfix: 0,
          };
          for (const r of currentReports) {
            if (counts[r.status] != null) counts[r.status] += 1;
          }
          if (subEl) {
            subEl.textContent = `全 ${counts.all} 件 ・ 未確認（受付済み） ${counts.received} 件`;
          }

          const filterTabs = [
            { id: 'all', label: 'すべて' },
            { id: 'received', label: '受付済み' },
            { id: 'reviewing', label: '確認中' },
            { id: 'planned', label: '対応予定' },
            { id: 'done', label: '完了' },
            { id: 'wontfix', label: '見送り' },
          ];
          if (filterBarEl) {
            filterBarEl.innerHTML = filterTabs
              .map(
                (t) => `
                <button type="button" class="owner-fb-filter-chip ${activeFilter === t.id ? 'is-active' : ''}" data-owner-fb-filter="${t.id}" role="tab" aria-selected="${activeFilter === t.id ? 'true' : 'false'}">
                  ${escapeHtml(t.label)} <span class="owner-fb-filter-cnt">${counts[t.id]}</span>
                </button>
              `
              )
              .join('');
            filterBarEl.querySelectorAll('[data-owner-fb-filter]').forEach((btn) => {
              btn.addEventListener('click', () => {
                activeFilter = btn.getAttribute('data-owner-fb-filter') || 'all';
                renderBody();
              });
            });
          }

          const filtered =
            activeFilter === 'all'
              ? currentReports
              : currentReports.filter((r) => r.status === activeFilter);

          if (!listBodyEl) return;
          if (filtered.length === 0) {
            listBodyEl.innerHTML = `
              <div class="empty-state" style="padding:32px 14px;">
                <div class="empty-state-icon">📭</div>
                <h3>該当する報告はありません</h3>
                <p>別のステータスフィルタを選択するか、右上の「更新」で最新状態を取得できます。</p>
              </div>
            `;
            return;
          }

          listBodyEl.innerHTML = filtered
            .map((r) => {
              const st = STATUS_META[r.status] || STATUS_META.received;
              const catLabel = CAT_LABELS[r.category] || 'その他';
              const attUrl = r.attachment_path ? currentUrls.get(r.attachment_path) || '' : '';
              const ci = r.client_info && typeof r.client_info === 'object' ? r.client_info : {};
              const envParts = [
                r.app_version ? `アプリ ${r.app_version}` : '',
                ci.viewport ? `画面 ${ci.viewport}` : '',
                ci.activeTab ? `タブ ${ci.activeTab}` : '',
              ].filter(Boolean);
              const uidShort = r.user_id ? String(r.user_id).slice(0, 8) : '';

              return `
                <article class="owner-fb-card" data-owner-fb-card="${escapeHtml(r.id)}">
                  <div class="owner-fb-card-head">
                    <div class="owner-fb-badges">
                      <span class="fb-cat-badge is-${escapeHtml(r.category || 'other')}">${escapeHtml(catLabel)}</span>
                      <span class="fb-status-badge ${st.cls}">${escapeHtml(st.label)}</span>
                    </div>
                    <span class="owner-fb-date">${escapeHtml(formatDt(r.created_at))}</span>
                  </div>
                  <p class="owner-fb-message">${escapeHtml(r.message || '').replace(/\n/g, '<br>')}</p>
                  ${
                    attUrl
                      ? `
                    <button type="button" class="fb-attach-thumb-btn" data-owner-fb-zoom="${escapeHtml(attUrl)}" aria-label="添付スクリーンショットを拡大">
                      <img src="${escapeHtml(attUrl)}" alt="添付スクリーンショット" loading="lazy" />
                      <span>🔍 添付画像を拡大</span>
                    </button>
                  `
                      : ''
                  }
                  <div class="owner-fb-env">
                    ${envParts.length ? `<span>${escapeHtml(envParts.join(' / '))}</span>` : ''}
                    ${uidShort ? `<span>送信ID: ${escapeHtml(uidShort)}…</span>` : ''}
                  </div>
                  <div class="owner-fb-edit-box">
                    <div class="owner-fb-edit-row">
                      <label class="owner-fb-edit-label" for="owner-fb-status-${escapeHtml(r.id)}">ステータス</label>
                      <select class="owner-fb-status-select" id="owner-fb-status-${escapeHtml(r.id)}" data-owner-fb-status="${escapeHtml(r.id)}">
                        ${Object.entries(STATUS_META)
                          .map(
                            ([k, meta]) =>
                              `<option value="${k}" ${r.status === k ? 'selected' : ''}>${escapeHtml(meta.label)}</option>`
                          )
                          .join('')}
                      </select>
                    </div>
                    <div class="field" style="margin:0;">
                      <label for="owner-fb-reply-${escapeHtml(r.id)}">オーナー返信（任意・最大1000文字）</label>
                      <textarea id="owner-fb-reply-${escapeHtml(r.id)}" rows="2" maxlength="1000" placeholder="テスターへ表示される返信コメントを入力..." data-owner-fb-reply="${escapeHtml(r.id)}">${escapeHtml(r.owner_reply || '')}</textarea>
                    </div>
                    <div class="owner-fb-edit-actions">
                      <span class="owner-fb-save-note" data-owner-fb-note="${escapeHtml(r.id)}"></span>
                      <button type="button" class="btn btn-primary btn-xs" data-owner-fb-save="${escapeHtml(r.id)}">ステータス・返信を保存</button>
                    </div>
                  </div>
                </article>
              `;
            })
            .join('');

          listBodyEl.querySelectorAll('[data-owner-fb-zoom]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const url = btn.getAttribute('data-owner-fb-zoom');
              if (url) onOpenLightbox?.(url);
            });
          });

          listBodyEl.querySelectorAll('[data-owner-fb-save]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const reportId = btn.getAttribute('data-owner-fb-save');
              if (!reportId) return;
              const statusEl = listBodyEl.querySelector(`[data-owner-fb-status="${CSS.escape(reportId)}"]`);
              const replyEl = listBodyEl.querySelector(`[data-owner-fb-reply="${CSS.escape(reportId)}"]`);
              const noteEl = listBodyEl.querySelector(`[data-owner-fb-note="${CSS.escape(reportId)}"]`);
              const nextStatus = statusEl?.value || 'received';
              const nextReply = replyEl?.value || '';

              btn.disabled = true;
              btn.textContent = '保存中...';
              if (noteEl) noteEl.textContent = '';
              try {
                const updated = await onUpdateReport?.(reportId, {
                  status: nextStatus,
                  ownerReply: nextReply,
                });
                if (updated) {
                  const idx = currentReports.findIndex((item) => String(item.id) === String(reportId));
                  if (idx >= 0) {
                    currentReports[idx] = { ...currentReports[idx], ...updated };
                  }
                }
                renderBody();
              } catch (err) {
                btn.disabled = false;
                btn.textContent = 'ステータス・返信を保存';
                if (noteEl) {
                  noteEl.textContent = err?.message || '保存に失敗しました';
                  noteEl.classList.add('is-error');
                }
              }
            });
          });
        };

        refreshBtn?.addEventListener('click', async () => {
          if (typeof onRefresh !== 'function') return;
          refreshBtn.disabled = true;
          refreshBtn.textContent = '更新中...';
          try {
            const res = await onRefresh();
            if (Array.isArray(res?.reports)) currentReports = res.reports;
            if (res?.attachmentUrlMap instanceof Map) currentUrls = res.attachmentUrlMap;
            renderBody();
          } finally {
            refreshBtn.disabled = false;
            refreshBtn.textContent = '更新';
          }
        });

        renderBody();
      },
    });
  }

  /**
   * ログアウト確認モーダル
   */
  openLogoutConfirmModal({ isSupabaseMode = true, pendingSyncCount = 0, onConfirmLogout }) {
    const syncNote =
      isSupabaseMode && pendingSyncCount > 0
        ? `<p class="logout-confirm-warn">※未同期の記録が ${Number(pendingSyncCount)} 件あります（オンライン復帰後に自動送信されるため通常はそのままお使いいただけます）。</p>`
        : '';

    this._openShell({
      title: 'ログアウトしますか？',
      subtitle: isSupabaseMode ? 'サインアウトの確認' : 'ログイン画面へ戻ります',
      bodyHtml: `
        <div class="form-stack">
          <p class="settings-desc" style="margin:0;color:#334155;font-size:13.5px;line-height:1.6;">
            端末内の画像キャッシュは安全のため削除されます。再度ログインすればデータはそのまま表示されます。
          </p>
          ${syncNote}
          <div style="display:flex;gap:8px;padding-top:8px;">
            <button type="button" class="btn btn-secondary" data-modal-close style="flex:1;">キャンセル</button>
            <button type="button" class="btn btn-danger" id="confirm-logout-exec-btn" style="flex:1;">ログアウト</button>
          </div>
        </div>
      `,
      onMount: (root) => {
        const execBtn = root.querySelector('#confirm-logout-exec-btn');
        let busy = false;
        execBtn?.addEventListener('click', async () => {
          if (busy) return;
          busy = true;
          execBtn.disabled = true;
          execBtn.textContent = '処理中...';
          try {
            await onConfirmLogout?.();
            this.close();
          } catch {
            busy = false;
            execBtn.disabled = false;
            execBtn.textContent = 'ログアウト';
          }
        });
      },
    });
  }

  /**
   * パスワード再設定メール送信モーダル（連打防止クールダウン＆登録有無非露出）
   */
  openPasswordResetRequestModal({ defaultEmail = '', onSubmitEmail }) {
    this._openShell({
      title: 'パスワードの再設定',
      subtitle: '登録メールアドレス宛に再設定用リンクを送信します',
      bodyHtml: `
        <form id="pw-reset-request-form" class="form-stack">
          <div class="field">
            <label for="pw-reset-email">メールアドレス</label>
            <input id="pw-reset-email" name="email" type="email" autocomplete="email" required placeholder="rider@example.com" value="${escapeHtml(defaultEmail || '')}" />
          </div>
          <div class="form-error" id="pw-reset-error" hidden></div>
          <div class="pw-reset-sent-box" id="pw-reset-sent" hidden></div>
          <div style="display:flex;gap:8px;padding-top:4px;">
            <button type="button" class="btn btn-secondary" data-modal-close style="flex:1;">閉じる</button>
            <button type="submit" class="btn btn-primary" id="pw-reset-submit-btn" style="flex:1.4;">再設定メールを送信</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#pw-reset-request-form');
        const emailInput = root.querySelector('#pw-reset-email');
        const errEl = root.querySelector('#pw-reset-error');
        const sentEl = root.querySelector('#pw-reset-sent');
        const submitBtn = root.querySelector('#pw-reset-submit-btn');
        let busy = false;
        let cooldownTimer = null;

        const startCooldown = (sec = 15) => {
          let remain = sec;
          if (cooldownTimer) clearInterval(cooldownTimer);
          const tick = () => {
            if (!submitBtn || !submitBtn.isConnected) {
              clearInterval(cooldownTimer);
              cooldownTimer = null;
              return;
            }
            if (remain <= 0) {
              clearInterval(cooldownTimer);
              cooldownTimer = null;
              submitBtn.disabled = false;
              submitBtn.textContent = '再設定メールを再送信';
              return;
            }
            submitBtn.disabled = true;
            submitBtn.textContent = `再送信まで ${remain} 秒`;
            remain -= 1;
          };
          tick();
          cooldownTimer = setInterval(tick, 1000);
        };

        form?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (busy || submitBtn?.disabled) return;
          const email = String(emailInput?.value || '').trim();
          if (errEl) errEl.hidden = true;
          if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            if (errEl) {
              errEl.textContent = '有効なメールアドレスを入力してください。';
              errEl.hidden = false;
            }
            return;
          }
          busy = true;
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = '送信中...';
          }
          try {
            await onSubmitEmail?.(email);
          } catch (err) {
            // レート制限やオフライン等のみ通知し、アカウント存在有無は推測させない
            const msg = String(err?.message || '').toLowerCase();
            if (msg.includes('rate') || msg.includes('limit') || msg.includes('offline') || msg.includes('オフライン')) {
              if (errEl) {
                errEl.textContent = '送信に失敗しました。少し時間をおいてから再度お試しください。';
                errEl.hidden = false;
              }
              busy = false;
              if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = '再設定メールを送信';
              }
              return;
            }
          }
          busy = false;
          if (sentEl) {
            sentEl.textContent =
              '入力されたメールアドレス宛に、再設定用のリンクを送信しました（届かない場合は迷惑メールフォルダもご確認ください）。';
            sentEl.hidden = false;
          }
          startCooldown(15);
        });
      },
    });
  }

  /**
   * 新しいパスワードの設定モーダル（PASSWORD_RECOVERY 復帰時）
   */
  openNewPasswordModal({ onSubmitPassword }) {
    this._openShell({
      title: '新しいパスワードの設定',
      subtitle: '6文字以上の新しいパスワードを入力してください',
      bodyHtml: `
        <form id="new-password-form" class="form-stack">
          <div class="field">
            <label for="new-password-input">新しいパスワード</label>
            <div class="pw-input-wrap">
              <input id="new-password-input" name="password" type="password" autocomplete="new-password" required minlength="6" placeholder="6文字以上" />
              <button type="button" class="pw-toggle-btn" data-toggle-pw="new-password-input" aria-label="パスワードを表示">表示</button>
            </div>
          </div>
          <div class="field">
            <label for="new-password-confirm-input">新しいパスワード（確認）</label>
            <div class="pw-input-wrap">
              <input id="new-password-confirm-input" name="password_confirm" type="password" autocomplete="new-password" required minlength="6" placeholder="もう一度入力" />
              <button type="button" class="pw-toggle-btn" data-toggle-pw="new-password-confirm-input" aria-label="確認用パスワードを表示">表示</button>
            </div>
          </div>
          <div class="form-error" id="new-password-error" hidden></div>
          <div style="display:flex;gap:8px;padding-top:6px;">
            <button type="button" class="btn btn-secondary" data-modal-close style="flex:1;">あとで</button>
            <button type="submit" class="btn btn-primary" id="new-password-submit-btn" style="flex:1.5;">パスワードを更新</button>
          </div>
        </form>
      `,
      onMount: (root) => {
        const form = root.querySelector('#new-password-form');
        const pw1 = root.querySelector('#new-password-input');
        const pw2 = root.querySelector('#new-password-confirm-input');
        const errEl = root.querySelector('#new-password-error');
        const submitBtn = root.querySelector('#new-password-submit-btn');
        let busy = false;

        root.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const targetId = btn.getAttribute('data-toggle-pw');
            const input = targetId ? root.querySelector(`#${targetId}`) : null;
            if (!input) return;
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.textContent = show ? '隠す' : '表示';
          });
        });

        form?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (busy) return;
          if (errEl) errEl.hidden = true;
          const v1 = String(pw1?.value || '');
          const v2 = String(pw2?.value || '');
          if (v1.length < 6) {
            if (errEl) {
              errEl.textContent = 'パスワードは 6 文字以上で入力してください。';
              errEl.hidden = false;
            }
            return;
          }
          if (v1 !== v2) {
            if (errEl) {
              errEl.textContent = '確認用パスワードが一致しません。';
              errEl.hidden = false;
            }
            return;
          }
          busy = true;
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = '更新中...';
          }
          try {
            await onSubmitPassword?.(v1);
            this.close();
          } catch (err) {
            busy = false;
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = 'パスワードを更新';
            }
            if (errEl) {
              errEl.textContent = err?.message || 'パスワードの更新に失敗しました。再設定リンクをもう一度お試しください。';
              errEl.hidden = false;
            }
          }
        });
      },
    });
  }
}
