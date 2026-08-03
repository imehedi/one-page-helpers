// Build pipeline: bundles the app *and Mermaid itself* with esbuild, then
// inlines the result and the stylesheet into a single self-contained
// index.html. Vendoring Mermaid is the point: the app must work with no
// network, which the CDN-based original did not.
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
  // Starters exported as ESM too, so the Mermaid parser check can import them.
  await esbuild.build({
    entryPoints: ['src/core.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'es2020',
    outfile: 'dist/starters.mjs',
    logLevel: 'warning',
  });
  console.log('dist/core.test.cjs and dist/starters.mjs written');
} else {
  const result = await esbuild.build({
    entryPoints: ['src/app.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2020',
    charset: 'utf8',
    legalComments: 'none',
    minify: true, // Mermaid is large; ship it minified
    logLevel: 'error',
  });
  // A bundled library can contain the literal "</script>" inside a string,
  // which would close the inline script tag early and dump the rest of the
  // bundle onto the page as text. Escaping is a no-op inside JS literals.
  const js = result.outputFiles[0].text.replace(/<\/(script)/gi, '<\\/$1');
  const css = await readFile('src/styles.css', 'utf8');
  const tpl = await readFile('src/template.html', 'utf8');

  // Function replacers so `$&`-style sequences in code are never interpreted.
  const html = tpl
    .replace('/*__CSS__*/', () => css.trim())
    .replace('/*__JS__*/', () => js.trim());

  if (html.includes('/*__CSS__*/') || html.includes('/*__JS__*/')) {
    throw new Error('Template placeholders were not fully replaced.');
  }

  // Guard the offline promise. Checks what actually breaks offline use — code
  // loaded at runtime — rather than every URL string, since Mermaid's bundle
  // legitimately contains documentation links and XML namespace URIs.
  const cdnHosts = /(cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|skypack\.dev)/i;
  if (cdnHosts.test(html)) {
    throw new Error('A CDN reference reached the build; Mermaid must be bundled, not fetched.');
  }
  // Remote <script src>, excluding the analytics tag we deliberately include.
  const remoteScripts = [...html.matchAll(/<script[^>]+src="(https?:\/\/[^"]+)"/gi)]
    .map((m) => m[1])
    .filter((src) => !src.includes('googletagmanager.com'));
  if (remoteScripts.length > 0) {
    throw new Error(`Unexpected remote script(s): ${remoteScripts.join(', ')}`);
  }
  if (/\bimport\s*\(\s*["']https?:/.test(html) || /from\s*["']https?:/.test(html)) {
    throw new Error('The bundle imports a module over the network.');
  }

  await writeFile('index.html', html);
  console.log(`index.html written (${(html.length / 1024 / 1024).toFixed(2)} MB, Mermaid vendored)`);
}
