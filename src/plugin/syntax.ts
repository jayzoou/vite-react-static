import type { Node, Program } from '@oxc-project/types'
import MagicString from 'magic-string'

// Both Vite parsers return ESTree nodes. Only descend into actual nodes,
// skipping location data and literal values.
export function walk(node: Node, visit: (node: Node, parent?: Node) => boolean | void, parent?: Node) {
  if (visit(node, parent) === false) return
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      for (const element of child) if (element?.type) walk(element, visit, node)
    } else if (child?.type) walk(child, visit, node)
  }
}

// The browser supplies the origin at deployment. Keep a URL instance for
// callers that read pathname, mutate searchParams, or stringify it later.
export function assetUrl(src: string) {
  if (/^[a-z]+:/i.test(src)) return new URL(src)
  const url = new URL(src, 'https://localhost/')
  const prefix = src.startsWith('//') ? '//' + url.host : src.startsWith('./') ? '.' : ''
  const snapshot = () => prefix + url.pathname + url.search + url.hash
  Object.defineProperty(url, 'href', { get: snapshot })
  url.toString = url.toJSON = snapshot
  return url
}

// In an SSR bundle, import.meta.url points at a temporary file. Let Vite
// resolve static asset expressions through the same pipeline as imports.
export function transformAssetUrls(code: string, file: string, program: Program, include: (id: string) => boolean) {
  const result = new MagicString(code)
  const imports = new Map<string, string>()
  let needsRuntime = false
  let runtime = '__vrsAssets'
  while (code.includes(runtime)) runtime += '_'
  walk(program, (node, parent) => {
    if (node.type !== 'NewExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'URL') return
    const [arg, base] = node.arguments
    if (!arg || !base || code.slice(base.start, base.end).replace(/\s/g, '') !== 'import.meta.url') return
    if (code.slice(node.start, arg.start).includes('@vite-ignore')) return
    const src = arg.type === 'Literal' && typeof arg.value === 'string' ? arg.value
      : arg.type === 'TemplateLiteral' && !arg.expressions.length ? arg.quasis[0].value.cooked : null
    if (!src || /^(?:[a-z]+:|\/\/|#)/i.test(src) || !include(src.split(/[?#]/)[0])) return
    const href = parent?.type === 'MemberExpression' && parent.object === node && !parent.computed
      && parent.property.type === 'Identifier' && parent.property.name === 'href'
    const path = /^[./]/.test(src) ? src : './' + src
    let alias = imports.get(path)
    if (!alias) {
      alias = `__vrsAsset${imports.size}`
      while (code.includes(alias)) alias += '_'
      imports.set(path, alias)
      result.prepend(`import ${alias} from ${JSON.stringify(path)};\n`)
    }
    const target = href ? parent : node
    if (!href) needsRuntime = true
    result.overwrite(target.start, target.end, href ? alias : `${runtime}.assetUrl(${alias})`)
    return false
  })
  if (imports.size) {
    if (needsRuntime) result.prepend(`import {runtime as ${runtime}} from "virtual:vite-react-static/runtime";\n`)
    return { code: result.toString(), map: result.generateMap({ hires: true, source: file }) }
  }
}
