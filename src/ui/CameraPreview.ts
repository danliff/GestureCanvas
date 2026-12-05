import type { TrackedHand } from '../core/types';
import { HAND_CONNECTIONS } from '../tracking/HandTracker';

/**
 * Mirrored webcam thumbnail with a white hand skeleton. The video is mirrored
 * with CSS and the landmarks arrive already mirrored (display space), so both
 * line up without any per-draw flipping. The box follows the real video
 * aspect ratio (portrait on phones, and it changes when the device rotates),
 * so the skeleton overlay stays aligned with the picture.
 */
export class CameraPreview {
  readonly root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private onResize = () => this.fitAspect();

  constructor(parent: HTMLElement, private video: HTMLVideoElement | null) {
    this.root = document.createElement('div');
    this.root.className = 'preview';
    this.root.setAttribute('aria-hidden', 'true');
    if (video) {
      video.className = 'preview-video';
      this.root.appendChild(video);
      video.addEventListener('resize', this.onResize);
      video.addEventListener('loadedmetadata', this.onResize);
    }
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'preview-overlay';
    this.canvas.width = 320;
    this.canvas.height = 240;
    this.ctx = this.canvas.getContext('2d')!;
    this.root.appendChild(this.canvas);
    parent.appendChild(this.root);
  }

  setVisible(on: boolean) {
    this.root.classList.toggle('show', on);
    if (!on) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private fitAspect() {
    const v = this.video;
    if (!v?.videoWidth || !v.videoHeight) return;
    const a = v.videoWidth / v.videoHeight;
    this.root.style.setProperty('--video-aspect', String(a));
    this.root.classList.toggle('portrait', a < 1);
    const w = 320;
    const h = Math.round(w / a);
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  draw(hands: TrackedHand[], highlight: number | null) {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    for (const h of hands) {
      const coasting = h.status === 'coasting';
      const alpha = coasting ? 0.35 : 0.95;
      const P = h.landmarks.map((p) => [p.x * W, p.y * H] as const);
      ctx.lineCap = 'round';
      ctx.lineWidth = h.id === highlight ? 2.2 : 1.6;
      ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
      ctx.shadowColor = 'rgba(255,240,210,0.8)';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(P[a][0], P[a][1]);
        ctx.lineTo(P[b][0], P[b][1]);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      for (let i = 0; i < 21; i++) {
        const tip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = tip ? `rgba(255,214,140,${alpha})` : `rgba(255,255,255,${alpha})`;
        ctx.beginPath();
        ctx.arc(P[i][0], P[i][1], tip ? 3 : 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  dispose() {
    this.video?.removeEventListener('resize', this.onResize);
    this.video?.removeEventListener('loadedmetadata', this.onResize);
    this.root.remove();
  }
}
