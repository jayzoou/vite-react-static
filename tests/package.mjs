import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { png } from './images-fixture.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browserType } from './engine.mjs'

// Explicit opt-in suite. Install the local tarball outside the workspace so
// missing exports, files and accidentally required peers cannot be masked.
const npm = (cwd, ...args) =>
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
  })

test(
  'tarball works with Vite 6, 7 and 8 across standalone React and router apps',
  { timeout: 420000 },
  async (t) => {
    const temp = await mkdtemp(join(tmpdir(), 'vrs-package-'))
    t.after(() => rm(temp, { recursive: true, force: true }))
    // Exercise the real prepack lifecycle. stdout must contain only npm JSON.
    const [pack] = JSON.parse(npm(process.cwd(), 'pack', '--json', '--pack-destination', temp))
    const name = pack.filename
    const paths = new Set(pack.files.map(({ path }) => path))
    for (const path of ['LICENSE', 'README.md', 'README.zh-CN.md', 'bin/vite-react-static.js', 'package.json'])
      assert(paths.has(path), `Missing from tarball: ${path}`)
    for (const path of paths)
      assert.match(path, /^(?:dist\/|bin\/vite-react-static\.js$|LICENSE$|README(?:\.zh-CN)?\.md$|package\.json$)/)
    const browser = process.env.VRS_PACKAGE_BROWSER ? await browserType.launch() : undefined
    t.after(() => browser?.close())
    const [major, minor] = process.versions.node.split('.').map(Number)
    // react-router@8.5.5 itself requires Node >=22.22.0. Test Vite 8
    // without a router on all supported versions, including the minimum.
    const supportsRouter8 = major > 22 || (major === 22 && minor >= 22)
    for (const [vite, plugin, router, react = '19.3.1'] of [
      ['6.4.0', '4.7.0', 'react-router-dom@7.5.3', '19.0.0'],
      ['6.4.6', '4.7.0', null],
      ['7.3.8', '5.2.0', 'react-router-dom@7.18.8'],
      ['8.4.4', '6.3.1', null],
      ...(supportsRouter8 ? [['8.4.4', '6.3.1', 'react-router@8.5.5']] : []),
    ]) {
      const root = join(temp, 'vite-' + vite + (router ? '-router' : ''))
      await mkdir(root)
      await writeFile(join(root, 'package.json'), '{"type":"module","private":true}')
      npm(
        root,
        'install',
        '--engine-strict',
        '--no-audit',
        '--no-fund',
        '--no-save',
        join(temp, name),
        'react@' + react,
        'react-dom@' + react,
        'typescript@5.9.3',
        '@types/node@22.20.5',
        'vite@' + vite,
        '@vitejs/plugin-react@' + plugin,
        ...(router ? [router] : []),
      )
      const routerPkg = router?.split('@')[0]
      const help = execFileSync(join(root, 'node_modules/.bin/vite-react-static'), ['--help'], {
        cwd: root,
        encoding: 'utf8',
      })
      assert.match(help, /vite-react-static build/)
      execFileSync(process.execPath, ['-e', `
        const assert = require('node:assert/strict')
        const plugin = require('vite-react-static/plugin')
        assert.equal(plugin().name, 'vite-react-static')
        assert.equal(typeof require('vite-react-static/node').build, 'function')
      `], { cwd: root, stdio: 'inherit' })
      const add = (file, source) => writeFile(join(root, file), source)
      await add(
        'consumer.cts',
        `import plugin = require('vite-react-static/plugin')
        import node = require('vite-react-static/node')
        const options: plugin.StaticReactOptions = {images:{responsive:true,dimensions:false}}
        plugin(options)
        void node.build`,
      )
      await add(
        'consumer.mts',
        `import plugin, {type StaticReactOptions} from 'vite-react-static/plugin'
        const options: StaticReactOptions = {hydrate:false}
        plugin(options)`,
      )
      execFileSync(
        process.execPath,
        [
          'node_modules/typescript/bin/tsc',
          '--module',
          'nodenext',
          '--target',
          'es2022',
          '--strict',
          '--noEmit',
          'consumer.cts',
          'consumer.mts',
        ],
        { cwd: root, stdio: 'inherit', timeout: 30000 },
      )
      await readFile(join(root, 'node_modules/vite-react-static/LICENSE'), 'utf8')
      await add(
        'vite.config.ts',
        `import react from '@vitejs/plugin-react'
      import staticReact from 'vite-react-static/plugin'
      export default ({mode})=>({plugins:[react(),staticReact({hydrate:mode!=='static',images:{responsive:true}})],build:{assetsInlineLimit:0}})`,
      )
      await add(
        'index.html',
        '<!doctype html><div id="app"></div><script type="module" src="/main.tsx"></script>',
      )
      await add(
        'main.tsx',
        `import {createRoot} from 'react-dom/client'
      import {lazy, Suspense} from 'react'
      ${router ? `import {createBrowserRouter, RouterProvider} from '${routerPkg}'` : ''}
      const Hero=lazy(()=>import('./Hero'))
      const page=<Suspense><Hero/></Suspense>
      const mount=document.getElementById("app")
      if(!mount) throw new Error("missing")
      createRoot(mount).render(${router ? `<RouterProvider router={createBrowserRouter([{path:'/',element:page,loader:()=>42}])}/>` : 'page'})`,
      )
      await add(
        'Hero.tsx',
        `import './hero.css'
      import {useEffect} from 'react'
      import Worker from './worker?worker'
      import mainPhoto from './main-photo.png'
      import product from './product.png'
      const image = new URL('./hero.svg', import.meta.url)
      export default function Hero(){
        useEffect(()=>{ new Worker() }, [])
        return <><title>Landing</title><section><h1>Ready</h1><img src={mainPhoto}/></section>
            <section><img src={image.href}/></section><section><img src={product}/></section></>
      }`,
      )
      await add('main-photo.png', png())
      await add('product.png', png(320, 180))
      await add('worker.ts', 'self.postMessage(1)')
      await add('hero.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')
      await add('hero.css', 'h1 {color: green}')
      for (const mode of ['production', 'static']) {
        execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--mode', mode], {
          cwd: root,
          timeout: 30000,
        })
        const html = await readFile(join(root, 'dist/index.html'), 'utf8')
        const files = await readdir(join(root, 'dist'), { recursive: true })
        assert.match(html, /<title>Landing<\/title>[\s\S]*<h1>Ready<\/h1>/)
        for (const ext of ['.css', '.svg'])
          assert.ok(
            files.some((f) => f.endsWith(ext) && html.includes(f)),
            html,
          )
        assert.match(html, /<img width="320" height="180" loading="lazy"/, html)
        assert.doesNotMatch(html, /referrerpolicy="vrs-|<link[^>]+product-/i)
        assert.match(html, /imagesrcset="[^"]+\.webp /)
        assert.match(html, /srcset="[^"]+\.webp /)
        assert(files.some((f) => f.endsWith('.webp') && html.includes(f)))
        assert.doesNotMatch(html, /file:\/\//)
        assert.equal(html.includes('__staticRouterHydrationData'), !!router && mode === 'production')
        assert.equal(
          files.some((f) => f.endsWith('.js')),
          mode === 'production',
        )
        if (mode === 'static') assert.doesNotMatch(html, /<script|data-vrs|modulepreload/)
      }
      const doc = await readFile(join(root, 'index.html'), 'utf8')
      await add('index.html', doc + '<script type="module">import "./metrics.ts"</script>')
      await add('metrics.ts', 'const marker: string = "independent"; window.metrics = marker')
      execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--mode', 'static'], {
        cwd: root,
        timeout: 30000,
      })
      const staticHtml = await readFile(join(root, 'dist/index.html'), 'utf8')
      const standalone = (await readdir(join(root, 'dist'), { recursive: true })).filter((name) =>
        name.endsWith('.js'),
      )
      assert.equal(standalone.length, 1)
      assert(staticHtml.includes(standalone[0]))
      assert.doesNotMatch(staticHtml, /metrics\.ts|modulepreload|data-vrs/)
      assert.match(await readFile(join(root, 'dist', standalone[0]), 'utf8'), /independent/)
      await add('index.html', doc)
      if (!router) {
        // Simulate a host that cannot load the optional native image codec.
        await rename(join(root, 'node_modules/sharp'), join(root, 'no-sharp'))
        const missing = execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
          cwd: root,
          timeout: 30000,
          stdio: 'pipe',
        })
        assert(missing.length)
        const fallback = await readFile(join(root, 'dist/index.html'), 'utf8')
        assert.doesNotMatch(fallback, /\.webp|imagesrcset/)
        assert.match(fallback, /loading="lazy"/)
      }
      if (router && browser) {
        await add(
          'Page.tsx',
          `import {useState} from 'react'
          import {useLoaderData} from '${routerPkg}'
          export function loader(){if(!import.meta.env.SSR) window.loads++;return 'OK'}
          export function Component(){const [n,set]=useState(0);return <button onClick={()=>set(n+1)}>{useLoaderData()} {n}</button>}`,
        )
        await add(
          'main.tsx',
          `import {createRoot} from 'react-dom/client'
          import {createBrowserRouter,RouterProvider} from '${routerPkg}'
          const router=createBrowserRouter([{path:'/',lazy:()=>import('./Page')}])
          createRoot(document.getElementById('app')).render(<RouterProvider router={router}/>)`,
        )
        execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
          cwd: root,
          timeout: 30000,
        })
        const page = await browser.newPage()
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          if (['error', 'warning'].includes(m.type())) errors.push(m.text())
        })
        const html = await readFile(join(root, 'dist/index.html'), 'utf8')
        await page.route('**/*', (route) => {
          const path = new URL(route.request().url()).pathname
          return path === '/'
            ? route.fulfill({
                contentType: 'text/html',
                body:
                  html + '<script>window.loads=0;window.original=document.querySelector("button")</script>',
              })
            : route.fulfill({ path: join(root, 'dist', path) })
        })
        await page.goto('https://package.test/', { waitUntil: 'networkidle' })
        await page.getByText('OK 0', { exact: true }).click({ timeout: 4000 })
        await page.getByText('OK 1', { exact: true }).waitFor({ timeout: 4000 })
        assert.equal(
          await page.evaluate(
            () => window.original === document.querySelector('button') && window.loads === 0,
          ),
          true,
        )
        assert.deepEqual(errors, [])
        await page.close()
      }
      t.diagnostic(
        `Vite ${vite} · React ${react} · ${router ?? 'no router'} · both modes and declarations passed`,
      )
    }
  },
)
