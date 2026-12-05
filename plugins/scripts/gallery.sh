# Galeria gotowych skryptow + Twoje skrypty z folderu w Linuksie. Dziala jako root.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
export DEBIAN_FRONTEND=noninteractive
U=$(awk -F= '/^[[:space:]]*default[[:space:]]*=/{gsub(/[[:space:]]/,"",$2); print $2; exit}' /etc/wsl.conf 2>/dev/null)
[ -n "$U" ] || U=$(getent passwd 1000 | cut -d: -f1)
H=$(getent passwd "$U" 2>/dev/null | cut -d: -f6)
UD="${OMNITUX_SET_USERDIR:-~/omnitux-skrypty}"; UD="${UD/#\~/$H}"
as_user() { [ -n "$U" ] || die "Brak zwykłego użytkownika."; runuser -u "$U" -- env HOME="$H" USER="$U" bash -c "$1"; }
pkg() {
  if have apt-get; then apt-get update -qq && apt-get install -y "$@"
  elif have pacman; then pacman -Sy --noconfirm --needed "$@"
  elif have dnf; then dnf install -y "$@"
  else die "Nieznany menedżer pakietów."; fi
}

# ---------- gotowe skrypty: id|kategoria|kto|nazwa|opis ----------
CATALOG='update|System|root|Aktualizacja systemu|Pobiera i instaluje aktualizacje pakietów.
cleanup|System|root|Sprzątanie|Czyści cache pakietów, stare logi i pliki tymczasowe.
build-tools|Programowanie|root|Narzędzia kompilacji|build-essential / base-devel, git, curl, wget, unzip.
git-config|Programowanie|user|Konfiguracja git|Imię, e-mail i hasła z Windows (Git Credential Manager).
gh-cli|Programowanie|root|GitHub CLI|Instaluje polecenie gh.
npm-global|Programowanie|user|npm -g bez sudo|Globalne pakiety npm w ~/.npm-global.
timezone|System|root|Strefa czasowa|Ustawia strefę czasową z ustawień pluginu.
locale-pl|System|root|Język polski|Locale pl_PL.UTF-8 (daty, sortowanie, polskie znaki).
systemd|System|root|Włącz systemd|Dopisuje systemd=true do /etc/wsl.conf.
wslu|System|root|Linki w przeglądarce Windows|wslu: polecenie wslview otwiera linki i pliki w Windows.
sudo-nopasswd|System|root|sudo bez hasła|Twój użytkownik nie musi wpisywać hasła przy sudo.
dns-fix|Sieć|root|Stały DNS|Własne serwery DNS zamiast automatycznych (gdy internet w WSL nie działa).
disk-usage|Diagnostyka|user|Co zajmuje miejsce|20 największych folderów w katalogu domowym.
sysinfo|Diagnostyka|user|Informacje o systemie|System, jądro, pamięć, dysk, sieć.'

s_update() {
  if have apt-get; then apt-get update && apt-get -y upgrade && apt-get -y autoremove
  elif have pacman; then pacman -Syu --noconfirm
  elif have dnf; then dnf -y upgrade; fi
}
s_cleanup() {
  before=$(df -k / | awk 'NR==2{print $3}')
  if have apt-get; then apt-get -y autoremove; apt-get clean; fi
  if have pacman; then pacman -Scc --noconfirm 2>/dev/null || yes | pacman -Scc; fi
  have journalctl && journalctl --vacuum-time=7d
  find /tmp -mindepth 1 -mtime +7 -delete 2>/dev/null
  [ -n "$H" ] && rm -rf "$H/.cache/pip" "$H/.cache/thumbnails" 2>/dev/null
  after=$(df -k / | awk 'NR==2{print $3}')
  echo "Odzyskano: $(( (before - after) / 1024 )) MB"
}
s_build_tools() {
  if have apt-get; then pkg build-essential git curl wget unzip zip ca-certificates pkg-config
  elif have pacman; then pkg base-devel git curl wget unzip zip
  else pkg gcc make git curl wget unzip; fi
}
s_git_config() {
  have git || pkg git
  [ -n "$OMNITUX_SET_GITNAME" ] && as_user "git config --global user.name \"\$OMNITUX_SET_GITNAME\""
  [ -n "$OMNITUX_SET_GITEMAIL" ] && as_user "git config --global user.email \"\$OMNITUX_SET_GITEMAIL\""
  as_user 'git config --global init.defaultBranch main; git config --global pull.rebase false'
  gcm=""
  for p in "/mnt/c/Program Files/Git/mingw64/bin/git-credential-manager.exe" "/mnt/c/Program Files/Git/mingw64/libexec/git-core/git-credential-manager.exe"; do [ -f "$p" ] && gcm="$p" && break; done
  if [ -n "$gcm" ]; then as_user "git config --global credential.helper \"$(printf '%s' "$gcm" | sed 's/ /\\\\ /g')\"" && echo "Hasła do git: Git Credential Manager z Windows."
  else echo "Nie znalazłem Git for Windows, więc logowanie do git zostaje bez zmian."; fi
  as_user 'git config --global --list'
}
s_gh_cli() {
  if have pacman; then pkg github-cli
  elif have apt-get; then
    have curl || pkg curl
    mkdir -p -m 755 /etc/apt/keyrings
    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
    chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list
    pkg gh
  else pkg gh; fi
  gh --version | head -n1
  echo "Zaloguj się w terminalu: gh auth login"
}
s_npm_global() {
  as_user 'command -v npm >/dev/null || { echo "Brak npm. Zainstaluj Node (plugin Środowiska programistyczne)."; exit 1; }
    mkdir -p "$HOME/.npm-global" && npm config set prefix "$HOME/.npm-global" &&
    { grep -q npm-global "$HOME/.bashrc" || echo "export PATH=\"\$HOME/.npm-global/bin:\$PATH\" # OMNITUX" >> "$HOME/.bashrc"; } &&
    echo "Gotowe. npm -g instaluje teraz do ~/.npm-global."'
}
s_timezone() {
  tz="${OMNITUX_SET_TIMEZONE:-Europe/Warsaw}"
  [ -f "/usr/share/zoneinfo/$tz" ] || { have apt-get && pkg tzdata; }
  [ -f "/usr/share/zoneinfo/$tz" ] || die "Nieznana strefa: $tz"
  ln -sf "/usr/share/zoneinfo/$tz" /etc/localtime && echo "$tz" > /etc/timezone
  echo "Strefa czasowa: $tz, teraz: $(date)"
}
s_locale_pl() {
  if have apt-get; then
    pkg locales
    sed -i 's/^# *pl_PL.UTF-8/pl_PL.UTF-8/' /etc/locale.gen; grep -q '^pl_PL.UTF-8' /etc/locale.gen || echo 'pl_PL.UTF-8 UTF-8' >> /etc/locale.gen
    locale-gen && update-locale LANG=pl_PL.UTF-8
  else
    sed -i 's/^#pl_PL.UTF-8/pl_PL.UTF-8/' /etc/locale.gen && locale-gen && echo 'LANG=pl_PL.UTF-8' > /etc/locale.conf
  fi
  echo "Gotowe. Działa po ponownym uruchomieniu dystrybucji."
}
s_systemd() {
  f=/etc/wsl.conf; touch "$f"
  if grep -Eq '^[[:space:]]*systemd[[:space:]]*=' "$f"; then sed -i -E 's/^[[:space:]]*systemd[[:space:]]*=.*/systemd=true/' "$f"
  elif grep -q '^\[boot\]' "$f"; then sed -i '/^\[boot\]/a systemd=true' "$f"
  else printf '\n[boot]\nsystemd=true\n' >> "$f"; fi
  cat "$f"; echo; echo "Działa po ponownym uruchomieniu dystrybucji."
}
s_wslu() {
  if have apt-get; then pkg wslu || { have add-apt-repository && add-apt-repository -y ppa:wslutilities/wslu && pkg wslu; }
  elif have pacman; then echo "W Arch wslu jest w AUR (yay -S wslu)."; return 1
  else pkg wslu; fi
  as_user 'grep -q "BROWSER=wslview" "$HOME/.bashrc" || echo "export BROWSER=wslview # OMNITUX" >> "$HOME/.bashrc"'
  echo "Linki z Linuksa otworzą się w przeglądarce Windows."
}
s_sudo_nopasswd() {
  [ -n "$U" ] || die "Brak zwykłego użytkownika."
  have sudo || pkg sudo
  echo "$U ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-omnitux-$U" && chmod 440 "/etc/sudoers.d/90-omnitux-$U"
  visudo -cf "/etc/sudoers.d/90-omnitux-$U" && echo "$U używa sudo bez hasła. Cofnięcie: rm /etc/sudoers.d/90-omnitux-$U"
}
s_dns_fix() {
  dns="${OMNITUX_SET_DNS:-1.1.1.1 8.8.8.8}"
  f=/etc/wsl.conf; touch "$f"
  if grep -Eq '^[[:space:]]*generateResolvConf' "$f"; then sed -i -E 's/^[[:space:]]*generateResolvConf.*/generateResolvConf = false/' "$f"
  elif grep -q '^\[network\]' "$f"; then sed -i '/^\[network\]/a generateResolvConf = false' "$f"
  else printf '\n[network]\ngenerateResolvConf = false\n' >> "$f"; fi
  rm -f /etc/resolv.conf
  for d in $(printf '%s' "$dns" | tr ',' ' '); do echo "nameserver $d"; done > /etc/resolv.conf
  cat /etc/resolv.conf
  getent hosts github.com >/dev/null && echo "DNS działa." || echo "Uwaga: github.com nadal się nie rozwiązuje."
}
s_disk_usage() { as_user 'cd "$HOME" && du -xh --max-depth=2 . 2>/dev/null | sort -rh | head -n 20'; df -h /; }
s_sysinfo() {
  . /etc/os-release 2>/dev/null; echo "System:  ${PRETTY_NAME:-?}"
  echo "Jądro:   $(uname -r)"
  echo "CPU:     $(nproc) rdzeni"
  free -h | awk 'NR==2{print "RAM:     " $3 " / " $2}'
  df -h / | awk 'NR==2{print "Dysk:    " $3 " / " $2 " (" $5 ")"}'
  echo "IP:      $(hostname -I 2>/dev/null)"
  echo "Użytk.:  $U"
  echo "systemd: $( [ "$(ps -p 1 -o comm=)" = systemd ] && echo tak || echo nie)"
}

ID="$OMNITUX_ROW_ID"
case "$ID" in user:*/*|user:.*) die "Zła nazwa pliku." ;; esac
case "$OMNITUX_ACTION" in
  list)
    printf '%s\n' "$CATALOG" | while IFS='|' read -r id cat who name desc; do
      printf '{"id":"%s","category":"%s","who":"%s","name":"%s","description":"%s"}\n' "$id" "$cat" "$who" "$(esc "$name")" "$(esc "$desc")"
    done
    if [ -d "$UD" ]; then
      for f in "$UD"/*.sh; do
        [ -f "$f" ] || continue
        b=$(basename "$f"); who=user; head -n 5 "$f" | grep -q 'omnitux: *root' && who=root
        d=$(sed -n '2,5{s/^# *//p}' "$f" | grep -v -i 'omnitux:' | head -n1)
        printf '{"id":"user:%s","category":"Moje","who":"%s","name":"%s","description":"%s"}\n' "$(esc "$b")" "$who" "$(esc "$b")" "$(esc "$d")"
      done
    fi
    ;;
  run)
    case "$ID" in
      user:*)
        f="$UD/${ID#user:}"; [ -f "$f" ] || die "Nie ma pliku $f"
        if head -n 5 "$f" | grep -q 'omnitux: *root'; then bash "$f"; else runuser -u "$U" -- env HOME="$H" USER="$U" bash "$f"; fi ;;
      *)
        fn="s_$(printf '%s' "$ID" | tr '-' '_')"
        type "$fn" >/dev/null 2>&1 || die "Nieznany skrypt: $ID"
        "$fn" ;;
    esac ;;
  show)
    case "$ID" in
      user:*) cat "$UD/${ID#user:}" ;;
      *) type "s_$(printf '%s' "$ID" | tr '-' '_')" | tail -n +2 ;;
    esac ;;
  folder)
    [ -n "$U" ] || die "Brak zwykłego użytkownika."
    runuser -u "$U" -- mkdir -p "$UD"
    w=$(wslpath -w "$UD")
    (cd /mnt/c 2>/dev/null; explorer.exe "$w") ; echo "Folder: $UD ($w)"
    echo "Wrzuć tam pliki .sh. W 2. linii dodaj opis (# Opis). Linia '# omnitux: root' uruchamia skrypt jako root."
    ;;
  new)
    n="$OMNITUX_INPUT"; printf '%s' "$n" | grep -Eq '^[A-Za-z0-9._-]+$' || die "Nazwa: litery, cyfry, „.”, „-”, „_”."
    case "$n" in *.sh) ;; *) n="$n.sh" ;; esac
    runuser -u "$U" -- mkdir -p "$UD"
    [ -e "$UD/$n" ] && die "Plik $n już istnieje."
    printf '#!/usr/bin/env bash\n# Opis skryptu\n# omnitux: user   (zmień na root, aby uruchamiać jako root)\nset -e\n\necho "Cześć z $0"\n' > "$UD/$n"
    chown "$U": "$UD/$n"; chmod +x "$UD/$n"
    echo "Utworzono $UD/$n ($(wslpath -w "$UD/$n"))"
    ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
