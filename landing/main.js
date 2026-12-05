// OMNITUX landing: animacje i język (PL/EN). Bez bibliotek.
;(() => {
  const REPO = 'JogiFPV2/omnitux'
  // Animacje są częścią strony: Windows z wyłączonymi efektami zgłasza „reduce”, a mają być widoczne zawsze.
  const reduce = false
  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => [...r.querySelectorAll(s)]
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  document.documentElement.classList.add('js')

  /* ---------- Język ---------- */
  // Strona jest po angielsku; polski dla odwiedzających z Polski (język przeglądarki albo strefa czasowa).
  const PL = {
    "skip": "Przejdź do treści",
    "nav1": "Jak działa",
    "nav2": "Funkcje",
    "nav3": "Pobierz",
    "h1b": "z jednego",
    "h1c": "pliku",
    "lede": "instaluje dowolną dystrybucję z obrazu ISO do WSL albo na osobny dysk. Potem pomaga nią zarządzać.",
    "cta": "Pobierz dla Windows",
    "win": "Windows 10 i 11",
    "free": "darmowy",
    "cap1": "Dystrybucje WSL. Zwinięte karty, akcje pod ręką.",
    "inver": "w&nbsp;tej wersji",
    "p1h": "Obraz ISO, a potem wybór",
    "p1": "dystrybucja WSL obok Windowsa albo cały osobny dysk",
    "p2h": "Pulpity",
    "p2": "KDE Plasma, GNOME, Hyprland, niri, Sway, XFCE i inne",
    "p3h": "Zarządzanie",
    "p3": "pakiety, pluginy, pliki, kopie i Most CLI",
    "vert": "INSTALATOR LINUXA DLA WINDOWS",
    "wslh": "Obok Windowsa.",
    "wsle": "W kilka minut.",
    "wslp": "Wskazujesz ISO, wpisujesz użytkownika i hasło. OMNITUX rozpakowuje system, zakłada konto i włącza systemd.",
    "diskk": "Osobny dysk",
    "diskh": "Na własnym dysku.",
    "diske": "Z menu startowym.",
    "diskp": "Czyści wybrany dysk, tworzy partycje EFI i ext4 i dodaje Linuxa do menu startowego komputera. Dysk z Windowsem zostaje nietknięty.",
    "fh1": "Wszystko",
    "fh2": "w jednej aplikacji.",
    "fa": "Linux z ISO jednym kliknięciem",
    "fab": "beta: dysk",
    "fap": "Wskaż plik ISO, a OMNITUX zainstaluje go jako dystrybucję WSL albo na osobny dysk z wpisem w menu startowym.",
    "fb": "Pobieranie dystrybucji z aplikacji",
    "fbp": "Rodziny Ubuntu, Debian, Arch i wiele innych, z oficjalnych serwerów i ze sprawdzeniem sumy SHA-256.",
    "fc": "Pełny pulpit Linuxa w oknie Windows",
    "fcb": "beta: Wayland",
    "fcp": "Ponad 20 środowisk, w tym KDE, GNOME, XFCE oraz Waylandowe niri, Hyprland, Sway i COSMIC. Okno, pełny ekran, tryb bezszwowy, WSLg i pulpit zdalny.",
    "fd": "Wszystkie dystrybucje WSL w jednym miejscu",
    "fdp": "Start i stop, terminal, pliki, eksport, import i klonowanie.",
    "fe": "Masowa instalacja aplikacji",
    "fep": "Około 80 popularnych programów w grupach, do kilku dystrybucji naraz. Aplikacja sama wykrywa, co już jest zainstalowane, i proponuje aktualizacje.",
    "ff": "Menedżer pakietów",
    "ffp": "apt, pacman, npm, pip i cargo w jednym widoku, z aktualizacjami jednym kliknięciem.",
    "fg": "Most CLI",
    "fgp": "Narzędzia z Linuxa, np. claude albo codex, działają prosto z wiersza poleceń Windows.",
    "fh": "20 pluginów",
    "fhp": "Docker, bazy danych z Supabase, monitor zasobów, porty, SSH, kopie zapasowe, snapshoty, GPU/CUDA, USB i inne.",
    "fi": "Komendy z pliku .txt",
    "fip": "Gotowe skrypty konfiguracji uruchamiasz jednym kliknięciem.",
    "fj": "Wygląd",
    "fjp": "Minimalistyczny interfejs, motywy z tweakcn i 10 języków.",
    "geth": "Włącz",
    "getBtn": "Instalator dla Windows",
    "getPortable": "Wersja przenośna",
    "latest": "Zawsze najnowsza wersja",
    "r1": "Windows 10 (19041+) albo Windows 11",
    "r2": "WSL 2. Brak? Wpisz „wsl --install”.",
    "r3": "Aplikacja nie ma jeszcze płatnego podpisu, więc SmartScreen może zapytać. Kliknij „Więcej informacji”, a potem „Uruchom mimo to”.",
    "foot": "Linux i Windows na jednym komputerze.",
    "alt1": "Lista dystrybucji WSL w aplikacji OMNITUX",
    "alt2": "Instalacja z ISO do WSL, krok 2 z 5",
    "alt3": "Instalacja Linuxa na osobny dysk"
}
  const EN = {}
  $$('[data-t]').forEach((el) => (EN[el.dataset.t] = el.textContent))
  $$('[data-t-alt]').forEach((el) => (EN[el.dataset.tAlt] = el.alt))
  const stored = (() => { try { return localStorage.getItem('omnitux.site.lang') } catch { return null } })()
  const langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']).map((l) => l.toLowerCase())
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return '' } })()
  const fromPoland = langs.some((l) => l.startsWith('pl')) || tz === 'Europe/Warsaw'
  let lang = stored === 'pl' || stored === 'en' ? stored : fromPoland ? 'pl' : 'en'
  const toggle = $('[data-lang-toggle]')

  // Dzieli słowo na litery, żeby każda mogła wjechać osobno.
  const split = (el) => {
    const txt = el.textContent
    el.textContent = ''
    ;[...txt].forEach((c, i) => {
      const s = document.createElement('span')
      s.className = 'ch'; s.textContent = c; s.style.animationDelay = (el.classList.contains('w-b') ? 0.5 : 0) + i * 0.06 + 's'
      el.append(s)
    })
  }
  const applyLang = () => {
    const d = lang === 'pl' ? PL : EN
    $$('[data-t]').forEach((el) => { if (d[el.dataset.t] !== undefined) el.textContent = d[el.dataset.t] })
    $$('[data-t-alt]').forEach((el) => { if (d[el.dataset.tAlt]) el.alt = d[el.dataset.tAlt] })
    $$('[data-split]').forEach(split)
    document.documentElement.lang = lang
    $('.headline').setAttribute('aria-label', lang === 'pl' ? 'Linux z jednego pliku ISO.' : 'Linux from a single ISO.')
    toggle.textContent = lang === 'pl' ? 'EN' : 'PL'
  }
  toggle.addEventListener('click', () => {
    lang = lang === 'pl' ? 'en' : 'pl'
    try { localStorage.setItem('omnitux.site.lang', lang) } catch { /* prywatne okno */ }
    applyLang()
  })
  applyLang()

  /* ---------- Neon: każda litera z własnym rytmem przerw ---------- */
  const flickerForever = (el, i) => {
    const tick = () => {
      const r = Math.random()
      if (r < 0.1) { el.className = 'off'; setTimeout(() => { el.className = ''; setTimeout(() => { el.className = 'off'; setTimeout(() => (el.className = ''), 60) }, 70) }, 90 + Math.random() * 120) }
      else if (r < 0.22) { el.className = 'dim'; setTimeout(() => (el.className = ''), 40 + Math.random() * 80) }
      setTimeout(tick, 180 + i * 90 + Math.random() * 900)
    }
    setTimeout(tick, 300 * i)
  }
  // Zapłon jak zepsuta świetlówka: seria nierównych błysków, potem światło stabilne.
  const ignite = async (el, offCls = 'off', onCls = '') => {
    const seq = [70, 50, 40, 260, 60, 30, 40, 500, 90, 40, 140]
    el.className = offCls
    for (let k = 0; k < seq.length; k++) {
      await wait(seq[k] * (0.6 + Math.random() * 0.8))
      el.className = k % 2 ? offCls : onCls
    }
    el.className = onCls
  }
  const neonLetters = (root) => $$('span', root)

  /* ---------- Sekwencja wejścia ---------- */
  const startHero = async () => {
    document.body.classList.add('go')
    if (reduce) return
    const iso = neonLetters($('.headline [data-neon]'))
    iso.forEach((s) => (s.className = 'off'))
    await wait(1100)
    await Promise.all(iso.map((s, i) => wait(i * 120).then(() => ignite(s))))
    iso.forEach(flickerForever)
    $('.w-linux').classList.add('breathe')
  }
  requestAnimationFrame(startHero)

  /* ---------- Plakat ISO / WSL: wjazd z boków i miganie świetlówki ---------- */
  const poster = $('[data-poster]')
  const tubes = $$('[data-tube]', poster)
  const brokenTube = (el) => {
    // Rzadkie, losowe zaniki – jak lampa, która jeszcze nie jest do końca sprawna.
    const loop = async () => {
      await wait(2500 + Math.random() * 6000)
      const n = 1 + Math.floor(Math.random() * 4)
      for (let k = 0; k < n; k++) { el.classList.add('off'); await wait(40 + Math.random() * 90); el.classList.remove('off'); await wait(50 + Math.random() * 120) }
      loop()
    }
    loop()
  }
  const io = new IntersectionObserver(async (entries) => {
    if (!entries.some((e) => e.isIntersecting)) return
    io.disconnect()
    poster.classList.add('in')
    if (reduce) return
    tubes.forEach((t) => t.classList.add('off'))
    await wait(1100)
    await Promise.all(tubes.map((t, i) => wait(i * 350).then(async () => {
      const seq = [60, 40, 300, 50, 30, 70, 600, 80, 40, 220, 50]
      for (let k = 0; k < seq.length; k++) { await wait(seq[k] * (0.6 + Math.random() * 0.8)); t.classList.toggle('off', k % 2 === 1); t.classList.toggle('dim', k === 5) }
      t.classList.remove('off', 'dim'); t.classList.add('lit')
    })))
    tubes.forEach(brokenTube)
  }, { threshold: 0.35 })
  io.observe(poster)

  // „Włącz Linux” zapala się dopiero po dojechaniu do sekcji.
  const late = $('[data-tube-late]')
  const lateLetters = neonLetters(late)
  if (!reduce) lateLetters.forEach((s) => (s.className = 'off'))
  const io2 = new IntersectionObserver(async (entries) => {
    if (!entries.some((e) => e.isIntersecting)) return
    io2.disconnect()
    if (reduce) return
    await Promise.all(lateLetters.map((s, i) => wait(i * 90).then(() => ignite(s))))
    lateLetters.forEach(flickerForever)
  }, { threshold: 0.5 })
  io2.observe(late)

  /* ---------- Drgająca struna ---------- */
  const p1 = $('#s1'), p2 = $('#s2')
  let pluck = 0
  const frame = (t) => {
    const s = t / 1000
    if (s - pluck > 3.2) pluck = s
    const age = s - pluck, amp = 58 * Math.exp(-age * 1.1) + 5
    let d1 = '', d2 = ''
    for (let x = 0; x <= 1248; x += 6) {
      const u = x / 1248, env = Math.sin(Math.PI * u)
      const y1 = 80 + amp * env * Math.sin(age * 38 + u * 9) * Math.sin(Math.PI * u * 2 + age * 3)
      const y2 = 80 + amp * 0.6 * env * Math.sin(age * 29 + u * 14 + 1)
      d1 += (x ? 'L' : 'M') + x + ' ' + y1.toFixed(1); d2 += (x ? 'L' : 'M') + x + ' ' + y2.toFixed(1)
    }
    p1.setAttribute('d', d1); p2.setAttribute('d', d2)
    requestAnimationFrame(frame)
  }
  if (reduce) p1.setAttribute('d', 'M0 80L1248 80'); else requestAnimationFrame(frame)

  /* ---------- Drżące linie gałązki ---------- */
  const turb = $('#turb'); let seed = 1
  if (!reduce) setInterval(() => { seed = (seed % 6) + 1; turb.setAttribute('seed', seed) }, 125)

  /* ---------- Wersja: zawsze najnowsze wydanie z GitHuba ---------- */
  const latestBase = `https://github.com/${REPO}/releases/latest/download/`
  $$('[data-dl="setup"]').forEach((a) => (a.href = latestBase + 'OMNITUX-Setup.exe'))
  $$('[data-dl="portable"]').forEach((a) => (a.href = latestBase + 'OMNITUX-portable.exe'))
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((rel) => { if (rel && rel.tag_name) $$('[data-ver]').forEach((el) => (el.textContent = rel.tag_name)) })
    .catch(() => { /* brak sieci: zostaje tekst domyślny */ })
})()
