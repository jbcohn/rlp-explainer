import * as THREE from 'three';
import type { ConeZoneState, RlpSettings } from '../types';

const DEG_TO_RAD = Math.PI / 180;

/**
 * Create a closed spherical-sector cone aligned along +Y with apex at (0, 0, 0)
 * and spherical cap of radius `rKm` spanning polar angle [0, halfAngleRad].
 */
function createSphericalConeGeometry(
  rKm: number,
  halfAngleRad: number,
  radialSegs = 32,
  capRings = 10,
): THREE.BufferGeometry {
  const angle = Math.max(0.05, Math.min(Math.PI * 0.49, halfAngleRad));
  const positions: number[] = [];
  const indices: number[] = [];

  // Apex vertex (0)
  positions.push(0, 0, 0);

  // Cap rings from theta = 0 (forward tip) to theta = angle (rim)
  // Tip vertex (1)
  positions.push(0, rKm, 0);

  for (let ir = 1; ir <= capRings; ir++) {
    const theta = (ir / capRings) * angle;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let j = 0; j < radialSegs; j++) {
      const phi = (j / radialSegs) * Math.PI * 2;
      positions.push(
        rKm * sinT * Math.cos(phi),
        rKm * cosT,
        rKm * sinT * Math.sin(phi),
      );
    }
  }

  // Tip fan (vertex 1 connects to first ring starting at vertex 2)
  for (let j = 0; j < radialSegs; j++) {
    const next = (j + 1) % radialSegs;
    indices.push(1, 2 + next, 2 + j);
  }

  // Cap quad strips
  for (let ir = 0; ir < capRings - 1; ir++) {
    const ringA = 2 + ir * radialSegs;
    const ringB = 2 + (ir + 1) * radialSegs;
    for (let j = 0; j < radialSegs; j++) {
      const next = (j + 1) % radialSegs;
      indices.push(ringA + j, ringA + next, ringB + j);
      indices.push(ringA + next, ringB + next, ringB + j);
    }
  }

  // Conical side wall from rim ring to apex (0)
  const rimStart = 2 + (capRings - 1) * radialSegs;
  for (let j = 0; j < radialSegs; j++) {
    const next = (j + 1) % radialSegs;
    indices.push(0, rimStart + j, rimStart + next);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createRimRingGeometry(rKm: number, halfAngleRad: number, segs = 40): THREE.BufferGeometry {
  const angle = Math.max(0.05, Math.min(Math.PI * 0.49, halfAngleRad));
  const rimR = rKm * Math.sin(angle);
  const rimY = rKm * Math.cos(angle);
  const pts: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    pts.push(rimR * Math.cos(a0), rimY, rimR * Math.sin(a0));
    pts.push(rimR * Math.cos(a1), rimY, rimR * Math.sin(a1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return geo;
}

function createFresnelConeMaterial(colorHex: number, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float rim = 1.0 - abs(dot(n, v));
        float alpha = uOpacity * (0.45 + 0.95 * pow(rim, 1.8));
        gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 0.85));
      }
    `,
  });
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

export interface ConeRig {
  group: THREE.Group;
  threatLine: THREE.Line;
  rebuildGeometry: (settings: RlpSettings) => void;
  updateState: (
    wx: number,
    wy: number,
    wz: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    visible: boolean,
    zone: ConeZoneState,
    blockerPos: THREE.Vector3 | null,
  ) => void;
  dispose: () => void;
}

export function createConeRig(settings: RlpSettings): ConeRig {
  const group = new THREE.Group();
  const innerGroup = new THREE.Group();
  group.add(innerGroup);

  const blackMat = createFresnelConeMaterial(0x1e293b, 0.42);
  const greyMat = createFresnelConeMaterial(0x38bdf8, 0.14);
  const blackRimMat = new THREE.LineBasicMaterial({
    color: 0x0f172a,
    transparent: true,
    opacity: 0.55,
  });
  const greyRimMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.45,
  });

  const blackMesh = new THREE.Mesh(
    createSphericalConeGeometry(settings.blackR / 1000, settings.blackA * DEG_TO_RAD),
    blackMat,
  );
  const greyMesh = new THREE.Mesh(
    createSphericalConeGeometry(settings.greyR / 1000, settings.greyA * DEG_TO_RAD),
    greyMat,
  );
  const blackRim = new THREE.LineSegments(
    createRimRingGeometry(settings.blackR / 1000, settings.blackA * DEG_TO_RAD),
    blackRimMat,
  );
  const greyRim = new THREE.LineSegments(
    createRimRingGeometry(settings.greyR / 1000, settings.greyA * DEG_TO_RAD),
    greyRimMat,
  );

  innerGroup.add(greyMesh, blackMesh, greyRim, blackRim);

  // Sightline beam to dominant blocker inside the cone.
  const threatPositions = new Float32Array(6);
  const threatGeo = new THREE.BufferGeometry();
  threatGeo.setAttribute('position', new THREE.BufferAttribute(threatPositions, 3));
  const threatMat = new THREE.LineBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.9,
  });
  const threatLine = new THREE.Line(threatGeo, threatMat);
  threatLine.visible = false;

  const dirVec = new THREE.Vector3();
  let currentOpacity = 0;

  return {
    group,
    threatLine,
    rebuildGeometry(next: RlpSettings) {
      blackMesh.geometry.dispose();
      greyMesh.geometry.dispose();
      blackRim.geometry.dispose();
      greyRim.geometry.dispose();
      blackMesh.geometry = createSphericalConeGeometry(next.blackR / 1000, next.blackA * DEG_TO_RAD);
      greyMesh.geometry = createSphericalConeGeometry(next.greyR / 1000, next.greyA * DEG_TO_RAD);
      blackRim.geometry = createRimRingGeometry(next.blackR / 1000, next.blackA * DEG_TO_RAD);
      greyRim.geometry = createRimRingGeometry(next.greyR / 1000, next.greyA * DEG_TO_RAD);
    },
    updateState(wx, wy, wz, dirX, dirY, dirZ, visible, zone, blockerPos) {
      const targetOpacity =
        visible && zone !== 'inactive' && zone !== 'thermalling' ? 1 : 0;
      currentOpacity += (targetOpacity - currentOpacity) * 0.22;
      if (currentOpacity < 0.02) {
        group.visible = false;
        threatLine.visible = false;
        return;
      }

      group.visible = true;
      group.position.set(wx, wy, wz);
      dirVec.set(dirX, dirY, dirZ);
      if (dirVec.lengthSq() > 1e-6) {
        dirVec.normalize();
        innerGroup.quaternion.setFromUnitVectors(UP_AXIS, dirVec);
      }

      if (zone === 'black') {
        blackMat.uniforms.uColor.value.setHex(0xdc2626);
        greyMat.uniforms.uColor.value.setHex(0xef4444);
        blackRimMat.color.setHex(0xef4444);
        greyRimMat.color.setHex(0xfca5a5);
        blackMat.uniforms.uOpacity.value = 0.44 * currentOpacity;
        greyMat.uniforms.uOpacity.value = 0.16 * currentOpacity;
      } else if (zone === 'grey') {
        blackMat.uniforms.uColor.value.setHex(0x1e293b);
        greyMat.uniforms.uColor.value.setHex(0xf59e0b);
        blackRimMat.color.setHex(0xf59e0b);
        greyRimMat.color.setHex(0xfcd34d);
        blackMat.uniforms.uOpacity.value = 0.34 * currentOpacity;
        greyMat.uniforms.uOpacity.value = 0.18 * currentOpacity;
      } else {
        blackMat.uniforms.uColor.value.setHex(0x0f172a);
        greyMat.uniforms.uColor.value.setHex(0x38bdf8);
        blackRimMat.color.setHex(0x475569);
        greyRimMat.color.setHex(0x7dd3fc);
        blackMat.uniforms.uOpacity.value = 0.28 * currentOpacity;
        greyMat.uniforms.uOpacity.value = 0.13 * currentOpacity;
      }

      blackRimMat.opacity = 0.52 * currentOpacity;
      greyRimMat.opacity = 0.45 * currentOpacity;

      if (blockerPos && (zone === 'black' || zone === 'grey') && currentOpacity > 0.2) {
        threatLine.visible = true;
        threatMat.color.setHex(zone === 'black' ? 0xef4444 : 0xf59e0b);
        threatMat.opacity = 0.85 * currentOpacity;
        const pos = threatGeo.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, wx, wy, wz);
        pos.setXYZ(1, blockerPos.x, blockerPos.y, blockerPos.z);
        pos.needsUpdate = true;
      } else {
        threatLine.visible = false;
      }
    },
    dispose() {
      blackMesh.geometry.dispose();
      greyMesh.geometry.dispose();
      blackRim.geometry.dispose();
      greyRim.geometry.dispose();
      blackMat.dispose();
      greyMat.dispose();
      blackRimMat.dispose();
      greyRimMat.dispose();
      threatGeo.dispose();
      threatMat.dispose();
    },
  };
}
