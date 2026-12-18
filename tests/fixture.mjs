import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import staticReact from 'vite-react-static/plugin'

export const template = `<!DOCTYPE html><html><head><title>Default</title>
<meta name="description" content="Original"></head><body>
<main class="page" id='app'>Loading…</main>
<script src="/main.tsx" type="module"></script></body></html>`

export const main = `
import { StrictMode } from 'react'
import { createRoot as mount } from 'react-dom/client'
import App from './App'
import './style.css'
mount(document.getElementById('app')!, { identifierPrefix: 'landing-' }).render(
  <StrictMode><App /></StrictMode>
)`

const app = `
import { useId, useState } from 'react'
export default function App() {
  const [count, setCount] = useState(0)
  const id = useId()
  return <>
    <title>Static &amp; fast</title>
    <meta name="description" content="New" />
    <h1>你好 $&</h1>
    <button id={id} onClick={() => setCount(n => n+1)}>{count}</button>
    <details><summary>FAQ</summary><p>Answer</p></details>
  </>
}`

export async function fixture(t, files = {}) {
  const root = await mkdtemp(join(process.cwd(), '.vite-react-static-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [name, source] of Object.entries({
    'package.json': '{"type":"module","private":true}',
    'index.html': template, 'main.tsx': main, 'App.tsx': app,
    'style.css': 'h1 { color: teal }', ...files,
  })) await writeFile(join(root, name), source)

  async function run(options = {}, extra = {}) {
    await build({
      configFile: false, root, logLevel: 'silent',
      plugins: [react(), options === null ? null : staticReact(options)],
      ...extra,
    })
    const dist = join(root, extra.build?.outDir ?? 'dist')
    const files = await readdir(dist, { recursive: true })
    const read = file => readFile(join(dist, file), 'utf8')
    return { dist, files, read, html: await read('index.html') }
  }
  return { root, run }
}
