import { pluginConfig } from './variants.mjs'
import { modes } from './serve.mjs'
import {
  readFileSync as read,
  writeFileSync as write,
  existsSync,
  mkdirSync as mkdir,
  cpSync as cp,
  readdirSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { parse } from 'parse5'
const sites = {
  nike: { montserrat: [400, 500, 600, 700], palanquin: [400, 600, 700] },
  bank: { poppins: [400, 500, 600, 700] },
  ui: {},
}
const variants = modes.includes('images') ? modes : ['vite', 'hydrate', 'zero', 'router', 'router-static']
const sizes = {}
if (existsSync('sites') || existsSync('out'))
  throw Error('Start with a fresh benchmarks/.work directory to avoid mixing runs.')
for (const [site, fonts] of Object.entries(sites)) {
  const ui = site === 'ui'
  const root = resolve('sites', site)
  const repo = resolve('upstream', site)
  mkdir(root, { recursive: true })
  const put = (f, data) => write(join(root, f), data)
  const get = (f) => read(join(root, f), 'utf8')
  for (const f of readdirSync(repo).filter(
    (f) => ['src', 'public', 'index.html'].includes(f) || /^(tailwind|postcss)\.config/.test(f),
  ))
    cp(join(repo, f), join(root, f), { recursive: true })
  put('package.json', read('../package.json'))
  const original = read(join(repo, ui ? 'vite.config.ts' : 'vite.config.js'), 'utf8')
  const config = ui ? 'vite.config.ts' : 'vite.config.js'
  const plugin = (mode) => pluginConfig(original, mode)
  const cmd = (bin, extra = {}) =>
    execFileSync(resolve('../node_modules/.bin', bin), ['build'], {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env, ...extra },
    })
  // Test the unmodified application before applying common lab controls.
  put(config, plugin('hydrate'))
  try {
    cmd('vite')
    console.log(site, 'upstream app prerendered without component edits')
  } catch (e) {
    console.log(
      site,
      'upstream probe',
      String(e.stderr).match(/.{0,80}localStorage.{0,170}/g) ?? String(e.stderr).slice(-540),
    )
    if (!ui || !String(e.stderr).includes('localStorage is not defined')) throw e
  }
  if (ui) {
    const nav = 'src/components/Navbar.tsx'
    put(nav, get(nav).replace(/>\s*(<span className="sr-only">Menu Icon<\/span>)\s*<\/Menu>/, '/>$1'))
    const theme = 'src/components/theme-provider.tsx'
    put(
      theme,
      get(theme).replace(
        '() => (localStorage',
        '() => typeof window === "undefined" ? defaultTheme : (localStorage',
      ),
    )
    put('index.html', get('index.html').replace('<html lang="en"', '<html class="dark" lang="en"'))
    // Replace external avatar services with immutable local art on all builds.
    const images = ['pilot', 'reflecting', 'cube-leg', 'growth', 'looking-ahead', 'icon']
    const originals = ['58', '35', '60', '36', '17']
      .map((i) => 'https://i.pravatar.cc/150?img=' + i)
      .concat('https://github.com/shadcn.png')
    for (const c of ['HeroCards', 'Testimonials', 'Team']) {
      const f = 'src/components/' + c + '.tsx'
      let str = get(f)
      for (const [idx, url] of originals.entries()) {
        const asset = images[idx] + '.png'
        cp(join(root, 'src/assets', asset), join(root, 'public', asset))
        str = str.replaceAll(url, '/' + asset)
      }
      put(f, str)
    }
  } else {
    const imports = Object.entries(fonts).flatMap(([name, weights]) =>
      weights.map((w) => `@import "@fontsource/${name}/latin-${w}.css";`),
    )
    put('src/index.css', imports.join('\n') + '\n' + get('src/index.css').replace(/^@import url\(.+$/gm, ''))
  }
  // Use the same App, providers, root element, document metadata, CSS and media.
  const doc = parse(get('index.html'))
  const head = doc.childNodes.find((n) => n.tagName === 'html').childNodes.find((n) => n.tagName === 'head')
  const icon = site === 'nike' ? 'favicon.ico' : ui ? 'icon.ico' : null
  const tags = head.childNodes
    .filter((n) => n.tagName === 'meta' || n.tagName === 'link')
    .map((n) => {
      const attrs = n.attrs
        .map(
          ({ name, value }) =>
            (name === 'charset' ? 'charSet' : name) +
            '=' +
            (name === 'href' && icon ? '{favicon}' : JSON.stringify(value)),
        )
        .join(' ')
      return '<' + n.tagName + ' ' + attrs + ' />'
    })
  const title = head.childNodes.find((n) => n.tagName === 'title').childNodes[0].value
  const css = ui ? 'className="dark"' : ''
  const manifest = get('src/main.' + (ui ? 'tsx' : 'jsx'))
  for (const v of variants) {
    const rr = v.startsWith('router')
    if (!rr) {
      put(config, v === 'vite' ? original : plugin(v))
    } else {
      mkdir(join(root, 'app'), { recursive: true })
      put(
        config,
        original
          .replace(
            "import react from '@vitejs/plugin-react'",
            "import { reactRouter } from '@react-router/dev/vite'",
          )
          .replace(
            'import react from "@vitejs/plugin-react"',
            'import { reactRouter } from "@react-router/dev/vite"',
          )
          .replace('[react()]', '[reactRouter()]'),
      )
      put('react-router.config.ts', 'export default {ssr:false,prerender:true}\n')
      put(
        'app/routes.ts',
        `import {index} from "@react-router/dev/routes";export default [index("home.tsx")]`,
      )
      put(
        'app/root.tsx',
        `import {Links,Meta,Outlet,Scripts} from 'react-router'
        ${icon ? 'import favicon from "../src/assets/' + icon + '"' : ''}
        export default function Root(){return <html lang="en" ${css}><head>${tags.join('')}<title>${title}</title><Meta/><Links/></head>
        <body><div id="root"><Outlet/></div>${v === 'router' ? '<Scripts/>' : ''}</body></html>}`,
      )
      put(
        'app/home.tsx',
        `import App from '../src/App'
        ${ui ? 'import {ThemeProvider} from "../src/components/theme-provider"' : ''}
        import '../src/index.css'
        export default function Home(){return ${ui ? '<ThemeProvider><App/></ThemeProvider>' : '<App/>'}}`,
      )
    }
    try {
      const log = cmd(rr ? 'react-router' : 'vite')
      if (process.env.VRS_RESPONSIVE === '1') write(site + '-' + v + '.log', log)
    } catch (e) {
      console.error(site, v, String(e.stdout).slice(-1600), String(e.stderr).slice(0, 2000))
      process.exit(1)
    }
    const out = resolve('out', site, v)
    cp(join(root, rr ? 'build/client' : 'dist'), out, { recursive: true })
    if (manifest !== get('src/main.' + (ui ? 'tsx' : 'jsx'))) throw Error('Changed entry!')
    const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    const stats = {
      total: 0,
      html: 0,
      htmlGzip: 0,
      js: 0,
      jsGzip: 0,
      css: 0,
      cssGzip: 0,
      cssHashes: [],
      files: files.length,
    }
    for (const f of files) {
      const bytes = read(join(f.parentPath, f.name))
      stats.total += bytes.length
      if (process.env.VRS_RESPONSIVE === '1') {
        if (/\.(png|jpe?g|webp|avif)$/i.test(f.name))
          stats.rasterBytes = (stats.rasterBytes || 0) + bytes.length
        if (f.parentPath.endsWith('/vrs')) stats.variants = (stats.variants || 0) + bytes.length
      }
      const kind =
        f.name === 'index.html'
          ? 'html'
          : f.name.endsWith('.js')
            ? 'js'
            : f.name.endsWith('.css')
              ? 'css'
              : null
      if (kind) {
        stats[kind] += bytes.length
        stats[kind + 'Gzip'] += gzipSync(bytes).length
      }
      if (kind === 'css') stats.cssHashes.push(createHash('sha256').update(bytes).digest('hex').slice(0, 12))
    }
    const html = read(join(out, 'index.html'), 'utf8')
    stats.hasHeading = html.includes('<h1')
    stats.scriptTags = (html.match(/<script\b/g) || []).length
    console.log(
      site,
      v,
      stats.total,
      stats.html,
      stats.jsGzip,
      stats.cssHashes,
      stats.hasHeading,
      stats.scriptTags,
    )
    sizes[site + '/' + v] = stats
    write('sizes.json', JSON.stringify(sizes, null, 2))
  }
}
