# Image loading on three React landing pages

[Setup and project revisions](README.md) · [Measurements](image-results.json) · [Plugin guide](../README.md)

The comparison changes one Vite option, `images: 'auto'`. We rebuilt each project with automatic hydration and with `hydrate: false`, with and without this option. No site-specific image rules were used. The same [source adjustments](README.md#sources-and-controls) as the earlier benchmarks apply, including the shared shadcn compatibility fixes. The Vite and React Router baselines are in the earlier study. This experiment isolates the effect of the image option.

## What changed

- **HooBank** kept the 1,090,500-byte hero image eager, supplied dimensions for all three large PNGs and deferred `bill.png` and `card.png`. Their two automatic preloads were removed. The two files total 1,162,188 bytes. Hydrated JS grew by 54 gzip bytes. The static output emitted no application JS.
- **Nike** kept the switchable product image eager. Its URL comes from React state. The image sits below the fold on the two smaller screens and is visible on desktop. The other large illustrations are SVGs.
- **shadcn** had no raster images at or above the 96 KiB automatic threshold. Both Nike and shadcn produced byte-identical output with the option on and off in each mode.

On HooBank the median browser LCP fell from 5104 to 2772 ms (45.7%) with hydration and from 4948 to 2616 ms (47.1%) with zero JS. The hero remained the LCP element. The two other PNGs are still in the deployment directory and load on scroll.

## Mobile cold loads

We compared every emitted file by path and contents. Nike and shadcn produced byte-identical builds across image settings within each rendering mode. They reuse the matching [baseline](results.json) samples, recorded as `measuredAs` in the raw data. HooBank was measured separately for each image setting. Running the full scripts repeats the measurements even for identical builds. Each row summarizes five audits and five separate browser navigations. Times are milliseconds. The score is Lighthouse Performance. The browser series used 4 Mbps down, 80 ms latency and 4× CPU slowdown. Browser KiB counts encoded document and resource bodies before scrolling, without headers. JS KiB is the sum of individually gzipped output JS files.

| Site | Build | Score | LH FCP | LH LCP | LH Speed Index | Chrome FCP | Chrome LCP | Browser KiB | JS KiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Nike | Hydrate | 100 | 751 | 751 | 751 | 296 | 296 | 2186.6 | 77.24 |
| Nike | Hydrate + auto | 100 | 751 | 751 | 751 | 296 | 296 | 2186.6 | 77.24 |
| Nike | 0 JS | 100 | 759 | 759 | 759 | 292 | 292 | 2109.3 | 0.00 |
| Nike | 0 JS + auto | 100 | 759 | 759 | 759 | 292 | 292 | 2109.3 | 0.00 |
| HooBank | Hydrate | 97 | 751 | 2626 | 751 | 300 | 5104 | 2393.3 | 77.16 |
| HooBank | Hydrate + auto | 98 | 751 | 2401 | 751 | 280 | 2772 | 1258.5 | 77.21 |
| HooBank | 0 JS | 100 | 757 | 1201 | 757 | 300 | 4948 | 2316.1 | 0.00 |
| HooBank | 0 JS + auto | 100 | 756 | 1201 | 756 | 280 | 2616 | 1181.2 | 0.00 |
| shadcn | Hydrate | 100 | 901 | 901 | 1124 | 316 | 316 | 437.0 | 155.83 |
| shadcn | Hydrate + auto | 100 | 901 | 901 | 1124 | 316 | 316 | 437.0 | 155.83 |
| shadcn | 0 JS | 100 | 907 | 907 | 907 | 312 | 312 | 257.6 | 0.00 |
| shadcn | 0 JS + auto | 100 | 907 | 907 | 907 | 312 | 312 | 257.6 | 0.00 |

Lighthouse 13.6 simulated mobile throttling at 150 ms RTT and 1,638.4 Kbps. It can request lazy resources during its initial trace. The mobile Chrome series waited for fonts, eagerly loaded and visible images and network idle. It avoided scrolling or waiting for unrequested offscreen images. The groups ran serially with rotating order. All builds reused the same local assets. Browser measurements and Lighthouse estimates are separate comparisons. These are local lab runs, not field data.

## What the automatic rules caught

We used the unoptimized layout as the reference. Each image element was counted once per viewport and mode. The large-image reference set includes visible and below-viewport local PNG, JPEG and WebP elements of at least 96 KiB, including dynamic sources. An element starting at or below the viewport bottom was a target for this geometric comparison. This reference deliberately includes images that the plugin protects. It does not judge whether delaying each image would improve the page.

| Viewport | Visible images, all sizes | Large images below fold | Correctly deferred | Visible images deferred | Requests avoided before scroll |
| --- | ---: | ---: | ---: | ---: | ---: |
| 412 × 823 | 14 | 6 | 4 | 0 | 4 |
| 768 × 1024 | 14 | 6 | 4 | 0 | 4 |
| 1440 × 900 | 23 | 4 | 4 | 0 | 2 |

- All 12 decisions to defer an image were below the fold. That is 12/12 precision and 12/16 recall (75%) against the large-image reference set. Of 24 observations of large images, 20 matched that geometric label. The four other observations were the two smaller viewports and two modes for Nike's product image.
- The 12 deferrals represent **two distinct files** on HooBank. Repeated observations are useful for checking layout changes and are not independent examples of generalization. No visible image was deferred across 51 observations of visible elements, including inline assets.
- At desktop width Chrome fetched HooBank's nearer image before scrolling despite its lazy hint. Native lazy loading is a browser decision. All 18 comparisons matched first-viewport screenshots and image positions within one CSS pixel. All 18 added dimension pairs matched decoded natural sizes. Deferred images decoded after scrolling.
- Hydrated interactions passed on all three sites. The static builds made zero script requests. Native loading may be eager when scripting is disabled in the browser. The static measurements use the normal browser configuration with no application script on the page.

## Reproduce

Follow the [installation steps](README.md#reproduce) with a fresh `benchmarks/.work/`. In the benchmark directory run the following commands instead of the baseline benchmark.

```sh
npm run bench:images
```

The [layout checks](images.mjs) compare 412 × 823, 768 × 1024 and 1440 × 900. The [build script](build.mjs) uses the ordinary Vite command. The results are stored in `.work/summary.json`. To resume after completing the builds, export `VRS_IMAGES=1` and run the remaining scripts in [package.json](package.json) in order. The mode names are `hydrate`, `images`, `zero` and `images-zero`.
