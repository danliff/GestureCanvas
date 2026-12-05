import type { UIEvent } from '../interaction/InteractionController';
import { tMaybe } from '../product/i18n';

/** In-scene feedback only: gesture toast and the hold-progress ring. */
export class Hud {
  readonly root: HTMLDivElement;
  private toast: HTMLDivElement;
  private toastTimer = 0;
  private holdRing: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <div class="toast" data-toast role="status" aria-live="polite"></div>
      <div class="hold-ring" data-hold aria-hidden="true"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17"/></svg><span></span></div>`;
    parent.appendChild(this.root);
    this.toast = this.root.querySelector('[data-toast]')!;
    this.holdRing = this.root.querySelector('[data-hold]')!;
  }

  /** Progress ring that fills while a gesture is being held. */
  setHold(candidate: { id: string; progress: number } | null, icon = '') {
    if (!candidate) {
      this.holdRing.classList.remove('show');
      return;
    }
    this.holdRing.classList.add('show');
    this.holdRing.style.setProperty('--p', String(candidate.progress));
    this.holdRing.querySelector('span')!.textContent = icon;
  }

  /** gesture / mode / info toast (shape changes are shown by the title) */
  show(e: UIEvent) {
    if (e.kind === 'shape') return;
    const label = e.id ? tMaybe(`gesture.${e.id}`, e.label) : e.label;
    this.toast.replaceChildren();
    if (e.icon) {
      const span = document.createElement('span');
      span.textContent = e.icon;
      this.toast.append(span);
    }
    this.toast.append(label);
    this.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), 1600);
  }

  dispose() {
    clearTimeout(this.toastTimer);
    this.root.remove();
  }
}
