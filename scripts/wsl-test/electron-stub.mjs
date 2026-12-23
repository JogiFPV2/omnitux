// Zastepuje modul "electron" w testach uruchamianych zwyklym Node.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
const dir = join(os.tmpdir(), 'omnitux-test')
mkdirSync(dir, { recursive: true })
export const app = { getPath: () => dir, getVersion: () => '0.0.0-test', getAppPath: () => process.cwd(), isPackaged: false }
export const BrowserWindow = { getAllWindows: () => [] }
export const net = { fetch: (...a) => fetch(...a) }
export const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() }
export class Notification { static isSupported() { return false } }
export const shell = {}, dialog = {}, ipcMain = {}, Menu = {}, Tray = {}, nativeImage = {}
export const powerSaveBlocker = { start: () => 1, stop: () => {} }
