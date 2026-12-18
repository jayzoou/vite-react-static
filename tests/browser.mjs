import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserType } from './engine.mjs'
import { fixture } from './fixture.mjs'

test('the browser reuses the static DOM, hydrates events and fetches no JS in static mode', async t => {
  const { run } = await fixture(t)
  const browser = await browserType.launch()
  t.after(() => browser.close())

  for (const hydrate of [true, false]) {
    const built = await run({ hydrate })
    const page = await browser.newPage()
    const errors = []
    const scripts = []
    page.on('pageerror', err => errors.push(err.message))
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
    // Fulfill requests from the build in memory. Don't contact external sites.
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://landing.test') return route.abort()
      const file = url.pathname.slice(1)
      if (!file) {
        // Classic script runs after parsing the button and before Vite's module.
        const probe = '<script>window.firstButton=document.querySelector("button")</script>'
        const body = hydrate ? built.html.replace('</body>', probe + '</body>') : built.html
        return route.fulfill({ contentType: 'text/html;charset=utf-8', body })
      }
      if (route.request().resourceType() === 'script') scripts.push(file)
      if (!built.files.includes(file)) return route.abort()
      return route.fulfill({ contentType: file.endsWith('.css') ? 'text/css' : 'text/javascript', body: await built.read(file) })
    })
    await page.goto('https://landing.test/')
    assert.equal(await page.title(), 'Static & fast')
    assert.equal(await page.locator('title').count(), 1)
    assert.equal(await page.locator('h1').textContent(), '你好 $&')
    assert.equal(await page.locator('h1').evaluate(h => getComputedStyle(h).color), 'rgb(0, 128, 128)')
    if (hydrate) {
      assert.ok(scripts.length)
      await page.locator('button').click()
      await page.waitForFunction(() => document.querySelector('button').textContent === '1', undefined, { timeout: 2500 })
      assert.equal(await page.evaluate(() => window.firstButton === document.querySelector('button')), true)
    } else {
      assert.deepEqual(scripts, [])
      assert.equal(await page.locator('script').count(), 0)
    }
    await page.locator('summary').click()
    assert.ok(await page.locator('details p').isVisible())
    assert.deepEqual(errors, [])
    await page.close()
  }
})

test('the example landing page ships one HTML file or a working interactive picker', async t => {
  const { build } = await import('vite')
  const browser = await browserType.launch()
  t.after(() => browser.close())
  for (const mode of ['production', 'static']) {
    const { output } = await build({ root: 'examples/single-page', mode, logLevel: 'silent', build: { write: false } })
    const page = await browser.newPage({ viewport: { width: 375, height: 760 } })
    const errors = []
    page.on('pageerror', err => errors.push(err.message))
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname.slice(1) || 'index.html'
      const file = output.find(item => item.fileName === path)
      if (!file) return route.abort()
      return file.type === 'asset'
        ? route.fulfill({ contentType: 'text/html;charset=utf-8', body: file.source })
        : route.fulfill({ contentType: 'text/javascript', body: file.code })
    })
    await page.goto('https://landing.test/')
    if (mode === 'production') {
      await page.locator('select').selectOption('pnpm', { timeout: 3000 })
      assert.equal(await page.locator('.install code').textContent(), 'pnpm add -D vite-react-static')
    } else {
      assert.deepEqual(output.map(file => file.fileName), ['index.html'])
      assert.equal(await page.locator('script, select').count(), 0)
    }
    await page.locator('summary').nth(1).click()
    assert.ok(await page.locator('details p').nth(1).isVisible())
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
})
