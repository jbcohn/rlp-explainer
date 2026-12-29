export type XcTurnpointType = 'takeoff' | 'sss' | 'turnpoint' | 'ess' | 'goal';

export interface XcTurnpoint {
  id: string;
  name: string;
  description: string;
  lat: number;
  lon: number;
  altM: number;
  radiusM: number;
  type: XcTurnpointType;
  /** Explicit flag when the ESS turnpoint is also the Goal turnpoint. */
  isGoal?: boolean;
  /** For SSS turnpoints. */
  direction?: 'enter' | 'exit';
  /** For GOAL turnpoints. */
  goalType?: 'cylinder' | 'line';
}

export interface ParsedXcTask {
  id: string;
  name: string;
  source: 'preset' | 'file' | 'paste' | 'qr' | 'xcontest';
  format: 'v1' | 'v2' | 'synthetic';
  earthModel: 'WGS84' | 'FAI_SPHERE';
  turnpoints: XcTurnpoint[];
  sssDirection: 'enter' | 'exit';
  sssType: 'RACE' | 'ELAPSED-TIME';
  startTimeGates: string[];
  goalType: 'cylinder' | 'line';
  goalDeadline?: string;
  rawJson?: string;
}

export interface CoursePoint {
  /** East coordinate in local ENU meters. */
  x: number;
  /** North coordinate in local ENU meters. */
  y: number;
}

export interface CourseTurnpoint extends XcTurnpoint {
  x: number;
  y: number;
  touchX: number;
  touchY: number;
  touchLat: number;
  touchLon: number;
  /** Cumulative distance along the speed section at this touchpoint, or undefined if outside SS. */
  ssDistM?: number;
}

export interface CourseLeg {
  fromIdx: number;
  toIdx: number;
  distM: number;
  inSpeedSection: boolean;
}

export interface ThermalSite {
  id: number;
  /** Distance along the speed section (meters from SSS touchpoint). */
  ssDistM: number;
  /** Center X in local ENU meters. */
  x: number;
  /** Center Y in local ENU meters. */
  y: number;
  /** Lateral offset from course line (meters, right positive). */
  acrossM: number;
  /** Ground elevation under thermal (meters). */
  groundM: number;
  /** Typical climb top altitude (meters). */
  topAltM: number;
  /** Cloud base altitude (meters). */
  cloudBaseM: number;
  /** Visual radius (meters). */
  radiusM: number;
  /** Climb strength descriptor (m/s). */
  strengthMs: number;
  /** Whether this thermal belongs to an alternate line (e.g. two-lines). */
  isAltLine?: boolean;
}

export interface CourseBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  spanX: number;
  spanY: number;
  marginM: number;
}

export interface CourseModel {
  task: ParsedXcTask;
  originLat: number;
  originLon: number;
  turnpoints: CourseTurnpoint[];
  legs: CourseLeg[];
  totalDistanceM: number;
  speedSectionM: number;
  sssIdx: number;
  essIdx: number;
  goalIdx: number;
  /** Polyline vertices along the speed section from SSS touchpoint to ESS touchpoint. */
  ssPoints: CoursePoint[];
  /** Cumulative distance in meters for each ssPoints vertex. */
  ssCumDistM: number[];
  /** Total optimized leg turnpoint indices corresponding to ssPoints. */
  ssTpIndices: number[];
  thermals: ThermalSite[];
  bounds: CourseBounds;
  valleyFloorM: number;
  peakAltM: number;
  cloudBaseM: number;
  /** True for the synthetic baseline 50 km straight task. */
  isSyntheticDefault: boolean;
  /** Deterministic terrain elevation sampler (optional override attached by terrain builder). */
  sampleTerrainM: (xM: number, yM: number) => number;
}

export type ScenarioId =
  | 'one-leader'
  | 'rotating'
  | 'pass-at-end'
  | 'two-lines'
  | 'side-by-side'
  | 'split-route';

export interface ExtraPilotSpec {
  id: string;
  name: string;
  color: string;
  refPilotIdx: number; // 0=Lea, 1=Finn, 2=Sol
  alongM: number; // + ahead, - behind
  acrossM: number; // + right, - left
  heightM: number; // + above, - below
}

export interface RlpSettings {
  blackR: number; // m
  blackA: number; // degrees
  greyR: number; // m
  greyA: number; // degrees
  minK: number; // 0..1
  rule: 'min' | 'sum';
}

export const DEFAULT_RLP_SETTINGS: RlpSettings = {
  blackR: 750,
  blackA: 30,
  greyR: 3000,
  greyA: 60,
  minK: 0.5,
  rule: 'min',
};

export const AVAILABLE_LEADING_POINTS = 171.1;

export interface PilotTrack {
  id: string;
  name: string;
  color: string;
  isNamed: boolean;
  isExtra: boolean;
  isLandedOut: boolean;
  landedAtM?: number;
  /** Number of 1-second samples (same across all pilots in a scenario). */
  length: number;
  /** East position in meters at each second t = 0..length-1. */
  x: Float32Array;
  /** North position in meters at each second. */
  y: Float32Array;
  /** Altitude MSL in meters at each second. */
  z: Float32Array;
  /** Best speed-section progress in meters at each second (-1 if before SSS). */
  ssDistM: Float32Array;
  /** Instantaneous speed-section distance along course (meters). */
  courseDistM: Float32Array;
  /** 1 if on speed section and airborne, 0 otherwise. */
  onSpeedSection: Uint8Array;
  /** 1 if currently circling in a thermal, 0 if gliding or grounded. */
  isThermalling: Uint8Array;
  /** Seconds elapsed when crossing SSS (0 for standard race start). */
  startSec: number;
  /** Seconds elapsed when crossing ESS (or -1 if landed out). */
  finishSec: number;
  /** Total elapsed time on speed section (finishSec - startSec), or -1 if DNF. */
  elapsedSec: number;
  /** Max progress along speed section (meters). */
  maxDistM: number;
}

export type ConeZoneState = 'clear' | 'grey' | 'black' | 'thermalling' | 'inactive';

export interface ConeSampleAtTime {
  k: number;
  zone: ConeZoneState;
  /** Index of the dominant offending pilot, or -1 if none. */
  blockerIdx: number;
  /** Distance to dominant offending pilot (m). */
  blockerDistM: number;
  /** Angle to dominant offending pilot off 20s movement vector (deg). */
  blockerAngleDeg: number;
  /** Count of pilots inside the grey zone (including black). */
  inConeCount: number;
}

export interface PilotScoreSeries {
  /** Per-second leading factor k (0..1). */
  kPerSec: Float32Array;
  /** Per-second zone code: 0=inactive, 1=thermalling, 2=clear, 3=grey, 4=black. */
  zoneCode: Uint8Array;
  /** Per-second dominant blocker pilot index (-1 if none). */
  blockerIdx: Int16Array;
  /** Per-second blocker distance (m). */
  blockerDistM: Float32Array;
  /** Per-second blocker angle (deg). */
  blockerAngleDeg: Float32Array;
  /** Per-second count of pilots in grey zone. */
  inConeCount: Uint8Array;
  /** Per-second 20s movement vector X (m). */
  velX: Float32Array;
  /** Per-second 20s movement vector Y (m). */
  velY: Float32Array;
  /** Per-second 20s movement vector Z (m). */
  velZ: Float32Array;
  /** Cumulative gliding seconds on speed section up to second t. */
  cumGlideSec: Float32Array;
  /** Cumulative weighted leading seconds (sum of k) up to second t. */
  cumLeadSec: Float32Array;
}

export interface PilotScoreResult {
  pilotIdx: number;
  id: string;
  name: string;
  color: string;
  isNamed: boolean;
  isExtra: boolean;
  isLandedOut: boolean;
  elapsedSec: number;
  maxDistM: number;
  /** PWCA leading coefficient (smaller = better). */
  lc: number;
  /** Classic leading points (0..171.1). */
  classicPoints: number;
  /** Total gliding seconds on speed section. */
  glideSec: number;
  /** Weighted leading seconds on speed section. */
  leadSec: number;
  /** Leading time ratio (0..1). */
  leadingRatio: number;
  /** Normalized leading ratio e (0..1). */
  normalizedE: number;
  /** Multiplier K (minK..1). */
  multiplierK: number;
  /** Raw combined M before linear stretch. */
  rawM: number;
  /** Real leading points (0..171.1). */
  realPoints: number;
  /** Delta (real - classic). */
  delta: number;
  series: PilotScoreSeries;
}

export interface ScoringResult {
  availablePoints: number;
  settings: RlpSettings;
  durationSec: number;
  minLc: number;
  maxClassic: number;
  minRatio: number;
  maxRatio: number;
  minM: number;
  maxM: number;
  pilots: PilotScoreResult[];
  /** Indices sorted by realPoints descending. */
  rankedIndices: number[];
}

export type ThemeMode = 'alpine' | 'dark';
export type CameraMode = 'overview' | 'follow' | 'chase' | 'top';
