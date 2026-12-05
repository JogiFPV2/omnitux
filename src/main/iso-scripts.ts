/**
 * Skrypty sh uruchamiane jako root w pomocniku (Alpine) i w nowej dystrybucji.
 * Pisane w czystym sh (busybox ash), bez skladni ${...}, zeby nie mieszala sie z szablonami TS.
 */

/**
 * Wspolna czesc: montowanie warstw systemu wprost z pliku ISO (loop z przesunieciem, bez modulu iso9660).
 * Argumenty: $1 = ISO, $2 = plik wynikowy albo "-", dalej warstwy "przesuniecie:rozmiar" od dolnej.
 */
export const MOUNT = String.raw`
set -e
# Sciezki Windows (C:\...) zamieniamy na linuksowe (/mnt/c/...).
lp() { case "$1" in [A-Za-z]:*) wslpath -u "$1" ;; *) echo "$1" ;; esac; }
ISO=$(lp "$1")
OUTF=""
[ "$2" != "-" ] && OUTF=$(lp "$2")
shift 2
# Kazde uruchomienie ma wlasny folder: odczyt ISO w czasie innej instalacji nie odmontuje jej warstw.
W=/tmp/omnitux-iso-$$
umount_dir() {
  # Odmontowanie w odwrotnej kolejnosci niz montowanie (obraz rootfs.img lezy wewnatrz warstwy).
  for m in $(grep " $1/" /proc/mounts | awk '{print $2}' | tac); do umount "$m" 2>/dev/null || umount -l "$m" 2>/dev/null || true; done
  for d in $(tac $1/loops 2>/dev/null); do losetup -d "$d" 2>/dev/null || true; done
  grep -q " $1/" /proc/mounts || rm -rf "$1"
}
cleanup() {
  cd /
  umount_dir $W
}
# Pozostalosci po przerwanych uruchomieniach (proces juz nie zyje).
for old in /tmp/omnitux-iso /tmp/omnitux-iso-*; do
  [ -d "$old" ] || continue
  p=$(echo "$old" | sed -n 's/.*-\([0-9][0-9]*\)$/\1/p')
  [ -n "$p" ] && [ -d /proc/$p ] && continue
  umount_dir "$old"
done
mkdir -p $W/root
: > $W/loops
trap cleanup EXIT INT TERM
[ -f "$ISO" ] || { echo "Nie widzę pliku ISO w WSL: $ISO" >&2; exit 3; }

# Doinstalowanie narzedzia w pomocniku, gdy go brakuje (cicho; brak sieci = brak narzedzia).
need() { command -v "$1" >/dev/null 2>&1 || apk add --no-cache "$2" >/dev/null 2>&1 || true; command -v "$1" >/dev/null 2>&1; }

SPECS="$*"
i=0
SQOFF=""
SQLEN=""
LOWER=""
for spec in "$@"; do
  i=$((i + 1))
  off=$(echo "$spec" | cut -d: -f1)
  len=$(echo "$spec" | cut -d: -f2)
  fs=$(echo "$spec" | cut -d: -f3)
  [ -n "$fs" ] || fs=squashfs
  mkdir -p $W/l$i
  # Kompresja, ktorej jadro WSL nie zna (np. zstd): squashfs czytany w przestrzeni uzytkownika.
  if [ "$fs" = squashfuse ]; then
    command -v squashfuse >/dev/null 2>&1 || apk add --no-cache squashfuse fuse >/dev/null 2>&1 || { echo "Nie mogę zainstalować squashfuse w pomocniku (brak sieci?)." >&2; exit 5; }
    modprobe fuse 2>/dev/null || true
    # squashfuse_ll (niskopoziomowy, wielowatkowy) jest wyraznie szybszy od zwyklego squashfuse.
    SQF=squashfuse
    command -v squashfuse_ll >/dev/null 2>&1 && SQF=squashfuse_ll
    $SQF -o "offset=$off" "$ISO" $W/l$i 2>$W/err || squashfuse -o "offset=$off" "$ISO" $W/l$i 2>$W/err || { echo "Nie mogę zamontować warstwy $i (squashfuse): $(cat $W/err)" >&2; exit 5; }
    SQOFF=$off
    SQLEN=$len
    if [ -z "$LOWER" ]; then LOWER=$W/l$i; else LOWER=$W/l$i:$LOWER; fi
    continue
  fi
  dev=$(losetup -f --show -r -o "$off" --sizelimit "$len" "$ISO")
  echo "$dev" >> $W/loops
  [ "$fs" = erofs ] && { modprobe erofs 2>/dev/null || true; }
  if ! mount -t "$fs" -o ro "$dev" $W/l$i 2>$W/err; then
    if [ "$fs" = erofs ]; then
      echo "Nie mogę zamontować warstwy $i (EROFS): $(cat $W/err). Jądro WSL nie ma włączonej obsługi EROFS. Pomóc może „wsl --update”." >&2
    else
      echo "Nie mogę zamontować warstwy $i: $(cat $W/err)" >&2
    fi
    exit 5
  fi
  if [ -z "$LOWER" ]; then LOWER=$W/l$i; else LOWER=$W/l$i:$LOWER; fi
done
[ $i -gt 0 ] || { echo "Brak warstw systemu." >&2; exit 4; }
if [ $i = 1 ]; then
  mount --bind $W/l1 $W/root
else
  mount -t overlay overlay -o ro,lowerdir=$LOWER $W/root
fi
R=$W/root
# Fedora, openSUSE, Void: w squashfs lezy obraz calego systemu (LiveOS/rootfs.img albo ext3fs.img).
if [ ! -d $R/etc ]; then
  for img in $R/LiveOS/rootfs.img $R/LiveOS/ext3fs.img $R/rootfs.img; do
    if [ -f "$img" ]; then
      dev=$(losetup -f --show -r "$img")
      echo "$dev" >> $W/loops
      mkdir -p $W/inner
      mount -o ro "$dev" $W/inner 2>$W/err || mount -t ext4 -o ro,noload "$dev" $W/inner 2>$W/err || { echo "Nie mogę zamontować obrazu systemu $img: $(cat $W/err)" >&2; exit 6; }
      R=$W/inner
      break
    fi
  done
fi
[ -d $R/etc ] || { echo "W obrazie nie ma systemu plików Linuxa (brak /etc)." >&2; exit 7; }

# Rozmiar systemu po rozpakowaniu (KB). Liczenie plik po pliku (du) przez FUSE i dysk Windows trwa minuty,
# wiec: obraz ext4 -> zajete miejsce z df; squashfs -> suma rozmiarow z metadanych (unsquashfs -lls, bez danych).
size_kb() {
  if [ "$R" = "$W/inner" ]; then df -k $R | awk 'NR==2{print $3}'; return; fi
  if need unsquashfs squashfs-tools; then
    t=0
    for spec in $SPECS; do
      f=$(echo "$spec" | cut -d: -f3)
      case "$f" in squashfs|squashfuse|"") ;; *) t=-1; break ;; esac
      k=$(unsquashfs -o "$(echo "$spec" | cut -d: -f1)" -lls "$ISO" 2>/dev/null | awk '{s+=$3} END{print int(s/1024)}')
      [ -n "$k" ] && [ "$k" -gt 0 ] || { t=-1; break; }
      t=$((t + k))
    done
    [ "$t" -gt 0 ] && { echo $t; return; }
  fi
  du -sk $R 2>/dev/null | awk '{print $1}'
}

# Caly system jako tar na stdout. XINC = ktore xattr zabrac (domyslnie tylko capabilities).
mk_tar() {
  # Jedna warstwa squashfs bez wbudowanego jadru zstd: sqfs2tar czyta obraz wprost (ok. 2x szybciej niz tar przez FUSE).
  [ -n "$XINC" ] || XINC=security.capability
  if [ $i = 1 ] && [ -n "$SQOFF" ] && [ "$R" = "$W/root" ] && need sqfs2tar squashfs-tools-ng; then
    dev=$(losetup -f --show -r -o "$SQOFF" --sizelimit "$SQLEN" "$ISO")
    echo "$dev" >> $W/loops
    echo ">>> sqfs2tar (bez FUSE)" >&2
    sqfs2tar -r . "$dev"
  else
    cd $R
    tar --numeric-owner --xattrs --xattrs-include="$XINC" -cpf - \
      --exclude=./proc/* --exclude=./sys/* --exclude=./dev/* --exclude=./run/* --exclude=./tmp/* \
      --exclude=./swapfile --exclude=./swap.img .
    cd /
  fi
}
`

/** Wypisuje dane o systemie z ISO jako KEY=VALUE. */
export const DETECT = MOUNT + String.raw`
osr=$R/etc/os-release
[ -f $osr ] || osr=$R/usr/lib/os-release
get() { grep "^$1=" $osr 2>/dev/null | head -n1 | cut -d= -f2- | sed 's/^"//; s/"$//'; }
echo "@@OMNITUX_BEGIN@@"
echo "id=$(get ID)"
echo "idLike=$(get ID_LIKE)"
echo "name=$(get PRETTY_NAME)"
echo "version=$(get VERSION_ID)"
echo "sizeKb=$(size_kb)"
echo "@@OMNITUX_END@@"
`

/** Pakuje system z ISO do pliku tar. $2 = plik wynikowy (sciezka w Linuksie). Postep: linie "@@P <bajty>". */
export const BUILD = MOUNT + String.raw`
OUT=$OUTF
( set -o pipefail ) 2>/dev/null && set -o pipefail
# Komunikaty ida na stderr: przy instalacji strumieniowej stdout to sam plik tar (prosto do wsl --import).
# Postep: same liczby (bajty) z pv na stderr albo "@@P bajty" z punktow kontrolnych tar.
if need pv pv; then
  if [ -n "$OUT" ]; then echo ">>> Pakowanie systemu do $OUT" >&2; mk_tar | pv -f -n -b -i 1 > "$OUT"
  else echo ">>> Rozpakowanie prosto do WSL" >&2; mk_tar | pv -f -n -b -i 1
  fi
else
  if [ -n "$OUT" ]; then echo ">>> Pakowanie systemu do $OUT" >&2; mk_tar > "$OUT"
  else echo ">>> Rozpakowanie prosto do WSL" >&2; mk_tar
  fi
fi
[ -n "$OUT" ] && echo ">>> Spakowano: $(du -k "$OUT" | awk '{print $1}') KB" >&2
true
`

/**
 * Konfiguracja nowej dystrybucji (jako root, raz po imporcie).
 * $1 = uzytkownik, $2 = hostname, $3 = systemd (1/0). Haslo: pierwsza linia stdin.
 */
export const CONFIGURE = String.raw`
set -e
U=$1
H=$2
SD=$3
IFS= read -r PASS || true
fam=other
if command -v dpkg >/dev/null 2>&1; then fam=debian
elif [ -f /etc/arch-release ] || command -v pacman >/dev/null 2>&1; then fam=arch
elif command -v zypper >/dev/null 2>&1; then fam=suse
elif command -v dnf >/dev/null 2>&1 || command -v dnf5 >/dev/null 2>&1 || command -v yum >/dev/null 2>&1; then fam=fedora
elif command -v xbps-install >/dev/null 2>&1; then fam=void
elif command -v emerge >/dev/null 2>&1; then fam=gentoo
fi
echo ">>> Rodzina: $fam"
# Bez systemd (Void, Gentoo z OpenRC) nie wlaczamy go w WSL.
if [ ! -x /lib/systemd/systemd ] && [ ! -x /usr/lib/systemd/systemd ]; then SD=0; fi

echo ">>> Porządki po systemie live"
: > /etc/fstab
rm -f /etc/resolv.conf
[ -f /etc/machine-id ] && : > /etc/machine-id
mkdir -p /etc/cloud && touch /etc/cloud/cloud-init.disabled
rm -f /etc/sudoers.d/casper /etc/sudoers.d/live /etc/sudoers.d/g_wheel 2>/dev/null || true
if [ $fam = debian ]; then
  export DEBIAN_FRONTEND=noninteractive
  rm -f /var/lib/dpkg/lock* /var/cache/apt/archives/lock 2>/dev/null || true
  live=$(dpkg -l casper live-boot live-boot-initramfs-tools live-boot-doc live-config live-config-doc live-config-systemd live-tools ubiquity ubiquity-casper 'calamares*' 2>/dev/null | awk '/^ii/ {print $2}' | tr '\n' ' ')
  if [ -n "$live" ]; then dpkg --purge --force-depends $live >/dev/null 2>&1 || true; fi
elif [ $fam = arch ]; then
  rm -rf /etc/systemd/system/getty@tty1.service.d /etc/mkinitcpio.conf.d/archiso.conf /etc/systemd/system/pacman-init.service /etc/systemd/system/choose-mirror.service /etc/systemd/system/etc-pacman.d-gnupg.mount 2>/dev/null || true
  rm -f /etc/systemd/system/multi-user.target.wants/pacman-init.service /etc/systemd/system/multi-user.target.wants/choose-mirror.service 2>/dev/null || true
  rm -f /root/.automated_script.sh /root/.zlogin 2>/dev/null || true
  if command -v pacman-key >/dev/null 2>&1; then
    echo ">>> Klucze pacman"
    rm -rf /etc/pacman.d/gnupg
    pacman-key --init >/dev/null 2>&1 || true
    pacman-key --populate >/dev/null 2>&1 || true
  fi
elif [ $fam = fedora ]; then
  # Uslugi systemu live (konto liveuser, instalator Anaconda) nie sa potrzebne.
  mkdir -p /etc/systemd/system
  for s in livesys livesys-late anaconda initial-setup initial-setup-graphical; do ln -sf /dev/null /etc/systemd/system/$s.service; done
  userdel -r liveuser >/dev/null 2>&1 || true
  rm -f /etc/sudoers.d/liveuser 2>/dev/null || true
elif [ $fam = suse ]; then
  userdel -r linux >/dev/null 2>&1 || true
  rm -f /etc/sudoers.d/linux /etc/sudoers.d/kiwi 2>/dev/null || true
elif [ $fam = void ]; then
  userdel -r anon >/dev/null 2>&1 || true
  rm -f /etc/sudoers.d/99-void-live 2>/dev/null || true
fi

echo ">>> Blokada jądra i sterownika NVIDIA (WSL używa własnego jądra i sterownika GPU z Windows)"
if [ $fam = debian ]; then
  mkdir -p /etc/apt/preferences.d
  printf 'Package: linux-image* linux-headers* linux-modules* nvidia-* libnvidia-* firmware-nvidia* xserver-xorg-video-nvidia*\nPin: version *\nPin-Priority: -1\n' > /etc/apt/preferences.d/omnitux-wsl
elif [ $fam = arch ] && [ -f /etc/pacman.conf ] && ! grep -q '^# OMNITUX-WSL' /etc/pacman.conf; then
  sed -i '/^\[options\]/a # OMNITUX-WSL: WSL ma własne jądro i sterownik GPU\nIgnorePkg = linux linux-lts linux-zen linux-hardened linux-headers nvidia nvidia-dkms nvidia-lts nvidia-open nvidia-open-dkms' /etc/pacman.conf
elif [ $fam = fedora ] && [ -f /etc/dnf/dnf.conf ] && ! grep -q 'OMNITUX-WSL' /etc/dnf/dnf.conf; then
  printf '# OMNITUX-WSL: WSL ma własne jądro i sterownik GPU\nexcludepkgs=kernel kernel-core kernel-modules* kernel-devel* akmod-nvidia* kmod-nvidia* xorg-x11-drv-nvidia*\n' >> /etc/dnf/dnf.conf
elif [ $fam = suse ]; then
  mkdir -p /etc/zypp
  if ! grep -q 'kernel-default' /etc/zypp/locks 2>/dev/null; then
    for p in 'kernel-default*' 'kernel-firmware-nvidia*' 'nvidia-*'; do
      printf '\ntype: package\nmatch_type: glob\ncase_sensitive: on\nsolvable_name: %s\n' "$p" >> /etc/zypp/locks
    done
  fi
elif [ $fam = void ]; then
  mkdir -p /etc/xbps.d
  printf 'ignorepkg=linux\nignorepkg=linux-headers\nignorepkg=linux-firmware-nvidia\n' > /etc/xbps.d/90-omnitux-wsl.conf
  xbps-pkgdb -m hold linux >/dev/null 2>&1 || true
elif [ $fam = gentoo ]; then
  mkdir -p /etc/portage/package.mask
  printf 'sys-kernel/gentoo-kernel\nsys-kernel/gentoo-kernel-bin\nsys-kernel/gentoo-sources\nx11-drivers/nvidia-drivers\n' > /etc/portage/package.mask/omnitux-wsl
fi

echo ">>> Usługi niepotrzebne w WSL"
mkdir -p /etc/systemd/system
for s in NetworkManager NetworkManager-wait-online NetworkManager-dispatcher networking ifupdown-wait-online systemd-networkd-wait-online ModemManager wpa_supplicant plymouth-start plymouth-quit plymouth-quit-wait plymouth-read-write systemd-timesyncd cloud-init cloud-init-local cloud-config cloud-final snapd.seeded; do
  ln -sf /dev/null /etc/systemd/system/$s.service
done
if [ -d /usr/lib/systemd/system ] || [ -d /lib/systemd/system ]; then
  ln -sf /lib/systemd/system/multi-user.target /etc/systemd/system/default.target 2>/dev/null || true
  [ -e /lib/systemd/system/multi-user.target ] || ln -sf /usr/lib/systemd/system/multi-user.target /etc/systemd/system/default.target
fi

echo ">>> Nazwa komputera: $H"
echo "$H" > /etc/hostname

echo ">>> Konto: $U"
if ! id "$U" >/dev/null 2>&1; then
  if [ $fam = debian ]; then grp=sudo; else grp=wheel; fi
  getent group $grp >/dev/null 2>&1 || groupadd $grp
  extra=""
  # video i render: dostep do GPU w WSLg (/dev/dri), bez tego Hyprland i akceleracja nie dzialaja.
  for g in adm users video render; do getent group $g >/dev/null 2>&1 && extra="$extra,$g"; done
  useradd -m -s /bin/bash -G "$grp$extra" "$U"
fi
for g in video render; do getent group $g >/dev/null 2>&1 && { usermod -aG $g "$U" 2>/dev/null || true; }; done
if [ -n "$PASS" ]; then echo "$U:$PASS" | chpasswd; fi
if [ $fam != debian ]; then
  mkdir -p /etc/sudoers.d
  {
    # openSUSE domyslnie pyta o haslo roota (targetpw); w WSL uzywamy hasla uzytkownika.
    echo 'Defaults:%wheel !targetpw'
    echo '%wheel ALL=(ALL:ALL) ALL'
  } > /etc/sudoers.d/10-omnitux-wheel
  chmod 440 /etc/sudoers.d/10-omnitux-wheel
  if ! command -v sudo >/dev/null 2>&1; then echo "!!! W tym systemie nie ma sudo. Zainstaluj je jako root (wsl -u root)."; fi
fi

echo ">>> /etc/wsl.conf"
{
  echo "[boot]"
  if [ "$SD" = 1 ]; then echo "systemd=true"; else echo "systemd=false"; fi
  echo ""
  echo "[user]"
  echo "default=$U"
  echo ""
  echo "[network]"
  echo "hostname=$H"
  echo "generateHosts=true"
  echo "generateResolvConf=true"
} > /etc/wsl.conf
printf '127.0.0.1\tlocalhost\n127.0.1.1\t%s\n' "$H" > /etc/hosts
echo ">>> Gotowe"
`
