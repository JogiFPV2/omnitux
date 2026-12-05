# Srodowiska programistyczne w katalogu domowym uzytkownika (bez roota): Node (nvm), Python (uv), Go, Rust (rustup), Java (SDKMAN), Bun.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
MARK="# OMNITUX devstack"
# Dopisuje linie do .bashrc i .zshrc (raz).
rc_add() {
  for f in "$HOME/.bashrc" "$HOME/.zshrc"; do
    [ -f "$f" ] || [ "$f" = "$HOME/.bashrc" ] || continue
    grep -qF "$1" "$f" 2>/dev/null || printf '%s %s\n' "$1" "$MARK" >> "$f"
  done
}
rc_del() { for f in "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.profile"; do [ -f "$f" ] && sed -i "/$1/d" "$f"; done; }
need_curl() { have curl || die "Brak curl. Użyj akcji „Wymagane pakiety”."; }
v() { "$@" 2>/dev/null | head -n1 | grep -Eo '[0-9]+(\.[0-9]+)+' | head -n1; }

# Wczytanie menedzerow, gdy nie ma ich w PATH (np. tuz po instalacji).
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
[ -s "$HOME/.sdkman/bin/sdkman-init.sh" ] && . "$HOME/.sdkman/bin/sdkman-init.sh" >/dev/null 2>&1
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.local/go/bin:$HOME/go/bin:$HOME/.bun/bin:$PATH"

go_install() {
  case "$(uname -m)" in x86_64) a=amd64 ;; aarch64|arm64) a=arm64 ;; *) die "Nieobsługiwana architektura" ;; esac
  V="${OMNITUX_SET_GOVERSION:-latest}"
  [ "$V" = latest ] && V=$(curl -fsSL 'https://go.dev/VERSION?m=text' | head -n1)
  case "$V" in go*) ;; *) V="go$V" ;; esac
  echo "Pobieram $V…"
  tmp=$(mktemp -d)
  curl -fsSL "https://go.dev/dl/$V.linux-$a.tar.gz" | tar -xz -C "$tmp" || die "Pobieranie Go nie powiodło się."
  rm -rf "$HOME/.local/go"; mkdir -p "$HOME/.local"; mv "$tmp/go" "$HOME/.local/go"; rm -rf "$tmp"
  rc_add 'export PATH="$HOME/.local/go/bin:$HOME/go/bin:$PATH"'
  "$HOME/.local/go/bin/go" version
}

row() { printf '{"tool":"%s","name":"%s","status":"%s","version":"%s","manager":"%s"}\n' "$1" "$2" "$3" "$4" "$5"; }
st() { [ -n "$1" ] && echo zainstalowany || echo brak; }

T="$OMNITUX_ROW_TOOL"
case "$OMNITUX_ACTION" in
  list)
    n=$(v node --version); row node "Node.js" "$(st "$n")" "$n" "nvm $(v nvm --version)"
    p=$(v python3 --version); u=$(v uv --version); row python "Python" "$(st "$u")" "$p" "uv $u"
    g=$(v go version); row go "Go" "$(st "$g")" "$g" "~/.local/go"
    r=$(v rustc --version); row rust "Rust" "$(st "$r")" "$r" "rustup $(v rustup --version)"
    j=$(java -version 2>&1 | grep -i 'version' | head -n1 | grep -Eo '"[^"]+"' | tr -d '"'); row java "Java" "$(st "$j")" "$j" "$(have sdk && echo SDKMAN)"
    b=$(v bun --version); row bun "Bun" "$(st "$b")" "$b" "~/.bun"
    ;;

  prereq)  # jako root
    export DEBIAN_FRONTEND=noninteractive
    if have apt-get; then apt-get update && apt-get install -y curl git unzip zip tar xz-utils build-essential ca-certificates pkg-config libssl-dev
    elif have pacman; then pacman -Sy --noconfirm --needed curl git unzip zip tar xz base-devel openssl pkgconf
    elif have dnf; then dnf install -y curl git unzip zip tar xz gcc make openssl-devel
    else die "Nieznany menedżer pakietów."; fi
    ;;

  install|update)
    need_curl
    case "$T" in
      node)
        if [ ! -s "$HOME/.nvm/nvm.sh" ]; then
          curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | PROFILE=/dev/null bash || die "Instalacja nvm nie powiodła się."
          rc_add 'export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"'
          . "$HOME/.nvm/nvm.sh"
        fi
        V="${OMNITUX_SET_NODEVERSION:-lts}"; [ "$V" = lts ] && V="--lts"
        nvm install $V && nvm alias default node >/dev/null && nvm use default >/dev/null
        [ "$OMNITUX_SET_COREPACK" != "false" ] && corepack enable 2>/dev/null && echo "corepack włączony (pnpm, yarn)."
        node --version
        ;;
      python)
        if ! have uv; then curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh || die "Instalacja uv nie powiodła się."; rc_add 'export PATH="$HOME/.local/bin:$PATH"'
        elif [ "$OMNITUX_ACTION" = update ]; then uv self update; fi
        V="${OMNITUX_SET_PYTHONVERSION:-3.13}"
        uv python install "$V" --default --preview 2>/dev/null || uv python install "$V"
        uv python list --only-installed 2>/dev/null | head -n5
        ;;
      go) go_install ;;
      rust)
        if have rustup; then rustup update
        else
          curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --default-toolchain "${OMNITUX_SET_RUSTTOOLCHAIN:-stable}" || die "Instalacja rustup nie powiodła się."
          rc_add '. "$HOME/.cargo/env"'
        fi
        "$HOME/.cargo/bin/rustc" --version
        ;;
      java)
        have unzip && have zip || die "SDKMAN potrzebuje zip i unzip. Użyj akcji „Wymagane pakiety”."
        if ! have sdk; then
          curl -fsSL "https://get.sdkman.io?rcupdate=false" | bash || die "Instalacja SDKMAN nie powiodła się."
          rc_add 'export SDKMAN_DIR="$HOME/.sdkman"; [ -s "$SDKMAN_DIR/bin/sdkman-init.sh" ] && . "$SDKMAN_DIR/bin/sdkman-init.sh"'
          . "$HOME/.sdkman/bin/sdkman-init.sh"
        fi
        export sdkman_auto_answer=true
        [ "$OMNITUX_ACTION" = update ] && sdk selfupdate
        M="${OMNITUX_SET_JAVAVERSION:-21}"
        id=$(PAGER=cat sdk list java 2>/dev/null | grep -Eo "\b$M(\.[0-9]+)*-tem\b" | head -n1)
        if [ -n "$id" ]; then sdk install java "$id" && sdk default java "$id"; else sdk install java; fi
        java -version 2>&1 | head -n1
        ;;
      bun)
        if have bun; then bun upgrade; else curl -fsSL https://bun.sh/install | bash || die "Instalacja Bun nie powiodła się."; rc_add 'export BUN_INSTALL="$HOME/.bun"; export PATH="$BUN_INSTALL/bin:$PATH"'; fi
        "$HOME/.bun/bin/bun" --version
        ;;
      *) die "Nieznane narzędzie: $T" ;;
    esac
    echo
    echo "Gotowe. Nowe terminale widzą zmiany od razu, w otwartych wpisz: exec \$SHELL"
    ;;

  versions)
    case "$T" in
      node) nvm ls ;;
      python) uv python list --only-installed ;;
      go) go version; ls "$HOME/go/bin" 2>/dev/null ;;
      rust) rustup show ;;
      java) sdk current; ls "$HOME/.sdkman/candidates/java" 2>/dev/null ;;
      bun) bun --version ;;
    esac ;;

  use)
    V="$OMNITUX_INPUT"
    case "$T" in
      node) nvm install "$V" && nvm alias default "$V" ;;
      python) uv python install "$V" --default --preview 2>/dev/null || uv python install "$V" ;;
      rust) rustup default "$V" ;;
      java) export sdkman_auto_answer=true; sdk install java "$V"; sdk default java "$V" ;;
      go) OMNITUX_SET_GOVERSION="$V"; go_install ;;
      *) die "Dla $T nie ma wyboru wersji." ;;
    esac ;;

  uninstall)
    case "$T" in
      node) rm -rf "$HOME/.nvm"; rc_del 'NVM_DIR' ;;
      python) rm -rf "$HOME/.local/share/uv" "$HOME/.local/bin/uv" "$HOME/.local/bin/uvx" "$HOME/.cache/uv" ;;
      go) rm -rf "$HOME/.local/go"; rc_del '\.local\/go\/bin' ;;
      rust) have rustup && rustup self uninstall -y; rc_del 'cargo\/env' ;;
      java) rm -rf "$HOME/.sdkman"; rc_del 'SDKMAN_DIR' ;;
      bun) rm -rf "$HOME/.bun"; rc_del 'BUN_INSTALL' ;;
    esac
    echo "Usunięto $T." ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
