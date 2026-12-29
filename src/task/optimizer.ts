import type { XcTurnpoint } from '../types';
import {
  vincentyBearing,
  vincentyDestination,
  vincentyDistance,
  type LatLon,
} from './geo';

export interface OptimizedRouteResult {
  touchPoints: Array<LatLon & { index: number }>;
  legDistancesM: number[];
  totalDistanceM: number;
  speedSectionDistanceM: number;
  sssIdx: number;
  essIdx: number;
  goalIdx: number;
}

/**
 * Shortest-path optimization across turnpoint cylinders on the WGS-84 ellipsoid
 * following CIVL/XCTrack task geometry (EXIT/ENTER SSS, cylinder rims, LINE goal).
 */
export function optimizeTaskRoute(turnpoints: XcTurnpoint[]): OptimizedRouteResult {
  const N = turnpoints.length;
  if (N === 0) {
    return {
      touchPoints: [],
      legDistancesM: [],
      totalDistanceM: 0,
      speedSectionDistanceM: 0,
      sssIdx: 0,
      essIdx: 0,
      goalIdx: 0,
    };
  }

  let sssIdx = turnpoints.findIndex((tp) => tp.type === 'sss');
  let essIdx = turnpoints.findIndex((tp) => tp.type === 'ess');
  let goalIdx = turnpoints.findIndex((tp) => tp.isGoal || tp.type === 'goal');
  if (goalIdx === -1) goalIdx = N - 1;
  if (essIdx === -1) essIdx = goalIdx;
  if (sssIdx === -1) sssIdx = turnpoints.findIndex((tp) => tp.type !== 'takeoff');
  if (sssIdx === -1) sssIdx = 0;

  const Q: Array<LatLon & { index: number }> = turnpoints.map((tp, index) => ({
    lat: tp.lat,
    lon: tp.lon,
    index,
  }));

  if (N === 1) {
    return {
      touchPoints: Q,
      legDistancesM: [],
      totalDistanceM: 0,
      speedSectionDistanceM: 0,
      sssIdx,
      essIdx,
      goalIdx,
    };
  }

  const maxIterations = 18;
  for (let iter = 0; iter < maxIterations; iter++) {
    for (let i = 0; i < N; i++) {
      const tp = turnpoints[i];
      const center: LatLon = { lat: tp.lat, lon: tp.lon };
      const radiusM = Math.max(0, tp.radiusM || 0);

      if (i === 0) {
        if (tp.type === 'takeoff' || radiusM === 0) {
          Q[0] = { lat: center.lat, lon: center.lon, index: 0 };
        } else {
          const brng = vincentyBearing(center, Q[1]);
          const isExit = (tp.direction ?? 'exit') === 'exit';
          const targetBrng = isExit ? brng : brng + Math.PI;
          const pt = vincentyDestination(center, radiusM, targetBrng);
          Q[0] = { lat: pt.lat, lon: pt.lon, index: 0 };
        }
        continue;
      }

      if (i === N - 1) {
        if (radiusM === 0 || tp.goalType === 'line') {
          Q[i] = { lat: center.lat, lon: center.lon, index: i };
        } else {
          const brng = vincentyBearing(center, Q[i - 1]);
          const pt = vincentyDestination(center, radiusM, brng);
          Q[i] = { lat: pt.lat, lon: pt.lon, index: i };
        }
        continue;
      }

      if (radiusM === 0) {
        Q[i] = { lat: center.lat, lon: center.lon, index: i };
        continue;
      }

      const prevPt = Q[i - 1];
      const nextPt = Q[i + 1];

      // Intermediate EXIT SSS starts on rim facing next turnpoint.
      if (tp.type === 'sss' && (tp.direction ?? 'exit') === 'exit') {
        const bNext = vincentyBearing(center, nextPt);
        const pt = vincentyDestination(center, radiusM, bNext);
        Q[i] = { lat: pt.lat, lon: pt.lon, index: i };
        continue;
      }

      // Ternary search along the cylinder rim minimizing d(prev, P) + d(P, next).
      const bPrev = vincentyBearing(center, prevPt);
      const bNext = vincentyBearing(center, nextPt);
      const midBrng = Math.atan2(
        Math.sin(bPrev) + Math.sin(bNext),
        Math.cos(bPrev) + Math.cos(bNext),
      );

      let low = midBrng - Math.PI / 2;
      let high = midBrng + Math.PI / 2;

      for (let step = 0; step < 16; step++) {
        const m1 = low + (high - low) / 3;
        const m2 = high - (high - low) / 3;
        const p1 = vincentyDestination(center, radiusM, m1);
        const p2 = vincentyDestination(center, radiusM, m2);
        const d1 = vincentyDistance(prevPt, p1) + vincentyDistance(p1, nextPt);
        const d2 = vincentyDistance(prevPt, p2) + vincentyDistance(p2, nextPt);
        if (d1 < d2) high = m2;
        else low = m1;
      }

      const bestPt = vincentyDestination(center, radiusM, (low + high) / 2);
      Q[i] = { lat: bestPt.lat, lon: bestPt.lon, index: i };
    }
  }

  const legDistancesM: number[] = [];
  let totalDistanceM = 0;
  let speedSectionDistanceM = 0;
  for (let i = 0; i < N - 1; i++) {
    const d = vincentyDistance(Q[i], Q[i + 1]);
    legDistancesM.push(d);
    totalDistanceM += d;
    if (i >= sssIdx && i < essIdx) {
      speedSectionDistanceM += d;
    }
  }

  return {
    touchPoints: Q,
    legDistancesM,
    totalDistanceM,
    speedSectionDistanceM,
    sssIdx,
    essIdx,
    goalIdx,
  };
}
