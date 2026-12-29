import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { getScenarioAltThermals } from '../sim/generator';
import type {
  CameraMode,
  ConeZoneState,
  CourseModel,
  PilotTrack,
  RlpSettings,
  ScenarioId,
  ScoringResult,
  ThemeMode,
} from '../types';
import { buildAtmosphereRig, type AtmosphereRig } from './atmosphere';
import { createConeRig, type ConeRig } from './cones';
import { createGliderRig, type GliderRig } from './glider';
import { buildTaskOverlayRig, type TaskOverlayRig } from './task_overlay';
import { buildTerrainRig, type TerrainRig } from './terrain';

interface PilotVisual {
  track: PilotTrack;
  glider: GliderRig;
  cone: ConeRig;
  trailGeo: THREE.BufferGeometry;
  trailMat: THREE.LineBasicMaterial;
  trailLine: THREE.Line;
  shadowGeo: THREE.BufferGeometry;
  shadowMat: THREE.LineBasicMaterial;
  shadowLine: THREE.Line;
  dropGeo: THREE.BufferGeometry;
  dropMat: THREE.LineBasicMaterial;
  dropLine: THREE.Line;
  tagEl: HTMLDivElement | null;
  worldPos: THREE.Vector3;
}

const ZONE_MAP: readonly ConeZoneState[] = [
  'inactive',
  'thermalling',
  'clear',
  'grey',
  'black',
];

export class RlpScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private overlayLayer: HTMLDivElement;

  private terrainRig: TerrainRig | null = null;
  private atmosphereRig: AtmosphereRig | null = null;
  private taskOverlayRig: TaskOverlayRig | null = null;
  private tpTagEls: HTMLDivElement[] = [];

  private pilotVisuals: PilotVisual[] = [];
  private course: CourseModel | null = null;
  private scoring: ScoringResult | null = null;
  private settings: RlpSettings;
  private theme: ThemeMode;
  private cameraMode: CameraMode = 'overview';
  private showAllCones = false;
  private thermalsVisible = true;
  private activeConePilots = new Set<number>([1]); // Finn selected by default
  private focusPilotIdx = 1;
  private currentTimeSec = 0;

  private animElapsed = 0;
  private resizeObserver: ResizeObserver;
  private tmpVec = new THREE.Vector3();
  private tmpTarget = new THREE.Vector3();
  private tmpCamGoal = new THREE.Vector3();

  constructor(
    private canvas: HTMLCanvasElement,
    overlayLayer: HTMLDivElement,
    settings: RlpSettings,
    theme: ThemeMode,
  ) {
    this.overlayLayer = overlayLayer;
    this.settings = { ...settings };
    this.theme = theme;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme === 'alpine' ? 1.06 : 1.15;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.05, 600);
    this.camera.position.set(0, 26, 44);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 260;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    const width = Math.max(200, parent?.clientWidth ?? this.canvas.clientWidth ?? 800);
    const height = Math.max(200, parent?.clientHeight ?? this.canvas.clientHeight ?? 480);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  public loadCourse(course: CourseModel): void {
    this.disposeEnvironment();
    this.course = course;

    this.terrainRig = buildTerrainRig(course, this.theme);
    this.atmosphereRig = buildAtmosphereRig(course, this.theme, this.scene);
    this.atmosphereRig.setThermalsVisible(this.thermalsVisible);
    this.taskOverlayRig = buildTaskOverlayRig(course, this.theme);

    this.scene.add(
      this.atmosphereRig.skyDome,
      this.atmosphereRig.lightsGroup,
      this.terrainRig.group,
      this.atmosphereRig.cloudsGroup,
      this.atmosphereRig.thermalsGroup,
      this.taskOverlayRig.group,
    );

    // Build turnpoint label elements
    this.tpTagEls = this.taskOverlayRig.tpAnchors.map((a) => {
      const el = document.createElement('div');
      el.className = a.isLandmark ? 'tag-tp tag-landmark' : 'tag-tp';
      el.style.borderColor = a.color;
      el.innerHTML = `<span class="tag-tp-dot" style="background:${a.color}"></span><strong>${a.label}</strong> <small>${a.sub}</small>`;
      this.overlayLayer.appendChild(el);
      return el;
    });

    this.resetCamera();
  }

  public setScenarioVisuals(scenarioId: ScenarioId): void {
    if (!this.course || !this.atmosphereRig) return;
    this.atmosphereRig.setExtraThermals(
      getScenarioAltThermals(this.course, scenarioId),
    );
  }

  public setTracks(tracks: PilotTrack[], scoring: ScoringResult): void {
    this.disposePilots();
    this.scoring = scoring;
    const course = this.course;
    if (!course) return;

    this.pilotVisuals = tracks.map((track) => {
      const glider = createGliderRig(track.color, track.isNamed);
      const cone = createConeRig(this.settings);
      this.scene.add(glider.group, cone.group, cone.threatLine);

      // Build decimated full trail arrays (updated via drawRange on scrub for instant speed!)
      const step = track.length > 3600 ? 4 : 2;
      const ptsCount = Math.ceil(track.length / step);
      const trailArr = new Float32Array(ptsCount * 3);
      const shadowArr = new Float32Array(ptsCount * 3);

      for (let i = 0; i < ptsCount; i++) {
        const t = Math.min(track.length - 1, i * step);
        const wx = track.x[t] / 1000;
        const wy = track.z[t] / 1000;
        const wz = -track.y[t] / 1000;
        const gz = (course.sampleTerrainM(track.x[t], track.y[t]) + 18) / 1000;
        trailArr[i * 3] = wx;
        trailArr[i * 3 + 1] = wy;
        trailArr[i * 3 + 2] = wz;
        shadowArr[i * 3] = wx;
        shadowArr[i * 3 + 1] = gz;
        shadowArr[i * 3 + 2] = wz;
      }

      const trailGeo = new THREE.BufferGeometry();
      trailGeo.setAttribute('position', new THREE.BufferAttribute(trailArr, 3));
      const trailMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(track.color),
        transparent: true,
        opacity: track.isNamed ? 0.85 : 0.24,
      });
      const trailLine = new THREE.Line(trailGeo, trailMat);
      this.scene.add(trailLine);

      const shadowGeo = new THREE.BufferGeometry();
      shadowGeo.setAttribute('position', new THREE.BufferAttribute(shadowArr, 3));
      const shadowMat = new THREE.LineBasicMaterial({
        color: this.theme === 'alpine' ? 0x1e293b : 0x64748b,
        transparent: true,
        opacity: track.isNamed ? 0.22 : 0.0,
      });
      const shadowLine = new THREE.Line(shadowGeo, shadowMat);
      shadowLine.visible = track.isNamed;
      this.scene.add(shadowLine);

      const dropGeo = new THREE.BufferGeometry();
      dropGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const dropMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(track.color),
        transparent: true,
        opacity: track.isNamed ? 0.36 : 0.0,
      });
      const dropLine = new THREE.Line(dropGeo, dropMat);
      dropLine.visible = track.isNamed;
      this.scene.add(dropLine);

      let tagEl: HTMLDivElement | null = null;
      if (track.isNamed) {
        tagEl = document.createElement('div');
        tagEl.className = 'tag-pilot';
        tagEl.innerHTML = `<span class="tag-dot" style="background:${track.color}"></span><span class="tag-name">${track.name}</span><span class="tag-state"></span>`;
        this.overlayLayer.appendChild(tagEl);
      }

      return {
        track,
        glider,
        cone,
        trailGeo,
        trailMat,
        trailLine,
        shadowGeo,
        shadowMat,
        shadowLine,
        dropGeo,
        dropMat,
        dropLine,
        tagEl,
        worldPos: new THREE.Vector3(),
      };
    });

    this.setTime(this.currentTimeSec);
  }

  public updateSettings(settings: RlpSettings): void {
    this.settings = { ...settings };
    for (const pv of this.pilotVisuals) {
      pv.cone.rebuildGeometry(this.settings);
    }
  }

  public updateScoring(scoring: ScoringResult): void {
    this.scoring = scoring;
  }

  public setTheme(theme: ThemeMode): void {
    this.theme = theme;
    this.renderer.toneMappingExposure = theme === 'alpine' ? 1.06 : 1.15;
    this.terrainRig?.setTheme(theme);
    this.atmosphereRig?.setTheme(theme, this.scene);
    this.taskOverlayRig?.setTheme(theme);
    for (const pv of this.pilotVisuals) {
      pv.shadowMat.color.setHex(theme === 'alpine' ? 0x1e293b : 0x64748b);
    }
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    if (mode === 'overview') {
      this.resetCamera();
    } else if (mode === 'top' && this.course) {
      const { minX, maxX, minY, maxY } = this.course.bounds;
      const cx = ((minX + maxX) * 0.5) / 1000;
      const cz = -((minY + maxY) * 0.5) / 1000;
      const span = Math.max(this.course.bounds.spanX, this.course.bounds.spanY) / 1000;
      this.controls.target.set(cx, (this.course.valleyFloorM + 600) / 1000, cz);
      this.camera.position.set(cx, span * 1.15, cz + 0.01);
      this.controls.update();
    }
  }

  public setShowAllCones(show: boolean): void {
    this.showAllCones = show;
  }

  public setActiveConePilots(indices: Set<number>, primaryFocusIdx?: number): void {
    this.activeConePilots = new Set(indices);
    if (primaryFocusIdx !== undefined) {
      this.focusPilotIdx = primaryFocusIdx;
    }
  }

  public setThermalsVisible(visible: boolean): void {
    this.thermalsVisible = visible;
    this.atmosphereRig?.setThermalsVisible(visible);
  }

  public zoom(factor: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.multiplyScalar(factor);
    const len = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, offset.length()));
    offset.setLength(len);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  public resetCamera(): void {
    if (!this.course) return;
    const { minX, maxX, minY, maxY, spanX, spanY } = this.course.bounds;
    const cx = ((minX + maxX) * 0.5) / 1000;
    const cz = -((minY + maxY) * 0.5) / 1000;
    const spanKm = Math.max(spanX, spanY) / 1000;
    const altKm = (this.course.valleyFloorM + 950) / 1000;
    this.controls.target.set(cx, altKm, cz);
    this.camera.position.set(cx - spanKm * 0.14, altKm + spanKm * 0.48, cz + spanKm * 0.72);
    this.controls.update();
  }

  public setTime(timeSec: number): void {
    this.currentTimeSec = timeSec;
  }

  public render(dtSec: number): void {
    this.animElapsed += dtSec;
    this.atmosphereRig?.update(this.animElapsed);

    const course = this.course;
    const scoring = this.scoring;
    if (!course || !scoring || this.pilotVisuals.length === 0) {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const tClamped = Math.max(0, Math.min(scoring.durationSec - 1, this.currentTimeSec));
    const t0 = Math.floor(tClamped);
    const t1 = Math.min(scoring.durationSec - 1, t0 + 1);
    const frac = tClamped - t0;

    // Distance-adaptive glider scale for crisp visibility at overview & natural size in chase
    const camDist = this.camera.position.distanceTo(this.controls.target);
    const gliderScale = Math.max(0.32, Math.min(1.85, camDist * 0.032));

    // Update all glider poses & trails first so blocker positions are fresh.
    for (let i = 0; i < this.pilotVisuals.length; i++) {
      const pv = this.pilotVisuals[i];
      const tr = pv.track;
      const pxM = tr.x[t0] + (tr.x[t1] - tr.x[t0]) * frac;
      const pyM = tr.y[t0] + (tr.y[t1] - tr.y[t0]) * frac;
      const pzM = tr.z[t0] + (tr.z[t1] - tr.z[t0]) * frac;

      const wx = pxM / 1000;
      const wy = pzM / 1000;
      const wz = -pyM / 1000;
      pv.worldPos.set(wx, wy, wz);

      // Instantaneous velocity vector for wing attitude
      const tb = Math.max(0, t0 - 2);
      const tf = Math.min(tr.length - 1, t0 + 2);
      const vx = (tr.x[tf] - tr.x[tb]) / 1000;
      const vy = (tr.z[tf] - tr.z[tb]) / 1000;
      const vz = -(tr.y[tf] - tr.y[tb]) / 1000;

      const isTh = tr.isThermalling[t0] === 1;
      pv.glider.setPose(wx, wy, wz, vx, vy, vz, isTh, tr.isNamed ? gliderScale * 1.15 : gliderScale * 0.85, 1);

      // Progressive trail reveal
      const step = tr.length > 3600 ? 4 : 2;
      const count = Math.min(
        pv.trailGeo.attributes.position.count,
        Math.max(1, Math.floor(t0 / step) + 1),
      );
      pv.trailGeo.setDrawRange(0, count);
      pv.shadowGeo.setDrawRange(0, count);

      if (tr.isNamed) {
        const gz = course.sampleTerrainM(pxM, pyM) / 1000;
        const dropPos = pv.dropGeo.attributes.position as THREE.BufferAttribute;
        dropPos.setXYZ(0, wx, wy, wz);
        dropPos.setXYZ(1, wx, gz, wz);
        dropPos.needsUpdate = true;
      }
    }

    // Update RLP cones & threat sightlines
    for (let i = 0; i < this.pilotVisuals.length; i++) {
      const pv = this.pilotVisuals[i];
      const pScore = scoring.pilots[i];
      if (!pScore) continue;
      const ser = pScore.series;
      const zone = ZONE_MAP[ser.zoneCode[t0]] ?? 'inactive';
      const showCone = this.showAllCones
        ? pv.track.isNamed
        : this.activeConePilots.has(i);

      const bIdx = ser.blockerIdx[t0];
      const blockerPos =
        bIdx >= 0 && bIdx < this.pilotVisuals.length
          ? this.pilotVisuals[bIdx].worldPos
          : null;

      pv.cone.updateState(
        pv.worldPos.x,
        pv.worldPos.y,
        pv.worldPos.z,
        ser.velX[t0],
        ser.velZ[t0],
        -ser.velY[t0],
        showCone,
        zone,
        blockerPos,
      );
    }

    // Smooth camera tracking modes
    if (this.cameraMode === 'follow' || this.cameraMode === 'chase') {
      const focusIdx = Math.min(this.pilotVisuals.length - 1, Math.max(0, this.focusPilotIdx));
      const fp = this.pilotVisuals[focusIdx];
      const pScore = scoring.pilots[focusIdx];
      if (fp && pScore) {
        const lerpAlpha = Math.min(1, dtSec * 3.2);
        if (this.cameraMode === 'follow') {
          this.tmpTarget.copy(fp.worldPos);
          this.controls.target.lerp(this.tmpTarget, lerpAlpha);
          const span = 6.5;
          this.tmpCamGoal.set(fp.worldPos.x - 1.5, fp.worldPos.y + 3.2, fp.worldPos.z + span);
          this.camera.position.lerp(this.tmpCamGoal, lerpAlpha * 0.45);
        } else {
          // Over-the-shoulder chase view looking down the active pilot's RLP cone!
          const ser = pScore.series;
          this.tmpVec.set(ser.velX[t0], 0, -ser.velY[t0]);
          if (this.tmpVec.lengthSq() < 1e-4) this.tmpVec.set(1, 0, 0);
          this.tmpVec.normalize();
          this.tmpTarget.copy(fp.worldPos).addScaledVector(this.tmpVec, 2.1);
          this.controls.target.lerp(this.tmpTarget, lerpAlpha);
          this.tmpCamGoal
            .copy(fp.worldPos)
            .addScaledVector(this.tmpVec, -2.6)
            .add(new THREE.Vector3(0, 1.05, 0));
          this.camera.position.lerp(this.tmpCamGoal, lerpAlpha * 0.65);
        }
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.updateOverlayTags(t0);
  }

  private updateOverlayTags(t0: number): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w <= 0 || h <= 0) return;

    // Turnpoint labels (respect live wrapped .hud-top height so labels never sit behind controls)
    const hudTopEl = this.canvas.parentElement?.querySelector('.hud-top') as HTMLElement | null;
    const minTopY = Math.max(82, (hudTopEl?.offsetHeight ?? 48) + 38);
    if (this.taskOverlayRig) {
      this.taskOverlayRig.tpAnchors.forEach((a, idx) => {
        const el = this.tpTagEls[idx];
        if (!el) return;
        this.tmpVec.copy(a.worldPos).project(this.camera);
        if (this.tmpVec.z > 1 || this.tmpVec.z < -1) {
          el.style.display = 'none';
          return;
        }
        const sx = Math.max(58, Math.min(w - 58, (this.tmpVec.x * 0.5 + 0.5) * w));
        const sy = Math.max(minTopY, Math.min(h - 38, (-this.tmpVec.y * 0.5 + 0.5) * h));
        el.style.display = 'inline-flex';
        el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -100%)`;
      });
    }

    // Named pilot labels with vertical collision avoidance so tags never overlap in thermals!
    const scoring = this.scoring;
    if (!scoring) return;

    interface TagPlacement {
      el: HTMLDivElement;
      sx: number;
      sy: number;
      stateText: string;
      stateClass: string;
    }
    const placements: TagPlacement[] = [];

    for (let i = 0; i < this.pilotVisuals.length; i++) {
      const pv = this.pilotVisuals[i];
      if (!pv.tagEl) continue;
      this.tmpVec.copy(pv.worldPos);
      this.tmpVec.y += 0.25;
      this.tmpVec.project(this.camera);
      if (this.tmpVec.z > 1 || this.tmpVec.z < -1) {
        pv.tagEl.style.display = 'none';
        continue;
      }
      const sx = (this.tmpVec.x * 0.5 + 0.5) * w;
      const sy = (-this.tmpVec.y * 0.5 + 0.5) * h;
      const ser = scoring.pilots[i]?.series;
      const zone = ser ? ZONE_MAP[ser.zoneCode[t0]] : 'inactive';
      let stateText = '';
      let stateClass = '';
      if (zone === 'clear') {
        stateText = 'lead';
        stateClass = 'st-lead';
      } else if (zone === 'grey') {
        stateText = `${Math.round((ser?.kPerSec[t0] ?? 0) * 100)}%`;
        stateClass = 'st-grey';
      } else if (zone === 'black') {
        stateText = 'follow';
        stateClass = 'st-black';
      } else if (zone === 'thermalling') {
        stateText = 'climb';
        stateClass = 'st-th';
      }
      placements.push({ el: pv.tagEl, sx, sy, stateText, stateClass });
    }

    // Sort top-to-bottom and nudge vertically if horizontally close.
    placements.sort((a, b) => a.sy - b.sy);
    const minSepY = 24;
    const minSepX = 86;
    for (let i = 1; i < placements.length; i++) {
      for (let j = 0; j < i; j++) {
        if (
          Math.abs(placements[i].sx - placements[j].sx) < minSepX &&
          Math.abs(placements[i].sy - placements[j].sy) < minSepY
        ) {
          placements[i].sy = placements[j].sy + minSepY;
        }
      }
    }

    for (const p of placements) {
      p.el.style.display = 'inline-flex';
      p.el.style.transform = `translate(${Math.round(p.sx)}px, ${Math.round(p.sy)}px) translate(-50%, -100%)`;
      const stateEl = p.el.querySelector('.tag-state');
      if (stateEl) {
        stateEl.textContent = p.stateText;
        stateEl.className = `tag-state ${p.stateClass}`;
      }
    }
  }

  private disposeEnvironment(): void {
    if (this.terrainRig) {
      this.scene.remove(this.terrainRig.group);
      this.terrainRig.dispose();
      this.terrainRig = null;
    }
    if (this.atmosphereRig) {
      this.scene.remove(
        this.atmosphereRig.skyDome,
        this.atmosphereRig.lightsGroup,
        this.atmosphereRig.cloudsGroup,
        this.atmosphereRig.thermalsGroup,
      );
      this.atmosphereRig.dispose();
      this.atmosphereRig = null;
    }
    if (this.taskOverlayRig) {
      this.scene.remove(this.taskOverlayRig.group);
      this.taskOverlayRig.dispose();
      this.taskOverlayRig = null;
    }
    for (const el of this.tpTagEls) el.remove();
    this.tpTagEls = [];
  }

  private disposePilots(): void {
    for (const pv of this.pilotVisuals) {
      this.scene.remove(
        pv.glider.group,
        pv.cone.group,
        pv.cone.threatLine,
        pv.trailLine,
        pv.shadowLine,
        pv.dropLine,
      );
      pv.glider.dispose();
      pv.cone.dispose();
      pv.trailGeo.dispose();
      pv.trailMat.dispose();
      pv.shadowGeo.dispose();
      pv.shadowMat.dispose();
      pv.dropGeo.dispose();
      pv.dropMat.dispose();
      pv.tagEl?.remove();
    }
    this.pilotVisuals = [];
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    this.disposePilots();
    this.disposeEnvironment();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
