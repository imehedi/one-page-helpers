# Correlation Mapper

Upload any table that has two things and a number between them — a source, a
target, and a value — and look at the relationship five ways. **D3 is bundled
into the HTML**, so the whole tool works with no network: on a plane, behind a
corporate proxy, or from a USB stick. Nothing is uploaded anywhere; the file is
read in the browser.

Same design language as the rest of the collection: Ubuntu / Ubuntu Mono, the
mehedi.me blue signature, alternating bands, and the shared light/dark toggle.

## What it takes

Any CSV, TSV or `.xlsx` with **three or more columns**.

Loading a file **reads the headers and then asks** which columns mean what —
nothing is drawn until you confirm. Best guesses are pre-selected from the
header names (`from`/`source`, `to`/`target`, `count`/`weight`/`value`, falling
back to "the first numeric column is the count"), and each option is annotated
with what that column actually holds: how many rows are filled, how many
distinct values, and a couple of real examples. A live preview marks the three
chosen columns in the first rows of your file.

A mapping that cannot work is refused with the reason — the same column at both
ends, a count column that is not numeric, the count reused as an end — so you
are never shown an empty chart and left guessing. A numeric column used as one
end warns but is allowed, since IDs and years are legitimate names. Once mapped,
changing any choice re-derives immediately.

Repeated pairs are summed. Rows with a blank end or a non-numeric value are
skipped and counted, so you always know what was ignored. Self-links are held
aside rather than being allowed to distort the degree counts.

**Grouping** is optional and comes from the names themselves: if they look like
`team/service` or `domain.thing`, the app splits on that separator and uses the
prefix as a group. That drives the colours, the bundle layout, the sunburst
rings, and the cross-group analysis. Pick a separator by hand or turn it off.

## The five views

| View | What it is good for |
| --- | --- |
| **Network** | Force-directed layout. Drag a node to pin it, scroll to zoom, click for detail. Dashed rings mark cut points. |
| **Chord** | Every pair as a ribbon round a circle, sized by value, arrow-headed source → target. Top 40 nodes. |
| **Bundle** | Names arranged by group with links bundled along the group tree — shows which groups actually deal with each other. |
| **Sunburst** | Group → node → partners, switchable between inbound and outbound. Arc area is a true share of the total, because each link appears exactly once. |
| **Analysis** | What the structure implies, in words and tables. |

All four charts share one canvas behaviour: **drag the background to pan**,
**scroll or use the buttons to zoom** (−, level, +, fit), and **full screen**
via the control beside them. The level button doubles as a toggle — click it at
100% to fit the drawing to the canvas, click it when zoomed to return to 100%.
Full screen uses the native Fullscreen API where the browser allows it, with a
fixed overlay fallback and Escape to return; either way the layouts recompute
for the new size. In the network view, dragging a *node* moves that node and
pins it, while dragging empty space pans — the two do not fight. The canvas can
also be dragged taller by its bottom edge.

## What the analysis computes

All of it runs in the page, over whatever numbers you supplied:

- **Cut points** — nodes whose removal splits the graph in two (Tarjan's
  articulation points), and a composite criticality score weighing being a cut
  point (35%), how many things depend on it (25%), how much routes through it
  (betweenness, 25%) and inbound weight (15%).
- **Blast radius** — everything transitively upstream of each node, i.e. what
  is affected if it stops working.
- **Heaviest chains** — ranked by the *narrowest* link on the chain, since that
  is what actually limits it, rather than by total.
- **Concentration** — a Gini coefficient over link weights plus the share
  carried by the five heaviest links.
- **Cycles and two-way pairs** — strongly connected components, and pairs that
  send weight in both directions.
- **Across groups** — how much weight crosses a group boundary versus staying
  inside one, and the heaviest group-to-group flows.
- **Disconnected fragments** — whether the data is really several unrelated
  graphs. (The tool this grew from called these "orphans" relative to a
  privileged set of entry points; with arbitrary data there is no such set, so
  connected fragments are the meaningful generic equivalent.)

Export the whole analysis as CSV, or the current chart as SVG.

## Provenance

The graph analytics were ported from an internal service-dependency tool and
made general: node/link/group vocabulary throughout, no branding, and no
assumptions about what the data represents. The maths is unchanged — the same
Tarjan, Brandes and Gini implementations — so it is as valid for supplier flows
or referral counts as it was for its original subject.

## Development

```sh
npm install
npm run dev        # http://localhost:5173/apps/correlation-mapper/
npm run all        # typecheck + unit tests + build + smoke test
```

| Script | Purpose |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` under strict settings |
| `npm test` | 83 unit checks over parsing, graph building and the analysis maths |
| `npm run build` | bundles app + D3, inlines everything into `index.html` |
| `npm run smoke` | boots the built file in jsdom, loads the sample and drives all five views |

## Layout

```
index.html          built, self-contained deliverable (D3 included)
build.mjs           esbuild bundle + inline pipeline, with the offline guard
src/tabular.ts      CSV/TSV/xlsx reading, delimiter sniffing, column guessing
src/graph.ts        rows → directed weighted graph, grouping
src/analysis.ts     the graph analytics
src/views.ts        the five D3 renderings
src/app.ts          DOM wiring
src/core.test.ts    unit tests
scripts/smoke.mjs   jsdom smoke test
```
