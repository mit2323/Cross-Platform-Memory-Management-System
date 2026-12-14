import { defineConfig } from 'vitest/config'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
const require = createRequire(import.meta.url)
// Work around this checkout's incomplete sharp 0.32 native installation when
// the already-installed 0.33 binary is available. Image processing is unused.
const alternate = resolve('node_modules/.pnpm/sharp@0.33.5/node_modules/sharp')
export default defineConfig({
  resolve: { alias: existsSync(alternate) ? { sharp: require.resolve(alternate) } : {} },
  test: { environment: 'node', include: ['benchmark/run.test.ts'], testTimeout: 3600000, hookTimeout: 3600000, pool: 'forks', maxWorkers: 1, minWorkers: 1, server: { deps: { inline: ['@xenova/transformers'] } } }
})
