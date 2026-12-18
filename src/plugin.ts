import { resolve } from 'node:path'
import MagicString from 'magic-string'
import { normalizePath } from 'vite'
import type { Plugin, ResolvedConfig } from 'vite'
import { transformEntry } from './plugin/entry'
import { prepareBundle } from './plugin/bundle'
import { clientInit, clientProxy, initializeRouter, lazyRouter, redirectRouter } from './plugin/router'
import { prepareTemplate, renderDocument } from './plugin/html'
import { renderLanding } from './plugin/render'
import { ImagePlan, type ImageOptions } from './plugin/images'

export type { ResponsiveOptions } from './plugin/responsive'
export type { ImageOptions } from './plugin/images'

export interface StaticReactOptions {
  /** Opt into build-time image dimensions and deferred loading. */
  images?: false | 'auto' | ImageOptions
  /** Keep React interactivity. Set to false to omit the application JS. */
  hydrate?: boolean
  /** Mount container ID, normally inferred from the entry. */
  rootId?: string
  /** Inline small, self-contained stylesheets up to this size in bytes. Default: disabled. */
  inlineCssLimit?: number
  /** Maximum time in milliseconds for the server import, loaders and render. */
  timeout?: number
}

/** Prerender a single Vite index.html without changing the React entry. */
export default function staticReact({ hydrate = true, rootId, inlineCssLimit = 0, timeout = 30000, images = false }: StaticReactOptions = {}): Plugin {
  if (!Number.isInteger(timeout) || timeout <= 0 || timeout > 2147483647)
    throw new Error('[vite-react-static] timeout must be a positive integer in milliseconds.')
  if (!Number.isFinite(inlineCssLimit) || inlineCssLimit < 0)
    throw new Error('[vite-react-static] inlineCssLimit must be a non-negative byte count.')
  let config: ResolvedConfig
  let entry: string
  let clientRoot: string | undefined
  let external: Set<string>
  const modules = new Map<string, string>()
  let plan: ImagePlan | undefined
  let rendered: Awaited<ReturnType<typeof renderLanding>> | undefined

  async function render() {
    try {
      return await renderLanding(config, entry, hydrate, clientRoot ?? rootId, timeout, plan)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      const hint = /(?:window|document|localStorage) is not defined/.test(message)
        ? ' Move browser-only code into useEffect or a client-only import.'
        : ''
      throw new Error(`Failed to prerender ${entry}: ${message}${hint}`, { cause })
    }
  }

  return {
    name: 'vite-react-static',
    enforce: 'post',
    apply: (_, env) => env.command === 'build' && !env.isSsrBuild,
    applyToEnvironment: env => env.name === 'client',
    config(user) {
      if (hydrate) return
      // Keep the asset graph and CSS minification, skip work on discarded JS.
      return {
        build: {
          modulePreload: false, minify: false, sourcemap: false,
          cssMinify: user.build?.cssMinify ?? user.build?.minify !== false,
        },
      }
    },
    configResolved(resolved) {
      config = resolved
      rendered = undefined
      plan = images === false ? undefined : new ImagePlan(config, images)
      clientRoot = undefined
      entry = ''
      modules.clear()
      const { lib, watch, ssr } = config.build
      if (lib || watch || ssr || config.isWorker || Array.isArray(config.build.rollupOptions.output))
        throw new Error('[vite-react-static] Expected a single client build without library or watch mode.')
    },
    transformIndexHtml: {
      order: 'pre',
      async handler(html, ctx) {
        if (resolve(ctx.filename) !== resolve(config.root, 'index.html'))
          throw new Error('[vite-react-static] Only a single index.html entry is supported.')
        const template = prepareTemplate(html, hydrate)
        entry = normalizePath(resolve(config.root, template.src.replace(/^\//, '')))
        external = template.external
        template.modules.forEach((code, i) => modules.set(normalizePath(ctx.filename) + '?vrs-inline=' + i + '.js', code))
        // Decide which client transforms are needed before any client imports.
        // Reuse the snapshot so components and loaders run only once.
        rendered = await render()
        if (plan) rendered.markup = await plan.prepare(rendered.markup, template.html)
        return template.html
      },
    },
    resolveId(id) {
      if (modules.has(id)) return id
      if (id === clientInit || id.startsWith(clientProxy)) return '\0' + id
    },
    load(id) {
      if (modules.has(id)) return { code: modules.get(id)!, moduleSideEffects: 'no-treeshake' }
      if (id === '\0' + clientInit) return { code: initializeRouter, moduleSideEffects: 'no-treeshake' }
      if (id.startsWith('\0' + clientProxy)) return lazyRouter(id.slice(clientProxy.length + 1))
    },
    transform(code, id) {
      if (!hydrate && normalizePath(id) === entry) {
        for (const id of modules.keys()) this.emitFile({ type: 'chunk', id, name: 'inline', preserveSignature: 'strict' })
      }
      if (!hydrate || id.startsWith('\0') || id.includes('/node_modules/')) return
      const edits = plan?.transform(code, id, () => this.parse(code), false)
      const mount = normalizePath(id) === entry ? transformEntry(code, id, this.parse(code), false, rootId, edits) : undefined
      if (mount) clientRoot = mount.id
      if (rendered?.route && (mount || (rendered.route.lazy && code.includes('react-router') && /\.[cm]?[jt]sx?$/.test(id)))) {
        const js = mount?.code ?? edits?.toString() ?? code
        const result = new MagicString(js)
        if (rendered.route.lazy && js.includes('react-router')) redirectRouter(this.parse(js), result)
        if (mount) result.prepend(`import ${JSON.stringify(clientInit)};\n`)
        if (result.hasChanged()) return { code: result.toString(), map: result.generateMap({ source: id, hires: true }) }
      }
      if (mount) return { code: mount.code, map: mount.map }
      if (edits) return { code: edits.toString(), map: edits.generateMap({ source: id, hires: true }) }
    },
    async generateBundle(_, bundle) {
      const html = bundle['index.html']
      if (!entry || html?.type !== 'asset' || (hydrate && !clientRoot))
        this.error('Expected index.html with a local React module entry.')
      if (Object.values(bundle).some(item => item.type === 'chunk' && item.isEntry
        && item.facadeModuleId && !modules.has(item.facadeModuleId)
        && normalizePath(item.facadeModuleId) !== normalizePath(resolve(config.root, 'index.html'))))
        this.error('Additional JS entries are unsupported. Use a single index.html entry.')
      if (!rendered) this.error('Missing prerendered HTML.')
      const page = rendered
      if (hydrate) plan?.verify()
      if (plan?.responsive) {
        for (const [fileName, source] of plan.responsive.files) {
          if (bundle[fileName]) this.error(`Responsive image output conflict: ${fileName}`)
          this.emitFile({ type: 'asset', fileName, source })
        }
      }
      if (clientRoot && page.rootId !== clientRoot) this.error('Inconsistent client and server mount IDs.')
      const assets = prepareBundle(bundle, config, page.used, hydrate, inlineCssLimit, [...modules.keys()])
      const template = typeof html.source === 'string' ? html.source : Buffer.from(html.source).toString()
      html.source = renderDocument(template, page.markup, page.rootId, { hydrate, route: page.route, external, ...assets })
      assets.finish(html.source)
      config.logger.info(`[vite-react-static] index.html · ${hydrate ? 'React hydration' : '0 JS'}`)
    },
  }
}
