import { escapeHtml } from '../utils/currency.js';

/**
 * フルスクリーン写真拡大ビューア（ライトボックス）
 * 2本指ピンチズーム（1.0x〜4.0x）・拡大時パン移動・前後切替・下スワイプ閉じ対応
 * ※シングルタップ／ダブルタップによる拡大は廃止
 */
const MIN_SCALE = 1;
const MAX_SCALE = 4;
const SLIDE_GAP_PX = 18;
const EDGE_RUBBER_FACTOR = 0.28;
const SLIDE_ANIM_MS = 300;
const SLIDE_ANIM_REDUCED_MS = 100;

export class PhotoLightbox {
  constructor() {
    this.el = null;
    this.photos = [];
    this.index = 0;
    this.caption = '';
    this.options = null;
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this.touchStartX = 0;
    this.touchStartY = 0;
    this._lastGestureEndAt = 0;
    this._busyAction = false;
    this._dateEditorOpen = false;
    this._isSliding = false;
    this._slideTimer = null;
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onResize = () => {
      if (this.el?.classList.contains('is-open') && !this._isSliding) {
        this._positionTrack(0, false);
      }
    };
  }

  _syncBodyScrollLock() {
    const anyOpen = Boolean(
      document.querySelector('.modal-root.is-open, .lightbox-overlay.is-open, .cover-crop-overlay')
    );
    document.body.classList.toggle('modal-open', anyOpen);
    document.documentElement.classList.toggle('modal-open', anyOpen);
  }

  open(photos = [], startIndex = 0, caption = '', options = null) {
    if (!photos.length) return;
    this.photos = [...photos];
    this.index = Math.max(0, Math.min(startIndex, this.photos.length - 1));
    this.caption = caption;
    this.options = options && typeof options === 'object' ? options : null;
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this._busyAction = false;

    if (!this.el) {
      this._createEl();
    }

    this._resetSwipeVisuals();
    this._render();
    this._applyTransform(false);
    this.el.classList.add('is-open');
    this._positionTrack(0, false);
    requestAnimationFrame(() => this._positionTrack(0, false));
    this._syncBodyScrollLock();
    document.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('resize', this._onResize);
  }

  close() {
    if (!this.el) return;
    if (this._slideTimer) {
      clearTimeout(this._slideTimer);
      this._slideTimer = null;
    }
    this._isSliding = false;
    this._resetSwipeVisuals();
    this._resetZoom(false);
    this.options = null;
    this._busyAction = false;
    this._dateEditorOpen = false;
    this.el.classList.remove('is-open');
    this._syncBodyScrollLock();
    document.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('resize', this._onResize);
  }

  refreshToolbar() {
    if (!this.el || !this.el.classList.contains('is-open')) return;
    this._renderToolbarAndCaption();
  }

  removeAt(index) {
    if (!this.el || index < 0 || index >= this.photos.length) return;
    this.photos.splice(index, 1);
    if (this.photos.length === 0) {
      this.close();
      return;
    }
    this.index = Math.max(0, Math.min(index, this.photos.length - 1));
    this._resetZoom(false);
    this._render();
  }

  _getSlideDurationMs() {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return SLIDE_ANIM_REDUCED_MS;
    }
    return SLIDE_ANIM_MS;
  }

  _getSlideStepPx() {
    const stage = this.el?.querySelector('.lightbox-stage');
    const w = stage?.clientWidth || window.innerWidth || 375;
    return w + SLIDE_GAP_PX;
  }

  _positionTrack(offsetPx = 0, animate = false) {
    const track = this.el?.querySelector('.lightbox-carousel-track');
    if (!track) return;
    const base = -this._getSlideStepPx();
    const x = base + offsetPx;
    if (animate) {
      const ms = this._getSlideDurationMs();
      track.style.transition = `transform ${ms}ms cubic-bezier(0.22, 1, 0.36, 1)`;
    } else {
      track.style.transition = 'none';
    }
    track.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
  }

  _resetSwipeVisuals() {
    if (!this.el) return;
    this.el.classList.remove('is-dragging');
    this.el.style.backgroundColor = '';
    const imgWrap = this.el.querySelector('.lightbox-img-wrap');
    if (imgWrap) {
      imgWrap.classList.remove('is-snapping-back', 'is-dismissing');
      imgWrap.style.transform = '';
      imgWrap.style.opacity = '';
    }
    this._positionTrack(0, false);
  }

  _resetZoom(animate = false) {
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this._applyTransform(animate);
  }

  _clampPan(scale, panX, panY) {
    if (!this.el || scale <= 1.001) {
      return { x: 0, y: 0 };
    }
    const stage = this.el.querySelector('.lightbox-stage');
    const img = this.el.querySelector('.lightbox-img');
    if (!stage || !img) {
      return { x: panX, y: panY };
    }
    const stageW = stage.clientWidth || window.innerWidth;
    const stageH = stage.clientHeight || window.innerHeight;
    const baseW = img.offsetWidth || stageW;
    const baseH = img.offsetHeight || stageH;
    const maxX = Math.max(0, (baseW * scale - stageW) / 2);
    const maxY = Math.max(0, (baseH * scale - stageH) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, panX)),
      y: Math.max(-maxY, Math.min(maxY, panY)),
    };
  }

  _applyTransform(animate = false) {
    if (!this.el) return;
    const img = this.el.querySelector('.lightbox-img');
    if (!img) return;
    img.classList.toggle('is-pinch-animating', animate);
    if (this.scale <= 1.001) {
      img.style.transform = '';
      this.el.classList.remove('is-zoomed-in');
    } else {
      img.style.transform = `translate3d(${this.panX.toFixed(2)}px, ${this.panY.toFixed(2)}px, 0) scale(${this.scale.toFixed(4)})`;
      this.el.classList.add('is-zoomed-in');
    }
  }

  _createEl() {
    const el = document.createElement('div');
    el.className = 'lightbox-overlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', '写真の拡大表示');
    el.innerHTML = `
      <div class="lightbox-topbar">
        <span class="lightbox-counter">1 / 1</span>
        <div class="lightbox-actions">
          <button type="button" class="lightbox-icon-btn lightbox-star-btn" data-action="toggle-star" aria-label="ベストショット登録" hidden>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M12 3.2l2.68 5.43 6 .87-4.34 4.23 1.02 5.97L12 16.88l-5.36 2.82 1.02-5.97L3.32 9.5l6-.87L12 3.2z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none" />
            </svg>
          </button>
          <button type="button" class="lightbox-icon-btn lightbox-pin-btn" data-action="toggle-pin" aria-label="先頭に固定" hidden>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M15.2 3.8l5 5-1.5 1.5-1.1-.4-3.7 3.7.7 3.1-1.4 1.4-3.2-3.2-4.6 4.6-1.1-1.1 4.6-4.6-3.2-3.2 1.4-1.4 3.1.7 3.7-3.7-.4-1.1 1.7-1.3z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none" />
            </svg>
          </button>
          <button type="button" class="lightbox-icon-btn lightbox-adjust-btn" data-action="adjust-position" aria-label="表示位置を調整" hidden>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M6.5 3.5v13a1 1 0 0 0 1 1h13M3.5 6.5h13a1 1 0 0 1 1 1v13" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none" />
            </svg>
          </button>
          <button type="button" class="lightbox-icon-btn lightbox-delete-btn" data-action="delete" aria-label="写真を削除" hidden>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M4.5 7h15M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2m-7.5 0l.9 11.8A1.8 1.8 0 0 0 9.7 20.5h4.6a1.8 1.8 0 0 0 1.8-1.7L17 7M10 11v5.5M14 11v5.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none" />
            </svg>
          </button>
          <button type="button" class="lightbox-btn lightbox-close" data-action="close" aria-label="閉じる">✕</button>
        </div>
      </div>
      <div class="lightbox-stage">
        <button type="button" class="lightbox-nav prev" data-action="prev" aria-label="前の写真">‹</button>
        <div class="lightbox-img-wrap">
          <div class="lightbox-carousel-track">
            <div class="lightbox-slide is-prev">
              <img class="lightbox-slide-img" data-slot="prev" src="" alt="" decoding="async" draggable="false" />
            </div>
            <div class="lightbox-slide is-curr">
              <img class="lightbox-img" data-slot="curr" src="" alt="拡大写真" decoding="async" draggable="false" />
            </div>
            <div class="lightbox-slide is-next">
              <img class="lightbox-slide-img" data-slot="next" src="" alt="" decoding="async" draggable="false" />
            </div>
          </div>
        </div>
        <button type="button" class="lightbox-nav next" data-action="next" aria-label="次の写真">›</button>
      </div>
      <div class="lightbox-footer">
        <div class="lightbox-footer-row">
          <div class="lightbox-caption"></div>
          <button type="button" class="lightbox-date-pill" data-action="open-date-editor" aria-label="撮影日を編集" hidden>
            <span class="lightbox-date-pill-text"></span>
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" />
            </svg>
          </button>
        </div>
        <div class="lightbox-date-editor" hidden>
          <input type="date" class="lightbox-date-input" aria-label="撮影日" />
          <div class="lightbox-date-editor-actions">
            <button type="button" class="lightbox-date-btn is-cancel" data-action="cancel-date">キャンセル</button>
            <button type="button" class="lightbox-date-btn is-save" data-action="save-date">保存</button>
          </div>
        </div>
        <div class="lightbox-custom-action-row" hidden>
          <button type="button" class="lightbox-custom-action-btn" data-action="footer-custom"></button>
        </div>
      </div>
    `;

    // フッター内のタップ・スワイプが背後の画像操作や背景閉じと競合しないよう完全隔離
    const footerEl = el.querySelector('.lightbox-footer');
    if (footerEl) {
      ['touchstart', 'touchmove', 'touchend', 'pointerdown'].forEach((evtName) => {
        footerEl.addEventListener(evtName, (ev) => ev.stopPropagation(), { passive: true });
      });
    }

    el.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (btn) {
        const action = btn.getAttribute('data-action');
        if (action === 'close') this.close();
        if (action === 'prev') this._step(-1);
        if (action === 'next') this._step(1);
        if (action === 'open-date-editor') {
          e.stopPropagation();
          this._openDateEditor();
          return;
        }
        if (action === 'cancel-date') {
          e.stopPropagation();
          this._dateEditorOpen = false;
          this._renderToolbarAndCaption();
          return;
        }
        if (action === 'footer-custom' && typeof this.options?.footerAction?.onClick === 'function' && !this._busyAction) {
          e.stopPropagation();
          this._busyAction = true;
          try {
            await this.options.footerAction.onClick(this.index);
          } finally {
            this._busyAction = false;
            this.refreshToolbar();
          }
          return;
        }
        if (action === 'save-date' && this.options?.onUpdateDate && !this._busyAction) {
          e.stopPropagation();
          const input = this.el.querySelector('.lightbox-date-input');
          const nextDate = String(input?.value || '').trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
          this._busyAction = true;
          try {
            await this.options.onUpdateDate(this.index, nextDate);
            this._dateEditorOpen = false;
          } finally {
            this._busyAction = false;
            this.refreshToolbar();
          }
          return;
        }
        if (action === 'toggle-star' && this.options?.onToggleStar && !this._busyAction) {
          this._busyAction = true;
          try {
            await this.options.onToggleStar(this.index);
          } finally {
            this._busyAction = false;
            this.refreshToolbar();
          }
        }
        if (action === 'toggle-pin' && this.options?.onTogglePin && !this._busyAction) {
          this._busyAction = true;
          try {
            await this.options.onTogglePin(this.index);
          } finally {
            this._busyAction = false;
            this.refreshToolbar();
          }
        }
        if (action === 'adjust-position' && this.options?.onAdjustPosition && !this._busyAction) {
          this._busyAction = true;
          try {
            await this.options.onAdjustPosition(this.index);
          } finally {
            this._busyAction = false;
            this.refreshToolbar();
          }
        }
        if (action === 'delete' && this.options?.onDelete && !this._busyAction) {
          this._busyAction = true;
          try {
            await this.options.onDelete(this.index);
          } finally {
            this._busyAction = false;
            this.refreshToolbar();
          }
        }
        return;
      }
      if (performance.now() - this._lastGestureEndAt < 260) {
        return;
      }
      if (
        e.target === el ||
        e.target.classList.contains('lightbox-stage') ||
        e.target.classList.contains('lightbox-img-wrap') ||
        e.target.classList.contains('lightbox-carousel-track') ||
        e.target.classList.contains('lightbox-slide')
      ) {
        this.close();
      }
    });

    el.querySelectorAll('.lightbox-img, .lightbox-slide-img').forEach((imgNode) => {
      // シングルタップ・ダブルタップによるズーム切替は完全無効（背景閉じ誤爆のみ抑止）
      imgNode.addEventListener('click', (e) => {
        e.stopPropagation();
      });
      imgNode.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      imgNode.addEventListener('contextmenu', (e) => {
        e.preventDefault();
      });
    });

    const stage = el.querySelector('.lightbox-stage');
    const imgWrap = el.querySelector('.lightbox-img-wrap');
    let gesture = 'idle'; // 'idle' | 'pending' | 'horizontal' | 'vertical' | 'pinch' | 'pan'
    let dragOriginY = 0;
    let dragOriginX = 0;
    let currentDy = 0;
    let currentDx = 0;
    let samples = [];
    let hSamples = [];

    // ピンチ・パン用状態
    let pinchStartDist = 1;
    let pinchStartScale = 1;
    let pinchStartPanX = 0;
    let pinchStartPanY = 0;
    let pinchStartMidX = 0;
    let pinchStartMidY = 0;
    let panOriginX = 0;
    let panOriginY = 0;
    let panStartX = 0;
    let panStartY = 0;

    const getStageCenter = () => {
      const rect = stage.getBoundingClientRect();
      return {
        cx: rect.left + rect.width / 2,
        cy: rect.top + rect.height / 2,
      };
    };

    const startPinch = (t1, t2) => {
      if (gesture === 'vertical' || gesture === 'horizontal') {
        this._resetSwipeVisuals();
      }
      const { cx, cy } = getStageCenter();
      pinchStartDist = Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY));
      pinchStartScale = this.scale;
      pinchStartPanX = this.panX;
      pinchStartPanY = this.panY;
      pinchStartMidX = (t1.clientX + t2.clientX) / 2 - cx;
      pinchStartMidY = (t1.clientY + t2.clientY) / 2 - cy;
      gesture = 'pinch';
    };

    const startPan = (clientX, clientY) => {
      panOriginX = clientX;
      panOriginY = clientY;
      panStartX = this.panX;
      panStartY = this.panY;
      gesture = 'pan';
    };

    const recordSample = (y) => {
      const now = performance.now();
      samples.push({ y, t: now });
      const cutoff = now - 130;
      while (samples.length > 2 && samples[0].t < cutoff) {
        samples.shift();
      }
    };

    const getVelocity = () => {
      if (samples.length < 2) return 0;
      const latest = samples[samples.length - 1];
      let ref = samples[0];
      for (let i = samples.length - 2; i >= 0; i -= 1) {
        ref = samples[i];
        if (latest.t - ref.t >= 40) break;
      }
      const dt = latest.t - ref.t;
      return dt > 0 ? (latest.y - ref.y) / dt : 0;
    };

    const recordHorizontalSample = (x) => {
      const now = performance.now();
      hSamples.push({ x, t: now });
      const cutoff = now - 120;
      while (hSamples.length > 2 && hSamples[0].t < cutoff) {
        hSamples.shift();
      }
    };

    const getHorizontalVelocity = () => {
      if (hSamples.length < 2) return 0;
      const latest = hSamples[hSamples.length - 1];
      let ref = hSamples[0];
      for (let i = hSamples.length - 2; i >= 0; i -= 1) {
        ref = hSamples[i];
        if (latest.t - ref.t >= 35) break;
      }
      const dt = latest.t - ref.t;
      return dt > 0 ? (latest.x - ref.x) / dt : 0;
    };

    stage.addEventListener(
      'touchstart',
      (e) => {
        if (this._isSliding) return;
        if (e.touches.length === 2) {
          if (e.cancelable) e.preventDefault();
          startPinch(e.touches[0], e.touches[1]);
          return;
        }
        if (e.touches.length === 1) {
          const touch = e.touches[0];
          if (this.scale > 1.02) {
            startPan(touch.clientX, touch.clientY);
            return;
          }
          this.touchStartX = touch.clientX;
          this.touchStartY = touch.clientY;
          gesture = 'pending';
          currentDy = 0;
          currentDx = 0;
          samples = [];
          hSamples = [];
        } else {
          gesture = 'idle';
        }
      },
      { passive: false }
    );

    stage.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length === 2) {
          if (e.cancelable) e.preventDefault();
          const t1 = e.touches[0];
          const t2 = e.touches[1];
          if (gesture !== 'pinch') {
            startPinch(t1, t2);
            return;
          }
          const { cx, cy } = getStageCenter();
          const dist = Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY));
          const midX = (t1.clientX + t2.clientX) / 2 - cx;
          const midY = (t1.clientY + t2.clientY) / 2 - cy;
          const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, pinchStartScale * (dist / pinchStartDist)));
          const ratio = nextScale / pinchStartScale;
          const rawPanX = midX - (pinchStartMidX - pinchStartPanX) * ratio;
          const rawPanY = midY - (pinchStartMidY - pinchStartPanY) * ratio;
          const clamped = this._clampPan(nextScale, rawPanX, rawPanY);
          this.scale = nextScale;
          this.panX = clamped.x;
          this.panY = clamped.y;
          this._applyTransform(false);
          return;
        }

        if (e.touches.length !== 1) return;
        const touch = e.touches[0];

        if (gesture === 'pan' && this.scale > 1.02) {
          if (e.cancelable) e.preventDefault();
          const rawPanX = panStartX + (touch.clientX - panOriginX);
          const rawPanY = panStartY + (touch.clientY - panOriginY);
          const clamped = this._clampPan(this.scale, rawPanX, rawPanY);
          this.panX = clamped.x;
          this.panY = clamped.y;
          this._applyTransform(false);
          return;
        }

        if (this.scale > 1.02) return;

        const dx = touch.clientX - this.touchStartX;
        const dy = touch.clientY - this.touchStartY;

        if (gesture === 'pending') {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          if (dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
            gesture = 'vertical';
            dragOriginY = touch.clientY;
            samples = [];
            recordSample(touch.clientY);
            el.classList.add('is-dragging');
            imgWrap.classList.remove('is-snapping-back', 'is-dismissing');
          } else if (Math.abs(dx) >= Math.abs(dy)) {
            gesture = 'horizontal';
            dragOriginX = touch.clientX;
            currentDx = 0;
            hSamples = [];
            recordHorizontalSample(touch.clientX);
            el.classList.add('is-dragging');
          } else {
            return;
          }
        }

        if (gesture === 'horizontal') {
          if (e.cancelable) e.preventDefault();
          currentDx = touch.clientX - dragOriginX;
          recordHorizontalSample(touch.clientX);
          const atStartEdge = this.index === 0 && currentDx > 0;
          const atEndEdge = this.index >= this.photos.length - 1 && currentDx < 0;
          const isEdgeResisted = this.photos.length <= 1 || atStartEdge || atEndEdge;
          const effectiveDx = isEdgeResisted ? currentDx * EDGE_RUBBER_FACTOR : currentDx;
          this._positionTrack(effectiveDx, false);
          return;
        }

        if (gesture === 'vertical') {
          if (e.cancelable) e.preventDefault();
          currentDy = Math.max(0, touch.clientY - dragOriginY);
          recordSample(touch.clientY);
          const scale = Math.max(0.88, 1 - currentDy / 900);
          imgWrap.style.transform = `translate3d(0, ${currentDy}px, 0) scale(${scale})`;
          const alpha = Math.max(0.25, 0.96 - currentDy / 360);
          el.style.backgroundColor = `rgba(2, 6, 23, ${alpha.toFixed(3)})`;
        }
      },
      { passive: false }
    );

    const endLightboxTouch = (e, cancelled = false) => {
      if (gesture === 'pinch') {
        this._lastGestureEndAt = performance.now();
        if (!cancelled && e.touches.length === 1 && this.scale > 1.02) {
          // 2本指→1本指へスムーズにパン移動へ移行
          startPan(e.touches[0].clientX, e.touches[0].clientY);
          return;
        }
        if (this.scale <= 1.03) {
          this._resetZoom(true);
        } else {
          const clamped = this._clampPan(this.scale, this.panX, this.panY);
          this.panX = clamped.x;
          this.panY = clamped.y;
          this._applyTransform(true);
        }
        gesture = 'idle';
        return;
      }

      if (gesture === 'pan') {
        this._lastGestureEndAt = performance.now();
        if (e.touches.length === 0) {
          if (this.scale <= 1.03) {
            this._resetZoom(true);
          } else {
            const clamped = this._clampPan(this.scale, this.panX, this.panY);
            this.panX = clamped.x;
            this.panY = clamped.y;
            this._applyTransform(true);
          }
          gesture = 'idle';
        }
        return;
      }

      if (this.scale > 1.02) {
        gesture = 'idle';
        return;
      }

      if (gesture === 'vertical') {
        const velocity = getVelocity();
        const dy = currentDy;
        gesture = 'idle';
        currentDy = 0;
        samples = [];
        el.classList.remove('is-dragging');
        this._lastGestureEndAt = performance.now();

        if (!cancelled && (dy >= 85 || (dy >= 36 && velocity >= 0.45))) {
          imgWrap.classList.add('is-dismissing');
          imgWrap.style.transform = `translate3d(0, ${Math.round(window.innerHeight * 0.55)}px, 0) scale(0.86)`;
          imgWrap.style.opacity = '0';
          el.style.backgroundColor = 'rgba(2, 6, 23, 0)';
          setTimeout(() => this.close(), 190);
        } else {
          imgWrap.classList.add('is-snapping-back');
          imgWrap.style.transform = 'translate3d(0, 0, 0) scale(1)';
          el.style.backgroundColor = '';
          setTimeout(() => {
            imgWrap.classList.remove('is-snapping-back');
            imgWrap.style.transform = '';
          }, 240);
        }
        return;
      }

      if (gesture === 'horizontal') {
        const vx = getHorizontalVelocity();
        const dx = currentDx;
        gesture = 'idle';
        currentDx = 0;
        hSamples = [];
        el.classList.remove('is-dragging');
        this._lastGestureEndAt = performance.now();

        const stageW = stage.clientWidth || window.innerWidth || 375;
        const canGoNext = this.index < this.photos.length - 1;
        const canGoPrev = this.index > 0;
        const wantsNext = dx < 0;
        const wantsPrev = dx > 0;
        const passedDistance = Math.abs(dx) > stageW * 0.26;
        const passedFlick = Math.abs(vx) >= 0.38 && Math.abs(dx) >= 32;

        if (!cancelled && (passedDistance || passedFlick)) {
          if (wantsNext && canGoNext) {
            this._animateSlideTo(1);
            return;
          }
          if (wantsPrev && canGoPrev) {
            this._animateSlideTo(-1);
            return;
          }
        }
        // 端のゴムバンド抵抗またはしきい値未満 → 滑らかに現在位置へ戻す（ループ禁止）
        this._positionTrack(0, true);
        return;
      }
      gesture = 'idle';
    };

    stage.addEventListener('touchend', (e) => endLightboxTouch(e, false), { passive: true });
    stage.addEventListener('touchcancel', (e) => endLightboxTouch(e, true), { passive: true });

    // PC トラックパッドの2本指ピンチ（ctrlKey + wheel）および拡大時マウスパン対応
    stage.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.008);
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, this.scale * factor));
        if (nextScale <= 1.02) {
          this._resetZoom(false);
          return;
        }
        const { cx, cy } = getStageCenter();
        const cursorX = e.clientX - cx;
        const cursorY = e.clientY - cy;
        const ratio = nextScale / this.scale;
        const rawPanX = cursorX - (cursorX - this.panX) * ratio;
        const rawPanY = cursorY - (cursorY - this.panY) * ratio;
        const clamped = this._clampPan(nextScale, rawPanX, rawPanY);
        this.scale = nextScale;
        this.panX = clamped.x;
        this.panY = clamped.y;
        this._applyTransform(false);
      },
      { passive: false }
    );

    let mousePanning = false;
    stage.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || this.scale <= 1.02) return;
      if (e.target.closest('[data-action]')) return;
      e.preventDefault();
      mousePanning = true;
      startPan(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', (e) => {
      if (!mousePanning || this.scale <= 1.02) return;
      const rawPanX = panStartX + (e.clientX - panOriginX);
      const rawPanY = panStartY + (e.clientY - panOriginY);
      const clamped = this._clampPan(this.scale, rawPanX, rawPanY);
      this.panX = clamped.x;
      this.panY = clamped.y;
      this._applyTransform(false);
    });
    window.addEventListener('mouseup', () => {
      if (!mousePanning) return;
      mousePanning = false;
      this._lastGestureEndAt = performance.now();
      gesture = 'idle';
    });

    document.body.appendChild(el);
    this.el = el;
  }

  _animateSlideTo(delta) {
    const nextIndex = this.index + delta;
    if (nextIndex < 0 || nextIndex >= this.photos.length) return;
    if (this._isSliding) return;

    this._isSliding = true;
    this._dateEditorOpen = false;
    this._resetZoom(false);

    const stepPx = this._getSlideStepPx();
    const targetOffset = delta > 0 ? -stepPx : stepPx;
    this._positionTrack(targetOffset, true);

    const ms = this._getSlideDurationMs();
    if (this._slideTimer) clearTimeout(this._slideTimer);
    this._slideTimer = setTimeout(() => {
      this._slideTimer = null;
      this.index = nextIndex;
      this._render();
      this._positionTrack(0, false);
      this._isSliding = false;
    }, ms + 16);
  }

  _step(delta) {
    if (this.photos.length <= 1 || this._isSliding) return;
    const nextIndex = this.index + delta;
    // 先頭・末尾でのループ完全禁止
    if (nextIndex < 0 || nextIndex >= this.photos.length) return;
    this._animateSlideTo(delta);
  }

  _openDateEditor() {
    if (!this.el || typeof this.options?.getDateInfo !== 'function') return;
    const info = this.options.getDateInfo(this.index);
    if (!info) return;
    this._dateEditorOpen = true;
    this._renderToolbarAndCaption();
    const input = this.el.querySelector('.lightbox-date-input');
    if (input) {
      input.value = info.date || '';
      try {
        input.focus();
      } catch {
        // ignore
      }
    }
  }

  _renderToolbarAndCaption() {
    if (!this.el) return;
    const captionEl = this.el.querySelector('.lightbox-caption');
    const datePillBtn = this.el.querySelector('.lightbox-date-pill');
    const datePillText = this.el.querySelector('.lightbox-date-pill-text');
    const dateEditorEl = this.el.querySelector('.lightbox-date-editor');
    const dateInputEl = this.el.querySelector('.lightbox-date-input');
    const starBtn = this.el.querySelector('.lightbox-star-btn');
    const pinBtn = this.el.querySelector('.lightbox-pin-btn');
    const adjustBtn = this.el.querySelector('.lightbox-adjust-btn');
    const delBtn = this.el.querySelector('.lightbox-delete-btn');
    const customRow = this.el.querySelector('.lightbox-custom-action-row');
    const customBtn = this.el.querySelector('.lightbox-custom-action-btn');

    if (customRow && customBtn) {
      const fa = this.options?.footerAction;
      if (fa && fa.label && typeof fa.onClick === 'function') {
        customBtn.textContent = String(fa.label);
        customBtn.classList.toggle('is-danger', Boolean(fa.danger));
        customRow.hidden = false;
      } else {
        customRow.hidden = true;
      }
    }

    const dynamicCaption =
      typeof this.options?.getCaption === 'function'
        ? this.options.getCaption(this.index)
        : this.caption;
    captionEl.innerHTML = dynamicCaption ? escapeHtml(dynamicCaption) : '';
    captionEl.style.display = dynamicCaption ? 'block' : 'none';

    const dateInfo =
      typeof this.options?.getDateInfo === 'function'
        ? this.options.getDateInfo(this.index)
        : null;

    if (datePillBtn && datePillText && dateEditorEl) {
      if (dateInfo && dateInfo.editable !== false) {
        const displayLabel = dateInfo.date ? dateInfo.date.replace(/-/g, '/') : '日付を設定';
        datePillText.textContent = displayLabel;
        datePillBtn.hidden = Boolean(this._dateEditorOpen);
        dateEditorEl.hidden = !this._dateEditorOpen;
        if (this._dateEditorOpen && dateInputEl && !dateInputEl.value && dateInfo.date) {
          dateInputEl.value = dateInfo.date;
        }
      } else {
        datePillBtn.hidden = true;
        dateEditorEl.hidden = true;
        this._dateEditorOpen = false;
      }
    }

    const state =
      typeof this.options?.getToolbarState === 'function'
        ? this.options.getToolbarState(this.index)
        : null;

    if (!state) {
      if (starBtn) starBtn.hidden = true;
      if (pinBtn) pinBtn.hidden = true;
      if (adjustBtn) adjustBtn.hidden = true;
      if (delBtn) delBtn.hidden = true;
      return;
    }

    if (starBtn) {
      starBtn.hidden = !state.showStar;
      starBtn.classList.toggle('is-starred', Boolean(state.isStarred));
      starBtn.setAttribute('aria-pressed', state.isStarred ? 'true' : 'false');
      starBtn.setAttribute(
        'aria-label',
        state.isStarred ? 'ベストショットから外す' : 'ベストショットに登録'
      );
      starBtn.title = state.isStarred ? 'ベストショット解除' : 'ベストショットに登録';
    }

    if (pinBtn) {
      pinBtn.hidden = !state.showPin;
      pinBtn.classList.toggle('is-pinned', Boolean(state.isPinned));
      pinBtn.setAttribute('aria-pressed', state.isPinned ? 'true' : 'false');
      pinBtn.setAttribute(
        'aria-label',
        state.isPinned ? '先頭固定を解除' : '先頭に固定（最大3枚）'
      );
      pinBtn.title = state.isPinned ? '固定を解除' : '先頭に固定（最大3枚）';
    }

    if (adjustBtn) {
      adjustBtn.hidden = !state.showAdjust;
      adjustBtn.title = '表示位置を調整';
    }

    if (delBtn) {
      delBtn.hidden = !state.showDelete;
      delBtn.classList.toggle('is-disabled', state.canDelete === false);
      delBtn.setAttribute('aria-disabled', state.canDelete === false ? 'true' : 'false');
      delBtn.title =
        state.canDelete === false
          ? state.deleteDisabledReason || 'この写真は削除できません'
          : '写真を削除';
    }
  }

  _render() {
    const url = this.photos[this.index] || '';
    const prevUrl = this.index > 0 ? this.photos[this.index - 1] : '';
    const nextUrl = this.index < this.photos.length - 1 ? this.photos[this.index + 1] : '';
    const img = this.el.querySelector('.lightbox-img');
    const prevImg = this.el.querySelector('.lightbox-slide-img[data-slot="prev"]');
    const nextImg = this.el.querySelector('.lightbox-slide-img[data-slot="next"]');
    const counter = this.el.querySelector('.lightbox-counter');
    const prevBtn = this.el.querySelector('.lightbox-nav.prev');
    const nextBtn = this.el.querySelector('.lightbox-nav.next');

    if (img) img.src = url;
    if (prevImg) {
      if (prevUrl) {
        prevImg.src = prevUrl;
        prevImg.hidden = false;
      } else {
        prevImg.removeAttribute('src');
        prevImg.hidden = true;
      }
    }
    if (nextImg) {
      if (nextUrl) {
        nextImg.src = nextUrl;
        nextImg.hidden = false;
      } else {
        nextImg.removeAttribute('src');
        nextImg.hidden = true;
      }
    }

    this._applyTransform(false);
    this._positionTrack(0, false);
    counter.textContent = `${this.index + 1} / ${this.photos.length}`;

    const showNav = this.photos.length > 1;
    prevBtn.style.display = showNav ? 'flex' : 'none';
    nextBtn.style.display = showNav ? 'flex' : 'none';
    const isAtStart = this.index <= 0;
    const isAtEnd = this.index >= this.photos.length - 1;
    prevBtn.disabled = !showNav || isAtStart;
    nextBtn.disabled = !showNav || isAtEnd;
    prevBtn.classList.toggle('is-edge-disabled', isAtStart);
    nextBtn.classList.toggle('is-edge-disabled', isAtEnd);

    this._renderToolbarAndCaption();
  }

  _handleKeyDown(e) {
    if (e.key === 'Escape') this.close();
    if (e.key === 'ArrowLeft') this._step(-1);
    if (e.key === 'ArrowRight') this._step(1);
  }
}

/**
 * アプリ内の写真サムネイル要素に対する「長押し（450ms）拡大プレビュー」を一元バインドする。
 * - 10px以上の指移動（スクロール）や450ms未満の離しではキャンセルし通常操作を通す
 * - 発動直後の click / contextmenu をブロックし背後の選択・解除を誤発火させない
 */
const LONG_PRESS_DURATION_MS = 450;
const LONG_PRESS_MOVE_THRESHOLD_PX = 10;

const LONG_PRESS_THUMB_SELECTOR = [
  '.trip-cover-timeline-thumb',
  '.photo-preview-card',
  '.spot-photo-preview-card',
  '.spot-multi-preview-item',
  '.photo-thumb-btn',
  '.trip-album-tile',
  '.trip-album-full-tile',
  '.trip-spot-photo-btn',
  '[data-longpress-preview]',
].join(', ');

const LONG_PRESS_GROUP_SELECTOR = [
  '.trip-cover-timeline-strip',
  '.photo-preview-list',
  '.spot-multi-preview-grid',
  '.photo-thumb-grid',
  '.trip-album-grid',
  '.trip-album-full-grid',
  '.trip-spot-photo-grid',
].join(', ');

let longPressBound = false;

export function bindLongPressPhotoPreview(lightbox) {
  if (longPressBound || !lightbox) return;
  longPressBound = true;

  let timerId = null;
  let activeThumb = null;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let triggered = false;
  let suppressClickUntil = 0;

  const extractThumbSrc = (thumb) => {
    if (!thumb) return '';
    const dataUrl = thumb.getAttribute('data-photo-url') || thumb.getAttribute('data-longpress-preview');
    if (dataUrl && dataUrl !== '1' && dataUrl !== 'true') return dataUrl;
    const img = thumb.tagName === 'IMG' ? thumb : thumb.querySelector('img');
    return img?.currentSrc || img?.getAttribute('src') || '';
  };

  const extractThumbCaption = (thumb) => {
    if (!thumb) return '';
    const explicit = thumb.getAttribute('data-caption') || thumb.getAttribute('title');
    if (explicit) return explicit;
    const img = thumb.tagName === 'IMG' ? thumb : thumb.querySelector('img');
    return img?.getAttribute('alt') || '';
  };

  const clearLongPress = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (activeThumb) {
      activeThumb.classList.remove('is-longpressing');
    }
    activeThumb = null;
    activePointerId = null;
  };

  const triggerPreview = (thumb) => {
    const targetSrc = extractThumbSrc(thumb);
    if (!targetSrc) return;

    let urls = [targetSrc];
    let startIndex = 0;

    const group = thumb.closest(LONG_PRESS_GROUP_SELECTOR);
    if (group) {
      const siblings = [...group.querySelectorAll(LONG_PRESS_THUMB_SELECTOR)];
      const collected = [];
      siblings.forEach((el) => {
        const src = extractThumbSrc(el);
        if (!src) return;
        if (el === thumb) startIndex = collected.length;
        collected.push(src);
      });
      if (collected.length) {
        urls = collected;
      }
    }

    triggered = true;
    suppressClickUntil = Date.now() + 700;
    clearLongPress();

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(12);
      }
    } catch {
      // ignore
    }

    lightbox.open(urls, startIndex, extractThumbCaption(thumb));
  };

  const findTargetThumb = (target) => {
    if (!target || !(target instanceof Element)) return null;
    if (target.closest('.lightbox-overlay')) return null;
    if (target.closest('.photo-remove-btn, .cover-remove-btn, input, textarea, select')) return null;
    const thumb = target.closest(LONG_PRESS_THUMB_SELECTOR);
    if (!thumb) return null;
    return extractThumbSrc(thumb) ? thumb : null;
  };

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!e.isPrimary) {
        clearLongPress();
        return;
      }
      const thumb = findTargetThumb(e.target);
      if (!thumb) return;

      clearLongPress();
      triggered = false;
      activeThumb = thumb;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      thumb.classList.add('is-longpressing');

      timerId = setTimeout(() => {
        timerId = null;
        if (!activeThumb) return;
        triggerPreview(activeThumb);
      }, LONG_PRESS_DURATION_MS);
    },
    { passive: true }
  );

  document.addEventListener(
    'pointermove',
    (e) => {
      if (timerId === null || e.pointerId !== activePointerId) return;
      const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
      if (dist >= LONG_PRESS_MOVE_THRESHOLD_PX) {
        clearLongPress();
      }
    },
    { passive: true }
  );

  // iOS Safari でのスクロール・マルチタッチ開始時に確実に長押しをキャンセル
  document.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length > 1) {
        clearLongPress();
      }
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (timerId === null) return;
      if (e.touches.length !== 1) {
        clearLongPress();
        return;
      }
      const t = e.touches[0];
      if (Math.hypot(t.clientX - startX, t.clientY - startY) >= LONG_PRESS_MOVE_THRESHOLD_PX) {
        clearLongPress();
      }
    },
    { passive: true }
  );

  const finishPointer = () => {
    clearLongPress();
  };

  document.addEventListener('pointerup', finishPointer, { passive: true });
  document.addEventListener('pointercancel', finishPointer, { passive: true });
  document.addEventListener(
    'touchend',
    (e) => {
      if (triggered && Date.now() < suppressClickUntil) {
        if (e.cancelable) e.preventDefault();
        triggered = false;
      }
      clearLongPress();
    },
    { passive: false }
  );
  document.addEventListener('touchcancel', finishPointer, { passive: true });
  document.addEventListener('scroll', finishPointer, { capture: true, passive: true });

  // 長押しプレビュー発動直後の click（背後サムネイルの選択・解除）をキャプチャ段階で確実にブロック
  document.addEventListener(
    'click',
    (e) => {
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        suppressClickUntil = 0;
        triggered = false;
      }
    },
    true
  );

  // スマホブラウザ標準の長押しコンテキストメニューを抑止
  document.addEventListener('contextmenu', (e) => {
    if (findTargetThumb(e.target)) {
      e.preventDefault();
    }
  });
}
