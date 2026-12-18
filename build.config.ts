import { defineBuildConfig } from 'unbuild'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export default defineBuildConfig({
  entries: [
    { input: 'src/index', name: 'index' },
    { input: 'src/plugin', name: 'plugin' },
    { input: 'src/node/cli', name: 'node/cli' },
    { input: 'src/node', name: 'node' },
  ],
  clean: true,
  declaration: true,
  externals: ['react', 'react-dom', 'react-router-dom', 'vite', 'magic-string', 'parse5', 'cac', 'image-size', 'postcss', 'sharp', '@oxc-project/types'],
  rollup: { emitCJS: true },
  hooks: {
    async 'build:done'({ options: { outDir } }) {
      // Use the ESM signature as the single source of truth. Vite 6 exposes
      // its types through the import condition even in a .cts consumer.
      const mode = `with { 'resolution-mode': 'import' }`
      await copyFile(join(outDir, 'plugin.d.mts'), join(outDir, 'plugin.d.ts'))
      await writeFile(join(outDir, 'plugin.d.cts'), `import type { default as plugin, ImageOptions, ResponsiveOptions, StaticReactOptions } from './plugin.mjs' ${mode}
declare function staticReact(...args: Parameters<typeof plugin>): ReturnType<typeof plugin>
declare namespace staticReact {
  export type { ImageOptions, ResponsiveOptions, StaticReactOptions }
}
export = staticReact
`)
      await writeFile(join(outDir, 'node.d.cts'), `import type { build as buildNode } from './node.mjs' ${mode}
export declare const build: typeof buildNode
`)
    },
  },
})
