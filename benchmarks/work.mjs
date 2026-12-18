import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('./.work/', import.meta.url))
mkdirSync(dir, { recursive: true })
process.chdir(dir)

export const sources = {
  nike: ['adrianhajdin/nike_landing_page', 'cfda8c5841b6e57f644f19aa10c4329553162a15'],
  bank: ['adrianhajdin/project_hoobank', '54887f678438f5196d692de2a42727c2332e8e38'],
  ui: ['leoMirandaa/shadcn-landing-page', 'ae3716dbce5c8a26815222bb743994b5717938f1'],
}
