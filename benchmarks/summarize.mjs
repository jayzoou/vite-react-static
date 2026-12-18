import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { sources } from './work.mjs'
import { sites, modes } from './serve.mjs'

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const checks = json('checks.json')
const sizes = json('sizes.json')
const report = {
  sources,
  lighthouse: json('results/environment.json'),
  paint: json('paint/environment.json'),
  variants: {},
}
const responsive = modes.includes('avif')
if (responsive) {
  report.comparisons = json('responsive-checks.json')
  report.quality = json('quality.json')
  report.builds = json('timing.json')
  assert.equal(report.comparisons.length, 36)
  assert(report.comparisons.every((r) => r.maxDelta <= 1))
  assert(report.quality.every((q) => q.size < q.original))
} else if (process.env.VRS_IMAGES === '1') {
  report.observations = json('image-checks.json').map(({ items, ...counts }) => ({
    ...counts,
    large: items.filter((im) => im.large),
  }))
  assert.equal(report.observations.length, 18)
}

function samples(key, directory, fields) {
  const runs = Array.from({ length: 5 }, (_, index) => {
    const round = index + 1
    const run = json(`${directory}/${key.replace('/', '-')}-${round}.json`)
    assert.equal(run.key, key)
    assert.equal(run.round, round)
    for (const field of fields) assert(Number.isFinite(run[field]), key + ' missing ' + field)
    if (directory === 'results') {
      assert.deepEqual(run.warnings, [])
      assert.equal(run.jsRequests, checks.find((c) => c.key === key).scriptRequests, key)
    } else {
      assert.equal(run.h1, true)
      assert.equal(run.js, checks.find((c) => c.key === key).scriptRequests, key)
    }
    return run
  })
  const median = {}
  for (const field of fields) {
    median[field] = runs.map((r) => r[field]).sort((a, b) => a - b)[2]
  }
  return { median, runs }
}

for (const site of sites) {
  const baseline = checks.find((c) => c.key === site + '/' + modes[0])
  for (const mode of modes) {
    const key = site + '/' + mode
    const check = checks.find((c) => c.key === key)
    const size = sizes[key]
    const interactive = !mode.endsWith('zero') && mode !== 'router-static'
    assert.deepEqual(check.errors, [], key)
    assert.deepEqual(check.broken, [], key)
    if (responsive) {
      // Lossy conversions change pixels. Compare both rendering modes for
      // each codec, and require identical hashes when nothing was converted.
      const peer = checks.find((c) => c.key === key.replace(/-zero$/, ''))
      assert.equal(check.visual, peer.visual, key)
      if (!size.variants) assert.equal(check.visual, baseline.visual, key)
      const runs = report.builds.measurements[key]
      assert.equal(runs.length, 5)
      size.buildMs = Object.fromEntries(
        Object.keys(runs[0]).map((k) => [k, runs.map((r) => r[k]).sort((a, b) => a - b)[2]]),
      )
    } else assert.equal(check.visual, baseline.visual, key)
    assert.equal(check.reused, true, key)
    assert.equal(check.live, interactive, key)
    assert.equal(check.scriptRequests > 0, interactive, key)
    assert.deepEqual(size.cssHashes, sizes[baseline.key].cssHashes, key)
    assert.equal(size.hasHeading, mode !== 'vite', key)
    if (!interactive) assert.equal(size.scriptTags, 0, key)
    if (mode.endsWith('zero')) assert.equal(size.js, 0, key)

    const lighthouse = samples(key, 'results', [
      'score',
      'fcp',
      'lcp',
      'si',
      'tbt',
      'cls',
      'transfer',
      'requests',
      'jsRequests',
      'jsBody',
    ])
    const paint = samples(key, 'paint', [
      'fcp',
      'lcp',
      'ttfb',
      'load',
      ...(responsive
        ? ['transfer', 'images', 'rasterBytes']
        : process.env.VRS_IMAGES === '1'
          ? ['transfer', 'images']
          : []),
    ])
    report.variants[key] = { size, check, lighthouse, paint }
    const lh = lighthouse.median
    const obs = paint.median
    console.log(
      key,
      lh.score,
      ...[lh.fcp, lh.lcp, lh.si, obs.fcp, obs.lcp].map(Math.round),
      size.jsGzip,
      lh.jsBody,
      lh.transfer,
      size.total,
    )
  }
}
// Keep each sample on a single line for easy review in version control.
const output = JSON.stringify(report, null, 2).replace(
  /^          \{\n[^{}]+?^          \}(,?)$/gm,
  (block) =>
    '          ' +
    JSON.stringify(JSON.parse(block.trim().replace(/,$/, ''))) +
    (block.endsWith(',') ? ',' : ''),
)
writeFileSync('summary.json', output + '\n')
