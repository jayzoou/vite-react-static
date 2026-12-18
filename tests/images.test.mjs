import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { parse } from 'parse5'
import { fixture, template } from './fixture.mjs'
import { photos, png } from './images-fixture.mjs'

function tags(html, name) {
  const rows = []
  function visit(node) {
    if (node.tagName === name) rows.push(Object.fromEntries(node.attrs.map((a) => [a.name, a.value])))
    node.childNodes?.forEach(visit)
  }
  visit(parse(html))
  return rows
}

function verify(html) {
  assert.doesNotMatch(html, /referrerpolicy="vrs-|data-vrs-image/i)
  const [hero, product, card] = tags(html, 'img')
  assert.deepEqual([hero.width, hero.height, hero.loading], ['260', '160', undefined])
  assert.deepEqual([product.width, product.height, product.loading], ['280', '175', 'lazy'])
  assert.deepEqual([card.width, card.height, card.loading], ['150', '90', 'lazy'])
  assert.deepEqual(
    tags(html, 'link')
      .filter((r) => r.as === 'image')
      .map((r) => r.href),
    [hero.src],
  )
}

test('images opt in, match barrel imports, keep the hero and remove only deferred preloads', async (t) => {
  const { run, root } = await fixture(t, photos)
  const before = await run()
  const off = await run({ images: false })
  assert.equal(before.html, off.html)
  assert.equal(tags(before.html, 'link').filter((x) => x.as === 'image').length, 3)
  for (const hydrate of [true, false]) {
    const build = await run({ hydrate, images: 'auto' })
    verify(build.html)
    const js = build.files.filter((f) => f.endsWith('.js'))
    assert.equal(js.length, hydrate ? 1 : 0)
    if (hydrate) {
      const code = await build.read(js[0])
      assert.match(code, /loading:["'`]lazy/)
      assert.doesNotMatch(code, /referrerPolicy:["'`]vrs-|image-size/)
    } else assert.doesNotMatch(build.html, /<script|data-vrs|modulepreload/)
    assert.equal(await readFile(join(root, 'App.tsx'), 'utf8'), photos['App.tsx'])
  }
})

test('absolute, relative and CDN bases keep matching preloads and asset URLs', async (t) => {
  const { run } = await fixture(t, photos)
  for (const base of ['./', '/shop/', 'https://cdn.example.com/static/']) {
    const { html } = await run({ images: 'auto' }, { base })
    verify(html)
    for (const img of tags(html, 'img')) assert.ok(img.src.startsWith(base), img.src)
  }
})

test('manual rules work for entry JSX and literal public URLs without affecting excluded assets', async (t) => {
  const { root, run } = await fixture(t, {
    'main.tsx': `import {createRoot} from 'react-dom/client'
      import cover from './cover.png'
      createRoot(document.getElementById('app')!).render(<main>
        <img src={cover}/><img src="/public.png"/><img src="/small.png"/><img src="/broken.png"/>
      </main>)`,
    'cover.png': png(),
  })
  await mkdir(join(root, 'public'))
  for (const [name, buffer] of [
    ['public.png', png(203, 77)],
    ['small.png', png(8, 6)],
    ['broken.png', 'not an image'],
  ])
    await writeFile(join(root, 'public', name), buffer)
  const images = {
    mode: 'manual',
    exclude: ['cover.png'],
    critical: ['public/public.png'],
    lazy: ['public/small.png', 'public/broken.png'],
  }
  for (const hydrate of [true, false]) {
    const { html } = await run({ hydrate, images })
    const [cover, critical, small, broken] = tags(html, 'img')
    assert.equal(cover.width, undefined)
    assert.deepEqual([critical.width, critical.loading], ['203', undefined])
    assert.deepEqual(small, { src: '/small.png', width: '8', height: '6', loading: 'lazy' })
    assert.deepEqual(broken, { src: '/broken.png' })
    assert.doesNotMatch(html, /referrerpolicy="vrs-/i)
  }
  await assert.rejects(
    run({ images: { lazy: ['cover.png'], critical: ['./cover.png'] } }),
    /Conflicting image rules/,
  )
})

test('author intent, shared elements, dynamic sources, picture and carousel stay untouched', async (t) => {
  const files = {}
  const shapes = [
    'loading="eager"',
    'fetchPriority="high"',
    'srcSet="/a.png 2x"',
    'referrerPolicy="origin"',
    'width={100}',
    '{...props}',
  ]
  const list = shapes.map((props, i) => `<img src={a${i}} ${props}/>`).join('')
  let imports = ''
  for (let i = 0; i < 12; i++) {
    files[i + '.png'] = png(260 + i, 160, i)
    imports += `import a${i} from './${i}.png';`
  }
  const { run } = await fixture(t, {
    ...files,
    'App.tsx': `${imports}
    const props={alt:'x'}
    function Shared(){return <img src={a9}/>}
    export default function App(){
      const dynamic = a10
      return <>
        <section><h1>Cover</h1><img src={a11}/></section><section>Copy</section>
        <section>${list}<picture><img src={a6}/></picture><div className="carousel"><img src={a7}/></div>
        <img src={a8}/><img src={a8}/><Shared/><Shared/><img src={dynamic}/>
        <img src="https://example.org/offsite.png"/></section>
      </>
    }`,
  })
  const { html } = await run({ images: { exclude: ['11.png'] } })
  assert.doesNotMatch(html, /loading="lazy"|referrerpolicy="vrs-|height=/i)
  assert.match(html, /referrerPolicy="origin"/i)
  assert.match(html, /fetchPriority="high"/i)
})

test('keep user-written resource hints in the template and component', async (t) => {
  const { run, root } = await fixture(t, {
    'index.html': template.replace('</head>', '<link rel="preload" as="image" href="/photo.png"></head>'),
    'App.tsx': `import {preload} from 'react-dom'
    import photo from './manual.png'
    export default function App(){
      preload(photo,{as:'image',fetchPriority:'high'})
      return <><h1>Manual</h1><img src={photo}/><img src="/photo.png"/></>
    }`,
    'manual.png': png(),
  })
  await mkdir(join(root, 'public'))
  await writeFile(join(root, 'public/photo.png'), png(300, 200))
  const { html } = await run({ images: { lazy: ['manual.png', 'public/photo.png'] } })
  const links = tags(html, 'link').filter((n) => n.as === 'image')
  assert.equal(links.length, 2, JSON.stringify(links))
  assert.ok(links.some((n) => n.fetchpriority === 'high'))
  assert.ok(links.some((n) => n.href === '/photo.png'))
  assert.doesNotMatch(html, /loading="lazy"|referrerpolicy="vrs-/i)
})

test('image planning runs a route loader once and retains its hydration data', async (t) => {
  const { run, root } = await fixture(t, {
    ...photos,
    'main.tsx': `import {createRoot} from 'react-dom/client'
    import {createBrowserRouter, RouterProvider} from 'react-router'
    import App from './App'
    const router=createBrowserRouter([{path:'/',element:<App/>,loader:async()=>{
      if(import.meta.env.SSR) (await import('node:fs')).appendFileSync('MARKER','!')
      return 1234
    }}])
    createRoot(document.getElementById('app')!).render(<RouterProvider router={router}/>)`,
  })
  const file = join(root, 'calls')
  const main = join(root, 'main.tsx')
  await writeFile(main, (await readFile(main, 'utf8')).replace('MARKER', file))
  for (const hydrate of [true, false]) {
    const { html } = await run({ images: 'auto', hydrate })
    verify(html)
    assert.equal(html.includes('data-vrs-router'), hydrate)
    assert.equal(await readFile(file, 'utf8'), hydrate ? '!' : '!!')
  }
})

test('recognizes camera orientation and static WebP dimensions, skips animated and invalid files', async (t) => {
  // Minimal image headers are enough to exercise metadata parsing.
  const jpeg = Buffer.from(
    'ffd8ffe1002245786966000049492a0008000000010012010300010000000600000000000000ffc00011080078014003012200021101031101ffd9',
    'hex',
  )
  const webp = Buffer.from('524946461600000057454250565038580a000000000000003f0100770000', 'hex')
  const animated = Buffer.from(webp)
  animated[20] = 2
  const { run, root } = await fixture(t, {
    'App.tsx': `export default ()=> <section><img src="/rotated.jpg"/><img src="/wide.webp"/>
    <img src="/animated.webp"/><img src="/truncated.png"/></section>`,
  })
  await mkdir(join(root, 'public'))
  const assets = {
    'rotated.jpg': jpeg,
    'wide.webp': webp,
    'animated.webp': animated,
    'truncated.png': png().subarray(0, 12),
  }
  for (const [name, data] of Object.entries(assets)) await writeFile(join(root, 'public', name), data)
  const { html } = await run({
    images: { mode: 'manual', lazy: Object.keys(assets).map((n) => 'public/' + n) },
  })
  const [photo, wide, animation, broken] = tags(html, 'img')
  assert.deepEqual([photo.width, photo.height, photo.loading], ['120', '320', 'lazy'])
  assert.deepEqual([wide.width, wide.height, wide.loading], ['320', '120', 'lazy'])
  assert.deepEqual(animation, { src: '/animated.webp' })
  assert.deepEqual(broken, { src: '/truncated.png' })
})

test('protects critical images, leaves small and ambiguous images alone, and isolates subsequent builds', async (t) => {
  const { run } = await fixture(t, {
    ...photos,
    'small.png': png(80, 90),
    'App.tsx': `import {hero,product,card} from './images'
      import small from './small.png'
      export default ()=> <><section><h1>Home</h1><img src={hero}/></section>
        <section><img src={product}/></section>
        <section><img src={card}/><img src={small}/></section></>`,
  })
  const a = await run({ images: { critical: ['card.png'] } })
  assert.doesNotMatch(a.html, /loading="lazy"/)
  const b = await run({ images: 'auto' })
  const imgs = tags(b.html, 'img')
  assert.deepEqual(
    imgs.map((x) => x.loading),
    [undefined, undefined, 'lazy', undefined],
  )
  assert.equal(imgs[3].width, undefined)
  assert.doesNotMatch((await run()).html, /loading="lazy"|referrerpolicy="vrs-/i)
})

test('inert template and noscript contents never leak server markers', async (t) => {
  const { run } = await fixture(t, {
    ...photos,
    'App.tsx': `import x from './hero.png'; import y from './card.png'
    export default ()=> <><h1>landing</h1><noscript><img src={x}/></noscript><template><img src={y}/></template></>`,
  })
  for (const hydrate of [true, false]) {
    const { html } = await run({ images: 'auto', hydrate })
    assert.doesNotMatch(html, /referrerpolicy="vrs-|loading="lazy"/i)
    assert.match(html, /<noscript><img src=/)
    assert.match(html, /<template><img src=/)
  }
})
