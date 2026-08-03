// Build pipeline: bundles the app *and D3* with esbuild, then inlines the
// result and the stylesheet into a single self-contained index.html.
// Vendoring D3 is the point: the app must work with no network.
//
//   node build.mjs          -> index.html
//   node build.mjs --test   -> dist/core.test.cjs

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import esbuild from 'esbuild';

const args = new Set(process.argv.slice(2));
await mkdir('dist', { recursive: true });

if (args.has('--test')) {
  await esbuild.build({
    entryPoints: ['src/core.test.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'es2020',
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    logLevel: 'warning',
  });
  console.log('dist/core.test.cjs written');
} else {
  const result = await esbuild.build({
    entryPoints: ['src/app.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2020',
    charset: 'utf8',
    legalComments: 'none',
    minify: true,
    logLevel: 'error',
  });

  // Escaping "</script" is a no-op inside JS literals, and stops a stray
  // occurrence from closing the inline script tag early.
  const js = result.outputFiles[0].text.replace(/<\/(script)/gi, '<\\/$1');
  const css = await readFile('src/styles.css', 'utf8');
  const tpl = await readFile('src/template.html', 'utf8');

  const html = tpl
    .replace('/*__CSS__*/', () => css.trim())
    .replace('/*__JS__*/', () => js.trim());

  if (html.includes('/*__CSS__*/') || html.includes('/*__JS__*/')) {
    throw new Error('Template placeholders were not fully replaced.');
  }

  // Guard the offline promise: nothing may be fetched at runtime.
  const cdnHosts = /(cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|skypack\.dev)/i;
  if (cdnHosts.test(html)) {
    throw new Error('A CDN reference reached the build; D3 must be bundled, not fetched.');
  }
  const remoteScripts = [...html.matchAll(/<script[^>]+src="(https?:\/\/[^"]+)"/gi)]
    .map((m) => m[1])
    .filter((src) => !src.includes('googletagmanager.com'));
  if (remoteScripts.length > 0) {
    throw new Error(`Unexpected remote script(s): ${remoteScripts.join(', ')}`);
  }

  await writeFile('index.html', html);
  console.log(`index.html written (${(html.length / 1024).toFixed(0)} kB, D3 vendored)`);
}
