# Legacy multi-page example

From the repository root, run `npm ci`, `npm run build`, then `npm run build -w multiple-pages`. The legacy CLI reads the exported factory from `src/main.tsx` and renders the example routes under `dist/`. Use `npm run preview -w multiple-pages` to preview the pages.

For a single landing page with a regular React entry, see [the plugin example](../single-page).
