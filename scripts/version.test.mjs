#!/usr/bin/env node
// Tests for the release-versioning scripts. Run: node scripts/version.test.mjs

import { applyBump, bumpFor, latestTag, resolve } from './next-version.mjs';
import { buildTag, stampHtml } from './stamp-build.mjs';

let failures = 0;
let checks = 0;
const ok = (cond, label) => {
  checks += 1;
  if (!cond) {
    failures += 1;
    console.error(`  FAIL  ${label}`);
  }
};
const eq = (actual, expected, label) =>
  ok(actual === expected, `${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);

// --- latestTag: semver order, not lexicographic ------------------------------
eq(latestTag(['v1.9.0', 'v1.10.0', 'v1.2.0']), 'v1.10.0', 'v1.10.0 beats v1.9.0');
eq(latestTag(['v0.1.0']), 'v0.1.0', 'single tag');
eq(latestTag([]), null, 'no tags');
eq(latestTag(['nightly', 'v1.0.0', 'v1.0.0-rc1']), 'v1.0.0', 'non-semver tags ignored');
eq(latestTag(['v2.0.0', 'v10.0.0']), 'v10.0.0', 'double-digit major');

// --- bumpFor -----------------------------------------------------------------
eq(bumpFor(['feat: add ladder']), 'minor', 'feat is a minor');
eq(bumpFor(['fix: correct budget rounding']), 'patch', 'fix is a patch');
eq(bumpFor(['perf: faster parse', 'docs: readme']), 'patch', 'perf is a patch');
eq(bumpFor(['feat!: drop legacy import']), 'major', 'bang is a major');
eq(bumpFor(['feat(ui): x\n\nBREAKING CHANGE: tiers reset']), 'major', 'breaking footer is a major');
eq(bumpFor(['feat: a', 'fix: b']), 'minor', 'highest bump wins');
eq(bumpFor(['fix: a', 'feat!: b']), 'major', 'major beats all');
eq(bumpFor(['docs: tidy', 'chore: deps']), null, 'docs and chore alone do not release');
eq(bumpFor(['just some words']), null, 'non-conventional messages are ignored');
eq(bumpFor([]), null, 'no commits, no bump');
eq(bumpFor(['feat(scope): with scope']), 'minor', 'scoped type parsed');

// --- applyBump ---------------------------------------------------------------
eq(applyBump('1.2.3', 'major'), '2.0.0', 'major resets minor and patch');
eq(applyBump('1.2.3', 'minor'), '1.3.0', 'minor resets patch');
eq(applyBump('1.2.3', 'patch'), '1.2.4', 'patch increments');
eq(applyBump('1.2.3', null), '1.2.3', 'no bump, no change');
eq(applyBump('0.9.9', 'minor'), '0.10.0', 'minor crosses ten');

// --- resolve -----------------------------------------------------------------
eq(resolve({ tags: [], messages: ['anything'] }).next, '0.1.0', 'first release is 0.1.0');
eq(resolve({ tags: [], messages: [] }).next, '0.1.0', 'first release even with no parsed commits');
eq(resolve({ tags: ['v1.4.2'], messages: ['feat: x'] }).next, '1.5.0', 'feat after v1.4.2');
eq(resolve({ tags: ['v1.4.2'], messages: ['docs: x'] }).next, '1.4.2', 'docs-only keeps the version');
eq(resolve({ tags: ['v1.4.2'], messages: ['docs: x'] }).bump, null, 'docs-only reports no bump');
eq(resolve({ tags: ['v1.4.2'], messages: [] }).current, '1.4.2', 'current is reported without the v');

// --- buildTag / stampHtml ----------------------------------------------------
const date = new Date('2026-07-31T12:00:00Z');
eq(
  buildTag('1.3.0', date, ''),
  'v1.3.0 · built 31 July 2026',
  'plain build tag matches the mehedi.me shape',
);
ok(
  buildTag('1.3.0', date, 'https://github.com/o/r').includes(
    '<a href="https://github.com/o/r/releases/tag/v1.3.0">v1.3.0</a>',
  ),
  'build tag links to the release when a repo url is given',
);

const html = '<footer><span class="version">local build</span></footer>';
eq(
  stampHtml(html, 'v1.3.0 · built 31 July 2026'),
  '<footer><span class="version">v1.3.0 · built 31 July 2026</span></footer>',
  'stamping replaces the placeholder text',
);
ok(
  stampHtml('<span class="version" id="x">a</span><span class="version">b</span>', 'T') ===
    '<span class="version" id="x">T</span><span class="version">T</span>',
  'stamps every version span, with or without extra attributes',
);
eq(stampHtml('<p>no version span here</p>', 'T'), '<p>no version span here</p>', 'other markup untouched');

if (failures > 0) {
  console.error(`\n${failures}/${checks} versioning checks failed`);
  process.exit(1);
}
console.log(`All ${checks} versioning checks passed`);
