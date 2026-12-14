import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { environment:'node', include:['benchmark/sanity.test.ts'], pool:'forks', maxWorkers:1, minWorkers:1 } })
