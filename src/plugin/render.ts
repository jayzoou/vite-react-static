import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { text } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'
import { prerenderToNodeStream } from 'react-dom/static'
import type { ReactNode } from 'react'
import { build, normalizePath } from 'vite'
import type { Plugin, ResolvedConfig } from 'vite'
import { landingRouter, routeState } from './router'
import type { RouteState } from './router'
import { transformEntry } from './entry'
import type { ImagePlan } from './images'
import { assetUrl, transformAssetUrls } from './syntax'

async function withDeadline<T>(ms: number, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout>
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Prerender timed out after ${ms}ms`)
      reject(error)
      controller.abort(error)
    }, ms)
  })
  try {
    return await Promise.race([run(controller.signal), expired])
  } finally {
    clearTimeout(timer!)
  }
}

export async function renderTree(tree: ReactNode, identifierPrefix?: string, signal?: AbortSignal): Promise<string> {
  if (!signal) return withDeadline(30000, s => renderTree(tree, identifierPrefix, s))
  const errors: unknown[] = []
  const { prelude } = await prerenderToNodeStream(tree, {
    identifierPrefix, signal, onError: error => { errors.push(error) },
  })
  const html = await text(prelude)
  signal.throwIfAborted()
  if (errors.length) throw errors[0]
  return html
}

interface Runtime {
  chunks: Set<string>
  assetUrl: typeof assetUrl
  signal?: AbortSignal
  onRoute?: (path: string, context?: Parameters<typeof routeState>[2]) => void
}

// Keep external imports resolvable from the application. Write only server
// chunks ourselves: writeBundle integrations must never publish the SSR tree.
export async function withServer<T>(
  config: ResolvedConfig,
  entry: string,
  server: Plugin | null,
  render: (moduleUrl: string, runtime: Runtime) => Promise<T>,
  emitImages = false,
) {
  const temp = await mkdtemp(join(config.root, '.vite-react-static-'))
  try {
    const runtimeFile = join(temp, '.runtime.mjs')
    const runtimeUrl = pathToFileURL(runtimeFile).href
    const inline = config.inlineConfig
    const built = await build({
      ...inline,
      configFile: config.configFile || false,
      root: config.root,
      base: config.base,
      mode: config.mode,
      plugins: [...(inline.plugins ?? []), ...(server ? [landingRouter(runtimeUrl), server] : [])],
      logLevel: 'warn',
      ...(config.base === './' && {
        define: { ...inline.define, 'import.meta.env.BASE_URL': JSON.stringify('./') },
        experimental: {
          ...inline.experimental,
          renderBuiltUrl: config.experimental.renderBuiltUrl ?? ((file: string) => './' + file),
        },
      }),
      ...(!server && { ssr: { ...inline.ssr, noExternal: ['vite-react-static'] } }),
      build: {
        ...inline.build,
        ssr: entry, outDir: temp, copyPublicDir: false, emptyOutDir: false,
        write: false, minify: false, sourcemap: false, manifest: false, ssrManifest: false,
        ...(emitImages && { ssrEmitAssets: true, emitAssets: true }),
      },
    })
    const output = Array.isArray(built) ? built[0] : built
    if (!('output' in output)) throw new Error('Expected a non-watch SSR build.')
    const chunks = output.output.filter(item => item.type === 'chunk')
    const entryChunk = chunks.find(chunk => chunk.isEntry)
    if (!entryChunk) throw new Error('Failed to build the React server entry.')
    await writeFile(runtimeFile, 'export const runtime = { chunks: new Set() }')
    const { runtime }: { runtime: Runtime } = await import(runtimeUrl)
    runtime.assetUrl = assetUrl
    // A unique runtime per build avoids process-wide state. Record evaluated
    // chunks, including imports reached by Suspense and route.lazy.
    await Promise.all(chunks.map(async chunk => {
      const path = resolve(temp, chunk.fileName)
      if (relative(temp, path).startsWith('..')) throw new Error('Invalid SSR chunk path.')
      await mkdir(dirname(path), { recursive: true })
      let alias = '__vrsRuntime'
      while (chunk.code.includes(alias)) alias += '_'
      const track = server && chunks.length > 1
        ? `import { runtime as ${alias} } from ${JSON.stringify(runtimeUrl)};\n${alias}.chunks.add(${JSON.stringify(chunk.fileName)});\n`
        : ''
      await writeFile(path, track + chunk.code)
    }))
    try {
      const result = await render(pathToFileURL(join(temp, entryChunk.fileName)).href, runtime)
      const used = new Set<string>()
      for (const chunk of chunks) {
        if (chunk.isEntry || runtime.chunks.has(chunk.fileName)) {
          for (const id of chunk.moduleIds) used.add(normalizePath(id))
        }
      }
      return { result, used }
    } finally {
      runtime.chunks.clear()
      runtime.onRoute = undefined
      runtime.signal = undefined
    }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function renderLanding(config: ResolvedConfig, entry: string, hydrate: boolean, rootId: string | undefined, timeout: number, images?: ImagePlan) {
  let mountedId: string | undefined
  const serverPlugin: Plugin = {
    name: 'vite-react-static:server',
    enforce: 'post',
    async generateBundle(_, bundle) {
      if (!images) return
      await images.collect(bundle)
      await images.bindings.resolve(async (source, file) => (await this.resolve(source, file))?.id)
    },
    transform(code, id) {
      const marked = images?.transform(code, id, () => this.parse(code), true)
      const mount = normalizePath(id) === entry
        ? transformEntry(code, id, this.parse(code), true, rootId, marked) : undefined
      if (mount) mountedId = mount.id
      const js = mount?.code ?? marked?.toString() ?? code
      if (js.includes('import.meta.url') && js.includes('URL') && !id.includes('/node_modules/')) {
        const result = transformAssetUrls(js, id, this.parse(js), config.assetsInclude)
        if (result) return result
      }
      if (mount) return { code: mount.code, map: mount.map }
      if (marked) return { code: js, map: null }
    },
  }
  const { result, used } = await withServer(config, entry, serverPlugin, (url, runtime) => withDeadline(timeout, async signal => {
    if (!mountedId) throw new Error('The SSR entry was not transformed.')
    let route: RouteState | undefined
    runtime.signal = signal
    runtime.onRoute = (path, context) => { route = routeState(path, hydrate, context) }
    const app = await import(url)
    signal.throwIfAborted()
    const markup = await renderTree(app.__vrsTree, app.__vrsPrefix, signal)
    return { markup, rootId: mountedId, route }
  }), !!images)
  return { ...result, used }
}
