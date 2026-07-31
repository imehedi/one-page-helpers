// Headless smoke test: boots the built index.html in jsdom and asserts the
// app renders, computes known values, starts with no tiers, and supports the
// add-a-tier flow end to end.
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const html = await readFile('index.html', 'utf8');
const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://localhost/' });
const { document } = dom.window;

let failures = 0;
const ok = (cond, label) => {
  if (!cond) {
    failures += 1;
    console.error(`  FAIL  ${label}`);
  }
};

const text = (sel) => document.querySelector(sel)?.textContent?.trim() ?? '';

// Forward mode boots with 99.9% over a 730 h month: 43m 48s.
ok(text('.headline .big') === '43m 48s', `forward headline, got "${text('.headline .big')}"`);
ok(document.querySelectorAll('#f-nines .chip').length === 6, 'six nines preset chips');
ok(document.querySelectorAll('.ladder .stop').length === 9, 'nine ladder stops');
ok(document.querySelector('.stop.is-current .pct')?.textContent === '99.9%', 'ladder highlights 99.9');

// Tiers start EMPTY: guided empty state with its three actions.
ok(document.querySelectorAll('#tier-body tr').length === 0, 'no tier rows on boot');
ok(!document.querySelector('#tier-empty').hidden, 'empty state visible');
ok(document.querySelector('.table-wrap').hidden, 'table hidden while empty');
ok(document.querySelector('#btn-empty-add') !== null, 'empty state offers Add');
ok(document.querySelector('#btn-template') !== null, 'empty state offers template download');
ok(document.querySelector('#btn-empty-upload') !== null, 'empty state offers upload');

// The Excel template is embedded in the page (base64 in the bundle).
ok(html.includes('sla-tiers-template.xlsx'), 'template filename present');
ok(/UEsDB/.test(html), 'base64 zip payload embedded');

// Reverse mode with no tiers explains what to do.
document.querySelector('#tab-reverse').click();
ok(text('.headline .big') === '99.4521%', `reverse headline, got "${text('.headline .big')}"`);
ok(text('.tier-hits').includes('No tiers defined yet'), 'reverse explains empty tiers');

// Add-a-tier flow from the empty state.
document.querySelector('#tab-forward').click();
document.querySelector('#btn-empty-add').click();
ok(document.querySelector('#tier-editor') !== null, 'editor opens from empty state');
document.querySelector('#ed-name').value = 'Gold path';
document.querySelector('#ed-availability').value = '99';
document
  .querySelector('#tier-editor')
  .dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
ok(document.querySelectorAll('#tier-body tr').length === 1, 'saved tier renders as a row');
ok(document.querySelector('#tier-empty').hidden, 'empty state hides once a tier exists');
ok(text('#tier-body').includes('Gold path'), 'tier name rendered');
const stored = JSON.parse(dom.window.sessionStorage.getItem('slacalc.v1.tiers'));
ok(stored.tiers.length === 1 && stored.tiers[0].name === 'Gold path', 'sessionStorage persisted the tier');

// Reverse mode now matches the new tier.
document.querySelector('#tab-reverse').click();
ok(text('.tier-hits').includes('Gold path'), 'reverse lists the new tier as supportable');

// Clear is two-step.
document.querySelector('#btn-reset').click();
ok(text('#btn-reset') === 'Confirm clear', 'clear arms first');
document.querySelector('#btn-reset').click();
ok(JSON.parse(dom.window.sessionStorage.getItem('slacalc.v1.tiers')).tiers.length === 0, 'clear empties the session');

// Ubuntu-only typography.
ok(html.includes('family=Ubuntu'), 'Ubuntu font requested');
ok(!/Geist|Syne|Manrope|JetBrains/.test(html), 'no other font families remain');

if (failures > 0) {
  console.error(`\nSmoke test: ${failures} failure(s)`);
  process.exit(1);
}
console.log('Smoke test passed');
