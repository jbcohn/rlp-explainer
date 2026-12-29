import type { CourseModel, PilotTrack, ThemeMode } from '../types';

export interface ClassicChartOptions {
  course: CourseModel;
  tracks: PilotTrack[];
  currentTimeSec: number;
  theme: ThemeMode;
  hoverTimeSec?: number | null;
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export class ClassicChart {
  private hoverSec: number | null = null;
  private lastOpts: ClassicChartOptions | null = null;
  private onSeek?: (sec: number) => void;

  constructor(private canvas: HTMLCanvasElement, onSeek?: (sec: number) => void) {
    this.onSeek = onSeek;
    canvas.addEventListener('pointermove', (e) => {
      if (!this.lastOpts) return;
      const rect = canvas.getBoundingClientRect();
      const padL = 44;
      const padR = 16;
      const plotW = Math.max(10, rect.width - padL - padR);
      const u = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
      const dur = Math.max(1, (this.lastOpts.tracks[0]?.length ?? 1) - 1);
      this.hoverSec = Math.round(u * dur);
      this.draw(this.lastOpts);
    });
    canvas.addEventListener('pointerleave', () => {
      this.hoverSec = null;
      if (this.lastOpts) this.draw(this.lastOpts);
    });
    canvas.addEventListener('click', (e) => {
      if (!this.lastOpts || !this.onSeek) return;
      const rect = canvas.getBoundingClientRect();
      const padL = 44;
      const padR = 16;
      const plotW = Math.max(10, rect.width - padL - padR);
      const u = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
      const dur = Math.max(1, (this.lastOpts.tracks[0]?.length ?? 1) - 1);
      this.onSeek(Math.round(u * dur));
    });
  }

  public draw(opts: ClassicChartOptions): void {
    this.lastOpts = opts;
    const { course, tracks, currentTimeSec, theme } = opts;
    if (tracks.length === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(260, this.canvas.clientWidth || 460);
    const height = Math.max(170, this.canvas.clientHeight || 200);
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }

    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padL = 44;
    const padR = 16;
    const padT = 14;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const dur = Math.max(1, tracks[0].length - 1);
    const maxKm = course.speedSectionM / 1000;

    const xOf = (t: number) => padL + (t / dur) * plotW;
    const yOf = (km: number) => padT + plotH - (km / Math.max(1, maxKm)) * plotH;

    // Background clear
    ctx.clearRect(0, 0, width, height);

    const inkMuted = theme === 'alpine' ? '#475569' : '#94a3b8';
    const gridColor = theme === 'alpine' ? 'rgba(15,23,42,0.08)' : 'rgba(226,232,240,0.09)';
    const thermalBg = theme === 'alpine' ? 'rgba(245,158,11,0.09)' : 'rgba(148,163,184,0.10)';

    // Shade thermal bands derived from leader (track[0])
    const lead = tracks[0];
    let inTh = false;
    let thStart = 0;
    ctx.fillStyle = thermalBg;
    for (let t = 0; t <= dur; t++) {
      const th = lead.isThermalling[t] === 1;
      if (th && !inTh) {
        inTh = true;
        thStart = t;
      } else if (!th && inTh) {
        inTh = false;
        ctx.fillRect(xOf(thStart), padT, Math.max(1, xOf(t) - xOf(thStart)), plotH);
      }
    }
    if (inTh) ctx.fillRect(xOf(thStart), padT, Math.max(1, xOf(dur) - xOf(thStart)), plotH);

    // Horizontal gridlines & intermediate turnpoint markers
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.font = '11px "IBM Plex Sans", system-ui, sans-serif';
    ctx.fillStyle = inkMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const yTicks = [0, maxKm * 0.5, maxKm];
    for (const km of yTicks) {
      const y = yOf(km);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(`${Math.round(km)} km`, padL - 6, y);
    }

    // Turnpoint dashed guides on imported multi-turnpoint tasks
    if (!course.isSyntheticDefault) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = theme === 'alpine' ? 'rgba(14,165,233,0.45)' : 'rgba(56,189,248,0.4)';
      ctx.fillStyle = theme === 'alpine' ? '#0284c7' : '#38bdf8';
      ctx.textAlign = 'left';
      for (const tp of course.turnpoints) {
        if (tp.type === 'turnpoint' && tp.ssDistM !== undefined) {
          const y = yOf(tp.ssDistM / 1000);
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(padL + plotW, y);
          ctx.stroke();
          ctx.fillText(tp.name, padL + 4, y - 6);
        }
      }
      ctx.restore();
    }

    // X-axis label
    ctx.textAlign = 'left';
    ctx.fillStyle = inkMuted;
    ctx.fillText('0:00', padL, height - 10);
    ctx.textAlign = 'center';
    ctx.fillText('time →', padL + plotW * 0.5, height - 10);
    ctx.textAlign = 'right';
    ctx.fillText(fmtClock(dur), padL + plotW, height - 10);

    // Draw background gaggle curves first
    const step = dur > 3000 ? 6 : 3;
    for (let i = tracks.length - 1; i >= 0; i--) {
      const tr = tracks[i];
      if (tr.isNamed) continue;
      ctx.beginPath();
      ctx.strokeStyle = theme === 'alpine' ? 'rgba(100,116,139,0.28)' : 'rgba(148,163,184,0.26)';
      ctx.lineWidth = 1;
      for (let t = 0; t <= dur; t += step) {
        const d = Math.max(0, tr.ssDistM[t] / 1000);
        const x = xOf(t);
        const y = yOf(d);
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Draw named & extra pilot curves
    for (let i = tracks.length - 1; i >= 0; i--) {
      const tr = tracks[i];
      if (!tr.isNamed) continue;
      ctx.beginPath();
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = 2.2;
      for (let t = 0; t <= dur; t += step) {
        const d = Math.max(0, tr.ssDistM[t] / 1000);
        const x = xOf(t);
        const y = yOf(d);
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Current marker dot
      const tc = Math.min(dur, Math.max(0, Math.round(currentTimeSec)));
      const dc = Math.max(0, tr.ssDistM[tc] / 1000);
      ctx.beginPath();
      ctx.fillStyle = tr.color;
      ctx.arc(xOf(tc), yOf(dc), 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Playhead vertical line
    const tx = xOf(Math.min(dur, Math.max(0, currentTimeSec)));
    ctx.strokeStyle = theme === 'alpine' ? 'rgba(15,23,42,0.55)' : 'rgba(255,210,31,0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tx, padT);
    ctx.lineTo(tx, padT + plotH);
    ctx.stroke();

    // Hover crosshair tooltip
    if (this.hoverSec !== null) {
      const hx = xOf(this.hoverSec);
      ctx.strokeStyle = theme === 'alpine' ? 'rgba(15,23,42,0.25)' : 'rgba(226,232,240,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();

      const label = `${fmtClock(this.hoverSec)}`;
      ctx.fillStyle = theme === 'alpine' ? '#0f172a' : '#f8fafc';
      ctx.textAlign = hx > padL + plotW - 60 ? 'right' : 'left';
      ctx.fillText(label, hx + (hx > padL + plotW - 60 ? -5 : 5), padT + 8);
    }
  }
}
