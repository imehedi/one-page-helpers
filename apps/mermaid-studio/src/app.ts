// app.ts — DOM wiring for Mermaid Studio.
// Domain logic lives in core.ts; Mermaid itself is bundled by build.mjs, so
// there is no network dependency at runtime.

import mermaid from 'mermaid';
import {
  Box,
  DARK_PALETTE,
  Delta,
  LIGHT_PALETTE,
  NO_DELTA,
  STARTERS,
  Starter,
  applyTitle,
  clamp01,
  connectorPath,
  detectKind,
  extractTitle,
  parseOffsets,
  parseQuadrantPoints,
  parseTranslate,
  pathEndpoints,
  preflight,
  sanitiseFilename,
  serialiseOffsets,
  setQuadrantPoint,
  sourceStats,
  stableKey,
  themeVariables,
  viewBoxFor,
  warpPath,
  clampZoom,
  fitZoom,
  formatZoom,
  stepZoom,
  structuralKey,
  withTranslate,
  SankeyConfig,
  SankeyFlow,
  SankeyLinkColor,
  SankeyNodeAlignment,
  SANKEY_DEFAULT_HEIGHT,
  SANKEY_DEFAULT_WIDTH,
  clampSankeySize,
  parseSankeyConfig,
  parseSankeyFlows,
  sankeyBalance,
  setSankeyConfig,
  setSankeyFlows,
} from './core';

const SOURCE_KEY = 'mermaidstudio.v1.source';
const TITLE_KEY = 'mermaidstudio.v1.title';
const OFFSETS_KEY = 'mermaidstudio.v1.offsets';
const THEME_KEY = 'slacalc.theme'; // shared across the collection
const RENDER_DEBOUNCE = 320;

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

function $<T extends Element>(sel: string): T {
  const found = document.querySelector(sel);
  if (!found) throw new Error(`Missing element: ${sel}`);
  return found as T;
}

const el = {
  previewPane: $<HTMLElement>('#preview-pane'),
  btnExpand: $<HTMLButtonElement>('#btn-expand'),
  editor: $<HTMLTextAreaElement>('#editor'),
  titleInput: $<HTMLInputElement>('#title-input'),
  editorMeta: $<HTMLElement>('#editor-meta'),
  previewMeta: $<HTMLElement>('#preview-meta'),
  previewFoot: $<HTMLElement>('#preview-foot'),
  stage: $<HTMLElement>('#stage'),
  stageCanvas: $<HTMLElement>('#stage-canvas'),
  btnZoomIn: $<HTMLButtonElement>('#btn-zoom-in'),
  btnZoomOut: $<HTMLButtonElement>('#btn-zoom-out'),
  btnZoomReset: $<HTMLButtonElement>('#btn-zoom-reset'),
  btnZoomFit: $<HTMLButtonElement>('#btn-zoom-fit'),
  starterGrid: $<HTMLElement>('#starter-grid'),
  cheatGrid: $<HTMLElement>('#cheat-grid'),
  status: $<HTMLElement>('#status'),
  btnTheme: $<HTMLButtonElement>('#btn-theme'),
  btnCopy: $<HTMLButtonElement>('#btn-copy'),
  btnMmd: $<HTMLButtonElement>('#btn-mmd'),
  btnSvg: $<HTMLButtonElement>('#btn-svg'),
  btnPng: $<HTMLButtonElement>('#btn-png'),
  btnClear: $<HTMLButtonElement>('#btn-clear'),
  btnResetLayout: $<HTMLButtonElement>('#btn-reset-layout'),
  sankeyBuilder: $<HTMLElement>('#sankey-builder'),
  flowBody: $<HTMLTableSectionElement>('#flow-body'),
  btnAddFlow: $<HTMLButtonElement>('#btn-add-flow'),
  sankeyTotal: $<HTMLElement>('#sankey-total'),
  sankeyBalanceEl: $<HTMLElement>('#sankey-balance'),
  sankeyShowValues: $<HTMLInputElement>('#sankey-show-values'),
  sankeyLinkColor: $<HTMLSelectElement>('#sankey-link-color'),
  sankeyAlignment: $<HTMLSelectElement>('#sankey-alignment'),
  sankeyWidth: $<HTMLInputElement>('#sankey-width'),
  sankeyHeight: $<HTMLInputElement>('#sankey-height'),
  btnSankeyGrow: $<HTMLButtonElement>('#btn-sankey-grow'),
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let renderTimer = 0;
let statusTimer = 0;
let clearArmed = false;
let clearTimer = 0;
let lastSvg = '';
let renderSeq = 0;
let activeStarterId: string | null = null;

/** Browser-only nudges, keyed by a render-stable node or structural key. */
let offsets = new Map<string, Delta>();
let zoom = 1;
/** Once the user picks a zoom, stop re-fitting on every render. */
let userSetZoom = false;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

const ESC: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
}

function status(msg: string, isError = false): void {
  el.status.textContent = msg;
  el.status.classList.toggle('error', isError);
  el.status.classList.add('show');
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => el.status.classList.remove('show'), 3200);
}

function isDark(): boolean {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function readStored(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* storage blocked; the session simply will not persist */
  }
}

// ---------------------------------------------------------------------------
// Mermaid
// ---------------------------------------------------------------------------

type MermaidConfig = Parameters<typeof mermaid.initialize>[0];

function configureMermaid(): void {
  const dark = isDark();
  // Cast once: Mermaid's themeVariables surface is broader and looser than the
  // subset we generate, and pinning to its exact type buys nothing here.
  const config = {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    darkMode: dark,
    themeVariables: themeVariables(dark ? DARK_PALETTE : LIGHT_PALETTE),
    flowchart: { curve: 'basis', htmlLabels: true },
    fontFamily: 'Ubuntu, system-ui, sans-serif',
  } as unknown as MermaidConfig;
  mermaid.initialize(config);
}

function showEmpty(message: string, hint: string): void {
  el.stageCanvas.innerHTML = `<div class="stage-empty"><p>${esc(message)}</p><p class="dim">${esc(hint)}</p></div>`;
  el.previewMeta.textContent = '';
  el.previewFoot.textContent = 'Diagrams follow the page theme.';
  el.previewFoot.classList.remove('is-error');
  nodeRecs = [];
  edgeRecs = [];
  edgeLabelRecs = [];
  quadrantRecs = [];
  lastSvg = '';
}

function showError(message: string, hint?: string): void {
  el.stageCanvas.innerHTML = `<div class="stage-error">
    <p class="err-title">Could not render</p>
    <pre>${esc(message)}</pre>
    ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
  </div>`;
  el.previewMeta.textContent = '';
  el.previewFoot.textContent = 'Last valid diagram kept until the source parses again.';
  el.previewFoot.classList.add('is-error');
}

async function renderDiagram(): Promise<void> {
  window.clearTimeout(renderTimer);
  const source = el.editor.value;

  const issue = preflight(source);
  if (issue) {
    if (source.trim() === '') showEmpty(issue.message, issue.hint ?? '');
    else showError(issue.message, issue.hint);
    return;
  }

  const seq = (renderSeq += 1);
  el.stage.classList.add('stale');

  try {
    const renderId = `d${seq}`;
    const { svg } = await mermaid.render(renderId, source);
    if (seq !== renderSeq) return; // a newer render already won
    el.stageCanvas.innerHTML = svg;
    el.stage.classList.remove('stale');
    lastSvg = svg;

    const kind = detectKind(source);
    el.previewMeta.textContent = kind ? kind.label : '';
    el.previewFoot.classList.remove('is-error');

    // Re-index the fresh SVG, then re-apply nudges so they survive typing.
    const svgEl = el.stageCanvas.querySelector('svg');
    if (svgEl) {
      indexGeometry(svgEl as SVGSVGElement, renderId);
      applyOffsets();
      if (!userSetZoom) zoomToFit(false);
      else applyZoom();
    }
    el.previewFoot.textContent = dragHint(kind?.label ?? null);
    refreshSankeyBuilder();
  } catch (err) {
    if (seq !== renderSeq) return;
    el.stage.classList.remove('stale');
    const message = err instanceof Error ? err.message : String(err);
    showError(message.trim(), 'Fix the highlighted line and it will re-render as you type.');
  }
}

function queueRender(delay = RENDER_DEBOUNCE): void {
  window.clearTimeout(renderTimer);
  renderTimer = window.setTimeout(() => void renderDiagram(), delay);
}

// ---------------------------------------------------------------------------
// Editor bookkeeping
// ---------------------------------------------------------------------------

function updateMeta(): void {
  const stats = sourceStats(el.editor.value);
  el.editorMeta.textContent = `${stats.lines} lines · ${stats.statements} statements`;
}

function persist(): void {
  store(SOURCE_KEY, el.editor.value);
  store(TITLE_KEY, el.titleInput.value);
}

function markActiveStarter(id: string | null): void {
  activeStarterId = id;
  el.starterGrid.querySelectorAll<HTMLElement>('.starter').forEach((card) => {
    card.classList.toggle('is-active', card.dataset.starter === id);
  });
}

function setSource(code: string, starterId: string | null): void {
  el.editor.value = code;
  const title = extractTitle(code);
  if (title) el.titleInput.value = title;
  markActiveStarter(starterId);
  updateMeta();
  persist();
  queueRender(80);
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

function baseName(): string {
  return sanitiseFilename(el.titleInput.value || extractTitle(el.editor.value) || 'diagram');
}

async function copySource(): Promise<void> {
  const text = el.editor.value;
  try {
    await navigator.clipboard.writeText(text);
    status('Source copied to the clipboard');
  } catch {
    el.editor.select();
    status('Select-all applied: press Ctrl/Cmd + C to copy', true);
  }
}

/**
 * Serialise what is actually on screen, not the string Mermaid returned, so
 * that any dragging the user has done is present in the export.
 */
function currentSvg(): string {
  const svgEl = el.stageCanvas.querySelector('svg');
  if (!svgEl) return lastSvg;
  return new XMLSerializer().serializeToString(svgEl);
}

function downloadSvg(): void {
  if (!lastSvg) {
    status('Render a diagram before exporting', true);
    return;
  }
  download(`${baseName()}.svg`, currentSvg(), 'image/svg+xml;charset=utf-8');
  status(offsets.size > 0 ? 'SVG exported, including your adjustments' : 'SVG exported');
}

/**
 * PNG export: rasterise the rendered SVG through an offscreen canvas at 2x.
 * The SVG needs explicit pixel dimensions and a painted background, or the
 * export comes out transparent and, in some browsers, zero-sized.
 */
function downloadPng(): void {
  if (!lastSvg) {
    status('Render a diagram before exporting', true);
    return;
  }
  // Size from the viewBox, not the on-screen rect: the export should not
  // change resolution just because the preview is zoomed in or out.
  const natural = contentSize();
  const svgEl = el.stageCanvas.querySelector('svg');
  const rect = svgEl?.getBoundingClientRect();
  const width = Math.max(1, Math.round(natural?.width || rect?.width || 1200));
  const height = Math.max(1, Math.round(natural?.height || rect?.height || 800));

  const sizedSource = currentSvg().replace(
    /<svg([^>]*)>/,
    (_m, attrs: string) =>
      `<svg${attrs.replace(/\s(width|height)="[^"]*"/g, '')} width="${width}" height="${height}">`,
  );

  const url = URL.createObjectURL(new Blob([sizedSource], { type: 'image/svg+xml;charset=utf-8' }));
  const img = new Image();
  const scale = 2;

  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      URL.revokeObjectURL(url);
      status('PNG export is unavailable in this browser', true);
      return;
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = isDark() ? DARK_PALETTE.bg : LIGHT_PALETTE.bg;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);

    canvas.toBlob((blob) => {
      if (!blob) {
        status('PNG export failed', true);
        return;
      }
      download(`${baseName()}.png`, blob, 'image/png');
      status(
        `PNG exported at ${width * scale} × ${height * scale}${offsets.size > 0 ? ', including your adjustments' : ''}`,
      );
    }, 'image/png');
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    status('PNG export failed', true);
  };
  img.src = url;
}

// ---------------------------------------------------------------------------
// Static content
// ---------------------------------------------------------------------------

function renderStarters(): void {
  el.starterGrid.innerHTML = STARTERS.map(
    (s: Starter) => `<button type="button" class="starter" data-starter="${s.id}">
      <span class="starter-kind">${esc(s.kind)}</span>
      <span class="starter-name">${esc(s.label)}</span>
      <span class="starter-blurb">${esc(s.blurb)}</span>
    </button>`,
  ).join('');
}

const CHEATS: ReadonlyArray<{ title: string; rows: ReadonlyArray<[string, string]> }> = [
  {
    title: 'Flowchart',
    rows: [
      ['flowchart LR', 'direction: TD, TB, LR, RL'],
      ['A[Box]', 'rectangle'],
      ['A(Round)', 'rounded'],
      ['A([Stadium])', 'start or end'],
      ['A[(Store)]', 'database'],
      ['A{Choice}', 'decision'],
      ['A --> B', 'arrow'],
      ['A -.text.-> B', 'dotted, labelled'],
      ['A ==> B', 'thick'],
      ['subgraph name', 'group, closed by end'],
    ],
  },
  {
    title: 'Sequence',
    rows: [
      ['participant A', 'declare, keeps order'],
      ['actor U', 'person'],
      ['A->>B: text', 'call'],
      ['B-->>A: text', 'reply'],
      ['alt / else / end', 'branch'],
      ['loop / end', 'repetition'],
      ['par / and / end', 'parallel'],
      ['Note over A,B', 'annotation'],
      ['autonumber', 'number the messages'],
    ],
  },
  {
    title: 'State and ER',
    rows: [
      ['[*] --> A', 'initial state'],
      ['A --> B: event', 'transition'],
      ['state A { }', 'nested states'],
      ['A ||--o{ B :', 'one to many'],
      ['A }o--o{ B :', 'many to many'],
      ['A ||--|| B :', 'one to one'],
    ],
  },
  {
    title: 'Sankey',
    rows: [
      ['sankey-beta', 'opens the diagram'],
      ['From,To,120', 'one flow per line, no header'],
      ['"A, Inc",B,40', 'quote a name containing a comma'],
      ['showValues: true', 'config: print the numbers'],
      ['linkColor: gradient', 'or source, or target'],
      ['nodeAlignment: justify', 'or center, left, right'],
    ],
  },
  {
    title: 'Everywhere',
    rows: [
      ['---\\ntitle: X\\n---', 'frontmatter title'],
      ['%% comment', 'ignored line'],
      ['<br/>', 'line break in a label'],
      ['"quoted label"', 'label with punctuation'],
      ['classDef name', 'reusable style'],
      ['class A name', 'apply a style'],
    ],
  },
];

function renderCheats(): void {
  el.cheatGrid.innerHTML = CHEATS.map(
    (c) => `<div class="cheat">
      <h3>${esc(c.title)}</h3>
      <dl>${c.rows
        .map(([code, meaning]) => `<dt>${esc(code)}</dt><dd>${esc(meaning)}</dd>`)
        .join('')}</dl>
    </div>`,
  ).join('');
}

// ---------------------------------------------------------------------------
// Dragging
//
// Mermaid has no coordinate syntax for flowcharts, sequence, state, ER or
// mindmaps — dagre and elk decide those positions — so nudges there are
// browser-only: they live in this tab, survive re-renders, and are captured by
// SVG and PNG export so a screenshot shows what you arranged.
//
// quadrantChart is the exception: its points ARE coordinates (`label: [x, y]`,
// 0–1), so dragging one rewrites the source and the change is permanent.
// ---------------------------------------------------------------------------

interface NodeRec {
  el: SVGGraphicsElement;
  key: string;
  baseX: number;
  baseY: number;
  /** Half extents from the node's own bbox, for connector clipping. */
  hw: number;
  hh: number;
}

interface EdgeRec {
  el: SVGPathElement;
  baseD: string;
  startKey: string | null;
  endKey: string | null;
}

interface EdgeLabelRec {
  el: SVGGraphicsElement;
  baseX: number;
  baseY: number;
  startKey: string | null;
  endKey: string | null;
}

interface QuadrantRec {
  el: SVGGraphicsElement;
  label: string;
  cx: number;
  cy: number;
}

/**
 * Free-form movable element, for the diagram types Mermaid does not build out
 * of nodes — sequence, journey, gantt, pie, timeline. These carry no ids, so
 * they are keyed by their position in the tree.
 */
interface FreeRec {
  el: SVGGraphicsElement;
  key: string;
  baseTransform: string | null;
}

let nodeRecs: NodeRec[] = [];
let edgeRecs: EdgeRec[] = [];
let edgeLabelRecs: EdgeLabelRec[] = [];
let quadrantRecs: QuadrantRec[] = [];
let freeRecs: FreeRec[] = [];
/** Plot area of a quadrant chart in SVG units: [x0, x1, y0(top), y1(bottom)]. */
let quadrantBox: { x0: number; x1: number; y0: number; y1: number } | null = null;
/** Mermaid's own viewBox, so it can be restored and grown from. */
let baseViewBox: { x: number; y: number; width: number; height: number } | null = null;

const NODE_SELECTOR = 'g.node, g.statediagram-state, g.mindmap-node, g.classGroup, g.er.entityBox';
/** Leaf shapes a user might grab in a diagram with no node groups. */
const FREE_LEAF_SELECTOR = 'rect, circle, ellipse, polygon, text, image, line, path';
/** Groups larger than this are containers, not a single movable thing. */
const TIGHT_GROUP_MAX = 6;

/**
 * The element a drag should actually move: climb out of a leaf into its tight
 * wrapper group (a sequence actor is a <g> holding a rect and its label), but
 * stop before reaching a container of many unrelated shapes.
 */
function grabUnit(target: Element, root: Element): SVGGraphicsElement | null {
  let node: Element = target;
  while (
    node.parentElement &&
    node.parentElement !== root &&
    node.parentElement.tagName.toLowerCase() === 'g' &&
    node.parentElement.children.length <= TIGHT_GROUP_MAX
  ) {
    node = node.parentElement;
  }
  if (node === root || !(node instanceof SVGElement)) return null;
  return node as SVGGraphicsElement;
}

/** Position-in-tree key, stable while the diagram structure is unchanged. */
function keyForElement(node: Element, root: Element): string {
  const path: Array<{ tag: string; index: number }> = [];
  let current: Element | null = node;
  while (current && current !== root) {
    const parent: Element | null = current.parentElement;
    if (!parent) break;
    const index = [...parent.children].indexOf(current);
    path.unshift({ tag: current.tagName.toLowerCase(), index });
    current = parent;
  }
  return `free/${structuralKey(path)}`;
}
const EDGE_SELECTOR =
  'path.flowchart-link, path.transition, path.relationshipLine, .edgePath path, g.edgePaths path';

function offsetOf(key: string | null): Delta {
  return (key !== null ? offsets.get(key) : undefined) ?? NO_DELTA;
}

function nearestNodeKey(point: { x: number; y: number }): string | null {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const rec of nodeRecs) {
    const dist = (rec.baseX - point.x) ** 2 + (rec.baseY - point.y) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = rec.key;
    }
  }
  return best;
}

/** Read the current SVG geometry so drags can be recomputed from originals. */
function indexGeometry(svg: SVGSVGElement, renderId: string): void {
  nodeRecs = [];
  edgeRecs = [];
  edgeLabelRecs = [];
  quadrantRecs = [];
  freeRecs = [];
  quadrantBox = null;
  baseViewBox = null;

  const vb = svg.getAttribute('viewBox');
  if (vb) {
    const [x, y, width, height] = vb.split(/[\s,]+/).map(Number);
    if ([x, y, width, height].every((n) => Number.isFinite(n)) && width !== undefined && height !== undefined) {
      baseViewBox = { x: x ?? 0, y: y ?? 0, width, height };
    }
  }
  // Mermaid pins an inline max-width, which leaves the pane half empty. Give
  // the drawing its natural size instead and let zoom do the scaling.
  svg.removeAttribute('height');
  setNaturalSize(svg);

  svg.querySelectorAll<SVGGraphicsElement>(NODE_SELECTOR).forEach((node, i) => {
    const at = parseTranslate(node.getAttribute('transform'));
    if (!at) return;
    const key = stableKey(node.getAttribute('id'), renderId) ?? `node-${i}`;
    node.classList.add('is-draggable');
    let hw = 40;
    let hh = 20;
    try {
      const bb = node.getBBox();
      if (bb.width > 0 && bb.height > 0) {
        hw = bb.width / 2;
        hh = bb.height / 2;
      }
    } catch {
      /* no layout available (headless): fall back to the defaults above */
    }
    nodeRecs.push({ el: node, key, baseX: at.x, baseY: at.y, hw, hh });
  });

  svg.querySelectorAll<SVGPathElement>(EDGE_SELECTOR).forEach((el) => {
    const d = el.getAttribute('d');
    if (!d) return;
    const ends = pathEndpoints(d);
    if (!ends) return;
    edgeRecs.push({
      el,
      baseD: d,
      startKey: nearestNodeKey(ends.start),
      endKey: nearestNodeKey(ends.end),
    });
  });

  // Edge labels sit near the middle of their edge; match by proximity so they
  // travel with the edge rather than being left behind.
  svg.querySelectorAll<SVGGraphicsElement>('g.edgeLabel, g.edgeLabels > g').forEach((el) => {
    const at = parseTranslate(el.getAttribute('transform'));
    if (!at) return;
    let best: EdgeRec | null = null;
    let bestDist = Infinity;
    for (const edge of edgeRecs) {
      const ends = pathEndpoints(edge.baseD);
      if (!ends) continue;
      const mx = (ends.start.x + ends.end.x) / 2;
      const my = (ends.start.y + ends.end.y) / 2;
      const dist = (mx - at.x) ** 2 + (my - at.y) ** 2;
      if (dist < bestDist) {
        bestDist = dist;
        best = edge;
      }
    }
    edgeLabelRecs.push({
      el,
      baseX: at.x,
      baseY: at.y,
      startKey: best?.startKey ?? null,
      endKey: best?.endKey ?? null,
    });
  });

  // No node groups: fall back to free-form dragging so sequence, journey,
  // gantt, pie and timeline diagrams can still be arranged for a screenshot.
  if (nodeRecs.length === 0) {
    const seen = new Set<Element>();
    svg.querySelectorAll<SVGGraphicsElement>(FREE_LEAF_SELECTOR).forEach((leaf) => {
      if (leaf.closest('defs, marker, .stage-empty, .stage-error')) return;
      const unit = grabUnit(leaf, svg);
      if (!unit || seen.has(unit)) return;
      seen.add(unit);
      unit.classList.add('is-draggable');
      freeRecs.push({
        el: unit,
        key: keyForElement(unit, svg),
        baseTransform: unit.getAttribute('transform'),
      });
    });
  }

  // Quadrant charts: index the points and the plot area they are mapped into.
  const points = svg.querySelectorAll<SVGGraphicsElement>('g.data-point');
  if (points.length > 0) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    svg.querySelectorAll<SVGRectElement>('g.quadrant rect').forEach((r) => {
      const x = Number(r.getAttribute('x'));
      const y = Number(r.getAttribute('y'));
      const w = Number(r.getAttribute('width'));
      const h = Number(r.getAttribute('height'));
      if (![x, y, w, h].every(Number.isFinite)) return;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + w);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + h);
    });
    if (Number.isFinite(x0) && x1 > x0 && y1 > y0) quadrantBox = { x0, x1, y0, y1 };

    points.forEach((el) => {
      const circle = el.querySelector('circle');
      const text = el.querySelector('text');
      const label = text?.textContent?.trim() ?? '';
      if (!circle || label === '') return;
      el.classList.add('is-draggable');
      quadrantRecs.push({
        el,
        label,
        cx: Number(circle.getAttribute('cx')),
        cy: Number(circle.getAttribute('cy')),
      });
    });
  }
}

function moved(key: string | null): boolean {
  const d = offsetOf(key);
  return d.dx !== 0 || d.dy !== 0;
}

function boxFor(key: string | null): Box | null {
  const rec = nodeRecs.find((r) => r.key === key);
  if (!rec) return null;
  const d = offsetOf(rec.key);
  return { cx: rec.baseX + d.dx, cy: rec.baseY + d.dy, hw: rec.hw, hh: rec.hh };
}

/**
 * Re-apply every offset from the original geometry (idempotent).
 *
 * Untouched edges keep Mermaid's own routing. Once either end has moved, the
 * edge is redrawn as a straight border-to-border connector: warping the
 * original curve distorts it into S-bends, which is what "malformed" looks
 * like on screen.
 */
function applyOffsets(): void {
  for (const rec of nodeRecs) {
    const d = offsetOf(rec.key);
    rec.el.setAttribute('transform', `translate(${rec.baseX + d.dx}, ${rec.baseY + d.dy})`);
    rec.el.classList.toggle('is-moved', d.dx !== 0 || d.dy !== 0);
  }

  for (const rec of edgeRecs) {
    if (!moved(rec.startKey) && !moved(rec.endKey)) {
      rec.el.setAttribute('d', rec.baseD);
      rec.el.classList.remove('is-rerouted');
      continue;
    }
    const from = boxFor(rec.startKey);
    const to = boxFor(rec.endKey);
    if (from && to) {
      rec.el.setAttribute('d', connectorPath(from, to));
      rec.el.classList.add('is-rerouted');
    } else {
      // One end is not a node we track: fall back to shifting the whole path.
      rec.el.setAttribute('d', warpPath(rec.baseD, offsetOf(rec.startKey), offsetOf(rec.endKey)));
    }
  }

  for (const rec of edgeLabelRecs) {
    const from = boxFor(rec.startKey);
    const to = boxFor(rec.endKey);
    if (from && to && (moved(rec.startKey) || moved(rec.endKey))) {
      rec.el.setAttribute('transform', `translate(${(from.cx + to.cx) / 2}, ${(from.cy + to.cy) / 2})`);
    } else {
      rec.el.setAttribute('transform', `translate(${rec.baseX}, ${rec.baseY})`);
    }
  }

  for (const rec of freeRecs) {
    const d = offsetOf(rec.key);
    if (d.dx === 0 && d.dy === 0) {
      if (rec.baseTransform === null) rec.el.removeAttribute('transform');
      else rec.el.setAttribute('transform', rec.baseTransform);
      rec.el.classList.remove('is-moved');
    } else {
      rec.el.setAttribute('transform', withTranslate(rec.baseTransform, d.dx, d.dy));
      rec.el.classList.add('is-moved');
    }
  }

  growViewBox();
  el.btnResetLayout.hidden = offsets.size === 0;
}

/**
 * Widen the viewBox so a node dragged past the original bounds is still drawn.
 * Without this the diagram is simply clipped at the old edge.
 */
function growViewBox(): void {
  const svg = el.stageCanvas.querySelector('svg');
  if (!svg || !baseViewBox) return;
  if (offsets.size === 0) {
    svg.setAttribute('viewBox', `${baseViewBox.x} ${baseViewBox.y} ${baseViewBox.width} ${baseViewBox.height}`);
    return;
  }
  const boxes: Box[] = [];
  for (const rec of nodeRecs) {
    const d = offsetOf(rec.key);
    boxes.push({ cx: rec.baseX + d.dx, cy: rec.baseY + d.dy, hw: rec.hw, hh: rec.hh });
  }
  svg.setAttribute('viewBox', viewBoxFor(boxes, baseViewBox));
}

function persistOffsets(): void {
  store(OFFSETS_KEY, serialiseOffsets(offsets));
}

/** SVG user units per CSS pixel, so pointer deltas map onto the drawing. */
function svgScale(svg: SVGSVGElement): number {
  const rect = svg.getBoundingClientRect();
  const vb = svg.viewBox?.baseVal;
  if (!vb || vb.width === 0 || rect.width === 0) return 1;
  return vb.width / rect.width;
}

interface DragState {
  kind: 'node' | 'quadrant' | 'free' | 'pan';
  key: string;
  startX: number;
  startY: number;
  originDx: number;
  originDy: number;
  scale: number;
  moved: boolean;
  rec?: QuadrantRec;
}

let drag: DragState | null = null;

function onPointerDown(e: PointerEvent): void {
  const svg = el.stageCanvas.querySelector('svg');
  if (!svg) return;
  const target = e.target as Element | null;
  if (!target) return;

  const point = target.closest<SVGGraphicsElement>('g.data-point');
  const node = target.closest<SVGGraphicsElement>(NODE_SELECTOR);
  const scale = svgScale(svg as SVGSVGElement);

  if (point) {
    const rec = quadrantRecs.find((r) => r.el === point);
    if (!rec || !quadrantBox) return;
    drag = {
      kind: 'quadrant',
      key: rec.label,
      startX: e.clientX,
      startY: e.clientY,
      originDx: 0,
      originDy: 0,
      scale,
      moved: false,
      rec,
    };
  } else if (node) {
    const rec = nodeRecs.find((r) => r.el === node);
    if (!rec) return;
    const current = offsetOf(rec.key);
    drag = {
      kind: 'node',
      key: rec.key,
      startX: e.clientX,
      startY: e.clientY,
      originDx: current.dx,
      originDy: current.dy,
      scale,
      moved: false,
    };
  } else if (freeRecs.length > 0) {
    // Free-form: move whatever was grabbed, or its tight wrapper group.
    const unit = grabUnit(target, svg);
    const rec = unit ? freeRecs.find((r) => r.el === unit) : undefined;
    if (!rec) return;
    const current = offsetOf(rec.key);
    drag = {
      kind: 'free',
      key: rec.key,
      startX: e.clientX,
      startY: e.clientY,
      originDx: current.dx,
      originDy: current.dy,
      scale,
      moved: false,
    };
  } else {
    // Nothing grabbable under the pointer: pan the canvas instead, which is
    // what you want once the diagram is larger than the pane.
    drag = {
      kind: 'pan',
      key: '',
      startX: e.clientX,
      startY: e.clientY,
      originDx: el.stage.scrollLeft,
      originDy: el.stage.scrollTop,
      scale: 1,
      moved: false,
    };
    el.stage.classList.add('is-panning');
  }

  (target as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture?.(e.pointerId);
  el.stage.classList.add('is-dragging');
  e.preventDefault();
}

function onPointerMove(e: PointerEvent): void {
  if (!drag) return;

  if (drag.kind === 'pan') {
    // Pan works in screen pixels, not diagram units.
    el.stage.scrollLeft = drag.originDx - (e.clientX - drag.startX);
    el.stage.scrollTop = drag.originDy - (e.clientY - drag.startY);
    drag.moved = true;
    return;
  }

  const dx = (e.clientX - drag.startX) * drag.scale;
  const dy = (e.clientY - drag.startY) * drag.scale;
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 1) return;
  drag.moved = true;

  if (drag.kind === 'node' || drag.kind === 'free') {
    offsets.set(drag.key, { dx: drag.originDx + dx, dy: drag.originDy + dy });
    applyOffsets();
  } else if (drag.rec) {
    drag.rec.el.setAttribute('transform', `translate(${dx}, ${dy})`);
  }
}

function onPointerUp(): void {
  if (!drag) return;
  const finished = drag;
  drag = null;
  el.stage.classList.remove('is-dragging', 'is-panning');
  if (!finished.moved || finished.kind === 'pan') return;

  if (finished.kind === 'node' || finished.kind === 'free') {
    persistOffsets();
    status('Moved in this browser only — export or screenshot to keep it');
    return;
  }

  // Quadrant: turn the drop position back into source coordinates.
  const rec = finished.rec;
  if (!rec || !quadrantBox) return;
  const at = parseTranslate(rec.el.getAttribute('transform')) ?? { x: 0, y: 0 };
  const px = rec.cx + at.x;
  const py = rec.cy + at.y;
  const x = clamp01((px - quadrantBox.x0) / (quadrantBox.x1 - quadrantBox.x0));
  const y = clamp01((quadrantBox.y1 - py) / (quadrantBox.y1 - quadrantBox.y0));

  const next = setQuadrantPoint(el.editor.value, rec.label, x, y);
  if (next === el.editor.value) {
    rec.el.removeAttribute('transform');
    status(`Could not find "${rec.label}" in the source`, true);
    return;
  }
  el.editor.value = next;
  el.titleInput.value = extractTitle(next) ?? el.titleInput.value;
  updateMeta();
  persist();
  void renderDiagram();
  status(`${rec.label} → [${x.toFixed(2)}, ${y.toFixed(2)}] written to the source`);
}

function resetLayout(): void {
  offsets.clear();
  persistOffsets();
  applyOffsets();
  status('Layout nudges cleared');
}

/** Describe the current drag capability under the preview. */
function dragHint(kind: string | null): string {
  if (quadrantRecs.length > 0) {
    return 'Drag a point: quadrant charts store coordinates, so the source updates.';
  }
  if (nodeRecs.length > 0) {
    return `Drag to nudge${kind ? ` this ${kind.toLowerCase()}` : ''} — Mermaid has no coordinate syntax here, so moves stay in this browser and are included in exports.`;
  }
  if (freeRecs.length > 0) {
    return `Free-form: drag any part of this ${kind ? kind.toLowerCase() : 'diagram'} — Mermaid cannot position these, so moves stay in this browser and are included in exports. Drag empty space to pan; drag the bottom edge to make this taller.`;
  }
  return 'Drag empty space to pan. Drag the bottom edge of this panel to make it taller.';
}

// ---------------------------------------------------------------------------
// Zoom
// ---------------------------------------------------------------------------

/**
 * Zoom scales a wrapper around the SVG rather than the SVG itself, so the
 * drawing keeps its natural pixel size and the stage simply scrolls. Pointer
 * deltas stay correct because the scale is derived from the rendered rect,
 * which already includes the zoom.
 */
function applyZoom(): void {
  zoom = clampZoom(zoom);
  el.stageCanvas.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
  el.btnZoomReset.textContent = formatZoom(zoom);
  el.btnZoomReset.setAttribute('aria-label', `Zoom: ${formatZoom(zoom)}`);
}

function setZoom(next: number, announce = true): void {
  const before = zoom;
  zoom = clampZoom(next);
  applyZoom();
  if (announce && Math.abs(before - zoom) > 1e-6) status(`Zoom ${formatZoom(zoom)}`);
}

/** Natural size of the drawing, from its viewBox. */
function contentSize(): { width: number; height: number } | null {
  const svg = el.stageCanvas.querySelector('svg');
  if (!svg) return null;
  const vb = svg.getAttribute('viewBox');
  if (!vb) return null;
  const [, , width, height] = vb.split(/[\s,]+/).map(Number);
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  return { width, height };
}

function zoomToFit(announce = true): void {
  const content = contentSize();
  if (!content) return;
  const pad = 32;
  const viewport = {
    width: Math.max(1, el.stage.clientWidth - pad),
    height: Math.max(1, el.stage.clientHeight - pad),
  };
  zoom = fitZoom(content, viewport);
  applyZoom();
  if (announce) status(`Fit to pane (${formatZoom(zoom)})`);
}

/** Size the SVG to its viewBox so zoom has a natural 100% to work from. */
function setNaturalSize(svg: SVGSVGElement): void {
  const vb = svg.getAttribute('viewBox');
  if (!vb) return;
  const [, , width, height] = vb.split(/[\s,]+/).map(Number);
  if (!width || !height) return;
  svg.style.width = `${width}px`;
  svg.style.height = `${height}px`;
  svg.style.maxWidth = 'none';
}

// ---------------------------------------------------------------------------
// Expanded preview
// ---------------------------------------------------------------------------

/**
 * Full screen for the preview. Native Fullscreen API where available — it hides
 * the browser chrome too — with a fixed overlay as the fallback for browsers
 * that lack it or refuse the request (it needs a user gesture and can be
 * blocked by permissions policy, e.g. inside a sandboxed iframe).
 */
let overlayExpanded = false;

function nativeFullscreenElement(): Element | null {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function isExpanded(): boolean {
  return overlayExpanded || nativeFullscreenElement() === el.previewPane;
}

function syncExpandButton(): void {
  const expanded = isExpanded();
  el.previewPane.classList.toggle('is-expanded', overlayExpanded);
  el.btnExpand.classList.toggle('is-expanded', expanded);
  document.body.classList.toggle('has-expanded-preview', expanded);
  el.btnExpand.setAttribute('aria-pressed', String(expanded));
  el.btnExpand.setAttribute(
    'aria-label',
    expanded ? 'Return the preview to the page' : 'Expand the preview to full screen',
  );
  el.btnExpand.title = expanded ? 'Exit full screen' : 'Full screen';
}

function enterOverlay(): void {
  overlayExpanded = true;
  syncExpandButton();
  status('Full screen. Press Escape to return.');
}

function exitOverlay(): void {
  overlayExpanded = false;
  syncExpandButton();
}

function toggleExpand(): void {
  if (isExpanded()) {
    if (overlayExpanded) exitOverlay();
    const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> };
    if (nativeFullscreenElement() === el.previewPane) {
      void (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.() ?? Promise.resolve()).catch(
        () => undefined,
      );
    }
    return;
  }

  const pane = el.previewPane as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
  const request = pane.requestFullscreen?.bind(pane) ?? pane.webkitRequestFullscreen?.bind(pane);
  if (!request) {
    enterOverlay();
    return;
  }
  Promise.resolve(request())
    .then(syncExpandButton)
    .catch(enterOverlay); // blocked or unsupported: fall back to the overlay
}

// ---------------------------------------------------------------------------
// Sankey builder
//
// Sankey data lives in the syntax as `source,target,value`, so unlike a
// flowchart this can be built and tuned structurally: every edit here rewrites
// the source, and the source stays the single record of the diagram.
// ---------------------------------------------------------------------------

function isSankey(): boolean {
  return detectKind(el.editor.value)?.id === 'sankey';
}

function applySource(next: string, message?: string): void {
  if (next === el.editor.value) return;
  el.editor.value = next;
  el.titleInput.value = extractTitle(next) ?? el.titleInput.value;
  updateMeta();
  persist();
  queueRender(60);
  if (message) status(message);
}

function fmtValue(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

function renderFlowRows(flows: readonly SankeyFlow[]): void {
  el.flowBody.innerHTML = flows
    .map(
      (f, i) => `<tr data-flow="${i}">
      <td><input type="text" class="flow-src" value="${esc(f.source)}" aria-label="Flow ${i + 1} from"></td>
      <td><input type="text" class="flow-tgt" value="${esc(f.target)}" aria-label="Flow ${i + 1} to"></td>
      <td class="num"><input type="number" class="flow-val" step="any" min="0" value="${f.value}" aria-label="Flow ${i + 1} value"></td>
      <td class="row-actions"><button type="button" class="link danger" data-remove="${i}" aria-label="Remove flow ${i + 1}">Remove</button></td>
    </tr>`,
    )
    .join('');
}

function renderBalance(flows: readonly SankeyFlow[]): void {
  const rows = sankeyBalance(flows);
  if (rows.length === 0) {
    el.sankeyBalanceEl.innerHTML = '';
    return;
  }
  const leaks = rows.filter((r) => r.kind === 'through' && Math.abs(r.net) > 1e-9);
  const cells = rows
    .map((r) => {
      const leak = r.kind === 'through' && Math.abs(r.net) > 1e-9;
      const detail =
        r.kind === 'source'
          ? `out ${fmtValue(r.outflow)}`
          : r.kind === 'sink'
            ? `in ${fmtValue(r.inflow)}`
            : `in ${fmtValue(r.inflow)} · out ${fmtValue(r.outflow)}`;
      return `<span class="bal${leak ? ' is-leak' : ''}" title="${leak ? `Unbalanced by ${fmtValue(r.net)}` : ''}">
        <b>${esc(r.node)}</b> ${detail}${leak ? ` <em>(${r.net > 0 ? '+' : ''}${fmtValue(r.net)})</em>` : ''}
      </span>`;
    })
    .join('');

  const note =
    leaks.length === 0
      ? 'Every intermediate node balances.'
      : `${leaks.length} node${leaks.length === 1 ? '' : 's'} where flow in and out differ — usually a data slip, occasionally deliberate.`;

  el.sankeyBalanceEl.innerHTML = `<p class="bal-note">${esc(note)}</p><div class="bal-list">${cells}</div>`;
}

function refreshSankeyBuilder(): void {
  const sankey = isSankey();
  el.sankeyBuilder.hidden = !sankey;
  if (!sankey) return;

  const source = el.editor.value;
  const flows = parseSankeyFlows(source);
  renderFlowRows(flows);
  renderBalance(flows);

  const total = flows.reduce((sum, f) => sum + f.value, 0);
  el.sankeyTotal.textContent = `${flows.length} flow${flows.length === 1 ? '' : 's'} · total ${fmtValue(total)}`;

  const config = parseSankeyConfig(source);
  el.sankeyShowValues.checked = config.showValues ?? false;
  el.sankeyLinkColor.value = config.linkColor ?? 'gradient';
  el.sankeyAlignment.value = config.nodeAlignment ?? 'justify';
  // Only overwrite the size boxes when they are not being typed into.
  if (document.activeElement !== el.sankeyWidth) {
    el.sankeyWidth.value = String(config.width ?? SANKEY_DEFAULT_WIDTH);
  }
  if (document.activeElement !== el.sankeyHeight) {
    el.sankeyHeight.value = String(config.height ?? SANKEY_DEFAULT_HEIGHT);
  }
}

function currentFlows(): SankeyFlow[] {
  return parseSankeyFlows(el.editor.value);
}

function writeFlows(flows: readonly SankeyFlow[], message?: string): void {
  applySource(setSankeyFlows(el.editor.value, flows), message);
  renderBalance(flows);
  const total = flows.reduce((sum, f) => sum + f.value, 0);
  el.sankeyTotal.textContent = `${flows.length} flow${flows.length === 1 ? '' : 's'} · total ${fmtValue(total)}`;
}

function writeSankeyConfig(patch: SankeyConfig): void {
  // setSankeyConfig merges the patch over the existing config for us.
  applySource(setSankeyConfig(el.editor.value, patch));
}

function wireSankeyBuilder(): void {
  // Text and value edits: rewrite the row in place, keeping focus usable.
  el.flowBody.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    const row = input.closest<HTMLElement>('[data-flow]');
    if (!row) return;
    const index = Number(row.dataset.flow);
    const flows = currentFlows();
    const flow = flows[index];
    if (!flow) return;

    if (input.classList.contains('flow-src')) flow.source = input.value;
    else if (input.classList.contains('flow-tgt')) flow.target = input.value;
    else if (input.classList.contains('flow-val')) {
      const v = Number(input.value);
      if (!Number.isFinite(v) || v < 0) return; // ignore mid-typing rubbish
      flow.value = v;
    } else return;

    // An empty name would drop the row from the source and steal focus.
    if (flow.source.trim() === '' || flow.target.trim() === '') return;
    writeFlows(flows);
  });

  el.flowBody.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-remove]');
    if (!btn) return;
    const index = Number(btn.dataset.remove);
    const flows = currentFlows();
    if (index < 0 || index >= flows.length) return;
    const [removed] = flows.splice(index, 1);
    writeFlows(flows, removed ? `Removed ${removed.source} → ${removed.target}` : 'Flow removed');
    refreshSankeyBuilder();
  });

  el.btnAddFlow.addEventListener('click', () => {
    const flows = currentFlows();
    const last = flows[flows.length - 1];
    flows.push({ source: last?.target ?? 'Source', target: 'Target', value: 10 });
    writeFlows(flows, 'Flow added');
    refreshSankeyBuilder();
    const inputs = el.flowBody.querySelectorAll<HTMLInputElement>('tr:last-child .flow-tgt');
    inputs[0]?.focus();
    inputs[0]?.select();
  });

  el.sankeyShowValues.addEventListener('change', () =>
    writeSankeyConfig({ showValues: el.sankeyShowValues.checked }),
  );
  el.sankeyLinkColor.addEventListener('change', () =>
    writeSankeyConfig({ linkColor: el.sankeyLinkColor.value as SankeyLinkColor }),
  );
  el.sankeyAlignment.addEventListener('change', () =>
    writeSankeyConfig({ nodeAlignment: el.sankeyAlignment.value as SankeyNodeAlignment }),
  );

  // Canvas size. Mermaid lays the sankey out inside these bounds, so widening
  // it spreads the columns rather than just scaling the picture up.
  const commitSize = (): void => {
    writeSankeyConfig({
      width: clampSankeySize(Number(el.sankeyWidth.value), SANKEY_DEFAULT_WIDTH),
      height: clampSankeySize(Number(el.sankeyHeight.value), SANKEY_DEFAULT_HEIGHT),
    });
  };
  el.sankeyWidth.addEventListener('change', commitSize);
  el.sankeyHeight.addEventListener('change', commitSize);

  el.btnSankeyGrow.addEventListener('click', () => {
    const config = parseSankeyConfig(el.editor.value);
    const width = clampSankeySize((config.width ?? SANKEY_DEFAULT_WIDTH) + 200, SANKEY_DEFAULT_WIDTH);
    const height = clampSankeySize((config.height ?? SANKEY_DEFAULT_HEIGHT) + 100, SANKEY_DEFAULT_HEIGHT);
    el.sankeyWidth.value = String(width);
    el.sankeyHeight.value = String(height);
    writeSankeyConfig({ width, height });
    status(`Canvas ${width} × ${height}`);
  });
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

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
  configureMermaid();
  queueRender(0); // re-render so the diagram follows the page
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function clearSource(): void {
  if (!clearArmed) {
    clearArmed = true;
    el.btnClear.textContent = 'Confirm clear';
    el.btnClear.classList.add('armed');
    window.clearTimeout(clearTimer);
    clearTimer = window.setTimeout(() => {
      clearArmed = false;
      el.btnClear.textContent = 'Clear';
      el.btnClear.classList.remove('armed');
    }, 3500);
    return;
  }
  window.clearTimeout(clearTimer);
  clearArmed = false;
  el.btnClear.textContent = 'Clear';
  el.btnClear.classList.remove('armed');
  el.editor.value = '';
  el.titleInput.value = '';
  markActiveStarter(null);
  updateMeta();
  persist();
  void renderDiagram();
  status('Editor cleared');
}

function wireEvents(): void {
  el.editor.addEventListener('input', () => {
    updateMeta();
    persist();
    if (activeStarterId !== null) markActiveStarter(null);
    queueRender();
    // Keep the builder in step with hand edits, without waiting for a render.
    if (isSankey()) refreshSankeyBuilder();
    else el.sankeyBuilder.hidden = true;
  });

  el.editor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void renderDiagram();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: start, selectionEnd: end, value } = el.editor;
      el.editor.value = `${value.slice(0, start)}    ${value.slice(end)}`;
      el.editor.selectionStart = el.editor.selectionEnd = start + 4;
      updateMeta();
      persist();
      queueRender();
    }
  });

  el.titleInput.addEventListener('input', () => {
    el.editor.value = applyTitle(el.editor.value, el.titleInput.value);
    updateMeta();
    persist();
    queueRender();
  });

  el.starterGrid.addEventListener('click', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-starter]');
    if (!card) return;
    const starter = STARTERS.find((s) => s.id === card.dataset.starter);
    if (!starter) return;
    setSource(starter.code, starter.id);
    status(`Loaded the ${starter.label.toLowerCase()} starter`);
  });

  // Dragging. Pointer events cover mouse, trackpad, touch and pen alike.
  el.stage.addEventListener('pointerdown', onPointerDown);
  el.stage.addEventListener('pointermove', onPointerMove);
  el.stage.addEventListener('pointerup', onPointerUp);
  el.stage.addEventListener('pointercancel', onPointerUp);
  el.stage.addEventListener('pointerleave', onPointerUp);
  el.btnResetLayout.addEventListener('click', resetLayout);

  // Zoom
  el.btnZoomIn.addEventListener('click', () => {
    userSetZoom = true;
    setZoom(stepZoom(zoom, 1));
  });
  el.btnZoomOut.addEventListener('click', () => {
    userSetZoom = true;
    setZoom(stepZoom(zoom, -1));
  });
  el.btnZoomReset.addEventListener('click', () => {
    userSetZoom = true;
    // Already at 100%? Then the useful next move is to fit.
    if (Math.abs(zoom - 1) < 1e-6) zoomToFit();
    else setZoom(1);
  });
  el.btnZoomFit.addEventListener('click', () => {
    userSetZoom = true;
    zoomToFit();
  });
  // Ctrl/Cmd + wheel is the conventional zoom gesture; plain wheel still scrolls.
  el.stage.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      userSetZoom = true;
      setZoom(stepZoom(zoom, e.deltaY < 0 ? 1 : -1), false);
    },
    { passive: false },
  );

  el.btnExpand.addEventListener('click', toggleExpand);
  document.addEventListener('fullscreenchange', syncExpandButton);
  document.addEventListener('webkitfullscreenchange', syncExpandButton);

  // Escape closes the overlay; native fullscreen handles its own Escape.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlayExpanded) {
      e.preventDefault();
      exitOverlay();
    }
  });

  el.btnTheme.addEventListener('click', toggleTheme);
  el.btnCopy.addEventListener('click', () => void copySource());
  el.btnMmd.addEventListener('click', () => {
    download(`${baseName()}.mmd`, el.editor.value, 'text/plain;charset=utf-8');
    status('Mermaid source exported');
  });
  el.btnSvg.addEventListener('click', downloadSvg);
  el.btnPng.addEventListener('click', downloadPng);
  el.btnClear.addEventListener('click', clearSource);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

renderStarters();
renderCheats();
syncThemeButton();
syncExpandButton();
configureMermaid();
wireEvents();
wireSankeyBuilder();

const savedOffsets = readStored(OFFSETS_KEY);
if (savedOffsets) offsets = parseOffsets(savedOffsets);
el.btnResetLayout.hidden = offsets.size === 0;

const savedSource = readStored(SOURCE_KEY);
const savedTitle = readStored(TITLE_KEY);
if (savedSource !== null && savedSource !== '') {
  el.editor.value = savedSource;
  el.titleInput.value = savedTitle ?? extractTitle(savedSource) ?? '';
  updateMeta();
  void renderDiagram();
} else {
  const first = STARTERS[0];
  if (first) setSource(first.code, first.id);
  else updateMeta();
}
