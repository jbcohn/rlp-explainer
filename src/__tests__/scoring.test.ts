import { describe, expect, it } from 'vitest';
import { computeScoring, evaluateSingleConeK, pwcaDistanceWeight } from '../scoring/rlp';
import { generateScenarioTracks } from '../sim/generator';
import { buildCourseModel, sampleCourseFrame } from '../task/course';
import { CHELAN_OKANOGAN_TASK, DEFAULT_50KM_TASK, ST_ANDRE_TASK } from '../task/presets';
import { DEFAULT_RLP_SETTINGS } from '../types';

describe('PWCA 2026 & RLP scoring math', () => {
  it('PWCA distance weight equals 0 at endpoints and peaks strictly inside (0, 1)', () => {
    expect(pwcaDistanceWeight(0)).toBe(0);
    expect(pwcaDistanceWeight(1)).toBe(0);
    expect(pwcaDistanceWeight(0.5)).toBeGreaterThan(0.9);
    expect(pwcaDistanceWeight(0.1)).toBeGreaterThan(0);
  });

  it('evaluates single-neighbor black, grey, and clear cones accurately', () => {
    expect(evaluateSingleConeK(500, 10, DEFAULT_RLP_SETTINGS)).toEqual({
      k: 0,
      zone: 'black',
    });
    expect(evaluateSingleConeK(3200, 10, DEFAULT_RLP_SETTINGS)).toEqual({
      k: 1,
      zone: 'clear',
    });
    expect(evaluateSingleConeK(1200, 65, DEFAULT_RLP_SETTINGS)).toEqual({
      k: 1,
      zone: 'clear',
    });
    const mid = evaluateSingleConeK(1875, 45, DEFAULT_RLP_SETTINGS);
    expect(mid.zone).toBe('grey');
    expect(mid.k).toBeCloseTo(0.75, 3);
  });
});

describe('Default 50 km scenario differentiation', () => {
  const course = buildCourseModel(DEFAULT_50KM_TASK);

  it('one-leader: Lea leads almost all gliding; Finn drops heavily in RLP', () => {
    const tracks = generateScenarioTracks(course, 'one-leader', []);
    const res = computeScoring(course, tracks, DEFAULT_RLP_SETTINGS);
    const lea = res.pilots[0];
    const finn = res.pilots[1];
    expect(lea.leadingRatio).toBeGreaterThan(0.9);
    expect(finn.leadingRatio).toBeLessThan(0.18);
    expect(lea.realPoints).toBeGreaterThan(finn.realPoints + 40);
    expect(finn.realPoints).toBeLessThan(finn.classicPoints - 25);
  });

  it('rotating: Lea, Finn, and Sol share the lead with balanced RLP scores', () => {
    const tracks = generateScenarioTracks(course, 'rotating', []);
    const res = computeScoring(course, tracks, DEFAULT_RLP_SETTINGS);
    const lea = res.pilots[0];
    const finn = res.pilots[1];
    const sol = res.pilots[2];
    expect(lea.leadingRatio).toBeGreaterThan(0.2);
    expect(finn.leadingRatio).toBeGreaterThan(0.2);
    expect(sol.leadingRatio).toBeGreaterThan(0.2);
    expect(Math.max(lea.realPoints, finn.realPoints, sol.realPoints) -
      Math.min(lea.realPoints, finn.realPoints, sol.realPoints)).toBeLessThan(35);
  });

  it('pass-at-end: Finn finishes faster than Lea, yet Lea beats Finn in RLP', () => {
    const tracks = generateScenarioTracks(course, 'pass-at-end', []);
    const res = computeScoring(course, tracks, DEFAULT_RLP_SETTINGS);
    const lea = res.pilots[0];
    const finn = res.pilots[1];
    expect(finn.elapsedSec).toBeLessThan(lea.elapsedSec);
    expect(lea.leadingRatio).toBeGreaterThan(0.8);
    expect(finn.leadingRatio).toBeLessThan(0.25);
    expect(lea.realPoints).toBeGreaterThan(finn.realPoints + 35);
  });

  it('two-lines: Sol flying 2.6 km left keeps near-full clean-air leading ratio', () => {
    const tracks = generateScenarioTracks(course, 'two-lines', []);
    const res = computeScoring(course, tracks, DEFAULT_RLP_SETTINGS);
    const finn = res.pilots[1];
    const sol = res.pilots[2];
    expect(sol.leadingRatio).toBeGreaterThan(0.9);
    expect(sol.realPoints).toBeGreaterThan(finn.realPoints + 30);
  });

  it('side-by-side: Lea and Finn keep >90% leading while Sol trailing drops', () => {
    const tracks = generateScenarioTracks(course, 'side-by-side', []);
    const res = computeScoring(course, tracks, DEFAULT_RLP_SETTINGS);
    const lea = res.pilots[0];
    const finn = res.pilots[1];
    const sol = res.pilots[2];
    expect(lea.leadingRatio).toBeGreaterThan(0.9);
    expect(finn.leadingRatio).toBeGreaterThan(0.9);
    expect(sol.leadingRatio).toBeLessThan(0.2);
    expect(finn.realPoints).toBeGreaterThan(sol.realPoints + 40);
  });

  it('split-route: 60° perpendicular crossing leg vs left-side terrain line, Classic vs RLP diverge', () => {
    for (const preset of [DEFAULT_50KM_TASK, CHELAN_OKANOGAN_TASK]) {
      const c = buildCourseModel(preset);
      const tracks = generateScenarioTracks(c, 'split-route', []);
      const res = computeScoring(c, tracks, DEFAULT_RLP_SETTINGS);
      const lea = res.pilots[0];
      const finn = res.pilots[1];
      const sol = res.pilots[2];

      // Measure Sol's opening crossing leg angle off the course tangent (around t=200s).
      const t0 = tracks[2].startSec + 40;
      const t1 = t0 + 220;
      const f = sampleCourseFrame(c, 0);
      const vx = tracks[2].x[t1] - tracks[2].x[t0];
      const vy = tracks[2].y[t1] - tracks[2].y[t0];
      const along = vx * f.tx + vy * f.ty;
      const across = vx * f.nx + vy * f.ny;
      const crossAngleDeg = (Math.atan2(Math.abs(across), Math.abs(along)) * 180) / Math.PI;
      expect(across).toBeGreaterThan(0); // right / East across the river
      expect(crossAngleDeg).toBeGreaterThanOrEqual(52);
      expect(crossAngleDeg).toBeLessThanOrEqual(68);

      // Verify Lea stays on the left (-West) terrain side of the river mid-course.
      const tMid = Math.round(tracks[0].finishSec * 0.45);
      const fMid = sampleCourseFrame(c, tracks[0].courseDistM[tMid]);
      const leaAcross =
        (tracks[0].x[tMid] - fMid.x) * fMid.nx +
        (tracks[0].y[tMid] - fMid.y) * fMid.ny;
      expect(leaAcross).toBeLessThan(-500);

      // Direct line is clearly ahead early; East-of-river line overtakes to finish faster.
      const tEarly = Math.round(tracks[0].finishSec * 0.35);
      expect(tracks[0].ssDistM[tEarly]).toBeGreaterThan(tracks[2].ssDistM[tEarly] + 1500);
      expect(sol.elapsedSec).toBeLessThan(lea.elapsedSec - 60);

      // Classic LP rewards fast-early left line; RLP strips follower Finn & protects solo Sol.
      expect(lea.classicPoints).toBeGreaterThan(sol.classicPoints);
      expect(sol.leadingRatio).toBeGreaterThan(0.9);
      expect(finn.leadingRatio).toBeLessThan(0.2);
      expect(sol.realPoints).toBeGreaterThan(finn.realPoints + 40);
    }
  });
});

describe('Imported multi-turnpoint XCTrack task simulation', () => {
  it('simulates and scores St. André-les-Alpes with extra pilots without NaNs', () => {
    const course = buildCourseModel(ST_ANDRE_TASK);
    const tracks = generateScenarioTracks(course, 'one-leader', [
      {
        id: 'ex-1',
        name: 'Ava',
        color: '#f472b6',
        refPilotIdx: 0,
        alongM: -400,
        acrossM: 0,
        heightM: 20,
      },
    ]);
    const res = computeScoring(course, tracks, DEFAULT_RLP_SETTINGS);
    expect(res.pilots).toHaveLength(12);
    for (const p of res.pilots) {
      expect(Number.isFinite(p.lc)).toBe(true);
      expect(Number.isFinite(p.classicPoints)).toBe(true);
      expect(Number.isFinite(p.realPoints)).toBe(true);
      expect(Number.isFinite(p.leadingRatio)).toBe(true);
    }
    const lea = res.pilots[0];
    const ava = res.pilots[11];
    expect(lea.leadingRatio).toBeGreaterThan(0.85);
    expect(ava.leadingRatio).toBeLessThan(0.25);
  });
});
