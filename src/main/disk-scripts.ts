/**
 * Skrypty sh dla dyskow fizycznych. Dysk jest podlaczony do WSL przez "wsl --mount --bare",
 * a partycje znajdujemy po ich GUID (PARTUUID), wiec nigdy nie zgadujemy nazwy /dev/sdX.
 */
import { MOUNT } from './iso-scripts'

/** Szukanie partycji po PARTUUID (dysk pojawia sie w WSL po chwili). */
const FIND = String.raw`
find_part() {
  want=$(echo "$1" | tr 'A-F' 'a-f' | tr -d '{}')
  n=0
  while [ $n -lt 30 ]; do
    for d in $(lsblk -lnpo NAME,TYPE | awk '$2 == "part" {print $1}'); do
      pu=$(blkid -s PARTUUID -o value "$d" 2>/dev/null | tr 'A-F' 'a-f')
      [ "$pu" = "$want" ] && { echo "$d"; return 0; }
    done
    n=$((n + 1))
    sleep 1
  done
  return 1
}
`

/**
 * Formatowanie jednej partycji systemem plikow Linuxa.
 * $1 = PARTUUID, $2 = ext4 | btrfs | xfs | swap | fat32, $3 = etykieta (moze byc pusta).
 */
export const FORMAT_PART = FIND + String.raw`
set -e
dev=$(find_part "$1") || { echo "Nie widzę partycji $1 w WSL." >&2; exit 3; }
grep -q "^$dev " /proc/mounts && { echo "Partycja $dev jest zamontowana. Przerywam." >&2; exit 4; }
L="$3"
echo ">>> Formatowanie $dev jako $2"
case "$2" in
  ext4) if [ -n "$L" ]; then mkfs.ext4 -F -q -L "$L" "$dev"; else mkfs.ext4 -F -q "$dev"; fi ;;
  btrfs) if [ -n "$L" ]; then mkfs.btrfs -f -L "$L" "$dev"; else mkfs.btrfs -f "$dev"; fi ;;
  xfs) if [ -n "$L" ]; then mkfs.xfs -f -L "$L" "$dev"; else mkfs.xfs -f "$dev"; fi ;;
  swap) if [ -n "$L" ]; then mkswap -L "$L" "$dev"; else mkswap "$dev"; fi ;;
  fat32) if [ -n "$L" ]; then mkfs.vfat -F 32 -n "$L" "$dev"; else mkfs.vfat -F 32 "$dev"; fi ;;
  *) echo "Nieznany system plików: $2" >&2; exit 5 ;;
esac
sync
echo ">>> Gotowe"
`

/** Sprawdza ext2/3/4 (bez montowania) i podaje najmniejszy rozmiar w bajtach: "@@MIN n". $1 = PARTUUID. */
export const EXT_MIN = FIND + String.raw`
set -e
dev=$(find_part "$1") || { echo "Nie widzę partycji $1 w WSL." >&2; exit 3; }
grep -q "^$dev " /proc/mounts && { echo "Partycja $dev jest zamontowana. Przerywam." >&2; exit 4; }
e2fsck -f -n "$dev" >/tmp/omnitux-fsck 2>&1 || { cat /tmp/omnitux-fsck >&2; exit 6; }
bs=$(dumpe2fs -h "$dev" 2>/dev/null | awk '/^Block size:/ {print $3}')
min=$(resize2fs -P "$dev" 2>/dev/null | awk '{print $NF}')
[ -n "$bs" ] && [ -n "$min" ] || exit 7
echo "@@MIN $((bs * min))"
`

/**
 * Zmiana rozmiaru partycji ext2/3/4. $1 = PARTUUID, $2 = obecny rozmiar w bajtach, $3 = nowy rozmiar w bajtach.
 * Zmniejszanie: najpierw system plikow, potem wpis w tablicy. Powiekszanie: odwrotnie. Dzieki temu
 * system plikow nigdy nie jest wiekszy niz partycja, nawet gdy cos przerwie prace w srodku.
 */
export const EXT_RESIZE = FIND + String.raw`
set -e
dev=$(find_part "$1") || { echo "Nie widzę partycji $1 w WSL." >&2; exit 3; }
grep -q "^$dev " /proc/mounts && { echo "Partycja $dev jest zamontowana. Przerywam." >&2; exit 4; }
now=$(blockdev --getsize64 "$dev")
[ "$now" = "$2" ] || { echo "Partycja ma inny rozmiar niż w planie ($now zamiast $2). Przerywam." >&2; exit 5; }
disk=/dev/$(lsblk -no PKNAME "$dev" | head -n1)
num=$(cat "/sys/class/block/$(basename "$dev")/partition")
ss=$(blockdev --getss "$disk")
check() { r=0; e2fsck -f -p "$dev" || r=$?; [ $r -le 1 ] || { echo "Sprawdzenie systemu plików wykryło błędy ($r)." >&2; exit 6; }; }
entry() {
  echo ",$(($1 / ss))" | sfdisk --no-reread --no-tell-kernel -N "$num" "$disk"
  sync
  partx -u -n "$num" "$disk"
  got=$(blockdev --getsize64 "$dev")
  [ "$got" = "$1" ] || { echo "Rozmiar partycji po zmianie: $got, miało być $1." >&2; exit 8; }
}
check
if [ "$3" -lt "$2" ]; then
  resize2fs "$dev" "$(($3 / 1024))K"
  sync
  entry "$3"
else
  entry "$3"
  resize2fs "$dev"
fi
check
sync
echo ">>> Gotowe"
`

/**
 * Konfiguracja systemu zainstalowanego na dysku (w chroot). Argumenty:
 * $1 uzytkownik, $2 hostname, $3 jezyk (np. pl_PL.UTF-8), $4 strefa czasowa, $5 uklad klawiatury, $6 nazwa w menu startowym.
 * Haslo: pierwsza linia stdin. Jadro z ISO czeka w /tmp/omnitux-vmlinuz.
 */
export const CHROOT_CONFIGURE = String.raw`
set -e
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C
U=$1
H=$2
LOC=$3
TZN=$4
KM=$5
BLID=$6
IFS= read -r PASS || true
fam=other
if command -v dpkg >/dev/null 2>&1; then fam=debian
elif [ -f /etc/arch-release ] || command -v pacman >/dev/null 2>&1; then fam=arch
fi
echo ">>> Rodzina: $fam"
[ $fam = other ] && { echo "Instalacja na dysk obsługuje na razie rodziny Debian/Ubuntu i Arch." >&2; exit 10; }

kver=$(ls /lib/modules 2>/dev/null | sort -V | tail -n1)
[ -n "$kver" ] || kver=$(ls /usr/lib/modules 2>/dev/null | sort -V | tail -n1)
[ -n "$kver" ] || { echo "W obrazie nie ma modułów jądra." >&2; exit 11; }
echo ">>> Jądro: $kver"

echo ">>> Porządki po systemie live"
rm -f /etc/sudoers.d/casper /etc/sudoers.d/live /etc/sudoers.d/g_wheel 2>/dev/null || true
[ -f /etc/machine-id ] && : > /etc/machine-id
rm -f /var/lib/dbus/machine-id 2>/dev/null || true
if [ $fam = debian ]; then
  export DEBIAN_FRONTEND=noninteractive
  rm -f /var/lib/dpkg/lock* /var/cache/apt/archives/lock 2>/dev/null || true
  live=$(dpkg -l casper live-boot live-boot-initramfs-tools live-config live-config-systemd live-tools ubiquity ubiquity-casper 'calamares*' 'ubuntu-desktop-bootstrap' 'ubuntu-desktop-provision' 2>/dev/null | awk '/^ii/ {print $2}' | tr '\n' ' ')
  if [ -n "$live" ]; then dpkg --purge --force-depends $live >/dev/null 2>&1 || true; fi
  rm -f /etc/initramfs-tools/conf.d/casper* 2>/dev/null || true
else
  rm -rf /etc/systemd/system/getty@tty1.service.d /etc/mkinitcpio.conf.d/archiso.conf /etc/systemd/system/pacman-init.service /etc/systemd/system/choose-mirror.service /etc/systemd/system/etc-pacman.d-gnupg.mount 2>/dev/null || true
  rm -f /etc/systemd/system/multi-user.target.wants/pacman-init.service /etc/systemd/system/multi-user.target.wants/choose-mirror.service 2>/dev/null || true
  rm -f /root/.automated_script.sh /root/.zlogin /etc/systemd/system/cloud-init* 2>/dev/null || true
  if command -v pacman-key >/dev/null 2>&1; then
    rm -rf /etc/pacman.d/gnupg
    pacman-key --init >/dev/null 2>&1 || true
    pacman-key --populate >/dev/null 2>&1 || true
  fi
fi

echo ">>> Nazwa komputera: $H"
echo "$H" > /etc/hostname
printf '127.0.0.1\tlocalhost\n127.0.1.1\t%s\n::1\tlocalhost ip6-localhost ip6-loopback\n' "$H" > /etc/hosts

echo ">>> Język, strefa czasowa i klawiatura"
if [ -f /etc/locale.gen ]; then
  sed -i "s/^# *\($LOC\)/\1/" /etc/locale.gen
  grep -q "^$LOC" /etc/locale.gen || echo "$LOC UTF-8" >> /etc/locale.gen
fi
if command -v locale-gen >/dev/null 2>&1; then
  if [ $fam = debian ] && [ ! -f /etc/locale.gen ]; then locale-gen "$LOC" >/dev/null 2>&1 || true; else locale-gen >/dev/null 2>&1 || true; fi
fi
if [ $fam = debian ]; then echo "LANG=$LOC" > /etc/default/locale; fi
echo "LANG=$LOC" > /etc/locale.conf
if [ -f "/usr/share/zoneinfo/$TZN" ]; then
  ln -sf "/usr/share/zoneinfo/$TZN" /etc/localtime
  echo "$TZN" > /etc/timezone
fi
echo "KEYMAP=$KM" > /etc/vconsole.conf
if [ -f /etc/default/keyboard ]; then
  sed -i "s/^XKBLAYOUT=.*/XKBLAYOUT=\"$KM\"/" /etc/default/keyboard
else
  mkdir -p /etc/X11/xorg.conf.d
  printf 'Section "InputClass"\n  Identifier "system-keyboard"\n  MatchIsKeyboard "on"\n  Option "XkbLayout" "%s"\nEndSection\n' "$KM" > /etc/X11/xorg.conf.d/00-keyboard.conf
fi

echo ">>> Konto: $U"
if ! id "$U" >/dev/null 2>&1; then
  if [ $fam = arch ]; then grp=wheel; else grp=sudo; fi
  getent group $grp >/dev/null 2>&1 || groupadd $grp
  extra=""
  for g in adm users audio video plugdev netdev lpadmin cdrom dip; do getent group $g >/dev/null 2>&1 && extra="$extra,$g"; done
  useradd -m -s /bin/bash -G "$grp$extra" "$U"
fi
if [ -n "$PASS" ]; then echo "$U:$PASS" | chpasswd; fi
if [ $fam = arch ]; then
  mkdir -p /etc/sudoers.d
  echo '%wheel ALL=(ALL:ALL) ALL' > /etc/sudoers.d/10-omnitux-wheel
  chmod 440 /etc/sudoers.d/10-omnitux-wheel
fi

echo ">>> Sieć"
if command -v systemctl >/dev/null 2>&1; then
  for s in NetworkManager systemd-timesyncd; do systemctl enable $s >/dev/null 2>&1 || true; done
fi

# Pakiety startowe z katalogu pool w ISO (GRUB EFI, shim, jadro). Obraz live ich nie zawiera.
if [ $fam = debian ] && ls /tmp/omnitux-debs/*.deb >/dev/null 2>&1; then
  echo ">>> Pakiety startowe z ISO"
  for f in /tmp/omnitux-debs/linux-*.deb; do
    [ -f "$f" ] || continue
    case "$(basename "$f")" in linux-image-"$kver"_*|linux-modules-"$kver"_*) ;; *) rm -f "$f" ;; esac
  done
  export DEBIAN_FRONTEND=noninteractive
  # GRUB dla BIOS (grub-pc) z obrazu live wyklucza sie z GRUB dla UEFI.
  if ls /tmp/omnitux-debs/grub-efi-amd64_*.deb >/dev/null 2>&1; then
    dpkg --purge grub-pc >/dev/null 2>&1 || dpkg --remove --force-depends grub-pc >/dev/null 2>&1 || true
  fi
  dpkg -i /tmp/omnitux-debs/*.deb || echo "Część pakietów z ISO nie dała się zainstalować."
fi
rm -rf /tmp/omnitux-debs
if [ ! -d /usr/lib/grub/x86_64-efi ]; then
  echo ">>> Pobieram GRUB z sieci"
  if [ $fam = debian ]; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq || true
    apt-get remove -y -qq grub-pc >/dev/null 2>&1 || true
    apt-get install -y -qq grub-efi-amd64 efibootmgr || true
    apt-get install -y -qq shim-signed grub-efi-amd64-signed || true
  else
    pacman-key --init >/dev/null 2>&1 || true
    pacman-key --populate >/dev/null 2>&1 || true
    pacman -Sy --noconfirm --needed grub efibootmgr || true
  fi
fi

echo ">>> Jądro i initramfs"
if [ $fam = debian ]; then
  [ -f /boot/vmlinuz-$kver ] || cp /tmp/omnitux-vmlinuz /boot/vmlinuz-$kver
  if command -v update-initramfs >/dev/null 2>&1; then
    update-initramfs -c -k $kver >/dev/null 2>&1 || update-initramfs -u -k $kver
  elif command -v dracut >/dev/null 2>&1; then
    dracut --force /boot/initrd.img-$kver $kver
  else
    echo "Brak narzędzia do initramfs (initramfs-tools albo dracut)." >&2; exit 12
  fi
else
  preset=$(ls /etc/mkinitcpio.d/*.preset 2>/dev/null | head -n1)
  kfile=""
  [ -n "$preset" ] && kfile=$(grep '^ALL_kver=' "$preset" | head -n1 | cut -d= -f2 | tr -d "\"'")
  case "$kfile" in /boot/*) ;; *) kfile=/boot/vmlinuz-linux ;; esac
  [ -f "$kfile" ] || cp /tmp/omnitux-vmlinuz "$kfile"
  base=$(basename "$kfile" | sed 's/^vmlinuz-//')
  # Preset z archiso tworzy obraz dla nosnika live; zastepujemy go zwyklym.
  printf 'ALL_kver="%s"\nPRESETS=(%s)\ndefault_image="/boot/initramfs-%s.img"\nfallback_image="/boot/initramfs-%s-fallback.img"\nfallback_options="-S autodetect"\n' "$kfile" "'default' 'fallback'" "$base" "$base" > /etc/mkinitcpio.d/$base.preset
  [ -n "$preset" ] && [ "$preset" != "/etc/mkinitcpio.d/$base.preset" ] && rm -f "$preset"
  sed -i 's/archiso[a-z_]*//g' /etc/mkinitcpio.conf 2>/dev/null || true
  mkinitcpio -P
fi
rm -f /tmp/omnitux-vmlinuz

echo ">>> Program startowy GRUB"
command -v grub-install >/dev/null 2>&1 || { echo "W tym obrazie nie ma GRUB (grub-install). Nie mogę przygotować startu." >&2; exit 13; }
[ -d /usr/lib/grub/x86_64-efi ] || { echo "W tym obrazie nie ma GRUB dla UEFI (x86_64-efi), a pobranie z sieci się nie udało." >&2; exit 14; }
SB=""
if [ -f /usr/lib/grub/x86_64-efi-signed/grubx64.efi.signed ] && ls /usr/lib/shim/shimx64.efi.signed* >/dev/null 2>&1; then
  SB=--uefi-secure-boot
  echo "Secure Boot: podpisany shim i GRUB"
  # Podpisany GRUB szuka grub.cfg w katalogu wpisanym na stale (np. /EFI/ubuntu, /EFI/debian).
  sdir=$(grep -a -o '/EFI/[A-Za-z0-9_-]*' /usr/lib/grub/x86_64-efi-signed/grubx64.efi.signed 2>/dev/null | head -n1 | cut -d/ -f3)
  [ -n "$sdir" ] && BLID=$sdir
fi
grub-install --target=x86_64-efi --efi-directory=/boot/efi --bootloader-id="$BLID" --no-nvram $SB
grub-install --target=x86_64-efi --efi-directory=/boot/efi --removable --no-nvram $SB
# Program "fallback" z shim dopisuje wpisy na POCZATEK kolejnosci startu. Windows ma zostac domyslny.
rm -f /boot/efi/EFI/BOOT/fbx64.efi
if [ -f /etc/default/grub ]; then
  sed -i 's/^GRUB_TIMEOUT_STYLE=.*/GRUB_TIMEOUT_STYLE=menu/; s/^GRUB_TIMEOUT=.*/GRUB_TIMEOUT=5/' /etc/default/grub
  grep -q '^GRUB_DISABLE_OS_PROBER' /etc/default/grub || echo 'GRUB_DISABLE_OS_PROBER=true' >> /etc/default/grub
fi
if command -v update-grub >/dev/null 2>&1; then update-grub; else grub-mkconfig -o /boot/grub/grub.cfg; fi
echo "$BLID" > /tmp/omnitux-efidir
echo ">>> Konfiguracja zakończona"
`

/**
 * Instalacja z ISO na dysk. Argumenty: $1 ISO, $2 PARTUUID EFI, $3 PARTUUID systemu, $4 jadro w ISO ("przesuniecie:rozmiar"),
 * $5 uzytkownik, $6 hostname, $7 jezyk, $8 strefa, $9 klawiatura, $10 nazwa w menu startowym,
 * $11 pakiety .deb z ISO ("przesuniecie:rozmiar:nazwa,..." albo "-"), dalej warstwy systemu.
 * Haslo: stdin. Postep: "@@TOTAL kb", "@@P bajty", na koniec "@@EFI \EFI\...\plik.efi".
 */
export const DISK_INSTALL =
  FIND +
  String.raw`
A_ISO=$1; A_ESP=$2; A_ROOT=$3; A_KERNEL=$4; A_USER=$5; A_HOST=$6; A_LOC=$7; A_TZ=$8; A_KM=$9
shift 9
A_BLID=$1
A_DEBS=$2
shift 2
IFS= read -r A_PASS || true
set -- "$A_ISO" - "$@"
` +
  MOUNT +
  String.raw`
ESPD=$(find_part "$A_ESP") || { echo "Nie widzę partycji EFI w WSL." >&2; exit 20; }
ROOTD=$(find_part "$A_ROOT") || { echo "Nie widzę partycji systemu w WSL." >&2; exit 21; }
for d in "$ESPD" "$ROOTD"; do grep -q "^$d " /proc/mounts && { echo "Partycja $d jest zamontowana. Przerywam." >&2; exit 22; }; done
echo ">>> Partycje: EFI $ESPD, system $ROOTD"

echo ">>> Formatowanie"
mkfs.vfat -F 32 -n EFI "$ESPD" >/dev/null
mkfs.ext4 -F -q -L "$(echo "$A_BLID" | cut -c1-16)" "$ROOTD"
T=$W/target
mkdir -p $T
mount "$ROOTD" $T

echo "@@TOTAL $(size_kb)"
echo ">>> Kopiowanie systemu"
XINC='*'
mk_tar | (cd $T && tar --numeric-owner --xattrs --xattrs-include='*' -xpf - --checkpoint=2000 --checkpoint-action='echo=@@P %{r}T')
mkdir -p $T/proc $T/sys $T/dev $T/run $T/tmp $T/boot/efi
chmod 1777 $T/tmp
mount "$ESPD" $T/boot/efi

# Plik z ISO (pliki w ISO zaczynaja sie na granicy sektora 2048 B).
iso_cut() { dd if="$ISO" bs=2048 skip=$(($1 / 2048)) count=$((($2 + 2047) / 2048)) 2>/dev/null | head -c "$2"; }
if [ "$A_KERNEL" != "-" ]; then
  off=$(echo "$A_KERNEL" | cut -d: -f1)
  len=$(echo "$A_KERNEL" | cut -d: -f2)
  iso_cut "$off" "$len" > $T/tmp/omnitux-vmlinuz
fi
# Pakiety .deb z ISO: "przesuniecie:rozmiar:nazwa" rozdzielone przecinkami.
if [ "$A_DEBS" != "-" ]; then
  mkdir -p $T/tmp/omnitux-debs
  for d in $(echo "$A_DEBS" | tr ',' ' '); do
    off=$(echo "$d" | cut -d: -f1)
    len=$(echo "$d" | cut -d: -f2)
    nm=$(basename "$(echo "$d" | cut -d: -f3)")
    iso_cut "$off" "$len" > "$T/tmp/omnitux-debs/$nm"
  done
fi

echo ">>> /etc/fstab"
RU=$(blkid -s UUID -o value "$ROOTD")
EU=$(blkid -s UUID -o value "$ESPD")
{
  echo "# OMNITUX"
  echo "UUID=$RU / ext4 errors=remount-ro 0 1"
  echo "UUID=$EU /boot/efi vfat umask=0077 0 1"
} > $T/etc/fstab

# Bez udev w pomocniku nie ma /dev/disk/by-uuid, a grub-mkconfig wpisalby wtedy root=/dev/sdX (inna nazwa po starcie).
mkdir -p /dev/disk/by-uuid
ln -sf "$ROOTD" "/dev/disk/by-uuid/$RU"
ln -sf "$ESPD" "/dev/disk/by-uuid/$EU"
mount --bind /dev $T/dev
mount -t devpts devpts $T/dev/pts 2>/dev/null || true
mount -t proc proc $T/proc
mount -t sysfs sysfs $T/sys
mount -t tmpfs tmpfs $T/run
# Na czas konfiguracji DNS z pomocnika; potem wraca oryginalne ustawienie systemu.
ORIG_RESOLV=$(readlink $T/etc/resolv.conf 2>/dev/null || true)
rm -f $T/etc/resolv.conf
cp /etc/resolv.conf $T/etc/resolv.conf 2>/dev/null || true

cat > $T/tmp/omnitux-configure.sh <<'OMNITUX_CFG_EOF'
` + CHROOT_CONFIGURE + String.raw`
OMNITUX_CFG_EOF
printf '%s\n' "$A_PASS" | chroot $T /bin/sh /tmp/omnitux-configure.sh "$A_USER" "$A_HOST" "$A_LOC" "$A_TZ" "$A_KM" "$A_BLID"
rm -f $T/tmp/omnitux-configure.sh

rm -f $T/etc/resolv.conf
if [ -n "$ORIG_RESOLV" ]; then ln -s "$ORIG_RESOLV" $T/etc/resolv.conf; else : > $T/etc/resolv.conf; fi

ED=$(cat $T/tmp/omnitux-efidir 2>/dev/null || echo "$A_BLID")
rm -f $T/tmp/omnitux-efidir
if [ -f "$T/boot/efi/EFI/$ED/shimx64.efi" ]; then echo "@@EFI \\EFI\\$ED\\shimx64.efi"; else echo "@@EFI \\EFI\\$ED\\grubx64.efi"; fi
sync
echo ">>> System skopiowany i skonfigurowany"
`
