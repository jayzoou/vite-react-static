import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { createElement } from 'react'
import { resolveConfig, build as viteBuild } from 'vite'
import type { InlineConfig } from 'vite'
import type { LegacyRoot } from '../types'
import { prepareTemplate, renderDocument } from '../plugin/html'
import { renderTree, withServer } from '../plugin/render'

export interface StaticOptions {
  base?: string
  mode?: string
  entry?: string
  script?: 'sync' | 'defer' | 'async'
}

function staticPaths(routes: LegacyRoot['routes']) {
  if (!routes) return ['/']
  const paths = new Set<string>()
  function visit(nodes: NonNullable<typeof routes>, parent: string) {
    for (const { path, index, children } of nodes) {
      if (path && /[:*?]/.test(path)) continue
      if (path?.split(/[\\/]/).includes('..')) throw new Error(`Invalid route path: ${path}`)
      const url = posix.resolve(parent, path ?? '')
      if (path !== undefined || index) paths.add(url)
      if (children) visit(children, url)
    }
  }
  visit(routes, '/')
  return [...paths]
}

/** Compatibility build for applications exporting the 0.x createRoot factory. */
export async function build(options: StaticOptions = {}, viteConfig: InlineConfig = {}) {
  const initial = { ...viteConfig, mode: options.mode ?? viteConfig.mode ?? 'production' }
  const config = await resolveConfig(initial, 'build', initial.mode, 'production')
  const defaults = (config as { staticOptions?: StaticOptions }).staticOptions
  const { entry, script, base } = { ...defaults, ...options }
  const root = config.root
  const out = resolve(root, config.build.outDir)
  const src = entry ?? prepareTemplate(await readFile(join(root, 'index.html'), 'utf8'), true).src
  await viteBuild({ ...initial, base: base ?? config.base })
  const html = await readFile(join(out, 'index.html'), 'utf8')
  const template = script === 'defer' || script === 'async'
    ? html.replaceAll('<script type="module"', `<script type="module" ${script}`)
    : html

  await withServer({ ...config, base: base ?? config.base }, resolve(root, src.replace(/^\//, '')), null, async url => {
    const { createRoot } = await import(url) as { createRoot: (path?: string) => LegacyRoot }
    if (typeof createRoot !== 'function') throw new Error('Expected an exported createRoot factory in the legacy entry.')
    const paths = staticPaths(createRoot().routes)
    if (!paths.length) throw new Error('No static routes to generate.')
    for (const path of paths) {
      const file = join(out, path, 'index.html')
      if (relative(out, file).startsWith('..')) throw new Error(`Invalid output path: ${path}`)
      const { App, rootContainerId } = createRoot(path)
      const markup = await renderTree(createElement(App))
      const relativePrefix = (base ?? config.base) === './' || base === ''
        ? '../'.repeat(path.split('/').filter(Boolean).length) : undefined
      const result = renderDocument(template, markup, rootContainerId, { hydrate: true, relativePrefix })
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, result)
    }
  })
}
