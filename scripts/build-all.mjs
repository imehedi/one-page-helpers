#!/usr/bin/env node
// Runs every app's own pipeline, the same way CI does.
//
//   node scripts/build-all.mjs          build each app
//   node scripts/build-all.mjs --test   run each app's full gate (npm run all)

import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const full = process.argv.includes('--test');

function run(cmd, args, cwd) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('close', (code) => done(code === 0));
  });
}

const entries = await readdir(join(root, 'apps'), { withFileTypes: true });
const apps = entries.filter((e) => e.isDirectory()).map((e) => e.name);

let failed = false;
for (const app of apps) {
  const dir = join(root, 'apps', app);
  try {
    await stat(join(dir, 'package.json'));
  } catch {
    continue;
  }
  console.log(`\n=== ${app} ===`);
  const ok = await run('npm', ['run', full ? 'all' : 'build'], dir);
  if (!ok) failed = true;
}

if (failed) {
  console.error('\nOne or more apps failed.');
  process.exit(1);
}
console.log(`\nAll ${apps.length} app(s) ${full ? 'passed' : 'built'}.`);
