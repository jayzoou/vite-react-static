import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fixture, main, template } from './fixture.mjs'

test('hydrates an unchanged Vite entry and keeps the extra JS below 1 KB gzip', async t => {
  const { run, root } = await fixture(t)
  async function size(build) {
    let result = 0
    for (const f of build.files.filter(f => f.endsWith('.js'))) {
      const source = await build.read(f)
      assert.doesNotMatch(source, /react-router|__staticRouterHydrationData/)
      result += gzipSync(source).length
    }
    return result
  }
  const baseline = await size(await run(null))
  const built = await run()
  const bytes = await size(built)
  t.diagnostic(`SPA ${baseline} B, prerendered ${bytes} B (${bytes - baseline} B gzip delta)`)
  assert.ok(bytes > 0 && bytes - baseline < 1024)
  assert.match(built.html, /id=['"]app['"] data-vrs>/)
  assert.match(built.html, /<h1>你好 \$&amp;<\/h1>/)
  assert.match(built.html, /<button id="[^"]*landing-/)
  assert.match(built.html, /<head>[\s\S]*<title>Static &amp; fast<\/title>[\s\S]*<\/head>/)
  assert.match(built.html, /content="New"/)
  assert.doesNotMatch(built.html, /Default|Original|Loading…/)
  assert.equal(await readFile(join(root, 'main.tsx'), 'utf8'), main)
  assert.equal(await readFile(join(root, 'index.html'), 'utf8'), template)
})

test('0 JS keeps assets, lazy CSS, inline analytics and external scripts, drops app chunks and maps', async t => {
  const { run } = await fixture(t, {
    'index.html': template.replace('</body>', '<script>window.userScript=true</script><script async src="https://example.org/analytics.js"></script></body>'),
    'App.tsx': `import { lazy, Suspense } from 'react'
      const Offer = lazy(() => import('./Offer'))
      export default () => <Suspense fallback="Pending"><Offer /></Suspense>`,
    'Offer.tsx': `import './offer.css'
      import photo from './hero.svg'
      export default () => <article>Ready<img src={photo} alt="hero"/></article>`,
    'offer.css': 'article { padding: 14px }',
    'hero.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>',
  })
  const { html, files, read } = await run({ hydrate: false }, {
    base: '/promo/', build: { sourcemap: true, outDir: 'public-site', assetsInlineLimit: 0 },
  })
  assert.match(html, /<article>Ready/)
  assert.match(html, /<head>[\s\S]*rel="preload" as="image"[\s\S]*<\/head>/)
  assert.match(html, /window.userScript=true/)
  assert.match(html, /example.org\/analytics.js/)
  assert.doesNotMatch(html, /Pending|data-vrs|modulepreload|type="module"/)
  assert.ok(!files.some(name => /\.[cm]?js(\.map)?$/.test(name)), files.join(' '))
  const image = files.find(f => f.endsWith('.svg'))
  assert.ok(image && html.includes('/promo/' + image))
  assert.match(await read(files.find(f => f.endsWith('.css'))), /14px/)
})

test('namespace import, separate root, local variable and relative base', async t => {
  const { run } = await fixture(t, {
    'main.tsx': `import ReactDOM from 'react-dom/client'
      import App from './App'
      const target = document.querySelector('#app')!
      const root = ReactDOM.createRoot(target)
      root.render(<App />)`,
  })
  const hydrated = await run({}, { base: './' })
  assert.match(hydrated.html, /data-vrs/)
  const bare = await run({ hydrate: false }, { base: './' })
  assert.doesNotMatch(bare.html, /<script|data-vrs|modulepreload/)
})

test('invalid entries, missing or duplicated roots and React errors fail without leaving temporary files', async t => {
  for (const [files, expected] of [
    [{ 'main.tsx': 'console.log("no root")' }, /createRoot/],
    [{ 'index.html': template.replace("id='app'", "id='other'") }, /exactly one container/],
    [{ 'index.html': template.replace('</body>', '<div id="app"></div></body>') }, /exactly one container/],
    [{ 'App.tsx': 'export default function App(){throw Error("broken render")}' }, /broken render/],
    [{ 'App.tsx': 'export default () => null' }, /empty landing/],
  ]) {
    const { run, root } = await fixture(t, files)
    await assert.rejects(run(), expected)
    assert.deepEqual((await readdir(root)).filter(n => n.startsWith('.vite-react-static-')), [])
  }
})

test('workspace exports expose plugin and legacy Node entry in ESM and CommonJS', async () => {
  const require = createRequire(import.meta.url)
  assert.equal(typeof require('vite-react-static/plugin'), 'function')
  assert.equal(typeof require('vite-react-static/node').build, 'function')
  assert.equal(typeof (await import('vite-react-static/node')).build, 'function')
})

test('inlines eligible CSS only when requested, preserving styles with URL dependencies', async t => {
  const options = { hydrate: false, inlineCssLimit: 4096 }
  const { run } = await fixture(t)
  const result = await run(options)
  assert.match(result.html, /<style>h1\{/)
  assert.doesNotMatch(result.html, /stylesheet/)
  assert.deepEqual(result.files.filter(f => f.includes('.')), ['index.html'])
  const image = await fixture(t, {
    'style.css': 'body { background: url(./image.svg) }',
    'image.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  })
  const { html, files } = await image.run(options, { base: './', build: { assetsInlineLimit: 0 } })
  assert.match(html, /rel="stylesheet"/)
  assert.ok(files.some(f => f.endsWith('.svg')))
})

test('relative base applies to SSR image URLs as well as module scripts', async t => {
  const { run } = await fixture(t, {
    'App.tsx': "import picture from './photo.svg';export default () => <img src={picture} />",
    'photo.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  })
  const { html } = await run({}, { base: './', build: { assetsInlineLimit: 0 } })
  assert.match(html, /<img src="\.\/assets\/photo-/)
  assert.match(html, /as="image" href="\.\/assets\/photo-/)
})

test('accepts an existing BrowserRouter landing page', async t => {
  const { run } = await fixture(t, {
    'App.tsx': `import { BrowserRouter, Routes, Route, Link } from 'react-router-dom'
    export default () => <BrowserRouter basename="/shop"><Routes>
      <Route index element={<Link to="/pricing">Plans</Link>} />
    </Routes></BrowserRouter>`,
  })
  const { html } = await run({ hydrate: false })
  assert.match(html, /href="\/shop\/pricing"/)
  assert.doesNotMatch(html, /<script/)
})

test('a separate Data Router entry resolves the landing loader, serializing only for hydration', async t => {
  const { run } = await fixture(t, {
    'App.tsx': `import { RouterProvider } from 'react-router/dom'
      import { router } from './router'
      export default () => <RouterProvider router={router} />`,
    'router.tsx': `import { createBrowserRouter, useLoaderData } from 'react-router'
      export const router = createBrowserRouter([{ path: '/', loader: async () => "Already rendered",
        Component: () => <h2>{useLoaderData()}</h2> }])`,
  })
  for (const hydrate of [true, false]) {
    const { html } = await run({ hydrate })
    assert.match(html, /<h2>Already rendered<\/h2>/)
    assert.equal(html.includes('__staticRouterHydrationData'), hydrate)
    if (!hydrate) assert.doesNotMatch(html, /<script/)
  }
})

test('the legacy CLI still renders the multi-page example', async () => {
  const root = join(process.cwd(), 'examples/multiple-pages')
  execFileSync(process.execPath, [join(process.cwd(), 'bin/vite-react-static.js'), 'build'], { cwd: root })
  for (const page of ['a', 'b', 'c']) {
    const html = await readFile(join(root, 'dist', page, 'index.html'), 'utf8')
    assert.ok(html.includes(`<div>${page}</div>`))
  }
  execFileSync(process.execPath, [join(process.cwd(), 'bin/vite-react-static.js'), 'build', '--base', './'], { cwd: root })
  const nested = await readFile(join(root, 'dist', 'a', 'index.html'), 'utf8')
  assert.match(nested, /src="\.\.\/assets\/.+\.js"/)
  assert.match(nested, /href="\.\.\/assets\/.+\.css"/)
})
