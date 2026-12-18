import type { Node, Program } from '@oxc-project/types'
import { normalizePath } from 'vite'
import { walk } from './syntax'

export const raster = /\.(png|jpe?g|webp)$/i
type Binding = { from: string, name: string }
type Resolve = (id: string, importer: string) => Promise<string | undefined>

// Reject ambiguous bindings even when the first rendered value is a local
// asset. A parameter, destructuring pattern or catch may shadow an import.
function localNames(program: Program) {
  const names = new Set<string>()
  function add(node?: Node | null) {
    if (!node) return
    switch (node.type) {
      case 'Identifier': names.add(node.name); break
      case 'AssignmentPattern': add(node.left); break
      case 'RestElement': add(node.argument); break
      case 'ArrayPattern': node.elements.forEach(add); break
      case 'ObjectPattern':
        for (const prop of node.properties) add(prop.type === 'RestElement' ? prop.argument : prop.value)
    }
  }
  walk(program, node => {
    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        node.params.forEach(add)
        if (node.type !== 'ArrowFunctionExpression') add(node.id)
        break
      case 'ClassExpression':
      case 'ClassDeclaration':
      case 'VariableDeclarator': add(node.id); break
      case 'CatchClause': add(node.param)
    }
  })
  return names
}

function imports(program: Program) {
  const bindings = new Map<string, Binding>()
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue
    for (const spec of node.specifiers) {
      const name = spec.type === 'ImportDefaultSpecifier' ? 'default'
        : spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier' ? spec.imported.name : undefined
      if (name) bindings.set(spec.local.name, { from: node.source.value, name })
    }
  }
  return bindings
}

// Record only direct ESM forwarding edges. Arbitrary JavaScript exports,
// including live "export let" bindings, cannot be treated as immutable URLs.
export class ImageBindings {
  private readonly exports = new Map<string, Map<string, Binding>>()
  private readonly candidates = new Map<string, { file: string, binding: Binding }>()
  readonly verified = new Set<string>()

  record(file: string, program: Program) {
    const names = imports(program)
    const links = new Map<string, Binding>()
    for (const node of program.body) {
      if (node.type !== 'ExportNamedDeclaration') continue
      for (const spec of node.specifiers) {
        if (spec.local.type !== 'Identifier' || spec.exported.type !== 'Identifier') continue
        const name = spec.local.name
        const binding = node.source ? { from: node.source.value, name } : names.get(name)
        if (binding) links.set(spec.exported.name, binding)
      }
    }
    if (links.size) this.exports.set(file, links)
  }

  sites(file: string, program: Program, server: boolean) {
    const names = imports(program)
    // Skipping a name throughout the module keeps the analysis conservative
    // across hoisting and different server/client dead-code elimination.
    const shadowed = localNames(program)
    return {
      shadowed,
      key: (name: string) => {
        const binding = names.get(name)
        if (!binding && !name.startsWith('/')) return
        const key = JSON.stringify([file, name, binding])
        if (!binding) this.verified.add(key)
        else if (server) this.candidates.set(key, { file, binding })
        return key
      },
    }
  }

  async resolve(resolveId: Resolve) {
    for (const [key, candidate] of this.candidates) {
      let { file, binding } = candidate
      const seen = new Set<string>()
      while (!seen.has(file)) {
        seen.add(file)
        if (binding.name === 'default' && raster.test(binding.from)) {
          this.verified.add(key)
          break
        }
        const resolved = await resolveId(binding.from, file)
        if (!resolved) break
        file = normalizePath(resolved)
        const next = this.exports.get(file)?.get(binding.name)
        if (!next) break
        binding = next
      }
    }
    this.candidates.clear()
    this.exports.clear()
  }
}
