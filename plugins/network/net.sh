# Siec w dystrybucji: diagnostyka, DNS, MTU (VPN). Dziala jako root.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
row() { printf '{"check":"%s","value":"%s","state":"%s"}\n' "$1" "$(esc "$2")" "$3"; }
ini_set() { # ini_set plik sekcja klucz wartosc
  f="$1"; touch "$f"
  if awk -v s="[$2]" -v k="$3" '$0==s{i=1;next} /^\[/{i=0} i && $0 ~ "^[[:space:]]*"k"[[:space:]]*=" {f=1} END{exit !f}' "$f"; then
    awk -v s="[$2]" -v k="$3" -v v="$4" '$0==s{i=1;print;next} /^\[/{i=0} i && $0 ~ "^[[:space:]]*"k"[[:space:]]*=" {print k " = " v; next} {print}' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
  elif grep -qx "\[$2\]" "$f"; then sed -i "/^\[$2\]\$/a $3 = $4" "$f"
  else printf '\n[%s]\n%s = %s\n' "$2" "$3" "$4" >> "$f"; fi
}
IF=$(ip route 2>/dev/null | awk '/^default/{print $5; exit}')

case "$OMNITUX_ACTION" in
  list)
    ip4=$(ip -4 -o addr show "${IF:-eth0}" 2>/dev/null | awk '{print $4}' | head -n1)
    row "Adres IP" "${ip4:-brak}" "$( [ -n "$ip4" ] && echo ok || echo błąd)"
    gw=$(ip route | awk '/^default/{print $3; exit}')
    row "Brama" "${gw:-brak}" "$( [ -n "$gw" ] && echo ok || echo błąd)"
    mtu=$(cat "/sys/class/net/${IF:-eth0}/mtu" 2>/dev/null)
    row "MTU (${IF:-eth0})" "${mtu:-?}" "$( [ "${mtu:-0}" -le 1500 ] && echo ok || echo uwaga)"
    dns=$(awk '/^nameserver/{printf "%s ", $2}' /etc/resolv.conf 2>/dev/null)
    gen=$(awk -F= '/generateResolvConf/{gsub(/[[:space:]]/,"",$2); print $2}' /etc/wsl.conf 2>/dev/null)
    row "Serwery DNS" "${dns:-brak} ($( [ "$gen" = false ] && echo stałe || echo automatyczne))" "$( [ -n "$dns" ] && echo ok || echo błąd)"
    if getent hosts github.com >/dev/null 2>&1; then row "Rozwiązywanie nazw" "github.com działa" ok; else row "Rozwiązywanie nazw" "nie działa" błąd; fi
    if have curl; then
      code=$(curl -s -o /dev/null -m 6 -w '%{http_code}' https://www.google.com 2>/dev/null)
      [ "$code" -ge 200 ] 2>/dev/null && [ "$code" -lt 500 ] && row "Internet (HTTPS)" "odpowiedź $code" ok || row "Internet (HTTPS)" "brak połączenia" błąd
    else
      ping -c1 -W3 1.1.1.1 >/dev/null 2>&1 && row "Internet (ping 1.1.1.1)" "działa" ok || row "Internet (ping 1.1.1.1)" "brak odpowiedzi" błąd
    fi
    mode=nat; ip -4 -o addr 2>/dev/null | grep -q 'loopback0' && mode=mirrored
    [ -n "$WSL_INTEROP" ] || true
    row "Tryb sieci WSL" "$mode" ok
    ;;
  dns-fixed)
    dns="${OMNITUX_SET_DNS:-1.1.1.1, 8.8.8.8}"
    ini_set /etc/wsl.conf network generateResolvConf false
    rm -f /etc/resolv.conf
    for d in $(printf '%s' "$dns" | tr ',' ' '); do echo "nameserver $d"; done > /etc/resolv.conf
    [ "$OMNITUX_SET_LOCKRESOLV" = "true" ] && chattr +i /etc/resolv.conf 2>/dev/null && echo "Plik /etc/resolv.conf zablokowany przed zmianami."
    cat /etc/resolv.conf
    getent hosts github.com >/dev/null && echo "DNS działa." || echo "Uwaga: nazwy nadal się nie rozwiązują."
    ;;
  dns-auto)
    chattr -i /etc/resolv.conf 2>/dev/null
    ini_set /etc/wsl.conf network generateResolvConf true
    rm -f /etc/resolv.conf
    echo "Przywrócono automatyczny DNS. Uruchom ponownie dystrybucję (plugin Monitor albo „wsl --terminate”)."
    ;;
  mtu)
    m="${OMNITUX_SET_MTU:-1400}"
    printf '%s' "$m" | grep -Eq '^[0-9]{3,4}$' || die "Złe MTU: $m"
    ip link set dev "${IF:-eth0}" mtu "$m" && echo "Ustawiono MTU $m na ${IF:-eth0}."
    if [ "$OMNITUX_SET_MTUPERSIST" != "false" ]; then
      f=/etc/wsl.conf; touch "$f"; c="ip link set dev ${IF:-eth0} mtu $m"
      if grep -Eq '^[[:space:]]*command[[:space:]]*=' "$f"; then
        sed -i -E "s/ip link set dev [a-z0-9]+ mtu [0-9]+;? ?//" "$f"
        sed -i -E "s|^[[:space:]]*command[[:space:]]*=[[:space:]]*\"?([^\"]*)\"?|command = \"$c; \1\"|; s|; \"$|\"|" "$f"
      else ini_set "$f" boot command "\"$c\""; fi
      echo "MTU będzie ustawiane przy każdym starcie (/etc/wsl.conf)."
    fi
    ;;
  test)
    echo ">>> ping 1.1.1.1"; ping -c3 -W3 1.1.1.1 2>&1 | tail -n 2
    echo; echo ">>> DNS github.com"; getent hosts github.com || echo "brak"
    echo; echo ">>> HTTPS"; have curl && curl -sS -o /dev/null -m 10 -w 'kod %{http_code}, czas %{time_total}s\n' https://github.com || echo "brak curl"
    echo; echo ">>> trasa"; ip route
    ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
