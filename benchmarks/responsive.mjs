import { settle } from './settle.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { flags, serve, sites, modes } from './serve.mjs'

assert(modes.includes('avif'))
const srv = await serve()
const browser = await chromium.launch({ args: flags })
const rows = []
const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 16)
async function compareIdenticalBuilds(before, after) {
  if (before.equals(after)) return { pixels: 0, max: 0 }
  const [a, b] = await Promise.all([before, after].map((png) => sharp(png).removeAlpha().raw().toBuffer()))
  assert.equal(a.length, b.length)
  let pixels = 0,
    max = 0
  for (let i = 0; i < a.length; i += 3) {
    const delta = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    )
    if (delta) pixels++
    max = Math.max(max, delta)
  }
  // Chromium occasionally rounds a few antialiased edges differently.
  assert(max <= 1 && pixels <= a.length / 3 / 10000, JSON.stringify({ pixels, max }))
  return { pixels, max }
}
function files(key) {
  const base = 'out/' + key
  return Object.fromEntries(
    readdirSync(base, { recursive: true })
      .filter((f) => !f.includes('.DS_Store') && statSync(join(base, f)).isFile())
      .sort()
      .map((f) => [f, hash(readFileSync(join(base, f)))]),
  )
}
async function inspect(key, width, height) {
  const origin = srv.origins[key]
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: width === 412 ? 1.75 : 1,
    isMobile: width < 1000,
    serviceWorkers: 'block',
  })
  const requests = [],
    errors = []
  page.on('request', (r) => {
    if (r.url().startsWith(origin)) requests.push(new URL(r.url()).pathname)
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  try {
    await page.goto(origin)
    await settle(page)
    const screenshot = await page.screenshot({ animations: 'disabled', scale: 'css' })
    const before = [...requests]
    const layout = await page.evaluate(() =>
      [...document.images].map((node) => {
        const rect = node.getBoundingClientRect()
        const attrs = [node.width, node.height, node.getAttribute('width'), node.getAttribute('height')]
        return {
          src: node.src.startsWith('data:') ? 'inline' : new URL(node.src).pathname,
          box: [rect.x, rect.y, rect.width, rect.height],
          attrs,
          lazy: node.loading === 'lazy',
          responsive: node.srcset.includes('/vrs/'),
        }
      }),
    )
    for (const im of await page.locator('img[loading=lazy]').all()) {
      await im.scrollIntoViewIfNeeded()
      await im.evaluate((el) => el.decode())
    }
    const sources = await page.evaluate(() =>
      [...document.images]
        .filter((n) => n.srcset.includes('/vrs/'))
        .map((n) => ({
          src: new URL(n.src).pathname,
          selected: new URL(n.currentSrc).pathname,
          lazy: n.loading === 'lazy',
          candidates: n.srcset.split(', ').map((v) => new URL(v.split(' ')[0], location.href).pathname),
          matchingHints: [...document.querySelectorAll('link[as=image]')].filter(
            (l) => l.imageSrcset === n.srcset && l.imageSizes === n.sizes && !l.hasAttribute('href'),
          ).length,
        })),
    )
    for (const item of sources) {
      assert.equal(item.matchingHints, item.lazy ? 0 : 1)
      assert(!requests.includes(item.src))
      assert.deepEqual(
        requests.filter((r) => item.candidates.includes(r)),
        [item.selected],
      )
      item.initial = before.includes(item.selected)
      // Near-viewport loading distance varies with network heuristics. Observe it independently.
      if (!item.lazy) assert(item.initial)
    }
    assert.deepEqual(errors, [], key)
    if (key.endsWith('zero')) assert.equal(requests.filter((r) => r.endsWith('.js')).length, 0)
    return { layout, screenshot, sources }
  } finally {
    await page.close()
  }
}
try {
  for (const site of sites)
    for (const suffix of ['', '-zero']) {
      const base = site + '/images' + suffix
      for (const [width, height] of [
        [412, 823],
        [768, 1024],
        [1440, 900],
      ]) {
        const before = await inspect(base, width, height)
        for (const format of ['webp', 'avif']) {
          const key = site + '/' + format + suffix
          const after = await inspect(key, width, height)
          assert.equal(before.layout.length, after.layout.length)
          let maxDelta = 0
          for (const [i, a] of after.layout.entries()) {
            const b = before.layout[i]
            assert.equal(a.src, b.src)
            assert.equal(a.lazy, b.lazy)
            assert.deepEqual(a.attrs.slice(2), b.attrs.slice(2))
            maxDelta = Math.max(maxDelta, ...a.box.map((x, j) => Math.abs(x - b.box[j])))
          }
          const row = {
            base,
            key,
            width,
            height,
            maxDelta,
            before: hash(before.screenshot),
            after: hash(after.screenshot),
            sources: after.sources,
          }
          console.log(
            key,
            width,
            maxDelta,
            after.sources.map((r) => r.selected.split('-').pop()),
          )
          rows.push(row)
          if (site === 'bank') assert.equal(after.sources.length, 3)
          else {
            assert.deepEqual(files(key), files(base))
            row.difference = await compareIdenticalBuilds(before.screenshot, after.screenshot)
          }
        }
      }
    }
  writeFileSync('responsive-checks.json', JSON.stringify(rows, null, 2))
  assert(
    rows.every((row) => row.maxDelta <= 1),
    'Image layout changed by more than one CSS pixel',
  )
} finally {
  await browser.close()
  srv.close()
}
