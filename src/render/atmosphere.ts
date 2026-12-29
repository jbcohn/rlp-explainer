import * as THREE from 'three';
import type { CourseModel, ThemeMode, ThermalSite } from '../types';

export interface AtmosphereRig {
  skyDome: THREE.Mesh;
  lightsGroup: THREE.Group;
  cloudsGroup: THREE.Group;
  thermalsGroup: THREE.Group;
  setTheme: (theme: ThemeMode, scene: THREE.Scene) => void;
  setThermalsVisible: (visible: boolean) => void;
  setExtraThermals: (extraThermals: ThermalSite[]) => void;
  update: (timeSec: number) => void;
  dispose: () => void;
}

function createSkyDomeMaterial(theme: ThemeMode): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(theme === 'alpine' ? '#2c6fb8' : '#060c16') },
      uMidColor: { value: new THREE.Color(theme === 'alpine' ? '#79b3e4' : '#0d1b2d') },
      uHorizonColor: { value: new THREE.Color(theme === 'alpine' ? '#e7eef4' : '#1b2c3d') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.36, -0.82).normalize() },
      uSunColor: { value: new THREE.Color(theme === 'alpine' ? '#fff4d6' : '#5eead4') },
      uSunGlow: { value: theme === 'alpine' ? 0.35 : 0.08 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunGlow;
      varying vec3 vWorldDir;
      void main() {
        float h = clamp(vWorldDir.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uTopColor, smoothstep(0.24, 0.85, h));
        float sunDot = max(dot(normalize(vWorldDir), uSunDir), 0.0);
        col += uSunColor * pow(sunDot, 22.0) * uSunGlow;
        col += uSunColor * pow(sunDot, 260.0) * (uSunGlow * 1.4);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function buildCumulusCluster(
  radiusKm: number,
  seed: number,
  mat: THREE.MeshStandardMaterial,
  sharedGeo: THREE.BufferGeometry,
): THREE.Group {
  const cluster = new THREE.Group();
  const puffs = 7;
  for (let i = 0; i < puffs; i++) {
    const a = (i / puffs) * Math.PI * 2 + seed * 1.7;
    const ring = i === 0 ? 0 : radiusKm * (0.45 + ((i * 37 + Math.round(seed * 10)) % 10) * 0.055);
    const px = Math.cos(a) * ring;
    const pz = Math.sin(a) * ring;
    const sx = radiusKm * (i === 0 ? 0.92 : 0.56 + (i % 3) * 0.12);
    const sy = radiusKm * (i === 0 ? 0.5 : 0.28 + (i % 2) * 0.12);
    const sz = radiusKm * (i === 0 ? 0.82 : 0.52 + ((i + 1) % 3) * 0.1);
    const mesh = new THREE.Mesh(sharedGeo, mat);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(px, sy * 0.42 + (i === 0 ? 0.08 : 0), pz);
    cluster.add(mesh);
  }
  return cluster;
}

export function buildAtmosphereRig(
  course: CourseModel,
  theme: ThemeMode,
  scene: THREE.Scene,
): AtmosphereRig {
  const { minX, maxX, minY, maxY } = course.bounds;
  const span = Math.max(maxX - minX, maxY - minY) / 1000;
  const cx = (minX + maxX) * 0.5 / 1000;
  const cz = -(minY + maxY) * 0.5 / 1000;

  // Sky dome
  const skyGeo = new THREE.SphereGeometry(Math.max(220, span * 3.5), 32, 20);
  const skyMat = createSkyDomeMaterial(theme);
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.position.set(cx, 0, cz);

  // Lights
  const lightsGroup = new THREE.Group();
  const hemi = new THREE.HemisphereLight(
    theme === 'alpine' ? 0xdbeeff : 0x3b658c,
    theme === 'alpine' ? 0x627358 : 0x0b1520,
    theme === 'alpine' ? 0.95 : 0.65,
  );
  const sun = new THREE.DirectionalLight(
    theme === 'alpine' ? 0xfff5e0 : 0x7dd3fc,
    theme === 'alpine' ? 1.85 : 1.05,
  );
  sun.position.set(cx + span * 0.7, span * 0.65, cz - span * 0.9);
  const rim = new THREE.DirectionalLight(
    theme === 'alpine' ? 0x93c5fd : 0x38bdf8,
    theme === 'alpine' ? 0.42 : 0.55,
  );
  rim.position.set(cx - span * 0.6, span * 0.3, cz + span * 0.8);
  lightsGroup.add(hemi, sun, rim);

  // Atmospheric distance fog
  const fogColor = theme === 'alpine' ? 0xd8e5ef : 0x0e1924;
  const fogDensity = Math.min(0.011, 0.32 / Math.max(40, span * 1.4));
  scene.fog = new THREE.FogExp2(fogColor, fogDensity);
  scene.background = new THREE.Color(fogColor);

  // Cumulus clouds over each thermal + decorative ridge clouds
  const cloudsGroup = new THREE.Group();
  const puffGeo = new THREE.IcosahedronGeometry(1, 2);
  const cloudMat = new THREE.MeshStandardMaterial({
    color: theme === 'alpine' ? 0xffffff : 0x385068,
    emissive: theme === 'alpine' ? 0xe0ecf5 : 0x0f1f2e,
    emissiveIntensity: theme === 'alpine' ? 0.28 : 0.2,
    roughness: 0.95,
    metalness: 0,
    transparent: true,
    opacity: theme === 'alpine' ? 0.92 : 0.42,
  });

  for (const th of course.thermals) {
    const c = buildCumulusCluster(0.95, th.id + 1.3, cloudMat, puffGeo);
    c.position.set(th.x / 1000, (th.cloudBaseM + 80) / 1000, -th.y / 1000);
    cloudsGroup.add(c);
  }

  // Rising thermal lift columns & animated torus rings
  const thermalsGroup = new THREE.Group();
  const ringGeos: THREE.BufferGeometry[] = [];
  const colGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 20, 1, true);
  const colMat = new THREE.MeshBasicMaterial({
    color: theme === 'alpine' ? 0xf59e0b : 0x38bdf8,
    transparent: true,
    opacity: theme === 'alpine' ? 0.08 : 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color: theme === 'alpine' ? 0xf59e0b : 0x38bdf8,
    transparent: true,
    opacity: theme === 'alpine' ? 0.34 : 0.38,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  interface AnimatedRing {
    mesh: THREE.Mesh;
    baseY: number;
    topY: number;
    phase: number;
  }
  const animatedRings: AnimatedRing[] = [];
  const rGeo = new THREE.TorusGeometry(0.22, 0.018, 8, 28);
  rGeo.rotateX(Math.PI / 2);
  ringGeos.push(rGeo);

  for (const th of course.thermals) {
    const baseY = th.groundM / 1000;
    const topY = th.cloudBaseM / 1000;
    const height = Math.max(0.3, topY - baseY);

    const col = new THREE.Mesh(colGeo, colMat);
    col.scale.set(1, height, 1);
    col.position.set(th.x / 1000, baseY + height * 0.5, -th.y / 1000);
    thermalsGroup.add(col);

    for (let r = 0; r < 3; r++) {
      const ring = new THREE.Mesh(rGeo, ringMat);
      ring.position.set(th.x / 1000, baseY, -th.y / 1000);
      thermalsGroup.add(ring);
      animatedRings.push({ mesh: ring, baseY, topY, phase: r / 3 + th.id * 0.19 });
    }
  }

  // Secondary groups for alternate-line cumulus clouds & lift rings (split-route / two-lines)
  const extraCloudsGroup = new THREE.Group();
  const extraThermalsGroup = new THREE.Group();
  cloudsGroup.add(extraCloudsGroup);
  thermalsGroup.add(extraThermalsGroup);
  let extraRings: AnimatedRing[] = [];

  const clearExtras = () => {
    extraCloudsGroup.clear();
    extraThermalsGroup.clear();
    extraRings = [];
  };

  return {
    skyDome,
    lightsGroup,
    cloudsGroup,
    thermalsGroup,
    setExtraThermals(extraThermals: ThermalSite[]) {
      clearExtras();
      for (const th of extraThermals) {
        const c = buildCumulusCluster(0.88, th.id + 2.7, cloudMat, puffGeo);
        c.position.set(th.x / 1000, (th.cloudBaseM + 80) / 1000, -th.y / 1000);
        extraCloudsGroup.add(c);

        const baseY = th.groundM / 1000;
        const topY = th.cloudBaseM / 1000;
        const height = Math.max(0.3, topY - baseY);
        const col = new THREE.Mesh(colGeo, colMat);
        col.scale.set(1, height, 1);
        col.position.set(th.x / 1000, baseY + height * 0.5, -th.y / 1000);
        extraThermalsGroup.add(col);

        for (let r = 0; r < 3; r++) {
          const ring = new THREE.Mesh(rGeo, ringMat);
          ring.position.set(th.x / 1000, baseY, -th.y / 1000);
          extraThermalsGroup.add(ring);
          extraRings.push({ mesh: ring, baseY, topY, phase: r / 3 + th.id * 0.23 });
        }
      }
    },
    setTheme(mode: ThemeMode, targetScene: THREE.Scene) {
      skyMat.uniforms.uTopColor.value.set(mode === 'alpine' ? '#2c6fb8' : '#060c16');
      skyMat.uniforms.uMidColor.value.set(mode === 'alpine' ? '#79b3e4' : '#0d1b2d');
      skyMat.uniforms.uHorizonColor.value.set(mode === 'alpine' ? '#e7eef4' : '#1b2c3d');
      skyMat.uniforms.uSunColor.value.set(mode === 'alpine' ? '#fff4d6' : '#5eead4');
      skyMat.uniforms.uSunGlow.value = mode === 'alpine' ? 0.35 : 0.08;

      hemi.color.setHex(mode === 'alpine' ? 0xdbeeff : 0x3b658c);
      hemi.groundColor.setHex(mode === 'alpine' ? 0x627358 : 0x0b1520);
      hemi.intensity = mode === 'alpine' ? 0.95 : 0.65;
      sun.color.setHex(mode === 'alpine' ? 0xfff5e0 : 0x7dd3fc);
      sun.intensity = mode === 'alpine' ? 1.85 : 1.05;
      rim.color.setHex(mode === 'alpine' ? 0x93c5fd : 0x38bdf8);
      rim.intensity = mode === 'alpine' ? 0.42 : 0.55;

      const fc = mode === 'alpine' ? 0xd8e5ef : 0x0e1924;
      targetScene.fog = new THREE.FogExp2(fc, fogDensity);
      targetScene.background = new THREE.Color(fc);

      cloudMat.color.setHex(mode === 'alpine' ? 0xffffff : 0x385068);
      cloudMat.emissive.setHex(mode === 'alpine' ? 0xe0ecf5 : 0x0f1f2e);
      cloudMat.opacity = mode === 'alpine' ? 0.92 : 0.42;

      colMat.color.setHex(mode === 'alpine' ? 0xf59e0b : 0x38bdf8);
      ringMat.color.setHex(mode === 'alpine' ? 0xf59e0b : 0x38bdf8);
    },
    setThermalsVisible(visible: boolean) {
      thermalsGroup.visible = visible;
    },
    update(timeSec: number) {
      for (const a of animatedRings) {
        const u = (a.phase + timeSec * 0.11) % 1;
        a.mesh.position.y = a.baseY + (a.topY - a.baseY) * u;
        const s = 0.72 + Math.sin(u * Math.PI) * 0.45;
        a.mesh.scale.set(s, 1, s);
      }
      for (const a of extraRings) {
        const u = (a.phase + timeSec * 0.11) % 1;
        a.mesh.position.y = a.baseY + (a.topY - a.baseY) * u;
        const s = 0.72 + Math.sin(u * Math.PI) * 0.45;
        a.mesh.scale.set(s, 1, s);
      }
    },
    dispose() {
      clearExtras();
      skyGeo.dispose();
      skyMat.dispose();
      puffGeo.dispose();
      cloudMat.dispose();
      colGeo.dispose();
      colMat.dispose();
      ringMat.dispose();
      ringGeos.forEach((g) => g.dispose());
    },
  };
}
