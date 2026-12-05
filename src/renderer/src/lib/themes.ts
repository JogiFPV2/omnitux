import { tr } from '@/lib/i18n'

/**
 * System motywow zgodny z tweakcn.com.
 *
 * tweakcn eksportuje motywy shadcn/ui jako zmienne CSS (`:root { ... }` i `.dark { ... }`)
 * albo jako plik rejestru shadcn (JSON z polem `cssVars: { theme, light, dark }`).
 * Oba formaty sa tu wczytywane do jednej struktury `Theme`.
 */

export type Vars = Record<string, string>

export interface Theme {
  id: string
  name: string
  source: 'builtin' | 'tweakcn'
  /** Zmienne wspolne dla obu trybow (czcionki, promien, cienie). */
  shared: Vars
  light: Vars
  dark: Vars
}

export type Mode = 'light' | 'dark' | 'system'

/** Zmienne, ktore aplikacja rozumie. Inne zmienne z motywu tez sa ustawiane, ale te sa wymagane. */
export const REQUIRED_VARS = ['background', 'foreground', 'primary', 'primary-foreground', 'border'] as const

const SHARED_KEYS = new Set([
  'radius',
  'font-sans',
  'font-serif',
  'font-mono',
  'letter-spacing',
  'spacing',
  'tracking-normal'
])

function isSharedKey(key: string) {
  return SHARED_KEYS.has(key) || key.startsWith('shadow')
}

// ---------- Motywy wbudowane ----------

const NEUTRAL_LIGHT: Vars = {
  background: 'oklch(1 0 0)',
  foreground: 'oklch(0.145 0 0)',
  card: 'oklch(1 0 0)',
  'card-foreground': 'oklch(0.145 0 0)',
  popover: 'oklch(1 0 0)',
  'popover-foreground': 'oklch(0.145 0 0)',
  primary: 'oklch(0.205 0 0)',
  'primary-foreground': 'oklch(0.985 0 0)',
  secondary: 'oklch(0.97 0 0)',
  'secondary-foreground': 'oklch(0.205 0 0)',
  muted: 'oklch(0.97 0 0)',
  'muted-foreground': 'oklch(0.556 0 0)',
  accent: 'oklch(0.97 0 0)',
  'accent-foreground': 'oklch(0.205 0 0)',
  destructive: 'oklch(0.577 0.245 27.325)',
  border: 'oklch(0.922 0 0)',
  input: 'oklch(0.922 0 0)',
  ring: 'oklch(0.708 0 0)',
  sidebar: 'oklch(0.985 0 0)',
  'sidebar-foreground': 'oklch(0.145 0 0)',
  'sidebar-primary': 'oklch(0.205 0 0)',
  'sidebar-primary-foreground': 'oklch(0.985 0 0)',
  'sidebar-accent': 'oklch(0.97 0 0)',
  'sidebar-accent-foreground': 'oklch(0.205 0 0)',
  'sidebar-border': 'oklch(0.922 0 0)',
  'sidebar-ring': 'oklch(0.708 0 0)'
}

const NEUTRAL_DARK: Vars = {
  background: 'oklch(0.145 0 0)',
  foreground: 'oklch(0.985 0 0)',
  card: 'oklch(0.185 0 0)',
  'card-foreground': 'oklch(0.985 0 0)',
  popover: 'oklch(0.205 0 0)',
  'popover-foreground': 'oklch(0.985 0 0)',
  primary: 'oklch(0.922 0 0)',
  'primary-foreground': 'oklch(0.205 0 0)',
  secondary: 'oklch(0.269 0 0)',
  'secondary-foreground': 'oklch(0.985 0 0)',
  muted: 'oklch(0.269 0 0)',
  'muted-foreground': 'oklch(0.708 0 0)',
  accent: 'oklch(0.269 0 0)',
  'accent-foreground': 'oklch(0.985 0 0)',
  destructive: 'oklch(0.704 0.191 22.216)',
  border: 'oklch(1 0 0 / 10%)',
  input: 'oklch(1 0 0 / 15%)',
  ring: 'oklch(0.556 0 0)',
  sidebar: 'oklch(0.165 0 0)',
  'sidebar-foreground': 'oklch(0.985 0 0)',
  'sidebar-primary': 'oklch(0.922 0 0)',
  'sidebar-primary-foreground': 'oklch(0.205 0 0)',
  'sidebar-accent': 'oklch(0.269 0 0)',
  'sidebar-accent-foreground': 'oklch(0.985 0 0)',
  'sidebar-border': 'oklch(1 0 0 / 10%)',
  'sidebar-ring': 'oklch(0.556 0 0)'
}

/** Buduje motyw z kolorowym akcentem i lekko zabarwionymi szarosciami. */
function tinted(id: string, name: string, hue: number, chroma: number): Theme {
  const n = (l: number, c = 0.006) => `oklch(${l} ${c} ${hue})`
  const p = (l: number) => `oklch(${l} ${chroma} ${hue})`
  const light: Vars = {
    ...NEUTRAL_LIGHT,
    background: n(0.995, 0.002),
    foreground: n(0.16, 0.02),
    card: n(1, 0),
    'card-foreground': n(0.16, 0.02),
    popover: n(1, 0),
    'popover-foreground': n(0.16, 0.02),
    primary: p(0.55),
    'primary-foreground': 'oklch(0.985 0 0)',
    secondary: n(0.965),
    'secondary-foreground': n(0.22, 0.02),
    muted: n(0.965),
    'muted-foreground': n(0.54, 0.02),
    accent: `oklch(0.95 ${chroma / 6} ${hue})`,
    'accent-foreground': p(0.4),
    border: n(0.915, 0.008),
    input: n(0.915, 0.008),
    ring: p(0.65),
    sidebar: n(0.978, 0.006),
    'sidebar-foreground': n(0.2, 0.02),
    'sidebar-primary': p(0.55),
    'sidebar-primary-foreground': 'oklch(0.985 0 0)',
    'sidebar-accent': `oklch(0.94 ${chroma / 6} ${hue})`,
    'sidebar-accent-foreground': p(0.4),
    'sidebar-border': n(0.915, 0.008),
    'sidebar-ring': p(0.65)
  }
  const dark: Vars = {
    ...NEUTRAL_DARK,
    background: n(0.15, 0.012),
    foreground: n(0.97, 0.004),
    card: n(0.185, 0.014),
    'card-foreground': n(0.97, 0.004),
    popover: n(0.2, 0.014),
    'popover-foreground': n(0.97, 0.004),
    primary: p(0.7),
    'primary-foreground': n(0.16, 0.02),
    secondary: n(0.26, 0.014),
    'secondary-foreground': n(0.97, 0.004),
    muted: n(0.26, 0.014),
    'muted-foreground': n(0.7, 0.012),
    accent: `oklch(0.3 ${chroma / 3} ${hue})`,
    'accent-foreground': p(0.85),
    border: 'oklch(1 0 0 / 9%)',
    input: 'oklch(1 0 0 / 14%)',
    ring: p(0.6),
    sidebar: n(0.13, 0.012),
    'sidebar-foreground': n(0.95, 0.004),
    'sidebar-primary': p(0.7),
    'sidebar-primary-foreground': n(0.16, 0.02),
    'sidebar-accent': `oklch(0.27 ${chroma / 3} ${hue})`,
    'sidebar-accent-foreground': p(0.88),
    'sidebar-border': 'oklch(1 0 0 / 8%)',
    'sidebar-ring': p(0.6)
  }
  return { id, name, source: 'builtin', shared: { radius: '0.625rem' }, light, dark }
}

// Domyslny motyw OMNITUX: ciepla szarosc, pastelowe akcenty, zolty znak, pigulki, mono naglowki.
const PASTEL_SHARED: Vars = {
  radius: '1.25rem',
  'font-sans': "'Geist', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
  'font-mono': "'Geist Mono', 'Cascadia Mono', Consolas, monospace"
}
const PASTEL_LIGHT: Vars = {
  background: '#deddd9',
  foreground: '#1d1d1b',
  card: '#f3f2ee',
  'card-foreground': '#1d1d1b',
  popover: '#f3f2ee',
  'popover-foreground': '#1d1d1b',
  primary: '#1d1d1b',
  'primary-foreground': '#f3f2ee',
  secondary: '#e9e8e4',
  'secondary-foreground': '#1d1d1b',
  muted: '#e6e5e1',
  'muted-foreground': '#6d6c67',
  accent: '#e9e8e4',
  'accent-foreground': '#1d1d1b',
  destructive: '#c0392b',
  border: '#d0cfca',
  input: '#c4c3be',
  ring: '#1d1d1b',
  brand: '#e4ee6b',
  'brand-on': '#1d1d1b',
  'nav-icon': '#e4ee6b',
  'chart-1': '#e4ee6b',
  'chart-2': '#c3b8e6',
  'chart-3': '#b9c8a7',
  'chart-4': '#f2c79a',
  'chart-5': '#a9c7e3',
  sidebar: '#deddd9',
  'sidebar-foreground': '#1d1d1b',
  'sidebar-primary': '#1d1d1b',
  'sidebar-primary-foreground': '#f3f2ee',
  'sidebar-accent': '#f3f2ee',
  'sidebar-accent-foreground': '#1d1d1b',
  'sidebar-border': '#d0cfca',
  'sidebar-ring': '#1d1d1b'
}
const PASTEL_DARK: Vars = {
  background: '#141413',
  foreground: '#ecebe6',
  card: '#1f1f1d',
  'card-foreground': '#ecebe6',
  popover: '#232321',
  'popover-foreground': '#ecebe6',
  primary: '#ecebe6',
  'primary-foreground': '#1d1d1b',
  secondary: '#2a2a27',
  'secondary-foreground': '#ecebe6',
  muted: '#262624',
  'muted-foreground': '#9a9993',
  accent: '#2a2a27',
  'accent-foreground': '#ecebe6',
  destructive: '#e5604f',
  border: '#2f2f2c',
  input: '#3b3b38',
  ring: '#ecebe6',
  brand: '#e4ee6b',
  'brand-on': '#1d1d1b',
  'chart-1': '#e4ee6b',
  'chart-2': '#c3b8e6',
  'chart-3': '#b9c8a7',
  'chart-4': '#f2c79a',
  'chart-5': '#a9c7e3',
  sidebar: '#141413',
  'sidebar-foreground': '#ecebe6',
  'sidebar-primary': '#ecebe6',
  'sidebar-primary-foreground': '#1d1d1b',
  'sidebar-accent': '#1f1f1d',
  'sidebar-accent-foreground': '#ecebe6',
  'sidebar-border': '#2a2a27',
  'sidebar-ring': '#ecebe6'
}

export const DEFAULT_THEME_ID = 'pastel'

export const BUILTIN_THEMES: Theme[] = [
  { id: 'pastel', name: tr('Pastel'), source: 'builtin', shared: PASTEL_SHARED, light: PASTEL_LIGHT, dark: PASTEL_DARK },
  { id: 'neutral', name: tr('Neutralny'), source: 'builtin', shared: { radius: '0.625rem' }, light: NEUTRAL_LIGHT, dark: NEUTRAL_DARK },
  tinted('indigo', tr('Indygo'), 275, 0.2),
  tinted('ocean', tr('Ocean'), 230, 0.15),
  tinted('teal', tr('Morski'), 180, 0.12),
  tinted('emerald', tr('Szmaragd'), 155, 0.16),
  tinted('amber', tr('Bursztyn'), 65, 0.16),
  tinted('rose', tr('Róża'), 15, 0.19),
  tinted('violet', tr('Fiolet'), 305, 0.2)
]

// ---------- Import z tweakcn ----------

function parseDeclarations(body: string): Vars {
  const vars: Vars = {}
  // Usuwamy komentarze, potem czytamy "--nazwa: wartosc;"
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, '')
  const re = /--([a-zA-Z0-9-]+)\s*:\s*([^;]+);?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean))) vars[m[1]] = m[2].trim()
  return vars
}

function findBlock(css: string, selectorRe: RegExp): string | null {
  const m = selectorRe.exec(css)
  if (!m) return null
  const start = css.indexOf('{', m.index)
  if (start < 0) return null
  let depth = 0
  for (let i = start; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') {
      depth--
      if (depth === 0) return css.slice(start + 1, i)
    }
  }
  return null
}

function splitShared(light: Vars, dark: Vars, extraShared: Vars = {}) {
  const shared: Vars = { ...extraShared }
  const l: Vars = {}
  const d: Vars = {}
  for (const [k, v] of Object.entries(light)) (isSharedKey(k) ? shared : l)[k] = v
  for (const [k, v] of Object.entries(dark)) {
    if (isSharedKey(k)) shared[k] ??= v
    else d[k] = v
  }
  return { shared, light: l, dark: d }
}

function validate(theme: Omit<Theme, 'id' | 'name' | 'source'>) {
  const missing = REQUIRED_VARS.filter((k) => !theme.light[k])
  if (missing.length) throw new Error(tr('W motywie brakuje zmiennych: {0}', missing.map((k) => `--${k}`).join(', ')))
  // Gdy motyw nie ma trybu ciemnego, uzywamy jasnego.
  if (!REQUIRED_VARS.every((k) => theme.dark[k])) theme.dark = { ...theme.light, ...theme.dark }
}

/** Wczytuje motyw z wklejonego CSS (eksport "Code" z tweakcn) albo z JSON rejestru shadcn. */
export function parseThemeText(text: string, fallbackName = tr('Motyw z tweakcn')): Omit<Theme, 'id'> {
  const trimmed = text.trim()
  if (!trimmed) throw new Error(tr('Wklej CSS lub JSON motywu.'))

  if (trimmed.startsWith('{')) {
    let json: any
    try {
      json = JSON.parse(trimmed)
    } catch {
      throw new Error(tr('To nie jest poprawny JSON.'))
    }
    const cv = json.cssVars ?? json.styles ?? json
    const lightRaw: Vars = cv.light ?? {}
    const darkRaw: Vars = cv.dark ?? {}
    const parts = splitShared(lightRaw, darkRaw, cv.theme ?? {})
    validate(parts)
    const name = typeof json.title === 'string' ? json.title : typeof json.name === 'string' ? prettify(json.name) : fallbackName
    return { name, source: 'tweakcn', ...parts }
  }

  const rootBody = findBlock(trimmed, /:root\s*\{/) ?? findBlock(trimmed, /\[data-theme[^\]]*\]\s*\{/)
  const darkBody = findBlock(trimmed, /\.dark\s*\{/)
  const themeBody = findBlock(trimmed, /@theme(\s+inline)?\s*\{/)
  if (!rootBody && !darkBody) {
    // Pozwalamy wkleic same deklaracje "--background: ...;" bez selektora.
    const loose = parseDeclarations(trimmed)
    const parts = splitShared(loose, {})
    validate(parts)
    return { name: fallbackName, source: 'tweakcn', ...parts }
  }
  const light = rootBody ? parseDeclarations(rootBody) : {}
  const dark = darkBody ? parseDeclarations(darkBody) : {}
  const extra: Vars = {}
  // Z bloku @theme bierzemy tylko konkretne wartosci czcionek (nie odwolania var(...)).
  if (themeBody) {
    for (const [k, v] of Object.entries(parseDeclarations(themeBody))) {
      if (k.startsWith('font-') && !v.startsWith('var(')) extra[k] = v
    }
  }
  const parts = splitShared(light, dark, extra)
  validate(parts)
  return { name: fallbackName, source: 'tweakcn', ...parts }
}

function prettify(slug: string) {
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/**
 * Zamienia link z tweakcn na adres pliku JSON z motywem.
 * Obsluguje: https://tweakcn.com/r/themes/<id>(.json), https://tweakcn.com/themes/<id>,
 * https://tweakcn.com/editor/theme?theme=<id> oraz dowolny adres konczacy sie na .json.
 */
export function themeUrlToJson(input: string): string {
  const url = new URL(input.trim())
  if (url.pathname.endsWith('.json')) return url.toString()
  if (url.hostname.endsWith('tweakcn.com')) {
    const q = url.searchParams.get('theme')
    if (q) return `https://tweakcn.com/r/themes/${encodeURIComponent(q)}.json`
    const m = url.pathname.match(/\/(?:r\/)?themes\/([^/]+)/)
    if (m) return `https://tweakcn.com/r/themes/${m[1]}.json`
  }
  throw new Error(tr('Nie rozpoznaję tego linku. Wklej link do motywu z tweakcn.com albo jego kod CSS.'))
}

// ---------- Stosowanie motywu ----------

let appliedKeys: string[] = []

export function applyTheme(theme: Theme, dark: boolean) {
  const root = document.documentElement
  for (const k of appliedKeys) root.style.removeProperty(`--${k}`)
  const vars: Vars = { ...theme.shared, ...(dark ? theme.dark : theme.light) }
  // Jesli motyw nie definiuje kolorow paska bocznego, dziedziczymy je z glownych kolorow.
  const fallback: Vars = {
    sidebar: vars.card ?? vars.background,
    'sidebar-foreground': vars.foreground,
    'sidebar-primary': vars.primary,
    'sidebar-primary-foreground': vars['primary-foreground'],
    'sidebar-accent': vars.accent ?? vars.muted,
    'sidebar-accent-foreground': vars['accent-foreground'] ?? vars.foreground,
    'sidebar-border': vars.border,
    'sidebar-ring': vars.ring ?? vars.primary
  }
  const final: Vars = { ...fallback, ...vars }
  for (const [k, v] of Object.entries(final)) if (v) root.style.setProperty(`--${k}`, v)
  appliedKeys = Object.keys(final)
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  loadGoogleFonts(final)
}

const loadedFonts = new Set<string>()
const SYSTEM_FONTS = new Set(['system-ui', 'sans-serif', 'serif', 'monospace', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'segoe ui', 'arial', 'helvetica', 'consolas', 'courier new', 'georgia', 'times new roman', '-apple-system', 'blinkmacsystemfont'])

/** Motywy tweakcn czesto uzywaja czcionek Google. Doczytujemy je, gdy jest internet; bez internetu zostaje czcionka systemowa. */
function loadGoogleFonts(vars: Vars) {
  for (const key of ['font-sans', 'font-mono', 'font-serif']) {
    const value = vars[key]
    if (!value) continue
    const first = value.split(',')[0].trim().replace(/^['"]|['"]$/g, '')
    if (!first || SYSTEM_FONTS.has(first.toLowerCase()) || loadedFonts.has(first)) continue
    loadedFonts.add(first)
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(first).replace(/%20/g, '+')}:wght@400;500;600;700&display=swap`
    document.head.appendChild(link)
  }
}

/** Zamienia dowolny kolor CSS (np. oklch) na #rrggbb, bo pasek tytulu Windows przyjmuje tylko hex. */
export function cssColorToHex(cssVar: string): string {
  const probe = document.createElement('div')
  probe.style.color = `var(--${cssVar})`
  document.body.appendChild(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`
}
