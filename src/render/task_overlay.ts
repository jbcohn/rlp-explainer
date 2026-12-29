import * as THREE from 'three';
import { latLonToLocalEnu } from '../task/geo';
import { COLUMBIA_RIVER_COORDS } from '../task/presets';
import type { CourseModel, ThemeMode } from '../types';

export interface TaskOverlayRig {
  group: THREE.Group;
  tpAnchors: Array<{
    label: string;
    sub: string;
    color: string;
    worldPos: THREE.Vector3;
    isLandmark?: boolean;
  }>;
  setTheme: (theme: ThemeMode) => void;
  dispose: () => void;
}

function tpColorHex(type: string, isGoal?: boolean): string {
  if (type === 'sss') return '#f59e0b';
  if (type === 'ess') return '#f43f5e';
  if (isGoal || type === 'goal') return '#10b981';
  if (type === 'takeoff') return '#22c55e';
  return '#38bdf8';
}

export function buildTaskOverlayRig(course: CourseModel, theme: ThemeMode): TaskOverlayRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const tpAnchors: TaskOverlayRig['tpAnchors'] = [];
  const themeMaterials: Array<{ mat: THREE.Material; lightOpacity: number; darkOpacity: number }> = [];

  const topAltKm = (course.cloudBaseM + 60) / 1000;
  const courseLineY = (course.valleyFloorM + 60) / 1000;

  // Check if TAKEOFF (idx 0) and SSS (idx 1) share the same coordinates so we merge their label cleanly.
  const hasMergedToSss =
    course.turnpoints.length >= 2 &&
    course.turnpoints[0].type === 'takeoff' &&
    course.turnpoints[1].type === 'sss' &&
    Math.hypot(
      course.turnpoints[0].x - course.turnpoints[1].x,
      course.turnpoints[0].y - course.turnpoints[1].y,
    ) < 100;

  // Turnpoint cylinders (or Goal line gate)
  course.turnpoints.forEach((tp, idx) => {
    const colorStr = tpColorHex(tp.type, tp.isGoal);
    const color = new THREE.Color(colorStr);
    const cx = tp.x / 1000;
    const cz = -tp.y / 1000;
    const groundKm = course.sampleTerrainM(tp.x, tp.y) / 1000;
    const heightKm = Math.max(0.45, topAltKm - groundKm);
    const rKm = Math.max(0.18, tp.radiusM / 1000);

    const roleTag =
      hasMergedToSss && idx === 1
        ? 'TO/SSS'
        : tp.type === 'takeoff'
          ? 'TO'
          : tp.type === 'sss'
            ? 'SSS'
            : tp.type === 'ess'
              ? tp.isGoal
                ? 'ESS/GOAL'
                : 'ESS'
              : tp.isGoal
                ? 'GOAL'
                : `TP${idx}`;

    const label =
      tp.name.toUpperCase() === roleTag.toUpperCase()
        ? roleTag
        : `${roleTag} · ${tp.name}`;

    if (!(hasMergedToSss && idx === 0)) {
      tpAnchors.push({
        label,
        sub: tp.radiusM >= 1000 ? `${(tp.radiusM / 1000).toFixed(1)} km` : `${Math.round(tp.radiusM)} m`,
        color: colorStr,
        worldPos: new THREE.Vector3(cx, groundKm + heightKm + 0.14, cz),
      });
    }

    if (tp.isGoal && tp.goalType === 'line' && idx > 0) {
      // Goal line gate perpendicular to incoming leg
      const prev = course.turnpoints[idx - 1];
      const dx = tp.touchX - prev.touchX;
      const dy = tp.touchY - prev.touchY;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = dy / len;
      const ny = -dx / len;
      const halfLineKm = Math.max(0.25, rKm);
      const gateGeo = new THREE.BoxGeometry(halfLineKm * 2, heightKm, 0.03);
      const gateMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: theme === 'alpine' ? 0.24 : 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const gate = new THREE.Mesh(gateGeo, gateMat);
      gate.position.set(cx, groundKm + heightKm * 0.5, cz);
      gate.rotation.y = Math.atan2(-ny, nx);
      group.add(gate);
      disposables.push(gateGeo, gateMat);
      themeMaterials.push({ mat: gateMat, lightOpacity: 0.24, darkOpacity: 0.28 });
      return;
    }

    const cylGeo = new THREE.CylinderGeometry(rKm, rKm, heightKm, 40, 1, true);
    const cylMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: theme === 'alpine' ? 0.12 : 0.15,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const cyl = new THREE.Mesh(cylGeo, cylMat);
    cyl.position.set(cx, groundKm + heightKm * 0.5, cz);
    group.add(cyl);
    disposables.push(cylGeo, cylMat);
    themeMaterials.push({ mat: cylMat, lightOpacity: 0.12, darkOpacity: 0.15 });

    // Crisp top and base rim rings
    const ringGeo = new THREE.RingGeometry(rKm - 0.035, rKm + 0.015, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const topRing = new THREE.Mesh(ringGeo, ringMat);
    topRing.position.set(cx, groundKm + heightKm, cz);
    const baseRing = new THREE.Mesh(ringGeo, ringMat);
    baseRing.position.set(cx, groundKm + 0.04, cz);
    group.add(topRing, baseRing);
    disposables.push(ringGeo, ringMat);
  });

  // Optimized speed-section route line along terrain + elevated guide
  const terrainLinePts: THREE.Vector3[] = [];
  const sampleCount = Math.max(40, Math.round(course.speedSectionM / 800));
  for (let i = 0; i < course.ssPoints.length - 1; i++) {
    const a = course.ssPoints[i];
    const b = course.ssPoints[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(6, Math.round((segLen / Math.max(1, course.speedSectionM)) * sampleCount));
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const px = a.x + (b.x - a.x) * u;
      const py = a.y + (b.y - a.y) * u;
      const gz = Math.max(courseLineY, (course.sampleTerrainM(px, py) + 38) / 1000);
      terrainLinePts.push(new THREE.Vector3(px / 1000, gz, -py / 1000));
    }
  }
  const lastSs = course.ssPoints[course.ssPoints.length - 1];
  if (lastSs) {
    terrainLinePts.push(
      new THREE.Vector3(
        lastSs.x / 1000,
        Math.max(courseLineY, (course.sampleTerrainM(lastSs.x, lastSs.y) + 38) / 1000),
        -lastSs.y / 1000,
      ),
    );
  }

  const routeGeo = new THREE.BufferGeometry().setFromPoints(terrainLinePts);
  const routeMat = new THREE.LineBasicMaterial({
    color: theme === 'alpine' ? 0xf59e0b : 0xffd21f,
    transparent: true,
    opacity: 0.9,
  });
  const routeLine = new THREE.Line(routeGeo, routeMat);
  group.add(routeLine);
  disposables.push(routeGeo, routeMat);

  // Kilometer tick dots every 5 km along speed section
  const dotGeo = new THREE.SphereGeometry(0.11, 10, 8);
  const dotMat = new THREE.MeshBasicMaterial({
    color: theme === 'alpine' ? 0xfef08a : 0xffd21f,
  });
  disposables.push(dotGeo, dotMat);

  const kmStep = 5000;
  for (let d = kmStep; d < course.speedSectionM - 500; d += kmStep) {
    let rem = d;
    for (let i = 0; i < course.ssPoints.length - 1; i++) {
      const a = course.ssPoints[i];
      const b = course.ssPoints[i + 1];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (rem <= seg) {
        const u = rem / Math.max(1, seg);
        const px = a.x + (b.x - a.x) * u;
        const py = a.y + (b.y - a.y) * u;
        const gz = Math.max(courseLineY, (course.sampleTerrainM(px, py) + 46) / 1000);
        const dot = new THREE.Mesh(dotGeo, dotMat);
        dot.position.set(px / 1000, gz, -py / 1000);
        group.add(dot);
        break;
      }
      rem -= seg;
    }
  }

  // Optional takeoff-to-SSS dotted line if TAKEOFF is separate
  if (course.sssIdx > 0) {
    const to = course.turnpoints[0];
    const sss = course.turnpoints[course.sssIdx];
    const prePts = [
      new THREE.Vector3(to.x / 1000, (course.sampleTerrainM(to.x, to.y) + 45) / 1000, -to.y / 1000),
      new THREE.Vector3(sss.touchX / 1000, (course.sampleTerrainM(sss.touchX, sss.touchY) + 45) / 1000, -sss.touchY / 1000),
    ];
    const preGeo = new THREE.BufferGeometry().setFromPoints(prePts);
    const preMat = new THREE.LineDashedMaterial({
      color: 0x22c55e,
      dashSize: 0.45,
      gapSize: 0.35,
      transparent: true,
      opacity: 0.72,
    });
    const preLine = new THREE.Line(preGeo, preMat);
    preLine.computeLineDistances();
    group.add(preLine);
    disposables.push(preGeo, preMat);
  }

  // Optional Columbia River landmark ribbon for the Chelan → Okanogan preset
  let riverMat: THREE.MeshBasicMaterial | null = null;
  if (course.task.id === 'chelan-okanogan') {
    const pts = COLUMBIA_RIVER_COORDS.map((c) =>
      latLonToLocalEnu(c.lat, c.lon, course.originLat, course.originLon),
    );
    const curve = new THREE.CatmullRomCurve3(
      pts.map((p) => new THREE.Vector3(p.x / 1000, 0, -p.y / 1000)),
    );
    const samples = 80;
    const sampled = curve.getPoints(samples);
    const halfW = 0.28; // ~560 m wide visual ribbon for clear valley separation
    const positions: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= samples; i++) {
      const p = sampled[i];
      const pPrev = sampled[Math.max(0, i - 1)];
      const pNext = sampled[Math.min(samples, i + 1)];
      const tx = pNext.x - pPrev.x;
      const tz = pNext.z - pPrev.z;
      const tLen = Math.max(1e-4, Math.hypot(tx, tz));
      const nx = -tz / tLen;
      const nz = tx / tLen;

      const lx = p.x + nx * halfW;
      const lz = p.z + nz * halfW;
      const rx = p.x - nx * halfW;
      const rz = p.z - nz * halfW;
      const ly = (course.sampleTerrainM(lx * 1000, -lz * 1000) + 28) / 1000;
      const ry = (course.sampleTerrainM(rx * 1000, -rz * 1000) + 28) / 1000;
      positions.push(lx, ly, lz, rx, ry, rz);

      if (i < samples) {
        const b = i * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }

    const riverGeo = new THREE.BufferGeometry();
    riverGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    riverGeo.setIndex(indices);
    riverMat = new THREE.MeshBasicMaterial({
      color: theme === 'alpine' ? 0x2596be : 0x0ea5e9,
      transparent: true,
      opacity: theme === 'alpine' ? 0.78 : 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const riverMesh = new THREE.Mesh(riverGeo, riverMat);
    group.add(riverMesh);
    disposables.push(riverGeo, riverMat);

    const mid = sampled[Math.round(samples * 0.48)];
    const midY = (course.sampleTerrainM(mid.x * 1000, -mid.z * 1000) + 95) / 1000;
    tpAnchors.push({
      label: 'Columbia River',
      sub: 'E side = fast late',
      color: '#38bdf8',
      worldPos: new THREE.Vector3(mid.x, midY, mid.z),
      isLandmark: true,
    });
  }

  return {
    group,
    tpAnchors,
    setTheme(mode: ThemeMode) {
      routeMat.color.setHex(mode === 'alpine' ? 0xf59e0b : 0xffd21f);
      dotMat.color.setHex(mode === 'alpine' ? 0xfef08a : 0xffd21f);
      if (riverMat) {
        riverMat.color.setHex(mode === 'alpine' ? 0x2596be : 0x0ea5e9);
        riverMat.opacity = mode === 'alpine' ? 0.78 : 0.65;
      }
      for (const item of themeMaterials) {
        item.mat.opacity = mode === 'alpine' ? item.lightOpacity : item.darkOpacity;
      }
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}
