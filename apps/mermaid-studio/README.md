# Mermaid Studio

A single-file Mermaid editor: text on the left, rendered diagram on the right.
**Mermaid itself is bundled into the HTML**, so the app works with no network —
on a plane, behind a locked-down corporate proxy, or from a USB stick.

Same design language as the rest of the collection: Ubuntu / Ubuntu Mono, the
mehedi.me blue signature, alternating bands, and the shared light/dark toggle.

## Features

- **Live preview**, debounced while typing, with `Ctrl`/`Cmd` + `Enter` to render now.
- **Stacked layout**: the diagram sits above its source, and expands to full screen
  (native Fullscreen API, with an overlay fallback) via the control in the preview header.
- **Themed diagrams**: Mermaid's theme variables are generated from the app's own
  palette, so diagrams match the page in both light and dark mode instead of
  arriving from a different design system.
- **Starters** for the diagrams that get drawn in real conversations: system
  context, request sequence, lifecycle states, data model, user journey, delivery
  plan, prioritisation grid, mind map.
- **Syntax reference** covering the forms that account for most diagrams.
- **Export**: `.mmd` source, `.svg`, or `.png` rasterised at 2× with a painted
  background.
- **Session-scoped**: your source lives in `sessionStorage` and clears with the tab.

## Why vendored rather than CDN

The prototype this grew from loaded Mermaid from a CDN, which meant it failed
exactly when an "offline helper" is most useful. Bundling costs file size and
buys the guarantee in the repo's name. `build.mjs` enforces it: the build fails
if any unexpected remote reference appears in the output.

## Development

```sh
npm install
npm run all        # typecheck + unit tests + build + smoke test
```

| Script | Purpose |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` under strict settings |
| `npm test` | bundles and runs `src/core.test.ts` in Node |
| `npm run build` | bundles app + Mermaid, inlines everything into `index.html` |
| `npm run smoke` | boots the built file in jsdom; asserts the shell, look and feel, and the offline guarantee |

## Layout

```
index.html          built, self-contained deliverable (Mermaid included)
build.mjs           esbuild bundle + inline pipeline, with the offline guard
src/core.ts         pure domain logic: frontmatter, detection, starters, theming
src/core.test.ts    unit tests
src/app.ts          DOM wiring, rendering, exports
src/styles.css      stylesheet
src/template.html   page shell with inline placeholders
scripts/smoke.mjs   jsdom smoke test
```

Diagram syntax is Mermaid's own; see [mermaid.js.org](https://mermaid.js.org/).
