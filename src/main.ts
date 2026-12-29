import { RlpScene } from './render/scene';
import { computeScoring } from './scoring/rlp';
import { generateScenarioTracks } from './sim/generator';
import {
  EXTRA_PILOT_PRESETS,
  SCENARIOS,
  buildVerdictText,
  getScenarioMeta,
} from './sim/scenarios';
import { buildCourseModel } from './task/course';
import { CHELAN_OKANOGAN_TASK, DEFAULT_50KM_TASK, PRESET_TASKS } from './task/presets';
import {
  DEFAULT_RLP_SETTINGS,
  type CameraMode,
  type CourseModel,
  type ExtraPilotSpec,
  type ParsedXcTask,
  type PilotTrack,
  type RlpSettings,
  type ScenarioId,
  type ScoringResult,
  type ThemeMode,
} from './types';
import { ClassicChart } from './ui/chart';
import { drawConeRadar } from './ui/radar';
import { TaskImporterModal } from './ui/task_importer';

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return 'DNF';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function fmtPct(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

const SPEED_STEPS = [0.5, 1, 2, 4, 8] as const;
const CAMERA_MODES: readonly CameraMode[] = ['overview', 'follow', 'chase', 'top'];

class RlpApp {
  private theme: ThemeMode = 'alpine';
  private activeTask: ParsedXcTask = DEFAULT_50KM_TASK;
  private course: CourseModel;
  private scenarioId: ScenarioId = 'one-leader';
  private extraPilots: ExtraPilotSpec[] = [];
  private settings: RlpSettings = { ...DEFAULT_RLP_SETTINGS };
  private tracks: PilotTrack[] = [];
  private scoring!: ScoringResult;

  private activeConePilots = new Set<number>([1]); // Finn selected by default
  private focusPilotIdx = 1;
  private showAllCones = false;
  private thermalsVisible = true;
  private cameraMode: CameraMode = 'overview';

  private playing = false;
  private speedIdx = 2; // 2x default speed feels snappy for 90-minute task
  private timeSec = 420; // start a few minutes into the first glide so cones are instantly clear!
  private lastRafMs = 0;
  private lastUiSyncMs = 0;

  private scene: RlpScene;
  private chart: ClassicChart;
  private importer: TaskImporterModal;

  private scrubEl = document.getElementById('scrub') as HTMLInputElement;
  private clockEl = document.getElementById('clockReadout')!;
  private hudProgressEl = document.getElementById('hudProgress')!;
  private btnPlayEl = document.getElementById('btnPlay')!;
  private btnSpeedEl = document.getElementById('btnSpeed')!;
  private radarCanvas = document.getElementById('radarCanvas') as HTMLCanvasElement;

  constructor() {
    this.course = buildCourseModel(this.activeTask);
    this.scene = new RlpScene(
      document.getElementById('stageCanvas') as HTMLCanvasElement,
      document.getElementById('overlayLayer') as HTMLDivElement,
      this.settings,
      this.theme,
    );
    this.chart = new ClassicChart(
      document.getElementById('chartCanvas') as HTMLCanvasElement,
      (sec) => {
        this.timeSec = sec;
        this.scene.setTime(sec);
        this.syncLiveUi();
      },
    );
    this.importer = new TaskImporterModal({
      onLoadTask: (task) => this.loadTask(task),
    });

    this.buildScenarioButtons();
    this.buildQuickTaskSelect();
    this.wireControls();

    // Initialize course, tracks, scoring, and start animation loop
    this.scene.loadCourse(this.course);
    this.rebuildSimulation(true);
    this.syncThemeButton();
    this.btnSpeedEl.textContent = `Speed ${SPEED_STEPS[this.speedIdx]}×`;

    this.lastRafMs = performance.now();
    requestAnimationFrame((ms) => this.tick(ms));
  }

  private buildScenarioButtons(): void {
    const bar = document.getElementById('scenBar')!;
    bar.innerHTML = '';
    for (const s of SCENARIOS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = s.label;
      btn.dataset.scen = s.id;
      btn.setAttribute('aria-pressed', String(s.id === this.scenarioId));
      btn.addEventListener('click', () => this.selectScenario(s.id));
      bar.appendChild(btn);
    }
  }

  private buildQuickTaskSelect(): void {
    const sel = document.getElementById('quickTaskSelect') as HTMLSelectElement;
    sel.innerHTML = '';
    for (const p of PRESET_TASKS) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      sel.appendChild(opt);
    }
    const customOpt = document.createElement('option');
    customOpt.value = '__custom__';
    customOpt.textContent = 'Custom imported…';
    sel.appendChild(customOpt);
    sel.value = this.activeTask.id;

    sel.addEventListener('change', () => {
      if (sel.value === '__custom__') {
        this.importer.open(this.activeTask);
        return;
      }
      const preset = PRESET_TASKS.find((p) => p.id === sel.value);
      if (preset) this.loadTask(preset);
    });
  }

  private loadTask(task: ParsedXcTask): void {
    this.activeTask = task;
    this.course = buildCourseModel(task);
    this.scene.loadCourse(this.course);

    const sel = document.getElementById('quickTaskSelect') as HTMLSelectElement;
    const isPreset = PRESET_TASKS.some((p) => p.id === task.id);
    sel.value = isPreset ? task.id : '__custom__';

    this.rebuildSimulation(true);
    this.updateActiveTaskPill();
  }

  private updateActiveTaskPill(): void {
    const km = (this.course.speedSectionM / 1000).toFixed(1);
    const label = document.getElementById('activeTaskLabel')!;
    label.textContent = this.course.isSyntheticDefault
      ? `${km} km Alpine Valley`
      : `${this.activeTask.name} · ${km} km · ${this.activeTask.turnpoints.length} TPs`;
  }

  private selectScenario(id: ScenarioId): void {
    this.scenarioId = id;
    document.querySelectorAll('#scenBar button').forEach((btn) => {
      const el = btn as HTMLButtonElement;
      el.setAttribute('aria-pressed', String(el.dataset.scen === id));
    });
    this.rebuildSimulation(true);
  }

  private rebuildSimulation(resetTime: boolean): void {
    const meta = getScenarioMeta(this.scenarioId);
    document.getElementById('scenTitle')!.textContent = meta.headline;
    document.getElementById('scenDesc')!.textContent = meta.description;

    this.tracks = generateScenarioTracks(this.course, this.scenarioId, this.extraPilots);
    this.scoring = computeScoring(this.course, this.tracks, this.settings);

    const maxT = Math.max(1, this.scoring.durationSec - 1);
    if (resetTime) {
      // Jump to ~10% of the task (mid first glide) so the viewer immediately sees action & cones!
      this.timeSec = Math.round(maxT * 0.08);
    } else {
      this.timeSec = Math.min(maxT, this.timeSec);
    }

    this.scene.setTracks(this.tracks, this.scoring);
    this.scene.setScenarioVisuals(this.scenarioId);
    this.scene.setActiveConePilots(this.activeConePilots, this.focusPilotIdx);
    this.scene.setTime(this.timeSec);

    const coBtn = document.getElementById('btnLoadChelanOkanogan') as HTMLButtonElement | null;
    if (coBtn) {
      coBtn.hidden =
        this.scenarioId !== 'split-route' ||
        this.activeTask.id === CHELAN_OKANOGAN_TASK.id;
    }

    this.renderPilotBarsScaffold();
    this.renderSummaryTables();
    this.updateActiveTaskPill();
    this.syncLiveUi();
  }

  private recomputeScoringOnly(): void {
    this.scoring = computeScoring(this.course, this.tracks, this.settings);
    this.scene.updateSettings(this.settings);
    this.scene.updateScoring(this.scoring);
    this.renderSummaryTables();
    this.syncLiveUi();
  }

  private isCustomSettings(): boolean {
    return (
      this.settings.blackR !== DEFAULT_RLP_SETTINGS.blackR ||
      this.settings.blackA !== DEFAULT_RLP_SETTINGS.blackA ||
      this.settings.greyR !== DEFAULT_RLP_SETTINGS.greyR ||
      this.settings.greyA !== DEFAULT_RLP_SETTINGS.greyA ||
      this.settings.minK !== DEFAULT_RLP_SETTINGS.minK ||
      this.settings.rule !== DEFAULT_RLP_SETTINGS.rule
    );
  }

  private renderPilotBarsScaffold(): void {
    const container = document.getElementById('livePilotBars')!;
    container.innerHTML = '';
    for (let i = 0; i < this.tracks.length; i++) {
      const tr = this.tracks[i];
      if (!tr.isNamed) continue;
      const row = document.createElement('div');
      row.className = 'pbar-row';
      row.dataset.pilotIdx = String(i);
      row.innerHTML = `
        <div class="pbar-top">
          <button type="button" class="pbar-name-btn" data-toggle-idx="${i}" aria-pressed="${this.activeConePilots.has(i)}" title="Show/hide ${tr.name}’s 3D cone">
            <span class="tag-dot" style="background:${tr.color}"></span>${tr.name}
          </button>
          <span class="pbar-badge b-off" data-badge="${i}">—</span>
          <span class="pbar-stats" data-stats="${i}">0:00 of 0:00 · 0%</span>
        </div>
        <div class="pbar-track">
          <div class="pbar-glide" data-glide="${i}"></div>
          <div class="pbar-lead" data-lead="${i}" style="background:${tr.color}"></div>
        </div>
        <div class="pbar-reason" data-reason="${i}">—</div>
      `;
      row.querySelector('[data-toggle-idx]')!.addEventListener('click', () => {
        if (this.activeConePilots.has(i) && this.focusPilotIdx === i && this.activeConePilots.size > 1) {
          this.activeConePilots.delete(i);
        } else {
          this.activeConePilots.add(i);
          this.focusPilotIdx = i;
        }
        this.scene.setActiveConePilots(this.activeConePilots, this.focusPilotIdx);
        document.querySelectorAll('[data-toggle-idx]').forEach((el) => {
          const idx = Number((el as HTMLElement).dataset.toggleIdx);
          el.setAttribute('aria-pressed', String(this.activeConePilots.has(idx)));
        });
        this.syncLiveUi();
      });
      container.appendChild(row);
    }
  }

  private renderSummaryTables(): void {
    const sc = this.scoring;
    document.getElementById('availPts')!.textContent = sc.availablePoints.toFixed(1);

    const sumBody = document.querySelector('#summaryTable tbody')!;
    sumBody.innerHTML = '';
    for (const p of sc.pilots) {
      if (!p.isNamed) continue;
      const deltaClass = p.delta < -0.5 ? 'delta-neg' : p.delta > 0.5 ? 'delta-pos' : '';
      const deltaStr = p.delta > 0.05 ? `+${p.delta.toFixed(1)}` : p.delta.toFixed(1);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><span class="pilot-cell"><span class="tag-dot" style="background:${p.color}"></span>${p.name}</span></td>
        <td class="num">${fmtDuration(p.elapsedSec)}</td>
        <td class="num">${fmtPct(p.leadingRatio)}</td>
        <td class="num">${p.classicPoints.toFixed(1)}</td>
        <td class="num"><strong>${p.realPoints.toFixed(1)}</strong></td>
        <td class="num ${deltaClass}">${deltaStr}</td>
      `;
      sumBody.appendChild(tr);
    }

    document.getElementById('verdictText')!.textContent = buildVerdictText(
      this.scenarioId,
      sc,
      this.extraPilots.length > 0,
      this.isCustomSettings(),
      this.course,
    );

    const fullBody = document.querySelector('#fullFieldTable tbody')!;
    fullBody.innerHTML = '';
    for (const idx of sc.rankedIndices) {
      const p = sc.pilots[idx];
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><span class="pilot-cell"><span class="tag-dot" style="background:${p.color}"></span>${p.name}</span></td>
        <td class="num">${fmtDuration(p.elapsedSec)}</td>
        <td class="num">${p.lc.toFixed(4)}</td>
        <td class="num">${fmtPct(p.leadingRatio)}</td>
        <td class="num">${p.multiplierK.toFixed(3)}</td>
        <td class="num">${p.classicPoints.toFixed(1)}</td>
        <td class="num"><strong>${p.realPoints.toFixed(1)}</strong></td>
      `;
      fullBody.appendChild(tr);
    }
  }

  private syncLiveUi(): void {
    const sc = this.scoring;
    if (!sc || this.tracks.length === 0) return;
    const maxT = Math.max(1, sc.durationSec - 1);
    const t = Math.max(0, Math.min(maxT, Math.round(this.timeSec)));

    this.scrubEl.value = String(Math.round((t / maxT) * 1000));
    this.clockEl.textContent = `${fmtDuration(t)} / ${fmtDuration(maxT)}`;

    // Progress pill
    const totalKm = this.course.speedSectionM / 1000;
    let leadIdx = 0;
    let leadDist = -1;
    for (let i = 0; i < this.tracks.length; i++) {
      if (this.tracks[i].ssDistM[t] > leadDist) {
        leadDist = this.tracks[i].ssDistM[t];
        leadIdx = i;
      }
    }
    this.hudProgressEl.textContent = `Km ${(Math.max(0, leadDist) / 1000).toFixed(1)} of ${totalKm.toFixed(1)} · In front: ${this.tracks[leadIdx]?.name ?? '—'}`;

    // Classic live km row
    const kmRow = document.getElementById('liveKmRow')!;
    kmRow.innerHTML = this.tracks
      .filter((tr) => tr.isNamed)
      .map((tr) => {
        const km = (Math.max(0, tr.ssDistM[t]) / 1000).toFixed(1);
        return `<span class="km-item"><span class="tag-dot" style="background:${tr.color}"></span>${tr.name} ${km} km</span>`;
      })
      .join('');

    // Real leading bars & live explanations
    for (const p of sc.pilots) {
      if (!p.isNamed) continue;
      const i = p.pilotIdx;
      const ser = p.series;
      const zone = ser.zoneCode[t];
      const badgeEl = document.querySelector(`[data-badge="${i}"]`);
      const statsEl = document.querySelector(`[data-stats="${i}"]`);
      const glideEl = document.querySelector(`[data-glide="${i}"]`) as HTMLElement | null;
      const leadEl = document.querySelector(`[data-lead="${i}"]`) as HTMLElement | null;
      const reasonEl = document.querySelector(`[data-reason="${i}"]`);

      const cumG = ser.cumGlideSec[t];
      const cumL = ser.cumLeadSec[t];
      const pct = cumG > 0 ? Math.round((cumL / cumG) * 100) : 0;
      const maxGlide = Math.max(1, p.glideSec);

      if (statsEl) {
        statsEl.textContent = `${fmtDuration(cumL)} of ${fmtDuration(cumG)} gliding · ${pct}%`;
      }
      if (glideEl) glideEl.style.width = `${Math.min(100, (cumG / maxGlide) * 100)}%`;
      if (leadEl) leadEl.style.width = `${Math.min(100, (cumL / maxGlide) * 100)}%`;

      const bIdx = ser.blockerIdx[t];
      const bName = bIdx >= 0 ? this.tracks[bIdx]?.name : '';
      const bDist = Math.round(ser.blockerDistM[t]);
      const bAng = Math.round(ser.blockerAngleDeg[t]);

      if (badgeEl && reasonEl) {
        if (zone === 0) {
          badgeEl.className = 'pbar-badge b-off';
          badgeEl.textContent = t < this.tracks[i].startSec ? 'Before start' : 'Finished';
          reasonEl.textContent =
            t < this.tracks[i].startSec ? 'Approaching the start cylinder.' : 'Across ESS.';
        } else if (zone === 1) {
          badgeEl.className = 'pbar-badge b-th';
          badgeEl.textContent = 'Thermalling: paused';
          reasonEl.textContent = 'Circling within 70° of vertical — second excluded from gliding share.';
        } else if (zone === 2) {
          badgeEl.className = 'pbar-badge b-lead';
          badgeEl.textContent = 'Leading';
          reasonEl.textContent = 'Nobody inside the cone — this second counts in full (100%).';
        } else if (zone === 3) {
          const kp = Math.round(ser.kPerSec[t] * 100);
          badgeEl.className = 'pbar-badge b-grey';
          badgeEl.textContent = `Partly: ${kp}% counts`;
          reasonEl.textContent = `${bName} is ${bDist} m away, ${bAng}° off ${p.name}’s vector (grey zone).`;
        } else {
          badgeEl.className = 'pbar-badge b-black';
          badgeEl.textContent = `Following ${bName}`;
          reasonEl.textContent = `${bName} is ${bDist} m away, ${bAng}° off ${p.name}’s vector (black zone: 0%).`;
        }
      }
    }

    this.chart.draw({
      course: this.course,
      tracks: this.tracks,
      currentTimeSec: this.timeSec,
      theme: this.theme,
    });

    drawConeRadar(
      this.radarCanvas,
      this.tracks,
      sc,
      this.focusPilotIdx,
      this.timeSec,
      this.settings,
      this.theme,
    );
  }

  private renderExtraPilotsUi(): void {
    const list = document.getElementById('extraPilotsList')!;
    const addBtn = document.getElementById('btnAddPilot') as HTMLButtonElement;
    addBtn.disabled = this.extraPilots.length >= 5;

    if (this.extraPilots.length === 0) {
      list.innerHTML = `<div class="extra-empty">No extra pilots yet. Click “Add a pilot” to drop Ava alongside Lea, Finn, or Sol.</div>`;
      return;
    }

    list.innerHTML = '';
    for (const extra of this.extraPilots) {
      const row = document.createElement('div');
      row.className = 'extra-row';
      row.innerHTML = `
        <div class="extra-name"><span class="tag-dot" style="background:${extra.color}"></span>${extra.name}</div>
        <label>
          <span>Flies with</span>
          <select data-ref>
            <option value="0" ${extra.refPilotIdx === 0 ? 'selected' : ''}>Lea</option>
            <option value="1" ${extra.refPilotIdx === 1 ? 'selected' : ''}>Finn</option>
            <option value="2" ${extra.refPilotIdx === 2 ? 'selected' : ''}>Sol</option>
          </select>
        </label>
        <label>
          <span>Along, m</span>
          <input type="number" data-along min="-3000" max="3000" step="50" value="${extra.alongM}" />
        </label>
        <label>
          <span>Across, m</span>
          <input type="number" data-across min="-3000" max="3000" step="50" value="${extra.acrossM}" />
        </label>
        <label>
          <span>Height, m</span>
          <input type="number" data-height min="-600" max="600" step="10" value="${extra.heightM}" />
        </label>
        <button type="button" class="icon-btn" data-rm aria-label="Remove ${extra.name}">×</button>
      `;

      row.querySelector('[data-ref]')!.addEventListener('change', (e) => {
        extra.refPilotIdx = Number((e.target as HTMLSelectElement).value);
        this.rebuildSimulation(false);
      });
      row.querySelector('[data-along]')!.addEventListener('input', (e) => {
        extra.alongM = Number((e.target as HTMLInputElement).value) || 0;
        this.rebuildSimulation(false);
      });
      row.querySelector('[data-across]')!.addEventListener('input', (e) => {
        extra.acrossM = Number((e.target as HTMLInputElement).value) || 0;
        this.rebuildSimulation(false);
      });
      row.querySelector('[data-height]')!.addEventListener('input', (e) => {
        extra.heightM = Number((e.target as HTMLInputElement).value) || 0;
        this.rebuildSimulation(false);
      });
      row.querySelector('[data-rm]')!.addEventListener('click', () => {
        this.extraPilots = this.extraPilots.filter((x) => x.id !== extra.id);
        this.renderExtraPilotsUi();
        this.rebuildSimulation(false);
      });
      list.appendChild(row);
    }
  }

  private syncThemeButton(): void {
    document.documentElement.dataset.theme = this.theme;
    const btn = document.getElementById('btnThemeToggle')!;
    btn.textContent = this.theme === 'alpine' ? 'Dark mode' : 'Alpine mode';
  }

  private wireControls(): void {
    document.getElementById('btnOpenImporter')!.addEventListener('click', () => {
      this.importer.open(this.activeTask);
    });
    document.getElementById('btnImportCta')!.addEventListener('click', () => {
      this.importer.open(this.activeTask);
    });
    document.getElementById('btnLoadChelanOkanogan')!.addEventListener('click', () => {
      this.loadTask(CHELAN_OKANOGAN_TASK);
    });

    document.getElementById('btnThemeToggle')!.addEventListener('click', () => {
      this.theme = this.theme === 'alpine' ? 'dark' : 'alpine';
      this.syncThemeButton();
      this.scene.setTheme(this.theme);
      this.syncLiveUi();
    });

    // Camera modes
    document.querySelectorAll('#camBar button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = (btn as HTMLButtonElement).dataset.cam as CameraMode;
        this.setCameraMode(mode);
      });
    });

    const btnAll = document.getElementById('btnAllCones')!;
    btnAll.addEventListener('click', () => {
      this.showAllCones = !this.showAllCones;
      btnAll.setAttribute('aria-pressed', String(this.showAllCones));
      this.scene.setShowAllCones(this.showAllCones);
    });

    const btnTh = document.getElementById('btnThermals')!;
    btnTh.addEventListener('click', () => {
      this.thermalsVisible = !this.thermalsVisible;
      btnTh.setAttribute('aria-pressed', String(this.thermalsVisible));
      this.scene.setThermalsVisible(this.thermalsVisible);
    });

    document.getElementById('btnZoomIn')!.addEventListener('click', () => this.scene.zoom(0.76));
    document.getElementById('btnZoomOut')!.addEventListener('click', () => this.scene.zoom(1.32));
    document.getElementById('btnResetCam')!.addEventListener('click', () => {
      this.setCameraMode('overview');
    });

    // Transport
    this.btnPlayEl.addEventListener('click', () => this.togglePlay());
    document.getElementById('btnRestart')!.addEventListener('click', () => {
      this.timeSec = 0;
      this.scene.setTime(0);
      this.syncLiveUi();
    });
    this.btnSpeedEl.addEventListener('click', () => {
      this.speedIdx = (this.speedIdx + 1) % SPEED_STEPS.length;
      this.btnSpeedEl.textContent = `Speed ${SPEED_STEPS[this.speedIdx]}×`;
    });
    this.scrubEl.addEventListener('input', () => {
      const maxT = Math.max(1, this.scoring.durationSec - 1);
      this.timeSec = (Number(this.scrubEl.value) / 1000) * maxT;
      this.scene.setTime(this.timeSec);
      this.syncLiveUi();
    });

    // Extra pilots
    this.renderExtraPilotsUi();
    document.getElementById('btnAddPilot')!.addEventListener('click', () => {
      if (this.extraPilots.length >= 5) return;
      const used = new Set(this.extraPilots.map((e) => e.name));
      const preset = EXTRA_PILOT_PRESETS.find((p) => !used.has(p.name)) ?? EXTRA_PILOT_PRESETS[0];
      this.extraPilots.push({
        id: `extra-${preset.name.toLowerCase()}-${Date.now().toString(36)}`,
        name: preset.name,
        color: preset.color,
        refPilotIdx: 0,
        alongM: -450,
        acrossM: 120,
        heightM: 0,
      });
      this.renderExtraPilotsUi();
      this.rebuildSimulation(false);
    });

    // Scoring settings
    const bindNum = (id: string, key: keyof RlpSettings) => {
      const el = document.getElementById(id) as HTMLInputElement;
      el.addEventListener('input', () => {
        const val = Number(el.value);
        if (!Number.isFinite(val)) return;
        (this.settings[key] as number) = val;
        if (this.settings.greyR < this.settings.blackR + 100) {
          this.settings.greyR = this.settings.blackR + 100;
        }
        if (this.settings.greyA < this.settings.blackA + 5) {
          this.settings.greyA = this.settings.blackA + 5;
        }
        this.recomputeScoringOnly();
      });
    };
    bindNum('setBlackR', 'blackR');
    bindNum('setBlackA', 'blackA');
    bindNum('setGreyR', 'greyR');
    bindNum('setGreyA', 'greyA');
    bindNum('setMinK', 'minK');

    (document.getElementById('setRule') as HTMLSelectElement).addEventListener('change', (e) => {
      this.settings.rule = (e.target as HTMLSelectElement).value as 'min' | 'sum';
      this.recomputeScoringOnly();
    });

    document.getElementById('btnResetSettings')!.addEventListener('click', () => {
      this.settings = { ...DEFAULT_RLP_SETTINGS };
      (document.getElementById('setBlackR') as HTMLInputElement).value = String(this.settings.blackR);
      (document.getElementById('setBlackA') as HTMLInputElement).value = String(this.settings.blackA);
      (document.getElementById('setGreyR') as HTMLInputElement).value = String(this.settings.greyR);
      (document.getElementById('setGreyA') as HTMLInputElement).value = String(this.settings.greyA);
      (document.getElementById('setMinK') as HTMLInputElement).value = String(this.settings.minK);
      (document.getElementById('setRule') as HTMLSelectElement).value = this.settings.rule;
      this.recomputeScoringOnly();
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        this.stepTime(e.shiftKey ? 60 : 15);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        this.stepTime(e.shiftKey ? -60 : -15);
      } else if (e.key >= '1' && e.key <= '6') {
        const s = SCENARIOS[Number(e.key) - 1];
        if (s) this.selectScenario(s.id);
      } else if (e.key === 'c' || e.key === 'C') {
        const nextIdx = (CAMERA_MODES.indexOf(this.cameraMode) + 1) % CAMERA_MODES.length;
        this.setCameraMode(CAMERA_MODES[nextIdx]);
      } else if (e.key === 'r' || e.key === 'R') {
        this.setCameraMode('overview');
      }
    });
  }

  private setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    document.querySelectorAll('#camBar button').forEach((btn) => {
      btn.setAttribute('aria-pressed', String((btn as HTMLButtonElement).dataset.cam === mode));
    });
    this.scene.setCameraMode(mode);
  }

  private togglePlay(): void {
    this.playing = !this.playing;
    this.btnPlayEl.textContent = this.playing ? 'Pause' : 'Play';
  }

  private stepTime(deltaSec: number): void {
    const maxT = Math.max(1, this.scoring.durationSec - 1);
    this.timeSec = Math.max(0, Math.min(maxT, this.timeSec + deltaSec));
    this.scene.setTime(this.timeSec);
    this.syncLiveUi();
  }

  private tick(nowMs: number): void {
    const dt = Math.min(0.1, (nowMs - this.lastRafMs) / 1000);
    this.lastRafMs = nowMs;

    if (this.playing && this.scoring) {
      const simSpeed = SPEED_STEPS[this.speedIdx] * 18; // 18 sim-seconds per real second at 1x
      this.timeSec += dt * simSpeed;
      const maxT = Math.max(1, this.scoring.durationSec - 1);
      if (this.timeSec >= maxT) {
        this.timeSec = maxT;
        this.playing = false;
        this.btnPlayEl.textContent = 'Play';
      }
      this.scene.setTime(this.timeSec);
    }

    this.scene.render(dt);

    if (this.playing && nowMs - this.lastUiSyncMs > 100) {
      this.lastUiSyncMs = nowMs;
      this.syncLiveUi();
    }

    requestAnimationFrame((ms) => this.tick(ms));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new RlpApp();
});
