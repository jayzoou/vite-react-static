import { randomUUID } from 'node:crypto'
import { open, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import MagicString from 'magic-string'
import { parse, parseFragment } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { normalizePath } from 'vite'
import type { ResolvedConfig, Rollup } from 'vite'
import type { Program } from '@oxc-project/types'
import { attr, elements, escapeAttribute } from './html'
import { ResponsiveImages, type ResponsiveOptions, type Sources } from './responsive'
import { walk } from './syntax'
import { ImageBindings, raster } from './image-bindings'

export interface ImageOptions {
  /** Add intrinsic width/height. By default skip potentially styled layouts. */
  dimensions?: boolean
  /** Generate smaller local images and matching srcset/preload candidates. */
  responsive?: boolean | ResponsiveOptions
  /** Use document order or only explicitly listed lazy images. */
  mode?: 'auto' | 'manual'
  /** Project-relative asset paths to keep eager. */
  critical?: string[]
  /** Project-relative asset paths to defer. */
  lazy?: string[]
  /** Leave these assets untouched. */
  exclude?: string[]
}

type Element = DefaultTreeAdapterTypes.Element
type Rule = 'critical' | 'lazy' | 'exclude'
type Edit = { sources?: Sources, lazy: boolean, width?: number, height?: number }
const threshold = 96 * 1024
const headerLimit = 512 * 1024

async function dimensions(bytes: Uint8Array) {
  const { imageSize } = await import('image-size')
  try {
    const { type, width, height, orientation } = imageSize(bytes)
    if (!type || !['png', 'jpg', 'webp'].includes(type) || !width || !height) return
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (type === 'png' && data.includes('acTL', 8)) return
    // Animated WebP and WebP with EXIF may not have a single reliable size.
    if (type === 'webp' && data.toString('ascii', 12, 16) === 'VP8X' && (data[20] & 10)) return
    return orientation && orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height }
  } catch {
    // Unknown and truncated assets should behave just as they do in Vite.
  }
}

function imageSites(program: Program, shadowed: Set<string>, visit: (offset: number, source: string) => void) {
  const factories = new Set<string>()
  const react = new Set<string>()
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue
    const source = node.source.value
    for (const spec of node.specifiers) {
      const local = spec.local.name
      if (shadowed.has(local)) continue
      const imported = spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier' && spec.imported.name
      if (source === 'react' && !imported) react.add(local)
      else if ((source === 'react' && imported === 'createElement')
        || (source === 'react/jsx-runtime' && (imported === 'jsx' || imported === 'jsxs'))) factories.add(local)
    }
  }
  walk(program, node => {
    if (node.type !== 'CallExpression') return
    const [tag, props] = node.arguments
    if (tag?.type !== 'Literal' || tag.value !== 'img' || props?.type !== 'ObjectExpression') return
    const callee = node.callee
    if (!(callee.type === 'Identifier' && factories.has(callee.name))
      && !(callee.type === 'MemberExpression' && !callee.computed && callee.object.type === 'Identifier'
        && react.has(callee.object.name) && callee.property.type === 'Identifier' && callee.property.name === 'createElement')) return
    let source: string | undefined
    const sizes = new Set<string>()
    for (const prop of props.properties) {
      if (prop.type !== 'Property' || prop.computed || prop.kind !== 'init') return
      const name = prop.key.type === 'Identifier' ? prop.key.name : prop.key.type === 'Literal' ? prop.key.value : null
      if (typeof name !== 'string' || /^(loading|fetchpriority|referrerpolicy|srcset|sizes|crossorigin|usemap)$/i.test(name)) return
      if (name === 'width' || name === 'height') {
        // An undefined or computed prop may not appear in the HTML at all.
        if (prop.value.type !== 'Literal' || !Number(prop.value.value)) return
        sizes.add(name)
      }
      if (name !== 'src') continue
      if (source) return
      const value = prop.value
      if (value.type === 'Identifier' && !shadowed.has(value.name)) source = value.name
      else if (value.type === 'Literal' && typeof value.value === 'string' && value.value.startsWith('/')) source = value.value
      else return
    }
    if (source && sizes.size !== 1) visit(props.start + 1, source)
  })
}

function ancestors(node: Element) {
  const result: Element[] = []
  for (let parent = node.parentNode; parent && 'tagName' in parent; parent = parent.parentNode) result.push(parent)
  return result
}

function preload(node: Element) {
  return node.tagName === 'link' && attr(node, 'rel')?.toLowerCase() === 'preload' && attr(node, 'as')?.toLowerCase() === 'image'
}

// Keep all state local to one HTML build. The SSR asset table gives us the actual
// emitted bytes and original paths, including aliases and re-exported imports.
export class ImagePlan {
  readonly bindings = new ImageBindings()
  private readonly dimensions?: boolean
  private styled = false
  private readonly axes = new Map<string, Set<string>>()
  readonly responsive?: ResponsiveImages
  private readonly rules = new Map<string, Rule>()
  private readonly assets = new Map<string, { path: string, bytes: Uint8Array, size: number, load: () => Promise<Uint8Array> }>()
  private readonly prefix = 'vrs-' + randomUUID() + '-'
  private readonly markers = new Map<string, string>()
  private readonly edits = new Map<string, Edit>()
  private readonly pending = new Set<string>()
  private readonly auto: boolean
  private readonly config: ResolvedConfig

  constructor(config: ResolvedConfig, options: 'auto' | ImageOptions) {
    this.config = config
    const settings = options === 'auto' ? {} : options
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)
      || (settings.mode !== undefined && !['manual', 'auto'].includes(settings.mode)))
      throw Error('[vite-react-static] Expected images: false, "auto" or an image options object.')
    if (settings.responsive !== undefined && settings.responsive !== false)
      this.responsive = new ResponsiveImages(config, settings.responsive)
    this.auto = settings.mode !== 'manual'
    if (settings.dimensions !== undefined && typeof settings.dimensions !== 'boolean')
      throw Error('[vite-react-static] images.dimensions must be a boolean.')
    this.dimensions = settings.dimensions
    for (const rule of ['critical', 'lazy', 'exclude'] as const) {
      const paths = settings[rule] ?? []
      if (!Array.isArray(paths)) throw Error(`[vite-react-static] images.${rule} must be a list of paths.`)
      for (const path of paths) {
        if (typeof path !== 'string' || !path || isAbsolute(path)) throw Error('[vite-react-static] Expected project-relative image paths.')
        const key = normalizePath(relative(config.root, resolve(config.root, path)))
        if (this.rules.has(key) && this.rules.get(key) !== rule) throw Error(`[vite-react-static] Conflicting image rules for ${key}.`)
        this.rules.set(key, rule)
      }
    }
  }

  private async collectStyles(css: string) {
    if (!/(?:width|height|inline-size|block-size|aspect-ratio)\s*:/i.test(css)) return
    this.styled = true
    // A rule inside a media query can't guarantee both axes at every viewport.
    // Only accept unconditional img and single-class selectors from emitted CSS.
    const { parse } = await import('postcss')
    let sheet
    try { sheet = parse(css) } catch { return }
    for (const rule of sheet.nodes) {
      if (rule.type !== 'rule') continue
      for (const selector of rule.selectors) {
        if (selector !== 'img' && !/^\.(?:[\w-]|\\[^a-fA-F0-9\s])+$/.test(selector)) continue
        const name = selector.replace(/\\(.)/g, '$1')
        for (const decl of rule.nodes) {
          if (decl.type !== 'decl' || !/^(?:width|height)$/.test(decl.prop)
            || !/^(?:auto|0|[\d.]+(?:%|px|em|rem|vw|vh))$/i.test(decl.value)) continue
          if (!this.axes.has(name)) this.axes.set(name, new Set())
          this.axes.get(name)!.add(decl.prop)
        }
      }
    }
  }

  private addDimensions(node: Element) {
    if (this.dimensions !== undefined) return this.dimensions
    const classes = attr(node, 'class')
    if (attr(node, 'style') !== undefined) return false
    if (!this.styled && !classes) return true
    const selectors = ['img', ...(classes ?? '').split(/\s+/).map(name => '.' + name)]
    // Authored CSS on both axes overrides both HTML presentational hints.
    return ['width', 'height'].every(axis => selectors.some(name => this.axes.get(name)?.has(axis)))
  }

  async collect(files: Rollup.OutputBundle) {
    for (const file of Object.values(files)) {
      if (this.dimensions === undefined && file.type === 'asset' && file.fileName.endsWith('.css'))
        await this.collectStyles(Buffer.from(file.source).toString())
      if (file.type !== 'asset' || !raster.test(file.fileName) || typeof file.source === 'string') continue
      if (file.originalFileNames?.length !== 1) continue
      const path = normalizePath(relative(this.config.root, resolve(this.config.root, file.originalFileNames[0])))
      const data = file.source
      this.assets.set(this.config.base + file.fileName, {
        path, bytes: data.subarray(0, headerLimit), size: data.byteLength, load: async () => data,
      })
    }
  }

  private async asset(src: string) {
    const known = this.assets.get(src)
    if (known) return known
    const dir = this.config.publicDir
    if (!dir || !src.startsWith('/') || src.startsWith('//') || !raster.test(src) || /[?#\\]/.test(src)) return
    try {
      const file = await realpath(resolve(dir, '.' + decodeURIComponent(src)))
      const local = relative(dir, file)
      if (local.startsWith('..') || isAbsolute(local)) return
      const info = await stat(file)
      if (!info.isFile()) return
      const handle = await open(file)
      try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(info.size, headerLimit)))
        return { path: normalizePath(relative(this.config.root, file)), bytes: buffer.subarray(0, bytesRead), size: info.size, load: () => readFile(file) }
      } finally { await handle.close() }
    } catch { return }
  }

  transform(code: string, file: string, parseCode: () => Program, server: boolean) {
    if ((!server && !this.pending.size) || file.startsWith('\0') || file.includes('/node_modules/')
      || !/\.[cm]?[jt]sx?$/.test(file)) return
    file = normalizePath(file)
    const barrel = server && /\bexport\s*\{/.test(code)
    const images = /["']img["']/.test(code)
    if (!barrel && !images) return
    const program = parseCode()
    if (barrel) this.bindings.record(file, program)
    if (!images) return
    const bindings = this.bindings.sites(file, program, server)
    const output = new MagicString(code)
    // A binding can appear in several conditional branches. Never identify a
    // usage by its ordinal, as SSR and client builds can fold different branches.
    const offsets = new Map<string, number | null>()
    imageSites(program, bindings.shadowed, (offset, source) => offsets.set(source, offsets.has(source) ? null : offset))
    for (const [source, offset] of offsets) {
      if (offset === null) continue
      const key = bindings.key(source)
      if (!key) continue
      if (server) {
        // React copies referrerPolicy onto its automatic preload. A unique,
        // temporary value distinguishes that hint from an authored link, even
        // when the two have the same href. Neither marker reaches the browser.
        const marker = this.prefix + this.markers.size
        this.markers.set(marker, key)
        output.appendLeft(offset, `referrerPolicy:"${marker}",`)
      } else {
        const edit = this.edits.get(key)
        if (!edit) continue
        const size = edit.width ? `width:${edit.width},height:${edit.height},` : ''
        const responsive = edit.sources
          ? `srcSet:${JSON.stringify(edit.sources.srcSet)},sizes:${JSON.stringify(edit.sources.sizes)},` : ''
        output.appendLeft(offset, size + (edit.lazy ? 'loading:"lazy",' : '') + responsive)
        this.pending.delete(key)
      }
    }
    if (output.hasChanged()) return output
  }

  async prepare(markup: string, template: string) {
    if (!this.markers.size) return markup
    const fragment = parseFragment(markup, { sourceCodeLocationInfo: true })
    const nodes = [...elements(fragment)]
    const output = new MagicString(markup)
    const hints = new Map<string, Element>()
    const authored = new Set<string>()
    const plainPreloads = new Set<string>()
    const marked = new Map<Element, string>()
    const uses = new Map<string, number>()
    const count = (key: string) => uses.set(key, (uses.get(key) ?? 0) + 1)
    for (const node of [...elements(parse(template)), ...nodes]) {
      if (node.tagName === 'style' || (node.tagName === 'link' && attr(node, 'rel') === 'stylesheet')) this.styled = true
      const marker = attr(node, 'referrerpolicy')
      const key = marker && this.markers.get(marker)
      if (node.tagName === 'img') count(attr(node, 'src') ?? '')
      // A handwritten responsive link may have no href. Honor its candidates
      // and other srcsets which already refer to the same URL.
      const candidates = attr(node, preload(node) ? 'imagesrcset' : 'srcset')
      if (candidates) {
        for (const part of candidates.split(',')) authored.add(part.trim().split(/\s/)[0])
      }
      if (key && marker) {
        const loc = node.sourceCodeLocation?.attrs?.referrerpolicy
        if (!loc) throw Error('Missing server image marker location.')
        output.remove(loc.startOffset - 1, loc.endOffset)
        if (preload(node)) hints.set(marker, node)
        if (node.tagName === 'img') {
          marked.set(node, key)
          count(key)
        }
      } else if (preload(node)) {
        const href = attr(node, 'href') ?? ''
        authored.add(href)
        if (node.attrs.every(a => ['rel', 'as', 'href', 'fetchpriority'].includes(a.name))) plainPreloads.add(href)
      }
    }
    for (const hint of hints.values()) {
      if (!plainPreloads.has(attr(hint, 'href') ?? '')) continue
      if (hint.attrs.some(a => !['rel', 'as', 'href', 'referrerpolicy'].includes(a.name))) continue
      const loc = hint.sourceCodeLocation!
      output.remove(loc.startOffset, loc.endOffset)
    }
    const sections = new Map<Element, number>()
    for (const node of nodes) {
      if (node.tagName === 'section' && !ancestors(node).some(a => sections.has(a))) sections.set(node, sections.size)
    }
    const heading = nodes.find(n => n.tagName === 'h1')
    const hero = heading && ancestors(heading).find(a => sections.has(a))
    let seenLarge = false
    for (const [node, key] of marked) {
      if (!this.bindings.verified.has(key)) continue
      const src = attr(node, 'src')
      if (!src || uses.get(src) !== 1 || uses.get(key) !== 1 || authored.has(src)) continue
      const parents = ancestors(node)
      if (parents.some(a => /^(picture|noscript|header|nav|template|svg)$/.test(a.tagName)
        || /carousel|swiper|slider/i.test([attr(a, 'class'), attr(a, 'aria-roledescription')].join(' ')))) continue
      const asset = await this.asset(src)
      if (!asset || authored.has('/' + asset.path) || authored.has('./' + asset.path)) continue
      const rule = this.rules.get(asset.path)
      if (rule === 'exclude' || (!rule && !this.auto)) continue
      const large = asset.size >= threshold
      if (!large && !rule) continue
      const size = await dimensions(asset.bytes)
      if (!size) continue
      const section = parents.find(a => sections.has(a))
      const distant = hero && section && sections.get(section)! >= sections.get(hero)! + 2
      const lazy = rule === 'lazy' || (!rule && large && seenLarge && !!distant)
      if (large) seenLarge = true
      const width = attr(node, 'width'), height = attr(node, 'height')
      if ((width === undefined) !== (height === undefined)) continue
      // An intrinsic height attribute turns width-only CSS into a fixed-height
      // box. Keep scheduling and encoding independent from layout hints.
      const addSize = width === undefined && this.addDimensions(node)
      const sources = await this.responsive?.create(asset, src, size.width, size.height)
      if (!lazy && !addSize && !sources) continue
      const hint = hints.get(attr(node, 'referrerpolicy')!)
      if (lazy && hint) {
        const loc = hint.sourceCodeLocation!
        output.remove(loc.startOffset, loc.endOffset)
      }
      if (sources && !lazy && hint) {
        // Keep React's preload responsive. Omitting href prevents an additional
        // original download on browsers that ignore responsive preload hints.
        const href = hint.sourceCodeLocation!.attrs!.href
        output.overwrite(href.startOffset, href.endOffset,
          `imagesrcset="${escapeAttribute(sources.srcSet)}" imagesizes="${escapeAttribute(sources.sizes)}"`)
      }
      const edit = { lazy, sources, ...(addSize ? size : {}) }
      this.edits.set(key, edit)
      this.pending.add(key)
      const attrs = (addSize ? ` width="${size.width}" height="${size.height}"` : '') + (lazy ? ' loading="lazy"' : '')
      const responsive = sources
        ? ` srcset="${escapeAttribute(sources.srcSet)}" sizes="${escapeAttribute(sources.sizes)}"` : ''
      output.appendLeft(node.sourceCodeLocation!.startOffset + 4, attrs + responsive)
      this.config.logger.info(`[vite-react-static] ${lazy ? 'lazy' : 'keep'} ${asset.path} (${size.width}×${size.height})`)
    }
    // parse5 does not expose the contents of noscript or template as ordinary
    // child elements. Leave those images alone, stripping only our own tokens.
    const result = output.toString().replace(new RegExp(` referrerpolicy="${this.prefix}[0-9]+"`, 'gi'), '')
    if (result.includes(this.prefix)) throw Error('Unexpected server image marker in rendered HTML.')
    this.assets.clear()
    return result
  }

  verify() {
    if (this.pending.size) throw Error('Image transforms differed between SSR and client. Check custom transforms or disable images.')
  }
}
