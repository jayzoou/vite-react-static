import React from 'react'
import type { ComponentType } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider, createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router-dom'
import type { LegacyRoot, ViteReactStaticClientOptions, ViteReactStaticClientResource } from '../types'

// Compatibility for 0.x consumers of the CLI. The plugin has no client runtime.
export function viteReactStatic(
  resource: ComponentType | ViteReactStaticClientResource,
  { rootContainerId = 'root' }: ViteReactStaticClientOptions = {},
) {
  function createApp(path = '/'): LegacyRoot {
    if (!('routes' in resource)) return { App: resource, rootContainerId }
    const { routes, basename = '/' } = resource
    if (import.meta.env.SSR) {
      const handler = createStaticHandler(routes, { basename })
      async function App() {
        const url = new URL('https://localhost')
        url.pathname = basename.replace(/\/$/, '') + path
        const context = await handler.query(new Request(url))
        if (context instanceof Response) throw new Error(`Unexpected response ${context.status} for ${path}`)
        if (context.errors) throw Object.values(context.errors)[0]
        if (context.statusCode < 200 || context.statusCode >= 300)
          throw new Error(`Unexpected response ${context.statusCode} for ${path}`)
        const router = createStaticRouter(handler.dataRoutes, context)
        return <StaticRouterProvider router={router} context={context} />
      }
      return { App, routes, rootContainerId }
    }
    const router = createBrowserRouter(routes, { basename })
    return { App: () => <RouterProvider router={router} />, routes, rootContainerId }
  }

  if (!import.meta.env.SSR) {
    const container = document.getElementById(rootContainerId)
    if (!container) throw new Error(`Missing #${rootContainerId} in index.html`)
    const { App } = createApp()
    if (container.hasAttribute('data-vrs') || container.dataset.serverRendered === 'true')
      hydrateRoot(container, <App />)
    else
      createRoot(container).render(<React.StrictMode><App /></React.StrictMode>)
  }

  return createApp
}
