import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, template } from './fixture.mjs'
import { photos, png } from './images-fixture.mjs'

test('UTF-8 is declared before inline CSS even with an implicit head, without duplicate declarations', async (t) => {
  const legacy = '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">'
  for (const [source, declaration] of [
    [template, '<meta charset="utf-8">'],
    ['<!doctype html><div id="app"></div><script type="module" src="/main.tsx"></script>', '<meta charset="utf-8">'],
    [template.replace('<head>', '<head>' + legacy), legacy],
    [template.replace('</head>', '<meta charset="UTF-8"></head>'), '<meta charset="UTF-8">'],
  ]) {
    const { run } = await fixture(t, {
      'index.html': source,
      'style.css': `h1::before {content:"${'大'.repeat(550)}"}`,
      'App.tsx': 'export default () => <><meta charSet="utf-8"/><h1>你好</h1></>',
    })
    for (const hydrate of [true, false]) {
      const { html } = await run({ hydrate, inlineCssLimit: 8192 })
      assert.equal(html.match(/charset=/gi)?.length, 1)
      assert(Buffer.from(html).subarray(0, 1024).includes(declaration))
      assert(html.indexOf(declaration) < html.indexOf('<style>'))
      assert.match(html, /<h1>你好<\/h1>/)
    }
  }
})

test('a separate root accessed before render has an actionable entry diagnostic', async (t) => {
  const { run } = await fixture(t, {
    'main.tsx': `import {createRoot} from 'react-dom/client'
    const root=createRoot(document.getElementById("app"))
    register(root)
    root.render(<button/>)
    function register(value){if(typeof window!=='undefined')window.current=value}`,
  })
  for (const hydrate of [true, false])
    await assert.rejects(run({ hydrate }), /main\.tsx:\d+.*root.*before.*render/)
})

test('ambiguous image bindings are excluded without breaking static re-exports', async (t) => {
  const { run } = await fixture(t, {
    ...photos,
    'live.ts': `import initial from './hero.png'
      export let hero = initial
      export function replace(value){hero=value}`,
    'barrel.ts': `export {hero as current} from './live'
      export {product as stable} from './images'`,
    'App.tsx': `import {current,stable} from './barrel'
      import card from './card.png'
      function Item({item: {card = null}}){return <img src={card}/>}
      export default ()=> <><img src={current}/><Item item={{card}}/><img src={stable}/></>`,
  })
  for (const hydrate of [false, true]) {
    const { html } = await run({ hydrate, images: { responsive: true } })
    const [live, shadowed, stable] = html.match(/<img [^>]+>/g)
    for (const item of [live, shadowed]) assert.doesNotMatch(item, /srcset|width=|loading=/)
    assert.match(stable, /srcset=/)
    assert.doesNotMatch(html, /referrerpolicy="vrs-/i)
  }
})

test('intrinsic dimensions are independent of image encoding and loading', async (t) => {
  const { run } = await fixture(t, photos)
  const { html } = await run({ images: { dimensions: false, responsive: true } })
  const [first, second, third] = html.match(/<img [^>]+>/g)
  assert.match(first, /srcset=/)
  assert.doesNotMatch(first, /width=|height=/)
  assert.match(second, /loading="lazy"/)
  assert.match(third, /width="150" height="90"/)
  await assert.rejects(run({ images: { dimensions: 'yes' } }), /images.dimensions/)
})

test('one-sided external styles and media queries do not gain fixed intrinsic heights', async (t) => {
  for (const css of [
    'img{width:100%}',
    'img{max-width:100%}',
    'img{height:3rem}',
    'img{width:100%}@media(min-width:700px){img{height:auto}}',
  ]) {
    const { run } = await fixture(t, {
      'App.tsx': "import x from './hero.png';export default ()=> <img src={x}/>",
      'hero.png': png(),
      'style.css': css,
    })
    assert.doesNotMatch((await run({ images: 'auto' })).html, /<img [^>]*(?:width|height)=/)
    assert.match((await run({ images: { dimensions: true } })).html, /<img width="260" height="160"/)
  }
})

test('0 JS standalone JS is built for nested and relative bases, missing imports fail the build', async (t) => {
  const files = {
    'index.html': template.replace('</head>', '<script type="module">import "./extra.ts"</script></head>'),
  }
  const { run } = await fixture(t, { ...files, 'extra.ts': 'window.message = import.meta.env.BASE_URL' })
  for (const base of ['./', '/offer/']) {
    const { html, files } = await run({ hydrate: false }, { base })
    const scripts = files.filter((f) => f.endsWith('.js'))
    assert.equal(scripts.length, 1)
    assert(html.includes(base + scripts[0]))
    assert.doesNotMatch(html, /extra\.ts|data-vrs|modulepreload/)
  }
  const invalid = await fixture(t, files)
  await assert.rejects(invalid.run({ hydrate: false }), /extra\.ts/)
})
