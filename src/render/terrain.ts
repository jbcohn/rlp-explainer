import * as THREE from 'three';
import { sampleCourseFrame } from '../task/course';
import { latLonToLocalEnu } from '../task/geo';
import { COLUMBIA_RIVER_COORDS } from '../task/presets';
import type { CourseModel, ThemeMode } from '../types';

function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function ridgedFbm(x: number, y: number, seed: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1;
  let weight = 1;
  for (let i = 0; i < 4; i++) {
    let n = smoothNoise(x * freq, y * freq, seed + i * 31);
    n = 1 - Math.abs(n * 2 - 1);
    n = n * n * weight;
    weight = Math.min(1, Math.max(0.25, n * 1.4));
    sum += n * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 10000;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mixColor(out: THREE.Color, a: THREE.Color, b: THREE.Color, t: number): void {
  const u = clamp(t, 0, 1);
  out.setRGB(
    a.r + (b.r - a.r) * u,
    a.g + (b.g - a.g) * u,
    a.b + (b.b - a.b) * u,
  );
}

/** Minimum distance from point (x, y) to any polyline (meters). */
function distToPolyline(pts: ReadonlyArray<{ x: number; y: number }>, xM: number, yM: number): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 1 ? clamp(((xM - a.x) * dx + (yM - a.y) * dy) / l2, 0, 1) : 0;
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const d = Math.hypot(xM - px, yM - py);
    if (d < best) best = d;
  }
  return Number.isFinite(best) ? best : 0;
}

/** Minimum distance from point (x, y) to the speed-section polyline (meters). */
function distToCourseLine(course: CourseModel, xM: number, yM: number): number {
  return distToPolyline(course.ssPoints, xM, yM);
}

export interface TerrainRig {
  group: THREE.Group;
  sampleAltitudeM: (xM: number, yM: number) => number;
  setTheme: (theme: ThemeMode) => void;
  dispose: () => void;
}

/**
 * Create a ridged-FBM Alpine terrain mesh anchored smoothly to real waypoint altitudes,
 * with valley corridor clearance along the race route and subtle topo contour lines.
 */
export function buildTerrainRig(course: CourseModel, theme: ThemeMode): TerrainRig {
  const seed = hashString(course.task.id + course.task.name);
  const { minX, maxX, minY, maxY } = course.bounds;
  const widthM = maxX - minX;
  const depthM = maxY - minY;
  const cxM = (minX + maxX) * 0.5;
  const cyM = (minY + maxY) * 0.5;

  const baseFloorM = course.valleyFloorM;
  const reliefM = Math.max(950, Math.min(2000, course.peakAltM - baseFloorM));

  // Precompute waypoint elevation anchors for smooth IDW blending near TPs.
  const anchors = course.turnpoints.map((tp) => ({
    x: tp.x,
    y: tp.y,
    altM: tp.altM,
  }));

  const isChelanOkanogan = course.task.id === 'chelan-okanogan';
  const riverPts = isChelanOkanogan
    ? COLUMBIA_RIVER_COORDS.map((c) =>
        latLonToLocalEnu(c.lat, c.lon, course.originLat, course.originLon),
      )
    : [];

  const sampleAltitudeM = (xM: number, yM: number): number => {
    const dCourse = distToCourseLine(course, xM, yM);
    const nx = xM / 11000;
    const ny = yM / 11000;
    const ridge = ridgedFbm(nx + 4.3, ny - 2.1, seed);
    const detail = smoothNoise(xM / 3400, yM / 3400, seed + 177) * 0.14;

    let h: number;
    if (isChelanOkanogan && riverPts.length >= 2) {
      // Sculpt distinct Chelan–Okanogan geography:
      // 1) Mountain/ridge terrain directly on the West (left) side under Lea & Finn's direct line
      // 2) Deep Columbia River gorge separating West mountains from East plateau
      // 3) Elevated Waterville/Brewster bench & plateau on the East (right) side for Sol's 60° crossing
      const dRiver = distToPolyline(riverPts, xM, yM);
      const gorgeFactor = clamp((dRiver - 550) / 3400, 0, 1);
      const gorgeWall = gorgeFactor * gorgeFactor * (3 - 2 * gorgeFactor);

      // Compute signed lateral offset from direct course line (+ right/East, - left/West)
      const f0 = course.ssPoints[0];
      const f1 = course.ssPoints[course.ssPoints.length - 1];
      const cdx = f1.x - f0.x;
      const cdy = f1.y - f0.y;
      const clen = Math.max(1, Math.hypot(cdx, cdy));
      const rightX = cdy / clen;
      const rightY = -cdx / clen;
      const acrossM = (xM - f0.x) * rightX + (yM - f0.y) * rightY;

      // West side stays mountainous (ridged peaks); East side rises onto a rolling high plateau.
      const eastPlateauBlend = clamp((acrossM - 2200) / 5500, 0, 1);
      const westRidgeAlt = (0.48 + ridge * 0.62) * 980;
      const eastPlateauAlt = (0.46 + ridge * 0.24) * 760;
      const landAlt = westRidgeAlt * (1 - eastPlateauBlend) + eastPlateauAlt * eastPlateauBlend;

      h = baseFloorM + 20 + (landAlt + detail * 150) * (0.04 + 0.96 * gorgeWall);

      // Gently lower the Okanogan goal valley at the northern finish
      const dGoal = Math.hypot(xM - f1.x, yM - f1.y);
      const goalDrop = Math.exp(-(dGoal * dGoal) / (6500 * 6500));
      h = h * (1 - goalDrop * 0.65) + (baseFloorM + 120) * (goalDrop * 0.65);
    } else {
      // Gentle valley floor directly under the course, rising dramatically into flanking alpine ridges!
      const valleyMask = clamp((dCourse - 1600) / 8800, 0, 1);
      const valleyProfile = valleyMask * valleyMask * (3 - 2 * valleyMask);
      const outerBoost = clamp((dCourse - 6500) / 14000, 0, 1) * 0.45;

      h =
        baseFloorM +
        detail * 170 +
        (ridge * 0.85 + outerBoost) * reliefM * (0.14 + 0.86 * valleyProfile);
    }

    // Subtle elevation ridge framing start/finish ends.
    const startPt = course.ssPoints[0];
    if (startPt) {
      const ds = Math.hypot(xM - startPt.x, yM - startPt.y);
      const startShoulder = Math.exp(-(ds * ds) / (5200 * 5200)) * (course.turnpoints[course.sssIdx]?.altM - baseFloorM) * 0.35;
      h += Math.max(0, startShoulder);
    }

    // Softly blend toward real waypoint elevations near takeoff / turnpoints.
    if (!course.isSyntheticDefault && anchors.length > 0) {
      let wSum = 0;
      let aSum = 0;
      for (const a of anchors) {
        const d2 = (xM - a.x) * (xM - a.x) + (yM - a.y) * (yM - a.y);
        const w = Math.exp(-d2 / (4200 * 4200));
        wSum += w;
        aSum += w * Math.max(baseFloorM + 20, a.altM - 220);
      }
      if (wSum > 0.01) {
        const blend = clamp(wSum * 0.55, 0, 0.58);
        h = h * (1 - blend) + (aSum / wSum) * blend;
      }
    }

    return h;
  };

  // Attach terrain sampler directly to course model so simulator & shadows sit accurately on ground!
  course.sampleTerrainM = sampleAltitudeM;

  // Update thermal ground elevations from real terrain height.
  for (const th of course.thermals) {
    const f = sampleCourseFrame(course, th.ssDistM);
    th.groundM = sampleAltitudeM(f.x, f.y);
  }

  const segs = 136;
  const geo = new THREE.PlaneGeometry(widthM / 1000, depthM / 1000, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const alts = new Float32Array(posAttr.count);
  let minSampleAlt = Infinity;
  let maxSampleAlt = -Infinity;

  for (let i = 0; i < posAttr.count; i++) {
    const wx = posAttr.getX(i) + cxM / 1000;
    const wz = posAttr.getZ(i) - cyM / 1000;
    const xM = wx * 1000;
    const yM = -wz * 1000;
    const altM = sampleAltitudeM(xM, yM);
    alts[i] = altM;
    if (altM < minSampleAlt) minSampleAlt = altM;
    if (altM > maxSampleAlt) maxSampleAlt = altM;
    posAttr.setXYZ(i, wx, altM / 1000, wz);
  }
  geo.computeVertexNormals();

  const colors = new Float32Array(posAttr.count * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const normAttr = geo.attributes.normal as THREE.BufferAttribute;
  const altSpan = Math.max(250, maxSampleAlt - minSampleAlt);

  const applyColors = (mode: ThemeMode) => {
    const cMeadow = new THREE.Color(mode === 'alpine' ? '#587d52' : '#0f1c24');
    const cValley = new THREE.Color(mode === 'alpine' ? '#7a9660' : '#132530');
    const cForest = new THREE.Color(mode === 'alpine' ? '#3f6346' : '#172e3a');
    const cRock = new THREE.Color(mode === 'alpine' ? '#7e8386' : '#263e4d');
    const cSlate = new THREE.Color(mode === 'alpine' ? '#9fa5a8' : '#325163');
    const cSnow = new THREE.Color(mode === 'alpine' ? '#eef3f6' : '#4f7a91');
    const cContour = new THREE.Color(mode === 'alpine' ? '#4a5a4e' : '#22d3ee');
    const tmp = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const altM = alts[i];
      const h = clamp((altM - minSampleAlt) / altSpan, 0, 1);
      const ny = clamp(normAttr.getY(i), 0, 1);
      const slope = 1 - ny;

      if (h < 0.22) {
        mixColor(tmp, cValley, cMeadow, h / 0.22);
      } else if (h < 0.46) {
        mixColor(tmp, cMeadow, cForest, (h - 0.22) / 0.24);
      } else if (h < 0.72) {
        mixColor(tmp, cForest, cRock, (h - 0.46) / 0.26);
      } else if (h < 0.87) {
        mixColor(tmp, cRock, cSlate, (h - 0.72) / 0.15);
      } else {
        mixColor(tmp, cSlate, cSnow, (h - 0.87) / 0.13);
      }

      // Expose rock on steeper slopes regardless of elevation.
      if (slope > 0.12 && h < 0.9) {
        mixColor(tmp, tmp, cRock, clamp((slope - 0.12) * 3.0, 0, 0.72));
      }

      // Crisp subtle topo contour bands every 200 m.
      const mod = ((altM % 200) + 200) % 200;
      const onContour = mod < 11 || mod > 189;
      if (onContour) {
        const contourStrength = mode === 'alpine' ? 0.14 : 0.28;
        mixColor(tmp, tmp, cContour, contourStrength);
      }

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    (geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  };

  applyColors(theme);

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: theme === 'alpine' ? 0.92 : 0.78,
    metalness: theme === 'alpine' ? 0.02 : 0.15,
    flatShading: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;

  // Subtle translucent tactical skirt beneath the terrain so orbiting low never shows void.
  const skirtGeo = new THREE.PlaneGeometry(widthM / 1000, depthM / 1000, 1, 1);
  skirtGeo.rotateX(-Math.PI / 2);
  const skirtMat = new THREE.MeshBasicMaterial({
    color: theme === 'alpine' ? 0x6b7c74 : 0x091118,
    side: THREE.DoubleSide,
  });
  const skirt = new THREE.Mesh(skirtGeo, skirtMat);
  skirt.position.set(cxM / 1000, (baseFloorM - 400) / 1000, -cyM / 1000);

  // Clean subtle distance reference grid floating just above valley floor in dark mode.
  const gridSize = Math.ceil(Math.max(widthM, depthM) / 5000) * 5;
  const gridHelper = new THREE.GridHelper(
    gridSize,
    Math.max(10, Math.round(gridSize / 5)),
    theme === 'alpine' ? 0x3a4a3f : 0x22d3ee,
    theme === 'alpine' ? 0x4b5c50 : 0x16303f,
  );
  gridHelper.position.set(cxM / 1000, (baseFloorM + 6) / 1000, -cyM / 1000);
  const gridMat = gridHelper.material as THREE.Material | THREE.Material[];
  const setGridOpacity = (mode: ThemeMode) => {
    const mats = Array.isArray(gridMat) ? gridMat : [gridMat];
    for (const m of mats) {
      m.transparent = true;
      m.opacity = mode === 'alpine' ? 0.08 : 0.18;
      m.depthWrite = false;
    }
  };
  setGridOpacity(theme);

  const group = new THREE.Group();
  group.add(mesh, skirt, gridHelper);

  return {
    group,
    sampleAltitudeM,
    setTheme(mode: ThemeMode) {
      applyColors(mode);
      mat.roughness = mode === 'alpine' ? 0.92 : 0.78;
      mat.metalness = mode === 'alpine' ? 0.02 : 0.15;
      skirtMat.color.setHex(mode === 'alpine' ? 0x6b7c74 : 0x091118);
      setGridOpacity(mode);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      skirtGeo.dispose();
      skirtMat.dispose();
      gridHelper.geometry.dispose();
      const mats = Array.isArray(gridMat) ? gridMat : [gridMat];
      mats.forEach((m) => m.dispose());
    },
  };
}
