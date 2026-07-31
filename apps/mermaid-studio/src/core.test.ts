// core.test.ts — Node-runnable unit tests for the studio's domain logic.
// Bundled by `node build.mjs --test`, executed with `node dist/core.test.cjs`.

import {
  DARK_PALETTE,
  DIAGRAM_KINDS,
  LIGHT_PALETTE,
  STARTERS,
  applyTitle,
  detectKind,
  extractTitle,
  preflight,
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
