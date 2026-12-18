import { chromium, firefox, webkit } from 'playwright-core'

const engines = { chromium, firefox, webkit }
const name = process.env.VRS_BROWSER ?? 'chromium'
if (!Object.hasOwn(engines, name))
  throw new Error(`Unknown VRS_BROWSER "${name}". Choose chromium, firefox or webkit.`)

export const browserType = engines[name]
