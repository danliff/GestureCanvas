import { getLang, t } from './i18n';
import { blessingText, pickBlessings, type Blessing } from './blessings';

/**
 * Wish Mode: interactive gift selection and New Year blessings.
 *
 * After a gift is opened the view transitions into an immersive
 * "Blessing Scene" with three layers:
 *   1. ASCII art of the current city photo (canvas)
 *   2. Drifting particle atmosphere (canvas)
 *   3. Elegant blessing text (DOM)
 */

const GIFT_COUNT = 6;
const ASCII_CHARS = ' .:-=+*#%@';

const PHOTO_MAP: Record<string, string> = {
  seoul: 'seoul.webp', newyork: 'newyork.webp', tokyo: 'tokyo.webp',
  paris: 'paris.webp', london: 'london.webp', christmas: 'christmas.webp',
};

interface Gift {
  id: number;
  blessing: Blessing;
  color: string;
  ribbon: string;
  el: HTMLElement;
  opened: boolean;
}

/** Callback to capture the WebGL canvas for the save feature. */
export type CanvasCapture = () => HTMLCanvasElement | null;
/** Called when the user saves a blessing card. */
export type OnSave = () => void;

export class WishMode {
  private root: HTMLElement;
  private container: HTMLElement | null = null;
  private onSave: OnSave | null = null;
  private gifts: Gift[] = [];
  private selectedId: number | null = null;
  private active = false;
  private blessingEl: HTMLElement | null = null;
  private onExit: (() => void) | null = null;
  private cursorEl: HTMLElement | null = null;
  private dwellTarget: string | null = null;
  private dwellTimer = 0;
  private readonly DWELL_MS = 800;
  private sceneId = 'universe';
  private atmosAnim = 0;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  setCanvasCapture(fn: CanvasCapture) {
    void fn;
  }

  setOnSave(fn: OnSave) {
    this.onSave = fn;
  }

  setSceneId(id: string) {
    this.sceneId = id;
  }

  get isActive(): boolean {
    return this.active;
  }

  activate(onExit: () => void) {
    if (this.active) return;
    this.active = true;
    this.onExit = onExit;
    this.selectedId = null;

    const blessings = pickBlessings(GIFT_COUNT, Date.now() | 0);

    const GIFT_COLORS = [
      { color: '#c41e3a', ribbon: '#ffd700' },
      { color: '#1a5c3a', ribbon: '#f0e68c' },
      { color: '#2c3e8c', ribbon: '#c0c0c0' },
      { color: '#8b2252', ribbon: '#ffc0cb' },
      { color: '#6b3a2a', ribbon: '#ffe4b5' },
      { color: '#4a2060', ribbon: '#e6d0ff' },
    ];

    this.container = document.createElement('div');
    this.container.className = 'wish-overlay';
    this.container.innerHTML = `
      <div class="wish-header">
        <h2 class="wish-title">${esc(t('wish.title'))}</h2>
        <p class="wish-subtitle">${esc(t('wish.subtitle'))}</p>
      </div>
      <div class="wish-gifts"></div>
      <div class="wish-blessing" hidden></div>
      <div class="wish-footer">
        <button class="btn ghost small wish-back">${esc(t('wish.back'))}</button>
      </div>
    `;
    this.root.appendChild(this.container);

    requestAnimationFrame(() => this.container?.classList.add('show'));

    const giftRow = this.container.querySelector('.wish-gifts')!;
    this.gifts = blessings.map((blessing, i) => {
      const gc = GIFT_COLORS[i % GIFT_COLORS.length];
      const el = document.createElement('button');
      el.className = 'wish-gift';
      el.style.setProperty('--gift-color', gc.color);
      el.style.setProperty('--ribbon-color', gc.ribbon);
      el.style.setProperty('--delay', `${i * 0.08}s`);
      el.innerHTML = `
        <div class="gift-box">
          <div class="gift-lid"></div>
          <div class="gift-body"></div>
          <div class="gift-ribbon-h"></div>
          <div class="gift-ribbon-v"></div>
          <div class="gift-bow"></div>
        </div>
      `;
      el.addEventListener('click', () => this.selectGift(i));
      giftRow.appendChild(el);
      return { id: i, blessing, color: gc.color, ribbon: gc.ribbon, el, opened: false };
    });

    this.blessingEl = this.container.querySelector('.wish-blessing')!;
    this.container.querySelector('.wish-back')!.addEventListener('click', () => this.deactivate());

    this.cursorEl = document.createElement('div');
    this.cursorEl.className = 'wish-cursor';
    this.cursorEl.textContent = '\u{1F446}';
    this.cursorEl.style.display = 'none';
    document.body.appendChild(this.cursorEl);
  }

  deactivate() {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.atmosAnim);
    this.atmosAnim = 0;
    clearTimeout(this.dwellTimer);
    this.dwellTarget = null;
    if (this.cursorEl) {
      this.cursorEl.remove();
      this.cursorEl = null;
    }
    if (this.container) {
      this.container.classList.remove('show');
      const c = this.container;
      setTimeout(() => c.remove(), 500);
      this.container = null;
    }
    this.gifts = [];
    this.selectedId = null;
    this.onExit?.();
    this.onExit = null;
  }

  hoverGift(x: number, y: number): boolean {
    if (!this.active || !this.container) return false;
    const px = x * window.innerWidth;
    const py = y * window.innerHeight;

    if (this.cursorEl) {
      this.cursorEl.style.display = '';
      this.cursorEl.style.left = `${px}px`;
      this.cursorEl.style.top = `${py}px`;
    }

    let target: string | null = null;

    for (const g of this.gifts) {
      if (g.opened) continue;
      const rect = g.el.getBoundingClientRect();
      const hit = px >= rect.left - 40 && px <= rect.right + 40 &&
                  py >= rect.top - 40 && py <= rect.bottom + 40;
      g.el.classList.toggle('hover', hit);
      if (hit) target = `gift:${g.id}`;
    }

    // check blessing scene buttons
    if (!target) {
      const btns = this.container.querySelectorAll<HTMLElement>('.blessing-actions .btn, .wish-back, .wish-save');
      for (const btn of btns) {
        if (btn.style.pointerEvents === 'none') continue;
        const r = btn.getBoundingClientRect();
        if (px >= r.left - 20 && px <= r.right + 20 && py >= r.top - 20 && py <= r.bottom + 20) {
          target = `btn:${btn.dataset.act || btn.className}`;
          btn.classList.add('hover');
        } else {
          btn.classList.remove('hover');
        }
      }
    }

    // check back button
    if (!target) {
      const backBtn = this.container?.querySelector('.wish-back') as HTMLElement | null;
      if (backBtn) {
        const r = backBtn.getBoundingClientRect();
        if (px >= r.left - 20 && px <= r.right + 20 && py >= r.top - 20 && py <= r.bottom + 20) {
          target = 'back';
          backBtn.classList.add('hover');
        } else {
          backBtn.classList.remove('hover');
        }
      }
    }

    if (target !== null && target !== this.dwellTarget) {
      this.dwellTarget = target;
      this.cursorEl?.classList.remove('dwell');
      clearTimeout(this.dwellTimer);
      this.dwellTimer = window.setTimeout(() => {
        if (this.dwellTarget === target) {
          this.cursorEl?.classList.add('dwell');
          this.dwellActivate(target!);
          this.dwellTarget = null;
        }
      }, this.DWELL_MS);
    } else if (target === null && this.dwellTarget !== null) {
      this.dwellTarget = null;
      this.cursorEl?.classList.remove('dwell');
      clearTimeout(this.dwellTimer);
    }

    return true;
  }

  private dwellActivate(target: string) {
    if (target.startsWith('gift:')) {
      this.selectGift(Number(target.split(':')[1]));
    } else if (target === 'back') {
      this.deactivate();
    } else if (target.startsWith('btn:')) {
      // find and click the focused button
      const btns = this.container?.querySelectorAll<HTMLElement>('.blessing-actions .btn, .wish-save');
      btns?.forEach((b) => { if (b.classList.contains('hover')) b.click(); });
    }
  }

  confirmSelection(): boolean {
    if (!this.active) return false;
    const hovered = this.gifts.find((g) => g.el.classList.contains('hover'));
    if (hovered) {
      this.selectGift(hovered.id);
      return true;
    }
    return false;
  }

  private selectGift(id: number) {
    const gift = this.gifts[id];
    if (!gift || gift.opened) return;
    if (this.selectedId === id) {
      this.openGift(gift);
      return;
    }
    this.selectedId = id;
    this.gifts.forEach((g) => g.el.classList.toggle('selected', g.id === id));
    setTimeout(() => {
      if (this.selectedId === id && !gift.opened) this.openGift(gift);
    }, 800);
  }

  private openGift(gift: Gift) {
    gift.opened = true;
    gift.el.classList.add('opened');

    // hide gifts and header, transition to blessing scene
    this.gifts.forEach((g) => {
      if (g.id !== gift.id) g.el.classList.add('faded');
    });

    const lang = getLang();
    const text = blessingText(gift.blessing, lang);

    // after gift open animation, transition to full blessing scene
    setTimeout(() => this.showBlessingScene(gift, text), 900);
  }

  private showBlessingScene(_gift: Gift, text: string) {
    if (!this.container || !this.blessingEl) return;

    // hide gift selection UI
    const header = this.container.querySelector('.wish-header') as HTMLElement;
    const giftsRow = this.container.querySelector('.wish-gifts') as HTMLElement;
    const footer = this.container.querySelector('.wish-footer') as HTMLElement;
    if (header) header.style.display = 'none';
    if (giftsRow) giftsRow.style.display = 'none';
    if (footer) footer.style.display = 'none';

    // change overlay background to fully dark for the scene
    this.container.classList.add('blessing-mode');

    // build the blessing scene
    this.blessingEl.innerHTML = `
      <canvas class="blessing-ascii"></canvas>
      <canvas class="blessing-atmos"></canvas>
      <div class="blessing-content">
        <div class="blessing-ornament">\u2726</div>
        <p class="blessing-scene-title">${esc(t('wish.newYear'))}</p>
        <div class="blessing-glass">
          <p class="blessing-text">${esc(text)}</p>
        </div>
        <p class="blessing-label">${esc(t('wish.yourGift'))}</p>
        <div class="blessing-actions">
          <button class="btn ghost small" data-act="return">${esc(t('wish.returnTree'))}</button>
          <button class="btn ghost small" data-act="another">${esc(t('wish.another'))}</button>
          <button class="btn primary small" data-act="save">${esc(t('wish.save'))}</button>
        </div>
      </div>
    `;
    this.blessingEl.hidden = false;
    this.blessingEl.className = 'wish-blessing blessing-scene';
    requestAnimationFrame(() => this.blessingEl?.classList.add('show'));

    // wire up buttons
    this.blessingEl.querySelector('[data-act="return"]')!
      .addEventListener('click', () => this.deactivate());
    this.blessingEl.querySelector('[data-act="another"]')!
      .addEventListener('click', () => this.anotherBlessing());
    this.blessingEl.querySelector('[data-act="save"]')!
      .addEventListener('click', () => this.saveBlessingCard(text));

    // render ASCII background
    const asciiCanvas = this.blessingEl.querySelector('.blessing-ascii') as HTMLCanvasElement;
    this.renderAsciiBackground(asciiCanvas);

    // start particle atmosphere
    const atmosCanvas = this.blessingEl.querySelector('.blessing-atmos') as HTMLCanvasElement;
    this.startAtmosphere(atmosCanvas);
  }

  private anotherBlessing() {
    if (!this.container) return;
    cancelAnimationFrame(this.atmosAnim);
    this.atmosAnim = 0;

    // reset state
    this.selectedId = null;
    this.gifts.forEach((g) => {
      g.opened = false;
      g.el.classList.remove('opened', 'faded', 'selected');
    });

    // re-pick blessings
    const blessings = pickBlessings(GIFT_COUNT, Date.now() | 0);
    this.gifts.forEach((g, i) => { g.blessing = blessings[i]; });

    // hide blessing scene, show gifts
    if (this.blessingEl) {
      this.blessingEl.classList.remove('show');
      this.blessingEl.hidden = true;
      this.blessingEl.className = 'wish-blessing';
    }
    this.container.classList.remove('blessing-mode');
    const header = this.container.querySelector('.wish-header') as HTMLElement;
    const giftsRow = this.container.querySelector('.wish-gifts') as HTMLElement;
    const footer = this.container.querySelector('.wish-footer') as HTMLElement;
    if (header) header.style.display = '';
    if (giftsRow) giftsRow.style.display = '';
    if (footer) footer.style.display = '';
  }

  private renderAsciiBackground(canvas: HTMLCanvasElement) {
    const file = PHOTO_MAP[this.sceneId];
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(devicePixelRatio, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';

    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#040508';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (!file) {
      // universe: render a subtle starfield as ASCII
      this.renderStarfieldAscii(ctx, canvas.width, canvas.height, dpr);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const CELL = Math.round(10 * dpr);
      const cols = Math.ceil(canvas.width / CELL);
      const rows = Math.ceil(canvas.height / CELL);

      // sample at reduced resolution
      const off = document.createElement('canvas');
      off.width = cols;
      off.height = rows;
      const offCtx = off.getContext('2d')!;
      // cover-fit the image
      const imgAspect = img.width / img.height;
      const canAspect = cols / rows;
      let sx = 0, sy = 0, sw = img.width, sh = img.height;
      if (canAspect > imgAspect) {
        const h = img.width / canAspect;
        sy = (img.height - h) / 2;
        sh = h;
      } else {
        const w = img.height * canAspect;
        sx = (img.width - w) / 2;
        sw = w;
      }
      offCtx.drawImage(img, sx, sy, sw, sh, 0, 0, cols, rows);
      const data = offCtx.getImageData(0, 0, cols, rows).data;

      ctx.font = `${CELL}px "SF Mono", Menlo, Consolas, monospace`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'center';

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
          const charIdx = Math.min(ASCII_CHARS.length - 1, Math.floor(lum * ASCII_CHARS.length));
          if (charIdx === 0) continue; // skip spaces for performance
          // dim the colors for readability, preserve hue
          const dim = 0.45;
          ctx.fillStyle = `rgb(${Math.round(r * dim)},${Math.round(g * dim)},${Math.round(b * dim)})`;
          ctx.fillText(ASCII_CHARS[charIdx], x * CELL + CELL / 2, y * CELL);
        }
      }

      // vignette overlay for text readability
      const vg = ctx.createRadialGradient(
        canvas.width / 2, canvas.height * 0.45, canvas.height * 0.15,
        canvas.width / 2, canvas.height * 0.45, canvas.height * 0.7,
      );
      vg.addColorStop(0, 'rgba(4,5,8,0.5)');
      vg.addColorStop(1, 'rgba(4,5,8,0.15)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    };
    img.src = `./backgrounds/${file}`;
  }

  private renderStarfieldAscii(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number) {
    const CELL = Math.round(10 * dpr);
    const cols = Math.ceil(w / CELL);
    const rows = Math.ceil(h / CELL);
    ctx.font = `${CELL}px "SF Mono", Menlo, Consolas, monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';

    // sparse star characters
    for (let i = 0; i < 300; i++) {
      const x = ((i * 7919 + 31) % cols);
      const y = ((i * 6271 + 17) % rows);
      const brightness = 0.1 + ((i * 37) % 100) / 100 * 0.25;
      const v = Math.round(brightness * 255);
      ctx.fillStyle = `rgb(${v},${v},${Math.round(v * 1.1)})`;
      const ci = 1 + ((i * 13) % 4);
      ctx.fillText(ASCII_CHARS[ci], x * CELL + CELL / 2, y * CELL);
    }
  }

  private startAtmosphere(canvas: HTMLCanvasElement) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(devicePixelRatio, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);

    interface Particle {
      x: number; y: number;
      vx: number; vy: number;
      size: number;
      alpha: number;
      hue: number; sat: number; light: number;
      phase: number;
      speed: number;
    }

    const particles: Particle[] = [];
    // golden sparkles drifting up
    for (let i = 0; i < 50; i++) {
      particles.push({
        x: Math.random() * W, y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.3,
        vy: -0.15 - Math.random() * 0.4,
        size: 1 + Math.random() * 2.5,
        alpha: 0.15 + Math.random() * 0.4,
        hue: 35 + Math.random() * 25,
        sat: 60 + Math.random() * 30,
        light: 65 + Math.random() * 25,
        phase: Math.random() * Math.PI * 2,
        speed: 0.5 + Math.random() * 1.5,
      });
    }
    // soft snow drifting down
    for (let i = 0; i < 30; i++) {
      particles.push({
        x: Math.random() * W, y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.2,
        vy: 0.2 + Math.random() * 0.3,
        size: 1.5 + Math.random() * 2,
        alpha: 0.08 + Math.random() * 0.15,
        hue: 210, sat: 20, light: 90,
        phase: Math.random() * Math.PI * 2,
        speed: 0.3 + Math.random() * 0.8,
      });
    }

    let last = performance.now();
    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, W, H);

      for (const p of particles) {
        p.x += p.vx * p.speed * 60 * dt;
        p.y += p.vy * p.speed * 60 * dt;
        p.phase += dt * 2;

        // wrap
        if (p.y < -10) p.y = H + 10;
        if (p.y > H + 10) p.y = -10;
        if (p.x < -10) p.x = W + 10;
        if (p.x > W + 10) p.x = -10;

        const twinkle = 0.6 + 0.4 * Math.sin(p.phase);
        const a = p.alpha * twinkle;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${p.hue},${p.sat}%,${p.light}%,${a})`;
        ctx.fill();

        // glow
        if (p.size > 2) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 3, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${p.hue},${p.sat}%,${p.light}%,${a * 0.15})`;
          ctx.fill();
        }
      }

      this.atmosAnim = requestAnimationFrame(draw);
    };
    this.atmosAnim = requestAnimationFrame(draw);
  }

  private saveBlessingCard(text: string) {
    this.onSave?.();
    const saveBtn = this.blessingEl?.querySelector('[data-act="save"]') as HTMLElement | null;
    if (saveBtn) {
      saveBtn.textContent = '\u2713 ' + t('wish.save');
      saveBtn.style.pointerEvents = 'none';
      saveBtn.style.opacity = '0.7';
    }
    this.doSaveImage(text);
  }

  private doSaveImage(blessingText: string) {
    const W = 1200, H = 800;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // ── dark elegant background ──
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0a0c14');
    bg.addColorStop(0.5, '#0d1018');
    bg.addColorStop(1, '#080a10');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // ASCII art background (simplified for the card)
    ctx.font = '8px "SF Mono", Menlo, Consolas, monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';
    for (let i = 0; i < 4000; i++) {
      const x = ((i * 7919 + 31) % W);
      const y = ((i * 6271 + 17) % H);
      const v = 15 + ((i * 37) % 25);
      ctx.fillStyle = `rgb(${v},${v + 5},${v + 15})`;
      const ci = 1 + ((i * 13) % (ASCII_CHARS.length - 2));
      ctx.fillText(ASCII_CHARS[ci], x, y);
    }

    // vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.15, W / 2, H / 2, H * 0.75);
    vg.addColorStop(0, 'rgba(10,12,20,0.4)');
    vg.addColorStop(1, 'rgba(10,12,20,0.85)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // scattered particles
    for (let i = 0; i < 80; i++) {
      const px = ((i * 3917 + 7) % W);
      const py = ((i * 2719 + 11) % H);
      const sz = 1 + ((i * 31) % 100) / 100 * 2;
      const a = 0.15 + ((i * 41) % 100) / 100 * 0.3;
      ctx.beginPath();
      ctx.arc(px, py, sz, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,215,140,${a})`;
      ctx.fill();
      if (sz > 2) {
        ctx.beginPath();
        ctx.arc(px, py, sz * 3, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,215,140,${a * 0.15})`;
        ctx.fill();
      }
    }

    // glass panel
    const pw = 700, ph = 400;
    const px = (W - pw) / 2, py = (H - ph) / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    roundRect(ctx, px, py, pw, ph, 20);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    roundRect(ctx, px, py, pw, ph, 20);
    ctx.stroke();

    // ornament
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(243,199,122,0.8)';
    ctx.font = '28px serif';
    ctx.fillText('\u2726', W / 2, py + 55);

    // title
    ctx.fillStyle = 'rgba(243,199,122,0.9)';
    ctx.font = '15px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.letterSpacing = '0.08em';
    ctx.fillText(t('wish.newYear'), W / 2, py + 90);

    // blessing text
    ctx.fillStyle = 'rgba(255,246,232,0.92)';
    ctx.font = '28px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
    const lines = wrapText(ctx, blessingText, 580);
    const lineH = 44;
    const textBlockH = lines.length * lineH;
    const textTop = py + 120 + (200 - textBlockH) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], W / 2, textTop + i * lineH);
    }

    // label
    ctx.fillStyle = 'rgba(255,246,232,0.4)';
    ctx.font = 'italic 14px Georgia, serif';
    ctx.fillText(t('wish.yourGift'), W / 2, py + ph - 55);

    // branding
    ctx.fillStyle = 'rgba(255,246,232,0.2)';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText('\u2726 Particle Hologram', W / 2, py + ph - 25);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `new-year-blessing-2027.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  }

  refresh() {
    if (!this.container) return;
    const title = this.container.querySelector('.wish-title');
    if (title) title.textContent = t('wish.title');
    const sub = this.container.querySelector('.wish-subtitle');
    if (sub) sub.textContent = t('wish.subtitle');
    const back = this.container.querySelector('.wish-back');
    if (back) back.textContent = t('wish.back');
    // refresh blessing scene text if shown
    const sceneTitle = this.container.querySelector('.blessing-scene-title');
    if (sceneTitle) sceneTitle.textContent = t('wish.newYear');
    const lbl = this.container.querySelector('.blessing-label');
    if (lbl) lbl.textContent = t('wish.yourGift');
    const openedGift = this.gifts.find((g) => g.opened);
    if (openedGift) {
      const txt = this.container.querySelector('.blessing-text');
      if (txt) txt.textContent = blessingText(openedGift.blessing, getLang());
    }
  }

  dispose() {
    cancelAnimationFrame(this.atmosAnim);
    clearTimeout(this.dwellTimer);
    this.cursorEl?.remove();
    this.cursorEl = null;
    this.container?.remove();
    this.container = null;
    this.active = false;
  }
}

function esc(s: string): string {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const ch of text) {
    const test = current + ch;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = ch;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}
