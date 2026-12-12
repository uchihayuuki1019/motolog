import { escapeHtml } from '../utils/currency.js';

/**
 * フルスクリーン写真拡大ビューア（ライトボックス）
 * タップ拡大・前後切替・スワイプ対応
 */
export class PhotoLightbox {
  constructor() {
    this.el = null;
    this.photos = [];
    this.index = 0;
    this.zoomed = false;
    this.touchStartX = 0;
    this.touchStartY = 0;
    this._onKeyDown = this._handleKeyDown.bind(this);
  }

  _syncBodyScrollLock() {
    const anyOpen = Boolean(
      document.querySelector('.modal-root.is-open, .lightbox-overlay.is-open, .cover-crop-overlay')
    );
    document.body.classList.toggle('modal-open', anyOpen);
    document.documentElement.classList.toggle('modal-open', anyOpen);
  }

  open(photos = [], startIndex = 0, caption = '') {
    if (!photos.length) return;
    this.photos = photos;
    this.index = Math.max(0, Math.min(startIndex, photos.length - 1));
    this.caption = caption;
    this.zoomed = false;

    if (!this.el) {
      this._createEl();
    }

    this._resetSwipeVisuals();
    this._render();
    this.el.classList.add('is-open');
    this._syncBodyScrollLock();
    document.addEventListener('keydown', this._onKeyDown);
  }

  close() {
    if (!this.el) return;
    this._resetSwipeVisuals();
    this.el.classList.remove('is-open');
    this._syncBodyScrollLock();
    document.removeEventListener('keydown', this._onKeyDown);
    this.zoomed = false;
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
          <button type="button" class="lightbox-btn" data-action="zoom" aria-label="拡大切替">拡大</button>
          <button type="button" class="lightbox-btn lightbox-close" data-action="close" aria-label="閉じる">✕</button>
        </div>
      </div>
      <div class="lightbox-stage">
        <button type="button" class="lightbox-nav prev" data-action="prev" aria-label="前の写真">‹</button>
        <div class="lightbox-img-wrap">
          <img class="lightbox-img" src="" alt="拡大写真" />
        </div>
        <button type="button" class="lightbox-nav next" data-action="next" aria-label="次の写真">›</button>
      </div>
      <div class="lightbox-caption"></div>
    `;

    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (btn) {
        const action = btn.getAttribute('data-action');
        if (action === 'close') this.close();
        if (action === 'prev') this._step(-1);
        if (action === 'next') this._step(1);
        if (action === 'zoom') this._toggleZoom();
        return;
      }
      if (e.target === el || e.target.classList.contains('lightbox-stage')) {
        this.close();
      }
    });

    const img = el.querySelector('.lightbox-img');
    img.addEventListener('click', (e) => {
      e.stopPropagation();
      this._toggleZoom();
    });

    const stage = el.querySelector('.lightbox-stage');
    const imgWrap = el.querySelector('.lightbox-img-wrap');
    let gesture = 'idle'; // 'idle' | 'pending' | 'horizontal' | 'vertical'
    let dragOriginY = 0;
    let currentDy = 0;
    let samples = [];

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

    stage.addEventListener(
      'touchstart',
      (e) => {
        if (this.zoomed || e.touches.length !== 1) {
          gesture = 'idle';
          return;
        }
        this.touchStartX = e.touches[0].clientX;
        this.touchStartY = e.touches[0].clientY;
        gesture = 'pending';
        currentDy = 0;
        samples = [];
      },
      { passive: true }
    );

    stage.addEventListener(
      'touchmove',
      (e) => {
        if (this.zoomed || e.touches.length !== 1) return;
        const touch = e.touches[0];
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
          } else {
            gesture = 'horizontal';
            return;
          }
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
      if (this.zoomed) {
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

      if (gesture === 'horizontal' && !cancelled && e.changedTouches.length === 1) {
        const dx = e.changedTouches[0].clientX - this.touchStartX;
        if (Math.abs(dx) > 45) {
          this._step(dx < 0 ? 1 : -1);
        }
      }
      gesture = 'idle';
    };

    stage.addEventListener('touchend', (e) => endLightboxTouch(e, false), { passive: true });
    stage.addEventListener('touchcancel', (e) => endLightboxTouch(e, true), { passive: true });

    document.body.appendChild(el);
    this.el = el;
  }

  _step(delta) {
    if (this.photos.length <= 1) return;
    this.index = (this.index + delta + this.photos.length) % this.photos.length;
    this.zoomed = false;
    this._render();
  }

  _toggleZoom() {
    this.zoomed = !this.zoomed;
    const img = this.el.querySelector('.lightbox-img');
    const zoomBtn = this.el.querySelector('[data-action="zoom"]');
    img.classList.toggle('is-zoomed', this.zoomed);
    if (zoomBtn) {
      zoomBtn.textContent = this.zoomed ? '標準' : '拡大';
    }
  }

  _render() {
    const url = this.photos[this.index];
    const img = this.el.querySelector('.lightbox-img');
    const counter = this.el.querySelector('.lightbox-counter');
    const captionEl = this.el.querySelector('.lightbox-caption');
    const prevBtn = this.el.querySelector('.lightbox-nav.prev');
    const nextBtn = this.el.querySelector('.lightbox-nav.next');
    const zoomBtn = this.el.querySelector('[data-action="zoom"]');

    img.src = url;
    img.classList.toggle('is-zoomed', this.zoomed);
    counter.textContent = `${this.index + 1} / ${this.photos.length}`;
    if (zoomBtn) zoomBtn.textContent = this.zoomed ? '標準' : '拡大';

    const showNav = this.photos.length > 1;
    prevBtn.style.display = showNav ? 'flex' : 'none';
    nextBtn.style.display = showNav ? 'flex' : 'none';

    captionEl.innerHTML = this.caption ? escapeHtml(this.caption) : '';
    captionEl.style.display = this.caption ? 'block' : 'none';
  }

  _handleKeyDown(e) {
    if (e.key === 'Escape') this.close();
    if (e.key === 'ArrowLeft') this._step(-1);
    if (e.key === 'ArrowRight') this._step(1);
  }
}
