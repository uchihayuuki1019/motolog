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
    this._onKeyDown = this._handleKeyDown.bind(this);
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

    this._render();
    this.el.classList.add('is-open');
    document.body.classList.add('modal-open');
    document.addEventListener('keydown', this._onKeyDown);
  }

  close() {
    if (!this.el) return;
    this.el.classList.remove('is-open');
    document.body.classList.remove('modal-open');
    document.removeEventListener('keydown', this._onKeyDown);
    this.zoomed = false;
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
    stage.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 1) {
          this.touchStartX = e.touches[0].clientX;
        }
      },
      { passive: true }
    );
    stage.addEventListener(
      'touchend',
      (e) => {
        if (this.zoomed || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - this.touchStartX;
        if (Math.abs(dx) > 45) {
          this._step(dx < 0 ? 1 : -1);
        }
      },
      { passive: true }
    );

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
