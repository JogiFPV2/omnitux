// Buduje kod procesu glownego z atrapa Electrona i uruchamia test na prawdziwym WSL.
import { rolldown } from 'rolldown'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, dirname } from 'node:path'
const here = dirname(fileURLToPath(import.meta.url))
const b = await rolldown({ input: join(here, process.argv[2] ?? 'test.ts'), platform: 'node', resolve: { alias: { electron: join(here, 'electron-stub.mjs') } } })
const out = join(here, '../../out/wsl-test.mjs')
await b.write({ file: out, format: 'esm' })
await import(pathToFileURL(out).href)
