// Headless smoke test: boots the built index.html in jsdom, loads the sample
// data through the real code path, and drives all five views.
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

// --- offline and branding guarantees ----------------------------------------
ok(!/cdn\.jsdelivr\.net|unpkg\.com|d3js\.org/.test(html), 'no CDN reference');
ok(!/<script[^>]+src="https?:\/\/(?!www\.googletagmanager)/.test(html), 'no remote scripts beyond analytics');
ok(html.length > 100_000, `D3 is bundled in (${(html.length / 1024).toFixed(0)} kB)`);
// Precise, so they cannot be satisfied or tripped by chance: bare "invent"
// would match "inventory" in the sample data, and "namespace" appears in D3's
// XML constants. Domain vocabulary is checked against the visible page below.
ok(
  !/capgemini|sd\s+studio|service\s+operational\s+review|brand_lockup/i.test(html),
  'no branding from the source application survives',
);

// --- collection look and feel ------------------------------------------------
ok(html.includes('family=Ubuntu'), 'Ubuntu requested');
ok(!/Geist|Syne|Manrope|JetBrains|family=Inter/.test(html), 'no font families outside Ubuntu');
ok(html.includes('#0d1f3c') && html.includes('#2952a8'), 'mehedi.me blue tokens present');
ok(/data-theme="dark"/.test(html), 'dark theme tokens present');
ok(html.includes('G-PNL7YF93WL'), 'analytics tag present');

const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://localhost/', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;

// jsdom has no layout; give the SVG a size so the views can compute one.
window.Element.prototype.getBoundingClientRect = function () {
  return { x: 0, y: 0, top: 0, left: 0, width: 900, height: 600, right: 900, bottom: 600 };
};
const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));

const text = (sel) => document.querySelector(sel)?.textContent?.trim() ?? '';

/** Visible page text only — script and style contents are text nodes too. */
const visibleText = () => {
  const body = document.body.cloneNode(true);
  body.querySelectorAll('script, style, template').forEach((n) => n.remove());
  return (body.textContent ?? '').replace(/\s+/g, ' ');
};

// The source app's vocabulary must not reach anything the user reads.
ok(
  !/\bworkloads?\b|\bnamespaces?\b|\bgateways?\b|\bingress\b/i.test(visibleText()),
  'no domain vocabulary from the source survives in the visible page',
);

// --- shell -------------------------------------------------------------------
ok(text('h1') === 'Correlation Mapper', `title, got "${text('h1')}"`);
ok(text('footer .version') === 'local build', 'version span ready for CI stamping');
const bands = [...document.querySelectorAll('main .band')].map((b) =>
  b.classList.contains('band-a') ? 'a' : 'b',
);
ok(bands.length === 2, `two bands, got ${bands.length}`);
ok(bands[0] !== bands[1], 'band tones alternate');
ok(!document.querySelector('#dropzone').hidden, 'dropzone shown before any data');
ok(document.querySelector('#mapper').hidden, 'column mapper hidden before any data');
ok(document.querySelector('#btn-csv').disabled, 'exports disabled before any data');

// --- load the sample through the real path -----------------------------------
document.querySelector('#btn-sample').click();
for (let i = 0; i < 60 && document.querySelector('#mapper').hidden; i += 1) await sleep(50);
await sleep(150);

ok(!document.querySelector('#mapper').hidden, 'mapper appears after loading data');
ok(document.querySelector('#dropzone').hidden, 'dropzone hidden after loading');

// --- the app ASKS before it maps ---------------------------------------------
const svg = document.querySelector('#canvas');
const drawn = () => svg.querySelectorAll('path, circle, line, text').length;

ok(drawn() === 0, 'nothing is drawn until the mapping is confirmed');
ok(!document.querySelector('#stage-empty').hidden, 'the stage still invites data');
ok(document.querySelector('#btn-csv').disabled, 'exports stay disabled until mapped');
ok(document.querySelector('#btn-build') !== null, 'a confirm control is offered');
ok(!document.querySelector('#btn-build').disabled, 'confirm is enabled for a valid guess');
ok(/which columns/i.test(text('#ask-title')), `the user is asked, got "${text('#ask-title')}"`);
ok(text('#btn-build') === 'Map these columns', 'confirm button reads as an action');

// Guesses are pre-selected from the header names, ready to accept or change.
ok(document.querySelector('#col-source').value === '0', 'source column guessed');
ok(document.querySelector('#col-target').value === '1', 'target column guessed');
ok(document.querySelector('#col-value').value === '2', 'value column guessed');

// Each choice explains what that column holds.
ok(/\d+ filled/.test(text('#hint-source')), `source hint shows column stats, got "${text('#hint-source')}"`);
ok(/distinct/.test(text('#hint-target')), 'destination hint shows distinct count');
ok(/e\.g\./.test(text('#hint-source')), 'hint shows real sample values');
const sourceOptions = [...document.querySelectorAll('#col-source option')].map((o) => o.textContent);
ok(sourceOptions.some((o) => /distinct|numbers/.test(o)), `options describe each column, got ${JSON.stringify(sourceOptions[0])}`);

// Preview table shows which columns are doing what, before committing.
ok(document.querySelectorAll('#preview-head th').length === 3, 'preview header rendered');
ok(document.querySelectorAll('#preview-head th.is-role').length === 3, 'all three roles marked');
ok(document.querySelectorAll('#preview-body tr').length > 0, 'preview rows rendered');

// --- an invalid mapping is refused with a reason ------------------------------
const srcSel = document.querySelector('#col-source');
const valSel = document.querySelector('#col-value');
srcSel.value = '1'; // same as destination
srcSel.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(80);
ok(document.querySelector('#btn-build').disabled, 'confirm is blocked when both ends are the same column');
ok(/different/i.test(text('#map-status')), `and says why, got "${text('#map-status')}"`);
srcSel.value = '0';
srcSel.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(80);

valSel.value = '0'; // text column as the count
valSel.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(80);
ok(document.querySelector('#btn-build').disabled, 'confirm is blocked when the count column is not numeric');
ok(/numbers|count/i.test(text('#map-status')), 'and explains the count column must hold numbers');
valSel.value = '2';
valSel.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(80);
ok(!document.querySelector('#btn-build').disabled, 'confirm returns once the mapping is valid');
ok(drawn() === 0, 'still nothing drawn — the user has not confirmed');

// --- confirm, and only then does it map --------------------------------------
document.querySelector('#btn-build').click();
await sleep(200);

const mapStatus = text('#map-status');
ok(/\d+ rows/.test(mapStatus), `row count reported after mapping, got "${mapStatus}"`);
ok(/nodes/.test(mapStatus) && /links/.test(mapStatus), 'node and link counts reported');
ok(/groups/.test(mapStatus), `grouping detected from the sample names, got "${mapStatus}"`);
ok(!document.querySelector('#btn-csv').disabled, 'exports enabled once mapped');
ok(/mapped/i.test(text('#ask-title')), 'the prompt acknowledges the mapping');
ok(text('#btn-build') === 'Re-map', 'the confirm button becomes a re-map control');

ok(drawn() > 0, `network drew something (${drawn()} elements)`);
ok(svg.querySelectorAll('circle').length > 0, 'network has nodes');
ok(svg.querySelectorAll('line').length > 0, 'network has links');

const pickView = async (name) => {
  document.querySelector(`[data-view="${name}"]`).click();
  await sleep(120);
};

await pickView('chord');
ok(svg.querySelectorAll('path').length > 0, `chord drew ribbons (${svg.querySelectorAll('path').length})`);

await pickView('bundle');
ok(svg.querySelectorAll('path').length > 0, 'bundle drew strands');
ok(svg.querySelectorAll('text').length > 0, 'bundle drew labels');

await pickView('sunburst');
ok(svg.querySelectorAll('path').length > 0, `sunburst drew arcs (${svg.querySelectorAll('path').length})`);
ok(!document.querySelector('#sun-dir').hidden, 'sunburst direction control appears');
document.querySelector('[data-dir="out"]').click();
await sleep(120);
ok(svg.querySelectorAll('path').length > 0, 'sunburst redraws for the outbound direction');

await pickView('analysis');
ok(document.querySelector('#analysis-pane').hidden === false, 'analysis pane shown');
const pane = text('#analysis-pane');
ok(/cut points/i.test(pane), 'analysis reports cut points');
ok(/blast radius/i.test(pane), 'analysis reports blast radius');
ok(/concentration/i.test(pane), 'analysis reports concentration');
ok(document.querySelectorAll('#analysis-pane .kpi').length >= 6, 'KPI strip rendered');
ok(document.querySelectorAll('#analysis-pane .a-table').length >= 2, 'analysis tables rendered');
ok(document.querySelector('#sun-dir').hidden, 'sunburst control hides on other views');

// Back to a chart view and the canvas is live again.
await pickView('network');
ok(document.querySelector('#analysis-pane').hidden, 'analysis pane hides again');
ok(svg.querySelectorAll('circle').length > 0, 'network redraws');

// --- once mapped, a column change re-derives live -----------------------------
const beforeStatus = text('#map-status');
const groupSel = document.querySelector('#col-group');
groupSel.value = '';
groupSel.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(200);
ok(text('#map-status') !== beforeStatus, 'changing the grouping re-derives without needing to confirm again');
ok(!/groups/.test(text('#map-status')), 'turning grouping off is reflected in the summary');
groupSel.value = 'auto';
groupSel.dispatchEvent(new window.Event('change', { bubbles: true }));
await sleep(200);

// --- zoom, pan and full screen on the canvas ---------------------------------
const zoomLevel = document.querySelector('#btn-zoom-reset');
ok(document.querySelector('#zoom-controls') !== null, 'zoom controls present');
ok(!document.querySelector('#zoom-controls').hidden, 'zoom controls shown on a chart view');
ok(/^\d+%$/.test(zoomLevel.textContent), `zoom level reads as a percentage, got "${zoomLevel.textContent}"`);

// Every chart view must expose the same zoom container, not just the network.
for (const name of ['network', 'chord', 'bundle', 'sunburst']) {
  await pickView(name);
  ok(svg.querySelector('g.cm-zoom-root') !== null, `${name} draws into the shared zoom layer`);
  ok(svg.querySelectorAll('g.cm-zoom-root *').length > 0, `${name} content sits inside it`);
}

// Zooming transforms that layer.
await pickView('network');
const zoomRoot = () => svg.querySelector('g.cm-zoom-root');
document.querySelector('#btn-zoom-in').click();
await sleep(320);
ok(
  (zoomRoot().getAttribute('transform') ?? '').includes('scale'),
  `zoom in transforms the canvas, got "${zoomRoot().getAttribute('transform')}"`,
);
const zoomedIn = Number((zoomLevel.textContent ?? '').replace('%', ''));
ok(zoomedIn > 100, `zoom in raises the level (${zoomedIn}%)`);

document.querySelector('#btn-zoom-out').click();
await sleep(320);
const zoomedOut = Number((zoomLevel.textContent ?? '').replace('%', ''));
ok(zoomedOut < zoomedIn, `zoom out lowers it again (${zoomedIn}% -> ${zoomedOut}%)`);

document.querySelector('#btn-zoom-reset').click();
await sleep(320);
ok(Math.abs(Number((zoomLevel.textContent ?? '').replace('%', '')) - 100) < 1, 'reset returns to 100%');

// Panning: dragging the background must translate the layer, not rescale it.
// d3-zoom listens for mousedown on the target and mousemove/mouseup on the view.
const scaleOf = (t) => Number(/scale\(([-\d.]+)\)/.exec(t ?? '')?.[1] ?? 1);
const translateOf = (t) => {
  const m = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(t ?? '');
  return { x: Number(m?.[1] ?? 0), y: Number(m?.[2] ?? 0) };
};
const panBefore = zoomRoot().getAttribute('transform');
const mouse = (type, x, y, target) => {
  target.dispatchEvent(
    new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window, button: 0 }),
  );
};
mouse('mousedown', 400, 300, svg);
mouse('mousemove', 480, 360, window);
mouse('mouseup', 480, 360, window);
await sleep(120);

const panAfter = zoomRoot().getAttribute('transform');
const moved = translateOf(panAfter);
const start = translateOf(panBefore);
ok(
  Math.abs(moved.x - start.x - 80) < 1 && Math.abs(moved.y - start.y - 60) < 1,
  `dragging the background pans by the drag distance, got ${JSON.stringify(moved)} from ${JSON.stringify(start)}`,
);
ok(
  Math.abs(scaleOf(panAfter) - scaleOf(panBefore)) < 0.001,
  'panning does not change the zoom level',
);
ok((svg.getAttribute('style') ?? '').includes('grab'), 'the canvas advertises a grab cursor');

// Full screen
const expand = document.querySelector('#btn-expand');
ok(expand !== null, 'full screen control present');
ok(expand.getAttribute('aria-pressed') === 'false', 'starts collapsed');
expand.click();
await sleep(300);
ok(document.querySelector('#stage').classList.contains('is-expanded'), 'expands via the overlay fallback');
ok(expand.getAttribute('aria-pressed') === 'true', 'aria-pressed follows state');
ok(document.body.classList.contains('has-expanded-canvas'), 'page scroll locked while expanded');
document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await sleep(300);
ok(!document.querySelector('#stage').classList.contains('is-expanded'), 'Escape returns to the page');
ok(!document.body.classList.contains('has-expanded-canvas'), 'scroll lock released');

// The analysis view has nothing to zoom, so the controls step aside.
await pickView('analysis');
ok(document.querySelector('#zoom-controls').hidden, 'zoom controls hide on the analysis view');
await pickView('network');
ok(!document.querySelector('#zoom-controls').hidden, 'and return on a chart view');

// --- theme -------------------------------------------------------------------
ok(document.documentElement.getAttribute('data-theme') === null, 'light by default');
document.querySelector('#btn-theme').click();
await sleep(120);
ok(document.documentElement.getAttribute('data-theme') === 'dark', 'toggles to dark');
ok(window.localStorage.getItem('slacalc.theme') === 'dark', 'theme shared with the collection');
ok(svg.querySelectorAll('circle').length > 0, 'the diagram survives a theme change');
document.querySelector('#btn-theme').click();
await sleep(120);

// --- clear -------------------------------------------------------------------
document.querySelector('#btn-clear').click();
await sleep(120);
ok(!document.querySelector('#dropzone').hidden, 'clear restores the dropzone');
ok(document.querySelector('#btn-csv').disabled, 'clear disables exports');
ok(svg.innerHTML === '', 'clear empties the canvas');

if (failures > 0) {
  console.error(`\nSmoke test: ${failures} failure(s)`);
  process.exit(1);
}
console.log('Smoke test passed');
