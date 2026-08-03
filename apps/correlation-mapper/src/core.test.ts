// core.test.ts — unit tests for the pure layers: tabular reading, column
// guessing, graph building and the analysis maths.

import {
  ColumnChoice,
  columnStats,
  guessColumns,
  isNumericColumn,
  parseDelimited,
  parseDelimitedLine,
  sniffDelimiter,
  toRows,
  validateChoice,
} from './tabular';
import { buildGraph, guessSeparator, splitGroup, type Row } from './graph';
import {
  analyse,
  analysisToCSV,
  articulationPoints,
  betweennessCentrality,
  blastRadius,
  depthFrom,
  detectEntries,
  groupBoundary,
  heavyEdges,
  heaviestPaths,
  reciprocalPairs,
  stronglyConnectedComponents,
  sunburstHierarchy,
  weightGini,
} from './analysis';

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
function close(a: number, b: number, label: string, eps = 1e-6): void {
  ok(Math.abs(a - b) <= eps, `${label} (got ${a}, want ${b})`);
}

/* ── delimited parsing ─────────────────────────────────────────────────── */
eq(parseDelimitedLine('a,b,3', ','), ['a', 'b', '3'], 'plain csv line');
eq(parseDelimitedLine('"A, Inc",b,3', ','), ['A, Inc', 'b', '3'], 'quoted comma');
eq(parseDelimitedLine('"say ""hi""",b,3', ','), ['say "hi"', 'b', '3'], 'doubled quotes');
eq(parseDelimitedLine('a\tb\t3', '\t'), ['a', 'b', '3'], 'tab delimited');

eq(sniffDelimiter('a,b,c\n1,2,3'), ',', 'comma sniffed');
eq(sniffDelimiter('a\tb\tc\n1\t2\t3'), '\t', 'tab sniffed');
eq(sniffDelimiter('a;b;c\n1;2;3'), ';', 'semicolon sniffed');

const csv = parseDelimited('From,To,Count\nweb,api,10\napi,db,7\n');
eq(csv.headers, ['From', 'To', 'Count'], 'headers read');
eq(csv.rows.length, 2, 'two data rows');
eq(csv.rows[0], ['web', 'api', '10'], 'first row');
eq(parseDelimited('').headers.length, 0, 'empty text yields nothing');
eq(parseDelimited('a,b,c').rows.length, 0, 'header-only file has no rows');

/* ── column guessing ───────────────────────────────────────────────────── */
ok(isNumericColumn([['a', '1'], ['b', '2']], 1), 'numeric column detected');
ok(!isNumericColumn([['a', '1'], ['b', 'x']], 0), 'text column not numeric');
ok(isNumericColumn([['a', '1,200']], 1), 'thousands separators still numeric');

const guessed = guessColumns(csv);
eq(guessed, { source: 0, target: 1, value: 2 }, 'columns guessed by header name');

const oddOrder = parseDelimited('Weight,Destination,Origin\n5,b,a\n');
eq(guessColumns(oddOrder), { source: 2, target: 1, value: 0 }, 'guessing follows names, not position');

const noHeaders = parseDelimited('x,y,z\nweb,api,10\napi,db,7\n');
const fallback = guessColumns(noHeaders);
ok(fallback !== null && fallback.value === 2, 'falls back to the numeric column for value');

eq(guessColumns(parseDelimited('a,b\n1,2\n')), null, 'fewer than three columns cannot be mapped');

/* ── column profiling ──────────────────────────────────────────────────── */
const stats = columnStats(csv);
eq(stats.length, 3, 'every column is profiled');
eq(stats[0]?.header, 'From', 'header carried through');
eq(stats[0]?.distinct, 2, 'distinct values counted');
eq(stats[0]?.filled, 2, 'filled cells counted');
eq(stats[2]?.numeric, true, 'the count column is seen as numeric');
eq(stats[0]?.numeric, false, 'a name column is not numeric');
ok((stats[0]?.sample.length ?? 0) > 0, 'a sample value is offered for the chooser');
eq(columnStats(parseDelimited('a,b,c')).every((s2) => s2.filled === 0), true, 'a header-only file profiles as empty');

/* ── mapping validation ────────────────────────────────────────────────── */
eq(validateChoice(csv, { source: 0, target: 1, value: 2 }), null, 'a sensible mapping passes');
ok(
  validateChoice(csv, { source: 0, target: 0, value: 2 })?.warningOnly === false,
  'the same column at both ends is refused',
);
ok(
  /different/i.test(validateChoice(csv, { source: 0, target: 0, value: 2 })?.message ?? ''),
  'and the reason names the problem',
);
ok(
  validateChoice(csv, { source: 0, target: 1, value: 1 })?.warningOnly === false,
  'a text column as the count is refused',
);
ok(
  /numbers|count/i.test(validateChoice(csv, { source: 0, target: 1, value: 1 })?.message ?? ''),
  'and says the count must be numeric',
);
ok(
  validateChoice(csv, { source: 2, target: 1, value: 2 })?.warningOnly === false,
  'reusing the count column as an end is refused',
);
// A numeric column as one end is unusual but legal — warn, do not block.
const numericEnds = parseDelimited('Year,To,Count\n2024,api,10\n2025,db,7\n');
const warned = validateChoice(numericEnds, { source: 0, target: 1, value: 2 });
ok(warned?.warningOnly === true, 'a numeric name column warns rather than blocks');

/* ── row extraction ────────────────────────────────────────────────────── */
const choice: ColumnChoice = { source: 0, target: 1, value: 2 };
const extracted = toRows(csv, choice);
eq(extracted.rows.length, 2, 'rows extracted');
eq(extracted.rows[0], { source: 'web', target: 'api', value: 10 }, 'row shape');
eq(extracted.skipped, 0, 'nothing skipped from clean data');

const messy = parseDelimited('From,To,Count\nweb,api,10\n,api,5\nweb,,5\nweb,api,notanumber\n');
const messyOut = toRows(messy, choice);
eq(messyOut.rows.length, 1, 'blank endpoints and bad numbers are skipped');
eq(messyOut.skipped, 3, 'skipped rows are counted');

/* ── grouping ──────────────────────────────────────────────────────────── */
eq(splitGroup('team/service', '/'), { group: 'team', leaf: 'service' }, 'split on slash');
eq(splitGroup('nogroup', '/'), { group: 'nogroup', leaf: 'nogroup' }, 'no separator, no split');
eq(splitGroup('a/b', ''), { group: 'a/b', leaf: 'a/b' }, 'empty separator disables grouping');
eq(
  guessSeparator(['a/one', 'a/two', 'b/three', 'b/four']),
  '/',
  'separator guessed from the names',
);
eq(guessSeparator(['alpha', 'beta', 'gamma']), '', 'no separator when names are flat');

/* ── graph building ────────────────────────────────────────────────────── */
const rows: Row[] = [
  { source: 'web', target: 'api', value: 10 },
  { source: 'web', target: 'api', value: 5 }, // duplicate pair, must sum
  { source: 'api', target: 'db', value: 7 },
  { source: 'db', target: 'db', value: 3 }, // self loop
];
const g = buildGraph(rows);
eq(g.edges.length, 2, 'duplicate pairs are summed into one edge');
eq(g.edges.find((e) => e.target === 'api')?.w, 15, 'duplicate weights summed');
eq(g.selfLoops.length, 1, 'self loop held aside');
eq(g.selfLoops[0], { id: 'db', w: 3 }, 'self loop recorded');
eq(g.nodes.length, 3, 'three distinct nodes');
eq(g.total, 22, 'total excludes self loops');

const web = g.nodes.find((n) => n.id === 'web');
eq(web?.outW, 15, 'outbound weight');
eq(web?.inDeg, 0, 'web has nothing pointing at it');
const api = g.nodes.find((n) => n.id === 'api');
eq(api?.deps.size, 1, 'api has one upstream');
eq(api?.feeds.size, 1, 'api has one downstream');

eq(buildGraph([]).nodes.length, 0, 'empty input yields an empty graph');
eq(buildGraph(rows, { minWeight: 8 }).edges.length, 1, 'minWeight filters light edges');

/* ── analysis maths ────────────────────────────────────────────────────── */
// A ─ B ─ C : B is the cut point.
const chain = buildGraph([
  { source: 'A', target: 'B', value: 1 },
  { source: 'B', target: 'C', value: 1 },
]);
ok(articulationPoints(chain).has('B'), 'middle of a chain is a cut point');
ok(!articulationPoints(chain).has('A'), 'an end of a chain is not a cut point');

const triangle = buildGraph([
  { source: 'A', target: 'B', value: 1 },
  { source: 'B', target: 'C', value: 1 },
  { source: 'C', target: 'A', value: 1 },
]);
eq(articulationPoints(triangle).size, 0, 'a cycle has no cut points');
eq(stronglyConnectedComponents(triangle).length, 1, 'the triangle is one strongly connected component');
eq(stronglyConnectedComponents(triangle)[0]?.length, 3, 'all three nodes are in the cycle');
eq(stronglyConnectedComponents(chain).length, 0, 'a chain has no cycles');

const btw = betweennessCentrality(chain);
ok((btw.get('B') ?? 0) > 0, 'the middle node carries betweenness');
eq(btw.get('A'), 0, 'a source carries no betweenness');

eq(detectEntries(chain), ['A'], 'entry is the node nothing points at');
ok(detectEntries(triangle).length > 0, 'a pure cycle still reports an entry');

const depth = depthFrom(chain, ['A']);
eq(depth.get('A'), 0, 'entry is depth 0');
eq(depth.get('C'), 2, 'two hops away is depth 2');

const recip = reciprocalPairs(
  buildGraph([
    { source: 'A', target: 'B', value: 3 },
    { source: 'B', target: 'A', value: 4 },
    { source: 'B', target: 'C', value: 1 },
  ]),
);
eq(recip.length, 1, 'one reciprocal pair found');
eq(recip[0], { a: 'A', b: 'B', ab: 3, ba: 4 }, 'reciprocal weights in both directions');

close(weightGini(buildGraph([
  { source: 'A', target: 'B', value: 5 },
  { source: 'C', target: 'D', value: 5 },
])), 0, 'equal weights give a Gini of zero');
ok(
  weightGini(buildGraph([
    { source: 'A', target: 'B', value: 100 },
    { source: 'C', target: 'D', value: 1 },
  ])) > 0.4,
  'one dominant edge gives a high Gini',
);

const blast = blastRadius(chain);
eq(blast.find((b) => b.id === 'C')?.dependents, 2, 'everything upstream depends on the sink');
eq(blast.find((b) => b.id === 'A')?.dependents, 0, 'nothing depends on the entry');

const heavy = heavyEdges(buildGraph(rows));
ok(heavy.heavy.length >= 1, 'heaviest edges reported');
ok(heavy.heavy[0] !== undefined && heavy.heavy[0].sharePct > 0, 'share of total computed');

const paths = heaviestPaths(chain, ['A']);
ok(paths.length >= 1, 'a path is found through the chain');
eq(paths[0]?.bottleneck, 1, 'bottleneck is the narrowest edge');

/* ── grouping analysis ─────────────────────────────────────────────────── */
const grouped = buildGraph(
  [
    { source: 'x/one', target: 'x/two', value: 5 },
    { source: 'x/one', target: 'y/three', value: 15 },
  ],
  { separator: '/' },
);
const boundary = groupBoundary(grouped);
ok(boundary !== null, 'grouping detected');
eq(boundary?.groups, 2, 'two groups');
close(boundary?.crossPct ?? 0, 75, 'cross-group share computed');
eq(groupBoundary(chain), null, 'no grouping when names are flat');

/* ── sunburst ──────────────────────────────────────────────────────────── */
const burst = sunburstHierarchy(grouped, 'in');
eq(burst.kind, 'root', 'sunburst root');
ok((burst.children?.length ?? 0) >= 1, 'sunburst has groups');
const leafTotal = (n: { value?: number; children?: unknown[] }): number => {
  const kids = (n.children ?? []) as { value?: number; children?: unknown[] }[];
  return kids.length ? kids.reduce((s, k) => s + leafTotal(k), 0) : n.value ?? 0;
};
eq(leafTotal(burst), 20, 'sunburst leaves sum to the total weight — every edge appears once');

/* ── composite ─────────────────────────────────────────────────────────── */
const a = analyse(buildGraph(rows));
ok(a.critical.length === 3, 'every node is scored');
ok(a.critical[0] !== undefined && a.critical[0].score >= (a.critical[1]?.score ?? 0), 'scores sorted');
ok(a.entries.includes('web'), 'entry detected in the composite');
ok(a.blast.length === 3, 'blast radius for every node');
ok(Number.isFinite(a.gini), 'gini computed');
ok(a.isolates.length === 0, 'nothing is isolated in a connected graph');

const csvOut = analysisToCSV(buildGraph(rows), a);
ok(csvOut.includes('## Criticality'), 'CSV export has a criticality section');
ok(csvOut.includes('## Blast radius'), 'CSV export has a blast radius section');
ok(!/capgemini|invent|sd studio/i.test(csvOut), 'CSV export carries no branding');

// A graph with an unreachable island
const island = analyse(
  buildGraph([
    { source: 'A', target: 'B', value: 1 },
    { source: 'X', target: 'Y', value: 1 },
  ]),
);
ok(island.isolates.length > 0, 'a disconnected island is reported as isolated');
eq(island.components.length, 2, 'two connected fragments detected');
eq(island.isolates.length, 2, 'the smaller fragment is the isolated one');
eq(analyse(buildGraph(rows)).components.length, 1, 'a connected graph is a single fragment');

if (failures > 0) {
  console.error(`\n${failures}/${checks} checks failed`);
  process.exit(1);
}
console.log(`All ${checks} checks passed`);
