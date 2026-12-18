import { parse, parseFragment } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import MagicString from 'magic-string'
import type { RouteState } from './router'

type Element = DefaultTreeAdapterTypes.Element
type Parent = DefaultTreeAdapterTypes.ParentNode

export function* elements(node: Parent): Generator<Element> {
  for (const child of node.childNodes) {
    if ('tagName' in child) {
      yield child
      yield* elements(child)
    }
  }
}

export function attr(node: Element, name: string) {
  return node.attrs.find(a => a.name === name)?.value
}

const protectedType = 'application/x-vrs-inline-module'

export function prepareTemplate(html: string, hydrate: boolean) {
  const external = new Set<string>()
  const entries: string[] = []
  const modules: string[] = []
  const result = new MagicString(html)
  for (const node of elements(parse(html, { sourceCodeLocationInfo: true }))) {
    if (node.tagName !== 'script' || attr(node, 'type') !== 'module') continue
    const src = attr(node, 'src')
    if (src) {
      if (/^(?:[a-z]+:|\/\/)/i.test(src)) {
        external.add(src)
        continue
      }
      // Vite resolves this as a file path before normal URL decoding.
      const path = src.replace(/^[^?#]*/, value => value.replaceAll('%20', ' '))
      const loc = node.sourceCodeLocation?.attrs?.src
      if (path !== src && loc) result.overwrite(loc.startOffset, loc.endOffset, `src="${escapeAttribute(path)}"`)
      entries.push(path)
      continue
    }
    // Standalone modules must not be merged with the discarded React entry.
    // Modules with imports still need Vite's resolver, TS and env transforms.
    const loc = node.sourceCodeLocation?.attrs?.type
    if (loc && !hydrate) {
      const body = node.childNodes.map(n => 'value' in n ? n.value : '').join('')
      const type = /\b(?:import|export)\b/.test(body) ? protectedType + '-' + modules.push(body) : protectedType
      result.overwrite(loc.startOffset, loc.endOffset, `type="${type}"`)
    }
  }
  if (entries.length !== 1)
    throw new Error('Expected one local <script type="module" src="…"> in index.html.')
  return { src: entries[0], html: result.toString(), external, modules }
}

function headKey(node: Element) {
  if (attr(node, 'itemprop') !== undefined) return
  if (node.tagName === 'title') return 'title'
  if (node.tagName === 'meta') {
    const name = attr(node, 'name') ?? attr(node, 'property')
    if (name) return 'meta:' + name
  }
  if (node.tagName === 'link' && attr(node, 'rel') === 'canonical') return 'canonical'
}

function scriptHint(node: Element) {
  const rel = attr(node, 'rel')?.toLowerCase()
  return node.tagName === 'link' && (rel === 'modulepreload'
    || ((rel === 'preload' || rel === 'prefetch') && attr(node, 'as')?.toLowerCase() === 'script'))
}

function executable(node: Element) {
  return node.tagName === 'script' && !/^(?:application\/(?:ld\+)?json|text\/plain)$/i.test(attr(node, 'type')?.trim() ?? '')
}

function validateResource(node: Element) {
  for (const { name, value } of node.attrs) {
    if (/^(?:src|href|poster|srcset|imagesrcset|data|style|action|formaction)$/i.test(name)
      && /(?:^|[\s,("'=])file:/i.test(value))
      throw new Error(`Invalid file: URL in <${node.tagName} ${name}>. Import this asset statically through Vite.`)
  }
}

const nonBody = new Set(['script', 'style', 'meta', 'title', 'link', 'template', 'base'])

function declaresCharset(node: Element) {
  return node.tagName === 'meta' && (attr(node, 'charset') !== undefined
    || (attr(node, 'http-equiv')?.toLowerCase() === 'content-type'
      && /\bcharset\s*=/i.test(attr(node, 'content') ?? '')))
}

// Edit original slices so React comments, whitespace and text boundaries
// survive unchanged. Inspect React's output separately from user HTML.
function splitHead(markup: string, hydrate: boolean) {
  const fragment = parseFragment(markup, { sourceCodeLocationInfo: true })
  const output = new MagicString(markup)
  const head: string[] = []
  const keys = new Set<string>()
  for (const node of elements(fragment)) {
    const loc = node.sourceCodeLocation
    if (!loc) continue
    if (!hydrate) {
      if (node.attrs.some(a => /^(?:action|formaction)$/.test(a.name) && /^\s*javascript:/i.test(a.value)))
        throw new Error('A React form action requires hydration. Use a native URL action or enable hydration.')
      if (node.attrs.some(a => /^on[a-z]/i.test(a.name) || (/^(?:href|src)$/.test(a.name) && /^\s*javascript:/i.test(a.value))))
        throw new Error('Static React output contains an executable HTML attribute. Use native HTML or enable hydration.')
      if (executable(node) || scriptHint(node)) {
        output.remove(loc.startOffset, loc.endOffset)
        continue
      }
    }
    validateResource(node)
    if (node.parentNode !== fragment || attr(node, 'itemprop') !== undefined
      || !['title', 'link', 'meta'].includes(node.tagName)) continue
    // The document owns the encoding, including when React hoists a meta tag.
    if (declaresCharset(node)) {
      output.remove(loc.startOffset, loc.endOffset)
      continue
    }
    const key = headKey(node)
    if (key) keys.add(key)
    head.push(markup.slice(loc.startOffset, loc.endOffset))
    output.remove(loc.startOffset, loc.endOffset)
  }
  const visible = fragment.childNodes.some(node =>
    'tagName' in node ? !nonBody.has(node.tagName) : 'value' in node && node.value.trim())
  if (!visible) throw new Error('React rendered an empty landing page. Verify that your entry supports SSR.')
  return { content: output.toString(), head: head.join(''), keys }
}

function insertHead(output: MagicString, html: string, nodes: Element[], text: string) {
  const head = nodes.find(node => node.tagName === 'head')
  const loc = head?.sourceCodeLocation
  // The HTML syntax permits omission of either head tag.
  const offset = loc?.endTag?.startOffset ?? loc?.endOffset
    ?? nodes.find(node => node.tagName === 'body')?.sourceCodeLocation?.startOffset
    ?? nodes.find(node => node.parentNode?.nodeName === 'body')?.sourceCodeLocation?.startOffset
  if (offset === undefined) throw new Error('Cannot locate the document head.')
  // Static hosts may omit the HTTP charset. Keep the declaration ahead of
  // inline CSS and preloads so the browser can find it in the first 1024 bytes.
  const start = loc?.startTag?.endOffset
    ?? nodes.find(node => node.parentNode === head)?.sourceCodeLocation?.startOffset
    ?? offset
  let charset: string | undefined
  for (const node of nodes) {
    if (node.parentNode !== head || !declaresCharset(node)) continue
    const tag = node.sourceCodeLocation
    if (!tag) continue
    if (charset === undefined) {
      // Avoid rewriting a normal Vite template with an early charset.
      if (!html.slice(start, tag.startOffset).trim() && Buffer.byteLength(html.slice(0, tag.endOffset)) <= 1024) {
        charset = ''
        continue
      }
      charset = html.slice(tag.startOffset, tag.endOffset)
    }
    output.remove(tag.startOffset, tag.endOffset)
  }
  if (charset !== '') output.appendLeft(start, charset ?? '<meta charset="utf-8">')
  if (text) output.appendLeft(offset, text)
}

function cleanUrl(url: string) {
  const path = url.split(/[?#]/)[0]
  try { return decodeURI(path) } catch { return path }
}

function inBundle(url: string, files?: Set<string>) {
  if (!files?.size) return false
  const path = cleanUrl(url)
  if (files.has(path)) return true
  // HTML post transforms can change just the host or directory.
  return files.has(path.slice(path.lastIndexOf('/') + 1))
}

interface DocumentOptions {
  modules?: string[]
  hydrate: boolean
  route?: RouteState
  scripts?: Set<string>
  external?: Set<string>
  styles?: Map<string, string>
  css?: Set<string>
  nonce?: string
  relativePrefix?: string
}

export function escapeAttribute(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

export function renderDocument(html: string, markup: string, rootId: string, options: DocumentOptions) {
  const { hydrate, route, scripts, external, styles, css, nonce, relativePrefix } = options
  const nodes = [...elements(parse(html, { sourceCodeLocationInfo: true }))]
  const roots = nodes.filter(node => attr(node, 'id') === rootId)
  const root = roots[0]?.sourceCodeLocation
  if (roots.length !== 1 || !root?.startTag || !root.endTag)
    throw new Error(`Expected exactly one container with id="${rootId}" and a closing tag in index.html.`)

  const { content, head, keys } = splitHead(markup, hydrate)
  const output = new MagicString(html)
  const from = root.startTag.endOffset
  const to = root.endTag.startOffset
  if (from !== to) output.remove(from, to)
  output.appendLeft(from, content)
  if (hydrate) output.appendLeft(from - 1, ' data-vrs')
  if (hydrate && route) {
    const json = JSON.stringify({ rootId, ...route }).replaceAll('<', '\\u003c')
    output.appendLeft(root.endTag.endOffset, `<script type="application/json" data-vrs-router>${json}</script>`)
  }

  for (const node of nodes) {
    const loc = node.sourceCodeLocation
    if (!loc || (loc.startOffset >= from && loc.endOffset <= to)) continue
    const key = headKey(node)
    if (key && keys.has(key) && node.parentNode?.nodeName === 'head') {
      output.remove(loc.startOffset, loc.endOffset)
      continue
    }
    if (!hydrate && node.tagName === 'script' && attr(node, 'type') === protectedType && loc.attrs?.type)
      output.overwrite(loc.attrs.type.startOffset, loc.attrs.type.endOffset, 'type="module"')
    if (!hydrate && node.tagName === 'script' && attr(node, 'type')?.startsWith(protectedType + '-') && loc.attrs?.type) {
      const index = Number(attr(node, 'type')!.slice(protectedType.length + 1)) - 1
      const file = options.modules?.[index]
      if (!file || !loc.startTag || !loc.endTag) throw Error('Missing compiled inline module in index.html.')
      output.overwrite(loc.attrs.type.startOffset, loc.attrs.type.endOffset, `type="module" src="${escapeAttribute(file)}"`)
      output.remove(loc.startTag.endOffset, loc.endTag.startOffset)
      continue
    }

    const url = node.tagName === 'script' ? attr(node, 'src')
      : node.tagName === 'link' ? attr(node, 'href') : undefined
    if (!url) continue
    const file = cleanUrl(url)
    // A CDN plugin may replace the entire filename. The single local module
    // entry still belongs to Vite, regardless of its final src.
    const entry = node.tagName === 'script' && attr(node, 'type') === 'module' && !external?.has(url)
    if (!hydrate && (entry || ((node.tagName === 'script' || scriptHint(node)) && inBundle(url, scripts)))) {
      output.remove(loc.startOffset, loc.endOffset)
      continue
    }
    if (attr(node, 'rel') === 'stylesheet') {
      css?.delete(file)
      if (styles?.has(file) && node.attrs.every(a => ['href', 'rel', 'crossorigin'].includes(a.name))) {
        output.overwrite(loc.startOffset, loc.endOffset, `<style>${styles.get(file)}</style>`)
        styles.delete(file)
      }
    }
  }
  let lazy = ''
  for (const href of css ?? []) {
    if (styles?.has(href) && !nonce) {
      lazy += `<style>${styles.get(href)}</style>`
      styles.delete(href)
    } else {
      const csp = nonce ? ` nonce="${escapeAttribute(nonce)}"` : ''
      lazy += `<link rel="stylesheet" crossorigin href="${escapeAttribute(href)}"${csp}>`
    }
  }
  insertHead(output, html, nodes, lazy + head)
  const result = output.toString()
  if (relativePrefix) return rebaseDocument(result, relativePrefix)
  if (!hydrate) auditStatic(result, rootId, scripts)
  return result
}

function auditStatic(html: string, id: string, scripts?: Set<string>) {
  const doc = parse(html)
  for (const node of elements(doc)) {
    if (attr(node, 'id') === id) {
      for (const child of elements(node)) {
        if (executable(child) || scriptHint(child))
          throw new Error('Unexpected executable script in the static React output.')
      }
    }
    const url = node.tagName === 'script' ? attr(node, 'src') : scriptHint(node) ? attr(node, 'href') : undefined
    if (url && inBundle(url, scripts)) throw new Error(`Static page references a removed script: ${url}`)
  }
}

// Legacy nested HTML files share the assets emitted beside dist/index.html.
function rebaseDocument(html: string, prefix: string) {
  const output = new MagicString(html)
  for (const node of elements(parse(html, { sourceCodeLocationInfo: true }))) {
    for (const name of ['src', 'href', 'poster', 'srcset', 'imagesrcset']) {
      const loc = node.sourceCodeLocation?.attrs?.[name]
      if (!loc || !attr(node, name)?.startsWith('./')) continue
      const raw = html.slice(loc.startOffset, loc.endOffset)
      output.overwrite(loc.startOffset, loc.endOffset, raw.replace(/(["'=\s])\.\//g, '$1' + prefix))
    }
  }
  return output.toString()
}
