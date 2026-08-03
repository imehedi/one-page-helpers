// Headless smoke test: boots the built index.html in jsdom and asserts the
// shell renders, the collection's look and feel is intact, and Mermaid really
// is vendored rather than fetched.
//
// Mermaid's own rendering needs layout APIs jsdom lacks, so this checks the
// application shell and the offline guarantee; diagram semantics are covered
// by the unit tests.
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const html = await readFile('index.html', 'utf8');

let failures = 0;
const ok = (cond, label) => {
  if (!cond) {
    failures += 1;
    console.error(`  FAIL  ${label}`);
  }
};

// --- offline guarantee: no third-party runtime fetches ----------------------
ok(!/cdn\.jsdelivr\.net/.test(html), 'no jsdelivr CDN reference');
ok(!/unpkg\.com/.test(html), 'no unpkg reference');
ok(!/<script[^>]+src="https?:\/\/(?!www\.googletagmanager)/.test(html), 'no remote script tags beyond analytics');
ok(html.length > 500_000, `Mermaid is bundled in (${(html.length / 1024 / 1024).toFixed(2)} MB)`);
ok(/mermaid/i.test(html), 'mermaid code present in the bundle');

const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://localhost/' });
const { document } = dom.window;
const text = (sel) => document.querySelector(sel)?.textContent?.trim() ?? '';
const shown = (sel) => {
  let node = document.querySelector(sel);
  if (node === null) return false;
  for (; node && node !== document.documentElement; node = node.parentElement) {
    if (dom.window.getComputedStyle(node).display === 'none') return false;
  }
  return true;
};

// --- shell -------------------------------------------------------------------
ok(text('h1') === 'Mermaid Studio', `title, got "${text('h1')}"`);
ok(shown('#editor'), 'editor is present');
ok(shown('#stage'), 'preview stage is present');
ok(document.querySelector('#title-input') !== null, 'title input present');

// --- collection look and feel -----------------------------------------------
ok(html.includes('family=Ubuntu'), 'Ubuntu requested');
ok(!/Geist|Syne|Manrope|JetBrains|Inter:|family=Inter/.test(html), 'no font families outside Ubuntu');
ok(html.includes('#0d1f3c') && html.includes('#2952a8'), 'mehedi.me blue tokens present');
ok(!/backdrop-filter|glassmorph/.test(html), 'no glassmorphism carried over from the source file');
ok(!/-webkit-background-clip:\s*text|background-clip:\s*text/.test(html), 'no gradient text');
ok(html.includes('G-PNL7YF93WL'), 'analytics tag present');
ok(text('footer .version') === 'local build', 'version span ready for CI stamping');

// --- bands alternate, same rhythm as the other helper ------------------------
const bands = [...document.querySelectorAll('main .band')].map((s) => ({
  tone: s.classList.contains('band-a') ? 'a' : 'b',
  name: s.className.split(' ').pop(),
}));
ok(bands.length === 3, `three bands, got ${bands.length}`);
ok(
  JSON.stringify(bands.map((b) => b.name)) === JSON.stringify(['studio', 'starters', 'syntax']),
  `band order, got ${JSON.stringify(bands.map((b) => b.name))}`,
);
ok(bands.every((b, i) => i === 0 || b.tone !== bands[i - 1].tone), 'band tones alternate');
ok(
  [...document.querySelectorAll('main .band')].every((s) => s.querySelector(':scope > .band-inner')),
  'every band has an inner padding container',
);

// --- stacked layout: preview above source, not side by side -----------------
const panes = [...document.querySelectorAll('.workspace .pane')].map((p) =>
  p.classList.contains('pane-preview') ? 'preview' : p.classList.contains('pane-builder') ? 'builder' : 'editor',
);
ok(
  JSON.stringify(panes) === JSON.stringify(['preview', 'builder', 'editor']),
  `preview, then the builder, then source, got ${JSON.stringify(panes)}`,
);
ok(panes.indexOf('preview') < panes.indexOf('editor'), 'preview precedes source');
ok(document.querySelector('#sankey-builder').hidden, 'the sankey builder is hidden on boot');
ok(
  dom.window.getComputedStyle(document.querySelector('.workspace')).flexDirection === 'column',
  'workspace stacks in a column',
);
ok(
  !/grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax/.test(html),
  'the old side-by-side grid is gone',
);

// --- expand to full screen and back -----------------------------------------
const pane = document.querySelector('#preview-pane');
const btnExpand = document.querySelector('#btn-expand');
ok(btnExpand !== null, 'expand control present');
ok(btnExpand.getAttribute('aria-pressed') === 'false', 'starts collapsed');
ok(!pane.classList.contains('is-expanded'), 'pane not expanded on boot');

// jsdom implements no Fullscreen API, so this exercises the overlay fallback.
btnExpand.click();
ok(pane.classList.contains('is-expanded'), 'expands via the overlay fallback');
ok(btnExpand.getAttribute('aria-pressed') === 'true', 'aria-pressed follows state');
ok(
  btnExpand.getAttribute('aria-label').includes('Return'),
  `label offers the way back, got "${btnExpand.getAttribute('aria-label')}"`,
);
ok(document.body.classList.contains('has-expanded-preview'), 'page scroll locked while expanded');

// Escape returns
document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
ok(!pane.classList.contains('is-expanded'), 'Escape returns to the page');
ok(!document.body.classList.contains('has-expanded-preview'), 'scroll lock released');

// Button toggles back too
btnExpand.click();
ok(pane.classList.contains('is-expanded'), 're-expands');
btnExpand.click();
ok(!pane.classList.contains('is-expanded'), 'button collapses');
ok(btnExpand.getAttribute('aria-pressed') === 'false', 'aria-pressed reset');

// --- drag controls -----------------------------------------------------------
ok(document.querySelector('#btn-reset-layout') !== null, 'reset-layout control exists');
ok(document.querySelector('#btn-reset-layout').hidden, 'reset hidden until something is moved');
ok(/is-draggable/.test(html), 'draggable affordance styles present');
ok(/cursor:\s*grab/.test(html), 'grab cursor defined');
ok(/mermaidstudio\.v1\.offsets/.test(html), 'offsets persist under their own key');
ok(/resize:\s*vertical/.test(html), 'the preview pane can be dragged taller');
ok(/is-panning/.test(html), 'pan state is styled');
ok(document.querySelector('#sankey-width') !== null, 'sankey width control present');
ok(document.querySelector('#sankey-height') !== null, 'sankey height control present');

// --- starters and cheat sheet ------------------------------------------------
const starters = document.querySelectorAll('.starter[data-starter]');
ok(starters.length >= 8, `starter cards render, got ${starters.length}`);
ok(text('#starter-grid').includes('System context'), 'system context starter listed');
ok(document.querySelectorAll('.cheat').length >= 4, 'cheat sheet groups render');
ok(text('#cheat-grid').includes('sequenceDiagram') || text('#cheat-grid').includes('participant'), 'sequence syntax listed');

// --- editor seeded, and starters swap the source ----------------------------
const editor = document.querySelector('#editor');
ok(editor.value.includes('flowchart'), 'editor seeded with the first starter');
ok(document.querySelector('.starter.is-active') !== null, 'active starter highlighted');
ok(document.querySelector('#title-input').value === 'System context', 'title picked up from frontmatter');
ok(/\d+ lines/.test(text('#editor-meta')), `editor meta shows stats, got "${text('#editor-meta')}"`);

document.querySelector('[data-starter="sequence"]').click();
ok(editor.value.includes('sequenceDiagram'), 'clicking a starter swaps the source');
ok(document.querySelector('#title-input').value === 'Checkout sequence', 'title follows the starter');
ok(
  (dom.window.sessionStorage.getItem('mermaidstudio.v1.source') ?? '').includes('sequenceDiagram'),
  'source persisted to sessionStorage',
);

// --- clear is two-step -------------------------------------------------------
const btnClear = document.querySelector('#btn-clear');
btnClear.click();
ok(btnClear.textContent.trim() === 'Confirm clear', 'clear arms first');
btnClear.click();
ok(editor.value === '', 'second click clears the editor');

// --- theme toggle ------------------------------------------------------------
const root = document.documentElement;
ok(root.getAttribute('data-theme') === null, 'light by default');
document.querySelector('#btn-theme').click();
ok(root.getAttribute('data-theme') === 'dark', 'toggles to dark');
ok(dom.window.localStorage.getItem('slacalc.theme') === 'dark', 'theme shared with the collection');
document.querySelector('#btn-theme').click();
ok(root.getAttribute('data-theme') === null, 'toggles back to light');

if (failures > 0) {
  console.error(`\nSmoke test: ${failures} failure(s)`);
  process.exit(1);
}
console.log('Smoke test passed');
