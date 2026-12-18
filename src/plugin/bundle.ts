import { posix } from 'node:path'
import { normalizePath } from 'vite'
import type { ResolvedConfig, Rollup } from 'vite'

function htmlUrl(config: ResolvedConfig, file: string) {
  const rendered = config.experimental.renderBuiltUrl?.(file, {
    hostId: 'index.html', hostType: 'html', type: 'asset', ssr: false,
  })
  if (typeof rendered === 'string') return rendered
  if (rendered?.runtime) throw new Error(`Cannot render a runtime URL in static HTML: ${file}`)
  return (rendered?.relative ? './' : config.base) + file
}

// Vite includes CSS of static imports in index.html. Only add dynamic chunks
// that actually executed on the server, with dependencies before importers.
export function prepareBundle(bundle: Rollup.OutputBundle, config: ResolvedConfig,
  used: Set<string>, hydrate: boolean, inlineCssLimit: number, moduleIds: string[]) {
  const chunks = Object.values(bundle).filter(file => file.type === 'chunk')
  const initial = new Set<string>()
  const lazy = new Set<string>()
  const referenced = new Set<string>()
  const visited = new Set<string>()
  function collect(name: string, target: Set<string>) {
    const chunk = bundle[name]
    if (chunk?.type !== 'chunk' || visited.has(name)) return
    visited.add(name)
    for (const dep of chunk.imports) collect(dep, target)
    for (const file of chunk.viteMetadata?.importedCss ?? []) target.add(file)
  }
  const retained = new Set<string>()
  const retainedCss = new Set<string>()
  function retain(file: string) {
    const chunk = bundle[file]
    if (chunk?.type !== 'chunk' || retained.has(file)) return
    retained.add(file)
    for (const dep of [...chunk.imports, ...chunk.dynamicImports]) retain(dep)
    for (const name of chunk.viteMetadata?.importedCss ?? []) retainedCss.add(name)
  }
  const modules = moduleIds.map(id => {
    const entry = chunks.find(c => c.facadeModuleId === id)
    if (!entry) throw Error('Unable to compile inline module in index.html.')
    retain(entry.fileName)
    return htmlUrl(config, entry.fileName)
  })
  for (const chunk of chunks) {
    if (chunk.isEntry) collect(chunk.fileName, retained.has(chunk.fileName) ? lazy : initial)
  }
  for (const chunk of chunks) {
    for (const name of chunk.viteMetadata?.importedCss ?? []) referenced.add(name)
    if (chunk.moduleIds.some(id => used.has(normalizePath(id)))) collect(chunk.fileName, lazy)
  }

  const scripts = new Set<string>()
  if (!hydrate) {
    function discard(name: string) {
      const url = htmlUrl(config, name).split(/[?#]/)[0]
      scripts.add(url)
      scripts.add(posix.basename(name))
      delete bundle[name]
      delete bundle[name + '.map']
    }
    for (const chunk of chunks) if (!retained.has(chunk.fileName)) discard(chunk.fileName)
    // Vite 6 and 7 omit workers from importedAssets. Follow references in
    // generated code too. Keep named JS downloads imported with ?url.
    const workers = new Map<string, string>()
    for (const [file, asset] of Object.entries(bundle)) {
      if (asset.type !== 'asset' || !/\.[cm]?js$/i.test(file) || asset.originalFileNames.length || asset.names.length) continue
      workers.set(file, Buffer.from(asset.source).toString())
    }
    function discardWorkers(code: string, imports?: Set<string>) {
      for (const [name, worker] of workers) {
        if (!imports?.has(name) && !code.includes(posix.basename(name))) continue
        workers.delete(name)
        discard(name)
        discardWorkers(worker)
      }
    }
    if (workers.size) for (const chunk of chunks) {
      if (!retained.has(chunk.fileName)) discardWorkers(chunk.code, chunk.viteMetadata?.importedAssets)
    }
  }

  const css = new Set<string>()
  const styles = new Map<string, string>()
  const inline = new Map<string, string>()
  const preserveFiles = config.build.manifest || config.build.ssrManifest
  for (const name of lazy) {
    if (!initial.has(name) && bundle[name]) css.add(htmlUrl(config, name))
  }
  for (const [name, file] of Object.entries(bundle)) {
    if (file.type !== 'asset' || !name.endsWith('.css')) continue
    if (retainedCss.has(name)) continue
    if (!hydrate && referenced.has(name) && !initial.has(name) && !lazy.has(name) && !preserveFiles) {
      delete bundle[name]
      continue
    }
    // Dynamic stylesheets must remain addressable by Vite's preload helper.
    if (!inlineCssLimit || config.html?.cspNonce || (hydrate && lazy.has(name))) continue
    const source = Buffer.from(file.source)
    if (source.length > inlineCssLimit) continue
    const text = source.toString()
    if (/<\/style|@import|url\s*\(|image-set\s*\(/i.test(text)) continue
    const url = htmlUrl(config, name)
    styles.set(url, text)
    inline.set(url, name)
  }

  function finish(html: string) {
    if (preserveFiles) return
    for (const [url, file] of inline) {
      if (!styles.has(url) && !html.includes(url)) delete bundle[file]
    }
  }
  return { scripts, styles, css, modules, nonce: config.html?.cspNonce, finish }
}
