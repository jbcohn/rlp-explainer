import type { PilotTrack, RlpSettings, ScoringResult, ThemeMode } from '../types';

const DEG_TO_RAD = Math.PI / 180;

/**
 * Compact 2D top-down tactical RLP cone radar centered on the active pilot,
 * rotated so the pilot's 20-second movement vector points straight UP.
 */
export function drawConeRadar(
  canvas: HTMLCanvasElement,
  tracks: PilotTrack[],
  scoring: ScoringResult,
  focusPilotIdx: number,
  timeSec: number,
  settings: RlpSettings,
  theme: ThemeMode,
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(120, canvas.clientWidth || 168);
  const h = Math.max(120, canvas.clientHeight || 168);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.72;
  const maxR = Math.max(1000, settings.greyR * 1.18);
  const pxPerM = (Math.min(w, h) * 0.62) / maxR;

  const focus = tracks[focusPilotIdx];
  const fScore = scoring.pilots[focusPilotIdx];
  if (!focus || !fScore) return;

  const t = Math.max(0, Math.min(focus.length - 1, Math.round(timeSec)));
  const vx = fScore.series.velX[t];
  const vy = fScore.series.velY[t];
  const vLen = Math.hypot(vx, vy);
  const ux = vLen > 1e-3 ? vx / vLen : 1;
  const uy = vLen > 1e-3 ? vy / vLen : 0;
  // Right vector perpendicular to heading in ENU
  const rx = uy;
  const ry = -ux;

  // Radar range rings
  ctx.strokeStyle = theme === 'alpine' ? 'rgba(15,23,42,0.1)' : 'rgba(148,163,184,0.18)';
  ctx.lineWidth = 1;
  for (const rM of [settings.blackR, settings.greyR]) {
    ctx.beginPath();
    ctx.arc(cx, cy, rM * pxPerM, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Draw grey cone wedge pointing straight UP (-PI/2)
  const gA = settings.greyA * DEG_TO_RAD;
  const bA = settings.blackA * DEG_TO_RAD;
  const isTh = fScore.series.zoneCode[t] === 1;
  const zoneCode = fScore.series.zoneCode[t];

  ctx.save();
  ctx.globalAlpha = isTh ? 0.25 : 1;

  // Grey zone
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, settings.greyR * pxPerM, -Math.PI / 2 - gA, -Math.PI / 2 + gA);
  ctx.closePath();
  ctx.fillStyle =
    zoneCode === 4
      ? 'rgba(239,68,68,0.18)'
      : zoneCode === 3
        ? 'rgba(245,158,11,0.2)'
        : 'rgba(56,189,248,0.16)';
  ctx.fill();
  ctx.strokeStyle =
    zoneCode === 4 ? '#ef4444' : zoneCode === 3 ? '#f59e0b' : '#38bdf8';
  ctx.stroke();

  // Black zone
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, settings.blackR * pxPerM, -Math.PI / 2 - bA, -Math.PI / 2 + bA);
  ctx.closePath();
  ctx.fillStyle = zoneCode === 4 ? 'rgba(220,38,38,0.5)' : 'rgba(15,23,42,0.45)';
  ctx.fill();
  ctx.strokeStyle = zoneCode === 4 ? '#dc2626' : theme === 'alpine' ? '#0f172a' : '#94a3b8';
  ctx.stroke();
  ctx.restore();

  // Other pilots plotted relative to focus pilot heading
  const fx = focus.x[t];
  const fy = focus.y[t];
  for (let i = 0; i < tracks.length; i++) {
    if (i === focusPilotIdx) continue;
    const tr = tracks[i];
    if (tr.isLandedOut && !tr.onSpeedSection[t]) continue;
    const dx = tr.x[t] - fx;
    const dy = tr.y[t] - fy;
    const forward = dx * ux + dy * uy;
    const right = dx * rx + dy * ry;
    const px = cx + right * pxPerM;
    const py = cy - forward * pxPerM;
    if (px < -6 || px > w + 6 || py < -6 || py > h + 6) continue;

    ctx.beginPath();
    ctx.arc(px, py, tr.isNamed ? 3.5 : 2.1, 0, Math.PI * 2);
    ctx.fillStyle = tr.isNamed ? tr.color : 'rgba(148,163,184,0.65)';
    ctx.fill();
  }

  // Self pilot triangle pointing up
  ctx.beginPath();
  ctx.moveTo(cx, cy - 6);
  ctx.lineTo(cx - 4.5, cy + 4);
  ctx.lineTo(cx + 4.5, cy + 4);
  ctx.closePath();
  ctx.fillStyle = focus.color;
  ctx.fill();
  ctx.strokeStyle = theme === 'alpine' ? '#0f172a' : '#f8fafc';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Label
  ctx.font = '600 10px "IBM Plex Sans", system-ui, sans-serif';
  ctx.fillStyle = theme === 'alpine' ? '#475569' : '#94a3b8';
  ctx.textAlign = 'left';
  ctx.fillText(isTh ? `${focus.name} · climbing` : `${focus.name} · heading ↑`, 8, 13);
  ctx.textAlign = 'right';
  ctx.fillText(`${(settings.greyR / 1000).toFixed(1)} km`, w - 8, h - 7);
}
