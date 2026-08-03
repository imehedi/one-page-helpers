#!/usr/bin/env node
// Development server: serves the site exactly as it deploys, rebuilds an app
// when its source changes, and reloads the browser.
//
//   node scripts/dev.mjs                     serve everything on :5173
//   node scripts/dev.mjs --app mermaid-studio  open straight into one app
//   node scripts/dev.mjs --port 8080
//
// Deliberately dependency-free: node's http and fs.watch are enough, and the
// repo's promise is that these tools need no network.

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { watch } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const port = Number(flag('port', 5173));
const onlyApp = flag('app', null);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

let buildId = Date.now();
let building = false;
let queued = false;

const LIVE_RELOAD = `
<script>
// dev only: poll for a new build and reload
(function () {
  var current = null;
  setInterval(function () {
    fetch('/__dev/build').then(function (r) { return r.text(); }).then(function (id) {
      if (current === null) { current = id; return; }
      if (id !== current) location.reload();
    }).catch(function () {});
  }, 700);
})();
</script>`;

async function listApps() {
  const entries = await readdir(join(root, 'apps'), { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((name) => (onlyApp ? name === onlyApp : true));
}

function runBuild(app) {
  return new Promise((done) => {
    const child = spawn('node', ['build.mjs'], {
      cwd: join(root, 'apps', app),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stdout.on('data', (d) => process.stdout.write(`  ${app}: ${d}`));
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('close', (code) => {
      if (code !== 0) console.error(`  ${app}: build failed\n${err}`);
      done(code === 0);
    });
  });
}

async function rebuild(app) {
  if (building) {
    queued = true;
    return;
  }
  building = true;
  const started = Date.now();
  const okBuild = await runBuild(app);
  building = false;
  if (okBuild) {
    buildId = Date.now();
    console.log(`  ${app}: rebuilt in ${Date.now() - started}ms — reloading`);
  }
  if (queued) {
    queued = false;
    await rebuild(app);
  }
}

/**
 * Insert the live-reload snippet at the document's real end.
 *
 * It must be the LAST `</body>`: a bundled library can contain that string
 * inside a JS literal (Mermaid's sanitiser does), and injecting there would
 * plant a `</script>` inside the bundle, closing the real script tag early and
 * dumping the rest of the file onto the page as text.
 */
export function injectReload(html, snippet) {
  const at = html.lastIndexOf('</body>');
  if (at === -1) return `${html}${snippet}`;
  return `${html.slice(0, at)}${snippet}\n${html.slice(at)}`;
}

async function serveFile(res, path) {
  try {
    const info = await stat(path);
    if (!info.isFile()) return false;
    let body = await readFile(path);
    const type = MIME[extname(path)] ?? 'application/octet-stream';
    // Inject live reload into any HTML we serve, without touching the file.
    if (type.startsWith('text/html')) {
      body = Buffer.from(injectReload(String(body), LIVE_RELOAD));
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const path = decodeURIComponent(url.pathname);

  if (path === '/__dev/build') {
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end(String(buildId));
    return;
  }

  // /            -> landing page
  // /apps/x/     -> that app's built index.html
  // /apps/x/...  -> that app's assets
  const candidates = [];
  if (path === '/') candidates.push(join(root, 'index.html'));
  else if (path.endsWith('/')) candidates.push(join(root, path, 'index.html'));
  else {
    candidates.push(join(root, path));
    candidates.push(join(root, path, 'index.html'));
  }

  for (const candidate of candidates) {
    if (!candidate.startsWith(root)) break; // no traversal outside the repo
    if (await serveFile(res, candidate)) return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end(`Not found: ${path}`);
});

// Importable for tests; the server only starts when this file is run directly.
const isMain = Boolean(process.argv[1] && process.argv[1].endsWith('dev.mjs'));
if (isMain) {
const apps = await listApps();
if (apps.length === 0) {
  console.error(onlyApp ? `No app named "${onlyApp}" under apps/` : 'No apps found');
  process.exit(1);
}

console.log('Building once before serving…');
for (const app of apps) await runBuild(app);

for (const app of apps) {
  const dir = join(root, 'apps', app, 'src');
  try {
    let timer = null;
    watch(dir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void rebuild(app), 120);
    });
    console.log(`Watching apps/${app}/src`);
  } catch {
    console.warn(`Could not watch apps/${app}/src — edit and rebuild manually`);
  }
}

server.listen(port, () => {
  const entry = onlyApp ? `/apps/${onlyApp}/` : '/';
  console.log(`\n  Dev server  http://localhost:${port}${entry}`);
  console.log('  Edits to src/ rebuild that app and reload the page.');
  console.log('  Ctrl+C to stop.\n');
});
}
