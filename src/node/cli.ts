import { cac } from 'cac'
import { build } from './build'

export async function run(argv = process.argv) {
  const cli = cac('vite-react-static')
  cli
    .command('build', 'Build an app using the legacy viteReactStatic entry')
    .option('--script <script>', 'Script loading mode')
    .option('--mode <mode>', 'Vite mode')
    .option('-c, --config <config>', 'Vite config file')
    .option('-b, --base <base>', 'Public base path')
    .action(({ config, ...options }) => build(options, { configFile: config }))

  cli.help()
  cli.parse(argv, { run: false })
  await cli.runMatchedCommand()
}
