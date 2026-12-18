import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { serve, flags, sites, modes } from './serve.mjs'

// Observed paint times in a throttled browser, in addition to Lighthouse's estimates.
const rounds = Number(process.argv[2] || 5)
const dir = process.argv[3] || 'paint'
const conditions = {
  latency: 80,
  downloadThroughput: 4_000_000 / 8,
  uploadThroughput: 1_000_000 / 8,
  offline: false,
}
const viewport = { width: 412, height: 823 }
const cpuRate = 4
const rotate = (list, i) => list.slice(i % list.length).concat(list.slice(0, i % list.length))
mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({ executablePath: chromium.executablePath(), args: flags })
const srv = await serve()
async function measure(key, round) {
  const file = dir + '/' + key.replace('/', '-') + '-' + round + '.json'
  if (existsSync(file)) return
  const page = await browser.newPage({
    viewport,
    isMobile: true,
    deviceScaleFactor: 1.75,
    serviceWorkers: 'block',
  })
  const session = await page.context().newCDPSession(page)
  const errors = []
  const origin = srv.origins[key]
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  page.on('request', (r) => {
    if (r.url().startsWith('http') && !r.url().startsWith(origin)) errors.push(r.url())
  })
  try {
    await session.send('Network.enable')
    await session.send('Network.setCacheDisabled', { cacheDisabled: true })
    await session.send('Network.emulateNetworkConditions', conditions)
    await session.send('Emulation.setCPUThrottlingRate', { rate: cpuRate })
    await page.addInitScript(() => {
      new PerformanceObserver((list) => {
        const entry = list.getEntries().at(-1)
        window.lastPaint = {
          lcp: entry.startTime,
          tag: entry.element?.tagName,
          asset: entry.url.split('/').pop().slice(0, 80),
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true })
    })
    await page.goto(origin, { waitUntil: 'load', timeout: 45000 })
    // In a CSR app, load can fire before React has inserted the hero image.
    await page.locator('h1').first().waitFor()
    await page.waitForFunction(
      () =>
        document.images.length > 0 &&
        Array.from(document.images).every(
          (image) =>
            (image.loading === 'lazy' && image.getBoundingClientRect().top >= innerHeight) ||
            (image.complete && image.naturalWidth > 0),
        ),
    )
    await page.evaluate(() => document.fonts.ready)
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(250)
    const sample = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0]
      return {
        fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        ...window.lastPaint,
        ttfb: nav.responseStart,
        load: nav.loadEventEnd,
        transfer:
          nav.encodedBodySize +
          performance.getEntriesByType('resource').reduce((n, r) => n + r.encodedBodySize, 0),
        images: performance
          .getEntriesByType('resource')
          .filter((r) => r.initiatorType === 'img' || /\.(png|svg|jpe?g|webp|avif)$/.test(r.name)).length,
        rasterBytes: performance
          .getEntriesByType('resource')
          .filter((r) => /\.(png|jpe?g|webp|avif)$/i.test(r.name))
          .reduce((sum, r) => sum + r.encodedBodySize, 0),
        lastResource: Math.max(...performance.getEntriesByType('resource').map((r) => r.responseEnd)),
        js: performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).length,
        h1: Boolean(document.querySelector('h1')),
      }
    })
    if (
      errors.length ||
      !sample.fcp ||
      !sample.lcp ||
      !sample.h1 ||
      sample.ttfb < 60 ||
      (sample.js === 0) !== /(zero|router-static)$/.test(key)
    )
      throw Error(JSON.stringify({ key, sample, errors }))
    writeFileSync(file, JSON.stringify({ key, round, ...sample }, null, 2))
    console.log(
      round,
      key,
      Math.round(sample.ttfb),
      sample.fcp,
      sample.lcp,
      sample.tag,
      Math.round(sample.load),
    )
  } finally {
    await page.close()
  }
}
try {
  writeFileSync(
    dir + '/environment.json',
    JSON.stringify(
      { chromium: browser.version(), conditions, viewport, deviceScaleFactor: 1.75, cpuRate },
      null,
      2,
    ),
  )
  for (let round = 1; round <= rounds; round++)
    for (const site of rotate(sites, round - 1))
      for (const mode of rotate(modes, round - 1 + sites.indexOf(site)))
        await measure(site + '/' + mode, round)
} finally {
  await browser.close()
  srv.close()
}
