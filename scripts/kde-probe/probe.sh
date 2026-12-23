# $1 = nazwa próby, $2 = polecenie; środowisko jak w src/main/desktop.ts (tryb wl)
L=/tmp/probe-$1.log
export WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-wayland-0} XDG_SESSION_TYPE=wayland WLR_NO_HARDWARE_CURSORS=1
echo "######## $1: $2"
echo "XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR WAYLAND_DISPLAY=$WAYLAND_DISPLAY"
setsid sh -c "$2" > $L 2>&1 &
P=$!
sleep 25
kill -0 $P 2>/dev/null && echo "=== $1 ŻYJE" || echo "=== $1 PADŁ"
ps -eo pid,comm,args | grep -Ei 'kwin|plasma|Xwayland|ksmserver|startkde' | grep -v grep | cut -c1-200
ls -la $XDG_RUNTIME_DIR | head -40
echo "--- log ($(wc -l < $L) linii)"; head -n 70 $L | cut -c1-300
kill -TERM -- -$P 2>/dev/null; sleep 3; kill -KILL -- -$P 2>/dev/null
pkill -9 -f 'kwin_wayland|plasmashell|plasma_session|startplasma|kded6|ksmserver' ; sleep 2
journalctl --user -n 40 --no-pager -o cat 2>/dev/null | cut -c1-250
true
