# Plugin Docker/Podman. Jeden skrypt obsluguje liste i wszystkie akcje (OMNITUX_VIEW, OMNITUX_ACTION).
die() { echo "$*" >&2; exit 3; }
# Wiersze "a|b|c" -> JSON (jeden obiekt na linie).
rows2json() { awk -F'|' -v cols="$1" 'BEGIN{n=split(cols,c,",")} {s="{"; for(i=1;i<=n;i++){v=$i; gsub(/\\/,"&&",v); gsub(/"/,"\\\"",v); gsub(/\r/,"",v); s=s (i>1?",":"") "\"" c[i] "\":\"" v "\""} print s "}"}'; }

D="${OMNITUX_SET_ENGINE:-docker}"
case "$D" in docker|podman) ;; *) die "Nieznany silnik: $D" ;; esac
have() { command -v "$1" >/dev/null 2>&1; }
need() { have "$D" || die "$D nie jest zainstalowany. Użyj akcji „Zainstaluj $D”."; }
start_engine() {
  [ "$D" = podman ] && return 0
  "$D" info >/dev/null 2>&1 && return 0
  echo "Uruchamiam usługę docker…"
  systemctl start docker 2>/dev/null || service docker start 2>/dev/null || (nohup dockerd >/var/log/dockerd.log 2>&1 &)
  for _ in 1 2 3 4 5 6 7 8 9 10; do "$D" info >/dev/null 2>&1 && return 0; sleep 1; done
  die "Silnik docker nie odpowiada. Sprawdź: systemctl status docker"
}
id="$OMNITUX_ROW_ID"

case "$OMNITUX_VIEW:$OMNITUX_ACTION" in
  containers:list)
    need
    "$D" info >/dev/null 2>&1 || die "Silnik $D nie działa. Użyj akcji „Uruchom silnik”."
    A=""; [ "$OMNITUX_SET_SHOWALL" != "false" ] && A="-a"
    out=$("$D" ps $A --format '{{.ID}}|{{.Names}}|{{.Image}}|{{.State}}|{{.Status}}|{{.Ports}}' 2>&1) || die "$out"
    [ -n "$out" ] && printf '%s\n' "$out" | rows2json "id,name,image,state,status,ports"
    ;;
  images:list)
    need
    out=$("$D" images --format '{{.ID}}|{{.Repository}}|{{.Tag}}|{{.Size}}|{{.CreatedSince}}' 2>&1) || die "$out"
    [ -n "$out" ] && printf '%s\n' "$out" | rows2json "id,repository,tag,size,created"
    ;;
  *:summary)
    have "$D" || { echo "brak"; exit 0; }
    n=$("$D" ps -q 2>/dev/null | wc -l); echo "$n działa"
    ;;
  *:install)
    export DEBIAN_FRONTEND=noninteractive
    if [ "$D" = podman ]; then
      if have apt-get; then apt-get update && apt-get install -y podman
      elif have pacman; then pacman -Sy --noconfirm podman
      elif have dnf; then dnf install -y podman
      else die "Nie znam menedżera pakietów tej dystrybucji."; fi
    else
      if have pacman; then pacman -Sy --noconfirm docker docker-compose docker-buildx
      else
        have curl || { apt-get update && apt-get install -y curl ca-certificates; }
        curl -fsSL https://get.docker.com | sh || die "Instalacja przez get.docker.com nie powiodła się."
      fi
      u=$(getent passwd 1000 | cut -d: -f1)
      if [ -n "$u" ]; then usermod -aG docker "$u" && echo "Dodano $u do grupy docker (działa po ponownym uruchomieniu dystrybucji)."; fi
      systemctl enable docker 2>/dev/null || true
      start_engine
    fi
    "$D" --version
    ;;
  *:start-engine) need; start_engine; "$D" info --format 'Silnik działa: {{.ServerVersion}}' 2>/dev/null || "$D" --version ;;
  *:run)
    need; start_engine
    # Wpis to obraz i opcjonalne parametry, np. "-p 8080:80 nginx".
    # shellcheck disable=SC2086
    "$D" run -d $OMNITUX_INPUT
    ;;
  *:prune)
    need
    V=""; [ "$OMNITUX_SET_PRUNEVOLUMES" = "true" ] && V="--volumes"
    "$D" system prune -f $V
    ;;
  *:compose-up)
    need; start_engine
    dir="$OMNITUX_INPUT"
    [ -d "$dir" ] || die "Nie ma folderu $dir"
    cd "$dir" && "$D" compose up -d
    ;;
  containers:start) "$D" start "$id" ;;
  containers:stop) "$D" stop "$id" ;;
  containers:restart) "$D" restart "$id" ;;
  containers:logs) "$D" logs -f --tail "${OMNITUX_SET_LOGLINES:-200}" "$id" ;;
  containers:shell) "$D" exec -it "$id" sh -c 'command -v bash >/dev/null && exec bash || exec sh' ;;
  containers:remove) "$D" rm -f "$id" && echo "Usunięto kontener $OMNITUX_ROW_NAME" ;;
  images:pull) need; start_engine; "$D" pull "$OMNITUX_INPUT" ;;
  images:run-image) start_engine; "$D" run -d "$OMNITUX_ROW_REPOSITORY:$OMNITUX_ROW_TAG" ;;
  images:remove-image) "$D" rmi "$id" ;;
  *) die "Nieznana akcja: $OMNITUX_VIEW:$OMNITUX_ACTION" ;;
esac
