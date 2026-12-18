import type { CallExpression, Node, Program, VariableDeclaration } from '@oxc-project/types'
import MagicString from 'magic-string'
import { walk } from './syntax'

// Vite passes plain JavaScript to post transforms, including for TSX and JSX.
// Its ESTree parser supplies offsets in both Rollup and Rolldown.
function method(node: Node, name: string) {
  return node.type === 'MemberExpression' && !node.computed
    && node.property.type === 'Identifier' && node.property.name === name
    ? node.object
    : undefined
}

function stringArg(node: Node | undefined) {
  return node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined
}

function containerId(node: Node) {
  if (node.type !== 'CallExpression') return
  const id = method(node.callee, 'getElementById')
  const receiver = id ?? method(node.callee, 'querySelector')
  if (receiver?.type !== 'Identifier' || receiver.name !== 'document') return
  const value = stringArg(node.arguments[0])
  if (id) return value
  return value?.match(/^#([\w-]+)$/)?.[1]
}

function findMount(program: Program) {
  const named = new Set<string>()
  const namespaces = new Set<string>()
  const variables = new Map<string, VariableDeclaration>()
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration' && statement.source.value === 'react-dom/client') {
      for (const spec of statement.specifiers) {
        if (spec.type !== 'ImportSpecifier') namespaces.add(spec.local.name)
        else if (spec.imported.type === 'Identifier' && spec.imported.name === 'createRoot')
          named.add(spec.local.name)
      }
    }
    if (statement.type === 'VariableDeclaration' && statement.declarations.length === 1) {
      const { id } = statement.declarations[0]
      if (id.type === 'Identifier') variables.set(id.name, statement)
    }
  }

  function isCreateRoot(node?: Node | null): node is CallExpression {
    if (node?.type !== 'CallExpression') return false
    if (node.callee.type === 'Identifier') return named.has(node.callee.name)
    const receiver = method(node.callee, 'createRoot')
    return receiver?.type === 'Identifier' && namespaces.has(receiver.name)
  }

  const mounts = []
  for (const statement of program.body) {
    if (statement.type !== 'ExpressionStatement') continue
    const call = statement.expression
    if (call.type !== 'CallExpression') continue
    const target = method(call.callee, 'render')
    const root = target?.type === 'Identifier' ? variables.get(target.name) : undefined
    const create = root ? root.declarations[0].init : target
    if (isCreateRoot(create)) mounts.push({ statement, call, create, root })
  }

  if (mounts.length !== 1) {
    throw new Error('Expected one top-level createRoot(container).render(<App />) from react-dom/client.')
  }
  const { statement, call, create, root } = mounts[0]
  const [element] = call.arguments
  const [container, options] = create.arguments
  if (!container || container.type === 'SpreadElement' || !element || element.type === 'SpreadElement'
    || options?.type === 'SpreadElement' || call.arguments.length !== 1) {
    throw new Error('Unsupported React mount arguments.')
  }
  const lookup = container.type === 'Identifier' ? variables.get(container.name) : undefined
  const expression = lookup?.declarations[0].init ?? container
  return { statement, create, root, element, container, options, lookup, id: containerId(expression) }
}

function mountGuard(node: Node, name: string) {
  if (node.type !== 'IfStatement' || node.alternate) return false
  const { test, consequent } = node
  const check = test.type === 'UnaryExpression' && test.operator === '!' ? test.argument
    : test.type === 'BinaryExpression' && (test.operator === '==' || test.operator === '===')
      && test.right.type === 'Literal' && test.right.value === null ? test.left : undefined
  const body = consequent.type === 'BlockStatement' && consequent.body.length === 1
    ? consequent.body[0] : consequent
  return check?.type === 'Identifier' && check.name === name && body.type === 'ThrowStatement'
}

export function transformEntry(code: string, file: string, program: Program, ssr: boolean, rootId?: string, result = new MagicString(code)) {
  const mount = findMount(program)
  if (rootId && mount.id && rootId !== mount.id) {
    throw new Error(`Configured rootId "${rootId}" does not match the mount point "${mount.id}".`)
  }
  const id = mount.id ?? rootId
  if (!id) throw new Error('Cannot infer mount point. Provide the container ID with staticReact({ rootId }).')
  const { statement, create, root, element, container, options, lookup } = mount
  const source = (n: Node) => code.slice(n.start, n.end)
  const opts = options ? source(options) : 'undefined'

  // Hydration needs the tree before it can create a root. Reject early reads
  // instead of leaving a dangling SSR reference or a client TDZ error.
  if (root) {
    const name = source(root.declarations[0].id)
    for (const item of program.body) {
      if (item.start < root.end || item.end > statement.start) continue
      walk(item, (node, parent) => {
        if (node.type === 'FunctionDeclaration' || node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') return false
        if (node.type !== 'Identifier' || node.name !== name) return
        if (parent?.type === 'MemberExpression' && !parent.computed && parent.property === node) return
        if (parent?.type === 'Property' && !parent.computed && !parent.shorthand && parent.key === node) return
        const line = code.slice(0, node.start).split('\n').length
        throw Error(`${file}:${line}: Cannot access "${name}" before ${name}.render(). Move root-dependent code after render.`)
      })
    }
  }

  if (ssr) {
    // Elide the DOM lookup entirely on Node. Keep the application's provider tree.
    for (const statement of program.body) {
      if (statement.type === 'ImportDeclaration' && statement.source.value === 'react-dom/client'
        && statement.specifiers.length === 1 && statement.specifiers[0].type === 'ImportSpecifier'
        && statement.specifiers[0].local.name === source(create.callee))
        result.remove(statement.start, statement.end)
    }
    if (lookup && container.type === 'Identifier') {
      const name = container.name
      result.remove(lookup.start, lookup.end)
      for (const item of program.body) {
        if (item === lookup) continue
        if (item.start >= lookup.end && item.end <= create.start && mountGuard(item, name)) {
          result.remove(item.start, item.end)
          continue
        }
        walk(item, (node, parent) => {
          if (node.start === container.start && node.end === container.end) return false
          if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')
            && node.params.some(param => param.type === 'Identifier' && param.name === name)) return false
          if (node.type === 'BlockStatement' && node.body.some(statement =>
            statement.type === 'VariableDeclaration' && statement.declarations.some(d => d.id.type === 'Identifier' && d.id.name === name)))
            return false
          if (node.type !== 'Identifier' || node.name !== name) return
          if (parent?.type === 'MemberExpression' && !parent.computed && parent.property === node) return
          if (parent?.type === 'Property' && !parent.computed && !parent.shorthand && parent.key === node) return
          const line = code.slice(0, node.start).split('\n').length
          throw new Error(`${file}:${line}: "${name}" is used outside the React mount. Move DOM work into an effect.`)
        })
      }
    }
    if (root) result.remove(root.start, root.end)
    result.overwrite(statement.start, element.start, 'export const __vrsTree = (')
    result.overwrite(element.end, statement.end, ');')
    if (options) result.append(`\nexport const __vrsPrefix = (${opts})?.identifierPrefix;`)
  } else {
    // Use the original binding for the non-SSG fallback. No runtime package import.
    let alias = '__vrsHydrate'
    while (code.includes(alias)) alias += '_'
    result.prepend(`import { hydrateRoot as ${alias} } from "react-dom/client";\n`)
    const original = source(create.callee)
    // Keep a separate root binding available for disposal callbacks.
    if (root) result.remove(root.start, root.end)
    const binding = root ? `${root.kind} ${source(root.declarations[0].id)} = ` : ''
    result.overwrite(statement.start, element.start,
      `;${binding}((node, tree, opts) => {
        if (node.hasAttribute("data-vrs")) return ${alias}(node, tree, opts)
        const instance = ${original}(node, opts)
        instance.render(tree)
        return instance
      })(${source(container)}, (`)
    result.overwrite(element.end, statement.end, `), ${opts});`)
  }
  return {
    id,
    code: result.toString(),
    map: result.generateMap({ source: file, hires: true, includeContent: true }),
  }
}
