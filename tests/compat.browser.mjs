import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserType } from './engine.mjs'
import { fixture } from './fixture.mjs'

const origin = 'https://landing.test'

async function open(browser, build, path, { nonce, javaScriptEnabled = true } = {}) {
  const page = await browser.newPage({ javaScriptEnabled, serviceWorkers: 'block' })
  const errors = []
  const scripts = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.resourceType() === 'script') scripts.push(url.href)
    if (url.origin !== origin) return route.abort()
    if (request.resourceType() === 'document') {
      if (url.pathname === '/signup') return route.fulfill({ contentType: 'text/html', body: 'Thanks' })
      // Classic script runs after parsing the button but before module evaluation.
      const probe = `<script nonce="${nonce ?? ''}">window.originalButton=document.querySelector("button")</script>`
      const body = build.html.includes('data-vrs')
        ? build.html.replace('</body>', probe + '</body>')
        : build.html
      const headers = nonce ? { 'Content-Security-Policy': `script-src 'nonce-${nonce}'` } : {}
      return route.fulfill({ headers, contentType: 'text/html;charset=utf-8', body })
    }
    const file = url.pathname.slice(1)
    if (!build.files.includes(file)) return route.abort()
    const contentType = file.endsWith('.css')
      ? 'text/css'
      : file.endsWith('.svg')
        ? 'image/svg+xml'
        : 'text/javascript'
    await route.fulfill({ contentType, body: await build.read(file) })
  })
  page.setDefaultTimeout(4000)
  await page.goto(origin + path)
  return { page, errors, scripts }
}

test('data router reuses matching HTML and reruns a loader for changed search and path under strict CSP', async (t) => {
  const { run } = await fixture(t, {
    'App.tsx': `import {RouterProvider} from 'react-router/dom'
      import {router} from './router'
      export default () => <RouterProvider router={router}/>`,
    'router.tsx': `import {createBrowserRouter, useLoaderData} from 'react-router'
      import {useState} from 'react'
      function Page(){
        const label=useLoaderData()
        const [count, set]=useState(0)
        return <button onClick={()=>set(count+1)}>{label} {count}</button>
      }
      export const router=createBrowserRouter([{path:'/:slug?', Component:Page, loader: ({request})=>{
        if(!import.meta.env.SSR) window.calls=(window.calls||0)+1
        const u=new URL(request.url)
        return u.searchParams.get('campaign') ?? u.pathname
      }}], {basename:'/shop'})`,
  })
  const nonce = 'local-nonce'
  const build = await run({}, { html: { cspNonce: nonce } })
  const browser = await browserType.launch()
  t.after(() => browser.close())
  for (const [path, text, match] of [
    ['/shop', '/shop', true],
    ['/shop?campaign=sale', 'sale', false],
    ['/shop/pricing', '/shop/pricing', false],
  ]) {
    const { page, errors } = await open(browser, build, path, { nonce })
    await page.getByRole('button', { name: text + ' 0', exact: true }).click()
    await page.getByRole('button', { name: text + ' 1', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.originalButton === document.querySelector('button')), match)
    assert.equal(await page.evaluate(() => window.calls ?? 0), match ? 0 : 1)
    assert.deepEqual(errors, [])
    await page.close()
  }
})

test('BrowserRouter supports history fallback and guarded separate roots preserve unmount', async (t) => {
  const { run } = await fixture(t, {
    'main.tsx': `import {createRoot} from 'react-dom/client'
      import {BrowserRouter,Routes,Route} from 'react-router-dom'
      const target=document.getElementById('app')
      if(target===null) throw Error('mount point')
      const root=createRoot(target)
      root.render(<BrowserRouter><Routes>
        <Route path="/" element={<><button>Home</button><meta itemProp="image" content="hero.jpg"/></>}/>
        <Route path="/pricing" element={<button>Plans</button>}/>
      </Routes></BrowserRouter>)
      if(!import.meta.env.SSR) window.unmount=()=>root.unmount()`,
  })
  const build = await run()
  const browser = await browserType.launch()
  t.after(() => browser.close())
  for (const [path, name] of [
    ['/', 'Home'],
    ['/pricing', 'Plans'],
  ]) {
    const { page, errors } = await open(browser, build, path)
    await page.getByText(name, { exact: true }).waitFor()
    assert.equal(
      await page.evaluate(() => window.originalButton === document.querySelector('button')),
      path === '/',
    )
    await page.evaluate(() => window.unmount())
    assert.equal(await page.locator('button').count(), 0)
    assert.deepEqual(errors, [])
    await page.close()
  }
})

test('lazy styles and URL images work before JS with either mode and native forms post without scripts', async (t) => {
  const { run } = await fixture(t, {
    'App.tsx': `import {lazy,Suspense} from 'react'
      const Hero=lazy(()=>import('./hero'))
      export default ()=> <Suspense><Hero/></Suspense>`,
    'hero.tsx': `import './hero.css'
      export default ()=> <form method="post" action="/signup">
        <img src={new URL('./hero.svg', import.meta.url).href}/>
        <input name="plan" defaultValue="pro"/><button>Send</button>
      </form>`,
    'hero.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>',
    'hero.css': 'button{color:rgb(2,4,6)}',
  })
  const browser = await browserType.launch()
  t.after(() => browser.close())
  for (const hydrate of [true, false]) {
    const build = await run({ hydrate }, { build: { assetsInlineLimit: 0, cssCodeSplit: true } })
    for (const javaScriptEnabled of [false, true]) {
      const { page, errors, scripts } = await open(browser, build, '/', { javaScriptEnabled })
      assert.equal(await page.locator('button').evaluate((b) => getComputedStyle(b).color), 'rgb(2, 4, 6)')
      assert.equal(await page.locator('img').evaluate((img) => img.naturalWidth), 20)
      if (!hydrate) {
        assert.equal(await page.locator('script').count(), 0)
        const submit = page.waitForRequest(origin + '/signup')
        await page.locator('button').click()
        const request = await submit
        assert.equal(request.method(), 'POST')
        assert.equal(request.postData(), 'plan=pro')
        assert.deepEqual(scripts, [])
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
})
