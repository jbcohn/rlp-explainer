import {
  AVAILABLE_LEADING_POINTS,
  type CourseModel,
  type PilotScoreResult,
  type PilotScoreSeries,
  type PilotTrack,
  type RlpSettings,
  type ScoringResult,
} from '../types';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const LC_SLICES = 500;
/** Thermal pause threshold: within 70° of vertical (horizontal angle < 70° from vertical). */
const THERMAL_ANGLE_FROM_VERTICAL_DEG = 70;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * PWCA 2026 Appendix C.6.3 distance weight curve for remaining share `todo` in [0, 1].
 * Equals 0 at both todo = 0 (ESS) and todo = 1 (SSS).
 */
export function pwcaDistanceWeight(todo: number): number {
  const t = clamp(todo, 0, 1);
  if (t <= 0 || t >= 1) return 0;
  const a = 1 - Math.pow(10, 9 * t - 9);
  const b = 1 - Math.pow(10, -3 * t);
  return Math.pow(a, 5) * Math.pow(b, 2);
}

/**
 * Compute PWCA 2026 Classic Leading Coefficient (LC) using 500 distance slices.
 * Lower LC = better (reached slices earlier).
 */
export function computeLeadingCoefficient(
  track: PilotTrack,
  speedSectionM: number,
  lastPilotMaxTimeSec: number,
): number {
  const L = Math.max(1, speedSectionM);
  const sliceLen = L / LC_SLICES;
  let lc = 0;
  let ptr = 0;
  const len = track.length;

  for (let s = 0; s < LC_SLICES; s++) {
    const dEnd = (s + 1) * sliceLen;
    const dMid = (s + 0.5) * sliceLen;
    const todo = 1 - dMid / L;
    const w = pwcaDistanceWeight(todo);

    while (ptr < len && track.ssDistM[ptr] < dEnd) {
      ptr++;
    }
    const timeAtSlice = ptr < len ? ptr : lastPilotMaxTimeSec;
    lc += (w * sliceLen * timeAtSlice) / (1800 * L);
  }

  return lc;
}

/**
 * Evaluate Daniel Dimov Feb 2018 cone leading weight k in [0, 1] for a single neighbor.
 */
export function evaluateSingleConeK(
  distM: number,
  angleDeg: number,
  settings: RlpSettings,
): { k: number; zone: 'clear' | 'grey' | 'black' } {
  const { blackR, blackA, greyR, greyA } = settings;

  if (distM > greyR || angleDeg > greyA) {
    return { k: 1, zone: 'clear' };
  }
  if (distM <= blackR && angleDeg <= blackA) {
    return { k: 0, zone: 'black' };
  }

  const angleSpan = Math.max(1e-3, greyA - blackA);
  const distSpan = Math.max(1e-3, greyR - blackR);
  const anglePart = clamp((angleDeg - blackA) / angleSpan, 0, 1);
  const distPart = clamp((distM - blackR) / distSpan, 0, 1);
  const k = clamp(1 - (1 - anglePart) * (1 - distPart), 0, 1);
  return { k, zone: k === 0 ? 'black' : k >= 0.9999 ? 'clear' : 'grey' };
}

/**
 * Compute full PWCA 2026 Classic Leading Points and Daniel Dimov Feb 2018
 * Real Leading Points (RLP) across all pilots in the task.
 */
export function computeScoring(
  course: CourseModel,
  tracks: PilotTrack[],
  settings: RlpSettings,
): ScoringResult {
  const n = tracks.length;
  const durationSec = n > 0 ? tracks[0].length : 0;
  const speedSectionM = Math.max(1, course.speedSectionM);

  // Reference time for unreached distance slices: latest finisher time (or track end).
  let lastPilotMaxTime = 0;
  for (const tr of tracks) {
    if (!tr.isLandedOut && tr.finishSec > lastPilotMaxTime) {
      lastPilotMaxTime = tr.finishSec;
    }
  }
  if (lastPilotMaxTime <= 0) lastPilotMaxTime = Math.max(1, durationSec - 1);

  // Step 1: Classic Leading Coefficients & Classic Points.
  const lcs: number[] = [];
  let minLc = Infinity;
  for (let i = 0; i < n; i++) {
    const lc = computeLeadingCoefficient(tracks[i], speedSectionM, lastPilotMaxTime);
    lcs.push(lc);
    if (lc < minLc) minLc = lc;
  }
  if (!Number.isFinite(minLc) || minLc <= 0) minLc = 1e-6;

  const sqrtMinLc = Math.sqrt(minLc);
  const classics: number[] = [];
  let maxClassic = 0;
  for (let i = 0; i < n; i++) {
    const diff = Math.max(0, lcs[i] - minLc);
    const factor = Math.max(0, 1 - Math.cbrt((diff * diff) / sqrtMinLc));
    const pts = AVAILABLE_LEADING_POINTS * factor;
    classics.push(pts);
    if (pts > maxClassic) maxClassic = pts;
  }
  if (maxClassic <= 0) maxClassic = AVAILABLE_LEADING_POINTS;

  // Step 2: Precompute 20-second integrated 3D movement vectors & cone checks.
  const seriesList: PilotScoreSeries[] = tracks.map(() => ({
    kPerSec: new Float32Array(durationSec),
    zoneCode: new Uint8Array(durationSec), // 0=inactive, 1=thermalling, 2=clear, 3=grey, 4=black
    blockerIdx: new Int16Array(durationSec).fill(-1),
    blockerDistM: new Float32Array(durationSec),
    blockerAngleDeg: new Float32Array(durationSec),
    inConeCount: new Uint8Array(durationSec),
    velX: new Float32Array(durationSec),
    velY: new Float32Array(durationSec),
    velZ: new Float32Array(durationSec),
    cumGlideSec: new Float32Array(durationSec),
    cumLeadSec: new Float32Array(durationSec),
  }));

  const greyR = Math.max(100, settings.greyR);
  const greyR2 = greyR * greyR;
  const cosGreyA = Math.cos(clamp(settings.greyA, 1, 89) * DEG_TO_RAD);

  for (let i = 0; i < n; i++) {
    const tr = tracks[i];
    const ser = seriesList[i];
    const len = tr.length;
    for (let t = 0; t < len; t++) {
      const t0 = Math.max(0, t - 10);
      const t1 = Math.min(len - 1, t + 10);
      ser.velX[t] = tr.x[t1] - tr.x[t0];
      ser.velY[t] = tr.y[t1] - tr.y[t0];
      ser.velZ[t] = tr.z[t1] - tr.z[t0];
    }
  }

  const totalGlide = new Float64Array(n);
  const totalLead = new Float64Array(n);

  for (let t = 0; t < durationSec; t++) {
    for (let i = 0; i < n; i++) {
      const ti = tracks[i];
      const si = seriesList[i];
      const prevG = t > 0 ? si.cumGlideSec[t - 1] : 0;
      const prevL = t > 0 ? si.cumLeadSec[t - 1] : 0;

      if (!ti.onSpeedSection[t] || ti.isLandedOut) {
        si.zoneCode[t] = 0;
        si.kPerSec[t] = 1;
        si.cumGlideSec[t] = prevG;
        si.cumLeadSec[t] = prevL;
        continue;
      }

      const vx = si.velX[t];
      const vy = si.velY[t];
      const vz = si.velZ[t];
      const hLen = Math.hypot(vx, vy);
      const vLen = Math.hypot(hLen, vz);

      // Thermalling pause if pilot flag is set OR 20s vector is within 70° of vertical.
      const angleFromVerticalDeg =
        vLen > 1e-3 ? Math.atan2(hLen, Math.abs(vz)) * RAD_TO_DEG : 0;
      if (
        ti.isThermalling[t] ||
        vLen < 1 ||
        angleFromVerticalDeg < THERMAL_ANGLE_FROM_VERTICAL_DEG
      ) {
        si.zoneCode[t] = 1;
        si.kPerSec[t] = 1;
        si.cumGlideSec[t] = prevG;
        si.cumLeadSec[t] = prevL;
        continue;
      }

      const px = ti.x[t];
      const py = ti.y[t];
      const pz = ti.z[t];
      const invV = 1 / vLen;
      const ux = vx * invV;
      const uy = vy * invV;
      const uz = vz * invV;

      let kMin = 1;
      let sumPenalty = 0;
      let blockerIdx = -1;
      let blockerDist = 0;
      let blockerAngle = 0;
      let blockerScore = -1;
      let inConeCount = 0;

      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const tj = tracks[j];
        if (!tj.onSpeedSection[t] && tj.ssDistM[t] < course.speedSectionM - 1) continue;
        if (tj.isLandedOut && tj.z[t] < course.valleyFloorM + 20) continue;

        const dx = tj.x[t] - px;
        if (dx > greyR || dx < -greyR) continue;
        const dy = tj.y[t] - py;
        if (dy > greyR || dy < -greyR) continue;
        const dz = tj.z[t] - pz;
        if (dz > greyR || dz < -greyR) continue;

        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > greyR2 || d2 < 1e-4) continue;

        const d = Math.sqrt(d2);
        const dot = (dx * ux + dy * uy + dz * uz) / d;
        if (dot < cosGreyA) continue;

        const angleDeg = Math.acos(clamp(dot, -1, 1)) * RAD_TO_DEG;
        const res = evaluateSingleConeK(d, angleDeg, settings);
        if (res.zone !== 'clear') {
          inConeCount++;
          const penalty = 1 - res.k;
          sumPenalty += penalty;
          if (res.k < kMin) kMin = res.k;
          if (penalty > blockerScore || (penalty === blockerScore && d < blockerDist)) {
            blockerScore = penalty;
            blockerIdx = j;
            blockerDist = d;
            blockerAngle = angleDeg;
          }
        }
      }

      const kFinal =
        settings.rule === 'sum' ? 1 / (1 + sumPenalty) : kMin;
      const zoneCode =
        inConeCount === 0
          ? 2
          : kMin <= 0.0001
            ? 4
            : 3;

      si.kPerSec[t] = kFinal;
      si.zoneCode[t] = zoneCode;
      si.blockerIdx[t] = blockerIdx;
      si.blockerDistM[t] = blockerDist;
      si.blockerAngleDeg[t] = blockerAngle;
      si.inConeCount[t] = inConeCount;

      const ng = prevG + 1;
      const nl = prevL + kFinal;
      si.cumGlideSec[t] = ng;
      si.cumLeadSec[t] = nl;
      totalGlide[i] = ng;
      totalLead[i] = nl;
    }
  }

  // Step 3: Ratios, Multiplier K, and Real Leading Points linear stretch.
  const ratios: number[] = [];
  let minRatio = Infinity;
  let maxRatio = -Infinity;
  for (let i = 0; i < n; i++) {
    const r = totalGlide[i] > 0 ? totalLead[i] / totalGlide[i] : 0;
    ratios.push(r);
    if (!tracks[i].isLandedOut) {
      if (r < minRatio) minRatio = r;
      if (r > maxRatio) maxRatio = r;
    }
  }
  if (!Number.isFinite(minRatio)) minRatio = 0;
  if (!Number.isFinite(maxRatio)) maxRatio = 1;
  const rSpan = maxRatio - minRatio;

  const minK = clamp(settings.minK, 0, 1);
  const rawMs: number[] = [];
  const normEs: number[] = [];
  const multKs: number[] = [];
  let minM = Infinity;
  let maxM = -Infinity;

  for (let i = 0; i < n; i++) {
    const e = rSpan > 1e-6 ? clamp((ratios[i] - minRatio) / rSpan, 0, 1) : 1;
    const K = minK + (1 - minK) * (2 * e - e * e);
    const M = (classics[i] / maxClassic) * K;
    normEs.push(e);
    multKs.push(K);
    rawMs.push(M);
    if (M < minM) minM = M;
    if (M > maxM) maxM = M;
  }

  const mSpan = maxM - minM;
  const pilots: PilotScoreResult[] = tracks.map((tr, i) => {
    const real =
      mSpan > 1e-6
        ? AVAILABLE_LEADING_POINTS * ((rawMs[i] - minM) / mSpan)
        : classics[i];
    return {
      pilotIdx: i,
      id: tr.id,
      name: tr.name,
      color: tr.color,
      isNamed: tr.isNamed,
      isExtra: tr.isExtra,
      isLandedOut: tr.isLandedOut,
      elapsedSec: tr.elapsedSec,
      maxDistM: tr.maxDistM,
      lc: lcs[i],
      classicPoints: classics[i],
      glideSec: totalGlide[i],
      leadSec: totalLead[i],
      leadingRatio: ratios[i],
      normalizedE: normEs[i],
      multiplierK: multKs[i],
      rawM: rawMs[i],
      realPoints: real,
      delta: real - classics[i],
      series: seriesList[i],
    };
  });

  const rankedIndices = pilots
    .map((_, idx) => idx)
    .sort((a, b) => pilots[b].realPoints - pilots[a].realPoints);

  return {
    availablePoints: AVAILABLE_LEADING_POINTS,
    settings: { ...settings },
    durationSec,
    minLc,
    maxClassic,
    minRatio,
    maxRatio,
    minM,
    maxM,
    pilots,
    rankedIndices,
  };
}
