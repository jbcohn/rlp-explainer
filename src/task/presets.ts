import type { ParsedXcTask } from '../types';
import { vincentyDestination } from './geo';

const DEFAULT_ESS = vincentyDestination(
  { lat: 46.0, lon: 7.0 },
  50000,
  Math.PI / 2,
);

/**
 * Straight 50.0 km Alpine Valley speed section matching the baseline task of skytrackpro.app/rlp/.
 */
export const DEFAULT_50KM_TASK: ParsedXcTask = {
  id: 'default-50km',
  name: '50 km Alpine Valley',
  source: 'preset',
  format: 'synthetic',
  earthModel: 'WGS84',
  sssDirection: 'exit',
  sssType: 'RACE',
  startTimeGates: ['12:00:00Z'],
  goalType: 'cylinder',
  turnpoints: [
    {
      id: 'def-sss',
      name: 'SSS',
      description: 'Start of Speed Section (50 km straight valley course)',
      lat: 46.0,
      lon: 7.0,
      altM: 1850,
      radiusM: 400,
      type: 'sss',
      direction: 'exit',
    },
    {
      id: 'def-ess',
      name: 'ESS',
      description: 'End of Speed Section & Goal',
      lat: DEFAULT_ESS.lat,
      lon: DEFAULT_ESS.lon,
      altM: 780,
      radiusM: 400,
      type: 'ess',
      isGoal: true,
      goalType: 'cylinder',
    },
  ],
};

/**
 * St. André-les-Alpes, Haute-Provence — classic multi-turnpoint competition task (~62 km).
 */
export const ST_ANDRE_TASK: ParsedXcTask = {
  id: 'st-andre',
  name: 'St. André-les-Alpes',
  source: 'preset',
  format: 'v1',
  earthModel: 'WGS84',
  sssDirection: 'exit',
  sssType: 'RACE',
  startTimeGates: ['13:00:00Z'],
  goalType: 'cylinder',
  turnpoints: [
    {
      id: 'sa-to',
      name: 'CHALVT',
      description: 'Mont Chalvet Takeoff',
      lat: 43.9808,
      lon: 6.5335,
      altM: 1580,
      radiusM: 400,
      type: 'takeoff',
    },
    {
      id: 'sa-sss',
      name: 'CHALVT',
      description: 'Start Cylinder (Exit)',
      lat: 43.9808,
      lon: 6.5335,
      altM: 1580,
      radiusM: 2500,
      type: 'sss',
      direction: 'exit',
    },
    {
      id: 'sa-tp1',
      name: 'CHEVAL',
      description: 'Cheval Blanc Ridge',
      lat: 44.1195,
      lon: 6.4252,
      altM: 2290,
      radiusM: 1200,
      type: 'turnpoint',
    },
    {
      id: 'sa-tp2',
      name: 'THORAM',
      description: 'Thorame-Basse',
      lat: 44.0884,
      lon: 6.5975,
      altM: 1220,
      radiusM: 1000,
      type: 'turnpoint',
    },
    {
      id: 'sa-tp3',
      name: 'COUPE',
      description: 'Pic de Couard / La Mure',
      lat: 44.0285,
      lon: 6.3220,
      altM: 1620,
      radiusM: 1500,
      type: 'turnpoint',
    },
    {
      id: 'sa-ess',
      name: 'GOALSA',
      description: 'St. André Landing Valley',
      lat: 43.9628,
      lon: 6.5122,
      altM: 895,
      radiusM: 400,
      type: 'ess',
      isGoal: true,
      goalType: 'cylinder',
    },
  ],
};

/**
 * Chelan Butte, Washington — high-desert Columbia plateau dogleg (~55 km).
 */
export const CHELAN_TASK: ParsedXcTask = {
  id: 'chelan',
  name: 'Chelan Butte',
  source: 'preset',
  format: 'v1',
  earthModel: 'WGS84',
  sssDirection: 'exit',
  sssType: 'RACE',
  startTimeGates: ['19:30:00Z'],
  goalType: 'cylinder',
  turnpoints: [
    {
      id: 'ch-to',
      name: 'BUTTE',
      description: 'Chelan Butte Launch',
      lat: 47.8072,
      lon: -120.0338,
      altM: 1170,
      radiusM: 400,
      type: 'takeoff',
    },
    {
      id: 'ch-sss',
      name: 'BUTTE',
      description: 'Start Cylinder (Exit)',
      lat: 47.8072,
      lon: -120.0338,
      altM: 1170,
      radiusM: 2000,
      type: 'sss',
      direction: 'exit',
    },
    {
      id: 'ch-tp1',
      name: 'MANSFD',
      description: 'Mansfield Plateau',
      lat: 47.8124,
      lon: -119.6352,
      altM: 720,
      radiusM: 1500,
      type: 'turnpoint',
    },
    {
      id: 'ch-tp2',
      name: 'WTHRW',
      description: 'Withrow Silos',
      lat: 47.7058,
      lon: -119.8054,
      altM: 775,
      radiusM: 1000,
      type: 'turnpoint',
    },
    {
      id: 'ch-ess',
      name: 'WTVIL',
      description: 'Waterville Goal',
      lat: 47.6485,
      lon: -120.0715,
      altM: 798,
      radiusM: 500,
      type: 'ess',
      isGoal: true,
      goalType: 'cylinder',
    },
  ],
};

/**
 * Piedrahita, Ávila, Spain — Sierra de Gredos valley & pass (~66 km).
 */
export const PIEDRAHITA_TASK: ParsedXcTask = {
  id: 'piedrahita',
  name: 'Piedrahita',
  source: 'preset',
  format: 'v1',
  earthModel: 'WGS84',
  sssDirection: 'exit',
  sssType: 'RACE',
  startTimeGates: ['12:30:00Z'],
  goalType: 'line',
  turnpoints: [
    {
      id: 'pi-to',
      name: 'PENANG',
      description: 'Peña Negra Launch',
      lat: 40.4222,
      lon: -5.2917,
      altM: 1910,
      radiusM: 400,
      type: 'takeoff',
    },
    {
      id: 'pi-sss',
      name: 'PENANG',
      description: 'Start Cylinder (Exit)',
      lat: 40.4222,
      lon: -5.2917,
      altM: 1910,
      radiusM: 3000,
      type: 'sss',
      direction: 'exit',
    },
    {
      id: 'pi-tp1',
      name: 'VILLAT',
      description: 'Villatoro Pass',
      lat: 40.5561,
      lon: -5.1181,
      altM: 1380,
      radiusM: 1500,
      type: 'turnpoint',
    },
    {
      id: 'pi-tp2',
      name: 'SOLOSA',
      description: 'Solosancho Ridge',
      lat: 40.5542,
      lon: -4.9061,
      altM: 1120,
      radiusM: 1000,
      type: 'turnpoint',
    },
    {
      id: 'pi-ess',
      name: 'AVILA',
      description: 'Ávila Goal Line',
      lat: 40.6567,
      lon: -4.7003,
      altM: 1090,
      radiusM: 400,
      type: 'ess',
      isGoal: true,
      goalType: 'line',
    },
  ],
};

/**
 * Chelan Butte → Okanogan, Washington — iconic ~68 km split-route race where the
 * direct line west of the Columbia River is faster early, while crossing East of
 * the river is slow to establish but fast later on the Waterville/Brewster plateau.
 */
export const CHELAN_OKANOGAN_TASK: ParsedXcTask = {
  id: 'chelan-okanogan',
  name: 'Chelan → Okanogan',
  source: 'preset',
  format: 'v1',
  earthModel: 'WGS84',
  sssDirection: 'exit',
  sssType: 'RACE',
  startTimeGates: ['19:30:00Z'],
  goalType: 'cylinder',
  turnpoints: [
    {
      id: 'co-to',
      name: 'CHELAN',
      description: 'Chelan Butte Launch',
      lat: 47.8072,
      lon: -120.0338,
      altM: 1170,
      radiusM: 400,
      type: 'takeoff',
    },
    {
      id: 'co-sss',
      name: 'CHELAN',
      description: 'Start Cylinder (Exit)',
      lat: 47.8072,
      lon: -120.0338,
      altM: 1170,
      radiusM: 2500,
      type: 'sss',
      direction: 'exit',
    },
    {
      id: 'co-ess',
      name: 'OKANOG',
      description: 'Okanogan Valley Goal',
      lat: 48.3665,
      lon: -119.5835,
      altM: 265,
      radiusM: 400,
      type: 'ess',
      isGoal: true,
      goalType: 'cylinder',
    },
  ],
};

/** Real WGS-84 channel centerline of the Columbia River (Chelan Falls → Beebe Bridge → Pateros → Brewster → Bridgeport). */
export const COLUMBIA_RIVER_COORDS: ReadonlyArray<{ lat: number; lon: number }> = [
  { lat: 47.745, lon: -119.992 },
  { lat: 47.798, lon: -119.978 },
  { lat: 47.839, lon: -119.942 },
  { lat: 47.878, lon: -119.904 },
  { lat: 47.926, lon: -119.898 },
  { lat: 47.972, lon: -119.888 },
  { lat: 48.018, lon: -119.892 },
  { lat: 48.055, lon: -119.882 },
  { lat: 48.084, lon: -119.835 },
  { lat: 48.096, lon: -119.776 },
  { lat: 48.092, lon: -119.718 },
  { lat: 48.074, lon: -119.665 },
  { lat: 48.048, lon: -119.615 },
  { lat: 48.020, lon: -119.568 },
];

export const PRESET_TASKS: readonly ParsedXcTask[] = [
  DEFAULT_50KM_TASK,
  CHELAN_OKANOGAN_TASK,
  ST_ANDRE_TASK,
  CHELAN_TASK,
  PIEDRAHITA_TASK,
];

/** Sample Format 1 .xctsk JSON for easy copy/paste testing in the UI. */
export function taskToXcTrackV1Json(task: ParsedXcTask): string {
  return JSON.stringify(
    {
      taskType: 'CLASSIC',
      version: 1,
      earthModel: task.earthModel,
      turnpoints: task.turnpoints.map((tp) => {
        const obj: Record<string, unknown> = {
          radius: Math.round(tp.radiusM),
          waypoint: {
            name: tp.name,
            lat: Number(tp.lat.toFixed(6)),
            lon: Number(tp.lon.toFixed(6)),
            altSmoothed: Math.round(tp.altM),
            description: tp.description,
          },
        };
        if (tp.type === 'takeoff') obj.type = 'TAKEOFF';
        else if (tp.type === 'sss') obj.type = 'SSS';
        else if (tp.type === 'ess') obj.type = 'ESS';
        return obj;
      }),
      sss: {
        type: task.sssType,
        direction: task.sssDirection.toUpperCase(),
        timeGates: task.startTimeGates.length > 0 ? task.startTimeGates : ['12:00:00Z'],
      },
      goal: {
        type: task.goalType.toUpperCase(),
        ...(task.goalDeadline ? { deadline: task.goalDeadline } : {}),
      },
    },
    null,
    2,
  );
}
