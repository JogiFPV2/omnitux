# Zadania cron: lista, dodawanie, wlaczanie/wylaczanie, uruchamianie od reki. Dziala jako root.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
export DEBIAN_FRONTEND=noninteractive
U=$(awk -F= '/^[[:space:]]*default[[:space:]]*=/{gsub(/[[:space:]]/,"",$2); print $2; exit}' /etc/wsl.conf 2>/dev/null)
[ -n "$U" ] || U=$(getent passwd 1000 | cut -d: -f1)
OWNER="$U"; [ "$OMNITUX_SET_OWNER" = root ] && OWNER=root
[ -n "$OWNER" ] || die "Brak zwykłego użytkownika."
OFF='#OMNITUX-OFF '
cron_bin() { have cron && echo cron || { have crond && echo crond; }; }
running() { pgrep -x cron >/dev/null || pgrep -x crond >/dev/null; }
tab() { crontab -u "$OWNER" -l 2>/dev/null; }
save() { crontab -u "$OWNER" "$1"; }
svc_name() { have pacman && echo cronie || echo cron; }
start_cron() { systemctl start "$(svc_name)" 2>/dev/null || service cron start 2>/dev/null || service crond start 2>/dev/null || "$(cron_bin)"; }

N="$OMNITUX_ROW_LINE"
case "$OMNITUX_ACTION" in
  list)
    [ -n "$(cron_bin)" ] || die "Cron nie jest zainstalowany. Użyj akcji „Zainstaluj cron”."
    tab | awk -v off="$OFF" '
      function esc(x) { gsub(/\\/, "&&", x); gsub(/"/, "\\\"", x); return x }
      { line = NR; s = $0; en = "włączone" }
      index(s, off) == 1 { s = substr(s, length(off) + 1); en = "wyłączone" }
      s ~ /^[[:space:]]*#/ || s ~ /^[[:space:]]*$/ || s ~ /^[A-Za-z_]+=/ { next }
      {
        if (s ~ /^@/) { split(s, a, " "); when = a[1]; cmd = s; sub(/^@[^[:space:]]+[[:space:]]+/, "", cmd) }
        else { n = split(s, a, " "); when = a[1] " " a[2] " " a[3] " " a[4] " " a[5]; cmd = s; for (i = 1; i <= 5; i++) sub(/^[[:space:]]*[^[:space:]]+[[:space:]]+/, "", cmd) }
        printf "{\"line\":\"%d\",\"when\":\"%s\",\"command\":\"%s\",\"state\":\"%s\"}\n", line, esc(when), esc(cmd), en
      }'
    ;;
  status)
    echo "Cron: $( [ -n "$(cron_bin)" ] && echo zainstalowany || echo brak), $(running && echo działa || echo zatrzymany)"
    echo "Właściciel zadań: $OWNER"
    echo "systemd: $( [ "$(ps -p 1 -o comm=)" = systemd ] && echo tak || echo nie)"
    grep -A3 '^\[boot\]' /etc/wsl.conf 2>/dev/null
    ;;
  install)
    if have apt-get; then apt-get update -qq && apt-get install -y cron
    elif have pacman; then pacman -Sy --noconfirm --needed cronie
    elif have dnf; then dnf install -y cronie; fi
    systemctl enable --now "$(svc_name)" 2>/dev/null || start_cron
    running && echo "Cron działa." || echo "Cron zainstalowany, ale nie działa. Użyj „Start przy uruchomieniu”."
    ;;
  start) start_cron; sleep 1; running && echo "Cron działa." || die "Nie udało się uruchomić crona." ;;
  autostart)
    # Bez systemd cron trzeba uruchamiac komenda startowa w /etc/wsl.conf.
    if [ "$(ps -p 1 -o comm=)" = systemd ]; then systemctl enable --now "$(svc_name)" && echo "Włączono usługę $(svc_name) w systemd."; exit 0; fi
    f=/etc/wsl.conf; touch "$f"
    cmd="service cron start"; have pacman && cmd="/usr/sbin/crond"
    if grep -Eq '^[[:space:]]*command[[:space:]]*=' "$f"; then
      grep -q 'cron' "$f" || sed -i -E "s|^[[:space:]]*command[[:space:]]*=[[:space:]]*\"?([^\"]*)\"?|command = \"\1; $cmd\"|" "$f"
    elif grep -q '^\[boot\]' "$f"; then sed -i "/^\[boot\]/a command = \"$cmd\"" "$f"
    else printf '\n[boot]\ncommand = "%s"\n' "$cmd" >> "$f"; fi
    cat "$f"; echo; echo "Cron wystartuje przy każdym uruchomieniu dystrybucji."
    ;;
  add)
    l="$OMNITUX_INPUT"
    printf '%s' "$l" | grep -Eq '^(@(reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)|([^[:space:]]+[[:space:]]+){5})[[:space:]]*[^[:space:]]' \
      || die "Format: 5 pól czasu i komenda, np. „*/15 * * * * /home/jan/skrypt.sh” albo „@daily komenda”."
    t=$(mktemp); tab > "$t"; printf '%s\n' "$l" >> "$t"; save "$t" && rm -f "$t" && echo "Dodano: $l"
    running || echo "Uwaga: cron nie działa. Użyj „Start” i „Start przy uruchomieniu”."
    ;;
  toggle|delete|run)
    printf '%s' "$N" | grep -Eq '^[0-9]+$' || die "Zły numer linii."
    line=$(tab | sed -n "${N}p")
    [ -n "$line" ] || die "Nie ma takiej linii (lista się zmieniła?). Odśwież."
    t=$(mktemp); tab > "$t"
    case "$OMNITUX_ACTION" in
      toggle)
        case "$line" in "$OFF"*) sed -i "${N}s/^$OFF//" "$t"; msg="Włączono" ;; *) sed -i "${N}s/^/$OFF/" "$t"; msg="Wyłączono" ;; esac
        save "$t" && echo "$msg: $OMNITUX_ROW_COMMAND" ;;
      delete) sed -i "${N}d" "$t"; save "$t" && echo "Usunięto: $OMNITUX_ROW_COMMAND" ;;
      run)
        echo ">>> $OMNITUX_ROW_COMMAND (jako $OWNER)"
        if [ "$OWNER" = root ]; then bash -c "$OMNITUX_ROW_COMMAND"; else runuser -u "$OWNER" -- bash -lc "$OMNITUX_ROW_COMMAND"; fi ;;
    esac
    rm -f "$t" ;;
  logs)
    if have journalctl && [ "$(ps -p 1 -o comm=)" = systemd ]; then journalctl -u "$(svc_name)" -n 50 --no-pager
    else grep -i cron /var/log/syslog 2>/dev/null | tail -n 50 || echo "Brak logów (bez systemd cron loguje do /var/log/syslog, jeśli działa rsyslog)."; fi ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
