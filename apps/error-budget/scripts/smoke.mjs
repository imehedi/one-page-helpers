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
// Computed display, walking ancestors: layout rules like `display: flex` can
// override the user-agent [hidden] rule, and jsdom's getComputedStyle resolves
// each element in isolation rather than inheriting a hidden ancestor.
const shown = (sel) => {
  let el = document.querySelector(sel);
  if (el === null) return false;
  for (; el && el !== document.documentElement; el = el.parentElement) {
    if (dom.window.getComputedStyle(el).display === 'none') return false;
  }
  return true;
};

// Forward mode boots with 99.9% over a 730 h month: 43m 48s.
ok(text('.headline .big') === '43m 48s', `forward headline, got "${text('.headline .big')}"`);
ok(document.querySelectorAll('#f-nines .chip').length === 6, 'six nines preset chips');
ok(document.querySelectorAll('.ladder .rung').length === 9, 'nine ladder rungs');
ok(document.querySelector('.rung.is-current .rung-pct')?.textContent === '99.9%', 'ladder highlights 99.9');

// The ladder is vertical and descends: most nines at the top.
const rungPcts = [...document.querySelectorAll('.rung .rung-pct')].map((n) => parseFloat(n.textContent));
ok(
  rungPcts.every((v, i) => i === 0 || v < rungPcts[i - 1]),
  `rungs descend from the most stringent, got ${JSON.stringify(rungPcts)}`,
);
ok(rungPcts[0] === 99.999 && rungPcts[rungPcts.length - 1] === 90, 'ladder spans 99.999 down to 90');
const barWidths = [...document.querySelectorAll('.rung-bar i')].map((n) => parseFloat(n.style.width));
ok(
  barWidths.every((v, i) => i === 0 || v > barWidths[i - 1]),
  'bars lengthen as the target loosens',
);
ok(barWidths[0] >= 4 && barWidths[barWidths.length - 1] <= 100, 'bar widths stay in range');

// Section bands alternate, and benchmarks sit below the tiers.
const bands = [...document.querySelectorAll('main .band')].map((s) => ({
  tone: s.classList.contains('band-a') ? 'a' : 'b',
  name: s.className.split(' ').pop(),
}));
ok(bands.length === 3, `three bands, got ${bands.length}`);
ok(
  JSON.stringify(bands.map((b) => b.name)) === JSON.stringify(['converter', 'tiers', 'benchmarks']),
  `order is converter, tiers, benchmarks, got ${JSON.stringify(bands.map((b) => b.name))}`,
);
ok(
  bands.every((b, i) => i === 0 || b.tone !== bands[i - 1].tone),
  'band tones alternate',
);
ok(
  [...document.querySelectorAll('main .band')].every((s) => s.querySelector(':scope > .band-inner')),
  'every band has an inner container for padding',
);

// Tab labels name the two viewpoints.
ok(text('#tab-forward') === 'Nines → Budget', `forward tab label, got "${text('#tab-forward')}"`);
ok(text('#tab-reverse') === 'Budget → Nines', `reverse tab label, got "${text('#tab-reverse')}"`);

// Only the active viewpoint's fields are on screen.
ok(shown('#pane-forward'), 'forward pane visible on boot');
ok(!shown('#pane-reverse'), 'reverse pane not rendered on boot');
ok(shown('#f-availability'), 'availability input visible in forward mode');
ok(!shown('#r-amount'), 'affordable-downtime input hidden in forward mode');

// Tiers start EMPTY: guided empty state with its three actions.
ok(document.querySelectorAll('#tier-body tr').length === 0, 'no tier rows on boot');
ok(shown('#tier-empty'), 'empty state visible');
ok(!shown('.table-wrap'), 'table not rendered while empty');
ok(!shown('#f-window-custom-wrap'), 'custom-window field hidden until selected');
ok(document.querySelector('#btn-empty-add') !== null, 'empty state offers Add');
ok(document.querySelector('#btn-template') !== null, 'empty state offers template download');
ok(document.querySelector('#btn-empty-upload') !== null, 'empty state offers upload');

// The Excel template is embedded in the page (base64 in the bundle).
ok(html.includes('sla-tiers-template.xlsx'), 'template filename present');
ok(/UEsDB/.test(html), 'base64 zip payload embedded');

// Reverse mode: the forward viewpoint's fields must leave the screen entirely.
document.querySelector('#tab-reverse').click();
ok(text('.headline .big') === '99.4521%', `reverse headline, got "${text('.headline .big')}"`);
ok(text('.tier-hits').includes('No tiers defined yet'), 'reverse explains empty tiers');
ok(shown('#pane-reverse'), 'reverse pane visible after switching');
ok(!shown('#pane-forward'), 'forward pane leaves the screen in reverse mode');
ok(!shown('#f-availability'), 'availability target hidden in reverse mode');
ok(!shown('#f-nines'), 'common targets hidden in reverse mode');
ok(shown('#r-amount') && shown('#r-window'), 'downtime and window are the reverse inputs');

// Affordable downtime precedes service window in the reverse pane.
const reverseOrder = [...document.querySelectorAll('#pane-reverse label')].map((l) => l.textContent.trim());
ok(
  reverseOrder.indexOf('Affordable downtime') >= 0 &&
    reverseOrder.indexOf('Affordable downtime') < reverseOrder.indexOf('Service window'),
  `downtime before window, got ${JSON.stringify(reverseOrder)}`,
);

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

// Benchmarks render, and the clickable ones load into the converter.
const benches = document.querySelectorAll('#bench-grid .bench');
ok(benches.length >= 8, `benchmark cards render, got ${benches.length}`);
ok(text('#bench-grid').includes('99.999999999%'), 'eleven nines shown');
ok(text('#bench-grid').includes('pacemakers'), 'the 100% caveat is quoted');
ok(document.querySelector('[data-bench="bm-s3-durability"]') === null, 'durability card is not clickable');
ok(document.querySelector('[data-bench="bm-hundred"]') === null, '100% card is not clickable');
document.querySelector('#tab-forward').click();
document.querySelector('[data-bench="bm-ec2-multi-az"]').click();
ok(document.querySelector('#f-availability').value === '99.99', 'benchmark loads into the converter');
ok(text('.headline .big') === '4m 23s', `EC2 multi-AZ budget, got "${text('.headline .big')}"`);

// Theme: light by default here (jsdom reports no dark preference), toggles to dark.
const root = document.documentElement;
ok(root.getAttribute('data-theme') === null, 'light theme by default');
document.querySelector('#btn-theme').click();
ok(root.getAttribute('data-theme') === 'dark', 'toggle switches to dark');
ok(dom.window.localStorage.getItem('slacalc.theme') === 'dark', 'theme choice persisted');
ok(
  document.querySelector('#btn-theme').getAttribute('aria-label') === 'Switch to light theme',
  'toggle label follows state',
);
document.querySelector('#btn-theme').click();
ok(root.getAttribute('data-theme') === null, 'toggle switches back to light');
ok(/data-theme="dark"/.test(html), 'dark theme tokens present in the stylesheet');

// Build tag: unstamped locally, and shaped so CI can stamp it.
const version = document.querySelector('footer .version');
ok(version !== null, 'footer carries a version element');
ok(version.textContent.trim() === 'local build', `local build label, got "${version?.textContent}"`);

// Analytics tag present on the built page.
ok(html.includes('G-PNL7YF93WL'), 'analytics measurement id present');
ok(html.includes('googletagmanager.com/gtag/js'), 'gtag script referenced');

// Ubuntu-only typography.
ok(html.includes('family=Ubuntu'), 'Ubuntu font requested');
ok(!/Geist|Syne|Manrope|JetBrains/.test(html), 'no other font families remain');

if (failures > 0) {
  console.error(`\nSmoke test: ${failures} failure(s)`);
  process.exit(1);
}
console.log('Smoke test passed');
