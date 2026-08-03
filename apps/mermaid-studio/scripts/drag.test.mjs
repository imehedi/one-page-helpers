// Drag integration test. Renders a real diagram inside the built page, then
// drives real pointer events, so the whole chain is exercised: index geometry,
// drag, warp the edges, persist, survive a re-render, and export.
//
// jsdom has no SVG layout, so getBBox/getScreenCTM and the viewBox/rect scale
// are stubbed — everything above that line is the app's own code.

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

const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://localhost/', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;

// --- stubs for the SVG layout APIs jsdom lacks ------------------------------
const svgProto = window.SVGElement.prototype;
svgProto.getBBox = () => ({ x: 0, y: 0, width: 120, height: 18 });
svgProto.getComputedTextLength = () => 120;
// 1 SVG unit per CSS pixel keeps the arithmetic in the test obvious.
window.Element.prototype.getBoundingClientRect = function () {
  const vb = this.getAttribute?.('viewBox');
  const width = vb ? Number(vb.split(/[\s,]+/)[2]) : 800;
  const height = vb ? Number(vb.split(/[\s,]+/)[3]) : 600;
  return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height };
};

const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));

function pointer(type, target, x, y) {
  const ev = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'target', { value: target, configurable: true });
  ev.clientX = x;
  ev.clientY = y;
  ev.pointerId = 1;
  target.dispatchEvent(ev);
  return ev;
}

/**
 * Set the source and wait until the stage holds a diagram of the expected kind.
 * Waiting for "an svg" is not enough — the previous diagram's svg is still on
 * screen while the next render runs, which would let assertions pass spuriously.
 */
async function render(source, title, expectSelector) {
  const editor = document.querySelector('#editor');
  editor.value = source;
  editor.dispatchEvent(new window.Event('input', { bubbles: true }));
  for (let i = 0; i < 80; i += 1) {
    if (document.querySelector(expectSelector)) break;
    await sleep(50);
  }
  await sleep(120);
  const found = document.querySelector(expectSelector) !== null;
  ok(found, `${title}: rendered (${expectSelector})`);
  if (!found) {
    const err = document.querySelector('.stage-error pre');
    if (err) console.error(`        render error: ${err.textContent.slice(0, 160)}`);
  }
  return found;
}

// ---------------------------------------------------------------------------
// 1. Flowchart: browser-only nudge, edges must follow
// ---------------------------------------------------------------------------
await render(
  `---\ntitle: Drag test\n---\nflowchart LR\n    A[Alpha] --> B[Bravo]\n    B --> C[Charlie]`,
  'flowchart',
  '#stage g.node',
);

const stage = document.querySelector('#stage');
const nodes = [...document.querySelectorAll('#stage g.node')];
ok(nodes.length === 3, `three nodes indexed, got ${nodes.length}`);
ok(nodes.every((n) => n.classList.contains('is-draggable')), 'nodes marked draggable');

const edge = document.querySelector('#stage path.flowchart-link');
ok(edge !== null, 'edge present');
const edgeBefore = edge.getAttribute('d');
const nodeBefore = nodes[0].getAttribute('transform');
const sourceBefore = document.querySelector('#editor').value;

pointer('pointerdown', nodes[0], 100, 100);
pointer('pointermove', nodes[0], 160, 140);
pointer('pointerup', nodes[0], 160, 140);

const nodeAfter = nodes[0].getAttribute('transform');
ok(nodeAfter !== nodeBefore, `node moved (${nodeBefore} -> ${nodeAfter})`);
const m = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(nodeAfter);
const mb = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(nodeBefore);
ok(
  m && mb && Math.abs(Number(m[1]) - Number(mb[1]) - 60) < 0.01 && Math.abs(Number(m[2]) - Number(mb[2]) - 40) < 0.01,
  `node moved by exactly the pointer delta (60, 40), got (${m && (Number(m[1]) - Number(mb[1]))}, ${m && (Number(m[2]) - Number(mb[2]))})`,
);
ok(edge.getAttribute('d') !== edgeBefore, 'the connected edge was re-warped to stay attached');
ok(document.querySelector('#editor').value === sourceBefore, 'flowchart drag leaves the source untouched');
ok(!document.querySelector('#btn-reset-layout').hidden, 'reset control appears once something moved');
ok(nodes[0].classList.contains('is-moved'), 'moved node is marked');

const stored = JSON.parse(window.sessionStorage.getItem('mermaidstudio.v1.offsets') || '{}');
ok(Object.keys(stored).length === 1, 'the nudge was persisted');
const storedDelta = Object.values(stored)[0];
ok(
  Math.abs(storedDelta.dx - 60) < 0.01 && Math.abs(storedDelta.dy - 40) < 0.01,
  `persisted delta is the pointer delta, got ${JSON.stringify(storedDelta)}`,
);

// Export must capture what is on screen, not the pre-drag string.
const svgOnScreen = new window.XMLSerializer().serializeToString(document.querySelector('#stage svg'));
ok(svgOnScreen.includes(nodeAfter), 'the live SVG carries the moved position for export');

// ---------------------------------------------------------------------------
// 2. The nudge survives a re-render (typing must not undo your layout)
// ---------------------------------------------------------------------------
const editor = document.querySelector('#editor');
editor.value = `${editor.value}\n    C --> D[Delta]`;
editor.dispatchEvent(new window.Event('input', { bubbles: true }));
await sleep(700);
const reNodes = [...document.querySelectorAll('#stage g.node')];
ok(reNodes.length === 4, `re-rendered with the new node, got ${reNodes.length}`);
const alpha = reNodes.find((n) => (n.textContent || '').includes('Alpha'));
const alphaTf = alpha?.getAttribute('transform') || '';
ok(alpha?.classList.contains('is-moved'), 'the moved node is still marked after a re-render');
ok(alphaTf !== '' && alphaTf !== 'translate(0, 0)', `nudge survived the re-render (${alphaTf})`);

// ---------------------------------------------------------------------------
// 3. Reset returns everything to Mermaid's own layout
// ---------------------------------------------------------------------------
document.querySelector('#btn-reset-layout').click();
ok(document.querySelector('#btn-reset-layout').hidden, 'reset hides itself again');
ok(
  Object.keys(JSON.parse(window.sessionStorage.getItem('mermaidstudio.v1.offsets') || '{}')).length === 0,
  'offsets cleared from storage',
);
ok(
  ![...document.querySelectorAll('#stage g.node')].some((n) => n.classList.contains('is-moved')),
  'no node is marked as moved after reset',
);

// ---------------------------------------------------------------------------
// 4. Quadrant chart: coordinates exist in the syntax, so the SOURCE updates
// ---------------------------------------------------------------------------
const quadrantReady = await render(
  `---\ntitle: Value vs effort\n---\nquadrantChart\n    title Value vs effort\n    x-axis Low --> High\n    y-axis Low --> High\n    quadrant-1 Big bets\n    quadrant-2 Quick wins\n    quadrant-3 Fill-ins\n    quadrant-4 Question marks\n    Alpha thing: [0.20, 0.30]\n    Beta thing: [0.70, 0.60]`,
  'quadrant',
  '#stage g.data-point',
);
if (!quadrantReady) {
  console.error('\nQuadrant did not render; skipping its assertions.');
  process.exit(1);
}

const points = [...document.querySelectorAll('#stage g.data-point')];
ok(points.length === 2, `two data points indexed, got ${points.length}`);
ok(points.every((p) => p.classList.contains('is-draggable')), 'points marked draggable');

const beforeSource = document.querySelector('#editor').value;
ok(beforeSource.includes('Alpha thing: [0.20, 0.30]'), 'starting coordinates present');

const alphaPoint = points.find((p) => (p.querySelector('text')?.textContent || '').includes('Alpha'));
ok(alphaPoint !== undefined, 'found the Alpha point');
pointer('pointerdown', alphaPoint.querySelector('circle'), 200, 200);
pointer('pointermove', alphaPoint.querySelector('circle'), 260, 160);
pointer('pointerup', alphaPoint.querySelector('circle'), 260, 160);
await sleep(700);

const afterSource = document.querySelector('#editor').value;
ok(afterSource !== beforeSource, 'dragging a quadrant point rewrote the source');
const alphaLine = afterSource.split('\n').find((l) => l.includes('Alpha thing'));
ok(/Alpha thing: \[\d\.\d{2}, \d\.\d{2}\]/.test(alphaLine || ''), `coordinates well formed, got "${alphaLine}"`);
const [, nx, ny] = /\[(\d\.\d{2}), (\d\.\d{2})\]/.exec(alphaLine || '') || [];
ok(Number(nx) > 0.20, `x increased after dragging right (0.20 -> ${nx})`);
ok(Number(ny) > 0.30, `y increased after dragging up (0.30 -> ${ny})`);
ok(afterSource.includes('Beta thing: [0.70, 0.60]'), 'the other point is untouched');
ok(afterSource.split('\n').length === beforeSource.split('\n').length, 'no lines added or lost');
ok(afterSource.includes('x-axis Low --> High'), 'axis declarations untouched');

// ---------------------------------------------------------------------------
// 5. Free mode: a sequence diagram has no node groups, but must still be movable
// ---------------------------------------------------------------------------
const seqReady = await render(
  `sequenceDiagram\n    actor U as Customer\n    participant A as API\n    U->>A: Submit order\n    A-->>U: Confirmation`,
  'sequence',
  '#stage rect.actor', // sequence-specific: '.is-draggable' still matches the previous diagram
);
if (seqReady) {
  const draggables = [...document.querySelectorAll('#stage .is-draggable')];
  ok(draggables.length > 0, `free-mode found ${draggables.length} movable parts`);
  ok(
    document.querySelectorAll('#stage g.node').length === 0,
    'sequence really has no node groups — this is the free-mode path',
  );
  ok(
    (document.querySelector('#preview-foot').textContent || '').toLowerCase().includes('free-form'),
    'the hint explains free-form mode',
  );

  const unit = draggables[0];
  const beforeTf = unit.getAttribute('transform');
  const seqSource = document.querySelector('#editor').value;
  pointer('pointerdown', unit, 100, 100);
  pointer('pointermove', unit, 145, 175);
  pointer('pointerup', unit, 145, 175);

  const afterTf = unit.getAttribute('transform') || '';
  ok(afterTf !== beforeTf, `free element moved (${beforeTf} -> ${afterTf})`);
  ok(/translate\(\s*45\b/.test(afterTf), `moved by the pointer delta in x, got "${afterTf}"`);
  ok(/,\s*75/.test(afterTf), `moved by the pointer delta in y, got "${afterTf}"`);
  ok(unit.classList.contains('is-moved'), 'free element is marked as moved');
  ok(document.querySelector('#editor').value === seqSource, 'free drag never edits the source');

  const freeStored = JSON.parse(window.sessionStorage.getItem('mermaidstudio.v1.offsets') || '{}');
  const freeKeys = Object.keys(freeStored).filter((k) => k.startsWith('free/'));
  ok(freeKeys.length === 1, `free move persisted under a structural key, got ${JSON.stringify(freeKeys)}`);

  document.querySelector('#btn-reset-layout').click();
  ok(!unit.classList.contains('is-moved'), 'reset clears free-form moves too');
}

// ---------------------------------------------------------------------------
// 6. Zoom
// ---------------------------------------------------------------------------
const canvas = document.querySelector('#stage-canvas');
const zoomLabel = document.querySelector('#btn-zoom-reset');
ok(canvas !== null, 'zoom wrapper exists');

document.querySelector('#btn-zoom-in').click();
const zoomedIn = zoomLabel.textContent;
ok(/^\d+%$/.test(zoomedIn), `zoom label reads as a percentage, got "${zoomedIn}"`);
ok(canvas.style.transform.includes('scale('), `canvas is scaled, got "${canvas.style.transform}"`);
const afterIn = Number(zoomedIn.replace('%', ''));

document.querySelector('#btn-zoom-out').click();
const afterOut = Number(zoomLabel.textContent.replace('%', ''));
ok(afterOut < afterIn, `zooming out reduces the scale (${afterIn}% -> ${afterOut}%)`);

// Reset to 100%
for (let i = 0; i < 20 && zoomLabel.textContent !== '100%'; i += 1) {
  document.querySelector('#btn-zoom-in').click();
}
ok(zoomLabel.textContent === '100%', `can reach 100%, got "${zoomLabel.textContent}"`);
ok(canvas.style.transform === '', 'no transform is applied at 100%');

document.querySelector('#btn-zoom-fit').click();
ok(/^\d+%$/.test(zoomLabel.textContent), 'fit produces a percentage');

// Zoom must not break drag arithmetic: the scale comes from the rendered rect.
document.querySelector('#btn-zoom-reset').click();

// Dragging while zoomed must still track the pointer one-for-one in SVG units.
await render(
  `flowchart LR\n    P[One] --> Q[Two]`,
  'flowchart at zoom',
  '#stage g.node',
);
document.querySelector('#btn-reset-layout')?.click();
const zNode = document.querySelector('#stage g.node');
// Halve the zoom, so 1 CSS pixel is 2 SVG units.
const svgNow = document.querySelector('#stage svg');
const vbW = Number((svgNow.getAttribute('viewBox') || '0 0 100 100').split(/[\s,]+/)[2]);
window.Element.prototype.getBoundingClientRect = function () {
  const vb = this.getAttribute?.('viewBox');
  if (vb) {
    const p = vb.split(/[\s,]+/).map(Number);
    return { x: 0, y: 0, top: 0, left: 0, width: p[2] / 2, height: p[3] / 2, right: p[2] / 2, bottom: p[3] / 2 };
  }
  return { x: 0, y: 0, top: 0, left: 0, width: 800, height: 600, right: 800, bottom: 600 };
};
const zBefore = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(zNode.getAttribute('transform'));
pointer('pointerdown', zNode, 0, 0);
pointer('pointermove', zNode, 50, 0);
pointer('pointerup', zNode, 50, 0);
const zAfter = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(zNode.getAttribute('transform'));
ok(
  zBefore && zAfter && Math.abs(Number(zAfter[1]) - Number(zBefore[1]) - 100) < 0.5,
  `at 50% zoom a 50px drag moves 100 SVG units, got ${zAfter && zBefore && (Number(zAfter[1]) - Number(zBefore[1]))} (viewBox width ${vbW})`,
);

// ---------------------------------------------------------------------------
// 7. Sankey builder: the syntax carries the data, so every control edits source
// ---------------------------------------------------------------------------
const sankeyReady = await render(
  `---\ntitle: Support demand\n---\nsankey-beta\n\nInbound,Self-service,420\nInbound,Assisted,580\nAssisted,Resolved,520`,
  'sankey',
  '#stage .node, #stage rect', // sankey draws plain rects
);
ok(sankeyReady, 'sankey rendered');

const builder = document.querySelector('#sankey-builder');
ok(builder !== null && !builder.hidden, 'the builder appears for sankey diagrams');
const flowRows = [...document.querySelectorAll('#flow-body tr')];
ok(flowRows.length === 3, `three flow rows, got ${flowRows.length}`);
ok(
  (document.querySelector('#sankey-total').textContent || '').includes('3 flows'),
  `flow count shown, got "${document.querySelector('#sankey-total').textContent}"`,
);

// Balance: Self-service takes 420 in and sends nothing on, so it is a sink;
// Assisted takes 580 and passes 520, a 60 shortfall that must be flagged.
const balanceText = document.querySelector('#sankey-balance').textContent || '';
ok(balanceText.includes('Assisted'), 'balance lists the nodes');
ok(/-60/.test(balanceText), `the 60 shortfall on Assisted is reported, got "${balanceText.trim().slice(0, 160)}"`);
ok(document.querySelectorAll('#sankey-balance .is-leak').length === 1, 'exactly one node flagged as unbalanced');

// Editing a value rewrites the source
const valueInput = document.querySelector('#flow-body tr[data-flow="0"] .flow-val');
valueInput.value = '999';
valueInput.dispatchEvent(new window.Event('input', { bubbles: true }));
ok(
  document.querySelector('#editor').value.includes('Inbound,Self-service,999'),
  'editing a value rewrites the CSV in the source',
);
ok(document.querySelector('#editor').value.includes('title: Support demand'), 'title survives the edit');

// Renaming a node rewrites both places it appears in that row
const srcInput = document.querySelector('#flow-body tr[data-flow="2"] .flow-src');
srcInput.value = 'Agent';
srcInput.dispatchEvent(new window.Event('input', { bubbles: true }));
ok(document.querySelector('#editor').value.includes('Agent,Resolved,520'), 'renaming a node rewrites the row');

// Add and remove
document.querySelector('#btn-add-flow').click();
ok([...document.querySelectorAll('#flow-body tr')].length === 4, 'a flow was added');
document.querySelector('#flow-body tr[data-flow="3"] [data-remove]').click();
ok([...document.querySelectorAll('#flow-body tr')].length === 3, 'the added flow was removed again');

// Config controls write frontmatter
document.querySelector('#sankey-show-values').checked = true;
document.querySelector('#sankey-show-values').dispatchEvent(new window.Event('change', { bubbles: true }));
ok(document.querySelector('#editor').value.includes('showValues: true'), 'showValues written to frontmatter');
const linkSel = document.querySelector('#sankey-link-color');
linkSel.value = 'source';
linkSel.dispatchEvent(new window.Event('change', { bubbles: true }));
ok(document.querySelector('#editor').value.includes('linkColor: source'), 'linkColor written');
const alignSel = document.querySelector('#sankey-alignment');
alignSel.value = 'center';
alignSel.dispatchEvent(new window.Event('change', { bubbles: true }));
const finalSource = document.querySelector('#editor').value;
ok(finalSource.includes('nodeAlignment: center'), 'nodeAlignment written');
ok(finalSource.includes('title: Support demand'), 'title still intact after three config changes');
ok(finalSource.includes('Inbound,Self-service,999'), 'flow data still intact after config changes');

// Canvas size: width and height go into the source as Mermaid config
const widthInput = document.querySelector('#sankey-width');
widthInput.value = '1400';
widthInput.dispatchEvent(new window.Event('change', { bubbles: true }));
ok(document.querySelector('#editor').value.includes('width: 1400'), 'width written to the source');
const heightInput = document.querySelector('#sankey-height');
heightInput.value = '900';
heightInput.dispatchEvent(new window.Event('change', { bubbles: true }));
const sized = document.querySelector('#editor').value;
ok(sized.includes('height: 900'), 'height written to the source');
ok(sized.includes('width: 1400'), 'width survives the height change');
ok(sized.includes('linkColor: source'), 'earlier config survives a resize');
ok(sized.includes('Inbound,Self-service,999'), 'flow data survives a resize');

document.querySelector('#btn-sankey-grow').click();
const grown = document.querySelector('#editor').value;
ok(grown.includes('width: 1600') && grown.includes('height: 1000'), 'Bigger adds 200 × 100');

// Out-of-range values are clamped rather than written through
widthInput.value = '99999';
widthInput.dispatchEvent(new window.Event('change', { bubbles: true }));
ok(document.querySelector('#editor').value.includes('width: 4000'), 'an absurd width is clamped');

// The builder must disappear for other diagram types
await render('flowchart LR\n    A --> B', 'flowchart again', '#stage g.node');
ok(document.querySelector('#sankey-builder').hidden, 'the builder hides for non-sankey diagrams');

// ---------------------------------------------------------------------------
// 8. Pan: dragging empty canvas scrolls rather than moving anything
// ---------------------------------------------------------------------------
const stageEl = document.querySelector('#stage');
const canvasEl = document.querySelector('#stage-canvas');
Object.defineProperty(stageEl, 'scrollLeft', { value: 0, writable: true, configurable: true });
Object.defineProperty(stageEl, 'scrollTop', { value: 0, writable: true, configurable: true });

const nodeCountBefore = document.querySelectorAll('#stage g.node').length;
const transformsBefore = [...document.querySelectorAll('#stage g.node')].map((n) => n.getAttribute('transform'));
const offsetsBeforePan = window.sessionStorage.getItem('mermaidstudio.v1.offsets') || '{}';

pointer('pointerdown', canvasEl, 300, 300);
pointer('pointermove', canvasEl, 240, 260);
ok(stageEl.scrollLeft === 60, `panning scrolls right by the drag distance, got ${stageEl.scrollLeft}`);
ok(stageEl.scrollTop === 40, `panning scrolls down by the drag distance, got ${stageEl.scrollTop}`);
ok(stageEl.classList.contains('is-panning'), 'the panning cursor state is applied');
pointer('pointerup', canvasEl, 240, 260);
ok(!stageEl.classList.contains('is-panning'), 'panning state clears on release');

const transformsAfter = [...document.querySelectorAll('#stage g.node')].map((n) => n.getAttribute('transform'));
ok(
  JSON.stringify(transformsBefore) === JSON.stringify(transformsAfter),
  'panning moves nothing in the diagram itself',
);
ok(
  (window.sessionStorage.getItem('mermaidstudio.v1.offsets') || '{}') === offsetsBeforePan,
  'panning records no new layout offsets',
);
ok(document.querySelectorAll('#stage g.node').length === nodeCountBefore, 'panning does not re-render');

if (failures > 0) {
  console.error(`\nDrag test: ${failures} failure(s)`);
  process.exit(1);
}
console.log('Drag test passed');
