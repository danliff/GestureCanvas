import type { Vec3 } from '../core/types';
import { buildHand, placeHand, POSES, type PoseParams } from '../sim/SyntheticHand';
import { HAND_CONNECTIONS } from '../tracking/HandTracker';
import { t, type MsgKey } from './i18n';

type Anim = (phase: number) => PoseParams;

interface Step {
  key: 'hand' | 'palm' | 'fist' | 'victory' | 'pinch' | 'more';
  /** signal that completes this step (see Tutorial.notify) */
  signal: string | null;
  anim: Anim;
}

const lerpPose = (a: PoseParams, b: PoseParams, k: number): PoseParams => ({
  ...b,
  curl: a.curl.map((v, i) => v + (b.curl[i] - v) * k) as PoseParams['curl'],
  vSpread: (a.vSpread ?? 0) + ((b.vSpread ?? 0) - (a.vSpread ?? 0)) * k,
  heart: k > 0.5 ? b.heart : a.heart,
  thumbUp: k > 0.5 ? b.thumbUp : a.thumbUp,
});
/** 0 → 1 → hold → 0 easing over one cycle */
const pulse = (p: number) => {
  const x = p < 0.35 ? p / 0.35 : p < 0.75 ? 1 : 1 - (p - 0.75) / 0.25;
  return x * x * (3 - 2 * x);
};
const between = (a: PoseParams, b: PoseParams): Anim => (p) => lerpPose(a, b, pulse(p));

const CAMERA_STEPS: Step[] = [
  { key: 'hand', signal: 'hand', anim: between(POSES.relaxed, POSES.open_palm) },
  { key: 'palm', signal: 'gesture:open_palm', anim: between(POSES.closed_fist, POSES.open_palm) },
  { key: 'fist', signal: 'gesture:closed_fist', anim: between(POSES.open_palm, POSES.closed_fist) },
  { key: 'victory', signal: 'gesture:victory', anim: between(POSES.relaxed, POSES.victory) },
  { key: 'pinch', signal: 'mode:pinch', anim: (p) => ({ ...POSES.pinch, pinchGap: 0.55 + 0.65 * (0.5 - 0.5 * Math.cos(p * Math.PI * 2)) }) },
  { key: 'more', signal: null, anim: (p) => (p < 0.5 ? between(POSES.relaxed, POSES.thumb_up)(p * 2) : between(POSES.relaxed, POSES.finger_heart)((p - 0.5) * 2)) },
];

/**
 * First-run gesture tutorial: an animated skeleton hand demonstrates each
 * gesture and the step advances when the real gesture is recognised (or
 * with "Next"). Non-blocking: the particle scene stays fully interactive.
 */
export class Tutorial {
  readonly root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private steps: Step[] = [];
  private i = 0;
  private raf = 0;
  private t0 = 0;
  private advancing = 0;
  private mode: 'camera' | 'touch' = 'camera';
  active = false;
  onFinish: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'tutorial';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-live', 'polite');
    this.root.innerHTML = `
      <canvas class="tut-hand" width="176" height="176" aria-hidden="true"></canvas>
      <div class="tut-text">
        <div class="tut-step" data-step></div>
        <div class="tut-title" data-title></div>
        <div class="tut-desc" data-desc></div>
        <div class="tut-ok" data-ok></div>
        <div class="tut-actions">
          <button class="btn small ghost" data-skip></button>
          <button class="btn small" data-next></button>
        </div>
      </div>`;
    parent.appendChild(this.root);
    this.canvas = this.root.querySelector('canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.root.querySelector('[data-skip]')!.addEventListener('click', () => this.finish());
    this.root.querySelector('[data-next]')!.addEventListener('click', () => this.next());
  }

  start(mode: 'camera' | 'touch') {
    this.mode = mode;
    this.steps = mode === 'camera' ? CAMERA_STEPS : [];
    this.i = 0;
    this.active = true;
    this.root.classList.add('show');
    this.root.classList.toggle('touch', mode === 'touch');
    this.render();
    this.t0 = performance.now();
    cancelAnimationFrame(this.raf);
    if (mode === 'camera') this.raf = requestAnimationFrame(this.frame);
  }

  /** feed recognised events: 'hand', 'gesture:<id>', 'mode:pinch' */
  notify(signal: string) {
    if (!this.active || this.advancing || this.mode !== 'camera') return;
    const step = this.steps[this.i];
    if (!step?.signal || step.signal !== signal) return;
    this.root.querySelector<HTMLElement>('[data-ok]')!.textContent = t('tut.ok');
    this.root.classList.add('success');
    this.advancing = window.setTimeout(() => {
      this.advancing = 0;
      this.next();
    }, 1100);
  }

  /** current step key (tests / debugging) */
  get stepKey(): string | null {
    return this.active ? (this.mode === 'touch' ? 'touch' : this.steps[this.i]?.key ?? null) : null;
  }

  private next() {
    clearTimeout(this.advancing);
    this.advancing = 0;
    if (this.mode === 'touch' || this.i >= this.steps.length - 1) return this.finish();
    this.i++;
    this.t0 = performance.now();
    this.render();
  }

  private render() {
    const q = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    this.root.classList.remove('success');
    q('[data-ok]').textContent = '';
    if (this.mode === 'touch') {
      q('[data-step]').textContent = '';
      q('[data-title]').textContent = t('tut.touch.t');
      q('[data-desc]').textContent = t('tut.touch.d');
      q('[data-skip]').hidden = true;
      q('[data-next]').textContent = t('tut.done');
      return;
    }
    const step = this.steps[this.i];
    const last = this.i === this.steps.length - 1;
    q('[data-step]').textContent = t('tut.step', { i: this.i + 1, n: this.steps.length });
    q('[data-title]').textContent = t(`tut.${step.key}.t` as MsgKey);
    q('[data-desc]').textContent = t(`tut.${step.key}.d` as MsgKey);
    q('[data-skip]').hidden = last;
    q('[data-skip]').textContent = t('tut.skip');
    q('[data-next]').textContent = last ? t('tut.done') : t('tut.next');
    this.root.dataset.step = step.key;
  }

  /** re-render texts after a language switch */
  refresh() {
    if (this.active) this.render();
  }

  private frame = (now: number) => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.frame);
    const step = this.steps[this.i];
    const period = step.key === 'more' ? 4200 : 2600;
    const phase = ((now - this.t0) % period) / period;
    const pose = step.anim(phase);
    const wave = step.key === 'hand' ? Math.sin(now / 420) * 0.12 : 0;
    const lm = placeHand(buildHand(pose), { x: 0.5, y: 0.6, size: 0.3, aspect: 1, rotation: wave });
    drawHand(this.ctx, lm, this.root.classList.contains('success'));
  };

  finish() {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.advancing);
    this.advancing = 0;
    cancelAnimationFrame(this.raf);
    this.root.classList.remove('show', 'success');
    this.onFinish?.();
  }

  dispose() {
    this.active = false;
    clearTimeout(this.advancing);
    cancelAnimationFrame(this.raf);
    this.root.remove();
  }
}

function drawHand(ctx: CanvasRenderingContext2D, lm: Vec3[], ok: boolean) {
  const { width: W, height: H } = ctx.canvas;
  ctx.clearRect(0, 0, W, H);
  const P = lm.map((p) => [p.x * W, p.y * H] as const);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = ok ? 'rgba(170,255,200,0.95)' : 'rgba(255,255,255,0.92)';
  ctx.shadowColor = ok ? 'rgba(120,255,170,0.9)' : 'rgba(255,220,160,0.9)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.moveTo(P[a][0], P[a][1]);
    ctx.lineTo(P[b][0], P[b][1]);
  }
  ctx.stroke();
  for (let i = 0; i < 21; i++) {
    const tip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
    ctx.fillStyle = tip ? 'rgba(255,214,140,1)' : 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.arc(P[i][0], P[i][1], tip ? 3.6 : 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
}
