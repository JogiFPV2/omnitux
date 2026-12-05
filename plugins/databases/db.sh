# Bazy danych: PostgreSQL, MySQL (MariaDB), Redis. Dziala jako root.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
export DEBIAN_FRONTEND=noninteractive
PG_PORT="${OMNITUX_SET_PGPORT:-5432}"
MY_PORT="${OMNITUX_SET_MYSQLPORT:-3306}"
RD_PORT="${OMNITUX_SET_REDISPORT:-6379}"
BIND=127.0.0.1; [ "$OMNITUX_SET_EXPOSELAN" = "true" ] && BIND=0.0.0.0
sqlq() { printf '%s' "$1" | sed "s/'/''/g"; }           # apostrof w SQL
ident_ok() { printf '%s' "$1" | grep -Eq '^[A-Za-z_][A-Za-z0-9_]{0,62}$'; }

svc() { # svc start|stop nazwa...
  act=$1; shift
  for n in "$@"; do
    systemctl "$act" "$n" 2>/dev/null && return 0
    service "$n" "$act" 2>/dev/null && return 0
  done
  return 1
}
pkg() { # pkg nazwa_apt nazwa_pacman
  if have apt-get; then apt-get update -q && apt-get install -y "$1"
  elif have pacman; then pacman -Sy --noconfirm "$2"
  elif have dnf; then dnf install -y "$1"
  else die "Nie znam menedżera pakietów tej dystrybucji."; fi
}

# ---------- PostgreSQL ----------
pg_conf() { ls /etc/postgresql/*/main/postgresql.conf /var/lib/postgres/data/postgresql.conf 2>/dev/null | head -n1; }
pg_installed() { have psql && [ -n "$(pg_conf)" ]; }
pg_running() { have pg_isready && pg_isready -q -h 127.0.0.1 -p "$PG_PORT"; }
pg_psql() { runuser -u postgres -- psql -p "$PG_PORT" -v ON_ERROR_STOP=1 "$@"; }
pg_install() {
  pkg postgresql postgresql
  if have pacman && [ ! -f /var/lib/postgres/data/PG_VERSION ]; then
    runuser -u postgres -- initdb -D /var/lib/postgres/data --locale=C.UTF-8 --encoding=UTF8 || die "initdb nie powiodło się"
  fi
  pg_config_apply
}
pg_config_apply() {
  c=$(pg_conf); [ -n "$c" ] || die "Nie znaleziono postgresql.conf"
  sed -i -E "s/^#?[[:space:]]*port[[:space:]]*=.*/port = $PG_PORT/" "$c"
  if [ "$BIND" = 0.0.0.0 ]; then
    sed -i -E "s/^#?[[:space:]]*listen_addresses[[:space:]]*=.*/listen_addresses = '*'/" "$c"
    h="$(dirname "$c")/pg_hba.conf"
    grep -q 'OMNITUX' "$h" || printf '# OMNITUX: dostep z sieci\nhost all all 0.0.0.0/0 scram-sha-256\n' >> "$h"
  else
    sed -i -E "s/^#?[[:space:]]*listen_addresses[[:space:]]*=.*/listen_addresses = 'localhost'/" "$c"
  fi
  svc restart postgresql || svc start postgresql || true
  sleep 2
  pg_psql -c "ALTER USER postgres PASSWORD '$(sqlq "${OMNITUX_SET_PGPASSWORD:-postgres}")'" >/dev/null && echo "Hasło użytkownika postgres ustawione."
}

# ---------- MySQL / MariaDB ----------
my_cli() { have mariadb && echo mariadb || echo mysql; }
my_installed() { have mariadbd || have mysqld || [ -x /usr/sbin/mariadbd ] || [ -x /usr/sbin/mysqld ]; }
my_running() { have mysqladmin && mysqladmin ping >/dev/null 2>&1; }
my_cnf() { if [ -d /etc/mysql/mariadb.conf.d ]; then echo /etc/mysql/mariadb.conf.d/99-omnitux.cnf; elif [ -d /etc/mysql/conf.d ]; then echo /etc/mysql/conf.d/99-omnitux.cnf; else mkdir -p /etc/my.cnf.d; echo /etc/my.cnf.d/omnitux.cnf; fi; }
my_install() {
  pkg mariadb-server mariadb
  if have pacman && [ ! -d /var/lib/mysql/mysql ]; then
    mariadb-install-db --user=mysql --basedir=/usr --datadir=/var/lib/mysql || die "mariadb-install-db nie powiodło się"
  fi
  my_config_apply
}
my_config_apply() {
  printf '[mysqld]\nport = %s\nbind-address = %s\n' "$MY_PORT" "$BIND" > "$(my_cnf)"
  svc restart mariadb mysql || svc start mariadb mysql || true
  sleep 2
  pw=$(sqlq "${OMNITUX_SET_MYSQLPASSWORD:-root}")
  # root nadal loguje sie lokalnie bez hasla (unix_socket), a z TCP haslem.
  "$(my_cli)" -e "ALTER USER 'root'@'localhost' IDENTIFIED VIA unix_socket OR mysql_native_password USING PASSWORD('$pw'); FLUSH PRIVILEGES;" 2>/dev/null \
    || "$(my_cli)" -e "ALTER USER 'root'@'localhost' IDENTIFIED BY '$pw'; FLUSH PRIVILEGES;"
  echo "Hasło root ustawione."
}

# ---------- Redis ----------
rd_server() { have redis-server && echo redis-server || { have valkey-server && echo valkey-server; }; }
rd_cli() { have redis-cli && echo redis-cli || echo valkey-cli; }
rd_installed() { [ -n "$(rd_server)" ]; }
rd_running() { "$(rd_cli)" -p "$RD_PORT" ping 2>/dev/null | grep -q PONG; }
rd_conf() { ls /etc/redis/redis.conf /etc/redis.conf /etc/valkey/valkey.conf 2>/dev/null | head -n1; }
rd_install() {
  if have pacman; then pacman -Sy --noconfirm valkey || pacman -Sy --noconfirm redis; else pkg redis-server redis; fi
  rd_config_apply
}
rd_config_apply() {
  c=$(rd_conf)
  if [ -n "$c" ]; then
    sed -i -E "s/^#?[[:space:]]*port[[:space:]].*/port $RD_PORT/; s/^#?[[:space:]]*bind[[:space:]].*/bind $BIND/" "$c"
    if [ -n "$OMNITUX_SET_REDISPASSWORD" ]; then
      sed -i -E '/^#?[[:space:]]*requirepass[[:space:]]/d' "$c"; printf 'requirepass %s\n' "$OMNITUX_SET_REDISPASSWORD" >> "$c"
    fi
  fi
  svc restart redis-server redis valkey || svc start redis-server redis valkey || "$(rd_server)" ${c:+"$c"} --daemonize yes
}

ver() { "$@" 2>/dev/null | head -n1 | grep -Eo '[0-9]+(\.[0-9]+)+' | head -n1; }
row() { printf '{"engine":"%s","name":"%s","status":"%s","version":"%s","port":"%s","url":"%s"}\n' "$1" "$2" "$3" "$4" "$5" "$6"; }
state() { if ! $1_installed; then echo "brak"; elif $1_running; then echo "działa"; else echo "zatrzymana"; fi; }

E="$OMNITUX_ROW_ENGINE"
case "$OMNITUX_ACTION" in
  list)
    row postgres PostgreSQL "$(state pg)" "$(ver psql --version)" "$PG_PORT" "postgresql://postgres:***@localhost:$PG_PORT/postgres"
    row mysql "MySQL (MariaDB)" "$(state my)" "$(ver "$(my_cli)" --version)" "$MY_PORT" "mysql://root:***@localhost:$MY_PORT"
    row redis Redis "$(state rd)" "$(rd_installed && ver "$(rd_server)" --version)" "$RD_PORT" "redis://localhost:$RD_PORT"
    ;;
  install) case "$E" in postgres) pg_install ;; mysql) my_install ;; redis) rd_install ;; esac ;;
  apply) case "$E" in postgres) pg_config_apply ;; mysql) my_config_apply ;; redis) rd_config_apply ;; esac ;;
  start) case "$E" in postgres) svc start postgresql ;; mysql) svc start mariadb mysql ;; redis) svc start redis-server redis valkey || "$(rd_server)" --port "$RD_PORT" --daemonize yes ;; esac && echo "Uruchomiono." ;;
  stop) case "$E" in postgres) svc stop postgresql ;; mysql) svc stop mariadb mysql ;; redis) svc stop redis-server redis valkey || "$(rd_cli)" -p "$RD_PORT" shutdown ;; esac && echo "Zatrzymano." ;;
  console)
    case "$E" in
      postgres) exec runuser -u postgres -- psql -p "$PG_PORT" ;;
      mysql) exec "$(my_cli)" ;;
      redis) exec "$(rd_cli)" -p "$RD_PORT" ${OMNITUX_SET_REDISPASSWORD:+-a "$OMNITUX_SET_REDISPASSWORD"} ;;
    esac ;;
  createdb)
    n="$OMNITUX_INPUT"; ident_ok "$n" || die "Nazwa bazy: litery, cyfry i _ (zaczyna się literą)."
    case "$E" in
      postgres) pg_psql -c "CREATE DATABASE \"$n\"" && echo "Utworzono bazę $n" ;;
      mysql) "$(my_cli)" -e "CREATE DATABASE \`$n\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci" && echo "Utworzono bazę $n" ;;
      redis) echo "Redis nie ma nazwanych baz. Użyj numeru 0–15 (SELECT n)." ;;
    esac ;;
  listdb)
    case "$E" in
      postgres) pg_psql -c '\l' ;;
      mysql) "$(my_cli)" -e 'SHOW DATABASES' ;;
      redis) "$(rd_cli)" -p "$RD_PORT" ${OMNITUX_SET_REDISPASSWORD:+-a "$OMNITUX_SET_REDISPASSWORD"} INFO keyspace ;;
    esac ;;
  connection)
    ip=$(hostname -I 2>/dev/null | awk '{print $1}')
    case "$E" in
      postgres) echo "Z Windows:  postgresql://postgres:${OMNITUX_SET_PGPASSWORD:-postgres}@localhost:$PG_PORT/postgres"; echo "Z sieci:    postgresql://postgres:…@$ip:$PG_PORT/postgres" ;;
      mysql) echo "Z Windows:  mysql://root:${OMNITUX_SET_MYSQLPASSWORD:-root}@127.0.0.1:$MY_PORT"; echo "Z sieci:    mysql://root:…@$ip:$MY_PORT" ;;
      redis) echo "Z Windows:  redis://${OMNITUX_SET_REDISPASSWORD:+:$OMNITUX_SET_REDISPASSWORD@}localhost:$RD_PORT"; echo "Z sieci:    redis://$ip:$RD_PORT" ;;
    esac
    [ "$BIND" = 127.0.0.1 ] && echo "Dostęp z sieci jest wyłączony (ustawienie „Dostęp z sieci LAN”)."
    ;;
  backup)
    dir="${OMNITUX_SET_BACKUPDIR:-/root/omnitux-backup}"; mkdir -p "$dir"; f="$dir/$E-$(date +%Y%m%d-%H%M%S)"
    case "$E" in
      postgres) runuser -u postgres -- pg_dumpall -p "$PG_PORT" > "$f.sql" ;;
      mysql) "$(have mariadb-dump && echo mariadb-dump || echo mysqldump)" --all-databases > "$f.sql" ;;
      redis) "$(rd_cli)" -p "$RD_PORT" ${OMNITUX_SET_REDISPASSWORD:+-a "$OMNITUX_SET_REDISPASSWORD"} --rdb "$f.rdb" ;;
    esac && echo "Kopia zapisana: $(ls "$f".* )" ;;
  uninstall)
    case "$E" in
      postgres) svc stop postgresql; if have apt-get; then apt-get purge -y 'postgresql*'; else pacman -Rns --noconfirm postgresql; fi ;;
      mysql) svc stop mariadb mysql; if have apt-get; then apt-get purge -y 'mariadb-server*'; else pacman -Rns --noconfirm mariadb; fi ;;
      redis) svc stop redis-server redis valkey; if have apt-get; then apt-get purge -y redis-server; else pacman -Rns --noconfirm valkey redis 2>/dev/null; fi ;;
    esac ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
