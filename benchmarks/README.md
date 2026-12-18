# Landing page benchmarks

[English guide](../README.md) · [中文指南](../README.zh-CN.md) · [Individual measurements](results.json)

We built three open-source React landing pages five ways. Each variant went through a functional check, five mobile Lighthouse audits and five separate throttled browser navigations. All values below are **per-variant medians**. These are lab tests of local builds. The results do not describe traffic to the brands' production sites.

The [image scheduling follow-up](IMAGES.md) compares the plugin with and without `images: 'auto'` on these same three projects. Image scheduling is off for the baseline below. The [responsive image study](RESPONSIVE.md) adds WebP and AVIF to that scheduling baseline and measures visual quality and build time.

## Findings

- **Build size.** For apps without a router, VRS automatic hydration added 215–232 B of gzip JS to Vite and 9.5–38.8 KiB of gzip HTML. The hydrated React Router builds emitted about 40 KiB more compressed JS than VRS. They include a router and its framework runtime. This difference does not predict savings in an app that already needs a router.
- **First content.** In the throttled browser, VRS automatic hydration reduced median FCP by 43% on Nike, 42% on HooBank and 56% on shadcn compared with plain Vite. Both prerendering integrations showed content earlier than Vite in this profile. The same ranking did not hold in the Lighthouse simulation.
- **Largest content.** The Nike and shadcn pages had text as their largest visible content. HooBank had a 1,090,500-byte PNG. On HooBank the browser recorded 5.24 s for Vite, 5.20 s for RR, 5.10 s for VRS auto, 4.95 s for VRS zero and 4.95 s for RR static. Most of the wait remained after removing JS.
- **Static output.** Both static approaches made zero script requests. VRS emitted no JS files. The React Router client directory retained JS even when the root omitted `<Scripts />`. For the two image-heavy pages, going from Vite to VRS zero JS cut total transferred bytes by only about 3%. On shadcn it cut about 35%, with interactive widgets disabled.
- **Practical choice.** Keep hydration for the product switcher, mobile menu or Radix accordion. Use static output where users can complete the flow with native HTML. Size and compress the hero image separately on an image-heavy page.

## Builds

| Label | Integration | What runs in the browser |
| --- | --- | --- |
| Vite | Original Vite config and `vite build` | Client render |
| RR | [React Router Framework Mode](https://reactrouter.com/how-to/pre-rendering), `ssr: false`, `prerender: true`, `react-router build` | Hydration with `<Scripts />` |
| VRS auto | Existing Vite config plus `staticReact()` | Automatic hydration |
| VRS zero | Existing Vite config plus `staticReact({ hydrate: false })` | Native HTML |
| RR static | Same RR build, omitting `<Scripts />` in the root | Native HTML |

RR static is an extra control. No files were pruned from its output. Both RR variants use the same index route, document metadata, styles, App and providers as the other builds. They have no scroll restoration component. VRS used its default CSS behavior with inlining disabled. The app entry stayed unchanged in both VRS builds. See the [build adapters](build.mjs) for the full changes.

## Browser paint timings

Chromium measured each paint from the start of navigation under active DevTools throttling. The limits were **4 Mbps down, 1 Mbps up, 80 ms latency, 4× CPU slowdown**. Each run used a fresh context with cache disabled. Times are in milliseconds. Brackets show the minimum and maximum across five navigations.

| Project | Build | FCP [range] | LCP [range] | LCP element |
| --- | --- | ---: | ---: | --- |
| Nike | Vite | 516 [480–556] | 516 [480–556] | Text |
| Nike | RR | 324 [304–328] | 324 [304–328] | Text |
| Nike | VRS auto | 296 [288–308] | 296 [288–308] | Text |
| Nike | VRS zero | 292 [276–324] | 292 [276–324] | Text |
| Nike | RR static | 304 [300–312] | 304 [300–312] | Text |
| HooBank | Vite | 520 [484–540] | 5244 [5240–5256] | Hero PNG |
| HooBank | RR | 320 [300–344] | 5200 [5192–5200] | Hero PNG |
| HooBank | VRS auto | 300 [284–308] | 5104 [5100–5108] | Hero PNG |
| HooBank | VRS zero | 300 [288–324] | 4948 [4944–4952] | Hero PNG |
| HooBank | RR static | 300 [288–340] | 4944 [4940–4956] | Hero PNG |
| shadcn | Vite | 720 [704–760] | 720 [704–760] | Text |
| shadcn | RR | 416 [412–428] | 416 [412–428] | Text |
| shadcn | VRS auto | 316 [312–328] | 316 [312–328] | Text |
| shadcn | VRS zero | 312 [300–320] | 312 [300–320] | Text |
| shadcn | RR static | 328 [312–348] | 328 [312–348] | Text |

FCP is the first contentful paint. LCP tracks the largest contentful paint in the viewport. The [observer](paint.mjs) waited for the heading, complete images, ready fonts and network idle before reading the last LCP entry. The window `load` event alone can fire before client-rendered images are even requested. The tests do not measure time to interactivity or field Core Web Vitals.

## Lighthouse mobile

Lighthouse 13.6.0 used its mobile performance category with simulated throttling, 150 ms RTT, 1,638.4 Kbps throughput and 4× CPU slowdown. The score is out of 100. FCP, LCP, Speed Index (SI) and Total Blocking Time (TBT) are milliseconds. Cumulative Layout Shift (CLS) is unitless.

| Project | Build | Score | FCP | LCP | SI | TBT | CLS |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nike | Vite | 100 | 751 | 751 | 751 | 0 | 0.0074 |
| Nike | RR | 100 | 751 | 751 | 751 | 0 | 0.0074 |
| Nike | VRS auto | 100 | 751 | 751 | 751 | 0 | 0.0074 |
| Nike | VRS zero | 100 | 759 | 759 | 759 | 0 | 0.0000 |
| Nike | RR static | 100 | 751 | 751 | 751 | 0 | 0.0000 |
| HooBank | Vite | 100 | 750 | 1800 | 750 | 0 | 0.0001 |
| HooBank | RR | 97 | 751 | 2551 | 751 | 0 | 0.0001 |
| HooBank | VRS auto | 97 | 751 | 2626 | 751 | 0 | 0.0001 |
| HooBank | VRS zero | 100 | 757 | 1201 | 757 | 0 | 0.0001 |
| HooBank | RR static | 100 | 756 | 1201 | 756 | 0 | 0.0001 |
| shadcn | Vite | 100 | 751 | 751 | 1007 | 14 | 0.0000 |
| shadcn | RR | 100 | 901 | 901 | 901 | 0 | 0.0000 |
| shadcn | VRS auto | 100 | 901 | 901 | 1124 | 0 | 0.0000 |
| shadcn | VRS zero | 100 | 907 | 907 | 907 | 0 | 0.0000 |
| shadcn | RR static | 100 | 907 | 907 | 907 | 0 | 0.0000 |

The two tables use **different network profiles and measurement methods**. Lighthouse models timings from a trace. The browser series observes actual paints while Chromium throttles requests and CPU. Compare builds within a table. For example, Lighthouse estimated a slower hydrated HooBank LCP than Vite, even though its first content appeared earlier in the separate browser test. Near-identical scores can hide timing differences. See [Chrome's scoring and variability notes](https://developer.chrome.com/docs/lighthouse/performance/performance-scoring).

## Transfer and build output

All sizes are KiB (1,024 bytes). The first three columns after the build name describe the navigation. The last three describe files on disk.

| Project | Build | JS requests | JS body | Total transfer | HTML gzip | Built JS gzip | Directory |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nike | Vite | 1 | 77.0 | 2179.9 | 0.3 | 77.0 | 3531.8 |
| Nike | RR | 5 | 117.3 | 2232.5 | 11.7 | 117.3 | 3702.7 |
| Nike | VRS auto | 1 | 77.2 | 2190.6 | 10.7 | 77.2 | 3575.5 |
| Nike | VRS zero | 0 | 0.0 | 2113.1 | 10.6 | 0.0 | 3328.1 |
| Nike | RR static | 0 | 0.0 | 2113.0 | 10.6 | 117.3 | 3700.3 |
| HooBank | Vite | 1 | 76.9 | 2387.3 | 0.3 | 76.9 | 2634.5 |
| HooBank | RR | 5 | 117.2 | 2438.9 | 10.8 | 117.2 | 2801.9 |
| HooBank | VRS auto | 1 | 77.2 | 2397.0 | 9.8 | 77.2 | 2674.7 |
| HooBank | VRS zero | 0 | 0.0 | 2319.6 | 9.7 | 0.0 | 2426.9 |
| HooBank | RR static | 0 | 0.0 | 2319.5 | 9.7 | 117.2 | 2799.5 |
| shadcn | Vite | 1 | 155.6 | 400.6 | 0.6 | 155.6 | 747.3 |
| shadcn | RR | 6 | 196.2 | 482.0 | 40.4 | 196.2 | 1018.7 |
| shadcn | VRS auto | 1 | 155.8 | 439.6 | 39.4 | 155.8 | 890.9 |
| shadcn | VRS zero | 0 | 0.0 | 259.8 | 39.4 | 0.0 | 412.1 |
| shadcn | RR static | 0 | 0.0 | 259.7 | 39.3 | 196.2 | 1016.3 |

- **JS requests** counts external script files. **JS body** is the sum of compressed `.js` response bodies observed by the local server during the audit. Inline code is part of the HTML.
- **Total transfer** is Lighthouse's `total-byte-weight`, including the page and its requested resources. Requests and total bytes can also change when components stop loading assets after mount.
- **HTML gzip** is `index.html` alone. **Built JS gzip** sums each emitted JS file compressed separately with Node's default gzip settings. **Directory** is the uncompressed sum of all files in `dist/` or `build/client/` including unrequested assets, fonts and any fallback documents. Server files are excluded.

## Sources and controls

| Pinned source | Application | Interaction checked |
| --- | --- | --- |
| [Nike · cfda8c5](https://github.com/adrianhajdin/nike_landing_page/tree/cfda8c5841b6e57f644f19aa10c4329553162a15) | Product showcase | Selecting a shoe changes the main image |
| [HooBank · 54887f6](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | Image-heavy services page | Tapping the mobile menu opens the sidebar |
| [shadcn · ae3716d](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | TypeScript and Radix UI SaaS page | The first FAQ item expands |

These are public templates. Their original React 18 and Vite 3–5 dependencies were aligned across all variants. We used Node.js 22.22.2, npm 10.9.7, React and React DOM 19.3.1, Vite 8.4.4, `@vitejs/plugin-react` 6.3.1, Tailwind 3.4.17, React Router 8.5.5 and a local vite-react-static 1.0.0 build. See [the dependency lock](package-lock.json).

- Nike and HooBank prerendered with a Vite config change after dependency alignment. We then replaced Google Fonts with matching local Latin Fontsource fonts in every variant.
- The shadcn theme initializer read `localStorage` during render. We guarded that access and set the initial dark theme in the document. A `<span>` nested inside a menu SVG also caused a React hydration error in both hydrated frameworks. We moved the span outside the SVG. Six remote avatar URLs were replaced with existing local artwork. Every variant used those same changes. The test started without a saved theme.
- The [browser check](verify.mjs) compared first-viewport screenshot hashes and emitted CSS hashes within each project. All five matched. It also checked the first heading's DOM identity, broken images, script requests, browser errors and the interactions above. Each hydrated page kept its original heading. All three interactive variants passed their click checks. Both static builds lacked those interactions. Radix avatars can show fallback text below the fold in static output. The tests establish first-viewport parity, not full-page or functional equivalence.

## Reproduce

Use a disposable checkout on macOS or Linux with Node.js, npm, `curl` and `tar`. The benchmark downloads pinned third-party source and executes its build configuration and rendering code. Use an isolated environment without credentials. No project sources or browser reports are included in the npm package.

```sh
# From the repository root
npm ci
npm run build
cd benchmarks
npm ci --ignore-scripts
npx playwright-core install chromium
npm run bench
```

The private benchmark package installs the local plugin as a copy to keep React resolution inside the benchmark. Reinstall it after rebuilding the plugin. Generated files live under `benchmarks/.work/`. Start each new comparison with a fresh directory. To resume an interrupted measurement without rebuilding, run `node measure.mjs`, `node paint.mjs` and `node summarize.mjs` from `benchmarks/`. Existing measurement files are skipped.

The [server](serve.mjs) holds files in memory on loopback, gzips HTML, CSS, JS, SVG and data files, and sets `Cache-Control: no-cache`. All page resources are local. Chromium 159.0.8154.6 ran headless at 412 × 823 CSS pixels and device scale factor 1.75. Each series ran serially with rotating site and variant order. Each variant occupied each position once per site. Lighthouse reset storage between runs. Local HTTP, controlled assets and a small sample limit generalization to CDN, device and network conditions.

Full compressed Lighthouse reports are written to `.work/results/`, browser samples to `.work/paint/` and the combined report to `.work/summary.json`. The [snapshot](results.json) contains all 150 measurements, build sizes and browser checks. Keys `nike`, `bank` and `ui` name the three projects. Modes `vite`, `router`, `hydrate`, `zero` and `router-static` match the tables in order.
