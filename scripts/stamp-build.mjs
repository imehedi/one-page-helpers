#!/usr/bin/env node
// Stamps the release version and build date into every .html file in a
// directory tree, by replacing the contents of <span class="version">.
//
//   node scripts/stamp-build.mjs _site 1.3.0 https://github.com/owner/repo
//
// Committed sources read "local build"; only the deployed copies are stamped,
// so the working tree never carries a version that has not been released.

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const VERSION_SPAN = /(<span class="version"[^>]*>)([\s\S]*?)(<\/span>)/g;

export function buildTag(version, date, repoUrl) {
  const stamped = date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const label = `v${version}`;
  const link = repoUrl ? `<a href="${repoUrl}/releases/tag/v${version}">${label}</a>` : label;
  return `${link} · built ${stamped}`;
}

export function stampHtml(html, tag) {
  return html.replace(VERSION_SPAN, (_m, open, _inner, close) => `${open}${tag}${close}`);
}

async function* htmlFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(path);
    else if (entry.name.endsWith('.html')) yield path;
  }
}

async function main() {
  const [dir, version, repoUrl] = process.argv.slice(2);
  if (!dir || !version) {
    console.error('usage: stamp-build.mjs <dir> <version> [repoUrl]');
    process.exit(1);
  }
  const tag = buildTag(version, new Date(), repoUrl);
  let stamped = 0;
  for await (const file of htmlFiles(dir)) {
    const html = await readFile(file, 'utf8');
    const next = stampHtml(html, tag);
    if (next !== html) {
      await writeFile(file, next);
      stamped += 1;
    }
  }
  console.log(`stamped ${stamped} file(s) with ${tag.replace(/<[^>]+>/g, '')}`);
}

if (process.argv[1] && process.argv[1].endsWith('stamp-build.mjs')) await main();
