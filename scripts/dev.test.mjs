#!/usr/bin/env node
// Tests for the dev server's HTML injection, plus a guard on the built files.
//
// This exists because of a real bug: injecting at the FIRST `</body>` landed
// inside Mermaid's bundle (its sanitiser contains that string in a JS literal),
// which planted a `</script>` mid-bundle, closed the real script tag early and
// dumped the rest of the file onto the page as visible text.

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { JSDOM } from '../apps/mermaid-studio/node_modules/jsdom/lib/api.js';
import { injectReload } from './dev.mjs';

const root = resolve(new URL('..', import.meta.url).pathname);

let failures = 0;
let checks = 0;
const ok = (cond, label) => {
  checks += 1;
  if (!cond) {
    failures += 1;
    console.error(`  FAIL  ${label}`);
  }
};

const SNIPPET = '<script>/*reload*/</script>';

// --- injection targets the real end of the document -------------------------
ok(
  injectReload('<body>hi</body>', SNIPPET) === `<body>hi${SNIPPET}\n</body>`,
  'injects before the closing body tag',
);

// The case that broke: "</body>" inside a script literal, before the real one.
const tricky = `<body><script>var s="<x></body></x>";</script>\n</body></html>`;
const injected = injectReload(tricky, SNIPPET);
ok(injected.indexOf(SNIPPET) > injected.indexOf('var s='), 'injects AFTER a </body> that lives inside a script');
ok(
  injected.slice(0, injected.indexOf(SNIPPET)).split('<script').length === 2,
  'the snippet is not planted inside the existing script',
);
ok(injected.endsWith('</body></html>'), 'the document still ends properly');

ok(injectReload('<p>no body tag</p>', SNIPPET).endsWith(SNIPPET), 'a document without </body> still gets the snippet');

// --- the built files survive injection --------------------------------------
for (const app of ['error-budget', 'mermaid-studio']) {
  const file = join(root, 'apps', app, 'index.html');
  const html = await readFile(file, 'utf8');

  // The bundle must not contain a raw "</script" outside the real tags.
  const scriptCloses = [...html.matchAll(/<\/script/gi)].length;
  const scriptOpens = [...html.matchAll(/<script[\s>]/gi)].length;
  ok(scriptOpens === scriptCloses, `${app}: script tags balance (${scriptOpens} open, ${scriptCloses} close)`);

  const before = new JSDOM(html);
  const after = new JSDOM(injectReload(html, SNIPPET));

  const countBefore = before.window.document.querySelectorAll('*').length;
  const countAfter = after.window.document.querySelectorAll('*').length;
  ok(
    countAfter === countBefore + 1,
    `${app}: injection adds exactly one element (${countBefore} -> ${countAfter})`,
  );

  // The tell-tale of the bug: bundle code leaking into VISIBLE text. Script and
  // style contents are text nodes too, so they have to come out of the sample
  // before measuring — otherwise every page looks like it is leaking.
  const doc = after.window.document;
  const body = doc.body.cloneNode(true);
  body.querySelectorAll('script, style, template').forEach((n) => n.remove());
  const visible = (body.textContent ?? '').replace(/\s+/g, ' ').trim();

  ok(
    !/documentElement|createTextNode|querySelectorAll|=function\(/.test(visible),
    `${app}: no bundle code leaks into the visible text`,
  );
  ok(visible.length < 6000, `${app}: visible text stays small (${visible.length} chars)`);
}

if (failures > 0) {
  console.error(`\n${failures}/${checks} dev-server checks failed`);
  process.exit(1);
}
console.log(`All ${checks} dev-server checks passed`);
