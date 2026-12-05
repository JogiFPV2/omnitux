# Aktualizacja systemu w jednej dystrybucji (jako root). Dziala w rodzinach Debian, Arch, Fedora, openSUSE, Alpine.
export DEBIAN_FRONTEND=noninteractive
have() { command -v "$1" >/dev/null 2>&1; }
MODE="${OMNITUX_SET_MODE:-upgrade}"
check() {
  if have apt-get; then apt-get update -qq && apt list --upgradable 2>/dev/null | tail -n +2
  elif have pacman; then pacman -Sy >/dev/null && pacman -Qu
  elif have dnf; then dnf -q check-update
  elif have zypper; then zypper -q lu
  elif have apk; then apk -U -s upgrade
  else echo "Nieznany menedżer pakietów."; fi
}
update() {
  if have apt-get; then
    apt-get update || return 1
    if [ "$MODE" = full ]; then apt-get -y -o Dpkg::Options::=--force-confold full-upgrade
    else apt-get -y -o Dpkg::Options::=--force-confold upgrade; fi || return 1
    [ "$OMNITUX_SET_AUTOREMOVE" != "false" ] && apt-get -y autoremove && apt-get clean
  elif have pacman; then
    pacman -Syu --noconfirm || return 1
    [ "$OMNITUX_SET_AUTOREMOVE" != "false" ] && { o=$(pacman -Qdtq); [ -n "$o" ] && pacman -Rns --noconfirm $o; true; }
  elif have dnf; then dnf -y upgrade
  elif have zypper; then zypper -n up
  elif have apk; then apk -U upgrade
  else echo "Nieznany menedżer pakietów."; return 1; fi
}
case "$OMNITUX_ACTION" in
  check) check ;;
  *) update ;;
esac
