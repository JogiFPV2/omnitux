import { app } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

let logFile: string | null = null

/** Log w %APPDATA%\OMNITUX\omnitux.log, zeby dalo sie sprawdzic, czemu aplikacja sie nie uruchomila. */
export function logPath() {
  if (!logFile) {
    const dir = app.getPath('userData')
    mkdirSync(dir, { recursive: true })
    logFile = join(dir, 'omnitux.log')
  }
  return logFile
}

export function log(...parts: unknown[]) {
  const line = `[${new Date().toISOString()}] ${parts.map((p) => (p instanceof Error ? p.stack ?? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`
  try {
    appendFileSync(logPath(), line)
  } catch {
    /* log nie moze zatrzymac aplikacji */
  }
  console.log(line.trimEnd())
}
