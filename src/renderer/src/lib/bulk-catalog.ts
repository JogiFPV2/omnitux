import type { BulkItem } from '../../../shared/types'
import { tr } from './i18n'

/** Grupy listy masowej instalacji (kolejnosc jak na ekranie). "mine" = wlasne pozycje. */
export const BULK_GROUPS: { id: string; label: string }[] = [
  { id: 'base', label: tr('Podstawowe narzędzia') },
  { id: 'shell', label: tr('Terminal i powłoka') },
  { id: 'dev', label: tr('Programowanie') },
  { id: 'ai', label: tr('Narzędzia AI') },
  { id: 'containers', label: tr('Kontenery') },
  { id: 'db', label: tr('Bazy danych') },
  { id: 'net', label: tr('Sieć') },
  { id: 'media', label: tr('Multimedia') },
  { id: 'apps', label: tr('Aplikacje z oknami') },
  { id: 'mine', label: tr('Moje') }
]

const SCRIPT_DEPS = 'curl'

/**
 * Pozycje wbudowane. debian/arch: nazwy pakietow; "a|b" = pierwszy dostepny, "a?" = opcjonalny.
 * Gdy dystrybucja nie ma pakietu, pozycja jest pokazywana jako niedostepna.
 */
export const BULK_CATALOG: BulkItem[] = [
  // Podstawowe
  { id: 'git', group: 'base', name: 'Git', desc: tr('System kontroli wersji'), debian: 'git', arch: 'git' },
  { id: 'curl', group: 'base', name: 'curl, wget', desc: tr('Pobieranie plików z sieci'), debian: 'curl wget', arch: 'curl wget' },
  { id: 'archives', group: 'base', name: 'zip, unzip, 7-Zip', desc: tr('Archiwa'), debian: 'zip unzip 7zip|p7zip-full', arch: 'zip unzip 7zip|p7zip' },
  { id: 'build', group: 'base', name: tr('Kompilatory C/C++ i make'), desc: 'build-essential / base-devel', debian: 'build-essential', arch: 'base-devel' },
  { id: 'htop', group: 'base', name: 'htop', desc: tr('Podgląd procesów'), debian: 'htop', arch: 'htop' },
  { id: 'btop', group: 'base', name: 'btop', desc: tr('Podgląd procesów i zasobów'), debian: 'btop', arch: 'btop' },
  { id: 'jq', group: 'base', name: 'jq', desc: tr('Praca z JSON w terminalu'), debian: 'jq', arch: 'jq' },
  { id: 'tree', group: 'base', name: 'tree', desc: tr('Drzewo folderów'), debian: 'tree', arch: 'tree' },
  { id: 'rsync', group: 'base', name: 'rsync', desc: tr('Kopiowanie i synchronizacja plików'), debian: 'rsync', arch: 'rsync' },
  { id: 'ncdu', group: 'base', name: 'ncdu', desc: tr('Co zajmuje miejsce na dysku'), debian: 'ncdu', arch: 'ncdu' },
  { id: 'man', group: 'base', name: tr('Podręczniki man'), desc: 'man-db', debian: 'man-db manpages?', arch: 'man-db man-pages?' },

  // Terminal i powloka
  { id: 'zsh', group: 'shell', name: 'Zsh', desc: tr('Powłoka'), debian: 'zsh', arch: 'zsh' },
  { id: 'fish', group: 'shell', name: 'fish', desc: tr('Powłoka z podpowiedziami'), debian: 'fish', arch: 'fish' },
  { id: 'tmux', group: 'shell', name: 'tmux', desc: tr('Wiele terminali w jednym oknie'), debian: 'tmux', arch: 'tmux' },
  { id: 'neovim', group: 'shell', name: 'Neovim', desc: tr('Edytor tekstu'), debian: 'neovim', arch: 'neovim' },
  { id: 'micro', group: 'shell', name: 'micro', desc: tr('Prosty edytor tekstu'), debian: 'micro', arch: 'micro' },
  { id: 'fzf', group: 'shell', name: 'fzf', desc: tr('Szybkie wyszukiwanie'), debian: 'fzf', arch: 'fzf' },
  { id: 'ripgrep', group: 'shell', name: 'ripgrep', desc: tr('Szukanie tekstu w plikach'), debian: 'ripgrep', arch: 'ripgrep' },
  { id: 'fd', group: 'shell', name: 'fd', desc: tr('Szukanie plików'), debian: 'fd-find', arch: 'fd' },
  { id: 'bat', group: 'shell', name: 'bat', desc: tr('Podgląd plików z kolorami'), debian: 'bat', arch: 'bat' },
  { id: 'eza', group: 'shell', name: 'eza', desc: tr('Lepsze ls'), debian: 'eza', arch: 'eza' },
  { id: 'zoxide', group: 'shell', name: 'zoxide', desc: tr('Szybkie przechodzenie między folderami'), debian: 'zoxide', arch: 'zoxide' },
  { id: 'starship', group: 'shell', name: 'Starship', desc: tr('Ładny znak zachęty'), debian: 'starship', arch: 'starship' },
  { id: 'fastfetch', group: 'shell', name: 'fastfetch', desc: tr('Informacje o systemie'), debian: 'fastfetch', arch: 'fastfetch' },
  { id: 'lazygit', group: 'shell', name: 'lazygit', desc: tr('Git w terminalu'), debian: 'lazygit', arch: 'lazygit' },

  // Programowanie
  { id: 'python', group: 'dev', name: 'Python 3', desc: 'python, pip, venv', debian: 'python3 python3-pip python3-venv', arch: 'python python-pip' },
  { id: 'pipx', group: 'dev', name: 'pipx', desc: tr('Programy w Pythonie w osobnych środowiskach'), debian: 'pipx', arch: 'python-pipx' },
  {
    id: 'uv', group: 'dev', name: 'uv', desc: tr('Szybki menedżer pakietów Pythona'), deps: SCRIPT_DEPS,
    script: 'curl -LsSf https://astral.sh/uv/install.sh | sh', update: '"$HOME/.local/bin/uv" self update || uv self update', check: 'command -v uv || [ -x "$HOME/.local/bin/uv" ]'
  },
  { id: 'node', group: 'dev', name: 'Node.js', desc: 'node, npm', debian: 'nodejs npm', arch: 'nodejs npm' },
  {
    id: 'bun', group: 'dev', name: 'Bun', desc: tr('Szybkie środowisko JavaScript'), deps: 'curl unzip',
    script: 'curl -fsSL https://bun.sh/install | bash', update: '"$HOME/.bun/bin/bun" upgrade', check: 'command -v bun || [ -x "$HOME/.bun/bin/bun" ]'
  },
  {
    id: 'deno', group: 'dev', name: 'Deno', desc: tr('Środowisko JavaScript i TypeScript'), deps: 'curl unzip',
    script: 'curl -fsSL https://deno.land/install.sh | sh -s -- -y', update: '"$HOME/.deno/bin/deno" upgrade', check: 'command -v deno || [ -x "$HOME/.deno/bin/deno" ]'
  },
  { id: 'go', group: 'dev', name: 'Go', desc: tr('Język Go'), debian: 'golang-go', arch: 'go' },
  {
    id: 'rust', group: 'dev', name: 'Rust (rustup)', desc: tr('Język Rust z oficjalnego instalatora'), deps: SCRIPT_DEPS,
    script: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y", update: '"$HOME/.cargo/bin/rustup" update', check: 'command -v rustc || [ -x "$HOME/.cargo/bin/rustc" ]'
  },
  { id: 'java', group: 'dev', name: 'Java (OpenJDK)', desc: tr('Java do programowania'), debian: 'default-jdk', arch: 'jdk-openjdk' },
  { id: 'dotnet', group: 'dev', name: '.NET SDK', desc: 'C#, F#', debian: 'dotnet-sdk-10.0|dotnet-sdk-8.0', arch: 'dotnet-sdk' },
  { id: 'php', group: 'dev', name: 'PHP', desc: tr('Język PHP'), debian: 'php-cli', arch: 'php' },
  { id: 'ruby', group: 'dev', name: 'Ruby', desc: tr('Język Ruby'), debian: 'ruby-full', arch: 'ruby' },
  { id: 'cmake', group: 'dev', name: 'CMake', desc: tr('Budowanie projektów C/C++'), debian: 'cmake', arch: 'cmake' },
  { id: 'clang', group: 'dev', name: 'Clang', desc: tr('Kompilator LLVM'), debian: 'clang', arch: 'clang' },
  { id: 'gh', group: 'dev', name: 'GitHub CLI', desc: 'gh', debian: 'gh', arch: 'github-cli' },

  // AI
  { id: 'claude', group: 'ai', name: 'Claude Code', desc: 'Anthropic', npm: '@anthropic-ai/claude-code' },
  { id: 'codex', group: 'ai', name: 'Codex CLI', desc: 'OpenAI', npm: '@openai/codex' },
  { id: 'gemini', group: 'ai', name: 'Gemini CLI', desc: 'Google', npm: '@google/gemini-cli' },
  { id: 'copilot', group: 'ai', name: 'GitHub Copilot CLI', desc: 'GitHub', npm: '@github/copilot' },
  { id: 'opencode', group: 'ai', name: 'OpenCode', desc: tr('Asystent kodu w terminalu'), npm: 'opencode-ai' },
  { id: 'qwen', group: 'ai', name: 'Qwen Code', desc: 'Alibaba', npm: '@qwen-code/qwen-code' },
  {
    id: 'ollama', group: 'ai', name: 'Ollama', desc: tr('Lokalne modele językowe'), deps: 'curl zstd?', root: true,
    script: 'curl -fsSL https://ollama.com/install.sh | sh', check: 'command -v ollama'
  },

  // Kontenery
  {
    id: 'docker', group: 'containers', name: 'Docker', desc: tr('Silnik kontenerów i Compose'), debian: 'docker.io docker-compose-v2|docker-compose?', arch: 'docker docker-compose',
    post: '[ "$OMNITUX_USER" != root ] && usermod -aG docker "$OMNITUX_USER"; systemctl enable --now docker 2>/dev/null || true'
  },
  { id: 'podman', group: 'containers', name: 'Podman', desc: tr('Kontenery bez demona'), debian: 'podman', arch: 'podman' },
  { id: 'distrobox', group: 'containers', name: 'Distrobox', desc: tr('Inne dystrybucje w kontenerach'), debian: 'distrobox', arch: 'distrobox' },
  { id: 'kubectl', group: 'containers', name: 'kubectl', desc: 'Kubernetes', arch: 'kubectl' },

  // Bazy danych
  { id: 'postgres', group: 'db', name: 'PostgreSQL', desc: tr('Serwer bazy danych'), debian: 'postgresql', arch: 'postgresql' },
  { id: 'mariadb', group: 'db', name: 'MariaDB', desc: tr('Serwer bazy danych (MySQL)'), debian: 'mariadb-server', arch: 'mariadb' },
  { id: 'redis', group: 'db', name: 'Redis / Valkey', desc: tr('Baza klucz-wartość w pamięci'), debian: 'redis-server|valkey-server', arch: 'valkey' },
  { id: 'sqlite', group: 'db', name: 'SQLite', desc: tr('Baza w jednym pliku'), debian: 'sqlite3', arch: 'sqlite' },

  // Siec
  { id: 'ssh', group: 'net', name: 'OpenSSH', desc: tr('Klient i serwer SSH'), debian: 'openssh-client openssh-server', arch: 'openssh' },
  { id: 'nmap', group: 'net', name: 'nmap', desc: tr('Skaner sieci'), debian: 'nmap', arch: 'nmap' },
  { id: 'nettools', group: 'net', name: 'net-tools', desc: 'ifconfig, netstat', debian: 'net-tools', arch: 'net-tools' },
  { id: 'dns', group: 'net', name: 'dig, nslookup', desc: tr('Narzędzia DNS'), debian: 'bind9-dnsutils|dnsutils', arch: 'bind' },
  { id: 'trace', group: 'net', name: 'traceroute, mtr', desc: tr('Śledzenie trasy pakietów'), debian: 'traceroute mtr-tiny', arch: 'traceroute mtr' },
  { id: 'iperf', group: 'net', name: 'iperf3', desc: tr('Test prędkości sieci'), debian: 'iperf3', arch: 'iperf3' },
  { id: 'tcpdump', group: 'net', name: 'tcpdump', desc: tr('Podgląd ruchu sieciowego'), debian: 'tcpdump', arch: 'tcpdump' },
  { id: 'wireguard', group: 'net', name: 'WireGuard', desc: tr('Narzędzia VPN'), debian: 'wireguard-tools', arch: 'wireguard-tools' },
  { id: 'whois', group: 'net', name: 'whois', desc: tr('Informacje o domenach'), debian: 'whois', arch: 'whois' },

  // Multimedia
  { id: 'ffmpeg', group: 'media', name: 'FFmpeg', desc: tr('Konwersja audio i wideo'), debian: 'ffmpeg', arch: 'ffmpeg' },
  { id: 'imagemagick', group: 'media', name: 'ImageMagick', desc: tr('Obróbka obrazów w terminalu'), debian: 'imagemagick', arch: 'imagemagick' },
  { id: 'ytdlp', group: 'media', name: 'yt-dlp', desc: tr('Pobieranie wideo'), debian: 'yt-dlp', arch: 'yt-dlp' },
  { id: 'mpv', group: 'media', name: 'mpv', desc: tr('Odtwarzacz wideo'), debian: 'mpv', arch: 'mpv' },

  // Aplikacje z oknami (WSLg)
  { id: 'vlc', group: 'apps', name: 'VLC', desc: tr('Odtwarzacz multimediów'), debian: 'vlc', arch: 'vlc' },
  { id: 'gimp', group: 'apps', name: 'GIMP', desc: tr('Edytor grafiki'), debian: 'gimp', arch: 'gimp' },
  { id: 'inkscape', group: 'apps', name: 'Inkscape', desc: tr('Grafika wektorowa'), debian: 'inkscape', arch: 'inkscape' },
  { id: 'krita', group: 'apps', name: 'Krita', desc: tr('Malowanie cyfrowe'), debian: 'krita', arch: 'krita' },
  { id: 'libreoffice', group: 'apps', name: 'LibreOffice', desc: tr('Pakiet biurowy'), debian: 'libreoffice', arch: 'libreoffice-fresh' },
  { id: 'kdenlive', group: 'apps', name: 'Kdenlive', desc: tr('Edytor wideo'), debian: 'kdenlive', arch: 'kdenlive' },
  { id: 'audacity', group: 'apps', name: 'Audacity', desc: tr('Edytor dźwięku'), debian: 'audacity', arch: 'audacity' },
  { id: 'obs', group: 'apps', name: 'OBS Studio', desc: tr('Nagrywanie ekranu'), debian: 'obs-studio', arch: 'obs-studio' },
  { id: 'meld', group: 'apps', name: 'Meld', desc: tr('Porównywanie plików'), debian: 'meld', arch: 'meld' },
  { id: 'filezilla', group: 'apps', name: 'FileZilla', desc: tr('Klient FTP'), debian: 'filezilla', arch: 'filezilla' },
  { id: 'code', group: 'apps', name: 'Code - OSS', desc: tr('Edytor kodu (wersja otwarta VS Code)'), arch: 'code' }
]

/**
 * Tworzy wlasna pozycje z komendy albo linku.
 * Komenda zaczynajaca sie od "sudo " uruchamia sie jako root (bez sudo).
 */
export function customItem(name: string, value: string, check: string): BulkItem {
  const v = value.trim()
  const id = `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const base = { id, name: name.trim() || v.slice(0, 40), group: 'mine', custom: true, check: check.trim() ? `command -v ${check.trim().replace(/[^A-Za-z0-9._+-]/g, '')}` : undefined }
  if (/^https?:\/\/\S+$/i.test(v)) return { ...base, url: v, deps: 'curl', desc: v }
  // "sudo" w srodku komendy prosilby o haslo bez terminala, wiec cala komenda idzie jako root.
  const root = /(^|[;&|(]\s*|\s)sudo\s/.test(v)
  return { ...base, script: root ? v.replace(/(^|[;&|(]\s*|\s)sudo\s+/g, '$1') : v, root, desc: v }
}
