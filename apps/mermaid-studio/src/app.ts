// app.ts — DOM wiring for Mermaid Studio.
// Domain logic lives in core.ts; Mermaid itself is bundled by build.mjs, so
// there is no network dependency at runtime.

import mermaid from 'mermaid';
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  STARTERS,
  Starter,
  applyTitle,
  detectKind,
  extractTitle,
  preflight,
  sanitiseFilename,
  sourceStats,
  themeVariables,
} from './core';

const SOURCE_KEY = 'mermaidstudio.v1.source';
const TITLE_KEY = 'mermaidstudio.v1.title';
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
  starterGrid: $<HTMLElement>('#starter-grid'),
  cheatGrid: $<HTMLElement>('#cheat-grid'),
  status: $<HTMLElement>('#status'),
  btnTheme: $<HTMLButtonElement>('#btn-theme'),
  btnCopy: $<HTMLButtonElement>('#btn-copy'),
  btnMmd: $<HTMLButtonElement>('#btn-mmd'),
  btnSvg: $<HTMLButtonElement>('#btn-svg'),
  btnPng: $<HTMLButtonElement>('#btn-png'),
  btnClear: $<HTMLButtonElement>('#btn-clear'),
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
  el.stage.innerHTML = `<div class="stage-empty"><p>${esc(message)}</p><p class="dim">${esc(hint)}</p></div>`;
  el.previewMeta.textContent = '';
  el.previewFoot.textContent = 'Diagrams follow the page theme.';
  el.previewFoot.classList.remove('is-error');
  lastSvg = '';
}

function showError(message: string, hint?: string): void {
  el.stage.innerHTML = `<div class="stage-error">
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
    const { svg } = await mermaid.render(`d${seq}`, source);
    if (seq !== renderSeq) return; // a newer render already won
    el.stage.innerHTML = svg;
    el.stage.classList.remove('stale');
    lastSvg = svg;

    const kind = detectKind(source);
    el.previewMeta.textContent = kind ? kind.label : '';
    el.previewFoot.textContent = 'Diagrams follow the page theme.';
    el.previewFoot.classList.remove('is-error');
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

function downloadSvg(): void {
  if (!lastSvg) {
    status('Render a diagram before exporting', true);
    return;
  }
  download(`${baseName()}.svg`, lastSvg, 'image/svg+xml;charset=utf-8');
  status('SVG exported');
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
  const svgEl = el.stage.querySelector('svg');
  const rect = svgEl?.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect?.width || 1200));
  const height = Math.max(1, Math.round(rect?.height || 800));

  const sized = lastSvg.replace(
    /<svg([^>]*)>/,
    (_m, attrs: string) =>
      `<svg${attrs.replace(/\s(width|height)="[^"]*"/g, '')} width="${width}" height="${height}">`,
  );

  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml;charset=utf-8' }));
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
      status(`PNG exported at ${width * scale} × ${height * scale}`);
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
