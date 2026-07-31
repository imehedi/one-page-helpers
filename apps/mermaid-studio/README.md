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
- **Drag to adjust the layout.** What a drag does depends on what Mermaid's syntax
  can express, and the app tells you which mode you are in:

  | Diagram | Dragging | Why |
  | --- | --- | --- |
  | `quadrantChart` | **Rewrites the source** — `label: [x, y]` updated in place | Its points *are* coordinates (0–1) |
  | Node diagrams — flowchart, state, class, ER, mindmap | **Browser-only nudge**; connected edges re-route to follow | Mermaid has no coordinate syntax; dagre/elk own the layout |
  | Everything else — sequence, journey, gantt, pie, timeline | **Free-form**: drag any element or its tight group | Mermaid cannot position these at all |

  Nudges are keyed to the node (or, in free-form mode, to the element's position
  in the tree) rather than to the rendered SVG, so they survive re-renders while
  you keep typing, and they are included in SVG and PNG export. Once a node moves,
  its edges are redrawn as straight border-to-border connectors, and the viewBox
  grows so nothing dragged outside the original bounds gets clipped.
  "Reset layout" returns everything to Mermaid's own arrangement.
- **Zoom**: in, out, 100%, and fit-to-pane, plus `Ctrl`/`Cmd` + wheel. New diagrams
  fit automatically until you choose a zoom of your own. Dragging stays pixel-accurate
  at any zoom, and exports always render at natural resolution regardless of it.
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
