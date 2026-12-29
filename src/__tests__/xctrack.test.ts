import { describe, expect, it } from 'vitest';
import { optimizeTaskRoute } from '../task/optimizer';
import { ST_ANDRE_TASK, taskToXcTrackV1Json } from '../task/presets';
import {
  decodeTurnpointCoords,
  encodeTurnpointCoords,
  parseXcTrackTask,
} from '../task/xctrack';
import { vincentyDistance } from '../task/geo';

describe('XCTrack parser', () => {
  it('parses Format 1 .xctsk JSON with TAKEOFF, SSS, intermediate TP, ESS, and GOAL', () => {
    const json = JSON.stringify({
      taskType: 'CLASSIC',
      version: 1,
      earthModel: 'WGS84',
      turnpoints: [
        {
          type: 'TAKEOFF',
          radius: 400,
          waypoint: { name: 'TO1', lat: 46.0, lon: 7.0, altSmoothed: 1900, description: 'Launch' },
        },
        {
          type: 'SSS',
          radius: 2000,
          waypoint: { name: 'SSS1', lat: 46.01, lon: 7.01, altSmoothed: 1800 },
        },
        {
          radius: 1500,
          waypoint: { name: 'TP1', lat: 46.12, lon: 7.12, altSmoothed: 1600 },
        },
        {
          type: 'ESS',
          radius: 1000,
          waypoint: { name: 'ESS1', lat: 46.05, lon: 7.35, altSmoothed: 1100 },
        },
        {
          radius: 400,
          waypoint: { name: 'GOAL1', lat: 46.04, lon: 7.38, altSmoothed: 950 },
        },
      ],
      sss: { type: 'RACE', direction: 'EXIT', timeGates: ['12:00:00Z'] },
      goal: { type: 'LINE', deadline: '17:00:00Z' },
    });

    const parsed = parseXcTrackTask(json, 'Test v1');
    expect(parsed.format).toBe('v1');
    expect(parsed.turnpoints).toHaveLength(5);
    expect(parsed.sssDirection).toBe('exit');
    expect(parsed.goalType).toBe('line');
    expect(parsed.turnpoints[0].type).toBe('takeoff');
    expect(parsed.turnpoints[1].type).toBe('sss');
    expect(parsed.turnpoints[2].type).toBe('turnpoint');
    expect(parsed.turnpoints[3].type).toBe('ess');
    expect(parsed.turnpoints[4].type).toBe('goal');
    expect(parsed.turnpoints[4].isGoal).toBe(true);
  });

  it('round-trips Format 2 XCTSK: Google Polyline coordinates accurately', () => {
    const z1 = encodeTurnpointCoords(6.5335, 43.9808, 1580, 2500);
    const decoded = decodeTurnpointCoords(z1);
    expect(decoded.lon).toBeCloseTo(6.5335, 4);
    expect(decoded.lat).toBeCloseTo(43.9808, 4);
    expect(decoded.alt).toBe(1580);
    expect(decoded.radius).toBe(2500);

    const v2Str =
      'XCTSK:' +
      JSON.stringify({
        taskType: 'CLASSIC',
        version: 2,
        t: [
          { n: 'CHALVT', d: 'Start', z: encodeTurnpointCoords(6.5335, 43.9808, 1580, 2500), t: 2 },
          { n: 'CHEVAL', z: encodeTurnpointCoords(6.4252, 44.1195, 2290, 1200) },
          { n: 'GOALSA', z: encodeTurnpointCoords(6.5122, 43.9628, 895, 400), t: 3 },
        ],
        s: { g: ['13:00:00Z'], d: 2, t: 1 },
        g: { t: 2 },
      });

    const parsed = parseXcTrackTask(v2Str, 'QR Test', 'qr');
    expect(parsed.format).toBe('v2');
    expect(parsed.turnpoints).toHaveLength(3);
    expect(parsed.turnpoints[0].type).toBe('sss');
    expect(parsed.turnpoints[2].type).toBe('ess');
    expect(parsed.turnpoints[2].isGoal).toBe(true);
    expect(parsed.turnpoints[1].lat).toBeCloseTo(44.1195, 4);
    expect(parsed.turnpoints[1].lon).toBeCloseTo(6.4252, 4);
    expect(parsed.turnpoints[1].altM).toBe(2290);
    expect(parsed.turnpoints[1].radiusM).toBe(1200);
  });

  it('round-trips preset tasks through Format 1 serialization', () => {
    const raw = taskToXcTrackV1Json(ST_ANDRE_TASK);
    const parsed = parseXcTrackTask(raw, ST_ANDRE_TASK.name, 'file');
    expect(parsed.turnpoints.length).toBe(ST_ANDRE_TASK.turnpoints.length);
    expect(parsed.sssDirection).toBe(ST_ANDRE_TASK.sssDirection);
  });

  it('throws clear errors on invalid or malformed inputs', () => {
    expect(() => parseXcTrackTask('')).toThrow(/empty/i);
    expect(() => parseXcTrackTask('{not json')).toThrow(/parse/i);
    expect(() => parseXcTrackTask(JSON.stringify({ version: 1 }))).toThrow(/unrecognized/i);
    expect(() =>
      parseXcTrackTask(
        JSON.stringify({
          taskType: 'CLASSIC',
          version: 1,
          turnpoints: [{ radius: 400, waypoint: { name: 'ONLY1', lat: 46, lon: 7 } }],
        }),
      ),
    ).toThrow(/at least 2/i);
  });

  it('optimizes turnpoint cylinders shorter than center-to-center distance', () => {
    const opt = optimizeTaskRoute(ST_ANDRE_TASK.turnpoints);
    let centerDist = 0;
    for (let i = 0; i < ST_ANDRE_TASK.turnpoints.length - 1; i++) {
      centerDist += vincentyDistance(
        ST_ANDRE_TASK.turnpoints[i],
        ST_ANDRE_TASK.turnpoints[i + 1],
      );
    }
    expect(opt.totalDistanceM).toBeGreaterThan(20000);
    expect(opt.totalDistanceM).toBeLessThan(centerDist);
    expect(opt.speedSectionDistanceM).toBeGreaterThan(20000);
    expect(opt.speedSectionDistanceM).toBeLessThanOrEqual(opt.totalDistanceM);
  });
});
