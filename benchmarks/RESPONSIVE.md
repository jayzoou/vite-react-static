# Responsive images on three React landing pages

[Guide](../README.md) · [Image scheduling study](IMAGES.md) · [Samples, geometry, quality and build timings](responsive-results.json)

We repeated the [three pinned projects and controls](README.md#sources-and-controls) using Vite 8.4.4, React 19.3.1 and the local plugin. Auto scheduling includes intrinsic dimensions and lazy loading. The only difference in the other two arms was setting `images: { responsive: true }` (WebP quality 88) or `images: { responsive: { format: 'avif' } }` (quality 65). We tested each setting with hydration and with `hydrate: false`. There were no site-specific image overrides, component edits for image handling or changes to routing. The shared shadcn fixes for server rendering, the local fonts and the avatar substitutions are the same as in earlier runs.

## What changed

HooBank showed the largest change. On the throttled phone viewport the LCP element remained the hero image on every run.

- **Hydration** went from 2772 ms with automatic scheduling to 852 ms with WebP (−69.3%) and 524 ms with AVIF (−81.1%).
- **0 JS** went from 2616 ms with automatic scheduling to 688 ms with WebP (−73.7%) and 472 ms with AVIF (−82.0%).

The browser chose a 768 px candidate on the 412 px screen at 1.75× DPR. Only that candidate was requested for the hero. The two lower images still used native lazy loading. In the separate unthrottled mobile check Chrome requested both before scrolling. The [layout audit](responsive.mjs) records that behavior independently of the [throttled measurements](paint.mjs).

Nike's switchable product image has a dynamic source. shadcn had no qualifying raster files of at least 96 KiB. For both projects, all three image settings produced byte-identical output within each rendering mode. All of the encoding results below therefore come from three transparent PNGs on a single site.

## Mobile performance

We compared every emitted file by path and contents. Nike and shadcn produced byte-identical builds across image settings within each rendering mode. They reuse the matching [baseline](results.json) samples, recorded as `measuredAs` in the raw data. HooBank was measured separately for each image setting. Running the full scripts repeats the measurements even for identical builds. Each distinct build received five cold loads and five mobile Lighthouse runs. All measurements are medians. The server ran locally over HTTP/1.1. Chrome 159 used a 412 × 823 viewport, 4 Mbps down, 80 ms latency and 4× CPU slowdown. Lighthouse 13.6 used simulated mobile throttling with 150 ms RTT and 1,638.4 Kbps. The Lighthouse score is Performance. Times are in ms. Raster KiB counts encoded PNG, JPEG, WebP and AVIF resource bodies. Total KiB includes the document and all resources before scrolling, excluding headers. Dist KiB is the entire uncompressed deployment directory, including originals.

| Site | Mode | Images | Score | LH LCP | Chrome FCP | Chrome LCP | Raster KiB | Total KiB | Dist KiB |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Nike | Hydrate | Auto | 100 | 751 | 296 | 296 | 290.0 | 2186.6 | 3575.5 |
| Nike | Hydrate | WebP | 100 | 751 | 296 | 296 | 290.0 | 2186.6 | 3575.5 |
| Nike | Hydrate | AVIF | 100 | 751 | 296 | 296 | 290.0 | 2186.6 | 3575.5 |
| Nike | 0 JS | Auto | 100 | 759 | 292 | 292 | 290.0 | 2109.3 | 3328.1 |
| Nike | 0 JS | WebP | 100 | 759 | 292 | 292 | 290.0 | 2109.3 | 3328.1 |
| Nike | 0 JS | AVIF | 100 | 759 | 292 | 292 | 290.0 | 2109.3 | 3328.1 |
| HooBank | Hydrate | Auto | 98 | 2401 | 280 | 2772 | 1129.0 | 1258.5 | 2674.8 |
| HooBank | Hydrate | WebP | 98 | 2401 | 284 | 852 | 188.1 | 318.1 | 4013.1 |
| HooBank | Hydrate | AVIF | 99 | 2252 | 284 | 524 | 107.7 | 237.7 | 3104.7 |
| HooBank | 0 JS | Auto | 100 | 1201 | 280 | 2616 | 1129.0 | 1181.2 | 2426.8 |
| HooBank | 0 JS | WebP | 100 | 1201 | 276 | 688 | 188.1 | 240.6 | 3764.6 |
| HooBank | 0 JS | AVIF | 100 | 1201 | 280 | 472 | 107.7 | 160.2 | 2856.2 |
| shadcn | Hydrate | Auto | 100 | 901 | 316 | 316 | 229.3 | 437.0 | 890.9 |
| shadcn | Hydrate | WebP | 100 | 901 | 316 | 316 | 229.3 | 437.0 | 890.9 |
| shadcn | Hydrate | AVIF | 100 | 901 | 316 | 316 | 229.3 | 437.0 | 890.9 |
| shadcn | 0 JS | Auto | 100 | 907 | 312 | 312 | 205.8 | 257.6 | 412.1 |
| shadcn | 0 JS | WebP | 100 | 907 | 312 | 312 | 205.8 | 257.6 | 412.1 |
| shadcn | 0 JS | AVIF | 100 | 907 | 312 | 312 | 205.8 | 257.6 | 412.1 |

For hydrated HooBank, Lighthouse estimated 2.40 s LCP with automatic scheduling or WebP and 2.25 s with AVIF. Its performance score rose from 98 to 99. All static configurations scored 100 with simulated LCP near 1.20 s. The direct throttling profile showed a larger improvement. These local observations cannot predict field p75 or CDN performance.

## Image quality and cost

| HooBank hero | Width | Bytes | Reduction | Luma SSIM, black / white | RGB PSNR, black / white |
| --- | ---: | ---: | ---: | ---: | ---: |
| PNG | 1338 | 1,090,500 | — | Reference | Reference |
| WebP | 768 | 127,076 | 88.3% | 0.9920 / 0.9921 | 38.65 / 38.86 dB |
| AVIF | 768 | 44,701 | 95.9% | 0.9892 / 0.9909 | 39.08 / 39.32 dB |

[Quality measurements](quality.mjs) compare each decoded candidate to the original resized to the same pixel dimensions using Sharp. The comparison uses black and white backgrounds and skips pixels fully transparent in both images. SSIM averages nonempty 8 × 8 luma blocks with population variance. PSNR uses the mean squared error of the three RGB channels. These measures isolate encoding artifacts. They cannot capture sharpness lost to downsampling or the browser's interpolation. All 20 variants preserved the alpha channel.

- **WebP** emitted 10 additional files totaling 1,369,144 B. Gzipped hydrated JS increased by 243 B.
- **AVIF** emitted 10 additional files totaling 438,926 B. Gzipped hydrated JS increased by 244 B.
- Both static versions emitted zero JS files and made zero script requests. All 36 comparisons at 412 × 823, 768 × 1024 and 1440 × 900 stayed within 0.453 CSS px of baseline image geometry. Each responsive image loaded only one candidate through scrolling. Hydrated interactions, static output and DOM reuse passed. For byte-identical builds, the screenshot check allows at most one intensity level of variation on at most 0.01% of pixels. The largest difference was 3 pixels.

## Build time

Median wall time in ms for five complete `vite build` invocations per column and row, including CLI startup and disk output. [Timing harness](timing.mjs) ran 150 builds in fresh processes. Cold clears only the plugin's image cache before a build. Warm immediately rebuilds with that cache, checking all HooBank cache hits. Neither resets the OS file cache. Every run checks the output file list and content against the performance build.

Apple M5 Pro, darwin arm64, Node v22.22.2, Sharp 0.35.6.

| Site | Mode | Auto | WebP cold | WebP warm | AVIF cold | AVIF warm |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Nike | Hydrate | 460 | 450 | 441 | 452 | 445 |
| Nike | 0 JS | 452 | 434 | 437 | 441 | 432 |
| HooBank | Hydrate | 438 | 1629 | 459 | 1923 | 472 |
| HooBank | 0 JS | 420 | 1649 | 446 | 1917 | 453 |
| shadcn | Hydrate | 628 | 623 | 625 | 615 | 620 |
| shadcn | 0 JS | 614 | 619 | 624 | 605 | 623 |

## Reproduce

From the repository root, run `npm ci` and `npm run build`. In `benchmarks/` run `npm ci --ignore-scripts` and `npm run bench:responsive` with a fresh `.work/` directory and a Chromium install as in the [baseline instructions](README.md). Include optional native dependencies. The summary is written to `.work/summary.json`. To resume after a build, set `VRS_RESPONSIVE=1` and run the remaining scripts in [package.json](package.json) in order.
