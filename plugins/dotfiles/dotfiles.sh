# Dotfiles z repozytorium git: pobranie, linkowanie do katalogu domowego, wysylanie zmian.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
R="${OMNITUX_SET_DIR:-~/.dotfiles}"; R="${R/#\~/$HOME}"
URL="$OMNITUX_SET_REPO"
BR="${OMNITUX_SET_BRANCH:-main}"
BK="$HOME/.dotfiles-backup/$(date +%Y%m%d-%H%M%S)"
IGN=" .git .github README.md README LICENSE install.sh bootstrap.sh setup.sh .gitignore .gitmodules .DS_Store "
[ -n "$OMNITUX_SET_IGNORE" ] && IGN="$IGN $(printf '%s' "$OMNITUX_SET_IGNORE" | tr ',' ' ') "

need_git() { have git || die "Brak git. Zainstaluj pakiet git."; }
need_repo() { [ -d "$R/.git" ] || die "Brak repozytorium w $R. Użyj akcji „Pobierz”."; }
# Pliki z repo (sciezki wzgledne, bez ignorowanych w korzeniu). Foldery nie sa linkowane w calosci,
# tylko pliki w nich, zeby nie zastapic np. calego ~/.config.
items() {
  (cd "$R" && find . -mindepth 1 \( -name .git -prune \) -o \( -type f -o -type l \) -print | sed 's#^\./##' | sort) | while IFS= read -r p; do
    top="${p%%/*}"; case "$IGN" in *" $top "*) continue ;; esac; echo "$p"
  done | head -n 500
}
state_of() {
  t="$HOME/$1"
  if [ -L "$t" ] && [ "$(readlink -f "$t")" = "$(readlink -f "$R/$1")" ]; then echo połączony
  elif [ -e "$t" ] || [ -L "$t" ]; then echo konflikt
  else echo brak; fi
}
link_one() {
  b="$1"; t="$HOME/$b"
  [ "$(state_of "$b")" = połączony ] && { echo "= $b"; return; }
  mkdir -p "$(dirname "$t")"
  if [ -e "$t" ] || [ -L "$t" ]; then mkdir -p "$BK/$(dirname "$b")" && mv "$t" "$BK/$b" && echo "  kopia starego $b → $BK"; fi
  ln -s "$R/$b" "$t" && echo "+ $b"
}

case "$OMNITUX_ACTION" in
  list)
    [ -d "$R/.git" ] || exit 0
    method="${OMNITUX_SET_METHOD:-symlink}"
    if [ "$method" = script ]; then
      git -C "$R" status --short --branch | head -n 50 | while IFS= read -r l; do printf '{"name":"%s","state":"git","info":""}\n' "$(esc "$l")"; done
      exit 0
    fi
    items | while IFS= read -r b; do
      ch=$(git -C "$R" status --porcelain -- "$b" | head -n1 | cut -c1-2 | tr -d ' ')
      case "$ch" in M) ch=zmieniony ;; '??') ch=nowy ;; D) ch=usunięty ;; esac
      printf '{"name":"%s","state":"%s","git":"%s"}\n' "$(esc "$b")" "$(state_of "$b")" "$(esc "$ch")"
    done
    ;;
  clone)
    need_git
    if [ -d "$R/.git" ]; then
      git -C "$R" pull --ff-only || die "git pull nie powiódł się (lokalne zmiany?)."
    else
      [ -n "$URL" ] || die "Wpisz adres repozytorium w ustawieniach pluginu."
      git clone --branch "$BR" "$URL" "$R" || git clone "$URL" "$R" || die "git clone nie powiódł się. Prywatne repo wymaga klucza SSH (plugin Klucze SSH) albo tokenu w adresie."
    fi
    git -C "$R" submodule update --init --recursive 2>/dev/null
    git -C "$R" log -1 --format='Ostatni commit: %h %s (%cr)'
    ;;
  apply)
    need_repo
    case "${OMNITUX_SET_METHOD:-symlink}" in
      symlink) items | while IFS= read -r b; do link_one "$b"; done ;;
      stow) have stow || die "Brak GNU stow (sudo apt install stow)."; cd "$R" && for d in */; do stow -v -t "$HOME" "${d%/}"; done ;;
      script)
        for s in install.sh bootstrap.sh setup.sh; do [ -f "$R/$s" ] && { echo ">>> $s"; cd "$R" && bash "./$s"; exit $?; }; done
        die "Brak install.sh / bootstrap.sh / setup.sh w repozytorium." ;;
    esac
    echo "Gotowe."
    ;;
  link) need_repo; link_one "$OMNITUX_ROW_NAME" ;;
  unlink)
    t="$HOME/$OMNITUX_ROW_NAME"
    [ -L "$t" ] || die "$OMNITUX_ROW_NAME nie jest linkiem."
    rm "$t" && cp -a "$R/$OMNITUX_ROW_NAME" "$t" && echo "Zamieniono link na zwykłą kopię: $t"
    ;;
  diff) need_repo; git -C "$R" --no-pager diff --stat; git -C "$R" --no-pager diff -- "${OMNITUX_ROW_NAME:-.}" | head -n 300 ;;
  push)
    need_git; need_repo
    git -C "$R" add -A
    git -C "$R" -c user.name="${OMNITUX_SET_GITNAME:-$(git config --get user.name || whoami)}" -c user.email="${OMNITUX_SET_GITEMAIL:-$(git config --get user.email || echo "$(whoami)@localhost")}" \
      commit -m "${OMNITUX_INPUT:-Aktualizacja dotfiles}" || echo "Brak zmian do zapisania."
    git -C "$R" push || die "git push nie powiódł się (brak uprawnień do repozytorium?)."
    ;;
  adopt)
    # Przenosi plik z $HOME do repo i zostawia w jego miejscu link.
    need_repo
    f="$OMNITUX_INPUT"; f="${f#\~/}"; f="${f#"$HOME"/}"
    [ -e "$HOME/$f" ] || die "Nie ma pliku ~/$f"
    [ -f "$HOME/$f" ] || die "Podaj plik (nie folder), np. .bashrc albo .config/starship.toml"
    [ -e "$R/$f" ] && die "W repozytorium już jest $f"
    mkdir -p "$(dirname "$R/$f")" && mv "$HOME/$f" "$R/$f" && ln -s "$R/$f" "$HOME/$f" && echo "Dodano ~/$f do dotfiles. Wyślij zmiany akcją „Wyślij zmiany”."
    ;;
  status) need_repo; git -C "$R" status; git -C "$R" log --oneline -5 ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
