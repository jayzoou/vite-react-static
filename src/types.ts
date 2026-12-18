import type { ComponentType } from 'react'
import type { RouteObject } from 'react-router-dom'

export interface ViteReactStaticClientOptions {
  rootContainerId?: string
}

export interface ViteReactStaticClientResource {
  routes: RouteObject[]
  basename?: string
}

export interface LegacyRoot {
  App: ComponentType
  rootContainerId: string
  routes?: RouteObject[]
}
