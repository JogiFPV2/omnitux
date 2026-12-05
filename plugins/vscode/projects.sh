# Projekty w dystrybucji (lista) oraz tworzenie i klonowanie projektow.
die() { echo "$*" >&2; exit 3; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
P="${OMNITUX_SET_PROJECTSDIR:-~/projekty}"; P="${P/#\~/$HOME}"
name_ok() { printf '%s' "$1" | grep -Eq '^[A-Za-z0-9._-]+$'; }
lang() {
  d="$1"
  [ -f "$d/package.json" ] && { echo Node; return; }
  [ -f "$d/pyproject.toml" ] || [ -f "$d/requirements.txt" ] && { echo Python; return; }
  [ -f "$d/go.mod" ] && { echo Go; return; }
  [ -f "$d/Cargo.toml" ] && { echo Rust; return; }
  [ -f "$d/pom.xml" ] || [ -f "$d/build.gradle" ] || [ -f "$d/build.gradle.kts" ] && { echo Java; return; }
  [ -f "$d/composer.json" ] && { echo PHP; return; }
  echo ""
}
open_editor() {
  # Otwieramy przez adres vscode://, zeby edytor wystartowal bez uprawnien administratora.
  scheme="${OMNITUX_SET_EDITOR:-vscode}"
  url="$scheme://vscode-remote/wsl+$WSL_DISTRO_NAME$1"
  url=$(printf '%s' "$url" | sed 's/ /%20/g')
  (cd /mnt/c 2>/dev/null; cmd.exe /c start "" "$url" >/dev/null 2>&1) || explorer.exe "$url" || die "Nie mogę otworzyć edytora (interop WSL wyłączony?)."
  echo "Otwieram $1 w edytorze ($scheme)."
}

case "$OMNITUX_ACTION" in
  list)
    [ -d "$P" ] || exit 0
    for d in "$P"/*/; do
      [ -d "$d" ] || continue
      d="${d%/}"; n=$(basename "$d")
      br=""; [ -d "$d/.git" ] && br=$(git -C "$d" rev-parse --abbrev-ref HEAD 2>/dev/null)
      m=$(date -r "$d" '+%Y-%m-%d %H:%M' 2>/dev/null)
      printf '{"name":"%s","path":"%s","lang":"%s","branch":"%s","modified":"%s"}\n' "$(esc "$n")" "$(esc "$d")" "$(lang "$d")" "$(esc "$br")" "$m"
    done
    ;;
  new)
    n="$OMNITUX_INPUT"; name_ok "$n" || die "Nazwa: litery, cyfry, „.”, „-”, „_”."
    mkdir -p "$P/$n" || exit 1
    cd "$P/$n" && { [ -d .git ] || git init -q 2>/dev/null; } && echo "Utworzono $P/$n"
    [ "$OMNITUX_SET_OPENAFTER" != "false" ] && open_editor "$P/$n"
    ;;
  clone)
    u="$OMNITUX_INPUT"; [ -n "$u" ] || die "Podaj adres repozytorium."
    mkdir -p "$P" && cd "$P" || exit 1
    n=$(basename "$u" .git)
    git clone "$u" || exit 1
    [ "$OMNITUX_SET_OPENAFTER" != "false" ] && open_editor "$P/$n"
    ;;
  open-home) open_editor "$HOME" ;;
  open) open_editor "$OMNITUX_ROW_PATH" ;;
  pull) git -C "$OMNITUX_ROW_PATH" pull ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
