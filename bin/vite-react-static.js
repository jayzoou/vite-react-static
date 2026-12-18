#!/usr/bin/env node
import { run } from '../dist/node/cli.mjs'

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
