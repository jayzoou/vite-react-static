import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { browserType } from './engine.mjs'
import { fixture } from './fixture.mjs'
import { art, photos } from './images-fixture.mjs'

async function verifyImage(locator, javaScriptEnabled) {
  // Firefox does not settle HTMLImageElement.decode() in a script-disabled
  // document. Check the pixels synchronously there, as a static reader would.
  if (!javaScriptEnabled) {
    const painted = await locator.evaluate((image) => {
      if (!image.complete || !image.naturalWidth || !image.currentSrc) return false
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0, 8, 8)
      return context.getImageData(0, 0, 8, 8).data.some((v, i) => i % 4 === 3 && v > 0)
    })
    assert(painted, 'Expected a loaded image with visible pixels')
    return
  }
  await locator.evaluate((image) => image.decode())
}

for (const format of [undefined, 'webp', 'avif'])
  test(`${format ?? 'original'} images keep hydrated nodes and work in static output with scripting on and off`, async (t) => {
    const { run } = await fixture(t, format ? { ...photos, 'hero.png': await art() } : photos)
    const browser = await browserType.launch()
    t.after(() => browser.close())
    for (const hydrate of [true, false]) {
      const build = await run({
        images: format ? { responsive: { format, widths: [320, 768] } } : 'auto',
        hydrate,
      })
      for (const javaScriptEnabled of hydrate ? [true] : [true, false]) {
        const page = await browser.newPage({
          viewport: { width: 412, height: 823 },
          deviceScaleFactor: 1.75,
          javaScriptEnabled,
        })
        page.setDefaultTimeout(5000)
        const errors = [],
          requests = []
        page.on('pageerror', (err) => errors.push(err.message))
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text())
        })
        await page.route('**/*', async (route) => {
          const req = route.request()
          if (req.resourceType() === 'document')
            return route.fulfill({ contentType: 'text/html', body: build.html })
          const name = new URL(req.url()).pathname.slice(1)
          if (!build.files.includes(name)) return route.abort()
          requests.push(name)
          const contentType = name.endsWith('.webp')
            ? 'image/webp'
            : name.endsWith('.avif')
              ? 'image/avif'
              : name.endsWith('.png')
                ? 'image/png'
                : name.endsWith('.css')
                  ? 'text/css'
                  : 'text/javascript'
          return route.fulfill({ contentType, body: await readFile(join(build.dist, name)) })
        })
        if (hydrate)
          await page.addInitScript(() => {
            const observer = new MutationObserver(() => {
              const list = document.querySelectorAll('img')
              if (list.length === 3) {
                window.original = [...list]
                observer.disconnect()
              }
            })
            observer.observe(document, { subtree: true, childList: true })
          })
        await page.goto('https://images.test/')
        await verifyImage(page.locator('[alt=Hero]'), javaScriptEnabled)
        const candidates = await page
          .locator('img')
          .evaluateAll((list) =>
            list.map((im) =>
              im.srcset
                ? im.srcset.split(', ').map((c) => c.split(' ')[0].slice(1))
                : [im.getAttribute('src').slice(1)],
            ),
          )
        const hits = (i) => requests.filter((n) => candidates[i].includes(n))
        assert.equal(hits(0).length, 1)
        if (format) {
          assert.equal(
            requests.some((x) => x.endsWith('.png')),
            false,
          )
          const hints = await page
            .locator('link[as=image]')
            .evaluateAll((links) => links.map((l) => [l.imageSrcset, l.imageSizes, l.getAttribute('href')]))
          assert.deepEqual(hints, [[await page.locator('[alt=Hero]').getAttribute('srcset'), '100vw', null]])
          assert(hits(0)[0].endsWith('.' + format))
        }
        if (javaScriptEnabled) assert.equal(hits(1).length, 0)
        if (hydrate) {
          await page.getByRole('button').click()
          await page.getByText('1', { exact: true }).waitFor()
          assert.equal(
            await page.evaluate(() => window.original.every((el, i) => el === document.images[i])),
            true,
          )
        } else {
          assert.equal(requests.filter((x) => x.endsWith('.js')).length, 0)
          assert.equal(await page.locator('script').count(), 0)
        }
        const product = page.locator('[alt=Product]')
        await product.scrollIntoViewIfNeeded()
        // Intersection can select the lazy source on the next frame. Decoding
        // before that selection is aborted by WebKit even for a plain PNG.
        if (javaScriptEnabled)
          await page.waitForFunction(() => {
            const image = document.querySelector('[alt=Product]')
            return image.complete && image.currentSrc && image.naturalWidth > 0
          })
        await verifyImage(product, javaScriptEnabled)
        assert.equal(
          await product.evaluate((im) => new URL(im.currentSrc).pathname.slice(1)),
          hits(1)[0],
        )
        assert.equal(hits(1).length, 1)
        assert.equal(hits(0).length, 1)
        if (format)
          assert.equal(
            requests.some((x) => x.endsWith('.png')),
            false,
          )
        const [width, height, naturalWidth, naturalHeight] = await product.evaluate((im) =>
          [im.width, im.height, im.naturalWidth, im.naturalHeight],
        )
        assert.deepEqual([width, height], [280, 175])
        assert.equal(naturalWidth, format ? 412 : 280)
        // For 100vw the density-corrected height is 257.5 CSS pixels.
        // Firefox rounds up and Chromium and WebKit truncate.
        assert.ok(Math.abs(naturalHeight - naturalWidth * 175 / 280) <= 0.5, String(naturalHeight))
        assert.deepEqual(errors, [])
        await page.close()
      }
    }
  })
