import type { App } from '../App';
import type { UIEvent } from '../interaction/InteractionController';
import { AmbientAudio } from './AmbientAudio';
import { ICONS } from './icons';
import { getLang, setLang, t, tMaybe, type Lang, type MsgKey } from './i18n';
import { buildShareURL, cleanText, FROM_MAX, MSG_MAX, syncAddressBar, type ShareParams } from './params';
import { getTheme, THEMES } from './themes';
import { SCENE_PRESETS } from '../render/BackgroundScene';
import { Tutorial } from './Tutorial';
import { WishMode } from './WishMode';

const LS = {
  tutorial: 'gpa.tutorial.v1',
  sound: 'gpa.sound',
};
const store = {
  get(k: string) {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set(k: string, v: string) {
    try { localStorage.setItem(k, v); } catch { /* private mode */ }
  },
};

type State = 'landing' | 'experience';

/**
 * Product layer around the particle scene: landing page, permission and
 * loading flow, immersive controls, tutorial, sharing, sound and privacy.
 * Everything user-visible is translated (zh / en) and rendered with
 * textContent; URL text is never interpreted as HTML.
 */
export class Shell {
  readonly root: HTMLDivElement;
  readonly audio = new AmbientAudio();
  readonly tutorial: Tutorial;
  readonly wishMode: WishMode;
  state: State = 'landing';
  params: ShareParams;
  private q = <T extends HTMLElement = HTMLElement>(sel: string) => this.root.querySelector<T>(sel)!;
  private abort = new AbortController();
  private statusTimer = 0;
  private idleTimer = 0;
  private cameraBusy = false;
  private resumeCameraOnShow = false;
  private handSeenAt = 0;
  private shapeId = 'tree';
  private debugTaps: number[] = [];
  private unsub: () => void;

  constructor(private host: HTMLElement, readonly app: App, params: ShareParams, private cover = false) {
    this.params = params;
    this.root = document.createElement('div');
    this.root.className = 'shell';
    this.root.innerHTML = TEMPLATE;
    host.appendChild(this.root);
    this.tutorial = new Tutorial(this.root.querySelector('.experience')!);
    this.tutorial.onFinish = () => store.set(LS.tutorial, '1');
    this.wishMode = new WishMode(this.root.querySelector('.experience')!);
    this.wishMode.setOnSave(() => this.audio.saveChime());
    this.wishMode.setCanvasCapture(() => {
      // Force a render so the canvas has current content, then return it
      const r = this.app.renderer;
      r.renderer.render(r.scene, r.camera);
      return r.renderer.domElement;
    });

    this.buildThemeDots(this.q('[data-themes]'));
    this.buildThemeDots(this.q('[data-share-themes]'));
    this.buildShapeBar();
    this.buildSceneSelector();
    this.bind();
    this.renderTexts();
    this.applyTheme(params.theme, false);
    this.setState('landing', true);
    if (!app.tracker) this.root.classList.add('no-camera-support');
    if (!fullscreenSupported()) this.root.classList.add('no-fullscreen');
    if (app.opts.device.touch) this.root.classList.add('touch');
    if (cover) this.root.classList.add('cover');
    this.unsub = app.controller.onUIEvent((e) => this.onSceneEvent(e));
  }

  // ── state ─────────────────────────────────────────────────────────────
  private setState(s: State, immediate = false) {
    this.state = s;
    this.root.dataset.state = s;
    this.host.dataset.state = s;
    this.applyFocus(immediate);
    this.app.setInteractive(s === 'experience');
    clearInterval(this.statusTimer);
    if (s === 'experience') {
      this.statusTimer = window.setInterval(() => this.refreshStatus(), 250);
      this.refreshStatus();
      this.poke();
    } else {
      this.root.classList.remove('idle');
    }
  }

  /** landing: push the particles away from the text (right on wide screens, up on phones) */
  private applyFocus(immediate: boolean) {
    const r = this.app.renderer;
    if (this.cover) return r.setFocus(0.22, 0, immediate);
    if (this.state !== 'landing') return r.setFocus(0, 0, immediate);
    const aspect = innerWidth / innerHeight;
    if (aspect > 1.15 && innerWidth > 860) r.setFocus(0.2, 0, immediate);
    else if (aspect < 1) r.setFocus(0, -0.2, immediate);
    else r.setFocus(0, -0.1, immediate);
  }

  async enterExperience(withCamera: boolean) {
    if (store.get(LS.sound) === '1' && !this.audio.enabled) this.setSound(true, false);
    this.setState('experience');
    if (withCamera && this.app.tracker) {
      await this.enableCamera();
    } else {
      this.showTouchHelp();
    }
  }

  exitExperience() {
    this.tutorial.finish();
    this.wishMode.deactivate();
    this.hidePanel();
    this.app.releaseCamera();
    this.updateCameraButton();
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => undefined);
    this.app.controller.setShape('tree', 'height');
    this.setState('landing');
  }

  private showTouchHelp() {
    if (store.get(LS.tutorial + '.touch') === '1') return;
    store.set(LS.tutorial + '.touch', '1');
    this.tutorial.start('touch');
  }

  // ── camera flow ───────────────────────────────────────────────────────
  async enableCamera() {
    const tracker = this.app.tracker;
    if (!tracker || this.cameraBusy || this.app.cameraOn) return;
    this.cameraBusy = true;
    this.root.classList.add('camera-starting');
    this.showPanel({ title: t('load.camera'), hint: t('load.cameraHint'), progress: null });
    const poll = window.setInterval(() => {
      if (tracker.status === 'loading-model') {
        this.showPanel({ title: t('load.model'), hint: t('load.modelHint'), progress: tracker.progress });
      }
    }, 100);
    let ok = false;
    try {
      ok = await this.app.startCamera();
    } finally {
      clearInterval(poll);
      this.cameraBusy = false;
      this.root.classList.remove('camera-starting');
    }
    this.updateCameraButton();
    if (this.state !== 'experience') {
      if (ok) this.app.releaseCamera();
      return;
    }
    if (ok) {
      this.hidePanel();
      this.handSeenAt = 0;
      if (store.get(LS.tutorial) !== '1' || new URLSearchParams(location.search).has('tutorial')) {
        this.tutorial.start('camera');
      }
      return;
    }
    const problem = tracker.status === 'no-camera' ? tracker.problem ?? 'unknown' : null;
    const msg = problem ? t(`err.${problem}` as MsgKey) : t('err.model');
    this.showPanel({
      title: msg,
      error: true,
      actions: [
        { label: t('load.retry'), primary: true, run: () => this.enableCamera() },
        { label: t('load.touch'), run: () => { this.hidePanel(); this.showTouchHelp(); } },
      ],
    });
  }

  private toggleCamera() {
    if (this.app.cameraOn) {
      this.app.stopCamera();
      this.tutorial.finish();
      this.updateCameraButton();
      this.toast(t('toast.cameraOff'));
    } else {
      void this.enableCamera();
    }
  }

  private updateCameraButton() {
    const on = this.app.cameraOn;
    const b = this.q('[data-act="camera"]');
    b.innerHTML = on ? ICONS.camera : ICONS.cameraOff;
    b.classList.toggle('on', on);
    const label = on ? t('camera.on') : t('camera.off');
    b.setAttribute('aria-label', label);
    b.title = label;
    b.setAttribute('aria-pressed', String(on));
    this.root.classList.toggle('camera-on', on);
  }

  // ── panel (progress / errors) ────────────────────────────────────────
  private showPanel(o: {
    title: string;
    hint?: string;
    progress?: number | null;
    error?: boolean;
    actions?: Array<{ label: string; primary?: boolean; run: () => void }>;
  }) {
    const p = this.q('[data-panel]');
    p.classList.add('show');
    p.classList.toggle('error', !!o.error);
    this.q('[data-panel-title]').textContent = o.title;
    this.q('[data-panel-hint]').textContent = o.hint ?? '';
    const bar = this.q('[data-panel-bar]');
    const showBar = o.progress !== undefined && !o.error;
    bar.hidden = !showBar;
    bar.classList.toggle('indeterminate', o.progress === null);
    if (typeof o.progress === 'number') {
      this.q('[data-panel-fill]').style.transform = `scaleX(${Math.max(0.02, o.progress)})`;
      this.q('[data-panel-pct]').textContent = `${Math.round(o.progress * 100)}%`;
    } else {
      this.q('[data-panel-pct]').textContent = '';
    }
    const acts = this.q('[data-panel-actions]');
    acts.replaceChildren(
      ...(o.actions ?? []).map((a) => {
        const b = document.createElement('button');
        b.className = `btn small${a.primary ? '' : ' ghost'}`;
        b.textContent = a.label;
        b.addEventListener('click', a.run);
        return b;
      }),
    );
  }

  private hidePanel() {
    this.q('[data-panel]').classList.remove('show', 'error');
  }

  // ── live status ───────────────────────────────────────────────────────
  private refreshStatus() {
    const a = this.app;
    let text: string;
    if (a.cameraOn) {
      const n = a.handsTracked;
      const mode = a.controller.control?.mode;
      if (n > 0) {
        if (!this.handSeenAt) this.handSeenAt = performance.now();
        else if (performance.now() - this.handSeenAt > 500) this.tutorial.notify('hand');
      } else {
        this.handSeenAt = 0;
      }
      text = n === 0 ? t('status.show') : mode === 'pinch' ? t('status.pinch') : mode === 'two_hand' ? t('status.twohand') : t('status.hands', { n });
    } else if (this.cameraBusy) {
      text = '';
    } else {
      text = this.app.opts.device.touch ? t('status.touch') : t('status.mouse');
    }
    const el = this.q('[data-status]');
    if (el.textContent !== text) el.textContent = text;
  }

  private onSceneEvent(e: UIEvent) {
    if (e.kind === 'shape' && e.id) {
      this.shapeId = e.id;
      const el = this.q('[data-shape-name]');
      el.textContent = tMaybe(`shape.${e.id}`, e.label);
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
      this.root.querySelectorAll<HTMLElement>('[data-shape]').forEach((b) => b.classList.toggle('on', b.dataset.shape === e.id));
      if (e.id === 'exploded') this.audio.burst();
      else this.audio.chime();
    }
    if (e.kind === 'gesture' && e.id) this.tutorial.notify(`gesture:${e.id}`);
    if (e.kind === 'mode' && e.id) this.tutorial.notify(`mode:${e.id}`);
    if (e.kind === 'circle' && e.circle && e.circle.progress >= 1) {
      this.audio.magicChime();
    }
    if (e.kind === 'wish') {
      this.enterWishMode();
    }
    if (e.kind === 'wish_hover' && e.position) {
      this.wishMode.hoverGift(e.position.x, e.position.y);
    }
    if (e.kind === 'wish_tap') {
      this.wishMode.confirmSelection();
    }
  }

  private enterWishMode() {
    if (this.wishMode.isActive) return;
    this.app.controller.wishModeActive = true;
    this.wishMode.setSceneId(this.app.backgroundSceneId);
    this.wishMode.activate(() => {
      this.app.controller.wishModeActive = false;
    });
  }

  // ── theme / greeting / language ──────────────────────────────────────
  private buildThemeDots(container: HTMLElement) {
    container.replaceChildren(
      ...THEMES.map((th) => {
        const b = document.createElement('button');
        b.className = 'theme-dot';
        b.dataset.theme = th.id;
        b.style.setProperty('--swatch', th.swatch);
        b.addEventListener('click', () => this.applyTheme(th.id, true));
        return b;
      }),
    );
  }

  private applyTheme(id: string, userAction: boolean) {
    const th = getTheme(id);
    this.params.theme = th.id;
    this.app.setTheme(th.id);
    this.host.style.setProperty('--accent', th.accent);
    this.root.querySelectorAll<HTMLElement>('.theme-dot').forEach((d) => {
      const on = d.dataset.theme === th.id;
      d.classList.toggle('on', on);
      d.setAttribute('aria-pressed', String(on));
    });
    this.q('[data-theme-name]').textContent = t(`theme.${th.id}` as MsgKey);
    if (userAction) {
      syncAddressBar(this.params);
      this.updateShareLink();
    }
  }

  private renderGreeting() {
    const msg = this.params.msg || t('greeting.default');
    this.root.querySelectorAll('[data-greeting]').forEach((el) => (el.textContent = msg));
    const from = this.params.from ? t('from', { name: this.params.from }) : '';
    this.root.querySelectorAll<HTMLElement>('[data-from]').forEach((el) => {
      el.textContent = from;
      el.hidden = !from;
    });
    document.title = this.params.msg ? `${msg} · Particle Hologram` : `Particle Hologram · ${t('eyebrow')}`;
  }

  private renderTexts() {
    this.root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const text = t(el.dataset.i18n as MsgKey);
      const emoji = el.querySelector('.chip-emoji');
      if (emoji) {
        const textNode = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
        if (textNode) textNode.textContent = text;
        else el.append(text);
      } else {
        el.textContent = text;
      }
    });
    this.root.querySelectorAll<HTMLElement>('[data-i18n-ph]').forEach((el) => ((el as HTMLInputElement).placeholder = t(el.dataset.i18nPh as MsgKey)));
    this.root.querySelectorAll<HTMLElement>('[data-i18n-label]').forEach((el) => {
      const s = t(el.dataset.i18nLabel as MsgKey);
      el.setAttribute('aria-label', s);
      el.title = s;
    });
    this.root.querySelectorAll<HTMLElement>('.theme-dot').forEach((d) => {
      const s = t(`theme.${d.dataset.theme}` as MsgKey);
      d.setAttribute('aria-label', s);
      d.title = s;
    });
    this.q('[data-privacy-body]').innerHTML = t('privacy.body'); // static, trusted copy
    this.q('[data-theme-name]').textContent = t(`theme.${this.params.theme}` as MsgKey);
    this.q('[data-shape-name]').textContent = tMaybe(`shape.${this.shapeId}`, this.shapeId);
    this.root.querySelectorAll<HTMLElement>('[data-shape]').forEach((b) => {
      const emoji = b.querySelector('.chip-emoji');
      const text = tMaybe(`shape.${b.dataset.shape}`, b.dataset.shape!);
      if (emoji) {
        // preserve the emoji span, update text after it
        const textNode = [...b.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
        if (textNode) textNode.textContent = text;
        else b.append(text);
      } else {
        b.textContent = text;
      }
    });
    this.renderGreeting();
    this.updateCameraButton();
    this.updateSoundButtons();
    this.updateFullscreenButton();
    this.updateSceneSelector();
    this.tutorial.refresh();
    this.wishMode.refresh();
  }

  private switchLang() {
    const CYCLE: Lang[] = ['zh', 'en', 'ko'];
    const idx = CYCLE.indexOf(getLang());
    const next: Lang = CYCLE[(idx + 1) % CYCLE.length];
    setLang(next);
    const u = new URL(location.href);
    u.searchParams.set('lang', next);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    this.renderTexts();
    this.refreshStatus();
  }

  // ── shapes ────────────────────────────────────────────────────────────
  private buildShapeBar() {
    const bar = this.q('[data-shapebar]');
    const GESTURE_EMOJI: Record<string, string> = {
      tree: '✊', star: '👍', heart: '🫰', galaxy: '✌️', saturn: '🤏',
    };
    for (const s of this.app.shapes.list()) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.dataset.shape = s.id;
      b.addEventListener('click', () => this.app.controller.setShape(s.id));
      bar.appendChild(b);
      if (GESTURE_EMOJI[s.id]) {
        const em = document.createElement('span');
        em.className = 'chip-emoji';
        em.textContent = GESTURE_EMOJI[s.id];
        b.prepend(em);
      }
    }
    this.q('[data-shape="tree"]').classList.add('on');
    const sep = document.createElement('span');
    sep.className = 'chip-sep';
    const burst = document.createElement('button');
    burst.className = 'chip';
    burst.dataset.act = 'explode';
    burst.dataset.i18n = 'action.explode';
    burst.innerHTML = '<span class="chip-emoji">✋</span>';
    burst.addEventListener('click', () => this.app.controller.triggerGesture('open_palm'));
    const ascii = document.createElement('button');
    ascii.className = 'chip';
    ascii.dataset.act = 'ascii';
    ascii.dataset.i18n = 'action.ascii';
    ascii.addEventListener('click', () => this.toggleAscii());

    const sep2 = document.createElement('span');
    sep2.className = 'chip-sep';
    const ornament = document.createElement('button');
    ornament.className = 'chip';
    ornament.dataset.act = 'ornament';
    ornament.dataset.i18n = 'gesture.magic_circle';
    ornament.innerHTML = '<span class="chip-emoji">⭕</span>';
    ornament.addEventListener('click', () => this.app.createOrnamentAtRandom());
    const wish = document.createElement('button');
    wish.className = 'chip wish-chip';
    wish.dataset.act = 'wish';
    wish.dataset.i18n = 'wish.title';
    wish.innerHTML = '<span class="chip-emoji">🤞</span>';
    wish.addEventListener('click', () => this.enterWishMode());

    bar.append(sep, burst, ascii, sep2, ornament, wish);
  }

  private buildSceneSelector() {
    const container = this.q('[data-scene-selector]');
    if (!container) return;
    for (const scene of SCENE_PRESETS) {
      const b = document.createElement('button');
      b.className = 'scene-chip';
      b.dataset.scene = scene.id;
      b.addEventListener('click', () => this.setScene(scene.id));
      container.appendChild(b);
    }
    this.updateSceneSelector();
  }

  private setScene(id: string) {
    this.app.setBackgroundScene(id);
    this.updateSceneSelector();
    this.poke();
  }

  private updateSceneSelector() {
    const current = this.app.backgroundSceneId;
    this.root.querySelectorAll<HTMLElement>('[data-scene]').forEach((b) => {
      const on = b.dataset.scene === current;
      b.classList.toggle('on', on);
      const label = tMaybe(`scene.${b.dataset.scene}`, b.dataset.scene!);
      b.textContent = label;
      b.setAttribute('aria-pressed', String(on));
    });
    const nameEl = this.q('[data-scene-name]');
    if (nameEl) nameEl.textContent = tMaybe(`scene.${current}`, current);
  }

  private toggleAscii() {
    const on = this.app.toggleAscii();
    this.q('[data-act="ascii"]').classList.toggle('on', on);
  }

  // ── sound / fullscreen / share ───────────────────────────────────────
  private setSound(on: boolean, remember = true) {
    void this.audio.setEnabled(on);
    if (remember) store.set(LS.sound, on ? '1' : '0');
    this.updateSoundButtons();
  }

  private updateSoundButtons() {
    const on = this.audio.enabled;
    this.root.querySelectorAll<HTMLElement>('[data-act="sound"]').forEach((b) => {
      b.innerHTML = on ? ICONS.soundOn : ICONS.soundOff;
      b.classList.toggle('on', on);
      const s = on ? t('sound.on') : t('sound.off');
      b.setAttribute('aria-label', s);
      b.title = s;
      b.setAttribute('aria-pressed', String(on));
    });
  }

  private async toggleFullscreen() {
    const d = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      if (document.fullscreenElement || d.webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else d.webkitExitFullscreen?.();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: 'hide' });
      } else {
        el.webkitRequestFullscreen?.();
      }
    } catch {
      /* user agent refused (e.g. not from a gesture) */
    }
  }

  private updateFullscreenButton() {
    const d = document as Document & { webkitFullscreenElement?: Element };
    const fs = !!(document.fullscreenElement || d.webkitFullscreenElement);
    const b = this.q('[data-act="fullscreen"]');
    b.innerHTML = fs ? ICONS.shrink : ICONS.expand;
    b.setAttribute('aria-label', t('fullscreen'));
    b.title = t('fullscreen');
  }

  private openModal(name: 'privacy' | 'share') {
    this.closeModals();
    const m = this.q(`[data-modal="${name}"]`);
    m.classList.add('show');
    if (name === 'share') {
      (this.q<HTMLInputElement>('[data-share-msg]')).value = this.params.msg;
      (this.q<HTMLInputElement>('[data-share-from]')).value = this.params.from;
      this.updateShareLink();
    }
    m.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
  }

  private closeModals() {
    this.root.querySelectorAll('.modal.show').forEach((m) => m.classList.remove('show'));
  }

  private updateShareLink() {
    const input = this.q<HTMLInputElement>('[data-share-url]');
    input.value = buildShareURL(this.params);
  }

  private async copyLink() {
    const url = buildShareURL(this.params);
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      const input = this.q<HTMLInputElement>('[data-share-url]');
      input.focus();
      input.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
    }
    this.toast(ok ? t('share.copied') : t('share.copyFail'));
  }

  private async nativeShare() {
    const url = buildShareURL(this.params);
    try {
      await navigator.share({ title: this.params.msg || 'Particle Hologram', text: t('share.text'), url });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') await this.copyLink();
    }
  }

  toast(text: string) {
    const el = this.q('[data-snackbar]');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(Number(el.dataset.timer));
    el.dataset.timer = String(window.setTimeout(() => el.classList.remove('show'), 2400));
  }

  // ── immersive: fade chrome when idle ─────────────────────────────────
  private poke = () => {
    this.root.classList.remove('idle');
    clearTimeout(this.idleTimer);
    if (this.state !== 'experience') return;
    this.idleTimer = window.setTimeout(() => {
      const busy = this.tutorial.active || this.q('[data-panel]').classList.contains('show') || !!this.root.querySelector('.modal.show');
      if (!busy && this.state === 'experience') this.root.classList.add('idle');
    }, 4000);
  };

  // ── events ────────────────────────────────────────────────────────────
  private bind() {
    const sig = { signal: this.abort.signal };
    const on = (sel: string, fn: (e: Event) => void) =>
      this.root.querySelectorAll(sel).forEach((el) => el.addEventListener('click', fn, sig));

    on('[data-start="camera"]', () => void this.enterExperience(true));
    on('[data-start="touch"]', () => void this.enterExperience(false));
    on('[data-act="camera"]', () => this.toggleCamera());
    on('[data-act="sound"]', () => {
      this.setSound(!this.audio.enabled);
      this.toast(this.audio.enabled ? t('toast.soundOn') : t('toast.soundOff'));
    });
    on('[data-act="fullscreen"]', () => void this.toggleFullscreen());
    on('[data-act="share"]', () => this.openModal('share'));
    on('[data-act="customize"]', () => this.openModal('share'));
    on('[data-act="privacy"]', () => this.openModal('privacy'));
    on('[data-act="help"]', () => {
      if (this.app.cameraOn) this.tutorial.start('camera');
      else this.tutorial.start('touch');
    });
    on('[data-act="exit"]', () => this.exitExperience());
    on('[data-act="lang"]', () => this.switchLang());
    on('[data-act="copy"]', () => void this.copyLink());
    on('[data-act="native-share"]', () => void this.nativeShare());
    on('[data-close]', () => this.closeModals());
    this.root.querySelectorAll('.modal').forEach((m) =>
      m.addEventListener('click', (e) => { if (e.target === m) this.closeModals(); }, sig));
    if (typeof navigator.share !== 'function') this.root.classList.add('no-native-share');

    const msgIn = this.q<HTMLInputElement>('[data-share-msg]');
    const fromIn = this.q<HTMLInputElement>('[data-share-from]');
    msgIn.maxLength = MSG_MAX;
    fromIn.maxLength = FROM_MAX;
    const onInput = () => {
      this.params.msg = cleanText(msgIn.value, MSG_MAX);
      this.params.from = cleanText(fromIn.value, FROM_MAX);
      this.renderGreeting();
      this.updateShareLink();
      syncAddressBar(this.params);
    };
    msgIn.addEventListener('input', onInput, sig);
    fromIn.addEventListener('input', onInput, sig);

    // hidden debug mode on touch devices: tap the greeting 5× quickly
    this.root.querySelectorAll('[data-greeting]').forEach((el) =>
      el.addEventListener('click', () => {
        const now = performance.now();
        this.debugTaps = [...this.debugTaps.filter((x) => now - x < 2000), now];
        if (this.debugTaps.length >= 5) {
          this.debugTaps = [];
          this.app.unlockDebug();
          this.toast(t('debug.on'));
        }
      }, sig));

    this.app.renderer.renderer.domElement.parentElement?.addEventListener('app:ascii', () => this.toggleAscii(), sig);
    this.app.renderer.renderer.domElement.parentElement?.addEventListener('app:wish', () => this.enterWishMode(), sig);
    for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) window.addEventListener(type, this.poke, { ...sig, passive: true });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.wishMode.isActive) this.wishMode.deactivate();
        else this.closeModals();
      }
    }, sig);
    document.addEventListener('fullscreenchange', () => this.updateFullscreenButton(), sig);
    document.addEventListener('webkitfullscreenchange', () => this.updateFullscreenButton(), sig);
    window.addEventListener('resize', () => this.applyFocus(false), sig);

    // privacy: never keep the camera running in the background
    document.addEventListener('visibilitychange', () => {
      this.audio.setHidden(document.hidden);
      if (document.hidden) {
        if (this.app.cameraOn) {
          this.resumeCameraOnShow = true;
          this.app.stopCamera();
          this.updateCameraButton();
        }
      } else if (this.resumeCameraOnShow) {
        this.resumeCameraOnShow = false;
        if (this.state === 'experience') void this.enableCamera();
      }
    }, sig);
    window.addEventListener('pagehide', () => {
      this.app.releaseCamera();
      this.updateCameraButton();
    }, sig);
  }

  dispose() {
    this.abort.abort();
    clearInterval(this.statusTimer);
    clearTimeout(this.idleTimer);
    this.unsub();
    this.tutorial.dispose();
    this.wishMode.dispose();
    this.audio.dispose();
    this.root.remove();
  }
}

function fullscreenSupported() {
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: unknown };
  return !!(document.fullscreenEnabled || el.webkitRequestFullscreen) && !/iPhone|iPod/.test(navigator.userAgent);
}

const TEMPLATE = /* html */ `
<section class="landing" aria-labelledby="landing-title">
  <header class="topbar">
    <div class="logo"><span class="logo-mark">✦</span><span data-i18n="brand"></span></div>
    <div class="top-actions">
      <button class="icon-btn" data-act="sound"></button>
      <button class="text-btn" data-act="lang" data-i18n="lang.switch"></button>
    </div>
  </header>
  <div class="hero">
    <p class="eyebrow" data-i18n="eyebrow"></p>
    <h1 id="landing-title" class="greeting" data-greeting></h1>
    <p class="from" data-from hidden></p>
    <p class="lede" data-i18n="lede"></p>
    <div class="cta">
      <button class="btn primary" data-start="camera"><span class="btn-icon">${ICONS.camera}</span><span data-i18n="cta.camera"></span></button>
      <button class="btn ghost" data-start="touch" data-i18n="cta.touch"></button>
    </div>
    <div class="theme-row">
      <span class="theme-label"><span data-i18n="theme"></span> · <b data-theme-name></b></span>
      <div class="themes" data-themes></div>
    </div>
    <p class="privacy-note"><span class="lock">${ICONS.lock}</span><span data-i18n="privacy.short"></span>
      <button class="link-btn" data-act="privacy" data-i18n="privacy.more"></button></p>
  </div>
  <footer class="landing-foot">
    <button class="link-btn" data-act="customize"><span class="btn-icon">${ICONS.pen}</span><span data-i18n="customize"></span></button>
  </footer>
</section>

<section class="experience">
  <div class="exp-title">
    <div class="exp-greeting" data-greeting></div>
    <div class="exp-from" data-from hidden></div>
    <div class="exp-shape" data-shape-name></div>
    <div class="exp-status" data-status aria-live="polite"></div>
  </div>
  <div class="exp-actions" role="toolbar">
    <button class="icon-btn" data-act="camera"></button>
    <button class="icon-btn" data-act="sound"></button>
    <button class="icon-btn" data-act="fullscreen"></button>
    <button class="icon-btn" data-act="share" data-i18n-label="share">${ICONS.share}</button>
    <button class="icon-btn" data-act="help" data-i18n-label="help">${ICONS.help}</button>
    <button class="icon-btn" data-act="exit" data-i18n-label="exit">${ICONS.close}</button>
  </div>
  <div class="scene-row">
    <span class="scene-label" data-i18n="scene"></span>
    <span class="scene-name" data-scene-name></span>
    <div class="scene-selector" data-scene-selector></div>
  </div>
  <div class="shapebar" data-shapebar role="toolbar"></div>
  <div class="panel" data-panel role="status" aria-live="polite">
    <div class="panel-title" data-panel-title></div>
    <div class="panel-hint" data-panel-hint></div>
    <div class="panel-bar" data-panel-bar hidden><i data-panel-fill></i><span data-panel-pct></span></div>
    <div class="panel-actions" data-panel-actions></div>
  </div>
</section>

<div class="modal" data-modal="privacy" role="dialog" aria-modal="true" aria-labelledby="privacy-title">
  <div class="modal-card">
    <button class="icon-btn modal-close" data-close data-i18n-label="close">${ICONS.close}</button>
    <h2 id="privacy-title"><span class="lock">${ICONS.lock}</span><span data-i18n="privacy.title"></span></h2>
    <div class="modal-body" data-privacy-body></div>
  </div>
</div>

<div class="modal" data-modal="share" role="dialog" aria-modal="true" aria-labelledby="share-title">
  <div class="modal-card">
    <button class="icon-btn modal-close" data-close data-i18n-label="close">${ICONS.close}</button>
    <h2 id="share-title" data-i18n="share.title"></h2>
    <label class="field"><span data-i18n="share.msg"></span><input data-share-msg type="text" autocomplete="off" data-i18n-ph="share.msgPh"></label>
    <label class="field"><span data-i18n="share.from"></span><input data-share-from type="text" autocomplete="off" data-i18n-ph="share.fromPh"></label>
    <div class="field"><span data-i18n="theme"></span><div class="themes" data-share-themes></div></div>
    <div class="share-url"><span class="btn-icon">${ICONS.link}</span><input data-share-url type="text" readonly aria-label="link"></div>
    <div class="modal-actions">
      <button class="btn primary small" data-act="copy" data-i18n="share.copy"></button>
      <button class="btn small ghost" data-act="native-share" data-i18n="share.native"></button>
    </div>
  </div>
</div>

<div class="snackbar" data-snackbar role="status" aria-live="polite"></div>
`;
