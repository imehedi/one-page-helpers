// Build pipeline: bundles TypeScript with esbuild and inlines the result,
// together with the stylesheet and the base64-encoded Excel template, into a
// single self-contained index.html.
//
//   node build.mjs          -> index.html
//   node build.mjs --test   -> dist/core.test.cjs + dist/xlsx.test.cjs

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import esbuild from 'esbuild';

const args = new Set(process.argv.slice(2));
await mkdir('dist', { recursive: true });

if (args.has('--test')) {
  await esbuild.build({
    entryPoints: ['src/core.test.ts', 'src/xlsx.test.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'es2020',
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    logLevel: 'warning',
  });
  console.log('dist/core.test.cjs and dist/xlsx.test.cjs written');
} else {
  const templateXlsx = await readFile('assets/sla-tiers-template.xlsx');

  const result = await esbuild.build({
    entryPoints: ['src/app.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2019',
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'warning',
    define: { __TEMPLATE_B64__: JSON.stringify(templateXlsx.toString('base64')) },
  });
  // Escaping "</script" is a no-op inside JS literals, and stops a stray
  // occurrence from closing the inline script tag early.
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

  await writeFile('index.html', html);
  console.log(`index.html written (${(html.length / 1024).toFixed(1)} kB)`);
}
