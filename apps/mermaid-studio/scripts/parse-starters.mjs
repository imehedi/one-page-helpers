// Validates every starter against Mermaid's real parser, so a broken starter
// can never ship. Mermaid needs a DOM, so jsdom provides the globals.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
// navigator is a getter-only global in modern Node; define it instead.
if (!('navigator' in globalThis) || globalThis.navigator === undefined) {
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
}
for (const key of ['Node', 'Element', 'HTMLElement', 'SVGElement', 'DOMParser', 'XMLSerializer', 'getComputedStyle']) {
  if (globalThis[key] === undefined) globalThis[key] = dom.window[key];
}

const { default: mermaid } = await import('mermaid');
const { STARTERS } = await import('../dist/starters.mjs');

mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base' });

let failures = 0;
for (const s of STARTERS) {
  try {
    await mermaid.parse(s.code);
    console.log(`  ok    ${s.id.padEnd(10)} ${s.label}`);
  } catch (err) {
    failures += 1;
    console.error(`  FAIL  ${s.id.padEnd(10)} ${(err && err.message) || err}`);
  }
}

if (failures > 0) {
  console.error(`\n${failures}/${STARTERS.length} starters failed to parse`);
  process.exit(1);
}
console.log(`All ${STARTERS.length} starters parse under Mermaid`);
