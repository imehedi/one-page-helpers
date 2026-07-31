#!/usr/bin/env node
// Derives the next semantic version from conventional-commit messages.
//
//   node scripts/next-version.mjs            -> next version, e.g. 1.3.0
//   node scripts/next-version.mjs --current  -> latest released version
//   node scripts/next-version.mjs --json     -> {current, next, bump, commits}
//
// Rules (Conventional Commits):
//   "!" after the type, or a BREAKING CHANGE footer -> major
//   feat                                            -> minor
//   fix | perf | refactor | revert                  -> patch
//   anything else (docs, chore, ci, style, test)    -> no release on its own
//
// With no tags in the repository the first release is 0.1.0.

import { execFileSync } from 'node:child_process';

const FIRST_RELEASE = '0.1.0';

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/** Highest vX.Y.Z tag, by semver order rather than commit date. */
export function latestTag(tags) {
  const parsed = tags
    .map((t) => {
      const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(t.trim());
      return m ? { tag: t.trim(), parts: [Number(m[1]), Number(m[2]), Number(m[3])] } : null;
    })
    .filter((x) => x !== null);
  if (parsed.length === 0) return null;
  parsed.sort((a, b) => {
    for (let i = 0; i < 3; i += 1) {
      if (a.parts[i] !== b.parts[i]) return a.parts[i] - b.parts[i];
    }
    return 0;
  });
  return parsed[parsed.length - 1].tag;
}

/** 'major' | 'minor' | 'patch' | null for a set of commit messages. */
export function bumpFor(messages) {
  let bump = null;
  const rank = { patch: 1, minor: 2, major: 3 };
  const raise = (b) => {
    if (bump === null || rank[b] > rank[bump]) bump = b;
  };

  for (const raw of messages) {
    const msg = raw.trim();
    if (msg === '') continue;
    const subject = msg.split('\n')[0];
    const header = /^(\w+)(\([^)]*\))?(!)?:/.exec(subject);

    if (/^BREAKING[ -]CHANGE:/m.test(msg) || (header && header[3] === '!')) {
      raise('major');
      continue;
    }
    if (!header) continue;
    const type = header[1].toLowerCase();
    if (type === 'feat') raise('minor');
    else if (['fix', 'perf', 'refactor', 'revert'].includes(type)) raise('patch');
  }
  return bump;
}

export function applyBump(version, bump) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  return version;
}

export function resolve({ tags, messages }) {
  const tag = latestTag(tags);
  const current = tag ? tag.replace(/^v/, '') : null;
  if (current === null) {
    // First release: any commit at all is enough to publish 0.1.0.
    return { current: null, next: FIRST_RELEASE, bump: 'initial' };
  }
  const bump = bumpFor(messages);
  return { current, next: bump ? applyBump(current, bump) : current, bump };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const tags = git(['tag', '--list', 'v*']).split('\n').filter(Boolean);
  const tag = latestTag(tags);
  const range = tag ? `${tag}..HEAD` : 'HEAD';
  const log = git(['log', range, '--format=%B%x00']);
  const messages = log.split('\0').map((m) => m.trim()).filter(Boolean);

  const result = resolve({ tags, messages });

  if (args.has('--current')) {
    process.stdout.write(`${result.current ?? FIRST_RELEASE}\n`);
  } else if (args.has('--json')) {
    process.stdout.write(`${JSON.stringify({ ...result, commits: messages.length })}\n`);
  } else {
    process.stdout.write(`${result.next}\n`);
  }
}

if (process.argv[1] && process.argv[1].endsWith('next-version.mjs')) main();
