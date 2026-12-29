import type {
  CourseLeg,
  CourseModel,
  CoursePoint,
  CourseTurnpoint,
  ParsedXcTask,
  ThermalSite,
} from '../types';
import { latLonToLocalEnu } from './geo';
import { optimizeTaskRoute } from './optimizer';

export interface CourseFrame {
  x: number;
  y: number;
  /** Unit tangent along direction of flight. */
  tx: number;
  /** Unit right normal (90° clockwise from tangent). */
  ty: number;
  nx: number;
  ny: number;
  legIdx: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function buildCourseModel(task: ParsedXcTask): CourseModel {
  const opt = optimizeTaskRoute(task.turnpoints);

  // Use bounding-box center as ENU origin so the course is centered at (0, 0).
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const tp of task.turnpoints) {
    if (tp.lat < minLat) minLat = tp.lat;
    if (tp.lat > maxLat) maxLat = tp.lat;
    if (tp.lon < minLon) minLon = tp.lon;
    if (tp.lon > maxLon) maxLon = tp.lon;
  }
  const originLat = (minLat + maxLat) * 0.5;
  const originLon = (minLon + maxLon) * 0.5;

  const isSyntheticDefault = task.id === 'default-50km';

  // Project turnpoints and touchpoints to ENU meters.
  const turnpoints: CourseTurnpoint[] = task.turnpoints.map((tp, idx) => {
    const center = latLonToLocalEnu(tp.lat, tp.lon, originLat, originLon);
    const touchGeo = opt.touchPoints[idx] ?? { lat: tp.lat, lon: tp.lon };
    const touch = latLonToLocalEnu(touchGeo.lat, touchGeo.lon, originLat, originLon);
    return {
      ...tp,
      x: center.x,
      y: center.y,
      touchX: touch.x,
      touchY: touch.y,
      touchLat: touchGeo.lat,
      touchLon: touchGeo.lon,
    };
  });

  // For the synthetic default 50 km straight task, snap the speed section strictly
  // to an exact 50,000 m horizontal line from x=-25000 to x=+25000 for crisp numbers.
  if (isSyntheticDefault && turnpoints.length === 2) {
    turnpoints[0].x = -25400;
    turnpoints[0].y = 0;
    turnpoints[0].touchX = -25000;
    turnpoints[0].touchY = 0;
    turnpoints[1].x = 25400;
    turnpoints[1].y = 0;
    turnpoints[1].touchX = 25000;
    turnpoints[1].touchY = 0;
  }

  // Extract speed-section polyline (SSS touchpoint -> intermediate -> ESS touchpoint).
  const ssPoints: CoursePoint[] = [];
  const ssTpIndices: number[] = [];
  const ssCumDistM: number[] = [];
  let accum = 0;
  for (let i = opt.sssIdx; i <= opt.essIdx; i++) {
    const tp = turnpoints[i];
    const pt = { x: tp.touchX, y: tp.touchY };
    if (ssPoints.length > 0) {
      const prev = ssPoints[ssPoints.length - 1];
      accum += Math.hypot(pt.x - prev.x, pt.y - prev.y);
    }
    tp.ssDistM = accum;
    ssPoints.push(pt);
    ssTpIndices.push(i);
    ssCumDistM.push(accum);
  }

  const speedSectionM = isSyntheticDefault ? 50000 : Math.max(1000, accum);
  if (isSyntheticDefault && ssCumDistM.length === 2) {
    ssCumDistM[0] = 0;
    ssCumDistM[1] = 50000;
    if (turnpoints[1]) turnpoints[1].ssDistM = 50000;
  }

  const legs: CourseLeg[] = [];
  let totalDistanceM = 0;
  for (let i = 0; i < turnpoints.length - 1; i++) {
    const d = isSyntheticDefault
      ? 50000
      : opt.legDistancesM[i] ??
        Math.hypot(
          turnpoints[i + 1].touchX - turnpoints[i].touchX,
          turnpoints[i + 1].touchY - turnpoints[i].touchY,
        );
    legs.push({
      fromIdx: i,
      toIdx: i + 1,
      distM: d,
      inSpeedSection: i >= opt.sssIdx && i < opt.essIdx,
    });
    totalDistanceM += d;
  }

  // Compute elevation anchors.
  let minAlt = Infinity;
  let maxAlt = -Infinity;
  for (const tp of turnpoints) {
    if (tp.altM < minAlt) minAlt = tp.altM;
    if (tp.altM > maxAlt) maxAlt = tp.altM;
  }
  const valleyFloorM = Math.max(0, Math.round(minAlt - 180));
  const peakAltM = Math.round(Math.max(maxAlt + 450, valleyFloorM + 1400));
  const cloudBaseM = Math.round(Math.max(peakAltM + 680, valleyFloorM + 2250));

  // Compute XY bounding box including turnpoint cylinders + margin.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const tp of turnpoints) {
    const r = tp.radiusM || 400;
    if (tp.x - r < minX) minX = tp.x - r;
    if (tp.x + r > maxX) maxX = tp.x + r;
    if (tp.y - r < minY) minY = tp.y - r;
    if (tp.y + r > maxY) maxY = tp.y + r;
  }
  const spanX = Math.max(12000, maxX - minX);
  const spanY = Math.max(12000, maxY - minY);
  const marginM = Math.max(14500, Math.min(22000, Math.max(spanX, spanY) * 0.30));

  const tempCourse: CourseModel = {
    task,
    originLat,
    originLon,
    turnpoints,
    legs,
    totalDistanceM,
    speedSectionM,
    sssIdx: opt.sssIdx,
    essIdx: opt.essIdx,
    goalIdx: opt.goalIdx,
    ssPoints,
    ssCumDistM,
    ssTpIndices,
    thermals: [],
    bounds: {
      minX: minX - marginM,
      maxX: maxX + marginM,
      minY: minY - marginM,
      maxY: maxY + marginM,
      spanX,
      spanY,
      marginM,
    },
    valleyFloorM,
    peakAltM,
    cloudBaseM,
    isSyntheticDefault,
    sampleTerrainM: () => valleyFloorM + 100,
  };

  // Place thermals along the speed section:
  // exactly 5 evenly spaced thermals on the 50 km default task (6 glides),
  // and clamp(round(km / 10), 2, 10) on imported tasks.
  const speedKm = speedSectionM / 1000;
  const numThermals = isSyntheticDefault
    ? 5
    : clamp(Math.round(speedKm / 10), 2, 10);

  const thermals: ThermalSite[] = [];
  for (let i = 0; i < numThermals; i++) {
    const frac = (i + 1) / (numThermals + 1);
    const ssDistM = frac * speedSectionM;
    const frame = sampleCourseFrame(tempCourse, ssDistM);
    const groundM = valleyFloorM + 120;
    const topAltM = cloudBaseM - 160;
    thermals.push({
      id: i,
      ssDistM,
      x: frame.x,
      y: frame.y,
      acrossM: 0,
      groundM,
      topAltM,
      cloudBaseM,
      radiusM: 220,
      strengthMs: 2.8 + (i % 3) * 0.25,
    });
  }
  tempCourse.thermals = thermals;

  return tempCourse;
}

/**
 * Sample the speed-section position, unit tangent, and unit right normal at arc length `sM`.
 * Supports smooth extrapolation slightly before 0 or past speedSectionM for lead-in / run-out.
 */
export function sampleCourseFrame(course: CourseModel, sM: number): CourseFrame {
  const pts = course.ssPoints;
  const cum = course.ssCumDistM;
  const n = pts.length;
  if (n < 2) {
    return { x: 0, y: 0, tx: 1, ty: 0, nx: 0, ny: -1, legIdx: 0 };
  }

  let legIdx = 0;
  if (sM <= 0) {
    legIdx = 0;
  } else if (sM >= cum[n - 1]) {
    legIdx = n - 2;
  } else {
    for (let i = 0; i < n - 1; i++) {
      if (sM >= cum[i] && sM <= cum[i + 1]) {
        legIdx = i;
        break;
      }
    }
  }

  const p0 = pts[legIdx];
  const p1 = pts[legIdx + 1];
  const d0 = cum[legIdx];
  const segLen = Math.max(1e-3, cum[legIdx + 1] - d0);
  const t = (sM - d0) / segLen;

  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.max(1e-3, Math.hypot(dx, dy));
  const tx = dx / len;
  const ty = dy / len;

  // Smooth corner tangent blend within 600 m of intermediate turnpoints so wings bank smoothly.
  let btx = tx;
  let bty = ty;
  const blendDist = 600;
  if (legIdx > 0 && sM - d0 < blendDist && sM > d0) {
    const pp = pts[legIdx - 1];
    const pdx = p0.x - pp.x;
    const pdy = p0.y - pp.y;
    const plen = Math.max(1e-3, Math.hypot(pdx, pdy));
    const w = 0.5 + 0.5 * ((sM - d0) / blendDist);
    btx = (pdx / plen) * (1 - w) + tx * w;
    bty = (pdy / plen) * (1 - w) + ty * w;
    const bl = Math.max(1e-3, Math.hypot(btx, bty));
    btx /= bl;
    bty /= bl;
  } else if (legIdx < n - 2 && cum[legIdx + 1] - sM < blendDist && sM < cum[legIdx + 1]) {
    const pn = pts[legIdx + 2];
    const ndx = pn.x - p1.x;
    const ndy = pn.y - p1.y;
    const nlen = Math.max(1e-3, Math.hypot(ndx, ndy));
    const w = 0.5 * (1 - (cum[legIdx + 1] - sM) / blendDist);
    btx = tx * (1 - w) + (ndx / nlen) * w;
    bty = ty * (1 - w) + (ndy / nlen) * w;
    const bl = Math.max(1e-3, Math.hypot(btx, bty));
    btx /= bl;
    bty /= bl;
  }

  // Right-hand normal (90° clockwise from forward tangent in XY ENU plane).
  const nx = bty;
  const ny = -btx;

  return {
    x: p0.x + dx * t,
    y: p0.y + dy * t,
    tx: btx,
    ty: bty,
    nx,
    ny,
    legIdx,
  };
}
