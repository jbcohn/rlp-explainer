import jsQR from 'jsqr';
import type { ParsedXcTask, XcTurnpoint, XcTurnpointType } from '../types';

/** Decode one signed integer from Google's Polyline encoding starting at offset. */
function decodePolylineNextNumber(
  str: string,
  offset: number,
): { value: number; nextOffset: number } {
  let result = 0;
  let shift = 0;
  let b = 0;
  let idx = offset;
  do {
    if (idx >= str.length) {
      throw new Error('Truncated polyline coordinate in XCTrack v2 task.');
    }
    b = str.charCodeAt(idx++) - 63;
    result |= (b & 0x1f) << shift;
    shift += 5;
  } while (b >= 0x20);
  const value = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
  return { value, nextOffset: idx };
}

/** Encode one signed integer using Google's Polyline encoding (used for QR tests/exports). */
export function encodePolylineNumber(num: number): string {
  let v = num < 0 ? ~(num << 1) : num << 1;
  let str = '';
  while (v >= 0x20) {
    str += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  str += String.fromCharCode(v + 63);
  return str;
}

/** Encode (lon, lat, altM, radiusM) into an XCTrack v2 polyline `z` string. */
export function encodeTurnpointCoords(
  lon: number,
  lat: number,
  altM: number,
  radiusM: number,
): string {
  return (
    encodePolylineNumber(Math.round(lon * 1e5)) +
    encodePolylineNumber(Math.round(lat * 1e5)) +
    encodePolylineNumber(Math.round(altM)) +
    encodePolylineNumber(Math.round(radiusM))
  );
}

/** Decode an XCTrack v2 polyline `z` string into { lon, lat, alt, radius }. */
export function decodeTurnpointCoords(z: string): {
  lon: number;
  lat: number;
  alt: number;
  radius: number;
} {
  if (!z || typeof z !== 'string') {
    throw new Error('Missing polyline coordinate string (z) in XCTrack v2 turnpoint.');
  }
  const r1 = decodePolylineNextNumber(z, 0);
  const r2 = decodePolylineNextNumber(z, r1.nextOffset);
  const r3 = decodePolylineNextNumber(z, r2.nextOffset);
  const r4 = decodePolylineNextNumber(z, r3.nextOffset);
  return {
    lon: r1.value / 1e5,
    lat: r2.value / 1e5,
    alt: r3.value,
    radius: r4.value,
  };
}

function validateTurnpoint(tp: XcTurnpoint, idx: number): void {
  if (!Number.isFinite(tp.lat) || tp.lat < -90 || tp.lat > 90) {
    throw new Error(`Turnpoint #${idx + 1} (${tp.name}) has invalid latitude: ${tp.lat}`);
  }
  if (!Number.isFinite(tp.lon) || tp.lon < -180 || tp.lon > 180) {
    throw new Error(`Turnpoint #${idx + 1} (${tp.name}) has invalid longitude: ${tp.lon}`);
  }
  if (!Number.isFinite(tp.radiusM) || tp.radiusM < 0 || tp.radiusM > 200000) {
    throw new Error(`Turnpoint #${idx + 1} (${tp.name}) has invalid radius: ${tp.radiusM} m`);
  }
  if (!Number.isFinite(tp.altM)) {
    tp.altM = 0;
  }
}

function normalizeTurnpointRoles(turnpoints: XcTurnpoint[]): XcTurnpoint[] {
  if (turnpoints.length < 2) {
    throw new Error('XCTrack task must contain at least 2 turnpoints.');
  }

  let sssIdx = turnpoints.findIndex((tp) => tp.type === 'sss');
  let essIdx = turnpoints.findIndex((tp) => tp.type === 'ess');

  if (sssIdx === -1) {
    sssIdx = turnpoints[0].type === 'takeoff' && turnpoints.length >= 2 ? 1 : 0;
    turnpoints[sssIdx].type = 'sss';
  }
  if (essIdx === -1) {
    essIdx = turnpoints.length - 1;
    turnpoints[essIdx].type = 'ess';
  }
  if (sssIdx >= essIdx) {
    throw new Error('Invalid task: SSS must appear before ESS in turnpoint order.');
  }

  const lastIdx = turnpoints.length - 1;
  turnpoints[lastIdx].isGoal = true;
  if (lastIdx > essIdx) {
    turnpoints[lastIdx].type = 'goal';
  }

  return turnpoints;
}

/**
 * Parse an XCTrack task from either:
 * - Format 1 JSON (.xctsk file contents)
 * - Format 2 compact QR string (with or without `XCTSK:` / `XCTSKZ:` prefix)
 */
export function parseXcTrackTask(
  raw: string,
  fallbackName = 'Imported XCTrack Task',
  source: ParsedXcTask['source'] = 'paste',
): ParsedXcTask {
  let cleaned = (raw ?? '').trim();
  if (!cleaned) {
    throw new Error('Task input is empty. Paste XCTrack JSON, an XCTSK: QR string, or drop a .xctsk file.');
  }

  if (cleaned.startsWith('XCTSK:')) {
    cleaned = cleaned.slice(6).trim();
  } else if (cleaned.startsWith('XCTSKZ:')) {
    cleaned = cleaned.slice(7).trim();
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(cleaned) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `Could not parse XCTrack JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!data || typeof data !== 'object') {
    throw new Error('XCTrack payload must be a JSON object.');
  }

  const taskType = String(data.taskType ?? 'CLASSIC').toUpperCase();
  if (taskType !== 'CLASSIC') {
    throw new Error(`Unsupported task type "${taskType}". Only CLASSIC racing tasks are supported.`);
  }

  // Format 2 compact QR format
  if (data.version === 2 && Array.isArray(data.t)) {
    const sObj = (data.s as Record<string, unknown> | undefined) ?? {};
    const gObj = (data.g as Record<string, unknown> | undefined) ?? {};
    const sssDirection: 'enter' | 'exit' = sObj.d === 1 ? 'enter' : 'exit';
    const sssType: 'RACE' | 'ELAPSED-TIME' = sObj.t === 2 ? 'ELAPSED-TIME' : 'RACE';
    const goalType: 'cylinder' | 'line' = gObj.t === 1 ? 'line' : 'cylinder';
    const startTimeGates = Array.isArray(sObj.g)
      ? sObj.g.filter((x): x is string => typeof x === 'string')
      : [];
    const goalDeadline = typeof gObj.d === 'string' ? gObj.d : undefined;

    const rawTps = data.t as Array<Record<string, unknown>>;
    const turnpoints: XcTurnpoint[] = rawTps.map((item, idx) => {
      const coords = decodeTurnpointCoords(String(item.z ?? ''));
      const name = String(item.n ?? `TP${idx + 1}`).trim() || `TP${idx + 1}`;
      const desc = typeof item.d === 'string' ? item.d : '';
      let type: XcTurnpointType = 'turnpoint';
      if (item.t === 2) type = 'sss';
      else if (item.t === 3) type = 'ess';
      else if (idx === 0) type = 'takeoff';

      const tp: XcTurnpoint = {
        id: `tp-${idx}-${name}`,
        name,
        description: desc,
        lat: coords.lat,
        lon: coords.lon,
        altM: coords.alt,
        radiusM: coords.radius,
        type,
        direction: type === 'sss' ? sssDirection : undefined,
        goalType: idx === rawTps.length - 1 ? goalType : undefined,
      };
      validateTurnpoint(tp, idx);
      return tp;
    });

    normalizeTurnpointRoles(turnpoints);
    const hasGoal = turnpoints[turnpoints.length - 1];
    if (hasGoal) {
      hasGoal.goalType = goalType;
    }

    return {
      id: `xctsk-v2-${Date.now().toString(36)}`,
      name: fallbackName,
      source,
      format: 'v2',
      earthModel: 'WGS84',
      turnpoints,
      sssDirection,
      sssType,
      startTimeGates,
      goalType,
      goalDeadline,
      rawJson: JSON.stringify(data, null, 2),
    };
  }

  // Format 1 standard JSON format (.xctsk)
  if (Array.isArray(data.turnpoints)) {
    const sObj = (data.sss as Record<string, unknown> | undefined) ?? {};
    const gObj = (data.goal as Record<string, unknown> | undefined) ?? {};
    const sssDirection: 'enter' | 'exit' =
      String(sObj.direction ?? 'EXIT').toUpperCase() === 'ENTER' ? 'enter' : 'exit';
    const sssType: 'RACE' | 'ELAPSED-TIME' =
      String(sObj.type ?? 'RACE').toUpperCase() === 'ELAPSED-TIME'
        ? 'ELAPSED-TIME'
        : 'RACE';
    const goalType: 'cylinder' | 'line' =
      String(gObj.type ?? 'CYLINDER').toUpperCase() === 'LINE' ? 'line' : 'cylinder';
    const earthModel: 'WGS84' | 'FAI_SPHERE' =
      String(data.earthModel ?? 'WGS84').toUpperCase() === 'FAI_SPHERE'
        ? 'FAI_SPHERE'
        : 'WGS84';
    const startTimeGates = Array.isArray(sObj.timeGates)
      ? sObj.timeGates.filter((x): x is string => typeof x === 'string')
      : [];
    const goalDeadline = typeof gObj.deadline === 'string' ? gObj.deadline : undefined;

    const rawTps = data.turnpoints as Array<Record<string, unknown>>;
    const turnpoints: XcTurnpoint[] = rawTps.map((tpRaw, idx) => {
      const wp = (tpRaw.waypoint as Record<string, unknown> | undefined) ?? {};
      const name = String(wp.name ?? `TP${idx + 1}`).trim() || `TP${idx + 1}`;
      const description = String(wp.description ?? '');
      const lat = Number(wp.lat);
      const lon = Number(wp.lon ?? wp.lng);
      const altM = Number(wp.altSmoothed ?? wp.alt ?? 0);
      const radiusM = Number(tpRaw.radius ?? 400);

      const rawType = String(tpRaw.type ?? '').toUpperCase();
      let type: XcTurnpointType = 'turnpoint';
      if (rawType === 'TAKEOFF') type = 'takeoff';
      else if (rawType === 'SSS' || rawType === 'START') type = 'sss';
      else if (rawType === 'ESS') type = 'ess';
      else if (rawType === 'GOAL') type = 'goal';
      else if (idx === 0 && rawTps.length >= 3) type = 'takeoff';

      const tp: XcTurnpoint = {
        id: `tp-${idx}-${name}`,
        name,
        description,
        lat,
        lon,
        altM: Number.isFinite(altM) ? altM : 0,
        radiusM,
        type,
        direction: type === 'sss' ? sssDirection : undefined,
        goalType: idx === rawTps.length - 1 ? goalType : undefined,
      };
      validateTurnpoint(tp, idx);
      return tp;
    });

    normalizeTurnpointRoles(turnpoints);
    const lastTp = turnpoints[turnpoints.length - 1];
    if (lastTp) lastTp.goalType = goalType;

    return {
      id: `xctsk-v1-${Date.now().toString(36)}`,
      name: fallbackName,
      source,
      format: 'v1',
      earthModel,
      turnpoints,
      sssDirection,
      sssType,
      startTimeGates,
      goalType,
      goalDeadline,
      rawJson: JSON.stringify(data, null, 2),
    };
  }

  throw new Error(
    'Unrecognized XCTrack task format. Expected a JSON object with "turnpoints" (v1) or "version": 2 with "t" (v2 QR).',
  );
}

/** Decode an uploaded QR code image file into its raw string payload using jsQR. */
export async function decodeQrImageFile(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image file.'));
      el.src = url;
    });

    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });

    if (!decoded || !decoded.data) {
      throw new Error('No QR code found in that image. Try a sharper, cropped screenshot of the XCTrack QR code.');
    }
    return decoded.data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Fetch a task from XContest Tools by its 4-character task code. */
export async function fetchXContestTask(code: string): Promise<ParsedXcTask> {
  const trimmed = code.trim().toLowerCase();
  if (!/^[a-z0-9]{3,12}$/.test(trimmed)) {
    throw new Error('Enter a valid XContest task code (for example, "ab12").');
  }

  let res: Response;
  try {
    res = await fetch(`https://tools.xcontest.org/api/xctsk/load/${encodeURIComponent(trimmed)}`);
  } catch {
    throw new Error(
      `Could not reach tools.xcontest.org for code "${trimmed}". Check your connection or paste the .xctsk JSON directly.`,
    );
  }

  if (!res.ok) {
    throw new Error(
      `XContest could not load task "${trimmed}" (HTTP ${res.status}). Check the code or import a .xctsk file instead.`,
    );
  }

  const text = await res.text();
  return parseXcTrackTask(text, `XContest ${trimmed.toUpperCase()}`, 'xcontest');
}
