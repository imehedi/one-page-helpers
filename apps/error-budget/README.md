# Error-Budget Workbench

A production-grade, single-file SLA and error-budget calculator. TypeScript source is
compiled and inlined, together with the stylesheet and the Excel template, into one
self-contained `index.html` that runs from disk with no server and no runtime
dependencies.

Typography is Ubuntu / Ubuntu Mono only. The colour system is the
[mehedi.me](https://mehedi.me/) "Precision Architecture" five-shade blue signature
on white.

## Features

- **Nines to budget**: enter an availability target (or pick a preset) and see the
  permitted downtime per day, week, month, quarter, and year.
- **Budget to SLA**: enter the downtime the business can absorb and see the
  availability it implies, its nines count, and which configured tiers it can support.
- **Service windows**: availability is applied within the service window
  (24 × 365, weekday business hours, or a custom weekly figure), so a 40 h/week
  system is priced against 40 h/week, not the wall clock.
- **Session-scoped SLA tiers, empty by default**: the app ships with no tiers.
  Users add their organisation's classes through the inline editor, or download
  the embedded Excel template, fill in one row per tier, and upload it back.
  JSON export/import round-trips a session. Data lives in `sessionStorage` and
  clears when the tab closes.
- **Native Excel import**: `.xlsx` files are parsed in the browser by a
  dependency-free reader (ZIP central directory + `DecompressionStream`), so the
  single-file build stays free of third-party runtime code.

## Excel workbooks

| File | Purpose |
| --- | --- |
| `assets/sla-tiers-template.xlsx` | Blank template (also embedded in the app as the "Download Excel template" button). Tiers sheet + Notes + Example. |
| `assets/sla-tiers-sample.xlsx` | Prefilled reference with five illustrative tiers; doubles as the parser's test fixture. |

Regenerate both with `python3 scripts/make-workbooks.py`.

Accepted cell formats: service window as hours/week or keywords (`24x365`,
`extended`, `business`); RTO/RPO as `30m`, `8h`, `5d`, bare minutes, `Zero`,
`None`, or `Last backup` (RPO); dropdowns for Metal, Replication, Standby, Ticket.

## Conventions

Year = 365 days; month = year ÷ 12 (730 h). These match common SLA tables
(99.9% ≈ 43 m 48 s per month; 99.99% ≈ 52 m 34 s per year).

## Development

```sh
npm install
npm run all        # typecheck + unit tests + build index.html + smoke test
```

| Script | Purpose |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` under strict settings |
| `npm test` | bundles and runs `core.test.ts` and `xlsx.test.ts` in Node |
| `npm run build` | bundles `src/app.ts`, inlines JS + CSS + template into `index.html` |
| `npm run smoke` | boots the built file in jsdom and exercises the UI flows |

## Layout

```
index.html            built, self-contained deliverable
build.mjs             esbuild bundle + inline pipeline (embeds the xlsx template)
src/core.ts           pure domain logic (unit-tested, no DOM)
src/xlsx.ts           dependency-free .xlsx reader
src/app.ts            DOM wiring and rendering
src/core.test.ts      domain unit tests
src/xlsx.test.ts      parser tests against the real workbook fixtures
src/styles.css        stylesheet
src/template.html     page shell with inline placeholders
scripts/smoke.mjs     jsdom smoke test
scripts/make-workbooks.py   regenerates the Excel template + sample
assets/               Excel template + prefilled sample
```
