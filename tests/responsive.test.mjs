import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { parse } from 'parse5'
import sharp from 'sharp'
import { fixture, template } from './fixture.mjs'
import { art, photos, png } from './images-fixture.mjs'

function find(html, tag) {
  function* visit(node) {
    if (node.tagName === tag) yield Object.fromEntries(node.attrs.map((a) => [a.name, a.value]))
    for (const child of node.childNodes || []) yield* visit(child)
  }
  return [...visit(parse(html))]
}
function variants(build) {
  return build.files.filter((f) => /\.(webp|avif)$/.test(f)).sort()
}
const source = 'import image from "./photo.png"; export default ()=><img alt="test" src={image}/>'
const responsive = { images: { responsive: true } }

test('responsive markup, resource hints and generated files agree across bases, codecs and modes', async (t) => {
  const { run } = await fixture(t, { ...photos, 'hero.png': await art() })
  const sizes = '(min-width: 800px) 50vw, 100vw'
  for (const [base, format, hydrate] of [
    ['./', 'webp', true],
    ['/store/', 'avif', false],
    ['https://cdn.example.com/s/', 'webp', false],
    ['/', 'avif', true],
  ]) {
    const build = await run(
      {
        hydrate,
        images: { responsive: { format, widths: [480, 480, 960, 256], sizes: { './hero.png': sizes } } },
      },
      { base, build: { assetsDir: 'media' } },
    )
    const [hero, second, third] = find(build.html, 'img')
    assert.equal(hero.sizes, sizes)
    assert.equal(hero.width, '840')
    assert.equal(hero.height, '525')
    assert.ok(hero.src.startsWith(base + 'media/hero-'))
    assert.equal(second.sizes, '100vw')
    assert.equal(second.loading, 'lazy')
    assert.equal(third.width, '150')
    assert.equal(third.loading, 'lazy')
    assert.ok(third.srcset)
    const hints = find(build.html, 'link').filter((node) => node.as === 'image')
    assert.equal(hints.length, 1)
    assert.equal(hints[0].href, undefined)
    assert.equal(hints[0].imagesrcset, hero.srcset)
    assert.equal(hints[0].imagesizes, hero.sizes)
    const choices = hero.srcset.split(', ')
    assert(choices.length >= 2)
    let previous = 0
    for (const choice of choices) {
      const [url, width] = choice.split(' ')
      assert(url.startsWith(base + 'media/vrs/'))
      assert(url.endsWith('.' + format))
      const file = join(build.dist, url.slice(base.length))
      const meta = await sharp(file).metadata()
      assert.equal(meta.width + 'w', width)
      assert.equal(meta.hasAlpha, true)
      assert(meta.width > previous && meta.width <= 840)
      previous = meta.width
    }
    assert.equal(previous, 840)
    const scripts = build.files.filter((name) => name.endsWith('.js'))
    if (hydrate) {
      const js = await build.read(scripts[0])
      assert(js.includes(hero.srcset) && js.includes(sizes))
      assert.doesNotMatch(js, /image-size|sharp|vite-react-static\/images/)
    } else {
      assert.deepEqual(scripts, [])
      assert.doesNotMatch(build.html, /<script|data-vrs|modulepreload/)
    }
  }
})

test('cache handles unchanged output, corrupt entries, source and quality changes, and opt out', async (t) => {
  const { run, root } = await fixture(t, { 'photo.png': await art(), 'App.tsx': source })
  const dir = join(root, 'node_modules/.vite/vite-react-static/images')
  const first = await run(responsive)
  const entries = await readdir(dir)
  // 768 is within 10% of the source width. Keep just 480 and 840.
  assert.equal(entries.length, 2)
  for (const name of entries) await writeFile(join(dir, name), 'corrupt')
  const second = await run(responsive)
  assert.equal(second.html, first.html)
  for (const name of entries) assert((await readFile(join(dir, name))).length > 64)
  assert.deepEqual(variants(await run({ ...responsive, hydrate: false })), variants(first))
  assert.equal((await readdir(dir)).length, entries.length)
  const low = await run({ images: { responsive: { quality: 40, cache: false } } })
  assert.notDeepEqual(variants(low), variants(first))
  assert.equal((await readdir(dir)).length, entries.length)
  const changed = await run({ images: { responsive: { quality: 40 } } })
  assert.equal(changed.html, low.html)
  assert.equal((await readdir(dir)).length, 2 * entries.length)
  await writeFile(join(root, 'photo.png'), await art(77))
  const fresh = await run(responsive)
  assert.notDeepEqual(variants(fresh), variants(first))
  assert.equal((await readdir(dir)).length, 3 * entries.length)
  assert.equal((await run({ images: 'auto' })).html, (await run({ images: { responsive: false } })).html)
})

test('preserve authored resource hints, literal srcsets, exclusions, inline styles and dynamic bindings', async (t) => {
  const { root, run } = await fixture(t, {
    'index.html': template.replace('</head>', '<link rel="preload" as="image" href="/hint.png"></head>'),
    'App.tsx': `import pic from './hero.png'
    export default function App(){
      const current=pic
      return <><img src="/hint.png"/><img src="/plain.png" srcSet="/plain.png 2x"/>
        <img src="/skip.png" /><picture><img src="/picture.png"/></picture><img src={current}/>
        <img src="/explicit.png" loading="eager"/><img src="/styled.png" style={{width:"100%"}}/></>
    }`,
    'hero.png': png(),
  })
  await mkdir(join(root, 'public'))
  for (const n of ['hint', 'plain', 'skip', 'picture', 'explicit', 'styled'])
    await writeFile(join(root, 'public', n + '.png'), png())
  const { html } = await run({
    images: { responsive: { sizes: '(width < 700px) 90vw, 540px' }, exclude: ['public/skip.png'] },
  })
  const images = find(html, 'img')
  assert.deepEqual(
    images.slice(0, 6).map((i) => i.srcset),
    [undefined, '/plain.png 2x', undefined, undefined, undefined, undefined],
  )
  assert.equal(images[6].sizes, '(width < 700px) 90vw, 540px')
  assert.equal(images[6].style, 'width:100%')
  assert(images[6].srcset.includes('.webp'))
  assert.equal(find(html, 'link').filter((l) => l.href === '/hint.png').length, 1)
  assert.doesNotMatch(html, /referrerpolicy="vrs-/i)
})

test('skip non-saving conversions, broken input and custom build URLs without dropping originals', async (t) => {
  const { root, run } = await fixture(t, {
    'App.tsx': 'export default ()=><><img src="/t.png"/><img src="/bad.png"/></>',
  })
  await mkdir(join(root, 'public'))
  await writeFile(
    join(root, 'public/t.png'),
    await sharp({ create: { width: 3, height: 2, channels: 3, background: '#112233' } })
      .png()
      .toBuffer(),
  )
  await writeFile(join(root, 'public/bad.png'), png().subarray(0, 44))
  const build = await run({
    images: { critical: ['public/t.png'], lazy: ['public/bad.png'], responsive: { format: 'avif' } },
  })
  assert.deepEqual(variants(build), [])
  assert.deepEqual(
    find(build.html, 'img').map((i) => i.src),
    ['/t.png', '/bad.png'],
  )
  assert.doesNotMatch(build.html, /srcset|referrerpolicy="vrs-/i)
  await writeFile(join(root, 'public/t.png'), png())
  const custom = await run(responsive, { experimental: { renderBuiltUrl: (f) => '/' + f } })
  assert.deepEqual(variants(custom), [])
})

test('reject invalid responsive options at configuration time', async (t) => {
  const { run } = await fixture(t)
  for (const bad of [
    null,
    [],
    22,
    { widths: [] },
    { widths: [3.5] },
    { widths: [0] },
    { quality: 0 },
    { quality: 101 },
    { format: 'jpg' },
    { sizes: ' ' },
    { sizes: { 'a.png': 44 } },
    { cache: 1 },
  ])
    await assert.rejects(run({ images: { responsive: bad } }), /responsive/)
})

test('do not compete with an authored responsive preload that has no href', async (t) => {
  const { root, run } = await fixture(t, {
    'App.tsx':
      'export default ()=><><link rel="preload" as="image" imageSrcSet="/banner.png 1200w, /small.png 300w" imageSizes="100vw"/><img src="/banner.png"/></>',
  })
  await mkdir(join(root, 'public'))
  await writeFile(join(root, 'public/banner.png'), png())
  const result = await run(responsive)
  assert.deepEqual(variants(result), [])
  assert.equal(find(result.html, 'img')[0].srcset, undefined)
  assert(find(result.html, 'link').some((h) => h.imagesrcset === '/banner.png 1200w, /small.png 300w'))
})

test('applies JPEG orientation before resizing, including original-width candidates', async (t) => {
  const jpeg = await sharp(await art())
    .jpeg({ quality: 99 })
    .withMetadata({ orientation: 6 })
    .toBuffer()
  const { run } = await fixture(t, { 'photo.jpg': jpeg, 'App.tsx': source.replace('photo.png', 'photo.jpg') })
  const build = await run({ images: { critical: ['photo.jpg'], responsive: { widths: [240] } } })
  const image = find(build.html, 'img')[0]
  assert.deepEqual([image.width, image.height], ['525', '840'])
  assert.match(image.srcset, /240w/)
  for (const name of variants(build)) {
    const meta = await sharp(join(build.dist, name)).metadata()
    assert(meta.width <= 525)
    assert.equal(meta.height, Math.round((meta.width * 840) / 525))
  }
})
