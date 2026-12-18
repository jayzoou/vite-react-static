import type { Plugin } from 'vite'
import type { Program } from '@oxc-project/types'
import type MagicString from 'magic-string'

const prefix = '\0vite-react-static:router:'
const sources = new Set(['react-router', 'react-router/dom', 'react-router-dom'])
export const clientInit = 'virtual:vite-react-static/router-init'
export const clientProxy = 'virtual:vite-react-static/lazy-router/'

// Imported before the app creates its router. Only router users pay for this
// module. The state block is inert even under a strict script-src policy.
export const initializeRouter = `
  export let initial
  export const pending = new WeakMap()
  const tag = document.querySelector('script[data-vrs-router]')
  if (tag) {
    const state = JSON.parse(tag.textContent)
    const { path, rootId, __staticRouterHydrationData: data } = state
    const root = document.getElementById(rootId)
    if (location.pathname + location.search + location.hash !== path) {
      root?.removeAttribute('data-vrs')
    } else if (data) {
      initial = state
      window.__staticRouterHydrationData = data
    }
    tag.remove()
  }
`

// Only pages whose *initial* branch contains lazy routes need this adapter.
// Keep all hooks, contexts and the actual router instance from the user's package.
export function redirectRouter(program: Program, output: MagicString) {
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportAllDeclaration') continue
    const src = node.source
    if (src && sources.has(src.value)) output.overwrite(src.start, src.end, JSON.stringify(clientProxy + src.value))
  }
}

export function lazyRouter(source: string) {
  if (!sources.has(source)) throw Error('Unknown router module')
  const browser = source === 'react-router/dom' ? '' : `
    import { createBrowserRouter as create, matchRoutes } from "${source}"
    export function createBrowserRouter(routes, options) {
      if (!initial?.lazy) return create(routes, options)
      const matches = matchRoutes(routes, location, options?.basename)
      const data = initial.__staticRouterHydrationData.loaderData
      const replacements = new Map()
      let booting = true
      for (const [index, match] of (matches || []).entries()) {
        const { route } = match
        const id = initial.lazy[index]
        if (!route.lazy || id == null || !Object.hasOwn(data, id)) continue
        // React Router resolves lazy routes even with hydrationData. Reuse only
        // the initial GET. Subsequent navigations and loader.hydrate stay native.
        const seed = loader => {
          if (typeof loader !== 'function' || loader.hydrate) return loader
          return function (...args) {
            if (booting && args[0].request.method === 'GET' && new URL(args[0].request.url).pathname === initial.path)
              return data[id]
            return loader.apply(this, args)
          }
        }
        const copy = { ...route }
        const lazy = route.lazy
        if (route.loader) copy.loader = seed(route.loader)
        else if (typeof lazy === 'function') copy.lazy = async () => {
          const mod = await route.lazy()
          return { ...mod, loader: seed(mod.loader) }
        }
        else if (lazy.loader) copy.lazy = { ...lazy, loader: async () => seed(await lazy.loader()) }
        replacements.set(route, copy)
      }
      const copy = list => list.map(route => {
        const next = replacements.get(route) || route
        return route.children ? { ...next, children: copy(route.children) } : next
      })
      const router = create(copy(routes), options)
      if (!router.state.initialized) {
        pending.set(router, new Promise(resolve => {
          const unsubscribe = router.subscribe(state => {
            if (!state.initialized) return
            booting = false
            unsubscribe()
            resolve()
          })
        }))
      } else booting = false
      return router
    }
  `
  return `
    export * from "${source}"
    import { RouterProvider as Provider } from "${source}"
    import { createElement, use } from "react"
    import { initial, pending } from "${clientInit}"
    ${browser}
    export function RouterProvider(props) {
      const ready = pending.get(props.router)
      if (ready) use(ready)
      return createElement(Provider, props)
    }
  `
}

export interface RouteState {
  path: string
  lazy?: (string | null)[]
  __staticRouterHydrationData?: { loaderData: unknown, actionData: unknown, errors: null }
}

interface StaticContext {
  statusCode: number
  loaderData: Record<string, unknown>
  actionData: unknown
  matches: { route: { id: string, loader?: unknown } }[]
  lazy: (string | null)[]
}

// JSON.stringify alone would silently turn dates into strings, omit properties,
// and replace non-finite numbers with null.
function assertJson(value: unknown, path: string, seen = new Set<object>()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return
  const invalid = () => new Error(`${path} cannot survive JSON serialization. Return plain JSON data from the loader.`)
  if (typeof value !== 'object' || seen.has(value)) throw invalid()
  const proto = Object.getPrototypeOf(value)
  if ((!Array.isArray(value) && proto !== Object.prototype && proto !== null)
    || Object.getOwnPropertySymbols(value).length || 'toJSON' in value) throw invalid()
  seen.add(value)
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw invalid()
    for (let i = 0; i < value.length; i++) assertJson(value[i], `${path}[${i}]`, seen)
  } else {
    for (const [key, item] of Object.entries(value)) assertJson(item, `${path}.${key}`, seen)
  }
  seen.delete(value)
}

export function routeState(path: string, hydrate: boolean, context?: StaticContext): RouteState {
  if (!context) return { path }
  const { statusCode, lazy, actionData } = context
  if (statusCode < 200 || statusCode >= 300)
    throw new Error(`Unexpected landing response ${statusCode} for ${path}`)
  if (!hydrate) return { path }
  const loaderData = { ...context.loaderData }
  // Router-generated placeholders for component-only lazy routes are absent
  // data. Never discard undefined values from actual application loaders.
  for (const { route } of context.matches) {
    if (!route.loader && loaderData[route.id] === undefined) delete loaderData[route.id]
  }
  assertJson(loaderData, 'loaderData')
  assertJson(actionData, 'actionData')
  return { path, lazy: lazy.some(id => id !== null) ? lazy : undefined,
    __staticRouterHydrationData: { loaderData, actionData, errors: null } }
}

// Keep the application's copy of React Router so hooks and providers share
// one context. Only browser-specific APIs change in the server build.
export function landingRouter(runtimeUrl: string): Plugin {
  return {
    name: 'vite-react-static:landing-router',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === 'virtual:vite-react-static/runtime') return { id: runtimeUrl, external: true }
      if (sources.has(source) && importer && !importer.startsWith('\0') && !importer.includes('/node_modules/'))
        return prefix + source
    },
    load(id) {
      if (!id.startsWith(prefix)) return
      const source = id.slice(prefix.length)
      const router = source === 'react-router/dom' ? 'react-router' : source
      return `
        export * from "${source}"
        import { runtime } from "virtual:vite-react-static/runtime"
        import { createElement } from "react"
        import { StaticRouter, StaticRouterProvider, createStaticHandler, createStaticRouter, matchRoutes } from "${router}"
        import { RouterProvider as OriginalProvider } from "${source}"

        function landingURL(basename) {
          const url = new URL("https://localhost/")
          url.pathname = basename
          return url
        }
        export function BrowserRouter({ basename = "/", children }) {
          const path = landingURL(basename).pathname
          runtime.onRoute(path)
          return createElement(StaticRouter, { basename, location: path }, children)
        }

        export function createBrowserRouter(routes, options = {}) {
          const { basename = "/", getContext, dataStrategy, future } = options
          for (const key of ["hydrationData", "patchRoutesOnNavigation", "window"]) {
            if (options[key] != null) throw new Error("Unsupported static router option: " + key)
          }
          const handler = createStaticHandler(routes, { basename, future })
          return { __vrsHandler: handler, basename, getContext, dataStrategy }
        }

        export async function RouterProvider(props) {
          const { __vrsHandler: handler, basename, getContext, dataStrategy } = props.router
          if (!handler) return createElement(OriginalProvider, props)
          const url = landingURL(basename)
          const lazy = (matchRoutes(handler.dataRoutes, url.pathname, basename) || [])
            .map(({route}) => route.lazy ? route.id : null)
          const request = new Request(url, { signal: runtime.signal })
          const context = await handler.query(request, { requestContext: await getContext?.(), dataStrategy })
          if (context instanceof Response) throw new Error("Unexpected landing response " + context.status + " for " + url.pathname)
          if (context.errors) throw Object.values(context.errors)[0]
          runtime.onRoute(url.pathname, { ...context, lazy })
          const router = createStaticRouter(handler.dataRoutes, context)
          return createElement(StaticRouterProvider, { router, context, hydrate: false })
        }
      `
    },
  }
}
