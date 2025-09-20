# ts-amd-pnpm-monorepo

A **pnpm** monorepo for a multi-package TypeScript library that ships both modern **ESM** and **AMD (RequireJS)** outputs.

## ✨ Highlights

- **pnpm workspaces** (`pnpm-workspace.yaml`)
- **Per-package builds** to `dist/esm` and `dist/amd`
- Optional **single-file AMD bundle** via Rollup (in `@lib/core`)
- Strict **TypeScript 5** config, ESLint + Prettier
- Example `@lib/utils` consumed by `@lib/core`

## 🚀 Quick start

```bash
pnpm i
pnpm -r build        # builds all packages (ESM + AMD)
pnpm --filter @lib/core build:amd:bundle  # optional Rollup AMD bundle
pnpm -r dev          # watch ESM builds per package
```

## 📦 Packages

- `@lib/core` — main entry exporting `hello()` and using `@lib/utils`
- `@lib/utils` — a tiny helper package

## 🔧 RequireJS demo

After `pnpm -r build`, open: `packages/core/examples/requirejs.html`

```html
<script src="https://cdnjs.cloudflare.com/ajax/libs/require.js/2.3.6/require.min.js"></script>
<script>
  requirejs.config({ baseUrl: '/packages/core/dist/amd' });
  require(['index'], ({ hello }) => {
    console.log(hello('RequireJS'));
  });
</script>
```

## 🧱 Structure

```
packages/
  core/
    src/
    dist/esm/
    dist/amd/
    dist/amd-bundle/   # when bundled
  utils/
    src/
```
