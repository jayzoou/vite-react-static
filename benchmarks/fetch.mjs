import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, mkdtempSync } from 'node:fs'
import { sources } from './work.mjs'

mkdirSync('upstream', { recursive: true })
for (const [key, [repo, ref]] of Object.entries(sources)) {
  const target = 'upstream/' + key
  if (existsSync(target)) continue
  const temp = mkdtempSync('upstream/.extract-')
  const archive = key + '.tar.gz'
  execFileSync(
    'curl',
    ['-fsSL', '--retry', '2', '-o', archive, `https://codeload.github.com/${repo}/tar.gz/${ref}`],
    { stdio: 'inherit' },
  )
  execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', temp])
  renameSync(temp, target)
}
