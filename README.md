# What's this about?

A collection of offline re-usable one page tools to help with off-the-cuff conversations.

## Disclaimers

Most ideas are not unique here, in many cases the need for them could be 'argued'.
No coding on repo-owners part, purely coded by various LLM-powered-agents.
Ideas where unique, are shared free of cost and liability. You are welcome to use with caution.

## Helpers

| Helper | Path | Purpose |
| --- | --- | --- |
| Error-Budget Workbench | `apps/error-budget/` | SLA and error-budget maths with session-scoped service tiers and Excel import |
| Mermaid Studio | `apps/mermaid-studio/` | Live Mermaid editor with starters, syntax reference and SVG/PNG export; Mermaid is vendored, so it works offline |
| Correlation Mapper | `apps/correlation-mapper/` | Upload any source/target/value table and explore it as a network, chord, bundle, sunburst and structural analysis; D3 is vendored |

## Repository layout

```
index.html                     landing page (static, no build)
apps/<name>/                   one directory per helper
  ├── index.html               built, self-contained deliverable
  ├── src/                     TypeScript source, styles, page template
  ├── assets/                  helper assets (e.g. Excel template + sample)
  └── package.json             typecheck / test / build / smoke scripts
scripts/                       release tooling (semver derivation, build stamping)
.github/workflows/deploy.yml   CI: builds, versions, releases and deploys
```

## Hosting

Settings → Pages → Source: "GitHub Actions". Every push to `main` rebuilds each
helper from source with its quality gates and deploys the landing page at `/`
and each helper at `/apps/<name>/`. All links are relative, so the site works
at `https://imehedi.github.io/one-page-helpers/` without configuration.

Alternative with no CI: Settings → Pages → Deploy from a branch → `main` / root;
the committed `index.html` files are served as-is.

## Versioning and releases

Versions are derived automatically in CI from [Conventional Commits](https://www.conventionalcommits.org/)
— there is no version number to maintain by hand, and nothing to bump in a file.

| Commit prefix | Bump | Example |
| --- | --- | --- |
| `feat:` | minor | `feat: add nines ladder` → 1.2.0 → 1.3.0 |
| `fix:` `perf:` `refactor:` `revert:` | patch | `fix: correct rounding` → 1.2.0 → 1.2.1 |
| `feat!:` or a `BREAKING CHANGE:` footer | major | → 2.0.0 |
| `docs:` `chore:` `ci:` `test:` `style:` | none | site redeploys, no release cut |

On each push to `main` the workflow derives the next version, builds and tests every
helper, stamps `vX.Y.Z · built D Month YYYY` into the footer of the deployed pages,
deploys, and only then tags the commit and publishes a GitHub release with generated
notes. Tagging last means a tag always corresponds to a site that actually deployed.

Committed HTML always reads `local build`; only the deployed copies carry a version,
so the working tree never claims a release that does not exist.

```sh
node scripts/next-version.mjs --json   # preview the next version locally
node scripts/version.test.mjs          # 32 checks over the release tooling
```

## Adding a helper

1. Create `apps/<name>/` with a `package.json` exposing `npm run all`
   (typecheck + test + build + smoke) that produces a self-contained `index.html`.
2. Add an entry to the directory list in the root `index.html`.
3. Push; the workflow picks up any `apps/*/package.json` automatically.

## Local development

```sh
npm run dev                 # serve everything on http://localhost:5173, rebuild on save
cd apps/mermaid-studio && npm run dev   # or scope it to one helper
```

The dev server serves the site exactly as it deploys — landing page at `/`, each
helper at `/apps/<name>/` — watches that app's `src/`, rebuilds on save, and
reloads the page. Live-reload is injected on the way out, so the committed
`index.html` never carries dev-only code. It has no dependencies of its own:
just node's `http` and `fs.watch`.

Other repo-level scripts:

```sh
npm run build     # build every app
npm test          # release tooling tests + every app's full gate
```

Or work inside a single app:

```sh
cd apps/error-budget
npm install
npm run all     # typecheck + unit tests + build + smoke test
```
