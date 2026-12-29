import { optimizeTaskRoute } from '../task/optimizer';
import { DEFAULT_50KM_TASK, PRESET_TASKS, taskToXcTrackV1Json } from '../task/presets';
import { decodeQrImageFile, fetchXContestTask, parseXcTrackTask } from '../task/xctrack';
import type { ParsedXcTask } from '../types';

export interface TaskImporterCallbacks {
  onLoadTask: (task: ParsedXcTask) => void;
}

export class TaskImporterModal {
  private backdrop: HTMLDivElement;
  private statusEl: HTMLDivElement;
  private previewEl: HTMLDivElement;
  private textarea: HTMLTextAreaElement;
  private codeInput: HTMLInputElement;
  private fileInput: HTMLInputElement;

  constructor(private callbacks: TaskImporterCallbacks) {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop';
    this.backdrop.hidden = true;
    this.backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="impTitle">
        <div class="modal-head">
          <div>
            <h2 id="impTitle">Import XCTrack Task</h2>
            <p class="modal-sub">Load a real <code>.xctsk</code> file, paste an <code>XCTSK:</code> QR payload, upload a QR screenshot, or pick a competition task preset.</p>
          </div>
          <button type="button" class="icon-btn" id="impClose" aria-label="Close importer">✕</button>
        </div>

        <div class="modal-body">
          <div class="imp-presets">
            <div class="imp-label">Preset competition tasks</div>
            <div class="imp-preset-grid" id="impPresetGrid"></div>
          </div>

          <div class="imp-drop" id="impDrop">
            <input type="file" id="impFile" accept=".xctsk,.json,image/png,image/jpeg,image/webp" hidden />
            <div class="imp-drop-title">Drop <code>.xctsk</code> / <code>.json</code> file or XCTrack QR image here</div>
            <button type="button" class="btn btn-secondary" id="impBrowse">Choose file…</button>
          </div>

          <div class="imp-grid">
            <div class="imp-col">
              <label class="imp-label" for="impPaste">Paste <code>XCTSK:</code> QR string or Format 1 JSON</label>
              <textarea id="impPaste" rows="4" placeholder='XCTSK:{"taskType":"CLASSIC","version":2,"t":[...]} or {"version":1,"turnpoints":[...]}'></textarea>
              <div class="imp-row">
                <button type="button" class="btn btn-primary" id="impLoadPaste">Load pasted task</button>
                <button type="button" class="btn btn-ghost" id="impFillSample">Insert sample JSON</button>
              </div>
            </div>
            <div class="imp-col">
              <label class="imp-label" for="impCode">Load from XContest Tools code</label>
              <div class="imp-row">
                <input type="text" id="impCode" placeholder="e.g. ab12" maxlength="12" />
                <button type="button" class="btn btn-secondary" id="impLoadCode">Load code</button>
              </div>
              <div class="imp-tip">Supports both XCTrack Format 1 (full WGS-84 JSON) and Format 2 (compact Google Polyline QR payloads).</div>
            </div>
          </div>

          <div class="imp-status" id="impStatus" hidden></div>
          <div class="imp-preview" id="impPreview"></div>
        </div>

        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" id="impResetDefault">Reset to default 50 km task</button>
          <button type="button" class="btn btn-primary" id="impDone">Done</button>
        </div>
      </div>
    `;

    document.body.appendChild(this.backdrop);
    this.statusEl = this.backdrop.querySelector('#impStatus')!;
    this.previewEl = this.backdrop.querySelector('#impPreview')!;
    this.textarea = this.backdrop.querySelector('#impPaste')!;
    this.codeInput = this.backdrop.querySelector('#impCode')!;
    this.fileInput = this.backdrop.querySelector('#impFile')!;

    this.renderPresets();
    this.wireEvents();
  }

  public open(activeTask: ParsedXcTask): void {
    this.clearStatus();
    this.renderPreview(activeTask);
    this.backdrop.hidden = false;
  }

  public close(): void {
    this.backdrop.hidden = true;
  }

  private showStatus(msg: string, isError: boolean): void {
    this.statusEl.hidden = false;
    this.statusEl.className = `imp-status ${isError ? 'is-err' : 'is-ok'}`;
    this.statusEl.textContent = msg;
  }

  private clearStatus(): void {
    this.statusEl.hidden = true;
    this.statusEl.textContent = '';
  }

  private applyTask(task: ParsedXcTask): void {
    this.renderPreview(task);
    this.callbacks.onLoadTask(task);
    this.showStatus(
      `Loaded "${task.name}" (${task.turnpoints.length} turnpoints, ${task.format.toUpperCase()} format).`,
      false,
    );
  }

  private renderPresets(): void {
    const grid = this.backdrop.querySelector('#impPresetGrid')!;
    grid.innerHTML = '';
    for (const preset of PRESET_TASKS) {
      const opt = optimizeTaskRoute(preset.turnpoints);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-card';
      btn.innerHTML = `
        <strong>${preset.name}</strong>
        <span>${(opt.speedSectionDistanceM / 1000).toFixed(1)} km SS · ${preset.turnpoints.length} TPs · ${preset.goalType.toUpperCase()}</span>
      `;
      btn.addEventListener('click', () => {
        this.applyTask(preset);
      });
      grid.appendChild(btn);
    }
  }

  private renderPreview(task: ParsedXcTask): void {
    const opt = optimizeTaskRoute(task.turnpoints);
    const gate = task.startTimeGates[0] ?? '—';
    const rows = task.turnpoints
      .map((tp, idx) => {
        const role =
          tp.type === 'takeoff'
            ? 'TO'
            : tp.type === 'sss'
              ? 'SSS'
              : tp.type === 'ess'
                ? tp.isGoal
                  ? 'ESS / GOAL'
                  : 'ESS'
                : tp.isGoal
                  ? 'GOAL'
                  : `TP${idx}`;
        const rad =
          tp.radiusM >= 1000
            ? `${(tp.radiusM / 1000).toFixed(2)} km`
            : `${Math.round(tp.radiusM)} m`;
        return `<tr>
          <td><span class="role-badge role-${tp.type}">${role}</span></td>
          <td><strong>${tp.name}</strong><small class="tp-desc">${tp.description ? ` — ${tp.description}` : ''}</small></td>
          <td class="num">${rad}</td>
          <td class="num">${Math.round(tp.altM)} m</td>
          <td class="num">${tp.lat.toFixed(4)}, ${tp.lon.toFixed(4)}</td>
        </tr>`;
      })
      .join('');

    this.previewEl.innerHTML = `
      <div class="imp-preview-head">
        <div>
          <strong>Active task: ${task.name}</strong>
          <span class="imp-meta">
            Speed section: <b>${(opt.speedSectionDistanceM / 1000).toFixed(1)} km</b> ·
            Total: <b>${(opt.totalDistanceM / 1000).toFixed(1)} km</b> ·
            SSS: <b>${task.sssDirection.toUpperCase()} (${gate})</b> ·
            Goal: <b>${task.goalType.toUpperCase()}</b>
          </span>
        </div>
      </div>
      <div class="table-wrap">
        <table class="tp-table">
          <thead>
            <tr>
              <th>Role</th>
              <th>Waypoint</th>
              <th class="num">Radius</th>
              <th class="num">Alt</th>
              <th class="num">Coordinates</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  private async handleFile(file: File): Promise<void> {
    this.clearStatus();
    try {
      if (file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name)) {
        const decoded = await decodeQrImageFile(file);
        const task = parseXcTrackTask(decoded, file.name.replace(/\.[^.]+$/, ''), 'qr');
        this.applyTask(task);
      } else {
        const text = await file.text();
        const task = parseXcTrackTask(text, file.name.replace(/\.(xctsk|json)$/i, ''), 'file');
        this.applyTask(task);
      }
    } catch (err) {
      this.showStatus(err instanceof Error ? err.message : String(err), true);
    }
  }

  private wireEvents(): void {
    this.backdrop.querySelector('#impClose')?.addEventListener('click', () => this.close());
    this.backdrop.querySelector('#impDone')?.addEventListener('click', () => this.close());
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    this.backdrop.querySelector('#impResetDefault')?.addEventListener('click', () => {
      this.applyTask(DEFAULT_50KM_TASK);
    });

    const drop = this.backdrop.querySelector('#impDrop')!;
    this.backdrop.querySelector('#impBrowse')?.addEventListener('click', () => {
      this.fileInput.click();
    });
    this.fileInput.addEventListener('change', () => {
      const f = this.fileInput.files?.[0];
      if (f) void this.handleFile(f);
      this.fileInput.value = '';
    });

    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('is-over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('is-over');
      const f = (e as DragEvent).dataTransfer?.files?.[0];
      if (f) void this.handleFile(f);
    });

    this.backdrop.querySelector('#impLoadPaste')?.addEventListener('click', () => {
      try {
        const task = parseXcTrackTask(this.textarea.value, 'Pasted XCTrack Task', 'paste');
        this.applyTask(task);
      } catch (err) {
        this.showStatus(err instanceof Error ? err.message : String(err), true);
      }
    });

    this.backdrop.querySelector('#impFillSample')?.addEventListener('click', () => {
      const sample = PRESET_TASKS[1];
      this.textarea.value = taskToXcTrackV1Json(sample);
      this.showStatus('Sample St. André-les-Alpes v1 .xctsk JSON inserted. Click "Load pasted task" to load.', false);
    });

    this.backdrop.querySelector('#impLoadCode')?.addEventListener('click', async () => {
      const code = this.codeInput.value.trim();
      if (!code) {
        this.showStatus('Enter an XContest task code first.', true);
        return;
      }
      this.showStatus(`Fetching XContest task "${code}"…`, false);
      try {
        const task = await fetchXContestTask(code);
        this.applyTask(task);
      } catch (err) {
        this.showStatus(err instanceof Error ? err.message : String(err), true);
      }
    });
  }
}
