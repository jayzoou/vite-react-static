import { modes, sites } from './serve.mjs'
import { pluginConfig } from './variants.mjs'
import { strict as assert } from 'node:assert'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  writeFileSync,
  readFileSync,
  readdirSync,
  statSync,
  existsSync,
  renameSync,
  mkdtempSync,
} from 'node:fs'
import { cpus, arch, platform } from 'node:os'
import sharp from 'sharp'

assert(modes.includes('avif'))
const rounds = Number(process.argv[2] || 5)
const measurements = {}
const stash = mkdtempSync('old-caches-')
const rotate = (a, i) => a.slice(i % a.length).concat(a.slice(0, i % a.length))
function digest(dir) {
  const hash = createHash('sha256')
  for (const entry of readdirSync(dir, { recursive: true }).sort()) {
    if (entry.includes('.DS_Store')) continue
    if (!statSync(join(dir, entry)).isFile()) continue
    hash.update(entry).update(readFileSync(join(dir, entry)))
  }
  return hash.digest('hex')
}
for (let round = 0; round < rounds; round++) {
  for (const site of rotate(sites, round)) {
    const root = resolve('sites', site)
    const file = site === 'ui' ? 'vite.config.ts' : 'vite.config.js'
    const config = join(root, file)
    const prev = readFileSync(config)
    const original = readFileSync(join('upstream', site, file), 'utf8')
    try {
      for (const mode of rotate(modes, round + sites.indexOf(site))) {
        const key = site + '/' + mode
        const expected = digest('out/' + key)
        const timings = (measurements[key] ??= [])
        writeFileSync(config, pluginConfig(original, mode))
        const cache = join(root, 'node_modules/.vite/vite-react-static/images')
        if (existsSync(cache)) renameSync(cache, join(stash, site + '-' + mode + '-' + round))
        const times = {}
        for (const pass of mode.startsWith('images') ? ['baseline'] : ['cold', 'warm']) {
          const start = performance.now()
          const out = execFileSync(resolve('../node_modules/.bin/vite'), ['build'], {
            cwd: root,
            encoding: 'utf8',
          })
          times[pass] = Math.round(performance.now() - start)
          assert.equal(digest(join(root, 'dist')), expected, key)
          if (site === 'bank' && pass !== 'baseline') {
            const hits = [...out.matchAll(/cache (\d+)\/(\d+)/g)]
            assert.equal(hits.length, 3)
            for (const [, got, all] of hits) assert.equal(got, pass === 'cold' ? '0' : all)
          }
        }
        console.log(round + 1, key, times)
        timings.push(times)
      }
    } finally {
      writeFileSync(config, prev)
    }
  }
  writeFileSync(
    'timing.json',
    JSON.stringify(
      {
        system: {
          node: process.version,
          platform: platform(),
          arch: arch(),
          cpu: cpus()[0].model,
          sharp: sharp.versions.sharp,
        },
        measurements,
      },
      null,
      2,
    ),
  )
}
