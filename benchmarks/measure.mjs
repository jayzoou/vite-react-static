import lighthouse from 'lighthouse'
import { launch } from 'chrome-launcher'
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { sites, modes, serve, flags } from './serve.mjs'
const n = Number(process.argv[2] || 5)
const dir = process.argv[3] || 'results'
mkdirSync(dir, { recursive: true })
const srv = await serve()
const chrome = await launch({
  chromePath: chromium.executablePath(),
  chromeFlags: ['--headless=new', ...flags],
  logLevel: 'error',
})
const start = Date.now()
const scores = {
  performance: 'performance',
  fcp: 'first-contentful-paint',
  lcp: 'largest-contentful-paint',
  si: 'speed-index',
  tbt: 'total-blocking-time',
  cls: 'cumulative-layout-shift',
  transfer: 'total-byte-weight',
}
const options = {
  port: chrome.port,
  logLevel: 'error',
  output: 'json',
  onlyCategories: ['performance'],
  formFactor: 'mobile',
  throttlingMethod: 'simulate',
  disableStorageReset: false,
}
const rotate = (a, i) => a.slice(i % a.length).concat(a.slice(0, i % a.length))
async function run(key, round) {
  const file = dir + '/' + key.replace('/', '-') + '-' + round
  if (existsSync(file + '.json')) return
  srv.requests.length = 0
  const { lhr } = await lighthouse(srv.origins[key], options)
  if (lhr.runtimeError) throw Error(JSON.stringify(lhr.runtimeError))
  const a = lhr.audits
  const metrics = { key, round, score: Math.round(lhr.categories.performance.score * 100) }
  for (const [short, id] of Object.entries(scores))
    if (short !== 'performance') metrics[short] = a[id].numericValue
  if (!metrics.fcp || !metrics.lcp || !metrics.si) throw Error('Missing metrics for ' + key)
  const req = a['network-requests'].details.items
  const invalid = req.filter(
    (r) => r.url.startsWith('http') && (!r.url.startsWith(srv.origins[key]) || r.statusCode >= 400),
  )
  if (invalid.length) throw Error('Missing assets ' + JSON.stringify(invalid.map((r) => r.url)))
  const js = srv.requests.filter((r) => r.key === key && r.path.endsWith('.js'))
  metrics.requests = req.filter((r) => r.url.startsWith('http')).length
  metrics.jsRequests = js.length
  metrics.jsBody = js.reduce((n, r) => n + r.bytes, 0)
  metrics.warnings = lhr.runWarnings
  const { screenEmulation, throttling, throttlingMethod, formFactor } = lhr.configSettings
  writeFileSync(
    dir + '/environment.json',
    JSON.stringify(
      {
        lighthouse: lhr.lighthouseVersion,
        browser: lhr.environment.hostUserAgent,
        screenEmulation,
        throttling,
        throttlingMethod,
        formFactor,
      },
      null,
      2,
    ),
  )
  writeFileSync(file + '.lhr.json.gz', gzipSync(JSON.stringify(lhr), { level: 1 }))
  writeFileSync(file + '.json', JSON.stringify(metrics, null, 2))
  console.log(
    ((Date.now() - start) / 1000).toFixed(1),
    round,
    key,
    metrics.score,
    Math.round(metrics.fcp),
    Math.round(metrics.lcp),
    Math.round(metrics.si),
    metrics.jsRequests,
    metrics.warnings?.join(' | ') || '',
  )
}
try {
  // Rotate positions in each block so no variant always runs first.
  for (let round = 1; round <= n; round++)
    for (const site of rotate(sites, round - 1))
      for (const mode of rotate(modes, round - 1 + sites.indexOf(site))) await run(site + '/' + mode, round)
} finally {
  await chrome.kill()
  srv.close()
}
