import * as THREE from 'three';

let sharedCanopyGeo: THREE.BufferGeometry | null = null;
let sharedHarnessGeo: THREE.BufferGeometry | null = null;
let sharedLinesGeo: THREE.BufferGeometry | null = null;
const textureCache = new Map<string, THREE.CanvasTexture>();

const AIRFOIL = [
  { f: 0.0, u: 0.0, l: 0.0 },
  { f: 0.08, u: 0.68, l: -0.2 },
  { f: 0.28, u: 1.0, l: -0.02 },
  { f: 0.6, u: 0.62, l: 0.08 },
  { f: 0.85, u: 0.22, l: 0.03 },
  { f: 1.0, u: 0.0, l: 0.0 },
];

/**
 * Shared arched double-surface CCC paraglider canopy geometry.
 * Forward nose is +Z, Up is +Y, span along X (normalized around 1.0 unit total span).
 */
function getCanopyGeometry(): THREE.BufferGeometry {
  if (sharedCanopyGeo) return sharedCanopyGeo;

  const spanSegs = 28;
  const profLen = AIRFOIL.length;
  const ringVerts = profLen * 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfSpan = 0.56;
  const crownY = 0.42;
  const maxArch = 0.92;

  for (let i = 0; i <= spanSegs; i++) {
    const u = (i / spanSegs) * 2 - 1;
    const absU = Math.abs(u);
    const theta = Math.sign(u) * maxArch * (0.85 * absU + 0.15 * absU * absU);

    // Integrate simple arch curve
    const x = u * halfSpan * (0.94 - 0.1 * absU * absU);
    const y = crownY - (1 - Math.cos(Math.abs(theta))) * 0.52;
    const chord = 0.075 + 0.17 * Math.pow(Math.max(0, 1 - absU * absU), 0.55);
    const zLead = -0.055 + chord * 0.82 - absU * absU * 0.04;
    const thick = chord * 0.18;
    const nx = -Math.sin(theta);
    const ny = Math.cos(theta);
    const uTex = i / spanSegs;

    for (let k = 0; k < profLen; k++) {
      const p = AIRFOIL[k];
      positions.push(x + nx * p.u * thick, y + ny * p.u * thick, zLead - p.f * chord);
      uvs.push(uTex, p.f * 0.5);
    }
    for (let k = profLen - 1; k >= 0; k--) {
      const p = AIRFOIL[k];
      positions.push(x + nx * p.l * thick, y + ny * p.l * thick, zLead - p.f * chord);
      uvs.push(uTex, 0.5 + (1 - p.f) * 0.5);
    }
  }

  for (let i = 0; i < spanSegs; i++) {
    const a = i * ringVerts;
    const b = (i + 1) * ringVerts;
    for (let k = 0; k < profLen - 1; k++) {
      indices.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
    }
    for (let k = profLen; k < ringVerts - 1; k++) {
      indices.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  sharedCanopyGeo = geo;
  return geo;
}

function getHarnessGeometry(): THREE.BufferGeometry {
  if (sharedHarnessGeo) return sharedHarnessGeo;
  const geo = new THREE.CapsuleGeometry(0.052, 0.16, 6, 10);
  geo.rotateX(Math.PI / 2 - 0.18);
  sharedHarnessGeo = geo;
  return geo;
}

function getLinesGeometry(): THREE.BufferGeometry {
  if (sharedLinesGeo) return sharedLinesGeo;
  const verts: number[] = [];
  const anchors = [
    [-0.44, 0.17, -0.02],
    [-0.27, 0.34, 0.02],
    [-0.12, 0.4, 0.02],
    [0.12, 0.4, 0.02],
    [0.27, 0.34, 0.02],
    [0.44, 0.17, -0.02],
  ];
  for (const [x, y, z] of anchors) {
    verts.push(0, 0.02, 0, x, y, z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  sharedLinesGeo = geo;
  return geo;
}

function getCanopyTexture(hex: string): THREE.CanvasTexture {
  const existing = textureCache.get(hex);
  if (existing) return existing;

  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    // Bold accent leading-edge arc & center stripe
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, w, h * 0.24);
    ctx.fillRect(0, h * 0.78, w, h * 0.22);
    ctx.fillRect(w * 0.44, 0, w * 0.12, h);

    // Wingtip color panels
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, w * 0.14, h);
    ctx.fillRect(w * 0.86, 0, w * 0.14, h);

    // Crisp cell ribs
    ctx.strokeStyle = 'rgba(15,23,42,0.18)';
    ctx.lineWidth = 1;
    const cells = 24;
    for (let i = 1; i < cells; i++) {
      const x = (i / cells) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(hex, tex);
  return tex;
}

export interface GliderRig {
  group: THREE.Group;
  body: THREE.Group;
  setPose: (
    wx: number,
    wy: number,
    wz: number,
    vx: number,
    vy: number,
    vz: number,
    isThermalling: boolean,
    scale: number,
    turnSign?: number,
  ) => void;
  dispose: () => void;
}

export function createGliderRig(colorHex: string, isNamed: boolean): GliderRig {
  const group = new THREE.Group();
  const body = new THREE.Group();

  const canopyMat = new THREE.MeshStandardMaterial({
    map: getCanopyTexture(colorHex),
    roughness: 0.48,
    metalness: 0.04,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(colorHex),
    emissiveIntensity: isNamed ? 0.12 : 0.02,
  });

  const canopy = new THREE.Mesh(getCanopyGeometry(), canopyMat);
  const harnessMat = new THREE.MeshStandardMaterial({
    color: isNamed ? 0x1e293b : 0x475569,
    roughness: 0.55,
    metalness: 0.25,
  });
  const harness = new THREE.Mesh(getHarnessGeometry(), harnessMat);
  harness.position.set(0, -0.02, -0.01);

  const linesMat = new THREE.LineBasicMaterial({
    color: isNamed ? 0x1e293b : 0x64748b,
    transparent: true,
    opacity: isNamed ? 0.55 : 0.3,
  });
  const lines = new THREE.LineSegments(getLinesGeometry(), linesMat);

  body.add(canopy, harness, lines);
  group.add(body);

  return {
    group,
    body,
    setPose(wx, wy, wz, vx, vy, vz, isThermalling, scale, turnSign = 1) {
      group.position.set(wx, wy, wz);
      group.scale.setScalar(scale);

      // Forward direction in Three.js world (canopy nose = +Z)
      const hLen = Math.hypot(vx, vz);
      const yaw = hLen > 1e-4 ? Math.atan2(vx, vz) : 0;
      const pitch = hLen > 1e-4 ? -Math.atan2(vy, hLen) * 0.65 : 0;
      const bank = isThermalling ? 0.46 * turnSign : 0;

      body.rotation.set(pitch, yaw, bank, 'YXZ');
    },
    dispose() {
      canopyMat.dispose();
      harnessMat.dispose();
      linesMat.dispose();
    },
  };
}
