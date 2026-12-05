export interface DebugSnapshot {
  fps: number;
  frameMs: number;
  physicsMs: number;
  trackingHz: number;
  inferenceMs: number;
  delegate: string;
  source: string;
  trackerStatus: string;
  particles: number;
  capacity: number;
  pixelRatio: number;
  qualityTier: number;
  hands: Array<{ id: number; side: string; status: string; top: string; score: number; pinch: number; speed: number }>;
  mode: string;
  activeGesture: string | null;
  candidate: { id: string; score: number; progress: number } | null;
  scores: Record<string, number>;
  scale: number;
  spread: number;
  shape: string;
  morph: number;
  renderMode: string;
  errors: number;
}

/** Lightweight, low-frequency (5 Hz) DOM panel; toggled with "D". */
export class DebugPanel {
  readonly root: HTMLDivElement;
  visible: boolean;
  private last = 0;
  private body: HTMLDivElement;
  private bars: HTMLDivElement;
  private actions: HTMLDivElement;

  constructor(parent: HTMLElement, visible = false) {
    this.visible = visible;
    this.root = document.createElement('div');
    this.root.className = 'debug';
    this.root.innerHTML = '<div class="debug-title">DEBUG <span>D</span></div>';
    this.body = document.createElement('div');
    this.body.className = 'debug-body';
    this.bars = document.createElement('div');
    this.bars.className = 'debug-bars';
    this.actions = document.createElement('div');
    this.actions.className = 'debug-actions';
    this.root.append(this.body, this.bars, this.actions);
    parent.appendChild(this.root);
    this.applyVisibility();
  }

  /** developer-only buttons (simulated hand, landmark recording…) */
  setActions(items: Array<{ id: string; label: string; onClick: () => void }>) {
    this.actions.replaceChildren(
      ...items.map((it) => {
        const b = document.createElement('button');
        b.textContent = it.label;
        b.dataset.action = it.id;
        b.addEventListener('click', it.onClick);
        return b;
      }),
    );
  }

  setActive(id: string, on: boolean) {
    this.actions.querySelector(`[data-action="${id}"]`)?.classList.toggle('on', on);
  }

  toggle(on = !this.visible) {
    this.visible = on;
    this.applyVisibility();
  }

  private applyVisibility() {
    this.root.style.display = this.visible ? 'block' : 'none';
  }

  update(s: DebugSnapshot, now: number) {
    if (!this.visible || now - this.last < 200) return;
    this.last = now;
    const row = (k: string, v: string, cls = '') => `<div class="row ${cls}"><span>${k}</span><b>${v}</b></div>`;
    const fpsCls = s.fps >= 55 ? 'ok' : s.fps >= 40 ? 'warn' : 'bad';
    this.body.innerHTML =
      row('FPS', `${s.fps.toFixed(0)} <i>p75 ${s.frameMs.toFixed(1)} ms</i>`, fpsCls) +
      row('Physics', `${s.physicsMs.toFixed(2)} ms`) +
      row('Particles', `${s.particles.toLocaleString()} / ${s.capacity.toLocaleString()}`) +
      row('Quality', `tier ${s.qualityTier} · ${s.pixelRatio.toFixed(2)}x`) +
      row('Tracking', `${s.source} · ${s.trackerStatus}`) +
      row('Detect', `${s.trackingHz} Hz · ${s.inferenceMs.toFixed(1)} ms ${s.delegate}`) +
      row('Hands', s.hands.length ? s.hands.map((h) => `${h.side}${h.status === 'coasting' ? '…' : ''}`).join(' ') : '—') +
      row('Mode', s.mode) +
      row('Gesture', s.activeGesture ?? '—') +
      row('Candidate', s.candidate ? `${s.candidate.id} ${(s.candidate.progress * 100).toFixed(0)}%` : '—') +
      row('Pinch d', s.hands[0] ? s.hands[0].pinch.toFixed(2) : '—') +
      row('Scale / Spread', `${s.scale.toFixed(2)} / ${s.spread.toFixed(2)}`) +
      row('Shape', `${s.shape} · morph ${(s.morph * 100).toFixed(0)}%`) +
      row('Render', s.renderMode) +
      (s.errors ? row('Errors', String(s.errors), 'bad') : '');
    this.bars.innerHTML = Object.entries(s.scores)
      .map(([k, v]) => {
        const active = k === s.activeGesture ? ' active' : '';
        return `<div class="bar${active}"><span>${k}</span><div><i style="width:${(v * 100).toFixed(0)}%"></i></div><em>${v.toFixed(2)}</em></div>`;
      })
      .join('');
  }

  dispose() {
    this.root.remove();
  }
}
