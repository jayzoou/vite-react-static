import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'parse5'
import sharp from 'sharp'
import { modes, sites } from './serve.mjs'

assert(modes.includes('avif'))
// Compare composited pixels to the original decoded and resampled at exactly
// the encoded resolution. Empty transparent areas must not inflate the scores.
function compare(original, candidate, width, height, background) {
  let blocks = 0,
    ssim = 0,
    error = 0,
    pixels = 0
  for (let y = 0; y < height; y += 8)
    for (let x = 0; x < width; x += 8) {
      let n = 0,
        a = 0,
        b = 0,
        aa = 0,
        bb = 0,
        ab = 0
      for (let j = y; j < Math.min(y + 8, height); j++)
        for (let i = x; i < Math.min(x + 8, width); i++) {
          const index = (j * width + i) * 4
          const alpha = original[index + 3] / 255,
            beta = candidate[index + 3] / 255
          if (!alpha && !beta) continue
          let u = 0,
            v = 0
          for (let c = 0; c < 3; c++) {
            const luma = [0.299, 0.587, 0.114][c]
            const src = alpha * original[index + c] + (1 - alpha) * background
            const dst = beta * candidate[index + c] + (1 - beta) * background
            error += (src - dst) ** 2
            u += src * luma
            v += dst * luma
          }
          n++
          a += u
          b += v
          aa += u * u
          bb += v * v
          ab += u * v
        }
      if (!n) continue
      pixels += n
      a /= n
      b /= n
      const c1 = 2.55 ** 2,
        c2 = 7.65 ** 2
      const luminance = (2 * a * b + c1) / (a * a + b * b + c1)
      const structure = (2 * (ab / n - a * b) + c2) / (aa / n - a * a + bb / n - b * b + c2)
      ssim += luminance * structure
      blocks++
    }
  const round = (n) => Number(n.toFixed(5))
  return {
    pixels,
    ssim: round(ssim / blocks),
    psnrDb: error ? round(10 * Math.log10((255 ** 2 * pixels * 3) / error)) : null,
  }
}

function* images(root) {
  if (root.tagName === 'img') yield Object.fromEntries(root.attrs.map((a) => [a.name, a.value]))
  for (const child of root.childNodes || []) yield* images(child)
}

const rows = []
for (const site of sites)
  for (const mode of ['webp', 'avif']) {
    const root = 'out/' + site + '/' + mode
    const html = parse(readFileSync(root + '/index.html', 'utf8'))
    for (const img of images(html)) {
      if (!img.srcset?.includes('/vrs/')) continue
      const path = join(root, img.src)
      const original = statSync(path).size
      const input = await sharp(path).metadata()
      let lastSize = 0
      for (const item of img.srcset.split(', ')) {
        const [url, descriptor] = item.split(' ')
        if (url === img.src) continue
        const file = join(root, url)
        const size = statSync(file).size
        const { width, height, hasAlpha } = await sharp(file).metadata()
        assert.equal(width + 'w', descriptor)
        assert(width <= input.autoOrient.width)
        assert(Math.abs(height - width * input.autoOrient.height / input.autoOrient.width) <= 1)
        assert(size < original && size > lastSize)
        lastSize = size
        const bytes = readFileSync(file)
        assert.deepEqual(bytes, readFileSync(join(root + '-zero', url)))
        const ref = await sharp(path)
          .autoOrient()
          .resize(width, height, { fit: 'fill' })
          .ensureAlpha()
          .raw()
          .toBuffer()
        const pixels = await sharp(file).ensureAlpha().raw().toBuffer()
        const black = compare(ref, pixels, width, height, 0),
          white = compare(ref, pixels, width, height, 255)
        assert.equal(hasAlpha, input.hasAlpha)
        const row = { site, mode, src: img.src, url, original, size, width, height, hasAlpha, black, white }
        console.log(site, mode, img.src, width, size, black.ssim, white.ssim, black.psnrDb, white.psnrDb)
        rows.push(row)
      }
    }
  }
assert(rows.length > 0)
writeFileSync('quality.json', JSON.stringify(rows, null, 2))
