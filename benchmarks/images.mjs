import { settle } from './settle.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createHash } from 'node:crypto'
import { statSync, writeFileSync } from 'node:fs'
import { serve, flags, sites, modes } from './serve.mjs'

assert(modes.includes('images'), 'Set VRS_IMAGES=1 for the image comparison.')
const srv = await serve()
const browser = await chromium.launch({ executablePath: chromium.executablePath(), args: flags })
const rows = []
// The label comes from the baseline layout and file size, independently of the plugin.
// Count elements, not HTTP requests. Ignore hidden boxes for both labels.
async function inspect(site, mode, width, height) {
  const key = site + '/' + mode
  const origin = srv.origins[key]
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: width === 412 ? 1.75 : 1,
    isMobile: width < 1000,
    serviceWorkers: 'block',
  })
  const errors = []
  const requests = []
  page.on('request', (r) => {
    if (r.url().startsWith('http')) requests.push(r.url())
  })
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  try {
    await page.goto(origin)
    await page.locator('h1').first().waitFor()
    await settle(page)
    const visual = createHash('sha256')
      .update(await page.screenshot({ animations: 'disabled', scale: 'css' }))
      .digest('hex')
      .slice(0, 12)
    const images = await page.evaluate(() =>
      Array.from(document.images, (im) => {
        const rect = im.getBoundingClientRect(),
          css = getComputedStyle(im)
        const display =
          rect.width > 0 && rect.height > 0 && css.visibility !== 'hidden' && css.opacity !== '0'
        return {
          src: im.src.startsWith('data:') ? 'inline' : new URL(im.src).pathname,
          visible:
            display && rect.bottom > 0 && rect.top < innerHeight && rect.left < innerWidth && rect.right > 0,
          below: display && rect.top >= innerHeight,
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
          lazy: im.loading === 'lazy',
          width: im.getAttribute('width'),
          height: im.getAttribute('height'),
        }
      }),
    )
    const initial = [...requests]
    for (const image of images) {
      image.size = image.src === 'inline' ? 0 : statSync('out/' + key + decodeURI(image.src)).size
      image.requested = initial.includes(new URL(image.src, origin).href)
    }
    for (const im of await page.locator('img[loading=lazy]').all()) {
      await im.scrollIntoViewIfNeeded()
      await im.evaluate((el) => el.decode())
    }
    const natural = await page.evaluate(() =>
      Array.from(document.images, (el) => [el.naturalWidth, el.naturalHeight]),
    )
    assert.deepEqual(errors, [], key)
    assert(requests.every((url) => url.startsWith(origin)))
    return { visual, images, natural }
  } finally {
    await page.close()
  }
}
try {
  for (const [width, height] of [
    [412, 823],
    [768, 1024],
    [1440, 900],
  ])
    for (const site of sites) {
      for (const [base, optimized] of [
        ['hydrate', 'images'],
        ['zero', 'images-zero'],
      ]) {
        const before = await inspect(site, base, width, height)
        const after = await inspect(site, optimized, width, height)
        assert.equal(before.images.length, after.images.length)
        const items = before.images.map((im, i) => {
          const next = after.images[i]
          assert.equal(im.src, next.src)
          const large = /\.(?:png|jpe?g|webp)$/i.test(im.src) && im.size >= 96 * 1024
          const added = !im.lazy && next.lazy
          const resized = next.width !== im.width || next.height !== im.height
          const sameLayout = ['x', 'y', 'w', 'h'].every((k) => Math.abs(im[k] - next[k]) <= 1)
          const correctSize =
            !resized || (+next.width === after.natural[i][0] && +next.height === after.natural[i][1])
          return { ...im, large, added, requestedAfter: next.requested, resized, sameLayout, correctSize }
        })
        const totals = {
          site,
          base,
          width,
          height,
          visual: before.visual,
          after: after.visual,
          visible: items.filter((v) => v.visible).length,
          visibleDeferred: items.filter((v) => v.visible && v.added).length,
          below: items.filter((v) => v.below).length,
          targets: items.filter((v) => v.large && v.below).length,
          deferred: items.filter((v) => v.added).length,
          hits: items.filter((v) => v.added && v.large && v.below).length,
          saved: items.filter((v) => v.added && v.requested && !v.requestedAfter).length,
          measured: items.filter((v) => v.resized).length,
          wrongSize: items.filter((v) => !v.correctSize).length,
          moved: items.filter((v) => !v.sameLayout).map((v) => v.src),
        }
        console.log(JSON.stringify(totals))
        rows.push({ ...totals, items })
      }
    }
  writeFileSync('image-checks.json', JSON.stringify(rows, null, 2))
  assert(
    rows.every(
      (r) =>
        r.visibleDeferred === 0 &&
        r.wrongSize === 0 &&
        r.hits === r.deferred &&
        r.moved.length === 0 &&
        r.visual === r.after,
    ),
    'Compare image-checks.json for layout changes or incorrect deferrals',
  )
} finally {
  await browser.close()
  srv.close()
}
