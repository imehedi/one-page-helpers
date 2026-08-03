// core.test.ts — Node-runnable unit tests for the studio's domain logic.
// Bundled by `node build.mjs --test`, executed with `node dist/core.test.cjs`.

import {
  DARK_PALETTE,
  DIAGRAM_KINDS,
  LIGHT_PALETTE,
  STARTERS,
  applyTitle,
  clamp01,
  clipToBox,
  connectorPath,
  detectKind,
  extractTitle,
  parseOffsets,
  parseQuadrantPoints,
  parseTranslate,
  pathEndpoints,
  preflight,
  serialiseOffsets,
  setQuadrantPoint,
  stableKey,
  viewBoxFor,
  warpPath,
  clampZoom,
  fitZoom,
  formatZoom,
  stepZoom,
  structuralKey,
  withTranslate,
  MAX_ZOOM,
  MIN_ZOOM,
  SANKEY_DEFAULT_WIDTH,
  SANKEY_MAX_SIZE,
  SANKEY_MIN_SIZE,
  clampSankeySize,
  csvField,
  parseCsvLine,
  parseSankeyConfig,
  parseSankeyFlows,
  sankeyBalance,
  serialiseSankeyFlows,
  setSankeyConfig,
  setSankeyFlows,
  sanitiseFilename,
  sourceStats,
  starterById,
  stripFrontmatter,
  themeVariables,
} from './core';

declare const process: { exit(code: number): void };

let failures = 0;
let checks = 0;

function ok(cond: boolean, label: string): void {
  checks += 1;
  if (!cond) {
    failures += 1;
    console.error(`  FAIL  ${label}`);
  }
}

function eq(actual: unknown, expected: unknown, label: string): void {
  ok(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`,
  );
}

// --- frontmatter ------------------------------------------------------------
eq(stripFrontmatter('---\ntitle: X\n---\nflowchart TD'), 'flowchart TD', 'frontmatter stripped');
eq(stripFrontmatter('flowchart TD'), 'flowchart TD', 'body without frontmatter is unchanged');
eq(stripFrontmatter('---\ntitle: X\n---\n'), '', 'frontmatter only leaves an empty body');
ok(stripFrontmatter('--- not really\nflowchart TD').includes('flowchart'), 'a stray dash line is not frontmatter');

eq(extractTitle('---\ntitle: My Diagram\n---\nflowchart TD'), 'My Diagram', 'title read');
eq(extractTitle('---\ntitle: "Quoted"\n---\nx'), 'Quoted', 'quotes stripped');
eq(extractTitle('flowchart TD'), null, 'no frontmatter, no title');
eq(extractTitle('---\nconfig: {}\n---\nx'), null, 'frontmatter without a title');

eq(applyTitle('flowchart TD', 'New'), '---\ntitle: New\n---\nflowchart TD', 'title added');
eq(applyTitle('---\ntitle: Old\n---\nflowchart TD', 'New'), '---\ntitle: New\n---\nflowchart TD', 'title replaced');
ok(
  applyTitle('---\ntitle: Old\nconfig: x\n---\nbody', 'New') === '---\ntitle: New\nconfig: x\n---\nbody',
  'other frontmatter keys survive a title change',
);
eq(applyTitle('---\ntitle: Old\n---\nbody', ''), 'body', 'clearing the only key removes the block');
eq(applyTitle('---\ntitle: Old\nconfig: x\n---\nbody', ''), '---\nconfig: x\n---\nbody', 'clearing keeps other keys');
eq(applyTitle('flowchart TD', '   '), 'flowchart TD', 'blank title is a no-op');
// Round trip
ok(extractTitle(applyTitle('flowchart TD', 'Round trip')) === 'Round trip', 'apply then extract round-trips');

// --- kind detection ---------------------------------------------------------
eq(detectKind('flowchart TD\nA-->B')?.id, 'flowchart', 'flowchart detected');
eq(detectKind('graph LR\nA-->B')?.id, 'flowchart', 'graph is a flowchart');
eq(detectKind('sequenceDiagram\nA->>B: hi')?.id, 'sequence', 'sequence detected');
eq(detectKind('stateDiagram-v2\n[*] --> A')?.id, 'state', 'state v2 detected');
eq(detectKind('erDiagram\nA ||--o{ B : x')?.id, 'er', 'ER detected');
eq(detectKind('mindmap\n  root((X))')?.id, 'mindmap', 'mindmap detected');
eq(detectKind('quadrantChart\n  title X')?.id, 'quadrant', 'quadrant detected');
eq(detectKind('---\ntitle: T\n---\ngantt\n  title X')?.id, 'gantt', 'detection sees past frontmatter');
eq(detectKind('%% a comment\nflowchart TD')?.id, 'flowchart', 'comments skipped');
eq(detectKind('nonsense here'), null, 'unknown opener is null');
eq(detectKind(''), null, 'empty source is null');
ok(DIAGRAM_KINDS.every((k) => k.openers.length > 0 && k.label !== ''), 'every kind is well formed');

// --- preflight --------------------------------------------------------------
ok(preflight('')?.message.includes('Nothing to render') === true, 'empty source reported');
ok(
  preflight('---\ntitle: T\n---\n')?.message.includes('Nothing to render') === true,
  'frontmatter-only reported',
);
ok(preflight('wat')?.message.includes('Unrecognised') === true, 'unknown opener reported');
ok((preflight('wat')?.hint ?? '').includes('flowchart'), 'hint lists valid openers');
eq(preflight('flowchart TD\nA-->B'), null, 'valid source passes preflight');

// --- stats ------------------------------------------------------------------
eq(sourceStats('').lines, 0, 'empty source has no lines');
eq(sourceStats('a\nb\nc').lines, 3, 'lines counted');
eq(sourceStats('flowchart TD\n\n%% note\nA-->B').statements, 2, 'blank lines and comments are not statements');
eq(sourceStats('abc').characters, 3, 'characters counted');

// --- filenames --------------------------------------------------------------
eq(sanitiseFilename('System Context'), 'system-context', 'spaces become hyphens');
eq(sanitiseFilename('  Ünïcode & Symbols!  '), 'unicode-symbols', 'accents folded, symbols dropped');
eq(sanitiseFilename(''), 'diagram', 'empty falls back');
eq(sanitiseFilename('///'), 'diagram', 'punctuation-only falls back');
eq(sanitiseFilename('a'.repeat(120)).length, 60, 'length capped');
ok(!sanitiseFilename('../../etc/passwd').includes('/'), 'path separators removed');

// --- starters ---------------------------------------------------------------
ok(STARTERS.length >= 8, 'a useful number of starters');
ok(new Set(STARTERS.map((s) => s.id)).size === STARTERS.length, 'starter ids unique');
ok(
  STARTERS.every((s) => s.label !== '' && s.blurb.length > 20 && s.code.trim() !== ''),
  'every starter is complete',
);
ok(
  STARTERS.every((s) => detectKind(s.code) !== null),
  'every starter opens with a recognised diagram type',
);
ok(
  STARTERS.every((s) => preflight(s.code) === null),
  'every starter passes preflight',
);
ok(
  STARTERS.every((s) => extractTitle(s.code) !== null),
  'every starter carries a title',
);
ok(
  STARTERS.every((s) => !/themeVariables|primaryColor|#[0-9a-f]{6}/i.test(s.code)),
  'starters carry no hardcoded theme colours (the app themes them)',
);
ok(starterById('context') !== null, 'lookup by id works');
ok(starterById('nope') === null, 'unknown id returns null');

// --- path warping -----------------------------------------------------------
const NONE = { dx: 0, dy: 0 };

eq(warpPath('M0,0L10,0', NONE, NONE), 'M0,0L10,0', 'zero delta leaves the path untouched');
eq(warpPath('M0,0L10,0', { dx: 5, dy: 0 }, NONE), 'M5,0L10,0', 'start moves, end stays');
eq(warpPath('M0,0L10,0', NONE, { dx: 5, dy: 0 }), 'M0,0L15,0', 'end moves, start stays');
eq(
  warpPath('M0,0L10,0L20,0', { dx: 6, dy: 0 }, NONE),
  'M6,0L13,0L20,0',
  'the middle point is interpolated, so the line stays attached at both ends',
);
eq(
  warpPath('M0,0L10,10', { dx: 2, dy: 3 }, { dx: 4, dy: 5 }),
  'M2,3L14,15',
  'both endpoints can move at once',
);
// A real Mermaid edge: absolute M/L/C, endpoints must follow exactly.
const realEdge = 'M27.091,135.5L48.076,135.417C69.061,135.333,111.03,135.167,136.182,135.083C161.333,135,169.667,135,177.333,135';
const warped = warpPath(realEdge, { dx: 10, dy: -20 }, NONE);
const beforeEnds = pathEndpoints(realEdge);
const afterEnds = pathEndpoints(warped);
ok(
  afterEnds !== null && beforeEnds !== null &&
    Math.abs(afterEnds.start.x - (beforeEnds.start.x + 10)) < 0.01 &&
    Math.abs(afterEnds.start.y - (beforeEnds.start.y - 20)) < 0.01,
  'a real Mermaid edge start follows the moved node exactly',
);
ok(
  afterEnds !== null && beforeEnds !== null &&
    Math.abs(afterEnds.end.x - beforeEnds.end.x) < 0.01 &&
    Math.abs(afterEnds.end.y - beforeEnds.end.y) < 0.01,
  'the far end of that edge does not move',
);
ok(warpPath(realEdge, NONE, NONE) === realEdge, 'no-op warp returns the original string');
ok(!warpPath('M0,0l10,0', { dx: 5, dy: 0 }, NONE).includes('l15'), 'relative commands are not corrupted');
eq(warpPath('', { dx: 1, dy: 1 }, NONE), '', 'empty path survives');
// A degenerate single-point path is both endpoints at once, so it takes the mean.
eq(warpPath('M0,0Z', { dx: 3, dy: 0 }, NONE), 'M1.5,0Z', 'single point takes the mean delta');
eq(
  warpPath('M0,0Z', { dx: 4, dy: 2 }, { dx: 4, dy: 2 }),
  'M4,2Z',
  'when both ends move together the whole path translates',
);
ok(warpPath('M0,0L5,5Z', { dx: 2, dy: 2 }, { dx: 2, dy: 2 }).endsWith('Z'), 'Z is preserved');

// endpoints
eq(pathEndpoints('M1,2L3,4'), { start: { x: 1, y: 2 }, end: { x: 3, y: 4 } }, 'endpoints read');
eq(pathEndpoints('M1,2C3,4,5,6,7,8')?.end, { x: 7, y: 8 }, 'cubic end point is the last pair');
eq(pathEndpoints('Z'), null, 'a path with no coordinates has no endpoints');

// transforms
eq(parseTranslate('translate(12, 34)'), { x: 12, y: 34 }, 'translate parsed');
eq(parseTranslate('translate(12,34)'), { x: 12, y: 34 }, 'no space needed');
eq(parseTranslate('translate(-5.5, 2)'), { x: -5.5, y: 2 }, 'negatives and decimals');
eq(parseTranslate('rotate(20)'), null, 'other transforms are ignored');
eq(parseTranslate(null), null, 'missing transform is null');

// stable keys survive Mermaid's per-render id prefix
eq(stableKey('d7-flowchart-user-0', 'd7'), 'flowchart-user-0', 'render prefix stripped');
eq(stableKey('d12-state-root_start-0', 'd12'), 'state-root_start-0', 'stripped for state diagrams');
eq(stableKey('unprefixed', 'd7'), 'unprefixed', 'ids without the prefix are left alone');
eq(stableKey(null, 'd7'), null, 'missing id is null');
ok(
  stableKey('d1-flowchart-a-0', 'd1') === stableKey('d2-flowchart-a-0', 'd2'),
  'the same node keeps its key across two renders — nudges survive typing',
);

// offsets round trip
const offs = new Map([['a', { dx: 1, dy: 2 }], ['b', { dx: -3, dy: 0 }]]);
eq(parseOffsets(serialiseOffsets(offs)).get('a'), { dx: 1, dy: 2 }, 'offsets round-trip');
eq(parseOffsets(serialiseOffsets(offs)).size, 2, 'all offsets round-trip');
eq(parseOffsets('nonsense').size, 0, 'garbage offsets are dropped');
eq(parseOffsets('{"a":{"dx":"x","dy":1}}').size, 0, 'non-numeric offsets are dropped');

// --- connector re-routing ---------------------------------------------------
const boxA = { cx: 0, cy: 0, hw: 10, hh: 5 };
const boxB = { cx: 100, cy: 0, hw: 10, hh: 5 };

eq(clipToBox(boxA, { x: 100, y: 0 }), { x: 10, y: 0 }, 'clip exits the right edge');
eq(clipToBox(boxA, { x: -100, y: 0 }), { x: -10, y: 0 }, 'clip exits the left edge');
eq(clipToBox(boxA, { x: 0, y: 100 }), { x: 0, y: 5 }, 'clip exits the bottom edge');
eq(clipToBox(boxA, { x: 0, y: 0 }), { x: 0, y: 0 }, 'a target at the centre is degenerate but safe');
const diag = clipToBox({ cx: 0, cy: 0, hw: 10, hh: 10 }, { x: 50, y: 50 });
ok(Math.abs(diag.x - 10) < 1e-9 && Math.abs(diag.y - 10) < 1e-9, 'diagonal exits the corner');

eq(connectorPath(boxA, boxB), 'M10,0L90,0', 'connector runs border to border, not centre to centre');
ok(!connectorPath(boxA, boxB).includes('C'), 'a re-routed connector is a straight segment, never an S-bend');
const rev = connectorPath(boxB, boxA);
eq(rev, 'M90,0L10,0', 'reversing the ends reverses the segment');

// --- viewBox growth ---------------------------------------------------------
const baseVB = { x: 0, y: 0, width: 100, height: 100 };
eq(viewBoxFor([], baseVB), '0 0 100 100', 'no nodes leaves the viewBox alone');
eq(
  viewBoxFor([{ cx: 50, cy: 50, hw: 10, hh: 10 }], baseVB),
  '0 0 100 100',
  'a node inside the bounds does not grow the viewBox',
);
ok(
  viewBoxFor([{ cx: -50, cy: 50, hw: 10, hh: 10 }], baseVB, 0).startsWith('-60 '),
  'a node dragged past the left edge grows the viewBox so it stays visible',
);
const grown = viewBoxFor([{ cx: 200, cy: 50, hw: 10, hh: 10 }], baseVB, 0).split(' ').map(Number);
ok(grown[2] !== undefined && grown[2] >= 210, `dragging right widens the viewBox, got ${grown[2]}`);
ok(
  viewBoxFor([{ cx: 50, cy: 50, hw: 10, hh: 10 }], baseVB, 20) === '-0 -0 100 100' ||
    viewBoxFor([{ cx: 50, cy: 50, hw: 10, hh: 10 }], baseVB, 20) === '0 0 100 100',
  'padding never shrinks the base area',
);

// --- zoom -------------------------------------------------------------------
eq(clampZoom(1), 1, 'zoom passes through');
eq(clampZoom(0.001), MIN_ZOOM, 'zoom floors');
eq(clampZoom(99), MAX_ZOOM, 'zoom ceils');
eq(clampZoom(NaN), 1, 'zoom handles NaN');

ok(stepZoom(1, 1) > 1, 'stepping up increases zoom');
ok(stepZoom(1, -1) < 1, 'stepping down decreases zoom');
eq(stepZoom(MAX_ZOOM, 1), MAX_ZOOM, 'cannot step past the maximum');
eq(stepZoom(MIN_ZOOM, -1), MIN_ZOOM, 'cannot step below the minimum');
ok(stepZoom(stepZoom(1, 1), -1) === 1, 'stepping up then down returns to where you were');
// The ladder must be monotonic, or the buttons feel broken.
let cursor = MIN_ZOOM;
let monotonic = true;
for (let i = 0; i < 20; i += 1) {
  const next = stepZoom(cursor, 1);
  if (next < cursor) monotonic = false;
  cursor = next;
}
ok(monotonic, 'the zoom ladder only ever increases when stepping up');
eq(cursor, MAX_ZOOM, 'stepping up repeatedly lands on the maximum');

eq(fitZoom({ width: 200, height: 100 }, { width: 100, height: 100 }), 0.5, 'fit scales down to width');
eq(fitZoom({ width: 100, height: 400 }, { width: 100, height: 100 }), 0.25, 'fit scales down to height');
eq(fitZoom({ width: 50, height: 50 }, { width: 500, height: 500 }), 1, 'fit never magnifies past 100%');
eq(fitZoom({ width: 0, height: 0 }, { width: 100, height: 100 }), 1, 'fit copes with an empty diagram');

eq(formatZoom(1), '100%', 'zoom label');
eq(formatZoom(0.5), '50%', 'zoom label halves');
eq(formatZoom(1.25), '125%', 'zoom label rounds cleanly');

// --- free-form dragging keys and transforms ---------------------------------
eq(structuralKey([{ tag: 'g', index: 2 }, { tag: 'rect', index: 0 }]), 'g:2/rect:0', 'structural key');
eq(structuralKey([]), '', 'empty path is an empty key');
ok(
  structuralKey([{ tag: 'g', index: 1 }]) !== structuralKey([{ tag: 'g', index: 2 }]),
  'siblings get different keys',
);

eq(withTranslate(null, 10, 20), 'translate(10, 20)', 'translate applied to a bare element');
eq(withTranslate('', 10, 20), 'translate(10, 20)', 'empty base behaves like none');
eq(
  withTranslate('rotate(45)', 5, 5),
  'translate(5, 5) rotate(45)',
  'an existing transform is preserved, with the move applied first',
);
eq(withTranslate('translate(1, 1)', 2, 3), 'translate(2, 3) translate(1, 1)', 'base translate kept intact');
ok(
  withTranslate(withTranslate(null, 1, 1), 5, 5).startsWith('translate(5, 5)'),
  'composing again does not lose the earlier transform',
);

// --- quadrant coordinates (the one syntax that stores position) -------------
const quad = `---
title: Value vs effort
---
quadrantChart
    title Value vs effort
    x-axis Low effort --> High effort
    y-axis Low value --> High value
    quadrant-1 Big bets
    Self-service onboarding: [0.35, 0.85]
    Legacy decommission: [0.80, 0.75]`;

const qpts = parseQuadrantPoints(quad);
eq(qpts.length, 2, 'only data points are parsed, not axes or quadrant labels');
eq(qpts[0]?.label, 'Self-service onboarding', 'point label read');
eq(qpts[0]?.x, 0.35, 'point x read');
eq(qpts[1]?.y, 0.75, 'point y read');
ok(qpts.every((p) => p.line > 0), 'each point knows its source line');

const moved = setQuadrantPoint(quad, 'Self-service onboarding', 0.5, 0.25);
ok(moved.includes('Self-service onboarding: [0.50, 0.25]'), 'coordinates rewritten');
ok(moved.includes('Legacy decommission: [0.80, 0.75]'), 'other points untouched');
ok(moved.includes('x-axis Low effort'), 'axes untouched');
ok(moved.split('\n').length === quad.split('\n').length, 'line count unchanged');
ok(
  /^ {4}Self-service onboarding/m.test(moved),
  'indentation preserved so the source stays valid',
);
eq(setQuadrantPoint(quad, 'Nope', 0.5, 0.5), quad, 'unknown label is a no-op');
ok(
  setQuadrantPoint(quad, 'Legacy decommission', 5, -3).includes('Legacy decommission: [1.00, 0.00]'),
  'out-of-range drops are clamped to Mermaid’s 0–1 range',
);
// round trip through the parser
eq(
  parseQuadrantPoints(setQuadrantPoint(quad, 'Legacy decommission', 0.42, 0.13))[1]?.x,
  0.42,
  'edited coordinates parse back',
);

eq(clamp01(0.5), 0.5, 'clamp passes through');
eq(clamp01(-1), 0, 'clamp floors at 0');
eq(clamp01(9), 1, 'clamp ceils at 1');
eq(clamp01(NaN), 0, 'clamp handles NaN');

// --- sankey: CSV handling ----------------------------------------------------
eq(parseCsvLine('a,b,3'), ['a', 'b', '3'], 'plain csv line');
eq(parseCsvLine('"A, Inc",b,3'), ['A, Inc', 'b', '3'], 'quoted field containing a comma');
eq(parseCsvLine('"say ""hi""",b,3'), ['say "hi"', 'b', '3'], 'doubled quotes unescape');
eq(parseCsvLine(' a , b , 3 '), ['a', 'b', '3'], 'surrounding spaces trimmed');

eq(csvField('plain'), 'plain', 'plain field is not quoted');
eq(csvField('has, comma'), '"has, comma"', 'comma forces quoting');
eq(csvField('say "hi"'), '"say ""hi"""', 'quotes are doubled');
// Round trip through both directions
eq(parseCsvLine(`${csvField('A, Inc')},b,1`)[0], 'A, Inc', 'csv round-trips a comma');
eq(parseCsvLine(`${csvField('say "hi"')},b,1`)[0], 'say "hi"', 'csv round-trips quotes');

// --- sankey: flows -----------------------------------------------------------
const sankeySrc = `---
title: Support demand
config:
  sankey:
    showValues: true
    linkColor: gradient
---
sankey-beta

Inbound,Self-service,420
Inbound,Assisted,580
Assisted,Resolved,520`;

const flows = parseSankeyFlows(sankeySrc);
eq(flows.length, 3, 'three flows parsed');
eq(flows[0], { source: 'Inbound', target: 'Self-service', value: 420 }, 'first flow');
eq(flows[2]?.value, 520, 'numeric values parsed');
eq(parseSankeyFlows('sankey-beta\n\nA,B,1\nbroken row\nC,D,2').length, 2, 'malformed rows are skipped');
eq(parseSankeyFlows('sankey-beta\nA,B,notanumber').length, 0, 'non-numeric values are skipped');
eq(parseSankeyFlows('sankey-beta\n%% a comment\nA,B,5').length, 1, 'comments ignored');
eq(parseSankeyFlows('A,B,5').length, 1, 'a missing opener is tolerated');
eq(detectKind('sankey-beta\nA,B,1')?.id, 'sankey', 'sankey is detected as a diagram kind');

eq(serialiseSankeyFlows([{ source: 'A', target: 'B', value: 2 }]), 'A,B,2', 'serialise a flow');
eq(
  serialiseSankeyFlows([{ source: 'A, Inc', target: 'B', value: 2.5 }]),
  '"A, Inc",B,2.5',
  'serialise quotes when needed',
);

const edited = setSankeyFlows(sankeySrc, [
  { source: 'Inbound', target: 'Self-service', value: 999 },
]);
ok(edited.includes('Inbound,Self-service,999'), 'value rewritten into the source');
ok(edited.includes('title: Support demand'), 'frontmatter survives a flow edit');
ok(edited.includes('showValues: true'), 'config survives a flow edit');
ok(edited.includes('sankey-beta'), 'the opener survives');
ok(!edited.includes('Assisted,Resolved,520'), 'removed flows really are removed');
eq(parseSankeyFlows(edited).length, 1, 'edited source parses back to one flow');
// Full round trip
eq(
  parseSankeyFlows(setSankeyFlows(sankeySrc, flows)),
  flows,
  'flows round-trip through the source unchanged',
);
ok(setSankeyFlows('sankey-beta\n', []).includes('sankey-beta'), 'an empty flow set is still a valid diagram');

// --- sankey: balance ---------------------------------------------------------
const bal = sankeyBalance([
  { source: 'In', target: 'Mid', value: 100 },
  { source: 'Mid', target: 'Out', value: 100 },
]);
eq(bal.length, 3, 'three nodes discovered');
eq(bal.find((b) => b.node === 'In')?.kind, 'source', 'a node with no inflow is a source');
eq(bal.find((b) => b.node === 'Out')?.kind, 'sink', 'a node with no outflow is a sink');
eq(bal.find((b) => b.node === 'Mid')?.kind, 'through', 'a node with both is a through node');
eq(bal.find((b) => b.node === 'Mid')?.net, 0, 'a balanced through node nets zero');

const leaky = sankeyBalance([
  { source: 'In', target: 'Mid', value: 100 },
  { source: 'Mid', target: 'Out', value: 70 },
]);
eq(leaky.find((b) => b.node === 'Mid')?.net, -30, 'an unbalanced node reports the shortfall');
eq(sankeyBalance([]).length, 0, 'no flows, no balance rows');

// --- sankey: config ----------------------------------------------------------
const cfg = parseSankeyConfig(sankeySrc);
eq(cfg.showValues, true, 'showValues read');
eq(cfg.linkColor, 'gradient', 'linkColor read');
eq(cfg.nodeAlignment, undefined, 'absent keys stay undefined');
eq(parseSankeyConfig('sankey-beta\nA,B,1'), {}, 'no frontmatter, no config');

const withCfg = setSankeyConfig(sankeySrc, { showValues: false, nodeAlignment: 'center' });
ok(withCfg.includes('showValues: false'), 'showValues written');
ok(withCfg.includes('nodeAlignment: center'), 'nodeAlignment written');
ok(withCfg.includes('title: Support demand'), 'the title is preserved when config changes');
ok(withCfg.includes('sankey-beta'), 'the diagram body is preserved');
eq(parseSankeyFlows(withCfg).length, 3, 'flows survive a config change');
eq(parseSankeyConfig(withCfg).showValues, false, 'config round-trips');
// Adding config to a source that has none
const bare = setSankeyConfig('sankey-beta\nA,B,1', { linkColor: 'source' });
ok(bare.startsWith('---'), 'frontmatter is created when needed');
ok(bare.includes('  sankey:'), 'nested under config: sankey:');
eq(parseSankeyConfig(bare).linkColor, 'source', 'newly created config parses back');
eq(parseSankeyFlows(bare).length, 1, 'the flow survives frontmatter creation');
eq(setSankeyConfig('sankey-beta\nA,B,1', {}), 'sankey-beta\nA,B,1', 'empty config adds no frontmatter');

// --- sankey: canvas size -----------------------------------------------------
const sized = setSankeyConfig(sankeySrc, { width: 1200, height: 700 });
ok(sized.includes('width: 1200'), 'width written into config');
ok(sized.includes('height: 700'), 'height written into config');
eq(parseSankeyConfig(sized).width, 1200, 'width parses back');
eq(parseSankeyConfig(sized).height, 700, 'height parses back');
eq(parseSankeyFlows(sized).length, 3, 'flows survive a resize');
ok(sized.includes('linkColor: gradient'), 'existing config keys survive a resize');
eq(parseSankeyConfig('sankey-beta\nA,B,1').width, undefined, 'no width means Mermaid’s default');

eq(clampSankeySize(800, SANKEY_DEFAULT_WIDTH), 800, 'size passes through');
eq(clampSankeySize(10, SANKEY_DEFAULT_WIDTH), SANKEY_MIN_SIZE, 'size floors');
eq(clampSankeySize(99999, SANKEY_DEFAULT_WIDTH), SANKEY_MAX_SIZE, 'size ceils');
eq(clampSankeySize(NaN, SANKEY_DEFAULT_WIDTH), SANKEY_DEFAULT_WIDTH, 'NaN falls back to the default');
eq(clampSankeySize(640.7, SANKEY_DEFAULT_WIDTH), 641, 'sizes are whole pixels');
ok(
  setSankeyConfig(sankeySrc, { width: 99999 }).includes(`width: ${SANKEY_MAX_SIZE}`),
  'an absurd width is clamped on the way into the source',
);

// --- theming ----------------------------------------------------------------
const light = themeVariables(LIGHT_PALETTE);
const dark = themeVariables(DARK_PALETTE);
ok(light.background === '#ffffff', 'light background from palette');
ok(dark.background === '#0b1729', 'dark background from palette');
ok(light.textColor !== dark.textColor, 'themes differ in ink');
ok((light.fontFamily ?? '').startsWith('Ubuntu'), 'diagrams use Ubuntu too');
ok(
  Object.values(light).every((v) => typeof v === 'string' && v !== ''),
  'no empty theme variables',
);

if (failures > 0) {
  console.error(`\n${failures}/${checks} checks failed`);
  process.exit(1);
} else {
  console.log(`All ${checks} checks passed`);
}
