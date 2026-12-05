# Powloka: zsh, oh-my-zsh, starship, wtyczki zsh, fzf. Dziala jako root; rzeczy uzytkownika robi jako uzytkownik.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
export DEBIAN_FRONTEND=noninteractive
# Domyslny uzytkownik dystrybucji: z /etc/wsl.conf, inaczej UID 1000.
U=$(awk -F= '/^[[:space:]]*default[[:space:]]*=/{gsub(/[[:space:]]/,"",$2); print $2; exit}' /etc/wsl.conf 2>/dev/null)
[ -n "$U" ] || U=$(getent passwd 1000 | cut -d: -f1)
[ -n "$U" ] || die "Nie znalazłem zwykłego użytkownika w tej dystrybucji."
H=$(getent passwd "$U" | cut -d: -f6)
as_user() { runuser -u "$U" -- env HOME="$H" USER="$U" PATH="$H/.local/bin:$PATH" bash -c "$1"; }
pkg() {
  if have apt-get; then apt-get update -qq && apt-get install -y "$@"
  elif have pacman; then pacman -Sy --noconfirm --needed "$@"
  elif have dnf; then dnf install -y "$@"
  else die "Nieznany menedżer pakietów."; fi
}
ZC="$H/.oh-my-zsh/custom"
MARK="# OMNITUX shell"
rc_line() { # rc_line plik linia
  [ -f "$1" ] || as_user "touch '$1'"
  grep -qF "$2" "$1" || printf '%s %s\n' "$2" "$MARK" >> "$1"
}
cur_shell() { getent passwd "$U" | cut -d: -f7; }
v() { "$@" 2>/dev/null | head -n1 | grep -Eo '[0-9]+(\.[0-9]+)+' | head -n1; }
row() { printf '{"id":"%s","name":"%s","status":"%s","info":"%s"}\n' "$1" "$2" "$3" "$4"; }
yes_no() { if [ -n "$1" ]; then echo zainstalowany; else echo brak; fi; }

PRESET="${OMNITUX_SET_STARSHIPPRESET:-}"
case "$PRESET" in *[!a-z-]*) die "Zła nazwa motywu starship." ;; esac
case "${OMNITUX_SET_OMZTHEME:-}" in *[!A-Za-z0-9_.-]*) die "Zła nazwa motywu oh-my-zsh." ;; esac

install_one() {
  I="$1"
    case "$I" in
      zsh) pkg zsh && zsh --version ;;
      omz)
        have zsh || pkg zsh; have git || pkg git; have curl || pkg curl
        [ -d "$H/.oh-my-zsh" ] && { echo "oh-my-zsh już jest."; exit 0; }
        as_user 'RUNZSH=no CHSH=no KEEP_ZSHRC=yes sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)" "" --unattended' || exit 1
        [ -f "$H/.zshrc" ] && grep -q 'oh-my-zsh.sh' "$H/.zshrc" || as_user "cp '$H/.oh-my-zsh/templates/zshrc.zsh-template' '$H/.zshrc'"
        sed -i -E "s/^ZSH_THEME=.*/ZSH_THEME=\"${OMNITUX_SET_OMZTHEME:-robbyrussell}\"/" "$H/.zshrc"
        echo "oh-my-zsh zainstalowany."
        ;;
      starship)
        have curl || pkg curl
        as_user 'mkdir -p "$HOME/.local/bin" && curl -fsSL https://starship.rs/install.sh | sh -s -- -y -b "$HOME/.local/bin"' || exit 1
        rc_line "$H/.bashrc" 'eval "$(starship init bash)"'
        [ -f "$H/.zshrc" ] && rc_line "$H/.zshrc" 'eval "$(starship init zsh)"'
        p="$PRESET"
        [ -n "$p" ] && as_user "mkdir -p \"\$HOME/.config\" && \"\$HOME/.local/bin/starship\" preset '$p' -o \"\$HOME/.config/starship.toml\"" && echo "Motyw starship: $p"
        echo "Uwaga: wiele motywów potrzebuje czcionki Nerd Font w terminalu Windows."
        ;;
      autosuggest|highlight)
        [ -d "$H/.oh-my-zsh" ] || die "Najpierw zainstaluj oh-my-zsh."
        have git || pkg git
        n=zsh-autosuggestions; url=https://github.com/zsh-users/zsh-autosuggestions
        [ "$I" = highlight ] && { n=zsh-syntax-highlighting; url=https://github.com/zsh-users/zsh-syntax-highlighting; }
        [ -d "$ZC/plugins/$n" ] || as_user "git clone --depth 1 $url '$ZC/plugins/$n'" || exit 1
        grep -Eq "^plugins=\(.*\b$n\b" "$H/.zshrc" || sed -i -E "s/^plugins=\((.*)\)/plugins=(\1 $n)/" "$H/.zshrc"
        grep -E '^plugins=' "$H/.zshrc"
        ;;
      fzf) pkg fzf && { rc_line "$H/.bashrc" 'eval "$(fzf --bash 2>/dev/null)"'; [ -f "$H/.zshrc" ] && rc_line "$H/.zshrc" 'source <(fzf --zsh 2>/dev/null)'; true; } ;;
      bash) echo "bash jest zawsze zainstalowany." ;;
    esac
}

I="$OMNITUX_ROW_ID"
case "$OMNITUX_ACTION" in
  list)
    row zsh "zsh" "$(yes_no "$(v zsh --version)")" "$(v zsh --version)$( [ "$(basename "$(cur_shell)")" = zsh ] && echo ' · domyślna')"
    row omz "oh-my-zsh" "$(yes_no "$( [ -d "$H/.oh-my-zsh" ] && echo x)")" "motyw: ${OMNITUX_SET_OMZTHEME:-robbyrussell}"
    row starship "starship" "$(yes_no "$( [ -x "$H/.local/bin/starship" ] || have starship && echo x)")" "$(v "$H/.local/bin/starship" --version || v starship --version)"
    row autosuggest "zsh-autosuggestions" "$(yes_no "$( [ -d "$ZC/plugins/zsh-autosuggestions" ] && echo x)")" "podpowiedzi z historii"
    row highlight "zsh-syntax-highlighting" "$(yes_no "$( [ -d "$ZC/plugins/zsh-syntax-highlighting" ] && echo x)")" "kolorowanie poleceń"
    row fzf "fzf" "$(yes_no "$(v fzf --version)")" "Ctrl+R: szukanie w historii"
    row bash "bash" "zainstalowany" "$(v bash --version)$( [ "$(basename "$(cur_shell)")" = bash ] && echo ' · domyślna')"
    ;;
  install) install_one "$I" ;;
  default)
    case "$I" in
      zsh|omz) have zsh || die "Najpierw zainstaluj zsh."; chsh -s "$(command -v zsh)" "$U" ;;
      bash) chsh -s "$(command -v bash)" "$U" ;;
      *) die "Domyślną powłoką może być tylko zsh albo bash." ;;
    esac && echo "Domyślna powłoka $U: $(cur_shell). Działa w nowych terminalach." ;;
  uninstall)
    case "$I" in
      zsh) [ "$(basename "$(cur_shell)")" = zsh ] && chsh -s "$(command -v bash)" "$U"; if have apt-get; then apt-get purge -y zsh; else pacman -Rns --noconfirm zsh; fi ;;
      omz) rm -rf "$H/.oh-my-zsh" && echo "Usunięto ~/.oh-my-zsh (plik .zshrc zostaje)." ;;
      starship) rm -f "$H/.local/bin/starship"; sed -i '/starship init/d' "$H/.bashrc" "$H/.zshrc" 2>/dev/null; echo "Usunięto starship." ;;
      autosuggest|highlight)
        n=zsh-autosuggestions; [ "$I" = highlight ] && n=zsh-syntax-highlighting
        rm -rf "${ZC:?}/plugins/$n"; sed -i -E "s/ $n\b//" "$H/.zshrc"; echo "Usunięto $n." ;;
      fzf) sed -i '/fzf --/d' "$H/.bashrc" "$H/.zshrc" 2>/dev/null; if have apt-get; then apt-get purge -y fzf; else pacman -Rns --noconfirm fzf; fi ;;
      bash) die "Nie usuwamy bash." ;;
    esac ;;
  apply-theme)
    [ -f "$H/.zshrc" ] && sed -i -E "s/^ZSH_THEME=.*/ZSH_THEME=\"${OMNITUX_SET_OMZTHEME:-robbyrussell}\"/" "$H/.zshrc" && echo "Motyw oh-my-zsh: ${OMNITUX_SET_OMZTHEME:-robbyrussell}"
    p="$PRESET"
    if [ -n "$p" ] && [ -x "$H/.local/bin/starship" ]; then as_user "mkdir -p \"\$HOME/.config\" && \"\$HOME/.local/bin/starship\" preset '$p' -o \"\$HOME/.config/starship.toml\"" && echo "Motyw starship: $p"; fi
    ;;
  all)
    for x in zsh omz autosuggest highlight starship fzf; do echo; echo ">>> $x"; ( install_one "$x" ) || echo "(błąd: $x)"; done
    ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
