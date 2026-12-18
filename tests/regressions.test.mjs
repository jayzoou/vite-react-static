import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import staticReact from 'vite-react-static/plugin'
import { fixture, main, template } from './fixture.mjs'

const zero = { hydrate: false }
const home = 'export default () => <h1>Home</h1>'
const app = (source) => ({ 'App.tsx': source })
const router = (loader) =>
  app(`import { createBrowserRouter, RouterProvider } from 'react-router-dom'
  const router = createBrowserRouter([{path:'/',loader:${loader},element:<h1>Home</h1>}])
  export default () => <RouterProvider router={router}/>`)

test('encoded spaces in the local entry resolve to the same module in both builds', async (t) => {
  const { run } = await fixture(t, {
    'index.html': template.replace('/main.tsx', '/main%20page.tsx'),
    'main page.tsx': main,
  })
  for (const hydrate of [true, false]) assert.match((await run({ hydrate })).html, /你好/)
})

test('entry handles mount guards and does not silently erase other DOM references', async (t) => {
  const entry = `import {createRoot} from 'react-dom/client'
    const label = (target) => target
    const target = document.querySelector('#app')
    if (!target) { throw new Error("missing node") }
    createRoot(target).render(<h1>{label('Ready')}</h1>)`
  const { run } = await fixture(t, { 'main.tsx': entry })
  for (const hydrate of [false, true]) assert.match((await run({ hydrate })).html, /<h1>Ready/)
  const invalid = await fixture(t, {
    'main.tsx': entry.replace('createRoot(target)', 'target.focus(); createRoot(target)'),
  })
  await assert.rejects(invalid.run(), /target.*(?:reference|mount|used)/i)
})

test('asset URLs work as objects and strings for relative and nested deployments', async (t) => {
  const { run } = await fixture(t, {
    ...app(`const hero=new URL('./hero.svg',import.meta.url)
      export default () => <><img src={hero.href}/><a href={hero.toString()}>Link</a></>`),
    'hero.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>',
  })
  for (const base of ['./', '/shop/', 'https://cdn.example.org/images/']) {
    const { files, html } = await run(zero, { base, build: { assetsInlineLimit: 0 } })
    const image = files.find((file) => file.endsWith('.svg'))
    assert.ok(image && html.includes('<img src="' + base + image + '"'), html)
    assert.ok(html.includes('<a href="' + base + image + '"'), html)
    assert.doesNotMatch(html, /file:\/\/|localhost/)
  }
})

test('rejects invisible output, non-success responses, broken assets and React-only form actions', async (t) => {
  for (const [files, options, error] of [
    [
      app('import {Suspense} from "react";export default () => <Suspense>{null}</Suspense>'),
      zero,
      /empty landing/,
    ],
    [router('() => new Response("missing", {status:404})'), {}, /404/],
    [app(router('() => null')['App.tsx'].replace('<h1>Home</h1>', 'null')), {}, /empty landing/],
    [app('export default () => <img src="file:///local/hero.png"/>'), {}, /file:/],
    [
      app('export default () => <form action={async()=>{}}><button>Send</button></form>'),
      zero,
      /form.*action/i,
    ],
    [app('export default () => <button formAction={()=>{}}>Go</button>'), zero, /form.*action/i],
    [
      app(
        `export default () => <div dangerouslySetInnerHTML={{__html:'<button onclick="run()">GO</button>'}}/>`,
      ),
      zero,
      /executable HTML/,
    ],
    [
      app(`import {createBrowserRouter,RouterProvider} from 'react-router-dom'
      const router=createBrowserRouter([{path:'/',element:<main/>}],{hydrationData:{loaderData:{}}})
      export default ()=> <RouterProvider router={router}/>`),
      {},
      /hydrationData/,
    ],
  ]) {
    const { run } = await fixture(t, files)
    await assert.rejects(run(options), error)
  }
})

test('hydration data must survive a JSON round trip, static data may stay rich', async (t) => {
  for (const value of ['new Date(0)', 'new Map()', 'NaN', 'undefined', '2n', 'Promise.resolve(42)']) {
    const { run } = await fixture(t, router(`() => ({payload: ${value}})`))
    await assert.rejects(run(), /loaderData.*payload.*JSON/i)
    assert.match((await run(zero)).html, /Home/)
  }
})

test('router passes context and uses inert, escaped JSON for hydration', async (t) => {
  const { run } = await fixture(
    t,
    app(`import {createBrowserRouter, RouterProvider, useLoaderData, createContext, RouterContextProvider} from 'react-router'
    const Locale=createContext()
    const router=createBrowserRouter([{path:'/',loader:({context})=>context.get(Locale),Component:()=> <p>{useLoaderData()}</p>}],{
      getContext(){const c=new RouterContextProvider();c.set(Locale,'CN</script><i>');return c}
    })
    export default ()=> <RouterProvider router={router}/>`),
  )
  const { html } = await run()
  assert.match(html, /<p>CN&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<\/script><i>|window\.__staticRouterHydrationData/)
  assert.match(html, /type="application\/json"/)
  assert.doesNotMatch((await run(zero)).html, /<script/)
})

test('zero JS drops component scripts, script preloads, worker assets and maps, keeps JSON-LD and template scripts', async (t) => {
  const { run } = await fixture(t, {
    'index.html': template.replace('</head>', '<script type="module">window.analytics=1</script></head>'),
    ...app(`import Worker from './task?worker'
      import {useEffect} from 'react'
      import {preload} from 'react-dom'
      export default function App(){
        useEffect(()=>{new Worker()},[])
        preload('/prefetch.js',{as:'script'})
        return <><h1>Home</h1><script>window.unwanted=1</script><script async src="/app.js"/>
          <script type="application/ld+json">{"{}"}</script></>
      }`),
    'task.ts': 'self.postMessage(42)',
  })
  const { html, files } = await run(zero, { build: { sourcemap: true } })
  assert.doesNotMatch(html, /prefetch\.js|unwanted|app\.js|modulepreload/)
  assert.match(html, /application\/ld\+json/)
  assert.match(html, /<script type="module">window.analytics=1<\/script>/)
  assert.deepEqual(
    files.filter((f) => /\.js(?:\.map)?$/.test(f)),
    [],
  )
})

test('0 JS cleans CDN and post-transformed bundle URLs without touching template analytics', async (t) => {
  const { run } = await fixture(t, {
    'index.html': template.replace(
      '</head>',
      '<script src="https://analytics.test/track.js"></script><script type="module" src="https://analytics.test/module.js"></script></head>',
    ),
    ...app(home),
  })
  for (const extra of [
    {
      experimental: {
        renderBuiltUrl: (f, ctx) => (ctx.hostType === 'html' ? 'https://cdn.test/' + f : undefined),
      },
    },
    {
      plugins: [
        react(),
        {
          name: 'cdn',
          transformIndexHtml: {
            order: 'post',
            handler: (html) => html.replace('/assets/index-', '/cache/assets/index-'),
          },
        },
        staticReact(zero),
      ],
    },
    {
      plugins: [
        react(),
        {
          name: 'cdn',
          transformIndexHtml: {
            order: 'post',
            handler: (html) => html.replace(/\/assets\/index-[^"]+\.js/, 'https://cdn.test/entry'),
          },
        },
        staticReact(zero),
      ],
    },
  ]) {
    const { html } = await run(zero, extra)
    assert.equal(html.match(/type="module"/g)?.length, 1)
    assert.doesNotMatch(html, /modulepreload|cdn\.test\/entry/)
    assert.match(html, /analytics.test\/track.js/)
    assert.match(html, /analytics.test\/module.js/)
    assert.match(html, /rel="stylesheet"/)
  }
})

test('static cleanup preserves an intentional script download imported as a URL', async (t) => {
  const { run } = await fixture(t, {
    ...app("import file from './sample.js?url'; export default () => <a download href={file}>Download</a>"),
    'sample.js': 'console.log(42)',
  })
  const { html, files } = await run(zero, { build: { assetsInlineLimit: 0 } })
  assert.ok(files.some((file) => file.endsWith('.js') && html.includes('href="/' + file + '"')))
  assert.doesNotMatch(html, /<script/)
})

test('missing or implicit head retains metadata, itemProp remains in the root', async (t) => {
  for (const doc of [
    template.replace('</head>', ''),
    '<!doctype html><div id="app"></div><script type="module" src="/main.tsx"></script>',
  ]) {
    const { run } = await fixture(t, {
      'index.html': doc,
      ...app(
        `export default () => <><title>New</title><meta name="description" content="hello"/><h1>Home</h1><meta itemProp="name" content="Product"/></>`,
      ),
    })
    const { html } = await run(zero)
    assert.match(html, /<title>New<\/title>[\s\S]*content="hello"[\s\S]*<h1>Home<\/h1><meta itemProp=/)
    assert.doesNotMatch(html, /Default|Original/)
  }
})

test('CSS follows actual lazy dependencies and excludes other pages', async (t) => {
  const { run } = await fixture(t, {
    ...app(`import {lazy,Suspense} from 'react'
      const Hero = lazy(()=>import('./hero')), Other=lazy(()=>import('./other'))
      export default ()=> <Suspense>{typeof window!=='undefined'&&location.pathname==='/other'?<Other/>:<Hero/>}</Suspense>`),
    'hero.tsx': "import './hero.css';export default () => <h1>Hero</h1>",
    'hero.css': 'h1{padding:33px}',
    'other.tsx': "import './other.css';export default () => <h1>Other</h1>",
    'other.css': 'h1{margin:77px}',
  })
  for (const hydrate of [true, false]) {
    const { html, files, read } = await run({ hydrate }, { build: { cssCodeSplit: true }, base: '/promo/' })
    const css = await Promise.all(
      files.filter((f) => f.endsWith('.css') && html.includes('/promo/' + f)).map(read),
    )
    assert.match(css.join(''), /33px/)
    assert.doesNotMatch(css.join(''), /77px/)
    if (!hydrate) assert.ok(files.filter((f) => f.endsWith('.css')).every((f) => html.includes(f)))
  }
})

test('server import and loader have a deadline, temporary files are cleaned up', async (t) => {
  const loader = router(`({request})=>new Promise((_, reject)=>request.signal.addEventListener("abort", ()=>{
    if(import.meta.env.SSR) writeFileSync(join(import.meta.dirname, '..', 'aborted.txt'), 'aborted')
    reject(request.signal.reason)
  }))`)
  loader['App.tsx'] =
    "import {writeFileSync} from 'node:fs';import {join} from 'node:path';" + loader['App.tsx']
  for (const files of [app('if(import.meta.env.SSR) await new Promise(()=>{});' + home), loader]) {
    const { run, root } = await fixture(t, files)
    await assert.rejects(run({ timeout: 250 }, { build: { target: 'esnext' } }), /timed out/)
    if (files === loader) assert.equal(await readFile(join(root, 'aborted.txt'), 'utf8'), 'aborted')
    assert.deepEqual(
      (await readdir(root)).filter((n) => n.startsWith('.vite-react-static-')),
      [],
    )
  }
})

test('build integrations write the client once', async (t) => {
  const calls = []
  const { run } = await fixture(t)
  await run(
    {},
    {
      plugins: [
        react(),
        {
          name: 'report',
          apply: 'build',
          writeBundle(opts) {
            calls.push(opts.dir)
          },
        },
        staticReact(),
      ],
    },
  )
  assert.equal(calls.length, 1)
})
