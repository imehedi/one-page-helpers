// xlsx.test.ts — parses the real shipped workbooks as fixtures.
// Bundled for Node by `node build.mjs --test`; run with `node dist/xlsx.test.cjs`.

import { parseXlsxTiers } from './xlsx';

declare const process: { exit(code: number): void };
declare function require(name: string): { readFileSync(path: string): { buffer: ArrayBuffer; byteOffset: number; byteLength: number } };

const { readFileSync } = require('node:fs');

let failures = 0;
let checks = 0;

function ok(cond: boolean, label: string): void {
  checks += 1;
  if (!cond) {
    failures += 1;
    console.error(`  FAIL  ${label}`);
  }
}

function load(path: string): ArrayBuffer {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

async function main(): Promise<void> {
  // --- prefilled sample: five tiers, exact values -------------------------
  const sample = await parseXlsxTiers(load('assets/sla-tiers-sample.xlsx'));
  ok(sample.tiers.length === 5, `sample yields 5 tiers, got ${sample.tiers.length}`);
  ok(sample.skipped.length === 0, `sample skips nothing, got [${sample.skipped.join('; ')}]`);

  const names = sample.tiers.map((t) => t.name);
  ok(
    JSON.stringify(names) ===
      JSON.stringify([
        'Deferrable',
        'Core operations',
        'Business critical',
        'Operationally critical',
        'National infrastructure',
      ]),
    `sample names in order, got ${JSON.stringify(names)}`,
  );

  const av = sample.tiers.map((t) => t.availability);
  ok(JSON.stringify(av) === JSON.stringify([97.5, 99, 99.5, 99.9, 99.95]), `availabilities, got ${JSON.stringify(av)}`);

  const windows = sample.tiers.map((t) => t.weeklyServiceHours);
  ok(JSON.stringify(windows) === JSON.stringify([40, 60, 168, 168, 168]), `24x365 keyword maps to 168, got ${JSON.stringify(windows)}`);

  const bronze = sample.tiers[0];
  ok(bronze?.rtoMinutes === 7200, `5d RTO is 7200 min, got ${bronze?.rtoMinutes}`);
  ok(bronze?.rpoMinutes === null, 'Last backup RPO is null');
  ok(bronze?.metal === 'Bronze' && bronze?.maxTicket === 'P4', 'bronze metal and ticket');

  const cni = sample.tiers[4];
  ok(cni?.rtoMinutes === 0 && cni?.rpoMinutes === 0, 'Zero RTO/RPO parse to 0');
  ok(cni?.replication === 'Sync + mirror' && cni?.secondarySite === 'Hot', 'CNI continuity fields');

  const gold = sample.tiers[2];
  ok(gold?.rpoMinutes === 15, `15m RPO, got ${gold?.rpoMinutes}`);
  ok(gold?.drTest === 'Annual', 'DR test text carried through');

  // --- template: header only, no data rows --------------------------------
  const template = await parseXlsxTiers(load('assets/sla-tiers-template.xlsx'));
  ok(template.tiers.length === 0, `template yields no tiers, got ${template.tiers.length}`);
  ok(template.skipped.length === 0, 'template skips nothing');

  // --- garbage rejection ---------------------------------------------------
  let threw = false;
  try {
    await parseXlsxTiers(new TextEncoder().encode('definitely not a zip').buffer as ArrayBuffer);
  } catch {
    threw = true;
  }
  ok(threw, 'non-zip input throws');

  if (failures > 0) {
    console.error(`\n${failures}/${checks} xlsx checks failed`);
    process.exit(1);
  }
  console.log(`All ${checks} xlsx checks passed`);
}

void main();
