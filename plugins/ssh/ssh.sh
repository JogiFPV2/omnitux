# Klucze SSH w dystrybucji: lista, nowy klucz, kopiowanie do schowka i do Windows, test GitHub.
die() { echo "$*" >&2; exit 3; }
have() { command -v "$1" >/dev/null 2>&1; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
D="$HOME/.ssh"
name_ok() { printf '%s' "$1" | grep -Eq '^[A-Za-z0-9._-]+$'; }
# Katalog domowy Windows przez interop WSL.
win_home() {
  wp=$(cd /mnt/c 2>/dev/null; cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')
  [ -n "$wp" ] || die "Nie mogę odczytać profilu Windows (interop WSL wyłączony?)."
  wslpath "$wp"
}
K="$OMNITUX_ROW_NAME"

case "$OMNITUX_ACTION" in
  list)
    have ssh-keygen || die "Brak OpenSSH. Zainstaluj pakiet openssh-client."
    [ -d "$D" ] || exit 0
    for pub in "$D"/*.pub; do
      [ -f "$pub" ] || continue
      n=$(basename "$pub" .pub)
      fp=$(ssh-keygen -lf "$pub" 2>/dev/null)          # 256 SHA256:xxx komentarz (ED25519)
      bits=$(echo "$fp" | awk '{print $1}')
      hash=$(echo "$fp" | awk '{print $2}')
      type=$(echo "$fp" | grep -Eo '\([A-Z0-9-]+\)$' | tr -d '()')
      comment=$(awk '{ $1=""; $2=""; sub(/^  /, ""); print }' "$pub")
      priv=nie; [ -f "$D/$n" ] && priv=tak
      printf '{"name":"%s","type":"%s","bits":"%s","comment":"%s","fingerprint":"%s","private":"%s"}\n' \
        "$(esc "$n")" "$type" "$bits" "$(esc "$comment")" "$hash" "$priv"
    done
    ;;
  generate)
    have ssh-keygen || die "Brak ssh-keygen. Zainstaluj openssh-client."
    T="${OMNITUX_SET_KEYTYPE:-ed25519}"
    n="${OMNITUX_SET_KEYNAME:-id_$T}"
    name_ok "$n" || die "Zła nazwa pliku klucza: $n"
    mkdir -p "$D" && chmod 700 "$D"
    [ -e "$D/$n" ] && die "Klucz $D/$n już istnieje. Zmień nazwę w ustawieniach pluginu."
    B=""; [ "$T" = rsa ] && B="-b 4096"
    # shellcheck disable=SC2086
    ssh-keygen -t "$T" $B -C "${OMNITUX_INPUT:-$(whoami)@$(hostname)}" -f "$D/$n" -N "${OMNITUX_SET_PASSPHRASE:-}" || exit 1
    echo; echo "Klucz publiczny (dodaj go np. w GitHub → Settings → SSH keys):"; cat "$D/$n.pub"
    ;;
  show) cat "$D/$K.pub" ;;
  clip)
    clip.exe < "$D/$K.pub" 2>/dev/null || /mnt/c/Windows/System32/clip.exe < "$D/$K.pub" || die "Nie mogę użyć schowka Windows."
    echo "Skopiowano klucz publiczny $K do schowka."
    ;;
  to-windows)
    W="$(win_home)/.ssh"; mkdir -p "$W"
    for f in "$D/$K" "$D/$K.pub"; do [ -f "$f" ] && cp -f "$f" "$W/" && echo "Skopiowano $(basename "$f") → $W"; done
    # Windows OpenSSH wymaga, by klucz prywatny byl dostepny tylko dla wlasciciela.
    if [ -f "$W/$K" ]; then
      u=$(cd /mnt/c; cmd.exe /c 'echo %USERNAME%' 2>/dev/null | tr -d '\r')
      icacls.exe "$(wslpath -w "$W/$K")" /inheritance:r /grant:r "$u:F" >/dev/null && echo "Ustawiono uprawnienia pliku dla $u."
    fi
    ;;
  from-windows)
    W="$(win_home)/.ssh"; [ -d "$W" ] || die "Brak folderu $W"
    mkdir -p "$D" && chmod 700 "$D"
    c=0
    for pub in "$W"/*.pub; do
      [ -f "$pub" ] || continue
      n=$(basename "$pub" .pub)
      if [ -e "$D/$n" ] || [ -e "$D/$n.pub" ]; then echo "Pomijam $n (już jest w Linuksie)"; continue; fi
      cp "$pub" "$D/$n.pub" && chmod 644 "$D/$n.pub"
      [ -f "$W/$n" ] && cp "$W/$n" "$D/$n" && chmod 600 "$D/$n"
      echo "Zaimportowano $n"; c=$((c+1))
    done
    [ -f "$W/config" ] && [ ! -f "$D/config" ] && cp "$W/config" "$D/config" && chmod 600 "$D/config" && echo "Zaimportowano config"
    echo "Gotowe: $c kluczy."
    ;;
  test)
    h="${OMNITUX_INPUT:-git@github.com}"
    ssh -T -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "$h" 2>&1
    echo "(GitHub odpowiada kodem 1 nawet przy udanym logowaniu: liczy się tekst „successfully authenticated”.)"
    exit 0
    ;;
  agent)
    eval "$(ssh-agent -s)" >/dev/null && ssh-add "$D/$K" </dev/null && echo "Dodano $K do ssh-agent tej sesji." ;;
  config) [ -f "$D/config" ] && cat "$D/config" || echo "Brak pliku ~/.ssh/config." ;;
  add-host)
    # wpis: alias uzytkownik@host[:port]
    set -- $OMNITUX_INPUT
    [ $# -eq 2 ] || die "Wpisz: alias użytkownik@host[:port], np. serwer jan@10.0.0.5:2222"
    a="$1"; uh="$2"; u="${uh%@*}"; hp="${uh#*@}"; h="${hp%:*}"; p=22; [ "$hp" != "$h" ] && p="${hp##*:}"
    name_ok "$a" || die "Zły alias."
    mkdir -p "$D" && chmod 700 "$D"
    printf '\nHost %s\n  HostName %s\n  User %s\n  Port %s\n' "$a" "$h" "$u" "$p" >> "$D/config"
    [ -n "$OMNITUX_SET_DEFAULTKEY" ] && printf '  IdentityFile ~/.ssh/%s\n' "$OMNITUX_SET_DEFAULTKEY" >> "$D/config"
    chmod 600 "$D/config"; echo "Dodano host $a. Połącz: ssh $a"
    ;;
  copy-id)
    [ -n "$OMNITUX_INPUT" ] || die "Podaj użytkownik@host."
    echo "Za chwilę serwer zapyta o hasło."
    ssh-copy-id -i "$D/$K.pub" $OMNITUX_INPUT
    ;;
  delete)
    name_ok "$K" || die "Zła nazwa."
    rm -f "$D/$K" "$D/$K.pub" && echo "Usunięto $K"
    ;;
  *) die "Nieznana akcja: $OMNITUX_ACTION" ;;
esac
