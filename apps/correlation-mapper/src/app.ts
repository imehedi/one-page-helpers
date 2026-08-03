// app.ts — DOM wiring for Correlation Mapper.
// Pure logic lives in tabular.ts, graph.ts, analysis.ts; drawing in views.ts.

import { analyse, analysisToCSV, type Analysis, type SunburstDir } from './analysis';
import { buildGraph, type Graph } from './graph';
import {
  columnStats,
  guessColumns,
  readTable,
  toRows,
  validateChoice,
  type ColumnChoice,
  type ColumnStat,
  type Table,
} from './tabular';
import {
  NO_ZOOM,
  renderBundle,
  renderChord,
  renderNetwork,
  renderSunburst,
  type Palette,
  type ViewContext,
  type ZoomApi,
} from './views';

const THEME_KEY = 'slacalc.theme'; // shared across the collection
type ViewId = 'network' | 'chord' | 'bundle' | 'sunburst' | 'analysis';

function $<T extends Element>(sel: string): T {
  const found = document.querySelector(sel);
  if (!found) throw new Error(`Missing element: ${sel}`);
  return found as T;
}

const el = {
  btnTheme: $<HTMLButtonElement>('#btn-theme'),
  btnSample: $<HTMLButtonElement>('#btn-sample'),
  btnSvg: $<HTMLButtonElement>('#btn-svg'),
  btnCsv: $<HTMLButtonElement>('#btn-csv'),
  btnClear: $<HTMLButtonElement>('#btn-clear'),
  btnFile: $<HTMLButtonElement>('#btn-file'),
  fileInput: $<HTMLInputElement>('#file-input'),
  dropzone: $<HTMLElement>('#dropzone'),
  mapper: $<HTMLElement>('#mapper'),
  colSource: $<HTMLSelectElement>('#col-source'),
  colTarget: $<HTMLSelectElement>('#col-target'),
  colValue: $<HTMLSelectElement>('#col-value'),
  colGroup: $<HTMLSelectElement>('#col-group'),
  mapStatus: $<HTMLElement>('#map-status'),
  btnBuild: $<HTMLButtonElement>('#btn-build'),
  askTitle: $<HTMLElement>('#ask-title'),
  hintSource: $<HTMLElement>('#hint-source'),
  hintTarget: $<HTMLElement>('#hint-target'),
  hintValue: $<HTMLElement>('#hint-value'),
  previewHead: $<HTMLElement>('#preview-head'),
  previewBody: $<HTMLElement>('#preview-body'),
  viewTabs: $<HTMLElement>('#view-tabs'),
  sunDir: $<HTMLElement>('#sun-dir'),
  stage: $<HTMLElement>('#stage'),
  canvas: $<SVGSVGElement>('#canvas'),
  stageEmpty: $<HTMLElement>('#stage-empty'),
  stageFoot: $<HTMLElement>('#stage-foot'),
  analysisPane: $<HTMLElement>('#analysis-pane'),
  viewBlurb: $<HTMLElement>('#view-blurb'),
  status: $<HTMLElement>('#status'),
  zoomControls: $<HTMLElement>('#zoom-controls'),
  btnZoomIn: $<HTMLButtonElement>('#btn-zoom-in'),
  btnZoomOut: $<HTMLButtonElement>('#btn-zoom-out'),
  btnZoomReset: $<HTMLButtonElement>('#btn-zoom-reset'),
  btnZoomFit: $<HTMLButtonElement>('#btn-zoom-fit'),
  btnExpand: $<HTMLButtonElement>('#btn-expand'),
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let table: Table | null = null;
let stats: ColumnStat[] = [];
/** Nothing is drawn until the user confirms the mapping. */
let mapped = false;
let graph: Graph | null = null;
let analysis: Analysis | null = null;
let view: ViewId = 'network';
let sunDir: SunburstDir = 'in';
let selected: string | null = null;
let teardown: (() => void) | null = null;
let zoomApi: ZoomApi = NO_ZOOM;
let statusTimer = 0;

const ESC: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);

function status(msg: string, isError = false): void {
  el.status.textContent = msg;
  el.status.classList.toggle('error', isError);
  el.status.classList.add('show');
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => el.status.classList.remove('show'), 3600);
}

const fmt = (n: number): string =>
  Number.isInteger(n) ? n.toLocaleString('en-GB') : (Math.round(n * 100) / 100).toLocaleString('en-GB');

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

const isDark = (): boolean => document.documentElement.getAttribute('data-theme') === 'dark';

function readPalette(): Palette {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string): string => s.getPropertyValue(name).trim() || fallback;
  return {
    ink: v('--ink', '#0d1f3c'),
    inkSoft: v('--ink-2', '#4a5a74'),
    line: v('--line-strong', '#c4d0e8'),
    accent: v('--accent', '#2952a8'),
    accentSoft: v('--accent-soft', '#edf2fa'),
    bg: v('--bg', '#ffffff'),
    warm: isDark() ? '#e0a45f' : '#a1751a',
    cool: v('--cornflower', '#4a7bc8'),
  };
}

function syncThemeButton(): void {
  const dark = isDark();
  el.btnTheme.setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} theme`);
  el.btnTheme.setAttribute('aria-pressed', String(dark));
}

function toggleTheme(): void {
  const dark = !isDark();
  if (dark) document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  try {
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  } catch {
    /* not persisted */
  }
  syncThemeButton();
  draw(); // re-render so the diagram follows the page
}

// ---------------------------------------------------------------------------
// Data flow
// ---------------------------------------------------------------------------

function describe(stat: ColumnStat): string {
  const kind = stat.numeric ? 'numbers' : `${fmt(stat.distinct)} distinct`;
  return `${stat.header} — ${kind}`;
}

function fillColumnSelects(t: Table, choice: ColumnChoice): void {
  const options = stats
    .map((st) => `<option value="${st.index}">${esc(describe(st))}</option>`)
    .join('');
  for (const [select, value] of [
    [el.colSource, choice.source],
    [el.colTarget, choice.target],
    [el.colValue, choice.value],
  ] as const) {
    select.innerHTML = options;
    select.value = String(value);
  }
}

function currentChoice(): ColumnChoice {
  return {
    source: Number(el.colSource.value),
    target: Number(el.colTarget.value),
    value: Number(el.colValue.value),
  };
}

function renderPreview(t: Table, choice: ColumnChoice): void {
  const role = new Map<number, string>([
    [choice.source, 'source'],
    [choice.target, 'target'],
    [choice.value, 'value'],
  ]);
  el.previewHead.innerHTML = `<tr>${t.headers
    .map((h, i) => {
      const r = role.get(i);
      return `<th class="${r ? 'is-role' : ''}">${esc(h || `Column ${i + 1}`)}${
        r ? `<span class="role-tag">${r}</span>` : ''
      }</th>`;
    })
    .join('')}</tr>`;
  el.previewBody.innerHTML = t.rows
    .slice(0, 6)
    .map(
      (row) =>
        `<tr>${t.headers
          .map((_, i) => `<td class="${role.has(i) ? 'is-role' : ''}">${esc(row[i] ?? '')}</td>`)
          .join('')}</tr>`,
    )
    .join('');
}

/** Show what each chosen column holds, so the choice is informed. */
function refreshHints(choice: ColumnChoice): void {
  const put = (node: HTMLElement, index: number): void => {
    const st = stats[index];
    if (!st) {
      node.textContent = '';
      return;
    }
    const sample = st.sample.length ? ` e.g. ${st.sample.join(', ')}` : '';
    node.textContent = `${fmt(st.filled)} filled · ${fmt(st.distinct)} distinct${sample}`;
  };
  put(el.hintSource, choice.source);
  put(el.hintTarget, choice.target);
  put(el.hintValue, choice.value);
}

/**
 * Validate the current choice and reflect it in the UI. Called on every change,
 * before anything is built, so the user is told why a mapping will not work
 * rather than being shown an empty chart.
 */
function reviewChoice(): boolean {
  if (!table) return false;
  const choice = currentChoice();
  refreshHints(choice);
  renderPreview(table, choice);

  const problem = validateChoice(table, choice);
  const blocking = problem !== null && !problem.warningOnly;
  el.btnBuild.disabled = blocking;
  el.mapStatus.classList.toggle('is-error', blocking);
  if (problem) {
    el.mapStatus.textContent = problem.message;
    return !blocking;
  }
  el.mapStatus.textContent = mapped
    ? summary
    : 'Looks usable — map these columns to draw the views.';
  return true;
}

let summary = '';

/** Build the graph from the confirmed mapping and draw. */
function build(): void {
  if (!table || !reviewChoice()) return;
  const choice = currentChoice();
  const { rows, skipped } = toRows(table, choice);
  if (!rows.length) {
    el.mapStatus.textContent =
      'No usable rows with those columns — check the count column really holds numbers.';
    el.mapStatus.classList.add('is-error');
    return;
  }
  el.mapStatus.classList.remove('is-error');

  graph = buildGraph(rows, { separator: el.colGroup.value });
  analysis = analyse(graph);
  selected = null;
  mapped = true;

  const groups = new Set(graph.nodes.map((n) => n.group)).size;
  summary =
    `${fmt(rows.length)} rows → ${fmt(graph.nodes.length)} nodes, ${fmt(graph.edges.length)} links, ` +
    `total ${fmt(graph.total)}` +
    (groups > 1 && groups < graph.nodes.length ? ` · ${groups} groups` : '') +
    (skipped ? ` · ${fmt(skipped)} rows skipped` : '') +
    (graph.selfLoops.length ? ` · ${graph.selfLoops.length} self-links held aside` : '');
  el.mapStatus.textContent = summary;
  el.askTitle.textContent = 'Columns mapped';
  el.btnBuild.textContent = 'Re-map';

  for (const b of [el.btnSvg, el.btnCsv, el.btnClear]) b.disabled = false;
  draw();
}

/** A change after mapping re-derives straight away; before it, just re-check. */
function onChoiceChanged(): void {
  if (mapped) build();
  else reviewChoice();
}

async function loadFile(file: File): Promise<void> {
  try {
    const parsed = await readTable(file);
    if (parsed.headers.length < 3) {
      status('That file needs at least three columns', true);
      return;
    }
    const choice = guessColumns(parsed);
    if (!choice) {
      status('Could not find two text columns and a number column', true);
      return;
    }
    table = parsed;
    stats = columnStats(parsed);
    mapped = false;
    graph = null;
    analysis = null;
    el.dropzone.hidden = true;
    el.mapper.hidden = false;
    el.askTitle.textContent = 'Which columns describe the pair?';
    el.btnBuild.textContent = 'Map these columns';
    el.canvas.innerHTML = '';
    el.stageEmpty.hidden = false;
    el.analysisPane.hidden = true;
    for (const b of [el.btnSvg, el.btnCsv]) b.disabled = true;
    el.btnClear.disabled = false;
    fillColumnSelects(parsed, choice);
    reviewChoice();
    status(
      `Read ${file.name}${parsed.sheet ? ` (${parsed.sheet})` : ''} — ${fmt(parsed.rows.length)} rows, ${parsed.headers.length} columns. Confirm the mapping.`,
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'could not read the file';
    status(`Import failed: ${detail}`, true);
  }
}

function clearAll(): void {
  table = null;
  stats = [];
  mapped = false;
  summary = '';
  graph = null;
  analysis = null;
  selected = null;
  teardown?.();
  teardown = null;
  zoomApi = NO_ZOOM;
  showZoomLevel(1);
  el.dropzone.hidden = false;
  el.mapper.hidden = true;
  el.canvas.innerHTML = '';
  el.stageEmpty.hidden = false;
  el.analysisPane.hidden = true;
  el.stageFoot.textContent = '';
  el.viewBlurb.textContent = 'Load some data to begin.';
  for (const b of [el.btnSvg, el.btnCsv, el.btnClear]) b.disabled = true;
  status('Cleared');
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

const BLURB: Record<ViewId, string> = {
  network: 'Force-directed layout. Drag a node to pin it, scroll to zoom, click for detail. Dashed rings mark cut points — nodes whose removal splits the graph.',
  chord: 'Every pair as a ribbon around a circle, sized by value and pointing source → target. Top 40 nodes by total weight.',
  bundle: 'Names arranged by group around the circle, with links bundled along the group tree. Good for seeing which groups actually talk to each other.',
  sunburst: 'Rings: group → node → the partners on the other side. Arc size is share of total value, so every link is counted exactly once.',
  analysis: 'What the structure implies: what is critical, what is concentrated, what loops, and what breaks the most if it fails.',
};

function drawAnalysis(g: Graph, a: Analysis): void {
  const rows = (
    items: string[][],
    headers: string[],
    numericFrom = 1,
  ): string =>
    `<table class="a-table"><thead><tr>${headers
      .map((h, i) => `<th class="${i >= numericFrom ? 'num' : ''}">${esc(h)}</th>`)
      .join('')}</tr></thead><tbody>${items
      .map(
        (r) =>
          `<tr>${r
            .map((c, i) => `<td class="${i >= numericFrom ? 'num' : ''}">${c}</td>`)
            .join('')}</tr>`,
      )
      .join('')}</tbody></table>`;

  const kpi = (v: string, k: string, note = '', warn = false): string =>
    `<div class="kpi${warn ? ' is-warn' : ''}"><p class="kpi-v">${v}</p><p class="kpi-k">${esc(k)}</p>${
      note ? `<p class="kpi-note">${esc(note)}</p>` : ''
    }</div>`;

  const parts: string[] = [];

  parts.push(
    `<div class="kpis">
      ${kpi(fmt(g.nodes.length), 'nodes')}
      ${kpi(fmt(g.edges.length), 'links')}
      ${kpi(a.cutPoints.size ? String(a.cutPoints.size) : '0', 'cut points', 'Removing one of these splits the graph in two.', a.cutPoints.size > 0)}
      ${kpi(a.gini.toFixed(2), 'concentration', a.gini > 0.6 ? 'Weight is concentrated in a few links.' : 'Weight is spread fairly evenly.', a.gini > 0.6)}
      ${kpi(`${a.top5SharePct.toFixed(0)}%`, 'top 5 links', 'Share of all weight carried by the five heaviest links.')}
      ${kpi(String(a.cycles.length), 'cycles', a.cycles.length ? 'Groups where flow can go round in a loop.' : 'No loops: the graph is a clean hierarchy.', a.cycles.length > 0)}
    </div>`,
  );

  parts.push(
    `<div class="a-block"><h3>Most critical nodes</h3>
    <p class="hint">Scored on being a cut point (35%), how many things depend on it (25%), how much traffic routes through it (25%), and inbound weight (15%).</p>
    ${rows(
      a.critical.slice(0, 12).map((r) => [
        `<b>${esc(r.id)}</b>`,
        String(r.fanIn),
        String(r.fanOut),
        fmt(r.inW),
        r.score.toFixed(3),
      ]),
      ['Node', 'Depends on it', 'It depends on', 'Weight in', 'Score'],
    )}</div>`.replace(
      /<tr>/g,
      '<tr>',
    ),
  );

  parts.push(
    `<div class="a-block"><h3>Blast radius</h3>
    <p class="hint">How many other nodes sit upstream of each one, and so would be affected if it stopped working.</p>
    ${rows(
      a.blast.slice(0, 10).map((r) => [
        `<b>${esc(r.id)}</b>`,
        String(r.dependents),
        `${r.dependentsPct.toFixed(0)}%`,
        fmt(r.affectedWeight),
      ]),
      ['Node', 'Dependents', 'Share', 'Affected weight'],
    )}</div>`,
  );

  if (a.paths.length) {
    parts.push(
      `<div class="a-block"><h3>Heaviest chains</h3>
      <p class="hint">Ranked by the narrowest link on the chain, since that is what actually limits it.</p>
      ${a.paths
        .slice(0, 6)
        .map(
          (p) =>
            `<div class="path-row">${p.nodes.map((n) => `<b>${esc(n)}</b>`).join(' → ')} <span class="cap">· narrowest ${fmt(
              p.bottleneck,
            )}</span></div>`,
        )
        .join('')}</div>`,
    );
  }

  if (a.heavy.length) {
    parts.push(
      `<div class="a-block"><h3>Heaviest links</h3>
      <p class="hint">At or above the 95th percentile link weight (${fmt(a.heavyThreshold)}).</p>
      ${rows(
        a.heavy.slice(0, 10).map((e) => [
          `<b>${esc(e.source)}</b> → <b>${esc(e.target)}</b>`,
          fmt(e.w),
          `${e.sharePct.toFixed(1)}%`,
        ]),
        ['Link', 'Weight', 'Share'],
      )}</div>`,
    );
  }

  if (a.cycles.length) {
    parts.push(
      `<div class="a-block"><h3>Cycles</h3>
      <p class="hint">Sets where you can leave a node and come back to it. Often deliberate, sometimes a surprise.</p>
      <div class="chips">${a.cycles
        .slice(0, 8)
        .map((c) => `<span class="chip is-warn">${esc(c.join(' → '))}</span>`)
        .join('')}</div></div>`,
    );
  }

  if (a.reciprocal.length) {
    parts.push(
      `<div class="a-block"><h3>Two-way pairs</h3>
      <p class="hint">Both directions carry weight between these pairs.</p>
      <div class="chips">${a.reciprocal
        .slice(0, 12)
        .map(
          (r) =>
            `<span class="chip"><b>${esc(r.a)}</b> ⇄ <b>${esc(r.b)}</b> ${fmt(r.ab)} / ${fmt(r.ba)}</span>`,
        )
        .join('')}</div></div>`,
    );
  }

  if (a.boundary) {
    const b = a.boundary;
    parts.push(
      `<div class="a-block"><h3>Across groups</h3>
      <p class="hint">${b.groups} groups. ${b.crossPct.toFixed(0)}% of all weight crosses a group boundary; the rest stays inside one.</p>
      ${rows(
        b.topCrossFlows.map((f) => [`<b>${esc(f.from)}</b> → <b>${esc(f.to)}</b>`, fmt(f.w)]),
        ['Group flow', 'Weight'],
      )}</div>`,
    );
  }

  if (a.components.length > 1) {
    parts.push(
      `<div class="a-block"><h3>Disconnected fragments</h3>
      <p class="hint">This data is really ${a.components.length} separate graphs. The largest holds ${a.components[0]?.length ?? 0} nodes; ${a.isolates.length} nodes sit outside it.</p>
      <div class="chips">${a.components
        .slice(1, 9)
        .map((c) => `<span class="chip is-warn">${esc(c.slice(0, 4).join(', '))}${c.length > 4 ? ` +${c.length - 4}` : ''}</span>`)
        .join('')}</div></div>`,
    );
  }

  el.analysisPane.innerHTML = parts.join('');
}

function draw(): void {
  teardown?.();
  teardown = null;
  if (!graph || !analysis) return;

  el.stageEmpty.hidden = true;
  el.viewBlurb.textContent = BLURB[view];
  el.sunDir.hidden = view !== 'sunburst';

  const showAnalysis = view === 'analysis';
  el.analysisPane.hidden = !showAnalysis;
  el.canvas.style.display = showAnalysis ? 'none' : 'block';
  el.zoomControls.hidden = showAnalysis;

  if (showAnalysis) {
    zoomApi = NO_ZOOM;
    drawAnalysis(graph, analysis);
    el.stageFoot.textContent =
      'Everything here is computed in the page from the numbers you supplied.';
    return;
  }

  const ctx: ViewContext = {
    svg: el.canvas,
    graph,
    analysis,
    palette: readPalette(),
    selected,
    onSelect: (id) => {
      selected = id;
      if (id) {
        const n = graph?.nodes.find((x) => x.id === id);
        const b = analysis?.blast.find((x) => x.id === id);
        if (n) {
          el.stageFoot.textContent =
            `${n.id} — ${n.deps.size} depend on it, it depends on ${n.feeds.size}. ` +
            `Weight in ${fmt(n.inW)}, out ${fmt(n.outW)}.` +
            (b ? ` ${b.dependents} nodes upstream would be affected if it failed.` : '') +
            (analysis?.cutPoints.has(n.id) ? ' It is a cut point.' : '');
        }
      }
    },
  };

  const handle =
    view === 'network'
      ? renderNetwork(ctx)
      : view === 'chord'
        ? renderChord(ctx)
        : view === 'bundle'
          ? renderBundle(ctx)
          : renderSunburst(ctx, sunDir);
  teardown = handle.destroy;
  zoomApi = handle.zoom;
  zoomApi.onChange(showZoomLevel);
  showZoomLevel(zoomApi.scale());

  const shown =
    view === 'chord'
      ? `Showing the top ${Math.min(40, graph.nodes.length)} of ${graph.nodes.length} nodes.`
      : view === 'bundle'
        ? `Showing the top ${Math.min(120, graph.nodes.length)} of ${graph.nodes.length} nodes.`
        : `${graph.nodes.length} nodes, ${graph.edges.length} links.`;
  el.stageFoot.textContent =
    `${shown} Drag the background to pan, scroll or use the buttons to zoom, and click anything for detail. ` +
    'Drag the bottom edge to make this taller.';
}

// ---------------------------------------------------------------------------
// Zoom and full screen
// ---------------------------------------------------------------------------

function showZoomLevel(scale: number): void {
  el.btnZoomReset.textContent = `${Math.round(scale * 100)}%`;
  el.btnZoomReset.setAttribute('aria-label', `Zoom: ${Math.round(scale * 100)}%`);
}

/**
 * Full screen for the canvas. Native Fullscreen API where available — it hides
 * the browser chrome too — with a fixed overlay fallback for browsers that
 * lack it or refuse the request (it needs a user gesture and can be blocked by
 * permissions policy).
 */
let overlayExpanded = false;

function nativeFullscreenElement(): Element | null {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function isExpanded(): boolean {
  return overlayExpanded || nativeFullscreenElement() === el.stage;
}

function syncExpandButton(): void {
  const expanded = isExpanded();
  el.stage.classList.toggle('is-expanded', overlayExpanded);
  el.btnExpand.classList.toggle('is-expanded', expanded);
  document.body.classList.toggle('has-expanded-canvas', expanded);
  el.btnExpand.setAttribute('aria-pressed', String(expanded));
  el.btnExpand.setAttribute(
    'aria-label',
    expanded ? 'Return the canvas to the page' : 'Expand the canvas to full screen',
  );
  el.btnExpand.title = expanded ? 'Exit full screen' : 'Full screen';
}

/** The canvas changes size when expanding, so the layouts need recomputing. */
function afterResize(): void {
  syncExpandButton();
  window.setTimeout(() => {
    draw();
    window.setTimeout(() => zoomApi.fit(), 60);
  }, 90);
}

function toggleExpand(): void {
  if (isExpanded()) {
    if (overlayExpanded) {
      overlayExpanded = false;
      afterResize();
    }
    const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> };
    if (nativeFullscreenElement() === el.stage) {
      void (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.() ?? Promise.resolve()).catch(
        () => undefined,
      );
    }
    return;
  }
  const stage = el.stage as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
  const request = stage.requestFullscreen?.bind(stage) ?? stage.webkitRequestFullscreen?.bind(stage);
  if (!request) {
    overlayExpanded = true;
    afterResize();
    status('Full screen. Press Escape to return.');
    return;
  }
  Promise.resolve(request())
    .then(afterResize)
    .catch(() => {
      overlayExpanded = true;
      afterResize();
    });
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

function download(filename: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ── sample data ───────────────────────────────────────────────────────── */

const SAMPLE = `Source,Target,Interactions
platform/web,platform/api,4200
platform/mobile,platform/api,3100
platform/api,core/orders,2600
platform/api,core/identity,1900
core/orders,core/payments,1400
core/orders,data/inventory,1250
core/payments,external/bank,900
core/identity,data/profiles,1100
data/inventory,data/warehouse,700
core/orders,core/notify,540
core/notify,external/email,505
data/profiles,data/warehouse,320
core/payments,core/orders,180
support/portal,core/identity,260
support/portal,data/profiles,150
reporting/etl,data/warehouse,480`;

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function wire(): void {
  el.btnTheme.addEventListener('click', toggleTheme);
  el.btnFile.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', () => {
    const file = el.fileInput.files?.[0];
    if (file) void loadFile(file);
    el.fileInput.value = '';
  });

  // Drag and drop
  for (const type of ['dragenter', 'dragover'] as const) {
    el.dropzone.addEventListener(type, (e) => {
      e.preventDefault();
      el.dropzone.classList.add('is-over');
    });
  }
  for (const type of ['dragleave', 'drop'] as const) {
    el.dropzone.addEventListener(type, () => el.dropzone.classList.remove('is-over'));
  }
  el.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) void loadFile(file);
  });

  for (const select of [el.colSource, el.colTarget, el.colValue, el.colGroup]) {
    select.addEventListener('change', onChoiceChanged);
  }
  el.btnBuild.addEventListener('click', build);

  el.viewTabs.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-view]');
    if (!btn) return;
    view = (btn.dataset.view ?? 'network') as ViewId;
    el.viewTabs.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => {
      const on = b === btn;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    draw();
  });

  el.sunDir.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-dir]');
    if (!btn) return;
    sunDir = (btn.dataset.dir ?? 'in') as SunburstDir;
    el.sunDir.querySelectorAll<HTMLElement>('[data-dir]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b === btn));
    });
    draw();
  });

  el.btnSample.addEventListener('click', () => {
    void loadFile(
      new File([SAMPLE], 'sample-correlations.csv', { type: 'text/csv' }),
    );
  });

  el.btnSvg.addEventListener('click', () => {
    if (view === 'analysis') {
      status('Switch to a chart view to export an image', true);
      return;
    }
    const svg = new XMLSerializer().serializeToString(el.canvas);
    download('correlation-map.svg', svg, 'image/svg+xml;charset=utf-8');
    status('SVG exported');
  });

  el.btnCsv.addEventListener('click', () => {
    if (!graph || !analysis) return;
    download('correlation-analysis.csv', analysisToCSV(graph, analysis), 'text/csv;charset=utf-8');
    status('Analysis exported');
  });

  el.btnClear.addEventListener('click', clearAll);

  // Zoom
  el.btnZoomIn.addEventListener('click', () => zoomApi.in());
  el.btnZoomOut.addEventListener('click', () => zoomApi.out());
  el.btnZoomFit.addEventListener('click', () => zoomApi.fit());
  el.btnZoomReset.addEventListener('click', () => {
    // Already at 100%? Then the useful next move is to fit.
    if (Math.abs(zoomApi.scale() - 1) < 0.01) zoomApi.fit();
    else zoomApi.reset();
  });

  // Full screen
  el.btnExpand.addEventListener('click', toggleExpand);
  document.addEventListener('fullscreenchange', afterResize);
  document.addEventListener('webkitfullscreenchange', afterResize);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlayExpanded) {
      e.preventDefault();
      overlayExpanded = false;
      afterResize();
    }
  });

  // Redraw on resize, debounced — the layouts are size-dependent.
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(draw, 220);
  });
}

syncThemeButton();
syncExpandButton();
wire();
