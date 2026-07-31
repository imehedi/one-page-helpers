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

## Repository layout

```
index.html                     landing page (static, no build)
apps/<name>/                   one directory per helper
  ├── index.html               built, self-contained deliverable
  ├── src/                     TypeScript source, styles, page template
  ├── assets/                  helper assets (e.g. Excel template + sample)
  └── package.json             typecheck / test / build / smoke scripts
.github/workflows/deploy.yml   CI: builds every helper, deploys to GitHub Pages
```

## Hosting

Settings → Pages → Source: "GitHub Actions". Every push to `main` rebuilds each
helper from source with its quality gates and deploys the landing page at `/`
and each helper at `/apps/<name>/`. All links are relative, so the site works
at `https://imehedi.github.io/one-page-helpers/` without configuration.

Alternative with no CI: Settings → Pages → Deploy from a branch → `main` / root;
the committed `index.html` files are served as-is.

## Adding a helper

1. Create `apps/<name>/` with a `package.json` exposing `npm run all`
   (typecheck + test + build + smoke) that produces a self-contained `index.html`.
2. Add an entry to the directory list in the root `index.html`.
3. Push; the workflow picks up any `apps/*/package.json` automatically.

## Local development

```sh
cd apps/error-budget
npm install
npm run all     # typecheck + unit tests + build + smoke test
```
