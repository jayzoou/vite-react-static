import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, posix, relative, resolve } from 'node:path'
import type { ResolvedConfig } from 'vite'

export interface ResponsiveOptions {
  /** Encode one format per build. Default: WebP. */
  format?: 'webp' | 'avif'
  /** 1–100. Defaults to 88 for WebP and 65 for AVIF. */
  quality?: number
  /** Additional candidate widths. The original width is always considered. */
  widths?: number[]
  /** CSS source size for all images, or a map keyed by project-relative file path. */
  sizes?: string | Record<string, string>
  /** Reuse encoded variants in Vite's cacheDir. Default: true. */
  cache?: boolean
}

export interface Sources { srcSet: string, sizes: string }

type Input = { path: string, size: number, load: () => Promise<Uint8Array> }
type Candidate = { width: number, source: Buffer, cached: boolean }

const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
const maxPixels = 32_000_000
const maxBytes = 32 * 1024 * 1024
const validSizes = (value: unknown) => typeof value === 'string' && !!value.trim() && !/[\r\n]/.test(value) && !value.includes('\0')

function options(input: true | ResponsiveOptions) {
  const value = input === true ? {} : input
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected images.responsive to be a boolean or options object.')
  const { format = 'webp', quality = format === 'avif' ? 65 : 88, widths, sizes = '100vw', cache = true } = value
  if (!['webp', 'avif'].includes(format)) throw Error('Expected responsive.format to be webp or avif.')
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) throw Error('Expected responsive.quality from 1 to 100.')
  if (widths !== undefined && (!Array.isArray(widths) || !widths.length || widths.length > 12
    || widths.some(w => !Number.isInteger(w) || w <= 0 || w > 16383)))
    throw Error('Expected responsive.widths to contain 1–12 integer widths from 1 to 16383.')
  if (!validSizes(sizes) && (!sizes || typeof sizes !== 'object' || Array.isArray(sizes)
    || !Object.values(sizes).every(validSizes))) throw Error('Expected responsive.sizes to be a CSS sizes string or a path map.')
  if (typeof cache !== 'boolean') throw Error('Expected responsive.cache to be a boolean.')
  return { format, quality, widths, sizes, cache }
}

// A cache failure must not prevent builds. Check the digest before serving
// cached data, including when two concurrent builds share a cache directory.
async function encode(dir: string | undefined, key: string, width: number, run: () => Promise<Buffer>): Promise<Candidate> {
  const file = dir && join(dir, key)
  if (file) {
    try {
      const data = await readFile(file)
      const source = data.subarray(64)
      if (source.length && hash(source) === data.toString('ascii', 0, 64)) return { source, width, cached: true }
    } catch { /* cold cache */ }
  }
  const source = await run()
  if (dir && file) {
    try {
      await mkdir(dir, { recursive: true })
      await writeFile(file, Buffer.concat([Buffer.from(hash(source)), source]))
    } catch { /* read-only cache */ }
  }
  return { source, width, cached: false }
}

export class ResponsiveImages {
  readonly files = new Map<string, Buffer>()
  private readonly config: ResolvedConfig
  private readonly settings: ReturnType<typeof options>
  private encoder?: Promise<typeof import('sharp').default | undefined>

  constructor(config: ResolvedConfig, input: true | ResponsiveOptions) {
    this.config = config
    this.settings = options(input)
    const { sizes } = this.settings
    if (typeof sizes !== 'string') {
      this.settings.sizes = Object.fromEntries(Object.entries(sizes).map(([path, value]) => [
        relative(config.root, resolve(config.root, path)).replaceAll('\\', '/'), value,
      ]))
    }
  }

  async create(asset: Input, src: string, width: number, height: number): Promise<Sources | undefined> {
    const { config } = this
    const { format, quality, widths, sizes, cache } = this.settings
    const log = (message: string) => config.logger.info(`[vite-react-static] responsive ${asset.path} · ${message}`)
    // A runtime URL or an unescaped separator cannot be copied into a static srcset.
    const dir = posix.join(config.build.assetsDir, 'vrs')
    if (config.experimental.renderBuiltUrl || /[\s,?#\\]/.test(config.base + dir + src)
      || dir.startsWith('/') || dir.startsWith('..')) {
      log('skipped custom or unsafe asset URL')
      return
    }
    if (width * height > maxPixels || Math.max(width, height) > 16383 || asset.size > maxBytes) {
      log('skipped input above encoder limits')
      return
    }
    this.encoder ??= import('sharp').then(m => m.default).catch(() => {
      config.logger.warn('[vite-react-static] Cannot load sharp. Install optional dependencies to enable responsive images. Keeping original images.')
      return undefined
    })
    const sharp = await this.encoder
    if (!sharp) return
    const start = performance.now()
    const candidates = widths ?? [480, 768, 1024, 1440, 1920].filter(w => w < width * 0.9)
    const targets = [...new Set([...candidates.filter(w => w < width), width])].sort((a, b) => a - b)
    const cacheDir = cache ? join(config.cacheDir, 'vite-react-static', 'images') : undefined
    const variants: Candidate[] = []
    try {
      const data = await asset.load()
      if (data.length !== asset.size) throw Error('Image changed during build')
      const key = JSON.stringify([1, sharp.versions, hash(data), format, quality])
      // Bound native memory use. Reuse the same input and run at most two encodes at a time.
      for (let i = 0; i < targets.length; i += 2) {
        const batch = await Promise.all(targets.slice(i, i + 2).map(w =>
          encode(cacheDir, hash(key + ':' + w), w, async () => {
            const image = sharp(data, { limitInputPixels: maxPixels }).autoOrient()
            if (w < width) image.resize({ width: w, withoutEnlargement: true })
            const result = format === 'avif'
              ? image.avif({ quality, effort: 4, chromaSubsampling: '4:4:4' })
              : image.webp({ quality, smartSubsample: true })
            const { data: encoded, info } = await result.toBuffer({ resolveWithObject: true })
            if (info.width !== w || Math.abs(info.height - height * w / width) > 1) throw Error('Unexpected encoded dimensions')
            return encoded
          }),
        ))
        variants.push(...batch)
      }
    } catch (error) {
      config.logger.warn(`[vite-react-static] Keeping original ${asset.path}: ${String(error)}`)
      return
    }

    // A larger width can actually compress better, especially on transparent
    // assets. Never ask a narrower screen to download more than a wider one.
    const chosen: Candidate[] = []
    let best = asset.size
    for (const item of variants.reverse()) {
      if (item.source.length >= best) continue
      best = item.source.length
      chosen.unshift(item)
    }
    if (!chosen.length) {
      log('skipped, no candidate smaller than original')
      return
    }
    const entries = chosen.map(({ width: w, source }) => {
      const file = `${dir}/${hash(source).slice(0, 20)}-${w}.${format}`
      this.files.set(file, source)
      return `${config.base}${file} ${w}w`
    })
    if (chosen.at(-1)!.width < width) entries.push(`${src} ${width}w`)
    const detail = chosen.map(item => `${item.width}w ${item.source.length} B`).join(', ')
    log(`${asset.size} B → ${format} ${detail} · cache ${variants.filter(v => v.cached).length}/${variants.length} · ${Math.round(performance.now() - start)} ms`)
    const slot = typeof sizes === 'string' ? sizes : Object.hasOwn(sizes, asset.path) ? sizes[asset.path] : '100vw'
    return { srcSet: entries.join(', '), sizes: slot }
  }
}
