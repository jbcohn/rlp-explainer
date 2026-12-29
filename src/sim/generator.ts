import { sampleCourseFrame } from '../task/course';
import type { CourseModel, ExtraPilotSpec, PilotTrack, ScenarioId, ThermalSite } from '../types';
import { GAGGLE_COLOR, NAMED_PILOTS } from './scenarios';

interface CustomThermalStop {
  ssDistM: number;
  acrossM: number;
  strengthMs: number;
}

interface PilotFlightPlan {
  id: string;
  name: string;
  color: string;
  isNamed: boolean;
  isExtra: boolean;
  isLandedOut: boolean;
  /** Seconds before crossing SSS (delay >= 0). */
  startDelaySec: number;
  /** Base glide speed (m/s). */
  glideSpeedMs: number;
  /** Lateral offset across course (m, + right, - left). */
  acrossM: number;
  /** Thermal climb rate multiplier. */
  climbScale: number;
  /** Optional per-thermal climb rate multiplier. */
  climbScaleFn?: (thermalIdx: number, numThermals: number) => number;
  /** Function returning extra glide speed bonus for a given glide index (0..numGlides-1). */
  glideSpeedFn?: (glideIdx: number, numGlides: number) => number;
  /** Function returning extra lateral offset for a given glide index. */
  acrossFn?: (glideIdx: number, numGlides: number) => number;
  /** Optional custom thermal stops (e.g., 60° river crossing & East plateau street). */
  customThermalStops?: CustomThermalStop[];
  /** Stop flying after this fraction of the speed section (for landed-out pilot). */
  landOutFrac?: number;
  /** Subtle deterministic weave seed. */
  seed: number;
  /** Thermal height boost (m). */
  altOffsetM?: number;
}

/**
 * Build Sol's realistic split-route East-of-river thermal stops scaled to the task:
 * - Stop 0: exact 60° off-course opening leg perpendicular across the Columbia River to the East bench.
 * - Stops 1..k: fast East plateau street arcing back smoothly toward ESS.
 */
export function buildSplitRouteEastStops(course: CourseModel): CustomThermalStop[] {
  const L = course.speedSectionM;
  const sCross = L * 0.085;
  const eastCross = sCross * Math.tan((60 * Math.PI) / 180); // exact 60.0° off course!
  const scale = L / 67800;

  return [
    { ssDistM: sCross, acrossM: eastCross, strengthMs: 2.6 },
    { ssDistM: L * 0.27, acrossM: 10600 * scale, strengthMs: 3.15 },
    { ssDistM: L * 0.45, acrossM: 9600 * scale, strengthMs: 3.25 },
    { ssDistM: L * 0.63, acrossM: 7100 * scale, strengthMs: 3.3 },
    { ssDistM: L * 0.80, acrossM: 3600 * scale, strengthMs: 3.2 },
  ];
}

/** Lateral arc offset (- left / West terrain side) for the direct line in split-route. */
export function splitRouteWestAcrossM(glideIdx: number, numGlides: number): number {
  if (glideIdx >= numGlides - 1) return 0;
  return -Math.sin(((glideIdx + 0.65) / numGlides) * Math.PI) * 1650;
}

/**
 * Alternate-line thermal sites to render extra cumulus clouds & lift columns
 * for scenarios where Sol flies off the main course axis.
 */
export function getScenarioAltThermals(
  course: CourseModel,
  scenarioId: ScenarioId,
): ThermalSite[] {
  if (scenarioId === 'two-lines') {
    return course.thermals.map((th, i) => {
      const acrossM = -2600;
      const frame = sampleCourseFrame(course, th.ssDistM);
      const x = frame.x + frame.nx * acrossM;
      const y = frame.y + frame.ny * acrossM;
      return {
        ...th,
        id: 100 + i,
        x,
        y,
        acrossM,
        groundM: course.sampleTerrainM(x, y),
        isAltLine: true,
      };
    });
  }

  if (scenarioId === 'split-route') {
    const stops = buildSplitRouteEastStops(course);
    return stops.map((st, i) => {
      const frame = sampleCourseFrame(course, st.ssDistM);
      const x = frame.x + frame.nx * st.acrossM;
      const y = frame.y + frame.ny * st.acrossM;
      return {
        id: 200 + i,
        ssDistM: st.ssDistM,
        x,
        y,
        acrossM: st.acrossM,
        groundM: course.sampleTerrainM(x, y),
        topAltM: course.cloudBaseM - 160,
        cloudBaseM: course.cloudBaseM,
        radiusM: 220,
        strengthMs: st.strengthMs,
        isAltLine: true,
      };
    });
  }

  return [];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface RawSegment {
  t0: number;
  t1: number;
  s0: number;
  s1: number;
  z0: number;
  z1: number;
  across0: number;
  across1: number;
  isThermal: boolean;
  glideIdx: number;
  thermalIdx: number;
}

function buildPlanSegments(
  course: CourseModel,
  plan: PilotFlightPlan,
): { segments: RawSegment[]; startSec: number; finishSec: number; totalSec: number; maxDistM: number } {
  const L = course.speedSectionM;
  const customStops = plan.customThermalStops;
  const numThermals = customStops ? customStops.length : course.thermals.length;
  const numGlides = numThermals + 1;
  const thermalStops = customStops
    ? customStops.map((st) => st.ssDistM)
    : course.thermals.map((th) => th.ssDistM);

  // Build base altitude corridor cleanly above terrain across the entire task.
  const floorM = course.valleyFloorM;
  const topM = course.cloudBaseM - 180;
  const safeMinAgl = 340;
  const climbSpan = clamp(topM - (floorM + 680), 420, 880);
  const baseGlideTop = Math.min(topM, floorM + 680 + climbSpan) + (plan.altOffsetM ?? 0);
  const landOutDist = plan.landOutFrac !== undefined ? L * plan.landOutFrac : Infinity;

  const segments: RawSegment[] = [];
  let t = plan.startDelaySec;
  let s = 0;
  let z = Math.min(topM, Math.max(course.sampleTerrainM(course.ssPoints[0]?.x ?? 0, course.ssPoints[0]?.y ?? 0) + 520, baseGlideTop - 80));
  let curAcross = customStops ? 0 : plan.acrossFn ? plan.acrossFn(0, numGlides) : plan.acrossM;
  const startSec = t;
  let finishSec = -1;
  let maxDistM = 0;

  for (let g = 0; g < numGlides; g++) {
    const sTarget = g < numThermals ? thermalStops[g] : L;
    const targetDist = Math.min(sTarget, landOutDist);
    const legDist = Math.max(0, targetDist - s);
    const gSpeed =
      plan.glideSpeedFn ? plan.glideSpeedFn(g, numGlides) : plan.glideSpeedMs;
    const targetAcross = customStops
      ? g < numThermals
        ? customStops[g].acrossM + plan.acrossM
        : plan.acrossM
      : plan.acrossFn
        ? plan.acrossFn(g, numGlides)
        : plan.acrossM;

    if (legDist > 1) {
      const groundDist = Math.hypot(legDist, targetAcross - curAcross);
      const glideDur = Math.max(15, Math.round(groundDist / Math.max(8, gSpeed)));
      const landingThisLeg = targetDist >= landOutDist - 1;
      const frameEnd = sampleCourseFrame(course, targetDist);
      const terrainEnd = course.sampleTerrainM(
        frameEnd.x + frameEnd.nx * targetAcross,
        frameEnd.y + frameEnd.ny * targetAcross,
      );
      const glideRatio = g === numGlides - 1 ? 11.2 : 10.2;
      const sinkM = groundDist / glideRatio;
      const zTarget = landingThisLeg
        ? terrainEnd + 4
        : Math.max(terrainEnd + safeMinAgl, Math.min(topM - 60, z - sinkM));

      segments.push({
        t0: t,
        t1: t + glideDur,
        s0: s,
        s1: targetDist,
        z0: z,
        z1: zTarget,
        across0: curAcross,
        across1: targetAcross,
        isThermal: false,
        glideIdx: g,
        thermalIdx: -1,
      });
      t += glideDur;
      s = targetDist;
      z = zTarget;
      curAcross = targetAcross;
      maxDistM = Math.max(maxDistM, s);

      if (landingThisLeg) {
        return { segments, startSec, finishSec: -1, totalSec: t, maxDistM };
      }
    }

    // Thermal before next glide.
    if (g < numThermals) {
      const strength = customStops
        ? customStops[g].strengthMs
        : course.thermals[g].strengthMs;
      const nextAcross = customStops
        ? curAcross
        : plan.acrossFn
          ? plan.acrossFn(g + 1, numGlides)
          : plan.acrossM;
      const frameTh = sampleCourseFrame(course, s);
      const terrainTh = course.sampleTerrainM(
        frameTh.x + frameTh.nx * curAcross,
        frameTh.y + frameTh.ny * curAcross,
      );
      const climbGoal = Math.min(
        topM + (plan.altOffsetM ?? 0),
        Math.max(terrainTh + safeMinAgl + 380, baseGlideTop),
      );
      const neededClimb = Math.max(240, climbGoal - z);
      const climbScale = plan.climbScaleFn
        ? plan.climbScaleFn(g, numThermals)
        : plan.climbScale;
      const climbRate = strength * climbScale;
      const climbDur = Math.max(60, Math.round(neededClimb / Math.max(1.5, climbRate)));

      segments.push({
        t0: t,
        t1: t + climbDur,
        s0: s,
        s1: s,
        z0: z,
        z1: z + neededClimb,
        across0: curAcross,
        across1: customStops ? curAcross : curAcross * 0.5 + nextAcross * 0.5,
        isThermal: true,
        glideIdx: g,
        thermalIdx: g,
      });
      t += climbDur;
      z = z + neededClimb;
      curAcross = customStops ? curAcross : curAcross * 0.5 + nextAcross * 0.5;
    } else {
      finishSec = t;
    }
  }

  return { segments, startSec, finishSec, totalSec: t, maxDistM: L };
}

function buildPilotPlans(
  course: CourseModel,
  scenarioId: ScenarioId,
): PilotFlightPlan[] {
  const landedKm = Math.max(1, Math.round((course.speedSectionM * 0.26) / 1000));
  const plans: PilotFlightPlan[] = [];

  if (scenarioId === 'one-leader') {
    plans.push(
      {
        id: 'lea',
        name: NAMED_PILOTS[0].name,
        color: NAMED_PILOTS[0].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 0,
        glideSpeedMs: 12.6,
        acrossM: 0,
        climbScale: 1.04,
        seed: 1.1,
      },
      {
        id: 'finn',
        name: NAMED_PILOTS[1].name,
        color: NAMED_PILOTS[1].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 36,
        glideSpeedMs: 12.55,
        acrossM: 35,
        climbScale: 1.02,
        seed: 2.3,
        altOffsetM: -18,
      },
      {
        id: 'sol',
        name: NAMED_PILOTS[2].name,
        color: NAMED_PILOTS[2].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 72,
        glideSpeedMs: 12.5,
        acrossM: -40,
        climbScale: 1.0,
        seed: 3.7,
        altOffsetM: -32,
      },
    );
  } else if (scenarioId === 'rotating') {
    // Each named pilot leads 2 of the 6 glides cleanly (g % 3 === who).
    // Slight leader speedbar advantage + staggered entry offset keeps all 3 tightly grouped
    // at thermal tops so each spends ~30-40% of gliding time leading in clean air!
    const pickLeader = (g: number) => g % 3;
    const speedFor = (g: number, who: number) => {
      if (pickLeader(g) === who) return g === 5 ? 14.8 : g >= 2 ? 14.4 : 13.8;
      return 12.1;
    };
    plans.push(
      {
        id: 'lea',
        name: NAMED_PILOTS[0].name,
        color: NAMED_PILOTS[0].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 0,
        glideSpeedMs: 12.5,
        acrossM: 35,
        climbScale: 1.0,
        glideSpeedFn: (g) => speedFor(g, 0),
        seed: 1.1,
      },
      {
        id: 'finn',
        name: NAMED_PILOTS[1].name,
        color: NAMED_PILOTS[1].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 2,
        glideSpeedMs: 12.5,
        acrossM: -35,
        climbScale: 1.04,
        glideSpeedFn: (g) => speedFor(g, 1),
        seed: 2.3,
        altOffsetM: 6,
      },
      {
        id: 'sol',
        name: NAMED_PILOTS[2].name,
        color: NAMED_PILOTS[2].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 4,
        glideSpeedMs: 12.5,
        acrossM: 0,
        climbScale: 1.09,
        glideSpeedFn: (g) => speedFor(g, 2),
        seed: 3.7,
        altOffsetM: -6,
      },
    );
  } else if (scenarioId === 'pass-at-end') {
    plans.push(
      {
        id: 'lea',
        name: NAMED_PILOTS[0].name,
        color: NAMED_PILOTS[0].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 0,
        glideSpeedMs: 12.4,
        acrossM: 0,
        climbScale: 1.03,
        glideSpeedFn: (g, n) => (g === n - 1 ? 11.4 : 12.4),
        seed: 1.1,
      },
      {
        id: 'finn',
        name: NAMED_PILOTS[1].name,
        color: NAMED_PILOTS[1].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 38,
        glideSpeedMs: 12.4,
        acrossM: 40,
        climbScale: 1.04,
        // Full speedbar surge on the final glide to overtake Lea and cross ESS first!
        glideSpeedFn: (g, n) => (g === n - 1 ? 15.6 : 12.4),
        seed: 2.3,
        altOffsetM: -10,
      },
      {
        id: 'sol',
        name: NAMED_PILOTS[2].name,
        color: NAMED_PILOTS[2].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 74,
        glideSpeedMs: 12.3,
        acrossM: -45,
        climbScale: 1.0,
        seed: 3.7,
        altOffsetM: -25,
      },
    );
  } else if (scenarioId === 'two-lines') {
    plans.push(
      {
        id: 'lea',
        name: NAMED_PILOTS[0].name,
        color: NAMED_PILOTS[0].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 0,
        glideSpeedMs: 12.6,
        acrossM: 0,
        climbScale: 1.05,
        seed: 1.1,
      },
      {
        id: 'finn',
        name: NAMED_PILOTS[1].name,
        color: NAMED_PILOTS[1].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 36,
        glideSpeedMs: 12.55,
        acrossM: 30,
        climbScale: 1.03,
        seed: 2.3,
        altOffsetM: -15,
      },
      {
        id: 'sol',
        name: NAMED_PILOTS[2].name,
        color: NAMED_PILOTS[2].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 8,
        glideSpeedMs: 12.2,
        acrossM: -2600, // independent left line outside grey cone laterally (when cone angle is 60° and d >= 2.6km)
        climbScale: 0.94,
        seed: 3.7,
        altOffsetM: -40,
      },
    );
  } else if (scenarioId === 'split-route') {
    // Realistic Chelan → Okanogan split:
    // - Direct / left-side terrain line (Lea & Finn): stays on mountains left (-West) of the river,
    //   fast early, slower later in weaker lift.
    // - East of Columbia River (Sol): flies a ~60° off-course opening leg perpendicular across the river
    //   to establish on the East bench (slow early), then booms fast up the East plateau to overtake
    //   and win ESS first!
    const directSpeed = (g: number, n: number) => (g < n * 0.5 ? 13.6 : 9.8);
    const directClimb = (th: number, n: number) => (th < n * 0.5 ? 1.25 : 0.7);
    const eastStops = buildSplitRouteEastStops(course);
    const eastSpeed = (g: number) => (g === 0 ? 10.6 : 16.9);
    const eastClimb = (th: number) => (th === 0 ? 0.72 : 1.72);

    plans.push(
      {
        id: 'lea',
        name: NAMED_PILOTS[0].name,
        color: NAMED_PILOTS[0].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 0,
        glideSpeedMs: 12.0,
        acrossM: 0,
        acrossFn: splitRouteWestAcrossM,
        climbScale: 1.0,
        glideSpeedFn: directSpeed,
        climbScaleFn: directClimb,
        seed: 1.1,
      },
      {
        id: 'finn',
        name: NAMED_PILOTS[1].name,
        color: NAMED_PILOTS[1].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 36,
        glideSpeedMs: 12.0,
        acrossM: 0,
        acrossFn: (g, n) => splitRouteWestAcrossM(g, n) + 35,
        climbScale: 0.99,
        glideSpeedFn: directSpeed,
        climbScaleFn: directClimb,
        seed: 2.3,
        altOffsetM: -18,
      },
      {
        id: 'sol',
        name: NAMED_PILOTS[2].name,
        color: NAMED_PILOTS[2].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 4,
        glideSpeedMs: 13.2,
        acrossM: 0,
        climbScale: 1.0,
        customThermalStops: eastStops,
        glideSpeedFn: eastSpeed,
        climbScaleFn: eastClimb,
        seed: 3.7,
        altOffsetM: -10,
      },
    );
  } else {
    // side-by-side: Lea and Finn fly ~320 m abreast (±160 m); Sol trails behind both.
    plans.push(
      {
        id: 'lea',
        name: NAMED_PILOTS[0].name,
        color: NAMED_PILOTS[0].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 0,
        glideSpeedMs: 12.6,
        acrossM: -165,
        climbScale: 1.04,
        seed: 1.1,
      },
      {
        id: 'finn',
        name: NAMED_PILOTS[1].name,
        color: NAMED_PILOTS[1].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 2,
        glideSpeedMs: 12.6,
        acrossM: 165,
        climbScale: 1.04,
        seed: 2.3,
        altOffsetM: 6,
      },
      {
        id: 'sol',
        name: NAMED_PILOTS[2].name,
        color: NAMED_PILOTS[2].color,
        isNamed: true,
        isExtra: false,
        isLandedOut: false,
        startDelaySec: 46,
        glideSpeedMs: 12.45,
        acrossM: 0,
        climbScale: 1.01,
        seed: 3.7,
        altOffsetM: -20,
      },
    );
  }

  // 7 Gaggle pilots behind the leaders with realistic lateral spread.
  // In split-route, Gaggle 1–5 trail Lea/Finn on the left-side terrain line and
  // Gaggle 6–7 trail Sol on the exact 60° East-of-river crossing & plateau stops.
  const sharedEastStops =
    scenarioId === 'split-route' ? buildSplitRouteEastStops(course) : undefined;
  for (let i = 0; i < 7; i++) {
    const isEastTail = scenarioId === 'split-route' && i >= 5;
    const isDirectSplit = scenarioId === 'split-route' && i < 5;
    const startDelay = isEastTail ? 150 + (i - 5) * 60 : isDirectSplit ? 95 + i * 28 : 105 + i * 24;
    const lateral = isEastTail
      ? (i === 5 ? 60 : -55)
      : (i % 2 === 0 ? 1 : -1) * (60 + (i % 3) * 55);
    plans.push({
      id: `gaggle-${i + 1}`,
      name: `Gaggle ${i + 1}`,
      color: GAGGLE_COLOR,
      isNamed: false,
      isExtra: false,
      isLandedOut: false,
      startDelaySec: startDelay,
      glideSpeedMs: 12.2 - (i % 4) * 0.12,
      acrossM: lateral,
      climbScale: 0.96 - (i % 3) * 0.025,
      ...(isDirectSplit
        ? {
            acrossFn: (g: number, n: number) => splitRouteWestAcrossM(g, n) + lateral,
            glideSpeedFn: (g: number, n: number) => (g < n * 0.5 ? 13.3 : 9.5),
            climbScaleFn: (th: number, n: number) => (th < n * 0.5 ? 1.19 : 0.67),
          }
        : {}),
      ...(isEastTail && sharedEastStops
        ? {
            customThermalStops: sharedEastStops,
            glideSpeedFn: (g: number) => (g === 0 ? 10.2 : 16.4),
            climbScaleFn: (th: number) => (th === 0 ? 0.69 : 1.66),
          }
        : {}),
      seed: 10 + i * 1.9,
      altOffsetM: -50 - i * 8,
    });
  }

  // 1 landed-out pilot at ~26% of speed section (~km 13 on 50 km).
  plans.push({
    id: 'landed',
    name: `Landed at km ${landedKm}`,
    color: '#64748b',
    isNamed: false,
    isExtra: false,
    isLandedOut: true,
    startDelaySec: 65,
    glideSpeedMs: 11.4,
    acrossM: 420,
    climbScale: 0.85,
    landOutFrac: 0.26,
    seed: 99.1,
  });

  return plans;
}

/**
 * Generate deterministic 1-second-resolution 3D tracks for all 11 base pilots
 * plus any user-added extra pilots along the active course model.
 */
export function generateScenarioTracks(
  course: CourseModel,
  scenarioId: ScenarioId,
  extraPilots: ExtraPilotSpec[],
): PilotTrack[] {
  const plans = buildPilotPlans(course, scenarioId);
  const built = plans.map((p) => ({ plan: p, data: buildPlanSegments(course, p) }));

  // Total duration = max finisher time + 20s gentle run-out for smooth finish rendering.
  let maxFinish = 0;
  for (const b of built) {
    if (b.data.finishSec > maxFinish) maxFinish = b.data.finishSec;
  }
  const durationSec = Math.max(300, maxFinish + 5);
  const length = durationSec + 1;

  const tracks: PilotTrack[] = built.map(({ plan, data }) => {
    const x = new Float32Array(length);
    const y = new Float32Array(length);
    const z = new Float32Array(length);
    const ssDistM = new Float32Array(length);
    const courseDistM = new Float32Array(length);
    const onSpeedSection = new Uint8Array(length);
    const isThermalling = new Uint8Array(length);

    const startFrame = sampleCourseFrame(course, 0);
    const startAcross = plan.acrossFn ? plan.acrossFn(0, course.thermals.length + 1) : plan.acrossM;
    const preZ = data.segments[0]?.z0 ?? course.cloudBaseM - 500;
    const lastSeg = data.segments[data.segments.length - 1];
    const endFrame = sampleCourseFrame(course, data.maxDistM);

    let segIdx = 0;
    let bestSs = -1;

    for (let t = 0; t < length; t++) {
      // Before start: gently approach SSS cylinder from behind along course tangent.
      if (t < data.startSec) {
        const dt = data.startSec - t;
        const backM = Math.min(1800, dt * 8.5);
        const px = startFrame.x - startFrame.tx * backM + startFrame.nx * startAcross;
        const py = startFrame.y - startFrame.ty * backM + startFrame.ny * startAcross;
        x[t] = px;
        y[t] = py;
        z[t] = preZ + Math.sin(t * 0.09 + plan.seed) * 6;
        ssDistM[t] = -1;
        courseDistM[t] = -backM;
        onSpeedSection[t] = 0;
        isThermalling[t] = 0;
        continue;
      }

      // Advance active segment pointer.
      while (segIdx < data.segments.length && t > data.segments[segIdx].t1) {
        segIdx++;
      }

      if (segIdx >= data.segments.length) {
        // Either landed out or crossed ESS.
        if (plan.isLandedOut) {
          const across = lastSeg ? lastSeg.across1 : plan.acrossM;
          x[t] = endFrame.x + endFrame.nx * across;
          y[t] = endFrame.y + endFrame.ny * across;
          z[t] = lastSeg ? lastSeg.z1 : course.sampleTerrainM(x[t], y[t]) + 3;
          ssDistM[t] = bestSs;
          courseDistM[t] = data.maxDistM;
          onSpeedSection[t] = 0;
          isThermalling[t] = 0;
        } else {
          // Gentle post-ESS run-out glide.
          const dt = t - (data.finishSec >= 0 ? data.finishSec : data.totalSec);
          const runM = dt * 11.5;
          const across = lastSeg ? lastSeg.across1 : plan.acrossM;
          const px = endFrame.x + endFrame.tx * runM + endFrame.nx * across;
          const py = endFrame.y + endFrame.ty * runM + endFrame.ny * across;
          const ground = course.sampleTerrainM(px, py);
          x[t] = px;
          y[t] = py;
          z[t] = Math.max(ground + 120, (lastSeg?.z1 ?? ground + 400) - runM * 0.08);
          ssDistM[t] = course.speedSectionM;
          courseDistM[t] = course.speedSectionM + runM;
          onSpeedSection[t] = 0;
          isThermalling[t] = 0;
        }
        continue;
      }

      const seg = data.segments[segIdx];
      const u = clamp((t - seg.t0) / Math.max(1, seg.t1 - seg.t0), 0, 1);
      const sNow = seg.s0 + (seg.s1 - seg.s0) * u;
      const zNow = seg.z0 + (seg.z1 - seg.z0) * u;
      const acrossNow = seg.across0 + (seg.across1 - seg.across0) * u;
      const frame = sampleCourseFrame(course, sNow);

      if (seg.isThermal) {
        // 3D helical thermal circle (~22s per 360°, ~90 m radius).
        // Taper circle radius gently at entry/exit for smooth transitions.
        const env = Math.sin(u * Math.PI);
        const radius = 50 + 45 * Math.min(1, env * 4.5);
        const phase = (t - seg.t0) * ((2 * Math.PI) / 22) + plan.seed * 0.7;
        const cx = frame.x + frame.nx * acrossNow;
        const cy = frame.y + frame.ny * acrossNow;
        x[t] = cx + Math.cos(phase) * radius;
        y[t] = cy + Math.sin(phase) * radius;
        z[t] = zNow;
        isThermalling[t] = 1;
      } else {
        // Slight organic lateral weave so trails look lived-in without distorting cones.
        const weave = Math.sin(t * 0.045 + plan.seed) * 18 * Math.sin(u * Math.PI);
        x[t] = frame.x + frame.nx * (acrossNow + weave);
        y[t] = frame.y + frame.ny * (acrossNow + weave);
        z[t] = zNow;
        isThermalling[t] = 0;
      }

      if (sNow > bestSs) bestSs = Math.min(course.speedSectionM, sNow);
      ssDistM[t] = bestSs;
      courseDistM[t] = sNow;
      onSpeedSection[t] = 1;
    }

    const elapsedSec =
      !plan.isLandedOut && data.finishSec >= 0 ? data.finishSec - data.startSec : -1;

    return {
      id: plan.id,
      name: plan.name,
      color: plan.color,
      isNamed: plan.isNamed,
      isExtra: plan.isExtra,
      isLandedOut: plan.isLandedOut,
      landedAtM: plan.isLandedOut ? data.maxDistM : undefined,
      length,
      x,
      y,
      z,
      ssDistM,
      courseDistM,
      onSpeedSection,
      isThermalling,
      startSec: data.startSec,
      finishSec: data.finishSec,
      elapsedSec,
      maxDistM: data.maxDistM,
    };
  });

  // Generate up to 5 extra pilots relative to Lea (0), Finn (1), or Sol (2)
  // in their local course tangent/normal/up frame.
  for (const extra of extraPilots.slice(0, 5)) {
    const refIdx = clamp(extra.refPilotIdx, 0, 2);
    const ref = tracks[refIdx];
    if (!ref) continue;

    const x = new Float32Array(length);
    const y = new Float32Array(length);
    const z = new Float32Array(length);
    const ssDistM = new Float32Array(length);
    const courseDistM = new Float32Array(length);
    const onSpeedSection = new Uint8Array(length);
    const isThermalling = new Uint8Array(length);

    let bestSs = -1;
    let startSec = -1;
    let finishSec = -1;

    for (let t = 0; t < length; t++) {
      const sRef = ref.courseDistM[t];
      const frame = sampleCourseFrame(course, sRef);
      const px = ref.x[t] + frame.tx * extra.alongM + frame.nx * extra.acrossM;
      const py = ref.y[t] + frame.ty * extra.alongM + frame.ny * extra.acrossM;
      const terrain = course.sampleTerrainM(px, py);
      const pz = Math.max(terrain + 30, ref.z[t] + extra.heightM);
      const sNow = clamp(sRef + extra.alongM, -2000, course.speedSectionM + 2000);

      x[t] = px;
      y[t] = py;
      z[t] = pz;
      courseDistM[t] = sNow;
      isThermalling[t] = ref.isThermalling[t];

      if (sNow >= 0 && startSec === -1) startSec = t;
      if (sNow >= course.speedSectionM && finishSec === -1) finishSec = t;

      const onSs = sNow >= 0 && sNow <= course.speedSectionM && finishSec === -1 ? 1 : 0;
      onSpeedSection[t] = onSs;
      if (sNow >= 0) {
        const clampedS = Math.min(course.speedSectionM, sNow);
        if (clampedS > bestSs) bestSs = clampedS;
      }
      ssDistM[t] = bestSs;
    }

    if (startSec === -1) startSec = ref.startSec;
    if (finishSec === -1) finishSec = ref.finishSec;
    const elapsedSec = finishSec >= startSec ? finishSec - startSec : ref.elapsedSec;

    tracks.push({
      id: extra.id,
      name: extra.name,
      color: extra.color,
      isNamed: true,
      isExtra: true,
      isLandedOut: false,
      length,
      x,
      y,
      z,
      ssDistM,
      courseDistM,
      onSpeedSection,
      isThermalling,
      startSec,
      finishSec,
      elapsedSec,
      maxDistM: bestSs > 0 ? bestSs : course.speedSectionM,
    });
  }

  return tracks;
}
