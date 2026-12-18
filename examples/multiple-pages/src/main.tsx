import type { ComponentType } from 'react'
import { viteReactStatic } from 'vite-react-static'
import './index.css'
import './App.css'
import 'virtual:uno.css'
import Layout from './component/Layout'

const pages = import.meta.glob<{ default: ComponentType }>('./pages/**/*.tsx', { eager: true })
const children = Object.entries(pages).map(([file, { default: Component }]) => ({
  path: file.slice('./pages/'.length, -'.tsx'.length),
  element: <Component />,
}))

export const createRoot = viteReactStatic({
  routes: [{ path: '/', element: <Layout />, children }],
})
