import { app, BrowserWindow, Menu, Tray, nativeImage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tr } from './i18n'
import { log } from './log'
import * as tasks from './tasks'
import type { TraySettings } from '../shared/types'

/**
 * Trzymanie aplikacji w zasobniku (tray).
 * - tray: zamkniecie okna chowa je do zasobnika zamiast konczyc aplikacje.
 * - eco: schowane okno jest niszczone (proces strony znika, zwalnia RAM i procesor),
 *   ale tylko gdy nic nie trwa; przy otwarciu okno tworzy sie od nowa.
 */
const file = () => join(app.getPath('userData'), 'tray.json')
let settings: TraySettings = { tray: false, eco: true }
let tray: Tray | null = null
let quitting = false

export function loadTraySettings(): TraySettings {
  try {
    if (existsSync(file())) settings = { ...settings, ...JSON.parse(readFileSync(file(), 'utf8')) }
  } catch (e) {
    log('tray: zly plik ustawien', String(e))
  }
  return settings
}

export const traySettings = () => settings
export const isQuitting = () => quitting
export function setQuitting(v: boolean) {
  quitting = v
}

function iconPath() {
  const name = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const packed = join(process.resourcesPath, name)
  return existsSync(packed) ? packed : join(app.getAppPath(), 'build', name)
}

export function initTray(show: () => void) {
  const apply = () => {
    if (!settings.tray) {
      tray?.destroy()
      tray = null
      return
    }
    if (!tray) {
      const img = nativeImage.createFromPath(iconPath())
      tray = new Tray(img.isEmpty() ? img : img.resize({ width: 16, height: 16 }))
      tray.setToolTip('OMNITUX')
      tray.on('click', show)
      tray.on('double-click', show)
    }
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: tr('Otwórz OMNITUX'), click: show },
        { type: 'separator' },
        {
          label: tr('Zakończ'),
          click: () => {
            quitting = true
            // Okno moze byc zniszczone (tryb oszczedny): zamykamy wtedy aplikacje wprost.
            const w = BrowserWindow.getAllWindows()[0]
            if (w) w.close()
            else app.quit()
          }
        }
      ])
    )
  }
  apply()
  return apply
}

export function saveTraySettings(next: Partial<TraySettings>, apply: () => void) {
  settings = { ...settings, ...next }
  try {
    writeFileSync(file(), JSON.stringify(settings))
  } catch (e) {
    log('tray: zapis', String(e))
  }
  apply()
  return settings
}

/** Wywolywane po schowaniu okna: w trybie oszczednym zwalniamy proces strony, jesli nic nie trwa. */
export function afterHide(win: BrowserWindow) {
  if (!settings.eco) return
  const busy = tasks.listTasks().some((t) => t.state === 'running')
  if (busy) {
    // Zadanie trwa: zostawiamy okno, sprobujemy po jego zakonczeniu.
    setTimeout(() => !win.isDestroyed() && !win.isVisible() && afterHide(win), 30000)
    return
  }
  log('tray: tryb oszczędny, okno zwolnione')
  win.destroy()
}
