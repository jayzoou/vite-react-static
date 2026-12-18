import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browserType } from './engine.mjs'
import { fixture, template } from './fixture.mjs'
import { png } from './images-fixture.mjs'
let browser
before(async () => {
  browser = await browserType.launch()
})
after(async () => {
  await browser?.close()
})

async function inspect(t, files, options = {}, path = '/') {
  // Drain requests triggered by viewport changes before fixture() removes dist.
  const page = await browser.newPage({ viewport: { width: 375, height: 700 } })
  t.after(async () => {
    await page.unrouteAll({ behavior: 'wait' })
    await page.close()
  })
  const { run } = await fixture(t, files)
  const output = await run(options)
  const missing = [],
    errors = []
  page.setDefaultTimeout(7000)
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const button = document.querySelector('button')
      if (button) {
        window.original = button
        observer.disconnect()
      }
    })
    observer.observe(document, { childList: true, subtree: true })
  })
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 90)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 90))
  })
  await page.route('**/*', async (route) => {
    const req = route.request()
    if (req.resourceType() === 'document')
      return route.fulfill({ contentType: 'text/html', body: output.html })
    const f = decodeURIComponent(new URL(req.url()).pathname.slice(1))
    if (f === 'favicon.ico') return route.fulfill({ status: 204 })
    if (!output.files.includes(f)) {
      missing.push(f)
      return route.fulfill({ status: 404 })
    }
    if (f.includes('/Page-')) await new Promise((done) => setTimeout(done, 200))
    return route.fulfill({ path: join(output.dist, f) })
  })
  await page.goto('https://review.test' + path)
  await page.waitForLoadState('networkidle')
  return { page, missing, errors, output }
}

const assets = { 'hero.png': png(1000, 500, 16), 'other.png': png(960, 640, 204) }
const responsive = { images: { responsive: true } }
test('UTF-8 survives a static host without an HTTP charset in both modes', async (t) => {
  for (const hydrate of [true, false]) {
    const { page, errors } = await inspect(t, {}, { hydrate })
    assert.equal(await page.evaluate(() => document.characterSet), 'UTF-8')
    assert.equal(await page.locator('h1').textContent(), '你好 $&')
    if (hydrate) {
      await page.locator('button').click()
      await page.getByText('1', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.original === document.querySelector('button')), true)
    } else assert.equal(await page.locator('script').count(), 0)
    assert.deepEqual(errors, [])
  }
})

for (const [name, options] of Object.entries({
  baseline: {},
  auto: { images: 'auto' },
  responsive,
  static: { ...responsive, hydrate: false },
})) {
  test('preserve aspect ratio with width-only styling · ' + name, async (t) => {
    const { page } = await inspect(
      t,
      {
        ...assets,
        'App.tsx': `import x from './hero.png';export default ()=> <div style={{width:240}}><img src={x} style={{width:'100%'}}/></div>`,
      },
      options,
    )
    const size = await page.locator('img').evaluate(async (el) => {
      await el.decode()
      return [el.width, el.height]
    })
    assert.deepEqual(size, [240, 120])
  })
}
for (const [name, options] of Object.entries({ baseline: {}, responsive })) {
  test('switching a product changes the image the browser decodes · ' + name, async (t) => {
    const { page } = await inspect(
      t,
      {
        ...assets,
        'App.tsx': `import {useState} from 'react';import photo from './hero.png';import other from './other.png'
 function Picture({photo}){return <img src={photo}/>}
 export default function App(){const [p,set]=useState(photo);return <><button onClick={()=>set(other)}>switch</button><Picture photo={p}/></>}`,
      },
      options,
    )
    const src = () =>
      page.locator('img').evaluate(async (i) => {
        await i.decode()
        return i.currentSrc
      })
    const old = await src()
    await page.click('button')
    await page.waitForFunction(() => document.images[0].src.includes('other-'))
    assert.notEqual(await src(), old)
  })
}
for (const kind of ['control', 'lazy', 'fallback', 'no-loader', 'object', 'deep', 'zero']) {
  test('route hydration · ' + kind, async (t) => {
    const lazy = !['control', 'deep'].includes(kind)
    const files = {
      'Page.tsx': `import {useState} from 'react'
   import {useLoaderData} from 'react-router-dom'
   ${kind === 'no-loader' ? '' : 'export function loader({request}){if(!import.meta.env.SSR)window.calls=(window.calls||0)+1;return new URL(request.url).pathname}'}
   export function Component(){const data=useLoaderData();const [n,set]=useState(0);return <button onClick={()=>set(n+1)}>{data} [{n}]</button>}`,
      'Router.tsx': `import {createBrowserRouter,RouterProvider} from 'react-router-dom'
   ${lazy ? '' : "import {Component,loader} from './Page'"}
   const router=createBrowserRouter([{path:'/:slug?',${kind === 'fallback' ? 'hydrateFallbackElement:<span>Wait</span>,' : ''}
    ${kind === 'object' ? "id:'home',lazy:{Component:async()=>(await import('./Page')).Component,loader:async()=>(await import('./Page')).loader}" : lazy ? "lazy:()=>import('./Page')" : 'Component,loader'}}])
   if(!import.meta.env.SSR) window.router=router
   export default ()=> <RouterProvider router={router}/>`,
      'App.tsx':
        kind === 'deep'
          ? `import {lazy,Suspense} from 'react'; const R=lazy(()=>import('./Router'));export default ()=> <Suspense fallback={null}><R/></Suspense>`
          : `export {default} from './Router'`,
    }
    const { page, errors, output } = await inspect(
      t,
      files,
      { hydrate: kind !== 'zero' },
      kind === 'deep' ? '/new' : '/',
    )
    assert.equal(await page.locator('button').count(), 1)
    assert.deepEqual(errors, [])
    if (kind === 'zero') {
      assert(!output.files.some((f) => f.endsWith('.js')))
      return
    }
    await page.click('button')
    await page.waitForFunction(() => document.querySelector('button')?.innerText.endsWith('[1]'))
    if (kind !== 'deep') {
      assert(await page.evaluate(() => window.original === document.querySelector('button')))
      assert.equal(await page.evaluate(() => window.calls || 0), 0)
      if (kind !== 'no-loader') {
        await page.evaluate(() => window.router.navigate('/next'))
        await page.getByText('/next [1]', { exact: true }).waitFor()
        assert.equal(await page.evaluate(() => window.calls), 1)
      }
    } else assert.match(await page.locator('button').innerText(), /new/)
    assert.deepEqual(errors, [])
  })
}
test('0 JS compiles standalone template imports and their dynamic chunks without the application', async (t) => {
  const { missing, page, errors, output } = await inspect(
    t,
    {
      'index.html': template.replace(
        '</body>',
        '<script type="module" nonce="keep">import "./extra.ts"</script><script type="module">window.mode=import.meta.env.MODE</script></body>',
      ),
      'extra.ts':
        "import './extra.css';const count:number=4;import('./more').then(m=>window.extra=m.value+count)",
      'more.ts': 'export const value = 38',
      'extra.css': 'h1{padding:17px}',
    },
    { hydrate: false },
  )
  assert.equal(await page.evaluate(() => window.extra), 42)
  assert.equal(await page.evaluate(() => window.mode), 'production')
  assert.equal(await page.locator('h1').evaluate((el) => getComputedStyle(el).paddingTop), '17px')
  assert.equal(await page.locator('script[nonce]').evaluate((s) => s.nonce), 'keep')
  assert.doesNotMatch(output.html, /extra\.ts|data-vrs|modulepreload/)
  assert.deepEqual(errors, [])
  assert.deepEqual(missing, [])
})

test('CSS sizing, breakpoints and object-fit keep their authored geometry in both modes', async (t) => {
  const files = {
    ...assets,
    'style.css':
      'img{max-width:100%}.banner{width:100%}.crop{width:120px;height:56px;object-fit:cover}@media(min-width:600px){.banner{width:50%}}',
    'App.tsx': `import a from './hero.png';import b from './other.png';export default ()=> <div style={{width:240}}><img className="banner" src={a}/><img className="crop" src={b}/></div>`,
  }
  for (const hydrate of [true, false]) {
    const { page, errors } = await inspect(t, files, { hydrate, ...responsive })
    for (const width of [375, 760]) {
      await page.setViewportSize({ width, height: 720 })
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
      const layout = await page.locator('img').evaluateAll((images) =>
        Promise.all(
          images.map(async (i) => {
            await i.decode()
            return [i.width, i.height]
          }),
        ),
      )
      assert.deepEqual(layout, [
        [width === 375 ? 240 : 120, width === 375 ? 120 : 60],
        [120, 56],
      ])
    }
    assert.deepEqual(errors, [])
  }
})
