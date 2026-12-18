import { settle } from './settle.mjs'
import { chromium } from 'playwright-core'
import { writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { serve, flags, sites, modes } from './serve.mjs'
const srv = await serve()
const browser = await chromium.launch({ executablePath: chromium.executablePath(), args: flags })
const rows = []
try {
  mkdirSync('checks', { recursive: true })
  for (const site of sites)
    for (const mode of modes) {
      const key = site + '/' + mode
      const url = srv.origins[key]
      const page = await browser.newPage({
        viewport: { width: 412, height: 823 },
        isMobile: true,
        deviceScaleFactor: 1.75,
        serviceWorkers: 'block',
      })
      const errors = [],
        scripts = []
      page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 160))
      })
      page.on('request', (r) => {
        if (r.resourceType() === 'script') scripts.push(r.url())
        if (!r.url().startsWith(url) && r.url().startsWith('http')) errors.push(r.url())
      })
      page.setDefaultTimeout(3500)
      await page.addInitScript(() => {
        const ob = new MutationObserver(() => {
          const el = document.querySelector('h1')
          if (el) {
            window.initial = el
            ob.disconnect()
          }
        })
        ob.observe(document, { childList: true, subtree: true })
      })
      await page.goto(url)
      await page.locator('h1').first().waitFor()
      await settle(page)
      const state = await page.evaluate(() => ({
        reused: document.querySelector('h1') === window.initial,
        h1: document.querySelector('h1').textContent,
        text: document.body.innerText.replace(/\s+/g, ' ').trim(),
        theme: document.documentElement.className,
        broken: [...document.images]
          .filter((e) => !e.naturalWidth && e.loading !== 'lazy')
          .map((e) => e.src.slice(0, 60)),
        css: document.styleSheets.length,
        rect: document.querySelector('h1').getBoundingClientRect().toJSON(),
      }))
      state.text = createHash('sha256').update(state.text).digest('hex').slice(0, 12)
      const shot = await page.screenshot({
        path: 'checks/' + site + '-' + mode + '.png',
        animations: 'disabled',
        scale: 'css',
      })
      const visual = createHash('sha256').update(shot).digest('hex').slice(0, 12)
      let live = false
      if (site === 'nike') {
        const images = page.locator('#home img[alt="shoe colletion"]')
        const src = await images.first().getAttribute('src')
        await images.nth(2).click()
        live = src !== (await images.first().getAttribute('src'))
      } else if (site === 'bank') {
        await page.locator('nav img[alt=menu]').click()
        live = await page.locator('.sidebar').isVisible()
      } else {
        const btn = page.locator('#faq button').first()
        await btn.click()
        live = (await btn.getAttribute('aria-expanded')) === 'true'
      }
      const row = { key, visual, live, ...state, errors, scriptRequests: scripts.length }
      rows.push(row)
      console.log(
        key,
        visual,
        state.text,
        state.reused,
        live,
        errors.slice(0, 2),
        state.broken,
        scripts.length,
      )
      for (const img of await page.locator('img[loading=lazy]').all()) {
        await img.scrollIntoViewIfNeeded()
        await img.evaluate((node) => node.decode())
      }
      await page.close()
    }
  writeFileSync('checks.json', JSON.stringify(rows, null, 2))
  if (
    rows.some(
      (r) =>
        r.errors.length || r.broken.length || !r.reused || r.live !== !/(zero|router-static)$/.test(r.key),
    )
  )
    process.exitCode = 1
} finally {
  await browser.close()
  srv.close()
}
