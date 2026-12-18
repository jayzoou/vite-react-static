# vite-react-static

[简体中文](README.zh-CN.md) · [Example](https://github.com/jayzoou/vite-react-static/tree/main/examples/single-page) · [React Router comparison](#comparing-react-router-prerendering) · [Benchmarks](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md)

**Static site generation (SSG) for Vite + React.** Add the plugin to `vite.config.ts` and run your usual `vite build` to generate deployable HTML.

Content can appear before JavaScript loads. React hydrates automatically for interactive pages. For native links and forms, you can ship **zero application JS**. Image-heavy pages can also generate responsive WebP or AVIF at build time.

The plugin is especially useful for product sites, portfolios and landing pages where first paint matters. In [throttled Chrome tests on three open-source projects](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md), automatic hydration cut First Contentful Paint (FCP) by **42–56%** versus plain Vite while adding just **215–232 B of gzipped JS**.

## Quick start

Requires Node.js 22.12+, React and React DOM 19, and Vite 6.4, 7 or 8. No router or headless browser is required.

If you use React Router, check its Node.js requirement too. The tested `react-router@8.5.5` needs Node.js 22.22.0 or later.

**1. Install the plugin**

If npm still lists 0.x, run `npm ci` and `npm pack` in this repository. Install the resulting tarball in your Vite project.

```sh
npm install -D /path/to/vite-react-static-1.0.0.tgz
```

Once 1.0 is available on npm, use `npm install -D vite-react-static@^1.0.0`.

**2. Add the plugin to `vite.config.ts`**

If your app uses a standard `createRoot` entry and can render in Node.js, this is the only file you need to change. Keep your existing `main.tsx`, providers and supported router configuration.

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import staticReact from 'vite-react-static/plugin'

export default defineConfig({
  plugins: [react(), staticReact()],
})
```

**3. Build and preview**

```sh
npx vite build
npx vite preview
```

Check `dist/index.html` for your page content, try the interactions in preview and deploy `dist/` to any static host. The plugin runs only during builds. Your dev server and hot updates stay the same.

## Comparing React Router prerendering

**Keep your Vite entry point and build workflow.** After aligning dependency versions in our [Nike and HooBank tests](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md#sources-and-controls), we changed **only the Vite config** to prerender each app. Our [React Router integration](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/build.mjs) changed that config and added four files (`react-router.config.ts`, `app/root.tsx`, `app/routes.ts` and `app/home.tsx`).

| Setup and features | vite-react-static plugin | React Router Framework Mode |
| --- | --- | --- |
| Vite configuration | Add `staticReact()` after `react()` | [Replace `react()` with `reactRouter()`](https://reactrouter.com/upgrading/component-routes) and configure `prerender` |
| Entry and routing | Keep `index.html`, `main.tsx` and supported routes. A router is optional. | Define the document in `root.tsx` and routes in `routes.ts` |
| Static build and deployment | `vite build` → `dist/` | `react-router build` → `build/client/` |
| Prerendered paths | The app root or the root of the router's `basename` | Multiple paths from static routes, a list or an async function |
| Hydration and static HTML | Hydrates by default. `hydrate: false` removes app JS. | Hydrates by default. Omit [`<Scripts />`](https://reactrouter.com/api/components/Scripts) to skip loading the client runtime. |
| Responsive images | Generate WebP or AVIF with `images.responsive` | Handle separately in components or build tooling |

**Already using Framework Mode, or need HTML for each post or product?** Start with [React Router's built-in prerendering](https://reactrouter.com/how-to/pre-rendering). For static hosting, set `ssr: false` and `prerender: true` in `react-router.config.ts`. Supply concrete paths for dynamic routes.

## Choose a rendering mode

Use one of these in `plugins`. Both support image optimization.

| Use case | Configuration | Browser behavior |
| --- | --- | --- |
| Product selectors, interactive menus, client-side routing | `staticReact()` | React reuses the prerendered DOM and attaches event handlers |
| Articles, links, native forms, `<details>` | `staticReact({ hydrate: false })` | HTML and CSS work without loading application JS |

**Zero JS removes the React app.** Use native links, forms and `<details>`. React event handlers, effects and client routing are inactive. Independent template scripts remain, including analytics. Inline modules that import local files compile separately. Check the Network panel if you need zero script requests.

## Optimize images

Keep your existing `<img>` elements. Replace `staticReact()` with one of these configurations.

| Goal | Configuration |
| --- | --- |
| Fill in missing dimensions and defer large images below the fold | `staticReact({ images: 'auto' })` |
| Also generate responsive WebP images | `staticReact({ images: { responsive: true } })` |
| Generate responsive AVIF images | `staticReact({ images: { responsive: { format: 'avif' } } })` |
| Combine zero JS with responsive WebP | `staticReact({ hydrate: false, images: { responsive: true } })` |

Auto mode considers eligible local PNG, JPEG and WebP files of at least **96 KiB**. It keeps the first large image eager and uses heading and section order to decide which images to defer. Responsive mode adds matching `srcset`, `sizes` and preload hints without a client-side image library.

<details>
<summary>Customize image selection, sizes and quality</summary>

```ts
staticReact({
  images: {
    critical: ['src/assets/hero.png'],
    lazy: ['src/assets/pricing.png'],
    exclude: ['public/logo.png'],
    responsive: {
      format: 'avif',
      quality: 65,
      widths: [480, 768, 1024],
      sizes: { 'src/assets/hero.png': '(min-width: 1024px) 50vw, 100vw' },
    },
  },
})
```

- Paths are relative to the project root. Use `critical` to prevent deferral, `lazy` to defer an image and `exclude` to skip it. Set `images.mode` to `'manual'` to process only listed images.
- Existing loading and responsive attributes take precedence. Static imports, simple re-exports and literal public URLs are eligible. Dynamic or ambiguous bindings, repeated sources, remote URLs, inlined assets and `<picture>` are skipped.
- By default, dimensions are added to plain images or when CSS clearly sets both axes. With one-sided or ambiguous styles the plugin can still defer and encode the image. Use `images.dimensions: false` to skip size hints or `true` to opt in after checking your layout. Check mobile and desktop breakpoints.
- `sizes` defaults to `100vw`. Supply a string or a map of paths to sizes. The default widths are 480, 768, 1024, 1440 and 1920 px plus the source width. The plugin never upscales and drops candidates that cost as much as the original or a wider option.
- Choose one format per build. Quality ranges from 1 to 100 and defaults to 88 for WebP or 65 for AVIF. The original stays in `src`. Browsers that understand `srcset` but lack the selected decoder may not fall back.
- npm normally installs the optional native dependency `sharp`. The plugin loads it only for encoding. On failure it warns and keeps the original. Deploy both originals and variants. Encoding results are cached under Vite’s `cacheDir` unless `responsive.cache` is `false`.

</details>

## Performance

These are local mobile Chrome tests at 4 Mbps down, 80 ms latency and 4× CPU slowdown. Each value is the median of five cold loads.

### First Contentful Paint (FCP)

| Project | Plain Vite | React Router prerendering | Auto hydration | Zero JS |
| --- | ---: | ---: | ---: | ---: |
| Nike | 516 ms | 324 ms | **296 ms** | **292 ms** |
| HooBank | 520 ms | 320 ms | **300 ms** | **300 ms** |
| shadcn | 720 ms | 416 ms | **316 ms** | **312 ms** |

Image optimization was off. React Router used Framework Mode with `<Scripts />`. The other builds had no client router. Compared with plain Vite, automatic hydration added 9.5–38.8 KiB of gzipped HTML.

In the [static builds](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md#transfer-and-build-output), both `hydrate: false` and React Router without `<Scripts />` made **0 script requests** on all three sites. The plugin emitted **0 application JS files**. React Router kept JS files in `build/client/`.

### HooBank hero image

With hydration, switching from automatic scheduling to responsive AVIF reduced Largest Contentful Paint (LCP) by **81.1%**. The browser fetched a 44,701-byte hero instead of the 1,090,500-byte PNG.

| Image settings | Hydrated LCP | Zero JS LCP | Initial transfer with hydration |
| --- | ---: | ---: | ---: |
| Images off | 5,104 ms | 4,948 ms | 2,393 KiB |
| Auto scheduling | 2,772 ms | 2,616 ms | 1,258 KiB |
| Responsive WebP | 852 ms | 688 ms | 318 KiB |
| Responsive AVIF | **524 ms** | **472 ms** | **238 KiB** |

Mobile Lighthouse uses a different simulation. AVIF scored **99** with hydration and **100** with zero JS. Its simulated hydrated LCP was 2,252 ms, compared with 1,800 ms for plain Vite. The AVIF variants added 429 KiB to the deployment. Cold and cached builds took 1.92 s and 0.47 s. Nike and shadcn had no eligible images and produced byte-identical output across image settings.

[Full results and methodology](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md) · [Image scheduling](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/IMAGES.md) · [Image quality, sizes and build times](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/RESPONSIVE.md)

## Options

| Option | Default | Purpose |
| --- | --- | --- |
| `hydrate` | `true` | Hydrate automatically. Set to `false` to remove application JS. |
| `images` | `false` | Pass `'auto'` or an image options object. |
| `inlineCssLimit` | `0` | Maximum size in bytes of each self-contained stylesheet to inline. |
| `rootId` | Inferred | Specify the mount element ID without `#`. |
| `timeout` | `30000` | Shared timeout in milliseconds for entry import, loaders and prerendering. |

## Compatibility

- **Entry point** — Use one `index.html`, one local module entry and one top-level `createRoot(container).render(tree)`. A separate `root.render(tree)` call also works. Only access the root after render. Multi-entry builds, multiple roots, library mode and build watch mode are unsupported.
- **Initial render** — Keep the build and initial browser renders consistent. Access `window`, `document` and `localStorage` in effects or client-only imports. Data fetched only in an effect won't appear in the generated HTML.
- **React Router** — The plugin supports `BrowserRouter` and `createBrowserRouter` in React Router 7 and 8. See the [comparison](#comparing-react-router-prerendering) for path coverage or the [multi-page example](https://github.com/jayzoou/vite-react-static/tree/main/examples/multiple-pages) for the legacy CLI.

<details>
<summary>Route data, deep links and build details</summary>

- Initial `route.lazy` modules resolve before the route UI hydrates. The plugin reuses ordinary loader data on a matching URL. Explicit `loader.hydrate` behavior is preserved. Only public JSON data belongs in HTML. Build requests use `https://localhost/` and the router basename. Redirects, error responses and thrown route errors fail the build. Custom `hydrationData`, `window` and runtime route discovery are unsupported.
- When the pathname, query string or hash differs, the client mounts afresh and loads data for the current URL. Configure a history fallback for deep links. In zero JS mode, URLs serving the same file show identical content.
- The plugin waits for Suspense, places React 19 titles, descriptions, canonical links and image preloads in the head, and includes CSS from lazy modules used during prerendering. Stylesheets containing URLs or imports stay external. Setting `html.cspNonce` disables CSS inlining.
- Server compilation uses `write: false`. Only the client runs `writeBundle`, but hooks such as `closeBundle` can run twice. Restrict upload plugins with `apply: (_, env) => env.command === 'build' && !env.isSsrBuild`.

</details>

<details>
<summary>Migration from 0.1.x</summary>

The legacy CLI still supports `vite-react-static build` and `vite-react-static/node`. The old client entry needs `react-router-dom@7`. Your application exports `createRoot` with `export const createRoot = viteReactStatic(App)` or `export const createRoot = viteReactStatic({ routes })`. The package exports `viteReactStatic`.

To migrate, restore the standard `react-dom/client` entry, register the Vite plugin and switch the build command to `vite build`. Use one build integration at a time. The unused mock, state transformation and component registration options have been removed.

</details>

<details>
<summary>Run examples and tests</summary>

Use Node.js 24 for repository development to cover ESLint 10 and the React Router 8 tests. Run these commands from the repository root. The [plugin example](https://github.com/jayzoou/vite-react-static/tree/main/examples/single-page) shares an entry across both modes. The [multi-page example](https://github.com/jayzoou/vite-react-static/tree/main/examples/multiple-pages) uses the legacy CLI.

```sh
npm ci
npm run build
npm run build -w single-page
npm run build:static -w single-page
npm run build -w multiple-pages

npm run typecheck
npm run lint
npm test
npx playwright-core install chromium firefox webkit
npm run test:browser
VRS_BROWSER=firefox npm run test:browser
VRS_BROWSER=webkit npm run test:browser
VRS_PACKAGE_BROWSER=1 npm run test:package
```

</details>

## License

MIT
