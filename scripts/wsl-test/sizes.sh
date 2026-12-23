# Sonda: rozmiar okna innych pulpitów Wayland w WSLg.
export XDG_RUNTIME_DIR=/run/user/$(id -u) XDG_SESSION_TYPE=wayland
export LIBGL_ALWAYS_SOFTWARE=1
wins() { DISPLAY=:0 xwininfo -root -tree | grep -v "(has no name)" | grep '"' | cut -c1-140; }
shot() { w=$(DISPLAY=:0 xwininfo -root -tree | grep -E "$1" | awk '{print $1; exit}'); [ -n "$w" ] || return 0; DISPLAY=:0 timeout 10 import -window "$w" -resize 700x -quality 60 /tmp/s.jpg 2>&1 && { echo "@@JPG $2"; base64 -w 200 /tmp/s.jpg; echo "@@END"; }; }
t() { # nazwa, polecenie, polecenie zmiany rozmiaru
  echo "######## $1"
  setsid sh -c "$2" > /tmp/t.log 2>&1 & P=$!
  sleep 8; kill -0 $P 2>/dev/null && echo ŻYJE || echo PADŁ
  wins; timeout 10 sh -c "$3" 2>&1 | head -12; sleep 2; echo "-- po zmianie"; wins; timeout 10 sh -c "$4" 2>&1 | head -12
  shot "wlroots|[Mm]utter|GNOME|[Dd]evkit" "$1"
  id=$(DISPLAY=:0 xwininfo -root -tree | grep -E "wlroots|[Mm]utter|GNOME|[Dd]evkit" | awk '{print $1; exit}')
  [ -n "$id" ] && { DISPLAY=:0 timeout 10 xdotool windowsize $id 760 500; sleep 2; echo "-- po xdotool 760x500"; wins; timeout 10 sh -c "$4" 2>&1 | head -12; }
  echo "-- log"; grep -v dbus-daemon /tmp/t.log | tail -25 | cut -c1-220
  kill -- -$P 2>/dev/null; sleep 2; kill -9 -- -$P 2>/dev/null; pkill -9 "sway|labwc|gnome-shell|mutter"; sleep 1
}
S='export SWAYSOCK=$(ls -t $XDG_RUNTIME_DIR/sway-ipc.* | head -n1);'
L='export WAYLAND_DISPLAY=$(ls -t $XDG_RUNTIME_DIR | grep -E "^wayland-[1-9][0-9]*$" | head -n1);'
[ "$1" = sway ] && t sway-x11 'env -u WAYLAND_DISPLAY DISPLAY=:0 WLR_BACKENDS=x11 dbus-run-session sway' "$S swaymsg output '*' mode --custom 900x600" "$S swaymsg -t get_outputs | grep -iE 'current mode|^Output'"
[ "$1" = sway ] && t sway-wl 'env -u DISPLAY WAYLAND_DISPLAY=wayland-0 dbus-run-session sway' "$S swaymsg output '*' mode --custom 900x600" "$S swaymsg -t get_outputs | grep -iE 'current mode|^Output'"
[ "$1" = labwc ] && t labwc-x11 'env -u WAYLAND_DISPLAY DISPLAY=:0 WLR_BACKENDS=x11 dbus-run-session labwc -s foot' "$L wlr-randr --output X11-1 --custom-mode 900x600" "$L wlr-randr"
[ "$1" = gnome ] && t gnome-wl 'env -u DISPLAY WAYLAND_DISPLAY=wayland-0 dbus-run-session gnome-shell --devkit --wayland --virtual-monitor 900x600' true 'gnome-shell --version; gnome-shell --help | grep -iE "devkit|virtual|nested"'
[ "$1" = gnome ] && t gnome-wl-bez 'env -u DISPLAY WAYLAND_DISPLAY=wayland-0 MUTTER_DEBUG_DUMMY_MODE_SPECS=900x600 dbus-run-session gnome-shell --devkit --wayland' true 'tail -n 60 /mnt/wslg/weston.log | grep -iE "size|width|title" | tail -12'
[ "$1" = gnome ] && t gnome-x11 'env -u WAYLAND_DISPLAY DISPLAY=:0 GDK_BACKEND=x11 dbus-run-session gnome-shell --devkit --wayland --virtual-monitor 900x600' true true
true
