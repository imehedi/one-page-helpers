// core.test.ts — Node-runnable unit tests for the domain logic.
// Bundled by `node build.mjs --test`, executed with `node dist/test.cjs`.

import {
  BENCHMARKS,
  availabilityFromDowntime,
  defaultTiers,
  errorBudgetMinutes,
  normaliseHeader,
  parseObjectiveText,
  parseWindowText,
  tierFromRecord,
  formatAvailability,
  formatDuration,
  formatNines,
  formatObjective,
  ladderStopBelow,
  matchingTiers,
  ninesOf,
  parseTiers,
  periodById,
  serializeTiers,
  serviceLabel,
  windowMinutes,
} from './core';

// Minimal Node global declaration; avoids a @types/node dependency for one call.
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

function close(actual: number, expected: number, label: string, eps = 1e-6): void {
  ok(Math.abs(actual - expected) <= eps, `${label} (got ${actual}, want ${expected})`);
}

// --- window minutes ---------------------------------------------------------
close(windowMinutes(24, 168), 1440, 'full day is 1440 min');
close(windowMinutes(8760, 168), 525600, 'full year is 525600 min');
close(windowMinutes(730, 40), 730 * 60 * (40 / 168), 'business-hours month scales by 40/168');
close(windowMinutes(24, 9999), 1440, 'weekly hours clamp to 168');
close(windowMinutes(24, -5), 1440 * (1 / 168), 'weekly hours clamp up to 1');

// --- error budget (known SLA table values) ----------------------------------
close(errorBudgetMinutes(99.9, 8760 / 12, 168), 43.8, '99.9% monthly budget is 43.8 min');
close(errorBudgetMinutes(99.99, 8760, 168), 52.56, '99.99% yearly budget is 52.56 min');
close(errorBudgetMinutes(99.5, 24, 168), 7.2, '99.5% daily budget is 7.2 min');
close(errorBudgetMinutes(100, 8760, 168), 0, '100% has zero budget');

// --- reverse calculation ----------------------------------------------------
close(availabilityFromDowntime(43.8, 8760 / 12, 168), 99.9, '43.8 min/month implies 99.9%');
close(availabilityFromDowntime(0, 730, 168), 100, 'zero downtime is 100%');

// Round trip across a spread of targets and windows.
for (const pct of [90, 99, 99.9, 99.999]) {
  for (const weekly of [168, 60, 40]) {
    const budget = errorBudgetMinutes(pct, 730, weekly);
    close(availabilityFromDowntime(budget, 730, weekly), pct, `round-trip ${pct}% @ ${weekly}h/wk`, 1e-9);
  }
}

// --- nines ------------------------------------------------------------------
close(ninesOf(99.9), 3, '99.9 is three nines', 1e-9);
close(ninesOf(90), 1, '90 is one nine', 1e-9);
ok(ninesOf(100) === Infinity, '100% is infinite nines');
ok(ladderStopBelow(99.93) === 99.9, 'ladder stop below 99.93 is 99.9');
ok(ladderStopBelow(50) === null, 'no ladder stop below 50');
ok(ladderStopBelow(99.95) === 99.95, 'exact stop matches itself');

// --- formatting -------------------------------------------------------------
ok(formatDuration(43.8) === '43m 48s', `43.8 min formats as 43m 48s, got "${formatDuration(43.8)}"`);
ok(formatDuration(1314) === '21h 54m', `1314 min formats as 21h 54m, got "${formatDuration(1314)}"`);
ok(formatDuration(0.0144) === '864 ms', `0.0144 min formats as 864 ms, got "${formatDuration(0.0144)}"`);
ok(formatDuration(0) === '0s', 'zero minutes is 0s');
ok(formatDuration(26280) === '18d 6h', `18.25 days formats as 18d 6h, got "${formatDuration(26280)}"`);
ok(formatAvailability(99.9) === '99.9', 'availability trims zeros');
ok(formatAvailability(99.95683) === '99.9568', 'availability caps at 4 decimals');
ok(formatNines(3.0000001) === '3', 'nines trims .0');
ok(formatNines(2.301) === '2.3', 'nines keeps one decimal');
ok(formatObjective(0, 'n/a') === 'Zero', 'zero objective reads Zero');
ok(formatObjective(null, 'Last backup') === 'Last backup', 'null objective uses label');
ok(formatObjective(480, '') === '8h', `480 min objective is 8h, got "${formatObjective(480, '')}"`);
ok(serviceLabel(168) === '24 × 365', '168h window label');
ok(serviceLabel(40).includes('09:00'), '40h window label mentions 09:00');

// --- tiers ------------------------------------------------------------------
const tiers = defaultTiers();
ok(tiers.length === 5, 'five default tiers');
ok(new Set(tiers.map((t) => t.id)).size === tiers.length, 'tier ids unique');

const strict = matchingTiers(99.96, 168, tiers);
ok(strict.length === 5, '99.96% @ 24x7 satisfies every default tier');
const loose = matchingTiers(99.2, 168, tiers);
ok(
  loose.every((t) => t.availability <= 99.2) && loose.length === 2,
  '99.2% @ 24x7 satisfies exactly the two sub-99.5 tiers',
);
const narrow = matchingTiers(99.99, 40, tiers);
ok(narrow.length === 1 && narrow[0]?.id === 'tier-deferrable', 'a 40h window only fits 40h tiers');

// --- serialisation ----------------------------------------------------------
const round = parseTiers(serializeTiers(tiers));
ok(round !== null && round.length === tiers.length, 'serialise/parse round-trips');
ok(
  JSON.stringify(round) === JSON.stringify(tiers),
  'round-tripped tiers are structurally identical',
);
ok(parseTiers('not json') === null, 'garbage input rejected');
ok(parseTiers('{"a":1}') === null, 'wrong shape rejected');
ok(parseTiers('[]') === null, 'empty array rejected');
const partial = parseTiers(
  '[{"name":"Ok","availability":99.5},{"name":"","availability":99},{"name":"Bad","availability":250}]',
);
ok(partial !== null && partial.length === 1 && partial[0]?.name === 'Ok', 'invalid entries dropped');
ok(partial !== null && partial[0]?.maxTicket === 'P3', 'missing fields take defaults');

// --- spreadsheet cell parsing ----------------------------------------------
ok(parseObjectiveText('8h', 'rto') === 480, '8h is 480 min');
ok(parseObjectiveText('15m', 'rpo') === 15, '15m is 15 min');
ok(parseObjectiveText('5d', 'rto') === 7200, '5d is 7200 min');
ok(parseObjectiveText('90', 'rto') === 90, 'bare number is minutes');
ok(parseObjectiveText('Zero', 'rpo') === 0, 'Zero is 0');
ok(parseObjectiveText('Last backup', 'rpo') === null, 'Last backup is null RPO');
ok(parseObjectiveText('None', 'rto') === null, 'None is null RTO');
ok(parseObjectiveText('', 'rto') === null, 'empty cell is null');
ok(parseObjectiveText('soonish', 'rto') === undefined, 'nonsense is rejected');

ok(parseWindowText('24x365') === 168, '24x365 keyword');
ok(parseWindowText('24 x 7') === 168, '24 x 7 keyword');
ok(parseWindowText('40') === 40, 'numeric hours');
ok(parseWindowText('business hours') === 40, 'business keyword');
ok(parseWindowText('extended') === 60, 'extended keyword');
ok(parseWindowText('200') === null, 'out-of-range rejected');
ok(parseWindowText('whenever') === null, 'nonsense window rejected');

ok(normaliseHeader('Availability %') === 'availability', 'availability header');
ok(normaliseHeader('Service window (h/week)') === 'window', 'window header');
ok(normaliseHeader('DR test') === 'drtest', 'dr test header');
ok(normaliseHeader('Standby') === 'standby', 'standby header');
ok(normaliseHeader('Utterly unrelated') === null, 'unknown header is null');

const rec = tierFromRecord({
  name: 'Gold path',
  metal: 'gold',
  availability: '99.5%',
  window: '24x365',
  rto: '8h',
  rpo: '15m',
  replication: 'async',
  standby: 'warm',
  ticket: 'p2',
});
ok(rec.tier !== undefined, 'record builds a tier');
ok(rec.tier?.metal === 'Gold' && rec.tier?.maxTicket === 'P2', 'record normalises case');
ok(rec.tier?.availability === 99.5 && rec.tier?.weeklyServiceHours === 168, 'record parses numbers');
ok(rec.tier?.rtoMinutes === 480 && rec.tier?.rpoMinutes === 15, 'record parses objectives');
ok(tierFromRecord({ availability: '99' }).error !== undefined, 'nameless record errors');
ok(tierFromRecord({ name: 'X', availability: '250' }).error !== undefined, 'bad availability errors');
ok(tierFromRecord({ name: 'X', availability: '99', rto: 'gibberish' }).error !== undefined, 'bad RTO errors');

// --- benchmarks -------------------------------------------------------------
ok(BENCHMARKS.length >= 8, 'a useful number of benchmarks');
ok(new Set(BENCHMARKS.map((b) => b.id)).size === BENCHMARKS.length, 'benchmark ids unique');
ok(
  BENCHMARKS.every(
    (b) => b.availability === null || (b.availability > 0 && b.availability <= 100),
  ),
  'benchmark availabilities are valid percentages',
);
ok(
  BENCHMARKS.every((b) => b.availability !== null || (b.display ?? '') !== ''),
  'non-availability benchmarks carry a display figure',
);
ok(
  BENCHMARKS.every((b) => b.weeklyServiceHours >= 1 && b.weeklyServiceHours <= 168),
  'benchmark windows are in range',
);
ok(
  BENCHMARKS.every((b) => b.note.length > 40 && b.org.length > 0 && b.label.length > 0),
  'every benchmark carries an explanatory note, org and label',
);

// The two anchors of the set, checked as published figures.
const s3 = BENCHMARKS.find((b) => b.id === 'bm-s3-durability');
ok(s3?.availability === null && s3?.display === '99.999999999%', 'S3 durability is eleven nines and not an uptime figure');
const hundred = BENCHMARKS.find((b) => b.id === 'bm-hundred');
ok(hundred?.availability === 100, '100% benchmark present');
close(errorBudgetMinutes(hundred?.availability ?? 0, 730, 168), 0, '100% budgets zero downtime');
const ec2 = BENCHMARKS.find((b) => b.id === 'bm-ec2-multi-az');
close(errorBudgetMinutes(ec2?.availability ?? 0, 730, 168), 4.38, 'EC2 multi-AZ is ~4.4 min/month');

// --- period lookup ----------------------------------------------------------
close(periodById('month').hours, 730, 'month is 730 h');
ok(periodById('year').label === 'Year', 'year label');

// ---------------------------------------------------------------------------
if (failures > 0) {
  console.error(`\n${failures}/${checks} checks failed`);
  process.exit(1);
} else {
  console.log(`All ${checks} checks passed`);
}
