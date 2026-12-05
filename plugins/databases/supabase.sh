# Supabase: lokalnie (CLI + Docker) i online (projekty na supabase.com).
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
DIR="${OMNITUX_SET_PROJECTDIR:-~/supabase-projekt}"
DIR="${DIR/#\~/$HOME}"
[ -n "$OMNITUX_SET_SUPABASETOKEN" ] && export SUPABASE_ACCESS_TOKEN="$OMNITUX_SET_SUPABASETOKEN"
REF="${OMNITUX_ROW_REF:-$OMNITUX_SET_PROJECTREF}"

need_cli() { have supabase || die "Brak Supabase CLI. Użyj akcji „Zainstaluj CLI”."; }
need_docker() { docker info >/dev/null 2>&1 || die "Docker nie działa albo nie masz do niego dostępu. Zainstaluj go pluginem Docker i uruchom ponownie dystrybucję."; }
need_dir() { [ -f "$DIR/supabase/config.toml" ] || die "Brak projektu w $DIR. Użyj akcji „Nowy projekt lokalny”."; cd "$DIR" || exit 3; }
need_token() { [ -n "$SUPABASE_ACCESS_TOKEN" ] || die "Wpisz token dostępu w ustawieniach pluginu (supabase.com → Account → Access Tokens)."; }
need_ref() { [ -n "$REF" ] || die "Brak id projektu (ref)."; }

case "$OMNITUX_VIEW:$OMNITUX_ACTION" in
  # ----- instalacja (jako root) -----
  *:install-cli)
    case "$(uname -m)" in x86_64) a=amd64 ;; aarch64|arm64) a=arm64 ;; *) die "Nieobsługiwana architektura $(uname -m)" ;; esac
    have curl || { apt-get update && apt-get install -y curl ca-certificates; } 2>/dev/null || pacman -Sy --noconfirm curl
    curl -fsSL "https://github.com/supabase/cli/releases/latest/download/supabase_linux_$a.tar.gz" | tar -xz -C /usr/local/bin supabase \
      || die "Pobieranie Supabase CLI nie powiodło się."
    chmod +x /usr/local/bin/supabase && /usr/local/bin/supabase --version
    ;;

  # ----- lokalnie -----
  local:list)
    need_cli
    [ -f "$DIR/supabase/config.toml" ] || exit 0
    cd "$DIR" || exit 0
    supabase status -o env 2>/dev/null | awk -F= '/^[A-Z_]+=/{k=$1; v=substr($0, length(k)+2); gsub(/^"|"$/,"",v); gsub(/\\/,"&&",v); gsub(/"/,"\\\"",v); printf "{\"key\":\"%s\",\"value\":\"%s\"}\n", k, v}'
    ;;
  local:init)
    need_cli
    mkdir -p "$DIR" && cd "$DIR" || exit 3
    [ -f supabase/config.toml ] && { echo "Projekt już jest w $DIR"; exit 0; }
    supabase init --with-vscode-settings=false 2>/dev/null || supabase init
    echo "Utworzono projekt w $DIR"
    ;;
  local:start)
    need_cli; need_docker; need_dir
    EX=""; [ -n "$OMNITUX_SET_EXCLUDE" ] && EX="-x $OMNITUX_SET_EXCLUDE"
    # shellcheck disable=SC2086
    supabase start $EX
    ;;
  local:stop) need_cli; need_dir; supabase stop ;;
  local:reset) need_cli; need_dir; supabase db reset ;;
  local:migration) need_cli; need_dir; supabase migration new "$OMNITUX_INPUT" ;;
  local:types)
    need_cli; need_dir; mkdir -p "$DIR/supabase"
    supabase gen types typescript --local > "$DIR/supabase/types.ts" && echo "Zapisano $DIR/supabase/types.ts"
    ;;
  local:diff) need_cli; need_dir; supabase db diff ;;

  # ----- online -----
  online:list)
    need_cli; need_token
    out=$(supabase projects list -o json 2>&1) || die "$out"
    if have python3; then
      printf '%s' "$out" | python3 -c '
import json, sys
for p in json.load(sys.stdin):
    print(json.dumps({"name": p.get("name", ""), "ref": p.get("ref") or p.get("id", ""), "region": p.get("region", ""),
                      "status": p.get("status", ""), "created": str(p.get("created_at", ""))[:10]}, ensure_ascii=False))'
    else
      printf '%s\n' "$out"
    fi
    ;;
  online:create)
    need_cli; need_token
    [ -n "$OMNITUX_SET_ORGID" ] || die "Wpisz id organizacji w ustawieniach pluginu (supabase orgs list)."
    [ -n "$OMNITUX_SET_DBPASSWORD" ] || die "Wpisz hasło bazy dla nowych projektów w ustawieniach pluginu."
    supabase projects create "$OMNITUX_INPUT" --org-id "$OMNITUX_SET_ORGID" --db-password "$OMNITUX_SET_DBPASSWORD" --region "${OMNITUX_SET_REGION:-eu-central-1}"
    ;;
  online:orgs) need_cli; need_token; supabase orgs list ;;
  online:link)
    need_cli; need_token; need_ref; need_dir
    supabase link --project-ref "$REF" ${OMNITUX_SET_DBPASSWORD:+-p "$OMNITUX_SET_DBPASSWORD"}
    ;;
  online:push) need_cli; need_token; need_dir; supabase db push ;;
  online:pull) need_cli; need_token; need_dir; supabase db pull ;;
  online:types)
    need_cli; need_token; need_ref; mkdir -p "$DIR/supabase"
    supabase gen types typescript --project-id "$REF" > "$DIR/supabase/types.ts" && echo "Zapisano $DIR/supabase/types.ts"
    ;;
  online:functions) need_cli; need_token; need_ref; need_dir; supabase functions deploy --project-ref "$REF" ;;
  online:keys) need_cli; need_token; need_ref; supabase projects api-keys --project-ref "$REF" ;;
  *) die "Nieznana akcja: $OMNITUX_VIEW:$OMNITUX_ACTION" ;;
esac
